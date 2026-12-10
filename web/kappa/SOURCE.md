# κ block code, copied unchanged

The block form of every revision descriptor and file (HK-74 to HK-77) is the shared κ code of Hologram-Technologies/holospace.
It is copied here byte for byte rather than rewritten, so the hub and Hologram name and check blocks the same way.
`tests/containers/pack.mjs` refuses to run if any copy differs from the SHA-256 below.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `kappa-cid.mjs` | `shell/kappa-cid.mjs` | `d621cb8c6d87971b1ad99177eafcca70ecd9b2ac` (PR 301) | `847fc23b6773b57a37aaae8f08962e7eb6c57b882c1091cf86a16c49643e03a2` |
| `kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `d621cb8c6d87971b1ad99177eafcca70ecd9b2ac` (PR 301) | `7c121b42e03be7410be4bd7834c2bf1a2af0f4f0b9c5d374e2e0d45e55921d43` |
| `kappa-tree.mjs` | `shell/kappa-tree.mjs` | `29adf39365b32af27085ee73247e093c112ce8a0` (PR 300) | `1487ad3042525e478e223b40a6a13b03ed0bc9d2ac4711e635cc5898f96f585f` |

`hash.mjs` is the hub's own. It answers the modules' `blake3` and `toHex` with `web/piece-hash.wasm`.

The modules follow the UOR Containers specification (afflom/containers, pinned at `b859324443a6e43c3d3f19560a063127d60d33aa`) for the block form:
- each block is a canonical DAG-CBOR `{data, next?}`;
- payloads are at most 262144 bytes, cut from the end;
- each block is named by its BLAKE3 dag-cbor CIDv1.

They were written from the public IPLD DAG-CBOR and CID specifications. Nothing in this repository is copied from the containers specification.

The PRs are not merged yet. When they are, re-copy from holospace's main and update the commits and SHA-256s here.
