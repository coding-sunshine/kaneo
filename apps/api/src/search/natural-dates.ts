// Date phrases for search queries. All math is UTC and weeks start on Monday.
// `since` is inclusive and `until` is exclusive.
const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export type DatePhraseMatch = {
  consumed: number;
  since?: Date;
  until?: Date;
};

function startOfDay(date: Date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * DAY_MS);
}

function startOfWeek(date: Date) {
  const day = startOfDay(date);
  return addDays(day, -((day.getUTCDay() + 6) % 7));
}

// Most recent occurrence of the weekday, today included.
function lastWeekday(name: string, now: Date) {
  const target = WEEKDAYS.indexOf(name);
  if (target < 0) return null;
  const today = startOfDay(now);
  return addDays(today, -((today.getUTCDay() - target + 7) % 7));
}

function parseIsoDate(word: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return date;
}

function boundary(word: string | undefined, now: Date) {
  if (!word) return null;
  const lower = word.toLowerCase();
  return parseIsoDate(lower) ?? lastWeekday(lower, now);
}

/** Reads a date phrase at the start of `words`, or returns null. */
export function parseDatePhrase(
  words: string[],
  now: Date,
): DatePhraseMatch | null {
  const first = words[0]?.toLowerCase();
  const second = words[1]?.toLowerCase();
  const today = startOfDay(now);

  if (first === "today") {
    return { consumed: 1, since: today, until: addDays(today, 1) };
  }
  if (first === "yesterday") {
    return { consumed: 1, since: addDays(today, -1), until: today };
  }
  if (first === "this" && second === "week") {
    const start = startOfWeek(now);
    return { consumed: 2, since: start, until: addDays(start, 7) };
  }
  if (first === "last" && second === "week") {
    const start = startOfWeek(now);
    return { consumed: 2, since: addDays(start, -7), until: start };
  }
  if (first === "last" && /^\d+$/.test(second ?? "")) {
    const unit = words[2]?.toLowerCase();
    const n = Number(second);
    if ((unit === "days" || unit === "day") && n >= 1 && n <= MAX_DAYS) {
      return { consumed: 3, since: addDays(now, -n) };
    }
    return null;
  }
  if (first === "since") {
    const date = boundary(second, now);
    return date && { consumed: 2, since: date };
  }
  if (first === "before") {
    const date = boundary(second, now);
    return date && { consumed: 2, until: date };
  }
  return null;
}
