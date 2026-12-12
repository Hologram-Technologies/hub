// A revision is packed as UOR Containers blocks under a hologram.hub.revision/1 descriptor, from bytes that are
// Hugging Face's own, and its four facts are kept apart (HK-74).
//
//   node tests/containers/pack.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { packRevision, tensorsOf } from "../../tools/containers-pack.mjs";
import { blockOf, cidOfBlock, ContainersError, decode, encode, kappaOf, Link, openReader, REVISION } from "../../web/containers.mjs";
import { fromBlocks, PAYLOAD } from "../../web/kappa/kappa-blocks.mjs";
import { blocksOf, fromTree } from "../../web/kappa/kappa-tree.mjs";
import { COMMIT, FILES, REPO, fakeHub, ok } from "./fixture.mjs";

// The κ code is SI's, unchanged: each copy is the bytes SOURCE.md names.
const source = await readFile(new URL("../../web/kappa/SOURCE.md", import.meta.url), "utf8");
const named = [];
for (const [, file, sha] of source.matchAll(/^\| `((?:storage\/)?kappa-[a-z-]+\.mjs|site\/[a-z0-9/._-]+\.mjs)` \|[^|]+\|[^|]+\| `([0-9a-f]{64})` \|$/gm)) {
  const got = createHash("sha256").update(await readFile(new URL(`../../web/kappa/${file}`, import.meta.url))).digest("hex");
  assert.equal(got, sha, `web/kappa/${file} is not the copy SOURCE.md names`);
  named.push(file);
}
// Every copy in the two folders is one SOURCE.md names, so none can be added or left behind unchecked.
const copies = async (dir) => (await readdir(new URL(`../../web/kappa/${dir}`, import.meta.url))).filter((f) => /^kappa-.*\.mjs$/.test(f)).map((f) => dir + f);
// The site set is every file of the loader's closure, in its own subfolders too.
const all = async (dir) => (await readdir(new URL(`../../web/kappa/${dir}`, import.meta.url), { recursive: true })).map((f) => f.replace(/\\/g, "/")).filter((f) => f.endsWith(".mjs")).map((f) => dir + f);
const held = [...await copies(""), ...await copies("storage/"), ...await all("site/")].sort();
assert.deepEqual(named.sort(), held, "SOURCE.md names exactly the copies web/kappa/ holds");
assert.equal(held.filter((f) => !f.startsWith("storage/") && !f.startsWith("site/")).length, 5, "the five copies the hub's blocks are read with");
assert.equal(held.filter((f) => f.startsWith("storage/")).length, 11, "the eleven copies of the storage set");
assert.equal(held.filter((f) => f.startsWith("site/")).length, 13, "the thirteen files of the site set");
ok("web/kappa/ holds SI's κ code unchanged, by the SHA-256 SOURCE.md names");

// Blocks holohub.io holds today still read: a change to the block code that cannot read them would lose every model.
const kept = JSON.parse(await readFile(new URL("./held.json", import.meta.url), "utf8"));
const keptBlock = (cid) => (kept.blocks[cid] ? new Uint8Array(Buffer.from(kept.blocks[cid], "base64")) : null);
const keptReader = openReader({ providers: [{ name: "kept", kind: "blocks", one: async (cid) => keptBlock(cid), many: async (_file, entries) => entries.map((e) => keptBlock(e.cid)) }], cache: { get: async () => null, put: async () => {} } });
const keptRev = await keptReader.revision(kept.pin.revision, { repo: kept.pin.repo, commit: kept.pin.commit });
const keptParts = []; for await (const piece of keptReader.bytes(keptRev.files.find((f) => f.path === kept.path))) keptParts.push(piece);
assert.equal(createHash("sha256").update(Buffer.concat(keptParts)).digest("hex"), kept.sha256, "a file of a revision the hub holds reads from its recorded blocks");
ok("a revision holohub.io holds today reads from its recorded blocks");

// The fast block writer is byte for byte SI's encoder, with and without a next link and at every length form.
const next = cidOfBlock(encode({ data: new Uint8Array([1, 2, 3]) }));
for (const n of [0, 1, 23, 24, 255, 256, 65535, 65536, PAYLOAD]) {
  const data = new Uint8Array(n).map((_, i) => i * 7);
  assert.deepEqual(blockOf(data), encode({ data }));
  assert.deepEqual(blockOf(data, next), encode({ data, next: new Link(next) }));
}
ok("blockOf writes exactly the canonical block kappa-blocks.mjs encodes");

// A block cut from a larger buffer at any byte offset, as a CAR file or a stream chunk gives it, decodes as itself.
for (const shift of [0, 1, 2, 3, 5]) {
  const block = blockOf(new Uint8Array(4099).map((_, i) => i), next), carried = new Uint8Array(block.length + shift + 3);
  carried.set(block, shift);
  assert.deepEqual(decode(carried.subarray(shift, shift + block.length)).data, decode(block).data, `a block at offset ${shift}`);
}
ok("a block at any byte offset of a larger buffer decodes");

const hub = await fakeHub();
const store = new Map();
const put = async (cid, b) => { assert.equal(cidOfBlock(b), cid, "every block is stored under its own CID"); store.set(cid, b); };
try {
  const done = await packRevision({ repo: REPO, hub: hub.url, put });
  assert.equal(done.commit, COMMIT);
  assert.equal(done.files, Object.keys(FILES).length);
  const get = async (cid) => store.get(cid) ?? assert.fail(`missing ${cid}`);
  const rev = decode(await fromBlocks(done.revision, get));
  assert.equal(rev.kind, REVISION); assert.equal(rev.repo, REPO); assert.equal(rev.commit, COMMIT);
  assert.deepEqual(rev.files.map((f) => f.path), Object.keys(FILES).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  ok("the descriptor is a chain named by its chain CID, files in UTF-8 path order");

  for (const f of rev.files) {
    const bytes = FILES[f.path];
    assert.equal(f.size, bytes.length);
    assert.equal(f.kappa.cid, kappaOf(bytes), `${f.path}: κ is the raw BLAKE3 CID of the plain bytes`);
    assert.ok(f.kappa.cid.startsWith("bafkr4i") && f.blocks.cid.startsWith("bafyr4i"));
    assert.notEqual(f.kappa.cid, f.blocks.cid, "κ is not the chain");
    const list = await blocksOf(f.blocks.cid, get);
    assert.equal(list.size, bytes.length);
    assert.ok(list.blocks.every((e) => e.size <= PAYLOAD));
    assert.deepEqual(Buffer.from(await fromTree(f.blocks.cid, get)), bytes, `${f.path}: the chain is the file`);
    if (f.path === "model.safetensors") {
      assert.equal(f.sha256, createHash("sha256").update(bytes).digest("hex"));
      assert.notEqual(f.gitOid, createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"), "an LFS file's git id is its pointer's, not its bytes'");
      assert.ok(list.blocks.length > 10);
      for (const [name, [dtype, shape, s, e]] of Object.entries(f.tensors)) {
        assert.equal(dtype, "U8"); assert.equal(e - s, shape[0], name);
      }
      assert.deepEqual(f.tensors, tensorsOf(new Uint8Array(bytes)));
    } else {
      assert.equal(f.sha256, undefined, `${f.path}: a file Hugging Face keeps in git has no SHA-256 fact`);
      assert.equal(f.gitOid, createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"));
    }
  }
  ok("each file keeps κ, its chain, its git blob id and its SHA-256 as separate facts; tensors name their byte spans");
} finally { await hub.close(); }

// Bytes that are not Hugging Face's are refused, for a git file and for an LFS file, and nothing describes them.
for (const path of ["config.json", "model.safetensors"]) {
  const wrong = Buffer.from(FILES[path]); wrong[wrong.length >> 1] ^= 1;
  const bad = await fakeHub({ served: { ...FILES, [path]: wrong } });
  let wrote = 0;
  try {
    await assert.rejects(packRevision({ repo: REPO, hub: bad.url, put: async () => { wrote += 1; } }),
      (e) => e instanceof ContainersError && e.code === "pack.bytes" && e.message.includes(path));
    // The descriptor is written last, so a refused revision leaves no descriptor: at most the blocks of files before it.
    const before = Object.keys(FILES).sort().filter((p) => p < path).reduce((n, p) => n + Math.max(1, Math.ceil(FILES[p].length / PAYLOAD)) + 1, 0);
    assert.ok(wrote <= before, `${path}: only blocks of files checked before it were written`);
  } finally { await bad.close(); }
}
ok("bytes that are not the LFS SHA-256 or git blob Hugging Face names are refused, naming the file");

const strHub = await fakeHub({ served: { ...FILES, "model.safetensors": Buffer.from(FILES["model.safetensors"]).fill(7, 5_000, 5_001) } });
try {
  await assert.rejects(packRevision({ repo: REPO, hub: strHub.url, put: async () => {}, inMemory: 100_000 }), (e) => e.code === "pack.bytes");
} finally { await strHub.close(); }
ok("a streamed file that is not Hugging Face's bytes is refused on its first pass");

// A file over the in-memory size is streamed: checked forward, chained from its end in ranges. The descriptor is the
// same, block for block, as the one packed in memory.
const streamed = await fakeHub(); const sstore = new Map();
let first;
try {
  first = await packRevision({ repo: REPO, hub: streamed.url, put: async (c, b) => sstore.set(c, b), inMemory: 100_000 });
  assert.ok(streamed.asked.length > 0);
} finally { await streamed.close(); }
const again = await fakeHub(); let inMem;
try { inMem = await packRevision({ repo: REPO, hub: again.url, put: async () => {}, inMemory: 1e12 }); } finally { await again.close(); }
assert.equal(first.revision, inMem.revision, "a streamed revision is named exactly as one packed in memory");
for (const [cid] of store) assert.ok(sstore.has(cid), "every block packed in memory is written when streamed");
ok("a file over the in-memory size is streamed, and gives the same descriptor and blocks as one held whole");

// A host whose ranged bytes differ from the bytes it served whole: the pieces do not fold to the checked κ, so the
// file is refused and no descriptor names it.
const wrongRange = Buffer.from(FILES["model.safetensors"]); wrongRange[wrongRange.length - 10] ^= 1;
const twofaced = await fakeHub({ ranges: { ...FILES, "model.safetensors": wrongRange } });
try {
  await assert.rejects(packRevision({ repo: REPO, hub: twofaced.url, put: async () => {}, inMemory: 100_000 }),
    (e) => e instanceof ContainersError && e.code === "pack.bytes" && e.message.includes("model.safetensors"));
} finally { await twofaced.close(); }
ok("a streamed file whose ranged bytes are not the bytes checked whole is refused as pack.bytes");

// --lists-only writes the descriptor and the list nodes, not the data blocks.
const lean = await fakeHub(); const lists = new Map();
try {
  const done = await packRevision({ repo: REPO, hub: lean.url, put: async (c, b) => lists.set(c, b), listsOnly: true });
  const rev = decode(await fromBlocks(done.revision, async (c) => lists.get(c)));
  for (const f of rev.files) {
    const list = await blocksOf(f.blocks.cid, async (c) => lists.get(c));
    for (const e of list.blocks) assert.ok(!lists.has(e.cid), `${f.path}: data block ${e.cid} was written`);
  }
  assert.ok(lists.size < store.size);
} finally { await lean.close(); }
ok("--lists-only writes the descriptor and every block list, and no data block");
console.log("HK-74: passed");
