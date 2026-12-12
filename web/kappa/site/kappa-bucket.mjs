// κ buckets: a mutable namespace of keys over immutable κ objects, like an S3 bucket or a Hugging Face bucket, with no
// limit on the number of keys.
// A bucket version is { kind: "hologram.bucket/3", root, count, size, parent? }, and like every node here it is stored
// as one { data } block whose payload is its canonical DAG-CBOR (kappa-blocks.mjs wrap), the UOR Containers way. `root` links a
// tree of key ranges whose leaves hold the entries in key order: key -> { list, size, sha256, type? }, where `list`
// is the object's block list (kappa-tree.mjs) and sha256 the hex SHA-256 of its bytes, for S3 checksums and OCI
// digests. Every link is a DAG-CBOR link, so pinning a version on IPFS pins every node and object it names.
// A node is { level, items }: at level 0, items are [key, entry]; above, [first key of child, { node, count, size }].
// A node ends after an item whose BLAKE3 of (level, key) falls in 1/64 of the range, or before it would pass about
// 200 KB. Boundaries depend only on the items, never on the order of edits, so the same entries always give the same
// tree and version CID, and an edit rewrites only the nodes on the paths to its keys (plus, rarely, a few neighbours
// until the boundaries meet again). A lookup reads one path, depth about log64 of the key count; a listing reads only
// the leaves it lists, fetching ahead in parallel, and jumps over each common prefix it reports.
// Every node read is checked: by CID, by shape and key order, and against the first key, count and size its parent
// gives for it. Keys sort by their UTF-8 bytes, as S3 lists them. Every change makes a new version naming its parent;
// the current one is what a channel (kappa-channel.mjs) promotes, signed k of n. Copy and move name the same object.
import { wrap, unwrap, cidOfBlock, Link } from "./kappa-blocks.mjs";
import { toTree, fromTree } from "./kappa-tree.mjs";
import { sha256HexSync, blake3 } from "./hash.mjs";

export const BUCKET_KIND = "hologram.bucket/3";
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const enc = new TextEncoder();
const checkKey = (key) => { if (typeof key !== "string" || !key.length || (key.length > 341 && enc.encode(key).length > 1024) || key.includes("\0")) refuse("bucket.key", "a key is 1 to 1024 bytes of text"); return key; };
const HEX64 = /^[0-9a-f]{64}$/, AVERAGE = 64, MOST = 200000, GONE = null;

/** Compares keys by their UTF-8 bytes (the order S3 lists in), without encoding them. */
export function compareKeys(a, b) {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    let x = a.charCodeAt(i), y = b.charCodeAt(i);
    if (x === y) continue;
    // UTF-16 puts surrogates (astral code points) below U+E000..U+FFFF; UTF-8 puts them above.
    x = x >= 0xd800 && x <= 0xdfff ? x + 0x2000 : x >= 0xe000 ? x - 0x800 : x;
    y = y >= 0xd800 && y <= 0xdfff ? y + 0x2000 : y >= 0xe000 ? y - 0x800 : y;
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}
const byKey = (a, b) => compareKeys(a[0], b[0]);
const ends = (level, key) => { const k = enc.encode(key), b = new Uint8Array(k.length + 1); b[0] = level; b.set(k, 1); const h = blake3(b); return ((h[0] | (h[1] << 8)) % AVERAGE) === 0; };
const weight = (level, [key, v]) => enc.encode(key).length + (level ? 70 : 150 + (v.type ? enc.encode(v.type).length : 0));
const entryOut = (e) => ({ list: new Link(e.list), size: e.size, sha256: e.sha256, ...(e.type ? { type: e.type } : {}) });
const checkEntry = (key, e) => { if (!e || typeof e.list !== "string" || !Number.isSafeInteger(e.size) || e.size < 0 || !HEX64.test(e.sha256 ?? "") || (e.type !== undefined && (typeof e.type !== "string" || e.type.length > 255))) refuse("bucket.shape", `entry ${key} is { list, size, sha256, type? }, type at most 255 characters`); return e; };
const totals = (level, items) => items.reduce((t, [, v]) => ({ count: t.count + (level ? v.count : 1), size: t.size + v.size }), { count: 0, size: 0 });
const nodeBytes = (level, items) => wrap({ level, items: items.map(([k, v]) => [k, level ? { node: new Link(v.node), count: v.count, size: v.size } : entryOut(v)]) });

/** One level's items cut into nodes by the boundary rule; made(cid, bytes, item for the level above) for each node. */
function chunker(level, made) {
  let items = [], w = 0;
  const close = () => { if (!items.length) return; const bytes = nodeBytes(level, items), cid = cidOfBlock(bytes); made(cid, bytes, [items[0][0], { node: cid, ...totals(level, items) }]); items = []; w = 0; };
  return {
    push(item) { const x = weight(level, item); if (items.length && w + x > MOST) close(); items.push(item); w += x; if (ends(level, item[0])) close(); },
    close, get open() { return items.length > 0; },
  };
}
function versionBlock(root, t, parent) {
  const bytes = wrap({ kind: BUCKET_KIND, root: new Link(root), count: t.count, size: t.size, ...(parent ? { parent: new Link(parent) } : {}) });
  return [cidOfBlock(bytes), bytes];
}
// Builds a tree bottom up from one level's whole item list; gives the root (the only node of the lowest level that has
// one node; an empty leaf when there are no items).
function buildUp(level, items, emit) {
  for (;;) {
    if (!items.length) { const bytes = nodeBytes(0, []), cid = cidOfBlock(bytes); emit(cid, bytes); return { cid, level: 0, items: [], ...totals(0, []) }; }
    const up = [], ch = chunker(level, (cid, bytes, item) => { emit(cid, bytes); up.push(item); });
    for (const item of items) ch.push(item);
    ch.close();
    if (up.length === 1) return { cid: up[0][1].node, level, items, count: up[0][1].count, size: up[0][1].size };
    items = up; level += 1;
  }
}

/** A builder fed entries in strictly increasing key order: memory is one node per level. put(key, entry); finish() -> version CID. */
export function bucketBuilder(emit, parent = null) {
  const levels = [], made = [], last = [];
  const at = (L) => levels[L] ?? (made[L] = 0, levels[L] = chunker(L, (cid, bytes, item) => { emit(cid, bytes); made[L] += 1; last[L] = item[1]; at(L + 1).push(item); }));
  at(0); let prev = null;
  return {
    put(key, e) {
      checkKey(key); checkEntry(key, e);
      if (prev !== null && compareKeys(prev, key) >= 0) refuse("bucket.order", "entries come in strictly increasing key order");
      at(0).push([key, e]); prev = key;
    },
    finish() {
      let root = null;
      for (let L = 0; root === null; L += 1) {
        at(L).close();
        if (made[L] === 0) { const bytes = nodeBytes(0, []), cid = cidOfBlock(bytes); emit(cid, bytes); root = { node: cid, count: 0, size: 0 }; }
        else if (made[L] === 1) root = last[L];
      }
      const [cid, bytes] = versionBlock(root.node, root, parent); emit(cid, bytes); return cid;
    },
  };
}
/** buildBucket(sorted entries, any iterable or async iterable of [key, entry], emit, parent) -> { version }. */
export async function buildBucket(sorted, emit, parent = null) {
  const b = bucketBuilder(emit, parent);
  for await (const [key, e] of sorted) b.put(key, e);
  return { version: b.finish() };
}

/** An object ready to be named in a bucket: { entry, blocks } (blocks: Map CID -> bytes to store or serve). */
export function putObject(bytes, { type } = {}) {
  const t = toTree(bytes);
  return { entry: { list: t.root, size: bytes.length, sha256: sha256HexSync(bytes), ...(type ? { type: String(type) } : {}) }, blocks: t.blocks };
}

/** A bucket version from entries (Map key -> entry) and its parent version's CID: { version, blocks }. */
export function writeBucket(entries, parent = null) {
  const blocks = new Map(), b = bucketBuilder((cid, bytes) => blocks.set(cid, bytes), parent);
  for (const [key, e] of [...entries].sort(byKey)) b.put(key, e);
  return { version: b.finish(), blocks };
}

// Reads nodes through get(cid, kind), each checked once and kept; `local` holds blocks made by an edit in progress.
function reader(get, { ahead = 16 } = {}) {
  const cache = new Map(), local = new Map();
  const parse = (cid, bytes) => {
    const n = unwrap(bytes);
    if (!n || Object.keys(n).sort().join() !== "items,level" || !Number.isSafeInteger(n.level) || n.level < 0 || n.level > 40 || !Array.isArray(n.items)) refuse("bucket.shape", `node ${cid} is { level, items }`);
    const items = n.items.map((it, i) => {
      if (!Array.isArray(it) || it.length !== 2) refuse("bucket.shape", `node ${cid}: an item is [key, value]`);
      const [k, v] = it; checkKey(k);
      if (i && compareKeys(n.items[i - 1][0], k) >= 0) refuse("bucket.order", `node ${cid}: keys are not in increasing order`);
      if (n.level) {
        if (!v || Object.keys(v).sort().join() !== "count,node,size" || !(v.node instanceof Link) || !Number.isSafeInteger(v.count) || v.count < 1 || !Number.isSafeInteger(v.size) || v.size < 0) refuse("bucket.shape", `node ${cid}: a child is { node, count, size }`);
        return [k, { node: v.node.cid, count: v.count, size: v.size }];
      }
      if (!v || !(v.list instanceof Link) || Object.keys(v).some((x) => !["list", "size", "sha256", "type"].includes(x))) refuse("bucket.shape", `entry ${k} is { list, size, sha256, type? }`);
      return [k, checkEntry(k, { list: v.list.cid, size: v.size, sha256: v.sha256, ...(v.type !== undefined ? { type: v.type } : {}) })];
    });
    if (n.level && !items.length) refuse("bucket.shape", `node ${cid} has no children`);
    return { cid, level: n.level, items, ...totals(n.level, items) };
  };
  const load = (cid) => {
    let p = cache.get(cid);
    if (!p) {
      p = (async () => { const bytes = local.get(cid) ?? await get(cid, "node"); if (!bytes || cidOfBlock(bytes) !== cid) refuse("bucket.kappa", `node ${cid} is missing or not its κ`); return parse(cid, bytes); })();
      cache.set(cid, p); p.catch(() => cache.delete(cid));
    }
    return p;
  };
  const child = async (node, i) => {
    const [first, c] = node.items[i], n = await load(c.node);
    if (n.level !== node.level - 1 || !n.items.length || n.items[0][0] !== first || n.count !== c.count || n.size !== c.size) refuse("bucket.shape", `node ${c.node} does not match what its parent ${node.cid} says of it`);
    return n;
  };
  const prefetch = (node, from) => { for (let j = from; j < Math.min(node.items.length, from + ahead); j += 1) child(node, j).catch(() => {}); };
  return { load, child, prefetch, local };
}
// Last index whose key is <= key (0 when none).
const lastAtMost = (items, key) => { let lo = 0, hi = items.length - 1, at = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (compareKeys(items[m][0], key) <= 0) { at = m; lo = m + 1; } else hi = m - 1; } return at; };
const firstAtLeast = (items, key) => { let lo = 0, hi = items.length; while (lo < hi) { const m = (lo + hi) >> 1; if (compareKeys(items[m][0], key) < 0) lo = m + 1; else hi = m; } return lo; };
// A cursor over one level's nodes: seek to the node that would hold `key`, then step to the next node.
async function seek(rd, root, level, key) {
  const path = []; let node = root;
  // No read-ahead here: a seek (a lookup, an edit, a jump past a prefix) uses one path. advance() reads ahead.
  while (node.level > level) { const i = lastAtMost(node.items, key); path.push({ node, i }); node = await rd.child(node, i); }
  return { path, node };
}
async function advance(rd, cur, level) {
  const { path } = cur;
  while (path.length) {
    const top = path[path.length - 1];
    if (top.i + 1 < top.node.items.length) {
      top.i += 1; rd.prefetch(top.node, top.i + 1);
      let node = await rd.child(top.node, top.i);
      while (node.level > level) { path.push({ node, i: 0 }); rd.prefetch(node, 1); node = await rd.child(node, 0); }
      return (cur.node = node);
    }
    path.pop();
  }
  return (cur.node = null);
}
// The smallest key above every key that starts with p, or null when there is no simple one.
const above = (p) => { const c = p.charCodeAt(p.length - 1); return c < 0xd7ff ? p.slice(0, -1) + String.fromCharCode(c + 1) : null; };

/**
 * Opens a version for reading: { version, root, count, size, parent, lookup(key), list(options), entries(), get }.
 * Nothing is read until asked, and only the nodes needed.
 */
export async function openBucket(version, get, options = {}) {
  const bytes = await get(version, "node");
  if (!bytes || cidOfBlock(bytes) !== version) refuse("bucket.kappa", `version ${version} is missing or not its κ`);
  const v = unwrap(bytes), keys = Object.keys(v ?? {}).sort().join();
  if (v?.kind !== BUCKET_KIND || (keys !== "count,kind,root,size" && keys !== "count,kind,parent,root,size") || !(v.root instanceof Link) || !Number.isSafeInteger(v.count) || !Number.isSafeInteger(v.size)) refuse("bucket.shape", `a bucket version is { kind: "${BUCKET_KIND}", root, count, size, parent? }`);
  const rd = reader(get, options), root = await rd.load(v.root.cid);
  if (root.count !== v.count || root.size !== v.size) refuse("bucket.shape", "count or size does not match the tree");
  async function lookup(key) {
    const { node } = await seek(rd, root, 0, key), i = firstAtLeast(node.items, key);
    return i < node.items.length && node.items[i][0] === key ? node.items[i][1] : null;
  }
  /** Keys under `prefix`, after `after`, at most `max`, with `delimiter` grouping, as S3 ListObjectsV2 lists them. */
  async function list({ prefix = "", delimiter = "", after = "", max = 1000 } = {}) {
    const contents = [], prefixes = []; let last = null, truncated = false;
    // A continuation that ended on a common prefix resumes after every key under it.
    const afterGroup = Boolean(delimiter && after && after.startsWith(prefix) && after.endsWith(delimiter));
    const skip = (k) => compareKeys(k, after) <= 0 || (afterGroup && k.startsWith(after));
    let from = compareKeys(after, prefix) > 0 ? (afterGroup ? above(after) ?? after : after) : prefix;
    let cur = await seek(rd, root, 0, from), i = firstAtLeast(cur.node.items, from);
    scan: while (cur.node) {
      for (; i < cur.node.items.length; i += 1) {
        const [k, e] = cur.node.items[i];
        if (!k.startsWith(prefix)) { if (compareKeys(k, prefix) > 0) break scan; continue; }
        if (skip(k)) continue;
        if (contents.length + prefixes.length >= max) { truncated = true; break scan; }
        const cut = delimiter ? k.indexOf(delimiter, prefix.length) : -1;
        if (cut < 0) { contents.push({ key: k, ...e }); last = k; continue; }
        const group = k.slice(0, cut + delimiter.length); prefixes.push(group); last = group;
        const next = above(group);
        if (next) { cur = await seek(rd, root, 0, next); i = firstAtLeast(cur.node.items, next) - 1; continue; }
        while (i + 1 < cur.node.items.length && cur.node.items[i + 1][0].startsWith(group)) i += 1;
      }
      await advance(rd, cur, 0); i = 0;
    }
    return { contents, prefixes, truncated, next: truncated ? last : null };
  }
  /** Every entry in key order, as [key, entry]. */
  async function* entries() {
    const cur = await seek(rd, root, 0, "");
    while (cur.node) { yield* cur.node.items; await advance(rd, cur, 0); }
  }
  return { version, root: root.cid, count: v.count, size: v.size, parent: v.parent?.cid ?? null, lookup, list, entries, reader: rd, rootNode: root };
}

/** A bucket version read whole and checked: { entries: Map key -> entry, count, size, parent }. For small buckets. */
export async function readBucket(version, get, options = {}) {
  const b = await openBucket(version, get, options), entries = new Map();
  for await (const [k, e] of b.entries()) entries.set(k, e);
  return { entries, count: b.count, size: b.size, parent: b.parent };
}

// One level of an edit: the nodes holding `ops` (sorted [key, value or GONE]) are rewritten, running on until the new
// boundaries meet the old; gives the ops for the level above (old nodes gone, new nodes in).
async function editLevel(rd, root, level, ops, emit) {
  const up = new Map(); let oi = 0;
  const putOp = (ch) => { if (ops[oi][1] !== GONE) ch.push(ops[oi]); oi += 1; };
  while (oi < ops.length) {
    const cur = await seek(rd, root, level, ops[oi][0]), made = [];
    const ch = chunker(level, (cid, bytes, item) => { emit(cid, bytes); rd.local.set(cid, bytes); made.push(item); });
    for (let node = cur.node; ;) {
      up.set(node.items[0][0], GONE);
      for (const item of node.items) {
        while (oi < ops.length && compareKeys(ops[oi][0], item[0]) < 0) putOp(ch);
        if (oi < ops.length && ops[oi][0] === item[0]) putOp(ch); else ch.push(item);
      }
      const next = await advance(rd, cur, level);
      if (!next) { while (oi < ops.length) putOp(ch); ch.close(); break; }
      if (!ch.open && (oi >= ops.length || compareKeys(ops[oi][0], next.items[0][0]) >= 0)) break;
      node = next;
    }
    for (const item of made) up.set(item[0], item[1]);
  }
  return [...up].sort(byKey);
}
const merge = (items, ops) => {
  const out = []; let i = 0, j = 0;
  while (i < items.length || j < ops.length) {
    const c = i >= items.length ? 1 : j >= ops.length ? -1 : compareKeys(items[i][0], ops[j][0]);
    if (c < 0) out.push(items[i++]);
    else { if (ops[j][1] !== GONE) out.push(ops[j]); if (c === 0) i += 1; j += 1; }
  }
  return out;
};

/**
 * A new version after a batch of edits, applied in order, all or none: { put: key, entry }, { delete: key },
 * { copy: from, to }, { move: from, to }. Reads and writes only the nodes on the paths to the keys edited.
 * Gives { version, blocks } (blocks: the new nodes and version only).
 */
export async function editBucket(version, ops, get, options = {}) {
  const b = await openBucket(version, get, options), rd = b.reader, changes = new Map();
  const now = async (k) => (changes.has(k) ? changes.get(k) : await b.lookup(k));
  for (const op of ops) {
    if (op.put !== undefined) changes.set(checkKey(op.put), checkEntry(op.put, op.entry));
    else if (op.delete !== undefined) { if (!(await now(op.delete))) refuse("bucket.missing", `no key ${op.delete}`); changes.set(op.delete, GONE); }
    else if (op.copy !== undefined || op.move !== undefined) {
      const from = op.copy ?? op.move, e = await now(from);
      if (!e) refuse("bucket.missing", `no key ${from}`);
      changes.set(checkKey(op.to), e); if (op.move !== undefined && op.to !== from) changes.set(from, GONE);
    } else refuse("bucket.edit", "an edit is put, delete, copy or move");
  }
  const blocks = new Map(), emit = (cid, bytes) => blocks.set(cid, bytes);
  let level = 0, levelOps = [...changes].sort(byKey), root = b.rootNode;
  while (level < root.level && levelOps.length) { levelOps = await editLevel(rd, root, level, levelOps, emit); level += 1; }
  let top = levelOps.length ? buildUp(level, merge(root.items, levelOps), (cid, bytes) => { emit(cid, bytes); rd.local.set(cid, bytes); }) : root;
  // A root with one child is not a root: the tree is as high as its lowest level with a single node.
  while (top.level > 0 && top.items.length === 1) top = await rd.load(top.items[0][1].node);
  // Keep only new nodes the new root reaches (a collapse leaves the nodes above it unreached).
  const kept = new Map(), walk = (c) => { const x = blocks.get(c); if (!x || kept.has(c)) return; kept.set(c, x); const n = unwrap(x); if (n.level) for (const [, v] of n.items) walk(v.node.cid); };
  walk(top.cid);
  const [cid, bytes] = versionBlock(top.cid, top, version); kept.set(cid, bytes);
  return { version: cid, blocks: kept };
}

/**
 * Entries after a batch of edits, applied in order, all or none: { put: key, entry }, { delete: key },
 * { copy: from, to }, { move: from, to }. Copy and move name the same object; no bytes move.
 */
export function edit(entries, ops) {
  const next = new Map(entries);
  for (const op of ops) {
    if (op.put !== undefined) { if (!op.entry?.list) refuse("bucket.edit", "put needs an entry"); next.set(checkKey(op.put), op.entry); }
    else if (op.delete !== undefined) { if (!next.delete(op.delete)) refuse("bucket.missing", `no key ${op.delete}`); }
    else if (op.copy !== undefined || op.move !== undefined) {
      const from = op.copy ?? op.move, e = next.get(from);
      if (!e) refuse("bucket.missing", `no key ${from}`);
      next.set(checkKey(op.to), e); if (op.move !== undefined && op.to !== from) next.delete(from);
    } else refuse("bucket.edit", "an edit is put, delete, copy or move");
  }
  return next;
}

/**
 * What a sync from `local` (Map key -> { size, sha256 }) to a bucket would do, as Hugging Face's sync plan does:
 * { upload: keys new or changed, delete: keys only in the bucket (when deleting), skip: keys already the same }.
 * Same means same SHA-256 and size; nothing is read twice.
 */
export function planSync(local, entries, { prefix = "", deleting = false } = {}) {
  const upload = [], skip = [], del = [];
  for (const [k, f] of local) { const key = prefix + k, e = entries.get(key); (e && e.sha256 === f.sha256 && e.size === f.size ? skip : upload).push(key); }
  if (deleting) for (const key of entries.keys()) if (key.startsWith(prefix) && !local.has(key.slice(prefix.length))) del.push(key);
  return { upload, delete: del, skip };
}

/** Keys under `prefix`, after `after`, at most `max`, with `delimiter` grouping, as S3 ListObjectsV2 lists them. */
export function list(entries, { prefix = "", delimiter = "", after = "", max = 1000 } = {}) {
  const keys = [...entries.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
  const contents = [], prefixes = new Set(); let last = null, truncated = false;
  for (const k of keys) {
    const rest = k.slice(prefix.length), cut = delimiter ? rest.indexOf(delimiter) : -1;
    if (contents.length + prefixes.size >= max) { truncated = true; break; }
    if (cut >= 0) { const p = prefix + rest.slice(0, cut + delimiter.length); if (!prefixes.has(p)) prefixes.add(p); }
    else contents.push({ key: k, ...entries.get(k) });
    last = k;
  }
  return { contents, prefixes: [...prefixes], truncated, next: truncated ? last : null };
}

/** Bytes start to end of a bucket entry, through get(cid, kind), every block checked. */
export const readObject = (entry, get, options = {}) => fromTree(entry.list, get, options);
