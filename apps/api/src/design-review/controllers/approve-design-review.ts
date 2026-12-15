import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { taskDesignReviewTable } from "../../database/schema";
import { notifyDesignReview } from "../notify-design-review";
import { findDesignReviews } from "./find-design-reviews";

// Only the named reviewer can approve: the row is looked up by the caller.
export async function approveDesignReview(taskId: string, reviewerId: string) {
  const approved = await db
    .update(taskDesignReviewTable)
    .set({ status: "approved", resolvedAt: new Date() })
    .where(
      and(
        eq(taskDesignReviewTable.taskId, taskId),
        eq(taskDesignReviewTable.reviewerId, reviewerId),
        eq(taskDesignReviewTable.status, "pending"),
      ),
    )
    .returning({ requesterId: taskDesignReviewTable.requesterId });
  const [review] = approved.length
    ? await findDesignReviews(taskId, reviewerId)
    : [];
  if (!review) {
    throw new HTTPException(404, {
      message: "No pending design review for you on this task",
    });
  }
  const requesterId = approved[0]?.requesterId;
  if (requesterId && requesterId !== reviewerId)
    await notifyDesignReview("design_review_approved", {
      taskId,
      recipientId: requesterId,
      actorId: reviewerId,
    });
  return review;
}
