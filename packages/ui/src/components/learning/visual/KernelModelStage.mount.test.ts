// @vitest-environment jsdom
/**
 * 视觉学习 `model` 场景的 UI 接线守门。
 *
 * 背景：新增 `kind: 'model'` 后，总览页与作者台的三元表达式会把模型场景显示成「2D」——
 * 两处各写一套判据，新增 kind 必然漏一处。现在标签收口在 shared 的
 * `visualLearningSceneKindLabel`，舞台按 kind 分派到 KernelModelStage。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import KernelModelStage from './KernelModelStage.vue';
import {
  VISUAL_LEARNING_SCENES,
  visualLearningSceneKindLabel,
} from '@yan-zhi/shared';

const MODE_SOURCE = fs.readFileSync(path.resolve(__dirname, './VisualLearningMode.vue'), 'utf-8');
const AUTHOR_SOURCE = fs.readFileSync(
  path.resolve(__dirname, '../../../views/VisualModeAuthor.vue'),
  'utf-8',
);

function mount(props: Record<string, unknown>): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(KernelModelStage as never, props) });
  app.mount(host);
  return { host, app };
}

describe('场景类型标签', () => {
  it('四种 kind 都有标签，model 不再显示成 2D', () => {
    expect(visualLearningSceneKindLabel('graph')).toBe('2D');
    expect(visualLearningSceneKindLabel('simulation')).toBe('动态');
    expect(visualLearningSceneKindLabel('three')).toBe('3D');
    expect(visualLearningSceneKindLabel('model')).toBe('模型');
  });

  it('总览页与作者台都用收口后的标签函数（不再各写一套三元）', () => {
    expect(MODE_SOURCE).toContain('visualLearningSceneKindLabel as sceneKindLabel');
    expect(AUTHOR_SOURCE).toContain('visualLearningSceneKindLabel as sceneKindLabel');
    expect(MODE_SOURCE).not.toContain("scene.kind === 'three' ? '3D'");
    expect(AUTHOR_SOURCE).not.toContain("scene.kind === 'three' ? '3D'");
  });
});

describe('KernelModelStage', () => {
  it('按 sceneId 现场生成模型并渲染矢量蓝图', async () => {
    const { host, app } = mount({ sceneId: 'mechanical-fit' });
    await nextTick();
    const img = host.querySelector('img.kms-svg');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toContain('data:image/svg+xml');
    const text = host.textContent || '';
    expect(text).toContain('bracket');
    expect(text).toContain('水密');
    app.unmount();
    host.remove();
  });

  it('呈现几何事实（尺寸 / 体积 / 壁厚 / 接触关系）', async () => {
    const { host, app } = mount({ sceneId: 'mechanical-fit' });
    await nextTick();
    const text = host.textContent || '';
    expect(text).toContain('尺寸');
    expect(text).toContain('体积');
    expect(text).toContain('最小壁厚');
    expect(text).toContain('间隙');
    app.unmount();
    host.remove();
  });

  it('写明只表达几何事实', async () => {
    const { host, app } = mount({ sceneId: 'prism-geometry' });
    await nextTick();
    expect(host.textContent).toContain('仅表达几何事实');
    expect(host.textContent).toContain('不含公差、工艺与结构复核');
    app.unmount();
    host.remove();
  });

  it('未绑定模型的 sceneId 如实报错，不静默出空图', async () => {
    const { host, app } = mount({ sceneId: 'nope' });
    await nextTick();
    expect(host.textContent).toContain('没有为场景 nope 定义教学模型');
    app.unmount();
    host.remove();
  });

  it('确定性：同一 sceneId 两次挂载得到同样的蓝图', async () => {
    const a = mount({ sceneId: 'prism-geometry' });
    await nextTick();
    const first = a.host.querySelector('img.kms-svg')!.getAttribute('src');
    a.app.unmount();
    a.host.remove();

    const b = mount({ sceneId: 'prism-geometry' });
    await nextTick();
    const second = b.host.querySelector('img.kms-svg')!.getAttribute('src');
    b.app.unmount();
    b.host.remove();

    expect(first).toBe(second);
  });
});

describe('舞台分派', () => {
  it('学习台按 kind 分派到 KernelModelStage', () => {
    expect(MODE_SOURCE).toContain("v-else-if=\"selectedScene.kind === 'model'\"");
    expect(MODE_SOURCE).toContain('KernelModelStage');
  });

  it('两个 model 场景都存在且有教学模型', () => {
    const modelScenes = VISUAL_LEARNING_SCENES.filter((s) => s.kind === 'model');
    expect(modelScenes.length).toBeGreaterThan(0);
    for (const scene of modelScenes) {
      expect(scene.steps.length, scene.id).toBeGreaterThanOrEqual(4);
    }
  });
});
