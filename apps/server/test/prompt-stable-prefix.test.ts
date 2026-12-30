// 稳定前缀守门单测（B1-1，2026-12-30）。
//
// 背景：成本文 §2.4 + llm-task-manager.ts:11712（曾因 system prompt 尾部拼精确到秒的
// 当前时间导致跨任务前缀缓存 100% 失效）。当前 prompt-section-pruning 的动态清单
// 必须位于稳定段之后，且提示词组装函数内不得引入时间戳/随机数。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyPromptBudget } from '../src/services/prompt-catalog.js';
import {
  formatPrunablePrompt,
  __resetPromptPruningState,
} from '../src/services/prompt-section-pruning.js';

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');

/** 括号配对截取函数体（跳过参数类型里的花括号，不假定单行签名） */
function extractFunctionBody(code: string, signature: string, returnMarker = '): string {'): string {
  const start = code.indexOf(signature);
  if (start < 0) return '';
  const marker = code.indexOf(returnMarker, start + signature.length);
  const brace = marker >= 0 ? marker + returnMarker.length - 1 : code.indexOf('{', start + signature.length);
  if (brace < 0) return '';
  let depth = 0;
  for (let i = brace; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(brace, i + 1);
    }
  }
  return '';
}

describe('系统提示词稳定前缀', () => {
  it('buildSystemPromptForBackend 内无时间戳/随机 ID（跨任务前缀缓存不被击穿）', () => {
    const body = extractFunctionBody(
      src('../src/llm-task-manager.ts'),
      'export function buildSystemPromptForBackend(',
    );
    expect(body.length).toBeGreaterThan(1000);
    // 剥掉注释（其中有历史踩坑说明引用了已删除的 `new Date().toLocaleString`）
    const executable = body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(executable).not.toMatch(/new Date\(|toLocaleString|Date\.now\(|Math\.random|randomUUID/);
    expect(executable).toContain('applyPromptBudget');
  });

  it('动态「可裁剪段清单」只追加在所有稳定段之后，且同状态重复构建逐字节一致', () => {
    __resetPromptPruningState();
    const stable = [
      '你是言智助手。',
      '---\n## 工作目录\nC:/work',
      '---\n## 产物目录\n.yan-zhi/tasks',
    ].join('\n\n');
    const first = formatPrunablePrompt(stable, new Set(), 'conv-prefix-1').text;
    const second = formatPrunablePrompt(stable, new Set(), 'conv-prefix-1').text;
    expect(first).toBe(second);
    // splitPromptSections 消费 `---` 分隔线并以 `\n\n` 重接，稳定段正文顺序与内容不变
    expect(first.startsWith('你是言智助手。\n\n## 工作目录\nC:/work\n\n## 产物目录\n.yan-zhi/tasks')).toBe(true);
    // 清单出现在尾部，不插在稳定段之间
    expect(first.indexOf('## 提示词自裁剪（按需）')).toBeGreaterThan(first.indexOf('## 产物目录'));
  });

  it('applyPromptBudget 超预算只丢尾部低优先级段，保留段逐字节不变', () => {
    const parts = ['核心角色', '工具目录', '规则入口', 'X'.repeat(10000)];
    const full = applyPromptBudget(parts, 10000).text;
    const clipped = applyPromptBudget(parts, 200).text;
    expect(clipped).toContain('省略 1 段');
    const head = clipped.split('（本次已按上下文预算省略')[0].trim();
    expect(full.startsWith(head)).toBe(true);
  });
});
