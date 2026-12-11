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
// What: POST /_hologram/containers {statement, bundle} starts one round and answers 202; GET
// /_hologram/containers/round/<cid> says how it stands; GET /_hologram/containers answers the pins, each repository at
// its newest signed revision. GET /_hologram/containers/ipfs/<cid>?format=raw and POST /_hologram/containers/_car (a
// JSON list of CIDs) answer blocks, only from what the node already holds: it is asked offline, so a CID it does not
// hold is a 404 and never a fetch.
import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { carHeader, carSection, cidOfBlock } from "../../web/containers.mjs";

export const STATEMENT_FORMAT = "hologram.hub.containers-statement/1";
export const ROUND_FORMAT = "hologram.hub.containers-round/1";
const FACTS = ["chain", "time", "log", "signature", "identity", "subject", "predicate"];
const BLOCK = /^bafyr4i[a-z2-7]{52}$/;
const ROUND = /^bafk[a-z2-7]{50,}$/;
const COMMIT = /^[0-9a-f]{40}$/;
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
  return { pins: r.pins.map((p) => ({ repo: p.repo, commit: p.commit, revision: p.revision })), blocks: [...blocks] };
}

// `api` is the node's HTTP API base; `verify(bundle, bytes)` answers the signature's facts; `freeMB()` the disk left.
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

  const state = async () => { try { return JSON.parse(await readFile(statePath, "utf8")); } catch { return { pins: {} }; } };
  const jobs = new Map();
  let busy = null;

  async function run(job, statement) {
    try {
      job.status = "checking the round";
      const bytes = await fetched("cat", { arg: statement.round }, "the round");
      if (createHash("sha256").update(bytes).digest("hex") !== statement.sha256) refuse("the round is not the SHA-256 the statement names");
      const round = readRound(bytes);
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
    if (busy && busy !== statement.round) return { code: 409, body: { round: busy, status: "another round is being pinned" } };
    if (!busy) {
      busy = statement.round;
      const job = { round: statement.round, status: "accepted", signedAt: facts.signedAt };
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

  return { request, status: (round) => jobs.get(round) ?? null, pins: async () => (await state()).pins, block, car, idle: () => busy === null };
}

// The routes, for deploy/publish/publish.mjs's server. Answers true when the request was one of them.
export async function containersRoute(containers, req, send, sendBytes, { irohAbout = process.env.IROH_ABOUT ?? "/iroh/iroh.json" } = {}) {
  const url = new URL(req.url, "http://x"), path = url.pathname.replace(/\/$/, "");
  if (!path.startsWith("/_hologram/containers")) return false;
  const rest = path.slice("/_hologram/containers".length);
  if (req.method === "GET" && rest === "") { send(200, await containers.pins()); return true; }
  // The hub's iroh endpoint (crates/hub-iroh, HK-91): its id, so a peer can ask it for any pinned block by the BLAKE3
  // its CID names. Read from the one file that endpoint publishes; 404 while it runs nowhere.
  if (req.method === "GET" && rest === "/iroh") {
    try {
      const about = JSON.parse(await readFile(irohAbout, "utf8"));
      if (!/^[0-9a-f]{64}$/.test(about?.endpoint ?? "")) throw new Error("no endpoint id");
      send(200, { endpoint: about.endpoint, alpn: about.alpn, hash: "the BLAKE3 digest of the block's CID" });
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
    b ? sendBytes(200, "application/vnd.ipld.raw", b) : send(404, { status: "not held" });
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
