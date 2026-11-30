# Publishing this repository as gethologram.ai

Decided 2026-11-16: one domain. Every name a tool has been given keeps
working: `HF_ENDPOINT=https://gethologram.ai`, `ollama pull
gethologram.ai/...`, the MCP address, the agent page. The VPS's front Caddy
stays the only thing the apex points at, and it sends path groups to this
repository's runners one at a time, while the rest keeps answering from
`Hologram-Technologies/hologram-live` until it moves. DNS does not change.

This replaces the plan of 2026-11-14, which moved the apex to this
repository's GitHub Pages site and the running hub to `api.gethologram.ai`.
That plan was sound about Pages (below), but it changed every published name
at once. Any client still configured with the old name would have broken on
the day the record changed. Here no client has to change anything.

## Why Pages cannot be the apex

Measured 2026-11-14 with `huggingface_hub` 1.17.0 against a host that serves
bytes and sets nothing else, as GitHub Pages does: `hf_hub_download` fails with
`LocalEntryNotFoundError`, because the resolve answer carries no
`X-Repo-Commit`; a POST answers 405; and Pages sends `Vary: Accept-Encoding`
only, so the agent page the apex serves to `Accept: text/plain` cannot come
from it. The apex has to be a server that answers HTTP. It already is one.

## The api name

`app/tools/site_spec.py` names `api.gethologram.ai` as the endpoint (`API_HOST`),
and every command, link and endpoint the site prints is built from it. The name
does not resolve: measured 2026-11-16, `nslookup` answers "Non-existent
domain" (TEMPLATE-VERIFICATION.md has the screens it leaves dead). Under one
domain it becomes an alias, not a separate service. It is one `A api
217.216.66.62` record at Key-Systems and `api.gethologram.ai` added to the
site block's name line in the front Caddyfile. Caddy issues the certificate
itself, and the name then answers exactly what the apex answers. `API_HOST`
moves to the apex in the model when the site does (step 3), so the alias is
then only kept for whoever copied a command in between.

## Where each path is answered

Since the cutover of 2026-11-16, every path is answered by this repository.
`deploy/caddy/gethologram.ai.caddy` is the site block exactly as it runs, and
HK-30 checks that it proxies only to this repository's edge, Spaces and site,
and that every command the site prints reaches one of them.

| Paths | Answered by |
| --- | --- |
| `/{repo}/resolve/…`, `/api/models…` | the edge (`edge/`, `deploy/edge/`) |
| `/via/<source>/{repo}/resolve/…` and `/via/<source>/api/…` (all but `SHA256SUMS`) | the edge |
| `/spaces/<id>/`, `/kit/…`, a Space's `/tokens.css` | the Spaces (`deploy/spaces/`, HK-27) |
| `/api/v1/objects/sha256:<hex>` | the object store, in the Spaces release (HK-28) |
| `/<owner>/<name>` from a browser | a redirect to `/models/<owner>/<name>/` |
| everything else | this repository's site, from IPFS through Caddy, as main last built it (below) |

Retired with hologram-live, and answered by nothing: `/v2/` (OCI, Ollama),
`/mcp`, sign-in and `/api/account/*`, the registry screen, the old docs, the
agent page, `llms.txt`, `/openapi.json`, blake3 object addresses, `/_*`,
`/archive.json` and `/pins.json`.

## How a build reaches the domain

Every path the edge and the Spaces do not answer is this repository's site on
IPFS, under the IPNS name the route record serves, whose key the server's
`hub-ipfs` node holds. Since 2026-11-30 nothing is published there by hand
(HK-57):

1. `pages.yml`, on main only, writes `site-manifest.json` at the site's root:
   every other file with its size and SHA-256 (`tools/site-manifest.mjs`), and
   deploys the site to Pages.
2. `deploy/ipfs/publish-site.sh` runs on the server every 15 minutes. It takes
   the list from main's Pages site, fetches only the files whose hash it does
   not already hold, refuses the whole build if any file is not the size and
   SHA-256 listed or a path leaves the site, builds the directory in IPFS from
   the list alone, pins it and publishes it under the name. The previous root
   is unpinned once the new one is published.

A refused or failed run leaves the domain on the build it already serves.
Rolling back is publishing an earlier root:
`docker exec hub-ipfs ipfs name publish --key=gethologram /ipfs/<root>`.

## The order

1. Done: the edge answers the Hugging Face dialect. A Hugging Face client
   sees no difference against huggingface.co (`tests/edge/observe.py`, 14 of
   14, measured on the public name).
2. Done: `/via/<source>/` to the edge, all but `SHA256SUMS`.
3. The site: Caddy serves this repository's built `web/` at the apex for
   browsers. The docs, the agent page, `llms.txt` and `/openapi.json` move
   here with the checks that keep them honest (`bind`, `conformance` and
   `stress` in hologram-live's `apps/model-hub/web/qa/openapi/`).
4. A product decision for each surface this repository has no answer for,
   each one of: move it here, keep it as a service whose configuration lives
   here, or retire it. The surfaces are the OCI registry, MCP, accounts and
   buckets, the object API, Spaces, the archive and the pins, and
   `SHA256SUMS` under `/via/`.
5. The VPS configuration for every path the apex answers lives in `deploy/`.
   This repository's index reads its holders from `sources/holders.json`, not
   from gethologram.ai at build time (HK-29).
6. `apps/model-hub` in hologram-live is retired once the conformance suite,
   run from here, passes every path with nothing answered by its code.

## Rollback

The apply kept the previous Caddyfile beside it
(`/root/twenty/Caddyfile.bak-<time>-cutover`). hologram-live's services were
stopped, not removed, and their cron lines commented out. Restoring that file,
`caddy reload`, `docker compose start` in `/root/hub` and uncommenting the cron
lines puts the old answers back.
