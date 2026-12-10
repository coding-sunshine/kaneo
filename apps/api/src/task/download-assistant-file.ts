import { HTTPException } from "hono/http-exception";
import { destinationFetch } from "../import/destination-fetch";
import { createGuardedFetch } from "../import/guarded-fetch";

// An assistant names an https URL the API downloads: 25 MB inside a minute.
const MAX_DOWNLOAD_BYTES = 25_000_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

class PlainHttpError extends Error {}

// The guarded fetch follows redirects itself and allows plain http, so every
// hop is checked here, just before it is sent.
const httpsOnlyFetch: typeof destinationFetch = (input, init) => {
  if (new URL(String(input)).protocol !== "https:") {
    throw new PlainHttpError("The download left https.");
  }
  return destinationFetch(input, init);
};

export async function downloadAssistantFile(downloadUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(downloadUrl);
  } catch {
    throw new HTTPException(400, { message: "Enter a valid download URL." });
  }
  // The guarded fetch still allows plain http; an assistant's file may only
  // come over https.
  if (parsed.protocol !== "https:") {
    throw new HTTPException(400, {
      message: "The download URL must use https.",
    });
  }

  const controller = new AbortController();
  const guard = createGuardedFetch("File download", {
    cancelSignal: controller.signal,
    baseFetch: httpsOnlyFetch,
  });
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await guard.fetch(parsed.href, {
      signal: controller.signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new HTTPException(502, {
        message: `The download answered with status ${response.status}.`,
      });
    }
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_DOWNLOAD_BYTES) {
      void response.body?.cancel().catch(() => {});
      throw new HTTPException(413, {
        message: `A downloaded file can be at most ${MAX_DOWNLOAD_BYTES.toLocaleString("en-US")} bytes.`,
      });
    }
    const reader = response.body?.getReader();
    if (!reader) {
      throw new HTTPException(502, { message: "The download had no body." });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_DOWNLOAD_BYTES) {
        void reader.cancel().catch(() => {});
        throw new HTTPException(413, {
          message: `A downloaded file can be at most ${MAX_DOWNLOAD_BYTES.toLocaleString("en-US")} bytes.`,
        });
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    if (error instanceof PlainHttpError) {
      throw new HTTPException(400, {
        message: "The download URL must use https, also after a redirect.",
      });
    }
    if (guard.failure()?.kind === "destination") {
      throw new HTTPException(400, {
        message: "That download URL is not allowed.",
      });
    }
    if (controller.signal.aborted) {
      throw new HTTPException(504, { message: "The download took too long." });
    }
    throw new HTTPException(502, {
      message: "The file could not be downloaded.",
    });
  } finally {
    clearTimeout(timer);
  }
}
