import { inArray, or, sql } from "drizzle-orm";
import { isSmtpConfigured } from "@kaneo/email";
import { notificationTable } from "../database/schema";
import { z } from "../openapi";

/** What the sender wants from the person, stored in `eventData.ask`. */
export const askSchema = z.object({
  text: z.string().trim().min(1).max(280),
  kind: z.enum(["do", "decide", "review", "answer"]),
  neededBy: z.iso.date().optional(),
});
export type Ask = z.infer<typeof askSchema>;

/** Always need the person. Other types (a comment, an answer) do only when `eventData.needsYou` is true. */
export const NEEDS_YOU_TYPES = [
  "task_created",
  "task_assignee_changed",
  "task_mention",
  "document_mention",
  "design_review_requested",
];

export function needsYou(row: { type: string; eventData: unknown }) {
  return (
    NEEDS_YOU_TYPES.includes(row.type) ||
    (row.eventData as { needsYou?: unknown } | null)?.needsYou === true
  );
}

/** The same rule as `needsYou`, for a query on the notification table. */
export const needsYouCondition = () =>
  or(
    inArray(notificationTable.type, NEEDS_YOU_TYPES),
    sql`${notificationTable.eventData}->>'needsYou' = 'true'`,
  );

/** Off unless the instance opts in, so an upgrade never starts emailing people. */
export const askEmailsEnabled = () =>
  process.env.ASK_EMAILS === "true" && isSmtpConfigured();
