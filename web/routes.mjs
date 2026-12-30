// One list of routes to a model's blocks, for the browser and the device alike (HK-112). A route is who is asked;
// it is never trusted for what it sends, since web/containers.mjs checks every block against its address. Whether a
// route is used is the kernel's hubRoute rule table (app/tools/specs/), which Lean proves; tests/containers/routes.mjs
// holds this file to it on every case, sharing no code.
//
// The order is always the same: what the device holds, the device's own program, the hub's block holder, holders
// found by asking a router for the revision's CID, then plain hosts of the file's bytes. The reader's hubSource word
// (HK-83) walks it; a model with no holder at all still reads, from the plain hosts, checked block by block.
import { blocksProvider, openReader, rangeProvider } from "./containers.mjs";

export class RouteRefused extends Error { constructor(code, message) { super(message); this.code = code; } }
const refuse = (code, message) => { throw new RouteRefused(code, message); };

/** The router asked who provides a CID: IPFS's public delegated routing service, read without credentials. */
export const ROUTER = "https://delegated-ipfs.dev";
const KINDS = ["device", "blocks", "gateway", "range"];

// Whether a route to bytes is used.
export function routeDecision({ origin, form, secret }) {
  if (secret === "carried") return "refuse";
  if (form === "other") return "refuse";
  if (origin === "inward") return "refuse";
  return "use";
}

const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid)$/i;
function privateV4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host); if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((n) => Number(n) > 255)) return true;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
/** Whether a URL's host is this machine, and whether it is a private or local one. An IPv6 literal that is not plainly global counts as private. */
function placeOf(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host === "::1" || /^127\./.test(host)) return { loop: true, place: "private" };
  const v4 = privateV4(host); if (v4 !== null) return { loop: false, place: v4 ? "private" : "public" };
  if (host.includes(":")) return { loop: false, place: /^[23][0-9a-f]{3}:/.test(host) && !/^2001:db8:/.test(host) ? "public" : "private" };
  if (!host.includes(".") || LOCAL_NAME.test(host) || /^\d+$/.test(host) || /^0x/i.test(host)) return { loop: false, place: "private" };
  return { loop: false, place: "public" };
}

// The facts hubRoute judges by. A route that does not read as a URL is in no form the reader asks.
export function routeFacts(url, source) {
  // A route a router gave stands as found only when its host is a public one; to this machine or a private network it
  // stands as inward. A listed route is the hub's or the device's own choice, wherever it points.
  const origin = (inward) => source === "listed" ? "listed" : inward ? "inward" : "found";
  let u; try { u = new URL(url); } catch { return { origin: origin(true), form: "other", secret: "none" }; }
  const { loop, place } = placeOf(u.hostname);
  const form = u.protocol === "https:" ? "https" : u.protocol === "http:" && loop ? "loopback" : "other";
  return { origin: origin(loop || place === "private"), form, secret: u.username || u.password || u.search || u.hash ? "carried" : "none" };
}

/** A route's address without a trailing slash: the form every reader appends a path to. */
const baseOf = (url) => { const u = new URL(url); return `${u.origin}${u.pathname.replace(/\/+$/, "")}`; };

/**
 * The routes a reader is given, in the one order, each admitted by hubRoute. `routes` are `{kind, url}` with kind
 * device, blocks, gateway or range; `found` are URLs a router gave. Returns the used routes and what was refused.
 */
export function admit({ routes = [], found = [] }) {
  const used = [], refused = [], seen = new Set();
  for (const r of routes) if (!KINDS.includes(r?.kind)) refuse("route.kind", `a route is ${KINDS.join(", ")}, not ${r?.kind}`);
  const take = (kind, url, source) => {
    if (routeDecision(routeFacts(url, source)) !== "use") { refused.push({ kind, url: String(url), source }); return; }
    const at = baseOf(url), key = `${kind === "range" ? "range" : "blocks"} ${at}`;
    if (seen.has(key)) return; seen.add(key);
    used.push({ kind, url: at, source });
  };
  const listed = (kind) => routes.filter((r) => r.kind === kind).forEach((r) => take(kind, r.url, "listed"));
  listed("device"); listed("blocks"); listed("gateway");
  for (const url of found) take("gateway", url, "found");
  listed("range");
  return { used, refused };
}

/** The routes every reader of a hub starts from: the hub's own block holder, and the hub as a plain host of file bytes. */
export const hubRoutes = (hub) => [{ kind: "blocks", url: `${hub}/_hologram/containers` }, { kind: "range", url: hub }];

/**
 * A trustless IPFS gateway as a holder: GET /ipfs/{cid}?format=raw, one block a request. It has no batch form, so a
 * run of blocks is asked a few at a time.
 */
export function gatewayProvider(name, base, fetchImpl = fetch, parallel = 8) {
  const one = async (cid) => {
    const r = await fetchImpl(`${base}/ipfs/${cid}?format=raw`, { headers: { accept: "application/vnd.ipld.raw" } });
    if (r.status === 404 || r.status === 410) return null;
    if (!r.ok) refuse("provider.status", `${name} answered ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  return {
    name, kind: "blocks", one,
    async many(_file, entries) {
      // A holder without the first block of a run is not asked for the rest: a hub that keeps lists and no weights
      // costs one request a run, not one a block.
      const out = new Array(entries.length).fill(null); let next = 1;
      out[0] = await one(entries[0].cid); if (!out[0]) return out;
      await Promise.all(Array.from({ length: Math.min(parallel, entries.length) }, async () => { while (next < entries.length) { const i = next++; out[i] = await one(entries[i].cid); } }));
      return out;
    },
  };
}

/**
 * A fetch that gives up: `first` ms for the answer to start, `whole` ms for all of it. A route that never answers,
 * or starts and stalls, then fails like any other, and the reader asks the next one. The limits are for the largest
 * thing asked of a route (a run of blocks, about 32 MB), so they cut off a dead route, not a slow one.
 */
export function timed(fetchImpl = fetch, { first = 15_000, whole = 180_000, rest = 60_000 } = {}) {
  // A route cut off for silence is left alone for `rest` ms: a dead route costs its limit once, not once a run.
  const resting = new Map();
  return async (url, init = {}) => {
    const origin = new URL(url).origin;
    if ((resting.get(origin) ?? 0) > Date.now()) throw new RouteRefused("route.resting", `${origin} gave no answer a moment ago`);
    const stop = new AbortController();
    const started = setTimeout(() => stop.abort(new RouteRefused("route.silent", `no answer from ${new URL(url).origin} in ${first} ms`)), first);
    const ended = setTimeout(() => stop.abort(new RouteRefused("route.stalled", `${new URL(url).origin} did not finish in ${whole} ms`)), whole);
    const done = () => { clearTimeout(started); clearTimeout(ended); };
    try {
      const r = await fetchImpl(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal });
      clearTimeout(started);
      // The body is read here, under the same limit, so a route that stalls mid-answer is cut off too.
      const body = r.status === 204 || r.status === 304 || init.method === "HEAD" ? null : await r.arrayBuffer();
      return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
    } catch (e) {
      if (!stop.signal.aborted) throw e;
      resting.set(origin, Date.now() + rest); throw stop.signal.reason;
    } finally { done(); }
  };
}

/** The reader's providers for the used routes of one pinned revision, in order. Every route is asked under a time limit. */
export function providersOf(used, pin, plainFetch = fetch, limits = undefined) {
  // A single block is small, so a holder asked a block a request gets a shorter limit than one asked a whole run.
  const fetchImpl = timed(plainFetch, limits), oneBlock = timed(plainFetch, limits ?? { first: 8_000, whole: 30_000 });
  return used.map((r) => {
    if (r.kind === "range") return rangeProvider(`range ${r.url}`, (f) => `${r.url}/${pin.repo}/resolve/${pin.commit}/${f.path.split("/").map(encodeURIComponent).join("/")}`, fetchImpl);
    // A page on another origin cannot send a holder's batch form (a JSON POST needs a preflight the holder does not
    // answer), so there a holder is asked a block a request, which any origin may do.
    const batch = typeof location === "undefined" || new URL(r.url).origin === location.origin;
    if (r.kind === "gateway" || !batch) return gatewayProvider(`${r.kind} ${r.url}`, r.url, oneBlock);
    return blocksProvider(`${r.kind} ${r.url}`, r.url, fetchImpl);
  });
}

/** The HTTPS address a multiaddr names, or null: /dns|dns4|dns6|ip4|ip6/<host>/tcp/<port>/https (or /tls/http). */
export function httpsOf(multiaddr) {
  const m = /^\/(dns|dns4|dns6|ip4|ip6)\/([^/]+)\/tcp\/(\d{1,5})\/(https|tls\/http)$/.exec(String(multiaddr)); if (!m) return null;
  const host = m[1] === "ip6" ? `[${m[2]}]` : m[2], port = Number(m[3]);
  if (port < 1 || port > 65535 || /[\s@?#\\]/.test(m[2])) return null;
  return `https://${host}${port === 443 ? "" : `:${port}`}`;
}

/**
 * Who provides a CID, as the router answers (Delegated Routing V1, GET /routing/v1/providers/{cid}): the HTTPS
 * addresses its peers list. The answer is only a list of whom to ask. A router
 * that does not answer in time, or answers anything else, gives no holders: a lookup never fails a read.
 */
export async function findHolders({ router = ROUTER, cid, fetchImpl = fetch, ms = 2500, most = 8 }) {
  const none = { holders: [], other: 0, answered: false };
  if (routeDecision(routeFacts(router, "listed")) !== "use" || !/^[a-z2-7]{20,120}$/.test(cid ?? "")) return none;
  let body;
  try {
    const r = await fetchImpl(`${baseOf(router)}/routing/v1/providers/${cid}`, { headers: { accept: "application/json" }, credentials: "omit", signal: AbortSignal.timeout(ms) });
    if (r.status === 404) return { ...none, answered: true };
    if (!r.ok) return none;
    body = await r.json();
  } catch { return none; }
  const peers = Array.isArray(body?.Providers) ? body.Providers : [];
  const holders = []; let other = 0;
  for (const p of peers) {
    // A peer that lists an HTTPS address says by it that it serves blocks over HTTP; what it sends is checked anyway.
    const urls = p?.Schema === "peer" && Array.isArray(p.Addrs) ? p.Addrs.map(httpsOf).filter(Boolean) : [];
    if (!urls.length) { other += 1; continue; }
    // Only an address hubRoute would use takes one of the few places: a router cannot crowd real holders out with
    // addresses that will be refused.
    for (const u of urls) if (!holders.includes(u) && holders.length < most && routeDecision(routeFacts(u, "found")) === "use") holders.push(u);
  }
  return { holders, other, answered: true };
}

/**
 * The reader of one pinned revision, for the browser and the device alike: the listed routes, and what the router
 * names for the revision's CID, admitted by hubRoute and handed to the reader in the one order. `pin` is
 * `{repo, commit, revision}`; `cache` is `{get(cid), put(cid, bytes)}`. Resolves with the reader, the revision's
 * descriptor (checked against the pin) and the routes used.
 */
export async function readerFor({ pin, routes, router = null, cache, fetchImpl = fetch, limits = undefined, log = () => {} }) {
  const { holders } = router ? await findHolders({ router, cid: pin.revision, fetchImpl }) : { holders: [] };
  const { used, refused } = admit({ routes, found: holders });
  for (const r of refused) log(`route refused (${r.source}): ${r.url}`);
  const reader = openReader({ providers: providersOf(used, pin, fetchImpl, limits), cache, log });
  const rev = await reader.revision(pin.revision, { repo: pin.repo, commit: pin.commit });
  return { reader, rev, routes: used };
}

/** A block cache in the browser's own storage (Cache Storage), so what a page has read it reads again offline. */
export async function browserCache(name = "hub-blocks-1") {
  const store = await caches.open(name), key = (cid) => `/ipfs/${cid}`;
  return {
    get: async (cid) => { const r = await store.match(key(cid)); return r ? new Uint8Array(await r.arrayBuffer()) : null; },
    put: async (cid, bytes) => { await store.put(key(cid), new Response(bytes, { headers: { "content-type": "application/vnd.ipld.raw" } })); },
  };
}

/**
 * Opens a model of a hub in a page: reads the hub's pin for the repository and returns `{pin, rev, bytes(path, from, to)}`
 * whose bytes are checked blocks. Resolves with null when the hub pins no revision of it (the model is not yet
 * addressed by blocks).
 */
export async function openModel({ hub = typeof location === "undefined" ? "https://holohub.io" : location.origin, repo, router = ROUTER, cache, fetchImpl = fetch, log = () => {} }) {
  const r = await fetchImpl(`${hub}/_hologram/containers`);
  const pins = r.ok ? await r.json().catch(() => null) : null;
  if (!pins || typeof pins !== "object") refuse("hub.pins", `${hub} did not say which revisions it pins (${r.status})`);
  const found = Object.values(pins).find((p) => typeof p?.repo === "string" && p.repo.toLowerCase() === String(repo).toLowerCase());
  if (!found || !/^[0-9a-f]{40}$/.test(found.commit ?? "") || typeof found.revision !== "string") return null;
  const pin = { repo: found.repo, commit: found.commit, revision: found.revision };
  const { reader, rev, routes } = await readerFor({ pin, routes: hubRoutes(hub), router, cache: cache ?? await browserCache(), fetchImpl, log });
  const byPath = new Map(rev.files.map((f) => [f.path, f]));
  return {
    pin, rev, routes, files: rev.files, stats: () => Object.fromEntries(reader.stats),
    async *bytes(path, from = 0, to = undefined) {
      const f = byPath.get(path); if (!f) refuse("file.unknown", `${pin.repo} has no file ${path}`);
      yield* reader.bytes(f, from, to ?? f.size);
    },
  };
}
