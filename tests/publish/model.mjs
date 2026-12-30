// HK-100: the site carries the model it was generated from.
//   node tests/publish/model.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_FORMAT, ModelRefused, checkModel, modelBytes, modelFiles } from "../../tools/model-list.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "app");
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const refusedWith = (promise, text) => assert.rejects(promise, (e) => e instanceof ModelRefused && e.message.includes(text));

// The list names every source of the kernel and what decides how it is read.
const files = await modelFiles(app);
const bytes = modelBytes(files);
assert.equal(JSON.parse(bytes).format, MODEL_FORMAT);
for (const needed of ["lean-toolchain", "lexlean.lock", "lexlean.toml", "src/Kernel.lex.tex", "src/Site.lex.tex"]) {
  assert.ok(files.some((f) => f.path === needed), `the list must name ${needed}`);
}
for (const f of files) {
  const read = await readFile(join(app, f.path));
  assert.deepEqual([f.size, f.sha256], [read.length, sha256(read)], `${f.path} must be listed with its own size and SHA-256`);
}
assert.deepEqual(files.map((f) => f.path), [...files.map((f) => f.path)].sort(), "the list is in one order, so its SHA-256 is one value");
assert.equal(await checkModel(bytes, app), sha256(bytes), "the model's own list is accepted, and its address is the list's SHA-256");

// A copy of the model, to change: a source whose bytes differ, one missing, one too many.
const dir = await mkdtemp(join(tmpdir(), "model-"));
try {
  const copy = join(dir, "app");
  await cp(join(app, "src"), join(copy, "src"), { recursive: true });
  for (const name of ["lean-toolchain", "lexlean.lock", "lexlean.toml"]) await cp(join(app, name), join(copy, name));
  assert.equal(await checkModel(bytes, copy), sha256(bytes), "the same sources elsewhere are the same model");

  const site = join(copy, "src", "Site.lex.tex");
  const was = await readFile(site);
  await writeFile(site, Buffer.concat([was, Buffer.from("\n")]));
  await refusedWith(checkModel(bytes, copy), "src/Site.lex.tex is not the bytes model.json names");
  await writeFile(site, was);

  await writeFile(join(copy, "src", "Extra.lex.tex"), "x");
  await refusedWith(checkModel(bytes, copy), "model.json does not name src/Extra.lex.tex");
  await rm(join(copy, "src", "Extra.lex.tex"));

  const more = modelBytes([...files, { path: "src/Zz.lex.tex", size: 1, sha256: "0".repeat(64) }]);
  await refusedWith(checkModel(more, copy), "model.json names src/Zz.lex.tex, which the model does not hold");

  await refusedWith(checkModel(Buffer.from("{"), copy), "model.json is not JSON");
  await refusedWith(checkModel(Buffer.from("{\"format\":\"other\"}"), copy), `model.json is not a ${MODEL_FORMAT} list`);
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log("HK-100: passed");
