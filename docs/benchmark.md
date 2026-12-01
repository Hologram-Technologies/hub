# The runner against Hugging Face, measured

Phase 1, item 6 of `docs/plan.md`. Every figure is an open measurement (R2):
one machine, one network, one date, and not a claim the hub registers.

**Where:** 2026-12-01, Linux 6.6 under WSL2 on Windows, 12 cores, 13 GiB,
on a domestic connection of about 1.5 MiB/s from Hugging Face. **What:**
`openai-community/gpt2/model.safetensors`, 548,105,171 bytes, Hugging Face's
`lfs.oid` `248dfc3911869ec4...`. The runner was built from `main` with
`runner/Dockerfile` and asked with `curl`, so only the transfer was timed.

| Path | Time to first byte | Total | Throughput | SHA-256 |
| --- | --- | --- | --- | --- |
| huggingface.co, direct | 0.57 s | 377 s | 1.39 MiB/s | Hugging Face's |
| runner, cold (fetched, streamed, checked) | 1.46 s | 421 s | 1.24 MiB/s | Hugging Face's |
| runner, warm, before this change | 17.38 s | 20.7 s | 25 MiB/s | Hugging Face's |
| runner, cold, after | 1.41 s | 316 s | 1.66 MiB/s | Hugging Face's |
| runner, warm, after | 2.07 s | 5.8 s | 90 MiB/s | Hugging Face's |
| runner, warm again, after | 1.62 s | 5.5 s | 95 MiB/s | Hugging Face's |

The cold runs differ by the network: the same origin gave 1.24 to 1.66 MiB/s
on different runs, so the runner's cost over a cold fetch is within that
noise. A first byte in about 1.4 s, where Hugging Face's own answer came in
0.6 s, is the runner's kernel decision and its fetch starting.

**The warm read was the defect.** A cached file is checked again on every read
(HK-36), and the check of each tensor used prism-code's pure-JavaScript BLAKE3,
at about 30 MB/s: 17 seconds before the first byte of a 548 MB file, longer
than a Hugging Face client waits without one. `runner/uor.mjs` now hashes
tensors with `web/piece-hash.wasm`, which the runner already used for whole
files, and the first byte comes in about 2 seconds.

**What checking costs**, on this machine's CPU, over the same file:

| Check | Cost |
| --- | --- |
| SHA-256 (Node's `crypto`) | 0.47 s per GiB |
| BLAKE3 by 1 MiB pieces, `web/piece-hash.wasm`, one core | 0.60 s per GiB |

So a cached 10 GB shard is checked in about 11 seconds on one core, before
its first byte. The streaming rule (HK-59) covers a fetch; a cached copy is
still checked whole before it is sent.

**Memory:** the runner's container peaked at 678 MiB in `docker stats`, which
includes the page cache of the file it was writing and reading; the runner
reads a file in 1 MiB pieces and holds none whole.

**Resume:** a ranged request for this file, which the runner had streamed
before checking it, was answered `200` with the whole file, as HK-59 decides.

## Not run

- **10 GB and 500 GB sharded models.** At about 1.5 MiB/s from this machine, a
  10 GB file is about two hours and 500 GB about four days. A CI runner, with
  far more bandwidth, is where these belong.
- **100 and 1,000 concurrent clients.** One fetch per file is shared by every
  client that asks for it (`inflight`), but that has not been measured under
  load.
- **Half the sources gone.** `tests/runner/serve.mjs` drains and quarantines
  sources one at a time; nothing has timed a release with half its sources
  unreachable.
