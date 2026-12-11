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
import { openReader, blocksProvider, rangeProvider, carHeader, carSection, kernelWords, tableWords } from "../web/containers.mjs";

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-repo-commit, x-linked-etag, x-linked-size, etag, x-error-code, x-error-message, accept-ranges, content-range, x-hub-kappa, x-hub-revision" };

// `words` decides every read and Range answer: kernelWords of the hub kernel the command line loads (HK-88).
export async function serveContainers({ pins, providers: spec, cacheDir, port = 0, host = "127.0.0.1", log = () => {}, words = tableWords }) {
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
      const providers = spec.map((s) => {
        const at = s.slice(s.indexOf(":") + 1);
        if (s.startsWith("blocks:")) return blocksProvider(`blocks ${at}`, at);
        if (s.startsWith("range:")) return rangeProvider(`range ${at}`, (f) => `${at}/${pin.repo}/resolve/${pin.commit}/${f.path.split("/").map(encodeURIComponent).join("/")}`);
        throw new Error(`a provider is blocks:<url> or range:<url>, not ${s}`);
      });
      const reader = openReader({ providers, cache, log, words });
      const p = reader.revision(pin.revision, { repo: pin.repo, commit: pin.commit }).then((rev) => {
        return { reader, rev, pin, byPath: new Map(rev.files.map((f) => [f.path, f])) };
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
        const answer = words.range({ header, start: header !== "bytes" || a < f.size ? "inside" : "past", order: header !== "bytes" || a < b ? "forward" : "reversed" });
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
  return { server, port: server.address().port, stats: async () => Object.fromEntries(await Promise.all([...opened.values()].map(async (p) => { const o = await p; return [o.pin.repo, Object.fromEntries(o.reader.stats)]; }))) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [pinsFile, port = "8790", cacheDir = ".containers-cache"] = process.argv.slice(2);
  if (!pinsFile) { console.error("usage: node runner/containers.mjs <pins.json> [port] [cache dir]"); process.exit(64); }
  const providers = (process.env.CONTAINERS_PROVIDERS ?? "range:https://holohub.io").split(",").map((s) => s.trim()).filter(Boolean);
  // Every decision is the hub kernel's: its holo is loaded and each containers word asked of it (HK-88).
  const holo = process.env.CONTAINERS_HOLO ?? "https://holohub.io/app/app.holo";
  const { load } = await import("../try/vendor/prism-code/src/browser.mjs");
  const words = await kernelWords((await load(holo)).dispatch);
  const { port: at } = await serveContainers({ pins: JSON.parse(await readFile(pinsFile, "utf8")), providers, cacheDir, port: Number(port), log: (m) => console.error(m), words });
  console.error(`containers runner on http://127.0.0.1:${at}, providers: ${providers.join(", ")}`);
}
