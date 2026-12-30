// An unchanged Hugging Face client reads a revision through the containers runner, every byte from block holders and
// checked, and huggingface.co is not asked (HK-76).
//
//   node tests/containers/runner.mjs <python with huggingface_hub>
//
// Any connection the client tries to a host other than the runner goes to a proxy that does not exist, so it fails.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveContainers } from "../../runner/containers.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { COMMIT, FILES, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const python = process.argv[2];
if (!python) { console.error("usage: node tests/containers/runner.mjs <python with huggingface_hub>"); process.exit(64); }

const hub = await fakeHub(); const all = new Map();
const done = await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => all.set(c, b) });
await hub.close();
const holders = [await holder(all, "hostile"), await holder(all, "half"), await holder(all, "otherhalf")];
const dir = await mkdtemp(join(tmpdir(), "containers-runner-"));
const runner = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: holders.map((h) => `blocks:${h.url}`), cacheDir: join(dir, "cache") });
const base = `http://127.0.0.1:${runner.port}`;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
try {
  // The routes a client reads, with Hugging Face's headers.
  const info = await (await fetch(`${base}/api/models/${REPO}/revision/main`)).json();
  assert.equal(info.sha, COMMIT);
  assert.deepEqual(info.siblings.map((s) => s.rfilename).sort(), Object.keys(FILES).sort());
  const head = await fetch(`${base}/${REPO}/resolve/main/model.safetensors`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("x-repo-commit"), COMMIT);
  assert.equal(head.headers.get("x-linked-etag"), `"${sha256(FILES["model.safetensors"])}"`);
  assert.equal(head.headers.get("x-linked-size"), String(FILES["model.safetensors"].length));
  assert.ok(head.headers.get("x-hub-kappa").startsWith("bafkr4i"));
  assert.equal(head.headers.get("x-hub-revision"), done.revision);
  const tree = await (await fetch(`${base}/api/models/${REPO}/tree/main`)).json();
  assert.ok(tree.some((e) => e.type === "directory" && e.path === "nested"));
  ok("model info, tree and resolve carry Hugging Face's commit, ETag and size, and name the file's κ and the descriptor");

  const r = await fetch(`${base}/${REPO}/resolve/${COMMIT}/model.safetensors`, { headers: { range: "bytes=1000000-1000099" } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), `bytes 1000000-1000099/${FILES["model.safetensors"].length}`);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), FILES["model.safetensors"].subarray(1_000_000, 1_000_100));
  assert.equal((await fetch(`${base}/${REPO}/resolve/main/model.safetensors`, { headers: { range: `bytes=${10 ** 9}-` } })).status, 416);
  ok("a range is answered 206 with its bytes, and one past the end 416");

  for (const [path, code, status] of [[`/${REPO}/resolve/main/missing.bin`, "EntryNotFound", 404], [`/${REPO}/resolve/${"f".repeat(40)}/config.json`, "RevisionNotFound", 404], ["/nobody/nothing/resolve/main/config.json", "RepoNotFound", 401]]) {
    const x = await fetch(`${base}${path}`, { method: "HEAD" });
    assert.equal(x.status, status, path); assert.equal(x.headers.get("x-error-code"), code, path);
  }
  ok("a missing file, revision or repository is answered with Hugging Face's error code");

  // huggingface_hub, unchanged, pointed at the runner by HF_ENDPOINT alone.
  const script = `
import hashlib, json, os, sys
from huggingface_hub import snapshot_download, hf_hub_download, model_info
from huggingface_hub.errors import EntryNotFoundError
repo = ${JSON.stringify(REPO)}
path = snapshot_download(repo)
out = {}
for root, _, names in os.walk(path):
    for n in names:
        full = os.path.join(root, n)
        out[os.path.relpath(full, path).replace(os.sep, "/")] = hashlib.sha256(open(full, "rb").read()).hexdigest()
info = model_info(repo)
try:
    hf_hub_download(repo, "missing.bin", cache_dir=os.environ["HF_HOME"] + "/other")
    missing = "downloaded"
except EntryNotFoundError:
    missing = "EntryNotFound"
print(json.dumps({"files": out, "sha": info.sha, "missing": missing}))
`;
  await writeFile(join(dir, "client.py"), script);
  const env = { ...process.env, HF_ENDPOINT: base, HF_HOME: join(dir, "hf"), HF_HUB_DISABLE_TELEMETRY: "1", HF_HUB_ENABLE_HF_TRANSFER: "0",
    HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1", HF_TOKEN: "" };
  delete env.HF_TOKEN;
  // Run apart from this process: the runner answering the client lives in this event loop.
  const { stdout } = await promisify(execFile)(python, ["-I", join(dir, "client.py")], { env, encoding: "utf8", timeout: 240_000 });
  const got = JSON.parse(stdout.trim().split("\n").pop());
  assert.equal(got.sha, COMMIT);
  assert.equal(got.missing, "EntryNotFound");
  assert.deepEqual(Object.keys(got.files).sort(), Object.keys(FILES).sort());
  for (const [path, b] of Object.entries(FILES)) assert.equal(got.files[path], sha256(b), `${path} downloaded byte-exact`);
  ok("huggingface_hub with HF_ENDPOINT alone downloads every file byte-exact, and a missing one is EntryNotFoundError");

  const stats = (await runner.stats())[REPO];
  assert.ok(stats[`blocks ${holders[0].url}`].refused > 0, "the hostile holder's blocks were refused");
  ok("every byte came from block holders and was checked; the holder that altered blocks was refused");
} finally {
  runner.server.close();
  for (const h of holders) await h.close();
}
console.log("HK-76: passed");
