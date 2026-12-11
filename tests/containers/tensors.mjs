// A tensor is read by its name from a revision, as exactly its bytes, and in layer order with the next ones fetched
// ahead (HK-78).
//
//   node tests/containers/tensors.mjs
import assert from "node:assert/strict";
import { packRevision } from "../../tools/containers-pack.mjs";
import { blocksProvider, layerRank, memoryCache, openReader, openTensors } from "../../web/containers.mjs";
import { REPO, fakeHub, holder, ok, shardedFiles } from "./fixture.mjs";

const files = shardedFiles();
const hub = await fakeHub({ files }); const all = new Map();
const done = await packRevision({ repo: REPO, hub: hub.url, put: async (c, b) => all.set(c, b) });
await hub.close();
const honest = await holder(all), hostile = await holder(all, "hostile");
try {
  const reader = openReader({ providers: [blocksProvider("hostile", hostile.url), blocksProvider("honest", honest.url)], cache: memoryCache(), runBlocks: 2 });
  const rev = await reader.revision(done.revision);
  const t = openTensors(reader, rev);

  // The names span both shards, in layer order: embeddings, layers by number (2 before 10), then the rest.
  assert.deepEqual(t.names, ["model.embed_tokens.weight", "model.layers.0.mlp.weight", "model.layers.1.mlp.weight", "model.layers.2.mlp.weight", "model.layers.10.mlp.weight", "lm_head.weight", "model.norm.weight"]);
  assert.ok(layerRank("model.layers.2.x") < layerRank("model.layers.10.x"));
  ok("every tensor of every shard is named, in layer order: embeddings, layers by number, then the rest");

  for (const name of t.names) {
    const i = t.info(name), want = files[i.file.path].subarray(i.start, i.end);
    assert.deepEqual(Buffer.from(await t.tensor(name)), want, name);
    assert.equal(i.end - i.start, i.shape.reduce((a, b) => a * b, 1) * 2, `${name} is its shape in F16`);
  }
  assert.ok(reader.stats.get("hostile").refused > 0, "the holder that altered blocks was refused");
  ok("each tensor is exactly the bytes its index names, every block checked, an altered one refused");

  // inOrder yields in order, and while one tensor is in use exactly the next `ahead` are being fetched.
  const started = [];
  const spy = { ...reader, bytes: (f, a, z) => { started.push(`${f.path}@${a}`); return reader.bytes(f, a, z); } };
  const t2 = openTensors(spy, rev), seen = [];
  for await (const [name, bytes] of t2.inOrder(t2.names, { ahead: 2 })) {
    seen.push(name);
    assert.equal(started.length, Math.min(seen.length + 2, t2.names.length), `while ${name} is used, the next 2 are fetched and no more`);
    assert.deepEqual(Buffer.from(bytes), files[t2.info(name).file.path].subarray(t2.info(name).start, t2.info(name).end));
  }
  assert.deepEqual(seen, t2.names);
  ok("inOrder gives every tensor in layer order, with exactly the next ones fetched ahead");

  assert.throws(() => t.info("model.layers.99.mlp.weight"), (e) => e.code === "tensor.unknown");
  await assert.rejects(t.tensor("nothing"), (e) => e.code === "tensor.unknown");
  ok("a name the index does not hold is refused as tensor.unknown");
} finally { await honest.close(); await hostile.close(); }
console.log("HK-78: passed");
