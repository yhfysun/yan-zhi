// 空白工程脚手架（plan.md Task 2.1）：创建工程时生成可运行最小 Canvas 2D 工程。
// 所有路径都是工程内相对路径，经 GameWorkspaceStore 的安全校验落盘。
import type { WorkspaceFileInput } from '../../services/game-workspace-store.js';
import type { GameProjectManifest } from '@yan-zhi/shared';
import { GAMEDEV_SKILLS_CATALOG_MD } from '../../skills/gamedev-skills.generated.js';
import { GAMEDEV_ENGINE_SKILLS } from '../../skills/gamedev-engine-skills.generated.js';

/** 某引擎的专项 gamedev 技能（按需参考）；无对应组（canvas/cocos）返回空。 */
function engineSkillsOf(engine: string | undefined): Array<{ slug: string; name: string; description: string; md: string }> {
  if (!engine) return [];
  return GAMEDEV_ENGINE_SKILLS[engine] || [];
}

/**
 * 引擎专项技能落盘（方案 A）：把该引擎的整篇 SKILL.md 写进 `design/gamedev-skills/`，供按需 file_read。
 * 不挂 agent.skill_ids、不进 builtinSkillDefaults → 不自动注入 → Web 工程零污染（canvas 返回空）。
 */
function ENGINE_SKILL_FILES(engine: string | undefined, _manifest: GameProjectManifest): WorkspaceFileInput[] {
  return engineSkillsOf(engine).map((s) => ({
    path: `design/gamedev-skills/${s.slug}.md`,
    content: `<!-- gamedev ${engine} 专项（awesome-gamedev-agent-skills, Apache-2.0）：按需参考，不自动注入 -->\n\n${s.md}\n`,
  }));
}

/** 给 design/skills.md 追加「本引擎可用（按需参考）」段。 */
function engineSkillsCatalogSection(engine: string | undefined): string {
  const list = engineSkillsOf(engine);
  if (!list.length) return '';
  return [
    '',
    `## 本引擎专项技能（${engine}）—— 按需参考，不自动注入`,
    '',
    `> 已随工程落盘到 \`design/gamedev-skills/<slug>.md\`，用 game_project_read_file / file_read 取用。`,
    ...list.map((s) => `- **${s.name}** ｜ ${(s.description || '').slice(0, 80)}`),
    '',
  ].join('\n');
}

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
    engine: manifest.engine,
    targets: manifest.targets,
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

const ASSETS_CSV = `path,kind,source,license,author,ai_generated,disclosed,transparent
assets/README.txt,other,original,CC0,言智原创,,否,
`;

const ASSETS_README = `素材目录。

每个进入发布构建的素材都必须在 design/assets.csv 与系统素材库中登记
source / license / author（见 ADR-0002 与模板许可元数据规范）。

design/assets.csv 列：path,kind,source,license,author,ai_generated,disclosed,transparent
- ai_generated=是 时，disclosed 必须写清 AI 工具、预生成还是实时生成、玩家可见性
  （Steam / itch 上架的 AI 披露硬要求，缺失会被静态校验以 ASSET_AI_UNDISCLOSED 拦下，导出随之失败）。
- transparent=是 时，对应 PNG 必须真有 alpha 通道；校验器会读 IHDR 判断，
  没有 alpha 会报 ASSET_FAKE_TRANSPARENCY（生成图常把棋盘格背景烤进像素＝假透明）。
- 出现在 assets/ 下却没登记的素材文件会报 ASSET_UNREGISTERED。
- 空白行的 disclosed 默认「否」，README 这类非 AI 素材无需披露。
`;

const VERIFICATION_MD = `# 验证记录

| 日期 | revision | validate | simulate | playtest | 备注 |
| --- | --- | --- | --- | --- | --- |
`;

const KNOWLEDGE_MD = `# 知识规则与 groundTruth

普通游戏可以不声明知识规则。教育游戏必须创建 \`design/knowledge.json\`，并让规则真正改变游戏结果。

## 文件契约

\`\`\`json
{
  "version": 1,
  "goal": "玩家通过重复游玩应改善的可观察决策",
  "rules": [
    {
      "id": "K1",
      "kind": "skill",
      "statement": "规则本体的准确表述",
      "misconception": "一个合理但错误、且会产生可观察代价的误区",
      "source": "作者、书名/标准、版本、章节或可检索链接",
      "boundary": "simplified",
      "boundaryNote": "本游戏简化了什么，哪些现实条件未覆盖",
      "mechanic": "这条规则如何改变动作、状态、反馈或胜负",
      "verification": "对应源码规则测试或 seed 验证说明",
      "dependsOn": []
    }
  ]
}
\`\`\`

来源必填。\`boundary\` 只允许 \`exact\`、\`simplified\`、\`fictionalised\`；不是 exact 时必须写 \`boundaryNote\`。\`skill\` 规则必须写 \`misconception\`。

## 测试钩子

除现有 \`reset(seed)\`、\`step(action)\`、\`getState()\` 外，groundTruth 还需要：

\`\`\`js
window.__yzGameTestHooks = {
  reset(seed),
  step(action),
  getState() {
    // score 越高越好，便于比较 informed 与误区策略
    return { score, status: 'playing' | 'won' | 'lost' };
  },
  nextAction({ strategy, ruleId }) {
    // strategy: 'informed' | 'misconception'
    // 误区策略应在有机会时选择 ruleId 对应的 violation，其他时候正常玩
  },
  actionTags(action) {
    // 返回如 ['K1:follow'] 或 ['K1:violate']
  },
};
\`\`\`

验证会在同一组固定 seed 上分别运行正确策略和每条 skill 规则的误区策略。只有正确策略执行了 follow、误区策略执行了 violate，且正确策略得分显著更高时，groundTruth 才通过。报告写入 \`evidence/ground-truth/report.json\`。

除“得分更高”外，正确策略与误区策略的**最终胜负结局必须不同**（如遵守时 \`won\`、违反后 \`lost\`）。若只是掉分却不改变结局，说明该规则并非决定胜负的关键，会判为 \`GROUND_TRUTH_RULE_NOT_DECISIVE\)，需要让这条规则真正参与胜负判定。

自动验证只能证明规则影响结果，不能替代真人试玩和学习迁移测试。

## 人机共用训练环境（可选）：design/env.json

想让游戏同时成为 AI Agent 的训练/评测环境（对标 Game-Anything 的 ga.json + ga arena），额外创建 \`design/env.json\`：

\`\`\`json
{
  "version": 1,
  "goal": "Agent 用同一套规则训练时应改善的可观察决策",
  "actionSpace": [{ "id": 0 }, { "id": 1 }, { "id": 2 }],
  "observationFields": ["score", "status"],
  "difficultyTiers": [
    { "id": "train", "seeds": [42, 143, 244] },
    { "id": "heldout", "seeds": [900, 901] }
  ],
  "split": { "train": ["train"], "heldout": ["heldout"] },
  "deterministic": true
}
\`\`\`

- \`actionSpace[].id\` 是传给 \`step()\` 的值（数值输入模板用 0/1/2…）。
- 擂台（game_project_arena）用 random / greedy / informed 三种策略在无头环境跑同一份规则：只有当 **informed 在留出档 (heldout) 上明显胜过基线**（净胜率差 ≥ 0.15）才判定“这套规则真的在奖励知识”（\`ARENA_NOT_TRAINABLE\` 抓出随机也能赢的环境）；并给出 informed 胜率落在 20–80% 的有效难度档（\`ga window\` 等价）。
- 若游戏用字符串动作，需保证这些动作可被 \`step()\` 稳定接受；informed 策略依赖 \`nextAction\` 钩子，缺失时擂台如实返回 pending，不冒充通过。
- 上架策展目录（对标 GameHub）需中英双语：用 GET /localization 检测，缺 en 会给 \`L10N_EN_MISSING\`。
`;

/** 所有引擎脚手架共用的 design/ 文档 + 素材目录登记（引擎专项技能在 gamedevEngineSkillFiles 里追加）。 */
function sharedDesignFiles(manifest: GameProjectManifest, runtimeOverride?: string, engine?: string): WorkspaceFileInput[] {
  const m = runtimeOverride ? { ...manifest, runtime: runtimeOverride as GameProjectManifest['runtime'] } : manifest;
  const skillsMd = GAMEDEV_SKILLS_CATALOG_MD + engineSkillsCatalogSection(engine);
  return [
    { path: 'design/brief.md', content: briefMd(m) },
    { path: 'design/plan.md', content: PLAN_MD },
    { path: 'design/assets.csv', content: ASSETS_CSV },
    { path: 'design/knowledge.md', content: KNOWLEDGE_MD },
    { path: 'design/skills.md', content: skillsMd },
    { path: 'assets/README.txt', content: ASSETS_README },
    { path: 'design/verification.md', content: VERIFICATION_MD },
  ];
}

/**
 * 按工程引擎下盘「gamedev 引擎专项技能」整篇 SKILL.md 到工程目录（方案 A：按需参考、零污染）。
 * 只有匹配工程引擎的技能会落盘，Web 工程不会拿到 Unity/Godot 专项；模型用 game_project_read_file /
 * file_read 按需取用，不进任何内置 agent 的 skill_ids（不自动注入）。见 gamedev-skills.generated.ts。
 */
export function gamedevEngineSkillFiles(engine: string | undefined, manifest: GameProjectManifest): WorkspaceFileInput[] {
  return ENGINE_SKILL_FILES(engine, manifest);
}

/** 生成空白 Canvas 2D 工程的全部初始文件（作为 revision 1 提交） */
export function createBlankCanvas2DScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: manifest.entry || 'index.html', content: indexHtml(manifest) },
    { path: 'src/main.js', content: mainJs(manifest) },
    ...sharedDesignFiles(manifest),
    ...gamedevEngineSkillFiles(manifest.engine || 'canvas', manifest),
  ];
}

function godotQuote(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function godotProjectFile(manifest: GameProjectManifest): string {
  const width = manifest.orientation === 'portrait' ? 540 : 960;
  const height = manifest.orientation === 'portrait' ? 960 : 540;
  return `; Engine configuration file.
; Generated by 言智游戏工作室. The official Godot editor remains the source of truth.
config_version=5

[application]

config/name="${godotQuote(manifest.title)}"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.3", "GL Compatibility")

[display]

window/size/viewport_width=${width}
window/size/viewport_height=${height}
window/stretch/mode="canvas_items"
window/handheld/orientation=${manifest.orientation === 'portrait' ? 1 : 0}

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
textures/default_filters/use_nearest_mipmap_filter=false
`;
}

function godotMainScene(manifest: GameProjectManifest): string {
  const width = manifest.orientation === 'portrait' ? 540 : 960;
  const height = manifest.orientation === 'portrait' ? 960 : 540;
  const centerX = Math.round(width / 2);
  const centerY = Math.round(height / 2);
  return `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]

[node name="Main" type="Node2D"]
script = ExtResource("1_main")

[node name="Background" type="ColorRect" parent="."]
offset_right = ${width}.0
offset_bottom = ${height}.0
mouse_filter = 2
color = Color(0.063, 0.078, 0.094, 1)

[node name="Player" type="CharacterBody2D" parent="."]
position = Vector2(${centerX}, ${centerY})

[node name="Visual" type="Polygon2D" parent="Player"]
polygon = PackedVector2Array(-22, -22, 22, -22, 22, 22, -22, 22)
color = Color(0.059, 0.624, 0.561, 1)

[node name="Title" type="Label" parent="."]
offset_left = 16.0
offset_top = 14.0
offset_right = ${width - 16}.0
offset_bottom = 48.0
text = "${godotQuote(manifest.title)}"

[node name="Hint" type="Label" parent="."]
offset_left = 16.0
offset_top = ${height - 42}.0
offset_right = ${width - 16}.0
offset_bottom = ${height - 12}.0
text = "方向键 / WASD 移动 · 触碰边界反弹（占位玩法，编辑 scripts/main.gd 开始制作）"
`;
}

function godotMainScript(manifest: GameProjectManifest): string {
  const width = manifest.orientation === 'portrait' ? 540 : 960;
  const height = manifest.orientation === 'portrait' ? 960 : 540;
  return `extends Node2D
## ${manifest.title} - 最小可玩占位脚本。
## 所有玩法逻辑都放在这个受版本管理的工程里，由官方 Godot 命令行导出构建。

const VIEW_SIZE := Vector2(${width}.0, ${height}.0)
const SPEED := 210.0
const RADIUS := 22.0

@onready var player: CharacterBody2D = $Player

var velocity := Vector2(140.0, 96.0)

func _ready() -> void:
	player.position = VIEW_SIZE * 0.5

func _physics_process(delta: float) -> void:
	var direction := Vector2.ZERO
	if Input.is_key_pressed(KEY_LEFT) or Input.is_key_pressed(KEY_A):
		direction.x -= 1.0
	if Input.is_key_pressed(KEY_RIGHT) or Input.is_key_pressed(KEY_D):
		direction.x += 1.0
	if Input.is_key_pressed(KEY_UP) or Input.is_key_pressed(KEY_W):
		direction.y -= 1.0
	if Input.is_key_pressed(KEY_DOWN) or Input.is_key_pressed(KEY_S):
		direction.y += 1.0
	if direction.length() > 0.0:
		velocity = direction.normalized() * SPEED
	player.position += velocity * delta
	var min_pos := Vector2(RADIUS, RADIUS)
	var max_pos := VIEW_SIZE - Vector2(RADIUS, RADIUS)
	if player.position.x <= min_pos.x or player.position.x >= max_pos.x:
		velocity.x *= -1.0
	if player.position.y <= min_pos.y or player.position.y >= max_pos.y:
		velocity.y *= -1.0
	player.position = player.position.clamp(min_pos, max_pos)
`;
}

function godotExportPresets(): string {
  const presets = [
    { name: 'Web', platform: 'Web', path: 'build/web/index.html' },
    { name: 'Windows Desktop', platform: 'Windows Desktop', path: 'build/windows/{{project_name}}.exe' },
    { name: 'Linux', platform: 'Linux', path: 'build/linux/{{project_name}}.x86_64' },
    { name: 'macOS', platform: 'macOS', path: 'build/macos/{{project_name}}.zip' },
  ];
  return presets.map((preset, index) => `[preset.${index}]

name="${preset.name}"
platform="${preset.platform}"
runnable=true
advanced_options=false
dedicated_server=false
custom_features=""
export_filter="all_resources"
include_filter=""
exclude_filter=""
export_path="${preset.path}"
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false
script_export_mode=2

[preset.${index}.options]
custom_template/debug=""
custom_template/release=""
`).join('\n');
}

/** Godot 2D 起步工程：项目文件、可运行场景、脚本和四种官方导出预设。 */
export function createBlankGodot2DScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: 'project.godot', content: godotProjectFile(manifest) },
    { path: 'main.tscn', content: godotMainScene(manifest) },
    { path: 'scripts/main.gd', content: godotMainScript(manifest) },
    { path: 'export_presets.cfg', content: godotExportPresets() },
    ...sharedDesignFiles(manifest, 'external-godot', 'godot'),
    ...gamedevEngineSkillFiles('godot', manifest),
  ];
}

// ── 外部引擎起步工程（对标 Godot 的骨架 + setup 文档；真实构建/打开需本机装对应编辑器）──
// 这些工程生成「可在官方编辑器打开、可被 game_target_build 命令行驱动」的最小骨架，
// 玩法/场景/资源由 Agent 后续在同一份受版本管理的工程里补；构建产物与哈希由导出链路记录。

function sanitizeEngineName(title: string): string {
  const ascii = (title || 'Game').replace(/[^0-9A-Za-z_]/g, '');
  const safe = ascii.replace(/^[0-9]+/, '');
  return safe || 'Game';
}

/** Unity：ProjectVersion + Packages/manifest + 一个 MonoBehaviour 入口 + 打开/构建说明。 */
export function createBlankUnityScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  const proj = sanitizeEngineName(manifest.title);
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: 'ProjectSettings/ProjectVersion.txt', content: 'm_EditorVersion: 2022.3.62f1\nc=1\n' },
    { path: 'Packages/manifest.json', content: JSON.stringify({ dependencies: { 'com.unity.2d.sprite': '1.0.0', 'com.unity.ugui': '1.0.0' } }, null, 2) },
    {
      path: 'Assets/Scripts/GameMain.cs',
      content: `using UnityEngine;\n\n/// <summary>${proj} 入口占位脚本（受版本管理，由官方 Unity 命令行构建）。</summary>\npublic class GameMain : MonoBehaviour\n{\n    public float speed = 4f;\n\n    void Update()\n    {\n        var h = Input.GetAxis("Horizontal");\n        var v = Input.GetAxis("Vertical");\n        transform.position += new Vector3(h, v, 0) * (speed * Time.deltaTime);\n    }\n}\n`,
    },
    { path: 'design/unity-setup.md', content: `# Unity 工程打开与构建\n\n- 用 Unity Hub 以 **2022.3 LTS** 打开本目录（首次会生成 Library/ 与默认场景）。\n- 打开后新建场景，把 \`Assets/Scripts/GameMain.cs\` 挂到一个 GameObject 上；资源放 \`Assets/\`。\n- 命令行构建走 \`game_target_build\`（需本机安装 Unity 编辑器与 License）；\`Unity -batchmode -quit -projectPath . -buildTarget ...\`。\n- 素材按 Web 同款纪律登记进 \`design/assets.csv\`（含 AI 披露 / 透明）。\n` },
    ...sharedDesignFiles(manifest, 'external-unity', 'unity'),
    ...gamedevEngineSkillFiles('unity', manifest),
  ];
}

/** Unreal：.uproject + 一个 C++ 模块骨架 + 右键生成工程文件说明。 */
export function createBlankUnrealScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  const proj = sanitizeEngineName(manifest.title);
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: `${proj}.uproject`, content: JSON.stringify({ EngineAssociation: '5.4', Modules: [{ Name: proj, Type: 'Runtime', LoadingPhase: 'Default' }], Plugins: [] }, null, 2) },
    { path: `Source/${proj}/${proj}.Build.cs`, content: `using UnrealBuildTool;\n\npublic class ${proj}ModuleRules : ModuleRules\n{\n    public ${proj}ModuleRules(ReadOnlyTargetRules Target) : base(Target)\n    {\n        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;\n        PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore" });\n    }\n}\n` },
    { path: `Source/${proj}/${proj}.cpp`, content: `#include "CoreMinimal.h"\n\n// ${proj} — 受版本管理的最小 Unreal C++ 模块占位。\n// 在编辑器中创建 GameMode/关卡；构建走 game_target_build（需本机 Unreal 引擎与 UBT）。\n` },
    { path: 'design/unreal-setup.md', content: `# Unreal 工程打开与构建\n\n- 右键 \`${proj}.uproject\` → Switch Unreal Engine version / Generate Visual Studio project files。\n- 打开后创建 GameMode 与关卡；玩法在编辑器或 C++ 内补。\n- 命令行构建走 \`game_target_build\`（需本机 Unreal Engine + UnrealBuildTool）。\n- 素材登记 \`design/assets.csv\`（AI 披露 / 透明纪律同 Web）。\n` },
    ...sharedDesignFiles(manifest, 'external-unreal', 'unreal'),
    ...gamedevEngineSkillFiles('unreal', manifest),
  ];
}

/** Cocos Creator：package.json + tsconfig + 一个组件脚本 + 打开说明。 */
export function createBlankCocosScaffold({ manifest }: ScaffoldInput): WorkspaceFileInput[] {
  const proj = sanitizeEngineName(manifest.title);
  return [
    { path: 'game.json', content: manifestJson(manifest) },
    { path: 'package.json', content: JSON.stringify({ name: proj, uuid: `cocos-${proj}`, version: '1.0.0', creator: { version: '3.8.3' }, type: '2d' }, null, 2) },
    { path: 'tsconfig.json', content: JSON.stringify({ extends: './temp/tsconfig.cocos.json', compilerOptions: { strict: false } }, null, 2) },
    { path: 'assets/scripts/GameMain.ts', content: `import { _decorator, Component } from 'cc';\nconst { ccclass } = _decorator;\n\n/** ${proj} 入口组件占位（受版本管理，由官方 Cocos Creator 构建）。 */\n@cclass('GameMain')\nexport class GameMain extends Component {\n    start() {}\n    update(dt: number) {}\n}\n` },
    { path: 'design/cocos-setup.md', content: `# Cocos Creator 工程打开与构建\n\n- 用 Cocos Creator **3.8.x** 打开本目录，新建场景并挂 \`assets/scripts/GameMain.ts\`。\n- 构建 Web/原生包走 \`game_target_build\`（需本机 Cocos Creator 与对应构建服务）。\n- 素材登记 \`design/assets.csv\`（AI 披露 / 透明纪律同 Web）。\n` },
    ...sharedDesignFiles(manifest, 'external-cocos', 'cocos'),
    ...gamedevEngineSkillFiles('cocos', manifest),
  ];
}

