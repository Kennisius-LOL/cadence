import { addDays, describeRecurrence, isValidIsoDate } from './recurrence.js';
import { computeMonthlyEquivalentMinor, formatMoney, majorToMinor, minorToMajor } from './burn.js';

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
    const descParts = [
      `Category: ${item.category}`,
      `Cycle: ${describeRecurrence(item.recurrence)}`,
      `Lead Time: ${item.leadTimeDays}d`
    ];
    if (item.paymentMethod) descParts.push(`Method: ${item.paymentMethod}`);
    if (item.url) descParts.push(`URL: ${item.url}`);
    if (item.notes) descParts.push(`Notes: ${item.notes}`);
    const desc = descParts.join(' | ');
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
      `monthly_eq_${state.settings.baseCurrency}`,
      'payment_method',
      'url',
      'notes'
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
      monthlyEq,
      item.paymentMethod || '',
      item.url || '',
      item.notes || ''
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
      '',
      '',
      '',
      ''
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

function parseRecurrenceLabel(text, dueDate) {
  const s = String(text || '').trim().toLowerCase();
  const m = s.match(/(\d+)\s*(day|week|month|year)/);
  const unitMap = { day: 'days', week: 'weeks', month: 'months', year: 'years' };
  let unit = 'months';
  let interval = 1;
  if (m) {
    interval = Math.max(1, parseInt(m[1], 10));
    unit = unitMap[m[2]];
  } else if (s.includes('day') || s === 'daily') {
    unit = 'days';
  } else if (s.includes('week') || s === 'weekly') {
    unit = 'weeks';
  } else if (s.includes('year') || s === 'yearly' || s === 'annual') {
    unit = 'years';
  }
  const rec = { unit, interval };
  if (unit === 'months' || unit === 'years') {
    rec.anchorDay = Number(dueDate.slice(8, 10)) || 1;
  }
  return rec;
}

export function parseCsvItems(csvText, settings, todayIso) {
  const rows = parseCsvRows(String(csvText || ''));
  if (rows.length < 2) throw new Error('CSV must include a header and at least one row.');
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name) => headers.indexOf(name);
  const clean = (v) => String(v ?? '').trim().replace(/^'(?=[\t\r=+\-@])/, '');

  const iType = idx('record_type');
  const iId = idx('id');
  const iTitle = idx('title');
  const iCat = idx('category');
  const iBilling = idx('billing_type');
  const iStatus = idx('status');
  const iDue = idx('due_or_completed_date') !== -1 ? idx('due_or_completed_date') : idx('next_due_date');
  const iRec = idx('recurrence_or_transition') !== -1 ? idx('recurrence_or_transition') : idx('recurrence');
  const iAmt = idx('amount_major') !== -1 ? idx('amount_major') : idx('cost');
  const iCur = idx('currency');
  const iMethod = idx('payment_method');
  const iUrl = idx('url');
  const iNotes = idx('notes');

  if (iTitle === -1) throw new Error('CSV missing required "title" column.');

  const validCats = new Set(['subscription', 'bill', 'license', 'maintenance', 'admin']);
  const validBills = new Set(['auto_debit', 'manual_pay', 'free_trial']);
  const validStatus = new Set(['active', 'paused', 'archived']);
  const items = [];

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    if (iType !== -1 && clean(cols[iType]).toLowerCase() === 'cycle_log') continue;
    const title = clean(cols[iTitle]);
    if (!title) continue;
    const rawDue = iDue !== -1 ? clean(cols[iDue]) : todayIso;
    const nextDueDate = isValidIsoDate(rawDue) ? rawDue : todayIso;
    const rawCur = iCur !== -1 ? clean(cols[iCur]).toUpperCase() : settings.baseCurrency;
    const currency = settings.staticFxRates[rawCur] ? rawCur : settings.baseCurrency;
    const amtMajor = iAmt !== -1 ? Number(clean(cols[iAmt])) : 0;
    const costMinor = Number.isFinite(amtMajor) && amtMajor >= 0 ? majorToMinor(amtMajor, currency) : 0;
    const rawCat = iCat !== -1 ? clean(cols[iCat]).toLowerCase() : 'subscription';
    const rawBill = iBilling !== -1 ? clean(cols[iBilling]).toLowerCase() : 'auto_debit';
    const rawStatus = iStatus !== -1 ? clean(cols[iStatus]).toLowerCase() : 'active';
    const rawUrl = iUrl !== -1 ? clean(cols[iUrl]) : '';

    items.push({
      id: iId !== -1 ? clean(cols[iId]) || undefined : undefined,
      title,
      category: validCats.has(rawCat) ? rawCat : 'subscription',
      nextDueDate,
      recurrence: parseRecurrenceLabel(iRec !== -1 ? clean(cols[iRec]) : '', nextDueDate),
      costMinor,
      currency,
      billingType: validBills.has(rawBill) ? rawBill : 'auto_debit',
      leadTimeDays: settings.defaultLeadDays,
      status: validStatus.has(rawStatus) ? rawStatus : 'active',
      paymentMethod: iMethod !== -1 ? clean(cols[iMethod]) : '',
      url: /^https?:\/\//i.test(rawUrl) ? rawUrl : '',
      notes: iNotes !== -1 ? clean(cols[iNotes]) : ''
    });
  }

  if (items.length === 0) throw new Error('No commitment rows found in CSV.');
  return items;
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
