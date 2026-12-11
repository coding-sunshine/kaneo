import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { getProjectAnalytics } from "./controllers/get-project-analytics";
import { projectAnalyticsSchema } from "./response";
import { analyticsQuery, projectIdParam } from "./schema";

const projectRoute = createRoute({
  method: "get",
  operationId: "getProjectAnalytics",
  path: "/project/{projectId}",
  tags: ["Analytics"],
  summary: "Get a team's analytics",
  description:
    "Overdue issues, weekly throughput, cycle time (median and 75th percentile of started to completed) and, with cycleId, a daily cycle burndown. Weeks start on Monday, UTC.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ project: ["read"], task: ["read"] }),
  ] as const,
  request: { params: projectIdParam, query: analyticsQuery },
  responses: {
    200: jsonResponse("Analytics of the team", projectAnalyticsSchema),
    403: errorResponse("Missing permission for this team"),
    404: errorResponse("Team or cycle not found"),
  },
});

const analytics = apiRouter().openapi(projectRoute, async (c) => {
  const { projectId } = c.req.valid("param");
  const { weeks, cycleId } = c.req.valid("query");
  return c.json(await getProjectAnalytics({ projectId, weeks, cycleId }), 200);
});

export default analytics;
