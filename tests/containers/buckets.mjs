// κ buckets on holohub.io: kept only as the hub's buckets workflow signed them (HK-89), and served to the unchanged
// huggingface_hub client from the blocks the node holds (HK-90).
//
//   node tests/containers/buckets.mjs <python with huggingface_hub>
//
// The node is tests/containers/fixture.mjs's fake of the kubo HTTP API; the signature is HK-57's, tested in
// tests/publish/, so here `verify` answers its facts and which hub workflow signed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { bucketsRoute, createContainers } from "../../deploy/publish/containers.mjs";
import { bucketRound, Refused } from "../../tools/buckets-round.mjs";
import { carHeader, carSection, kappaOf } from "../../web/containers.mjs";
import { putObject, writeBucket } from "../../web/kappa/kappa-bucket.mjs";
import { fakeNode, ok } from "./fixture.mjs";

const python = process.argv[2];
if (!python) { console.error("usage: node tests/containers/buckets.mjs <python with huggingface_hub>"); process.exit(64); }
const enc = new TextEncoder();
const FACTS = { chain: true, time: true, log: true, signature: true, identity: true, subject: true, predicate: true };
const BUCKET = "hologram/demo";

// A bucket of three objects, one of them over three blocks long.
const FILES = {
  "README.md": enc.encode("# demo\n"),
  "data/weights.bin": Uint8Array.from({ length: 700_000 }, (_, i) => (i * 31) & 255),
  "data/notes.txt": enc.encode("κ bucket notes\n"),
};
function bucketOf(files, { badSha = null } = {}) {
  const entries = new Map(), blocks = new Map();
  for (const [key, bytes] of Object.entries(files)) {
    const { entry, blocks: b } = putObject(bytes);
    entries.set(key, key === badSha ? { ...entry, sha256: "0".repeat(64) } : entry);
    for (const [c, x] of b) blocks.set(c, x);
  }
  const w = writeBucket(entries);
  for (const [c, x] of w.blocks) blocks.set(c, x);
  return { version: w.version, blocks };
}
const carOf = (blocks) => Buffer.concat([carHeader([]), ...[...blocks].flatMap(([c, b]) => carSection(c, b))]);
const refusedWith = (re) => (e) => e instanceof Refused && re.test(e.message);

const demo = bucketOf(FILES);

// HK-89: the round holds exactly what the version reaches, each block its CID, each object its SHA-256.
const made = await bucketRound(carOf(demo.blocks), BUCKET, demo.version);
assert.deepEqual(made.round.blocks, [...demo.blocks.keys()].sort());
assert.deepEqual(made.round.buckets, [{ bucket: BUCKET, version: demo.version }]);
assert.deepEqual(made.round.pins, []);
const without = new Map(demo.blocks); without.delete([...without.keys()].find((c) => c !== demo.version));
await assert.rejects(bucketRound(carOf(without), BUCKET, demo.version), refusedWith(/does not carry/));
const other = bucketOf({ "x.txt": enc.encode("another bucket") });
await assert.rejects(bucketRound(carOf(new Map([...demo.blocks, ...other.blocks])), BUCKET, demo.version), refusedWith(/does not reach/));
const forged = new Map(demo.blocks), victim = [...forged.keys()].find((c) => c !== demo.version), bad = Uint8Array.from(forged.get(victim));
bad[bad.length - 1] ^= 1; forged.set(victim, bad);
await assert.rejects(bucketRound(carOf(forged), BUCKET, demo.version), refusedWith(/not the block its CID names/));
const lying = bucketOf(FILES, { badSha: "data/notes.txt" });
await assert.rejects(bucketRound(carOf(lying.blocks), BUCKET, lying.version), refusedWith(/SHA-256/));
await assert.rejects(bucketRound(carOf(demo.blocks), "no-namespace", demo.version), refusedWith(/namespace\/name/));
ok("a bucket round holds exactly what the version reaches; a missing, extra or altered block, or a wrong SHA-256, is refused");

// HK-89: the publisher keeps a bucket only from the buckets workflow, pins each block alone, and never goes back.
function roundOf(round) {
  const bytes = enc.encode(JSON.stringify(round)), cid = kappaOf(bytes);
  return { bytes, cid, statement: JSON.stringify({ format: "hologram.hub.containers-statement/1", round: cid, sha256: createHash("sha256").update(bytes).digest("hex"), revision: "b".repeat(40) }) };
}
async function settled(containers, round) {
  for (let i = 0; i < 500; i++) { const s = containers.status(round); if (s && ["pinned", "refused"].includes(s.status)) return s; await new Promise((d) => setTimeout(d, 10)); }
  throw new Error("the round never settled");
}
const dir = await mkdtemp(join(tmpdir(), "buckets-"));
const first = roundOf(made.round);
const newer = bucketOf({ ...FILES, "README.md": enc.encode("# demo, second version\n") });
const second = roundOf((await bucketRound(carOf(newer.blocks), BUCKET, newer.version)).round);
const node = await fakeNode(new Map([...demo.blocks, ...newer.blocks, [first.cid, first.bytes], [second.cid, second.bytes]]));
const by = (workflow, signedAt, statePath = join(dir, "state.json")) => createContainers({ api: node.api, statePath, freeMB: async () => 1e9, verify: async () => ({ ...FACTS, workflow, signedAt }) });
let server;
try {
  const fromContainers = by("containers", 5, join(dir, "c.json"));
  await fromContainers.request(first.statement, {});
  assert.match((await settled(fromContainers, first.cid)).reason, /containers workflow does not set buckets/);
  assert.deepEqual(await fromContainers.buckets(), {});
  const nobody = by(undefined, 5, join(dir, "n.json"));
  await assert.rejects(nobody.request(first.statement, {}), /signed by no workflow of the hub's/);

  const keeper = by("buckets", 10);
  await keeper.request(second.statement, {});
  assert.equal((await settled(keeper, second.cid)).status, "pinned");
  const pinnedFirst = node.pins.length;
  assert.ok(node.pins.every((p) => p.recursive === "false"), "every block is pinned alone");
  assert.equal(new Set(node.pins.map((p) => p.arg)).size, newer.blocks.size);
  const older = by("buckets", 3);
  await older.request(first.statement, {});
  assert.equal((await settled(older, first.cid)).status, "pinned");
  assert.ok(node.pins.length > pinnedFirst);
  assert.equal((await keeper.buckets())[BUCKET].version, newer.version, "a version signed earlier never replaces a later one");
  assert.deepEqual(await keeper.pins(), {}, "a bucket round pins no model revision");
  ok("the publisher keeps a bucket only from the buckets workflow, pins each block alone, and never goes back");

  // HK-90: the unchanged huggingface_hub client, pointed here by HF_ENDPOINT alone.
  const route = bucketsRoute(keeper);
  server = createServer(async (req, res) => { if (!(await route(req, res))) res.writeHead(404).end(); });
  await new Promise((d) => server.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${server.address().port}`;
  const script = `
import json, sys
from huggingface_hub import HfApi, HfFileSystem
api = HfApi(endpoint=sys.argv[1])
out = {}
info = api.bucket_info("${BUCKET}")
out["info"] = [info.id, info.total_files, info.size]
out["tree"] = sorted((f.path, getattr(f, "size", None)) for f in api.list_bucket_tree("${BUCKET}", recursive=True))
out["top"] = sorted(f.path for f in api.list_bucket_tree("${BUCKET}"))
out["paths"] = sorted(f.path for f in api.get_bucket_paths_info("${BUCKET}", ["README.md", "data/notes.txt", "missing.txt"]))
fs = HfFileSystem(endpoint=sys.argv[1])
with fs.open("hf://buckets/${BUCKET}/data/weights.bin", "rb") as f:
    f.seek(300000); part = f.read(500000)
out["range"] = [len(part), part[:4].hex()]
out["readme"] = fs.cat_file("hf://buckets/${BUCKET}/README.md").decode()
def err(f):
    try: f(); return "none"
    except Exception as e: return type(e).__name__
out["missing"] = err(lambda: api.bucket_info("hologram/absent"))
out["create"] = err(lambda: api.create_bucket("hologram/new"))
print(json.dumps(out))
`;
  const env = { ...process.env, HF_ENDPOINT: base, HF_HUB_DISABLE_TELEMETRY: "1", HF_HUB_DISABLE_IMPLICIT_TOKEN: "1", HF_TOKEN: "" };
  const { stdout } = await promisify(execFile)(python, ["-c", script, base], { env, maxBuffer: 1 << 24 });
  const got = JSON.parse(stdout.trim().split("\n").pop());
  assert.deepEqual(got.info, [BUCKET, 3, FILES["data/weights.bin"].length + FILES["data/notes.txt"].length + "# demo, second version\n".length]);
  assert.deepEqual(got.tree.filter(([, s]) => s !== null).map(([p]) => p), ["README.md", "data/notes.txt", "data/weights.bin"]);
  assert.deepEqual(got.top, ["README.md", "data"]);
  assert.deepEqual(got.paths, ["README.md", "data/notes.txt"]);
  assert.deepEqual(got.range, [400000, Buffer.from(FILES["data/weights.bin"].subarray(300000, 300004)).toString("hex")]);
  assert.equal(got.readme, "# demo, second version\n");
  assert.equal(got.missing, "BucketNotFoundError", "a bucket the hub does not keep is not found");
  assert.notEqual(got.create, "none", "making a bucket is refused");
  ok("huggingface_hub with HF_ENDPOINT alone lists, reads paths-info and reads with Range; an absent bucket and a new one are refused");

  // HK-90: served only from what the node holds; a block it lost is an error, never a fetch.
  const weights = putObject(FILES["data/weights.bin"]).entry.list;
  const lost = [...putObject(FILES["data/weights.bin"]).blocks.keys()].find((c) => c !== weights);
  node.local.delete(lost);
  const before = node.fetched.length;
  let whole = false;
  try {
    const r = await fetch(`${base}/buckets/${BUCKET}/resolve/data/weights.bin`);
    const body = await r.arrayBuffer();
    whole = r.status === 200 && body.byteLength === FILES["data/weights.bin"].length;
  } catch { /* the connection is cut once a block is missing */ }
  assert.equal(whole, false, "a file missing a block is never served whole");
  assert.equal(node.fetched.length, before, "nothing was fetched from the network");
  ok("a bucket is read only from the blocks the node holds");
} finally {
  server?.close();
  await node.close();
}
console.log("HK-89, HK-90: passed");
