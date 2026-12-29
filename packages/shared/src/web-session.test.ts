import { describe, expect, it } from 'vitest';
import {
  CHATGPT_WEB_SESSION_DEFAULTS,
  CLAUDE_WEB_SESSION_DEFAULTS,
  DEEPSEEK_WEB_SESSION_DEFAULTS,
  DEFAULT_WEB_SESSION_SELECTORS,
  DOUBAO_WEB_SESSION_DEFAULTS,
  GEMINI_WEB_SESSION_DEFAULTS,
  QWEN_WEB_SESSION_DEFAULTS,
  TIANCAI_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_MODELS,
  TIANCAI_GPT_IMAGE_MODEL_IDS,
  WEB_SESSION_PROVIDER_TEMPLATES,
  assertHttpsWebSessionUrl,
  findWebSessionModel,
  findWebSessionTemplate,
  findTiancaiWebSessionModel,
  isTiancaiGptImageModel,
  normalizeWebSessionSelectors,
  providerPresetKeyForWebSession,
  webSessionModelsForPreset,
  webSessionPresetFromProviderPresetKey,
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

  it('AFS、国内与海外网页模板都有可配置入口', () => {
    expect(findWebSessionTemplate('afs')).toMatchObject({
      name: 'AFS 网页版',
      verified: false,
    });
    expect(findWebSessionTemplate('afs')?.note).toContain('实际站点');
    expect(findWebSessionTemplate('doubao')?.siteUrl).toBe(DOUBAO_WEB_SESSION_DEFAULTS.siteUrl);
    expect(findWebSessionTemplate('qwen')?.siteUrl).toBe(QWEN_WEB_SESSION_DEFAULTS.siteUrl);
    expect(findWebSessionTemplate('deepseek')?.loginUrl).toBe(DEEPSEEK_WEB_SESSION_DEFAULTS.loginUrl);
    expect(findWebSessionTemplate('chatgpt')?.chatUrl).toBe(CHATGPT_WEB_SESSION_DEFAULTS.chatUrl);
    expect(findWebSessionTemplate('claude')?.chatUrl).toBe(CLAUDE_WEB_SESSION_DEFAULTS.chatUrl);
    expect(findWebSessionTemplate('gemini')?.siteUrl).toBe(GEMINI_WEB_SESSION_DEFAULTS.siteUrl);
    expect(WEB_SESSION_PROVIDER_TEMPLATES.filter((item) => item.verified).map((item) => item.preset))
      .toEqual(['tiancai']);
  });

  it('每个网页模板都有唯一默认文本模型，并能反查厂商预设键', () => {
    for (const template of WEB_SESSION_PROVIDER_TEMPLATES) {
      const models = webSessionModelsForPreset(template.preset);
      expect(models.length, template.name).toBeGreaterThan(0);
      expect(new Set(models.map((model) => model.id)).size, template.name).toBe(models.length);
      expect(models.some((model) => model.type === 'llm' && model.default), template.name).toBe(true);
    }
    expect(findWebSessionModel('deepseek', 'deepseek-web-default')?.type).toBe('llm');
    expect(providerPresetKeyForWebSession('doubao')).toBe('doubao-web');
    expect(webSessionPresetFromProviderPresetKey('deepseek-web')).toBe('deepseek');
    expect(webSessionPresetFromProviderPresetKey('unknown-web')).toBeNull();
  });
});
