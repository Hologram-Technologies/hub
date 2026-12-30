// The hub's ledger records only claims and signed releases the hub's own
// checks accept, and a release only once its bytes are on IPFS, every file
// the size and BLAKE3 its signed root names (HK-71).
//
//   node tests/publish/ledger.mjs
//
// Runs against a real IPFS node, the image the server runs, in a container
// this test starts and removes. A software passkey makes real WebAuthn
// assertions. Hugging Face's list and the registry's revocations are stood in
// for, since what they answer is the input under test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { webcrypto as crypto } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused, createLedger } from "../../deploy/publish/ledger.mjs";
import { originsOf } from "../../frame/panels.mjs";
import { blake3Hex, blake3Stream } from "../../tools/blake3.mjs";
import { claimMessage, releaseMessage, releaseName } from "../../web/release.mjs";

const KUBO = "ipfs/kubo@sha256:b293923d66e490e70ced64df42ea7a6cf7eac2740e3fb29101df18070fa7be48";
const NAME = `ledger-test-${process.pid}`;
const ok = (what) => console.log(`  ok  ${what}`);
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
const sha = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof bytes === "string" ? enc.encode(bytes) : bytes));
const ACCOUNTS = "https://id.uor.foundation";
const origins = originsOf(ACCOUNTS);
const hash = async (bytes) => blake3Hex(bytes);

function der(raw) {
  const int = (bytes) => {
    const b = [...bytes];
    while (b.length > 1 && b[0] === 0) b.shift();
    if (b[0] & 0x80) b.unshift(0);
    return [0x02, b.length, ...b];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}
async function passkey() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const key = b64u(await sha(spki));
  return { keys, key, records: [{ spec: "prism/identity/key/1", key, account: key, credential: b64u(crypto.getRandomValues(new Uint8Array(16))), alg: -7, spki: b64u(spki), origin: ACCOUNTS, created: 0, binding: null }] };
}
async function sign(pk, message) {
  const clientDataJSON = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: b64u(await sha(message)), origin: ACCOUNTS, crossOrigin: false }));
  const authenticatorData = new Uint8Array([...(await sha("id.uor.foundation")), 0x05, 0, 0, 0, 0]);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pk.keys.privateKey, new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))])));
  return { credential: pk.records[0].credential, clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(der(raw)) };
}
const claimOf = async (pk, namespace) => ({ namespace, account: pk.key, assertion: await sign(pk, claimMessage(namespace, pk.key)), records: pk.records });
const releaseOf = async (pk, root) => ({ root, assertion: await sign(pk, releaseMessage(root.repo, await releaseName(root, hash))), records: pk.records });

docker("run", "-d", "--name", NAME, "-p", "127.0.0.1::5001", KUBO, "daemon", "--offline");
try {
  const api = `http://${docker("port", NAME, "5001/tcp").split("\n")[0]}`;
  for (let i = 0; ; i++) {
    try { await fetch(`${api}/api/v0/id`, { method: "POST" }); break; } catch { if (i > 60) throw new Error("the node did not start"); }
    await new Promise((go) => setTimeout(go, 1000));
  }
  const work = await mkdtemp(join(tmpdir(), "ledger-"));
  // A model directory on IPFS, as a publisher adds it.
  let dirs = 0;
  async function onIpfs(files) {
    const dir = join(work, `model-${++dirs}`);
    for (const [path, body] of Object.entries(files)) {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), body);
    }
    docker("cp", dir, `${NAME}:/m${dirs}`);
    return docker("exec", NAME, "ipfs", "add", "-r", "-Q", "--pin=false", "--cid-version=1", "--raw-leaves=true", `/m${dirs}`);
  }
  const rootOf = (repo, files) => ({ repo, revision: "1", files: Object.entries(files).map(([path, body]) => ({ path, size: enc.encode(body).length, blake3: blake3Hex(enc.encode(body)) })) });
  const pinned = (cid) => docker("exec", NAME, "ipfs", "pin", "ls", "--type=recursive", "-q").split("\n").includes(cid);

  const listedOnHf = new Set(["openai-community"]);
  const revoked = new Map();
  let hfDown = false;
  let maxReleaseMB = 2048;
  const ledgerPath = join(work, "ledger.json");
  const make = () => createLedger({
    api, statePath: ledgerPath, origins, hash, stream: blake3Stream,
    listed: async (ns) => { if (hfDown) throw new Error("unreachable"); return listedOnHf.has(ns.toLowerCase()); },
    revokedOf: async (account) => revoked.get(account) ?? [],
    freeMB: async () => 10_000, maxReleaseMB,
  });
  let ledger = make();
  const refusedWith = (promise, text) => assert.rejects(promise, (e) => e instanceof Refused && e.message.includes(text));

  const alice = await passkey();
  const mallory = await passkey();

  // ---- claims
  assert.deepEqual(await ledger.claim(await claimOf(alice, "acme")), { recorded: true, namespace: "acme", account: alice.key });
  assert.deepEqual(await ledger.claim(await claimOf(alice, "acme")), { recorded: false, namespace: "acme", account: alice.key });
  ok("a signed claim on a free namespace is recorded once; the owner's own again changes nothing");
  await refusedWith(ledger.claim(await claimOf(mallory, "ACME")), "another account holds the namespace");
  ok("another account's claim on a held namespace is refused, whatever its case");
  await refusedWith(ledger.claim(await claimOf(mallory, "openai-community")), "Hugging Face lists the namespace");
  ok("a namespace Hugging Face lists cannot be claimed");
  hfDown = true;
  await refusedWith(ledger.claim(await claimOf(mallory, "fresh")), "could not be checked");
  hfDown = false;
  ok("when Hugging Face cannot be asked, the claim is refused, not guessed");
  const forged = await claimOf(mallory, "other");
  await refusedWith(ledger.claim({ ...forged, account: alice.key }), "the signature does not hold");
  ok("a claim signed by another account than it names is refused");

  // ---- releases
  const files = { "model.safetensors": "weights", "config.json": "{}" };
  const root = rootOf("acme/tiny", files);
  const cid = await onIpfs(files);
  await refusedWith(ledger.release(await releaseOf(alice, rootOf("nobody/tiny", files)), cid), "no account has claimed the namespace");
  await refusedWith(ledger.release(await releaseOf(mallory, root), cid), "the signing account does not own the namespace");
  ok("a release in an unclaimed namespace, or signed by someone who does not own it, is refused");

  const changed = await onIpfs({ "model.safetensors": "weightz", "config.json": "{}" });
  await refusedWith(ledger.release(await releaseOf(alice, root), changed), "model.safetensors is not the bytes the release names");
  assert.ok(!pinned(changed), "a refused directory is not kept");
  const extra = await onIpfs({ ...files, "extra.bin": "x" });
  await refusedWith(ledger.release(await releaseOf(alice, root), extra), "extra.bin is in the directory but not in the release");
  ok("a directory whose bytes are not the release's, or that holds more, is refused and not kept");

  revoked.set(alice.key, [alice.key]);
  await refusedWith(ledger.release(await releaseOf(alice, root), cid), "the signing key is revoked");
  revoked.clear();
  ok("a release signed by a revoked key is refused");

  maxReleaseMB = 0;
  ledger = make();
  await refusedWith(ledger.release(await releaseOf(alice, root), cid), "past the 0 MB this hub holds");
  maxReleaseMB = 2048;
  ledger = make();
  ok("a release past the size the hub holds is refused before anything is fetched");

  const recorded = await ledger.release(await releaseOf(alice, root), cid);
  assert.deepEqual([recorded.recorded, recorded.repo, recorded.account, recorded.cid], [true, "acme/tiny", alice.key, cid]);
  assert.ok(pinned(cid), "the recorded release's bytes are kept");
  assert.equal((await ledger.release(await releaseOf(alice, root), cid)).recorded, false);
  ok("the owner's signed release whose every file is on IPFS as named is recorded, its bytes pinned, and recorded once");

  await refusedWith(ledger.release(await releaseOf(alice, rootOf("acme/other", { ...files, "config.json": "[]" })), cid), "config.json is not the bytes the release names");
  assert.ok(pinned(cid), "a refused release leaves stored files alone");
  ok("a refused release leaves stored files alone");

  // ---- what anyone reads back
  const entries = JSON.parse(await readFile(ledgerPath, "utf8"));
  assert.equal(entries.format, "hologram.hub.ledger/1");
  assert.deepEqual(entries.claims.map((c) => [c.namespace, c.account]), [["acme", alice.key]]);
  assert.deepEqual(entries.releases.map((r) => [r.repo, r.name, r.cid]), [["acme/tiny", await releaseName(root, hash), cid]]);
  assert.ok(entries.releases[0].assertion && entries.releases[0].records && entries.claims[0].claim.assertion, "every entry carries its signature, to be checked again");
  ok("the ledger holds each entry with its signature, in the order it was recorded");
} finally {
  try { docker("rm", "-f", NAME); } catch {}
}
