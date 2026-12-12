// Which providers serve each model, for the model page's Stream button (HK-113).
//
//   node tools/stream-routes.mjs <stream-rows.json> <browse dir> <out file>
//
// stream-rows.json is what the Inference router's reader (inference-router/tools/rows.mjs) writes from each provider's
// public model list: [{ provider, address, models: [{ id, hf }] | null, read }]. hf is the Hugging Face id the provider
// itself states for a model, or null. A model is joined to the catalogue by that stated id first and by the provider's
// own id only when it is exactly a catalogue id (case aside); nothing is guessed from a similar name. A provider whose
// list could not be read gives no routes, never an error. The catalogue is the browse index's rows, so every model a
// route names is one the hub lists, spelled as Hugging Face spells it.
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
  const [rowsFile, browse, out] = process.argv.slice(2);
  if (!rowsFile || !browse || !out) { console.error("usage: node tools/stream-routes.mjs <stream-rows.json> <browse dir> <out file>"); process.exit(64); }
  const ids = new Map();
  for (const line of (await readFile(join(browse, "rows.ndjson"), "utf8")).split("\n")) {
    if (!line) continue;
    const { id } = JSON.parse(line);
    if (typeof id === "string") ids.set(id.toLowerCase(), id);
  }
  const file = routesFile(JSON.parse(await readFile(rowsFile, "utf8")), (k) => ids.get(k) ?? null);
  await writeFile(out, `${JSON.stringify(file)}\n`);
  const n = Object.keys(file.models).length;
  console.log(`stream-routes: ${n} of ${ids.size} catalogue models have a route, read ${file.read}`);
}
