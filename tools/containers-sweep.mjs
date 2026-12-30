// The containers sweep (HK-77, HK-84): revision descriptors for the records of a signed index, most downloaded first.
//
//   node tools/containers-sweep.mjs plan <holo url> <index url> <byte budget> <plan.json> [--done pins.json]
//   node tools/containers-sweep.mjs run <plan.json> <out dir> [--lists-only] [--hub https://holohub.io] [--minutes n]
//
// `plan` opens the index with web/hub-client.mjs under the trust policy the kernel pins (HK-54): the root only when its
// signature proves it, a record only when it is the BLAKE3 the root names. It orders repositories by the downloads the record observed, most first, takes them while
// the budget lasts, and names each one it leaves out with the reason. A repository a previous round already packed at the
// commit the index names is carried forward from that round's pins (--done) without its bytes being read again. `run` packs each planned revision with
// tools/containers-pack.mjs and writes <out>/pins.json ([{ repo, commit, revision, files, bytes }], what
// runner/containers.mjs serves; carried pins first), <out>/round.json (the pins this round packed and every block it wrote,
// what deploy/publish/containers.mjs pins) and <out>/skipped.json ([{ repo, code, reason }]): nothing is left out silently.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packRevision, folderStore } from "./containers-pack.mjs";
import { openIndex, readRecord } from "../web/hub-client.mjs";

/** `index` is what openIndex answers: a root its signature proved. */
export const ROUND = "hologram.hub.containers-round/1";

/** `index` is what openIndex answers: a root its signature proved. `done` is the pins a previous round wrote. */
export async function plan({ index, budget, done = [] }) {
  const rows = [], skipped = [], carried = [];
  const before = new Map(done.map((p) => [p.repo, p]));
  for (const entry of index.root.records ?? []) {
    const was = before.get(entry.repo);
    // Carried on the commit the root names, before the record is read: a packed revision costs nothing to keep.
    if (was && entry.revision && was.commit === entry.revision) { carried.push(was); continue; }
    let rec;
    try { rec = await readRecord(index, entry.repo); } catch (e) { skipped.push({ repo: entry.repo, code: e.code ?? "sweep.record", reason: e.message }); continue; }
    const files = rec.files ?? [], total = files.reduce((n, f) => n + (f.size ?? 0), 0);
    const commit = entry.revision ?? rec.revision ?? "main";
    if (was && was.commit === commit) { carried.push(was); continue; }
    rows.push({ repo: entry.repo, revision: commit, bytes: total, files: files.length, downloads: Number(rec.observed?.downloads ?? 0) });
  }
  rows.sort((a, b) => b.downloads - a.downloads || (a.repo < b.repo ? -1 : 1));
  const pack = []; let spent = 0;
  for (const row of rows) {
    if (spent + row.bytes > budget) { skipped.push({ repo: row.repo, code: "sweep.budget", reason: `${row.bytes} bytes would pass the budget of ${budget}` }); continue; }
    pack.push(row); spent += row.bytes;
  }
  return { index: index.base, budget, bytes: spent, pack, carried, skipped };
}

// `until` (ms since the epoch) ends the round: a repository not yet started is left for the next round as sweep.time,
// so a round that runs out of time still publishes what it packed.
export async function run({ planned, out, hub = "https://holohub.io", listsOnly = false, fetchImpl = fetch, log = () => {}, until = Infinity }) {
  await mkdir(join(out, "blocks"), { recursive: true });
  const store = folderStore(join(out, "blocks")), written = new Set();
  const put = async (cid, b) => { written.add(cid); await store(cid, b); };
  const packed = [], skipped = [...planned.skipped];
  for (const row of planned.pack) {
    if (Date.now() >= until) { skipped.push({ repo: row.repo, code: "sweep.time", reason: "the round's time ran out before it was started" }); continue; }
    try {
      const done = await packRevision({ repo: row.repo, revision: row.revision, hub, put, listsOnly, fetchImpl });
      packed.push({ repo: row.repo, commit: done.commit, revision: done.revision, files: done.files, bytes: done.bytes });
      log(`packed ${row.repo}@${done.commit}: ${done.revision}`);
    } catch (e) {
      skipped.push({ repo: row.repo, code: e.code ?? "sweep.fetch", reason: e.message });
      log(`not packed ${row.repo}: ${e.message}`);
    }
  }
  const pins = [...(planned.carried ?? []), ...packed];
  await writeFile(join(out, "pins.json"), `${JSON.stringify(pins, null, 1)}\n`);
  await writeFile(join(out, "round.json"), `${JSON.stringify({ format: ROUND, pins: packed, blocks: [...written].sort() }, null, 1)}\n`);
  await writeFile(join(out, "skipped.json"), `${JSON.stringify(skipped, null, 1)}\n`);
  return { pins, packed, blocks: [...written].sort(), skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [verb, ...args] = process.argv.slice(2);
  const flag = (f) => { const i = args.indexOf(f); return i < 0 ? null : args.splice(i, 2)[1]; };
  const doneAt = verb === "plan" ? flag("--done") : null;
  if (verb === "plan" && args.length === 4) {
    const { start, loaded } = await import("../edge/edge.mjs");
    await start({ holo: args[0], huggingFace: false });
    const done = doneAt ? JSON.parse(await readFile(doneAt, "utf8")) : [];
    const planned = await plan({ index: await openIndex(args[1], loaded().trust), budget: Number(args[2]), done });
    await writeFile(args[3], `${JSON.stringify(planned, null, 1)}\n`);
    console.log(JSON.stringify({ planned: planned.pack.length, carried: planned.carried.length, bytes: planned.bytes, skipped: planned.skipped.length }));
  } else if (verb === "run") {
    const listsOnly = args.includes("--lists-only"); if (listsOnly) args.splice(args.indexOf("--lists-only"), 1);
    const hub = flag("--hub") ?? "https://holohub.io";
    const minutes = flag("--minutes");
    const until = minutes ? Date.now() + Number(minutes) * 60_000 : Infinity;
    const done = await run({ planned: JSON.parse(await readFile(args[0], "utf8")), out: args[1], hub, listsOnly, until, log: (m) => console.error(m) });
    console.log(JSON.stringify({ packed: done.pins.length, skipped: done.skipped.length }));
  } else {
    console.error("usage: node tools/containers-sweep.mjs plan <holo url> <index url> <byte budget> <plan.json> [--done pins.json] | run <plan.json> <out dir> [--lists-only] [--hub url] [--minutes n]");
    process.exit(64);
  }
}
