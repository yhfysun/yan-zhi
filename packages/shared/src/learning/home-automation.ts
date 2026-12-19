import type {
  LearningV2CuratedCoursePlan,
  LearningV2Practice,
  LearningV2Subject,
} from './v2-types.js';

/**
 * 懒人开关（动手实操科目）：把家里的灯、插座、设备变成"该自己动时就自己动"。
 * 用真实开源栈 Home Assistant + ESPHome + Zigbee2MQTT + Node-RED + MQTT 讲清
 * "触发器→条件→动作"的自动化思维，亲手刷一个联网可控开关，再做出真正省心的联动场景。
 * 强电安全是本科目的第一红线：优先用成品智能插座/继电器模块，不鼓励非持证人员
 * 直接拆改市电（220V/110V）内部接线。
 */

export type HomeTrack = {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly story: string;
  readonly goal: string;
  readonly topics: readonly string[];
  readonly sources: readonly string[];
};

export type HomeLesson = {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly courseName: string;
  readonly minutes: number;
};

export const HOME_TRACKS: readonly HomeTrack[] = [
  {
    id: 'home-lazy',
    title: '会自己动的家',
    note: '自动化思维、可控设备接入、场景联动与懒人触发',
    story: '你买的智能灯要掏手机、开 App、等云端转一圈才亮，睡前还是得手动关。真正的"懒人开关"不是把开关搬到手机里，而是让规则替你做决定：进门且天黑就开灯、离开且没人在家就关所有负载、手机贴一下门口的 NFC 标签就触发"睡觉模式"。要做到这些，你得会三件事——想清触发条件、把设备变成可编程可控、再用联动把它们串起来。',
    goal: '能用"触发器-条件-动作"思维设计自动化，把普通设备接入成本地可控，并搭出不依赖手动掏手机的场景联动（含 NFC、存在检测与定时）。',
    topics: [
      '自动化思维：触发器、条件与动作',
      '把设备变可控：ESPHome、智能插座与隔离',
      '场景联动：定时、存在检测与 NFC 一键',
    ],
    sources: [
      'Home Assistant 官方文档，自动化、触发器与脚本。https://www.home-assistant.io/',
      'ESPHome 官方文档，用 YAML 给 ESP32/ESP8266 做固件。https://esphome.io/',
      'Zigbee2MQTT 官方文档，把 Zigbee 设备接入 Home Assistant。https://www.zigbee2mqtt.io/',
      'MQTT 官方协议说明，轻量发布/订阅消息。https://mqtt.org/',
      'Node-RED 官网，可视化流程编排做联动。https://nodered.org/',
    ],
  },
] as const;

export const HOME_LESSONS: readonly HomeLesson[] = HOME_TRACKS.flatMap(
  (track) => track.topics.map((title, index) => ({
    id: `hm-${track.id}-${String(index + 1).padStart(2, '0')}`,
    trackId: track.id,
    title,
    courseName: title,
    minutes: 26 + index * 6,
  })),
);

function homeQuiz(courseName: string): readonly LearningV2Practice[] {
  switch (courseName) {
    case '自动化思维：触发器、条件与动作':
      return [
        {
          prompt: '一条自动化"天黑且有人时开灯"里，"天黑"和"有人"分别扮演什么角色？',
          options: [
            '"日落"常作触发器或时间条件，"有人"是执行前要再判断的条件，二者共同决定是否发"开灯"动作',
            '两者都是动作',
            '两者都只是触发器，不会二次判断',
            '只有能联网的才算条件',
          ],
          answer: 0,
          explanation: '触发是"何时来评估"，条件是"此刻是否满足"，动作是"满足后做什么"；有人/天黑属于要在触发时核验的条件。',
          focus: '触发/条件/动作三分',
        },
        {
          prompt: '相比"必须连厂商云端才能用"的方案，本地自动化（如 Home Assistant 局域网内）的主要优势是？',
          options: [
            '断网也能跑、响应更快、数据不出家门更隐私',
            '一定功能更多、不需要配置',
            '完全不耗电',
            '所有设备天生就能本地用',
          ],
          answer: 0,
          explanation: '本地执行不受外网/厂商服务器影响，延迟低、隐私好；但仍需正确配置，且并非所有设备天生支持本地。',
          focus: '本地化的可靠性与隐私',
        },
        {
          prompt: '自动化反复"误触发/来回开关"最常见的原因是？',
          options: [
            '缺少滞回/最短保持时间或触发太敏感，应加防抖与冷却时间',
            '设备颜色不对',
            '文件名写错',
            '一定是路由器坏了',
          ],
          answer: 0,
          explanation: '抖动多因阈值敏感或无滞回/冷却，加"状态需持续 N 秒""触发后 X 分钟内不重复"是标准修法。',
          focus: '滞回与防抖',
        },
        {
          prompt: '设计自动化时，"兜底/降级"指的是？',
          options: [
            '当传感器失联或规则异常时，系统仍有一个安全的默认行为（如常亮或全关），不会乱动',
            '出问题时让设备自己猜意图',
            '把所有条件删掉更简单',
            '只靠手动就一定能救场',
          ],
          answer: 0,
          explanation: '鲁棒的自动化要有失联兜底，避免传感器掉线导致误动作；默认值应偏保守安全。',
          focus: '失联兜底与安全默认',
        },
      ];
    case '把设备变可控：ESPHome、智能插座与隔离':
      return [
        {
          prompt: '要让一个普通灯"可被程序开关"，对新手最安全的做法是？',
          options: [
            '用成品智能插座或带隔离的继电器模块串在灯与电源之间，弱电侧由 ESP/HA 控制',
            '自己拆开墙壁插座直接用手接 220V 火线',
            '把灯接到手机充电口',
            '剪断零线让它常关',
          ],
          answer: 0,
          explanation: '非持证人员不应直接操作市电内部接线；智能插座/继电器模块把强电与弱电隔离，最安全。',
          focus: '强电隔离优先',
        },
        {
          prompt: '继电器模块里加光耦隔离的主要目的是？',
          options: [
            '把控制侧（低压）与负载侧（市电）电气隔离，保护 MCU 与人并降低干扰串入',
            '让灯更亮',
            '节省电费',
            '提高 WiFi 信号',
          ],
          answer: 0,
          explanation: '光耦用光传递信号、两侧不导通，实现强弱电隔离，既保护控制器也提升抗扰与安全。',
          focus: '光耦强弱电隔离',
        },
        {
          prompt: '用 ESPHome 给一块 ESP32 做可控开关时，配置里描述的是？',
          options: [
            '把 GPIO、输出（如继电器）、传感器和接入方式（如 MQTT/Home Assistant）声明式定义后编译刷入',
            '手动焊接所有元件',
            '写一段只能在电脑看的注释',
            '只能控制 LED 不能控制继电器',
          ],
          answer: 0,
          explanation: 'ESPHome 用 YAML 声明引脚/组件与集成，自动生成并刷入固件，继电器、按钮都能被编排控制。',
          focus: 'ESPHome 声明式固件',
        },
        {
          prompt: 'MQTT 在智能家居里常被用作设备通信，它的工作方式是？',
          options: [
            '发布/订阅：设备向代理(broker)的主题发消息，谁订阅谁接收，解耦发送与接收方',
            '点对点：每个设备都要直连彼此',
            '只能一对一无法广播',
            '一种加密视频协议',
          ],
          answer: 0,
          explanation: 'MQTT 通过 broker 的主题实现松耦合的发布订阅，天然适合"多设备状态汇聚与分发"。',
          focus: 'MQTT 发布订阅',
        },
      ];
    case '场景联动：定时、存在检测与 NFC 一键':
      return [
        {
          prompt: '"睡前一键关全屋、留小夜灯"用 NFC 实现，最顺的做法是？',
          options: [
            '把一张 NFC 标签贴床头，手机轻碰触发一条预设自动化（执行关负载+开夜灯）',
            '每次都要打开五个 App 分别关',
            '让手机永远处于最大亮度',
            '把路由器重启一遍',
          ],
          answer: 0,
          explanation: 'NFC 标签是低成本"物理触发器"：一碰即调用某条自动化，比逐层点 App 更"懒人"。',
          focus: 'NFC 一键触发',
        },
        {
          prompt: '用"人体存在"来做开关最容易翻车的地方是？',
          options: [
            '存在检测有盲区/延迟（人静坐被误判为无人），应结合多源信号与最短保持，避免"人在却关灯"',
            '存在传感器绝对可靠无需兜底',
            '只要有人就一定立刻开灯且永不误判',
            '把灵敏度调到最高就一定对',
          ],
          answer: 0,
          explanation: 'PIR 对静止不敏感、毫米波也有边界，需多源融合与保持时间设计，避免误关与抖动。',
          focus: '存在检测的局限',
        },
        {
          prompt: '"工作日 7:00 拉窗帘、周末别吵我"这类按日历的自动化，关键参数是？',
          options: [
            '触发时间 + 生效条件（工作日/假日），必要时做时区与"错过补执行"策略',
            '只写一个固定时间即可，永远准时',
            '不需要条件，天天执行也没关系',
            '把手机闹钟当唯一方案一定稳',
          ],
          answer: 0,
          explanation: '日历型自动化要区分工作日/假日与时区，并考虑设备重启错过触发时的补跑/跳过策略。',
          focus: '定时与时区/补跑',
        },
        {
          prompt: '自动化越来越多、互相打架时，Node-RED 或 HA 场景的价值在于？',
          options: [
            '把分散规则可视化编排、统一优先级与互斥，看清"谁在什么条件下动了什么"',
            '让规则彼此更不透明',
            '删除所有条件让它全开',
            '把每台设备各自为政',
          ],
          answer: 0,
          explanation: '可视化流程/场景层能集中管理触发、互斥与优先级，避免多条自动化冲突、便于调试。',
          focus: '编排与可观测性',
        },
      ];
    default:
      return [];
  }
}

function homeStudyPoints(courseName: string): readonly { label: '重点' | '必背' | '易错' | '考点'; text: string; stepIndex: number }[] {
  switch (courseName) {
    case '自动化思维：触发器、条件与动作':
      return [
        { label: '必背', text: '自动化三要素：触发器决定何时评估、条件决定此刻是否满足、动作决定满足后做什么，三者不可互换。', stepIndex: 0 },
        { label: '重点', text: '本地自动化断网也能跑、延迟低、数据不出门，优先于纯云端方案。', stepIndex: 1 },
        { label: '易错', text: '触发太敏感又无滞回/冷却会让设备来回开关，要加最短保持与冷却时间。', stepIndex: 2 },
      ];
    case '把设备变可控：ESPHome、智能插座与隔离':
      return [
        { label: '必背', text: '非持证人员不要徒手碰 220V 内部接线；控制市电一律走成品智能插座或带光耦隔离的继电器。', stepIndex: 1 },
        { label: '重点', text: '光耦用光传信号、两侧不导通，实现强弱电隔离，既保护控制器又提升抗扰。', stepIndex: 1 },
        { label: '考点', text: 'MQTT 通过 broker 的主题实现松耦合的发布/订阅，适合多设备状态汇聚与分发。', stepIndex: 1 },
      ];
    case '场景联动：定时、存在检测与 NFC 一键':
      return [
        { label: '必背', text: 'NFC 标签是低成本物理触发器，一碰即调用一条预设自动化，比逐层点 App 更省心。', stepIndex: 3 },
        { label: '重点', text: '存在检测有盲区与延迟，人静坐易被误判为无人，要多源融合与保持时间。', stepIndex: 3 },
        { label: '考点', text: '日历型自动化要区分工作日/假日与时区，并考虑重启错过触发时的补跑策略。', stepIndex: 3 },
      ];
    default:
      return [];
  }
}

function homePlan(
  track: HomeTrack,
  lesson: HomeLesson,
): LearningV2CuratedCoursePlan {
  const topic = lesson.title;
  const prevLesson = HOME_LESSONS[HOME_LESSONS.findIndex((item) => item.id === lesson.id) - 1];
  return {
    contentStatus: 'reviewed',
    prerequisite: prevLesson
      ? `先完成上一课“${prevLesson.courseName}”，保留你的 YAML 配置和自动化截图。`
      : '无需编程或电工背景；准备一部手机和一个能长期联网的小主机（树莓派/旧电脑/NAS 之一）；涉及市电一律优先用成品智能插座。',
    plainLanguageGoal: `学完“${topic}”后，你能把一件日常动作改造成"到点/到条件就自己执行"的自动化，说清它靠什么触发、满足什么条件才动，并留出失联与误触发的安全兜底。`,
    guidedPractice: `跟着做“${topic}”：先配出一条最小自动化并在真机验证触发与动作，再故意制造一次边界（如断网、人静坐、时间冲突）观察行为并加防抖/兜底。`,
    independentPractice: `换一个你自己的真实生活场景独立重做“${topic}”；产出一页说明：触发器、条件、动作、安全兜底和涉及市电时用的隔离方式，绝不包含拆改市电内部接线。`,
    commonErrors: [
      `做“${topic}”时触发太敏感、没有滞回或冷却，导致设备来回开关、体验更糟。`,
      '为了图方便徒手改墙壁插座里的 220V 接线，忽视触电与火灾隐患。',
      '所有逻辑都依赖云端，断网即失灵，也不管隐私与延迟。',
    ],
    sourceRefs: [
      ...track.sources,
      '只操作弱电或经隔离/成品模块的市电负载；直接改动市电线路应由持证电工完成。',
    ],
    steps: [
      {
        title: '把需求拆成触发-条件-动作',
        body: `“${topic}”从拆解开始：把"我希望它自己动"翻译成触发器（何时评估）、条件（此刻是否满足）和动作（做什么）。设计“${topic}”时先想清"什么情况下必须不执行"，把例外写进条件，免得做出一个爱捣乱的自动化。`,
        note: '先建模再动手，写出例外',
        objective: `能用触发/条件/动作三要素描述“${topic}”对应的自动化，并列出至少一条应拒绝执行的条件。`,
        practice: '把一个真实需求写成"当…(触发)且…(条件)就…(动作)"，再补一条"除非…才不做"的例外。',
        checkpoint: '如果这条自动化的条件反过来（有人 vs 无人）写错了，会发生什么危险或恼人的后果？',
      },
      {
        title: '把设备接入成本地可控',
        body: `做“${topic}”时优先让设备在局域网内可控：把“${topic}”用到的成品智能插座/灯泡直接接入，或用 ESPHome 把 ESP32+继电器做成可控开关，再用 Zigbee2MQTT/MQTT 汇总状态。做“${topic}”涉及市电一律走隔离模块或成品，绝不徒手碰 220V。`,
        note: '本地可控 + 强电隔离',
        objective: '能至少接入一个可在本地开/关并读取状态的设备，并说明强弱电是如何隔离的。',
        practice: '在 Home Assistant 里添加一个可控实体并手动开/关一次，记录它走的是本地还是云、有无光耦/继电器隔离。',
        checkpoint: '这个设备断网后还能不能按本地规则动作？如果不能，你能换哪种接入方式获得本地可控？',
      },
      {
        title: '写自动化并加防抖兜底',
        body: `把“${topic}”落地成规则：在 Home Assistant 自动化或 Node-RED 流程里定义触发与动作，为“${topic}”加上最短保持、冷却时间、时区与错过补跑策略，并给传感器失联设保守默认（宁可不乱动），先小范围试运行几天。`,
        note: '加滞回、冷却与安全默认',
        objective: `能写出一条带防抖与失联兜底的“${topic}”自动化，并解释各参数的作用。`,
        practice: '为一条自动化设置"状态持续 N 秒才动作""触发后 M 分钟不重复"，制造一次传感器掉线验证兜底行为。',
        checkpoint: '传感器突然一直上报"有人/无信号"，你的兜底是让灯全亮还是全关？为什么更安全？',
      },
      {
        title: '做懒人触发：定时/存在/NFC',
        body: `给“${topic}”加上真正省心的入口：按日历定时、多源存在判断，以及床头/门口的 NFC 标签一键场景。做“${topic}”的目标是少掏手机、少等云端，让最常见的动作一碰或到点就成。`,
        note: '用物理/时间触发降低操作成本',
        objective: '能为一个高频动作设计一个免手操触发方式（定时、存在或 NFC）并说明触发链路。',
        practice: '配一条"NFC 一碰执行某场景"或"日落+有人才开灯"的自动化，实测触发一次并记录响应时间。',
        checkpoint: 'NFC 一键如果被人误贴/误碰，会造成什么后果？是否需要二次确认或权限？',
      },
      {
        title: '编排、可观测与安全复盘',
        body: `“${topic}”成熟后要把散规则收敛：用场景或流程统一优先级与互斥，开启日志看清“${topic}”每一步"谁在何时因什么动了什么"。复盘“${topic}”里哪些联动真省心、哪些纯属添乱，再把"触发-条件-动作-兜底-安全"固化成你做“${topic}”这类家居联动的模板。`,
        note: '集中编排 + 日志 + 归档',
        objective: '能说出你的自动化如何避免互相冲突，并用日志验证一次触发的完整链路。',
        practice: '列出两条可能冲突的规则并加互斥/优先级，然后从日志里追踪一次触发到动作的全过程。',
        checkpoint: '如果把这套逻辑从"灯"换成"电动窗帘/加热器"，安全兜底该怎么加强（如卡阻、过热）？',
      },
    ],
    quiz: homeQuiz(lesson.courseName),
    studyPoints: homeStudyPoints(lesson.courseName),
  };
}

export const HOME_CURATED_PLANS: Readonly<Record<string, LearningV2CuratedCoursePlan>> =
  Object.fromEntries(HOME_LESSONS.map((lesson) => {
    const track = HOME_TRACKS.find((item) => item.id === lesson.trackId)!;
    return [`home-automation:${lesson.courseName}`, homePlan(track, lesson)];
  }));

const firstCourse = HOME_LESSONS[0];
const firstPlan = HOME_CURATED_PLANS[`home-automation:${firstCourse.courseName}`];

export const HOME_SUBJECT: LearningV2Subject = {
  key: 'home-automation',
  name: '懒人开关',
  short: '懒人开关',
  accent: '#2f5d8f',
  tint: '#eaf1fa',
  line: '让家"该动就自己动"：用触发-条件-动作思维，把设备接成本地可控，再做出定时、存在与 NFC 一键的省心联动。',
  current: {
    stage: '会自己动的家',
    course: firstCourse.courseName,
    step: '思维',
    progress: 0,
    minutes: firstCourse.minutes,
  },
  stats: [
    ['1', '实操主线'],
    [String(HOME_LESSONS.length), '系统课程'],
    ['5', '动手阶段'],
  ],
  tracks: HOME_TRACKS.map((track) => ({
    name: track.title,
    note: track.note,
    courses: HOME_LESSONS
      .filter((lesson) => lesson.trackId === track.id)
      .map((lesson) => ({ name: lesson.courseName, meta: `${lesson.minutes} 分钟` })),
  })),
  lesson: {
    labels: ['建模', '接入', '规则', '懒人触发', '编排'],
    eyebrow: '动手实操 · 家居自动化 · 从规则到一键',
    title: firstCourse.courseName,
    goal: firstPlan.plainLanguageGoal,
    minutes: firstCourse.minutes,
    steps: firstPlan.steps,
  },
  practice: {
    prompt: '设计"进门且天黑自动开灯"时，正确的拆解是？',
    options: [
      '触发是"检测到进门"，条件是"当前天黑"，动作是"开灯"，并为无信号设保守默认',
      '触发、条件、动作三样可随便互换',
      '只要有个传感器就一定能准确开灯不用兜底',
      '必须依赖厂商云端才叫自动化',
    ],
    answer: 0,
    explanation: '把需求拆成触发/条件/动作并加失联兜底，才是可靠自动化；三者各有分工不能乱换，也不必依赖云。',
    focus: '触发-条件-动作建模',
  },
  review: {
    due: 5,
    mastery: 0,
    items: [
      '触发条件动作',
      '本地 vs 云端',
      '强电隔离',
      'ESPHome 刷开关',
      '滞回与冷却',
      'NFC 一键',
    ],
  },
  coach: {
    opening: '先说你最想"自动化掉"的一件麻烦事（比如总忘关灯、睡前要跑一圈）。再告诉我你能接受自己动手到弱电、还是只用成品设备——涉及市电我不会让你碰 220V 内部接线，我们用隔离或成品安全地做。',
    prompts: [
      '帮我把"总忘关灯"做成自动化的触发-条件-动作',
      'ESP32 + 继电器怎么用 ESPHome 变成一个可控开关',
      '床头贴 NFC 标签一键"睡觉模式"怎么配',
      '人在却被误关灯，我该怎么加保持时间和多源判断',
    ],
  },
  book: {
    shelf: [
      '家居自动化实操与安全手册',
      'Home Assistant / ESPHome 配置速查',
      '强电隔离与懒人触发场景清单',
    ],
    title: '家居自动化实操与安全手册',
    unit: '自动化思维、可控接入与场景联动',
    kind: '动手实操',
    original: 'Automate the decision, isolate the mains, keep a safe default.',
    translation: '把"决定"自动化、把强电做隔离、永远留一个安全默认——这是既省心又不闯祸的居家自动化三原则。',
    notes: [
      { term: '触发器-条件-动作', text: '自动化的三要素：何时评估、是否满足、满足后做什么；缺一不可且不可互换。' },
      { term: '本地控制', text: '规则在局域网内执行，断网仍可用、延迟低、数据不出门；优先于纯云端方案。' },
      { term: '光耦/继电器隔离', text: '把弱电控制侧与市电负载侧电气隔离，既保护控制器又防触电，是非专业动手的安全底线。' },
    ],
    annotation: '懒人开关的成熟标志不是"能联网"，而是"到条件就自己动、误触发有防抖、失联有兜底、强电有隔离"——省心但绝不以安全为代价。',
    source: 'Home Assistant、ESPHome、Zigbee2MQTT、MQTT、Node-RED 官方文档等公开资料。',
  },
  studio: {
    type: '家居自动化编排台',
    title: '从触发条件到省心联动的可复现流程',
    task: '用触发-条件-动作建模一个日常需求，把设备接入成本地可控（成品或 ESPHome 隔离模块），再配出带防抖与失联兜底的定时/存在/NFC 联动。',
    steps: ['需求建模', '可控接入', '写自动化', '防抖兜底', '懒人触发', '编排复盘'],
    output: '一份自动化说明：触发/条件/动作、防抖与兜底、强弱电隔离方式与触发链路记录',
    boundary: '只操作弱电或经隔离/成品的市电负载；直接改动市电线路须由持证电工完成；自动化须保留安全默认。',
    features: ['触发-条件-动作', '本地可控', '光耦隔离', 'ESPHome 刷开关', 'Zigbee/MQTT', 'NFC 一键', '防抖兜底'],
  },
};
