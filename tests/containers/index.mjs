// A record of the signed index names its revision descriptor only when the descriptor is the record's own repository
// and commit (HK-87).
//
//   node tests/containers/index.mjs
import assert from "node:assert/strict";
import { packRevision } from "../../tools/containers-pack.mjs";
import { pinsOf, revisionsFrom } from "../../tools/containers-index.mjs";
import { cidOfBlock } from "../../web/containers.mjs";
import { COMMIT, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const hub = await fakeHub();
const blocks = new Map();
let packed;
try {
  packed = await packRevision({ repo: REPO, hub: hub.url, listsOnly: true, put: async (cid, b) => { blocks.set(cid, b); } });
} finally { await hub.close(); }
const holds = await holder(blocks, "honest");
try {
  const nobody = cidOfBlock(new TextEncoder().encode("a block no one holds"));
  const pins = {
    [REPO]: { repo: REPO, commit: COMMIT, revision: packed.revision },
    "test-org/borrowed": { repo: "test-org/borrowed", commit: COMMIT, revision: packed.revision },
    "test-org/unread": { repo: "test-org/unread", commit: COMMIT, revision: nobody },
  };
  const said = [];
  const withRevision = revisionsFrom({ pins, base: holds.url, log: (m) => said.push(m) });

  const ours = await withRevision({ repo: REPO, revision: COMMIT });
  assert.deepEqual(ours.containers, { revision: packed.revision });
  ok("a record names the descriptor pinned for its commit, once the descriptor is read as its repository and commit");

  const moved = await withRevision({ repo: REPO, revision: "f".repeat(40), containers: { revision: "bafyr4istale" } });
  assert.equal(moved.containers, undefined);
  ok("a record whose commit is not the pinned one names no descriptor, and loses one it named before");

  const borrowed = await withRevision({ repo: "test-org/borrowed", revision: COMMIT });
  assert.equal(borrowed.containers, undefined);
  assert.ok(said.some((m) => m.includes("test-org/borrowed") && m.includes("not this record")));
  ok("a pin naming another repository's descriptor is left out of the record, and said");

  const unread = await withRevision({ repo: "test-org/unread", revision: COMMIT });
  assert.equal(unread.containers, undefined);
  assert.ok(said.some((m) => m.includes("test-org/unread") && m.includes("could not be read")));
  ok("a pin whose descriptor no one serves is left out of the record, and said");

  assert.deepEqual(await pinsOf({ url: "http://127.0.0.1:1/_hologram/containers" }), {});
  ok("a build that cannot reach the pins indexes every record without a descriptor");
} finally { await holds.close(); }
console.log("HK-87: passed");
