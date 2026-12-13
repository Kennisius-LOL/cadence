import { addDays, parseIsoDate } from './recurrence.js';
import { formatMoney } from './burn.js';

const RELEASES_LATEST_URL = 'https://api.github.com/repos/mackenziebirlymassie-lang/cadence/releases/latest';

export function extractBuildNumber(text) {
  const m = String(text || '').match(/build-(\d+)/i);
  return m ? Number(m[1]) : null;
}

function parseSemver(ver) {
  const m = String(ver || '').match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewerVersion(currentVer, remoteVer, currentBuild = null, remoteBuild = null) {
  const curB = Number.isInteger(currentBuild) ? currentBuild : extractBuildNumber(currentVer);
  const remB = Number.isInteger(remoteBuild) ? remoteBuild : extractBuildNumber(remoteVer);
  if (curB !== null && remB !== null) return remB > curB;

  const curS = parseSemver(currentVer);
  const remS = parseSemver(remoteVer);
  if (curS && remS) {
    for (let i = 0; i < 3; i++) {
      if (remS[i] !== curS[i]) return remS[i] > curS[i];
    }
    return false;
  }
  return Boolean(remoteVer && currentVer && remoteVer !== currentVer);
}

export function getInstalledVersion() {
  const version = document.querySelector('meta[name="cadence-version"]')?.content || 'dev';
  const buildAttr = document.querySelector('meta[name="cadence-build"]')?.content;
  const build = buildAttr && /^\d+$/.test(buildAttr) ? Number(buildAttr) : extractBuildNumber(version);
  return { version, build };
}

export async function checkForReleaseUpdate(currentVer, currentBuild, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(RELEASES_LATEST_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = await res.json();
  const apk = rel.assets?.find((a) => a.name.endsWith('.apk'));
  if (!apk) return { hasUpdate: false, remoteVer: null, remoteBuild: null, apkUrl: null };

  const remoteBuild = extractBuildNumber(rel.name) ?? extractBuildNumber(rel.body);
  const remoteVer = rel.tag_name === 'latest'
    ? (remoteBuild ? `build-${remoteBuild}` : rel.tag_name)
    : rel.tag_name;

  const hasUpdate = isNewerVersion(currentVer, remoteVer, currentBuild, remoteBuild);
  return { hasUpdate, remoteVer, remoteBuild, apkUrl: apk.browser_download_url };
}

function hashNotificationId(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return (Math.abs(h) % 2147483000) + 1;
}

function isoAtLocalHour(iso, hour = 9) {
  const { year, month, day } = parseIsoDate(iso);
  return new Date(year, month - 1, day, hour, 0, 0, 0);
}

export function buildDangerNotifications(state, now = new Date()) {
  if (state.settings?.notificationsEnabled === false) return [];
  const hour = Number.isInteger(state.settings?.notificationHour) ? state.settings.notificationHour : 9;
  const nowMs = now.getTime();
  const list = [];

  for (const item of state.items) {
    if (item.status !== 'active') continue;
    const leadIso = addDays(item.nextDueDate, -item.leadTimeDays);
    const leadAt = isoAtLocalHour(leadIso, hour);
    const dueAt = isoAtLocalHour(item.nextDueDate, hour);
    const fireAt = leadAt.getTime() > nowMs ? leadAt : (dueAt.getTime() > nowMs ? dueAt : null);
    if (!fireAt) continue;

    const cost = formatMoney(item.costMinor, item.currency);
    const label = item.billingType === 'free_trial' ? 'Trial cutoff' : 'Due';
    list.push({
      id: hashNotificationId(item.id),
      title: `CADENCE: ${item.title}`,
      body: `${label} ${item.nextDueDate} (${cost})`,
      schedule: { at: fireAt }
    });
  }
  return list;
}

export async function syncLocalNotifications(state) {
  const cap = globalThis.Capacitor;
  const plugin = cap?.Plugins?.LocalNotifications;
  if (!cap?.isNativePlatform?.() || !plugin) return;

  try {
    let perms = await plugin.checkPermissions();
    if (state.settings?.notificationsEnabled === false) {
      if (perms.display === 'granted') {
        const pending = await plugin.getPending();
        if (pending.notifications?.length) {
          await plugin.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
        }
      }
      return;
    }
    if (perms.display === 'prompt') {
      perms = await plugin.requestPermissions();
    }
    if (perms.display !== 'granted') return;

    const pending = await plugin.getPending();
    if (pending.notifications?.length) {
      await plugin.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    }
    const notifications = buildDangerNotifications(state);
    if (notifications.length) {
      await plugin.schedule({ notifications });
    }
  } catch {
    // Ignore native permission/scheduling failures so UI never breaks.
  }
}
