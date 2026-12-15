import { askEmailsEnabled, needsYou } from "../notification/needs-you";

// Types added after the immediate email existed: it never carries them.
const NO_IMMEDIATE_EMAIL = [
  "task_updated",
  "design_review_requested",
  "design_review_approved",
  "ask_answered",
];

/**
 * Whether a notification gets its own email. Rows for people who only follow
 * the task (`eventData.following`) and the newer types stay in the inbox and
 * on the other channels; the grouped "needs you" email covers a needs-you row
 * for anyone who has it on.
 */
export function usesImmediateEmail(
  notification: { type: string; eventData: unknown },
  askEmailEnabled: boolean,
) {
  if (NO_IMMEDIATE_EMAIL.includes(notification.type)) return false;
  if ((notification.eventData as { following?: unknown } | null)?.following)
    return false;
  return !(askEmailsEnabled() && askEmailEnabled && needsYou(notification));
}
