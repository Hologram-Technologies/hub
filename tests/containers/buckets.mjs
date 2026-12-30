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
import { bucketsRoute, createContainers, relayHf } from "../../deploy/publish/containers.mjs";
import { found, skillOf, skillsIn } from "../../web/skill.mjs";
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
  // HK-92: a stand-in for huggingface.co, holding one public bucket the hub does not keep. Its file is a redirect to
  // a "CDN" path of its own, as Hugging Face answers; its namespace listing pages with a Link back to itself.
  const ELSEWHERE = new TextEncoder().encode("bytes Hugging Face keeps\n");
  const hfSeen = [];
  const hfSide = createServer((req, res) => {
    hfSeen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    const u = new URL(req.url, "http://x"), at = `http://127.0.0.1:${hfSide.address().port}`;
    if (u.pathname === "/api/buckets/elsewhere/public") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ _id: "6b08", id: "elsewhere/public", author: "elsewhere", private: false, createdAt: "2026-11-26T14:35:21.000Z", updatedAt: "2026-11-26T14:36:45.548Z", size: ELSEWHERE.length, totalFiles: 1, repoType: "bucket", cdnRegions: [] }));
    } else if (u.pathname === "/api/buckets/elsewhere" && !u.searchParams.get("cursor")) {
      res.writeHead(200, { "content-type": "application/json", link: `<${at}/api/buckets/elsewhere?cursor=2>; rel="next"` }).end(JSON.stringify([{ id: "elsewhere/public", private: false, size: ELSEWHERE.length, totalFiles: 1, createdAt: "2026-11-26T14:35:21.000Z", updatedAt: "2026-11-26T14:35:21.000Z", repoType: "bucket", cdnRegions: [] }]));
    } else if (u.pathname === "/api/buckets/elsewhere") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ id: "elsewhere/second", private: false, size: 0, totalFiles: 0, createdAt: "2026-11-26T14:35:21.000Z", updatedAt: "2026-11-26T14:35:21.000Z", repoType: "bucket", cdnRegions: [] }]));
    } else if (u.pathname === "/api/buckets/elsewhere/public/tree" || u.pathname === "/api/buckets/elsewhere/public/paths-info") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ type: "file", path: "notes.txt", size: ELSEWHERE.length, xetHash: "e1", mtime: "2026-11-26T14:36:35.717Z", uploadedAt: "2026-11-26T14:36:45.518Z" }]));
    } else if (u.pathname === "/buckets/elsewhere/public/resolve/notes.txt") {
      res.writeHead(302, { location: `${at}/cdn/notes.txt`, "x-linked-size": String(ELSEWHERE.length), "x-linked-etag": '"e1"', "set-cookie": "s=1" }).end();
    } else if (u.pathname === "/api/buckets/elsewhere/public/xet-read-token") {
      res.writeHead(200, { "content-type": "application/json", "x-xet-cas-url": "https://cas.example", "x-xet-access-token": "t0", "x-xet-token-expiration": "1797096048" })
        .end(JSON.stringify({ casUrl: "https://cas.example", accessToken: "t0", exp: 1797096048 }));
    } else if (u.pathname === "/cdn/notes.txt") {
      res.writeHead(200, { "content-type": "text/plain", "content-length": ELSEWHERE.length }).end(ELSEWHERE);
    } else {
      res.writeHead(401, { "content-type": "application/json", "x-error-message": "Invalid username or password." }).end(JSON.stringify({ error: "Invalid username or password." }));
    }
  });
  await new Promise((d) => hfSide.listen(0, "127.0.0.1", d));
  const upstream = `http://127.0.0.1:${hfSide.address().port}`;
  let base = "";
  const route = bucketsRoute(keeper, { relay: (q, r, u, o) => relayHf(q, r, u, { ...o, upstream, origin: base }) });
  const hubSeen = [];
  server = createServer(async (req, res) => { hubSeen.push(req.url); if (!(await route(req, res))) res.writeHead(404).end(); });
  await new Promise((d) => server.listen(0, "127.0.0.1", d));
  base = `http://127.0.0.1:${server.address().port}`;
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
other = api.bucket_info("elsewhere/public")
out["other"] = [other.id, other.total_files]
out["listed"] = sorted(b.id for b in api.list_buckets("elsewhere"))
out["otherFile"] = fs.cat_file("hf://buckets/elsewhere/public/notes.txt").decode()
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
  assert.deepEqual(got.other, ["elsewhere/public", 1], "a bucket the hub does not keep is Hugging Face's answer");
  assert.deepEqual(got.listed, ["elsewhere/public", "elsewhere/second"], "a namespace listing pages on");
  assert.ok(hubSeen.some((u) => u.includes("cursor=2")), "the next page is asked of the hub, not of Hugging Face directly");
  assert.equal(got.otherFile, new TextDecoder().decode(ELSEWHERE), "a file Hugging Face keeps arrives by its redirect");
  assert.ok(!hfSeen.some((l) => l.includes("hologram/")), "a bucket the hub keeps is never asked of Hugging Face");
  assert.ok(hfSeen.every((l) => l.endsWith(" ")), "no credential goes on to Hugging Face");
  // HK-93: every bucket operation Hugging Face publishes (huggingface.co/.well-known/openapi.json, read 2026-12-11)
  // has a typed answer here, for a bucket the hub keeps and for one it passes through.
  const OPERATIONS = [
    ["GET", "/api/buckets/{ns}", "read"], ["GET", "/api/buckets/{id}", "read"], ["GET", "/api/buckets/{id}/tree", "read"],
    ["POST", "/api/buckets/{id}/paths-info", "read"], ["GET", "/buckets/{id}/resolve/{file}", "read"],
    ["GET", "/api/buckets/{id}/events", "unserved"], ["GET", "/api/buckets/{id}/resource-group", "unserved"],
    ["GET", "/api/buckets/{id}/xet-read-token", "unserved"], ["GET", "/api/buckets/{id}/xet-write-token", "unserved"],
    ["POST", "/api/buckets/{id}", "write"], ["DELETE", "/api/buckets/{id}", "write"], ["POST", "/api/buckets/{id}/batch", "write"],
    ["POST", "/api/buckets/{id}/lfs-files/duplicate", "write"], ["POST", "/api/buckets/{id}/resource-group", "write"],
    ["PUT", "/api/buckets/{id}/settings", "write"],
  ];
  const asked = hfSeen.length;
  for (const [id, file, kept] of [[BUCKET, "data/notes.txt", true], ["elsewhere/public", "notes.txt", false]]) {
    for (const [method, path, kind] of OPERATIONS) {
      const at = path.replace("{ns}", id.split("/")[0]).replace("{id}", id).replace("{file}", file);
      const r = await fetch(`${base}${at}`, { method, redirect: "manual", ...(method === "POST" || method === "PUT" ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ paths: [file] }) } : {}) });
      await r.arrayBuffer();
      const said = `${method} ${at} answered ${r.status} ${r.headers.get("x-error-code") ?? ""}`;
      if (kind === "write") assert.deepEqual([r.status, r.headers.get("x-error-code")], [405, "MethodNotAllowed"], said);
      else if (kind === "read") assert.ok(r.status === 200 || r.status === 302, said);
      else if (kept) assert.deepEqual([r.status, r.headers.get("x-error-code")], [501, "NotImplemented"], said);
      else assert.equal(r.headers.get("x-hub-source"), "huggingface", said);
    }
  }
  assert.ok(hfSeen.slice(asked).every((l) => l.startsWith("GET ") || l.includes("/paths-info")), "no write reaches Hugging Face");
  ok("every bucket operation Hugging Face publishes is answered: reads served, the rest refused by name");
  const write = await fetch(`${base}/api/buckets/elsewhere/public`, { method: "DELETE" });
  assert.equal(write.status, 405, "changing a bucket the hub does not keep is refused here, never passed on");
  assert.ok(!hfSeen.some((l) => l.startsWith("DELETE")));
  const head = await fetch(`${base}/buckets/elsewhere/public/resolve/notes.txt`, { redirect: "manual" });
  assert.equal(head.headers.get("x-hub-source"), "huggingface", "a passed-through answer says it was not checked here");
  assert.equal(head.headers.get("set-cookie"), null, "Hugging Face's cookies are not passed on");
  const token = await fetch(`${base}/api/buckets/elsewhere/public/xet-read-token`);
  await token.arrayBuffer();
  assert.deepEqual(["x-xet-cas-url", "x-xet-access-token", "x-xet-token-expiration"].map((h) => token.headers.get(h)), ["https://cas.example", "t0", "1797096048"],
    "a read token's Xet headers reach the client, which reads them rather than the body");
  hfSide.close();
  ok("a bucket the hub does not keep is Hugging Face's own answer, marked as such, paged through the hub, never written");

  // HK-90: served only from what the node holds; a block it lost is an error, never a fetch.
  const weights = putObject(FILES["data/weights.bin"]).entry.list;
  const lost = [...putObject(FILES["data/weights.bin"]).blocks.keys()].find((c) => c !== weights);
  node.local.delete(lost);
  const before = node.fetched.length;
  const r = await fetch(`${base}/buckets/${BUCKET}/resolve/data/weights.bin`);
  await r.arrayBuffer();
  assert.deepEqual([r.status, r.headers.get("x-error-code")], [502, "SourceUnavailable"], "a file missing a block is refused by name before any byte, never begun as a 200");
  // HK-96: a reader that names the ETag it holds is told 304 without a block being read, so even this file answers.
  {
    const url = `${base}/buckets/${BUCKET}/resolve/data/weights.bin`;
    const etag = (await fetch(url, { method: "HEAD" })).headers.get("etag");
    const same = await fetch(url, { headers: { "if-none-match": `W/"other", ${etag}` } });
    assert.deepEqual([same.status, (await same.arrayBuffer()).byteLength, same.headers.get("etag")], [304, 0, etag], "the ETag the reader holds is answered 304 with no body");
    const other = await fetch(url, { headers: { "if-none-match": '"0000"' } });
    await other.arrayBuffer();
    assert.equal(other.status, 502, "any other ETag is answered as a plain read is");
    const small = `${base}/buckets/${BUCKET}/resolve/README.md`;
    const tag = (await fetch(small, { method: "HEAD" })).headers.get("etag");
    const full = await fetch(small, { headers: { "if-none-match": '"0000"' } });
    assert.deepEqual([full.status, (await full.arrayBuffer()).byteLength > 0], [200, true], "a file the reader does not hold is sent whole");
    assert.equal((await fetch(small, { headers: { "if-none-match": tag } })).status, 304);
    ok("a read naming the ETag it holds is answered 304 and reads no block");
  }
  assert.equal(node.fetched.length, before, "nothing was fetched from the network");
  ok("a bucket is read only from the blocks the node holds");
} finally {
  server?.close();
  await node.close();
}
// HK-94: a skill is a folder that holds SKILL.md, named by that file's own front matter, and found from a listing alone.
{
  const listing = [
    { type: "directory", path: "skills" },
    { type: "file", path: "skills/plan/SKILL.md" },
    { type: "file", path: "skills/plan/references/map.md" },
    { type: "file", path: "skills/notes/README.md" },
    { type: "file", path: "skills/deep/er/SKILL.md" },
    { type: "directory", path: "skills/SKILL.md" },
    { type: "file", path: "skills/plan/NOT-SKILL.md" },
  ];
  assert.deepEqual(skillsIn(listing), ["skills/plan", "skills/deep/er"], "the folders that hold SKILL.md, and no other");
  assert.deepEqual(skillsIn([{ type: "file", path: "skills/plan/SKILL.md" }, { type: "file", path: "skills/plan/a/SKILL.md" }], "skills/plan"), ["skills/plan/a"], "a skill is not one of its own");
  assert.deepEqual(skillOf('---\nname: plan\ndescription: "Plans work too large for one sitting."\nmetadata:\n  name: other\n---\n# Plan\n'), { name: "plan", description: "Plans work too large for one sitting." }, "the name and description are the front matter's own");
  assert.deepEqual(skillOf("---\r\nname: plan\r\ndescription: >\r\n  Plans work\r\n  in steps.\r\nlicense: MIT\r\n---\r\n"), { name: "plan", description: "Plans work in steps." }, "a folded description is read whole");
  assert.equal(skillOf("# Plan\nname: plan\n"), null, "a file without front matter declares no skill");
  assert.equal(skillOf("---\ndescription: nameless\n---\n"), null, "front matter without a name declares no skill");
  assert.equal(skillOf("text\n---\nname: late\n---\n"), null, "front matter is only at the head of the file");
  ok("a skill is read from SKILL.md alone, and a bucket's skills from its listing");
}
// HK-95: the one search bar finds a row only when every word of the query is in what the row is called.
{
  const rows = [{ text: "hologram/skills" }, { text: "huggingface/skills" }, { text: "huggingface/cdn-live" }, { text: "ci-guard" }];
  assert.deepEqual(found(rows, "skills", 3).map((r) => r.text), ["hologram/skills", "huggingface/skills"], "every row called by the word, in the order given");
  assert.deepEqual(found(rows, "Hugging  SKILLS", 3).map((r) => r.text), ["huggingface/skills"], "every word must be there, whatever its case");
  assert.deepEqual(found(rows, "skills live", 3), [], "a row that lacks one word is not found");
  assert.deepEqual(found(rows, "i", 2).length, 2, "no more rows than asked for");
  assert.deepEqual(found(rows, "   ", 3), [], "an empty query finds nothing");
  ok("the search bar finds buckets and skills by every word of the query");
}
console.log("HK-89, HK-90, HK-92 to HK-96: passed");
