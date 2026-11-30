# Can Pirate Face be an additional source?

Yes in the kernel, no in the edge, and yes properly in the local runner that
does not exist yet. Those three answers are not a hedge; they are three
different questions that the word "source" runs together.

The kernel has exactly one free source slot and adding Pirate Face to it costs
nothing — no new theorem, no new vector, not one byte of the request. The edge
cannot use it, because nothing Pirate Face serves over HTTP is bytes it holds:
measured below, its web seed for a live model is a redirect back to
huggingface.co. A torrent is not a redirect target, and no honest arrangement
makes it one. The local runner could use it properly, and that is the only
place the swarm's integrity property can be collected.

So the recommendation is not the torrent at all. It is the part of Pirate Face
that is already HTTP, already free, and already correct: its per-file SHA-256
records. The hub has no content address for 15 of the 26 files in its own
`openai-community/gpt2` record. Pirate Face has one for every file, and I
checked two of them against the bytes myself today. Take the hashes now, take
the bytes later.

Research measured 2026-11-14 UTC against <https://pirateface.co> and
<https://hologram-technologies.github.io/hub/>; the web-seed probes carry the
stamp `2026-11-13T23:59Z`. `docs/comparison-pirateface.md` is the prior art and
is not repeated here. Repository claims cite files in this tree.

## The two hard constraints, established

### Four slots, one free

`app/tools/gen_kernel.py:25` fixes the resolve request at 104 bytes: eight
header bytes, then `8..23` as four sources by four fields each (`holds`,
`healthy`, `vetted`, `failed`), then forty bytes of requested revision and forty
of the release's commit. The pin at byte 7 is `0` for none and `1..4` for a
slot. The answer's second byte is the chosen slot, with `4` meaning none.

`edge/edge.mjs:24` names three: `huggingface.co`, `modelscope.cn`, `ipfs`.
`edge/edge.mjs:231` then pushes a fourth slot with every field zero. So the
count is four, three are taken, and exactly one is free.

Filling it costs: one entry in that array, one `[label, kind]` pair in
`app/tools/site_spec.py:321` so the Verify button offers it, and a `sources[]`
entry of that kind in the index record. The kernel does not change. The proofs
do not change. The vectors do not change. `/via/pirateface` already works —
`edge/edge.mjs:232` turns an unknown name into pin `5`, which the kernel answers
`answerUnknownSource` (15, HTTP 404), and a known one into its slot.

A fifth source is a different proposition. `gen_kernel.py` unrolls everything
over `range(4)` by hand, so a fifth regenerates `eligible0..4`, `usable0..4`,
`select`, `pinnedHolds` and `encodeSlot`; moves the request to 108 bytes;
changes the sentinel for "no source" from `4` to `5` in every response and
therefore in every pinned conformance vector; widens operation 4 (verdict) from
five bytes to six, which `web/hub.mjs:1068` currently builds with a hard
`slice(0, 5)`; and re-proves `Vetted`, `Sound`, `Pin` and `Healthy` in Lean,
each of which names the four slots explicitly in its `breaks` definition. It
also moves the 104 in `README.md:28` and the docs screen. That is a day's work
and a fresh proof run, against zero for the fourth.

So: one free slot, and the cost of the fifth is the reason to spend the fourth
carefully.

### A torrent is not a redirect target, and the web seed does not rescue it

`edge/edge.mjs:247` builds the redirect as
`held.sources.find(x => x.kind === source).resolve + path`. A source is a URL
prefix that a `huggingface_hub` client will follow with `Range`. A magnet has no
such prefix. `huggingface_hub` will not open a `magnet:` URI, and no `302` can
make it.

The obvious rescue is BEP-19: Pirate Face's magnets carry a web seed, and a web
seed is plain HTTP. Measured on `Qwen/Qwen3.8-27B` today, the magnet's
`ws=https://pirateface.co/api/ws/Qwen/Qwen3.8-27B/1d4bf0f2…/`. Requesting
`config.json` under that prefix returns `302` to
`http://187.127.110.248:8787/api/ws/…` — a volunteer's residential IP, over
plaintext HTTP, on port 8787, the same address on three consecutive calls.
Following that one hop returns, from `BaseHTTP/0.6 Python/3.12.3`, another
`302`:

    Location: https://huggingface.co/Qwen/Qwen3.8-27B/resolve/1d4bf0f2…/config.json

The same for `model-00001-of-00018.safetensors`, a 3 GB weight file. Zero bytes
came from the swarm. The web seed for this model, today, is a redirect shim back
to Hugging Face.

That single measurement decides more than it looks. It means the hub cannot put
Pirate Face in the free slot as an HTTP source and call it failover, because
with Hugging Face drained the redirect chain ends at the host that is down. It
would be a source that looks live in the index, passes `holds`, passes
`healthy`, and silently returns the hub to the origin it was failing away from.
That is worse than having no fourth source, because `HK-07` would prefer it.

One model, one moment, one file pair: I did not sample the catalog, and a web
seed that serves real bytes may exist elsewhere. But the architecture is visible
in the response, and the fix for it is not in the edge.

## What a Pirate Face source could and could not let this hub claim

Could: that a client which downloaded over BitTorrent verified every piece it
received against the infohash, and that the assembled file's SHA-256 is the one
the hub's record names. The first is BitTorrent's, automatic and strong. The
second is `HK-10`, already proved, and it is what turns "these bytes hash to
something" into "these bytes are the file".

Could not: anything about provenance. An infohash binds bytes to a torrent. Only
a recorded SHA-256 binds the torrent to a Hugging Face release, and that number
comes from Pirate Face's host. Nothing outside that host signs it. Its
`/api/provenance` chain reported `ok: true`, `count: 51475`, tip
`35de72094a4efbeb…`, one fork at sequence 631 — measured today, consistent with
itself and signed by nobody. A hash chain served by its own writer proves
internal consistency and no more.

This is where the kernel's existing vocabulary turns out to fit exactly.
`ref_eligible` in `gen_kernel.py:57` is
`holds == 1 and failed == 0 and (runner == 1 or vetted == 1)`. An unvetted
source is already, by construction, usable by the local runner and never by the
edge — and `HK-04` proves the edge half for every input. A BitTorrent source is
precisely a source the edge must not touch and the local runner may. The kernel
already has the bit. Nobody has to invent it.

The honest caveat: `vetted` would then be carrying two meanings, "we trust this
operator" and "this is reachable over HTTP". That works and it is proved, but it
is a semantic overload, and a later `http` bit per source would cost the 104 to
108 move described above. Overload it now, split it when the local runner ships.

## Six integrations, assessed

### A. Pirate Face as a fourth HTTP source in the edge

What a user gets: with `DRAIN=huggingface.co`, a redirect to Pirate Face instead
of a 503.

Fit: no new claim. Slot 3, `vetted: 1`, a `resolve` prefix in the record.

Where it runs: the edge.

Kill it. Measured above, the `resolve` prefix would be
`https://pirateface.co/api/ws/<repo>/<revision>/`, which redirects to a
volunteer which redirects to huggingface.co. It fails the exact scenario it
would be added for, and it fails it invisibly. It also costs the one free slot,
which is the expensive part. Reject on evidence, not on principle.

### B. WebTorrent in the browser, behind the Verify button

What a user gets: the page's Verify button fetches a copy from the swarm and
hashes it, so verification does not depend on any HTTP mirror.

Fit: none needed. `web/hub.mjs:1039` already fetches, hashes with
`crypto.subtle`, and asks the kernel. A WebTorrent source would be another
entry in `results`.

Where it runs: the browser.

Kill it. A browser peer speaks WebRTC and needs a `wss://` tracker to find
others. Pirate Face's magnet, measured today, carries
`tr=udp://tracker.pirateface.co:6969/announce` and
`tr=http://tracker.pirateface.co:6969/announce` and nothing else. There is no
WebRTC tracker, and the swarm's peers are conventional clients a browser cannot
dial. The page would spin and find nobody. This becomes possible only if Pirate
Face adds a `wss` tracker and its seeders run WebTorrent-capable clients, which
is a change on their side, not a design choice on ours.

### C. Pirate Face as a byte source for the planned local runner

What a user gets: a model whose Hugging Face repository is gone, downloaded from
the swarm, every piece checked against the infohash, the assembled file checked
against the hub's record before it enters the Hugging Face cache.

Fit: no new claim, as argued above — slot 3 with `vetted: 0`, and `HK-04` plus
the eligibility rule already confine it to the local runner. `HK-10` already
covers the accept step.

Where it runs: the local runner. Which does not exist. `README.md:9` says no
runner is deployed; `docs/brief.md:87` describes it as a Rust binary with redb
and QUIC, unstarted.

Cost: a BitTorrent client in the runner, disk for the whole repository rather
than the file asked for, and minutes rather than milliseconds to first byte.
Torrents are per-repository, so `from_pretrained` of one config file would pull
a model unless the client does selective-file download, which qBittorrent and
libtorrent do and which the runner would have to drive.

This is right, and it is the real answer to "can Pirate Face be a source". It
is also gated behind the largest unbuilt thing in the repository. Keep it as the
destination, do not start here.

### D. Pirate Face's per-file hashes as a second witness in the index

What a user gets: a content address for files that have none today, and a hub
that can say two independent parties name the same bytes rather than one.

Measured today on `openai-community/gpt2`, a model this hub witnesses:

- `https://pirateface.co/api/torrents?repo=openai-community/gpt2` returns
  `revision: 607a30d783dfa663caf39e06633721c8d4cfcd7e` — the same revision the
  hub's published record names.
- The hub's record holds 26 files. Eleven carry a SHA-256; the other fifteen
  carry only a git blob SHA-1, because the hub copies the address out of Hugging
  Face's LFS pointer and small files have none (`tools/index.mjs`, the `files`
  mapping).
- Pirate Face lists a SHA-256 for 25 files.
- On the eleven both hold, they agree exactly. Zero disagreements.
- I downloaded `config.json` and `merges.txt` from Hugging Face at that revision
  and hashed them: `0daed7749b4f02b8…` and `1ce1664773c50f3e…`, both equal to
  Pirate Face's values.

Read that carefully, because the two halves are worth different amounts.
Agreement on the eleven is weak evidence: both numbers may descend from the same
Hugging Face LFS pointer, so it shows consistency, not independence. The fifteen
are the real finding. Hugging Face publishes no SHA-256 for them, so Pirate Face
hashed bytes to get one, and the two I checked are right. That is a content
address this hub does not have and cannot get from the API it currently asks.

Fit: it needs a new claim, and it should have one. Nothing in the kernel today
says what to do when two witnesses name a file and disagree.

Where it runs: `tools/index.mjs`, at build time, in CI. Nothing at request time.
No latency, no new operator, no new trust at serve time — a disagreement is a
fact recorded in a signed record, not a judgement made live.

Cost in trust: none that is not already explicit. Pirate Face's number is
believed only to the extent that it agrees with one the hub already holds, or
that it fills a gap and is marked as coming from `pirateface.co` on a date, the
same way `observed` already marks another host's download counts.

Cost in operations: one HTTP call per indexed model per build, against an API
that answered in well under a second for every probe today. About 400 calls.

One trap, worth naming because it would break conformance. The second witness
must not be written into `files[].sha256`. `edge/edge.mjs:135` treats a file
with `sha256` as an LFS file, which makes `entry` kind 2, which makes `HK-08`
hand back the SHA-256 ETag instead of the git blob one. Adding addresses to
small files there would change the ETag `huggingface_hub` sees for fifteen of
gpt2's twenty-six files and break the wire the edge tests pin. The witness goes
in a new field.

### E. The hub seeds torrents of what it has witnessed

What a user gets: the three witnessed models stay reachable, and Pirate Face's
swarm gains a seeder whose copy was re-hashed against Hugging Face's address
rather than accepted.

Fit: outside the kernel entirely. No claim, because no decision.

Where it runs: on a machine with disk and uplink that this project does not
have. `README.md:9` records that nothing is deployed.

Kill it for now, and say why plainly: three models is not a contribution, and
the repository has no host. It becomes interesting after D, when the hub has
re-derived addresses worth seeding, and after a runner exists to do the seeding.
The sibling comparison's closing line stands — proofs do not seed files.

### F. A magnet-to-HTTP gateway

What a user gets: a torrent that a `302` can point at.

Where it runs: on somebody's server, holding the bytes.

Kill it. This is exactly the thing Pirate Face already built and that I measured
collapsing back into Hugging Face. Whoever runs it becomes a host the client
must trust for availability, and the one structural thing this hub has — that it
carries no bytes and only ever redirects (`HK-03`, proved) — would have to be
either abandoned or quietly delegated to an operator with no proof obligations
at all. The integrity story survives, because the client still checks the
SHA-256. The independence story does not: a gateway is a single point whose
failure is the failure the swarm existed to avoid.

## Recommendation

Do D now. Keep C as the destination. Do not spend the free slot yet.

D is the only option that delivers something measurable this month, needs
nobody's infrastructure, costs no latency, and strengthens exactly the weakness
the sibling comparison named: a browse page that says VERIFIED for records
nobody re-hashed. After D, that chip can mean something — two witnesses, named,
dated, agreeing — and `tools/facets.mjs:85` can stop setting `addressed`
whenever a record lists any file at all.

It also buys the slot time. The free slot is worth more than any use proposed
here today, and the first thing that genuinely earns it is C, when the local
runner can speak BitTorrent. Spending it on A would burn it on a redirect loop.

### The claim D needs

`HK-17`: *An address with two witnesses is used only when they agree; where
witnesses disagree the file carries no address and is never delivered as
addressed.*

Kernel operation 7, four bytes: `07 | first names an address | second names an
address | the two are equal`. Answers: 1 use the address, 2 use it on one
witness alone and say so, 3 refuse — conflicting addresses.

The condition to prove, in the shape `gen_kernel.py:552` already uses:

    breaksConcur = (uses && (first && second && not equal))
                || (uses && not (first || second))

That is, the kernel never reports an address as usable when both witnesses named
one and the two differed, and never reports one usable when neither named one.
Proved for all sixteen inputs, which is small enough that the planted defect
(flip the equality test) must be caught by the acceptance vectors as well as by
the theorem.

A second claim is worth registering at the same time, because it is what makes
the browse chip honest:

`HK-18`: *A record is called addressed only when every file it lists carries an
address from at least one named witness.*

Today `state: addressed` is set when `record.files.length > 0`. Under `HK-18`
gpt2 is not addressed until D fills its fifteen gaps — which it does, measured.
Register `HK-18` only if the team wants the chip to change meaning; `HK-17` is
the one D requires.

### Files that change

- `tools/index.mjs` — one call to `https://pirateface.co/api/torrents?repo=<repo>`
  per record; require `revision` equality before using anything; write a new
  `witnesses` block, never into `files[].sha256`; bump the record format to
  `hologram.hub.release/v3` so a stale cached record is refetched rather than
  reused (the reuse test at the top of the loop pins the format string).
- `app/tools/gen_kernel.py` — operation 7, its reference implementation in
  `ref_dispatch`, its vectors, and the `Concur` invariant row.
- `app/src/Proofs/Concur.lex.tex` — generated, not written.
- `model/ids.toml` — the `HK-17` row at level `build`.
- `features/suites/kernel.feature` — the scenario, written before the code.
- `crates/conformance/tests/kernel.rs` — the pinned test whose name ends
  `hk_17`.
- `app/tools/site_spec.py` — the docs text for the rule, and the witness line on
  the model page.
- `web/hub.mjs` — draw it.
- `tools/facets.mjs` — a witness count on the browse row.
- `TEMPLATE-VERIFICATION.md` — the planted defect, the failing command, the
  diagnostic, the restored result.
- `README.md` — the claims table.

The edge does not change. `edge/edge.mjs` reads `files[].sha256` and nothing
else about addresses, so leaving the witness out of that field is what keeps the
wire fixed.

### First milestone a person can use

Rebuild the index with the second witness and publish it. Then, on the live
model page for `openai-community/gpt2`, the Verify button offers a file it
cannot offer today.

Right now `web/hub.mjs:1042` filters the tree to files with a 64-hex address,
and for gpt2 that is eleven of twenty-six — the small files are unverifiable in
the browser because the hub has no address for them. After D it is twenty-six,
and the button picks the smallest, which is a few hundred bytes rather than a
few hundred megabytes. Verify stops being a thing you click once out of
curiosity and becomes a thing that finishes before you let go of the mouse.

That is the milestone: one page, one button, a file that was unverifiable
yesterday, and a line under it naming both witnesses and the day each was read.

## What remains unverified

I probed one web seed on one model. The volunteer at `187.127.110.248:8787` may
not be representative, and I did not fetch a `.torrent` and check its piece
hashes against bytes, only that `api/torrents/<infohash>.torrent` returns 28,407
bytes of bencoded data whose announce list matches the magnet.

I did not run a BitTorrent client, so nothing here establishes that Pirate
Face's swarm delivers a model at all. The 113 seeders on `Qwen/Qwen3.8-27B` and
the 6 on `openai-community/gpt2` are its own counters, reported, not measured.

I checked two of the fifteen gap hashes against real bytes. Thirteen are
unchecked, and the cross-check should run over the whole index before `HK-17`
is registered, not after.

The `/api/provenance` chain's internal consistency is its own report
(`ok: true`), not something I recomputed.
