// What a catalogue says becomes κ objects, and how far the index takes it is the kernel's answer (HK-114, HK-115).
//
//   node tests/sources/claim.mjs [<app.holo URL or path>]
//
// With a holo, every request the hubClaim word can be asked is put to the kernel itself (operation 10) and its
// answer held to the word's rule table (app/tools/specs/hubClaim.json), read here by hand: the LexLean the page and
// the indexer run is the rule, and nothing in tools/ restates it. Without one, only the objects and the catalogues'
// pages are tested.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CATALOGUES } from "../../tools/sources/catalogues.mjs";
import { FACTS, OUTCOMES, claim, listing, object, read, source, status } from "../../tools/sources/claim.mjs";
import { readAll } from "../../tools/sources/read.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const spec = JSON.parse(await readFile(new URL("../../app/tools/specs/hubClaim.json", import.meta.url), "utf8"));
assert.deepEqual(spec.fields.map((f) => [f.name, f.values]), Object.entries(FACTS), "the facts are the word's fields, in its order");
assert.deepEqual(spec.outcomes, OUTCOMES, "the outcomes are the word's, in its order");
ok("the claim facts and outcomes are the hubClaim word's own");

// The objects.
const ms = source(CATALOGUES.modelscope.source);
assert.match(ms.kappa, /^blake3:[0-9a-f]{64}$/);
assert.deepEqual(read(ms.kappa, ms.block), { kind: "hologram.index.source/1", name: "ModelScope", of: "catalogue", address: "https://www.modelscope.cn/openapi/v1/models", hash: "sha256" });
const tampered = Uint8Array.from(ms.block); tampered[tampered.length - 1] ^= 1;
assert.throws(() => read(ms.kappa, tampered), { code: "index.kappa" });
ok("a source is a κ object, and a block that is not its κ is refused");
const claims = ["b/two", "a/one", "c/three"].map((model) => claim(ms.kappa, { model }));
const one = listing(ms.kappa, claims, { read: "2026-12-12" }), other = listing(ms.kappa, [...claims].reverse(), { read: "2026-12-12" });
assert.equal(one.kappa, other.kappa, "the same claims give the same listing, whatever order they came in");
const top = read(one.kappa, one.blocks.get(one.kappa));
assert.equal(top.claims, 3);
assert.deepEqual(read(top.pages[0], one.blocks.get(top.pages[0])).claims.map((c) => c.model), ["a/one", "b/two", "c/three"]);
assert.notEqual(listing(ms.kappa, claims.slice(1), { read: "2026-12-12" }).kappa, one.kappa, "a different set of claims is a different listing");
const many = listing(ms.kappa, Array.from({ length: 20000 }, (_, i) => claim(ms.kappa, { model: `owner/model-${String(i).padStart(5, "0")}`, at: `https://www.modelscope.cn/models/owner/model-${i}` })), { read: "2026-12-12" });
assert.ok(read(many.kappa, many.blocks.get(many.kappa)).pages.length > 1, "a listing too large for one block is cut into pages");
for (const [kappa, block] of many.blocks) read(kappa, block);
ok("a listing is its claims in one order, cut into pages that each fit one block, every block named by its κ");
assert.throws(() => claim(ms.kappa, { model: "no-owner" }), { code: "index.claim" });
assert.throws(() => claim(ms.kappa, { model: "a/b", path: "w.bin" }), { code: "index.claim" }, "a file claim states its hash");
assert.throws(() => source({ name: "x", kind: "catalogue", address: "http://plain" }), { code: "index.source" });
ok("a claim names a model as owner/name and a file claim its hash; a source is read over HTTPS");

// The catalogues: one page of each one's own answer, as each answered on 2026-12-12, becomes claims.
const msPage = CATALOGUES.modelscope.read({ success: true, data: { total_count: 306580, models: [
  { id: "nanbeige/Nanbeige4.3-3B", private: false, gated: false }, { id: "x/gated", gated: true }, { id: "x/private", private: true }, { id: "bad" }] } });
assert.deepEqual(msPage, { total: 306580, claims: [{ model: "nanbeige/Nanbeige4.3-3B", at: "https://www.modelscope.cn/models/nanbeige/Nanbeige4.3-3B" }] });
const csgPage = CATALOGUES.opencsg.read({ msg: "OK", total: 196852, data: [{ path: "Qwen/Qwen3-14B-MLX-4bit", private: false }, { path: "y/private", private: true }] });
assert.deepEqual(csgPage, { total: 196852, claims: [{ model: "Qwen/Qwen3-14B-MLX-4bit", at: "https://opencsg.com/models/Qwen/Qwen3-14B-MLX-4bit" }] });
assert.equal(CATALOGUES.modelscope.read({ success: false, message: "Input parameter is invalid" }), null);
assert.equal(CATALOGUES.opencsg.read({ msg: "error" }), null);
ok("a catalogue's page becomes claims for its public models; gated, private and unnamed ones are left out, and an error page is no page");
let asked = 0;
const flaky = async () => { asked += 1; return { ok: false, json: async () => ({}) }; };
await assert.rejects(readAll(CATALOGUES.opencsg, { fetchImpl: flaky, pause: 1 }), { code: "index.page" });
assert.equal(asked, 5, "a page is asked again before the listing is given up");
const pages = { 1: [{ path: "a/one" }, { path: "a/two" }], 2: [{ path: "b/three" }] };
const paged = async (url) => { const n = Number(new URL(url).searchParams.get("page")); return { ok: true, json: async () => ({ msg: "OK", total: 3, data: pages[n] ?? [] }) }; };
const all = await readAll({ ...CATALOGUES.opencsg, perPage: 2 }, { fetchImpl: paged, pause: 0 });
assert.deepEqual(all.claims.map((c) => c.model), ["a/one", "a/two", "b/three"]);
ok("a listing is read to its last page, and one page that cannot be read stops it rather than publishing part of the catalogue");

// A capped catalogue read as overlapping slices: the union is the catalogue, and a union short of a whole one's total
// is refused.
const ends = { name: ["ai/a", "ai/b"], "-name": ["ai/c", "ai/b"] };
const sliced = async (url) => { const o = new URL(url).searchParams.get("ordering"); return { ok: true, json: async () => ({ count: 3, results: ends[o].map((m) => ({ name: m.slice(3) })) }) }; };
const both = await readAll(CATALOGUES.docker, { fetchImpl: sliced, pause: 0 });
assert.deepEqual([...new Set(both.claims.map((c) => c.model))].sort(), ["ai/a", "ai/b", "ai/c"]);
const once = listing(ms.kappa, [...new Map(both.claims.map((c) => [c.model, claim(ms.kappa, c)])).values()], { read: "2026-12-12" });
const direct = listing(ms.kappa, ["ai/a", "ai/b", "ai/c"].map((model) => claim(ms.kappa, { model, at: `https://hub.docker.com/r/${model}` })), { read: "2026-12-12" });
assert.equal(once.kappa, direct.kappa, "overlapping slices give the listing one read would");
const short = async (url) => { const o = new URL(url).searchParams.get("ordering"); return { ok: true, json: async () => ({ count: 4, results: ends[o].map((m) => ({ name: m.slice(3) })) }) }; };
await assert.rejects(readAll(CATALOGUES.docker, { fetchImpl: short, pause: 0 }), { code: "index.short" });
const tokens = { "": { models: [{ ref: "a/one" }], nextPageToken: "t2", totalResults: 2 }, t2: { models: [{ ref: "b/two" }], nextPageToken: "", totalResults: 2 } };
const cursor = async (url) => ({ ok: true, json: async () => tokens[new URL(url).searchParams.get("pageToken") ?? ""] });
const followed = await readAll({ ...CATALOGUES.kaggle, slices: ["hotness"] }, { fetchImpl: cursor, pause: 0 });
assert.deepEqual(followed.claims.map((c) => c.model), ["a/one", "b/two"]);
ok("a capped catalogue is read as overlapping slices whose union is one listing, a cursor is followed to its end, and a union short of a whole catalogue is refused");

// ModelScope answers 403 past 3,000 models of one query: no page past its cap is quotaAsked for, and each order is read to it.
const quotaAsked = [];
const quota = async (url) => {
  const u = new URL(url), n = Number(u.searchParams.get("page_number"));
  quotaAsked.push(`${u.searchParams.get("sort")}:${n}`);
  if (n > 60) return { ok: false, status: 403 };
  return { ok: true, json: async () => ({ success: true, data: { total_count: 306708, models: [{ id: `${u.searchParams.get("sort")}/m${n}` }] } }) };
};
const capped = await readAll(CATALOGUES.modelscope, { fetchImpl: quota, pause: 0 });
assert.equal(quotaAsked.length, 120);
assert.ok(quotaAsked.every((a) => Number(a.split(":")[1]) <= 60), "no page past the quota is asked for");
assert.equal(capped.claims.length, 120);
assert.equal(capped.total, 306708);
ok("ModelScope is read in two orders to the 3,000 models its open API answers, and no page past it is asked for");

// The kernel decides.
const holo = process.argv[2];
if (holo) {
  const { load } = await import("../../try/vendor/prism-code/src/browser.mjs");
  const kernel = await load(holo);
  const judge = (v) => spec.rules.find((r) => r.when.every((w) => v[w.field] === w.value))?.then ?? spec.otherwise;
  const product = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((x) => [...a, x])), [[]]);
  let n = 0;
  for (const combo of product(spec.fields.map((f) => f.values))) {
    const v = Object.fromEntries(spec.fields.map((f, i) => [f.name, combo[i]]));
    assert.equal(await status(kernel, v), judge(v), `the kernel on ${combo.join(" ")}`);
    for (const p of spec.properties) if (p.when.every((w) => v[w.field] === w.value)) assert.equal(judge(v) === p.then, p.kind === "always", `${p.id} on ${combo.join(" ")}`);
    n += 1;
  }
  assert.deepEqual([...(await kernel.dispatch(new Uint8Array([10, 2, 0, 0, 0])))], [0, 4, 0], "a value the word does not name is no claim");
  await assert.rejects(status(kernel, { signed: "maybe", source: "admitted", bytes: "match", witness: "two" }), { code: "index.facts" });
  ok(`the kernel answers all ${n} claim requests as the hubClaim rule table does, and refuses a value it does not name`);
}
console.log(holo ? "HK-114, HK-115: passed" : "HK-115: passed (HK-114 needs a holo)");
