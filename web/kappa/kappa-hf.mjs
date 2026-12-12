// Read routes compatible with the Hugging Face Hub bucket API, served from κ buckets, for the unchanged huggingface_hub
// client pointed here by HF_ENDPOINT. This gateway is not Hugging Face and answers with no name of theirs.
// Read side, as huggingface_hub 1.17 calls it:
//   GET  /api/buckets/<ns>/<name>                     bucket info {id, private, createdAt, size, totalFiles}
//   GET  /api/buckets/<ns>                            the namespace's buckets (from `bucketsOf`, if given)
//   GET  /api/buckets/<ns>/<name>/tree[/<prefix>]     files and folders, ?recursive=true|false, paged by Link: rel="next"
//   POST /api/buckets/<ns>/<name>/paths-info          {paths: [...]} -> the files among them
//   GET | HEAD /buckets/<ns>/<name>/resolve/<path>    the file's bytes, with Range (HfFileSystem reads this way)
// Each file carries its κ list CID and SHA-256 beside the fields the client reads. `xetHash` is empty: these files are
// not in Xet storage, so the client's Xet transfers (download_bucket_files, `hf buckets cp/sync`) are not served here.
// Writes (make, delete, settings, batch, lfs-files/duplicate) answer 405 MethodNotAllowed; the reads not served here
// (events, resource-group, xet-read-token, xet-write-token) answer 501 NotImplemented.
// Bucket versions carry no time, so createdAt is the epoch.
const WRITES = ["batch", "settings", "lfs-files/duplicate"], UNSERVED = ["events", "resource-group", "xet-read-token", "xet-write-token"];
const EPOCH = "1970-01-01T00:00:00.000Z", PAGE = 1000;

function answer(r, status, body, headers = {}) { r.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body)); }
function missing(r, code, message) { answer(r, 404, { error: message }, { "x-error-code": code }); }
const fileOf = (key, e) => ({ type: "file", path: key, size: e.size, xetHash: "", kappa: e.list, sha256: e.sha256, ...(e.type ? { contentType: e.type } : {}) });

/** Gives hf(q, r, url) -> false when the path is not the Hub's. `bucket(id)` opens a κ bucket by "<ns>/<name>". */
export function openHf({ bucket, object, bucketsOf = null }) {
  async function info(id, b) { return { id, private: false, createdAt: EPOCH, size: b.size, totalFiles: b.count }; }
  async function tree(q, r, url, id, b, prefix) {
    const recursive = url.searchParams.get("recursive") === "true", base = prefix ? `${prefix.replace(/\/$/, "")}/` : "";
    const after = url.searchParams.get("cursor") ? Buffer.from(url.searchParams.get("cursor"), "base64url").toString() : "";
    if (prefix && !after) { const exact = await b.lookup(prefix); if (exact) return answer(r, 200, [fileOf(prefix, exact)]); }
    const l = await b.list({ prefix: base, delimiter: recursive ? "" : "/", after, max: PAGE });
    if (base && !after && l.contents.length === 0 && l.prefixes.length === 0) return missing(r, "EntryNotFound", `no path ${prefix} in bucket ${id}`);
    const items = [...l.prefixes.map((p) => ({ type: "directory", path: p.replace(/\/$/, "") })), ...l.contents.map((c) => fileOf(c.key, c))];
    const headers = {};
    if (l.truncated && l.next) { const next = new URL(url.pathname + url.search, `http://${q.headers.host ?? "127.0.0.1"}`); next.searchParams.set("cursor", Buffer.from(l.next).toString("base64url")); headers.link = `<${next.href}>; rel="next"`; }
    return answer(r, 200, items, headers);
  }
  async function body(q) { const parts = []; let n = 0; for await (const c of q) { n += c.length; if (n > 4 << 20) throw Object.assign(new Error("request too large"), { status: 413 }); parts.push(c); } return JSON.parse(Buffer.concat(parts).toString() || "{}"); }
  return async function hf(q, r, url) {
    const api = /^\/api\/buckets\/([^/]+)(?:\/([^/]+)(?:\/(tree|paths-info|batch|events|settings|resource-group|lfs-files\/duplicate|xet-read-token|xet-write-token)(?:\/(.*))?)?)?$/.exec(url.pathname);
    const raw = !api && /^\/buckets\/([^/]+)\/([^/]+)\/resolve\/(.+)$/.exec(url.pathname);
    if (!api && !raw) return false;
    const ns = decodeURIComponent((api ?? raw)[1]), name = (api ?? raw)[2] && decodeURIComponent((api ?? raw)[2]), id = `${ns}/${name}`;
    if (api && !name) {
      if (q.method !== "GET") return answer(r, 405, { error: "method not allowed" });
      const ids = bucketsOf ? await bucketsOf(ns) : [], out = [];
      for (const each of ids) { const b = await bucket(each); if (b) out.push(await info(each, b)); }
      return answer(r, 200, out);
    }
    // Every call that makes, changes or deletes is refused by name; paths-info is the one POST that reads.
    const reads = q.method === "GET" || q.method === "HEAD" || (q.method === "POST" && api?.[3] === "paths-info");
    if (!reads || WRITES.includes(api?.[3])) return answer(r, 405, { error: "this gateway does not make, change or delete buckets; a bucket changes by a new signed κ version" }, { "x-error-code": "MethodNotAllowed" });
    if (UNSERVED.includes(api?.[3])) return answer(r, 501, { error: `${api[3]} is not served here` }, { "x-error-code": "NotImplemented" });
    const b = await bucket(id);
    if (!b) return missing(r, "RepoNotFound", `no bucket ${id}`);
    if (raw) {
      if (!["GET", "HEAD"].includes(q.method)) return answer(r, 405, { error: "method not allowed" });
      const path = decodeURIComponent(raw[3]), e = await b.lookup(path);
      if (!e) return missing(r, "EntryNotFound", `no path ${path} in bucket ${id}`);
      return object(q, r, e, { "x-kappa-version": b.version });
    }
    if (!api[3]) return q.method === "GET" ? answer(r, 200, await info(id, b)) : answer(r, 405, { error: "method not allowed" });
    if (api[3] === "tree") return q.method === "GET" ? tree(q, r, url, id, b, api[4] ? decodeURIComponent(api[4]) : "") : answer(r, 405, { error: "method not allowed" });
    if (q.method !== "POST") return answer(r, 405, { error: "method not allowed" });
    const { paths = [] } = await body(q), out = [];
    if (!Array.isArray(paths) || paths.length > 1000) return answer(r, 400, { error: "paths must be a list of at most 1000" });
    for (const p of paths) { const e = typeof p === "string" ? await b.lookup(p) : null; if (e) out.push(fileOf(p, e)); }
    return answer(r, 200, out);
  };
}
