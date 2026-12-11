import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

export async function searchAsk(workspaceId: string, question: string) {
  const response = await client.search.ask.$post({
    json: { workspaceId, question },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export type SearchAskResult = Awaited<ReturnType<typeof searchAsk>>;
