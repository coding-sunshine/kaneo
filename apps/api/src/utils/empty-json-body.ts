import type { MiddlewareHandler } from "hono";

/**
 * A POST with a JSON content type and no body reads as `{}`, so a route that
 * gained optional body fields still accepts clients that send nothing.
 */
export const emptyJsonBodyAsObject: MiddlewareHandler = async (c, next) => {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("json") && !(await c.req.raw.clone().text()).trim()) {
    c.req.raw = new Request(c.req.raw, { body: "{}" });
  }
  await next();
};
