// The publish service pins a signed containers round block by block and serves only what its node holds (HK-85, HK-86).
//
//   node tests/containers/publish.mjs
//
// The node is a fake of the kubo HTTP API with two stores: what it holds, and what the network (the workflow's own
// node) would give it. The signature is HK-57's, tested in tests/publish/; here `verify` answers its facts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containersRoute, createContainers, Refused } from "../../deploy/publish/containers.mjs";
import { folderStore, packRevision } from "../../tools/containers-pack.mjs";
import { carBlocks, cidOfBlock, kappaOf } from "../../web/containers.mjs";
import { COMMIT, REPO, fakeHub, ok } from "./fixture.mjs";

const enc = new TextEncoder();
const FACTS = { chain: true, time: true, log: true, signature: true, identity: true, subject: true, predicate: true };

// One lists-only revision, packed as the sweep packs it.
const hub = await fakeHub();
const dir = await mkdtemp(join(tmpdir(), "containers-publish-"));
const written = [];
const store = folderStore(dir);
let packed;
try {
  packed = await packRevision({ repo: REPO, hub: hub.url, listsOnly: true, put: async (cid, b) => { written.push(cid); await store(cid, b); } });
} finally { await hub.close(); }
const blocks = new Map();
for (const cid of written) blocks.set(cid, new Uint8Array(await readFile(join(dir, cid))));

function fakeNode(network) {
  const local = new Map(), pins = [], fetched = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://node"), arg = url.searchParams.get("arg");
    const answer = (b) => { res.writeHead(200); res.end(b); };
    const fail = (why) => { res.writeHead(500); res.end(why); };
    if (url.pathname === "/api/v0/cat") return network.has(arg) ? answer(network.get(arg)) : fail("not found");
    if (url.pathname === "/api/v0/block/get") {
      if (local.has(arg)) return answer(local.get(arg));
      if (url.searchParams.get("offline") === "true") return fail("block was not found locally (offline)");
      if (!network.has(arg)) return fail("not found");
      fetched.push(arg); local.set(arg, network.get(arg));
      return answer(network.get(arg));
    }
    if (url.pathname === "/api/v0/pin/add") { pins.push({ arg, recursive: url.searchParams.get("recursive") }); return answer("{}"); }
    fail("unknown");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({
    api: `http://127.0.0.1:${server.address().port}`, local, pins, fetched, close: () => new Promise((d) => server.close(d)),
  })));
}

function roundOf(pins, cids) {
  const bytes = enc.encode(JSON.stringify({ format: "hologram.hub.containers-round/1", pins, blocks: cids }));
  const round = kappaOf(bytes);
  const statement = JSON.stringify({ format: "hologram.hub.containers-statement/1", round, sha256: createHash("sha256").update(bytes).digest("hex"), revision: "a".repeat(40) });
  return { bytes, round, statement };
}

async function settled(containers, round) {
  for (let i = 0; i < 500; i++) {
    const s = containers.status(round);
    if (s && s.status !== "accepted" && !s.status.startsWith("checking") && !s.status.startsWith("pinning") && !s.status.startsWith("publishing")) return s;
    await new Promise((d) => setTimeout(d, 10));
  }
  throw new Error("the round never settled");
}

const state = join(dir, "containers.json");
const pin = { repo: REPO, commit: packed.commit, revision: packed.revision };
const good = roundOf([pin], [...blocks.keys()]);
const network = new Map([...blocks, [good.round, good.bytes]]);
const node = await fakeNode(network);
let signedAt = 2;
const containers = createContainers({ api: node.api, statePath: state, freeMB: async () => 1e9, verify: async () => ({ ...FACTS, signedAt }) });
try {
  // A statement whose signature does not hold is refused before anything is fetched.
  const forged = createContainers({ api: node.api, statePath: state, freeMB: async () => 1e9, verify: async () => ({ ...FACTS, identity: false, signedAt: 9 }) });
  await assert.rejects(forged.request(good.statement, {}), (e) => e instanceof Refused && /identity/.test(e.message));
  assert.equal(node.fetched.length, 0);
  ok("a round whose signature is not the containers workflow's is refused before any block is fetched");

  // The signed round: every block fetched, checked and pinned alone.
  assert.equal((await containers.request(good.statement, {})).code, 202);
  const done = await settled(containers, good.round);
  assert.equal(done.status, "pinned", done.reason);
  assert.deepEqual(node.pins.map((p) => p.arg).sort(), [...blocks.keys()].sort());
  assert.ok(node.pins.every((p) => p.recursive === "false"), "every block is pinned alone, never recursively");
  assert.deepEqual(await containers.pins(), { [REPO]: { ...pin, signedAt: 2 } });
  ok("a signed round's blocks are each fetched, checked against its CID and pinned alone; the pins name the revision");

  // A round signed earlier never takes a repository back.
  const older = roundOf([{ ...pin, revision: [...blocks.keys()].find((c) => c !== packed.revision) }], [...blocks.keys()]);
  network.set(older.round, older.bytes); signedAt = 1;
  await containers.request(older.statement, {});
  assert.equal((await settled(containers, older.round)).status, "pinned");
  assert.equal((await containers.pins())[REPO].revision, packed.revision);
  ok("a round signed earlier does not move a repository to an older revision");

  // A block that is not what its CID names is refused.
  const victim = [...blocks.keys()][0];
  const altered = Uint8Array.from(blocks.get(victim)); altered[altered.length - 1] ^= 1;
  const tamperedNode = await fakeNode(new Map([...blocks, [victim, altered], [good.round, good.bytes]]));
  const strict = createContainers({ api: tamperedNode.api, statePath: join(dir, "t.json"), freeMB: async () => 1e9, verify: async () => ({ ...FACTS, signedAt: 3 }) });
  await strict.request(good.statement, {});
  const refused = await settled(strict, good.round);
  assert.equal(refused.status, "refused"); assert.match(refused.reason, /is not the block its CID names/);
  assert.ok(!tamperedNode.pins.some((p) => p.arg === victim), "the altered block is never pinned");
  assert.deepEqual(await strict.pins(), {}, "a refused round publishes no pins");
  await tamperedNode.close();
  ok("a block that does not hash to its CID is refused, never pinned, and the round publishes nothing");

  // A round that is not the SHA-256 its statement names is refused.
  const lying = JSON.parse(good.statement); lying.sha256 = "0".repeat(64);
  const liar = createContainers({ api: node.api, statePath: join(dir, "l.json"), freeMB: async () => 1e9, verify: async () => ({ ...FACTS, signedAt: 4 }) });
  await liar.request(JSON.stringify(lying), {});
  assert.match((await settled(liar, good.round)).reason, /not the SHA-256/);
  ok("a round that is not the SHA-256 its statement names is refused");
  console.log("HK-85: passed");

  // HK-86: blocks only from what the node holds.
  const stranger = cidOfBlock(enc.encode("held by the network, not by this node"));
  network.set(stranger, enc.encode("held by the network, not by this node"));
  const before = node.fetched.length;
  assert.deepEqual(await containers.block(packed.revision), blocks.get(packed.revision));
  assert.equal(await containers.block(stranger), null);
  assert.equal(await containers.block("not-a-cid"), null);
  const car = new Map(carBlocks(new Uint8Array(await containers.car([packed.revision, stranger]))));
  assert.deepEqual([...car.keys()], [packed.revision]);
  assert.equal(node.fetched.length, before, "the node was never asked to fetch");
  ok("a block, alone or in a CAR, comes only from what the node holds; any other CID is not fetched");

  const server = createServer(async (req, res) => {
    const send = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    const sendBytes = (code, type, b) => res.writeHead(code, { "content-type": type }).end(b);
    if (!(await containersRoute(containers, req, send, sendBytes, { irohAbout: join(dir, "iroh.json") }))) send(404, {});
  });
  await new Promise((d) => server.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${server.address().port}/_hologram/containers`;
  try {
    const one = await fetch(`${base}/ipfs/${packed.revision}?format=raw`);
    assert.equal(one.status, 200); assert.deepEqual(new Uint8Array(await one.arrayBuffer()), blocks.get(packed.revision));
    assert.equal((await fetch(`${base}/ipfs/${stranger}?format=raw`)).status, 404);
    const viaCar = await fetch(`${base}/_car`, { method: "POST", body: JSON.stringify([packed.revision]) });
    assert.deepEqual([...new Map(carBlocks(new Uint8Array(await viaCar.arrayBuffer()))).keys()], [packed.revision]);
    assert.deepEqual(await (await fetch(base)).json(), await containers.pins());
    // HK-91: the iroh endpoint's id, only as the one file it publishes names it.
    assert.equal((await fetch(`${base}/iroh`)).status, 404, "no endpoint runs yet");
    await writeFile(join(dir, "iroh.json"), JSON.stringify({ endpoint: "not an id", alpn: "/iroh-bytes/4" }));
    assert.equal((await fetch(`${base}/iroh`)).status, 404, "an id that is not one is not answered");
    const id = "ab".repeat(32);
    await writeFile(join(dir, "iroh.json"), JSON.stringify({ endpoint: id, alpn: "/iroh-bytes/4", secret: "never shown" }));
    const iroh = await (await fetch(`${base}/iroh`)).json();
    assert.equal(iroh.endpoint, id); assert.equal(iroh.secret, undefined);
  } finally { await new Promise((d) => server.close(d)); }
  ok("the routes answer a held block, 404 for any other, a CAR of the held ones, and the pins");
  console.log("HK-86: passed");
} finally { await node.close(); }
