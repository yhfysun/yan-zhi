// 空白工程脚手架（plan.md Task 2.1）：创建工程时生成可运行最小 Canvas 2D 工程。
// 所有路径都是工程内相对路径，经 GameWorkspaceStore 的安全校验落盘。
import type { WorkspaceFileInput } from '../../services/game-workspace-store.js';
import type { GameProjectManifest } from '@yan-zhi/shared';

export interface ScaffoldInput {
  manifest: GameProjectManifest;
}

/** 生成工程 game.json 内容（创建与 Remix 共用） */
export function manifestJson(manifest: GameProjectManifest): string {
  return `${JSON.stringify({
    schemaVersion: manifest.schemaVersion,
    id: manifest.id,
    title: manifest.title,
    runtime: manifest.runtime,
    orientation: manifest.orientation,
    entry: manifest.entry,
    status: manifest.status,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
    currentRevision: manifest.currentRevision,
  }, null, 2)}\n`;
}

function indexHtml(manifest: GameProjectManifest): string {
  const canvasSize = manifest.orientation === 'portrait'
    ? { w: 540, h: 960 }
    : { w: 960, h: 540 };
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
  <title>${manifest.title}</title>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; background: #101418; overflow: hidden; }
    #game { display: block; width: 100vw; height: 100vh; touch-action: none; }
  </style>
</head>
<body>
  <canvas id="game" width="${canvasSize.w}" height="${canvasSize.h}"></canvas>
  <script src="./src/main.js"></script>
</body>
</html>
`;
}

function mainJs(manifest: GameProjectManifest): string {
  return `// ${manifest.title} - 入口脚本（空白 Canvas 2D 模板）
// 画布已在 index.html 按画幅（${manifest.orientation}）设定分辨率，CSS 铺满窗口。
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const state = {
  x: canvas.width / 2,
  y: canvas.height / 2,
  vx: 120, // px/s
  vy: 90,
  radius: 24,
  last: performance.now(),
};

// 输入：键盘方向键 / 鼠标拖拽 / 触摸（最小可玩占位，替换成你的玩法）
const input = { dx: 0, dy: 0, dragging: false };
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') input.dx = -1;
  if (e.key === 'ArrowRight') input.dx = 1;
  if (e.key === 'ArrowUp') input.dy = -1;
  if (e.key === 'ArrowDown') input.dy = 1;
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' && input.dx < 0) input.dx = 0;
  if (e.key === 'ArrowRight' && input.dx > 0) input.dx = 0;
  if (e.key === 'ArrowUp' && input.dy < 0) input.dy = 0;
  if (e.key === 'ArrowDown' && input.dy > 0) input.dy = 0;
});
function pointerMove(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.width / rect.width;
  state.x = (clientX - rect.left) * scale;
  state.y = (clientY - rect.top) * (canvas.height / rect.height);
}
canvas.addEventListener('pointerdown', (e) => { input.dragging = true; pointerMove(e.clientX, e.clientY); });
canvas.addEventListener('pointermove', (e) => { if (input.dragging) pointerMove(e.clientX, e.clientY); });
window.addEventListener('pointerup', () => { input.dragging = false; });

function frame(now) {
  const dt = Math.min((now - state.last) / 1000, 0.05);
  state.last = now;
  if (!input.dragging) {
    state.x += state.vx * dt * (input.dx || 1);
    state.y += state.vy * dt * (input.dy || 1);
  }
  if (state.x < state.radius || state.x > canvas.width - state.radius) state.vx *= -1;
  if (state.y < state.radius || state.y > canvas.height - state.radius) state.vy *= -1;
  state.x = Math.max(state.radius, Math.min(canvas.width - state.radius, state.x));
  state.y = Math.max(state.radius, Math.min(canvas.height - state.radius, state.y));

  ctx.fillStyle = '#101418';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0f9f8f';
  ctx.beginPath();
  ctx.arc(state.x, state.y, state.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '16px sans-serif';
  ctx.fillText('${manifest.title}', 16, 28);
  ctx.font = '12px sans-serif';
  ctx.fillText('方向键 / 拖拽移动（占位玩法，编辑 src/main.js 开始制作）', 16, canvas.height - 16);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`;
}

function briefMd(manifest: GameProjectManifest): string {
  return `# 设计简报：${manifest.title}

- 工程ID：${manifest.id}
- 画幅：${manifest.orientation === 'portrait' ? '竖屏 9:16' : '横屏 16:9'}
- 运行时：Canvas 2D
- 状态：草稿

## 一句话玩法

（在这里写清楚：玩家做什么、怎么赢、怎么输。30 秒内能让人看懂。）

## 操作方式

- 键盘：方向键
- 鼠标 / 触摸：拖拽
`;
}

const PLAN_MD = `# 制作计划

## 里程碑

1. [ ] 核心循环可玩（移动、目标、胜负判定）
2. [ ] 重开与结束画面
3. [ ] 数值调优（难度曲线）
4. [ ] 通过 validate / simulate / playtest

## 备注

- 保持 \`index.html\` + \`src/main.js\` 的结构；新增文件都放 \`src/\` 与 \`assets/\`。
- 修改后用校验工具验证，不要只凭“写完了”。
`;

const ASSETS_CSV = `path,kind,source,license,author
assets/README.txt,other,original,CC0,言智原创
`;

const ASSETS_README = `素材目录。

每个进入发布构建的素材都必须在 design/assets.csv 与系统素材库中登记
source / license / author（见 ADR-0002 与模板许可元数据规范）。
`;

const VERIFICATION_MD = `# 验证记录

| 日期 | revision | validate | simulate | playtest | 备注 |
| --- | --- | --- | --- | --- | --- |
`;

/** 生成空白 Canvas 2D 工程的全部初始文件（作为 revision 1 提交） */
export function createBlankCanvas2DScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: manifest.entry || 'index.html', content: indexHtml(manifest) },
    { path: 'src/main.js', content: mainJs(manifest) },
    { path: 'design/brief.md', content: briefMd(manifest) },
    { path: 'design/plan.md', content: PLAN_MD },
    { path: 'design/assets.csv', content: ASSETS_CSV },
    { path: 'assets/README.txt', content: ASSETS_README },
    { path: 'design/verification.md', content: VERIFICATION_MD },
  ];
}
