// kappa-site.mjs: a whole site as one κ-addressed, self-verifying object, opened the same way from any mirror.
//
// A site is a bucket version (kappa-bucket.mjs): every file of the built site under its path, the whole named by one
// CID. Which version is current is a channel (kappa-channel.mjs): promotions signed by k of n Ed25519 keys, named by
// its first promotion's CID, which the opener pins. That is the UOR Containers shape (afflom/containers: a release is
// a root κ; a named channel in a namespace says which release is current; mirrors serve immutable blocks; the client
// verifies, never the mirror). Written from that reading, not copied.
//
// A mirror is any host of plain files: GitHub Pages, an IPFS gateway, a CDN, a USB stick, the person's own disk. It
// holds blocks under .kappa/blocks/<cid> and one hint file, .kappa/mirror.json ({ format, channel, tip }). Nothing a
// mirror says is trusted: every block is checked against its κ (kappa-sources openSources, which strikes a mirror
// that serves a wrong byte), the newest promotion it names moves the channel only if it descends from what this device
// holds and is signed by enough keys, and the site is read only at the version the channel names. A mirror that lies,
// lags or is down costs at most time: another mirror answers.
//
// What is still trusted, said plainly: the first time a browser opens a mirror's address, the small loader page and
// service worker come from that mirror. After that the service worker is this device's, and opens every later visit
// through the checks above. In the Hologram app the loader is the app's own, so nothing a mirror serves is trusted.
import { openSources, gatewaySource } from "./kappa-sources.mjs";
import { openChannels, shapeOf } from "./kappa-channel.mjs";
import { putObject, writeBucket, openBucket, readObject } from "./kappa-bucket.mjs";
import { labelOfCid } from "./kappa-cid.mjs";
import { blake3, toHex } from "./hash.mjs";

export const MIRROR_FORMAT = "hologram.mirror/1";
export const MIRROR_FILE = ".kappa/mirror.json";
export const BLOCKS_DIR = ".kappa/blocks/";
const CID = /^bafyr4i[a-z2-7]{52}$/;
const enc = new TextEncoder();
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", ico: "image/x-icon", woff2: "font/woff2", txt: "text/plain; charset=utf-8", wasm: "application/wasm", mp4: "video/mp4", webm: "video/webm", xml: "application/xml" };
export const typeOf = (path) => TYPES[String(path).split(".").pop().toLowerCase()] ?? "application/octet-stream";

/** A built site (Map path -> bytes) as one bucket version: { version, blocks }. Paths have no leading "/". */
export function packSite(files) {
  const entries = new Map(), blocks = new Map();
  for (const [path, bytes] of files) {
    if (!path || path.startsWith("/") || path.startsWith(".kappa/")) refuse("site.path", `a site path is relative and outside .kappa/: ${path}`);
    const o = putObject(bytes, { type: typeOf(path) });
    entries.set(path, o.entry); for (const [c, b] of o.blocks) blocks.set(c, b);
  }
  const made = writeBucket(entries, null);
  for (const [c, b] of made.blocks) blocks.set(c, b);
  return { version: made.version, blocks };
}

/** The files a mirror serves for one promotion: every block, the hint file, and the loader (Map path -> bytes). */
export function mirrorFiles({ channel, tip, blocks, loader = new Map() }) {
  if (!CID.test(channel) || !CID.test(tip)) refuse("site.channel", "a mirror names its channel and tip by CID");
  const out = new Map(loader);
  for (const [c, b] of blocks) out.set(BLOCKS_DIR + c, b);
  out.set(MIRROR_FILE, enc.encode(JSON.stringify({ format: MIRROR_FORMAT, channel, tip })));
  return out;
}

/** A block source over a mirror of plain files at `base` (ends in "/"). */
export const mirrorSource = (base, fetcher = fetch) => ({
  name: base, kind: "mirror",
  async get(cid, signal) {
    const r = await fetcher(base + BLOCKS_DIR + cid, { signal, cache: "no-store" });
    return r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null;
  },
});

/** Channel checkpoints in a Map (or any { get, set } of label/tag -> bytes/text), as openChannels needs them. */
export function checkpoints(keep = new Map()) {
  const k = (repo, tag) => `tag:${repo}:${tag}`;
  return {
    getTag: async (repo, tag) => (await keep.get(k(repo, tag))) ?? null,
    setTag: async (repo, tag, label, { expect = null } = {}) => { const now = (await keep.get(k(repo, tag))) ?? null; if (now !== expect) refuse("site.tag", "the checkpoint moved meanwhile"); await keep.set(k(repo, tag), label); },
    putBlob: async (bytes) => { const label = "blake3:" + toHex(blake3(bytes)); await keep.set("blob:" + label, bytes); return { label }; },
    getBlob: async (label) => { const b = await keep.get("blob:" + label); if (!b) refuse("site.blob", "not held"); return b; },
  };
}

/**
 * Opens the site of `channel` (its first promotion's CID, pinned by the opener) from any of `mirrors` (base URLs of
 * plain-file mirrors) and `gateways` (IPFS trustless gateways). `keep` holds this device's checkpoint between visits.
 * Gives { version, seq, file(path), mirrors() }: file gives { bytes, type } or null, every block checked.
 */
export async function openSite({ channel, mirrors = [], gateways = [], keep = new Map(), fetcher = fetch, hedge = 40, timeout = 15000 }) {
  if (!CID.test(channel)) refuse("site.channel", "a site is opened by its channel's first promotion CID");
  const sources = [...mirrors.map((m) => mirrorSource(m, fetcher)), ...gateways.map((g) => gatewaySource(g, g, fetcher))];
  const blocks = openSources(sources, { hedge, timeout });
  const store = checkpoints(keep);
  const channels = openChannels({ store, trusted: () => new Set([channel]) });
  const told = [];
  await Promise.all(mirrors.map(async (m) => {
    try {
      const r = await fetcher(m + MIRROR_FILE, { cache: "no-store" });
      const hint = r.status === 200 ? await r.json() : null;
      if (hint?.format === MIRROR_FORMAT && hint.channel === channel && CID.test(hint.tip)) told.push(hint.tip);
    } catch { /* a mirror that is down tells nothing */ }
  }));
  // Newest first by seq, so one walk covers the others; each tip is still checked on its own.
  const shaped = [];
  for (const tip of new Set(told)) { const b = await blocks.get(tip); if (b) try { shaped.push(shapeOf(b)); } catch { /* not a promotion */ } }
  shaped.sort((a, b) => b.seq - a.seq);
  const refused = [];
  for (const p of shaped) { try { await channels.advance(p.cid, blocks.get); } catch (e) { refused.push({ tip: p.cid, why: e.code }); } }
  if (!(await channels.current(channel))) { try { await channels.advance(channel, blocks.get); } catch (e) { refused.push({ tip: channel, why: e.code }); } }
  const now = await channels.current(channel);
  if (!now) refuse("site.unreachable", "no mirror gave a promotion of this channel, and this device holds none");
  let site; try { site = await openBucket(now.head, blocks.get); } catch { refuse("site.blocks", `the newest checked version (seq ${now.seq}) is not held by any mirror asked`); }
  async function file(path) {
    const e = await site.lookup(path);
    return e ? { bytes: await readObject(e, blocks.get), type: e.type ?? typeOf(path) } : null;
  }
  return { version: now.head, seq: now.seq, refused, file, mirrors: blocks.sources };
}

/** The bucket key a request path names: "" and "x/" are their index.html; "x" without a dot tries "x/index.html". */
export function keysFor(pathname) {
  const p = decodeURIComponent(String(pathname)).replace(/^\/+/, "");
  if (p === "" || p.endsWith("/")) return [p + "index.html"];
  return p.split("/").pop().includes(".") ? [p] : [p, p + "/index.html", p + ".html"];
}
export { labelOfCid };
