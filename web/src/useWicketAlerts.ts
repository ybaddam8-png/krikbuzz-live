import { useEffect, useState } from 'react';
import { api } from './api.js';

const canPush = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Turns wicket notifications on and off for this browser. Null where the browser cannot do them. */
export function useWicketAlerts() {
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (!canPush) return;
    void navigator.serviceWorker.ready
      .then((worker) => worker.pushManager.getSubscription())
      // Firefox refuses here when push is turned off. The button then stays off, and says why when it is tapped.
      .then((subscription) => setOn(subscription !== null), () => {});
  }, []);

  async function toggle() {
    setProblem('');
    try {
      await navigator.serviceWorker.getRegistration(); // throws where all site data is blocked, while `ready` would wait for ever
      const worker = await navigator.serviceWorker.ready;
      const current = await worker.pushManager.getSubscription();
      if (current) {
        await fetch('/api/push/subscribe', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: current.endpoint }) });
        await current.unsubscribe();
        return setOn(false);
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        return setProblem('Notifications are blocked. Allow them in your browser settings to get wicket alerts.');
      }
      const { publicKey } = await api<{ publicKey: string }>('/push/key');
      const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      await api('/push/subscribe', { body: subscription.toJSON() });
      setOn(true);
    } catch (err) {
      console.error('wicket alerts:', err);
      setProblem("Wicket alerts couldn't be turned on in this browser.");
    }
  }

  return canPush ? { on, problem, toggle } : null;
}
