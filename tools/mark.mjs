// Writes the H mark (web/mark.mjs) into the files that cannot import it: the boot screen of the two page shells, the
// proof page's spec panel, and the rules in the two stylesheets. `--check` changes nothing and fails if any copy differs,
// so the mark has one source.
//
//   node tools/mark.mjs           write every copy
//   node tools/mark.mjs --check   fail unless every copy is what web/mark.mjs gives
import { readFile, writeFile } from "node:fs/promises";
import { markCss, markSvg } from "../web/mark.mjs";

const at = (p) => new URL(`../${p}`, import.meta.url);
const CSS_START = "/* The H mark: written by tools/mark.mjs from web/mark.mjs. */\n", CSS_END = "\n/* End of the H mark. */";
const svg = markSvg(), css = markCss();
const copies = [
  ["web/index.html", /<svg class="hmark"[^]*?<\/svg>/, svg],
  ["web/404.html", /<svg class="hmark"[^]*?<\/svg>/, svg],
  ["site/page.template.html", /<svg class="hmark"[^]*?<\/svg>/, svg],
  ["web/hub.css", /\/\* The H mark: written by tools\/mark\.mjs[^]*?\/\* End of the H mark\. \*\//, CSS_START + css + CSS_END],
  ["site/prism-page.css", /\/\* The H mark: written by tools\/mark\.mjs[^]*?\/\* End of the H mark\. \*\//, CSS_START + css + CSS_END],
];
const check = process.argv.includes("--check");
let stale = [];
for (const [file, where, want] of copies) {
  const text = await readFile(at(file), "utf8");
  const found = text.match(new RegExp(where.source, "g")) ?? [];
  if (found.length !== 1) throw new Error(`${file} must hold the mark exactly once (found ${found.length})`);
  if (found[0] === want) continue;
  stale.push(file);
  if (!check) await writeFile(at(file), text.replace(where, () => want));
}
if (check && stale.length) { console.error(`not the mark web/mark.mjs gives: ${stale.join(", ")}; run node tools/mark.mjs`); process.exit(1); }
console.log(check ? `the H mark: ${copies.length} copies, each web/mark.mjs's` : stale.length ? `wrote ${stale.join(", ")}` : "every copy already current");
