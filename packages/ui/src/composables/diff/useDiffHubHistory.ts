/**
 * useDiffHubHistory.ts —— 对比历史的加载 / 恢复 / 删除（「重开」语义）
 *
 * 为什么拆出来：
 *   历史这块最容易出事：**会话只存引用与选项、不存两侧内容**，所以"恢复"不能回放旧结果，
 *   必须重新跑 /diff/compare；而 `{text}` 引用连正文都不入库，照旧拿空串重跑会把差异算成
 *   "整篇被删空"（用户顺手写回就把文件清空了）。这套语义必须集中在一处、写清理由，
 *   散在 3000 行的视图里没人敢动。
 *
 * ★ 契约：
 *   · 恢复 = 灌回 A/B/C 引用与选项 → 关抽屉 → **重跑 /diff/compare**（复用旧结果一律禁止）；
 *   · 文本侧正文缺失（textBytes / textOmitted 但 body 为空）→ 提示重新粘贴 + 聚焦该侧，**不发请求**；
 *   · 删除只删记录（DELETE /diff/sessions/:id），404 视为已清理并从本地列表移除；
 *   · 状态（open/loading/error/sessions/deletingId）由本组合式持有，调用方只读与触发。
 */
import { nextTick, ref, type Ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';
import {
  isTextBodyMissing, isTextRef,
  type DiffRef, type Side, type SideInput,
} from './useDiffHubStorage';

/**
 * GET /diff/sessions?limit=30 的 items[]（与后端 diff_sessions 表逐字段对齐）。
 * ★ 会话只存**引用与选项**，不存两侧内容、也不存对比结果 —— 所以"恢复"必须重跑对比。
 */
export interface DiffSessionItem {
  id: string;
  /** text / dir / threeway */
  kind: string;
  aRef: DiffRef | null;
  bRef: DiffRef | null;
  cRef?: DiffRef | null;
  /** CompareOptions（后端 normalizeOptions 后的形态） */
  options?: Record<string, unknown> | null;
  /** 目录：{added,removed,modified,unchanged,total}；文本：{added,deleted,truncated} */
  summary?: Record<string, unknown> | null;
  aRoot?: string | null;
  bRoot?: string | null;
  createdAt: number;
}

/** 选项条那五个开关（恢复历史时按"当时的对比口径"灌回去） */
export interface DiffOptionRefs {
  ignoreWs: Ref<boolean>;
  ignoreEol: Ref<boolean>;
  ignoreCase: Ref<boolean>;
  glob: Ref<string>;
  onlyDiff: Ref<boolean>;
}

export interface UseDiffHubHistoryDeps {
  /** 三侧输入状态（由 useDiffHubStorage 持有）：恢复时要往里写引用 */
  sideInputs: Record<Side, SideInput>;
  threeWay: Ref<boolean>;
  options: DiffOptionRefs;
  /** 重开语义：恢复完一律重跑对比（调用方的 runCompare） */
  runCompare: () => Promise<unknown>;
  /** 文本正文缺失时聚焦那一侧的 textarea，用户可直接粘贴 */
  focusSide: (side: Side, kind: 'path' | 'text') => void;
  /**
   * 恢复期间置 true：调用方据此挂起「选项已改」提示与目录模式的 300ms 自动重跑
   * （否则成批写入选项会顺手触发一次多余对比）。
   */
  setRestoring: (value: boolean) => void;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useDiffHubHistory(deps: UseDiffHubHistoryDeps) {
  const { sideInputs, threeWay, options } = deps;

  const historyOpen = ref(false);
  /** 是否成功取到过一次列表：决定按钮上显不显示条数（没取过就显示 0 会误导） */
  const historyLoaded = ref(false);
  const historyLoading = ref(false);
  const historyError = ref('');
  const sessions = ref<DiffSessionItem[]>([]);
  /** 正在删除的会话 id：只禁用那一行的按钮，不阻塞其它行 */
  const deletingId = ref('');

  function openHistory(): void {
    historyOpen.value = true;
    void loadHistory();
  }

  /** 拉最近 30 条。失败必须在抽屉里可见（错误态 + 重试），不能静默成"没有历史" */
  async function loadHistory(): Promise<void> {
    historyLoading.value = true;
    historyError.value = '';
    try {
      const r = await api.get<{ items?: DiffSessionItem[] }>('/diff/sessions?limit=30');
      if ('error' in r) {
        historyError.value = r.status === 404
          ? '加载对比历史失败：会话不存在或已清理（也可能当前服务端还没有历史接口）。'
          : `加载对比历史失败：${r.error}`;
        return;
      }
      sessions.value = Array.isArray(r.data?.items) ? r.data.items : [];
      historyLoaded.value = true;
    } catch (e) {
      historyError.value = `加载对比历史失败：${errText(e)}`;
    } finally {
      historyLoading.value = false;
    }
  }

  /** 删除一条历史（只删记录，不动磁盘）；成功后本地移除，不整表重拉 */
  async function removeSession(s: DiffSessionItem): Promise<void> {
    if (deletingId.value) return;
    deletingId.value = s.id;
    try {
      const r = await api.delete<{ ok?: boolean }>(`/diff/sessions/${encodeURIComponent(s.id)}`);
      if ('error' in r) {
        // 404 = 会话不存在/已被清理（或跨用户取不到）：本地也移除，别让用户反复点一条死记录
        if (r.status === 404) {
          sessions.value = sessions.value.filter((item) => item.id !== s.id);
          ElMessage.info('该历史会话不存在或已清理，已从列表移除');
          return;
        }
        ElMessage.error(`删除历史失败：${r.error}`);
        return;
      }
      sessions.value = sessions.value.filter((item) => item.id !== s.id);
    } catch (e) {
      ElMessage.error(`删除历史失败：${errText(e)}`);
    } finally {
      deletingId.value = '';
    }
  }

  /**
   * 点一条历史 = 恢复 A/B/C 引用与选项，然后**重新跑 /diff/compare**。
   *
   * ★ 为什么重跑而不是回放后端存的结果（即"重开"语义）：
   *   ① 会话只存引用（Ref）与选项，本来就不存两侧内容或对比结果，没有可回放的东西；
   *   ② 即便存了也不能用 —— 盘上文件可能早就变了，回放旧差异会让用户看到过期内容；
   *      更危险的是写回基线（baseline）会沿用旧文本 → 后端 409 或覆盖成错误内容；
   *   ③ 重跑得到的是"此刻的对比"，与用户重新填一遍来源再点「开始对比」完全等价。
   *
   * ★ 文本侧例外（后端契约 2026-12-14）：`{text}` 引用的**正文不入库**，历史里只有
   *   textBytes/textOmitted。若照旧拿空串重跑，会把差异算成"整篇被删空"，
   *   用户还可能顺手写回把文件清空 —— 所以遇到这种侧只恢复类型并聚焦输入框，
   *   提示重新粘贴，**不发对比**；其余侧照常恢复。
   */
  async function restoreSession(s: DiffSessionItem): Promise<void> {
    // 恢复会成批写入引用与选项：这期间不要让"选项已改"的提示与目录自动重跑插进来
    deps.setRestoring(true);
    try {
      const wantThree = Boolean(s.cRef) || s.kind === 'threeway';
      const sides: Array<[Side, DiffRef | null | undefined]> = [['a', s.aRef], ['b', s.bRef]];
      if (wantThree) sides.push(['c', s.cRef]);
      const missingText: Side[] = [];
      for (const [side, ref] of sides) {
        applyRefToSide(side, ref);
        if (isTextBodyMissing(ref)) missingText.push(side);
      }
      threeWay.value = wantThree;
      applySessionOptions(s.options);
      historyOpen.value = false;

      if (missingText.length) {
        const tags = missingText.map((side) => side.toUpperCase()).join(' / ');
        ElMessage.warning(
          `${tags} 侧是粘贴文本，未随会话保存，请重新粘贴后再点「开始对比」。其余来源与选项已恢复。`,
        );
        // 等抽屉关闭 / 来源栏切到「文本」并渲染出 textarea 后再聚焦，用户可直接粘贴
        await nextTick();
        deps.focusSide(missingText[0], 'text');
        return;
      }
      // 路径是目录还是文件，交给 runCompare 的前置校验现探一次（这里不重复发 /diff/stat）
      await deps.runCompare();
    } finally {
      deps.setRestoring(false);
    }
  }

  /** DiffRef → 该侧输入状态；先清空全部字段，避免上一类型的值被当成新类型发出去 */
  function applyRefToSide(side: Side, ref: DiffRef | null | undefined): void {
    const s = sideInputs[side];
    s.path = '';
    s.text = '';
    s.snapshot = '';
    s.gitRepo = '';
    s.gitPath = '';
    s.gitRef = 'HEAD';
    s.type = 'text';
    const r = ref ?? {};
    // 判别顺序与后端 resolveRef 一致：text > snapshot > git > path
    if (isTextRef(r)) {
      s.type = 'text';
      // 正文没入库（text 为 null/省略）时留空，由 restoreSession 提示用户重新粘贴
      s.text = typeof r.text === 'string' ? r.text : '';
      return;
    }
    if (r.snapshot) {
      s.type = 'snapshot';
      s.snapshot = String(r.snapshot);
      return;
    }
    if (r.git) {
      s.type = 'git';
      s.gitRepo = String(r.git.repo || '');
      s.gitPath = String(r.git.path || '');
      s.gitRef = String(r.git.ref || 'HEAD');
      return;
    }
    if (r.path) {
      s.type = 'path';
      s.path = String(r.path);
      return;
    }
    // 引用缺省（如两路会话的 C 侧）：保持空文本，不把 A/B 的值串进来
  }

  /** 历史里的 options（CompareOptions）灌回选项条 —— 恢复的是"当时的对比口径" */
  function applySessionOptions(raw: Record<string, unknown> | null | undefined): void {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.ignoreWhitespace === 'boolean') options.ignoreWs.value = raw.ignoreWhitespace;
    if (typeof raw.ignoreEol === 'boolean') options.ignoreEol.value = raw.ignoreEol;
    if (typeof raw.ignoreCase === 'boolean') options.ignoreCase.value = raw.ignoreCase;
    if (Array.isArray(raw.ignorePatterns)) {
      options.glob.value = raw.ignorePatterns.map((p) => String(p)).filter(Boolean).join(', ');
    }
    if (typeof raw.includeUnchanged === 'boolean') options.onlyDiff.value = !raw.includeUnchanged;
  }

  return {
    historyOpen,
    historyLoaded,
    historyLoading,
    historyError,
    sessions,
    deletingId,
    openHistory,
    loadHistory,
    removeSession,
    restoreSession,
    applyRefToSide,
  };
}
