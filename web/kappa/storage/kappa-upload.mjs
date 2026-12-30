// kappa-upload.mjs: a person's files become a new version of their bucket, kept on the stores they chose and named by
// a head their own Prism ID signs.
//
// The order is fixed, and each step waits for the one before it:
//   1. the files are cut into blocks and a bucket version is built (kappa-bucket.mjs), on this device;
//   2. every block is put on each chosen store and read back (kappa-providers.mjs place);
//   3. only if at least `need` stores hold every block is the person asked to sign;
//   4. the signed head is handed to `submit` (the hub's admission), and only what it admits is reported as published.
// So a head is never signed for blocks nobody holds, and nothing is called published on this device's word alone.
//
// Whose bucket: a bucket is named <namespace>/<name>, and the namespace is the person's Prism ID itself (its 64 hex
// digits). So there is no list of who owns what and nothing to claim first: a head is admitted only when the Prism ID
// that signed it is the namespace it names. `admit` is that decision, whole, for a host to run.
//
// This module holds no key. `sign(action, payload)` is the person's Prism ID signing one action (account.mjs and Prism
// ID's signAction, one approval of exactly this action); `submit({ head, envelope })` is the host's. The envelope is
// Prism ID's own JSON and stays beside the blocks, not inside one: the version's address does not depend on who signed.
import { putObject, writeBucket } from "./kappa-bucket.mjs";
import { place } from "./kappa-providers.mjs";

export const HEAD_ACTION = "hologram/bucket-head/1";
const BUCKET = /^[a-z0-9][a-z0-9._-]{0,95}\/[a-z0-9][a-z0-9._-]{0,95}$/i;
const VERSION = /^bafyr4i[a-z2-7]{52}$/;
const refuse = (code, message, more = {}) => { throw Object.assign(new Error(message), { code, ...more }); };

/**
 * What a head says, and all it says: this bucket's version number `seq` is `version`, after `prev`. `count` is the
 * number of keys in the version and `size` the sum of their files' own byte lengths (each entry's `size`), not blocks
 * or stored bytes: a host can recompute both from the version (openBucket count and size) and refuse a mismatch. Who
 * signed is in the envelope only, never repeated here.
 */
export function headOf({ bucket, version, prev = null, seq, count, size }) {
  if (!BUCKET.test(bucket ?? "")) refuse("upload.bucket", "a bucket is named namespace/name");
  if (!VERSION.test(version ?? "") || !(prev === null || VERSION.test(prev))) refuse("upload.version", "a version is a dag-cbor BLAKE3 CID");
  if (!Number.isSafeInteger(seq) || seq < 0 || (seq === 0) !== (prev === null)) refuse("upload.seq", "the first head has seq 0 and no prev; every later one names its prev");
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(size) || size < 0) refuse("upload.count", "count and size are whole numbers");
  if (version === prev) refuse("upload.version", "a head names a new version");
  return { bucket, version, prev, seq, count, size };
}

const PRISM = /^sha256:([0-9a-f]{64})$/;
/** The namespace a Prism ID owns: its own 64 hex digits. */
export function namespaceOf(prism) {
  const m = PRISM.exec(String(prism ?? "")); if (!m) refuse("upload.prism", "a Prism ID is sha256: and 64 hex digits");
  return m[1];
}
/** The bucket `name` of the person `prism`. */
export const bucketOf = (prism, name) => `${namespaceOf(prism)}/${name}`;

const SAME = ["bucket", "version", "prev", "seq", "count", "size"];
/**
 * A host's whole decision on a signed head. `verify(envelope)` is Prism ID's verifyAction for the signer's own log
 * (audience, time window, replay, signature); `prior` is the bucket's current head or null; `measure(version)` gives
 * the version's own { count, size } once the host has read it, or null if it cannot read it. Gives
 * { admitted, reason }. Nothing here ranks or prefers: each test is true or false.
 */
export async function admit({ head, envelope }, { verify, prior = null, measure }) {
  const no = (reason) => ({ admitted: false, reason });
  let h; try { h = headOf(head ?? {}); } catch (e) { return no(e.code ?? "upload.head"); }
  const body = envelope?.body;
  if (!body || body.action !== HEAD_ACTION) return no("not a bucket head action");
  if (!body.payload || SAME.some((k) => body.payload[k] !== h[k]) || Object.keys(body.payload).length !== SAME.length) return no("the signed payload is not this head");
  let space; try { space = namespaceOf(body.prism); } catch { return no("the signer is not a Prism ID"); }
  if (h.bucket.split("/")[0] !== space) return no("the bucket is not the signer's own");
  const checked = await verify(envelope);
  if (!checked || checked.allowed !== true) return no(`Prism ID: ${checked?.reason ?? "refused"}`);
  if (prior === null ? !(h.seq === 0 && h.prev === null) : !(h.seq === prior.seq + 1 && h.prev === prior.version)) return no("the head does not follow the bucket's current head");
  const m = await measure(h.version);
  if (!m) return no("the version cannot be read from any holder");
  if (m.count !== h.count || m.size !== h.size) return no("count or size is not the version's own");
  return { admitted: true, reason: "ok" };
}

/** Whether a head may be signed after a placement: at least `need` stores hold every block (kappa-rules maySign). */
export const holders = (rows) => rows.filter((r) => r.failed.length === 0 && r.placed > 0).map((r) => r.name);

/**
 * files: Map of key -> Uint8Array | { bytes, type }. targets: sources with put. after: { version, seq } of the head
 * this one follows, or null for a bucket's first. Gives { head, envelope, admitted, rows, holders, blocks }.
 */
export async function upload({ bucket, files, after = null, targets, need = 1, sign, submit, parallel = 8, prism = null }) {
  if (prism !== null && String(bucket).split("/")[0] !== namespaceOf(prism)) refuse("upload.namespace", "this bucket is not this person's own; nothing was placed");
  if (typeof sign !== "function" || typeof submit !== "function") refuse("upload.signer", "an upload needs the person's signer and the host's admission");
  if (!Number.isSafeInteger(need) || need < 1) refuse("upload.need", "at least one store must hold the blocks");
  const entries = new Map(), all = new Map(); let size = 0;
  for (const [key, f] of files) {
    const bytes = f instanceof Uint8Array ? f : f.bytes, o = putObject(bytes, f instanceof Uint8Array ? {} : { type: f.type });
    entries.set(key, o.entry); size += bytes.length;
    for (const [c, b] of o.blocks) all.set(c, b);
  }
  const made = writeBucket(entries, after?.version ?? null);
  for (const [c, b] of made.blocks) all.set(c, b);
  const head = headOf({ bucket, version: made.version, prev: after?.version ?? null, seq: after ? after.seq + 1 : 0, count: entries.size, size });
  const rows = await place(all, targets, { parallel });
  const held = holders(rows);
  if (held.length < need) refuse("upload.unheld", `${held.length} of the ${need} stores needed hold every block; nothing was signed`, { rows });
  const envelope = await sign(HEAD_ACTION, head);
  const admitted = await submit({ head, envelope });
  if (!admitted) refuse("upload.refused", "the host did not admit the head; the blocks are placed but the bucket is unchanged", { rows, head, envelope });
  return { head, envelope, admitted, rows, holders: held, blocks: all.size };
}
