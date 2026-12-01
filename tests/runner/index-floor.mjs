// HK-61: an older, validly signed index is refused.
//
//   node tests/runner/index-floor.mjs <holo url> [<published index url>]
//
// Only the current signed root is published, so an older one cannot be
// fetched to replay. The same refusal is reached from the other side: the
// runner is told it already accepted a root signed one second after the
// published one, and must then refuse the published one, whose signature is
// valid, as older.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../runner/local.mjs";

const [holo, published = "https://hologram-technologies.github.io/hub/data/index/"] = process.argv.slice(2);
if (!holo) {
  console.error("usage: node tests/runner/index-floor.mjs <holo url> [<published index url>]");
  process.exit(64);
}
let checks = 0;
const ok = (what) => { checks += 1; console.log(`  ok  ${what}`); };
const work = await mkdtemp(join(tmpdir(), "hub-index-floor-"));
const cacheDir = join(work, "cache");
const floorFile = join(cacheDir, "index-floor.json");
const settle = () => new Promise((r) => setTimeout(r, 200));

// A runner that has accepted nothing accepts the published root, and keeps
// when the log took its signature.
let ready = await start({ holo, index: published, cacheDir });
assert.match(ready.index, /^\d+ models$/, `the published index must be accepted: ${ready.index}`);
await settle();
const { signedAt } = JSON.parse(await readFile(floorFile, "utf8"));
assert.ok(Number.isInteger(signedAt) && signedAt > 1_700_000_000, `the floor must be a log time in seconds: ${signedAt}`);
ok(`the published root is accepted, signed at ${new Date(signedAt * 1000).toISOString()}, and kept as the floor`);

// The same root again, after a restart: not older, so accepted.
ready = await start({ holo, index: published, cacheDir });
assert.match(ready.index, /^\d+ models$/, `the same root must be accepted after a restart: ${ready.index}`);
ok("the same root is accepted again after a restart");

// A runner that already accepted a root signed one second later: the
// published root is now older, and refused although its signature holds.
await writeFile(floorFile, JSON.stringify({ signedAt: signedAt + 1 }));
ready = await start({ holo, index: published, cacheDir });
assert.equal(ready.index, `refused (the index root was signed at ${signedAt}, before the one already accepted (${signedAt + 1}))`);
ok(`a validly signed root older than the floor is refused: ${ready.index}`);

await rm(work, { recursive: true, force: true });
console.log(`tests/runner/index-floor: ${checks} checks passed`);
process.exit(0);
