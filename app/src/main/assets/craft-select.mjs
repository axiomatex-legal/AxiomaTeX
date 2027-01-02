/** Reusable, theme-native, WAI-ARIA combobox & virtualized dropdown popover.
 * Replaces native OS/Chromium <select> popups with concentric, 2-layer-elevated
 * menus derived strictly from AxiomaTeX theme tokens, while supporting O(1) DOM
 * virtualization and instant multi-token search for arbitrarily large vaults. */

import {positionFloatingPanel} from './toolbar-hover-menus.mjs';

const SVG_CHEVRON = '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" focusable="false"><path d="M3 4.5L6 7.5L9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_CHECK = '<svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true" focusable="false"><path d="M2.8 7.4L5.6 10.2L11.3 4.1" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_SEARCH = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L13.8 13.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

const MAX_SPACER_PX = 8000000;
const OVERSCAN = 4;
const DEBOUNCE_THRESHOLD = 2500;
const openInstances = new Set();
let instanceCounter = 0;

function supportsPopover(el) {
  return typeof el?.showPopover === 'function' && typeof el?.hidePopover === 'function';
}

function showPopoverLayer(el) {
  if (!el) return;
  el.hidden = false;
  el.dataset.open = 'true';
  if (supportsPopover(el)) {
    try {
      if (!el.matches(':popover-open')) el.showPopover();
    } catch {}
  }
}

function hidePopoverLayer(el) {
  if (!el) return;
  el.dataset.open = 'false';
  if (supportsPopover(el)) {
    try {
      if (el.matches(':popover-open')) el.hidePopover();
    } catch {}
  }
  el.hidden = true;
}

/** O(N) 4-bucket multi-token filter & ranker preserving vault order within ties. */
export function filterAndRankItems(items, rawQuery) {
  const query = String(rawQuery || '').trim().toLocaleLowerCase();
  if (!query) return {items, tokens: []};
  const tokens = query.split(/\s+/).filter(Boolean);
  if (!tokens.length) return {items, tokens: []};

  const exact = [];
  const prefix = [];
  const word = [];
  const sub = [];
  const firstToken = tokens[0];
  const single = tokens.length === 1;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const key = item.searchKey !== undefined ? item.searchKey : String(item.label || '').toLocaleLowerCase();
    if (single) {
      const idx = key.indexOf(firstToken);
      if (idx < 0) continue;
      if (key === firstToken) exact.push(item);
      else if (idx === 0) prefix.push(item);
      else if (/[\s\-_./([{\u2013\u2014]/.test(key[idx - 1])) word.push(item);
      else sub.push(item);
    } else {
      let ok = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!key.includes(tokens[t])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (key === query) exact.push(item);
      else if (key.startsWith(query) || key.startsWith(firstToken)) prefix.push(item);
      else {
        const idx = key.indexOf(firstToken);
        if (idx > 0 && /[\s\-_./([{\u2013\u2014]/.test(key[idx - 1])) word.push(item);
        else sub.push(item);
      }
    }
  }
  return {items: exact.concat(prefix, word, sub), tokens};
}

/** Compute fixed-height virtual window slice safely for arbitrary N (10..1,000,000+). */
export function computeVirtualWindow({count, rowHeight, viewportHeight, scrollTop, overscan = OVERSCAN}) {
  const safeRow = Math.max(16, Number(rowHeight) || 32);
  const safeCount = Math.max(0, Number(count) || 0);
  if (!safeCount) {
    return {start: 0, end: 0, spacerHeight: 0, scale: 1, firstIndex: 0, rowTop: () => 0};
  }
  const rawTotal = safeCount * safeRow;
  const scale = rawTotal > MAX_SPACER_PX ? MAX_SPACER_PX / rawTotal : 1;
  const spacerHeight = Math.max(safeRow, Math.round(rawTotal * scale));
  const safeVp = Math.max(safeRow, Number(viewportHeight) || safeRow * 8);
  const visibleCount = Math.ceil(safeVp / safeRow);
  const clampedScroll = Math.max(0, Math.min(Math.max(0, spacerHeight - safeVp), Number(scrollTop) || 0));

  let firstIndex;
  if (scale === 1) {
    firstIndex = Math.floor(clampedScroll / safeRow);
  } else {
    const maxScroll = Math.max(1, spacerHeight - safeVp);
    const maxIdx = Math.max(0, safeCount - visibleCount);
    firstIndex = Math.round((clampedScroll / maxScroll) * maxIdx);
  }

  const start = Math.max(0, firstIndex - overscan);
  const end = Math.min(safeCount, firstIndex + visibleCount + overscan);
  const rowTop = index => (scale === 1 ? index * safeRow : Math.round(clampedScroll + (index - firstIndex) * safeRow));
  return {start, end, spacerHeight, scale, firstIndex, rowTop};
}

function appendHighlightedLabel(container, label, tokens, doc) {
  const text = String(label || '');
  if (!tokens || !tokens.length) {
    container.textContent = text;
    return;
  }
  const lower = text.toLocaleLowerCase();
  const ranges = [];
  for (const tok of tokens) {
    if (!tok) continue;
    let pos = 0;
    while (pos < lower.length) {
      const at = lower.indexOf(tok, pos);
      if (at < 0) break;
      ranges.push([at, at + tok.length]);
      pos = at + tok.length;
    }
  }
  if (!ranges.length) {
    container.textContent = text;
    return;
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    if (ranges[i][0] <= prev[1]) prev[1] = Math.max(prev[1], ranges[i][1]);
    else merged.push(ranges[i]);
  }
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) container.append(doc.createTextNode(text.slice(cursor, s)));
    const mark = doc.createElement('mark');
    mark.className = 'cs-match';
    mark.textContent = text.slice(s, e);
    container.append(mark);
    cursor = e;
  }
  if (cursor < text.length) container.append(doc.createTextNode(text.slice(cursor)));
}

export function createCraftSelect({
  doc = globalThis.document,
  className = '',
  ariaLabel = '',
  searchable = false,
  searchPlaceholder = 'Filter…',
  emptyText = 'No matches found.',
  emptyListText = '',
  itemNoun = 'item',
  itemNounPlural = 'items',
  minWidth = 176,
  maxWidth = 420,
  maxListHeight = 320,
  options = [],
  getItems = null,
  pinnedTopItem = null,
  footerAction = null,
  onOpen = null,
  onChange = null,
} = {}) {
  const uid = ++instanceCounter;
  const listboxId = `cs-listbox-${uid}`;
  const events = new AbortController();
  const signal = events.signal;

  // Trigger button wearing caller's exact className (e.g. .pane-type-select / .pane-note-select)
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = className ? `cs-trigger ${className}` : 'cs-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', listboxId);
  if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);

  const labelEl = doc.createElement('span');
  labelEl.className = 'cs-trigger-label';
  const chevronEl = doc.createElement('span');
  chevronEl.className = 'cs-trigger-chevron';
  chevronEl.setAttribute('aria-hidden', 'true');
  chevronEl.innerHTML = SVG_CHEVRON;
  trigger.append(labelEl, chevronEl);

  // Top-layer floating popover mounted on document.body (never clipped by overflow:hidden panes)
  const popover = doc.createElement('div');
  popover.className = searchable ? 'cs-popover cs-popover-searchable' : 'cs-popover';
  popover.hidden = true;
  popover.dataset.open = 'false';
  if (supportsPopover(popover)) popover.setAttribute('popover', 'manual');

  let searchInput = null;
  let searchClear = null;
  let searchCount = null;
  if (searchable) {
    const searchWrap = doc.createElement('div');
    searchWrap.className = 'cs-search-wrap';
    const searchIcon = doc.createElement('span');
    searchIcon.className = 'cs-search-icon';
    searchIcon.setAttribute('aria-hidden', 'true');
    searchIcon.innerHTML = SVG_SEARCH;
    searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'cs-search-input';
    searchInput.placeholder = searchPlaceholder;
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.setAttribute('aria-label', searchPlaceholder);
    searchInput.setAttribute('aria-controls', listboxId);
    searchCount = doc.createElement('span');
    searchCount.className = 'cs-search-count';
    searchClear = doc.createElement('button');
    searchClear.type = 'button';
    searchClear.className = 'cs-search-clear';
    searchClear.setAttribute('aria-label', 'Clear filter');
    searchClear.textContent = '×';
    searchClear.hidden = true;
    searchWrap.append(searchIcon, searchInput, searchClear, searchCount);
    popover.append(searchWrap);
  }

  let pinnedRow = null;
  if (pinnedTopItem) {
    const pinnedWrap = doc.createElement('div');
    pinnedWrap.className = 'cs-pinned-wrap';
    pinnedRow = doc.createElement('button');
    pinnedRow.type = 'button';
    pinnedRow.id = `${listboxId}-pinned`;
    pinnedRow.className = 'cs-option cs-pinned-option';
    pinnedRow.setAttribute('role', 'option');
    pinnedRow.dataset.value = pinnedTopItem.value;
    const textSpan = doc.createElement('span');
    textSpan.className = 'cs-option-label';
    textSpan.textContent = pinnedTopItem.label;
    const checkSpan = doc.createElement('span');
    checkSpan.className = 'cs-option-check';
    checkSpan.setAttribute('aria-hidden', 'true');
    checkSpan.innerHTML = SVG_CHECK;
    pinnedRow.append(textSpan, checkSpan);
    pinnedWrap.append(pinnedRow);
    popover.append(pinnedWrap);
  }

  const viewport = doc.createElement('div');
  viewport.className = 'cs-viewport';
  viewport.id = listboxId;
  viewport.setAttribute('role', 'listbox');
  if (ariaLabel) viewport.setAttribute('aria-label', ariaLabel);
  const activeDescendantHost = searchInput || viewport;

  const spacer = doc.createElement('div');
  spacer.className = 'cs-spacer';
  const emptyEl = doc.createElement('div');
  emptyEl.className = 'cs-empty';
  emptyEl.hidden = true;
  emptyEl.textContent = emptyText;
  viewport.append(spacer, emptyEl);
  popover.append(viewport);

  let footerEl = null;
  let footerStatusEl = null;
  let footerBtnEl = null;
  if (searchable || footerAction) {
    footerEl = doc.createElement('div');
    footerEl.className = 'cs-footer';
    footerStatusEl = doc.createElement('span');
    footerStatusEl.className = 'cs-footer-status';
    footerEl.append(footerStatusEl);
    if (footerAction) {
      footerBtnEl = doc.createElement('button');
      footerBtnEl.type = 'button';
      footerBtnEl.className = 'cs-footer-action';
      footerBtnEl.textContent = footerAction.label;
      if (footerAction.title) footerBtnEl.title = footerAction.title;
      footerBtnEl.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        close({restoreFocus: false});
        footerAction.onClick?.();
      }, {signal});
      footerEl.append(footerBtnEl);
    }
    popover.append(footerEl);
  }

  let currentValue = '';
  let currentLabel = '';
  let staticItems = normalizeItems(options);
  let allItems = staticItems;
  let filteredItems = allItems;
  let activeTokens = [];
  let activeIndex = -1;
  let open = false;
  let destroyed = false;
  let rowHeight = 32;
  let scrollRaf = 0;
  let filterTimer = 0;
  let typeAheadBuffer = '';
  let typeAheadTimer = 0;
  let lastPointerX = NaN;
  let lastPointerY = NaN;
  let changeHandler = typeof onChange === 'function' ? onChange : null;

  function normalizeItems(raw) {
    return (raw || []).map(item => {
      const value = String(item?.value ?? '');
      const label = String(item?.label ?? item?.title ?? value);
      return {
        value,
        label,
        searchKey: item?.searchKey !== undefined ? item.searchKey : label.toLocaleLowerCase(),
        icon: item?.icon || '',
        badge: item?.badge || '',
      };
    });
  }

  function measureRowHeight() {
    try {
      const win = doc.defaultView || globalThis.window;
      const scaleRaw = win?.getComputedStyle?.(doc.documentElement)?.getPropertyValue?.('--ui-scale');
      const scale = Number.parseFloat(scaleRaw) || 1;
      return Math.max(26, Math.round(32 * scale));
    } catch {
      return 32;
    }
  }

  function resolveLabelForValue(val) {
    if (pinnedTopItem && val === pinnedTopItem.value) return pinnedTopItem.label;
    const hit = allItems.find(it => it.value === val) || staticItems.find(it => it.value === val);
    return hit ? hit.label : '';
  }

  function syncTriggerLabel(explicitLabel) {
    const next = explicitLabel !== undefined ? String(explicitLabel) : (resolveLabelForValue(currentValue) || currentLabel || '');
    if (next !== currentLabel || labelEl.textContent !== next) {
      currentLabel = next;
      labelEl.textContent = next;
      trigger.title = next;
    }
    if (pinnedRow) {
      const pinnedSelected = currentValue === pinnedTopItem.value;
      pinnedRow.setAttribute('aria-selected', String(pinnedSelected));
      pinnedRow.classList.toggle('is-selected', pinnedSelected);
    }
  }

  function updateCounts() {
    const total = allItems.length;
    const shown = filteredItems.length;
    const hasQuery = Boolean(searchInput && searchInput.value.trim());
    if (searchCount) {
      searchCount.textContent = hasQuery ? `${shown.toLocaleString()} / ${total.toLocaleString()}` : total.toLocaleString();
    }
    if (searchClear) searchClear.hidden = !hasQuery;
    if (footerStatusEl) {
      const noun = total === 1 ? itemNoun : itemNounPlural;
      footerStatusEl.textContent = hasQuery
        ? `${shown.toLocaleString()} of ${total.toLocaleString()} ${itemNounPlural}`
        : `${total.toLocaleString()} ${noun}`;
    }
  }

  function computeAvailableListHeight() {
    const maxPopH = Number.parseFloat(popover.style.maxHeight) || 440;
    const chromeOverhead = (searchable ? 42 : 0) + (pinnedRow ? 38 : 0) + (footerEl ? 32 : 0) + 12;
    return Math.max(96, Math.min(maxListHeight, maxPopH - chromeOverhead));
  }

  function renderWindow() {
    if (!open || destroyed) return;
    const count = filteredItems.length;
    const maxVpH = computeAvailableListHeight();
    if (!count) {
      spacer.replaceChildren();
      spacer.style.height = '0px';
      const hasQuery = Boolean(searchInput && searchInput.value.trim());
      emptyEl.textContent = hasQuery ? emptyText : (emptyListText || emptyText);
      viewport.style.height = '44px';
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    const desiredH = Math.min(maxVpH, count * rowHeight);
    viewport.style.height = `${desiredH}px`;

    const winInfo = computeVirtualWindow({
      count,
      rowHeight,
      viewportHeight: desiredH,
      scrollTop: viewport.scrollTop,
    });
    spacer.style.height = `${winInfo.spacerHeight}px`;

    const frag = doc.createDocumentFragment();
    for (let i = winInfo.start; i < winInfo.end; i++) {
      const item = filteredItems[i];
      const row = doc.createElement('button');
      row.type = 'button';
      row.tabIndex = -1;
      row.id = `${listboxId}-opt-${i}`;
      row.className = 'cs-option';
      row.setAttribute('role', 'option');
      const isSelected = item.value === currentValue;
      const isActive = i === activeIndex;
      row.setAttribute('aria-selected', String(isSelected));
      if (isSelected) row.classList.add('is-selected');
      if (isActive) row.classList.add('is-active');
      row.dataset.index = String(i);
      row.dataset.value = item.value;
      row.title = item.label;
      row.style.top = `${winInfo.rowTop(i)}px`;
      row.style.height = `${rowHeight}px`;

      if (item.icon) {
        const iconSpan = doc.createElement('span');
        iconSpan.className = 'cs-option-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.innerHTML = item.icon;
        row.append(iconSpan);
      }

      const lbl = doc.createElement('span');
      lbl.className = 'cs-option-label';
      appendHighlightedLabel(lbl, item.label, activeTokens, doc);
      row.append(lbl);

      if (item.badge) {
        const badge = doc.createElement('span');
        badge.className = 'cs-option-badge';
        badge.textContent = item.badge;
        row.append(badge);
      }

      const check = doc.createElement('span');
      check.className = 'cs-option-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = SVG_CHECK;
      row.append(check);

      frag.append(row);
    }
    spacer.replaceChildren(frag);
    if (activeIndex >= 0 && activeIndex < count) {
      const activeId = `${listboxId}-opt-${activeIndex}`;
      activeDescendantHost.setAttribute('aria-activedescendant', activeId);
    } else {
      activeDescendantHost.removeAttribute('aria-activedescendant');
    }
  }

  function scrollIndexIntoView(index, {center = false} = {}) {
    const count = filteredItems.length;
    if (index < 0 || index >= count) return;
    const maxVpH = computeAvailableListHeight();
    const desiredH = Math.min(maxVpH, count * rowHeight);
    const rawTotal = count * rowHeight;
    const scale = rawTotal > MAX_SPACER_PX ? MAX_SPACER_PX / rawTotal : 1;
    const spacerH = Math.max(rowHeight, Math.round(rawTotal * scale));
    const maxScroll = Math.max(0, spacerH - desiredH);

    if (scale === 1) {
      const itemTop = index * rowHeight;
      const itemBottom = itemTop + rowHeight;
      if (center) {
        viewport.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(itemTop - desiredH / 2 + rowHeight / 2)));
      } else if (itemTop < viewport.scrollTop) {
        viewport.scrollTop = itemTop;
      } else if (itemBottom > viewport.scrollTop + desiredH) {
        viewport.scrollTop = Math.min(maxScroll, itemBottom - desiredH);
      }
    } else {
      const visibleCount = Math.max(1, Math.floor(desiredH / rowHeight));
      const maxIdx = Math.max(1, count - visibleCount);
      const targetIdx = center ? Math.max(0, index - Math.floor(visibleCount / 2)) : index;
      viewport.scrollTop = Math.max(0, Math.min(maxScroll, Math.round((targetIdx / maxIdx) * maxScroll)));
    }
  }

  function reposition({syncWindow = true, centerActive = false} = {}) {
    if (!open || destroyed) return;
    const beforeAvailH = computeAvailableListHeight();
    const beforePlacement = popover.dataset.placement || '';
    const trigRect = typeof trigger.getBoundingClientRect === 'function' ? trigger.getBoundingClientRect() : {width: minWidth};
    const clampedMinW = Math.min(maxWidth, Math.max(minWidth, Math.round(trigRect.width || 0)));
    const opts = {
      placement: 'bottom-start',
      gap: 4,
      margin: 8,
      minWidth: clampedMinW,
      maxWidth,
    };
    positionFloatingPanel(trigger, popover, opts);
    if (syncWindow) {
      const afterAvailH = computeAvailableListHeight();
      const afterPlacement = popover.dataset.placement || '';
      if (afterAvailH !== beforeAvailH || afterPlacement !== beforePlacement) {
        if (centerActive && activeIndex >= 0) scrollIndexIntoView(activeIndex, {center: true});
        renderWindow();
        positionFloatingPanel(trigger, popover, opts);
      }
    }
  }

  function applyFilter(rawQuery, {resetScroll = true} = {}) {
    const prevActiveValue = activeIndex >= 0 && filteredItems[activeIndex] ? filteredItems[activeIndex].value : null;
    const res = filterAndRankItems(allItems, rawQuery);
    filteredItems = res.items;
    activeTokens = res.tokens;
    const hasQuery = Boolean(rawQuery && rawQuery.trim());
    if (!filteredItems.length) {
      activeIndex = -1;
    } else if (!resetScroll) {
      const keepIdx = prevActiveValue !== null ? filteredItems.findIndex(it => it.value === prevActiveValue) : -1;
      if (keepIdx >= 0) {
        activeIndex = keepIdx;
      } else if (activeIndex >= 0) {
        activeIndex = Math.min(activeIndex, filteredItems.length - 1);
      } else {
        const selIdx = filteredItems.findIndex(it => it.value === currentValue);
        activeIndex = selIdx >= 0 ? selIdx : 0;
      }
    } else if (hasQuery) {
      activeIndex = 0;
    } else {
      const selIdx = filteredItems.findIndex(it => it.value === currentValue);
      activeIndex = selIdx >= 0 ? selIdx : 0;
    }
    if (resetScroll) viewport.scrollTop = 0;
    updateCounts();
    renderWindow();
    if (resetScroll && !hasQuery && activeIndex >= 0) {
      scrollIndexIntoView(activeIndex, {center: true});
      renderWindow();
    }
    reposition({centerActive: resetScroll && !hasQuery});
  }

  function selectValue(nextValue, nextLabel, {trusted = true} = {}) {
    const valStr = String(nextValue ?? '');
    const changed = valStr !== currentValue;
    currentValue = valStr;
    syncTriggerLabel(nextLabel !== undefined ? nextLabel : resolveLabelForValue(valStr));
    close({restoreFocus: true});
    if (changed && typeof changeHandler === 'function') {
      changeHandler({isTrusted: trusted, target: api, value: currentValue});
    }
  }

  function moveActive(delta) {
    const count = filteredItems.length;
    if (!count) return;
    if (activeIndex < 0) activeIndex = 0;
    else activeIndex = Math.max(0, Math.min(count - 1, activeIndex + delta));
    scrollIndexIntoView(activeIndex);
    renderWindow();
  }

  function getPopoverTabStops() {
    const stops = [];
    if (searchInput) stops.push(searchInput);
    if (searchClear && !searchClear.hidden) stops.push(searchClear);
    if (pinnedRow) stops.push(pinnedRow);
    if (!searchInput) stops.push(viewport);
    if (footerBtnEl) stops.push(footerBtnEl);
    return stops;
  }

  function focusListControl() {
    if (searchInput) {
      searchInput.focus({preventScroll: true});
    } else {
      viewport.tabIndex = -1;
      viewport.focus({preventScroll: true});
    }
  }

  function handleListKeydown(e) {
    if (!open) return;
    const key = e.key;
    if (key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close({restoreFocus: true});
      return;
    }
    if (key === 'ArrowDown') {
      e.preventDefault();
      if (e.target === pinnedRow) {
        if (filteredItems.length) {
          activeIndex = 0;
          scrollIndexIntoView(0);
          renderWindow();
          focusListControl();
        } else if (footerBtnEl) {
          footerBtnEl.focus({preventScroll: true});
        }
        return;
      }
      if (e.target === footerBtnEl) return;
      if (!filteredItems.length) {
        if (footerBtnEl) footerBtnEl.focus({preventScroll: true});
        return;
      }
      if (activeIndex >= filteredItems.length - 1 && footerBtnEl) {
        footerBtnEl.focus({preventScroll: true});
        return;
      }
      moveActive(1);
      return;
    }
    if (key === 'ArrowUp') {
      e.preventDefault();
      if (e.target === footerBtnEl) {
        if (filteredItems.length) {
          activeIndex = filteredItems.length - 1;
          scrollIndexIntoView(activeIndex);
          renderWindow();
          focusListControl();
        } else if (pinnedRow) {
          pinnedRow.focus({preventScroll: true});
        } else {
          focusListControl();
        }
        return;
      }
      if (e.target === pinnedRow) return;
      if (!filteredItems.length) {
        if (pinnedRow) pinnedRow.focus({preventScroll: true});
        return;
      }
      if (activeIndex <= 0 && pinnedRow) {
        pinnedRow.focus({preventScroll: true});
        return;
      }
      moveActive(-1);
      return;
    }
    if (key === 'PageDown') {
      e.preventDefault();
      const page = Math.max(1, Math.floor(computeAvailableListHeight() / rowHeight));
      moveActive(page);
      return;
    }
    if (key === 'PageUp') {
      e.preventDefault();
      const page = Math.max(1, Math.floor(computeAvailableListHeight() / rowHeight));
      moveActive(-page);
      return;
    }
    if (key === 'Home' && (!searchable || e.target !== searchInput)) {
      e.preventDefault();
      if (filteredItems.length) {
        activeIndex = 0;
        scrollIndexIntoView(0);
        renderWindow();
      }
      return;
    }
    if (key === 'End' && (!searchable || e.target !== searchInput)) {
      e.preventDefault();
      if (filteredItems.length) {
        activeIndex = filteredItems.length - 1;
        scrollIndexIntoView(activeIndex);
        renderWindow();
      }
      return;
    }
    if (key === 'Enter' || key === ' ') {
      if (e.target === pinnedRow) {
        e.preventDefault();
        e.stopPropagation();
        selectValue(pinnedTopItem.value, pinnedTopItem.label, {trusted: true});
        return;
      }
      if (e.target === footerBtnEl) {
        e.preventDefault();
        e.stopPropagation();
        close({restoreFocus: false});
        footerAction?.onClick?.();
        return;
      }
      if (e.target === searchClear) {
        e.preventDefault();
        e.stopPropagation();
        if (searchInput) {
          searchInput.value = '';
          applyFilter('', {resetScroll: true});
          searchInput.focus({preventScroll: true});
        }
        return;
      }
      if (key === 'Enter' || (!searchable && key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        const chosen = filteredItems[activeIndex];
        if (chosen) selectValue(chosen.value, chosen.label, {trusted: true});
        return;
      }
    }
    if (key === 'Tab') {
      const stops = getPopoverTabStops();
      const currentIdx = stops.indexOf(e.target);
      if (stops.length > 1 && currentIdx >= 0) {
        const nextIdx = e.shiftKey ? currentIdx - 1 : currentIdx + 1;
        if (nextIdx >= 0 && nextIdx < stops.length) {
          e.preventDefault();
          e.stopPropagation();
          stops[nextIdx].focus({preventScroll: true});
          return;
        }
      }
      close({restoreFocus: false});
      return;
    }
    if (!searchable && e.target !== pinnedRow && e.target !== footerBtnEl && e.target !== searchClear && key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      clearTimeout(typeAheadTimer);
      typeAheadBuffer += key.toLocaleLowerCase();
      typeAheadTimer = setTimeout(() => { typeAheadBuffer = ''; }, 550);
      const hit = filteredItems.findIndex(it => it.searchKey.startsWith(typeAheadBuffer));
      if (hit >= 0) {
        activeIndex = hit;
        scrollIndexIntoView(hit);
        renderWindow();
      }
    }
  }

  function loadFreshItems() {
    if (typeof getItems === 'function') {
      allItems = normalizeItems(getItems());
    } else {
      allItems = staticItems;
    }
  }

  function openMenu() {
    if (destroyed || open || trigger.disabled) return;
    for (const peer of [...openInstances]) {
      if (peer !== api) peer.close({restoreFocus: false});
    }
    onOpen?.();
    loadFreshItems();
    rowHeight = measureRowHeight();
    open = true;
    openInstances.add(api);
    if (!popover.isConnected && doc.body) doc.body.append(popover);
    if (searchInput) searchInput.value = '';
    trigger.setAttribute('aria-expanded', 'true');
    showPopoverLayer(popover);
    reposition({syncWindow: false});
    applyFilter('', {resetScroll: true});
    if (searchInput) {
      searchInput.focus({preventScroll: true});
    } else {
      viewport.tabIndex = -1;
      viewport.focus({preventScroll: true});
    }
  }

  function close({restoreFocus = false} = {}) {
    if (!open) return;
    open = false;
    openInstances.delete(api);
    clearTimeout(filterTimer);
    clearTimeout(typeAheadTimer);
    typeAheadBuffer = '';
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    trigger.setAttribute('aria-expanded', 'false');
    activeDescendantHost.removeAttribute('aria-activedescendant');
    hidePopoverLayer(popover);
    if (restoreFocus && !destroyed && trigger.isConnected) {
      trigger.focus({preventScroll: true});
    }
  }

  // Trigger interactions (click-only — never accidentally opens on hover!)
  trigger.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    if (open) close({restoreFocus: true});
    else openMenu();
  }, {signal});

  trigger.addEventListener('keydown', e => {
    if (open) {
      handleListKeydown(e);
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      openMenu();
    }
  }, {signal});

  popover.addEventListener('keydown', handleListKeydown, {signal});

  if (pinnedRow) {
    pinnedRow.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      selectValue(pinnedTopItem.value, pinnedTopItem.label, {trusted: true});
    }, {signal});
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value;
      clearTimeout(filterTimer);
      if (allItems.length > DEBOUNCE_THRESHOLD) {
        filterTimer = setTimeout(() => applyFilter(q, {resetScroll: true}), 45);
      } else {
        applyFilter(q, {resetScroll: true});
      }
    }, {signal});
  }

  if (searchClear) {
    searchClear.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (searchInput) {
        searchInput.value = '';
        applyFilter('', {resetScroll: true});
        searchInput.focus({preventScroll: true});
      }
    }, {signal});
  }

  viewport.addEventListener('scroll', () => {
    if (!open) return;
    if (typeof requestAnimationFrame !== 'function') {
      renderWindow();
      return;
    }
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      renderWindow();
    });
  }, {passive: true, signal});

  // Pointer-move hover guard: ignore stationary pointer over scrolling rows
  viewport.addEventListener('pointermove', e => {
    if (!open) return;
    const dx = Number.isFinite(lastPointerX) ? Math.abs(e.clientX - lastPointerX) : 99;
    const dy = Number.isFinite(lastPointerY) ? Math.abs(e.clientY - lastPointerY) : 99;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (dx < 2 && dy < 2) return;
    const row = e.target?.closest?.('.cs-option[data-index]');
    if (!row) return;
    const idx = Number(row.dataset.index);
    if (Number.isInteger(idx) && idx !== activeIndex) {
      activeIndex = idx;
      activeDescendantHost.setAttribute('aria-activedescendant', `${listboxId}-opt-${idx}`);
      for (const node of spacer.children) {
        node.classList.toggle('is-active', Number(node.dataset.index) === idx);
      }
    }
  }, {signal});

  viewport.addEventListener('click', e => {
    const row = e.target?.closest?.('.cs-option[data-index]');
    if (!row) return;
    e.preventDefault();
    e.stopPropagation();
    const idx = Number(row.dataset.index);
    const item = filteredItems[idx];
    if (item) selectValue(item.value, item.label, {trusted: true});
  }, {signal});

  // Outside click closes cleanly without racing trigger toggle click
  doc.addEventListener('pointerdown', e => {
    if (!open) return;
    if (trigger.contains(e.target) || popover.contains(e.target)) return;
    close({restoreFocus: false});
  }, {capture: true, signal});

  const win = doc.defaultView || globalThis.window;
  win?.addEventListener?.('resize', () => { if (open) reposition(); }, {signal});
  win?.addEventListener?.('blur', () => { if (open) close({restoreFocus: false}); }, {signal});

  if (staticItems.length) {
    currentValue = staticItems[0].value;
    syncTriggerLabel(staticItems[0].label);
  } else if (pinnedTopItem) {
    currentValue = pinnedTopItem.value;
    syncTriggerLabel(pinnedTopItem.label);
  }

  const api = {
    element: trigger,
    popover,
    get value() { return currentValue; },
    set value(next) {
      const valStr = String(next ?? '');
      currentValue = valStr;
      syncTriggerLabel(resolveLabelForValue(valStr) || (valStr === '' && pinnedTopItem ? pinnedTopItem.label : currentLabel));
      if (open) renderWindow();
    },
    get selectedOptions() {
      return [{value: currentValue, textContent: currentLabel}];
    },
    get onchange() { return changeHandler; },
    set onchange(fn) { changeHandler = typeof fn === 'function' ? fn : null; },
    setValue(next, explicitLabel) {
      const valStr = String(next ?? '');
      currentValue = valStr;
      syncTriggerLabel(explicitLabel !== undefined ? explicitLabel : resolveLabelForValue(valStr));
      if (open) renderWindow();
    },
    setOptions(nextOptions) {
      staticItems = normalizeItems(nextOptions);
      if (typeof getItems !== 'function') {
        allItems = staticItems;
        syncTriggerLabel(resolveLabelForValue(currentValue) || currentLabel);
        if (open) applyFilter(searchInput ? searchInput.value : '', {resetScroll: false});
      }
    },
    setDataSource(fn) {
      getItems = typeof fn === 'function' ? fn : null;
      if (open) {
        loadFreshItems();
        applyFilter(searchInput ? searchInput.value : '', {resetScroll: false});
      }
    },
    refresh() {
      if (!open) return;
      loadFreshItems();
      applyFilter(searchInput ? searchInput.value : '', {resetScroll: false});
    },
    open: openMenu,
    close,
    isOpen: () => open,
    destroy() {
      if (destroyed) return;
      close({restoreFocus: false});
      destroyed = true;
      clearTimeout(typeAheadTimer);
      clearTimeout(filterTimer);
      events.abort();
      popover.remove();
    },
  };

  return api;
}

export function closeAllCraftSelects() {
  for (const inst of [...openInstances]) inst.close({restoreFocus: false});
}
