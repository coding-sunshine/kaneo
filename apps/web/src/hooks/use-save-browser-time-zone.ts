import { useEffect } from "react";
import useUpdateOwnProfile from "@/hooks/mutations/user/use-update-own-profile";
import useOwnProfile from "@/hooks/queries/user/use-own-profile";

let attempted = false;

/** Lets a test start a new session. */
export function resetBrowserTimeZoneAttempt() {
  attempted = false;
}

/**
 * Saves the browser's time zone to the profile once, silently, when the
 * profile has none. An existing zone is never replaced, and a failed save is
 * not retried in the same session.
 */
export function useSaveBrowserTimeZone() {
  const { data: profile } = useOwnProfile();
  const { mutate } = useUpdateOwnProfile();

  useEffect(() => {
    if (attempted || !profile || profile.timeZone) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone) return;
    attempted = true;
    mutate({ timeZone: zone });
  }, [profile, mutate]);
}
