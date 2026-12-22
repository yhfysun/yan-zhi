import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_MODELS,
  TIANCAI_GPT_IMAGE_MODEL_IDS,
  assertHttpsWebSessionUrl,
  findTiancaiWebSessionModel,
  isTiancaiGptImageModel,
  normalizeWebSessionSelectors,
} from './web-session.js';

describe('网页会话配置', () => {
  it('只允许 HTTPS，本机调试地址除外', () => {
    expect(assertHttpsWebSessionUrl('https://example.com/', '站点地址')).toBe('https://example.com');
    expect(assertHttpsWebSessionUrl('http://127.0.0.1:3000/', '站点地址')).toBe('http://127.0.0.1:3000');
    expect(() => assertHttpsWebSessionUrl('http://example.com', '站点地址')).toThrow(/HTTPS/);
  });

  it('URL 不能夹带账号密码', () => {
    expect(() => assertHttpsWebSessionUrl('https://user:secret@example.com', '站点地址')).toThrow(/用户名或密码/);
  });

  it('选择器按白名单归一化并限制长度', () => {
    const selectors = normalizeWebSessionSelectors({
      assistant: `  ${'x'.repeat(700)}  `,
      input: '#prompt',
    });
    expect(selectors.input).toBe('#prompt');
    expect(selectors.assistant).toHaveLength(500);
    expect(selectors.send).toBe(DEFAULT_WEB_SESSION_SELECTORS.send);
  });

  it('天材模型目录有唯一 ID、默认文本模型和两个图片模型', () => {
    const ids = TIANCAI_WEB_SESSION_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findTiancaiWebSessionModel('gpt-5-mini')?.default).toBe(true);
    expect(findTiancaiWebSessionModel('gpt-6.3-astra-wm')?.label).toBe('GPT-6.3 Astra');
    expect(findTiancaiWebSessionModel('gemini-4-hydrogen-plus')).toBeTruthy();
    expect(TIANCAI_WEB_SESSION_MODELS.filter((model) => model.type === 'image').map((model) => model.id))
      .toEqual(['nano-banana', 'nano-banana-pro']);
    expect(TIANCAI_GPT_IMAGE_MODEL_IDS.every((id) => findTiancaiWebSessionModel(id))).toBe(true);
    expect(isTiancaiGptImageModel('gpt-6.2-sol-wm')).toBe(true);
    expect(isTiancaiGptImageModel('nano-banana')).toBe(false);
    expect(TIANCAI_WEB_SESSION_SELECTORS.newChat).toContain('create-new-chat-button');
  });
});
