// A read the catalogue's root names never changes. The root carries the digest
// of every order and postings file and the place of every row, so the root's
// own digest, the file and the bytes asked for name what comes back. Such a
// read is made once: again in the same tab it is the same answer, and on a
// later visit it comes from the device, for as long as the root is the same.
//
// The store is the browser's Cache Storage, one cache a root. A new root opens
// a new cache and the old ones are dropped, so nothing read under one root can
// answer under another, and what is kept is bounded by one catalogue.

const KEPT = "hub-kept-";

// A device with no store, or one that refuses: every read goes to the network.
export const nothingKept = { get: async () => null, put: async () => {} };

export function kept(store, under, read) {
  const asked = new Map();
  return (url, from, length) => {
    const name = `${under} ${url} ${from}+${length}`;
    if (!asked.has(name)) {
      const answer = (async () => {
        const had = await store.get(name).catch(() => null);
        if (had) return had;
        const bytes = await read(url, from, length);
        await store.put(name, bytes).catch(() => {});
        return bytes;
      })();
      asked.set(name, answer);
      // A read that failed is asked again rather than remembered as a failure.
      answer.catch(() => asked.delete(name));
    }
    return asked.get(name);
  };
}

export async function deviceStore(under) {
  if (!globalThis.caches) return nothingKept;
  try {
    for (const key of await caches.keys()) if (key.startsWith(KEPT) && key !== KEPT + under) await caches.delete(key);
    const cache = await caches.open(KEPT + under);
    const at = (name) => new Request(new URL(`kept/${encodeURIComponent(name)}`, location.origin));
    return {
      get: async (name) => { const r = await cache.match(at(name)); return r ? new Uint8Array(await r.arrayBuffer()) : null; },
      put: async (name, bytes) => { await cache.put(at(name), new Response(bytes)); },
    };
  } catch {
    return nothingKept;
  }
}
