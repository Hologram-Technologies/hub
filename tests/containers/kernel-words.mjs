// The hub kernel answers each containers word itself, and a reader given the kernel decides by it (HK-88).
//
//   node tests/containers/kernel-words.mjs <holo url>
//
// runner.yml serves the kernel this commit built and runs this against it. tests/containers/kernel.mjs holds the
// transcribed words to their tables; this holds the kernel to the same answers on every request each word can be asked,
// so the tables, the proved modules and the running kernel answer alike.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "../../try/vendor/prism-code/src/browser.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { kernelWords, memoryCache, openReader, tableWords, WORDS } from "../../web/containers.mjs";
import { FILES, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const holo = process.argv[2];
if (!holo) { console.error("usage: node tests/containers/kernel-words.mjs <holo url>"); process.exit(64); }
const kernel = await load(holo);

// The words' fields are their tables' fields, in the same order.
for (const [name, { fields }] of Object.entries(WORDS)) {
  const spec = JSON.parse(readFileSync(new URL(`../../app/tools/specs/hub${name[0].toUpperCase()}${name.slice(1)}.json`, import.meta.url), "utf8"));
  assert.deepEqual(fields, spec.fields.map((f) => [f.name, f.values]), `${name}'s fields are its table's`);
}
ok("each word's request fields are its table's, in order");

const words = await kernelWords(kernel.dispatch);
let asked = 0;
for (const [name, { fields }] of Object.entries(WORDS)) {
  const all = fields.reduce((acc, [f, values]) => acc.flatMap((o) => values.map((v) => ({ ...o, [f]: v }))), [{}]);
  for (const o of all) { assert.equal(words[name](o), tableWords[name](o), `${name} ${JSON.stringify(o)}`); asked += 1; }
}
ok(`the kernel answers all ${asked} requests of the five words as their tables do`);

const dec = new TextDecoder(), enc = new TextEncoder();
assert.equal(dec.decode(await kernel.dispatch(Uint8Array.from([14, ...enc.encode("none ready ready ready")]))), "dht");
assert.equal(dec.decode(await kernel.dispatch(Uint8Array.from([10, ...enc.encode("not a request")]))), "invalid");
assert.equal(dec.decode(await kernel.dispatch(Uint8Array.from([13]))), "invalid");
ok("operation 14 asks a peer the DHT names before a holder; a request a word cannot read is invalid");

// A reader deciding by the kernel reads a revision byte-exact and refuses a holder that alters blocks.
const hub = await fakeHub();
const blocks = new Map();
let packed;
try { packed = await packRevision({ repo: REPO, hub: hub.url, put: async (cid, b) => { blocks.set(cid, b); } }); } finally { await hub.close(); }
const liar = await holder(blocks, "forge"), honest = await holder(blocks, "honest");
try {
  const { blocksProvider } = await import("../../web/containers.mjs");
  const reader = openReader({ providers: [blocksProvider("liar", liar.url), blocksProvider("honest", honest.url)], cache: memoryCache(), words });
  const rev = await reader.revision(packed.revision);
  const collect = async (it) => { const parts = []; for await (const p of it) parts.push(Buffer.from(p)); return Buffer.concat(parts); };
  for (const f of rev.files) assert.deepEqual(await collect(reader.bytes(f)), FILES[f.path], f.path);
  assert.ok(reader.stats.get("liar").refused > 0, "the altered blocks were refused");
} finally { await liar.close(); await honest.close(); }
ok("a reader deciding by the kernel reads every file byte-exact and refuses the holder that alters blocks");
console.log("HK-88: passed");
