import { useEffect } from "react";
import registerWebPush from "@/fetchers/push/register-web-push";
import { authClient } from "@/lib/auth-client";
import {
  currentWebPushSubscription,
  webPushJson,
  webPushSupported,
} from "@/lib/push/web-push-browser";

// The sign-in this browser's subscription was last registered for. Kept per
// page, not per mount, so a remount does not register again.
let renewedFor: string | null = null;

/**
 * The server keeps a browser's subscription only as long as the sign-in that
 * registered it, while the browser keeps it across sign-ins. Each new sign-in
 * registers it again, so desktop pushes keep arriving. Asks for nothing: no
 * permission prompt, no new subscription.
 */
export function useWebPushRenewal() {
  const sessionId = authClient.useSession().data?.session.id;
  useEffect(() => {
    if (!sessionId || sessionId === renewedFor) return;
    if (!webPushSupported() || Notification.permission !== "granted") return;
    renewedFor = sessionId;
    void currentWebPushSubscription()
      .then(
        (subscription) =>
          subscription && registerWebPush(webPushJson(subscription)),
      )
      .catch(() => {
        // Settings shows whether pushes are on; the next mount tries again.
        if (renewedFor === sessionId) renewedFor = null;
      });
  }, [sessionId]);
}
