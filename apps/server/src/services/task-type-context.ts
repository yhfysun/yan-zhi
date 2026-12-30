/**
 * 任务类型 SOP 的按需读取口径（2026-12-29）。
 *
 * 系统提示词只保留「当前任务类型名 + 600 字精简摘要 + 资源目录现状」，
 * 完整 SOP（含 confirm_user 步骤约束、父类型选线引导、批次确认配置）
 * 由模型主动调用 `api_space_memory_read` 时一并带回 —— 既不常驻烧 token，
 * 也不让已绑定任务类型的目录丢失流程约束。
 */
import {
  DEFAULT_CONFIRM_BATCH_SIZE,
  formatParentTaskTypeSpecContext,
  formatTaskTypeContext,
  formatTaskTypeSpecContext,
} from '@yan-zhi/shared';
import { db, loadEffectiveTaskTypes } from '../db.js';

export function buildTaskTypeSopContext(userId: string, conversationId?: string | null): string {
  if (!conversationId) return '';
  try {
    const convRow = db.prepare('SELECT space_id, task_type FROM conversation WHERE id = ?').get(conversationId) as
      | { space_id?: string | null; task_type?: string | null }
      | undefined;
    const spaceId = convRow?.space_id;
    if (!spaceId) return '';
    const tRow = db.prepare('SELECT task_type, task_config_json FROM space WHERE id = ?').get(spaceId) as
      | { task_type?: string | null; task_config_json?: string | null }
      | undefined;
    // 任务级优先于目录级：目录换类型不得悄悄改掉老任务的线
    const taskType = convRow?.task_type || tRow?.task_type || null;
    if (!taskType) return '';
    let batchSize = DEFAULT_CONFIRM_BATCH_SIZE;
    try {
      const cfg = tRow?.task_config_json ? JSON.parse(tRow.task_config_json) : null;
      if (cfg && Number.isFinite(Number(cfg.confirmBatchSize))) batchSize = Number(cfg.confirmBatchSize);
    } catch { /* 配置损坏按默认 */ }

    const effective = loadEffectiveTaskTypes(userId);
    const hit = effective.find((t) => t.id === taskType) || null;
    const isConcrete = (t: { id: string }) =>
      t.id !== 'parent' && !effective.some((c) => c.parentId === t.id);
    const childTypes = taskType === 'parent'
      ? effective.filter(isConcrete)
      : effective.filter((t) => t.parentId === taskType);
    const parent = hit && (taskType === 'parent' || childTypes.length > 0);
    if (parent && hit) return formatParentTaskTypeSpecContext(hit, childTypes);
    if (hit) return formatTaskTypeSpecContext(hit, batchSize);
    return formatTaskTypeContext(taskType, batchSize);
  } catch {
    return '';
  }
}
