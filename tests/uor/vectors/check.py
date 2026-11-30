"""The test vectors, reproduced by a second and third implementation (HK-62).

    python3 -I tests/uor/vectors/check.py [<uor-label binary>]

The second is web/uor-verify.py: a pure-Python port of BLAKE3's reference and
its own reading of each canonical form. It shares no code with the JavaScript
side. Piece tables are computed here from its chunk and parent compressions,
so nothing of web/piece-hash.wasm is involved.

The third, when its binary is given, is `uor-label`, which is upstream
uor-addr: each file is written out and minted again, and its label and every
tensor row must be the ones the vectors hold.
"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("uor_verify", os.path.join(HERE, "..", "..", "..", "web", "uor-verify.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

checks = 0


def ok(what):
    global checks
    checks += 1
    print(f"  ok  {what}")


def pattern(n):
    return bytes(((i * 31 + 7) & 0xFF) for i in range(n))


def b3(data):
    return "blake3:" + v.Blake3Reference(data).digest().hex()


def cv_bytes(words):
    return b"".join(w.to_bytes(4, "little") for w in words)


def fold(cvs):
    """BLAKE3's left-balanced tree over chaining values, below the root."""
    if len(cvs) == 1:
        return cvs[0]
    left = 1 << ((len(cvs) - 1).bit_length() - 1)
    return v._parent(fold(cvs[:left]), fold(cvs[left:])).chaining_value()


def piece_cv(data, index, chunks_per_piece):
    """Piece `index` as the complete subtree it is: its chunks counted from
    index * chunks_per_piece, merged below the root."""
    chunk_cvs = []
    first = index * chunks_per_piece
    for k in range(0, len(data), v.CHUNK_LEN):
        c = v._Chunk(first + k // v.CHUNK_LEN)
        c.update(data[k:k + v.CHUNK_LEN])
        chunk_cvs.append(c.output().chaining_value())
    return fold(chunk_cvs)


vectors = json.load(open(os.path.join(HERE, "vectors.json")))
assert vectors["format"] == "hologram.hub.uor-vectors/1"
piece_len = vectors["pieceLength"]
chunks_per_piece = piece_len // v.CHUNK_LEN

for blob in vectors["blobs"]:
    data = pattern(blob["length"])
    assert b3(data) == blob["blake3"], f"blob of {blob['length']} bytes"
    if blob["length"] > piece_len:
        cvs = [piece_cv(data[at:at + piece_len], i, chunks_per_piece) for i, at in enumerate(range(0, len(data), piece_len))]
        assert [cv_bytes(c).hex() for c in cvs] == blob["pieces"], f"piece table of {blob['length']} bytes"
        left = 1 << ((len(cvs) - 1).bit_length() - 1)
        root = v._parent(fold(cvs[:left]), fold(cvs[left:])).root_bytes()
        assert "blake3:" + root.hex() == blob["blake3"], f"the table of {blob['length']} bytes folds to its address"
    else:
        assert "pieces" not in blob
ok(f"{len(vectors['blobs'])} blobs: every address and every piece table, by the pure-Python reference")

for f in vectors["files"]:
    raw = bytes.fromhex(f["hex"])
    assert b3(raw) == f["blake3"], f"{f['name']}: whole-file BLAKE3"
    for t in f["tensors"]:
        assert b3(raw[t["begin"]:t["begin"] + t["length"]]) == t["address"], f"{f['name']}: tensor {t['name']}"
    skeleton = v.safetensors_skeleton(raw) if f["realization"] == "safetensors" else v.gguf_skeleton(raw)
    assert "blake3:" + v.blake3(skeleton).hex() == f["label"], f"{f['name']}: label from web/uor-verify.py's canonical form"
ok(f"{len(vectors['files'])} files: label from the canonical form, whole-file BLAKE3 and every tensor, by web/uor-verify.py")

if len(sys.argv) > 1:
    label_bin = sys.argv[1]
    with tempfile.TemporaryDirectory() as work:
        for f in vectors["files"]:
            path = os.path.join(work, f["name"])
            with open(path, "wb") as out:
                out.write(bytes.fromhex(f["hex"]))
            minted = json.loads(subprocess.run([label_bin, path], check=True, capture_output=True).stdout)
            assert minted["label"] == f["label"], f"{f['name']}: uor-label's label"
            assert minted["canonicalForm"] == f["canonicalForm"]
            rows = [{k: t[k] for k in t if k in f["tensors"][0]} for t in minted["tensors"]]
            assert rows == f["tensors"], f"{f['name']}: uor-label's tensor rows"
    ok(f"{len(vectors['files'])} files: uor-label (upstream uor-addr) mints the same label and tensor rows")

print(f"tests/uor/vectors (Python, uor-label): {checks} checks passed")
