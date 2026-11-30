# Hugging Face parity and self-verification audit

Measured 2026-11-30 against https://gethologram.ai with `huggingface_hub` 1.17.0,
transformers 5.12.1, Node 22.21.0, from one Windows machine. Every line below is
an observation with its command, not a claim this repository registers;
`CONFORMANCE.md` stays the only source for those (R1, R2).

## Verdict

The hub is a faithful drop-in for reading, and every tensor it addresses is
self-verifying under its UOR BLAKE3 address. The gaps are not correctness; they
are reach. Ten models carry tensor addresses, the public edge hands large files
to huggingface.co rather than carrying them, and nothing yet lets a model that
was never on Hugging Face be published, signed and found.

## What works, measured

| Check | Result | How |
| --- | --- | --- |
| Drop-in read surface | 32 of 32 observations equal huggingface.co | `tests/edge/observe.py` twice, `tests/edge/compare.py` |
| Wider `HfApi` surface | 15 of 22 calls equal (gaps below) | `breadth.py`, the 22 calls in the appendix |
| Per-tensor self-verification | gpt2 `model.safetensors`: 160 of 160 tensors match | `python -I web/uor-verify.py openai-community/gpt2 <snapshot> --fast` |
| Tamper detection | one flipped byte at offset 5,014,291: tensor `h.1.attn.c_attn.weight` named, file refused, exit 1 | same verifier on the altered copy |
| Local runner | torrent 10, uor 9, discover 5, kernel 9, check 11, snapshot 5, serve 14 checks pass | `node tests/runner/<t>.mjs [app.holo]` |
| transformers load | Qwen3-0.6B loads and generates "The capital of France is Paris." | `speed.py` with `HF_ENDPOINT=https://gethologram.ai` |
| Throughput | no gain: both endpoints deliver the 1.5 GB file from huggingface.co (5 MB/s direct; the run through the edge was slower, about 2 MB/s, which is network variance on the same origin) | `speed.py`, cold cache each |

The UOR index (`data/uor/root.json`, format `hologram.hub.uor/v3`): addresser
`uor-addr` 0.4.0, realizations `gguf` and `safetensors`, tensor address = BLAKE3
of the tensor's raw bytes as uor-addr's canonical-form leaf, piece tables for
tensors over 1 MiB (HK-44), so one tensor or one piece is checked from a ranged
read without the file.

## Gaps, ranked by how many users each blocks

1. **Self-verification is opt-in on the public path.** `/resolve` for a large
   file answers `302` to `huggingface.co/.../resolve/<commit>/...`. The edge
   never sees the bytes (HK-03), and a stock client checks no BLAKE3. Only
   `uor-verify.py` or the local runner enforce the tensor addresses. `web/agent.txt`
   tells readers to check SHA-256 and git blob ids, not the UOR address.
2. **Addressing covers 10 models.** `counts`: 10 models, 29 files, 10,913
   tensors, 8 unaddressed. The signed index holds 459 records. Everything else
   passes through, trusted only by Hugging Face's own hashes, which is the same
   trust root Pirate Face has.
3. **Bytes still depend on Hugging Face.** Of 404 repos in `sources/holders.json`,
   239 have a ModelScope copy (one central host, resolved by branch `master`, not
   a pinned commit) and 13 an IPFS copy (all via one pinning provider,
   `ipfs.filebase.io`). `/via/hippius` answers 404. The file was last written
   2026-11-16 by hologram-live's retired daily build; since 2026-11-30
   `tools/holders.mjs` writes it here (HK-56): 273 of 409 releases with a
   second source, 269 on ModelScope and 13 on IPFS.
4. **No publishing, no publisher signatures.** Writes answer 401; there are no
   accounts. Signatures are this repository's workflow witnessing Hugging Face
   bytes (Sigstore), not a publisher signing its own release. A model never on
   Hugging Face cannot enter the hub.
5. **No quantization lineage.** GGUF Q4, MLX 4-bit and NVFP4 builds are separate
   repos with no derivation record linking their tensors to the source model's
   addresses. `HOLOGRAMTECH/q-bitnet-2b-b3/tokenizer.gguf` fails addressing
   (`InvalidGguf`); two qint8 ONNX files fail on typed field 4.
6. **Hub API surface missing.** 401 for collections, papers, user overview,
   organization members, likes. `list_repo_commits` returns 1 commit where
   Hugging Face returns 3. `inferenceProviderMapping` is `None` where Hugging
   Face returns `[]`.
7. **Retired surfaces with no replacement.** `/v2/` (OCI, `ollama pull`),
   `/mcp`, `/openapi.json`, `/llms.txt`, `/benches/` all 404.
8. **Swarm catalog not published.** `data/swarm/catalog/root.json` answers 404
   on the live site, so the browse page's Pirate Face rows cannot load; the
   runner's live `/api/swarm/*` search works without it.
9. **Browser model pages.** `/models/Qwen/Qwen2.5-0.5B/` answers 404 although
   the API serves that model; pages exist only for indexed models.

## Against Pirate Face

| Axis | Hologram hub | Pirate Face |
| --- | --- | --- |
| Verification unit | each tensor, and each 1 MiB+ piece, by BLAKE3 | each file, by SHA-256 |
| Trust root | signed index root (Sigstore), Lean-proved kernel decides delivery | Hugging Face's recorded hash |
| Partial loading | one tensor checked from a ranged read | whole file, or torrent piece against a swarm-supplied infohash |
| Formal guarantee | HK rules are Lean theorems over every input | none |
| Catalog reach | 459 signed records, 10 addressed | 669k listed, about 26k with a magnet |
| Bytes off Hugging Face | 13 IPFS, 239 ModelScope | a P2P swarm with seeders |
| Publisher signatures | none (witness only) | none |

Hologram wins on what a byte proves; Pirate Face wins on where bytes live and
how many models are listed. The runner already takes Pirate Face as an untrusted
fourth source (HK-04, HK-19), so its reach becomes ours exactly where we hold an
address. Closing gap 2 is what turns Pirate Face's swarm into Hologram's.

## Close first

1. Make verification the default: ship the runner as a one-line install
   (`HF_ENDPOINT=http://127.0.0.1:8788`), so every tensor is checked on every
   read without the user asking.
2. Address every file the index lists, then the most-downloaded models, by
   uor-addr; publish per-tensor piece tables.
3. Name bytes by UOR address across sources: regenerate `sources/holders.json`
   here, add IPFS pins beyond one provider, and let any swarm (Pirate Face,
   BitTorrent v2, iroh) serve a tensor that the signed index addresses.
4. Publisher-signed releases and publishing without Hugging Face.
5. Derivation records from a quantized tensor to its source tensors.

## Vision traceability (Voorhees)

| Requirement | Status |
| --- | --- |
| V1 signed models | witness signatures only; publisher signing missing (gap 4) |
| V2 hosted anywhere, admitted by hash | done in the runner and verifier for addressed files |
| V3 organize without one operator | signed index is static and checkable; still built and hosted by one workflow |
| V4 connect to holders | runner reaches HF, ModelScope, IPFS, Pirate Face swarm |
| V5 survive Hugging Face shutdown | addressed files: yes where a second source holds them (13 IPFS); others: no |
| V6 personal stashes as sources | missing |
| V7 quantized variants first-class | missing (gap 5) |
| V8 explicit trust in the client | page shows Verified, Witnessed, signature checks (HK-25, HK-54) |

## Appendix: wider surface calls

`model_info`, `list_repo_refs`, `list_repo_commits`, `list_repo_tree`,
`get_safetensors_metadata`, `get_paths_info`, `list_models` by author and by
pipeline, `model_info(expand=cardData)`, `list_datasets`, `dataset_info`,
`list_spaces`, `list_collections`, `get_repo_discussions`, `list_papers`,
`list_liked_repos`, `get_user_overview`, `list_organization_members`, a GGUF
`get_paths_info`, `inferenceProviderMapping`, anonymous `create_repo`, and one
call with a bad argument that failed identically on both.
