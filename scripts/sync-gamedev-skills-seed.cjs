// 从第三方技能语料 awesome-gamedev-agent-skills（Apache-2.0）生成游戏工作室内置技能种子：
//   apps/server/src/skills/gamedev-skills.generated.ts
//
// 真相源 = `build/game-studio/gamedev-skills-source/`（浅克隆的第三方仓库，仅供移植，不进发行包）。
// 为什么要生成而不是手抄：db.ts 的 skill 正文有 2000 字预算（超了静默截断），手抄两份必然漂移；
// 上游更新后重跑本脚本即可刷新，`apps/server/test/gamedev-skills.test.ts` 会回读校验。
//
// 用法：node scripts/sync-gamedev-skills-seed.cjs [--source <dir>]
//
// 精选原则（见 docs / build/game-studio/NOTICE.md）：本仓库游戏工作室是自研
// three.js + Canvas 2D + HTML5 路线，因此**只移植引擎无关的方法论与 Web 引擎技能**；
// 上游 Godot/Unity/Unreal/Roblox 等原生引擎技能（约 48 个）不移植——我们的构建/验收链路
// 不驱动这些工具链，塞进提示词只会占预算并把模型往错误引擎上带。
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = process.argv.includes('--source')
  ? path.resolve(process.argv[process.argv.indexOf('--source') + 1])
  : path.join(ROOT, 'build', 'game-studio', 'gamedev-skills-source');
const OUT = path.join(ROOT, 'apps', 'server', 'src', 'skills', 'gamedev-skills.generated.ts');

/** 正文预算：与 truncateSkillBody 的 2000 字留余量——连同下面的引擎收口句一起注入时不能被截断。 */
const BODY_BUDGET = 1740;

/**
 * 引擎收口句（追加在每条正文末尾，计入预算）：上游技能是按 12 个引擎写的，摘要里会残留
 * Godot/Unity 的节点名与 API 词。我们的游戏工作室工程只有 HTML5 + three.js + Canvas 2D，
 * 不写这一句，模型会照抄上游的 `CharacterBody2D` / `CanvasScaler` 进我们的工程。
 */
const ENGINE_FOOTER = '\n\n> 落地口径：本工程是 Web 路线（HTML5 + three.js / Canvas 2D），上面若出现 Godot/Unity/Unreal/Roblox 的节点名或 API，**只取其原则，用 Web 等价实现**，不要照抄语法。随本技能落盘的只有全文参考（上游其余子参考文件未移植）。';

/**
 * 精选集。dir = 上游相对路径；id = skill 主键；name/description/triggers 为**中文索引层**
 * （每一轮都进「可用 Skills」列表，决定模型会不会想起用它，所以必须写我们用户的说法）；
 * fullRef = 是否把上游 SKILL.md 全文一并落盘（代码量大的引擎专项才值得，其余靠正文即可）。
 */
const CURATED = [
  // ── 制作人 / 立项与节奏 ─────────────────────────────────────────────
  { dir: 'workflows/game-loop', id: 'skill_gd_game_loop', name: '游戏核心循环设计', category: '游戏',
    description: '把一句创意收敛成「值得再玩一次」的核心循环：动词、反馈、成长、失败代价，再决定该投多少精力。做新玩法方案、评估创意值不值得做、或玩家反馈「不好玩/很空」时使用。',
    triggers: ['核心循环', 'gameplay loop', '玩法', '游戏创意', '立项', '不好玩', '好玩吗', '游戏方案', '机制设计'] },
  { dir: 'workflows/prototype-fast', id: 'skill_gd_prototype_fast', name: '快速原型验证', category: '游戏',
    description: '一个问题、一次性的灰盒原型：最少素材、调试 HUD、立刻试玩，然后决定保留/砍掉/重调数值。验证某个玩法成不成立时用，不要一上来做完整工程。',
    triggers: ['原型', 'prototype', '灰盒', 'greybox', '试一下', '验证玩法', '快速验证', '先做个 demo 试试'] },
  { dir: 'workflows/game-docs', id: 'skill_gd_game_docs', name: '游戏设计文档 GDD', category: '游戏',
    description: '一页纸 GDD + 功能索引 + 短功能说明，并与代码保持同步。写 design/brief.md、整理需求、多人交接或需要验收清单时使用。',
    triggers: ['GDD', '设计文档', '需求文档', 'brief', '功能清单', '文档同步', '策划案'] },
  { dir: 'disciplines/level-design', id: 'skill_gd_level_design', name: '关卡设计与节奏', category: '游戏',
    description: '玩家度量、钥匙/能力门控与软锁检查、blockout 布局、难度曲线与节奏。做关卡、地图、教学关，或玩家反馈卡关/太简单时使用。',
    triggers: ['关卡', 'level', '地图设计', '节奏', '难度曲线', '卡关', '软锁', '教学关', 'blockout'] },
  { dir: 'disciplines/procedural-gen', id: 'skill_gd_procedural_gen', name: '程序化生成', category: '游戏',
    description: '种子化随机、地牢布局、波函数坍缩、噪声地形、掉落表。要随机地图/关卡/掉落，或需要可复现的每日挑战时使用。',
    triggers: ['随机生成', '程序化', 'procedural', '地牢生成', 'mapgen', 'noise', '种子', '掉落表', '每日挑战'] },

  // ── 设计专家 / 玩法结构与 AI ────────────────────────────────────────
  { dir: 'disciplines/game-ai', id: 'skill_gd_game_ai', name: '游戏 AI 选型与实现', category: '游戏',
    description: '敌人/NPC 行为：FSM、行为树、效用 AI、GOAP 怎么选，加上感知、转向、A* 寻路。做敌人行为、NPC 巡逻追击，或角色「看起来很蠢」时使用。',
    triggers: ['敌人 AI', 'NPC', 'AI 行为', '寻路', 'pathfinding', '状态机', '行为树', '追击', '巡逻'] },
  { dir: 'disciplines/ai-behavior-trees-utility-ai', id: 'skill_gd_behavior_tree', name: '行为树与效用 AI 骨架', category: '游戏',
    description: '引擎无关的行为树 / 效用 AI 代码骨架：Blackboard、响应式 composite、装饰器、响应曲线。需要一套可复用的 AI 决策代码而不是散落的 if 时使用。',
    fullRef: true,
    triggers: ['行为树', 'behavior tree', 'utility ai', '效用', 'blackboard', 'GOAP', '决策树', 'selector'] },
  { dir: 'disciplines/dialogue-systems', id: 'skill_gd_dialogue', name: '分支对话系统', category: '游戏',
    description: 'Ink / Yarn Spinner / JSON 图的分支对话：选项、条件、变量、本地化 ID。做剧情对话、选项分支、视觉小说文本时使用。',
    fullRef: true,
    triggers: ['对话', '剧情', '分支选项', 'dialogue', 'ink', 'yarn', '视觉小说', '文本树'] },
  { dir: 'disciplines/save-systems', id: 'skill_gd_save_systems', name: '存档与读档设计', category: '游戏',
    description: '存什么、槽位与自动存档、原子写入、版本迁移。做存档、断点续玩、云档兼容或存档丢失排查时使用。',
    fullRef: true,
    triggers: ['存档', '读档', 'save', 'load', '进度保存', '自动存档', '存档槽位', '存档丢失'] },
  { dir: 'genres/platformer', id: 'skill_gd_platformer', name: '平台跳跃玩法', category: '游戏',
    description: '跳跃手感四件套（土狼时间、输入缓冲、变高跳、下落重力）、蹬墙跳、 hazard、检查点。做横版跳跃或反馈「跳起来很硬/总判空」时使用。',
    triggers: ['平台跳跃', '横版', 'platformer', '跳跃手感', '二段跳', '土狼时间', 'jump', '关卡跳跃'] },
  { dir: 'genres/roguelike', id: 'skill_gd_roguelike', name: 'Roguelike 局内结构', category: '游戏',
    description: '单局结构、永久死亡、元进度、种子局与每日局、回合顺序、视野。做肉鸽、卡牌肉鸽或「重开一局」的体验时使用。',
    triggers: ['roguelike', '肉鸽', '永久死亡', 'permadeath', '元进度', '局内', '回合制', '每日局'] },
  { dir: 'genres/rpg', id: 'skill_gd_rpg', name: 'RPG 数值与成长', category: '游戏',
    description: '带修饰符栈的属性、经验曲线、伤害公式、物品装备、任务系统。做数值成长、装备体系或战斗平衡时使用。',
    triggers: ['RPG', '数值', '属性', '经验', '等级', '装备', '伤害公式', '成长曲线', '任务系统'] },
  { dir: 'genres/puzzle', id: 'skill_gd_puzzle', name: '解谜玩法与可解性校验', category: '游戏',
    description: '三消连锁、推箱子、唯一解网格、精确撤销、用求解器验证关卡。做消除/益智类，或要保证关卡真的有解时使用。',
    triggers: ['解谜', '消除', '三消', '推箱子', 'puzzle', '关卡校验', '唯一解', '求解器', '益智'] },
  { dir: 'genres/tower-defense', id: 'skill_gd_tower_defense', name: '塔防玩法', category: '游戏',
    description: '车道/迷宫寻路、波次节奏、索敌逻辑、护甲与飞行克制、金币经济、波次曲线校验器。做塔防、守卫类玩法时使用。',
    triggers: ['塔防', 'tower defense', '波次', '刷怪', '索敌', '防御塔', '守塔'] },
  { dir: 'genres/card-game', id: 'skill_gd_card_game', name: '卡牌玩法', category: '游戏',
    description: '卡牌即数据 + 单一效果解释器、牌堆分区、触发栈、洗牌种子、肉鸽卡牌。做卡牌对战、卡组构筑时使用。',
    triggers: ['卡牌', 'card game', '牌堆', '洗牌', '卡组', '抽卡', 'deckbuilder', '手牌'] },
  { dir: 'genres/visual-novel', id: 'skill_gd_visual_novel', name: '视觉小说', category: '游戏',
    description: '路线与结局、任意处存档、回看、已读跳过、打字机文本。做文字冒险、互动叙事、 AVG 界面时使用。',
    triggers: ['视觉小说', '文字冒险', 'AVG', '立绘', '回看', '结局分支', '打字机', 'ren\'py'] },
  { dir: 'genres/fps-shooter', id: 'skill_gd_fps_shooter', name: '射击玩法', category: '游戏',
    description: '射线 vs 子弹、击杀时间 TTK、伤害衰减、后坐力、ADS 灵敏度、命中补偿。做 FPS/TPS、枪械手感时使用。',
    triggers: ['射击', 'FPS', 'TPS', '枪', 'hitbox', '命中', '后坐力', 'TTK', '射线检测'] },
  { dir: 'genres/survival-crafting', id: 'skill_gd_survival_crafting', name: '生存与建造玩法', category: '游戏',
    description: '采集、配方与科技树、负重、腐坏、需求值、基地建造。做生存、种田、合成建造类玩法时使用。',
    triggers: ['生存', '建造', '合成', 'crafting', '科技树', '负重', '种田', '基地'] },

  // ── 玩法实现工程师 / three.js 与通用实现 ────────────────────────────
  { dir: 'web-engines/threejs-scene-setup', id: 'skill_gd_threejs_scene', name: 'three.js 场景与渲染循环', category: '游戏',
    description: 'three.js（r187）基础盘：import map、Scene/PerspectiveCamera/WebGLRenderer、setAnimationLoop + Timer、resize、OrbitControls、WebGPURenderer 取舍。画布黑屏、不动、模块解析报错时用。',
    fullRef: true,
    triggers: ['three.js', 'threejs', 'THREE', 'WebGL', '黑屏', '画布空白', '渲染循环', 'renderer', 'camera', 'WebGPU'] },
  { dir: 'web-engines/threejs-gltf-loading', id: 'skill_gd_threejs_gltf', name: 'glTF/GLB 模型加载', category: '游戏',
    description: 'GLTFLoader + DRACO / Meshopt / KTX2、AnimationMixer 交叉淡入、SkeletonUtils 克隆、进度与失败处理。要在 three.js 里放 3D 模型或动画时使用。',
    fullRef: true,
    triggers: ['glb', 'gltf', '模型加载', 'GLTFLoader', 'DRACO', 'KTX2', '3D 模型', '动画混合', 'AnimationMixer'] },
  { dir: 'web-engines/threejs-materials-lighting', id: 'skill_gd_threejs_material', name: 'three.js 材质与光照', category: '游戏',
    description: 'Standard/Physical/Basic 材质、光源与阴影、HDR 环境、色调映射。画面发灰、太暗、阴影难看、材质不对时使用。',
    fullRef: true,
    triggers: ['材质', '光照', '阴影', 'toneMapping', '环境光', 'PBR', '颜色发灰', 'sRGB', 'HDRI'] },
  { dir: 'web-engines/web-game-playtest', id: 'skill_gd_web_playtest', name: '网页游戏自动化试玩', category: '游戏',
    description: '用浏览器跑 HTML5 游戏的试玩脚本：起本地 runner、注入输入、抓帧与 console、判定可玩性与失败。做 game_project_playtest / 回归验证时使用。',
    fullRef: true,
    triggers: ['试玩', 'playtest', '自动化测试', '无头', '回归测试', '跑一下游戏', '浏览器测试', 'console 报错'] },
  { dir: 'disciplines/physics-tuning', id: 'skill_gd_physics', name: '物理调参', category: '游戏',
    description: '固定步长与插值、CCD 防穿透、阻尼、求解迭代、碰撞层矩阵。物体抖动、穿模、跳帧、高速子弹打不中时使用。',
    triggers: ['物理', '碰撞', '穿模', '抖动', 'fixed timestep', 'rigidbody', '射线检测', '碰撞层'] },
  { dir: 'disciplines/input-systems', id: 'skill_gd_input', name: '输入系统', category: '游戏',
    description: '命名动作、摇杆死区、按下缓冲、重映射与冲突检测。做键鼠/手柄/触屏输入、加设置里的改键页时使用。',
    fullRef: true,
    triggers: ['输入', '按键', '手柄', 'gamepad', '触控', '重映射', '改键', '死区', '输入缓冲'] },
  { dir: 'disciplines/performance-optimization', id: 'skill_gd_perf', name: '游戏性能优化', category: '游戏',
    description: '先测再改：CPU vs GPU 瓶颈判定，然后上最大的那刀（draw call、对象池、GC 尖峰、纹理预算）。掉帧、发热、加载慢、手机上卡时使用。',
    fullRef: true,
    triggers: ['性能', '掉帧', '卡顿', '优化', 'fps', 'draw call', '内存', '发热', 'GC', '加载慢'] },
  { dir: 'disciplines/camera-systems', id: 'skill_gd_camera', name: '摄像机系统', category: '游戏',
    description: '2D 跟随（死区、前瞻、边界）、第三人称环绕、第一人称视角、分屏。镜头飘、看不到角色、切场景镜头乱时使用。',
    triggers: ['摄像机', '镜头', 'camera', '跟随', '视口', '抖动', '分屏', '第三人称视角'] },
  { dir: 'disciplines/shader-programming', id: 'skill_gd_shader', name: '着色器效果', category: '游戏',
    description: 'GLSL（含 HLSL 对照）实现溶解、描边、菲涅尔边缘光、后处理等效果。要做特殊视觉效果、outline、溶解消失、屏幕效果时使用。',
    fullRef: true,
    triggers: ['着色器', 'shader', 'GLSL', '后处理', '描边', '溶解', '辉光', 'outline', '片元'] },
  { dir: 'disciplines/audio-design', id: 'skill_gd_audio', name: '音频设计与混音', category: '游戏',
    description: '总线结构、分贝音量条、响度、闪避、自适应音乐、音效变奏。加 BGM/音效、音量设置、音画不同步时使用。',
    fullRef: true,
    triggers: ['音效', 'BGM', '音乐', '音频', '音量', '混音', ' ducking', '音画同步', 'audio'] },

  // ── 美术与 UI ──────────────────────────────────────────────────────
  { dir: 'disciplines/create-game-assets', id: 'skill_gd_assets', name: '游戏美术资产流水线', category: '游戏',
    description: '美术方向 brief、素材清单（含来源/许可/审批）、成套生成、确定性归一化、假透明与图集 QA、Steam AI 披露。做/生成角色贴图图标素材、素材风格不统一时使用。',
    fullRef: true,
    triggers: ['素材', '美术', '贴图', '像素画', 'sprite', 'tileset', '图标', '风格统一', 'AI 生成图片', '透明背景', '许可'] },
  { dir: 'disciplines/game-visuals', id: 'skill_gd_visuals', name: '游戏视觉风格表达', category: '游戏',
    description: '把「想要的那种感觉」翻译成具体技术手段（色调、后处理、渲染风格），并给出验证方式。用户说画面不够好看/不够有风格时使用。',
    fullRef: true,
    triggers: ['画面风格', '视觉效果', '好看', '氛围', '色调', '渲染风格', 'cel shading', 'post process'] },
  { dir: 'disciplines/game-ui-ux', id: 'skill_gd_game_ui', name: '游戏 HUD 与菜单', category: '游戏',
    description: '锚点与容器、整体缩放策略、安全区、手柄焦点、事件驱动的 HUD、无障碍最小值。UI 在超宽屏/手机上错位、手柄选不中、血条每帧轮询时使用。',
    fullRef: true,
    triggers: ['HUD', '界面', '菜单', 'UI', '安全区', '适配', '血条', '手柄焦点', '分辨率'] },
  { dir: 'disciplines/game-feel', id: 'skill_gd_game_feel', name: '游戏手感与反馈', category: '游戏',
    description: 'Juice：创伤式屏幕震动、顿帧 hit-stop、缓动补间、挤压拉伸、击退。用户说「没打击感」「点了没反应」「不够带感」时使用。',
    fullRef: true,
    triggers: ['打击感', '手感', '反馈', '屏幕震动', '顿帧', 'hit stop', 'juice', '动效', '击退', '挤压拉伸'] },
];

// fullRef 决定哪些技能附带上游全文；下面在收集时填充。
CURATED.forEach((c) => { c.fullRef = !!c.fullRef; });

const toLF = (s) => s.split('\r\n').join('\n');

function readFrontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  return { raw: m ? m[0] : '', fields: m ? m[1] : '' };
}

function stripFrontmatter(md) {
  const { raw } = readFrontmatter(md);
  return raw ? md.slice(raw.length) : md;
}

/** 按二级标题切片；标题保留原文（英文，供模型对齐上游术语） */
function sections(md) {
  const out = [];
  let cur = { title: '', lines: [] };
  for (const line of md.split('\n')) {
    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) { out.push(cur); cur = { title: h2[1].trim(), lines: [line] }; continue; }
    cur.lines.push(line);
  }
  out.push(cur);
  return out;
}

/** 丢弃围栏代码块（正文只讲流程，代码留在全文参考里），并压掉多余空行 */
function dropFenced(lines) {
  const kept = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 去掉上游正文里指向 `references/*.md` 的链接：我们只按需附带 SKILL.md 全文，
 * 上游那些子参考文件（direction.md / raster-pipeline.md …）并不随包落盘。
 * 留着就是**死指针**——模型会去 file_read 一个不存在的文件，比没有更糟
 * （`apps/server/test/skill-body-budget.test.ts` 正是为此存在）。
 * 处理：`[说明](references/x.md)` → 只留「说明」；裸 `references/x.md` → 换成有依据的指代。
 */
function neutralizeRefLinks(text, fullRef) {
  return text
    .replace(/\[([^\]\n]*)\]\(\s*references\/[^)\s]+\s*\)/g, '$1')
    .replace(/references\/[\w./-]+\.md/g, fullRef ? '随本技能落盘的全文参考' : '上游原文（未随包）')
    .replace(/（上游原文（未随包））/g, '（上游原文）');
}

/** 从一级标题后的引言段 + 白名单小节里压出一份自洽的流程摘要；预算已扣除引擎收口句 */
function digest(md, { fullRef }) {
  const budget = BODY_BUDGET - ENGINE_FOOTER.length;
  const body = toLF(stripFrontmatter(md)).trim();
  const secs = sections(body);
  const head = secs[0] && secs[0].lines.length ? dropFenced(secs[0].lines.filter((l, i) => i > 0 || true).slice(0)) : '';
  const titleLine = (/^#\s+(.+)$/m.exec(body) || [, ''])[1].trim();

  // 小节优先级：先流程与判据，再坑；Patterns/References/Version notes 走全文，不进正文。
  const wanted = [
    /^when to use$/i, /^not this skill$/i,
    /^core workflow$/i, /^workflow$/i, /^start from their prompt$/i, /^read the (scene|project)/i,
    /^choose the production path$/i, /^choose the technique$/i, /^match the words to the effect$/i,
    /^verify$/i, /^quality gates$/i, /^finish with the checks$/i,
    /^gotchas$/i, /^deliver(able|ables?)?$/i, /^results?$/i,
  ];
  const picked = [];
  for (const re of wanted) {
    for (const s of secs) {
      if (!re.test(s.title)) continue;
      const text = neutralizeRefLinks(dropFenced(s.lines), fullRef);
      if (text) picked.push(text);
    }
  }
  const intro = neutralizeRefLinks(
    dropFenced(head.split('\n')).split('\n').filter((l) => l && !/^#\s/.test(l)).join('\n'),
    fullRef,
  );

  const parts = [];
  if (titleLine) parts.push(`# ${titleLine}`);
  if (intro) parts.push(intro);
  let used = parts.join('\n\n').length;
  // 被舍弃的尾部要说明去哪看：有全文参考就指向落盘文件（文件名与 filesJson 一致），
  // 没有全文参考就明说剩余是次要细节，绝不能把模型指向一个不存在的文件。
  const tail = fullRef ? '\n…（被省略的是次要细节，完整流程见随本技能落盘的全文参考，按需 file_read）' : '\n…（被省略的是次要细节，按上文执行即可）';
  for (const p of picked) {
    const cost = p.length + 2;
    if (used + cost > budget) {
      const room = budget - used - tail.length;
      if (room > 200) { parts.push(p.slice(0, room).replace(/\s+\S*$/, '') + tail); used = budget; }
      break;
    }
    parts.push(p);
    used += cost;
  }
  let core = parts.join('\n\n').trim();
  // 预算按累加估算，join/trim 会有 ±1 字漂移；这里只夹正文、保留末尾的引擎收口句。
  if (core.length > budget) core = core.slice(0, budget).replace(/\s+\S*$/, '') + '…';
  return core + ENGINE_FOOTER;
}

if (!fs.existsSync(SOURCE)) {
  console.error(`找不到上游技能源：${SOURCE}`);
  console.error('先浅克隆：git clone --depth 1 https://github.com/gamedev-skills/awesome-gamedev-agent-skills.git build/game-studio/gamedev-skills-source');
  process.exit(1);
}

const commitPath = path.join(SOURCE, '.git', 'HEAD');
let sourceCommit = 'unknown';
try {
  const gitDir = path.join(SOURCE, '.git');
  const headRef = fs.readFileSync(commitPath, 'utf8').trim();
  if (headRef.startsWith('ref:')) {
    sourceCommit = fs.readFileSync(path.join(gitDir, headRef.slice(4).trim()), 'utf8').trim();
  } else {
    sourceCommit = headRef;
  }
} catch { /* 离线副本没有 .git 时只记 unknown */ }

const seeds = [];
const skipped = [];
for (const c of CURATED) {
  const skillMdPath = path.join(SOURCE, 'skills', c.dir, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) { skipped.push(c.dir); continue; }
  const md = toLF(fs.readFileSync(skillMdPath, 'utf8'));
  const digestText = digest(md, { fullRef: c.fullRef });
  const files = [];
  if (c.fullRef) {
    files.push({ path: `references/${c.dir.split('/').pop()}.full.md`, content: stripFrontmatter(md).trim() + '\n' });
  }
  seeds.push({
    id: c.id,
    name: c.name,
    category: c.category,
    description: c.description,
    upstream: `skills/${c.dir}`,
    triggers: c.triggers,
    body: digestText,
    filesJson: files.length ? JSON.stringify(files) : undefined,
  });
}
if (skipped.length) {
  console.error('以下技能在上游源里不存在（上游可能改名/移除），已跳过：\n  ' + skipped.join('\n  '));
  process.exit(1);
}

const oversized = seeds.filter((s) => s.body.length > BODY_BUDGET);
if (oversized.length) {
  console.error('正文超出预算（截断会丢内容）：' + oversized.map((s) => `${s.id}=${s.body.length}`).join(', '));
  process.exit(1);
}
const tooShort = seeds.filter((s) => s.body.length < 300);
if (tooShort.length) {
  console.error('正文异常短，疑似抽取规则失配：' + tooShort.map((s) => s.id).join(', '));
  process.exit(1);
}

const header = [
  `// AUTO-GENERATED by scripts/sync-gamedev-skills-seed.cjs —— 不要手改。`,
  `// 真相源：build/game-studio/gamedev-skills-source@${sourceCommit}`,
  '//          （awesome-gamedev-agent-skills，Apache-2.0；详见 build/game-studio/NOTICE.md）',
  '// 改了精选集或上游版本后重跑：node scripts/sync-gamedev-skills-seed.cjs',
  '// 用途：db.ts 把这些条目并入 builtinSkillDefaults，游戏工作室内置智能体按角色挂 skill_ids。',
  '// 只移植引擎无关方法论 + Web(three.js) 技能；Godot/Unity/Unreal/Roblox 等原生引擎技能不移植。',
].join('\n');

const body = seeds.map((s) => JSON.stringify(s, null, 2)).join(',\n');

// 精简 catalog：给工程脚手架 design/skills.md 用（引擎无关，只列 name/触发词/何时用，不含正文）。
// 让游戏工作室六个岗位在工程里一眼看到「哪些 gamedev 方法论技能、什么时候会用到」。
const byCat = new Map();
for (const s of seeds) {
  const cat = s.category || '游戏';
  if (!byCat.has(cat)) byCat.set(cat, []);
  byCat.get(cat).push(s);
}
const catalogMd = [
  '# 融入的 gamedev 方法论技能（catalog）',
  '',
  '> 来源：awesome-gamedev-agent-skills（Apache-2.0，见 build/game-studio/NOTICE.md）。',
  '> 这些技能按角色挂在游戏工作室内置智能体上，命中触发词才注入正文；下面是全量索引，',
  '> 方便你在写代码前判断「这类问题该用哪条方法论」。Godot/Unity/Unreal/Roblox 原生引擎',
  '> 专项未移植——本工程是 Web 路线（HTML5 + three.js / Canvas 2D），只取其引擎无关原则。',
  '',
  ...[...byCat.entries()].map(([cat, list]) => [
    `## ${cat}（${list.length}）`,
    '',
    ...list.map((s) => {
      const when = (s.description || '').split(/[。；]/)[0].slice(0, 48);
      const trig = (s.triggers || []).slice(0, 5).join('、');
      return `- **${s.name}** ｜ ${when} ｜ 触发：${trig}`;
    }),
    '',
  ].join('\n')),
].join('\n');

const catalogLit = JSON.stringify(catalogMd);
const out = `${header}\nexport const GAMEDEV_SKILLS_SOURCE_COMMIT = ${JSON.stringify(sourceCommit)};\n\nexport const GAMEDEV_SKILLS_CATALOG_MD: string = ${catalogLit};\n\nexport interface GamedevSkillSeed {\n  id: string;\n  name: string;\n  category: string;\n  description: string;\n  upstream: string;\n  triggers: string[];\n  body: string;\n  filesJson?: string;\n}\n\nexport const GAMEDEV_SKILL_SEEDS: GamedevSkillSeed[] = [\n${body}\n];\n`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');

// 回读校验（与 sync-jianying-skill-seed.cjs 同款做法）：解析生成的字面量逐条比对，防止写盘/编码出问题。
const generated = fs.readFileSync(OUT, 'utf8');
const marker = 'export const GAMEDEV_SKILL_SEEDS: GamedevSkillSeed[] = ';
const start = generated.indexOf(marker);
if (start < 0) { console.error('生成文件缺少导出标记'); process.exit(1); }
const literal = generated.slice(start + marker.length).trim().replace(/;$/, '');
let parsed;
try { parsed = JSON.parse(literal); } catch (e) { console.error('回读解析失败：' + e.message); process.exit(1); }
if (JSON.stringify(parsed) !== JSON.stringify(seeds)) {
  console.error('回读校验失败：生成内容与源不一致');
  process.exit(1);
}

const totalBytes = Buffer.byteLength(out, 'utf8');
const refCount = seeds.filter((s) => s.filesJson).length;
console.log(`已生成 ${seeds.length} 个内置技能种子（含全文参考 ${refCount} 个）→ ${path.relative(ROOT, OUT)}`);
console.log(`体积 ${Math.round(totalBytes / 1024)} KB，正文长度 min/median/max = ${Math.min(...seeds.map((s) => s.body.length))}/${seeds.map((s) => s.body.length).sort((a, b) => a - b)[Math.floor(seeds.length / 2)]}/${Math.max(...seeds.map((s) => s.body.length))}`);
console.log(`源 commit ${sourceCommit.slice(0, 8)}`);

// ── 方案 A：引擎专项技能（godot/unity/unreal）单独生成一个文件，只给插件 scaffold 引 ──
// 关键取舍：**不进 builtinSkillDefaults、不挂任何 agent.skill_ids** → 绝不自动注入提示词，
// Web 工程零污染；只有当工程引擎匹配时，scaffold 才把对应技能的整篇 SKILL.md 落进工程目录，
// 供模型 game_project_read_file / file_read 按需取用。这就是「全部可用但按需、不误导」。
const OUT_ENGINE = path.join(ROOT, 'apps', 'server', 'src', 'skills', 'gamedev-engine-skills.generated.ts');
const ENGINE_GROUPS = { godot: 'godot', unity: 'unity', unreal: 'unreal' };
function parseFmFields(md) {
  const m = /^---\n([\s\S]*?)\n---/.exec(md);
  if (!m) return {};
  const out = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const key = kv[1]; let val = kv[2].trim();
    if (val === '>' || val === '|' || val === '' ) {
      // 折叠/字面块：收集后续缩进行
      const buf = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) { i++; buf.push(lines[i].trim()); }
      val = buf.join(' ');
    }
    out[key] = val.replace(/^["']|["']$/g, '');
  }
  return out;
}
const engineSkills = {};
for (const [engine, dir] of Object.entries(ENGINE_GROUPS)) {
  const base = path.join(SOURCE, 'skills', dir);
  if (!fs.existsSync(base)) { engineSkills[engine] = []; continue; }
  const arr = [];
  for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
    if (!sub.isDirectory()) continue;
    const skillMd = path.join(base, sub.name, 'SKILL.md');
    if (!fs.existsSync(skillMd)) continue;
    const raw = toLF(fs.readFileSync(skillMd, 'utf8'));
    const fm = parseFmFields(raw);
    const bodyMd = stripFrontmatter(raw).trim();
    arr.push({
      slug: sub.name,
      name: fm.name || sub.name,
      description: (fm.description || '').replace(/\s+/g, ' ').trim(),
      md: bodyMd,
    });
  }
  arr.sort((a, b) => a.slug.localeCompare(b.slug));
  engineSkills[engine] = arr;
}
const engineHeader = [
  '// AUTO-GENERATED by scripts/sync-gamedev-skills-seed.cjs —— 不要手改。',
  `// 真相源：build/game-studio/gamedev-skills-source@${sourceCommit}（awesome-gamedev-agent-skills，Apache-2.0，见 build/game-studio/NOTICE.md）`,
  '// 引擎专项技能（方案 A 按需参考）：只被 plugins/game-studio/scaffold.ts 引，按工程引擎下盘 SKILL.md。',
  '// ★ 故意不进 builtinSkillDefaults、不挂 agent.skill_ids —— 不自动注入，Web 工程零污染。',
].join('\n');
const engineOut = `${engineHeader}\nexport interface GamedevEngineSkill {\n  slug: string;\n  name: string;\n  description: string;\n  md: string;\n}\n\nexport const GAMEDEV_ENGINE_SKILLS: Record<string, GamedevEngineSkill[]> = ${JSON.stringify(engineSkills, null, 0)};\n`;
fs.writeFileSync(OUT_ENGINE, engineOut, 'utf8');
// 回读校验
const engGen = fs.readFileSync(OUT_ENGINE, 'utf8');
const engMarker = 'export const GAMEDEV_ENGINE_SKILLS: Record<string, GamedevEngineSkill[]> = ';
const engStart = engGen.indexOf(engMarker);
if (engStart < 0) { console.error('引擎技能生成文件缺导出标记'); process.exit(1); }
const engParsed = JSON.parse(engGen.slice(engStart + engMarker.length).trim().replace(/;$/, ''));
if (JSON.stringify(engParsed) !== JSON.stringify(engineSkills)) { console.error('引擎技能回读校验失败'); process.exit(1); }
const engCounts = Object.entries(engParsed).map(([k, v]) => `${k}=${v.length}`).join(' ');
console.log(`引擎专项（按需参考，不注入）→ ${path.relative(ROOT, OUT_ENGINE)}  ${engCounts}  体积 ${Math.round(Buffer.byteLength(engineOut, 'utf8') / 1024)} KB`);


