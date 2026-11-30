// Lists every file of the assembled site with its size and SHA-256, as
// site-manifest.json at the site's root (HK-57).
//
//   node tools/site-manifest.mjs <site dir> <revision>
//
// The server publishes gethologram.ai from this list and from nothing else:
// it takes each file from the Pages site main deploys and refuses any whose
// bytes are not the ones listed here, so what the domain serves is exactly
// what one build of this repository made.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const [dir, revision] = process.argv.slice(2);
if (!dir || !/^[0-9a-f]{40}$/.test(revision ?? "")) {
  console.error("usage: node tools/site-manifest.mjs <site dir> <40-hex revision>");
  process.exit(2);
}
const NAME = "site-manifest.json";

async function* walk(at) {
  for (const entry of await readdir(at, { withFileTypes: true })) {
    const path = join(at, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
    // A link or anything else would be served differently by Pages and by
    // IPFS, so the site may not contain one.
    else throw new Error(`${path} is neither a file nor a directory`);
  }
}

const sha256 = (path) =>
  new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (b) => h.update(b)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });

const files = [];
for await (const path of walk(dir)) {
  const name = relative(dir, path).split(sep).join("/");
  if (name === NAME) continue;
  files.push({ path: name, size: (await stat(path)).size, sha256: await sha256(path) });
}
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
await writeFile(join(dir, NAME), JSON.stringify({ format: "hologram.hub.site/1", revision, files }) + "\n");
console.log(`site-manifest: ${files.length} files, ${files.reduce((n, f) => n + f.size, 0)} bytes, revision ${revision}`);
