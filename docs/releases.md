# Releases signed by their publisher

Phase 2, item 1 of `docs/plan.md` (HK-65, HK-66, HK-67). Until this, every
fact about a release was Hugging Face's, witnessed by this repository's
workflow. A release now has a name of its own, and its publisher signs that
name with a PrismID passkey (`prism/identity/1`, `identity/PROTOCOL.md`). A
client checks the signature itself, so neither the hub nor the identity
registry is trusted to say who published what.

## The root and its name

A release root, format `hologram.hub.release/1`, is one JSON object, written
with no whitespace, keys in this order:

```json
{"format":"hologram.hub.release/1","repo":"acme/tiny","revision":"1","files":[{"path":"README.md","size":6,"blake3":"<64 hex>"}]}
```

- `repo` is `<namespace>/<name>`, each 1 to 96 of `[A-Za-z0-9_.-]`, starting
  with a letter or digit.
- `revision` is one line of 1 to 128 characters, chosen by the publisher.
- `files` lists every file of the release once: its path inside the release
  (no empty, `.` or `..` segment), its size in bytes and the BLAKE3 of its
  bytes, 64 lowercase hex. Config, tokenizer and card are files like any
  other. Files are ordered by the UTF-8 bytes of their paths.

The release's **name** is the BLAKE3 of those bytes, 64 lowercase hex. A
change to any file's bytes, path or size, to the revision, the repository or
the file list changes the name; the order files are given in does not. A root
that is not well formed has no name and is refused (`ReleaseError`, with the
field it names).

## The publisher's signature

The publisher's passkey signs, as a WebAuthn assertion under every check of
`prism/identity/1`:

```
prism/identity/release/1
<repo>
<name>
```

A signed release carries the root, the assertion and the key records that
lead from the signing key to its account, as a session does. A device the
account bound signs for the account.

## Who may publish under a namespace

An account owns a namespace by signing a claim:

```
prism/identity/claim/1
<namespace>
<account>
```

The hub's signed index records claims; the first one recorded wins, and the
owner may claim again. A namespace Hugging Face lists cannot be claimed, so no
one takes a name such as `openai-community` they do not hold. Proving control
of such a name is a later step. Namespaces compare without regard to case.

## The decision

Whether a release or a claim is accepted is the kernel's rule,
`app/src/Publish.lex.tex`, which `web/release.mjs` copies line for line:

| Answer | Code | When |
| --- | --- | --- |
| published | 50 | the signature holds, its key is live, and its account owns the namespace |
| forged | 51 | the signature does not hold: another release, another site, a broken chain |
| not the owner | 52 | the signature holds, but its account does not own the namespace |
| revoked | 53 | the signature holds, but its key is revoked |
| claimed | 54 | the claim holds, the namespace is free and not listed |
| taken | 55 | another account holds the namespace |
| reserved | 56 | Hugging Face lists the namespace |

Lean proves that a release is published only when all three conditions hold
(`publishOwnerHolds`) and a claim is accepted only when it holds, is free and
is not listed (`claimFirstHolds`), for every input.

## The ledger

The hub records claims and signed releases in its ledger
(`deploy/publish/ledger.mjs`, HK-71), served at `https://gethologram.ai/_hologram/ledger`:

| Route | Takes |
| --- | --- |
| `POST /_hologram/ledger/claim` | a signed claim, as `tools/release.mjs claim` writes it |
| `POST /_hologram/ledger/release` | a signed release, as `tools/release.mjs sign` writes it, and `cid`: the CIDv1 of an IPFS directory holding the release's files at their paths |
| `GET /_hologram/ledger` | the whole ledger: every claim and release, each with its signature and records |

A claim is recorded only when the kernel accepts it with the owners the ledger
holds, whether Hugging Face lists the namespace (a user, an organization, or a
model under it) and the keys the PrismID registry has revoked; if either source
cannot be asked, the claim is refused. A release is recorded only when the
kernel accepts it with the ledger's owners and the registry's revocations, it
is within the size the hub holds for a publisher (2 GB), and every file under
the IPFS directory is the size and BLAKE3 its signed root names, with nothing
else there. The hub then pins those bytes, so the release stays loadable when
the publisher is offline.

What the ledger cannot prove is its own order: who claimed a namespace first
is the order this server recorded. Every entry can be checked again by anyone;
that nothing was left out cannot be.

## Not yet

- Signing: a sign mode on the identity page and a command that addresses a
  local model and signs its root (item 2).
- The index recording claims and signed releases, and the page and runner
  showing who signed.
- A revoked key's earlier releases are refused with it. Keeping them needs a
  time the release was first recorded, which the signed index will give.
