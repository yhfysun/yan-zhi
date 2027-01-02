/**
 * scene-packs.ts — 场景包唯一分组真相源（应用全面重构总方案 §三-A2，2027-01-02）
 *
 * 原则：
 * - 模式列表一律从 ALL_WORKFORCE_MODES（generated/build-modes.ts 派生）过滤，禁止在此硬编码路由；
 * - 未分入任何场景包的模式保持原可达性（⌘K / 大楼楼层），不新增也不吞掉入口；
 * - 分组 key 只做白名单映射，新成员模式自动落「其他」，避免分组定义漂移静默丢模式。
 */
import { ALL_WORKFORCE_MODES, type WorkforceModeMeta } from './workforce-modes';

export interface ScenePack {
  key: string;
  name: string;
  icon: string;
  desc: string;
  /** 包内模式（按 ALL_WORKFORCE_MODES 顺序，保持真相源排序） */
  modes: WorkforceModeMeta[];
}

/** 场景包 → 模式 key 白名单（总方案 §三-A2 表格；2027-01-02 修正：5 包覆盖全部 22 模式，办公为主入口） */
const PACK_KEYS: Record<string, string[]> = {
  office: ['office', 'career'],
  dev: ['dev', 'embedded', 'ops', 'sec', 'rpa', 'wf', 'qa'],
  creation: ['clip', 'director', 'design-studio', 'modeling-studio', 'cnc-studio', 'electronics-studio', 'game-studio', 'novel'],
  commerce: ['shop', 'video-commerce', 'live'],
  learning: ['learning', 'visual-learning'],
};

const PACK_META: Array<{ key: string; name: string; icon: string; desc: string }> = [
  { key: 'office', name: '办公', icon: '💼', desc: '办公台 · 求职 · 文档表格' },
  { key: 'dev', name: '开发', icon: '⚙️', desc: '代码 · 运维 · 安全 · 自动化 · 测试' },
  { key: 'creation', name: '创作', icon: '🎨', desc: '剪辑 · 导演 · 生图 · 建模 · 小说' },
  { key: 'commerce', name: '电商', icon: '🛒', desc: '店铺 · 带货 · 直播' },
  { key: 'learning', name: '学习', icon: '📚', desc: '沉浸学习 · 视觉记忆' },
];

function packModes(keys: string[]): WorkforceModeMeta[] {
  return ALL_WORKFORCE_MODES.filter((m) => keys.includes(m.key));
}

export const SCENE_PACKS: ScenePack[] = PACK_META.map((meta) => ({
  ...meta,
  modes: packModes((PACK_KEYS as Record<string, string[]>)[meta.key] ?? []),
}));

/** 未入包模式（默认工作台覆盖 + ⌘K 可达），保证「22 模式一个不丢」 */
export function unpackedModes(): WorkforceModeMeta[] {
  const packed = new Set(SCENE_PACKS.flatMap((p) => p.modes.map((m) => m.key)));
  return ALL_WORKFORCE_MODES.filter((m) => !packed.has(m.key));
}

/** 按模式 key 找所属场景包（导航高亮用） */
export function packOfMode(key: string): ScenePack | null {
  return SCENE_PACKS.find((p) => p.modes.some((m) => m.key === key)) ?? null;
}
