# UOR addresses, as this hub uses them

What a second implementation must compute to agree with this hub, byte for
byte, and the vectors it must reproduce (`tests/uor/vectors/vectors.json`).
Three implementations reproduce every vector today (HK-62): this repository's
JavaScript (`runner/uor.mjs`, `web/pieces.mjs`, two BLAKE3 hashers), the
pure-Python reference in `web/uor-verify.py`, and `uor-label`, which is
upstream `uor-addr` 0.4.0.

BLAKE3 throughout is BLAKE3 in its default hash mode, 32-byte output, as its
specification defines it (`model/authorities.toml`, `UOR-ADDR-0-4-0`). An
address is written `blake3:` followed by the 64 lowercase hex digits of the
32 bytes.

## 1. A blob's address

The BLAKE3 of the blob's bytes. A tensor's address is its blob's address, and
so is a whole file's.

## 2. A tensor's bytes

The tensor's data region exactly as its file stores it: no header, no padding,
nothing re-encoded.

- **safetensors.** Bytes 0 to 7 are the header length `H`, unsigned
  little-endian. Bytes `8 .. 8+H` are UTF-8 JSON. Each entry other than
  `__metadata__` names `dtype`, `shape` and `data_offsets: [begin, end]`,
  relative to byte `8+H`. The tensor's bytes are `8+H+begin .. 8+H+end`. A file
  whose header length is under 2, over 100,000,000, or past the end of the file
  is not safetensors, and no tensor address is taken from it (HK-60).
- **GGUF.** Each tensor's bytes start at the file's data section plus its
  declared offset, and are as long as its type and shape make them. The data
  section starts at the end of the tensor infos rounded up to
  `general.alignment` (32 when absent). The rules are upstream's canonical
  form 3; this hub reads them, it does not restate them.

The address deliberately leaves out dtype, shape and byte order. They are bound
by the file's canonical form (section 4), which names every tensor with its
dtype, shape and address. So the same bytes are one address wherever they
appear, and are deduplicated (decided 2026-11-30, `docs/plan.md`).

## 3. A piece table

For a blob longer than one piece of `P = 1,048,576` bytes (1 MiB), the hub
publishes a piece table, so any piece is checked on its own.

- Piece `i` is bytes `i*P .. min((i+1)*P, n)`. It is the complete BLAKE3
  subtree over chunks `1024*i` onward: each 1 KiB chunk is compressed with its
  chunk counter (its index in the whole blob), and the chunks are merged
  left-balanced, never with the ROOT flag. The result is the piece's 32-byte
  chaining value.
- The table's chaining values fold left-balanced into the blob's address. With
  `k` values, the left side takes the largest power of two less than `k`; each
  merge is a BLAKE3 parent node, and only the last carries ROOT.
- A blob of at most `P` bytes has no table. Its one piece, hashed with ROOT, is
  its address.
- Encoding, `HPTREE01`: the 8 ASCII bytes `HPTREE01`, then the blob length and
  `P`, each as an unsigned 64-bit little-endian integer, then each chaining
  value in order. It is published as `pieces/<address hex>` (HK-44).

## 4. A file's label

The BLAKE3 of the file's canonical form: canonical form 2 for safetensors and
3 for GGUF, as `uor-addr` 0.4.0 defines them. Each is a flat skeleton of the
header, with keys and tensors sorted by their bytes and offsets recomputed, in
which every variable-length value is replaced by its BLAKE3. A tensor's value
is its address from section 1. Two files with the same tensors and metadata
in another order therefore have one label. `web/uor-verify.py` implements both
forms independently of upstream, and the vectors hold it to upstream's bytes.

## 5. What the vectors hold

`tests/uor/vectors/vectors.json`, written by `tests/uor/vectors/make.mjs`:

- **Ten blobs.** Byte `i` of an `n`-byte blob is `(i * 31 + 7) mod 256`. The
  lengths are 0, 1, 1023, 1024, 1025, 2048, `P-1`, `P`, `P+1` and `3P+5`,
  every length where the tree changes shape. Each has its address, and the two
  over `P` have every piece's chaining value and the SHA-256 of their
  `HPTREE01` bytes.
- **A safetensors file** (241 bytes): F32 `[3, 2]`, BF16 `[5]`, and an empty
  I64 `[0]`, with `__metadata__`. It has its label, its whole-file BLAKE3, and
  each tensor's byte range and address.
- **A GGUF v3 file** (208 bytes): an F32 `[4]` and an F16 `[8]`, the second at
  a 32-byte aligned offset, whose canonical form sorts them the other way and
  recomputes their offsets. It has the same fields as the safetensors file.

A second implementation passes when it reproduces every value from the
pattern and the file bytes alone: `node tests/uor/vectors/check.mjs` and
`python3 -I tests/uor/vectors/check.py <uor-label>` are the two that run in CI.
