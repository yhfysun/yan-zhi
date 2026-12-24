// 「产物自动登记 conversation_file」的两个后置钩子（P2-3 落地示例）。
//
// 为什么把它们从 `executeTool` 里搬出来：
//   主循环原先硬编码了 `if (toolName === 'file_write') …` 与 `if (MEDIA_TOOLS.has(toolName)) …`
//   两段副作用。每新增一个"会产出文件"的工具就要回去加一段 if，且**必然漏**
//   （本项目已多次踩到"某入口忘了登记 → 文件管理里看不到"）。
//   搬成钩子后：加新工具只需在这里多注册一个（或写个新的 hooks 文件），主循环不动。

import { db } from '../db.js';
import { CONVERSATION_FILE_DDL } from '@yan-zhi/core';
import { promises as fsp } from 'node:fs';
import { guessMime } from '../utils/mime.js';
import { registerAfterToolHook, type ToolHookContext } from './tool-hooks.js';
import { collectArtifact } from './artifacts.js';

// ★ 先确保被级联引用的表存在再建触发器：触发器写在 conversation_file 上，
//   表不在时 SQLite 直接报 "no such table: main.conversation_file"，
//   而本模块是**模块加载期**执行 ⇒ 报在 import 链上，表象是别的用例莫名失败
//   （2026-12-05 CI 实报：routes/conversations 的 title_source 用例红）。
//   DDL 唯一实现仍在 core/db/schema（SCHEMA_SQL 复用同一段）。
db.exec(CONVERSATION_FILE_DDL);

db.exec(`
  CREATE TABLE IF NOT EXISTS conversation_file_task (
    file_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_conversation_file_task_task
    ON conversation_file_task(task_id, created_at);
  CREATE TRIGGER IF NOT EXISTS trg_conversation_file_task_delete
    AFTER DELETE ON conversation_file
    BEGIN
      DELETE FROM conversation_file_task WHERE file_id = OLD.id;
    END;
`);

/** 媒体生成/加工类工具（产物落会话交付目录，需登记）。与 llm-task-manager 的 MEDIA_TOOLS 同集。 */
const MEDIA_TOOLS = new Set([
  'api_image_generate', 'api_video_generate', 'api_video_status',
  'api_codex_image_generate',
  'api_tts_speak', 'api_srt_generate', 'media_compose', 'media_edit',
  // 本地 AI 配乐（music_compose）：产物是会话交付目录里的 m4a，不登记则文件管理看不到
  'music_compose',
  // 外部音乐大模型（music_generate）：整首歌产物同样在交付目录，必须登记
  'music_generate',
  // 音效库（api_sfx action=render）：合成的音效文件要能被文件管理看到
  'api_sfx',
  // 模型明确给 URL / base64 并指定文件名：保存为会话交付文件
  'api_artifact_save',
  // 剪辑渲染产物（clip_project op=render）：漏登记的表现是"成片渲染成功但文件管理里看不到"
  'clip_project',
]);

/** 工具结果是否表示"失败"（失败就不登记，避免把错误信息当产物） */
function isFailure(result: string): boolean {
  return result.startsWith('工具执行失败') || result.startsWith('工具 ');
}

/** 插入一行 conversation_file 并广播（登记失败不抛：落盘已成功，这里只丢登记） */
function registerFile(ctx: ToolHookContext, opt: {
  fileName: string; filePath: string; category: 'deliverable' | 'intermediate'; size: number;
  generatorModel?: string;
  emit: (e: { type: string; conversationId: string }) => void;
}): void {
  const cfId = 'cf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  db.prepare(
    'INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, mime_type, generator_model, size, source, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    cfId, ctx.conversationId, ctx.userId, null,
    opt.fileName, opt.filePath, opt.category,
    guessMime(opt.fileName), opt.generatorModel || null, opt.size, 'agent', ctx.assistantMsgId || null, Date.now(),
  );
  db.prepare(
    'INSERT OR REPLACE INTO conversation_file_task (file_id, task_id, created_at) VALUES (?, ?, ?)',
  ).run(cfId, ctx.taskId, Date.now());
  opt.emit({ type: 'file:registered', conversationId: ctx.conversationId });
  // ★ 工件协议（2026-10-08）：凡走本单点登记的产物，顺手采进当前子智能体运行的
  //   采集器作用域（runSubAgent 收尾据此把返回值改写为「短结论+工件清单」）。
  //   无作用域（主智能体自己产出）时静默忽略。
  collectArtifact({ id: cfId, path: opt.filePath, name: opt.fileName, category: opt.category, size: opt.size });
}

/**
 * 直接登记一个已经落盘的交付物（供确定性服务/后台任务使用，不经 LLM 工具钩子）。
 * 同一会话同一路径幂等复用旧记录；登记失败不抛错（落盘已成功，调用方不应因此判任务失败）。
 */
export async function registerArtifactFile(input: {
  conversationId: string;
  userId: string;
  filePath: string;
  category?: 'deliverable' | 'intermediate';
  name?: string;
  taskId?: string;
  source?: string;
  generatorModel?: string;
}): Promise<string | null> {
  try {
    if (!input.conversationId || !input.filePath) return null;
    const info = await fsp.stat(input.filePath);
    if (!info.isFile()) return null;
    const fileName = String(input.name || '').trim() || input.filePath.split(/[/\\]/).pop() || input.filePath;
    const category = input.category === 'intermediate' ? 'intermediate' : 'deliverable';
    const existing = db.prepare(
      'SELECT id FROM conversation_file WHERE conversation_id = ? AND path = ? LIMIT 1',
    ).get(input.conversationId, input.filePath) as { id?: string } | undefined;
    let cfId = String(existing?.id || '');
    if (cfId) {
      db.prepare(
        'UPDATE conversation_file SET category = ?, mime_type = ?, generator_model = COALESCE(?, generator_model), size = ? WHERE id = ?',
      ).run(category, guessMime(fileName), input.generatorModel || null, info.size, cfId);
    } else {
      cfId = 'cf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      db.prepare(
        'INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, mime_type, generator_model, size, source, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        cfId, input.conversationId, input.userId, null,
        fileName, input.filePath, category,
        guessMime(fileName), input.generatorModel || null, info.size, input.source || 'commerce', null, Date.now(),
      );
    }
    if (input.taskId) {
      db.prepare(
        'INSERT OR REPLACE INTO conversation_file_task (file_id, task_id, created_at) VALUES (?, ?, ?)',
      ).run(cfId, input.taskId, Date.now());
    }
    return cfId;
  } catch {
    return null;
  }
}

/**
 * 注册内置的两个产物登记钩子。
 *
 * @param emit 事件广播函数（由主循环注入：任务级 emit，前端据此刷新文件面板）
 */
export function registerArtifactHooks(emit: (ctx: ToolHookContext, e: { type: string; conversationId: string }) => void): void {
  // ① 通用 `_meta.path` → 登记（file_write / novel_tuiwen 等任何回传落盘路径的工具）
  //    ★ 为什么必须用 _meta：落盘位置由服务端按会话目录决定，模型给的 path 已不参与定位。
  //      仍用 args.path 会把**并不存在的位置**写进 conversation_file → 文件管理点开 404。
  //    ★ 2026-10-08 泛化：原钩子只认 file_write，导致 novel_tuiwen（推文成片，回传
  //      `_meta.path`+category=deliverable）的产物**既不登记也进不了工件清单** ——
  //      "任意工具只要产文件就该登记"，判据不该绑在工具名上。
  registerAfterToolHook('artifact:meta_path', async (toolName, _args, result, ctx) => {
    if (isFailure(result)) return;
    // MEDIA_TOOLS 有自己的钩子（从 result JSON 解析），避免双重登记
    if (MEDIA_TOOLS.has(toolName)) return;
    const m = ctx.meta as { path?: string; name?: string; category?: string; bytes?: number } | null;
    const filePath = String(m?.path || '');
    if (!filePath) return;
    const fileName = String(m?.name || '') || (filePath.split(/[/\\]/).pop() || filePath);
    // ★ 工具没回 bytes（或回了 0）时按磁盘真实大小补 —— 否则文件管理/预览显示「0 B」，
    //   媒体预览的降级判定还会把「未知大小」误当成「超过内嵌上限」（2026-11-02 实报）。
    let size = Number(m?.bytes) || 0;
    if (!size) {
      try { size = (await fsp.stat(filePath)).size; } catch { /* 取不到就留 0 */ }
    }
    registerFile(ctx, {
      fileName, filePath,
      category: m?.category === 'deliverable' ? 'deliverable' : 'intermediate',
      size,
      emit: (e) => emit(ctx, e),
    });
  });

  // ② 媒体产物 → 登记（产物由服务端直接写进会话交付目录；不登记则文件管理里永远看不到）
  registerAfterToolHook('artifact:media', async (toolName, _args, result, ctx) => {
    if (!MEDIA_TOOLS.has(toolName) || isFailure(result)) return;
    let media: { type?: string; file?: string; ok?: boolean; model?: string } | null = null;
    try { media = JSON.parse(result); } catch { return; }
    const filePath = String(media?.file || '');
    // 产物落盘失败时工具只回远端 URL（没有本机文件），此时无处可登记
    if (media?.ok === false || !filePath) return;
    const sep = filePath.includes('/') ? '/' : '\\';
    const fileName = filePath.split(sep).pop() || filePath;
    // 产物就在本机，取真实字节数（文件管理里显示大小而不是 0）
    let size = 0;
    try { size = (await fsp.stat(filePath)).size; } catch { /* 取不到就留 0 */ }
    registerFile(ctx, {
      fileName, filePath,
      // 生图/生视频/语音默认归交付物（用户要的东西），与 mediaTarget 的落盘分类一致
      category: 'deliverable',
      size,
      generatorModel: typeof media?.model === 'string' ? media.model.trim() : undefined,
      emit: (e) => emit(ctx, e),
    });
  });
}
