// Turns one κ bucket version, carried in a CAR, into a round holohub.io pins (HK-89).
//
//   node tools/buckets-round.mjs <car file> <namespace/name> <version CID> <out dir>
//
// Why: holohub.io keeps a bucket only as the hub's own buckets workflow signed it, and pins only blocks it was shown.
// So the round must hold exactly what the version reaches: every bucket node and every block of every object, each
// the block its CID names, and nothing else. Every object is read whole and must be the SHA-256 its entry names, as an
// S3 or Hugging Face client will check it.
//
// What: <out dir>/blocks/<cid> for each block, and <out dir>/round.json, a hologram.hub.containers-round/1 with no
// model pins and one bucket: { format, pins: [], buckets: [{ bucket, version }], blocks }.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { carBlocks, cidOfBlock } from "../web/containers.mjs";
import { openBucket, readObject } from "../web/kappa/kappa-bucket.mjs";

export const ROUND_FORMAT = "hologram.hub.containers-round/1";
export const BUCKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const VERSION = /^bafyr4i[a-z2-7]{52}$/;

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

/** The round for `version` of `bucket` from a CAR's bytes: { round, blocks: Map cid -> bytes }. */
export async function bucketRound(car, bucket, version) {
  if (!BUCKET.test(bucket)) refuse(`${bucket} is not namespace/name`);
  if (!VERSION.test(version)) refuse(`${version} is not a BLAKE3 dag-cbor CID`);
  const carried = new Map();
  for (const [cid, block] of carBlocks(car)) {
    if (cidOfBlock(block) !== cid) refuse(`the CAR's ${cid} is not the block its CID names`);
    carried.set(cid, Uint8Array.from(block));
  }
  const reached = new Map();
  const get = async (cid) => {
    const b = carried.get(cid);
    if (!b) refuse(`the version reaches ${cid}, which the CAR does not carry`);
    reached.set(cid, b);
    return b;
  };
  const b = await openBucket(version, get);
  let objects = 0;
  for await (const [key, entry] of b.entries()) {
    const bytes = await readObject(entry, get);
    if (bytes.length !== entry.size) refuse(`${key} is ${bytes.length} bytes, not the ${entry.size} its entry names`);
    if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) refuse(`${key} is not the SHA-256 its entry names`);
    objects += 1;
  }
  if (objects !== b.count) refuse(`the version names ${b.count} objects and holds ${objects}`);
  const extra = [...carried.keys()].filter((c) => !reached.has(c));
  if (extra.length) refuse(`the CAR carries ${extra.length} blocks the version does not reach, such as ${extra[0]}`);
  const round = { format: ROUND_FORMAT, pins: [], buckets: [{ bucket, version }], blocks: [...reached.keys()].sort() };
  return { round, blocks: reached, objects, size: b.size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [carFile, bucket, version, out] = process.argv.slice(2);
  if (!out) { console.error("usage: node tools/buckets-round.mjs <car file> <namespace/name> <version CID> <out dir>"); process.exit(64); }
  try {
    const { round, blocks, objects, size } = await bucketRound(new Uint8Array(await readFile(carFile)), bucket, version);
    await mkdir(join(out, "blocks"), { recursive: true });
    for (const [cid, b] of blocks) await writeFile(join(out, "blocks", cid), b);
    await writeFile(join(out, "round.json"), JSON.stringify(round) + "\n");
    console.log(`${bucket} at ${version}: ${objects} objects, ${size} bytes, ${blocks.size} blocks`);
  } catch (error) {
    console.error(error instanceof Refused ? `refused: ${error.message}` : error);
    process.exit(1);
  }
}
