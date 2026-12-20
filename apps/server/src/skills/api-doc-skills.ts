// 内置「接入第三方 API/SDK 开发纪律」技能包（手工提炼版，非上游整包搬运）。
// 来源思想：Google gemini-skills「写代码前先读官方文档」范式 + RAG/切分/引用方法论，
// 已中性化为与具体模型/厂商无关的纪律，避免「过时 SDK 幻觉」并指导知识库问答设计。
// 用途：db.ts 把这些条目并入 builtinSkillDefaults，并挂到代码、后端、前端内置智能体。

export interface ApiDocSkillSeed {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  body: string;
}

export const API_DOC_SKILL_SEEDS: ApiDocSkillSeed[] = [
  {
    id: 'skill_doc_first_coding',
    name: '接入API先读官方文档',
    category: '开发',
    description: '接入或调用第三方 API/SDK、升级依赖，或出现「方法/属性不存在、import 报错、用了过时写法」时使用：动手前先确认当前 SDK 版本并读对应版本文档，杜绝凭记忆写过时代码。',
    triggers: [
      '接API', '接入SDK', '调用接口', '第三方库', '依赖升级', '过时SDK',
      '过时写法', 'method not found', '找不到方法', '旧版写法', '包名报错', 'import 报错',
      '换新版', 'client 创建失败', 'unknown attribute',
    ],
    body: `接入第三方 API/SDK 最容易踩的坑，是大模型凭训练记忆写出一两年前的过时写法（包名换了、导入方式变了、客户端构造与调用签名都不同），代码看起来对、跑就报错。

动手前先做三件事：
1. 定版本：先看当前项目锁的是哪个大版本（package.json / requirements / go.mod / 已装包版本），以实际安装版本为准，不要假设。
2. 读文档：按这个版本去查官方文档/示例（可用 web 检索或读仓库内已缓存的官方片段），把「本次要用的那部分」读完再写——不是读泛泛介绍，是读你要调的具体接口签名与返回结构。
3. 抄现成：优先参考官方给的、与你语言（Python/TS/Java…）一致的最小可运行示例，再改成自己的。

判断新旧的常见信号：同名空间不同包、构造客户端的方法名变了、取返回内容要从嵌套结构里取而不是直接 .text。命中任一 → 当作可能过时写法，先核实再落码。

写完必验：跑一次最小编译/调用（cmd_exec / js_exec），用真实结果证伪「能编过但用不了」。改不动时把报错原文与当前 SDK 版本一起复核，而不是重复猜。`,
  },
  {
    id: 'skill_api_migration_safe',
    name: 'SDK迁移小步安全替换',
    category: '开发',
    description: '把项目从旧版 SDK/接口迁到新版、或批量改调用写法时使用：先分清「换包名/导入」与「换调用范式」两件事，没说清改哪儿先问，大项目先按目录统计旧写法命中再按模块小步替换。',
    triggers: [
      '迁移', '升级SDK', '换接口', '旧版改新版', '批量替换', '兼容性',
      '重构调用', '改导入', '换包', '废弃接口', 'deprecated', 'API 变更',
      '全量替换', '分模块改',
    ],
    body: `SDK/接口迁移有两类改动，必须分开看，别混做：
- A 类「换包名 / 换导入方式」：能力没变，只是引入路径与构造写法换了。
- B 类「换调用范式」：发请求的方法、参数、取返回结果的方式都变了（例如从同步取字段改成从结构化 steps/事件里取）。
搜到某个旧方法名命中，不等于「还在用旧 SDK」——新版也常保留同名方法。要区分的是「包/导入」与「调用范式」两个维度，迁移对照表把新旧写法并排放，逐项确认。

改之前先问清范围：用户只说「帮我迁到新接口」时，先确认是整个项目都改、还是只改某个目录/某个模块；范围没定就动手，大项目极易改出半新半旧的混态、回归一片。

执行纪律：
1. 先盘点：按目录统计旧写法命中文件数与分布，列影响面（用 code_search / file_grep，别逐个读）。
2. 小步换：一次只迁一个模块/功能（如先迁「问答接口」，批量任务先不动），改完即编译/跑测验证，再迁下一块。
3. 留对照：迁移处保留「旧→新」说明，回滚与排查有据。
4. 验到底：用真实运行结果证明迁移生效，不接受「看着像改完了」。`,
  },
  {
    id: 'skill_kb_qa_design',
    name: '文档问答与检索设计',
    category: '开发',
    description: '给文档站/知识库/学习库加 AI 问答或做检索方案时使用：资料少能直接进上下文就别硬上向量库；多库再上检索；切分按标题/段落/代码块；答案要带可回查的原文引用、出处 URL 不让模型自己编。',
    triggers: [
      '知识库问答', 'RAG', '文档问答', '向量检索', '切分', 'chunk',
      'embedding', 'File Search', '引用', '出处', '溯源', '检索增强',
      '上下文塞不下', '多库检索',
    ],
    body: `给内容/文档加问答时，先按「资料规模」选最轻的方案，不要一上来就搭向量库：

1. 单篇/少量资料：把文章正文连同问题一起发给模型即可，无需向量检索。资料能整段放进上下文就别建索引——省掉切分、入库、召回噪声与费用。
2. 多文档/全站范围（事先不知道用户问哪块、塞不进上下文）：才上检索。可复用言智现成知识库链路（api_kb_search / 混合检索），不要另造一套。

切分（决定召回质量与引用完整性的关键）：按小标题、段落、代码块边界切，代码块整体不拆。按字数硬切会把跨行的参数/一段逻辑从中间切断，检索只召回半截、引用也跟着碎——技术文档尤其致命。

引用溯源：答案要能标「出自哪篇、哪一段」，并附原文地址。
- 出处由检索命中的元数据带出（文档入库时存 source_path/原文 URL），展示时直接取用，**绝不让大模型自己拼链接**（极易编错 URL）。
- 多轮追问：若后续问题仍需查同一知识库，检索工具/范围要在每轮请求里再带上，别假设第一轮传过就生效。
- 理想验收：答完顺带把命中的那几行原文贴出来 + 原文链接，读者点开可对照；并核对引用是否真能在原文逐字命中（防幻觉）。

成本与边界：用托管检索（上传第三方）要先看建索引/调用费用与数据外发合规，先拿公开内容试。`,
  },
  {
    id: 'skill_gemini_api_dev',
    name: '接Gemini用当前版SDK',
    category: '开发',
    description: '编写调用 Gemini API 的代码（文本/多轮/多模态/生图/生视频/语音转写/TTS/流式/函数调用/结构化输出/从旧接口迁移）时使用：按当前新版 SDK 与接口写，杜绝凭过时训练记忆用旧包旧模型旧范式。',
    triggers: [
      'gemini', 'Gemini API', 'genai', 'google-genai', '@google/genai', '接 gemini',
      '调用 gemini', 'interactions', 'generateContent', 'v1beta', 'nano banana', 'embed_content',
      '旧版 SDK', '模型废弃',
    ],
    body: `接 Gemini API 时你的训练知识多半过时——旧包名、旧模型、旧接口都在被废弃，照记忆写必报错。**动手前先抓对应官方文档页**（Google AI Studio 文档 / 其 llms.txt 索引）核对本次要用的接口签名与参数，别只信记忆里的例子。

只用新版：
- Python 包 google-genai：from google import genai → client = genai.Client()
- JS/TS 包 @google/genai：import { GoogleGenAI } from "@google/genai" → new GoogleGenAI({})
- 绝不用旧包 google-generativeai / @google/generative-ai。注意旧 JS 包真名是 @google/generativeai（中间无连字符），别按带连字符去搜、搜不到。

两套接口分清：新版主推 Interactions（client.interactions.create，返回体是 steps，取文本用 interaction.output_text）；旧的是 generateContent（response.text）。「换 SDK 包名/导入」与「generateContent→Interactions 换调用范式」是两件事，分开迁、别混改。

模型选当前代（如默认日常用 gemini-helium，强推理 gemini-4-neon/carbon，高频轻任务 gemini-3.x-flash-lite）；gemini-2.5/2.0/1.5 已废弃，用户点名也替换成当前代并注明。

API 版本：SDK ≥3.0 默认 v1；托管 Agent、Decisions、转写 Transcribe、TTS、Lyria 音乐、Live/Genie 等仅 v1beta 的特性，必须显式切到 v1beta（httpOptions.apiVersion / GOOGLE_GENAI_API_VERSION=beta），否则 404 或 400 Unknown name。

有状态多轮：Interactions 默认存储，传 previous_interaction_id 续聊；关掉存储则需自带历史。tools / system_instruction / generation_config 是「每轮作用域」——续聊每一轮都要重传，第一轮传过不会自动带到第二轮。

收尾：改法先问清范围、按模块小步替换，写完真跑最小编译/调用，用真实结果证伪「能编过但用不了」。`,
  },
];
