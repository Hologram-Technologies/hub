// One command starts a device (HK-111): the containers runner, and beside it the iroh bridge when its program is at
// hand, with nothing named by hand.
//
//   node runner/device.mjs [--hub https://holohub.io] [--port 8790] [--state .device] [--bridge <hub-iroh binary>]
//                          [--holders <id or id@ip:port>,...] [--router <url> | --no-router]
//
// It reads from the hub the revisions it pins and the hub's own iroh endpoint. The bridge is given that endpoint, and
// any others named, as holders, and takes in what this device already holds, so the device offers over iroh what it
// has read. The runner asks, in one order (HK-112): what it holds, the bridge, the hub's block holder, holders a
// router names for the revision, and the hub's file routes. Every block from any of them is checked by
// web/containers.mjs against the pinned descriptor. Then:
//
//   HF_ENDPOINT=http://127.0.0.1:8790 hf download <owner>/<model>
//   ollama pull 127.0.0.1:8790/<owner>/<model>:<tag>
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveContainers } from "./containers.mjs";
import { ROUTER, hubRoutes } from "../web/routes.mjs";

export class DeviceRefused extends Error {}
const ENDPOINT = /^[0-9a-f]{64}$/, ADDRESS = /^[0-9a-fA-F.:\[\]]+:\d{1,5}$/;

/** What the hub says of itself: the revisions it pins, and its iroh endpoint as a holder (null when it runs none). */
export async function readHub(hub, fetchImpl = fetch) {
  const r = await fetchImpl(`${hub}/_hologram/containers`);
  const pinned = r.ok ? await r.json().catch(() => null) : null;
  if (!pinned || typeof pinned !== "object" || Array.isArray(pinned)) throw new DeviceRefused(`${hub} did not say which revisions it pins (${r.status})`);
  const pins = Object.values(pinned).filter((p) => typeof p?.repo === "string" && /^[0-9a-f]{40}$/.test(p.commit ?? "") && typeof p.revision === "string")
    .map(({ repo, commit, revision }) => ({ repo, commit, revision }));
  let holder = null;
  try {
    const a = await fetchImpl(`${hub}/_hologram/containers/iroh`), about = a.ok ? await a.json() : null;
    // An endpoint id alone is found through iroh's own lookup; a hub may add where it listens.
    if (ENDPOINT.test(about?.endpoint ?? "")) holder = Array.isArray(about.addrs) && ADDRESS.test(about.addrs[0] ?? "") ? `${about.endpoint}@${about.addrs[0]}` : about.endpoint;
  } catch { holder = null; }
  return { pins, holder };
}

/** Starts the bridge and resolves once it says where it listens. */
export function startBridge(bin, { state, port, holders = [], take = null, env = {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["bridge"], { env: { ...process.env, ...env, STATE: state, PORT: String(port), HOLDERS: holders.join(","), ...(take ? { IMPORT: take } : {}) }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.once("error", (e) => reject(new DeviceRefused(`the bridge could not start: ${e.message}`)));
    child.once("exit", (code) => reject(new DeviceRefused(`the bridge stopped (${code}): ${err.trim()}`)));
    child.stdout.on("data", (d) => {
      out += d;
      const m = /bridge on (http:\/\/127\.0\.0\.1:\d+), serving as ([0-9a-f]{64}) at ([^,]+),/.exec(out);
      if (m) resolve({ url: m[1], id: m[2], direct: m[3].split(" "), stop: () => { child.removeAllListeners("exit"); child.kill(); } });
    });
  });
}

/** Starts the device. `bridge` is the hub-iroh program, or null to read through the hub's file routes alone. */
export async function startDevice({ hub = "https://holohub.io", port = 8790, state = ".device", bridge = null, holders = [], router = ROUTER, registry = "https://huggingface.co", env = {}, fetchImpl = fetch, log = () => {} } = {}) {
  const { pins, holder } = await readHub(hub, fetchImpl);
  const cacheDir = join(state, "blocks"); await mkdir(cacheDir, { recursive: true });
  const providers = [];
  let running = null;
  if (bridge) {
    const known = [...(holder ? [holder] : []), ...holders];
    running = await startBridge(bridge, { state: join(state, "iroh"), port: port ? port + 1 : 0, holders: known, take: cacheDir, env });
    providers.push(`device:${running.url}`);
    log(`iroh bridge ${running.id} with ${known.length} holders`);
  }
  // After the device's own program, the routes every reader of this hub has (HK-112): its block holder, which has
  // every pinned revision's descriptor and lists, then the hub as a plain host of file bytes. So every pinned model
  // reads with no holder at all, and a holder only makes it faster.
  for (const r of hubRoutes(hub)) providers.push(`${r.kind}:${r.url}`);
  let runner;
  try { runner = await serveContainers({ pins, providers, router, cacheDir, port, registry, fetchImpl, log }); } catch (e) { running?.stop(); throw e; }
  return { port: runner.port, pins, providers, holder, bridge: running, stats: runner.stats, close: async () => { running?.stop(); await runner.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  try {
    const device = await startDevice({ hub: opt("--hub"), port: opt("--port") ? Number(opt("--port")) : undefined, state: opt("--state"), bridge: opt("--bridge") ?? null,
      holders: opt("--holders")?.split(",").filter(Boolean), router: args.includes("--no-router") ? null : opt("--router"), log: (m) => console.error(m) });
    console.log(`device on http://127.0.0.1:${device.port}: ${device.pins.length} models, sources ${device.providers.join(", ")}`);
    console.log(`  HF_ENDPOINT=http://127.0.0.1:${device.port} hf download <owner>/<model>`);
    console.log(`  ollama pull 127.0.0.1:${device.port}/<owner>/<model>:<tag>`);
  } catch (e) {
    if (!(e instanceof DeviceRefused)) throw e;
    console.error(`refused: ${e.message}`); process.exit(1);
  }
}
