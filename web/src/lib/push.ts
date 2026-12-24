/**
 * Venturelyx :: web push subscribe/unsubscribe (Part 5 of the
 * 2026-12-24 brief). Pure browser-API glue — the actual opt-in state
 * lives server-side (routes/push.ts), this just does the one-time
 * dance the Push API requires to get a subscription object to send it.
 */
import { apiFetch, ApiError } from './api';

// PushManager.subscribe needs a Uint8Array, the VAPID public key from
// the server arrives base64url-encoded.
function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
}

export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new ApiError(400, 'Push notifications are not supported in this browser.', 'unsupported');

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new ApiError(400, 'Notifications were blocked — enable them in your browser/device settings to turn this on.', 'permission_denied');
  }

  const { publicKey } = await apiFetch<{ publicKey: string | null }>('/push/vapid-public-key');
  if (!publicKey) {
    throw new ApiError(400, 'Push notifications are not configured on this server yet.', 'not_configured');
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
  });
  const json = subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };

  await apiFetch('/push/subscribe', { method: 'POST', body: JSON.stringify(json) });
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await apiFetch('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }) });
  await subscription.unsubscribe();
}
