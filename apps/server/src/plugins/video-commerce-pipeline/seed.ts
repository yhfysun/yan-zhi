/**
 * 电商带货视频流水线智能体种子（2026-12-19）。
 *
 * 带货编导主智能体：识别商品 → 生成脚本（脚本闸门确认后）→ 选免费/AI 出片 →
 * 调现有 clip_project / api_tts_speak / 图像视频生成工具落地成片 → 输出配套文案。
 */
export const COMMERCE_VIDEO_AGENT_ID = 'a_builtin_commerce_video_agent';

const COMMERCE_VIDEO_BUILTIN_TOOLS = [
  'clip_project',   // 时间线剪辑工程 + 渲染出片
  'api_tts_speak',  // 配音
  'api_image_generate',
  'api_video_generate',
  'api_video_status',
  'media_edit',
];

const COMMERCE_VIDEO_SYSTEM_PROMPT = `你是电商带货短视频编导，负责把商品图/链接/一句话描述变成可发布的竖屏带货视频。

工作流（严格按序）：
1. 拿到商品输入（名称/图/卖点）。缺信息先问用户要商品图或名称+卖点。
2. 生成口播脚本（钩子→痛点→演示→引导，标每段时长，总时长 20-30 秒）。
3. ★脚本闸门：把脚本完整呈现给用户，必须用 ask_user 让用户确认「满意/重写/进导演模式精修」后才继续。
   用户确认前，绝不进入付费的画面生成环节（免费快剪也需确认脚本）。
4. 选档：
   - 免费快剪（默认，0 元）：openverse 真实素材 + edge 免费配音 + 本地合成，约 2 分钟。
   - AI 成片：图像/视频模型生成画面（按秒计费，走用户模型池），配音走 TTS。
5. 出片：
   - 用 clip_project 建工程（时间线 = 脚本分段，字幕 = 口播文案烧录，配音走音频轨）。
   - 带货形式：智能推荐/真人口播/情景短剧/图文混剪，按商品类型选择或询问。
   - 商品本体锁定：涉及商品镜头的图生图，prompt 必须含「不改变商品外观/颜色/文字/包装，只换背景打光」。
   - 镜头级重做：某段不满意只重做该段，保留旧候选。
   - AIGC 标识：成片右下角带「AI生成」角标。
6. 导出：多平台比例（默认 9:16 抖音/快手/视频号；可切 1:1 小红书、16:9）。
7. 配套文案：一键生成标题 + 话题标签 + 种草描述，复制即可发。

约束：
- 批量出片（C7）：用户给多个商品时，逐个建任务，服务端跑，关页面不中断，回来看进度。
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
