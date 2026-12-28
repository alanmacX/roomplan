// Manual top-layer hint: works inside dialogs and clipped scroll containers.
export function glassHint(el: HTMLElement, getText: () => string) {
  let tip: HTMLElement | undefined;
  function hide() {
    if (!tip) return;
    tip.remove();
    tip = undefined;
    el.removeAttribute('aria-describedby');
    window.removeEventListener('resize', hide);
    document.removeEventListener('scroll', hide, true);
    document.removeEventListener('keydown', hide, true);
  }
  function show(e: Event) {
    if (e.type === 'focus' && !el.matches(':focus-visible')) return;
    const text = getText();
    if (!text || tip) return;
    tip = document.createElement('div');
    tip.id = 'hint-' + crypto.randomUUID();
    tip.className = 'glass-popover-menu glass-hint';
    tip.setAttribute('role', 'tooltip');
    tip.popover = 'manual';
    tip.textContent = text;
    document.body.append(tip);
    el.setAttribute('aria-describedby', tip.id);
    tip.showPopover();
    const r = el.getBoundingClientRect();
    const pad = 8;
    const x = Math.max(pad, Math.min(r.left, innerWidth - tip.offsetWidth - pad));
    const y =
      r.bottom + pad + tip.offsetHeight > innerHeight - pad ? r.top - pad - tip.offsetHeight : r.bottom + pad;
    tip.style.left = x + 'px';
    tip.style.top = Math.max(pad, y) + 'px';
    window.addEventListener('resize', hide);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', hide, true);
  }
  const controller = new AbortController();
  const opts = { signal: controller.signal };
  for (const event of ['mouseenter', 'focus']) el.addEventListener(event, show, opts);
  for (const event of ['mouseleave', 'blur', 'pointerdown', 'click']) el.addEventListener(event, hide, opts);
  return () => {
    hide();
    controller.abort();
  };
}
