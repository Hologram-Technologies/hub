// The registry manifests the site carries as plain files (HK-107): what an Ollama client pulls a GGUF model by, with
// no program of the hub answering. Whether a tag's manifest is published is the kernel's hubTag rule table
// (app/tools/specs/), which Lean proves; tests/registry/tree.mjs holds this file to it on every request, sharing no code.

export const REGISTRY_FORMAT = "hologram.hub.registry/1";
export const REGISTRY_ROOT = "data/registry/root.json";
export const MODEL_LAYER = "application/vnd.ollama.image.model";
const DIGEST = /^sha256:[0-9a-f]{64}$/;

// Whether a tag's manifest is published.
export function tagDecision({ manifest, model, address, size }) {
  if (manifest === "refused") return "skip";
  if (model === "other") return "skip";
  if (address === "unknown") return "skip";
  if (size === "differ") return "skip";
  return "publish";
}

/** The one model a manifest names, or null when it names none or several. */
export function modelOf(manifest) {
  const layers = Array.isArray(manifest?.layers) ? manifest.layers.filter((l) => l?.mediaType === MODEL_LAYER) : [];
  return layers.length === 1 ? layers[0] : null;
}

// The facts hubTag judges by: the manifest as Hugging Face gave it (null when it gave none), against the signed record.
export function tagFacts(manifest, record) {
  const reads = manifest?.schemaVersion === 2 && DIGEST.test(manifest?.config?.digest ?? "") && Array.isArray(manifest.layers)
    && manifest.layers.every((l) => DIGEST.test(l?.digest ?? "") && Number.isInteger(l.size) && l.size >= 0);
  if (!reads) return { manifest: "refused", model: "other", address: "unknown", size: "differ" };
  const model = modelOf(manifest);
  const file = model && heldFile(model, record);
  return {
    manifest: "read",
    model: model ? "one" : "other",
    address: file ? "held" : "unknown",
    size: file && file.size === model.size ? "agree" : "differ",
  };
}

/** The GGUF file of the signed record a manifest's model is, by SHA-256, or undefined. */
export function heldFile(model, record) {
  return (record?.files ?? []).find((f) => f.path.endsWith(".gguf") && f.sha256 && `sha256:${f.sha256}` === model.digest);
}

/** Where a tag's manifest sits in the site, exactly the path a registry client asks for. */
export const manifestPath = (repo, tag) => `v2/${repo}/manifests/${tag}`;

/**
 * The one rule a gateway applies beside the files (`_redirects`): a blob is answered by a redirect to the store that
 * holds it by its SHA-256. The client checks every blob against that SHA-256 itself, so the store is not trusted.
 */
export const blobRule = (store) => `/v2/:namespace/:repo/blobs/:digest ${store}/v2/:namespace/:repo/blobs/:digest 302\n`;

/** The tags a record's GGUF files may be pulled by: "latest", and each file's quantization label. Hugging Face decides which exist. */
export function candidateTags(record) {
  const tags = new Set(["latest"]);
  for (const f of record?.files ?? []) {
    const m = /(?:^|[-._/])((?:I?Q\d[A-Za-z0-9_]*)|BF16|F16|F32)\.gguf$/.exec(f.path);
    if (m && !/-\d{5}-of-\d{5}\.gguf$/.test(f.path)) tags.add(m[1]);
  }
  return [...tags].sort();
}
