// The revision descriptor CID a record of the signed index names (HK-87).
//
// holohub.io pins each repository's descriptor and block lists (deploy/publish/containers.mjs) and says which at
// /_hologram/containers. That answer is not signed, so the index build does not take it on trust: it reads each named
// descriptor, block by checked block, and writes its CID into the record only when the descriptor is the record's own
// repository and commit. Once written, the CID is under the index root's signature like every other field, and a
// reader can open the revision from the record alone.
import { blocksProvider, memoryCache, openReader } from "../web/containers.mjs";

const HUB = "https://holohub.io/_hologram/containers";

/** The pins holohub.io answers, by repository; an empty map when it does not answer. */
export async function pinsOf({ url = HUB, fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    return r.ok ? await r.json() : {};
  } catch { return {}; }
}

/** A function that sets or removes `record.containers`, reading descriptors from `base`. */
export function revisionsFrom({ pins, base = HUB, fetchImpl = fetch, log = () => {} }) {
  const reader = openReader({ providers: [blocksProvider("holohub.io", base, fetchImpl)], cache: memoryCache() });
  return async function withRevision(record) {
    delete record.containers;
    const pin = pins[record.repo];
    if (!pin || pin.commit !== record.revision) return record;
    try {
      const rev = await reader.revision(pin.revision);
      if (rev.repo !== record.repo || rev.commit !== record.revision) {
        log(`containers: ${record.repo} pin ${pin.revision} is ${rev.repo}@${rev.commit}, not this record; left out`);
        return record;
      }
      record.containers = { revision: pin.revision };
    } catch (error) {
      log(`containers: ${record.repo} pin ${pin.revision} could not be read (${error.code ?? error.message}); left out`);
    }
    return record;
  };
}
