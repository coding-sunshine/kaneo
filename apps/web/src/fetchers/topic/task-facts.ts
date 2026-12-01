import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

/** What the AI read from one issue for the topics the caller can open. */
export async function getTaskFacts(workspaceId: string, taskId: string) {
  const response = await client.topic.workspace[":workspaceId"].task[
    ":taskId"
  ].facts.$get({ param: { workspaceId, taskId } });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export type TaskFact = Awaited<
  ReturnType<typeof getTaskFacts>
>["facts"][number];
