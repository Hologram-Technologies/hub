// The sweep's plan names every repository the minter is asked to address
// (HK-63): those manifests/uor.txt lists and those manifests/onnx.txt lists.
// A repository the plan leaves out has no record in the index the merge reads,
// so its graphs are refused as "not held", and the merge's own check fails.
//
//   node tests/uor/sweep-plan.mjs
//
// The plan runs against a published index served from this process.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sweep = fileURLToPath(new URL("../../tools/uor-sweep.mjs", import.meta.url));
const ok = (what) => console.log(`  ok  ${what}`);

const records = {
  "acme/weights": { files: [{ path: "model.safetensors", size: 5000 }, { path: "README.md", size: 10 }] },
  "acme/graphs": { files: [{ path: "onnx/model_q4.onnx", size: 3000 }, { path: "onnx/model.onnx_data", size: 900 }, { path: "onnx/other.onnx", size: 7 }] },
  "acme/both": { files: [{ path: "model.safetensors", size: 100 }, { path: "onnx/model.onnx", size: 40 }] },
};
const root = { records: Object.keys(records).map((repo) => ({ repo })) };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.slice(1));
  const body = path === "root.json" ? root : records[path.replace(/^models\//, "").replace(/\.json$/, "")];
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
});
await new Promise((go) => server.listen(0, "127.0.0.1", go));
const published = `http://127.0.0.1:${server.address().port}/`;

try {
  const work = await mkdtemp(join(tmpdir(), "sweep-plan-"));
  await mkdir(join(work, "manifests"));
  await writeFile(join(work, "manifests", "uor.txt"), "# weights\nacme/weights\nacme/both model.safetensors\n");
  await writeFile(join(work, "manifests", "onnx.txt"),
    "# graphs\nacme/graphs onnx/model_q4.onnx\nacme/graphs onnx/model.onnx_data\nacme/both onnx/model.onnx\n");
  const dir = join(work, "plan");
  // Asynchronous, so this process can answer the plan's requests meanwhile.
  const run = await new Promise((done) => {
    const child = spawn(process.execPath, [sweep, "plan", published, "2", dir], { cwd: work });
    let stderr = "";
    child.stderr.on("data", (c) => { stderr += c; });
    child.on("close", (status) => done({ status, stderr }));
  });
  assert.equal(run.status, 0, `plan exited ${run.status}: ${run.stderr}`);

  const planned = JSON.parse(await readFile(join(dir, "index", "root.json"), "utf8")).records.map((r) => r.repo).sort();
  assert.deepEqual(planned, ["acme/both", "acme/graphs", "acme/weights"], "the plan's index must hold every listed repository");
  for (const repo of planned) await readFile(join(dir, "index", "models", `${repo}.json`));
  ok("the plan's index holds every repository either list names, record and all");

  const shares = (await readdir(dir)).filter((f) => /^share-\d+\.txt$/.test(f));
  const assigned = (await Promise.all(shares.map((f) => readFile(join(dir, f), "utf8"))))
    .flatMap((t) => t.split("\n").filter(Boolean)).sort();
  assert.deepEqual(assigned, planned, "every planned repository must be minted by exactly one share");
  ok("every repository is in exactly one share");

  // Shared by the bytes each must stream: the listed graphs and their data
  // count, a graph nobody listed does not, so the weights (5000) and the
  // graphs (3900) fall to different runners.
  const together = (await Promise.all(shares.map((f) => readFile(join(dir, f), "utf8"))))
    .find((t) => t.includes("acme/weights"));
  assert.ok(!together.includes("acme/graphs"), "the graphs' listed bytes must count toward their share");
  ok("a share is weighed by the listed graphs' bytes as well as the weights'");
} finally {
  server.close();
}
