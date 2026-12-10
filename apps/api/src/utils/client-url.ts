/** The web app's address from `KANEO_CLIENT_URL`, without a trailing slash. */
export function getClientUrl() {
  return (process.env.KANEO_CLIENT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}
