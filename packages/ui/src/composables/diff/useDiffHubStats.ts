/**
 * useDiffHubStats.ts —— 目录条目行数统计（POST /diff/stats，一次 ≤100 条）
 *
 * 为什么拆出来：
 *   这块看着只是一个请求，但有三条容易被改坏的约束，值得单独成文件写清楚：
 *     · 一次最多 100 条（后端上限），多出来的由用户再点一次，不在这里偷偷分批；
 *     · **失败不清空**已算结果：用户已经看到的部分仍然有效，重试只补缺的键；
 *       单项失败（读不了 / 二进制 / 超限）服务端用 {rel,error} 回，跳过并汇总提示；
 *     · 响应回来时若目录来源已经变了（又对比了一次），**丢弃**这批结果，
 *       别把旧行数塞进新列表张冠李戴。
 *
 * ★ 与 /diff/compare 的协作：行数不是对比结果的一部分，目录来源变化后由调用方
 *   `clearStats()`（或在根没变时保留其它条目）—— 这两种时机留在视图层，本组合式只管请求。
 */
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';

/** POST /diff/stats 的 items[]：每项要么是行数，要么是 {rel,error}（失败项） */
export interface DirLineStat {
  added: number;
  deleted: number;
  truncated?: boolean;
}

/** 目录对比的两个根：响应回来时用来判断"来源是否已经变了" */
export interface DirStatsRoots {
  aRoot: string;
  bRoot: string;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * @param currentRoots 取"此刻"的目录来源（可能为 null：还没对比过）
 *   用 getter 而不是值：请求是异步的，回来时要以调用方的最新状态为准。
 */
export function useDiffHubStats(currentRoots: () => DirStatsRoots | null) {
  /** 目录条目行数（rel → +N −M）。没有键 = 尚未计算（表格显示 —，不是 0） */
  const dirStats = ref<Record<string, DirLineStat>>({});
  const statsLoading = ref(false);

  /** 结果已清空 / 来源变了：旧行数不再有对应条目 */
  function clearStats(): void {
    dirStats.value = {};
  }

  async function requestDirStats(rels: string[]): Promise<void> {
    const dir = currentRoots();
    if (!dir || statsLoading.value) return;
    const list = (Array.isArray(rels) ? rels : [])
      .filter((rel): rel is string => typeof rel === 'string' && rel.length > 0)
      .slice(0, 100);
    if (!list.length) return;
    statsLoading.value = true;
    try {
      const r = await api.post<{ items?: Array<Record<string, unknown>> }>('/diff/stats', {
        aRoot: dir.aRoot,
        bRoot: dir.bRoot,
        rels: list,
      });
      if ('error' in r) {
        ElMessage.error(`计算行数失败：${r.error}`);
        return;
      }
      const current = currentRoots();
      if (!current || current.aRoot !== dir.aRoot || current.bRoot !== dir.bRoot) return;
      const next = { ...dirStats.value };
      let failed = 0;
      const items = Array.isArray(r.data?.items) ? r.data.items : [];
      for (const it of items) {
        const rel = typeof it?.rel === 'string' ? it.rel : '';
        if (!rel) continue;
        if (typeof it.error === 'string' && it.error) {
          failed += 1;
          continue;
        }
        next[rel] = {
          added: Number(it.added) || 0,
          deleted: Number(it.deleted) || 0,
          truncated: Boolean(it.truncated),
        };
      }
      dirStats.value = next;
      if (failed) ElMessage.warning(`${failed} 个文件的行数计算失败（已算出的结果保留）`);
    } catch (e) {
      ElMessage.error(`计算行数失败：${errText(e)}`);
    } finally {
      statsLoading.value = false;
    }
  }

  return { dirStats, statsLoading, requestDirStats, clearStats };
}
