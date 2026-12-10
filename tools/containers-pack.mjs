// One Hugging Face revision as UOR Containers blocks and a hologram.hub.revision/1 descriptor (HK-74).
//
//   node tools/containers-pack.mjs <repo> [revision] <out dir> [--lists-only] [--hub https://holohub.io]
//
// Every file is read once through the hub's Hugging Face routes and refused unless it is the LFS SHA-256 or the git
// blob id the revision names: the descriptor then describes Hugging Face's own bytes, which any other host's copy is
// checked against. Each file becomes SI's chain and block list (web/kappa/kappa-tree.mjs, unchanged); the descriptor
// is written as a chain and named by its chain CID. With --lists-only only the descriptor and the block-list nodes
// are written: a file's data blocks can then be cut from any host's plain bytes and checked (web/containers.mjs).
import { createHash } from "node:crypto";
import { mkdir, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encode, Link, REVISION, toTree, kappaOf, ContainersError } from "../web/containers.mjs";
import { toBlocks } from "../web/kappa/kappa-blocks.mjs";

// A file is held whole while its chain is built from its end. Larger files wait for a streaming builder and are
// named as not packed, never packed in part.
export const MOST_FILE = 2 * 1024 ** 3;
const utf8Order = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** The tensor table of a safetensors file: name -> [dtype, shape, start, end] in the file's own bytes. */
export function tensorsOf(bytes) {
  if (bytes.length < 8) return null;
  const n = Number(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true));
  if (8 + n > bytes.length) return null;
  let head; try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n))); } catch { return null; }
  const out = {};
  for (const [name, t] of Object.entries(head)) {
    if (name === "__metadata__") continue;
    const [s, e] = t.data_offsets ?? [];
    if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || 8 + n + e > bytes.length) return null;
    out[name] = [t.dtype, t.shape, 8 + n + s, 8 + n + e];
  }
  return out;
}

/**
 * Pack `repo` at `revision`. `put(cid, bytes)` keeps a block. Answers { revision, commit, files, bytes, blocks }, or
 * throws ContainersError: "pack.revision" (no such revision), "pack.size" (a file over MOST_FILE), "pack.bytes" (a file
 * that is not Hugging Face's).
 */
export async function packRevision({ repo, revision = "main", hub = "https://holohub.io", put, listsOnly = false, fetchImpl = fetch, mostFile = MOST_FILE }) {
  const r = await fetchImpl(`${hub}/api/models/${repo}/revision/${encodeURIComponent(revision)}?blobs=true`);
  const info = r.ok ? await r.json() : null;
  if (!info?.sha || !Array.isArray(info.siblings)) throw new ContainersError("pack.revision", `${repo}@${revision}: ${r.status}`);
  const over = info.siblings.find((s) => (s.lfs?.size ?? s.size ?? 0) > mostFile);
  if (over) throw new ContainersError("pack.size", `${over.rfilename} is ${over.lfs?.size ?? over.size} bytes, over the ${mostFile} a file is packed in`);
  const files = []; let total = 0, blocks = 0;
  for (const s of [...info.siblings].sort((a, b) => utf8Order(a.rfilename, b.rfilename))) {
    const path = s.rfilename.split("/").map(encodeURIComponent).join("/");
    const got = await fetchImpl(`${hub}/${repo}/resolve/${info.sha}/${path}`, { redirect: "follow" });
    if (!got.ok) throw new ContainersError("pack.bytes", `${s.rfilename}: ${got.status}`);
    const bytes = new Uint8Array(await got.arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const gitOid = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    const theirs = s.lfs ? s.lfs.sha256 === sha256 && s.lfs.size === bytes.length : s.blobId === gitOid;
    if (!theirs) throw new ContainersError("pack.bytes", `${s.rfilename} is not the bytes Hugging Face names for it`);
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
