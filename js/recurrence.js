const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86400000;

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseIsoDate(iso) {
  if (typeof iso !== 'string' || !ISO_DATE_RE.test(iso)) {
    throw new Error(`Invalid ISO date string: ${iso}`);
  }
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Out-of-range calendar date: ${iso}`);
  }
  return { year, month, day };
}

export function isValidIsoDate(iso) {
  try {
    parseIsoDate(iso);
    return true;
  } catch {
    return false;
  }
}

export function formatIsoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function getTodayIso(now = new Date()) {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function dateDiffDays(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcB - utcA) / MS_PER_DAY);
}

export function addDays(iso, deltaDays) {
  const { year, month, day } = parseIsoDate(iso);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function rollForward(currentDueIso, recurrence) {
  const { year, month, day } = parseIsoDate(currentDueIso);
  const interval = Number(recurrence.interval);
  if (!Number.isInteger(interval) || interval < 1) {
    throw new Error(`Invalid recurrence interval: ${recurrence.interval}`);
  }

  switch (recurrence.unit) {
    case 'days':
      return addDays(currentDueIso, interval);

    case 'weeks':
      return addDays(currentDueIso, interval * 7);

    case 'months': {
      const totalMonths = year * 12 + (month - 1) + interval;
      const targetYear = Math.floor(totalMonths / 12);
      const targetMonth = (totalMonths % 12) + 1;
      const maxDay = daysInMonth(targetYear, targetMonth);
      const anchor = recurrence.anchorDay === 'last'
        ? maxDay
        : Math.min(Number(recurrence.anchorDay) || day, maxDay);
      return formatIsoDate(targetYear, targetMonth, anchor);
    }

    case 'years': {
      const targetYear = year + interval;
      const maxDay = daysInMonth(targetYear, month);
      const anchor = recurrence.anchorDay === 'last'
        ? maxDay
        : Math.min(Number(recurrence.anchorDay) || day, maxDay);
      return formatIsoDate(targetYear, month, anchor);
    }

    default:
      throw new Error(`Unsupported recurrence unit: ${recurrence.unit}`);
  }
}

export function describeRecurrence(rec) {
  const n = rec.interval;
  const anchorSuffix = (rec.unit === 'months' || rec.unit === 'years')
    ? (rec.anchorDay === 'last' ? ' (last)' : ` (d${rec.anchorDay})`)
    : '';

  if (n === 1) {
    if (rec.unit === 'days') return 'Daily';
    if (rec.unit === 'weeks') return 'Weekly';
    if (rec.unit === 'months') return `Monthly${anchorSuffix}`;
    if (rec.unit === 'years') return `Yearly${anchorSuffix}`;
  }
  const shortUnit = { days: 'd', weeks: 'w', months: 'mo', years: 'yr' }[rec.unit] || rec.unit;
  return `Every ${n}${shortUnit}${anchorSuffix}`;
}
