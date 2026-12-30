// web/count.mjs shows the number of models exactly as the kernel's hubCount rule table says (HK-105): the rows of
// the published browse index, and only when every figure of that index agrees. The table (app/tools/specs/) is what
// kgen.py renders into the kernel and Lean proves; this test reads it again by hand, sharing no code.
//
//   node tests/browse/count.mjs [<built browse index dir>]
//
// Given a built index, it also holds that index to the rule before it is published: its figures agree, and each
// sort order's file is exactly that many entries long, so the number shown is the number that can be reached.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { countDecision, countFacts, modelCount, shortCount } from "../../web/count.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const spec = JSON.parse(await readFile(new URL("../../app/tools/specs/hubCount.json", import.meta.url), "utf8"));
assert.equal(spec.schema, "holospace/kernel-spec/1"); assert.equal(spec.word, "hubCount");
const judge = (v) => (spec.rules.find((r) => r.when.every((w) => v[w.field] === w.value))?.then ?? spec.otherwise);
const product = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);
let n = 0;
for (const combo of product(spec.fields.map((f) => f.values))) {
  const v = Object.fromEntries(spec.fields.map((f, i) => [f.name, combo[i]]));
  assert.equal(countDecision(v), judge(v), combo.join(" "));
  for (const p of spec.properties) if (p.when.every((w) => v[w.field] === w.value)) assert.equal(countDecision(v) === p.then, p.kind === "always", `${p.id} on ${combo.join(" ")}`);
  n += 1;
}
for (const { request, response } of spec.examples) assert.equal(countDecision(Object.fromEntries(spec.fields.map((f, i) => [f.name, request.split(" ")[i]]))), response);
ok(`hubCount answers as its rule table on all ${n} requests and keeps its ${spec.properties.length} guarantees`);

// The facts, read off an index root: the number is shown only when every figure is that number.
const root = (rows, orders, listed) => ({ rows: { count: rows }, orders: Object.fromEntries(orders.map((r, i) => [`o${i}`, { rows: r }])), roll: { counts: { listed } } });
const good = root(3248961, [3248961, 3248961, 3248961], 3248961);
assert.deepEqual(countFacts(good), { index: "read", orders: "agree", listed: "agree" });
assert.equal(modelCount(good), 3248961);
assert.equal(modelCount(root(3248961, [3248961, 3248960], 3248961)), null, "one sort order short by one row");
assert.equal(modelCount(root(3248961, [], 3248961)), null, "no sort order at all");
assert.equal(modelCount(root(3248961, [3248961], 3248962)), null, "the roll listed another number");
assert.equal(modelCount({ rows: { count: 3248961 }, orders: { a: { rows: 3248961 } } }), null, "no roll count");
assert.equal(modelCount(root("3248961", ["3248961"], "3248961")), null, "a count that is not a whole number");
assert.equal(modelCount(root(-1, [-1], -1)), null);
assert.equal(modelCount(null), null);
assert.equal(modelCount({}), null);
assert.equal(modelCount(root(0, [0], 0)), 0, "an empty catalogue is counted as empty");
ok("the number is the index's rows, and none is shown when a sort order or the roll says otherwise");

// The short figure never says more than the count.
// Read back in whole numbers, so the check itself rounds nothing.
const value = (s) => { const m = s.match(/^(\d+)(?:\.(\d))?([kM]?)$/); assert.ok(m, s); return (Number(m[1]) * 10 + Number(m[2] ?? 0)) * (m[3] === "M" ? 1e5 : m[3] === "k" ? 1e2 : 0.1); };
for (const [count, text] of [[0, "0"], [999, "999"], [1000, "1k"], [1999, "1.9k"], [24500, "24.5k"], [99999, "99.9k"], [100000, "100k"], [999999, "999k"],
  [1000000, "1M"], [3248961, "3.2M"], [3250000, "3.2M"], [3299999, "3.2M"], [3300000, "3.3M"], [99999999, "99.9M"], [123456789, "123M"]]) {
  assert.equal(shortCount(count), text);
}
for (let i = 0; i < 20000; i += 1) {
  const c = Math.floor(Math.random() ** 3 * 5e8);
  const shown = value(shortCount(c));
  assert.ok(shown <= c, `${shortCount(c)} says more than ${c}`);
  assert.ok(c < 1000 ? shown === c : (c - shown) / c < 0.1, `${shortCount(c)} is too far below ${c}`);
}
ok("a short count never says more than the count, and is within a tenth of it");

// The page takes the number from here and nowhere else.
const browse = await readFile(new URL("../../web/browse.mjs", import.meta.url), "utf8");
const page = await readFile(new URL("../../web/hub.mjs", import.meta.url), "utf8");
assert.ok(browse.includes("models: modelCount(root),"));
assert.ok(page.includes("const count = shortCount;"));
assert.ok(page.includes("const models = source ? source.models : list.length;"));
assert.ok(page.includes("const whole = source && !byHub && total === source.total ? source.models : total;"));
ok("the home button and the Models pill take the same number");

const [built] = process.argv.slice(2);
if (built) {
  const index = JSON.parse(await readFile(join(built, "root.json"), "utf8"));
  const shown = modelCount(index);
  assert.notEqual(shown, null, `the built index must be countable: ${JSON.stringify(countFacts(index))}`);
  for (const [name, order] of Object.entries(index.orders)) {
    assert.equal((await stat(join(built, order.path))).size, shown * order.stride, `order ${name} must hold exactly ${shown} entries`);
  }
  ok(`the built index shows ${shown} models (${shortCount(shown)}), and every sort order holds exactly that many`);
}

console.log("HK-105: passed");
