// @vitest-environment jsdom
// 方案 §5.4 生产前确认：确认单渲染、试拍/批量分开授权、超预算二次确认。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import DramaProductionConfirmDialog from './DramaProductionConfirmDialog.vue';
import { buildDramaProductionConfirmPlan, type DramaProductionConfirmPlan } from '@yan-zhi/shared';

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

function mount(plan: DramaProductionConfirmPlan) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  app = createApp(DramaProductionConfirmDialog, { plan, onConfirm, onCancel });
  app.mount(host!);
  return { onConfirm, onCancel };
}

const button = (label: string) => [...host!.querySelectorAll('button')]
  .find((item) => item.textContent?.includes(label)) as HTMLButtonElement | undefined;

function basePlan(patch: Partial<Parameters<typeof buildDramaProductionConfirmPlan>[0]> = {}, planPatch: Partial<DramaProductionConfirmPlan> = {}): DramaProductionConfirmPlan {
  const plan = buildDramaProductionConfirmPlan({
    totalDurationSec: 10,
    referenceCount: 3,
    skill: '短剧·武打分镜师',
    ...patch,
  });
  return { ...plan, ...planPatch };
}

describe('DramaProductionConfirmDialog', () => {
  it('渲染确认单：引擎、真实模型、时长、参考数、Skill 与回退方案', () => {
    mount(basePlan({}, {
      engineLabel: 'LibTV 连接器',
      modelLabel: 'wan2.2-t2v',
      estimatedCostCny: 5,
      fallback: '失败时保留已有产物。',
    }));
    const text = host!.textContent!;
    expect(text).toContain('单镜试拍授权');
    expect(text).toContain('LibTV 连接器');
    expect(text).toContain('wan2.2-t2v');
    expect(text).toContain('10 秒');
    expect(text).toContain('3 项');
    expect(text).toContain('短剧·武打分镜师');
    expect(text).toContain('失败时保留已有产物。');
    expect(text).toContain('¥5.00');
  });

  it('批量生产使用批量授权文案', () => {
    mount(basePlan({ scope: 'episode', shotCount: 12 }, { authorizationScope: 'batch' }));
    expect(host!.textContent).toContain('批量生产授权');
    expect(host!.textContent).toContain('授权批量生产');
  });

  it('未超预算：点击直接 emits confirm(trial-shot)', async () => {
    const { onConfirm } = mount(basePlan());
    await button('授权试拍')!.click();
    await nextTick();
    expect(onConfirm).toHaveBeenCalledWith('trial-shot');
  });

  it('超预算：确认按钮禁用，勾选二次确认后才允许授权', async () => {
    const { onConfirm } = mount(basePlan({
      budgetRemainingCny: 1,
    }, { budgetExceeded: true, estimatedCostCny: 5, budgetRemainingCny: 1 }));
    const confirm = button('授权试拍')!;
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(host!.textContent).toContain('超出预算余量');
    const checkbox = host!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    checkbox.click();
    await nextTick();
    expect((button('授权试拍') as HTMLButtonElement).disabled).toBe(false);
    await button('授权试拍')!.click();
    await nextTick();
    expect(onConfirm).toHaveBeenCalledWith('trial-shot');
  });

  it('取消按钮 emits cancel', async () => {
    const { onCancel } = mount(basePlan());
    await button('取消')!.click();
    await nextTick();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('LibTV 引擎提示第三方上传告警', () => {
    mount(basePlan({ scope: 'shot' }, { warnings: ['提示词、图片和音视频素材会上传至第三方服务（LibTV），首次连接已告知。'] }));
    expect(host!.textContent).toContain('第三方服务');
  });
});
