// A publisher addresses a local model, signs its release and claims its
// namespace with a Prism passkey (HK-69), end to end.
//
//   node tests/publish/release-cli.mjs
//
// The sign-in page is this repository's (identity/dev.mjs, with an in-memory
// registry); the passkey is Chromium's virtual authenticator holding a key
// whose record the registry has. Everything between them is the real code:
// the command's signing page, the sign-in page's sign mode, and the hub's checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { webcrypto as crypto } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { originsOf } from "../../frame/panels.mjs";
import { start } from "../../identity/dev.mjs";
import { blake3Hex } from "../../tools/blake3.mjs";
import { SIGNED_CLAIM, SIGNED_RELEASE, rootOf, signClaim, signRelease } from "../../tools/release.mjs";
import { ANSWER, releaseName, verifyClaim, verifyRelease } from "../../web/release.mjs";

const ok = (what) => console.log(`  ok  ${what}`);
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const hash = async (bytes) => blake3Hex(bytes);
const tool = fileURLToPath(new URL("../../tools/release.mjs", import.meta.url));

const running = await start({ idPort: 8794, appPort: 8795 });
const origins = originsOf(running.accounts);
const { chromium } = await import("playwright");
const browser = await chromium.launch({ args: ["--disable-site-isolation-trials", "--disable-features=IsolateOrigins,site-per-process"] });
try {
  // A passkey: its record in the registry, its private key in the authenticator.
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const id = crypto.getRandomValues(new Uint8Array(16));
  const account = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", spki)));
  running.records.set(b64u(id), { spec: "prism/identity/key/1", key: account, account, credential: b64u(id), alg: -7, spki: b64u(spki), origin: running.accounts, created: 0, binding: null });

  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await cdp.send("WebAuthn.addCredential", {
    authenticatorId,
    credential: { credentialId: b64(id), isResidentCredential: true, rpId: "localhost", privateKey: b64(pkcs8), userHandle: b64(crypto.getRandomValues(new Uint8Array(32))), signCount: 0 },
  });

  // ---- root: every file of a local model, named by BLAKE3
  const work = await mkdtemp(join(tmpdir(), "release-"));
  const dir = join(work, "tiny");
  await mkdir(join(dir, "tokenizer"), { recursive: true });
  await mkdir(join(dir, ".git"), { recursive: true });
  await writeFile(join(dir, "model.safetensors"), "weights");
  await writeFile(join(dir, "config.json"), "{}");
  await writeFile(join(dir, "tokenizer", "vocab.txt"), "a\nb\n");
  await writeFile(join(dir, ".git", "HEAD"), "ref: x");
  execFileSync(process.execPath, [tool, "root", dir, "acme/tiny", "1", "--out", join(work, "release.json")]);
  const root = JSON.parse(await readFile(join(work, "release.json"), "utf8"));
  assert.deepEqual(root.files.map((f) => f.path).sort(), ["config.json", "model.safetensors", "tokenizer/vocab.txt"]);
  assert.equal(root.files.find((f) => f.path === "model.safetensors").blake3, blake3Hex(new TextEncoder().encode("weights")));
  assert.deepEqual(await rootOf(dir, "acme/tiny", "1"), root);
  ok("root lists every file of a local model by path, size and BLAKE3, and leaves out .git");

  // ---- sign: the page, the passkey, and the command's own check
  const out = join(work, "release.signed.json");
  const signed = signRelease(root, { accounts: running.accounts, port: 8797, out });
  await page.goto("http://127.0.0.1:8797/");
  const card = page.frameLocator("#prism");
  await card.locator("#asked", { hasText: "127.0.0.1:8797 asks you to publish acme/tiny, release" }).waitFor({ timeout: 15000 });

  // Answers that are not the passkey's signature of this release are refused, and the page keeps waiting.
  const post = (body) => fetch("http://127.0.0.1:8797/result", { method: "POST", body: JSON.stringify(body) }).then((r) => r.status);
  assert.equal(await post({ message: "prism/identity/release/1\nacme/other\n" + "0".repeat(64) }), 400);
  assert.equal(await post({ message: `prism/identity/release/1\nacme/tiny\n${await releaseName(root, hash)}`, assertion: { credential: b64u(id), clientDataJSON: "e30", authenticatorData: "AA", signature: "AA" }, records: [] }), 400);
  ok("an answer for another statement, or one whose signature does not hold, is refused and nothing is written");

  await card.locator("#go:enabled").click();
  const written = await signed;
  assert.equal(written.format, SIGNED_RELEASE);
  assert.deepEqual(JSON.parse(await readFile(out, "utf8")), written);
  const v = await verifyRelease(written, { origins, hash, owners: new Map([["acme", account]]) });
  assert.deepEqual([v.answer, v.account, v.name], [ANSWER.accept, account, written.name]);
  ok("sign writes a release the hub's checks accept as published by the passkey's account");

  // ---- claim: the namespace, for the same account
  const claimOut = join(work, "claim.signed.json");
  const claimed = signClaim("acme", account, { accounts: running.accounts, port: 8798, out: claimOut });
  await page.goto("http://127.0.0.1:8798/");
  await page.frameLocator("#prism").locator("#asked", { hasText: "asks you to claim the namespace acme for your account." }).waitFor({ timeout: 15000 });
  await page.frameLocator("#prism").locator("#go:enabled").click();
  const claim = await claimed;
  assert.equal(claim.format, SIGNED_CLAIM);
  assert.equal((await verifyClaim(claim, { origins })).answer, ANSWER.claimAccept);
  ok("claim writes a namespace claim the hub's checks accept for that account");

  await assert.rejects(() => signClaim("acme", "not-an-account", { accounts: running.accounts, port: 8799, out: claimOut }), /is not a Prism account ID/);
  ok("a claim for something that is not an account is refused before anything is asked");
} finally {
  await browser.close();
  await running.close();
}
