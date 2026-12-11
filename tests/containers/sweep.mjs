// The containers sweep packs a signed index's records smallest first within a budget, and names every repository it
// did not pack with the reason (HK-77).
//
//   node tests/containers/sweep.mjs
//
// The index stands in for one openIndex has proved: proving a root by its signature is HK-54's, tested in
// tests/index/client.mjs. What is under test here is what the sweep does with the records the root names.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blake3Hex } from "../../tools/blake3.mjs";
import { plan, run } from "../../tools/containers-sweep.mjs";
import { decode } from "../../web/containers.mjs";
import { fromBlocks } from "../../web/kappa/kappa-blocks.mjs";
import { COMMIT, FILES, REPO, fakeHub, ok } from "./fixture.mjs";

const enc = new TextEncoder();
const record = (repo, files) => enc.encode(JSON.stringify({ format: "hologram.hub.record/1", repo, revision: COMMIT, files }));
const ours = record(REPO, Object.entries(FILES).map(([path, b]) => ({ path, size: b.length })));
const records = {
  [REPO]: ours,
  "test-org/gone": record("test-org/gone", [{ path: "a.bin", size: 1 }]),
  "test-org/bigger": record("test-org/bigger", [{ path: "w.bin", size: 10_000_000 }]),
  "test-org/huge": record("test-org/huge", [{ path: "w.bin", size: 3 * 1024 ** 3 }]),
  "test-org/tampered": record("test-org/tampered", [{ path: "a.bin", size: 2 }]),
};
const named = { ...records, "test-org/tampered": record("test-org/tampered", [{ path: "a.bin", size: 3 }]) };
const base = "https://index.test/data/index/";
const index = {
  base, hash: async (b) => blake3Hex(b),
  root: { records: Object.entries(named).map(([repo, b]) => ({ repo, revision: COMMIT, blake3: blake3Hex(b) })) },
  fetch: async (url) => {
    const m = String(url).match(/models\/(.+)\.json$/);
    return m && records[m[1]] ? new Response(records[m[1]]) : new Response(null, { status: 404 });
  },
};
const budget = FILES["model.safetensors"].length * 2;
const planned = await plan({ index, budget });
assert.deepEqual(planned.pack.map((r) => r.repo), ["test-org/gone", REPO], "smallest first, within the budget");
assert.ok(planned.bytes <= budget);
const why = Object.fromEntries(planned.skipped.map((s) => [s.repo, s.code]));
assert.deepEqual(why, { "test-org/tampered": "RecordMismatch", "test-org/bigger": "sweep.budget", "test-org/huge": "sweep.budget" });
assert.ok(planned.skipped.every((s) => s.reason.length > 0));
ok("plan takes records the root names, smallest first within the budget, and names each one left out with the reason");

const hub = await fakeHub();
const out = await mkdtemp(join(tmpdir(), "containers-sweep-"));
try {
  const done = await run({ planned, out, hub: hub.url });
  const pins = JSON.parse(await readFile(join(out, "pins.json"), "utf8"));
  const skipped = JSON.parse(await readFile(join(out, "skipped.json"), "utf8"));
  assert.deepEqual(pins, done.pins);
  assert.deepEqual(pins.map((p) => p.repo), [REPO]);
  assert.equal(pins[0].commit, COMMIT);
  const rev = decode(await fromBlocks(pins[0].revision, async (cid) => new Uint8Array(await readFile(join(out, "blocks", cid)))));
  assert.equal(rev.repo, REPO); assert.equal(rev.files.length, Object.keys(FILES).length);
  ok("run writes each packed revision's descriptor and blocks, and pins.json names it by its chain CID");
  assert.equal(skipped.length, planned.skipped.length + 1);
  assert.deepEqual(skipped.find((s) => s.repo === "test-org/gone")?.code, "pack.revision");
  ok("a planned repository that could not be packed is named in skipped.json with its code; nothing is left out silently");
} finally { await hub.close(); }
console.log("HK-77: passed");
