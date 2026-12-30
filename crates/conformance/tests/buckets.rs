//! The `buckets` suite: one test per scenario in `features/suites/buckets.feature`.
//!
//! The Buckets page fetches an object by its address and hashes it itself; the
//! kernel's accept rule (HK-10) judges what arrives. What Lean cannot see is
//! whether the store it fetches from is this hub's, names objects honestly, and
//! holds the one the page offers. This reads the store's builder, the site's
//! model as generated, the carried Spaces and the deployment that serves them.

use sha2::{Digest, Sha256};

fn read(path: &str) -> String {
    let full = repo_model::repo_root().join(path);
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("reading {}: {e}", full.display()))
}

/// A source file with its `//` and `#` line comments removed, so a step named
/// only in a comment cannot satisfy the test.
fn code(path: &str) -> String {
    read(path)
        .lines()
        .map(|line| {
            let line = match line.find("//") {
                Some(at) if !line[..at].ends_with(':') => &line[..at],
                _ => line,
            };
            if line.trim_start().starts_with('#') {
                ""
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `HK-28`: The object store holds each object only under the SHA-256 of its bytes, every file a published Space is made of is in it, and the address the Buckets page offers as its example is one the store holds
#[test]
fn buckets_hk_28() {
    // An object's name comes from its bytes, and from nothing else.
    let builder = code("tools/objects.mjs");
    assert!(
        builder.contains(
            "const name = createHash(\"sha256\").update(await readFile(file)).digest(\"hex\");"
        ),
        "tools/objects.mjs must name each object by the SHA-256 of its bytes"
    );
    assert_eq!(
        builder.matches("join(store, ").count(),
        2,
        "tools/objects.mjs writes into the store only under that name (one link, one copy fallback)"
    );
    assert!(
        builder.matches("join(store, name)").count() == 2,
        "every write into the store is under the computed name"
    );
    // Every published Space file: the store reads the whole release tools/spaces.mjs assembled (HK-27).
    assert!(
        builder.contains("filesUnder(join(release, \"spaces\"))"),
        "tools/objects.mjs must take every file of the published Spaces"
    );
    let deploy = code("deploy/spaces/deploy.sh");
    let spaces_at = deploy
        .find("tools/spaces.mjs")
        .expect("the deploy assembles the Spaces");
    let objects_at = deploy
        .find("tools/objects.mjs")
        .expect("the deploy builds the object store");
    assert!(
        objects_at > spaces_at,
        "the store is built from the assembled Spaces, so after them"
    );

    // The page reads the store at /api/v1/objects/<address>, which the deployment answers from it.
    let caddy = code("deploy/caddy/holohub.io.caddy");
    assert!(
        caddy.contains("/api/v1/objects/sha256:")
            && caddy.contains("rewrite * /objects/sha256/{re.object.1}"),
        "Caddy must answer /api/v1/objects/sha256:<hex> from the store"
    );

    // The example the kernel serves is the SHA-256 of a Space manifest this repository carries.
    let site = read("app/src/Site.lex.tex");
    let marker = "\\\"example\\\":\\\"sha256:";
    let at = site
        .find(marker)
        .expect("the Buckets screen offers an example address")
        + marker.len();
    let hex: String = site[at..].chars().take(64).collect();
    assert!(
        hex.chars().all(|c| c.is_ascii_hexdigit()) && hex.len() == 64,
        "the example is a SHA-256 address"
    );
    // The command the screen prints fetches that same object; an address appearing anywhere else on the screen must
    // be it too, so the page never offers one object to click and another to copy.
    let screen_start = site[..at]
        .rfind("\\\"title\\\":\\\"Buckets\\\"")
        .expect("the example is on the Buckets screen");
    let screen_end = at
        + site[at..]
            .find("\\\"docsRoute\\\"")
            .expect("the Buckets screen ends");
    let screen = &site[screen_start..screen_end];
    assert!(
        screen.contains(&format!("/api/v1/objects/sha256:{hex} | sha256sum")),
        "the Buckets command must fetch the example object, sha256:{hex}"
    );
    for (i, _) in screen.match_indices("sha256:") {
        let addr: String = screen[i + 7..].chars().take(64).collect();
        if addr.len() == 64 && addr.chars().all(|c| c.is_ascii_hexdigit()) {
            assert_eq!(
                addr, hex,
                "the Buckets screen names sha256:{addr}, which is not its example"
            );
        }
    }
    let spaces = repo_model::repo_root().join("spaces");
    let held = std::fs::read_dir(&spaces)
        .expect("this repository carries the Spaces")
        .flatten()
        .filter_map(|entry| std::fs::read(entry.path().join("manifest.json")).ok())
        .any(|manifest| sha256(&manifest) == hex);
    assert!(
        held,
        "the example sha256:{hex} is not the manifest of any Space the store holds"
    );
}

/// `HK-94`: A bucket folder that holds SKILL.md is shown as a skill, by the name and description its own front matter gives, and a bucket's skills are listed from its file listing alone: a folder without SKILL.md, or a SKILL.md without a name, is shown as plain files
#[test]
fn buckets_hk_94() {
    // The reader takes a skill from SKILL.md's own front matter, and a bucket's skills from its listing.
    let reader = code("web/skill.mjs");
    for (line, why) in [
        (
            "if (e.type !== \"file\" || !/(^|\\/)SKILL\\.md$/.test(e.path)) continue;",
            "find a skill only by a file named SKILL.md",
        ),
        (
            "const matter = /^\\uFEFF?---\\r?\\n([\\s\\S]*?)\\r?\\n---(\\r?\\n|$)/.exec(text);",
            "read front matter only at the head of the file",
        ),
        (
            "return name ? { name, description: field(matter[1], \"description\") } : null;",
            "declare no skill without a name",
        ),
    ] {
        assert!(reader.contains(line), "web/skill.mjs must {why}");
    }
    // The page shows what the reader returns, and asks nothing else what a skill is.
    let page = code("web/hub.mjs");
    for (line, why) in [
        (
            "return r.ok ? skillOf(await r.text()) : null;",
            "name a skill from the bytes of its SKILL.md",
        ),
        (
            "const folders = all.ok ? skillsIn(await all.json(), prefix) : [];",
            "list a bucket's skills from its file listing",
        ),
    ] {
        assert!(page.contains(line), "web/hub.mjs must {why}");
    }
    // The behaviour itself is exercised on every change.
    let test = code("tests/containers/buckets.mjs");
    assert!(
        test.contains("\"front matter without a name declares no skill\"")
            && test.contains("\"the folders that hold SKILL.md, and no other\""),
        "tests/containers/buckets.mjs must exercise the reader"
    );
    assert!(
        code(".github/workflows/runner.yml")
            .contains("run: node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\""),
        "runner.yml must run the bucket test on every change"
    );
}

/// `HK-95`: The one search bar in the header finds public buckets and skills beside models and Spaces: a bucket by its name and a skill by the name of its folder, each opening its own page, and never a row that some word of the query does not match
#[test]
fn buckets_hk_95() {
    let reader = code("web/skill.mjs");
    assert!(
        reader.contains("return rows.filter((row) => words.every((w) => row.text.toLowerCase().includes(w))).slice(0, most);"),
        "web/skill.mjs must find a row only when every word of the query is in it"
    );
    let page = code("web/hub.mjs");
    for (line, why) in [
        (
            "return { buckets: found(buckets, q, 3), skills: found(skills, q, 4) };",
            "search buckets and skills with the one rule",
        ),
        (
            "return r.ok ? skillsIn(await r.json()).map((folder) => ({ bucket: row.id, folder, text: folder.split(\"/\").pop() })) : [];",
            "find a skill by the name of its folder",
        ),
        (
            "if (bucketRows.length) parts.push(section(s.storage, bucketRows));",
            "show the buckets a query finds in the header's panel",
        ),
        (
            "if (skillRows.length) parts.push(section(s.skills, skillRows));",
            "show the skills a query finds in the header's panel",
        ),
    ] {
        assert!(page.contains(line), "web/hub.mjs must {why}");
    }
    let test = code("tests/containers/buckets.mjs");
    assert!(
        test.contains("\"a row that lacks one word is not found\""),
        "tests/containers/buckets.mjs must exercise the search rule"
    );
    assert!(
        code(".github/workflows/runner.yml")
            .contains("run: node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\""),
        "runner.yml must run the bucket test on every change"
    );
}

/// `HK-96`: A read of a file in a bucket the hub keeps that names the ETag the reader already holds is answered 304 with no body and without reading a block; a read that names any other ETag is answered with the file
#[test]
fn buckets_hk_96() {
    let server = code("deploy/publish/containers.mjs");
    let answer = server
        .find("if (held(q.headers[\"if-none-match\"], entry.sha256)) { r.writeHead(304,")
        .expect("deploy/publish/containers.mjs must answer 304 to the ETag a reader holds");
    let read = server
        .find("first = await readObject(entry, get,")
        .expect("deploy/publish/containers.mjs must read a file's first window");
    assert!(
        answer < read,
        "the 304 must be decided before any block is read"
    );
    assert!(
        server.contains("some((t) => t === \"*\" || t === `\"${etag}\"`)"),
        "deploy/publish/containers.mjs must match only the file's own ETag"
    );
    let test = code("tests/containers/buckets.mjs");
    for line in [
        "\"the ETag the reader holds is answered 304 with no body\"",
        "\"any other ETag is answered as a plain read is\"",
    ] {
        assert!(
            test.contains(line),
            "tests/containers/buckets.mjs must assert {line}"
        );
    }
    assert!(
        code(".github/workflows/runner.yml")
            .contains("run: node tests/containers/buckets.mjs \"$RUNNER_TEMP/hf/bin/python\""),
        "runner.yml must run the bucket test on every change"
    );
}
