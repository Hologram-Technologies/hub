// κ block lists: an index over an object's chain of blocks (kappa-blocks.mjs), so the chain can be read in parallel.
// The object is still the chain: { data, next? } blocks of at most 262144 payload bytes, cut from the end, named by
// its first block's CID. A block list names every block of the chain in order, in index nodes, each one { data } block
// (kappa-blocks.mjs wrap) whose payload is canonical DAG-CBOR
//   { size, chain, blocks: [Link] }  at most 4096 blocks each, or
//   { size, chain, nodes: [Link] }   at most 4096 index nodes each,
// named by the top node's CID. A reader also accepts an index node that is the bare map, not wrapped: the earlier
// form, still held. Once the index is read every block's CID is known, so all blocks are fetched at once,
// from many holders, and a byte range fetches only the blocks it covers. Every block is checked against its CID, its
// next link against the list, and its payload size against the object's size, so what is read through a list is
// exactly what reading the chain would give.
import { decode, encode, wrap, unwrap, cidOfBlock, Link, PAYLOAD, toBlocks } from "./kappa-blocks.mjs";
import { cidOf, labelOfCid } from "./kappa-cid.mjs";

export const FANOUT = 4096;
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** The chain of `bytes` and a block list over it: { root (the list), chain (the object), blocks: Map CID -> bytes, nodes: Set of index CIDs }. */
export function toTree(bytes, { fanout = FANOUT } = {}) {
  if (!(fanout >= 2 && fanout <= FANOUT)) refuse("tree.shape", `fanout is 2 to ${FANOUT}`);
  const { root: chain, blocks } = toBlocks(bytes);
  const order = []; for (let c = chain; c; c = decode(blocks.get(c)).next?.cid ?? null) order.push(c);
  const size = bytes.length, nodes = new Set();
  const sizeOf = (i, n) => { const first = size - PAYLOAD * (order.length - 1); let s = 0; for (let k = i; k < i + n; k += 1) s += k === 0 ? first : PAYLOAD; return s; };
  let level = [], key = "blocks";
  for (let i = 0; i < order.length; i += fanout) {
    const part = order.slice(i, i + fanout), node = wrap({ size: sizeOf(i, part.length), chain: new Link(chain), blocks: part.map((c) => new Link(c)) });
    const cid = cidOfBlock(node); blocks.set(cid, node); nodes.add(cid); level.push({ cid, size: sizeOf(i, part.length) });
  }
  while (level.length > 1) {
    const up = [];
    for (let i = 0; i < level.length; i += fanout) {
      const part = level.slice(i, i + fanout), s = part.reduce((n, p) => n + p.size, 0);
      const node = wrap({ size: s, chain: new Link(chain), nodes: part.map((p) => new Link(p.cid)) });
      const cid = cidOfBlock(node); blocks.set(cid, node); nodes.add(cid); up.push({ cid, size: s });
    }
    level = up;
  }
  return { root: level[0].cid, chain, blocks, nodes };
}

async function pool(items, parallel, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, items.length)) }, async () => { while (next < items.length) { const i = next++; await work(items[i], i); } }));
}

async function fetchChecked(cid, get, kind) {
  const bytes = await get(cid, kind);
  if (!bytes) refuse("tree.missing", `block ${cid} is not held`);
  if (cidOfBlock(bytes) !== cid) refuse("tree.kappa", `block ${cid}: its bytes are not this κ`);
  return bytes;
}

// An index node is read in either of the two forms that exist: wrapped in a { data } block (what toTree writes), or
// the bare DAG-CBOR map itself (what was written before the wrap, and what holders still keep). The node's CID is
// checked before this in both cases and every later check is the same, so the earlier form is no weaker to read.
// Nothing here writes the earlier form.
function nodeOf(bytes) {
  const outer = decode(bytes);
  if (outer && typeof outer === "object" && !(outer instanceof Uint8Array) && !Array.isArray(outer) && "chain" in outer && "size" in outer && !("data" in outer)) return outer;
  return unwrap(bytes);
}

/**
 * The chain's blocks in order, as { chain, size, blocks: [{ cid, offset, size }] }, read from the index nodes only (a
 * level at a time, all of a level at once). Refuses nodes of the wrong shape, nodes naming another chain, sizes that do
 * not add up, or a first block that is not the chain's.
 */
export async function blocksOf(root, get, { parallel = 64 } = {}) {
  let level = [{ cid: root, parent: -1 }], above = null, chain = null, size = null; const list = [];
  for (let depth = 0; level.length; depth += 1) {
    if (depth > 8) refuse("tree.shape", "too deep");
    const nodes = new Array(level.length);
    await pool(level, parallel, async (n, i) => {
      const node = nodeOf(await fetchChecked(n.cid, get, "node"));
      const keys = node && typeof node === "object" ? Object.keys(node).sort().join() : "";
      const parts = node?.blocks ?? node?.nodes;
      if ((keys !== "blocks,chain,size" && keys !== "chain,nodes,size") || !Number.isSafeInteger(node.size) || node.size < 0 || !(node.chain instanceof Link) || !Array.isArray(parts) || !parts.length || parts.length > FANOUT || parts.some((p) => !(p instanceof Link))) refuse("tree.shape", "an index node is { size, chain, blocks | nodes: [Link] }");
      nodes[i] = node;
    });
    chain ??= nodes[0].chain.cid; size ??= nodes[0].size;
    if (nodes.some((n) => n.chain.cid !== chain)) refuse("tree.shape", "an index node names another chain");
    if (depth > 0 && new Set(nodes.map((n) => (n.blocks ? "b" : "n"))).size !== 1) refuse("tree.shape", "index nodes of one level list the same kind");
    const sum = new Array(above ? above.length : 1).fill(0);
    level.forEach((n, i) => { if (n.parent >= 0) sum[n.parent] += nodes[i].size; });
    if (above) above.forEach((p, i) => { if (sum[i] !== p.node.size) refuse("tree.size", `node ${p.cid} says ${p.node.size} bytes; its parts add to ${sum[i]}`); });
    const next = [];
    nodes.forEach((node, i) => { level[i].node = node; if (node.nodes) for (const p of node.nodes) next.push({ cid: p.cid, parent: i }); else for (const p of node.blocks) list.push(p.cid); });
    above = level; level = next;
  }
  if (list[0] !== chain) refuse("tree.shape", "the first block listed is not the chain's");
  const n = list.length, first = size - PAYLOAD * (n - 1);
  if (first < (n === 1 ? 0 : 1) || first > PAYLOAD) refuse("tree.size", `${n} blocks cannot hold ${size} bytes`);
  // Each block's size within its index node is checked through the node sizes: a leaf node's size must equal its blocks'.
  let at = 0; const blocks = list.map((cid, i) => { const s = i === 0 ? first : PAYLOAD; const b = { cid, offset: at, size: s, next: list[i + 1] ?? null }; at += s; return b; });
  // Leaf nodes: their size must be the sum of the sizes their blocks have.
  let k = 0;
  for (const p of above) if (p.node.blocks) { let s = 0; for (let j = 0; j < p.node.blocks.length; j += 1) s += blocks[k++].size; if (s !== p.node.size) refuse("tree.size", `node ${p.cid} says ${p.node.size} bytes; its blocks hold ${s}`); }
  return { chain, size, blocks };
}

/**
 * Bytes `start` to `end` (default: all) of the object a block list names, `parallel` blocks at a time through
 * get(cid, kind) -> bytes | null (kind: "node" or "block"). Only the blocks the range covers are fetched; each is
 * checked against its CID, its next link against the list, and its payload size.
 */
export async function fromTree(root, get, { parallel = 64, start = 0, end = Infinity } = {}) {
  const { size, blocks } = await blocksOf(root, get, { parallel });
  end = Math.min(end, size); start = Math.max(0, Math.min(start, end));
  const out = new Uint8Array(end - start);
  const wanted = blocks.filter((b) => b.offset < end && b.offset + b.size > start);
  await pool(wanted, parallel, async (b) => {
    const block = decode(await fetchChecked(b.cid, get, "block"));
    const keys = Object.keys(block);
    if (!(block.data instanceof Uint8Array) || keys.some((x) => x !== "data" && x !== "next")) refuse("tree.shape", "a block is { data, next? }");
    if ((block.next?.cid ?? null) !== b.next) refuse("tree.shape", `block ${b.cid}: its next link is not the list's`);
    if (block.data.length !== b.size) refuse("tree.size", `block ${b.cid} has ${block.data.length} bytes, not ${b.size}`);
    const from = Math.max(start, b.offset), to = Math.min(end, b.offset + b.size);
    out.set(block.data.subarray(from - b.offset, to - b.offset), from - start);
  });
  return out;
}


/**
 * toTree without holding the object: the same chain, list nodes and root as toTree(bytes), for an object of `size`
 * bytes read through readRange(start, end) -> Uint8Array (async), end first, `window` blocks per read. Each block is
 * given to emit(cid, bytes, kind) as soon as it is made (kind "block" for chain blocks, last block first; "node" for
 * index nodes, after the chain). Memory: one window, plus 32 bytes per block for the index. Gives { root, chain, count }.
 */
export async function toTreeStreaming(size, readRange, emit, { fanout = FANOUT, window = 64 } = {}) {
  if (!(fanout >= 2 && fanout <= FANOUT)) refuse("tree.shape", `fanout is 2 to ${FANOUT}`);
  if (!Number.isSafeInteger(size) || size < 0) refuse("tree.size", "size is a whole number of bytes");
  const n = size === 0 ? 1 : Math.ceil(size / PAYLOAD), first = size - PAYLOAD * (n - 1);
  const offset = (i) => (i === 0 ? 0 : first + PAYLOAD * (i - 1)), length = (i) => (i === 0 ? first : PAYLOAD);
  const digests = new Uint8Array(32 * n), hexOf = (cid) => labelOfCid(cid).label.slice(7);
  let next = null;
  for (let hi = n - 1; hi >= 0; hi -= window) {
    const lo = Math.max(0, hi - window + 1), from = offset(lo), bytes = await readRange(from, offset(hi) + length(hi));
    if (bytes.length !== offset(hi) + length(hi) - from) refuse("tree.size", "readRange gave the wrong number of bytes");
    for (let i = hi; i >= lo; i -= 1) {
      const at = offset(i) - from, block = encode({ data: bytes.subarray(at, at + length(i)), ...(next ? { next: new Link(next) } : {}) });
      next = cidOfBlock(block);
      digests.set(hexOf(next).match(/../g).map((h) => parseInt(h, 16)), 32 * i);
      await emit(next, block, "block");
    }
  }
  const chain = next, cidAt = (i) => cidOf(`blake3:${[...digests.subarray(32 * i, 32 * i + 32)].map((b) => b.toString(16).padStart(2, "0")).join("")}`, "dag-cbor");
  const sizeOf = (i, k) => { let s = 0; for (let j = i; j < i + k; j += 1) s += length(j); return s; };
  let level = [];
  for (let i = 0; i < n; i += fanout) {
    const k = Math.min(fanout, n - i), node = wrap({ size: sizeOf(i, k), chain: new Link(chain), blocks: Array.from({ length: k }, (_, j) => new Link(cidAt(i + j))) });
    const cid = cidOfBlock(node); await emit(cid, node, "node"); level.push({ cid, size: sizeOf(i, k) });
  }
  while (level.length > 1) {
    const up = [];
    for (let i = 0; i < level.length; i += fanout) {
      const part = level.slice(i, i + fanout), s = part.reduce((m, p) => m + p.size, 0);
      const node = wrap({ size: s, chain: new Link(chain), nodes: part.map((p) => new Link(p.cid)) });
      const cid = cidOfBlock(node); await emit(cid, node, "node"); up.push({ cid, size: s });
    }
    level = up;
  }
  return { root: level[0].cid, chain, count: n };
}
