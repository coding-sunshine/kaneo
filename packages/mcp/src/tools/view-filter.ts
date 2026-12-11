// Applies a saved view's filter blob to tasks. Mirrors the web app's
// taskMatchesFilters for the keys it supports; the rest are reported back.

export type ViewTask = {
  id: string;
  title?: string;
  status: string;
  priority?: string | null;
  userId?: string | null;
  dueDate?: string | null;
  cycleId?: string | null;
  labels?: Array<{ id: string; name?: string }>;
};

export type ViewFilters = {
  status?: string[];
  priority?: string[];
  assignee?: string[];
  dueDate?: string[];
  labels?: string[];
  cycle?: string[];
  workable?: boolean;
  blocked?: boolean;
  negated: Set<string>;
  matchAny: boolean;
};

const LIST_KEYS = [
  "status",
  "priority",
  "assignee",
  "dueDate",
  "labels",
  "cycle",
] as const;
const FLAG_KEYS = ["workable", "blocked"] as const;
const IGNORED_KEYS = [
  "startDate",
  "createdAt",
  "estimate",
  "workProject",
  "statusAge",
  "customFields",
] as const;

export function parseViewFilters(raw: unknown): {
  filters: ViewFilters;
  applied: string[];
  ignored: string[];
} {
  const filters: ViewFilters = { negated: new Set(), matchAny: false };
  const applied: string[] = [];
  const ignored: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { filters, applied, ignored };
  const src = raw as Record<string, unknown>;
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

  for (const key of LIST_KEYS) {
    const values = strings(src[key]);
    if (values.length) {
      filters[key] = values;
      applied.push(key);
    }
  }
  for (const key of FLAG_KEYS) {
    if (src[key] === true) {
      filters[key] = true;
      applied.push(key);
    }
  }
  for (const key of IGNORED_KEYS) {
    const v = src[key];
    const active =
      key === "customFields"
        ? !!v &&
          typeof v === "object" &&
          Object.values(v).some((x) => Array.isArray(x) && x.length > 0)
        : strings(v).length > 0;
    if (active) ignored.push(key);
  }
  filters.negated = new Set(strings(src.negated));
  filters.matchAny = src.matchAny === true;
  return { filters, applied, ignored };
}

export type FilterContext = {
  today: Date;
  blockedTaskIds?: ReadonlySet<string>;
  /** 0 = Sunday, the web app's default. */
  weekStartsOn?: number;
};

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function weekBounds(reference: Date, weekStartsOn: number) {
  const start = new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate() - ((reference.getDay() - weekStartsOn + 7) % 7),
  );
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 6,
  );
  return { start: dayKey(start), end: dayKey(end) };
}

const validDay = (s: string | undefined): s is string =>
  !!s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function matchesDue(due: string, value: string, ctx: FilterContext): boolean {
  const parsed = new Date(due);
  if (Number.isNaN(parsed.getTime())) return false;
  const day = dayKey(parsed);
  const todayKey = dayKey(ctx.today);
  const weekStartsOn = ctx.weekStartsOn ?? 0;
  const inWeek = (weeksAhead: number) => {
    const ref = new Date(
      ctx.today.getFullYear(),
      ctx.today.getMonth(),
      ctx.today.getDate() + 7 * weeksAhead,
    );
    const { start, end } = weekBounds(ref, weekStartsOn);
    return day >= start && day <= end;
  };
  switch (value) {
    case "dueThisWeek":
    case "week":
      return inWeek(0);
    case "dueNextWeek":
      return inWeek(1);
    case "overdue":
      return day < todayKey;
    case "today":
      return day === todayKey;
  }
  const [operator, date, end, ...rest] = value.split(":");
  if (rest.length || !validDay(date)) return false;
  switch (operator) {
    case "exact":
      return end === undefined && day === date;
    case "before":
      return end === undefined && day < date;
    case "after":
      return end === undefined && day > date;
    case "range":
      return validDay(end) && end >= date && day >= date && day <= end;
    default:
      return false;
  }
}

export function taskMatchesView(
  task: ViewTask,
  f: ViewFilters,
  ctx: FilterContext,
): boolean {
  const results: boolean[] = [];
  const passes = (subject: string, matches: boolean) =>
    f.negated.has(subject) ? !matches : matches;

  if (f.dueDate && !task.dueDate) {
    // A missing date only matches an explicit, positive "no due date".
    results.push(!f.negated.has("dueDate") && f.dueDate.includes("noDueDate"));
  } else if (f.dueDate) {
    const due = task.dueDate as string;
    results.push(
      passes(
        "dueDate",
        f.dueDate.some((v) => v !== "noDueDate" && matchesDue(due, v, ctx)),
      ),
    );
  }
  if (f.status) results.push(passes("status", f.status.includes(task.status)));
  if (f.priority)
    results.push(passes("priority", f.priority.includes(task.priority ?? "")));
  if (f.assignee)
    results.push(passes("assignee", f.assignee.includes(task.userId ?? "")));
  if (f.cycle)
    results.push(passes("cycle", f.cycle.includes(task.cycleId ?? "")));
  if (f.labels) {
    const wanted = f.labels;
    results.push(
      passes(
        "labels",
        (task.labels ?? []).some((l) => wanted.includes(l.id)),
      ),
    );
  }
  const isBlocked = ctx.blockedTaskIds?.has(task.id) ?? false;
  if (f.workable) results.push(passes("workable", !isBlocked));
  if (f.blocked) results.push(passes("blocked", isBlocked));

  if (results.length === 0) return true;
  return f.matchAny ? results.some(Boolean) : results.every(Boolean);
}

export function filterTasks<T extends ViewTask>(
  tasks: T[],
  filters: ViewFilters,
  ctx: FilterContext,
): T[] {
  return tasks.filter((t) => taskMatchesView(t, filters, ctx));
}

export type TaskRelation = {
  sourceTaskId: string;
  targetTaskId: string;
  relationType: string;
};

/** Task ids blocked by at least one open "blocks" relation. */
export function blockedTaskIds(
  openTaskIds: ReadonlySet<string>,
  relations: readonly TaskRelation[],
): Set<string> {
  const blocked = new Set<string>();
  for (const r of relations) {
    if (r.relationType !== "blocks") continue;
    if (r.sourceTaskId === r.targetTaskId) continue;
    if (openTaskIds.has(r.sourceTaskId)) blocked.add(r.targetTaskId);
  }
  return blocked;
}
