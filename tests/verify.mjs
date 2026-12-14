import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dateDiffDays, rollForward } from '../js/recurrence.js';
import {
  computeCashflowForecast,
  computeMonthlyEquivalentMinor,
  computeProfileStats,
  computeTelemetry,
  evaluateItem,
  fetchLiveFxRates,
  formatFullDate,
  formatShortDate,
  isBackupStale,
  majorToMinor,
  toBaseMinor
} from '../js/burn.js';
import {
  completeItem,
  createSeedState,
  createVault,
  loadState,
  markBackup,
  togglePauseItem,
  undoLog,
  validateState
} from '../js/store.js';
import { buildCsvLedger, buildIcs, parseCsvItems } from '../js/export.js';
import {
  buildDangerNotifications,
  checkForReleaseUpdate,
  extractBuildNumber,
  isNewerVersion
} from '../js/native.js';
import {
  STAGGER_CAP,
  closeOverlay,
  getStaggerIndex,
  getTabDirection,
  openOverlay
} from '../js/ui/motion.js';

// 1. Anchor-Day Snap Rule (no month-end drift)
const monthly31 = { unit: 'months', interval: 1, anchorDay: 31 };
assert.equal(rollForward('2026-01-31', monthly31), '2026-02-28');
assert.equal(rollForward('2026-02-28', monthly31), '2026-03-31');
assert.equal(rollForward('2024-01-31', monthly31), '2024-02-29'); // leap year
assert.equal(rollForward('2024-02-29', monthly31), '2024-03-31');

const monthlyLast = { unit: 'months', interval: 1, anchorDay: 'last' };
assert.equal(rollForward('2026-01-31', monthlyLast), '2026-02-28');
assert.equal(rollForward('2026-03-31', monthlyLast), '2026-04-30');

assert.equal(rollForward('2026-12-20', { unit: 'days', interval: 14 }), '2027-01-03');
assert.equal(rollForward('2026-12-12', { unit: 'weeks', interval: 2 }), '2026-12-26');
assert.equal(rollForward('2024-02-29', { unit: 'years', interval: 1, anchorDay: 29 }), '2025-02-28');

assert.equal(dateDiffDays('2026-12-12', '2026-12-18'), 6);
assert.equal(dateDiffDays('2026-12-12', '2026-12-10'), -2);
assert.equal(dateDiffDays('2026-12-12', '2026-12-12'), 0);

// 2. Integer minor-unit math, FX, and date formatting
assert.equal(majorToMinor(20, 'USD'), 2000);
assert.equal(majorToMinor(85000, 'IDR'), 85000);
assert.equal(formatShortDate('2026-12-18'), 'Dec 18');
assert.equal(formatFullDate('2026-12-18'), 'Dec 18, 2026');

const fx = { IDR: 1, USD: 16200 };
assert.equal(toBaseMinor(2000, 'USD', 'IDR', fx), 324000);
assert.equal(toBaseMinor(85000, 'IDR', 'IDR', fx), 85000);
assert.equal(toBaseMinor(162000, 'IDR', 'USD', fx), 1000);

const seed = createSeedState('2026-12-12');
seed.items = seed.items.slice(0, 2);
const telemetry = computeTelemetry(seed, '2026-12-12');
assert.equal(telemetry.monthlyBurnMinor, 366500);
assert.equal(telemetry.annualBurnMinor, 366500 * 12);
assert.equal(telemetry.remainingMonthMinor, 324000);
assert.equal(telemetry.remainingMonthCount, 1);
assert.equal(telemetry.dangerItems.length, 1);

const weeklyItem = { costMinor: 1000, currency: 'USD', recurrence: { unit: 'weeks', interval: 1 } };
assert.equal(computeMonthlyEquivalentMinor(weeklyItem, { baseCurrency: 'USD', staticFxRates: fx }), Math.round(1000 * (52 / 12)));

// 3. Profile stats breakdown & pause toggle
const stats = computeProfileStats(seed);
assert.equal(stats.subscriptionMonthlyMinor, 324000);
assert.equal(stats.opsMonthlyMinor, 42500);
assert.equal(stats.autoDebitPct, 50);

const { state: pausedState, nextStatus } = togglePauseItem(seed, 'cyc_01');
assert.equal(nextStatus, 'paused');
assert.equal(computeTelemetry(pausedState, '2026-12-12').activeCount, 1);

const backedUp = markBackup(seed, '2026-12-13');
assert.equal(backedUp.settings.lastBackupDate, '2026-12-13');

// 4. 1-Click Roll-Forward & Undo
const { state: rolled, log } = completeItem(seed, 'cyc_01', '2026-12-12');
assert.equal(rolled.items.find((i) => i.id === 'cyc_01').nextDueDate, '2027-01-18');
const reverted = undoLog(rolled, log.logId);
assert.equal(reverted.items.find((i) => i.id === 'cyc_01').nextDueDate, '2026-12-18');

// 5. Backward-compatible schema validation (without optional profile fields)
const legacyPayload = {
  schemaVersion: '1.0.0',
  settings: { baseCurrency: 'IDR', staticFxRates: { IDR: 1, USD: 16200 }, defaultLeadDays: 7 },
  items: seed.items,
  logs: seed.logs
};
const validatedLegacy = validateState(legacyPayload);
assert.equal(validatedLegacy.settings.operatorName, 'Alex Rivera');
assert.throws(() => validateState({ settings: {}, items: [], logs: [] }), /baseCurrency/);
assert.throws(() => validateState({
  ...seed,
  items: [{ ...seed.items[0], nextDueDate: '2026-02-30' }]
}), /nextDueDate/);

// 6. ICS (full + single-item) & CSV exports
const icsAll = buildIcs(seed, new Date('2026-12-12T00:00:00Z'));
assert.ok(icsAll.includes('DTSTART;VALUE=DATE:20261218\r\n'));
assert.ok(icsAll.includes('TRIGGER:-P7D\r\n'));

const icsSingle = buildIcs(seed, new Date('2026-12-12T00:00:00Z'), 'cyc_02');
assert.ok(icsSingle.includes('UID:cyc_02@cadence.local'));
assert.ok(!icsSingle.includes('UID:cyc_01@cadence.local'));

const csv = buildCsvLedger(seed);
assert.ok(csv.includes('Vercel Pro Hosting'));
assert.ok(csv.includes('cycle_log'));

// 7. Deepened evaluateItem & createVault with in-memory storage adapter
const evalResult = evaluateItem(seed.items[0], seed.settings, '2026-12-12');
assert.equal(evalResult.baseMinor, 324000);
assert.equal(evalResult.monthlyEqMinor, 324000);
assert.equal(evalResult.deltaDays, 6);
assert.equal(evalResult.inDangerZone, true);

const memStore = new Map();
const memStorage = {
  getItem: (k) => memStore.get(k) ?? null,
  setItem: (k, v) => memStore.set(k, v)
};
const vault = createVault(memStorage);
const initialCount = vault.getState().items.length;
const delRes = vault.deleteItem('cyc_01');
assert.equal(vault.getState().items.length, initialCount - 1);
assert.equal(vault.undo(delRes.undoToken), true);
assert.equal(vault.getState().items.length, initialCount);

// Stale undo token must not clobber newer mutations
const pauseRes = vault.togglePauseItem('cyc_01');
vault.markBackup('2026-12-13');
assert.equal(vault.undo(pauseRes.undoToken), false);
assert.equal(vault.getState().items.find((i) => i.id === 'cyc_01').status, 'paused');

// 8. Version comparison, update check, and local notification schedule
assert.equal(extractBuildNumber('Latest (build-14)'), 14);
assert.equal(extractBuildNumber('v1.0.0'), null);
assert.equal(isNewerVersion('build-2', 'build-3'), true);
assert.equal(isNewerVersion('build-3', 'build-3'), false);
assert.equal(isNewerVersion('build-5', 'v1.0.0', 5, 1), false);
assert.equal(isNewerVersion('v1.0.0', 'v1.0.1'), true);
assert.equal(isNewerVersion('v1.1.0', 'v1.0.9'), false);

const mockFetch = async () => ({
  ok: true,
  json: async () => ({
    tag_name: 'latest',
    name: 'Latest (build-7)',
    body: 'Automated Android APK build (`build-7`).',
    assets: [{ name: 'cadence.apk', browser_download_url: 'https://example.com/cadence.apk' }]
  })
});
const up = await checkForReleaseUpdate('v1.0.0', 2, mockFetch);
assert.equal(up.hasUpdate, true);
assert.equal(up.remoteVer, 'build-7');
assert.equal(up.apkUrl, 'https://example.com/cadence.apk');
const upSame = await checkForReleaseUpdate('build-7', 7, mockFetch);
assert.equal(upSame.hasUpdate, false);

const notifNow = new Date(2026, 11, 10, 8, 0, 0); // 2026-12-10 08:00 local
const notifState = {
  items: [
    { id: 'future_lead', title: 'Future Lead', nextDueDate: '2026-12-20', leadTimeDays: 5, costMinor: 1000, currency: 'USD', billingType: 'auto_debit', status: 'active' },
    { id: 'urgent_due', title: 'Urgent Due', nextDueDate: '2026-12-12', leadTimeDays: 5, costMinor: 500, currency: 'USD', billingType: 'free_trial', status: 'active' },
    { id: 'paused_item', title: 'Paused', nextDueDate: '2026-12-20', leadTimeDays: 5, costMinor: 1000, currency: 'USD', billingType: 'auto_debit', status: 'paused' },
    { id: 'past_item', title: 'Past', nextDueDate: '2026-12-09', leadTimeDays: 2, costMinor: 1000, currency: 'USD', billingType: 'manual_pay', status: 'active' }
  ]
};
const notifs = buildDangerNotifications(notifState, notifNow);
assert.equal(notifs.length, 2);
assert.equal(notifs[0].schedule.at.getDate(), 15); // 2026-12-20 minus 5d
assert.equal(notifs[0].schedule.at.getHours(), 9);
assert.equal(notifs[1].schedule.at.getDate(), 12); // lead date passed -> due date
assert.ok(notifs[1].body.includes('Trial cutoff'));

// 9. Motion choreography helpers, rapid overlay race safety & compositor CSS discipline
assert.equal(getTabDirection('radar', 'schedule'), 'forward');
assert.equal(getTabDirection('schedule', 'radar'), 'back');
assert.equal(getTabDirection('radar', 'radar'), 'lift');
assert.equal(getTabDirection(null, 'radar'), 'lift');

assert.equal(getStaggerIndex(0), 0);
assert.equal(getStaggerIndex(3), 3);
assert.equal(getStaggerIndex(25), STAGGER_CAP);
assert.equal(getStaggerIndex(-2), 0);

const classes = new Set();
const attrs = new Map();
const listeners = new Map();
const fakeOverlay = {
  hidden: true,
  offsetWidth: 0,
  classList: {
    add: (c) => classes.add(c),
    remove: (c) => classes.delete(c),
    contains: (c) => classes.has(c)
  },
  setAttribute: (k, v) => attrs.set(k, v),
  addEventListener: (ev, fn) => listeners.set(ev, fn),
  removeEventListener: (ev, fn) => {
    if (listeners.get(ev) === fn) listeners.delete(ev);
  }
};

openOverlay(fakeOverlay);
assert.equal(fakeOverlay.hidden, false);
assert.equal(fakeOverlay.classList.contains('is-open'), true);
assert.equal(attrs.get('aria-hidden'), 'false');

closeOverlay(fakeOverlay, { durationMs: 180 });
assert.equal(fakeOverlay.classList.contains('is-open'), false);
assert.equal(attrs.get('aria-hidden'), 'true');

// Rapid re-open before close timer finishes must cancel stale close
openOverlay(fakeOverlay);
await new Promise((r) => setTimeout(r, 260));
assert.equal(fakeOverlay.hidden, false);
assert.equal(fakeOverlay.classList.contains('is-open'), true);

// Clean close completes after transition duration
closeOverlay(fakeOverlay, { durationMs: 60 });
await new Promise((r) => setTimeout(r, 140));
assert.equal(fakeOverlay.hidden, true);

const tokensCss = readFileSync(new URL('../css/tokens.css', import.meta.url), 'utf8');
for (const token of ['--ease-premium', '--ease-taut', '--ease-exit', '--dur-micro', '--dur-sheet', '--stagger-step']) {
  assert.ok(tokensCss.includes(token), `Missing motion token: ${token}`);
}

const layoutCss = readFileSync(new URL('../css/layout.css', import.meta.url), 'utf8');
assert.ok(layoutCss.includes('@media (prefers-reduced-motion: reduce)'));
const keyframeBlocks = layoutCss.match(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\}\s*\}/g) || [];
assert.ok(keyframeBlocks.length >= 6);
for (const block of keyframeBlocks) {
  assert.equal(/\b(width|height|top|left|right|bottom|margin|padding)\s*:/.test(block), false, `Keyframe animates layout property: ${block}`);
}

// 10. Accessibility & frontend UI engineering invariants
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.match(indexHtml, /id="detail-view"[^>]*\binert\b/);
assert.equal(/\sstyle="/.test(indexHtml), false, 'index.html should not contain inline style attributes');

const viewsJs = readFileSync(new URL('../js/ui/views.js', import.meta.url), 'utf8');
for (const svgTag of [...indexHtml.matchAll(/<svg\b[^>]*>/g), ...viewsJs.matchAll(/<svg\b[^>]*>/g)]) {
  assert.ok(svgTag[0].includes('aria-hidden="true"'), `Decorative SVG missing aria-hidden="true": ${svgTag[0]}`);
}
assert.ok(layoutCss.includes(':focus-visible'));
assert.equal(/line-height:\s*\d+px/.test(layoutCss), false, 'layout.css should use unitless line-height');
assert.ok(layoutCss.includes('-moz-osx-font-smoothing: grayscale'));
assert.ok(layoutCss.includes('::selection'));
assert.equal(/\.\.\./.test(indexHtml), false, 'index.html should use &hellip; instead of ...');

const appJs = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
assert.ok(appJs.includes('overlay.inert = true') && appJs.includes('overlay.inert = false'));
assert.ok(appJs.includes('[role="button"][data-detail-id]'));

// 11. Audit hardening: corrupt backup, undoLog guard, monthly telemetry, dup IDs, CSV/ICS escaping
const corruptStore = new Map([['cadence_state_v1', '{broken json']]);
let corruptTriggered = false;
const recovered = loadState({
  getItem: (k) => corruptStore.get(k) ?? null,
  setItem: (k, v) => corruptStore.set(k, v)
}, () => { corruptTriggered = true; });
assert.equal(corruptTriggered, true);
assert.equal(corruptStore.get('cadence_state_v1_corrupt_backup'), '{broken json');
assert.ok(recovered.items.length >= 1);

const roll1 = completeItem(seed, 'cyc_01', '2026-12-12');
const roll2 = completeItem(roll1.state, 'cyc_01', '2027-01-18');
const afterOldUndo = undoLog(roll2.state, roll1.log.logId);
assert.equal(afterOldUndo.items.find((i) => i.id === 'cyc_01').nextDueDate, '2027-02-18');
assert.equal(afterOldUndo.logs.some((l) => l.logId === roll1.log.logId), false);

const multiTelemetryState = {
  ...seed,
  items: [
    { id: 'w1', title: 'Weekly', category: 'bill', nextDueDate: '2026-12-14', recurrence: { unit: 'weeks', interval: 1 }, costMinor: 1000, currency: 'USD', billingType: 'manual_pay', leadTimeDays: 3, status: 'active' },
    { id: 'o1', title: 'Overdue Mo', category: 'bill', nextDueDate: '2026-11-28', recurrence: { unit: 'months', interval: 1, anchorDay: 28 }, costMinor: 500, currency: 'USD', billingType: 'manual_pay', leadTimeDays: 3, status: 'active' }
  ]
};
const multiTelemetry = computeTelemetry(multiTelemetryState, '2026-12-12');
assert.equal(multiTelemetry.remainingMonthCount, 5); // 3 weekly (Dec 14,21,28) + 2 monthly (Nov 28 overdue + Dec 28)
assert.equal(multiTelemetry.remainingMonthMinor, (3 * 10 + 2 * 5) * 16200);

assert.throws(() => validateState({
  ...seed,
  items: [seed.items[0], { ...seed.items[0], title: 'Dup' }]
}), /Duplicate item id/);

const escapeState = {
  ...seed,
  items: [
    { ...seed.items[0], id: 'esc_1', title: '=CMD("x")' },
    { ...seed.items[1], id: 'esc_2', title: '\t+1,foo;bar' }
  ],
  logs: []
};
const escapedCsv = buildCsvLedger(escapeState);
assert.ok(escapedCsv.includes("'=CMD"));
assert.ok(escapedCsv.includes("'\t+1"));
const escapedIcs = buildIcs(escapeState, new Date('2026-12-12T00:00:00Z'));
assert.ok(escapedIcs.includes('\\,foo\\;bar'));

// 12. New settings defaults, alert mute/hour, and clearAllItems undo
assert.equal(validatedLegacy.settings.monthlyBudgetMinor, 0);
assert.equal(validatedLegacy.settings.notificationsEnabled, true);
assert.equal(validatedLegacy.settings.notificationHour, 9);
assert.equal(validatedLegacy.settings.autoCheckUpdates, true);

const mutedNotifs = buildDangerNotifications({
  ...notifState,
  settings: { notificationsEnabled: false, notificationHour: 20 }
}, notifNow);
assert.equal(mutedNotifs.length, 0);

const customHourNotifs = buildDangerNotifications({
  ...notifState,
  settings: { notificationsEnabled: true, notificationHour: 20 }
}, notifNow);
assert.equal(customHourNotifs[0].schedule.at.getHours(), 20);

const clearRes = vault.clearAllItems();
assert.equal(clearRes.count, initialCount);
assert.equal(vault.getState().items.length, 0);
assert.equal(vault.undo(clearRes.undoToken), true);
assert.equal(vault.getState().items.length, initialCount);

// 13. Item meta (paymentMethod, url, notes), cashflow forecast, backup staleness, live FX, CSV import
assert.throws(() => validateState({
  ...seed,
  items: [{ ...seed.items[0], url: 'javascript:alert(1)' }]
}), /http:\/\/ or https:\/\//);

const metaState = validateState({
  ...seed,
  items: [{ ...seed.items[0], paymentMethod: 'Wise', url: 'https://vercel.com/billing', notes: 'Team plan' }]
});
assert.equal(metaState.items[0].paymentMethod, 'Wise');
assert.equal(metaState.items[0].url, 'https://vercel.com/billing');
assert.equal(metaState.items[0].notes, 'Team plan');
const metaProfile = computeProfileStats(metaState);
assert.equal(metaProfile.byPaymentMethod.length, 1);
assert.equal(metaProfile.byPaymentMethod[0].method, 'Wise');

const forecast = computeCashflowForecast(metaState, '2026-12-14', 12);
assert.equal(forecast.length, 12);
assert.equal(forecast[0].ym, '2026-12');
assert.equal(forecast[0].count, 1);
assert.equal(forecast[0].totalMinor, 20 * 16200);

assert.equal(isBackupStale(null, '2026-12-14'), true);
assert.equal(isBackupStale('2026-12-01', '2026-12-14'), false);
assert.equal(isBackupStale('2026-11-10', '2026-12-14'), true);

const fxUpdated = await fetchLiveFxRates('IDR', ['IDR', 'USD', 'EUR'], async () => ({
  ok: true,
  json: async () => ({ result: 'success', rates: { IDR: 1, USD: 0.0000625, EUR: 0.00005 } })
}));
assert.equal(fxUpdated.IDR, 1);
assert.equal(fxUpdated.USD, 16000);
assert.equal(fxUpdated.EUR, 20000);

const csvOut = buildCsvLedger(metaState);
const parsedCsv = parseCsvItems(csvOut, metaState.settings, '2026-12-14');
assert.equal(parsedCsv.length, 1);
assert.equal(parsedCsv[0].title, 'Vercel Pro Hosting');
assert.equal(parsedCsv[0].paymentMethod, 'Wise');
assert.equal(parsedCsv[0].url, 'https://vercel.com/billing');
assert.equal(parsedCsv[0].notes, 'Team plan');
const importedCount = vault.importItems(parsedCsv);
assert.equal(importedCount, 1);
assert.equal(vault.getState().items.length, initialCount + 1);

console.log('CADENCE verify.mjs: all assertions passed.');
