import { client } from "@kaneo/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

export type AssignedTasks = InferResponseType<
  (typeof client)["task"]["assigned"]["$get"],
  200
>;

export type AssignedTask = AssignedTasks["tasks"][number];

export type MyTasksTab =
  | "assigned"
  | "created"
  | "subscribed"
  | "activity"
  | "review";

async function getAssignedTasks(
  workspaceId: string,
  countOnly = false,
  tab: MyTasksTab = "assigned",
  projectId?: string,
) {
  const response = await client.task.assigned.$get({
    query: {
      workspaceId,
      countOnly: countOnly ? "true" : "false",
      tab,
      ...(projectId ? { projectId } : {}),
    },
  });

  if (!response.ok) {
    throw await HttpError.fromResponse(response);
  }

  return response.json();
}

export default getAssignedTasks;
