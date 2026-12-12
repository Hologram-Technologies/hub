// holohub.io is one κ-addressed object, published by the workflow's key and opened from any mirror (HK-117).
//
//   node tests/site/object.mjs
//
// Three throwaway keys stand in for the channel's: an offline one signs the first promotion, the workflow's signs each
// publish. The site is then opened as a visitor's loader opens it (kappa-site.mjs openSite), from mirrors served out of
// memory: one that holds the pages, one that holds what the first leaves, one that lies.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openSite, MIRROR_FILE } from "../../web/kappa/site/kappa-site.mjs";
import { promote } from "../../web/kappa/site/kappa-channel.mjs";
import { CHANNEL_NAME, current, genesis, publish, signerOf } from "../../tools/site/object.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const subtle = webcrypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
const key = async () => {
  const k = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  return { pkcs8: Buffer.from(await subtle.exportKey("pkcs8", k.privateKey)).toString("base64"), hex: Buffer.from(await subtle.exportKey("raw", k.publicKey)).toString("hex") };
};
const [workflow, offline1, offline2, stranger] = await Promise.all([key(), key(), key(), key()]);
const mirrors = ["https://pages.test/hub/", "https://ipfs.test/"];
const channel = { keys: [workflow.hex, offline1.hex, offline2.hex], need: 1, mirrors };

// The first promotion, signed offline over an empty site.
const first = await genesis(channel, await signerOf(offline1.pkcs8, channel.keys));
channel.channel = first.cid;
await assert.rejects(signerOf(stranger.pkcs8, channel.keys), { code: "site.signer" });
ok("the first promotion is signed by one of the channel's own keys, and a key not among them signs nothing");

// A publish, with the address index left off the Pages mirror.
const site = new Map([
  ["index.html", enc.encode("<!doctype html><html><head><title>holohub</title></head><body>Open Models</body></html>")],
  ["models/index.html", enc.encode("<html><head></head><body>Models</body></html>")],
  ["hub.mjs", enc.encode("export const hub = 1;\n")],
  ["data/uor/big.bin", Uint8Array.from({ length: 700000 }, (_, i) => (i * 31) & 255)],
]);
const held = new Map([[first.cid, first.bytes]]);
const get = async (cid) => held.get(cid) ?? null;
const one = await publish({ channel, previous: await current(channel, channel.channel, get), files: site, signer: await signerOf(workflow.pkcs8, channel.keys), leave: ["data/uor/"], extra: new Map([[first.cid, first.bytes]]) });
assert.ok(one.left > 0, "the address index's blocks are left to other mirrors");
assert.ok(!one.out.has("data/uor/big.bin") && !one.out.has("hub.mjs"), "assets and data are served as blocks only");
assert.match(dec.decode(one.out.get("models/index.html")), /<head>.*serviceWorker.*<\/head>.*Models/s, "each page keeps its own text, with the loader added at the top");
assert.equal(JSON.parse(dec.decode(one.out.get(MIRROR_FILE))).tip, one.next.cid);
ok("a publish is the next promotion, signed by the workflow's key; a mirror serves the blocks, the loader and each page's own text");

// Mirrors as a visitor meets them: the Pages one with what it holds, IPFS with every block, a third that flips bytes.
const files = (out) => new Map([...out].map(([p, b]) => [p, b]));
const pages = files(one.out);
const everything = new Map(pages);
for (const [path, bytes] of site) for (const [c, b] of (await import("../../web/kappa/site/kappa-bucket.mjs")).putObject(bytes, {}).blocks) everything.set(`.kappa/blocks/${c}`, b);
const fetcher = (served) => async (url) => {
  const m = [...served.keys()].find((base) => String(url).startsWith(base));
  const b = m && served.get(m).get(String(url).slice(m.length));
  return b ? { status: 200, ok: true, json: async () => JSON.parse(dec.decode(b)), arrayBuffer: async () => b.slice().buffer } : { status: 404, ok: false };
};
const open = await openSite({ channel: channel.channel, mirrors, fetcher: fetcher(new Map([[mirrors[0], pages], [mirrors[1], everything]])) });
assert.equal(open.version, one.version);
assert.equal(dec.decode((await open.file("models/index.html")).bytes), dec.decode(site.get("models/index.html")));
assert.deepEqual((await open.file("data/uor/big.bin")).bytes, site.get("data/uor/big.bin"));
ok("a visitor opens the version the channel names, each page and the left data read from whichever mirror holds it, every block checked");
const liar = new Map([...pages].map(([p, b]) => [p, p.startsWith(".kappa/blocks/") ? Uint8Array.from(b, (x, i) => (i === b.length - 1 ? x ^ 1 : x)) : b]));
const despite = await openSite({ channel: channel.channel, mirrors: ["https://liar.test/", ...mirrors], fetcher: fetcher(new Map([["https://liar.test/", liar], [mirrors[0], pages], [mirrors[1], everything]])) });
assert.equal(dec.decode((await despite.file("index.html")).bytes), dec.decode(site.get("index.html")));
ok("a mirror that changes a byte of every block is passed over, and the site still opens at the checked version");

// The next publish builds on the mirror's tip; a forged promotion is refused.
for (const [p, b] of pages) if (p.startsWith(".kappa/blocks/")) held.set(p.slice(14), b);
const now = await current(channel, one.next.cid, get);
assert.equal(now.seq, 1);
const two = await publish({ channel, previous: now, files: new Map([...site, ["hub.mjs", enc.encode("export const hub = 2;\n")]]), signer: await signerOf(workflow.pkcs8, channel.keys) });
assert.equal(two.next.cid !== one.next.cid, true);
held.set(two.next.cid, two.next.bytes);
assert.equal((await current(channel, two.next.cid, get)).seq, 2);
const forged = await promote({ channel: CHANNEL_NAME, seq: 2, prev: one.next.cid, root: channel.channel, head: two.version, keys: [Buffer.from(stranger.hex, "hex")], need: 1 },
  [{ index: 0, privateKey: await subtle.importKey("pkcs8", Buffer.from(stranger.pkcs8, "base64"), { name: "Ed25519" }, false, ["sign"]) }], subtle);
held.set(forged.cid, forged.bytes);
await assert.rejects(current(channel, forged.cid, get), { code: "channel.signature" });
ok("each publish builds on the current promotion, and one signed by a key the channel does not name is refused");
console.log("HK-117: passed");
