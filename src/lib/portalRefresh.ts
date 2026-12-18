import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

// A broadcast is only a hint. Never render channel payloads or publish patient data.
export function subscribePortalChanges(
  client: SupabaseClient,
  enrollments: readonly { organization_id: string; status: string }[],
  updates: EventTarget,
) {
  const organizations = new Set(enrollments.filter(e => e.status === 'approved').map(e => e.organization_id));
  const channels: RealtimeChannel[] = [];
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function invalidate() {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      updates.dispatchEvent(new Event('change'));
    }, 120);
  }

  async function connect() {
    await client.realtime.setAuth();
    if (disposed) return;
    for (const org of organizations) {
      const channel = client.channel('nv-portal:' + org, { config: { private: true } });
      channels.push(channel);
      channel.on('broadcast', { event: 'changed' }, invalidate).subscribe(status => {
        // Cover the gap between the initial request and joining, including reconnects.
        if (status === 'SUBSCRIBED') invalidate();
      });
    }
  }
  // Focus, network recovery and periodic reconciliation remain available without Realtime.
  void connect().catch(() => {});
  return () => {
    disposed = true;
    clearTimeout(timer);
    for (const channel of channels) void client.removeChannel(channel);
  };
}

// Only the active Portal view subscribes. A tab or month change disposes its request.
export function watchPortalUpdates(
  load: (signal: AbortSignal) => Promise<void>,
  updates: EventTarget,
  page = document,
  browser = window,
) {
  const controller = new AbortController();
  let loading = false;
  let pending = false;
  function invalidate() {
    if (loading) pending = true;
    else void refresh();
  }
  async function refresh() {
    if (page.visibilityState !== 'visible' || loading || controller.signal.aborted) return;
    loading = true;
    try {
      await load(controller.signal);
    } finally {
      loading = false;
      if (pending) {
        pending = false;
        void refresh();
      }
    }
  }

  void refresh();
  const timer = setInterval(refresh, 60_000);
  updates.addEventListener('change', invalidate);
  page.addEventListener('visibilitychange', refresh);
  browser.addEventListener('focus', refresh);
  browser.addEventListener('online', refresh);
  return () => {
    controller.abort();
    clearInterval(timer);
    updates.removeEventListener('change', invalidate);
    page.removeEventListener('visibilitychange', refresh);
    browser.removeEventListener('focus', refresh);
    browser.removeEventListener('online', refresh);
  };
}
