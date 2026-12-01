// Writes tests/uor/vectors/vectors.json, the test vectors docs/uor-spec.md
// defines (HK-62). Run only to change the vectors, never to pass a check:
//
//   node tests/uor/vectors/make.mjs <uor-label binary>
//
// The blob addresses and piece tables come from this repository's JavaScript
// hasher (web/piece-hash.wasm); each file's label and tensor rows come from
// `uor-label`, which is upstream uor-addr. Every implementation must then
// reproduce every value from the inputs alone: tests/uor/vectors/check.mjs,
// tests/uor/vectors/check.py and `uor-label` in tests/uor/vectors/check.sh.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { instantiate } from "../../../web/piece-hash.mjs";
import { PIECE_LEN, encodeTable, streamHasher } from "../../../web/pieces.mjs";

const [labelBin] = process.argv.slice(2);
if (!labelBin) {
  console.error("usage: node tests/uor/vectors/make.mjs <uor-label binary>");
  process.exit(64);
}
const hasher = await instantiate(await readFile(fileURLToPath(new URL("../../../web/piece-hash.wasm", import.meta.url))));
const hex = (b) => Buffer.from(b).toString("hex");

// Byte i of an n-byte blob is (i * 31 + 7) mod 256: no run of equal bytes, and
// every implementation can make the same bytes without reading a file.
export const pattern = (n) => Buffer.alloc(n).map((_, i) => (i * 31 + 7) & 0xff);

// Every length where the tree changes shape: empty, one byte, one chunk and
// either side of it, two chunks, one piece and either side of it, and three
// pieces and a little.
const LENGTHS = [0, 1, 1023, 1024, 1025, 2048, PIECE_LEN - 1, PIECE_LEN, PIECE_LEN + 1, 3 * PIECE_LEN + 5];
const blobs = LENGTHS.map((length) => {
  const s = streamHasher(hasher);
  s.update(pattern(length));
  const address = `blake3:${hex(s.digest())}`;
  const row = { length, blake3: address };
  if (length > PIECE_LEN) {
    const table = s.table();
    row.pieces = table.cvs.map(hex);
    row.tableSha256 = createHash("sha256").update(encodeTable(table)).digest("hex");
  }
  return row;
});

// A safetensors file: an 8-byte little-endian header length, the JSON header
// (with __metadata__), then the data. Three dtypes, one of them empty.
function safetensors() {
  const a = pattern(24);
  const b = pattern(10).map((x) => x ^ 0x5a);
  const header = {
    __metadata__: { format: "pt" },
    a: { dtype: "F32", shape: [3, 2], data_offsets: [0, 24] },
    b: { dtype: "BF16", shape: [5], data_offsets: [24, 34] },
    c: { dtype: "I64", shape: [0], data_offsets: [34, 34] },
  };
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(json.length));
  return Buffer.concat([length, json, a, b]);
}

// A GGUF v3 file: two tensors, the second at a 32-byte aligned offset, so the
// canonical form's recomputed offsets and the alignment padding are both
// exercised.
function gguf() {
  const str = (s) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const kv = Buffer.concat([str("general.name"), u32(8), str("vectors")]);
  const w = pattern(16);
  const v = pattern(16).map((x) => x ^ 0xa5);
  const info = Buffer.concat([
    str("w"), u32(1), u64(4), u32(0), u64(0),
    str("v"), u32(1), u64(8), u32(1), u64(32),
  ]);
  const head = Buffer.concat([u32(0x46554747), u32(3), u64(2), u64(1), kv, info]);
  const pad = Buffer.alloc((32 - (head.length % 32)) % 32);
  return Buffer.concat([head, pad, w, Buffer.alloc(16), v]);
}

const work = await mkdtemp(join(tmpdir(), "uor-vectors-"));
const files = [];
for (const [name, bytes] of [["vectors.safetensors", safetensors()], ["vectors.gguf", gguf()]]) {
  const path = join(work, name);
  await writeFile(path, bytes);
  const minted = JSON.parse(execFileSync(labelBin, [path], { encoding: "utf8" }));
  const s = streamHasher(hasher);
  s.update(bytes);
  files.push({
    name,
    realization: minted.realization,
    canonicalForm: minted.canonicalForm,
    hex: hex(bytes),
    blake3: `blake3:${hex(s.digest())}`,
    label: minted.label,
    // Each row as the minter writes it for this format: `dtype` for
    // safetensors, `ggmlType` for GGUF, with the canonical offset it uses.
    tensors: minted.tensors.map(({ name, dtype, ggmlType, shape, begin, length, canonicalOffset, address }) =>
      ({ name, ...(dtype !== undefined ? { dtype } : { ggmlType }), shape, begin, length, canonicalOffset, address })),
  });
}
await rm(work, { recursive: true, force: true });

const out = {
  format: "hologram.hub.uor-vectors/1",
  spec: "docs/uor-spec.md",
  pattern: "byte i of an n-byte blob is (i * 31 + 7) mod 256",
  pieceLength: PIECE_LEN,
  blobs,
  files,
};
await writeFile(fileURLToPath(new URL("./vectors.json", import.meta.url)), JSON.stringify(out, null, 1) + "\n");
console.log(`vectors: ${blobs.length} blobs, ${files.length} files`);
