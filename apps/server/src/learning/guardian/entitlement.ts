// 成长守护 · 解锁与娱乐时间判定（唯一出口，纯函数）。
//
// ★ 所有加时 / 暂停 / 临时解锁 / 到时锁定都必须走本模块，禁止路由层各自复算。
// ★ 规则与孩子作答严格隔离：computeEntitlement 不接收任何孩子作答文本。
import {
  UNLOCK_ACTIONS,
  type AllowedWindow,
  type EntitlementView,
  type GuardianCalendarRules,
  type GuardianRule,
  type GuardianSessionState,
  type SessionStatus,
  type UnlockAction,
} from './types.js';

/** 进程启动时间：until_shutdown 临时解锁在重启后自动失效，无需启动钩子 */
export const PROCESS_STARTED_AT = Date.now();

export function normalizeUnlockAction(value: unknown): UnlockAction | null {
  const v = String(value ?? '').trim();
  return (UNLOCK_ACTIONS as readonly string[]).includes(v) ? (v as UnlockAction) : null;
}

function parseMinute(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isWithinAllowedWindows(now: number, windows: AllowedWindow[]): boolean {
  if (!Array.isArray(windows) || windows.length === 0) return true;
  const date = new Date(now);
  const cur = date.getHours() * 60 + date.getMinutes();
  return windows.some((w) => {
    const start = parseMinute(w?.start);
    const end = parseMinute(w?.end);
    if (start === null || end === null) return false;
    return start <= end ? (cur >= start && cur < end) : (cur >= start || cur < end);
  });
}

export function isCalendarBlocked(now: number, calendar: GuardianCalendarRules): string | null {
  const key = dayKey(new Date(now));
  if (calendar?.examDays?.includes(key)) return '考试日不开放娱乐';
  if (calendar?.holidays?.includes(key)) return '节假日按家长设定暂停娱乐';
  if (calendar?.onlineClassWindows?.length && isWithinAllowedWindows(now, calendar.onlineClassWindows)) {
    return '网课时段不开放娱乐';
  }
  return null;
}

export function createInitialSession(childId: string, now = Date.now()): GuardianSessionState {
  return {
    childId,
    status: 'study',
    earnedMin: 0,
    usedMin: 0,
    studyMin: 0,
    freeUntil: null,
    pauseUntil: null,
    overrideMin: 0,
    unlockedUntil: null,
    unlockScope: '',
    cycleAnswered: 0,
    cycleCorrect: 0,
    lastAnswerAt: null,
    updatedAt: now,
  };
}

/** 临时解锁是否有效：until_shutdown 仅在本进程生命周期内有效 */
function activeTemporaryUnlock(state: GuardianSessionState, now: number): boolean {
  if (state.unlockScope === 'until_shutdown') {
    return now >= PROCESS_STARTED_AT;
  }
  return !!state.unlockedUntil && state.unlockedUntil > now;
}

/** 唯一娱乐资格判定；返回明确 status / 原因，供家长端与学生端共同消费 */
export function computeEntitlement(
  rule: GuardianRule,
  state: GuardianSessionState,
  now = Date.now(),
): EntitlementView {
  const totalMin = Math.max(0, rule.dailyQuotaMin + state.earnedMin + state.overrideMin);
  const remainingByQuota = Math.max(0, totalMin - state.usedMin);
  const base = {
    earnedMin: state.earnedMin,
    usedMin: state.usedMin,
    dailyQuotaMin: rule.dailyQuotaMin,
    freeUntil: state.freeUntil,
  };

  if (activeTemporaryUnlock(state, now)) {
    return {
      ...base,
      status: 'free',
      canLearn: true,
      canPlay: true,
      remainingPlayMin: state.unlockScope === 'until_shutdown' ? remainingByQuota : Math.max(
        remainingByQuota,
        Math.ceil(((state.unlockedUntil ?? now) - now) / 60_000),
      ),
      reason: state.unlockScope === 'until_shutdown' ? '家长临时解锁（本次关机前有效）' : '家长临时解锁中',
    };
  }

  if (state.status === 'paused' || (state.pauseUntil !== null && state.pauseUntil > now)) {
    return { ...base, status: 'paused', canLearn: true, canPlay: false, remainingPlayMin: remainingByQuota, reason: '家长已暂停娱乐' };
  }

  if (remainingByQuota <= 0) {
    return { ...base, status: 'locked', canLearn: true, canPlay: false, remainingPlayMin: 0, reason: '今日娱乐时长已用完，继续学习或等待家长解锁' };
  }
  const calendarReason = isCalendarBlocked(now, rule.calendar);
  if (calendarReason) {
    return { ...base, status: 'locked', canLearn: true, canPlay: false, remainingPlayMin: remainingByQuota, reason: calendarReason };
  }
  if (!isWithinAllowedWindows(now, rule.allowedWindows)) {
    return { ...base, status: 'locked', canLearn: true, canPlay: false, remainingPlayMin: remainingByQuota, reason: '当前不在允许娱乐时段' };
  }
  const inFreeWindow = state.freeUntil !== null && state.freeUntil > now;
  const status: SessionStatus = inFreeWindow ? 'free' : 'study';
  return {
    ...base,
    status,
    canLearn: true,
    canPlay: inFreeWindow,
    remainingPlayMin: remainingByQuota,
    reason: inFreeWindow ? '任务达标，娱乐已解锁' : '完成今日任务后可获得娱乐时间',
  };
}

/** 提交一道客观题_correct 后推进解锁周期；达标发放 rewardMin 分钟并开启 freeUntil */
export function applyStudyProgress(
  rule: GuardianRule,
  state: GuardianSessionState,
  correct: boolean,
  now = Date.now(),
): GuardianSessionState {
  const answered = state.cycleAnswered + 1;
  const right = state.cycleCorrect + (correct ? 1 : 0);
  const req = rule.unlockRequirement ?? { questions: 1, minCorrect: 0 };
  const reached = answered >= Math.max(1, req.questions) && right >= Math.max(0, req.minCorrect);
  if (!reached) {
    return { ...state, cycleAnswered: answered, cycleCorrect: right, lastAnswerAt: now, updatedAt: now };
  }
  const reward = Math.max(0, Math.round(rule.rewardMin));
  const freeUntil = Math.max(state.freeUntil ?? 0, now) + reward * 60_000;
  return {
    ...state,
    status: reward > 0 ? 'free' : state.status,
    earnedMin: state.earnedMin + reward,
    freeUntil,
    cycleAnswered: 0,
    cycleCorrect: 0,
    lastAnswerAt: now,
    updatedAt: now,
  };
}

/** 家长动作唯一入口：所有动作返回新状态与审计信息 */
export function applyUnlockAction(
  state: GuardianSessionState,
  action: UnlockAction,
  minutes: number,
  now = Date.now(),
): { state: GuardianSessionState; minutes: number; validUntil: number | null } {
  const m = Math.max(0, Math.min(24 * 60, Math.round(Number(minutes) || 0)));
  const next: GuardianSessionState = { ...state, updatedAt: now };
  let validUntil: number | null = null;
  let appliedMinutes = 0;

  switch (action) {
    case 'add':
      appliedMinutes = m;
      next.overrideMin = state.overrideMin + m;
      break;
    case 'reduce':
      appliedMinutes = -m;
      // 不允许减到比已用还少（避免负数余额）
      next.overrideMin = Math.max(-state.usedMin, state.overrideMin - m);
      appliedMinutes = next.overrideMin - state.overrideMin;
      break;
    case 'pause':
      next.status = 'paused';
      next.pauseUntil = m > 0 ? now + m * 60_000 : null;
      validUntil = next.pauseUntil;
      break;
    case 'resume':
      next.status = 'study';
      next.pauseUntil = null;
      break;
    case 'temporary':
      appliedMinutes = m;
      next.status = 'free';
      next.unlockScope = 'minutes';
      next.unlockedUntil = now + m * 60_000;
      validUntil = next.unlockedUntil;
      break;
    case 'until_shutdown':
      next.status = 'free';
      next.unlockScope = 'until_shutdown';
      next.unlockedUntil = null;
      validUntil = null;
      break;
    case 'cancel_temporary':
      next.unlockScope = '';
      next.unlockedUntil = null;
      next.status = 'study';
      break;
  }
  return { state: next, minutes: appliedMinutes, validUntil };
}
