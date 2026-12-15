import { CallRoom } from "@/components/call/call-room";
import { CompletionCelebration } from "@/components/completion-celebration/completion-celebration";
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { needsTwoFactorSetup } from "@/components/auth/two-factor-state";
import { GlobalShortcuts } from "@/components/shortcuts/global-shortcuts";
import { useSaveBrowserTimeZone } from "@/hooks/use-save-browser-time-zone";
import { useTrackSignup } from "@/hooks/use-track-signup";
import { useUserWebSocket } from "@/hooks/use-user-websocket";
import { useWebPushRenewal } from "@/hooks/use-web-push-renewal";
import { authClient } from "@/lib/auth-client";
import { getCachedSession } from "@/lib/cached-session";

// protects all child routes, must be logged in
export const Route = createFileRoute("/_layout/_authenticated")({
  component: AuthenticatedLayout,
  beforeLoad: async ({ location }) => {
    const cached = getCachedSession();
    if (needsTwoFactorSetup(cached))
      throw redirect({ to: "/auth/two-factor-setup" });
    if (cached) return { session: cached, sessionError: false };

    let session = null;
    let sessionError = false;
    try {
      // better-auth reports failures (429, 5xx, network) in `error` rather
      // than throwing; a missing session is `data: null` with no error.
      const { data, error } = await authClient.getSession();
      session = data;
      if (error) {
        sessionError = true;
        if (import.meta.env.DEV) console.warn("getSession failed", error);
      }
    } catch (error) {
      sessionError = true;
      if (import.meta.env.DEV) console.warn("getSession failed", error);
      // getSession() rejected (e.g. network error) — session state is
      // unknown. Don't conflate with "no session" (unauthenticated): let
      // children decide whether to skip active-organization mutations.
    }
    if (!session && !sessionError) {
      throw redirect({
        to: "/auth/sign-in",
        search: {
          // location.href is pathname + search + hash without the origin.
          // location.search is a null-prototype parsed object, so string
          // concatenation on it throws "Cannot convert object to primitive value".
          redirect: location.href,
        },
      });
    }
    if (needsTwoFactorSetup(session)) {
      throw redirect({ to: "/auth/two-factor-setup" });
    }
    return { session, sessionError };
  },
});

function AuthenticatedLayout() {
  const { session } = Route.useRouteContext();
  useUserWebSocket();
  useWebPushRenewal();
  useSaveBrowserTimeZone();
  useTrackSignup(session?.user);
  return (
    <>
      <GlobalShortcuts />
      <Outlet />
      <CallRoom />
      <CompletionCelebration />
    </>
  );
}
