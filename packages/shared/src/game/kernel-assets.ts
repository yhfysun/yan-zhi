// 游戏工作室 · 3D 资产生产（ygeo 内核）。
//
// 定位：游戏工程需要大量 3D 资产，内核提供一条**本地、免费、毫秒级**的生产线。
// 与短剧道具的区别：游戏资产要进工程文件树（assets/），所以这里额外给出
// 「建议落盘路径 + 字节大小 + 确定性指纹」，方便工程侧校验与去重。
//
// ★ 硬约束 2：只表达几何事实，不含公差、工艺与结构复核。

import * as ygeo from '../geometry/index';

export interface GameKernelAssetPreset {
  id: string;
  label: string;
  /** 建议落进工程文件树的路径（相对工程根） */
  suggestedPath: string;
  script: string;
}

/** 收集品：带倒角的六棱柱晶体 */
export const ASSET_CRYSTAL: GameKernelAssetPreset = {
  id: 'kernel-crystal',
  label: '六棱柱晶体',
  suggestedPath: 'assets/models/crystal.glb',
  script: [
    'units("m")',
    'crystal = prism(6, 0.25, 0.6)',
    '  | mat("crystal", color=(0.35, 0.75, 0.9), metallic=0.1, roughness=0.15)',
    '  | bevel(outer_rim, 0.03)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 平台：带四个铆钉孔的方形平台 */
export const ASSET_PLATFORM: GameKernelAssetPreset = {
  id: 'kernel-platform',
  label: '方形平台',
  suggestedPath: 'assets/models/platform.glb',
  script: [
    'units("m")',
    'platform = box(2, 2, 0.2)',
    '  | mat("stone", color=(0.62, 0.62, 0.6), metallic=0.0, roughness=0.85)',
    '  | hole(0.05, at=[(-0.8, -0.8, 0.1), (0.8, -0.8, 0.1), (-0.8, 0.8, 0.1), (0.8, 0.8, 0.1)], segs=16)',
    '  | bevel(outer_rim, 0.02)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 弹药箱：开口薄壁箱 + 盖子 */
export const ASSET_AMMO_BOX: GameKernelAssetPreset = {
  id: 'kernel-ammo-box',
  label: '弹药箱',
  suggestedPath: 'assets/models/ammo-box.glb',
  script: [
    'units("m")',
    'body = box(0.5, 0.3, 0.3)',
    '  | mat("olive", color=(0.3, 0.36, 0.22), metallic=0.3, roughness=0.7)',
    '  | shell(0.012, open=top)',
    'lid = box(0.52, 0.32, 0.03) | translate((0, 0, 0.165))',
    '  | mat("olive", color=(0.27, 0.33, 0.2), metallic=0.3, roughness=0.75)',
    '  | bevel(outer_rim, 0.004)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

export const GAME_KERNEL_ASSET_PRESETS: readonly GameKernelAssetPreset[] = [
  ASSET_CRYSTAL,
  ASSET_PLATFORM,
  ASSET_AMMO_BOX,
];

export function findGameKernelAsset(id: string): GameKernelAssetPreset | undefined {
  return GAME_KERNEL_ASSET_PRESETS.find((a) => a.id === id);
}

export interface GameKernelAssetBuild {
  preset: GameKernelAssetPreset;
  asset: ygeo.KernelAsset;
  /** GLB 字节数（工程侧落盘与预算用） */
  byteLength: number;
  /** 内容指纹：同脚本必然同指纹（工程侧去重与校验用） */
  fingerprint: string;
  /** 建议落盘路径 */
  suggestedPath: string;
}

/** 指纹：FNV-1a（32 位）。够用来判「同脚本是否产出同字节」，不是加密哈希。 */
function fingerprintOf(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildGameKernelAsset(preset: GameKernelAssetPreset): GameKernelAssetBuild {
  const asset = ygeo.buildKernelAsset(preset.script, preset.label);
  return {
    preset,
    asset,
    byteLength: asset.glb.byteLength,
    fingerprint: fingerprintOf(asset.glb),
    suggestedPath: preset.suggestedPath,
  };
}

/** 用自定义脚本生产资产（游戏制作人写脚本时走这条） */
export function buildGameKernelAssetFromScript(
  script: string,
  label: string,
  suggestedPath: string,
): GameKernelAssetBuild {
  const asset = ygeo.buildKernelAsset(script, label);
  return {
    preset: { id: 'custom', label, suggestedPath, script },
    asset,
    byteLength: asset.glb.byteLength,
    fingerprint: fingerprintOf(asset.glb),
    suggestedPath,
  };
}

// ───────────────────────── 文本安全打包 ─────────────────────────

/**
 * 纯 JS base64（不依赖 Buffer / btoa，Node 与浏览器同跑）。
 *
 * ★ 为什么不用 Buffer：shared 是平台无关层，浏览器里没有 Buffer。
 */
export function toBase64(bytes: Uint8Array): string {
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += CHARS[b0 >> 2];
    out += CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? CHARS[b2 & 63] : '=';
  }
  return out;
}

export interface GameKernelAssetFile {
  /** 工程内相对路径 */
  path: string;
  /** 文本内容（game_project_write_files 只收文本） */
  content: string;
}

export interface GameKernelAssetPackage {
  /** base64 资产模块：export default "<base64>" */
  assetModule: GameKernelAssetFile;
  /** 加载器：把 base64 解成 ArrayBuffer，交给 GLTFLoader */
  loader: GameKernelAssetFile;
  /** 建议在游戏代码里怎么用（写进摘要给模型看） */
  usage: string;
}

/**
 * 把二进制 GLB 打包成**文本文件**，以便写进只存文本的游戏工程。
 *
 * ★ 为什么需要：game_project_write_files 的 files[].content 是 string，
 *   二进制 GLB 进不去。而游戏工程目前没有二进制资产库。
 *   所以这里产出「base64 模块 + 加载器」两个文本文件，Agent 用
 *   game_project_write_files 写进工程后，游戏代码 import 加载器即可。
 *
 * ★ 已知取舍：base64 会让体积膨胀约 33%。真要存二进制，
 *   需要给游戏工程加一条二进制资产通道（独立特性，不在这里）。
 */
export function packageGameKernelAsset(
  build: GameKernelAssetBuild,
  options: { moduleName?: string } = {},
): GameKernelAssetPackage {
  const base = build.suggestedPath.replace(/\.glb$/i, '');
  const moduleName = options.moduleName
    ?? base.split('/').pop()!.replace(/[^A-Za-z0-9_]/g, '_');
  const b64 = toBase64(build.asset.glb);
  return {
    assetModule: {
      path: `${base}.glb.b64.js`,
      content: `// 由 ygeo 几何内核生成（${build.preset.label}，指纹 ${build.fingerprint}，${build.byteLength} 字节）\n`
        + `// 几何事实：${build.asset.facts.map((f) => `${f.partId} ${f.size.join('×')}${build.asset.units}`).join('；')}\n`
        + `// 仅表达几何事实，不含公差、工艺与结构复核。\n`
        + `export default "${b64}";\n`,
    },
    loader: {
      path: `${base}.loader.js`,
      content: [
        `// 把 base64 资产模块解成 ArrayBuffer，交给 GLTFLoader。`,
        `import b64 from './${moduleName}.glb.b64.js';`,
        ``,
        `export function ${moduleName}Buffer() {`,
        `  const bin = atob(b64);`,
        `  const out = new Uint8Array(bin.length);`,
        `  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);`,
        `  return out.buffer;`,
        `}`,
        ``,
      ].join('\n'),
    },
    usage: `import { ${moduleName}Buffer } from './${base}.loader.js';\n`
      + `const gltf = await new GLTFLoader().parseAsync(${moduleName}Buffer(), '');`,
  };
}
