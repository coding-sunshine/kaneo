/** The operators the server read out of a search box string (dates arrive as ISO text). */
export type ParsedSearch = {
  text?: string;
  phrases?: string[];
  status?: string;
  assignees?: string[];
  labels?: string[];
  ticket?: { key?: string; number: number };
  since?: string;
  until?: string;
};

export type QueryChip = {
  id: string;
  kind:
    | "status"
    | "assignee"
    | "label"
    | "phrase"
    | "ticket"
    | "since"
    | "until";
  value: string;
  /** Dates come from natural words, so there is no fixed token to cut out. */
  removable: boolean;
};

export function buildQueryChips(parsed: ParsedSearch | undefined): QueryChip[] {
  if (!parsed) return [];
  const chip = (
    kind: QueryChip["kind"],
    value: string,
    removable = true,
  ): QueryChip => ({ id: `${kind}:${value}`, kind, value, removable });
  return [
    ...(parsed.status ? [chip("status", parsed.status)] : []),
    ...(parsed.assignees ?? []).map((v) => chip("assignee", v)),
    ...(parsed.labels ?? []).map((v) => chip("label", v)),
    ...(parsed.phrases ?? []).map((v) => chip("phrase", v)),
    ...(parsed.ticket
      ? [
          chip(
            "ticket",
            parsed.ticket.key
              ? `${parsed.ticket.key}-${parsed.ticket.number}`
              : `#${parsed.ticket.number}`,
          ),
        ]
      : []),
    ...(parsed.since ? [chip("since", parsed.since.slice(0, 10), false)] : []),
    ...(parsed.until ? [chip("until", parsed.until.slice(0, 10), false)] : []),
  ];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function tokenPatterns(chip: QueryChip): string[] {
  const v = escape(chip.value);
  switch (chip.kind) {
    case "status":
    case "label":
      return [`${chip.kind}:(?:"${v}"|${v})`];
    case "assignee":
      return [`@${v}`];
    case "phrase":
      return [`"${v}"`];
    case "ticket": {
      const number = chip.value.match(/(\d+)$/)?.[1];
      return [v, ...(number ? [`#${number}`] : [])];
    }
    default:
      return [];
  }
}

/** The query without the chip's token; unchanged when the token is not in it. */
export function removeChipFromQuery(query: string, chip: QueryChip): string {
  for (const pattern of tokenPatterns(chip)) {
    const re = new RegExp(`(^|\\s)${pattern}(?=\\s|$)`, "i");
    if (re.test(query))
      return query.replace(re, "$1").replace(/\s+/g, " ").trim();
  }
  return query;
}
