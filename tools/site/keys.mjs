// Makes one Ed25519 key for holohub.io's site channel (HK-117).
//
//   node tools/site/keys.mjs <private key file>
//
// The private key is written to the file named, and nowhere else: nothing here prints it, sends it or keeps a copy.
// The public key is printed, as 64 hex characters, for the channel's key list. The channel lists three keys, any one
// of which may publish: the publish workflow's, kept as the repository secret SITE_CHANNEL_KEY, and two kept offline by
// the site's owner, used only to move the channel to new keys if one is lost or stolen.
import { writeFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";

const [out] = process.argv.slice(2);
if (!out) { console.error("usage: node tools/site/keys.mjs <private key file>"); process.exit(64); }
const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", privateKey)).toString("base64");
// "wx": an existing key file is never written over.
await writeFile(out, `${pkcs8}\n`, { flag: "wx", mode: 0o600 });
const raw = Buffer.from(await webcrypto.subtle.exportKey("raw", publicKey)).toString("hex");
console.log(raw);
