# Closing the gaps: three phases

Written 2026-11-30 against `hologram-prompt.md`. This is a plan, not a claim:
what the hub guarantees is what `CONFORMANCE.md` registers (R1, R2). Each gap
below rests on an observation, cited; anything not run is marked as such.

## Where it stands

Read through gethologram.ai, the hub is a faithful drop-in: 32 of 32 client
observations equal huggingface.co (`docs/hf-parity-audit.md`). Where a file is
addressed, every tensor checks itself: 160 of 160 gpt2 tensors match, and one
flipped byte is named and refused. The kernel's delivery rule is a Lean
theorem. What is missing is reach and independence: few models are addressed,
the bytes and the trust root still come from Hugging Face, and nobody but a
Hugging Face uploader can publish.

## Key gaps, most users blocked first

| # | Gap | Evidence |
| --- | --- | --- |
| G1 | Verification is not on the path most users take. Through `HF_ENDPOINT=https://gethologram.ai` a large file is a `302` to huggingface.co and nothing is checked. The runner checks everything, but holds a whole file before its first byte, so a stock client gives up after 10 s. | audit gap 1; gpt2 `model.safetensors` through the runner: `ReadTimeout` at the default, SHA-256 equal to Hugging Face's with `HF_HUB_DOWNLOAD_TIMEOUT=3600` (12 min 45 s), 2026-11-30 |
| G2 | Ten models are addressed. 459 releases are in the signed index; the rest are trusted only by Hugging Face's own hashes, the same root Pirate Face has. None of the four shutdown-drill families is addressed. | audit gap 2; `grep` of `manifests/` for Ornith, Qwen3.8-27B, DeepSeek-V4, GLM-5.3: 0 each |
| G3 | The addressing spec is not yet the prompt's. A tensor's address is the BLAKE3 of its data region only; dtype, shape and byte order are bound by the file's canonical skeleton, not by the tensor's name. Ranged checks use per-tensor piece tables over 1 MiB, not Bao 1 KiB chunks. Byte-exact rebuilding of a file from tensor addresses, Xet and BitTorrent aliases, and a dedup ratio are not established. | `docs/uor-addresses.md`; audit, UOR index note |
| G4 | No one can publish or sign their own release. Writes answer `401`. Signatures are this repository's workflow witnessing Hugging Face's bytes, not a publisher's. | audit gap 4 |
| G5 | Bytes and discovery still depend on a few operators. 269 of 409 releases have a ModelScope copy (one host, resolved by branch), 13 an IPFS copy (one pinning provider). The index is built by one workflow and served from one server, whose disk reached 99% on 2026-11-30. | `sources/holders.json` (HK-56); `TEMPLATE-VERIFICATION.md`, HK-57 |
| G6 | No quantization lineage. GGUF Q4, MLX 4-bit and NVFP4 builds are unrelated repositories; nothing links a quant's tensors to its source, or says whether that link was reproduced. | audit gap 5 |
| G7 | Personal stashes are not sources. A local GGUF cannot be announced and found by another client. | audit, V6 |
| G8 | Untested at scale and under attack. Corrupted bytes from a source and a corrupted cache are tested; truncation, reordered shards, a tensor under the wrong name, a replayed revision, a forged signature and a hostile header have no test. No run has measured 10 GB or 500 GB models, 100 or 1,000 clients, resume, or verification cost per GB against Hugging Face. | `tests/runner/serve.mjs`; not run |
| G10 | An older signed index is accepted. The runner and edge check the index root's Sigstore signature but not its age, so a source replaying an older, validly signed root would be believed. | `edge/edge.mjs` `openIndex`; `tests/runner/adversarial.mjs`, 2026-11-30 |
| G9 | Surface gaps. Collections, papers, likes, user and org pages answer `401`; commit history is shortened; `/v2/` (Ollama) and `/mcp` are gone; the swarm catalog and most model pages answer `404`; uploads and Xet transfer are absent. | audit gaps 6 to 9 |

What the Lean theorem covers today, exactly: HK-10, "Received bytes are
delivered exactly when their digest and size equal the expected digest and
size", proved for every input to the kernel's accept rule, with HK-48 and HK-49
putting an addressed file on the BLAKE3 axis and every declared tensor under
it. It does not cover the hashing code that produces the digest, the runner
carrying out the kernel's answer, or a byte range smaller than a file.

## Phase 1: make every byte checked, by default, at scale

Goal: a user who changes one endpoint gets only checked bytes, for the models
people actually load.

1. **Stream checked bytes.** As decided below, the runner sends each piece as soon as its piece
   hash matches, rather than the whole file after its file hash. This extends
   HK-10 from a file to a piece, so it is a kernel change with its own theorem
   and must say what a client holds if a later piece fails. It removes the
   timeout in G1 and the memory cost of large files.
2. **Ship the runner as the default.** #74 (HK-58, one command) merged; the
   `curl gethologram.ai` guide names the runner, which is a model change under
   HK-30 and HK-33.
3. **Address the models people load.** Every file the signed index lists, then
   the 100 most-downloaded models, the four drill families and their GGUF, MLX
   and NVFP4 variants. Each release record carries its file and tensor
   addresses.
4. **Settle and publish the addressing spec.** Decide G3's open points (below),
   write the spec as a standalone document with test vectors, and have the
   Python verifier (`web/uor-verify.py`) and the JavaScript runner pass the
   same vectors as two implementations.
5. **The adversarial suite.** One test per case in G8, each naming the check
   that rejects it, run in CI against the runner, and an index root refused
   when it is older than the one the runner last accepted (G10).
6. **The benchmark.** Time to first byte, throughput, verification cost per GB,
   memory and resume, at 100 MB, 10 GB and a sharded 500 GB model, against
   Hugging Face from the same machine.

Exit: unchanged Hugging Face client code downloads and loads ten popular
models through the runner with outputs matching Hugging Face's; every
adversarial case is rejected with its check named; one tensor range is fetched
and verified without its file; loading works with Hugging Face unreachable for
addressed models held elsewhere.

## Phase 2: independence from Hugging Face

Goal: a release's origin and bytes no longer need Hugging Face or any one host.

1. **Publisher-signed revision roots.** A release root (BLAKE3 over its file
   addresses, config, tokenizer and card) signed by its publisher; any client
   checks it with no server. The page and the runner show who signed (V1, V8).
2. **Publish without Hugging Face.** A command that addresses a local model,
   signs its root, and adds it to the index; a model never on Hugging Face is
   published, found and loaded.
3. **Aliases as attestations.** Each file's LFS SHA-256, git blob id, Xet hash
   and BitTorrent v1 and v2 hashes, cross-checked once against its BLAKE3 and
   recorded, so any of those networks can serve it.
4. **Sources by address.** IPFS pins beyond one provider, Pirate Face and
   BitTorrent v2 swarms, plain mirrors and S3, all untrusted and ranked by
   measured speed and failures; the swarm catalog published (G9).
5. **Personal stashes.** The runner announces what its cache holds by address,
   and another client finds and fetches it (V6).
6. **An index nobody owns alone.** The signed index and site mirrored on IPFS
   from more than one node, more than one signer, and the server's capacity
   raised or replaced (G5).

Exit: a model never on Hugging Face is published, signed, found and loaded; a
local GGUF on one machine is announced, found by another client and loaded
after hash and signature checks.

## Phase 3: survive a shutdown

Goal: the vision's threat, answered and shown.

1. **Derivation records.** A quant's tensors linked to their source tensors and
   the transform, signed by whoever made the quant, marked reproduced when the
   hub reran the transform and matched, claimed otherwise (V7, V8).
2. **The shutdown drill.** The four families in GGUF Q4, MLX 4-bit and NVFP4,
   mirrored; Hugging Face blocked at the network; each found, verified and
   loaded from another source, with card, license and lineage (V5).
3. **Dedup measured.** The share of identical tensors across real model
   families, reported per family.
4. **The rest of the surface.** Commit history, collections, likes and model
   pages for every listed model; an OCI endpoint for Ollama; datasets; uploads
   once publishing exists. Each gated model keeps its access terms.

Exit: the drill passes for all four families in all three formats with Hugging
Face unreachable.

## Decided for Phase 1 (2026-11-30)

| Decision | Chosen | Why |
| --- | --- | --- |
| Streaming | Yes. An addressed file is sent piece by piece, each only after its piece hash matches, and a failed piece is fetched again from another source. A file with only a whole-file hash is streamed except its final piece, which is sent only when the whole file's hash matches; otherwise the connection is cut, so no client ever holds a complete file with the wrong hash. | The 10-second client timeout ends for every file, not only addressed ones, and the guarantee a client relies on (a complete file is the right file) is kept. |
| Tensor address | The BLAKE3 of the tensor's data, as now; dtype, shape and byte order stay bound by the file's canonical skeleton, the manifest. | No address changes; identical data deduplicates; it is uor-addr's leaf, so the hub stays one number with upstream. |
| Range checks | The 1 MiB piece tables, as now (HK-43, HK-44). | They exist and are tested, and they already check one tensor or one piece from a ranged read. Bao's 1 KiB chunks can follow if a smaller unit is needed. |

## Owner decisions, NOT_ESTABLISHED until decided

| Decision | Why it matters |
| --- | --- |
| Who may sign a release, and how a publisher's identity is bound to a namespace | Phase 2 rests on it |
| Who may sign a derivation, and what "reproduced" requires | Phase 3 item 1 |
| Where the hub runs beyond one server, and who else holds the index's signing role | G5 |
| Whether automatic garbage collection on the IPFS node is acceptable for everything it holds | #75 runs it after every publish |
| How gated and licensed models are mirrored without stripping their terms | The drill and any swarm source |
