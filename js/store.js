import { addDays, getTodayIso, isValidIsoDate, rollForward } from './recurrence.js';

const STORAGE_KEY = 'cadence_state_v1';
const SCHEMA_VERSION = '1.0.0';
const MAX_LOGS = 500;

const VALID_CATEGORIES = ['subscription', 'bill', 'license', 'maintenance', 'admin'];
const VALID_BILLING_TYPES = ['auto_debit', 'manual_pay', 'free_trial'];
const VALID_STATUSES = ['active', 'paused', 'archived'];
const VALID_UNITS = ['days', 'weeks', 'months', 'years'];

export function createSeedState(todayIso = getTodayIso()) {
  const trialDue = addDays(todayIso, 2);
  const overdueDue = addDays(todayIso, -2);
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: {
      baseCurrency: 'IDR',
      staticFxRates: {
        IDR: 1,
        USD: 16200,
        EUR: 17500,
        GBP: 20500,
        SGD: 12000
      },
      defaultLeadDays: 7,
      monthlyBudgetMinor: 0,
      notificationsEnabled: true,
      notificationHour: 9,
      autoCheckUpdates: true,
      operatorName: 'Alex Rivera',
      operatorInitials: 'AR',
      lastBackupDate: null
    },
    items: [
      {
        id: 'cyc_01',
        title: 'Vercel Pro Hosting',
        category: 'subscription',
        nextDueDate: '2026-12-18',
        recurrence: { unit: 'months', interval: 1, anchorDay: 18 },
        costMinor: 2000,
        currency: 'USD',
        billingType: 'auto_debit',
        leadTimeDays: 7,
        status: 'active'
      },
      {
        id: 'cyc_02',
        title: 'Motorcycle Engine Oil & Gear Oil',
        category: 'maintenance',
        nextDueDate: '2027-01-10',
        recurrence: { unit: 'months', interval: 2, anchorDay: 10 },
        costMinor: 85000,
        currency: 'IDR',
        billingType: 'manual_pay',
        leadTimeDays: 7,
        status: 'active'
      },
      {
        id: 'cyc_03',
        title: 'Adobe Creative Cloud',
        category: 'subscription',
        nextDueDate: trialDue,
        recurrence: { unit: 'months', interval: 1, anchorDay: Number(trialDue.slice(8, 10)) },
        costMinor: 5999,
        currency: 'USD',
        billingType: 'free_trial',
        leadTimeDays: 5,
        status: 'active'
      },
      {
        id: 'cyc_04',
        title: 'Figma Professional',
        category: 'license',
        nextDueDate: overdueDue,
        recurrence: { unit: 'months', interval: 1, anchorDay: Number(overdueDue.slice(8, 10)) },
        costMinor: 1500,
        currency: 'USD',
        billingType: 'manual_pay',
        leadTimeDays: 7,
        status: 'active'
      }
    ],
    logs: [
      {
        logId: 'log_01',
        itemId: 'cyc_02',
        completedDate: '2026-11-10',
        previousDueDate: '2026-11-10',
        newDueDate: '2027-01-10',
        actualPaidMinor: 85000
      }
    ]
  };
}

export function deriveInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function validateSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== 'object') {
    throw new Error('Missing settings object.');
  }
  const { baseCurrency, staticFxRates, defaultLeadDays } = rawSettings;
  if (typeof baseCurrency !== 'string' || !baseCurrency.trim()) {
    throw new Error('settings.baseCurrency must be a non-empty string.');
  }
  if (!staticFxRates || typeof staticFxRates !== 'object' || Array.isArray(staticFxRates)) {
    throw new Error('settings.staticFxRates must be an object.');
  }
  const normalizedRates = {};
  for (const [code, rate] of Object.entries(staticFxRates)) {
    const upper = code.trim().toUpperCase();
    const num = Number(rate);
    if (!upper || !Number.isFinite(num) || num <= 0) {
      throw new Error(`Invalid FX rate for currency "${code}".`);
    }
    normalizedRates[upper] = num;
  }
  const baseUpper = baseCurrency.trim().toUpperCase();
  if (!normalizedRates[baseUpper]) {
    throw new Error(`Base currency "${baseUpper}" missing from staticFxRates.`);
  }
  if (!Number.isInteger(defaultLeadDays) || defaultLeadDays < 0 || defaultLeadDays > 365) {
    throw new Error('settings.defaultLeadDays must be an integer between 0 and 365.');
  }

  const operatorName = typeof rawSettings.operatorName === 'string' && rawSettings.operatorName.trim()
    ? rawSettings.operatorName.trim().slice(0, 48)
    : 'Alex Rivera';
  const operatorInitials = typeof rawSettings.operatorInitials === 'string' && rawSettings.operatorInitials.trim()
    ? rawSettings.operatorInitials.trim().slice(0, 3).toUpperCase()
    : deriveInitials(operatorName);
  const lastBackupDate = rawSettings.lastBackupDate && isValidIsoDate(rawSettings.lastBackupDate)
    ? rawSettings.lastBackupDate
    : null;
  const monthlyBudgetMinor = Number.isInteger(rawSettings.monthlyBudgetMinor) && rawSettings.monthlyBudgetMinor >= 0
    ? rawSettings.monthlyBudgetMinor
    : 0;
  const notificationsEnabled = typeof rawSettings.notificationsEnabled === 'boolean'
    ? rawSettings.notificationsEnabled
    : true;
  const notificationHour = Number.isInteger(rawSettings.notificationHour)
    && rawSettings.notificationHour >= 0
    && rawSettings.notificationHour <= 23
    ? rawSettings.notificationHour
    : 9;
  const autoCheckUpdates = typeof rawSettings.autoCheckUpdates === 'boolean'
    ? rawSettings.autoCheckUpdates
    : true;

  return {
    baseCurrency: baseUpper,
    staticFxRates: normalizedRates,
    defaultLeadDays,
    monthlyBudgetMinor,
    notificationsEnabled,
    notificationHour,
    autoCheckUpdates,
    operatorName,
    operatorInitials,
    lastBackupDate
  };
}

function validateItem(item, idx, normalizedRates) {
  if (!item || typeof item !== 'object') {
    throw new Error(`items[${idx}] must be an object.`);
  }
  if (typeof item.id !== 'string' || !item.id.trim()) {
    throw new Error(`items[${idx}].id is required.`);
  }
  if (typeof item.title !== 'string' || !item.title.trim()) {
    throw new Error(`items[${idx}].title is required.`);
  }
  if (!VALID_CATEGORIES.includes(item.category)) {
    throw new Error(`items[${idx}].category invalid: ${item.category}`);
  }
  if (!isValidIsoDate(item.nextDueDate)) {
    throw new Error(`items[${idx}].nextDueDate invalid: ${item.nextDueDate}`);
  }
  if (!item.recurrence || !VALID_UNITS.includes(item.recurrence.unit)) {
    throw new Error(`items[${idx}].recurrence.unit invalid.`);
  }
  if (!Number.isInteger(item.recurrence.interval) || item.recurrence.interval < 1) {
    throw new Error(`items[${idx}].recurrence.interval must be a positive integer.`);
  }
  const anchorDay = item.recurrence.anchorDay;
  if (
    (item.recurrence.unit === 'months' || item.recurrence.unit === 'years') &&
    anchorDay !== 'last' &&
    (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31)
  ) {
    throw new Error(`items[${idx}].recurrence.anchorDay must be 1..31 or "last".`);
  }
  if (!Number.isInteger(item.costMinor) || item.costMinor < 0) {
    throw new Error(`items[${idx}].costMinor must be a non-negative integer.`);
  }
  const currencyUpper = String(item.currency || '').trim().toUpperCase();
  if (!normalizedRates[currencyUpper]) {
    throw new Error(`items[${idx}].currency "${currencyUpper}" missing from staticFxRates.`);
  }
  if (!VALID_BILLING_TYPES.includes(item.billingType)) {
    throw new Error(`items[${idx}].billingType invalid: ${item.billingType}`);
  }
  if (!Number.isInteger(item.leadTimeDays) || item.leadTimeDays < 0) {
    throw new Error(`items[${idx}].leadTimeDays must be a non-negative integer.`);
  }
  if (!VALID_STATUSES.includes(item.status)) {
    throw new Error(`items[${idx}].status invalid: ${item.status}`);
  }
  const paymentMethod = typeof item.paymentMethod === 'string'
    ? item.paymentMethod.trim().slice(0, 48)
    : '';
  const url = typeof item.url === 'string' ? item.url.trim().slice(0, 500) : '';
  if (url && !/^https?:\/\//i.test(url)) {
    throw new Error(`items[${idx}].url must start with http:// or https://.`);
  }
  const notes = typeof item.notes === 'string' ? item.notes.trim().slice(0, 500) : '';

  return {
    id: item.id.trim(),
    title: item.title.trim(),
    category: item.category,
    nextDueDate: item.nextDueDate,
    recurrence: {
      unit: item.recurrence.unit,
      interval: item.recurrence.interval,
      ...(anchorDay !== undefined ? { anchorDay } : {})
    },
    costMinor: item.costMinor,
    currency: currencyUpper,
    billingType: item.billingType,
    leadTimeDays: item.leadTimeDays,
    status: item.status,
    paymentMethod,
    url,
    notes
  };
}

function validateLog(log, idx) {
  if (!log || typeof log !== 'object') {
    throw new Error(`logs[${idx}] must be an object.`);
  }
  if (!log.logId || !log.itemId || !isValidIsoDate(log.completedDate) || !isValidIsoDate(log.previousDueDate) || !isValidIsoDate(log.newDueDate)) {
    throw new Error(`logs[${idx}] has missing or invalid date/id fields.`);
  }
  return {
    logId: String(log.logId),
    itemId: String(log.itemId),
    completedDate: log.completedDate,
    previousDueDate: log.previousDueDate,
    newDueDate: log.newDueDate,
    actualPaidMinor: Number.isInteger(log.actualPaidMinor) ? log.actualPaidMinor : 0
  };
}

export function validateState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Snapshot must be a JSON object.');
  }
  const settings = validateSettings(raw.settings);
  if (!Array.isArray(raw.items)) {
    throw new Error('items must be an array.');
  }
  if (!Array.isArray(raw.logs)) {
    throw new Error('logs must be an array.');
  }
  const items = raw.items.map((item, idx) => validateItem(item, idx, settings.staticFxRates));
  const seenIds = new Set();
  for (const item of items) {
    if (seenIds.has(item.id)) {
      throw new Error(`Duplicate item id: "${item.id}".`);
    }
    seenIds.add(item.id);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    settings,
    items,
    logs: raw.logs.map((log, idx) => validateLog(log, idx))
  };
}

export function loadState(storage = globalThis.localStorage, onCorrupt = null) {
  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedState();
      saveState(seed, storage);
      return seed;
    }
    return validateState(JSON.parse(raw));
  } catch (err) {
    if (raw) {
      try {
        storage.setItem(`${STORAGE_KEY}_corrupt_backup`, raw);
      } catch {
        // Storage quota/unavailable; continue with seed fallback.
      }
      onCorrupt?.(err);
    }
    console.error('Failed to load CADENCE state, falling back to seed:', err);
    return createSeedState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  const validated = validateState(state);
  storage.setItem(STORAGE_KEY, JSON.stringify(validated));
  return validated;
}

export function generateId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function upsertItem(state, itemInput) {
  const id = itemInput.id || generateId('cyc');
  const nextItem = { ...itemInput, id };
  const exists = state.items.some((i) => i.id === id);
  const items = exists
    ? state.items.map((i) => (i.id === id ? nextItem : i))
    : [nextItem, ...state.items];
  return { ...state, items };
}

export function deleteItem(state, id) {
  return {
    ...state,
    items: state.items.filter((i) => i.id !== id)
  };
}

export function togglePauseItem(state, id) {
  const item = state.items.find((i) => i.id === id);
  if (!item) throw new Error(`Item not found: ${id}`);
  const nextStatus = item.status === 'paused' ? 'active' : 'paused';
  return {
    state: {
      ...state,
      items: state.items.map((i) => (i.id === id ? { ...i, status: nextStatus } : i))
    },
    nextStatus
  };
}

export function markBackup(state, todayIso = getTodayIso()) {
  return {
    ...state,
    settings: {
      ...state.settings,
      lastBackupDate: todayIso
    }
  };
}

export function completeItem(state, id, todayIso = getTodayIso(), actualPaidMinor) {
  const item = state.items.find((i) => i.id === id);
  if (!item) throw new Error(`Item not found: ${id}`);

  const newDueDate = rollForward(item.nextDueDate, item.recurrence);
  const log = {
    logId: generateId('log'),
    itemId: item.id,
    completedDate: todayIso,
    previousDueDate: item.nextDueDate,
    newDueDate,
    actualPaidMinor: Number.isInteger(actualPaidMinor) ? actualPaidMinor : item.costMinor
  };

  const nextState = {
    ...state,
    items: state.items.map((i) => (i.id === id ? { ...i, nextDueDate: newDueDate } : i)),
    logs: [log, ...state.logs].slice(0, MAX_LOGS)
  };
  return { state: nextState, log };
}

export function undoLog(state, logId) {
  const log = state.logs.find((l) => l.logId === logId);
  if (!log) throw new Error(`Log entry not found: ${logId}`);

  return {
    ...state,
    items: state.items.map((i) =>
      i.id === log.itemId && i.nextDueDate === log.newDueDate
        ? { ...i, nextDueDate: log.previousDueDate }
        : i
    ),
    logs: state.logs.filter((l) => l.logId !== logId)
  };
}

export function createVault(storage = globalThis.localStorage, { onCorrupt } = {}) {
  let state = loadState(storage, onCorrupt);
  let lastUndo = null;
  let undoSeq = 0;

  function commit(nextState, undoAction = null, { validate = false } = {}) {
    if (validate) {
      state = saveState(nextState, storage);
    } else {
      state = nextState;
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
    undoSeq += 1;
    const token = undoAction ? undoSeq : null;
    lastUndo = undoAction ? { token, apply: undoAction } : null;
    return token;
  }

  return {
    getState: () => state,

    upsertItem(itemInput) {
      commit(upsertItem(state, itemInput), null, { validate: true });
      return state;
    },

    deleteItem(id) {
      const idx = state.items.findIndex((i) => i.id === id);
      if (idx === -1) return null;
      const removed = state.items[idx];
      const undoToken = commit(deleteItem(state, id), (cur) => {
        if (cur.items.some((i) => i.id === removed.id)) return cur;
        const items = [...cur.items];
        items.splice(Math.min(idx, items.length), 0, removed);
        return { ...cur, items };
      });
      return { item: removed, undoToken };
    },

    clearAllItems() {
      if (state.items.length === 0) return null;
      const prevItems = state.items;
      const undoToken = commit({ ...state, items: [] }, (cur) => ({ ...cur, items: prevItems }));
      return { count: prevItems.length, undoToken };
    },

    togglePauseItem(id) {
      const item = state.items.find((i) => i.id === id);
      if (!item) return null;
      const prevStatus = item.status;
      const { state: nextState, nextStatus } = togglePauseItem(state, id);
      const undoToken = commit(nextState, (cur) => ({
        ...cur,
        items: cur.items.map((i) => (i.id === id ? { ...i, status: prevStatus } : i))
      }));
      return { item, nextStatus, undoToken };
    },

    completeItem(id, todayIso = getTodayIso(), actualPaidMinor) {
      const item = state.items.find((i) => i.id === id);
      if (!item) return null;
      const { state: nextState, log } = completeItem(state, id, todayIso, actualPaidMinor);
      const undoToken = commit(nextState, (cur) => undoLog(cur, log.logId));
      return { item, log, undoToken };
    },

    undoLog(logId) {
      commit(undoLog(state, logId));
      return state;
    },

    updateSettings(partialSettings) {
      commit({ ...state, settings: { ...state.settings, ...partialSettings } }, null, { validate: true });
      return state;
    },

    markBackup(todayIso = getTodayIso()) {
      commit(markBackup(state, todayIso));
      return state;
    },

    importSnapshot(raw) {
      const parsed = validateState(raw);
      commit(parsed, null, { validate: true });
      return state;
    },

    importItems(newItems) {
      if (!Array.isArray(newItems) || newItems.length === 0) {
        throw new Error('No valid items to import.');
      }
      const existingIds = new Set(state.items.map((i) => i.id));
      const deduped = newItems.map((item) => {
        const id = item.id && !existingIds.has(item.id) ? item.id : generateId('cyc');
        existingIds.add(id);
        return { ...item, id };
      });
      commit({ ...state, items: [...deduped, ...state.items] }, null, { validate: true });
      return deduped.length;
    },

    undo(token) {
      if (!lastUndo || (token !== undefined && lastUndo.token !== token)) return false;
      const { apply } = lastUndo;
      commit(apply(state));
      return true;
    }
  };
}
