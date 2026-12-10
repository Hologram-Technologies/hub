// One Hugging Face revision as UOR Containers blocks and a hologram.hub.revision/1 descriptor (HK-74).
//
//   node tools/containers-pack.mjs <repo> [revision] <out dir> [--lists-only] [--hub https://holohub.io]
//
// Every file is read through the hub's Hugging Face routes and refused unless it is the LFS SHA-256 or the git blob
// id the revision names: the descriptor then describes Hugging Face's own bytes, which any other host's copy is
// checked against. Each file becomes SI's chain and block list (web/kappa/kappa-tree.mjs, unchanged); the descriptor
// is written as a chain and named by its chain CID.
//
// A file up to IN_MEMORY bytes is read once and held. A larger one, of any size, is read twice and never held: first
// forward, hashed and checked against Hugging Face's hash, giving its κ; then from its end in ranges, as SI's
// toTreeStreaming builds the chain, each 1 MiB piece hashed as it passes. The pieces must fold to that κ, so every
// byte the chain is cut from is a byte the first pass checked. With --lists-only only the descriptor and the block-list nodes
// are written: a file's data blocks can then be cut from any host's plain bytes and checked (web/containers.mjs).
import { createHash } from "node:crypto";
import { hasher, blake3Stream } from "./blake3.mjs";
import { foldTable, PIECE_LEN } from "../web/pieces.mjs";
import { mkdir, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encode, Link, REVISION, toTree, kappaOf, ContainersError } from "../web/containers.mjs";
import { toBlocks } from "../web/kappa/kappa-blocks.mjs";
import { cidOf } from "../web/kappa/kappa-cid.mjs";
import { toTreeStreaming } from "../web/kappa/kappa-tree.mjs";

export const IN_MEMORY = 256 * 1024 ** 2;
const utf8Order = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** The tensor table of a safetensors file: name -> [dtype, shape, start, end] in the file's own bytes. */
export function tensorsOf(bytes, size = bytes.length) {
  if (bytes.length < 8) return null;
  const n = Number(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true));
  if (8 + n > bytes.length) return null;
  let head; try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n))); } catch { return null; }
  const out = {};
  for (const [name, t] of Object.entries(head)) {
    if (name === "__metadata__") continue;
    const [s, e] = t.data_offsets ?? [];
    if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || 8 + n + e > size) return null;
    out[name] = [t.dtype, t.shape, 8 + n + s, 8 + n + e];
  }
  return out;
}

const notTheirs = (path) => new ContainersError("pack.bytes", `${path} is not the bytes Hugging Face names for it`);
const isTheirs = (s, size, sha256, gitOid) => (s.lfs ? s.lfs.sha256 === sha256 && s.lfs.size === size : s.blobId === gitOid);

async function ranged(fetchImpl, url, a, b, path) {
  const r = await fetchImpl(url, { headers: { range: `bytes=${a}-${b - 1}` }, redirect: "follow" });
  const bytes = r.status === 206 || r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null;
  const got = r.status === 200 && bytes ? bytes.subarray(a, b) : bytes;
  if (!got || got.length !== b - a) throw new ContainersError("pack.bytes", `${path}: bytes ${a}-${b - 1} answered ${r.status}`);
  return got;
}

/** A file too large to hold: checked forward, then chained from its end with its pieces bound to the checked κ. */
async function streamFile({ s, url, fetchImpl, emit }) {
  const got = await fetchImpl(url, { redirect: "follow" });
  if (!got.ok || !got.body) throw new ContainersError("pack.bytes", `${s.rfilename}: ${got.status}`);
  const sha = createHash("sha256"), size0 = Number(got.headers.get("content-length") ?? s.lfs?.size ?? s.size);
  const git = createHash("sha1").update(`blob ${size0}\0`), k = blake3Stream();
  // A safetensors header is kept from this pass, the one checked against Hugging Face's hash, up to 100 MiB.
  const wantHead = s.rfilename.endsWith(".safetensors"), head = [];
  let size = 0, headLen = wantHead ? 8 : 0, held = 0;
  for await (const chunk of got.body) {
    sha.update(chunk); git.update(chunk); k.update(chunk);
    let at = 0;
    while (held < headLen && at < chunk.length) {
      const keep = chunk.subarray(at, at + headLen - held); head.push(keep); held += keep.length; at += keep.length;
      if (headLen === 8 && held === 8) { const n = Number(Buffer.concat(head).readBigUInt64LE(0)); headLen = n <= 100 * 1024 ** 2 ? 8 + n : 0; }
    }
    size += chunk.length;
  }
  if (size !== size0 || !isTheirs(s, size, sha.digest("hex"), git.digest("hex"))) throw notTheirs(s.rfilename);
  const kappa = k.finish().blake3;

  const cvs = new Array(Math.ceil(size / PIECE_LEN)), partial = new Map();
  const absorb = (start, bytes) => {
    for (let at = start; at < start + bytes.length;) {
      const i = Math.floor(at / PIECE_LEN), ps = i * PIECE_LEN, pe = Math.min(size, ps + PIECE_LEN);
      const take = Math.min(pe, start + bytes.length) - at, part = bytes.subarray(at - start, at - start + take);
      if (take === pe - ps) cvs[i] = hasher.piece(part, i, false);
      else {
        let p = partial.get(i); if (!p) { p = { buf: new Uint8Array(pe - ps), n: 0 }; partial.set(i, p); }
        p.buf.set(part, at - ps); p.n += take;
        if (p.n === pe - ps) { cvs[i] = hasher.piece(p.buf, i, false); partial.delete(i); }
      }
      at += take;
    }
  };
  const tree = await toTreeStreaming(size, async (a, b) => { const bytes = await ranged(fetchImpl, url, a, b, s.rfilename); absorb(a, bytes); return bytes; }, emit, { window: 128 });
  if (partial.size || cvs.some((c) => !c) || Buffer.from(foldTable(cvs, hasher.parent)).toString("hex") !== kappa) throw notTheirs(s.rfilename);
  const file = { size, kappa: cidOf(`blake3:${kappa}`, "raw"), root: tree.root };
  if (wantHead && headLen > 8 && held >= headLen) file.head = new Uint8Array(Buffer.concat(head).subarray(0, headLen));
  return file;
}

/**
 * Pack `repo` at `revision`. `put(cid, bytes)` keeps a block. Answers { revision, commit, files, bytes, blocks }, or
 * throws ContainersError: "pack.revision" (no such revision) or "pack.bytes" (a file that is not Hugging Face's).
 */
export async function packRevision({ repo, revision = "main", hub = "https://holohub.io", put, listsOnly = false, fetchImpl = fetch, inMemory = IN_MEMORY }) {
  const r = await fetchImpl(`${hub}/api/models/${repo}/revision/${encodeURIComponent(revision)}?blobs=true`);
  const info = r.ok ? await r.json() : null;
  if (!info?.sha || !Array.isArray(info.siblings)) throw new ContainersError("pack.revision", `${repo}@${revision}: ${r.status}`);
  const files = []; let total = 0, blocks = 0;
  for (const s of [...info.siblings].sort((a, b) => utf8Order(a.rfilename, b.rfilename))) {
    const path = s.rfilename.split("/").map(encodeURIComponent).join("/");
    const url = `${hub}/${repo}/resolve/${info.sha}/${path}`;
    if ((s.lfs?.size ?? s.size ?? 0) > inMemory) {
      const big = await streamFile({ s, url, fetchImpl, emit: async (cid, b, kind) => { if (!listsOnly || kind === "node") { await put(cid, b); blocks += 1; } } });
      const file = { path: s.rfilename, size: big.size, kappa: new Link(big.kappa), gitOid: s.blobId, blocks: new Link(big.root) };
      if (s.lfs) file.sha256 = s.lfs.sha256;
      if (big.head) { const t = tensorsOf(big.head, big.size); if (t) file.tensors = t; }
      files.push(file); total += big.size;
      continue;
    }
    const got = await fetchImpl(url, { redirect: "follow" });
    if (!got.ok) throw new ContainersError("pack.bytes", `${s.rfilename}: ${got.status}`);
    const bytes = new Uint8Array(await got.arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const gitOid = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (!isTheirs(s, bytes.length, sha256, gitOid)) throw notTheirs(s.rfilename);
    const tree = toTree(bytes);
    for (const [cid, b] of tree.blocks) if (!listsOnly || tree.nodes.has(cid)) { await put(cid, b); blocks += 1; }
    // gitOid is the blob id Hugging Face's tree gives: the file's own for a small file, its LFS pointer's for a large one.
    const file = { path: s.rfilename, size: bytes.length, kappa: new Link(kappaOf(bytes)), gitOid: s.blobId, blocks: new Link(tree.root) };
    if (s.lfs) file.sha256 = sha256;
    if (s.rfilename.endsWith(".safetensors")) { const t = tensorsOf(bytes); if (t) file.tensors = t; }
    files.push(file); total += bytes.length;
  }
  const { root, blocks: own } = toBlocks(encode({ kind: REVISION, repo, commit: info.sha, files }));
  for (const [cid, b] of own) { await put(cid, b); blocks += 1; }
  return { revision: root, commit: info.sha, files: files.length, bytes: total, blocks };
}

/** A folder of blocks, each under its CID, written once. */
export function folderStore(dir) {
  return async (cid, bytes) => {
    const at = join(dir, cid);
    try { await access(at); } catch { await writeFile(at, bytes); }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), flag = (f) => { const i = args.indexOf(f); return i < 0 ? null : args.splice(i, 2)[1]; };
  const listsOnly = args.includes("--lists-only"); if (listsOnly) args.splice(args.indexOf("--lists-only"), 1);
  const hub = flag("--hub") ?? "https://holohub.io";
  const [repo, revision, out] = args.length === 2 ? [args[0], "main", args[1]] : args;
  if (!repo || !out) { console.error("usage: node tools/containers-pack.mjs <repo> [revision] <out dir> [--lists-only] [--hub url]"); process.exit(64); }
  await mkdir(join(out, "blocks"), { recursive: true });
  const t0 = Date.now();
  const done = await packRevision({ repo, revision, hub, listsOnly, put: folderStore(join(out, "blocks")) });
  console.error(`${repo}@${done.commit}: ${done.files} files, ${done.bytes} bytes, ${done.blocks} blocks written, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify({ repo, ...done }));
}
