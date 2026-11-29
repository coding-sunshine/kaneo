/** True when a socket's workspace snapshot names exactly the loaded workspaces. */
export function matchesLoadedWorkspaces(
  snapshot: readonly string[],
  loaded: readonly { id: string }[] | null | undefined,
) {
  if (!loaded) return false;
  const ids = new Set(snapshot);
  return (
    ids.size === loaded.length &&
    loaded.every((workspace) => ids.has(workspace.id))
  );
}
