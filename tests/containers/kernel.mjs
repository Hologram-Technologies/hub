// web/containers.mjs carries out the kernel's containers words exactly as their rule tables say, on every request
// (HK-79 to HK-83). The tables (app/tools/specs/) are what kgen.py renders into the kernel and Lean proves; this test
// reads them again by hand, sharing no code with the kernel or with web/containers.mjs.
//
//   node tests/containers/kernel.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { blockDecision, blockFacts, blockOf, cidOfBlock, descriptorDecision, encode, fileDecision, Link, rangeDecision, sourceDecision } from "../../web/containers.mjs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveContainers } from "../../runner/containers.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { blocksProvider, memoryCache, openReader, rangeProvider } from "../../web/containers.mjs";
import { COMMIT, FILES, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const decisions = { hubBlock: blockDecision, hubFile: fileDecision, hubDescriptor: descriptorDecision, hubRange: rangeDecision, hubSource: sourceDecision };
const product = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);
for (const [word, decide] of Object.entries(decisions)) {
  const spec = JSON.parse(await readFile(new URL(`../../app/tools/specs/${word}.json`, import.meta.url), "utf8"));
  assert.equal(spec.schema, "holospace/kernel-spec/1"); assert.equal(spec.word, word);
  const judge = (v) => (spec.rules.find((r) => r.when.every((w) => v[w.field] === w.value))?.then ?? spec.otherwise);
  let n = 0;
  for (const combo of product(spec.fields.map((f) => f.values))) {
    const v = Object.fromEntries(spec.fields.map((f, i) => [f.name, combo[i]]));
    assert.equal(decide(v), judge(v), `${word} ${combo.join(" ")}`);
    for (const p of spec.properties) if (p.when.every((w) => v[w.field] === w.value)) assert.equal(decide(v) === p.then, p.kind === "always", `${word} ${p.id} on ${combo.join(" ")}`);
    n += 1;
  }
  for (const { request, response } of spec.examples) assert.equal(decide(Object.fromEntries(spec.fields.map((f, i) => [f.name, request.split(" ")[i]]))), response);
  ok(`${word} answers as its rule table on all ${n} requests and keeps its ${spec.properties.length} guarantees`);
}

// The facts hubBlock judges by, read off real blocks.
const next = cidOfBlock(blockOf(new Uint8Array([9])));
const data = new Uint8Array(1000).map((_, i) => i);
const good = blockOf(data, next), entry = { cid: cidOfBlock(good), next, size: data.length };
const f = (b, e = entry) => { const { payload, ...facts } = blockFacts(b, e); return facts; };
assert.deepEqual(f(good), { cid: "match", shape: "canonical", link: "match", size: "match" });
const flipped = Uint8Array.from(good); flipped[500] ^= 1;
assert.deepEqual(f(flipped), { cid: "differ", shape: "canonical", link: "match", size: "match" });
assert.equal(f(blockOf(data)).link, "differ");
assert.equal(f(good, { ...entry, size: 999 }).size, "differ");
assert.equal(f(encode({ data, next: new Link(next), more: 1 })).shape, "other");
assert.equal(f(new Uint8Array([0xff, 1, 2])).shape, "other");
for (const b of [good, flipped, blockOf(data)]) assert.equal(blockDecision({ ...f(b), sources: "none" }) === "deliver", b === good);
ok("blockFacts reads a block's CID, shape, next link and size against its list entry, and only a true block is delivered");
// What the words decide, seen from outside.
const hub = await fakeHub(); const all = new Map();
const done = await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => all.set(c, b) });
const h = await holder(all);
try {
  // hubSource: a holder is asked before a plain host, though the host is listed first.
  const reader = openReader({ providers: [rangeProvider("host", (x) => `${hub.url}/${REPO}/resolve/${COMMIT}/${x.path}`), blocksProvider("holder", h.url)], cache: memoryCache() });
  const before = hub.asked.length;
  const rev = await reader.revision(done.revision);
  for (const file of rev.files) for await (const _ of reader.bytes(file)) { /* read */ }
  assert.equal(hub.asked.length, before, "the host was not asked while a holder could send every block");
  assert.ok(reader.stats.get("holder").bytes > 0);
  ok("hubSource: block holders are asked before a plain host");

  // hubSource: a peer the DHT names is asked before a block holder, though the holder is listed first (HK-88).
  const peerHeld = await holder(all);
  try {
    const peered = openReader({ providers: [blocksProvider("holder", h.url), { ...blocksProvider("peer", peerHeld.url), kind: "dht" }], cache: memoryCache() });
    const pr = await peered.revision(done.revision);
    for (const file of pr.files) for await (const _ of peered.bytes(file)) { /* read */ }
    assert.equal(peered.stats.get("holder").bytes, 0, "no block came from the holder while a peer could send every one");
    assert.ok(peered.stats.get("peer").bytes > 0);
  } finally { await peerHeld.close(); }
  ok("hubSource: a peer the DHT names is asked before a block holder");

  // hubDescriptor: a descriptor is used only for the repository and commit it was pinned for.
  await assert.rejects(reader.revision(done.revision, { repo: "other/repo", commit: COMMIT }), (e) => e.code === "revision.pin");
  await assert.rejects(reader.revision(done.revision, { repo: REPO, commit: "f".repeat(40) }), (e) => e.code === "revision.pin");
  assert.equal((await reader.revision(done.revision, { repo: REPO, commit: COMMIT })).repo, REPO);
  ok("hubDescriptor: a descriptor pinned for another repository or commit is refused as revision.pin");

  // hubRange: the runner answers each kind of Range header as the table says.
  const dir = await mkdtemp(join(tmpdir(), "containers-kernel-"));
  const runner = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: [`blocks:${h.url}`], cacheDir: join(dir, "c") });
  const url = `http://127.0.0.1:${runner.port}/${REPO}/resolve/main/config.json`, size = FILES["config.json"].length;
  try {
    for (const [range, status] of [[undefined, 200], ["items=1-2", 200], ["bytes=-", 200], ["bytes=1-3", 206], [`bytes=${size}-`, 416], ["bytes=5-3", 416], ["bytes=-0", 416], ["bytes=-4", 206]]) {
      const r = await fetch(url, { headers: range ? { range } : {} });
      assert.equal(r.status, status, `Range ${range}`);
      const body = Buffer.from(await r.arrayBuffer());
      if (status === 200) assert.deepEqual(body, FILES["config.json"]);
    }
  } finally { runner.server.close(); }
  ok("hubRange: no range or a header that is not one is answered whole, a range inside 206, past or reversed 416");
} finally { await h.close(); await hub.close(); }
console.log("HK-79 to HK-83: passed");
