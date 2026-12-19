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
