// A skill is a folder that holds SKILL.md, and the file's own front matter names it (HK-94). Nothing here asks a
// network or a model: a skill is read from the bytes of one file, and a bucket's skills from its file listing.

// The folders of a listing that hold SKILL.md, each once, in the listing's order. `under` is the folder the listing
// was taken from, which is itself a skill and not one of its own.
export function skillsIn(entries, under = "") {
  const found = [];
  for (const e of entries) {
    if (e.type !== "file" || !/(^|\/)SKILL\.md$/.test(e.path)) continue;
    const folder = e.path.replace(/\/?SKILL\.md$/, "");
    if (folder !== under && !found.includes(folder)) found.push(folder);
  }
  return found;
}

// One field of the front matter: the text on its line, or the indented lines under a `>` or `|` marker joined by
// spaces. Quotes around a whole value are not part of it.
function field(matter, key) {
  const lines = matter.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (at < 0) return "";
  let value = lines[at].slice(key.length + 1).trim();
  if (value === "" || /^[>|][+-]?$/.test(value)) {
    const block = [];
    for (const line of lines.slice(at + 1)) {
      if (/^\s+\S/.test(line)) block.push(line.trim());
      else if (line.trim() !== "") break;
    }
    value = block.join(" ");
  }
  return value.replace(/^(["'])(.*)\1$/, "$2");
}

// The skill a SKILL.md declares: its name and description. A file without front matter, or without a name in it,
// declares none, and its folder is plain files.
export function skillOf(text) {
  const matter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!matter) return null;
  const name = field(matter[1], "name");
  return name ? { name, description: field(matter[1], "description") } : null;
}

// The rows a query finds: those whose text holds every word of it, in the order given, and no more than `most`.
// A row matches on what it is called, never on a part of a word list some other row supplied.
export function found(rows, q, most) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return rows.filter((row) => words.every((w) => row.text.toLowerCase().includes(w))).slice(0, most);
}
