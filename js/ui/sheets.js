import { getTodayIso } from '../recurrence.js';
import { fetchLiveFxRates, majorToMinor, minorToMajor } from '../burn.js';
import { deriveInitials } from '../store.js';
import { buildCsvLedger, buildIcs, buildJsonSnapshot, parseCsvItems, triggerDownload } from '../export.js';
import { el, escapeHtml } from './views.js';
import { closeOverlay, openOverlay } from './motion.js';

function populateCurrencySelect(state, selectEl, selectedCode) {
  const codes = Object.keys(state.settings.staticFxRates).sort();
  selectEl.innerHTML = codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  selectEl.value = codes.includes(selectedCode) ? selectedCode : state.settings.baseCurrency;
}

function syncAnchorVisibility() {
  const unit = el('field-unit').value;
  const show = unit === 'months' || unit === 'years';
  el('anchor-field').style.display = show ? 'flex' : 'none';
  el('field-anchor').disabled = el('field-anchor-last').checked;
}

function renderFxRows(rates) {
  el('fx-rows').innerHTML = Object.entries(rates).map(([code, rate]) => `
    <div class="fx-row">
      <input type="text" class="input mono fx-code" value="${escapeHtml(code)}" maxlength="6" placeholder="USD" required>
      <input type="number" class="input mono fx-rate" value="${escapeHtml(rate)}" inputmode="decimal" min="0.000001" step="any" required>
      <button type="button" class="btn btn-danger fx-remove" aria-label="Remove currency">&times;</button>
    </div>
  `).join('');
}

export function initSheets({ vault, onMutate, showToast, onDeleteCycle, onClearCycles }) {
  function openCycleSheet(id = null) {
    const state = vault.getState();
    const item = id ? state.items.find((i) => i.id === id) : null;
    el('cycle-sheet-title').textContent = item ? 'Edit Cycle' : 'Add Cycle';
    el('btn-delete-cycle').hidden = !item;

    el('field-id').value = item ? item.id : '';
    el('field-title').value = item ? item.title : '';
    el('field-category').value = item ? item.category : 'subscription';
    el('field-billing').value = item ? item.billingType : 'auto_debit';
    el('field-due').value = item ? item.nextDueDate : getTodayIso();
    el('field-lead').value = item ? item.leadTimeDays : state.settings.defaultLeadDays;
    el('field-interval').value = item ? item.recurrence.interval : 1;
    el('field-unit').value = item ? item.recurrence.unit : 'months';

    const anchor = item?.recurrence?.anchorDay;
    el('field-anchor-last').checked = anchor === 'last';
    el('field-anchor').value = Number.isInteger(anchor) ? anchor : '';

    const currency = item ? item.currency : state.settings.baseCurrency;
    populateCurrencySelect(state, el('field-currency'), currency);
    el('field-cost').value = item ? minorToMajor(item.costMinor, item.currency) : 0;
    el('field-status').value = item ? item.status : 'active';
    el('field-method').value = item ? (item.paymentMethod || '') : '';
    el('field-url').value = item ? (item.url || '') : '';
    el('field-notes').value = item ? (item.notes || '') : '';

    syncAnchorVisibility();
    openOverlay(el('cycle-sheet'), { focusPanel: true });
  }

  function openSettingsSheet() {
    const state = vault.getState();
    el('setting-operator').value = state.settings.operatorName;
    populateCurrencySelect(state, el('setting-currency'), state.settings.baseCurrency);
    el('setting-lead').value = state.settings.defaultLeadDays;
    el('setting-budget').value = state.settings.monthlyBudgetMinor > 0
      ? minorToMajor(state.settings.monthlyBudgetMinor, state.settings.baseCurrency)
      : '';
    el('setting-notif-enabled').checked = state.settings.notificationsEnabled;
    el('setting-notif-hour').value = String(state.settings.notificationHour);
    el('setting-notif-hour').disabled = !state.settings.notificationsEnabled;
    el('setting-auto-update').checked = state.settings.autoCheckUpdates;
    el('btn-clear-cycles').hidden = state.items.length === 0;
    renderFxRows(state.settings.staticFxRates);
    openOverlay(el('settings-sheet'), { focusPanel: true });
  }

  function openExportSheet() {
    openOverlay(el('export-sheet'), { focusPanel: true });
  }

  function closeSheetById(id) {
    closeOverlay(el(id));
  }

  async function runExport(filename, content, mimeType, successMsg) {
    try {
      await triggerDownload(filename, content, mimeType);
      showToast(successMsg);
    } catch (err) {
      if (!/cancel/i.test(err?.message)) {
        showToast(`Export failed: ${err.message}`);
      }
    }
  }

  function triggerJsonBackup() {
    const todayIso = getTodayIso();
    const state = vault.markBackup(todayIso);
    onMutate();
    runExport(
      `cadence-backup-${todayIso}.json`,
      buildJsonSnapshot(state),
      'application/json;charset=utf-8',
      `Saved JSON snapshot (${state.items.length} cycles).`
    );
  }

  function closeAllSheets() {
    closeOverlay(el('cycle-sheet'));
    closeOverlay(el('settings-sheet'));
    closeOverlay(el('export-sheet'));
  }

  el('field-unit').addEventListener('change', syncAnchorVisibility);
  el('field-anchor-last').addEventListener('change', syncAnchorVisibility);

  el('cycle-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const dueDate = el('field-due').value;
    const unit = el('field-unit').value;
    const interval = parseInt(el('field-interval').value, 10);
    const currency = el('field-currency').value;
    const costMinor = majorToMinor(el('field-cost').value, currency);

    const recurrence = { unit, interval };
    if (unit === 'months' || unit === 'years') {
      if (el('field-anchor-last').checked) {
        recurrence.anchorDay = 'last';
      } else {
        const parsedAnchor = parseInt(el('field-anchor').value, 10);
        recurrence.anchorDay = Number.isInteger(parsedAnchor)
          ? parsedAnchor
          : parseInt(dueDate.slice(8, 10), 10);
      }
    }

    try {
      vault.upsertItem({
        id: el('field-id').value || undefined,
        title: el('field-title').value.trim(),
        category: el('field-category').value,
        nextDueDate: dueDate,
        recurrence,
        costMinor,
        currency,
        billingType: el('field-billing').value,
        leadTimeDays: parseInt(el('field-lead').value, 10),
        status: el('field-status').value,
        paymentMethod: el('field-method').value.trim(),
        url: el('field-url').value.trim(),
        notes: el('field-notes').value.trim()
      });
      onMutate();
      closeOverlay(el('cycle-sheet'));
      showToast('Cycle saved.');
    } catch (err) {
      showToast(`Validation error: ${err.message}`);
    }
  });

  el('btn-delete-cycle').addEventListener('click', () => {
    const id = el('field-id').value;
    if (id) onDeleteCycle(id);
  });

  el('btn-add-fx').addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'fx-row';
    row.innerHTML = `
      <input type="text" class="input mono fx-code" maxlength="6" placeholder="JPY" required>
      <input type="number" class="input mono fx-rate" inputmode="decimal" min="0.000001" step="any" placeholder="105" required>
      <button type="button" class="btn btn-danger fx-remove" aria-label="Remove currency">&times;</button>
    `;
    el('fx-rows').appendChild(row);
  });

  el('btn-refresh-fx').addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Offline — cannot refresh FX rates.');
      return;
    }
    const base = el('setting-currency').value.trim().toUpperCase();
    const rows = [...el('fx-rows').querySelectorAll('.fx-row')];
    const codes = rows.map((r) => r.querySelector('.fx-code').value.trim().toUpperCase()).filter(Boolean);
    const btn = el('btn-refresh-fx');
    btn.disabled = true;
    try {
      const updated = await fetchLiveFxRates(base, codes);
      for (const row of rows) {
        const code = row.querySelector('.fx-code').value.trim().toUpperCase();
        if (updated[code] !== undefined) row.querySelector('.fx-rate').value = updated[code];
      }
      showToast(`Refreshed ${Object.keys(updated).length} FX rates against ${base}.`);
    } catch (err) {
      showToast(`FX refresh failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  function syncSettingsCurrencyOptions() {
    const select = el('setting-currency');
    const prev = select.value;
    const codes = [...new Set(
      [...el('fx-rows').querySelectorAll('.fx-code')]
        .map((input) => input.value.trim().toUpperCase())
        .filter(Boolean)
    )].sort();
    select.innerHTML = codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (codes.length) select.value = codes.includes(prev) ? prev : codes[0];
  }

  el('fx-rows').addEventListener('input', (e) => {
    if (e.target.classList.contains('fx-code')) syncSettingsCurrencyOptions();
  });

  el('fx-rows').addEventListener('click', (e) => {
    const removeFx = e.target.closest('.fx-remove');
    if (!removeFx) return;
    if (el('fx-rows').querySelectorAll('.fx-row').length > 1) {
      removeFx.closest('.fx-row').remove();
      syncSettingsCurrencyOptions();
    }
  });

  el('setting-notif-enabled').addEventListener('change', () => {
    el('setting-notif-hour').disabled = !el('setting-notif-enabled').checked;
  });

  el('btn-clear-cycles').addEventListener('click', () => {
    onClearCycles?.();
  });

  el('settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const staticFxRates = {};
    for (const row of el('fx-rows').querySelectorAll('.fx-row')) {
      const code = row.querySelector('.fx-code').value.trim().toUpperCase();
      const rate = Number(row.querySelector('.fx-rate').value);
      if (code) staticFxRates[code] = rate;
    }

    const baseCurrency = el('setting-currency').value.trim().toUpperCase();
    const defaultLeadDays = parseInt(el('setting-lead').value, 10);
    const operatorName = el('setting-operator').value.trim() || 'Alex Rivera';
    const rawBudget = Number(el('setting-budget').value || 0);
    const notificationsEnabled = el('setting-notif-enabled').checked;
    const notificationHour = parseInt(el('setting-notif-hour').value, 10);
    const autoCheckUpdates = el('setting-auto-update').checked;

    try {
      const nextBase = staticFxRates[baseCurrency] ? baseCurrency : Object.keys(staticFxRates)[0];
      const monthlyBudgetMinor = rawBudget > 0 ? majorToMinor(rawBudget, nextBase) : 0;
      vault.updateSettings({
        baseCurrency: nextBase,
        staticFxRates,
        defaultLeadDays,
        monthlyBudgetMinor,
        notificationsEnabled,
        notificationHour,
        autoCheckUpdates,
        operatorName,
        operatorInitials: deriveInitials(operatorName)
      });
      onMutate();
      closeOverlay(el('settings-sheet'));
      showToast(`Settings applied (${nextBase}, ${defaultLeadDays}d lead).`);
    } catch (err) {
      showToast(`Settings error: ${err.message}`);
    }
  });

  el('btn-export-ics').addEventListener('click', () => {
    closeOverlay(el('export-sheet'));
    runExport(
      `cadence-${getTodayIso()}.ics`,
      buildIcs(vault.getState()),
      'text/calendar;charset=utf-8',
      'Exported .ICS calendar alerts.'
    );
  });

  el('btn-export-csv').addEventListener('click', () => {
    closeOverlay(el('export-sheet'));
    runExport(
      `cadence-ledger-${getTodayIso()}.csv`,
      buildCsvLedger(vault.getState()),
      'text/csv;charset=utf-8',
      'Exported CSV ledger.'
    );
  });

  el('btn-export-json').addEventListener('click', () => {
    closeOverlay(el('export-sheet'));
    triggerJsonBackup();
  });

  el('btn-import-json').addEventListener('click', () => {
    closeOverlay(el('export-sheet'));
    el('import-file-input').value = '';
    el('import-file-input').click();
  });

  el('import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = vault.importSnapshot(JSON.parse(await file.text()));
      onMutate();
      showToast(`Restored ${parsed.items.length} cycles and ${parsed.logs.length} logs.`);
    } catch (err) {
      showToast(`Import rejected: ${err.message}`);
    }
  });

  el('btn-import-csv').addEventListener('click', () => {
    closeOverlay(el('export-sheet'));
    el('import-csv-input').value = '';
    el('import-csv-input').click();
  });

  el('import-csv-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const items = parseCsvItems(await file.text(), vault.getState().settings, getTodayIso());
      const count = vault.importItems(items);
      onMutate();
      showToast(`Imported ${count} cycle${count === 1 ? '' : 's'} from CSV.`);
    } catch (err) {
      showToast(`CSV import failed: ${err.message}`);
    }
  });

  return { openCycleSheet, openSettingsSheet, openExportSheet, closeSheetById, triggerJsonBackup, closeAllSheets };
}
