import { and, eq, inArray, isNull } from "drizzle-orm";
import db from "../database";
import {
  activityTable,
  documentCommentTable,
  documentTable,
  projectTable,
  taskTable,
  topicTable,
  userTable,
  workspaceTable,
} from "../database/schema";
import { documentParentName } from "../document/controllers/list-documents";
import { documentVisibility, topicAccess } from "../document/visibility";
import { embed } from "../assist/embeddings";
import { projectAccessCondition } from "../project-access/project-access-condition";
import { type ChunkKind, findChunks } from "../semantic-search/find-chunks";
import { semanticSearchAllowed } from "../semantic-search/workspace-setting";
import {
  createdInRange,
  hasTaskOnlyFilter as hasTaskOnly,
  notArchivedTask,
  type SearchFilters,
  taskFilters,
} from "./filters";
import type { MeaningDeps, MeaningHit, MeaningKind } from "./hybrid";
import { queryVectors } from "./query-vector-cache";
import type { SearchResult } from "./search-result";

// Task and document hits can also be found through the words of a file on them.
const chunkKindsOf = (kinds: MeaningKind[]): ChunkKind[] => [
  ...kinds,
  ...(kinds.includes("task") || kinds.includes("document")
    ? (["file"] as const)
    : []),
];

/** The real services behind `addMeaning`, for one search. */
export function meaningDeps(
  userId: string,
  workspaceId: string,
  filters: SearchFilters,
): MeaningDeps {
  const loadTasks = async (ids: string[]): Promise<SearchResult[]> => {
    if (!ids.length) return [];
    const rows = await db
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
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .leftJoin(workspaceTable, eq(projectTable.workspaceId, workspaceTable.id))
      .leftJoin(userTable, eq(taskTable.userId, userTable.id))
      .where(
        and(
          eq(projectTable.workspaceId, workspaceId),
          projectAccessCondition(userId, projectTable.id),
          taskFilters(filters),
          inArray(taskTable.id, ids),
        ),
      );
    return rows.map((task) => ({
      id: task.id,
      type: "task" as const,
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
      relevanceScore: 0,
      taskNumber: task.taskNumber || undefined,
      priority: task.priority || undefined,
      status: task.status,
      archivedAt: task.archivedAt,
    }));
  };

  const loadDocuments = async (ids: string[]): Promise<SearchResult[]> => {
    if (!ids.length || hasTaskOnly(filters)) return [];
    const rows = await db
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
        parentName: documentParentName(userId),
      })
      .from(documentTable)
      .leftJoin(
        topicTable,
        and(
          eq(topicTable.id, documentTable.topicId),
          topicAccess(userId, topicTable.id),
        ),
      )
      .leftJoin(
        workspaceTable,
        eq(documentTable.workspaceId, workspaceTable.id),
      )
      .leftJoin(
        projectTable,
        and(
          eq(documentTable.projectId, projectTable.id),
          projectAccessCondition(userId, projectTable.id),
        ),
      )
      .where(
        and(
          eq(documentTable.workspaceId, workspaceId),
          isNull(documentTable.deletedAt),
          eq(documentTable.isFolder, false),
          documentVisibility(userId, {
            id: documentTable.id,
            workspaceId: documentTable.workspaceId,
            creatorId: documentTable.creatorId,
            scope: documentTable.scope,
            projectId: documentTable.projectId,
            workProjectId: documentTable.workProjectId,
            taskId: documentTable.taskId,
          }),
          createdInRange(documentTable.createdAt, filters),
          inArray(documentTable.id, ids),
        ),
      );
    return rows.map((doc) => ({
      id: doc.id,
      type: "document" as const,
      title: doc.title,
      projectId: doc.projectId || undefined,
      projectName: doc.projectName || undefined,
      workspaceId: doc.workspaceId,
      workspaceName: doc.workspaceName || undefined,
      userId: doc.userId || undefined,
      createdAt: doc.createdAt,
      relevanceScore: 0,
      status: doc.status,
      topicName: doc.topicName ?? undefined,
      scope: doc.scope,
      parentName: doc.parentName,
    }));
  };

  const loadComments = async (ids: string[]): Promise<SearchResult[]> => {
    if (!ids.length) return [];
    const rows = await db
      .select({
        id: activityTable.id,
        content: activityTable.content,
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
      })
      .from(activityTable)
      .innerJoin(taskTable, eq(activityTable.taskId, taskTable.id))
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .leftJoin(workspaceTable, eq(projectTable.workspaceId, workspaceTable.id))
      .leftJoin(userTable, eq(activityTable.userId, userTable.id))
      .where(
        and(
          eq(projectTable.workspaceId, workspaceId),
          projectAccessCondition(userId, projectTable.id),
          eq(activityTable.type, "comment"),
          notArchivedTask(filters),
          createdInRange(activityTable.createdAt, filters),
          inArray(activityTable.id, ids),
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      type: "comment" as const,
      title: `Comment on ${row.taskTitle || "task"}`,
      content: row.content ?? undefined,
      projectId: row.projectId,
      projectName: row.projectName || undefined,
      projectSlug: row.projectSlug || undefined,
      workspaceId: row.workspaceId || undefined,
      workspaceName: row.workspaceName || undefined,
      userId: row.userId || undefined,
      userName: row.userName || undefined,
      createdAt: row.createdAt,
      relevanceScore: 0,
      taskId: row.taskId,
      taskNumber: row.taskNumber || undefined,
    }));
  };

  const loadDocumentComments = async (
    ids: string[],
  ): Promise<SearchResult[]> => {
    if (!ids.length || hasTaskOnly(filters)) return [];
    const rows = await db
      .select({
        id: documentCommentTable.id,
        content: documentCommentTable.content,
        documentId: documentTable.id,
        documentTitle: documentTable.title,
        workspaceId: documentTable.workspaceId,
        workspaceName: workspaceTable.name,
        userId: documentCommentTable.userId,
        userName: userTable.name,
        createdAt: documentCommentTable.createdAt,
      })
      .from(documentCommentTable)
      .innerJoin(
        documentTable,
        eq(documentTable.id, documentCommentTable.documentId),
      )
      .leftJoin(
        workspaceTable,
        eq(documentTable.workspaceId, workspaceTable.id),
      )
      .leftJoin(userTable, eq(documentCommentTable.userId, userTable.id))
      .where(
        and(
          eq(documentTable.workspaceId, workspaceId),
          isNull(documentTable.deletedAt),
          eq(documentTable.isFolder, false),
          documentVisibility(userId, {
            id: documentTable.id,
            workspaceId: documentTable.workspaceId,
            creatorId: documentTable.creatorId,
            scope: documentTable.scope,
            projectId: documentTable.projectId,
            workProjectId: documentTable.workProjectId,
            taskId: documentTable.taskId,
          }),
          createdInRange(documentCommentTable.createdAt, filters),
          inArray(documentCommentTable.id, ids),
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      type: "document_comment" as const,
      title: `Comment on ${row.documentTitle || "document"}`,
      content: row.content,
      workspaceId: row.workspaceId,
      workspaceName: row.workspaceName || undefined,
      userId: row.userId || undefined,
      userName: row.userName || undefined,
      createdAt: row.createdAt,
      relevanceScore: 0,
      documentId: row.documentId,
    }));
  };

  const idsOf = (hits: MeaningHit[], kind: MeaningHit["kind"]) =>
    hits.filter((h) => h.kind === kind).map((h) => h.id);

  return {
    allowed: semanticSearchAllowed,
    // A repeated query is embedded once, so it is billed once.
    embed: async (texts) => {
      const [text] = texts;
      if (texts.length !== 1 || text === undefined)
        return embed(texts, {
          workspaceId,
          userId,
          purpose: "embedding-query",
        });
      return [
        await queryVectors.get(workspaceId, text, async () => {
          const [vector] = await embed([text], {
            workspaceId,
            userId,
            purpose: "embedding-query",
          });
          if (!vector) throw new Error("The embedding service sent no vector");
          return vector;
        }),
      ];
    },
    findChunks: (reader, vector, kinds) =>
      findChunks(reader, vector, {}, chunkKindsOf(kinds)),
    load: async (hits) => [
      ...(await loadTasks(idsOf(hits, "task"))),
      ...(await loadDocuments(idsOf(hits, "document"))),
      ...(await loadComments(idsOf(hits, "comment"))),
      ...(await loadDocumentComments(idsOf(hits, "document_comment"))),
    ],
  };
}
