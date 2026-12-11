// The Compute page's two decisions, carried out exactly as the kernel's rule tables say (HK-102 hubLocal, HK-103
// hubOrder). The tables (app/tools/specs/) are what the kernel's model is rendered from and Lean proves;
// tests/compute/words.mjs holds this file to them on every request, sharing no code.
//
// Nothing here measures a provider or ranks one: the reader picks one fact, and the rows are put in the order that
// fact gives. A fact a provider's own pages do not state is `null`, never zero, and such a row is listed after every
// row that states it.

// What is done with an AI tool running on the person's own machine.
export function localDecision({ answers, speaks, stays, prompt, model }) {
  if (answers === "silent") return "absent";
  if (speaks === "other") return "skip";
  if (stays === "shared" && prompt === "private") return "skip";
  if (model === "absent") return "skip";
  if (speaks === "receipts") return "check";
  return "use";
}

// Which of two providers is listed first, by one fact.
export function orderDecision({ first, second, size, want }) {
  if (first === "absent" && second === "absent") return "level";
  if (first === "absent") return "after";
  if (second === "absent") return "before";
  if (size === "equal") return "level";
  if (size === "less" && want === "low") return "before";
  if (size === "more" && want === "high") return "before";
  return "after";
}

// The whole number a row states for a fact, or null when its pages state none. `ranks` are the page's own two
// scales, how strong the evidence is and how near the compute runs, which are words and so are numbered by the screen.
export function fact(row, key, ranks = {}) {
  if (key.startsWith("price:")) {
    const p = row.same_model?.[key.slice(6)];
    return p && Number.isInteger(p.input) && Number.isInteger(p.output) ? p.input + p.output : null;
  }
  if (key === "context" || key === "models") return Number.isInteger(row[key]) ? row[key] : null;
  if (key === "evidence" || key === "kind") {
    const at = (ranks[key] ?? []).indexOf(row[key]);
    return at < 0 ? null : at;
  }
  return null;
}

const stated = (n) => (n === null ? "absent" : "stated");
const byName = (a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);

// The rows in the order one fact gives, ties by name. With no fact chosen, by name alone.
export function sorted(rows, key, want, ranks) {
  if (!key) return [...rows].sort(byName);
  return [...rows].sort((a, b) => {
    const x = fact(a, key, ranks), y = fact(b, key, ranks);
    const size = x === null || y === null || x === y ? "equal" : x < y ? "less" : "more";
    const answer = orderDecision({ first: stated(x), second: stated(y), size, want });
    return answer === "before" ? -1 : answer === "after" ? 1 : byName(a, b);
  });
}

// Millionths of a dollar per million tokens, as dollars. Nothing stated stays nothing: the page writes its own
// words for that, and never a zero.
export function dollars(millionths) {
  if (!Number.isInteger(millionths)) return null;
  const whole = Math.floor(millionths / 1e6), rest = String(millionths % 1e6).padStart(6, "0").replace(/0{0,4}$/, "");
  return `$${whole}.${rest}`;
}

// Asks a tool on this machine for its model list. Any failure, a refusal by the browser included, is silence.
export async function probe(local, get = fetch) {
  if (!local?.address || !local.probe) return { answers: "silent", models: [] };
  try {
    const r = await get(local.address + local.probe, { signal: AbortSignal.timeout(2500), credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) return { answers: "silent", models: [] };
    const body = await r.json();
    const list = Array.isArray(body?.data) ? body.data : [];
    return { answers: "yes", models: list.map((m) => String(m?.id ?? "")).filter(Boolean) };
  } catch {
    return { answers: "silent", models: [] };
  }
}

// What the page says of a local tool after asking it. The page sends no prompt, so it judges as for a private one:
// what it shows as usable is usable whatever the person types.
export function localStatus(local, asked) {
  return localDecision({
    answers: asked.answers, speaks: local.speaks, stays: local.stays, prompt: "private",
    model: asked.models.length ? "served" : "absent",
  });
}
