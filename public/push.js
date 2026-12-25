const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function toBytes(base64url) {
  const text = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

export async function registerWorker() {
  if (supported) await navigator.serviceWorker.register('./sw.js');
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration();
  return registration ? registration.pushManager.getSubscription() : null;
}

// 'unsupported' | 'blocked' | 'off' | 'on'
export async function pushStatus(store) {
  if (!supported) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await currentSubscription();
  if (!sub || Notification.permission !== 'granted') return 'off';
  await store.saveSubscription(sub);
  return 'on';
}

export async function turnOn(store) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await store.reminders('public-key');
  const sub = await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: toBytes(publicKey),
  });
  await store.saveSubscription(sub);
  return 'on';
}

export async function turnOff(store) {
  if (!supported) return;
  const sub = await currentSubscription();
  if (!sub) return;
  await store.deleteSubscription(sub.endpoint);
  await sub.unsubscribe();
}
