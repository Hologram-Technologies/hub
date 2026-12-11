// Asks holohub.io to pin one signed containers round, and waits for its answer (HK-85).
//
//   node tools/containers-publish.mjs <statement.json> <sigstore bundle> <endpoint> [--hours n]
//
// The endpoint is the publish service's /_hologram/containers. The service fetches every block from the node of the
// workflow that asks, so this waits while it pins and the workflow keeps its node up; it exits 1 unless the round is
// pinned.
import { readFile } from "node:fs/promises";

const args = process.argv.slice(2);
const at = args.indexOf("--hours");
const hours = at < 0 ? 3 : Number(args.splice(at, 2)[1]);
const [statementPath, bundlePath, endpoint] = args;
if (!statementPath || !bundlePath || !endpoint) {
  console.error("usage: node tools/containers-publish.mjs <statement.json> <sigstore bundle> <endpoint> [--hours n]");
  process.exit(64);
}
const statement = await readFile(statementPath, "utf8");
const { round } = JSON.parse(statement);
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

const deadline = Date.now() + hours * 3_600_000;
let { code, answer } = await ask("POST", endpoint, { statement, bundle });
while (code === 409 && Date.now() < deadline) {
  console.log(`containers-publish: ${answer.status} (${answer.round}); asking again in 60 s`);
  await new Promise((go) => setTimeout(go, 60_000));
  ({ code, answer } = await ask("POST", endpoint, { statement, bundle }));
}
let last = "";
while ((code === 200 || code === 202) && answer.status !== "pinned" && answer.status !== "refused" && Date.now() < deadline) {
  const now = `${answer.status}${answer.pinned === undefined ? "" : ` (${answer.pinned} blocks)`}`;
  if (now !== last) console.log(`containers-publish: ${round}: ${now}`);
  last = now;
  await new Promise((go) => setTimeout(go, 30_000));
  ({ code, answer } = await ask("GET", `${endpoint}/round/${round}`));
}
if (answer.status === "pinned") {
  console.log(`containers-publish: ${round} is pinned`);
} else {
  console.error(`::error::holohub.io did not pin ${round}: ${answer.reason ?? answer.status ?? `HTTP ${code}`}`);
  process.exit(1);
}
