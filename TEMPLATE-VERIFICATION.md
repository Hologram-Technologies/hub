# Template repository verification

This repository's `just vv` instantiates the universal verification policy in
`VERIFICATION.md` for this repository, which is a Prism application: the hub kernel in
`app/`.

| `just` recipe | Enforces | ID classes |
| --- | --- | --- |
| `just fmt-check` | the diff is reviewable | --- |
| `just model` | R1, R4, R5 and the bootstrap trust root, in one `xtask validate` | `CM-01` |
| `just template-check` | immutable SDK selection and template drift, checked by the SDK | --- |
| `just lint` | Clippy at `-D warnings`, every target, every optional feature | --- |
| `just test` | the workspace suite, including the R3 meta-gate | `CM-02`, `CM-03`, and the index suite: `HK-18`, `HK-20`, `HK-21`, `HK-23`, `HK-24`, `HK-25` |
| `just deny` | R6 over the dependency graph | --- |
| `just app` | the Prism application: LexLean format and lock, then `prismpm verify`, which builds the holo and checks it | the kernel suite: `HK-01` to `HK-17`, `HK-19`, `HK-22` |

Each check runs once per `just vv`. `just bdd` runs only the meta-gate while a
scenario is being written; `just test` already includes it.

The register holds twenty-five claims, `HK-01` to `HK-25`, so the meta-gate
checks real rows, real scenarios and real tests. It becomes an error as soon as an ID, scenario,
or test is added without the other two.

## Planted defects

| Gate | Planted defect | Result |
| --- | --- | --- |
| `check-model` | `CONFORMANCE.md` disagrees with the register | rejected |
| `audit-deferral` | a deferral marker in a crate and in the gate's own source | both rejected |
| honesty meta-gate | an ID with no test | rejected |
| `kernel_hk_01` to `kernel_hk_10` | `breaksPrivacy` drops its `delivers` disjunct; `dispatch` delivers on a digest mismatch; `soundHolds` declares an extra axiom; `Proofs/Sound.lex.tex` is removed from the entrypoints; one acceptance vector's response is edited; `breaksNav` drops its screen check; `breaksDialect` moves its threshold to 500; `dispatch` stops serving screens from `Site`; `breaksVerdict` tests a verdict code that never occurs; `dispatch` reads the verdict's first result from the wrong byte; `breaksTrust` stops testing a witness shown as a publisher; `dispatch` shifts the trust facts by one byte | all twelve rejected |
| `prismpm verify` | an acceptance vector set without the exact guest-allocation boundary | rejected (PP2009) |
| `index_hk_24` | a row's address read out of the record's own `sha256` instead of minted from the bytes; `canonicalForm` dropped from a row; the shard key spelled a second time in the builder rather than imported; the minter's check that a leaf is the digest of the range it publishes disabled; the model label taken on the sha256 axis instead of blake3; a tensor's address copied from uor-addr's leaf instead of taken over the bytes | all six rejected |
| `index_hk_25` | the page judging an address by comparing the digest itself instead of asking the kernel; the page fetching the whole file rather than the tensor's byte range; the page taking a label's axis from its length, which is 71 for both | all three rejected |
| `tests/runner/uor` | `loadManifest` asking for a `witnessPredicateType`, which the one pinned policy does not define | rejected |
| `tests/uor/index` | one byte changed in an address shard; and a row moved to a shard the page will not look in, with both shard digests refreshed so the first check passes | both rejected |
| `audit-bootstrap` | a floating/copied action, mutable SDK tag, changed universal file, narrowed boundary, shallow/credential-retaining checkout, copied project renderer, omitted standards lock, acceptance bypass, deploy-job signing privilege, incomplete release lifecycle, or a bootstrap that drops a native architecture from main or tags, cancels or replaces a main run, or skips runs by path, condition or matrix exclusion | all rejected |
| `audit-bootstrap` (`proof_reuse_is_confined`) | proof reuse widened to `push` or to any event, a recipe that stops proving, a cache key without the `Justfile` or without `app/**`, the event line removed from the gate, a second use of the event in the recipe, and the `merge_group` trigger dropped | all rejected |

`audit-deferral` reads every crate and `xtask`, including itself. Its token
construction therefore cannot exempt the very gate in which a deferral could
otherwise be hidden.

## One pull-request run, complete native coverage on main and tags

Every instance inherits this bootstrap. Before this change, each pull request
and each main push ran the complete `just vv` on both native runners, and
nothing cancelled a superseded pull-request run. Those runner minutes are
shared across the organization (UOR-Foundation/PrismPM#187). Repeating a
deterministic gate on the same inputs adds time, not evidence
(UOR-Foundation/PrismPM#210, UOR-Foundation/prism-code#25).

A pull request now runs the complete gate once, natively on amd64, and a newer
push to the same pull request cancels its older run. Every main push and every
tag runs the complete gate on both native architectures. Each non-pull-request
run has a concurrency group of its own. GitHub keeps at most one pending run
per group, so a shared main group would replace a queued commit's run before
it produced a verdict. The pull request's arm64 evidence therefore arrives on
the merge commit, before any tag of it publishes.

`native_coverage_is_complete`, part of `audit-bootstrap`, keeps that saving
sound. It requires the main and tag triggers, one of exactly two runner
matrices, and either no concurrency or exactly the pull-request-only
cancellation. The two admissible matrices are both architectures on every
event, or amd64 on pull requests and both elsewhere. The gate also rejects job
conditions, `continue-on-error`, matrix inclusions or exclusions, and path,
branch or tag filters.

The new test, `dropped_native_coverage_plant_is_rejected`, failed against the
previous workflow bytes: `assertion failed: native_coverage_is_complete(bootstrap)`.
It passes against the changed workflow, and rejects eight planted defects:
- arm64 removed from main and tags;
- the two matrix legs swapped;
- the tag trigger removed;
- unconditional cancellation;
- one shared main group;
- a `paths-ignore` filter;
- a job condition that skips arm64;
- a matrix exclusion of arm64.

Running both architectures on every event without concurrency stays
admissible, because it is stronger than the policy.

All 15 `xtask` tests, including both invoked Node cases, passed with the pinned
Rust 1.97.1 on `x86_64-pc-windows-gnu`, locked. Formatting passed, and
all-target Clippy with warnings denied passed for `xtask`. These ran outside
the SDK image, because no Docker host was available. Workspace Clippy on that
target also reports `result_large_err` in `repo-model` on unchanged `main`; it
is not part of this change. The change's own pull-request run on GitHub
evaluated both expressions and started exactly one job,
`acceptance / ubuntu-24.04`. That job then stopped before the gate, as every
template run does, because the template commits no `prismpm.lock`. The main,
tag and cancellation behavior have not yet run on a hosted runner.

## A pull request reuses main's proof of byte-identical inputs

Proving the application (`prismpm --project app verify`, Lean and leanchecker)
is most of a pull request's gate: in UOR-Foundation/foundry it took 16 of 20
minutes, on every pull request, including the many that change no proof input.
The reasoning of the section above applies to it unchanged: a pull request's
merge commit is proved again, in full, on main.

`bootstrap.yml` now keeps the proof in `.prism-proof`, through `actions/cache`,
keyed by every byte the proof reads: `app/**`, `prismpm.lock`, the `Justfile`
and `rust-toolchain.toml`, per runner OS and architecture. It passes the event
to the gate as `PRISM_PROOF_EVENT`. `just app` reuses a kept proof only when the
event is `pull_request` or `merge_group`, and says so with the attestation it
reuses. A main push, a tag and every local run prove in full and keep their
proof. GitHub scopes caches by ref: a pull request can write only its own
scope, and reads main's. A pull request could already change the `Justfile`
to skip the proof on itself, so reuse gives a pull request no power it lacked.
Main's verdict, which is what a release rests on, never reuses anything.

`merge_group` joins the fixed trigger block, so a merge queue can require this
gate. A merge queue run gets the pull request's amd64 matrix and its own
concurrency group, and is never cancelled.

`proof_reuse_is_confined`, part of `audit-bootstrap`, keeps the saving sound. It
requires the exact cache key, the exact event line, and a `Justfile` `app`
recipe whose only use of the event is one `case` with the single pattern
`pull_request|merge_group)`, and which still runs `prismpm --project app verify`.
`native_coverage_is_complete` requires `merge_group` in the triggers and the new
matrix. The new test, `widened_proof_reuse_plant_is_rejected`, rejects every
planted defect: reuse widened to `push`; reuse for any event; a recipe that
stops proving; the `Justfile` or `app/**` dropped from the key; the event line
removed; a second use of the event in the recipe; and `merge_group` dropped
from the triggers. All 19 `xtask` tests passed in the locked SDK image, with
formatting checked.

## Platform-indexed SDK bootstrap

The `/2` SDK lock renderer delegates index and inventory validation to the
SDK-owned `platform-lock.mjs` helper. Transport extracts inventory and standards
files from each exact `linux/amd64` and `linux/arm64` image child using Docker
without executing the foreign architecture. The template native audit compares
the detected platform's complete inventory and bytes; the legacy `/1` branch
keeps its original exact comparison.

All 10 template `xtask` tests and all-target Clippy passed, locked and offline,
inside the existing PrismPM SDK as UID 1000. The new negative test rejects a
swapped native inventory, missing platform, and legacy architecture drift.
Shell and Node syntax checks passed. An isolated ignored Cargo target was used
because older root-owned fingerprints prevented reuse of the default target;
those unrelated artifacts were not changed. These focused tests do not claim
the template's full `just vv` has accepted an unpublished candidate SDK. A real
immutable multi-platform candidate and policy-input commit are still required
before generating and committing the new locks.

The initial standards binding adds two executable Node cases, also invoked
by the ordinary `xtask` test suite: absent and matching locks preserve the
exact supplied bytes; a differing existing lock is rejected without changing
it. The complete 11-test `xtask` suite, all-target Clippy and shell/Node syntax
checks passed inside the SDK as UID 1000. This is byte-binding evidence, not a
claim that the project has adopted or conforms to every referenced standard.

## Private Buildx state with read-only credentials

Foundry bootstrap run `35104180230` failed on both runner architectures before
the repository gate: Buildx tried to create `.docker/buildx` inside the
read-only credentials mount. The exact amd64 SDK candidate
`ghcr.io/uor-foundation/prismpm-sdk-candidate@sha256:c2e0e50437e13d9b2e382d3af4ae7a962b469721b9b80f14f215d9254e8ed78f`
reproduced `mkdir /tmp/prismpm-home/.docker/buildx: read-only file system`
under UID 1000, with network disabled, an empty test-only credentials file
mounted read-only, the socket's group, and the same private `/tmp` tmpfs.
No owner credentials were read or mounted.

With `BUILDX_CONFIG=/tmp/prismpm-buildx` and `umask 077`, actual `docker buildx
version` and `docker buildx inspect --bootstrap` passed. The state directory
was mode 0700, credentials stayed read-only and byte-identical, and no state
was created inside the credential directory. The default Docker driver was
inspected; no builder was created, selected, or removed. The disposable
container's state vanished when it exited. This is native amd64 execution,
not a claim that the updated hosted ARM job has already passed.

The native guard's planted missing-state regression failed before the fix.
It now rejects missing/duplicate configuration, paths inside either the
credentials directory or its parent, missing tmpfs and permissive creation.
An additional real-workflow mutation pair reproduced that the initial guard
accepted an appended `umask 022` before Buildx and a `umask 077` moved after
inspection. Both now fail: the scoped container-script check requires exactly
one umask directive, exactly 077, before its first Buildx command. The final
12-test xtask suite, both invoked Node tests, formatting and Clippy passed
again; the actual Docker workflow was already correct and remained unchanged.
All 20 workspace Rust tests (including all 12 xtask tests), both invoked
Node tests, locked offline Clippy, all-features/all-target checks, formatting,
model comparison and YAML/embedded-shell syntax passed under that exact SDK.
The YAML check used the SDK's existing `js-yaml`; no tooling was installed.
Raw RED/GREEN logs are retained under `target/template-buildx-*`.

The template remains unbound: these component checks do not replace its
required complete `just vv`, accept a production SDK, or waive universal
policy. Downstream repositories must receive the changed workflow and policy
through their normal reviewed template update.

## SDK-owned dependency maintenance

Dependabot uses canonical JSON-form YAML, checked structurally by
`audit-dependency-updates` within `audit-bootstrap`. Duplicate keys, malformed
values, missing or broader exclusions, and disabled maintenance are rejected.
Only the SHA-pinned `UOR-Foundation/PrismPM/action` and byte-bound
`.github/workflows/bootstrap.yml` use the reviewed SDK/template update flow.
Other Actions and Cargo dependencies retain their weekly schedules and groups;
both now request Conventional Commit prefixes.

GitHub documents [dependency ignores and path exclusions](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference).
The upstream [SHA-pinned subpath parser](https://github.com/dependabot/dependabot-core/blob/dc25739e082c6d97399b476ad4eb06b5559895e7/github_actions/lib/dependabot/github_actions/file_parser.rb#L148)
confirms the exact action dependency name. The existing SDK's `js-yaml` 4.3.2
independently parsed the configuration and preserved the prior schedules and
groups; this inspection is not a new SDK API or general YAML conformance claim.

The previous configuration failed the new gate. A canonical broad `*` ignore
also failed the actual command; restoring the exact action passed. Negative
tests cover omitted/wrong/extra exclusions, disabled or duplicate ecosystems,
removed Cargo coverage, altered scheduling, and duplicate JSON keys.
The byte-wise SHA formatter preserves exact empty-string and `abc` digests
with unchanged sha2 0.10.9; the same correction fixes sha2 0.11 compilation in
the separately verified Foundry dependency update. No dependency was changed
here. Logs are retained under `target/template-dependabot-*` and
`target/template-maintenance-*`.

In the exact native AMD64 SDK above, all 22 workspace Rust tests and both
invoked Node tests, formatting, Clippy, all-feature/all-target compilation,
model/limit/deferral audits and dependency checks passed. Full `just vv`
passes the new policy check, then rejects the template's existing absent
`prismpm.lock`. No universal policy bytes changed or release gate was waived.

## Each check once, and the R3 scaffold

`just vv` used to run `check-model` and `audit-bootstrap` twice (once in
`template-check`, again inside `xtask validate`), the `repo-conformance` tests
twice (`test`, then `bdd`), and the workspace through two compilers that differ
only in features (`lint` at the default features, then `features`, a
`cargo check --all-features`). Repeating a deterministic check on the same
inputs adds time, not evidence. Now `model` is the one `xtask validate`,
`template-check` is only the SDK's two checks, `lint` is Clippy with
`--all-features` (so an optional feature is still compiled, with its tests, and
now also linted), and `test` compiles the default features. Every Cargo
invocation passes `--locked`, so no part of the gate can resolve a dependency
the lock does not name (R6). The `cargo vv` alias, which ran `xtask validate`
and so was not the gate its name claimed, is removed.

`cargo xtask new-capability <ID> <level> <suite> <statement>` (`just
new-capability`) writes the register row, the tagged scenario and a test named
`<suite>_<id>` that fails until the capability is built, then regenerates
`CONFORMANCE.md`. Its tests run the honesty meta-gate on a scratch copy of the
register: two scaffolded capabilities leave it clean, and a lowercase ID, a
missing hyphen or number, an unknown level, an uppercase or path-escaping
suite, an empty or two-line statement, too few arguments and a duplicate ID
are all refused with the register byte-identical and no suite file written.

On a copy of this repository, `just new-capability CX-01 build parsing ...`
produced files that passed `cargo fmt --check` and all-feature Clippy, and
`cargo test` then failed exactly at `parsing_cx_01`, as R3 requires. The 18
`xtask` tests, all-target all-feature Clippy, formatting and `audit-deferral`
passed with the pinned Rust 1.97.1 on `x86_64-unknown-linux-gnu`, locked,
outside the SDK image; the SDK checks run in the pull request's bootstrap job.

## The hub kernel

`app/` is a Prism text application modeled in `app/src/Kernel.lex.tex`, with
one proof module per theorem in `app/src/Proofs/`. Both are generated by
`app/tools/gen_kernel.py`, which also computes the 33 acceptance vectors from
an independent Python reading of the same rules. A resolve request is 104
bytes, an accept request 81; the answer is always three bytes (answer code,
source slot, ETag kind). The layout is in `README.md`.

Lean proves eleven theorems, one module each, all quantified over every input:
`privacyHolds`, `deliveryHolds`, `runnerHolds`, `vettedHolds`, `sourcedHolds`,
`soundHolds`, `pinHolds`, `healthyHolds`, `etagHolds` and `revisionHolds` by
`linear_arithmetic`, and `acceptsDecides` by `simplify`. Their axiom sets are
the ones Lean observes (`#print axioms`, measured 2026-11-12): `propext` only
for `acceptsDecides`; `Classical.choice`, `Quot.sound` and `propext` for
`deliveryHolds`, `etagHolds`, `healthyHolds` and `soundHolds`; `Quot.sound` and
`propext` for the rest.

Three shapes were refused before this one, and the model avoids each:

- An `if` whose condition tests another decision chain (`select facts =? 4`
  inside `answer`, with `select` unfolded): `linear_arithmetic` left the inner
  chain unsplit and `omega` found a spurious counterexample.
- One proof unfolding both `answer` and `select`: Lean's `split` ran out of
  `simp` steps. `answer` now tests `select` folded, and the claim that a
  delivered file has a source is its own theorem, `sourcedHolds`.
- All theorems in one module: Lean ran for three minutes and was refused
  without a message. One module per theorem names any failure.

Measured locally on 2026-11-12 in the SDK image `prismpm.lock` pins, with
LexLean 0.3.0: `lexlean fmt --check`, `lexlean lock --check` and `lexlean check`
passed on 14 modules. Each proof module checked in Lean alone in 9 to 75
seconds. `prismpm verify` built `Hub kernel.holo` (26,237 bytes, guest 4,022
bytes, blake3 `9c6d9224fcf6d3eea3bcd7a03edb88f00e0d75893fc704c8870b93eec5858a76`), and
`prism-code vectors` replayed 33 of 33 vectors against it with identities
verified. The same `prismpm verify` then stopped in its Hologram oracle stage
with `Input/output error (os error 5)` writing a compiled dependency to the
Windows-mounted checkout; that stage has not completed locally. A first
attempt stopped earlier, compiling `js-sys` for the browser adapter with no
diagnostic, while other containers held most of the machine's memory; it
passed with `CARGO_BUILD_JOBS=2`. Not yet run: the whole of `just vv` in one
process, and the build on GitHub Actions.

`kernel_hk_01` to `kernel_hk_10` read the model as text and pin each claim's
exact condition, statement, axiom set and entrypoint, that `plan` names a
source and an ETag only when `delivers` holds, and that `delivers` is exactly a
redirect or serve answer. `kernel_vectors_match_reference` requires the holo's
vectors to be exactly the reference implementation's. Each planted defect in
the table above failed the suite, and the restored tree passed 11 of 11.

## The hub interface

`app/src/Site.lex.tex` holds the site and the Hugging Face dialect, generated
from `app/tools/site_spec.py` by `app/tools/gen_site.py`: Nat tables for
routes, header items, links, HTTP statuses and error codes, and one `Bytes`
definition per screen, its JSON written as readable text pieces joined by a
balanced tree of appends. `dispatch` answers a two-byte request `03 nn` with
screen `nn`; the five screens and three refusals are acceptance vectors.

Lean proves four more theorems, each in its own module, with `propext` and
`Quot.sound` (measured with `#print axioms` on 2026-11-12): `navHolds` (12 s)
and `linksHold` (5 s) for `HK-11`, `dialectHolds` (29 s) and `errorsHold`
(67 s) for `HK-12`. `navInternal` is a formula, not an `if` chain of `true`
and `false`: the chain was refused with "No usable constraints found". The
hosted verifier also verified every module of the previous revision
(attestation `0dc8cbcdeb954cd5bab6b5f4358bdb05ca3a1a836703c6fd12cb501ed6f31441`).

`web/` draws only what the guest returns. `pages.yml` publishes it at the
root of the Pages site and the proof page under `app/`, so the interface
reads the holo, the runtime and the brand tokens from beside it.

## A promise to another program (HK-18)

The engine being built on this hub (prism-hologram-ai) asked which fields of a
release record it may depend on, so that a rename here does not break it
silently. The answer agreed with its coordinator session on 2026-11-14: the
repository, the revision, every file's `path`, `size` and `gitSha1`, `sha256`
where the source publishes one, and `sources[]`. Everything else in a record -
`info`, `observed`, `config`, `cardData`, `safetensors`, `witnesses` - is still
moving and was named as such.

A Lean proof cannot catch a field being renamed in JavaScript, so this claim is
a test and says so. `crates/conformance/tests/index.rs` reads
`tools/index.mjs`, strips its comments so a field named only in a comment
cannot satisfy it, finds the record literal the builder writes and the file
entries it maps, and fails unless each promised field is there. Reading the
whole file would let a mention anywhere pass; the promise is about that object.

Planted defect: rename one field in the file mapping.

    path: f.path, size: f.size, blobId: f.oid,   // was gitSha1

    $ cargo test -p repo-conformance --test index
    thread 'index_hk_18' panicked at crates/conformance/tests/index.rs:65:9:
    every file entry must carry gitSha1:
    test result: FAILED. 0 passed; 1 failed

Restored, it passes. Registered with `cargo xtask new-capability HK-18 build
index`, which wrote the row, the scenario and a failing test in the order
`AGENTS.md` sets out, before the assertion was written.

## A second witness, and what to do when two disagree (HK-17)

The browse page said VERIFIED for records nobody had re-hashed, and the model
page could offer Verify on only the files Hugging Face publishes a SHA-256
for. For `openai-community/gpt2` that is eleven of twenty-six: the other
fifteen are small files whose address the hub copied out of an LFS pointer
that does not exist for them. The smallest file a reader could check was
hundreds of megabytes.

Pirate Face publishes a SHA-256 per file for the models it indexes.
`docs/pirateface-integration.md` assessed six ways to use it and recommended
this one. Measured again by hand on 2026-11-14 before building on it:
`https://pirateface.co/api/torrents?repo=openai-community/gpt2` names the same
revision the hub's record does; of the eleven files both parties address, all
eleven agree and none conflict; fourteen files the hub cannot address, it can.
Three of those fourteen were checked against the bytes - `tokenizer_config.json`,
`onnx/special_tokens_map.json` and `onnx/generation_config.json` were
downloaded from Hugging Face at that revision and hashed here, and all three of
Pirate Face's values are right.

Agreement on the eleven is weak evidence, because both numbers may descend from
the same LFS pointer. The fourteen are the finding: Hugging Face publishes no
address for them, so another party hashed bytes to get one.

The kernel decides what two witnesses add up to. Operation 7 takes four bytes -
`07`, whether the release names an address, whether the other witness does, and
whether the two are the same - and answers 1 use it, both agree; 2 one witness
alone named it, and the page says which; 3 they disagree, so the file has no
address; 0 neither named one. `concurHolds` (`app/src/Proofs/Concur.lex.tex`)
proves no input reaches `breaksConcur`: never "use it" while both named one and
they differed, never "use it" while neither did, never "one alone" while both
or neither did, and never "none" while one did.

The second witness is kept out of `files[].sha256` on purpose. `edge/edge.mjs`
reads that field to decide whether a file is an LFS file, which decides which
ETag `HK-08` hands a Hugging Face client; writing addresses there would change
the ETag for fourteen of gpt2's twenty-six files and break the wire the edge
tests pin. It goes in a `witnesses` block, with the party that gave it and the
day it was read, and the record format is `hologram.hub.release/v3` so a cached
v2 record is rebuilt rather than reused.

Measured on a six-record index built from this tree: four releases gained a
second witness, 48 addresses were filled, and no two witnesses disagreed. On
the model page for `openai-community/gpt2`:

    25 of 26 files carry an address a reader can check.
    11 agreed by gethologram.ai and pirateface.co
    14 from pirateface.co alone
    1 with no address
    pirateface.co, read 2026-11-14

One parameter name had to change. `first` is a glossary term, so
`(first =? 1)` parsed as an application and LexLean refused `=?` as not a term
(`LLP2001`). The parameters are `ours`, `theirs` and `same`.

### The gate, and the defect that proves it fails

Planted defect: make `concur` use the address whenever both witnesses name
one, agreement or not, in the generator and in its reference implementation
together, so the acceptance vectors agree with the lie and only the proof can
catch it.

    ("((ours =? 1) && (theirs =? 1))", "1"),   // was: if same then 1 else 3

    $ just app
    LLV7002: Lean rejected `HologramHubKernel.Proofs.Concur` (error):
      omega could not prove the goal: No usable constraints found.
    PP5001: LexLean verification failed
    error: recipe `app` failed with exit code 1

Restored, the gate passes. Worth recording how this had to be measured:
`prismpm build` published the defective kernel without complaint, because
build compiles the guest and does not run the proofs. Only `prismpm verify`,
which `just vv` reaches through `just app`, refuses it. A green build is not a
green proof.

## The listing, with Hugging Face switched off

With Hugging Face unreachable the hub answered `/api/models` with fifty rows
of seven keys, no `Link` header, and silence for `filter`, `sort`,
`direction`, `full`, `config` and `expand[]`; it also answered 200 where
Hugging Face answers 400. The inventory called it a different endpoint, and it
was.

It answers from the browse shards now, the same rows the page draws, so the
listing a person sees and the listing a tool gets are one set of facts. The
query it takes is the kernel's (`listQuery` on screen 4), so the docs page and
the answer cannot disagree about it.

Measured against huggingface.co on 2026-11-13, the same request to each:

| Request | Hugging Face | This hub, Hugging Face off |
| --- | --- | --- |
| `?limit=2` | 200, eleven keys, `Link` next | the same eleven keys, in the same order, with a `Link` |
| `?sort=trending` | 400 | 400 `BadRequest` |
| `?direction=1` | 400 | 400 `BadRequest` |
| `?full=true` | 200, sixteen keys | the same sixteen keys, in the same order |
| `?expand[]=lastModified` | `_id, id, lastModified, trendingScore` | identical |
| `?expand[]=downloadsAllTime` | `_id, id, trendingScore, downloadsAllTime` | identical |
| `?expand[]=downloads&sort=downloads` | `_id, id, downloads` | identical |
| `?expand[]=safetensors&expand[]=gguf` | `_id, id, trendingScore, safetensors` | identical |

Two behaviours had to be measured rather than guessed. An expansion comes back
with the identity, the key the answer was sorted by, and the fields asked for
that the model has - a field it has not is left out, not sent as null. And the
keys follow the record's own order, which is the order `full=true` answers in,
with a field that order does not name coming after it. Both are now what the
hub does.

Three routes the inventory found unanswered now answer from the index:
`/api/models-tags-by-type` (the tags the listed models carry, by kind),
`/api/quicksearch`, and `/api/models/{repo}/commits/{revision}`, which returns
the one commit the index holds and says `X-Hub-Partial: history` rather than
implying the repository has had one commit.

### The gate

`tests/edge/listing.mjs` runs the edge with Hugging Face drained and checks
twenty-one things: the row shape, each accepted sort and the order it
produces, the two refusals, `filter`, `author`, `full`, `config`, `expand`,
the cursor and that the next page is new rows, the taxonomy, quicksearch and
the commit. It runs in `pages.yml` after the deploy, against the published
holo and the published index.

## One index, two readers

The browse page drew 500 rows copied at deploy while the signed index held
400 releases and the wire answered from a third place, so a search could miss
a model the hub could serve and a deep page had nothing behind it. The page
now reads the index.

`tools/index.mjs` writes browse shards beside the records: one row per release,
derived by `tools/facets.mjs`, which is also the only place the hub decides
what a model's task, size, family, architecture, languages, format and licence
are. The root names each shard by the hash of its bytes and names the rule
that produced the rows (`rules: hologram.hub.facets/1`), so a reader can tell
which opinion it is looking at. The signature over the root now covers the
listing as well as the releases.

The page checks both. A shard is drawn only when its bytes are the ones the
root names, judged by the kernel's accept rule (`HK-10`, the same rule a
download goes through), and the root's signature is checked with the pinned
Sigstore roots from screen 3 and the kernel's trust rule (`HK-14`). The lead
row says which of the two it is holding: `Signed listing` or `Unsigned
listing`, with the row and shard counts and the rule behind it.

Because the rows come from records rather than a catalogue copy, `sort=modified`
returns: the record carries `lastModified` and the copy never did.

### The gate, and the defect that proves it fails

`tests/index/shards.mjs` reads an index the way the page does, then copies it,
changes one row's licence, leaves the root alone, and reads it again.

    ok   the root names its browse shards
    ok   the root names the rule that derived them
    ok   every shard is read
    ok   a row carries what the page filters on
    ok   a row's counts name the host that measured them
    ok   a changed shard is refused

The same defect was planted in the browser against the preview: one row's
licence changed in `data/index/browse/0.json` and the root left as it was. The
page drew no cards and said

    the index shard browse/0.json does not match the signed root

Restored, it drew all six rows again. The step runs in `pages.yml` between
building the index and signing its root.

## The query a link carries (HK-16)

The Phase 1 inventory measured a Hugging Face browse link losing everything it
carried when the host was changed: `?pipeline_tag=text-generation&num_parameters=6B,32B&sort=modified&p=2`
left the hub showing all 500 rows with no filter pressed, sort Trending, page
one, and rewrote the address bar to `/models/` with no query at all. The hub
read `tasks`, `params` and `page`, and dropped silently what it did not know.

The parameter names are now Hugging Face's own, read from its browse page's
hydration props on 2026-11-13 (`activeFilters`): `pipeline_tag`,
`num_parameters`, `library`, `language`, `license`, and `author`, `search`,
`sort` and `p` beside them. The slider writes a pair of the stops' own labels,
as Hugging Face writes it. The hub's own facets - status, source, format,
family, architecture, modality, release recency - wear a `hub_` prefix, so
nothing a copied link carries can collide with one.

`sort=modified` is left out rather than accepted and answered with some other
order: the copied catalog carries no last-changed date. The signed index does,
so it returns when the page reads the index.

`queryHolds` (`app/src/Proofs/Query.lex.tex`) proves the table is sound:
`facetParam` reads the facets in the order the screen lists them, `paramFacet`
reads them back from the parameter names in their own order, and no input
reaches `breaksQuery`, so every facet maps to one parameter and that parameter
maps back to it. Two facets sharing a parameter leaves the second without a way
home and the proof fails, which is how a collision is caught.

The first statement of the claim was the obvious one - read the parameter
from the facet, read the facet back from the parameter, and ask that it is the
one you started with - and Lean refused it (`LLV7002`): `omega` cannot see
through an `if` whose scrutinee is itself an `if` chain, so it printed a
counterexample made of the whole nested table. The claim is now stated without
the nesting: every facet's parameter is one of the parameters, and no other
facet has the same one, each comparison against a literal. It proves the same
thing - a map that is total and injective is a map that round-trips - and
`omega` proves it in seconds.

The gate refused the first generated module as not canonical (`LLL1003`):
`lexlean fmt` keeps a proof's definitions on one line while they fit in 100
columns, and the generator went straight to one definition per line. The
generator now matches the formatter, so the modules are canonical as written
rather than after a pass.

## A record the index may answer from (HK-15)

The Phase 1 inventory (`docs/phase1-models.md`) measured the hub describing a
model it had indexed worse than one it had never seen: `GET
/api/models/openai-community/gpt2` returned fifteen keys from the index and
twenty-four when it passed through to Hugging Face, and an indexed answer
carried neither `config` nor `cardData` nor `safetensors` nor `lastModified`.
The edge preferred the index whatever the index held.

The kernel now decides that. Operation 6 takes twelve bytes — one per field of
a release record, in the order the docs screen lists them, then one byte for
whether the source dialect can be asked — and answers 1 answer from the index,
2 ask the source dialect, 3 answer from the index and say the answer is
partial. `completeHolds` (`app/src/Proofs/Complete.lex.tex`) proves that no
input reaches `breaksComplete`: the answer is never 1 while a field is absent,
never 2 while the dialect cannot be asked, never 3 while it can, and is always
one of the three. Lean observes `Classical.choice`, `Quot.sound` and
`propext`, which is what the module declares. `prismpm build` accepted the
proof with only the first two declared; `prismpm verify`, which `just vv`
runs, refused it with `LLV7005` until the third was added, so the exact axiom
policy is checked by the gate and not by the build. The conformance test pins
that list too, so `app/tools/write_tests.py` had to be run again and the test
reformatted; the gate refused the stale pin in between.

The record itself grew to carry the ten fields (`tools/index.mjs`, format
`hologram.hub.release/v2`): the revision, every file, the tags as published,
the task, the library, the config, the card's front matter and the address of
its bytes, the parameter counts, the last change and whether the publisher
gates access. Two calls per release now, the repository and the tree, where
there was one. The card's bytes are not copied; the record names the file and
the git blob address its bytes must have, so a reader fetches it from any
source and checks it.

The counts of another host's traffic moved under `observed`, which names the
host that measured them and the day they were read. Before this, `likes` and
`downloads` sat beside the hashes as though the index had established them.

### The edge is older than the kernel it meets

The `edge` workflow starts the edge against the *published* holo, not the one
built from the commit under test, because that is how the edge is deployed:
separately, and against whatever kernel the hub is serving. The first push of
this work therefore failed it (run 43453813350, 2026-11-13):

    TypeError: Cannot read properties of undefined (reading 'fields')
    '[Errno 111] Connection refused' thrown while requesting HEAD
      http://127.0.0.1:8787/openai-community/gpt2/resolve/main/config.json

The edge read `docs.record` from screen 4 and the deployed kernel, built
before the record block existed, did not carry one; the start threw and every
client request met a closed port. The deploy itself had already passed, so
this was the only gate that could catch it.

The edge now takes a kernel that does not know operation 6 as one that cannot
answer the question: the plan falls back to answering from the index, which is
what it did before. `tests/edge/older-kernel.mjs` pins the start path against
whatever is published.

### The gate, and the defect that proves it fails

`tests/edge/complete.mjs` copies the index, removes one field from one
record, recomputes that record's hash in the root, serves the copy, and asks
the edge for both repositories with Hugging Face unreachable.

Measured on 2026-11-13, against the holo built from this tree and a five
record index:

    ok   a complete record answers from the index
    ok   the answer carries config, cardData, safetensors, lastModified, tags, siblings
    ok   downloads come from the observation
    ok   an incomplete record still answers
    ok   and names the field that was removed
    ok   and does not invent the field

Planted defect: in `fromIndex`, drop the partial header and answer as though
the record were whole.

    const headers = {};   // was: plan === 3 && missing.length ? { [partialHeader]: ... } : {}

    $ node tests/edge/complete.mjs <holo> <index>
    FAIL and names the field that was removed: null
    exit 1

Restored, the same command exits 0 with every check passing. The step runs in
`pages.yml` after the deploy, against the published holo and a two record copy
of the published index.

## The look, measured against gethologram.ai

The site's look is the live hub's own, not an imitation of it: `web/hub.css`
is gethologram.ai's `chrome.css` and `styles.css` (read on 2026-11-13),
trimmed to the parts this hub draws, and `web/icons.mjs` is its icon set and
its card mesh, which seeds a surface from each entry's address so the same
entry draws the same surface. The marks on the cards and on the landing strip
are the owners' own: Hugging Face names one avatar per owner
(`/api/organizations/{owner}/avatar`, then `/api/users/{owner}/avatar`), the
CDN serves one original at 200 px, and `tools/web-data.mjs` copies those bytes
whole. Which owners to fetch is read from the signed index the deploy is
assembling, not from the live hub's catalogue, so a mark is never kept for a
row the page does not draw. Measured on 2026-11-14 against the published index
(400 records, 210 distinct owners): 209 marks, 1,121 kB, one owner without a
mark and keeping its initials. The earlier figure of 249 files and 1.3 MB,
measured on 2026-11-13, was over the live hub's 500 catalogue rows, which is a
different and larger set of owners.

The filters are grouped as Hugging Face groups them, and the facet values are
derived rather than taken, because the hub's API does not carry them. Measured
against the live hub's own prepared catalogue on 2026-11-13, for the rows both
hold: the format counts agree exactly (Safetensors 187, GGUF 125, ONNX 5,
MLX 3), and task, family and architecture agree after three fixes — tasks are
mapped by an explicit table rather than by pattern (the live hub reads
`zero-shot-classification`, `video-to-video` and `image-to-3d` as neither
Text nor Video), a family keeps the version glued to its name ("Qwen 3.8", not
"Qwen 3 8"), and one spelling per family is chosen by count, so "MiniMax" and
"Minimax" are one facet and not two.

The holo grew from 81,413 bytes to 88,280 as the screens took the new facets,
the parameter stops and the theme panel's words. GitHub Pages serves it
gzipped, so what a visitor downloads went from 22,901 bytes to 23,085: the
proof page's Lighthouse budget (122,880 bytes of transfer, 100 ms of total
blocking time) is measured on that.

The theme panel is the Prism frame's, reached through the frame's Unsplash
worker (`prism-unsplash.trinity-03d.workers.dev`), which answers
`Access-Control-Allow-Origin: *` and holds the one key every Prism app shares,
so no page here carries one. Measured on 2026-11-13: a search returns nine
photos with their photographer and a placeholder colour, the chosen photo is
set as the wall through the worker's image route at this screen's own width,
and `POST /use?id=` reports the use as Unsplash's licence asks. A wallpaper
this site ships names no photographer, so it carries no credit line.

## Verify

`Verify` on a model page is decided by the kernel. The page fetches the
smallest file whose address is a SHA-256 from each source through the hub's
`/via/<source>` route and hashes it; each copy goes to `accept` (`HK-10`), and
the four results go to `verdict`, a five-byte request `04 r0 r1 r2 r3` (0
unreachable, 20 delivered, 21 quarantined) answered with one byte: 1 verified,
2 mismatch, 3 unreachable, 0 invalid. `verdictHolds` (`HK-13`) states that 1
needs a delivered copy and no quarantined one, and that any quarantined copy
gives 2 (or 0 when another result is invalid). Lean proved it in 5 seconds with
`propext` and `Quot.sound`; seven verdict requests are acceptance vectors.

Measured on 2026-11-12 for `openai-community/gpt2` `config.json` (665 bytes):
Hugging Face, ModelScope and IPFS (Filebase) each serve the file to another
origin, and each copy hashes to the address in the hub's index,
`0daed7749b4f…`.

## Holo size and the proof page's budget

The first push of `Verify` (commit `0b8beeb`) failed two gates in CI, and both
are fixed in the next commit:

- `audit-bootstrap` refused `pages.yml` because the new `smoke` job checked out
  without `fetch-depth: 0` ("omits complete history or retains checkout
  credentials"). The job now fetches complete history.
- Lighthouse on the proof page measured total blocking time 118 ms against the
  100 ms budget (performance 0.99). The holo had grown to 201 KB because each
  screen was written as hundreds of short text pieces, which compiled to a
  152 KB guest. Each screen is now one string literal (LexLean takes printable
  ASCII with `\"` for a quote; other characters are hex), `Site.lex.tex` went
  from 37 KB to 11 KB, and `gen_site.py` refuses a screen that holds a
  backslash, which a LexLean string cannot.

## Registry, Apps and Buckets

The three remaining header items are now routes the kernel renders (routes 5
to 7), so `navHolds` and `linksHold` (`HK-11`) cover every header item; both
were proved again (3 s and 2 s, `propext` and `Quot.sound`). The live hub's
`/registry/data/images.json` (3.1 MB, 2,149 entries) and `/spaces/spaces.json`
(12 apps) send no CORS header, measured on 2026-11-12, so `tools/web-data.mjs`
copies them at each deploy, keeping only the fields the screens read (1.3 MB,
237 KB compressed). The object store `/api/v1/objects/{id}` sends
`Access-Control-Allow-Origin: *`, so Buckets checks an object in the browser:
the catalog object `blake3:5d1685…` (544,627 bytes) is fetched, hashed with the
vendored BLAKE3 and judged by `accept`.

## Signed manifests

`trust` (request `05` plus ten bytes: whether a bundle exists, seven checks,
the signature kind and namespace ownership) answers 0 not signed, 1 witnessed,
2 published or 3 does not check out. `trustHolds` (`HK-14`) states that 1 and
2 need every check, that 2 needs a publisher's signature from the namespace
owner, and that a witness (kind 1) never gets 2. Lean proved it in 2 seconds
with `Classical.choice`, `Quot.sound` and `propext`; eight trust requests are
acceptance vectors.

`web/sigstore.mjs` was tested on 2026-11-12 against the real bundle GitHub
holds for the deployed holo (`sha256:ba7cecaa…`, signed by `pages.yml`): every
check passed; one flipped byte in the holo failed only the subject check; a
different workflow identity failed only the identity check; an edited
statement failed the log, signature and statement-type checks. The pinned
roots are the public-good Fulcio intermediate (valid from 2022-04-13) and the
Rekor key `c0d23d6a…` from Sigstore's trusted root.

`tools/manifest.mjs` was run on `BAAI/bge-small-en-v1.5`: 14 files, 12
re-hashed and matching Hugging Face's addresses, 200 tensors; the 133 MB
safetensors file took 66 s from this machine. The first full run stalled on
the network for 15 minutes on `openai-community/gpt2`, so the tool now prints a
line per file. The bundle a deploy signs is only produced in CI, where the
workflow has an OIDC identity; locally the page shows the manifest as not
checking out, as it should without a signature.

## The edge runner

Measured on 2026-11-12 with `huggingface_hub` 2.4.0 and `hf_xet` 1.8.0 on
Windows, the edge on Node 22 with the published kernel (59 examples replayed at
start). `tests/edge/observe.py` records fourteen things a client sees (two
file hashes, file metadata for a small and a large file, a commit-prefix
revision, the model's commit, the file list, a filtered snapshot, an LFS
download, cache blob names, a search, and the exception class for a missing
repository, file and revision and a gated repository); all fourteen equal
huggingface.co's through the edge, and all thirteen that apply equal them with
every file pinned to IPFS. On Windows without symlinks the cache blob names
are empty on both sides; on Linux (CI) they are the ETags.

Found while testing: `huggingface_hub` follows a redirect to a Hugging Face
host during its HEAD and then reads that host's headers, including
`X-Xet-Hash`, so a file the kernel sends to Hugging Face is downloaded through
Xet with a read token from the edge's endpoint. The edge first refused that
token request and the download failed; it now passes it through. The same
behaviour meant a planted defect (the git blob hash sent as a large file's
ETag) passed the comparison through Hugging Face; the comparison pinned to
IPFS failed on it (`large file metadata`), and that comparison is part of the
gate.

## The signed index and Hugging Face switched off

Measured on 2026-11-12 with a 14-model index built locally (`tools/index.mjs
<dir> 12` plus the witnessed models) and the edge started with Hugging Face's
API off and Hugging Face drained. Because the index's signature is made only in
CI, this run adopted the unsigned local index through
`adoptUnsignedIndexForTests`, which the server never calls. The kernel sent
`openai-community/gpt2`'s `config.json` and `model.safetensors` to ModelScope
and `.gitattributes`, which ModelScope does not hold, to IPFS; refs and the
file tree came from the index. `huggingface_hub` 2.4.0 against that edge
matched huggingface.co on all eleven checks that apply to an indexed model
(file hashes, file metadata, commit prefix, model commit, file list, snapshot,
cache blob names, and the errors for a missing repository, file and revision).
The `offline` job in `pages.yml` repeats this after each deploy against the
published, signed index.

## A source no redirect can name (HK-19), and the runner that can reach it

The edge cannot use Pirate Face, and measuring why decided the whole design.
A magnet link is not something a `302` can point a Hugging Face client at, so
the obvious bridge is BEP-19: Pirate Face's magnets carry a web seed, and a web
seed is plain HTTP. Measured 2026-11-14 on `Qwen/Qwen3.8-27B`, the web seed
`https://pirateface.co/api/ws/Qwen/Qwen3.8-27B/1d4bf0f2.../config.json` answers
`302` to `http://187.127.110.248:8787/...`, a volunteer on plaintext HTTP, the
same address on three consecutive calls; following that one hop returns, from
`BaseHTTP/0.6 Python/3.12.3`, a second `302` to
`https://huggingface.co/Qwen/Qwen3.8-27B/resolve/1d4bf0f2.../config.json`. The
same for a 3 GB weight file. Zero bytes came from the swarm. Adding that as a
vetted HTTP source would have built a failover path that ends at the host it
was failing away from, and `HK-07` would have preferred it. One model at one
moment, so not the whole catalog - but enough to stop building on it.

So the swarm is reachable only by a runner that holds bytes, and `runner/` is
that runner. The kernel needed one new theorem for it to be safe.

The resolve request has exactly four source slots (`app/tools/gen_kernel.py`,
bytes 8 to 23, four fields each). `edge/edge.mjs` names three and pads the
fourth with zeros, so one was free; the runner uses it for `pirateface`. A
fifth would move the request from 104 bytes to 108, change the "no source"
sentinel from 4 to 5 in every response and every pinned vector, widen operation
4 from five bytes to six, and re-prove `Vetted`, `Sound`, `Pin` and `Healthy`,
each of which names the four slots explicitly. Nothing here needed that.

`pirateface` is never vetted, and that is what the word means: a vetted source
is one the edge may redirect a client to. `HK-04` therefore keeps the swarm off
the edge for every input, already proved, with no new code. What was missing is
the other half. `eligible` read `holds && !failed && (runner || vetted)`, so a
local runner could fetch from a source nobody vetted for a file the record
gives no address for - and then the only thing standing between the swarm and
the cache is a check written by hand. `HK-19` closes that: `eligible` now reads
`holds && !failed && (vetted || (runner && entry == 2))`, and `addressedHolds`
proves no input reaches `breaksAddressed`, which is a chosen source that is not
vetted for a file the record does not address.

This is not a hypothetical. Running the runner against the published holo,
which predates `HK-19`, a request for `openai-community/gpt2/config.json` with
the HTTP sources failing reached the swarm - and `config.json` is a small file
with no SHA-256 in the index. The rule changes real behaviour on a real
request.

An independent reference implementation of `select` was enumerated over every
input it reads: 2,359,296 combinations of runner, pin, entry and the four
sources' sixteen bits. No input met `breaksAddressed`, `breaksVetted`,
`breaksSound`, `breaksSourced`, `breaksPin` or `breaksHealthy`. The planted
defect was to drop the address requirement, leaving `vetted || runner`: 110,336
inputs then met `breaksAddressed`, the first at `runner 1, entry 0`, with slot
three holding the file and vetted by nobody. The condition is not vacuous.
`kernel_hk_19` pins its exact text, and `kernel_vectors_match_reference`
requires the holo's 68 vectors to be the reference's; two of those vectors are
new, a local runner and an unvetted source with and without an address.

Proved on 2026-11-14 in the SDK image `prismpm.lock` pins, with LexLean 0.3.0
and Lean 4.32.1. Before `HK-17` merged, `lexlean verify` verified 24 modules
in 7 minutes 6 seconds, attestation
`e5567e6d7160658bc286b6cf19a81840c0e902bfc9635930c51de207fc945c02`. With the
second witness merged the model is 25 modules, and `lexlean verify` verifies
them in 7 minutes 26 seconds, attestation
`eb7679443cadc1280bf9d201bd3c57a9924279d746fc59a44b00a42111c2f195`. That is
the attestation for this tree. The earlier figure is kept because the mount
measurement below was taken against the model it names. `addressedHolds` is proved by
`linear_arithmetic` on `Quot.sound` and `propext`, as `kernel_hk_19` requires.
`lexlean fmt --check` and `lexlean lock --check` pass, and
`cargo test --workspace` passes with `kernel_hk_19`, `kernel_hk_17` and
`index_hk_18` together, 19 in the kernel suite.

The planted defect was then run through the same gate. Weakening `eligible`
in `src/Kernel.lex.tex` to `(vetted =? 1) || (runner =? 1)`, which is what it
said before `HK-19`, and leaving every proof untouched, `lexlean verify`
refused in 2 minutes 58 seconds with `LLV7002`:

    Lean rejected `HologramHubKernel.Proofs.Addressed` (error): omega could
    not prove the goal: a possible counterexample may satisfy the constraints
    0 <= a <= 1 where a := facts.entry
      --> src/Proofs/Addressed.lex.tex:15:1

`entry` is 0 when the record has no entry for the file and 1 when the file is
small, so the counterexample Lean names is exactly the case the claim is
about: a file the record gives no address for. Restored, the tree verifies
again with the attestation above. The gate can fail, and it fails for the
right reason.

The other six parts of `just vv` pass in the same image: `fmt-check`, `model`
(`validate: every gate passed`), `template-check` (`template contract passed`,
`SDK lock is canonical and valid`), `lint`, `test` and `deny`. `just app` is
the part not run here, for the reason below.

Running LexLean on the Windows-mounted checkout is slower, not broken, and the
difference is worth stating because the first measurement taken here said
otherwise. `lexlean verify` on the mounted tree completed in 12 minutes 53
seconds; the same command on a copy of the model inside the container's own
filesystem took 7 minutes 6 seconds. Both answered with attestation
`e5567e6d7160658bc286b6cf19a81840c0e902bfc9635930c51de207fc945c02` - the same
model, verified from two filesystems, to the same attestation. The second of
those runs was on the tree after the claim was renumbered from `HK-18` to
`HK-19`, which is the direct evidence that renumbering an id leaves the proved
artefacts alone.

That is worth stating as a rule, because the next person to renumber will
otherwise derive it the slow way. An id lives in exactly two places that are
written by hand - its row in `model/ids.toml` and its row in the `CASES` table
in `app/tools/write_tests.py` - and in the files generated from those two. It
never reaches the Lean: `gen_kernel.py` names invariants by module, not by id,
so `app/src/`, `app/tools/vectors.json` and `app/lexlean.lock` come out byte
for byte the same. A renumbering is therefore a documentation change wearing a
model change's clothes, and it needs no new proof. The check is the attestation
not moving, and the gate will say so by not moving it.

An earlier run of that same command on that same mount used no CPU at all for
twenty minutes and was abandoned. It overlapped a `prismpm verify` working the
same mount from a second container. A process blocked in I/O wait accrues no
CPU time, so `docker top` shows `00:00:00` for one that is stuck rather than
idle, which is what made it look like a hang rather than a wait. Contention on
the mount is the likely cause; one sample each way does not establish it, and
it is recorded here as unverified. What is established is that the mount alone
does not stop `lexlean verify`.

A third run narrows it further. The merged model, 25 modules, verified on the
same mount in 7 minutes 26 seconds against the 12 minutes 53 seconds the
24-module model took, because `.lexlean` was warm by then. Most of the mount's
cost is writing the staging tree, and it is paid once rather than per run.

Do not copy the whole of `app/` to work around it. `app/target` is 1.7 GB after
a `prismpm verify` and walking it over the mount takes minutes; `src/`,
`language/` and the five project files are enough, and that copy takes six
seconds.

`runner/swarm.mjs` is a leeching BitTorrent client with no dependencies, which
matters because this repository ships none: `package.json` has two
devDependencies and nothing at run time. It announces to an HTTP tracker,
speaks the peer wire protocol over TCP, and hands on a piece only when its
SHA-1 equals the hash the infohash committed to. `runner/torrent.mjs`
recomputes that infohash from the metadata's own bytes, so a `.torrent` from a
host nobody trusts is refused unless it hashes to the infohash the magnet
named; `tests/runner/torrent.mjs` plants a single flipped byte in one piece
hash and requires the refusal. It does not seed, speak UDP trackers or the DHT,
or use web seeds, for the reason measured above.

Measured live on 2026-11-14 (`tests/runner/live-pirateface.mjs`, not part of
`just vv` because it needs real peers): `openai-community/gpt2` at revision
`607a30d783df`, which is the revision the hub's own record names, 6 seeders,
infohash `008ff5a52ed1f80a72e74b23acc3830d12135162`, a 28,407-byte `.torrent`
whose info dictionary hashes to that infohash, 25 files and 1,343 pieces of
4,194,304 bytes over 5,632,416,850 bytes. The HTTP tracker named 7 peers, and
two pieces - 8,388,608 bytes - arrived in 10.0 seconds, each matching its
committed hash.

The whole path, measured 2026-11-14. A request to
`/via/pirateface/openai-community/gpt2/resolve/main/64-8bits.tflite` answered
`200` with 125,162,496 bytes in 47.8 seconds, from 7 peers over 30 pieces, and
the bytes hash to `c966da3b74697803352ca7c6f2f220e7090a557b619de9da0c6b34d89f7825c1`,
which is the address the signed index names. Every piece was checked against
the infohash on the way in and the whole file against the record before any of
it was served. That is a model weight file fetched from a BitTorrent swarm and
handed to a Hugging Face client, with nothing trusted along the way.

The same request from `huggingface_hub` 2.4.0 fails, and the reason is worth
recording because it is not a defect in either side. A file is served only
after all of it has been checked, so a cold fetch answers nothing for 48
seconds; the client's read timeout is ten, and it sees silence rather than
progress. It then retried, and each retry started another download of the same
torrent: four concurrent fetches competing for the same four seeders, reported
as `the swarm delivered 0 of 30 pieces before the deadline`.

Streaming pieces as they arrive would fix the timeout and break the claim.
BitTorrent checks each piece against the infohash, so streamed bytes would be
intact, but the infohash comes from the swarm's own index and only the address
in this hub's signed record says the torrent is the file it claims to be.
Streaming sends bytes before that question is settled, which is what `HK-19`
exists to prevent. So the wait stays and moves to `runner/pull.mjs`, which is
not a Hugging Face client and does not mind waiting; afterwards the bytes are
in the cache under their address and a client is answered from them at once.

Two changes came out of that run. Fetches are now coalesced per address, so a
retry joins the download in flight instead of starting a rival one. And the
fetch verifies and moves the bytes into the cache before it returns, because
the first version of the coalescing handed waiters a path that the request
which started the fetch was about to rename - a race that only exists once
more than one request can want the same file, which is exactly what a retrying
client produces.

The three steps together, measured 2026-11-14 on one machine. Ask what the
swarm has: `/api/swarm/openai-community/gpt2` reports the revision matching the
hub's record, 4 seeders, and the infohash recomputed. Pull it:
`runner/pull.mjs ... --via pirateface` fetched 125,162,496 bytes in 42.1
seconds and left them in the cache. Use it: `huggingface_hub` 2.4.0 with
`HF_ENDPOINT` pointed at the runner and no pin at all returned the file in 2.6
seconds, hashing to the address the signed index names. The client was not
modified, told nothing about torrents, and never saw one.

Discovery is the other half and is reported apart from it, because peers decide
whether bytes can be fetched and addresses decide whether they can be believed.
`node runner/discover.mjs qwen` found 67 models with a torrent. For
`openai-community/gpt2`, `/api/swarm/{repo}` reports the revision matching the
hub's record, 4 seeders, the infohash recomputed from the metadata, 25 files,
5,632,416,850 bytes over 1,343 pieces, and `servable` as 11 addressed of 26
files. A model with peers and no address is one that can be downloaded and not
checked, and it is printed as that rather than as a result.
`tests/runner/discover.mjs` covers the parsing, the revision mismatch, the
absent repository and the tampered torrent in 5 checks with no network.

What a Hugging Face client sees is the point, and it sees nothing. Measured
2026-11-14 with `huggingface_hub` 2.4.0, `tests/edge/observe.py` run against
huggingface.co and against the local runner, and `compare.py` over the two:
14 of 14 checks identical - file hashes, large and small file metadata, an LFS
download, the commit prefix, the model commit, the file list, the snapshot,
the cache blob names, the search, and the errors for a missing repository, a
missing file, a missing revision and a gated one. The runner reported no
failed source in that run, so every byte it passed on had matched its address
first.

Two defects were found by running that comparison rather than by reading the
code. A HEAD was answered by downloading the file: `huggingface_hub` sends one
before every download, so describing `model.safetensors` fetched 548 MB and the
client timed out. A HEAD now answers from the record alone, and
`tests/runner/serve.mjs` requires the cache to be empty afterwards. The other
was an import removed while refactoring, which made every HTTP source fail and
sent the kernel to the swarm for a file it should not have been asked for.

A fourth was found by the live check, and only by it. A peer whose TCP
connection never established left its promise pending: a socket's `setTimeout`
in Node is an inactivity timeout and does not cover connecting, so an
unreachable peer held the whole download open until the operating system gave
up minutes later. Both pieces had already arrived and been verified; the run
simply never finished. The connection now carries its own deadline, and a
socket that closes before the handshake is a failure rather than silence. The
same run also caught a scope error in the fix for it, which made every peer
fail on its first byte: with the error swallowed per peer, the only symptom was
a swarm that found seven peers and downloaded nothing.

A third came out of writing the tests. The runner was marking a source that
timed out or answered 404 as having failed verification, which is the kernel's
`failed` bit and a lasting judgement about that copy. Not being able to reach a
source is not evidence that it sent the wrong bytes. `failed` is now set only
when bytes arrive and do not match, and a source that could not deliver is
marked as not holding the file for that request alone. The test that caught it
had asserted the wrong thing and passed for the wrong reason: Hugging Face is a
candidate for any file an index record lists, whatever sources the record
names, so the case that was meant to leave the kernel with nothing had in fact
left it with one.

`tests/runner/serve.mjs` runs the whole path against one source that serves the
bytes the record addresses and one that serves something else: 10 checks
against the published holo, with `tests/runner/torrent.mjs` at 10 and
`tests/runner/uor.mjs` at 7. A pinned source that sends other bytes is refused rather
than served; with the good source drained, the kernel reaches the healthy bad
one first, the runner refuses its bytes, and `HK-05` sends it back to the
drained source, which has them. A warm cache does not override a refusal: the
cache is a shortcut, and a delivered file always has a source (`HK-02`,
`HK-05`).

Not established here: `prismpm --project app verify` did not complete on this
machine. It ran Lean on the generated kernel and then stopped making progress
in a later stage, which matches what this file already records about the
Hologram oracle stage on a Windows-mounted checkout. `lexlean verify` completes either
on the mounted tree or on a copy inside the container, as above. The holo was
therefore not rebuilt here, so `tests/runner/kernel.mjs`, which pins the
answers `HK-19` changes, has not been run against a holo that contains it. The
other runner tests ran against the published holo, as the edge tests do.

The second witness does not yet reach the runner, and saying otherwise would be
the easy mistake now that `HK-17` is on main. `tools/index.mjs` keeps a second
witness's addresses in `record.witnesses[].addresses[]` and deliberately out of
`files[].sha256`, because the edge reads that field to decide whether a file is
an LFS file and so which ETag `HK-08` hands a client. The runner reads
`files[].sha256` too. So for the fifteen `openai-community/gpt2` files Hugging
Face gives no address for, `entry` is still 1, `HK-19` still keeps the swarm
off them, and the swarm serves the eleven addressed files and not the other
fifteen.

Closing that is not a matter of reading the other field. `entry` carries two
meanings at once - whether the file is LFS, which decides the ETag, and whether
the record addresses it, which decides `HK-19` - and they have been the same
thing only because both came from the LFS pointer. A second witness separates
them. Setting `entry` to 2 because a witness named an address would change the
ETag for those fifteen files and break the wire the edge tests pin, which is
the trap `tools/index.mjs` already names in its own comment. The honest fix is
a separate `addressed` fact in the resolve request, which moves it from 104
bytes to 108 and re-proves every theorem that names the slots. That is a change
of its own and is not made here.

## An address that outlives the host that gave it

Measured 2026-11-14 against <https://pirateface.co>: 669k models listed,
25,825 with a magnet, 38,257 seeding, against this hub's 415 indexed. So 3.9
per cent of the catalog has a torrent and the rest is a link to Hugging Face
and a checksum, both of which end when Hugging Face does.

`/api/models` is cursor-paginated and hard-capped at 30 rows; `limit`,
`seeded`, `filter`, `sort` and `hasTorrent` were each passed and each ignored,
so a full sweep is about 22,300 requests. `sitemap.xml` has 42 entries and
lists no models. `/s/<query>` returns only models with a magnet, which makes it
a magnet-only view but a query-driven one.

Indexing that catalog is the wrong goal, and the reason is the one that
decides the design. A model is self-verifying only against a digest from
somewhere other than the party serving the bytes, so Pirate Face's own SHA-256
cannot check bytes from Pirate Face's swarm. `HK-19` already says it in the
kernel's terms. While Hugging Face answers, the runner asks it for the address
and the swarm for the bytes and they are different parties; when it stops,
there is no second independent answer and the swarm is refused.

So two things are built and kept apart. Discovery is answered live -
`/api/swarm/search?q=` relays the catalog with `claimedBy` naming the party and
`checked` false - and covers all 669k with no index and nothing to go stale.
Addressing is written down, because it is the part that expires:
`tools/swarm-index.mjs` records `{ repo, revision, files: [ { path, size,
sha256 } ] }` from Hugging Face's tree for the seeded releases. No magnet and
no infohash, which are fetched live and are not lost.

Measured on a two-page walk: 9 releases scanned, 9 with a torrent, 8 addressed
across 476 files, none already gone from Hugging Face. Run again against the
same output, 8 of 8 were reused and nothing was fetched, which is what makes
the nightly job cost the catalog walk and almost nothing else.

`tests/index/swarm-shards.mjs` is the gate. It checks every shard against the
root, that the root's count matches what the shards hold, that the snapshot
names Hugging Face as the source of its addresses, and that every row carries
a revision and at least one file with a 64-hex SHA-256 and a size - a row with
no address is useless and a row addressed by the swarm would be worse. The
planted defect is one byte inside one shard's first `"sha256":"`, which leaves
the snapshot parsing and describing the same releases; it was refused.

`runner/snapshot.mjs` is used in exactly one place: a release neither the
signed index nor Hugging Face can describe. `tests/runner/snapshot.mjs` checks
that such a release stops being answered as missing, that it then reaches the
question of which source holds it rather than failing before it, that a HEAD
is answered with the recorded address and revision and the SHA-256 ETag
`HK-08` gives an addressed file, that a file the snapshot does not list is
still not found and a repository it does not hold is still missing, and that a
shard which does not match the root is refused and the release goes back to
missing. Five checks, no network beyond the holo.

Not established here. The snapshot has only ever been built two pages deep;
the full walk has not been run, and its first run will take about two hours
before the reuse above makes it cheap. Nothing is published yet, because the
nightly workflow has not run, so `pages` finds no snapshot in the cache and
publishes none - which it is written to tolerate. And the predicate type
`https://hologram.foundation/hub/swarm/v1` is a constant in
`runner/snapshot.mjs` rather than a field of the kernel's trust policy: the
pinned Sigstore roots and the workflow identity are the kernel's, but that one
string is not, and moving it there is a model change that has not been made.

## Checking every address a record has, not the first one

A second witness made two things that had always been the same thing
different, and the difference is who chose a digest rather than how strong it
is.

`addressOf` on `claude/addressed-fact` returns the release's own
`files[].sha256` and, failing that, an address from any witness. There is one
witness on main and it is `pirateface.co`, which is also the operator of the
`pirateface` source. Measured on the live record for `openai-community/gpt2`:
`witnesses[0].source` is `pirateface.co` and 14 files are addressed by it
alone - `README.md`, `config.json`, `generation_config.json` and the rest of
the small ones. Letting a witness address stand for those files would have had
the runner fetch bytes from Pirate Face's swarm and check them against Pirate
Face's own digest.

Worse than that, it would have removed a check rather than added one. `check`
guarded the git-blob branch on `if (!address)`, so a non-null witness SHA-256
did not supplement the independent SHA-1, it replaced it. The comment above
`check` described the invariant - a source nobody vetted is never chosen for a
file with no SHA-256 - and the code did not enforce it, because `address` and
"independently addressed" were the same thing when it was written. A comment
that is true when written and silently falsified by a widening elsewhere is a
failure mode no gate here catches, and this is the first one recorded.

The hash question is not the one it looks like. The attack on a git blob
identity is a second preimage, not a collision: the genuine file already
exists, its digest is fixed in a signed record the attacker cannot author, and
the `blob <size>\0` prefix pins the length - which the record carries
separately as well. SHAttered was a chosen-prefix collision, which needs the
attacker to write both messages. Second preimage on SHA-1 is not broken.
Against an adversary who is the source, an independent SHA-1 is worth more
than a SHA-256 that adversary supplied, which is worth nothing.

So `check` now computes both digests in one pass over the bytes and refuses if
either fails, and refuses a file the record addresses in neither way rather
than passing for want of something to compare. `tests/runner/serve.mjs` lists
a file whose SHA-256 is right for the bytes the source serves and whose git
blob identity is not - which is what a witness supplying an address for bytes
it also serves looks like - and requires the refusal. It also lists a file
with no address of any kind and requires that, which until now was refused
only because a computed digest is not equal to `undefined`.

All 14 of those gpt2 files carry a 40-hex `gitSha1` and a size in the signed
record, so the independent address is written down here and does not depend on
Hugging Face still answering.

`tools/swarm-index.mjs` was recording only `f.lfs?.oid` and so kept weights
and dropped every small file. Measured on four releases: 99 addressed files,
57 by SHA-256 and 42 by git blob, where those 42 were being discarded. A
snapshot of 25,825 models' weights without their `config.json` and tokenizer
keeps the bytes and loses the models. Reading one gives a file with a SHA-256
an LFS entry and a file with only a git blob identity a small entry, so
`HK-08` hands back the ETag it would have.

## A fixture that agreed with the mistake

Checking every address a record carries shipped with a defect that refused
every weight file, and it reached main because the test that should have
caught it was written from the same misunderstanding as the code.

`gitSha1` is the git blob of whatever git holds for a file. For a file git
holds whole that is the content. For an LFS file git holds a 134-byte pointer,
so `gitSha1` hashes the pointer and says nothing about the bytes. Measured on
`openai-community/gpt2`: `64-8bits.tflite` is 125,162,496 bytes, its record
entry carries `gitSha1 90e59f00f62c654b1a88a5f127dff14df4611cdc` and
`pointerSize 134`, and fetching `/raw/<revision>/64-8bits.tflite` returns 134
bytes whose git blob is exactly that `gitSha1`. The pointer, not the content.

The new `check` compared the git blob whenever the record carried one, so for
every LFS file it hashed 125 MB of content and compared it to the hash of a
134-byte pointer. Every weight file would have been refused - the whole
capability, on main, for about twenty minutes.

`tests/runner/serve.mjs` passed throughout, because its LFS fixture set
`gitSha1` to the git blob of the content. The fixture was not wrong about the
code; it was wrong about Hugging Face, in the same way the code was, so the
two agreed. Rewriting the fixture to carry the pointer's hash reproduced the
failure immediately: the first case went from 200 to 503.

`check` now compares the git blob only where `entry` is not 2, which is
exactly where Hugging Face publishes no SHA-256 and the git blob is the only
address there is. Restored, a real LFS file and a real small file both serve:
125,162,496 bytes of `64-8bits.tflite` hashing to
`c966da3b74697803352ca7c6f2f220e7090a557b619de9da0c6b34d89f7825c1`, and
`config.json` at 665 bytes, with nothing refused.

The dual-address property moved to `tests/runner/check.mjs`, which exercises
`check` directly, because it cannot be reached through a record: a witness
address never lands in `files[].sha256`, so a small file with a SHA-256 beside
its git blob identity has no serve-path representation. Seven checks, covering
both addresses agreeing, each one disagreeing while the other agrees, the LFS
pointer case, a file with no address, a large file with no digest, and a file
of the right length holding other bytes.

The lesson is narrower than "test against reality". A fixture written by
whoever wrote the code tests that the code does what its author meant, and
that is worth something, but it cannot test whether the author understood the
format. The only thing that caught this was reading a real record and then
fetching the pointer to see what the field actually hashed.

## Prism accounts: the remembered passkey

The sign-in page (`identity/id.mjs`) remembers which passkey this device last
signed in with, so the browser asks for that one and skips its chooser, and
it names the device's authenticator ("Secured by Windows Hello"). The hint
must never decide that a device has no passkey: if it could, someone with an
account whose remembered passkey was removed would be sent to Create account
and end up with a second account.

| Gate | Planted defect | Result |
| --- | --- | --- |
| `npm run test:identity`, "a remembered passkey that is gone asks for any passkey, never straight to a new account" | the branch that forgets a remembered passkey which did not answer, removed from `run()` | rejected: `locator.waitFor: Timeout 10000ms exceeded` waiting for `#go-label` to read `Sign in`; restored, 20 of 20 pass |
| `npm run test:identity`, "a click the bar is redrawn under still opens the panel" | the frame before this fix, which opened the panel it was clicked on even after the bar was redrawn (found on holo-search: a first click right after load did nothing) | rejected: `not ok 2`, waiting for `#account-panel:popover-open`; fixed, 21 of 21 pass |
| same test, after the account panel became a centred dialog and the button reads "Continue with Windows Hello" | the same branch removed again | rejected: the button read `Create account` where `Continue with Windows Hello` was required; restored, 21 of 21 pass |

## The workspace page

The standard page became the workspace: a header row, the app's surface
beside a rail for its result, actions and history, and a spec that opens
beside the window (the frame's window and bar narrow by `--prism-aside`)
and loads only when opened. Plain dark replaced immersive as the default
theme. The page gates were run on three apps built with these files, as
`frame-sync.mjs --pin` gives them (Leap year, Luhn check, Legal chess, each
with its own holo and LexLean source):

| Gate | Result |
| --- | --- |
| `node bootstrap/screens.mjs site screens`, six size classes in three themes, the spec open and closed | every class passes in every theme, all three apps |
| `lhci autorun`, three runs each | 100 in all four categories, CLS 0, LCP about 1.21 s; 105 KiB (Leap year, Luhn) and 122,701 of 122,880 bytes (Legal chess, whose live page was already within 1 KiB of the budget) |
| `npm run test:identity`, `npm run test:try` | 21 of 21, 1 of 1 |

The screens gate's new check, that the workspace fits the screen, was first
written as "the page does not scroll". A planted defect showed it could not
fail: the page hides its overflow, so a workspace taller than the screen is
cut off rather than scrolled.

| Gate | Planted defect | Result |
| --- | --- | --- |
| `screens.mjs`, the workspace fits the screen (scroll only) | `main` made 4 rem taller than the screen | passed: the defect went unseen |
| same, checking that `main` ends inside the screen and holds its content | the same 4 rem | rejected in all 18 cases: `the workspace does not fit the screen: the page would scroll or cut it off`; restored, the three apps pass |

Lighthouse found two more before the change was done: the display's type
shrank once the script set its width (CLS 0.009 on Luhn check, fixed by
setting the first width in the hashed stylesheet), and `app.mjs` crossed the
unminified-JavaScript allowance (2,458 bytes against 2,048, fixed by moving
the spec into `site/spec.mjs`, loaded on first open, and shortening comments).

## A newer frame may add a file

`frame-sync.mjs --pin` judged a target commit's lock by this checkout's own
frame list, so the first frame to add files (`site/spec.css`, `site/spec.mjs`)
could not be pinned by any app that had an older script. The target is now
judged by its own frame: its `frame-sync.mjs`, matched to its lock, names the
files, read as text and never run, and each must sit under `bootstrap/` or
`site/` (or be `lighthouserc.json`). `--check` is unchanged. Run against real
commits and against mirrors served with `PRISM_TEMPLATE_RAW`:

| Case | Result |
| --- | --- |
| the old logic with the old fourteen-file list pins `128d80d` | refused: `frame.lock at 128d80d… is not a prism/frame-lock/1 lock of this frame` (the defect) |
| the new logic with the old list pins `128d80d` | pinned; `--check` then passes, 16 files |
| the new logic pins back to `76bdeb0` | pinned; `site/spec.css` and `site/spec.mjs` reported as no longer part of the frame |
| a mirror serves `site/app.mjs` with one line added | refused: its digest against the lock's; nothing written |
| a mirror's lock names a file its frame does not | refused: the lock's list against the frame's; nothing written |
| a mirror's frame and lock both add `.github/workflows/x.yml` | refused: `names files outside the page`; nothing written |
| an untouched mirror | pinned |

## Indexing an owner whole

`manifests/owners.txt` names owners, not repositories; `tools/index.mjs` reads
it beside `manifests/models.txt` and indexes every public model Hugging Face
lists under each name (`GET /api/models?author=<owner>&full=true`, the Link
header followed to the next page, the same one-call-a-second throttle and the
same reuse of a record already written for the same revision). `HOLOGRAMTECH`
is the first owner listed.

Measured on 2026-11-14. `node tools/index.mjs <dir> 2` built 20 records: 2 from
the catalog, 3 witnessed, 15 from `HOLOGRAMTECH`, 4 of the 20 complete. The
owner's listing is case sensitive: `author=hologramtech` answers 200 with an
empty array, `author=HOLOGRAMTECH` answers 15 models.

| Gate | Planted defect | Result |
| --- | --- | --- |
| `node tools/index.mjs <dir> 2` with the new owner list | `HOLOGRAMTECH` misspelled as `HologramTech` in `manifests/owners.txt` | refused: `index: HologramTech lists no public model with a release; check the name in manifests/owners.txt`; restored, 15 models indexed under the owner |

`HOLOGRAMTECH/q-ternary-bonsai-1.7b` was the model this list was added for. It
is on Hugging Face and not on the live hub, so its record's `sources` is empty:
`https://gethologram.ai/data/files/HOLOGRAMTECH/q-ternary-bonsai-1.7b.json`
answers 404, and `https://gethologram.ai/api/models/HOLOGRAMTECH/q-ternary-bonsai-1.7b`
answers 404 `RepoNotFound`. That is not a defect. An empty `sources` leaves
Hugging Face as the only slot that holds the file, and the kernel's source
choice (`HK-05`, `HK-06`) does the rest. Measured against the published holo
with the local index adopted unsigned:

| Request | Answer |
| --- | --- |
| `GET /api/models/HOLOGRAMTECH/q-ternary-bonsai-1.7b`, Hugging Face off | 200, `X-Hub-Partial: pipelineTag,libraryName,safetensors` |
| the same, Hugging Face reachable | asked of Hugging Face, no partial header (operation 6 plan 2) |
| `HEAD /HOLOGRAMTECH/q-ternary-bonsai-1.7b/resolve/main/q-ternary-bonsai-1.7b.v1.holo` | 302 to `huggingface.co`, `X-Hub-Source: huggingface.co`, ETag `acf0b5ad…`, size 424013749 |
| the same pinned `/via/modelscope.cn/` | 404 `SourceHasNotGotIt` |

So a user can fetch the file through the hub, not merely see it listed; what an
empty `sources` costs is the second copy, and with it the page's cross-source
check, which has nothing to compare.

The record carries 7 of the ten fields operation 6 names: revision, files,
tags, config, cardData, lastModified and gated. It is missing `pipeline_tag`,
`library_name` and `safetensors`, which the publisher has not set - the
repository ships one `.holo` file, not safetensors weights. The edge names
exactly those three in `X-Hub-Partial` with Hugging Face off, and asks Hugging
Face when it can. Nothing was filled in to make the record look complete.

Two things this change leaves as they are. A record with no source already
describes 147 of the 400 models in the live index, and the model page shows
its Verify button for all of them although there is nothing to compare, so the
button does nothing when clicked; that is older than this change.
`tools/web-routes.mjs` builds its model pages from the live hub's catalog, so
an owner's models have no prerendered page and open through `404.html`.

The second of those is no longer so, as of the change below: `web-routes.mjs`
reads the signed index it is assembling beside, which holds every owner's
models, so each one gets a prerendered page like any other.

## What the hub reads from the live hub

This repository was building itself from the hub it means to replace: the list
of models to index, the search behind a witnessed model, the model list the two
page tools worked from, and the edge's run-time source records all came from
gethologram.ai. Cut on 2026-11-14, with what was measured each time.

| What | Was | Is | Measured |
| --- | --- | --- | --- |
| which models to index | `gethologram.ai/api/models?limit=500` | `huggingface.co/api/models?sort=trendingScore&direction=-1&full=true` | the two lists agree on 367 of 500 ids and on the head of the order; Hugging Face carries `sha` on 500 of 500 rows against the live hub's 399 |
| a witnessed model outside the list | the live hub's search, then Hugging Face | Hugging Face by name | 8 records from a 6-row seed plus the 2 witnessed models |
| the catalog's bytes | whatever shape the list arrived in | a projection of thirteen named fields | 5,632 bytes for 8 rows, against 2.0 MB for the 500-row `full=true` answer it is cut from |
| the edge's source records | `gethologram.ai/data/files/{repo}.json` at run time | the signed index alone | see below |
| the page tools' model list | `gethologram.ai/api/models?limit=500` | the index being assembled beside them | 13 route pages and 8 owner marks from an 8-record index, exactly its 8 repositories |

`full=true` is what carries `sha`; the plain listing carries it on none of its
500 rows, so the seed cannot be the cheaper call.

The edge's change is the one that alters an answer. `holders()` used to fetch
an unsigned record from a third host and hand it to the kernel as the fact of
which sources hold a file. It now reads the signed index, whose bytes were
hashed against the root the edge verified at start, and nothing else. Measured
on 2026-11-14 against the published index (400 records):

| Request | Answer |
| --- | --- |
| `/via/ipfs/openai-community/gpt2/resolve/main/config.json` | 302 to `ipfs.filebase.io`, `x-hub-source: ipfs` |
| `/via/modelscope.cn/openai-community/gpt2/resolve/main/config.json` | 302 to `modelscope.cn`, `x-hub-source: modelscope.cn` |
| the same `/via/ipfs/` on `hf-internal-testing/tiny-random-gpt2`, which the index does not hold | 404, `x-error-code: SourceHasNotGotIt` |

So a pinned source still works for an indexed model and is refused for one the
index does not name, rather than answered from somebody else's word. The live
hub answers 404 for that model's source record too, so nothing that worked
before stops working; what changes is the case of a model the live hub indexed
and this one did not, which is now refused.

One build-time read is left, named apart from Hugging Face in the index
signature's predicate: `gethologram.ai/data/files/{repo}.json`, which says
which other sources hold a release's bytes. Nothing here re-derives it, because
that claim has to come from whoever hashed those bytes. A release it does not
answer for is indexed with no second source: measured on an 8-record build,
5 of 8 records carried one. `docs/live-deployment.md` has the rest.

So the dependency is narrowed rather than cut, and the narrowing has a price
worth stating. Measured on 2026-11-14, sampling the two 500-row lists: of 20
ids both lists hold, 20 have a `/data/files` record; of 20 ids only Hugging
Face's list holds, none do. The non-overlapping third of the new seed is
therefore a third that can carry no second source until something here derives
one. What it costs is the model page's cross-source check, not the download: a
record with an empty `sources[]` still resolves, because the Hugging Face slot
is filled from the file's presence in the tree and not from that list.

The live row carries a `hologram` block (`manifest`, `files`, `weight_bytes`,
`parameters`, `context`, `sources`) that the new seed does not. Nothing here
read it: `tools/index.mjs` takes parameter counts from Hugging Face's
`safetensors` and sources from `/data/files/{repo}.json`, and neither it nor
`tools/facets.mjs` mentions `row.hologram` at all. Losing the block costs this
index nothing it was using.
## HK-20: a record says where its own bytes come from

A record addressed every file and named the other places that held them, but
never said where it came from itself. The edge did not need telling - it has
`const HF = "https://huggingface.co"` and built the redirect from that - so the
gap only showed for a reader that is not the edge. A browser client holding a
record could check a file's address and still not know which host to ask. The
nearest thing in the record was `observed.source`, which names who counted the
downloads, not where bytes live; reading it as a resolve base would be one
field doing two jobs.

So a record now carries `origin`, the same shape a `sources` entry has and
good for the same one revision: `{ kind, resolve }`, where `resolve` is a base
a path appends to. `sources` keeps its meaning - the *other* places that hold
these bytes - and nothing claims Hugging Face twice. The edge reads `origin`
when its kind matches the slot the kernel chose, and falls back to its constant
for a record written before this existed. The record format moved to
`hologram.hub.release/v4`, which also forces every cached record to be rebuilt
rather than reused without the new field.

Two gates, because the claim has two halves, and each was shown to fail first.

| Planted | Gate | Diagnostic |
| --- | --- | --- |
| The resolve base written out by hand as `"https://huggingface.co/"` instead of built from what the builder read | `index_hk_20` in `crates/conformance/tests/index.rs` | `the origin's resolve base must be built from HF, not written out` |
| `const fromRecord = null` in `edge/edge.mjs`, so the edge ignores the record and uses its own constant | `tests/edge/origin.mjs` | three failures, including `a record whose origin is a mirror is followed to the mirror` |

The second gate needed designing before it could fail at all. Every record
today names Hugging Face, which is exactly what the edge's own constant says,
so comparing the redirect against the record would have passed even with the
field ignored entirely. The test therefore moves one record's origin to
`https://mirror.invalid/held/`, a base the constant could never produce, and
that is the check that can actually fail. A gate that cannot distinguish the
implementation from its absence is not evidence, however green it reads.

### A claim can need no new proof, and the attestation is how you know

`HK-20` registered an id, a scenario and two tests, and moved a record format,
an edge code path and a CI step. It added no theorem. So `app/src/`,
`app/tools/vectors.json` and `app/lexlean.lock` came out byte for byte the
same, and `just vv` verified the same attestation as the run before it,
`8678abcd344fc1ee1eb6c35e6475ba696c620e3abf8a0285aab5a22d6ffacd48`.

That is worth recording because the natural assumption is the opposite: that a
new claim means a new proof, and that an unchanged attestation after a day's
work means something was not rebuilt. Here it is the confirmation. An id lives
in `model/ids.toml` and in the `CASES` table in `app/tools/write_tests.py`, and
`gen_kernel.py` names invariants by module rather than by id, so nothing about
registering `HK-20` could reach the Lean. The gate agreeing by not moving is
the cheapest available check that the change was the kind of change it was
believed to be - and an attestation that *had* moved would have been the signal
to stop and find out why.

### A cached target directory can make a test read a different repository

`crates/model`'s `repo_root()` is `env!("CARGO_MANIFEST_DIR")`, resolved when
the binary is compiled, not when it runs. The SDK volume holds both a shared
`CARGO_TARGET_DIR` at `/tmp/hub-target` and a copy of the tree at `/tmp/hubvv`
that `just vv` made earlier. A binary built during that run bakes
`/tmp/hubvv/crates/model`, so a later `cargo test` using the same target
directory against the mounted `/w` reads `/tmp/hubvv/tools/index.mjs` - a tree
that can be hours old - while appearing to test the working tree.

This is not hypothetical: it is how `index_hk_20` was first seen to fail, and
how `cargo run -p xtask -- check-model --write` wrote `/tmp/hubvv/CONFORMANCE.md`
and left the real one stale. The symptom is a test whose result does not change
when the file it reads does. `cargo clean -p repo-model -p xtask -p
repo-conformance` rebuilds with the right path baked in; `just vv` is unaffected
because it makes its own fresh copy. Any source-reading gate is exposed to this,
which is the cost of a gate that reads a file rather than running code.

### The record format moved without a refetch, and the anchor moved with it

Moving the format to `v4` would have invalidated every cached record, and a
record is reused only when the release has not moved, so the first run after
it would have paid two Hugging Face calls for each of five hundred records at
the one-a-second pace `hf()` keeps - about twenty minutes in a job that is
normally almost free. But a `v3` record already holds everything a `v4` record
does except `origin`, and this builder has only ever read Hugging Face, so that
record's origin is not a guess: it is the string the builder would write for
it. The builder upgrades such a record in place instead. Checked by building a
fixture of `v3` records, applying the upgrade, and running
`tests/edge/origin.mjs` over the result. `pages.yml`'s build job still moved
from 45 to 60 minutes, because a run that genuinely cannot reuse the cache
must finish rather than look like a flake.

That upgrade broke `index_hk_18` and `index_hk_20` the moment it was written,
and the break is worth recording because it is the failure mode of every gate
that reads source. `record_literal` found the record by its format string, and
the upgrade names the format too, earlier in the file. So the test began
reading the upgrade expression as though it were the record. It is now
anchored on `record = {` followed by a newline, which the one-line upgrade
cannot match. The planted defect was re-run after the anchor moved -
`the origin's resolve base must be built from HF, not written out` - because an
anchor change is exactly what can make a gate vacuous while leaving it green.

## The roll, and the two rules that make it worth keeping

`tools/roll.mjs` writes one line for every model Hugging Face has ever listed
and for every model it has stopped listing. It is worth keeping only if it
remembers what Hugging Face forgets, and only if a reader can tell whether a row
of it is this hub's answer. `tests/roll/tombstone.mjs` runs exactly those two
rules, and `.github/workflows/roll.yml` runs it on every push.

Measured 2026-11-14. One hour of the Hub is one call. The test builds that hour,
plants a model that never existed inside it, rebuilds the same hour, and checks
that the planted model is still there and marked gone, that no model the listing
still names was marked gone, and that a shard changed without its root is
refused. Eleven checks, all passing.

**The planted defect.** The tombstone loop skips a row it saw this run
(`if (row[4] === now) continue;`). Replacing that guard with an unconditional
`continue` means nothing is ever tombstoned - a plausible mistake, and one that
leaves every other behaviour intact.

Failing command: `node tests/roll/tombstone.mjs`. Diagnostic:

    FAIL and it is marked gone: state 0
    FAIL the root counts the gone one: {"listed":157,"gone":0,"withheld":1}

Exit 1 with the defect, exit 0 with it restored, and nine of the eleven checks
passed either way - including "the planted model is still there", because the
row survives whether or not it is judged. A gate that only checked survival
would have stayed green.

## A measurement taken from the wrong sample

Worth recording because the error was invisible and the correction changed a
decision.

`docs/model-roll.md` first sized a roll line at 60 B raw and 17 B gzipped,
giving 185 MB for three million models. The real figures, measured by running
`tools/roll.mjs` over a day - 3,970 models from four calls - are 119.1 B raw and
42.9 B gzipped, or 367 MB and 132 MB.

The estimate came from a sample of listing rows fetched without `full=true`.
That flag is what carries `sha`, so every row in the sample serialised its
revision as `null`: four characters where a real row carries forty. On a
sixty-byte record that is a thirty-six byte error, and nothing about the sample
looked wrong.

The correction moved the roll from 18 to 36 per cent of what GitHub Pages
allows, which still fits, and moved the cheapest shard count from 1,024 to
2,048. The lesson is narrower than "measure rather than estimate": the sample
has to be the shape the thing will really have, and a flag that changes whether
a field is present changes its size.

## The browse index, and the page it has to reproduce

The interface reads its catalogue by fetching every browse shard and filtering
the array in memory. At 440 models that is fine. At the roll's three million it
is about 474 MB of JSON and near 1.9 GB of heap, against a tab usually capped
at 2 to 4 GB and a phone far lower: it would not be slow, it would stop.

`tools/browse-index.mjs` moves the ordering into the build. It writes the rows
once in creation order, a fixed-width table of where each row starts, one file
per sort holding the row numbers in that order, and, for each sort and each
facet value, the positions in that order that hold it, delta-coded. A page is
then a slice of an order and a row at a time by offset, both ranged reads, and
a filtered page is the intersection of two ascending lists before the slice.

Row numbers are creation order, oldest first, so a number never changes as the
roll grows. Every order file and every posting list is a list of those numbers.

Measured 2026-11-14 on a week of the Hub, 21,904 listed models, and
extrapolated to 3.08 million:

| | A week | 3.08 million |
| --- | --- | --- |
| `rows.ndjson` | 2.9 MB | 407 MB |
| `rows.idx` | 0.3 MB | 37 MB |
| five orders | 0.4 MB | 62 MB |
| postings over 976 values | 0.4 MB | 61 MB |
| **total** | **4.0 MB** | **567 MB, 55 per cent of the limit** |

### What the gate checks

`tests/browse/page.mjs` reads the index the way a browser would - a slice of an
order, a slice of a postings file, a row at a time by offset - and checks the
answer against the rows filtered and sorted the slow, obvious way. Eleven
checks, the load-bearing one being that a filtered page **is the page the slow
way gives**, by id, in order. Also that a row on it holds the facet, that the
total matches counting by hand, that two filters intersect to no more than
either, that the second page continues the first and repeats none of it, and
that an unfiltered page still sorts.

**The planted defect.** In the postings loop, write the row numbers where the
positions belong - `varints([...held].sort(...))` instead of
`varints(held.map((n) => at[n]).sort(...))`. It is the mistake the design
invites, because both are arrays of small integers about the same rows, and
nothing about the shape of the output says which one it holds.

Failing command: `node tests/browse/page.mjs <index>`. Diagnostic:

    FAIL every row on it holds the facet: a row did not
    FAIL it is the page the slow way gives: Comfy-Org/MiniMax-H3-Image
         against ErtasAI/MedErtas-v0.1-31B-LS
    FAIL two filters intersect: a row did not hold both

Exit 1 with the defect, exit 0 restored. Eight of the eleven checks passed
either way - the page still came back, still had rows, still sorted, and still
paged. A gate that checked only that a page arrives would have stayed green on
a catalogue that answers every filter with the wrong models.

### What is not in it

Wiring `web/hub.mjs` to read any of this, and the facets the roll does not
carry: format, family, architecture, modality, source and status are derived by
`tools/facets.mjs` from tags and a model's files, and the roll keeps neither.
They remain available for the addressed catalogue and absent for the rest,
which is the honest state rather than a silently narrower panel.


### The trending order is Hugging Face's, not a near miss of it



Until 2026-11-14 the browse index derived a trending score from likes and

downloads against a model's age, because the listing the roll read did not

carry one. It does: `trendingScore` is one of the twenty-six `expand[]`

options, and naming it returns the real number. Measured that day, the top of

the trending order reads 4,428 for `xtools-at/DeepSeek-V4-Pro-...`, 997 for

`MiniMaxAI/MiniMax-H3-Image`, 426 for `Lightricks/LTX-2.5`.



So the roll carries it as given, beside the downloads and the likes, and under

the same rule: it is a measurement of somebody else's traffic, named as such,

not a fact this hub re-derives. The sort is now their order rather than a

plausible-looking approximation of it, which is the difference between a

catalogue a reader can compare with Hugging Face and one they cannot.



The postings header also gained a count per value, which is what the filter

panel puts beside a chip: a reader takes it without touching a single posting.

## Pirate Face's models, drawn as models

### One rule in two files is a shard nobody can find

The swarm catalog is about 300 MB of rows, so the page reads one shard for a
search and no other. Which shard is decided twice: `tools/swarm-catalog.mjs`
chose where to write a row, and `web/hub.mjs` chose where to look for one.
They did not agree. The builder keyed on the model's name, so
`DavidAU/Llama-3.2-8X3B-MOE-Dark-Champion-Instruct-uncensored-abliterated-18.4B-GGUF`
went to `ll`; the page keyed on the first two characters of whatever was
typed, so a reader searching `llama` asked for `ll` and found it, while one
pasting the id asked for `me`, `da` or `qw` and was told the swarm holds
nothing. The builder also guarded its key with `[a-z0-9_.-]` and the page with
nothing, so the two disagreed again on any name starting outside that set.

Neither was wrong on its own. Both were the same claim written twice, which
`R1` forbids for exactly this reason: nothing fails, rows simply stop being
findable, and no amount of checking either file catches it. The rule now lives
in `web/swarmkey.mjs` and both import it. `web/` is published whole by
`pages.yml`, so one file serves a build-time tool and a browser.

`HK-21` is the claim, `index_hk_21` reads both files and fails if either grows
its own copy, and `tests/index/swarm-catalog.mjs` holds the built shards to it
by recomputing every row's key from the artifact.

### The gate that proves the other gates were not enough

`tests/index/swarm-catalog.mjs` was written against a catalog built with the
shard key replaced by the model's *organisation* - a single-token change in
the builder. Every other check still passed: the shards matched their hashes,
the root's counts matched the shards, every row carried its fields, the rank
pages were in order. Only `every row is in the shard the page will look in`
failed, naming the row, the shard it was in and the shard it belonged in:

    FAIL every row is in the shard the page will look in:
      adventists-ai/Sophon-Realtime-v1 is filed under ad,
      but its name belongs in so

That is the shape of the defect this gate exists for. A catalog can be
internally consistent, correctly signed, and completely unsearchable, and the
hash checks cannot tell the difference. The builder was restored and the
checks pass again.

Two smaller things the same run found. Pirate Face sends `params: 0` for a
model whose size it does not know, and `??` let the zero through, so a row
claimed a model with no parameters rather than a model whose size is unknown;
it is `||` now. And `tests/runner/kernel.mjs` shipped with the runner in `#8`
and was in no workflow, so it had never run in CI - it is in `runner.yml` now,
and passes against the published kernel.

### The source gate rejects a page that stops sharing the rule

`tests/index/swarm-catalog.mjs` holds the built shards to the rule.
`index_hk_21` holds the two files to having one of it, which is the part no
artifact can show, so it was planted against too. The defect is the state this
change was made to leave behind: the page drops the import and spells the key
itself.

    -import { swarmKeyOf } from "./swarmkey.mjs";
    -  const shard = (cat?.name ?? []).find((x) => x.prefix === swarmKeyOf(q));
    +  const key = q.slice(0, 2).toLowerCase().replace(/[^a-z0-9]/g, "_");
    +  const shard = (cat?.name ?? []).find((x) => x.prefix === key);

    test index_hk_21 ... FAILED
    panicked at crates/conformance/tests/index.rs:168:5:
    the page must resolve a query by the shared rule, not its own

The page still runs and a search for `llama` still returns rows, which is why
this needed a gate rather than a test of behaviour: the damage is to the
models nobody searches for by bare name. Restored, `index_hk_21` passes.

### What this change was proved at

The model moved: `HK-21` is a new claim, and the site model gained the words
the page draws a listed row with. So the attestation moved with it, which is
the signal the ledger above says to expect from a real model change.

`just vv` in the image `prismpm.lock` selects, 25 modules canonical,
`lexlean.lock` current, `cargo deny` clean, every conformance test passing
including `index_hk_21`:

    verified attestation: 7f11795bab18886e7321642c825d68347edcf4f92956a51d3cf6dab09ae5a354
    vv: the acceptance gate passed

An earlier run of the same tree verified `6e0cc8d6f8593efc3a4a2457d4dc34b023e79eb0315ac965a4c4b3245a373251`
before the site model was reworked. It is recorded here only so that the two
hashes in this session's history are not mistaken for an unexplained drift:
the model between them changed, and the second is the one this change ships.


## The reader, and what it costs to draw a page



`web/browse.mjs` is what the interface uses to read the browse index: a slice

of an order, a slice of a postings file, a row apiece by offset, all ranged

reads. `tests/browse/reader.mjs` drives it over real HTTP against a server

answering exactly what GitHub Pages answers - a 206 with `Content-Range` for a

Range request and a 200 otherwise - because a test that bypassed the ranges

would be testing something else.



Measured 2026-11-14 against a month of the Hub, 96,629 rows: sixteen checks,

and **659 requests serving 152 kB in all, out of a 13 MB catalogue**. That is

the whole point of the index in one number.



The checks worth naming: an unfiltered page is the page sorting the lot would

give, by id, in order; a filtered page's total is both the count the header

gave and the count by hand; two chips in one group are a union and two groups

intersect; the second page follows the first and repeats none of it; a page

past the end is clamped rather than empty; and a value nothing holds gives

nothing.



**The planted defect.** Make two facet groups union where they should

intersect - one character of difference at the call site, and the kind of

mistake that looks like a widened filter rather than a wrong one.



Failing command: `node tests/browse/reader.mjs <index>`. Diagnostic:



    FAIL two groups intersect: a row did not hold both

    FAIL and give no more than either alone: 34219 against 14569



Exit 1 with it, exit 0 restored. Fourteen of the sixteen checks passed either

way: pages still arrived, still sorted, still paged, still clamped, and single

filters still gave exactly the right totals. Only a check that asked what two

filters together mean could see it.



### What the reader does not do



Check the bytes. Everywhere else the hub's rule is that a reader hashes what

it is given and compares with a signed root, and that needs the whole file. A

ranged read is a few hundred bytes out of 400 MB. So `checked` on the handle

is false, the interface says so rather than implying otherwise, and the

checkable artefact remains the roll itself - small shards, named by its root,

which `tests/roll/published.mjs` refuses to publish unnamed.

## HK-22: what the ETag says and what the sources may serve are different facts

`entry` carried two questions at once. Is this file large, which decides which
ETag a Hugging Face client is given, because only an LFS file has a SHA-256
there. And does the record address this file, which decides whether a source
nobody vetted may serve it. The two coincided while both came from the LFS
pointer, so nothing showed. A second witness pulls them apart: it addresses
files Hugging Face never did, and for `openai-community/gpt2` that is fourteen
of twenty-six. Those files were addressed and still refused, because
eligibility read `entry`.

So the resolve request is 105 bytes rather than 104, with `addressed` at byte
104 - appended, not inserted, so every existing offset is unchanged and only
the length check and the declared maximum moved. `eligible` reads `addressed`;
`etagKind` still reads `entry`. The `Addressed` invariant now names the fact
its own statement always named.

### The safety that nearly went the wrong way

Widening eligibility alone would have broken the property it was meant to
extend. `runner/local.mjs` verifies a file with no SHA-256 by its git blob
identity, and the comment above that branch says why it is safe: `HK-19` means
a source nobody vetted is never chosen for such a file. Let the swarm serve a
witness-addressed file while the runner still took its address from
`lfs?.sha256`, and the check would have fallen through to a SHA-1 in front of
an untrusted source. Quietly turning a SHA-256 guarantee into a SHA-1 one is
worse than refusing the file.

So `addressed` means a SHA-256 is known, and there is one function that answers
it: `addressOf` in `edge/edge.mjs`, reading the release's own `files[].sha256`
and then any witness that named the same revision. The edge fills byte 104 from
it and the runner takes its expected digest from the same call, so the kernel
cannot permit a file the runner cannot then verify - by construction, not by two
pieces of code agreeing. `files[].sha256` is still not filled from a witness,
because that field decides the ETag.

### The planted defect, and what actually objected

| Planted | Refused by | Diagnostic |
| --- | --- | --- |
| `eligible` reads `entry =? 2` again, in the generator and the reference implementation together, so the acceptance vectors agree with the lie | Lean, on `HologramHubKernel.Proofs.Addressed` | `LLV7002: omega could not prove the goal` |

The expectation was that `servableHolds` would break, since `HK-22` is what the
change adds. `addressedHolds` broke first and the run stopped there. Both would
have: with eligibility reading `entry`, a source nobody vetted can be chosen
for a file that is not addressed, which is exactly what `Addressed` forbids.
That the older invariant objects first is the better outcome - the new claim is
not carrying the safety property on its own.

Restored, the gate passes and verifies attestation
`d6976b535fb3c4439bf13342fa7258201abb76dae107bdd729375d5563eea953`. It moved,
where `HK-20`'s did not, because this claim added a proof module and that one
added none. Two claims hours apart, opposite results, both correct.

### `LLV7005` a third time

`Servable` declared the axioms the generator assumes and Lean observed
`Classical.choice`, so the first run was refused. `omega` reaches for it when a
split leaves an `if` over a disjunction, and `breaksServable` is a four-way
disjunction over the slots, so it was always going to. This is the third module
to need it after `Complete` and `Concur`. The generator cannot predict which
proofs will: the measurement comes from Lean and the declaration has to follow,
which is the whole reason the check exists.

### The first version of this was circular, and a sibling session caught it

The change above was held as a draft before it landed, because `addressed` was
first computed from any address the record carried, a witness's included. For
the fourteen `openai-community/gpt2` files only a witness addresses, that made
the party supplying the bytes also supply the number they are checked against:
the `pirateface` slot became eligible, the runner fetched from Pirate Face's
swarm, and `check` compared the result to Pirate Face's own SHA-256. The hub
would have reported that as verified.

It was worse than circular. `check` guarded its git-blob branch on
`if (!address)`, so a non-null witness SHA-256 did not add a check, it replaced
one: the independent SHA-1 stopped being compared at the moment the circular
SHA-256 started being compared. The first version removed an independent check.

The reasoning that produced it ranked SHA-256 above SHA-1 by hash strength.
That is the wrong axis, because the adversary these claims exist for is the
source. A witness's SHA-256 is worth nothing against that witness; the
release's git blob identity is worth something against it, because the witness
did not choose it. **Independence dominates strength when the threat is the
party being checked.**

So `addressed` is `checkable`: true only for the release's own addresses, the
git blob identity or a SHA-256 the origin published. `addressOf` survives as
the SHA-256 the runner verifies with, which may come from a witness. They
answer different questions. And `check` verifies every address the record
carries in one pass, refusing if any disagrees, so a witness address can
corroborate and can never be the only thing checked - from both ends rather
than one.

### A standing condition, recorded because no gate enforces it

The git blob identity is not independent because of anything about the git
blob. It is independent because the sources the kernel may choose while
unvetted are never the record's origin. `pirateface` is unvetted and is not
where a record came from, so the origin's addresses are independent of it.

Point a record's origin at a source that is also unvetted - a record built from
a swarm index rather than from a source dialect - and `checkable` becomes true
because of an address that source supplied, with no gate objecting. The fix
would be for the kernel to know which source a record came from, and
`origin.kind` is already in the record for the asking. Nothing needs it today.
It is written here so that whoever widens either end finds it rather than
discovers it.

### Two things that were true by coincidence

Both surfaced in this change, and neither was caught by a gate; they were
caught by reading.

A comment in `runner/local.mjs` said the git-blob comparison was safe because
an unvetted source is never chosen for such a file. That was true when written
and silently false the moment eligibility widened, because the comment
described the invariant and the code did not enforce it.

A file the record addresses in neither way was already refused - but only
because a 40-hex string does not equal `undefined`. One edit to that comparison
would have turned it into a silent pass. It now checks for the absence and says
so, and `tests/runner/serve.mjs` pins it with `disputed.bin`, whose SHA-256 is
correct for the bytes served and whose `gitSha1` is not: refused, 503
`NoSource`, beside an `agreed.bin` that is served.

In both, two things coincided and the coincidence was doing the work while
nothing recorded that it was load-bearing. `HK-21` exists to break one such
coincidence, and breaking it surfaced two more within the same file.

### Which address is the content check depends on the file kind

A sibling session shipped and then found a bug in the other half of this, and
it narrows a sentence worth stating precisely rather than generally.

`gitSha1` is the git blob of whatever git holds. For a small file that is the
content. **For an LFS file it is the 134-byte pointer**, so hashing the content
against it refuses every weight file. Measured on a real record:
`openai-community/gpt2`'s `64-8bits.tflite` carries
`gitSha1 90e59f00f62c654b1a88a5f127dff14df4611cdc`, and `/raw/` returns 134
bytes whose git blob is exactly that.

So the content check is per kind. For a small file it is the git blob identity,
which is the origin's only address. For an LFS file it is the SHA-256, and the
git blob describes a pointer and checks nothing about the bytes a client wants.
Both are the origin's, so `HK-21` survives unchanged - but "the git blob is what
stands between an unvetted source and a client" is true only of small files.

`checkable` is sound against this without a special case, and the reason is
worth recording rather than relying on. It is true when the file entry carries a
`gitSha1` or a `sha256`. The edge builds an `lfs` entry only where `sha256` is
present, and `entry` is computed from `lfs` in two places that agree, so
`entry = 2` holds exactly when a SHA-256 exists. A file whose only address is
the git blob is therefore always a small file, where the git blob is a content
check.

The condition that breaks it has more than one site, and naming only one would
send a reader looking for a single place. Today the only builder of an `lfs`
entry that reaches `entry` is `edge/edge.mjs`; a sibling branch adds a second in
its snapshot reader, and a third `lfs:` in the edge shapes the tree API's
response and never reaches `entry` at all. **If any builder of an `lfs` entry
ever fills it from something other than a SHA-256 the origin published, this
stops being true.** The snapshot's safety there is by construction rather than
by care: it writes `sha256` only from `f.lfs.oid` and `gitSha1` only from
`f.oid`, so the two cannot cross.

### A fixture cannot test whether its author understood the format

The bug passed the serve suite the whole time, because the LFS fixture set
`gitSha1` to the git blob of the content. The fixture was not wrong about the
code; it was wrong about Hugging Face in the same way the code was, so the two
agreed and the suite went green. Only reading a real record and fetching the
pointer to see what the field actually hashed found it.

That is a third coincidence in this change, and a different kind from the first
two: not two facts that happened to agree, but one misunderstanding held by
both the code and the test that checks it. A fixture written by whoever wrote
the code tests that the code does what its author meant. Nothing written by
that author can test whether the author read the format correctly. Only a real
record can.

### The class of check this repository has no name for

Everything caught by reading rather than by a gate tonight came from fetching a
real artifact: the live record, the `/raw/` pointer showing that `gitSha1` hashes
134 bytes for an LFS file, the published index. None of it came from `just vv`,
and none of it could have.

The gates here are unusually good at proving the code does what its author
intended and structurally unable to prove the author read the upstream format
correctly. A source-reading gate inherits its author's reading twice over:
`index_hk_20` confirms the builder writes an `origin` and would pass just as
happily on a misreading of what `resolve` means. A fixture inherits it once -
which is how an LFS fixture setting `gitSha1` to the git blob of the content
kept a suite green over a bug. Only an artifact nobody here wrote can
contradict either.

That is a different class of check from everything `just vv` runs, and the
repository has no name for it. The post-deploy jobs in `pages.yml` are the
closest thing, because they run against the published index rather than a copy.

### Widening the request broke the edge against the kernel it is serving

CI refused the first push of this, and the reason is written at the top of
`.github/workflows/edge.yml`: the edge is deployed apart from the kernel, so it
must start against a holo older than itself. A 105-byte resolve request is one
the published kernel does not understand, so it answered invalid and a Hugging
Face client got `The request is not one the hub understands` for
`config.json`. Every file, not an edge case.

The workflow said so in a comment, and `tests/edge/older-kernel.mjs` existed for
exactly this - but it checks that the edge starts, opens the index and answers
health, and never resolves a file. So the gate for the constraint did not cover
the operation the constraint was about, and it passed while the thing it
guards was broken.

The edge and the runner now ask the kernel which width it understands, once,
from its own answer rather than from a version string: a kernel that calls the
105-byte request invalid and the 104-byte one valid is an older kernel, and it
then decides as it always did - which for the swarm means weights only, exactly
the behaviour that preceded this change. Measured against the published holo
after the fix: `config.json` 302s with its git blob ETag and
`64-8bits.tflite` with its SHA-256.

This is the same shape as the `docs.record` fallback recorded earlier: a guest
and a host that ship separately cannot assume each other's age. The difference
is that this time the repository had already learned it, written it down, and
built a test for it, and the test was narrower than the lesson.

## A digest that is not a digest

The first real run of `swarm` failed, and what it caught is the reason that
snapshot exists at all.

Hugging Face answers for a gated repository with the shape of a digest and
none of it: sixty-four asterisks where the LFS oid goes. `tools/swarm-index.mjs`
took `f.lfs?.oid` as an address without looking at it, so 983 files in that
run were written down as addressed when nothing had been addressed. Locally,
960 of 16,848 on a 25-page sample.

A row like that is worse than a row with no address. The whole purpose of the
snapshot is to hold a digest from someone other than the party serving the
bytes; a masked one holds nothing while reading as though it holds something,
and a runner checking against it would refuse every copy of a file that was
never wrong.

So the oid is matched against the shape of an address before it is kept, and a
file whose digest Hugging Face will not give has no address here. That is the
true answer rather than a gap: for a gated model there is no second
independent digest to be had, and the right record of that is silence. The
builder now reports the count it left unaddressed - 949 on the sample after
the fix - so the number is visible rather than inferred from a total that
quietly shrank.

An LFS file falls back to nothing rather than to `oid`. For an LFS file git
holds a 134-byte pointer and `oid` is the hash of that pointer, which is the
same trap recorded earlier in this file under the pointer bug: a plausible
hash of the wrong bytes is the failure mode that survives every check that
only asks whether a hash is present.

`tests/index/swarm-shards.mjs` is what refused it, with no change needed. It
is worth saying plainly that this gate was not planted against for this case
and caught it anyway, on real data, the first time the workflow ran.

### Zero is a size

Found while reading the same failure. The test required `size > 0`, and an
empty file - `.gitkeep`, `.nojekyll`, an empty `__init__.py` - is addressable
like any other: git gives every empty file the same blob hash. Eighteen of
them on the sample. The check is now a whole number of bytes, and a new one
holds an empty file to carrying `e69de29b...`, which is what the old check was
reaching for and did not say.

### A failed step discards a good artifact

`actions/cache` declares `post-if: success()`, so the run that failed saved
nothing - including the catalog, which had been built correctly and verified
nothing against it. The address sweep's failure threw away forty minutes of
good catalog.

The two artifacts are now each checked immediately after they are written, so
a run fails on the one that is wrong rather than after the other has been
built. That makes the waste smaller; it does not make the two independent,
because one cache save still covers both. Recorded rather than fixed: making
them separately cacheable is a change to how `pages` restores them, and it
belongs with that rather than wedged in here.
## What a change to the site costs to regenerate

`app/tools/site_spec.py` is authoring input: `python app/tools/gen_kernel.py`
turns it into `app/src/Site.lex.tex`, and the acceptance vectors are computed
from it by the reference implementation in the same script. So a change to the
hub's words is a change to generated, proved artifacts, and it is worth knowing
in advance how far it reaches.

Measured on 2026-11-14, moving the API's host out of eleven hardcoded URLs into
a constant: three files change. `app/src/Site.lex.tex`, because the screens are
its content. `app/tools/vectors.json`. And exactly one line of
`app/src/Kernel.lex.tex`, line 428, where the acceptance vectors are a single
record holding the screen bodies. No proof module is added or removed, so
`lexlean.toml`'s entrypoints do not move and `app/tools/write_tests.py` does not
come into it - which is also why `cargo fmt --all` is not needed afterwards, as
it is when `write_tests.py` emits Rust for a claim that gained a theorem.

The generator needs no SDK image: it imports only `json`, `os` and `sys`, and
writes with `newline="\n"`. Copying `app/tools` and `app/src` into a scratch
directory, running it there and diffing is a cheap way to see what a spec change
costs before it touches the tree, and it does not disturb a gate run holding
`app/target`.

That generated files are generated also settles what to do when one of them
conflicts, which is not what the instinct says. Measured on 2026-11-14,
rebasing the change above onto a branch that had itself moved: the only
conflict was `app/src/Kernel.lex.tex`, and reading its diff would have meant
merging two acceptance-vector blobs by hand. The answer is to take the new
base's copy whole and run `gen_kernel.py` again. A generated file has no
merge, only a regeneration, and the generator is the thing that decides what
is correct.

This is one of four results about what needs a re-proof. An id renumbering
moves nothing. A screens-only change moves three files and adds no module. A
claim that adds a theorem moves everything, the attestation included. And a
claim that adds no theorem moves nothing either, where the attestation
standing still is the confirmation rather than a surprise - recorded under
HK-20 above.


## Searching three million names



A model is found by the words in its name: owner and repository, cut at

anything that is not a letter or a digit, lowercased. `Qwen/Qwen3.8-27B` is

found by qwen, 27b and 8. Measured 2026-11-14 over 103,000 models: 5.5 words

each, 79,561 distinct, 60 per cent of them held by one model only; at three

million that is about 17.6 million postings over 2.48 million words.



Each word's rows are stored as positions in a sort's order, the same shape a

facet uses, in a file named by the word's first two characters. So a term is

one fetch of the bucket's word list and one ranged read of its postings, and

two terms intersect.



The words are written once and the postings once per sort. Writing both five

times costs 128 MB at three million models - measured, 309 MB against 181 -

which is the difference between a site that fits and one that does not. The

whole published site comes to about 885 MB of the 1,024 MB GitHub allows, and

`pages.yml` refuses at 950.



### What the gate checks



`tests/browse/reader.mjs` compares every search with the same search done the

slow way over the rows: that a term finds exactly the rows whose name holds

it, in the order sorting the lot would give; that two terms both have to

match and give no more than either; that a word nothing holds finds nothing;

and that a search and a filter intersect.



**The planted defect.** Skip a word the index has never seen instead of

letting it match nothing - one `continue`, and the kind of mistake that reads

as leniency. Diagnostic:



    FAIL a word nothing holds finds nothing: 96629



Exit 1 with it, exit 0 restored. It is the one check that could see it: every

other search check passed either way, because a search for words that do

exist is unaffected. A typo would have quietly returned the whole catalogue.



### Measured in a browser



Against a month of the Hub, 96,629 models: `qwen` narrows 96.6k to 1.6k,

`qwen gguf` to 108, and the cards are Qwen GGUF repositories. A search costs

three requests and 4 kB; the page in total, including the catalogue load, is

221 requests and 164 kB with nothing larger than 65 kB.

## What a torrent's checksums prove, measured against what an address proves

`tests/uor/addressing.mjs` builds real BitTorrent v1 torrents over real
safetensors bytes and runs both schemes against the same four situations. It
exists because the comparison was being made in prose, and prose is where an
overclaim survives.

It caught one immediately. The first version asserted that a bad piece always
covers more than one tensor, so it can never name one. That is false: a piece
can land wholly inside a large tensor, and with these sizes it did. The claim
that holds is narrower and is what the test now makes - a piece names a byte
range of everything concatenated, nothing makes that range a tensor, and
going from the range to a tensor needs the safetensors header, which is
layout the torrent does not carry. Measured on the fixture: 3 of 6 pieces
cover more than one tensor, and 2 cover more than one file.

The result that matters is substitution. A torrent built over *different*
weights of the same size, with the same tensor names and shapes, verifies
perfectly: its infohash is its own, and 0 of its 6 pieces are bad. The
witnessed addresses refuse all 4 tensors. So "every checksum passed" is a
statement about delivery and never about which model was delivered - not
because SHA-1 is weak, but because the party packaging the bytes also defines
what the bytes should be. That is the same circularity recorded earlier for
`pirateface.co` as a witness of itself.

Repackaging is the other half: a file added, the piece length changed, and the
torrent renamed give three different infohashes over byte-identical weights,
and not one tensor address moves.

Run with `--live` it recomputes a published manifest against the bytes Hugging
Face serves now. Measured 2026-11-15: all 104 tensors of
`sentence-transformers/all-MiniLM-L6-v2`, recomputed from 90,868,376
downloaded bytes, matched the addresses this repository published - an address
taken at one time, from one host, checked later against another.

The live half is deliberately not in CI. A run that failed because a host was
slow would say nothing about this repository.
## Two defects the live site showed that no gate did

Both were found on 2026-11-14 by opening the published site after the index
shipped, and both were in work this repository had already accepted. They are
recorded together because they share a cause: a check that reads what a page
returns cannot see what the page named or what it cost to get there.

### The pull command named the host that is about to stop answering

Every model page offered `HF_ENDPOINT=https://gethologram.ai hf download ...`,
and the address line and the OCI and Ollama commands named the same host. That
host answers today. It stops answering the hour the apex record moves to Pages,
which is the next step in `docs/cutover.md`: a static host cannot set
`X-Repo-Commit` on a HEAD or redirect with headers, measured earlier the same
day as `commit_hash=None` and `LocalEntryNotFoundError`.

What makes it worth recording is where it came from. `app/tools/site_spec.py`
already carried the rule, in a comment above the constants: every endpoint a
tool is given names `API_HOST`, and only the brand names `HOST`. `HOST` had
exactly one reader in the whole repository - `web/hub.mjs`, filling the
model page's endpoint and its three Get-it commands - which is the one place
that comment forbids. A name whose only reader is the wrong reader reads as
correct at every glance, because the rule and the breach are in different
files and neither looks odd alone.

So `HOST` is gone rather than corrected, and the model screen names its
endpoint itself. The check is a grep, which is better evidence than a test
here: every mention of the domain in the generated `app/src/Site.lex.tex` is
now `api.gethologram.ai`, twelve of twelve, and the bare apex appears nowhere.
A regenerated screens-only change moved exactly the three generated files and
added no proof module, which is the fourth confirmation of that result.

### Finding a model by name cost 11 seconds

`find` opens a model the index never addressed, so it runs on a click. It
looked up every word of the id. For `0xfaskety/Qwen-Qwen1.5-7B-1717558334`
the words are `0xfaskety`, `qwen`, `qwen1`, `7b` and `1717558334`, and the
last of those falls in the `17` bucket, which at three million models holds
every unix timestamp a generated name ever carried: 2.27 MB. Measured on the
live site, 11.1 s for one name, nearly all of it spent on a bucket that
settled nothing the 5 kB `0x` bucket had not already settled.

The reader had no way to choose, because the root published a bucket count
and not a bucket size. It now publishes one number a bucket - 4.4 kB over 439
buckets at 711 models, and under 20 kB at the 1,296 buckets two alphanumeric
characters can spell - and `find` tries the cheapest first and stops as soon
as few enough rows are left to name exactly.

Stopping early can only widen the candidate list, never narrow it, and the
exact comparison that follows decides, so a shorter walk cannot change the
answer. The stop threshold and the number of rows then read are one constant,
`EXACT`, because stopping with more rows than are afterwards read would drop
the very row being looked for.

Measured on the live index the same day, from Node rather than a browser,
each request a real round trip: looking every word up costs 15 requests,
2,644.5 kB and 8,114 ms; the cheapest word alone costs 3 requests, 5.5 kB and
1,099 ms.

The first figures recorded here were taken in a browser pane that was hidden,
which runs a page as a background page and throttles it, and they were wrong
in both directions - 11.1 s against a warm-cached 363 ms. Counts and byte
totals from that pane were sound; its wall-clock was not, and the two were
quoted side by side as though equally measured. Timings here are now taken
off the browser for that reason.

What the corrected numbers show is that the cost is round trips, not bytes:
three requests still take about a second from this machine because each one
is a round trip of some 250-350 ms. Cutting 15 round trips to 3 is the whole
of the improvement, and the 2.6 MB saved is almost incidental.

One caveat kept deliberately: the published sizes are uncompressed lengths
while the wire is gzipped, so `17` costs 614 kB on the wire against its 2.27
MB on disk. The order is what the choice depends on and compression preserves
it; the absolute numbers in the map are not wire costs and are not read as
such.

### The planted defects, and the one this gate failed first

The gate is `tests/browse/reader.mjs`, which now records every path the
reader asks for, not only what it returns, and opens a fresh reader for each
measurement because a reader that has already fetched a bucket will not fetch
it again - which would read as thrift that never ran.

The first version of this check assumed the cheapest bucket always settles a
name on its own, and asserted that `find` looked in exactly one. That passed
on a roll of 711 models and failed on the next one, 418 models, where the
cheapest word was held by more rows than `find` reads exactly, so the walk
rightly went on. The check was wrong, not the code. It is the same mistake as
the sizing recorded further up: a rule confirmed against one sample and read
as general. A gate that only holds for the data it was written beside is not
a gate, so it now counts holders from the rows themselves and checks two
things that hold whatever the data is - that the buckets looked in are the
cheapest ones in order, and that a name whose rarest word is selective enough
is settled in one bucket.

Both defects were then planted against both samples:

- No cheapest-first ordering, 418 rows: exit 1, `FAIL the buckets it looked in
  are the cheapest ones: looked in co, sc, 7b, rb, s7, sa when cheapest first
  is 7b, s7, sn, rb, 02, kl, sc, co, sa`. At 711 rows: exit 1, `looked in kl
  when cheapest first is 2b, gg, ml, kv, kl`.
- No early stop, 418 rows: exit 1, `FAIL and settled in one bucket, not every
  bucket of its name: ml, 8b, fw, li of ml, 8b, fw, li`. At 711 rows: exit 1,
  the same check over `2b, gg, ml, kv, kl`.

Restored, both samples exit 0. In every planted run `ok a model is found by
name` still passed, which is the point: the answer was right the whole time
and only the route was wrong, so a gate that reads answers would have
certified both defects.

## A page was 86 requests because the order said who, not where

Measured 2026-11-15 against the published site from Node, cold, each request
a real round trip:

| stage | cost | requests |
| --- | --- | --- |
| `root.json` | 945 ms | 1 |
| order range | 743 ms | 1 |
| `rows.loc` | 2,129 ms | 42 |
| roll shards | 548 ms | 42 |
| one unfiltered page | 4,365 ms | 86 |

The third row delivered 504 bytes. It cost half the page because it was 42
separate twelve-byte ranged reads into a 37.8 MB table: the order file held
row numbers, and a row number had to be turned into a place before the row
could be read. Two hops for every row on every page.

The order file now holds the place itself - shard, first byte, length, eight
bytes an entry - so a page's 42 locations are 336 contiguous bytes at a fixed
offset. An unfiltered page is one read of the order and one read a row: 43
requests where there were 86, and three serial stages where there were four.
A filtered page still reads scattered entries, but one scattered read each
rather than two.

`rows.loc` is gone, and nothing needed it: a posting list already holds
positions in its own sort's order, and a position now names a place in the
roll directly. No row number survives outside the builder.

### What it costs

Order files go from 4 to 8 bytes an entry. At 3,148,764 rows and five sorts
that is 125.9 MB where 63.0 MB of orders and a 37.8 MB table stood, so 25.2
MB buys 43 round trips a page. The roll itself is untouched: the rows stay in
the shards the roll's root names, which is the only copy a reader can check.

Two numbers are now bounded at build time rather than silently wrapped, and
the build exits 65 naming the row: a shard index past 65,535 and a row length
past 65,535. Neither is reachable today - 2,048 shards, and the longest row
measured in hundreds of bytes - which is exactly why it would have been found
late.

### The root, and a shape the gates never saw

`root.json` is the first request of every page load and measured 110,875 B on
disk, of which 43,008 was 2,048 literal shard paths. The roll names a shard
after the bits of a hash, so the only thing those paths carry is which
buckets hold rows. They are now the labels alone, three characters each: 6.1
kB for the same information, exactly.

What that is worth was nearly overstated here. GitHub Pages gzips, and 2,048
near-identical paths are about as compressible as text gets: measured
2026-11-15 on the published root, 110,956 B on disk is 36,657 B on the wire,
and replacing the paths with labels takes it from 35,885 to 34,039 gzipped -
34,763 B saved on disk, 1,846 B saved on the wire. A 36.6 kB root also costs
331 ms against 318 ms for a 2.3 kB file on the same connection, so its size
is nearly free either way.

So this change is worth having for the disk budget, which the 1 GB limit
makes real, and for not storing derivable data. It is not a first-request
win, and calling it one would have been a measurement taken on disk and
reported as though it were a measurement on the wire.

The first attempt wrote a pattern and a count, falling back to the full list
when the roll did not match it. That was worse than it looked. A roll holds
only the buckets that have rows, so a full roll is dense and takes the
pattern while every small roll is sparse and takes the list - which means the
shape running in production would have been the one shape no gate ever read.
Labels are exact either way, so the gates now meet what production meets.

### The planted defects

- The page reads the order once a row again, the old two-hop shape:
  exit 1, `FAIL an unfiltered page finds its rows in one read: 42 reads of the
  order`. The rows returned were correct, which is the point - only a check
  that counts reads can see this defect at all.
- Shard and length swapped in the order entry: exit 1, `shard 147 bytes
  0..226 are not a row: "[\"Hapyr/svm-breast-cancer-wisconsin\",\"94f486efe9"`.
  The first form of this rejection was an uncaught JSON error from inside
  whichever shard the bad numbers landed in; entries are now bounded against
  their shard before they are read, and bytes that are in bounds and still
  not a row say which bytes they were.

Restored, both gates exit 0 over 441 requests and 89 kB, and one unfiltered
page is 43 requests for 42 rows.

## Five fetches that never depended on each other

A models page waits for the addressed index before it draws, and #30 put it
there for a good reason: it is the only place that says which source holds a
release and whether this hub has checked it, so without it a release this hub
had verified drew as Unverified. Deferring it would bring that back.

It did not have to be slow, though. `readIndex` made five fetches - the index
root, the Sigstore bundle, each index shard, the swarm catalogue, the owner
marks - one after another, and only one of them depends on another: the
shards need the root to know their names. Measured 2026-11-15 from Node
against the published site, warmed first and then repeated so neither run
pays for the handshake alone:

| | first run | repeat |
| --- | --- | --- |
| serial, as it ran | 1,063 ms | 406 ms |
| started together | 338 ms | 245 ms |

The bundle, the swarm and the marks now start before the root is awaited, and
the shards go together rather than in turn, each still judged against the
signed root before a row of it is kept. Each early fetch carries its own
catch, because a fetch begun before it is awaited would otherwise reject with
nobody listening.

### Checked against the behaviour it could have broken

#30 added no test, so the thing most at risk had no gate. A roll of the last
three hours was no use for checking it: it holds none of the 443 addressed
models, so every card reads Unverified either way and the override never
runs. So a roll was swept over the twenty minutes around an addressed model's
creation - `higurashi-ai/Haru-4B`, 2026-11-12T11:05:59Z - which gives 56 rows
with exactly one of them addressed.

Served from a local preview, the file before and the file after give the same
page: 56 rows, `Haru-4B` VERIFIED, 41 Unverified, the same listing pill. The
override still wins, which is what #30 is for.

## A change not made: the dictionaries stay in the root

`library` is 44 kB of the root and `language` 24 kB, 61,700 B together, and
moving them out to be fetched alongside the first page looked like the next
obvious win. Measured, it is not one.

Gzipped those two are 27,028 B of a 36,657 B root, so taking them out would
leave about 9.6 kB. But the root costs 331 ms against 318 ms for a 2.3 kB
file on the same connection - 13 ms for 34 kB - and a card draws the library
and the languages, so those bytes still have to arrive before first paint.
They would simply arrive in the next stage instead, which is bounded by a
small ranged read and would grow by about what the first stage saved.

Round trips are what this site pays for, not bytes, and the split trades no
round trips. It would have added a request, two more failure modes and a
partial-draw question, to move 27 kB from one stage to the next. Recorded
because the reasoning that made it look worthwhile - a 110 kB root - was a
disk figure standing in for a wire figure.

### A third sample standing in for a rule

`tests/browse/reader.mjs` searched for the literal word "qwen". That held on
every roll it had been tried against - 333, 418, 711 rows - and failed on a
twenty-minute roll of 56 that happened to contain no Qwen model: `FAIL a
search finds rows: 0`. Nothing was wrong with the index.

That is the third time this file has reported its sample instead of its rule,
and all three were mine: the cheapest-bucket check assuming one bucket always
settles a name, the row order assuming a locator's numbering, and now a
search term assuming a particular model exists. The term is now the commonest
word in whatever rows are present, which is by construction a word those rows
hold.

Both gates now pass on every sample to hand - 56, 333, 418 and 711 rows - and
both planted defects are rejected on the smallest and the largest:

- 56 rows: `FAIL an unfiltered page finds its rows in one read: 42 reads of
  the order`, and `FAIL the buckets it looked in are the cheapest ones:
  looked in ku when cheapest first is v3, 11, mi, ku, bi, nv`.
- 711 rows: the same two, the second reading `looked in kl when cheapest
  first is 2b, gg, ml, kv, kl`.

A gate run against one sample size says less than it appears to. These are
now run against four.

## A header that promised four things the hub could not do

The header read Models, Registry, Apps, Buckets, Docs and a **Sign in**
button. Measured 2026-11-16 on the live site at
`hologram-technologies.github.io/hub/`, with Hugging Face's own header read
the same day for comparison.

### What was found, one line each

- **`api.gethologram.ai` does not resolve.** `nslookup` answers "Non-existent
  domain"; `curl` exits 6 on every path. `docs/cutover.md` orders the cutover:
  step 1 is the operator's `A api` record and the Caddy line, step 2 is this
  repository naming it. Step 2 landed in #11 before step 1 was applied, so
  every command, link and endpoint this site prints is dead: the home hero's
  `curl`, the model page's three Get-it commands, the Docs quickstart, the
  Spaces' Open, Buckets' two buttons and Verify. The Buckets page's own
  example address answers **"The object could not be fetched."** when clicked.
  This is the one finding here that this repository cannot fix: it is a DNS
  record and one Caddy line, both the operator's.
- **Sign in opened nothing.** `web/hub.mjs:419` was a bare anchor to
  `https://api.gethologram.ai/`, with no handler and no module behind it. The
  hub has no accounts at all: `web/index.html` carries no `<prism-frame>`, and
  `identity/` - the Prism passkey system, rpId `id.uor.foundation` - is wired
  only to `site/page.template.html`, the proof page under `app/`, not to any
  hub screen. A button that cannot do its one job is removed, not renamed.
- **Registry had no Hugging Face counterpart.** Populated and working: 2 149
  entries - Artifact Hub 913, Docker Hub 699, Microsoft Artifact Registry 536,
  Hologram 1. But its commands were `docker pull docker.io/...` and its
  actions left for the upstream registry, so it was a directory of other
  people's registries rather than anything this hub answers. Removed on the
  owner's decision, recorded rather than taken here.
- **Apps was Hugging Face's Spaces under another name.** All twelve entries
  name a `huggingface.co/spaces/...` source. Opening
  `gethologram.ai/spaces/kokoro-tts/index.html` directly loads and starts the
  model on WebGPU, so the feature is real. Renamed to **Spaces**: the screen
  key, the route and the URL are all `spaces`, matching `/spaces` on
  Hugging Face.
- **Buckets is a Hugging Face nav item.** Read 2026-11-16, Hugging Face's
  header is Models, Datasets, Spaces, **Buckets**, Docs, Enterprise, Pricing,
  then Log In and Sign Up; its Buckets is `/storage` and its command is
  `hf buckets create acme-corp/training-data`, which this screen already
  mirrors. Kept. Its lead said writing "needs an account on
  api.gethologram.ai"; no such account exists anywhere, so the sentence is
  gone and the page says only what a reader can do: read an object and check
  it themselves.
- **The Docs table claimed a route the hub refuses.** `/api/whoami-v2` was
  described as "Who the token belongs to". `edge/edge.mjs:597` answers
  `refuse(10)` - 401, `RepoNotFound` - for it, always. The row now says so.

`API_HOST` stays `api.gethologram.ai`, on the owner's decision, and the
missing record is what gets fixed. The apex answers all of it today - measured
2026-11-16, `/api/models?limit=2` 200, `/api/models/openai-community/gpt2`
200, `/openai-community/gpt2/resolve/main/config.json` 302,
`/via/huggingface.co/.../config.json` 302, `/api/v1/objects/blake3:5d16...`
200 with 544 627 bytes, both `/api/v1/objects/` and `/via/` sending
`Access-Control-Allow-Origin: *` - but it answers only because the apex still
points at the VPS. The hour its A record moves to Pages, a static host can set
no `X-Repo-Commit` on a HEAD and no redirect headers, and every `HF_ENDPOINT`
a reader has copied from a model page stops working. Naming the apex would
buy working commands now and break them at the cutover, so the name stays and
step 1 of `docs/cutover.md` - one `A api 217.216.66.62` record and one Caddy
line, the operator's to apply - is the open item.

Which leaves this recorded rather than claimed: until that record exists, the
commands and links this site prints do not resolve, Buckets' two actions among
them. The header below is honest about what the hub *has*; it cannot be
honest about what the hub can *reach* until the record is added.

The header is now Models, Spaces, Buckets, Docs - Hugging Face's own header
and its order, minus Datasets, which this hub does not index.

### The gate that let the header shrink

A header item whose screen the kernel does not render is the mistake this
change could have made, and HK-11 is the gate that would catch it. It is
evidence only once it has been seen to fail, so it was made to.

The generator cannot produce this defect: `navRoute` and `hasScreen` are both
derived from the one `ROUTES` list in `app/tools/site_spec.py`, so a header
item and its route cannot disagree there. It was therefore written straight
into the generated model - one branch of `navRoute` in `app/src/Site.lex.tex`,
nav item 1 (Spaces) changed from `(routeSpaces)` to `(routeCount)`, which is
exactly "the route was removed and the header item was left behind":

    body: (if (item =? 0) then (routeModels) else (if (item =? 1) then
           (routeCount) else ...

`just app`, in the SDK image `prismpm.lock` selects, exited 1:

    LEXLEAN ERROR: LexLean verification failed:
    Lean rejected `HologramHubKernel.Proofs.Nav` (error): omega could not
    prove the goal: No usable constraints found.
    primary: src/Proofs/Nav.lex.tex, line_start: 15, line_end: 37
    PP5001: LexLean verification failed
    error: recipe `app` failed with exit code 1

Lines 15 to 37 of that file are `navHolds`, the theorem that no input meets
`breaksNav`. With the route gone, `hasScreen (navRoute 1)` is
`routeCount <? routeCount`, which is false, so `breaksNav 1` is true and the
theorem is not provable. The gate names the file, the theorem and the reason.

Restored by re-running `python app/tools/gen_kernel.py`, after which
`app/src/` is byte-identical to `971bed1` on main - the commit whose
`acceptance / ubuntu-24.04` job ran the whole of `just vv`, proof step
included, and passed in 18m20s. That passing run is the restored result;
nothing was re-proved locally, because the local Docker daemon was shared
with another session's proof throughout and its `app` step was unreliable for
that reason rather than any other.

## A search box that answers before the request would have returned

Hugging Face puts a search box beside its logo. Read 2026-11-16: it opens a
panel of sections under the header, and one request answers it -
`/api/quicksearch?q=qwen&type=model&...`, timed three times at **597 ms,
492 ms and 464 ms** for 2,051 bytes, six models back. It has a server.

This site is static, and its search was four round trips deep. Measured the
same day against the published index, five rows drawn:

| query | word list | postings | 5 positions | 5 rows | total |
| --- | --- | --- | --- | --- | --- |
| `qwen` | 224 ms (20 kB) | 405 ms | 222 ms | 251 ms | **1,102 ms** |
| `llama` | 207 ms (31 kB) | 232 ms | 84 ms | 225 ms | **749 ms** |
| `mistral` | 397 ms (142 kB) | 515 ms | 105 ms | 315 ms | **1,332 ms** |
| `bert` | 258 ms (84 kB) | 465 ms | 101 ms | 316 ms | **1,140 ms** |

A full 42-row page was 1,724 ms over 87 requests for `qwen`. Cutting it to
five rows barely moved it, because the rows were never the cost: each stage
waits on the one before it, so parallelism inside a stage buys nothing.

### What was built instead

`data/browse/search/quick/<bucket>.bin` is not an index of postings. It is the
names themselves: the most trending models holding any word in that bucket,
in that order, one per line. The page fetches one the first time two
characters name a bucket and answers every keystroke after it in memory. The
words to match are read back out of each name by the rule that filed it, so
there is no second table to keep in step.

Measured in the page, against a real index over HTTP, typing one character at
a time: the first two characters cost **one request** of 19 to 96 kB; every
keystroke after cost **no request and 0.0 to 13.8 ms**. `stable diffusion`,
sixteen characters, cost one request in total.

### The number that had to change, and why

The first cap was 2,048 names a bucket. The published site is 863 MB of the
1,024 MB GitHub allows (deploy of 2026-11-16) and the build refuses its own
output over 950 MB, so there was about 87 MB of room. At 1,296 buckets and
about 40 bytes a name, 2,048 would have come to roughly 106 MB and broken the
deploy rather than slowed it. `QUICK_ROWS` is 512, which came to 8.8 MB over
1,276 buckets on a 98,796-row slice of the real roll, with 327 buckets already
at the cap - so the full catalogue lands near 32 to 42 MB. The builder now
refuses over 64 MB and names `QUICK_ROWS` when it does, because the assembly
step could only have said the site was too big.

Long digit runs are left out of the suggestion index. Ids like
`0xfaskety/Qwen-Qwen1.5-7B-1717558334` put a unix timestamp in the `17`
bucket, 2.27 MB of the full index and the largest bucket on the site. The full
search index keeps them, so nothing became unfindable; it stopped being
suggested.

### HK-23, and the two defects it was made to reject

`web/browsekey.mjs` is now the one copy of the rule. It was two: the builder
exported `words` and `bucketOf` and the page had its own copy of both, which
is the drift HK-21 guards for the swarm's shards and nothing guarded here.

`index_hk_23` reads the builder, the page and the rule, as `index_hk_21` does.
Registered first and failing, as R3 requires:

    panicked at crates/conformance/tests/index.rs:196:
    HK-23 is registered and not built: assert what its scenario states

Then planted, once per half of the scenario. The page given a bucket rule of
its own, `terms[0].slice(0, 2)` in place of `bucketOf(terms[0])`:

    panicked at crates/conformance/tests/index.rs:217:
    the page spells out a bucket rule of its own; there must be only one

And a panel that calls itself complete whether or not it was filled,
`complete: true` in place of the condition:

    a panel is complete only when it was filled, or the bucket held
    everything there was

Both restored, and `cargo test -p repo-conformance --test index` passes 4 of
4. `tests/browse/quick.mjs` checks the other half - the artifact on disk, not
the source - and runs in `pages.yml` and `roll.yml` beside the browse page
test: every name filed under a word of its own, no bucket past the cap, and
the page's own rule finding them where the builder put them. On the 98,796-row
slice: 1,276 buckets, 200,480 names, 8.8 MB, largest 33 kB, every check ok.

A suggestion list is the fast path and never the only one. Where the head of
the catalogue cannot fill the panel the page says so and reads the full index,
which is the whole catalogue at about a second - the honesty half of the
scenario, and the second defect above is what happens without it.

## A word that named the thing it would not fit

The theme panel offered three modes. The first was drawn **Immer..**

`.theme-panel` was `min(21rem, ...)` and `.seg` laid its three buttons in
`repeat(3, minmax(0, 1fr))`, so the widest label was squeezed to the width of
the narrowest, and `.seg .mode span` carried `text-overflow: ellipsis`, which
turned the squeeze into a clipped word rather than an overflow anybody would
notice. The word was "Immersive", which is the one word in that panel a reader
has to be able to read: it names what the pictures below it are for.

The panel is `26rem` now, the three columns size to their own content, and the
ellipsis is gone - a label that must be legible is not a label to truncate.

### Measured, not styled

A width is a thing that drifts, so `tools/smoke.mjs` now measures the words
rather than trusting the stylesheet. It opens the panel in a real browser at
1440x900 and at 390x844 - narrow, where the whole group folds behind the menu
button and the theme control is inside it - and fails if any label, the
heading or the credit has `scrollWidth` past its `clientWidth`.

Planted by putting the three old rules back. Both widths rejected it, and the
diagnostic is the measurement:

    FAIL http://localhost:8099/ at 1440x900: clipped: Immersive (66 into 45)
    FAIL http://localhost:8099/ at 390x844: clipped: Immersive (66 into 63)

Restored, both pass: `every theme label fits`, at both widths.



Where it runs is narrower than it looks, and saying so is part of the

record. `tools/smoke.mjs` is invoked only by `pages.yml`, which triggers on

push to `main`, and its `smoke` job `needs: deploy`. The check therefore does

not run on a pull request at all, and on `main` it runs after the site is

published: it turns the run red, it does not hold the page back. That is

where every other interface check in this repository already sits, so it is

consistent - but it detects rather than prevents, and the two are not the

same claim.

The gate itself was wrong twice before it was right, which is the reason to
plant rather than assume. It first waited for `#theme-button` before opening
the folded menu, and that control does not exist on screen until the menu is
open: `locator resolved to hidden`, 44 times, then a timeout. Corrected to
wait for `#theme-menu` instead, it timed out at both widths, because that menu
carries `hidden` until it is opened and Playwright's default wait is for
visibility. `state: "attached"` is what was meant: the chrome has been drawn,
not the menu is on screen.

### The pictures

Six now, three to a row, which is Prism AI Foundry's own grid. They are
Foundry's own six, read off its Appearance panel 2026-11-16 rather than
guessed: Jeremy Thomas' Milky Way, Aldebaran S' nebula, Bryan Goff's
Andromeda, NASA's Earth at night, ActionVance's Earth horizon, Dns Dgn's Milky
Way over mountains. A reader moving between the two sites sees one set of
pictures rather than two.

Every one is an Unsplash photo, and until now only a *searched* photo named
its photographer: the three wallpapers this site shipped carried no name, so
the credit line the licence asks for was simply absent for them. Each shipped
picture now carries its photographer and the line is drawn for all six. The
smoke gate asserts it reads `Photo by <someone> on Unsplash`, and that the
panel holds six.

### Highest quality, which is not the largest file

The full-quality originals are 3.9 MB at `w=3840&q=95` and 6.3 MB at `q=100`.
Six of those is about 23 MB on a site that the deploy of 2026-11-16 put at
888 MB of the 1,024 MB GitHub allows, and a multi-megabyte background is a
first paint nobody wants.

So each ships at `w=1920&q=85` - 297 kB to 845 kB, 3.0 MB for six against the
1.9 MB the three they replace took - and that copy is what paints. The page
then asks the proxy for a render at the width this screen can actually show,
at `q=90` rather than the 85 even searched photos used to get, and swaps it in
when it has decoded. Measured in the page: **2560x1707 at q=90** on a
2560-wide display; `wallWidth()` goes to 3840. If the proxy cannot be reached
the shipped picture stays, which is a whole picture rather than the 480px tile
the old code fell back to.

So the copy a reader gets is the best Unsplash will render for the display in
front of them, rather than whichever one happened to ship.

## Three controls that moved and did nothing

The browse panel was read against Hugging Face's own, at
`huggingface.co/models`, on 2026-11-16. Theirs: chips 28px tall with 8px of
side padding, 14px text, an 8px radius, a 1px border; headings 14px at weight
500; `+ 44` a chip in the row rather than a bar beneath it; the Main tab
stacking six sections - Tasks, Parameters, Libraries, Apps, Inference
Providers, Hardware.

Ours: chips 32px with 12px of left padding and a filled pill around every
count, which made the widest chip **199px against their 142px**. Two of ours
are 380px in a 338px column, so one ever fit per row and a section showed
three values where theirs showed eight. The Main tab showed **two** sections.

### What was actually wrong, which was not the styling

Three facets were drawn over the roll that nothing acted on.

- **Parameters.** The slider rendered, moved under the mouse, and filtered
  nothing. The roll has indexed `parameters` all along - it is in the same
  postings `task` and `library` come from - but no line mapped it into the
  counts the panel is built from, so `can()` dropped the section whenever the
  roll was driving, and when it was drawn by hand it had no filter behind it.
- **Status.** Offered on Main. Choosing `Verified` changed nothing, because
  only the addressed index can answer it and nothing moved the page there.
- **Sources.** The same, except that choosing a source *did* move the page -
  that branch existed - while the chips were never drawn, so the one facet
  with a working path behind it was the one a reader could not reach.

A control that moves and does nothing is the Sign in button of this morning,
further down the page. So the fix is one rule, named once and read twice:
`HUB_FACETS` is the list of facets only this hub can answer, `can()` offers a
facet when the roll counts it **or** it is one of those, and the branch that
leaves the roll asks the same list. The parameter range is applied to the
roll as the union of the buckets between its handles - the roll files each row
in the bucket of the largest stop its count reaches, and those stops are the
ones the screen draws, so no dictionary is needed.

Measured in the page against a real index: the slider took the catalogue from
**98.8k to 2.4k** at `?num_parameters=12B,> 500B`, and `?hub_status=Verified`
returned **444 models**, every card badged. Both returned nothing at first,
which was the preview's fault and worth recording: the kernel had been stubbed
to serve screens from a file, and the addressed index is only accepted once
the kernel answers. With the real holo loaded they both work. A preview that
stubs the thing under test proves nothing.

### HK-26

Registered for the class, not the three instances: *a filter the panel offers
is one whatever is driving the list can act on, so a control is never drawn
that cannot narrow anything.* Failing first, as R3 asks:

    panicked at crates/conformance/tests/index.rs:
    HK-26 is registered and not built: assert what its scenario states

Then planted once per half of the rule, and rejected by name each time:

    the parameter range must be applied to the roll, not merely drawn over it
    choosing one of this hub's own facets must move the page to the records
      that answer it
    a facet is offered only when the roll counts it or this hub can answer it

The third plant is the interesting one: it spells the hub's own facets as a
second list, `["sources", "status", "format"]`, which is exactly how a facet
comes to be offered on a page that will not act on it. All three restored,
`cargo test -p repo-conformance` passes 20 of 20.

### What the gate caught that this change did not expect

`just vv` failed the first time on `kernel_hk_16`:

    the condition of breaksQuery in app/src/Proofs/Query.lex.tex changed

Removing the Status facet renumbered the query-parameter mapping HK-16 pins.
That is the pin working: the facet set may change, but not quietly. The new
condition was taken out of the regenerated model rather than retyped, because
a pin written by hand is a pin that can disagree with what Lean proves.

### The panel now

Tabs are this hub's own rather than Hugging Face's: Main, **Sources**, Tasks,
Libraries, Languages, Licenses, Other. Main holds Sources, Tasks, Parameters,
Libraries. Sources - which hosts can serve a model's bytes - is the one thing
this catalogue can say that theirs cannot, so it is first and has a tab.

The chips carry no counts, on the owner's decision. That is what buys the
density: without the count the same chip is about 145px and two fit per row,
which is how a section shows eight values instead of three. Hugging Face's
carry none either. The number is not lost - the results header counts what the
filters leave, which is the count a reader is asking about when they pick one.

`Status` is gone from the panel on the owner's decision. `statuses` stays in
the screen, because it still names what a card's Verified or Queued badge
says; it is no longer offered as a filter.

The background a visitor with no choice of their own sees is now named by the
screen (`"wallpaper"`) rather than taken from the head of the wallpaper list,
so the order the panel draws them in and the picture the site opens on are two
decisions rather than one accident of position. Verified by clearing
`localStorage` and reloading: the page opens on NASA's Earth at night, the
panel marks that tile selected, and the credit reads Photo by NASA on
Unsplash.

### Two routes the Docs page claimed and the hub does not answer

Found while checking the Hugging Face dialect on the apex, which is where
`API_HOST` points since #45. The dialect is real - measured 2026-11-16 against
`https://gethologram.ai`:

- `GET /api/models?search=qwen&limit=3` answers 200 with Hugging Face's own
  shape: `id`, `likes`, `trendingScore`, `downloads`, `tags`, `pipeline_tag`,
  `library_name`.
- `GET /api/models/openai-community/gpt2/tree/main` answers 200 with 17
  entries carrying `oid` and `lfs`.
- `GET /openai-community/gpt2/resolve/main/config.json` answers **302** to the
  exact commit with `X-Repo-Commit`, `X-Linked-Etag`, `X-Linked-Size: 665` and
  `X-Hub-Source: huggingface.co` - the headers a static host cannot set, which
  is the whole reason this name mattered.
- `/openapi.json` is 51 paths and 52 operations, OpenAPI 3.1.

Then every route the Docs screen advertises was called. Two answered 404:

    GET /api/models-tags-by-type    404
    GET /api/quicksearch            404

In every form, with and without Hugging Face's own parameters (`?q=`,
`&type=model`, `&type=user`), and neither appears among the 51 paths of the
published spec.

They looked true because `edge/edge.mjs` does answer them - that is this
repository's own edge runner, and the hub the apex serves is another
implementation. The table says what a tool gets when it is pointed at
`API_HOST`, so a route only the edge answers does not belong in it. Both rows
are gone. That is the same rule that took the Sign in button off the header
and the three dead controls out of the filter panel: a claim with nothing
behind it is removed, not reworded.

The nine rows that remain were each called afterwards, and each answers:
resolve 302, `/api/models` 200, `/api/models/{repo}` 200, `revision` 200,
`tree` 200, `paths-info` 200, `refs` 200, `commits` 200. `/api/whoami-v2`
answers 404, which the row already describes as always refused.

Two things found and not changed, recorded so the next reader does not have to
measure them again. `paths-info` and `commits` answer 200 but are **absent
from the published `/openapi.json`**, so that spec under-reports rather than
over-promises. And `/api/whoami-v2` is a bare 404 on the apex where
`edge/edge.mjs` gives a typed 401 `RepoNotFound`; both are refusals, but the
Answers table's codes describe the edge's.

## HK-27: the Spaces, published only as they were sealed

The twelve Spaces gethologram.ai serves were built and stored in
`Hologram-Technologies/hologram-live`. They move here so this repository is
their one source. Each is a sealed artifact: `holospace.lock.json` names every
file by SHA-256 and size, and its root is the SHA-256 of `manifest.json`.
So an import can be checked, not just trusted.

What is carried here: each Space's own files (`spaces/<id>/`), the small
shared runtime (`spaces/runtime/`), the catalog and the three style files the
Spaces were sealed to load from the hub's origin (`spaces/compat/`), 16 MB in
all, imported from hologram-live at `329335d`. What is not: the ONNX Runtime,
about 178 MB. Its files are byte for byte the ones npm publishes in
`@huggingface/transformers` 3.0.0-alpha.7, 3.2.1, 3.3.1, 3.3.3 and 3.5.0,
`@xenova/transformers` 2.14.1 and `onnxruntime-web` 1.17.1 (every file hashed
against its lock entry on 2026-11-16), so `spaces/sources.json` pins those
tarballs by their sha512 integrity instead. One file no package publishes, a
100-byte shim for the 3.0.0-alpha.7 runtime, is carried.

Registered first and failing, as R3 requires:

    panicked at crates/conformance/tests/spaces.rs:6:
    HK-27 is registered and not built: assert what its scenario states

**What the check found.** Assembling the twelve, `tools/spaces.mjs` refused
three of them: kokoro-tts, remove-background and smollm-chat.

    spaces: kokoro-tts/runtime/holo-spaces-hf-fetch.mjs: not the bytes its lock names

Their locks name `runtime/holo-spaces-hf-fetch.mjs` at
`4c587387…` (12,896 bytes). Those bytes are in none of the places that could
hold them:
- not in either version hologram-live's history has (`41c210d5…`, `fff64e2a…`);
- not in its registry storage;
- not on the server's IPFS node or the Filebase gateway.

gethologram.ai serves every Space the shared runtime, `41c210d5…`, so these
three have not been the artifacts their roots name. They are re-sealed with the
file they run. The lock entry and the manifest layer take its digest, size and
raw CID, the root becomes the SHA-256 of the new canonical manifest, and the
IPFS root is dropped, because that tree is no longer the artifact. Each one is
recorded in `spaces/sources.json` under `resealed`, old root and new:

| Space | was | is |
| --- | --- | --- |
| kokoro-tts | `sha256:2fe30a8f…` | `sha256:2bb82cc2…` |
| remove-background | `sha256:c357b95f…` | `sha256:11e7f7d4…` |
| smollm-chat | `sha256:f3633596…` | `sha256:88491b11…` |

Checked first that the CID function reproduces the original tool's output, on
an entry it sealed (kokoro-tts `icon.svg`).

Then `spaces_hk_27` passes, and `tools/spaces.mjs` assembles all twelve:

    spaces: 12 Spaces, each the artifact its root names

Planted: one byte appended to `spaces/kokoro-tts/icon.svg`.

    panicked at crates/conformance/tests/spaces.rs:102:
    kokoro-tts/icon.svg: the size is not the lock's

Restored, the file hashes to its lock entry again (`872dd0aa…`) and the test
passes.

The Spaces are served from the VPS (`deploy/spaces/`), not from Pages. The
Pages site is 888 MB of its 950 MB budget (the 2026-11-16 run), and the
runtime alone would take it past that. `deploy/spaces/deploy.sh <commit>` runs
the same assembler, so a release that fails HK-27 is never swapped in. It
swaps by renaming one symlink. The rename and the cleanup were run three times
in a scratch directory on the server: the live link always resolves, and the
previous release is kept for a rollback.

## HK-28: an object store this hub owns

The Buckets page checks an object by fetching `/api/v1/objects/<address>`,
hashing what arrives and asking the kernel's accept rule. Until now that path
was hologram-live's `hologram serve`, and the example the page offered was a
hologram-live catalog object. There is a store here now:
- `tools/objects.mjs` files every file of a published Spaces release under the
  SHA-256 of its bytes, as hard links, so it costs no second copy;
- `deploy/spaces/deploy.sh` builds it after the Spaces;
- Caddy answers `/api/v1/objects/sha256:<hex>` from it.

The screen changes in the model (`app/tools/site_spec.py`). The example is
kokoro-tts's manifest, whose address is that Space's root, read from
`spaces/catalog.json` so it follows a re-seal. The printed command fetches that
object and pipes it to `sha256sum`. The "Open buckets on the hub" link and the
`buckets create` command go: they named hologram-live's account storage, which
this hub does not have.

Registered first and failing:

    panicked at crates/conformance/tests/buckets.rs:6:
    HK-28 is registered and not built: assert what its scenario states

Planted, one defect at a time, each restored before the next:

| Defect | Rejected with |
| --- | --- |
| `tools/objects.mjs` names an object by its path, `update(file)` | `tools/objects.mjs must name each object by the SHA-256 of its bytes` |
| the example address one hex digit off | `the Buckets command must fetch the example object, sha256:2bb82cc2430…` |
| the command's address one hex digit off | `the Buckets command must fetch the example object, sha256:2bb82cc2436…` |
| both changed together to `sha256:ffff…` | `the example sha256:ffff… is not the manifest of any Space the store holds` |

The first attempt at the second defect passed, which exposed a gap. The
address appears twice on the screen, and the plant had changed the command's
copy, which nothing checked. The test now requires every SHA-256 address on
the Buckets screen to be its example, and the command to fetch it.

Restored, `python app/tools/gen_kernel.py` reproduces the model byte for byte
and `buckets_hk_28` passes.

## HK-29: the index asks no other hub

`tools/index.mjs` asked `gethologram.ai/data/files/<repo>.json` at every
build which other sources hold a release, because only the old hub had hashed
them. With hologram-live retired that read 404s, and every release would be
indexed with no second source: `/via/ipfs` and `/via/modelscope` would refuse
every model.

The answer now lives here. `sources/holders.json` records what the old hub's
last daily build wrote (2026-11-16, 10:00 UTC, 404 files):
- for each release, its revision;
- the hash of the file the entry was read from;
- the sources a client can be sent to: 239 ModelScope bases and 13 IPFS pins.

An entry counts only for the revision it names, as before, so a release that
has moved since is indexed with no second source rather than a stale one. The
signed index's predicate names `sources/holders.json`, and when it was read,
as the place its holders came from.

Registered first and failing:

    panicked at crates/conformance/tests/index.rs:394:
    HK-29 is registered and not built: assert what its scenario states

Planted, each restored before the next:

| Defect | Rejected with |
| --- | --- |
| the old read put back, falling back to the record | `tools/index.mjs must not ask another hub for holders (it names gethologram.ai)` |
| the revision check dropped, `if (held)` | `tools/index.mjs must take a holder entry only for the revision it names` |

A run of the builder with a fresh cache (`node tools/index.mjs <dir> 3`, 26
records) gives gpt2 ModelScope and IPFS, all-MiniLM-L6-v2 ModelScope and IPFS,
and Qwen3.8-27B ModelScope, all read from the record.

## HK-30: gethologram.ai answers only from this repository

The cutover sends every path of the apex to this repository: the edge, the
Spaces and their object store, and this repository's site for the rest.
hologram-live's resolver, sign-in, server, registry and site are stopped. That
left the site printing three commands that would reach nothing: `oras pull`
and `ollama run` on every model page, which speak `/v2/`, and `curl
gethologram.ai` and `curl gethologram.ai/models`, which answered with the agent
page and section briefs the old site negotiated. A command the site prints is a
claim about what the apex answers, so the class is registered, not the
instances.

Failing first, as R3 asks, on the route record as it stood (it still fell back
to the old site):

    the apex may answer only from this repository's edge, Spaces and site, not hub-site:8080

The record is now the site block exactly as it runs, the two OCI and Ollama
rows are gone, and the two `curl` commands ask the edge's `/api/models`, which
answers them (measured against the apex: `?limit=3` and `?search=gpt2` both
200; `?sort=trending` is a 400, so it is not offered). The record also makes
Pages' absolute redirects relative, which the routes before it did not:
`/models/<owner>/<name>` without its slash was sent to
`hologram-technologies.github.io`, off the apex.

Each planted defect, restored after, is rejected by name:

    Ollama offered again:     ollama run {host}/{repo} needs /v2/, which the apex does not route
    a bare curl at the apex:  curl gethologram.ai asks the apex for /, which no route sends to a runner of this repository
    /v2 routed to the edge:   the route record must not route /v2: no runner of this repository answers it
    old site as a fallback:   the apex may answer only from this repository's edge, Spaces and site, not hub-site:8080

Restored, `cargo test -p repo-conformance --test apex` passes.

## HK-33: `curl gethologram.ai` answers again

The cutover retired the agent page that answered a bare `curl gethologram.ai`,
so the home page printed `curl https://gethologram.ai/api/models?limit=3`
instead: 46 characters, wider than a phone, and broken unquoted in zsh, where
`?` is a glob. Measured 2026-11-16, plain `curl gethologram.ai` printed nothing
(an empty 308) and over https it printed the site's HTML.

The answer is now a static file. `site_spec.py` holds the guide in the home
screen's model; `gen_kernel.py` writes it to `web/agent.txt`, which Pages
publishes with the site. The route record sends a request for `/` whose
User-Agent starts `curl/`, `Wget/`, `HTTPie/` or `xh/` to that file, in the
https block and in a new http block that otherwise redirects to https as
Caddy's automatic redirect did. No server composes the answer. Checked in
`caddy:2-alpine` with the record as written: curl and Wget at `/`, over http
and https, reach Pages' `/hub/agent.txt`; a browser at `/` gets the site; plain
http elsewhere answers 308 to https; every response at `/` carries
`Vary: User-Agent`.

Each planted defect, restored after, is rejected by name:

    a stale guide file:          web/agent.txt must be the model's guide exactly; run python app/tools/gen_kernel.py
    the http block removed:      the http block must send a tool's bare request to the guide
    https route to another file: the https block must send a tool's bare request to the guide (HK-30 fails too)

Restored, `cargo test -p repo-conformance --test apex` passes.

## HK-34: the landing hero fits a phone

On a 375-pixel phone the hero ran 486 pixels wide and the headline was cut off
on the right. Cause: `.land` and `.land-copy` are grids with no columns, so
the one implicit column was as wide as the longest line, and the command does
not wrap. Both now lay out in `minmax(0, 1fr)`, and every child of the hero is
at most that column wide, so a long command ends in an ellipsis (the copy
button still copies it whole).

The rule is checked twice. `apex_hk_34` reads the stylesheet, and rejects the
planted defect of the column rule removed:

    the landing and its copy must lay out in one column the window bounds

`tools/smoke.mjs`, run on the published site after each deploy, measures every
box in the hero and the page against the window at 320, 360, 375, 390, 412,
768, 1440 and 1920 pixels wide. The same measurement against the live apex,
2026-11-16, in Chromium, WebKit and Firefox: with the stylesheet as deployed it
fails 15 of 24 (every width up to 412 in each engine, for example
`land-copy 16..502` at 320); with this stylesheet routed in it passes 24 of 24,
with the old long command and with `curl gethologram.ai`.
Restored, `cargo test -p repo-conformance --test apex` passes.

## HK-31 and HK-32: the surface Hugging Face publishes, answered as it answers

Measured 2026-11-16 against gethologram.ai, before this change: model reads
matched huggingface.co, and every dataset and Space call answered 404, so
`datasets.load_dataset` and `hf.space_info` failed through the hub. Writes and
`whoami` answered 400 BadRequest (or 404 from the site), where huggingface.co
answers a client with no token 401 with a Bearer challenge, so
`huggingface_hub` raised a different exception through the hub.

The surface is now one table in `app/tools/site_spec.py`, in Hugging Face's
own paths and names, for models, datasets and Spaces: 52 operations, generated
into the site model and served by the kernel on the docs screen. The kernel's
`route` decision (request `08 method kind operation`) says how each request is
answered, from that table alone, and Lean proves two statements over every
request: a read Hugging Face answers a client with no token is never refused
(`surfaceHolds`, HK-31), and anything else is refused (`anonymousHolds`,
HK-32). The edge routes by the table and asks the kernel; it decides nothing.

### What the gate caught on the way

- The independent reader, Hugging Face's own published surface pinned in
  `tools/hf-surface/inventory.json`, found nine operations the table did not
  name: discussions, a discussion, and a pull request's storage estimate, for
  each repository type. Each is now a row.
- PrismPM refused the first kernel, `TooLarge`: `route` was one chain over
  `((op && kind) && method)`, and each `&&` in a condition compiled to join
  points. Nested `if`s by operation, kind and method compile flat.
- LexLean refused the first proofs, `LLT4001 recursion limit exceeded`: each
  statement was one disjunction over 140 cases. Then Lean's `omega` would not
  split a 52-operation table, and does not reason about a Bool it is not
  shown. The final shape needs neither: `readAnswer` is the table (the answer
  for each public read, 0 for anything else), and `route` refuses on 0 and
  otherwise answers with `readAnswer` kept below a refusal. Both proofs unfold
  `route` alone and are arithmetic over one unopened number.
- Lean rejected `errorsHold` once the anonymous refusal was added to the
  dialect: with 13 answers, each its own branch, `omega` gave up. `hfStatus`
  and `hfCode` now have one branch per value, and both HK-12 proofs hold.

### Planted defects, each rejected by name and restored

    refs dropped from the surface:
      Hugging Face publishes GET /api/datasets/{namespace}/{repo}/refs, and the hub's surface does not name it at that path
    a public read refused as owner only:
      GET /api/datasets/{namespace}/{repo}/likers is answered by Hugging Face to a client with no token, and the kernel routes it to Some(4)
    an owner-only read relayed:
      GET /api/spaces/{namespace}/{repo}/secrets is owner only on Hugging Face and must be refused as it refuses
    the anonymous refusal names an error code:
      with no X-Error-Code, as Hugging Face sends none (left: "RepoNotFound")
    the edge challenges without Hugging Face's realm:
      the edge must challenge as Hugging Face does
    the edge answers what the kernel refuses:
      the edge must ask the kernel's route decision and refuse what it refuses

### A Hugging Face client, through the edge

`huggingface_hub` 2.4.0, no token, against huggingface.co and against a local
edge running this revision's kernel: 32 observations, all equal, covering
models, datasets (info, files, README, a parquet file, tree, paths-info, refs,
search, a missing dataset, a missing file, `imdb` by its old name), Spaces
(info, files, `app.py`, search), `gpt2` by its old name, `whoami` and an
anonymous `create_repo`. One observation records the answer rather than the
exception class: `huggingface_hub` calls a 401 with no X-Error-Code
`RepositoryNotFoundError` only for an `https://` endpoint, so against a local
`http://` edge the class reflects the URL scheme, and the answer, `[401, null]`,
is what the hub controls.

### What is not equivalent, deliberately

The hub holds no tokens. A request that needs one, a write, a gated or
private repository, an owner-only read, is answered as huggingface.co answers
a client with no token. Datasets and Spaces are answered from Hugging Face's
own answer, as a model outside the signed index is; indexing them is a
separate step.

## HK-35 to HK-38: every safetensors tensor carries a UOR address, and every reader checks it

Audited 2026-11-17 (`verification/hub-trustless-pull.md`, kept outside this
change): tensor addresses existed for three models, all on this hub's BLAKE3
axis and none minted by `uor-addr`, because `uor-addr 0.2.0` had no
safetensors realization. The runner served its cache without re-hashing it,
so a cached copy with one byte changed reached the client, and a mismatch was
answered 503 NoSource, the same as an outage.

`uor-addr 0.4.0` (crates.io, 2026-11-17) addresses safetensors (canonical form
2) and GGUF (canonical form 3) with one leaf rule: each tensor is represented
by the BLAKE3 of its own bytes, and the label is the BLAKE3 of the skeleton. A
tensor's leaf is therefore its address, the number the runner's manifest and
hologram's `substrate.rs` already use, and a row carries one number per tensor,
`address`, where under 0.3.0 it carried a SHA-256 `uorLeaf` beside it.
`uor-label` re-derives the label from the skeleton and every leaf from its byte
range before it prints either.

- `HK-35`: `uor-label` chooses the realization from the file's first bytes and
  mints safetensors files through `uor_addr::safetensors`. The index builder
  addresses them, and the root names one canonical form per realization
  (`{"gguf":3,"safetensors":2}`). `manifests/uor.txt` adds gpt2, all-MiniLM,
  bge-small and Qwen3-0.6B (BF16). Measured locally on all-MiniLM and
  phonon-31m (two safetensors files beside two GGUF files): 5 files, 660
  tensors. All 104 of all-MiniLM's tensor addresses equal the runner's signed
  manifest's.
- `HK-36`: a cache hit is checked against the file's address and every
  witnessed tensor, as a fresh fetch is. A copy that fails is deleted and
  fetched again, and no source is blamed.
- `HK-37`: when sources sent only wrong bytes and none was merely
  unreachable, the refusal is 502 Quarantined (code 21), naming both
  addresses. A file with no address to compare against stays 503 NoSource.
- `HK-38`: `web/uor-verify.py`, published at the site root, uses only the
  Python standard library. It recomputes each file's label under uor-addr's
  own executable specification (vendored from tag v0.4.0, with BLAKE3's
  reference implementation in pure Python) and every tensor's address, and
  names each tensor that differs. The pure-Python BLAKE3 runs at about
  0.74 MB/s, so `--fast` uses the official `blake3` package instead and says
  so; the default stays standard-library only.

### Planted defects, each rejected by name and restored

    the builder reads GGUF only (HK-35):
      the builder must address safetensors files, not only GGUF
    cache hits not checked (HK-36, tests/runner/serve.mjs):
      a corrupted cached copy must never reach the client
    a mismatch refused as an outage (HK-37, tests/runner/serve.mjs):
      503 !== 502
    the verifier skips the label (HK-38, tests/uor/verify.py):
      the flipped-tensor case fails: the refusal no longer says the label differs

Restored, `cargo test -p repo-conformance`, `node tests/runner/serve.mjs`,
`node tests/uor/index.mjs` and `python3 -I tests/uor/verify.py` pass.

### Not covered

Tensor-level checks in the runner compare against the BLAKE3 manifest
`tools/manifest.mjs` builds from Hugging Face's bytes. Under 0.4.0 those are
the same numbers as the UOR rows' tensor addresses, but the runner does not yet
read the UOR rows. `node tests/uor/index.mjs` needs an index built from the
live catalogue, which the Pages workflow builds; it was not run locally for the
0.4.0 change. ONNX files remain unaddressed.
## HK-43 and HK-44: a tensor fetched in verified pieces, and the tables that make it so

Measured 2026-11-18, in Chrome on Windows (24 cores), against Hugging Face's
CDN (`us.aws.cdn.hf.co`), on `embeddings.word_embeddings.weight` of
`sentence-transformers/all-MiniLM-L6-v2` (46,881,792 bytes, 45 pieces):

| How the tensor's bytes were taken | Time | Throughput | First verified bytes |
| --- | --- | --- | --- |
| one plain Range request, nothing checked | 16.6 s | 2.8 MB/s | |
| six plain 8 MiB requests, nothing checked | 23.6 s | 2.0 MB/s | |
| `verifiedFetch`, 8 MiB per request, 6 in flight, piece table, 8 workers | 12.6 s | 3.7 MB/s | 5.8 s |
| the same, with piece 0 requested alone | 17.0 s | 2.8 MB/s | 0.48 s |

The connection is the limit: checking every piece against the published table
costs nothing measurable, and all 45 pieces matched with none retried. Asking
for piece 0 alone took the first verified bytes from 5.8 s to 0.48 s. Hashing
alone runs at 0.94 GB/s on one browser thread (BLAKE3 1.8.7, `wasm32_simd`).

- `HK-43`: `web/pieces.mjs` uses a piece only when `pieceDecision`, the
  kernel's rule transcribed, answers reuse or deliver. A range covers up to 8
  pieces, and each piece is still decided on its own; a piece that fails is
  requested again alone, from the next host. Only partial answers are read.
  The model page's address tab fetches through it, and its verdict is still
  the kernel's accept rule, over the fold of the chaining values the page
  observed (`HK-25`).
- `HK-44`: `uor-label` takes each tensor's leaf through BLAKE3's tree cut at
  1 MiB, so the same pass checks the leaf and yields the piece table, which
  the builder publishes at `data/uor/pieces/<address hex>`. Built locally from
  the bytes of all-MiniLM: 104 tensors, 13 over 1 MiB, each with a table that
  folds to its address (`node tests/uor/index.mjs`, 7 checks).

### Planted defects, each rejected by name and restored

    the fetcher drops the table check (HK-43):
      pieces_hk_43, and tests/pieces/fetch.mjs names the input
      {"tableHolds":false,...,"observedMatches":true,"lengthMatches":true,"sourcesLeft":0}
    a stored piece reused without its answer (HK-43):
      pieces_hk_43, and tests/pieces/fetch.mjs: the changed piece was reused
    the builder stops publishing tables (HK-44):
      index_hk_44: the builder must publish each tensor's table under the tensor's address

### Not covered

The address tab was not exercised in a browser against the live kernel: the
fetcher was (above), and the tab's verdict path is the kernel accept rule
`HK-25` already pins. The live index gains tables on the first Pages build
after this merges.

## HK-56: this repository writes its own holders record

`sources/holders.json` was the last answer of the old hub's daily build
(2026-11-16), which read it from a server that no longer runs. Nothing could
rewrite it, so every release that moved since lost its second source, and
`hologram-live` could not be archived without freezing the record for good.

`tools/holders.mjs` now writes it. For every file of the revision Hugging Face
names it asks ModelScope directly: an LFS file is held when ModelScope's
`X-Linked-Etag` equals Hugging Face's `lfs.oid`, a small file when the git blob
id of the bytes ModelScope serves equals Hugging Face's `oid`. Anything else is
listed as missing. An IPFS pin from the previous record is kept only while
Hugging Face names the revision it was pinned at. `.github/workflows/holders.yml`
runs it weekly and proposes the result as a pull request.

Measured 2026-11-30 on three releases before the full run: gpt2 and
Qwen3-0.6B lack only `.gitattributes` on ModelScope and bge-m3 only
`imgs/.DS_Store`, exactly as the old record said.

The full run, 2026-11-30: 409 releases, 273 with a second source (269
ModelScope bases, 13 IPFS pins), against 243 of 404 in the old record. Thirty
releases failed on the first pass (renamed repositories answering 307, dropped
connections, timeouts); the tool now follows renames and retries a whole file
check, and a rerun of those thirty read all but one, which Hugging Face no
longer lists and keeps its previous entry as the record of who held it.

Registered first and failing:

    panicked at crates/conformance/tests/index.rs:947:
    HK-56 is registered and not built: assert what its scenario states

## HK-57: gethologram.ai is published only from main

The site moved from GitHub Pages to IPFS on 2026-11-16, but nothing published
it: a build reached the domain only when someone added it by hand under the
IPNS name. `main`'s route record also still said Pages, while the server
answered from IPFS; it now records the site blocks as they run (compared line
by line with `/root/twenty/Caddyfile` on 2026-11-30; the one other block there
is another domain), with the HK-30 and HK-33 updates #70 made for that route.

Before the change, main's Pages site and the domain served the same bytes for
`hub.mjs`, `hub.css`, `app/app.holo` and `index.html` (SHA-256 compared), so
the first automatic publish changes nothing a visitor sees.

Registered first and failing:

    panicked at crates/conformance/tests/apex.rs:321:
    HK-57 is registered and not built: assert what its scenario states

Planted, each restored before the next:

| Defect | Rejected with |
| --- | --- |
| every file counted as held, `files.filter((f, i) => false)` | `a file must be missing unless what was observed equals Hugging Face's hash for it` |
| a pin kept whatever revision it was pinned at, `if (true)` | `an IPFS pin must be kept only for the revision it was pinned at` |
| the old hub's record left in place | `sources/holders.json must be written by tools/holders.mjs` |

| the SHA-256 check removed from the publish script | `the publish script must refuse a file that is not the SHA-256 listed` |
| files fetched from `https://gethologram.ai/` instead of Pages | `the publish script must fetch from no other host` |
| the manifest step removed from `pages.yml` | `pages.yml must list the site with tools/site-manifest.mjs` |

Run on the server against a three-file site under a throwaway key, removed
afterwards: the first run published the directory and the name resolved to
it, with the big file's bytes equal to the source's; a second run with the
same list did nothing; a changed file was the only one fetched again; a list
naming a size the served file does not have, and a list with `../etc/passwd`,
were each refused with the published root and name unchanged.

The first publish of main's build (13,229 files, 882 MB) placed 46 files a
minute: four `docker exec` calls per file, each most of a second. The script
now decides which files it already holds in one pass, adds and places files
through the node's API on loopback (about 43 ms a copy, measured on the
server), and writes the directory once at the end; it placed 229 files a
minute while fetching every file, and a later build fetches only what changed.
The IPNS publish itself takes about 27 seconds. The three planted defects
above are rejected by the same assertions.

## HK-58: checking every byte is one command

The local runner checks every file and every addressed tensor before it hands
them on, but it ran only from a checkout with `node runner/serve.mjs`, so a
user pointing `HF_ENDPOINT` at gethologram.ai got redirects and no check.
`runner/Dockerfile` now builds it, and one command in the README builds that
image from main and starts it on loopback, with its verified bytes in a named
volume and a restart policy that brings it back after a reboot.

Built and run locally on 2026-11-30: the kernel loaded with 99 examples
replayed, `openai-community/gpt2` `config.json` came through with the git blob
id Hugging Face lists (`10c66461e4c1...`), and after `docker restart` the
volume still held the verified file.

The README's command, built from GitHub, served in 9 seconds. `hf download
openai-community/gpt2 model.safetensors` through it failed on the client's
default ten-second read timeout, because the runner checks a whole file
before it sends the first byte; with `HF_HUB_DOWNLOAD_TIMEOUT=3600` it
succeeded in 12 min 45 s (Hugging Face dropped the connection once and
another source served the file), SHA-256 `248dfc3911869ec4...`, Hugging
Face's `lfs.oid`. The command now sets that timeout.

The runner workflow now builds the image
from its checkout and runs the Hugging Face client comparison through it,
before and after a restart.

Registered first and failing:

    panicked at crates/conformance/tests/runner.rs:201:
    HK-58 is registered and not built: assert what its scenario states

Planted, each restored before the next:

| Defect | Rejected with |
| --- | --- |
| `web/piece-worker.mjs` left out of the image | `runner/Dockerfile must copy web/piece-worker.mjs, which the runner loads` |
| the README publishing the runner on every interface, `-p 8788:8788` | `the README must give the one command, the endpoint it serves, and a client timeout long enough for a whole file to be checked` |
| the workflow's restart removed | `the runner workflow must drive the image with a client: docker restart hologram` |

## HK-57: the publish, the server's disk and the node's write limit

The server's disk reached 99% on 2026-11-30 (1.2 GB free; the IPFS node at
14 of its 15 GB), and a publish was refused with `500` from the node. The
cause was not the disk: the node holds at most 256 unwritten directory
changes (`reached limit of 256 unflushed MFS operations`, read from the API),
and the script made thousands before writing. It now writes every 200. It
also refuses to start, or to add a file, with under 1,500 MB free; removes
its folder when a run stops before publishing; unpins whatever root the name
served before; and runs garbage collection after publishing. A garbage
collection on 2026-11-30, with the live root pinned, removed 43,137 blocks
and freed 1.2 GB.

Run on the server under a throwaway key, removed afterwards: a publish
succeeded with its root pinned; a run refused for a wrong SHA-256 left no
folder in IPFS and the root unchanged; a new build was published, the old
root unpinned and the new one pinned; a run below the free-space floor was
refused before it built anything.

| Defect | Rejected with |
| --- | --- |
| garbage collection after publishing removed | `the publish script must take back the replaced build's disk` |
| the periodic write removed, `if false; then` | `the publish script must write its changes before the node's limit of unwritten ones` |

## HK-59: a file streams while it arrives, and only a checked file completes

The runner checked a whole file before its first byte, and the Hugging Face
client gives up after ten seconds without one, so a large file failed through
the runner unless the client's timeout was raised (HK-58). `app/src/Stream.lex.tex`
now decides what may be sent: a streamed file's final piece only once the whole
file matches its address (`Proofs.StreamFinal.streamFinalHolds`), and a resume
from where the client left off only when no byte of the file went out before it
was checked (`Proofs.StreamResume.streamResumeHolds`). `runner/stream.mjs`
transcribes the rule and `runner/local.mjs` asks it before it sends.

A per-piece rule was considered first and dropped: piece tables cover each
tensor over 1 MiB (HK-44), not a whole file, so a file's header and small
tensors have no piece hash to check while streaming. Holding back the final
piece works for every file. Resuming is the hazard it leaves:
`huggingface_hub` 2.4.0 appends a ranged answer to the bytes it holds
(`file_download.py:377`) and checks only the size (`:443`, `:490`), but on a
`200` to a ranged request it discards its partial copy (`:405`-`:417`). So a
resume of a file that went out before it was checked is answered with the whole
file.

`tests/runner/stream.mjs`, against sources that send half a MiB every 150 ms:
the first byte reached the client about 930 ms before the source finished and
nothing of the final 1 MiB went early; a source sending other bytes was cut
after 2.5 of 3.5 MiB; resuming that cut download got the whole file, `200`; a
file never sent early resumed with `206`; a resume while the file was still
arriving joined the stream and got the whole file, `200`, before the source
finished. Every other runner test passes unchanged.

Through the runner's image, `hf download openai-community/gpt2
model.safetensors` with the client's default settings: downloaded in 309 s,
SHA-256 `248dfc3911869ec4...`, Hugging Face's `lfs.oid`. The client timed out
once on the source's first byte, resumed, and joined the stream. Before this
change the same command failed after 324 s, every resume waiting for the whole
file.

Lean's proof ran locally in the pinned SDK image and was stopped twice by the
disk, once after LexLean reported the exact axioms the proofs use
(`[Quot.sound, propext]`, now declared); the proof gate in CI proves them.

Registered first and failing:

    panicked at crates/conformance/tests/kernel.rs:610:
    HK-59 is registered and not built: assert what its scenario states

Planted, each restored before the next:

| Defect | Rejected with |
| --- | --- |
| the final piece sent without asking the rule | `runner/local.mjs must ask the rule before it sends: releaseDecision(1, accepted) === CUT` |
| nothing held back, `const early = head.size;` | `no byte of the final piece may go before the file is checked (sent 3145728 early)` |
| every resume answered from where it left off | `runner/local.mjs must ask the rule before it sends: ...` and `a resume of a file sent before it was checked must be answered with the whole file` |
| the kernel's rule sending every final piece | `releaseDecision changed` |

## HK-60: every adversarial case is refused, by a named check

`tests/runner/adversarial.mjs` stands one byte source per attack on this
machine and asks the runner for a shard from each, pinned to it, with Hugging
Face drained so the signed record is the only authority. Run 2026-11-30:

| Attack | Refused by |
| --- | --- |
| one bit of a tensor flipped | HK-10 accept, the SHA-256 the record names |
| the first half of the file | HK-10 accept, the size the record names |
| the second shard's bytes under the first shard's name | HK-10 accept, the SHA-256 |
| two valid tensors' bytes swapped under each other's names | HK-10 accept for the file; HK-49 names tensors `a` and `b` |
| the same file from an older revision | HK-10 accept, the SHA-256 |
| a header length of 2 GiB in a 10-byte file | HK-10 accept on delivery; the tensor check refuses it unread |
| the published index root with one byte changed, under its real Sigstore bundle | the index signature check (`signature check failed: subject`) |

Each delivery attack answers `502 Quarantined` with the digest and size it
compared, and the client never holds the file.

The suite found a defect on its first run: `checkTensorsOfFile`, which runs on
a source's bytes before they are matched, allocated whatever header length the
file claimed, and the hostile header crashed the runner with
`ERR_STRING_TOO_LONG` after allocating 2 GiB. It now refuses a header shorter
than its length field, past the format's 100 MB, or not JSON, before
allocating.

Not covered: a replayed index. Only the current signed root is published, so
an older one could not be forged here, and `openIndex` checks a root's
signature but not its age, so an older, validly signed root would be
accepted. `docs/plan.md` records it as a gap.

Registered first and failing:

    panicked at crates/conformance/tests/runner.rs:337:
    HK-60 is registered and not built: assert what its scenario states

| Defect | Rejected with |
| --- | --- |
| the header bound removed | `checkTensorsOfFile must bound a header length by the file before allocating it`, and the suite: `a header claiming 2 GiB must not be allocated (memory grew 1780846592 bytes)` |

## HK-57: a refused publish keeps what it checked

The first publish of main's build after the disk fix was refused, correctly:
a Pages deploy during the run (from two merges) changed
`data/browse/search/likes/t2.bin`, so it was no longer the size the run's list
named. A first publish of 13,229 files takes most of an hour, so any deploy in
that time refuses it, and each run started again from nothing. A refused run
now keeps the address of every file it fetched and checked; the next run
fetches only the rest. A file the state names that cannot be placed (its block
gone) drops everything kept, and every call to the node is bounded to two
minutes, so a missing block cannot hang a run.

Run on the server under a throwaway key, removed afterwards: a run refused at
`data/z99.txt` (a SHA-256 the served file does not have) kept 299 of 300
files; the next run, with the list corrected, fetched 1 file and published.

| Defect | Rejected with |
| --- | --- |
| a refused run keeping nothing, `elif false; then` | `the publish script must keep what a refused run checked, so the next run fetches only the rest` |

## HK-61: an older, validly signed index is refused

`tests/runner/adversarial.mjs` showed that the runner checked the index root's
signature but not its age, so a source replaying an older, validly signed
root would be believed. Every Sigstore bundle carries the time the
transparency log took the signature, covered by the log's own signature.
`verifyBundle` now gives that time when the log's signature holds; the edge
refuses a root signed before the newest it accepted; and the runner keeps that
floor in `index-floor.json` beside its cache, so a restart cannot be handed an
older root.

Only the current root is published, so an older one cannot be fetched to
replay. `tests/runner/index-floor.mjs` reaches the refusal from the other
side, against the real published index on 2026-11-30: accepted with nothing
before it (signed at 2026-11-30T23:10:39Z) and kept as the floor; accepted
again after a restart; and, with a floor one second later, refused as `the
index root was signed at 1796080239, before the one already accepted
(1796080240)`.

Registered first and failing:

    panicked at crates/conformance/tests/runner.rs (runner_hk_61):
    HK-61 is registered and not built: assert what its scenario states

| Defect | Rejected with |
| --- | --- |
| the comparison removed, `if (false) {` | `openIndex must keep the index floor: if (!(facts.signedAt >= indexFloor)) {`, and the test: an older root accepted (`457 models`) |

## HK-62: one spec, test vectors, and three implementations that agree

`docs/uor-spec.md` states what a second implementation must compute: a blob's
address, a tensor's bytes in safetensors and GGUF, a piece table and its
`HPTREE01` encoding, and a file's label. `tests/uor/vectors/vectors.json`
(written once by `tests/uor/vectors/make.mjs`) holds ten blobs, at every
length where the BLAKE3 tree changes shape (0, 1, 1023, 1024, 1025, 2048,
and 1 MiB minus one, exactly, plus one, and three times plus five), with
the piece tables of the two past 1 MiB, and a 241-byte safetensors file
(F32, BF16 and an empty I64) and a 208-byte GGUF file (whose canonical form
reorders its two tensors), each with its label and tensor rows. Blob 0's
address is `af1349b9f5f9a1a6...`, BLAKE3's own value for the empty input.

Run 2026-11-30, every value reproduced by:

- this repository's JavaScript, `node tests/uor/vectors/check.mjs`: blob and
  tensor addresses with prism-code's pure-JavaScript BLAKE3, piece tables and
  their fold with `web/piece-hash.wasm`, and the runner's own reading of the
  safetensors file;
- `web/uor-verify.py`'s pure-Python BLAKE3 reference,
  `python3 -I tests/uor/vectors/check.py`: every address, every piece table
  from its own chunk and parent compressions, and each file's label from its
  own reading of canonical forms 2 and 3;
- `uor-label`, which is upstream uor-addr, given to the same script: each file
  minted again to the same label and the same tensor rows.

Registered first and failing:

    panicked at crates/conformance/tests/index.rs (index_hk_62):
    HK-62 is registered and not built: assert what its scenario states

| Defect | Rejected with |
| --- | --- |
| one chaining value of the 3 MiB blob's piece table changed | `piece table of 3145733 bytes`, by both the JavaScript and the Python check |

## HK-58: the guide a tool gets names the runner

`curl gethologram.ai` printed only `HF_ENDPOINT=https://gethologram.ai`, the
path on which a large file is a redirect and nothing is checked. The guide,
which the kernel's model holds and `app/tools/gen_kernel.py` writes to
`web/agent.txt`, now ends with the runner built from main. A LexLean string
holds no backslash, and a screen is JSON, so no quote either; the command is
two lines joined by a variable, each under 100 columns (HK-33). The kernel's
screen and its acceptance vectors change with it, and Lean proves the kernel
again in CI.

| Defect | Rejected with |
| --- | --- |
| the `docker run` line removed from `web/agent.txt` | `the guide a tool gets at gethologram.ai must give the runner: ...`, and HK-33: `web/agent.txt must be the model's guide exactly` |

## HK-63: the address index grows by a sweep, kept between deploys

`manifests/uor.txt` named 25 releases, and every deploy streamed every file of
every one again: GGUF and safetensors rows were never reused. The Phase 1
list (2026-12-01) adds the 55 most-downloaded repositories that are not gated,
hold GGUF or safetensors weights and come to under 50 GB, and the Ornith-1.5-9B
and Qwen3.8-27B drill sets (the release, its MLX 4-bit and NVFP4 builds, and
the GGUF repository's Q4_K_M file only): under about 730 GB, more than a
deploy can stream.

So the minter now keeps a GGUF or safetensors row unread while the signed
record names the revision, size and SHA-256 it was minted from, and checks a
streamed file against that SHA-256 before minting it; a deploy streams at most
20 GB and names the rest as waiting for the sweep; `uor-sweep.yml` shares the
list among runners by bytes, mints each share, merges every row through the
minter itself with a budget of nothing, and leaves the result under the cache
key the deploy restores. The index now holds every model the list names.

`tests/uor/reuse.mjs`, against two models from the published index: a budget
of 0 streamed nothing and left 6 weight files waiting; a full run minted 8
files (199,501,664 bytes); a second run kept all 8 unread, streamed nothing
and published the same shards; `--only` minted one model's share.

Registered first and failing:

    panicked at crates/conformance/tests/index.rs (index_hk_63):
    HK-63 is registered and not built: assert what its scenario states

| Defect | Rejected with |
| --- | --- |
| the budget ignored, `if (false) {` | `tools/uor-index.mjs must hold: if (streamed + file.size > budget) {`, and the reuse test's budget-of-0 case |
| the plan reading only `manifests/uor.txt`, `for (const line of []) {` | `tests/uor/sweep-plan.mjs`: `the plan's index must hold every listed repository`, and `tools/uor-sweep.mjs must plan the repositories manifests/onnx.txt lists`; restored, all three cases pass |

The first sweep, on 2026-12-01, minted its eight shares and then failed its
own check: `Xenova/all-MiniLM-L6-v2/onnx/model_q4.onnx is listed in
manifests/onnx.txt and is neither addressed nor refused by the reader`. The
plan had copied index records only for `manifests/uor.txt`, so the ten graphs
only `manifests/onnx.txt` names reached the merge with no record. The plan now
reads both lists, and `tests/uor/sweep-plan.mjs` holds it to that.

## HK-57 and HK-64: published over IPFS from a signed root, served with no GitHub

On 2026-12-01 the address sweep made the site 990 MB, past the 950 MB the build
allows a Pages site, so the server's script, which fetched every file from
Pages, could not have published it. The site now goes to the domain without a
web host: the build adds it to an IPFS node of its own, signs the root as
main's workflow, and asks the server's publish service, which checks the
signature against the policy generated from the model (`sitePredicateType`),
refuses a root signed no later than the one it serves, fetches the blocks over
IPFS and checks every file against `site-manifest.json` before it moves the
name. The edge loads the kernel and the index from the site's IPNS name through
the server's node, and the runner reads them from gethologram.ai by default.

`tests/publish/publish.mjs` runs the service against the image the server's
node runs, with only the Sigstore check stood in for: ten cases, all passing.

| Defect | Rejected with |
| --- | --- |
| the unlisted-file check removed, `if (false) refuse(` | `tests/publish/publish.mjs`: `actual: 'published', expected: 'refused'` for a root holding `extra.js`; and `the publish service must refuse a file the list does not name`; restored, all ten cases pass |
| the edge's IPFS index source dropped from `deploy/edge/docker-compose.yml` | `apex_hk_64`: `the deployed edge must load INDEX_URL: http://hub-ipfs:8080/ipns/k51qzi5u.../data/index/`; restored, it passes |

## HK-65 to HK-67: releases signed by their publisher, and namespace claims

Phase 2, item 1. A release is named by the BLAKE3 of its canonical root, its
publisher's PrismID passkey signs that name, and only the account that claimed
the namespace first may publish under it; a namespace Hugging Face lists cannot
be claimed. Whether a release or a claim is accepted is `app/src/Publish.lex.tex`,
which `web/release.mjs` copies, checking signatures with `frame/panels.mjs`.

`tests/publish/release.mjs` runs every check with a software passkey making real
WebAuthn assertions: 14 cases.

| Defect | Rejected with |
| --- | --- |
| the model's `publishDecision` publishing without the owner check, `(publishAccept)` | `just app`: `LLV7002 Lean rejected HologramHubKernel.Proofs.PublishOwner: omega could not prove the goal`; `lexlean check` alone passed it, so only the proof run is the gate; restored, the proof holds |
| the copied `publishDecision` ignoring the owner, `ANSWER.accept` | `tests/publish/release.mjs`: another account's signature answered `50`, expected `52`; and `publish_hk_66`: `web/release.mjs must carry out the kernel's publishDecision`; restored, all 14 cases pass |

## HK-68: the sign-in page's sign mode signs only a release or a claim

The PrismID sign-in page (identity/, which builds the page id.uor.foundation
serves byte for byte) takes a request of mode `sign` only when its message is,
in full, a release statement or a namespace claim, shows the visitor what is
asked and by which site, and answers with the assertion and its key records.
`identity/test.mjs` runs it in Chromium with a virtual passkey: a release and a
claim are signed and checked by the frame's checks, and a session, binding,
revocation or a release with anything after it is ignored. 24 cases.

| Defect | Rejected with |
| --- | --- |
| sign mode taking any message, `r.message.length > 0` | first run: passed, because the page's wording crashed on an unknown statement and the button never woke, so the gate was an accident; `asked` now words any statement, and the same defect fails `sign mode signs nothing that acts as the account: a session, a binding or a revocation is ignored`; restored, 24 of 24 pass |

## HK-69: a publisher signs a release and a claim from one command

`tools/release.mjs root` addresses a local model; `sign` and `claim` serve a
page on 127.0.0.1 that holds the PrismID sign-in page in its sign mode, and
check the answer with the hub's own checks (`releaseSigner`, the frame's
`acceptRecord` and `verifySigned`) before writing it. `tests/publish/release-cli.mjs`
runs it end to end in Chromium: the sign-in page from `identity/dev.mjs`, a
virtual passkey whose record its registry holds. 5 cases; the release written
is one `verifyRelease` accepts as published by the passkey's account.

| Defect | Rejected with |
| --- | --- |
| the command writing whatever comes back, `const written = answer;` | `tests/publish/release-cli.mjs`: an answer whose signature does not hold got `200`, expected `400`; restored, all 5 cases pass |

## HK-71: the ledger of namespace claims and signed releases

`deploy/publish/ledger.mjs`, served by the publish service at
`/_hologram/ledger`, records a claim or a signed release only when the hub's own
checks accept it (`verifyClaim`, `verifyRelease`, the kernel's decisions) with
the ledger's owners, whether Hugging Face lists the namespace and the registry's
revocations, refusing when a source cannot be asked; a release only once every
file under its IPFS directory is the size and BLAKE3 its signed root names.
`tests/publish/ledger.mjs` runs it against the server's kubo image with a
software passkey: 11 cases. The live lookups answer `openai-community` and
`Qwen` listed, a random name not, and no revocations for an unknown account.

| Defect | Rejected with |
| --- | --- |
| the per-file byte check removed, `if (false) refuse(` | `tests/publish/ledger.mjs`: `Missing expected rejection` for a directory whose `model.safetensors` differs; and `publish_hk_71`: `must check every file's bytes against the signed root`; restored, all 11 cases pass |

## HK-70: unified-space records are verified before the root names them

`tools/plato.mjs` reads each record listed in `manifests/plato.txt` (`uor/plato-record/1`). It fetches every file the record names from the record's holders and refuses the record unless each file is the BLAKE3 the record states, hashing with `tools/blake3.mjs`, the hasher every reader of this hub uses. For a record with a map, it carries the model's concepts into the shared space in integers (BigInt), exactly as the record's operator applies the map. It refuses the record unless every concept lands nearest its own counterpart. The verified records are written beside the index, and `tools/index.mjs` names them in `root.json` by SHA-256 and BLAKE3, so the root's Sigstore signature covers them. The first two records are UOR MNIST's models A and B from humuhumu33/platos-key: 15 and 14 files hold their addresses, and B's 10 concepts all land on A's.

`tests/plato/check.mjs` runs before them in `pages.yml`. It accepts both committed records and refuses four planted cases, each for its own reason:

- a changed map address;
- a random map that holds its own address but breaks the mapping;
- a holder that serves nothing;
- another spec.

| Defect | Rejected with |
| --- | --- |
| the address check skipped, `if (false && have !== want)` | `tests/plato/check.mjs`: `FAIL a changed map address: accepted (14 files), expected a refusal matching /^research\/phase0i\/map-rotation.bin is blake3:/`; restored, every case passes |
