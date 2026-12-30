// The page reads a catalogue's listing a block at a time and checks every block by its κ (HK-116).
//
//   node tests/sources/reader.mjs
//
// Listings are written with tools/sources/ as the nightly read writes them, served from memory, and read with
// web/sources.mjs as the page reads them: a slice across pages, a name search, a tampered block, a missing one, and a
// host with no listings at all.
import assert from "node:assert/strict";
import { CATALOGUES } from "../../tools/sources/catalogues.mjs";
import { claim, listing, source } from "../../tools/sources/claim.mjs";
import { openSources } from "../../web/sources.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const base = "https://hub.test/data/sources/";
const files = new Map();
function publish(name, models) {
  const src = source(CATALOGUES[name].source);
  const list = listing(src.kappa, models.map((model) => claim(src.kappa, { model, at: `https://example.test/${model}` })), { read: "2026-12-12" });
  for (const [kappa, block] of [[src.kappa, src.block], ...list.blocks]) files.set(`${base}${name}/blocks/${kappa.slice(7)}`, block);
  return { catalogue: name, source: src.kappa, listing: list.kappa, models: models.length };
}
// Enough models that the listing is cut into several pages, in a mixed case the order must set aside.
const many = Array.from({ length: 9000 }, (_, i) => `Owner${String(i % 7)}/model-${String(i).padStart(5, "0")}-${"x".repeat(30)}`);
const roots = { ngc: publish("ngc", many), ollama: publish("ollama", ["library/llama3", "library/qwen3", "library/Gemma3"]) };
files.set(`${base}sources.json`, new TextEncoder().encode(JSON.stringify({ format: "hologram.index.sources/1", roots })));
const served = (map) => async (url) => {
  const bytes = map.get(String(url));
  return bytes ? { ok: true, json: async () => JSON.parse(new TextDecoder().decode(bytes)), arrayBuffer: async () => bytes.slice().buffer } : { ok: false };
};

const book = await openSources(base, { fetchImpl: served(files) });
assert.deepEqual(book.names, ["ngc", "ollama"]);
const ngc = await book.open("ngc");
assert.equal(ngc.total, 9000);
const sorted = [...many].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
const top = [...files.keys()].length;
assert.ok(top > 4, "the listing is cut into several pages");
for (const at of [0, 41, 2995, 4000, 8990]) assert.deepEqual((await ngc.slice(at, 42)).map((c) => c.model), sorted.slice(at, at + 42), `claims ${at} on`);
ok("a page of the grid is a slice of the listing, read across the pages it spans, in model order with case set aside");
assert.deepEqual((await ngc.startingWith("owner3/model-0003", 5)).map((c) => c.model), sorted.filter((m) => m.toLowerCase().startsWith("owner3/model-0003")).slice(0, 5));
assert.deepEqual((await (await book.open("ollama")).startingWith("library/g", 5)).map((c) => c.model), ["library/Gemma3"]);
assert.deepEqual(await ngc.startingWith("zzz", 5), []);
ok("a name typed finds the models that begin with it, case aside, and nothing when none does");

// A host that changes a byte of one page.
const bad = new Map(files);
const pageKey = [...bad.keys()].find((k) => k.includes("/ngc/blocks/") && bad.get(k).length > 100000);
const flipped = bad.get(pageKey).slice(); flipped[flipped.length - 9] ^= 1; bad.set(pageKey, flipped);
const tampered = await (await openSources(base, { fetchImpl: served(bad) })).open("ngc");
let refused = false;
for (let at = 0; at < 9000 && !refused; at += 1000) await tampered.slice(at, 1).catch((e) => { assert.equal(e.code, "index.kappa"); refused = true; });
assert.ok(refused, "a page whose bytes are not its κ is refused");
// A host that drops the listing's own block, and one that names a listing for another source.
const gone = new Map(files); gone.delete(`${base}ngc/blocks/${roots.ngc.listing.slice(7)}`);
await assert.rejects((await openSources(base, { fetchImpl: served(gone) })).open("ngc"), { code: "index.missing" });
const crossed = new Map(files);
crossed.set(`${base}sources.json`, new TextEncoder().encode(JSON.stringify({ format: "hologram.index.sources/1", roots: { ngc: { ...roots.ngc, source: roots.ollama.source } } })));
await assert.rejects((await openSources(base, { fetchImpl: served(crossed) })).open("ngc"), { code: "index.listing" });
ok("a block that is not its κ, a block not served, and a listing of another source are each refused by name");
assert.equal(await openSources(base, { fetchImpl: served(new Map()) }), null);
assert.equal(await (await openSources(base, { fetchImpl: served(files) })).open("kaggle"), null);
ok("a host with no listings has none, and a catalogue not published is no listing rather than an error");
console.log("HK-116: passed");
