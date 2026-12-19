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

const P2 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · C 语言、内存、寄存器与 GPIO';

/** 模块2「C 语言、内存、寄存器与 GPIO」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M2_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P2}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已能编译烧录点灯工程；本模块聚焦 C 语言与寄存器级 GPIO 控制。',
    goal: '用 C 直接操作 GPIO 寄存器点灯，理解指针、volatile 与存储器映射如何落到具体地址。',
    guidedPractice: '查芯片手册找到某 GPIO 的输出数据寄存器地址与位定义，写 `*(volatile uint32_t *)addr |= (1U<<n)` 翻转引脚，与 HAL 库写法对照。',
    independentPractice: '不查现成例程，仅凭手册为一个新引脚写初始化+翻转，说明每个寄存器位的作用。',
    commonErrors: [
      '忘了先使能该 GPIO 外设时钟，寄存器写了也不生效。',
      '用普通指针而非 volatile，编译器把重复读优化掉。',
      '把 |= 写成 =，误清零了同一端口其他引脚。',
    ],
    sourceRefs: [
      'Espressif ESP32-S3 Technical Reference Manual. https://www.espressif.com/en/support/document-downloads',
      'ARM Cortex-M Devices Firmware(寄存器访问惯例). https://developer.arm.com/documentation',
    ],
    steps: [
      ['从手册定位寄存器地址', '外设寄存器在存储器映射里有固定基址加偏移。先在数据手册找到该 GPIO 的基址、方向/输出/输入寄存器偏移与位含义，把"要点第几号引脚"翻译成"改哪个地址的哪一位"。', '地址=基址+偏移+位'],
      ['用 volatile 指针读写寄存器', '把地址转成 `volatile uint32_t *` 再读写，确保每次访问都真正打到硬件。volatile 不保证原子，只保证不被优化，这是寄存器操作的第一步。', 'volatile 管可见性不管原子'],
      ['置位/清位只动目标引脚', '置位用 `REG |= (1U<<n)`、清位用 `REG &= ~(1U<<n)`，都是读改写，保留同端口其他位；千万别用 `=` 直接赋值把别的引脚一起改掉。', '读改写保留其他位'],
      ['先开时钟再操作外设', '多数 MCU 外设时钟默认关闭，需先置位 RCC/系统时钟寄存器使能该 GPIO 模块，否则寄存器写入无效。这是"配了却没反应"的头号原因。', '外设时钟必须先使能'],
      ['与 HAL 写法对照理解', '同一件事 HAL 的 `digitalWrite` 底层就是这些寄存器操作。先手写寄存器理解机制，再回到 HAL 提高生产力，知道抽象层替你做了什么。', '先懂底层再用抽象'],
    ],
  },
  {
    name: `${P2}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，能读写 GPIO 寄存器。',
    goal: '理解指针与数组、结构体在内存中的真实布局，以及 const、volatile、对齐在嵌入式下的含义与陷阱。',
    guidedPractice: '写一个含 char 与 uint32_t 的结构体，打印 sizeof 与各成员 offsetof，解释填充；再把它映射到一段缓冲区观察字节序。',
    independentPractice: '设计一个通信帧结构体，用显式打包函数而非直接 memcpy 结构体，说明为何跨机传输不能依赖结构体内存布局。',
    commonErrors: [
      '直接把含对齐填充的结构体 memcpy 到对端解析，因字节序/填充不同而错乱。',
      '以为指针加减与字节数等价，忽略 sizeof 元素导致越界。',
      '把 const 指针指向的寄存器区当只读，忘了 volatile 才管硬件可见性。',
    ],
    sourceRefs: [
      'C 标准与嵌入式内存模型参考。https://en.cppreference.com/w/c',
      'GNU Arm Embedded Toolchain。https://developer.arm.com/tools-and-software/open-source-software/developer-tools/gnu-toolchain',
    ],
    steps: [
      ['指针即地址，算术按元素', '指针保存内存地址，`p+1` 前进的是 sizeof(*p) 字节而非 1 字节。数组名退化为指针后丢失长度信息，越界全靠自律，这是嵌入式常见的踩雷点。', '指针算术按元素宽度'],
      ['结构体布局与填充', '编译器为满足对齐在成员间插 padding，sizeof 常大于字段之和。用 offsetof 实测，理解为何协议解析要显式序列化而非照搬内存布局。', '对齐导致 sizeof 变大'],
      ['const 与 volatile 各司其职', 'const 约束"程序不改"，volatile 约束"编译器别缓存/优化掉"。操作硬件寄存器要 volatile；把配置表放 Flash 用 const；两者语义正交，别混用。', 'const 与 volatile 正交'],
      ['字节序与对齐访问陷阱', '多字节整数在小端/大端机器上字节顺序不同，跨设备通信要约定线上格式。某些架构禁止非对齐访问，直接强转会触发 HardFault。', '线上格式要显式约定'],
      ['用实验看清内存', '打印变量地址、sizeof、成员偏移，并故意越界写观察相邻变量变化。用可见证据建立对内存布局的直觉，比背规则可靠。', '用证据建立内存直觉'],
    ],
  },
  {
    name: `${P2}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"；备有万用表或逻辑分析仪更佳。',
    goal: '会用最小实验验证 GPIO 配置是否生效，定位"配了寄存器却没反应"的常见根因。',
    guidedPractice: '写一个引脚翻转循环，用逻辑分析仪量频率是否与代码一致；若不符，逐步排查时钟分频、引脚复用与寄存器位。',
    independentPractice: '给一个"外部中断不触发"的现象列出至少三种可能根因，并各设计一个能证伪/证实的最小实验。',
    commonErrors: [
      '引脚被复用为其他外设(如 UART)却当普通 GPIO 用，配置无效。',
      '中断优先级或 NVIC 未使能，边沿来了也不进 ISR。',
      '没消抖就把机械按键抖动当成多次有效触发。',
    ],
    sourceRefs: [
      'Espressif ESP32-S3 Technical Reference Manual. https://www.espressif.com/en/support/document-downloads',
      'ARM Cortex-M 中断与 NVIC 参考。https://developer.arm.com/documentation',
    ],
    steps: [
      ['先确认引脚未被复用', '很多引脚上电默认是下载口或外设功能。用 GPIO 前要先切到 GPIO 模式并解除复用，否则你写的寄存器位根本不是控制该引脚。', '先解除引脚复用'],
      ['用仪器看真实波形', '代码说"翻转"不代表引脚真的按预期频率翻转。逻辑分析仪量实际波形，对比理论值，能立刻暴露时钟分频、寄存器位或复用配置错误。', '以实测波形为准'],
      ['中断不来的分层排查', '外部中断要同时满足：引脚配置为中断模式、NVIC 对应 IRQ 使能、优先级允许、边沿/电平触发设置正确、且中断标志被清除。逐层核对，别只改一处。', '中断需逐层核对'],
      ['按键抖动与去抖', '机械按键闭合会抖动数毫秒，直接读会误判多次。用硬件 RC 或软件延时/状态机去抖，并区分"按下事件"与"按住电平"。', '区分事件与电平'],
      ['把现象写成可复现用例', '定位接口问题时，固定输入、记录预期与实际、只改一个变量复测。把"有时好有时坏"变成可稳定复现的最小用例，才谈得上修对。', '先稳定复现再修'],
    ],
  },
  {
    name: `${P2}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门；本门把 GPIO/寄存器用法推向可靠交付。',
    goal: '理解寄存器读改写的原子性与并发风险，安全地封装外设驱动，并对功耗与时序做基本把关。',
    guidedPractice: '把散落的寄存器魔数封装成具名内联函数(如 led_on/led_off)，在中断与主循环共享一个标志变量，用 volatile+临界区保护读改写。',
    independentPractice: '为一个外设写最小驱动头(初始化/读/写/中断回调)，说明哪些操作需关中断或原子化，以及为何。',
    commonErrors: [
      '主循环和 ISR 同时 `REG |= x` 这种读改写不加保护，被中断打断产生丢失更新。',
      '在 ISR 里做长延时或阻塞，破坏实时响应。',
      '把驱动寄存器地址硬编码散落各处，换芯片全线崩且难审计。',
    ],
    sourceRefs: [
      'FreeRTOS 中断与临界区约定。https://www.freertos.org/',
      'Espressif ESP32-S3 Technical Reference Manual. https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['读改写要防中断打断', '`REG |= (1<<n)` 是"读-改-写"三步，若中途被更高优先级中断改了同一寄存器，更新会丢失。共享寄存器要临界区保护或用原子置位/清位寄存器(如 BSRR)。', 'RMW 需临界区或原子位'],
      ['驱动封装集中魔数', '把引脚号、基址、位定义收进一个驱动模块的具名接口，业务只调 led_on()。换芯片只改一处，也便于审查与移植，避免魔数散落。', '具名接口替代魔数'],
      ['ISR 保持短小可重入', '中断里只做最小标记或搬运，把耗时活交给主循环/低优先级任务。绝不在 ISR 里阻塞、malloc 或调用不可重入函数。', 'ISR 快进快出'],
      ['功耗与时序把关', '电池设备要评估待机电流，未用外设及时关时钟或进低功耗模式；同时保证关键控制路径的最坏时延满足实时要求，二者常需权衡。', '功耗与实时性权衡'],
      ['交付前做失效注入', '故意制造掉电、传感器断线、非法输入，验证驱动不会卡死或误动作，并把结果写进验收记录。可靠性来自主动注入故障，而非一切正常的演示。', '注入故障验可靠性'],
    ],
  },
];

const P5 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · 串口协议、帧结构与校验';

/** 模块5「串口协议、帧结构与校验」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M5_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P5}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 34,
    prerequisite: '已完成 UART 基础收发；本模块设计可靠的应用层串口协议。',
    goal: '定义一帧带帧头、长度、序号与校验的串口协议，并实现能抗丢字节、抗错位的接收状态机。',
    guidedPractice: '设计帧格式(帧头+长度+命令+载荷+CRC)，写一个逐字节状态机解析，喂入正常帧、缺字节帧、含噪声帧，验证只接受合法帧。',
    independentPractice: '给协议加序号与重传，模拟丢一帧后收发双方如何恢复同步，写出状态迁移。',
    commonErrors: [
      '没有帧头/长度校验，噪声里出现巧合字节就误判为有效帧。',
      '接收状态机无超时，半包后永久等待导致后续帧全丢。',
      '长度字段不校验上限，被超大值撑爆缓冲。',
    ],
    sourceRefs: [
      'SparkFun 通信协议教程。https://learn.sparkfun.com/tutorials',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['先定字段再写代码', '协议设计先敲定帧头、长度域、命令、载荷、校验、结束，并规定字节序与转义规则。字段清晰，收发双方才有共同契约。', '字段与顺序先约定'],
      ['用状态机逐字节解析', '接收按"找帧头→读长度→收载荷→验校验"的状态迁移，任何一步不合法就丢弃并回到找帧头，能从错位/噪声中重新同步。', '状态机抗错位'],
      ['长度与校验双保险', '长度字段必须与缓冲上限比较，载荷再算 CRC。只靠其一都不够：长度防溢出、校验防错误数据被采信。', '长度防溢出+CRC防错'],
      ['加超时防半包卡死', '收到帧头却迟迟等不到完整帧时，状态机要超时复位，否则一次丢包会让解析器永久卡在中间态、后续全废。', '半包要能超时复位'],
      ['用坏样本测鲁棒', '主动喂入截断、重复、含噪声、超长等坏帧，确认解析器只接受合法帧且能恢复同步。协议健壮性靠坏样本测出来。', '坏帧样本验证'],
    ],
  },
  {
    name: `${P5}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成"工具链与第一个程序"，有可用帧格式。',
    goal: '理解协议解析在内存中的缓冲复用、零拷贝与校验计算，避免解析过程本身的性能与正确性陷阱。',
    guidedPractice: '把接收缓冲做成环形队列，解析时尽量就地读取避免多次拷贝；对载荷算 CRC 时注意只算有效字节范围。',
    independentPractice: '为一个高吞吐串口链路设计"收-解析-分发"的缓冲策略，说明背压(缓冲满)时如何丢弃或反压。',
    commonErrors: [
      '每收一帧就 malloc 一块缓冲，碎片化且易泄漏。',
      'CRC 计算范围算错(含/不含某字段)，两端不一致永远校验失败。',
      '环形缓冲满时既不覆盖也不丢弃，导致数据错乱或阻塞。',
    ],
    sourceRefs: [
      'C 标准与嵌入式内存模型参考。https://en.cppreference.com/w/c',
      'SparkFun 通信协议教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['固定缓冲避免动态分配', '嵌入式里用静态/预分配环形缓冲收发，避免频繁 malloc 造成碎片与不确定性。缓冲大小按最大帧与吞吐估算。', '预分配环形缓冲'],
      ['尽量零拷贝解析', '解析时以指针/偏移就地读取字段，减少把整帧再拷一遍。但要注意缓冲会被覆写，需及时消费或复制关键载荷。', '就地解析少拷贝'],
      ['CRC 范围两端对齐', '校验算法与覆盖范围(哪些字节参与、初始值、多项式)必须收发双方完全一致，否则合法帧也被判错。写文档固定下来。', '校验范围要一致'],
      ['背压与丢弃策略', '缓冲满时要么丢弃最旧/最新并计数，要么反压发送方；绝不静默错乱。明确过载行为比"尽量不丢"更重要。', '定义过载行为'],
      ['统计辅助排障', '记录收帧数、校验失败数、超时复位数、丢弃数。这些计数器是现场定位"偶发丢包/错位"的关键线索。', '计数器暴露问题'],
    ],
  },
  {
    name: `${P5}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"内存、ABI 与运行时"，解析器可用。',
    goal: '会用抓包/日志与坏样本定位协议问题：帧错位、校验总失败、偶发丢帧的根因排查。',
    guidedPractice: '用逻辑分析仪抓 UART 原始字节流，与解析器判定对比，找出是物理层丢字节还是解析逻辑误判。',
    independentPractice: '构造"两端 CRC 恒不通过"的场景，用二分法定位是字段范围、字节序还是多项式实现差异。',
    commonErrors: [
      '只看应用层"校验失败"，没抓原始字节，无法区分传输错还是解析错。',
      '波特率轻微偏差只偶发丢字节，短时测试看不出。',
      '调试时改了协议字段却没同步改对端，制造假故障。',
    ],
    sourceRefs: [
      'SparkFun UART/协议调试教程。https://learn.sparkfun.com/tutorials',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['先抓原始字节再谈解析', '把 UART 上的原始字节流用逻辑分析仪或回环打印出来，与解析器输入逐字节对照，先分清是传输丢字节还是解析逻辑错。', '区分传输错与解析错'],
      ['用最小合法帧打底', '先让一帧最简单的合法帧稳定通过，再逐步加字段、加校验、加转义。复杂协议一旦全上，出错难定位。', '最小帧逐步叠加'],
      ['二分定位校验不一致', 'CRC 恒失败时，固定输入分别打印两端中间值，二分确定是范围、初始值还是多项式差异，而非盲目改代码。', '二分定位校验差异'],
      ['警惕偶发丢字节', '波特率轻微偏差、线长/干扰会造成偶发丢字节，短时测试看不出来。用长时间收发+计数统计错误率才暴露。', '长跑统计暴露偶发'],
      ['同步改两端协议', '改帧格式必须两端(含文档、固件版本)一起改，否则出现"一边新格式一边旧格式"的假故障。版本协商可防此。', '协议变更要同步'],
    ],
  },
  {
    name: `${P5}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成前三门，协议解析稳定。',
    goal: '评估协议开销与吞吐，加固对异常/恶意输入的健壮性，并把串口协议作为可维护接口交付。',
    guidedPractice: '测在给定波特率下有效载荷吞吐(扣掉帧头/CRC/转义开销)，评估是否满足业务；不足则调帧大小或速率。',
    independentPractice: '给协议加版本字段与最小输入校验，构造超长/畸形帧验证解析器不崩不越界，写出安全边界。',
    commonErrors: [
      '帧头/CRC/转义开销占比过高，实际有效吞吐远低于标称波特率。',
      '对畸形输入不设边界检查，恶意帧触发越界或死循环。',
      '协议无版本字段，升级时新旧设备无法兼容或协商。',
    ],
    sourceRefs: [
      'SparkFun 通信协议教程。https://learn.sparkfun.com/tutorials',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['算清有效吞吐', '标称波特率要扣掉帧头、长度、CRC、转义与间隔字节，得到有效载荷速率。按业务需求定帧大小与频率，别拿波特率当吞吐。', '扣除开销算净吞吐'],
      ['对输入做边界防护', '长度、索引、枚举值一律校验范围，畸形/超长帧直接丢弃并计数。把不可信输入当攻击面，杜绝越界与死循环。', '不可信输入要校验'],
      ['加版本与协商字段', '协议头放版本号，设备间先协商兼容范围。升级时新旧固件能识别彼此，避免"一改就全崩"的隐式耦合。', '版本字段保兼容'],
      ['可观测的失败路径', '校验失败、超时、丢弃都要有计数与可选日志，现场问题靠这些数据定位。静默失败的协议最难维护。', '失败要可观测'],
      ['文档与样例一起交付', '把帧格式、示例报文、错误码、边界行为写进文档并给参考实现，交付一个别人能对接、能测试的接口。', '接口要有契约文档'],
    ],
  },
];

const P4 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · UART、I2C、SPI、CAN 与外设';

/** 模块4「UART、I2C、SPI、CAN 与外设」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M4_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P4}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成定时器/ADC 模块；本模块学习外设总线通信。',
    goal: '用 UART 与上位机收发数据、用 I2C 读一个传感器，理解波特率、时钟、引脚与上拉这些"通不通"的前提。',
    guidedPractice: '配一路 UART 以固定波特率向 PC 回显，接一个 I2C 器件先读它的 WHO_AM_I 寄存器验证通信，记录 SCL/SDA 与上拉。',
    independentPractice: '换一颗 I2C 传感器，仅凭手册完成初始化并读出有效数据，说明地址、时序与上拉如何影响成败。',
    commonErrors: [
      '波特率与实际时钟不匹配(时钟树假设错)，收到乱码。',
      'I2C 忘了上拉电阻或地址(7/8 位)写错，读不到器件。',
      '共地没接好，串口/I2C 电平参考不一致导致通信失败。',
    ],
    sourceRefs: [
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
      'SparkFun I2C/UART 总线教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['先对齐时钟与波特率', 'UART 波特率由外设时钟分频得到，若时钟树与假设不符，实际波特率偏差就收到乱码。先确认源时钟、算出分频，再用逻辑分析仪量一位宽度核对。', '波特率源于正确时钟'],
      ['接好电气与共地', '串口/I2C 要求收发双方共地、电平兼容(3.3V/5V)。I2C 的 SCL/SDA 需上拉电阻才能形成高电平，缺上拉总线永远拉不高。', '共地与上拉是前提'],
      ['用 WHO_AM_I 验证 I2C', '多数 I2C 器件有器件 ID 寄存器。先读它确认地址、时序与总线正常，再谈读业务数据——这是快速判断"通没通"的标准手段。', '先读 ID 再读数据'],
      ['收发与缓冲设计', 'UART 用中断或 DMA 收发，配环形缓冲避免丢字节；注意帧边界与超时，别假设一次中断就收到完整一帧。', '中断/DMA+环形缓冲'],
      ['记录配置与实测', '把波特率、数据位、校验、停止位、I2C 地址与频率、上拉阻值写进文档，并附一次成功收发证据，便于复现与排错。', '配置留痕可复现'],
    ],
  },
  {
    name: `${P4}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，UART/I2C 能通。',
    goal: '理解总线数据在内存中的收发缓冲、字节序与协议打包，避免解析越界与错位。',
    guidedPractice: '为一条自定义 UART 帧写解析状态机(帧头/长度/载荷/CRC)，用越界长度做输入验证它不会写爆缓冲。',
    independentPractice: '把一个多字节传感器值按大端解析，与设备手册字节顺序核对，说明为何不能直接 memcpy 结构体。',
    commonErrors: [
      '收到长度字段就照它 memcpy，恶意/损坏长度导致缓冲区溢出。',
      '假设字节序与设备一致，多字节值解析高低位颠倒。',
      '在中断里往大缓冲拷贝又无保护，与主循环读写竞争撕裂。',
    ],
    sourceRefs: [
      'C 标准与嵌入式内存模型参考。https://en.cppreference.com/w/c',
      'SparkFun 通信协议教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['收发缓冲的生命周期', 'ISR 把收到的字节写入环形缓冲，主循环取出解析。要明确缓冲大小、读写指针归属，避免 ISR 与主循环同时改同一状态造成竞争。', '环形缓冲隔离收发'],
      ['长度字段必须校验', '协议里的长度/索引字段是外部输入，解析前先与缓冲上限比较，非法即丢弃并计数，绝不能拿它直接决定 memcpy 大小。', '校验外部长度'],
      ['字节序与显式打包', '跨设备传多字节值要按约定字节序逐字节组装/拆解，别依赖结构体内存布局(受对齐与 ABI 影响)。显式序列化最稳。', '显式序列化避免错位'],
      ['CRC 校验完整性', '帧尾放 CRC，接收端先验 CRC 再采信载荷，能挡住噪声导致的错误数据。校验失败要丢弃并统计，而非硬解析。', 'CRC 保数据完整'],
      ['并发访问的保护', '被 ISR 与主循环共享的缓冲/状态需临界区或单生产者-单消费者无锁结构保护，防止撕裂或指针错乱。', '共享状态要保护'],
    ],
  },
  {
    name: `${P4}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，理解缓冲与协议解析。',
    goal: '会用逻辑分析仪抓总线波形，定位 I2C 无 ACK、SPI 时序错、CAN 错误帧等典型通信故障。',
    guidedPractice: '用逻辑分析仪解码一次 I2C 读写，看地址、R/W 位与 ACK/NACK；若从机无 ACK，排查地址、上拉、供电与使能。',
    independentPractice: '抓 SPI 波形核对 CPOL/CPHA 模式与片选时序，说明采样沿选错会读到什么现象。',
    commonErrors: [
      'I2C 无 ACK 只怪代码，忽略地址、上拉、从机供电或复位问题。',
      'SPI 的 CPOL/CPHA 与从机不符，数据整体错位一位或全错。',
      'CAN 波特率或位时序不匹配，总线上全是错误帧。',
    ],
    sourceRefs: [
      'SparkFun I2C/SPI 总线教程。https://learn.sparkfun.com/tutorials',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['用协议解码看总线', '逻辑分析仪的 I2C/SPI/CAN 解码能直接显示地址、数据与 ACK。先确认物理层波形干净，再看协议层交互，比在代码里加 print 更快定位。', '波形+协议解码定位'],
      ['I2C 无 ACK 的分层排查', '从物理(上拉、共地、供电)、地址(7 位/8 位、读写位)、时序(速率过高)逐层查。无 ACK 多数是硬件或地址问题，不是应用逻辑。', '无 ACK 先查硬件地址'],
      ['SPI 模式与时序核对', 'CPOL/CPHA 决定时钟空闲电平与采样沿，主从必须一致。片选、时钟频率过高也会让从机读错。用波形核对模式。', 'CPOL/CPHA 主从一致'],
      ['CAN 位时序与错误帧', 'CAN 通信双方波特率与采样点要对齐，终端电阻缺失或速率不匹配会产生错误帧、节点进入 error passive/bus-off。用示波器看显性/隐性电平。', '位时序与终端匹配'],
      ['注入错误验证鲁棒', '故意拔线、给错地址、制造噪声，验证驱动会超时重试或报错而非死等。通信健壮性靠故障注入验证。', '故障注入验鲁棒'],
    ],
  },
  {
    name: `${P4}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，能收发并调试总线。',
    goal: '评估总线带宽与实时占用，设计可靠的多设备通信，并把外设功能安全交付。',
    guidedPractice: '估算某 I2C 传感器在给定速率下的单次读耗时与每秒可采样次数，判断是否满足应用刷新率，不足则提高速率或改 DMA。',
    independentPractice: '为一个多从机 I2C 总线设计地址规划、上拉取值与总线仲裁/异常处理，说明容量与速率的权衡。',
    commonErrors: [
      '在实时路径里做长阻塞 I2C 读，拖垮主循环时序。',
      'I2C 上拉阻值过小灌电流超限或过大导致高速沿变差。',
      '多从机地址冲突或总线电容过大，通信偶发失败却难复现。',
    ],
    sourceRefs: [
      'SparkFun I2C 总线设计教程。https://learn.sparkfun.com/tutorials',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['算带宽与占用', '总线速率×协议开销决定有效吞吐与单次事务耗时。评估采样率需求是否被满足，必要时用 DMA、提高速率或分散到空闲时段。', '吞吐与占用要算清'],
      ['别让总线阻塞实时路径', 'I2C/SPI 事务可能耗时或卡住(从机拉低时钟)。实时路径用非阻塞状态机或 DMA，设置超时，避免一次通信拖垮整个循环。', '非阻塞+超时'],
      ['上拉与总线电容权衡', 'I2C 上拉越小上升沿越陡可跑更高速度，但灌电流大；总线电容过大会限制速率。按器件数与线长选阻值。', '上拉与电容权衡'],
      ['地址规划与冲突防范', '多从机要核对 7 位地址不冲突、可配置引脚接法正确，并在初始化时扫描/校验，避免上线才发现两个器件同址。', '地址规划先校验'],
      ['交付做长期稳定性验证', '长时间连续通信并统计错误率、丢包与重试，覆盖温漂与供电波动。通信可靠性靠长跑数据，不是几次成功。', '长跑统计错误率'],
    ],
  },
];

const P3 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · 中断、定时器、PWM 与 ADC';

/** 模块3「中断、定时器、PWM 与 ADC」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M3_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P3}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成 GPIO 点灯；本模块进入定时器、中断、PWM 与 ADC。',
    goal: '用硬件定时器产生精确周期中断做"心跳"，理解定时器时钟源、预分频与自动重装值如何决定中断频率。',
    guidedPractice: '配置一个定时器，使其每 1ms 触发一次中断，在中断里翻转 LED，用示波器量周期是否接近 1ms，并算出预分频与重装值的组合。',
    independentPractice: '改造成 100µs 中断并验证频率；说明若时钟源频率与假设不符，实测会偏多少。',
    commonErrors: [
      '算中断周期时忘了定时器时钟经过总线预分频，得到与预期差数倍的频率。',
      '中断服务里忘了清除中断标志，导致反复进入或不再进入。',
      '把周期中断当精确时间基准，却忽略中断延迟与抖动。',
    ],
    sourceRefs: [
      'Espressif ESP32-S3 Technical Reference Manual. https://www.espressif.com/en/support/document-downloads',
      'ARM Cortex-M 定时器与 SysTick 参考。https://developer.arm.com/documentation',
    ],
    steps: [
      ['理清时钟树与分频', '定时器计数频率 = 源时钟 / (预分频+1)。先查该定时器挂在哪个总线、其时钟是多少，再算到目标周期需要的预分频与重装值，别用直觉的"主频"直接除。', '计数频率=源时钟/分频'],
      ['配置周期中断与心跳', '设自动重装模式，让计数器到匹配值产生更新中断，在中断里翻转 LED 或递增毫秒计数。这样得到一个不依赖忙等的系统时基。', '定时器做系统时基'],
      ['中断里清标志与最小化', '进入 ISR 先/后清中断挂起标志(按架构要求)，只做计数或置事件标志，把耗时处理留给主循环，保证中断短小、可预测。', 'ISR 清标志且短小'],
      ['用仪器验证频率', '示波器或逻辑分析仪量 LED 翻转周期，与理论 1ms 对比；偏差大说明时钟假设或分频算错。用实测校准你的时钟树理解。', '以实测周期校准'],
      ['认识抖动与精度边界', '中断响应有延迟、被更高优先级打断会有抖动。若应用对时序敏感，要评估最坏抖动，必要时用硬件捕获/输出比较而非软件计数。', '区分平均与最坏时序'],
    ],
  },
  {
    name: `${P3}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，定时器能产生周期中断。',
    goal: '理解中断向量表、回调注册与 volatile 共享变量在编译与运行时的布局，安全地在 ISR 与主循环间传数据。',
    guidedPractice: '把一个由 ISR 更新、主循环读取的计数变量声明为 volatile，观察不加 volatile 时编译器把轮询优化成死循环的现象。',
    independentPractice: '设计一个 ISR 写、主循环读的"最新采样值"单缓冲，讨论撕裂(torn read)风险与如何用原子读或双缓冲规避。',
    commonErrors: [
      '共享变量不加 volatile，主循环把轮询优化成只读一次，永远看不到更新。',
      '多字节变量被 ISR 中途改写，主循环读到"半新半旧"的撕裂值。',
      '在 ISR 里调用非可重入的标准库函数导致死锁或栈破坏。',
    ],
    sourceRefs: [
      'GNU Arm Embedded Toolchain。https://developer.arm.com/tools-and-software/open-source-software/developer-tools/gnu-toolchain',
      'FreeRTOS 中断安全 API 约定。https://www.freertos.org/',
    ],
    steps: [
      ['中断向量表与入口', '复位与各路中断的入口地址存在向量表，链接脚本把它放到 Flash 起始。若表错位或没启用对应 IRQ，中断永远不会进你的 handler。', '向量表决定入口正确'],
      ['回调注册与函数指针', '很多框架用函数指针数组登记中断回调。要确保回调在使能中断前已注册、且生命周期有效，避免空指针或悬垂回调被触发。', '先注册回调再使能'],
      ['volatile 解决可见性', 'ISR 与主循环共享的标志/计数必须 volatile，否则编译器假设其不变而优化掉重复读。volatile 让每次读写都真正访问内存。', 'volatile 保证可见'],
      ['原子性与撕裂读', 'volatile 不保证多字节读写的原子性。跨上下文传多字节值要用临界区、原子指令或双缓冲，避免读到撕裂数据。', '多字节需原子保护'],
      ['ISR 可重入约束', 'ISR 里只能用可重入/中断安全的函数(如 FreeRTOS 的 FromISR 系列)。调用会阻塞或加普通锁的函数可能死锁或破坏堆。', 'ISR 只用安全 API'],
    ],
  },
  {
    name: `${P3}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，理解共享变量保护。',
    goal: '会用定时器输出 PWM 调光、用 ADC 读传感器，并排查占空比/分辨率/采样时序不符预期的问题。',
    guidedPractice: '用定时器输出一路 PWM 驱动 LED 调光，改变占空比观察亮度；再用 ADC 读一个电位器，把原始值换算成电压核对。',
    independentPractice: '把 ADC 采样挂到定时器触发做等间隔采样，观察采样抖动与转换时间，说明为何要用硬件触发而非软件轮询。',
    commonErrors: [
      'PWM 频率选太低导致可见闪烁，或太高让驱动器件开关损耗大。',
      'ADC 采样时间太短、源阻抗太高，读数偏且不稳。',
      '把 ADC 原始码当电压，忘了参考电压与分辨率换算。',
    ],
    sourceRefs: [
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
      'SparkFun ADC/PWM 教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['PWM 频率与占空比权衡', 'PWM 周期决定开关频率：太低有纹波/闪烁，太高增加开关损耗并限制最小脉宽。按负载(电机/LED)选合适频率，再用占空比调能量。', '频率与占空比分别定'],
      ['用比较值设占空比', '定时器比较寄存器值决定高电平时间。改比较值即调占空比；注意"边沿对齐"与"中心对齐"波形形态不同，控制场景要选对。', '比较值控占空比'],
      ['ADC 换算与参考', '原始码 = Vin/Vref × (2^N-1)。要按参考电压与分辨率换算回电压，并确认输入在量程内；参考不稳或分压错会让所有读数系统性偏。', '按 Vref 与位数换算'],
      ['采样时间与源阻抗', 'ADC 采样保持需要足够时间给内部电容充电；源阻抗太高会充不满导致读数偏低漂移。必要时加电压跟随器或延长采样时间。', '源阻抗影响精度'],
      ['硬件触发保等间隔', '软件轮询采样间隔会抖动。用定时器触发 ADC 转换可得到严格等间隔采样，对滤波与后续 FFT/控制至关重要。', '定时触发消除抖动'],
    ],
  },
  {
    name: `${P3}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，能用定时器、ADC、PWM 采集与输出。',
    goal: '评估中断负载与实时性，设计稳健的采样/控制回路，并把外设功能可靠地交付到产品。',
    guidedPractice: '统计单位时间某中断进入次数与单次耗时，算出 CPU 占用；若过高，降低频率或把处理移出 ISR，再复测。',
    independentPractice: '为一个电机 PWM 控制设计看门狗与故障保护(堵转/过流)，说明异常时如何安全停机。',
    commonErrors: [
      '中断过于频繁，ISR 本身吃掉大量 CPU，主循环饿死。',
      '控制回路没有输出限幅与故障兜底，异常时把执行器推到极限。',
      '把调试用的忙等留在产品里，既费电又影响实时性。',
    ],
    sourceRefs: [
      'FreeRTOS 文档(任务与中断负载)。https://www.freertos.org/',
      'Espressif ESP32-S3 Technical Reference Manual。https://www.espressif.com/en/support/document-downloads',
    ],
    steps: [
      ['量化中断负载', '用计数器+定时器测每秒中断次数与单次 ISR 执行时间，算出中断占用 CPU 百分比。过高就要降频、合并或把重活挪到线程。', '中断也要算 CPU 占比'],
      ['控制回路的限幅与兜底', 'PID 等控制输出必须限幅，并对传感器失效/异常设安全默认(如停输出)。没有兜底的控制量在故障时会把执行器推向极端。', '限幅+失效安全'],
      ['看门狗防跑飞', '启用独立看门狗，主循环定期喂；一旦死锁或跑飞，看门狗复位设备。对安全相关输出，复位路径要确保执行器进入安全态。', '看门狗兜底死锁'],
      ['低功耗与实时性平衡', '用中断/定时器唤醒替代忙等，空闲时进低功耗；但要保证唤醒延迟满足控制周期要求，二者需实测权衡。', '低功耗不牺牲时序'],
      ['交付前压测与老化', '在边界供电、极端温度、长时间运行下采样与控制回路，观察漂移、复位与丢样。产品可靠性靠压测暴露，而非短时演示。', '压测暴露真实问题'],
    ],
  },
];

const P6 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · RTOS 任务、队列与低功耗';

/** 模块6「RTOS 任务、队列与低功耗」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M6_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P6}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成裸机 GPIO/定时器/串口；本模块引入 RTOS 多任务。',
    goal: '把裸机"大循环+中断"重构成多个 RTOS 任务，理解任务优先级、调度与栈分配。',
    guidedPractice: '用 FreeRTOS 建两个任务(一个采样、一个通信)，经队列传数据，观察调度器按优先级切换，记录每任务栈高水位。',
    independentPractice: '再加一个低优先级状态灯任务，设置合理优先级与周期，验证高优先级任务能抢占。',
    commonErrors: [
      '给任务栈估太小，运行偶发栈溢出却难复现。',
      '优先级设反，让关键任务饿死。',
      '在任务间直接共享全局变量而不加同步。',
    ],
    sourceRefs: [
      'FreeRTOS 官方文档。https://www.freertos.org/',
      'Espressif ESP-IDF(基于 FreeRTOS)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
    ],
    steps: [
      ['从裸机循环到任务拆分', '把原来大循环里按职责分块的功能拆成独立任务，每任务有自己的栈与优先级。调度器负责切换，代码从"轮询一切"变为"各任务专注一件事"。', '按职责拆任务'],
      ['用队列做任务间传数据', '任务间不共享可变全局，而用队列/信号量传递。生产者写入、消费者阻塞等待，天然解耦并自带同步。', '队列传递而非共享'],
      ['设优先级与时间片', '实时性强的任务给高优先级，UI/日志给低优先级。理解抢占与时间片，避免高优先级任务长期独占饿死他人。', '优先级决定响应'],
      ['为每任务估栈并测高水位', '按最深调用+局部变量估栈，运行时用高水位查询核对。栈太小会在递归/中断叠压时溢出，症状偶发极难查。', '栈按最坏路径估'],
      ['先跑通再谈优化', '先让任务、队列、优先级跑通并观测行为，再调栈大小、周期与优先级。一次改多个变量会让问题无法归因。', '增量搭建可观测'],
    ],
  },
  {
    name: `${P6}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，多任务能跑。',
    goal: '理解 RTOS 下栈、堆与共享资源的内存布局，以及同步原语对并发访问的保护边界。',
    guidedPractice: '用互斥量保护一个被多任务读写的共享结构，对比不加锁时出现的撕裂/竞态，观察优先级反转与互斥量优先级继承。',
    independentPractice: '为"生产者快、消费者慢"的场景选合适机制(队列长度、阻塞/超时)，说明缓冲满与空的后果。',
    commonErrors: [
      '用二值信号量当互斥锁却不处理优先级反转。',
      '多个任务写同一缓冲区却无保护，产生数据竞争。',
      '队列元素过大或数量过多，把堆吃光导致后续分配失败。',
    ],
    sourceRefs: [
      'FreeRTOS 同步与内存管理文档。https://www.freertos.org/',
      'Espressif ESP-IDF。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
    ],
    steps: [
      ['每任务独立栈的代价', 'RTOS 给每个任务分配独立栈，任务多、栈给大就吃 RAM。要按最坏调用深度分配，并用高水位工具复核，避免总量超预算。', '独立栈要算总账'],
      ['堆与静态分配的选择', '任务/队列/缓冲可静态或动态分配。资源紧张或需确定性时用静态池，避免运行中 malloc 失败或碎片。', '确定性优先静态'],
      ['互斥量与优先级继承', '普通信号量做锁会遇优先级反转：低优先级持锁、高优先级干等。用支持优先级继承的互斥量缓解，理解其边界。', '互斥量防优先级反转'],
      ['数据竞争的根源', '多任务共享可变状态又无同步，就是数据竞争，结果不可预测。要么用锁/临界区，要么用队列消息传递所有权。', '共享可变须同步'],
      ['队列容量与阻塞语义', '队列满时发送方阻塞还是丢弃、空时接收方阻塞还是超时，要按业务定，并考虑最坏情况下的背压与丢包。', '定义队列满/空行为'],
    ],
  },
  {
    name: `${P6}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，理解同步原语。',
    goal: '会用 RTOS 提供的调试手段定位任务卡死、栈溢出、死锁与调度异常。',
    guidedPractice: '故意让一个高优先级任务忙等不阻塞，观察低优先级任务饿死；再用 vTaskDelay 让出，对比调度行为。',
    independentPractice: '构造两个任务互相持锁等待的死锁，用状态查询/日志定位，并给出修复方案。',
    commonErrors: [
      '高优先级任务从不阻塞或让出，导致低优先级永远得不到 CPU。',
      '在中断里调用会阻塞的 API(应使用 FromISR 版本)。',
      '任务栈溢出破坏了相邻任务栈或堆，故障点远离真因。',
    ],
    sourceRefs: [
      'FreeRTOS 调试与运行时统计。https://www.freertos.org/',
      'Espressif ESP-IDF(任务与栈监控)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
    ],
    steps: [
      ['用运行时统计看 CPU 分配', '开启任务运行时间统计，看每个任务实际占用与是否饿死。调度问题先看统计再猜，别凭感觉调优先级。', '统计揭示调度实况'],
      ['栈溢出钩子与高水位', '配置栈溢出检测钩子并定期查各任务剩余栈。溢出常表现为"另一个任务莫名崩溃"，钩子能在越界时报警。', '栈钩子+高水位'],
      ['死锁的定位套路', '列出谁持什么锁、谁等什么，画资源分配图找环。日志里加超时与持锁者信息，能把偶发死锁变可复现。', '画资源图找环'],
      ['中断里只用 FromISR API', 'FreeRTOS 多数阻塞 API 不能在中断里调，要用 xxxFromISR 版本并在退出时触发调度。误用会破坏内核状态。', 'ISR 用 FromISR 版'],
      ['让出与阻塞的艺术', '高优先级任务要适时阻塞在事件/延时上让出 CPU，否则饿死他人。合理设计"何时不占 CPU"是 RTOS 基本功。', '主动让出防饿死'],
    ],
  },
  {
    name: `${P6}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，多任务与同步可用。',
    goal: '在实时性与功耗之间权衡设计任务与低功耗策略，并把 RTOS 系统可靠交付。',
    guidedPractice: '用 tickless 空闲让 MCU 在无任务时进低功耗、由中断唤醒，测唤醒延迟与平均电流，验证不违反实时约束。',
    independentPractice: '为一个电池供电设备设计任务与睡眠策略，列出唤醒源、最坏响应时间与待机电流预算。',
    commonErrors: [
      '为省电把唤醒延迟拉太长，错过实时事件。',
      '空闲钩子与外设时钟管理写错，睡下去醒不来或丢中断。',
      '任务数量与栈失控，RAM 见底导致创建失败。',
    ],
    sourceRefs: [
      'FreeRTOS 低功耗 tickless 文档。https://www.freertos.org/',
      'Espressif ESP-IDF 电源管理。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
    ],
    steps: [
      ['tickless 空闲省电', '无就绪任务时让调度器进入 tickless 低功耗，靠中断唤醒。要在省电与"下一次任务唤醒的精度/延迟"间权衡并实测。', '空闲自动降功耗'],
      ['唤醒源与时钟一致性', '进低功耗前确认哪些中断/外设能唤醒、唤醒后时钟如何恢复。配错会导致睡死或唤醒后时序错乱。', '唤醒路径要验证'],
      ['实时性与功耗的量化权衡', '列出每个任务的截止期与允许的唤醒延迟，据此定睡眠深度与周期。用实测最坏延迟对齐需求，而非拍脑袋。', '按截止期定策略'],
      ['资源预算与创建失败处理', '核算任务栈、堆、队列总量是否超 RAM，任务创建要处理失败。资源见底时静默失败比报错更危险。', '资源要算总账'],
      ['交付做长跑与故障注入', '长时间运行观察栈水位、堆碎片、饿死与唤醒可靠性，注入异常验证恢复。RTOS 系统的稳定性靠长跑与故障注入证明。', '长跑+注入验稳定'],
    ],
  },
];

const P7 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · Wi-Fi、BLE、OTA 与联网可靠性';

/** 模块7「Wi-Fi、BLE、OTA 与联网可靠性」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M7_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P7}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成 RTOS 基础；本模块引入无线联网与升级。',
    goal: '让设备连上 Wi-Fi、跑通一次 HTTPS/MQTT 上报，理解配网、连接状态机与断线重连。',
    guidedPractice: '用 ESP-IDF 扫描并连接一个 AP，拿到 IP 后向 broker 发一条消息；打印连接状态迁移与失败原因码。',
    independentPractice: '实现断线自动重连与指数退避，验证路由器重启后设备能自行恢复上报。',
    commonErrors: [
      '配网只试一次、密码或频段(2.4G/5G)不对就一直连不上。',
      '没有连接状态机，断线后既不重连也不通知上层。',
      '重连用固定短间隔疯狂重试，加剧拥塞与耗电。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF Wi-Fi/BLE 文档。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'MQTT 官方协议说明。https://mqtt.org/',
    ],
    steps: [
      ['先跑通扫描与关联', '联网第一步是扫描到目标 AP 并完成关联认证。注意多数 MCU 只支持 2.4GHz，频段/密码/加密方式错就关联失败，先打印状态与原因码。', '关联是联网第一关'],
      ['拿到 IP 再谈上层协议', '关联成功不等于能通信，还要 DHCP 拿到 IP、DNS 解析。分层验证：链路、IP、端口、应用协议，逐层确认哪一环断了。', '分层定位连通性'],
      ['连接状态机与事件回调', '把"断开→连接→获取IP→已连"做成状态机，Wi-Fi 事件回调驱动迁移，并把状态暴露给上层，别用散落的 if 判断连接与否。', '状态机管理连接'],
      ['断线重连与指数退避', '掉线要自动重连，但用指数退避+抖动避免风暴式重试。重连成功要复位上层会话(如重新订阅 MQTT)。', '退避重连防拥塞'],
      ['记录可观测的连接质量', '统计 RSSI、重连次数、发送失败与延迟。现场"偶尔连不上/掉线"靠这些指标定位，而非用户口述。', '联网质量要可观测'],
    ],
  },
  {
    name: `${P7}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，能连网。',
    goal: '理解联网协议栈的缓冲、TLS 内存开销与凭据存储，避免资源耗尽与密钥泄露。',
    guidedPractice: '估算一次 HTTPS 请求的 RAM 峰值(TLS 握手缓冲)，对比明文 MQTT；把设备密钥放进受保护存储而非源码明文。',
    independentPractice: '为一个低内存设备在 TLS 与预共享密钥(PSK)之间做取舍，说明安全性与资源的权衡。',
    commonErrors: [
      '把设备密钥/证书私钥硬编码进源码或明文固件。',
      '低估 TLS 握手缓冲，握手时 RAM 峰值直接 OOM。',
      '发送队列无上限，网络卡顿时待发数据撑爆内存。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF(网络与 mbedTLS)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'MQTT 官方协议说明。https://mqtt.org/',
    ],
    steps: [
      ['TLS 的内存代价', 'TLS 握手要分配较大的缓冲与密码运算上下文，是嵌入式 RAM 峰值大户。低内存设备要评估是否用 TLS、PSK 或轻量加密。', '握手吃 RAM 要预算'],
      ['凭据安全存储', '密钥、证书私钥、token 绝不能明文进源码/固件。用受保护分区、eFuse 或安全元素存放，更新时也不落明文。', '密钥不进明文固件'],
      ['发送缓冲要有上限', '网络不通时待发数据会堆积，必须给队列设上限并定义溢出策略(丢弃最旧/背压)，否则内存耗尽崩溃。', '缓冲上限防耗尽'],
      ['收发缓冲复用与生命周期', 'socket/HTTP 请求的缓冲要明确谁分配谁释放，避免每请求 malloc 造成碎片。用连接池或固定缓冲更稳。', '缓冲生命周期清晰'],
      ['超时与资源回收', '所有网络操作都要超时，失败要关闭连接、释放缓冲。漏关会耗尽 socket/内存，越跑越糟。', '超时+必回收'],
    ],
  },
  {
    name: `${P7}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，理解联网资源约束。',
    goal: '会用抓包、日志与状态码定位联网故障：连不上、频繁掉线、TLS 握手失败、MQTT 收不到。',
    guidedPractice: '用抓包工具看 TLS 握手在哪一步失败(证书/时间/算法)，用 MQTT 订阅端确认 QoS 与主题匹配。',
    independentPractice: '构造"设备时间未同步导致证书校验失败"的场景，说明如何用 SNTP/RTC 修复。',
    commonErrors: [
      'TLS 握手失败只说"连不上"，不看是证书、时间还是密码套件问题。',
      'MQTT 收不到消息却漏查主题、QoS、retain 与 clientId 冲突。',
      '设备时钟没同步，证书有效期校验直接失败。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF Wi-Fi/BLE 文档。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'MQTT 官方协议说明。https://mqtt.org/',
    ],
    steps: [
      ['分层抓包定位断点', '从物理关联、IP/DHCP、TCP、TLS 到应用协议分层看，确定断在哪层。抓包比在设备里加 print 更快定位握手/证书问题。', '分层抓包定位'],
      ['TLS 失败看握手细节', '握手失败常见于证书链、有效期(设备时间错)、SNI、密码套件不匹配。看 ClientHello/Alert 才能确定，而非笼统"连接失败"。', '握手细节定因'],
      ['MQTT 收不到的清单排查', '核对主题通配、QoS、retain、clean session、clientId 是否冲突、是否被 broker 踢。逐项排除比瞎猜快。', '按清单排查订阅'],
      ['掉线要抓事件序列', '频繁掉线要看是信号弱、IP 冲突、broker 主动断还是心跳超时。记录事件与 RSSI 时间序列，找规律。', '事件序列找规律'],
      ['用可控环境复现', '弱信号、断网、时钟漂移等可用受控手段模拟，把偶发联网故障变可复现，才能验证修复真的有效。', '受控复现再修'],
    ],
  },
  {
    name: `${P7}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，联网与排障能力具备。',
    goal: '设计可靠的 OTA 与安全升级、控制联网功耗与带宽，并把联网固件可靠交付。',
    guidedPractice: '实现一次带版本校验与回滚的 OTA：下载→校验签名→写备用分区→切换→上电自检失败则回退，演练断电场景。',
    independentPractice: '为一个电池设备设计联网占空比(何时连、何时睡)与重试策略，估算平均电流与上报延迟。',
    commonErrors: [
      'OTA 不校验签名/完整性，被伪造固件刷入。',
      '下载中断或掉电后无回滚，设备变砖。',
      '为保连接让 Wi-Fi 常开，电池设备几天就没电。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF OTA/分区表文档。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'MQTT 官方协议说明。https://mqtt.org/',
    ],
    steps: [
      ['OTA 必须校验与可回滚', '新固件下载后验签名与 CRC 才切换，保留旧分区，上电自检失败自动回退。缺任一都可能变砖或被植入恶意固件。', '验签+回滚是底线'],
      ['断电/断网中途安全', '升级过程要能在任意时刻断电而不损坏当前可用固件(写备用分区而非覆盖运行分区)。用分区表与掉电测试验证。', '中途断电不致命'],
      ['联网占空比与功耗', '电池设备靠"平时睡、定时醒、传完再睡"控制平均电流。评估上报频率与延迟需求，权衡连接保持与省电。', '按需求定占空比'],
      ['带宽与重试预算', '弱网下重传会放大流量与耗时。设合理超时、退避与数据压缩/增量上报，避免风暴重试拖垮电池与网络。', '退避+增量控带宽'],
      ['交付含升级演练', '发布前演练完整 OTA 升级与回滚、版本兼容、密钥轮换，并记录失败恢复路径。联网固件的可靠性靠演练证明。', '交付前演练升级'],
    ],
  },
];

const P8 = '嵌入式开发：从板卡、C 与外设到 RTOS、OTA 与工业通信 · 工业通信、故障恢复与安全边界';

/** 模块8「工业通信、故障恢复与安全边界」手写教案，四门课正文互不相同。 */
export const HANDWRITTEN_EMBEDDED_M8_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: `${P8}：工具链与第一个程序`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已完成联网与 RTOS；本模块面向工业现场的可靠通信与容错。',
    goal: '接入一路 Modbus/CAN 工业通信，理解主从、超时、重试与看门狗构成的故障恢复基线。',
    guidedPractice: '用 RS-485 跑一次 Modbus RTU 读寄存器，设置合理超时与重试；接上独立看门狗，验证主循环卡死时能复位。',
    independentPractice: '为一条 CAN 总线设计节点地址、波特率与终端电阻方案，并说明掉线如何被检测。',
    commonErrors: [
      'RS-485 收发方向切换时机错，最后一字节被截或回声。',
      '通信无超时，从机不响应时主任务永久阻塞。',
      '看门狗喂狗点在错误位置，卡死时仍在喂，失去保护。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF(外设与看门狗)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'SparkFun RS-485/CAN 教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['先定物理层与拓扑', 'RS-485 要接好 A/B、共地与终端电阻，CAN 要位时序与两端匹配。物理层不对，上层怎么重试都收不到，先量差分电平。', '物理层先达标'],
      ['主从轮询与超时', '工业协议多是主从问答。每次请求设超时，无响应即判失败并重试有限次，避免一个从机不响应拖死整个轮询循环。', '每请求必带超时'],
      ['方向切换与半双工', 'RS-485 半双工需控制 DE/RE 方向脚，发送完要等最后一字节移出总线再切回接收，过早切换会截尾或读到回声。', '收发方向时机'],
      ['看门狗兜底卡死', '独立看门狗在主循环正常路径喂，一旦通信阻塞导致主循环卡住就停止喂狗触发复位。喂狗点放错等于没装看门狗。', '喂狗点要在正常路径'],
      ['记录通信健康度', '统计每从机超时率、重试数与 CRC 错误。现场"偶发读不到"靠这些数据判断是线路、地址还是从机问题。', '通信质量可观测'],
    ],
  },
  {
    name: `${P8}：内存、ABI 与运行时`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 38,
    prerequisite: '已完成"工具链与第一个程序"，工业链路能通。',
    goal: '理解工业通信缓冲、掉电数据保持与状态持久化，避免异常时丢关键状态或写坏存储。',
    guidedPractice: '把设备运行计数与关键参数写入带冗余的 Flash 分区(双备份+CRC)，模拟写入中断验证不会读到半写坏的脏数据。',
    independentPractice: '设计掉电安全保存方案，说明为何要"先写新、校验通过再擦旧"而非原地覆盖。',
    commonErrors: [
      '直接原地覆盖唯一一份参数，写一半掉电导致配置丢失无法启动。',
      '把通信缓冲放栈上又在回调间传递，返回后变成悬垂数据。',
      'Flash 写入不做磨损均衡与限流，短期内写坏扇区。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF(NVS 与 Flash)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'SparkFun 嵌入式存储教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['关键参数双备份+CRC', '配置/计数写 Flash 要至少两份带校验，任一份损坏可回退另一份。单份原地覆盖一旦写坏就彻底丢失。', '冗余+校验保参数'],
      ['先写新再擦旧', '掉电安全更新：把新数据写到备用槽、校验通过再更新指针并擦旧槽。保证任意时刻至少有一份完整有效。', '原子更新不留半写'],
      ['缓冲生命周期与所有权', '通信缓冲别放栈上又在异步回调里引用。明确由谁分配、何时释放，避免返回后访问悬垂内存。', '缓冲所有权清晰'],
      ['Flash 磨损与写入节流', '频繁写同一扇区会磨损。用磨损均衡、批量/节流写入，必要时用带均衡的 NVS 层而非裸写。', '避免高频裸写'],
      ['异常恢复的一致性', '上电时校验各存储槽与状态机，发现不一致回退到已知良好状态。恢复逻辑要覆盖"任何一步断电"。', '上电做一致性检查'],
    ],
  },
  {
    name: `${P8}：系统接口与调试`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成"内存、ABI 与运行时"，理解持久化。',
    goal: '会用现场手段定位工业通信与恢复问题：干扰误码、从机时通时断、看门狗误复位。',
    guidedPractice: '在强干扰环境下对比屏蔽双绞/加终端电阻/降速率前后的误码率，用 CRC 错误计数量化改善。',
    independentPractice: '排查"设备偶发复位"，区分是看门狗超时、电源跌落还是软件跑飞，用日志与电流波形定位。',
    commonErrors: [
      '把干扰导致的误码当成软件 bug 反复改逻辑。',
      '看门狗时间设太短，正常慢操作被误复位。',
      '复位原因不记录，无法区分上电/看门狗/软件复位。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF(复位原因与日志)。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'SparkFun RS-485/CAN 教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['区分误码与逻辑错', '时通时断、偶发 CRC 错多是线路/干扰/终端/速率问题。先量差分波形与误码率，再谈代码，别盲目改逻辑。', '先判物理还是软件'],
      ['用误码率量化改进', '改屏蔽、加终端、降速率前后统计 CRC 错误与超时次数，用数据确认改善，而非"感觉好点了"。', '量化验证抗扰'],
      ['看门狗时间要留裕量', '超时设太短会让正常慢操作(如 Flash 擦写)被误复位。按最坏正常路径设超时并留余量。', '超时按最坏路径设'],
      ['记录复位原因', '启动时读取复位原因(上电/看门狗/软件/ brown-out)并记日志。不记录就分不清是干扰掉电还是程序卡死。', '复位原因要留痕'],
      ['电流波形辅助定位', '偶发复位常伴电压跌落。用电流探头/采样看复位瞬间电源是否塌陷，把"软件问题"与"供电问题"分开。', '波形分离软硬件'],
    ],
  },
  {
    name: `${P8}：性能、安全与交付`,
    track: 'P14 · 独立语言课程',
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成前三门，具备通信与恢复能力。',
    goal: '为工业现场设计安全边界与故障恢复策略，把系统作为可靠产品交付。',
    guidedPractice: '为一个执行器设计安全状态与故障处理：通信丢失、传感器越界、看门狗复位时分别进入何种安全动作，并演练。',
    independentPractice: '制定工业设备的失效模式清单(FMEA 思路)，为前几项高风险失效设计检测与缓解措施。',
    commonErrors: [
      '通信丢失后执行器保持最后指令继续动作，造成危险。',
      '没有安全状态定义，异常时行为不确定。',
      '把现场安全相关逻辑只靠软件，不设硬件急停/互锁。',
    ],
    sourceRefs: [
      'Espressif ESP-IDF。https://docs.espressif.com/projects/esp-idf/en/latest/esp32/',
      'SparkFun 嵌入式可靠性教程。https://learn.sparkfun.com/tutorials',
    ],
    steps: [
      ['先定义安全状态', '明确设备在通信丢失、传感器失效、复位时应进入的"安全态"(如停输出、断执行器)。安全态必须是失效最不易造成伤害的状态。', '失效导向安全'],
      ['通信丢失要触发保护', '主从链路一旦超时未刷新指令，从机应判定失联并进入安全态，而不是永远执行最后一条命令。加看门狗式指令时效。', '指令要有时效'],
      ['软硬件结合的安全', '安全相关功能不能只靠软件，需硬件急停、互锁、独立看门狗兜底。软件会跑飞，硬件防线独立于它。', '安全不完全依赖软件'],
      ['用失效模式驱动设计', '列失效模式、影响与检测手段，按风险排序设计缓解。把"可能怎么坏"想清楚，比事后补更有用。', 'FMEA 驱动设计'],
      ['交付做故障演练', '上线前演练拔线、断电、干扰、传感器越界等故障，确认都进入预期安全态并恢复。工业可靠性靠演练与长跑证明。', '故障演练验收'],
    ],
  },
];
