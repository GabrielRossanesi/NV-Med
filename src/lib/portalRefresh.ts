// Only the active Portal view subscribes. A tab or month change disposes its request.
export function watchPortalUpdates(
  load: (signal: AbortSignal) => Promise<void>,
  page = document,
  browser = window,
) {
  const controller = new AbortController();
  let loading = false;
  async function refresh() {
    if (page.visibilityState !== 'visible' || loading || controller.signal.aborted) return;
    loading = true;
    try {
      await load(controller.signal);
    } finally {
      loading = false;
    }
  }

  void refresh();
  const timer = setInterval(refresh, 60_000);
  page.addEventListener('visibilitychange', refresh);
  browser.addEventListener('focus', refresh);
  browser.addEventListener('online', refresh);
  return () => {
    controller.abort();
    clearInterval(timer);
    page.removeEventListener('visibilitychange', refresh);
    browser.removeEventListener('focus', refresh);
    browser.removeEventListener('online', refresh);
  };
}
