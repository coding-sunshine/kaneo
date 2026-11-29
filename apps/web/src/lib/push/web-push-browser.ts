import type { WebPushSubscriptionJson } from "@/fetchers/push/register-web-push";

/** Whether this browser can take desktop pushes at all. */
export const webPushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/** This browser's push subscription, or null when it has none. */
export async function currentWebPushSubscription() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export const webPushJson = (subscription: PushSubscription) =>
  subscription.toJSON() as WebPushSubscriptionJson;
