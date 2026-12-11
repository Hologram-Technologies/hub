// A model revision as UOR Containers blocks, and reading it back from many untrusted providers (HK-74, HK-75).
// Runs in Node and in a browser: fetch, WebAssembly and typed arrays only.
//
// The block form is SI's code, copied unchanged into web/kappa/ (SOURCE.md): each file is a chain of canonical
// DAG-CBOR { data, next? } blocks, payloads of at most 262144 bytes cut from the end, named by its first block's CID,
// with a block list over it ({ size, chain, blocks | nodes }) that gives parallel and range reads. The descriptor is
// the hub's own kind, agreed with SI:
//   { kind: "hologram.hub.revision/1", repo, commit, files: [file...] in UTF-8 path order }, stored as a chain and
//   named by its chain CID, as the containers specification names a revision.
//   file: { path, size, kappa: raw BLAKE3 CID of the plain bytes, gitOid, sha256 (LFS files), blocks: the block
//   list's top node, tensors?: { name: [dtype, shape, start, end] } for safetensors }.
// κ, the chain, the git blob id and the SHA-256 are four facts, kept apart: none is derived from another.
import { cidOf } from "./kappa/kappa-cid.mjs";
import { decode, encode, fromBlocks, Link, PAYLOAD } from "./kappa/kappa-blocks.mjs";
import { blocksOf, toTree } from "./kappa/kappa-tree.mjs";
import { blake3, toHex } from "./kappa/hash.mjs";

export { decode, encode, Link, toTree, PAYLOAD };
export const REVISION = "hologram.hub.revision/1";
export const cidOfBlock = (bytes) => cidOf(`blake3:${toHex(blake3(bytes))}`, "dag-cbor");
export const kappaOf = (bytes) => cidOf(`blake3:${toHex(blake3(bytes))}`, "raw");

export class ContainersError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const refuse = (code, message) => { throw new ContainersError(code, message); };

// ---------------------------------------------------------------- one block, fast
// A block made from a payload and the next link the list names, written straight into one buffer. It is byte for
// byte what kappa-blocks.mjs encode({ data, next }) writes (tests/containers/pack.mjs holds the two together); SI's
// encoder copies a payload byte by byte, which is too slow for blocks cut from every range a host sends.
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const DATA = [0x64, 0x64, 0x61, 0x74, 0x61], NEXT = [0x64, 0x6e, 0x65, 0x78, 0x74];
function cidBin(cid) { const out = []; let bits = 0, v = 0; for (const c of cid.slice(1)) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 0xff); bits -= 8; } } return out; }
function cidText(bytes) { let out = "b", bits = 0, v = 0; for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(v << (5 - bits)) & 31]; return out; }
const head = (major, n) => n < 24 ? [(major << 5) | n] : n < 0x100 ? [(major << 5) | 24, n] : n < 0x10000 ? [(major << 5) | 25, n >> 8, n & 0xff] : [(major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
export function blockOf(data, next = null) {
  const pre = [next ? 0xa2 : 0xa1, ...DATA, ...head(2, data.length)];
  const post = next ? (() => { const c = [0, ...cidBin(next)]; return [...NEXT, 0xd8, 42, ...head(2, c.length), ...c]; })() : [];
  const out = new Uint8Array(pre.length + data.length + post.length);
  out.set(pre, 0); out.set(data, pre.length); out.set(post, pre.length + data.length);
  return out;
}
/** The payload of a block, when its bytes are exactly the canonical block the list says: its next link and its size. */
export function payloadOf(bytes, next, size) {
  const pre = [next ? 0xa2 : 0xa1, ...DATA, ...head(2, size)];
  // The empty block's bytes after its one-byte length are exactly what follows any payload: the next link, or nothing.
  const post = blockOf(new Uint8Array(0), next).subarray(1 + DATA.length + 1);
  if (bytes.length !== pre.length + size + post.length) return null;
  for (let i = 0; i < pre.length; i++) if (bytes[i] !== pre[i]) return null;
  for (let i = 0; i < post.length; i++) if (bytes[pre.length + size + i] !== post[i]) return null;
  return bytes.subarray(pre.length, pre.length + size);
}

// ---------------------------------------------------------------- CAR v1
const varint = (n) => { const o = []; while (n >= 0x80) { o.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } o.push(n); return o; };
export function carHeader(roots) { const h = encode({ roots: roots.map((c) => new Link(c)), version: 1 }); return Uint8Array.from([...varint(h.length), ...h]); }
export function carSection(cid, block) { const c = cidBin(cid); return [Uint8Array.from(varint(c.length + block.length)), Uint8Array.from(c), block]; }
/** [cid, block] pairs of a CAR, as the sender names them; the reader checks every one. */
export function* carBlocks(bytes) {
  let at = 0; const rv = () => { let n = 0, m = 1; for (;;) { if (at >= bytes.length) refuse("car.short", "the CAR ends early"); const b = bytes[at++]; n += (b & 0x7f) * m; if (b < 0x80) return n; m *= 128; } };
  const headLen = rv(); at += headLen;
  while (at < bytes.length) { const len = rv(), end = at + len; if (end > bytes.length || len < 36) refuse("car.short", "a CAR section ends early"); yield [cidText(bytes.subarray(at, at + 36)), bytes.subarray(at + 36, end)]; at = end; }
}

// ---------------------------------------------------------------- providers: none is trusted
// "blocks": a trustless-gateway-shaped holder: GET /ipfs/{cid}?format=raw, and POST /_car with a JSON list of CIDs (the
// hub's batch form, so a run of blocks is one request). "range": any HTTPS host with the file's plain bytes; one range
// read is cut into blocks, each rebuilt with the next link the list names, so it is checked like any other block.
export function blocksProvider(name, base, fetchImpl = fetch) {
  return {
    name, kind: "blocks",
    async one(cid) {
      const r = await fetchImpl(`${base}/ipfs/${cid}?format=raw`, { headers: { accept: "application/vnd.ipld.raw" } });
      if (r.status === 404) return null;
      if (!r.ok) refuse("provider.status", `${name} answered ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async many(file, entries) {
      const r = await fetchImpl(`${base}/_car`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(entries.map((e) => e.cid)) });
      if (!r.ok) refuse("provider.status", `${name} answered ${r.status}`);
      const got = new Map(); for (const [cid, b] of carBlocks(new Uint8Array(await r.arrayBuffer()))) got.set(cid, b);
      return entries.map((e) => got.get(e.cid) ?? null);
    },
  };
}
export function rangeProvider(name, urlOf, fetchImpl = fetch) {
  return {
    name, kind: "range",
    async many(file, entries) {
      const a = entries[0].offset, last = entries[entries.length - 1], b = last.offset + last.size;
      const r = await fetchImpl(urlOf(file), { headers: { range: `bytes=${a}-${b - 1}` }, redirect: "follow" });
      if (r.status !== 206 && !(r.status === 200 && a === 0 && b === file.size)) refuse("provider.status", `${name} answered ${r.status}`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length !== b - a) refuse("provider.short", `${name} sent ${bytes.length} of ${b - a} bytes`);
      return entries.map((e) => blockOf(bytes.subarray(e.offset - a, e.offset - a + e.size), e.next));
    },
  };
}

// ---------------------------------------------------------------- the kernel's containers words (HK-79 to HK-83)
// Each is its word's rule table, app/tools/specs/<word>.json, transcribed: the first rule that matches answers, else the
// table's otherwise. The kernel's HolospaceHub<Word> module is that table rendered and proved; tests/containers/kernel.mjs
// holds each function here to its table on every request. Inputs and answers are the table's own labels.
export function blockDecision({ cid, shape, link, size, sources }) {
  const again = sources === "left" ? "retry" : "refuse";
  if (cid === "differ" || shape === "other" || link === "differ" || size === "differ") return again;
  return "deliver";
}
export function fileDecision({ read, blocks, kappa }) {
  if (blocks === "missing") return "hold";
  if (read === "part") return "release";
  if (kappa === "match") return "release";
  if (kappa === "differ") return "refuse";
  return "hold";
}
export function descriptorDecision({ kind, files, repo, commit }) {
  return kind === "other" || files === "malformed" || repo === "other" || commit === "other" ? "refuse" : "accept";
}
export function rangeDecision({ header, start, order }) {
  if (header === "none" || header === "other") return "whole";
  if (start === "past" || order === "reversed") return "unsatisfiable";
  return "part";
}
export function sourceDecision({ cache, dht = "none", holder, host }) {
  if (cache === "holds") return "cache";
  if (dht === "ready") return "dht";
  if (holder === "ready") return "holder";
  if (host === "ready") return "host";
  return "none";
}

// Each word's operation in the hub kernel's dispatch, and its fields in the order its request spells them (HK-88).
export const WORDS = {
  block: { op: 10, fields: [["cid", ["match", "differ"]], ["shape", ["canonical", "other"]], ["link", ["match", "differ"]], ["size", ["match", "differ"]], ["sources", ["left", "none"]]] },
  file: { op: 11, fields: [["read", ["whole", "part"]], ["blocks", ["all", "missing"]], ["kappa", ["match", "differ", "unknown"]]] },
  descriptor: { op: 12, fields: [["kind", ["revision", "other"]], ["files", ["wellformed", "malformed"]], ["repo", ["pinned", "other"]], ["commit", ["pinned", "other"]]] },
  range: { op: 13, fields: [["header", ["none", "bytes", "other"]], ["start", ["inside", "past"]], ["order", ["forward", "reversed"]]] },
  source: { op: 14, fields: [["cache", ["holds", "none"]], ["dht", ["ready", "none"]], ["holder", ["ready", "none"]], ["host", ["ready", "none"]]] },
};
const inputsOf = (fields) => fields.reduce((all, [name, values]) => all.flatMap((o) => values.map((v) => ({ ...o, [name]: v }))), [{}]);
const keyOf = (fields, o) => fields.map(([name]) => o[name]).join(" ");

/** The words as this file transcribes them. */
export const tableWords = { block: blockDecision, file: fileDecision, descriptor: descriptorDecision, range: rangeDecision, source: sourceDecision };

/**
 * The words as the hub kernel answers them: every request each word can be asked, asked once of `dispatch` (the
 * kernel holo's), so each decision after is a lookup of the kernel's own answer. A request the kernel calls invalid
 * is refused here, never guessed.
 */
export async function kernelWords(dispatch) {
  const words = {};
  for (const [name, { op, fields }] of Object.entries(WORDS)) {
    const table = new Map();
    for (const o of inputsOf(fields)) {
      const key = keyOf(fields, o);
      const answer = new TextDecoder().decode(await dispatch(Uint8Array.from([op, ...new TextEncoder().encode(key)])));
      if (answer === "invalid") refuse("kernel.word", `the kernel calls ${name} ${key} invalid`);
      table.set(key, answer);
    }
    words[name] = (o) => table.get(keyOf(fields, o)) ?? refuse("kernel.word", `${name} was asked ${keyOf(fields, o)}`);
  }
  return words;
}

/** The facts hubBlock judges a block by, against the block-list entry it was asked for, and its payload when they hold. */
export function blockFacts(bytes, e) {
  const cid = cidOfBlock(bytes) === e.cid ? "match" : "differ";
  const fast = payloadOf(bytes, e.next, e.size);
  if (fast) return { cid, shape: "canonical", link: "match", size: "match", payload: fast };
  let v = null;
  try { v = decode(bytes); } catch { v = null; }
  const keys = v && typeof v === "object" ? Object.keys(v) : [];
  const canonical = v !== null && v.data instanceof Uint8Array && keys.every((k) => k === "data" || k === "next")
    && (v.next === undefined || v.next instanceof Link) && equalBytes(encode(v), bytes);
  if (!canonical) return { cid, shape: "other", link: "differ", size: "differ", payload: null };
  return { cid, shape: "canonical", link: (v.next?.cid ?? null) === e.next ? "match" : "differ", size: v.data.length === e.size ? "match" : "differ", payload: v.data };
}
const equalBytes = (x, y) => x.length === y.length && x.every((b, i) => b === y[i]);

// ---------------------------------------------------------------- the reader
// `words` is what decides: kernelWords(kernel.dispatch) where the hub kernel is loaded, so every decision is the proved
// kernel's answer; tableWords, the same tables transcribed, where it is not.
export function openReader({ providers, cache, runBlocks = 128, parallel = 6, rounds = 3, log = () => {}, words = tableWords }) {
  const stats = new Map(providers.map((p) => [p.name, { bytes: 0, ms: 0, refused: 0, failed: 0 }]));
  // Fewest refusals and failures first, then the fastest measured: a provider that sent a wrong block sinks.
  const rank = () => [...providers].sort((x, y) => { const a = stats.get(x.name), b = stats.get(y.name); return (a.refused + a.failed) - (b.refused + b.failed) || (b.bytes / (b.ms || 1)) - (a.bytes / (a.ms || 1)); });
  const lists = new Map();

  async function getBlock(cid) {
    const held = await cache.get(cid); if (held && cidOfBlock(held) === cid) return held;
    const peers = rank().filter((x) => x.kind === "dht"), holders = rank().filter((x) => x.kind === "blocks");
    for (const p of [...peers, ...holders]) {
      try {
        const b = await p.one(cid); if (!b) continue;
        if (cidOfBlock(b) === cid) { await cache.put(cid, b); return b; }
        stats.get(p.name).refused += 1; log(`refused ${cid} from ${p.name}`);
      } catch { stats.get(p.name).failed += 1; }
    }
    return null;
  }
  const mustGet = async (cid) => (await getBlock(cid)) ?? refuse("blocks.missing", `no provider holds ${cid}`);

  /** The descriptor a trusted CID names; every block of it is checked against its CID on the way. */
  // pin: { repo, commit } it must describe, or none. The kernel's hubDescriptor decides (HK-81).
  async function revision(cid, pin = null) {
    const rev = decode(await fromBlocks(cid, mustGet));
    const kind = rev?.kind === REVISION && typeof rev.repo === "string" && typeof rev.commit === "string" && Array.isArray(rev.files) ? "revision" : "other";
    const files = kind === "revision" && rev.files.every((f) => typeof f.path === "string" && f.kappa instanceof Link && f.blocks instanceof Link && Number.isSafeInteger(f.size)) ? "wellformed" : "malformed";
    const repo = !pin || rev?.repo === pin.repo ? "pinned" : "other", commit = !pin || rev?.commit === pin.commit ? "pinned" : "other";
    if (words.descriptor({ kind, files, repo, commit }) !== "accept") {
      refuse(kind === "other" || files === "malformed" ? "revision.shape" : "revision.pin", `${cid} is not the ${REVISION} pinned for ${pin ? `${pin.repo}@${pin.commit}` : "it"}`);
    }
    return rev;
  }
  /** A file's blocks in order, [{ cid, offset, size, next }], from its block list (SI's blocksOf checks shape, sizes and chain). */
  function listOf(file) {
    const key = file.blocks.cid;
    if (!lists.has(key)) {
      const p = blocksOf(key, mustGet).then((l) => (l.size === file.size ? l.blocks : refuse("list.size", `the block list of ${file.path} holds ${l.size} bytes, not ${file.size}`)));
      p.catch(() => lists.delete(key));
      lists.set(key, p);
    }
    return lists.get(key);
  }
  // The kernel's hubSource decides where to ask (HK-83, HK-88): the cache, then peers the DHT names, then block holders, then
  // plain hosts, each round; its hubBlock decides each block (HK-79).
  function sourcesOf() {
    const order = [];
    for (let r = 0; r < rounds; r++) {
      const ranked = rank(), of = { dht: ranked.filter((p) => p.kind === "dht"), holder: ranked.filter((p) => p.kind === "blocks"), host: ranked.filter((p) => p.kind === "range") };
      for (;;) {
        const d = words.source({ cache: "none", dht: of.dht.length ? "ready" : "none", holder: of.holder.length ? "ready" : "none", host: of.host.length ? "ready" : "none" });
        if (d === "none") break;
        order.push(of[d].shift());
      }
    }
    return order;
  }

  async function run(file, entries) {
    const have = new Array(entries.length).fill(null);
    for (let k = 0; k < entries.length; k++) {
      const b = await cache.get(entries[k].cid); if (!b) continue;
      const facts = blockFacts(b, entries[k]);
      if (words.source({ cache: "holds", dht: "none", holder: "none", host: "none" }) === "cache" && words.block({ ...facts, sources: "left" }) === "deliver") have[k] = facts.payload;
    }
    const order = sourcesOf();
    for (let o = 0; o < order.length; o++) {
      const p = order[o], sources = o + 1 < order.length ? "left" : "none";
      const missing = []; have.forEach((d, k) => { if (!d) missing.push(k); }); if (!missing.length) break;
      const span = entries.slice(missing[0], missing[missing.length - 1] + 1);
      const t0 = performance.now();
      try {
        const got = await p.many(file, span); const s = stats.get(p.name); s.ms += performance.now() - t0;
        for (let k = 0; k < span.length; k++) {
          const at = missing[0] + k; if (have[at] || !got[k]) continue;
          const facts = blockFacts(got[k], entries[at]), d = words.block({ ...facts, sources });
          if (d !== "deliver") {
            s.refused += 1; log(`refused block ${entries[at].cid} of ${file.path} from ${p.name}`);
            if (d === "refuse") refuse("blocks.unavailable", `block ${entries[at].cid} of ${file.path}: no provider sent the right bytes`);
            continue;
          }
          s.bytes += got[k].length; have[at] = facts.payload; await cache.put(entries[at].cid, got[k]);
        }
      } catch (e) { if (e.code === "blocks.unavailable") throw e; stats.get(p.name).failed += 1; log(`${p.name}: ${e.message}`); }
    }
    have.forEach((d, k) => { if (!d) refuse("blocks.unavailable", `block ${entries[k].cid} of ${file.path}: no provider sent the right bytes`); });
    return have;
  }

  /** Bytes [a, b) of a file in order. Only the blocks the range covers are fetched; a whole file's last piece is held until the file is its κ. */
  async function* bytes(file, a = 0, b = file.size) {
    // The kernel's hubFile decides what is released (HK-80).
    const released = (read, kappa) => words.file({ read, blocks: "all", kappa }) === "release";
    if (file.size === 0) { if (!released("whole", kappaOf(new Uint8Array(0)) === file.kappa.cid ? "match" : "differ")) refuse("file.kappa", `${file.path} is not its κ`); return; }
    const list = await listOf(file);
    const wanted = list.filter((e) => e.offset < b && e.offset + e.size > a);
    const runs = []; for (let i = 0; i < wanted.length; i += runBlocks) runs.push(wanted.slice(i, i + runBlocks));
    const whole = a === 0 && b === file.size, kept = whole ? [] : null;
    const pending = []; let next = 0;
    const start = (r) => { pending[r] = run(file, runs[r]); pending[r].catch(() => {}); };
    for (; next < Math.min(parallel, runs.length); next++) start(next);
    for (let r = 0; r < runs.length; r++) {
      const datas = await pending[r]; if (next < runs.length) start(next++);
      for (let k = 0; k < datas.length; k++) {
        const e = runs[r][k], piece = datas[k].subarray(Math.max(a, e.offset) - e.offset, Math.min(b, e.offset + e.size) - e.offset);
        if (kept) kept.push(piece);
        if (kept && r === runs.length - 1 && k === datas.length - 1) {
          const all = new Uint8Array(file.size); let at = 0; for (const h of kept) { all.set(h, at); at += h.length; }
          if (!released("whole", kappaOf(all) === file.kappa.cid ? "match" : "differ")) refuse("file.kappa", `${file.path} is not its κ`);
        } else if (!kept && !released("part", "unknown")) refuse("file.kappa", `${file.path}: a range is released only when its blocks are in`);
        yield piece;
      }
    }
  }
  return { revision, listOf, bytes, stats };
}

export const memoryCache = () => { const m = new Map(); return { get: async (c) => m.get(c) ?? null, put: async (c, b) => { m.set(c, b); } }; };

// ---------------------------------------------------------------- tensors by name (HK-78)
// A model's tensors across every safetensors file of a revision, each read as exactly the bytes the tensor index
// names, every block checked against its CID under the descriptor. `layerOrder` is the order an engine meets them:
// embeddings, then layers 0, 1, ... (by the number after "layers.", "h.", "blocks." or "layer."), then the rest.
const LAYER = /(?:^|\.)(?:layers|h|blocks|layer)\.(\d+)\./;
const EMBED = /embed|wte|wpe|tok_embeddings/;
export function layerRank(name) {
  const m = LAYER.exec(name);
  if (m) return 1 + Number(m[1]);
  return EMBED.test(name) ? 0 : Number.MAX_SAFE_INTEGER;
}

/**
 * openTensors(reader, revision) for a revision openReader has opened. Answers:
 *   names: every tensor name, in layer order; info(name): { dtype, shape, file, start, end };
 *   tensor(name): Promise<Uint8Array> of its bytes;
 *   inOrder(names = names, { ahead = 4 }): async iterator of [name, bytes] in the given order, fetching up to `ahead`
 *   tensors beyond the one being used.
 * A name the index does not hold is refused as "tensor.unknown".
 */
export function openTensors(reader, revision) {
  const at = new Map();
  for (const file of revision.files) {
    for (const [name, [dtype, shape, start, end]] of Object.entries(file.tensors ?? {})) {
      if (at.has(name)) refuse("tensor.twice", `${name} is in ${at.get(name).file.path} and ${file.path}`);
      if (!(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && end <= file.size)) refuse("revision.shape", `${name} lies outside ${file.path}`);
      at.set(name, { dtype, shape, file, start, end });
    }
  }
  const names = [...at.keys()].sort((a, b) => layerRank(a) - layerRank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const info = (name) => at.get(name) ?? refuse("tensor.unknown", `the revision holds no tensor ${name}`);
  async function tensor(name) {
    const t = info(name), out = new Uint8Array(t.end - t.start); let o = 0;
    for await (const piece of reader.bytes(t.file, t.start, t.end)) { out.set(piece, o); o += piece.length; }
    return out;
  }
  async function* inOrder(order = names, { ahead = 4 } = {}) {
    order.forEach(info);
    // While tensor i is in use, exactly tensors i + 1 to i + ahead are in flight.
    const pending = [], lead = Math.max(0, ahead);
    const start = (i) => { const p = tensor(order[i]); p.catch(() => {}); pending[i] = p; };
    let next = 0;
    for (; next < Math.min(order.length, lead); next++) start(next);
    for (let i = 0; i < order.length; i++) {
      if (!pending[i]) start(next++);
      const bytes = await pending[i]; pending[i] = null;
      if (next < order.length) start(next++);
      yield [order[i], bytes];
    }
  }
  return { names, info, tensor, inOrder };
}
