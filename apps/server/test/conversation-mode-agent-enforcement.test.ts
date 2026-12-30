/**
 * 会话/任务主智能体模式强制 —— 全入口守门（2026-12-30 全链路收口）。
 *
 * 现场：办公模式卡片头显示「全科学习陪练」，实际执行「日常办公助手」。
 * 根因：POST /api/conversations 与 PATCH /api/conversations/:id 直接采信前端 agentId，
 * 只有 POST /api/llm/tasks 与 chat-ws 强制了 mode-agent；且后端/前端各持一份映射表。
 * 本测试钉住所有写入会话 agent_id 的主链路入口都必须经 shared 的 resolveAllowedModeAgentId 归位。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAllowedModeAgentId, resolveModeAgentIdByMode } from '../src/services/mode-agent.js';

const SERVER_SRC = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(SERVER_SRC, p), 'utf8');
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

describe('后端会话/任务主智能体按模式强制', () => {
  it('★★★ POST /api/conversations 必须按模式归位，不直接落前端 agentId', () => {
    const src = strip(read('src/routes/conversations.ts'));
    const post = src.slice(src.indexOf("router.post('/',"), src.indexOf("router.post('/:id/fork'"));
    expect(post).toContain('resolveAllowedModeAgentId(resolvedMode, agentId)');
    expect(post).not.toMatch(/\.run\([^)]*agentId\s*[,)]/);
  });

  it('★★★ PATCH /api/conversations/:id 改 agentId 也必须按会话 mode 归位', () => {
    const src = strip(read('src/routes/conversations.ts'));
    const patch = src.slice(src.indexOf("router.patch('/:id',"), src.indexOf("router.delete('/clear'"));
    expect(patch).toContain('resolveAllowedModeAgentId(existing.mode, req.body.agentId)');
    expect(patch).not.toContain("agentId: 'agent_id'");
  });

  it('★★ 分叉会话不得继承源会话可能存在的串台 agentId', () => {
    const src = strip(read('src/routes/conversations.ts'));
    const fork = src.slice(src.indexOf("router.post('/:id/fork'"), src.indexOf("router.patch('/:id'"));
    expect(fork).toContain('resolveAllowedModeAgentId(src.mode');
  });

  it('★★ 两个任务入口（HTTP / WS）均按会话 mode 解析主智能体', () => {
    const tasks = strip(read('src/routes/llm-tasks.ts'));
    const ws = strip(read('src/chat-ws.ts'));
    expect(tasks).toContain('resolveModeAgentIdByMode(convRow?.mode)');
    expect(ws).toContain('resolveModeAgentIdByMode(convRow?.mode)');
    expect(tasks).toContain('UPDATE conversation SET agent_id = ? WHERE id = ?');
    expect(ws).toContain('UPDATE conversation SET agent_id = ? WHERE id = ?');
  });

  it('★ 网页连接器专用智能体是唯一显式例外', () => {
    const src = strip(read('src/routes/conversations.ts'));
    expect(src).toContain('agentId === WEB_CONNECTOR_AGENT_ID');
    const tasks = strip(read('src/routes/llm-tasks.ts'));
    expect(tasks).toContain("'a_builtin_web_connector_agent'");
  });

  it('归位函数对办公/学习/未知模式的解析符合共享契约', () => {
    expect(resolveAllowedModeAgentId('office', 'a_builtin_learning_subject_coach')).toBe('a_default_assistant');
    expect(resolveAllowedModeAgentId('learning', 'a_builtin_learning_coach')).toBe('a_builtin_learning_coach');
    expect(resolveModeAgentIdByMode('office')).toBe('a_default_assistant');
  });
});
