import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

async function getTriageCounts(workspaceId: string) {
  const response = await client.task["triage-counts"].$get({
    query: { workspaceId },
  });

  if (!response.ok) {
    throw await HttpError.fromResponse(response);
  }

  return response.json();
}

export default getTriageCounts;
