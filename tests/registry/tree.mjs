// The registry manifests the site carries as plain files (HK-107). web/registry.mjs publishes a tag exactly as the
// kernel's hubTag rule table says; the table (app/tools/specs/) is what kgen.py renders into the kernel and Lean
// proves, and this test reads it again by hand, sharing no code. Then tools/registry.mjs is run against a store this
// test plays, and the tree it writes is pulled the way an Ollama client pulls: manifest by path, each blob through
// the one redirect rule, every blob checked against its SHA-256.
//
//   node tests/registry/tree.mjs [<built tree dir> <built index dir>]
//
// Given a built tree, it also holds that tree to the rule before it is published: every manifest in it is one the
// signed record bears out, every file is the size, SHA-256 and κ the root names, and nothing is there the root does not name.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REGISTRY_FORMAT, REGISTRY_ROOT, blobRule, candidateTags, manifestPath, tagDecision, tagFacts } from "../../web/registry.mjs";
import { RegistryRefused, buildRegistry, kappaOf } from "../../tools/registry.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const enc = (text) => new TextEncoder().encode(text);

// 1. The rule, on every request.
const spec = JSON.parse(await readFile(new URL("../../app/tools/specs/hubTag.json", import.meta.url), "utf8"));
assert.equal(spec.schema, "holospace/kernel-spec/1"); assert.equal(spec.word, "hubTag");
const judge = (v) => (spec.rules.find((r) => r.when.every((w) => v[w.field] === w.value))?.then ?? spec.otherwise);
const product = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);
let n = 0;
for (const combo of product(spec.fields.map((f) => f.values))) {
  const v = Object.fromEntries(spec.fields.map((f, i) => [f.name, combo[i]]));
  assert.equal(tagDecision(v), judge(v), combo.join(" "));
  for (const p of spec.properties) if (p.when.every((w) => v[w.field] === w.value)) assert.equal(tagDecision(v) === p.then, p.kind === "always", `${p.id} on ${combo.join(" ")}`);
  n += 1;
}
for (const { request, response } of spec.examples) assert.equal(tagDecision(Object.fromEntries(spec.fields.map((f, i) => [f.name, request.split(" ")[i]]))), response);
ok(`hubTag answers as its rule table on all ${n} requests and keeps its ${spec.properties.length} guarantees`);

// 2. The facts, read off a manifest and a signed record.
const model = enc("GGUF the model's bytes"), config = enc('{"model_format":"gguf"}'), template = enc("{{ .Prompt }}");
const layer = (kind, bytes) => ({ mediaType: `application/vnd.ollama.image.${kind}`, digest: `sha256:${sha256(bytes)}`, size: bytes.length });
const manifestOf = (layers, cfg = config) => ({ schemaVersion: 2, mediaType: "application/vnd.docker.distribution.manifest.v2+json",
  config: { mediaType: "application/vnd.docker.container.image.v1+json", digest: `sha256:${sha256(cfg)}`, size: cfg.length }, layers });
const record = { repo: "acme/tiny-GGUF", revision: "a".repeat(40), files: [
  { path: "tiny-Q4_K_M.gguf", size: model.length, sha256: sha256(model) },
  { path: "tiny-Q8_0-00001-of-00002.gguf", size: 9, sha256: "b".repeat(64) },
  { path: "README.md", size: 3 }] };
const good = manifestOf([layer("model", model), layer("template", template)]);
assert.deepEqual(tagFacts(good, record), { manifest: "read", model: "one", address: "held", size: "agree" });
const facts = (m, r = record) => tagDecision(tagFacts(m, r));
assert.equal(facts(good), "publish");
assert.equal(facts(null), "skip", "no manifest");
assert.equal(facts({ error: "not found" }), "skip", "a refusal in a 200");
assert.equal(facts(manifestOf([layer("template", template)])), "skip", "no model");
assert.equal(facts(manifestOf([layer("model", model), layer("model", model)])), "skip", "two models");
assert.equal(facts(manifestOf([layer("model", enc("other bytes of a model"))])), "skip", "a model the record does not name");
assert.equal(facts(manifestOf([{ ...layer("model", model), size: model.length + 1 }])), "skip", "a model of another size");
assert.equal(facts(manifestOf([{ ...layer("model", model), digest: `sha256:${sha256(model).toUpperCase()}` }])), "skip", "a digest that is not a SHA-256 as written");
assert.equal(facts(good, { ...record, files: [{ path: "tiny-Q4_K_M.bin", size: model.length, sha256: sha256(model) }] }), "skip", "the record's file is not a GGUF");
assert.equal(facts(good, { files: [{ path: "tiny-Q4_K_M.gguf", size: model.length }] }), "skip", "the record gives the file no SHA-256");
assert.deepEqual(candidateTags(record), ["Q4_K_M", "latest"], "a file in parts gives no tag");
ok("a manifest is published only when it names one model, by the SHA-256 and size of a GGUF file the signed record names");

// 3. The generator, against a store this test plays, and the pull an Ollama client makes of what it wrote.
const dir = await mkdtemp(join(tmpdir(), "registry-"));
try {
  const index = join(dir, "index"), out = join(dir, "site"), STORE = "https://store.example";
  const other = { repo: "acme/plain", revision: "c".repeat(40), files: [{ path: "model.safetensors", size: 4, sha256: "d".repeat(64) }] };
  for (const r of [record, other]) {
    await mkdir(join(index, "models", r.repo.split("/")[0]), { recursive: true });
    await writeFile(join(index, "models", `${r.repo}.json`), JSON.stringify(r));
  }
  await writeFile(join(index, "root.json"), JSON.stringify({ records: [record, other].map((r) => ({ repo: r.repo, revision: r.revision })) }));
  const text = JSON.stringify(good), wrong = JSON.stringify(manifestOf([layer("model", enc("not what the record names"))]));
  const blobs = new Map([model, config, template].map((b) => [`sha256:${sha256(b)}`, b]));
  const asked = [];
  const store = (answers) => async (url, init) => {
    asked.push(url);
    assert.match(init.headers["user-agent"], /^ollama\//, "the manifest is asked for as Ollama asks");
    const at = url.slice(STORE.length);
    const a = answers[at] ?? { status: 404, body: '{"error":"no such tag"}' };
    if (a.throws) throw new Error("socket closed");
    return new Response(a.body, { status: a.status, headers: a.headers });
  };
  const answers = { "/v2/acme/tiny-GGUF/manifests/latest": { status: 200, body: text }, "/v2/acme/tiny-GGUF/manifests/Q4_K_M": { status: 200, body: wrong } };
  const root = await buildRegistry(index, out, { store: STORE, fetcher: store(answers) });
  assert.equal(root.format, REGISTRY_FORMAT);
  assert.ok(!asked.some((u) => u.includes("acme/plain")), "a model with no GGUF file is not asked about");
  assert.deepEqual(root.tags.map((t) => t.path), ["v2/acme/tiny-GGUF/manifests/latest"], "the tag the record bears out, and not the one it does not");
  const [tag] = root.tags;
  assert.deepEqual({ ...tag, path: undefined }, { repo: "acme/tiny-GGUF", revision: record.revision, tag: "latest", path: undefined, size: enc(text).length,
    sha256: sha256(enc(text)), kappa: kappaOf(enc(text)), model: { digest: `sha256:${sha256(model)}`, size: model.length, file: "tiny-Q4_K_M.gguf" } });
  assert.match(tag.kappa, /^blake3:[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(await readFile(join(out, REGISTRY_ROOT), "utf8")), root);
  ok("the generator publishes the tag the signed record bears out, names it by size, SHA-256 and κ, and leaves the other out");

  // The pull: the files as a gateway serves them, and the one rule of `_redirects`, read as a gateway reads it.
  const rules = (await readFile(join(out, "_redirects"), "utf8")).trimEnd().split("\n").map((l) => l.split(" "));
  assert.equal(rules.length, 1, "one rule, and only one");
  const gateway = async (path) => {
    for (const [from, to, status] of rules) {
      const names = [], shape = new RegExp(`^${from.replace(/:([a-z]+)/g, (_, name) => (names.push(name), "([^/]+)"))}$`), m = shape.exec(path);
      if (m) return { status: Number(status), location: to.replace(/:([a-z]+)/g, (_, name) => m[names.indexOf(name) + 1]) };
    }
    try { return { status: 200, body: new Uint8Array(await readFile(join(out, path))) }; } catch { return { status: 404 }; }
  };
  const pull = async (repo, t) => {
    const m = await gateway(`/v2/${repo}/manifests/${t}`);
    if (m.status !== 200) return null;
    const manifest = JSON.parse(new TextDecoder().decode(m.body)), got = [];
    for (const blob of [manifest.config, ...manifest.layers]) {
      const r = await gateway(`/v2/${repo}/blobs/${blob.digest}`);
      assert.equal(r.status, 302, "a blob is a redirect");
      assert.equal(r.location, `${STORE}/v2/${repo}/blobs/${blob.digest}`, "to the store, by its SHA-256");
      assert.notEqual(new URL(r.location).host, "holohub.io", "on another host, as Ollama requires of a blob");
      const bytes = blobs.get(r.location.split("/").pop());
      assert.equal(`sha256:${sha256(bytes)}`, blob.digest); assert.equal(bytes.length, blob.size);
      got.push(bytes);
    }
    return got;
  };
  const got = await pull("acme/tiny-GGUF", "latest");
  assert.deepEqual(got[1], model, "the model pulled is the file the signed record names");
  assert.equal(await pull("acme/tiny-GGUF", "Q4_K_M"), null, "a tag left out is not there to pull");
  assert.equal(await pull("acme/plain", "latest"), null);
  assert.equal((await gateway("/v2/acme/tiny-GGUF/manifests/latest")).body.length, tag.size);
  assert.equal(blobRule(STORE), (await readFile(join(out, "_redirects"), "utf8")));
  ok("an Ollama pull of the published files gets the manifest by path, every blob through the one rule, and the model the signed record names");

  // A store that neither gives a manifest nor refuses stops the build; one that says wait is waited for.
  await assert.rejects(buildRegistry(index, join(dir, "x"), { store: STORE, fetcher: store({ "/v2/acme/tiny-GGUF/manifests/latest": { status: 200, body: text }, "/v2/acme/tiny-GGUF/manifests/Q4_K_M": { status: 302, body: "" } }) }), RegistryRefused);
  let waits = 0;
  const busy = async (url, init) => (url.endsWith("/latest") && waits++ < 1 ? new Response("", { status: 429, headers: { "retry-after": "0" } }) : store(answers)(url, init));
  assert.equal((await buildRegistry(index, join(dir, "y"), { store: STORE, fetcher: busy })).tags.length, 1, "asked again after the wait it was told");
  // An answer kept from an earlier run is not asked for again, and is judged again all the same.
  const keep = join(dir, "keep");
  await buildRegistry(index, join(dir, "z"), { store: STORE, keep, fetcher: store(answers) });
  const silent = async () => { throw new Error("asked again"); };
  assert.deepEqual((await buildRegistry(index, join(dir, "z"), { store: STORE, keep, fetcher: silent })).tags, root.tags);
  await writeFile(join(keep, `acme/tiny-GGUF@${record.revision}`, "latest"), wrong);
  assert.equal((await buildRegistry(index, join(dir, "z"), { store: STORE, keep, fetcher: silent })).tags.length, 0, "a kept answer the record does not bear out is left out");
  // Past its budget a build asks nothing more: what was not asked waits, counted, and what is kept is still published.
  const late = await buildRegistry(index, join(dir, "w"), { store: STORE, budget: 0, fetcher: silent });
  assert.deepEqual([late.tags.length, late.pending], [0, 2]);
  await writeFile(join(keep, `acme/tiny-GGUF@${record.revision}`, "latest"), text);
  const some = await buildRegistry(index, join(dir, "w"), { store: STORE, keep, budget: 0, fetcher: silent });
  assert.deepEqual([some.tags.length, some.pending], [1, 0]);
  ok("a store that answers neither way stops the build, a busy one is waited for, and a kept answer is judged again");
} finally {
  await rm(dir, { recursive: true, force: true });
}

// 4. A built tree, held to the rule before it is published.
const [tree, builtIndex] = process.argv.slice(2);
if (tree) {
  assert.ok(builtIndex, "a built tree is checked against the built index it was made from");
  const root = JSON.parse(await readFile(join(tree, REGISTRY_ROOT), "utf8"));
  assert.equal(root.format, REGISTRY_FORMAT);
  assert.equal(await readFile(join(tree, "_redirects"), "utf8"), blobRule(root.store));
  const held = new Map(JSON.parse(await readFile(join(builtIndex, "root.json"), "utf8")).records.map((r) => [r.repo, r.revision]));
  const walk = async (at) => (await Promise.all((await readdir(at, { withFileTypes: true })).map((e) => (e.isDirectory() ? walk(join(at, e.name)) : [join(at, e.name)])))).flat();
  const files = root.tags.length ? (await walk(join(tree, "v2"))).map((f) => f.slice(tree.length + 1).replaceAll("\\", "/")).sort() : [];
  assert.deepEqual(files, root.tags.map((t) => t.path).sort(), "the manifests in the tree are exactly those the root names");
  for (const t of root.tags) {
    assert.equal(t.path, manifestPath(t.repo, t.tag));
    assert.equal(held.get(t.repo), t.revision, `${t.repo} is at the revision the signed index holds`);
    const bytes = new Uint8Array(await readFile(join(tree, t.path)));
    assert.equal(bytes.length, t.size); assert.equal(sha256(bytes), t.sha256); assert.equal(kappaOf(bytes), t.kappa);
    const record = JSON.parse(await readFile(join(builtIndex, "models", `${t.repo}.json`), "utf8"));
    assert.equal(tagDecision(tagFacts(JSON.parse(new TextDecoder().decode(bytes)), record)), "publish", `${t.path} is borne out by the signed record`);
  }
  ok(`the built tree's ${root.tags.length} manifests of ${new Set(root.tags.map((t) => t.repo)).size} models are each borne out by the signed record and are the bytes the root names`);
}
