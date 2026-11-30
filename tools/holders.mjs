// Writes sources/holders.json: which hosts other than Hugging Face hold the
// bytes of each release the index lists, and which files each one lacks.
//
//   node tools/holders.mjs [limit] [repo ...]
//
// With repositories named, only those are read again and every other entry of
// the previous record is kept as it was, so a release that failed can be
// retried without asking about all the others.
//
// Why here: the record used to be read once from the old hub's daily build
// (hologram-live), which got it from a server that is no longer running. A
// record nobody can rewrite goes stale the first time a model moves, so this
// repository writes it itself, asking each host directly and no other hub
// (HK-56).
//
// What counts as holding a file: the host's hash of the file equals Hugging
// Face's for the revision Hugging Face names. For an LFS file both sides name
// it by SHA-256 (Hugging Face's `lfs.oid`, ModelScope's `X-Linked-Etag`), so
// they are compared without moving the bytes. A small file has no SHA-256 on
// Hugging Face, only its git blob id, so the host's bytes are fetched and their
// git blob id computed here. Anything else is listed as missing. The record is
// a routing hint: the runner still checks every byte it serves (HK-45, HK-46).
//
// IPFS pins cannot be made here, so a pin in the previous record is kept only
// while Hugging Face still names the revision it was pinned at; a pin of an
// older revision holds other bytes and is dropped, with a line saying so.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const HF = "https://huggingface.co";
const MODELSCOPE = "https://modelscope.cn";
const RECORD = new URL("../sources/holders.json", import.meta.url);
const [limitArg, ...only] = process.argv.slice(2);
const limit = Number(limitArg ?? 500);
if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
  console.error(`holders: the limit is a whole number from 1 to 1000, not ${JSON.stringify(limitArg)}`);
  process.exit(64);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const gitBlob = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");

// ModelScope answers a rate limit either as 429 or as 200 with this code in
// the body; both are waited out rather than read as "not held".
const THROTTLED = 10013201001;
// A dropped connection or a timeout is retried a few times too: one bad answer
// should not cost a release its holders.
async function polite(url, init = {}) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(url, { redirect: "manual", ...init, signal: AbortSignal.timeout(120000) });
    } catch (e) {
      if (attempt >= 3) throw e;
      await pause(10000 * (attempt + 1));
      continue;
    }
    let throttled = r.status === 429;
    let body = null;
    if (!throttled && init.json) {
      body = await r.json().catch(() => null);
      throttled = body?.Code === THROTTLED;
    }
    if (!throttled) return { r, body };
    if (attempt === 6) throw new Error(`${url}: still rate-limited after ${attempt} waits`);
    await pause(Number(r.headers.get("retry-after") ?? 0) * 1000 || 15000 * 2 ** attempt);
  }
}

let lastHf = 0;
async function hf(path) {
  const wait = lastHf + 1100 - Date.now();
  if (wait > 0) await pause(wait);
  lastHf = Date.now();
  // A renamed repository answers 307 to its new name; follow it.
  const { r } = await polite(`${HF}${path}`, { redirect: "follow" });
  if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status}`), { status: r.status });
  return r.json();
}

const named = async (file) => (await readFile(new URL(`../manifests/${file}`, import.meta.url), "utf8"))
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

const previous = JSON.parse(await readFile(RECORD, "utf8")).holders;
// The same lists the index is built from, plus every release the previous
// record named, so a run never forgets a holder only because a model stopped
// trending.
const listable = (m) => !m.gated && !m.private && m.sha && /^[\w.-]+\/[\w.-]+$/.test(m.id);
let repos = only;
if (!repos.length) {
  const trending = (await hf(`/api/models?sort=trendingScore&direction=-1&limit=${limit}`)).filter(listable).map((m) => m.id);
  const onnx = (await named("onnx.txt")).map((l) => l.split(/\s+/)[0]);
  repos = [...new Set([...trending, ...(await named("models.txt")), ...onnx, ...Object.keys(previous)])].sort();
}

async function modelscope(repo, files) {
  const { body } = await polite(`${MODELSCOPE}/api/v1/models/${repo}`, { json: true });
  if (body?.Code !== 200) return null;
  const resolve = `${MODELSCOPE}/models/${repo}/resolve/master/`;
  // A connection can also drop while a body is read, after the request
  // succeeded, so the whole observation is retried, not only the request.
  const observe = async (f) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await observeOnce(f);
      } catch (e) {
        if (attempt >= 3) throw new Error(`${f.path}: ${e.message}`);
        await pause(10000 * (attempt + 1));
      }
    }
  };
  const observeOnce = async (f) => {
    const url = resolve + f.path.split("/").map(encodeURIComponent).join("/");
    if (f.lfs) {
      const { r } = await polite(url, { method: "HEAD" });
      return r.ok ? (r.headers.get("x-linked-etag") ?? "").replace(/"/g, "") : null;
    }
    let { r } = await polite(url);
    if (r.status >= 300 && r.status < 400) {
      r = await fetch(new URL(r.headers.get("location"), url), { signal: AbortSignal.timeout(120000) });
    }
    return r.ok ? gitBlob(Buffer.from(await r.arrayBuffer())) : null;
  };
  // A few files at a time: one at a time costs about a minute a release, and
  // more than this draws ModelScope's rate limit.
  const seen = [];
  for (let i = 0; i < files.length; i += 6) {
    const batch = files.slice(i, i + 6);
    const got = await Promise.all(batch.map(observe));
    batch.forEach((f, j) => seen.push([f.path, got[j]]));
  }
  const missing = files.filter((f, i) => seen[i][1] !== (f.lfs ? f.lfs.oid : f.oid)).map((f) => f.path);
  if (missing.length === files.length) return null;
  return { source: { kind: "modelscope.cn", resolve, missing }, seen };
}

const holders = only.length ? { ...previous } : {};
const counts = { releases: 0, modelscope: 0, ipfs: 0, droppedPins: 0, gone: 0, failed: 0 };
for (const repo of repos) {
  try {
    const about = await hf(`/api/models/${repo}?blobs=false`);
    if (!listable(about)) continue;
    const revision = about.sha;
    const files = (await hf(`/api/models/${repo}/tree/${revision}?recursive=true`)).filter((f) => f.type === "file");
    const sources = [];
    const evidence = [];
    const ms = await modelscope(repo, files);
    if (ms) { sources.push(ms.source); evidence.push(["modelscope.cn", ms.seen]); counts.modelscope++; }
    for (const pin of previous[repo]?.sources.filter((s) => s.kind === "ipfs") ?? []) {
      if (previous[repo].revision === revision) { sources.push(pin); evidence.push(["ipfs", pin.resolve]); counts.ipfs++; }
      else { counts.droppedPins++; console.error(`holders: ${repo}: IPFS pin is of ${previous[repo].revision}, Hugging Face now names ${revision}; dropped`); }
    }
    // `sha256` names what this run observed for the release, so two runs
    // that saw the same answers write the same entry.
    holders[repo] = { revision, sources, sha256: sha256(JSON.stringify({ repo, revision, evidence })) };
    counts.releases++;
  } catch (e) {
    // A release that could not be read keeps its previous entry rather than
    // losing its holders to one bad answer. One Hugging Face no longer lists
    // (401 or 404: removed, renamed away or made private) keeps it too: the
    // index will not list it, but the entry is the record of who held what
    // revision when Hugging Face still did, which is what a rescue needs.
    const gone = e.status === 401 || e.status === 404;
    if (gone) counts.gone++;
    else counts.failed++;
    if (previous[repo]) holders[repo] = previous[repo];
    console.error(`holders: ${repo}: ${gone ? "no longer listed by Hugging Face" : e.message}; previous entry kept`);
  }
}

const record = {
  format: "hologram.hub.holders/1",
  read: {
    from: "each host directly: ModelScope's model API and its X-Linked-Etag per LFS file, its bytes per small file; IPFS pins carried from the previous record for the same revision",
    written: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    by: "tools/holders.mjs",
  },
  kept: "Only what tools/index.mjs uses: each source with a resolve base, its kind and the files it lacks; sha256 is of what this run observed for the release.",
  holders,
};
await writeFile(RECORD, `${JSON.stringify(record, null, 1)}\n`);
console.log(`holders: ${counts.releases} releases read, ${counts.modelscope} on ModelScope, ${counts.ipfs} IPFS pins kept, ${counts.droppedPins} dropped, ${counts.gone} no longer on Hugging Face, ${counts.failed} unreadable`);
