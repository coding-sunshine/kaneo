/** Runs `work` over `items` a fixed number at a time, so a big channel never opens hundreds of requests at once. */
export async function sendInBatches<T>(
  items: T[],
  size: number,
  work: (item: T) => Promise<void>,
) {
  for (let i = 0; i < items.length; i += size)
    await Promise.all(items.slice(i, i + size).map(work));
}
