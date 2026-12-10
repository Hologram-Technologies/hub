// A file is read from untrusted block holders and plain HTTPS hosts alike, and only checked bytes are delivered (HK-75).
//
//   node tests/containers/read.mjs
import assert from "node:assert/strict";
import { packRevision } from "../../tools/containers-pack.mjs";
import { blocksProvider, ContainersError, memoryCache, openReader, rangeProvider } from "../../web/containers.mjs";
import { COMMIT, FILES, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const hub = await fakeHub();
const all = new Map();
const done = await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => all.set(c, b) });
// The descriptor and block lists alone, as a lists-only sweep writes them: what a plain HTTPS host is read with.
const lists = new Map();
await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => lists.set(c, b), listsOnly: true });
const servers = [];
const start = async (mode) => { const h = await holder(all, mode); servers.push(h); return h; };
const collect = async (it) => { const parts = []; for await (const p of it) parts.push(Buffer.from(p)); return Buffer.concat(parts); };
const readAll = async (reader) => {
  const rev = await reader.revision(done.revision);
  for (const f of rev.files) assert.deepEqual(await collect(reader.bytes(f)), FILES[f.path], `${f.path} is its bytes`);
  return rev;
};

try {
  // Honest holders only.
  const honest = await start("honest");
  const rev = await readAll(openReader({ providers: [blocksProvider("honest", honest.url)], cache: memoryCache() }));
  assert.equal(rev.commit, COMMIT);
  ok("every file is read whole from a block holder");

  // A holder that alters every third block ranks first by order, and is refused block by block; the other holds
  // only half; together with a second half, every block arrives checked.
  const hostile = await start("hostile"), half = await start("half"), other = await start("otherhalf");
  const log = [];
  const mixed = openReader({ providers: [blocksProvider("hostile", hostile.url), blocksProvider("half", half.url), blocksProvider("otherhalf", other.url)], cache: memoryCache(), runBlocks: 4, log: (m) => log.push(m) });
  await readAll(mixed);
  assert.ok(mixed.stats.get("hostile").refused > 0, "the hostile holder's altered blocks are refused");
  assert.ok(log.some((m) => m.startsWith("refused")), "a refusal is named");
  ok("altered blocks are refused and asked of the next holder; holders of halves together serve every block");

  // A plain HTTPS host: its bytes are cut into blocks with the next links the list names, and checked like a holder's.
  const listHolder = await holder(lists); servers.push(listHolder);
  const ranged = openReader({ providers: [blocksProvider("lists", listHolder.url), rangeProvider("hub", (f) => `${hub.url}/${REPO}/resolve/${COMMIT}/${f.path}`)], cache: memoryCache() });
  await readAll(ranged);
  assert.equal(ranged.stats.get("lists").bytes, 0, "no file byte came from the lists holder");
  ok("a plain HTTPS host's bytes are cut into blocks and checked like a holder's");

  // A host that serves other bytes for the safetensors file: every wrong block is refused and the file is not given.
  const wrong = Buffer.from(FILES["model.safetensors"]); wrong[2_000_000] ^= 1;
  const liar = await fakeHub({ served: { ...FILES, "model.safetensors": wrong } }); servers.push(liar);
  const lied = openReader({ providers: [blocksProvider("lists", listHolder.url), rangeProvider("liar", (f) => `${liar.url}/${REPO}/resolve/${COMMIT}/${f.path}`)], cache: memoryCache() });
  const lrev = await lied.revision(done.revision);
  const st = lrev.files.find((f) => f.path === "model.safetensors");
  await assert.rejects(collect(lied.bytes(st)), (e) => e instanceof ContainersError && e.code === "blocks.unavailable");
  ok("a host's altered bytes are refused: the block fails its CID, and the file is not delivered");

  // A holder that forges every block: nothing is delivered, not even the descriptor.
  const forge = await start("forge");
  await assert.rejects(openReader({ providers: [blocksProvider("forge", forge.url)], cache: memoryCache() }).revision(done.revision), (e) => e.code === "blocks.missing");
  ok("a holder that forges every block delivers nothing");

  // A range fetches only the blocks it covers, and gives exactly the bytes asked for.
  const counted = await start("honest");
  const ranger = openReader({ providers: [blocksProvider("counted", counted.url)], cache: memoryCache(), runBlocks: 2 });
  const rrev = await ranger.revision(done.revision);
  const f = rrev.files.find((x) => x.path === "model.safetensors");
  const list = await ranger.listOf(f);
  const before = counted.asked.blocks;
  const [a, b] = [1_000_100, 1_000_100 + 300_000];
  assert.deepEqual(await collect(ranger.bytes(f, a, b)), FILES["model.safetensors"].subarray(a, b));
  const covered = list.filter((e) => e.offset < b && e.offset + e.size > a).length;
  assert.equal(counted.asked.blocks - before, covered, `a range of ${b - a} bytes fetches the ${covered} blocks it covers, of ${list.length}`);
  assert.ok(covered < list.length);
  const [, , t0, t1] = f.tensors["c.bias"];
  assert.deepEqual(await collect(ranger.bytes(f, t0, t1)), FILES["model.safetensors"].subarray(t0, t1));
  ok("a byte range, such as one tensor, fetches only the blocks it covers and gives exactly those bytes");

  // A whole file is released only when it is the κ the descriptor names: a descriptor naming another κ cuts it.
  const forged = { ...f, kappa: { cid: rrev.files.find((x) => x.path === "config.json").kappa.cid } };
  const seen = [];
  await assert.rejects((async () => { for await (const p of ranger.bytes(forged)) seen.push(p.length); })(), (e) => e.code === "file.kappa");
  assert.ok(seen.reduce((n, x) => n + x, 0) < f.size, "the last piece is held back");
  ok("a whole file is released only when it is the κ the descriptor names; otherwise its last piece is held");
} finally {
  for (const s of servers) await s.close();
  await hub.close();
}
console.log("HK-75: passed");
