// The containers sweep (HK-77): revision descriptors for the records of a signed index, smallest first.
//
//   node tools/containers-sweep.mjs plan <holo url> <index url> <byte budget> <plan.json>
//   node tools/containers-sweep.mjs run <plan.json> <out dir> [--lists-only] [--hub https://holohub.io]
//
// `plan` opens the index with web/hub-client.mjs under the trust policy the kernel pins (HK-54): the root only when its
// signature proves it, a record only when it is the BLAKE3 the root names. It orders repositories by the bytes they hold, smallest first, takes them while the
// budget lasts, and names each one it leaves out with the reason. `run` packs each planned revision with
// tools/containers-pack.mjs and writes <out>/pins.json ([{ repo, commit, revision, files, bytes }], what
// runner/containers.mjs serves) and <out>/skipped.json ([{ repo, code, reason }]): nothing is left out silently.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MOST_FILE, packRevision, folderStore } from "./containers-pack.mjs";
import { openIndex, readRecord } from "../web/hub-client.mjs";

/** `index` is what openIndex answers: a root its signature proved. */
export async function plan({ index, budget, mostFile = MOST_FILE }) {
  const rows = [], skipped = [];
  for (const entry of index.root.records ?? []) {
    let rec;
    try { rec = await readRecord(index, entry.repo); } catch (e) { skipped.push({ repo: entry.repo, code: e.code ?? "sweep.record", reason: e.message }); continue; }
    const files = rec.files ?? [], total = files.reduce((n, f) => n + (f.size ?? 0), 0), big = files.find((f) => (f.size ?? 0) > mostFile);
    if (big) { skipped.push({ repo: entry.repo, code: "pack.size", reason: `${big.path} is ${big.size} bytes, over the ${mostFile} a file is packed in` }); continue; }
    rows.push({ repo: entry.repo, revision: entry.revision ?? rec.revision ?? "main", bytes: total, files: files.length });
  }
  rows.sort((a, b) => a.bytes - b.bytes || (a.repo < b.repo ? -1 : 1));
  const pack = []; let spent = 0;
  for (const row of rows) {
    if (spent + row.bytes > budget) { skipped.push({ repo: row.repo, code: "sweep.budget", reason: `${row.bytes} bytes would pass the budget of ${budget}` }); continue; }
    pack.push(row); spent += row.bytes;
  }
  return { index: index.base, budget, bytes: spent, pack, skipped };
}

export async function run({ planned, out, hub = "https://holohub.io", listsOnly = false, fetchImpl = fetch, log = () => {} }) {
  await mkdir(join(out, "blocks"), { recursive: true });
  const put = folderStore(join(out, "blocks")), pins = [], skipped = [...planned.skipped];
  for (const row of planned.pack) {
    try {
      const done = await packRevision({ repo: row.repo, revision: row.revision, hub, put, listsOnly, fetchImpl });
      pins.push({ repo: row.repo, commit: done.commit, revision: done.revision, files: done.files, bytes: done.bytes });
      log(`packed ${row.repo}@${done.commit}: ${done.revision}`);
    } catch (e) {
      skipped.push({ repo: row.repo, code: e.code ?? "sweep.fetch", reason: e.message });
      log(`not packed ${row.repo}: ${e.message}`);
    }
  }
  await writeFile(join(out, "pins.json"), `${JSON.stringify(pins, null, 1)}\n`);
  await writeFile(join(out, "skipped.json"), `${JSON.stringify(skipped, null, 1)}\n`);
  return { pins, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [verb, ...args] = process.argv.slice(2);
  const flag = (f) => { const i = args.indexOf(f); return i < 0 ? null : args.splice(i, 2)[1]; };
  if (verb === "plan" && args.length === 4) {
    const { start, loaded } = await import("../edge/edge.mjs");
    await start({ holo: args[0], huggingFace: false });
    const planned = await plan({ index: await openIndex(args[1], loaded().trust), budget: Number(args[2]) });
    await writeFile(args[3], `${JSON.stringify(planned, null, 1)}\n`);
    console.log(JSON.stringify({ planned: planned.pack.length, bytes: planned.bytes, skipped: planned.skipped.length }));
  } else if (verb === "run") {
    const listsOnly = args.includes("--lists-only"); if (listsOnly) args.splice(args.indexOf("--lists-only"), 1);
    const hub = flag("--hub") ?? "https://holohub.io";
    const done = await run({ planned: JSON.parse(await readFile(args[0], "utf8")), out: args[1], hub, listsOnly, log: (m) => console.error(m) });
    console.log(JSON.stringify({ packed: done.pins.length, skipped: done.skipped.length }));
  } else {
    console.error("usage: node tools/containers-sweep.mjs plan <holo url> <index url> <byte budget> <plan.json> | run <plan.json> <out dir> [--lists-only] [--hub url]");
    process.exit(64);
  }
}
