import type {
  LearningV2CuratedCoursePlan,
  LearningV2Practice,
  LearningV2Subject,
} from './v2-types.js';

/**
 * 手搓机器人（动手实操科目）：从一个会动的底盘，到会感知，再到能自主导航的完整链路。
 * 每门课都用真实器件（TB6612/L298N 电机驱动、编码器、IMU、雷达）与真实软件栈
 * （Arduino/ESP32、ROS 2、SLAM、Nav2）讲清楚"为什么这样做、怎么验证、边界在哪"，
 * 目标是让人真的能把一台机器人调起来，而不是背概念。
 * 安全红线贯穿全程：锂聚合物电池、急停、短路、激光/运动伤害，先讲断电与护栏再讲动手。
 */

export type RobotTrack = {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly story: string;
  readonly goal: string;
  readonly topics: readonly string[];
  readonly sources: readonly string[];
};

export type RobotLesson = {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly courseName: string;
  readonly minutes: number;
};

export const ROBOT_TRACKS: readonly RobotTrack[] = [
  {
    id: 'robot-move',
    title: '移动机器人 · 底盘、感知与自主',
    note: '从电机闭环到传感器融合，再到建图与导航的完整动手链路',
    story: '你把两个带减速箱的直流电机、一块 ESP32 和一个 TB6612 驱动板摆在桌上，接上电池后轮子却转得忽快忽慢、走直线还总画龙。真正的问题不在代码，而在"没有反馈"——你不知道轮子到底转了多少。把机器人做稳的第一步，是给它装上眼睛（编码器）和一套会自我纠正的闭环。',
    goal: '能独立搭出一台会动的差速机器人底盘，用编码器做速度闭环，并把控制、感知、规划用 ROS 2 串成能自主移动的系统。',
    topics: [
      '让底盘动起来：电机驱动与 PWM',
      '走得又直又稳：编码器与 PID 闭环',
      '从遥控到自主：传感器与 ROS 2 感知',
    ],
    sources: [
      'ROS 2 Humble 官方文档，节点、话题与工具链。https://docs.ros.org/en/humble/index.html',
      'ROS 项目主页与教程索引。https://www.ros.org/',
      'Arduino 官方参考，GPIO 与 analogWrite/PWM。https://docs.arduino.cc/',
      'ESP-IDF 官方文档，ESP32 外设与 PWM 控制器 LEDC。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'SparkFun 教程库，电机驱动与传感器接线实操。https://learn.sparkfun.com/tutorials',
    ],
  },
] as const;

export const ROBOT_LESSONS: readonly RobotLesson[] = ROBOT_TRACKS.flatMap(
  (track) => track.topics.map((title, index) => ({
    id: `rbt-${track.id}-${String(index + 1).padStart(2, '0')}`,
    trackId: track.id,
    title,
    courseName: title,
    minutes: 30 + index * 6,
  })),
);

function robotQuiz(courseName: string): readonly LearningV2Practice[] {
  switch (courseName) {
    case '让底盘动起来：电机驱动与 PWM':
      return [
        {
          prompt: '单片机 IO 口为什么不能直接接直流电机，而要经 TB6612/L298N 这类驱动板？',
          options: [
            'IO 口电流太小且电机启停反电动势会损坏芯片，驱动板提供电流放大与方向控制并做隔离',
            'IO 口输出的是模拟信号，电机只认数字信号',
            '驱动板只是用来让接线更整齐',
            '直连也能转，只是慢一点，没有风险',
          ],
          answer: 0,
          explanation: '电机需要远超单片机的电流，且制动反电动势会回灌损伤 MCU；驱动桥负责扩流、换向与保护，不是装饰。',
          focus: '驱动板的扩流与保护',
        },
        {
          prompt: '用 PWM 控制电机转速，改变的是下列哪一项？',
          options: [
            '占空比，即一个周期内通电时间的比例，从而改变平均电压',
            '电源的绝对电压值',
            '电机的磁极数量',
            'PWM 的频率一定越高越快',
          ],
          answer: 0,
          explanation: 'PWM 靠占空比调节加在电机上的平均电压来调速；频率影响的是纹波与噪音，并非越高越快。',
          focus: '占空比与平均电压',
        },
        {
          prompt: 'H 桥能"反转"电机的原理是？',
          options: [
            '通过切换四只开关导通不同对角，改变加载在电机两端的电流方向',
            '把电源正负极物理对调',
            '减小占空比到 0',
            '降低供电电压',
          ],
          answer: 0,
          explanation: 'H 桥用两组对角开关导通改变电流流经电机的方向实现正反转，无需物理改线。',
          focus: 'H 桥换向',
        },
        {
          prompt: '动手接线前对锂电池最该先做的一件事是？',
          options: [
            '确认电压匹配、接好急停/保险并远离短路，先断电再接线',
            '直接并联更多电池拉高电压看会不会更快',
            '把电池放在金属桌面上随便摆放',
            '忽略接线极性，反了再插回来',
          ],
          answer: 0,
          explanation: '锂电源短路电流极大、易起火，动手前先核对电压、装保护、保持断电与绝缘，是硬件第一课。',
          focus: '断电与短路防护',
        },
      ];
    case '走得又直又稳：编码器与 PID 闭环':
      return [
        {
          prompt: '开环 PWM 让两个电机"设成一样"却走不直，根本原因是？',
          options: [
            '没有反馈，摩擦/负载/电机个体差异导致实际转速偏离，必须用编码器闭环校正',
            '代码写得不够长',
            'PWM 频率一定太低',
            '电池没充满而已',
          ],
          answer: 0,
          explanation: '开环不测量输出，个体差异与扰动无法补偿；编码器测速形成闭环才能持续校正走直线。',
          focus: '闭环 vs 开环',
        },
        {
          prompt: 'PID 里"积分项 I"主要用来解决什么？',
          options: [
            '消除持续的稳态误差，但如果过强或积分饱和会让系统超调、震荡',
            '只响应误差变化率以抑制超调',
            '与误差无关，仅起放大作用',
            '让电机转速恒定不随负载变',
          ],
          answer: 0,
          explanation: 'I 累计误差消除静差；P 管当前误差、D 管变化率。I 过强会引起饱和与振荡，需限幅。',
          focus: '积分消静差与饱和',
        },
        {
          prompt: '判断 PID 整定方向，正确的观察方法是？',
          options: [
            '先只开 P 调到轻微震荡，再逐步加 D 抑制超调，最后用少量 I 消除静差，并记录响应曲线',
            '把 P、I、D 都设成同一个大数碰运气',
            '只看电机发烫程度',
            '调好后无需复测',
          ],
          answer: 0,
          explanation: '标准整定顺序 P→D→I 并用响应曲线验证（上升时间、超调、稳态误差），一次只改一个增益。',
          focus: 'P-D-I 整定顺序',
        },
        {
          prompt: '编码器每圈脉冲数已知，想算出实际轮速，还需要测量什么？',
          options: [
            '单位时间内累计的脉冲数（结合采样周期换算为转速/线速度）',
            'PWM 占空比即可',
            '电池电压',
            'MCU 主频',
          ],
          answer: 0,
          explanation: '测速=在固定采样窗口计数脉冲，再除以窗口时间得频率；占空比、电压只是输入不是反馈。',
          focus: '测速=计数/时间窗',
        },
      ];
    case '从遥控到自主：传感器与 ROS 2 感知':
      return [
        {
          prompt: 'ROS 2 里"话题（topic）"与"服务（service）"的核心区别是？',
          options: [
            '话题是异步、多对多的数据流（如持续发布里程计）；服务是请求-应答式的一次性调用',
            '两者完全一样只是写法不同',
            '服务用于高频传感器流，话题只用于一次性请求',
            '话题只能有一个发布者',
          ],
          answer: 0,
          explanation: 'topic 适合连续广播的状态流（IMU、雷达、odom），service 适合"做完一次、给我结果"的操作；多对多是 topic 特性。',
          focus: 'topic vs service',
        },
        {
          prompt: '一台差速移动机器人要"知道自己在地图里的位置"，通常需要？',
          options: [
            '把里程计（推算）与激光/视觉感知（校正）融合，配合建图与定位算法，如 SLAM',
            '只看电机编码器就足够精确',
            '只需要摄像头不需要里程计',
            '固定写死坐标即可',
          ],
          answer: 0,
          explanation: '里程计会累积漂移，必须用外部感知（LiDAR/视觉）做校正；SLAM 同时估计地图与位姿。',
          focus: '里程计漂移需外部校正',
        },
        {
          prompt: '调试一台跑 ROS 2 的机器人，最先用来"看数据流有没有来"的命令是？',
          options: [
            '用 ros2 topic list / echo 查看并打印某个话题的实时消息',
            '直接 rm -rf 工作区重来',
            '关掉所有节点看是否安静',
            '只重启电脑',
          ],
          answer: 0,
          explanation: 'ros2 topic list/echo 是确认节点在跑、数据在发布的基本手段，能快速定位"是没发还是没收"。',
          focus: 'ros2 topic echo 排障',
        },
        {
          prompt: '把"遥控摇杆"升级成"自主导航"，最小可用路径通常是？',
          options: [
            '先建好地图→再启用定位→最后让导航栈按目标点规划路径并避障',
            '一上来就全自主不验证',
            '只要有地图不用定位',
            '让机器人随机走再慢慢学会',
          ],
          answer: 0,
          explanation: '自主导航的经典顺序是先建图、再定位、再规划避障（如 SLAM + Nav2），每步单独验证再串联。',
          focus: '建图→定位→导航',
        },
      ];
    default:
      return [];
  }
}

function robotStudyPoints(courseName: string): readonly { label: '重点' | '必背' | '易错' | '考点'; text: string; stepIndex: number }[] {
  switch (courseName) {
    case '让底盘动起来：电机驱动与 PWM':
      return [
        { label: '必背', text: '单片机只给 PWM 与方向信号，电流交给 H 桥驱动板；PWM 改的是占空比即平均电压，不是供电电压。', stepIndex: 1 },
        { label: '重点', text: 'H 桥通过对角导通改变电流方向实现正反转，同时承担扩流与隔离保护。', stepIndex: 1 },
        { label: '易错', text: '上电前必须断电接线、量电源对地不短路、备好急停，锂电池短路会瞬间起火。', stepIndex: 0 },
      ];
    case '走得又直又稳：编码器与 PID 闭环':
      return [
        { label: '必背', text: '测速＝在固定采样窗口内数脉冲再除以窗口时间；没有反馈的开环无法应对摩擦与扰动。', stepIndex: 2 },
        { label: '重点', text: 'PID 整定顺序是 P→D→I：先加 P 到轻震再退，加 D 压超调，少量 I 消稳态误差。', stepIndex: 2 },
        { label: '考点', text: '积分项过强或积分饱和会引起超调与震荡，需要限幅。', stepIndex: 2 },
      ];
    case '从遥控到自主：传感器与 ROS 2 感知':
      return [
        { label: '必背', text: 'ROS 2 里 topic 是持续的状态流（雷达、里程计），service 是一次请求一次应答，二者用途不同。', stepIndex: 3 },
        { label: '重点', text: '里程计会累积漂移，必须用激光/视觉做外部校正，SLAM 同时估计地图与位姿。', stepIndex: 3 },
        { label: '考点', text: '自主导航的经典顺序是先建图、再定位、再规划避障，每步单独验证再串联。', stepIndex: 3 },
      ];
    default:
      return [];
  }
}

function robotPlan(
  track: RobotTrack,
  lesson: RobotLesson,
): LearningV2CuratedCoursePlan {
  const topic = lesson.title;
  const prevLesson = ROBOT_LESSONS[ROBOT_LESSONS.findIndex((item) => item.id === lesson.id) - 1];
  return {
    contentStatus: 'reviewed',
    prerequisite: prevLesson
      ? `先完成上一课“${prevLesson.courseName}”，保留你的接线照片、代码版本和实测记录。`
      : '无需机器人经验；需要一台能刷 Arduino/ESP32 的开发板、直流减速电机×2、电机驱动板、电池和万用表。',
    plainLanguageGoal: `学完“${topic}”后，你能亲手完成对应的接线或配置、跑出一段可观测的结果，并用一个量化指标说明它是否达标，而不是停在"照着接了但不知道对不对"。`,
    guidedPractice: `跟着做“${topic}”：先按文档完成一次最小可运行配置并记录现象，再只改一个参数（如 PWM 占空比、P 增益或话题采样率）复测，对比前后差异并写下结论。`,
    independentPractice: `换一个电机型号、传感器或场景，独立重做“${topic}”；产出一页可复现清单（器件型号、引脚、命令、预期与实际、安全注意），断电与保护步骤必须写在最前面。`,
    commonErrors: [
      `做“${topic}”时一次改动好几个变量（增益+接线+供电），出问题无法归因。`,
      '不接万用表/示波器确认信号，靠"感觉像对了"就上电，遇到短路或反灌。',
      '把电池和金属工具混放、带电插拔，忽视急停与保险。',
    ],
    sourceRefs: [
      ...track.sources,
      '本实操只针对自有机电设备与开放软件栈；不鼓励在公共/载人环境测试高速或大功率运动。',
    ],
    steps: [
      {
        title: '先立安全与供电边界',
        body: `“${topic}”第一步先立安全：核对电池电压与各器件额定是否匹配、装好保险或电子急停、把金属工具与锂电池分区存放、整段接线在断电状态下完成再上电。之所以把这条放在最前，是因为在“${topic}”里锂聚合物电池一旦被短路可在瞬间发热起火，断电接线不是可选项而是这门课的固定动作。`,
        note: '断电接线、电压匹配、急停与绝缘先行',
        objective: `能说清“${topic}”会用到的电源/器件的额定范围，并写出至少三条必须断电或停止操作的红线。`,
        practice: '用万用表实测电池空载电压并记录，画出电源→驱动→电机的供电路径草图，标出保险/急停位置。',
        checkpoint: '如果电池正负被螺丝刀同时碰触会发生什么？你的电路里哪一处能在起火前切断它？',
      },
      {
        title: '搭最小可运行链路',
        body: `把“${topic}”跑到第一次可观测输出：按“${topic}”的目标接好驱动板与 MCU、写一段最小固件（给定占空比让电机转，或发布一个 ROS 2 话题）。在“${topic}”这一步，关键是把输入指令与实际现象同时记成基准，后面所有调参都相对它比较。`,
        note: '先跑通再接着调，留下基准',
        objective: '能在自有机电环境下跑通一条最小链路（电机转动或话题出现）并记录输入与观测到的输出。',
        practice: '写一段最小控制代码或启动一个节点，记录：引脚映射、给定值、实测现象；截图或抄一条日志作为基准。',
        checkpoint: '你的"能跑"是指电机动了、还是能按指令稳定动？这两者差在哪里？',
      },
      {
        title: '加反馈并量化',
        body: `给“${topic}”装上闭环与度量：接入编码器或传感器读数，把误差算出来并用 P-D-I 逐步整定；在“${topic}”的 ROS 侧用 ros2 topic echo 确认数据持续、按预期频率到达。判断“${topic}”好坏只认数字（转速误差、响应曲线、话题 Hz），而不是"看着挺稳"。`,
        note: '以误差与频率等指标判优',
        objective: `能为“${topic}”引入一路反馈读数，并用一个量化指标说明闭环后比开环好在哪。`,
        practice: '记录同一目标下开环与闭环的各 3 次实测值，算出误差与波动；若用 ROS，记录关键话题的发布频率。',
        checkpoint: '加上 I 项后如果开始来回抖动，说明哪个增益过强？你如何用一次实验证实？',
      },
      {
        title: '从单点到系统串联',
        body: `把“${topic}”放进更大的链路：控制、感知、规划在“${topic}”里各自独立验证通过后，再用 ROS 2 的话题/服务把它们接起来（建图→定位→导航）。做“${topic}”时先小范围、低速、有人看管地测，逐步提高自主程度，而不是一步到位无人值守。`,
        note: '模块先各自验证再串联',
        objective: '能把两个以上子系统串成一条可运行的数据流，并说清它们之间是靠话题还是服务耦合。',
        practice: '画一张节点/话题连接图，启动后逐条 echo 验证；描述一次"目标点→路径→执行→避障"的完整数据流。',
        checkpoint: '如果感知数据比规划更新慢，系统会出现什么现象？你打算加缓冲还是降频？',
      },
      {
        title: '复盘、迁移与安全归档',
        body: `复盘“${topic}”：区分哪些结论是你亲手测出的、哪些只是教程断言；把“${topic}”这一课涉及到的"供电—最小链路—闭环—系统串联—度量"整理成你以后做任何机电项目的通用套路。器件参数、命令、踩过的坑与安全注意都写进“${topic}”自己的可复现清单，下次直接复用。`,
        note: '沉淀成可复用的机电流程',
        objective: '能向他人复述本课闭环链路的关键步骤、验证指标与安全边界。',
        practice: '提交一页复盘：一条可复现链路、一个前后对比指标、一条安全红线、一个仍需查证的问题。',
        checkpoint: '把这套流程从差速小车换成机械臂，哪几步可复用、哪几步（如坐标变换、力控）必须重做？',
      },
    ],
    quiz: robotQuiz(lesson.courseName),
    studyPoints: robotStudyPoints(lesson.courseName),
  };
}

export const ROBOT_CURATED_PLANS: Readonly<Record<string, LearningV2CuratedCoursePlan>> =
  Object.fromEntries(ROBOT_LESSONS.map((lesson) => {
    const track = ROBOT_TRACKS.find((item) => item.id === lesson.trackId)!;
    return [`handbuild-robot:${lesson.courseName}`, robotPlan(track, lesson)];
  }));

const firstCourse = ROBOT_LESSONS[0];
const firstPlan = ROBOT_CURATED_PLANS[`handbuild-robot:${firstCourse.courseName}`];

export const ROBOT_SUBJECT: LearningV2Subject = {
  key: 'handbuild-robot',
  name: '手搓机器人',
  short: '手搓机器人',
  accent: '#7a4b1e',
  tint: '#f7efe6',
  line: '从轮子到自主：把底盘、传感器与 ROS 2 一步步调成一台真会动、会看、会规划路径的机器人。',
  current: {
    stage: '移动机器人 · 底盘、感知与自主',
    course: firstCourse.courseName,
    step: '安全供电',
    progress: 0,
    minutes: firstCourse.minutes,
  },
  stats: [
    ['1', '实操主线'],
    [String(ROBOT_LESSONS.length), '系统课程'],
    ['5', '动手阶段'],
  ],
  tracks: ROBOT_TRACKS.map((track) => ({
    name: track.title,
    note: track.note,
    courses: ROBOT_LESSONS
      .filter((lesson) => lesson.trackId === track.id)
      .map((lesson) => ({ name: lesson.courseName, meta: `${lesson.minutes} 分钟` })),
  })),
  lesson: {
    labels: ['安全', '最小链路', '闭环', '串联', '复盘'],
    eyebrow: '动手实操 · 移动机器人 · 从底盘到自主',
    title: firstCourse.courseName,
    goal: firstPlan.plainLanguageGoal,
    minutes: firstCourse.minutes,
    steps: firstPlan.steps,
  },
  practice: {
    prompt: '单片机 IO 口要驱动一个直流减速电机，正确的做法是？',
    options: [
      '经 TB6612/L298N 驱动板供电与换向，MCU 只给 PWM 与方向信号',
      '把电机两根线直接插进 IO 口',
      '用面包板跳线多并联几根凑电流',
      '提高 IO 输出电压即可直驱',
    ],
    answer: 0,
    explanation: 'MCU 信号电流太小、反电动势会伤芯片，必须经驱动桥扩流、换向与隔离；IO 只提供控制信号。',
    focus: '信号与功率分离',
  },
  review: {
    due: 6,
    mastery: 0,
    items: [
      '供电与急停红线',
      'H 桥与 PWM 调速',
      '编码器测速',
      'PID 整定顺序',
      'ROS 话题与服务',
      '建图定位导航',
    ],
  },
  coach: {
    opening: '先说你的平台和器件：用什么板子（Arduino/ESP32/树莓派）、几个电机、有没有编码器或雷达、电源多大。我按你的实物一步步带你接、带调，每步都要你测一个数出来，不让你停在"接了但没把握"。',
    prompts: [
      '我的小车走不直，是不是该上编码器闭环',
      'TB6612 怎么接 ESP32 的 PWM 和方向脚',
      '用 ros2 topic echo 怎么看雷达数据到了没',
      '差速小车从建图到自主导航的先后顺序',
    ],
  },
  book: {
    shelf: [
      '移动机器人动手实操手册',
      'Modern Robotics 公开讲义选读',
      'ROS 2 与机电联调清单',
    ],
    title: '移动机器人动手实操手册',
    unit: '供电、驱动、闭环感知与自主规划',
    kind: '动手实操',
    original: 'Measure, close the loop, then move on.',
    translation: '先测量、再闭环、后才谈自主——这是把一台机器人从"能动"调到"可靠"的核心纪律。',
    notes: [
      { term: '闭环控制', text: '用传感器把实际输出测回来和目标比较，再算校正量；没有反馈的开环无法应对摩擦与扰动。' },
      { term: 'H 桥', text: '四开关电桥，通过对角导通改变电流方向，实现电机正反转与制动。' },
      { term: 'SLAM', text: '同时定位与建图：机器人一边估计自己在地图哪、一边把未知环境画成地图。' },
    ],
    annotation: '手搓机器人的关键是"可观测"：每一步都要有反馈数据（编码器、雷达、日志）来判断对错，并始终把电池安全、急停和断电接线当作不可跳过的第一动作。',
    source: 'ROS 2 官方文档、Arduino/ESP-IDF 官方文档、SparkFun 教程库；ArduPilot 与 PX4 开源飞控文档。',
  },
  studio: {
    type: '机器人机电联调台',
    title: '从底盘到自主的可复现链路',
    task: '在自有机电环境下完成供电与急停、最小驱动链路、编码器闭环、传感器接入与 ROS 2 数据流串联，并以指标验收。',
    steps: ['供电安全', '最小驱动', '闭环整定', '传感接入', '系统串联', '指标复盘'],
    output: '一份可复现清单：器件型号、引脚、命令、实测与预期对比、安全注意',
    boundary: '只在自有、可控、有人看管环境测试运动；不在载人/公共空间跑高速或大功率，遵守电池与激光安全。',
    features: ['电池与急停', 'H 桥 PWM 调速', '编码器测速', 'PID 整定', 'ROS 话题与服务', '建图与导航'],
  },
};
