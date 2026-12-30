// What the containers tests run against, on this machine only: a stand-in for Hugging Face's read routes serving one
// revision, and block holders that answer honestly, hold half the blocks, or alter what they send.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { carHeader, carSection } from "../../web/containers.mjs";

export const REPO = "test-org/tiny-model";
export const COMMIT = "0123456789abcdef0123456789abcdef01234567";

// A safetensors file of three tensors, about 3 MB, so its chain is many blocks and a range can fall inside one.
function safetensors() {
  const sizes = { "a.weight": 1_000_000, "b.weight": 2_000_000, "c.bias": 4_096 };
  let at = 0; const head = {};
  for (const [name, n] of Object.entries(sizes)) { head[name] = { dtype: "U8", shape: [n], data_offsets: [at, at + n] }; at += n; }
  head.__metadata__ = { format: "pt" };
  const json = Buffer.from(JSON.stringify(head)), len = Buffer.alloc(8); len.writeBigUInt64LE(BigInt(json.length));
  const data = Buffer.alloc(at); for (let i = 0; i < at; i++) data[i] = (i * 2654435761) >>> 13 & 255;
  return Buffer.concat([len, json, data]);
}
export const FILES = {
  "config.json": Buffer.from(JSON.stringify({ model_type: "tiny", hidden_size: 8 })),
  "model.safetensors": safetensors(),
  "nested/tokenizer.json": Buffer.from(JSON.stringify({ vocab: Object.fromEntries([...Array(5000)].map((_, i) => [`t${i}`, i])) })),
  "empty.txt": Buffer.alloc(0),
};
const gitBlob = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const LFS = { has: (path) => path.endsWith(".safetensors") };
export const pointerOf = (b) => Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${createHash("sha256").update(b).digest("hex")}\nsize ${b.length}\n`);

const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${server.address().port}`)));

/** Hugging Face's revision info and file routes for one revision; `files` may differ from what the info names. */
export async function fakeHub({ files = FILES, served = files, ranges = served } = {}) {
  const asked = [];
  const siblings = Object.entries(files).map(([path, b]) => LFS.has(path)
    ? { rfilename: path, size: b.length, blobId: gitBlob(pointerOf(b)), lfs: { sha256: createHash("sha256").update(b).digest("hex"), size: b.length, pointerSize: 134 } }
    : { rfilename: path, size: b.length, blobId: gitBlob(b) });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://hub"), path = decodeURIComponent(url.pathname); asked.push(path);
    if (path === `/api/models/${REPO}/revision/main` || path === `/api/models/${REPO}/revision/${COMMIT}`) {
      res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ id: REPO, sha: COMMIT, siblings }));
    }
    const m = path.match(new RegExp(`^/${REPO}/resolve/${COMMIT}/(.+)$`));
    const r = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
    const b = m && (r ? ranges : served)[m[1]];
    if (!b) { res.writeHead(404); return res.end(); }
    if (r) { const a = Number(r[1]), z = Math.min(Number(r[2]), b.length - 1); res.writeHead(206, { "content-range": `bytes ${a}-${z}/${b.length}` }); return res.end(b.subarray(a, z + 1)); }
    res.writeHead(200, { "content-length": String(b.length) }); res.end(b);
  });
  return { url: await listen(server), asked, close: () => new Promise((ok) => server.close(ok)) };
}

/**
 * A block holder over `blocks` (Map cid -> bytes). `mode`: honest; half and otherhalf hold disjoint halves; hostile
 * flips a byte in every third block it sends; forge alters every block.
 */
export async function holder(blocks, mode = "honest") {
  const asked = { one: 0, car: 0, blocks: 0 };
  const holds = (cid) => mode === "half" ? cid.charCodeAt(cid.length - 1) % 2 === 0 : mode === "otherhalf" ? cid.charCodeAt(cid.length - 1) % 2 === 1 : true;
  let n = 0;
  const give = (cid) => {
    if (!holds(cid) || !blocks.has(cid)) return null;
    const b = Uint8Array.from(blocks.get(cid)); n += 1; asked.blocks += 1;
    if (mode === "forge" || (mode === "hostile" && n % 3 === 0)) b[b.length >> 1] ^= 1;
    return b;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://holder");
    const m = url.pathname.match(/^\/ipfs\/([a-z2-7]+)$/);
    if (m) { asked.one += 1; const b = give(m[1]); if (!b) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(b); }
    if (url.pathname === "/_car" && req.method === "POST") {
      asked.car += 1; let body = ""; for await (const c of req) body += c;
      const cids = JSON.parse(body); res.writeHead(200); res.write(carHeader(cids.slice(0, 1)));
      for (const cid of cids) { const b = give(cid); if (b) for (const p of carSection(cid, b)) res.write(p); }
      return res.end();
    }
    res.writeHead(404); res.end();
  });
  return { url: await listen(server), asked, close: () => new Promise((ok) => server.close(ok)) };
}

export const ok = (what) => console.log(`  ok  ${what}`);

// A model in two safetensors shards of F16 tensors, the layers split across them and out of order, with its index.
function shard(tensors, seed) {
  let at = 0; const head = {};
  for (const [name, n] of tensors) { head[name] = { dtype: "F16", shape: [n], data_offsets: [at, at + 2 * n] }; at += 2 * n; }
  const json = Buffer.from(JSON.stringify(head)), len = Buffer.alloc(8); len.writeBigUInt64LE(BigInt(json.length));
  const data = Buffer.alloc(at); for (let i = 0; i < at; i++) data[i] = ((i + seed) * 2654435761) >>> 11 & 255;
  return Buffer.concat([len, json, data]);
}
export function shardedFiles() {
  return {
    "config.json": Buffer.from(JSON.stringify({ architectures: ["TinyForCausalLM"], model_type: "tiny" })),
    "model-00001-of-00002.safetensors": shard([["model.embed_tokens.weight", 300_000], ["model.layers.0.mlp.weight", 100_000], ["model.layers.10.mlp.weight", 100_000]], 1),
    "model-00002-of-00002.safetensors": shard([["model.layers.2.mlp.weight", 150_000], ["model.layers.1.mlp.weight", 100_000], ["model.norm.weight", 1_000], ["lm_head.weight", 200_000]], 2),
  };
}

/** A fake of the kubo HTTP API: `local` is what it holds, `network` what IPFS would give it (the workflow's node). */
export function fakeNode(network) {
  const local = new Map(), pins = [], fetched = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://node"), arg = url.searchParams.get("arg");
    const answer = (b) => { res.writeHead(200); res.end(b); };
    const fail = (why) => { res.writeHead(500); res.end(why); };
    if (url.pathname === "/api/v0/cat") return network.has(arg) ? answer(network.get(arg)) : fail("not found");
    if (url.pathname === "/api/v0/block/get") {
      if (local.has(arg)) return answer(local.get(arg));
      if (url.searchParams.get("offline") === "true") return fail("block was not found locally (offline)");
      if (!network.has(arg)) return fail("not found");
      fetched.push(arg); local.set(arg, network.get(arg));
      return answer(network.get(arg));
    }
    if (url.pathname === "/api/v0/pin/add") { pins.push({ arg, recursive: url.searchParams.get("recursive") }); return answer("{}"); }
    fail("unknown");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({
    api: `http://127.0.0.1:${server.address().port}`, local, pins, fetched, close: () => new Promise((d) => server.close(d)),
  })));
}
