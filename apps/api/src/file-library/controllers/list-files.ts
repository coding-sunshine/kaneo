import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import db from "../../database";
import {
  assetTable,
  chatChannelTable,
  chatMessageFileTable,
  documentTable,
  projectTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { readableChannel } from "../../chat/readable-channel";
import { documentVisibility } from "../../document/visibility";
import { isWorkspaceGuest } from "../../guest/is-workspace-guest";
import { projectAccessCondition } from "../../project-access/project-access-condition";
import { decodeCursor, encodeCursor } from "../cursor";
import { assetWordsMatch } from "../../search/file-words-match";
import { buildFtsQuery } from "../../search/fts";
import { escapeLikePattern } from "../../search/like-pattern";
import {
  isAttachment,
  notDraft,
} from "../../task/controllers/task-attachments";

const LIMIT = 200;

// The database keeps microseconds and a cursor carries milliseconds, so every
// source orders and compares by the millisecond. Without that, a row sharing
// the cursor's millisecond could fall between two pages.
const ms = (column: PgColumn) =>
  sql<Date>`date_trunc('milliseconds', ${column})`;

const fileColumns = {
  id: assetTable.id,
  filename: assetTable.filename,
  mimeType: assetTable.mimeType,
  size: assetTable.size,
  createdAt: assetTable.createdAt,
  addedById: userTable.id,
  addedByName: userTable.name,
};
const newestFirst = [desc(ms(assetTable.createdAt)), desc(assetTable.id)];

/**
 * Every file the person can open in a workspace: ticket attachments, document
 * files and files sent in chat. Each source applies the same rule that guards
 * its own pages, in SQL before the search and the limit, so a hidden file is
 * never counted, matched or named.
 */
export async function listFiles(
  workspaceId: string,
  userId: string,
  query: string | undefined,
  cursor: string | undefined,
  apiBaseUrl: string,
  // `source` keeps one kind and skips the other two queries. `images` adds
  // the pictures pasted into a ticket's text, under the same team rule.
  only: {
    source?: "ticket" | "document" | "chat";
    images?: boolean;
    // A documents-only assistant session never sees files sent in chat.
    skipChat?: boolean;
  } = {},
) {
  const after = cursor ? decodeCursor(cursor) : null;
  const olderThanCursor = (created: PgColumn, id: PgColumn) => {
    if (!after) return undefined;
    const at = sql`${after.at.toISOString()}::timestamp`;
    return or(
      sql`${ms(created)} < ${at}`,
      and(sql`${ms(created)} = ${at}`, sql`${id} < ${after.id}`),
    );
  };
  const named = (filename: PgColumn) =>
    query ? ilike(filename, `%${escapeLikePattern(query)}%`) : undefined;
  // A stored file also matches by the words read from it.
  const fts = query ? buildFtsQuery(query) : null;
  const namedOrSays = (filename: PgColumn, assetId: PgColumn) =>
    fts ? or(named(filename), assetWordsMatch(assetId, fts)) : named(filename);
  const guest = await isWorkspaceGuest(workspaceId, userId);

  const wants = (kind: "ticket" | "document" | "chat") =>
    !(kind === "chat" && only.skipChat) &&
    (!only.source || only.source === kind);

  const tickets = !wants("ticket")
    ? []
    : await db
        .select({
          ...fileColumns,
          sourceId: taskTable.id,
          sourceName: taskTable.title,
          projectId: projectTable.id,
          teamName: projectTable.name,
          number: taskTable.number,
        })
        .from(assetTable)
        .innerJoin(taskTable, eq(taskTable.id, assetTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .leftJoin(userTable, eq(userTable.id, assetTable.createdBy))
        .where(
          and(
            eq(projectTable.workspaceId, workspaceId),
            // A pasted picture is a file of its ticket like any other: the team
            // rule below guards it the same way.
            only.images ? undefined : isAttachment,
            notDraft,
            projectAccessCondition(userId, projectTable.id),
            namedOrSays(assetTable.filename, assetTable.id),
            olderThanCursor(assetTable.createdAt, assetTable.id),
          ),
        )
        .orderBy(...newestFirst)
        .limit(LIMIT + 1);

  const documents = !wants("document")
    ? []
    : await db
        .select({
          ...fileColumns,
          sourceId: documentTable.id,
          sourceName: documentTable.title,
        })
        .from(assetTable)
        .innerJoin(documentTable, eq(documentTable.id, assetTable.documentId))
        .leftJoin(userTable, eq(userTable.id, assetTable.createdBy))
        .where(
          and(
            eq(documentTable.workspaceId, workspaceId),
            isNull(documentTable.deletedAt),
            documentVisibility(userId, documentTable),
            namedOrSays(assetTable.filename, assetTable.id),
            olderThanCursor(assetTable.createdAt, assetTable.id),
          ),
        )
        .orderBy(...newestFirst)
        .limit(LIMIT + 1);

  const chat = !wants("chat")
    ? []
    : await db
        .select({
          id: chatMessageFileTable.id,
          filename: chatMessageFileTable.filename,
          mimeType: chatMessageFileTable.mimeType,
          size: chatMessageFileTable.size,
          createdAt: chatMessageFileTable.createdAt,
          addedById: userTable.id,
          addedByName: userTable.name,
          sourceId: chatChannelTable.id,
          sourceName: chatChannelTable.name,
          messageId: chatMessageFileTable.messageId,
          isDirect: sql<boolean>`${chatChannelTable.directKey} is not null`,
        })
        .from(chatMessageFileTable)
        .innerJoin(
          chatChannelTable,
          eq(chatChannelTable.id, chatMessageFileTable.channelId),
        )
        .leftJoin(userTable, eq(userTable.id, chatMessageFileTable.uploadedBy))
        .where(
          and(
            eq(chatMessageFileTable.workspaceId, workspaceId),
            eq(chatChannelTable.workspaceId, workspaceId),
            readableChannel(userId, workspaceId, guest),
            named(chatMessageFileTable.filename),
            olderThanCursor(
              chatMessageFileTable.createdAt,
              chatMessageFileTable.id,
            ),
          ),
        )
        .orderBy(
          desc(ms(chatMessageFileTable.createdAt)),
          desc(chatMessageFileTable.id),
        )
        .limit(LIMIT + 1);

  const rows = [
    ...tickets.map((row) => ({
      ...row,
      kind: "ticket" as const,
      messageId: null,
      isDirect: false,
    })),
    ...documents.map((row) => ({
      ...row,
      kind: "document" as const,
      projectId: null,
      teamName: null,
      number: null,
      messageId: null,
      isDirect: false,
    })),
    ...chat.map((row) => ({
      ...row,
      kind: "chat" as const,
      projectId: null,
      teamName: null,
      number: null,
      sourceName: row.isDirect ? "" : row.sourceName,
    })),
  ];

  const sorted = rows.sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const page = sorted.slice(0, LIMIT);
  const last = page[page.length - 1];
  const files = page.map((row) => ({
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    createdAt: row.createdAt,
    // A chat file is served by its channel's route, which checks the
    // channel; every other file by /asset.
    url:
      row.kind === "chat"
        ? `${apiBaseUrl}/chat/workspace/${workspaceId}/channels/${row.sourceId}/files/${row.id}`
        : `${apiBaseUrl}/asset/${row.id}`,
    addedBy:
      row.addedById && row.addedByName !== null
        ? { id: row.addedById, name: row.addedByName }
        : null,
    source: {
      kind: row.kind,
      id: row.sourceId,
      name: row.sourceName,
      projectId: row.projectId,
      teamName: row.teamName,
      number: row.number,
      messageId: row.messageId,
      isDirect: row.isDirect,
    },
  }));
  return {
    files,
    nextCursor:
      sorted.length > LIMIT && last
        ? encodeCursor({ at: last.createdAt, id: last.id })
        : null,
  };
}
