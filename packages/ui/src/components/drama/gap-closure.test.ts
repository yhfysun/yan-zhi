// @vitest-environment jsdom
/**
 * 三个缺口的回归守门（2026-12-10 补完）。
 *
 * ① Drama3dGenerator 的「参数化（本地）」通道
 * ② 游戏方向的文本安全打包（工程只存文本）
 * ③ 视觉学习 model 场景的参数控制
 *
 * 逐条对应「功能都完善没」那次盘点出来的缺口。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import KernelModelStage from '../learning/visual/KernelModelStage.vue';
import {
  buildVisualLearningModel,
  findVisualLearningModel,
  renderVisualLearningModelScript,
} from '@yan-zhi/shared';

const GENERATOR_SOURCE = fs.readFileSync(
  path.resolve(__dirname, './Drama3dGenerator.vue'),
  'utf-8',
);
const MODE_SOURCE = fs.readFileSync(
  path.resolve(__dirname, '../learning/visual/VisualLearningMode.vue'),
  'utf-8',
);

function mount(props: Record<string, unknown>): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(KernelModelStage as never, props) });
  app.mount(host);
  return { host, app };
}

// ───────────────────────── ① Drama3dGenerator 参数化通道 ─────────────────────────

describe('① Drama3dGenerator · 参数化（本地）通道', () => {
  it('生成方式里多出第三条通道', () => {
    expect(GENERATOR_SOURCE).toContain("mode = 'kernel'");
    expect(GENERATOR_SOURCE).toContain('参数化（本地）');
    expect(GENERATOR_SOURCE).toContain('LOCAL · YGEO 内核');
  });

  it('kernel 模式不发服务端任务、不要求 Token', () => {
    // canStart 里 kernel 早返回，不看 hasProviderToken
    expect(GENERATOR_SOURCE).toContain("if (mode.value === 'kernel') return true;");
    // startGeneration 里 kernel 分支直接本机生成
    expect(GENERATOR_SOURCE).toContain('await startKernelGeneration()');
    // Token 面板在 kernel 模式下隐藏
    expect(GENERATOR_SOURCE).toContain("v-if=\"mode !== 'kernel' && config && !hasProviderToken\"");
  });

  it('kernel 模式不显示「模型质量」（那是外部生成的档位）', () => {
    expect(GENERATOR_SOURCE).toContain('<section v-if="mode !== \'kernel\'">');
  });

  it('产物走 putDrama3dBlob 进本机资产库，复用同一个 generated 事件', () => {
    expect(GENERATOR_SOURCE).toContain('putDrama3dBlob(label, asset.glb');
    expect(GENERATOR_SOURCE).toContain("emit('generated'");
  });

  it('服务端的 Drama3dMode 契约不变（kernel 只存在于前端）', () => {
    expect(GENERATOR_SOURCE).toContain("type GeneratorMode = Drama3dMode | 'kernel'");
    expect(GENERATOR_SOURCE).toContain("const serverMode: Drama3dMode = mode.value === 'kernel' ? 'text' : mode.value");
  });

  it('写明内核能力边界：不做通用布尔 / B-Rep / STEP', () => {
    expect(GENERATOR_SOURCE).toContain('不做通用布尔');
    expect(GENERATOR_SOURCE).toContain('不做 B-Rep/STEP');
    expect(GENERATOR_SOURCE).toContain('不含公差、工艺与结构复核');
  });
});

// ───────────────────────── ③ 视觉学习参数控制 ─────────────────────────

describe('③ 视觉学习 · model 场景参数控制', () => {
  it('两个教学模型都有可调参数', () => {
    for (const id of ['mechanical-fit', 'prism-geometry']) {
      const spec = findVisualLearningModel(id);
      expect(spec, id).toBeDefined();
      expect(spec!.params?.length, id).toBeGreaterThan(0);
    }
  });

  it('占位符全部被替换，脚本里不留 {{x}}', () => {
    const spec = findVisualLearningModel('mechanical-fit')!;
    const script = renderVisualLearningModelScript(spec);
    expect(script).not.toMatch(/\{\{\w+\}\}/);
    expect(script).toContain('hole(10,');
  });

  it('传入参数会改变脚本', () => {
    const spec = findVisualLearningModel('mechanical-fit')!;
    const script = renderVisualLearningModelScript(spec, { holeRadius: 12, pinRadius: 11 });
    expect(script).toContain('hole(12,');
    expect(script).toContain('cyl(11,');
  });

  it('参数真的改变几何（孔半径变大 → 体积变小）', () => {
    const small = buildVisualLearningModel('mechanical-fit', { holeRadius: 8, pinRadius: 7 });
    const large = buildVisualLearningModel('mechanical-fit', { holeRadius: 13, pinRadius: 7 });
    expect(small).not.toBeNull();
    expect(large).not.toBeNull();
    const vSmall = small!.facts.find((f) => f.partId === 'bracket')!.volume;
    const vLarge = large!.facts.find((f) => f.partId === 'bracket')!.volume;
    expect(vLarge).toBeLessThan(vSmall);
  });

  it('非法参数组合如实报错（圆环内半径 ≥ 外半径）', () => {
    // ★ 内核抛错而不是静默出坏模型；舞台会把这段消息显示出来
    expect(() => buildVisualLearningModel('prism-geometry', { circumRadius: 20, ringInner: 30 }))
      .toThrow(/内半径必须小于外半径/);
  });

  it('学习台渲染参数滑杆并把参数传给舞台', () => {
    expect(MODE_SOURCE).toContain('modelParams');
    expect(MODE_SOURCE).toContain('modelParamValues');
    expect(MODE_SOURCE).toContain(':params="modelParamValues"');
    expect(MODE_SOURCE).toContain("selectedScene.kind === 'model' && modelParams.length");
  });

  it('舞台随参数重建（不同参数 → 不同蓝图）', async () => {
    const a = mount({ sceneId: 'mechanical-fit', params: { holeRadius: 10, pinRadius: 9.5 } });
    await nextTick();
    const first = a.host.querySelector('img.kms-svg')!.getAttribute('src');
    a.app.unmount();
    a.host.remove();

    const b = mount({ sceneId: 'mechanical-fit', params: { holeRadius: 12, pinRadius: 9.5 } });
    await nextTick();
    const second = b.host.querySelector('img.kms-svg')!.getAttribute('src');
    b.app.unmount();
    b.host.remove();

    expect(first).not.toBe(second);
  });

  it('同参数两次构建结果一致（确定性）', () => {
    const a = buildVisualLearningModel('prism-geometry', { sides: 8, circumRadius: 25, ringInner: 20 });
    const b = buildVisualLearningModel('prism-geometry', { sides: 8, circumRadius: 25, ringInner: 20 });
    expect(a!.facts).toEqual(b!.facts);
  });
});
