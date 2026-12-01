import { and, eq, inArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  agentProposalTable,
  projectTable,
  assetTable,
  topicTable,
} from "../../database/schema";
import { releaseChildPages } from "../../document/release-child-pages";
import { publishEvent } from "../../events";
import { queueStorageCleanup } from "../../storage/cleanup-queue";
import { getProjectSubtaskParentProjects } from "../../task/get-subtask-parent-projects";
import { assertUnrelied } from "../../topic/controllers/assert-unrelied";
import getProject from "./get-project";

async function deleteProject(id: string, workspaceId: string) {
  const existingProject = await getProject(id, workspaceId);

  const parents = await getProjectSubtaskParentProjects(id);

  const deletedProject = await db.transaction(async (tx) => {
    // Locks the topics first, as every topic path does.
    await assertUnrelied(tx, { projectId: id });
    // Lock the owner before collecting keys so uploads cannot race the cascade.
    const [project] = await tx
      .select()
      .from(projectTable)
      .where(
        and(eq(projectTable.id, id), eq(projectTable.workspaceId, workspaceId)),
      )
      .for("update");
    if (!project)
      throw new HTTPException(404, { message: "Project not found" });
    const assets = await tx
      .select({ objectKey: assetTable.objectKey })
      .from(assetTable)
      .where(eq(assetTable.projectId, id));
    await queueStorageCleanup(tx, [
      ...assets.map((asset) => asset.objectKey),
      ...(project.backgroundObjectKey ? [project.backgroundObjectKey] : []),
    ]);
    // The team's documents and its issues' documents go with it.
    await releaseChildPages(
      tx,
      sql`doomed.project_id = ${id} OR doomed.task_id IN (
        SELECT task.id FROM task WHERE task.project_id = ${id}
      )`,
    );
    // `agent_proposal.project_id` has no foreign key (it also holds work
    // project and topic ids), so the team's proposals, and its topics'
    // decisions, go here before the topics cascade away.
    await tx
      .delete(agentProposalTable)
      .where(
        and(
          eq(agentProposalTable.workspaceId, workspaceId),
          or(
            eq(agentProposalTable.projectId, id),
            inArray(
              agentProposalTable.projectId,
              tx
                .select({ id: topicTable.id })
                .from(topicTable)
                .where(eq(topicTable.projectId, id)),
            ),
          ),
        ),
      );
    const [deleted] = await tx
      .delete(projectTable)
      .where(
        and(eq(projectTable.id, id), eq(projectTable.workspaceId, workspaceId)),
      )
      .returning();
    return deleted;
  });
  if (!deletedProject) {
    throw new HTTPException(500, {
      message: "Failed to delete project",
    });
  }

  await publishEvent("project.deleted", {
    projectId: id,
    workspaceId,
    name: existingProject.name,
    isPrivate: deletedProject.isPrivate,
  });
  await publishEvent("subtask-parents.refresh", {
    projects: parents.filter((parent) => parent.projectId !== id),
  });

  return existingProject;
}

export default deleteProject;
