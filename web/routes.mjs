// One list of routes to a model's blocks, for the browser and the device alike (HK-112). A route is who is asked;
// it is never trusted for what it sends, since web/containers.mjs checks every block against its address. Whether a
// route is used is the kernel's hubRoute rule table (app/tools/specs/), which Lean proves; tests/containers/routes.mjs
// holds this file to it on every case, sharing no code.
//
// The order is always the same: what the device holds, the device's own program, the hub's block holder, holders
// found by asking a router for the revision's CID, then plain hosts of the file's bytes. The reader's hubSource word
// (HK-83) walks it; a model with no holder at all still reads, from the plain hosts, checked block by block.
import { blocksProvider, rangeProvider } from "./containers.mjs";

export class RouteRefused extends Error { constructor(code, message) { super(message); this.code = code; } }
const refuse = (code, message) => { throw new RouteRefused(code, message); };

/** The router asked who provides a CID: IPFS's public delegated routing service, read without credentials. */
export const ROUTER = "https://delegated-ipfs.dev";
const KINDS = ["device", "blocks", "gateway", "range"];

// Whether a route to bytes is used.
export function routeDecision({ source, form, place, secret }) {
  if (secret === "carried") return "refuse";
  if (form === "other") return "refuse";
  if (source === "found" && form === "loopback") return "refuse";
  if (source === "found" && place === "private") return "refuse";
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
  let u; try { u = new URL(url); } catch { return { source, form: "other", place: "private", secret: "none" }; }
  const { loop, place } = placeOf(u.hostname);
  const form = u.protocol === "https:" ? "https" : u.protocol === "http:" && loop ? "loopback" : "other";
  return { source, form, place, secret: u.username || u.password || u.search || u.hash ? "carried" : "none" };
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
      const out = new Array(entries.length); let next = 0;
      await Promise.all(Array.from({ length: Math.min(parallel, entries.length) }, async () => { while (next < entries.length) { const i = next++; out[i] = await one(entries[i].cid); } }));
      return out;
    },
  };
}

/** The reader's providers for the used routes of one pinned revision, in order. */
export function providersOf(used, pin, fetchImpl = fetch) {
  return used.map((r) => {
    if (r.kind === "range") return rangeProvider(`range ${r.url}`, (f) => `${r.url}/${pin.repo}/resolve/${pin.commit}/${f.path.split("/").map(encodeURIComponent).join("/")}`, fetchImpl);
    if (r.kind === "gateway") return gatewayProvider(`gateway ${r.url}`, r.url, fetchImpl);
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
 * addresses of the peers that say they serve blocks over HTTP. The answer is only a list of whom to ask. A router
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
    const urls = p?.Schema === "peer" && Array.isArray(p.Protocols) && p.Protocols.includes("transport-ipfs-gateway-http") && Array.isArray(p.Addrs)
      ? p.Addrs.map(httpsOf).filter(Boolean) : [];
    if (!urls.length) { other += 1; continue; }
    for (const u of urls) if (!holders.includes(u) && holders.length < most) holders.push(u);
  }
  return { holders, other, answered: true };
}
