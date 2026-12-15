import { retryStorageCleanup } from "../storage/cleanup-queue";
import { cleanupDraftUploads } from "./draft-upload-cleanup";
import { replayDeferredIssueEdits } from "../plugins/github/services/deferred-issue-edits";
import { replayDeferredLabelFields } from "../plugins/sync/replay-deferred-label-fields";
import * as Sentry from "@sentry/node";
import { Cron } from "croner";
import { assistJobs } from "../assist/assist-jobs";
import { autoArchiveClosedTasks } from "../task/controllers/task-archive";
import { reconcileAllCycles } from "../cycle/reconcile";
import { checkDueDateReminders } from "./due-date-reminders";
import { checkSlaNotifications } from "./sla-notifications";
import { checkProjectWebhookReminders } from "./project-webhook-reminders";
import { reconcileWorkspaceSeats } from "./seat-reconciliation";
import { runDueLoops } from "./loops";
import { extractFiledDocuments } from "./statement-extraction";
import { extractTaskFacts } from "./task-extraction";
import { readFileTexts } from "./file-text";
import { askConflictQuestions } from "./conflict-questions";
import { checkTrialReminders } from "./trial-reminders";
import { runBackupIfDue } from "../backup/run-backup-if-due";
import { checkInboxReminders } from "./inbox-reminders";
import { checkChatReminders } from "./chat-reminders";
import { sendChatEmailFallbacks } from "./chat-email-fallback";
import { sendAskEmails } from "./ask-email";
import { checkStaleItemNudges } from "./stale-item-nudges";
import {
  pollIntakeMailbox,
  reportEmailIntakeStatus,
} from "../email-intake/poll-intake-mailbox";

const jobs: Cron[] = [];

type JobOutcome = { degraded?: boolean };

// Cron jobs swallow their operational failures (per-item try/catch) so they
// can keep processing the rest of the batch. Reporting Sentry status purely
// from the thrown-rejection channel would always show "ok" for any partially
// failed run. Inspect the returned outcome instead so handled failures light
// up the monitor without aborting the rest of the work. Unexpected throws are
// captured as exception events and swallowed so one bad tick can't take down
// the scheduler via an unhandled rejection.
function withCheckIn<T>(name: string, fn: () => Promise<T>) {
  return async (): Promise<void> => {
    const checkInId = Sentry.captureCheckIn({
      monitorSlug: name,
      status: "in_progress",
    });
    try {
      const result = await fn();
      const degraded = Boolean(
        (result as JobOutcome | null | undefined)?.degraded,
      );
      Sentry.captureCheckIn({
        checkInId,
        monitorSlug: name,
        status: degraded ? "error" : "ok",
      });
    } catch (error) {
      Sentry.captureException(error, { tags: { area: "cron", job: name } });
      Sentry.captureCheckIn({
        checkInId,
        monitorSlug: name,
        status: "error",
      });
      console.error(`Cron job ${name} failed`, error);
    }
  };
}

export function initializeScheduler(): void {
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("deferred-issue-edits", replayDeferredIssueEdits),
    ),
  );
  jobs.push(
    new Cron(
      "* * * * *",
      { protect: true },
      withCheckIn("deferred-label-fields", replayDeferredLabelFields),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      { protect: true },
      withCheckIn("storage-cleanup", retryStorageCleanup),
    ),
  );
  // Hourly check; a backup runs when none has succeeded in the last day.
  jobs.push(
    new Cron(
      "41 * * * *",
      { protect: true },
      withCheckIn("database-backup", runBackupIfDue),
    ),
  );
  void withCheckIn("database-backup", runBackupIfDue)();
  // Runs once at start-up, then daily.
  jobs.push(
    new Cron(
      "23 3 * * *",
      { protect: true },
      withCheckIn("auto-archive", autoArchiveClosedTasks),
    ),
  );
  void withCheckIn("auto-archive", autoArchiveClosedTasks)();
  jobs.push(
    new Cron(
      "31 * * * *",
      { protect: true },
      withCheckIn("draft-upload-cleanup", cleanupDraftUploads),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("due-date-reminders", checkDueDateReminders),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      { protect: true },
      withCheckIn("sla-notifications", checkSlaNotifications),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("project-webhook-reminders", checkProjectWebhookReminders),
    ),
  );
  jobs.push(
    new Cron(
      "17 * * * *",
      withCheckIn("seat-reconciliation", reconcileWorkspaceSeats),
    ),
  );
  jobs.push(
    new Cron(
      "*/10 * * * *",
      { protect: true },
      withCheckIn("cycles", reconcileAllCycles),
    ),
  );
  jobs.push(
    new Cron("23 * * * *", withCheckIn("trial-reminders", checkTrialReminders)),
  );
  jobs.push(
    new Cron(
      "41 * * * *",
      { protect: true },
      withCheckIn("inbox-reminders", checkInboxReminders),
    ),
  );
  jobs.push(
    new Cron(
      "* * * * *",
      { protect: true },
      withCheckIn("chat-reminders", () => checkChatReminders()),
    ),
  );
  jobs.push(
    new Cron(
      "* * * * *",
      { protect: true },
      withCheckIn("chat-email-fallback", () => sendChatEmailFallbacks()),
    ),
  );
  jobs.push(
    new Cron(
      "* * * * *",
      { protect: true },
      withCheckIn("ask-emails", () => sendAskEmails()),
    ),
  );
  // Hourly; each owner gets one line per week on their first weekday run.
  jobs.push(
    new Cron(
      "53 * * * *",
      { protect: true },
      withCheckIn("stale-item-nudges", checkStaleItemNudges),
    ),
  );
  jobs.push(new Cron("* * * * *", withCheckIn("loops", runDueLoops)));
  // Every 30 seconds, so an emailed ticket shows up while the sender waits.
  reportEmailIntakeStatus();
  jobs.push(
    new Cron(
      "*/30 * * * * *",
      { protect: true },
      withCheckIn("email-intake", pollIntakeMailbox),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      { protect: true },
      withCheckIn("statement-extraction", extractFiledDocuments),
    ),
  );
  jobs.push(
    new Cron(
      "2-59/5 * * * *",
      { protect: true },
      withCheckIn("task-extraction", extractTaskFacts),
    ),
  );
  // Reads the words of stored files for search. No model call.
  jobs.push(
    new Cron(
      "* * * * *",
      { protect: true },
      withCheckIn("file-text", readFileTexts),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      { protect: true },
      withCheckIn("conflict-questions", askConflictQuestions),
    ),
  );
  jobs.push(...assistJobs(withCheckIn));
  console.log(
    "⏰ Scheduler started (deferred integration edits every minute, reminders every 5 minutes, seat reconciliation and trial reminders hourly)",
  );
}

export function shutdownScheduler(): void {
  for (const job of jobs) {
    job.stop();
  }
  jobs.length = 0;
}
