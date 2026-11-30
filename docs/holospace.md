# The kernel in a holospace (HK-55)

The hub's page (`web/hub.mjs`) no longer runs its kernel itself. It opens the
kernel in a holospace, the Prism-native container the holospace library
provides, and asks it for screens and decisions the way it asked before:
`dispatch(bytes)` in, bytes out.

## What the holospace adds

- **Judgement before anything runs.** The holospace kernel checks the holo's
  seal, members and provenance and replays every acceptance example. A holo
  it does not call `verified` is refused, and the page says so.
- **Isolation.** The kernel runs as a container in a worker of its own, under
  the holospace's memory, time and storage limits. It never runs in the page:
  `HK-55` fails if anything falls back to `h.run`.
- **Content addressing.** The holo's verdict (a receipt) and its guest are
  kept in the holospace store under the holo's BLAKE3 label. A return visit
  finds both by that label: it does not replay the examples or provision the
  guest again.

Measured on the published build through a local gateway, headless Chrome,
before this change used a contained kernel: first visit 544 ms to a drawn
home screen, return visit 222 ms with the receipt used.

## What it needs

The holospace runs a kernel as a container only if the holo is a v5 or v6
UORC archive. `prismpm --project app verify` in the SDK image this repository
pins writes a holo v4, so the page loads `app/holospace.holo`, a holo v6 built
from the same model (`app/`) by prism-code 0.11.8. The v4 holo stays at
`app/app.holo` for the proof page, the edge and the runner, which read it with
the vendored prism-code 0.2.0.

The library is the holospace-shell release `web/holospace.lock.json` pins,
committed under `web/holospace/<first 12 of its commit>/`; `HK-55` holds every
file to the size and SHA-256 there.

## Where the site is served from

GitHub Pages no longer serves the site. `pages.yml`'s artifact is published on
IPFS, pinned by the `hub-ipfs` node on the server and on Filebase, under the
IPNS name `k51qzi5uqu5dkpoiv0jurj70yzdhkjiley60rli7jaqaxvf30caqtmlm9z2jfk`,
whose key `hub-ipfs` holds. `deploy/caddy/gethologram.ai.caddy` answers every
path the edge and the Spaces do not from `hub-ipfs:8080` under that name
(`hub-ipfs` joins the `twenty_default` network for this), with the site's
`404.html` for a path it does not hold, as Pages gave it. A new build goes live
by publishing its CID under the name; the route record does not change.
`HK-30` and `HK-33` now hold the apex to that upstream in place of Pages: both
failed against the new route record before they were updated, which is their
planted-defect evidence for this change.

## Gate evidence

| Planted defect | Command | Diagnostic | Restored |
| --- | --- | --- | --- |
| `web/hub.mjs` falls back to `h.run(opened)` when `h.contain` fails | `cargo test --locked -p repo-conformance --test apex apex_hk_55` | `the kernel must never run in the page: nothing may fall back to h.run` | passes |
| one byte appended to `web/holospace/d92bc5908c87/kernels/kernel.json` | same | `kernels/kernel.json is not the size the lock pins` | passes |

## prism-code cannot prove this model

Built with prism-code 0.11.8 on 2026-11-29 (Lean `v4.32.2`, the lock it
accepts), the model's 33 theorems came back 1 proved and 32
`proof.rejected ... no proof found (Map maximum size exceeded)` after 11 hours:
prism-code's JavaScript prover outgrows the largest map JavaScript allows on
the hub's decision proofs. The SDK image proves them with Lean. So the holo v6
this change needs has to come from an SDK image that writes one (PrismPM has
since `a839904bc`); until `prismpm.lock` names such an image, the `pages.yml`
step that builds it fails, and `web/hub.mjs` has no contained kernel to open.

## Open owner actions

- **The SDK boundary.** `AGENTS.md` says to use PrismPM only through the SDK
  image in `prismpm.lock`. That image (`ghcr.io/uor-foundation/...`) cannot be
  pulled while the UOR Foundation organization on GitHub is down, and it
  writes a holo v4 in any case. The holo v6 here was built with prism-code
  0.11.8 from npm, which requires Lean `v4.32.2`. Decided 2026-11-30: `app/`
  stays on `v4.32.1`, the toolchain the pinned SDK accepts, so the kernel is
  proved by the SDK on every change. The holo v6 waits for an SDK image that
  writes one (PrismPM since `a839904bc`); prism-code could not prove this model
  in any case.
- **One kernel.** prism-code 0.11.8 keeps every export the hub imports from
  the vendored 0.2.0 and reads a holo v4 or v6, so moving the vendored copy
  forward would let the proof page, the edge and the runner read the same
  holo v6, and `app/app.holo` could go.
- **The proof page's frame** loads from `uor-foundation.github.io`, which is
  down; the page works without it.
