// No overlapping polls or stale responses after a command, plan or session switch.
export function observeHome({ api, current, paused, accept }) {
  let pending = false;
  const refresh = async () => {
    if (document.hidden || pending || paused()) return;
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
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', refresh);
        await api.reauthenticate();
        location.reload();
      } else console.warn(error);
    } finally {
      pending = false;
    }
  };
  const timer = setInterval(refresh, 2500);
  document.addEventListener('visibilitychange', refresh);
}
