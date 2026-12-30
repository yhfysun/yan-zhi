/**
 * 系统提示词「模型自裁剪」守门测试（2026-12-29）。
 *
 * 钉四件事：
 *   ① 拆段稳定编号 + 身份/工具协议段受保护；
 *   ② 剔除后下一次请求不再发送该段，恢复后回来，重复调用幂等；
 *   ③ 裁剪/恢复工具不无条件常驻，改由智能体挂载 + 分类按需激活；
 *   ④ 受保护段与不存在段号一律忽略，不会剪掉执行协议。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  splitPromptSections,
  formatPrunablePrompt,
  prunePromptSections,
  restorePromptSections,
  getPrunedPromptSections,
  __resetPromptPruningState,
  PROMPT_PRUNE_TOOL_DEF,
  PROMPT_RESTORE_TOOL_DEF,
} from '../src/services/prompt-section-pruning.js';
import { TOOL_ROUTE_CORE } from '../src/services/tool-router.js';
import { namespaceOfTool } from '../src/services/tool-presentation.js';

const SAMPLE = [
  '你是言智智能助手。',
  '',
  '---',
  '## 工作目录',
  '当前工作目录：C:/work',
  '',
  '---',
  '## 规则与历史上下文（按需）',
  '项目规则用 file_read 读取。',
  '',
  '---',
  '## 工具调用（文本模式）',
  '[TOOL_CALL]{"name":"file_read","arguments":{}}[/TOOL_CALL]',
].join('\n');

beforeEach(() => __resetPromptPruningState());

describe('splitPromptSections', () => {
  it('按 --- 与 ## 拆段，编号稳定，身份与工具协议受保护', () => {
    const sections = splitPromptSections(SAMPLE);
    expect(sections.map((s) => s.id)).toEqual(['S:0', 'S:1', 'S:2', 'S:3']);
    expect(sections.map((s) => s.label)).toEqual(['前导说明', '工作目录', '规则与历史上下文（按需）', '工具调用（文本模式）']);
    expect(sections[0].protected).toBe(true);
    expect(sections[3].protected).toBe(true);
    expect(sections[1].protected).toBe(false);
    expect(sections[2].protected).toBe(false);
  });
});

describe('formatPrunablePrompt + 会话裁剪状态', () => {
  it('剔除 S:1 后该段正文从下一次请求消失，恢复后回来', () => {
    const first = formatPrunablePrompt(SAMPLE, getPrunedPromptSections('c1'), 'c1');
    expect(first.text).toContain('当前工作目录：C:/work');
    expect(first.text).toContain('当前可裁剪段：S:1 工作目录；S:2 规则与历史上下文（按需）');
    expect(first.text).toContain(PROMPT_PRUNE_TOOL_DEF.name);

    const r = prunePromptSections('c1', ['S:1'], SAMPLE);
    expect(r.pruned).toEqual(['S:1']);
    const second = formatPrunablePrompt(SAMPLE, getPrunedPromptSections('c1'), 'c1');
    expect(second.text).not.toContain('当前工作目录：C:/work');
    expect(second.text).toContain('项目规则用 file_read 读取。');
    expect(second.text).toContain('已按模型判断剔除 1 段无关提示词：S:1');

    expect(restorePromptSections('c1', { ids: ['S:1'] }).restored).toEqual(['S:1']);
    const third = formatPrunablePrompt(SAMPLE, getPrunedPromptSections('c1'), 'c1');
    expect(third.text).toContain('当前工作目录：C:/work');
    expect(third.text).not.toContain('已按模型判断剔除');
  });

  it('★ 幂等：重复格式化不会叠加自裁剪清单，也不会把剔除说明变成新段', () => {
    const a = formatPrunablePrompt(SAMPLE, new Set(), 'c2').text;
    const b = formatPrunablePrompt(a, new Set(), 'c2').text;
    expect(b).toBe(a);
    expect((b.match(/## 提示词自裁剪（按需）/g) || []).length).toBe(1);
  });

  it('★ 受保护段与不存在段号一律忽略', () => {
    const r = prunePromptSections('c3', ['S:0', 'S:3', 'S:99', 'S:2'], SAMPLE);
    expect(r.pruned).toEqual(['S:2']);
    expect(r.ignored).toEqual(['S:0', 'S:3', 'S:99']);
    expect(getPrunedPromptSections('c3').has('S:0')).toBe(false);
    expect(getPrunedPromptSections('c3').has('S:3')).toBe(false);
    const out = formatPrunablePrompt(SAMPLE, getPrunedPromptSections('c3'), 'c3').text;
    expect(out).toContain('[TOOL_CALL]');
    expect(out).not.toContain('项目规则用 file_read 读取。');
  });

  it('★ all=true 恢复全部段；会话之间互不串扰', () => {
    prunePromptSections('c4', ['S:1', 'S:2'], SAMPLE);
    prunePromptSections('c5', ['S:1'], SAMPLE);
    expect(getPrunedPromptSections('c4').size).toBe(2);
    expect(getPrunedPromptSections('c5').size).toBe(1);
    expect(restorePromptSections('c4', { all: true }).restored.sort()).toEqual(['S:1', 'S:2']);
    expect(getPrunedPromptSections('c4').size).toBe(0);
    expect(getPrunedPromptSections('c5').size).toBe(1);
  });
});

describe('工具面挂载接线', () => {
  it('裁剪/恢复工具不再无条件常驻，改由智能体挂载 + 分类激活', () => {
    expect(TOOL_ROUTE_CORE.has(PROMPT_PRUNE_TOOL_DEF.name)).toBe(false);
    expect(TOOL_ROUTE_CORE.has(PROMPT_RESTORE_TOOL_DEF.name)).toBe(false);
    expect(namespaceOfTool(PROMPT_PRUNE_TOOL_DEF.name)).toBe('cat:admin');
    expect(PROMPT_PRUNE_TOOL_DEF.inputSchema.required).toEqual(['ids']);
  });
});
