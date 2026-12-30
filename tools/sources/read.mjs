// Reads one catalogue's whole listing and writes it as κ objects (HK-115).
//
//   node tools/sources/read.mjs <catalogue> <out dir> [--pages N]
//
// Pages are read one after another with a pause between them, as a polite reader would; a page that fails is asked
// again with a longer pause, and a listing is written only when every page was read, so a partial listing is never
// published as if it were the catalogue. The out dir gets one file per block, named by its κ (blocks/<hex>), and
// root.json naming the source and listing κ: the publish step signs root.json, and every block is checked by its κ
// when read.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CATALOGUES } from "./catalogues.mjs";
import { claim, listing, source } from "./claim.mjs";

// A catalogue that caps how far one listing may be paged is read as several slices (orders, ends) that together cover
// it. The slices overlap; their claims are one set, and the listing is named by that set, so the overlap costs nothing.
// A catalogue that must be read whole says so, and a union short of the total it stated is refused rather than
// published as the catalogue.
export async function readAll(cat, options = {}) {
  if (!cat.slices) return readSlice(cat, options);
  const claims = [];
  let total = null;
  for (const slice of cat.slices) {
    const got = await readSlice({ ...cat, page: (n, next) => cat.page(n, next, slice) }, options);
    claims.push(...got.claims);
    total = got.total ?? total;
  }
  if (cat.whole && total !== null && new Set(claims.map((c) => c.model)).size < total) {
    throw Object.assign(new Error(`${cat.source.name}: the slices hold ${new Set(claims.map((c) => c.model)).size} of the ${total} it states`), { code: "index.short" });
  }
  return { claims, total };
}

async function readSlice(cat, { fetchImpl = fetch, pause = 300, limit = Infinity, log = () => {} } = {}) {
  const claims = [];
  let total = null, next = null;
  for (let n = 1; n <= Math.min(limit, cat.pages ?? Infinity); n += 1) {
    let page = null;
    for (let attempt = 0; attempt < 5 && page === null; attempt += 1) {
      if (attempt) await new Promise((d) => setTimeout(d, pause * 10 * 2 ** attempt));
      try {
        const r = await fetchImpl(cat.page(n, next), { headers: { "user-agent": "holohub-indexer", accept: cat.text ? "text/html" : "application/json", ...cat.headers?.() }, signal: AbortSignal.timeout(30_000) });
        if (r.ok) page = cat.read(cat.text ? await r.text() : await r.json(), n);
      } catch { page = null; }
    }
    if (page === null) throw Object.assign(new Error(`page ${n} of ${cat.source.name} could not be read`), { code: "index.page" });
    total ??= page.total;
    claims.push(...page.claims);
    if (n % 200 === 0) log(`${cat.source.name}: ${claims.length} of ${total ?? "?"} after ${n} pages`);
    // A catalogue ends its listing in one of three ways: one page holds it all, a cursor runs out, or the pages
    // reach the total it stated.
    if (page.last === true || page.claims.length === 0) break;
    if ("next" in page) { if (!page.next) break; next = page.next; }
    else if (total !== null && n * cat.perPage >= total) break;
    await new Promise((d) => setTimeout(d, pause));
  }
  return { claims, total };
}

export async function write(name, out, { claims, total }, { read = new Date().toISOString().slice(0, 10) } = {}) {
  const cat = CATALOGUES[name];
  const src = source(cat.source);
  const seen = new Set(), unique = [];
  for (const c of claims) if (!seen.has(c.model)) { seen.add(c.model); unique.push(claim(src.kappa, c)); }
  const list = listing(src.kappa, unique, { read });
  // A listing's dir holds its own blocks and nothing else, so one written over an older one starts empty.
  await rm(join(out, "blocks"), { recursive: true, force: true });
  await mkdir(join(out, "blocks"), { recursive: true });
  for (const [kappa, block] of [[src.kappa, src.block], ...list.blocks]) await writeFile(join(out, "blocks", kappa.slice("blake3:".length)), block);
  const root = { format: "hologram.index.source-root/1", catalogue: name, source: src.kappa, listing: list.kappa, models: unique.length, stated: total, read };
  await writeFile(join(out, "root.json"), `${JSON.stringify(root)}\n`);
  return root;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  const [name, out, flag, pages] = process.argv.slice(2);
  if (!CATALOGUES[name] || !out) { console.error(`usage: node tools/sources/read.mjs <${Object.keys(CATALOGUES).join("|")}> <out dir> [--pages N]`); process.exit(64); }
  const got = await readAll(CATALOGUES[name], { limit: flag === "--pages" ? Number(pages) : Infinity, log: console.log });
  const root = await write(name, out, got);
  console.log(`${name}: ${root.models} models listed (the catalogue states ${root.stated ?? "no total"}), listing ${root.listing}`);
}
