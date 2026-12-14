import { dateDiffDays, daysInMonth, formatIsoDate, parseIsoDate, rollForward } from './recurrence.js';

const ZERO_DECIMAL_CURRENCIES = new Set(['IDR', 'JPY', 'KRW', 'VND']);
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getCurrencyDecimals(currency) {
  return ZERO_DECIMAL_CURRENCIES.has(String(currency || '').toUpperCase()) ? 0 : 2;
}

export function majorToMinor(majorValue, currency) {
  const decimals = getCurrencyDecimals(currency);
  const factor = Math.pow(10, decimals);
  return Math.round(Number(majorValue) * factor);
}

export function minorToMajor(minorValue, currency) {
  const decimals = getCurrencyDecimals(currency);
  return minorValue / Math.pow(10, decimals);
}

export function toBaseMinor(costMinor, fromCurrency, baseCurrency, staticFxRates) {
  if (!costMinor) return 0;
  const from = String(fromCurrency).toUpperCase();
  const base = String(baseCurrency).toUpperCase();
  if (from === base) return Math.round(costMinor);

  const fromRate = Number(staticFxRates[from]);
  const baseRate = Number(staticFxRates[base]);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(baseRate) || baseRate <= 0) {
    throw new Error(`Missing or invalid static FX rate for ${from} -> ${base}`);
  }

  const fromMajor = minorToMajor(costMinor, from);
  const baseMajor = fromMajor * (fromRate / baseRate);
  return majorToMinor(baseMajor, base);
}

export function getMonthlyFactor(recurrence) {
  const interval = Number(recurrence.interval);
  switch (recurrence.unit) {
    case 'days':
      return 365 / (12 * interval);
    case 'weeks':
      return 52 / (12 * interval);
    case 'months':
      return 1 / interval;
    case 'years':
      return 1 / (12 * interval);
    default:
      throw new Error(`Unsupported recurrence unit: ${recurrence.unit}`);
  }
}

export function computeMonthlyEquivalentMinor(item, settings) {
  const baseMinor = toBaseMinor(
    item.costMinor,
    item.currency,
    settings.baseCurrency,
    settings.staticFxRates
  );
  return Math.round(baseMinor * getMonthlyFactor(item.recurrence));
}

export function evaluateItem(item, settings, todayIso = null) {
  const baseMinor = toBaseMinor(
    item.costMinor,
    item.currency,
    settings.baseCurrency,
    settings.staticFxRates
  );
  const monthlyEqMinor = Math.round(baseMinor * getMonthlyFactor(item.recurrence));
  const deltaDays = todayIso ? dateDiffDays(todayIso, item.nextDueDate) : null;
  const inDangerZone = todayIso
    ? item.status === 'active' && (deltaDays <= item.leadTimeDays || item.billingType === 'free_trial')
    : false;
  return { baseMinor, monthlyEqMinor, deltaDays, inDangerZone };
}

export function computeTelemetry(state, todayIso) {
  const { year, month } = parseIsoDate(todayIso);
  const monthEndIso = formatIsoDate(year, month, daysInMonth(year, month));
  let monthlyBurnMinor = 0;
  let remainingMonthMinor = 0;
  let remainingMonthCount = 0;
  let activeCount = 0;
  const dangerItems = [];

  for (const item of state.items) {
    if (item.status !== 'active') continue;
    activeCount += 1;

    const { baseMinor, monthlyEqMinor, deltaDays, inDangerZone } = evaluateItem(item, state.settings, todayIso);
    monthlyBurnMinor += monthlyEqMinor;

    let cursor = item.nextDueDate;
    let counted = 0;
    while (cursor <= monthEndIso && counted < 31) {
      remainingMonthMinor += baseMinor;
      remainingMonthCount += 1;
      counted += 1;
      const next = rollForward(cursor, item.recurrence);
      if (next <= cursor) break;
      if (cursor < todayIso && next < todayIso) {
        cursor = next;
        while (cursor < todayIso) {
          const stepped = rollForward(cursor, item.recurrence);
          if (stepped <= cursor) break;
          cursor = stepped;
        }
      } else {
        cursor = next;
      }
    }

    if (inDangerZone) {
      dangerItems.push({ item, deltaDays, baseMinor, monthlyEqMinor });
    }
  }

  dangerItems.sort((a, b) => a.deltaDays - b.deltaDays);

  return {
    monthlyBurnMinor,
    annualBurnMinor: monthlyBurnMinor * 12,
    remainingMonthMinor,
    remainingMonthCount,
    dangerItems,
    activeCount
  };
}

export function computeProfileStats(state) {
  const byCategory = {
    subscription: 0,
    bill: 0,
    license: 0,
    maintenance: 0,
    admin: 0
  };
  let totalMonthlyMinor = 0;
  let activeCount = 0;
  let autoDebitCount = 0;
  let trialExposureMinor = 0;
  let trialCount = 0;
  const methodMap = new Map();

  for (const item of state.items) {
    if (item.status !== 'active') continue;
    activeCount += 1;
    const { baseMinor, monthlyEqMinor } = evaluateItem(item, state.settings);
    totalMonthlyMinor += monthlyEqMinor;
    if (byCategory[item.category] !== undefined) {
      byCategory[item.category] += monthlyEqMinor;
    }
    if (item.billingType === 'auto_debit') autoDebitCount += 1;
    if (item.billingType === 'free_trial') {
      trialCount += 1;
      trialExposureMinor += baseMinor;
    }
    if (item.paymentMethod) {
      const cur = methodMap.get(item.paymentMethod) || { method: item.paymentMethod, monthlyMinor: 0, count: 0 };
      cur.monthlyMinor += monthlyEqMinor;
      cur.count += 1;
      methodMap.set(item.paymentMethod, cur);
    }
  }

  const pct = (part) => (totalMonthlyMinor > 0 ? Math.round((part / totalMonthlyMinor) * 100) : 0);
  const autoDebitPct = activeCount > 0 ? Math.round((autoDebitCount / activeCount) * 100) : 0;
  const byPaymentMethod = [...methodMap.values()].sort((a, b) => b.monthlyMinor - a.monthlyMinor);

  return {
    totalMonthlyMinor,
    activeCount,
    autoDebitPct,
    trialExposureMinor,
    trialCount,
    subscriptionMonthlyMinor: byCategory.subscription,
    subscriptionPct: pct(byCategory.subscription),
    licenseBillMonthlyMinor: byCategory.license + byCategory.bill,
    licenseBillPct: pct(byCategory.license + byCategory.bill),
    opsMonthlyMinor: byCategory.maintenance + byCategory.admin,
    opsPct: pct(byCategory.maintenance + byCategory.admin),
    byPaymentMethod
  };
}

export function computeCashflowForecast(state, todayIso, months = 12) {
  const { year: startYear, month: startMonth } = parseIsoDate(todayIso);
  const buckets = [];
  const bucketByYm = new Map();
  for (let i = 0; i < months; i++) {
    const totalM = (startMonth - 1) + i;
    const y = startYear + Math.floor(totalM / 12);
    const m = (totalM % 12) + 1;
    const ym = `${y}-${m < 10 ? '0' + m : m}`;
    const bucket = { ym, label: MONTH_NAMES[m - 1], totalMinor: 0, count: 0 };
    buckets.push(bucket);
    bucketByYm.set(ym, bucket);
  }
  const endYm = buckets[buckets.length - 1].ym;
  const endParts = endYm.split('-').map(Number);
  const horizonEnd = formatIsoDate(endParts[0], endParts[1], daysInMonth(endParts[0], endParts[1]));
  const startMonthIso = formatIsoDate(startYear, startMonth, 1);

  for (const item of state.items) {
    if (item.status !== 'active') continue;
    const { baseMinor } = evaluateItem(item, state.settings);
    let cursor = item.nextDueDate;
    let guard = 0;
    while (cursor <= horizonEnd && guard < 400) {
      guard += 1;
      if (cursor >= startMonthIso) {
        const b = bucketByYm.get(cursor.slice(0, 7));
        if (b) {
          b.totalMinor += baseMinor;
          b.count += 1;
        }
      }
      const next = rollForward(cursor, item.recurrence);
      if (next <= cursor) break;
      cursor = next;
    }
  }
  return buckets;
}

export function isBackupStale(lastBackupDate, todayIso, thresholdDays = 30) {
  if (!lastBackupDate) return true;
  return dateDiffDays(lastBackupDate, todayIso) >= thresholdDays;
}

export async function fetchLiveFxRates(baseCurrency, currencies, fetchImpl = globalThis.fetch) {
  const base = String(baseCurrency || 'IDR').toUpperCase();
  const res = await fetchImpl(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.result !== 'success' || !data.rates) {
    throw new Error('Unexpected FX API response.');
  }
  const updated = {};
  for (const rawCode of currencies) {
    const code = String(rawCode).trim().toUpperCase();
    if (!code) continue;
    if (code === base) {
      updated[code] = 1;
    } else if (Number.isFinite(data.rates[code]) && data.rates[code] > 0) {
      updated[code] = Number((1 / data.rates[code]).toPrecision(6));
    }
  }
  return updated;
}

export function formatMoney(minorInt, currency) {
  const code = String(currency || 'IDR').toUpperCase();
  const decimals = getCurrencyDecimals(code);
  const major = minorInt / Math.pow(10, decimals);
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

export function formatShortDate(iso) {
  const { month, day } = parseIsoDate(iso);
  return `${MONTH_NAMES[month - 1]} ${day < 10 ? '0' + day : day}`;
}

export function formatFullDate(iso) {
  const { year, month, day } = parseIsoDate(iso);
  return `${MONTH_NAMES[month - 1]} ${day < 10 ? '0' + day : day}, ${year}`;
}

export function formatCountdown(deltaDays) {
  if (deltaDays < 0) return `${Math.abs(deltaDays)}d overdue`;
  if (deltaDays === 0) return 'Due today';
  return `${deltaDays}d left`;
}
