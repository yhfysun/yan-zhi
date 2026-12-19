import type { ProgrammingCourseSeed } from '../shared.js';

const P = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · 嵌入式系统、开发板与工具链';

const SRC = [
  'Espressif ESP32-S3 Technical Reference Manual. https://www.espressif.com/en/support/document-downloads',
  'Arduino CLI Documentation. https://docs.arduino.cc/arduino-cli',
  'FreeRTOS Documentation. https://www.freertos.org/',
  'GNU Arm Embedded Toolchain. https://developer.arm.com/tools-and-software/open-source-software/developer-tools/gnu-toolchain',
];

/**
 * 嵌入式开发 · 模块1「嵌入式系统、开发板与工具链」的手写教案。
 * 四门课（工具链/内存ABI/系统接口调试/性能安全交付）正文各不相同，避免跨课重复句与语义片段。
 */
export const HANDWRITTEN_EMBEDDED_M1_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 34,
    prerequisite: '会基本 C 语法与命令行；准备一块 ESP32-S3 或同类开发板、一根数据线，以及能联网安装工具链的电脑。',
    goal: '装好交叉工具链与烧录器，点亮第一颗 LED，并说清从源码到烧进 Flash 的每一步发生了什么。',
    guidedPractice: '用 arduino-cli 或 idf.py 建工程、选对开发板与芯片 target、编译出 .bin/.elf、烧录并观察串口输出，记录工具版本与第一次成功日志。',
    independentPractice: '换一块不同型号开发板（如 STM32 或另一 ESP32 变体），从零搭出同样的点灯工程，交付可复现的编译烧录命令与串口截图。',
    commonErrors: [
      '把主机 gcc 当成编译器直接用，产出 x86 代码无法在 MCU 上运行。',
      '选错开发板 target 或 Flash 基址，导致烧录成功却不起振。',
      '没装 USB 串口驱动或选错 COM/tty 口，误判为程序没跑。',
    ],
    sourceRefs: SRC,
    steps: [
      ['装对交叉工具链并验证 target', '在主机上装 GNU Arm 或 ESP-IDF 工具链，用 `arm-none-eabi-gcc --version`/`idf.py --version` 确认；关键是产物必须是目标 MCU 架构的机器码，而不是主机的 x86。跑一次 `file build/app.elf` 看架构字段，确认交叉编译生效。', '产物架构必须是目标 MCU'],
      ['建工程并选对芯片型号', '用 arduino-cli board attach 或 idf.py set-target esp32s3 指定芯片，让链接脚本按该芯片的 Flash/RAM 布局生成镜像；选错型号会让中断向量表和外设基址全部错位，程序根本起不来。', 'target 决定存储与外设布局'],
      ['点灯：最小可观测输出', '写一段 GPIO 翻转 LED 的主循环，编译、烧录后观察 LED 是否按预期闪烁。第一次成功要同时留下三样证据：串口打印的启动信息、LED 实际闪烁、烧录工具返回的成功状态。', '三样证据同时成立才算跑通'],
      ['记录版本与可复现命令', '把工具链版本、板型、编译命令、烧录命令、串口波特率抄进 README；换一台电脑应能照此复现同一次点灯。可复现是后续一切调试的前提。', '可复现优先于一切调参'],
      ['排错：能连不能闪', '若烧录成功但 LED 不亮，依次查：LED 接的是哪个 GPIO（很多板载 LED 不是 pin13）、是否需先使能该 GPIO 时钟、BOOT/EN 按键时序、供电是否够。用万用表量该引脚电平，而不是盲目重烧。', '先量硬件再怀疑软件'],
    ],
  },
  {
    name: `${P}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，能稳定编译烧录；理解变量、数组、指针的基本概念。',
    goal: '看懂 map 文件里各段占用，理解 .data/.bss/.text 在 Flash 与 RAM 的分布，以及启动代码如何初始化 C 运行时。',
    guidedPractice: '编译后打开 .map 文件，找出 .text/.rodata/.data/.bss 各自大小与起始地址，对照启动汇编里"拷贝 .data、清零 .bss、设栈顶"的片段，说清为什么 .bss 不占镜像。',
    independentPractice: '故意加一个大的全局数组与一个 const 大表，重新编译，记录 .bss 与 .rodata 的变化，并解释哪个吃 RAM、哪个吃 Flash。',
    commonErrors: [
      '以为 .bss 会占固件文件大小，其实镜像只记长度、启动时才在 RAM 清零。',
      '把未初始化全局变量当成"一定是 0"却忘了启动代码没跑（如从错误入口进入）。',
      '结构体对齐让 sizeof 远大于字段之和，据此算通信包长度导致越界。',
    ],
    sourceRefs: SRC,
    steps: [
      ['读 map 文件看段布局', '编译产物里的 .map 列出每个段(section)的大小与链接地址。定位 .text(代码)、.rodata(只读常量)落在 Flash，.data(有初值全局)在 RAM 运行、镜像里存初值，.bss(零初始化)只占 RAM。', '分清 Flash 占用与 RAM 占用'],
      ['理解 .data 的拷贝与 .bss 的清零', '启动代码(Reset_Handler 一类)先把 .data 初值从 Flash 拷到 RAM、再把 .bss 区间 memset 为 0，然后才跳 main。少了这步，全局变量就是随机值，程序行为不可预期。', 'C 运行时初始化先于 main'],
      ['栈顶与堆从哪来', '链接脚本设定初始栈顶(常指向 RAM 高端)与堆边界；RTOS 工程里每个任务还有独立栈。估算栈大小要看最深调用链加中断压栈，太小会在递归或中断里悄悄跑飞。', '栈大小按最深路径估算'],
      ['对齐、packed 与协议布局', 'MCU 访问按对齐更高效，编译器会插填充。跨机通信或寄存器映射要留意 ABI 对齐差异，必要时用显式序列化或 packed，但要清楚 packed 可能带来非对齐访问的性能/故障代价。', '对齐影响 sizeof 与协议解析'],
      ['用实验验证占用', '加一个 `static uint8_t buf[4096];`(进 .bss) 与一个 `const uint8_t tbl[4096]={...}`(进 .rodata)，重编译看 map：前者只涨 RAM、后者涨 Flash。用数据而非直觉确认内存去向。', '用 map 差异证实段归属'],
    ],
  },
  {
    name: `${P}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，能看懂段布局；备有串口终端，可选调试器(JTAG/SWD)。',
    goal: '会用串口日志、GDB 与 SWD 定位问题，理解 volatile、内存映射外设访问与 HardFault 的基本排查路径。',
    guidedPractice: '给点灯工程加串口日志与一个故意触发的空指针读，用 GDB 连 SWD 单步到崩溃处，观察 PC/LR，再用 map 反查该地址属于哪个函数。',
    independentPractice: '制造一次数组越界写坏相邻全局变量，用数据观察点(watchpoint)抓到是谁在写，写出定位过程。',
    commonErrors: [
      '在优化版上调试，变量被存进寄存器或消除，误以为程序算错。',
      '访问外设寄存器指针忘了 volatile，编译器把重复读优化掉，看起来"值不变"。',
      'HardFault 时不看异常栈帧里的 PC，瞎猜出错位置。',
    ],
    sourceRefs: SRC,
    steps: [
      ['串口日志作为第一双眼睛', '裸机没有显示器，早期调试靠 UART 打印。封装一个 log 函数带时间戳与级别，把关键分支、错误码打出来；注意日志本身要非阻塞或限流，别把实时路径拖垮。', '日志要非阻塞、可分级'],
      ['连上 SWD/JTAG 用 GDB 单步', 'openocd/probe-rs 把调试器接到 MCU，GDB 连上后可下断点、单步、看寄存器。第一次先验证能 halt/resume、能读 PC，确链路正常再排具体 bug。', '先验调试链路再排业务'],
      ['volatile 与内存映射外设', '外设寄存器是存储器映射地址，其值会被硬件改。指针必须 volatile，否则编译器可能把"读两次"优化成一次、或缓存到寄存器，导致轮询状态位永远读到旧值。', '寄存器指针必须 volatile'],
      ['看懂 HardFault 现场', 'Cortex-M 出错进 HardFault，异常帧里保存了 PC/LR/xPSR。在 handler 里把这些值打出来或从栈里取，对照 map/反汇编定位到出错指令，是崩溃排查的核心技能。', '从异常栈帧取 PC/LR 定位'],
      ['用观察点抓非法写', '怀疑某变量被踩，用 GDB watch 该地址，写发生时自动断下并给出调用栈。这比通读代码猜"谁改了它"高效得多，是定位内存破坏的利器。', '数据断点是定位破坏的利器'],
    ],
  },
  {
    name: `${P}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，能编译、调试、看段布局；本门把工程推向可交付。',
    goal: '会测关键路径耗时、守住供电与烧录安全、用双分区 OTA 防变砖，并交付可追溯、可复现的固件版本。',
    guidedPractice: '用 GPIO 翻转+逻辑分析仪或 DWT 周期计数测一段算法耗时，记录不同优化级(-O0/-O2)差异；再给工程加版本宏与构建信息，产出一个带 commit 号的固件。',
    independentPractice: '为工程设计一套 OTA 方案(双分区+校验+回滚)与验收清单，写清失败如何回退、如何确认新版本生效。',
    commonErrors: [
      '只看编译没警告就当性能达标，从不实测最坏执行时间与中断延迟。',
      'OTA 单分区、不校验不签名，一次升级中断就让设备彻底变砖。',
      '交付不带版本/构建信息，出问题无法对应到源码，也无法复现。',
    ],
    sourceRefs: SRC,
    steps: [
      ['实测而非臆断性能', '用 DWT->CYCCNT 周期计数或 GPIO 翻转配合逻辑分析仪量关键段耗时，得到最坏执行时间(WCET)；换 -O2 前后各测一次，用数据说话，而不是凭"应该够快"。', '用 WCET 而非直觉判性能'],
      ['供电、烧录与电气安全', '电机/射频负载会让电压跌落导致 MCU 复位，需去耦与独立供电评估；烧录口勿带电插拔，注意 ESD 与短路。硬件启动条件不稳，软件再对也没用。', '电源稳定是软件可靠的前提'],
      ['双分区 OTA 与回滚', '把 Flash 分 A/B 两 bank：新固件写备用分区，做 CRC/签名校验通过再切启动标志；上电自检失败自动回退旧分区。这是防"升级变砖"的标准做法。', '校验通过才切换、失败回退'],
      ['版本、可复现与可追溯', '固件内嵌版本号、git commit、构建时间与工具链版本，产物附校验值；发布记录能对应到源码，别人能按文档复现同一镜像，问题才可回溯。', '产物要能对应到源码'],
      ['交付验收清单', '按目标角色列验收：功能、边界输入、断网/断电恢复、日志与指标、回滚演练都留证据。验收看"能否复现、观测、排障、回滚"，不是"演示时没报错"。', '验收看证据不看演示'],
    ],
  },
];
