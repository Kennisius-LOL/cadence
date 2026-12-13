import { getTodayIso } from './recurrence.js';
import { computeTelemetry, formatShortDate } from './burn.js';
import { createVault } from './store.js';
import { buildIcs, triggerDownload } from './export.js';
import {
  el,
  renderActiveView,
  renderDetailView,
  renderProfile,
  renderSchedule,
  syncChipGroup
} from './ui/views.js';
import { initSheets } from './ui/sheets.js';

const vault = createVault();
const ui = {
  activeTab: 'radar',
  activeCatFilter: 'all',
  activeStatusFilter: 'active',
  activeDetailId: null,
  profileAnnualMode: false
};

let lastDangerIds = new Set();
let toastTimer = null;
let pendingUndo = null;

function showToast(message, undoFn = null, actionLabel = 'Undo') {
  const toast = el('toast');
  el('toast-msg').textContent = message;
  pendingUndo = undoFn;
  el('toast-undo').textContent = actionLabel;
  el('toast-undo').hidden = !undoFn;
  toast.hidden = false;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
    pendingUndo = null;
  }, 6000);
}

function closeDetailView() {
  ui.activeDetailId = null;
  const overlay = el('detail-view');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.classList.remove('is-open');
}

function openDetailView(id) {
  ui.activeDetailId = id;
  renderDetailView(vault.getState(), id, getTodayIso(), closeDetailView);
  const overlay = el('detail-view');
  overlay.setAttribute('aria-hidden', 'false');
  overlay.classList.add('is-open');
}

function renderAll() {
  const { dangerIds } = renderActiveView(vault.getState(), ui, getTodayIso(), closeDetailView);
  lastDangerIds = dangerIds;
}

function switchTab(tabName) {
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
  window.scrollTo(0, 0);
}

function rollCycle(id) {
  const result = vault.completeItem(id, getTodayIso());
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
  el('cycle-sheet').hidden = true;
  renderAll();
  showToast(`Deleted ${result.item.title}.`, () => {
    if (vault.undo(result.undoToken)) {
      renderAll();
      showToast(`Restored ${result.item.title}.`);
    }
  });
}

const sheets = initSheets({
  vault,
  onMutate: renderAll,
  showToast,
  onDeleteCycle: deleteCycleWithUndo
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

  const profileCat = e.target.closest('[data-profile-cat]');
  if (profileCat) {
    ui.activeCatFilter = profileCat.getAttribute('data-profile-cat');
    syncChipGroup('category-chips', 'data-cat-filter', ui.activeCatFilter);
    return switchTab('schedule');
  }

  const closeSheet = e.target.closest('[data-close-sheet]');
  if (closeSheet) {
    el(closeSheet.getAttribute('data-close-sheet')).hidden = true;
    return;
  }

  if (e.target.classList.contains('sheet-backdrop')) {
    e.target.hidden = true;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  sheets.closeAllSheets();
  closeDetailView();
});

el('btn-open-profile').addEventListener('click', () => switchTab('profile'));
el('btn-add-cycle').addEventListener('click', () => sheets.openCycleSheet(null));
el('btn-settings-menu').addEventListener('click', sheets.openSettingsSheet);
el('btn-export-menu').addEventListener('click', () => { el('export-sheet').hidden = false; });
el('schedule-search').addEventListener('input', () => renderSchedule(vault.getState(), ui, lastDangerIds));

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
  renderProfile(vault.getState(), ui);
  showToast(ui.profileAnnualMode ? 'Switched to annualized breakdown.' : 'Switched to monthly breakdown.');
});

el('btn-detail-back').addEventListener('click', closeDetailView);
el('btn-detail-edit').addEventListener('click', () => {
  if (ui.activeDetailId) sheets.openCycleSheet(ui.activeDetailId);
});
el('btn-detail-roll').addEventListener('click', () => {
  if (ui.activeDetailId) rollCycle(ui.activeDetailId);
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
el('btn-detail-ics').addEventListener('click', () => {
  if (!ui.activeDetailId) return;
  const state = vault.getState();
  const item = state.items.find((i) => i.id === ui.activeDetailId);
  if (!item) return;
  triggerDownload(`cadence-${item.id}.ics`, buildIcs(state, new Date(), item.id), 'text/calendar;charset=utf-8');
  showToast(`Exported .ICS alert for ${item.title}.`);
});
el('btn-detail-delete').addEventListener('click', () => {
  if (ui.activeDetailId) deleteCycleWithUndo(ui.activeDetailId);
});

el('toast-undo').addEventListener('click', () => {
  if (!pendingUndo) return;
  const fn = pendingUndo;
  pendingUndo = null;
  el('toast').hidden = true;
  fn();
});

el('toast-close').addEventListener('click', () => {
  el('toast').hidden = true;
  pendingUndo = null;
});

switchTab('radar');

// shortcut: checks GitHub Releases on launch; upgrade to native updater plugin for silent background installs
(async function checkForUpdate() {
  const current = document.querySelector('meta[name="cadence-version"]')?.content;
  if (!current || !navigator.onLine) return;
  try {
    const res = await fetch('https://api.github.com/repos/mackenziebirlymassie-lang/cadence/releases/latest');
    if (!res.ok) return;
    const rel = await res.json();
    const apk = rel.assets?.find((a) => a.name.endsWith('.apk'));
    const remoteVer = rel.tag_name === 'latest' ? (rel.name?.match(/build-\d+/)?.[0] || rel.tag_name) : rel.tag_name;
    if (apk && remoteVer && remoteVer !== current) {
      showToast(`Update available (${remoteVer}).`, () => {
        window.open(apk.browser_download_url, '_blank', 'noopener');
      }, 'Update');
    }
  } catch {
    // Offline or rate-limited; ignore silently.
  }
})();
