// Releases signed by their publisher (HK-65, HK-66, HK-67, docs/releases.md).
//
// Why: until now every fact about a release was Hugging Face's, witnessed by
// this repository's workflow. A publisher could not say "this is mine" in a
// way a client checks without asking anyone. Here a release has a name of its
// own, the BLAKE3 of one canonical root listing its files, and its publisher
// signs that name with a PrismID passkey (prism/identity/1). A client checks
// the signature in its own process with the frame's checks, so neither the
// hub nor the identity registry is trusted to say who published what.
//
// Who may publish under a namespace is decided by claims: an account claims a
// namespace by signing it, the first claim the hub's signed index records
// wins, and a namespace Hugging Face lists cannot be claimed. Whether a
// release or a claim is accepted is the kernel's rule (app/src/Publish.lex.tex),
// copied below line for line; Lean proves acceptance needs every condition.
//
// What: canonicalRoot, releaseName, releaseMessage, claimMessage,
// verifyRelease, verifyClaim, publishDecision, claimDecision, ANSWER and
// ReleaseError, whose `code` names what is malformed. A signature that does
// not hold is not an error: it is an answer, publishForged.
import { IdentityError, acceptRecord, verifySigned } from "../frame/panels.mjs";

export const FORMAT = "hologram.hub.release/1";
export const ANSWER = Object.freeze({
  accept: 50, forged: 51, notOwner: 52, revoked: 53, claimAccept: 54, claimTaken: 55, claimReserved: 56,
});

// The kernel's rules (app/src/Publish.lex.tex, publishDecision and claimDecision).
export const publishDecision = (holds, live, owner) => (holds === 1 ? (live === 1 ? (owner === 1 ? ANSWER.accept : ANSWER.notOwner) : ANSWER.revoked) : ANSWER.forged);
export const claimDecision = (holds, taken, listed) => (holds === 1 ? (taken === 0 ? (listed === 0 ? ANSWER.claimAccept : ANSWER.claimReserved) : ANSWER.claimTaken) : ANSWER.forged);

export class ReleaseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReleaseError";
    this.code = code;
  }
}
const malformed = (code, message) => {
  throw new ReleaseError(code, message);
};

const NAMESPACE = /^[A-Za-z0-9][\w.-]{0,95}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();

export const namespaceOf = (repo) => String(repo).split("/")[0];

// Paths are ordered by their UTF-8 bytes, so every reader in every language
// orders them alike.
function byBytes(a, b) {
  const x = enc.encode(a);
  const y = enc.encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

// The one byte string a release's name is the hash of: fixed key order, no
// whitespace, files ordered by path. A root that is not well formed has no
// name, so it can be neither signed nor checked.
export function canonicalRoot({ repo, revision, files } = {}) {
  const [namespace, name, extra] = String(repo ?? "").split("/");
  if (extra !== undefined || !NAMESPACE.test(namespace ?? "") || !NAMESPACE.test(name ?? "")) malformed("repo", "a release names its repository as <namespace>/<name>");
  if (typeof revision !== "string" || revision.length === 0 || revision.length > 128 || /[\n\t]/.test(revision)) malformed("revision", "a release names its revision as one line of at most 128 characters");
  if (!Array.isArray(files) || files.length === 0) malformed("files", "a release lists at least one file");
  const seen = new Set();
  const listed = files.map((f) => {
    const path = f?.path;
    if (typeof path !== "string" || /[\t\n]/.test(path) || !path.split("/").every((s) => s !== "" && s !== "." && s !== "..")) malformed("path", `${path} is not a path inside the release`);
    if (seen.has(path)) malformed("path", `${path} is listed twice`);
    seen.add(path);
    if (!Number.isSafeInteger(f.size) || f.size < 0) malformed("size", `${path} has no size`);
    if (!HEX64.test(f.blake3 ?? "")) malformed("blake3", `${path} has no BLAKE3`);
    return { path, size: f.size, blake3: f.blake3 };
  });
  listed.sort((a, b) => byBytes(a.path, b.path));
  return enc.encode(JSON.stringify({ format: FORMAT, repo, revision, files: listed }));
}

// `hash(bytes)` answers 64 lowercase hex: the hub's BLAKE3, or the caller's.
export async function releaseName(root, hash) {
  return hash(canonicalRoot(root));
}

export const releaseMessage = (repo, name) => `prism/identity/release/1\n${repo}\n${name}`;
export const claimMessage = (namespace, account) => `prism/identity/claim/1\n${namespace}\n${account}`;

// The passkey of record signed `message`, and its key is not revoked. A
// signature that does not hold answers null; anything else malformed throws.
async function signer(assertion, records, message, origins) {
  try {
    const record = await acceptRecord(assertion?.credential, records ?? [], origins);
    await verifySigned(record, assertion, message, origins);
    return record;
  } catch (error) {
    if (error instanceof IdentityError) return null;
    throw error;
  }
}

// signed: { root, assertion, records }. owners: namespace (lowercase) to the
// account whose claim the signed index records; revoked: revoked key IDs.
export async function verifyRelease(signed, { origins, hash, owners = new Map(), revoked = new Set() }) {
  const name = await releaseName(signed?.root, hash);
  const repo = signed.root.repo;
  const record = await signer(signed.assertion, signed.records, releaseMessage(repo, name), origins);
  const holds = record ? 1 : 0;
  const live = record && !revoked.has(record.key) ? 1 : 0;
  const owner = record && owners.get(namespaceOf(repo).toLowerCase()) === record.account ? 1 : 0;
  return { answer: publishDecision(holds, live, owner), name, repo, account: record?.account ?? null, key: record?.key ?? null };
}

// Who signed a release, when the signature holds, before anything is known
// of who owns its namespace: what a publisher's own tool checks before it
// hands a signed release on. Null when the signature does not hold.
export async function releaseSigner(signed, { origins, hash }) {
  const name = await releaseName(signed?.root, hash);
  const record = await signer(signed.assertion, signed.records, releaseMessage(signed.root.repo, name), origins);
  return record ? { name, account: record.account, key: record.key } : null;
}

// claim: { namespace, account, assertion, records }. listed: namespaces
// (lowercase) Hugging Face lists. A claim holds only when a live key of the
// account it names signed it.
export async function verifyClaim(claim, { origins, owners = new Map(), revoked = new Set(), listed = new Set() }) {
  const namespace = String(claim?.namespace ?? "");
  if (!NAMESPACE.test(namespace)) malformed("namespace", `${namespace} is not a namespace`);
  const account = String(claim.account ?? "");
  const record = await signer(claim.assertion, claim.records, claimMessage(namespace, account), origins);
  const holds = record && record.account === account && !revoked.has(record.key) ? 1 : 0;
  const key = namespace.toLowerCase();
  const taken = owners.has(key) && owners.get(key) !== account ? 1 : 0;
  return { answer: claimDecision(holds, taken, listed.has(key) ? 1 : 0), namespace, account: holds ? account : null };
}
