# One repository for gethologram.ai

Decided 2026-11-30: `Hologram-Technologies/hub` is the single repository behind
gethologram.ai. It already answers every path (`docs/cutover.md`).

| Repository | State | What it held | Where it went |
| --- | --- | --- | --- |
| `hologram-website` | archived 2026-11-30 | the site before 2026-09, then `public/benches/` | nothing live; `/benches/` answers 404 |
| `hologram-website-old-` | archived 2026-11-30 | an earlier site, untouched since 2026-03 | nothing live |
| `hologram-live` | archived 2026-11-30, after this change lands | `apps/model-hub` (retired 2026-11-16), the `hologram` CLI and daemon, the desktop app, iroh cluster replication | see below |

## What hologram-live still gave this repository

One thing: `sources/holders.json`, which its daily build wrote on 2026-11-16
from a server that no longer runs. `tools/holders.mjs` now writes that record
here, by comparing each host's hashes with Hugging Face's, and a weekly
workflow proposes it (HK-56). Nothing else here reads from hologram-live.

## What freezes with it

Archiving makes a repository read-only; it deletes nothing and can be undone.
Frozen with it: 5 open pull requests (#237 core-Wasm, #229 view transport,
#226 to #228 cluster membership) and 13 open issues.

The iroh replication work (verified, resumable object transfer between nodes)
is the closest existing code to holders connecting directly. It stays readable
in the archive for whoever builds peer-to-peer transfer here.
