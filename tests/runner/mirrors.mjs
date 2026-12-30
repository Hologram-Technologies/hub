// The local runner reads the hub from any of its mirrors (HK-118).
//
//   node tests/runner/mirrors.mjs
//
// Three mirrors served from memory: the first cannot be reached, the second does not hold every file, the third
// holds all. Each read is answered by the first mirror that holds the path; a URL outside the hub is not touched.
import assert from "node:assert/strict";
import { MIRRORS, mirrored, mirrorsFrom } from "../../runner/mirrors.mjs";

const ok = (text) => console.log(`ok - ${text}`);
const mirrors = ["https://down.test/", "https://partial.test/hub/", "https://whole.test/"];
const held = {
  "https://partial.test/hub/": { "data/index/root.json": "partial root" },
  "https://whole.test/": { "data/index/root.json": "whole root", "data/manifests/a.json": "manifest", "app/app.holo": "holo" },
};
const asked = [];
const fake = async (url) => {
  asked.push(url);
  if (url.startsWith("https://down.test/")) throw new TypeError("fetch failed");
  if (url.startsWith("https://huggingface.co/")) return new Response("hf");
  const base = Object.keys(held).find((b) => url.startsWith(b));
  const body = base && held[base][url.slice(base.length)];
  return body ? new Response(body) : new Response("not here", { status: 404 });
};
const fetchHub = mirrored(mirrors, fake);

assert.equal(await (await fetchHub("https://down.test/data/index/root.json")).text(), "partial root");
assert.deepEqual(asked, ["https://down.test/data/index/root.json", "https://partial.test/hub/data/index/root.json"]);
ok("a mirror that cannot be reached is passed over, and the next that holds the path answers");

asked.length = 0;
assert.equal(await (await fetchHub("https://down.test/data/manifests/a.json")).text(), "manifest");
assert.equal(asked.length, 3);
ok("a mirror that does not hold a path (404) is passed over too");

assert.equal((await fetchHub("https://down.test/data/missing.json")).status, 404);
ok("a path no mirror holds is that 404, not an error");

asked.length = 0;
assert.equal(await (await fetchHub("https://huggingface.co/api/models/gpt2")).text(), "hf");
assert.deepEqual(asked, ["https://huggingface.co/api/models/gpt2"]);
ok("a URL outside the hub is fetched once, as asked");

await assert.rejects(mirrored(["https://down.test/"], fake)("https://down.test/x"), TypeError);
const controller = new AbortController();
controller.abort();
let tried = 0;
await assert.rejects(mirrored(mirrors, async () => { tried += 1; throw new DOMException("aborted", "AbortError"); })("https://down.test/x", { signal: controller.signal }));
assert.equal(tried, 1, "a request the caller cancelled is not sent to the next mirror");
ok("with every mirror down the failure is thrown, and a cancelled request stops at once");

assert.deepEqual(mirrorsFrom(undefined), MIRRORS);
assert.deepEqual(mirrorsFrom("https://a.test, https://b.test/hub"), ["https://a.test/", "https://b.test/hub/"]);
assert.throws(() => mirrorsFrom("ftp://x"), { code: "mirror.url" });
assert.ok(MIRRORS.includes("https://holohub.io/") && MIRRORS.some((m) => m.includes("github.io")), "holohub.io and the Pages mirror by default");
ok("the mirrors are holohub.io and the GitHub Pages mirror unless others are named, each an http(s) base");
console.log("HK-118: passed");
