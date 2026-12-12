// kappa-site-build.mjs (Node): what a publish job writes to every mirror for a site object (kappa-site.mjs).
//
// loaderFiles gives the loader: the service worker's modules unbundled under .kappa/loader/ (the import closure of
// kappa-site-sw.mjs, read from this shell), a one-line kappa-site-sw.mjs at the root that imports them so its scope is
// the whole mirror, and index.html and 404.html as the loader page (a static host answers unknown paths with 404.html,
// so a first visit to any page also reaches the loader). The page registers the worker with the pinned channel and the
// known mirrors, then reloads once; from then on every page comes from the checked site object.
//
// Every mirror gets the same files, so any of them can be the address a person opens.
import { readFile } from "node:fs/promises";
import { dirname, join, normalize, relative } from "node:path";
import { mirrorFiles } from "./kappa-site.mjs";

const enc = new TextEncoder();
const HERE = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

/** The relative import closure of `entry` inside this shell: Map shell-relative path -> bytes. */
export async function closureOf(entry, root = HERE) {
  const out = new Map(), todo = [entry];
  while (todo.length) {
    const rel = todo.pop();
    if (out.has(rel)) continue;
    const bytes = await readFile(join(root, rel));
    out.set(rel, bytes);
    const text = bytes.toString("utf8");
    for (const m of text.matchAll(/(?:^|[;\n])\s*(?:import|export)\s[^;]*?from\s*["'](\.{1,2}\/[^"']+)["']|(?:^|[;\n])\s*import\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const spec = m[1] ?? m[2];
      const next = normalize(join(dirname(rel), spec)).replace(/\\/g, "/");
      if (next.startsWith("..")) throw new Error(`${rel} imports outside the shell: ${spec}`);
      todo.push(next);
    }
  }
  return out;
}

const loaderScript = ({ channel, mirrors, gateways }) => `<script type="module">
const cfg = ${JSON.stringify({ channel, mirrors, gateways })};
const say = (t) => { const m = document.getElementById("m"); if (m) m.textContent = t; };
if (!("serviceWorker" in navigator)) say("This browser cannot check this site by itself. Open it in a current browser or the Hologram app.");
else {
  const q = new URLSearchParams({ channel: cfg.channel, mirrors: JSON.stringify(cfg.mirrors), gateways: JSON.stringify(cfg.gateways) });
  // This mirror's base: the known mirror this address is under, else the origin's root.
  const root = new URL(cfg.mirrors.find((m) => location.href.startsWith(m)) ?? location.origin + "/");
  navigator.serviceWorker.register(new URL("kappa-site-sw.mjs?" + q, root), { type: "module", scope: root.pathname })
    .then(() => navigator.serviceWorker.ready)
    .then(() => { if (!navigator.serviceWorker.controller) location.reload(); else say("Checked, but this page is not in the site."); })
    .catch((e) => say("Could not start the checker: " + e.message));
}
</script>`;
const page = ({ title, channel, mirrors, gateways }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="color-scheme" content="dark light">
<style>html,body{height:100%;margin:0}body{display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;background:#111;color:#bbb}p{margin:0}</style></head>
<body><p id="m">Opening ${title}…</p>
${loaderScript({ channel, mirrors, gateways })}</body></html>
`;

/**
 * The files one mirror serves: the site's blocks and hint (mirrorFiles) plus the loader. `channel` is the site's
 * channel (its first promotion CID), `tip` the newest promotion, `blocks` every block of every promotion and version
 * the mirror keeps, `mirrors` the base URLs of all mirrors (each ends in "/"), `gateways` IPFS trustless gateways.
 * `pages` (path -> bytes), when given, are the site's HTML pages served plainly with the loader added, for readers
 * without JavaScript and for crawlers; assets and data stay blocks only, so a mirror grows by the HTML alone.
 */
export async function mirrorBuild({ channel, tip, blocks, mirrors = [], gateways = [], title = "holohub", pages = new Map() }) {
  const loader = new Map();
  for (const [rel, bytes] of await closureOf("kappa-site-sw.mjs")) loader.set(".kappa/loader/" + rel, bytes);
  loader.set("kappa-site-sw.mjs", enc.encode(`import "./.kappa/loader/kappa-site-sw.mjs";\n`));
  const html = enc.encode(page({ title, channel, mirrors, gateways }));
  loader.set("index.html", html); loader.set("404.html", html);
  // Each page's own HTML at its own path, with the loader added at the top of <head>: a visitor with no JavaScript, or a
  // crawler, reads the page as published (not checked); every other visitor is moved to the checked object at once.
  const script = loaderScript({ channel, mirrors, gateways });
  for (const [path, bytes] of pages) {
    if (!path.endsWith(".html")) continue;
    const text = new TextDecoder().decode(bytes);
    loader.set(path, enc.encode(/<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (h) => h + script) : script + text));
  }
  return mirrorFiles({ channel, tip, blocks, loader });
}
export { relative };
