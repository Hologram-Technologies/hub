// The containers runner (HK-76): the Hugging Face read surface, answered from revision descriptors and blocks that
// untrusted providers send and web/containers.mjs checks. An unchanged huggingface_hub, transformers or `hf` with
// HF_ENDPOINT=http://127.0.0.1:8790 downloads through it, and huggingface.co is not asked.
//
//   CONTAINERS_PROVIDERS="blocks:http://peer:8801,range:https://holohub.io" \
//   node runner/containers.mjs <pins.json> [port] [cache dir]
//
// pins.json: [{ repo, commit, revision }], as tools/containers-sweep.mjs writes it. A pin names the descriptor this
// runner trusts for a repository; the signed index will carry it. A "range:" provider is a host with Hugging Face's
// file routes (holohub.io, or huggingface.co itself); its bytes are cut into blocks and checked like a peer's.
// The runner also holds what it fetched: GET /ipfs/{cid}?format=raw and POST /_car serve its cache to other readers.
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openReader, carHeader, carSection, rangeDecision } from "../web/containers.mjs";
import { createHash } from "node:crypto";
import { modelOf, tagDecision, tagFacts } from "../web/registry.mjs";
import { admit, findHolders, providersOf } from "../web/routes.mjs";

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-repo-commit, x-linked-etag, x-linked-size, etag, x-error-code, x-error-message, accept-ranges, content-range, x-hub-kappa, x-hub-revision" };

// A registry client (Ollama) asks for a tag's manifest and then for each blob by SHA-256 (HK-110). The manifest and the
// small blobs beside the model (its template, parameters, configuration) are not files of the repository, so they are
// asked of a registry store, and nothing of them is trusted: the manifest is passed on only when the kernel's hubTag
// bears it out against the pinned descriptor, and a small blob only when its bytes are the SHA-256 asked for. The
// model itself never comes from the store: its blob is a redirect to this runner's own file route, so its bytes are
// the descriptor's blocks, checked. Ollama follows a blob only to another host name, so the redirect names this
// same runner by the other of its two loopback names.
const SMALL_BLOB = 1 << 20;
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const otherName = (hostHeader, port) => `http://${/^localhost(:|$)/i.test(hostHeader ?? "") ? "127.0.0.1" : "localhost"}:${port}`;

// The reader's sources are one list of routes (HK-112, web/routes.mjs): `providers` are the listed ones, as
// device:<url>, blocks:<url>, gateway:<url> or range:<url>, and `router`, when given, is asked who else provides each
// revision's CID. The kernel's hubRoute decides which are used; a refused one is logged and never asked.
const KIND = /^(device|blocks|gateway|range):(.+)$/;
export async function serveContainers({ pins, providers: spec, router = null, cacheDir, port = 0, host = "127.0.0.1", registry = "https://huggingface.co", fetchImpl = fetch, log = () => {} }) {
  const listed = spec.map((s) => { const m = KIND.exec(s); if (!m) throw new Error(`a provider is device:, blocks:, gateway: or range:<url>, not ${s}`); return { kind: m[1], url: m[2] }; });
  await mkdir(cacheDir, { recursive: true });
  const cache = {
    get: async (cid) => { try { return new Uint8Array(await readFile(join(cacheDir, cid))); } catch { return null; } },
    put: async (cid, b) => writeFile(join(cacheDir, cid), b),
  };
  const byRepo = new Map(pins.map((p) => [p.repo.toLowerCase(), p]));
  const opened = new Map();
  function open(repo) {
    const pin = byRepo.get(repo.toLowerCase()); if (!pin) return null;
    if (!opened.has(pin.revision)) {
      const p = (router ? findHolders({ router, cid: pin.revision, fetchImpl }) : Promise.resolve({ holders: [] })).then(({ holders }) => {
        const { used, refused } = admit({ routes: listed, found: holders });
        for (const r of refused) log(`route refused (${r.source}): ${r.url}`);
        const reader = openReader({ providers: providersOf(used, pin), cache, log });
        return reader.revision(pin.revision, { repo: pin.repo, commit: pin.commit }).then((rev) => ({ reader, rev, routes: used }));
      }).then(({ reader, rev, routes }) => {
        return { reader, rev, pin, routes, byPath: new Map(rev.files.map((f) => [f.path, f])) };
      });
      p.catch(() => opened.delete(pin.revision));
      opened.set(pin.revision, p);
    }
    return opened.get(pin.revision);
  }
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...CORS, "content-type": "application/json", ...headers }); res.end(body === null ? undefined : JSON.stringify(body)); };
  const etagOf = (f) => f.sha256 ?? f.gitOid;
  const atRevision = (o, rev) => rev === "main" || rev === o.pin.commit || (/^[0-9a-f]{7,39}$/.test(rev) && o.pin.commit.startsWith(rev));
  const lfs = (f) => (f.sha256 ? { lfs: { sha256: f.sha256, size: f.size, pointerSize: 134 } } : {});

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://runner"), path = decodeURIComponent(url.pathname);
      if (req.method === "OPTIONS") { res.writeHead(204, { ...CORS, "access-control-allow-headers": "*", "access-control-allow-methods": "GET, HEAD, POST" }); return res.end(); }
      let m = path.match(/^\/ipfs\/([a-z2-7]+)$/);
      if (m) { const b = await cache.get(m[1]); if (!b) return send(res, 404, null); res.writeHead(200, { ...CORS, "content-type": "application/vnd.ipld.raw" }); return res.end(b); }
      if (path === "/_car" && req.method === "POST") {
        let body = ""; for await (const c of req) body += c;
        const cids = JSON.parse(body).slice(0, 512);
        res.writeHead(200, { ...CORS, "content-type": "application/vnd.ipld.car; version=1" }); res.write(carHeader(cids.slice(0, 1)));
        for (const cid of cids) { const b = await cache.get(cid); if (b) for (const part of carSection(cid, b)) res.write(part); }
        return res.end();
      }
      m = path.match(/^\/_hologram\/revision\/([\w.-]+\/[\w.-]+)\/([^/]+)$/);
      if (m) { const o = await open(m[1]); if (!o || !atRevision(o, m[2])) return send(res, 404, { error: "no descriptor pinned" }); return send(res, 200, { repo: o.pin.repo, commit: o.pin.commit, revision: o.pin.revision }); }

      m = path.match(/^\/api\/models\/([\w.-]+\/[\w.-]+)(?:\/(revision|tree)\/([^/]+)(?:\/(.*))?)?$/);
      if (m) {
        const [, repo, op, rev = "main", sub = ""] = m; const o = await open(repo);
        if (!o) return send(res, 401, { error: "Repository not found" }, { "x-error-code": "RepoNotFound" });
        if (!atRevision(o, rev)) return send(res, 404, { error: "Invalid rev id" }, { "x-error-code": "RevisionNotFound" });
        if (op === "tree") {
          const prefix = sub ? sub.replace(/\/?$/, "/") : "", recursive = ["true", "1"].includes(url.searchParams.get("recursive"));
          const out = [], dirs = new Set();
          for (const f of o.rev.files) {
            if (!f.path.startsWith(prefix)) continue; const rest = f.path.slice(prefix.length);
            if (!recursive && rest.includes("/")) { const d = prefix + rest.split("/")[0]; if (!dirs.has(d)) { dirs.add(d); out.push({ type: "directory", oid: "0".repeat(40), size: 0, path: d }); } continue; }
            out.push({ type: "file", oid: f.gitOid, size: f.size, path: f.path, ...(f.sha256 ? { lfs: { oid: f.sha256, size: f.size, pointerSize: 134 } } : {}) });
          }
          return send(res, 200, out);
        }
        return send(res, 200, { _id: o.pin.repo, id: o.pin.repo, modelId: o.pin.repo, author: o.pin.repo.split("/")[0], sha: o.pin.commit, private: false, gated: false, disabled: false, tags: [], siblings: o.rev.files.map((f) => ({ rfilename: f.path, size: f.size, blobId: f.gitOid, ...lfs(f) })) });
      }

      m = path.match(/^\/v2\/([\w.-]+\/[\w.-]+)\/(manifests|blobs)\/([^/]+)$/);
      if (m) {
        const [, repo, kind, name] = m; const o = await open(repo);
        const unknown = (code) => send(res, 404, { errors: [{ code, message: "not served by this device" }] });
        if (!o) return unknown("NAME_UNKNOWN");
        if (kind === "manifests") {
          if (req.method !== "GET") return send(res, 405, { errors: [{ code: "UNSUPPORTED" }] });
          let bytes = null, manifest = null;
          try {
            const r = await fetchImpl(`${registry}/v2/${o.pin.repo}/manifests/${encodeURIComponent(name)}`, { headers: { "user-agent": "ollama/0 (holohub device)" } });
            if (r.status === 200) { bytes = new Uint8Array(await r.arrayBuffer()); manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
          } catch { manifest = null; }
          if (tagDecision(tagFacts(manifest, { files: o.rev.files })) !== "publish") return unknown("MANIFEST_UNKNOWN");
          o.blobs ??= new Map();
          for (const b of [manifest.config, ...manifest.layers]) o.blobs.set(b.digest, { size: b.size, model: b === modelOf(manifest) });
          res.writeHead(200, { ...CORS, "content-type": manifest.mediaType ?? "application/vnd.docker.distribution.manifest.v2+json", "content-length": String(bytes.length), "docker-content-digest": `sha256:${sha256Hex(bytes)}` });
          return res.end(bytes);
        }
        if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { errors: [{ code: "UNSUPPORTED" }] });
        const file = o.rev.files.find((f) => f.sha256 && `sha256:${f.sha256}` === name && f.path.endsWith(".gguf"));
        if (file) {
          res.writeHead(307, { ...CORS, location: `${otherName(req.headers.host, server.address().port)}/${o.pin.repo}/resolve/${o.pin.commit}/${file.path.split("/").map(encodeURIComponent).join("/")}`, "docker-content-digest": name });
          return res.end();
        }
        const named = o.blobs?.get(name);
        if (!named || named.model || named.size > SMALL_BLOB) return unknown("BLOB_UNKNOWN");
        let bytes = null;
        try {
          const r = await fetchImpl(`${registry}/v2/${o.pin.repo}/blobs/${name}`, { headers: { "user-agent": "ollama/0 (holohub device)" }, redirect: "follow" });
          if (r.status === 200) bytes = new Uint8Array(await r.arrayBuffer());
        } catch { bytes = null; }
        if (!bytes || bytes.length !== named.size || `sha256:${sha256Hex(bytes)}` !== name) { log(`refused blob ${name} of ${repo}: the store's bytes are not its SHA-256`); return unknown("BLOB_UNKNOWN"); }
        const a = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ""), from = a ? Math.min(Number(a[1]), bytes.length) : 0, to = a && a[2] !== "" ? Math.min(Number(a[2]) + 1, bytes.length) : bytes.length;
        res.writeHead(a ? 206 : 200, { ...CORS, "content-type": "application/octet-stream", "content-length": String(to - from), "accept-ranges": "bytes", "docker-content-digest": name, ...(a ? { "content-range": `bytes ${from}-${to - 1}/${bytes.length}` } : {}) });
        return res.end(req.method === "HEAD" ? undefined : bytes.subarray(from, to));
      }

      m = path.match(/^\/([\w.-]+\/[\w.-]+)\/(?:resolve|raw)\/([^/]+)\/(.+)$/);
      if (m) {
        const [, repo, rev, name] = m; const o = await open(repo);
        if (!o) return send(res, 401, null, { "x-error-code": "RepoNotFound" });
        if (!atRevision(o, rev)) return send(res, 404, null, { "x-error-code": "RevisionNotFound" });
        const f = o.byPath.get(name); if (!f) return send(res, 404, null, { "x-error-code": "EntryNotFound", "x-repo-commit": o.pin.commit });
        const head = { "x-repo-commit": o.pin.commit, etag: `"${etagOf(f)}"`, "x-linked-etag": `"${etagOf(f)}"`, "x-linked-size": String(f.size), "accept-ranges": "bytes", "content-type": "application/octet-stream", "x-hub-kappa": f.kappa.cid, "x-hub-revision": o.pin.revision };
        // The kernel's hubRange decides how the read is answered (HK-82).
        let a = 0, b = f.size, status = 200;
        const asked = req.headers.range, m2 = asked?.match(/^bytes=(\d*)-(\d*)$/);
        const header = asked === undefined ? "none" : m2 && (m2[1] !== "" || m2[2] !== "") ? "bytes" : "other";
        if (header === "bytes") {
          if (m2[1] === "") a = Math.max(0, f.size - Number(m2[2]));
          else { a = Number(m2[1]); if (m2[2] !== "") b = Math.min(f.size, Number(m2[2]) + 1); }
        }
        const answer = rangeDecision({ header, start: header !== "bytes" || a < f.size ? "inside" : "past", order: header !== "bytes" || a < b ? "forward" : "reversed" });
        if (answer === "unsatisfiable") return send(res, 416, null, { ...head, "content-range": `bytes */${f.size}` });
        if (answer === "whole") { a = 0; b = f.size; }
        else { status = 206; head["content-range"] = `bytes ${a}-${b - 1}/${f.size}`; }
        head["content-length"] = String(b - a);
        if (req.method === "HEAD") { res.writeHead(status, { ...CORS, ...head }); return res.end(); }
        res.writeHead(status, { ...CORS, ...head });
        // A failed block or a whole file that is not its κ cuts the connection: a client never holds a complete wrong file.
        try { for await (const piece of o.reader.bytes(f, a, b)) if (!res.write(piece)) await new Promise((ok) => res.once("drain", ok)); res.end(); }
        catch (e) { log(`cut ${repo}/${name}: ${e.message}`); res.destroy(); }
        return;
      }
      send(res, 404, { error: "the containers runner answers model info, tree and file reads" }, { "x-error-code": "EntryNotFound" });
    } catch (e) { log(`error: ${e.message}`); if (!res.headersSent) send(res, 502, { error: e.message }, { "x-error-message": "no provider sent the descriptor" }); else res.destroy(); }
  });
  await new Promise((ok) => server.listen(port, host, ok));
  // "localhost" may be ::1 to a client: the same answers there, when this machine has it, so the model blob's
  // redirect reaches this runner by either loopback name.
  let six = null;
  if (host === "127.0.0.1") {
    six = createServer((req, res) => server.emit("request", req, res));
    await new Promise((ok) => { six.once("error", () => { six = null; ok(); }); six.listen(server.address().port, "::1", ok); });
    // The second listener lives and dies with the first: a caller that closes only `server` leaves nothing open.
    six?.unref(); server.once("close", () => { six?.close(); six?.closeAllConnections?.(); });
  }
  return { server, close: async () => { six?.close(); six?.closeAllConnections?.(); server.close(); server.closeAllConnections?.(); }, port: server.address().port, stats: async () => Object.fromEntries(await Promise.all([...opened.values()].map(async (p) => { const o = await p; return [o.pin.repo, Object.fromEntries(o.reader.stats)]; }))) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [pinsFile, port = "8790", cacheDir = ".containers-cache"] = process.argv.slice(2);
  if (!pinsFile) { console.error("usage: node runner/containers.mjs <pins.json> [port] [cache dir]"); process.exit(64); }
  const providers = (process.env.CONTAINERS_PROVIDERS ?? "range:https://holohub.io").split(",").map((s) => s.trim()).filter(Boolean);
  const { port: at } = await serveContainers({ pins: JSON.parse(await readFile(pinsFile, "utf8")), providers, cacheDir, port: Number(port), registry: process.env.CONTAINERS_REGISTRY ?? "https://huggingface.co", router: process.env.CONTAINERS_ROUTER || null, log: (m) => console.error(m) });
  console.error(`containers runner on http://127.0.0.1:${at}, providers: ${providers.join(", ")}`);
}
