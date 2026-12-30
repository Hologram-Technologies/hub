// The digest SI's κ modules import as "./hash.mjs", answered by the one BLAKE3 every reader of this hub uses
// (`web/piece-hash.wasm`, built from `crates/piece-hash`) and its fold (`web/pieces.mjs`). The modules beside this file
// are copied unchanged from holospace (SOURCE.md); this file is the hub's, so they hash exactly as the hub hashes and a
// second implementation is never introduced.
import { instantiate, PIECE_LEN } from "../piece-hash.mjs";
import { foldTable } from "../pieces.mjs";

const wasmUrl = new URL("../piece-hash.wasm", import.meta.url);
const hasher = await instantiate(
  typeof process === "object" && process.versions?.node
    ? (await import("node:fs/promises")).readFile(new URL(wasmUrl))
    : fetch(wasmUrl),
);

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** BLAKE3-256 of `bytes`: one piece is the root itself; more pieces fold by BLAKE3's parent rule. */
export function blake3(bytes) {
  if (bytes.length <= PIECE_LEN) return Uint8Array.from(hasher.piece(bytes, 0, true));
  const cvs = [];
  for (let at = 0, i = 0; at < bytes.length; at += PIECE_LEN, i += 1) cvs.push(hasher.piece(bytes.subarray(at, at + PIECE_LEN), i, false));
  return Uint8Array.from(foldTable(cvs, hasher.parent));
}

/**
 * SHA-256 of `bytes` as lowercase hex, synchronously, as kappa-bucket.mjs's putObject asks for it. Only the hub's
 * Node tools write bucket objects, so it is Node's own SHA-256; a browser here only reads buckets and never calls it.
 */
const nodeCrypto = typeof process === "object" && process.versions?.node ? await import("node:crypto") : null;
export function sha256HexSync(bytes) {
  if (!nodeCrypto) throw new Error("hash.sha256: writing a bucket object is done by the hub's Node tools, not in a browser");
  return nodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

export { hasher };
