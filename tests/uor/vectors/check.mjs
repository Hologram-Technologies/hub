// The test vectors, reproduced by this repository's JavaScript (HK-62):
//
//   node tests/uor/vectors/check.mjs
//
// Two hashers, so the JavaScript side checks itself as well: blob and tensor
// addresses with prism-code's pure-JavaScript BLAKE3 (the one runner/uor.mjs
// uses), piece tables with web/piece-hash.wasm (the one web/pieces.mjs and the
// runner's streaming hasher use).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Blake3 } from "../../../try/vendor/prism-code/src/blake3.mjs";
import { instantiate } from "../../../web/piece-hash.mjs";
import { PIECE_LEN, encodeTable, foldTable } from "../../../web/pieces.mjs";
import { tensorAddresses } from "../../../runner/uor.mjs";

const vectors = JSON.parse(await readFile(fileURLToPath(new URL("./vectors.json", import.meta.url)), "utf8"));
const hasher = await instantiate(await readFile(fileURLToPath(new URL("../../../web/piece-hash.wasm", import.meta.url))));
const hex = (b) => Buffer.from(b).toString("hex");
const b3 = (bytes) => { const h = new Blake3(); h.update(bytes); return `blake3:${hex(h.digest())}`; };
const pattern = (n) => Buffer.alloc(n).map((_, i) => (i * 31 + 7) & 0xff);
let checks = 0;
const ok = (what) => { checks += 1; console.log(`  ok  ${what}`); };

assert.equal(vectors.format, "hologram.hub.uor-vectors/1");
assert.equal(vectors.pieceLength, PIECE_LEN);

for (const blob of vectors.blobs) {
  const bytes = pattern(blob.length);
  assert.equal(b3(bytes), blob.blake3, `blob of ${blob.length} bytes`);
  if (blob.length > PIECE_LEN) {
    const cvs = [];
    for (let at = 0, i = 0; at < bytes.length; at += PIECE_LEN, i += 1) cvs.push(hasher.piece(bytes.subarray(at, at + PIECE_LEN), i, false));
    assert.deepEqual(cvs.map(hex), blob.pieces, `piece table of ${blob.length} bytes`);
    assert.equal(`blake3:${hex(foldTable(cvs, hasher.parent))}`, blob.blake3, `the table of ${blob.length} bytes folds to its address`);
    assert.equal(createHash("sha256").update(encodeTable({ length: blob.length, cvs })).digest("hex"), blob.tableSha256, `HPTREE01 bytes of ${blob.length}`);
  } else {
    assert.equal(blob.pieces, undefined, `no table for ${blob.length} bytes`);
    assert.equal(`blake3:${hex(hasher.piece(bytes, 0, true))}`, blob.blake3, `one piece of ${blob.length} bytes is its own root`);
  }
}
ok(`${vectors.blobs.length} blobs: every address, and every piece table and its fold, from two hashers`);

for (const file of vectors.files) {
  const bytes = Buffer.from(file.hex, "hex");
  assert.equal(b3(bytes), file.blake3, `${file.name}: whole-file BLAKE3`);
  for (const t of file.tensors) {
    assert.equal(b3(bytes.subarray(t.begin, t.begin + t.length)), t.address, `${file.name}: tensor ${t.name} from its byte range`);
  }
  if (file.realization === "safetensors") {
    const found = tensorAddresses(bytes);
    assert.deepEqual([...found].sort(), file.tensors.map((t) => [t.name, t.address]).sort(), `${file.name}: the runner's own reading`);
  }
}
ok(`${vectors.files.length} files: whole-file BLAKE3 and every tensor address, and the runner reads the safetensors file to the same addresses`);
console.log(`tests/uor/vectors (JavaScript): ${checks} checks passed`);
