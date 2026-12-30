"""The hub's site and Hugging Face dialect, as data the generator writes into
`app/src/Site.lex.tex`.

This file is authoring input, like `gen_kernel.py`: the generated LexLean
module is the model, the guest serves each screen from it, and the renderer in
`web/` draws only what the guest returns. Change the hub's words here, then
run `python app/tools/gen_kernel.py`.
"""

# One host appears in this file, and that is the point. API_HOST is the hub
# that answers a tool - the Hugging Face dialect, the OCI registry, MCP and
# buckets - which a static host cannot do, since it has to set `X-Repo-Commit`
# on a HEAD and redirect with headers. Every command, link and endpoint a
# tool is given names API_HOST.
#
# It is the apex. Decided 2026-11-16 (`docs/cutover.md`): holohub.io stays
# one name on the VPS, whose Caddy answers tools and serves this site to
# browsers from the same host, so the name a reader sees in the address bar
# is the name every command gives a tool, and the names already published
# (`HF_ENDPOINT=https://holohub.io`) keep working. Since the cutover the
# apex answers only from this repository, so OCI and Ollama, which speak
# /v2/, are no longer offered (HK-30). The plan this replaces put the site on Pages at the apex and
# the hub on `api.holohub.io`, a name that was never given a DNS record:
# measured 2026-11-16, nslookup answers "Non-existent domain", so every
# command this site printed was dead.
API_HOST = "holohub.io"
API = f"https://{API_HOST}"

# The object the Buckets page offers to check: a Space's manifest, whose address is that Space's root. It is read
# from the Spaces catalog this repository carries (spaces/catalog.json), so the example cannot name an object the
# store does not hold (HK-28): tools/objects.mjs files every published Space file, the manifest among them.
import json as _json
from pathlib import Path as _Path
EXAMPLE_SPACE = "kokoro-tts"
EXAMPLE_OBJECT = next(s["root"] for s in _json.loads((_Path(__file__).resolve().parents[2] / "spaces" / "catalog.json")
                                                     .read_text(encoding="utf-8"))["spaces"] if s["id"] == EXAMPLE_SPACE)

# Routes the guest renders, by number. Request `03 nn` asks for route nn.
ROUTES = ["chrome", "home", "models", "model", "docs", "spaces", "buckets", "compute"]
ROUTE = {name: i for i, name in enumerate(ROUTES)}

# The header. `route` is internal: the renderer asks the guest for that
# screen. The items and their order are Hugging Face's own header, read
# 2026-11-16 - Models, Datasets, Spaces, Buckets, Docs - minus Datasets,
# which this hub does not index, so a reader who knows one header knows this
# one. Nothing sits here that a reader cannot use: there is no Log In,
# because the hub has no accounts.
NAV = [
    {"label": "Models", "icon": "grid", "route": "models"},
    {"label": "Compute", "icon": "cpu", "route": "compute"},
    {"label": "Storage", "icon": "bucket", "route": "buckets"},
    {"label": "Docs", "icon": "file", "route": "docs"},
]

# Every link a screen can follow inside the hub, with the route it opens.
LINKS = [
    # The header's search panel: a suggestion opens a model, a Space opens
    # the Spaces screen, and "View all results" hands the query to the full
    # catalogue. HK-11 covers them the way it covers the nav.
    ("chrome", "searchAll", "models"),
    ("chrome", "searchModel", "model"),
    ("chrome", "searchSpace", "spaces"),
    ("home", "cta", "models"),
    ("home", "family", "models"),
    ("models", "card", "model"),
    ("model", "back", "models"),
    ("docs", "models", "models"),
    ("buckets", "docs", "docs"),
]

# Kernel answer code -> (HTTP status, X-Error-Code index, message). Index 0 is
# no X-Error-Code. The vocabulary is Hugging Face's where it has a name for the case
# (huggingface_hub `utils/_http.py`), and the hub's own otherwise.
ERROR_CODES = ["", "RepoNotFound", "RevisionNotFound", "EntryNotFound", "GatedRepo",
               "DisabledRepo", "UnknownSource", "SourceHasNotGotIt", "NoSource",
               "Quarantined", "BadRequest"]
DIALECT = {
    1: (302, 0, "Redirect to the chosen source"),
    2: (200, 0, "Serve the verified bytes"),
    20: (200, 0, "Deliver the received bytes"),
    10: (401, 1, "Repository not found"),
    11: (404, 2, "Revision not found"),
    12: (404, 3, "Entry not found"),
    13: (401, 4, "Access to this repository is gated"),
    14: (403, 5, "Access to this resource is disabled."),
    15: (404, 6, "No source of that name"),
    16: (404, 7, "That source does not hold this file"),
    17: (503, 8, "No source can serve this file now"),
    21: (502, 9, "The source sent bytes that do not match the address"),
    18: (401, 0, "Invalid username or password."),
}
BAD_REQUEST = (400, 10, "The request is not one the hub understands")
# What huggingface.co answers a client with no token for a write, an owner-only
# read or a path it does not have: 401, a Bearer challenge, and this message.
# Hugging Face sends no X-Error-Code with it, so neither does the hub: the
# refusal is typed in the kernel (answer 18) and identical on the wire (HK-12).
ANONYMOUS = 18

# The surface a drop-in hub answers, in Hugging Face's own spelling: its paths,
# its parameter names, its repository types. Every read operation Hugging Face
# answers a client with no token, for models, datasets and Spaces, is a row
# here (HK-31), checked against Hugging Face's own published surface pinned in
# `tools/hf-surface/inventory.json`; a few rows are reads every client makes
# that Hugging Face leaves out of that file (`in_spec` False). The row's index
# is the operation the kernel's route decision (request `08`) is asked about,
# so the order is part of the model: append, never reorder.
#
# The kinds are Hugging Face's repository types. A path names one with
# `{type}` (`models`, `datasets`, `spaces`) and a file route with `{prefix}`
# (nothing, `datasets/`, `spaces/`), as huggingface.co does.
KINDS = ["models", "datasets", "spaces"]
KIND_PREFIX = {"models": "", "datasets": "datasets/", "spaces": "spaces/"}
# How the hub answers an operation:
#   resolve   the kernel's file decision: a redirect to a source it chose
#   index     from the hub's signed index when it holds the repository, from
#             Hugging Face's own answer otherwise
#   relay     Hugging Face's own answer, returned unchanged
#   owner     refused as Hugging Face refuses a client with no token, because
#             Hugging Face answers it only to the repository's owner
# A request no row names is refused the same way as `owner` (HK-32).
DISPOSITIONS = ["", "resolve", "index", "relay", "owner"]
ALL = tuple(KINDS)
MDS = {"models": "index", "datasets": "relay", "spaces": "relay"}
SURFACE = [
    # (methods, path, kinds, disposition or {kind: disposition}, in_spec, what it returns)
    (("HEAD", "GET"), "/{prefix}{namespace}/{repo}/resolve/{rev}/{path}", ALL, "resolve", True,
     "One file: a redirect to a source, with X-Repo-Commit, X-Linked-Etag and X-Linked-Size"),
    (("GET",), "/api/resolve-cache/{type}/{namespace}/{repo}/{rev}/{path}", ALL, "resolve", True,
     "One file at a commit, as the resolve route answers it"),
    (("GET",), "/api/{type}", ALL, MDS, False, "Search and list; the next page is in the Link header"),
    (("GET",), "/api/{type}/{namespace}/{repo}", ALL, MDS, False, "Repository information: sha, siblings, tags, card data"),
    (("GET",), "/api/{type}/{namespace}/{repo}/revision/{rev}", ALL, MDS, False, "Repository information at a revision"),
    (("GET",), "/api/{type}/{namespace}/{repo}/tree/{rev}/{path}", ALL, MDS, True, "Files and folders, with sizes and LFS addresses"),
    (("POST",), "/api/{type}/{namespace}/{repo}/paths-info/{rev}", ALL, MDS, True, "Information for named paths"),
    (("GET",), "/api/{type}/{namespace}/{repo}/refs", ALL, MDS, True, "Branches, tags, conversions and pull requests"),
    (("GET",), "/api/{type}/{namespace}/{repo}/commits/{rev}", ALL, MDS, True, "Commits; from the index, partial, because it holds the release"),
    (("GET",), "/api/{type}/{namespace}/{repo}/compare/{compare}", ALL, "relay", True, "The difference between two revisions"),
    (("GET",), "/api/{type}/{namespace}/{repo}/treesize/{rev}/{path}", ALL, "relay", True, "The size of a folder"),
    (("GET",), "/api/{type}/{namespace}/{repo}/likers", ALL, "relay", True, "Who liked the repository"),
    (("GET",), "/api/{type}/{namespace}/{repo}/scan", ALL, "relay", True, "The security scan"),
    (("GET",), "/api/{type}/{namespace}/{repo}/notebook/{rev}/{path}", ALL, "relay", True, "A notebook's URL"),
    (("GET",), "/api/{type}/{namespace}/{repo}/xet-read-token/{rev}", ALL, "relay", True, "A Xet read token"),
    (("GET",), "/api/{type}/{namespace}/{repo}/jwt", ALL, "relay", True, "A token for the repository's viewer"),
    (("GET",), "/api/{type}/{namespace}/{repo}/lfs-files", ALL, "owner", True, "Large files; owner only"),
    (("GET",), "/api/{type}/{namespace}/{repo}/resource-group", ALL, "owner", True, "Resource group; owner only"),
    (("GET",), "/api/{type}/{namespace}/{repo}/user-access-request/{status}", ALL, "owner", True, "Access requests; owner only"),
    (("GET",), "/api/{type}/{namespace}/{repo}/xet-write-token/{rev}", ALL, "owner", True, "A Xet write token; owner only"),
    (("GET",), "/api/{type}/{namespace}/{repo}/duplicate/status", ALL, "owner", True, "Duplication status; owner only"),
    (("GET",), "/api/{type}/{namespace}/{repo}/settings/trusted-publishers", ALL, "owner", True, "Trusted publishers; owner only"),
    (("GET",), "/{prefix}{namespace}/{repo}/user-access-report", ("models", "datasets"), "owner", True, "Access report; owner only"),
    (("GET",), "/api/models/{namespace}/{repo}/safetensors-metadata/{path}", ("models",), "relay", True, "Safetensors header of one file"),
    (("GET",), "/api/datasets/{namespace}/{repo}/leaderboard", ("datasets",), "relay", True, "The dataset's leaderboard"),
    (("GET",), "/api/datasets/{namespace}/{repo}/parquet/{path}", ("datasets",), "relay", False, "Parquet conversion files"),
    (("GET",), "/api/datasets/{namespace}/{repo}/croissant", ("datasets",), "relay", False, "Croissant metadata"),
    (("GET",), "/api/spaces/{namespace}/{repo}/runtime", ("spaces",), "relay", False, "The Space's runtime: stage and hardware"),
    (("GET",), "/api/spaces/{namespace}/{repo}/events", ("spaces",), "relay", True, "Events, as a stream"),
    (("GET",), "/api/spaces/{namespace}/{repo}/metrics", ("spaces",), "relay", True, "Metrics, as a stream"),
    (("GET",), "/api/spaces/{namespace}/{repo}/logs/{logType}", ("spaces",), "owner", True, "Logs; owner only"),
    (("GET",), "/api/spaces/{namespace}/{repo}/secrets", ("spaces",), "owner", True, "Secrets; owner only"),
    (("GET",), "/api/spaces/{namespace}/{repo}/variables", ("spaces",), "owner", True, "Variables; owner only"),
    (("GET",), "/api/models-tags-by-type", (), "index", True, "Model tags by type"),
    (("GET",), "/api/datasets-tags-by-type", (), "relay", True, "Dataset tags by type"),
    (("GET",), "/api/quicksearch", (), "index", True, "Quick search across repositories"),
    (("GET",), "/api/search/full-text", (), "relay", True, "Full-text search"),
    (("GET",), "/api/trending", (), "relay", True, "Trending repositories"),
    (("GET",), "/api/spaces/featured", (), "relay", True, "Featured Spaces"),
    (("GET",), "/api/spaces/hardware", (), "relay", True, "Space hardware"),
    (("GET",), "/api/spaces/semantic-search", (), "relay", True, "Semantic search over Spaces"),
    (("GET",), "/api/spaces/templates", (), "relay", True, "Space templates"),
    (("GET",), "/api/spaces/zero-gpu/quota", (), "owner", True, "ZeroGPU quota; owner only"),
    # The hub has no accounts, so whoami is the anonymous refusal, which is
    # exactly what huggingface.co answers a client with no token.
    (("GET",), "/api/whoami-v2", (), "owner", True, "Who the token belongs to; with no accounts, always refused"),
    (("GET",), "/api/{type}/{namespace}/{repo}/discussions", ALL, "relay", True, "Discussions and pull requests"),
    (("GET",), "/api/{type}/{namespace}/{repo}/discussions/{num}", ALL, "relay", True, "One discussion"),
    (("GET",), "/api/{type}/{namespace}/{repo}/discussions/{num}/storage", ALL, "relay", True, "A pull request's storage estimate"),
    # A repository named without its namespace, as `gpt2` or `imdb` still are in
    # code written before Hugging Face moved them. Hugging Face resolves the
    # file directly and answers the API with a redirect to the full name; the
    # hub resolves the full name first and then decides as for any file.
    (("HEAD", "GET"), "/{prefix}{name}/resolve/{rev}/{path}", ALL, "resolve", False,
     "One file of a repository named without its namespace"),
    (("GET",), "/api/{type}/{name}", ALL, "relay", False, "Information, by a name without its namespace: a redirect to the full name"),
    (("GET",), "/api/{type}/{name}/revision/{rev}", ALL, "relay", False, "The same, at a revision"),
    (("GET",), "/api/{type}/{name}/tree/{rev}/{path}", ALL, "relay", False, "The same, for the file tree"),
    (("GET",), "/api/{type}/{name}/refs", ALL, "relay", False, "The same, for branches and tags"),
    (("GET",), "/api/agent-harnesses", (), "relay", True, "The agent harnesses Hugging Face lists"),
    (("GET",), "/api/avatars/{namespace}", (), "relay", True, "A user or organization avatar"),
    (("GET",), "/api/users/{username}/overview", (), "relay", True, "A user: name, organizations, counts"),
    (("GET",), "/api/users/{username}/avatar", (), "relay", True, "A user avatar"),
    (("GET",), "/api/users/{username}/socials", (), "relay", True, "A user social handles"),
    (("GET",), "/api/users/{username}/followers", (), "relay", True, "Who follows a user"),
    (("GET",), "/api/users/{username}/following", (), "relay", True, "Who a user follows"),
    (("GET",), "/api/users/{username}/following/orgs", (), "relay", True, "Organizations a user follows"),
    (("GET",), "/api/users/{username}/likes", (), "relay", True, "What a user liked"),
    (("GET",), "/api/organizations/{name}/avatar", (), "relay", True, "An organization avatar"),
    (("GET",), "/api/organizations/{name}/members", (), "relay", True, "An organization members"),
    (("GET",), "/api/organizations/{name}/socials", (), "relay", True, "An organization social handles"),
    (("GET",), "/api/collections", (), "relay", True, "Collections, searched and listed"),
    (("GET",), "/api/collections/{namespace}/{slug}", (), "relay", True, "One collection and its items"),
    (("GET",), "/api/papers", (), "relay", True, "Papers, listed"),
    (("GET",), "/api/papers/search", (), "relay", True, "Papers, searched"),
    (("GET",), "/api/papers/{paperId}", (), "relay", True, "One paper"),
    (("GET",), "/api/daily_papers", (), "relay", True, "The daily papers"),
    (("GET",), "/api/docs", (), "relay", True, "The documentation Hugging Face publishes"),
    (("GET",), "/api/docs/search", (), "relay", True, "The documentation, searched"),
    (("GET",), "/api/docs/search/full-text", (), "relay", True, "The documentation, searched in full text"),
    (("GET",), "/api/kernels", (), "relay", True, "Kernels, listed"),
    (("GET",), "/api/buckets/{namespace}", (), "relay", True, "A namespace buckets"),
    (("GET",), "/api/containers/{namespace}", (), "relay", True, "A namespace containers"),
    (("GET",), "/api/jobs/hardware", (), "relay", True, "The hardware jobs run on"),
    (("GET",), "/api/partners/{provider}/models", (), "relay", True, "An inference provider models"),
    (("GET",), "/api/organizations/{name}/overview", (), "relay", False, "An organization: name, counts"),
    (("GET",), "/api/organizations/{name}/followers", (), "relay", False, "Who follows an organization"),
    (("GET",), "/api/tasks", (), "relay", False, "The tasks models are tagged with"),
    (("GET",), "/api/arxiv/{paperId}/repos", (), "relay", False, "The repositories that cite a paper"),
    (("GET",), "/papers/{paperId}.md", (), "relay", False, "A paper as Markdown, as read_paper reads it"),
    (("GET",), "/docs/{path}", (), "relay", False, "The documentation as text: llms.txt and Markdown pages"),
    (("GET",), "/{prefix}{namespace}/{repo}/raw/{rev}/{path}", ALL, "relay", False, "One file, its bytes in the answer"),
    (("POST", "GET"), "/mcp", (), "relay", False, "The MCP server, over streamable HTTP, its session carried both ways (HK-73)"),
    # The registry dialect Ollama and llama.cpp pull a GGUF model in (HK-106).
    # Hugging Face answers it at /v2/ and shapes the manifest by the client's
    # name; the model's blob is its redirect to the resolve route, so the bytes
    # are still the kernel's file decision.
    (("GET",), "/v2/{namespace}/{repo}/manifests/{tag}", (), "relay", False,
     "The registry manifest of a GGUF model for a tag, as Ollama and llama.cpp read it (HK-106)"),
    (("HEAD", "GET"), "/v2/{namespace}/{repo}/blobs/{digest}", (), "relay", False,
     "A registry blob by its SHA-256: the model as a redirect to the resolve route, the rest as bytes (HK-106)"),
]
# Request `08 method kind operation`: the method's number here, the kind's
# number (0 for a row that names no repository type), the row's index.
METHODS = ["", "GET", "HEAD", "POST"]


def disposition(row, kind):
    d = row[3]
    return d if isinstance(d, str) else d[kind]


# The routes table the docs screen draws: one line per row.
ENDPOINTS = [(", ".join(m), path, ", ".join(kinds) or "any", what) for m, path, kinds, _, _, what in SURFACE]

# The query a client may put to /api/models, and what the hub does with it.
# The names and the accepted values are Hugging Face's; anything else is a
# request the hub does not understand, and the kernel's answer for that is a
# 400 with BadRequest, the same as any other malformed request.
LIST_QUERY = [
    ("search", "Match the repository name"),
    ("author", "One owner"),
    ("filter", "Every tag that must be present, comma separated"),
    ("sort", "One of downloads, likes, createdAt, lastModified, trendingScore"),
    ("direction", "-1, the only direction Hugging Face accepts"),
    ("limit", "How many rows, at most 1000"),
    ("cursor", "The next page, from the Link header"),
    ("full", "true adds every field a record holds"),
    ("config", "true adds the model configuration"),
    ("expand[]", "Name a field to add it; naming any field drops the rest"),
]
LIST_SORTS = ["downloads", "likes", "createdAt", "lastModified", "trendingScore"]

SCREENS = {
    # Hugging Face calls these Spaces and so does this hub: every entry here
    # is a Hugging Face Space, re-hosted so that each file and each model
    # weight is named by its hash. The screen's key, its route and its URL are
    # all `spaces`, so a reader who knows /spaces on Hugging Face is already
    # at home.
    "spaces": {
        "title": "Spaces",
        "lead": "Apps that run entirely in your browser.",
        "sorts": [["featured", "Featured"], ["name", "Name"], ["smallest", "Smallest model"], ["largest", "Largest model"]],
        "open": "Open",
        "source": "View the source",
        "copy": "Copy its address",
        "requires": "Needs",
        "files": "{n} files",
        "model": "Model",
        "openBase": f"{API}/spaces/",
        "snapshot": "Copied from {source} on {date}. sha256 {hash}",
    },
    # Storage at one address (owner, 2026-12-11): a drop-in for Hugging Face's Storage Buckets. One HF_ENDPOINT
    # reaches the hub's κ buckets, checked block by block, and every public bucket on huggingface.co, passed through
    # and labelled as such. Writing waits for Prism ID sign-in and the person's own storage.
    "buckets": {
        "title": "Buckets",
        # The page's heading and lead in the plain words Hugging Face's own storage page uses, so nothing here has to
        # be learned (owner, 2026-12-11). `title` stays the header's word for the section.
        "heading": "Sovereign Storage",
        "lead": "Storage for AI files. Works with the hf CLI and huggingface_hub, unchanged.",
        "command": f"export HF_ENDPOINT={API}",
        "openPlaceholder": "Search buckets, or open namespace/name",
        "open": "Open",
        "providers": "Storage providers",
        "live": [["ipfs", "IPFS"], ["huggingface", "Hugging Face"]],
        "planned": [["cloudflare", "Cloudflare R2"], ["backblaze", "Backblaze B2"], ["googlecloud", "Google Cloud"],
                    ["wasabi", "Wasabi"], ["digitalocean", "DigitalOcean"], ["hetzner", "Hetzner"], ["minio", "MinIO"]],
        "soon": "Soon",
        "browse": "Public buckets",
        "skills": "Skills",
        "skill": "Skill",
        "filterBy": "Filter by source",
        "allSources": "All",
        "noMatch": "No public bucket matches \u201c{q}\u201d. Press Enter to open it by name.",
        "noneHere": "No public buckets from this source yet.",
        "featured": ["hologram", "huggingface"],
        "startTitle": "Use the hf CLI",
        "start": ["hf buckets ls {ns}", "hf buckets cp hf://buckets/{id}/{path} .", "hf sync hf://buckets/{id} ./{name}"],
        # One bucket's page, in the words Hugging Face's own bucket page uses, so a reader who knows one knows this.
        "sync": "Sync this bucket",
        # `hf buckets cp` and `hf sync` read through Xet, which the hub does not answer for a bucket it keeps
        # (measured 2026-12-11: "Could not parse xet file data"), so such a bucket prints the command that works.
        "fetch": "curl -LO {url}",
        "name": "Name",
        "size": "Size",
        "updatedCol": "Updated",
        "filter": "Go to file",
        "totalSize": "Total size",
        "filesLabel": "Files",
        "lastUpdated": "Last updated",
        "copyName": "Copy the bucket name",
        "close": "Close",
        "files": "{n} files",
        "updated": "Updated {date}",
        "empty": "No public buckets in {ns}.",
        "missing": "No bucket {id}, here or on Hugging Face.",
        "failed": "The bucket could not be read. Try again.",
        "sources": {"hub": "Verified", "huggingface": "Hugging Face"},
        "sourceHints": {
            "hub": "Every byte is verified before it is served.",
            "huggingface": "Served by Hugging Face.",
        },
        "download": "Download",
        "copy": "Copy the command",
        "objectCommand": f"curl -s {API}/api/v1/objects/{EXAMPLE_OBJECT} | sha256sum",
        "checkTitle": "Verify a file",
        "checkLead": "Paste a file's hash. The page downloads the file and checks that its bytes match.",
        "placeholder": "blake3:... or sha256:...",
        "example": EXAMPLE_OBJECT,
        "exampleLabel": "Try an example",
        "check": "Check",
        "verdicts": {
            "20": "Verified: these {size} match the hash.",
            "21": "The bytes do not match the hash. Do not use them.",
            "0": "The file could not be fetched.",
            "invalid": "A hash is blake3: or sha256: followed by 64 hexadecimal digits.",
        },
        "docs": "How verification works",
        "docsRoute": ROUTE["docs"],
    },
    # Compute (owner, 2026-12-11): every provider of open-model inference on one page, each with its own published
    # price and specs, so a reader can compare and choose. The page ranks nothing itself: the reader picks one fact
    # and hubOrder (HK-103) puts the rows in the order it gives. A fact a provider's pages do not state is written
    # as `none`, never as zero. The rows are web/providers/rows.json, read from each provider's own pages.
    "compute": {
        "title": "Compute",
        "heading": "Decentralized Compute",
        "lead": "Run open models on compute nobody owns. Compare every provider by its own published price and specs.",
        "count": "{n} providers",
        "status": "Unsigned listing",
        "statusHint": "Read from each provider's own pages on {date}. Not yet signed.",
        "endpoint": "One address for all of them: not live yet",
        "rows": "providers/rows.json",
        "logos": "providers/logos/",
        # A provider's own logo, served unchanged (web/providers/logos/SOURCES.json says where each came from). The
        # tone says what it needs to be seen: a dark logo sits on a light tile, a light one on a dark tile, and one
        # drawn with no colour of its own takes the page's text colour. No logo is recoloured.
        "marks": [["0g-compute", "0g-compute.svg", "dark"], ["aethir", "aethir.svg", "own"], ["akash", "akash.svg", "own"], ["antseed", "antseed.svg", "dark"], ["chutes", "chutes.svg", "ink"], ["darkbloom", "darkbloom.svg", "own"], ["engy", "engy.svg", "own"], ["exo", "exo.png", "own"], ["flock", "flock.svg", "light"], ["flop", "flop.svg", "own"], ["gensyn", "gensyn.svg", "light"], ["gonka", "gonka.svg", "own"], ["io-net", "io-net.svg", "own"], ["near-ai", "near-ai.svg", "own"], ["nosana", "nosana.svg", "own"], ["pearl", "pearl.svg", "light"], ["phala", "phala.svg", "own"], ["prime-intellect", "prime-intellect.svg", "light"], ["saladcloud", "saladcloud.svg", "own"], ["terza", "terza.svg", "own"], ["theta-edgecloud", "theta-edgecloud.svg", "own"], ["venice", "venice.svg", "ink"]],
        "grid": "Providers",
        "ownership": "Logos belong to their owners. Listing is not endorsement.",
        "compare": "Compare",
        "sortBy": "Sort by",
        # key, label, whether the reader wants the low or the high number first, and the line that says so.
        "sorts": [
            ["", "Name", "low", "Sorted by name."],
            ["price:qwen-3.8-27b", "Price: Qwen 3.8 27B", "low", "Sorted by price for Qwen 3.8 27B, input plus output, lowest first."],
            ["price:glm-5.3", "Price: GLM 5.3", "low", "Sorted by price for GLM 5.3, input plus output, lowest first."],
            ["context", "Context", "high", "Sorted by largest context, largest first."],
            ["evidence", "Evidence", "high", "Sorted by how far a reply can be checked, strongest first."],
            ["kind", "Runs on", "high", "Sorted by where it runs, your own machine first."],
        ],
        "unstated": "A provider that states nothing for this is listed after every one that does.",
        # The two facts that are words, weakest first, so hubOrder has a whole number to compare.
        "ranks": {"evidence": ["unchecked", "attested", "checkable", "countersigned", "recomputed"], "kind": ["network", "device"]},
        "columns": {"provider": "Provider", "kind": "Runs on", "evidence": "Evidence", "pricing": "Priced", "context": "Context", "models": "Models"},
        "sameModels": [["qwen-3.8-27b", "Qwen 3.8 27B"], ["glm-5.3", "GLM 5.3"]],
        "perMillion": "$ per million tokens, in / out",
        "none": "Not stated",
        "kinds": {"device": "Your machine", "network": "Network"},
        "evidence": {
            "recomputed": ["Recomputed", "You can run it again yourself and compare."],
            "countersigned": ["Countersigned", "A second party signs each reply."],
            "checkable": ["Checkable", "A reply comes with something you can check."],
            "attested": ["Attested", "The hardware signs what it ran, and you can check that signature."],
            "unchecked": ["Unchecked", "You trust the provider that the named model ran."],
        },
        "pricing": {"per-token": "Per token", "free": "Free", "token-or-stake": "Own token or stake",
                    "not-published": "Not published", "per-gpu-hour": "Per GPU hour"},
        "local": {
            "ask": "Check this machine",
            "hint": "Asks the tools you run yourself at their local addresses. Nothing is installed.",
            "unasked": "Not checked",
            "use": "Running on this machine",
            "check": "Running, checks replies",
            "absent": "Not running",
            "skip": "Running, not used",
            "tab": "Runs in this tab",
            "app": "Desktop app only",
        },
        "detail": {
            "pricing": "Priced", "cheapest": "Its cheapest model", "examples": "Example models", "context": "Largest context",
            "models": "Models", "free": "Free tier", "payment": "Payment", "hardware": "Hardware", "limits": "Limits",
            "data": "Prompts and data", "api": "API", "sources": "Sources", "visit": "Visit {name}",
            "model": "Model", "input": "Input", "output": "Output",
            "read": "Read from its own pages on {date}.",
        },
        "apis": {"openai-compatible": "Compatible with the OpenAI API. Bring your own key."},
        "priceNote": "Prices are each provider's own list prices, read on {date}. They change: check the source before relying on one.",
        "close": "Close",
        "failed": "The provider list could not be read. Try again.",
    },
    "chrome": {
        "brand": "HoloHub",
        "api": API,
        "nav": [dict(n, route=ROUTE[n["route"]]) if "route" in n else n for n in NAV],
        "theme": "Theme",
        "themes": [["immersive", "Immersive", "image"], ["dark", "Dark", "moon"], ["light", "Light", "sun"]],
        # The wallpapers this site ships, shown in the panel before anything is
        # searched. They are Prism AI Foundry's own six, read off its Appearance
        # panel 2026-11-16, so a reader moving between the two sees one set of
        # pictures rather than two.
        #
        # Each carries its photographer, because every one is an Unsplash photo
        # and the licence asks for the credit whether this site copied the file
        # or fetched it. `image` is the photo itself: the file beside it is the
        # copy that paints first, and the page asks the proxy for one as wide as
        # the screen can actually show, so a 4K display is not given a 1080p
        # picture because that was what shipped.
        # The picture a visitor who has chosen none sees. Named rather than
        # taken from the head of the list below, so the order the panel draws
        # them in - Foundry's own - and the one the site opens on are two
        # decisions rather than one accident of position.
        "wallpaper": "Q1p7bh3SHj8",
        "wallpapers": [
            {"file": 'E0AHdsENmDg', "id": 'E0AHdsENmDg', "alt": 'The Milky Way in blue and violet',

             "name": 'Jeremy Thomas', "user": 'jeremythomasphoto', "color": '#0c2659',

             "image": 'https://images.unsplash.com/photo-1464802686167-b939a6910659?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHwyfHxtaWxreSUyMHdheXxlbnwxfDB8fHwxNzk0ODI5MTYxfDA&ixlib=rb-4.1.0'},

            {"file": 'qtRF_RxCAo0', "id": 'qtRF_RxCAo0', "alt": 'A nebula in blue, gold and rust',

             "name": 'Aldebaran S', "user": 'aldebarans', "color": '#262626',

             "image": 'https://images.unsplash.com/photo-1610296669228-602fa827fc1f?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHwyfHxuZWJ1bGF8ZW58MXwwfHx8MTc5NDgyOTE2Mnww&ixlib=rb-4.1.0'},

            {"file": 'RF4p4rTM-2s', "id": 'RF4p4rTM-2s', "alt": 'The Andromeda galaxy among stars',

             "name": 'Bryan Goff', "user": 'bryangoffphoto', "color": '#262626',

             "image": 'https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHw1fHxtaWxreSUyMHdheXxlbnwxfDB8fHwxNzk0ODI5MTYxfDA&ixlib=rb-4.1.0'},

            {"file": 'Q1p7bh3SHj8', "id": 'Q1p7bh3SHj8', "alt": 'City lights across Earth at night, from orbit',

             "name": 'NASA', "user": 'nasa', "color": '#0c2626',

             "image": 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHw0fHxzcGFjZXxlbnwxfDB8fHwxNzk0ODI5MTI5fDA&ixlib=rb-4.1.0'},

            {"file": 't7EL2iG3jMc', "id": 't7EL2iG3jMc', "alt": "Earth's blue horizon against space",

             "name": 'ActionVance', "user": 'actionvance', "color": '#59598c',

             "image": 'https://images.unsplash.com/photo-1534996858221-380b92700493?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHw5fHxzcGFjZXxlbnwxfDB8fHwxNzk0ODI5MTI5fDA&ixlib=rb-4.1.0'},

            {"file": '9wH624ALFQA', "id": '9wH624ALFQA', "alt": 'The Milky Way rising over mountains',

             "name": 'Dns Dgn', "user": 'dnsdgn', "color": '#0c2640',

             "image": 'https://images.unsplash.com/photo-1515705576963-95cad62945b6?ixid=M3w4OTc5NTl8MHwxfHNlYXJjaHwxfHxtaWxreSUyMHdheXxlbnwxfDB8fHwxNzk0ODI5MTYxfDA&ixlib=rb-4.1.0'},
        ],
        "photos": {
            "proxy": "https://prism-unsplash.trinity-03d.workers.dev/",
            "utm": "utm_source=prism&utm_medium=referral",
            "site": "https://unsplash.com/",
            "search": "Search Unsplash",
            "query": "landscape",
            "by": "Photo by {name} on",
            "source": "Unsplash",
            "unavailable": "Search is unavailable right now.",
            "label": "Photos",
        },
        "menu": "Menu",
        # The search box, beside the lockup, where Hugging Face puts its own
        # (read 2026-11-16: "Search models, datasets, users...", a Ctrl K chip,
        # and a panel of sections under the header). This hub indexes models and
        # ships Spaces and says only those two: a box offering to search datasets
        # it does not hold would be the promise the Sign in button was.
        #
        # What makes it instant is `data/browse/search/quick/`: one fetch the
        # first time two characters name a bucket, then every keystroke after it
        # answered in the page without a request. `web/browsekey.mjs` holds the
        # rule the builder files by and the page resolves by.
        "search": {
            "placeholder": "Search models, storage and skills",
            "label": "Search",
            "hint": "Ctrl K",
            "hintMac": "\u2318 K",
            "models": "Models",
            "spaces": "Spaces",
            "storage": "Storage",
            "skills": "Skills",
            # Said while the head of the catalogue is being fetched, and again
            # when a query is rare enough that the full index has to be read.
            "looking": "Looking\u2026",
            "deeper": "Searching the whole catalogue\u2026",
            "empty": "Nothing matches that.",
            "all": "View all results for \u201c{q}\u201d",
            "allRoute": ROUTE["models"],
            "spacesRoute": ROUTE["spaces"],
            "navigate": "Navigate",
            "select": "Select",
            "close": "esc",
        },
        # The measures of a list page: one heading size, one row shape, one panel shape. The page sets each as a
        # CSS property named --look-<key>, so a list is drawn from these and from nowhere else.
        "look": [
            ["title", "1.5rem"],
            ["panel-radius", "0.75rem"],
            ["panel-pad", "1rem"],
            ["row-radius", "0.5rem"],
            ["row-pad", "0.75rem 1rem"],
            ["row-gap", "0.625rem"],
            ["row-title", "0.9375rem"],
            ["row-meta", "0.75rem"],
            ["field", "2.5rem"],
            ["tag", "0.625rem"],
            ["count", "0.75rem"],
            ["label", "0.875rem"],
            ["tab", "0.75rem"],
            ["section", "1.25rem"],
        ],
        "proof": "Proved by Lean",
        "proofDetail": "{passed} of {total} examples hold",
        "proofHref": "app/",
    },
    "home": {
        "badge": "Star on GitHub",
        "repo": "Hologram-Technologies/hub",
        "headline": ["The Open Platform", "for Sovereign AI"],
        "lead": "Discover, use and share",
        "accent": "self-verifying",
        # What the word means, shown when a reader rests on it: why it matters, how it works, what follows.
        "accentNote": {
            "title": "Trust the file, not the host.",
            "body": "Everything is an object, addressed by its own self-verifying attributes: a hash of its bytes. Your device can check any copy, from any source, without trusting who served it.",
            "credit": "Built on research by the UOR Foundation",
            "links": [["uor.foundation", "https://uor.foundation"], ["GitHub", "https://github.com/UOR-Foundation"]],
        },
        "tail": "models, skills and artifacts.",
        "cta": "Browse {count} models",
        "ctaRoute": ROUTE["models"],
        # The shortest command that works: a tool asking the apex for its bare name gets `guide` as plain text
        # (HK-33). It reads the same in every shell, where an unquoted `?` is a glob to zsh, and it fits a phone.
        "command": f"curl {API_HOST}",
        # What `curl holohub.io` prints. The generator writes it to web/agent.txt and Pages serves it as a
        # static file, so answering a tool costs no server. Every curl here reaches a route the apex answers,
        # and no line is wider than 100 columns, so it reads whole in a terminal.
        "guide": [
            "holohub.io",
            "",
            "A drop-in Hugging Face Hub. No account, no key, every read anonymous.",
            "Every file is named by the hash of its bytes, so check the bytes, not us.",
            "",
            "Point any Hugging Face tool here:",
            "",
            f"  export HF_ENDPOINT={API}",
            "  hf download openai-community/gpt2",
            "",
            "Or ask directly:",
            "",
            f"  curl '{API}/api/models?search=qwen&limit=3'",
            f"  curl {API}/api/models/openai-community/gpt2/tree/main",
            f"  curl -LO {API}/openai-community/gpt2/resolve/main/config.json",
            "",
            "Check what arrived against the hash the tree names:",
            "",
            "  sha256sum <file>                       large files, against lfs.oid",
            "  git hash-object --no-filters <file>    small files, against oid",
            "",
            "Storage buckets, the same way:",
            "",
            "  hf buckets ls huggingface",
            f"  curl {API}/api/buckets/huggingface",
            "",
            "The same file from one named source, to compare two hosts:",
            "",
            f"  curl -L {API}/via/modelscope/openai-community/gpt2/resolve/main/config.json",
            "",
            # The default that checks for you (HK-58): the local runner, built from this repository's main,
            # checks every file and every addressed tensor before it hands them on. A LexLean string holds no
            # backslash or quote, so the command is two lines joined by a variable, each under 100 columns.
            "Or have every byte checked for you, by a runner on your own machine:",
            "",
            "  i=$(docker build -q -f runner/Dockerfile https://github.com/Hologram-Technologies/hub.git#main)",
            "  docker run -d --restart unless-stopped -p 127.0.0.1:8788:8788 -v hologram:/cache $i",
            "  export HF_ENDPOINT=http://127.0.0.1:8788 HF_HUB_DOWNLOAD_TIMEOUT=3600",
            "",
            f"Browse: {API}",
        ],
        "families": [
            ["Llama", "meta-llama"], ["Qwen", "Qwen"], ["DeepSeek", "deepseek-ai"],
            ["Mistral AI", "mistralai"], ["Gemma", "google"], ["Phi", "microsoft"],
            ["Whisper", "openai"], ["NVIDIA", "nvidia"], ["Stability AI", "stabilityai"],
            ["FLUX", "black-forest-labs"], ["BGE", "BAAI"],
            ["Sentence Transformers", "sentence-transformers"],
        ],
        "familyTitle": "{label}: {n} models on HoloHub",
        "stars": "{n} stars",
    },
    "models": {
        "title": "Models",
        # The page opens as Storage does (owner, 2026-12-12: "update Models page UX to match Storage so that holohub is
        # consistent throughout"): a heading, one line, a button for people and the commands for agents, then where
        # the models come from, each a link to the list filtered by that source.
        "heading": "Open Models",
        "lead": "Discover, compare, and run self-verifying open models from any source. All in one content-addressable index that works with your existing tools.",
        "find": "Find a model",
        "agents": "For agents",
        "agentHint": "# any agent with the hf CLI or huggingface_hub",
        "agentCommands": [f"export HF_ENDPOINT={API}", "hf download openai-community/gpt2"],
        "copy": "Copy",
        # Every source the list can be filtered by, each a link: the catalogues the nightly read publishes
        # (sources.yml, 2026-12-12: OpenCSG, Kaggle, Ollama, NVIDIA NGC, Docker Hub, PyTorch Hub) among them.
        "heroSources": [["huggingface.co", "huggingface"], ["modelscope.cn", "modelscope"], ["opencsg", ""], ["kaggle", "kaggle"],
                        ["ollama", "ollama"], ["ngc", "nvidia"], ["docker", "docker"], ["pytorch", "pytorch"], ["ipfs", "ipfs"],
                        ["pirateface", ""]],
        # Sources the index is adding, shown after the ones it serves; none is a link until it is.
        "heroSoon": [["GitHub", "github"], ["Civitai", ""], ["Zenodo", "zenodo"], ["Internet Archive", "internetarchive"],
                     ["BitTorrent", "bittorrent"]],
        "heroLive": "Serving now", "heroSoonHint": "Being indexed",
        # Nine chips fill two rows, as on Storage; the last chip shows the rest.
        "heroShown": 9, "heroAll": "All {n} sources",
        "command": f"curl {API}/api/models?search=gpt2",
        "search": "Search models",
        "filters": "Filters",
        "close": "Close filters",
        # The sort names are Hugging Face's own, so a link carries across.
        "sorts": [["trending", "Trending"], ["downloads", "Most downloads"], ["likes", "Most likes"],
                  ["created", "Recently created"], ["modified", "Recently updated"]],
        # What the page says about the list it is showing: where the rows came
        # from, how many shards they were read from, and the rule that derived
        # them. A reader can tell a signed listing from one that is not.
        "listing": {
            "signed": "Signed listing",
            "unsigned": "Unsigned listing",
            "detail": "{n} models, {shards} shards, {rules}",
        },
        # Models the swarm lists that this hub does not index. They are read
        # a slice at a time - the whole catalog is about 300 MB and the page
        # loads shards it names and hashes them, so it reads only the one
        # whose prefix a search matches. Nothing here is checked by this hub,
        # and the words say so rather than leaving a reader to assume the row
        # carries the same weight as a signed one.
        # Models Pirate Face lists. They are rows in the same grid as every
        # other model, with the same card and the same model page, and they
        # are told apart by what each row says of itself - its status is
        # `listed`, its source is Pirate Face - rather than by being put
        # somewhere else on the page. A reader filters by source like any
        # other facet.
        #
        # The catalog is far larger than this hub's index and is never loaded
        # whole: the most seeded page is read at first paint and a search
        # reads the one shard its query begins with. `partial` is how the page
        # says so instead of letting a count imply the whole catalog.
        "swarm": {
            # What a reader calls it. The wire name stays `pirateface`: it is a path
            # in `/via/<source>` and the name of a source slot, and a space in
            # either would be a different change.
            "source": "Pirate Face",
            "seeders": "{n} seeding",
            "partial": "Showing {n} of the {total} models {source} lists. Search by name to reach the rest.",
            "get": "This hub has not checked these bytes. A local runner fetches them from the swarm and checks each file against an address of its own:",
            # The address row and the command name the same endpoint, because
            # they are the same claim about where this model can be got.
            "host": "127.0.0.1:8788",
            "command": "HF_ENDPOINT=http://{host} hf download {id}",
        },
        # What a reader calls each source. The kinds themselves stay as they
        # are: they are paths in `/via/<source>` and the names of source
        # slots, and a space in one would be a different change.
        "sourceNames": [["huggingface.co", "Hugging Face"], ["modelscope.cn", "ModelScope"],
                        ["ipfs", "IPFS"], ["pirateface", "Pirate Face"], ["opencsg", "OpenCSG"], ["kaggle", "Kaggle"],
                        ["ngc", "NVIDIA NGC"], ["docker", "Docker Hub"], ["ollama", "Ollama"], ["pytorch", "PyTorch Hub"]],
        # Sources that are whole catalogues the hub reads each night (tools/sources/catalogues.mjs), by the name each
        # listing is published under.
        "catalogues": [["modelscope.cn", "modelscope"], ["opencsg", "opencsg"], ["kaggle", "kaggle"], ["ngc", "ngc"],
                       ["docker", "docker"], ["ollama", "ollama"], ["pytorch", "pytorch"]],
        "notPublished": "This catalogue is read every night and is not published at this address yet.",
        "searchParam": "search",
        "pageParam": "p",
        "tabs": [["main", "Main", "sliders"], ["sources", "Sources", "nodes"], ["tasks", "Tasks", "grid"],
                 ["libraries", "Libraries", "box"], ["languages", "Languages", "globe"],
                 ["licenses", "Licenses", "scale"], ["other", "Other", "cpu"]],
        # key (the catalog field), URL name, label, the tabs it appears on,
        # icon, kind: "fixed" keeps the order given below, "search" adds a
        # filter box, "plain" drops the counts, "range" is the slider.
        # key (the catalog field), the query parameter, label, the tabs it
        # appears on, icon, kind. The first eight parameters are Hugging
        # Face's; the four after them name facets Hugging Face does not have,
        # so they cannot collide with a link copied from it.
        "facets": [["sources", "hub_source", "Sources", ["main", "sources"], "nodes", "plain"],
                   ["task", "pipeline_tag", "Tasks", ["main", "tasks"], "grid", ""],
                   ["params", "num_parameters", "Parameters", ["main"], "tag", "range"],
                   ["library", "library", "Libraries", ["main", "libraries"], "box", "search"],
                   ["languages", "language", "Languages", ["languages"], "globe", "search"],
                   ["license", "license", "Licenses", ["licenses"], "scale", "search"],
                   ["author", "author", "Owner", ["other"], "user", "search"],
                   ["format", "hub_format", "Formats", ["libraries"], "file", ""],
                   ["family", "hub_family", "Model family", ["other"], "layers", "search"],
                   ["arch", "hub_arch", "Architecture", ["other"], "cpu", "search"],
                   ["modality", "hub_modality", "Modality", ["other"], "image", ""],
                   ["recency", "hub_released", "Release recency", ["other"], "calendar", "plain"]],
        # The parameter slider's stops, in billions: a model is kept when its
        # count falls between the chosen stops, and the last stop means no
        # upper limit. Models whose count is unknown are kept until the slider
        # is moved.
        # Hugging Face's own stops and labels: the slider writes a pair of
        # labels, `num_parameters=6B,32B`, and reads the same.
        "stops": [[0, "< 1B"], [6, "6B"], [12, "12B"], [32, "32B"], [128, "128B"], [500, "> 500B"]],
        "parameterRange": "Parameters, {low} to {high}",
        "statuses": [["addressed", "Verified"], ["pending", "Queued"], ["skipped", "Unverified"], ["listed", "Listed only"]],
        "recency": [["Last 30 days", 30], ["90 days", 90], ["6 months", 183], ["1 year", 365]],
        "newDays": 14,
        "new": "New",
        "pageSize": 42,
        "filterBy": "Filter {label}",
        "sortAz": "Sort A to Z",
        "sortCount": "Sort by count",
        "none": "No values",
        "empty": "No models match these filters.",
        # A first search for a term reads that term's own slice of the
        # index, which on a cold edge took 8 to 31 seconds measured
        # 2026-11-14. The results area said nothing for all of it, which
        # reads as a catalogue holding nothing rather than as a page
        # still fetching.
        "searching": "Looking through the catalogue…",
        "clear": "Clear filters",
        "reset": "Reset",
        "more": "+ {n}",
        "less": "Show less",
        "show": "Show {n} models",
        "held": "Identical bytes on {sources}",
        "previous": "Previous page",
        "next": "Next page",
    },
    "model": {
        "back": "Models",
        # The host the address line and the three Get-it commands name. It is
        # the hub that answers a tool, never the apex this site is served
        # from: a static host cannot answer `HF_ENDPOINT`, so a command naming
        # the apex would be an instruction that stops working at the cutover.
        "endpoint": API_HOST,
        "address": "Address",
        "held": "Held on",
        "get": "Get it",
        "copy": "Copy",
        "copied": "Copied",
        "tools": [
            ["Hugging Face", "HF_ENDPOINT=https://{host} hf download {repo}"],
        ],
        "facts": [["status", "Status"], ["revision", "Revision"], ["files", "Files"],
                  ["weights", "Weights"], ["params", "Parameters"], ["task", "Task"],
                  ["library", "Library"], ["license", "License"]],
        "tabs": ["Overview", "Files"],
        "glance": "At a glance",
        "filesNote": "{n} files, {size}. Every download is checked against its address.",
        "columns": ["Path", "Size", "Address"],
        "gated": "This model is gated on Hugging Face, so the hub does not index its files.",
        "queued": "This model is queued. Its files are not addressed yet.",
        "missing": "No model of that name is indexed.",
        "verified": "Verified",
        "unverified": "Unverified",
        # Verify: the page fetches one addressed file from each source through
        # the hub's /via/<source> route, hashes it, asks the kernel's accept
        # rule about each copy and its verdict rule about all of them.
        # Signatures. The page checks a manifest's Sigstore bundle against these
        # pinned trust roots (public-good Fulcio intermediate and Rekor key, from
        # Sigstore's trusted root as `gh attestation trusted-root` gave it on
        # 2026-11-12); the kernel's trust rule decides the label.
        "trust": {
            "row": "Signed",
            "labels": {"0": "Not signed yet", "1": "Witnessed", "2": "Published by {owner}", "3": "Signature does not check out"},
            "witness": "This repository's workflow downloaded these bytes from Hugging Face, hashed every file and tensor itself and signed what it saw.",
            "logged": "Signed {when}, recorded in the public Sigstore log.",
            "manifest": "Manifest",
            "checks": {"chain": "certificate from Sigstore", "time": "valid when signed", "log": "in the transparency log", "signature": "signature", "identity": "signed by this hub's workflow", "subject": "matches this manifest", "predicate": "a witness statement"},
            "policy": {
                "identity": "https://github.com/Hologram-Technologies/hub/.github/workflows/pages.yml@refs/heads/main",
                "issuer": "https://token.actions.githubusercontent.com",
                "predicateType": "https://hologram.foundation/hub/witness/v1",
                "indexPredicateType": "https://hologram.foundation/hub/index/v1",
                "sitePredicateType": "https://hologram.foundation/hub/site/v1",
                # The containers sweep signs its rounds from its own workflow, so a run of hours never holds the site's.
                "containersIdentity": "https://github.com/Hologram-Technologies/hub/.github/workflows/containers.yml@refs/heads/main",
                "containersPredicateType": "https://hologram.foundation/hub/containers/v1",
                "bucketsIdentity": "https://github.com/Hologram-Technologies/hub/.github/workflows/buckets.yml@refs/heads/main",
                "bucketsPredicateType": "https://hologram.foundation/hub/buckets/v1",
                "fulcioIntermediate": "MIICGjCCAaGgAwIBAgIUALnViVfnU0brJasmRkHrn/UnfaQwCgYIKoZIzj0EAwMwKjEVMBMGA1UEChMMc2lnc3RvcmUuZGV2MREwDwYDVQQDEwhzaWdzdG9yZTAeFw0yMjA0MTMyMDA2MTVaFw0zMTEwMDUxMzU2NThaMDcxFTATBgNVBAoTDHNpZ3N0b3JlLmRldjEeMBwGA1UEAxMVc2lnc3RvcmUtaW50ZXJtZWRpYXRlMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAE8RVS/ysH+NOvuDZyPIZtilgUF9NlarYpAd9HP1vBBH1U5CV77LSS7s0ZiH4nE7Hv7ptS6LvvR/STk798LVgMzLlJ4HeIfF3tHSaexLcYpSASr1kS0N/RgBJz/9jWCiXno3sweTAOBgNVHQ8BAf8EBAMCAQYwEwYDVR0lBAwwCgYIKwYBBQUHAwMwEgYDVR0TAQH/BAgwBgEB/wIBADAdBgNVHQ4EFgQU39Ppz1YkEZb5qNjpKFWixi4YZD8wHwYDVR0jBBgwFoAUWMAeX5FFpWapesyQoZMi0CrFxfowCgYIKoZIzj0EAwMDZwAwZAIwPCsQK4DYiZYDPIaDi5HFKnfxXx6ASSVmERfsynYBiX2X6SJRnZU84/9DZdnFvvxmAjBOt6QpBlc4J/0DxvkTCqpclvziL6BCCPnjdlIB3Pu3BxsPmygUY7Ii2zbdCdliiow=",
                "rekorKey": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2G2Y+2tabdTV5BcGiBIx0a9fAFwrkBbmLSGtks4L3qX6yYY0zufBnhC8Ur/iy55GhWP/9A/bY2LhC30M9+RYtw==",
                "rekorLogId": "c0d23d6ad406973f9559f3ba2d1ca01f84147d8ffc5b8445c224f98b9591801d",
            },
            "tensorsTab": "Tensors",
            "tensorsNote": "{n} tensors, each named by the BLAKE3 hash of its bytes.",
            "tensorColumns": ["Tensor", "Type", "Shape", "Address"],
            "witnessed": "re-hashed by the witness",
        },
        # The canonical UOR address. `uor-addr` publishes a canonical form per
        # format and mints a kappa-label from it, under which two files that
        # decode to the same logical content -- modulo metadata-key order,
        # tensor order and tensor-data layout -- address alike, so the same
        # tensors have the same address wherever they come from.
        #
        # Two numbers travel per tensor, because they answer different
        # questions. The address is BLAKE3 over the tensor's own raw bytes:
        # the identity hologram's substrate and the Q engine use, and the one
        # runner/uor.mjs already emits. uor-addr's canonical-form leaf is
        # SHA-256 by the form's own definition -- the axis is applied to the
        # finished skeleton, so address_blake3 still folds SHA-256 leaves --
        # and it is published beside the address as what the model label
        # binds. Both are over one tensor's byte range, which is why a reader
        # can check one from a ranged read and needs neither the file nor this
        # hub's word for it. The verdict below is the kernel's accept rule;
        # the page only says what the kernel answered.
        "uor": {
            "tab": "Canonical",
            "note": "{n} files carry a canonical UOR address, minted by {addresser} under canonical form {form}. A tensor's address is the BLAKE3 of its own bytes, so a reader can check one without the file.",
            "fileLabel": "Address",
            "columns": ["Tensor", "Shape", "Bytes", "Address", ""],
            "derive": "Check",
            "deriving": "Reading {size}",
            "accepted": "these bytes have that address",
            "refused": "these bytes have a different address",
            "unreachable": "the source did not answer",
            "unchecked": "not checked here",
            "none": "This model has no canonical UOR address yet.",
            "shardRefused": "The address shard is not the bytes the signed root names, so nothing from it is shown.",
        },
        # Two witnesses may name an address for the same file. The kernel's
        # concur rule decides whether it may be used; these are the words the
        # page says about what it found.
        "witnesses": {
            "row": "Addresses",
            "lead": "{addressed} of {files} files carry an address a reader can check.",
            "both": "{n} agreed by {first} and {second}",
            "one": "{n} from {source} alone",
            "none": "{n} with no address",
            "conflict": "{n} where the witnesses disagree, so the file has no address",
            "read": "{source}, read {date}",
        },
        "verify": {
            "label": "Verify",
            "checking": "Checking {file} from {n} sources",
            "sources": [["Hugging Face", "huggingface.co"], ["ModelScope", "modelscope.cn"], ["IPFS", "ipfs"]],
            "timeoutMs": 8000,
            "verdicts": {
                "1": "Verified in {ms} ms. Identical bytes from {sources}.",
                "2": "{sources} served different bytes. Do not use that copy.",
                "3": "No source could be reached.",
                "0": "The kernel refused the check.",
            },
            "rows": {"20": "matches its address", "21": "different bytes", "0": "unreachable"},
            "note": "Each copy is hashed in your browser and judged by the proved kernel.",
        },
    },
    "docs": {
        "title": "Docs",
        "lead": "Set HF_ENDPOINT to the hub and every Hugging Face tool works unchanged. Below: how to start, how files are checked, and every route and answer.",
        "command": f"export HF_ENDPOINT={API}",
        "endpointsTitle": "Routes",
        "endpoints": [list(e) for e in ENDPOINTS],
        # What the edge routes by: each row's methods, path and kinds, in the
        # order the kernel numbers them. The kernel decides the answer.
        "surface": [[list(m), path, list(kinds)] for m, path, kinds, _, _, _ in SURFACE],
        "kinds": [[k, KIND_PREFIX[k]] for k in KINDS],
        "answersTitle": "Answers",
        "answers": [[code, status, ERROR_CODES[err] or "none", msg] for code, (status, err, msg) in sorted(DIALECT.items())]
                   + [["any other", BAD_REQUEST[0], ERROR_CODES[BAD_REQUEST[1]], BAD_REQUEST[2]]],
        "record": {
            "title": "What a release record holds",
            "lead": "A record is complete when it holds every field below. The kernel decides what to do when one is missing: ask the source dialect if it can be reached, and otherwise answer from the index and say the answer is partial. An incomplete record is never served as though it were whole.",
            # The order is the kernel's: request `06` carries one byte per
            # field, in this order, then one byte for whether the source
            # dialect can be asked.
            "fields": [
                ["revision", "The commit this release names"],
                ["siblings", "Every file, with its size and address"],
                ["tags", "The tags as the publisher wrote them"],
                ["pipelineTag", "The task"],
                ["libraryName", "The library that loads it"],
                ["config", "The model configuration"],
                ["cardData", "The card's front matter and its address"],
                ["safetensors", "Parameter counts by type"],
                ["lastModified", "When the release was last changed"],
                ["gated", "Whether the publisher gates access"],
            ],
            "plans": [
                [1, "Answer from the index"],
                [2, "Ask the source dialect"],
                [3, "Answer from the index, partial"],
            ],
            "partialHeader": "X-Hub-Partial",
        },
        "listTitle": "Listing models",
        "listLead": "The query /api/models takes, in Hugging Face's own names. A value the hub does not understand is a bad request, not a quiet default: an unknown sort, or a direction other than -1, is refused the way Hugging Face refuses it.",
        "listQuery": [list(q) for q in LIST_QUERY],
        "listSorts": LIST_SORTS,
        "listLimit": 1000,
        "columnsQuery": ["Parameter", "What it does"],
        "columnsRoutes": ["Method", "Path", "Repository types", "What it returns"],
        "columnsAnswers": ["Kernel answer", "HTTP status", "X-Error-Code", "Meaning"],
        "sections": [
            {"id": "quickstart", "title": "Quickstart",
             "body": ["Point the tools you already use at the hub. Nothing else changes: the cache layout, revisions and errors are the ones Hugging Face tools expect."],
             "commands": [f"export HF_ENDPOINT={API}",
                          "hf download openai-community/gpt2",
                          "vllm serve openai-community/gpt2",
                          f"MODEL_ENDPOINT={API}/ llama-cli -hf bartowski/MiniCPM5-2B-GGUF:IQ2_M"]},
            {"id": "verification", "title": "Verification",
             "body": ["Every file has an address: the SHA-256 of its bytes. Verify on a model page fetches one file from each source that holds it, hashes each copy in your browser and asks the hub's kernel two questions: does this copy match its address, and what is the verdict across all copies.",
                      "Both answers are proved in Lean for every possible input: a copy is accepted exactly when its digest and size are the expected ones, and the page says Verified only when at least one source delivered and none sent other bytes.",
                      "Hugging Face clients check a download's length, not its content. A runner that carries the bytes can check every byte before a tool reads it; that is the hub's local runner, the next milestone that serves files."]},
            {"id": "sources", "title": "Sources and failover",
             "body": ["A file can come from Hugging Face, ModelScope or IPFS. The kernel chooses: never a source that does not hold the file or failed verification for it, a healthy one whenever a usable one exists, and only the source you pin when you pin one with /via/<source>.",
                      "On the edge the hub only redirects, and only to vetted sources. A local runner serves the bytes itself, after checking them."],
             "commands": [f"curl -I {API}/via/ipfs/openai-community/gpt2/resolve/main/config.json"]},
            {"id": "limits", "title": "Limits and scope",
             "body": ["Open-weight models only: gated and private repositories are refused, and a missing repository and a private one get the same answer, so the hub never tells them apart.",
                      "Reads only for now. Uploads, discussions and inference are not part of the hub, and neither is publishing a Space: the Spaces it lists are re-hosted to run in your browser."]},
        ],
        "back": "Browse models",
        "backRoute": ROUTE["models"],
    },
}
