// The number of models, one thing wherever a page shows it (HK-105): the rows of the published browse index, shown
// only when the index's own figures agree. The decision is the kernel's hubCount rule table (app/tools/specs/), which
// Lean proves; tests/browse/count.mjs holds this file to it on every request, sharing no code.

// Whether a page shows the number.
export function countDecision({ index, orders, listed }) {
  if (index === "unread") return "hide";
  if (orders === "differ") return "hide";
  if (listed === "differ") return "hide";
  return "show";
}

// The facts hubCount judges by, read off a browse index root.
export function countFacts(root) {
  const n = root?.rows?.count;
  if (!Number.isInteger(n) || n < 0) return { index: "unread", orders: "differ", listed: "differ" };
  const orders = Object.values(root.orders ?? {});
  return {
    index: "read",
    orders: orders.length > 0 && orders.every((o) => o.rows === n) ? "agree" : "differ",
    listed: root.roll?.counts?.listed === n ? "agree" : "differ",
  };
}

// The number of models to show, or null when none may be shown.
export const modelCount = (root) => (countDecision(countFacts(root)) === "show" ? root.rows.count : null);

// A count in short, never more than the count itself: 3,248,961 is 3.2M and 3,299,999 is still 3.2M. A short
// figure that rounded up would claim models the catalogue does not hold.
export function shortCount(n = 0) {
  if (!Number.isInteger(n) || n < 1000) return String(n);
  const [unit, letter] = n >= 1e6 ? [1e6, "M"] : [1e3, "k"];
  const tenths = Math.floor((n * 10) / unit);
  if (tenths >= 1000) return `${Math.floor(tenths / 10)}${letter}`;
  return `${Math.floor(tenths / 10)}${tenths % 10 ? `.${tenths % 10}` : ""}${letter}`;
}
