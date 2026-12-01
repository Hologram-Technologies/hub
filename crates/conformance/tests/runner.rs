//! The `runner` suite: one test per scenario in `features/suites/runner.feature`.
//!
//! The runner is JavaScript, and what it does with bytes is exercised by
//! `tests/runner/serve.mjs`, which `.github/workflows/runner.yml` runs against
//! the published kernel. These tests hold the source to the promise and hold
//! that behavioural test in place, so neither can quietly go.

/// A file's source with `//` comments removed, so a promise kept only in a
/// comment cannot satisfy a test.
fn without_comments(relative: &str) -> String {
    let path = repo_model::repo_root().join(relative);
    assert!(
        path.is_file(),
        "{relative} must exist for this test to be reading anything"
    );
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("reading {}: {e}", path.display()));
    text.lines()
        .map(|line| match line.find("//") {
            Some(at) if !line[..at].ends_with(':') => &line[..at],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The behavioural test, which must be one the runner workflow actually runs.
fn serve_test_is_run() -> String {
    let workflow = without_comments(".github/workflows/runner.yml");
    assert!(
        workflow.contains("node tests/runner/serve.mjs"),
        "the runner workflow must run tests/runner/serve.mjs, or its cases prove nothing"
    );
    without_comments("tests/runner/serve.mjs")
}

/// Up to `len` bytes of `source` from the first occurrence of `anchor`.
fn after<'a>(source: &'a str, anchor: &str, len: usize) -> &'a str {
    let at = source
        .find(anchor)
        .unwrap_or_else(|| panic!("the runner no longer contains `{anchor}`"));
    let mut end = (at + len).min(source.len());
    while !source.is_char_boundary(end) {
        end -= 1;
    }
    &source[at..end]
}

/// `HK-36`: The runner checks a file it serves from its cache against the file's address and every tensor's address on every read, as it checks a fresh fetch, and a cached file that fails is deleted and fetched again rather than served
#[test]
fn runner_hk_36() {
    let runner = without_comments("runner/local.mjs");

    // A hit goes through the same `check` a fresh fetch does, and a failing
    // copy is deleted and the attempt moves on to a fetch.
    let hit = after(&runner, "if (hit) {", 600);
    assert!(
        hit.contains("await check(kernel, file,"),
        "a cache hit must be checked against the file's address like a fresh fetch"
    );
    assert!(
        hit.contains("await unlink(file)") && hit.contains("continue;"),
        "a cached copy that fails must be deleted and fetched again"
    );
    // The tensor check runs on whatever file is about to be served, hit or
    // fresh, and a copy that fails it is deleted rather than left to block
    // the file.
    let tensors = after(&runner, "checkTensorsOfFile(manifest, path, file)", 700);
    assert!(
        tensors.contains("await unlink(file)"),
        "a copy whose tensors fail must be deleted, whether it came from the cache or a source"
    );

    let test = serve_test_is_run();
    assert!(
        test.contains("flipped[100] ^= 1")
            && test.contains("a corrupted cached copy must never reach the client"),
        "tests/runner/serve.mjs must corrupt a cached copy and require that it is not served"
    );
}

/// `HK-37`: When every source sends bytes that do not match the address, the runner refuses with Quarantined, naming the address it expected and the one it got, so a client can tell bad bytes from an outage
#[test]
fn runner_hk_37() {
    let runner = without_comments("runner/local.mjs");

    assert!(
        runner.contains("mismatch && !silent.size ? refuse(21, method, mismatch)"),
        "bytes that only ever mismatched must be refused with code 21, and an unreachable source must keep it an outage"
    );
    assert!(
        runner.contains("expected: mismatch.expected, found: mismatch.found"),
        "the refusal must name the address expected and the one found"
    );
    // Every digest `check` compares says what it expected and what it got,
    // so the refusal never has to guess: the BLAKE3 address a minted file is
    // held to (HK-46), and Hugging Face's names before it is minted.
    assert!(
        runner.contains("expected: blake3, found: address3"),
        "a BLAKE3 mismatch must carry both addresses"
    );
    assert!(
        runner.contains("expected: `sha256:${address}`, found: `sha256:${foundSha}`"),
        "a SHA-256 mismatch must carry both addresses"
    );
    assert!(
        runner.contains("expected: `gitSha1:${blobId}`, found: `gitSha1:${foundBlob}`"),
        "a git blob mismatch must carry both addresses"
    );

    // The code is the one the model declares for it.
    let spec = without_comments("app/tools/site_spec.py");
    assert!(
        spec.contains("21: (502,"),
        "code 21 must be the 502 the model declares"
    );

    let test = serve_test_is_run();
    assert!(
        test.contains("assert.equal(response.headers.get(\"x-error-code\"), \"Quarantined\")"),
        "tests/runner/serve.mjs must require Quarantined for bytes that only mismatched"
    );
    assert!(
        test.contains("a file with no address of any kind is refused"),
        "tests/runner/serve.mjs must keep a file with no address an outage, not a mismatch"
    );
}

/// `HK-50`: Every file the local runner serves or caches is decided by the kernel's identity rule: its bytes are held to its BLAKE3 address once it has one, and a file without one is minted once, from bytes matching the name Hugging Face gives it
#[test]
fn runner_hk_50() {
    let runner = without_comments("runner/local.mjs");
    let check = std::fs::read_to_string(repo_model::repo_root().join("tests/runner/check.mjs"))
        .expect("reading tests/runner/check.mjs");
    let workflow =
        std::fs::read_to_string(repo_model::repo_root().join(".github/workflows/runner.yml"))
            .expect("reading runner.yml");

    // The kernel's identity rule is what decides: operation 9, the file's
    // BLAKE3 address and the BLAKE3 of the bytes, Hugging Face's name only
    // while the file has no address, and whether every tensor matched.
    for line in [
        "request[0] = 9;",
        "request[1] = minted ? 1 : 0;",
        "request.set(Buffer.from(observed, \"hex\"), 35);",
        "request[148] = tensorsHold ? 1 : 0;",
        "if (answer === 40) return { ok: true, by: \"blake3\", blake3: address3 };",
    ] {
        assert!(
            runner.contains(line),
            "the runner must ask the kernel's identity rule: missing `{line}`"
        );
    }
    // A mint is remembered, so Hugging Face vouches for a file once, and the
    // cache is keyed by the BLAKE3 address once the file has one.
    assert!(
        runner.contains(
            "await remember(repo, info.sha, path, verdict.minted, address ?? sibling.blobId);"
        ),
        "a minted address must be kept"
    );
    assert!(
        runner.contains("const key = known ? known.slice(7) : address ?? sibling.blobId;"),
        "the cache must be keyed by the BLAKE3 address once the file has one"
    );
    // Tensors are checked before the rule is asked, so it can refuse on them.
    assert!(
        runner.contains("if (seen.witnessed && seen.mismatched.length) tensorsHold = 0;"),
        "a tensor that does not match must reach the identity rule"
    );
    // The check exercises the guarantees against the published kernel, and
    // the runner workflow runs it.
    for (id, said) in [
        (
            "HK-45",
            "is minted from bytes Hugging Face's name vouches for",
        ),
        (
            "HK-46",
            "are refused although Hugging Face's name matches them",
        ),
        (
            "HK-49",
            "a file with a tensor that does not match is refused",
        ),
    ] {
        assert!(
            check.contains(said),
            "tests/runner/check.mjs must exercise {id}"
        );
    }
    assert!(
        workflow.contains("run: node tests/runner/check.mjs"),
        "the runner workflow must run tests/runner/check.mjs"
    );
}

/// `HK-58`: The local runner starts with one command that builds it from main, keeps its verified cache across restarts and comes back after a reboot, and the image holds every file the runner loads, so checking every byte is the default for anyone who points HF_ENDPOINT at it
#[test]
fn runner_hk_58() {
    // Every file the runner loads, followed from runner/serve.mjs through each
    // relative import and each file it reads beside its own source.
    let mut loads = std::collections::BTreeSet::new();
    let mut queue = vec!["runner/serve.mjs".to_string()];
    while let Some(file) = queue.pop() {
        if !loads.insert(file.clone()) || !file.ends_with(".mjs") {
            continue;
        }
        let source = without_comments(&file);
        let dir = file.rsplit_once('/').map_or("", |(d, _)| d).to_string();
        for opener in ["from \"", "import(\"", "new URL(\""] {
            for (at, _) in source.match_indices(opener) {
                let rest = &source[at + opener.len()..];
                let end = rest.find('"').expect("a closed string");
                let target = &rest[..end];
                // A URL against a remote base is fetched, not loaded from the image.
                let beside_source =
                    opener != "new URL(\"" || rest[end..].starts_with("\", import.meta.url");
                if target.starts_with("node:") || !beside_source {
                    continue;
                }
                assert!(
                    target.starts_with("./") || target.starts_with("../"),
                    "{file} loads {target}, which the image could only hold with a package manager"
                );
                let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
                for part in target.split('/') {
                    match part {
                        "." => {}
                        ".." => {
                            parts.pop();
                        }
                        p => parts.push(p),
                    }
                }
                queue.push(parts.join("/"));
            }
        }
    }
    assert!(
        loads.contains("web/piece-hash.wasm") && loads.contains("edge/edge.mjs"),
        "the walk must reach the edge and the piece hasher's wasm, or it read nothing"
    );

    // The image holds each of them where the runner looks for it.
    let dockerfile = std::fs::read_to_string(repo_model::repo_root().join("runner/Dockerfile"))
        .expect("runner/Dockerfile");
    let lines: Vec<&str> = dockerfile
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect();
    let mut copied: Vec<String> = Vec::new();
    for line in lines.iter().filter(|l| l.starts_with("COPY ")) {
        let words: Vec<&str> = line.split_whitespace().skip(1).collect();
        let (dest, sources) = words.split_last().expect("COPY has a destination");
        for source in sources {
            let parent = source.rsplit_once('/').map_or("", |(d, _)| d);
            assert!(
                *dest == *source || dest.trim_end_matches('/') == parent,
                "COPY {source} must land at the same path in /hub, not {dest}"
            );
            copied.push(source.to_string());
        }
    }
    for file in &loads {
        assert!(
            copied
                .iter()
                .any(|c| file == c || file.starts_with(&format!("{c}/"))),
            "runner/Dockerfile must copy {file}, which the runner loads"
        );
    }

    // On the edge's pinned base, as the node user, with the cache in a volume.
    let base = |path: &str| {
        std::fs::read_to_string(repo_model::repo_root().join(path))
            .expect("a Dockerfile")
            .lines()
            .find(|l| l.starts_with("FROM "))
            .expect("a FROM line")
            .to_string()
    };
    let from = base("runner/Dockerfile");
    assert!(
        from.contains("@sha256:") && from == base("edge/Dockerfile"),
        "the runner must be built on the edge's base image, pinned by digest"
    );
    for needed in [
        "USER node",
        "ENV PORT=8788 CACHE_DIR=/cache",
        "VOLUME /cache",
        "RUN mkdir /cache && chown node:node /cache",
        "CMD [\"node\", \"runner/serve.mjs\"]",
    ] {
        assert!(
            lines.contains(&needed),
            "runner/Dockerfile must say `{needed}`"
        );
    }

    // One command, from main, on loopback, kept across restarts.
    let command = "docker run -d --restart unless-stopped --name hologram -p 127.0.0.1:8788:8788 -v hologram:/cache $(docker build -q -f runner/Dockerfile https://github.com/Hologram-Technologies/hub.git#main)";
    let readme =
        std::fs::read_to_string(repo_model::repo_root().join("README.md")).expect("README.md");
    assert!(
        readme.contains(&format!(
            "```sh\n{command}\nexport HF_ENDPOINT=http://127.0.0.1:8788 HF_HUB_DOWNLOAD_TIMEOUT=3600\n```"
        )),
        "the README must give the one command, the endpoint it serves, and a client timeout long enough for a whole file to be checked"
    );

    // And `curl gethologram.ai` gives it too, as the model's guide holds it:
    // built from main, on loopback, with its cache in the named volume.
    let guide = std::fs::read_to_string(repo_model::repo_root().join("web/agent.txt"))
        .expect("web/agent.txt");
    for line in [
        "  i=$(docker build -q -f runner/Dockerfile https://github.com/Hologram-Technologies/hub.git#main)",
        "  docker run -d --restart unless-stopped -p 127.0.0.1:8788:8788 -v hologram:/cache $i",
        "  export HF_ENDPOINT=http://127.0.0.1:8788 HF_HUB_DOWNLOAD_TIMEOUT=3600",
    ] {
        assert!(
            guide.lines().any(|l| l == line),
            "the guide a tool gets at gethologram.ai must give the runner: {line}"
        );
    }

    // And the workflow runs that image with a real client, across a restart.
    let workflow = without_comments(".github/workflows/runner.yml");
    let step = after(
        &workflow,
        "The one-command runner is the same runner, and keeps what it checked (HK-58)",
        2400,
    );
    for needed in [
        "image=$(docker build -q -f runner/Dockerfile .)",
        "-v hologram:/cache \"$image\"",
        "HF_ENDPOINT=http://127.0.0.1:8789 \"$py\" tests/edge/observe.py \"$RUNNER_TEMP/container\"",
        "\"$py\" tests/edge/compare.py \"$RUNNER_TEMP/ref.json\" \"$RUNNER_TEMP/container.json\"",
        "docker restart hologram",
        "test \"$held\" -gt 0",
        "\"$py\" tests/edge/compare.py \"$RUNNER_TEMP/ref.json\" \"$RUNNER_TEMP/restarted.json\"",
    ] {
        assert!(
            step.contains(needed),
            "the runner workflow must drive the image with a client: {needed}"
        );
    }
}

/// `HK-60`: Each adversarial case the plan names is refused before a client holds the bytes, by a check the refusal names: a corrupted, truncated or reordered file, a tensor under another tensor's name, an older revision's bytes, a hostile header, and a forged index signature; and no header length a source sends is trusted with more memory than the file it came in
#[test]
fn runner_hk_60() {
    // Every case is in the suite, and the suite is one the workflow runs.
    let suite = without_comments("tests/runner/adversarial.mjs");
    for case in [
        "[\"corrupted\",",
        "[\"truncated\",",
        "[\"reordered\",",
        "[\"wrong-name\",",
        "[\"replayed\",",
        "attempt(\"hostile\")",
        "start({ holo, index: `${base}/forged/`",
    ] {
        assert!(
            suite.contains(case),
            "tests/runner/adversarial.mjs must attack with {case}"
        );
    }
    for refusal in [
        "assert.equal(seen.response.headers.get(\"x-error-code\"), \"Quarantined\"",
        r"assert.match(ready.index, /^refused \(signature check failed: .*subject/",
        "assert.ok(grew < 256 << 20",
    ] {
        assert!(
            suite.contains(refusal),
            "tests/runner/adversarial.mjs must require the refusal: {refusal}"
        );
    }
    let workflow = without_comments(".github/workflows/runner.yml");
    assert!(
        workflow.contains("run: node tests/runner/adversarial.mjs"),
        "the runner workflow must run tests/runner/adversarial.mjs"
    );

    // A header length from a source is bounded by the file before anything is
    // allocated for it.
    let uor = without_comments("runner/uor.mjs");
    let check = after(&uor, "export async function checkTensorsOfFile", 1800);
    assert!(
        check.contains("if (size < 8 || headerLength < 2 || headerLength > 100_000_000 || 8 + headerLength > size) return allFail();"),
        "checkTensorsOfFile must bound a header length by the file before allocating it"
    );
    assert!(
        check.find("return allFail();").unwrap()
            < check.find("Buffer.alloc(headerLength)").unwrap(),
        "the bound must come before the allocation"
    );
}

/// `HK-61`: An index root is accepted only when the transparency log took its signature no earlier than that of the newest index root this runner already accepted, kept across restarts, so a source cannot replay an older, validly signed index
#[test]
fn runner_hk_61() {
    // The log's own signature covers the time, so it is used only when that
    // signature holds.
    let sigstore = without_comments("web/sigstore.mjs");
    assert!(
        sigstore.contains("if (facts.log) facts.signedAt = integrated;"),
        "verifyBundle must give the log time only when the log's signature holds"
    );

    // The edge refuses a root signed before the newest it accepted, and moves
    // its floor up to each root it accepts.
    let edge = without_comments("edge/edge.mjs");
    let open = after(&edge, "async function openIndex(base, policy)", 1600);
    for needed in [
        "if (!(facts.signedAt >= indexFloor)) {",
        "indexFloor = facts.signedAt;",
        "onIndexAccepted(indexFloor);",
    ] {
        assert!(
            open.contains(needed),
            "openIndex must keep the index floor: {needed}"
        );
    }
    assert!(
        open.find("if (failed.length) throw").unwrap()
            < open.find("if (!(facts.signedAt >= indexFloor)) {").unwrap(),
        "the floor is compared only after the signature is checked"
    );

    // The runner keeps the floor across restarts.
    let runner = without_comments("runner/local.mjs");
    for needed in [
        "const floorFile = join(cacheDir ?? settings.cacheDir, \"index-floor.json\");",
        "const ready = await edge.start({ holo, index, huggingFace, drain, indexSignedAfter, indexAccepted });",
    ] {
        assert!(runner.contains(needed), "the runner must keep the index floor: {needed}");
    }

    let workflow = without_comments(".github/workflows/runner.yml");
    assert!(
        workflow.contains("run: node tests/runner/index-floor.mjs"),
        "the runner workflow must run tests/runner/index-floor.mjs"
    );
}
