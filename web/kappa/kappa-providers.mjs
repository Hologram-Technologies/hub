// kappa-providers.mjs: block sources for openSources (kappa-sources.mjs) over stores that are not κ-native.
//
// Each is { name, get(cid, signal) -> Uint8Array | null } and, where the store takes writes, put(cid, bytes). A block
// is kept under a name made from its CID, so the store needs to know nothing about κ: openSources checks every block
// it gives against the CID asked for, and nothing here is trusted. "Not held" is null; any other failure throws.
//
//   s3Source        any S3-compatible store, path style: GET | PUT <endpoint>/<bucket>/<prefix><cid>, signed with AWS
//                   Signature Version 4 when a key is given, unsigned (a public bucket) when not.
//   providerSource  s3Source for a provider named in PROVIDERS: the person gives a bucket and keys, the host comes
//                   from the table, so a key is only ever sent to that provider's own host.
//   place           blocks put on each chosen source and read back, each checked against its CID both ways.
//   pinSource       an IPFS pinning store with an S3 face (Filebase): blocks go up as one CAR, which the store must
//                   report under the same root CID, and come back one by one from its IPFS gateway.
//   mappedSource    a network that names data its own way (Arweave, Filecoin, Walrus, Sia and the like): a table says
//                   which of its ids holds which CID; what it returns is checked like any other source's.
//   rangedSource    a host that holds the plain file (Hugging Face, any web server with ranged GET): a table says which
//                   byte range of which file is which block's payload; the block is rebuilt and checked on the device.
//   registrySource  a kappa-registry (UOR-Foundation/kappa-registry): GET | PUT /v2/<namespace>/blobs/blake3:<hex>,
//                   the block's κ label, which the registry itself checks on a put.
import { blake3, toHex } from "./hash.mjs";
import { labelOfCid, bytesOfCid } from "./kappa-cid.mjs";
import { encode, Link, cidOfBlock, PAYLOAD } from "./kappa-blocks.mjs";
import { checkPointer } from "./kappa-pointer.mjs";
import { encode as encodeBlock, cidOfBlock as cidOfProof } from "./kappa-blocks.mjs";

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const refuse = (code, message, more = {}) => { throw Object.assign(new Error(message), { code, ...more }); };
const sha256 = async (bytes, subtle) => hex(await subtle.digest("SHA-256", bytes));
const hmac = async (key, text, subtle) => new Uint8Array(await subtle.sign("HMAC", await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(text)));
// RFC 3986 unreserved characters stay; everything else is percent-encoded, as Signature Version 4 canonical paths are.
const segment = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers that sign one S3 request with AWS Signature Version 4 (header form, whole payload hashed). */
export async function signS3({ method, url, body = new Uint8Array(), accessKeyId, secretAccessKey, region, now = new Date(), subtle = globalThis.crypto.subtle, extra = {} }) {
  const u = new URL(url), date = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = date.slice(0, 8);
  const payload = await sha256(body, subtle);
  const headers = { host: u.host, "x-amz-content-sha256": payload, "x-amz-date": date, ...extra }, signed = Object.keys(headers).sort().join(";");
  const query = [...u.searchParams].map(([k, v]) => `${segment(k)}=${segment(v)}`).sort().join("&");
  const canonical = [method, u.pathname, query, ...Object.keys(headers).sort().map((k) => `${k}:${headers[k]}`), "", signed, payload].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  let key = enc.encode(`AWS4${secretAccessKey}`);
  for (const part of [day, region, "s3", "aws4_request"]) key = await hmac(key, part, subtle);
  const signature = hex(await hmac(key, ["AWS4-HMAC-SHA256", date, scope, await sha256(enc.encode(canonical), subtle)].join("\n"), subtle));
  return { ...extra, "x-amz-content-sha256": payload, "x-amz-date": date, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
}

/** A source over an S3-compatible store. Without accessKeyId requests are unsigned, and there is no put. */
export function s3Source(name, { endpoint, bucket, prefix = "", region = "us-east-1", accessKeyId = null, secretAccessKey = null, fetch: f = globalThis.fetch.bind(globalThis), subtle = globalThis.crypto.subtle } = {}) {
  if (!endpoint || !bucket) refuse("providers.s3", "an S3 source needs an endpoint and a bucket");
  const urlOf = (cid) => { labelOfCid(cid); return `${String(endpoint).replace(/\/+$/, "")}/${segment(bucket)}/${prefix.split("/").map(segment).join("/")}${cid}`; };
  const sign = async (method, url, body) => (accessKeyId ? signS3({ method, url, body, accessKeyId, secretAccessKey, region, subtle }) : {});
  const source = {
    name, kind: "s3",
    async get(cid, signal) {
      const url = urlOf(String(cid)), r = await f(url, { headers: await sign("GET", url), signal });
      if (r.status === 200) return new Uint8Array(await r.arrayBuffer());
      if (r.status === 404) return null;
      refuse("providers.s3", `${name}: GET answered ${r.status}`, { status: r.status });
    },
  };
  if (accessKeyId) source.put = async (cid, bytes, signal) => {
    const url = urlOf(String(cid)), r = await f(url, { method: "PUT", headers: { ...(await sign("PUT", url, bytes)), "content-type": "application/vnd.ipld.dag-cbor" }, body: bytes, signal });
    if (!r.ok) refuse("providers.s3", `${name}: PUT answered ${r.status}`, { status: r.status });
  };
  if (accessKeyId) source.remove = async (cid, signal) => {
    const url = urlOf(String(cid)), r = await f(url, { method: "DELETE", headers: await sign("DELETE", url), signal });
    if (!r.ok && r.status !== 404) refuse("providers.s3", `${name}: DELETE answered ${r.status}`, { status: r.status });
  };
  return source;
}

/** A source over a kappa-registry namespace; `token` is sent as a bearer token when given. */
export function registrySource(name, { base, namespace, token = null, fetch: f = globalThis.fetch.bind(globalThis) } = {}) {
  if (!base || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(namespace ?? "")) refuse("providers.registry", "a registry source needs a base and a namespace");
  const urlOf = (cid) => new URL(`/v2/${namespace}/blobs/${labelOfCid(String(cid)).label}`, base).href;
  const auth = token ? { authorization: `Bearer ${token}` } : {};
  return {
    name, kind: "kappa-registry",
    async get(cid, signal) {
      const r = await f(urlOf(cid), { headers: auth, signal });
      if (r.status === 200) return new Uint8Array(await r.arrayBuffer());
      if (r.status === 404) return null;
      refuse("providers.registry", `${name}: GET answered ${r.status}`, { status: r.status });
    },
    async put(cid, bytes, signal) {
      const r = await f(urlOf(cid), { method: "PUT", headers: { ...auth, "content-type": "application/octet-stream" }, body: bytes, signal });
      if (!r.ok) refuse("providers.registry", `${name}: PUT answered ${r.status}`, { status: r.status });
    },
  };
}

/**
 * A name source over the BitTorrent Mainline DHT: a bucket's newest version from a signed pointer nobody hosts.
 * `find(key)` gives the BEP 44 record under a publisher key ({ key, seq, value, sig }) or null; a host supplies it, since
 * a page cannot reach the DHT. `buckets` maps a bucket id to { key, channel }: the publisher key and the channel's first
 * promotion, both pinned by the app or the person, never taken from a record. `channels` is openChannels(...) trusting
 * those channels. The record is only a hint: its signature is checked (kappa-pointer.mjs), then the promotion it names
 * must descend from the device's checkpoint with every step signed by enough keys (kappa-channel.mjs). A record that
 * fails any check changes nothing, and the checkpoint's version is still given.
 */
export function pointerSource(name, { find, buckets, channels, subtle = globalThis.crypto.subtle }) {
  return {
    name, kind: "mainline-dht",
    async resolve(bucket, get) {
      const pin = buckets[bucket];
      if (!pin) return null;
      let failed = null;
      try {
        const record = await find(pin.key);
        if (record) {
          if (record.key !== pin.key) throw Object.assign(new Error("a record under another key"), { code: "pointer.key" });
          const p = await checkPointer(record, subtle);
          if (!p.promotion) throw Object.assign(new Error("not a channel pointer"), { code: "pointer.value" });
          await channels.advance(p.promotion, get);
        }
      } catch (e) { failed = e; }
      const now = await channels.current(pin.channel);
      if (now) return now.head;
      if (failed) throw failed;
      return null;
    },
  };
}

/**
 * Stores that speak the S3 API, by the host each documents. {region} and {account} are filled from what the person
 * gives and may hold only lower-case letters, digits and '-', so nothing they type can change the host. "custom" takes
 * a whole endpoint (a self-run SeaweedFS, Garage, Ceph or MinIO, or a provider not listed), https unless it is this
 * machine. The hosts are as documented by each provider; none has been contacted by this code's tests.
 */
export const PROVIDERS = Object.freeze({
  "aws-s3": { label: "Amazon S3", endpoint: "https://s3.{region}.amazonaws.com", region: "us-east-1" },
  "backblaze-b2": { label: "Backblaze B2", endpoint: "https://s3.{region}.backblazeb2.com", region: "us-west-004" },
  "cloudflare-r2": { label: "Cloudflare R2", endpoint: "https://{account}.r2.cloudflarestorage.com", region: "auto" },
  "digitalocean": { label: "DigitalOcean Spaces", endpoint: "https://{region}.digitaloceanspaces.com", region: "nyc3" },
  "filebase": { label: "Filebase", endpoint: "https://s3.filebase.com", region: "us-east-1" },
  "google-cloud": { label: "Google Cloud Storage", endpoint: "https://storage.googleapis.com", region: "auto" },
  "hetzner": { label: "Hetzner", endpoint: "https://{region}.your-objectstorage.com", region: "fsn1" },
  "linode": { label: "Akamai (Linode)", endpoint: "https://{region}.linodeobjects.com", region: "us-east-1" },
  "scaleway": { label: "Scaleway", endpoint: "https://s3.{region}.scw.cloud", region: "fr-par" },
  "vultr": { label: "Vultr", endpoint: "https://{region}.vultrobjects.com", region: "ewr1" },
  "wasabi": { label: "Wasabi", endpoint: "https://s3.{region}.wasabisys.com", region: "us-east-1" },
  "custom": { label: "Another S3-compatible store", endpoint: null, region: "us-east-1" },
});
const WORD = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** An S3 source for provider `id`: { bucket, accessKeyId, secretAccessKey, region?, account?, endpoint? (custom), prefix?, name? }. */
export function providerSource(id, { name = id, region, account, endpoint, ...rest } = {}) {
  const row = Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : refuse("providers.unknown", `no provider ${id}`);
  const reg = region ?? row.region;
  if (!WORD.test(reg)) refuse("providers.region", "a region is lower-case letters, digits and '-'");
  let host;
  if (row.endpoint) {
    if (endpoint) refuse("providers.endpoint", `${id} has its own host; only "custom" takes an endpoint`);
    if (row.endpoint.includes("{account}") && !WORD.test(account ?? "")) refuse("providers.account", `${id} needs the account id`);
    host = row.endpoint.replace("{region}", reg).replace("{account}", account);
  } else {
    let u; try { u = new URL(endpoint); } catch { refuse("providers.endpoint", "a custom store needs its endpoint URL"); }
    if (u.username || u.password || u.search || u.hash) refuse("providers.endpoint", "an endpoint is a scheme, a host and a path only");
    if (!(u.protocol === "https:" || (u.protocol === "http:" && LOCAL.test(u.hostname)))) refuse("providers.endpoint", "an endpoint is https, or http on this machine only");
    host = u.href;
  }
  return { ...s3Source(name, { ...rest, endpoint: host, region: reg }), provider: id };
}

/**
 * Put `blocks` (Map of CID -> bytes) on each of `targets` (sources with put) and read each back. A block whose bytes
 * are not its CID is refused before anything is sent. Gives one row per target: { name, kind, placed, failed: [{ cid,
 * why }] }; a target holds the object only when failed is empty. One target failing does not stop another.
 */
export async function place(blocks, targets, { parallel = 8, verify = true } = {}) {
  const want = new Map();
  for (const [cid, bytes] of blocks) {
    const digest = labelOfCid(String(cid)).label.slice("blake3:".length);
    if (toHex(blake3(bytes)) !== digest) refuse("providers.block", `block ${cid}: its bytes are not this κ`);
    want.set(String(cid), digest);
  }
  const todo = [...blocks];
  return Promise.all(targets.map(async (t) => {
    const row = { name: t.name, kind: t.kind ?? "other", placed: 0, failed: [] };
    if (typeof t.put !== "function") { row.failed = todo.map(([cid]) => ({ cid, why: "this source takes no writes" })); return row; }
    let at = 0;
    const worker = async () => {
      while (at < todo.length) {
        const [cid, bytes] = todo[at++];
        try {
          await t.put(cid, bytes);
          if (verify) { const back = await t.get(cid); if (!back || toHex(blake3(back)) !== want.get(String(cid))) throw new Error("read back as other bytes, or not at all"); }
          row.placed += 1;
        } catch (e) { row.failed.push({ cid, why: String(e?.message ?? e) }); }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, todo.length)) }, worker));
    return row;
  }));
}

const varint = (n) => { const o = []; while (n >= 0x80) { o.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } o.push(n); return Uint8Array.from(o); };
const join = (parts) => { const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of parts) { out.set(x, at); at += x.length; } return out; };

/** A CARv1 of `blocks` (Map of CID -> bytes) with `root` as its one root. Every block is checked against its CID first. */
export function carOf(root, blocks) {
  if (!blocks.has(root)) refuse("providers.car", "the root is one of the blocks");
  const head = encode({ roots: [new Link(root)], version: 1 }), parts = [varint(head.length), head];
  for (const [cid, bytes] of blocks) {
    if (toHex(blake3(bytes)) !== labelOfCid(String(cid)).label.slice("blake3:".length)) refuse("providers.block", `block ${cid}: its bytes are not this κ`);
    const c = bytesOfCid(String(cid)); parts.push(varint(c.length + bytes.length), c, bytes);
  }
  return join(parts);
}

/**
 * An IPFS pinning store reached through its S3 face. `pin(root, blocks, key)` uploads one CAR marked for import and
 * holds the store to its word: the CID it reports must be `root`, or the upload is removed and refused. Blocks are
 * read through `gateway` (a trustless IPFS gateway) by their own CIDs. Reading needs no key.
 */
export function pinSource(name, { endpoint, bucket, gateway, region = "us-east-1", accessKeyId = null, secretAccessKey = null, fetch: f = globalThis.fetch.bind(globalThis), subtle = globalThis.crypto.subtle } = {}) {
  if (!gateway) refuse("providers.pin", "a pinning source needs its gateway");
  const source = {
    name, kind: "ipfs-gateway",
    async get(cid, signal) {
      labelOfCid(String(cid));
      const r = await f(`${String(gateway).replace(/\/+$/, "")}/ipfs/${cid}?format=raw`, { headers: { accept: "application/vnd.ipld.raw" }, signal });
      return r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null;
    },
  };
  if (accessKeyId) source.pin = async (root, blocks, key = `${root}.car`) => {
    if (!endpoint || !bucket) refuse("providers.pin", "pinning needs the store's endpoint and bucket");
    const body = carOf(root, blocks), url = `${String(endpoint).replace(/\/+$/, "")}/${segment(bucket)}/${key.split("/").map(segment).join("/")}`;
    const call = async (method, bytes, extra = {}) => f(url, { method, headers: await signS3({ method, url, body: bytes, accessKeyId, secretAccessKey, region, subtle, extra }), ...(bytes ? { body: bytes } : {}) });
    const r = await call("PUT", body, { "x-amz-meta-import": "car" });
    if (!r.ok) refuse("providers.pin", `${name}: PUT answered ${r.status}`, { status: r.status });
    const reported = r.headers.get("x-amz-meta-cid") ?? (await call("HEAD")).headers.get("x-amz-meta-cid");
    if (reported !== root) { await call("DELETE").catch(() => {}); refuse("providers.pin", `${name} pinned ${reported ?? "nothing it would name"}, not ${root}; the upload was removed`, { reported }); }
    return { root, blocks: blocks.size, bytes: body.length, key };
  };
  if (accessKeyId) source.unpin = async (key) => {
    const url = `${String(endpoint).replace(/\/+$/, "")}/${segment(bucket)}/${key.split("/").map(segment).join("/")}`;
    const r = await f(url, { method: "DELETE", headers: await signS3({ method: "DELETE", url, accessKeyId, secretAccessKey, region, subtle }) });
    if (!r.ok && r.status !== 404) refuse("providers.pin", `${name}: DELETE answered ${r.status}`, { status: r.status });
  };
  return source;
}

/**
 * A network that names data its own way. `table` is { get(cid) -> id | null, set(cid, id) }: which of the network's
 * ids holds which block. `read(id, signal)` gives the bytes under an id, or null; `write(bytes, signal)` stores bytes
 * and gives the id the network chose. The network's id is never taken as proof: openSources checks what comes back
 * against the CID, and a table that points at other bytes only gets its source struck.
 */
export function mappedSource(name, { table, read, write = null, kind = "mapped" } = {}) {
  if (!table || typeof read !== "function") refuse("providers.mapped", "a mapped source needs its table and a way to read an id");
  const source = {
    name, kind,
    async get(cid, signal) { labelOfCid(String(cid)); const id = await table.get(String(cid)); return id == null ? null : (await read(id, signal)) ?? null; },
  };
  if (typeof write === "function") source.put = async (cid, bytes, signal) => {
    if (toHex(blake3(bytes)) !== labelOfCid(String(cid)).label.slice("blake3:".length)) refuse("providers.block", `block ${cid}: its bytes are not this κ`);
    const id = await write(bytes, signal);
    if (id == null) refuse("providers.mapped", `${name} gave no id for block ${cid}`);
    await table.set(String(cid), id);
  };
  return source;
}

/**
 * The table rows for one file: for each block of its chain, { cid, offset, length, next } where the block's payload is
 * bytes [offset, offset + length) of the file and `next` the CID after it (null at the end). The chain's first block
 * holds the short remainder; every later one is full.
 */
export function rangesOf(bytes) {
  const rows = []; let next = null, end = bytes.length;
  if (end === 0) return [{ cid: cidOfBlock(encode({ data: new Uint8Array() })), offset: 0, length: 0, next: null }];
  while (end > 0) {
    const start = Math.max(0, end - PAYLOAD);
    const cid = cidOfBlock(encode({ data: bytes.slice(start, end), ...(next ? { next: new Link(next) } : {}) }));
    rows.unshift({ cid, offset: start, length: end - start, next }); next = cid; end = start;
  }
  return rows;
}

/**
 * A host that holds the plain file, not blocks. `table.get(cid)` gives { id, offset, length, next } or null;
 * `range(id, offset, length, signal)` gives those bytes of the file `id`, or null. The block is rebuilt here as
 * { data, next } and openSources checks it against the CID, so neither the host nor the table is taken on trust.
 */
export function rangedSource(name, { table, range, kind = "mapped" } = {}) {
  if (!table || typeof range !== "function") refuse("providers.ranged", "a ranged source needs its table and a way to read a range");
  return {
    name, kind,
    async get(cid, signal) {
      labelOfCid(String(cid));
      const row = await table.get(String(cid)); if (!row) return null;
      if (!Number.isSafeInteger(row.offset) || !Number.isSafeInteger(row.length) || row.offset < 0 || row.length < 0 || row.length > PAYLOAD) return null;
      const data = row.length === 0 ? new Uint8Array() : await range(row.id, row.offset, row.length, signal);
      if (!data || data.length !== row.length) return null;
      return encode({ data, ...(row.next ? { next: new Link(row.next) } : {}) });
    },
  };
}

/** `range` for rangedSource over HTTPS: a GET with a Range header; only a 206 of the asked length (or a 200 of the whole file when that is what was asked) counts. */
export const httpRange = ({ url, fetch: f = globalThis.fetch.bind(globalThis) }) => async (id, offset, length, signal) => {
  const r = await f(url(id), { headers: { range: `bytes=${offset}-${offset + length - 1}` }, signal });
  if (r.status !== 206 && !(r.status === 200 && offset === 0)) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  return r.status === 200 ? (b.length === length ? b : null) : b;
};
/**
 * Proves one store for this person, now: a fresh random block is put, read back and checked, a block that was never
 * put must be absent, and the test block is removed when the store can remove. Gives
 * { name, kind, wrote, readBack, missingIsAbsent, removed, proved, why }. A store is shown as working only after this
 * passes for the person's own keys; the provider table alone proves nothing.
 */
export async function prove(source, { random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)) } = {}) {
  const out = { name: source.name, kind: source.kind ?? "other", wrote: false, readBack: false, missingIsAbsent: false, removed: null, proved: false, why: null };
  const a = encodeBlock({ data: random(2048) }), b = encodeBlock({ data: random(2048) }), ca = cidOfProof(a), cb = cidOfProof(b);
  try {
    if (typeof source.put !== "function") { out.why = "this store takes no writes with what was given"; return out; }
    await source.put(ca, a); out.wrote = true;
    const back = await source.get(ca);
    out.readBack = Boolean(back) && back.length === a.length && toHex(blake3(back)) === toHex(blake3(a));
    if (!out.readBack) { out.why = "what was put did not come back as the same bytes"; }
    out.missingIsAbsent = (await source.get(cb)) == null;
    if (out.readBack && !out.missingIsAbsent) out.why = "the store answered for a block it was never given";
  } catch (e) { out.why = String(e.message ?? e).slice(0, 200); }
  if (out.wrote && typeof source.remove === "function") { try { await source.remove(ca); out.removed = true; } catch { out.removed = false; } }
  out.proved = out.wrote && out.readBack && out.missingIsAbsent;
  return out;
}
