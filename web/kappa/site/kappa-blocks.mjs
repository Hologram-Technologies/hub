// kappa-blocks.mjs: objects as chains of κ-addressed blocks, in canonical DAG-CBOR, for Hologram's κ addressing.
// Written from the public IPLD DAG-CBOR and CID specifications and RFC 8949; Hologram follows the UOR Containers
// specification (afflom/containers) as its reference for block shape and size.
//
// A block is a DAG-CBOR map { data: bytes, next?: link }. An object of any length is cut into payloads of at most
// 262144 bytes counted from its end, so only the first block may be short; each block links to the next by CID, and the
// object is named by the CID of its first block. A reader checks every block against the κ it was reached by.
//
// A structured value (an index node, a bucket node, a signed record) is carried the specification's way: its canonical
// DAG-CBOR is the payload of one { data } block (wrap, unwrap), so a strict reader of the specification accepts every
// block made here. A chain is read in the specification's sequence layout only: full payloads but the first.
//
// Canonical DAG-CBOR here: maps with text keys only, sorted by the length of the key's encoding then bytewise; integers
// in their shortest form; no floats, no indefinite lengths, no tags but 42 (a CID link, its bytes prefixed by 0x00).
import { blake3, toHex } from "./hash.mjs";
import { cidOf, labelOfCid } from "./kappa-cid.mjs";

export const PAYLOAD = 262144;
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true });
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** A CID link, as a value. */
export class Link { constructor(cid) { labelOfCid(cid); this.cid = cid; } }

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
function cidBytes(cid) {
  const out = []; let bits = 0, value = 0;
  for (const c of cid.slice(1)) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; } }
  return out;
}
function cidText(bytes) {
  let out = "b", bits = 0, value = 0;
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function head(major, n, out) {
  if (n < 24) out.push((major << 5) | n);
  else if (n < 0x100) out.push((major << 5) | 24, n);
  else if (n < 0x10000) out.push((major << 5) | 25, n >> 8, n & 0xff);
  else if (n < 0x100000000) out.push((major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  else { const hi = Math.floor(n / 0x100000000), lo = n >>> 0; out.push((major << 5) | 27, (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff, (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff); }
}
function put(value, out) {
  if (value === null) return out.push(0xf6);
  if (value === true) return out.push(0xf5);
  if (value === false) return out.push(0xf4);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) refuse("cbor.number", "only whole numbers (no floats)");
    return value >= 0 ? head(0, value, out) : head(1, -1 - value, out);
  }
  if (typeof value === "string") { const b = enc.encode(value); head(3, b.length, out); out.push(b); return; }
  if (value instanceof Uint8Array) { head(2, value.length, out); out.push(value); return; }
  if (value instanceof Link) { const b = [0, ...cidBytes(value.cid)]; out.push(0xd8, 42); head(2, b.length, out); for (const x of b) out.push(x); return; }
  if (Array.isArray(value)) { head(4, value.length, out); for (const v of value) put(v, out); return; }
  if (typeof value === "object") {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).map((k) => ({ k, b: encode(k) }));
    keys.sort((a, b) => a.b.length - b.b.length || (() => { for (let i = 0; i < a.b.length; i += 1) if (a.b[i] !== b.b[i]) return a.b[i] - b.b[i]; return 0; })());
    head(5, keys.length, out);
    for (const { k, b } of keys) { out.push(b); put(value[k], out); }
    return;
  }
  refuse("cbor.type", `cannot encode ${typeof value}`);
}
const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  // Words are compared only when both views start on a 4-byte boundary: a Uint32Array cannot start anywhere else,
  // and a block cut from a larger buffer (a CAR file, a stream chunk) often does not.
  let i = 0;
  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const n = a.length >> 2, x = new Uint32Array(a.buffer, a.byteOffset, n), y = new Uint32Array(b.buffer, b.byteOffset, n);
    for (; i < n; i += 1) if (x[i] !== y[i]) return false;
    i = n << 2;
  }
  for (; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};
/** Canonical DAG-CBOR bytes of a value. */
// The writer is a list of single bytes and whole byte strings, joined once at the end, so a 256 KiB payload is copied
// once rather than byte by byte.
export function encode(value) {
  const out = []; put(value, out);
  let n = 0; for (const x of out) n += typeof x === "number" ? 1 : x.length;
  const bytes = new Uint8Array(n); let at = 0;
  for (const x of out) { if (typeof x === "number") bytes[at++] = x; else { bytes.set(x, at); at += x.length; } }
  return bytes;
}

/** The value of canonical DAG-CBOR bytes; refuses anything this encoder would not have written. */
export function decode(bytes) {
  let at = 0;
  const need = (n) => { if (at + n > bytes.length) refuse("cbor.short", "the bytes end early"); };
  const uint = (info) => {
    if (info < 24) return info;
    const n = { 24: 1, 25: 2, 26: 4, 27: 8 }[info]; if (!n) refuse("cbor.length", "indefinite or reserved length");
    need(n); let v = 0; for (let i = 0; i < n; i += 1) v = v * 256 + bytes[at + i]; at += n; return v;
  };
  const item = () => {
    need(1); const first = bytes[at++]; const major = first >> 5, info = first & 31;
    if (major === 7) { if (first === 0xf6) return null; if (first === 0xf5) return true; if (first === 0xf4) return false; refuse("cbor.simple", "floats and other simple values are not used"); }
    if (major === 6) { if (uint(info) !== 42) refuse("cbor.tag", "only tag 42"); const b = item(); if (!(b instanceof Uint8Array) || b[0] !== 0) refuse("cbor.link", "a link is bytes starting 0x00"); return new Link(cidText(b.subarray(1))); }
    const n = uint(info);
    if (major === 0) return n; if (major === 1) return -1 - n;
    if (major === 2) { need(n); const b = bytes.slice(at, at + n); at += n; return b; }
    if (major === 3) { need(n); const s = dec.decode(bytes.subarray(at, at + n)); at += n; return s; }
    if (major === 4) return Array.from({ length: n }, item);
    if (major === 5) { const o = {}; for (let i = 0; i < n; i += 1) { const k = item(); if (typeof k !== "string") refuse("cbor.key", "map keys are text"); o[k] = item(); } return o; }
    refuse("cbor.major", "unknown type");
  };
  const v = item();
  if (at !== bytes.length) refuse("cbor.trailing", "bytes after the value");
  const again = encode(v);
  if (!sameBytes(again, bytes)) refuse("cbor.canonical", "not the canonical encoding");
  return v;
}

/**
 * A structured value as one block: { data: the value's canonical DAG-CBOR }, with no next. This is how the UOR
 * Containers specification carries structured data, so every block stored is a { data, next? } block. The value's
 * encoding must fit one payload.
 */
export function wrap(value) {
  const data = encode(value);
  if (data.length > PAYLOAD) refuse("blocks.size", `a wrapped value is at most ${PAYLOAD} bytes; this one is ${data.length}`);
  return encode({ data });
}
/** The value a wrapped block carries; refused unless the block is exactly { data } holding canonical DAG-CBOR. */
export function unwrap(bytes) {
  const block = decode(bytes);
  if (!block || typeof block !== "object" || Object.keys(block).join() !== "data" || !(block.data instanceof Uint8Array) || block.data.length > PAYLOAD) refuse("blocks.shape", "a wrapped value is one { data } block");
  return decode(block.data);
}

/** The κ (as a dag-cbor CID) of a block's bytes. */
export const cidOfBlock = (bytes) => cidOf(`blake3:${toHex(blake3(bytes))}`, "dag-cbor");

/**
 * An object's bytes as a chain of blocks. Gives { root: CID of the first block, blocks: Map CID -> block bytes }.
 * Payloads are cut from the end, so every block but the first carries a full 262144 bytes.
 */
export function toBlocks(bytes) {
  const blocks = new Map();
  let next = null, end = bytes.length;
  if (end === 0) { const b = encode({ data: new Uint8Array() }); const cid = cidOfBlock(b); blocks.set(cid, b); return { root: cid, blocks }; }
  while (end > 0) {
    const start = Math.max(0, end - PAYLOAD);
    const block = encode({ data: bytes.slice(start, end), ...(next ? { next: new Link(next) } : {}) });
    next = cidOfBlock(block); blocks.set(next, block); end = start;
  }
  return { root: next, blocks };
}

/** The object a chain of blocks names, read from `get(cid)` (bytes or null), each block checked against its κ. */
export async function fromBlocks(root, get) {
  const parts = []; let cid = root, first = true;
  while (cid) {
    const bytes = await get(cid);
    if (!bytes) refuse("blocks.missing", `block ${cid} is not held`);
    if (cidOfBlock(bytes) !== cid) refuse("blocks.kappa", `block ${cid}: its bytes are not this κ`);
    const block = decode(bytes);
    const keys = Object.keys(block);
    if (!(block.data instanceof Uint8Array) || keys.some((k) => k !== "data" && k !== "next")) refuse("blocks.shape", "a block is { data, next? }");
    if (block.data.length > PAYLOAD || (!first && block.data.length !== PAYLOAD) || (block.next && !block.data.length)) refuse("blocks.size", "every payload but the first is full, and none is empty before a next");
    parts.push(block.data);
    cid = block.next ? block.next.cid : null; first = false;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
