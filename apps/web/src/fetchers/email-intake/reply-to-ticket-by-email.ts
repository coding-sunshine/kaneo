import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

/**
 * Sends a reply by email. Pass the same idempotency key when retrying the
 * same submit, so the requester gets it once.
 */
async function replyToTicketByEmail(
  taskId: string,
  content: string,
  idempotencyKey: string,
) {
  const response = await client["email-intake"].task[":taskId"].reply.$post({
    param: { taskId },
    header: { "idempotency-key": idempotencyKey },
    json: { content },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export default replyToTicketByEmail;
