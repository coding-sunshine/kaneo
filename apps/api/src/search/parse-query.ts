import { parseDatePhrase } from "./natural-dates";

// Each @handle costs a lookup and each label a filter; extras are dropped.
const MAX_OPERATORS = 5;

export type ParsedSearchQuery = {
  text: string;
  phrases: string[];
  status?: string;
  assignees: string[];
  labels: string[];
  ticket?: { key?: string; number: number };
  since?: Date;
  until?: Date;
};

type Token = { value: string; quoted: boolean; phrase: boolean };

// Splits on whitespace outside double quotes. A quote with no closing partner
// is dropped and its text stays ordinary.
function tokenize(raw: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < raw.length) {
    if (/\s/.test(raw.charAt(i))) {
      i++;
      continue;
    }
    let value = "";
    let quoted = false;
    let plain = false;
    while (i < raw.length && !/\s/.test(raw.charAt(i))) {
      if (raw.charAt(i) === '"') {
        const close = raw.indexOf('"', i + 1);
        if (close !== -1) {
          value += raw.slice(i + 1, close);
          quoted = true;
          i = close + 1;
          continue;
        }
        i++;
        continue;
      }
      value += raw.charAt(i++);
      plain = true;
    }
    tokens.push({ value: value.trim(), quoted, phrase: quoted && !plain });
  }
  return tokens.filter((t) => t.value !== "");
}

const OPERATOR = /^(status|label):(.+)$/is;
const HANDLE = /^@([\p{L}\p{N}._-]+)$/u;
const HASH_NUMBER = /^#(\d+)$/;
const SHORT_ID = /^([A-Za-z][A-Za-z0-9]+)-(\d+)$/;

/** Pulls operators, ticket ids, phrases and dates out of a search box string. */
export function parseSearchQuery(raw: string, now: Date): ParsedSearchQuery {
  const result: ParsedSearchQuery = {
    text: "",
    phrases: [],
    assignees: [],
    labels: [],
  };
  const tokens = tokenize(raw);
  const text: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;

    if (token.phrase) {
      result.phrases.push(token.value);
      text.push(token.value);
      continue;
    }
    if (token.quoted) {
      // A quoted value after an operator, like label:"tech debt".
      const op = OPERATOR.exec(token.value);
      if (op && applyOperator(result, op[1] ?? "", op[2] ?? "")) continue;
      text.push(token.value);
      continue;
    }

    const op = OPERATOR.exec(token.value);
    if (op && applyOperator(result, op[1] ?? "", op[2] ?? "")) continue;

    const handle = HANDLE.exec(token.value);
    if (handle) {
      const name = handle[1] ?? "";
      if (result.assignees.length < MAX_OPERATORS)
        result.assignees.push(name.toLowerCase() === "me" ? "me" : name);
      continue;
    }

    const hash = HASH_NUMBER.exec(token.value);
    if (hash) {
      result.ticket = { number: Number(hash[1]) };
      continue;
    }
    const short = SHORT_ID.exec(token.value);
    if (short) {
      result.ticket = {
        key: (short[1] ?? "").toUpperCase(),
        number: Number(short[2]),
      };
      continue;
    }

    const words: string[] = [];
    for (const t of tokens.slice(i, i + 3)) {
      if (t.quoted) break;
      words.push(t.value);
    }
    const date = parseDatePhrase(words, now);
    if (date) {
      if (date.since) result.since = date.since;
      if (date.until) result.until = date.until;
      i += date.consumed - 1;
      continue;
    }

    text.push(token.value);
  }

  result.text = text.join(" ");
  return result;
}

function applyOperator(result: ParsedSearchQuery, key: string, value: string) {
  const v = value.trim();
  if (!v) return false;
  if (key.toLowerCase() === "status") result.status = v;
  else if (result.labels.length < MAX_OPERATORS) result.labels.push(v);
  return true;
}
