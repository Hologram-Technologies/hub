// HK-59, end to end: the runner answers a file while it is still arriving,
// holds the final piece until the whole file is checked, cuts a file that
// does not match before the client holds all of it, and answers a request to
// resume such a file with the whole file.
//
//   node tests/runner/stream.mjs <holo url>
//
// The sources stand right here and send slowly, so the test can tell bytes
// sent while the file arrives from bytes sent after it. The index is unsigned:
// this tests what the runner does with a record, not the signature.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptUnsignedIndexForTests } from "../../edge/edge.mjs";
import { forget, handle, start } from "../../runner/local.mjs";

const [holo] = process.argv.slice(2);
if (!holo) {
  console.error("usage: node tests/runner/stream.mjs <holo url>");
  process.exit(64);
}

let checks = 0;
const ok = (what) => { checks += 1; console.log(`  ok  ${what}`); };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const gitBlob = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");

const MiB = 1 << 20;
const REPO = "testing/stream";
const REVISION = "b".repeat(40);
// Three and a half pieces, so a final piece of 1 MiB is held back.
const WEIGHTS = Buffer.alloc(3.5 * MiB).map((_, i) => (i * 31 + 7) & 0xff);
const OTHER = Buffer.alloc(WEIGHTS.length).map((_, i) => (i * 17 + 3) & 0xff);
const SECOND = Buffer.alloc(2.5 * MiB).map((_, i) => (i * 13 + 1) & 0xff);
const POINTER = Buffer.from("version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 0\n");

// A source that sends half a MiB every 150 ms, and records when it finished.
let finishedAt = 0;
const slowly = async (res, body) => {
  res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length });
  for (let at = 0; at < body.length; at += MiB / 2) {
    if (at + MiB / 2 >= body.length) {
      // The last bytes: the source has now sent the whole file.
      finishedAt = Date.now();
      res.end(body.subarray(at));
      return;
    }
    res.write(body.subarray(at, at + MiB / 2));
    await new Promise((r) => setTimeout(r, 150));
  }
};

const port = await new Promise((resolve) => {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "content-length": body.length });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (url.pathname === "/index/root.json") return send(200, Buffer.from(JSON.stringify(root)));
    const wanted = url.pathname.match(/^\/index\/models\/(.+)\.json$/);
    if (wanted && records[decodeURIComponent(wanted[1])]) {
      return send(200, Buffer.from(JSON.stringify(records[decodeURIComponent(wanted[1])])));
    }
    const good = url.pathname.match(/^\/good\/(.+)$/);
    if (good) return slowly(res, decodeURIComponent(good[1]) === "second.safetensors" ? SECOND : WEIGHTS);
    if (url.pathname.startsWith("/bad/")) return slowly(res, OTHER);
    return send(404, Buffer.from("{}"));
  }).listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const base = `http://127.0.0.1:${port}`;

const lfs = (path, bytes) => ({ path, size: bytes.length, gitSha1: gitBlob(POINTER), sha256: sha256(bytes), pointerSize: POINTER.length });
const record = {
  format: "hologram.hub.release/v2",
  repo: REPO,
  revision: REVISION,
  info: { author: "testing", tags: [], pipeline_tag: null, library_name: null, createdAt: null, lastModified: null, gated: false, private: false, disabled: false },
  config: null, cardData: null, card: null, safetensors: null, transformersInfo: null,
  observed: { source: base, date: "2026-11-30", downloads: 0, likes: 0 },
  files: [lfs("model.safetensors", WEIGHTS), lfs("second.safetensors", SECOND)],
  sources: [
    { kind: "modelscope.cn", resolve: `${base}/good/`, missing: [] },
    { kind: "ipfs", resolve: `${base}/bad/`, missing: [] },
  ],
};
const records = { [REPO]: record };
const root = {
  format: "hologram.hub.index/v2",
  catalog: sha256(Buffer.from("[]")),
  rules: "test",
  browse: [],
  records: [{ repo: REPO, revision: REVISION, sha256: sha256(Buffer.from(JSON.stringify(record))) }],
};

const work = await mkdtemp(join(tmpdir(), "hub-stream-test-"));
const cacheDir = join(work, "cache");
await mkdir(cacheDir, { recursive: true });
await start({ holo, huggingFace: false, drain: ["huggingface.co"], cacheDir });
await adoptUnsignedIndexForTests(`${base}/index/`);
forget();

const get = (path, headers = {}) => handle(new Request(`http://127.0.0.1${path}`, { headers }), { onNote: () => {} });

// Reads a response as a client does, noting when each chunk came and how many
// bytes arrived before the body ended or broke.
async function drain(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let firstAt = 0;
  let lastAt = 0;
  let broke = null;
  for (;;) {
    let step;
    try {
      step = await reader.read();
    } catch (error) {
      broke = error;
      break;
    }
    if (step.done) break;
    firstAt ||= Date.now();
    lastAt = Date.now();
    chunks.push({ at: Date.now(), bytes: Buffer.from(step.value) });
  }
  return { body: Buffer.concat(chunks.map((c) => c.bytes)), chunks, firstAt, lastAt, broke };
}

// 1. The right file: the first byte comes while the source is still sending,
// the final piece only after the whole file arrived, and the client holds
// exactly the file.
let response = await get(`/${REPO}/resolve/main/model.safetensors`);
assert.equal(response.status, 200);
assert.equal(response.headers.get("content-length"), String(WEIGHTS.length));
let seen = await drain(response);
assert.equal(seen.broke, null);
assert.equal(sha256(seen.body), sha256(WEIGHTS));
assert.ok(seen.firstAt < finishedAt, "the first byte must reach the client before the source has sent the whole file");
let held = 0;
for (const c of seen.chunks) if (c.at < finishedAt) held += c.bytes.length;
assert.ok(held <= WEIGHTS.length - MiB, `no byte of the final piece may go before the file is checked (sent ${held} early)`);
ok(`streamed while arriving: first byte ${finishedAt - seen.firstAt} ms before the source finished, final 1 MiB held until checked`);

// 2. A source that sends other bytes: the client gets some of them and then a
// broken body, never the whole file, and never the final piece.
forget();
await rm(cacheDir, { recursive: true, force: true });
await mkdir(cacheDir, { recursive: true });
await start({ holo, huggingFace: false, drain: ["huggingface.co"], cacheDir });
await adoptUnsignedIndexForTests(`${base}/index/`);
response = await get(`/via/ipfs/${REPO}/resolve/main/model.safetensors`);
assert.equal(response.status, 200);
seen = await drain(response);
assert.ok(seen.broke, "a file that does not match must be cut, not completed");
assert.ok(seen.body.length <= WEIGHTS.length - MiB, `the final piece of a bad file must never be sent (sent ${seen.body.length})`);
ok(`a file that does not match is cut after ${seen.body.length} of ${WEIGHTS.length} bytes, before its final piece`);

// 3. The client resumes that cut download. Its partial copy holds the bad
// source's bytes, so the runner answers with the whole file, from the source
// that has it, and the client starts again.
response = await get(`/${REPO}/resolve/main/model.safetensors`, { range: `bytes=${seen.body.length}-` });
assert.equal(response.status, 200, "a resume of a file sent before it was checked must be answered with the whole file");
assert.equal(response.headers.get("content-range"), null);
seen = await drain(response);
assert.equal(sha256(seen.body), sha256(WEIGHTS));
ok("resuming a file that was sent before it was checked gets the whole file, 200 and no Content-Range");

// 4. A file this runner never sent early resumes where the client left off.
// Fetched first with a range, so it is checked before any byte goes out.
response = await get(`/${REPO}/resolve/main/second.safetensors`, { range: "bytes=0-9" });
assert.equal(response.status, 206);
await drain(response);
response = await get(`/${REPO}/resolve/main/second.safetensors`, { range: `bytes=${MiB}-` });
assert.equal(response.status, 206);
assert.equal(response.headers.get("content-range"), `bytes ${MiB}-${SECOND.length - 1}/${SECOND.length}`);
seen = await drain(response);
assert.deepEqual(seen.body, SECOND.subarray(MiB));
ok("a file never sent before it was checked resumes from where the client left off, 206");

// 5. A client that gave up while the file was still arriving asks again, to
// resume. It must not wait for the whole file: it joins the fetch in flight
// and gets the whole file streamed from the start, 200, while the source is
// still sending. This is what a Hugging Face client does after its read
// timeout.
forget();
await rm(cacheDir, { recursive: true, force: true });
await mkdir(cacheDir, { recursive: true });
await start({ holo, huggingFace: false, drain: ["huggingface.co"], cacheDir });
await adoptUnsignedIndexForTests(`${base}/index/`);
const first = await get(`/${REPO}/resolve/main/model.safetensors`);
const firstReader = first.body.getReader();
const head = await firstReader.read();
await firstReader.cancel();
response = await get(`/${REPO}/resolve/main/model.safetensors`, { range: `bytes=${head.value.length}-` });
assert.equal(response.status, 200, "a resume of a file still arriving must be answered with the whole file");
seen = await drain(response);
assert.equal(seen.broke, null);
assert.equal(sha256(seen.body), sha256(WEIGHTS));
assert.ok(seen.firstAt < finishedAt, "a resume during the fetch must get bytes while the source is still sending");
ok(`a resume while the file is still arriving joins the stream: whole file, 200, first byte ${finishedAt - seen.firstAt} ms before the source finished`);

await rm(work, { recursive: true, force: true });
console.log(`${checks} checks passed`);
process.exit(0);
