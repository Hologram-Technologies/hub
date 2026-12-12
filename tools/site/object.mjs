// holohub.io as one κ-addressed, self-verifying object, published to every mirror (HK-117).
//
//   node tools/site/object.mjs genesis <private key file> <channel dir>
//   node tools/site/object.mjs publish <site dir> <channel dir> <out dir> [--leave <prefix>]... [--first]
//
// The built site is one bucket version (web/kappa/site/kappa-site.mjs packSite): every file under its path, the whole
// named by one CID. Which version is current is the site's channel (kappa-channel.mjs): a chain of promotions, each
// signed by enough of the keys before it, named by its first promotion's CID, which every loader pins. A mirror is any
// host of plain files; nothing it says is trusted, and every block a visitor reads is checked against its κ.
//
// <channel dir> holds the channel's record, channel.json: its keys (64 hex each), how many must sign (need), and once
// it exists, the CID of its first promotion and the mirrors and gateways the loader names. genesis is run once, offline,
// by a key holder: it signs the first promotion over an empty site, writes it to genesis.block, and records its CID, to
// be committed. publish is the workflow's: it reads the current promotion from a mirror, checks it descends from the
// pinned first one, packs the site, signs the next promotion with the key in SITE_CHANNEL_KEY, and writes every
// mirror's files to <out dir>. A publish that cannot find the current promotion stops; it never starts a channel, and it
// builds on the first promotion only when told --first, so a mirror that is down cannot fork the history.
//
// --leave <prefix> keeps a path's blocks off this mirror's files (the 1 GB Pages mirror leaves the address index and
// catalogue listings to IPFS): the version still names them, and a visitor's loader asks the other mirrors and
// gateways for them.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { webcrypto } from "node:crypto";
import { packSite, MIRROR_FILE, MIRROR_FORMAT, BLOCKS_DIR, typeOf, checkpoints } from "../../web/kappa/site/kappa-site.mjs";
import { mirrorBuild } from "../../web/kappa/site/kappa-site-build.mjs";
import { promote, shapeOf, openChannels } from "../../web/kappa/site/kappa-channel.mjs";
import { putObject } from "../../web/kappa/site/kappa-bucket.mjs";
import { cidOfBlock } from "../../web/kappa/site/kappa-blocks.mjs";

export const CHANNEL_NAME = "holohub.io";
const subtle = webcrypto.subtle;
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

/** channel.json, checked: { keys: [hex], need, channel?, mirrors?, gateways? }. */
export async function readChannel(dir) {
  const c = JSON.parse(await readFile(join(dir, "channel.json"), "utf8"));
  if (!Array.isArray(c.keys) || !c.keys.length || c.keys.some((k) => !/^[0-9a-f]{64}$/.test(k))) refuse("site.keys", "channel.json lists keys as 64 hex characters each");
  if (!Number.isSafeInteger(c.need) || c.need < 1 || c.need > c.keys.length) refuse("site.need", "need is 1 to the number of keys");
  return c;
}

/** A PKCS#8 Ed25519 private key, as base64 text, and its index in the channel's keys. */
export async function signerOf(pkcs8, keys) {
  const privateKey = await subtle.importKey("pkcs8", Buffer.from(String(pkcs8).trim(), "base64"), { name: "Ed25519" }, true, ["sign"]);
  const jwk = await subtle.exportKey("jwk", privateKey);
  const index = keys.indexOf(Buffer.from(jwk.x, "base64url").toString("hex"));
  if (index < 0) refuse("site.signer", "this key is not one of the channel's keys");
  return { index, privateKey };
}

/** The first promotion, over an empty site. Gives { cid, bytes }. */
export async function genesis(channel, signer) {
  const empty = packSite(new Map());
  const first = await promote({ channel: CHANNEL_NAME, seq: 0, head: empty.version, keys: channel.keys.map(unhex), need: channel.need }, [signer], subtle);
  return { ...first, blocks: empty.blocks };
}

/** Every file under `dir`, as path -> bytes, paths relative with "/". */
export async function filesOf(dir) {
  const out = new Map();
  const walk = async (at) => {
    for (const e of await readdir(at, { withFileTypes: true })) {
      const p = join(at, e.name);
      if (e.isDirectory()) await walk(p);
      else out.set(relative(dir, p).replace(/\\/g, "/"), await readFile(p));
    }
  };
  await walk(dir);
  return out;
}

/**
 * The current promotion of the pinned channel, read through `get(cid)` from `tip` (the CID a mirror names), checked to
 * descend from the first promotion with every step signed by enough of the keys before it.
 */
export async function current(channel, tip, get) {
  const channels = openChannels({ store: checkpoints(new Map()), subtle, trusted: () => new Set([channel.channel]) });
  await channels.advance(channel.channel, get);
  // A promotion that does not descend from the first one, or is not signed by enough keys, is refused here.
  if (tip !== channel.channel) await channels.advance(tip, get);
  const now = await channels.current(channel.channel);
  if (!now) refuse("site.tip", "the pinned channel's first promotion is not held");
  return now;
}

/**
 * The next promotion of the site in `files`, signed by `signer`, and the files every mirror serves. `previous` is the
 * current promotion (from `current`), `leave` the path prefixes whose blocks this mirror leaves to others.
 */
export async function publish({ channel, previous, files, signer, leave = [], extra = new Map() }) {
  const site = packSite(files);
  const next = await promote({ channel: CHANNEL_NAME, seq: previous.seq + 1, prev: previous.cid, root: channel.channel, head: site.version, keys: previous.keys, need: previous.need }, [signer], subtle);
  // The blocks only left paths need: a block a kept file shares is kept.
  const left = new Set(), kept = new Set();
  for (const [path, bytes] of files) for (const c of putObject(bytes, { type: typeOf(path) }).blocks.keys()) (leave.some((p) => path.startsWith(p)) ? left : kept).add(c);
  const blocks = new Map([...extra, [next.cid, next.bytes]]);
  for (const [c, b] of site.blocks) if (!left.has(c) || kept.has(c)) blocks.set(c, b);
  const pages = new Map([...files].filter(([path]) => path.endsWith(".html") && !leave.some((p) => path.startsWith(p))));
  const out = await mirrorBuild({ channel: channel.channel, tip: next.cid, blocks, mirrors: channel.mirrors ?? [], gateways: channel.gateways ?? [], pages });
  return { next, version: site.version, out, left: left.size };
}

async function writeAll(dir, files) {
  for (const [path, bytes] of files) { const at = join(dir, path); await mkdir(dirname(at), { recursive: true }); await writeFile(at, bytes); }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  const [verb, ...args] = process.argv.slice(2);
  if (verb === "genesis" && args.length === 2) {
    const [keyFile, dir] = args;
    const channel = await readChannel(dir);
    if (channel.channel) refuse("site.genesis", `the channel already exists: ${channel.channel}`);
    const first = await genesis(channel, await signerOf(await readFile(keyFile, "utf8"), channel.keys));
    await writeFile(join(dir, "genesis.block"), first.bytes);
    await writeFile(join(dir, "channel.json"), `${JSON.stringify({ ...channel, channel: first.cid }, null, 2)}\n`);
    console.log(`channel ${first.cid}: commit ${join(dir, "channel.json")} and ${join(dir, "genesis.block")}`);
  } else if (verb === "publish" && args.length >= 3) {
    const [siteDir, dir, out, ...rest] = args;
    const leave = rest.flatMap((a, i) => (rest[i - 1] === "--leave" ? [a] : []));
    const channel = await readChannel(dir);
    if (!channel.channel) refuse("site.channel", "channel.json names no channel yet: run genesis first");
    const first = await readFile(join(dir, "genesis.block"));
    if (cidOfBlock(first) !== channel.channel) refuse("site.genesis", "genesis.block is not the pinned channel's first promotion");
    if (!process.env.SITE_CHANNEL_KEY) refuse("site.signer", "SITE_CHANNEL_KEY is not set");
    // The current promotion, from the first mirror that names one; blocks from any mirror, each checked by κ.
    const held = new Map([[channel.channel, first]]);
    const get = async (cid) => {
      if (held.has(cid)) return held.get(cid);
      for (const m of channel.mirrors ?? []) {
        try { const r = await fetch(m + BLOCKS_DIR + cid, { headers: { "user-agent": "holohub-publish" } }); if (r.ok) { const b = new Uint8Array(await r.arrayBuffer()); if (cidOfBlock(b) === cid) return b; } } catch { /* next mirror */ }
      }
      return null;
    };
    let tip = channel.channel, answered = 0;
    for (const m of channel.mirrors ?? []) {
      try {
        const r = await fetch(m + MIRROR_FILE, { headers: { "user-agent": "holohub-publish" } });
        const hint = r.ok ? await r.json() : null;
        if (hint?.format === MIRROR_FORMAT && hint.channel === channel.channel && hint.tip) { answered += 1; const b = await get(hint.tip); if (b && shapeOf(b).seq >= (tip === channel.channel ? 0 : shapeOf(await get(tip)).seq)) tip = hint.tip; }
      } catch { /* a mirror that is down tells nothing */ }
    }
    if (!answered && !rest.includes("--first")) refuse("site.tip", "no mirror named the channel's current promotion; publish builds on the first one only with --first");
    const previous = await current(channel, tip, get);
    const signer = await signerOf(process.env.SITE_CHANNEL_KEY, previous.keys.map((k) => Buffer.from(k).toString("hex")));
    const done = await publish({ channel, previous, files: await filesOf(siteDir), signer, leave, extra: new Map([[channel.channel, first]]) });
    await writeAll(out, done.out);
    console.log(`site ${done.version}: promotion ${previous.seq + 1} ${done.next.cid}, ${done.out.size} files, ${done.left} blocks left to other mirrors`);
  } else {
    console.error("usage: node tools/site/object.mjs genesis <private key file> <channel dir>\n       node tools/site/object.mjs publish <site dir> <channel dir> <out dir> [--leave <prefix>]...");
    process.exit(64);
  }
}
