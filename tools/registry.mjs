// Writes the registry manifests the site carries as plain files (HK-107), so an Ollama client pulls a GGUF model the
// signed index holds from the published files alone:
//
//   node tools/registry.mjs <built index dir> <out dir> [--store https://huggingface.co] [--only owner/repo,...] [--keep <dir>] [--budget <seconds>]
//
//   <out>/v2/<owner>/<repo>/manifests/<tag>   the manifest, byte for byte as Hugging Face gives it to Ollama
//   <out>/_redirects                          the one rule: a blob is a redirect to the store that holds it by SHA-256
//   <out>/data/registry/root.json             every manifest published, by path, size, SHA-256 and κ
//
// A manifest is published only when the kernel's hubTag rule says so (web/registry.mjs): it names exactly one model,
// by the SHA-256 and size of a file the signed record names. So a published manifest says nothing about a model's
// bytes that the signed index does not, and the client checks every blob against its SHA-256 itself. A tag Hugging
// Face refuses is left out; an answer that is neither a manifest nor a refusal stops the build, so a failing network
// is never read as a refusal.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { blake3, toHex } from "../web/kappa/hash.mjs";
import { REGISTRY_FORMAT, REGISTRY_ROOT, blobRule, candidateTags, heldFile, manifestPath, modelOf, tagDecision, tagFacts } from "../web/registry.mjs";

export class RegistryRefused extends Error {}
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** κ of an object's bytes: its BLAKE3 label. */
export const kappaOf = (bytes) => `blake3:${toHex(blake3(bytes))}`;

/** The manifest Hugging Face gives Ollama for a tag: its bytes, or null when it refuses the tag. */
export async function askManifest(store, repo, tag, fetcher = fetch) {
  for (let attempt = 0; ; attempt += 1) {
    let r;
    try {
      r = await fetcher(`${store}/v2/${repo}/manifests/${tag}`, { headers: { "user-agent": "ollama/0 (holohub registry tree)" }, redirect: "error" });
    } catch (error) {
      if (attempt >= 8) throw new RegistryRefused(`${repo}:${tag}: ${store} did not answer (${error.message})`);
      await new Promise((done) => setTimeout(done, Math.min(1000 * 2 ** attempt, 60000)));
      continue;
    }
    if (r.status === 200) return new Uint8Array(await r.arrayBuffer());
    if ([400, 401, 403, 404].includes(r.status)) return null;
    // Asked to slow down, the build waits as long as it is told and asks again; it does not give up on a busy hour.
    const told = r.status === 429 ? Number(r.headers.get("retry-after") ?? /t=(\d+)/.exec(r.headers.get("ratelimit") ?? "")?.[1] ?? 30) : NaN;
    if (attempt >= (r.status === 429 ? 12 : 4)) throw new RegistryRefused(`${repo}:${tag}: ${store} answered ${r.status}, neither a manifest nor a refusal`);
    await new Promise((done) => setTimeout(done, Number.isFinite(told) ? Math.min(told + 1, 330) * 1000 : 1000 * 2 ** attempt));
  }
}

// An answer kept from an earlier run, by repository, revision and tag: a revision's manifests do not change, so a
// release asks Hugging Face only about revisions it has not asked about. A kept answer is judged again like a new one.
async function kept(keep, name, ask, open) {
  if (!keep) return open() ? ask() : undefined;
  const at = join(keep, name);
  try {
    const was = await readFile(at);
    return was.length ? new Uint8Array(was) : null;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!open()) return undefined;
  const bytes = await ask();
  await mkdir(dirname(at), { recursive: true });
  await writeFile(at, bytes ?? new Uint8Array(0));
  return bytes;
}

function parse(bytes) {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return null; }
}

/** Builds the tree for the records of a built index. Returns the root it wrote. */
export async function buildRegistry(indexDir, out, { store = "https://huggingface.co", only = null, keep = null, budget = Infinity, fetcher = fetch, log = () => {} } = {}) {
  const index = JSON.parse(await readFile(join(indexDir, "root.json"), "utf8"));
  const tags = [];
  const repos = index.records.map((r) => r.repo).filter((repo) => !only || only.includes(repo)).sort();
  await rm(join(out, "v2"), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // A release is not held up by a slow store: past the budget, tags not yet asked about wait for the next release,
  // which finds this one's answers kept. The root says how many wait, and every manifest it does name is whole.
  const until = Date.now() + budget * 1000;
  let next = 0, pending = 0;
  const work = async () => {
    while (next < repos.length) {
      const repo = repos[next++];
      const record = JSON.parse(await readFile(join(indexDir, "models", `${repo}.json`), "utf8"));
      if (!record.files.some((f) => f.path.endsWith(".gguf") && f.sha256)) continue;
      for (const tag of candidateTags(record)) {
        const bytes = await kept(keep, `${repo}@${record.revision}/${tag}`, () => askManifest(store, repo, tag, fetcher), () => Date.now() < until);
        if (bytes === undefined) { pending += 1; continue; }
        const manifest = bytes && parse(bytes);
        if (tagDecision(tagFacts(manifest, record)) !== "publish") continue;
        const model = modelOf(manifest), path = manifestPath(repo, tag);
        await mkdir(dirname(join(out, path)), { recursive: true });
        await writeFile(join(out, path), bytes);
        tags.push({ repo, revision: record.revision, tag, path, size: bytes.length, sha256: sha256(bytes), kappa: kappaOf(bytes),
          model: { digest: model.digest, size: model.size, file: heldFile(model, record).path } });
        log(`${repo}:${tag}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 2 }, work));
  tags.sort((a, b) => (a.path < b.path ? -1 : 1));
  const root = { format: REGISTRY_FORMAT, store, rule: blobRule(store), pending, tags };
  await writeFile(join(out, "_redirects"), root.rule);
  await mkdir(dirname(join(out, REGISTRY_ROOT)), { recursive: true });
  await writeFile(join(out, REGISTRY_ROOT), JSON.stringify(root, null, 1) + "\n");
  return root;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [indexDir, out, ...rest] = process.argv.slice(2);
  const opt = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  if (!indexDir || !out) { console.error("usage: node tools/registry.mjs <built index dir> <out dir> [--store <origin>] [--only <repo,...>] [--keep <dir>] [--budget <seconds>]"); process.exit(2); }
  try {
    const root = await buildRegistry(indexDir, out, { store: opt("--store"), only: opt("--only")?.split(","), keep: opt("--keep"), budget: opt("--budget") ? Number(opt("--budget")) : undefined });
    console.log(`registry: ${root.tags.length} manifests of ${new Set(root.tags.map((t) => t.repo)).size} models, ${root.pending} tags left for the next release, κ of the root ${kappaOf(await readFile(join(out, REGISTRY_ROOT)))}`);
  } catch (error) {
    if (!(error instanceof RegistryRefused)) throw error;
    console.error(`refused: ${error.message}`);
    process.exit(1);
  }
}
