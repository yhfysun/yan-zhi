/**
 * workforce-runtime.ts — 大厦 / 星系与真实任务的联动映射（2027-01-02）
 *
 * 唯一口径：
 * - 任务是否有活动只来自真实 runningIds / waitingIds，不猜标题、不造演示状态；
 * - 22 个真实模式全部且仅归属一个楼层（7F→1F），楼层按运行中任务点亮；
 * - 运行中 = 工作中（坐工位）、待确认 = 等待拍板（举手）、无任务 = 摸鱼喝茶待命（gray）；
 * - 星云：有活动任务的星球点亮/活动，无任务的星球暗淡静止，周围飞行器停驻；
 * - 智能体名称取自 packages/shared/mode-teams.ts 的真实角色，不再硬编码「总管/验收员」。
 */
import { modeTeamDefinition, resolveModeAgentIdByMode } from '@yan-zhi/shared';
import { ALL_WORKFORCE_MODES } from './workforce-modes';
import type { TowerAgent, TowerFloor } from './workforce-tower-scene';
import type { WorkforceRequestLike } from './workforce-nebula-scene';

export interface WorkforceTaskLike {
  id: string;
  title?: string;
  mode?: string | null;
  modes?: string[] | null;
  agentId?: string | null;
  updatedAt?: number;
  createdAt?: number;
}

export interface WorkforceFloorDef {
  no: string;
  name: string;
  short: string;
  /** 该楼层承载的真实模式（全部 22 个模式一一归属，不遗漏不重复） */
  modeKeys: readonly string[];
}

export const WORKFORCE_FLOOR_DEFS: readonly WorkforceFloorDef[] = [
  { no: '7F', name: '工程与平台', short: '工程平台', modeKeys: ['dev', 'embedded', 'ops', 'sec', 'qa'] },
  { no: '6F', name: '知识与学习', short: '知识学习', modeKeys: ['learning', 'visual-learning', 'career'] },
  { no: '5F', name: '创作与设计', short: '创作设计', modeKeys: ['design-studio', 'modeling-studio', 'cnc-studio', 'electronics-studio'] },
  { no: '4F', name: '媒体与内容', short: '媒体内容', modeKeys: ['clip', 'director', 'novel', 'live', 'game-studio'] },
  { no: '3F', name: '协同与自动化', short: '协同自动', modeKeys: ['wf', 'rpa'] },
  { no: '2F', name: '商业与运营', short: '商业运营', modeKeys: ['shop', 'video-commerce'] },
  { no: '1F', name: '办公总管', short: '办公总管', modeKeys: ['office'] },
];

export const IDLE_AGENT_TASK = '摸鱼喝茶中 · 待命中';

const MODE_BY_KEY = new Map(ALL_WORKFORCE_MODES.map((m) => [m.key, m]));

export function normalizeWorkforceMode(mode: unknown): string {
  const key = String(mode ?? '').trim();
  return MODE_BY_KEY.has(key) ? key : 'office';
}

/** 模式 + 会话主智能体 → 真实角色名（来自 mode-teams；未知回落模式助手） */
export function workforceRoleLabel(modeKey: string, agentId?: string | null): string {
  const key = normalizeWorkforceMode(modeKey);
  const team = modeTeamDefinition(key);
  const prefer = agentId && team?.members.some((m) => m.agentId === agentId)
    ? agentId
    : resolveModeAgentIdByMode(key);
  const hit = team?.members.find((m) => m.agentId === prefer);
  const fallbackLabel = (team?.label || MODE_BY_KEY.get(key)?.short || '办公').replace(/模式$|工作室$/, '');
  return hit?.roleLabel || `${fallbackLabel}主理人`;
}

function idleRolePair(def: WorkforceFloorDef): [string, string] {
  const labels: string[] = [];
  const push = (label?: string) => {
    if (label && !labels.includes(label) && labels.length < 2) labels.push(label);
  };
  for (const key of def.modeKeys) {
    const team = modeTeamDefinition(key);
    const primary = team?.members.find((m) => m.agentId === team.primaryAgentId);
    push(primary?.roleLabel);
    if (labels.length >= 2) break;
  }
  for (const key of def.modeKeys) {
    for (const m of modeTeamDefinition(key)?.members || []) {
      push(m.roleLabel);
      if (labels.length >= 2) break;
    }
    if (labels.length >= 2) break;
  }
  const primaryShort = MODE_BY_KEY.get(def.modeKeys[0])?.short || '办公';
  return [labels[0] || `${primaryShort}助手`, labels[1] || '值班助理'];
}

export function workforceFloorStatus(floor: TowerFloor | undefined): 'green' | 'amber' | 'blue' | 'gray' {
  const agents = floor?.agents || [];
  if (agents.some((a) => a.status === 'amber')) return 'amber';
  if (agents.some((a) => a.status === 'green')) return 'green';
  if (agents.some((a) => a.status === 'blue')) return 'blue';
  return 'gray';
}

/** 真实任务 → 7 层大楼数据（每层最多展示 2 名员工，tasks 保留完整活动任务供 hover/弹窗使用） */
export function buildTowerFloors(
  tasks: WorkforceTaskLike[] | null | undefined,
  runningIds: ReadonlySet<string>,
  waitingIds: ReadonlySet<string>,
): TowerFloor[] {
  const list = Array.isArray(tasks) ? tasks : [];
  return WORKFORCE_FLOOR_DEFS.map((def) => {
    const active = list
      .filter((t) => def.modeKeys.includes(normalizeWorkforceMode(t.mode))
        && (runningIds.has(t.id) || waitingIds.has(t.id)))
      .sort((a, b) => {
        const aw = waitingIds.has(a.id) ? 0 : 1;
        const bw = waitingIds.has(b.id) ? 0 : 1;
        if (aw !== bw) return aw - bw;
        return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
      });
    const taskBriefs = active.map((t) => {
      const modeKey = normalizeWorkforceMode(t.mode);
      return {
        id: t.id,
        title: t.title || '未命名任务',
        status: (waitingIds.has(t.id) ? 'amber' : 'green') as 'amber' | 'green',
        agent: workforceRoleLabel(modeKey, t.agentId),
        modeKey,
      };
    });
    const waitingCount = taskBriefs.filter((b) => b.status === 'amber').length;
    const runningCount = taskBriefs.length - waitingCount;
    const agents: TowerAgent[] = taskBriefs.slice(0, 2).map((b) => ({
      name: b.agent,
      status: b.status,
      task: b.title,
    }));
    const idleRoles = idleRolePair(def);
    while (agents.length < 2) {
      agents.push({ name: idleRoles[agents.length], status: 'gray', task: IDLE_AGENT_TASK });
    }
    const primaryModeKey = taskBriefs[0]?.modeKey || def.modeKeys[0];
    const meta = MODE_BY_KEY.get(primaryModeKey);
    return {
      no: def.no,
      name: def.name,
      short: def.short,
      route: meta?.route || '/chat',
      desc: meta?.desc || '',
      wait: waitingCount,
      running: runningCount,
      waiting: waitingCount,
      active: taskBriefs.length > 0,
      tasks: taskBriefs.slice(0, 8),
      agents,
    };
  });
}

/** 真实任务 → 星云请求（wait > run > done；done 不点亮星球，也不发请求包） */
export function buildNebulaRequests(
  tasks: WorkforceTaskLike[] | null | undefined,
  runningIds: ReadonlySet<string>,
  waitingIds: ReadonlySet<string>,
): WorkforceRequestLike[] {
  return (Array.isArray(tasks) ? tasks : []).map((t) => {
    const mode = normalizeWorkforceMode(t.mode);
    return {
      id: t.id,
      mode,
      title: t.title || '未命名任务',
      agent: workforceRoleLabel(mode, t.agentId),
      status: waitingIds.has(t.id) ? 'wait' : runningIds.has(t.id) ? 'run' : 'done',
    };
  });
}

/** 全局活动摘要：供楼宇/星云边框统计与 hover 使用 */
export function workforceActivitySummary(
  tasks: WorkforceTaskLike[] | null | undefined,
  runningIds: ReadonlySet<string>,
  waitingIds: ReadonlySet<string>,
): { running: number; waiting: number; activeModes: string[] } {
  let running = 0;
  let waiting = 0;
  const activeModes = new Set<string>();
  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (waitingIds.has(t.id)) {
      waiting++;
      activeModes.add(normalizeWorkforceMode(t.mode));
    } else if (runningIds.has(t.id)) {
      running++;
      activeModes.add(normalizeWorkforceMode(t.mode));
    }
  }
  return { running, waiting, activeModes: [...activeModes] };
}
