export const TAB_ORDER = ['profile', 'radar', 'schedule', 'log'];
export const STAGGER_CAP = 8;

const ENTER_CLASSES = ['is-entering-forward', 'is-entering-back', 'is-entering-lift'];
const overlayState = new WeakMap();

export function getTabDirection(fromTab, toTab) {
  if (!fromTab || fromTab === toTab) return 'lift';
  const fromIdx = TAB_ORDER.indexOf(fromTab);
  const toIdx = TAB_ORDER.indexOf(toTab);
  if (fromIdx === -1 || toIdx === -1) return 'lift';
  return toIdx > fromIdx ? 'forward' : 'back';
}

export function getStaggerIndex(index, cap = STAGGER_CAP) {
  return Math.min(Math.max(0, Math.trunc(Number(index) || 0)), cap);
}

export function prefersReducedMotion() {
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

export function animateViewEnter(element, direction = 'lift') {
  if (!element || prefersReducedMotion()) return;
  element.classList.remove(...ENTER_CLASSES);
  void element.offsetWidth;
  element.classList.add(`is-entering-${direction}`);
  element.addEventListener('animationend', () => {
    element.classList.remove(...ENTER_CLASSES);
  }, { once: true });
}

function getOverlayEntry(element) {
  let entry = overlayState.get(element);
  if (!entry) {
    entry = { token: 0, timer: null, prevFocus: null };
    overlayState.set(element, entry);
  }
  return entry;
}

export function openOverlay(element, { focusPanel = false } = {}) {
  if (!element) return;
  const entry = getOverlayEntry(element);
  entry.token += 1;
  clearTimeout(entry.timer);
  entry.timer = null;

  const active = globalThis.document?.activeElement;
  if (active && typeof element.contains === 'function' && !element.contains(active)) {
    entry.prevFocus = active;
  }

  element.hidden = false;
  element.setAttribute('aria-hidden', 'false');
  void element.offsetWidth;
  element.classList.add('is-open');

  if (focusPanel && typeof element.querySelector === 'function') {
    const panel = element.querySelector('.sheet-panel');
    if (panel) {
      if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
      panel.focus?.({ preventScroll: true });
    }
  }
}

export function closeOverlay(element, { durationMs = 200 } = {}) {
  if (!element) return;
  const entry = getOverlayEntry(element);
  entry.token += 1;
  const localToken = entry.token;
  clearTimeout(entry.timer);
  entry.timer = null;

  element.classList.remove('is-open');
  element.setAttribute('aria-hidden', 'true');

  const active = globalThis.document?.activeElement;
  if (active && typeof element.contains === 'function' && element.contains(active)) {
    entry.prevFocus?.focus?.({ preventScroll: true });
  }

  if (element.hidden || prefersReducedMotion() || durationMs <= 0) {
    element.hidden = true;
    return;
  }

  const finalize = () => {
    if (entry.token !== localToken) return;
    element.removeEventListener?.('transitionend', onTransitionEnd);
    clearTimeout(entry.timer);
    entry.timer = null;
    element.hidden = true;
  };

  const onTransitionEnd = (e) => {
    if (e.target === element) finalize();
  };

  element.addEventListener?.('transitionend', onTransitionEnd);
  entry.timer = setTimeout(finalize, durationMs + 40);
}
