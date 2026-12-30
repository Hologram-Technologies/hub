// The hub read from any of its mirrors (HK-118): the local runner reads the kernel, the signed index, the witness
// manifests and the address snapshot from the first mirror that answers, so no one host is needed for it to run.
//
// Every mirror serves the same build's files at the same paths. What the runner reads from them is checked on
// arrival (the index and manifests by their Sigstore bundles, the kernel by the examples it replays, a file by the
// address the index names), so a mirror is trusted for nothing and any of them will do.
//
//   MIRRORS="https://holohub.io/,https://hologram-technologies.github.io/hub/" node runner/serve.mjs

export const MIRRORS = ["https://holohub.io/", "https://hologram-technologies.github.io/hub/"];

/** The mirror list from a comma-separated setting, each base ending in "/"; the default when none is named. */
export function mirrorsFrom(setting) {
  const named = String(setting ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => (s.endsWith("/") ? s : `${s}/`));
  for (const base of named) if (!/^https?:\/\//.test(base)) throw Object.assign(new Error(`a mirror is an http(s) base URL: ${base}`), { code: "mirror.url" });
  return named.length ? named : MIRRORS;
}

/**
 * A fetch that reads a path under the first mirror from each mirror in turn: the next is asked when one cannot be
 * reached, answers 5xx, or does not hold the path (404; a mirror may hold less than another). Any other URL is
 * fetched as asked. The last answer is given when no mirror holds the path; a failure to reach every mirror is thrown.
 */
export function mirrored(mirrors, fetchImpl = globalThis.fetch) {
  const [first] = mirrors;
  return async function fetchFromMirrors(input, init) {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(first) || input instanceof Request) return fetchImpl(input, init);
    const path = url.slice(first.length);
    let last = null, error = null;
    for (const base of mirrors) {
      try {
        const response = await fetchImpl(base + path, init);
        if (response.status < 500 && response.status !== 404) return response;
        last = response;
      } catch (e) {
        // An aborted request is the caller's own timeout or cancel, not a mirror that is down.
        if (init?.signal?.aborted) throw e;
        error = e;
      }
    }
    if (last) return last;
    throw error;
  };
}
