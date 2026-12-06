import type { AuthService } from "../auth/auth-service.js";

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

export type RequestOptions = RequestInit & {
  /** How long the request may run. Default 10 s. */
  timeoutMs?: number;
};

export const DEFAULT_TIMEOUT_MS = 10_000;

/** A failed API call. The message is `<path>: <detail> (<code>)`. */
export class KaneoHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "KaneoHttpError";
  }
}

export class KaneoClient {
  readonly baseUrl: string;
  private readonly auth: AuthService;

  constructor(options: { baseUrl: string; auth: AuthService }) {
    this.baseUrl = options.baseUrl;
    this.auth = options.auth;
  }

  get usingApiKey() {
    return this.auth.usingApiKey;
  }

  private async authorizedFetch(
    path: string,
    options?: RequestOptions,
    didRetry = false,
  ): Promise<Response> {
    const { timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = options ?? {};
    const token = await this.auth.getAccessToken();
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init?.body != null && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;
    const res = await fetch(url, { ...init, headers, signal });

    // With a static API key there is nothing to refresh, so surface the 401
    // instead of looping back into the interactive device flow.
    if (res.status === 401 && !didRetry && !this.auth.usingApiKey) {
      await this.auth.clearToken();
      return this.authorizedFetch(path, options, true);
    }

    return res;
  }

  async json<T = Json>(path: string, init?: RequestOptions): Promise<T> {
    return (await this.jsonWithHeaders<T>(path, init)).data;
  }

  /** Like `json`, with the response headers, such as `X-Next-Cursor`. */
  async jsonWithHeaders<T = Json>(
    path: string,
    init?: RequestOptions,
  ): Promise<{ data: T; headers: Headers }> {
    const res = await this.authorizedFetch(path, init);
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = text;
      }
    }
    if (!res.ok) {
      let detail: string;
      if (
        typeof body === "object" &&
        body !== null &&
        "message" in body &&
        typeof (body as { message: unknown }).message === "string"
      ) {
        detail = (body as { message: string }).message;
      } else if (typeof body === "string" && body.length > 0) {
        detail = body.length > 500 ? `${body.slice(0, 500)}…` : body;
      } else {
        detail = `HTTP ${res.status}`;
      }
      const code =
        typeof body === "object" &&
        body !== null &&
        "code" in body &&
        typeof (body as { code: unknown }).code === "string"
          ? (body as { code: string }).code
          : undefined;
      throw new KaneoHttpError(
        `${path}: ${detail}${code ? ` (${code})` : ""}`,
        res.status,
        code,
      );
    }
    return { data: body as T, headers: res.headers };
  }
}
