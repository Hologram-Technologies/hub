// The containers sweep packs a signed index's records most downloaded first within a budget, and names every repository
// it did not pack with the reason (HK-77); a later round carries forward what an earlier one packed (HK-84).
//
//   node tests/containers/sweep.mjs
//
// The index stands in for one openIndex has proved: proving a root by its signature is HK-54's, tested in
// tests/index/client.mjs. What is under test here is what the sweep does with the records the root names.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blake3Hex } from "../../tools/blake3.mjs";
import { plan, run } from "../../tools/containers-sweep.mjs";
import { decode } from "../../web/containers.mjs";
import { fromBlocks } from "../../web/kappa/kappa-blocks.mjs";
import { COMMIT, FILES, REPO, fakeHub, ok } from "./fixture.mjs";

const enc = new TextEncoder();
const record = (repo, files, downloads) => enc.encode(JSON.stringify({ format: "hologram.hub.record/1", repo, revision: COMMIT, files, observed: { downloads } }));
const ours = record(REPO, Object.entries(FILES).map(([path, b]) => ({ path, size: b.length })), 900);
// Downloads put the largest first: the budget, not the order, is what leaves it out, and the smaller ones after it still fit.
const records = {
  [REPO]: ours,
  "test-org/gone": record("test-org/gone", [{ path: "a.bin", size: 1 }], 50),
  "test-org/bigger": record("test-org/bigger", [{ path: "w.bin", size: 10_000_000 }], 500),
  "test-org/huge": record("test-org/huge", [{ path: "w.bin", size: 3 * 1024 ** 3 }], 9000),
  "test-org/tampered": record("test-org/tampered", [{ path: "a.bin", size: 2 }], 1),
};
const named = { ...records, "test-org/tampered": record("test-org/tampered", [{ path: "a.bin", size: 3 }], 1) };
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
assert.deepEqual(planned.pack.map((r) => r.repo), [REPO, "test-org/gone"], "most downloaded first, within the budget");
assert.ok(planned.bytes <= budget);
const why = Object.fromEntries(planned.skipped.map((s) => [s.repo, s.code]));
assert.deepEqual(why, { "test-org/tampered": "RecordMismatch", "test-org/bigger": "sweep.budget", "test-org/huge": "sweep.budget" });
assert.ok(planned.skipped.every((s) => s.reason.length > 0));
assert.deepEqual(planned.carried, [], "a first round carries nothing");
ok("plan takes records the root names, most downloaded first within the budget, and names each one left out with the reason");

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

  // round.json names exactly what this round packed and every block it wrote.
  const round = JSON.parse(await readFile(join(out, "round.json"), "utf8"));
  assert.equal(round.format, "hologram.hub.containers-round/1");
  assert.deepEqual(round.pins, done.packed);
  assert.deepEqual(round.blocks, (await readdir(join(out, "blocks"))).sort());
  assert.ok(round.blocks.includes(pins[0].revision));
  ok("round.json names the pins this round packed and every block it wrote");
  console.log("HK-77: passed");

  // HK-84: the next round, against the same root, with this round's pins and one whose commit has since moved.
  const moved = { repo: "test-org/gone", commit: "0".repeat(40), revision: "bafyr4iold", files: 1, bytes: 1 };
  const again = await plan({ index, budget, done: [...pins, moved] });
  assert.deepEqual(again.carried, pins, "packed at the commit the root names: carried forward");
  assert.deepEqual(again.pack.map((r) => r.repo), ["test-org/gone"], "a moved commit is packed again");
  const read = [];
  const counting = (url, init) => { read.push(String(url)); return fetch(url, init); };
  const out2 = await mkdtemp(join(tmpdir(), "containers-sweep-"));
  const next = await run({ planned: again, out: out2, hub: hub.url, fetchImpl: counting });
  assert.ok(!read.some((u) => u.includes(REPO)), "a carried revision's bytes are not read again");
  const pins2 = JSON.parse(await readFile(join(out2, "pins.json"), "utf8"));
  assert.deepEqual(pins2, pins, "carried pins stay named");
  const round2 = JSON.parse(await readFile(join(out2, "round.json"), "utf8"));
  assert.deepEqual(round2.pins, next.packed);
  assert.ok(!round2.blocks.includes(pins[0].revision), "a carried revision is not in the new round");
  ok("a later round carries a revision packed at the commit the root names without reading it, and packs a moved one again");

  const out3 = await mkdtemp(join(tmpdir(), "containers-sweep-"));
  const late = await run({ planned: again, out: out3, hub: hub.url, until: Date.now() - 1 });
  assert.deepEqual(late.packed, []);
  assert.equal(late.skipped.find((s) => s.repo === "test-org/gone")?.code, "sweep.time");
  assert.deepEqual(JSON.parse(await readFile(join(out3, "pins.json"), "utf8")), pins, "a round out of time still keeps what was carried");
  ok("a round whose time ran out leaves the rest for the next round as sweep.time and keeps what it carried");
} finally { await hub.close(); }
console.log("HK-84: passed");
