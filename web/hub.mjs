// The hub's renderer. It decides nothing about the hub: every label, route,
// link, facet, sort and command comes from the proved kernel, which serves each
// screen from `app/src/Site.lex.tex`. This file loads that kernel's holo,
// checks it, asks it for screens, reads the catalog, and draws. The markup and
// classes are holohub.io's, so the two sites look and behave alike.

import { load } from "./app/vendor/prism-code/src/browser.mjs";
import { blake3Hex } from "./app/vendor/prism-code/src/blake3.mjs";
import { PIECE_LEN, Refused, browserPool, decodeTable, foldTable, verifiedFetch } from "./pieces.mjs";
import { verifyBundle } from "./sigstore.mjs";
import { openBrowse } from "./browse.mjs";
import { deviceStore } from "./kept.mjs";
import { shortCount } from "./count.mjs";
import { ICON, LOGO, art } from "./icons.mjs";
import { openSources } from "./sources.mjs";
import { loading } from "./mark.mjs";
import { found, skillOf, skillsIn } from "./skill.mjs";
import { swarmKeyOf } from "./swarmkey.mjs";
import { isBlake3Label, isUorLabel, uorDigestHex, uorShardOf } from "./uorkey.mjs";

const root = new URL(".", import.meta.url);
const html = document.documentElement;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fill = (t, vars) => String(t).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const marked = (svg, attrs) => svg.replace('class="i"', `class="i ${attrs}"`);

// ---------------------------------------------------------------- the kernel
let kernel, chrome;
const screens = {};
const decoder = new TextDecoder();

async function boot() {
  kernel = await load(new URL("app/app.holo", root).href);
  if (!kernel.identities.verified) throw new Error("the kernel's holo failed its identity check");
  const routes = ["chrome", "home", "models", "model", "docs", "spaces", "buckets", "compute"];
  for (const [i, name] of routes.entries()) screens[name] = JSON.parse(decoder.decode(await kernel.dispatch(new Uint8Array([3, i]))));
  chrome = screens.chrome;
  for (const [key, value] of chrome.look) html.style.setProperty(`--look-${key}`, value);
  drawChrome();
  addEventListener("popstate", route);
  document.addEventListener("click", onClick);
  await route();
  // The catalogue's roots, asked for while the reader is still on the first
  // screen, so the Models page has them when it is clicked.
  openRoll().catch(() => {});
  catalog().catch(() => {});
  // Every example the holo carries is replayed here, after first paint.
  const run = await kernel.acceptance();
  const status = $("#proof");
  status.classList.remove("wait");
  status.classList.toggle("bad", run.passed !== run.total);
  $("#proof-text").textContent = `${chrome.proof} · ${fill(chrome.proofDetail, run)}`;
}

// ---------------------------------------------------------------- numbers
const trim = (n) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ""));
// The source the roll's models come from. Named here rather than written out
// at the one place that asks it, so a reader can see what the page calls.
const HF_API = "https://huggingface.co";
// Every count on the site is written by one rule, which never says more than there is (web/count.mjs, HK-105).
const count = shortCount;
const params = (n) => (!n ? "" : n >= 1e12 ? `${trim(n / 1e12)}T` : n >= 1e9 ? `${trim(n / 1e9)}B` : n >= 1e6 ? `${Math.round(n / 1e6)}M` : `${Math.round(n / 1e3)}K`);
const context = (n) => (!n ? "" : n >= 1048576 ? `${trim(n / 1048576)}M` : `${Math.round(n / 1024)}K`);
const bytes = (n = 0) => (n >= 1e12 ? `${trim(n / 1e12)} TB` : n >= 1e9 ? `${trim(n / 1e9)} GB` : n >= 1e6 ? `${trim(n / 1e6)} MB` : n >= 1e3 ? `${trim(n / 1e3)} kB` : `${n} B`);
const month = (d) => (d ? new Date(d).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" }) : "");
const words = (s) => String(s ?? "").replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
// A facet's value is the one a link carries, which is Hugging Face's:
// `text-generation`, `en`. The page says it the way a reader would.
const LANGUAGE = new Intl.DisplayNames(["en"], { type: "language" });
const titled = (s) => String(s).replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bTo\b/g, "to");
// The name a reader knows a source by. The screen carries the pairs, so
// the page invents none: a kind it has no name for is shown as it is.
let sourceNames;
function sourceName(kind) {
  sourceNames ??= new Map(screens.models?.sourceNames ?? []);
  return sourceNames.get(kind) ?? kind;
}

function said(key, value) {
  if (key === "task") return titled(value);
  // A source is shown by the name a reader knows it by, not by the kind the
  // wire uses. A kind the screen has no name for is shown as it is.
  if (key === "sources") return sourceName(value);
  if (key === "languages") { try { return titled(LANGUAGE.of(value)); } catch { return value; } }
  return value;
}

// ---------------------------------------------------------------- data
// The browse list comes from the signed index, the same one an agent reads
// through the edge, so a model is listed here exactly when a tool can fetch
// it. The root names each shard by the hash of its bytes; a shard is drawn
// only when the bytes agree, judged by the kernel's accept rule (HK-10). The
// signature over the root is checked when the deploy left one, and the page
// says which of the two it is holding.
let catalogRequest;
let listing = { signed: false, rows: 0, shards: 0, rules: "" };
function catalog() {
  catalogRequest ??= readIndex();
  return catalogRequest;
}
const indexUrl = (path) => new URL(`data/index/${path}`, root);

// ------------------------------------------------------------ the catalogues
// The catalogues the hub reads by itself each night, published as κ listings beside the page (HK-116). Asked for
// once; a page served where none are published (the Pages mirror) has none, and says so when one is chosen.
let cataloguesRequest;
const catalogues = () => (cataloguesRequest ??= openSources(new URL("data/sources/", root)).catch(() => null));
// A Sources value that names a catalogue, and the catalogue it names.
const catalogueOf = (value) => Object.fromEntries(screens.models.catalogues ?? [])[value] ?? null;
// One claim as a card's row: a model the catalogue lists, nothing more, linking to where the catalogue shows it.
function fromClaim(c, value) {
  const org = c.model.slice(0, c.model.indexOf("/"));
  return {
    id: c.model, org, author: org, name: c.model.slice(org.length + 1), revision: null, at: c.at,
    manifest: null, sources: [value], files: 0, weightBytes: 0, gated: false, created: null, modified: null,
    task: null, library: null, license: null, languages: [], params: 0, likes: 0, downloads: 0, trending: 0,
    modality: null, arch: null, family: null, format: null, bucket: null, state: "listed",
  };
}
// One page of the chosen catalogues, one after another in each one's own order, or the models whose name begins with
// what was typed. Every block behind it was checked by its κ before a row is drawn.
async function catalogueRows(values, st, size) {
  const book = await catalogues();
  const open = [];
  for (const value of values) {
    const listing = book && await book.open(catalogueOf(value));
    if (listing) open.push([value, listing]);
  }
  if (st.q) {
    const rows = [];
    for (const [value, listing] of open) {
      if (rows.length >= size) break;
      rows.push(...(await listing.startingWith(st.q, size - rows.length)).map((c) => fromClaim(c, value)));
    }
    return { rows, total: rows.length, pages: 1, page: 1, missing: open.length < values.length };
  }
  const total = open.reduce((a, [, l]) => a + l.total, 0);
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(st.page, pages);
  let skip = (page - 1) * size;
  const rows = [];
  for (const [value, listing] of open) {
    if (rows.length >= size) break;
    if (skip >= listing.total) { skip -= listing.total; continue; }
    rows.push(...(await listing.slice(skip, size - rows.length)).map((c) => fromClaim(c, value)));
    skip = 0;
  }
  return { rows, total, pages, page, missing: open.length < values.length };
}

// ---------------------------------------------------------------- the swarm
// Models the swarm lists that this hub does not index. There are far more of
// them than the hub holds - about 300 MB of rows against the index's 263 KB -
// so they are never all loaded. They are sharded by the first two characters
// of the model's name and a search reads the one shard its query begins with,
// about 450 KB. A shard is used only when its bytes are the ones the root
// names, judged by the same accept rule the browse shards are (`HK-10`).
//
// None of it is checked by this hub and the page says so. A row here means
// the swarm listed it, nothing more.
const swarmUrl = (path) => new URL(`data/swarm/catalog/${path}`, root);
let swarmRequest;
const swarmShards = new Map();
function swarmCatalog() {
  swarmRequest ??= (async () => {
    try {
      const r = await fetch(swarmUrl("root.json"));
      if (!r.ok) return null;
      const json = await r.json();
      return json?.format === "hologram.hub.swarmcatalog/v1" ? json : null;
    } catch {
      return null;
    }
  })();
  return swarmRequest;
}


// One shard, checked against the root before a row of it is used, the same
// accept rule a browse shard goes through.
function swarmShard(shard) {
  if (!swarmShards.has(shard.path)) {
    swarmShards.set(shard.path, (async () => {
      const body = new Uint8Array(await (await fetch(swarmUrl(shard.path))).arrayBuffer());
      if (!(await addressed(body, shard.sha256))) throw new Error(`the swarm shard ${shard.path} does not match its root`);
      return JSON.parse(new TextDecoder().decode(body));
    })());
  }
  return swarmShards.get(shard.path);
}

// The most seeded page, read once. This is what a reader sees of the swarm
// before they have asked for anything, and it is about the size of this hub's
// own index shard rather than the whole 300 MB catalog.
async function swarmTop() {
  const cat = await swarmCatalog();
  if (!cat?.rank?.length) return [];
  return swarmShard(cat.rank[0]);
}

// The shard a query belongs to. `swarmKeyOf` is the builder's own filing
// rule, imported rather than restated: a shard is only worth reading if it is
// the one the row was written to, and two spellings of the rule would lose
// rows silently.
async function swarmByName(query) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const cat = await swarmCatalog();
  const shard = (cat?.name ?? []).find((x) => x.prefix === swarmKeyOf(q));
  return shard ? swarmShard(shard) : [];
}

// ------------------------------------------------------- canonical addresses
// The canonical UOR address of a model's files, and the address of every
// tensor inside them.
//
// Every address the hub carried before this came from Hugging Face, which made
// Hugging Face the only party able to say what a file's bytes should hash to.
// `uor-addr` publishes a canonical form per format and mints `blake3:<64hex>`
// from it, under which two files that decode to the same logical content --
// modulo metadata-key order, tensor order and tensor-data layout -- address
// alike. A tensor's address is the BLAKE3 of that tensor's own data region,
// which is why the table below can offer to check one: ranged reads of that
// tensor are enough, and the verdict is the kernel's, not this page's.
const uorUrl = (path) => new URL(`data/uor/${path}`, root);
let uorRootRequest;
const uorShards = new Map();

function uorRoot() {
  uorRootRequest ??= fetch(uorUrl("root.json")).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return uorRootRequest;
}

// One shard, judged against the root by the kernel's accept rule before a row
// of it is drawn, exactly as a browse shard is.
function uorShard(manifest, path) {
  if (!uorShards.has(path)) {
    uorShards.set(path, (async () => {
      const named = (manifest.shards ?? []).find((x) => x.path === path);
      if (!named) return [];
      const body = new Uint8Array(await (await fetch(uorUrl(path))).arrayBuffer());
      if (!(await addressed(body, named.sha256))) throw new Error(`the address shard ${path} does not match the root`);
      return JSON.parse(new TextDecoder().decode(body));
    })());
  }
  return uorShards.get(path);
}

// The addressed files of one release. One shard is read: the one
// `web/uorkey.mjs` files this repository's rows under, which is the builder's
// own rule imported rather than restated, so a row cannot be filed where the
// page will not look.
async function uorFiles(repo, revision) {
  const manifest = await uorRoot();
  if (!manifest?.shards?.length) return { manifest: null, files: [] };
  const rows = await uorShard(manifest, await uorShardOf(repo, manifest.shardBits));
  const files = rows.filter((r) => r.repo.toLowerCase() === repo.toLowerCase()
    && (!revision || r.revision === revision) && isUorLabel(r.label));
  return { manifest, files };
}

// One tensor's bytes, from the place the row says they were addressed at, and
// the kernel's answer about them.
//
// The bytes come through web/pieces.mjs: in 1 MiB pieces, several requests at
// once, hashed on Web Workers, each piece checked against the tensor's
// published piece table as it arrives and refused if it does not match (the
// kernel's piece rule, HK-39 to HK-42, transcribed). A tensor of one piece,
// or one whose table is not published, is checked whole at the end instead.
// Only partial answers are read: a host that ignores `Range` would send the
// whole weight file, which is gigabytes.
//
// The verdict is still the kernel's accept rule, over the BLAKE3 of the bytes
// this page received: the pieces' own chaining values, folded, which is the
// one-shot hash by BLAKE3's construction. Nothing here compares an address.
let piecePool;
async function pieceTable(address) {
  try {
    const response = await fetch(uorUrl(`pieces/${uorDigestHex(address)}`));
    return response.ok ? [decodeTable(await response.arrayBuffer())] : [];
  } catch {
    return [];
  }
}

async function deriveTensor(row, tensor, onProgress) {
  if (!isBlake3Label(tensor.address)) return { reached: false };
  const stats = {};
  try {
    piecePool ??= browserPool({ max: 8 });
    const pool = await piecePool;
    const tables = tensor.length > PIECE_LEN ? await pieceTable(tensor.address) : [];
    const observed = [];
    let done = 0;
    await verifiedFetch({
      kappa: tensor.address,
      length: tensor.length,
      // An ONNX tensor names the file it lies in and its offset there (HK-52).
      sources: [{ url: `${row.resolve}${tensor.file ?? row.path}`, offset: tensor.offset ?? tensor.begin }],
      tables,
      pool,
      observed,
      stats,
      onPiece: (_, bytes) => onProgress?.((done += bytes.length)),
    });
    const digest = observed.length === 1 ? observed[0] : foldTable(observed, pool.parent);
    return { reached: true, accepted: await accepts(digest, uorDigestHex(tensor.address), tensor.length) };
  } catch (error) {
    // Bytes that arrived and did not match are a refusal: a piece the table
    // refused, or a whole tensor whose pieces did not fold to its address. A
    // host that never sent the bytes is no answer at all.
    return error instanceof Refused && (error.piece !== null || (stats.fetched ?? 0) >= tensor.length)
      ? { reached: true, accepted: false }
      : { reached: false };
  }
}

async function readIndex() {
  // Five fetches, and only one of them depends on another: the shards need
  // the root to know their names. They used to run one after the other, so a
  // models page waited for the sum of them. Measured 2026-11-15 from Node
  // against the published site, warmed and repeated: 1,063 ms then 406 ms
  // serial, against 338 ms then 245 ms started together.
  //
  // Each carries its own catch, because a fetch begun before it is awaited
  // would otherwise reject with nobody listening.
  const bundleSoon = fetch(indexUrl("index.sigstore.json")).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const swarmSoon = swarmTop().catch(() => []);
  const facesSoon = fetch(new URL("data/avatars/index.json", root)).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

  const bytes = new Uint8Array(await (await fetch(indexUrl("root.json"))).arrayBuffer());
  const rootJson = JSON.parse(new TextDecoder().decode(bytes));
  listing.rules = rootJson.rules ?? "";
  // The shards together rather than in turn, and each still judged against
  // the signed root before a row of it is kept.
  const perShard = await Promise.all((rootJson.browse ?? []).map(async (shard) => {
    const body = new Uint8Array(await (await fetch(indexUrl(shard.path))).arrayBuffer());
    if (!(await addressed(body, shard.sha256))) throw new Error(`the index shard ${shard.path} does not match the signed root`);
    return JSON.parse(new TextDecoder().decode(body));
  }));
  const rows = perShard.flat();
  listing.shards = perShard.length;
  listing.signed = await indexSigned(bytes, await bundleSoon);
  // Counted before the swarm is merged: this is what the signed root covers,
  // and the pill that reports it would otherwise claim rows no signature
  // stands behind.
  listing.rows = rows.length;
  // Pirate Face's most seeded, merged in as ordinary rows. A release this hub
  // has indexed wins: its row is the one with addresses and signatures behind
  // it, and the swarm's copy of the same id would say less.
  await mergeSwarm(rows, await swarmSoon);
  const faces = await facesSoon;
  for (const m of rows) {
    m.avatar = faces[m.org] ?? null;
    dress(m);
  }
  return rows;
}

// Rows the swarm lists, added to the hub's own. Returns how many were new, so
// a caller can tell whether anything changed and avoid a redraw that would
// move the page under someone's cursor.
const swarmSeen = new Set();
async function mergeSwarm(rows, found) {
  const known = new Set(rows.map((m) => m.id.toLowerCase()));
  let added = 0;
  for (const m of found) {
    const key = m.id.toLowerCase();
    if (known.has(key) || swarmSeen.has(key)) continue;
    swarmSeen.add(key);
    rows.push(m);
    added += 1;
  }
  return added;
}

// What `catalog()` does to every row after loading. A shard read later must
// go through the same thing, or a row added by a search would be missing the
// fields the card and the sorts read.
function dress(m) {
  const s = screens.models;
  const label = Object.fromEntries(s.statuses);
  const now = Date.now();
  m.likes = m.observed?.likes ?? 0;
  m.downloads = m.observed?.downloads ?? 0;
  m.status = label[m.state] ?? label.pending;
  const age = m.created ? (now - Date.parse(m.created)) / 864e5 : Infinity;
  m.recency = s.recency.filter(([, days]) => age <= days).map(([l]) => l);
  m.isNew = age <= s.newDays;
  return m;
}

// The whole roll, read a page at a time. The index's browse shards are the
// addressed models and fit in memory; the roll is every model Hugging Face has
// ever listed and does not, so when it is published the catalogue comes from
// there instead and the interface asks for one page at a time.
//
// A roll row knows less than an addressed one, and the difference is shown
// rather than smoothed over: no manifest, no sources, and the status is
// Unverified, because knowing a model exists is not the same as having
// checked a byte of it.
let rollSource;
async function openRoll() {
  if (rollSource !== undefined) return rollSource;
  rollSource = null;
  try {
    const index = await openBrowse(new URL("data/browse/", root).href, deviceStore);
    if (index) rollSource = index;
  } catch {
    // No roll published, or it could not be read: the addressed index below
    // is the catalogue, which is what every deploy before this one shipped.
  }
  return rollSource;
}

// A roll row as the cards and the filters want it. The dictionaries turn the
// numbers back into the words the panel shows.
function fromRoll(r, index, faces, s, now) {
  // A roll row: id, revision, created, first seen, last seen, state, browse.
  const [id, revision, created, , , , b] = r;
  const d = index.dictionaries;
  const F = index.field;
  const at = (name, dict) => (b?.[F[name]] == null ? null : dict[b[F[name]]] ?? null);
  const day = (n) => (n == null ? null : new Date(n * 864e5).toISOString().slice(0, 10));
  const org = id.slice(0, id.indexOf("/"));
  const createdAt = new Date(created * 1000).toISOString().slice(0, 10);
  const age = (now - created * 1000) / 864e5;
  return {
    id, org, author: org, name: id.slice(org.length + 1), revision,
    manifest: null, sources: [], files: 0, weightBytes: 0, gated: false,
    created: createdAt,
    modified: day(b?.[F.modified]) ?? createdAt,
    task: at("task", d.task),
    library: at("library", d.library),
    license: at("license", d.license),
    languages: (b?.[F.languages] ?? []).map((v) => d.language[v]).filter(Boolean),
    params: b?.[F.parameters] ?? 0,
    likes: b?.[F.likes] ?? 0,
    downloads: b?.[F.downloads] ?? 0,
    trending: b?.[F.trending] ?? 0,
    // Every facet the roll does not carry is absent rather than guessed.
    modality: null, arch: null, family: null, format: null, bucket: null,
    state: "skipped",
    status: Object.fromEntries(s.statuses).skipped ?? "Unverified",
    avatar: faces[org] ?? null,
    isNew: age <= s.newDays,
    recency: s.recency.filter(([, days]) => age <= days).map(([l]) => l),
    observed: { source: "https://huggingface.co", downloads: b?.[F.downloads] ?? 0, likes: b?.[F.likes] ?? 0 },
  };
}

// The kernel's accept rule over a digest already taken, and the one place the
// request is built. The rule does not care which hash produced the thirty-two
// bytes it is given -- it compares them, and the size -- so the axis is the
// caller's business and the comparison is never the caller's.
async function accepts(observed, expected, length) {
  if (!/^[0-9a-f]{64}$/.test(expected ?? "")) return false;
  const request = new Uint8Array(81);
  request.set([2]); request.set(hex(expected), 1); request.set(observed, 33);
  request.set(u64(length), 65); request.set(u64(length), 73);
  return (await kernel.dispatch(request))[0] === 20;
}

// The kernel decides whether these are the addressed bytes, the same rule a
// download goes through. A shard is named by SHA-256, which is what the signed
// roots carry.
async function addressed(body, expected) {
  return accepts(new Uint8Array(await crypto.subtle.digest("SHA-256", body)), expected, body.length);
}

// The signature over the root, checked the way a model's manifest is: the
// pinned Sigstore roots from screen 3, then the kernel's trust rule.
async function indexSigned(bytes, bundle) {
  const t = screens.model.trust;
  if (!bundle) return false;
  const facts = await verifyBundle(bundle, bytes, { ...t.policy, predicateType: t.policy.indexPredicateType }).catch(() => null);
  const request = new Uint8Array(11);
  request[0] = 5;
  request[1] = 1;
  CHECKS.forEach((c, i) => { request[2 + i] = facts?.[c] ? 1 : 0; });
  request[9] = 1;
  request[10] = 0;
  return (await kernel.dispatch(request))[0] === 1;
}

// A model outside the copied catalog, from the hub's own API, in the catalog's shape.
function fromApi(row) {
  const [org, name] = row.id.split("/");
  const h = row.hologram ?? {};
  return {
    id: row.id, org, name, likes: row.likes ?? 0, downloads: row.downloads ?? 0, created: row.createdAt,
    task: row.pipeline_tag, library: row.library_name, license: (row.tags ?? []).find((t) => t.startsWith("license:"))?.slice(8),
    params: h.parameters, context: h.context, sources: h.sources ?? [], manifest: h.manifest, files: h.files,
    weightBytes: h.weight_bytes, revision: row.sha, gated: row.gated, state: (h.files ?? 0) > 0 ? "addressed" : "pending",
  };
}
const verified = (m) => m.state === "addressed";
const statusLabel = (m) => Object.fromEntries(screens.models.statuses)[m.state] ?? "";

// ---------------------------------------------------------------- routing
const href = (path) => new URL(path, root).pathname;
function path() {
  const base = root.pathname;
  return location.pathname.startsWith(base) ? location.pathname.slice(base.length) : "";
}
function go(to) {
  history.pushState(null, "", to);
  route();
  scrollTo(0, 0);
}
function onClick(event) {
  const a = event.target.closest("a[data-in]");
  if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    closeMenus();
    go(a.getAttribute("href"));
    return;
  }
  const allSources = event.target.closest("[data-all-sources]");
  if (allSources) {
    const strip = allSources.closest(".works");
    for (const li of strip.querySelectorAll("li[hidden]")) li.hidden = false;
    allSources.parentElement.remove();
    return;
  }
  const agents = event.target.closest("[data-agents]");
  if (agents) {
    const box = agents.closest(".bucket-hero").querySelector(".agent-box");
    box.hidden = !box.hidden;
    agents.setAttribute("aria-expanded", String(!box.hidden));
    return;
  }
  if (event.target.closest("#find")) {
    const q = document.getElementById("q");
    q?.closest(".results")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    q?.focus({ preventScroll: true });
    return;
  }
  const opens = event.target.closest("[data-sheet]");
  if (opens) { document.getElementById(opens.dataset.sheet)?.showModal(); return; }
  if (event.target.closest("[data-close]") || event.target.matches?.("dialog.sheet")) { event.target.closest("dialog")?.close(); return; }
  const copy = event.target.closest("[data-copy]");
  if (copy) {
    navigator.clipboard?.writeText(copy.dataset.copy);
    copy.classList.add("copied");
    const icon = copy.querySelector(".i:last-child");
    const was = icon?.outerHTML;
    icon?.replaceWith(document.createRange().createContextualFragment(ICON.check));
    setTimeout(() => {
      copy.classList.remove("copied");
      if (was) copy.querySelector(".i:last-child")?.replaceWith(document.createRange().createContextualFragment(was));
    }, 1300);
  }
}
// Which turn of the router a page was drawn for, so a page whose data comes
// back after the reader has moved on does not draw over where they went.
let routing = 0;
let shownPath = null;
async function route() {
  const parts = path().replace(/\/+$/, "").split("/").filter(Boolean);
  const main = $("#main");
  let section = parts[0] ?? "";
  html.dataset.page = parts.length ? "page" : "landing";
  main.className = "";
  // The page a click leaves is gone at once, and the header says where the
  // reader now is: the last page's content must never sit under the next
  // page's layout while its data is on the way.
  routing += 1;
  if (shownPath !== null && shownPath !== path()) main.innerHTML = "";
  shownPath = path();
  const mark = (now) => {
    html.dataset.section = now;
    for (const a of $$(".top-nav a")) {
      if (a.dataset.section === now) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
  };
  mark(section);
  // A page whose data is still on the way shows the H mark rather than an empty page, but only after a moment, so a
  // page drawn at once never flashes it.
  const mine = routing;
  const wait = setTimeout(() => { if (mine === routing && !main.childElementCount) main.innerHTML = loading("Loading"); }, 180);
  try {
    if (!parts.length) await drawHome(main);
    else if (section === "models" && parts.length === 1) await drawModels(main);
    else if (section === "models" && parts.length >= 3) await drawModel(main, `${parts[1]}/${parts[2]}`);
    else if (section === "docs") drawDocs(main);
    else if (section === "spaces") await drawSpaces(main);
    else if (section === "compute") await drawCompute(main);
    else if (section === "buckets" && parts.length === 1) drawBuckets(main);
    else if (section === "buckets" && parts.length === 2) await drawNamespace(main, parts[1]);
    else if (section === "buckets") await drawBucket(main, parts[1], parts[2], parts[3] === "tree" ? parts.slice(4).join("/") : "");
    else { section = ""; html.dataset.page = "landing"; await drawHome(main); }
  } catch (error) {
    main.innerHTML = `<section class="panel note-panel">${esc(error.message)}</section>`;
  } finally {
    clearTimeout(wait);
  }
  mark(section);
}

// ---------------------------------------------------------------- search
// The header's box. Hugging Face's own opens a panel under the bar and
// answers from a server in about half a second (measured 2026-11-16: 597,
// 492, 464 ms). This answers from the page, because the index it reads is
// built for exactly this: `data/browse/search/quick/<bucket>.bin` holds the
// most trending names whose words fall in that bucket, so the first two
// characters cost one fetch and every keystroke after them costs nothing.
//
// A query the head of the catalogue cannot fill is handed to the full search,
// which reads the whole index and takes about a second. The panel says which
// of the two it is doing rather than leaving a reader to wonder, the way the
// Models page says "Looking through the catalogue" for the same wait.
let searchRows = [];
let searchAt = -1;
let searchSeq = 0;
let spacesForSearch;
// The owners' own marks, from the file the browse page already reads. A
// panel row without one falls back to the owner's initials, like every
// other card on the site.
let searchFaces = {};
fetch(new URL("data/avatars/index.json", root)).then((r) => (r.ok ? r.json() : {})).then((f) => { searchFaces = f; }).catch(() => {});

function wireSearch(s) {
  const panel = $("#search-panel");
  const box = $("#search-input");
  const open = $("#search-open");
  const results = $("#search-results");

  const show = (on) => {
    panel.hidden = !on;
    open.setAttribute("aria-expanded", String(on));
    html.classList.toggle("searching", on);
    if (on) { box.focus(); box.select(); } else { searchRows = []; searchAt = -1; }
  };
  open.addEventListener("click", () => show(true));
  panel.addEventListener("mousedown", (e) => { if (e.target === panel) show(false); });
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); show(panel.hidden); return; }
    if (!panel.hidden && e.key === "Escape") { e.preventDefault(); show(false); }
  });

  // Only the model rows move the selection; the section headings and the
  // "view all" row are drawn in the same list, so the index is over the rows
  // that can actually be opened.
  const mark = () => {
    for (const [i, el] of [...results.querySelectorAll("[data-go]")].entries()) {
      el.classList.toggle("on", i === searchAt);
      if (i === searchAt) el.scrollIntoView({ block: "nearest" });
    }
  };
  box.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
    const go = [...results.querySelectorAll("[data-go]")];
    if (!go.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      (go[Math.max(0, searchAt)] ?? go[0]).click();
      return;
    }
    e.preventDefault();
    searchAt = e.key === "ArrowDown"
      ? (searchAt + 1) % go.length
      : (searchAt <= 0 ? go.length : searchAt) - 1;
    mark();
  });
  results.addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) show(false);
  });

  let timer;
  box.addEventListener("input", () => {
    clearTimeout(timer);
    // The head of the catalogue answers in the page, so there is nothing to
    // debounce for; the wait only exists for the deeper read behind it.
    timer = setTimeout(() => drawSuggestions(s, box.value.trim(), results, mark), 90);
  });
}

// Drawn in two passes: what the page already holds, immediately, and then the
// full search if the first pass did not fill the panel. `seq` drops a slow
// second pass whose query the visitor has already typed past.
async function drawSuggestions(s, q, results, mark) {
  const seq = ++searchSeq;
  searchAt = -1;
  if (!q) { results.innerHTML = ""; searchRows = []; return; }

  const spaces = await spacesFor(q);
  const stored = await storageFor(q);
  const index = await openRoll();
  let models = [];
  let complete = true;
  if (index?.suggest) {
    results.innerHTML = section(s.models, [], s.looking);
    const head = await index.suggest(q);
    if (seq !== searchSeq) return;
    models = head.rows;
    complete = head.complete;
  }
  paint(s, q, models, spaces, stored, results, complete ? "" : s.deeper);
  mark();
  if (complete || !index) return;

  // The head did not fill it. The full index does, at about a second, and the
  // panel has said so since the line above.
  try {
    const page = await index.page({ sort: "trending", q, page: 1 });
    if (seq !== searchSeq) return;
    const more = page.rows.map((r) => r[0]).filter((id) => !models.includes(id));
    paint(s, q, [...models, ...more].slice(0, 6), spaces, stored, results, "");
    mark();
  } catch {
    if (seq === searchSeq) paint(s, q, models, spaces, stored, results, "");
  }
}

// The Spaces this hub ships are twelve rows in a file the Spaces screen
// already reads, so they are matched here rather than indexed.
async function spacesFor(q) {
  spacesForSearch ??= fetch(new URL("data/spaces.json", root)).then((r) => r.json()).catch(() => ({ spaces: [] }));
  const { spaces = [] } = await spacesForSearch;
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return spaces.filter((a) => terms.every((t) => `${a.name} ${a.id} ${a.task ?? ""}`.toLowerCase().includes(t))).slice(0, 3);
}

// The public buckets of the namespaces the storage page features, and the skills in the ones the hub keeps, read
// once: a bucket is found by its name and a skill by the name of its folder (HK-95).
let storageForSearch;
async function storageFor(q) {
  storageForSearch ??= (async () => {
    const b = screens.buckets;
    const buckets = (await Promise.all(b.featured.map(async (ns) => {
      try {
        const r = await fetch(bucketApi(encodeURIComponent(ns)), { signal: AbortSignal.timeout(30000) });
        return r.ok ? (await r.json()).map((row) => ({ ...row, source: sourceOf(r), text: row.id })) : [];
      } catch { return []; }
    }))).flat();
    const skills = (await Promise.all(buckets.filter((row) => row.source === "hub" && (row.totalFiles ?? 0) <= SKILL_SCAN).map(async (row) => {
      try {
        const r = await fetch(bucketApi(`${encPath(row.id)}/tree?recursive=true`), { signal: AbortSignal.timeout(30000) });
        return r.ok ? skillsIn(await r.json()).map((folder) => ({ bucket: row.id, folder, text: folder.split("/").pop() })) : [];
      } catch { return []; }
    }))).flat();
    return { buckets, skills };
  })();
  const { buckets, skills } = await storageForSearch;
  return { buckets: found(buckets, q, 3), skills: found(skills, q, 4) };
}

const section = (title, rows, note = "") =>
  `<div class="search-group"><h2>${esc(title)}</h2>${note ? `<p class="search-note">${esc(note)}</p>` : ""}${rows.join("")}</div>`;

function paint(s, q, models, spaces, stored, results, note) {
  searchRows = [...models, ...spaces.map((a) => a.id), ...stored.buckets.map((b) => b.id), ...stored.skills.map((k) => k.folder)];
  const bucketRows = stored.buckets.map((b) => `<a class="search-row" role="option" data-go data-in href="${href(`buckets/${encPath(b.id)}/`)}">${ICON.bucket}<span class="who">${esc(b.id.split("/")[0])}/</span><span class="what">${esc(b.id.split("/").slice(1).join("/"))}</span><span class="tag">${esc(bytes(b.size))}</span></a>`);
  const skillRows = stored.skills.map((k) => `<a class="search-row" role="option" data-go data-in href="${href(`buckets/${encPath(k.bucket)}/tree/${encPath(k.folder)}`)}">${ICON.file}<span class="what">${esc(k.text)}</span><span class="tag">${esc(k.bucket)}</span></a>`);
  const modelRows = models.map((id) => {
    const [owner, name] = id.includes("/") ? [id.slice(0, id.indexOf("/")), id.slice(id.indexOf("/") + 1)] : ["", id];
    return `<a class="search-row" role="option" data-go data-in href="${href(`models/${id}/`)}">${avatar({ org: owner, avatar: searchFaces[owner] ?? null }, "avatar small")}<span class="who">${esc(owner)}${owner ? "/" : ""}</span><span class="what">${esc(name)}</span></a>`;
  });
  const spaceRows = spaces.map((a) => `<a class="search-row" role="option" data-go data-in href="${href("spaces/")}">${art(a.root || a.id)}<span class="what">${esc(a.name)}</span><span class="tag">${esc(a.task ?? "")}</span></a>`);
  const all = `<a class="search-all" data-go data-in href="${href(`models/?${encodeURIComponent(screens.models.searchParam)}=${encodeURIComponent(q)}`)}">${esc(fill(s.all, { q }))}${ICON.right}</a>`;
  const parts = [];
  if (modelRows.length || note) parts.push(section(s.models, modelRows, note));
  if (bucketRows.length) parts.push(section(s.storage, bucketRows));
  if (skillRows.length) parts.push(section(s.skills, skillRows));
  if (spaceRows.length) parts.push(section(s.spaces, spaceRows));
  if (!modelRows.length && !spaceRows.length && !bucketRows.length && !skillRows.length && !note) parts.push(`<p class="search-note">${esc(s.empty)}</p>`);
  results.innerHTML = parts.join("") + all;
}

// ---------------------------------------------------------------- chrome
const ROUTE_PATH = { 1: "", 2: "models/", 3: "models/", 4: "docs/", 5: "spaces/", 6: "buckets/", 7: "compute/" };
// The switch carries all three marks and CSS draws the one in use.
const forTheme = (icon, mode) => ICON[icon].replace('class="i"', `class="i" data-for="${mode}"`);
function drawChrome() {
  // The footer says what the page proved, and links to the proof itself.
  $("#proof").href = href(chrome.proofHref);
  $("#proof-text").textContent = chrome.proof;
  const nav = chrome.nav.map((n) => {
    const icon = ICON[n.icon] ?? "";
    if (n.route === undefined) return `<a href="${esc(n.href)}">${esc(n.label)}${icon}</a>`;
    const to = ROUTE_PATH[n.route];
    return `<a data-in data-section="${esc(to.replace(/\/$/, ""))}" href="${href(to)}">${esc(n.label)}${icon}</a>`;
  }).join("");
  const modes = chrome.themes.map(([key, label, ic]) => `<button type="button" class="mode" role="radio" aria-checked="false" data-theme-mode="${esc(key)}">${ICON[ic]}<span>${esc(label)}</span></button>`).join("");
  const lockup = (tone, cls) => `<img class="mark ${cls}" src="logos/Hologram_Logomark_${tone}.svg" alt="" width="32" height="32" /><img class="word ${cls}" src="logos/HoloHub_Wordmark_${tone}.svg" alt="${esc(chrome.brand)}" width="171" height="16" />`;
  const p = chrome.photos;
  const s = chrome.search;
  // The chip says what this visitor would actually press.
  const mac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
  $("#chrome").innerHTML = `
    <a class="brand" data-in href="${href("")}" aria-label="${esc(chrome.brand)}">${lockup("White", "on-dark")}${lockup("Black", "on-light")}</a>
    <div class="search-slot">
      <button type="button" class="search-open" id="search-open" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(s.label)}">
        ${ICON.search}<span class="say">${esc(s.placeholder)}</span><kbd>${esc(mac ? s.hintMac : s.hint)}</kbd>
      </button>
    </div>
    <div class="search-panel" id="search-panel" role="dialog" aria-modal="true" aria-label="${esc(s.label)}" hidden>
      <div class="search-sheet">
        <label class="field search-field">${ICON.search}<input id="search-input" type="search" autocomplete="off" spellcheck="false" enterkeyhint="search"
          placeholder="${esc(s.placeholder)}" aria-label="${esc(s.label)}" aria-controls="search-results" role="combobox" aria-expanded="true" aria-autocomplete="list" />
          <kbd>${esc(s.close)}</kbd></label>
        <div class="search-results" id="search-results" role="listbox" aria-label="${esc(s.label)}"></div>
        <div class="search-feet"><span><kbd>↑</kbd><kbd>↓</kbd> ${esc(s.navigate)}</span><span><kbd>↵</kbd> ${esc(s.select)}</span></div>
      </div>
    </div>
    <div class="top-end">
      <div class="top-menu" id="top-menu">
        <nav class="top-nav" aria-label="Sections">${nav}</nav>
        <div class="top-tools">
          <div class="appearance">
            <button type="button" id="theme-button" aria-haspopup="menu" aria-expanded="false" aria-controls="theme-menu" aria-label="${esc(chrome.theme)}" title="${esc(chrome.theme)}">${forTheme("image", "immersive")}${forTheme("moon", "dark")}${forTheme("sun", "light")}</button>
            <div class="menu theme-panel" id="theme-menu" role="menu" aria-label="${esc(chrome.theme)}" hidden>
              <h3 class="panel-head">${esc(chrome.theme)}</h3>
              <div class="seg" role="radiogroup" aria-label="${esc(chrome.theme)}">${modes}</div>
              <div class="photos-part" id="photos-part">
                <label class="field compact find">${ICON.search}<input id="find" type="search" placeholder="${esc(p.search)}" autocomplete="off" spellcheck="false" enterkeyhint="search" aria-label="${esc(p.search)}" /></label>
                <div class="photos" id="photos" role="listbox" aria-label="${esc(p.label)}"></div>
                <p class="credit" id="credit" hidden>${esc(p.by.split("{name}")[0])}<a id="credit-name" target="_blank" rel="noopener"></a>${esc(p.by.split("{name}")[1])} <a href="${esc(`${p.site}?${p.utm}`)}" target="_blank" rel="noopener">${esc(p.source)}</a></p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <button type="button" class="menu-button" id="menu-button" aria-expanded="false" aria-controls="top-menu" aria-label="${esc(chrome.menu)}" title="${esc(chrome.menu)}">${ICON.menu}${ICON.close}</button>
    </div>`;
  wireSearch(s);

  const themeButton = $("#theme-button");
  const themeMenu = $("#theme-menu");
  themeButton.addEventListener("click", (e) => {
    e.stopPropagation();
    themeMenu.hidden = !themeMenu.hidden;
    themeButton.setAttribute("aria-expanded", String(!themeMenu.hidden));
    if (!themeMenu.hidden && !$("#photos").children.length) photoGrid(firstPhotos());
  });
  themeMenu.addEventListener("click", (e) => {
    const mode = e.target.closest("[data-theme-mode]");
    if (mode) setTheme(mode.dataset.themeMode, picture());
  });
  let typing;
  $("#find").addEventListener("input", (e) => { clearTimeout(typing); typing = setTimeout(() => searchPhotos(e.target.value), 350); });
  $("#find").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { clearTimeout(typing); searchPhotos(e.target.value); }
    if (e.key === "Escape" && e.target.value) { e.target.value = ""; searchPhotos(""); e.stopPropagation(); }
  });
  $("#menu-button").addEventListener("click", () => {
    const open = !$("#chrome").classList.contains("menu-open");
    $("#chrome").classList.toggle("menu-open", open);
    $("#menu-button").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".appearance")) closeThemeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });
  matchMedia("(min-width: 1101px)").addEventListener("change", (e) => { if (e.matches) closeMenus(); });
  const first = picture();
  setTheme(html.dataset.theme, first);
  // The copy that shipped is on screen already; this asks for the one this
  // display deserves and swaps it in when it has decoded.
  if (first.image) sharpen(first);
}
function closeThemeMenu() {
  const menu = $("#theme-menu");
  if (menu && !menu.hidden) { menu.hidden = true; $("#theme-button").setAttribute("aria-expanded", "false"); }
}
function closeMenus() {
  closeThemeMenu();
  $("#chrome")?.classList.remove("menu-open");
  $("#menu-button")?.setAttribute("aria-expanded", "false");
}

// ---------------------------------------------------------------- wallpaper
// The picture behind the page is one this site ships (a file) or one from
// Unsplash (a photo and its photographer). Either is kept here, so a page turn
// and the next visit draw the same wall without asking anyone.
const PICTURE_KEY = "hologram-hub.picture";
const shipped = (file) => chrome.wallpapers.some((w) => w.file === file);
// The panel opens on the pictures this site ships, which are whole photo
// records now rather than a file and a label: each names its photographer,
// so the credit line is the same line for a shipped picture as for a
// searched one, and carries the photo itself, so the wall can be asked for
// at the width this screen deserves.
const firstPhotos = () => chrome.wallpapers.map((w) => ({ ...w }));
function picture() {
  try {
    const kept = JSON.parse(localStorage.getItem(PICTURE_KEY) ?? "null");
    if (kept?.file && shipped(kept.file)) return kept;
    if (kept?.id && kept?.image) return kept;
  } catch {}
  // Nothing chosen: the picture the screen names, and the first of the list
  // only if an older holo has no word for it.
  const all = firstPhotos();
  return all.find((w) => w.file === chrome.wallpaper) ?? all[0];
}
// Unsplash reaches this page through the Prism frame's worker, which holds the
// one key every Prism app shares: the search, a tile for the panel, and a copy
// as wide as this screen can actually show.
const SIDES = [1280, 1920, 2560, 3200, 3840];
function wallWidth() {
  const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 3);
  const want = Math.max(screen.width, screen.height * 1.5) * dpr;
  return SIDES.find((w) => w >= want) ?? SIDES.at(-1);
}
const proxied = (photo, size) => `${chrome.photos.proxy}image?${new URLSearchParams({ src: photo.image, ...size })}`;
const localWall = (photo) => new URL(`wallpapers/${photo.file}.jpg`, root).href;
// q=90 rather than 85: the picture is the whole page behind everything, and
// the proxy is asked for one as wide as this screen can show, so the copy a
// reader gets is the best Unsplash will render for the display in front of
// them rather than the one that happened to ship.
const wallOf = (photo) => (photo.image ? proxied(photo, { w: String(wallWidth()), q: "90" }) : localWall(photo));
const tileOf = (photo) => (photo.file ? new URL(`wallpapers/${photo.file}-thumb.jpg`, root).href : proxied(photo, { w: "480", h: "300", q: "75" }));
const same = (a, b) => Boolean(a && b && (a.file ? a.file === b.file : a.id === b.id));

// What the page can paint this instant: the copy that shipped, where there
// is one, and the panel tile otherwise. `wallOf` is what replaces it once it
// has decoded, and it is never worse than this.
const readyWall = (photo) => (photo.file ? localWall(photo) : tileOf(photo));

function setTheme(mode, photo) {
  const wall = readyWall(photo);
  html.dataset.theme = mode;
  html.classList.toggle("dark", mode !== "light");
  html.style.setProperty("--hh-wallpaper", `url(${JSON.stringify(wall)})`);
  for (const b of $$("[data-theme-mode]")) b.setAttribute("aria-checked", String(b.dataset.themeMode === mode));
  $("#photos-part").hidden = mode !== "immersive";
  credit(photo);
  for (const [i, b] of $$("#photos .photo").entries()) b.setAttribute("aria-selected", String(same(shownPhotos[i], photo)));
  try {
    localStorage.setItem("hologram-hub.theme", mode);
    // The wall's own address is kept beside the photo, so the next visit can
    // draw it before any script of ours has run.
    localStorage.setItem(PICTURE_KEY, JSON.stringify({ ...photo, wall }));
  } catch {}
}
// Every picture here is an Unsplash photo, shipped or searched, so every one
// carries its photographer, as the licence asks.
function credit(photo) {
  const p = chrome.photos;
  const line = $("#credit");
  line.hidden = !photo.name;
  if (!photo.name) return;
  const who = $("#credit-name");
  who.textContent = photo.name;
  who.href = `${p.site}@${photo.user}?${p.utm}`;
}
const SHOWN_PHOTOS = 6;
let shownPhotos = [];
function photoGrid(photos) {
  // Six, which is what Foundry's panel shows in the two rows this one has.
  shownPhotos = photos.slice(0, SHOWN_PHOTOS);
  const now = picture();
  $("#photos").innerHTML = shownPhotos.map((photo) => {
    const alt = photo.alt ?? photo.name ?? "";
    const tile = `background-image:url(${JSON.stringify(tileOf(photo))})${photo.color ? `;background-color:${photo.color}` : ""}`;
    return `<button type="button" class="photo" role="option" aria-selected="${same(photo, now)}" title="${esc(alt)}" aria-label="${esc(alt)}" style="${esc(tile)}"></button>`;
  }).join("");
  for (const [i, b] of $$("#photos .photo").entries()) b.addEventListener("click", () => choose(shownPhotos[i]));
}
function choose(photo) {
  // Unsplash asks that a photo count as used once it is set; a shipped
  // wallpaper is this site's own file and tells nobody.
  if (photo.id) fetch(`${chrome.photos.proxy}use?id=${encodeURIComponent(photo.id)}`, { method: "POST" }).catch(() => {});
  setTheme("immersive", photo);
  // The tile is already here, so the wall changes on the click; the copy this
  // screen deserves takes its place as soon as it has decoded.
  if (photo.image) sharpen(photo);
}
const decoded = new Map();
// Ask for the copy this screen deserves and swap it in when it has decoded.
// Until then, and if it never arrives, what is on screen is `readyWall` -
// the shipped file for one of ours, which is a whole picture rather than a
// tile, so a proxy that cannot be reached costs sharpness and nothing else.
function sharpen(photo) {
  const wall = wallOf(photo);
  if (wall === readyWall(photo)) return;
  html.style.setProperty("--hh-wallpaper", `url(${JSON.stringify(readyWall(photo))})`);
  if (!decoded.has(wall)) {
    const image = new Image();
    image.decoding = "async";
    image.src = wall;
    decoded.set(wall, image.decode().catch(() => {}));
  }
  decoded.get(wall).then(() => {
    if (same(picture(), photo)) html.style.setProperty("--hh-wallpaper", `url(${JSON.stringify(wall)})`);
  });
}
let searching;
async function searchPhotos(words) {
  const p = chrome.photos;
  searching?.abort();
  if (!words.trim()) { photoGrid(firstPhotos()); return; }
  const control = (searching = new AbortController());
  try {
    const r = await fetch(`${p.proxy}search?${new URLSearchParams({ q: words.trim(), page: "1" })}`, { signal: control.signal });
    if (!r.ok) throw new Error(String(r.status));
    const found = await r.json();
    if (searching === control) photoGrid(found.photos ?? []);
  } catch (error) {
    if (error.name !== "AbortError" && searching === control) $("#photos").innerHTML = `<p class="none">${esc(p.unavailable)}</p>`;
  }
}

const avatar = (m, cls = "avatar") => (m.avatar
  ? `<img class="${cls}" src="${esc(href(`data/avatars/${m.avatar}`))}" alt="" loading="lazy" decoding="async" width="48" height="48" />`
  : `<span class="${cls} initials" aria-hidden="true">${esc((m.org ?? "").slice(0, 2).toUpperCase())}</span>`);
const copyLine = (command, cls = "endpoint section-tag copy") => `<button type="button" class="${cls}" data-copy="${esc(command)}" title="${esc(command)}"><span class="prompt" aria-hidden="true">$</span><span class="line">${esc(command)}</span>${ICON.copy}</button>`;

// ---------------------------------------------------------------- home
async function drawHome(main) {
  const s = screens.home;
  // The call to action counts the catalogue, so it counts whatever the
  // catalogue is: the roll when one is published, and the addressed index when
  // not. It used to round the index down to a hundred and add a plus, which
  // reads as a hedge once the number is three million; `count` is the same
  // formatter the Models page's own pill uses, so the two agree.
  const source = await openRoll();
  const list = await catalog().catch(() => []);
  // The one number of models, the same the Models page shows, or none when the index's figures disagree (HK-105).
  const models = source ? source.models : list.length;
  const total = models ? count(models) : "";
  const marks = s.families.map(([label, org]) => {
    const theirs = list.filter((m) => m.org === org);
    const face = theirs.find((m) => m.avatar);
    const img = face ? `<img src="${esc(href(`data/avatars/${face.avatar}`))}" alt="" width="40" height="40" loading="lazy" decoding="async" />` : "";
    return `<li><a data-in href="${href(`models/?author=${encodeURIComponent(org)}`)}" title="${esc(fill(s.familyTitle, { label, n: theirs.length }))}">${img}<span>${esc(label)}</span></a></li>`;
  }).join("");
  main.className = "land";
  main.innerHTML = `
    <div class="land-copy">
      <h1 class="land-title">${s.headline.map((l) => `<span>${esc(l)}</span>`).join(" ")}</h1>
      <p class="land-sub">${esc(s.lead)} <span class="hl-wrap" tabindex="0" aria-describedby="hl-note"><b class="hl">${esc(s.accent)}</b><span class="hl-seal">${ICON.seal}</span><span class="hl-note" id="hl-note" role="tooltip"><strong>${esc(s.accentNote.title)}</strong><span>${esc(s.accentNote.body)}</span><span class="hl-credit">${esc(s.accentNote.credit)}<span class="hl-links">${s.accentNote.links.map(([label, to]) => `<a href="${esc(to)}" target="_blank" rel="noopener">${esc(label)}${ICON.external}</a>`).join("")}</span></span></span></span> ${esc(s.tail)}</p>
      <div class="land-actions">
        <a class="button primary" data-in href="${href(ROUTE_PATH[s.ctaRoute])}">${esc(fill(s.cta, { count: total }).replace(/\s+/g, " "))}${ICON.right}</a>
        ${copyLine(s.command, "land-second copy")}
      </div>
    </div>
    <div class="land-marquee" aria-label="Model families"><div class="land-track"><ul>${marks}</ul><ul aria-hidden="true">${marks.replace(/<a /g, '<a tabindex="-1" ')}</ul></div></div>`;
}
// ---------------------------------------------------------------- catalog
const facetDefs = () => screens.models.facets.map(([key, param, label, tabs, icon, kind]) => ({ key, param, label, tabs, icon, kind }));
const chipFacets = () => facetDefs().filter((f) => f.kind !== "range");
// The facets only this hub can answer. It knows where a model's bytes can be
// fetched from; the roll, which is Hugging Face's listing, does not. Read in
// two places that have to agree - what the panel offers, and what moves the
// page onto the records that can answer - so it is named once.
const HUB_FACETS = ["sources"];
const fixedValues = (f) => (f.key === "recency" ? screens.models.recency.map(([l]) => l)
  : f.key === "sources" ? screens.models.sourceNames.map(([kind]) => kind) : null);
const stops = () => screens.models.stops;
const fullRange = () => [0, stops().length - 1];
const valuesOf = (m, key) => { const v = m[key]; return Array.isArray(v) ? v : v == null || v === "" ? [] : [String(v)]; };

function readState() {
  const s = screens.models;
  const p = new URLSearchParams(location.search);
  const st = {
    q: p.get(s.searchParam) ?? "",
    sort: p.get("sort") ?? "trending",
    page: Math.max(1, +(p.get(s.pageParam) ?? 1) || 1),
    tab: p.get("tab") ?? "main",
    f: {},
  };
  if (!s.sorts.some(([k]) => k === st.sort)) st.sort = "trending";
  if (!s.tabs.some(([k]) => k === st.tab)) st.tab = "main";
  for (const f of chipFacets()) { const v = p.get(f.param); if (v) st.f[f.key] = v.split(",").filter(Boolean); }
  // The parameter range is a pair of the stops' own labels, as Hugging Face
  // writes it: `num_parameters=6B,32B`.
  const last = s.stops.length - 1;
  const asked = (p.get(rangeFacetDef().param) ?? "").split(",").map((label) => s.stops.findIndex(([, l]) => l === label.trim()));
  st.range = asked.length === 2 && asked.every((i) => i >= 0) && asked[0] < asked[1] ? asked : [0, last];
  return st;
}
const rangeFacetDef = () => facetDefs().find((f) => f.kind === "range");
function writeState(st) {
  const s = screens.models;
  const p = new URLSearchParams();
  if (st.q) p.set(s.searchParam, st.q);
  if (st.sort !== "trending") p.set("sort", st.sort);
  for (const f of chipFacets()) if (st.f[f.key]?.length) p.set(f.param, st.f[f.key].join(","));
  const [low, high] = fullRange();
  if (st.range[0] !== low || st.range[1] !== high) {
    p.set(rangeFacetDef().param, st.range.map((i) => s.stops[i][1]).join(","));
  }
  if (st.tab !== "main") p.set("tab", st.tab);
  if (st.page > 1) p.set(s.pageParam, st.page);
  const q = p.toString().replace(/%2C/g, ",");
  history.replaceState(null, "", `${href("models/")}${q ? `?${q}` : ""}`);
}
function matches(m, st, skip) {
  if (st.q) {
    const hay = `${m.id} ${m.arch ?? ""} ${m.family ?? ""} ${m.task ?? ""}`.toLowerCase();
    if (!st.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (skip !== "params" && !inRange(m, st)) return false;
  for (const f of chipFacets()) {
    if (f.key === skip) continue;
    const want = st.f[f.key];
    if (want?.length && !valuesOf(m, f.key).some((v) => want.includes(v))) return false;
  }
  return true;
}
// The slider at its ends asks nothing, so a model whose parameter count is
// unknown is still listed; once it is moved, a count is what it filters on.
function inRange(m, st) {
  const [low, high] = fullRange();
  if (st.range[0] === low && st.range[1] === high) return true;
  const billions = (m.params ?? 0) / 1e9;
  if (!m.params) return false;
  const from = stops()[st.range[0]][0];
  const to = st.range[1] === high ? Infinity : stops()[st.range[1]][0];
  return billions >= from && billions <= to;
}
// The names are Hugging Face's, so a link that carries one means the same here.
const SORTERS = {
  trending: (a, b) => a.rank - b.rank,
  downloads: (a, b) => b.downloads - a.downloads,
  likes: (a, b) => b.likes - a.likes,
  created: (a, b) => String(b.created ?? "").localeCompare(String(a.created ?? "")),
  modified: (a, b) => String(b.modified ?? b.created ?? "").localeCompare(String(a.modified ?? a.created ?? "")),
};

function tags(m, { full = false } = {}) {
  const s = screens.models;
  return [
    full ? "" : `<span class="tag">${esc(m.org)}</span>`,
    `<span class="tag state ${esc(m.state)}">${esc(statusLabel(m))}</span>`,
    m.isNew ? `<span class="tag new">${esc(s.new)}</span>` : "",
    m.params ? `<span class="tag">${params(m.params)}</span>` : "",
    m.context ? `<span class="tag">${context(m.context)}</span>` : "",
    full && m.task ? `<span class="tag">${esc(titled(m.task))}</span>` : "",
    m.modality && m.modality !== "Other" && (full || m.modality !== "Text") ? `<span class="tag">${esc(m.modality)}</span>` : "",
    full && m.format && m.format !== "Other" ? `<span class="tag">${esc(m.format)}</span>` : "",
  ].join("");
}
function meta(m) {
  const s = screens.models;
  // A catalogue that states no likes or downloads is not shown as having none: its row says where it is listed.
  if (m.at) return `<span>${ICON.nodes}${esc(sourceName(m.sources[0]))}</span>`;
  const spans = [`<span>${ICON.heart}${count(m.likes)}</span>`, `<span>${ICON.down}${count(m.downloads)}</span>`];
  if ((m.sources?.length ?? 0) > 1) spans.push(`<span title="${esc(fill(s.held, { sources: m.sources.map(sourceName).join(" and ") }))}">${ICON.nodes}${m.sources.length}</span>`);
  if (m.created) spans.push(`<span>${ICON.calendar}${esc(month(m.created))}</span>`);
  return spans.join("");
}
// A model only a catalogue lists opens where that catalogue shows it; every other opens its page here.
const card = (m) => `<a class="card"${m.at ? ` href="${esc(m.at)}" rel="noopener"` : ` data-in href="${href(`models/${m.id}/`)}"`} title="${esc(m.id)}">${art(m.manifest || m.id)}
  <span class="tags">${tags(m)}</span><span class="title">${esc(m.name)}</span><span class="meta">${meta(m)}</span>${avatar(m)}</a>`;

// A section's opening, the same on every page that has one: a heading, one line, a button for people and, beside it,
// the commands an agent already knows, then the places the section reaches. Models and Storage open with it.
const hero = ({ heading, lead, action, agents, hint, commands, copy, strip = "" }) => `<section class="bucket-hero">
      <h1>${esc(heading)}</h1>
      <p class="hero-lead">${esc(lead)}</p>
      <div class="hero-pair">${action}<button type="button" class="button hero-ghost" aria-expanded="false" data-agents>${ICON.terminal}${esc(agents)}</button></div>
      <div class="agent-box" hidden><pre><span class="dim">${esc(hint)}</span>\n${commands.map(esc).join("\n")}</pre><button type="button" class="control square" data-copy="${esc(commands.join("\n"))}" title="${esc(copy)}" aria-label="${esc(copy)}">${ICON.copy}</button></div>
      ${strip}
    </section>`;

// The filter panel, the search, the sort listbox and the pager: one page of the
// catalog, its state in the URL.
async function drawModels(main) {
  const s = screens.models;
  const turn = routing;
  const st = readState();
  const order = {};
  const sourcesParam = s.facets.find(([key]) => key === "sources")[1];
  const mark = (logo, name) => (logo ? LOGO[logo] : `<span class="mono" aria-hidden="true">${esc(name.slice(0, 1))}</span>`);
  const strip = `<ul class="works" aria-label="${esc(s.facets.find(([key]) => key === "sources")[2])}">${s.heroSources.map(([v, logo], i) => `<li${i >= s.heroShown ? " hidden" : ""}><a data-in href="${href("models/")}?${sourcesParam}=${encodeURIComponent(v)}">${mark(logo, sourceName(v))}${esc(sourceName(v))}<span class="dot ok" title="${esc(s.heroLive)}"></span><span class="sr-only">, ${esc(s.heroLive)}</span></a></li>`).join("")}${s.heroSoon.map(([name, logo], i) => `<li class="next"${s.heroSources.length + i >= s.heroShown ? " hidden" : ""}>${mark(logo, name)}${esc(name)}<span class="sr-only">, ${esc(s.heroSoonHint)}</span></li>`).join("")}${s.heroSources.length + s.heroSoon.length > s.heroShown ? `<li class="all"><button type="button" data-all-sources>${esc(s.heroAll.replace("{n}", s.heroSources.length + s.heroSoon.length))}</button></li>` : ""}</ul>`;
  main.innerHTML = `
    <div class="bucket-land models-land">${hero({ heading: s.heading, lead: s.lead, action: `<button type="button" class="button primary" id="find">${ICON.search}${esc(s.find)}</button>`, agents: s.agents, hint: s.agentHint, commands: s.agentCommands, copy: s.copy, strip })}</div>
    <div class="browse list">
      <aside class="panel filters" id="filters" aria-label="${esc(s.filters)}">
        <button type="button" class="control square close-filters" id="close-filters" aria-label="${esc(s.close)}">${ICON.close}</button>
        <div id="filters-body"></div>
      </aside>
      <section class="panel results">
        <div class="lead"><h1>${esc(s.title)}</h1><span class="pill" id="count"></span></div>
        <div class="results-head"><div class="bar">
          <label class="field search">${ICON.search}<input id="q" type="search" placeholder="${esc(s.search)}" autocomplete="off" aria-label="${esc(s.search)}" /></label>
          <button type="button" class="open-filters" id="open-filters">${ICON.sliders}${esc(s.filters)}</button>
          ${sortControl(s.sorts, st.sort)}
        </div></div>
        <p class="note" id="partial" hidden></p>
        <div class="grid" id="cards">${'<div class="card ghost" aria-hidden="true"></div>'.repeat(12)}</div>
        <nav class="pager" id="pager" aria-label="Pages"></nav>
      </section>
      <div class="sheet-footer" id="sheet-footer" hidden><button type="button" class="button primary" id="show"></button></div>
    </div>`;
  // The page is on screen before any of its data is asked for; the three
  // reads below do not depend on each other, so they are made together.
  //
  // The addressed index is read either way. Without it the roll is the whole
  // catalogue, and the roll does not know which source holds a release or
  // whether this hub has checked one - so every row read as Unverified and
  // the Source filter had nothing to filter on. It is one shard of a few
  // hundred rows against the roll's three million, and it is the only place
  // those answers exist.
  const [source, list, faces] = await Promise.all([
    openRoll(),
    catalog().catch(() => []),
    fetch(new URL("data/avatars/index.json", root)).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  if (turn !== routing) return;
  if (source) { listing.signed = false; listing.rows = source.total; listing.shards = 0; listing.rules = "roll"; }
  $("#q").value = st.q;
  // Which of the interface's sorts and facets the roll can answer. The rest
  // are the index's: they come from a model's tags and its files, and the roll
  // carries neither, so they are left out rather than drawn empty.
  const ROLL_SORT = { trending: "trending", downloads: "downloads", likes: "likes", created: "createdAt", modified: "lastModified" };
  // The roll indexes parameters and recency as well, in the same postings the
  // other four come from. They were absent from the panel for want of this
  // line, which is why the parameter slider disappeared the moment the roll
  // started driving and the page was left with two sections where Hugging
  // Face shows six.
  const ROLL_FACET = { task: "task", library: "library", license: "license", languages: "language", params: "parameters" };
  const codesOf = (key, labels) => {
    const dict = source?.dictionaries[ROLL_FACET[key]] ?? [];
    return (labels ?? []).map((l) => dict.indexOf(l)).filter((i) => i >= 0);
  };

  let drawing = 0;
  // The addressed index by id, for the overlay above. It is the same `list`
  // the filters are drawn from, so this costs no fetch.
  const addressed = new Map(list.map((m) => [m.id.toLowerCase(), m]));
  const draw = async () => {
    const mine = ++drawing;
    writeState(st);
    // A query that arrived in the URL deserves the same shard a typed one
    // gets, and this is the first chance to ask for it.
    pullSwarm(st.q);
    // Only when there is nothing to look at. Redrawing a page that already
    // has rows would throw them away to show a spinner, which is worse than
    // letting the old rows stand for a moment.
    // A deployed page can meet an older holo, which has no word for this.
    // Then it stays silent rather than printing a gap where a sentence goes.
    const cards = $("#cards");
    if (cards && s.searching && !cards.querySelector(".card")) {
      cards.setAttribute("aria-busy", "true");
      cards.innerHTML = loading(s.searching);
    }
    let shown, total, pages, pre = null;
    // Only the addressed index can answer where bytes are held or whether
    // this hub has checked them, so asking either question asks that index
    // rather than the roll. A chip that cannot be acted on is not offered.
    const byHub = HUB_FACETS.some((k) => (st.f[k]?.length ?? 0) > 0);
    // A catalogue chosen in Sources is read from its own listing where it is published here. ModelScope is both a
    // catalogue and a host of Hugging Face's bytes, so where its listing is not published it is answered as a host.
    const chosen = (st.f.sources ?? []).filter(catalogueOf);
    const book = chosen.length ? await catalogues() : null;
    const published = chosen.filter((v) => book?.names.includes(catalogueOf(v)));
    const unpublished = chosen.length > 0 && !published.length && (st.f.sources ?? []).every((v) => catalogueOf(v) && v !== "modelscope.cn");
    if (unpublished) {
      shown = null; total = 0; pages = 1; st.page = 1;
    } else if (published.length) {
      let got;
      try {
        got = await catalogueRows(published, st, s.pageSize);
      } catch {
        got = { rows: [], total: 0, pages: 1, page: 1, missing: true };
      }
      st.page = got.page;
      total = got.total;
      pages = got.pages;
      // Where this hub has checked the same model, its answer wins, as on every other path.
      shown = got.rows.map((row) => { const known = addressed.get(row.id.toLowerCase()); return known ?? row; });
      if (got.missing && !shown.length) shown = null;
    } else if (source && !byHub) {
      const filters = {};
      for (const [key, facet] of Object.entries(ROLL_FACET)) {
        const codes = codesOf(key, st.f[key]);
        if (codes.length) filters[facet] = codes;
      }
      // Parameters is a range rather than chosen values, and the roll holds it
      // as the bucket of the largest stop a count reaches - the same stops this
      // screen draws - so the range is the union of the buckets between the two
      // handles. Untouched, it filters nothing, which is what keeps the models
      // whose count nobody published in the list until somebody asks by size.
      const [lo, hi] = st.range;
      if (lo !== 0 || hi !== s.stops.length - 1) {
        filters.parameters = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
      }
      const sort = ROLL_SORT[st.sort] ?? "downloads";
      // Asked for before the page rather than after it: the counts do not
      // depend on the rows, and the rows should not wait a round trip for them.
      const counting = Promise.all(Object.entries(ROLL_FACET).map(async ([key, facet]) => {
        const dict = source.dictionaries[facet] ?? [];
        const counted = await source.counts(sort, facet);
        return [key, new Map([...counted].map(([v, n]) => [dict[v], n]).filter(([label]) => label))];
      }));
      counting.catch(() => {});
      const got = await source.page({ sort, filters, page: st.page, q: st.q });
      st.page = got.page;
      total = got.total;
      pages = got.pages;
      const now = Date.now();
      shown = got.rows.map((r) => {
        const row = fromRoll(r, source, faces, s, now);
        // The addressed index knows more about this release than the roll
        // does. Where it holds the same model, its answer wins: saying
        // Unverified about a release this hub has checked is the one thing
        // the page must not do.
        const known = addressed.get(row.id.toLowerCase());
        return known ? { ...row, state: known.state, status: known.status, sources: known.sources ?? [], manifest: known.manifest ?? null, files: known.files ?? row.files, weightBytes: known.weightBytes ?? row.weightBytes } : row;
      });
      // The chip counts come from the postings header, so each is what that
      // value holds in the catalogue rather than under the other filters. The
      // interface used to narrow them as you chose; over three million rows
      // that is a walk per chip, and a number honest about what it counts
      // beats one that is not there.
      // Asked for together rather than one after another: they do not depend
      // on each other, and in series each one's latency was added to the
      // wait before anything could be drawn.
      pre = Object.fromEntries(await counting);
    } else {
      const results = list.filter((m) => matches(m, st)).sort(SORTERS[st.sort]);
      total = results.length;
      pages = Math.max(1, Math.ceil(total / s.pageSize));
      st.page = Math.min(st.page, pages);
      shown = results.slice((st.page - 1) * s.pageSize, st.page * s.pageSize);
    }
    // A newer draw started while this one was reading, so this one's rows
    // are already out of date and must not land.
    if (mine !== drawing) return;
    cards?.removeAttribute("aria-busy");
    // The whole catalogue is counted by the one rule the home page uses; a filtered list is what was found.
    const whole = source && !byHub && total === source.total ? source.models : total;
    $("#count").textContent = whole === null ? "" : count(whole);
    $("#show").textContent = fill(s.show, { n: whole === null ? "" : count(whole) }).replace(/\s+/g, " ");
    $("#filters-body").innerHTML = filtersHtml(list, st, order, pre);
    clampChips();
    $("#cards").innerHTML = shown === null ? `<div class="empty"><p>${esc(s.notPublished)}</p><button type="button" class="link" data-clear>${esc(s.clear)}</button></div>`
      : shown.length ? shown.map(card).join("")
      : `<div class="empty"><p>${esc(s.empty)}</p><button type="button" class="link" data-clear>${esc(s.clear)}</button></div>`;
    $("#pager").innerHTML = pagerHtml(st.page, pages, s);
    showPartial(st);
  };

  // How much of the swarm's catalog is in front of the reader. Without this a
  // count of a few hundred would read as all Pirate Face has, when the page
  // has deliberately loaded one slice of it.
  async function showPartial(st) {
    const el = $("#partial");
    const w = s.swarm;
    const cat = await swarmCatalog().catch(() => null);
    const asked = st.f.sources?.includes("pirateface");
    if (!el || !w || !cat || !asked) { if (el) el.hidden = true; return; }
    const have = list.filter((m) => m.state === "listed").length;
    if (have >= cat.models) { el.hidden = true; return; }
    el.textContent = fill(w.partial, { n: count(have), total: count(cat.models), source: w.source });
    el.hidden = false;
  }

  // Reading one more shard, then drawing once. The query a reader typed
  // decides which shard, so this runs on search and not on a filter.
  let pulled = "";
  async function pullSwarm(query) {
    const key = query.trim().toLowerCase().slice(0, 2);
    if (key.length < 2 || pulled === key) return;
    pulled = key;
    const found = await swarmByName(query).catch(() => []);
    const added = await mergeSwarm(list, found);
    if (!added) return;
    for (const m of list) if (!m.status) dress(m);
    draw();
  }

  let timer;
  $("#q").addEventListener("input", (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; draw(); pullSwarm(st.q); }, 144); });
  wireSort(main, (key) => { st.sort = key; st.page = 1; draw(); });
  const sheet = (open) => { document.body.classList.toggle("sheet", open); $("#sheet-footer").hidden = !open; };
  $("#open-filters").addEventListener("click", () => sheet(true));
  $("#close-filters").addEventListener("click", () => sheet(false));
  $("#show").addEventListener("click", () => sheet(false));
  main.querySelector(".browse").addEventListener("click", (e) => {
    const t = e.target.closest("button, a[data-page]");
    if (!t) return;
    if (t.dataset.facet) {
      const vs = (st.f[t.dataset.facet] ??= []);
      const i = vs.indexOf(t.dataset.value);
      i < 0 ? vs.push(t.dataset.value) : vs.splice(i, 1);
      st.page = 1;
    } else if (t.dataset.tab) st.tab = t.dataset.tab;
    else if (t.dataset.reset === "params") { st.range = fullRange(); st.page = 1; }
    else if (t.dataset.reset) { st.f[t.dataset.reset] = []; st.page = 1; }
    else if (t.dataset.order) order[t.dataset.order] = order[t.dataset.order] === "az" ? "" : "az";
    else if (t.dataset.more) { const chips = t.previousElementSibling; const open = chips.classList.toggle("clamped"); t.textContent = open ? t.dataset.more : s.less; return; }
    else if (t.dataset.page) { e.preventDefault(); st.page = +t.dataset.page; draw(); main.scrollIntoView(); return; }
    else if ("clear" in t.dataset) { st.f = {}; st.q = ""; $("#q").value = ""; }
    else return;
    draw();
  });
  // The two handles cannot cross: whichever is dragged pushes the other back
  // by one stop, so the bar always reads low to high.
  main.querySelector(".filters").addEventListener("input", (e) => {
    const which = e.target.dataset.range;
    if (which) {
      const value = +e.target.value;
      const last = s.stops.length - 1;
      if (which === "from") st.range = [Math.min(value, last - 1), Math.max(st.range[1], Math.min(value, last - 1) + 1)];
      else st.range = [Math.min(st.range[0], Math.max(value, 1) - 1), Math.max(value, 1)];
      st.page = 1;
      draw();
      main.querySelector(`.handle.${which}`)?.focus();
      return;
    }
    const key = e.target.dataset.facetSearch;
    if (!key) return;
    const w = e.target.value.trim().toLowerCase();
    const section = e.target.closest(".facet");
    for (const chip of $$(".chip", section)) {
      const hay = `${chip.dataset.value} ${chip.querySelector(".label")?.textContent ?? ""}`.toLowerCase();
      chip.hidden = Boolean(w) && !hay.includes(w);
    }
    const chips = $(".chips", section);
    chips.classList.toggle("clamped", !w);
    $(".more", section).hidden = Boolean(w) || chips.scrollHeight <= chips.clientHeight;
  });
  // Awaited, so a failure to read the roll surfaces instead of leaving an
  // empty grid behind a silently rejected promise.
  await draw();
}
function filtersHtml(list, st, order, pre) {
  const s = screens.models;
  const tabs = s.tabs.map(([k, label, ic]) => `<button type="button" class="tab" role="tab" data-tab="${esc(k)}" aria-selected="${st.tab === k}">${ICON[ic] ?? ""}<span>${esc(label)}</span></button>`).join("");
  // When the caller brought counts, those are the facets there are: the rest
  // are the addressed index's and the roll cannot answer them, so they are not
  // offered rather than offered empty.
  // Sources is drawn whatever is driving. Its values are a fixed, short list
  // rather than something counted out of the rows, and choosing one is what
  // moves the page off the roll and onto the records that name a source
  // (`bySource` below), so offering it is the thing that makes that reachable.
  // It carries no counts, which is why it can be offered honestly: the roll
  // cannot say how many of three million are on IPFS, and this does not claim
  // to. Every other facet still has to be answerable by whatever is driving.
  const can = (f) => HUB_FACETS.includes(f.key) || (pre ? Object.hasOwn(pre, f.key) : true);
  const sections = facetDefs().filter((f) => f.tabs.includes(st.tab) && can(f))
    .map((f) => (f.kind === "range" ? rangeFacet(st) : chipFacet(f, list, st, order, pre))).join("");
  return `<div class="tabs" role="tablist">${tabs}</div><div class="sections">${sections}</div>`;
}
function chipFacet(f, list, st, order, pre) {
  const s = screens.models;
  const fixed = fixedValues(f);
  // Counts the caller already has - from the roll's postings header, where
  // a value's total is a number to read rather than a walk over rows.
  const counts = pre?.[f.key] ?? new Map(fixed ? fixed.map((v) => [v, 0]) : []);
  for (const m of (pre?.[f.key] ? [] : list)) {
    const hit = matches(m, st, f.key);
    for (const v of valuesOf(m, f.key)) {
      if (f.key === "modality" && v === "Other") continue;
      counts.set(v, (counts.get(v) ?? 0) + (hit ? 1 : 0));
    }
  }
  const active = st.f[f.key] ?? [];
  const whole = fixed && f.kind === "plain";
  const rows = [...counts].filter(([v, n]) => whole || n > 0 || active.includes(v));
  if (fixed) rows.sort((a, b) => fixed.indexOf(a[0]) - fixed.indexOf(b[0]));
  else if (order[f.key] === "az") rows.sort((a, b) => a[0].localeCompare(b[0]));
  else rows.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const chips = rows.map(([v]) => `<button type="button" class="chip" data-facet="${esc(f.key)}" data-value="${esc(v)}" aria-pressed="${active.includes(v)}">${ICON[f.icon] ?? ""}<span class="label">${esc(said(f.key, v))}</span></button>`).join("");
  const placeholder = fill(s.filterBy, { label: f.label.toLowerCase() });
  const az = order[f.key] === "az";
  const tools = f.kind === "search" ? `<div class="facet-tools"><label class="field compact">${ICON.search}<input type="search" placeholder="${esc(placeholder)}" data-facet-search="${esc(f.key)}" autocomplete="off" aria-label="${esc(placeholder)}" /></label><button type="button" class="control square" data-order="${esc(f.key)}" aria-label="${esc(az ? s.sortCount : s.sortAz)}" title="${esc(az ? s.sortCount : s.sortAz)}">${az ? ICON.sortCount : ICON.sortAz}</button></div>` : "";
  return `<section class="facet" data-key="${esc(f.key)}">
    <header><h2>${esc(f.label)}</h2><button type="button" class="control reset" data-reset="${esc(f.key)}"${active.length ? "" : " disabled"}>${ICON.reset}${esc(s.reset)}</button></header>
    ${tools}<div class="chips clamped">${chips || `<p class="none">${esc(s.none)}</p>`}<button type="button" class="control more" hidden></button></div></section>`;
}
// Parameter count as one bar with two handles, the way a reader expects to say
// "between these two sizes". The stops are the screen's, evenly spaced on the
// bar, so the common sizes each get room rather than crowding the left end.
function rangeFacet(st) {
  const s = screens.models;
  const last = s.stops.length - 1;
  const [from, to] = st.range;
  const marks = s.stops.map(([, label], i) => `<span class="stop${i === from || i === to ? " on" : ""}" style="--at:${(i / last) * 100}%">${esc(label)}</span>`).join("");
  const slider = (which, value, label) => `<input type="range" class="handle ${which}" data-range="${which}" min="0" max="${last}" step="1" value="${value}" aria-label="${esc(label)}" aria-valuetext="${esc(s.stops[value][1])}" />`;
  return `<section class="facet range" data-key="params">
    <header><h2>${esc(s.facets.find(([k]) => k === "params")[2])}</h2><button type="button" class="control reset" data-reset="params"${from === 0 && to === last ? " disabled" : ""}>${ICON.reset}${esc(s.reset)}</button></header>
    <div class="marks">${marks}</div>
    <div class="bar-track" style="--from:${(from / last) * 100}%;--to:${(to / last) * 100}%">
      <span class="rail"></span><span class="span"></span>
      ${slider("from", from, fill(s.parameterRange, { low: s.stops[from][1], high: s.stops[to][1] }))}
      ${slider("to", to, fill(s.parameterRange, { low: s.stops[from][1], high: s.stops[to][1] }))}
    </div></section>`;
}
// Three rows of chips, then "+ N" for whatever did not fit. The count is one
// more chip at the end of the last visible row, the way Hugging Face's panel
// draws it, rather than a bar underneath that costs a whole row to say one
// number.
//
// Which means it has to be put where it will be seen. The chips are clamped by
// height, and a button sitting after three thousand of them is three thousand
// chips below the fold, so it is moved to just before the first chip that does
// not fit - and then placed again, because taking a seat in that row can push
// one more chip out of it.
function clampChips() {
  const more = screens.models.more;
  for (const chips of $$(".filters .chips.clamped")) {
    const button = chips.querySelector(".more");
    if (!button) continue;
    button.hidden = true;
    const past = () => $$(".chip", chips).filter((c) => c.offsetTop - chips.offsetTop >= chips.clientHeight);
    if (!past().length) continue;
    button.hidden = false;
    const place = () => {
      const first = past()[0];
      if (first) chips.insertBefore(button, first);
      else chips.append(button);
    };
    place();
    place();
    const n = past().filter((c) => c !== button).length;
    if (!n) { button.hidden = true; continue; }
    button.dataset.more = fill(more, { n });
    button.textContent = button.dataset.more;
  }
}
function sortControl(sorts, current) {
  const label = sorts.find(([k]) => k === current)?.[1] ?? sorts[0][1];
  const options = sorts.map(([k, l]) => `<div role="option" data-sort="${esc(k)}" aria-selected="${k === current}">${esc(l)}${ICON.check}</div>`).join("");
  return `<div class="sort"><button type="button" id="sort-button" aria-haspopup="listbox" aria-expanded="false"><span id="sort-label">${esc(label)}</span>${ICON.chevron}</button><div role="listbox" id="sort-list" hidden>${options}</div></div>`;
}
function wireSort(main, pick) {
  const button = $("#sort-button", main);
  const list = $("#sort-list", main);
  const open = (yes) => { list.hidden = !yes; button.setAttribute("aria-expanded", String(yes)); };
  button.addEventListener("click", (e) => { e.stopPropagation(); open(list.hidden); });
  list.addEventListener("click", (e) => {
    const o = e.target.closest("[data-sort]");
    if (!o) return;
    for (const x of $$("[role=option]", list)) x.setAttribute("aria-selected", String(x === o));
    $("#sort-label", main).textContent = o.textContent;
    open(false);
    pick(o.dataset.sort);
  });
  document.addEventListener("click", () => open(false));
}
function pagerHtml(page, pages, s) {
  if (pages < 2) return "";
  const link = (p, label, extra = "") => `<a href="?page=${p}" data-page="${p}"${extra}>${label}</a>`;
  const nums = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) nums.push(p);
    else if (nums.at(-1) !== "gap") nums.push("gap");
  }
  return [
    page > 1 ? link(page - 1, ICON.left, ` aria-label="${esc(s.previous)}"`) : `<span class="off">${ICON.left}</span>`,
    ...nums.map((p) => (p === "gap" ? `<span class="gap">...</span>` : p === page ? `<span class="now" aria-current="page">${p}</span>` : link(p, p))),
    page < pages ? link(page + 1, ICON.right, ` aria-label="${esc(s.next)}"`) : `<span class="off">${ICON.right}</span>`,
  ].join("");
}

// ---------------------------------------------------------------- witnesses
// A release record, fetched and checked against the hash the signed root
// names for it, the same accept rule a download goes through.
const records = new Map();
async function release(repo) {
  if (!records.has(repo)) {
    records.set(repo, (async () => {
      const root = JSON.parse(new TextDecoder().decode(new Uint8Array(await (await fetch(indexUrl("root.json"))).arrayBuffer())));
      const entry = root.records?.find((r) => r.repo.toLowerCase() === repo.toLowerCase());
      if (!entry) return null;
      const bytes = new Uint8Array(await (await fetch(indexUrl(`models/${entry.repo}.json`))).arrayBuffer());
      if (!(await addressed(bytes, entry.sha256))) throw new Error(`the record for ${entry.repo} does not match the signed root`);
      return JSON.parse(new TextDecoder().decode(bytes));
    })().catch(() => null));
  }
  return records.get(repo);
}

// What the witnesses say about each file, and what the kernel makes of it.
// `first` is what the release itself carries, from Hugging Face; `second` is
// another party's. The kernel's concur rule (HK-17) decides whether the
// address may be used, so the page never resolves a disagreement itself.
async function addresses(record) {
  const out = new Map();
  if (!record) return out;
  const second = new Map((record.witnesses ?? []).flatMap((w) => w.addresses.map((a) => [a.path, a.sha256])));
  for (const file of record.files ?? []) {
    const first = file.sha256 ?? null;
    const other = second.get(file.path) ?? null;
    const plan = (await kernel.dispatch(new Uint8Array([7, first ? 1 : 0, other ? 1 : 0, first && other && first === other ? 1 : 0])))[0];
    out.set(file.path, { plan, sha256: plan === 1 || plan === 2 ? (first ?? other) : null, size: file.size });
  }
  return out;
}

// ---------------------------------------------------------------- model
// A model the roll knows and the index has not addressed. What the roll holds
// is its name and release; what makes a page worth opening - the files, their
// sizes, their addresses - comes from Hugging Face, named as its answer and
// not as something this hub derived.
async function fromRollAndSource(id) {
  const source = await openRoll();
  if (!source) return undefined;
  const hit = await source.find?.(id);
  const about = await fetch(`${HF_API}/api/models/${id}?blobs=true`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!hit && !about) return undefined;
  const [org, name] = id.split("/");
  const files = (about?.siblings ?? []).map((f) => ({
    path: f.rfilename, size: f.size ?? 0, gitSha1: f.blobId ?? null, sha256: f.lfs?.oid ?? null,
  }));
  const tags = about?.tags ?? [];
  return {
    id: about?.id ?? id, org, name,
    revision: about?.sha ?? hit?.revision ?? null,
    created: about?.createdAt ?? (hit?.created ? new Date(hit.created * 1000).toISOString() : null),
    modified: about?.lastModified ?? null,
    task: about?.pipeline_tag ?? null, library: about?.library_name ?? null,
    license: tags.find((t) => t.startsWith("license:"))?.slice(8) ?? null,
    languages: tags.filter((t) => /^[a-z]{2,3}$/.test(t)),
    params: about?.safetensors?.total ?? 0, context: 0,
    likes: about?.likes ?? 0, downloads: about?.downloads ?? 0,
    gated: Boolean(about?.gated), manifest: null,
    // No source of ours has hashed these bytes, so the page says so instead of
    // offering a check it cannot make.
    sources: [], fileList: files, files: files.length,
    weightBytes: files.reduce((a, f) => a + (f.size ?? 0), 0),
    state: "skipped", observed: { source: HF_API, downloads: about?.downloads ?? 0, likes: about?.likes ?? 0 },
  };
}

async function drawModel(main, id) {
  const s = screens.model;
  const list = await catalog().catch(() => []);
  // The catalog holds the trending models; any other indexed model is found
  // through the hub's search.
  const same = (x) => x.id.toLowerCase() === id.toLowerCase();
  let m = list.find(same);
  if (!m) {
    const row = await fetch(`${chrome.api}/api/models?search=${encodeURIComponent(id.split("/")[1] ?? id)}&limit=50`)
      .then((r) => (r.ok ? r.json() : [])).then((found) => found.find(same)).catch(() => undefined);
    if (row) m = fromApi(row);
  }
  // Still nothing, and the swarm may list it. One shard, the one this model's
  // own name is filed under, so a link to any of the catalog's models opens
  // rather than reporting it missing.
  if (!m) {
    const found = await swarmByName(id.split("/")[1] ?? id).catch(() => []);
    const row = found.find(same);
    if (row) m = dress(row);
  }
  // Still nothing, and the roll holds every model Hugging Face has ever
  // listed. Browsing three million of them and then saying "no model of that
  // name is indexed" when one is opened would make the catalogue a list of
  // dead ends, so the page asks Hugging Face for what the roll does not keep:
  // the files, their sizes and their addresses.
  if (!m) m = await fromRollAndSource(id).catch(() => undefined);
  const back = `<div class="back-row"><a class="back" data-in href="${href("models/")}">${ICON.left}${esc(s.back)}</a></div>`;
  if (!m) { main.innerHTML = `${back}<section class="panel note-panel">${esc(s.missing)}</section>`; return; }
  document.title = `${m.name} · ${chrome.brand}`;
  // Where this model can actually be fetched from. For an indexed release
  // that is this hub; for one the swarm merely lists, this hub would answer
  // nothing, and saying otherwise would be the one claim a reader cannot
  // check for themselves.
  const w = screens.models.swarm;
  const listed = m.state === "listed" && Boolean(w);
  const host = listed ? w.host : s.endpoint;
  const command = (i) => (listed ? fill(w.command, { host, id: m.id }) : fill(s.tools[i][1], { host, repo: m.id }));
  const status = `<span class="${verified(m) ? "ok" : "dim"}">${esc(statusLabel(m))}</span>`;
  const facts = {
    status, revision: m.revision ? `<code>${esc(m.revision.slice(0, 12))}</code>` : "", files: m.files ? esc(m.files) : "",
    weights: m.weightBytes ? esc(bytes(m.weightBytes)) : "", params: m.params ? esc(params(m.params)) : "",
    task: m.task ? esc(titled(m.task)) : "", library: esc(m.library ?? ""), license: esc(m.license ?? ""),
  };
  const factRows = (keys) => keys.filter(([k]) => facts[k]).map(([k, l]) => `<div><dt>${esc(l)}</dt><dd>${facts[k]}</dd></div>`).join("");
  const sub = [m.org, m.params ? `${params(m.params)} parameters` : "", m.weightBytes ? bytes(m.weightBytes) : "", m.license ?? ""].filter(Boolean);
  main.innerHTML = `${back}
    <section class="panel model-head">
      <div class="hero">${avatar(m)}
        <div class="who">
          <div class="title-row"><h1>${esc(m.name)}</h1><span class="stats"><span>${ICON.down}<b>${count(m.downloads)}</b></span><span>${ICON.heart}<b>${count(m.likes)}</b></span></span></div>
          <p class="org">${sub.map(esc).join(" · ")}</p>
          <div class="tags">${tags(m, { full: true })}</div>
        </div>
        <div class="actions">${verified(m) ? `<button type="button" class="button" id="verify">${ICON.seal}${esc(s.verify.label)}</button>` : ""}</div>
      </div>
      <div class="verdict" id="verdict" hidden></div>
      <dl class="rows">
        <div><dt>${esc(s.address)}</dt><dd>${copyLine(`${host}/${m.id}`, "endpoint section-tag copy")}${m.manifest ? `<code class="addr">${esc(m.manifest.slice(0, 22))}...</code>` : ""}</dd></div>
        <div><dt>${esc(s.held)}</dt><dd class="held">${(m.sources ?? []).map((x) => `<span class="pill">${ICON.seal}${esc(sourceName(x))}</span>`).join("") || "<span class=\"dim\">-</span>"}</dd></div>
        <div><dt>${esc(s.get)}</dt><dd>${listed ? `<p class="note">${esc(w.get)}</p>`
          : `<div class="ptabs" role="tablist">${s.tools.map(([tool], i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-tool="${i}">${esc(tool)}</button>`).join("")}</div>`}
          <div class="get">${copyLine(command(0), "command copy")}</div></dd></div>
        <div><dt>${esc(s.witnesses.row)}</dt><dd id="witnesses" class="witnesses">...</dd></div>
        <div><dt>${esc(s.trust.row)}</dt><dd id="signed" class="signed">...</dd></div>
      </dl>
    </section>
    <div class="detail">
      <section class="panel body">
        <div class="ptabs" role="tablist">${s.tabs.map((t, i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-tab="${i}">${esc(t)}</button>`).join("")}<button type="button" role="tab" aria-selected="false" data-tab="2" id="tensors-tab" hidden>${esc(s.trust.tensorsTab)}</button>${s.uor ? `<button type="button" role="tab" aria-selected="false" data-tab="3" id="uor-tab" hidden>${esc(s.uor.tab)}</button>` : ""}</div>
        <div id="tab"></div>
      </section>
    </div>`;
  main.querySelector(".rows").addEventListener("click", (e) => {
    const t = e.target.closest("[data-tool]");
    if (!t) return;
    for (const b of t.parentElement.children) b.setAttribute("aria-selected", String(b === t));
    $(".get", main).innerHTML = copyLine(command(+t.dataset.tool), "command copy");
  });
  const overview = `<dl class="facts glance">${factRows(s.facts)}</dl>`;
  let treeRequest;
  // A model the roll knows and the index has not addressed brought its files
  // with it, from Hugging Face. Asking this hub's API for them would be asking
  // the wrong host: it does not hold a model it never indexed.
  const tree = () => (treeRequest ??= m.fileList
    ? Promise.resolve(m.fileList.map((f) => ({ path: f.path, size: f.size, oid: f.gitSha1, lfs: f.sha256 ? { oid: f.sha256 } : undefined })))
    : fetch(`${chrome.api}/api/models/${m.id}/tree/${m.revision ?? "main"}?recursive=true`)
      .then((r) => (r.ok ? r.json() : [])).then((all) => all.filter((f) => f.type === "file")).catch(() => []));
  $("#verify")?.addEventListener("click", () => verify(m, s.verify, tree));
  const filesTab = async () => {
    if (m.gated) return `<p class="note">${esc(s.gated)}</p>`;
    // Files the hub has not addressed are still worth listing: a reader came
    // here to see what a model holds. The sizes and names are Hugging Face's
    // answer, the status above the list already says Unverified, and nothing
    // here claims a hash of ours.
    if (!verified(m) && !m.fileList) return `<p class="note">${esc(s.queued)}</p>`;
    const files = await tree();
    if (!files.length) return `<p class="note">${esc(s.queued)}</p>`;
    const total = files.reduce((a, f) => a + (f.size ?? 0), 0);
    return `<p class="note">${esc(fill(s.filesNote, { n: files.length, size: bytes(total) }))}</p>
      <div class="scroll"><table><thead><tr><th>${esc(s.columns[0])}</th><th class="size">${esc(s.columns[1])}</th><th>${esc(s.columns[2])}</th></tr></thead><tbody>
      ${files.map((f) => `<tr><td class="path">${esc(f.path)}</td><td class="size">${esc(bytes(f.size ?? 0))}</td><td class="addr">${esc(((f.lfs?.oid ?? f.oid) || "").slice(0, 16))}</td></tr>`).join("")}
      </tbody></table></div>`;
  };
  drawWitnesses(m, s.witnesses);
  const signed = signature(m, s.trust);
  // The canonical addresses, read while the rest of the page draws. The tab
  // appears only when this release has one, because an empty tab would say
  // the hub holds something it does not.
  const uorSoon = s.uor
    ? uorFiles(m.id, m.revision).catch(() => ({ manifest: null, files: [], refused: true }))
    : Promise.resolve({ manifest: null, files: [] });
  uorSoon.then(({ files }) => { if (files.length) $("#uor-tab").hidden = false; });
  signed.then(({ manifest }) => { if (manifest) $("#tensors-tab").hidden = false; });
  const tensorsTab = async () => {
    const { manifest } = await signed;
    if (!manifest) return "";
    return `<p class="note">${esc(fill(s.trust.tensorsNote, { n: manifest.tensors.length }))}</p>
      <div class="scroll"><table><thead><tr>${s.trust.tensorColumns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
      ${manifest.tensors.map((t) => `<tr><td class="path">${esc(t.name)}</td><td>${esc(t.dtype)}</td><td>${esc(`[${t.shape.join(", ")}]`)}</td><td class="addr">${esc(t.blake3.slice(0, 23))}...</td></tr>`).join("")}
      </tbody></table></div>`;
  };
  // What this release's bytes are called, and an offer to check one. The
  // address and the byte range come from the signed shard; the verdict comes
  // from the kernel after the page has fetched the bytes itself. Until it has,
  // a row says it is unchecked rather than implying otherwise.
  let drawn = [];
  const uorTab = async () => {
    if (!s.uor) return "";
    const { manifest, files, refused } = await uorSoon;
    if (refused) return `<p class="note">${esc(s.uor.shardRefused)}</p>`;
    if (!files.length) return `<p class="note">${esc(s.uor.none)}</p>`;
    drawn = files;
    const addresser = `${manifest.addresser.crate} ${manifest.addresser.version}`;
    const form = [...new Set(files.map((f) => (f.label ? `${f.realization} ${f.canonicalForm}` : f.realization)))].join(", ");
    return `<p class="note">${esc(fill(s.uor.note, { n: files.length, addresser, form }))}</p>
      ${files.map((f, fi) => `<section class="uor">
        <h3>${esc(f.path)}</h3>
        <dl class="facts"><div><dt>${esc(s.uor.fileLabel)}</dt><dd class="addr">${esc(f.label ?? f.files?.map((x) => `${x.path} blake3:${x.blake3}`).join(" ") ?? "")}</dd></div></dl>
        <div class="scroll"><table><thead><tr>${s.uor.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
        ${f.tensors.map((t, ti) => `<tr><td class="path">${esc(t.name)}</td><td>${esc(`[${t.shape.join(", ")}]`)}</td><td class="size">${esc(bytes(t.length))}</td><td class="addr">${esc(t.address.slice(0, 23))}...</td>
          <td><button type="button" data-file="${fi}" data-tensor="${ti}">${esc(s.uor.derive)}</button> <span class="checked dim">${esc(s.uor.unchecked)}</span></td></tr>`).join("")}
        </tbody></table></div></section>`).join("")}`;
  };
  const show = async (i) => {
    $("#tab").innerHTML = i ? loading("Loading", true) : overview;
    if (i === 1) $("#tab").innerHTML = await filesTab();
    if (i === 2) $("#tab").innerHTML = await tensorsTab();
    if (i === 3) $("#tab").innerHTML = await uorTab();
  };
  $("#tab").addEventListener("click", async (e) => {
    const button = e.target.closest("button[data-tensor]");
    if (!button) return;
    const row = drawn[+button.dataset.file];
    const tensor = row?.tensors[+button.dataset.tensor];
    if (!tensor) return;
    const verdict = button.nextElementSibling;
    button.disabled = true;
    verdict.className = "checked dim";
    verdict.textContent = fill(s.uor.deriving, { size: bytes(tensor.length) });
    const seen = await deriveTensor(row, tensor, (got) => {
      verdict.textContent = fill(s.uor.deriving, { size: `${bytes(got)} / ${bytes(tensor.length)}` });
    });
    button.disabled = false;
    verdict.className = `checked ${!seen.reached ? "dim" : seen.accepted ? "ok" : "bad"}`;
    verdict.textContent = !seen.reached ? s.uor.unreachable : seen.accepted ? s.uor.accepted : s.uor.refused;
  });
  main.querySelector(".body .ptabs").addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]");
    if (!t) return;
    for (const b of t.parentElement.children) b.setAttribute("aria-selected", String(b === t));
    show(+t.dataset.tab);
  });
  show(0);
}

// What the page says about who addressed this release's files. The counts are
// the kernel's answers, not the page's opinion.
async function drawWitnesses(m, w) {
  const cell = $("#witnesses");
  if (!cell) return;
  const record = await release(m.id);
  const known = await addresses(record);
  if (!known.size) { cell.textContent = ""; cell.closest("div")?.remove(); return; }
  const tally = { 1: 0, 2: 0, 3: 0, 0: 0 };
  for (const { plan } of known.values()) tally[plan] = (tally[plan] ?? 0) + 1;
  const sources = (record.witnesses ?? []).map((x) => x.source);
  const addressedCount = tally[1] + tally[2];
  const lines = [
    tally[1] ? fill(w.both, { n: tally[1], first: new URL(chrome.api).host, second: sources[0] ?? "" }) : "",
    tally[2] ? fill(w.one, { n: tally[2], source: sources[0] ?? new URL(chrome.api).host }) : "",
    tally[3] ? fill(w.conflict, { n: tally[3] }) : "",
    tally[0] ? fill(w.none, { n: tally[0] }) : "",
  ].filter(Boolean);
  cell.innerHTML = `<strong>${esc(fill(w.lead, { addressed: addressedCount, files: known.size }))}</strong>
    <ul class="checks">${lines.map((l, i) => `<li class="${i === 2 && tally[3] ? "no" : "ok"}">${esc(l)}</li>`).join("")}</ul>
    ${(record.witnesses ?? []).map((x) => `<p><code>${esc(fill(w.read, { source: x.source, date: x.date }))}</code></p>`).join("")}`;
}

// ------------------------------------------------------------------ spaces
// The list of Spaces is a copy of the live hub's, taken when the site was
// built (tools/web-data.mjs); the page says when, from where, and the
// SHA-256 of what was copied.
const copied = (s, from) => `<p class="copied-from">${esc(fill(s.snapshot, { source: from.source, date: from.date, hash: from.hash.slice(0, 16) }))}...</p>`;
let spacesData;

async function drawSpaces(main) {
  const s = screens.spaces;
  spacesData ??= fetch(new URL("data/spaces.json", root)).then((r) => r.json());
  const turn = routing;
  const { from, spaces } = await spacesData;
  if (turn !== routing) return;
  main.innerHTML = `
    <section class="panel results page">
      <div class="lead"><h1>${esc(s.title)}</h1><span class="pill">${spaces.length}</span><div class="lead-end">${sortControl(s.sorts, "featured")}</div></div>
      <p class="intro">${esc(s.lead)}</p>
      <div class="grid spaces" id="cards"></div>
    </section>
    ${copied(s, from)}`;
  const draw = (sort) => {
    const list = [...spaces];
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "smallest") list.sort((a, b) => (a.modelBytes ?? 0) - (b.modelBytes ?? 0));
    if (sort === "largest") list.sort((a, b) => (b.modelBytes ?? 0) - (a.modelBytes ?? 0));
    $("#cards").innerHTML = list.map((a) => `<article class="card entry">${art(a.root || a.id)}
      <span class="tags">${a.task ? `<span class="tag">${esc(a.task)}</span>` : ""}${a.modelBytes ? `<span class="tag">${esc(bytes(a.modelBytes))}</span>` : ""}</span>
      <span class="title">${esc(a.name)}</span>
      <span class="desc">${esc(a.tagline ?? "")}</span>
      <span class="entry-actions">
        <a class="button primary" href="${esc(s.openBase + (a.entry ?? `${a.id}/`))}" rel="noopener">${esc(s.open)}${ICON.right}</a>
      </span>
    </article>`).join("");
  };
  wireSort(main, draw);
  draw("featured");
}

// ---------------------------------------------------------------- buckets
// Check an object: the page fetches it from the hub's object store, hashes it
// with the address's own hash, and the kernel's accept rule (HK-10) says
// whether these are the addressed bytes.
// ---------------------------------------------------------------- buckets
// Storage at one address. The hub answers the Hugging Face bucket API itself
// for the κ buckets it keeps, every block checked, and passes any other public
// bucket through from huggingface.co with `x-hub-source: huggingface`; the
// page shows which of the two each answer was. Nothing here writes.
const bucketApi = (path) => `${chrome.api}/api/buckets/${path}`;
// The most files a bucket may hold and still be listed whole to find its skills.
const SKILL_SCAN = 5000;
const sourceOf = (r) => (r.headers.get("x-hub-source") === "huggingface" ? "huggingface" : "hub");
const sourceTag = (s, source) => `<span class="pill source-${source}" title="${esc(s.sourceHints[source])}">${esc(s.sources[source])}</span>`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
const startLines = (s, vars) => s.start.map((c) => copyLine(fill(c, vars))).join("");

// A sheet over the page, as Hugging Face opens "Sync this bucket": the commands are one press away and the page
// under it stays one screen. A native dialog, so Escape, focus and the backdrop are the browser's.
const sheet = (id, title, body) => `<dialog class="sheet" id="${id}" aria-labelledby="${id}-title">
  <header><h2 id="${id}-title">${esc(title)}</h2><button type="button" class="control square" data-close aria-label="${esc(screens.buckets.close)}" title="${esc(screens.buckets.close)}">${ICON.close}</button></header>
  <div class="sheet-body">${body}</div></dialog>`;
const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");

// A list that is longer than the screen scrolls inside its own frame, so the page itself never does.
function fit() {
  for (const el of document.querySelectorAll("[data-fit]")) {
    el.style.maxHeight = "none";
    const top = el.getBoundingClientRect().top + scrollY;
    const below = $(".shell").getBoundingClientRect().bottom + scrollY - (top + el.offsetHeight);
    el.style.maxHeight = `${Math.max(160, innerHeight - top - below)}px`;
  }
}
addEventListener("resize", fit);

function drawBuckets(main) {
  const s = screens.buckets;
  main.innerHTML = `
    <div class="bucket-land">
    <section class="bucket-hero">
      <h1>${esc(s.heading)}</h1>
      <p class="hero-lead">${esc(s.lead)}</p>
      <form class="check" id="open"><label class="field search">${ICON.search}<input id="bucket-name" spellcheck="false" autocomplete="off" autofocus placeholder="${esc(s.openPlaceholder)}" aria-label="${esc(s.openPlaceholder)}" /></label>
        <button type="submit" class="button primary">${esc(s.open)}${ICON.right}</button></form>
      ${copyLine(s.command)}
      <ul class="works" aria-label="${esc(s.providers)}">${[...s.live.map((p) => [...p, false]), ...s.planned.map((p) => [...p, true])].map(([logo, name, soon]) => `<li${soon ? ` class="soon" title="${esc(s.soon)}"` : ""}>${LOGO[logo]}${esc(name)}</li>`).join("")}<li class="works-label">${esc(s.soon)}</li></ul>
      <p class="hero-note"><button type="button" data-sheet="use">${esc(s.startTitle)}</button><button type="button" data-sheet="check-sheet">${esc(s.checkTitle)}</button></p>
    </section>
    <section class="panel results bucket-browse" aria-labelledby="browse-title">
      <div class="browse-bar"><h2 id="browse-title">${esc(s.browse)}</h2><span id="browse-count" class="meta"></span>
        <div class="browse-filter" id="browse-filter" role="group" aria-label="${esc(s.filterBy)}">${[["", s.allSources], ...Object.entries(s.sources)].map(([key, label], i) => `<button type="button" data-source="${esc(key)}" aria-pressed="${i === 0}">${esc(label)}</button>`).join("")}</div></div>
      <div id="browse" class="browse-list" data-fit></div>
    </section>
    </div>
    ${sheet("use", s.startTitle, `${copyLine(s.command)}${startLines(s, { ns: "<namespace>", id: "<namespace>/<name>", path: "<path>", name: "<name>" })}`)}
    ${sheet("check-sheet", s.checkTitle, `<p>${esc(s.checkLead)}</p>
      <form class="check" id="check"><label class="field search">${ICON.search}<input id="address" spellcheck="false" autocomplete="off" placeholder="${esc(s.placeholder)}" aria-label="${esc(s.placeholder)}" /></label>
        <button type="submit" class="button primary">${esc(s.check)}</button></form>
      <div class="verdict" id="object" hidden></div>
      ${copyLine(s.objectCommand)}
      <p class="sheet-foot"><button type="button" class="link" id="example">${esc(s.exampleLabel)}</button><a class="link" data-in href="${href(ROUTE_PATH[s.docsRoute])}">${esc(s.docs)}</a></p>`)}`;
  const open = (name) => {
    const clean = name.trim().replace(/^hf:\/\/buckets\//, "").replace(/^\/+|\/+$/g, "");
    if (clean) go(href(`buckets/${clean.split("/").slice(0, 2).map(encodeURIComponent).join("/")}/`));
  };
  $("#open").addEventListener("submit", (event) => { event.preventDefault(); open($("#bucket-name").value); });
  // The public buckets of the namespaces the page features. The one field searches them as it is typed in, and the
  // filter narrows them to one source; Enter still opens whatever name is in the field.
  let rows = [];
  let source = "";
  const show = () => {
    const list = $("#browse");
    if (!list) return;
    const q = $("#bucket-name").value.trim().toLowerCase().replace(/^hf:\/\/buckets\//, "");
    const hit = rows.filter((b) => (!source || b.source === source) && b.id.toLowerCase().includes(q));
    $("#browse-count").textContent = String(hit.length);
    list.innerHTML = hit.length ? hit.map((b) => {
      const [ns, ...rest] = b.id.split("/");
      return `<a class="browse-row" data-in href="${href(`buckets/${encPath(b.id)}/`)}">
        ${ICON.bucket}<strong><span class="ns">${esc(ns)}/</span>${esc(rest.join("/"))}</strong>
        <span class="meta">${esc(fill(s.files, { n: b.totalFiles ?? 0 }))} · ${esc(bytes(b.size))}</span>${ICON.right}</a>`;
    }).join("") : `<p class="browse-none">${esc(q ? fill(s.noMatch, { q }) : s.noneHere)}</p>`;
    fit();
  };
  $("#bucket-name").addEventListener("input", show);
  $("#browse-filter").addEventListener("click", (event) => {
    const pick = event.target.closest("[data-source]");
    if (!pick) return;
    source = pick.dataset.source;
    for (const b of $$("#browse-filter [data-source]")) b.setAttribute("aria-pressed", String(b === pick));
    show();
  });
  Promise.all(s.featured.map(async (ns) => {
    try {
      const r = await fetch(bucketApi(encodeURIComponent(ns)), { signal: AbortSignal.timeout(30000) });
      return r.ok ? (await r.json()).map((b) => ({ ...b, source: sourceOf(r) })) : [];
    } catch { return []; }
  })).then((found) => {
    rows = found.flat();
    if (!rows.length && $("#browse")) { $("#browse").closest("section").hidden = true; return; }
    show();
  });
  $("#example").addEventListener("click", () => { $("#address").value = s.example; $("#check").requestSubmit(); });
  $("#check").addEventListener("submit", async (event) => {
    event.preventDefault();
    const box = $("#object");
    const address = $("#address").value.trim();
    const m = address.match(/^(blake3|sha256):([0-9a-f]{64})$/);
    box.hidden = false;
    box.className = "verdict";
    if (!m) { box.innerHTML = `<p>${esc(s.verdicts.invalid)}</p>`; return; }
    box.innerHTML = "<p>...</p>";
    let code = 0;
    let size = 0;
    try {
      const r = await fetch(`${chrome.api}/api/v1/objects/${address}`, { signal: AbortSignal.timeout(20000) });
      if (r.ok) {
        const body = new Uint8Array(await r.arrayBuffer());
        size = body.length;
        const observed = m[1] === "blake3" ? blake3Hex(body) : [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].map((b) => b.toString(16).padStart(2, "0")).join("");
        const request = new Uint8Array(81);
        request.set([2]); request.set(hex(m[2]), 1); request.set(hex(observed), 33);
        request.set(u64(size), 65); request.set(u64(size), 73);
        code = (await kernel.dispatch(request))[0];
      }
    } catch {
      code = 0;
    }
    box.className = `verdict ${code === 20 ? "ok" : code === 21 ? "bad" : ""}`;
    box.innerHTML = `<p>${esc(fill(s.verdicts[code] ?? s.verdicts[0], { size: bytes(size) }))}</p>`;
  });
}

// ---------------------------------------------------------------- compute
// Every provider of open-model inference, each with its own published price and specs (HK-104). The page ranks
// nothing itself: the reader picks one fact and web/compute.mjs puts the rows in the order hubOrder gives (HK-103),
// saying in a line which order that is. What a provider's pages do not state is written in words, never as zero.
async function drawCompute(main) {
  const s = screens.compute;
  const turn = routing;
  const head = (n) => `<section class="bucket-hero compute-hero">
      <h1>${esc(s.heading)}</h1>
      <p class="hero-lead">${esc(s.lead)}</p>
      <p class="compute-state"><span class="pill" id="compute-count">${n === null ? "" : esc(fill(s.count, { n }))}</span><span class="status wait" id="compute-status">${esc(s.status)}</span><span class="pill quiet">${esc(s.endpoint)}</span></p>
    </section>`;
  main.innerHTML = `<div class="bucket-land compute">${head(null)}<section class="panel results compute-table" aria-busy="true"></section></div>`;
  let listing, C;
  try {
    [listing, C] = await Promise.all([
      fetch(new URL(s.rows, root)).then((r) => { if (!r.ok) throw new Error(s.failed); return r.json(); }),
      import("./compute.mjs"),
    ]);
  } catch {
    if (turn === routing) $(".compute-table").outerHTML = `<section class="panel note-panel">${esc(s.failed)}</section>`;
    return;
  }
  if (turn !== routing) return;
  const rows = listing.rows;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const marks = new Map(s.marks.map(([id, file, tone]) => [id, { file, tone }]));
  const none = `<span class="unstated">${esc(s.none)}</span>`;
  const mark = (r) => (marks.has(r.id) ? `<img class="provider-mark ${esc(marks.get(r.id).tone)}" src="${href(s.logos + marks.get(r.id).file)}" alt="" loading="lazy" decoding="async" />` : `<span class="provider-mark text" aria-hidden="true">${esc(r.name.slice(0, 1))}</span>`);
  const pick = (r) => `${href("compute/")}?provider=${encodeURIComponent(r.id)}`;
  const price = (p) => (p ? `<span class="num">${esc(C.dollars(p.input))} / ${esc(C.dollars(p.output))}</span>` : none);
  const size = (n) => (Number.isInteger(n) ? `<span class="num">${esc(context(n))}</span>` : none);
  const proof = (r) => { const [label, hint] = s.evidence[r.evidence] ?? [r.evidence, ""]; return `<span class="evidence ${esc(r.evidence)}" title="${esc(hint)}">${esc(label)}</span>`; };
  // What a tool on the person's own machine said when asked. Nothing is asked until the reader presses the button.
  const asked = new Map();
  const local = (r) => {
    if (!r.local) return "";
    const state = !r.local.address ? (r.local.speaks === "receipts" ? "app" : "tab") : asked.has(r.id) ? C.localStatus(r.local, asked.get(r.id)) : "unasked";
    return `<span class="local ${state}">${esc(s.local[state])}</span>`;
  };
  let sort = s.sorts[0];
  const table = () => {
    const [key, , want, line] = sort;
    const list = C.sorted(rows, key, want, s.ranks);
    return `<div class="browse-bar"><h2 id="compare-title">${esc(s.compare)}</h2>
        <div class="browse-filter compute-sorts" role="group" aria-label="${esc(s.sortBy)}">${s.sorts.map(([k, label]) => `<button type="button" data-sort="${esc(k)}" aria-pressed="${k === key}">${esc(label)}</button>`).join("")}</div></div>
      <p class="sort-line" aria-live="polite">${esc(line)}${key ? ` ${esc(s.unstated)}` : ""}</p>
      <div class="compare-wrap"><table class="compare" aria-labelledby="compare-title">
        <thead><tr><th scope="col">${esc(s.columns.provider)}</th><th scope="col">${esc(s.columns.kind)}</th><th scope="col">${esc(s.columns.evidence)}</th><th scope="col">${esc(s.columns.pricing)}</th>${s.sameModels.map(([, label]) => `<th scope="col" class="money" title="${esc(s.perMillion)}">${esc(label)}</th>`).join("")}<th scope="col" class="money">${esc(s.columns.context)}</th><th scope="col" class="money">${esc(s.columns.models)}</th></tr></thead>
        <tbody>${list.map((r) => `<tr>
          <th scope="row"><a href="${pick(r)}" data-provider="${esc(r.id)}">${mark(r)}<span>${esc(r.name)}</span></a></th>
          <td>${esc(s.kinds[r.kind] ?? r.kind)}${local(r)}</td>
          <td>${proof(r)}</td>
          <td>${esc(s.pricing[r.pricing] ?? r.pricing)}</td>
          ${s.sameModels.map(([id]) => `<td class="money">${price(r.same_model?.[id])}</td>`).join("")}
          <td class="money">${size(r.context)}</td>
          <td class="money">${Number.isInteger(r.models) ? `<span class="num">${r.models}</span>` : none}</td></tr>`).join("")}</tbody></table></div>
      <p class="fine">${esc(s.perMillion)}. ${esc(fill(s.priceNote, { date: listing.read }))}</p>
      <p class="fine local-ask"><button type="button" class="button" id="ask-local">${esc(s.local.ask)}</button><span>${esc(s.local.hint)}</span></p>`;
  };
  const pairs = (list) => `<dl class="facts">${list.filter(([, v]) => v !== undefined).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v === null || v === "" ? none : v}</dd></div>`).join("")}</dl>`;
  const out = (url, label) => `<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}${ICON.external}</a>`;
  const detail = (r) => {
    const d = s.detail;
    const models = [...(r.cheapest ? [{ ...r.cheapest, tag: d.cheapest }] : []), ...r.examples.filter((e) => e.model !== r.cheapest?.model)];
    return `<p class="provider-head">${mark(r)}<span>${esc(r.summary)}</span></p>
      <p class="provider-tags">${proof(r)}<span>${esc(s.kinds[r.kind] ?? r.kind)}</span>${local(r)}</p>
      ${pairs([[d.pricing, esc(s.pricing[r.pricing] ?? r.pricing)], [d.context, Number.isInteger(r.context) ? esc(context(r.context)) : null], [d.models, Number.isInteger(r.models) ? String(r.models) : null],
        [d.free, r.free && esc(r.free)], [d.payment, r.payment && esc(r.payment)], [d.hardware, r.hardware && esc(r.hardware)], [d.limits, r.limits && esc(r.limits)], [d.data, r.data && esc(r.data)],
        [d.api, r.api ? esc(s.apis[r.api] ?? r.api) : null]])}
      ${models.length ? `<table class="compare models"><thead><tr><th scope="col">${esc(d.model)}</th><th scope="col" class="money">${esc(d.input)}</th><th scope="col" class="money">${esc(d.output)}</th></tr></thead>
        <tbody>${models.map((m) => `<tr><th scope="row">${esc(m.model)}${m.tag ? `<span class="unstated"> ${esc(m.tag)}</span>` : ""}</th><td class="money"><span class="num">${esc(C.dollars(m.input))}</span></td><td class="money"><span class="num">${esc(C.dollars(m.output))}</span></td></tr>`).join("")}</tbody></table>
        <p class="fine">${esc(s.perMillion)}</p>` : ""}
      ${r.price_note ? `<p class="fine">${esc(r.price_note)}</p>` : ""}
      <p class="fine">${esc(fill(d.read, { date: r.read }))}</p>
      <p class="sheet-foot">${out(r.site, fill(d.visit, { name: r.name }))}${[...new Set([r.source, ...r.price_sources])].filter((u) => /^https:\/\//.test(u ?? "")).map((u) => out(u, new URL(u).hostname + new URL(u).pathname.replace(/\/$/, ""))).join("")}</p>`;
  };
  const grid = `<section class="panel results compute-marks" aria-labelledby="marks-title">
      <div class="browse-bar"><h2 id="marks-title">${esc(s.grid)}</h2></div>
      <ul class="marks">${C.sorted(rows, "", "low").map((r) => `<li><a href="${pick(r)}" data-provider="${esc(r.id)}" title="${esc(r.name)}">${mark(r)}<span>${esc(r.name)}</span></a></li>`).join("")}</ul>
      <p class="fine">${esc(s.ownership)}</p></section>`;
  main.innerHTML = `<div class="bucket-land compute">${head(rows.length)}${grid}
    <section class="panel results compute-table" id="compute-table">${table()}</section></div>
    <dialog class="sheet provider" id="provider" aria-labelledby="provider-title"><header><h2 id="provider-title"></h2><button type="button" class="control square" data-close aria-label="${esc(s.close)}" title="${esc(s.close)}">${ICON.close}</button></header><div class="sheet-body"></div></dialog>`;
  $("#compute-status").title = fill(s.statusHint, { date: listing.read });
  fit();
  const sheetEl = $("#provider");
  const show = (id) => {
    const r = byId.get(id);
    if (!r) return;
    $("#provider-title").textContent = r.name;
    $(".sheet-body", sheetEl).innerHTML = detail(r);
    if (!sheetEl.open) sheetEl.showModal();
  };
  // A provider that is open is a link: the address says which, and closing it says none.
  sheetEl.addEventListener("close", () => { if (new URLSearchParams(location.search).has("provider")) history.replaceState(null, "", href("compute/")); });
  main.addEventListener("click", async (event) => {
    const a = event.target.closest("a[data-provider]");
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
      event.preventDefault();
      history.replaceState(null, "", a.getAttribute("href"));
      show(a.dataset.provider);
      return;
    }
    const by = event.target.closest("[data-sort]");
    if (by) {
      sort = s.sorts.find(([k]) => k === by.dataset.sort) ?? s.sorts[0];
      $("#compute-table").innerHTML = table();
      fit();
      return;
    }
    if (event.target.closest("#ask-local")) {
      const tools = rows.filter((r) => r.local?.address);
      const answers = await Promise.all(tools.map((r) => C.probe(r.local)));
      if (turn !== routing) return;
      tools.forEach((r, i) => asked.set(r.id, answers[i]));
      $("#compute-table").innerHTML = table();
      fit();
    }
  });
  const open = new URLSearchParams(location.search).get("provider");
  if (open) show(open);
}

// The page's own answer as JSON, named in the head, so an agent reading the page reads the API and not the markup.
function alternate(path) {
  let link = $('link[rel="alternate"][type="application/json"]');
  if (!link) { link = document.createElement("link"); link.rel = "alternate"; link.type = "application/json"; document.head.append(link); }
  link.href = bucketApi(path);
}

async function drawNamespace(main, ns) {
  const s = screens.buckets;
  ns = decodeURIComponent(ns);
  alternate(encodeURIComponent(ns));
  main.innerHTML = `<div class="lead bucket-lead"><h1 class="crumbs"><a data-in href="${href("buckets/")}">${esc(s.title)}</a> / ${esc(ns)}</h1><span id="bucket-source"></span>${copyLine(fill(s.start[0], { ns }))}</div>
    <div id="buckets-list" class="bucket-list" data-fit>...</div>`;
  const list = $("#buckets-list");
  try {
    const r = await fetch(bucketApi(encodeURIComponent(ns)), { signal: AbortSignal.timeout(30000) });
    const rows = r.ok ? await r.json() : [];
    if (!rows.length) { list.innerHTML = `<p class="panel note-panel">${esc(fill(s.empty, { ns }))}</p>`; return; }
    $("#bucket-source").innerHTML = sourceTag(s, sourceOf(r));
    list.innerHTML = rows.map((b) => `<a class="card entry bucket" data-in href="${href(`buckets/${encPath(b.id)}/`)}">
      <strong>${ICON.bucket}${esc(b.id.split("/").slice(1).join("/"))}</strong>
      <span class="meta">${esc(fill(s.files, { n: b.totalFiles ?? 0 }))} · ${esc(bytes(b.size))}${b.updatedAt ? ` · ${esc(fill(s.updated, { date: day(b.updatedAt) }))}` : ""}</span></a>`).join("");
  } catch {
    list.innerHTML = `<p class="panel note-panel">${esc(s.failed)}</p>`;
  }
  fit();
}

async function drawBucket(main, ns, name, prefix) {
  const s = screens.buckets;
  ns = decodeURIComponent(ns); name = decodeURIComponent(name); prefix = decodeURIComponent(prefix);
  const id = `${ns}/${name}`;
  alternate(`${encPath(id)}/tree${prefix ? `/${encPath(prefix)}` : ""}`);
  const crumbs = [`<a data-in href="${href("buckets/")}">${esc(s.title)}</a>`, `<a data-in href="${href(`buckets/${encPath(ns)}/`)}">${esc(ns)}</a>`, `<a data-in href="${href(`buckets/${encPath(id)}/`)}">${esc(name)}</a>`];
  let at = "";
  for (const part of prefix.split("/").filter(Boolean)) { at = at ? `${at}/${part}` : part; crumbs.push(`<a data-in href="${href(`buckets/${encPath(id)}/tree/${encPath(at)}`)}">${esc(part)}</a>`); }
  main.innerHTML = `<div class="lead bucket-lead"><h1 class="crumbs">${crumbs.join(" / ")}</h1>
      <button type="button" class="control square" data-copy="${esc(id)}" title="${esc(s.copyName)}" aria-label="${esc(s.copyName)}">${ICON.copy}</button><span id="bucket-source"></span>
      <label class="field compact search">${ICON.search}<input id="bucket-filter" spellcheck="false" autocomplete="off" placeholder="${esc(s.filter)}" aria-label="${esc(s.filter)}" /></label></div>
    <section id="skill-card" class="panel skill-card" hidden></section>
    <div class="bucket-grid">
      <section class="panel bucket-files">
        <div id="skill-tabs" class="browse-filter skill-tabs" role="group" hidden><button type="button" data-view="skills" aria-pressed="true">${esc(s.skills)}</button><button type="button" data-view="files" aria-pressed="false">${esc(s.filesLabel)}</button></div>
        <div id="skill-list" class="browse-list skill-list" data-fit hidden></div>
        <div class="bucket-bar row"><span></span><span>${esc(s.name)}</span><span class="size">${esc(s.size)}</span><span class="when">${esc(s.updatedCol)}</span><span></span></div>
        <div id="bucket-tree" class="bucket-tree" data-fit>...</div>
      </section>
      <aside class="bucket-side">
        <button type="button" class="button primary" data-sheet="sync">${ICON.down}${esc(s.sync)}</button>
        <dl class="facts" id="bucket-facts"></dl>
      </aside>
    </div>
    ${sheet("sync", s.sync, `<div id="sync-lines"></div>`)}`;
  const tree = $("#bucket-tree");
  $("#bucket-filter").addEventListener("input", (event) => {
    const q = event.target.value.trim().toLowerCase();
    for (const row of main.querySelectorAll("#bucket-tree .row, #skill-list .browse-row")) row.hidden = !row.dataset.name.includes(q);
  });
  const view = (which) => {
    for (const b of $$("#skill-tabs [data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === which));
    $("#skill-list").hidden = which !== "skills";
    tree.hidden = which === "skills";
    tree.previousElementSibling.hidden = which === "skills";
    fit();
  };
  $("#skill-tabs").addEventListener("click", (event) => { const b = event.target.closest("[data-view]"); if (b) view(b.dataset.view); });
  try {
    const [info, r] = await Promise.all([
      fetch(bucketApi(encPath(id)), { signal: AbortSignal.timeout(30000) }),
      fetch(bucketApi(`${encPath(id)}/tree${prefix ? `/${encPath(prefix)}` : ""}?recursive=false`), { signal: AbortSignal.timeout(30000) }),
    ]);
    if (!info.ok) { tree.innerHTML = `<p>${esc(fill(s.missing, { id }))}</p>`; return; }
    const b = await info.json();
    const source = sourceOf(info);
    const resolve = (path) => `${chrome.api}/buckets/${encPath(id)}/resolve/${path}`;
    const fetchLine = (path, shown = path) => (source === "hub" ? fill(s.fetch, { url: resolve(shown) }) : fill(s.start[1], { id, path }));
    $("#bucket-source").innerHTML = sourceTag(s, source);
    $("#sync-lines").innerHTML = source === "hub" ? copyLine(fetchLine("", "<path>"))
      : `${copyLine(s.command)}${copyLine(fill(s.start[2], { id, name }))}${copyLine(fetchLine("<path>"))}`;
    $("#bucket-facts").innerHTML = [[s.totalSize, bytes(b.size)], [s.filesLabel, String(b.totalFiles ?? 0)], [s.lastUpdated, day(b.updatedAt)]]
      .filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
    const entries = r.ok ? await r.json() : [];
    entries.sort((x, y) => (x.type === y.type ? x.path.localeCompare(y.path) : x.type === "directory" ? -1 : 1));
    tree.parentElement.classList.toggle("undated", !entries.some((e) => e.uploadedAt ?? e.mtime));
    tree.innerHTML = entries.map((e) => {
      const leaf = e.path.split("/").pop();
      const when = `<span class="when">${esc(day(e.uploadedAt ?? e.mtime))}</span>`;
      if (e.type === "directory") return `<a class="row" data-in data-name="${esc(leaf.toLowerCase())}" href="${href(`buckets/${encPath(id)}/tree/${encPath(e.path)}`)}">${ICON.folder}<span class="name">${esc(leaf)}</span><span></span>${when}<span class="acts">${ICON.right}</span></a>`;
      const url = resolve(encPath(e.path));
      return `<div class="row" data-name="${esc(leaf.toLowerCase())}">${ICON.file}<span class="name">${esc(leaf)}</span><span class="size">${esc(bytes(e.size))}</span>${when}
        <span class="acts"><a class="control square" href="${esc(url)}" download="${esc(leaf)}" title="${esc(s.download)}" aria-label="${esc(s.download)}">${ICON.down}</a>
        <button type="button" class="control square" data-copy="${esc(fetchLine(e.path, encPath(e.path)))}" title="${esc(s.copy)}" aria-label="${esc(s.copy)}">${ICON.copy}</button></span></div>`;
    }).join("") || `<p>${esc(fill(s.empty, { ns: id }))}</p>`;
    // A folder that holds SKILL.md is a skill, named by that file's own front matter (HK-94).
    const read = async (folder) => {
      const r = await fetch(resolve(encPath(`${folder ? `${folder}/` : ""}SKILL.md`)), { signal: AbortSignal.timeout(30000) });
      return r.ok ? skillOf(await r.text()) : null;
    };
    if (entries.some((e) => e.type === "file" && e.path.split("/").pop() === "SKILL.md")) {
      const skill = await read(prefix).catch(() => null);
      if (skill) {
        const card = $("#skill-card");
        card.hidden = false;
        card.innerHTML = `<div><span class="skill-kind">${esc(s.skill)}</span><h2>${esc(skill.name)}</h2><p>${esc(skill.description)}</p></div>${copyLine(`hf://buckets/${id}/${prefix}`)}`;
      }
    }
    // A bucket's skills come from its file listing alone. Only a bucket small enough to list whole is asked.
    if ((b.totalFiles ?? 0) <= SKILL_SCAN) {
      const all = await fetch(bucketApi(`${encPath(id)}/tree${prefix ? `/${encPath(prefix)}` : ""}?recursive=true`), { signal: AbortSignal.timeout(30000) });
      const folders = all.ok ? skillsIn(await all.json(), prefix) : [];
      if (folders.length) {
        const list = $("#skill-list");
        list.innerHTML = folders.map((folder) => `<a class="browse-row" data-in data-name="${esc(folder.toLowerCase())}" data-skill="${esc(folder)}" href="${href(`buckets/${encPath(id)}/tree/${encPath(folder)}`)}">
          ${ICON.file}<strong>${esc(folder.split("/").pop())}</strong><span class="meta"></span>${ICON.right}</a>`).join("");
        $("#skill-tabs").hidden = false;
        $("#skill-tabs [data-view=skills]").textContent = `${s.skills} ${folders.length}`;
        view("skills");
        for (const row of list.querySelectorAll("[data-skill]")) {
          read(row.dataset.skill).then((skill) => {
            if (!skill) return;
            row.querySelector("strong").textContent = skill.name;
            row.querySelector(".meta").textContent = skill.description;
            row.dataset.name = `${row.dataset.name} ${skill.name} ${skill.description}`.toLowerCase();
          }).catch(() => {});
        }
      }
    }
  } catch {
    tree.innerHTML = `<p>${esc(s.failed)}</p>`;
  }
  fit();
}

// ---------------------------------------------------------------- signature
// The page fetches the model's manifest and the witness's Sigstore bundle,
// checks the bundle against the trust roots the model pins (sigstore.mjs), and
// the kernel's trust rule (HK-14) decides the label from those checks.
const CHECKS = ["chain", "time", "log", "signature", "identity", "subject", "predicate"];
let manifestIndex, witnessBundle;
async function signature(m, t) {
  const cell = $("#signed");
  manifestIndex ??= fetch(new URL("data/manifests/index.json", root)).then((r) => (r.ok ? r.json() : { manifests: [] })).catch(() => ({ manifests: [] }));
  const entry = (await manifestIndex).manifests.find((x) => x.repo.toLowerCase() === m.id.toLowerCase());
  let facts = null;
  let manifest = null;
  if (entry) {
    witnessBundle ??= fetch(new URL("data/manifests/witness.sigstore.json", root)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [body, bundle] = await Promise.all([
      fetch(new URL(`data/manifests/${entry.repo}.json`, root)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
      witnessBundle,
    ]);
    manifest = JSON.parse(new TextDecoder().decode(body));
    facts = bundle ? await verifyBundle(bundle, body, t.policy) : null;
  }
  const request = new Uint8Array(11);
  request[0] = 5;
  // A manifest that claims a witness but has no bundle counts as signed and
  // failing, so the kernel says it does not check out rather than unsigned.
  request[1] = entry ? 1 : 0;
  CHECKS.forEach((c, i) => { request[2 + i] = facts?.[c] ? 1 : 0; });
  request[9] = 1;
  request[10] = 0;
  const label = (await kernel.dispatch(request))[0];
  const when = facts?.signedAt ? `${new Date(facts.signedAt * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
  cell.className = `signed s${label}`;
  cell.innerHTML = `<strong>${esc(fill(t.labels[label] ?? t.labels[3], { owner: m.id.split("/")[0] }))}</strong>${
    entry ? `<p>${esc(t.witness)} ${when ? esc(fill(t.logged, { when })) : ""}</p>
      <ul class="checks">${CHECKS.map((c) => `<li class="${facts?.[c] ? "ok" : "no"}">${facts?.[c] ? ICON.check : ICON.close}${esc(t.checks[c])}</li>`).join("")}</ul>
      <p><code>${esc(t.manifest)} sha256:${esc(entry.sha256.slice(0, 16))}...</code> · ${esc(String(entry.files))} files (${esc(String(manifest.files.filter((f) => f.witnessed).length))} ${esc(t.witnessed)}) · ${esc(String(entry.tensors))} tensors</p>` : ""}`;
  return { manifest, label };
}

// ---------------------------------------------------------------- verify
// The page measures and the kernel judges: for each source the page fetches
// one addressed file through the hub's /via/<source> route and hashes it; the
// kernel's accept rule (HK-10) says whether that copy matches its address, and
// its verdict rule (HK-13) turns the copies' results into what the page says.
const hex = (s) => Uint8Array.from(s.match(/../g).map((b) => parseInt(b, 16)));
const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
async function verify(m, v, tree) {
  const button = $("#verify");
  const box = $("#verdict");
  // Every file a witness addressed, not only the ones Hugging Face published
  // an address for: the smallest is usually a few hundred bytes.
  const known = await addresses(await release(m.id));
  const files = (await tree())
    .map((f) => ({ ...f, address: f.lfs?.oid ?? f.oid, usable: known.get(f.path)?.sha256 ?? null }))
    .filter((f) => f.size > 0 && (/^[0-9a-f]{64}$/.test(f.address ?? "") || f.usable));
  const file = files.sort((a, b) => a.size - b.size)[0];
  const held = new Set(m.sources ?? []);
  const pick = v.sources.filter(([label]) => held.has(label)).slice(0, 4);
  if (!file || !pick.length) return;
  const expected = hex(/^[0-9a-f]{64}$/.test(file.address ?? "") ? file.address : file.usable);
  button.disabled = true;
  box.hidden = false;
  box.className = "verdict";
  box.innerHTML = `<p>${esc(fill(v.checking, { file: file.path, n: pick.length }))}</p>`;
  const started = performance.now();
  const results = await Promise.all(pick.map(async ([label, via]) => {
    try {
      const r = await fetch(`${chrome.api}/via/${via}/${m.id}/resolve/${m.revision ?? "main"}/${file.path}`, { signal: AbortSignal.timeout(v.timeoutMs) });
      if (!r.ok) return [label, 0];
      const body = new Uint8Array(await r.arrayBuffer());
      const observed = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
      const request = new Uint8Array(81);
      request.set([2]); request.set(expected, 1); request.set(observed, 33);
      request.set(u64(file.size), 65); request.set(u64(body.length), 73);
      return [label, (await kernel.dispatch(request))[0]];
    } catch {
      return [label, 0];
    }
  }));
  const codes = results.map(([, c]) => c);
  const verdict = (await kernel.dispatch(new Uint8Array([4, ...codes, 0, 0, 0, 0].slice(0, 5))))[0];
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");
  const named = (code) => list(results.filter(([, c]) => c === code).map(([l]) => l));
  const text = fill(v.verdicts[verdict] ?? v.verdicts[0], { ms: Math.round(performance.now() - started), sources: named(verdict === 2 ? 21 : 20) });
  box.className = `verdict ${verdict === 1 ? "ok" : verdict === 2 ? "bad" : ""}`;
  box.innerHTML = `<p><strong>${esc(text)}</strong></p>
    <ul>${results.map(([label, c]) => `<li class="r${c}"><span>${esc(label)}</span><span>${esc(v.rows[c] ?? v.rows[0])}</span></li>`).join("")}</ul>
    <p class="note">${esc(file.path)} · ${esc(bytes(file.size))} · <code>${esc((/^[0-9a-f]{64}$/.test(file.address ?? "") ? file.address : file.usable).slice(0, 16))}</code> · ${esc(v.note)}</p>`;
  button.disabled = false;
}

// ---------------------------------------------------------------- docs
function drawDocs(main) {
  const s = screens.docs;
  const table = (cols, rows, code) => `<div class="scroll"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r) => `<tr>${r.map((v, i) => `<td${code.includes(i) ? "" : ' class="prose"'}>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const cmd = (c) => `<div class="get">${copyLine(c, "command copy")}</div>`;
  const sections = s.sections.map((x) => `<section id="${esc(x.id)}"><h2>${esc(x.title)}</h2>
    ${x.body.map((p) => `<p>${esc(p)}</p>`).join("")}${(x.commands ?? []).map(cmd).join("")}</section>`).join("");
  const toc = [...s.sections.map((x) => [x.id, x.title]), ["record", s.record.title], ["routes", s.endpointsTitle], ["answers", s.answersTitle]];
  main.innerHTML = `
    <div class="doc-grid">
      <nav class="panel toc" aria-label="On this page">${toc.map(([id, t]) => `<a href="${href("docs/")}#${esc(id)}">${esc(t)}</a>`).join("")}</nav>
      <article class="panel doc">
        <div class="lead"><h1>${esc(s.title)}</h1></div>
        <p class="intro">${esc(s.lead)}</p>
        ${sections}
        <section id="record"><h2>${esc(s.record.title)}</h2><p>${esc(s.record.lead)}</p>
          ${table(["Field", "What it holds"], s.record.fields, [0])}
          ${table(["Plan", "What the kernel decides"], s.record.plans.map(([n, t]) => [String(n), t]), [0])}</section>
        <section id="routes"><h2>${esc(s.endpointsTitle)}</h2>${table(s.columnsRoutes, s.endpoints, [0, 1])}</section>
        <section id="answers"><h2>${esc(s.answersTitle)}</h2>${table(s.columnsAnswers, s.answers, [0, 1, 2])}</section>
        <p><a class="button" data-in href="${href(ROUTE_PATH[s.backRoute])}">${esc(s.back)}${ICON.right}</a></p>
      </article>
    </div>`;
}

boot().catch((error) => {
  $("#main").innerHTML = `<section class="panel note-panel">The hub could not start: ${esc(error.message)}</section>`;
});
