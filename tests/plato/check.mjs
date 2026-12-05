// HK-70: a unified-space record is named in the index only when every file it names holds its address and its
// map carries every concept onto its own counterpart. The committed records must pass; each planted change must
// be refused, and refused for its own reason.
import { readFile } from "node:fs/promises";
import { verify } from "../../tools/plato.mjs";

const list = (await readFile(new URL("../../manifests/plato.txt", import.meta.url), "utf8"))
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
let failed = 0;
const expect = async (what, bytes, refusal) => {
  try {
    const r = await verify(Buffer.from(bytes));
    if (refusal) { failed++; console.error(`FAIL ${what}: accepted (${r.files} files), expected a refusal matching ${refusal}`); }
    else console.log(`ok   ${what}: ${r.files} files${r.concepts ? `, ${r.concepts} concepts` : ""}`);
  } catch (e) {
    if (refusal && refusal.test(e.message)) console.log(`ok   ${what}: refused, ${e.message}`);
    else { failed++; console.error(`FAIL ${what}: ${refusal ? "refused for another reason" : "refused"}: ${e.message}`); }
  }
};

for (const n of list) await expect(n, await readFile(new URL(`../../manifests/${n}`, import.meta.url)));

const b = JSON.parse(await readFile(new URL("../../manifests/plato/uor-mnist-b.json", import.meta.url), "utf8"));
const mapPath = Object.keys(b.map.file)[0];

// One hex digit of the map's address changed: the file no longer holds the address the record names.
const wrongAddress = structuredClone(b);
const was = wrongAddress.map.file[mapPath];
wrongAddress.map.file[mapPath] = was.slice(0, -1) + (was.endsWith("0") ? "1" : "0");
await expect("a changed map address", JSON.stringify(wrongAddress), new RegExp(`^${mapPath} is blake3:`));

// The map replaced by a random rotation that holds its own address: every byte checks, the mapping does not.
const randomMap = structuredClone(b);
randomMap.map.file = { "research/phase0i/map-random_rotation.bin": "blake3:7e1365a0240495bd280475135f7b3a58c24d2cfbe596ecfe27bd7946cf44776f" };
await expect("a random map", JSON.stringify(randomMap), /^the map carries concept\(s\) .* nearest another$/);

// No holder serves the files: nothing is assumed.
const noHolder = structuredClone(b);
noHolder.holders = ["https://raw.githubusercontent.com/humuhumu33/platos-key/0000000000000000000000000000000000000000/"];
await expect("a holder with nothing", JSON.stringify(noHolder), /^no holder serves /);

// Another spec is not read as this one.
await expect("another spec", JSON.stringify({ ...b, spec: "uor/plato-record/0" }), /^not a uor\/plato-record\/1/);

if (failed) { console.error(`${failed} case(s) failed`); process.exit(1); }
console.log("HK-70: every case passed");
