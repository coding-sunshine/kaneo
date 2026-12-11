import {
  and,
  desc,
  eq,
  isNotNull,
  isNull,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { alias, type PgSelect } from "drizzle-orm/pg-core";
import { aiEnabledChannel } from "../assist/ai-allowed-channel";
import { readableChannel } from "../chat/readable-channel";
import db from "../database";
import {
  activityTable,
  assetTable,
  chatChannelTable,
  chatMessageTable,
  documentCommentTable,
  documentTable,
  projectTable,
  semanticChunkTable,
  taskTable,
} from "../database/schema";
import { documentVisibility } from "../document/visibility";
import { isWorkspaceGuest } from "../guest/is-workspace-guest";
import { projectAccessCondition } from "../project-access/project-access-condition";
import { notDraft } from "../task/controllers/task-attachments";
import { underFolder } from "./under-folder";

const MAX_RESULTS = 8;
const MAX_CANDIDATES = 5000;
// Below this cosine similarity a source is not about the question.
const MIN_SCORE = 0.3;
// What stands in for the words of a document part kept before parts.
const FIRST_PART = sql.raw("8000");

/** What a chunk can be. The comment kinds are asked for by name. */
export type ChunkKind =
  | "message"
  | "task"
  | "document"
  | "file"
  | "comment"
  | "document_comment";
/** Today's sources: what every caller gets unless it asks for more. */
export const DEFAULT_CHUNK_KINDS: ChunkKind[] = [
  "message",
  "task",
  "document",
  "file",
];

type BaseKind = "message" | "task" | "document";
type Found<K extends string = "comment" | "document_comment" | BaseKind> =
  K extends "message"
    ? {
        kind: K;
        id: string;
        text: string;
        channelId: string;
        channelName: string;
      }
    : { kind: K; id: string; text: string };

type Reader = { userId: string; workspaceId: string; mayReadTasks: boolean };
type Scope = {
  /** Only the pages and files under this Library folder. */
  folderId?: string;
  /** Only documents and files: no messages, no ticket texts. */
  library?: boolean;
};

// A file's words belong to the document or the issue the file is on.
const fileDocument = alias(documentTable, "file_document");
const fileTask = alias(taskTable, "file_task");
const fileProject = alias(projectTable, "file_project");

// A comment belongs to the issue or the document it is on.
const commentTask = alias(taskTable, "comment_task");
const commentProject = alias(projectTable, "comment_project");
const commentDocument = alias(documentTable, "comment_document");

const visibleDocument = (
  userId: string,
  table: typeof documentTable | typeof fileDocument | typeof commentDocument,
) =>
  documentVisibility(userId, {
    id: table.id,
    workspaceId: table.workspaceId,
    creatorId: table.creatorId,
    scope: table.scope,
    projectId: table.projectId,
    workProjectId: table.workProjectId,
    taskId: table.taskId,
  });

const withSources = <T extends PgSelect>(query: T) =>
  query
    .leftJoin(
      chatMessageTable,
      eq(chatMessageTable.id, semanticChunkTable.messageId),
    )
    .leftJoin(
      chatChannelTable,
      eq(chatChannelTable.id, chatMessageTable.channelId),
    )
    .leftJoin(taskTable, eq(taskTable.id, semanticChunkTable.taskId))
    .leftJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      documentTable,
      eq(documentTable.id, semanticChunkTable.documentId),
    )
    .leftJoin(assetTable, eq(assetTable.id, semanticChunkTable.assetId))
    .leftJoin(fileDocument, eq(fileDocument.id, assetTable.documentId))
    .leftJoin(fileTask, eq(fileTask.id, assetTable.taskId))
    .leftJoin(fileProject, eq(fileProject.id, fileTask.projectId))
    .leftJoin(
      activityTable,
      eq(activityTable.id, semanticChunkTable.activityId),
    )
    .leftJoin(commentTask, eq(commentTask.id, activityTable.taskId))
    .leftJoin(commentProject, eq(commentProject.id, commentTask.projectId))
    .leftJoin(
      documentCommentTable,
      eq(documentCommentTable.id, semanticChunkTable.documentCommentId),
    )
    .leftJoin(
      commentDocument,
      eq(commentDocument.id, documentCommentTable.documentId),
    );

/**
 * The sources closest in meaning to `vector` that the reader can open now:
 * messages of channels they can read that are not marked no AI (never direct
 * messages), and, with the task permission, tickets of teams they can enter,
 * documents visible to them, and the words of files on those tickets and in
 * those documents. A file's match is reported as its ticket or document.
 * Access is checked here, at read time. With a folder, only the pages and
 * files under it are searched. `kinds` limits the sources; the default is the
 * four above. Task comments (on tickets of teams the reader can enter) and
 * document comments (on documents visible to them) come only when named.
 */
// Without `kinds` the result is today's sources only. `ReturnType` reads the last overload.
export async function findChunks(
  reader: Reader,
  vector: number[],
  scope: Scope,
  kinds: ChunkKind[],
): Promise<Found[]>;
export async function findChunks(
  reader: Reader,
  vector: number[],
  scope?: Scope,
): Promise<Found<BaseKind>[]>;
export async function findChunks(
  reader: Reader,
  vector: number[],
  scope: Scope = {},
  kinds: ChunkKind[] = DEFAULT_CHUNK_KINDS,
): Promise<Found[]> {
  const { userId, workspaceId, mayReadTasks } = reader;
  const guest = await isWorkspaceGuest(workspaceId, userId);
  const query = `{${vector.map((value) => (Number.isFinite(value) ? value : 0)).join(",")}}`;
  const score =
    sql<number>`(select coalesce(sum(a * b), 0) from unnest(${semanticChunkTable.embedding}, ${query}::real[]) as pair(a, b))`.mapWith(
      Number,
    );
  const inFolder = (id: SQLWrapper) =>
    scope.folderId ? underFolder(id, scope.folderId) : undefined;
  const message = and(
    isNotNull(semanticChunkTable.messageId),
    eq(chatChannelTable.workspaceId, workspaceId),
    readableChannel(userId, workspaceId, guest),
    aiEnabledChannel(),
    isNull(chatChannelTable.directKey),
  );
  const task = and(
    isNotNull(semanticChunkTable.taskId),
    eq(projectTable.workspaceId, workspaceId),
    isNull(taskTable.archivedAt),
    projectAccessCondition(userId, projectTable.id),
  );
  const document = and(
    isNotNull(semanticChunkTable.documentId),
    eq(documentTable.workspaceId, workspaceId),
    isNull(documentTable.deletedAt),
    visibleDocument(userId, documentTable),
    inFolder(documentTable.id),
  );
  const documentFile = and(
    isNotNull(semanticChunkTable.assetId),
    eq(fileDocument.workspaceId, workspaceId),
    isNull(fileDocument.deletedAt),
    visibleDocument(userId, fileDocument),
    inFolder(fileDocument.id),
  );
  const taskFile = and(
    isNotNull(semanticChunkTable.assetId),
    eq(fileProject.workspaceId, workspaceId),
    isNull(fileTask.archivedAt),
    notDraft,
    projectAccessCondition(userId, fileProject.id),
  );
  const taskComment = and(
    isNotNull(semanticChunkTable.activityId),
    eq(activityTable.type, "comment"),
    eq(commentProject.workspaceId, workspaceId),
    isNull(commentTask.archivedAt),
    projectAccessCondition(userId, commentProject.id),
  );
  const documentComment = and(
    isNotNull(semanticChunkTable.documentCommentId),
    eq(commentDocument.workspaceId, workspaceId),
    isNull(commentDocument.deletedAt),
    eq(commentDocument.isFolder, false),
    visibleDocument(userId, commentDocument),
  );
  const wanted = new Set(kinds);
  const pick = (kind: ChunkKind, condition: SQL | undefined) =>
    wanted.has(kind) ? condition : undefined;
  const whole = (list: (SQL | undefined)[]) => {
    const present = list.filter((c): c is SQL => c !== undefined);
    return present.length ? or(...present) : sql`false`;
  };
  const sources = !mayReadTasks
    ? scope.folderId || scope.library
      ? sql`false`
      : whole([pick("message", message)])
    : scope.folderId
      ? whole([pick("document", document), pick("file", documentFile)])
      : scope.library
        ? whole([
            pick("document", document),
            pick("file", documentFile),
            pick("file", taskFile),
          ])
        : whole([
            pick("message", message),
            pick("task", task),
            pick("document", document),
            pick("file", documentFile),
            pick("file", taskFile),
            pick("comment", taskComment),
            pick("document_comment", documentComment),
          ]);
  const access = and(eq(semanticChunkTable.workspaceId, workspaceId), sources);
  // Scores only the newest chunks the reader can open, so one question
  // never ranks a whole large workspace.
  const candidates = withSources(
    db
      .select({ id: semanticChunkTable.id })
      .from(semanticChunkTable)
      .$dynamic(),
  )
    .where(access)
    .orderBy(desc(semanticChunkTable.indexedAt))
    .limit(MAX_CANDIDATES)
    .as("candidates");
  const rows = await withSources(
    db
      .select({
        messageId: chatMessageTable.id,
        body: chatMessageTable.body,
        channelId: chatChannelTable.id,
        channelName: chatChannelTable.name,
        taskId: taskTable.id,
        taskTitle: taskTable.title,
        taskDescription: taskTable.description,
        documentId: documentTable.id,
        documentTitle: documentTable.title,
        documentStart: sql<
          string | null
        >`left(${documentTable.content}, ${FIRST_PART})`,
        part: semanticChunkTable.text,
        filename: assetTable.filename,
        fileDocumentId: fileDocument.id,
        fileTaskId: fileTask.id,
        activityId: activityTable.id,
        activityContent: activityTable.content,
        documentCommentId: documentCommentTable.id,
        documentCommentContent: documentCommentTable.content,
        score,
      })
      .from(semanticChunkTable)
      .innerJoin(candidates, eq(candidates.id, semanticChunkTable.id))
      .$dynamic(),
  )
    .orderBy(desc(score))
    // More than are returned: several parts of one source count once.
    .limit(MAX_RESULTS * 4);

  const found = rows
    .filter((row) => row.score >= MIN_SCORE)
    .map((row) => {
      if (row.messageId && row.channelId) {
        return {
          kind: "message" as const,
          id: row.messageId,
          text: row.body ?? "",
          channelId: row.channelId,
          channelName: row.channelName ?? "",
        };
      }
      if (row.taskId) {
        return {
          kind: "task" as const,
          id: row.taskId,
          text: `${row.taskTitle}\n${row.taskDescription ?? ""}`,
        };
      }
      if (row.documentId) {
        return {
          kind: "document" as const,
          id: row.documentId,
          text: row.part ?? `${row.documentTitle}\n${row.documentStart ?? ""}`,
        };
      }
      if (row.activityId) {
        return {
          kind: "comment" as const,
          id: row.activityId,
          text: row.activityContent ?? "",
        };
      }
      if (row.documentCommentId) {
        return {
          kind: "document_comment" as const,
          id: row.documentCommentId,
          text: row.documentCommentContent ?? "",
        };
      }
      const words = `File ${row.filename ?? ""}:\n${row.part ?? ""}`;
      return row.fileDocumentId
        ? { kind: "document" as const, id: row.fileDocumentId, text: words }
        : { kind: "task" as const, id: row.fileTaskId ?? "", text: words };
    });
  // The best part of each source, best source first.
  const seen = new Set<string>();
  return found
    .filter((item) => {
      const key = `${item.kind}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_RESULTS);
}
