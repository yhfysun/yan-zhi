import type {
  LearningV2CuratedCoursePlan,
  LearningV2Practice,
  LearningV2Subject,
} from './v2-types.js';

/**
 * 打板（动手实操科目）：把一张想法画成能下单、能焊、能点亮的真实电路板。
 * 全程用 KiCad（免费开源 EDA）讲原理图与封装、布局布线规则与 DRC、Gerber 出板与
 * 首件焊接调试。每门课都指向真实操作与可验证判据，让人做出第一块"真能用的板子"，
 * 而不是停留在软件里画框框。安全线：焊接高温、助焊剂通风、上电前查短路。
 */

export type PcbTrack = {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly story: string;
  readonly goal: string;
  readonly topics: readonly string[];
  readonly sources: readonly string[];
};

export type PcbLesson = {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly courseName: string;
  readonly minutes: number;
};

export const PCB_TRACKS: readonly PcbTrack[] = [
  {
    id: 'pcb-first',
    title: '从原理图到能用的板子',
    note: '原理图与封装、布局布线与 DRC、出板焊接与首件调试',
    story: '你在面包板上验证过一个传感器电路，想做成正式的小板子。可一画 PCB 就发现：原理图里的符号在真实世界对应什么封装？芯片的退耦电容该放哪？走线多粗才带得动电流？等板子到手，你焊完上电冒烟，才知道问题早就埋在没做 DRC、没查短路的第一步。打板的手艺，就是把"能画"变成"能焊、能上电、能工作"。',
    goal: '能用 KiCad 独立画出一张原理图并完成可制造、可焊接的 PCB，导出 Gerber 下单，焊接后按流程点亮并排查首件问题。',
    topics: [
      '画对原理图：KiCad 与元件封装对应',
      '布局布线：让板子既好焊又能工作',
      '出板与焊接：Gerber 下单到首件点亮',
    ],
    sources: [
      'KiCad 官网与下载。https://www.kicad.org/',
      'KiCad 官方文档，原理图编辑器与 PCB 编辑器、DRC、Gerber。https://docs.kicad.org/',
      'SparkFun 教程库，焊接、退耦与 PCB 设计入门实操。https://learn.sparkfun.com/tutorials',
      'JLCPCB 在线制板与工艺参数（层数/板厚/最小线宽等）。https://jlcpcb.com/',
    ],
  },
] as const;

export const PCB_LESSONS: readonly PcbLesson[] = PCB_TRACKS.flatMap(
  (track) => track.topics.map((title, index) => ({
    id: `pcb-${track.id}-${String(index + 1).padStart(2, '0')}`,
    trackId: track.id,
    title,
    courseName: title,
    minutes: 32 + index * 8,
  })),
);

function pcbQuiz(courseName: string): readonly LearningV2Practice[] {
  switch (courseName) {
    case '画对原理图：KiCad 与元件封装对应':
      return [
        {
          prompt: '原理图符号（Symbol）和 PCB 封装（Footprint）的关系是？',
          options: [
            '符号管电气连接、封装管真实焊盘尺寸与形状，一个元件必须两者都正确对应才能做对板',
            '符号就是封装，设一个即可',
            '封装只在仿真时有用，可以随便选',
            '只要符号对了，封装错也能焊上',
          ],
          answer: 0,
          explanation: '符号定义引脚逻辑关系，封装定义物理焊盘；封装错则板子根本焊不上或短路，二者必须匹配。',
          focus: '符号与封装各自职责',
        },
        {
          prompt: '选用一颗新芯片时，datasheet 里最该先核对的是？',
          options: [
            '推荐封装尺寸、引脚定义、供电电压与外围（退耦/上下拉）要求',
            '它好不好看',
            '只看价格最低',
            '只看中文资料全不全',
          ],
          answer: 0,
          explanation: '封装决定能不能焊、引脚与电压决定接法与是否烧片、外围决定能否稳定工作，是设计前必查项。',
          focus: 'datasheet 关键项',
        },
        {
          prompt: '原理图里给每个电源引脚就近放一颗 0.1µF 退耦电容，主要作用是？',
          options: [
            '为高频提供就近电荷、抑制电源噪声，减小回路电感导致的压降与振荡',
            '给芯片储能以便断电后继续工作很久',
            '纯粹是为了让板子看起来更满',
            '提高直流供电电压',
          ],
          answer: 0,
          explanation: '退耦电容是高频能量的本地源，降低电源走线上的瞬态扰动；它不替代电源、不显著维持断电。',
          focus: '退耦电容的高频作用',
        },
        {
          prompt: '为什么画原理图时要给未使用引脚也做明确处理（悬空/接地/标注）？',
          options: [
            '避免悬空输入拾取噪声导致误动作，并让评审者清楚这是有意为之而非漏画',
            '不处理能省时间没有任何后果',
            '所有未用引脚一律接电源正',
            '删掉未用引脚即可',
          ],
          answer: 0,
          explanation: '悬空输入电位不定、易受扰，需按手册规定接地/接上拉或标注 NC，既稳定又可读。',
          focus: '未用引脚的处理',
        },
      ];
    case '布局布线：让板子既好焊又能工作':
      return [
        {
          prompt: '决定一根电源线走线能安全承载多大电流，主要看？',
          options: [
            '线宽、铜箔厚度、允许温升和是内层还是外层（外层散热更好）',
            '只看走线的颜色',
            '只看走线长度',
            '只要不交叉就行',
          ],
          answer: 0,
          explanation: '载流量由线宽/铜厚/温升/内外层共同决定，通常用计算器估；颜色与"不交叉"不决定电流。',
          focus: '线宽与载流',
        },
        {
          prompt: 'DRC（设计规则检查）跑出的" clearance violation（间距违例）"意味着？',
          options: [
            '两根铜/焊盘之间的距离小于制板厂能安全制造的最小值，可能短路或报废',
            '只是提示，可以忽略直接下单',
            '元件放歪了不影响制造',
            '表示板子太大',
          ],
          answer: 0,
          explanation: '间距违例低于厂家最小加工能力，量产会短路/报废，必须修完再出 Gerber。',
          focus: 'DRC 间距与可制造性',
        },
        {
          prompt: '在多层板中给信号提供稳定回流路径，最重要的是？',
          options: [
            '让信号下方有连续完整地平面，避免高速线跨分割',
            '把地线走得越长越好',
            '尽量让信号线绕圈增加电感',
            '把地平面切得越碎越好',
          ],
          answer: 0,
          explanation: '电流沿最小回路回流，完整地平面能控制阻抗、抑制 EMI；跨分割会破坏回流引发噪声。',
          focus: '回流路径与地平面',
        },
        {
          prompt: '为便于手工焊接与返修，布局时应尽量？',
          options: [
            '元件方向统一、留出烙铁/镊子空间、密集贴片旁避免大元件遮光、加丝印与极性标记',
            '把元件叠起来省空间',
            '让所有焊盘越密越好无所谓散热',
            '去掉丝印让板子干净',
          ],
          answer: 0,
          explanation: '可焊性来自间距、方向、空间与清晰丝印极性；叠放和过密会大幅提高手工焊接难度。',
          focus: '可制造与可焊性布局',
        },
      ];
    case '出板与焊接：Gerber 下单到首件点亮':
      return [
        {
          prompt: '给制板厂下单前通常要导出的文件是？',
          options: [
            'Gerber 集（各层）+ 钻孔文件 + 坐标/贴片文件（如需 SMT）+ BOM',
            '只导出 PDF 预览即可',
            '直接把 .kicad_pcb 源文件发给任何厂',
            '截图发过去',
          ],
          answer: 0,
          explanation: 'Gerber/钻孔/贴片坐标/BOM 是标准交付物；源文件厂未必支持，PDF 与截图不能制造。',
          focus: 'Gerber 交付物',
        },
        {
          prompt: '首件板回来、焊完第一次上电，最稳妥的做法是？',
          options: [
            '先用限流电源从低压小电流上电、手触/红外查异常发热、测关键点电压，正常再逐步到额定',
            '直接插满外设大功率通电',
            '用万能充电器怼最大电流看能不能亮',
            '先不管短路怀疑，反复长时间通电',
          ],
          answer: 0,
          explanation: '首件最易有短路/反接/虚焊；限流上电 + 关键点电压测量能安全地暴露问题，避免烧毁与起火。',
          focus: '限流上电与首件排查',
        },
        {
          prompt: '回流焊/热风拆焊贴片元件时，助焊剂与通风的作用是？',
          options: [
            '改善润湿、减少虚焊与桥连，并在加热时排出有害烟雾，需通风或抽烟设备',
            '只是让焊点更亮更好看',
            '可以完全不通风，味道无害',
            '助焊剂是为了给板子导电',
          ],
          answer: 0,
          explanation: '助焊剂去除氧化改善润湿、降低桥连虚焊；其烟雾有害，焊接必须保持通风或排烟。',
          focus: '助焊剂与焊接安全',
        },
        {
          prompt: '焊接后出现"看起来有锡但实际不通"的现象，最可能是？',
          options: [
            '虚焊（润湿不足或受热不够），需补焊并确认焊点光泽与连通',
            '板子电压太高',
            '元件值选错了',
            '丝印没印上',
          ],
          answer: 0,
          explanation: '虚焊表现为焊点灰暗/球状、机械与电气接触不良，补焊并测通断是标准处理。',
          focus: '识别虚焊',
        },
      ];
    default:
      return [];
  }
}

function pcbStudyPoints(courseName: string): readonly { label: '重点' | '必背' | '易错' | '考点'; text: string; stepIndex: number }[] {
  switch (courseName) {
    case '画对原理图：KiCad 与元件封装对应':
      return [
        { label: '必背', text: '符号管电气连接、封装管真实焊盘尺寸形状，一个元件必须两者都正确对应才能做对板。', stepIndex: 0 },
        { label: '重点', text: '每颗芯片电源脚就近放 0.1µF 退耦电容，为高频就近供能、抑制电源噪声。', stepIndex: 0 },
        { label: '易错', text: '未用引脚要按手册接地/上拉或标 NC，悬空输入电位不定易受扰。', stepIndex: 0 },
      ];
    case '布局布线：让板子既好焊又能工作':
      return [
        { label: '必背', text: '电源线载流由线宽、铜厚、允许温升和内外层共同决定，要用计算器估而非凭感觉。', stepIndex: 2 },
        { label: '重点', text: '信号下方要有连续完整地平面，高速线避免跨分割，否则回流被破坏引发噪声。', stepIndex: 2 },
        { label: '考点', text: 'DRC 间距违例低于厂家最小加工能力，量产会短路或报废，必须修到零。', stepIndex: 2 },
      ];
    case '出板与焊接：Gerber 下单到首件点亮':
      return [
        { label: '必背', text: '下单交付物是 Gerber 各层＋钻孔＋贴片坐标＋BOM，源文件与截图不能制造。', stepIndex: 3 },
        { label: '重点', text: '首件上电先用限流电源从低压小电流起、测关键点电压、查异常发热，正常再升额定。', stepIndex: 4 },
        { label: '易错', text: '焊点灰暗或球状、看着有锡却不通是虚焊，需补焊并确认连通。', stepIndex: 3 },
      ];
    default:
      return [];
  }
}

function pcbPlan(
  track: PcbTrack,
  lesson: PcbLesson,
): LearningV2CuratedCoursePlan {
  const topic = lesson.title;
  const prevLesson = PCB_LESSONS[PCB_LESSONS.findIndex((item) => item.id === lesson.id) - 1];
  return {
    contentStatus: 'reviewed',
    prerequisite: prevLesson
      ? `先完成上一课“${prevLesson.courseName}”，保留你的工程文件和截图。`
      : '无需 EDA 经验；装好 KiCad，准备万用表；如有烙铁/热风枪更好，没有也可先完成设计与出板环节。',
    plainLanguageGoal: `学完“${topic}”后，你能在 KiCad 或实际操作里完成对应步骤并说出验收判据（DRC 干净、可焊、能点亮），把设计真正推进到"可制造、可工作"，而不是只画个样子。`,
    guidedPractice: `跟着做“${topic}”：在 KiCad 里完整走一遍并运行对应检查（ERC/DRC 或焊接上电流程），把报错逐条读懂并修到清零，记录你为每个决定查的资料。`,
    independentPractice: `换一个真实小电路（如 LED 驱动或传感器小板）独立重做“${topic}”；产出一页可复现清单（器件+封装+关键约束+检查项+安全步骤），并解释为什么这样选。`,
    commonErrors: [
      `做“${topic}”时不跑 ERC/DRC 就出 Gerber，把短路、间距不足和悬空引脚带进工厂。`,
      '退耦电容远离芯片、电源线过细或跨地平面分割，板子到手工作不稳定。',
      '首件直接大电流上电，虚焊/反接问题被烧成事故。',
    ],
    sourceRefs: [
      ...track.sources,
      '设计与焊接只操作自有或合规设备；遵守制板厂工艺约束与焊接安全（通风、防烫、防短路）。',
    ],
    steps: [
      {
        title: '把想法变成电气定义',
        body: `“${topic}”从电气正确性起步：在 KiCad 画原理图、给每个元件选对封装、按 datasheet 补齐退耦/上下拉/未用引脚处理，然后跑 ERC（电气规则检查）把悬空与引脚冲突清零。对“${topic}”来说，这一步决定了板子在逻辑层面"对不对"，是后面所有工序的地基。`,
        note: '先保证电气与封装正确',
        objective: `能为“${topic}”完成一张 ERC 无错的原理图，并说明每个关键元件封装与外围的依据。`,
        practice: '在 KiCad 画一个最小电路并运行 ERC，逐条处理告警；为每颗芯片截图其符号↔封装对应。',
        checkpoint: '如果一颗芯片封装焊盘间距画错 0.2mm，后果会在哪一步暴露？现在能否避免？',
      },
      {
        title: '布局优先于走线',
        body: `做“${topic}”时先摆后走：把“${topic}”涉及的芯片按信号流向摆放，退耦电容紧贴电源脚，接口与固定孔靠边，发热器件留散热空间，高速/时钟线短而直。在“${topic}”里，布局直接决定了后面布线能不能顺、能不能焊、稳不稳定。`,
        note: '布局决定可布性与性能',
        objective: '能按信号流与退耦就近原则完成布局，并解释为什么某些元件不能乱放。',
        practice: '在 PCB 编辑器完成布局并截图，标注每个退耦电容到芯片电源脚的距离与理由。',
        checkpoint: '把退耦电容放到板子另一头，除了"不美观"，电气上会多出什么问题？',
      },
      {
        title: '按规则布线并过 DRC',
        body: `把“${topic}”推进到可制造：用合适的线宽承载电流、给“${topic}”的信号保持完整地平面、差分/时钟成对等长、走线避免锐角与 90° 尖角，最后运行 DRC，把间距、线宽、断路、短路全部修到零。`,
        note: '线宽/地平面/DRC 缺一不可',
        objective: '能按载流与回流原则布线，并跑出一份 0 违例的 DRC 报告。',
        practice: '完成布线并运行 DRC，导出违例列表逐条清零；用载流估算说明电源线为何是这个宽度。',
        checkpoint: '一根走线跨过了地平面的开槽，为什么可能出问题？你会怎么改？',
      },
      {
        title: '出板与焊接的实物环节',
        body: `“${topic}”要落地成真物：导出 Gerber+钻孔+贴片坐标+BOM，按制板厂工艺核对“${topic}”的层数/板厚/最小线宽再下单；板子回来后先目检、再上锡，按 SOP/热风规范焊接“${topic}”这块板的元件，注意助焊剂通风与防烫。`,
        note: '交付物齐全 + 规范焊接',
        objective: '能产出符合厂家工艺约束的制造文件，并完成一次安全规范的焊接。',
        practice: '导出 Gerber 并对照厂家规则核查清单；焊一个测试点，记录温度/时间/是否通风。',
        checkpoint: '下单前发现最小线宽要求比你设的还严，应改设计还是换厂？依据是什么？',
      },
      {
        title: '首件点亮与安全复盘',
        body: `“${topic}”的最后一步最考验人：上电前用万用表量电源对地是否短路，限流电源从低电压小电流起测、逐级升到额定，测关键点电压、查异常发热，定位虚焊/反接/短路。把围绕“${topic}”踩过的坑连同"原理图→布局→布线→出板→焊接→点亮"整条链路一起归档成你的打板模板。`,
        note: '限流上电 + 关键点测量 + 归档',
        objective: '能用限流上电流程安全点亮首件，并按测量数据定位至少一类常见缺陷。',
        practice: '写一份首件调试记录：上电前电阻测得值、各关键点电压、发现的问题与修复动作。',
        checkpoint: '一上电某处就发烫、电压拉低，你先怀疑短路还是元件反接？用万用表怎么快速确认？',
      },
    ],
    quiz: pcbQuiz(lesson.courseName),
    studyPoints: pcbStudyPoints(lesson.courseName),
  };
}

export const PCB_CURATED_PLANS: Readonly<Record<string, LearningV2CuratedCoursePlan>> =
  Object.fromEntries(PCB_LESSONS.map((lesson) => {
    const track = PCB_TRACKS.find((item) => item.id === lesson.trackId)!;
    return [`pcb-design:${lesson.courseName}`, pcbPlan(track, lesson)];
  }));

const firstCourse = PCB_LESSONS[0];
const firstPlan = PCB_CURATED_PLANS[`pcb-design:${firstCourse.courseName}`];

export const PCB_SUBJECT: LearningV2Subject = {
  key: 'pcb-design',
  name: '打板',
  short: '打板',
  accent: '#1f6f5c',
  tint: '#e9f5f0',
  line: '用 KiCad 把想法画成能下单、能焊、能点亮的真实电路板：原理图、布局布线、出板焊接一路走通。',
  current: {
    stage: '从原理图到能用的板子',
    course: firstCourse.courseName,
    step: '原理图',
    progress: 0,
    minutes: firstCourse.minutes,
  },
  stats: [
    ['1', '实操主线'],
    [String(PCB_LESSONS.length), '系统课程'],
    ['5', '动手阶段'],
  ],
  tracks: PCB_TRACKS.map((track) => ({
    name: track.title,
    note: track.note,
    courses: PCB_LESSONS
      .filter((lesson) => lesson.trackId === track.id)
      .map((lesson) => ({ name: lesson.courseName, meta: `${lesson.minutes} 分钟` })),
  })),
  lesson: {
    labels: ['原理图', '布局', '布线', '出板', '点亮'],
    eyebrow: '动手实操 · 印刷电路板 · 从原理图到首件点亮',
    title: firstCourse.courseName,
    goal: firstPlan.plainLanguageGoal,
    minutes: firstCourse.minutes,
    steps: firstPlan.steps,
  },
  practice: {
    prompt: '关于原理图符号与 PCB 封装，正确的理解是？',
    options: [
      '符号负责电气连接、封装负责真实焊盘尺寸形状，两者都必须正确对应',
      '只要符号画对，封装错了无所谓',
      '符号和封装是同一个东西',
      '封装只在仿真时有意义',
    ],
    answer: 0,
    explanation: '符号=逻辑连接，封装=物理焊盘；封装错会导致焊不上或短路，必须与元件实物一致。',
    focus: '符号与封装双正确',
  },
  review: {
    due: 6,
    mastery: 0,
    items: [
      '符号↔封装对应',
      '退耦就近摆放',
      '线宽与载流',
      '地平面与回流',
      'DRC 清零',
      '首件限流上电',
    ],
  },
  coach: {
    opening: '先告诉我你要做什么板：几层、有没有贴片、打算自己焊还是找 SMT、手边有什么工具（烙铁/热风/限流电源）。我带你从原理图一路走到首件点亮，每一步都有检查项，不让你带着隐患下单。',
    prompts: [
      '这颗芯片该配什么封装、退耦电容放多大放哪里',
      '电源线要多宽才带得动我的电流',
      'KiCad 的 DRC 报间距违例我该改哪里',
      '板子回来了第一次上电怎么才安全',
    ],
  },
  book: {
    shelf: [
      'KiCad 打板实操手册',
      'PCB 布局布线与可制造性清单',
      '焊接与首件调试安全规程',
    ],
    title: 'KiCad 打板实操手册',
    unit: '原理图、可制造布局布线与首件点亮',
    kind: '动手实操',
    original: 'Design for manufacture, then light it up safely.',
    translation: '先按可制造来设计、再安全点亮——这是把"画得出"变成"用得起来"的打板纪律。',
    notes: [
      { term: '封装（Footprint）', text: '元件在 PCB 上的真实焊盘与外形，必须与实物一致，否则要么焊不上要么短路。' },
      { term: 'DRC', text: '设计规则检查，按制板厂最小线宽/间距/钻孔能力校验，是下单前的必过关卡。' },
      { term: '退耦电容', text: '紧贴芯片电源脚放置的小电容，为高频就近供能、抑制电源噪声。' },
    ],
    annotation: '打板的核心是把电气正确、物理可焊、可制造三者同时满足：ERC/DRC 清零、退耦就近、线宽足够、地平面完整，再用限流上电安全点亮首件并归档流程。',
    source: 'KiCad 官网与官方文档、SparkFun 教程库、JLCPCB 制板工艺参数等公开资料。',
  },
  studio: {
    type: 'PCB 设计与首件调试台',
    title: '从原理图到首件点亮的可复现流程',
    task: '用 KiCad 完成原理图与封装、按载流与回流布局布线并过 DRC、导出符合厂家约束的 Gerber，再按安全流程焊接并限流点亮首件。',
    steps: ['原理图ERC', '布局', '布线DRC', '出板Gerber', '焊接', '限流点亮'],
    output: '一份打板交付与调试记录：封装对应、DRC 报告、制造文件、关键点电压与首件问题',
    boundary: '只设计/焊接自有或合规电路；遵守厂家工艺约束与焊接安全（通风、防烫、上电前查短路）。',
    features: ['KiCad 原理图', '封装匹配', '退耦布局', '线宽载流', 'DRC 清零', 'Gerber 出板', '首件限流上电'],
  },
};
