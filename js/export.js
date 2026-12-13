import { addDays, describeRecurrence } from './recurrence.js';
import { computeMonthlyEquivalentMinor, formatMoney, minorToMajor } from './burn.js';

function escapeIcsText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsDate(iso) {
  return iso.replace(/-/g, '');
}

function toIcsUtcStamp(date = new Date()) {
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    'T' +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  );
}

export function buildIcs(state, now = new Date(), singleItemId = null) {
  const dtStamp = toIcsUtcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CADENCE//v1.0.0//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];

  const targetItems = singleItemId
    ? state.items.filter((item) => item.id === singleItemId)
    : state.items.filter((item) => item.status === 'active');

  for (const item of targetItems) {
    const start = toIcsDate(item.nextDueDate);
    const end = toIcsDate(addDays(item.nextDueDate, 1));
    const billingLabel = item.billingType.replace(/_/g, ' ').toUpperCase();
    const costLabel = formatMoney(item.costMinor, item.currency);
    const summary = `[${billingLabel}] ${item.title} (${costLabel})`;
    const desc = `Category: ${item.category} | Cycle: ${describeRecurrence(item.recurrence)} | Lead Time: ${item.leadTimeDays}d`;
    const trigger = item.leadTimeDays > 0 ? `-P${item.leadTimeDays}D` : 'PT0S';

    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.id}@cadence.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(desc)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `TRIGGER:${trigger}`,
      `DESCRIPTION:${escapeIcsText(`Upcoming cycle: ${item.title} due ${item.nextDueDate}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

export function buildJsonSnapshot(state) {
  return JSON.stringify(state, null, 2);
}

function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[\t\r=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvLedger(state) {
  const rows = [
    [
      'record_type',
      'id',
      'title',
      'category',
      'billing_type',
      'status',
      'due_or_completed_date',
      'recurrence_or_transition',
      'amount_major',
      'currency',
      `monthly_eq_${state.settings.baseCurrency}`
    ]
  ];

  const itemById = new Map(state.items.map((i) => [i.id, i]));

  for (const item of state.items) {
    const monthlyEq = item.status === 'active'
      ? minorToMajor(computeMonthlyEquivalentMinor(item, state.settings), state.settings.baseCurrency)
      : 0;
    rows.push([
      'commitment',
      item.id,
      item.title,
      item.category,
      item.billingType,
      item.status,
      item.nextDueDate,
      describeRecurrence(item.recurrence),
      minorToMajor(item.costMinor, item.currency),
      item.currency,
      monthlyEq
    ]);
  }

  for (const log of state.logs) {
    const item = itemById.get(log.itemId);
    const currency = item ? item.currency : state.settings.baseCurrency;
    rows.push([
      'cycle_log',
      log.logId,
      item ? item.title : log.itemId,
      item ? item.category : '',
      item ? item.billingType : '',
      'completed',
      log.completedDate,
      `${log.previousDueDate} -> ${log.newDueDate}`,
      minorToMajor(log.actualPaidMinor, currency),
      currency,
      ''
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}

export async function triggerDownload(filename, content, mimeType) {
  const cap = globalThis.Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem && cap.Plugins?.Share) {
    const { uri } = await cap.Plugins.Filesystem.writeFile({
      path: filename,
      data: content,
      directory: 'CACHE',
      encoding: 'utf8'
    });
    await cap.Plugins.Share.share({
      title: filename,
      url: uri,
      dialogTitle: `Export ${filename}`
    });
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
