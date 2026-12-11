import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  OutboundRequestError,
  sendOutboundRequest,
} from "../../utils/outbound-request";
import { CALLBACK_ENDPOINT_ERROR, EventsRpcError } from "./errors";
import { webhookHeaders } from "./sign";

const REASONS: Record<OutboundRequestError["reason"], string> = {
  timeout: "timeout",
  http: "http_error",
  network: "network",
  response: "challenge_failed",
  destination: "destination_blocked",
};

function same(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Sends a signed single-use challenge to the callback and requires it echoed.
 * Goes through the public-destination fetch, so private addresses and
 * redirects fail here exactly as they do for deliveries.
 */
export async function verifyCallback(
  subscriptionId: string,
  url: string,
  secret: string,
): Promise<void> {
  const challenge = randomBytes(24).toString("base64url");
  const body = JSON.stringify({ type: "verification", challenge });
  const fail = (reason: string) =>
    new EventsRpcError(
      CALLBACK_ENDPOINT_ERROR,
      "Callback verification failed",
      {
        reason,
      },
    );
  let answer: unknown;
  try {
    answer = await sendOutboundRequest(
      url,
      {
        body,
        headers: webhookHeaders(
          secret,
          subscriptionId,
          `msg_verification_${randomUUID()}`,
          body,
        ),
      },
      { publicDestination: true, readJson: true, timeoutMs: 10_000 },
    );
  } catch (error) {
    throw fail(
      error instanceof OutboundRequestError ? REASONS[error.reason] : "network",
    );
  }
  const echoed = (answer as { challenge?: unknown } | null)?.challenge;
  if (typeof echoed !== "string" || !same(echoed, challenge)) {
    throw fail("challenge_failed");
  }
}
