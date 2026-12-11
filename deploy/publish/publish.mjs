// Publishes holohub.io from a signed IPFS root (HK-57).
//
//   node deploy/publish/publish.mjs        on the server, beside its IPFS node
//
// Why: the domain is served from IPFS, so publishing it must not need a host
// that is not IPFS. A build of main adds the whole site to IPFS on its own
// machine and signs one small statement, the site root: the root's CID, the
// SHA-256 of the site's file list and the commit. It then asks here. Nothing
// here trusts the asker: the statement must carry a Sigstore signature by the
// identity the hub's model pins, newer than the one this serves, and every
// file under the root must be exactly the bytes the list names. Only then is
// the site's IPNS name moved to it.
//
// The blocks come over IPFS from whoever holds them, usually the build that
// asked, which stays connected until this answers. No file is taken from any
// web host, so the server needs no GitHub to publish, and none to serve.
//
// What: POST /_hologram/publish {statement, bundle} starts one publish and
// answers 202; GET /_hologram/publish/<root> says how it stands; GET
// /_hologram/publish says what is published. A refusal names its reason.
import { createHash } from "node:crypto";
import { readFile, rename, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const STATEMENT_FORMAT = "hologram.hub.site-root/1";
export const SITE_FORMAT = "hologram.hub.site/1";
const FACTS = ["chain", "time", "log", "signature", "identity", "subject", "predicate"];
const LIST = "site-manifest.json";
const MODEL = "model.json";
const MB = 1024 * 1024;

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

// A path is a name inside the site: no empty, dot or absolute segment.
const inside = (path) => typeof path === "string" && !/[\t\n]/.test(path)
  && path.split("/").every((s) => s !== "" && s !== "." && s !== "..");

// The statement a build signs, read strictly: anything else is refused.
export function readStatement(bytes) {
  let s;
  try { s = JSON.parse(new TextDecoder().decode(bytes)); } catch { refuse("the statement is not JSON"); }
  if (s?.format !== STATEMENT_FORMAT) refuse(`the statement is not a ${STATEMENT_FORMAT} root`);
  if (!/^baf[a-z2-7]{50,}$/.test(s.root ?? "")) refuse("the statement names no CIDv1 root");
  if (!/^[0-9a-f]{64}$/.test(s.manifest ?? "")) refuse("the statement names no SHA-256 for the file list");
  if (!/^[0-9a-f]{40}$/.test(s.revision ?? "")) refuse("the statement names no commit");
  // The model the site was generated from (HK-100). A statement made before
  // the site carried one names none; one that names it names a SHA-256.
  if (s.model !== undefined && !/^[0-9a-f]{64}$/.test(s.model)) refuse("the statement names a model that is not a SHA-256");
  return { root: s.root, manifest: s.manifest, revision: s.revision, model: s.model ?? "" };
}

// `api` is the node's HTTP API base; `verify(bundle, bytes)` answers the
// signature's facts; `freeMB()` the disk left to the node.
export function createPublisher({ api, verify, statePath, key, minFreeMB = 1500, freeMB, timeoutMs = 50 * 60_000 }) {
  const call = async (path, params = {}, { ms = 120_000, raw = false } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) q.append(k, String(one));
    const response = await fetch(`${api}/api/v0/${path}?${q}`, { method: "POST", signal: AbortSignal.timeout(ms) });
    if (!response.ok) refuse(`the node refused ${path}: ${(await response.text()).slice(0, 200)}`);
    return raw ? response : response.json();
  };
  const sha256Of = async (path) => {
    const response = await call("cat", { arg: path }, { raw: true, ms: 10 * 60_000 });
    const h = createHash("sha256");
    let size = 0;
    for await (const chunk of response.body) { h.update(chunk); size += chunk.length; }
    return { size, sha256: h.digest("hex") };
  };
  // Every file under the root, by path, read from the node's own listing.
  const listed = async (root) => {
    const files = new Set();
    const walk = async (dir) => {
      const { Objects } = await call("ls", { arg: `/ipfs/${root}${dir ? `/${dir}` : ""}`, size: false }, { ms: 10 * 60_000 });
      for (const link of Objects[0].Links) {
        const path = dir ? `${dir}/${link.Name}` : link.Name;
        if (link.Type === 1) await walk(path);
        else if (link.Type === 2) files.add(path);
        else refuse(`${path} is neither a file nor a directory`);
      }
    };
    await walk("");
    return files;
  };

  const state = async () => { try { return JSON.parse(await readFile(statePath, "utf8")); } catch { return { root: "", signedAt: 0 }; } };
  const jobs = new Map();
  const given = new Map();
  let busy = null;

  async function run(job, statement) {
    const { root } = statement;
    let pinned = false;
    try {
      job.status = "checking the file list";
      // The node gives up on a path after a minute without its blocks, and the
      // build's connection can take longer than that to settle, so the list is
      // asked for again for up to ten minutes before the root is refused.
      let bytes;
      for (let attempt = 1; ; attempt++) {
        try {
          bytes = Buffer.from(await (await call("cat", { arg: `/ipfs/${root}/${LIST}` }, { raw: true, ms: 120_000 })).arrayBuffer());
          break;
        } catch (error) {
          if (attempt >= 10) refuse(`${LIST} could not be fetched over IPFS: ${error?.message ?? error}`);
        }
      }
      if (createHash("sha256").update(bytes).digest("hex") !== statement.manifest) refuse(`${LIST} is not the SHA-256 the statement names`);
      const manifest = JSON.parse(bytes);
      if (manifest.format !== SITE_FORMAT || manifest.revision !== statement.revision) refuse(`${LIST} is not ${SITE_FORMAT} for ${statement.revision}`);
      if (!manifest.files.every((f) => inside(f.path) && f.path !== LIST)) refuse(`${LIST} names a path outside the site`);
      // The model the statement names is the list the site carries, which is
      // one of the files checked below.
      if (statement.model && manifest.files.find((f) => f.path === MODEL)?.sha256 !== statement.model) refuse(`${MODEL} is not the model the statement names`);
      // Room for the whole site as if no block were shared with the last one.
      const need = manifest.files.reduce((n, f) => n + f.size, 0) / MB + minFreeMB;
      const free = await freeMB();
      if (free < need) refuse(`only ${Math.floor(free)} MB free on the node's disk, and this site needs ${Math.ceil(need)}`);

      job.status = "fetching the site over IPFS";
      // With progress, the node answers at once and writes a line as blocks
      // arrive. Without it the answer waits for the whole site, and Node's
      // fetch gives up on an answer with no headers after five minutes
      // (2026-12-01: "fetch failed" five minutes into the first publish).
      const pinning = await call("pin/add", { arg: root, progress: true }, { raw: true, ms: timeoutMs });
      let tail = "";
      let done = false;
      for await (const chunk of pinning.body) {
        tail += Buffer.from(chunk).toString("utf8");
        const lines = tail.split("\n");
        tail = lines.pop();
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line);
          if (event.Type === "error") refuse(`the node could not fetch the site: ${event.Message}`);
          if (Array.isArray(event.Pins) && event.Pins.includes(root)) done = true;
        }
      }
      if (!done) refuse("the node stopped fetching the site before it held all of it");
      pinned = true;

      job.status = "checking every file";
      const files = await listed(root);
      const named = new Map(manifest.files.map((f) => [f.path, f]));
      for (const path of files) if (path !== LIST && !named.has(path)) refuse(`${path} is in the root but not in ${LIST}`);
      for (const f of manifest.files) {
        if (!files.has(f.path)) refuse(`${f.path} is in ${LIST} but not in the root`);
        const seen = await sha256Of(`/ipfs/${root}/${f.path}`);
        if (seen.size !== f.size) refuse(`${f.path} is not the ${f.size} bytes ${LIST} names`);
        if (seen.sha256 !== f.sha256) refuse(`${f.path} is not the SHA-256 ${LIST} names`);
      }

      job.status = "publishing";
      const before = await state();
      // Checked again: another publish may have finished meanwhile.
      if (!(job.signedAt > before.signedAt)) refuse("a site signed later is already published");
      await call("name/publish", { arg: `/ipfs/${root}`, key, quieter: true, "allow-offline": true }, { ms: 10 * 60_000 });
      // What was signed, kept as it was given, so a device can check the
      // published site against the signature itself (HK-101). Written before
      // the state names this root: a reader never finds a root without them.
      const { text, bundle } = given.get(root);
      await writeFile(`${statePath}.signed.new`, JSON.stringify({ root, statement: text, bundle }) + "\n");
      await rename(`${statePath}.signed.new`, `${statePath}.signed`);
      await writeFile(`${statePath}.new`, JSON.stringify({ root, signedAt: job.signedAt, revision: statement.revision, manifest: statement.manifest, model: statement.model }) + "\n");
      await rename(`${statePath}.new`, statePath);
      if (before.root && before.root !== root) await call("pin/rm", { arg: before.root }).catch(() => {});
      // The replaced site's blocks are no longer pinned or named; take the disk back.
      // A line per block removed keeps the answer moving, as the fetch above.
      await call("repo/gc", {}, { raw: true, ms: 30 * 60_000 }).then((r) => r.text()).catch(() => {});
      job.status = "published";
    } catch (error) {
      job.status = "refused";
      job.reason = error instanceof Refused ? error.message : `the publish failed: ${error?.message ?? error}`;
      const now = await state();
      if (pinned && now.root !== root) await call("pin/rm", { arg: root }).catch(() => {});
    } finally {
      busy = null;
      given.delete(root);
    }
  }

  // The statement and bundle of the published root, or nothing: a site
  // published before they were kept has none, and none is made up for it.
  const signed = async () => {
    try {
      const kept = JSON.parse(await readFile(`${statePath}.signed`, "utf8"));
      return kept.root === (await state()).root ? kept : null;
    } catch { return null; }
  };

  // Checks the signature and the statement, then starts the publish.
  async function request(statementText, bundle) {
    const bytes = new TextEncoder().encode(statementText);
    const statement = readStatement(bytes);
    const facts = await verify(bundle, bytes);
    const failed = FACTS.filter((f) => facts[f] !== true);
    if (failed.length) refuse(`the signature does not hold: ${failed.join(", ")}`);
    const now = await state();
    if (now.root === statement.root) return { code: 200, body: { root: statement.root, status: "published" } };
    if (!(facts.signedAt > now.signedAt)) refuse("the statement is not newer than the published site");
    if (busy && busy !== statement.root) return { code: 409, body: { root: busy, status: "another publish is running" } };
    if (!busy) {
      busy = statement.root;
      const job = { root: statement.root, status: "accepted", signedAt: facts.signedAt };
      jobs.set(statement.root, job);
      given.set(statement.root, { text: statementText, bundle });
      run(job, statement);
    }
    return { code: 202, body: { root: statement.root, status: jobs.get(statement.root).status } };
  }

  return {
    request,
    status: (root) => jobs.get(root) ?? null,
    published: state,
    signed,
    idle: () => busy === null,
  };
}

// ---------------------------------------------------------------- the service
async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const { verifyBundle } = await import("../../web/sigstore.mjs");
  // Generated from the hub's model (app/tools/gen_kernel.py), never edited.
  const policy = JSON.parse(await readFile(join(here, "policy.json"), "utf8"));
  const STATE = process.env.STATE ?? "/state/published.json";
  const DISK = process.env.DISK ?? "/disk";
  const publisher = createPublisher({
    api: process.env.IPFS_API ?? "http://hub-ipfs:5001",
    key: process.env.KEY ?? "gethologram",
    statePath: STATE,
    verify: (bundle, bytes) => verifyBundle(bundle, bytes, { ...policy, predicateType: policy.sitePredicateType }),
    freeMB: async () => { const s = await statfs(DISK); return (s.bavail * s.bsize) / MB; },
  });
  const send = (res, code, body, more = {}) => res.writeHead(code, { "content-type": "application/json", ...more }).end(JSON.stringify(body) + "\n");
  // What a device checks a release with is public, and a page on any origin may read it.
  const ANY_ORIGIN = { "access-control-allow-origin": "*" };
  const sendBytes = (res, code, type, bytes, more = {}) => res.writeHead(code, { "content-type": type, "content-length": bytes.length, ...more }).end(bytes);
  // The containers sweep's rounds (deploy/publish/containers.mjs, HK-85, HK-86) and κ bucket versions (HK-89, HK-90),
  // each signed by its own workflow of the hub's: a statement holds only if one of the two signed it.
  const { bucketsRoute, containersRoute, createContainers } = await import("./containers.mjs");
  const signedBy = async (bundle, bytes) => {
    const made = await verifyBundle(bundle, bytes, { ...policy, identity: policy.containersIdentity, predicateType: policy.containersPredicateType });
    if (made.identity === true && made.predicate === true) return { ...made, workflow: "containers" };
    return { ...(await verifyBundle(bundle, bytes, { ...policy, identity: policy.bucketsIdentity, predicateType: policy.bucketsPredicateType })), workflow: "buckets" };
  };
  const containers = createContainers({
    api: process.env.IPFS_API ?? "http://hub-ipfs:5001",
    statePath: process.env.CONTAINERS ?? "/state/containers.json",
    verify: signedBy,
    freeMB: async () => { const s = await statfs(DISK); return (s.bavail * s.bsize) / MB; },
  });
  const buckets = bucketsRoute(containers);
  // The ledger of claims and signed releases (deploy/publish/ledger.mjs, HK-71).
  const { ACCOUNTS, createLedger, huggingFaceLists, ledgerRoute, registryRevoked } = await import("./ledger.mjs");
  const { blake3Stream } = await import("../../tools/blake3.mjs");
  const { originsOf } = await import("../../frame/panels.mjs");
  const ledger = createLedger({
    api: process.env.IPFS_API ?? "http://hub-ipfs:5001",
    statePath: process.env.LEDGER ?? "/state/ledger.json",
    origins: originsOf(process.env.ACCOUNTS ?? ACCOUNTS),
    hash: async (bytes) => { const h = blake3Stream(); h.update(bytes); return h.finish().blake3; },
    stream: blake3Stream,
    listed: (namespace) => huggingFaceLists(namespace),
    revokedOf: (account) => registryRevoked(account),
    freeMB: async () => { const s = await statfs(DISK); return (s.bavail * s.bsize) / MB; },
  });
  createServer(async (req, res) => {
    try {
      const path = new URL(req.url, "http://x").pathname.replace(/\/$/, "");
      if (req.method === "GET" && path === "/_hologram/publish") return send(res, 200, await publisher.published());
      if (req.method === "GET" && (path === "/_hologram/publish/statement" || path === "/_hologram/publish/bundle")) {
        const kept = await publisher.signed();
        if (!kept) return send(res, 404, { status: "unknown", reason: "the published site's statement was not kept" });
        if (path.endsWith("/bundle")) return send(res, 200, kept.bundle, ANY_ORIGIN);
        return sendBytes(res, 200, "application/json", Buffer.from(kept.statement), ANY_ORIGIN);
      }
      if (req.method === "GET" && path.startsWith("/_hologram/publish/")) {
        const job = publisher.status(path.slice("/_hologram/publish/".length));
        return job ? send(res, 200, job) : send(res, 404, { status: "unknown" });
      }
      if (req.method === "POST" && path === "/_hologram/publish") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 256 * 1024) return send(res, 413, { status: "refused", reason: "the request is larger than a statement and its bundle" });
        }
        const { statement, bundle } = JSON.parse(body);
        const { code, body: answer } = await publisher.request(String(statement), bundle);
        return send(res, code, answer);
      }
      if (await ledgerRoute(ledger, req, (code, body) => send(res, code, body))) return;
      if (await buckets(req, res)) return;
      if (await containersRoute(containers, req, (code, body, more) => send(res, code, body, more), (code, type, bytes, more) => sendBytes(res, code, type, bytes, more))) return;
      send(res, 404, { status: "unknown" });
    } catch (error) {
      send(res, error instanceof Refused ? 403 : 400, { status: "refused", reason: error instanceof Refused ? error.message : "the request is not {statement, bundle}" });
    }
  }).listen(Number(process.env.PORT ?? 8790), process.env.HOST ?? "0.0.0.0");
  console.log(`publish: serving, signer ${policy.identity}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
