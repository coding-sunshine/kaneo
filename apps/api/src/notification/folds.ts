import { sql } from "drizzle-orm";
import { notificationTable } from "../database/schema";
import type { Fold } from "./fold-notification";

const ASSIGNMENT = ["task_created", "task_assignee_changed"];
const TEN_MINUTES = 10 * 60 * 1000;

type Data = Record<string, unknown>;
const dataOf = (value: unknown): Data =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Data)
    : {};

// An assignment and a mention of the same person on the same task from the
// same sender are one piece of news: keep the assignment, carry the mention's
// details on it. Two senders, an unknown sender or two asks stay two rows, so
// the answer goes to the right person.
const assignmentAndMention = (incomingType: string): Fold => ({
  types: ASSIGNMENT.includes(incomingType) ? ["task_mention"] : ASSIGNMENT,
  withinMs: TEN_MINUTES,
  notEmailed: true,
  deliver: true,
  match: (input) => {
    const { actorId, ask } = dataOf(input.eventData);
    if (typeof actorId !== "string") return sql`false`;
    return sql`${notificationTable.eventData}->>'actorId' = ${actorId}${
      ask ? sql` and ${notificationTable.eventData}->'ask' is null` : sql``
    }`;
  },
  merge: (existing, input) => {
    const earlier = dataOf(existing.eventData);
    const later = dataOf(input.eventData);
    const incomingIsAssignment = ASSIGNMENT.includes(incomingType);
    const mention = incomingIsAssignment ? earlier : later;
    const merged: Data = { ...(incomingIsAssignment ? later : earlier) };
    for (const key of ["mentionerName", "commentPreview"])
      if (mention[key] !== undefined) merged[key] = mention[key];
    const ask = earlier.ask ?? later.ask;
    if (ask !== undefined) merged.ask = ask;
    return {
      type: incomingIsAssignment ? incomingType : existing.type,
      eventData: merged,
    };
  },
});

// The editor autosaves, so repeated edits stay one unread row.
const taskUpdated: Fold = {
  types: ["task_updated"],
  merge: (existing, input) => {
    const earlier = dataOf(existing.eventData);
    const later = dataOf(input.eventData);
    const fields = new Set([
      ...((earlier.fields as string[] | undefined) ?? []),
      ...((later.fields as string[] | undefined) ?? []),
    ]);
    return {
      type: "task_updated",
      eventData: { ...earlier, ...later, fields: [...fields] },
    };
  },
};

export function foldFor(type: string | undefined): Fold | undefined {
  if (type === "task_updated") return taskUpdated;
  if (type === "task_mention" || (type && ASSIGNMENT.includes(type)))
    return assignmentAndMention(type);
  return undefined;
}
