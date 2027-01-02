/** Reusable top-layer floating popover & smart hover-intent controller.
 * Keeps toolbars slim without hiding everyday actions, prevents flicker on
 * stray cursor movement (150 ms intent), allows diagonal mouse reach (220 ms
 * grace), auto-pins when interacting with form controls, and preserves editor
 * or PDF text selections. */

const groupRegistry = new WeakMap();

function getGroupSet(root, group) {
  const scope = root || globalThis.document;
  if (!scope) return null;
  let groups = groupRegistry.get(scope);
  if (!groups) {
    groups = new Map();
    groupRegistry.set(scope, groups);
  }
  let set = groups.get(group);
  if (!set) {
    set = new Set();
    groups.set(group, set);
  }
  return set;
}

function supportsPopover(element) {
  return typeof element?.showPopover === 'function' && typeof element?.hidePopover === 'function';
}

function isPopoverShown(element) {
  if (!element) return false;
  if (supportsPopover(element)) {
    try {
      return element.matches(':popover-open');
    } catch {}
  }
  return !element.hidden && element.dataset.popoverOpen === 'true';
}

function showTopLayer(element) {
  if (!element) return;
  element.hidden = false;
  element.dataset.popoverOpen = 'true';
  if (supportsPopover(element)) {
    try {
      if (!element.matches(':popover-open')) element.showPopover();
    } catch {}
  }
}

function hideTopLayer(element) {
  if (!element) return;
  element.dataset.popoverOpen = 'false';
  if (supportsPopover(element)) {
    try {
      if (element.matches(':popover-open')) element.hidePopover();
    } catch {}
  }
  element.hidden = true;
}

function isFormInput(target) {
  return !!target?.closest?.('input,textarea,select,option,[contenteditable="true"]');
}

function hasTopLayerModal(doc, ignorePanel = null) {
  if (!doc?.querySelectorAll) return false;
  try {
    for (const dialog of doc.querySelectorAll('dialog[open]')) {
      if (!ignorePanel || !ignorePanel.contains?.(dialog)) return true;
    }
    for (const modal of doc.querySelectorAll('.modal-backdrop:not([hidden])')) {
      if (!ignorePanel || !ignorePanel.contains?.(modal)) return true;
    }
  } catch {}
  return false;
}

export function positionFloatingPanel(trigger, panel, {
  placement = 'bottom-start',
  gap = 5,
  margin = 8,
  minWidth = 0,
  maxWidth = 560,
} = {}) {
  const win = panel?.ownerDocument?.defaultView || globalThis.window;
  if (!trigger || !panel || !win || typeof trigger.getBoundingClientRect !== 'function') return;
  const vw = Math.max(200, win.innerWidth || 1024);
  const vh = Math.max(200, win.innerHeight || 720);
  const rect = trigger.getBoundingClientRect();

  panel.style.maxWidth = `${Math.min(maxWidth, vw - margin * 2)}px`;
  if (minWidth > 0) panel.style.minWidth = `${Math.min(minWidth, vw - margin * 2)}px`;
  panel.style.maxHeight = `${Math.max(140, vh - margin * 2)}px`;

  const panelRect = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : { width: 0, height: 0 };
  const measuredW = Math.max(panelRect.width || 0, minWidth || 0, 180);
  const measuredH = Math.max(panelRect.height || 0, 48);

  const alignEnd = placement.endsWith('-end');
  const preferTop = placement.startsWith('top');
  let left = alignEnd ? rect.right - measuredW : rect.left;
  left = Math.max(margin, Math.min(left, vw - measuredW - margin));

  const spaceBelow = vh - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  const placeTop = preferTop ? (spaceAbove >= Math.min(measuredH, 160) || spaceAbove >= spaceBelow) : (spaceBelow < Math.min(measuredH, 180) && spaceAbove > spaceBelow);

  let top;
  let availableH;
  if (placeTop) {
    availableH = Math.max(110, spaceAbove);
    const effectiveH = Math.min(measuredH, availableH);
    top = Math.max(margin, rect.top - gap - effectiveH);
    panel.dataset.placement = 'top';
  } else {
    availableH = Math.max(110, spaceBelow);
    top = Math.min(vh - margin - 40, Math.max(margin, rect.bottom + gap));
    panel.dataset.placement = 'bottom';
  }

  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.maxHeight = `${Math.round(availableH)}px`;
}

export function createToolbarPopover({
  trigger,
  panel,
  root,
  group = 'pane-header',
  signal,
  hover = false,
  hoverOpenMs = 150,
  hoverCloseMs = 220,
  preserveSelection = true,
  placement = 'bottom-start',
  minWidth = 0,
  maxWidth = 540,
  closeOnActionClick = false,
  onOpen,
  onClose,
} = {}) {
  if (!trigger || !panel) throw new TypeError('createToolbarPopover requires trigger and panel.');
  const doc = trigger.ownerDocument || globalThis.document;
  const win = doc?.defaultView || globalThis.window;
  const events = new AbortController();
  let destroyed = Boolean(signal?.aborted);
  if (destroyed) events.abort();
  const listen = (node, type, fn, opts = {}) => { if (typeof node?.addEventListener === 'function') node.addEventListener(type, fn, { ...opts, signal: events.signal }); };

  panel.classList.add('axiom-popover-card');
  if (supportsPopover(panel)) panel.setAttribute('popover', 'manual');
  panel.hidden = true;
  panel.dataset.popoverOpen = 'false';

  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');
  if (!panel.id) panel.id = `axiom-pop-${Math.random().toString(36).slice(2, 9)}`;
  trigger.setAttribute('aria-controls', panel.id);

  let state = 'closed'; // 'closed' | 'hover-open' | 'pinned'
  let openTimer = 0;
  let closeTimer = 0;

  const groupSet = getGroupSet(root || doc, group);

  const clearTimers = () => {
    if (openTimer) { clearTimeout(openTimer); openTimer = 0; }
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
  };

  function closeSiblings() {
    if (!groupSet) return;
    for (const sibling of groupSet) {
      if (sibling !== api && sibling.isOpen()) sibling.close({ restoreFocus: false });
    }
  }

  function hasHoverOpenSibling() {
    if (!groupSet) return false;
    for (const sibling of groupSet) {
      if (sibling !== api && sibling.getState?.() === 'hover-open') return true;
    }
    return false;
  }

  function hasPinnedSibling() {
    if (!groupSet) return false;
    for (const sibling of groupSet) {
      if (sibling !== api && sibling.getState?.() === 'pinned') return true;
    }
    return false;
  }

  function reposition() {
    if (state === 'closed') return;
    positionFloatingPanel(trigger, panel, { placement, minWidth, maxWidth });
  }

  function open({ pin = true } = {}) {
    clearTimers();
    if (destroyed || trigger.hidden || trigger.disabled) return false;
    closeSiblings();
    const wasClosed = state === 'closed';
    state = pin ? 'pinned' : 'hover-open';
    trigger.setAttribute('aria-expanded', 'true');
    trigger.dataset.popoverState = state;
    if (wasClosed) {
      onOpen?.({ pin, panel, trigger });
      showTopLayer(panel);
    } else if (!isPopoverShown(panel)) {
      showTopLayer(panel);
    }
    reposition();
    return true;
  }

  function close({ restoreFocus = false } = {}) {
    clearTimers();
    if (state === 'closed' && !isPopoverShown(panel)) return false;
    const focusInside = doc && panel.contains?.(doc.activeElement);
    state = 'closed';
    trigger.setAttribute('aria-expanded', 'false');
    delete trigger.dataset.popoverState;
    hideTopLayer(panel);
    onClose?.({ panel, trigger });
    if (restoreFocus && focusInside && !trigger.hidden && !trigger.disabled) {
      trigger.focus({ preventScroll: true });
    }
    return true;
  }

  function pin() {
    if (destroyed) return false;
    if (state === 'closed') return open({ pin: true });
    clearTimers();
    state = 'pinned';
    trigger.dataset.popoverState = 'pinned';
    return true;
  }

  function scheduleClose() {
    if (state !== 'hover-open') return;
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      closeTimer = 0;
      if (state === 'hover-open') close({ restoreFocus: false });
    }, hoverCloseMs);
  }

  if (preserveSelection) {
    listen(trigger, 'pointerdown', event => {
      if (event.button === 0) event.preventDefault();
    });
    listen(panel, 'pointerdown', event => {
      if (event.button === 0 && !isFormInput(event.target)) {
        event.preventDefault();
      }
    });
  }

  listen(trigger, 'click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (state === 'closed') open({ pin: true });
    else if (state === 'hover-open') pin();
    else close({ restoreFocus: false });
  });

  listen(trigger, 'keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      if (state === 'closed') {
        event.preventDefault();
        open({ pin: true });
      }
    } else if (event.key === 'Escape' && state !== 'closed') {
      event.preventDefault();
      event.stopPropagation();
      close({ restoreFocus: true });
    }
  });

  if (hover) {
    listen(trigger, 'pointerenter', event => {
      if (event.pointerType === 'touch') return;
      if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
      if (state !== 'closed' || hasPinnedSibling() || hasTopLayerModal(doc, panel)) return;
      const delay = hasHoverOpenSibling() ? 0 : hoverOpenMs;
      if (openTimer) clearTimeout(openTimer);
      if (delay <= 0) {
        open({ pin: false });
      } else {
        openTimer = setTimeout(() => {
          openTimer = 0;
          if (state === 'closed' && !hasPinnedSibling() && !hasTopLayerModal(doc, panel)) open({ pin: false });
        }, delay);
      }
    });
    listen(trigger, 'pointerleave', event => {
      if (event.pointerType === 'touch') return;
      if (openTimer) { clearTimeout(openTimer); openTimer = 0; }
      if (state === 'hover-open') scheduleClose();
    });
    listen(panel, 'pointerenter', event => {
      if (event.pointerType === 'touch') return;
      if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
    });
    listen(panel, 'pointerleave', event => {
      if (event.pointerType === 'touch') return;
      if (state === 'hover-open') scheduleClose();
    });
    listen(panel, 'focusin', event => {
      if (state === 'hover-open' && isFormInput(event.target)) pin();
    });
    listen(panel, 'click', event => {
      if (state === 'hover-open' && event.target?.closest?.('summary,input,textarea,select')) {
        pin();
      }
    }, { capture: true });
  }

  if (closeOnActionClick) {
    listen(panel, 'click', event => {
      const btn = event.target?.closest?.('button');
      if (!btn || btn.disabled || btn.dataset.keepPopoverOpen === 'true') return;
      if (btn.closest('details') && !btn.closest('.note-access,.render-source-tools')) return;
      queueMicrotask(() => close({ restoreFocus: false }));
    });
  }

  listen(doc, 'pointerdown', event => {
    if (state === 'closed') return;
    if (panel.contains?.(event.target) || trigger.contains?.(event.target)) return;
    close({ restoreFocus: false });
  }, { capture: true });

  listen(doc, 'keydown', event => {
    if (state === 'closed') return;
    if (event.key === 'Escape') {
      try {
        if (panel.querySelector?.('select:open')) return;
      } catch {}
      if (hasTopLayerModal(doc, panel)) return;
      event.preventDefault();
      event.stopPropagation();
      close({ restoreFocus: true });
    }
  }, { capture: true });

  listen(win, 'resize', () => {
    if (state !== 'closed') reposition();
  });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    signal?.removeEventListener?.('abort', onExternalAbort);
    try {
      close({ restoreFocus: false });
    } finally {
      clearTimers();
      groupSet?.delete(api);
      events.abort();
    }
  }

  function onExternalAbort() {
    destroy();
  }

  const api = {
    open,
    close,
    pin,
    reposition,
    isOpen: () => state !== 'closed',
    getState: () => state,
    destroy,
  };

  if (!destroyed) {
    groupSet?.add(api);
    signal?.addEventListener?.('abort', onExternalAbort, { once: true });
  }

  return api;
}

/** Adds smooth 150 ms hover-intent + 220 ms diagonal close grace to an existing
 * popover menu (such as shortcut-manager's More ▾ menu) without altering its
 * selection capture or click/keyboard semantics. */
export function wireHoverIntent({
  trigger,
  menu,
  root,
  group = 'pane-header',
  signal,
  hoverOpenMs = 150,
  hoverCloseMs = 220,
  isOpen,
  open,
  close,
} = {}) {
  if (!trigger || !menu || signal?.aborted) return { destroy() {} };
  const doc = trigger.ownerDocument || globalThis.document;
  const events = new AbortController();
  let destroyed = false;
  const listen = (node, type, fn, opts = {}) => { if (typeof node?.addEventListener === 'function') node.addEventListener(type, fn, { ...opts, signal: events.signal }); };
  const groupSet = getGroupSet(root || doc, group);

  let hoverOpened = false;
  let openTimer = 0;
  let closeTimer = 0;

  const clearTimers = () => {
    if (openTimer) { clearTimeout(openTimer); openTimer = 0; }
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
  };

  const handle = {
    isOpen: () => !!isOpen(),
    getState: () => (!isOpen() ? 'closed' : hoverOpened ? 'hover-open' : 'pinned'),
    close: () => {
      clearTimers();
      hoverOpened = false;
      close();
    },
  };
  groupSet?.add(handle);

  function closeSiblings() {
    if (!groupSet) return;
    for (const sibling of groupSet) {
      if (sibling !== handle && sibling.isOpen()) sibling.close({ restoreFocus: false });
    }
  }

  function hasHoverSibling() {
    if (!groupSet) return false;
    for (const sibling of groupSet) {
      if (sibling !== handle && sibling.getState?.() === 'hover-open') return true;
    }
    return false;
  }

  function hasPinnedSibling() {
    if (!groupSet) return false;
    for (const sibling of groupSet) {
      if (sibling !== handle && sibling.getState?.() === 'pinned') return true;
    }
    return false;
  }

  function scheduleClose() {
    if (!hoverOpened || !isOpen()) return;
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      closeTimer = 0;
      if (hoverOpened && isOpen()) {
        hoverOpened = false;
        close();
      }
    }, hoverCloseMs);
  }

  listen(trigger, 'pointerenter', event => {
    if (event.pointerType === 'touch') return;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
    if (isOpen() || hasPinnedSibling() || hasTopLayerModal(doc, menu)) return;
    const delay = hasHoverSibling() ? 0 : hoverOpenMs;
    if (openTimer) clearTimeout(openTimer);
    const run = () => {
      openTimer = 0;
      if (destroyed || isOpen() || trigger.hidden || trigger.disabled || hasPinnedSibling() || hasTopLayerModal(doc, menu)) return;
      closeSiblings();
      hoverOpened = true;
      open();
    };
    if (delay <= 0) run();
    else openTimer = setTimeout(run, delay);
  });

  listen(trigger, 'pointerleave', event => {
    if (event.pointerType === 'touch') return;
    if (openTimer) { clearTimeout(openTimer); openTimer = 0; }
    scheduleClose();
  });

  listen(menu, 'pointerenter', event => {
    if (event.pointerType === 'touch') return;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
  });

  listen(menu, 'pointerleave', event => {
    if (event.pointerType === 'touch') return;
    scheduleClose();
  });

  // Clicking a hover-opened trigger pins it open instead of closing immediately.
  listen(trigger, 'click', event => {
    if (hoverOpened && isOpen()) {
      hoverOpened = false;
      clearTimers();
      event.preventDefault();
      event.stopImmediatePropagation();
    } else {
      clearTimers();
      hoverOpened = false;
      closeSiblings();
    }
  }, { capture: true });

  listen(menu, 'toggle', () => {
    if (!isOpen()) {
      clearTimers();
      hoverOpened = false;
    }
  });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    signal?.removeEventListener?.('abort', onExternalAbort);
    try {
      clearTimers();
      hoverOpened = false;
      if (isOpen()) close();
    } finally {
      clearTimers();
      hoverOpened = false;
      groupSet?.delete(handle);
      events.abort();
    }
  }

  function onExternalAbort() {
    destroy();
  }

  signal?.addEventListener?.('abort', onExternalAbort, { once: true });

  return { destroy };
}
