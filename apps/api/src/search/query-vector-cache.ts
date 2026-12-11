type Entry = { vector: Promise<number[]>; at: number };

/**
 * A small least-recently-used cache of query vectors. A repeated search (typing
 * back and forth, the same question from the web page and the API) costs one
 * embedding call, not one per request. A failed call is not kept.
 */
export function createQueryVectorCache(
  options: { max?: number; ttlMs?: number } = {},
) {
  const { max = 200, ttlMs = 10 * 60_000 } = options;
  const entries = new Map<string, Entry>();
  return {
    async get(
      workspaceId: string,
      query: string,
      embed: () => Promise<number[]>,
    ): Promise<number[]> {
      const key = `${workspaceId}\u0000${query.trim().toLowerCase().replace(/\s+/g, " ")}`;
      const held = entries.get(key);
      if (held && Date.now() - held.at < ttlMs) {
        // Reinsert so the map order stays least recently used first.
        entries.delete(key);
        entries.set(key, held);
        return held.vector;
      }
      entries.delete(key);
      const vector = embed();
      entries.set(key, { vector, at: Date.now() });
      vector.catch(() => {
        if (entries.get(key)?.vector === vector) entries.delete(key);
      });
      while (entries.size > max) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      return vector;
    },
  };
}

/** The cache the search uses. */
export const queryVectors = createQueryVectorCache();
