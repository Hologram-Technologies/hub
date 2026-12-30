// Lists the model the site is generated from, as model.json at the site's
// root (HK-100): every LexLean source of the kernel, the project file, its
// lock and the toolchain it names, each with its size and SHA-256.
//
//   node tools/model-list.mjs <app dir> <site dir>      writes <site dir>/model.json, prints its SHA-256
//   node tools/model-list.mjs --check <model.json> <app dir>
//
// The signed site root names the SHA-256 of this list, so what a release was
// generated from is a fact a device can check rather than a commit it has to
// trust: fetch the sources, hash them, compare. The list is made from the
// checkout the site was built from, and `--check` refuses a list that names a
// source whose bytes differ, misses one, or names one that is not there.
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const MODEL_FORMAT = "hologram.hub.model/1";
export const MODEL_NAME = "model.json";
// Beside the sources: what decides how they are read and proved.
const BESIDE = ["lean-toolchain", "lexlean.lock", "lexlean.toml"];

export class ModelRefused extends Error {}
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function* walk(at) {
  for (const entry of await readdir(at, { withFileTypes: true })) {
    const path = join(at, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
    else throw new ModelRefused(`${path} is neither a file nor a directory`);
  }
}

// Every file of the model under `app`, by path, sorted.
export async function modelFiles(app) {
  const paths = BESIDE.map((name) => join(app, name));
  for await (const path of walk(join(app, "src"))) paths.push(path);
  const files = [];
  for (const path of paths) {
    const bytes = await readFile(path);
    files.push({ path: relative(app, path).split(sep).join("/"), size: bytes.length, sha256: sha256(bytes) });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// The list as the bytes that are published and hashed.
export const modelBytes = (files) => Buffer.from(JSON.stringify({ format: MODEL_FORMAT, files }) + "\n");

// Refuses a list that is not this checkout's model, naming the first difference.
export async function checkModel(bytes, app) {
  let list;
  try { list = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ModelRefused(`${MODEL_NAME} is not JSON`); }
  if (list?.format !== MODEL_FORMAT || !Array.isArray(list.files)) throw new ModelRefused(`${MODEL_NAME} is not a ${MODEL_FORMAT} list`);
  const here = new Map((await modelFiles(app)).map((f) => [f.path, f]));
  for (const f of list.files) {
    const mine = here.get(f.path);
    if (!mine) throw new ModelRefused(`${MODEL_NAME} names ${f.path}, which the model does not hold`);
    if (mine.sha256 !== f.sha256 || mine.size !== f.size) throw new ModelRefused(`${f.path} is not the bytes ${MODEL_NAME} names`);
    here.delete(f.path);
  }
  if (here.size) throw new ModelRefused(`${MODEL_NAME} does not name ${[...here.keys()][0]}`);
  return sha256(bytes);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--check" && args.length === 3) {
      console.log(await checkModel(await readFile(args[1]), args[2]));
    } else if (args.length === 2 && args[0] !== "--check") {
      const bytes = modelBytes(await modelFiles(args[0]));
      await writeFile(join(args[1], MODEL_NAME), bytes);
      console.log(sha256(bytes));
    } else {
      console.error("usage: node tools/model-list.mjs <app dir> <site dir> | --check <model.json> <app dir>");
      process.exit(64);
    }
  } catch (error) {
    if (!(error instanceof ModelRefused)) throw error;
    console.error(`model-list: ${error.message}`);
    process.exit(1);
  }
}
