/**
 * 前缀缓存友好布局守门（2027-01-01，P0-1 / P0-2 / P1-1 / P1-2）。
 *
 * 背景：实测 deepseek-flash 任务 4 轮 21 步 1.7M tok，缓存命中 9%。
 * 根因：每步会变的块（工作事实上下文 / 运行时注入）插在历史之前；system 正文每步重建；
 *       常态裁剪随 keepRecent 窗口滑动每步改写老消息 → 前缀被反复打断。
 *
 * 钉四件事：
 *   ① 纯逻辑：tail 布局 = 稳定前缀（system/stable/history）在前、变动块在后，动态块变化不影响前缀；
 *   ② 主循环走 assemblePromptMessages + resolvePromptCacheMode，动态块进 dynamicLayers；
 *   ③ system 正文在任务开跑前冻结一次（不再每步 formatPrunablePrompt 重建）；
 *   ④ context-view 未超阈值时不改写历史（rewriteStale 闸门），仍保留压缩判定顺序。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assemblePromptMessages, resolvePromptCacheMode, isPrefixFriendlyMode } from '../src/services/prompt-layout.js';

const SERVER_SRC = resolve(__dirname, '..');
const REPO = resolve(SERVER_SRC, '..', '..');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const LTM = strip(readFileSync(resolve(REPO, 'apps/server/src/llm-task-manager.ts'), 'utf8'));
const CV = strip(readFileSync(resolve(REPO, 'apps/server/src/services/context-view.ts'), 'utf8'));

function anchor(code: string, needle: string, label: string): number {
  const i = code.indexOf(needle);
  expect(i, `★ 锚点失效（源码结构变了，测试需同步）：${label}`).toBeGreaterThan(-1);
  return i;
}

describe('① 提示词布局（纯逻辑）', () => {
  const msg = (id: string) => ({ id, role: 'user', content: id });

  it('默认 tail；YZ_PROMPT_CACHE_MODE=legacy 才回退', () => {
    expect(resolvePromptCacheMode({})).toBe('tail');
    expect(resolvePromptCacheMode({ YZ_PROMPT_CACHE_MODE: 'legacy' })).toBe('legacy');
    expect(resolvePromptCacheMode({ YZ_PROMPT_CACHE_MODE: 'TAIL' })).toBe('tail');
    expect(isPrefixFriendlyMode({})).toBe(true);
    expect(isPrefixFriendlyMode({ YZ_PROMPT_CACHE_MODE: 'legacy' })).toBe(false);
  });

  it('tail：稳定前缀在前、变动块在历史之后（顺序断言）', () => {
    const out = assemblePromptMessages({
      mode: 'tail',
      system: msg('sys'),
      stableLayers: [msg('dynmem')],
      dynamicLayers: [msg('working'), msg('runtime')],
      history: [msg('h1'), msg('h2')],
    });
    expect(out.map((m) => m.id)).toEqual(['sys', 'dynmem', 'h1', 'h2', 'working', 'runtime']);
  });

  it('★ 动态块变化不影响前缀：相邻两轮的 [system,stable,history] 逐字节一致', () => {
    const build = (step: number, dyn: string) => assemblePromptMessages({
      mode: 'tail',
      system: { id: 'sys', role: 'system', content: 'S' },
      stableLayers: [{ id: 'dynmem', role: 'system', content: 'M' }],
      dynamicLayers: [{ id: `working-${step}`, role: 'system', content: dyn }],
      history: [{ id: 'h1', role: 'user', content: 'q1' }],
    });
    const a = build(1, 'facts-A');
    const b = build(2, 'facts-B-changed');
    const prefixOf = (arr: typeof a) => JSON.stringify(arr.slice(0, arr.length - 1));
    expect(prefixOf(a), '★ 动态块变化改到了它前面的内容（前缀被打断）').toBe(prefixOf(b));
  });

  it('legacy 保持旧顺序（回退路径）', () => {
    const out = assemblePromptMessages({
      mode: 'legacy',
      system: msg('sys'),
      stableLayers: [msg('dynmem')],
      dynamicLayers: [msg('working'), msg('runtime')],
      history: [msg('h1')],
    });
    expect(out.map((m) => m.id)).toEqual(['sys', 'dynmem', 'working', 'runtime', 'h1']);
  });
});

describe('② 主循环接线', () => {
  it('★ 用 assemblePromptMessages 组装（带 mode: promptCacheMode）', () => {
    const call = anchor(LTM, 'assemblePromptMessages<Message>({', '主循环消息组装');
    const win = LTM.slice(call, call + 400);
    expect(win).toMatch(/mode:\s*promptCacheMode/);
    expect(win).toMatch(/dynamicLayers/);
    expect(win).toMatch(/history:/);
  });

  it('★ 工作事实上下文与运行时注入必须进 dynamicLayers（不再直接 push 到 llmMessages）', () => {
    const call = anchor(LTM, 'assemblePromptMessages<Message>({', '主循环消息组装');
    const before = LTM.slice(Math.max(0, call - 4000), call);
    expect(before, '★ working-context 还在直接 push llmMessages（会被插到历史前）').not.toMatch(/llmMessages\.push\(\{\s*id:\s*`working-context/);
    expect(before).toMatch(/dynamicLayers\.push\(\{[\s\S]{0,200}working-context/);
    expect(before).toMatch(/dynamicLayers\.push\(\{[\s\S]{0,200}runtime-context/);
  });

  it('★ system 正文冻结：frozenSystemPrompt 在批循环之前只算一次', () => {
    const batchLoop = anchor(LTM, 'for (let batch = 0; batch <= autoContinueHardCap; batch++)', '批循环');
    const frozen = anchor(LTM, 'const frozenSystemPrompt =', '冻结 system');
    expect(frozen, '★ frozenSystemPrompt 必须定义在批循环之前（任务内只算一次）').toBeLessThan(batchLoop);
    const after = LTM.slice(batchLoop, batchLoop + 15000);
    expect(after, '★ 步骤内仍在重建 prunedPrompt（system 每步变化 → 前缀失效）').not.toMatch(/const prunedPrompt = formatPrunablePrompt\(/);
  });
});

describe('③ 历史改写闸门（P1-2）', () => {
  it('★ 未超阈值时不改写历史：rewriteStale 以 isPrefixFriendlyMode 与 tokenCount>trigger 为条件', () => {
    const gate = anchor(CV, 'const rewriteStale =', 'rewriteStale 闸门');
    const line = CV.slice(gate, gate + 200);
    expect(line).toMatch(/isPrefixFriendlyMode\(\)/);
    expect(line).toMatch(/tokenCount\(payload\)\s*>\s*trigger/);
  });

  it('★ 常态裁剪仍在压缩判定之前（顺序不被破坏）', () => {
    const i = CV.indexOf('capStaleToolResults(');
    const j = CV.indexOf('needsCompression(');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(-1);
    expect(i).toBeLessThan(j);
  });
});

describe('④ 图片注入不重写历史（P2 前缀缓存）', () => {
  it('★ 已注入图片按消息 id 落定（sticky），后续步骤不再改选/撤回', () => {
    const fn = anchor(LTM, 'async function attachImagesToMessages(', 'attachImagesToMessages');
    const body = LTM.slice(fn, fn + 6000);
    expect(body, '★ 缺少任务内 sticky 图片缓存（窗口滑动会撤回老消息的图 → 改写历史 → 前缀断）')
      .toMatch(/stickyImagePartsByTask/);
    expect(body).toMatch(/sticky\.set\(m\.id,\s*parts\)/);
    expect(body).toMatch(/sticky\?\.has\(m\.id\)\)\s*continue/);
    expect(body, '★ sticky 图片必须按预算上限封顶（否则上下文无限涨）')
      .toMatch(/IMAGE_INJECT_MAX_TOTAL\s*-\s*stickyImages/);
  });
});
