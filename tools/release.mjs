// Publish a model as a release of your own, signed with your Prism passkey
// (HK-69, docs/releases.md).
//
//   node tools/release.mjs root <dir> <namespace>/<name> <revision> [--out release.json]
//   node tools/release.mjs sign <release.json> [--out release.signed.json]
//   node tools/release.mjs claim <namespace> <account> [--out claim.signed.json]
//
//   --accounts <url>  the PrismID sign-in page (default https://id.uor.foundation)
//   --port <n>        where the signing page listens on 127.0.0.1 (default 8796)
//
// `root` reads every file under <dir>, names each by the BLAKE3 of its bytes,
// and writes the release root and its name. Nothing leaves the machine.
//
// `sign` and `claim` serve one page on 127.0.0.1 and print its address. Opened
// in a browser, it holds the PrismID sign-in page, which shows what is asked
// and signs it with your passkey; the private key never leaves the device.
// The answer comes back here and is checked with the hub's own checks
// (web/release.mjs, frame/panels.mjs) before anything is written, so a file
// this writes is one any client will accept as signed by your account.
import { createReadStream } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { blake3Stream } from "./blake3.mjs";
import { canonicalRoot, claimMessage, releaseMessage, releaseName, releaseSigner } from "../web/release.mjs";
import { IdentityError, acceptRecord, originsOf, verifySigned } from "../frame/panels.mjs";

export const SIGNED_RELEASE = "hologram.hub.signed-release/1";
export const SIGNED_CLAIM = "hologram.hub.signed-claim/1";
const hash = async (bytes) => {
  const h = blake3Stream();
  h.update(bytes);
  return h.finish().blake3;
};

async function* walk(dir, at = dir) {
  for (const entry of await readdir(at, { withFileTypes: true })) {
    const path = join(at, entry.name);
    // The repository's own bookkeeping is not part of a model.
    if (entry.isDirectory() && (entry.name === ".git" || entry.name === ".hologram")) continue;
    if (entry.isDirectory()) yield* walk(dir, path);
    else if (entry.isFile()) yield path;
    else throw new Error(`${relative(dir, path)} is neither a file nor a directory`);
  }
}

// The release root of a directory: every file, by path, size and BLAKE3.
export async function rootOf(dir, repo, revision) {
  const files = [];
  for await (const path of walk(dir)) {
    const h = blake3Stream();
    for await (const chunk of createReadStream(path)) h.update(chunk);
    const { blake3, length } = h.finish();
    files.push({ path: relative(dir, path).split(sep).join("/"), size: length, blake3 });
  }
  const root = { repo, revision, files };
  canonicalRoot(root);
  return root;
}

const PAGE = (what, accounts) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self'; frame-src ${new URL(accounts).origin}; style-src 'unsafe-inline'">
<title>Sign with Prism</title><style>body{font:16px system-ui;max-width:36rem;margin:3rem auto;padding:0 1rem}iframe{border:0;width:100%;height:12rem}</style>
<script type="module" src="/sign.mjs"></script></head><body><h1>Sign with Prism</h1><p>${what}</p>
<iframe id="prism" src="${accounts}/" allow="publickey-credentials-get *"></iframe><p id="status" aria-live="polite"></p></body></html>`;

// Runs in the browser: hands the request to the sign-in page, and its answer here.
const SCRIPT = `const request = await (await fetch("/request")).json();
const frame = document.getElementById("prism");
const status = document.getElementById("status");
const origin = new URL(request.accounts).origin;
addEventListener("message", async (event) => {
  if (event.source !== frame.contentWindow || event.origin !== origin) return;
  const type = event.data?.type;
  if (type === "prism/identity/1/ready") frame.contentWindow.postMessage({ type: "prism/identity/1/request", mode: "sign", message: request.message }, origin);
  if (type === "prism/identity/1/size") frame.style.height = event.data.height + "px";
  if (type === "prism/identity/1/signed") {
    const answer = await fetch("/result", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event.data) });
    status.textContent = (await answer.json()).message;
  }
});
`;

// Serves the signing page until a signature that holds comes back, then
// writes it and resolves with what was written.
export function signing({ message, what, accounts, port, check, out, signal }) {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const reply = (code, type, body) => res.writeHead(code, { "content-type": type, "cache-control": "no-store" }).end(body);
      const path = new URL(req.url, "http://x").pathname;
      if (req.method === "GET" && path === "/") return reply(200, "text/html; charset=utf-8", PAGE(what, accounts));
      if (req.method === "GET" && path === "/sign.mjs") return reply(200, "text/javascript", SCRIPT);
      if (req.method === "GET" && path === "/request") return reply(200, "application/json", JSON.stringify({ message, accounts }));
      if (req.method === "POST" && path === "/result") {
        let body = "";
        for await (const chunk of req) body += chunk;
        try {
          const answer = JSON.parse(body);
          if (answer.message !== message) throw new Error("the page signed another statement");
          const written = await check(answer);
          await writeFile(out, JSON.stringify(written, null, 1) + "\n");
          reply(200, "application/json", JSON.stringify({ message: `Signed. Written to ${out}; you can close this page.` }));
          server.close();
          resolve(written);
        } catch (error) {
          reply(400, "application/json", JSON.stringify({ message: `Not accepted: ${error.message}` }));
        }
        return;
      }
      reply(404, "text/plain", "not found");
    });
    signal?.addEventListener("abort", () => { server.close(); reject(new Error("stopped")); });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => console.log(`release: open http://127.0.0.1:${server.address().port}/ in a browser and sign with your Prism passkey`));
  });
}

export async function signRelease(root, { accounts, port, out, signal }) {
  const origins = originsOf(accounts);
  const name = await releaseName(root, hash);
  return signing({
    message: releaseMessage(root.repo, name),
    what: `Publish ${root.repo}, release ${name}, with ${root.files.length} files.`,
    accounts, port, out, signal,
    check: async ({ assertion, records }) => {
      const signed = { root, assertion, records };
      const who = await releaseSigner(signed, { origins, hash });
      if (!who) throw new Error("the signature does not hold");
      console.log(`release: ${root.repo} ${name} signed by account ${who.account}`);
      return { format: SIGNED_RELEASE, name, ...signed };
    },
  });
}

export async function signClaim(namespace, account, { accounts, port, out, signal }) {
  if (!/^[A-Za-z0-9][\w.-]{0,95}$/.test(namespace)) throw new Error(`${namespace} is not a namespace`);
  if (!/^[\w-]{43}$/.test(account)) throw new Error(`${account} is not a Prism account ID`);
  const origins = originsOf(accounts);
  const message = claimMessage(namespace, account);
  return signing({
    message,
    what: `Claim the namespace ${namespace} for account ${account}.`,
    accounts, port, out, signal,
    check: async ({ assertion, records }) => {
      try {
        const record = await acceptRecord(assertion?.credential, records ?? [], origins);
        await verifySigned(record, assertion, message, origins);
        if (record.account !== account) throw new Error(`signed by account ${record.account}, not ${account}`);
      } catch (error) {
        if (error instanceof IdentityError) throw new Error(`the signature does not hold (${error.code})`);
        throw error;
      }
      console.log(`release: ${namespace} claimed by account ${account}`);
      return { format: SIGNED_CLAIM, namespace, account, assertion, records };
    },
  });
}

async function main(argv) {
  const flag = (name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    if (at < 0) return fallback;
    const value = argv[at + 1];
    argv.splice(at, 2);
    return value;
  };
  const accounts = flag("accounts", "https://id.uor.foundation").replace(/\/$/, "");
  const port = Number(flag("port", "8796"));
  const out = flag("out", null);
  const [verb, ...args] = argv;
  if (verb === "root" && args.length === 3) {
    const root = await rootOf(...args);
    const name = await releaseName(root, hash);
    await writeFile(out ?? "release.json", JSON.stringify(root, null, 1) + "\n");
    console.log(`release: ${root.repo} ${root.revision}: ${root.files.length} files, name ${name}, written to ${out ?? "release.json"}`);
    return;
  }
  if (verb === "sign" && args.length === 1) {
    await signRelease(JSON.parse(await readFile(args[0], "utf8")), { accounts, port, out: out ?? "release.signed.json" });
    return;
  }
  if (verb === "claim" && args.length === 2) {
    await signClaim(args[0], args[1], { accounts, port, out: out ?? "claim.signed.json" });
    return;
  }
  console.error("usage: node tools/release.mjs root <dir> <namespace>/<name> <revision> | sign <release.json> | claim <namespace> <account> [--accounts <url>] [--port <n>] [--out <file>]");
  process.exit(64);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
