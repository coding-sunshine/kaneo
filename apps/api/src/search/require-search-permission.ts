import type { Context, Next } from "hono";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import type { PermissionMap } from "../utils/role-permissions";

export function requireSearchPermission(c: Context, next: Next) {
  // Route middleware runs before query validation.
  const type = c.req.query("type") ?? "all";
  let permissions: PermissionMap;
  switch (type) {
    case "projects":
      permissions = { project: ["read"] };
      break;
    case "workspaces":
    // Chat and the member list are open to anyone who can read the workspace.
    case "messages":
    case "people":
      permissions = { workspace: ["read"] };
      break;
    case "tasks":
    case "comments":
    case "activities":
    case "documents":
    case "pull_requests":
    case "document_comments":
      permissions = { project: ["read"], task: ["read"] };
      break;
    default:
      permissions = {
        project: ["read"],
        task: ["read"],
        workspace: ["read"],
      };
  }
  return requireWorkspacePermission(permissions)(c, next);
}
