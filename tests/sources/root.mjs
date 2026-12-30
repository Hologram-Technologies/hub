// A catalogue's published listing is whole and every block is the κ it is filed by (HK-115).
//
//   node tests/sources/root.mjs <source dir>
//
// The dir is what tools/sources/read.mjs wrote: root.json and blocks/<hex>. The publish signs root.json, so this
// holds every block it reaches to its κ: the source, the listing, each page, and each page's claims naming that
// source. A block filed under another κ, a page the listing names but the dir lacks, or a claim from another source
// stops the publish.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { CLAIM, LISTING, SOURCE, read } from "../../tools/sources/claim.mjs";

const dir = process.argv[2];
if (!dir) { console.error("usage: node tests/sources/root.mjs <source dir>"); process.exit(64); }
const root = JSON.parse(await readFile(join(dir, "root.json"), "utf8"));
assert.equal(root.format, "hologram.index.source-root/1");
const files = new Set(await readdir(join(dir, "blocks")));
const get = async (kappa) => {
  assert.match(kappa, /^blake3:[0-9a-f]{64}$/, `${kappa} is a κ label`);
  const hex = kappa.slice("blake3:".length);
  assert.ok(files.has(hex), `the dir holds ${kappa}`);
  return read(kappa, await readFile(join(dir, "blocks", hex)));
};
const source = await get(root.source);
assert.equal(source.kind, SOURCE);
const listing = await get(root.listing);
assert.equal(listing.kind, LISTING); assert.equal(listing.source, root.source); assert.equal(listing.claims, root.models);
let claims = 0, last = "";
assert.equal(listing.counts.length, listing.pages.length); assert.equal(listing.firsts.length, listing.pages.length);
for (const [i, page] of listing.pages.entries()) {
  const p = await get(page);
  assert.equal(p.kind, `${LISTING}#page`);
  assert.equal(p.claims.length, listing.counts[i], "the listing says how many claims each page holds");
  assert.equal(p.claims[0].model, listing.firsts[i], "and the model each page starts with");
  for (const c of p.claims) {
    assert.equal(c.kind, CLAIM); assert.equal(c.source, root.source, "every claim is the listing's own source's");
    const key = `${c.model.toLowerCase()}\u0000${c.model}\u0000${c.path ?? ""}`;
    assert.ok(key > last, `claims are in one order, each once: ${c.model}`);
    last = key; claims += 1;
  }
}
assert.equal(claims, root.models, "the listing holds as many claims as its root says");
assert.equal(files.size, listing.pages.length + 2, "the dir holds the source, the listing and its pages, and nothing else");
console.log(`ok - ${root.catalogue}: ${source.name}, ${claims} claims in ${listing.pages.length} pages, every block its κ`);
