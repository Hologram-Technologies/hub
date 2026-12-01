// HK-63: the minter keeps what it addressed, streams within a budget, and
// takes a share of the list.
//
//   node tests/uor/reuse.mjs <uor-label binary> [<published index url>]
//
// Two small models from the published signed index, minted four times against
// the same out directory: with a budget of nothing, with none, again, and for
// one of the two only.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const [labelBin, published = "https://hologram-technologies.github.io/hub/data/index/"] = process.argv.slice(2);
if (!labelBin) {
  console.error("usage: node tests/uor/reuse.mjs <uor-label binary> [<published index url>]");
  process.exit(64);
}
let checks = 0;
const ok = (what) => { checks += 1; console.log(`  ok  ${what}`); };
const REPOS = ["n4ze3m/tiny-voca", "BAAI/bge-small-en-v1.5"];

const work = await mkdtemp(join(tmpdir(), "uor-reuse-"));
const index = join(work, "index");
await mkdir(join(index, "models"), { recursive: true });
const root = await (await fetch(new URL("root.json", published))).json();
const records = root.records.filter((r) => REPOS.includes(r.repo));
assert.equal(records.length, REPOS.length, `the published index must hold ${REPOS.join(", ")}`);
await writeFile(join(index, "root.json"), JSON.stringify({ ...root, records }));
for (const r of records) {
  await mkdir(join(index, "models", r.repo.split("/")[0]), { recursive: true });
  await writeFile(join(index, "models", `${r.repo}.json`), Buffer.from(await (await fetch(new URL(`models/${r.repo}.json`, published))).arrayBuffer()));
}
const out = join(work, "uor");
const mint = async (...args) => {
  const { stdout } = await run("node", ["tools/uor-index.mjs", index, out, ...args], { env: { ...process.env, UOR_LABEL: labelBin }, maxBuffer: 64 << 20 });
  const summary = stdout.trim().split("\n").pop();
  const minted = JSON.parse(await readFile(join(out, "root.json"), "utf8"));
  return { summary, minted, streamed: Number(summary.match(/(\d+) bytes streamed/)[1]), kept: Number(summary.match(/(\d+) weight files and/)[1]) + Number(summary.match(/and (\d+) ONNX graphs kept/)[1]) };
};
const waiting = (m) => m.unaddressed.filter((u) => /waiting for the sweep/.test(u.why) && REPOS.includes(u.repo));

// Nothing in budget: nothing streamed, and every weight file said to wait.
let r = await mint("--budget", "0");
assert.equal(r.streamed, 0);

assert.ok(waiting(r.minted).length >= REPOS.length, `every file must wait for the sweep: ${JSON.stringify(r.minted.unaddressed)}`);
ok(`a budget of 0 streams nothing and leaves ${waiting(r.minted).length} files waiting for the sweep`);

// No budget: every file minted.
r = await mint();
const files = r.minted.counts.files;
assert.ok(r.streamed > 0 && files >= REPOS.length, `the files must be minted: ${r.summary}`);
assert.equal(waiting(r.minted).length, 0);
const labels = JSON.stringify(r.minted.shards);
ok(`with no budget, ${files} files minted, ${r.streamed} bytes streamed`);

// Again: every file kept unread, and the same shards byte for byte.
r = await mint();
assert.equal(r.streamed, 0, "a file whose record is unchanged must not be streamed again");
assert.equal(r.kept, files);
assert.equal(JSON.stringify(r.minted.shards), labels, "kept rows must publish the same shards");
ok(`again: ${r.kept} files kept unread (weights and ONNX graphs), 0 bytes streamed, the same shards`);

// A share: only the first repository's rows, the second left out of this run.
await writeFile(join(work, "only.txt"), `${REPOS[0]}\n`);
r = await mint("--only", join(work, "only.txt"));
const shardRows = [];
for (const s of r.minted.shards) shardRows.push(...JSON.parse(await readFile(join(out, s.path), "utf8")));
assert.deepEqual([...new Set(shardRows.map((x) => x.repo))], [REPOS[0]]);
ok(`--only mints one share of the list: ${REPOS[0]} alone`);

await rm(work, { recursive: true, force: true });
console.log(`tests/uor/reuse: ${checks} checks passed`);
