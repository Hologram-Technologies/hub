# κ block code, copied unchanged

The block form of every revision descriptor and file (HK-74 to HK-77) is the shared κ code of Hologram-Technologies/holospace.
It is copied here byte for byte rather than rewritten, so the hub and Hologram name and check blocks the same way.
`tests/containers/pack.mjs` refuses to run if any copy differs from the SHA-256 below.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `kappa-cid.mjs` | `shell/kappa-cid.mjs` | `9aee66bda9de285ff8caccfd717e45c7f5d984fa` (PR 300) | `a71e14f7e0d19f640636ee03ecc77fa1213e4af9b4a4e850b37ffdc4419649fc` |
| `kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `9aee66bda9de285ff8caccfd717e45c7f5d984fa` (PR 300) | `8f7c4433e2ced8ac64959a868ea132d0abc23a7258381be0918a1470fd2d149e` |
| `kappa-tree.mjs` | `shell/kappa-tree.mjs` | `9aee66bda9de285ff8caccfd717e45c7f5d984fa` (PR 300) | `597171c669f6161e5084fe80e7515a29c9c730cc46b13de76671ae799c4c2e44` |
| `kappa-bucket.mjs` | `shell/kappa-bucket.mjs` | `211d731e9102aecdbaf3d8f578d578f43c7a981c` (PR 300) | `93d8c8c213902e4a177b70f5db2dd5157fa51fcb7462454f0426690a1d2f2a81` |
| `kappa-hf.mjs` | `shell/kappa-hf.mjs` | `90757faa58a3df5b675e50e59e4da7f7d811a922` (PR 300) | `0da201f73ca59734d1e097d8fac61088cdc26ac9cb412a96f42fd9ae6b3c2afe` |

`hash.mjs` is the hub's own. It answers the modules' `blake3` and `toHex` with `web/piece-hash.wasm`, and `sha256HexSync` with Node's SHA-256 (only the hub's Node tools write bucket objects).

`kappa-bucket.mjs` and `kappa-hf.mjs` are κ buckets and the Hugging Face Hub bucket API's read side over them. holohub.io serves only bucket versions its own buckets workflow signed (HK-89, HK-90).

The modules follow the UOR Containers specification (afflom/containers, pinned at `b859324443a6e43c3d3f19560a063127d60d33aa`) for the block form:
- each block is a canonical DAG-CBOR `{data, next?}`;
- payloads are at most 262144 bytes, cut from the end;
- each block is named by its BLAKE3 dag-cbor CIDv1.

They were written from the public IPLD DAG-CBOR and CID specifications. Nothing in this repository is copied from the containers specification.

`toTreeStreaming` in `kappa-tree.mjs` builds a file's chain from its end in ranges, byte-identical to `toTree`; the packer uses it for files too large to hold.

PR 300 is not merged yet. When it is, re-copy from holospace's main and update the commits and SHA-256s here.
