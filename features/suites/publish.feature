Feature: publish

  @HK-65 @build
  Scenario: A release is named by the BLAKE3 of its canonical root, which lists the repository, the revision and every file's path, size and BLAKE3, so a change to any of them changes the name and the order they are given in does not
    Given a release root listing its repository, revision and files with their paths, sizes and BLAKE3
    When its name is taken by web/release.mjs, with the files given in another order, and with each part changed
    Then the name is the BLAKE3 of the root written in one fixed form, files ordered by the UTF-8 bytes of their paths
    And the order the files are given in does not change it, and a change to any file's bytes, path or size, the revision, the repository or the list does
    And a root that is not well formed is refused, naming the field

  @HK-66 @build
  Scenario: A release counts as published by an account only when that account's PrismID passkey signs the release's name for its repository under every check of prism/identity/1, the signing key is not revoked, and the account owns the repository's namespace; the kernel decides, and Lean proves acceptance needs all three
    Given a release root, an account that owns its namespace, and a software passkey making WebAuthn assertions
    When web/release.mjs checks the release with the frame's prism/identity/1 checks
    Then a release the owner signed with a live key is published by that account, also from a device the account bound
    And a signature over another release, from another site or by a revoked key is refused, and so is one by an account that does not own the namespace
    And the answer is the kernel's publishDecision, which Lean proves accepts only when all three conditions hold

  @HK-67 @build
  Scenario: An account owns a namespace only by a claim its PrismID passkey signs, and the first claim recorded wins; a namespace Hugging Face lists cannot be claimed, so no one takes a name they do not hold
    Given namespaces that are free, already claimed, or listed on Hugging Face, and claims signed by passkeys
    When web/release.mjs checks each claim
    Then a free, unlisted namespace is claimed by the account that signed the claim, and its owner may claim it again
    And another account's claim on a held namespace, a claim on a listed one, and one signed by another account or a revoked key are refused
    And the answer is the kernel's claimDecision, which Lean proves accepts only a holding claim on a free, unlisted namespace

  @HK-68 @build
  Scenario: The PrismID sign-in page signs, in its sign mode, only a release or a namespace claim an app asks for, shows the visitor what it signs and for which site, and answers with the assertion and the key records that lead to the account; a session, a binding or a revocation asked for in that mode is ignored
    Given the sign-in page, an app holding it in an iframe, and a virtual passkey
    When the app sends a sign request with a release, a claim, or another statement
    Then for a release or a claim the page names what is asked and by which site, and the passkey signs exactly that statement
    And the answer carries the assertion and the key records, and the frame's checks accept it for that statement and refuse it for any other
    And a session, binding or revocation statement, or a release with anything after it, is ignored: no button wakes and nothing is signed

  @HK-69 @build
  Scenario: A publisher addresses a local model and signs its release, and claims its namespace, with a Prism passkey from one command, which checks the answer with the hub's own checks before it writes anything, so what it writes any client accepts as signed by that account
    Given a local model directory, the sign-in page with a registry holding the publisher's passkey record, and a virtual passkey
    When the publisher runs tools/release.mjs root, then sign, then claim, and opens the signing page it serves on 127.0.0.1
    Then root lists every file of the model by path, size and BLAKE3, leaving out the repository's bookkeeping
    And the page holds the sign-in page, which shows what is asked, and the passkey signs it
    And an answer for another statement, or one whose signature does not hold, is refused and nothing is written
    And what is written is a release the hub's checks accept as published by that account, and a claim they accept for it

  @HK-71 @build
  Scenario: The hub's ledger records a namespace claim or a signed release only when the hub's own checks accept it, with the ledger's owners, the namespaces Hugging Face lists and the keys the registry has revoked, refusing when a source cannot be asked, and records a release only after every file under the IPFS directory it names is the size and BLAKE3 its signed root names, then keeps those bytes; the ledger is served whole, each entry with its signature
    Given a ledger over a real IPFS node, a software passkey, and stand-ins for Hugging Face's list and the registry's revocations
    When claims and signed releases are submitted, each with its IPFS directory
    Then a claim is recorded once when free and unlisted, and refused when held by another account, listed on Hugging Face, unsigned by the account it names, or when Hugging Face cannot be asked
    And a release is refused in an unclaimed namespace, by a non-owner, by a revoked key, past the size the hub holds, or when its directory's bytes differ or hold more, and nothing of it is kept
    And the owner's release whose every file is on IPFS as signed is recorded once and its bytes are pinned
    And the ledger is served whole, each entry with its signature, in the order recorded

  @HK-100 @build
  Scenario: The site carries the model it was generated from: model.json lists every LexLean source of the kernel with its size and SHA-256, the signed site root names the SHA-256 of that list, and a list naming a source whose bytes differ, or missing one, is refused
    Given this checkout's model: every LexLean source of the kernel, its project file, lock and toolchain
    When tests/publish/model.mjs lists it, then changes a source, adds one, and names one that is not there
    Then the model's own list is accepted and its address is the SHA-256 of the list
    And each changed list is refused, naming the source
    And pages.yml writes the list into the site, checks it against the checkout and names its SHA-256 in the root it signs

  @HK-101 @build
  Scenario: The server keeps the signed statement and the Sigstore bundle of the site it publishes and serves both as the bytes it was given, with the model the statement names, so a device can check what holohub.io serves without trusting the server; a statement naming a model that is not a SHA-256 is refused
    Given a server with a published site, and a site that carries a model list
    When tests/publish/publish.mjs publishes a statement naming that list, one naming another, and one naming a word
    Then the first is published, and the server holds its statement and bundle as the bytes it was given
    And the second is refused once the file list is read, and the third before anything is fetched
    And GET /_hologram/publish/statement and /bundle serve what is held, to a page on any origin
