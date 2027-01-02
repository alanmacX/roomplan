// No overlapping polls or stale responses after a command, plan or session switch.
export function observeHome({ api, current, paused, accept }) {
  let pending = false;
  let queued = false;
  const refresh = async () => {
    if (document.hidden || paused()) return;
    if (pending) {
      queued = true;
      return;
    }
    const base = current();
    if (!base) return;
    pending = true;
    try {
      const liveTimers = Object.keys(base.due || {}).length;
      const next = await api.get(base.plan.key, liveTimers ? null : base.version);
      if (next.unchanged || current() !== base || paused()) return;
      if (next.version === base.version && !liveTimers) return;
      const catalog = next.catalog_revision !== base.catalog_revision ? await api.types() : null;
      if (current() === base && !paused()) accept(next, catalog);
    } catch (error: any) {
      if (error.status === 401 || error.status === 403) {
        clearInterval(timer);
        unsubscribe?.();
        document.removeEventListener('visibilitychange', refresh);
        await api.reauthenticate(
          base?.role === 'guest'
            ? '当前访客通行证已结束，请重新选择身份'
            : '当前登录会话已失效，请重新选择身份',
        );
        location.reload();
      } else console.warn(error);
    } finally {
      pending = false;
      if (queued) {
        queued = false;
        refresh();
      }
    }
  };
  const unsubscribe = api.onSyncBroadcast?.(() => {
    refresh();
  });
  const timer = setInterval(refresh, 2500);
  document.addEventListener('visibilitychange', refresh);
}
