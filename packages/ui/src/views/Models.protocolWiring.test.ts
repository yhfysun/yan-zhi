/**
 * 连通性测试必须按「表单当前协议」发鉴权头（2026-12-18 用户实报）。
 *
 * 编辑已有平台时协议可能尚未保存：后端若回退读库里的旧协议，会把 Anthropic 的
 * x-api-key 发到新选的 OpenAI/Responses 端点，讯飞星辰 /v1 直接 403。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const UI_SRC = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(UI_SRC, rel), 'utf8');

describe('平台连通性测试 · 协议透传接线', () => {
  it('Models.vue 的测试连接 / 单 Token 测试 / 拉取预览都带表单当前协议', () => {
    const src = read('views/Models.vue');
    expect((src.match(/protocol:\s*form\.value\.protocol/g) || []).length).toBeGreaterThanOrEqual(3);
  });

  it('其余平台配置入口也不使用后端旧协议（各自传自己的表单协议）', () => {
    expect(read('components/CustomModelDialog.vue')).toMatch(/protocol:\s*form\.apiFormat/);
    expect(read('components/AddPresetDialog.vue')).toMatch(/protocol:\s*form\.protocol/);
    expect(read('components/PlatformConfigCard.vue')).toMatch(/protocol:\s*form\.protocol/);
    expect(read('components/chat/ChatDialogs.vue')).toMatch(/protocol:\s*f\.protocol/);
  });

  it('平台配置入口都提供 Google Gemini 原生协议', () => {
    for (const file of [
      'views/Models.vue',
      'components/CustomModelDialog.vue',
      'components/AddPresetDialog.vue',
      'components/PlatformConfigCard.vue',
      'components/chat/ChatDialogs.vue',
    ]) {
      expect(read(file), file).toMatch(/value="gemini"|value:\s*'gemini'/);
    }
  });
});
