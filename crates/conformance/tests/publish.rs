//! The `publish` suite: one test per scenario in `features/suites/publish.feature`.
//!
//! Lean checks the proofs when `just vv` proves `app/`. These tests hold fixed
//! what each proof is about: the condition no input may meet, the theorem
//! saying none does, the decision it is about, and the JavaScript that carries
//! that decision out, line for line.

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

/// The body of the top-level declaration named `name`, up to its closing brace.
fn declaration<'a>(model: &'a str, name: &str) -> &'a str {
    let start = model
        .find(&format!("\n  name: {name},\n"))
        .unwrap_or_else(|| panic!("{name} is not declared"));
    let end = model[start..]
        .find("\n}\n")
        .unwrap_or_else(|| panic!("{name} is not closed"));
    &model[start..start + end]
}

/// The condition no input may meet, and the theorem that says none does.
fn pinned(
    module: &str,
    breaks: &str,
    condition: &str,
    theorem: &str,
    arguments: &str,
    axioms: &str,
) {
    let path = format!("app/src/Proofs/{module}.lex.tex");
    let model = read(&path);
    assert!(
        declaration(&model, breaks).ends_with(&format!("  body: {condition}")),
        "the condition of {breaks} in {path} changed"
    );
    let holds = declaration(&model, theorem);
    assert!(
        holds.contains(&format!("statement: (({breaks} {arguments}) = false),"))
            && holds.contains("proof: linear_arithmetic")
            && holds.contains(&format!("axioms: [{axioms}]")),
        "{theorem} must state, for every input, that none meets {breaks}, on exactly {axioms}"
    );
    assert!(
        read("app/lexlean.toml").contains(&format!("\"src/Proofs/{module}.lex.tex\"")),
        "{path} must be a build entrypoint, or Lean never checks {theorem}"
    );
}

/// `HK-65`: A release is named by the BLAKE3 of its canonical root, which lists the repository, the revision and every file's path, size and BLAKE3, so a change to any of them changes the name and the order they are given in does not
#[test]
fn publish_hk_65() {
    let release = read("web/release.mjs");
    for (needed, why) in [
        (
            r#"export const FORMAT = "hologram.hub.release/1";"#,
            "name the root's format",
        ),
        (
            "return { path, size: f.size, blake3: f.blake3 };",
            "list each file by path, size and BLAKE3, and nothing else",
        ),
        (
            "listed.sort((a, b) => byBytes(a.path, b.path));",
            "order the files by the UTF-8 bytes of their paths",
        ),
        (
            "return enc.encode(JSON.stringify({ format: FORMAT, repo, revision, files: listed }));",
            "write the root in one fixed key order with no whitespace",
        ),
        (
            "return hash(canonicalRoot(root));",
            "name a release by the hash of its canonical root",
        ),
        (
            r#"if (seen.has(path)) malformed("path", `${path} is listed twice`);"#,
            "refuse a root that lists a file twice",
        ),
    ] {
        assert!(release.contains(needed), "web/release.mjs must {why}");
    }
    assert!(
        read("docs/releases.md").contains("`hologram.hub.release/1`"),
        "docs/releases.md must specify the root"
    );
    assert!(
        read(".github/workflows/runner.yml").contains("node tests/publish/release.mjs"),
        "the release checks must run on every change"
    );
}

/// `HK-66`: A release counts as published by an account only when that account's PrismID passkey signs the release's name for its repository under every check of prism/identity/1, the signing key is not revoked, and the account owns the repository's namespace; the kernel decides, and Lean proves acceptance needs all three
#[test]
fn publish_hk_66() {
    pinned(
        "PublishOwner",
        "breaksPublishOwner",
        "(((Publish::publishDecision signed) =? (Publish::publishAccept)) && (not ((((project signed holds) =? 1) && ((project signed live) =? 1)) && ((project signed owner) =? 1))))",
        "publishOwnerHolds",
        "signed",
        "Classical.choice, Quot.sound, propext",
    );
    let model = read("app/src/Publish.lex.tex");
    assert!(
        declaration(&model, "publishDecision").ends_with("  body: (if ((project signed holds) =? 1) then (if ((project signed live) =? 1) then (if ((project signed owner) =? 1) then (publishAccept) else (publishNotOwner)) else (publishRevoked)) else (publishForged))"),
        "publishDecision changed"
    );
    let release = read("web/release.mjs");
    for (needed, why) in [
        (
            "export const publishDecision = (holds, live, owner) => (holds === 1 ? (live === 1 ? (owner === 1 ? ANSWER.accept : ANSWER.notOwner) : ANSWER.revoked) : ANSWER.forged);",
            "carry out the kernel's publishDecision",
        ),
        (
            "accept: 50, forged: 51, notOwner: 52, revoked: 53,",
            "answer with the kernel's codes",
        ),
        (
            r#"import { IdentityError, acceptRecord, verifySigned } from "../frame/panels.mjs";"#,
            "check signatures with the frame's prism/identity/1 checks, not its own",
        ),
        (
            "export const releaseMessage = (repo, name) => `prism/identity/release/1\\n${repo}\\n${name}`;",
            "have the passkey sign the repository and the release's name",
        ),
        (
            "return { answer: publishDecision(holds, live, owner), name, repo,",
            "answer only what the kernel's rule decides",
        ),
    ] {
        assert!(release.contains(needed), "web/release.mjs must {why}");
    }
}

/// `HK-67`: An account owns a namespace only by a claim its PrismID passkey signs, and the first claim recorded wins; a namespace Hugging Face lists cannot be claimed, so no one takes a name they do not hold
#[test]
fn publish_hk_67() {
    pinned(
        "ClaimFirst",
        "breaksClaimFirst",
        "(((Publish::claimDecision claim) =? (Publish::claimAccept)) && (not ((((project claim holds) =? 1) && ((project claim taken) =? 0)) && ((project claim listed) =? 0))))",
        "claimFirstHolds",
        "claim",
        "Classical.choice, Quot.sound, propext",
    );
    let model = read("app/src/Publish.lex.tex");
    assert!(
        declaration(&model, "claimDecision").ends_with("  body: (if ((project claim holds) =? 1) then (if ((project claim taken) =? 0) then (if ((project claim listed) =? 0) then (claimAccept) else (claimReserved)) else (claimTaken)) else (publishForged))"),
        "claimDecision changed"
    );
    let release = read("web/release.mjs");
    for (needed, why) in [
        (
            "export const claimDecision = (holds, taken, listed) => (holds === 1 ? (taken === 0 ? (listed === 0 ? ANSWER.claimAccept : ANSWER.claimReserved) : ANSWER.claimTaken) : ANSWER.forged);",
            "carry out the kernel's claimDecision",
        ),
        (
            "export const claimMessage = (namespace, account) => `prism/identity/claim/1\\n${namespace}\\n${account}`;",
            "have the passkey sign the namespace and the account claiming it",
        ),
        (
            "const holds = record && record.account === account && !revoked.has(record.key) ? 1 : 0;",
            "count a claim only when a live key of the account it names signed it",
        ),
        (
            "const taken = owners.has(key) && owners.get(key) !== account ? 1 : 0;",
            "refuse a namespace another account already holds",
        ),
        (
            "return { answer: claimDecision(holds, taken, listed.has(key) ? 1 : 0),",
            "refuse a namespace Hugging Face lists",
        ),
    ] {
        assert!(release.contains(needed), "web/release.mjs must {why}");
    }
}

/// `HK-68`: The PrismID sign-in page signs, in its sign mode, only a release or a namespace claim an app asks for, shows the visitor what it signs and for which site, and answers with the assertion and the key records that lead to the account; a session, a binding or a revocation asked for in that mode is ignored
#[test]
fn publish_hk_68() {
    let page = read("identity/id.mjs");
    for (needed, why) in [
        (
            r#"const RELEASE = /^prism\/identity\/release\/1\n([A-Za-z0-9][\w.-]{0,95})\/([A-Za-z0-9][\w.-]{0,95})\n([0-9a-f]{64})$/;"#,
            "take, as a release, only a whole release statement",
        ),
        (
            r#"const CLAIM = /^prism\/identity\/claim\/1\n([A-Za-z0-9][\w.-]{0,95})\n([\w-]{43})$/;"#,
            "take, as a claim, only a whole claim statement",
        ),
        (
            r#"const validSign = (r) => r?.type === `${SPEC}/request` && r.mode === "sign" && typeof r.message === "string" && (RELEASE.test(r.message) || CLAIM.test(r.message));"#,
            "sign in its sign mode nothing but a release or a claim",
        ),
        (
            "if (!valid(data) && !validSign(data)) return;",
            "ignore any other request",
        ),
        (
            r#"$("asked").textContent = signing ? asked(request.message, app) : "";"#,
            "show the visitor what is asked, and by which site",
        ),
        (
            r#"send({ type: "signed", message: request.message, assertion: signed, records });"#,
            "answer with the assertion and the key records to the account",
        ),
        (
            r#"return fail("No Prism passkey answered. Sign with the device that holds your account.");"#,
            "never offer a new account for a statement an app asked for",
        ),
    ] {
        assert!(page.contains(needed), "identity/id.mjs must {why}");
    }
    // The release statement is the one web/release.mjs checks.
    assert!(
        read("web/release.mjs").contains(
            "export const releaseMessage = (repo, name) => `prism/identity/release/1\\n${repo}\\n${name}`;"
        ),
        "the page must sign the statement the hub checks"
    );
    assert!(
        read("identity/PROTOCOL.md").contains("\n## Sign\n"),
        "identity/PROTOCOL.md must specify the sign mode"
    );
    let tests = read("identity/test.mjs");
    for case in [
        "a sign request names what it signs, and the passkey signs exactly that",
        "a claim is asked in plain words and signed for the account",
        "sign mode signs nothing that acts as the account: a session, a binding or a revocation is ignored",
    ] {
        assert!(tests.contains(case), "identity/test.mjs must test: {case}");
    }
    assert!(
        read(".github/workflows/try-page.yml").contains("run: npm run test:identity"),
        "the sign-in page's tests must run on every change"
    );
}

/// `HK-69`: A publisher addresses a local model and signs its release, and claims its namespace, with a Prism passkey from one command, which checks the answer with the hub's own checks before it writes anything, so what it writes any client accepts as signed by that account
#[test]
fn publish_hk_69() {
    let tool = read("tools/release.mjs");
    for (needed, why) in [
        (
            r#"if (entry.isDirectory() && (entry.name === ".git" || entry.name === ".hologram")) continue;"#,
            "address the model's files and not the repository's bookkeeping",
        ),
        (
            "for await (const chunk of createReadStream(path)) h.update(chunk);",
            "name each file by the BLAKE3 of its own bytes, read whole",
        ),
        (
            r#"if (answer.message !== message) throw new Error("the page signed another statement");"#,
            "refuse an answer for any other statement",
        ),
        (
            "const written = await check(answer);\n          await writeFile(out,",
            "write only what its check accepted",
        ),
        (
            "const who = await releaseSigner(signed, { origins, hash });\n      if (!who) throw new Error(\"the signature does not hold\");",
            "check a release with the hub's own checks",
        ),
        (
            "if (record.account !== account) throw new Error(`signed by account ${record.account}, not ${account}`);",
            "write a claim only when the account it names signed it",
        ),
        (
            r#"server.listen(port, "127.0.0.1","#,
            "serve its signing page on this machine only",
        ),
    ] {
        assert!(tool.contains(needed), "tools/release.mjs must {why}");
    }
    let release = read("web/release.mjs");
    assert!(
        release.contains("export async function releaseSigner(signed, { origins, hash }) {")
            && release.contains("const record = await signer(signed.assertion, signed.records, releaseMessage(signed.root.repo, name), origins);"),
        "web/release.mjs must name a release's signer with the same checks it publishes by"
    );
    assert!(
        read(".github/workflows/try-page.yml").contains("run: node tests/publish/release-cli.mjs"),
        "the end-to-end publish must run on every change"
    );
    assert!(
        read("identity/publish.mjs")
            .contains(r#"source: { repository: "Hologram-Technologies/hub", commit }"#),
        "the sign-in page must name the repository it is built from"
    );
}

/// `HK-71`: The hub's ledger records a namespace claim or a signed release only when the hub's own checks accept it, with the ledger's owners, the namespaces Hugging Face lists and the keys the registry has revoked, refusing when a source cannot be asked, and records a release only after every file under the IPFS directory it names is the size and BLAKE3 its signed root names, then keeps those bytes; the ledger is served whole, each entry with its signature
#[test]
fn publish_hk_71() {
    let ledger = read("deploy/publish/ledger.mjs");
    for (needed, why) in [
        (
            r#"import { ANSWER, namespaceOf, verifyClaim, verifyRelease } from "../../web/release.mjs";"#,
            "check claims and releases with the code a client runs",
        ),
        (
            "if (v.answer !== ANSWER.claimAccept) refuse(",
            "record a claim only when the kernel's claimDecision accepts it",
        ),
        (
            "if (v.answer !== ANSWER.accept) refuse(",
            "record a release only when the kernel's publishDecision accepts it",
        ),
        (
            "try { return await source(); } catch (error) { refuse(`${what} could not be checked:",
            "refuse when Hugging Face or the registry cannot be asked",
        ),
        (
            "if (!account) refuse(\"no account has claimed the namespace\");",
            "refuse a release in an unclaimed namespace",
        ),
        (
            "if (seen.length !== f.size || seen.blake3 !== f.blake3) refuse(`${f.path} is not the bytes the release names`);",
            "check every file's bytes against the signed root",
        ),
        (
            "for (const path of under.keys()) if (!named.has(path)) refuse(`${path} is in the directory but not in the release`);",
            "refuse a directory that holds more than the release",
        ),
        (
            "is not the bytes the release names`);\n        }\n        await call(\"pin/add\", { arg: cid, progress: false }",
            "pin a release only after every file is checked, so a refused one leaves stored files alone",
        ),
        (
            "let queue = Promise.resolve();\n  const serial = (work) => (queue = queue.then(work, work));",
            "record one entry at a time, so claims are ordered",
        ),
        (
            "ledger.releases.push({ name: v.name, repo: v.repo, account: v.account, cid, at: Date.now(), root: signed.root, assertion: signed.assertion, records: signed.records });",
            "keep each release with its signature, to be checked again",
        ),
    ] {
        assert!(ledger.contains(needed), "deploy/publish/ledger.mjs must {why}");
    }
    let service = read("deploy/publish/publish.mjs");
    assert!(
        service.contains(
            "if (await ledgerRoute(ledger, req, (code, body) => send(res, code, body))) return;"
        ) && service.contains("listed: (namespace) => huggingFaceLists(namespace),")
            && service.contains("revokedOf: (account) => registryRevoked(account),"),
        "the publish service must serve the ledger with the real sources"
    );
    assert!(
        read("deploy/caddy/holohub.io.caddy").contains("handle /_hologram/ledger* {"),
        "the route record must route the ledger to the service"
    );
    assert!(
        read("deploy/publish/Dockerfile").contains(
            "COPY web/release.mjs web/pieces.mjs web/piece-hash.mjs web/piece-hash.wasm web/"
        ),
        "the service's image must hold the checks the ledger runs"
    );
    assert!(
        read(".github/workflows/runner.yml").contains("run: node tests/publish/ledger.mjs"),
        "the ledger's behaviour must be exercised on every change"
    );
}

/// `HK-100`: The site carries the model it was generated from: model.json lists every LexLean source of the kernel with its size and SHA-256, the signed site root names the SHA-256 of that list, and a list naming a source whose bytes differ, or missing one, is refused
#[test]
fn publish_hk_100() {
    let tool = read("tools/model-list.mjs");
    for (line, why) in [
        (
            "if (mine.sha256 !== f.sha256 || mine.size !== f.size) throw new ModelRefused(`${f.path} is not the bytes ${MODEL_NAME} names`);",
            "refuse a list naming a source whose bytes differ",
        ),
        (
            "if (here.size) throw new ModelRefused(`${MODEL_NAME} does not name ${[...here.keys()][0]}`);",
            "refuse a list that misses a source",
        ),
        (
            "for await (const path of walk(join(app, \"src\"))) paths.push(path);",
            "list every source of the kernel",
        ),
    ] {
        assert!(tool.contains(line), "tools/model-list.mjs must {why}");
    }
    let pages = read(".github/workflows/pages.yml");
    for (line, why) in [
        (
            "node tools/model-list.mjs app \"$RUNNER_TEMP/pages\"",
            "write the model's list into the site",
        ),
        (
            "node tools/model-list.mjs --check \"$RUNNER_TEMP/pages/model.json\" app",
            "check the list against the checkout",
        ),
        (
            "model=$(sha256sum < \"$RUNNER_TEMP/pages/model.json\" | cut -c1-64)",
            "name the list's SHA-256 in the root it signs",
        ),
    ] {
        assert!(pages.contains(line), "pages.yml must {why}");
    }
    assert!(
        pages.find("node tools/model-list.mjs app").unwrap()
            < pages.find("node tools/site-manifest.mjs").unwrap(),
        "pages.yml must list the model before the site's files, so the site's list names it"
    );
    let test = read("tests/publish/model.mjs");
    for needed in [
        "src/Site.lex.tex is not the bytes model.json names",
        "model.json does not name src/Extra.lex.tex",
        "which the model does not hold",
    ] {
        assert!(
            test.contains(needed),
            "tests/publish/model.mjs must check: {needed}"
        );
    }
    assert!(
        read(".github/workflows/runner.yml").contains("node tests/publish/model.mjs"),
        "runner.yml must run tests/publish/model.mjs"
    );
}

/// `HK-101`: The server keeps the signed statement and the Sigstore bundle of the site it publishes and serves both as the bytes it was given, with the model the statement names, so a device can check what holohub.io serves without trusting the server; a statement naming a model that is not a SHA-256 is refused
#[test]
fn publish_hk_101() {
    let server = read("deploy/publish/publish.mjs");
    for (line, why) in [
        (
            "if (s.model !== undefined && !/^[0-9a-f]{64}$/.test(s.model)) refuse(\"the statement names a model that is not a SHA-256\");",
            "refuse a model that is not a SHA-256",
        ),
        (
            "if (statement.model && manifest.files.find((f) => f.path === MODEL)?.sha256 !== statement.model) refuse(`${MODEL} is not the model the statement names`);",
            "publish a named model only when the site carries that list",
        ),
        (
            "await writeFile(`${statePath}.signed.new`, JSON.stringify({ root, statement: text, bundle }) + \"\\n\");",
            "keep the statement and bundle as given",
        ),
        (
            "return kept.root === (await state()).root ? kept : null;",
            "serve a statement only for the root that is published",
        ),
        (
            "return sendBytes(res, 200, \"application/json\", Buffer.from(kept.statement), ANY_ORIGIN);",
            "serve the statement as the bytes it was given",
        ),
    ] {
        assert!(server.contains(line), "deploy/publish/publish.mjs must {why}");
    }
    let test = read("tests/publish/publish.mjs");
    for needed in [
        "the published root's statement and bundle are kept as the bytes they were given",
        "a statement naming a model the site does not carry is refused, and the published site stands",
        "a statement naming a model that is not a SHA-256 is refused",
    ] {
        assert!(test.contains(needed), "tests/publish/publish.mjs must check: {needed}");
    }
}
