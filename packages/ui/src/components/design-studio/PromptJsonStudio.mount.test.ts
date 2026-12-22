// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { ElMessageBox } from 'element-plus';
import PromptJsonStudio from './PromptJsonStudio.vue';
import {
  generateDesignPromptImage,
  listDesignPromptImageOptions,
} from './designPromptImageApi';

vi.mock('./designPromptImageApi', () => ({
  listDesignPromptImageOptions: vi.fn(),
  generateDesignPromptImage: vi.fn(),
}));

const listOptionsMock = listDesignPromptImageOptions as unknown as ReturnType<typeof vi.fn>;
const generateMock = generateDesignPromptImage as unknown as ReturnType<typeof vi.fn>;

let app: App | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  listOptionsMock.mockReset();
  generateMock.mockReset();
  listOptionsMock.mockResolvedValue({
    ok: true,
    data: {
      models: [{
        id: 'p1::gpt-image-2',
        platformId: 'p1',
        modelId: 'gpt-image-2',
        label: 'GPT Image 2 · 测试平台',
        provider: '测试平台',
        protocol: 'subscription',
        source: 'codex',
        supportsReferenceImage: true,
      }],
      needsToken: false,
      reason: '',
    },
  });
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  localStorage.clear();
});

async function mountStudio(extraProps: Record<string, unknown> = {}): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(PromptJsonStudio, {
    projectId: 'prompt-project',
    projectTitle: '测试住宅',
    revision: 3,
    sourceView: '住宅方案',
    ...extraProps,
  });
  app.mount(host);
  await nextTick();
  return host;
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const target = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
    .find((item) => item.textContent?.includes(text));
  expect(target, `找不到按钮：${text}`).toBeTruthy();
  return target!;
}

describe('PromptJsonStudio', () => {
  it('复刻参考站的固定分组、27 个预设、预览图与本地 JSON', async () => {
    const root = await mountStudio();
    expect(root.querySelector('.ps-topbar')).toBeTruthy();
    expect(root.querySelector('.ps-reset')).toBeTruthy();
    expect(root.querySelector('.ps-preview-copy')).toBeNull();
    expect(root.querySelectorAll('.ps-group-tabs button')).toHaveLength(4);
    expect(root.querySelectorAll('.ps-preset-bar button')).toHaveLength(16);
    expect(button(root, '家装设计').textContent).toContain('16');
    expect(button(root, '工装设计').textContent).toContain('5');
    expect(button(root, '景观设计').textContent).toContain('4');
    expect(button(root, '建筑设计').textContent).toContain('2');

    const images = Array.from(root.querySelectorAll<HTMLImageElement>('.ps-preview-images img'));
    expect(images).toHaveLength(2);
    expect(images.every((image) => image.getAttribute('src')?.includes('/design-studio/prompt-studio/'))).toBe(true);

    const preview = root.querySelector<HTMLElement>('.ps-json-preview')!;
    const nested = JSON.parse(preview.textContent || '{}');
    expect(Object.keys(nested)).toContain('图生图任务指令');
    expect(nested['图生图任务指令']['图生图任务']).toBe('将sketchup软件模型截图转真实摄影照片');
    expect(Object.keys(nested['图生图任务指令']).length).toBeGreaterThanOrEqual(2);

    const taskSelect = root.querySelector<HTMLInputElement>(
      '[data-field="图生图任务"] input[type="radio"]',
    );
    expect(taskSelect).toBeTruthy();

    button(root, '工装设计').click();
    await nextTick();
    expect(root.querySelectorAll('.ps-preset-bar button')).toHaveLength(5);
    expect(root.textContent).toContain('工装设计');
  });

  it('提示词 JSON 提供一键生图并展示生成结果', async () => {
    generateMock.mockResolvedValue({
      ok: true,
      data: {
        image: { url: '/api/generated/images/result.png', mediaType: 'image/png', model: 'gpt-image-2' },
        prompt: '{"图生图任务指令":{}}',
        option: {
          id: 'p1::gpt-image-2',
          platformId: 'p1',
          modelId: 'gpt-image-2',
          label: 'GPT Image 2 · 测试平台',
          provider: '测试平台',
          protocol: 'subscription',
          source: 'codex',
          supportsReferenceImage: true,
        },
      },
    });
    const root = await mountStudio();
    await Promise.resolve();
    await nextTick();
    expect(root.querySelector('.ps-image-settings')).toBeTruthy();
    expect(root.textContent).toContain('GPT Image 2 · 测试平台');

    button(root, '一键生图').click();
    await vi.waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
        prompt: expect.stringContaining('图生图任务指令'),
        optionId: 'p1::gpt-image-2',
        size: '1024x1024',
      }));
    });
    await vi.waitFor(() => {
      expect(root.querySelector('.ps-image-result img')?.getAttribute('src')).toBe('/api/generated/images/result.png');
    });
    expect(root.textContent).toContain('打开 / 下载图片');
  });

  it('简单模式带参考图时只展示图生图模型，并把线稿一起发给后端', async () => {
    listOptionsMock.mockResolvedValue({
      ok: true,
      data: {
        models: [
          { id: 'text::only', platformId: 'text', modelId: 'only', label: '纯文生图', provider: '测试', protocol: 'web-session', source: 'platform', supportsTextToImage: true, supportsReferenceImage: false },
          { id: 'agnes::image', platformId: 'agnes', modelId: 'agnes-image-2.5-flash', label: 'agnes Image 2.5 Flash · agnes', provider: 'agnes', protocol: 'openai', source: 'platform', supportsTextToImage: true, supportsReferenceImage: false },
          { id: 'tiancai::nano-banana', platformId: 'tiancai', modelId: 'nano-banana', label: 'nano-banana · 天材 AI', provider: '天材 AI', protocol: 'web-session', source: 'platform', supportsTextToImage: true, supportsReferenceImage: true },
        ],
        needsToken: false,
        reason: '',
      },
    });
    generateMock.mockResolvedValue({ ok: false, message: '测试结束' });
    const root = await mountStudio({
      simple: true,
      referenceImageDataUrl: 'data:image/png;base64,AAA',
      referenceLabel: '当前线稿',
    });
    await vi.waitFor(() => expect(root.textContent).toContain('nano-banana · 天材 AI'));
    expect(root.textContent).not.toContain('纯文生图');
    expect(root.textContent).not.toContain('agnes Image 2.5 Flash');
    expect(root.querySelector('.ps-reference-card img')?.getAttribute('src')).toBe('data:image/png;base64,AAA');
    button(root, '用当前线稿生成效果图').click();
    await vi.waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({
        referenceImageDataUrl: 'data:image/png;base64,AAA',
        projectId: 'prompt-project',
        projectTitle: '测试住宅',
      }));
    });
  });

  it('没有可用生图模型时明确提示配置 API Token 或登录订阅账号', async () => {
    const alertSpy = vi.spyOn(ElMessageBox, 'alert').mockResolvedValue('confirm' as any);
    listOptionsMock.mockResolvedValue({
      ok: true,
      data: {
        models: [],
        needsToken: true,
        reason: '当前账号没有可用的生图模型。请在「模型平台」添加生图模型并填写 API Token，或登录 Codex 订阅账号后再试。',
      },
    });
    const root = await mountStudio();
    await Promise.resolve();
    await nextTick();
    button(root, '一键生图').click();
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(String(alertSpy.mock.calls[0]?.[0])).toContain('API Token');
    expect(root.querySelector('.ps-image-error')?.textContent).toContain('API Token');
    expect(generateMock).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('模型额度暂不可用时展示恢复原因且不发无效生图请求', async () => {
    const alertSpy = vi.spyOn(ElMessageBox, 'alert').mockResolvedValue('confirm' as any);
    listOptionsMock.mockResolvedValue({
      ok: true,
      data: {
        models: [{
          id: 'tiancai::nano-banana',
          platformId: 'tiancai',
          modelId: 'nano-banana',
          label: 'nano-banana · 天材 AI（内置）',
          provider: '天材 AI（内置）',
          protocol: 'web-session',
          source: 'platform',
          supportsTextToImage: true,
          supportsReferenceImage: true,
          available: false,
          unavailableReason: '天材 AI 本小时网页会话额度已用尽（6/6），将在下一个整点自动恢复。',
        }],
        needsToken: false,
        reason: '天材 AI 本小时网页会话额度已用尽（6/6），将在下一个整点自动恢复。',
      },
    });
    const root = await mountStudio();
    await Promise.resolve();
    await nextTick();
    expect(root.textContent).not.toContain('nano-banana · 天材 AI（内置）');
    button(root, '一键生图').click();
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(String(alertSpy.mock.calls[0]?.[0])).toContain('本小时网页会话额度已用尽');
    expect(root.querySelector('.ps-image-error')?.textContent).toContain('下一个整点自动恢复');
    expect(generateMock).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('简单模式选项单列铺满，分隔条支持拖动、键盘微调与宽度记忆', async () => {
    const root = await mountStudio({ simple: true });
    const grids = Array.from(root.querySelectorAll<HTMLElement>('.ps-field-grid'));
    expect(grids.length).toBeGreaterThan(0);
    expect(grids.every((grid) => grid.classList.contains('is-single-column'))).toBe(true);

    const splitter = root.querySelector<HTMLElement>('.ps-splitter');
    expect(splitter).toBeTruthy();
    expect(splitter?.getAttribute('role')).toBe('separator');
    const before = Number(splitter?.getAttribute('aria-valuenow'));
    expect(before).toBeGreaterThanOrEqual(320);

    splitter?.dispatchEvent(new MouseEvent('mousedown', { clientX: 800, bubbles: true, cancelable: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 720, bubbles: true }));
    await nextTick();
    expect(Number(splitter?.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(Number(localStorage.getItem('yz.design-studio.prompt-json-width.v1'))).toBeGreaterThan(before);

    const afterDrag = Number(splitter?.getAttribute('aria-valuenow'));
    splitter?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await nextTick();
    expect(Number(splitter?.getAttribute('aria-valuenow'))).toBeLessThan(afterDrag);
  });
});
