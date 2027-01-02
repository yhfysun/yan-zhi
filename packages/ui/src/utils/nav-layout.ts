/**
 * nav-layout.ts — 左侧导航栏（AppRail）自定义布局真相源（2027-01-02）
 *
 * 参照 VS Code / Cursor 的「自定义布局」：用户可隐藏不需要的侧栏入口、调整顺序、
 * 切换整体布局预设（标准 / 极简 / 专注），全部即时生效并持久化到 localStorage。
 *
 * 约束：
 * - 侧栏项 key 与 scene-packs 的包 key 同域（chat / library / dev / creation / commerce / learning）；
 * - 「设置」入口不在自定义范围（固定底部）；
 * - order 只存用户实际排过的顺序，缺项读取时自动补到尾部（新增项不会被吞掉）。
 */
import { computed, ref, type ComputedRef } from 'vue';

export type NavRailKey = 'tower' | 'office' | 'dev' | 'creation' | 'commerce' | 'learning';
export type NavPreset = 'standard' | 'minimal' | 'focus';

export interface NavLayout {
  preset: NavPreset;
  /** 是否显示左侧图标轨（Rail） */
  showRail: boolean;
  /** 显示顺序（未列出的项自动补尾部） */
  order: NavRailKey[];
  /** 被隐藏的项 */
  hidden: NavRailKey[];
}

export const NAV_RAIL_KEYS: NavRailKey[] = ['tower', 'office', 'dev', 'creation', 'commerce', 'learning'];

export const NAV_PRESETS: Array<{ key: NavPreset; label: string; desc: string }> = [
  { key: 'standard', label: '标准', desc: '显示全部入口：3D 办公 + 五个场景包' },
  { key: 'minimal', label: '极简', desc: '只留 3D 办公入口，内部按钮一键切换大厦/星系' },
  { key: 'focus', label: '专注', desc: '隐藏整条左侧图标轨，内容区占满窗口' },
];

const STORAGE_KEY = 'yz-nav-layout';
export const NAV_LAYOUT_EVENT = 'yz-nav-layout-change';

const DEFAULT_LAYOUT: NavLayout = {
  preset: 'standard',
  showRail: true,
  order: [...NAV_RAIL_KEYS],
  hidden: [],
};

function isKey(v: unknown): v is NavRailKey {
  return typeof v === 'string' && (NAV_RAIL_KEYS as string[]).includes(v);
}

/** 补齐缺失项、去重、剔除非法 key（旧版本数据或手改 storage 都兜回来） */
function normalizeOrder(order: unknown): NavRailKey[] {
  const seen = new Set<NavRailKey>();
  const out: NavRailKey[] = [];
  if (Array.isArray(order)) {
    for (const k of order) {
      if (isKey(k) && !seen.has(k)) { seen.add(k); out.push(k); }
    }
  }
  for (const k of NAV_RAIL_KEYS) if (!seen.has(k)) out.push(k);
  return out;
}

function normalizeHidden(hidden: unknown): NavRailKey[] {
  if (!Array.isArray(hidden)) return [];
  return [...new Set(hidden.filter(isKey))];
}

export function defaultNavLayout(): NavLayout {
  return { ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], hidden: [] };
}

/** 按预设生成布局（只动预设相关字段，保持用户自定义顺序） */
export function navLayoutForPreset(preset: NavPreset, prev: NavLayout): NavLayout {
  const order = normalizeOrder(prev.order);
  // 专注 = 整条图标轨收起，但保留全量入口：之后重新打开图标轨不会只剩半套
  if (preset === 'focus') return { preset, showRail: false, order, hidden: [] };
  if (preset === 'minimal') {
    return { preset, showRail: true, order, hidden: NAV_RAIL_KEYS.filter((k) => k !== 'tower') };
  }
  return { preset: 'standard', showRail: true, order, hidden: [] };
}

function readFromStorage(): NavLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultNavLayout();
    const parsed = JSON.parse(raw) as Partial<NavLayout> | null;
    if (!parsed || typeof parsed !== 'object') return defaultNavLayout();
    const preset: NavPreset = parsed.preset === 'minimal' || parsed.preset === 'focus' ? parsed.preset : 'standard';
    const order = normalizeOrder(parsed.order);
    // 旧版本地布局不含 tower/nebula/office（2027-01-02 新增独立入口）→ 补到最前而不是尾部
    const newKeys: NavRailKey[] = ['office', 'tower']; // 逆序 unshift 后得 [tower, office]
    for (const k of newKeys) {
      if (!Array.isArray(parsed.order) || !parsed.order.includes(k)) {
        const i = order.indexOf(k);
        if (i > 0) { order.splice(i, 1); order.unshift(k); }
      }
    }
    return {
      preset,
      showRail: parsed.showRail !== false,
      order,
      hidden: normalizeHidden(parsed.hidden),
    };
  } catch {
    return defaultNavLayout();
  }
}

const state = ref<NavLayout>(defaultNavLayout());
let hydrated = false;

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  state.value = readFromStorage();
}

function persist(next: NavLayout) {
  state.value = next;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 隐私模式忽略 */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NAV_LAYOUT_EVENT, { detail: next.preset }));
  }
}

/** 响应式只读布局（首次读取时从 localStorage 恢复） */
export const navLayout: ComputedRef<NavLayout> = computed(() => { hydrate(); return state.value; });

export function setNavLayout(patch: Partial<NavLayout>): void {
  hydrate();
  const cur = state.value;
  const next: NavLayout = {
    preset: patch.preset ?? cur.preset,
    showRail: patch.showRail ?? cur.showRail,
    order: patch.order ? normalizeOrder(patch.order) : cur.order,
    hidden: patch.hidden ? normalizeHidden(patch.hidden) : cur.hidden,
  };
  persist(next);
}

export function applyNavPreset(preset: NavPreset): void {
  hydrate();
  persist(navLayoutForPreset(preset, state.value));
}

/** 勾选/取消某侧栏项；改动后 preset 视为自定义（退回 standard 标记，不覆盖 hidden） */
export function toggleNavItem(key: NavRailKey, visible: boolean): void {
  hydrate();
  const cur = state.value;
  const hidden = visible ? cur.hidden.filter((k) => k !== key) : [...cur.hidden, key];
  persist({ ...cur, preset: 'standard', showRail: true, hidden: normalizeHidden(hidden) });
}

/** 上/下移动某侧栏项（-1 上移，1 下移），越界不动 */
export function moveNavItem(key: NavRailKey, dir: -1 | 1): void {
  hydrate();
  const order = normalizeOrder(state.value.order);
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  persist({ ...state.value, order });
}

export function resetNavLayout(): void {
  hydrate();
  persist(defaultNavLayout());
}

/** 测试用：重置内存态（不触碰 storage） */
export function _resetNavLayoutState(): void {
  hydrated = false;
  state.value = defaultNavLayout();
}
