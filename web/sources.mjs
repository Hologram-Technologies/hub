// The catalogues the hub reads by itself, as a page reads them (HK-116): data/sources/sources.json names each
// catalogue's source and listing by κ, and every block read after it is checked against the κ it was asked by before
// anything in it is drawn. A block that is not its κ is refused; nothing here takes a host's word.
//
// A listing holds a catalogue's claims in model order, cut into pages of one block each, and says how many claims each
// page holds and the model it starts with (tools/sources/claim.mjs). So claim n is one block away, and so is the first
// model at or after a name: a page of the grid reads one or two blocks whatever the catalogue's size.
import { blake3, toHex } from "./kappa/storage/hash.mjs";
import { unwrap } from "./kappa/storage/kappa-blocks.mjs";

export const SOURCES = "hologram.index.sources/1";

/** The κ label of a block: `blake3:` and the hex of its BLAKE3 hash. */
export const kappaOf = (block) => `blake3:${toHex(blake3(block))}`;

/** The value a block carries, refused unless the block is the κ it was asked by. */
export function read(kappa, block) {
  if (kappaOf(block) !== kappa) throw Object.assign(new Error(`this block is not ${kappa}`), { code: "index.kappa" });
  return unwrap(block);
}

/**
 * The catalogues published beside the page, or null where there are none (the Pages mirror carries none). `base` is
 * the URL of data/sources/.
 */
export async function openSources(base, { fetchImpl = fetch } = {}) {
  let roots;
  try {
    const r = await fetchImpl(new URL("sources.json", base));
    if (!r.ok) return null;
    const json = await r.json();
    if (json?.format !== SOURCES || typeof json.roots !== "object") return null;
    roots = json.roots;
  } catch {
    return null;
  }
  const opened = new Map();
  const block = async (name, kappa) => {
    const r = await fetchImpl(new URL(`${name}/blocks/${kappa.slice("blake3:".length)}`, base));
    if (!r.ok) throw Object.assign(new Error(`${name}: ${kappa} is not served`), { code: "index.missing" });
    return read(kappa, new Uint8Array(await r.arrayBuffer()));
  };
  return {
    names: Object.keys(roots),
    /** One catalogue's listing: its size, its pages by κ, and reads of its claims. */
    open(name) {
      const root = roots[name];
      if (!root || !/^blake3:[0-9a-f]{64}$/.test(root.listing ?? "")) return Promise.resolve(null);
      if (!opened.has(name)) opened.set(name, (async () => {
        const top = await block(name, root.listing);
        if (top.kind !== "hologram.index.listing/1" || top.source !== root.source || top.pages.length !== top.counts?.length) {
          throw Object.assign(new Error(`${name}: the listing is not the one its root names`), { code: "index.listing" });
        }
        const starts = [];
        let at = 0;
        for (const n of top.counts) { starts.push(at); at += n; }
        const pages = new Map();
        const page = (i) => {
          if (!pages.has(i)) pages.set(i, block(name, top.pages[i]).then((p) => {
            if (p.claims.length !== top.counts[i] || p.claims[0]?.model !== top.firsts[i]) throw Object.assign(new Error(`${name}: page ${i} is not the page its listing describes`), { code: "index.listing" });
            return p.claims;
          }));
          return pages.get(i);
        };
        const pageOf = (n) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= n) lo = mid; else hi = mid - 1; } return lo; };
        return {
          name, total: at, read: top.read,
          /** Claims n to n + count, in model order. */
          async slice(n, count) {
            const out = [];
            for (let i = pageOf(n); out.length < count && i < top.pages.length; i += 1) {
              const claims = await page(i);
              out.push(...claims.slice(Math.max(0, n - starts[i]), Math.max(0, n - starts[i]) + count - out.length));
            }
            return out;
          },
          /** Up to `count` claims whose model begins with `prefix`, case aside. */
          async startingWith(prefix, count) {
            const want = prefix.toLowerCase();
            let i = 0;
            for (let j = 0; j < top.firsts.length; j += 1) if (top.firsts[j].toLowerCase() <= want) i = j;
            const out = [];
            for (; out.length < count && i < top.pages.length; i += 1) {
              const claims = await page(i);
              const hits = claims.filter((c) => c.model.toLowerCase().startsWith(want));
              out.push(...hits.slice(0, count - out.length));
              if (claims.length && claims[claims.length - 1].model.toLowerCase() > want && !claims[claims.length - 1].model.toLowerCase().startsWith(want)) break;
            }
            return out;
          },
        };
      })());
      return opened.get(name);
    },
  };
}
