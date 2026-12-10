// @vitest-environment jsdom

import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesignStudioPlanMatcher from './DesignStudioPlanMatcher.vue';
import type { DesignFloorplanRecord } from '@yan-zhi/shared';

const apiGet = vi.fn();
vi.mock('../../api/client', () => ({
  api: { get: (...args: unknown[]) => apiGet(...args) },
}));

let app: App | null = null;
let host: HTMLElement;

beforeEach(() => {
  apiGet.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  app = null;
  host.remove();
  document.body.innerHTML = '';
});

function sampleRecord(id: string, overrides: Partial<DesignFloorplanRecord> = {}): DesignFloorplanRecord {
  return {
    id,
    name: id,
    widthMm: 12000,
    depthMm: 10500,
    floors: 2,
    tags: ['推荐', '三居', '前院'],
    source: { kind: 'manual', license: '自绘', author: '设计组' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', floor: 1 },
        { id: 'bed1', kind: 'bedroom', floor: 2 },
        { id: 'kitchen', kind: 'kitchen', floor: 1 },
        { id: 'bath', kind: 'bathroom', floor: 1 },
      ],
      edges: [{ from: 'living', to: 'bed1', relation: 'connected' }],
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

async function mountPanel() {
  const onApplyPlan = vi.fn();
  app = createApp(DesignStudioPlanMatcher, { onApplyPlan });
  app.mount(host);
  await nextTick();
  return onApplyPlan;
}

describe('DesignStudioPlanMatcher', () => {
  it('推荐图纸可套用，并回传完整户型记录', async () => {
    apiGet.mockResolvedValue({ data: { records: [sampleRecord('fp_test')], total: 1 } });
    const onApplyPlan = await mountPanel();
    await vi.waitFor(() => expect(host.textContent).toContain('fp_test'));
    const button = host.querySelector<HTMLButtonElement>('.ds-matcher-apply');
    expect(button).not.toBeNull();

    button!.click();
    await nextTick();

    expect(onApplyPlan).toHaveBeenCalledWith(expect.objectContaining({ id: 'fp_test' }));
  });

  it('读取失败显示可读错误而不是空白面板', async () => {
    apiGet.mockResolvedValue({ error: '读取户型资源库失败' });
    await mountPanel();
    await vi.waitFor(() => expect(host.textContent).toContain('读取户型资源库失败'));

    expect(host.textContent).toContain('读取户型资源库失败');
  });
});
