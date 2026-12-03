import type { CareerReminder } from '@yan-zhi/shared';

export interface CareerNotificationPayload {
  id: number;
  title: string;
  body: string;
  schedule: { at: Date; allowWhileIdle: boolean };
  channelId?: string;
  extra: { route: string; reminderId: string; jobId: string };
}

function numericId(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return (result & 0x7fffffff) || 1;
}

let listenerRegistered = false;
const webTimers = new Map<number, number>();

function capacitorRuntime(): any {
  return typeof window !== 'undefined' ? (window as any).Capacitor : null;
}

function localNotificationsPlugin(): any {
  const capacitor = capacitorRuntime();
  return capacitor?.isNativePlatform?.() ? capacitor.Plugins?.LocalNotifications : null;
}

async function ensureNotificationListener(): Promise<void> {
  if (listenerRegistered) return;
  const LocalNotifications = localNotificationsPlugin();
  if (!LocalNotifications) return;
  await LocalNotifications.addListener('localNotificationActionPerformed', (event: {
    notification: { extra?: { route?: string } };
  }) => {
    if (event.notification.extra?.route === '/career') {
      window.location.hash = '#/career';
    }
  });
  listenerRegistered = true;
}

function clearWebCareerNotifications(desiredIds: Set<number>): void {
  for (const [id, timer] of webTimers) {
    if (desiredIds.has(id)) continue;
    window.clearTimeout(timer);
    webTimers.delete(id);
  }
}

function scheduleWebCareerNotifications(reminders: readonly CareerReminder[]): void {
  if (typeof window === 'undefined') return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    for (const timer of webTimers.values()) window.clearTimeout(timer);
    webTimers.clear();
    return;
  }
  const desired = buildCareerNotificationPayloads(reminders);
  const desiredIds = new Set(desired.map((item) => item.id));
  clearWebCareerNotifications(desiredIds);
  for (const item of desired) {
    const existing = webTimers.get(item.id);
    if (existing) window.clearTimeout(existing);
    const arm = (): void => {
      const remaining = item.schedule.at.getTime() - Date.now();
      if (remaining <= 0) {
        webTimers.delete(item.id);
        const notification = new Notification(item.title, {
          body: item.body,
          tag: String(item.id),
        });
        notification.onclick = () => {
          window.focus();
          window.location.hash = '#/career';
          notification.close();
        };
        return;
      }
      const timer = window.setTimeout(arm, Math.min(remaining, 2_147_000_000));
      webTimers.set(item.id, timer);
    };
    arm();
  }
}

export function buildCareerNotificationPayloads(
  reminders: readonly CareerReminder[],
  now = Date.now(),
): CareerNotificationPayload[] {
  return reminders
    .filter((reminder) => reminder.status === 'pending' && reminder.dueAt > now)
    .map((reminder) => ({
      id: numericId(reminder.id),
      title: `求职跟进：${reminder.company}`,
      body: `${reminder.jobTitle} · ${reminder.note}`,
      schedule: {
        at: new Date(reminder.dueAt),
        allowWhileIdle: true,
      },
      extra: {
        route: '/career',
        reminderId: reminder.id,
        jobId: reminder.jobId,
      },
    }));
}

export async function requestCareerNotificationPermission(): Promise<boolean> {
  const LocalNotifications = localNotificationsPlugin();
  if (LocalNotifications) {
    await ensureNotificationListener();
    const result = await LocalNotifications.requestPermissions();
    return result.display === 'granted';
  }
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  return await Notification.requestPermission() === 'granted';
}

export async function careerNotificationPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unsupported'> {
  const LocalNotifications = localNotificationsPlugin();
  if (LocalNotifications) {
    const result = await LocalNotifications.checkPermissions();
    return result.display === 'granted' ? 'granted' : result.display === 'denied' ? 'denied' : 'prompt';
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission === 'granted'
    ? 'granted'
    : Notification.permission === 'denied'
      ? 'denied'
      : 'prompt';
}

export async function scheduleCareerNotifications(
  reminders: readonly CareerReminder[],
): Promise<void> {
  const capacitor = capacitorRuntime();
  const LocalNotifications = localNotificationsPlugin();
  if (!capacitor?.isNativePlatform?.() || !LocalNotifications) {
    scheduleWebCareerNotifications(reminders);
    return;
  }
  await ensureNotificationListener();
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') return;
  if (capacitor.getPlatform?.() === 'android') {
    await LocalNotifications.createChannel({
      id: 'career-follow-up',
      name: '求职跟进',
      description: '岗位跟进与面试提醒',
      importance: 3,
      visibility: 1,
    }).catch(() => {});
  }
  const desired = buildCareerNotificationPayloads(reminders).map((item) => (
    capacitor.getPlatform?.() === 'android' ? { ...item, channelId: 'career-follow-up' } : item
  ));
  const desiredIds = new Set(desired.map((item) => item.id));
  const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
  const staleIds = (pending.notifications as Array<{
    id: number;
    title?: string;
    extra?: { route?: string };
  }>)
    .filter((item) => (
      item.extra?.route === '/career'
      || item.title?.startsWith('求职跟进：')
    ))
    .map((item) => item.id)
    .filter((id) => id !== 0 && !desiredIds.has(id));
  if (staleIds.length) {
    await LocalNotifications.cancel({ notifications: staleIds.map((id) => ({ id })) }).catch(() => {});
  }
  if (desired.length) await LocalNotifications.schedule({ notifications: desired });
}
