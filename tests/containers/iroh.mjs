// An unchanged reader gets a revision's blocks over iroh (HK-108, HK-109): one hub-iroh bridge holds the blocks, a
// second is the device's, and the containers runner asks the device's bridge on loopback exactly as it asks any
// "blocks" holder. Every byte is still checked by web/containers.mjs; the bridges only move canonical block bytes.
//
//   node tests/containers/iroh.mjs <built hub-iroh binary>
//
// Relays are off and the holder is reached by its direct address, so the test needs no network.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveContainers } from "../../runner/containers.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { COMMIT, FILES, REPO, fakeHub, ok } from "./fixture.mjs";

const bin = process.argv[2];
if (!bin) { console.error("usage: node tests/containers/iroh.mjs <built hub-iroh binary>"); process.exit(64); }
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

const hub = await fakeHub(); const all = new Map();
const done = await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => all.set(c, b) });
await hub.close();

const dir = await mkdtemp(join(tmpdir(), "containers-iroh-"));
const started = [];
/** Starts a bridge and resolves with its loopback URL and its iroh id and direct port, read from the line it prints. */
function bridge(name, port, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["bridge"], { env: { ...process.env, STATE: join(dir, name), PORT: String(port), RELAY: "off", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    started.push(child);
    let out = "", err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("exit", (code) => reject(new Error(`${name} bridge exited ${code}: ${err}`)));
    child.stdout.on("data", (d) => {
      out += d;
      const m = /bridge on (http:\/\/127\.0\.0\.1:\d+), serving as ([0-9a-f]{64}) at ([^,]+),/.exec(out);
      if (!m) return;
      const udp = m[3].split(" ").map((a) => a.slice(a.lastIndexOf(":") + 1)).find((p) => /^\d+$/.test(p));
      resolve({ url: m[1], id: m[2], udp, out: () => out });
    });
  });
}

try {
  const blocks = join(dir, "blocks"); await mkdir(blocks);
  for (const [cid, bytes] of all) await writeFile(join(blocks, cid), bytes);
  const holder = await bridge("holder", 18811, { IMPORT: blocks });
  assert.match(holder.out(), new RegExp(`holds ${all.size} blocks`), "the holder took every block of the revision");
  const device = await bridge("device", 18812, { HOLDERS: `${holder.id}@127.0.0.1:${holder.udp}` });
  const alone = await bridge("alone", 18813, {});

  // The device's bridge is the runner's only source: every file arrives, byte for byte.
  const runner = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: [`blocks:${device.url}`], cacheDir: join(dir, "cache") });
  const base = `http://127.0.0.1:${runner.port}`;
  for (const [path, bytes] of Object.entries(FILES)) {
    const r = await fetch(`${base}/${REPO}/resolve/main/${path}`);
    assert.equal(r.status, 200, path);
    assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(bytes), `${path} is the file's bytes`);
  }
  ok(`every file of the revision (${Object.keys(FILES).length} files, ${all.size} blocks) came over iroh through the device's bridge, byte for byte`);
  const range = await fetch(`${base}/${REPO}/resolve/main/model.safetensors`, { headers: { range: "bytes=1000-1999" } });
  assert.equal(range.status, 206);
  assert.deepEqual(new Uint8Array(await range.arrayBuffer()), Uint8Array.from(FILES["model.safetensors"].subarray(1000, 2000)));
  ok("a byte range of a file is answered from the same blocks");
  await runner.close?.();

  // The device now holds what it read: a third bridge that knows only the device gets the revision from it.
  const next = await bridge("next", 18814, { HOLDERS: `${device.id}@127.0.0.1:${device.udp}` });
  const second = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: [`blocks:${next.url}`], cacheDir: join(dir, "cache2") });
  const again = await fetch(`http://127.0.0.1:${second.port}/${REPO}/resolve/main/model.safetensors`);
  assert.equal(sha256(new Uint8Array(await again.arrayBuffer())), sha256(FILES["model.safetensors"]));
  ok("a device that read the revision is a holder of it: the next device reads it from that one alone");
  await second.close?.();

  // A bridge with no holder gives nothing, and the reader refuses the file rather than serve part of it.
  const third = await serveContainers({ pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], providers: [`blocks:${alone.url}`], cacheDir: join(dir, "cache3") });
  const none = await fetch(`http://127.0.0.1:${third.port}/${REPO}/resolve/main/model.safetensors`).then(async (r) => ({ status: r.status, n: (await r.arrayBuffer()).byteLength })).catch(() => ({ status: 0, n: 0 }));
  assert.ok(none.status !== 200 || none.n !== FILES["model.safetensors"].length, "with no holder the file is not served whole");
  ok("with no holder, the file is refused");
  await third.close?.();
} finally {
  for (const c of started) { c.removeAllListeners("exit"); c.kill(); }
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(0);
