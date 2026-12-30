// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesignStudioQuickStart from './DesignStudioQuickStart.vue';
import type { DesignTemplateFloorplan } from '@yan-zhi/shared';

const listMock = vi.fn();
const imageMock = vi.fn();
vi.mock('./designStudioFloorplanApi', () => ({
  listLocalDesignTemplates: (...args: unknown[]) => listMock(...args),
  fetchLocalTemplateImage: (...args: unknown[]) => imageMock(...args),
}));

let app: App | null = null;
let host: HTMLElement;

beforeEach(() => {
  listMock.mockReset();
  imageMock.mockReset();
  imageMock.mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,AAA', mimeType: 'image/png' });
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
});

function template(id: string, overrides: Partial<DesignTemplateFloorplan> = {}): DesignTemplateFloorplan {
  return {
    id,
    sourceKey: '20251026223459902360',
    name: id,
    widthMm: 12000,
    depthMm: 10000,
    floors: 2,
    bedrooms: 4,
    hasTerrace: true,
    style: 'modern',
    planImageUrls: [`12x10/plan/${id}.jpg`],
    exteriorImageUrls: [],
    attribution: '本地模板库',
    license: '测试',
    ...overrides,
  };
}

async function mountPanel(onUseRemote = vi.fn(), selectedSourceKey = ''): Promise<void> {
  app = createApp(DesignStudioQuickStart, { onUseTemplate: onUseRemote, selectedSourceKey });
  app.mount(host);
  await vi.waitFor(() => expect(listMock).toHaveBeenCalled());
  await nextTick();
}

describe('DesignStudioQuickStart', () => {
  it('单一本地模板列表按默认尺寸加载，点击回传可编辑模板', async () => {
    listMock.mockResolvedValue({
      ok: true,
      data: { records: [template('现代三层住宅'), template('紧凑两层住宅')], total: 2, warnings: [], cached: false },
    });
    const onUseRemote = vi.fn();
    await mountPanel(onUseRemote);

    await vi.waitFor(() => expect(host.querySelectorAll('.qs-library-item')).toHaveLength(2));
    expect(host.textContent).toContain('本地模板');
    expect(host.textContent).toContain('下载使用');
    expect(host.querySelector('.qs-source-switch')).toBeNull();
    host.querySelector<HTMLButtonElement>('.qs-library-item')!.click();
    await nextTick();
    expect(onUseRemote).toHaveBeenCalledWith(expect.objectContaining({ id: '现代三层住宅' }));
  });

  it('切换层数会按新条件重新筛选并刷新列表', async () => {
    listMock.mockImplementation(async (query: { floors?: number }) => ({
      ok: true,
      data: {
        records: [template(query.floors ? '一层模板' : '全部楼层模板', { floors: query.floors || 2 })],
        total: 1,
        warnings: [],
        cached: false,
      },
    }));
    await mountPanel();
    await vi.waitFor(() => expect(host.querySelector('[aria-label^="下载使用全部楼层模板"]')).toBeTruthy());

    const floorSelect = host.querySelectorAll<HTMLSelectElement>('.qs-pick-field select')[2];
    floorSelect.value = '1';
    floorSelect.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(host.querySelector('[aria-label^="下载使用一层模板"]')).toBeTruthy());
    expect(listMock).toHaveBeenLastCalledWith(expect.objectContaining({ floors: 1 }));
  });

  it('读取失败显示可读错误而不是空白', async () => {
    listMock.mockResolvedValue({ ok: false, message: '读取本地模板失败' });
    await mountPanel();
    await vi.waitFor(() => expect(host.textContent).toContain('读取本地模板失败'));
  });

  it('已有 Banana 模板图时左侧模板缩略图仍使用原始线稿', async () => {
    listMock.mockResolvedValue({
      ok: true,
      data: {
        records: [template('已生成模板', {
          generatedPlanImageUrls: ['/api/generated/images/template-banana.png'],
        })],
        total: 1,
        warnings: [],
        cached: false,
      },
    });
    await mountPanel();
    await vi.waitFor(() => expect(imageMock).toHaveBeenCalledWith('12x10/plan/已生成模板.jpg'));
    expect(imageMock).not.toHaveBeenCalledWith('/api/generated/images/template-banana.png');
    expect(host.querySelector<HTMLImageElement>('.qs-library-item img')?.getAttribute('src'))
      .toBe('data:image/png;base64,AAA');
  });

  it('当前模板副本对应的左侧模板卡片保持明确高亮', async () => {
    listMock.mockResolvedValue({
      ok: true,
      data: {
        records: [
          template('当前模板', { sourceKey: 'selected-key' }),
          template('其他模板', { sourceKey: 'other-key' }),
        ],
        total: 2,
        warnings: [],
        cached: false,
      },
    });
    await mountPanel(vi.fn(), 'selected-key');
    await vi.waitFor(() => expect(host.querySelectorAll('.qs-library-item')).toHaveLength(2));
    const cards = host.querySelectorAll<HTMLButtonElement>('.qs-library-item');
    expect(cards[0].classList.contains('is-selected')).toBe(true);
    expect(cards[0].getAttribute('aria-pressed')).toBe('true');
    expect(cards[0].querySelector('.qs-selected-mark')).not.toBeNull();
    expect(cards[1].classList.contains('is-selected')).toBe(false);
    expect(cards[1].getAttribute('aria-pressed')).toBe('false');
  });

  it('面宽与进深下拉按 0.5 米步进覆盖本地模板 5~25 米', async () => {
    listMock.mockResolvedValue({ ok: true, data: { records: [], total: 0, warnings: [], cached: false } });
    await mountPanel();
    const selects = host.querySelectorAll<HTMLSelectElement>('.qs-pick-field select');
    const widthOptions = [...selects[0].options].map((item) => item.value);
    const depthOptions = [...selects[1].options].map((item) => item.value);
    expect(widthOptions).toHaveLength(41);
    expect(depthOptions).toHaveLength(41);
    expect(widthOptions).toContain('5.5');
    expect(widthOptions).toContain('12.5');
    expect(depthOptions).toContain('10.5');
    expect(depthOptions[depthOptions.length - 1]).toBe('25');
  });
});
