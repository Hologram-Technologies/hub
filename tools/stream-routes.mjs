// Which providers serve each model, for the model page's Stream button (HK-113).
//
//   node tools/stream-routes.mjs <stream-rows.json> <roll dir> <out file>
//
// stream-rows.json is what the Inference router's reader (inference-router/tools/rows.mjs) writes from each provider's
// public model list: [{ provider, address, models: [{ id, hf }] | null, read }]. hf is the Hugging Face id the provider
// itself states for a model, or null. A model is joined to the catalogue by that stated id first and by the provider's
// own id only when it is exactly a catalogue id (case aside); nothing is guessed from a similar name. A provider whose
// list could not be read gives no routes, never an error. The catalogue is the roll's listed models, read as
// tools/browse-index.mjs reads them (a shard counts only if the roll's root names its bytes), so every model a route
// names is one the hub lists, spelled as Hugging Face spells it.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const FORMAT = "hologram.hub.stream-routes/1";
export const CONTRACT = "hologram.stream/1";

/** rows: the reader's rows; known(lowercased id) gives the catalogue's spelling of that id, or null. */
export function joinRoutes(rows, known) {
  const models = new Map();
  for (const row of rows) {
    if (!Array.isArray(row?.models) || typeof row.provider !== "string") continue;
    for (const m of row.models) {
      if (typeof m?.id !== "string") continue;
      const stated = typeof m.hf === "string" ? known(m.hf.toLowerCase()) : null;
      const id = stated ?? (typeof m.hf === "string" ? null : known(m.id.toLowerCase()));
      if (!id) continue;
      const entry = models.get(id.toLowerCase()) ?? { id, routes: [] };
      if (!entry.routes.some((r) => r.provider === row.provider && r.id === m.id)) entry.routes.push({ provider: row.provider, id: m.id });
      models.set(id.toLowerCase(), entry);
    }
  }
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const e of models.values()) e.routes.sort((a, b) => order(a.provider, b.provider) || order(a.id, b.id));
  return Object.fromEntries([...models].sort(([a], [b]) => order(a, b)));
}

export function routesFile(rows, known) {
  const read = rows.map((r) => r.read).filter((d) => typeof d === "string").sort().at(-1) ?? null;
  return { format: FORMAT, contract: CONTRACT, read, models: joinRoutes(rows, known) };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  const [rowsFile, rollDir, out] = process.argv.slice(2);
  if (!rowsFile || !rollDir || !out) { console.error("usage: node tools/stream-routes.mjs <stream-rows.json> <roll dir> <out file>"); process.exit(64); }
  const root = JSON.parse(await readFile(join(rollDir, "root.json"), "utf8"));
  if (root.format !== "hologram.hub.roll/v1") throw new Error(`unexpected roll format ${root.format}`);
  const ids = new Map();
  for (const shard of root.shards) {
    const bytes = await readFile(join(rollDir, shard.path));
    if (createHash("sha256").update(bytes).digest("hex") !== shard.sha256) throw new Error(`${shard.path} does not match the roll's root`);
    for (const line of bytes.toString("utf8").split("\n")) {
      if (!line) continue;
      const [id, , , , , state] = JSON.parse(line);
      if (state === 0 && typeof id === "string") ids.set(id.toLowerCase(), id);
    }
  }
  const file = routesFile(JSON.parse(await readFile(rowsFile, "utf8")), (k) => ids.get(k) ?? null);
  await writeFile(out, `${JSON.stringify(file)}\n`);
  const n = Object.keys(file.models).length;
  console.log(`stream-routes: ${n} of ${ids.size} catalogue models have a route, read ${file.read}`);
}
