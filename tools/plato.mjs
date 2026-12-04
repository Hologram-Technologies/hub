// Unified-space records: verified before they are named in the signed index root (HK-70).
//
// A record (`uor/plato-record/1`) names by BLAKE3 a model, the shared space it maps into, its map, its concepts,
// the certified operator and the kernel verdicts behind it. Its `holders` are only where to fetch from: what is
// trusted is the address. This tool fetches every file a record names, refuses the record unless each file is
// the BLAKE3 it states, and, for a record with a map, carries its concepts into the space and refuses it unless
// every concept lands nearest its counterpart. Every number here is an integer (BigInt); a mapping checked with
// floating point could disagree with the integer one that produced the verdict.
//
//   node tools/plato.mjs <manifests/plato.txt> <index-dir>
//
// Writes <index-dir>/plato/<name>.json (each record's own bytes) and <index-dir>/plato.json, which
// tools/index.mjs names in the root, so the root's signature covers them.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { blake3Hex } from "./blake3.mjs";

const label = (bytes) => `blake3:${blake3Hex(bytes)}`;

// Every `"<path>": "blake3:<hex>"` pair in a record, wherever it sits.
export function named(record) {
  const out = [];
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && v.startsWith("blake3:") && k.includes("/")) out.push([k, v]);
      else walk(v);
    }
  };
  walk(record);
  return out;
}

async function fetchFrom(holders, path) {
  for (const h of holders ?? []) {
    try {
      const r = await fetch(h + path);
      if (r.ok) return Buffer.from(await r.arrayBuffer());
    } catch {
      // another holder may have it
    }
  }
  throw new Error(`no holder serves ${path}`);
}

// round_half_even(n / 2^k) for BigInt n.
function rhe(n, k) {
  const d = 1n << k;
  let q = n / d;
  if (n < 0n && q * d !== n) q -= 1n; // floor
  const r = n - q * d;
  const h = d >> 1n;
  return r > h || (r === h && (q & 1n) === 1n) ? q + 1n : q;
}

const i16 = (b, at) => BigInt(b.readInt16LE(at));
const table = (b, rows) => Array.from({ length: rows }, (_, c) => Array.from({ length: 256 }, (_, i) => i16(b, 2 * (256 * c + i))));

// The map file's own layout (R int16 Q1.14 [256][256], muB, muA int16[256], s int32 Q16.16): mapped = clamp(muA +
// rhe(s * R (z - muB), 30), 0, 255), exactly as the record's operator applies it.
export function carry(map, concepts) {
  const R = (j, i) => i16(map, 2 * (256 * j + i));
  const muB = (i) => i16(map, 131072 + 2 * i);
  const muA = (j) => i16(map, 131584 + 2 * j);
  const s = BigInt(map.readInt32LE(132096));
  return concepts.map((z) => Array.from({ length: 256 }, (_, j) => {
    let acc = 0n;
    for (let i = 0; i < 256; i++) acc += R(j, i) * (z[i] - muB(i));
    const v = rhe(acc * s, 30n) + muA(j);
    return v < 0n ? 0n : v > 255n ? 255n : v;
  }));
}

// For each carried concept, whether its nearest concept of the space is its own counterpart, alone.
export function nearestOwn(carried, space) {
  return carried.map((z, c) => {
    const d = space.map((p) => p.reduce((s, v, i) => s + (z[i] - v) ** 2n, 0n));
    const best = d.reduce((m, v) => (v < m ? v : m));
    return d[c] === best && d.filter((v) => v === best).length === 1;
  });
}

export async function verify(bytes) {
  const record = JSON.parse(bytes.toString("utf8"));
  if (record.spec !== "uor/plato-record/1") throw new Error(`not a uor/plato-record/1: ${record.spec}`);
  const got = new Map();
  for (const [path, want] of named(record)) {
    const b = await fetchFrom(record.holders, path);
    const have = label(b);
    if (have !== want) throw new Error(`${path} is ${have}, the record names ${want}`);
    got.set(path, b);
  }
  const result = { files: got.size, record: label(bytes), sha256: createHash("sha256").update(bytes).digest("hex") };
  if (record.map) {
    const [mapPath] = Object.keys(record.map.file);
    const [nativePath] = Object.keys(record.concepts_native);
    const [spacePath] = Object.keys(record.space.concepts);
    const space = table(got.get(spacePath), 10);
    const own = nearestOwn(carry(got.get(mapPath), table(got.get(nativePath), 10)), space);
    if (!own.every(Boolean)) throw new Error(`the map carries concept(s) ${own.flatMap((ok, c) => (ok ? [] : [c])).join(", ")} nearest another`);
    result.concepts = own.length;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [list, out] = process.argv.slice(2);
  const base = dirname(list);
  const names = (await readFile(list, "utf8")).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  await mkdir(join(out, "plato"), { recursive: true });
  const listed = [];
  for (const n of names) {
    const bytes = await readFile(join(base, n));
    const r = await verify(bytes);
    await writeFile(join(out, "plato", basename(n)), bytes);
    listed.push({ path: `plato/${basename(n)}`, sha256: r.sha256, blake3: r.record.slice(7), files: r.files, ...(r.concepts ? { concepts: r.concepts } : {}) });
    console.log(`${n}: ${r.files} files hold their addresses${r.concepts ? `, ${r.concepts} of ${r.concepts} concepts land on their own` : ""}`);
  }
  await writeFile(join(out, "plato.json"), JSON.stringify(listed));
}
