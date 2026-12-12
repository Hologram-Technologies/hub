// kappa-storage.mjs: κ buckets read by name through one object, over any number of sources.
//
// A source is { name, resolve?(bucket) -> version CID | null, get?(cid, signal) -> Uint8Array | null }. Sources with
// `resolve` say which version a bucket name stands for; they are asked in the order given and the first version wins.
// Sources with `get` give blocks through openSources (kappa-sources.mjs), so every block is checked against its CID.
// This module takes a resolver's answer as given: whether a name may be served is decided before it, by whoever
// builds the list of sources.
//
// openStorage({ sources, policy }) gives { info, list, head, get, put, struck, sources }. Every failure is a StorageError whose
// `code` is one of FAILURES. policy: { hedge, timeout } for openSources; { parallel, window } blocks per read;
// { order, only, ignore } name sources or kinds (kappa-sources.mjs arrange: a person's order first, then free and
// unowned holders before billed ones). A resolver is called resolve(bucket, get), get giving checked blocks.
import { openSources, arrange } from "./kappa-sources.mjs";
import { openBucket, readObject } from "./kappa-bucket.mjs";
import { PAYLOAD } from "./kappa-blocks.mjs";

export const FAILURES = Object.freeze(["BucketNotFound", "EntryNotFound", "RangeNotSatisfiable", "SourceUnavailable", "WriteRefused", "NotImplemented"]);

export class StorageError extends Error {
  constructor(code, message, cause) { super(message, cause ? { cause } : undefined); this.name = "StorageError"; this.code = code; }
}
const fail = (code, message, cause) => { throw new StorageError(code, message, cause); };
// A read that fails for any reason of its own (a block no source gave, or one that is not what its parent says).
const reading = async (what, work) => { try { return await work(); } catch (e) { if (e instanceof StorageError) throw e; fail("SourceUnavailable", `no source gave ${what}`, e); } };

export function openStorage({ sources = [], policy = {} } = {}) {
  const { hedge, timeout, parallel = 64, window = 64, order, only, ignore } = policy;
  const asked = arrange(sources, { order, only, ignore });
  const resolvers = asked.filter((s) => typeof s.resolve === "function");
  const blocks = openSources(asked.filter((s) => typeof s.get === "function"), { ...(hedge === undefined ? {} : { hedge }), ...(timeout === undefined ? {} : { timeout }) });
  const get = (cid) => blocks.get(cid);
  const opened = new Map(); // version CID -> opened bucket; a version never changes

  // The first version any resolver gives. Unknown to all is BucketNotFound; if one could not answer, nobody knows.
  async function versionOf(bucket) {
    let failed = null;
    for (const s of resolvers) {
      try { const v = await s.resolve(bucket, get); if (v) return String(v); } catch (e) { failed = e; }
    }
    return failed ? fail("SourceUnavailable", `could not resolve bucket ${bucket}`, failed) : fail("BucketNotFound", `no bucket ${bucket}`);
  }
  async function open(bucket) {
    const v = await versionOf(bucket);
    if (!opened.has(v)) { const p = openBucket(v, get); opened.set(v, p); p.catch(() => opened.delete(v)); }
    return reading(`bucket ${bucket} at ${v}`, () => opened.get(v));
  }
  async function entryOf(bucket, key) {
    const b = await open(bucket), entry = await reading(`the path to ${key} in ${bucket}`, () => b.lookup(key));
    return entry ? { b, entry } : fail("EntryNotFound", `no key ${key} in bucket ${bucket}`);
  }

  /** { id, version, count, size, parent } */
  async function info(bucket) {
    const b = await open(bucket);
    return { id: bucket, version: b.version, count: b.count, size: b.size, parent: b.parent };
  }
  /** As S3 ListObjectsV2: { version, contents: [{ key, list, size, sha256, type? }], prefixes, truncated, next }. */
  async function list(bucket, options = {}) {
    const b = await open(bucket);
    return { version: b.version, ...(await reading(`a listing of ${bucket}`, () => b.list(options))) };
  }
  /** { key, version, list, size, sha256, type? } */
  async function head(bucket, key) {
    const { b, entry } = await entryOf(bucket, key);
    return { key, version: b.version, ...entry };
  }
  /**
   * Bytes start (default 0) to end (exclusive, default the size) of an object, as { entry, version, start, end } that
   * is also an async iterable of Uint8Array. The first `window` blocks are read before this returns, so a missing
   * object fails here; a later failure is thrown by the iteration.
   */
  async function read(bucket, key, { start = 0, end } = {}) {
    const { b, entry } = await entryOf(bucket, key), size = entry.size;
    const to = Math.min(end ?? size, size);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(to) || start < 0 || start > to || (start === to && size > 0)) fail("RangeNotSatisfiable", `bytes ${start} to ${end ?? size} are not in ${key} (${size} bytes)`);
    const step = window * PAYLOAD, what = `the blocks of ${key} in ${bucket}`;
    const part = (at) => reading(what, () => readObject(entry, get, { parallel, start: at, end: Math.min(to, at + step) }));
    const first = start < to ? await part(start) : null;
    return {
      entry, version: b.version, start, end: to,
      async *[Symbol.asyncIterator]() {
        if (first) yield first;
        for (let at = start + step; at < to; at += step) yield await part(at);
      },
    };
  }
  /** Writes are off. */
  async function put(bucket) { fail("WriteRefused", `bucket ${bucket} takes no writes here`); }

  /** Every source in asking order: [{ name, kind, names, blocks, struck }]. */
  const listed = () => asked.map((s) => ({ name: s.name, kind: s.kind ?? "other", names: typeof s.resolve === "function", blocks: typeof s.get === "function", struck: blocks.struck().includes(s.name) }));
  return { info, list, head, get: read, put, struck: blocks.struck, sources: listed };
}
