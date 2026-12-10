/**
 * 三个接入方向（短剧道具 / 视觉学习教学模型 / 游戏资产）的内核资产守门。
 *
 * 共同判据：
 *   · 预设脚本必须真的能构建出**水密**模型（不是空壳）；
 *   · 产物确定性：同脚本两次构建字节一致（资产进库后要能复现）；
 *   · 边界：只表达几何事实，不宣称可制造/可施工/结构复核。
 */
import { describe, expect, it } from 'vitest';
import * as ygeo from '../geometry/index';
import {
  DRAMA_KERNEL_PROP_PRESETS,
  buildDramaKernelProp,
  buildDramaKernelPropFromScript,
  findDramaKernelProp,
} from './kernel-props';
import {
  VISUAL_LEARNING_MODELS,
  buildVisualLearningModel,
  findVisualLearningModel,
  visualLearningModelFacts,
} from '../learning/visual-learning-models';
import {
  GAME_KERNEL_ASSET_PRESETS,
  buildGameKernelAsset,
  buildGameKernelAssetFromScript,
  findGameKernelAsset,
  packageGameKernelAsset,
  toBase64,
} from '../game/kernel-assets';
import { VISUAL_LEARNING_SCENES } from '../learning/visual-learning-scenes';

describe('内核资产（共用入口）', () => {
  const asset = ygeo.buildKernelAsset('units("mm")\npart = box(10, 20, 30)', '测试件');

  it('产出模型 + GLB + 蓝图 + 几何事实', () => {
    expect(asset.partCount).toBe(1);
    expect(asset.units).toBe('mm');
    expect(asset.glb.byteLength).toBeGreaterThan(20);
    expect(asset.svg).toContain('<svg');
    expect(asset.facts[0].size).toEqual([10, 20, 30]);
    expect(asset.facts[0].watertight).toBe(true);
    expect(asset.facts[0].triangleCount).toBe(12);
  });

  it('确定性：同脚本两次构建 GLB 字节一致', () => {
    const again = ygeo.buildKernelAsset('units("mm")\npart = box(10, 20, 30)', '测试件');
    expect(Buffer.from(asset.glb).equals(Buffer.from(again.glb))).toBe(true);
  });

  it('严格模式：约束不满足就抛错，不产出半成品', () => {
    expect(() => ygeo.buildKernelAsset(`
      units("mm")
      thin = box(100, 100, 2)
      constraint("minWallThickness", 50, parts=["thin"])
    `)).toThrow(/约束未满足/);
  });

  it('摘要带 geometry_only 声明', () => {
    const lines = ygeo.summarizeKernelAsset(asset).join('\n');
    expect(lines).toContain('geometry_only: true');
    expect(lines).toContain('不含公差/工艺/结构复核');
  });
});

describe('短剧 · 参数化道具', () => {
  it('三个预设都能构建出水密模型', () => {
    expect(DRAMA_KERNEL_PROP_PRESETS).toHaveLength(3);
    for (const preset of DRAMA_KERNEL_PROP_PRESETS) {
      const asset = buildDramaKernelProp(preset);
      expect(asset.partCount, preset.id).toBeGreaterThan(0);
      expect(asset.facts.every((f) => f.watertight), preset.id).toBe(true);
      expect(asset.glb.byteLength, preset.id).toBeGreaterThan(20);
    }
  });

  it('道具箱：开口抽壳 + 加强筋', () => {
    const crate = findDramaKernelProp('kernel-crate')!;
    const asset = buildDramaKernelProp(crate);
    const body = asset.model.parts.find((p) => p.name === 'crate')!;
    expect(body.features.some((f) => f.kind === 'shell' && f.open)).toBe(true);
    expect(asset.model.parts.map((p) => p.name)).toContain('rib_front');
  });

  it('路灯底座：4 个地脚螺栓孔', () => {
    const base = findDramaKernelProp('kernel-lamp-base')!;
    const asset = buildDramaKernelProp(base);
    const part = asset.model.parts.find((p) => p.name === 'base')!;
    expect(part.features.filter((f) => f.kind === 'hole')).toHaveLength(4);
  });

  it('按 id 查不到时返回 undefined', () => {
    expect(findDramaKernelProp('nope')).toBeUndefined();
  });

  it('自定义脚本也能构建（语言模型写脚本的通道）', () => {
    const asset = buildDramaKernelPropFromScript('units("m")\ntable = box(1.6, 0.8, 0.75)', '桌子');
    expect(asset.facts[0].size).toEqual([1.6, 0.8, 0.75]);
  });
});

describe('视觉学习 · 教学模型', () => {
  it('两个教学模型都能构建', () => {
    expect(VISUAL_LEARNING_MODELS).toHaveLength(2);
    for (const spec of VISUAL_LEARNING_MODELS) {
      const asset = buildVisualLearningModel(spec.sceneId);
      expect(asset, spec.sceneId).not.toBeNull();
      expect(asset!.facts.every((f) => f.watertight), spec.sceneId).toBe(true);
    }
  });

  it('孔与轴：间隙事实可查，且确实留缝', () => {
    const asset = buildVisualLearningModel('mechanical-fit')!;
    const clearance = asset.observations.find((o) => o.kind === 'clearance');
    expect(clearance?.kind).toBe('clearance');
    if (clearance?.kind !== 'clearance') throw new Error('unreachable');
    // 公称单边间隙 = 孔半径 10 − 轴半径 9.5 = 0.5。
    // ★ 实测会略小于公称：孔与轴都是 32 边形，刻面的内切半径是 r·cos(π/32)，
    //   所以「点到面」的最近距离会落在 0.5·cos(π/32) ≈ 0.4976 附近。
    //   这是真实几何（模型就是多面体），不是测量误差 —— 教学文案仍按公称值讲。
    expect(clearance.distance).toBeGreaterThan(0.45);
    expect(clearance.distance).toBeLessThanOrEqual(0.5);
    const contact = asset.observations.find((o) => o.kind === 'contact');
    expect(contact?.kind).toBe('contact');
  });

  it('未知 sceneId 返回 null，不抛错', () => {
    expect(buildVisualLearningModel('nope')).toBeNull();
    expect(visualLearningModelFacts('nope')).toEqual([]);
  });

  it('场景表里两个 model 场景与模型表一一对应', () => {
    const modelScenes = VISUAL_LEARNING_SCENES.filter((s) => s.kind === 'model');
    expect(modelScenes.map((s) => s.id).sort()).toEqual(
      VISUAL_LEARNING_MODELS.map((m) => m.sceneId).sort(),
    );
    for (const scene of modelScenes) {
      expect(findVisualLearningModel(scene.id), scene.id).toBeDefined();
      // 沉浸学习台的步骤结构不能被模型挤掉
      expect(scene.steps.length, scene.id).toBeGreaterThan(0);
      expect(scene.fallback, scene.id).toBeTruthy();
      expect(scene.boundary, scene.id).toBeTruthy();
    }
  });

  it('确定性：同 sceneId 必然得到同一模型', () => {
    const a = buildVisualLearningModel('prism-geometry')!;
    const b = buildVisualLearningModel('prism-geometry')!;
    expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
  });
});

describe('游戏 · 3D 资产生产', () => {
  it('三个预设都能构建，并给出建议落盘路径与指纹', () => {
    expect(GAME_KERNEL_ASSET_PRESETS).toHaveLength(3);
    for (const preset of GAME_KERNEL_ASSET_PRESETS) {
      const build = buildGameKernelAsset(preset);
      expect(build.suggestedPath, preset.id).toMatch(/^assets\/models\/.+\.glb$/);
      expect(build.byteLength, preset.id).toBeGreaterThan(20);
      expect(build.fingerprint, preset.id).toMatch(/^[0-9a-f]{8}$/);
      expect(build.asset.facts.every((f) => f.watertight), preset.id).toBe(true);
    }
  });

  it('指纹确定性：同脚本同指纹，不同脚本不同指纹', () => {
    const crystal = findGameKernelAsset('kernel-crystal')!;
    const platform = findGameKernelAsset('kernel-platform')!;
    expect(buildGameKernelAsset(crystal).fingerprint).toBe(buildGameKernelAsset(crystal).fingerprint);
    expect(buildGameKernelAsset(crystal).fingerprint).not.toBe(buildGameKernelAsset(platform).fingerprint);
  });

  it('自定义脚本生产资产', () => {
    const build = buildGameKernelAssetFromScript(
      'units("m")\ncrate = box(1, 1, 1)',
      '方箱',
      'assets/models/crate.glb',
    );
    expect(build.suggestedPath).toBe('assets/models/crate.glb');
    expect(build.asset.facts[0].size).toEqual([1, 1, 1]);
  });

  it('按 id 查不到时返回 undefined', () => {
    expect(findGameKernelAsset('nope')).toBeUndefined();
  });
});

describe('游戏 · 文本安全打包（工程只存文本）', () => {
  const build = buildGameKernelAsset(findGameKernelAsset('kernel-crystal')!);
  const pkg = packageGameKernelAsset(build);

  it('产出两个文本文件：base64 资产模块 + 加载器', () => {
    expect(pkg.assetModule.path).toBe('assets/models/crystal.glb.b64.js');
    expect(pkg.loader.path).toBe('assets/models/crystal.loader.js');
    expect(pkg.assetModule.content).toContain('export default "');
    expect(pkg.loader.content).toContain('atob(b64)');
  });

  it('base64 可无损还原出原始 GLB 字节', () => {
    const m = pkg.assetModule.content.match(/export default "([A-Za-z0-9+/=]+)"/);
    expect(m).not.toBeNull();
    const b64 = m![1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    expect(bytes.length).toBe(build.byteLength);
    expect(Buffer.from(bytes).equals(Buffer.from(build.asset.glb))).toBe(true);
  });

  it('toBase64 对 1/2/3 字节余数都正确补位', () => {
    expect(toBase64(new Uint8Array([]))).toBe('');
    expect(toBase64(new Uint8Array([77]))).toBe('TQ==');
    expect(toBase64(new Uint8Array([77, 97]))).toBe('TWE=');
    expect(toBase64(new Uint8Array([77, 97, 110]))).toBe('TWFu');
  });

  it('资产模块带指纹与几何事实，不宣称工程能力', () => {
    expect(pkg.assetModule.content).toContain(build.fingerprint);
    expect(pkg.assetModule.content).toContain('仅表达几何事实');
    expect(pkg.assetModule.content).not.toContain('可制造');
    expect(pkg.assetModule.content).not.toContain('可施工');
  });

  it('usage 给出可直接粘贴的加载写法', () => {
    expect(pkg.usage).toContain('GLTFLoader');
    expect(pkg.usage).toContain('Buffer()');
  });
});

describe('三方向共同边界', () => {
  it('预设脚本与摘要都不宣称工程能力', () => {
    const texts = [
      ...DRAMA_KERNEL_PROP_PRESETS.map((p) => p.script),
      ...VISUAL_LEARNING_MODELS.map((m) => m.script + m.observe),
      ...GAME_KERNEL_ASSET_PRESETS.map((a) => a.script),
    ].join('\n');
    for (const word of ['可制造', '可施工', '已通过结构复核']) {
      expect(texts).not.toContain(word);
    }
  });
});
