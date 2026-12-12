// The model page's routes are joined from the providers' own lists exactly (HK-113): by the Hugging Face id a provider
// states, else by its own id only when that is exactly a catalogue id; a list that could not be read gives nothing.
//
//   node tests/stream/routes.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CONTRACT, FORMAT, joinRoutes, routesFile } from "../../tools/stream-routes.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const catalogue = new Map(["Qwen/Qwen3-32B", "meta-llama/Llama-3.1-8B-Instruct", "deepseek-ai/DeepSeek-R1", "mistralai/Mistral-7B-v0.3"].map((id) => [id.toLowerCase(), id]));
const known = (k) => catalogue.get(k) ?? null;
const rows = [
  { provider: "B", read: "2026-12-12", models: [{ id: "qwen/qwen3-32b", hf: "Qwen/Qwen3-32B" }, { id: "qwen/qwen3-32b", hf: "Qwen/Qwen3-32B" }, { id: "deepseek/r1", hf: "deepseek-ai/DeepSeek-R1" }] },
  { provider: "A", read: "2026-12-11", models: [{ id: "meta-llama/llama-3.1-8b-instruct", hf: null }, { id: "Qwen/Qwen3-32B", hf: null }, { id: "acme/unknown", hf: null }] },
  { provider: "C", read: "2026-12-12", models: [{ id: "mistralai/Mistral-7B-v0.3", hf: "someone/else" }, { id: "llama-3.1-8b", hf: null }] },
  { provider: "D", read: "2026-12-12", models: null, status: 401 },
];
const got = joinRoutes(rows, known);
assert.deepEqual(Object.keys(got), ["deepseek-ai/deepseek-r1", "meta-llama/llama-3.1-8b-instruct", "qwen/qwen3-32b"]);
assert.deepEqual(got["qwen/qwen3-32b"], { id: "Qwen/Qwen3-32B", routes: [{ provider: "A", id: "Qwen/Qwen3-32B" }, { provider: "B", id: "qwen/qwen3-32b" }] });
ok("a model is joined by the Hugging Face id its provider states, and by the provider's own id when that is exactly a catalogue id");
assert.deepEqual(got["deepseek-ai/deepseek-r1"].routes, [{ provider: "B", id: "deepseek/r1" }]);
assert.equal(got["meta-llama/llama-3.1-8b-instruct"].id, "meta-llama/Llama-3.1-8B-Instruct");
ok("each model is spelled as the catalogue spells it, and a route keeps the id its provider answers to");
assert.equal(got["mistralai/mistral-7b-v0.3"], undefined, "a stated id the catalogue does not hold is not replaced by the provider's own id");
assert.equal(Object.values(got).some((e) => e.routes.some((r) => r.id === "acme/unknown" || r.id === "llama-3.1-8b")), false);
ok("nothing is guessed: an id the catalogue does not hold, a near name and a stated id pointing elsewhere give no route");
assert.equal(Object.values(got).some((e) => e.routes.some((r) => r.provider === "D")), false);
assert.deepEqual(joinRoutes([{ provider: "E", models: null }, { models: [{ id: "Qwen/Qwen3-32B" }] }, null], known), {});
ok("a list that could not be read, or a row without a provider, gives no route and no error");
const file = routesFile(rows, known);
assert.equal(file.format, FORMAT); assert.equal(file.contract, CONTRACT); assert.equal(file.read, "2026-12-12");
ok("the file names its format, the stream contract and the latest day a list was read");

// The rows the hub publishes from: the reader's shape, keyless lists only, and every stated id a Hugging Face id.
const published = JSON.parse(await readFile(new URL("../../web/providers/stream-rows.json", import.meta.url), "utf8"));
assert.ok(Array.isArray(published) && published.length > 0);
for (const r of published) {
  assert.equal(typeof r.provider, "string"); assert.match(r.address, /^https:\/\//, `${r.provider} is read over HTTPS`);
  assert.ok(r.models === null || r.models.every((m) => typeof m.id === "string" && (m.hf === null || /^[^/\s]+\/[^/\s]+$/.test(m.hf))), r.provider);
}
assert.ok(published.some((r) => r.models?.some((m) => m.hf)), "some provider states Hugging Face ids");
ok(`the published rows hold ${published.length} providers, ${published.filter((r) => r.models).length} of them read`);
console.log("HK-113: passed");
