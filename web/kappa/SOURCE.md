# κ block code, copied unchanged

The block form of every revision descriptor and file (HK-74 to HK-77) is the shared κ code of Hologram-Technologies/holospace.
It is copied here byte for byte rather than rewritten, so the hub and Hologram name and check blocks the same way.
`tests/containers/pack.mjs` refuses to run if any copy differs from the SHA-256 below.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `kappa-cid.mjs` | `shell/kappa-cid.mjs` | `b3bd7ccf041d920896f9241bdeba952773fddfe9` (PR 300) | `a71e14f7e0d19f640636ee03ecc77fa1213e4af9b4a4e850b37ffdc4419649fc` |
| `kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `b3bd7ccf041d920896f9241bdeba952773fddfe9` (PR 300) | `7c121b42e03be7410be4bd7834c2bf1a2af0f4f0b9c5d374e2e0d45e55921d43` |
| `kappa-tree.mjs` | `shell/kappa-tree.mjs` | `b3bd7ccf041d920896f9241bdeba952773fddfe9` (PR 300) | `597171c669f6161e5084fe80e7515a29c9c730cc46b13de76671ae799c4c2e44` |

`hash.mjs` is the hub's own. It answers the modules' `blake3` and `toHex` with `web/piece-hash.wasm`.

The modules follow the UOR Containers specification (afflom/containers, pinned at `b859324443a6e43c3d3f19560a063127d60d33aa`) for the block form:
- each block is a canonical DAG-CBOR `{data, next?}`;
- payloads are at most 262144 bytes, cut from the end;
- each block is named by its BLAKE3 dag-cbor CIDv1.

They were written from the public IPLD DAG-CBOR and CID specifications. Nothing in this repository is copied from the containers specification.

`toTreeStreaming` in `kappa-tree.mjs` builds a file's chain from its end in ranges, byte-identical to `toTree`; the packer uses it for files too large to hold.

PR 300 is not merged yet. When it is, re-copy from holospace's main and update the commits and SHA-256s here.
