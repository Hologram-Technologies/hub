//! The `containers` suite: one test per scenario in `features/suites/containers.feature`.
//!
//! The behaviour is run by the Node tests under `tests/containers/`, which `runner.yml` runs on every change against
//! stand-ins for Hugging Face and for block holders that lie. These tests hold fixed what each one is about: the
//! check that refuses, the code the refusal carries, and the workflow step that runs it.

use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("crates/conformance is two below the root")
        .to_path_buf()
}

fn read(path: &str) -> String {
    std::fs::read_to_string(root().join(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn holds(path: &str, needed: &[(&str, &str)]) {
    let text = read(path);
    for (line, why) in needed {
        assert!(text.contains(line), "{path} must {why}");
    }
}

fn cap(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

fn conj(parts: &[String]) -> String {
    let mut out = parts[0].clone();
    for x in &parts[1..] {
        out = format!("({out} && {x})");
    }
    out
}

/// A containers word of the kernel is its rule table, rendered: every rule, the judge and every guarantee's proof in
/// `app/src/HolospaceHub<Word>*.lex.tex` are exactly what `app/tools/specs/<word>.json` states, the proofs are a build
/// entrypoint, and `tests/containers/kernel.mjs` (which holds `web/containers.mjs` to the same table on every request)
/// runs on every change.
fn word_is_its_table(word: &str, hk: &str) {
    word_is_its_table_run_by(word, hk, "node tests/containers/kernel.mjs");
}

/// The same for a word whose reference test is another file.
fn word_is_its_table_run_by(word: &str, hk: &str, command: &str) {
    let spec: serde_json::Value =
        serde_json::from_str(&read(&format!("app/tools/specs/{word}.json")))
            .expect("a rule table is JSON");
    assert_eq!(spec["schema"], "holospace/kernel-spec/1");
    assert!(
        spec["title"]
            .as_str()
            .unwrap()
            .ends_with(&format!("({hk})")),
        "{word} is {hk}"
    );
    let module = format!("Holospace{}", cap(word));
    let model = read(&format!("app/src/{module}.lex.tex"));
    let proofs = read(&format!("app/src/{module}Proofs.lex.tex"));
    let req = format!("{}Request", cap(word));
    let c = |q: &str, f: &str, v: &str| {
        format!("((project request {f}) =? ({q}{word}{}{}))", cap(f), cap(v))
    };
    let when = |q: &str, r: &serde_json::Value| -> Vec<String> {
        r["when"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| {
                c(
                    q,
                    w["field"].as_str().unwrap(),
                    w["value"].as_str().unwrap(),
                )
            })
            .collect()
    };
    let answer = |o: &str| format!("{word}Answer{}", cap(o));
    let rules = spec["rules"].as_array().unwrap();
    for (i, r) in rules.iter().enumerate() {
        let rule = format!(
            "  name: {word}Rule{},\n  parameters: [request : {req}],\n  result: Bool,\n  body: {}\n}}",
            i + 1,
            conj(&when("", r))
        );
        assert!(
            model.contains(&rule),
            "{module} must hold rule {} of its table:\n{rule}",
            i + 1
        );
    }
    let mut judge = format!("({})", answer(spec["otherwise"].as_str().unwrap()));
    for (i, r) in rules.iter().enumerate().rev() {
        judge = format!(
            "(if ({word}Rule{} request) then ({}) else {judge})",
            i + 1,
            answer(r["then"].as_str().unwrap())
        );
    }
    assert!(
        model.contains(&format!("  name: {word}Judge,\n  parameters: [request : {req}],\n  result: Nat,\n  body: {judge}\n")),
        "{module}'s judge must take its rules in the table's order"
    );
    let q = format!("{module}::");
    let fields = spec["fields"].as_array().unwrap();
    for prop in spec["properties"].as_array().unwrap() {
        let num = prop["id"].as_str().unwrap().trim_start_matches("INV-");
        let mut parts: Vec<String> = fields
            .iter()
            .map(|f| {
                format!(
                    "((project request {}) <? {})",
                    f["name"].as_str().unwrap(),
                    f["values"].as_array().unwrap().len()
                )
            })
            .collect();
        parts.extend(when(&q, prop));
        let judged = format!(
            "(({q}{word}Judge request) =? ({q}{}))",
            answer(prop["then"].as_str().unwrap())
        );
        parts.push(if prop["kind"] == "never" {
            judged
        } else {
            format!("(not {judged})")
        });
        assert!(
            proofs.contains(&format!("  name: {word}BreaksInv{num},\n  parameters: [request : {q}{req}],\n  result: Bool,\n  body: {}\n", conj(&parts))),
            "{module}Proofs must state guarantee INV-{num} of its table"
        );
        assert!(
            proofs.contains(&format!("  name: {word}Inv{num}Holds,\n  parameters: [request : {q}{req}],\n  statement: (({word}BreaksInv{num} request) = false),\n  proof: linear_arithmetic{{")),
            "{module}Proofs must prove guarantee INV-{num} with Lean's kernel"
        );
    }
    assert!(
        read("app/lexlean.toml").contains(&format!("\"src/{module}Proofs.lex.tex\"")),
        "{module}'s proofs must be a build entrypoint"
    );
    runs_on_every_change(command);
}

fn runs_on_every_change(command: &str) {
    assert!(
        read(".github/workflows/runner.yml").contains(&format!("run: {command}")),
        "runner.yml must run `{command}` on every change"
    );
}

/// `HK-74`: Every file of an indexed revision is written as a UOR Containers block chain with a block list over it, and the revision as a hologram.hub.revision/1 descriptor stored as a chain and named by its chain CID; the packer refuses bytes that are not the LFS SHA-256 or git blob the revision names, and the descriptor keeps each file's BLAKE3, git blob id and SHA-256 apart from its chain
#[test]
fn containers_hk_74() {
    holds(
        "tools/containers-pack.mjs",
        &[
            (
                "const isTheirs = (s, size, sha256, gitOid) => (s.lfs ? s.lfs.sha256 === sha256 && s.lfs.size === size : s.blobId === gitOid);",
                "check every file against the hash Hugging Face names for it",
            ),
            (
                "if (!isTheirs(s, bytes.length, sha256, gitOid)) throw notTheirs(s.rfilename);",
                "refuse a file held whole that is not Hugging Face's bytes",
            ),
            (
                "if (size !== size0 || !isTheirs(s, size, sha.digest(\"hex\"), git.digest(\"hex\"))) throw notTheirs(s.rfilename);",
                "refuse a streamed file that is not Hugging Face's bytes",
            ),
            (
                "if (partial.size || cvs.some((c) => !c) || Buffer.from(foldTable(cvs, hasher.parent)).toString(\"hex\") !== kappa) throw notTheirs(s.rfilename);",
                "bind every byte a streamed chain is cut from to the κ its checked pass gave",
            ),
            (
                "const tree = await toTreeStreaming(size, async (a, b) => {",
                "chain a file too large to hold with SI's streaming builder",
            ),
            (
                "const tree = toTree(bytes);",
                "write each file as SI's chain and block list",
            ),
            (
                "kappa: new Link(kappaOf(bytes)), gitOid: s.blobId, blocks: new Link(tree.root) };",
                "keep κ, the git blob id and the chain as separate facts",
            ),
            (
                "const { root, blocks: own } = toBlocks(encode({ kind: REVISION, repo, commit: info.sha, files }));",
                "store the descriptor as a chain, named by its chain CID",
            ),
        ],
    );
    holds(
        "web/containers.mjs",
        &[(
            "export const REVISION = \"hologram.hub.revision/1\";",
            "name the descriptor's kind",
        )],
    );
    holds(
        "tests/containers/pack.mjs",
        &[(
            "assert.equal(got, sha, `web/kappa/${file} is not the copy SOURCE.md names`);",
            "hold every copied κ module to the SHA-256 SOURCE.md names",
        )],
    );
    runs_on_every_change("node tests/containers/pack.mjs");
}

/// `HK-75`: A file of a revision descriptor is read from untrusted block providers and plain HTTPS hosts alike: a block is delivered only when its CID, its canonical shape, the next link the block list names and its size hold, a block that fails is asked of the next provider, a whole file is released only when it is the BLAKE3 the descriptor names, and a byte range fetches only the blocks it covers
#[test]
fn containers_hk_75() {
    holds(
        "web/containers.mjs",
        &[
            (
                "const facts = blockFacts(got[k], entries[at]), d = blockDecision({ ...facts, sources });",
                "deliver a block only when its CID, shape, next link and size hold",
            ),
            (
                "s.refused += 1; log(`refused block ${entries[at].cid} of ${file.path} from ${p.name}`);",
                "count a wrong block against the provider that sent it",
            ),
            (
                "const p = order[o], sources = o + 1 < order.length ? \"left\" : \"none\";",
                "ask a failed block of the next provider",
            ),
            (
                "if (!released(\"whole\", kappaOf(all) === file.kappa.cid ? \"match\" : \"differ\")) refuse(\"file.kappa\",",
                "release a whole file only when it is its κ",
            ),
            (
                "const wanted = list.filter((e) => e.offset < b && e.offset + e.size > a);",
                "fetch only the blocks a range covers",
            ),
            (
                "return entries.map((e) => blockOf(bytes.subarray(e.offset - a, e.offset - a + e.size), e.next));",
                "cut a plain host's bytes into blocks with the next links the list names",
            ),
        ],
    );
    runs_on_every_change("node tests/containers/read.mjs");
}

/// `HK-76`: The containers runner answers an unchanged Hugging Face client from a revision descriptor: model info, tree and resolve with ranges carry Hugging Face's commit, ETag and size, so huggingface_hub pointed at it with HF_ENDPOINT downloads every file byte-exact from block providers while huggingface.co is not asked
#[test]
fn containers_hk_76() {
    holds(
        "runner/containers.mjs",
        &[
            (
                "const head = { \"x-repo-commit\": o.pin.commit, etag: `\"${etagOf(f)}\"`, \"x-linked-etag\": `\"${etagOf(f)}\"`, \"x-linked-size\": String(f.size),",
                "answer with Hugging Face's commit, ETag and size",
            ),
            (
                "const p = readerFor({ pin, routes: listed, router, cache, fetchImpl, limits, log }).then(({ reader, rev, routes }) => {",
                "open a descriptor through the reader that binds it to its pin",
            ),
            (
                "catch (e) { log(`cut ${repo}/${name}: ${e.message}`); res.destroy(); }",
                "cut the connection rather than finish a wrong file",
            ),
        ],
    );
    holds(
        "tests/containers/runner.mjs",
        &[(
            "HTTPS_PROXY: \"http://127.0.0.1:9\"",
            "make every host but the runner unreachable to the client",
        )],
    );
    runs_on_every_change("node tests/containers/runner.mjs \"$RUNNER_TEMP/hf/bin/python\"");
}

/// `HK-77`: The containers sweep packs the records of the signed index it is given, smallest first within a byte budget, writes each revision descriptor with its blocks, and names every repository or file it did not pack with the reason
#[test]
fn containers_hk_77() {
    holds(
        "tools/containers-sweep.mjs",
        &[
            (
                "try { rec = await readRecord(index, entry.repo); } catch (e) { skipped.push(",
                "use a record only when the signed root names its bytes",
            ),
            (
                "rows.sort((a, b) => b.downloads - a.downloads",
                "pack the most downloaded first",
            ),
            (
                "code: \"sweep.budget\"",
                "name a repository the budget left out",
            ),
            (
                "await writeFile(join(out, \"skipped.json\"),",
                "write every repository it did not pack",
            ),
        ],
    );
    runs_on_every_change("node tests/containers/sweep.mjs");
}

/// `HK-78`: A tensor is read by its name from a revision descriptor, across every safetensors file of the revision, as exactly the bytes the tensor index names, each block checked; reading in layer order, embeddings first, then each numbered layer, then the rest, fetches the next tensors ahead while one is used, and a name the index does not hold is refused
#[test]
fn containers_hk_78() {
    holds(
        "web/containers.mjs",
        &[
            (
                "const names = [...at.keys()].sort((a, b) => layerRank(a) - layerRank(b) ||",
                "list tensors in layer order",
            ),
            (
                "for await (const piece of reader.bytes(t.file, t.start, t.end)) {",
                "read a tensor through the checked reader, only the bytes its index names",
            ),
            (
                "const info = (name) => at.get(name) ?? refuse(\"tensor.unknown\",",
                "refuse a name the index does not hold",
            ),
            (
                "for (; next < Math.min(order.length, lead); next++) start(next);",
                "fetch exactly the next tensors ahead",
            ),
        ],
    );
    runs_on_every_change("node tests/containers/tensors.mjs");
}

/// `HK-79`: A block of a file is delivered only when it is the BLAKE3 dag-cbor CID the block list names, a canonical block, and its next link and size are the list's; otherwise it is asked of another provider while one is left, and refused when none is
#[test]
fn containers_hk_79() {
    word_is_its_table("hubBlock", "HK-79");
    holds(
        "web/containers.mjs",
        &[(
            "const facts = blockFacts(got[k], entries[at]), d = blockDecision({ ...facts, sources });",
            "judge every block a provider sends with the kernel's hubBlock",
        )],
    );
}

/// `HK-80`: A whole file is released only when every block is in and its bytes are the BLAKE3 the descriptor names, and refused when they are not; a byte range is released once every block it covers is in, each checked against its CID
#[test]
fn containers_hk_80() {
    word_is_its_table("hubFile", "HK-80");
    holds(
        "web/containers.mjs",
        &[(
            "const released = (read, kappa) => fileDecision({ read, blocks: \"all\", kappa }) === \"release\";",
            "release what was read only as the kernel's hubFile says",
        )],
    );
}

/// `HK-81`: A revision descriptor is used only when it is a hologram.hub.revision/1 whose every file entry is well formed, describing the repository and commit it was pinned for
#[test]
fn containers_hk_81() {
    word_is_its_table("hubDescriptor", "HK-81");
    holds(
        "web/containers.mjs",
        &[(
            "if (descriptorDecision({ kind, files, repo, commit }) !== \"accept\") {",
            "use a descriptor only as the kernel's hubDescriptor says",
        )],
    );
}

/// `HK-82`: A file read with no Range header, or one that is not a bytes range, is answered whole; a bytes range that starts inside the file and ends after it starts is answered with that part, and any other bytes range as unsatisfiable
#[test]
fn containers_hk_82() {
    word_is_its_table("hubRange", "HK-82");
    holds(
        "runner/containers.mjs",
        &[(
            "const answer = rangeDecision({ header,",
            "answer a Range header as the kernel's hubRange says",
        )],
    );
}

/// `HK-83`: Blocks a reader does not hold are asked first of its own cache, then of block holders, then of plain HTTPS hosts whose bytes are cut into blocks and checked, and of nothing when no source is left
#[test]
fn containers_hk_83() {
    word_is_its_table("hubSource", "HK-83");
    holds(
        "web/containers.mjs",
        &[(
            "const d = sourceDecision({ cache: \"none\", holder: holders.length ? \"ready\" : \"none\", host: hosts.length ? \"ready\" : \"none\" });",
            "choose where to ask as the kernel's hubSource says",
        )],
    );
}

/// `HK-84`: The containers sweep continues from the pins its previous rounds wrote: a revision already packed at the commit the index names is carried forward without reading its bytes again, and one whose commit moved is packed again
#[test]
fn containers_hk_84() {
    holds(
        "tools/containers-sweep.mjs",
        &[
            (
                "if (was && entry.revision && was.commit === entry.revision) { carried.push(was); continue; }",
                "carry a revision packed at the commit the root names before reading its record",
            ),
            (
                "const pins = [...(planned.carried ?? []), ...packed];",
                "keep every carried pin named beside what this round packed",
            ),
            (
                "await writeFile(join(out, \"round.json\"),",
                "write the round: what it packed and every block it wrote",
            ),
        ],
    );
    runs_on_every_change("node tests/containers/sweep.mjs");
}

/// `HK-85`: The publish service pins a containers round only when its statement carries the signature the hub model pins for the containers workflow: each descriptor and list block the round names is fetched over IPFS, checked against its CID and pinned alone, never recursively, and the published pins name each repository at its newest signed revision
#[test]
fn containers_hk_85() {
    holds(
        "deploy/publish/containers.mjs",
        &[
            (
                "if (failed.length) refuse(`the signature does not hold: ${failed.join(\", \")}`);",
                "refuse a round whose signature does not hold",
            ),
            (
                "if (cidOfBlock(block) !== cid) refuse(",
                "check every block against its own CID",
            ),
            (
                "await call(\"pin/add\", { arg: cid, recursive: false });",
                "pin each block alone, never recursively",
            ),
            (
                "if (!was || job.signedAt > was.signedAt) now.pins[p.repo] =",
                "never move a repository back to a revision signed earlier",
            ),
        ],
    );
    holds(
        "deploy/publish/publish.mjs",
        &[(
            "identity: policy.containersIdentity, predicateType: policy.containersPredicateType",
            "check a round against the containers workflow's identity the model pins",
        )],
    );
    holds(
        "deploy/publish/policy.json",
        &[(
            "\"containersIdentity\": \"https://github.com/Hologram-Technologies/hub/.github/workflows/containers.yml@refs/heads/main\"",
            "pin the containers workflow as the only signer of a round",
        )],
    );
    holds(
        ".github/workflows/containers.yml",
        &[
            (
                "predicate-type: https://hologram.foundation/hub/containers/v1",
                "sign each round with the containers predicate",
            ),
            (
                "--lists-only --hub https://huggingface.co",
                "pack lists only, reading the bytes from Hugging Face",
            ),
        ],
    );
    runs_on_every_change("node tests/containers/publish.mjs");
}

/// `HK-86`: The publish service serves a containers block, alone or in a CAR, only from what its node already holds, so a request for any other CID is answered 404 without the node fetching it
#[test]
fn containers_hk_86() {
    holds(
        "deploy/publish/containers.mjs",
        &[(
            "return await bytesOf(\"block/get\", { arg: cid, offline: true }, 30_000);",
            "serve a block only from what the node holds, never fetching it",
        )],
    );
    holds(
        "deploy/caddy/holohub.io.caddy",
        &[(
            "handle /_hologram/containers* {",
            "route the containers service",
        )],
    );
    runs_on_every_change("node tests/containers/publish.mjs");
}

/// `HK-87`: Each record of the signed index names its revision descriptor CID when holohub.io pins one for the commit the record names, and only after the index build has read that descriptor and found it is the repository and commit of the record; any other pin is left out of the record
#[test]
fn containers_hk_87() {
    holds(
        "tools/containers-index.mjs",
        &[
            (
                "if (rev.repo !== record.repo || rev.commit !== record.revision) {",
                "name a descriptor only when it is the record's repository and commit",
            ),
            (
                "if (!pin || pin.commit !== record.revision) return record;",
                "name a descriptor only for the commit the record names",
            ),
        ],
    );
    holds(
        "tools/index.mjs",
        &[(
            "  await withRevision(record);",
            "check every record, fetched or reused",
        )],
    );
    runs_on_every_change("node tests/containers/index.mjs");
}

/// `HK-89`: holohub.io keeps a κ bucket version only when the hub's own buckets workflow signed it: the round names the bucket and version, every block the version reaches is in the round and hashes to its CID, each block is pinned alone, and a bucket never goes back to a version signed earlier
#[test]
fn containers_hk_89() {
    holds(
        "tools/buckets-round.mjs",
        &[
            (
                "if (cidOfBlock(block) !== cid) refuse(",
                "refuse a CAR block that is not its CID",
            ),
            (
                "if (extra.length) refuse(",
                "refuse a CAR carrying blocks the version does not reach",
            ),
            (
                "digest(\"hex\") !== entry.sha256) refuse(",
                "read every object and check its SHA-256",
            ),
        ],
    );
    holds(
        "deploy/publish/containers.mjs",
        &[
            (
                "if (job.workflow === \"containers\" && round.buckets.length) refuse(",
                "keep buckets only from the buckets workflow",
            ),
            (
                "if (!was || job.signedAt > was.signedAt) now.buckets[b.bucket]",
                "never take a bucket back to a version signed earlier",
            ),
        ],
    );
    holds(
        "deploy/publish/publish.mjs",
        &[(
            "identity: policy.bucketsIdentity, predicateType: policy.bucketsPredicateType",
            "check a bucket statement against the buckets workflow the model pins",
        )],
    );
    holds(
        "deploy/publish/policy.json",
        &[(
            "\"bucketsIdentity\": \"https://github.com/Hologram-Technologies/hub/.github/workflows/buckets.yml@refs/heads/main\"",
            "pin the hub's own buckets workflow as the only bucket signer",
        )],
    );
    holds(
        ".github/workflows/buckets.yml",
        &[(
            "node tools/buckets-round.mjs \"$RUNNER_TEMP/version.car\"",
            "check the version before signing it",
        )],
    );
    runs_on_every_change("node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\"");
}

/// `HK-90`: holohub.io serves the Hugging Face Hub bucket API read side from the bucket versions it keeps, from blocks its node holds: the unchanged huggingface_hub client lists, reads paths-info and reads files with Range, a bucket missing from a namespace it keeps buckets in is RepoNotFound, and making, changing or deleting a bucket is refused
#[test]
fn containers_hk_90() {
    holds(
        "deploy/publish/containers.mjs",
        &[
            (
                "const hf = openHf({ bucket, object, bucketsOf });",
                "serve SI's Hugging Face bucket API unchanged",
            ),
            (
                "const kept = (await containers.buckets())[id];",
                "open only buckets it keeps",
            ),
            (
                "const get = async (cid) => { const b = await containers.block(cid);",
                "read buckets only from what the node holds",
            ),
        ],
    );
    holds(
        "deploy/caddy/holohub.io.caddy",
        &[(
            "@buckets path_regexp buckets ^/(api/buckets(/.*)?|buckets/[^/]+/[^/]+/resolve/.+)$",
            "route the Hugging Face bucket API to the publish service",
        )],
    );
    runs_on_every_change("node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\"");
}

/// `HK-91`: holohub.io serves over iroh-blobs exactly the BLAKE3 dag-cbor blocks its IPFS node pins, each under the BLAKE3 hash its CID names, read from the node offline and checked against that hash before it is served, so a peer fetches a block by its CID's digest with every 16 KiB verified, and a block that is not its CID's hash is never served
#[test]
fn containers_hk_91() {
    holds(
        "crates/hub-iroh/src/lib.rs",
        &[
            (
                "let offline = [(\"arg\", cid), (\"offline\", \"true\")];",
                "read a block only from what the node holds",
            ),
            (
                "if Hash::new(&bytes) != hash {",
                "add a block only when its BLAKE3 is its CID's digest",
            ),
            (
                "let body = self.call(\"pin/ls\", &[(\"type\", \"direct\")]).await?;",
                "serve the blocks the containers rounds pin alone",
            ),
        ],
    );
    holds(
        "crates/hub-iroh/tests/serve.rs",
        &[(
            "fn serves_only_blocks_that_are_their_cid()",
            "fetch blocks over iroh by their CID's digest, and never a forged one",
        )],
    );
    holds(
        "deploy/publish/docker-compose.yml",
        &[(
            "/root/hub-iroh/state/public:/iroh:ro",
            "show the publish service the endpoint's public id only, never its key",
        )],
    );
    holds(
        "Justfile",
        &[(
            "cargo test --workspace --locked",
            "run hub-iroh's tests with the workspace in acceptance",
        )],
    );
}

/// `HK-92`: holohub.io answers a bucket in any namespace it keeps no bucket in with Hugging Face's own answer, passed through unchanged and marked x-hub-source: huggingface, so the unchanged huggingface_hub client reaches every public bucket through one HF_ENDPOINT: no credential goes on and no cookie comes back, a page link is turned back to holohub.io, a file is Hugging Face's redirect to its own CDN, a namespace the hub keeps any bucket in is never asked of Hugging Face, and any write is refused here
#[test]
fn containers_hk_92() {
    holds(
        "deploy/publish/containers.mjs",
        &[
            (
                "const ours = Object.keys(kept).some((id) => id.startsWith(`${n.ns}/`));",
                "answer any namespace the hub keeps buckets in itself, never from Hugging Face",
            ),
            (
                "const out = { \"x-hub-source\": \"huggingface\",",
                "mark every passed-through answer as not checked here",
            ),
            (
                "if (h === \"link\" && origin) v = v.split(upstream).join(origin);",
                "turn a page link back to holohub.io",
            ),
            (
                "const headers = { \"accept-encoding\": \"identity\", \"user-agent\": \"holohub.io\" };",
                "send Hugging Face no credential the person sent",
            ),
            (
                "res.writeHead(405,",
                "refuse a write rather than pass it on",
            ),
        ],
    );
    holds(
        "deploy/caddy/holohub.io.caddy",
        &[(
            "request_header -Authorization",
            "drop the person's credential before the publish service",
        )],
    );
    runs_on_every_change("node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\"");
}

/// `HK-93`: holohub.io answers every bucket operation Hugging Face publishes, for a bucket it keeps and for one it passes through: each read it serves as HK-90 and HK-92 say, and each operation it does not serve with a typed refusal, 405 for a write and 501 NotImplemented for a read, never an answer without a type
#[test]
fn containers_hk_93() {
    holds(
        "deploy/publish/containers.mjs",
        &[
            (
                "if (!readsBucket(req, url)) { refuseWrite(res); return true; }",
                "refuse a write to a bucket it keeps before any route reads it",
            ),
            (
                "if (!readsBucket(req, url)) { refuseWrite(res); return; }",
                "refuse a write to a bucket it passes through, never sending it on",
            ),
            (
                "res.writeHead(501, { \"content-type\": \"application/json\", \"x-error-code\": \"NotImplemented\" })",
                "name a read it does not serve as NotImplemented",
            ),
        ],
    );
    holds(
        "tests/containers/buckets.mjs",
        &[(
            "for (const [method, path, kind] of OPERATIONS) {",
            "ask every published operation of both buckets",
        )],
    );
    runs_on_every_change("node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\"");
}

/// `HK-97`: A page on any origin may read a block the node holds by its CID, the revision each repository is pinned at, and the description of the iroh endpoint: these answers carry Access-Control-Allow-Origin for every origin, and no other containers route does
#[test]
fn containers_hk_97() {
    let server = read("deploy/publish/containers.mjs");
    assert_eq!(
        server.matches(", ANY_ORIGIN)").count(),
        3,
        "deploy/publish/containers.mjs must open exactly the block route, the pins and the iroh description"
    );
    assert!(
        server.contains("b ? sendBytes(200, \"application/vnd.ipld.raw\", b, ANY_ORIGIN)"),
        "deploy/publish/containers.mjs must let a page on any origin read a block"
    );
    assert!(
        server.contains("send(200, await containers.pins(), ANY_ORIGIN)"),
        "deploy/publish/containers.mjs must let a page on any origin read the pins"
    );
    let test = read("tests/containers/publish.mjs");
    for line in [
        "\"a block may be read from any origin\"",
        "\"the pins may be read from any origin\"",
        "\"the node's state is not opened to other origins\"",
    ] {
        assert!(
            test.contains(line),
            "tests/containers/publish.mjs must assert {line}"
        );
    }
    assert!(
        read(".github/workflows/runner.yml").contains("run: node tests/containers/publish.mjs"),
        "runner.yml must run the publish test on every change"
    );
}

/// `HK-108`: A peer fetches every block a file's block list names from a holder in one iroh request, each block checked against the BLAKE3 its CID names as it streams and kept only then; when a holder gives only some, the checked blocks are kept and the rest are asked of the next holder, and the fetch is refused when blocks are missing and no holder is left
#[test]
fn containers_hk_108() {
    word_is_its_table("hubSequence", "HK-108");
    holds(
        "crates/hub-iroh/src/lib.rs",
        &[
            (
                "let request: iroh_blobs::protocol::GetManyRequest = part.iter().copied().collect();",
                "name every block still wanted in one iroh request",
            ),
            (
                "match sequence_decision(want.is_empty(), next.is_some()) {",
                "let the kernel's hubSequence decide what follows each holder",
            ),
            (
                "Next::Refuse => return Err(Refused::Incomplete(want.len())),",
                "refuse, by how many, when blocks are missing and no holder is left",
            ),
            (
                "let still = missing(store, &part).await?;",
                "count as fetched only what the store holds, which iroh checked against each hash",
            ),
        ],
    );
    holds(
        "crates/hub-iroh/tests/sequence.rs",
        &[
            (
                "/../../app/tools/specs/hubSequence.json",
                "hold the crate's decision to the rule table on every request",
            ),
            (
                "matches!(refused, Refused::Incomplete(23)),",
                "show that what a short holder gave is kept and the rest refused with no holder left",
            ),
        ],
    );
}

/// `HK-109`: A device's iroh program answers the runner's block requests on loopback in the holder form the reader already asks, a block by its CID and a run of blocks as one CAR, bringing each from iroh holders as HK-108 says, and serves over iroh every block it holds; a name that is not a hub block's CID is refused, a block no holder gave is answered as not found, and a block a file names is added only when its BLAKE3 is the one its name gives
#[test]
fn containers_hk_109() {
    holds(
        "crates/hub-iroh/src/bridge.rs",
        &[
            (
                "if let Some(cid) = path.strip_prefix(\"/ipfs/\") {",
                "answer a block by its CID, as a blocks holder does",
            ),
            (
                "if path == \"/_car\" {",
                "answer a run of blocks as one CAR, as a blocks holder does",
            ),
            (
                "match fetch_blocks(store, endpoint, holders, cids).await {",
                "bring blocks from iroh holders as HK-108 says",
            ),
            (
                "None => refusal(404, \"missing\", \"no holder gave this block\"),",
                "answer a block no holder gave as not found",
            ),
            (
                "if Hash::new(&bytes) != hash {\n            left += 1;\n            continue;\n        }",
                "add a file's block only when its BLAKE3 is the one its name gives",
            ),
        ],
    );
    holds(
        "crates/hub-iroh/src/main.rs",
        &[(
            ".accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))\n        .spawn();\n    let port: u16",
            "serve over iroh every block the bridge holds",
        )],
    );
    // The reader that checks every byte is unchanged: the bridge is only one more blocks holder to it.
    holds(
        "tests/containers/iroh.mjs",
        &[
            (
                "providers: [`blocks:${device.url}`]",
                "give the runner the device's bridge as its only source",
            ),
            (
                "providers: [`blocks:${next.url}`]",
                "read the revision again from the device that read it",
            ),
        ],
    );
    assert!(
        read(".github/workflows/runner.yml").contains(
            "cargo build --locked -p hub-iroh\n          node tests/containers/iroh.mjs target/debug/hub-iroh\n"
        ),
        "runner.yml must build the bridge and run the reader through it on every change"
    );
}

/// `HK-110`: The device's containers runner answers a registry client for a pinned GGUF model: a tag's manifest is passed on only when the kernel's hubTag bears it out against the pinned revision's descriptor, the model blob is answered with a redirect to the runner's own file route under another host name so its bytes come as checked blocks, any other blob is passed on only when the manifest names it and its bytes are the SHA-256 asked for, and everything else is refused
#[test]
fn containers_hk_110() {
    holds(
        "runner/containers.mjs",
        &[
            (
                "if (tagDecision(tagFacts(manifest, { files: o.rev.files })) !== \"publish\") return unknown(\"MANIFEST_UNKNOWN\");",
                "pass a manifest on only when the kernel's hubTag bears it out against the pinned descriptor",
            ),
            (
                "const file = o.rev.files.find((f) => f.sha256 && `sha256:${f.sha256}` === name && f.path.endsWith(\".gguf\"));",
                "find the model blob among the descriptor's own files",
            ),
            (
                "location: `${otherName(req.headers.host, server.address().port)}/${o.pin.repo}/resolve/${o.pin.commit}/",
                "answer the model blob with a redirect to its own file route under the other host name",
            ),
            (
                "if (!named || named.model || named.size > SMALL_BLOB) return unknown(\"BLOB_UNKNOWN\");",
                "refuse a blob no accepted manifest named, and never ask a model of the store",
            ),
            (
                "if (!bytes || bytes.length !== named.size || `sha256:${sha256Hex(bytes)}` !== name) {",
                "pass a small blob on only when its bytes are the SHA-256 asked for",
            ),
        ],
    );
    holds(
        "tests/containers/registry.mjs",
        &[
            (
                "assert.ok(!store.asked.some((p) => p.includes(sha256(model))), \"the model is never asked of the store\");",
                "show the model's bytes never come from the store",
            ),
            (
                "[404, \"BLOB_UNKNOWN\"], \"a small blob whose bytes are not its SHA-256\");",
                "show a small blob that is not its SHA-256 is refused",
            ),
        ],
    );
    assert!(
        read(".github/workflows/runner.yml")
            .contains("          node tests/containers/registry.mjs\n"),
        "runner.yml must run the registry pull against the device's runner on every change"
    );
}

/// `HK-111`: One command starts a device: it reads the pinned revisions and the hub's iroh endpoint from the hub, starts the iroh bridge with that endpoint and any others it is given as holders, and starts the containers runner with the bridge first and the hub's file routes after it, so a Hugging Face or registry client pointed at the device reads checked blocks with no holder named by hand
#[test]
fn containers_hk_111() {
    holds(
        "runner/device.mjs",
        &[
            (
                "const r = await fetchImpl(`${hub}/_hologram/containers`);",
                "read the pinned revisions from the hub",
            ),
            (
                "const a = await fetchImpl(`${hub}/_hologram/containers/iroh`), about = a.ok ? await a.json() : null;",
                "read the hub's iroh endpoint from the hub",
            ),
            (
                "const known = [...(holder ? [holder] : []), ...holders];",
                "give the bridge the hub's endpoint and any others named as holders",
            ),
            (
                "providers.push(`device:${running.url}`);\n    log(`iroh bridge ${running.id} with ${known.length} holders`);\n  }",
                "ask the bridge first",
            ),
            (
                "for (const r of hubRoutes(hub)) providers.push(`${r.kind}:${r.url}`);",
                "then the routes every reader of the hub has",
            ),
            (
                "take: cacheDir,",
                "have the bridge take in what the device already holds",
            ),
        ],
    );
    holds(
        "tests/containers/device.mjs",
        &[(
            "const hub = await hubOf({ iroh: { endpoint: holder.id, addrs: [`127.0.0.1:${udp}`] }, files: false });",
            "run the device against a hub that serves no file bytes, so every block comes over iroh",
        )],
    );
    assert!(
        read(".github/workflows/runner.yml")
            .contains("          node tests/containers/device.mjs target/debug/hub-iroh\n"),
        "runner.yml must start the device with its bridge on every change"
    );
}

/// `HK-112`: A reader has one list of routes to a model's blocks, in one order: what the device holds, the device's own program, the hub's block holder, holders found by asking a router for the revision's CID, and plain hosts of the file's bytes. A route is used only when the kernel's hubRoute says so: never one that carries a secret, never one that is neither HTTPS nor this machine, and never a found one that points at this machine or into a private network. Every block from every route is checked against its address before it is admitted, so the list decides only who is asked
#[test]
fn containers_hk_112() {
    word_is_its_table("hubRoute", "HK-112");
    holds(
        "web/routes.mjs",
        &[(
            "const rev = await reader.revision(pin.revision, { repo: pin.repo, commit: pin.commit });",
            "serve a descriptor only for the repository and commit it is pinned to",
        )],
    );
    holds(
        "web/routes.mjs",
        &[
            (
                "if (routeDecision(routeFacts(url, source)) !== \"use\") { refused.push({ kind, url: String(url), source }); return; }",
                "use a route only when the kernel's hubRoute says so",
            ),
            (
                "listed(\"device\"); listed(\"blocks\"); listed(\"gateway\");\n  for (const url of found) take(\"gateway\", url, \"found\");\n  listed(\"range\");",
                "keep the one order: the device, the hub's holder, found holders, plain hosts",
            ),
            (
                "export const hubRoutes = (hub) => [{ kind: \"blocks\", url: `${hub}/_hologram/containers` }, { kind: \"range\", url: hub }];",
                "start every reader of a hub from its block holder and its file routes",
            ),
            (
                "credentials: \"omit\", signal: AbortSignal.timeout(ms) });",
                "ask the router without credentials and within a time limit",
            ),
            (
                "if (routeDecision(routeFacts(router, \"listed\")) !== \"use\" || !/^[a-z2-7]{20,120}$/.test(cid ?? \"\")) return none;",
                "never ask a router hubRoute refuses",
            ),
        ],
    );
    holds(
        "runner/containers.mjs",
        &[(
            "const p = readerFor({ pin, routes: listed, router, cache, fetchImpl, limits, log }).then(({ reader, rev, routes }) => {",
            "open every revision through the one reader the browser uses too",
        )],
    );
    holds(
        "web/routes.mjs",
        &[(
            "const { used, refused } = admit({ routes, found: holders });\n  for (const r of refused) log(`route refused (${r.source}): ${r.url}`);\n  const reader = openReader({ providers: providersOf(used, pin, fetchImpl, limits), cache, log });",
            "give the reader only the routes admitted, listed and found alike",
        )],
    );
    assert!(
        read(".github/workflows/runner.yml")
            .contains("        run: node tests/containers/routes.mjs\n"),
        "runner.yml must hold web/routes.mjs to the hubRoute table on every change"
    );
}

/// `HK-102`: A tool running on the person's own machine is used with no setup: when it answers, takes chat requests and has the model, the request goes to it, and a private prompt goes to it only when the prompt stays on the person's own machines; a tool that re-runs a model and gives a receipt is used to check a reply; a tool that does not answer is shown as not running
#[test]
fn containers_hk_102() {
    word_is_its_table_run_by("hubLocal", "HK-102", "node tests/compute/words.mjs");
    holds(
        "web/compute.mjs",
        &[
            (
                "export const goesOf = (stays, prompt) => (stays === \"shared\" && prompt === \"private\" ? \"withheld\" : stays);",
                "never send a private prompt to shared machines",
            ),
            (
                "answers: asked.answers, speaks: local.speaks, goes: goesOf(local.stays, \"private\"),",
                "judge what the page shows as for a private prompt",
            ),
            (
                "return { answers: \"silent\", models: [] };",
                "read any failure to answer as silence",
            ),
        ],
    );
}

/// `HK-103`: Two providers are ordered by one fact the reader chose: the one whose pages state it comes before one whose pages do not, a missing fact is never read as zero, equal numbers and two missing facts stay level, and otherwise the lower number comes first when the reader wants low and the higher when the reader wants high
#[test]
fn containers_hk_103() {
    word_is_its_table_run_by("hubOrder", "HK-103", "node tests/compute/words.mjs");
    holds(
        "web/compute.mjs",
        &[
            (
                "const answer = orderDecision(orderFacts(x, y, want));",
                "order two rows only as the kernel's hubOrder says",
            ),
            (
                "const stated = x !== null && y !== null ? \"both\" : x !== null ? \"first\" : y !== null ? \"second\" : \"neither\";",
                "read a fact that is not stated as absent, never as a number",
            ),
            (
                "if (!Number.isInteger(millionths)) return null;",
                "write no price where none is stated",
            ),
        ],
    );
}

/// `HK-105`: The number of models a page shows is the number of rows in the published browse index, and it is shown only when every sort order of that index lists exactly that many rows and the roll it was built from listed exactly that many; otherwise no number is shown
#[test]
fn containers_hk_105() {
    word_is_its_table_run_by("hubCount", "HK-105", "node tests/browse/count.mjs");
    holds(
        "web/count.mjs",
        &[
            (
                "orders: orders.length > 0 && orders.every((o) => o.rows === n) ? \"agree\" : \"differ\",",
                "hold every sort order to the number of rows",
            ),
            (
                "listed: root.roll?.counts?.listed === n ? \"agree\" : \"differ\",",
                "hold the roll's listed count to the number of rows",
            ),
            (
                "export const modelCount = (root) => (countDecision(countFacts(root)) === \"show\" ? root.rows.count : null);",
                "show the number only as the kernel's hubCount says",
            ),
            (
                "const tenths = Math.floor((n * 10) / unit);",
                "write a short count that never says more than the count",
            ),
        ],
    );
    holds(
        "web/hub.mjs",
        &[
            (
                "const count = shortCount;",
                "write every count by the one rule",
            ),
            (
                "const models = source ? source.models : list.length;",
                "take the home button's number from the one rule",
            ),
            (
                "const whole = source && !byHub && total === source.total ? source.models : total;",
                "take the Models pill's number from the same rule",
            ),
        ],
    );
    for workflow in [".github/workflows/pages.yml", ".github/workflows/roll.yml"] {
        assert!(
            read(workflow).contains("node tests/browse/count.mjs \""),
            "{workflow} must hold the built index to the count rule before it is published"
        );
    }
}

/// `HK-113`: A model page knows which providers serve its model, joined exactly from each provider's public model list: by the Hugging Face id the provider states for a model, else by the provider's own id only when that is exactly an id the catalogue holds; a list that could not be read gives no route, nothing is guessed from a similar name, and the published routes name their format and the stream contract
#[test]
fn containers_hk_113() {
    runs_on_every_change("node tests/stream/routes.mjs");
    holds(
        "tools/stream-routes.mjs",
        &[
            (
                "const id = stated ?? (typeof m.hf === \"string\" ? null : known(m.id.toLowerCase()));",
                "join by the stated id, and by the provider's own id only when none is stated",
            ),
            (
                "if (!Array.isArray(row?.models) || typeof row.provider !== \"string\") continue;",
                "give no route for a list that could not be read",
            ),
        ],
    );
    assert!(
        read(".github/workflows/pages.yml")
            .contains("node tools/stream-routes.mjs web/providers/stream-rows.json"),
        "the publish must build the routes from the published rows"
    );
}

/// `HK-114`: Whatever catalogue says a model has a file with a hash, the index takes the claim only as far as it was checked: a bad signature, an unadmitted source or bytes that say otherwise refuse it; bytes read with the claimed hash, or two agreeing witnesses, make it hold; one witness makes it derived; and a valid claim nobody checked is listed and shown as unchecked; the kernel itself answers every claim, and the indexer asks it rather than restating the rule
#[test]
fn containers_hk_114() {
    word_is_its_table_run_by("hubClaim", "HK-114", "node tests/sources/claim.mjs");
    assert!(
        read(".github/workflows/edge.yml")
            .contains("run: node tests/sources/claim.mjs http://127.0.0.1:8790/app.holo"),
        "the edge must ask the built kernel every claim"
    );
    holds(
        "tools/sources/claim.mjs",
        &[
            (
                "const answer = await kernel.dispatch(request);",
                "ask the kernel how far a claim is taken",
            ),
            (
                "if (answer.length !== 1 || answer[0] >= OUTCOMES.length) refuse(\"index.kernel\", `the kernel answered ${[...answer]} to a claim`);",
                "refuse any answer that is not one of the word's outcomes",
            ),
        ],
    );
    assert!(
        read("app/src/Kernel.lex.tex").contains("HolospaceHubClaim::hubClaimJudge"),
        "the kernel answers operation 10 with the hubClaim word itself"
    );
}

/// `HK-115`: Every catalogue the hub reads by itself is read whole each night and written as κ objects: a source, a listing of its claims in one order cut into pages that each fit one block, every block named by the BLAKE3 κ of its bytes; the same claims give the same listing whatever order they came in, a block that is not its κ is refused, a catalogue that cannot be read to its last page keeps its last whole listing, a catalogue that caps paging is read as overlapping slices whose union is one listing and refused when that union is short of a whole catalogue's stated total, and the signed listings are published under data/sources/ from IPFS only
#[test]
fn containers_hk_115() {
    runs_on_every_change("node tests/sources/claim.mjs");
    holds(
        "tools/sources/read.mjs",
        &[(
            "if (page === null) throw Object.assign(new Error(`page ${n} of ${cat.source.name} could not be read`), { code: \"index.page\" });",
            "never publish part of a catalogue as the whole",
        ), (
            "if (cat.whole && total !== null && new Set(claims.map((c) => c.model)).size < total) {",
            "refuse slices that do not reach a whole catalogue's total",
        )],
    );
    holds(
        "web/sources.mjs",
        &[(
            "if (kappaOf(block) !== kappa) throw Object.assign(new Error(`this block is not ${kappa}`), { code: \"index.kappa\" });",
            "refuse a block that is not its κ",
        )],
    );
    let pages = read(".github/workflows/pages.yml");
    assert!(
        pages.contains("node tests/sources/root.mjs"),
        "the publish must check every listing it signs"
    );
    assert!(
        pages.contains("rm -rf \"$RUNNER_TEMP/pages/data/sources\""),
        "the listings stay off the Pages mirror"
    );
}

/// `HK-116`: A catalogue the hub reads each night is browsed on the Models page from its own published listing: choosing it in Sources pages through its claims in model order and finds a model by the start of its name, every block checked by its κ before a row is drawn; a model only a catalogue lists opens where that catalogue shows it, one this hub has checked keeps its checked answer, a tampered or missing block or a listing of another source is refused, and where no listing is published the page says so
#[test]
fn containers_hk_116() {
    runs_on_every_change("node tests/sources/reader.mjs");
    holds(
        "web/sources.mjs",
        &[(
            "if (p.claims.length !== top.counts[i] || p.claims[0]?.model !== top.firsts[i]) throw",
            "refuse a page that is not the page its listing describes",
        )],
    );
    holds(
        "web/hub.mjs",
        &[
            (
                "got = await catalogueRows(published, st, s.pageSize);",
                "read a chosen catalogue from its own published listing",
            ),
            (
                "const card = (m) => `<a class=\"card\"${m.at ? ` href=\"${esc(m.at)}\" rel=\"noopener\"` : ` data-in href=\"${href(`models/${m.id}/`)}\"`}",
                "open a model only a catalogue lists where that catalogue shows it",
            ),
        ],
    );
}

/// `HK-118`: the local runner reads the hub's kernel, signed index, witness manifests and address snapshot from any of its mirrors: each read goes to the first mirror that answers and holds the path, passing over one that cannot be reached, answers 5xx or does not hold it, so it runs with holohub.io's server down; a URL outside the hub is fetched as asked, a cancelled read is not retried, and with no mirror reachable the failure is thrown; the mirrors are holohub.io and the GitHub Pages mirror unless MIRRORS names others
#[test]
fn containers_hk_118() {
    runs_on_every_change("node tests/runner/mirrors.mjs");
    holds(
        "runner/serve.mjs",
        &[(
            "globalThis.fetch = mirrored(mirrors, globalThis.fetch);",
            "read the hub from its mirrors in turn",
        )],
    );
    holds(
        "runner/mirrors.mjs",
        &[(
            "if (response.status < 500 && response.status !== 404) return response;",
            "pass over a mirror that is failing or does not hold the path",
        )],
    );
}
