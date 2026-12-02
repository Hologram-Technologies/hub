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
