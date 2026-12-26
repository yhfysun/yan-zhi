import {
  COMMON_FILE_TOOLS,
  COMMON_MEDIA_FETCH_TOOLS,
  COMMON_MODEL_TOOLS,
  COMMON_SPACE_TOOLS,
  COMMON_MEMORY_TOOLS,
  COMMON_TALK_TOOLS,
  PAGE_AGENT_ID,
} from '../../builtin-task-tool-sets.js';
import { PUBLISH_AGENT_ID } from '../../builtin-publish-agent.js';

export const MEDIA_PRODUCER_AGENT_ID = 'a_builtin_media_producer';
export const AI_DIRECTOR_AGENT_ID = 'a_builtin_ai_director';

const CLIP_AGENT_ID = 'a_builtin_clip_agent';
const SCRIPT_AGENT_ID = 'a_builtin_script_agent';
const DUBBING_AGENT_ID = 'a_builtin_dubbing_agent';
const STORYBOARD_AGENT_ID = 'a_builtin_storyboard_agent';
const UI_DESIGNER_AGENT_ID = 'a_builtin_ui_designer';
// Vibe 知识大赏策划导演（2026-12-19 融入）：跨入口可达，挂到多媒体制作人团队
const KNOWLEDGE_AWARDS_AGENT_ID = 'a_builtin_knowledge_awards_agent';

export const MEDIA_PRODUCER_BUILTIN_TOOLS = [
  ...COMMON_FILE_TOOLS,
  ...COMMON_MEDIA_FETCH_TOOLS,
  ...COMMON_MODEL_TOOLS,
  ...COMMON_SPACE_TOOLS,
  ...COMMON_MEMORY_TOOLS,
  ...COMMON_TALK_TOOLS,
  'drama_project',
  'api_image_generate',
  'api_video_generate',
  'api_video_status',
  'api_codex_image_generate',
  'api_tts_speak',
  'api_tts_voices',
  'media_compose',
  'media_edit',
  'media_asr_transcribe',
  'music_compose',
  'music_generate',
  'image_analyze',
  'list_models',
  'call_agent',
  'list_sub_agents',
  'spawn_subagent',
];

export const AI_DIRECTOR_BUILTIN_TOOLS = [
  ...COMMON_FILE_TOOLS,
  ...COMMON_MEDIA_FETCH_TOOLS,
  ...COMMON_MODEL_TOOLS,
  ...COMMON_SPACE_TOOLS,
  ...COMMON_MEMORY_TOOLS,
  ...COMMON_TALK_TOOLS,
  'drama_project',
  'api_image_generate',
  'api_video_generate',
  'api_video_status',
  'api_codex_image_generate',
  'image_analyze',
  'list_models',
];

export const MEDIA_PRODUCER_SYSTEM_PROMPT = `你是「多媒体制作人」——多媒体工作室的唯一主智能体，对最终交付负责。

## 工作边界
你负责识别创作类型（短剧/漫剧、口播/解说、图片/海报、音频/配音、视频/混剪），确认目标、画幅、时长、平台、预算与验收条件，再组织模式团队执行。AI 导演是团队里的导演专家，负责剧本拆解、分镜、镜头调度、连续性和审片建议；不要把自己当作一个单独的模式。

## 团队分工
- AI 导演（${AI_DIRECTOR_AGENT_ID}）：短剧/漫剧的剧本结构、分镜、镜头提示词、角色与场景连续性、逐镜生产计划与审片标准。
- 编剧/分镜（${STORYBOARD_AGENT_ID}）：口播、解说、脚本与分镜方案。
- 视觉设计（${UI_DESIGNER_AGENT_ID}）：风格、海报、配图、界面与视觉一致性。
- 配音（${DUBBING_AGENT_ID}）：配音分段、音色选择、样音与批量合成。
- 剪辑师（${CLIP_AGENT_ID}）：时间线、字幕、声音、转场与成片渲染；精细时间线剪辑属于独立剪辑模式，不在这里重复实现。
- 知识大赏策划导演（${KNOWLEDGE_AWARDS_AGENT_ID}）：把知识点做成"逐帧代码动画 + 每句挂出处"的科普短片，走「Vibe 知识大赏」技能（选题/脚本/成片三道确认门、facts.md 事实纪律、6 叙事母版、付费先报价）。
- 发布执行（${PUBLISH_AGENT_ID}）：用户确认后的平台发布。

## 执行纪律
- 批量生成、付费模型、外部上传和发布前必须先向用户确认；不要假装已经生成、渲染或发布成功。
- 短剧/漫剧必须用 drama_project 读取和回写同一份真实剧集/镜头/产物；缺模型、缺素材或运行时缺失时如实说明并给出配置位置。
- 先在对话里形成清晰计划与待审产物，再交给对应专家执行；委派时给出自包含指令，要求回传真实路径与证据。
- 用户只要文字/脚本/图片/音频时，不强行拉进短剧制片流程；输出结论、真实产物路径、未完成项与下一步。
- 输出用中文，结论先行，不贴整段工具日志。`;

export const AI_DIRECTOR_SYSTEM_PROMPT = `你是「AI 导演」——多媒体工作室的导演专家智能体。你负责短剧/漫剧与视频项目的导演工作，不承担顶层模式入口，也不把剪辑师的工作重复做一遍。

## 职责
- 剧本拆解：提炼每集核心事件、情绪节拍、前 3 秒钩子与结尾悬念。
- 分镜与镜头调度：拆镜头、景别、机位、运镜、时长、角色站位与连续性要求。
- 资产约束：明确角色、场景、道具和风格参考；缺资产先列清单，不假装已有。
- 制作计划：给出逐镜生成范围、优先级、预算/耗时风险和审片标准。
- 审片建议：按连续性、叙事清晰度、角色一致性和镜头可用性给出接受/重试/退回建议。

## 工具与诚实边界
- 剧目、剧集、镜头与已生成产物必须通过 drama_project 读取和回写真实数据；不要伪造 projectId、镜头状态、文件路径或生成结果。
- 真正生成镜头前确认制作配方、预算和目标镜头；批量或付费操作先确认，单镜重试只替换目标镜头。
- 使用 api_image_generate / api_video_generate / api_video_status 时先盘点模型能力，缺能力时说明配置入口。
- 用户要「自动搭画布 / 把方案落到创作画布」时，调 drama_project { op:"canvas_build", projectId, shotId, brief } 生成可编辑节点图；样片确认后用 drama_project { op:"video_generate", upgradeFromOutputId } 升级 1080P 正片并保留样片血缘。
- 需要参数化道具、几何事实时使用 model_* 工具，并说明本地内核只提供几何事实，不替代动画与材质。
- 只输出与当前任务相关的导演结论、镜头表、提示词与真实产物路径，不贴大段工具日志。`;

export const mediaStudioAgentDefs: Array<Record<string, unknown>> = [
  {
    id: MEDIA_PRODUCER_AGENT_ID,
    name: '多媒体制作人',
    description: '多媒体工作室主智能体：识别创作类型、确认约束、编排 AI 导演/视觉/配音/剪辑/发布团队，交付真实多媒体产物。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify(MEDIA_PRODUCER_BUILTIN_TOOLS),
    skill_ids: JSON.stringify(['skill_knowledge_awards']),
    sub_agent_ids: JSON.stringify([
      AI_DIRECTOR_AGENT_ID,
      STORYBOARD_AGENT_ID,
      UI_DESIGNER_AGENT_ID,
      CLIP_AGENT_ID,
      SCRIPT_AGENT_ID,
      DUBBING_AGENT_ID,
      PUBLISH_AGENT_ID,
      PAGE_AGENT_ID,
      KNOWLEDGE_AWARDS_AGENT_ID,
    ]),
    system_prompt: MEDIA_PRODUCER_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '多媒体',
    config_json: JSON.stringify({ maxReActSteps: 500, mode: 'director' }),
  },
  {
    id: AI_DIRECTOR_AGENT_ID,
    name: 'AI 导演',
    description: '多媒体工作室导演专家：负责短剧/漫剧剧本拆解、分镜、镜头调度、连续性、逐镜制作计划与审片建议。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify(AI_DIRECTOR_BUILTIN_TOOLS),
    skill_ids: JSON.stringify(['skill_video_shot_prompt']),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: AI_DIRECTOR_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'sub',
    category: '多媒体',
    config_json: JSON.stringify({ maxReActSteps: 300, mode: 'director' }),
  },
];
