import { type GithubSearchPull, searchPullRequests } from "../github-api";
import type { closedWindows } from "../schema";
import { generatedLines } from "../generated-lines";
import { findLinkedIssues } from "../linked-issues";
import { findReviewOwners } from "../review-owners";
import { parseRiskLevel } from "../risk-score";
import { isTrustedAssociation } from "../trusted-association";
import { toMergeState, toReviewFields } from "../review-fields";
import { withGithubToken } from "../with-github-token";
import { findAiRisks } from "../ai-risk/find-ai-risks";
import type { RiskInput } from "../ai-risk/risk-prompt";

type ClosedWindow = (typeof closedWindows)[number];

const WINDOW_DAYS = { day: 1, week: 7, month: 30 } as const;

/** First day (YYYY-MM-DD) a merged or closed PR counts, "" for all, null for none. */
export function closedSince(window: ClosedWindow, now = new Date()) {
  if (window === "none") return null;
  if (window === "all") return "";
  const since = new Date(now.getTime() - WINDOW_DAYS[window] * 86_400_000);
  return since.toISOString().slice(0, 10);
}

const decisions = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  REVIEW_REQUIRED: "review_required",
} as const;

function toChecks(state: string | undefined) {
  if (state === "SUCCESS") return "success" as const;
  if (state === "FAILURE" || state === "ERROR") return "failure" as const;
  if (state === "PENDING" || state === "EXPECTED") return "pending" as const;
  return "none" as const;
}

function riskTexts(pull: GithubSearchPull) {
  const comments = (pull.comments.nodes ?? []).filter((comment) => {
    if (comment.author?.__typename === "Bot") return true;
    return isTrustedAssociation(comment.authorAssociation);
  });
  // A stranger's own description is as untrusted as their comment.
  const body = isTrustedAssociation(pull.authorAssociation)
    ? [pull.body ?? ""]
    : [];
  return [...body, ...comments.map((comment) => comment.body)];
}

// What the AI scores, for an open pull request no trusted comment has scored.
// Only open searches return the head sha, body and files.
function toRiskInput(
  pull: GithubSearchPull,
  riskLevel: number | null,
): RiskInput | undefined {
  if (riskLevel !== null || pull.state !== "OPEN" || pull.isDraft) return;
  if (!pull.headRefOid) return;
  return {
    headSha: pull.headRefOid,
    title: pull.title,
    body: isTrustedAssociation(pull.authorAssociation) ? (pull.body ?? "") : "",
    additions: pull.additions,
    deletions: pull.deletions,
    changedFiles: pull.files?.totalCount ?? 0,
    files: pull.files?.nodes ?? [],
  };
}

function toGenerated(pull: GithubSearchPull) {
  const lines = generatedLines(pull.files);
  return lines
    ? {
        generatedAdditions: lines.additions,
        generatedDeletions: lines.deletions,
      }
    : {};
}

export function toSummary(pull: GithubSearchPull) {
  // ponytail: a trusted author's body plus trusted comments from the newest 100. Review bodies
  // and older comments are not read. A stranger's comment never counts.
  const riskLevel = parseRiskLevel(riskTexts(pull), pull.headRefOid ?? "");
  return {
    owner: pull.repository.owner.login,
    repo: pull.repository.name,
    number: pull.number,
    title: pull.title,
    url: pull.url,
    author: pull.author && {
      login: pull.author.login,
      avatarUrl: pull.author.avatarUrl,
    },
    authorGithubId: pull.author?.databaseId ?? null,
    status:
      pull.state === "MERGED"
        ? ("merged" as const)
        : pull.state === "CLOSED"
          ? ("closed" as const)
          : pull.isDraft
            ? ("draft" as const)
            : ("open" as const),
    comments: pull.comments.totalCount,
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
    closedAt: pull.closedAt ?? null,
    reviewDecision: pull.reviewDecision ? decisions[pull.reviewDecision] : null,
    checks: toChecks(pull.commits.nodes[0]?.commit.statusCheckRollup?.state),
    additions: pull.additions,
    deletions: pull.deletions,
    labels: pull.labels?.nodes ?? [],
    ...toReviewFields(pull),
    riskLevel,
    riskInput: toRiskInput(pull, riskLevel),
    reviewedBy: [
      ...new Set(
        (pull.reviews?.nodes ?? []).flatMap((review) =>
          // GitHub records the author's own thread reply as a COMMENTED review.
          review.author &&
          review.state !== "PENDING" &&
          review.author.login !== pull.author?.login
            ? [review.author.login]
            : [],
        ),
      ),
    ],
    ...toGenerated(pull),
    hasConflicts: pull.mergeable === "CONFLICTING",
    mergeState: toMergeState(pull),
    headRef: pull.headRefName,
    baseRef: pull.baseRefName,
  };
}

export function listPullRequests(
  userId: string,
  closed: ClosedWindow,
  workspaceId?: string,
) {
  const search = (token: string, query: string) =>
    searchPullRequests(
      token,
      `is:pr ${query} archived:false`,
      query.includes("is:open"),
    ).then((items) => items.map(toSummary));
  const since = closedSince(closed);
  // GitHub's `closed:` qualifier misses some closed PRs, so search by update
  // date (closing always updates) and keep the ones closed in the window.
  const searchClosed = async (token: string, who: string) => {
    if (since === null) return [];
    const range = since ? ` updated:>=${since}` : "";
    const items = await search(token, `${who} is:closed${range}`);
    return items.filter((pr) => (pr.closedAt ?? "").slice(0, 10) >= since);
  };
  // Open and closed are separate searches so busy closed history cannot push
  // open pull requests out of the 25-result page.
  const openAndClosed = async (token: string, who: string) => {
    const [open, done] = await Promise.all([
      search(token, `${who} is:open`),
      searchClosed(token, who),
    ]);
    return [...open, ...done];
  };
  return withGithubToken(userId, async (token) => {
    const [requested, direct, created, participated] = await Promise.all([
      search(token, "is:open review-requested:@me"),
      search(token, "is:open user-review-requested:@me"),
      openAndClosed(token, "author:@me"),
      openAndClosed(token, "involves:@me -author:@me"),
    ]);
    // review-requested includes team requests, user-review-requested does not.
    const directUrls = new Set(direct.map((pr) => pr.url));
    const toReview = requested.map((pr) => ({
      ...pr,
      teamRequested: !directUrls.has(pr.url),
    }));
    // A requested review also matches involves:@me; list it once, as waiting.
    const waiting = new Set(toReview.map((pr) => pr.url));
    const rest = participated.filter((pr) => !waiting.has(pr.url));
    const all = [...toReview, ...created, ...rest];
    const issues = await findLinkedIssues(userId, [
      ...new Set(all.map((pr) => pr.url)),
    ]);
    const [reviewOwnerOf, aiRiskOf] = await Promise.all([
      findReviewOwners(userId, workspaceId, all),
      findAiRisks(userId, workspaceId, all),
    ]);
    const withIssue = <
      T extends {
        url: string;
        authorGithubId: number | null;
        riskInput?: RiskInput;
      },
    >({
      authorGithubId: _authorGithubId,
      riskInput,
      ...pr
    }: T) => ({
      ...pr,
      // A trusted comment's level wins; only an unscored open pull request has riskInput.
      aiRisk: riskInput ? aiRiskOf(pr.url) : null,
      issue: issues.get(pr.url) ?? null,
      ...reviewOwnerOf(pr.url),
    });
    return {
      toReview: toReview.map(withIssue),
      created: created.map((pr) => withIssue({ ...pr, teamRequested: false })),
      participated: rest.map((pr) =>
        withIssue({ ...pr, teamRequested: false }),
      ),
    };
  });
}
