// kappa-cid.mjs: one digest, two spellings. A store label ("blake3:<64 hex>": the plain BLAKE3 of an object's bytes, as
// store.mjs labelOf and prism-registry write it) and a CIDv1 whose multihash is BLAKE3-256 name the same 32-byte digest;
// this converts between them, both ways, exactly. It is NOT for LexLean's own κ-labels, which are framed hashes over
// LexLean's canonical carriers and differ from a CID over a DAG-CBOR block: a block that carries a LexLean object keeps
// LexLean's label inside it as a field, to be checked against LexLean's output.
// Built from the public CID, multihash and multibase specifications only.
//   CIDv1 bytes = varint(1) varint(codec) varint(0x1e BLAKE3) varint(32) digest; text = "b" + base32 (RFC 4648, lower,
//   no padding).
// Codecs: raw (0x55) for bytes kept as they are (a skill's LexLean text), dag-cbor (0x71) for a canonical DAG-CBOR block.
// dag-pb (0x70) names the UnixFS nodes of an object.s gateway view (kappa-unixfs.mjs).

export const CODEC = Object.freeze({ raw: 0x55, "dag-cbor": 0x71, "dag-pb": 0x70 });
const BLAKE3 = 0x1e;
const LABEL = /^blake3:([0-9a-f]{64})$/;
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

const varint = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
function readVarint(bytes, at) {
  let n = 0, shift = 0;
  for (let i = at; i < bytes.length && i < at + 4; i += 1) { n |= (bytes[i] & 0x7f) << shift; if (!(bytes[i] & 0x80)) { if (i > at && bytes[i] === 0) refuse("cid.varint", "a varint is in its shortest form"); return [n >>> 0, i + 1]; } shift += 7; }
  refuse("cid.varint", "a varint does not end");
}
function base32(bytes) {
  let out = "", bits = 0, value = 0;
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(text) {
  const out = []; let bits = 0, value = 0;
  for (const c of text) { const i = B32.indexOf(c); if (i < 0) refuse("cid.base32", "not base32 lower"); value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; } }
  if (bits >= 5 || (value & ((1 << bits) - 1))) refuse("cid.base32", "base32 with stray bits");
  return Uint8Array.from(out);
}

/** The CIDv1 (text, base32) naming the same digest as a κ label, for bytes of `codec` (raw by default). */
export function cidOf(label, codec = "raw") {
  const m = LABEL.exec(String(label));
  if (!m) refuse("cid.label", "a κ label is blake3:<64 hex>");
  if (!Object.hasOwn(CODEC, codec)) refuse("cid.codec", "a codec is raw, dag-cbor or dag-pb");
  const digest = m[1].match(/../g).map((h) => parseInt(h, 16));
  return `b${base32(Uint8Array.from([...varint(1), ...varint(CODEC[codec]), ...varint(BLAKE3), ...varint(32), ...digest]))}`;
}

/** The κ label and codec a CIDv1 names, when its multihash is BLAKE3-256; refused otherwise. */
export function labelOfCid(cid) {
  const text = String(cid);
  if (!text.startsWith("b")) refuse("cid.multibase", "a CID here is base32 (multibase b)");
  const bytes = unbase32(text.slice(1));
  let [version, at] = readVarint(bytes, 0);
  if (version !== 1) refuse("cid.version", "only CIDv1");
  let codec; [codec, at] = readVarint(bytes, at);
  const name = Object.keys(CODEC).find((k) => CODEC[k] === codec);
  if (!name) refuse("cid.codec", `codec 0x${codec.toString(16)} is not raw, dag-cbor or dag-pb`);
  let hash; [hash, at] = readVarint(bytes, at);
  if (hash !== BLAKE3) refuse("cid.hash", "the multihash is not BLAKE3-256");
  let size; [size, at] = readVarint(bytes, at);
  if (size !== 32 || bytes.length !== at + 32) refuse("cid.digest", "a BLAKE3-256 digest is 32 bytes");
  return { label: `blake3:${[...bytes.subarray(at)].map((b) => b.toString(16).padStart(2, "0")).join("")}`, codec: name };
}

/** Either spelling, as a κ label. */
export const asLabel = (any) => (LABEL.test(String(any)) ? String(any) : labelOfCid(any).label);

/** The binary form of a CIDv1 given as base32 text, after the same checks labelOfCid makes. */
export function bytesOfCid(cid) { labelOfCid(cid); return unbase32(String(cid).slice(1)); }
