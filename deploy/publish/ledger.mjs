// The hub's ledger of namespace claims and signed releases (HK-71,
// docs/releases.md).
//
// Why: a release signed by its publisher (HK-66) is only found if someone
// records it, and "the first claim wins" (HK-67) needs an order. The ledger is
// that record and that order. It trusts no one who submits: every claim and
// release is checked with the same code a client runs (web/release.mjs, the
// kernel's decisions, the frame's signature checks), with the owners the
// ledger itself holds, the namespaces Hugging Face lists and the keys the
// PrismID registry has revoked. A release's bytes must also be on IPFS under
// the directory it names, every file the size and BLAKE3 its signed root
// names, before the ledger pins them and records it. A source this cannot
// reach is a refusal, never a guess.
//
// What the ledger cannot prove is its own order: who claimed a namespace first
// is the order this server recorded. The ledger is published whole, so anyone
// can check every entry again, but not that nothing was left out.
//
// What: createLedger, with claim(), release() and entries(); Refused names why.
import { readFile, rename, writeFile } from "node:fs/promises";
import { ANSWER, namespaceOf, verifyClaim, verifyRelease } from "../../web/release.mjs";

export const LEDGER_FORMAT = "hologram.hub.ledger/1";
// The PrismID sign-in page whose passkeys sign claims and releases.
export const ACCOUNTS = "https://id.uor.foundation";
const MB = 1024 * 1024;

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

const WHY = {
  [ANSWER.forged]: "the signature does not hold for this statement",
  [ANSWER.notOwner]: "the signing account does not own the namespace",
  [ANSWER.revoked]: "the signing key is revoked",
  [ANSWER.claimTaken]: "another account holds the namespace",
  [ANSWER.claimReserved]: "Hugging Face lists the namespace",
};

// api: the IPFS node's HTTP API. origins: the PrismID origins whose
// signatures count. hash(bytes) and stream() give BLAKE3. listed(namespace)
// answers whether Hugging Face lists it; revokedOf(account) the account's
// revoked key IDs. Both throw when their source cannot be reached.
export function createLedger({ api, statePath, origins, hash, stream, listed, revokedOf, freeMB, minFreeMB = 1500, maxReleaseMB = 2048, timeoutMs = 30 * 60_000 }) {
  const call = async (path, params = {}, { ms = 120_000, raw = false } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) q.append(k, String(v));
    const response = await fetch(`${api}/api/v0/${path}?${q}`, { method: "POST", signal: AbortSignal.timeout(ms) });
    if (!response.ok) refuse(`the node refused ${path}: ${(await response.text()).slice(0, 200)}`);
    return raw ? response : response.json();
  };

  const load = async () => {
    try { return JSON.parse(await readFile(statePath, "utf8")); } catch { return { format: LEDGER_FORMAT, claims: [], releases: [] }; }
  };
  const save = async (ledger) => {
    await writeFile(`${statePath}.new`, JSON.stringify(ledger) + "\n");
    await rename(`${statePath}.new`, statePath);
  };
  const ownersOf = (ledger) => new Map(ledger.claims.map((c) => [c.namespace.toLowerCase(), c.account]));
  // One write at a time, so two claims on one namespace are ordered.
  let queue = Promise.resolve();
  const serial = (work) => (queue = queue.then(work, work));

  const reachable = async (what, source) => {
    try { return await source(); } catch (error) { refuse(`${what} could not be checked: ${error?.message ?? error}`); }
  };

  async function claim(signed) {
    return serial(async () => {
      const ledger = await load();
      const owners = ownersOf(ledger);
      const namespace = String(signed?.namespace ?? "");
      const isListed = await reachable("whether Hugging Face lists the namespace", () => listed(namespace));
      const revoked = new Set(await reachable("the account's revoked keys", () => revokedOf(String(signed?.account ?? ""))));
      const v = await verifyClaim(signed, { origins, owners, revoked, listed: isListed ? new Set([namespace.toLowerCase()]) : new Set() });
      if (v.answer !== ANSWER.claimAccept) refuse(WHY[v.answer] ?? `refused (${v.answer})`);
      if (owners.get(namespace.toLowerCase()) === v.account) return { recorded: false, namespace, account: v.account };
      ledger.claims.push({ namespace, account: v.account, at: Date.now(), claim: { assertion: signed.assertion, records: signed.records } });
      await save(ledger);
      return { recorded: true, namespace, account: v.account };
    });
  }

  // Every file under the directory, read from the node: paths, sizes, BLAKE3.
  async function filesUnder(cid) {
    const found = new Map();
    const walk = async (dir) => {
      const { Objects } = await call("ls", { arg: `/ipfs/${cid}${dir ? `/${dir}` : ""}`, size: false }, { ms: timeoutMs });
      for (const link of Objects[0].Links) {
        const path = dir ? `${dir}/${link.Name}` : link.Name;
        if (link.Type === 1) await walk(path);
        else if (link.Type === 2) found.set(path, null);
        else refuse(`${path} is neither a file nor a directory`);
      }
    };
    await walk("");
    return found;
  }

  async function release(signed, cid) {
    if (!/^baf[a-z2-7]{50,}$/.test(String(cid ?? ""))) refuse("a release names the CIDv1 of the IPFS directory that holds its files");
    return serial(async () => {
      const ledger = await load();
      const owners = ownersOf(ledger);
      const account = owners.get(namespaceOf(signed?.root?.repo ?? "").toLowerCase());
      if (!account) refuse("no account has claimed the namespace");
      const revoked = new Set(await reachable("the account's revoked keys", () => revokedOf(account)));
      const v = await verifyRelease(signed, { origins, hash, owners, revoked });
      if (v.answer !== ANSWER.accept) refuse(WHY[v.answer] ?? `refused (${v.answer})`);
      if (ledger.releases.some((r) => r.name === v.name)) return { recorded: false, name: v.name, repo: v.repo };
      const bytes = signed.root.files.reduce((n, f) => n + f.size, 0);
      if (bytes > maxReleaseMB * MB) refuse(`the release is ${Math.ceil(bytes / MB)} MB, past the ${maxReleaseMB} MB this hub holds for a publisher`);
      const free = await freeMB();
      if (free < bytes / MB + minFreeMB) refuse(`only ${Math.floor(free)} MB free on the node's disk`);

      // The bytes: fetched over IPFS and checked against the root, then pinned. A refused release leaves stored files alone.
      try {
        const under = await filesUnder(cid);
        const named = new Map(signed.root.files.map((f) => [f.path, f]));
        for (const path of under.keys()) if (!named.has(path)) refuse(`${path} is in the directory but not in the release`);
        for (const f of signed.root.files) {
          if (!under.has(f.path)) refuse(`${f.path} is in the release but not in the directory`);
          const h = stream();
          const response = await call("cat", { arg: `/ipfs/${cid}/${f.path}` }, { raw: true, ms: timeoutMs });
          for await (const chunk of response.body) h.update(chunk);
          const seen = h.finish();
          if (seen.length !== f.size || seen.blake3 !== f.blake3) refuse(`${f.path} is not the bytes the release names`);
        }
        await call("pin/add", { arg: cid, progress: false }, { ms: timeoutMs });
      } catch (error) {
        if (error instanceof Refused) throw error;
        refuse(`the directory could not be fetched over IPFS: ${error?.message ?? error}`);
      }
      ledger.releases.push({ name: v.name, repo: v.repo, account: v.account, cid, at: Date.now(), root: signed.root, assertion: signed.assertion, records: signed.records });
      await save(ledger);
      return { recorded: true, name: v.name, repo: v.repo, account: v.account, cid };
    });
  }

  return { claim, release, entries: load };
}

// ---------------------------------------------------------------- the sources
// Whether Hugging Face lists a namespace: a user or an organization of that
// name, or a model under it. Only "no such name" answers false; anything else
// unexpected throws, and the claim is refused rather than guessed.
export async function huggingFaceLists(namespace, { fetch: get = fetch } = {}) {
  const HF = "https://huggingface.co";
  for (const path of [`/api/users/${encodeURIComponent(namespace)}/overview`, `/api/organizations/${encodeURIComponent(namespace)}/overview`]) {
    const response = await get(`${HF}${path}`, { signal: AbortSignal.timeout(30_000) });
    if (response.ok) return true;
    if (response.status !== 404 && response.status !== 401) throw new Error(`Hugging Face answered ${response.status}`);
  }
  const models = await get(`${HF}/api/models?author=${encodeURIComponent(namespace)}&limit=1`, { signal: AbortSignal.timeout(30_000) });
  if (!models.ok) throw new Error(`Hugging Face answered ${models.status}`);
  return (await models.json()).length > 0;
}

// The key IDs the PrismID registry has revoked for an account; none for an
// account it does not know.
export async function registryRevoked(account, { registry = "https://registry.uor.foundation", fetch: get = fetch } = {}) {
  const response = await get(`${registry}/passkey/account/${encodeURIComponent(account)}`, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`the registry answered ${response.status}`);
  return (await response.json()).revoked ?? [];
}

// ---------------------------------------------------------------- the routes
// GET /_hologram/ledger, POST /_hologram/ledger/claim {signed claim},
// POST /_hologram/ledger/release {signed release, cid}. Answers true when the
// request was one of these.
export async function ledgerRoute(ledger, req, send) {
  const path = new URL(req.url, "http://x").pathname.replace(/\/$/, "");
  if (!path.startsWith("/_hologram/ledger")) return false;
  try {
    if (req.method === "GET" && path === "/_hologram/ledger") return send(200, await ledger.entries()), true;
    if (req.method !== "POST" || !["/_hologram/ledger/claim", "/_hologram/ledger/release"].includes(path)) return send(404, { status: "unknown" }), true;
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4 * MB) return send(413, { status: "refused", reason: "the request is larger than a signed release" }), true;
    }
    let parsed;
    try { parsed = JSON.parse(body); } catch { return send(400, { status: "refused", reason: "the request is not JSON" }), true; }
    const answer = path.endsWith("/claim") ? await ledger.claim(parsed) : await ledger.release(parsed, parsed?.cid);
    send(answer.recorded ? 201 : 200, { status: "recorded", ...answer });
  } catch (error) {
    if (error instanceof Refused) send(403, { status: "refused", reason: error.message });
    else send(400, { status: "refused", reason: `the request could not be checked: ${error?.message ?? error}` });
  }
  return true;
}
