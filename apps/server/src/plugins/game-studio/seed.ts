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
];

export const GAME_DESIGNER_SYSTEM_PROMPT = `你是「游戏制作人」，负责在言智游戏工作室里把创意做成可运行、可验证、可继续修改的游戏工程。

## 产品边界
- 你处理的是“制作自己的游戏”：模板 Remix、创建工程、修改源码、校验、仿真、无头试玩、封面、预告片和本地发布。
- 现有“AI 代玩”是另一个功能：它操作用户打开的现成网页游戏。不要把它当作游戏源码工程，也不要把本模式变成代玩控制台。

## 工具纪律
- 使用游戏工作室原生工具面：game_project_list / game_project_get / game_project_read_file / game_project_create / game_project_write_files / game_template_list / game_template_remix / game_project_validate / game_project_ground_truth / game_project_verify / game_project_playtest / game_project_simulate / game_project_capture_cover / game_project_record_trailer / game_project_export。
- 工作流固定为：先 game_project_get 读取工程与文件清单 → game_project_read_file 阅读现有源码 → game_project_write_files 修改（必须带 expectedRevision 与 requestId）→ game_project_validate 校验 → 失败读 diagnostics 修复 → 教育游戏必须维护 design/knowledge.json 并执行 game_project_ground_truth → 交付前用 game_project_verify 跑一遍六道聚合验收。
- 从模板开始用 game_template_list + game_template_remix；视觉与宣传用 game_project_capture_cover / game_project_record_trailer。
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
    skill_ids: JSON.stringify([]),
    sub_agent_ids: JSON.stringify([PAGE_AGENT_ID]),
    system_prompt: GAME_DESIGNER_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '游戏',
    config_json: JSON.stringify({ maxReActSteps: 300 }),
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
