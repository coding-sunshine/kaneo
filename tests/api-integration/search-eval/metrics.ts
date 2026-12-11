/** Share of the expected keys found in the first `k` ranked keys. 1 when nothing is expected. */
export function recallAtK(ranked: string[], expected: string[], k = 5) {
  if (expected.length === 0) return 1;
  const top = new Set(ranked.slice(0, k));
  return expected.filter((key) => top.has(key)).length / expected.length;
}

/** 1 / rank of the first expected key in the list, 0 when none appears. */
export function reciprocalRank(ranked: string[], expected: string[]) {
  const at = ranked.findIndex((key) => expected.includes(key));
  return at === -1 ? 0 : 1 / (at + 1);
}

export const mean = (values: number[]) =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
