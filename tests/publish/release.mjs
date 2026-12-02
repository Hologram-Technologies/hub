// Releases signed by their publisher (HK-65, HK-66, HK-67).
//
//   node tests/publish/release.mjs
//
// A software passkey stands in for a device's: it makes the same WebAuthn
// assertions, so every check of prism/identity/1 runs as it does for a real
// one. The checks themselves are the frame's (frame/panels.mjs).
import assert from "node:assert/strict";
import { webcrypto as crypto } from "node:crypto";
import { originsOf } from "../../frame/panels.mjs";
import { blake3Hex } from "../../tools/blake3.mjs";
import {
  ANSWER, ReleaseError, canonicalRoot, claimDecision, claimMessage, publishDecision, releaseMessage, releaseName, verifyClaim, verifyRelease,
} from "../../web/release.mjs";

const ok = (what) => console.log(`  ok  ${what}`);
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
  return { keys, spki: b64u(spki), key: b64u(await sha(spki)), credential: b64u(crypto.getRandomValues(new Uint8Array(16))) };
}
async function sign(pk, message, { origin = ACCOUNTS, rp = "id.uor.foundation" } = {}) {
  const clientDataJSON = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: b64u(await sha(message)), origin, crossOrigin: false }));
  const authenticatorData = new Uint8Array([...(await sha(rp)), 0x05, 0, 0, 0, 0]);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pk.keys.privateKey, new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))])));
  return { credential: pk.credential, clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(der(raw)) };
}
const recordOf = (pk, account = pk.key, binding = null) => ({ spec: "prism/identity/key/1", key: pk.key, account, credential: pk.credential, alg: -7, spki: pk.spki, origin: ACCOUNTS, created: 0, binding });

const f = (path, body) => ({ path, size: body.length, blake3: blake3Hex(enc.encode(body)) });
const root = { repo: "acme/tiny", revision: "1", files: [f("model.safetensors", "weights"), f("config.json", "{}"), f("README.md", "# tiny")] };

// ---- HK-65: the name is the BLAKE3 of one canonical root
const name = await releaseName(root, hash);
assert.match(name, /^[0-9a-f]{64}$/);
assert.equal(await releaseName({ ...root, files: [...root.files].reverse() }, hash), name);
assert.equal(new TextDecoder().decode(canonicalRoot(root)).indexOf("\"files\":[{\"path\":\"README.md\""), new TextDecoder().decode(canonicalRoot(root)).indexOf("\"files\""));
ok("a release's name does not depend on the order its files are given in");
for (const [what, changed] of [
  ["a file's bytes", { ...root, files: [f("model.safetensors", "weightz"), ...root.files.slice(1)] }],
  ["a file's path", { ...root, files: [{ ...root.files[0], path: "model2.safetensors" }, ...root.files.slice(1)] }],
  ["a file's size", { ...root, files: [{ ...root.files[0], size: 8 }, ...root.files.slice(1)] }],
  ["the revision", { ...root, revision: "2" }],
  ["the repository", { ...root, repo: "acme/tiny2" }],
  ["a file added", { ...root, files: [...root.files, f("extra.bin", "x")] }],
]) assert.notEqual(await releaseName(changed, hash), name, what);
ok("changing a file's bytes, path or size, the revision, the repository or the file list changes the name");
for (const [code, bad] of [
  ["repo", { ...root, repo: "acme" }],
  ["repo", { ...root, repo: "acme/tiny/x" }],
  ["path", { ...root, files: [{ ...root.files[0], path: "../escape" }] }],
  ["path", { ...root, files: [root.files[0], root.files[0]] }],
  ["blake3", { ...root, files: [{ ...root.files[0], blake3: "x" }] }],
  ["size", { ...root, files: [{ ...root.files[0], size: -1 }] }],
  ["files", { ...root, files: [] }],
]) assert.throws(() => canonicalRoot(bad), (e) => e instanceof ReleaseError && e.code === code, code);
ok("a malformed root has no name: a bad repository, path, duplicate, BLAKE3, size or empty list is refused by name");

// ---- HK-66: published only when signed, live, and the namespace's owner
const alice = await passkey();
const mallory = await passkey();
const records = [recordOf(alice)];
const owners = new Map([["acme", alice.key]]);
const signed = { root, assertion: await sign(alice, releaseMessage(root.repo, name)), records };
let v = await verifyRelease(signed, { origins, hash, owners });
assert.deepEqual([v.answer, v.account, v.name], [ANSWER.accept, alice.key, name]);
ok("a release its namespace's owner signed with a live passkey is published by that account");

v = await verifyRelease({ ...signed, root: { ...root, revision: "2" } }, { origins, hash, owners });
assert.equal(v.answer, ANSWER.forged);
ok("a signature over one release does not publish another: the changed root's name was never signed");

v = await verifyRelease({ root, assertion: await sign(mallory, releaseMessage(root.repo, name)), records: [recordOf(mallory)] }, { origins, hash, owners });
assert.deepEqual([v.answer, v.account], [ANSWER.notOwner, mallory.key]);
ok("a valid signature by an account that does not own the namespace is refused");

v = await verifyRelease({ ...signed, assertion: await sign(alice, releaseMessage(root.repo, name), { origin: "https://evil.example", rp: "evil.example" }) }, { origins, hash, owners });
assert.equal(v.answer, ANSWER.forged);
ok("a signature made on another site is refused");

v = await verifyRelease(signed, { origins, hash, owners, revoked: new Set([alice.key]) });
assert.equal(v.answer, ANSWER.revoked);
ok("a release signed by a revoked key is refused");

const phone = await passkey();
const bound = recordOf(phone, alice.key, await sign(alice, `prism/identity/bind/1\n${alice.key}\n${phone.key}`));
v = await verifyRelease({ root, assertion: await sign(phone, releaseMessage(root.repo, name)), records: [recordOf(alice), bound] }, { origins, hash, owners });
assert.deepEqual([v.answer, v.account], [ANSWER.accept, alice.key]);
ok("a second device the account bound publishes for the same account");

// ---- HK-67: a namespace is owned by the first signed claim, and never a listed one
const claim = async (pk, namespace, account = pk.key) => ({ namespace, account, assertion: await sign(pk, claimMessage(namespace, account)), records: [recordOf(pk)] });
let c = await verifyClaim(await claim(alice, "acme"), { origins });
assert.deepEqual([c.answer, c.account], [ANSWER.claimAccept, alice.key]);
ok("an unclaimed, unlisted namespace is claimed by the account that signed the claim");

c = await verifyClaim(await claim(mallory, "acme"), { origins, owners });
assert.equal(c.answer, ANSWER.claimTaken);
c = await verifyClaim(await claim(alice, "acme"), { origins, owners });
assert.equal(c.answer, ANSWER.claimAccept);
ok("the first recorded claim wins: another account's claim is refused, the owner's own again is accepted");

c = await verifyClaim(await claim(alice, "openai-community"), { origins, listed: new Set(["openai-community"]) });
assert.equal(c.answer, ANSWER.claimReserved);
ok("a namespace Hugging Face lists cannot be claimed");

c = await verifyClaim({ ...(await claim(mallory, "acme")), account: alice.key }, { origins });
assert.equal(c.answer, ANSWER.forged);
c = await verifyClaim(await claim(alice, "acme"), { origins, revoked: new Set([alice.key]) });
assert.equal(c.answer, ANSWER.forged);
ok("a claim signed by another account than it names, or by a revoked key, does not hold");

// ---- The kernel's rules, as transcribed, on every input
for (const h of [0, 1]) for (const l of [0, 1]) for (const o of [0, 1]) {
  assert.equal(publishDecision(h, l, o) === ANSWER.accept, h === 1 && l === 1 && o === 1);
  assert.equal(claimDecision(h, o, l) === ANSWER.claimAccept, h === 1 && o === 0 && l === 0);
}
ok("acceptance needs every condition, for every combination, as Lean proves of the model");
