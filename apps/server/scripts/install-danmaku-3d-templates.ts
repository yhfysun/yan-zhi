// 3D 弹幕玩法模板安装（game-studio · 直播互动 · three.js）
//
// 用法（在 apps/server 下）：
//   DATA_DIR=<数据目录> npx tsx scripts/install-danmaku-3d-templates.ts
//
// 模板内置 vendored three.js（vendor/three.module.min.js），工程自包含、可导出后独立运行。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { THREE_PLAY_SPECS, buildThreePlayFiles } from '../src/plugins/game-studio/danmaku-3d-templates.js';

const THREE_SOURCE = path.join(process.cwd(), 'src/plugins/game-studio/vendor/three.module.min.js');
const THREE_CORE = path.join(process.cwd(), 'src/plugins/game-studio/vendor/three.core.min.js');
const TEX_DIR = path.join(process.cwd(), 'src/plugins/game-studio/vendor/textures');
/** 贴图文件（用途命名，不用 cover/index 这类撞名）：源文件 → 工程内路径 */
const TEXTURES = [
  { src: 'chibi-gorge-night-bg.png', dest: 'assets/chibi-gorge-night-bg.png' },
  // 楼船/士兵：生成器导出的是无 alpha 的 RGB（棋盘格被烘成白底），
  // 已用 sharp ensureAlpha 抠成透明并转 webp（214KB / 136KB，比原 PNG 小 5 倍）。
  { src: 'chibi-louchuan-ship.webp', dest: 'assets/chibi-louchuan-ship.webp' },
  { src: 'chibi-soldier-infantry.webp', dest: 'assets/chibi-soldier-infantry.webp' },
];

function deterministicTemplateId(slug: string): string {
  return `gt_${createHash('sha256').update(`yanzhi-danmaku3d:${slug}`).digest('hex').slice(0, 32)}`;
}

function main(): void {
  if (!fs.existsSync(THREE_SOURCE)) {
    console.error(`✗ 缺少 vendored three.js：${THREE_SOURCE}`);
    process.exit(1);
  }
  const threeSource = fs.readFileSync(THREE_SOURCE, 'utf8');
  const threeCore = fs.existsSync(THREE_CORE) ? fs.readFileSync(THREE_CORE, 'utf8') : '';
  console.log(`three.js: ${(threeSource.length / 1024).toFixed(0)} KB + core ${(threeCore.length / 1024).toFixed(0)} KB`);

  // 贴图：真实素材随模板打包，工程自包含
  const textures: Array<{ path: string; content: Buffer }> = [];
  for (const t of TEXTURES) {
    const from = path.join(TEX_DIR, t.src);
    if (!fs.existsSync(from)) {
      console.warn(`  ⚠ 缺少贴图 ${t.src}，跳过`);
      continue;
    }
    textures.push({ path: t.dest, content: fs.readFileSync(from) });
    console.log(`  + ${t.dest} (${(fs.statSync(from).size / 1024).toFixed(0)} KB)`);
  }

  let ok = 0;
  for (const spec of THREE_PLAY_SPECS) {
    const record = installGameTemplate({
      id: deterministicTemplateId(spec.slug),
      title: spec.title,
      description: spec.description,
      runtime: 'canvas2d', // 仍是单 canvas（WebGL 上下文），不依赖 three3d 标签
      orientation: 'portrait',
      entry: 'index.html',
      builtin: true,
      provenance: {
        source: `yanzhi@danmaku3d:${spec.key}`,
        license: 'UNLICENSED',
        author: '言智游戏工作室',
        modifications: 'three.js 真实 3D 渲染：程序化地形/水面着色器/战船/粒子火焰；接入 __yzDanmakuHandler 弹幕桥与确定性仿真钩子；内置 vendored three.js（MIT）',
      },
      files: buildThreePlayFiles(spec, threeSource, threeCore, textures),
    });
    console.log(`✓ ${spec.key} → ${record.id}（${record.title}）`);
    ok++;
  }
  console.log(`\n完成：${ok}/${THREE_PLAY_SPECS.length} 个 3D 弹幕玩法模板入库。`);
}

main();
