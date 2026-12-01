Feature: runner

  @HK-36 @build
  Scenario: The runner checks a file it serves from its cache against the file's address and every tensor's address on every read, as it checks a fresh fetch, and a cached file that fails is deleted and fetched again rather than served
    Given a file the runner has already fetched, checked and cached
    When one byte of the cached copy changes on disk and a client asks for the file again
    Then the runner checks the cached copy as it checks a fresh fetch, deletes it, and fetches the file again
    And the client receives the file the record addresses, never the changed copy

  @HK-37 @build
  Scenario: When every source sends bytes that do not match the address, the runner refuses with Quarantined, naming the address it expected and the one it got, so a client can tell bad bytes from an outage
    Given a request whose only usable source sends bytes that are not the file
    When the runner has compared them with the address and no source is left
    Then it refuses with 502 Quarantined rather than 503 NoSource
    And the refusal names the address it expected and the one the bytes had
    And a file with no address to compare against is still refused as NoSource

  @HK-50 @build
  Scenario: Every file the local runner serves or caches is decided by the kernel's identity rule: its bytes are held to its BLAKE3 address once it has one, and a file without one is minted once, from bytes matching the name Hugging Face gives it
    Given the local runner in runner/local.mjs and the kernel the hub publishes
    When tests/runner/check.mjs and tests/runner/serve.mjs run in the runner workflow
    Then every file served was decided by operation 9: on its BLAKE3 address once minted, and minted once from bytes Hugging Face's name vouched for

  @HK-58 @build
  Scenario: The local runner starts with one command that builds it from main, keeps its verified cache across restarts and comes back after a reboot, and the image holds every file the runner loads, so checking every byte is the default for anyone who points HF_ENDPOINT at it
    Given runner/Dockerfile, every file runner/serve.mjs loads, the README and the runner workflow
    When the README's one command builds the runner from main and starts it, and the workflow builds the same image from its checkout
    Then the image holds every file the runner imports or reads beside its source, on the edge's pinned base, as the node user, with its cache in a volume
    And the command builds from main with runner/Dockerfile, publishes on loopback only, keeps the cache in a named volume and restarts unless stopped
    And a Hugging Face client sees through the container what huggingface.co would have shown it, before and after a restart, and the restart finds the verified bytes still held

  @HK-60 @build
  Scenario: Each adversarial case the plan names is refused before a client holds the bytes, by a check the refusal names: a corrupted, truncated or reordered file, a tensor under another tensor's name, an older revision's bytes, a hostile header, and a forged index signature; and no header length a source sends is trusted with more memory than the file it came in
    Given byte sources on this machine that each attack one way, the published index root and its Sigstore bundle
    When tests/runner/adversarial.mjs asks the runner for a shard from each source, and starts it on a forged index
    Then a corrupted, truncated or reordered file, swapped tensors and an older revision's bytes are each refused as Quarantined, naming the digest and size compared
    And swapped tensors are named per tensor by the manifest check, and a hostile header length is refused without being allocated
    And the index with one byte changed under its real bundle is refused by the signature check

  @HK-61 @build
  Scenario: An index root is accepted only when the transparency log took its signature no earlier than that of the newest index root this runner already accepted, kept across restarts, so a source cannot replay an older, validly signed index
    Given the published index root and its Sigstore bundle, and a runner's cache directory
    When the runner starts on the published index, starts again, and starts once more after a root signed later was accepted
    Then the published root is accepted and the time the transparency log took its signature is kept beside the cache
    And the same root is accepted again after a restart
    And the published root, its signature valid, is refused as older than the one already accepted
