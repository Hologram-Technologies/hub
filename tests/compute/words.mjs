// web/compute.mjs carries out the kernel's compute words exactly as their rule tables say, on every request
// (HK-102 hubLocal, HK-103 hubOrder), and the Compute page's rows are put in order by nothing else. The tables
// (app/tools/specs/) are what kgen.py renders into the kernel and Lean proves; this test reads them again by hand,
// sharing no code with the kernel or with web/compute.mjs.
//
//   node tests/compute/words.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dollars, fact, goesOf, localDecision, localStatus, orderDecision, orderFacts, probe, sorted } from "../../web/compute.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const decisions = { hubLocal: localDecision, hubOrder: orderDecision };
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

// The facts the page gives the words: a private prompt bound for shared machines is withheld, and the stated number
// the reader wants first leads.
assert.equal(goesOf("shared", "private"), "withheld");
for (const stays of ["device", "own"]) assert.equal(goesOf(stays, "private"), stays);
for (const stays of ["device", "own", "shared"]) assert.equal(goesOf(stays, "open"), stays);
assert.deepEqual(orderFacts(1, 2, "low"), { stated: "both", lead: "first" });
assert.deepEqual(orderFacts(1, 2, "high"), { stated: "both", lead: "second" });
assert.deepEqual(orderFacts(3, 2, "high"), { stated: "both", lead: "first" });
assert.deepEqual(orderFacts(3, 2, "low"), { stated: "both", lead: "second" });
assert.deepEqual(orderFacts(2, 2, "low"), { stated: "both", lead: "level" });
assert.deepEqual(orderFacts(0, null, "low"), { stated: "first", lead: "level" });
assert.deepEqual(orderFacts(null, 0, "high"), { stated: "second", lead: "level" });
assert.deepEqual(orderFacts(null, null, "low"), { stated: "neither", lead: "level" });
ok("a private prompt for shared machines is withheld, and the number the reader wants first leads");

// The published rows: money is a whole number or nothing, and nothing is never a number.
const { format, rows } = JSON.parse(await readFile(new URL("../../web/providers/rows.json", import.meta.url), "utf8"));
assert.equal(format, "hologram.hub.providers/1");
assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
const money = (p) => p === null || (Number.isInteger(p.input) && Number.isInteger(p.output) && p.input >= 0 && p.output >= 0);
for (const r of rows) {
  assert.match(r.id, /^[a-z0-9-]+$/);
  assert.match(r.site, /^https:\/\//, `${r.id} names its own site`);
  for (const [model, p] of Object.entries(r.same_model)) assert.ok(money(p), `${r.id} ${model}`);
  assert.ok(r.cheapest === null || money(r.cheapest), `${r.id} cheapest`);
  for (const e of r.examples) assert.ok(money(e), `${r.id} ${e.model}`);
  for (const key of ["context", "models"]) assert.ok(r[key] === null || Number.isInteger(r[key]), `${r.id} ${key}`);
}
ok(`all ${rows.length} rows state money and sizes as whole numbers, or state nothing`);

// The order: by one fact, a row that states nothing after every row that states it, ties by name.
const ranks = { evidence: ["unchecked", "attested", "checkable", "countersigned", "recomputed"], kind: ["network", "device"] };
const names = (list) => list.map((r) => r.id);
const KEY = "price:qwen-3.8-27b";
const byPrice = sorted(rows, KEY, "low", ranks);
const priced = byPrice.filter((r) => fact(r, KEY) !== null), bare = byPrice.filter((r) => fact(r, KEY) === null);
assert.ok(priced.length >= 2 && bare.length >= 2, "the rows hold both priced and unpriced providers");
assert.deepEqual(names(byPrice), names([...priced, ...bare]), "no provider without a price is ahead of one with a price");
for (let i = 1; i < priced.length; i += 1) assert.ok(fact(priced[i - 1], KEY) <= fact(priced[i], KEY), "the cheaper is ahead of the dearer");
assert.deepEqual(names(bare), names([...bare].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))), "providers that state nothing are level, so by name");
ok("by price, the cheaper is first and a provider that states no price is after every one that does");

const byContext = sorted(rows, "context", "high", ranks).filter((r) => r.context !== null);
for (let i = 1; i < byContext.length; i += 1) assert.ok(byContext[i - 1].context >= byContext[i].context);
for (let i = 1; i < byContext.length; i += 1) if (byContext[i - 1].context === byContext[i].context) assert.ok(byContext[i - 1].name.toLowerCase() < byContext[i].name.toLowerCase(), "equal sizes are in name order");
ok("by context, the larger is first and equal sizes are in name order");

assert.equal(sorted(rows, "evidence", "high", ranks)[0].evidence, "recomputed");
assert.deepEqual(names(sorted(rows, "", "low", ranks)), names([...rows].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))), "with no fact chosen the rows are in name order");
assert.deepEqual(names(sorted(rows, "unknown", "low", ranks)), names(sorted(rows, "", "low", ranks)), "a fact the page does not know orders nothing");
ok("with no fact, or one the page does not know, the rows are in name order");

// A zero price is a price, and a missing one is not zero.
const two = [{ id: "a", name: "A", same_model: { m: null } }, { id: "z", name: "Z", same_model: { m: { input: 0, output: 0 } } }];
assert.deepEqual(names(sorted(two, "price:m", "low")), ["z", "a"]);
assert.equal(fact(two[0], "price:m"), null);
assert.equal(fact(two[1], "price:m"), 0);
assert.equal(dollars(null), null);
assert.equal(dollars(undefined), null);
assert.equal(dollars(0), "$0.00");
assert.equal(dollars(190000), "$0.19");
assert.equal(dollars(34000), "$0.034");
assert.equal(dollars(1250000), "$1.25");
assert.equal(dollars(12000000), "$12.00");
ok("a missing price is never written or ordered as zero");

// A tool on this machine: any failure to answer is silence, and silence is never used.
const exo = { address: "http://localhost:52415", speaks: "chat", stays: "own", probe: "/v1/models" };
const mesh = { address: "http://localhost:9337", speaks: "chat", stays: "shared", probe: "/v1/models" };
const answers = (body, good = true) => async () => ({ ok: good, json: async () => body });
const refused = async () => { throw new TypeError("blocked"); };
assert.deepEqual(await probe(exo, refused), { answers: "silent", models: [] });
assert.deepEqual(await probe(exo, answers({}, false)), { answers: "silent", models: [] });
assert.deepEqual(await probe({ address: null, probe: null }, answers({ data: [{ id: "m" }] })), { answers: "silent", models: [] });
assert.deepEqual(await probe(exo, answers({ data: [{ id: "m" }] })), { answers: "yes", models: ["m"] });
assert.equal(localStatus(exo, await probe(exo, refused)), "absent");
assert.equal(localStatus(exo, await probe(exo, answers({ data: [{ id: "m" }] }))), "use");
assert.equal(localStatus(exo, await probe(exo, answers({ data: [] }))), "skip");
assert.equal(localStatus(mesh, await probe(mesh, answers({ data: [{ id: "m" }] }))), "skip", "a shared mesh is not shown as usable for what a person types");
ok("a tool that does not answer, or is refused, is not running; a shared one is never shown as usable");

console.log("HK-102, HK-103: passed");
