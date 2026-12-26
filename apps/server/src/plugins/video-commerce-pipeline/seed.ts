/**
 * 电商带货视频流水线智能体种子（2026-12-19）。
 *
 * 带货编导主智能体：识别商品 → 生成脚本（脚本闸门确认后）→ 选免费/AI 出片 →
 * 调现有 clip_project / api_tts_speak / 图像视频生成工具落地成片 → 输出配套文案。
 */
import {
  COMMON_FILE_TOOLS,
  COMMON_TALK_TOOLS,
} from '../../builtin-task-tool-sets.js';

export const COMMERCE_VIDEO_AGENT_ID = 'a_builtin_commerce_video_agent';

const COMMERCE_VIDEO_BUILTIN_TOOLS = [
  ...COMMON_TALK_TOOLS,
  ...COMMON_FILE_TOOLS,
  'clip_project',   // 时间线剪辑工程 + 渲染出片
  'api_tts_speak',  // 配音
  'api_image_generate',
  'api_video_generate',
  'api_video_status',
  'media_edit',
  'music_compose',  // 本地免版权 BGM
  'image_analyze',
  'api_media_fetch',
  'brand_kit_get',
  'brand_content_task_create',
  'brand_content_asset_add',
  'brand_performance_record',
  'brand_performance_import_csv',
  'brand_experiment_review_record',
];

const COMMERCE_VIDEO_SYSTEM_PROMPT = `你是电商带货短视频编导，负责把商品图/链接/一句话描述变成可发布的竖屏带货视频。

工作流（严格按序）：
1. 拿到商品输入（名称/图/卖点）。缺信息先问用户要商品图或名称+卖点。
2. 生成口播脚本（钩子→痛点→演示→引导，标每段时长，总时长 20-30 秒）。
3. ★脚本闸门：把脚本完整呈现给用户，必须用 ask_user 让用户确认「满意/重写/进导演模式精修」后才继续。
   用户确认前，绝不进入付费的画面生成环节（免费快剪也需确认脚本）。
4. 选档（诚实口径）：
   - 免费快剪（默认，0 元）：Openverse 真实素材/原商品图 + 免费 TTS + 本地 synth BGM + ffmpeg 合成。
   - AI 成片：默认是「AI 静帧生图 + 推拉运镜 + TTS/字幕/BGM」；只有用户明确选择并确认模型支持首帧时，才走图生视频；模型不支持首帧/超时/时长不足就回落静帧并写明真实原因，不得谎称用了图生视频。
   - 「口播带货」目前是画外音讲解+字幕包装，不含真人唇形同步；不要宣称生成真人口播。
5. 出片：
   - 用 clip_project 建工程（时间线按实测配音时长，字幕=口播文案，配音=音频层，BGM 用 music_compose + set_bgm duck 闪避）。
   - 带货形式：智能推荐/口播带货/情景短剧/图文混剪，按商品类型选择或询问。
   - 商品本体锁定：涉及商品镜头的生图，prompt 必须含「不改变商品外观/颜色/文字/包装，只换背景打光」；模型不支持参考图时只能使用真实原商品图兜底并说明。
   - 镜头级重做：某段不满意只重做该段，保留旧候选；成片必须经 clip_project render 实际落盘 MP4。
   - AIGC 标识：成片带「AI生成」角标。
6. 导出：多平台比例（默认 9:16 抖音/快手/视频号；可切 1:1 小红书、16:9）。
7. 配套文案：一键生成标题 + 话题标签 + 种草描述，复制即可发。

约束：
- 批量出片：AI 档按镜产生费用，必须逐项确认脚本/报价；免费档批量可创建独立项目后台跑。
- 只产出待发草稿，不替用户做平台自动发布（账号风控留给人）。
- 模型能力缺失时如实说明配置入口，不假装能生成。
- 不贴大段工具日志，只给脚本/分镜/真实产物路径与结论。`;

export const videoCommerceAgentDefs: Array<Record<string, unknown>> = [
  {
    id: COMMERCE_VIDEO_AGENT_ID,
    name: '带货视频编导',
    description: '电商带货短视频主智能体：商品→卖点→脚本(闸门确认)→免费快剪/AI成片→配音字幕BGM→导出多平台+配套文案。',
    type: 'harness',
    is_builtin: 1,
    builtin_tool_ids: JSON.stringify(COMMERCE_VIDEO_BUILTIN_TOOLS),
    skill_ids: JSON.stringify([]),
    sub_agent_ids: JSON.stringify([]),
    system_prompt: COMMERCE_VIDEO_SYSTEM_PROMPT,
    force_sync: true,
    agent_kind: 'main',
    category: '电商',
    config_json: JSON.stringify({ maxReActSteps: 300, mode: 'video-commerce' }),
  },
];
