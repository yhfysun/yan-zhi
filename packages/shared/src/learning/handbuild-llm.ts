import type {
  LearningV2CuratedCoursePlan,
  LearningV2Practice,
  LearningV2Subject,
} from './v2-types.js';

/**
 * 手搓大模型（动手实操科目）：从零把开源大模型跑通、接上工具、再用私有数据微调，
 * 目标是让人「真正会自己做东西」，而不是只会调用云端 API 的黑盒。
 *
 * 内容纪律（照 docs/学习模式设计准则.md）：
 * - 这是技能型科目，正文用可执行动词（下载/运行/配置/调用/评测/微调/部署），不写空泛口号；
 * - 每门课配 4 道四选一练习题，题干、焦点与解析互不重复；答案位置由 v2 的
 *   balanceQuizAnswerPositions 自动均衡，无需手写；
 * - sourceRefs 全部指向公开、稳定的官方文档/仓库/论文页，不链任何需绕过授权的资源。
 */

export type LlmHandbuildTrack = {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly story: string;
  readonly goal: string;
  readonly topics: readonly string[];
  readonly sources: readonly string[];
};

export type LlmHandbuildLesson = {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly courseName: string;
  readonly minutes: number;
};

export const HANDBUILD_LLM_TRACKS: readonly LlmHandbuildTrack[] = [
  {
    id: 'llm-run',
    title: '本地跑通与工具编排',
    note: '从下载权重到让模型调用工具、评测输出，再到用私有数据微调与部署',
    story: '你想做一个能读自己笔记、会查资料的私人助手。第一反应是去调云端 API，但账单、隐私和断网风险都握在别人手里。真正可控的路径是：先在本地把一个小开源模型跑起来，再给它接上工具，最后用你自己的数据微调，把它变成“你的东西”。',
    goal: '能独立跑通一个开源大模型，给它接上检索与函数调用工具，建立评测集，并用私有数据做一次安全的微调与本地部署。',
    topics: [
      '本地跑通第一个开源大模型',
      '用提示词与工具让模型替你干活',
      '用私有数据微调并部署自己的助手',
    ],
    sources: [
      'Ollama 官方文档，本地一键运行开源模型。https://ollama.com/search',
      'llama.cpp 官方仓库，量化与 CPU/GPU 推理。https://github.com/ggml-org/llama.cpp',
      'Hugging Face 模型库与 Transformers 文档。https://huggingface.co/docs',
      'vLLM 高吞吐推理引擎文档。https://docs.vllm.ai/',
    ],
  },
] as const;

export const HANDBUILD_LLM_LESSONS: readonly LlmHandbuildLesson[] = HANDBUILD_LLM_TRACKS.flatMap(
  (track) => track.topics.map((title, index) => ({
    id: `hbl-${track.id}-${String(index + 1).padStart(2, '0')}`,
    trackId: track.id,
    title,
    courseName: title,
    minutes: 28 + index * 6,
  })),
);

/** 每门课的评测/操作要点与四选一练习题（题干、focus、解析三者互不重复）。 */
function lessonQuiz(courseName: string): readonly LearningV2Practice[] {
  switch (courseName) {
    case '本地跑通第一个开源大模型':
      return [
        {
          prompt: '在显存有限的机器上第一次跑开源模型，最稳妥的起步做法是？',
          options: [
            '选一个较小的模型并按量化版本（如 Q4）下载，先跑通再逐步升配',
            '直接下载最大参数的 fp16 原始权重，赌显存够用',
            '跳过本地，把所有隐私笔记粘贴给不认识的免费网页模型',
            '把模型文件解压后逐行阅读权重二进制来理解原理',
          ],
          answer: 0,
          explanation: '量化小模型能以可控显存先跑通闭环；fp16 大权重常直接 OOM，读二进制无助于运行。',
          focus: '量化小模型起步',
        },
        {
          prompt: '用 Ollama 或 llama.cpp 本地起模型后，验证"真的跑起来了"的最小证据是？',
          options: [
            '看到一条对固定提示的可读回复，并记录首 token 延迟与每秒 token 数',
            '进程出现在任务管理器里就算成功',
            '命令行没有任何报错即可',
            '模型文件大小和网页标称一致',
          ],
          answer: 0,
          explanation: '产出可读回复且测出延迟/吞吐，才证明推理链路可用；进程存在、无报错、文件对不上都不等于能生成。',
          focus: '以输出与性能证据验收',
        },
        {
          prompt: '本地模型答非所问、胡编内容时，第一步应当检查什么？',
          options: [
            '检查上下文窗口、系统提示与量化是否过粗导致能力骤降，再换稍大模型对照',
            '立刻认为模型无用并删除',
            '把回答温度调到最高让它更"有创意"',
            '给模型喂满超出窗口的超长文档',
          ],
          answer: 0,
          explanation: '先排查量化过粗、窗口溢出与提示配置，用对照实验定位；拉高温度或塞爆窗口只会加重幻觉。',
          focus: '定位幻觉与配置根因',
        },
        {
          prompt: '关于"跑通即可"与"生产可用"的差别，最准确的说法是？',
          options: [
            '跑通看单条回复，生产还要求并发、超时、回滚、评测集和成本核算',
            '只要能对话就已经生产可用',
            '本地跑通后可以直接上线，无需再测',
            '生产可用只取决于模型参数量大小',
          ],
          answer: 0,
          explanation: '本地跑通只是功能验证；生产要并发/超时/回滚/评测与成本，缺一不可，与单纯参数量无关。',
          focus: '功能验证与生产边界',
        },
      ];
    case '用提示词与工具让模型替你干活':
      return [
        {
            prompt: '要让模型"查今天资料再作答"，比"直接问它"更可靠的做法是？',
            options: [
              '给它接一个检索/网络工具，先取回带来源的资料再让其综合作答',
              '提高模型温度让它大胆猜测最新信息',
              '在提示里写"你确定是新的"来强迫它更新',
              '把问题拆得越来越含糊以扩大联想',
            ],
            answer: 0,
            explanation: '实时信息必须靠外部工具取回带来源的内容；高温、措辞或含糊化只会制造看似自信的幻觉。',
            focus: '用工具补齐时效信息',
          },
        {
          prompt: '结构化函数调用（function calling）相比让模型自由文本输出，主要优势是？',
          options: [
            '输出是可解析的参数，便于程序据此真正执行动作并做校验',
            '能彻底消除模型的所有事实性错误',
            '一定让推理速度变得更快',
            '不需要再写任何错误处理',
          ],
          answer: 0,
          explanation: '函数调用把输出约束成可解析参数，方便执行与校验；它不消除事实错误、不保证更快、仍需健壮的错误处理。',
          focus: '函数调用的可执行性',
        },
        {
          prompt: 'RAG（检索增强生成）的标准工作顺序是？',
          options: [
            '检索相关片段→拼接进上下文→让模型基于片段作答并标注引用',
            '让模型先把知识库背下来→再凭记忆作答',
            '把所有文档一次性塞进窗口→不检索直接答',
            '先随机挑几段→让模型猜哪段相关',
          ],
          answer: 0,
          explanation: 'RAG 靠"先检索、再带入上下文、后作答并引用"来接地；靠记忆、全量塞窗或随机挑选都不是检索增强。',
          focus: 'RAG 的检索优先链路',
        },
        {
          prompt: '搭建"会查资料、会调用工具、能追问"的助手时，最该优先设计的是？',
          options: [
            '一条清晰的循环：判断意图→决定是否检索/调工具→观察结果→再回复',
            '尽可能多的花哨系统提示词堆叠',
            '把所有工具一次性全给它随便调',
            '取消一切超时以免"漏答"',
          ],
          answer: 0,
          explanation: 'Agentic 助手的骨架是可控的"判断—行动—观察—再答"循环；提示堆砌、无限制调用或去掉超时都会让它失控或挂死。',
          focus: 'Agent 的循环控制',
        },
      ];
    case '用私有数据微调并部署自己的助手':
      return [
        {
          prompt: '想让助手"掌握你自己的资料"，成本与安全最平衡的第一步通常是？',
            options: [
              '先做 RAG（把这些资料索引起来按需检索），确有不足再考虑轻量微调如 LoRA',
              '直接用私有数据全参数微调一个大模型',
              '把资料公开发布让社区帮你学',
              '给模型不断重复粘贴同一段资料当作训练',
            ],
            answer: 0,
            explanation: '多数"用我的资料"需求靠 RAG 即低成本解决；全参微调贵且易泄露，重复粘贴只是塞上下文并非训练。',
            focus: 'RAG 优先于微调',
          },
        {
          prompt: '用 LoRA 做轻量微调相比全参数微调，关键差别是？',
          options: [
            '只训练少量低秩旁路参数，显存与时间更省，但能力上限通常低于全参微调',
            '效果一定全面优于全参数微调',
            '完全不改变模型任何输出',
            '需要比全参更多的显存',
          ],
          answer: 0,
          explanation: 'LoRA 训练低秩旁路、省显存省时，但上限一般低于全参；它确实改变输出，也不比全参更吃显存。',
          focus: 'LoRA 的省与限',
        },
        {
          prompt: '构建一个私有问答助手的最小评测集，应包含什么？',
          options: [
            '一批真实问题+参考答案，覆盖高频、边界与拒答场景，并记录评分口径',
            '随便几条你觉得难的问题',
            '只放模型最擅长的问题以提高分数',
            '仅用一段无标注纯文本',
          ],
          answer: 0,
          explanation: '有效评测集要含真实问题、参考答案、边界与拒答用例及评分口径；只挑难题或送分题、无标注文本都无法反映真实表现。',
          focus: '评测集代表性',
        },
        {
          prompt: '把微调后的助手部署上线前，最容易忽略却必须检查的是？',
          options: [
            '数据与凭据安全：私有数据不外泄、API 密钥不硬编码、输出对敏感/越权请求做护栏',
            '只要回复快就可以上线',
            '把模型 API 密钥写进前端源码方便调用',
            '去掉一切日志以便"保护隐私"',
          ],
          answer: 0,
          explanation: '上线前必须守住数据/凭据/输出护栏；只图快、把密钥塞前端或关掉全部日志，分别导致泄露、暴露和不可追溯。',
          focus: '部署安全护栏',
        },
      ];
    default:
      return [];
  }
}

function lessonStudyPoints(courseName: string): readonly { label: '重点' | '必背' | '易错' | '考点'; text: string; stepIndex: number }[] {
  switch (courseName) {
    case '本地跑通第一个开源大模型':
      return [
        { label: '必背', text: '先跑通最小闭环：下载→加载→发固定提示→拿到可读回复，并记录首 token 延迟与每秒 token 数作为基准。', stepIndex: 1 },
        { label: '重点', text: '显存不够时先降量化档位（Q8→Q5→Q4），而不是直接换更小的模型，精度损失通常先小后大。', stepIndex: 0 },
        { label: '易错', text: '一次只改一个变量（量化档或采样参数）再复测，全改掉就无法判断是谁让结果变好变坏。', stepIndex: 3 },
      ];
    case '用提示词与工具让模型替你干活':
      return [
        { label: '必背', text: 'RAG 的标准顺序是：检索相关片段→带入上下文→据此作答并标注引用，而不是让模型凭记忆编。', stepIndex: 2 },
        { label: '重点', text: '函数调用把输出约束成可解析参数，程序才能据此真正执行动作并做校验。', stepIndex: 2 },
        { label: '考点', text: 'Agent 的骨架是可控循环：判断意图→决定是否检索或调工具→观察结果→再回复。', stepIndex: 3 },
      ];
    case '用私有数据微调并部署自己的助手':
      return [
        { label: '必背', text: '知识答不上先用 RAG 补，输出风格不对再上 LoRA，两者都要用同一份评测集量出差距再决定。', stepIndex: 3 },
        { label: '重点', text: 'LoRA 只训练低秩旁路参数，省显存省时间，但能力上限通常低于全参数微调。', stepIndex: 3 },
        { label: '易错', text: '上线前必须守住数据与凭据：私有数据不外泄、密钥不硬编码、对越权请求设护栏。', stepIndex: 4 },
      ];
    default:
      return [];
  }
}

function handbuildPlan(
  track: LlmHandbuildTrack,
  lesson: LlmHandbuildLesson,
): LearningV2CuratedCoursePlan {
  const topic = lesson.title;
  const prevLesson = HANDBUILD_LLM_LESSONS[HANDBUILD_LLM_LESSONS.findIndex((item) => item.id === lesson.id) - 1];
  return {
    contentStatus: 'reviewed',
    prerequisite: prevLesson
      ? `先完成上一课“${prevLesson.courseName}”，保留你的运行记录、配置清单和评测脚本。`
      : '无需机器学习背景；准备一台能联网的电脑（有 GPU 更好但非必需）和一个能敲命令行的终端。',
    plainLanguageGoal: `学完“${topic}”后，能在自己机器上动手完成一条可复现的链路，说清每个参数的作用，并能用简单指标验证结果，而不是停留在看教程。`,
    guidedPractice: `跟着做“${topic}”：先在本地或一台可控机器上完整跑通一遍，记录命令、版本、输入和输出；再改一个变量（模型大小、温度或检索条数）复测，写下前后差异。`,
    independentPractice: `换一个不同的模型或数据源，独立重做“${topic}”的闭环；产出一页可复现清单（步骤、参数、耗时、评测结果），并确保没有任何密钥或私有数据被写进可提交的文件里。`,
    commonErrors: [
      `做“${topic}”时只看教程演示不亲自运行，遇到环境差异就卡住且无法定位。`,
      '把提示、参数与量化设置一次全改，结果变好变坏都不知道是谁起作用。',
      '没有评测集就凭感觉说"效果不错"，或用送分题自证有效。',
    ],
    sourceRefs: [
      ...track.sources,
      '动手科目只做可控环境下的实操；不引导爬取受限数据、不绕过模型许可或平台条款。',
    ],
    steps: [
      {
        title: '跑通场景与安全边界',
        body: `“${topic}”先搭一个可控的小环境：选一个开源模型、固定版本与量化档位，在本地或你自己的机器上跑通一次推理。做“${topic}”要划红线——私有数据不出本机、不绕过任何模型许可或平台条款、不把密钥硬编码进脚本，所有破坏性操作都先备份再执行。`,
        note: '先把可控环境与红线立起来',
        objective: `能说清“${topic}”要在什么环境里跑、需要哪些前置条件，并列出至少一条必须停下来的安全边界。`,
        practice: '写一张三栏卡：本机环境（系统/显存/版本）、需要下载的东西、不能逾越的安全红线；每栏都必须自己实际查过而不是照抄。',
        checkpoint: '如果你的机器显存只有 8GB，你会先跑哪个量化档位？为什么不能一上来就下最大的模型？',
      },
      {
        title: '执行最小闭环并记录',
        body: `动手做“${topic}”的第一步闭环：下载、加载、发出一个固定提示、拿到回复，并把命令、版本号、首 token 延迟和每秒 token 数记录下来。只有把“${topic}”这个最小闭环跑通，后续所有对比才有基准。`,
        note: '以可复现的输入输出生成基准',
        objective: '能独立跑通一次最小推理闭环，并留下可对比的性能与配置记录。',
        practice: '把同一条提示运行两次，记录两次输出、延迟与吞吐；再换一台/一次配置对比，标出唯一变量。',
        checkpoint: '两次运行结果不同，你能指出是随机种子、温度还是量化造成的吗？用什么实验能证实？',
      },
      {
        title: '接入外部能力',
        body: `让“${topic}”不止会聊天：接入检索或函数调用工具，把"凭记忆作答"变成"先取回带来源的材料再综合作答"。做“${topic}”时观察工具是否被正确调用、参数是否可解析、失败时如何回退。`,
        note: '检索与函数调用补齐时效与执行',
        objective: '能为模型配置一个工具调用或检索链路，并用一条真实问题验证它取回了来源、据此作答。',
        practice: '设计一次"需要查资料才能答"的问题，跑通"检索→带入上下文→作答并标注引用"，记录检索命中与未命中各一例。',
        checkpoint: '当检索回来的片段互相矛盾时，你的助手应当怎么处理，而不是硬编一个答案？',
      },
      {
        title: '用私有数据定制能力',
        body: `“${topic}”的关键分叉：需要助手掌握你自己的资料时，优先用 RAG 把资料索引起来按需检索；在“${topic}”里确有风格或格式需求再上 LoRA 这类轻量微调。做“${topic}”每一步都用同一份评测集前后对比，确认改动真的有效。`,
        note: 'RAG 优先，微调按需且可度量',
        objective: '能判断一个需求该用 RAG 还是微调，并用评测集量化改动前后的差异。',
        practice: '为一份私有资料建索引并跑问答；再构造 5 条含高频与边界的评测题，记录命中率与错例类型。',
        checkpoint: '这条需求是"知识没学进去"还是"输出风格不对"？分别应当用检索还是微调来解决？',
      },
      {
        title: '本地部署与成本复盘',
        body: `把“${topic}”成果部署成一个你随时可用的服务：固定端口、加超时与重试、对越权或敏感请求设护栏，并核算一次问答的耗时与资源成本。部署“${topic}”不等于上线——先在小流量下验证回滚路径。`,
        note: '部署含护栏、回滚与成本核算',
        objective: '能把模型服务在本地/私有环境稳定跑起来，并说清延迟、吞吐、成本与安全护栏。',
        practice: '写一份部署清单：并发、超时、密钥管理、敏感请求拦截、日志与回滚；逐条自检能否复现。',
        checkpoint: '如果一次请求把显存打满，你的服务是排队、拒绝还是自动降级到小模型？为什么？',
      },
      {
        title: '复盘可迁移的方法',
        body: `最后复盘“${topic}”：哪些是你亲手验证过的结论、哪些只是教程承诺；把"下载→跑通→接工具→私有化→部署→评测"这条链路抽象成你做“${topic}”之后做任何 AI 应用的模板。做“${topic}”的具体来源都记在教案的引用清单里，复盘时回到当时那一条，而不是凭记忆复述。`,
        note: '把一次实操沉淀成可复用方法',
        objective: '能向另一名学习者复述本课闭环的关键步骤、验证方法与踩过的坑。',
        practice: '提交一页复盘：一条可复现链路、一个前后对比指标、一个安全边界和一个仍需查证的问题。',
        checkpoint: '把这套流程从"问答助手"换成"文档摘要助手"，哪几步可以原样复用、哪几步必须重做？',
      },
    ],
    quiz: lessonQuiz(lesson.courseName),
    studyPoints: lessonStudyPoints(lesson.courseName),
  };
}

export const HANDBUILD_LLM_CURATED_PLANS: Readonly<Record<string, LearningV2CuratedCoursePlan>> =
  Object.fromEntries(HANDBUILD_LLM_LESSONS.map((lesson) => {
    const track = HANDBUILD_LLM_TRACKS.find((item) => item.id === lesson.trackId)!;
    return [`handbuild-llm:${lesson.courseName}`, handbuildPlan(track, lesson)];
  }));

const firstCourse = HANDBUILD_LLM_LESSONS[0];
const firstPlan = HANDBUILD_LLM_CURATED_PLANS[`handbuild-llm:${firstCourse.courseName}`];

export const HANDBUILD_LLM_SUBJECT: LearningV2Subject = {
  key: 'handbuild-llm',
  name: '手搓大模型',
  short: '手搓大模型',
  accent: '#3a4d8f',
  tint: '#eef1fb',
  line: '把开源大模型从下载到部署真正跑在自己手里：先跑通，再接工具，再用私有数据微调，每一步都用指标验证。',
  current: {
    stage: '本地跑通与工具编排',
    course: firstCourse.courseName,
    step: '跑通',
    progress: 0,
    minutes: firstCourse.minutes,
  },
  stats: [
    ['1', '实操主线'],
    [String(HANDBUILD_LLM_LESSONS.length), '系统课程'],
    ['6', '动手阶段'],
  ],
  tracks: HANDBUILD_LLM_TRACKS.map((track) => ({
    name: track.title,
    note: track.note,
    courses: HANDBUILD_LLM_LESSONS
      .filter((lesson) => lesson.trackId === track.id)
      .map((lesson) => ({
        name: lesson.courseName,
        meta: `${lesson.minutes} 分钟`,
      })),
  })),
  lesson: {
    labels: ['场景', '跑通', '接工具', '私有化', '部署', '复盘'],
    eyebrow: '动手实操 · 开源大模型 · 从跑通到部署',
    title: firstCourse.courseName,
    goal: firstPlan.plainLanguageGoal,
    minutes: firstCourse.minutes,
    steps: firstPlan.steps,
  },
  practice: {
    prompt: '第一次在有限显存的机器上跑开源大模型，最合适的起步是？',
    options: [
      '选一个量化过的小模型先跑通闭环，再按需升配',
      '直接下载最大的 fp16 权重',
      '把隐私资料交给免费网页模型代跑',
      '只读权重二进制来理解原理',
    ],
    answer: 0,
    explanation: '量化小模型能以可控资源先跑通；大 fp16 常直接 OOM，代跑泄隐私，读二进制不解决运行。',
    focus: '量化小模型起步',
  },
  review: {
    due: 7,
    mastery: 0,
    items: [
      '模型下载与量化',
      '本地推理与吞吐测量',
      '检索与函数调用',
      'RAG 索引与评测集',
      'LoRA 轻量微调',
      '部署护栏与成本',
    ],
  },
  coach: {
    opening: '先告诉我你手头的环境：有没有 GPU、显存多大、想解决什么任务。我带你一步步把模型跑起来，每步都验证，不让你停在"看会了但跑不通"。',
    prompts: [
      '帮我在 8GB 显存上选一个能跑通的模型和量化档位',
      '给我一条检索增强问答的最小可运行链路',
      '我的私有资料该用 RAG 还是 LoRA 微调',
      '帮我给助手搭一套 5 条题的评测集',
    ],
  },
  book: {
    shelf: [
      '开源大模型本地实操手册',
      '《Hands-On LLMs》公开资料选读',
      '推理与微调工程实践清单',
    ],
    title: '开源大模型本地实操手册',
    unit: '跑通、接工具、私有化与部署',
    kind: '动手实操',
    original: 'Train models, ship services, measure everything.',
    translation: '训练模型、部署服务、把每一步都量化验证——这句话概括了把大模型变成"自己的东西"的工程纪律。',
    notes: [
      { term: '量化（Quantization）', text: '把权重用更低位表示以省显存，代价是精度略降；Q4/Q5 常是消费级显卡的性价比起点。' },
      { term: 'RAG', text: '检索增强生成：先把相关资料检索出来带入上下文，再让模型据此作答，解决时效与私有知识。' },
      { term: 'LoRA', text: '低秩适配微调，只训练少量旁路参数，显存与时间更省，适合风格与格式定制而非灌大量新知识。' },
    ],
    annotation: '手搓大模型的核心是把不透明的黑盒变成可控的链路：跑通→接工具→私有化→部署，每步都以指标和评测验证，同时守住数据与凭据安全边界。',
    source: 'Ollama、llama.cpp、Hugging Face、vLLM 官方文档与仓库；相关开源模型权重页与公开论文。',
  },
  studio: {
    type: '大模型动手实操台',
    title: '从跑通到部署的可复现链路',
    task: '在可控环境完成下载、量化选型、推理基准、检索/函数调用、RAG 或 LoRA、本地部署与评测的完整闭环。',
    steps: ['环境准备', '量化选型', '跑通推理', '接入工具', '私有数据', '部署评测'],
    output: '一份可复现清单：命令、版本、参数、耗时、吞吐与评测结果',
    boundary: '只在本地或自有环境操作，遵守模型许可与平台条款，不外泄私有数据、不硬编码密钥、不绕过授权。',
    features: ['量化选型', '推理吞吐测量', '检索增强 RAG', '函数调用', 'LoRA 微调', '评测集与部署护栏'],
  },
};
