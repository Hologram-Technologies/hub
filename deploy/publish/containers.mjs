// Pins the containers sweep's rounds on the hub's IPFS node, and serves the blocks it holds (HK-85, HK-86).
//
// Why: a revision's descriptor and block lists are what any reader needs before it can check a single byte, and they
// are small (about 160 KB of list per 1 GB of weights), so the hub keeps every one of them. The weights are not kept:
// a reader gets them as range reads from any host, and the lists check every block (HK-75, HK-76).
//
// A round is what one run of `.github/workflows/containers.yml` packed (tools/containers-sweep.mjs writes it as
// round.json). The workflow adds the round and its blocks to an IPFS node of its own, signs one small statement (the
// round's CID, its SHA-256 and the commit) and asks here. Nothing here trusts the asker: the statement must carry a
// Sigstore signature by the containers workflow the hub's model pins, the round must be the bytes it names, and every
// block must hash to its own CID. Each block is pinned alone: a list links to every block of a file's weights, so a
// recursive pin would fetch all of them onto this disk.
//
// A round may instead carry one κ bucket version (HK-89): tools/buckets-round.mjs writes it, signed by the hub's own
// buckets workflow (.github/workflows/buckets.yml), and it must reach every block it names. The containers workflow
// never sets a bucket, and the buckets workflow never pins a model revision. GET /_hologram/containers/buckets answers
// each bucket at its newest signed version; bucketsRoute serves them to Hugging Face clients (HF_ENDPOINT, HK-90).
//
// What: POST /_hologram/containers {statement, bundle} starts one round and answers 202; GET
// /_hologram/containers/round/<cid> says how it stands; GET /_hologram/containers answers the pins, each repository at
// its newest signed revision. GET /_hologram/containers/ipfs/<cid>?format=raw and POST /_hologram/containers/_car (a
// JSON list of CIDs) answer blocks, only from what the node already holds: it is asked offline, so a CID it does not
// hold is a 404 and never a fetch.
import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { carHeader, carSection, cidOfBlock } from "../../web/containers.mjs";
import { openBucket, readObject } from "../../web/kappa/kappa-bucket.mjs";
import { PAYLOAD } from "../../web/kappa/kappa-blocks.mjs";
import { openHf } from "../../web/kappa/kappa-hf.mjs";

export const STATEMENT_FORMAT = "hologram.hub.containers-statement/1";
export const ROUND_FORMAT = "hologram.hub.containers-round/1";
const FACTS = ["chain", "time", "log", "signature", "identity", "subject", "predicate"];
const BLOCK = /^bafyr4i[a-z2-7]{52}$/;
const ROUND = /^bafk[a-z2-7]{50,}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const BUCKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const WORKFLOWS = ["containers", "buckets"];
const MB = 1024 * 1024;
// A list node holds at most 4096 links of about 40 bytes, and a descriptor chain block at most 262144 bytes.
const LARGEST_BLOCK_MB = 0.25;
const CAR_MOST = 4096;

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

// The statement the workflow signs, read strictly: anything else is refused.
export function readStatement(bytes) {
  let s;
  try { s = JSON.parse(new TextDecoder().decode(bytes)); } catch { refuse("the statement is not JSON"); }
  if (s?.format !== STATEMENT_FORMAT) refuse(`the statement is not a ${STATEMENT_FORMAT}`);
  if (!ROUND.test(s.round ?? "")) refuse("the statement names no raw CIDv1 for the round");
  if (!/^[0-9a-f]{64}$/.test(s.sha256 ?? "")) refuse("the statement names no SHA-256 for the round");
  if (!COMMIT.test(s.revision ?? "")) refuse("the statement names no commit");
  return { round: s.round, sha256: s.sha256, revision: s.revision };
}

// The round a statement names, read strictly.
export function readRound(bytes) {
  let r;
  try { r = JSON.parse(new TextDecoder().decode(bytes)); } catch { refuse("the round is not JSON"); }
  if (r?.format !== ROUND_FORMAT) refuse(`the round is not a ${ROUND_FORMAT}`);
  if (!Array.isArray(r.blocks) || !r.blocks.every((c) => BLOCK.test(c))) refuse("the round names a block that is not a BLAKE3 dag-cbor CID");
  const blocks = new Set(r.blocks);
  if (!Array.isArray(r.pins)) refuse("the round names no pins");
  for (const p of r.pins) {
    if (typeof p?.repo !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(p.repo)) refuse("the round names a pin with no repository");
    if (!COMMIT.test(p.commit ?? "")) refuse(`${p.repo} is pinned at no commit`);
    if (!blocks.has(p.revision)) refuse(`${p.repo}'s revision is not among the round's blocks`);
  }
  const buckets = r.buckets ?? [];
  if (!Array.isArray(buckets)) refuse("the round's buckets are not a list");
  for (const b of buckets) {
    if (!BUCKET.test(b?.bucket ?? "")) refuse("the round names a bucket that is not namespace/name");
    if (!blocks.has(b.version)) refuse(`${b.bucket}'s version is not among the round's blocks`);
  }
  return { pins: r.pins.map((p) => ({ repo: p.repo, commit: p.commit, revision: p.revision })), buckets: buckets.map((b) => ({ bucket: b.bucket, version: b.version })), blocks: [...blocks] };
}

// `api` is the node's HTTP API base; `verify(bundle, bytes)` answers the signature's facts and which hub workflow
// signed (`workflow`: "containers" or "buckets"); `freeMB()` the disk left.
export function createContainers({ api, verify, statePath, freeMB, minFreeMB = 1500, fetchImpl = fetch }) {
  const call = async (path, params = {}, { ms = 120_000, raw = false } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) q.append(k, String(one));
    const response = await fetchImpl(`${api}/api/v0/${path}?${q}`, { method: "POST", signal: AbortSignal.timeout(ms) });
    if (!response.ok) refuse(`the node refused ${path}: ${(await response.text()).slice(0, 200)}`);
    return raw ? response : response.json();
  };
  const bytesOf = async (path, params, ms) => new Uint8Array(await (await call(path, params, { raw: true, ms })).arrayBuffer());
  // Over IPFS from whoever holds it, usually the workflow that asked; it can take a while to connect.
  const fetched = async (path, params, what) => {
    for (let attempt = 1; ; attempt++) {
      try { return await bytesOf(path, params, 120_000); } catch (error) {
        if (attempt >= 5) refuse(`${what} could not be fetched over IPFS: ${error?.message ?? error}`);
      }
    }
  };
  // Only what the node holds: offline, the node answers an error rather than asking the network.
  const held = async (cid) => {
    if (!BLOCK.test(cid)) return null;
    try { return await bytesOf("block/get", { arg: cid, offline: true }, 30_000); } catch { return null; }
  };

  const state = async () => { let s; try { s = JSON.parse(await readFile(statePath, "utf8")); } catch { s = {}; } return { pins: s.pins ?? {}, buckets: s.buckets ?? {} }; };
  const jobs = new Map();
  let busy = null;

  async function run(job, statement) {
    try {
      job.status = "checking the round";
      const bytes = await fetched("cat", { arg: statement.round }, "the round");
      if (createHash("sha256").update(bytes).digest("hex") !== statement.sha256) refuse("the round is not the SHA-256 the statement names");
      const round = readRound(bytes);
      if (job.workflow === "containers" && round.buckets.length) refuse("the containers workflow does not set buckets");
      if (job.workflow === "buckets" && round.pins.length) refuse("the buckets workflow does not pin model revisions");
      const need = round.blocks.length * LARGEST_BLOCK_MB + minFreeMB;
      const free = await freeMB();
      if (free < need) refuse(`only ${Math.floor(free)} MB free on the node's disk, and this round needs up to ${Math.ceil(need)}`);

      job.status = "pinning the round's blocks";
      job.pinned = 0;
      for (const cid of round.blocks) {
        const block = await fetched("block/get", { arg: cid }, cid);
        if (cidOfBlock(block) !== cid) refuse(`${cid} is not the block its CID names`);
        await call("pin/add", { arg: cid, recursive: false });
        job.pinned += 1;
      }

      job.status = "publishing the pins";
      const now = await state();
      for (const p of round.pins) {
        const was = now.pins[p.repo];
        // A round signed earlier never takes a repository back to an older revision.
        if (!was || job.signedAt > was.signedAt) now.pins[p.repo] = { ...p, signedAt: job.signedAt };
      }
      for (const b of round.buckets) {
        const was = now.buckets[b.bucket];
        // Nor a bucket back to a version signed earlier.
        if (!was || job.signedAt > was.signedAt) now.buckets[b.bucket] = { ...b, signedAt: job.signedAt };
      }
      await writeFile(`${statePath}.new`, JSON.stringify(now) + "\n");
      await rename(`${statePath}.new`, statePath);
      job.status = "pinned";
    } catch (error) {
      job.status = "refused";
      job.reason = error instanceof Refused ? error.message : `the round failed: ${error?.message ?? error}`;
    } finally {
      busy = null;
    }
  }

  async function request(statementText, bundle) {
    const bytes = new TextEncoder().encode(statementText);
    const statement = readStatement(bytes);
    const facts = await verify(bundle, bytes);
    const failed = FACTS.filter((f) => facts[f] !== true);
    if (failed.length) refuse(`the signature does not hold: ${failed.join(", ")}`);
    if (!WORKFLOWS.includes(facts.workflow)) refuse("the statement is signed by no workflow of the hub's");
    if (busy && busy !== statement.round) return { code: 409, body: { round: busy, status: "another round is being pinned" } };
    if (!busy) {
      busy = statement.round;
      const job = { round: statement.round, status: "accepted", signedAt: facts.signedAt, workflow: facts.workflow };
      jobs.set(statement.round, job);
      run(job, statement);
    }
    return { code: 202, body: { round: statement.round, status: jobs.get(statement.round).status } };
  }

  // One block, raw, or null when the node does not hold it.
  const block = held;
  // A CARv1 of every listed block the node holds; a block it does not hold is left out, as a reader expects.
  async function car(cids) {
    if (!Array.isArray(cids) || cids.length > CAR_MOST) refuse(`a CAR is asked for with a list of at most ${CAR_MOST} CIDs`);
    const parts = [carHeader([])];
    for (const cid of cids) { const b = await held(cid); if (b) parts.push(...carSection(cid, b)); }
    return Buffer.concat(parts);
  }

  return { request, status: (round) => jobs.get(round) ?? null, pins: async () => (await state()).pins, buckets: async () => (await state()).buckets, block, car, idle: () => busy === null };
}

// The routes, for deploy/publish/publish.mjs's server. Answers true when the request was one of them.
// A block proves itself by its CID, and the pins (which revision of each public repository is held) and the endpoint's
// description are public, so a page on any origin may read them (HK-97): a page elsewhere then goes from a repository's
// name to its block lists. Nothing else here is opened: the other routes change or report the node's state.
const ANY_ORIGIN = { "access-control-allow-origin": "*" };

export async function containersRoute(containers, req, send, sendBytes, { irohAbout = process.env.IROH_ABOUT ?? "/iroh/iroh.json" } = {}) {
  const url = new URL(req.url, "http://x"), path = url.pathname.replace(/\/$/, "");
  if (!path.startsWith("/_hologram/containers")) return false;
  const rest = path.slice("/_hologram/containers".length);
  if (req.method === "GET" && rest === "") { send(200, await containers.pins(), ANY_ORIGIN); return true; }
  if (req.method === "GET" && rest === "/buckets") { send(200, await containers.buckets()); return true; }
  // The hub's iroh endpoint (crates/hub-iroh, HK-91): its id, so a peer can ask it for any pinned block by the BLAKE3
  // its CID names. Read from the one file that endpoint publishes; 404 while it runs nowhere.
  if (req.method === "GET" && rest === "/iroh") {
    try {
      const about = JSON.parse(await readFile(irohAbout, "utf8"));
      if (!/^[0-9a-f]{64}$/.test(about?.endpoint ?? "")) throw new Error("no endpoint id");
      send(200, { endpoint: about.endpoint, alpn: about.alpn, hash: "the BLAKE3 digest of the block's CID" }, ANY_ORIGIN);
    } catch { send(404, { status: "no iroh endpoint runs" }); }
    return true;
  }
  if (req.method === "GET" && rest.startsWith("/round/")) {
    const job = containers.status(rest.slice("/round/".length));
    job ? send(200, job) : send(404, { status: "unknown" });
    return true;
  }
  if (req.method === "GET" && rest.startsWith("/ipfs/")) {
    const b = await containers.block(rest.slice("/ipfs/".length));
    b ? sendBytes(200, "application/vnd.ipld.raw", b, ANY_ORIGIN) : send(404, { status: "not held" });
    return true;
  }
  if (req.method === "POST" && (rest === "/_car" || rest === "")) {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 512 * 1024) { send(413, { status: "refused", reason: "the request is larger than a statement or a CID list" }); return true; }
    }
    try {
      const parsed = JSON.parse(body);
      if (rest === "/_car") { sendBytes(200, "application/vnd.ipld.car", await containers.car(parsed)); return true; }
      const { code, body: answer } = await containers.request(String(parsed.statement), parsed.bundle);
      send(code, answer);
    } catch (error) {
      send(error instanceof Refused ? 403 : 400, { status: "refused", reason: error instanceof Refused ? error.message : "the request is not what this route reads" });
    }
    return true;
  }
  send(404, { status: "unknown" });
  return true;
}

function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  let start, end;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size; } else { start = Number(m[1]); end = m[2] ? Math.min(size, Number(m[2]) + 1) : size; }
  return start < size && start < end ? { start, end } : "unsatisfiable";
}

/**
 * The Hugging Face Hub bucket API's read side (web/kappa/kappa-hf.mjs, SI's, unchanged) over the buckets this node
 * keeps (HK-90): bucket(id) opens the newest signed version, and every block is read offline, so a bucket is served only
 * from what was pinned. Gives route(req, res) -> false when the path is not the Hub's bucket API.
 */
// What a bucket the hub does not keep is answered with: Hugging Face's own answer, passed through unchanged, so one
// HF_ENDPOINT reaches the hub's κ buckets and every public bucket on huggingface.co alike. Nothing the person sent that
// names them goes on (Caddy has already dropped Authorization and Cookie), the answer is marked `x-hub-source:
// huggingface` as not checked by the hub, and a file's answer is Hugging Face's redirect to its own CDN, so its bytes
// never pass through here. A pagination link is turned back to this origin, so the client keeps asking the hub.
// A bucket's xet-read-token is answered in headers as well as the body, and huggingface_hub reads the headers
// (`hf sync` stops with "Xet headers have not been correctly set by the server" without them), so they go on too.
const RELAYED = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "location", "link", "x-error-code",
  "x-error-message", "x-linked-size", "x-linked-etag", "x-repo-commit", "x-total-count", "x-xet-hash", "cache-control",
  "x-xet-cas-url", "x-xet-access-token", "x-xet-token-expiration"];
// paths-info is the one POST that reads; every other one makes, changes or deletes.
const readsBucket = (req, url) => req.method === "GET" || req.method === "HEAD" || (req.method === "POST" && /\/paths-info$/.test(url.pathname));
// Every write Hugging Face's bucket API has (create, delete, batch, settings, resource-group, duplicate) is answered
// here, for a bucket the hub keeps and for one it does not, with the same typed refusal (HK-93).
function refuseWrite(res) {
  res.writeHead(405, { "content-type": "application/json", "x-error-code": "MethodNotAllowed" })
    .end(JSON.stringify({ error: "holohub.io does not yet make, change or delete buckets" }));
}
export async function relayHf(req, res, url, { upstream = "https://huggingface.co", origin = "", fetchImpl = fetch } = {}) {
  if (!readsBucket(req, url)) { refuseWrite(res); return; }
  const headers = { "accept-encoding": "identity", "user-agent": "holohub.io" };
  for (const h of ["accept", "range", "if-none-match", "content-type"]) if (req.headers[h]) headers[h] = req.headers[h];
  let body;
  if (req.method === "POST") {
    const parts = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 1 << 20) throw new Error("a paths-info request over 1 MiB"); parts.push(c); }
    body = Buffer.concat(parts);
  }
  const up = await fetchImpl(`${upstream}${url.pathname}${url.search}`, { method: req.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const out = { "x-hub-source": "huggingface", "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
  for (const h of RELAYED) {
    let v = up.headers.get(h);
    if (v == null) continue;
    if (h === "link" && origin) v = v.split(upstream).join(origin);
    out[h] = v;
  }
  res.writeHead(up.status, out);
  if (req.method === "HEAD" || !up.body) { res.end(); return; }
  for await (const chunk of up.body) if (!res.write(chunk)) await new Promise((ok) => res.once("drain", ok));
  res.end();
}

// Whether an If-None-Match header names this ETag: any of its comma-separated tags, weak or strong, or `*`.
export const held = (header, etag) => String(header ?? "").split(",").map((t) => t.trim().replace(/^W[/]/, "")).some((t) => t === "*" || t === `"${etag}"`);

export function bucketsRoute(containers, { window = 16, relay = relayHf, origin = "https://holohub.io" } = {}) {
  const get = async (cid) => { const b = await containers.block(cid); if (!b) throw new Refused(`the node does not hold ${cid}`); return b; };
  const opened = new Map();
  const bucket = async (id) => {
    const kept = (await containers.buckets())[id];
    if (!kept) return null;
    if (!opened.has(kept.version)) { const p = openBucket(kept.version, get); opened.set(kept.version, p); p.catch(() => opened.delete(kept.version)); }
    return opened.get(kept.version);
  };
  const bucketsOf = async (ns) => Object.keys(await containers.buckets()).filter((id) => id.startsWith(`${ns}/`)).sort();
  async function object(q, r, entry, extra = {}) {
    const head = q.method === "HEAD", range = q.headers.range ? rangeOf(q.headers.range, entry.size) : null;
    if (range === "unsatisfiable") { r.writeHead(416, { "content-range": `bytes */${entry.size}` }).end(); return; }
    const base = { "accept-ranges": "bytes", etag: `"${entry.sha256}"`, "content-type": entry.type ?? "application/octet-stream", "x-kappa-list": entry.list, "access-control-allow-origin": "*", ...extra };
    // A reader that already holds these bytes is told so, before a block is read (HK-96).
    if (held(q.headers["if-none-match"], entry.sha256)) { r.writeHead(304, { etag: base.etag, "x-kappa-list": entry.list, "access-control-allow-origin": "*" }).end(); return; }
    const { start, end } = range ?? { start: 0, end: entry.size };
    // The first window is read before any header goes out, so a file whose blocks the node has lost is answered as
    // such, by name, and not as a 200 that is then cut short.
    const step = window * PAYLOAD;
    let first = null;
    if (!head && end > start) {
      try { first = await readObject(entry, get, { start, end: Math.min(end, start + step) }); }
      catch (error) {
        r.writeHead(502, { "content-type": "application/json", "x-error-code": "SourceUnavailable", "access-control-allow-origin": "*" })
          .end(JSON.stringify({ error: `the file could not be read: ${error?.message ?? error}` }));
        return;
      }
    }
    r.writeHead(range ? 206 : 200, { ...base, "content-length": end - start, ...(range ? { "content-range": `bytes ${start}-${end - 1}/${entry.size}` } : {}) });
    if (head) { r.end(); return; }
    if (first && !r.write(first)) await new Promise((ok) => r.once("drain", ok));
    for (let at = start + step; at < end; at += step) {
      const part = await readObject(entry, get, { start: at, end: Math.min(end, at + step) });
      if (!r.write(part)) await new Promise((ok) => r.once("drain", ok));
    }
    r.end();
  }
  const hf = openHf({ bucket, object, bucketsOf });
  // The bucket, or for a listing the namespace, a request names; null for a path that is not the bucket API.
  const named = (p) => {
    const m = /^\/api\/buckets\/([^/]+)(?:\/([^/]+))?/.exec(p) ?? /^\/buckets\/([^/]+)\/([^/]+)\/resolve\//.exec(p);
    return m ? { ns: decodeURIComponent(m[1]), name: m[2] && decodeURIComponent(m[2]) } : null;
  };
  return async function route(req, res) {
    const url = new URL(req.url, "http://x");
    try {
      const n = named(url.pathname.replace(/\/$/, ""));
      if (n) {
        const kept = await containers.buckets();
        // A namespace the hub keeps any bucket in is the hub's alone: a bucket missing from it is the hub's
        // RepoNotFound, never Hugging Face's answer for a name someone else may hold there.
        const ours = Object.keys(kept).some((id) => id.startsWith(`${n.ns}/`));
        if (!ours) { await relay(req, res, url, { origin }); return true; }
        if (!readsBucket(req, url)) { refuseWrite(res); return true; }
        if ((await hf(req, res, url)) !== false) return true;
        // A read Hugging Face has and the hub does not serve from its own blocks yet (a Xet token, the event
        // stream, a resource group): said so by name, never left to fall through as a page that is not there.
        res.writeHead(501, { "content-type": "application/json", "x-error-code": "NotImplemented" })
          .end(JSON.stringify({ error: `holohub.io does not serve ${url.pathname.split("/").pop()} for a bucket it keeps` }));
        return true;
      }
      return (await hf(req, res, url)) !== false;
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify({ error: `the bucket could not be read: ${error?.message ?? error}` }));
      else res.destroy();
      return true;
    }
  };
}
