import type { SupabaseClient } from '@supabase/supabase-js';

export const staffAreas = ['schedule', 'queue', 'directory', 'documents', 'attendance'] as const;
type Area = typeof staffAreas[number];
export const initialStaffUpdates = { schedule: 0, queue: 0, directory: 0, documents: 0, attendance: 0 };
export type StaffUpdates = typeof initialStaffUpdates;

export function advanceStaffUpdates(previous: StaffUpdates, areas: readonly Area[]) {
  const next = { ...previous };
  for (const area of new Set(areas)) next[area]++;
  return next;
}

export function subscribeStaffChanges(
  client: SupabaseClient, org: string, notify: (areas: readonly Area[]) => void,
  page = document, browser = window,
) {
  let disposed = false;
  let connected = false;
  let channel: ReturnType<SupabaseClient['channel']> | undefined;
  const pending = new Set<Area>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function enqueue(areas: readonly Area[]) {
    if (disposed) return;
    for (const area of areas) pending.add(area);
    if (timer !== undefined || page.visibilityState !== 'visible') return;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || page.visibilityState !== 'visible') return;
      const batch = [...pending];
      pending.clear();
      notify(batch);
    }, 120);
  }
  function reconcile() {
    if (page.visibilityState === 'visible') enqueue(staffAreas);
  }
  async function connect() {
    await client.realtime.setAuth();
    if (disposed) return;
    channel = client.channel('nv-staff:' + org, { config: { private: true } });
    for (const area of staffAreas) channel.on('broadcast', { event: area }, () => enqueue([area]));
    channel.subscribe(status => {
      connected = status === 'SUBSCRIBED';
      // A write may have committed between the first read and the channel joining.
      if (connected) reconcile();
    });
  }
  void connect().catch(() => { connected = false; });
  const fallback = setInterval(() => { if (!connected) reconcile(); }, 60_000);
  page.addEventListener('visibilitychange', reconcile);
  browser.addEventListener('online', reconcile);
  return () => {
    disposed = true;
    clearTimeout(timer);
    clearInterval(fallback);
    page.removeEventListener('visibilitychange', reconcile);
    browser.removeEventListener('online', reconcile);
    if (channel) void client.removeChannel(channel);
  };
}
