import { Link } from "@tanstack/react-router";
import {
  Clock,
  Files,
  FolderTree,
  Inbox,
  type LucideIcon,
  Paperclip,
  PenLine,
  ShieldAlert,
  Star,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DOCUMENT_TABS,
  type DocumentTabKey,
} from "@/components/documents/document-tab";
import { cn } from "@/lib/cn";

export const GROUPS: {
  key: "browse" | "triage" | "files" | "bin";
  views: DocumentTabKey[];
}[] = [
  { key: "browse", views: ["folders", "recent", "starred", "mine", "shared"] },
  { key: "triage", views: ["unfiled", "inbox", "needsReview"] },
  { key: "files", views: ["files", "issueFiles"] },
  { key: "bin", views: ["trash"] },
];

const ICONS: Record<DocumentTabKey, LucideIcon> = {
  folders: FolderTree,
  recent: Clock,
  mine: User,
  shared: Users,
  unfiled: PenLine,
  inbox: Inbox,
  needsReview: ShieldAlert,
  files: Files,
  issueFiles: Paperclip,
  starred: Star,
  trash: Trash2,
};

type LibraryRailProps = { workspaceId: string; value: DocumentTabKey };

/** The Library's views down the side of a wide screen. */
export function LibraryRail({ workspaceId, value }: LibraryRailProps) {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t("navigation:documents.library.views")}
      className="flex w-48 shrink-0 flex-col gap-4 overflow-y-auto border-border/50 border-e p-2"
    >
      {GROUPS.map((group) => (
        <div
          key={group.key}
          role="group"
          aria-label={t(`navigation:documents.library.groups.${group.key}`)}
          className="flex flex-col gap-px"
        >
          {group.views.length > 1 && (
            <p
              aria-hidden
              className="px-2 pb-1 font-medium text-[11px] text-muted-foreground uppercase tracking-wide"
            >
              {t(`navigation:documents.library.groups.${group.key}`)}
            </p>
          )}
          {group.views.map((view) => {
            const Icon = ICONS[view];
            const slug = DOCUMENT_TABS.find((tab) => tab.filter === view)?.slug;
            const className = cn(
              "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] outline-none transition-colors duration-150 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring",
              value === view
                ? "bg-accent font-medium text-foreground"
                : "text-foreground/75",
            );
            const label = (
              <>
                <Icon aria-hidden className="size-4 shrink-0 opacity-80" />
                <span className="truncate">
                  {t(`navigation:documents.tabs.${view}`)}
                </span>
              </>
            );
            const current = value === view ? "page" : undefined;
            return slug ? (
              <Link
                key={view}
                to="/dashboard/workspace/$workspaceId/documents/$tab"
                params={{ workspaceId, tab: slug }}
                aria-current={current}
                activeOptions={{ exact: true }}
                className={className}
              >
                {label}
              </Link>
            ) : (
              <Link
                key={view}
                to="/dashboard/workspace/$workspaceId/documents"
                params={{ workspaceId }}
                aria-current={current}
                activeOptions={{ exact: true }}
                className={className}
              >
                {label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
