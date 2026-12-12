// kappa-pointer.mjs: where the current skills index is, as a signed record any device can check, with no server.
//
// A pointer is a BEP 44 mutable item (the record type the BitTorrent Mainline DHT stores, as pkarr and iroh use it):
// a value, a sequence number and an Ed25519 signature under the publisher's public key. Its value names one κ:
// "hologram.skills-index/1 blake3:<64 hex>". This module only encodes, checks and keeps pointers: it signs nothing and
// holds no key, and finding one on the DHT is a host's (mcp-bridge/pointer.mjs), since a browser cannot reach the DHT.
// Any device may pass a pointer on unchanged: the signature, not the sender, is what is checked, and only under a
// publisher key the app pins or the person sets. A pointer says only which index κ is newest; the index and every text
// it lists are still checked by their BLAKE3 when fetched.

export const POINTER_SCHEMA = "hologram.skills-index/1";
export const POINTER_REPOSITORY = "holospace/pointer";
const LABEL = /^blake3:[0-9a-f]{64}$/;
const HEX = /^[0-9a-f]+$/;
const enc = new TextEncoder(), dec = new TextDecoder();
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hexBytes = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const bytesHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/**
 * The value a pointer holds. Its first form names a skills index by label: "hologram.skills-index/1 blake3:<hex>". Its
 * second, for channels (kappa-channel.mjs), names the newest promotion by CID: "hologram.channel/1 <cid>". A channel
 * pointer is only a hint where to start: the promotion it names is still checked, and must descend from the device's
 * checkpoint, before anything moves.
 */
export const CHANNEL_POINTER = "hologram.channel/1";
const PROMOTION = /^bafyr4i[a-z2-7]{52}$/;
export function channelPointerValue(cid) {
  if (!PROMOTION.test(cid)) refuse("pointer.index", "a channel pointer names a dag-cbor BLAKE3 CID");
  return enc.encode(`${CHANNEL_POINTER} ${cid}`);
}
/** The value a pointer to `index` holds (the first form). */
export function pointerValue(index) {
  if (!LABEL.test(index)) refuse("pointer.index", "a pointer names a blake3 label");
  return enc.encode(`${POINTER_SCHEMA} ${index}`);
}

/** The bytes a BEP 44 signature covers: the bencoded seq and v, as "3:seqi<seq>e1:v<len>:<v>". */
export function signedBytes(seq, value) {
  if (!Number.isSafeInteger(seq) || seq < 0) refuse("pointer.seq", "a sequence number is a whole number");
  const head = enc.encode(`3:seqi${seq}e1:v${value.length}:`);
  const out = new Uint8Array(head.length + value.length);
  out.set(head); out.set(value, head.length);
  return out;
}

/**
 * A pointer checked: { key, seq, value, sig } with key and sig as hex and value as bytes or text. Gives
 * { key, seq, index } when the signature holds under the key and the value names a κ; refuses anything else.
 */
export async function checkPointer({ key, seq, value, sig }, subtle = globalThis.crypto.subtle) {
  if (!(typeof key === "string" && key.length === 64 && HEX.test(key))) refuse("pointer.key", "a key is 32 bytes of hex");
  if (!(typeof sig === "string" && sig.length === 128 && HEX.test(sig))) refuse("pointer.sig", "a signature is 64 bytes of hex");
  const v = typeof value === "string" ? enc.encode(value) : new Uint8Array(value);
  if (v.length > 1000) refuse("pointer.size", "a pointer's value is at most 1000 bytes");
  const text = dec.decode(v);
  const m = new RegExp(`^${POINTER_SCHEMA} (blake3:[0-9a-f]{64})$`).exec(text);
  const c = text.startsWith(`${CHANNEL_POINTER} `) && PROMOTION.test(text.slice(CHANNEL_POINTER.length + 1)) ? text.slice(CHANNEL_POINTER.length + 1) : null;
  if (!m && !c) refuse("pointer.value", `a pointer's value is "${POINTER_SCHEMA} blake3:<hex>" or "${CHANNEL_POINTER} <cid>"`);
  const pub = await subtle.importKey("raw", hexBytes(key), { name: "Ed25519" }, false, ["verify"]);
  const ok = await subtle.verify({ name: "Ed25519" }, pub, hexBytes(sig), signedBytes(seq, v));
  if (!ok) refuse("pointer.signature", "the signature does not hold under this key");
  return c ? { key, seq, promotion: c } : { key, seq, index: m[1] };
}

/**
 * The pointers a device keeps, per publisher key, in its store: only one that checks, and only with a sequence number
 * above the one kept (an older pointer, or the same one again, changes nothing), and only under a key in `trusted()`:
 * the keys the app pins or the person sets, never one taken from a record. Gives { get, take }.
 */
export function openPointers({ store, subtle, trusted = () => new Set() }) {
  const tagOf = (key) => `key-${key}`;
  async function get(key) {
    const label = await store.getTag(POINTER_REPOSITORY, tagOf(key));
    if (!label) return null;
    try { const p = JSON.parse(dec.decode(await store.getBlob(label))); return { ...(await checkPointer(p, subtle)), record: p }; } catch { return null; }
  }
  /** Keep `record` if it checks and is newer; gives { kept: true, index } or { kept: false, why }. */
  async function take(record) {
    if (!trusted().has(String(record?.key))) refuse("pointer.untrusted", "a pointer under a key this device does not trust is ignored");
    const checked = await checkPointer(record, subtle);
    const now = await get(checked.key);
    if (now && now.seq >= checked.seq) return { kept: false, why: now.seq === checked.seq ? "already kept" : `older than the one kept (seq ${now.seq})`, index: now.index };
    const plain = { key: record.key, seq: record.seq, value: typeof record.value === "string" ? record.value : dec.decode(record.value), sig: record.sig };
    const { label } = await store.putBlob(enc.encode(JSON.stringify(plain)));
    await store.setTag(POINTER_REPOSITORY, tagOf(checked.key), label, { expect: now ? await store.getTag(POINTER_REPOSITORY, tagOf(checked.key)) : null });
    return { kept: true, index: checked.index, seq: checked.seq };
  }
  return Object.freeze({ get, take });
}

export { bytesHex, hexBytes };
