const STEPS_MS = [5, 15, 60].map((minutes) => minutes * 60_000);
const LAST_STEP_MS = 60 * 60_000;

// In process memory: a restart clears it, which only costs one early retry.
const failures = new Map<string, { count: number; until: number }>();

/** Whether a person is still waiting out the pause after a failed send. */
export const isBackedOff = (userId: string, now: Date) =>
  (failures.get(userId)?.until ?? 0) > now.getTime();

export function recordFailure(userId: string, now: Date) {
  const count = (failures.get(userId)?.count ?? 0) + 1;
  failures.set(userId, {
    count,
    until: now.getTime() + (STEPS_MS[count - 1] ?? LAST_STEP_MS),
  });
}

export const recordSuccess = (userId: string) => failures.delete(userId);

export const resetAskEmailBackoff = () => failures.clear();
