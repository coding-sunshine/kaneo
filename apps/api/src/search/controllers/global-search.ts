import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import db from "../../database";
import {
  activityTable,
  documentTable,
  projectTable,
  taskTable,
  topicTable,
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../../database/schema";
import { documentParentName } from "../../document/controllers/list-documents";
import { documentVisibility, topicAccess } from "../../document/visibility";
import { canAccessProject } from "../../project-access/can-access-project";
import { projectAccessCondition } from "../../project-access/project-access-condition";
import {
  anyWordMatch,
  bodyVector,
  buildFtsQuery,
  fillWithAnyWord,
  ftsMatch,
  titleBodyVector,
} from "../fts";
import { fileWordsMatch, taskFileWordsMatch } from "../file-words-match";
import { englishBodyVector, englishTitleBodyVector } from "../fts-english";
import {
  createdInRange,
  hasTaskOnlyFilter,
  notArchivedTask,
  type SearchFilters,
  taskFilters,
} from "../filters";
import { escapeLikePattern } from "../like-pattern";
import { addMeaning, type MeaningKind } from "../hybrid";
import { meaningDeps } from "../meaning-deps";
import { parseSearchQuery } from "../parse-query";
import { pickAcrossTypes } from "../pick-across-types";
import { boostRanked } from "../rank-boost";
import { rerankTop } from "../rerank";
import { rerankDeps } from "../rerank-deps";
import {
  echoOf,
  type ParsedEcho,
  resolveOperators,
} from "../resolve-operators";
import { withUrls } from "../result-url";
import type { SearchResult } from "../search-result";
import { withSnippets } from "../snippet";
import { searchDocumentComments } from "./search-document-comments";
import { searchMessages } from "./search-messages";
import { searchPeople } from "./search-people";
import { searchPullRequests } from "./search-pull-requests";
import { TASK_SHORT_ID_PATTERN } from "../task-short-id";
import {
  hasTrgm,
  similarKeys,
  TYPO_KEY_SCORE,
  typoTitleMatch,
  typoTitleScore,
  withTypoThreshold,
} from "../typo-match";

type SearchParams = SearchFilters & {
  query: string;
  /** An AI reads the results: channels marked no AI are left out. */
  forAi?: boolean;
  /** Add results close in meaning; off unless the caller asks. */
  meaning?: boolean;
  /** A model reorders the top results (one model call); off unless the caller asks. */
  rerank?: boolean;
  userEmail?: string;
  userId?: string;
  type?:
    | "all"
    | "tasks"
    | "projects"
    | "workspaces"
    | "comments"
    | "activities"
    | "documents"
    | "messages"
    | "people"
    | "pull_requests"
    | "document_comments";
  workspaceId?: string;
  projectId?: string;
  limit?: number;
};

const NEVER_RERANKED = new Set(["message", "person"]);

async function rerankAround(
  rows: SearchResult[],
  query: string,
  deps: Parameters<typeof rerankTop>[2],
): Promise<SearchResult[]> {
  const eligible = rows.filter((row) => !NEVER_RERANKED.has(row.type));
  const ordered = await rerankTop(eligible, query, deps);
  let next = 0;
  return rows.map((row) =>
    NEVER_RERANKED.has(row.type) ? row : (ordered[next++] as SearchResult),
  );
}

function toDisplayCase(value: string) {
  return value
    .replace(/[-_]/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function getActivitySearchContent(
  type: string,
  content: string | null,
  eventData: unknown,
) {
  if (content) return content;
  if (!eventData || typeof eventData !== "object" || Array.isArray(eventData)) {
    return undefined;
  }

  const data = eventData as Record<string, unknown>;

  switch (type) {
    case "status_changed":
      return `changed status from ${toDisplayCase(String(data.oldStatus ?? ""))} to ${toDisplayCase(String(data.newStatus ?? ""))}`;
    case "priority_changed":
      return `changed priority from ${toDisplayCase(String(data.oldPriority ?? ""))} to ${toDisplayCase(String(data.newPriority ?? ""))}`;
    case "unassigned":
      return "unassigned the task";
    case "assignee_changed":
      return data.isSelfAssigned
        ? "assigned the task to themselves"
        : `assigned the task to ${String(data.newAssignee ?? "someone")}`;
    case "due_date_changed":
      if (!data.newDueDate) {
        return "cleared the due date";
      }
      if (!data.oldDueDate) {
        return `set due date to ${String(data.newDueDate)}`;
      }
      return `changed due date from ${String(data.oldDueDate)} to ${String(data.newDueDate)}`;
    case "title_changed":
      return `changed title from "${String(data.oldTitle ?? "")}" to "${String(data.newTitle ?? "")}"`;
    case "task":
      return "created the task";
    default:
      return undefined;
  }
}

// Boost reads these two; they never leave the API.
type Boostable = SearchResult & {
  completedAt?: Date | null;
  canceledAt?: Date | null;
};

// Among the documents, the current ones lead: they are what a reader can
// rely on. Every other result keeps the place its score gave it.
function currentDocumentsFirst(results: SearchResult[]) {
  const documents = results
    .filter((result) => result.type === "document")
    .sort(
      (a, b) => Number(b.status === "current") - Number(a.status === "current"),
    );
  return results.map((result) =>
    result.type === "document" ? (documents.shift() ?? result) : result,
  );
}

async function globalSearch(params: SearchParams): Promise<{
  results: SearchResult[];
  totalCount: number;
  searchQuery: string;
  parsed: ParsedEcho;
}> {
  const {
    query: rawQuery,
    userId,
    userEmail,
    type: requestedType = "all",
    workspaceId,
    projectId,
    limit = 20,
    forAi = false,
    meaning = false,
    rerank = false,
    ...explicitFilters
  } = params;
  // Operators typed in the query; the `since`, `status` and `assigneeId`
  // parameters win over them.
  const parsed = parseSearchQuery(rawQuery, new Date());
  const query = parsed.text;
  const baseEcho = echoOf(parsed, query);

  let resolvedUserId = userId;
  if (!resolvedUserId && userEmail) {
    const user = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, userEmail))
      .limit(1);

    if (user.length > 0 && user[0]) {
      resolvedUserId = user[0].id;
    }
  }

  if (!resolvedUserId) {
    return {
      results: [],
      totalCount: 0,
      searchQuery: rawQuery,
      parsed: baseEcho,
    };
  }

  const userWorkspaces = await db
    .select({ workspaceId: workspaceUserTable.workspaceId })
    .from(workspaceUserTable)
    .where(eq(workspaceUserTable.userId, resolvedUserId));

  const accessibleWorkspaceIds = userWorkspaces
    .map((w) => w.workspaceId)
    .filter(Boolean);

  if (
    accessibleWorkspaceIds.length === 0 ||
    (projectId && !(await canAccessProject(resolvedUserId, projectId)))
  ) {
    return {
      results: [],
      totalCount: 0,
      searchQuery: rawQuery,
      parsed: baseEcho,
    };
  }

  const resolved = await resolveOperators(parsed, {
    userId: resolvedUserId,
    workspaceIds: workspaceId ? [workspaceId] : accessibleWorkspaceIds,
    explicit: explicitFilters,
  });
  const filters = resolved.filters;
  const echo: ParsedEcho = { ...baseEcho, assignees: resolved.assignees };
  // A status, assignee or label only means something for tasks.
  const type =
    requestedType === "all" && hasTaskOnlyFilter(filters)
      ? "tasks"
      : requestedType;

  const results: SearchResult[] = [];
  const searchPattern = `%${query.toLowerCase()}%`;

  const workspaceFilter = and(
    workspaceId
      ? eq(projectTable.workspaceId, workspaceId)
      : inArray(projectTable.workspaceId, accessibleWorkspaceIds),
    projectAccessCondition(resolvedUserId, projectTable.id),
  );

  // Check if query matches short-id pattern (e.g. "DEP-23"). `generateProjectSlug`
  // normalizes to NFKC before it stores a key, so the query is normalized too,
  // or a decomposed "ПА-23" would never reach the stored composed form.
  // The parser already took out "ENG-12" and "#12" when it could read them;
  // keys it cannot (non-ASCII ones) still reach this match as plain text.
  const shortIdMatch = parsed.ticket
    ? null
    : query.normalize("NFKC").match(TASK_SHORT_ID_PATTERN);
  const ticketKey = parsed.ticket ? parsed.ticket.key : shortIdMatch?.[1];
  const ticketNumber = parsed.ticket
    ? parsed.ticket.number
    : Number(shortIdMatch?.[2]);
  const hasTicket = Boolean(parsed.ticket || shortIdMatch);
  // Only operators and no words: tasks are listed by the filters alone.
  const textless = query.trim() === "";

  // Ranked full-text search, except for very short queries and task keys like
  // "ABC-12", which keep the substring match. Quoted phrases must hold in order.
  const fts = shortIdMatch ? null : buildFtsQuery(query, parsed.phrases);
  const exactTitle = (title: SQLWrapper) =>
    sql`LOWER(${title}) = LOWER(${query.trim()})`;

  if (type === "all" || type === "tasks") {
    const seenTaskIds = new Set<string>();

    // If query matches short-id pattern, look up by project slug + task number first
    if (
      hasTicket &&
      Number.isSafeInteger(ticketNumber) &&
      ticketNumber > 0 &&
      ticketNumber <= 2_147_483_647
    ) {
      const slug = ticketKey;
      const taskNumber = ticketNumber;

      const shortIdTasks = await db
        .select({
          id: taskTable.id,
          title: taskTable.title,
          description: taskTable.description,
          projectId: taskTable.projectId,
          projectName: projectTable.name,
          projectSlug: projectTable.slug,
          workspaceId: projectTable.workspaceId,
          workspaceName: workspaceTable.name,
          userId: taskTable.userId,
          userName: userTable.name,
          createdAt: taskTable.createdAt,
          taskNumber: taskTable.number,
          priority: taskTable.priority,
          status: taskTable.status,
          archivedAt: taskTable.archivedAt,
        })
        .from(taskTable)
        .leftJoin(projectTable, eq(taskTable.projectId, projectTable.id))
        .leftJoin(
          workspaceTable,
          eq(projectTable.workspaceId, workspaceTable.id),
        )
        .leftJoin(userTable, eq(taskTable.userId, userTable.id))
        .where(
          and(
            workspaceFilter,
            projectId ? eq(taskTable.projectId, projectId) : undefined,
            taskFilters(filters),
            // A project key may hold `_`, which `ilike` reads as "any one
            // character", so `DE_-23` would also match a task in `DEP` and the
            // `limit(1)` below would pick whichever came back first. Escaping
            // keeps the case-insensitive comparison and drops the wildcards.
            slug
              ? ilike(projectTable.slug, escapeLikePattern(slug))
              : undefined,
            eq(taskTable.number, taskNumber),
          ),
        )
        // "#12" names no team: every team's task 12 the reader can open.
        .limit(slug ? 1 : 5);

      for (const task of shortIdTasks) {
        seenTaskIds.add(task.id);
        results.push({
          id: task.id,
          type: "task",
          title: task.title,
          description: task.description || undefined,
          projectId: task.projectId,
          projectName: task.projectName || undefined,
          projectSlug: task.projectSlug || undefined,
          workspaceId: task.workspaceId || undefined,
          workspaceName: task.workspaceName || undefined,
          userId: task.userId || undefined,
          userName: task.userName || undefined,
          createdAt: task.createdAt,
          relevanceScore: 10, // Highest relevance for exact short-id match
          taskNumber: task.taskNumber || undefined,
          priority: task.priority || undefined,
          status: task.status,
          archivedAt: task.archivedAt,
        });
      }
    }

    // Also run text search for tasks
    const taskFts = fts
      ? ftsMatch(
          titleBodyVector(taskTable.title, taskTable.description),
          fts,
          englishTitleBodyVector(taskTable.title, taskTable.description),
        )
      : null;
    const taskRelevanceScore = taskFts
      ? sql<number>`CASE WHEN ${exactTitle(taskTable.title)} THEN 5 ELSE ${taskFts.score(3)} END`
      : sql<number>`
      CASE
        WHEN LOWER(${taskTable.title}) LIKE ${searchPattern} THEN 3
        WHEN LOWER(${taskTable.description}) LIKE ${searchPattern} THEN 2
        ELSE 1
      END
    `;

    const selectTasks = (
      relevance: SQL<number>,
      match: SQL | undefined,
      order: SQL[],
      room: number,
      client: Pick<typeof db, "select"> = db,
    ) =>
      client
        .select({
          id: taskTable.id,
          title: taskTable.title,
          description: taskTable.description,
          projectId: taskTable.projectId,
          projectName: projectTable.name,
          projectSlug: projectTable.slug,
          workspaceId: projectTable.workspaceId,
          workspaceName: workspaceTable.name,
          userId: taskTable.userId,
          userName: userTable.name,
          createdAt: taskTable.createdAt,
          taskNumber: taskTable.number,
          priority: taskTable.priority,
          status: taskTable.status,
          archivedAt: taskTable.archivedAt,
          completedAt: taskTable.completedAt,
          canceledAt: taskTable.canceledAt,
          relevanceScore: relevance.as("relevanceScore"),
        })
        .from(taskTable)
        .leftJoin(projectTable, eq(taskTable.projectId, projectTable.id))
        .leftJoin(
          workspaceTable,
          eq(projectTable.workspaceId, workspaceTable.id),
        )
        .leftJoin(userTable, eq(taskTable.userId, userTable.id))
        .where(
          and(
            workspaceFilter,
            projectId ? eq(taskTable.projectId, projectId) : undefined,
            taskFilters(filters),
            match,
          ),
        )
        .orderBy(...order, desc(taskTable.createdAt))
        .limit(room);

    // Tasks whose attached files hold every word, when title and description
    // do not: the same filters and access rules as the text pass.
    // A ticket id alone is answered by the lookup above; operators alone list
    // the tasks they select, newest first.
    const textTasks =
      textless && hasTicket
        ? []
        : await selectTasks(
            taskRelevanceScore,
            textless
              ? undefined
              : (taskFts?.match ??
                  or(
                    ilike(taskTable.title, searchPattern),
                    ilike(taskTable.description, searchPattern),
                  )),
            [desc(taskRelevanceScore)],
            limit,
          );
    const textIds = textTasks.map((task) => task.id);
    const fileTasks: typeof textTasks = fts
      ? await selectTasks(
          sql<number>`2`,
          and(
            taskFileWordsMatch(taskTable.id, fts),
            textIds.length ? notInArray(taskTable.id, textIds) : undefined,
          ),
          [],
          limit,
        )
      : [];
    // Any-word hits, text first and then files, only fill what is left.
    const fileIds = new Set(fileTasks.map((task) => task.id));
    const filled = await fillWithAnyWord(
      [...textTasks, ...fileTasks],
      limit,
      fts,
      async (any, exclude, room) => {
        const m = anyWordMatch(
          titleBodyVector(taskTable.title, taskTable.description),
          any,
          englishTitleBodyVector(taskTable.title, taskTable.description),
        );
        const byText = await selectTasks(
          m.score,
          and(m.match, notInArray(taskTable.id, exclude)),
          m.order,
          room,
        );
        if (byText.length >= room) return byText;
        const byFile = await selectTasks(
          sql<number>`0.5`,
          and(
            taskFileWordsMatch(taskTable.id, any),
            notInArray(taskTable.id, [
              ...exclude,
              ...byText.map((task) => task.id),
            ]),
          ),
          [],
          room - byText.length,
        );
        for (const task of byFile) fileIds.add(task.id);
        return [...byText, ...byFile];
      },
    );

    // Typos fill what the keyword passes leave, scored below every text hit:
    // a title close to the query, or a ticket key one edit from a team key.
    const typoRoom = limit - filled.length;
    const typoTasks: typeof filled = [];
    // A quoted phrase asked for those words in that order: no near misses.
    if (typoRoom > 0 && !parsed.phrases.length && (await hasTrgm())) {
      const taken = [...filled.map((t) => t.id), ...seenTaskIds];
      if (fts) {
        typoTasks.push(
          ...(await withTypoThreshold((tx) =>
            selectTasks(
              typoTitleScore(taskTable.title, query.trim()),
              and(
                typoTitleMatch(taskTable.title, query.trim()),
                taken.length ? notInArray(taskTable.id, taken) : undefined,
              ),
              [desc(typoTitleScore(taskTable.title, query.trim()))],
              typoRoom,
              tx,
            ),
          )),
        );
      } else if (
        ticketKey &&
        seenTaskIds.size === 0 &&
        Number.isSafeInteger(ticketNumber) &&
        ticketNumber > 0 &&
        ticketNumber <= 2_147_483_647
      ) {
        const keys = await db
          .selectDistinct({ slug: projectTable.slug })
          .from(projectTable)
          .where(workspaceFilter);
        const close = similarKeys(
          ticketKey,
          keys.flatMap((k) => k.slug ?? []),
        ).map((k) => k.toLowerCase());
        if (close.length)
          typoTasks.push(
            ...(await selectTasks(
              sql<number>`${TYPO_KEY_SCORE}::float`,
              and(
                inArray(sql`lower(${projectTable.slug})`, close),
                eq(taskTable.number, ticketNumber),
              ),
              [],
              typoRoom,
            )),
          );
      }
    }
    const tasks = [...filled, ...typoTasks];

    for (const task of tasks) {
      if (seenTaskIds.has(task.id)) continue;
      results.push({
        matchedIn: fileIds.has(task.id) ? "file" : "text",
        id: task.id,
        type: "task",
        title: task.title,
        description: task.description || undefined,
        projectId: task.projectId,
        projectName: task.projectName || undefined,
        projectSlug: task.projectSlug || undefined,
        workspaceId: task.workspaceId || undefined,
        workspaceName: task.workspaceName || undefined,
        userId: task.userId || undefined,
        userName: task.userName || undefined,
        createdAt: task.createdAt,
        relevanceScore: task.relevanceScore,
        taskNumber: task.taskNumber || undefined,
        priority: task.priority || undefined,
        status: task.status,
        archivedAt: task.archivedAt,
        completedAt: task.completedAt,
        canceledAt: task.canceledAt,
      } as Boostable);
    }
  }

  if (!textless && (type === "all" || type === "projects")) {
    const projectRelevanceScore = sql<number>`
      CASE
        WHEN LOWER(${projectTable.name}) LIKE ${searchPattern} THEN 3
        WHEN LOWER(${projectTable.description}) LIKE ${searchPattern} THEN 2
        ELSE 1
      END
    `;

    const projectQuery = db
      .select({
        id: projectTable.id,
        name: projectTable.name,
        description: projectTable.description,
        slug: projectTable.slug,
        workspaceId: projectTable.workspaceId,
        workspaceName: workspaceTable.name,
        createdAt: projectTable.createdAt,
        relevanceScore: projectRelevanceScore.as("relevanceScore"),
      })
      .from(projectTable)
      .leftJoin(workspaceTable, eq(projectTable.workspaceId, workspaceTable.id))
      .where(
        and(
          workspaceFilter,
          createdInRange(projectTable.createdAt, filters),
          or(
            ilike(projectTable.name, searchPattern),
            ilike(projectTable.description, searchPattern),
          ),
        ),
      )
      .orderBy(desc(projectRelevanceScore), desc(projectTable.createdAt))
      .limit(limit);

    const projects = await projectQuery;

    for (const project of projects) {
      results.push({
        id: project.id,
        type: "project",
        title: project.name,
        description: project.description || undefined,
        projectId: project.id,
        projectSlug: project.slug || undefined,
        workspaceId: project.workspaceId,
        workspaceName: project.workspaceName || undefined,
        createdAt: project.createdAt,
        relevanceScore: project.relevanceScore,
      });
    }
  }

  if (!textless && (type === "all" || type === "workspaces")) {
    const workspaceRelevanceScore = sql<number>`
      CASE
        WHEN LOWER(${workspaceTable.name}) LIKE ${searchPattern} THEN 3
        WHEN LOWER(${workspaceTable.description}) LIKE ${searchPattern} THEN 2
        ELSE 1
      END
    `;

    const workspaceQuery = db
      .select({
        id: workspaceTable.id,
        name: workspaceTable.name,
        description: workspaceTable.description,
        createdAt: workspaceTable.createdAt,
        relevanceScore: workspaceRelevanceScore.as("relevanceScore"),
      })
      .from(workspaceTable)
      .where(
        and(
          inArray(workspaceTable.id, accessibleWorkspaceIds),
          workspaceId ? eq(workspaceTable.id, workspaceId) : undefined,
          or(
            ilike(workspaceTable.name, searchPattern),
            ilike(workspaceTable.description, searchPattern),
          ),
        ),
      )
      .orderBy(desc(workspaceRelevanceScore), desc(workspaceTable.createdAt))
      .limit(limit);

    const workspaces = await workspaceQuery;

    for (const workspace of workspaces) {
      results.push({
        id: workspace.id,
        type: "workspace",
        title: workspace.name,
        description: workspace.description || undefined,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        createdAt: workspace.createdAt,
        relevanceScore: workspace.relevanceScore,
      });
    }
  }

  if (
    !textless &&
    (type === "all" || type === "comments" || type === "activities")
  ) {
    const searchableActivityText = sql<string>`COALESCE(${activityTable.content}, CAST(${activityTable.eventData} AS text), '')`;
    const activityFts = fts
      ? ftsMatch(
          bodyVector(activityTable.content),
          fts,
          englishBodyVector(activityTable.content),
          eq(activityTable.type, "comment"),
        )
      : null;
    const activityRelevanceScore = activityFts
      ? activityFts.score(2)
      : sql<number>`
      CASE
        WHEN LOWER(${searchableActivityText}) LIKE ${searchPattern} THEN 2
        WHEN LOWER(${taskTable.title}) LIKE ${searchPattern} THEN 1
        ELSE 1
      END
    `;

    const selectActivities = (
      relevance: SQL<number>,
      match: SQL | undefined,
      order: SQL[],
      room: number,
    ) =>
      db
        .select({
          id: activityTable.id,
          type: activityTable.type,
          content: activityTable.content,
          eventData: activityTable.eventData,
          taskId: activityTable.taskId,
          taskTitle: taskTable.title,
          taskNumber: taskTable.number,
          projectId: projectTable.id,
          projectName: projectTable.name,
          projectSlug: projectTable.slug,
          workspaceId: projectTable.workspaceId,
          workspaceName: workspaceTable.name,
          userId: activityTable.userId,
          userName: userTable.name,
          createdAt: activityTable.createdAt,
          relevanceScore: relevance.as("relevanceScore"),
        })
        .from(activityTable)
        .leftJoin(taskTable, eq(activityTable.taskId, taskTable.id))
        .leftJoin(projectTable, eq(taskTable.projectId, projectTable.id))
        .leftJoin(
          workspaceTable,
          eq(projectTable.workspaceId, workspaceTable.id),
        )
        .leftJoin(userTable, eq(activityTable.userId, userTable.id))
        .where(
          and(
            workspaceFilter,
            projectId ? eq(taskTable.projectId, projectId) : undefined,
            createdInRange(activityTable.createdAt, filters),
            notArchivedTask(filters),
            match,
            type === "comments" ? eq(activityTable.type, "comment") : undefined,
          ),
        )
        .orderBy(...order, desc(activityTable.createdAt))
        .limit(room);

    const activities = await fillWithAnyWord(
      await selectActivities(
        activityRelevanceScore,
        activityFts?.match ??
          or(
            ilike(searchableActivityText, searchPattern),
            ilike(taskTable.title, searchPattern),
          ),
        [desc(activityRelevanceScore)],
        limit,
      ),
      limit,
      fts,
      (any, exclude, room) => {
        const m = anyWordMatch(bodyVector(activityTable.content), any);
        return selectActivities(
          m.score,
          and(m.match, notInArray(activityTable.id, exclude)),
          m.order,
          room,
        );
      },
    );

    for (const activity of activities) {
      const isComment = activity.type === "comment";
      const activityContent = getActivitySearchContent(
        activity.type,
        activity.content,
        activity.eventData,
      );
      results.push({
        id: activity.id,
        type: isComment ? "comment" : "activity",
        title: isComment
          ? `Comment on ${activity.taskTitle || "task"}`
          : `${activity.type} on ${activity.taskTitle || "task"}`,
        content: activityContent,
        projectId: activity.projectId || undefined,
        projectName: activity.projectName || undefined,
        projectSlug: activity.projectSlug || undefined,
        workspaceId: activity.workspaceId || undefined,
        workspaceName: activity.workspaceName || undefined,
        userId: activity.userId || undefined,
        userName: activity.userName || undefined,
        createdAt: activity.createdAt,
        relevanceScore: activity.relevanceScore,
        taskId: activity.taskId,
        taskNumber: activity.taskNumber || undefined,
      });
    }
  }

  if (!textless && (type === "all" || type === "documents")) {
    const docFts = fts
      ? ftsMatch(
          titleBodyVector(documentTable.title, documentTable.content),
          fts,
          englishTitleBodyVector(documentTable.title, documentTable.content),
        )
      : null;
    const docScore = docFts
      ? sql<number>`CASE WHEN ${exactTitle(documentTable.title)} THEN 5 ELSE ${docFts.score(3)} END`
      : sql<number>`CASE WHEN LOWER(${documentTable.title}) LIKE ${searchPattern} THEN 3 ELSE 2 END`;

    const selectDocuments = (
      relevance: SQL<number>,
      match: SQL | undefined,
      order: SQL[],
      room: number,
    ) =>
      db
        .select({
          id: documentTable.id,
          title: documentTable.title,
          projectId: projectTable.id,
          projectName: projectTable.name,
          workspaceId: documentTable.workspaceId,
          workspaceName: workspaceTable.name,
          userId: documentTable.creatorId,
          createdAt: documentTable.createdAt,
          status: documentTable.status,
          topicName: topicTable.name,
          scope: documentTable.scope,
          parentName: documentParentName(resolvedUserId),
          relevanceScore: relevance.as("relevanceScore"),
        })
        .from(documentTable)
        // A topic the searcher cannot open stays unnamed, as on the document.
        .leftJoin(
          topicTable,
          and(
            eq(topicTable.id, documentTable.topicId),
            topicAccess(resolvedUserId, topicTable.id),
          ),
        )
        .leftJoin(
          workspaceTable,
          eq(documentTable.workspaceId, workspaceTable.id),
        )
        // A document shared by name can sit in a team the searcher cannot
        // enter; that team stays unnamed.
        .leftJoin(
          projectTable,
          and(
            eq(documentTable.projectId, projectTable.id),
            projectAccessCondition(resolvedUserId, projectTable.id),
          ),
        )
        .where(
          and(
            workspaceId
              ? eq(documentTable.workspaceId, workspaceId)
              : inArray(documentTable.workspaceId, accessibleWorkspaceIds),
            isNull(documentTable.deletedAt),
            eq(documentTable.isFolder, false),
            documentVisibility(resolvedUserId, {
              id: documentTable.id,
              workspaceId: documentTable.workspaceId,
              creatorId: documentTable.creatorId,
              scope: documentTable.scope,
              projectId: documentTable.projectId,
              workProjectId: documentTable.workProjectId,
              taskId: documentTable.taskId,
            }),
            projectId ? eq(projectTable.id, projectId) : undefined,
            createdInRange(documentTable.createdAt, filters),
            match,
          ),
        )
        // Current documents first, so the limit never cuts one for a draft.
        .orderBy(
          desc(sql`${documentTable.status} = 'current'`),
          ...order,
          desc(documentTable.createdAt),
        )
        .limit(room);

    const documents = await fillWithAnyWord(
      await selectDocuments(
        docScore,
        or(
          docFts?.match ??
            or(
              ilike(documentTable.title, searchPattern),
              ilike(documentTable.content, searchPattern),
            ),
          // The words of a file the document holds: a page that is a PDF
          // or a Word file is found by what the file says.
          fts ? fileWordsMatch(documentTable.id, fts) : undefined,
        ),
        [desc(docScore)],
        limit,
      ),
      limit,
      fts,
      (any, exclude, room) => {
        const m = anyWordMatch(
          titleBodyVector(documentTable.title, documentTable.content),
          any,
          englishTitleBodyVector(documentTable.title, documentTable.content),
        );
        return selectDocuments(
          m.score,
          and(
            or(m.match, fileWordsMatch(documentTable.id, any)),
            notInArray(documentTable.id, exclude),
          ),
          m.order,
          room,
        );
      },
    );

    for (const doc of documents) {
      results.push({
        id: doc.id,
        type: "document",
        title: doc.title,
        projectId: doc.projectId || undefined,
        projectName: doc.projectName || undefined,
        workspaceId: doc.workspaceId,
        workspaceName: doc.workspaceName || undefined,
        userId: doc.userId || undefined,
        createdAt: doc.createdAt,
        relevanceScore: doc.relevanceScore,
        status: doc.status,
        topicName: doc.topicName ?? undefined,
        scope: doc.scope,
        parentName: doc.parentName,
      });
    }
  }

  // Chat and people sit outside projects, so a project-scoped search skips them.
  if (workspaceId && !projectId && !textless) {
    if (type === "all" || type === "messages")
      results.push(
        ...(await searchMessages({
          query,
          fts,
          userId: resolvedUserId,
          workspaceId,
          limit,
          forAi,
          filters,
        })),
      );
    if (type === "all" || type === "people")
      results.push(
        ...(await searchPeople({
          query,
          userId: resolvedUserId,
          workspaceId,
          limit,
        })),
      );
    // Pull requests and document comments take no team, so they are skipped
    // under a team filter like chat is.
    if (type === "all" || type === "pull_requests")
      results.push(
        ...(await searchPullRequests({
          query,
          userId: resolvedUserId,
          workspaceId,
          limit,
          filters,
        })),
      );
    if (type === "all" || type === "document_comments")
      results.push(
        ...(await searchDocumentComments({
          query,
          userId: resolvedUserId,
          workspaceId,
          limit,
          filters,
        })),
      );
  }

  results.sort((a, b) => {
    if (a.relevanceScore !== b.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  const ordered = currentDocumentsFirst(results);

  // Search by meaning joins in for a sentence query in one workspace. A ticket
  // id is a lookup, so it skips it.
  const kinds = (
    type === "all"
      ? ["task", "document", "comment", "document_comment"]
      : type === "tasks"
        ? ["task"]
        : type === "documents"
          ? ["document"]
          : type === "comments"
            ? ["comment"]
            : type === "document_comments"
              ? ["document_comment"]
              : []
  ) as MeaningKind[];
  const merged =
    meaning && workspaceId && !projectId && !hasTicket
      ? await addMeaning(
          ordered,
          { query, userId: resolvedUserId, workspaceId, kinds },
          meaningDeps(resolvedUserId, workspaceId, filters),
        )
      : ordered;

  // Open, recent and the searcher's own tasks rise; then, when an admin turned
  // it on, a model reorders the top of the list.
  const boosted = currentDocumentsFirst(
    boostRanked(merged as Boostable[], {
      userId: resolvedUserId,
      now: new Date(),
    }),
  );
  // Chat and people never reach the model: a web search keeps DMs and no-AI
  // channels in its results. Those rows keep their place; the rest are reordered.
  const reranked =
    rerank && workspaceId && !textless
      ? await rerankAround(
          boosted,
          query,
          await rerankDeps(workspaceId, resolvedUserId),
        )
      : boosted;
  const ranked = reranked.map((row) => {
    const copy: Boostable = { ...row };
    delete copy.completedAt;
    delete copy.canceledAt;
    return copy;
  });

  const finalResults =
    type === "all" ? pickAcrossTypes(ranked, limit) : ranked.slice(0, limit);

  return {
    results: withUrls(await withSnippets(finalResults, query, fts)),
    totalCount: ranked.length,
    searchQuery: rawQuery,
    parsed: echo,
  };
}

export default globalSearch;
