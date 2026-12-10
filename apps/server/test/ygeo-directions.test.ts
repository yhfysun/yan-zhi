/**
 * 四个接入方向的**跨方向回归守门**。
 *
 * 单方向的测试各自钉住了自己的行为；这里钉住的是「四条线整体没有漂移」：
 *   · 四条线的智能体都挂载了四个内核工具；
 *   · 四条线的提示词都写明内核的边界（不做通用 CSG / B-Rep / STEP）；
 *   · 三个资产方向的预设脚本都能真的构建出水密模型；
 *   · 任何方向的产物都不宣称工程能力。
 *
 * ★ 为什么需要跨方向测试：单方向测试全绿但整体口径不一致，
 *   是「读起来生效、实际不生效」那类问题的温床。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DRAMA_KERNEL_PROP_PRESETS,
  GAME_KERNEL_ASSET_PRESETS,
  VISUAL_LEARNING_MODELS,
  buildDramaKernelProp,
  buildGameKernelAsset,
  buildVisualLearningModel,
  ygeo,
} from '@yan-zhi/shared';

const REPO = path.resolve(__dirname, '../../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO, rel), 'utf-8');
}

const MODEL_TOOLS = ['model_eval', 'model_inspect', 'model_tx', 'model_spec'];

/**
 * 四条线对应的智能体：工具清单与提示词可能不在同一个文件里
 * （智造设计的工具挂在 db.ts 的设计助手上，场景提示词在 design-studio/seed.ts）。
 */
const DIRECTIONS = [
  {
    key: 'design-studio',
    toolSource: 'apps/server/src/db.ts',
    toolMarker: 'const DESIGN_AGENT_BUILTIN_TOOLS',
    promptSource: 'apps/server/src/plugins/design-studio/seed.ts',
    promptMarker: 'export const designStudioScene',
  },
  {
    key: 'clip-mode',
    toolSource: 'apps/server/src/plugins/clip-mode/seed.ts',
    toolMarker: 'export const CLIP_AGENT_BUILTIN_TOOLS',
    promptSource: 'apps/server/src/plugins/clip-mode/seed.ts',
    promptMarker: 'export const CLIP_AGENT_SYSTEM_PROMPT',
  },
  {
    key: 'game-studio',
    toolSource: 'apps/server/src/plugins/game-studio/seed.ts',
    toolMarker: 'export const GAME_DESIGNER_BUILTIN_TOOLS',
    promptSource: 'apps/server/src/plugins/game-studio/seed.ts',
    promptMarker: 'export const GAME_DESIGNER_SYSTEM_PROMPT',
  },
  {
    key: 'learning',
    toolSource: 'apps/server/src/builtin-learning-agents.ts',
    toolMarker: 'export const LEARNING_MODEL_TOOL_IDS',
    promptSource: 'apps/server/src/builtin-learning-agents.ts',
    promptMarker: 'export const SUBJECT_COACH_SYSTEM_PROMPT',
  },
] as const;

describe('四方向 · 工具挂载', () => {
  it.each(DIRECTIONS)('$key 挂载了四个内核工具', (dir) => {
    const source = read(dir.toolSource);
    const start = source.indexOf(dir.toolMarker);
    expect(start, `${dir.key} 找不到 ${dir.toolMarker}`).toBeGreaterThan(-1);
    const end = source.indexOf('\n];', start);
    const body = source.slice(start, end < 0 ? start + 2000 : end);
    // 两种写法都算挂载：逐个写工具名，或展开公共集合 ...COMMON_MODEL_TOOLS
    const spread = body.includes('...COMMON_MODEL_TOOLS');
    for (const tool of MODEL_TOOLS) {
      if (spread) break;
      expect(body, `${dir.key} 缺 ${tool}`).toContain(tool);
    }
    expect(spread || MODEL_TOOLS.every((t) => body.includes(t)), `${dir.key} 未挂载内核工具`)
      .toBe(true);
  });
});

describe('四方向 · 提示词边界', () => {
  it.each(DIRECTIONS)('$key 提示词写明不做通用 CSG 与 B-Rep/STEP', (dir) => {
    const source = read(dir.promptSource);
    const start = source.indexOf(dir.promptMarker);
    expect(start, `${dir.key} 找不到 ${dir.promptMarker}`).toBeGreaterThan(-1);
    const body = source.slice(start, start + 4000);
    expect(body, `${dir.key} 提示词没写「不做通用 CSG」`).toMatch(/不做通用 CSG|不做通用布尔/);
    expect(body, `${dir.key} 提示词没写「不做 B-Rep」`).toMatch(/B-Rep/);
  });

  it.each(DIRECTIONS)('$key 提示词写明产物只表达几何事实', (dir) => {
    const source = read(dir.promptSource);
    const start = source.indexOf(dir.promptMarker);
    const body = source.slice(start, start + 4000);
    expect(body, `${dir.key} 提示词没写几何事实口径`).toMatch(/几何事实/);
  });
});

describe('三方向 · 预设资产真的能构建', () => {
  it('短剧道具预设全部水密', () => {
    for (const preset of DRAMA_KERNEL_PROP_PRESETS) {
      const asset = buildDramaKernelProp(preset);
      expect(asset.facts.every((f) => f.watertight), preset.id).toBe(true);
      expect(asset.violations, preset.id).toEqual([]);
    }
  });

  it('视觉学习教学模型全部水密', () => {
    for (const spec of VISUAL_LEARNING_MODELS) {
      const asset = buildVisualLearningModel(spec.sceneId);
      expect(asset, spec.sceneId).not.toBeNull();
      expect(asset!.facts.every((f) => f.watertight), spec.sceneId).toBe(true);
    }
  });

  it('游戏资产预设全部水密且有指纹', () => {
    for (const preset of GAME_KERNEL_ASSET_PRESETS) {
      const build = buildGameKernelAsset(preset);
      expect(build.asset.facts.every((f) => f.watertight), preset.id).toBe(true);
      expect(build.fingerprint, preset.id).toMatch(/^[0-9a-f]{8}$/);
    }
  });
});

describe('跨方向 · 确定性', () => {
  it('三个方向的预设脚本重复构建，GLB 字节一致', () => {
    const a = buildDramaKernelProp(DRAMA_KERNEL_PROP_PRESETS[0]).glb;
    const b = buildDramaKernelProp(DRAMA_KERNEL_PROP_PRESETS[0]).glb;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);

    const c = buildVisualLearningModel(VISUAL_LEARNING_MODELS[0].sceneId)!.glb;
    const d = buildVisualLearningModel(VISUAL_LEARNING_MODELS[0].sceneId)!.glb;
    expect(Buffer.from(c).equals(Buffer.from(d))).toBe(true);

    const e = buildGameKernelAsset(GAME_KERNEL_ASSET_PRESETS[0]).asset.glb;
    const f = buildGameKernelAsset(GAME_KERNEL_ASSET_PRESETS[0]).asset.glb;
    expect(Buffer.from(e).equals(Buffer.from(f))).toBe(true);
  });
});

describe('跨方向 · 边界口径', () => {
  it('内核出口与三方向预设都不宣称工程能力', () => {
    const texts = [
      ygeo.summarizeKernelAsset(
        ygeo.buildKernelAsset('units("mm")\npart = box(1, 1, 1)', 'x'),
      ).join('\n'),
      ...DRAMA_KERNEL_PROP_PRESETS.map((p) => p.script),
      ...VISUAL_LEARNING_MODELS.map((m) => m.script + m.observe),
      ...GAME_KERNEL_ASSET_PRESETS.map((a) => a.script),
    ].join('\n');
    for (const word of ['可制造', '可施工', '已通过结构复核', '结构复核通过']) {
      expect(texts, `出现了肯定式断言「${word}」`).not.toContain(word);
    }
  });

  it('内核自己声明 geometryOnly', () => {
    expect(ygeo.GEOMETRY_ONLY).toBe(true);
  });
});
