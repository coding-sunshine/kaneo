import { workspaceStatusQueryKey } from "@/hooks/queries/workspace/use-workspace-archived";
import { documentKey } from "@/hooks/queries/document/document-keys";
import { topicsKey } from "@/hooks/queries/topic/topic-keys";
import { windowId } from "@kaneo/libs";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { getApiUrl } from "@/fetchers/get-api-url";
import { answerCall } from "@/lib/answer-call";
import {
  evictInaccessibleWorkspaceCache,
  evictWorkspaceCache,
} from "@/lib/evict-workspace-cache";
import { authClient } from "@/lib/auth-client";
import { collabRegistry } from "@/lib/document-collab/collab-registry";
import { documentEditors } from "@/lib/document-editors";
import { reconcileProjectAccess } from "@/lib/reconcile-project-access";
import { matchesLoadedWorkspaces } from "@/lib/matches-loaded-workspaces";
import { ringIncomingCall } from "@/lib/ring-incoming-call";

export function getUserWsUrl() {
  const base = getApiUrl("ws");
  const wsBase = base.replace(/^http/, "ws");
  return `${wsBase}/user?windowId=${encodeURIComponent(windowId)}`;
}

const MAX_RETRY_DELAY = 30_000;
const BASE_DELAY = 1000;
const WS_PING_INTERVAL_MS = 30_000;

// The server opens every socket with a workspace snapshot so a client catches
// up on access changes it missed while offline. The page's first snapshot
// arrives just after the page loaded the same state, so when it names the
// workspaces already loaded it needs no refetch. Any later snapshot does.
let firstSnapshotPending = true;

function whenWorkspacesLoaded(
  then: (loaded: { id: string }[] | null | undefined) => void,
) {
  const list = authClient.$store.atoms?.listOrganizations;
  const current = list?.get();
  if (!list || !current?.isPending) return then(current?.data);
  const stop = list.listen((next) => {
    if (next.isPending) return;
    stop();
    then(next.data);
  });
}

/**
 * Maintains a user-scoped WebSocket connection for receiving user-targeted
 * real-time events (e.g. NOTIFICATION_CREATED). Invalidates TanStack Query
 * caches as needed, so no polling is required.
 */
export function useUserWebSocket() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const { data: session } = authClient.useSession();
  const activeWorkspaceRef = useRef(session?.session?.activeOrganizationId);
  activeWorkspaceRef.current = session?.session?.activeOrganizationId;
  useEffect(() => {
    if (!session?.user?.id) return;
    const userId = session.user.id;

    // A previous session's delayed socket events must not control this session.
    let disposed = false;
    let userRevoked = false;
    let activeSocket: WebSocket | null = null;
    let retryDelay = BASE_DELAY;
    let wasDown = false;
    let droppedBeforeSnapshot = false;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;

    function clearPing() {
      if (pingInterval !== null) {
        clearInterval(pingInterval);
        pingInterval = null;
      }
    }

    function refreshOrganizationState() {
      for (const signal of [
        "$listOrg",
        "$activeOrgSignal",
        "$activeMemberRoleSignal",
        "$sessionSignal",
      ])
        authClient.$store.notify(signal);
    }

    // The cookie may hold another tab's newer session, so never sign it out.
    function leaveSession() {
      if (userRevoked) return;
      userRevoked = true;
      clearPing();
      queryClient.clear();
      refreshOrganizationState();
      void navigate({ to: "/auth/sign-in" });
    }

    function checkEndedSession() {
      void authClient
        .getSession()
        .then(({ data, error }) => {
          if (disposed) return;
          if (error && error.status !== 401) throw error;
          if (data?.user.id === userId) connect();
          else leaveSession();
        })
        .catch(() => {
          if (disposed) return;
          const delay = retryDelay;
          retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY);
          retryTimeout = setTimeout(checkEndedSession, delay);
        });
    }

    function connect() {
      if (disposed) return;
      retryTimeout = null;
      const url = getUserWsUrl();
      const ws = new WebSocket(url);
      activeSocket = ws;

      ws.onopen = () => {
        if (disposed || activeSocket !== ws) return;
        // Live document changes sent while it was down never arrived.
        if (wasDown) void collabRegistry.resync();
        wasDown = false;
        retryDelay = BASE_DELAY;
        clearPing();
        pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, WS_PING_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (disposed || activeSocket !== ws) return;
        try {
          const message = JSON.parse(event.data as string) as {
            type?: string;
            workspaceId?: string;
            workspaceIds?: string[] | null;
            reason?: string;
            documentId?: string;
            topicId?: string;
            userId?: unknown;
            name?: unknown;
            update?: unknown;
          };
          if (message.type === "USER_ACCESS_REVOKED") {
            leaveSession();
            return;
          }
          if (
            message.type === "WORKSPACE_ACCESS_SYNC" &&
            Array.isArray(message.workspaceIds) &&
            message.workspaceIds.every((id) => typeof id === "string")
          ) {
            const workspaceIds = message.workspaceIds;
            const mayMatchPageLoad =
              firstSnapshotPending && !droppedBeforeSnapshot;
            firstSnapshotPending = false;
            // A snapshot naming the workspaces the page just loaded has
            // nothing to evict, and evicting would refetch notifications.
            const refresh = () => {
              evictInaccessibleWorkspaceCache(queryClient, workspaceIds);
              void queryClient.invalidateQueries({
                queryKey: ["workspace-status"],
              });
              for (const workspaceId of workspaceIds)
                reconcileProjectAccess(
                  queryClient,
                  workspaceId,
                  () => !disposed,
                );
              refreshOrganizationState();
            };
            if (!mayMatchPageLoad) refresh();
            else
              whenWorkspacesLoaded((loaded) => {
                if (!disposed && !matchesLoadedWorkspaces(workspaceIds, loaded))
                  refresh();
              });
            const path = pathnameRef.current;
            const current =
              /^\/dashboard\/settings\/(workspace|projects)(\/|$)/.test(path)
                ? activeWorkspaceRef.current
                : path.match(/^\/dashboard\/workspace\/([^/]+)/)?.[1];
            if (current && !message.workspaceIds.includes(current))
              void navigate({ to: "/dashboard" });
          }
          if (
            message.type === "WORKSPACE_ACCESS_REVOKED" &&
            message.workspaceId
          ) {
            evictWorkspaceCache(queryClient, message.workspaceId);
            refreshOrganizationState();
            const path = pathnameRef.current;
            const current =
              /^\/dashboard\/settings\/(workspace|projects)(\/|$)/.test(path)
                ? activeWorkspaceRef.current
                : path.match(/^\/dashboard\/workspace\/([^/]+)/)?.[1];
            void queryClient.invalidateQueries({
              queryKey: workspaceStatusQueryKey(message.workspaceId),
            });
            if (
              current === message.workspaceId &&
              (message.reason !== "archived" ||
                !path.startsWith("/dashboard/workspace/"))
            )
              void navigate({ to: "/dashboard" });
          }
          if (message.type === "WORKSPACE_RESTORED" && message.workspaceId) {
            void queryClient.invalidateQueries({
              queryKey: ["admin", "workspaces"],
            });
            void queryClient.invalidateQueries({
              queryKey: workspaceStatusQueryKey(message.workspaceId),
            });
            void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
            refreshOrganizationState();
          }
          if (
            message.type === "PROJECT_ACCESS_CHANGED" &&
            message.workspaceId
          ) {
            const { workspaceId } = message;
            for (const queryKey of [
              ["projects", workspaceId],
              ["assigned-tasks", workspaceId],
              ["done-tasks", workspaceId],
              ["triage-counts", workspaceId],
              ["search", { workspaceId }],
              ["workspace-activity", workspaceId],
              ["labels", workspaceId],
              ["workspace-users", workspaceId, "project-access"],
              ["private-team-members", workspaceId],
              ["notifications"],
            ])
              void queryClient.invalidateQueries({ queryKey });
            reconcileProjectAccess(queryClient, workspaceId, () => !disposed);
          }
          // An issue's text gained or dropped a link: Cited by is stale.
          if (
            message.type === "DOCUMENT_LINKS_CHANGED" &&
            message.workspaceId &&
            message.documentId
          )
            void queryClient.invalidateQueries({
              queryKey: documentKey(message.workspaceId, message.documentId),
              exact: true,
            });
          // Issues went on a topic or came off it: the open topic page and
          // any issue's list of topics are stale, the other topics are not.
          if (
            message.type === "TOPIC_TASKS_CHANGED" &&
            message.workspaceId &&
            message.topicId
          ) {
            const topics = topicsKey(message.workspaceId);
            void queryClient.invalidateQueries({
              queryKey: [...topics, message.topicId],
            });
            void queryClient.invalidateQueries({
              queryKey: [...topics, "task"],
            });
          }
          if (
            message.type === "DOCUMENT_EDITING" &&
            typeof message.documentId === "string" &&
            typeof message.userId === "string" &&
            typeof message.name === "string"
          )
            documentEditors.note(
              message.documentId,
              message.userId,
              message.name,
            );
          if (message.type?.startsWith("DOCUMENT_COLLAB_"))
            collabRegistry.deliver(message);
          if (message.type === "CHAT_UNREAD_CHANGED" && message.workspaceId) {
            void queryClient.invalidateQueries({
              queryKey: ["chat-channels", message.workspaceId],
            });
            void queryClient.invalidateQueries({
              queryKey: ["chat-direct-messages", message.workspaceId],
            });
          }
          if (message.type === "NOTIFICATION_CREATED") {
            queryClient.invalidateQueries({ queryKey: ["notifications"] });
          }
          if (message.type === "CALL_RINGING") {
            const ring = message as Record<string, unknown>;
            if (
              typeof ring.workspaceId === "string" &&
              typeof ring.channelId === "string" &&
              typeof ring.channelName === "string" &&
              typeof ring.callerName === "string"
            )
              ringIncomingCall(
                {
                  workspaceId: ring.workspaceId,
                  channelId: ring.channelId,
                  channelName: ring.channelName,
                  isDirect: ring.isDirect === true,
                  callerName: ring.callerName,
                },
                answerCall,
              );
          }
        } catch {
          // Ignore malformed messages
        }
      };

      ws.onclose = (event) => {
        if (disposed || activeSocket !== ws) return;
        wasDown = true;
        droppedBeforeSnapshot = true;
        clearPing();
        activeSocket = null;
        // 4001 reaches only the sockets of a session the provider ended.
        if (event?.code === 4001) {
          checkEndedSession();
          return;
        }
        if (event?.code === 1008) leaveSession();
        if (userRevoked) return;

        const delay = retryDelay;
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY);
        retryTimeout = setTimeout(connect, delay);
      };
    }

    connect();

    return () => {
      disposed = true;
      clearPing();
      if (retryTimeout !== null) {
        clearTimeout(retryTimeout);
      }
      activeSocket?.close();
    };
  }, [session?.user?.id, session?.session?.id, queryClient, navigate]);
}
