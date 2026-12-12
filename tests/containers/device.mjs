// One command starts a device with no holder named by hand (HK-111): it reads the pinned revisions and the hub's iroh
// endpoint from the hub, and a client pointed at it reads checked blocks.
//
//   node tests/containers/device.mjs [<built hub-iroh binary>]
//
// Without the binary only what needs no bridge is checked. With it, a holder bridge stands for the hub's endpoint;
// relays are off and it is reached by the address the hub gives, so the test needs no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceRefused, readHub, startBridge, startDevice } from "../../runner/device.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { COMMIT, FILES, REPO, fakeHub, ok } from "./fixture.mjs";

const bin = process.argv[2];
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const ID = "ab".repeat(32);

const packed = await fakeHub(); const all = new Map();
const done = await packRevision({ repo: REPO, hub: packed.url, put: async (c, b) => all.set(c, b) });
await packed.close();

/** A hub that says what it pins and which iroh endpoint it runs, and serves the files' bytes as a plain host. */
async function hubOf({ pins = { [REPO]: { repo: REPO, commit: COMMIT, revision: done.revision, signedAt: 1 } }, iroh = null, files = true } = {}) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://hub").pathname);
    if (path === "/_hologram/containers") { if (pins === null) { res.writeHead(503); return res.end(); } res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(pins)); }
    if (path === "/_hologram/containers/iroh") { if (!iroh) { res.writeHead(404); return res.end(); } res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(iroh)); }
    const b = files && FILES[path.slice(`/${REPO}/resolve/${COMMIT}/`.length)], r = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
    if (!b || !r) { res.writeHead(404); return res.end(); }
    const a = Number(r[1]), z = Math.min(Number(r[2]), b.length - 1); res.writeHead(206, { "content-range": `bytes ${a}-${z}/${b.length}` }); res.end(b.subarray(a, z + 1));
  });
  await new Promise((go) => server.listen(0, "127.0.0.1", go));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((go) => { server.close(go); server.closeAllConnections?.(); }) };
}

// What the hub says of itself.
{
  const plain = await hubOf({ iroh: { endpoint: ID } });
  assert.deepEqual(await readHub(plain.url), { pins: [{ repo: REPO, commit: COMMIT, revision: done.revision }], holder: ID }, "an endpoint id alone is a holder: iroh finds it");
  await plain.close();
  const placed = await hubOf({ iroh: { endpoint: ID, addrs: ["127.0.0.1:4433"] } });
  assert.equal((await readHub(placed.url)).holder, `${ID}@127.0.0.1:4433`, "a hub may say where its endpoint listens");
  await placed.close();
  for (const iroh of [null, { endpoint: "not an endpoint" }, { endpoint: ID.slice(2) }, "text"]) {
    const h = await hubOf({ iroh }); assert.equal((await readHub(h.url)).holder, null, "a hub with no endpoint, or a malformed one, names no holder"); await h.close();
  }
  const odd = await hubOf({ pins: { a: { repo: REPO, commit: "short", revision: done.revision }, b: { repo: REPO, commit: COMMIT, revision: done.revision }, c: null } });
  assert.equal((await readHub(odd.url)).pins.length, 1, "only a pin with a repository, a full commit and a revision is taken"); await odd.close();
  for (const pins of [null, [], "text"]) {
    const h = await hubOf({ pins });
    await assert.rejects(readHub(h.url), DeviceRefused, "a hub that does not say what it pins is refused"); await h.close();
  }
  await assert.rejects(startBridge(join(tmpdir(), "no-such-hub-iroh-program"), { state: tmpdir(), port: 0 }), DeviceRefused, "a bridge program that is not there is refused");
  ok("the device reads the hub's pins and its iroh endpoint; a hub that says neither is refused, typed");
}

if (!bin) { console.log("  --  no hub-iroh binary given: the device with its bridge was not run"); process.exit(0); }

const dir = await mkdtemp(join(tmpdir(), "containers-device-"));
const closing = [];
try {
  const blocks = join(dir, "held"); await mkdir(blocks);
  for (const [cid, bytes] of all) await writeFile(join(blocks, cid), bytes);
  const holder = await startBridge(bin, { state: join(dir, "holder"), port: 18821, take: blocks, env: { RELAY: "off" } });
  closing.push(() => holder.stop());
  const udp = holder.direct.map((a) => a.slice(a.lastIndexOf(":") + 1)).find((p) => /^\d+$/.test(p));

  // The hub serves no file bytes here: every block of every file can only come over iroh, from the endpoint it names.
  const hub = await hubOf({ iroh: { endpoint: holder.id, addrs: [`127.0.0.1:${udp}`] }, files: false });
  closing.push(hub.close);
  const device = await startDevice({ hub: hub.url, port: 18822, state: join(dir, "device"), bridge: bin, router: null, env: { RELAY: "off" } });
  closing.push(device.close);
  assert.deepEqual(device.providers, [`device:${device.bridge.url}`, `blocks:${hub.url}/_hologram/containers`, `range:${hub.url}`], "the one order: the device's program, the hub's block holder, the hub's file routes");
  assert.equal(device.holder, `${holder.id}@127.0.0.1:${udp}`);
  for (const [path, bytes] of Object.entries(FILES)) {
    const r = await fetch(`http://127.0.0.1:${device.port}/${REPO}/resolve/main/${path}`);
    assert.equal(r.status, 200, path);
    assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(bytes), `${path} is the file's bytes`);
  }
  ok("one command, no holder named by hand: every file came over iroh from the endpoint the hub names, byte for byte");
  await device.close(); closing.pop();

  // Started again with a hub that names no endpoint and serves no bytes: the device reads what it holds.
  const quiet = await hubOf({ files: false }); closing.push(quiet.close);
  const again = await startDevice({ hub: quiet.url, port: 18824, state: join(dir, "device"), bridge: bin, router: null, env: { RELAY: "off" } });
  closing.push(again.close);
  const r = await fetch(`http://127.0.0.1:${again.port}/${REPO}/resolve/main/model.safetensors`);
  assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(FILES["model.safetensors"]));
  ok("started again with no holder at all, the device reads the model from what it holds");
} finally {
  for (const close of closing.reverse()) await Promise.resolve(close()).catch(() => {});
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(0);
