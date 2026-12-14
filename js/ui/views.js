import { describeRecurrence, rollForward } from '../recurrence.js';
import {
  computeCashflowForecast,
  computeMonthlyEquivalentMinor,
  computeProfileStats,
  computeTelemetry,
  evaluateItem,
  formatCountdown,
  formatFullDate,
  formatMoney,
  formatShortDate,
  isBackupStale
} from '../burn.js';
import { getInstalledVersion } from '../native.js';
import { getStaggerIndex } from './motion.js';

export const el = (id) => document.getElementById(id);
const MID = '\u2009·\u2009';
const CATEGORY_GROUPS = {
  license_bill: ['license', 'bill'],
  ops: ['maintenance', 'admin']
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cap(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function billingLabel(type) {
  if (type === 'auto_debit') return 'Auto-Debit';
  if (type === 'free_trial') return 'Free Trial';
  return 'Manual Pay';
}

export function syncChipGroup(containerId, attr, activeValue) {
  for (const chip of el(containerId).querySelectorAll(`[${attr}]`)) {
    const sel = chip.getAttribute(attr) === activeValue;
    chip.classList.toggle('is-selected', sel);
    chip.setAttribute('aria-pressed', String(sel));
  }
}

function renderRuler(containerId, activeIndex) {
  let html = '';
  for (let i = 0; i < 18; i++) {
    const cls = i === activeIndex ? 'is-active' : (i % 3 === 0 ? 'is-major' : '');
    html += `<span class="ruler-tick ${cls}" style="--tick-i:${i}"></span>`;
  }
  el(containerId).innerHTML = html;
}

export function renderHeader(state, todayIso, dangerCount) {
  el('btn-open-profile').textContent = state.settings.operatorInitials;
  el('today-stamp').textContent = `Local Radar${MID}${formatShortDate(todayIso)}${MID}${state.settings.baseCurrency}`;

  const dockBadge = el('dock-danger-badge');
  dockBadge.textContent = String(dangerCount);
  dockBadge.hidden = dangerCount === 0;
}

export function renderTelemetry(state, telemetry) {
  const base = state.settings.baseCurrency;
  const dangerCount = telemetry.dangerItems.length;

  const budget = state.settings.monthlyBudgetMinor || 0;
  el('metric-monthly-burn').textContent = formatMoney(telemetry.monthlyBurnMinor, base);
  if (budget > 0) {
    const pct = Math.round((telemetry.monthlyBurnMinor / budget) * 100);
    el('metric-active-count').textContent = `${telemetry.activeCount} active${MID}${pct}% of cap`;
  } else {
    el('metric-active-count').textContent = `${telemetry.activeCount} active cycle${telemetry.activeCount === 1 ? '' : 's'}`;
  }
  el('card-burn-kpi').classList.toggle('is-over-budget', budget > 0 && telemetry.monthlyBurnMinor > budget);
  el('metric-annual-burn').textContent = formatMoney(telemetry.annualBurnMinor, base);
  el('metric-remaining-month').textContent = formatMoney(telemetry.remainingMonthMinor, base);
  el('metric-remaining-hint').textContent = `${telemetry.remainingMonthCount} due this month`;
  el('metric-danger-count').textContent = String(dangerCount);
  el('danger-count-pill').textContent = String(dangerCount);
  el('card-danger-kpi').classList.toggle('is-error', dangerCount > 0);
}

export function renderDangerZone(state, dangerItems) {
  const container = el('danger-list');
  if (dangerItems.length === 0) {
    container.innerHTML = `<div class="empty-box" role="status">All clear — no commitments inside your ${state.settings.defaultLeadDays}-day radar window.</div>`;
    return;
  }

  const base = state.settings.baseCurrency;
  container.innerHTML = dangerItems.map(({ item, deltaDays, monthlyEqMinor }, idx) => {
    const isOverdue = deltaDays < 0;
    const isTrial = item.billingType === 'free_trial';
    const cardCls = isOverdue ? 'is-overdue' : (isTrial ? 'is-trial' : '');
    const badgeCls = isOverdue ? 'is-overdue' : (isTrial ? 'is-trial' : 'is-soon');
    const actionLabel = item.billingType === 'manual_pay' ? 'Mark Paid' : 'Roll Forward';
    const duePrefix = isTrial ? 'Renews ' : 'Due ';

    return `
      <article class="action-card motion-item ${cardCls}" style="--stagger-i:${getStaggerIndex(idx)}">
        <div class="action-card-body" role="button" tabindex="0" data-detail-id="${escapeHtml(item.id)}">
          <div class="action-card-top">
            <div>
              <h3 class="card-title">${escapeHtml(item.title)}</h3>
              <p class="card-sub">${escapeHtml(cap(item.category))}${MID}${billingLabel(item.billingType)}</p>
            </div>
            <span class="status-badge mono ${badgeCls}">${escapeHtml(formatCountdown(deltaDays))}</span>
          </div>
          <div class="action-card-mid">
            <p class="action-card-cost mono">${escapeHtml(formatMoney(monthlyEqMinor, base))} / mo</p>
            <p class="action-card-due mono">${duePrefix}${escapeHtml(formatShortDate(item.nextDueDate))}</p>
          </div>
        </div>
        <footer class="action-card-foot">
          <button type="button" class="btn btn-secondary" data-edit-id="${escapeHtml(item.id)}">Edit</button>
          <button type="button" class="btn btn-primary" data-roll-id="${escapeHtml(item.id)}">${actionLabel}</button>
        </footer>
      </article>
    `;
  }).join('');
}

export function renderSchedule(state, ui, dangerIds, { animate = true } = {}) {
  const query = el('schedule-search').value.trim().toLowerCase();
  const base = state.settings.baseCurrency;

  const pool = ui.activeTab === 'schedule'
    ? state.items
    : state.items.filter((i) => i.status === 'active' && !dangerIds.has(i.id));

  const filtered = pool
    .filter((item) => {
      if (ui.activeTab === 'schedule' && ui.activeStatusFilter !== 'all' && item.status !== ui.activeStatusFilter) {
        return false;
      }
      if (ui.activeCatFilter !== 'all') {
        const group = CATEGORY_GROUPS[ui.activeCatFilter];
        if (group ? !group.includes(item.category) : item.category !== ui.activeCatFilter) return false;
      }
      if (ui.activeBillingFilter && ui.activeBillingFilter !== 'all' && item.billingType !== ui.activeBillingFilter) {
        return false;
      }
      if (query) {
        const hay = `${item.title} ${item.category} ${item.currency} ${item.billingType} ${item.paymentMethod || ''} ${item.notes || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (ui.scheduleSort === 'name') return a.title.localeCompare(b.title);
      if (ui.scheduleSort === 'cost_desc') {
        const ma = a.status === 'active' ? computeMonthlyEquivalentMinor(a, state.settings) : -1;
        const mb = b.status === 'active' ? computeMonthlyEquivalentMinor(b, state.settings) : -1;
        return mb - ma || a.nextDueDate.localeCompare(b.nextDueDate);
      }
      return a.nextDueDate.localeCompare(b.nextDueDate);
    });

  el('schedule-count-pill').textContent = String(filtered.length);
  const container = el('schedule-list');

  if (filtered.length === 0) {
    const hasFilter = Boolean(query)
      || ui.activeCatFilter !== 'all'
      || (ui.activeBillingFilter && ui.activeBillingFilter !== 'all')
      || (ui.activeTab === 'schedule' && ui.activeStatusFilter !== 'all');
    container.innerHTML = hasFilter
      ? '<div class="empty-box empty-box-actions" role="status"><span>No commitments match the current filter.</span><button type="button" class="btn btn-secondary" data-reset-filters="true">Reset</button></div>'
      : '<div class="empty-box" role="status">No commitments scheduled yet.</div>';
    return;
  }

  container.innerHTML = filtered.map((item, idx) => {
    const monthlyEqMinor = item.status === 'active'
      ? computeMonthlyEquivalentMinor(item, state.settings)
      : 0;
    const mutedCls = item.status !== 'active' ? 'is-muted' : '';
    const statusSuffix = item.status !== 'active' ? `${MID}${cap(item.status)}` : '';
    const motionCls = animate ? 'motion-item' : '';
    const staggerAttr = animate ? ` style="--stagger-i:${getStaggerIndex(idx)}"` : '';
    return `
      <div role="button" tabindex="0" class="schedule-card ${motionCls} ${mutedCls}"${staggerAttr} data-detail-id="${escapeHtml(item.id)}">
        <div class="min-w-0">
          <h3 class="card-title">${escapeHtml(item.title)}</h3>
          <p class="card-sub">${escapeHtml(cap(item.category))}${MID}${escapeHtml(describeRecurrence(item.recurrence))}${MID}${escapeHtml(formatShortDate(item.nextDueDate))}${escapeHtml(statusSuffix)}</p>
        </div>
        <div class="schedule-card-right">
          <div>
            <p class="action-card-cost mono">${item.status === 'active' ? escapeHtml(formatMoney(monthlyEqMinor, base)) : '—'}</p>
            <p class="card-sub mono">${item.status === 'active' ? '/mo eq.' : escapeHtml(item.status)}</p>
          </div>
          <svg class="icon icon-sm text-muted" aria-hidden="true" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"></polyline></svg>
        </div>
      </div>
    `;
  }).join('');
}

export function renderLogs(state) {
  const recent = state.logs.slice(0, 30);
  el('log-count-pill').textContent = String(state.logs.length);
  const container = el('log-list');

  if (recent.length === 0) {
    container.innerHTML = '<div class="empty-box" role="status">No roll-forwards recorded yet.</div>';
    return;
  }

  const byId = new Map(state.items.map((i) => [i.id, i]));
  container.innerHTML = recent.map((log, idx) => {
    const item = byId.get(log.itemId);
    const title = item ? item.title : log.itemId;
    const currency = item ? item.currency : state.settings.baseCurrency;
    return `
      <div class="log-card motion-item" style="--stagger-i:${getStaggerIndex(idx)}">
        <div class="min-w-0">
          <p class="card-title">${escapeHtml(title)}</p>
          <p class="card-sub mono">${escapeHtml(formatShortDate(log.previousDueDate))} &rarr; ${escapeHtml(formatShortDate(log.newDueDate))}${MID}${escapeHtml(formatMoney(log.actualPaidMinor, currency))}</p>
        </div>
        <div class="log-card-right">
          <span class="card-sub mono">${escapeHtml(formatShortDate(log.completedDate))}</span>
          <button type="button" class="btn btn-secondary" data-undo-log="${escapeHtml(log.logId)}">Undo</button>
        </div>
      </div>
    `;
  }).join('');
}

export function renderProfile(state, ui, todayIso) {
  const stats = computeProfileStats(state);
  const base = state.settings.baseCurrency;

  el('profile-avatar').textContent = state.settings.operatorInitials;
  el('profile-name').textContent = state.settings.operatorName;
  el('profile-sub').textContent = `Local Radar Operator${MID}${base} Vault`;

  const tags = [
    `${state.settings.defaultLeadDays}d Lead`,
    `${stats.autoDebitPct}% Auto-Debit`,
    `${state.logs.length} Roll Logs`
  ];
  const presentCats = [...new Set(state.items.filter((i) => i.status === 'active').map((i) => cap(i.category)))].slice(0, 3);
  el('profile-tags').innerHTML = [...presentCats, ...tags]
    .map((t) => `<span class="profile-tag">${escapeHtml(t)}</span>`)
    .join('');

  el('profile-monthly-burn').textContent = formatMoney(stats.totalMonthlyMinor, base);
  el('profile-active-cycles').textContent = `${stats.activeCount} Active Cycle${stats.activeCount === 1 ? '' : 's'}`;
  el('profile-trial-exposure').textContent = formatMoney(stats.trialExposureMinor, base);
  el('profile-autodebit-pct').textContent = `${stats.autoDebitPct}% Auto-Debit`;

  const burnTick = Math.min(17, Math.max(1, Math.round((stats.activeCount / 10) * 16)));
  const autoTick = Math.min(17, Math.max(0, Math.round((stats.autoDebitPct / 100) * 17)));
  renderRuler('ruler-burn', burnTick);
  renderRuler('ruler-trials', autoTick);

  const mult = ui.profileAnnualMode ? 12 : 1;
  const suffix = ui.profileAnnualMode ? '/ yr' : '/ mo';
  const backupLabel = state.settings.lastBackupDate
    ? `Last backup ${formatShortDate(state.settings.lastBackupDate)}${MID}${state.items.length} cycles`
    : `No backup yet${MID}${state.items.length} cycles`;

  const rows = [
    {
      id: 'subscription',
      label: 'Subscription Burn',
      val: `${formatMoney(stats.subscriptionMonthlyMinor * mult, base)} ${suffix}${MID}${stats.subscriptionPct}%`,
      icon: '<rect x="2" y="7" width="20" height="14" rx="2"></rect><path d="M16 3H8"></path>'
    },
    {
      id: 'license_bill',
      label: 'License & Bill Burn',
      val: `${formatMoney(stats.licenseBillMonthlyMinor * mult, base)} ${suffix}${MID}${stats.licenseBillPct}%`,
      icon: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>'
    },
    {
      id: 'ops',
      label: 'Maintenance & Admin',
      val: `${formatMoney(stats.opsMonthlyMinor * mult, base)} ${suffix}${MID}${stats.opsPct}%`,
      icon: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline>'
    },
    {
      id: 'vault',
      label: 'Local Vault Snapshot',
      val: backupLabel,
      icon: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline>'
    },
    {
      id: 'update',
      label: 'App Build & Updates',
      val: `${getInstalledVersion().version}${MID}Tap to check`,
      icon: '<polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>'
    }
  ];

  el('profile-detail-rows').innerHTML = rows.map((r, idx) => {
    const actionAttr = r.id === 'vault'
      ? 'data-backup-vault="true"'
      : (r.id === 'update' ? 'data-check-update="true"' : `data-profile-cat="${r.id}"`);
    let actionIcon = '<polyline points="9 18 15 12 9 6"></polyline>';
    if (r.id === 'vault') {
      actionIcon = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>';
    } else if (r.id === 'update') {
      actionIcon = '<polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>';
    }
    return `
    <div class="detail-info-row motion-item" style="--stagger-i:${getStaggerIndex(idx)}">
      <div class="detail-info-left">
        <div class="detail-info-icon">
          <svg class="icon icon-sm" aria-hidden="true" viewBox="0 0 24 24">${r.icon}</svg>
        </div>
        <div class="min-w-0">
          <p class="detail-info-label">${escapeHtml(r.label)}</p>
          <p class="detail-info-val mono">${escapeHtml(r.val)}</p>
        </div>
      </div>
      <button type="button" class="copper-icon-btn" ${actionAttr} aria-label="Action for ${escapeHtml(r.label)}">
        <svg class="icon icon-sm" aria-hidden="true" viewBox="0 0 24 24">${actionIcon}</svg>
      </button>
    </div>
  `;
  }).join('');

  const methodsEl = el('profile-methods');
  if (stats.byPaymentMethod.length > 0) {
    methodsEl.hidden = false;
    methodsEl.innerHTML = `<h4 class="profile-sub-title">By Payment Method</h4>` +
      stats.byPaymentMethod.map((m) => `
        <div class="method-row">
          <span>${escapeHtml(m.method)} (${m.count})</span>
          <span class="mono">${escapeHtml(formatMoney(m.monthlyMinor * mult, base))} ${suffix}</span>
        </div>
      `).join('');
  } else {
    methodsEl.hidden = true;
    methodsEl.innerHTML = '';
  }

  const forecastEl = el('profile-forecast');
  const forecast = computeCashflowForecast(state, todayIso, 12);
  const maxMinor = Math.max(1, ...forecast.map((b) => b.totalMinor));
  if (stats.activeCount > 0) {
    forecastEl.hidden = false;
    forecastEl.innerHTML = `<h4 class="profile-sub-title">12-Month Cashflow</h4><div class="forecast-bars">` +
      forecast.map((b) => {
        const h = b.totalMinor > 0 ? Math.max(8, Math.round((b.totalMinor / maxMinor) * 100)) : 2;
        const tip = `${b.ym}: ${formatMoney(b.totalMinor, base)} (${b.count})`;
        return `<div class="forecast-col" title="${escapeHtml(tip)}"><div class="forecast-bar-track"><span class="forecast-bar" style="height:${h}%"></span></div><span class="forecast-lbl mono">${escapeHtml(b.label)}</span></div>`;
      }).join('') + `</div>`;
  } else {
    forecastEl.hidden = true;
    forecastEl.innerHTML = '';
  }
}

export function renderDetailView(state, activeDetailId, todayIso, onMissing) {
  if (!activeDetailId) return;
  const item = state.items.find((i) => i.id === activeDetailId);
  if (!item) {
    onMissing();
    return;
  }

  const base = state.settings.baseCurrency;
  const { baseMinor, monthlyEqMinor, deltaDays, inDangerZone } = evaluateItem(item, state.settings, todayIso);
  const nextCycleDate = rollForward(item.nextDueDate, item.recurrence);
  const isPaused = item.status === 'paused';

  el('detail-title').textContent = item.title;
  el('detail-subtitle').textContent = `${cap(item.category)}${MID}${billingLabel(item.billingType)}`;
  el('detail-cost').textContent = formatMoney(item.costMinor, item.currency);

  el('detail-mo-eq').textContent = item.currency !== base
    ? `${formatMoney(monthlyEqMinor, base)} / mo eq. (~${formatMoney(baseMinor, base)})`
    : `${formatMoney(monthlyEqMinor, base)} / mo eq.`;

  el('detail-badge').textContent = isPaused
    ? 'Paused'
    : (inDangerZone ? formatCountdown(deltaDays) : 'On track');

  let alertCopy;
  if (isPaused) {
    alertCopy = 'Cycle is paused — radar alerts muted until resumed.';
  } else if (item.billingType === 'free_trial') {
    alertCopy = `Free trial cutoff on ${formatShortDate(item.nextDueDate)}. Cancel or confirm before charge.`;
  } else if (deltaDays < 0) {
    alertCopy = `Overdue by ${Math.abs(deltaDays)} day${Math.abs(deltaDays) === 1 ? '' : 's'}. Mark paid to advance.`;
  } else {
    alertCopy = `Next scheduled cycle on ${formatShortDate(item.nextDueDate)} (${item.leadTimeDays}d lead alert).`;
  }
  el('detail-alert-copy').textContent = alertCopy;

  el('detail-due').textContent = formatFullDate(item.nextDueDate);
  el('btn-detail-roll-label').textContent = `${item.billingType === 'manual_pay' ? 'Mark Paid' : 'Roll Forward'} → ${formatShortDate(nextCycleDate)}`;
  el('btn-detail-pause-label').textContent = isPaused ? 'Resume Cycle' : 'Pause Cycle';

  el('detail-cadence').textContent = describeRecurrence(item.recurrence);
  el('detail-anchor').textContent = (item.recurrence.unit === 'months' || item.recurrence.unit === 'years')
    ? (item.recurrence.anchorDay === 'last' ? 'Anchored to month-end' : `Anchor day ${item.recurrence.anchorDay}`)
    : 'Fixed interval step';

  el('detail-annual').textContent = `${formatMoney(monthlyEqMinor * 12, base)} / yr`;
  el('detail-lead').textContent = `${item.leadTimeDays} days`;

  const statusEl = el('detail-status');
  statusEl.textContent = cap(item.status);
  statusEl.className = `detail-stat-val mono ${item.status === 'active' ? 'text-success' : 'text-tertiary'}`;
  el('detail-status-sub').textContent = item.status === 'active' ? 'Tracked on radar' : 'Excluded from burn';
  el('detail-actual-paid').value = '';

  const metaEl = el('detail-meta-box');
  const metaParts = [];
  if (item.paymentMethod) {
    metaParts.push(`<p class="detail-meta-line"><strong>Method:</strong> ${escapeHtml(item.paymentMethod)}</p>`);
  }
  if (item.url) {
    metaParts.push(`<p class="detail-meta-line"><a class="detail-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open billing / cancel link &nearr;</a></p>`);
  }
  if (item.notes) {
    metaParts.push(`<p class="detail-meta-line">${escapeHtml(item.notes)}</p>`);
  }
  metaEl.hidden = metaParts.length === 0;
  metaEl.innerHTML = metaParts.join('');

  const itemLogs = state.logs.filter((l) => l.itemId === item.id);
  el('detail-activity-count').textContent = String(itemLogs.length);
  el('detail-history').innerHTML = itemLogs.length
    ? itemLogs.map((log) => `
        <div class="log-card">
          <div>
            <p class="card-sub mono text-on-surface">${escapeHtml(formatShortDate(log.previousDueDate))} &rarr; ${escapeHtml(formatShortDate(log.newDueDate))}</p>
            <p class="card-sub mono">${escapeHtml(formatMoney(log.actualPaidMinor, item.currency))} on ${escapeHtml(formatShortDate(log.completedDate))}</p>
          </div>
          <button type="button" class="btn btn-secondary" data-undo-log="${escapeHtml(log.logId)}">Undo</button>
        </div>
      `).join('')
    : '<div class="empty-box" role="status">No roll-forwards recorded yet for this cycle.</div>';
}

export function renderActiveView(state, ui, todayIso, onDetailMissing) {
  const telemetry = computeTelemetry(state, todayIso);
  const dangerIds = new Set(telemetry.dangerItems.map((d) => d.item.id));

  renderHeader(state, todayIso, telemetry.dangerItems.length);

  if (ui.activeTab === 'radar') {
    const stale = state.items.length > 0 && isBackupStale(state.settings.lastBackupDate, todayIso);
    const nudge = el('backup-nudge');
    nudge.hidden = !stale;
    if (stale) {
      el('backup-nudge-msg').textContent = state.settings.lastBackupDate
        ? `Last backup ${formatShortDate(state.settings.lastBackupDate)} (30+ days ago).`
        : 'No vault backup yet.';
    }
    renderTelemetry(state, telemetry);
    renderDangerZone(state, telemetry.dangerItems);
    renderSchedule(state, ui, dangerIds);
  } else if (ui.activeTab === 'schedule') {
    renderSchedule(state, ui, dangerIds);
  } else if (ui.activeTab === 'log') {
    renderLogs(state);
  } else if (ui.activeTab === 'profile') {
    renderProfile(state, ui, todayIso);
  }

  renderDetailView(state, ui.activeDetailId, todayIso, onDetailMissing);
  return { telemetry, dangerIds };
}
