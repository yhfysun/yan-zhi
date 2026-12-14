/**
 * useDiffHubStorage.ts —— 对比中心的 localStorage 持久化（`yz_diff_hub_*` 那一段）
 *
 * 为什么拆出来：
 *   DiffHub 里"哪些东西要记住、记成什么形状、什么时候写"是一整块独立契约：
 *     ① 键前缀 yz_diff_hub_：只记"输入与偏好"，**不记对比结果**（结果依赖盘上当时内容，
 *        重进页面必须重新对比，旧结果会误导写回）；
 *     ② 三侧输入各字段分键存储（`a` / `type_a` / `text_a` / `gitRepo_a` …），切类型清空不串味；
 *     ③ 最近来源只存 `{ref, at}`（正文不落盘，`{text}` 引用直接跳过）；
 *     ④ 「上次对比」只存引用 + 选项，文本侧只留 `{textOmitted}` 标记。
 *   把它从 3000 行的视图里拎出来，键名与数据形状才有唯一出处 —— 改持久化不用翻模板，
 *   也让"重进页面能恢复什么"这件事一眼可查。**这里不碰对比请求，也不持有 UI 状态。**
 *
 * ★ 硬约束：键名（PREFIX + 'a' / 'threeway' / 'recent_a' / 'last_compare' …）与 JSON 形状
 *   一个都不能改 —— 老用户回来要靠它恢复上次的输入。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';

// ============================ 与后端契约同形的来源类型 ============================

export type Side = 'a' | 'b' | 'c';

/** 来源类型 = 后端 Ref 四态（path / text / snapshot / git） */
export type SourceType = 'path' | 'text' | 'snapshot' | 'git';

/** 来源栏每侧的 6 个文本字段（持久化与 update-field 共用） */
export type SideField = 'path' | 'text' | 'snapshot' | 'gitRepo' | 'gitPath' | 'gitRef';

export interface DiffGitRef { repo: string; path: string; ref?: string }

/** 与 apps/server/src/routes/diff.ts 的 DiffRef 逐字段对齐 */
export interface DiffRef {
  path?: string;
  text?: string;
  snapshot?: string;
  git?: DiffGitRef;
  /**
   * 历史会话里的文本侧元信息（2026-12-14 后端契约）：
   * 会话**不入库文本正文**，列表/单条里只有 textBytes / textOmitted。
   * 所以从历史重开时，若 text 为空但 textBytes > 0，说明正文没保存 → 不能拿空串重跑。
   */
  textBytes?: number;
  textOmitted?: boolean;
}

/** 某一侧的输入状态（各类型字段并存，切换类型时由调用方清空不适用项） */
export interface SideInput {
  type: SourceType;
  path: string;
  text: string;
  snapshot: string;
  gitRepo: string;
  gitPath: string;
  gitRef: string;
}

/** 每侧最近用过的来源（只有引用与时间，没有正文） */
export interface RecentSource { ref: DiffRef; at: number }

/**
 * 「上次对比」：最近一次**成功**对比的引用与选项。
 * 语义与历史会话一致（会话本身不入库正文）→ 文本侧只留 `{textOmitted}`，
 * 恢复时走 restoreSession 的同一条提示重新粘贴，绝不拿空串重跑。
 */
export interface LastCompareRecord {
  a: DiffRef | null;
  b: DiffRef | null;
  c: DiffRef | null;
  threeWay: boolean;
  options: Record<string, unknown>;
  at: number;
}

/** 来源类型下拉的选项（顺序 = 下拉里的展示顺序） */
export const SOURCE_TYPES: readonly SourceType[] = ['path', 'text', 'snapshot', 'git'];
export const SOURCE_LABELS: Record<SourceType, string> = {
  path: '路径',
  text: '文本',
  snapshot: '快照 ID',
  git: 'Git',
};

/**
 * 是否是「文本」引用。
 * 历史会话不入库正文，text 可能是空串 / null / 省略，只剩 textBytes、textOmitted ——
 * 判别不能只看 `typeof text === 'string'`，否则这类条目会被误显示成「—」并当空文本重跑。
 */
export function isTextRef(ref: DiffRef | null | undefined): boolean {
  if (!ref) return false;
  if (typeof ref.text === 'string') return true;
  if (ref.textOmitted === true) return true;
  return ref.textBytes !== undefined && Number.isFinite(Number(ref.textBytes));
}

/** 文本正文是否没随会话保存（空正文 + 有字节数/omitted 标记 = 只存了元信息） */
export function isTextBodyMissing(ref: DiffRef | null | undefined): boolean {
  if (!isTextRef(ref)) return false;
  const body = typeof ref!.text === 'string' ? ref!.text : '';
  if (body !== '') return false; // 正文还在 → 直接可重开
  if (ref!.textOmitted === true) return true;
  const bytes = Number(ref!.textBytes);
  return Number.isFinite(bytes) && bytes > 0;
}

// ============================ 持久化（localStorage） ============================

/**
 * 键前缀 yz_diff_hub_：只记"输入与偏好"，不记对比结果 ——
 * 结果依赖盘上当时内容，重进页面必须重新对比（旧结果会误导写回）。
 */
const PREFIX = 'yz_diff_hub_';

function readPref(key: string): string {
  try {
    return localStorage.getItem(PREFIX + key) ?? '';
  } catch {
    return '';
  }
}

function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch { /* 隐私模式禁用 localStorage：忽略，不影响本次会话 */ }
}

function readSourceType(side: Side): SourceType {
  const raw = readPref(`type_${side}`);
  // 旧版本只存过路径（键 'a'/'b'/'c'），没有 type 键 → 一律回落 path
  return (SOURCE_TYPES as readonly string[]).includes(raw) ? (raw as SourceType) : 'path';
}

function makeSideInput(side: Side): SideInput {
  return {
    type: readSourceType(side),
    // ★ 键名沿用 'a'/'b'/'c'：旧版本把路径存在这里，老用户回来路径能自动恢复
    path: readPref(side),
    text: readPref(`text_${side}`),
    snapshot: readPref(`snapshot_${side}`),
    gitRepo: readPref(`gitRepo_${side}`),
    gitPath: readPref(`gitPath_${side}`),
    gitRef: readPref(`gitRef_${side}`) || 'HEAD',
  };
}

const RECENT_LIMIT = 5;
const RECENT_KEY = (side: Side) => `recent_${side}`;
const LAST_KEY = 'last_compare';

function readRecentSources(side: Side): RecentSource[] {
  const raw = readPref(RECENT_KEY(side));
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((it): it is RecentSource => (
        Boolean(it) && typeof it === 'object'
        && typeof (it as RecentSource).at === 'number'
        && Boolean((it as RecentSource).ref)
      ))
      .slice(0, RECENT_LIMIT);
  } catch {
    return []; // 坏数据不阻塞页面：当作没有最近记录
  }
}

function readLastCompare(): LastCompareRecord | null {
  const raw = readPref(LAST_KEY);
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw) as LastCompareRecord;
    if (!rec || typeof rec !== 'object' || typeof rec.at !== 'number') return null;
    return rec;
  } catch {
    return null;
  }
}

/** 文本正文不重复落盘：只留"正文未保存"标记（与后端会话契约同形） */
function stripTextBody(ref: DiffRef | null): DiffRef | null {
  if (!ref) return null;
  if (isTextRef(ref)) return { textOmitted: true };
  return { ...ref };
}

/**
 * 对比中心的"记住上次输入"：三侧来源 + 选项偏好 + 最近来源 + 上次对比。
 * 状态由本组合式持有（单一实例，随组件生命周期），调用方只读 / 触发写入。
 */
export function useDiffHubStorage() {
  /**
   * 每一侧的输入状态。三侧都用同一个结构 —— 三路对比时 A/B/C 来源可以各异
   * （如 A=git HEAD、B=盘上文件、C=直接文本），后端 Ref 天生支持任意组合。
   */
  const sideInputs = reactive<Record<Side, SideInput>>({
    a: makeSideInput('a'),
    b: makeSideInput('b'),
    c: makeSideInput('c'),
  });

  const threeWay = ref(readPref('threeway') === '1');
  const optIgnoreWs = ref(readPref('ignoreWhitespace') === '1');
  const optIgnoreEol = ref(readPref('ignoreEol') === '1');
  const optIgnoreCase = ref(readPref('ignoreCase') === '1');
  const optGlob = ref(readPref('ignoreGlob'));
  // 默认「只看差异」：目录对比绝大多数场景是找不同；摘要里仍会显示 unchanged 数量
  const optOnlyDiff = ref(readPref('onlyDiff') !== '0');

  watch(
    [threeWay, optIgnoreWs, optIgnoreEol, optIgnoreCase, optGlob, optOnlyDiff],
    () => {
      writePref('threeway', threeWay.value ? '1' : '0');
      writePref('ignoreWhitespace', optIgnoreWs.value ? '1' : '0');
      writePref('ignoreEol', optIgnoreEol.value ? '1' : '0');
      writePref('ignoreCase', optIgnoreCase.value ? '1' : '0');
      writePref('ignoreGlob', optGlob.value);
      writePref('onlyDiff', optOnlyDiff.value ? '1' : '0');
    },
  );

  /**
   * 每侧输入单独持久化：type 与各字段用不同键，切换类型的清空不会污染其它键。
   * 带 300ms 防抖 —— 文本侧可能有几百 KB，不能每敲一个键就同步写一遍 localStorage。
   */
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  function persistSideInputs(): void {
    (['a', 'b', 'c'] as Side[]).forEach((side) => {
      const s = sideInputs[side];
      writePref(side, s.path);
      writePref(`type_${side}`, s.type);
      // 超大文本不落 localStorage（避免顶爆配额）；本次会话仍可用，只是重开页面不回来
      writePref(`text_${side}`, s.text.length > 200_000 ? '' : s.text);
      writePref(`snapshot_${side}`, s.snapshot);
      writePref(`gitRepo_${side}`, s.gitRepo);
      writePref(`gitPath_${side}`, s.gitPath);
      writePref(`gitRef_${side}`, s.gitRef);
    });
  }

  watch(
    sideInputs,
    () => {
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = setTimeout(persistSideInputs, 300);
    },
    { deep: true },
  );

  // 卸载时丢掉还没落盘的防抖任务（组件都销毁了，再写一次没有意义）
  onBeforeUnmount(() => {
    if (persistTimer) clearTimeout(persistTimer);
  });

  const globList = computed(() =>
    optGlob.value.split(',').map((s) => s.trim()).filter(Boolean),
  );

  // ============================ 最近来源 / 上次对比 ============================
  /**
   * 手输绝对路径门槛高：每侧记最近 5 条**来源引用**，一键回填。
   *
   * ★ 只记 `{ref, at}`：不存两侧正文（可能是几百 KB），也不存对比结果（盘上内容早变了）。
   *   `{text}` 引用直接跳过 —— 正文既不该重复落盘，回填一个空文本还会把差异算成"整篇删空"。
   */
  const recentSources = ref<Record<Side, RecentSource[]>>({
    a: readRecentSources('a'),
    b: readRecentSources('b'),
    c: readRecentSources('c'),
  });

  /** 对比成功后记住这次各侧来源（只记可序列化、无正文的引用） */
  function recordRecentSources(refs: { a: DiffRef | null; b: DiffRef | null; c: DiffRef | null }): void {
    (['a', 'b', 'c'] as Side[]).forEach((side) => {
      const ref = refs[side];
      if (!ref || isTextRef(ref)) return;
      const key = JSON.stringify(ref);
      const list = [
        { ref, at: Date.now() },
        ...recentSources.value[side].filter((r) => JSON.stringify(r.ref) !== key),
      ].slice(0, RECENT_LIMIT);
      recentSources.value[side] = list;
      writePref(RECENT_KEY(side), JSON.stringify(list));
    });
  }

  const lastCompare = ref<LastCompareRecord | null>(readLastCompare());

  function writeLastCompare(
    refs: { a: DiffRef | null; b: DiffRef | null; c: DiffRef | null },
    isThreeWay: boolean,
    options: Record<string, unknown>,
  ): void {
    const rec: LastCompareRecord = {
      a: stripTextBody(refs.a),
      b: stripTextBody(refs.b),
      c: stripTextBody(refs.c),
      threeWay: isThreeWay,
      options,
      at: Date.now(),
    };
    lastCompare.value = rec;
    writePref(LAST_KEY, JSON.stringify(rec));
  }

  return {
    sideInputs,
    threeWay,
    optIgnoreWs,
    optIgnoreEol,
    optIgnoreCase,
    optGlob,
    optOnlyDiff,
    globList,
    recentSources,
    lastCompare,
    recordRecentSources,
    writeLastCompare,
  };
}
