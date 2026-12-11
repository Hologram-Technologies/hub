// Turns the roll into something a browser can page through without holding it.
//
//   node tools/browse-index.mjs <roll dir> <out dir>
//
// The interface reads its catalogue by fetching every browse shard and
// filtering the array in memory. At 440 models that is fine. At the roll's
// three million it is about 474 MB of JSON and something near 1.9 GB of heap,
// against a tab usually capped at 2 to 4 GB and a phone far lower: it would
// not be slow, it would stop.
//
// So the ordering moves out of the browser and into the build. This writes:
//
//   rows.ndjson     every row once, in creation order, newline-delimited
//   rows.idx        where each row starts and how long it is, fixed width
//   order/<sort>    the row numbers of every model in that sort's order
//   root.json       what the numbers mean, and the digest of every file
//
// A page of the interface is then two reads: a slice of an order file, which
// says which rows to draw, and the rows themselves. Both are ranged reads, and
// GitHub Pages serves ranges - measured 2026-11-14, `206 Partial Content` with
// `Content-Range` over the uncompressed length. Nothing fetches the whole
// catalogue, so nothing has to hold it.
//
// Filtering works the same way. For each sort and each facet value there is a
// list of positions in that sort's order, ascending. Two filters are the
// intersection of two ascending lists, which is a walk, and the page is a
// slice of the result. The lists are delta-coded varints, so a value nothing
// has costs almost nothing and a value everything has costs about a byte a
// row.
//
// The parameter and recency filters are ranges in the interface and buckets
// here, cut at the stops the interface already draws, because a range over a
// bucketed facet is a union of buckets and a union of ascending lists is
// another walk. Nothing else would be gained by storing the numbers.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { QUICK_ROWS, bucketOf, quickWords, words } from "../web/browsekey.mjs";

const [rollDir, out] = process.argv.slice(2);
if (!rollDir || !out) {
  console.error("usage: node tools/browse-index.mjs <roll dir> <out dir>");
  process.exit(64);
}
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

// A row's browse fields, by position, as `tools/roll.mjs` writes them.
const MODIFIED = 0, TASK = 1, LIBRARY = 2, LICENSE = 3, LANGUAGES = 4, PARAMS = 5, DOWNLOADS = 6, LIKES = 7, TRENDING = 8;

// The sorts the interface offers, in its own words. `created` is the order the
// rows are already in, so it is the file's own order reversed and is written
// like any other rather than special-cased: a reader should not have to know
// that one of them is free.
const SORTS = {
  downloads: (a, b) => (b.b?.[DOWNLOADS] ?? 0) - (a.b?.[DOWNLOADS] ?? 0),
  likes: (a, b) => (b.b?.[LIKES] ?? 0) - (a.b?.[LIKES] ?? 0),
  createdAt: (a, b) => b.created - a.created,
  lastModified: (a, b) => (b.b?.[MODIFIED] ?? 0) - (a.b?.[MODIFIED] ?? 0),
  // Hugging Face's own trending score, carried by the roll as it was given.
  // The hub derived one of its own until 2026-11-14; this is theirs, so the
  // order here is the order they publish and not a near miss of it.
  trending: (a, b) => (b.b?.[TRENDING] ?? 0) - (a.b?.[TRENDING] ?? 0),
};

// The stops the interface draws, from `app/tools/site_spec.py`. A parameter
// count is put in the bucket of the largest stop it reaches, and a release in
// the first recency band it falls inside, so the interface's own ranges are
// unions of these and nothing has to be recomputed per request.
const PARAM_STOPS = [0, 6e9, 12e9, 32e9, 128e9, 500e9];
const RECENCY_DAYS = [30, 90, 183, 365];
const paramBucket = (n) => {
  if (n == null) return null;
  let b = 0;
  for (const [i, stop] of PARAM_STOPS.entries()) if (n >= stop) b = i;
  return b;
};
const recencyBucket = (modifiedDays) => {
  if (modifiedDays == null) return null;
  const age = Math.floor(Date.now() / 86400000) - modifiedDays;
  for (const [i, days] of RECENCY_DAYS.entries()) if (age <= days) return i;
  return RECENCY_DAYS.length;
};

// Which facets are indexed, and how a row answers each. `many` says a row can
// hold more than one value, which only languages does.
const FACETS = [
  { key: "task", of: (r) => r.b?.[TASK] ?? null },
  { key: "library", of: (r) => r.b?.[LIBRARY] ?? null },
  { key: "license", of: (r) => r.b?.[LICENSE] ?? null },
  { key: "language", of: (r) => r.b?.[LANGUAGES] ?? [], many: true },
  { key: "parameters", of: (r) => paramBucket(r.b?.[PARAMS]) },
  { key: "recency", of: (r) => recencyBucket(r.b?.[MODIFIED]) },
];

// The words a model is filed under, and the bucket a word falls in, are
// `web/browsekey.mjs` - the one copy, which the page imports too, so a word
// this writes cannot be a word the page never asks for.

// A varint, little end first, seven bits at a time. Positions in a sort's
// order only ever increase, so what is written is the gap from the last one:
// a facet half the catalogue holds costs about a byte a row, and a rare one
// costs a handful of bytes in total.
function varints(values) {
  const out = [];
  let previous = 0;
  for (const v of values) {
    let gap = v - previous;
    previous = v;
    while (gap >= 0x80) { out.push((gap & 0x7f) | 0x80); gap >>>= 7; }
    out.push(gap);
  }
  return Buffer.from(out);
}

// ------------------------------------------------------------------- read
const root = JSON.parse(await readFile(join(rollDir, "root.json"), "utf8"));
if (root.format !== "hologram.hub.roll/v1") throw new Error(`unexpected roll format ${root.format}`);

// Rows are not copied here. The roll's shards already hold them, named by its
// root and small enough for a reader to hash, so this records where each row
// is instead: which shard, which bytes. Copying them would cost 551 MB beside
// the roll's 499 and put the published site over the 1 GB GitHub allows;
// pointing at them costs 38 MB and leaves the rows where they can be checked.
const rows = [];
for (const [shardIndex, shard] of root.shards.entries()) {
  const bytes = await readFile(join(rollDir, shard.path));
  // The roll's own rule: a shard counts only if its root names these bytes.
  if (sha256(bytes) !== shard.sha256) throw new Error(`${shard.path} does not match the roll's root`);
  let at = 0;
  for (const line of bytes.toString("utf8").split("\n")) {
    const length = Buffer.byteLength(line, "utf8");
    const offset = at;
    at += length + 1;
    if (!line) continue;
    const [id, revision, created, , , state, b] = JSON.parse(line);
    // A model Hugging Face no longer lists is kept in the roll and left out of
    // the catalogue: the interface browses what exists. The roll is still
    // where a reader goes to ask what used to.
    if (state !== 0) continue;
    rows.push({ id, revision, created, b: b ?? null, shardIndex, offset, length });
  }
}
// Creation order, oldest first, so a row's number never changes as the roll
// grows: tomorrow's models are appended and today's keep their numbers. Every
// order file and every future posting list is a list of these numbers, so they
// have to be stable or nothing else is.
rows.sort((x, y) => x.created - y.created || (x.id < y.id ? -1 : 1));

// ------------------------------------------------------------------ write
await mkdir(join(out, "order"), { recursive: true });

// Where a row is in the roll - its shard, its first byte, its length - is
// written into each sort's order file rather than into a table of its own.
//
// It used to be a table of its own, `rows.loc`, keyed by row number, and the
// order files held row numbers. That cost a page two hops: read 42 row
// numbers from the order, then read 42 twelve-byte ranges out of a 37.8 MB
// table to find out where those rows live. Measured 2026-11-15 against the
// live site from Node: that second hop took 2,129 ms of a 4,365 ms page and
// 42 of its 86 requests, to deliver 504 bytes. The bytes were never the
// problem; 42 round trips were.
//
// Written into the order instead, a page's 42 locations are 336 contiguous
// bytes at a fixed offset, so an unfiltered page is one ranged read and the
// hop disappears. A filtered page still reads scattered entries, but one
// scattered read each rather than two. The order files grow from 4 to 8 bytes
// an entry, and `rows.loc` is gone: at three million models and five sorts
// that is 124 MB where 63 MB of orders and a 37.8 MB table stood, so 23 MB
// buys 42 round trips a page.
//
// Nothing needs a row number any more. A posting list already holds positions
// in its own sort's order, and a position now names a place in the roll
// directly.
const STRIDE = 8;
const MAX_SHARD = 0xffff, MAX_LENGTH = 0xffff;

// The roll names its shards after the bits of a hash - `shards/4bb.ndjson` -
// so the only thing a list of them carries is which buckets hold rows. At
// three million models that is 2,048 literal paths, 43 kB of a 110 kB root,
// and this file is the first request of every page load.
//
// Written as the bucket labels alone it is 3 characters each: the same
// information, exactly, whether the roll is dense or sparse. A roll holding
// only some buckets - which is every small roll, and so every test - reads
// back the same way a full one does, so the shape a reader meets in
// production is the shape a gate meets too. The full paths are written only
// if the roll ever stops naming shards this way.
const LABEL = /^shards\/([0-9a-f]{3})\.ndjson$/;
const labels = root.shards.map((x) => LABEL.exec(x.path)?.[1]);
const shardNames = labels.every(Boolean)
  ? { labels: labels.join(""), width: 3, name: "shards/{label}.ndjson" }
  : root.shards.map((x) => x.path);
for (const r of rows) {
  // Typed, loud, and at build time: a shard index or a row length past what
  // the entry can hold would otherwise be written as a silently wrapped
  // number and read back as a different row.
  if (r.shardIndex > MAX_SHARD) {
    console.error(`browse-index: shard ${r.shardIndex} does not fit the ${STRIDE}-byte order entry (max ${MAX_SHARD})`);
    process.exit(65);
  }
  if (r.length > MAX_LENGTH) {
    console.error(`browse-index: the row ${r.id} is ${r.length} bytes, past what the order entry holds (max ${MAX_LENGTH})`);
    process.exit(65);
  }
}

// One file per sort: where each row of that order lives, eight bytes each.
// Page k of a sort is the 336 bytes at offset k*42*8 - one ranged read,
// whatever the catalogue's size.
// Which rows hold each facet value, once, since it does not depend on a sort.
const members = Object.fromEntries(FACETS.map((f) => [f.key, new Map()]));
for (const [n, row] of rows.entries()) {
  for (const facet of FACETS) {
    const got = facet.of(row);
    for (const v of facet.many ? got : [got]) {
      if (v == null) continue;
      const m = members[facet.key];
      if (!m.has(v)) m.set(v, []);
      m.get(v).push(n);
    }
  }
}

const orders = {};
const postings = {};
for (const [name, compare] of Object.entries(SORTS)) {
  const numbers = rows.map((_, n) => n).sort((x, y) => compare(rows[x], rows[y]));
  const buf = new DataView(new ArrayBuffer(numbers.length * STRIDE));
  numbers.forEach((n, i) => {
    const r = rows[n];
    buf.setUint16(i * STRIDE, r.shardIndex);
    buf.setUint32(i * STRIDE + 2, r.offset);
    buf.setUint16(i * STRIDE + 6, r.length);
  });
  const bytes = Buffer.from(buf.buffer);
  await writeFile(join(out, "order", `${name}.loc`), bytes);
  orders[name] = { path: `order/${name}.loc`, rows: numbers.length, stride: STRIDE, sha256: sha256(bytes) };

  // Where each row sits in this order, so a member list becomes a position
  // list and a filtered page is a slice rather than a search.
  const at = new Uint32Array(rows.length);
  numbers.forEach((n, i) => { at[n] = i; });

  await mkdir(join(out, "postings", name), { recursive: true });
  postings[name] = {};
  for (const facet of FACETS) {
    const values = [...members[facet.key].keys()].sort((a, b) => a - b);
    const top = values.length ? values[values.length - 1] + 1 : 0;
    // One file a facet, not one a value: a value is a ranged read into it, and
    // thirty thousand small files would be a worse site than a large one.
    // Header is the value count, then an offset for each value and one past
    // the end, so a reader takes the pair it needs and asks for that range.
    const blocks = [];
    const offsets = new Uint32Array(top + 1);
    const counts = new Uint32Array(top);
    let cursor = 0;
    for (let v = 0; v < top; v++) {
      offsets[v] = cursor;
      const held = members[facet.key].get(v);
      if (held) {
        counts[v] = held.length;
        const block = varints(held.map((n) => at[n]).sort((a, b) => a - b));
        blocks.push(block);
        cursor += block.length;
      }
    }
    offsets[top] = cursor;
    // Header: the value count, then an offset per value and one past the end,
    // then how many rows each value holds. The counts are what the filter
    // panel puts beside a chip, and a reader takes them without touching a
    // single posting.
    const header = Buffer.alloc(4);
    header.writeUInt32LE(top, 0);
    const bytes = Buffer.concat([header, Buffer.from(offsets.buffer), Buffer.from(counts.buffer), ...blocks]);
    await writeFile(join(out, "postings", name, `${facet.key}.bin`), bytes);
    postings[name][facet.key] = { path: `postings/${name}/${facet.key}.bin`, values: top, sha256: sha256(bytes) };
  }
}

// ------------------------------------------------------------------ search
// The same shape as a facet, one file per bucket rather than one per facet,
// because there are two and a half million words and nobody fetches a header
// that size to find one of them.
const search = {};
// The words are written once and the postings once per sort. Writing both
// five times costs 128 MB at three million models, which is the difference
// between a site that fits and one that does not: measured, 309 MB against
// 181 MB.
const bucketsOf = (rows) => {
  const out = new Map();
  for (const [n, row] of rows.entries()) {
    for (const word of words(row.id)) {
      const key = bucketOf(word);
      if (!out.has(key)) out.set(key, new Map());
      const held = out.get(key);
      if (!held.has(word)) held.set(word, []);
      held.get(word).push(n);
    }
  }
  return out;
};
const buckets = bucketsOf(rows);

// One file a bucket: how many words, how long the names are, then the names.
// A reader finds a word's place in this list and asks the sort it wants for
// the postings at that place.
await mkdir(join(out, "search", "words"), { recursive: true });
const order = new Map();
// What each bucket costs to fetch. A reader looking a model up by name may
// use any one of its words, and the buckets are nothing like the same size:
// at three million models `17` holds every unix timestamp a generated name
// ever carried and runs to megabytes, while `0x` is a few kilobytes. Without
// this a reader has no way to tell them apart and pays the worst word in the
// name. It is one number a bucket, under 20 kB in all.
const wordSizes = {};
let wordBytes = 0;
for (const [key, held] of buckets) {
  const names = [...held.keys()].sort();
  order.set(key, names);
  const blob = Buffer.from(names.join("\n"), "utf8");
  const head = Buffer.alloc(8);
  head.writeUInt32LE(names.length, 0);
  head.writeUInt32LE(blob.length, 4);
  const bytes = Buffer.concat([head, blob]);
  await writeFile(join(out, "search", "words", `${key}.bin`), bytes);
  wordSizes[key] = bytes.length;
  wordBytes += bytes.length;
}

// Where a word's rows are, beside its postings and in their order, for the
// sorts named here (HK-99). A posting is a position in a sort's order, and the
// order file turns a position into a place one read at a time: forty-two
// scattered reads before the first row of a search could be asked for,
// measured 2026-12-11 on the live site as half of a search's 87 requests.
// Written in the posting's own order, a page of one word is one run of this
// file. It costs eight bytes a posting, which is several times the postings
// themselves, so it is written for the order a visitor meets first and not
// for all five; a reader uses it where the root names it and the order file
// where it does not.
const PLACED = new Set(["trending"]);

for (const [name, compare] of Object.entries(SORTS)) {
  const numbers = rows.map((_, n) => n).sort((x, y) => compare(rows[x], rows[y]));
  const at = new Uint32Array(rows.length);
  numbers.forEach((n, i) => { at[n] = i; });
  await mkdir(join(out, "search", name), { recursive: true });
  let bytesWritten = 0;
  let placeBytes = 0;
  for (const [key, held] of buckets) {
    const names = order.get(key);
    const lists = names.map((w) => held.get(w).map((n) => at[n]).sort((a, b) => a - b));
    const blocks = lists.map((list) => varints(list));
    if (PLACED.has(name)) {
      // How many postings come before each word, then every posting's place,
      // laid out as an order entry is: shard, first byte, length.
      const counts = Buffer.alloc((names.length + 1) * 4);
      let before = 0;
      for (const [i, list] of lists.entries()) {
        counts.writeUInt32LE(before, i * 4);
        before += list.length;
      }
      counts.writeUInt32LE(before, names.length * 4);
      const places = new DataView(new ArrayBuffer(before * STRIDE));
      let entry = 0;
      for (const list of lists) {
        for (const position of list) {
          const r = rows[numbers[position]];
          places.setUint16(entry * STRIDE, r.shardIndex);
          places.setUint32(entry * STRIDE + 2, r.offset);
          places.setUint16(entry * STRIDE + 6, r.length);
          entry += 1;
        }
      }
      const placed = Buffer.concat([counts, Buffer.from(places.buffer)]);
      await writeFile(join(out, "search", name, `${key}.at`), placed);
      placeBytes += placed.length;
    }
    const head = Buffer.alloc((names.length + 1) * 4);
    let cursor = 0;
    for (const [i, block] of blocks.entries()) {
      head.writeUInt32LE(cursor, i * 4);
      cursor += block.length;
    }
    head.writeUInt32LE(cursor, names.length * 4);
    const bytes = Buffer.concat([head, ...blocks]);
    await writeFile(join(out, "search", name, `${key}.bin`), bytes);
    bytesWritten += bytes.length;
  }
  search[name] = { path: `search/${name}/`, buckets: buckets.size, bytes: bytesWritten + placeBytes };
  if (PLACED.has(name)) search[name].places = { suffix: ".at", stride: STRIDE, bytes: placeBytes };
}
search.words = { path: "search/words/", buckets: buckets.size, bytes: wordBytes, sizes: wordSizes };

// ------------------------------------------------------------- quicksearch
// What the header's box offers while somebody is typing, and the one thing on
// this site that has to be instant.
//
// The full search is four round trips deep: the bucket's word list, then two
// reads for the word's postings, then a read per row into the order and
// another into the roll. Measured 2026-11-16 against the published index,
// five rows: qwen 1,102 ms, llama 749 ms, mistral 1,332 ms, bert 1,140 ms.
// Every stage waits on the one before it, so no amount of parallelism inside
// a stage helps. Hugging Face answers the same box in about half a second
// from a server, measured the same day: 597, 492 and 464 ms.
//
// So this is not an index of postings at all. It is, per bucket, the names
// themselves - the most trending QUICK_ROWS models holding any word in that
// bucket, in that order, one per line. The page fetches the file the first
// time a visitor types two characters and answers every keystroke after it
// from memory, without another request. A name is all the panel draws, and
// the words to match are read back out of the name by the same rule that
// filed it, so nothing else has to be stored.
//
// It holds the head of the catalogue, not all of it. A query that finds too
// few here is handed to the full search, which reads the complete index - so
// nothing is unfindable, only un-suggested.
// Ranked the way the Models page ranks by default, so the first name the
// box offers is the first row that page would show. Hugging Face orders its
// own quicksearch the same way, by what is trending rather than by what
// matched best.
const quick = "trending";
{
  const compare = SORTS[quick];
  const ranked = rows.map((_, n) => n).sort((x, y) => compare(rows[x], rows[y]));
  // Which buckets a row touches, once per row rather than once per word.
  const held = new Map();
  for (const key of buckets.keys()) held.set(key, []);
  for (const n of ranked) {
    for (const key of new Set(quickWords(rows[n].id).map(bucketOf))) {
      const list = held.get(key);
      if (list && list.length < QUICK_ROWS) list.push(rows[n].id);
    }
  }
  await mkdir(join(out, "search", "quick"), { recursive: true });
  const sizes = {};
  let quickBytes = 0;
  for (const [key, names] of held) {
    if (!names.length) continue;
    const bytes = Buffer.from(names.join("\n"), "utf8");
    await writeFile(join(out, "search", "quick", `${key}.bin`), bytes);
    sizes[key] = bytes.length;
    quickBytes += bytes.length;
  }
  const each = Object.values(sizes);
  // The published site is the binding constraint, not this file. Measured on
  // the deploy of 2026-11-16: 863 MB of the 1024 MB GitHub allows, and the
  // assembly step refuses its own output over 950 MB. Refusing here instead
  // names the number that has to change - QUICK_ROWS in web/browsekey.mjs -
  // where the assembly step could only say the site was too big.
  const BUDGET = 64e6;
  if (quickBytes > BUDGET) {
    throw new Error(`quicksearch is ${(quickBytes / 1e6).toFixed(1)} MB over ${each.length} buckets, past the ${BUDGET / 1e6} MB it is allowed `
      + `beside a roll this size; lower QUICK_ROWS in web/browsekey.mjs (it is ${QUICK_ROWS}) or raise this budget with the site's own figure in hand`);
  }
  search.quick = {
    path: "search/quick/",
    sort: quick,
    rows: QUICK_ROWS,
    buckets: each.length,
    bytes: quickBytes,
    // The largest file is what the slowest first keystroke waits for, so the
    // figure a reader would want is stated rather than left to be computed.
    largest: each.length ? Math.max(...each) : 0,
    sizes,
  };
}

await writeFile(join(out, "root.json"), JSON.stringify({
  format: "hologram.hub.browse/v2",
  built: new Date().toISOString(),
  // Named so a reader can check this index against the roll it came from
  // rather than taking it on trust.
  roll: { window: root.window, counts: root.counts, built: root.built },
  dictionaries: root.dictionaries,
  // What a row's browse array means, by position, so a reader need not read
  // this file's source to understand its output.
  fields: ["modified", "task", "library", "license", "languages", "parameters", "downloads", "likes", "trending"],
  pageSize: 42,
  // The buckets the parameter and recency filters are cut at, so a reader
  // turns the interface's range back into a union of values without guessing.
  buckets: { parameters: PARAM_STOPS, recencyDays: RECENCY_DAYS },
  // The shards an order entry's shard number points into, relative to this
  // file. Their paths are listed rather than patterned only if the roll ever
  // stops naming them the way it does: 2,048 literal names cost 43 kB of a
  // 110 kB root to say what `shards/%03x.ndjson` says in a line, and this
  // file is the first request of every page load.
  rows: { count: rows.length, from: "../roll/", shards: shardNames },
  orders,
  postings,
  // A search term is looked up in the bucket its first two characters name.
  search,
}));

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const orderBytes = rows.length * STRIDE * Object.keys(orders).length;
let postingBytes = 0;
for (const sort of Object.values(postings)) for (const f of Object.values(sort)) postingBytes += (await readFile(join(out, f.path))).length;
const values = Object.values(postings[Object.keys(postings)[0]]).reduce((a, f) => a + f.values, 0);
const searchBytes = Object.values(search).reduce((a, x) => a + x.bytes, 0);
const rootBytes = (await readFile(join(out, "root.json"))).length;
console.log(`browse-index: ${rows.length} rows | root ${(rootBytes / 1e3).toFixed(1)} kB `
  + `| ${Object.keys(orders).length} orders ${mb(orderBytes)} holding where each row is | postings ${mb(postingBytes)} over ${values} values `
  + `| search ${mb(searchBytes)}, of which quicksearch ${mb(search.quick.bytes)} over ${search.quick.buckets} buckets, largest ${(search.quick.largest / 1e3).toFixed(0)} kB `
  + `| total ${mb(orderBytes + postingBytes + searchBytes)} beside the roll`);
