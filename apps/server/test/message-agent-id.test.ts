/**
 * 消息级 agent_id 全链路锚点守门测试（2026-12-26，用户实报）。
 *
 * 修「底部一换智能体，历史所有回答头全跟着变」必须四处同时落地：
 *   ① server/db.ts + core/db/schema.ts 幂等加列
 *   ② llm-task-manager.ts insertMessage 唯一出口落库（显式 agentId 优先，会话 agent_id 回退）
 *   ③ routes/conversations.ts UI 查询带出 agent_id（但不进喂 LLM 的 MESSAGE_LIST_COLS）
 *   ④ ChatMessageList.vue 卡片头与「任务结果」标签按消息解析真实名字
 * 漏任何一处都表现为「历史回答仍随全局变」或「读取报 no such column」，故逐处钉死。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, '')
  .replace(/<!--[\s\S]*?-->/g, ' ');

function bodyOf(src: string, startAnchor: string): string {
  const start = src.indexOf(startAnchor);
  expect(start, `★ 找不到锚点: ${startAnchor}`).toBeGreaterThan(-1);
  const end = src.indexOf('\n}', start);
  return src.slice(start, end > 0 ? end : undefined);
}

describe('① 双库 schema 幂等迁移', () => {
  it('server/db.ts 与 core/db/schema.ts 都要给 message 加 agent_id 列', () => {
    expect(strip(read('apps/server/src/db.ts'))).toMatch(/ALTER TABLE message ADD COLUMN agent_id TEXT/);
    expect(strip(read('packages/core/src/db/schema.ts'))).toMatch(/\{\s*name:\s*'agent_id',\s*def:\s*'TEXT'\s*\}/);
  });
});

describe('② insertMessage 唯一写入出口', () => {
  const fn = bodyOf(strip(read('apps/server/src/llm-task-manager.ts')), 'export function insertMessage(');

  it('★★ INSERT 语句必须包含 agent_id 列', () => {
    expect(fn).toMatch(/INSERT INTO message \([^)]*\bagent_id\b[^)]*\)/);
  });

  it('★★ 显式 agentId 优先、会话 agent_id 回退（覆盖所有调用点）', () => {
    expect(fn).toMatch(/extra\?\.agentId/);
    expect(fn).toMatch(/SELECT agent_id FROM conversation WHERE id = \?/);
  });
});

describe('③ UI 读取带出 agent_id，且不污染 LLM 上下文', () => {
  const convRoutes = strip(read('apps/server/src/routes/conversations.ts'));
  const dbSrc = strip(read('apps/server/src/db.ts'));

  it('★★ 消息列表与单轮详情查询都带出 agent_id', () => {
    expect(convRoutes).toMatch(/SELECT \$\{MESSAGE_LIST_COLS\}, agent_id, data_view_json FROM message/);
    expect(convRoutes).toMatch(/SELECT \$\{MESSAGE_LIST_COLS\}, agent_id FROM message/);
  });

  it('★ 不进 MESSAGE_LIST_COLS（纯 UI 元数据，不占喂 LLM 的上下文）', () => {
    const cols = bodyOf(dbSrc, 'export const MESSAGE_LIST_COLS =');
    expect(cols).not.toMatch(/\bagent_id\b/);
  });
});

describe('④ 前端卡片头与「任务结果」标签按消息解析', () => {
  const vueSrc = strip(read('packages/ui/src/components/chat/ChatMessageList.vue'));

  it('★★ 卡片头头像/名字不再读全局 agentStore.selectedAgent', () => {
    expect(vueSrc).not.toMatch(/agentStore\.selectedAgent\?\.name/);
    expect(vueSrc).toMatch(/messageAgent\(vr\.round\.finalAssistant\)\.name/);
  });

  it('★★ 「任务结果」标签改为真实智能体名（不再是写死的「主智能体」）', () => {
    expect(vueSrc).not.toMatch(/<span class="main-agent-result-tag">主智能体<\/span>/);
    expect(vueSrc).toMatch(/<span class="main-agent-result-tag">\{\{\s*messageAgent\(vr\.round\.finalAssistant\)\.name\s*\}\}<\/span>/);
  });
});

describe('⑤ 前端取数/实时流不被下层剥掉 agent_id', () => {
  const storeSrc = strip(read('packages/ui/src/stores/chat.ts'));
  const typesSrc = strip(read('packages/shared/src/types/index.ts'));
  const mgrSrc = strip(read('apps/server/src/llm-task-manager.ts'));

  it('★★ rowToMsg 与 SSE message:added 都要透传 agentId（否则前端拿不到）', () => {
    const mapFn = bodyOf(storeSrc, 'function rowToMsg(');
    expect(mapFn).toMatch(/agentId:\s*r\.agent_id/);
    expect(storeSrc).toMatch(/agentId:\s*msg\.agentId/);
  });

  it('★ Message 类型声明 agentId 字段', () => {
    expect(typesSrc).toMatch(/agentId\?:\s*string\s*\|\s*null/);
  });

  it('★ 主助手占位消息 emit 时带 agentId（当轮实时显示即正确）', () => {
    expect(mgrSrc).toMatch(/type: 'message:added', message: \{ id: assistantMsgId, role: 'assistant', content: '', modelId: model\.id, agentId: task\.agentId/);
  });
});
