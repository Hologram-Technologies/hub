# κ block code, copied unchanged

The block form of every revision descriptor and file (HK-74 to HK-77) is the shared κ code of Hologram-Technologies/holospace.
It is copied here byte for byte rather than rewritten, so the hub and Hologram name and check blocks the same way.
`tests/containers/pack.mjs` refuses to run if any copy differs from the SHA-256 below.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `kappa-cid.mjs` | `shell/kappa-cid.mjs` | `779a52c7451e56186c117eb5a3188e8ce8d3bf9e` (main) | `a71e14f7e0d19f640636ee03ecc77fa1213e4af9b4a4e850b37ffdc4419649fc` |
| `kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `779a52c7451e56186c117eb5a3188e8ce8d3bf9e` (main) | `8f7c4433e2ced8ac64959a868ea132d0abc23a7258381be0918a1470fd2d149e` |
| `kappa-tree.mjs` | `shell/kappa-tree.mjs` | `779a52c7451e56186c117eb5a3188e8ce8d3bf9e` (main) | `597171c669f6161e5084fe80e7515a29c9c730cc46b13de76671ae799c4c2e44` |
| `kappa-bucket.mjs` | `shell/kappa-bucket.mjs` | `779a52c7451e56186c117eb5a3188e8ce8d3bf9e` (main) | `93d8c8c213902e4a177b70f5db2dd5157fa51fcb7462454f0426690a1d2f2a81` |
| `kappa-hf.mjs` | `shell/kappa-hf.mjs` | `779a52c7451e56186c117eb5a3188e8ce8d3bf9e` (main) | `0da201f73ca59734d1e097d8fac61088cdc26ac9cb412a96f42fd9ae6b3c2afe` |

`hash.mjs` is the hub's own. It answers the modules' `blake3` and `toHex` with `web/piece-hash.wasm`, and `sha256HexSync` with Node's SHA-256 (only the hub's Node tools write bucket objects).

`kappa-bucket.mjs` and `kappa-hf.mjs` are κ buckets and the Hugging Face Hub bucket API's read side over them. holohub.io serves only bucket versions its own buckets workflow signed (HK-89, HK-90).

The modules follow the UOR Containers specification (afflom/containers, pinned at `b859324443a6e43c3d3f19560a063127d60d33aa`) for the block form:
- each block is a canonical DAG-CBOR `{data, next?}`;
- payloads are at most 262144 bytes, cut from the end;
- each block is named by its BLAKE3 dag-cbor CIDv1.

They were written from the public IPLD DAG-CBOR and CID specifications. Nothing in this repository is copied from the containers specification.

`toTreeStreaming` in `kappa-tree.mjs` builds a file's chain from its end in ranges, byte-identical to `toTree`; the packer uses it for files too large to hold.

PR 300 is merged; every copy above is byte-identical to holospace's main at the commit named.

## The storage set, in `storage/`

`storage/` holds a second, later set of the same code, copied unchanged and complete in itself, with the storage modules: a person's own stores as sources of blocks (S3-compatible, pinning services, mapped and ranged stores), the order they are asked in, a proof step that a store works with the person's keys, and signed uploads to a bucket named by the signer's Prism ID with the host's admission check.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `storage/kappa-cid.mjs` | `shell/kappa-cid.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `11412b8e828ba18ab06c0d73da16ad09fc83126adcd2af40dee6d50cb9a4f850` |
| `storage/kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `b6f6ad7cf6b7d193c9e31f423fadc3d23613058ed81fadee2fccead9fb9754b2` |
| `storage/kappa-tree.mjs` | `shell/kappa-tree.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `2b58dd900fe895ad3c57af507ecdfef62de4c8388ee98e0b971355769072e5f3` |
| `storage/kappa-bucket.mjs` | `shell/kappa-bucket.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `7a5051074c5301dfc57a279f615db7709218bb247f187f21c5907990809489d8` |
| `storage/kappa-hf.mjs` | `shell/kappa-hf.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `5862053b8688ac3a0bf0e71b14c49d5b8e9b84f3c88b420e29eedd9c83e7f042` |
| `storage/kappa-pointer.mjs` | `shell/kappa-pointer.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `de118912354eae86a9969d469269cb8f9cda673295eebb10d9387427672b88db` |
| `storage/kappa-sources.mjs` | `shell/kappa-sources.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `01923d7b1bc7e86aecaaf0e1853d6960ce5ecf1162c4e8c94514b7aedf9b9307` |
| `storage/kappa-providers.mjs` | `shell/kappa-providers.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `48e7f6de7b05a2c4b5ad10279163b71ee78588cb11bbbfa669dad68ed6e308bc` |
| `storage/kappa-provider-facts.mjs` | `shell/kappa-provider-facts.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `7441dac49c47bb9d3b93d36c28b2027e37346ddbd9ee66c4d9a417e8f67913b7` |
| `storage/kappa-storage.mjs` | `shell/kappa-storage.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `f5220d934658a4273759f4dda72df219901b603f4ba22d41ffb348fe97f532be` |
| `storage/kappa-upload.mjs` | `shell/kappa-upload.mjs` | `e48942626aad68c7f3ff824faa97f3a0e8a377f8` (main) | `bfea8f9bd949c2b02f1536f820453b29a779651b710aad8c894b403917204ebc` |

It is a separate set, not an update of the five copies above, because the later block-list form differs: from this commit on, an index node of a block list is wrapped in one `{data}` block. Every revision holohub.io holds was packed in the earlier form, and the later `kappa-tree.mjs` refuses it (`blocks.shape`). The hub's reader therefore keeps the five copies above, and `tests/containers/pack.mjs` reads a file from blocks recorded from holohub.io (`tests/containers/held.json`) so that a change to them that cannot read what the hub holds fails.

`storage/hash.mjs` is the hub's own and re-exports `hash.mjs`. No page or route of the hub calls the storage set yet, so the hub claims no behaviour from it.

Hologram's own tests for the blocks, CID, tree, sources, providers, storage, upload and namespace modules pass against the storage set with the hub's hasher (run outside this repository; the upload and namespace tests also need Hologram's Prism ID module, which is not copied).

## The site set, in `site/`

`site/` holds the code that makes holohub.io one κ-addressed, self-verifying object (HK-117): the built site packed as one bucket version, a channel of promotions signed by its keys naming the current one, the files every mirror serves, and the loader and service worker a visitor's browser runs, which checks every block against its κ and moves only along promotions that descend from what it already holds. It is the import closure of `kappa-site-sw.mjs` and `kappa-site-build.mjs`, copied unchanged and complete in itself, with holospace's own hasher (its WebAssembly carried in `hash/wasm.mjs`), because the loader runs on its own in the visitor's browser and is served from `.kappa/loader/` exactly as these files are.

| File | holospace path | Commit | SHA-256 |
| --- | --- | --- | --- |
| `site/kappa-site.mjs` | `shell/kappa-site.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `8b461e658b5c2bdd9c4f3ca5919461242bc187f89807fa079bf1ed3b3bb41a37` |
| `site/kappa-site-build.mjs` | `shell/kappa-site-build.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `02a726677f8c603aa8f68ea20819374db47e85b1c432ce7ef2204917596f3011` |
| `site/kappa-site-sw.mjs` | `shell/kappa-site-sw.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `4ac7bd3999b6e3bc716f972f601f9ad5d4319a2e4760c0b64b47ad66fbefe477` |
| `site/kappa-channel.mjs` | `shell/kappa-channel.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `9dbafc81100cab5e54340fb27dc550b838bbedf4352b15f4cc35ad5e920e05e5` |
| `site/kappa-sources.mjs` | `shell/kappa-sources.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `01923d7b1bc7e86aecaaf0e1853d6960ce5ecf1162c4e8c94514b7aedf9b9307` |
| `site/kappa-bucket.mjs` | `shell/kappa-bucket.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `7a5051074c5301dfc57a279f615db7709218bb247f187f21c5907990809489d8` |
| `site/kappa-tree.mjs` | `shell/kappa-tree.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `545982f0d938b4a08eea82f557e8af883d333bb208138ec4d29de1d37dad2f24` |
| `site/kappa-blocks.mjs` | `shell/kappa-blocks.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `b6f6ad7cf6b7d193c9e31f423fadc3d23613058ed81fadee2fccead9fb9754b2` |
| `site/kappa-cid.mjs` | `shell/kappa-cid.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `11412b8e828ba18ab06c0d73da16ad09fc83126adcd2af40dee6d50cb9a4f850` |
| `site/hash.mjs` | `shell/hash.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `25695d4a186101ae6c3384dff254ef28acb8018a14ea314cd483f32f4fee3b4f` |
| `site/hash/wasm.mjs` | `shell/hash/wasm.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `d88ce37206b2786f423cdd22eaa8b9e6c56b685336a03b543b97f9f7ac0f511a` |
| `site/vendor/prism-code/src/blake3.mjs` | `shell/vendor/prism-code/src/blake3.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `940183ee281c83de71869ba0e5d09baf5f6a7818aeffc98ea9b3e3eda241b9eb` |
| `site/vendor/prism-code/src/sha256.mjs` | `shell/vendor/prism-code/src/sha256.mjs` | `1660e7f63245be03de0e984778ba7d452f639d37` (main) | `db76486568f68112fb56690600a0c3646a57dd933439568e0ee8a30252273795` |

Every copy above is byte-identical to holospace's main at the commit named, where PR 323 landed.
