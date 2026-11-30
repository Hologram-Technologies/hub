// gethologram.ai at Cloudflare's edge. The site's files are published on IPFS (docs/holospace.md); every file of one
// build is named by the build's IPFS root and its path, so the edge keeps each under exactly that key: one lookup,
// and a key never names other bytes. A deploy publishes a new root, the next lookups use new keys, and nothing stale
// is ever served. Everything that is not the site's own static content (the edge's API, model files, the Spaces,
// the guide a tool gets at /) goes to the server untouched, as it did before this Worker.

const ORIGIN = "https://gethologram.ai";
// The site's static files, by extension, and its pages that are the same for every reader.
const STATIC = /\.(?:mjs|js|css|json|holo|wasm|woff2?|svg|png|jpe?g|webp|ico|md)$/;
const PAGES = /^\/(?:models|docs|buckets|app)\/(?:[^?#]*\/)?$/;
// Never the site's static content: the edge, model files, the Spaces and their object store, and the
// tokens.css a sealed Space is given in place of the site's own.
const DYNAMIC = /^\/(?:api|via|spaces|datasets|kit|objects)\/|\/resolve\/|^\/tokens\.css$|\/user-access-report$/;
const ROOT_TTL_MS = 30_000;

let root = { cid: null, at: 0 };

/** The IPFS root the server publishes now, from its own answer for /, held for 30 seconds. */
async function currentRoot() {
  if (root.cid && Date.now() - root.at < ROOT_TTL_MS) return root.cid;
  const response = await fetch(`${ORIGIN}/`, { method: "HEAD", headers: { "user-agent": "Mozilla/5.0 gethologram-edge", accept: "text/html" } });
  const cid = response.headers.get("x-ipfs-roots")?.split(",")[0]?.trim();
  if (cid && /^baf[a-z2-7]+$/.test(cid)) root = { cid, at: Date.now() };
  return root.cid;
}

// A tool asking for / gets the plain-text guide (the server decides by User-Agent, as deploy/caddy does); every
// other reader of / gets the site's page, which is the same for all of them and so is kept like any page.
const TOOL = /^(curl|Wget|HTTPie|xh)\//;
const isPage = (url, request) => PAGES.test(url.pathname) || (url.pathname === "/" && !TOOL.test(request.headers.get("user-agent") ?? ""));
const isSite = (url, request) => !DYNAMIC.test(url.pathname) && (STATIC.test(url.pathname) || isPage(url, request));

// The modules the page loads, found by following hub.mjs's imports. A browser finds them one level at a time, a
// round trip per level; named in a Link header with the page, they are all asked for at once. Worked out once per
// root and kept under it, like every other file of the build.
const IMPORT = /(?:import|export)\s*(?:[^"'`;]*?\sfrom\s*)?["']([^"']+\.m?js)["']|import\(\s*["']([^"']+\.m?js)["']\s*\)/g;
async function modulesOf(cid, ctx) {
  const cache = caches.default;
  const key = new Request(`${ORIGIN}/__ipfs/${cid}/preload`);
  const kept = await cache.match(key);
  if (kept) return kept.json();
  const seen = new Set();
  let level = ["/hub.mjs"];
  while (level.length && seen.size < 64) {
    const next = [];
    await Promise.all(level.map(async (path) => {
      if (seen.has(path)) return;
      seen.add(path);
      const response = await fetch(`${ORIGIN}${path}`);
      if (!response.ok) return;
      const text = await response.text();
      for (const match of text.matchAll(IMPORT)) {
        const target = new URL(match[1] ?? match[2], `${ORIGIN}${path}`);
        // prism-code's node.mjs is its Node entry, imported only when it runs under Node; a browser never loads it.
        if (target.origin === ORIGIN && !seen.has(target.pathname) && !target.pathname.endsWith("/node.mjs")) next.push(target.pathname);
      }
    }));
    level = next;
  }
  const list = [...seen];
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(list), { headers: { "content-type": "application/json", "cache-control": "public, max-age=31536000, immutable" } })));
  return list;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if ((request.method !== "GET" && request.method !== "HEAD") || !isSite(url, request)) return fetch(request);

    const cid = await currentRoot().catch(() => null);
    if (!cid) return fetch(request);
    const answer = await this.site(request, url, cid, ctx);
    // A page tells the browser every module it is about to need, so they come in one round trip, not one per level.
    // They are written into the page's <head>, not sent as a Link header: on this zone Cloudflare turns Link headers
    // into 103 Early Hints, and with those Chrome's return visits stalled before the kernel loaded.
    if (answer.status === 200 && (answer.headers.get("content-type") ?? "").startsWith("text/html")) {
      const modules = await modulesOf(cid, ctx).catch(() => []);
      if (modules.length) {
        const tags = modules.map((path) => `<link rel="modulepreload" href="${path}">`).join("");
        return new HTMLRewriter().on("head", { element(head) { head.append(tags, { html: true }); } }).transform(answer);
      }
    }
    return answer;
  },

  async site(request, url, cid, ctx) {
    const cache = caches.default;
    // A page answers HTML or a redirect depending on what the reader accepts, so pages are keyed by that too.
    const kind = isPage(url, request) ? (request.headers.get("accept")?.includes("text/html") ? "html" : "other") : "file";
    const key = new Request(`${ORIGIN}/__ipfs/${cid}/${kind}${url.pathname}${url.search}`);

    const kept = await cache.match(key);
    if (kept) return served(kept, "HIT", cid, request, kind !== "file");

    const response = await fetch(request);
    // Kept only if the server answered from this same root: a deploy landing between the two requests is not filed
    // under the old key.
    const from = response.headers.get("x-ipfs-roots")?.split(",")[0]?.trim();
    if (response.status === 200 && from === cid) {
      const copy = new Response(response.clone().body, response);
      copy.headers.set("x-browser-cache-control", response.headers.get("cache-control") ?? "");
      copy.headers.set("cache-control", "public, max-age=31536000, immutable");
      ctx.waitUntil(cache.put(key, copy));
    }
    return served(response, "MISS", cid, request, kind !== "file");
  },
};

/** The answer as the reader gets it. Its ETag is the file's own content ID (the last of X-Ipfs-Roots), so a
 *  browser asking again is answered 304 here, at the edge, with no bytes. A file is fresh for a minute; a page is
 *  asked about every time. The edge's Age is dropped: the browser's minute starts when it gets the answer. */
function served(response, status, cid, request, page) {
  const out = new Response(response.body, response);
  out.headers.delete("x-browser-cache-control");
  out.headers.delete("age");
  const file = out.headers.get("x-ipfs-roots")?.split(",").pop()?.trim();
  if (file && /^baf[a-z2-7]+$/.test(file)) out.headers.set("etag", `"${file}"`);
  out.headers.set("cache-control", page ? "public, no-cache" : "public, max-age=60");
  out.headers.set("x-edge", `${status} /ipfs/${cid}`);
  const held = request.headers.get("if-none-match");
  const etag = out.headers.get("etag");
  if (etag && held && held.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) {
    out.headers.delete("content-length");
    return new Response(null, { status: 304, headers: out.headers });
  }
  return out;
}
