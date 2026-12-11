// HK-98: a read the catalogue's root names is made once.
//   node tests/browse/kept.mjs
import assert from "node:assert/strict";
import { kept, nothingKept } from "../../web/kept.mjs";

const device = () => {
  const held = new Map();
  return { held, get: async (name) => held.get(name) ?? null, put: async (name, bytes) => { held.set(name, bytes); } };
};
let reads = 0;
const read = async (url, from, length) => { reads += 1; return new TextEncoder().encode(`${url}:${from}:${length}`); };
const text = (b) => new TextDecoder().decode(b);

// The same tab: asked twice, and twice at once, read once.
const store = device();
const first = kept(store, "root-a", read);
const [a, b] = await Promise.all([first("order", 0, 8), first("order", 0, 8)]);
assert.equal(text(a), "order:0:8");
assert.equal(a, b);
await first("order", 0, 8);
assert.equal(reads, 1, "the same bytes asked for again in one tab are not read again");
await first("order", 8, 8);
assert.equal(reads, 2, "other bytes of the same file are another read");

// A later visit under the same root: from the device, no read.
const later = kept(store, "root-a", read);
assert.equal(text(await later("order", 0, 8)), "order:0:8");
assert.equal(reads, 2, "a later visit under the same root is answered from the device");

// Another root: never answered from the first.
const other = kept(store, "root-b", read);
await other("order", 0, 8);
assert.equal(reads, 3, "a read under another root is never answered from the first");

// A device that keeps nothing, and one whose store fails: the read still answers.
const bare = kept(nothingKept, "root-a", read);
assert.equal(text(await bare("order", 0, 8)), "order:0:8");
const broken = kept({ get: async () => { throw new Error("no store"); }, put: async () => { throw new Error("full"); } }, "root-a", read);
assert.equal(text(await broken("order", 0, 8)), "order:0:8");

// A read that fails is not remembered: the next ask reads again.
let fails = 1;
const flaky = kept(device(), "root-a", async (url) => { if (fails-- > 0) throw new Error(`${url}: 503`); return new Uint8Array([1]); });
await assert.rejects(flaky("order", 0, 8), /503/);
assert.deepEqual([...await flaky("order", 0, 8)], [1], "a failed read is asked again");

console.log("HK-98: passed");
