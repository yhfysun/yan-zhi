// @vitest-environment jsdom
// 方案 §5.3 参考矩阵：契约校验阻断 + 可删除项 + 移除事件。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import DramaReferenceMatrix from './DramaReferenceMatrix.vue';
import type { DramaMediaReference } from '@yan-zhi/shared';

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

function ref(id: string, role: string, required = false): DramaMediaReference {
  return { id, role: role as DramaMediaReference['role'], file: `${id}.png`, label: `参考${id}`, required, source: 'user' };
}

function mount(props: {
  references: DramaMediaReference[];
  contract?: {
    maxReferences: number;
    supportedReferenceRoles: string[];
    supportsFirstFrame?: boolean;
    nativeAudio: boolean;
    maxDurationSec?: number;
  } | null;
  requestedDurationSec?: number;
}) {
  const onRemove = vi.fn();
  app = createApp(DramaReferenceMatrix, { ...props, onRemoveReference: onRemove });
  app.mount(host!);
  return { onRemove };
}

const BASE_CONTRACT = {
  maxReferences: 4,
  supportedReferenceRoles: ['scene', 'prop', 'character-identity', 'first-frame'],
  supportsFirstFrame: true,
  nativeAudio: true,
};

describe('DramaReferenceMatrix', () => {
  it('契约未发现时不误判，只提示连接', () => {
    mount({ references: [ref('a', 'scene')], contract: null });
    expect(host!.textContent).toContain('模型契约尚未发现');
    expect(host!.textContent).not.toContain('生成被模型契约阻止');
  });

  it('通过契约校验显示通过状态', () => {
    mount({ references: [ref('a', 'scene')], contract: BASE_CONTRACT });
    expect(host!.textContent).toContain('通过当前模型契约校验');
  });

  it('超上限：显示被阻止 + 问题说明 + 可删除项按钮', async () => {
    const { onRemove } = mount({
      references: [ref('a', 'scene'), ref('b', 'prop'), ref('c', 'prop'), ref('d', 'prop'), ref('e', 'prop')],
      contract: BASE_CONTRACT,
    });
    expect(host!.textContent).toContain('生成被模型契约阻止');
    expect(host!.textContent).toContain('超过模型上限');
    const removeButtons = [...host!.querySelectorAll('button')]
      .filter((item) => item.textContent?.includes('移除'));
    expect(removeButtons.length).toBeGreaterThanOrEqual(4);
    await removeButtons[0]!.click();
    await nextTick();
    expect(onRemove).toHaveBeenCalledWith('a');
  });

  it('必需参考缺素材：阻止且不给出移除按钮', () => {
    mount({
      references: [{ ...ref('req', 'character-identity', true), file: undefined }],
      contract: BASE_CONTRACT,
    });
    expect(host!.textContent).toContain('缺少素材');
    const removeButtons = [...host!.querySelectorAll('button')]
      .filter((item) => item.textContent?.includes('移除'));
    expect(removeButtons).toHaveLength(0);
  });

  it('时长超上限提示拆镜', () => {
    mount({
      references: [ref('a', 'scene')],
      contract: { ...BASE_CONTRACT, maxDurationSec: 8 },
      requestedDurationSec: 12,
    });
    expect(host!.textContent).toContain('需要拆镜');
  });
});
