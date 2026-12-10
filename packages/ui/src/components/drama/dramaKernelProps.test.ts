// @vitest-environment jsdom
/**
 * 短剧参数化道具接入层的守门。
 *
 * ★ 为什么只测 DB 之前的部分：jsdom 没有 IndexedDB，写库路径测不了
 *   （既有 drama3dAssets.test.ts 也是只测校验分支）。
 *   这里钉住三件不需要 DB 的事：参数校验、预设解析、渲染器是否认 kernel-model。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { putDrama3dBlob } from './drama3dAssets';
import {
  DRAMA_KERNEL_PROP_PRESETS,
  addKernelPropPreset,
  findDramaKernelProp,
  summarizeKernelProp,
  type KernelPropBuildResult,
} from './dramaKernelProps';

const RENDERER = fs.readFileSync(path.resolve(__dirname, './dramaSceneRenderer.ts'), 'utf-8');

describe('putDrama3dBlob · 参数校验', () => {
  it('空字节直接拒绝', async () => {
    await expect(putDrama3dBlob('crate', new Uint8Array(0))).rejects.toThrow('为空');
  });

  it('不支持的格式直接拒绝', async () => {
    await expect(
      putDrama3dBlob('crate', new Uint8Array([1, 2, 3]), 'obj' as never),
    ).rejects.toThrow('.vrm');
  });

  it('超过 200MB 直接拒绝', async () => {
    // 不真的分配 200MB：只验证判据存在（用小数组走不到这里，所以断言在源码层）
    expect(fs.readFileSync(path.resolve(__dirname, './drama3dAssets.ts'), 'utf-8'))
      .toContain('超过 200MB');
  });
});

describe('参数化道具预设', () => {
  it('三个预设都在，且带占地尺寸', () => {
    expect(DRAMA_KERNEL_PROP_PRESETS).toHaveLength(3);
    for (const preset of DRAMA_KERNEL_PROP_PRESETS) {
      expect(preset.footprintM).toHaveLength(2);
      expect(preset.script).toContain('units(');
    }
  });

  it('未知预设直接报错，不去碰 DB', async () => {
    await expect(addKernelPropPreset('nope')).rejects.toThrow('未知的参数化道具');
  });

  it('按 id 能查到预设', () => {
    expect(findDramaKernelProp('kernel-crate')?.label).toBe('参数化道具箱');
    expect(findDramaKernelProp('nope')).toBeUndefined();
  });
});

describe('道具摘要', () => {
  const result: KernelPropBuildResult = {
    prop: {
      id: 'p1',
      kind: 'kernel-model',
      label: '参数化道具箱',
      x: 0,
      y: 0,
      z: 0,
      rotationY: 0,
      scale: 1,
      assetId: 'a1',
      assetName: '参数化道具箱.glb',
      modelScript: 'units("m")',
      modelBytes: 2048,
    },
    assetId: 'a1',
    assetName: '参数化道具箱.glb',
    facts: [
      {
        partId: 'crate',
        size: [0.8, 0.6, 0.5],
        volume: 0.2,
        surfaceArea: 2,
        watertight: true,
        minWallThickness: 0.03,
        triangleCount: 100,
      },
    ],
    violations: [],
    observations: [],
    bytes: 2048,
  };

  it('摘要给出尺寸与水密状态', () => {
    const text = summarizeKernelProp(result);
    expect(text).toContain('参数化道具箱');
    expect(text).toContain('0.8×0.6×0.5');
    expect(text).toContain('水密');
    expect(text).toContain('KB');
  });
});

describe('渲染器 · kernel-model 走既有 GLB 链路', () => {
  it('渲染器把 kernel-model 与 custom-model 同等对待', () => {
    expect(RENDERER).toContain("prop.kind === 'kernel-model'");
    expect(RENDERER).toContain("prop.kind === 'custom-model'");
  });

  it('道具模型记录脚本与字节数（脚本即真相源）', () => {
    const props = fs.readFileSync(
      path.resolve(__dirname, '../../../../shared/src/drama/scene.ts'),
      'utf-8',
    );
    expect(props).toContain('modelScript?: string');
    expect(props).toContain('modelBytes?: number');
    expect(props).toContain("'kernel-model'");
  });
});
