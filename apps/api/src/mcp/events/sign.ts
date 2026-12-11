import { createHmac } from "node:crypto";

const MIN_KEY_BYTES = 24;
const MAX_KEY_BYTES = 64;

/** The raw signing key of a `whsec_<base64>` secret, or null when invalid. */
export function parseWebhookSecret(secret: string): Buffer | null {
  if (!secret.startsWith("whsec_")) return null;
  const encoded = secret.slice("whsec_".length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    return null;
  }
  const key = Buffer.from(encoded, "base64");
  return key.length >= MIN_KEY_BYTES && key.length <= MAX_KEY_BYTES
    ? key
    : null;
}

/** Standard Webhooks signature header value: `v1,` + base64 HMAC-SHA256. */
export function signWebhook(
  secret: string,
  messageId: string,
  timestampSeconds: number,
  body: string,
): string {
  const key = parseWebhookSecret(secret);
  if (!key) throw new Error("Invalid webhook signing secret");
  const digest = createHmac("sha256", key)
    .update(`${messageId}.${timestampSeconds}.${body}`)
    .digest("base64");
  return `v1,${digest}`;
}

export function webhookHeaders(
  secret: string,
  subscriptionId: string,
  messageId: string,
  body: string,
): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    "content-type": "application/json",
    "webhook-id": messageId,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signWebhook(secret, messageId, timestamp, body),
    "X-MCP-Subscription-Id": subscriptionId,
  };
}
