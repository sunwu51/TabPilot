// Playground localStorage is kept as ordered [key, value] string pairs.
export function normalizePlaygroundStorageEntries(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(entry => Array.isArray(entry) && entry.length === 2)
    .map(([key, item]) => [String(key), String(item)]);
}

/**
 * Normalize a change batch: `clear` empties the store first, then each [key, value]
 * pair is applied in order, where a null value removes the key.
 */
export function normalizePlaygroundStorageChanges(value) {
  const changes = Array.isArray(value?.changes)
    ? value.changes
      .filter(change => Array.isArray(change) && change.length === 2 && (change[1] === null || typeof change[1] === "string"))
      .map(([key, item]) => [String(key), item])
    : [];
  return { clear: value?.clear === true, changes };
}

// Applies batches on top of the latest saved entries, so concurrent tabs only
// override the keys they actually changed instead of each other's whole snapshot.
export function applyPlaygroundStorageChanges(entries, batches) {
  const data = new Map(normalizePlaygroundStorageEntries(entries));
  for (const batch of batches) {
    const { clear, changes } = normalizePlaygroundStorageChanges(batch);
    if (clear) data.clear();
    for (const [key, item] of changes) {
      if (item === null) data.delete(key);
      else data.set(key, item);
    }
  }
  return [...data];
}
