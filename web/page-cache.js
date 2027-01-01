// In-memory page cache + in-flight guard, kept dependency-free so the
// responsiveness logic can be unit-tested outside the DOM.
//
// Page cache: stores the last rendered HTML per section so revisiting a
// section paints instantly, then refreshes in the background
// (stale-while-revalidate). Entries younger than freshMs are painted
// without a background refresh, so rapid back-and-forth navigation does
// not refetch. Any successful mutation clears the cache (see api() in
// app.js), and leaving a page snapshots its current HTML, so optimistic
// updates are what a revisit paints first.
export function createPageCache({ maxEntries = 12, freshMs = 10000, now = () => Date.now() } = {}) {
  const entries = new Map(); // page -> {value, at}; insertion order = LRU order
  return {
    get(page) {
      const entry = entries.get(page);
      if (!entry) return undefined;
      entries.delete(page);
      entries.set(page, entry); // mark most-recently used
      return entry;
    },
    set(page, value) {
      entries.delete(page);
      entries.set(page, { value, at: now() });
      while (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value);
      }
    },
    isFresh(entry) {
      return !!entry && now() - entry.at < freshMs;
    },
    delete(page) { entries.delete(page); },
    clear() { entries.clear(); },
    get size() { return entries.size; },
  };
}

// Runs fn only if no run with the same key is already in flight.
// Returns false (without calling fn) when busy, otherwise fn's result.
// The key is always released, including when fn throws/rejects.
export function createInFlightGuard() {
  const busy = new Set();
  return {
    isBusy(key) { return busy.has(key); },
    async run(key, fn) {
      if (busy.has(key)) return false;
      busy.add(key);
      try { return await fn(); }
      finally { busy.delete(key); }
    },
  };
}
