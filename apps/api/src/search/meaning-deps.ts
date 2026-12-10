import { and, eq, inArray, isNull } from "drizzle-orm";
import db from "../database";
import {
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
import { findChunks } from "../semantic-search/find-chunks";
import { semanticSearchAllowed } from "../semantic-search/workspace-setting";
import {
  createdInRange,
  hasTaskOnlyFilter as hasTaskOnly,
  type SearchFilters,
  taskFilters,
} from "./filters";
import type { MeaningDeps, MeaningHit } from "./hybrid";
import type { SearchResult } from "./search-result";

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

  const idsOf = (hits: MeaningHit[], kind: MeaningHit["kind"]) =>
    hits.filter((h) => h.kind === kind).map((h) => h.id);

  return {
    allowed: semanticSearchAllowed,
    embed,
    findChunks: (reader, vector) => findChunks(reader, vector),
    load: async (hits) => [
      ...(await loadTasks(idsOf(hits, "task"))),
      ...(await loadDocuments(idsOf(hits, "document"))),
    ],
  };
}
