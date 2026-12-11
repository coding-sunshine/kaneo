// An assistant token the person limited to documents carries this value in
// `session.mcp_scope`. Such a session reads what its person can read, on the
// routers listed below, and changes only documents and topics.
export const DOCUMENTS_SCOPE = "docs:write";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const WRITE_PREFIXES = ["/api/document", "/api/topic"];
// The routers the assistant tools read. A read anywhere else is refused,
// because some GET handlers write (cycles, billing, a GitHub connection) or
// return a credential. A new read tool on another router needs its prefix here.
const READ_PREFIXES = [
  ...WRITE_PREFIXES,
  "/api/activity",
  "/api/column",
  "/api/comment",
  "/api/custom-field",
  "/api/daily-brief",
  "/api/document-template",
  "/api/duplicate-suggestion",
  "/api/external-link",
  "/api/favorite",
  "/api/file-library",
  "/api/initiative",
  "/api/issue-template",
  "/api/label",
  "/api/library",
  "/api/notification",
  "/api/analytics",
  "/api/project",
  "/api/reference",
  "/api/search",
  "/api/standup",
  "/api/task",
  "/api/task-relation",
  "/api/time-entry",
  "/api/user/me",
  "/api/view",
  "/api/workspace",
];
// Everything else under /api/auth can mint or reveal a full session: a new
// API key, a device approval, the list of the person's other session tokens.
const AUTH_ALLOWED = new Set([
  "GET /api/auth/get-session",
  "GET /api/auth/organization/list",
  "POST /api/auth/sign-out",
]);

// Writes under those routers that change something else: accepting a
// receipt's suggested ticket makes a ticket.
const MAKES_TICKET =
  /^\/api\/document\/workspace\/[^/]+\/[^/]+\/receipt\/tickets\//;

// Asking a question over search is a POST that only reads.
const READ_POSTS = new Set(["/api/search/ask"]);

function isUnder(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Whether a session limited to documents may send this request. */
export function scopedSessionAllows(method: string, path: string): boolean {
  const verb = method.toUpperCase();
  if (isUnder(path, "/api/auth")) return AUTH_ALLOWED.has(`${verb} ${path}`);
  if (verb === "POST" && READ_POSTS.has(path)) return true;
  if (!READ_METHODS.has(verb) && MAKES_TICKET.test(path)) return false;
  const prefixes = READ_METHODS.has(verb) ? READ_PREFIXES : WRITE_PREFIXES;
  return prefixes.some((prefix) => isUnder(path, prefix));
}
