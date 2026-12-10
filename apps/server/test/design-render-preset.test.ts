/**
 * 建筑效果图预设接入守门测试（2026-12-10）。
 *
 * 背景：用户实测一下午收敛出两套提示词（见 shared/design-render-presets.ts），
 * 固化成 stylePreset 接进 api_image_generate。这里守两件事：
 *   ① 入口 resolveImagePrompt 真的读了 stylePreset（不是只改了工具 schema）；
 *   ② 预设全文拼进 prompt，用户补充要求不丢；没有 preset 时走原样（零回归）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveImagePrompt } from '../src/mcp/api-tool-executor.js';
import { getDesignRenderPreset } from '@yan-zhi/shared';

describe('建筑效果图预设 → 生图工具接入（resolveImagePrompt）', () => {
  it('无 stylePreset 时原样返回 prompt（零回归）', () => {
    expect(resolveImagePrompt({ prompt: '画一只猫' })).toBe('画一只猫');
    expect(resolveImagePrompt({ prompt: '  画一只猫  ' })).toBe('画一只猫');
  });

  it('★★★ stylePreset=modern-villa 时拼进预设全文', () => {
    const out = resolveImagePrompt({ prompt: '', stylePreset: 'modern-villa' });
    const preset = getDesignRenderPreset('modern-villa')!;
    expect(out).toBe(preset.prompt);
    expect(out).toContain('严格保持原构图');
  });

  it('补充要求保留：预设在前，补充在后', () => {
    const out = resolveImagePrompt({ prompt: '加个泳池', stylePreset: 'modern-villa' });
    expect(out).toContain('补充要求：加个泳池');
    expect(out.startsWith(getDesignRenderPreset('modern-villa')!.prompt)).toBe(true);
  });

  it('中式预设同样生效，锚点是铝合金窗框', () => {
    const out = resolveImagePrompt({ stylePreset: 'chinese-courtyard' });
    expect(out).toContain('铝合金窗框');
  });

  it('★ 未知 preset 降级为原始 prompt，不静默丢图', () => {
    expect(resolveImagePrompt({ prompt: '随手画的', stylePreset: 'hallucinated' })).toBe('随手画的');
  });

  it('非字符串 prompt 不炸', () => {
    expect(resolveImagePrompt({ prompt: 123, stylePreset: 'modern-villa' })).toBe(
      getDesignRenderPreset('modern-villa')!.prompt,
    );
  });
});

describe('Codex 订阅生图工具的建筑预设接入', () => {
  it('★★★ 工具 schema 声明了 images 和 stylePreset（模型才知道能传）', () => {
    const schema = readFileSync(resolve(__dirname, '../../../packages/core/src/tool/builtin/api-tools/subscription.ts'), 'utf8');
    const start = schema.indexOf("name: 'api_codex_image_generate'");
    expect(start).toBeGreaterThan(-1);
    const block = schema.slice(start, start + 2000);
    expect(block).toContain("stylePreset");
    expect(block).toContain("images:");
    expect(block).toContain("图生图");
  });

  it('★★★ service 有参考图时切 edits 端点（源码守门）', () => {
    const codex = readFileSync(resolve(__dirname, '../src/services/subscription-codex.ts'), 'utf8');
    expect(codex).toContain("CODEX_IMAGE_EDIT_URL");
    expect(codex).toContain("images/edits");
    const tools = readFileSync(resolve(__dirname, '../src/services/subscription-codex-tools.ts'), 'utf8');
    expect(tools).toContain("codexEndpoint(isEdit ? 'imageEdit' : 'image')");
    expect(tools).toContain('images: refs.map((image_url) => ({ image_url })');
  });
});
