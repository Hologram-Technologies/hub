// The prompt's adversarial cases, each run against the local runner, each
// required to be refused before a client holds the bytes, and each naming the
// check that refused it.
//
//   node tests/runner/adversarial.mjs <holo url> [<published index url>]
//
// Every byte source here stands on this machine and attacks one way. Hugging
// Face is drained, so the signed record is the only authority. The forged
// signature case needs the published index, because it forges a real one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptUnsignedIndexForTests } from "../../edge/edge.mjs";
import { forget, handle, start } from "../../runner/local.mjs";
import { checkTensorsOfFile, tensorAddresses } from "../../runner/uor.mjs";

const [holo, published = "https://hologram-technologies.github.io/hub/data/index/"] = process.argv.slice(2);
if (!holo) {
  console.error("usage: node tests/runner/adversarial.mjs <holo url> [<published index url>]");
  process.exit(64);
}

let checks = 0;
const refused = (what, by) => { checks += 1; console.log(`  ok  ${what}\n      refused by: ${by}`); };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const gitBlob = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");

// A safetensors file: an 8-byte little-endian header length, the JSON header,
// then each tensor's bytes, in the order given.
function safetensors(tensors) {
  const header = {};
  let at = 0;
  for (const t of tensors) {
    header[t.name] = { dtype: "F32", shape: [t.bytes.length / 4], data_offsets: [at, at + t.bytes.length] };
    at += t.bytes.length;
  }
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(json.length));
  return Buffer.concat([length, json, ...tensors.map((t) => t.bytes)]);
}
const fill = (n, seed) => Buffer.alloc(n).map((_, i) => (i * seed + 11) & 0xff);
const A = fill(4096, 31), B = fill(4096, 47), C = fill(2048, 13);
const SHARD1 = safetensors([{ name: "a", bytes: A }, { name: "b", bytes: B }]);
const SHARD2 = safetensors([{ name: "c", bytes: C }]);
const OLD1 = safetensors([{ name: "a", bytes: fill(4096, 5) }, { name: "b", bytes: B }]);
const POINTER = Buffer.from("version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 0\n");
const S1 = "model-00001-of-00002.safetensors";
const S2 = "model-00002-of-00002.safetensors";

// What each attacker sends for the first shard.
const flipped = Buffer.from(SHARD1);
flipped[flipped.length - 100] ^= 0x01;
const swapped = safetensors([{ name: "a", bytes: B }, { name: "b", bytes: A }]);
// The header A and B keep their names and offsets; only their bytes trade places.
const swappedSameHeader = Buffer.concat([SHARD1.subarray(0, SHARD1.length - A.length - B.length), B, A]);
const hostile = Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0]), Buffer.from("{}")]);
const ATTACKS = {
  corrupted: flipped,
  truncated: SHARD1.subarray(0, SHARD1.length / 2),
  reordered: SHARD2,
  "wrong-name": swappedSameHeader,
  replayed: OLD1,
  hostile,
};

const port = await new Promise((resolve) => {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type, "content-length": body.length });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (url.pathname === "/index/root.json") return send(200, Buffer.from(JSON.stringify(root)));
    const wanted = url.pathname.match(/^\/index\/models\/(.+)\.json$/);
    if (wanted && records[decodeURIComponent(wanted[1])]) {
      return send(200, Buffer.from(JSON.stringify(records[decodeURIComponent(wanted[1])])));
    }
    const attack = url.pathname.match(/^\/attack\/([\w-]+)\/(.+)$/);
    if (attack) {
      const name = decodeURIComponent(attack[2]);
      const body = name === S1 ? ATTACKS[attack[1]] : SHARD2;
      return send(200, body, "application/octet-stream");
    }
    if (url.pathname.startsWith("/forged/")) return forged(url.pathname.slice("/forged/".length), res);
    return send(404, Buffer.from("{}"));
  }).listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const base = `http://127.0.0.1:${port}`;

const lfs = (path, bytes) => ({ path, size: bytes.length, gitSha1: gitBlob(POINTER), sha256: sha256(bytes), pointerSize: POINTER.length });
const REVISION = "c".repeat(40);
const records = {};
for (const name of Object.keys(ATTACKS)) {
  const repo = `adversary/${name}`;
  records[repo] = {
    format: "hologram.hub.release/v2",
    repo,
    revision: REVISION,
    info: { author: "adversary", tags: [], pipeline_tag: null, library_name: null, createdAt: null, lastModified: null, gated: false, private: false, disabled: false },
    config: null, cardData: null, card: null, safetensors: null, transformersInfo: null,
    observed: { source: base, date: "2026-11-30", downloads: 0, likes: 0 },
    files: [lfs(S1, SHARD1), lfs(S2, SHARD2)],
    sources: [{ kind: "modelscope.cn", resolve: `${base}/attack/${name}/`, missing: [] }],
  };
}
const root = {
  format: "hologram.hub.index/v2",
  catalog: sha256(Buffer.from("[]")),
  rules: "test",
  browse: [],
  records: Object.entries(records).map(([repo, r]) => ({ repo, revision: REVISION, sha256: sha256(Buffer.from(JSON.stringify(r))) })),
};

const work = await mkdtemp(join(tmpdir(), "hub-adversary-"));
const cacheDir = join(work, "cache");
await mkdir(cacheDir, { recursive: true });
await start({ holo, huggingFace: false, drain: ["huggingface.co"], cacheDir });
await adoptUnsignedIndexForTests(`${base}/index/`);
forget();

// A delivery attack: the client must not hold a complete file, and the runner
// must say which check refused it.
async function attempt(name) {
  // Each attack is its own: a quarantine from the one before must not decide it.
  forget();
  const notes = [];
  const response = await handle(new Request(`http://127.0.0.1/via/modelscope.cn/adversary/${name}/resolve/main/${S1}`), { onNote: (line) => notes.push(line) });
  let body = null;
  let broke = null;
  try {
    body = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    broke = error;
  }
  return { response, body, broke, notes: notes.join(" | ") };
}
function rejected({ response, body, broke }) {
  if (response.status >= 400) return true;
  return broke !== null || !body || sha256(body) !== sha256(SHARD1);
}

// 1-5: what a source sends instead of the first shard.
for (const [name, rule, why] of [
  ["corrupted", "HK-10 accept, the SHA-256 the record names", "one bit of a tensor flipped"],
  ["truncated", "HK-10 accept, the size the record names", "the first half of the file"],
  ["reordered", "HK-10 accept, the SHA-256 the record names", "the second shard's bytes under the first shard's name"],
  ["wrong-name", "HK-10 accept, the SHA-256 the record names", "two valid tensors' bytes swapped under each other's names"],
  ["replayed", "HK-10 accept, the SHA-256 the record names", "the same file from an older revision"],
]) {
  const seen = await attempt(name);
  assert.ok(rejected(seen), `${name}: the client must not hold the attacker's file`);
  assert.equal(seen.response.status, 502, `${name}: a source sending other bytes is a quarantine, not an outage`);
  assert.equal(seen.response.headers.get("x-error-code"), "Quarantined", `${name}: the refusal must carry its code`);
  assert.match(seen.notes, /sent bytes that are not/, `${name}: the runner must say the bytes were refused`);
  const detail = seen.notes.match(/sha256 [0-9a-f]{64} and \d+ bytes, the record says [0-9a-f]{64} and \d+/);
  assert.ok(detail, `${name}: the refusal must name the digest and size it compared: ${seen.notes}`);
  refused(`${name}: ${why}`, `${rule} (${detail[0].slice(0, 60)}...)`);
}

// The tensor check names the tensors, not only the file: with a witnessed
// manifest, the swapped bytes are named per tensor.
const manifest = { tensors: [...tensorAddresses(SHARD1)].map(([n, a]) => ({ file: S1, name: n, blake3: a })) };
await writeFile(join(work, "swapped.safetensors"), swappedSameHeader);
const tensors = await checkTensorsOfFile(manifest, S1, join(work, "swapped.safetensors"));
assert.deepEqual(tensors.mismatched.map((t) => t.name).sort(), ["a", "b"]);
refused("wrong-name, per tensor: tensors a and b each named as not their witnessed address", "HK-49, every tensor the manifest declares, by BLAKE3");

// 6: a hostile header, as a source would send it. Delivery refuses it on its
// digest, and the tensor check refuses it without reading a header longer
// than the file.
const hostileSeen = await attempt("hostile");
assert.ok(rejected(hostileSeen));
assert.equal(hostileSeen.response.status, 502);
await writeFile(join(work, "hostile.safetensors"), hostile);
const before = process.memoryUsage().rss;
const hostileTensors = await checkTensorsOfFile(manifest, S1, join(work, "hostile.safetensors"));
const grew = process.memoryUsage().rss - before;
assert.ok(hostileTensors.mismatched.length > 0, "a hostile header must fail the tensor check");
assert.ok(grew < 256 << 20, `a header claiming 2 GiB must not be allocated (memory grew ${grew} bytes)`);
assert.throws(() => tensorAddresses(hostile), /runs past the end/);
refused("hostile header: a header length of 2 GiB in a 10-byte file", "HK-10 accept on delivery; the tensor check reads no header longer than the file");

// 7: a forged signature. The published index root, one byte changed, under
// its real Sigstore bundle: the runner must refuse the whole index.
const [realRoot, realBundle] = await Promise.all([
  fetch(new URL("root.json", published)).then((r) => r.arrayBuffer()).then((b) => Buffer.from(b)),
  fetch(new URL("index.sigstore.json", published)).then((r) => r.text()),
]);
const forgedRoot = Buffer.from(realRoot);
forgedRoot[forgedRoot.indexOf("hologram")] = "H".charCodeAt(0);
function forged(name, res) {
  const body = name === "root.json" ? forgedRoot : name === "index.sigstore.json" ? Buffer.from(realBundle) : Buffer.from("{}");
  res.writeHead(name.endsWith(".json") && body.length > 2 ? 200 : 404, { "content-length": body.length });
  res.end(body);
}
forget();
const ready = await start({ holo, index: `${base}/forged/`, huggingFace: false, drain: ["huggingface.co"], cacheDir });
assert.match(ready.index, /^refused \(signature check failed: .*subject/, `a forged index root must be refused: ${ready.index}`);
refused("forged signature: the published index root with one byte changed, under its real Sigstore bundle", `the index signature check (${ready.index})`);

console.log("  --  replayed signed index: not covered. Only the current signed root is");
console.log("      published, and the runner checks no root's age, so an older, validly");
console.log("      signed root would be accepted. docs/plan.md records it.");

await rm(work, { recursive: true, force: true });
console.log(`tests/runner/adversarial: ${checks} cases refused`);
process.exit(0);
