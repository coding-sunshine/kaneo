import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";

type FolderLinkProps = Omit<
  ComponentProps<typeof Link>,
  "to" | "params" | "search"
> & { workspaceId: string; folderId?: string };

/** Opens a folder in the Library; without one, the top. */
export function FolderLink({
  workspaceId,
  folderId,
  ...props
}: FolderLinkProps) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/documents/$tab"
      params={{ workspaceId, tab: "folders" }}
      search={folderId ? { folder: folderId } : {}}
      {...props}
    />
  );
}
