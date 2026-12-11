import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { aiEnabledChannel } from "../assist/ai-allowed-channel";
import { embed, isSemanticSearchEnabled } from "../assist/embeddings";
import db from "../database";
import {
  activityTable,
  assetTable,
  chatChannelTable,
  chatMessageTable,
  documentCommentTable,
  documentTable,
  fileTextTable,
  projectTable,
  semanticChunkTable,
  semanticIndexStateTable,
  semanticSearchSettingTable,
  taskTable,
} from "../database/schema";
import { workspaceIsActive } from "../workspace/archive/active-workspace-sql";
import { notDraft } from "../task/controllers/task-attachments";
import {
  commentText,
  documentCommentText,
  documentText,
  fileWords,
  md5,
  messageText,
  taskText,
} from "./source-text";
import { textParts } from "./text-parts";
import { EmbeddingCapError, startIndexRun, takeRunParts } from "./embed-budget";
import { embeddingEgressAllowed } from "./workspace-setting";

const BATCH = 64;
// A long source brings up to ten parts each: fewer rows a run, and a few
// parts a request.
const LONG_BATCH = 16;
const PARTS_PER_REQUEST = 16;

type Kind =
  | "message"
  | "task"
  | "document"
  | "file"
  | "comment"
  | "documentComment";
type Column =
  | "messageId"
  | "taskId"
  | "documentId"
  | "assetId"
  | "activityId"
  | "documentCommentId";
type Mark = { lastAt: string; lastId: string };
type Row = {
  sourceId: string;
  text: string;
  hash: string;
  stale: boolean;
  at: string;
};

const COLUMN: Record<Kind, Column> = {
  message: "messageId",
  task: "taskId",
  document: "documentId",
  file: "assetId",
  comment: "activityId",
  documentComment: "documentCommentId",
};
// The kinds embedded in parts.
const LONG = new Set<Kind>(["document", "file"]);

// No embedding yet, or one of older text.
const staleOf = (hash: SQL<string>) =>
  sql<boolean>`(${semanticChunkTable.id} is null or ${semanticChunkTable.contentHash} <> ${hash})`;

// Rows changed after the mark, in change order, so a run reads only what
// changed since the last one.
const afterMark = (at: SQL, id: SQL, mark: Mark) =>
  sql`(${at}, ${id}) > (${mark.lastAt}::timestamp, ${mark.lastId})`;

function changedMessages(workspaceId: string, mark: Mark | null) {
  const at = sql`coalesce(${chatMessageTable.editedAt}, ${chatMessageTable.createdAt})`;
  const hash = md5(messageText);
  return db
    .select({
      sourceId: chatMessageTable.id,
      text: messageText,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(chatMessageTable)
    .innerJoin(
      chatChannelTable,
      eq(chatChannelTable.id, chatMessageTable.channelId),
    )
    .leftJoin(
      semanticChunkTable,
      eq(semanticChunkTable.messageId, chatMessageTable.id),
    )
    .where(
      and(
        eq(chatChannelTable.workspaceId, workspaceId),
        // Direct messages and channels with AI turned off are never embedded.
        isNull(chatChannelTable.directKey),
        aiEnabledChannel(),
        sql`length(trim(${chatMessageTable.body})) > 0`,
        // No mark: messages never embedded, which the mark has already passed
        // (a channel whose AI was turned back on).
        mark
          ? afterMark(at, sql`${chatMessageTable.id}`, mark)
          : isNull(semanticChunkTable.id),
      ),
    )
    .orderBy(asc(at), asc(chatMessageTable.id))
    .limit(BATCH);
}

function changedTasks(workspaceId: string, mark: Mark) {
  const at = sql`coalesce(${taskTable.updatedAt}, ${taskTable.createdAt})`;
  const hash = md5(taskText);
  return db
    .select({
      sourceId: taskTable.id,
      text: taskText,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(semanticChunkTable, eq(semanticChunkTable.taskId, taskTable.id))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        afterMark(at, sql`${taskTable.id}`, mark),
      ),
    )
    .orderBy(asc(at), asc(taskTable.id))
    .limit(BATCH);
}

function changedDocuments(workspaceId: string, mark: Mark) {
  const at = sql`coalesce(${documentTable.updatedAt}, ${documentTable.createdAt})`;
  const hash = md5(documentText);
  return db
    .select({
      sourceId: documentTable.id,
      text: documentText,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(documentTable)
    .leftJoin(
      semanticChunkTable,
      and(
        eq(semanticChunkTable.documentId, documentTable.id),
        eq(semanticChunkTable.part, 0),
      ),
    )
    .where(
      and(
        eq(documentTable.workspaceId, workspaceId),
        isNull(documentTable.deletedAt),
        eq(documentTable.isFolder, false),
        afterMark(at, sql`${documentTable.id}`, mark),
      ),
    )
    .orderBy(asc(at), asc(documentTable.id))
    .limit(LONG_BATCH);
}

// Files whose words were read since the mark: files on issues, and files in
// documents that are not in the trash.
function changedFiles(workspaceId: string, mark: Mark) {
  const at = sql`${fileTextTable.readAt}`;
  const hash = md5(fileWords);
  return db
    .select({
      sourceId: assetTable.id,
      text: fileWords,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(fileTextTable)
    .innerJoin(assetTable, eq(assetTable.id, fileTextTable.assetId))
    .leftJoin(documentTable, eq(documentTable.id, assetTable.documentId))
    .leftJoin(
      semanticChunkTable,
      and(
        eq(semanticChunkTable.assetId, assetTable.id),
        eq(semanticChunkTable.part, 0),
      ),
    )
    .where(
      and(
        eq(fileTextTable.workspaceId, workspaceId),
        eq(fileTextTable.status, "read"),
        or(
          and(isNotNull(assetTable.taskId), notDraft),
          and(
            isNotNull(assetTable.documentId),
            isNull(documentTable.deletedAt),
          ),
        ),
        afterMark(at, sql`${assetTable.id}`, mark),
      ),
    )
    .orderBy(asc(at), asc(assetTable.id))
    .limit(LONG_BATCH);
}

// Task comments are activity rows of type `comment`; who may read one is
// decided at search time from its ticket.
function changedComments(workspaceId: string, mark: Mark) {
  const at = sql`coalesce(${activityTable.updatedAt}, ${activityTable.createdAt})`;
  const hash = md5(commentText);
  return db
    .select({
      sourceId: activityTable.id,
      text: commentText,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(activityTable)
    .innerJoin(taskTable, eq(taskTable.id, activityTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      semanticChunkTable,
      eq(semanticChunkTable.activityId, activityTable.id),
    )
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        eq(activityTable.type, "comment"),
        sql`length(trim(coalesce(${activityTable.content}, ''))) > 0`,
        afterMark(at, sql`${activityTable.id}`, mark),
      ),
    )
    .orderBy(asc(at), asc(activityTable.id))
    .limit(BATCH);
}

function changedDocumentComments(workspaceId: string, mark: Mark) {
  const at = sql`coalesce(${documentCommentTable.updatedAt}, ${documentCommentTable.createdAt})`;
  const hash = md5(documentCommentText);
  return db
    .select({
      sourceId: documentCommentTable.id,
      text: documentCommentText,
      hash,
      stale: staleOf(hash),
      at: sql<string>`${at}::text`,
    })
    .from(documentCommentTable)
    .innerJoin(
      documentTable,
      eq(documentTable.id, documentCommentTable.documentId),
    )
    .leftJoin(
      semanticChunkTable,
      eq(semanticChunkTable.documentCommentId, documentCommentTable.id),
    )
    .where(
      and(
        eq(documentTable.workspaceId, workspaceId),
        isNull(documentTable.deletedAt),
        sql`length(trim(${documentCommentTable.content})) > 0`,
        afterMark(at, sql`${documentCommentTable.id}`, mark),
      ),
    )
    .orderBy(asc(at), asc(documentCommentTable.id))
    .limit(BATCH);
}

const CHANGED: Record<
  Kind,
  (workspaceId: string, mark: Mark) => Promise<Row[]>
> = {
  message: changedMessages,
  task: changedTasks,
  document: changedDocuments,
  file: changedFiles,
  comment: changedComments,
  documentComment: changedDocumentComments,
};

async function readMark(workspaceId: string, kind: Kind): Promise<Mark> {
  const [row] = await db
    .select({
      lastAt: semanticIndexStateTable.lastAt,
      lastId: semanticIndexStateTable.lastId,
    })
    .from(semanticIndexStateTable)
    .where(
      and(
        eq(semanticIndexStateTable.workspaceId, workspaceId),
        eq(semanticIndexStateTable.kind, kind),
      ),
    );
  return row ?? { lastAt: "-infinity", lastId: "" };
}

/** Embeds one batch of a kind changed since the mark; returns how many. */
async function indexKind(workspaceId: string, kind: Kind) {
  const rows = await CHANGED[kind](
    workspaceId,
    await readMark(workspaceId, kind),
  );
  const last = rows.at(-1);
  if (!last) return 0;
  const count = await embedRows(workspaceId, kind, rows);
  const mark = { lastAt: last.at, lastId: last.sourceId };
  await db
    .insert(semanticIndexStateTable)
    .values({ workspaceId, kind, ...mark })
    .onConflictDoUpdate({
      target: [
        semanticIndexStateTable.workspaceId,
        semanticIndexStateTable.kind,
      ],
      set: mark,
    });
  return count;
}

/** Embeds one batch of messages the mark passed without an embedding. */
async function backfillMessages(workspaceId: string) {
  return embedRows(
    workspaceId,
    "message",
    await changedMessages(workspaceId, null),
  );
}

async function embedRows(workspaceId: string, kind: Kind, rows: Row[]) {
  const stale = rows.filter((row) => row.stale);
  const long = LONG.has(kind);
  const column = COLUMN[kind];
  const pieces = stale.flatMap((row) =>
    (long ? textParts(row.text) : [row.text]).map((text, part) => ({
      row,
      text,
      part,
    })),
  );
  let at = 0;
  try {
    while (at < pieces.length) {
      const group = pieces.slice(
        at,
        at + takeRunParts(Math.min(PARTS_PER_REQUEST, pieces.length - at)),
      );
      const vectors = await embed(
        group.map((piece) => piece.text),
        { workspaceId, purpose: "embedding-index" },
      );
      at += group.length;
      for (const [index, piece] of group.entries()) {
        const set = {
          // Every part carries the source's hash; part 0 is the one compared.
          contentHash: piece.row.hash,
          text: long ? piece.text : null,
          embedding: vectors[index] as number[],
          indexedAt: new Date(),
        };
        await db
          .insert(semanticChunkTable)
          .values({
            workspaceId,
            [column]: piece.row.sourceId,
            part: piece.part,
            ...set,
          })
          .onConflictDoUpdate({
            target: long
              ? [semanticChunkTable[column], semanticChunkTable.part]
              : semanticChunkTable[column],
            set,
          });
      }
    }
  } catch (error) {
    // A cap can stop a source between its parts. Part 0 alone would read as
    // up to date, so the half-written sources are forgotten and redone.
    if (error instanceof EmbeddingCapError) {
      const cut = new Set(
        pieces.slice(0, at).map((piece) => piece.row.sourceId),
      );
      const rest = new Set(pieces.slice(at).map((piece) => piece.row.sourceId));
      const half = [...cut].filter((id) => rest.has(id));
      if (half.length)
        await db
          .delete(semanticChunkTable)
          .where(inArray(semanticChunkTable[column], half));
    }
    throw error;
  }
  // A source that got shorter loses the parts it no longer has.
  for (const row of long ? stale : []) {
    await db
      .delete(semanticChunkTable)
      .where(
        and(
          eq(semanticChunkTable[column], row.sourceId),
          gte(semanticChunkTable.part, textParts(row.text).length),
        ),
      );
  }
  return stale.length;
}

/** Forgets what was embedded from channels whose AI was turned off since. */
async function forgetAiDisabledChannels() {
  await db
    .delete(semanticChunkTable)
    .where(
      inArray(
        semanticChunkTable.messageId,
        db
          .select({ id: chatMessageTable.id })
          .from(chatMessageTable)
          .innerJoin(
            chatChannelTable,
            eq(chatChannelTable.id, chatMessageTable.channelId),
          )
          .where(eq(chatChannelTable.aiDisabled, true)),
      ),
    );
}

/**
 * Embeds what changed since the last run, a batch of each kind (messages,
 * tickets, documents, the words read from files, and ticket and document
 * comments) per
 * workspace that turned search by meaning on and may send its text out.
 * The scheduler runs it every minute; a new workspace backfills over its
 * first runs. Does nothing without the server key.
 */
export async function indexSemanticChunks() {
  if (!isSemanticSearchEnabled()) return { indexed: 0 };
  await forgetAiDisabledChannels();
  const workspaces = await db
    .select({ id: semanticSearchSettingTable.workspaceId })
    .from(semanticSearchSettingTable)
    .where(
      and(
        eq(semanticSearchSettingTable.enabled, true),
        workspaceIsActive(semanticSearchSettingTable.workspaceId),
      ),
    );
  startIndexRun();
  let indexed = 0;
  for (const workspace of workspaces) {
    if (!(await embeddingEgressAllowed(workspace.id))) continue;
    try {
      for (const kind of Object.keys(COLUMN) as Kind[])
        indexed += await indexKind(workspace.id, kind);
      indexed += await backfillMessages(workspace.id);
    } catch (error) {
      if (!(error instanceof EmbeddingCapError)) throw error;
      // The workspace's own cap skips it for the day; the others stop the run.
      // Nothing is marked past what was embedded, so the next run resumes.
      if (error.scope === "workspace") continue;
      break;
    }
  }
  return { indexed };
}
