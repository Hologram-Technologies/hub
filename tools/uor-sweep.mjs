// The sweep that addresses what the Pages build leaves waiting (HK-63).
//
//   node tools/uor-sweep.mjs plan <published index url> <runners> <dir>
//   node tools/uor-sweep.mjs merge <into dir> <minted dir>...
//
// `plan` reads manifests/uor.txt and manifests/onnx.txt against the published
// signed index, writes
// the index records each listed repository needs to <dir>/index, and shares
// the repositories among <runners> by the bytes each must stream, largest
// first, into <dir>/share-<n>.txt. It prints the runner numbers as JSON, for
// a workflow matrix. Each runner then mints its share with tools/uor-index.mjs
// and --only.
//
// `merge` gathers every row and piece table from the minted directories into
// one directory tools/uor-index.mjs reads as the previous build's, so a run of
// it with --budget 0 keeps them all, checked as it keeps any row, and writes
// the index the Pages build restores. Nothing is believed because a runner
// wrote it: a kept row is used only while the signed record names the
// revision, size and SHA-256 it was minted from, and its piece tables fold.
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [verb, ...args] = process.argv.slice(2);
const lines = async (name = "uor.txt") => (await readFile(`manifests/${name}`, "utf8"))
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

if (verb === "plan") {
  const [published, runnersArg, dir] = args;
  const runners = Number(runnersArg);
  if (!published || !Number.isInteger(runners) || runners < 1 || !dir) {
    console.error("usage: node tools/uor-sweep.mjs plan <published index url> <runners> <dir>");
    process.exit(64);
  }
  const listed = await lines();
  const want = new Map();
  for (const line of listed) {
    const [repo, path] = line.split(/\s+/);
    if (!path) want.set(repo, null);
    else if (!want.has(repo)) want.set(repo, new Set([path]));
    else want.get(repo)?.add(path);
  }
  // A graph manifests/onnx.txt lists is minted by the share that holds its
  // repository; a repository left out of the plan has no record in the index
  // the merge reads, and its graphs would be refused as not held.
  const graphs = new Map();
  for (const line of await lines("onnx.txt")) {
    const [repo, path] = line.split(/\s+/);
    if (!graphs.has(repo)) graphs.set(repo, new Set());
    graphs.get(repo).add(path);
    if (!want.has(repo)) want.set(repo, new Set());
  }
  const root = await (await fetch(new URL("root.json", published))).json();
  const held = new Map(root.records.map((r) => [r.repo.toLowerCase(), r]));
  const records = [];
  const work = [];
  await mkdir(join(dir, "index", "models"), { recursive: true });
  for (const [repo, paths] of want) {
    const entry = held.get(repo.toLowerCase());
    if (!entry) {
      console.log(`${repo}: not in the published index yet, left for a later sweep`);
      continue;
    }
    const bytes = Buffer.from(await (await fetch(new URL(`models/${entry.repo}.json`, published))).arrayBuffer());
    const record = JSON.parse(bytes);
    await mkdir(join(dir, "index", "models", entry.repo.split("/")[0]), { recursive: true });
    await writeFile(join(dir, "index", "models", `${entry.repo}.json`), bytes);
    records.push(entry);
    const size = record.files
      .filter((f) => (/\.(gguf|safetensors)$/i.test(f.path) && (!paths || paths.has(f.path))) || graphs.get(repo)?.has(f.path))
      .reduce((n, f) => n + f.size, 0);
    work.push({ repo, size });
  }
  await writeFile(join(dir, "index", "root.json"), JSON.stringify({ ...root, records }));
  const shares = Array.from({ length: runners }, () => ({ size: 0, repos: [] }));
  for (const w of work.sort((a, b) => b.size - a.size)) {
    const lightest = shares.reduce((a, b) => (b.size < a.size ? b : a));
    lightest.size += w.size;
    lightest.repos.push(w.repo);
  }
  const used = shares.map((s, n) => ({ ...s, n })).filter((s) => s.repos.length);
  for (const s of used) {
    await writeFile(join(dir, `share-${s.n}.txt`), s.repos.join("\n") + "\n");
    console.error(`share ${s.n}: ${s.repos.length} repositories, ${(s.size / 1e9).toFixed(1)} GB`);
  }
  console.log(JSON.stringify(used.map((s) => s.n)));
} else if (verb === "merge") {
  const [into, ...minted] = args;
  if (!into || !minted.length) {
    console.error("usage: node tools/uor-sweep.mjs merge <into dir> <minted dir>...");
    process.exit(64);
  }
  const rows = new Map();
  await mkdir(join(into, "pieces"), { recursive: true });
  for (const dir of minted) {
    let root;
    try {
      root = JSON.parse(await readFile(join(dir, "root.json"), "utf8"));
    } catch {
      console.error(`${dir}: no index here, skipped`);
      continue;
    }
    for (const shard of root.shards ?? []) {
      for (const row of JSON.parse(await readFile(join(dir, shard.path), "utf8"))) rows.set(`${row.repo} ${row.path}`, row);
    }
    for (const name of await readdir(join(dir, "pieces")).catch(() => [])) {
      await copyFile(join(dir, "pieces", name), join(into, "pieces", name));
    }
  }
  await mkdir(join(into, "shards"), { recursive: true });
  await writeFile(join(into, "shards", "kept.json"), JSON.stringify([...rows.values()]));
  await writeFile(join(into, "root.json"), JSON.stringify({ shards: [{ path: "shards/kept.json" }] }));
  console.log(`uor-sweep: ${rows.size} rows from ${minted.length} directories, ready for tools/uor-index.mjs to keep`);
} else {
  console.error("usage: node tools/uor-sweep.mjs plan|merge ...");
  process.exit(64);
}
