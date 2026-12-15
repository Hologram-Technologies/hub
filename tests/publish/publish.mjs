// The publish service publishes only a newer, signed site root whose every
// file is the bytes its list names (HK-57).
//
//   node tests/publish/publish.mjs
//
// Runs the service against a real IPFS node, the image the server runs, in a
// container this test starts and removes. The signature check is the one part
// stood in for: the Sigstore verifier it calls is web/sigstore.mjs, checked on
// its own, and a signature cannot be made here without this repository's
// workflow identity. Every other step is the service's own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createPublisher, Refused } from "../../deploy/publish/publish.mjs";

const KUBO = "ipfs/kubo@sha256:b293923d66e490e70ced64df42ea7a6cf7eac2740e3fb29101df18070fa7be48";
const NAME = `publish-test-${process.pid}`;
const listTool = fileURLToPath(new URL("../../tools/site-manifest.mjs", import.meta.url));
const ok = (what) => console.log(`  ok  ${what}`);
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const REVISION = "a".repeat(40);
const FACTS = { chain: true, time: true, log: true, signature: true, identity: true, subject: true, predicate: true };

docker("run", "-d", "--name", NAME, "-p", "127.0.0.1::5001", KUBO, "daemon", "--offline");
try {
  const api = `http://${docker("port", NAME, "5001/tcp").split("\n")[0]}`;
  for (let i = 0; ; i++) {
    try { await fetch(`${api}/api/v0/id`, { method: "POST" }); break; } catch { if (i > 60) throw new Error("the node did not start"); }
    await new Promise((go) => setTimeout(go, 1000));
  }
  docker("exec", NAME, "ipfs", "key", "gen", "site");
  const work = await mkdtemp(join(tmpdir(), "publish-"));

  // A site as pages.yml assembles it: files, then the list of them.
  let sites = 0;
  async function site(files, { tamper, model, hidden = true } = {}) {
    const dir = join(work, `site-${++sites}`);
    for (const [path, body] of Object.entries(files)) {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), body);
    }
    execFileSync(process.execPath, [listTool, dir, REVISION]);
    if (tamper) await tamper(dir);
    const list = await readFile(join(dir, "site-manifest.json"));
    docker("cp", dir, `${NAME}:/${sites}`);
    const root = docker("exec", NAME, "ipfs", "add", "-r", "-Q", ...(hidden ? ["--hidden"] : []), "--pin=false", "--cid-version=1", "--raw-leaves=true", `/${sites}`);
    const statement = JSON.stringify({
      format: "hologram.hub.site-root/1", root, manifest: createHash("sha256").update(list).digest("hex"), revision: REVISION,
      ...(model === undefined ? {} : { model }),
    }) + "\n";
    return { root, statement };
  }

  let free = 10_000;
  let facts = { ...FACTS, signedAt: 100 };
  const statePath = join(work, "published.json");
  const publisher = createPublisher({ api, key: "site", statePath, verify: async () => facts, freeMB: async () => free });
  const settle = async (root) => {
    for (;;) {
      const job = publisher.status(root);
      if (job?.status === "published" || job?.status === "refused") return job;
      await new Promise((go) => setTimeout(go, 200));
    }
  };
  const refusedWith = async (promise, text) => {
    await assert.rejects(promise, (e) => e instanceof Refused && e.message.includes(text));
  };
  const pinned = (root) => docker("exec", NAME, "ipfs", "pin", "ls", "--type=recursive", "-q").split("\n").includes(root);

  // 1. A signed root whose every file is listed is published under the key.
  const first = await site({ "index.html": "<p>one</p>", "data/a.json": "{\"a\":1}", ".well-known/mcp.json": "{}" });
  let answer = await publisher.request(first.statement, {});
  assert.equal(answer.code, 202);
  let job = await settle(first.root);
  assert.equal(job.status, "published", job.reason);
  const name = docker("exec", NAME, "ipfs", "name", "resolve", "--offline", `/ipns/${docker("exec", NAME, "ipfs", "key", "list", "-l").split("\n").find((l) => l.endsWith(" site")).split(" ")[0]}`);
  assert.equal(name, `/ipfs/${first.root}`);
  assert.equal(JSON.parse(await readFile(statePath, "utf8")).root, first.root);
  ok("a signed root whose every file is the bytes its list names is published under the site's name");

  answer = await publisher.request(first.statement, {});
  assert.deepEqual([answer.code, answer.body.status], [200, "published"]);
  ok("asking again for the published root changes nothing");

  // 2. A statement the signature does not hold for is refused before anything is fetched.
  const second = await site({ "index.html": "<p>two</p>" });
  facts = { ...FACTS, identity: false, signedAt: 200 };
  await refusedWith(publisher.request(second.statement, {}), "the signature does not hold: identity");
  assert.equal(publisher.status(second.root), null);
  ok("a root not signed by the pinned identity is refused, and nothing is fetched");

  // 3. A root signed no later than the published one is refused: no rollback.
  facts = { ...FACTS, signedAt: 100 };
  await refusedWith(publisher.request(second.statement, {}), "not newer than the published site");
  ok("a root signed no later than the published one is refused");

  // 4. A file whose bytes are not the ones listed is refused, and the root is not kept.
  facts = { ...FACTS, signedAt: 300 };
  const changed = await site({ "index.html": "<p>three</p>" }, { tamper: (dir) => writeFile(join(dir, "index.html"), "<p>3</p>!") });
  await publisher.request(changed.statement, {});
  job = await settle(changed.root);
  assert.equal(job.status, "refused");
  assert.match(job.reason, /index\.html is not the (\d+ bytes|SHA-256) site-manifest\.json names/);
  assert.ok(!pinned(changed.root), "a refused root must not stay pinned");
  assert.equal(JSON.parse(await readFile(statePath, "utf8")).root, first.root);
  ok("a file that is not the bytes its list names is refused, and the published site stays");

  // 5. A file the list does not name is refused.
  facts = { ...FACTS, signedAt: 400 };
  const extra = await site({ "index.html": "<p>four</p>" }, { tamper: (dir) => writeFile(join(dir, "extra.js"), "alert(1)") });
  await publisher.request(extra.statement, {});
  job = await settle(extra.root);
  assert.equal(job.status, "refused");
  assert.equal(job.reason, "extra.js is in the root but not in site-manifest.json");
  ok("a file the list does not name is refused");

  // 5b. A file in a dot folder, added the way that skips those, is missing from the root, and the site is refused.
  facts = { ...FACTS, signedAt: 450 };
  const skipped = await site({ "index.html": "<p>dot</p>", ".well-known/mcp.json": "{}" }, { hidden: false });
  await publisher.request(skipped.statement, {});
  job = await settle(skipped.root);
  assert.equal(job.status, "refused");
  assert.equal(job.reason, ".well-known/mcp.json is in site-manifest.json but not in the root");
  ok("a site whose dot folder was left out of its root is refused");

  // 6. A list that is not the one the signature names is refused.
  facts = { ...FACTS, signedAt: 500 };
  const other = await site({ "index.html": "<p>five</p>" });
  const forged = other.statement.replace(/"manifest":"[0-9a-f]{64}"/, `"manifest":"${"0".repeat(64)}"`);
  await publisher.request(forged, {});
  job = await settle(other.root);
  assert.equal(job.reason, "site-manifest.json is not the SHA-256 the statement names");
  ok("a list that is not the one the statement names is refused");

  // 7. A site the disk cannot hold beside the floor is refused before it is fetched.
  facts = { ...FACTS, signedAt: 600 };
  free = 1000;
  const big = await site({ "index.html": "<p>six</p>" });
  await publisher.request(big.statement, {});
  job = await settle(big.root);
  assert.match(job.reason, /^only 1000 MB free on the node's disk/);
  assert.ok(!pinned(big.root));
  free = 10_000;
  ok("a site the disk cannot hold above its floor is refused before it is fetched");

  // 8. A statement that is not a site root is refused.
  await refusedWith(publisher.request("{\"format\":\"other\"}", {}), "is not a hologram.hub.site-root/1 root");
  ok("a statement that is not a site root is refused");

  // 9. A newer signed root replaces the published one, which is let go.
  facts = { ...FACTS, signedAt: 700 };
  const next = await site({ "index.html": "<p>seven</p>", "data/b.json": "[]" });
  await publisher.request(next.statement, {});
  job = await settle(next.root);
  assert.equal(job.status, "published", job.reason);
  assert.ok(pinned(next.root) && !pinned(first.root), "the replaced root must be unpinned");
  ok("a newer signed root replaces the published one, which is unpinned");

  // 10. The statement and bundle of the published root are kept as given (HK-101).
  let kept = await publisher.signed();
  assert.deepEqual([kept.root, kept.statement, kept.bundle], [next.root, next.statement, {}]);
  ok("the published root's statement and bundle are kept as the bytes they were given");

  // 11. A statement that names the model the site carries is published with it (HK-100, HK-101).
  const modelList = "{\"format\":\"hologram.hub.model/1\",\"files\":[]}\n";
  const modelSha = createHash("sha256").update(modelList).digest("hex");
  facts = { ...FACTS, signedAt: 800 };
  const withModel = await site({ "index.html": "<p>eight</p>", "model.json": modelList }, { model: modelSha });
  await publisher.request(withModel.statement, { signed: "by the workflow" });
  job = await settle(withModel.root);
  assert.equal(job.status, "published", job.reason);
  assert.equal((await publisher.published()).model, modelSha);
  kept = await publisher.signed();
  assert.deepEqual([kept.root, kept.statement, kept.bundle], [withModel.root, withModel.statement, { signed: "by the workflow" }]);
  ok("a statement naming the model the site carries is published, and what is published names that model");

  // 12. A statement naming another model than the site's own list is refused.
  facts = { ...FACTS, signedAt: 900 };
  const wrongModel = await site({ "index.html": "<p>nine</p>", "model.json": modelList }, { model: "0".repeat(64) });
  await publisher.request(wrongModel.statement, {});
  job = await settle(wrongModel.root);
  assert.deepEqual([job.status, job.reason], ["refused", "model.json is not the model the statement names"]);
  assert.equal((await publisher.published()).root, withModel.root);
  assert.equal((await publisher.signed()).root, withModel.root);
  ok("a statement naming a model the site does not carry is refused, and the published site stands");

  // 13. A model that is not a SHA-256 is refused before anything is fetched.
  const badModel = await site({ "index.html": "<p>ten</p>" }, { model: "latest" });
  await refusedWith(publisher.request(badModel.statement, {}), "names a model that is not a SHA-256");
  assert.equal(publisher.status(badModel.root), null);
  ok("a statement naming a model that is not a SHA-256 is refused");
} finally {
  try { docker("rm", "-f", NAME); } catch {}
}
