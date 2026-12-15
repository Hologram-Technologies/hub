# This hub against Pirate Face, and against the summary of both

The summary gets the two products roughly the right shape and the wrong
repository. It describes this hub as an inference substrate: content addresses,
lookup tables, O(1) dispatch, portable execution, bit-identical speedups. None
of that is in this repository. This repository runs no models and has no code
path that could. It is a drop-in Hugging Face Hub whose decisions a Lean proof
settles for every possible input, and whose index a reader can check without
trusting the host. The claims the summary makes about execution belong to
`Hologram-Technologies/hologram-compute`, a different repository with its own release
cadence.

The summary also has the inference line backwards. It says Hologram makes
running models fast and private while Pirate Face only keeps files alive. In
fact Pirate Face sells inference today — `pirateface.co/inference`, an
OpenAI-compatible gateway over OpenRouter's catalog — and this hub sells none.

Pirate Face research was done in the browser on 2026-11-13 against
<https://pirateface.co>. Repository claims cite files in this tree.

## The summary's claims, in three piles

**Supported here.** Signed listings: the index root carries a Sigstore keyless
signature from this repository's workflow identity, statement type
`https://hologram.foundation/hub/index/v1`, and the browser checks the bundle
against pinned Fulcio and Rekor roots before drawing a row
(`.github/workflows/pages.yml:192`, `web/sigstore.mjs`, `web/hub.mjs:85`).
Content addressing of metadata: every record and browse shard is named by the
SHA-256 of its bytes in the signed root (`tools/index.mjs`). Formal elements:
sixteen claims, `HK-01` to `HK-16`, each a Lean theorem in `app/src/Proofs/`
with a registered row in `model/ids.toml`, a scenario and a pinned conformance
test; each gate's planted defect and its diagnostic are recorded in
`TEMPLATE-VERIFICATION.md`. External conformance: BLAKE3 for tensor addresses
in the witnessed manifests (`tools/manifest.mjs`), SHA-256 and git blob SHA-1
as the compatibility identities Hugging Face clients need. Roughly 400 listed
artifacts: measured 2026-11-13, the live browse page reads "Models 400" and
"Signed listing".

**Belongs to the neighbouring runtime repository, not here.** Kappa-labels via
UOR-ADDR. Lookup tables for finite-domain and quantized operations. O(1)
dispatch and the speedup claims. Bit-identical results. Portability across CPU,
WASM and bare metal. Fast, private, energy-efficient inference without GPUs.
Every one of these is a statement about an execution engine. Nothing in `app/`,
`edge/`, `tools/` or `web/` executes a model, loads weights into memory, or
dispatches an operation. The only tensor work here is hashing: `tools/manifest.mjs`
streams a safetensors file and records a BLAKE3 address per tensor so a reader
can check bytes. That is accounting, not inference.

**Cannot be established from anything visible here.** The speedup figures and
the bit-identical guarantee: no benchmark in this tree, and `docs/brief.md`
records that the engine's own `BENCHMARKS.md` is mostly v0.5.0 on a shared CI
runner with no end-to-end serving numbers — unverified from here. "Verified
creators": no account system, no publisher identity database, and
`manifests/models.txt` lists three models, all mirrored from Hugging Face and
carrying witness signatures, not publisher ones. "Skills and artifacts": the
catalog is models; the Registry and Apps screens are dated copies of
holohub.io's lists, not this hub's own. "Models adapted and signed for
their inference substrate": nothing here adapts a model for anything.

## What each one is actually for

This hub replaces the Hugging Face Hub's read surface. A user sets
`HF_ENDPOINT` and `huggingface_hub`, `hf`, transformers and llama.cpp keep
working, except that the hub decides which source serves each file and a Lean
proof says what that decision may be (`README.md`, `edge/edge.mjs`). It carries
no model bytes at all: the edge only ever redirects, and only to a vetted
source (`HK-03`, `HK-04`, proved).

Pirate Face keeps weights reachable after a host removes them. It indexes
eligible open-licence models — "Models 669k+" on its browse page, measured — and
for 25,811 of them lists a BitTorrent magnet (homepage counter, measured
2026-11-13, alongside 37,282 reported seeders). It also runs a paid anonymous
inference gateway and a points-and-leaderboard economy for seeding.

The two overlap on one thing only: both index Hugging Face and both want you to
be able to get the bytes when Hugging Face will not give them to you.

## Where trust actually sits

Neither system has escaped Hugging Face as the authority on what the bytes
should be. That is the honest headline, and it applies to both.

Pirate Face records a SHA-256 per weight file where Hugging Face publishes one,
and tells the user to compare it by hand (its FAQ, "What does checksum-verified
mean?"). What it adds mechanically is the magnet: a BitTorrent infohash commits
to the piece hashes, so any client verifies every piece against it while
downloading, without trusting Pirate Face or the peer. That is a strong,
automatic integrity property for the swarm copy. What it does not give is
provenance: the infohash binds the bytes to the torrent, and only the recorded
SHA-256 binds the torrent to a Hugging Face release — a number Pirate Face
serves to you from its own host.

Pirate Face does publish a provenance log, which I had not seen claimed
anywhere. Measured 2026-11-13 at `/api/provenance`: a hash-chained ledger
reporting `ok: true`, `count: 51474`, tip `8207af3bda706c73…`, one fork
recorded at sequence 631, each entry naming a repo, revision, digest, weight
file count, size and witness time. A hash chain served by the host that writes
it proves that the log is internally consistent; it does not stop that host
rewriting the chain, because nothing outside the host signs it. I found no
external signature, no transparency log entry and no third-party witness for
it.

This hub's index root is signed keylessly through Sigstore by the GitHub
workflow that built it, so the signature lands in Rekor, the public
transparency log, and the browser checks the certificate chain, the validity
window at signing, the signed entry timestamp, the envelope signature, the
workflow identity, the subject digest and the statement type before it believes
a row (`web/sigstore.mjs`, tested 2026-11-12 against the real bundle for the
deployed holo). A reader can therefore tell that the listing they hold is the
listing this repository published, without trusting the host serving it. That
is the one structural trust advantage here, and it is real.

It is narrower than it sounds. For the roughly 400 indexed releases, the file
hashes in the record are copied from Hugging Face's tree API, not re-derived
from bytes (`tools/index.mjs`). The signature therefore attests "this is what
Hugging Face said on this date", not "we hashed these bytes". Only the three
models in `manifests/models.txt` are witnessed in the strong sense: downloaded,
re-hashed, refused if a single byte differs from Hugging Face's address, and
signed under `https://hologram.foundation/hub/witness/v1`.

The browse page's "VERIFIED" chip is weaker than its word. It is the label for
`state: addressed`, which `tools/facets.mjs:85` sets whenever the record lists
any file at all. Every card on the live page carries it. The page's per-model
Verify button is the honest one: it fetches the smallest addressed file from
each source, hashes it in the browser, and lets the proved rules judge — a copy
is accepted exactly when its digest and size match (`HK-10`), and the page says
Verified only when at least one source delivered and none sent other bytes
(`HK-13`). Both are proved for every input. The chip on the list is not that.

What each side proves, stated precisely. This hub proves sixteen properties of
its decisions in Lean, including that a missing and a private repository are
answered identically, that the edge never redirects to an unvetted source, that
an incomplete record is never served as whole, and that every filter round-trips
to one query parameter. It tests its wire against `huggingface_hub` and its
gates against planted defects. It measures, and does not assert, another host's
download and like counts, which sit under `observed` with the host and the date
they were read. Pirate Face proves nothing in this sense and does not claim to;
its integrity story is BitTorrent's, which is sound where a magnet exists, plus
checksums it asserts.

## Distribution

This hub redirects and verifies. The kernel picks among four source slots —
huggingface.co, modelscope.cn, IPFS, plus whatever a `/via/<source>` pin names —
refuses any source that does not hold the file or failed verification for it
(`HK-05`), and the edge turns that into an HTTP redirect. Nothing streams
through the hub. The cost is that someone else must be holding the bytes: the
index records which sources do, and for most releases that is still Hugging Face
and ModelScope.

Pirate Face hands out magnets, and a torrent client does the rest against
`tracker.pirateface.co` and the DHT. Its magnets also carry a web seed, and the
web seed points back at Pirate Face: measured on `Qwen/Qwen3.8-27B`,
`ws=https://pirateface.co/api/ws/Qwen/Qwen3.8-27B/1d4bf0f2…/`. Its FAQ says it
does not host model files in any way. Both can be true — a web seed can proxy —
but it means the fallback path for a torrent with no live peers runs through
Pirate Face's own domain, which weakens the independence the magnet is there to
provide.

## Drop-in compatibility

This hub's drop-in is the whole point and is not deployed. `edge/edge.mjs`
answers the Hugging Face read surface, proved to map every kernel answer onto a
status and a named error code (`HK-12`), and `edge/Dockerfile` runs it on any
Node 22 host. `README.md` records that no runner is deployed and that Cloudflare
Workers does not fit, because it will not compile WebAssembly from bytes at run
time. Until someone runs it, `HF_ENDPOINT` points at nothing.

Pirate Face claims a drop-in too: `pip install pirateface`, after which
existing `huggingface_hub` and transformers code pulls from the swarm with no
code changes. I did not install or run it, so that is unverified here. What I
did verify is its terminal surface: `curl https://pirateface.co/s/qwen` returns
plain text, one line per model, with name, size, seed count and magnet, which is
genuinely the simplest agent-facing interface either project offers. It also
publishes agent skills at `/skill.md`, `/heartbeat.md` and `/zk-inference.md`,
written as instructions for a coding agent to follow.

## When Hugging Face is unavailable

This hub has measured it. With `HF_API=off DRAIN=huggingface.co` the edge
answers the listing, model info, the file tree, paths-info, refs, the tag
taxonomy, quicksearch, the single commit it holds and every file request from
the signed index alone, redirecting bytes to ModelScope or IPFS
(`TEMPLATE-VERIFICATION.md`, measured 2026-11-12 against a fourteen-model
index; `huggingface_hub` 2.4.0 matched huggingface.co on all eleven checks that
apply to an indexed model). The limit is blunt: it works for the 400 releases in
the index and for nothing else. `docs/phase1-models.md` measured the earlier
version of this and named it plainly — with Hugging Face off, the hub was a
smaller and laxer service.

Pirate Face survives differently and partially. A magnet keeps working while
peers hold complete copies, which is the strongest answer either project has for
a model that has actually been removed, and its "Rescued" tab exists for exactly
that case. But 25,811 magnets against 669k+ listed models means roughly 96 per
cent of its catalog is a link to Hugging Face and a checksum, both of which go
when Hugging Face goes. Its recorded checksums come from Hugging Face, so no new
ones can be made either.

## Where they are genuinely complementary

Pirate Face has bytes in motion at a scale this hub does not approach, and this
hub has a decision layer and a checkable index that Pirate Face does not have.
Those fit together without either absorbing the other.

A magnet is a well-shaped source record for this kernel. The release record
already carries a `sources` list of kinds, the kernel already refuses an
unvetted source and one that failed verification, and the edge already supports
a `/via/<source>` pin. Adding BitTorrent as a fourth source kind, populated from
Pirate Face's index, would make this hub's failover reach a corpus it cannot
reach today, and the existing proofs would constrain it unchanged. That is the
single highest-value piece of overlap.

In the other direction, Pirate Face's provenance log is the part of it that most
wants an external signature. Signing its tip the way `pages.yml` signs the index
root would turn a self-served hash chain into something a reader can check
without trusting pirateface.co, for the cost of one workflow step.

They do not compete on inference. This hub runs none. Pirate Face's gateway is a
privacy and payment story — an Intel TDX enclave that swaps personal details
before OpenRouter sees a request, paid with a zero-knowledge proof over USDC —
not a claim about faster or local execution. Neither is the runtime the summary
describes.

## Where this repository is weaker, plainly

The index holds about 400 releases against Hugging Face's 3,234,881, measured
2026-11-13. Pirate Face lists 669k+.

Three models are witnessed with re-hashed bytes. Everything else is signed
hearsay from Hugging Face's API.

Nothing is self-published. There is no upload path, no account, no publisher
identity, and the brief's milestone for `hf upload` is unstarted. Every model
here is a mirror.

The inventory in `docs/phase1-models.md` still lists surfaces that are missing
rather than cut: the model card's rendered bytes, per-file human URLs, revision
history, the model tree and base-model relation, the Apps filter, the author
filter, the Datasets filter. `HK-15` made the hub honest about partial answers;
it did not fill them.

The edge is not deployed, so the drop-in claim is tested and not live.

The browse page says "VERIFIED" on cards whose bytes nobody has re-hashed.

And Pirate Face has something this repository has none of: people. 37,282
reported seeders, a leaderboard, a points economy, agent skills, and a community
submitting torrents. Proofs do not seed files.

## One sentence

Pirate Face moves weights at scale and verifies them the way BitTorrent does,
while this repository decides and answers like the Hugging Face Hub and proves
what those decisions may be — so the summary's "complementary, not competing"
verdict is right for the wrong reason: not storage against execution, but
distribution against a checkable, proved control plane that currently has very
little to distribute.
