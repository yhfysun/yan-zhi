// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import DesignStudioSimpleFengShui from './DesignStudioSimpleFengShui.vue';
import { resetFloors } from './designStudioFloors';
import { resetPlan } from './designStudioPlanStore';

const analyzeMock = vi.fn();
vi.mock('./designStudioFengShuiApi', () => ({
  analyzeDesignFengShui: (...args: unknown[]) => analyzeMock(...args),
}));

let app: App | null = null;
let host: HTMLElement;

function reply(orientation: string, summary: string) {
  return {
    ok: true,
    data: {
      orientation,
      summary,
      findings: [
        {
          title: `${orientation} 专属结论`,
          detail: '基于传入的真实布局生成',
          recommendation: '按当前房间关系给出建议',
          level: 'info',
        },
      ],
    },
  };
}

async function mountComponent(floor = 'floor1'): Promise<void> {
  app = createApp(DesignStudioSimpleFengShui, { floor });
  app.mount(host);
}

beforeEach(() => {
  resetFloors();
  resetPlan();
  analyzeMock.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
});

describe('DesignStudioSimpleFengShui 动态分析', () => {
  it('不再内置写死的方位文案', () => {
    const source = readFileSync('src/components/design-studio/DesignStudioSimpleFengShui.vue', 'utf8');
    expect(source).not.toContain('紫气东来');
    expect(source).not.toContain('坐北朝南');
    expect(source).not.toContain('orientationNote');
  });

  it('打开时把当前真实布局与大门朝向发给模型并展示结论', async () => {
    analyzeMock.mockResolvedValue(reply('south', '模型基于当前客厅与厨房布局给出的专属总结'));
    await mountComponent();
    await vi.waitFor(() => expect(analyzeMock).toHaveBeenCalledTimes(1));
    await nextTick();

    const payload = analyzeMock.mock.calls[0][0];
    expect(payload.floor).toBe('floor1');
    expect(['east', 'south', 'west', 'north']).toContain(payload.orientation);
    expect(payload.rooms.length).toBeGreaterThan(0);
    expect(payload.rooms[0]).toEqual(expect.objectContaining({
      name: expect.any(String),
      areaM2: expect.any(Number),
      centerX: expect.any(Number),
      centerY: expect.any(Number),
    }));
    expect(payload.outline.widthMm).toBeGreaterThan(0);
    expect(payload.outline.depthMm).toBeGreaterThan(0);

    await vi.waitFor(() => expect(host.textContent).toContain('模型基于当前客厅与厨房布局给出的专属总结'));
    expect(host.textContent).toContain('south 专属结论');
  });

  it('切换大门朝向会重新请求并展示该朝向的结论', async () => {
    analyzeMock.mockImplementation(async (payload: { orientation: string }) => (
      reply(payload.orientation, `${payload.orientation} 方向分析`)
    ));
    await mountComponent();
    await vi.waitFor(() => expect(analyzeMock).toHaveBeenCalledTimes(1));

    const eastButton = [...host.querySelectorAll<HTMLButtonElement>('.fs-orientation button')]
      .find((button) => button.textContent?.trim() === '东')!;
    eastButton.click();
    await vi.waitFor(() => expect(analyzeMock).toHaveBeenCalledTimes(2));
    expect(analyzeMock.mock.calls[1][0].orientation).toBe('east');
    await vi.waitFor(() => expect(host.textContent).toContain('east 方向分析'));
  });

  it('模型不可用时显示明确错误与重试按钮，不伪造结论', async () => {
    analyzeMock.mockResolvedValue({ ok: false, message: '没有可用的对话模型，请先在「模型平台」配置并启用一个 LLM', status: 412 });
    await mountComponent();
    await vi.waitFor(() => expect(host.textContent).toContain('没有可用的对话模型'));
    expect(host.querySelector('.fs-findings')).toBeNull();
    const retry = host.querySelector<HTMLButtonElement>('.fs-state.is-error button')!;
    retry.click();
    await vi.waitFor(() => expect(analyzeMock).toHaveBeenCalledTimes(2));
  });

  it('当前楼层没有房间布局时不请求模型', async () => {
    resetFloors();
    resetPlan();
    await mountComponent('floor9');
    await nextTick();
    expect(host.textContent).toContain('当前楼层还没有房间布局');
    expect(analyzeMock).not.toHaveBeenCalled();
  });
});
