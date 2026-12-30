// One list of routes for every reader (HK-112): web/routes.mjs is held to the kernel's hubRoute rule table on every
// case, and a reader given only a hub reads every file of a pinned revision with no holder at all.
//
//   node tests/containers/routes.mjs
//
// The hub, a gateway holder, a hostile holder and the router are this test's own, on loopback.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveContainers } from "../../runner/containers.mjs";
import { packRevision } from "../../tools/containers-pack.mjs";
import { RouteRefused, admit, findHolders, gatewayProvider, httpsOf, hubRoutes, routeDecision, routeFacts } from "../../web/routes.mjs";
import { COMMIT, FILES, REPO, fakeHub, holder, ok } from "./fixture.mjs";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

// 1. The rule, on every request.
const spec = JSON.parse(await readFile(new URL("../../app/tools/specs/hubRoute.json", import.meta.url), "utf8"));
assert.equal(spec.schema, "holospace/kernel-spec/1"); assert.equal(spec.word, "hubRoute");
const judge = (v) => (spec.rules.find((r) => r.when.every((w) => v[w.field] === w.value))?.then ?? spec.otherwise);
const product = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);
let n = 0;
for (const combo of product(spec.fields.map((f) => f.values))) {
  const v = Object.fromEntries(spec.fields.map((f, i) => [f.name, combo[i]]));
  assert.equal(routeDecision(v), judge(v), combo.join(" "));
  for (const p of spec.properties) if (p.when.every((w) => v[w.field] === w.value)) assert.equal(routeDecision(v) === p.then, p.kind === "always", `${p.id} on ${combo.join(" ")}`);
  n += 1;
}
for (const { request, response } of spec.examples) assert.equal(routeDecision(Object.fromEntries(spec.fields.map((f, i) => [f.name, request.split(" ")[i]]))), response);
ok(`hubRoute answers as its rule table on all ${n} requests and keeps its ${spec.properties.length} guarantees`);

// 2. The facts, read off an address.
const facts = (url, source = "found") => { const f = routeFacts(url, source); return `${f.origin} ${f.form} ${f.secret}`; };
for (const [url, want] of [
  ["https://holohub.io/_hologram/containers", "found https none"], ["https://gateway.example.org:8443/x/", "found https none"],
  ["https://8.8.8.8", "found https none"], ["https://[2606:4700::1111]", "found https none"],
  ["http://127.0.0.1:8791", "inward loopback none"], ["http://localhost:8791", "inward loopback none"], ["http://[::1]:8791", "inward loopback none"],
  ["https://127.0.0.1", "inward https none"], ["https://localhost", "inward https none"],
  ["https://10.0.0.7", "inward https none"], ["https://172.16.9.1", "inward https none"], ["https://172.32.9.1", "found https none"],
  ["https://192.168.1.10", "inward https none"], ["https://169.254.169.254", "inward https none"], ["https://100.64.0.1", "inward https none"],
  ["https://0.0.0.0", "inward https none"], ["https://[fd00::1]", "inward https none"], ["https://[fe80::1]", "inward https none"],
  ["https://[::ffff:10.0.0.1]", "inward https none"], ["https://printer", "inward https none"], ["https://nas.local", "inward https none"],
  ["https://db.internal", "inward https none"], ["https://2130706433", "inward https none"], ["https://0x7f000001", "inward https none"],
  ["http://holohub.io", "found other none"], ["http://10.0.0.7:8080", "inward other none"], ["ftp://holohub.io/x", "found other none"],
  ["file:///etc/passwd", "inward other none"], ["not a url", "inward other none"], ["", "inward other none"],
  ["https://user:pw@holohub.io", "found https carried"], ["https://holohub.io/?token=1", "found https carried"], ["https://holohub.io/#k", "found https carried"],
]) assert.equal(facts(url), want, url);
assert.deepEqual(routeFacts("http://127.0.0.1:8791", "listed"), { origin: "listed", form: "loopback", secret: "none" });
assert.deepEqual(routeFacts("https://10.0.0.7", "listed"), { origin: "listed", form: "https", secret: "none" });
ok("the facts of a route are read off its address: its form, whether a found one points inward, and whether it carries a secret");

// 3. The one order, and what a router's answer may add.
{
  const routes = [{ kind: "range", url: "https://hub.example" }, { kind: "blocks", url: "https://hub.example/_hologram/containers/" }, { kind: "device", url: "http://127.0.0.1:8791" },
    { kind: "blocks", url: "http://hub.example/plain" }, { kind: "gateway", url: "https://key@gw.example" }];
  const found = ["https://gw.example", "https://gw.example/", "http://127.0.0.1:9000", "https://192.168.1.5", "https://10.1.1.1:8443", "https://[::1]", "http://gw.example", "https://hub.example/_hologram/containers"];
  const { used, refused } = admit({ routes, found });
  assert.deepEqual(used.map((r) => `${r.kind} ${r.url} ${r.source}`), [
    "device http://127.0.0.1:8791 listed", "blocks https://hub.example/_hologram/containers listed", "gateway https://gw.example found", "range https://hub.example listed"]);
  assert.deepEqual(refused.map((r) => r.url).sort(), ["http://127.0.0.1:9000", "http://gw.example", "http://hub.example/plain", "https://10.1.1.1:8443", "https://192.168.1.5", "https://[::1]", "https://key@gw.example"].sort());
  assert.throws(() => admit({ routes: [{ kind: "torrent", url: "https://x.example" }] }), (e) => e instanceof RouteRefused && e.code === "route.kind");
  assert.deepEqual(hubRoutes("https://holohub.io"), [{ kind: "blocks", url: "https://holohub.io/_hologram/containers" }, { kind: "range", url: "https://holohub.io" }]);
  assert.equal(httpsOf("/dns4/gw.example/tcp/443/https"), "https://gw.example");
  assert.equal(httpsOf("/dns/gw.example/tcp/8443/tls/http"), "https://gw.example:8443");
  assert.equal(httpsOf("/ip6/2606:4700::1111/tcp/443/https"), "https://[2606:4700::1111]");
  for (const not of ["/ip4/1.2.3.4/tcp/4001", "/ip4/1.2.3.4/udp/4001/quic-v1", "/dns4/gw.example/tcp/80/http", "/dns4/a@b/tcp/443/https", "/dns4/gw.example/tcp/99999/https", "", null]) assert.equal(httpsOf(not), null, String(not));
  ok("routes are used in one order: the device, the hub's holder, found holders, plain hosts; a found route to this machine or a private network is refused");
}

// 4. Asking a router who provides a CID.
const CID = "bafyr4ia6spmzca5cmdyw5ug26bzeh7o6lehm6dgqqxcadgq3lh4ck7meqe";
{
  const asked = [];
  const router = (status, body) => async (url, init) => { asked.push({ url, init }); return new Response(typeof body === "string" ? body : JSON.stringify(body), { status }); };
  const peers = { Providers: [
    { Schema: "peer", ID: "a", Protocols: ["transport-ipfs-gateway-http"], Addrs: ["/dns4/gw.example/tcp/443/https", "/ip4/1.2.3.4/tcp/4001"] },
    { Schema: "peer", ID: "b", Protocols: ["transport-bitswap"], Addrs: ["/ip4/1.2.3.4/tcp/4001"] },
    { Schema: "peer", ID: "c", Addrs: ["/dns4/quiet.example/tcp/443/https"] },
    { Schema: "peer", ID: "d", Protocols: ["transport-ipfs-gateway-http"], Addrs: ["/ip4/10.0.0.9/tcp/443/https", "/dns4/gw.example/tcp/443/https"] },
    { Schema: "bitswap", ID: "e", Protocols: ["transport-ipfs-gateway-http"], Addrs: ["/dns4/old.example/tcp/443/https"] }, null, "text"] };
  const got = await findHolders({ router: "https://router.example/", cid: CID, fetchImpl: router(200, peers) });
  assert.deepEqual(got, { holders: ["https://gw.example", "https://quiet.example"], other: 4, answered: true }, "the lookup lists only whom hubRoute would let the reader ask");
  assert.deepEqual(admit({ found: got.holders }).used.map((r) => r.url), ["https://gw.example", "https://quiet.example"], "and hubRoute refuses the private one");
  assert.equal(asked[0].url, `https://router.example/routing/v1/providers/${CID}`);
  assert.equal(asked[0].init.credentials, "omit", "the router is asked without credentials");
  assert.deepEqual(await findHolders({ router: "https://router.example", cid: CID, fetchImpl: router(404, "") }), { holders: [], other: 0, answered: true });
  for (const fetchImpl of [router(500, ""), router(200, "not json"), router(200, { Providers: "x" }).bind(null), async () => { throw new Error("down"); },
    (_u, init) => new Promise((_ok, no) => { const alive = setInterval(() => {}, 1000); init.signal.addEventListener("abort", () => { clearInterval(alive); no(new Error("timed out")); }); })]) {
    const r = await findHolders({ router: "https://router.example", cid: CID, fetchImpl, ms: 60 });
    assert.deepEqual(r.holders, [], "a router that fails, lies or hangs gives no holders, and never an error");
  }
  let touched = 0; const count = async () => { touched += 1; return new Response("{}"); };
  for (const bad of [{ router: "http://router.example", cid: CID }, { router: "https://k@router.example", cid: CID }, { router: "https://router.example", cid: "../../etc" }, { router: "https://router.example", cid: undefined }])
    assert.deepEqual((await findHolders({ ...bad, fetchImpl: count })).holders, []);
  assert.equal(touched, 0, "a router hubRoute refuses, or a CID that is not one, is never asked");
  ok("a router's answer for a CID is a list of whom to ask; a router that fails, lies or hangs gives none");
}

// 5. A reader given only a hub reads a pinned revision; a found holder is used, and a hostile one costs nothing but time.
const packed = await fakeHub(); const all = new Map();
const done = await packRevision({ repo: REPO, hub: packed.url, put: async (c, b) => all.set(c, b) });
const lists = new Map(); await packRevision({ repo: REPO, hub: packed.url, listsOnly: true, put: async (c, b) => lists.set(c, b) });
await packed.close();
const dir = await mkdtemp(join(tmpdir(), "containers-routes-"));
const closing = [];
try {
  // The hub as holohub.io is: a block holder with descriptors and lists only, and a plain host of the files' bytes.
  const hubBlocks = await holder(lists, "honest"); closing.push(hubBlocks.close);
  const host = await fakeHub(); closing.push(host.close);
  const pin = { repo: REPO, commit: COMMIT, revision: done.revision };
  const read = async (runner) => { for (const [path, bytes] of Object.entries(FILES)) {
    const r = await fetch(`http://127.0.0.1:${runner.port}/${REPO}/resolve/main/${path}`); assert.equal(r.status, 200, path);
    assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(bytes), path); } };

  const plain = await serveContainers({ pins: [pin], providers: [`blocks:${hubBlocks.url}`, `range:${host.url}`], cacheDir: join(dir, "a") }); closing.push(plain.close);
  await read(plain);
  ok("with no holder of its data anywhere, every file of a pinned revision reads: lists from the hub's holder, bytes from a plain host, each block checked");

  // A gateway holder with every block, listed: the bytes come from it one block a request, and the host is not asked.
  const gw = await holder(all, "honest"); closing.push(gw.close);
  const quiet = await fakeHub(); closing.push(quiet.close);
  const viaGateway = await serveContainers({ pins: [pin], providers: [`gateway:${gw.url}`, `range:${quiet.url}`], cacheDir: join(dir, "b") }); closing.push(viaGateway.close);
  await read(viaGateway);
  assert.equal(quiet.asked.filter((p) => p.includes("/resolve/")).length, 0, "a holder with the blocks is asked before any plain host");
  const p = gatewayProvider("g", gw.url); assert.equal(await p.one("bafyr4iaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), null, "a block the gateway lacks is a miss, not an error");
  const before = hubBlocks.asked.one;
  const lacking = [..."abcde"].map((c) => ({ cid: `bafyr4i${c.repeat(52)}` }));
  assert.deepEqual(await gatewayProvider("h", hubBlocks.url).many(null, lacking), [null, null, null, null, null]);
  assert.equal(hubBlocks.asked.one - before, 1, "a holder without the first block of a run is asked once, not once a block");
  ok("a gateway holder is asked a block a request, before any plain host; one that lacks a run costs one request");

  // A hostile holder first in the list: its blocks are refused and the read still ends byte-exact.
  const liar = await holder(all, "forge"); closing.push(liar.close);
  const logged = [];
  const guarded = await serveContainers({ pins: [pin], providers: [`gateway:${liar.url}`, `blocks:${hubBlocks.url}`, `range:${host.url}`, "blocks:http://10.9.9.9:1", "range:https://k:s@host.example"], cacheDir: join(dir, "c"), log: (m) => logged.push(m) });
  closing.push(guarded.close);
  await read(guarded);
  assert.ok(logged.some((m) => /^refused .* from gateway/.test(m)), "the forged blocks were refused");
  assert.deepEqual(logged.filter((m) => m.startsWith("route refused")).sort(), ["route refused (listed): http://10.9.9.9:1", "route refused (listed): https://k:s@host.example"]);
  ok("a holder that forges every block is refused block by block and the files still read; a listed route hubRoute refuses is never asked");
  await assert.rejects(serveContainers({ pins: [pin], providers: ["torrent:https://x.example"], cacheDir: join(dir, "d") }), /a provider is/);

  // Routes that never answer, or start and stall, ahead of the good ones: each is cut off and the files still read.
  const silent = createServer(() => {}); await new Promise((go) => silent.listen(0, "127.0.0.1", go)); closing.push(() => { silent.closeAllConnections(); silent.close(); });
  const stall = createServer((_q, r) => { r.writeHead(200, { "content-length": "100000" }); r.write("x"); }); await new Promise((go) => stall.listen(0, "127.0.0.1", go)); closing.push(() => { stall.closeAllConnections(); stall.close(); });
  const at = (srv) => `http://127.0.0.1:${srv.address().port}`;
  const patient = await serveContainers({ pins: [pin], providers: [`gateway:${at(silent)}`, `blocks:${at(stall)}`, `blocks:${hubBlocks.url}`, `range:${at(stall)}`, `range:${host.url}`], limits: { first: 300, whole: 600 }, cacheDir: join(dir, "e") });
  closing.push(patient.close);
  const began = Date.now(); await read(patient);
  assert.ok(Date.now() - began < 30_000, "dead routes cost their time limit, not the read");
  const { timed } = await import("../../web/routes.mjs");
  let calls = 0; const never = timed((_u, init) => { calls += 1; return new Promise((_ok, no) => { const alive = setInterval(() => {}, 1000); init.signal.addEventListener("abort", () => { clearInterval(alive); no(new Error("cut")); }); }); }, { first: 50, whole: 100, rest: 5000 });
  await assert.rejects(never("https://dead.example/ipfs/x"), (e) => e.code === "route.silent");
  await assert.rejects(never("https://dead.example/ipfs/y"), (e) => e.code === "route.resting");
  assert.equal(calls, 1, "a route cut off for silence is not asked again for a while");
  ok("a route that never answers, or starts and stalls, is cut off at its time limit and the files still read");

  // A router that floods its answer with addresses hubRoute refuses cannot crowd a real holder out.
  const flood = { Providers: [...Array.from({ length: 500 }, (_, i) => ({ Schema: "peer", ID: `x${i}`, Addrs: [`/ip4/10.0.${i >> 8}.${i & 255}/tcp/443/https`, "/ip4/127.0.0.1/tcp/443/https"] })), { Schema: "peer", ID: "real", Addrs: ["/dns4/real.example/tcp/443/https"] }] };
  assert.deepEqual((await findHolders({ router: "https://router.example", cid: CID, fetchImpl: async () => new Response(JSON.stringify(flood)) })).holders, ["https://real.example"]);

  // A client that hangs up ends its read: the device is asked for nothing more on its behalf.
  const counted = await fakeHub(); closing.push(counted.close);
  const cut = await serveContainers({ pins: [pin], providers: [`blocks:${hubBlocks.url}`, `range:${counted.url}`], cacheDir: join(dir, "f") }); closing.push(cut.close);
  const gone = new AbortController();
  const first = await fetch(`http://127.0.0.1:${cut.port}/${REPO}/resolve/main/model.safetensors`, { signal: gone.signal }); await first.body.getReader().read(); gone.abort();
  await new Promise((go) => setTimeout(go, 300)); const after = counted.asked.length; await new Promise((go) => setTimeout(go, 500));
  assert.equal(counted.asked.length, after, "nothing more is fetched for a client that has gone");
  await read(cut);
  ok("a flooding router cannot crowd out a real holder, and a client that hangs up ends its read");
} finally {
  for (const close of closing.reverse()) await Promise.resolve(close()).catch(() => {});
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(0);
