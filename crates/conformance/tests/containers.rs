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
                "const p = reader.revision(pin.revision, { repo: pin.repo, commit: pin.commit }).then((rev) => {",
                "serve a descriptor only for the repository and commit it is pinned to",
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

/// `HK-97`: A page on any origin may read a block the node holds by its CID, and the description of the iroh endpoint: both answers carry Access-Control-Allow-Origin for every origin, and no other containers route does
#[test]
fn containers_hk_97() {
    let server = read("deploy/publish/containers.mjs");
    assert_eq!(
        server.matches(", ANY_ORIGIN)").count(),
        2,
        "deploy/publish/containers.mjs must open exactly the block route and the iroh description"
    );
    assert!(
        server.contains("b ? sendBytes(200, \"application/vnd.ipld.raw\", b, ANY_ORIGIN)"),
        "deploy/publish/containers.mjs must let a page on any origin read a block"
    );
    let test = read("tests/containers/publish.mjs");
    for line in [
        "\"a block may be read from any origin\"",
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

/// `HK-102`: A tool running on the person's own machine is used with no setup: when it answers, takes chat requests and has the model, the request goes to it, and a private prompt goes to it only when the prompt stays on the person's own machines; a tool that re-runs a model and gives a receipt is used to check a reply; a tool that does not answer is shown as not running
#[test]
fn containers_hk_102() {
    word_is_its_table_run_by("hubLocal", "HK-102", "node tests/compute/words.mjs");
    holds(
        "web/compute.mjs",
        &[
            (
                "if (stays === \"shared\" && prompt === \"private\") return \"skip\";",
                "never send a private prompt to shared machines",
            ),
            (
                "answers: asked.answers, speaks: local.speaks, stays: local.stays, prompt: \"private\",",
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
                "const answer = orderDecision({ first: stated(x), second: stated(y), size, want });",
                "order two rows only as the kernel's hubOrder says",
            ),
            (
                "const stated = (n) => (n === null ? \"absent\" : \"stated\");",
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
