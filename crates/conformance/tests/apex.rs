//! The `apex` suite: one test per scenario in `features/suites/apex.feature`.
//!
//! holohub.io answers only from this repository: the edge, the Spaces and
//! their object store by the routes in `deploy/caddy/holohub.io.caddy`, and
//! everything else from this repository's site. A command the site prints is a
//! promise about what the apex answers, so this reads every command in the
//! site's model as generated and the route record that serves it.

fn read(path: &str) -> String {
    let full = repo_model::repo_root().join(path);
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("reading {}: {e}", full.display()))
}

/// The route record with its `#` comments removed, so a route named only in a
/// comment cannot satisfy the test.
fn routes() -> String {
    read("deploy/caddy/holohub.io.caddy")
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Every string the site's model prints as a command: each `command`, each
/// entry of `commands`, and the command of each `tools` row. The model is
/// JSON escaped inside LexLean, so quotes arrive as `\"`.
fn commands(site: &str) -> Vec<String> {
    let text = site.replace("\\\"", "\"");
    let mut out = Vec::new();
    let mut rest = text.as_str();
    while let Some(at) = rest.find("\"command\":\"") {
        rest = &rest[at + 11..];
        out.push(rest[..rest.find('"').expect("a closed command")].to_string());
    }
    // `commands` is a list of strings; `tools` a list of [label, command] rows.
    for (key, close, every) in [("\"commands\":[", "]", 1), ("\"tools\":[", "]]", 2)] {
        let mut rest = text.as_str();
        while let Some(at) = rest.find(key) {
            rest = &rest[at + key.len()..];
            let list = &rest[..rest.find(close).expect("a closed list")];
            let strings: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
            out.extend(
                strings
                    .iter()
                    .skip(every - 1)
                    .step_by(every)
                    .map(|s| s.to_string()),
            );
        }
    }
    out
}

/// The path a `curl` command asks the apex for, when it names the apex.
fn apex_path(command: &str) -> Option<String> {
    let url = command
        .split_whitespace()
        .skip(1)
        .find(|w| !w.starts_with('-'))?;
    let url = url
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    let rest = url.strip_prefix("holohub.io")?;
    Some(if rest.is_empty() {
        "/".to_string()
    } else {
        rest.to_string()
    })
}

/// `HK-30`: Every command the model page gives a tool is one whose requests the apex routes to this repository, so the site never offers a command that reaches nothing
#[test]
fn apex_hk_30() {
    let routes = routes();
    // The Hugging Face dialect is the one a tool speaks to the apex, and the record sends it to this repository's edge.
    assert!(
        routes.contains(
            r"path_regexp edge ^(/api/|/(datasets/|spaces/)?([^/]+/)?[^/]+/(resolve|raw)/|/(datasets/)?[^/]+/[^/]+/user-access-report$|/docs/.+\.md$|/docs/[^/]+/llms(-full)?(/[^/]+)?\.txt$|/papers/[^/]+\.md$|/mcp$)"
        )
            && routes.contains("reverse_proxy hub-edge:8787"),
        "the route record must send the Hugging Face dialect to this repository's edge"
    );
    // OCI and Ollama clients speak /v2/. The edge answers a manifest and a blob there (HK-106) and nothing else of
    // this repository's answers under it, so the record routes those two and no other /v2 path.
    let v2: Vec<&str> = routes.lines().filter(|l| l.contains("/v2")).collect();
    assert_eq!(
        v2,
        [r"	@registry path_regexp registry ^/v2/[^/]+/[^/]+/(manifests|blobs)/[^/]+$"],
        "the route record may route /v2 only for a registry manifest and a blob, which the edge answers"
    );
    for upstream in routes
        .lines()
        .filter_map(|l| l.trim().strip_prefix("reverse_proxy "))
    {
        let upstream = upstream.trim_end_matches(" {");
        assert!(
            ["hub-edge:8787", "hub-spaces:8080", "hub-ipfs:8080", "hub-publish:8790"].contains(&upstream),
            "the apex may answer only from this repository's edge, Spaces, site and publish service, not {upstream}"
        );
    }

    let printed = commands(&read("app/src/Site.lex.tex"));
    assert!(
        printed
            .iter()
            .any(|c| c.starts_with("HF_ENDPOINT=https://{host} ")),
        "the model page must give a tool its command: {printed:?}"
    );
    for command in &printed {
        let tool = command
            .split_whitespace()
            .find(|w| !w.contains('='))
            .unwrap_or("");
        assert!(
            !["ollama", "oras", "docker", "podman"].contains(&tool),
            "{command} needs /v2/, which the apex does not route"
        );
        if tool != "curl" {
            continue;
        }
        if let Some(path) = apex_path(command) {
            assert!(
                answered(&path, &routes),
                "{command} asks the apex for {path}, which no route sends to a runner of this repository"
            );
        }
    }
}

/// Whether the record answers a tool's request for `path`: the edge's
/// Hugging Face dialect, the object store, or, for the bare name, the guide.
fn answered(path: &str, routes: &str) -> bool {
    let segments: Vec<&str> = path.split('/').collect();
    path.starts_with("/api/models")
        || (path.starts_with("/via/") && path.contains("/resolve/"))
        || (segments.len() > 4 && segments[3] == "resolve" && !path.starts_with("/via/"))
        || path.starts_with("/api/v1/objects/sha256:")
        // The bucket API is answered only while the record still hands it to the publisher (HK-90, HK-92).
        || (path.starts_with("/api/buckets/")
            && block(routes, HTTPS).contains("@buckets path_regexp buckets ^/(api/buckets(/.*)?|"))
        || (path == "/" && block(routes, HTTPS).contains(&tool_route()))
}

const HTTPS: &str = "holohub.io, hub.uor.foundation {";
const HTTP: &str = "http://holohub.io, http://hub.uor.foundation {";

/// One site block of the record, every line trimmed, from its address line to
/// the next site block's or the end. A block that is absent is empty.
fn block(routes: &str, head: &str) -> String {
    let lines: Vec<&str> = routes.lines().map(str::trim).collect();
    let Some(start) = lines.iter().position(|l| *l == head) else {
        return String::new();
    };
    lines[start..]
        .iter()
        .skip(1)
        .take_while(|l| **l != HTTPS && **l != HTTP)
        .copied()
        .collect::<Vec<_>>()
        .join(
            "
",
        )
}

/// The IPNS name the site is published under, which the IPFS node beside the
/// edge (hub-ipfs) holds the key of and answers from.
const SITE: &str = "/ipns/k51qzi5uqu5dkpoiv0jurj70yzdhkjiley60rli7jaqaxvf30caqtmlm9z2jfk";

/// The route that sends a tool's bare request to the guide the site publishes.
fn tool_route() -> String {
    [
        "@tool {".to_string(),
        "path /".to_string(),
        "header_regexp tool User-Agent ^(curl|Wget|HTTPie|xh)/".to_string(),
        "}".to_string(),
        "header / Vary User-Agent".to_string(),
        "handle @tool {".to_string(),
        format!("rewrite * {SITE}/agent.txt"),
        "reverse_proxy hub-ipfs:8080 {".to_string(),
        "header_up Host 127.0.0.1".to_string(),
        format!("header_down Location ^{SITE}/ /"),
        "}".to_string(),
        "}".to_string(),
    ]
    .join(
        "
",
    )
}

/// The strings of the home screen's `guide`, read from the model as generated.
fn guide(site: &str) -> Vec<String> {
    let text = site.replace("\\\"", "\"");
    let at = text
        .find("\"guide\":[")
        .expect("the home screen has a guide")
        + 9;
    let list = &text[at..at + text[at..].find(']').expect("a closed guide")];
    list.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_string)
        .collect()
}

/// `HK-33`: A tool that asks the apex for its bare name, curl holohub.io over http or https, gets a plain-text guide published as a static file and written from the home screen's model, every curl in it reaches a route the apex answers, and the home page prints that command
#[test]
fn apex_hk_33() {
    let site = read("app/src/Site.lex.tex");
    let home = site
        .split("name: screenHome,")
        .nth(1)
        .and_then(|rest| rest.split("name: screenModels,").next())
        .expect("the model has a home screen")
        .replace("\\\"", "\"");
    assert!(
        home.contains("\"command\":\"curl holohub.io\""),
        "the home screen must print curl holohub.io"
    );

    let lines = guide(&home);
    assert!(lines.len() > 5, "the guide is a page, not {lines:?}");
    let file = read("web/agent.txt");
    assert_eq!(
        file,
        lines.join(
            "
"
        ) + "
",
        "web/agent.txt must be the model's guide exactly; run python app/tools/gen_kernel.py"
    );
    let routes = routes();
    for line in &lines {
        assert!(
            line.len() <= 100,
            "the guide line {line:?} is wider than 100 columns"
        );
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.first() != Some(&"curl") {
            continue;
        }
        let command = words
            .iter()
            .map(|w| w.trim_matches(['\'', '"']))
            .collect::<Vec<_>>()
            .join(" ");
        let path = apex_path(&command).unwrap_or_else(|| panic!("{line} must ask the apex"));
        assert!(
            answered(&path, &routes),
            "the guide's {line} asks the apex for {path}, which no route answers"
        );
    }

    let https = block(&routes, HTTPS);
    let http = block(&routes, HTTP);
    for (name, site_block) in [("https", &https), ("http", &http)] {
        let at = site_block.find(&tool_route());
        assert!(
            at.is_some(),
            "the {name} block must send a tool's bare request to the guide"
        );
        let fallback = site_block
            .find(
                "handle {
",
            )
            .unwrap_or(usize::MAX);
        assert!(
            at < Some(fallback),
            "in the {name} block the guide must be routed before the catch-all handle"
        );
    }
    assert!(
        http.contains(
            "handle {
redir https://{host}{uri} 308
}"
        ),
        "every other plain-http request must move to https"
    );
}

/// The stylesheet's rules, with its block comments removed, each rule's
/// whitespace collapsed.
fn css(path: &str) -> String {
    let text = read(path);
    let mut out = String::new();
    let mut rest = text.as_str();
    while let Some(at) = rest.find("/*") {
        out.push_str(&rest[..at]);
        rest = &rest[at + rest[at..].find("*/").expect("a closed comment") + 2..];
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `HK-34`: The landing hero fits every screen from 320 pixels wide: no part of it is wider than the window, so nothing is cut off and the page never scrolls sideways
#[test]
fn apex_hk_34() {
    let rules = css("web/hub.css");
    assert!(
        rules.contains(".land, .land-copy { grid-template-columns: minmax(0, 1fr); }"),
        "the landing and its copy must lay out in one column the window bounds"
    );
    assert!(
        rules.contains(".land-copy > *, .land-second { max-width: 100%; }"),
        "no child of the hero, and not the command line, may be wider than its column"
    );
    let smoke = read("tools/smoke.mjs");
    for width in ["[320, 568]", "[1440, 900]"] {
        assert!(
            smoke.contains(width),
            "the published-site check must open the landing at {width}"
        );
    }
    assert!(
        smoke.contains("wider than the window"),
        "the published-site check must fail on any part of the landing wider than the window"
    );
}

/// `HK-57`: holohub.io is published only from this repository: every build of main lists each file of the site with its SHA-256, adds the site to IPFS and signs its root as main's workflow, and the server publishes under the site IPNS name only a root signed later than the one it serves whose every file is the bytes that list names, fetched over IPFS
#[test]
fn apex_hk_57() {
    // The build lists the site it uploads, and only main's build deploys.
    let pages = read(".github/workflows/pages.yml");
    let listed = pages
        .find(r#"run: node tools/site-manifest.mjs "$RUNNER_TEMP/pages" "$GITHUB_SHA""#)
        .expect("pages.yml must list the site with tools/site-manifest.mjs");
    let uploaded = pages
        .find("uses: actions/upload-pages-artifact@")
        .expect("pages.yml uploads the site");
    assert!(
        listed < uploaded,
        "the site must be listed before it is uploaded"
    );
    assert!(
        pages.contains("branches: [main]"),
        "only main's build may deploy the Pages site the server publishes from"
    );

    let tool = read("tools/site-manifest.mjs");
    for needed in [
        r#"format: "hologram.hub.site/1""#,
        r#"createHash("sha256")"#,
        "if (name === NAME) continue;",
        "is neither a file nor a directory",
    ] {
        assert!(
            tool.contains(needed),
            "tools/site-manifest.mjs must list every other file by SHA-256 ({needed})"
        );
    }

    // The build adds the listed site to IPFS, signs its root, and asks the
    // server; Pages is a mirror the domain reads nothing from.
    let added = pages
        .find("ipfs add -r -Q --hidden --cid-version=1 --raw-leaves=true /site")
        .expect("pages.yml must add the whole site to IPFS, its dot folders too");
    assert!(
        listed < added,
        "the site must be listed before it is added to IPFS"
    );
    for (needed, why) in [
        (
            "subject-path: ${{ runner.temp }}/site-root.json",
            "sign the site root",
        ),
        (
            "predicate-type: https://hologram.foundation/hub/site/v1",
            "sign it as a site root",
        ),
        (
            r#"node tools/site-publish.mjs "$RUNNER_TEMP/site-root.json" "$SITE_BUNDLE" https://holohub.io/_hologram/publish"#,
            "ask the domain's publish service",
        ),
        (
            r#"rm -rf "$RUNNER_TEMP/pages/data/uor""#,
            "keep the address index out of the Pages mirror",
        ),
    ] {
        assert!(pages.contains(needed), "pages.yml must {why}");
    }
    let published = pages.find("node tools/site-publish.mjs").unwrap();
    assert!(
        added < published && published < uploaded,
        "the site must be published to IPFS before the Pages mirror is uploaded"
    );

    // The service: the model's policy, a newer signature, every byte checked.
    let service = read("deploy/publish/publish.mjs");
    for (needed, why) in [
        (
            r#"const FACTS = ["chain", "time", "log", "signature", "identity", "subject", "predicate"];"#,
            "require every fact of the signature",
        ),
        (
            "verifyBundle(bundle, bytes, { ...policy, predicateType: policy.sitePredicateType })",
            "check the signature against the model's policy for a site root",
        ),
        (
            r#"if (!(facts.signedAt > now.signedAt)) refuse("the statement is not newer than the published site");"#,
            "refuse a root signed no later than the one it serves",
        ),
        (
            r#"if (createHash("sha256").update(bytes).digest("hex") !== statement.manifest) refuse("#,
            "take only the list the statement names",
        ),
        (
            "if (path !== LIST && !named.has(path)) refuse(`${path} is in the root but not in ${LIST}`);",
            "refuse a file the list does not name",
        ),
        (
            "if (seen.sha256 !== f.sha256) refuse(`${f.path} is not the SHA-256 ${LIST} names`);",
            "refuse a file that is not the SHA-256 listed",
        ),
        (
            "if (free < need) refuse(",
            "refuse to fill the disk the server's other services share",
        ),
        (
            r#"const pinning = await call("pin/add", { arg: root, progress: true }, { raw: true, ms: timeoutMs });"#,
            "fetch the site over IPFS, with progress so the answer never waits without headers",
        ),
        (
            r#"if (!done) refuse("the node stopped fetching the site before it held all of it");"#,
            "publish only a root the node holds whole",
        ),
        (
            r#"if (pinned && now.root !== root) await call("pin/rm", { arg: root })"#,
            "keep nothing of a refused root",
        ),
    ] {
        assert!(service.contains(needed), "the publish service must {why}");
    }
    assert!(
        !service.contains("https://"),
        "the publish service must fetch from no web host"
    );
    // One policy: the file the service reads is the model's, as generated.
    assert!(
        read("app/tools/gen_kernel.py").contains(
            r#"json.dump(site_spec.SCREENS["model"]["trust"]["policy"], f, indent=1, sort_keys=True)"#
        ),
        "the service's policy must be generated from the model"
    );
    let policy = read("deploy/publish/policy.json");
    assert!(
        policy.contains(r#""sitePredicateType": "https://hologram.foundation/hub/site/v1""#)
            && policy.contains(r#""identity": "https://github.com/Hologram-Technologies/hub/.github/workflows/pages.yml@refs/heads/main""#),
        "the service's policy must pin main's workflow and the site predicate"
    );
    let compose = read("deploy/publish/docker-compose.yml");
    assert!(
        compose.contains("KEY: gethologram") && compose.contains("aliases: [hub-publish]"),
        "the service must publish under the gethologram key, reachable as hub-publish"
    );
    assert!(
        read("deploy/caddy/holohub.io.caddy").contains("handle /_hologram/publish* {"),
        "the route record must route the publish requests to the service"
    );
    assert!(
        read(".github/workflows/runner.yml").contains("node tests/publish/publish.mjs"),
        "the service's behaviour must be exercised on every change"
    );

    // The route record serves that IPNS name and says what publishes it.
    let record = routes();
    assert!(
        record.contains("/ipns/k51qzi5uqu5dkpoiv0jurj70yzdhkjiley60rli7jaqaxvf30caqtmlm9z2jfk"),
        "the route record must serve the site's IPNS name"
    );
    assert!(
        read("deploy/caddy/holohub.io.caddy").contains("deploy/publish/"),
        "the route record must name what publishes the site"
    );
}

/// `HK-64`: Serving holohub.io takes nothing from GitHub: the edge as deployed loads the kernel and the signed index from the site's IPNS name through the server's own IPFS node, and the runner by default reads them from holohub.io first, and from another mirror only when holohub.io does not answer (HK-118)
#[test]
fn apex_hk_64() {
    // The name the route record serves the site under.
    let name = "k51qzi5uqu5dkpoiv0jurj70yzdhkjiley60rli7jaqaxvf30caqtmlm9z2jfk";
    assert!(
        routes().contains(&format!("/ipns/{name}")),
        "the route record must serve the site under its IPNS name"
    );
    let edge = read("deploy/edge/docker-compose.yml");
    for needed in [
        format!("HOLO_URL: http://hub-ipfs:8080/ipns/{name}/app/app.holo\n"),
        format!("INDEX_URL: http://hub-ipfs:8080/ipns/{name}/data/index/\n"),
    ] {
        assert!(
            edge.contains(&needed),
            "the deployed edge must load {needed} from the server's own IPFS node"
        );
    }
    // The runner asks holohub.io first and another mirror only when it does not answer (HK-118).
    assert!(
        read("runner/mirrors.mjs").contains("export const MIRRORS = [\"https://holohub.io/\", "),
        "runner/mirrors.mjs must ask holohub.io first by default"
    );
    for path in ["edge/serve.mjs", "runner/pull.mjs"] {
        let source = read(path);
        assert!(
            source.contains("const SITE = \"https://holohub.io\";"),
            "{path} must read the kernel and the index from holohub.io by default"
        );
        assert!(
            !source.contains("github.io") && !source.contains("github.com"),
            "{path} must name no GitHub host"
        );
    }
    // Nothing the domain answers is proxied to GitHub.
    let record = read("deploy/caddy/holohub.io.caddy");
    for line in record.lines().filter(|l| l.contains("reverse_proxy")) {
        assert!(
            !line.contains("github"),
            "the route record must proxy nothing to GitHub: {line}"
        );
    }
}

/// `HK-72`: Every read huggingface.co answers a client with no token for users, organizations, collections, papers, daily papers, documentation and its search, kernels, buckets, containers, job hardware, provider mappings, agent harnesses and tasks, raw file reads, and the documentation and papers as Markdown and llms.txt, holohub.io answers with huggingface.co's own answer, unchanged
#[test]
fn apex_hk_72() {
    // The kernel's surface names each read, relayed unchanged; appended, so no
    // earlier row's operation number moved.
    let spec = read("app/tools/site_spec.py");
    for path in [
        "/api/agent-harnesses",
        "/api/users/{username}/overview",
        "/api/users/{username}/likes",
        "/api/organizations/{name}/members",
        "/api/organizations/{name}/overview",
        "/api/collections",
        "/api/collections/{namespace}/{slug}",
        "/api/papers/search",
        "/api/papers/{paperId}",
        "/api/daily_papers",
        "/api/docs/search",
        "/api/kernels",
        "/api/jobs/hardware",
        "/api/tasks",
        "/api/arxiv/{paperId}/repos",
        "/papers/{paperId}.md",
        "/docs/{path}",
    ] {
        assert!(
            spec.contains(&format!("((\"GET\",), \"{path}\", (), \"relay\", ")),
            "the kernel's surface must relay GET {path}"
        );
    }
    assert!(
        spec.contains(
            "((\"GET\",), \"/{prefix}{namespace}/{repo}/raw/{rev}/{path}\", ALL, \"relay\", False,"
        ),
        "the kernel's surface must relay raw file reads for models, datasets and Spaces"
    );
    let first = spec
        .find("\"/api/agent-harnesses\"")
        .expect("the agent harnesses row");
    let earlier = spec
        .find("\"/api/{type}/{name}/refs\"")
        .expect("the last row before HK-72");
    assert!(
        earlier < first,
        "the reads are appended after every earlier row, so no operation number moves"
    );
    // The route record sends raw reads and the text agents read to the edge,
    // and never a documentation page asked for as HTML.
    let routes = routes();
    for needed in [
        "[^/]+/(resolve|raw)/",
        r"|/docs/.+\.md$",
        r"|/docs/[^/]+/llms(-full)?(/[^/]+)?\.txt$",
        r"|/papers/[^/]+\.md$",
    ] {
        assert!(
            routes.contains(needed),
            "the route record must send {needed} to the edge"
        );
    }
    // The behaviour: each read asked of huggingface.co and of the edge on
    // this revision's kernel, compared, on every change.
    assert!(
        read(".github/workflows/edge.yml")
            .contains("node tests/edge/public-reads.mjs http://127.0.0.1:8790/app.holo"),
        "the edge workflow must compare the public reads with huggingface.co"
    );
}

/// `HK-73`: holohub.io/mcp answers an MCP client as huggingface.co/mcp does: over streamable HTTP, initialize opens a session whose mcp-session-id the edge carries both ways, and tools/list in that session lists huggingface.co's tools with their input schemas unchanged
#[test]
fn apex_hk_73() {
    // The kernel's surface relays /mcp for the two methods streamable HTTP uses.
    assert!(
        read("app/tools/site_spec.py")
            .contains("((\"POST\", \"GET\"), \"/mcp\", (), \"relay\", False,"),
        "the kernel's surface must relay POST and GET /mcp"
    );
    assert!(
        routes().contains(r"|/mcp$)"),
        "the route record must send /mcp to the edge"
    );
    // The edge carries the session both ways, also on an answer that is a stream.
    let edge = read("edge/edge.mjs");
    for (needed, why) in [
        (
            r#"for (const h of ["mcp-session-id", "mcp-protocol-version", "last-event-id"]) {"#,
            "send the client's session, version and resume point upstream",
        ),
        (
            r#"for (const h of ["mcp-session-id", "mcp-protocol-version", "www-authenticate"]) {"#,
            "return the session before a stream is passed on",
        ),
        (
            "mcp-session-id, mcp-protocol-version, www-authenticate\"",
            "let a browser client read the session header",
        ),
    ] {
        assert!(edge.contains(needed), "edge/edge.mjs must {why}");
    }
    let session = edge
        .find(
            r#"for (const h of ["mcp-session-id", "mcp-protocol-version", "www-authenticate"]) {"#,
        )
        .unwrap();
    let stream = edge
        .find("if (headers[\"content-type\"].includes(\"text/event-stream\")) {")
        .unwrap();
    assert!(
        session < stream,
        "the session header must be taken before a stream answer returns"
    );
    assert!(
        read(".github/workflows/edge.yml")
            .contains("node tests/edge/mcp.mjs http://127.0.0.1:8790/app.holo"),
        "the edge workflow must speak MCP to the edge and to huggingface.co"
    );
}
