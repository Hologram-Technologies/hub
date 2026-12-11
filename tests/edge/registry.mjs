// An Ollama or llama.cpp client pulls a GGUF model through the edge as it
// would from huggingface.co (HK-106).
//
//   node tests/edge/registry.mjs <holo url> <index url>
//
// Both clients speak the registry dialect: a manifest for a tag, then a blob
// by its SHA-256. Hugging Face shapes the manifest by the client's name, so
// each is asked as each client. The model's own blob is Hugging Face's
// redirect to the resolve route, which the edge answers with the kernel's file
// decision; every other blob is bytes that must hash to the name asked for.
import { createHash } from "node:crypto";
import { start, handle } from "../../edge/edge.mjs";

const [holo, indexUrl] = process.argv.slice(2);
if (!holo || !indexUrl) {
  console.error("usage: node tests/edge/registry.mjs <holo url> <index url>");
  process.exit(64);
}
await start({ holo, index: indexUrl, huggingFace: true, drain: [] });

const REPO = "bartowski/Qwen_Qwen3-0.6B-GGUF";
const HF = "https://huggingface.co";
const failures = [];
const check = (name, ok, saw = "") => (ok ? console.log(`ok   ${name}`) : failures.push(`${name}: ${saw}`));
const sha256 = (bytes) => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
const viaHub = (path, init = {}) => fetch(`${HF}${path}`, { redirect: "manual", signal: AbortSignal.timeout(30000), ...init });
const viaEdge = (path, init = {}) => handle(new Request(`http://edge${path}`, init));

// Each client's manifest is Hugging Face's, byte for byte.
const manifests = {};
for (const [client, agent] of [["Ollama", "ollama/0.9.0 (amd64 linux) Go/go1.24"], ["llama.cpp", "llama-cpp"]]) {
  for (const tag of ["latest", "Q4_K_M"]) {
    const path = `/v2/${REPO}/manifests/${tag}`;
    const headers = { "user-agent": agent, accept: "application/vnd.docker.distribution.manifest.v2+json" };
    const [theirs, ours] = await Promise.all([viaHub(path, { headers }), viaEdge(path, { headers })]);
    const [a, b] = [await theirs.arrayBuffer(), await ours.arrayBuffer()];
    check(`${client} reads the manifest for ${tag} as huggingface.co gives it`, theirs.status === 200 && ours.status === 200 && sha256(a) === sha256(b),
      `status ${ours.status} (huggingface.co ${theirs.status}), ${b.byteLength} bytes against ${a.byteLength}`);
    // A refusal is not a manifest; the check above has already failed, and the rest reads an empty one.
    try { manifests[`${client}:${tag}`] = JSON.parse(new TextDecoder().decode(b)); } catch { manifests[`${client}:${tag}`] = {}; }
  }
}
// The two clients are not given the same manifest, which is why the client's name is passed on.
check("llama.cpp is told which file the tag names, and Ollama is not",
  typeof manifests["llama.cpp:Q4_K_M"].ggufFile?.rfilename === "string" && manifests["Ollama:Q4_K_M"].ggufFile === undefined,
  JSON.stringify(Object.keys(manifests["llama.cpp:Q4_K_M"])));

const manifest = manifests["Ollama:Q4_K_M"];
manifest.layers ??= [];
const model = manifest.layers.find((l) => l.mediaType === "application/vnd.ollama.image.model");
const small = model ? [manifest.config, ...manifest.layers.filter((l) => l !== model)] : [];
check("the manifest names a model and the blobs beside it", Boolean(model) && small.length >= 1, JSON.stringify(manifest).slice(0, 200));
if (!model) {
  // Nothing below can be asked without a manifest; what failed is already recorded.
  console.error(failures.join("\n"));
  process.exit(1);
}

// A blob that is bytes is exactly the bytes its name is the SHA-256 of.
for (const blob of small) {
  const ours = await viaEdge(`/v2/${REPO}/blobs/${blob.digest}`, { headers: { "user-agent": "ollama/0.9.0" } });
  const bytes = await ours.arrayBuffer();
  check(`blob ${blob.digest.slice(7, 19)} is the bytes its name commits to`, ours.status === 200 && bytes.byteLength === blob.size && `sha256:${sha256(bytes)}` === blob.digest,
    `status ${ours.status}, ${bytes.byteLength} bytes of ${blob.size}, sha256:${sha256(bytes).slice(0, 12)}`);
}
// A part of one is the part asked for, as Ollama asks when it resumes.
{
  const blob = small[0];
  const ours = await viaEdge(`/v2/${REPO}/blobs/${blob.digest}`, { headers: { "user-agent": "ollama/0.9.0", range: "bytes=0-15" } });
  const theirs = await viaHub(`/v2/${REPO}/blobs/${blob.digest}`, { headers: { "user-agent": "ollama/0.9.0", range: "bytes=0-15" } });
  const [a, b] = [await theirs.arrayBuffer(), await ours.arrayBuffer()];
  check("a range of a blob is answered as huggingface.co answers it", ours.status === theirs.status && sha256(a) === sha256(b), `status ${ours.status} (huggingface.co ${theirs.status}), ${b.byteLength} bytes against ${a.byteLength}`);
}

// The model's blob stays on this origin: a redirect to the resolve route, which the kernel answers.
for (const method of ["GET", "HEAD"]) {
  const ours = await viaEdge(`/v2/${REPO}/blobs/${model.digest}`, { method, headers: { "user-agent": "ollama/0.9.0" } });
  const to = ours.headers.get("location") ?? "";
  check(`${method} of the model's blob is a redirect to the resolve route on this origin`, [301, 302, 307, 308].includes(ours.status) && /^\/[^/]+\/[^/]+\/resolve\/[^/]+\/.+\.gguf$/.test(to), `status ${ours.status}, location ${to}`);
  if (method === "GET" && to.startsWith("/")) {
    const file = await viaEdge(to, { method: "HEAD" });
    check("that route answers with the kernel's file decision, and the file's SHA-256 is the blob's name",
      file.status === 302 && `sha256:${(file.headers.get("x-linked-etag") ?? "").replaceAll('"', "")}` === model.digest && file.headers.get("x-linked-size") === String(model.size),
      `status ${file.status}, etag ${file.headers.get("x-linked-etag")}, size ${file.headers.get("x-linked-size")}`);
  }
}

// What Hugging Face refuses, the edge refuses in the same terms.
{
  const path = "/v2/sshleifer/tiny-gpt2/manifests/latest";
  const headers = { "user-agent": "llama-cpp" };
  const [theirs, ours] = await Promise.all([viaHub(path, { headers }), viaEdge(path, { headers })]);
  check("a repository with no GGUF file is refused as huggingface.co refuses it", ours.status === theirs.status && theirs.status >= 400 && (await ours.text()) === (await theirs.text()), `status ${ours.status} (huggingface.co ${theirs.status})`);
}
for (const [method, path] of [["POST", `/v2/${REPO}/blobs/uploads`], ["PUT", `/v2/${REPO}/manifests/latest`], ["DELETE", `/v2/${REPO}/blobs/${model.digest}`], ["GET", "/v2/_catalog"]]) {
  const ours = await viaEdge(path, { method, headers: { "user-agent": "ollama/0.9.0" } });
  check(`${method} ${path.replace(model.digest, "<digest>")} is refused as a client with no token is refused`, ours.status === 401 && (ours.headers.get("www-authenticate") ?? "").startsWith("Bearer"), `status ${ours.status}`);
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`ok   the registry routes at the edge: ${REPO}, ${small.length + 1} blobs (HK-106)`);
