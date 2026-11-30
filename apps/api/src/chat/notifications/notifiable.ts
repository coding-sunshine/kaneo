import { and, eq, inArray } from "drizzle-orm";
import db from "../../database";
import {
  userTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../database/schema";
import { hasInstanceAdminRole } from "../../utils/instance-admin-role";
import { rolesAllow } from "../../utils/role-permissions";
import { splitRoles } from "../../utils/split-roles";
import { notBannedCondition } from "../../utils/user-ban";

/**
 * Of these channel readers, the ones an Inbox row may go to: workspace members
 * who are not banned and whose role grants workspace read. This is
 * canReceiveResourceNotification for a chat message, in two queries for any
 * number of people; findChannelReaders has already applied the channel rules.
 */
export async function findNotifiable(workspaceId: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  const [members, stored] = await Promise.all([
    db
      .select({
        id: userTable.id,
        instanceRole: userTable.role,
        memberRole: workspaceUserTable.role,
      })
      .from(userTable)
      .innerJoin(
        workspaceUserTable,
        and(
          eq(workspaceUserTable.userId, userTable.id),
          eq(workspaceUserTable.workspaceId, workspaceId),
        ),
      )
      .where(and(inArray(userTable.id, userIds), notBannedCondition())),
    db
      .select({
        role: workspaceRoleTable.role,
        permission: workspaceRoleTable.permission,
      })
      .from(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, workspaceId)),
  ]);
  const allowed = new Set(
    members
      .filter(
        (member) =>
          hasInstanceAdminRole(member.instanceRole) ||
          rolesAllow(splitRoles(member.memberRole), stored, {
            workspace: ["read"],
          }),
      )
      .map((member) => member.id),
  );
  return userIds.filter((id) => allowed.has(id));
}
