# holohub.io as a drop-in for huggingface.co

What a client needs from huggingface.co, how agents use it, what holohub.io
answers today, and the order the rest is built in. Measured 2026-12-05 against
huggingface.co, with `huggingface_hub` 1.14.0, from a host with fresh DNS.

## What "drop-in" means here

A client changes one thing, `HF_ENDPOINT=https://holohub.io`, and works
unchanged. That covers every request a client sends to the `HF_ENDPOINT` host.
It does not cover hosts the clients name themselves, which no endpoint setting
moves:

| Host | Used for | Moved by HF_ENDPOINT |
| --- | --- | --- |
| `router.huggingface.co` | inference (`InferenceClient`, OpenAI-compatible `/v1`) | no, hardcoded |
| `cas-server.xethub.hf.co`, `cdn.hf.co` | Xet storage | no; named by the hub's own headers |
| `{sub}.hf.space` | running Spaces | no |
| `datasets-server.huggingface.co` | dataset viewer in `huggingface_hub` | no, hardcoded |
| `datasets-server.<HF_ENDPOINT host>` | `datasets` derives it by rewriting the host | yes: holohub.io needs `datasets-server.holohub.io` |

## The surface, by Hugging Face's own published spec

huggingface.co publishes its API at `/.well-known/openapi.json` (pinned in
`tools/hf-surface/inventory.json`): 379 operations. The kernel's surface table
(`app/tools/site_spec.py`, `SURFACE`, HK-31) names each operation the hub
answers and how: from the signed index, by relaying Hugging Face's answer
unchanged, by the kernel's file decision, or refused as Hugging Face refuses a
client with no token.

| | Operations |
| --- | --- |
| answered | 52 |
| refused as Hugging Face refuses an anonymous client | 18 |
| not answered | 309 |

Of the GET operations not answered, huggingface.co serves about 40 to a
client with no token (users, organizations, collections, papers, daily papers,
docs and its search, blog, kernels, buckets and containers listings, job
hardware, provider mappings, agent harnesses). The rest need an account.

## How agents and libraries use it

- **Every Python library goes through `huggingface_hub`**: `transformers`,
  `diffusers`, `sentence-transformers` and `datasets` download with
  `hf_hub_download` and `snapshot_download`, list with `tree` and `paths-info`,
  and pin a commit with `/api/{type}s/{id}/revision/{rev}`. `transformers`
  expects `404` with `X-Error-Code: EntryNotFound` for a missing folder.
- **The download contract**: `HEAD /{prefix}{id}/resolve/{rev}/{path}` with
  `X-Repo-Commit`, `X-Linked-Etag` (or `ETag`) and `X-Linked-Size`; a relative
  or absolute redirect; `Range` resume; `X-Error-Code` values `EntryNotFound`,
  `RevisionNotFound`, `GatedRepo`, and `401` for a missing repository.
- **Uploads use Xet by default**: the client chooses it alone, so a hub that
  accepts uploads needs `xet-write-token` and a Xet storage server, or clients
  must have Xet disabled. Git LFS batch is the fallback.
- **The MCP server at `/mcp`**: streamable HTTP with `mcp-session-id`; for an
  anonymous client three tools, `hf_fs` (a filesystem over models, datasets,
  Spaces, papers and docs), `hub_repo_details` and `hf_whoami`; about 120
  `skill://` resources; login advertised by
  `/.well-known/oauth-protected-resource/mcp` and a `401` from `/mcp?login`.
- **Text for agents**: `/docs/{lib}/llms.txt`, `/docs/**.md` and `Accept:
  text/markdown` on docs pages, `/api/docs/search`, `/api/papers/*`.
- **Browsers (`transformers.js`)**: `{model}/resolve/{revision}/` with CORS and
  exposed headers; the token is never sent to a bare `HF_ENDPOINT` host.
- **git**: `/{id}.git/info/refs?service=git-upload-pack`, `git-upload-pack`,
  and `{id}.git/info/lfs/objects/batch`.

## What holohub.io answers today

With an unmodified `huggingface_hub` 1.14.0 at `https://holohub.io`:
`model_info`, `list_repo_files`, `list_models`, `hf_hub_download`,
`snapshot_download` and `dataset_info` pass; `whoami` asks for a token, as on
huggingface.co. Same requests to both, compared:

| Area | State |
| --- | --- |
| model, dataset and Space search, info, tree, refs, commits, discussions, likers, Xet read token, parquet listing | same |
| `paths-info` | same files; no `lastCommit` with `expand`, folder `oid` differs |
| model info | lacks `model-index`, `spaces`, `widgetData`, `usedStorage` |
| `/{id}/raw/{rev}/{path}` | relayed unchanged (HK-72) |
| users, organizations, collections, papers, `/api/tasks` | relayed unchanged (HK-72) |
| writes without a token | refused as huggingface.co refuses them |
| website pages | `404` with the hub's page; `/models`, `/spaces`, `/docs` redirect |
| `/docs/**.md`, `llms.txt`, papers as Markdown | relayed unchanged (HK-72) |
| `/mcp`, git | not answered |

## The order of work

1. **Agent reads.** The public reads above as relay rows; `/raw/`; the
   missing model fields; `lastCommit` and folder `oid` in `paths-info`;
   `/api/tasks`, `/api/arxiv/{id}/repos`; `/docs/**` and `llms.txt`;
   `datasets-server.holohub.io`.
2. **`/mcp`.** The same three anonymous tools with the same schemas, built on
   the UOR MCP core (UOR-Foundation/mcp), and checked with MCP's own
   conformance suite before it is called a drop-in.
3. **Website.** Every model, dataset, Space, user, tree and blob address
   answers `200` with the hub's own page. The design is the hub's own.
4. **Accounts and tokens.** PrismID passkeys; Hugging Face style tokens;
   `whoami-v2`; OAuth metadata for MCP login.
5. **Writes.** Create repositories, preupload, commit, Git LFS batch, and Xet,
   stored on IPFS and tied to the signed releases of `docs/releases.md`.
6. **git.** Clone over smart HTTP, then push.
7. **Community, then compute.** Discussions and pull requests, likes and
   collections; jobs and running Spaces are infrastructure beyond endpoints.

## What relaying means

A relay row returns Hugging Face's own answer. holohub.io then answers what
huggingface.co answers, for as long as huggingface.co answers; the signed
index, signed releases and the ledger are what make each part independent of
it, one area at a time.
