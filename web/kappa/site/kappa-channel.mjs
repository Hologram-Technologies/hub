// kappa-channel.mjs: "latest" as a chain of promotions signed by k of n keys, checked by any device, with no server.
//
// A channel is named by the CID of its first promotion: a device that trusts a channel holds only that CID. Each
// promotion is one DAG-CBOR block (kappa-blocks.mjs):
//   { kind: "hologram.channel/3", channel, seq, prev, root, head, keys, need, sigs }
// seq counts from 0; prev links the promotion before it and root the first one (both null in the first); head links the
// object now promoted (a skills index, a release). keys (32-byte Ed25519 public keys) and need (k) are the signers of
// the next promotion: the first promotion is signed by need of its own keys, every later one by need of the keys its
// prev names. So no single key can promote, and a promotion signed by k of the old keys can name new ones. sigs is a
// list of [index into those keys, Ed25519 signature over the same map without sigs], one per signer, in index order.
// A promotion is named by the CID of its block, so the whole history is κ-addressed and every link is checked.
//
// A device keeps one promotion per trusted channel: its checkpoint. It moves forward only along prev links that reach
// the checkpoint (or, the first time, the channel's first promotion), each counting up by one and each signed by enough
// of the keys before it. A promotion that does not descend from the checkpoint (two different successors, a rewritten
// history) is a conflict: it is refused and the checkpoint kept. Which channels are trusted comes only from what the
// app pins or the person sets, never from a record. This module opens no network; carrying blocks is a host's
// (mcp-bridge/kappa-share.mjs). Hologram follows the UOR Containers specification (afflom/containers) as its reference
// for channels; this is written from that reading and from the public DAG-CBOR and CID specifications, not copied.
import { encode, wrap, unwrap, Link, cidOfBlock } from "./kappa-blocks.mjs";
import { labelOfCid } from "./kappa-cid.mjs";

export const CHANNEL_KIND = "hologram.channel/3";
export const CHANNEL_REPOSITORY = "holospace/channel";
export const MOST_KEYS = 16;

// The decision one promotion meets, the same as ChannelStep.lex.tex's stepOf (proved there for every case of its flags
// and of sequence numbers 0 to 2, and shown there to agree with this function on each of them). signed means every
// promotion walked is signed by enough of the keys before it (quorum, also in ChannelStep.lex.tex).
export const STEP = Object.freeze({ moved: 0, already: 1, older: 2, conflict: 3, untrusted: 4, missing: 5, signature: 6 });
export function decideStep({ held, signed, trusted, hasNow, nowSeq, topSeq, same, descends }) {
  if (!held) return STEP.missing;
  if (!signed) return STEP.signature;
  if (!trusted) return STEP.untrusted;
  if (hasNow && (same || topSeq <= nowSeq)) return same ? STEP.already : topSeq === nowSeq ? STEP.conflict : STEP.older;
  return descends ? STEP.moved : STEP.conflict;
}
/** Enough signatures: at least one is needed, and at least `need` distinct signers whose signatures hold. */
export const quorum = (valid, need) => need >= 1 && valid >= need;

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const link = (cid) => (cid ? new Link(cid) : null);

/** The map a promotion's signers sign: every field but sigs. */
export function draft({ channel, seq, prev = null, root = null, head, keys, need }) {
  if (!NAME.test(channel)) refuse("channel.name", "a channel name is lower case letters, digits, '.', '_' or '-'");
  if (!Number.isSafeInteger(seq) || seq < 0 || (seq === 0) !== (prev === null) || (seq === 0) !== (root === null)) refuse("channel.seq", "seq counts from 0; only the first has no prev and no root");
  if (!Array.isArray(keys) || !keys.length || keys.length > MOST_KEYS || keys.some((k) => !(k instanceof Uint8Array) || k.length !== 32) || new Set(keys.map(hex)).size !== keys.length) refuse("channel.keys", `1 to ${MOST_KEYS} distinct 32-byte keys`);
  if (!Number.isSafeInteger(need) || need < 1 || need > keys.length) refuse("channel.need", "need is 1 to the number of keys");
  labelOfCid(head); if (prev) labelOfCid(prev); if (root) labelOfCid(root);
  return { kind: CHANNEL_KIND, channel, seq, prev: link(prev), root: link(root), head: new Link(head), keys, need };
}
/** One signer's signature over a draft, with a WebCrypto Ed25519 private key. */
export const cosign = async (body, privateKey, subtle = globalThis.crypto.subtle) => new Uint8Array(await subtle.sign({ name: "Ed25519" }, privateKey, encode(body)));
/** A promotion's block from its draft and its signatures ([[index, sig], ...]): gives { cid, bytes }. */
export function seal(body, sigs) {
  const sorted = [...sigs].sort((a, b) => a[0] - b[0]);
  const bytes = wrap({ ...body, sigs: sorted });
  return { cid: cidOfBlock(bytes), bytes };
}
/** A promotion signed at once by `signers` ([{ index, privateKey }]); the keys they index are its prev's (or its own). */
export async function promote(fields, signers, subtle = globalThis.crypto.subtle) {
  const body = draft(fields);
  return seal(body, await Promise.all(signers.map(async ({ index, privateKey }) => [index, await cosign(body, privateKey, subtle)])));
}

/** A promotion's block read for its shape only: gives it with CIDs as text. Signatures are checked by `signersOk`. */
export function shapeOf(bytes) {
  const p = unwrap(bytes);
  if (Object.keys(p ?? {}).sort().join(",") !== "channel,head,keys,kind,need,prev,root,seq,sigs" || p.kind !== CHANNEL_KIND) refuse("channel.shape", `a promotion is a ${CHANNEL_KIND} block`);
  const { sigs } = p;
  const body = draft({ channel: p.channel, seq: p.seq, prev: p.prev instanceof Link ? p.prev.cid : p.prev, root: p.root instanceof Link ? p.root.cid : p.root, head: p.head instanceof Link ? p.head.cid : "", keys: p.keys, need: p.need });
  if (!Array.isArray(sigs) || sigs.some((s) => !Array.isArray(s) || s.length !== 2 || !Number.isSafeInteger(s[0]) || !(s[1] instanceof Uint8Array) || s[1].length !== 64)) refuse("channel.shape", "sigs is a list of [index, 64-byte signature]");
  for (let i = 1; i < sigs.length; i += 1) if (sigs[i][0] <= sigs[i - 1][0]) refuse("channel.shape", "one signature per signer, in index order");
  return { cid: cidOfBlock(bytes), body, channel: p.channel, seq: p.seq, prev: p.prev?.cid ?? null, root: p.root?.cid ?? null, head: p.head.cid, keys: p.keys, need: p.need, sigs };
}

/** Whether `p` is signed by enough of `set` ({ keys, need }): the first promotion's own, or its prev's. */
export async function signersOk(p, set, subtle = globalThis.crypto.subtle) {
  const message = encode(p.body);
  let valid = 0;
  for (const [i, sig] of p.sigs) {
    if (i < 0 || i >= set.keys.length) return false;
    const pub = await subtle.importKey("raw", set.keys[i], { name: "Ed25519" }, false, ["verify"]);
    if (await subtle.verify({ name: "Ed25519" }, pub, sig, message)) valid += 1;
  }
  return quorum(valid, set.need);
}

/**
 * The checkpoints a device keeps, one per trusted channel (named by its first promotion's CID), in `store`. `advance(cid,
 * get)` takes the newest promotion's CID and `get(cid)` (bytes or null, from anywhere; blocks this device holds are
 * read first) and moves the checkpoint forward only if that promotion descends from it, every step signed by enough of
 * the keys before it. Gives { current, advance }.
 */
export function openChannels({ store, subtle = globalThis.crypto.subtle, trusted = () => new Set() }) {
  const tagOf = (root) => root;
  async function current(root) {
    const label = await store.getTag(CHANNEL_REPOSITORY, tagOf(root));
    return label ? shapeOf(await store.getBlob(label)) : null;
  }
  const local = async (cid) => { try { return await store.getBlob(labelOfCid(cid).label); } catch { return null; } };
  async function fetchShaped(cid, get) {
    const bytes = (await local(cid)) ?? (await get(cid));
    if (!bytes) refuse("channel.missing", `promotion ${cid} is not held by anyone asked`);
    if (cidOfBlock(bytes) !== cid) refuse("channel.kappa", `promotion ${cid}: its bytes are not this κ`);
    return { bytes, p: shapeOf(bytes) };
  }
  /** Gives { moved: true, head, seq, root } or { moved: false, why, head }; refuses anything else, keeping the checkpoint. */
  async function advance(cid, get) {
    const bytes = await get(cid);
    const held = !!bytes && cidOfBlock(bytes) === cid;
    const top = held ? shapeOf(bytes) : null;
    const root = top ? (top.seq === 0 ? top.cid : top.root) : null;
    const trust = !!top && trusted().has(root);
    const now = trust ? await current(root) : null;
    const flags = { held, signed: true, trusted: trust, hasNow: !!now, nowSeq: now?.seq ?? 0, topSeq: top?.seq ?? 0, same: !!now && top.cid === now.cid, descends: false };
    const chain = [];
    if (trust && !flags.same) {
      if (now && top.seq <= now.seq) {
        // At or below the checkpoint: only its signatures matter, against the promotion before it.
        flags.signed = top.seq === 0 ? await signersOk(top, top, subtle) : await signersOk(top, (await fetchShaped(top.prev, get)).p, subtle);
      } else {
        chain.push({ bytes, p: top });
        flags.descends = true;
        for (let at = top; now ? at.seq > now.seq + 1 : at.seq > 0; ) {
          const back = await fetchShaped(at.prev, get);
          if (back.p.channel !== top.channel || back.p.seq !== at.seq - 1 || (back.p.seq === 0 ? back.p.cid : back.p.root) !== root) { flags.descends = false; break; }
          chain.push(back); at = back.p;
        }
        const last = chain[chain.length - 1].p;
        if (flags.descends && (now ? last.prev !== now.cid : last.seq !== 0 || last.cid !== root)) flags.descends = false;
        if (flags.descends) {
          // Signatures, oldest first: each step by enough of the keys before it; the first by its own.
          let before = now ?? null;
          for (const step of [...chain].reverse()) { if (!(await signersOk(step.p, before ?? step.p, subtle))) { flags.signed = false; break; } before = step.p; }
        }
      }
    }
    const step = decideStep(flags);
    if (step === STEP.missing) refuse(bytes ? "channel.kappa" : "channel.missing", bytes ? `promotion ${cid}: its bytes are not this κ` : `promotion ${cid} is not held by anyone asked`);
    if (step === STEP.signature) refuse("channel.signature", "a promotion is not signed by enough of the keys before it");
    if (step === STEP.untrusted) refuse("channel.untrusted", "a promotion on a channel this device does not trust is ignored");
    if (step === STEP.conflict) refuse("channel.conflict", now ? `promotion ${top.cid} does not descend from the checkpoint ${now.cid}, which is kept` : "the history does not reach the channel's first promotion");
    if (step === STEP.already) return { moved: false, why: "already current", head: now.head };
    if (step === STEP.older) return { moved: false, why: `older than the checkpoint (seq ${now.seq})`, head: now.head };
    for (const s of chain.reverse()) { const { label } = await store.putBlob(s.bytes); if (label !== labelOfCid(s.p.cid).label) refuse("channel.store", "the store named a block by another digest"); }
    const expect = now ? await store.getTag(CHANNEL_REPOSITORY, tagOf(root)) : null;
    await store.setTag(CHANNEL_REPOSITORY, tagOf(root), labelOfCid(top.cid).label, { expect });
    return { moved: true, head: top.head, seq: top.seq, root };
  }
  return Object.freeze({ current, advance });
}

export { hex as bytesHex, unhex as hexBytes };
