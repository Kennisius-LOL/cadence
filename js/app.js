import { getTodayIso } from './recurrence.js';
import { computeTelemetry, formatShortDate, majorToMinor } from './burn.js';
import { createVault } from './store.js';
import { buildIcs, triggerDownload } from './export.js';
import { checkForReleaseUpdate, getInstalledVersion, syncLocalNotifications } from './native.js';
import {
  el,
  renderActiveView,
  renderDetailView,
  renderProfile,
  renderSchedule,
  syncChipGroup
} from './ui/views.js';
import { initSheets } from './ui/sheets.js';
import { animateViewEnter, closeOverlay, getTabDirection, openOverlay } from './ui/motion.js';

let corruptRecovery = false;
const vault = createVault(undefined, {
  onCorrupt: () => {
    corruptRecovery = true;
  }
});
const ui = {
  activeTab: 'radar',
  activeCatFilter: 'all',
  activeBillingFilter: 'all',
  activeStatusFilter: 'active',
  scheduleSort: 'due',
  activeDetailId: null,
  profileAnnualMode: false
};

let lastDangerIds = new Set();
let toastTimer = null;
let pendingUndo = null;
let initialized = false;
let detailPrevFocus = null;

function hideToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  pendingUndo = null;
  closeOverlay(el('toast'));
}

function showToast(message, undoFn = null, actionLabel = 'Undo', durationMs = 6000) {
  const toast = el('toast');
  el('toast-msg').textContent = message;
  pendingUndo = undoFn;
  el('toast-undo').textContent = actionLabel;
  el('toast-undo').hidden = !undoFn;
  openOverlay(toast);

  clearTimeout(toastTimer);
  if (durationMs > 0) {
    toastTimer = setTimeout(hideToast, durationMs);
  }
}

function closeDetailView() {
  ui.activeDetailId = null;
  const overlay = el('detail-view');
  const active = document.activeElement;
  const focusInside = active && overlay.contains(active);
  overlay.setAttribute('aria-hidden', 'true');
  overlay.classList.remove('is-open');
  overlay.inert = true;
  if (focusInside && detailPrevFocus?.focus) {
    detailPrevFocus.focus({ preventScroll: true });
  }
  detailPrevFocus = null;
}

function openDetailView(id) {
  detailPrevFocus = document.activeElement;
  ui.activeDetailId = id;
  renderDetailView(vault.getState(), id, getTodayIso(), closeDetailView);
  const overlay = el('detail-view');
  overlay.inert = false;
  overlay.setAttribute('aria-hidden', 'false');
  overlay.classList.add('is-open');
  el('btn-detail-back')?.focus({ preventScroll: true });
}

function renderAll() {
  const state = vault.getState();
  const { dangerIds } = renderActiveView(state, ui, getTodayIso(), closeDetailView);
  lastDangerIds = dangerIds;
  syncLocalNotifications(state);
}

async function runUpdateCheck(manual = false) {
  if (!manual && !vault.getState().settings.autoCheckUpdates) return;
  const { version, build } = getInstalledVersion();
  if (!manual && version === 'dev') return;
  if (!navigator.onLine) {
    if (manual) showToast('Offline — cannot check updates.');
    return;
  }
  try {
    const { hasUpdate, remoteVer, apkUrl } = await checkForReleaseUpdate(version, build);
    if (hasUpdate && apkUrl) {
      showToast(`Update available (${remoteVer}).`, () => {
        window.location.href = apkUrl;
      }, 'Update', 0);
    } else if (manual) {
      showToast(`Up to date (${version}).`);
    }
  } catch (err) {
    if (manual) showToast(`Update check failed: ${err.message}`);
  }
}

function switchTab(tabName) {
  const prevTab = initialized ? ui.activeTab : null;
  initialized = true;
  const dir = getTabDirection(prevTab, tabName);

  ui.activeTab = tabName;
  closeDetailView();

  el('main-topbar').hidden = tabName === 'profile';
  el('view-profile').classList.toggle('is-active', tabName === 'profile');
  el('view-radar').classList.toggle('is-active', tabName === 'radar');
  el('view-log').classList.toggle('is-active', tabName === 'log');
  el('section-schedule').hidden = !(tabName === 'radar' || tabName === 'schedule');
  el('status-chips').hidden = tabName !== 'schedule';

  for (const btn of document.querySelectorAll('[data-nav-tab]')) {
    const isCurrent = btn.getAttribute('data-nav-tab') === tabName;
    btn.classList.toggle('is-active', isCurrent);
    btn.setAttribute('aria-current', isCurrent ? 'page' : 'false');
  }

  renderAll();
  const activePanel = tabName === 'schedule'
    ? null
    : el(`view-${tabName}`);
  if (activePanel) animateViewEnter(activePanel, dir);
  if (tabName === 'radar' || tabName === 'schedule') {
    animateViewEnter(el('section-schedule'), dir);
  }
  window.scrollTo(0, 0);
}

function rollCycle(id, actualPaidMinor) {
  const result = vault.completeItem(id, getTodayIso(), actualPaidMinor);
  if (!result) return;
  renderAll();
  showToast(`${result.item.title} rolled to ${formatShortDate(result.log.newDueDate)}.`, () => {
    if (vault.undo(result.undoToken)) {
      renderAll();
      showToast('Roll-forward reverted.');
    }
  });
}

function deleteCycleWithUndo(id) {
  const result = vault.deleteItem(id);
  if (!result) return;
  if (ui.activeDetailId === id) closeDetailView();
  sheets.closeSheetById('cycle-sheet');
  renderAll();
  showToast(`Deleted ${result.item.title}.`, () => {
    if (vault.undo(result.undoToken)) {
      renderAll();
      showToast(`Restored ${result.item.title}.`);
    }
  });
}

function clearCyclesWithUndo() {
  const result = vault.clearAllItems();
  if (!result) return;
  closeDetailView();
  sheets.closeSheetById('settings-sheet');
  renderAll();
  showToast(`Cleared ${result.count} cycle${result.count === 1 ? '' : 's'}.`, () => {
    if (vault.undo(result.undoToken)) {
      renderAll();
      showToast('Cleared cycles restored.');
    }
  });
}

const sheets = initSheets({
  vault,
  onMutate: renderAll,
  showToast,
  onDeleteCycle: deleteCycleWithUndo,
  onClearCycles: clearCyclesWithUndo
});

document.addEventListener('click', (e) => {
  const navTab = e.target.closest('[data-nav-tab]');
  if (navTab) return switchTab(navTab.getAttribute('data-nav-tab'));

  const catChip = e.target.closest('[data-cat-filter]');
  if (catChip) {
    ui.activeCatFilter = catChip.getAttribute('data-cat-filter');
    syncChipGroup('category-chips', 'data-cat-filter', ui.activeCatFilter);
    return renderSchedule(vault.getState(), ui, lastDangerIds);
  }

  const billingChip = e.target.closest('[data-billing-filter]');
  if (billingChip) {
    ui.activeBillingFilter = billingChip.getAttribute('data-billing-filter');
    syncChipGroup('billing-chips', 'data-billing-filter', ui.activeBillingFilter);
    return renderSchedule(vault.getState(), ui, lastDangerIds);
  }

  const statusChip = e.target.closest('[data-status-filter]');
  if (statusChip) {
    ui.activeStatusFilter = statusChip.getAttribute('data-status-filter');
    syncChipGroup('status-chips', 'data-status-filter', ui.activeStatusFilter);
    return renderSchedule(vault.getState(), ui, lastDangerIds);
  }

  const rollBtn = e.target.closest('[data-roll-id]');
  if (rollBtn) return rollCycle(rollBtn.getAttribute('data-roll-id'));

  const editBtn = e.target.closest('[data-edit-id]');
  if (editBtn) return sheets.openCycleSheet(editBtn.getAttribute('data-edit-id'));

  const detailTrigger = e.target.closest('[data-detail-id]');
  if (detailTrigger) return openDetailView(detailTrigger.getAttribute('data-detail-id'));

  const undoBtn = e.target.closest('[data-undo-log]');
  if (undoBtn) {
    try {
      vault.undoLog(undoBtn.getAttribute('data-undo-log'));
      renderAll();
      showToast('Roll-forward reverted.');
    } catch (err) {
      showToast(err.message);
    }
    return;
  }

  if (e.target.closest('[data-backup-vault]')) return sheets.triggerJsonBackup();
  if (e.target.closest('[data-check-update]')) return runUpdateCheck(true);

  const profileCat = e.target.closest('[data-profile-cat]');
  if (profileCat) {
    ui.activeCatFilter = profileCat.getAttribute('data-profile-cat');
    syncChipGroup('category-chips', 'data-cat-filter', ui.activeCatFilter);
    return switchTab('schedule');
  }

  if (e.target.closest('[data-reset-filters]')) {
    el('schedule-search').value = '';
    ui.activeCatFilter = 'all';
    ui.activeBillingFilter = 'all';
    ui.activeStatusFilter = ui.activeTab === 'schedule' ? 'all' : 'active';
    syncChipGroup('category-chips', 'data-cat-filter', ui.activeCatFilter);
    syncChipGroup('billing-chips', 'data-billing-filter', ui.activeBillingFilter);
    syncChipGroup('status-chips', 'data-status-filter', ui.activeStatusFilter);
    return renderSchedule(vault.getState(), ui, lastDangerIds);
  }

  const closeSheet = e.target.closest('[data-close-sheet]');
  if (closeSheet) {
    sheets.closeSheetById(closeSheet.getAttribute('data-close-sheet'));
    return;
  }

  if (e.target.classList.contains('sheet-backdrop')) {
    closeOverlay(e.target);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    sheets.closeAllSheets();
    closeDetailView();
    return;
  }

  if (e.key === 'Enter' || e.key === ' ') {
    const trigger = e.target.closest?.('[role="button"][data-detail-id]');
    if (!trigger) return;
    e.preventDefault();
    openDetailView(trigger.getAttribute('data-detail-id'));
  }
});

el('btn-open-profile').addEventListener('click', () => switchTab('profile'));
el('btn-add-cycle').addEventListener('click', () => sheets.openCycleSheet(null));
el('btn-settings-menu').addEventListener('click', sheets.openSettingsSheet);
el('btn-export-menu').addEventListener('click', sheets.openExportSheet);
el('schedule-search').addEventListener('input', () => renderSchedule(vault.getState(), ui, lastDangerIds, { animate: false }));
el('schedule-sort').addEventListener('change', (e) => {
  ui.scheduleSort = e.target.value;
  renderSchedule(vault.getState(), ui, lastDangerIds, { animate: false });
});

el('btn-dock-alerts').addEventListener('click', () => {
  const telemetry = computeTelemetry(vault.getState(), getTodayIso());
  if (telemetry.dangerItems.length > 0) {
    openDetailView(telemetry.dangerItems[0].item.id);
  } else {
    switchTab('radar');
    showToast('All clear — zero Danger Zone alerts.');
  }
});

el('btn-toggle-annual').addEventListener('click', () => {
  ui.profileAnnualMode = !ui.profileAnnualMode;
  renderProfile(vault.getState(), ui, getTodayIso());
  showToast(ui.profileAnnualMode ? 'Switched to annualized breakdown.' : 'Switched to monthly breakdown.');
});

el('btn-detail-back').addEventListener('click', closeDetailView);
el('btn-detail-edit').addEventListener('click', () => {
  if (ui.activeDetailId) sheets.openCycleSheet(ui.activeDetailId);
});
el('btn-detail-roll').addEventListener('click', () => {
  if (!ui.activeDetailId) return;
  const raw = el('detail-actual-paid').value.trim();
  let actualPaidMinor;
  if (raw !== '') {
    const item = vault.getState().items.find((i) => i.id === ui.activeDetailId);
    const num = Number(raw);
    if (item && Number.isFinite(num) && num >= 0) {
      actualPaidMinor = majorToMinor(num, item.currency);
    }
  }
  rollCycle(ui.activeDetailId, actualPaidMinor);
});
el('btn-detail-pause').addEventListener('click', () => {
  if (!ui.activeDetailId) return;
  const result = vault.togglePauseItem(ui.activeDetailId);
  if (!result) return;
  renderAll();
  showToast(`${result.nextStatus === 'paused' ? 'Paused' : 'Resumed'} ${result.item.title}.`, () => {
    if (vault.undo(result.undoToken)) {
      renderAll();
      showToast('Status change reverted.');
    }
  });
});
el('btn-detail-ics').addEventListener('click', async () => {
  if (!ui.activeDetailId) return;
  const state = vault.getState();
  const item = state.items.find((i) => i.id === ui.activeDetailId);
  if (!item) return;
  try {
    await triggerDownload(`cadence-${item.id}.ics`, buildIcs(state, new Date(), item.id), 'text/calendar;charset=utf-8');
    showToast(`Exported .ICS alert for ${item.title}.`);
  } catch (err) {
    if (!/cancel/i.test(err?.message)) {
      showToast(`Export failed: ${err.message}`);
    }
  }
});
el('btn-detail-delete').addEventListener('click', () => {
  if (ui.activeDetailId) deleteCycleWithUndo(ui.activeDetailId);
});

el('toast-undo').addEventListener('click', () => {
  if (!pendingUndo) return;
  const fn = pendingUndo;
  hideToast();
  fn();
});

el('toast-close').addEventListener('click', hideToast);

switchTab('radar');
if (corruptRecovery) {
  showToast('Vault data was corrupted; raw backup saved in storage.', null, 'Undo', 0);
}
runUpdateCheck(false);
if ('serviceWorker' in navigator && !globalThis.Capacitor?.isNativePlatform?.()) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
