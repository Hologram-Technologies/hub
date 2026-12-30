// A registry client pulls a pinned GGUF model from the device's containers runner (HK-110): the manifest is passed on
// only when hubTag bears it out against the pinned descriptor, the model blob is a redirect to the runner's own file
// route (so its bytes are the descriptor's checked blocks), and a small blob only when its bytes are its SHA-256.
//
//   node tests/containers/registry.mjs
//
// The hub that is packed from, the block holder and the registry store are all this test's own, on loopback.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveContainers } from "../../runner/containers.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { holder, ok } from "./fixture.mjs";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const sha1 = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)));
const REPO = "acme/tiny-GGUF", COMMIT = "89abcdef0123456789abcdef0123456789abcdef";

// A repository with one GGUF model over several blocks, another GGUF, and a plain file.
const model = Buffer.alloc(700_000); for (let i = 0; i < model.length; i++) model[i] = (i * 31 + (i >> 9)) & 255; model.write("GGUF", 0);
const other = Buffer.from("GGUF another model's bytes");
const FILES = { "tiny-Q4_K_M.gguf": model, "tiny-Q8_0.gguf": other, "README.md": Buffer.from("# tiny\n") };
const pointer = (b) => Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${sha256(b)}\nsize ${b.length}\n`);
const siblings = Object.entries(FILES).map(([path, b]) => path.endsWith(".gguf")
  ? { rfilename: path, size: b.length, blobId: sha1(pointer(b)), lfs: { sha256: sha256(b), size: b.length, pointerSize: 134 } }
  : { rfilename: path, size: b.length, blobId: sha1(b) });
const hubServer = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://hub").pathname);
  if (path.startsWith(`/api/models/${REPO}/revision/`)) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ id: REPO, sha: COMMIT, siblings })); }
  const b = FILES[path.slice(`/${REPO}/resolve/${COMMIT}/`.length)];
  if (!b) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-length": String(b.length) }); res.end(b);
});
const hub = await listen(hubServer);
const all = new Map();
const done = await packRevision({ repo: REPO, hub, put: async (c, b) => all.set(c, b) });
hubServer.close();

// The registry store: what Hugging Face's registry would answer. It is not trusted.
const config = Buffer.from('{"model_format":"gguf"}'), template = Buffer.from("{{ .Prompt }}");
const layer = (kind, b) => ({ mediaType: `application/vnd.ollama.image.${kind}`, digest: `sha256:${sha256(b)}`, size: b.length });
const manifestOf = (layers) => JSON.stringify({ schemaVersion: 2, mediaType: "application/vnd.docker.distribution.manifest.v2+json",
  config: { mediaType: "application/vnd.docker.container.image.v1+json", digest: `sha256:${sha256(config)}`, size: config.length }, layers });
const store = { manifests: {
  latest: manifestOf([layer("model", model), layer("template", template)]),
  foreign: manifestOf([layer("model", Buffer.from("GGUF a model the descriptor does not name"))]),
  resized: manifestOf([{ ...layer("model", model), size: model.length - 1 }]),
}, blobs: new Map([[`sha256:${sha256(config)}`, config], [`sha256:${sha256(template)}`, template]]), asked: [] };
const storeServer = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://store").pathname); store.asked.push(path);
  assert.match(req.headers["user-agent"] ?? "", /^ollama\//, "the store is asked as Ollama asks");
  let m = path.match(new RegExp(`^/v2/${REPO}/manifests/(.+)$`));
  if (m) { const body = store.manifests[m[1]]; if (!body) { res.writeHead(404); return res.end('{"error":"no such tag"}'); } res.writeHead(200); return res.end(body); }
  m = path.match(new RegExp(`^/v2/${REPO}/blobs/(.+)$`));
  const b = m && store.blobs.get(m[1]); if (!b) { res.writeHead(404); return res.end(); }
  res.writeHead(200); res.end(b);
});
const registry = await listen(storeServer);

const dir = await mkdtemp(join(tmpdir(), "containers-registry-"));
const blocks = await holder(all, "honest");
const runner = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: [`blocks:${blocks.url}`], cacheDir: join(dir, "cache"), registry });
const base = `http://127.0.0.1:${runner.port}`;
const get = (path, init = {}) => fetch(`${base}${path}`, { redirect: "manual", ...init });
try {
  // The pull an Ollama client makes.
  const m = await get(`/v2/${REPO}/manifests/latest`);
  assert.equal(m.status, 200);
  const text = await m.text();
  assert.equal(text, store.manifests.latest, "the manifest is passed on byte for byte");
  assert.equal(m.headers.get("docker-content-digest"), `sha256:${sha256(Buffer.from(text))}`);
  const manifest = JSON.parse(text);
  for (const blob of [manifest.config, ...manifest.layers]) {
    const head = await get(`/v2/${REPO}/blobs/${blob.digest}`, { method: "HEAD" });
    const r = await get(`/v2/${REPO}/blobs/${blob.digest}`);
    if (blob.mediaType.endsWith(".model")) {
      assert.equal(r.status, 307); assert.equal(head.status, 307);
      const to = new URL(r.headers.get("location"));
      assert.equal(to.hostname, "localhost", "the model blob is a redirect to another host name, as Ollama requires");
      assert.equal(Number(to.port), runner.port, "of this same runner");
      assert.equal(to.pathname, `/${REPO}/resolve/${COMMIT}/tiny-Q4_K_M.gguf`);
      const bytes = new Uint8Array(await (await fetch(`${base}${to.pathname}`)).arrayBuffer());
      assert.equal(`sha256:${sha256(bytes)}`, blob.digest, "and its bytes, from checked blocks, are the SHA-256 the manifest names");
      // Asked by the other name, the redirect names the first: always the other of the two.
      const back = await new Promise((got, failed) => request({ host: "127.0.0.1", port: runner.port, path: `/v2/${REPO}/blobs/${blob.digest}`, headers: { host: `localhost:${runner.port}` } }, (r) => { r.resume(); got(r.headers.location); }).on("error", failed).end());
      assert.equal(new URL(back).hostname, "127.0.0.1");
    } else {
      assert.equal(r.status, 200); assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-length"), String(blob.size));
      assert.equal(`sha256:${sha256(new Uint8Array(await r.arrayBuffer()))}`, blob.digest);
    }
  }
  assert.ok(!store.asked.some((p) => p.includes(sha256(model))), "the model is never asked of the store");
  assert.ok(blocks.asked.blocks > 2, "the model's bytes came from the block holder");
  const part = await get(`/v2/${REPO}/blobs/sha256:${sha256(template)}`, { headers: { range: "bytes=3-6" } });
  assert.equal(part.status, 206); assert.equal(await part.text(), template.subarray(3, 7).toString());
  ok("a registry pull of a pinned GGUF model: the manifest byte for byte, the model from checked blocks through a redirect, each small blob by its SHA-256");

  // What is refused.
  const code = async (r) => [r.status, (await r.json()).errors[0].code];
  assert.deepEqual(await code(await get(`/v2/${REPO}/manifests/foreign`)), [404, "MANIFEST_UNKNOWN"], "a manifest whose model the descriptor does not name");
  assert.deepEqual(await code(await get(`/v2/${REPO}/manifests/resized`)), [404, "MANIFEST_UNKNOWN"], "a manifest whose model is another size");
  assert.deepEqual(await code(await get(`/v2/${REPO}/manifests/nope`)), [404, "MANIFEST_UNKNOWN"], "a tag the store refuses");
  assert.deepEqual(await code(await get(`/v2/someone/else/manifests/latest`)), [404, "NAME_UNKNOWN"], "a repository that is not pinned");
  assert.deepEqual(await code(await get(`/v2/${REPO}/blobs/sha256:${"0".repeat(64)}`)), [404, "BLOB_UNKNOWN"], "a blob no manifest named");
  assert.equal((await get(`/v2/${REPO}/manifests/latest`, { method: "PUT" })).status, 405);
  assert.equal((await get(`/v2/${REPO}/blobs/sha256:${sha256(template)}`, { method: "DELETE" })).status, 405);
  // The store turns hostile: the template's bytes change. The blob is refused, not passed on.
  store.blobs.set(`sha256:${sha256(template)}`, Buffer.from("{{ .System }}"));
  assert.deepEqual(await code(await get(`/v2/${REPO}/blobs/sha256:${sha256(template)}`)), [404, "BLOB_UNKNOWN"], "a small blob whose bytes are not its SHA-256");
  // The other GGUF of the repository is a model too: its blob is a redirect even though no manifest was asked for it.
  assert.equal((await get(`/v2/${REPO}/blobs/sha256:${sha256(other)}`)).status, 307);
  ok("refused: a manifest the descriptor does not bear out, an unpinned repository, an unnamed blob, a write, and a small blob that is not its SHA-256");
} finally {
  await runner.close(); await blocks.close(); storeServer.close();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(0);
