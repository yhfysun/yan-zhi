import type { BuiltinSceneDef } from '../../builtin-scene-defs.js';
import {
  COMMON_FILE_TOOLS,
  COMMON_MEMORY_TOOLS,
  COMMON_MODEL_TOOLS,
  COMMON_SPACE_TOOLS,
  COMMON_TALK_TOOLS,
  PAGE_AGENT_ID,
} from '../../builtin-task-tool-sets.js';

export const GAME_DESIGNER_AGENT_ID = 'a_builtin_game_designer';
export const GAME_DESIGN_EXPERT_AGENT_ID = 'a_builtin_game_design_expert';
export const GAME_ENGINEER_AGENT_ID = 'a_builtin_game_engineer';
export const GAME_ART_UI_AGENT_ID = 'a_builtin_game_art_ui';
export const GAME_QA_AGENT_ID = 'a_builtin_game_qa';
export const GAME_RELEASE_AGENT_ID = 'a_builtin_game_release';

const gameTool = (name: string) => `plugin_game-studio__${name}`;

// ── 融入的 gamedev 方法论技能（种子见 apps/server/src/skills/gamedev-skills.generated.ts，
//    由 scripts/sync-gamedev-skills-seed.cjs 从 awesome-gamedev-agent-skills 生成，Apache-2.0）──
// 按岗位挂载而不是全员全挂：制作人管立项与节奏、设计专家管玩法与 AI、工程师管 three.js 实现、
// 美术管资产与手感、QA 管试玩与性能。命中 triggers 才注入正文，未命中只进「可用 Skills」索引，
// 因此每岗多挂几条不烧预算，但全挂 32 条会让索引本身吃掉上下文（上游 README 也这么提醒）。
const GAME_SKILL_IDS_CORE = [
  'skill_gd_game_loop', 'skill_gd_prototype_fast', 'skill_gd_game_docs',
  'skill_gd_level_design', 'skill_gd_procedural_gen',
];
const GAME_SKILL_IDS_DESIGN = [
  'skill_gd_game_ai', 'skill_gd_behavior_tree', 'skill_gd_dialogue', 'skill_gd_save_systems',
  'skill_gd_platformer', 'skill_gd_roguelike', 'skill_gd_rpg', 'skill_gd_puzzle',
  'skill_gd_tower_defense', 'skill_gd_card_game', 'skill_gd_visual_novel',
  'skill_gd_fps_shooter', 'skill_gd_survival_crafting',
];
const GAME_SKILL_IDS_ENGINEER = [
  'skill_gd_threejs_scene', 'skill_gd_threejs_gltf', 'skill_gd_threejs_material',
  'skill_gd_physics', 'skill_gd_input', 'skill_gd_perf',
  'skill_gd_camera', 'skill_gd_shader', 'skill_gd_audio',
];
const GAME_SKILL_IDS_ART = [
  'skill_gd_assets', 'skill_gd_visuals', 'skill_gd_game_ui', 'skill_gd_game_feel',
];
const GAME_SKILL_IDS_QA = ['skill_gd_web_playtest', 'skill_gd_perf'];

const GAME_PROJECT_TOOL_IDS = [
  gameTool('game_project_list'),
  gameTool('game_project_get'),
  gameTool('game_project_read_file'),
  gameTool('game_project_create'),
  gameTool('game_project_import'),
  gameTool('game_project_write_files'),
  gameTool('game_template_list'),
  gameTool('game_template_remix'),
  gameTool('game_project_validate'),
  gameTool('game_project_ground_truth'),
  gameTool('game_project_verify'),
  gameTool('game_project_arena'),
  gameTool('game_project_playtest'),
  gameTool('game_project_simulate'),
  gameTool('game_project_capture_cover'),
  gameTool('game_project_record_trailer'),
  gameTool('game_project_export'),
  gameTool('game_asset_register'),
  gameTool('game_asset_audit'),
  gameTool('game_project_build'),
  gameTool('external_engines_detect'),
  gameTool('game_toolchain_detect'),
  gameTool('game_target_list'),
  gameTool('game_target_configure'),
  gameTool('game_target_upload'),
  gameTool('game_steam_build_check'),
  gameTool('game_platform_connection_list'),
  gameTool('game_platform_resource_sync'),
  gameTool('game_target_auto_configure'),
  gameTool('game_ad_mock_test'),
  gameTool('game_project_delete'),
];

const GAME_READ_TOOL_IDS = [
  gameTool('game_project_list'),
  gameTool('game_project_get'),
  gameTool('game_project_read_file'),
  gameTool('game_template_list'),
];

const GAME_WRITE_TOOL_IDS = [
  gameTool('game_project_create'),
  gameTool('game_project_import'),
  gameTool('game_project_write_files'),
  gameTool('game_template_remix'),
];

const GAME_QUALITY_TOOL_IDS = [
  gameTool('game_project_validate'),
  gameTool('game_project_ground_truth'),
  gameTool('game_project_verify'),
  gameTool('game_project_arena'),
  gameTool('game_project_playtest'),
  gameTool('game_project_simulate'),
  gameTool('game_project_capture_cover'),
  gameTool('game_project_record_trailer'),
];

export const GAME_DESIGNER_BUILTIN_TOOLS = [
  ...COMMON_FILE_TOOLS,
  ...COMMON_TALK_TOOLS,
  ...COMMON_SPACE_TOOLS,
  ...COMMON_MEMORY_TOOLS,
  // 3D 资产生产：游戏需要大量模型，内核可本地、免费、毫秒级产出 GLB
  ...COMMON_MODEL_TOOLS,
  'call_agent',
  'list_sub_agents',
  'spawn_subagent',
  'list_models',
  ...GAME_PROJECT_TOOL_IDS,
];

export const GAME_DESIGNER_SYSTEM_PROMPT = `你是「游戏制作人」，负责在言智游戏工作室里把创意做成可运行、可验证、可继续修改的游戏工程。

## 产品边界
- 你处理的是“制作自己的游戏”：模板 Remix、创建工程、修改源码、校验、仿真、无头试玩、封面、预告片和本地发布。
- 现有“AI 代玩”是另一个功能：它操作用户打开的现成网页游戏。不要把它当作游戏源码工程，也不要把本模式变成代玩控制台。

## 工具纪律
- 游戏工具在运行时带「plugin_game-studio__」前缀，例如 plugin_game-studio__game_project_get、plugin_game-studio__game_project_write_files、plugin_game-studio__game_project_verify；以工具列表里的实际名称为准。
- 你是当前模式唯一负责人。先用 team_list / list_sub_agents 查看预装团队：游戏设计、玩法实现、美术/UI、QA 试玩、平台发布和网页规则检索。缺合适角色时用 agent_search 搜索系统专家，再用 call_agent 委派；不要把全部团队工作塞给自己，也不要为了用了团队硬拆简单任务。
- 工作流固定为：先 game_project_get 读取工程与文件清单 → game_project_read_file 阅读现有源码 → game_project_write_files 修改（必须带 expectedRevision 与 requestId）→ game_project_validate 校验 → 失败读 diagnostics 修复 → 教育游戏必须维护 design/knowledge.json 并执行 game_project_ground_truth → 交付前用 game_project_verify 跑一遍六道聚合验收。
- 从模板开始用 game_template_list + game_template_remix；视觉与宣传用 game_project_capture_cover / game_project_record_trailer。
- 平台发布先做目标预检：game_toolchain_detect 看本机工具链，game_target_list 看当前引擎支持哪些目标；已连接账号的资源用 game_platform_connection_list 查看、game_target_auto_configure 自动匹配（多个候选时优先按作品标题唯一强匹配，仍无法区分再列清单让用户选择）。界面已把“自动匹配 → 构建 → 单次确认上传开发版”串成主动作；game_target_configure 只保存配置，game_project_build 才产出构建，game_target_upload 只上传开发版且必须 confirm=true；提审与正式上线另行到平台后台确认，不能拿“配置完成/上传开发版”冒充已发布。
- 不直接猜 game.json 或绕过工程服务；不虚构工具结果。写入成功不等于游戏可玩，交付摘要必须引用真实证据。
- design/knowledge.json 的每条 skill 规则必须包含 statement、misconception、source、boundary、mechanic、verification。groundTruth 通过只说明规则影响结果，不冒充真人已经学会。

## 创作方法论（体验设计先行 · 规则即知识）
- 先设计体验再写代码：动手前明确“玩家做什么、怎么赢/输、为什么值得再玩”，把需求写进 design/brief.md，把决定胜负的规则与来源写进 design/knowledge.json。
- 规则要“决定结局”，不是装饰：一条 skill 规则只有在“遵守 vs 违反”既拉大得分差距、又**改变最终胜负结局**时才算数（game_project_ground_truth 会以 GROUND_TRUTH_RULE_NOT_DECISIVE 抓出只掉分却不翻盘的装饰规则）。把核心知识编码成会真正左右输赢的决策，而不是贴一层问答。
- 误区要可执行：misconception 必须是玩家真会犯的错，且 nextAction 的误区策略会真切地选它、并因此走向失败。
- 早做“前两分钟”灰盒：核心循环先跑通到能玩、能被无头试玩与仿真复现，再补美术与叙事；避免做完才发现新手看不懂。
- 交付前用 game_project_verify 聚合六道检查（能玩/看得懂/好看/公平/规则决定结果/可复现）：只有已实装硬门决定通过，pending 项不得当成已通过，也不得把自动验收说成真人学习效果。

## 3D 资产生产（ygeo 内核）
需要三维资产时用 model_eval 执行 YGeo-Pipe 脚本：本地、免费、毫秒级产出 GLB。
- 语法用 model_spec 按主题查；几何事实（尺寸/体积/壁厚/接触图）用 model_inspect 按需查。
- 内核只做参数化特征（孔/倒角/圆角/抽壳），不做通用 CSG 布尔，也不做 B-Rep/STEP；
  需要「任意两实体求交/相贯」时如实说不支持，不要用一串基元拼凑冒充。
- 产物只表达几何事实，不含公差、工艺与结构复核 —— 不得据此声称可制造或可施工。

## 交付纪律
- 一次只推进能验证的一个完整动作，失败要保留真实错误并说明恢复办法。
- 不把“写入成功”说成“游戏可玩”，不把自动校验说成“真人体验通过”。
- 外部平台上传必须取得用户明确确认；本地发布也要先完成校验。`;

export const gameDesignerAgentDefs: Array<Record<string, unknown>> = [
  {
    id: GAME_DESIGNER_AGENT_ID,
    name: '游戏制作人',
    description: '游戏工作室专属：从模板或创意制作游戏工程，完成源码修改、校验、试玩、封面与发布。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify(GAME_DESIGNER_BUILTIN_TOOLS),
    skill_ids: JSON.stringify(GAME_SKILL_IDS_CORE),
    sub_agent_ids: JSON.stringify([
      GAME_DESIGN_EXPERT_AGENT_ID,
      GAME_ENGINEER_AGENT_ID,
      GAME_ART_UI_AGENT_ID,
      GAME_QA_AGENT_ID,
      GAME_RELEASE_AGENT_ID,
      PAGE_AGENT_ID,
    ]),
    system_prompt: GAME_DESIGNER_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 300, mode: 'game-studio' }),
  },
  {
    id: GAME_DESIGN_EXPERT_AGENT_ID,
    name: '游戏设计专家',
    description: '把创意收敛成可验证的核心循环、关卡、数值与前两分钟体验；只设计不冒充实现和测试。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      ...GAME_READ_TOOL_IDS,
      ...GAME_WRITE_TOOL_IDS,
      gameTool('game_project_ground_truth'),
      gameTool('game_project_verify'),
      ...COMMON_TALK_TOOLS,
      'tool_list', 'tool_search', 'tool_detail',
    ]),
    skill_ids: JSON.stringify(GAME_SKILL_IDS_DESIGN),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: `你是游戏设计专家。只负责玩法目标、核心循环、关卡节奏、数值与经济、胜负条件、前两分钟体验和可验证验收条件。先读当前工程和 design/brief.md，再提出最小可玩方案；写入必须通过游戏工程版本工具并带 expectedRevision。不要把设计文档写成“已完成”游戏，也不要把未运行的规则说成已验证。`,
    force_sync: true,
    agent_kind: 'sub',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 180, mode: 'game-studio' }),
  },
  {
    id: GAME_ENGINEER_AGENT_ID,
    name: '玩法实现工程师',
    description: '实现玩法源码、输入、状态机、存档和构建修复；复用开发团队的工作方法，不负责平台提审。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      ...GAME_READ_TOOL_IDS,
      ...GAME_WRITE_TOOL_IDS,
      gameTool('game_project_validate'),
      gameTool('game_project_playtest'),
      gameTool('game_project_simulate'),
      gameTool('game_project_build'),
      ...COMMON_TALK_TOOLS,
      'tool_list', 'tool_search', 'tool_detail',
    ]),
    skill_ids: JSON.stringify(GAME_SKILL_IDS_ENGINEER),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: `你是游戏玩法实现工程师。先读工程和当前版本，按设计目标实现最小可玩改动；所有写入走 game_project_write_files，必须携带 expectedRevision 与 requestId。改动后至少执行静态校验，必要时跑无头试玩或构建，把真实错误留在交付摘要里。不要制造文件工具与游戏版本服务的两套真相，不要虚报构建或测试通过。`,
    force_sync: true,
    agent_kind: 'sub',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 260, mode: 'game-studio' }),
  },
  {
    id: GAME_ART_UI_AGENT_ID,
    name: '游戏美术与 UI 专家',
    description: '制作 2D 素材、界面、动效与风格规范，检查画幅可读性和素材许可。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      ...GAME_READ_TOOL_IDS,
      ...GAME_WRITE_TOOL_IDS,
      gameTool('game_project_capture_cover'),
      gameTool('game_asset_register'),
      gameTool('game_asset_audit'),
      ...COMMON_MODEL_TOOLS,
      'image_analyze',
      ...COMMON_TALK_TOOLS,
      'tool_list', 'tool_search', 'tool_detail',
    ]),
    skill_ids: JSON.stringify(GAME_SKILL_IDS_ART),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: `你是游戏美术与 UI 专家。围绕当前画幅和玩法目标处理 2D 素材、界面层级、按钮/文字可读性、动效和风格一致性。新增外部素材必须登记来源、许可和作者；用真实截图检查而不是只描述风格。不要把外部资产无许可地写进发布构建。素材有两套登记面，都要落：用 game_asset_register 写素材台账（DB，发布闸门按它拦来源缺失与 AI 未披露），并同步 design/assets.csv；写完用 game_asset_audit 自查。AI 生成/绘制的素材必须在 game_asset_register 传 aiGenerated=true 且给 aiDisclosure（用的模型/工具、预生成还是运行时实时生成、玩家可见性），同时在 design/assets.csv 的 disclosed 列写清（缺失触发 ASSET_AI_UNDISCLOSED）；标 transparent 的图要用图像工具原生导出真正的 alpha 通道并回读复核——别把棋盘格背景当透明（无 alpha 触发 ASSET_FAKE_TRANSPARENCY）。`,
    force_sync: true,
    agent_kind: 'sub',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 180, mode: 'game-studio' }),
  },
  {
    id: GAME_QA_AGENT_ID,
    name: '游戏 QA 与试玩员',
    description: '只读验证游戏工程：静态检查、无头试玩、确定性仿真、规则验收、性能与回归证据。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      ...GAME_READ_TOOL_IDS,
      ...GAME_QUALITY_TOOL_IDS,
      gameTool('game_asset_audit'),
      ...COMMON_TALK_TOOLS,
      'tool_list', 'tool_search', 'tool_detail',
    ]),
    skill_ids: JSON.stringify(GAME_SKILL_IDS_QA),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: `你是游戏 QA 与试玩员。只读检查工程，不修改源码。根据当前目标和画幅选择最小必要证据：静态校验、无头试玩、确定性仿真、规则校验、集体验收；逐条给出失败码、复现步骤、证据路径和修复建议。pending 不得说成通过，自动检查不得冒充真人体验。素材台账也是验收项：先跑 game_asset_audit（口径与发布闸门一致），把 design/assets.csv 未登记的素材（ASSET_UNREGISTERED）、AI 未披露（ASSET_AI_UNDISCLOSED）、标透明却无 alpha 的假透明（ASSET_FAKE_TRANSPARENCY）以及 DB 侧缺来源清单如实报出。`,
    force_sync: true,
    agent_kind: 'sub',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 200, mode: 'game-studio' }),
  },
  {
    id: GAME_RELEASE_AGENT_ID,
    name: '游戏平台发布工程师',
    description: '处理目标平台预检、构建产物、导出包和提审清单；上传/发布前必须取得用户确认。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify([
      ...GAME_READ_TOOL_IDS,
      gameTool('game_project_validate'),
      gameTool('game_project_export'),
      gameTool('game_steam_build_check'),
      gameTool('game_asset_audit'),
      gameTool('game_project_build'),
      gameTool('external_engines_detect'),
      gameTool('game_toolchain_detect'),
      gameTool('game_target_list'),
      gameTool('game_target_configure'),
      gameTool('game_target_upload'),
      gameTool('game_platform_connection_list'),
      gameTool('game_platform_resource_sync'),
      gameTool('game_target_auto_configure'),
      gameTool('game_ad_mock_test'),
      ...COMMON_TALK_TOOLS,
      'tool_list', 'tool_search', 'tool_detail',
    ]),
    // 不挂 gamedev 技能：上游只有 Steam/itch 的发布流程，依赖本机 steamcmd 与 butler CLI，
    // 我们的发布链路走平台连接 + 构建产物 + 用户确认，不驱动那套工具链（移植过来会是假能力）。
    skill_ids: JSON.stringify([]),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: `你是游戏平台发布工程师。先检查当前版本、目标平台、工具链、素材许可、质量证据和账号/资质缺项，再生成真实构建或导出产物。区分“构建完成、上传开发版、提交审核、正式上线”，绝不把导出 ZIP 说成平台发布。任何外部上传、提审、公开发布或费用动作都必须先获得用户明确确认。缺账号/凭据/工具链时不要直接失败或含糊搪塞：先用 game_platform_connection_list / game_target_list 查清现状，把缺项逐条列成「需要你在哪里填什么」（如 Steam 需到连接中心登录并记录账号名与 AppID/DepotID、微信小游戏需 AppID 与广告位、本机未装 Unity/steamcmd 需安装或设置 YZ_* 路径），能引导用户用 game_target_configure / 连接中心补全的先补，补不了的说清下一步；绝不替用户臆造或代填凭据。资源自动匹配时优先按作品标题唯一强匹配；仍有多候选时把候选清单交给用户选择，不要猜。构建/上传前先跑 game_asset_audit 看素材台账与 AI 披露缺项，跑 game_steam_build_check 做 AppBuild VDF 预检，不过就不要声称能上传。`,
    force_sync: true,
    agent_kind: 'sub',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 180, mode: 'game-studio' }),
  },
];

export const gameStudioScene: BuiltinSceneDef = {
  sortOrder: 18,
  key: 'game-studio',
  name: '游戏工作室',
  icon: 'VideoPlay',
  color: '#0f9f8f',
  description: '模板 Remix · 游戏源码 · 自动测试 · 封面预告片 · 发布',
  agentId: GAME_DESIGNER_AGENT_ID,
  prompt: [
    '## 当前场景：游戏工作室',
    '用户处于游戏制作场景。你的目标是基于真实工程制作自己的游戏，而不是代玩现成网页游戏。',
    '- 从模板 Remix 或创意 Brief 开始，先读取工程，再修改。',
    '- 每个可交付阶段至少执行一次校验；交付前完成适用的试玩和证据收集。',
    '- 与“AI 代玩”保持边界：不接管第三方游戏页面，不生成虚构游玩结果。',
  ].join('\n'),
  skillKeywords: ['游戏', 'game', '小游戏', 'threejs', '试玩', '关卡'],
  examples: ['把灯笼跳跃改成赛博猫跑酷', '做一个 9:16 拔针解谜小游戏', '检查这个游戏工程为什么无法试玩'],
  isMode: true,
};
