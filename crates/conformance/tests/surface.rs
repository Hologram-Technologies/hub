//! The `surface` suite: one test per scenario in `features/suites/surface.feature`.
//!
//! Two readers that do not share code. Hugging Face's own published surface,
//! pinned in `tools/hf-surface/inventory.json`, says which read operations
//! exist; the measured list below says which of them Hugging Face answers only
//! to a repository's owner. The site model as generated (the docs screen in
//! `app/tools/vectors.json`) says what the hub declares, and the kernel's
//! `route` definition says how it answers each one. Lean proves the route
//! decision over every request; these tests check that what Lean proves is
//! the surface Hugging Face publishes.

use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

fn read(path: &str) -> String {
    let full = repo_model::repo_root().join(path);
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("reading {}: {e}", full.display()))
}

const KINDS: [&str; 3] = ["models", "datasets", "spaces"];

/// Read operations Hugging Face answers only to the repository's owner: each
/// answered 401 to a request with no token, measured against huggingface.co
/// on 2026-11-16 with a public repository of each type.
const OWNER_ONLY: [&str; 11] = [
    "/lfs-files",
    "/resource-group",
    "/user-access-request/{status}",
    "/xet-write-token/{rev}",
    "/duplicate/status",
    "/settings/trusted-publishers",
    "/user-access-report",
    "/logs/{logType}",
    "/secrets",
    "/variables",
    "/api/spaces/zero-gpu/quota",
];

fn owner_only(path: &str) -> bool {
    path == "/api/whoami-v2" || OWNER_ONLY.iter().any(|tail| path.ends_with(tail))
}

/// The read operations Hugging Face publishes for models, datasets and Spaces:
/// every GET in those tags, the one read sent as a POST (paths-info), every
/// read that names a repository type, search across repositories and whoami.
/// `{repoType}` is expanded to each type.
fn published_reads() -> BTreeSet<(String, String)> {
    let inventory: Value = serde_json::from_str(&read("tools/hf-surface/inventory.json"))
        .expect("the pinned surface is JSON");
    let mut out = BTreeSet::new();
    for op in inventory["operations"].as_array().expect("operations") {
        let (method, path, tag) = (
            op["method"].as_str().unwrap(),
            op["path"].as_str().unwrap(),
            op["tag"].as_str().unwrap(),
        );
        let is_read = method == "GET" || (method == "POST" && path.contains("/paths-info/"));
        let in_scope = ["models", "datasets", "spaces"].contains(&tag)
            || path.contains("{repoType}")
            || [
                "/api/quicksearch",
                "/api/search/full-text",
                "/api/whoami-v2",
            ]
            .contains(&path);
        if !is_read || !in_scope {
            continue;
        }
        if path.contains("{repoType}") {
            for kind in KINDS {
                out.insert((method.to_string(), path.replace("{repoType}", kind)));
            }
        } else {
            out.insert((method.to_string(), path.to_string()));
        }
    }
    out
}

/// The docs screen the kernel serves (request `03 04`), from the vectors the
/// kernel is checked against.
fn docs() -> Value {
    let vectors: Value =
        serde_json::from_str(&read("app/tools/vectors.json")).expect("vectors are JSON");
    let hex = vectors
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["request"] == "0304")
        .expect("the docs screen is a vector")["response"]
        .as_str()
        .unwrap()
        .to_string();
    let bytes: Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    serde_json::from_slice(&bytes).expect("the docs screen is JSON")
}

/// Every (method, path in Hugging Face's spelling) the hub declares, with the
/// (operation, kind, method) numbers the kernel is asked.
fn declared() -> BTreeMap<(String, String), (usize, usize, usize)> {
    let docs = docs();
    let prefix: BTreeMap<String, String> = docs["kinds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|k| {
            (
                k[0].as_str().unwrap().to_string(),
                k[1].as_str().unwrap().to_string(),
            )
        })
        .collect();
    let methods = ["", "GET", "HEAD", "POST"];
    let mut out = BTreeMap::new();
    let surface = docs["surface"]
        .as_array()
        .expect("the docs screen carries the surface");
    for (op, row) in surface.iter().enumerate() {
        let path = row[1].as_str().unwrap();
        let kinds: Vec<&str> = row[2]
            .as_array()
            .unwrap()
            .iter()
            .map(|k| k.as_str().unwrap())
            .collect();
        let each: Vec<(usize, String)> = if kinds.is_empty() {
            vec![(0, path.to_string())]
        } else {
            kinds
                .iter()
                .map(|k| {
                    let n = KINDS.iter().position(|x| x == k).unwrap() + 1;
                    (
                        n,
                        path.replace("{type}", k).replace("{prefix}", &prefix[*k]),
                    )
                })
                .collect()
        };
        for m in row[0].as_array().unwrap() {
            let m = m.as_str().unwrap();
            let method = methods
                .iter()
                .position(|x| *x == m)
                .expect("a method the kernel numbers");
            for (kind, spelled) in &each {
                out.insert((m.to_string(), spelled.clone()), (op, *kind, method));
            }
        }
    }
    out
}

fn numbers(text: &str, n: usize) -> Vec<usize> {
    text.split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .take(n)
        .map(|s| s.parse().unwrap())
        .collect()
}

/// A definition nested by operation, then kind, then method, as
/// (operation, kind, method) -> the value it gives: each `(if (method =? m)
/// then v` belongs to the nearest operation and kind before it.
fn table(model: &str, name: &str) -> BTreeMap<(usize, usize, usize), String> {
    let start = model
        .find(&format!("name: {name},"))
        .unwrap_or_else(|| panic!("the kernel defines {name}"));
    let body = &model[start
        ..start
            + model[start..]
                .find(
                    "
}
",
                )
                .unwrap()];
    let mut out = BTreeMap::new();
    let (mut op, mut kind) = (usize::MAX, usize::MAX);
    let mut rest = body;
    while let Some(at) = rest.find("(if (") {
        rest = &rest[at + 5..];
        let n = numbers(rest, 1);
        if rest.starts_with("op =? ") {
            op = n[0];
        } else if rest.starts_with("kind =? ") {
            kind = n[0];
        } else if rest.starts_with("method =? ") {
            let then = &rest[rest.find(" then ").unwrap() + 6..];
            let value: String = then
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric())
                .collect();
            out.insert((op, kind, n[0]), value);
        }
    }
    out
}

/// The (operation, kind, method) the kernel's `readAnswer` answers, with the answer.
fn read_answers() -> BTreeMap<(usize, usize, usize), usize> {
    table(&read("app/src/Kernel.lex.tex"), "readAnswer")
        .into_iter()
        .map(|(c, v)| (c, v.parse().unwrap()))
        .filter(|(_, v)| *v != 0)
        .collect()
}

fn public_cases() -> BTreeSet<(usize, usize, usize)> {
    read_answers().into_keys().collect()
}

/// The kernel's `route` as (operation, kind, method) -> answer for every case
/// it answers, and the answer it gives everything else. `route` refuses a
/// request `readAnswer` gives 0, and otherwise answers with what it gives.
fn route() -> (BTreeMap<(usize, usize, usize), usize>, usize) {
    let model = read("app/src/Kernel.lex.tex");
    let start = model
        .find("name: route,")
        .expect("the kernel defines route");
    let body = &model[start
        ..start
            + model[start..]
                .find(
                    "
}
",
                )
                .unwrap()];
    assert!(
        body.contains("body: (if ((readAnswer method kind op) =? 0) then 4 else (if ((readAnswer method kind op) <? 4) then (readAnswer method kind op) else 3))"),
        "route must refuse what readAnswer does not answer, and otherwise answer with it"
    );
    (read_answers(), 4)
}

const REFUSED: usize = 4;

/// That a proof module's `breaks` definition states `statement`, and the
/// cases `readAnswer` answers, which that statement is over.
fn cases_in(module: &str, breaks: &str, statement: &str) -> BTreeSet<(usize, usize, usize)> {
    let text = read(&format!("app/src/Proofs/{module}.lex.tex"));
    let at = text
        .find(&format!("name: {breaks},"))
        .unwrap_or_else(|| panic!("{module} defines {breaks}"));
    assert!(
        text[at..].contains(&format!("body: {statement}")),
        "{breaks} must state {statement}"
    );
    public_cases()
}

fn proved(module: &str, holds: &str, breaks: &str) {
    let text = read(&format!("app/src/Proofs/{module}.lex.tex"));
    assert!(
        text.contains(&format!("name: {holds},"))
            && text.contains(&format!("statement: (({breaks} method kind op) = false),")),
        "{module} must prove {holds}: (({breaks} method kind op) = false)"
    );
    assert!(
        read("app/lexlean.toml").contains(&format!("\"src/Proofs/{module}.lex.tex\"")),
        "{module} must be an entrypoint Lean checks"
    );
}

/// `HK-31`: Every read operation Hugging Face answers a client with no token, for models, datasets and Spaces, is one the hub answers at Hugging Face's own path and in its terms, and none of them is refused
#[test]
fn surface_hk_31() {
    let published = published_reads();
    let declared = declared();
    let (route, default) = route();
    assert!(
        published.len() > 60,
        "the pinned surface must hold the read operations: {}",
        published.len()
    );
    let mut public = BTreeSet::new();
    for (method, path) in &published {
        let Some(&case) = declared.get(&(method.clone(), path.clone())) else {
            panic!("Hugging Face publishes {method} {path}, and the hub's surface does not name it at that path");
        };
        let answer = route.get(&case).copied().unwrap_or(default);
        if owner_only(path) {
            assert_eq!(
                answer, REFUSED,
                "{method} {path} is owner only on Hugging Face and must be refused as it refuses"
            );
        } else {
            assert!(
                matches!(answer, 1..=3),
                "{method} {path} is answered by Hugging Face to a client with no token, and the kernel routes it to {answer}"
            );
            public.insert(case);
        }
    }
    // The reads clients make that Hugging Face leaves out of its file.
    for (method, path) in [
        ("HEAD", "/{namespace}/{repo}/resolve/{rev}/{path}"),
        ("HEAD", "/datasets/{namespace}/{repo}/resolve/{rev}/{path}"),
        ("GET", "/api/models"),
        ("GET", "/api/datasets"),
        ("GET", "/api/spaces"),
        ("GET", "/api/datasets/{namespace}/{repo}"),
        ("GET", "/api/spaces/{namespace}/{repo}/revision/{rev}"),
    ] {
        let case = declared[&(method.to_string(), path.to_string())];
        assert!(
            matches!(route.get(&case), Some(1..=3)),
            "{method} {path} must be answered"
        );
        public.insert(case);
    }
    // Lean proves the route never refuses these: every one is a case of the
    // proved statement.
    proved("Surface", "surfaceHolds", "breaksSurface");
    let in_proof = cases_in(
        "Surface",
        "breaksSurface",
        "((not ((Kernel::readAnswer method kind op) =? 0)) && ((Kernel::route method kind op) =? 4))",
    );
    for case in &public {
        assert!(
            in_proof.contains(case),
            "the proof of HK-31 must cover {case:?}"
        );
    }
}

/// `HK-32`: Every request the hub does not answer as a read is refused as Hugging Face refuses a client with no token: 401 with a Bearer challenge
#[test]
fn surface_hk_32() {
    let (route, default) = route();
    assert_eq!(
        default, REFUSED,
        "the route decision must refuse every request no row names"
    );
    // Lean proves that only the cases the table answers are answered.
    proved("Anonymous", "anonymousHolds", "breaksAnonymous");
    let answered: BTreeSet<_> = route
        .iter()
        .filter(|(_, d)| **d != REFUSED)
        .map(|(c, _)| *c)
        .collect();
    assert_eq!(
        cases_in(
            "Anonymous",
            "breaksAnonymous",
            "(((Kernel::readAnswer method kind op) =? 0) && (not ((Kernel::route method kind op) =? 4)))"
        ),
        answered,
        "the proof of HK-32 must name exactly the cases the route answers"
    );
    for ((_, _, method), d) in &route {
        assert!(
            *d == REFUSED || (1..=3).contains(method),
            "no method but GET, HEAD and POST may be answered"
        );
    }

    // The dialect answers that refusal as huggingface.co answers a client with no token.
    let docs = docs();
    let row = docs["answers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r[0] == 18)
        .expect("the dialect names the anonymous refusal");
    assert_eq!(row[1], 401, "the anonymous refusal must be a 401");
    assert_eq!(
        row[2], "none",
        "with no X-Error-Code, as Hugging Face sends none"
    );
    assert_eq!(
        row[3], "Invalid username or password.",
        "with Hugging Face's own message"
    );

    // And the edge answers with it, with Hugging Face's own challenge, for every request the kernel refuses.
    let edge = read("edge/edge.mjs");
    assert!(
        edge.contains("const ANONYMOUS = 18;")
            && edge.contains(
                r#"answer === ANONYMOUS) headers["www-authenticate"] = 'Bearer realm="Authentication required", charset="UTF-8"'"#
            ),
        "the edge must challenge as Hugging Face does"
    );
    assert!(
        edge.contains(
            "new Uint8Array([8, METHOD_NO[request.method] ?? 0, found.kindNo, found.op])"
        ) && edge.contains("return refuse(ANONYMOUS, request.method);"),
        "the edge must ask the kernel's route decision and refuse what it refuses"
    );
}

/// `HK-53`: The edge reads the signed index root again when a record does not match the root it holds, so a deploy never leaves a model refused, and bytes no signed root names are still refused
#[test]
fn surface_hk_53() {
    // The root is read again, through the same signed open as at start, when a
    // record does not match it; a failed load is forgotten.
    let edge = read("edge/edge.mjs");
    for needle in [
        "reopenIndex = () => openIndex(indexUrl, policy);",
        "await reopen();",
        "const again = index.records.get(repo.toLowerCase());",
        "if (at.loaded.get(entry.repo) === loading) at.loaded.delete(entry.repo);",
        "if (index && Date.now() - index.opened > REOPEN) reopen()",
    ] {
        assert!(
            edge.contains(needle),
            "edge/edge.mjs must contain `{needle}`"
        );
    }
    // The behaviour, not only the text: CI deploys over a running edge.
    let workflow = read(".github/workflows/edge.yml");
    assert!(
        workflow.contains("node tests/edge/reopen.mjs"),
        "the edge workflow must run tests/edge/reopen.mjs"
    );
    let test = read("tests/edge/reopen.mjs");
    for needle in [
        "a record a deploy changed is refused",
        "a record no root names must be refused",
        "a record refused once must answer when its bytes match again",
    ] {
        assert!(
            test.contains(needle),
            "tests/edge/reopen.mjs must check `{needle}`"
        );
    }
}

/// `HK-106`: The registry routes an Ollama or llama.cpp client asks Hugging Face for a GGUF model, the manifest for a tag and a blob by its SHA-256, are answered at Hugging Face's own paths with its own answer for that client, so a client pointed at the hub pulls the model it would pull from Hugging Face; any other method there is refused as Hugging Face refuses a client with no token
#[test]
fn surface_hk_106() {
    // The kernel's surface names both routes at Hugging Face's own paths, and the route decision relays exactly the
    // methods a pull uses: any other method there falls to the default, which HK-32 proves is the refusal.
    let declared = declared();
    let (route, default) = route();
    assert_eq!(default, REFUSED);
    const RELAY: usize = 3;
    for (method, path) in [
        ("GET", "/v2/{namespace}/{repo}/manifests/{tag}"),
        ("GET", "/v2/{namespace}/{repo}/blobs/{digest}"),
        ("HEAD", "/v2/{namespace}/{repo}/blobs/{digest}"),
    ] {
        let case = declared
            .get(&(method.to_string(), path.to_string()))
            .unwrap_or_else(|| panic!("the hub's surface must name {method} {path}"));
        assert_eq!(
            route.get(case).copied().unwrap_or(default),
            RELAY,
            "{method} {path} must be answered with Hugging Face's own answer"
        );
    }
    for (method, path) in [
        ("POST", "/v2/{namespace}/{repo}/manifests/{tag}"),
        ("HEAD", "/v2/{namespace}/{repo}/manifests/{tag}"),
        ("POST", "/v2/{namespace}/{repo}/blobs/{digest}"),
    ] {
        assert!(
            !declared.contains_key(&(method.to_string(), path.to_string())),
            "the surface must not answer {method} {path}"
        );
    }
    // The edge passes on what Hugging Face shapes its answer by, and returns a blob as the bytes it arrived in.
    let edge = read("edge/edge.mjs");
    for (needed, why) in [
        (
            r#"for (const h of ["user-agent", "range"]) if (request.headers.get(h)) init.headers[h] = request.headers.get(h);"#,
            "send the client's name and the range it asked for upstream",
        ),
        (
            r#"return new Response(request.method === "HEAD" ? null : await r.arrayBuffer(), { status: r.status, headers });"#,
            "return a registry answer as the bytes it arrived in",
        ),
    ] {
        assert!(edge.contains(needed), "edge/edge.mjs must {why}");
    }
    let bytes = edge.find("await r.arrayBuffer()").unwrap();
    let text = edge.find("let body = await r.text();").unwrap();
    assert!(
        bytes < text,
        "a registry answer must return before the answer is read as text"
    );
    // The route record sends both to the edge, and nothing else under /v2/.
    let routes = read("deploy/caddy/holohub.io.caddy");
    let matcher = routes
        .find(r"@registry path_regexp registry ^/v2/[^/]+/[^/]+/(manifests|blobs)/[^/]+$")
        .expect("the route record must name the registry routes, and only those");
    assert!(
        routes[matcher..]
            .split("\n\t}")
            .next()
            .unwrap()
            .contains("reverse_proxy hub-edge:8787"),
        "the route record must send the registry routes to the edge"
    );
    // The edge's own run of it is a step of the edge workflow, not skipped and not allowed to fail.
    let workflow = read(".github/workflows/edge.yml");
    let step = workflow
        .find("run: node tests/edge/registry.mjs http://127.0.0.1:8790/app.holo")
        .expect(
            "the edge workflow must run tests/edge/registry.mjs against this revision's kernel",
        );
    let before = &workflow[workflow[..step].rfind("- name:").unwrap()..step];
    assert!(
        !before.contains("continue-on-error") && !before.contains("if:"),
        "the registry step must not be skippable"
    );
    let test = read("tests/edge/registry.mjs");
    assert!(
        test.contains("process.exit(1)")
            && !test.contains(".skip")
            && test.contains("sha256(a) === sha256(b)"),
        "tests/edge/registry.mjs must compare bytes with huggingface.co's and fail on a difference"
    );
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

/// A word of the kernel is its rule table, rendered: every rule, the judge and every guarantee's proof in
/// `app/src/HolospaceHub<Word>*.lex.tex` are exactly what `app/tools/specs/<word>.json` states, and the proofs are a
/// build entrypoint. The same reading as the containers suite gives its words.
fn word_is_its_table(word: &str, hk: &str) {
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
}

/// `HK-107`: The site carries, as plain files, the registry manifest of each tag of each GGUF model the signed index holds, published only when the manifest names exactly one model whose SHA-256 and size are those of a file the signed record names, and one redirect rule for blobs, so an Ollama client pulls such a model from the published files with no program of the hub answering, and checks every blob against its SHA-256 itself
#[test]
fn surface_hk_107() {
    // Whether a manifest is published is a word of the kernel, proved, and the generator asks it of every tag.
    word_is_its_table("hubTag", "HK-107");
    let generator = read("tools/registry.mjs");
    assert!(
        generator
            .contains("if (tagDecision(tagFacts(manifest, record)) !== \"publish\") continue;"),
        "tools/registry.mjs must publish a manifest only when hubTag says so"
    );
    assert!(
        generator.contains("kappa: kappaOf(bytes)"),
        "every published manifest must be named by its κ in the root"
    );
    // The files sit at the paths the kernel's surface names for a registry client, and the one rule is its blob path.
    let declared = declared();
    let lib = read("web/registry.mjs");
    let colon = |path: &str| path.replace('{', ":").replace('}', "");
    let manifest = "/v2/{namespace}/{repo}/manifests/{tag}";
    let blob = "/v2/{namespace}/{repo}/blobs/{digest}";
    for (method, path) in [("GET", manifest), ("GET", blob), ("HEAD", blob)] {
        assert!(
            declared.contains_key(&(method.to_string(), path.to_string())),
            "the hub's surface must name {method} {path}"
        );
    }
    assert!(
        lib.contains("export const manifestPath = (repo, tag) => `v2/${repo}/manifests/${tag}`;"),
        "a manifest must sit at the path the surface names"
    );
    let rule = format!(
        "export const blobRule = (store) => `{0} ${{store}}{0} 302\\n`;",
        colon(blob)
    );
    assert!(
        lib.contains(&rule),
        "the one redirect rule must be the surface's blob path, sent to the store by the same path"
    );
    // The rule and the generator are tested on every change; the tree a release carries is held to the rule, against
    // the index it was made from, before the site is assembled.
    assert!(
        read(".github/workflows/runner.yml").contains("run: node tests/registry/tree.mjs\n"),
        "runner.yml must run the registry tree test on every change"
    );
    let pages = read(".github/workflows/pages.yml");
    let at = |needle: &str| {
        pages
            .find(needle)
            .unwrap_or_else(|| panic!("pages.yml must run `{needle}`"))
    };
    let built = at("node tools/registry.mjs \"$RUNNER_TEMP/index\" \"$RUNNER_TEMP/registry\"");
    let checked =
        at("node tests/registry/tree.mjs \"$RUNNER_TEMP/registry\" \"$RUNNER_TEMP/index\"");
    let placed = at("cp -r \"$RUNNER_TEMP/registry/.\" \"$RUNNER_TEMP/pages/\"");
    assert!(
        built < checked && checked < placed,
        "the tree must be built, then checked, then placed in the site"
    );
}

/// `HK-104`: The Compute page lists every inference provider with the price and specs its own pages state, puts them in the order hubOrder gives for the one fact the reader chose and says which order that is, writes a fact that is not stated in words and never as zero, and asks a tool on the person's own machine nothing until the reader presses the button
#[test]
fn surface_hk_104() {
    let page = read("web/hub.mjs");
    for (line, why) in [
        (
            "const list = C.sorted(rows, key, want, s.ranks);",
            "order the rows only through web/compute.mjs",
        ),
        (
            "<p class=\"sort-line\" aria-live=\"polite\">${esc(line)}${key ? ` ${esc(s.unstated)}` : \"\"}</p>",
            "say which order the table is in",
        ),
        (
            "const none = `<span class=\"unstated\">${esc(s.none)}</span>`;",
            "write a fact that is not stated in the screen's words",
        ),
        (
            "const price = (p) => (p ? `<span class=\"num\">${esc(C.dollars(p.input))} / ${esc(C.dollars(p.output))}</span>` : none);",
            "write a missing price as not stated",
        ),
        (
            "if (event.target.closest(\"#ask-local\")) {",
            "ask a tool on this machine only from the button",
        ),
    ] {
        assert!(page.contains(line), "web/hub.mjs must {why}");
    }
    assert_eq!(
        page.matches("C.probe(").count(),
        1,
        "web/hub.mjs must ask a local tool in one place only, the button's"
    );
    let screen = read("app/tools/site_spec.py");
    for needed in [
        "\"none\": \"Not stated\",",
        "\"rows\": \"providers/rows.json\",",
        "{\"label\": \"Compute\", \"icon\": \"cpu\", \"route\": \"compute\"},",
    ] {
        assert!(
            screen.contains(needed),
            "the Compute screen must hold: {needed}"
        );
    }
    // Every logo the screen names is a file with a recorded source and nothing that runs or calls out.
    let sources: Value = serde_json::from_str(&read("web/providers/logos/SOURCES.json"))
        .expect("SOURCES.json is JSON");
    let recorded: BTreeSet<String> = sources["logos"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|l| {
            l["from"]
                .as_str()
                .is_some_and(|f| f.starts_with("https://"))
        })
        .filter_map(|l| l["file"].as_str().map(String::from))
        .collect();
    let marks = screen
        .lines()
        .find(|l| l.trim_start().starts_with("\"marks\": [["))
        .expect("the Compute screen names its logos");
    let named: Vec<&str> = marks
        .split('"')
        .filter(|w| w.ends_with(".svg") || w.ends_with(".png"))
        .collect();
    assert!(
        named.len() >= 20,
        "the Compute screen names the providers' logos"
    );
    for file in named {
        assert!(
            recorded.contains(file),
            "{file} must have a recorded source"
        );
        if file.ends_with(".svg") {
            let svg = read(&format!("web/providers/logos/{file}")).to_lowercase();
            for bad in [
                "<script",
                "javascript:",
                "<foreignobject",
                "onload=",
                "onclick=",
                "href=\"http",
                "url(http",
                "data:",
            ] {
                assert!(!svg.contains(bad), "{file} must hold no `{bad}`");
            }
        }
    }
    assert!(
        read("tools/web-routes.mjs").contains("\"buckets\", \"compute\"];"),
        "tools/web-routes.mjs must give the Compute page its own address"
    );
    assert!(
        read(".github/workflows/runner.yml").contains("run: node tests/compute/words.mjs"),
        "runner.yml must run tests/compute/words.mjs"
    );
}
