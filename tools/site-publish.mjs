// Asks gethologram.ai to publish a site root this build holds on IPFS (HK-57),
// and waits for the answer.
//
//   node tools/site-publish.mjs <site-root.json> <sigstore bundle> <endpoint>
//
// The server takes nothing on trust from this: it checks the bundle's
// signature over the statement, fetches the site over IPFS from this build's
// node (connected to it beforehand) and checks every file against the site's
// list. This only carries the request and reports what the server decided.
// A refusal exits 1 with the server's reason.
import { readFile } from "node:fs/promises";

const [statementPath, bundlePath, endpoint] = process.argv.slice(2);
if (!statementPath || !bundlePath || !endpoint) {
  console.error("usage: node tools/site-publish.mjs <site-root.json> <sigstore bundle> <endpoint>");
  process.exit(64);
}
const statement = await readFile(statementPath, "utf8");
const { root } = JSON.parse(statement);
// The attest action writes its bundle as one JSON line, sometimes with more.
const text = (await readFile(bundlePath, "utf8")).trim();
let bundle;
try { bundle = JSON.parse(text); } catch { bundle = JSON.parse(text.split("\n")[0]); }

const ask = async (method, url, body) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        headers: body ? { "content-type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
      return { code: response.status, answer: await response.json() };
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((go) => setTimeout(go, 10_000));
    }
  }
};

const deadline = Date.now() + 55 * 60_000;
let { code, answer } = await ask("POST", endpoint, { statement, bundle });
// Another publish running: wait for it, then ask again.
while (code === 409 && Date.now() < deadline) {
  console.log(`site-publish: ${answer.status} (${answer.root}); asking again in 30 s`);
  await new Promise((go) => setTimeout(go, 30_000));
  ({ code, answer } = await ask("POST", endpoint, { statement, bundle }));
}
let last = "";
while ((code === 200 || code === 202) && answer.status !== "published" && answer.status !== "refused" && Date.now() < deadline) {
  if (answer.status !== last) console.log(`site-publish: ${root}: ${answer.status}`);
  last = answer.status;
  await new Promise((go) => setTimeout(go, 15_000));
  ({ code, answer } = await ask("GET", `${endpoint}/${root}`));
}
if (answer.status === "published") {
  console.log(`site-publish: ${root} is published`);
} else {
  console.error(`::error::gethologram.ai did not publish ${root}: ${answer.reason ?? answer.status ?? `HTTP ${code}`}`);
  process.exit(1);
}
