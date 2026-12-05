// P15 综合训练第六批手写样板：LogForge 日志采集器 10 个阶段。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const LOGFORGE_COURSES_BASE: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · LogForge 日志采集器 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '理解 Linux 文件、网络和进程，能阅读 C++ 与 Go 基础代码。',
    goal: '能区分平台工程师、应用开发者、SRE 和安全审核员的采集任务，建立文件读取、规则过滤、批量发送、控制面和故障恢复的业务链路。',
    guidedPractice: '模拟主机注册、规则下发、目标不可用、磁盘慢和游标恢复五类任务，记录吞吐、延迟、丢弃和人工处理。',
    independentPractice: '交付角色任务卡、采集链路图和故障预算，标出内存有界、数据可恢复和控制面不可达时的边界。',
    commonErrors: [
      '只设计正常发送路径，没有说明目标变慢时采集器如何限制内存。',
      '把日志采集器当成无限缓冲队列，忽略崩溃和升级后的游标恢复。',
    ],
    sourceRefs: [
      'Boost.Asio Documentation. https://www.boost.org/doc/libs/release/doc/html/boost_asio.html',
      'C++ Working Draft. https://eel.is/c++draft/',
      'OpenTelemetry Logs Data Model. https://opentelemetry.io/docs/specs/otel/logs/data-model/',
    ],
    steps: [
      [
        '按角色定义采集责任',
        '平台工程师负责部署和容量，应用开发者关心文件格式与过滤，SRE 要观察积压和丢弃，安全审核员要求规则和样本脱敏。每个角色写清成功证据、故障反馈和人工入口。',
        '采集器必须对多角色可解释',
      ],
      [
        '画清文件到后端的链路',
        '文件轮转被检测后读取新增行，规则过滤和字段解析生成事件，有界队列批量序列化并发送，成功后提交游标。任何一步失败都要说明重试、丢弃或暂停策略。',
        '游标与批次决定恢复边界',
      ],
      [
        '把有界内存写成硬约束',
        '采集吞吐、目标延迟和队列容量共同决定内存上限。网络变慢时允许丢弃、限速或暂停读取，但不能无限增长队列。',
        '内存预算先于吞吐目标',
      ],
      [
        '识别轮转与重复风险',
        '文件 truncate、rename、inode 复用时只看路径会漏采或重采。读取前记录 inode、偏移和头部指纹，发送成功后再提交可恢复游标。',
        '日志文件身份需要多重判断',
      ],
      [
        '形成首版闭环',
        '首版包含文件读取、基础规则、批量发送、注册心跳、指标和游标持久化；不做完整检索产品、无限离线缓存和跨云调度。',
        '首版先保证有界和可恢复',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 LogForge 角色任务、采集链路和内存约束。',
    goal: '能把首版限定为文件读取、规则、批量传输、控制心跳和指标，写出吞吐、内存、断网、慢磁盘、游标恢复和规则兼容验收。',
    guidedPractice: '为 50MB/s 吞吐、队列满载、后端断网、文件轮转和进程崩溃各写观察指标与通过线。',
    independentPractice: '交付验收矩阵、容量假设和故障预算，每条包含输入、资源、通过标准和证据。',
    commonErrors: [
      '只测平均吞吐，不看 P99、队列水位和内存峰值。',
      '用无限队列换取不丢数据，最终在故障时 OOM。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'Clang Sanitizers. https://clang.llvm.org/docs/index.html',
      'Protobuf Language Guide. https://protobuf.dev/programming-guides/proto3/',
    ],
    steps: [
      [
        '范围收敛到采集闭环',
        '首版必须能发现文件、读取新增行、应用规则、批量发送、持久化游标、暴露指标并接受控制面心跳。日志查询和复杂分析放在后端产品。',
        '采集客户端只做采集职责',
      ],
      [
        '吞吐与资源共同验收',
        '在固定磁盘、CPU、批次和网络下记录 MB/s、队列水位、内存峰值、CPU、发送延迟和丢弃率。只看吞吐会忽略资源代价。',
        '吞吐必须带资源账单',
      ],
      [
        '断网和慢磁盘是必测场景',
        '目标断开时队列应达到上限并触发背压或丢弃策略，磁盘读取变慢时不能忙等占满 CPU。恢复后按游标继续。',
        '故障中也要保持有界',
      ],
      [
        '崩溃恢复检查重复与漏采',
        '在批次发送前后杀进程，重启后游标只能导致可解释的重复，不能永久漏采。消费者或后端按事件 ID 去重。',
        '至少一次采集需要幂等边界',
      ],
      [
        '冻结规则和协议版本',
        '规则 schema、Agent 协议和配置版本都要兼容旧 Agent。不支持的配置要拒绝并报告，而不是让采集器反复崩溃。',
        '控制面升级不能秒杀旧 Agent',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 LogForge MVP、吞吐资源和恢复验收。',
    goal: '能定义 Agent 注册、心跳、配置下发、状态和 Protobuf 批量协议，处理版本兼容、背压、失败重试和运维台状态展示。',
    guidedPractice: '写出 Agent 注册与心跳、配置版本拉取和批量发送响应，再模拟旧 Agent 收到未知字段和配置格式错误。',
    independentPractice: '交付 API 与 Proto 契约、错误码和前端状态矩阵，覆盖离线、积压、丢弃、配置失败和版本不兼容。',
    commonErrors: [
      '配置接口直接下发未验证脚本或 shell 命令。',
      '用无界 JSON 数组发送日志，无法控制批次大小和内存。',
    ],
    sourceRefs: [
      'Protobuf Language Guide. https://protobuf.dev/programming-guides/proto3/',
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'gRPC Documentation. https://grpc.io/docs/',
    ],
    steps: [
      [
        'Agent 注册包含身份和版本',
        '注册请求包含主机 ID、Agent 版本、平台、规则版本和能力声明，控制面返回配置版本和心跳间隔。旧 Agent 可忽略未知可选字段。',
        '版本是控制面协议的一部分',
      ],
      [
        '配置下发以声明式规则为主',
        '规则使用受控 schema 描述路径、过滤、字段和限额，不允许下发任意 shell。Agent 校验成功后才原子切换版本。',
        '配置不是远程代码执行',
      ],
      [
        '批量协议明确批次边界',
        '每个批次包含 agentId、batchId、事件数量、压缩状态和校验值，响应返回已接收批次或明确错误。单批大小受内存和时间限制。',
        'batchId 支持幂等和追踪',
      ],
      [
        '心跳报告资源与积压',
        '心跳携带队列水位、丢弃数、读取速率、发送速率、最近错误和规则版本。控制面据此显示离线、过载和不兼容状态。',
        '心跳不是只报活着',
      ],
      [
        '运维台只展示可行动状态',
        '前端按在线、离线、配置待生效、队列积压、权限错误和目标失败显示不同动作。危险配置变更需展示差异和确认。',
        '状态页必须帮助恢复',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 LogForge 协议、规则和前端状态。',
    goal: '能为控制面建立 Agent、配置版本、心跳、规则和审计模型，为采集端设计游标、批次和状态存储，并处理版本迁移和损坏恢复。',
    guidedPractice: '设计 Agent 心跳快照和配置版本表，再模拟游标文件损坏、配置回滚和旧 Agent 升级。',
    independentPractice: '交付控制面 ER 图、Agent 本地状态格式和迁移方案，覆盖原子写入、版本回滚和损坏检测。',
    commonErrors: [
      '心跳覆盖所有历史，无法追踪积压和错误变化。',
      '游标直接原地写文件，崩溃时留下半写 JSON。',
    ],
    sourceRefs: [
      'PostgreSQL Documentation. https://www.postgresql.org/docs/',
      'Boost.Asio Documentation. https://www.boost.org/doc/libs/release/doc/html/boost_asio.html',
      'OpenTelemetry Logs Data Model. https://opentelemetry.io/docs/specs/otel/logs/data-model/',
    ],
    steps: [
      [
        '控制面保存期望与观测状态',
        'Agent 表保存身份和当前注册信息，配置版本保存不可变规则，心跳保存最近观测，审计记录谁在何时下发和回滚。',
        '期望配置和实际状态分开',
      ],
      [
        '游标写入必须原子',
        '采集端先写临时文件并 fsync，再原子 rename；内容包含文件身份、偏移、批次和校验。损坏时保留现场并触发安全恢复。',
        '崩溃不能留下半写游标',
      ],
      [
        '事件 ID 支持去重',
        '事件 ID 由 agentId、文件身份、偏移和批次组成，后端可据此处理发送成功但游标未提交导致的重复。',
        '重复边界可计算',
      ],
      [
        '配置版本不可变',
        '修改规则生成新版本，不覆盖旧版本；Agent 回报应用的版本和错误，控制面可回滚到上一版本。',
        '回滚依赖历史版本',
      ],
      [
        '迁移兼容旧 Agent',
        '新增字段使用可选和默认值，旧 Agent 不认识时仍能拉取兼容配置。升级失败可恢复旧游标和规则。',
        '滚动升级期间双版本共存',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已有 LogForge 协议、游标和配置模型。',
    goal: '能建立 C++20 Collector、Go 控制面、React 运维台和本地目标服务，固定 CMake Presets、依赖锁定、配置和测试入口。',
    guidedPractice: '从空目录构建三个组件，启动本地目标服务并让 Collector 完成注册、读取测试日志和批量发送。',
    independentPractice: '删除生成物后按 README 重建，分别制造配置错误、目标断网和游标损坏并保留故障日志。',
    commonErrors: [
      'C++ 构建依赖本机隐式安装，CI 无法复现。',
      'Collector 直接读取开发机绝对路径和秘密配置。',
    ],
    sourceRefs: [
      'CMake Documentation. https://cmake.org/documentation/',
      'Boost.Asio Documentation. https://www.boost.org/doc/libs/release/doc/html/boost_asio.html',
      'Go Documentation. https://go.dev/doc/',
    ],
    steps: [
      [
        'Collector 按输入、处理、输出分层',
        '文件源、规则处理、有界队列、序列化和网络发送分别定义接口，控制面和指标是适配器。层间传递明确所有权对象，避免悬空引用。',
        '所有权边界决定内存安全',
      ],
      [
        '构建固定编译器和依赖',
        'CMake Presets 记录编译器、C++ 标准、构建类型和包管理，CI 与本地共用。静态/动态链接和运行时库进入制品说明。',
        '构建输入必须可复现',
      ],
      [
        '控制面和 Collector 独立发布',
        'Go 控制面与 C++ Agent 有各自版本和兼容矩阵，配置协议显式声明最低 Agent 版本，不能假设同时升级。',
        '发布单元相互独立',
      ],
      [
        '本地环境包含真实目标',
        'Compose 或本地进程提供接收端和 ClickHouse 替代测试目标，Collector 使用相对路径和测试配置，不读取开发者主目录。',
        '路径和配置必须可移植',
      ],
      [
        'README 跑通注册到发送',
        '新成员从空目录完成构建、启动、注册、写入测试日志、接收批次和查看指标。失败场景也有命令和预期输出。',
        '首次链路要能独立复现',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'LogForge Collector 与控制面基本链路已经可运行。',
    goal: '能实现 Asio 异步读取、规则处理、有界队列、批量发送、背压、游标提交和优雅停机，处理断网、慢盘和崩溃恢复。',
    guidedPractice: '把目标接收速度降到一半，观察队列水位、丢弃和内存；断开网络后恢复，检查游标与重复批次。',
    independentPractice: '在批次发送前后杀进程，证明重启后不漏采、重复可解释，并写一份资源恢复报告。',
    commonErrors: [
      '在 Asio 回调中执行阻塞文件 IO 或压缩，拖慢所有定时器。',
      '接收成功但游标提交失败后无法判断能否重发。',
    ],
    sourceRefs: [
      'Boost.Asio Documentation. https://www.boost.org/doc/libs/release/doc/html/boost_asio.html',
      'C++ Working Draft. https://eel.is/c++draft/',
      'OpenTelemetry Logs Data Model. https://opentelemetry.io/docs/specs/otel/logs/data-model/',
    ],
    steps: [
      [
        'IO 回调保持非阻塞',
        '文件读取、压缩和发送通过异步任务或受控线程池执行，io_context 回调只推进状态。任何长计算进入 EventLoop 都会延迟心跳和超时。',
        '网络线程不做重计算',
      ],
      [
        '队列容量和背压策略显式',
        '队列达到高水位时暂停读取，达到硬上限选择丢弃旧事件或按策略拒绝并计数。不能继续无界 push。',
        '背压发生在读取入口',
      ],
      [
        '批次发送与游标分离',
        '发送成功后记录已接收批次，再异步提交游标。中间崩溃会重发但 ID 可去重，不能因游标失败永久丢事件。',
        '恢复边界要可解释',
      ],
      [
        '慢盘和文件轮转稳定处理',
        '轮询文件状态比较 inode、大小和头部指纹，轮转后先读完旧文件再切换。慢盘时降低轮询频率并保留资源。',
        '文件身份比路径更可靠',
      ],
      [
        '优雅停机保存状态',
        '收到终止信号停止读取，等待在途批次到超时，提交游标并关闭连接。强制退出要保留临时文件和错误记录。',
        '停机也是数据一致性环节',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'LogForge Agent、配置和指标接口已可联调。',
    goal: '能实现 Agent 列表、规则编辑、吞吐图表、队列告警和危险操作确认，处理离线、积压、规则错误和移动端运维。',
    guidedPractice: '模拟 Agent 离线、队列积压、规则校验失败和配置回滚，检查页面状态和操作路径。',
    independentPractice: '用键盘和窄屏完成规则下发与回滚，补齐焦点、确认、错误和表格溢出。',
    commonErrors: [
      '把危险操作做成一行小链接，误触后直接覆盖生产规则。',
      '图表只有颜色，没有数值、时间和无数据状态。',
    ],
    sourceRefs: [
      'React Documentation. https://react.dev/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'Prometheus Documentation. https://prometheus.io/docs/',
    ],
    steps: [
      [
        'Agent 列表突出健康与版本',
        '每一行显示在线状态、最后心跳、Agent 版本、配置版本、队列水位和丢弃数；离线与版本不兼容使用文字和图标共同表达。',
        '运维表先展示异常项',
      ],
      [
        '配置编辑先校验再确认',
        '编辑器实时显示 schema 错误和影响范围，提交前展示规则 diff、目标 Agent 和回滚版本。失败保留草稿。',
        '危险配置必须可比较',
      ],
      [
        '吞吐图表要可读',
        '图表包含时间范围、单位、数据来源、空状态和可访问文本摘要。颜色不是唯一状态，积压阈值用文字标注。',
        '图表也是正文内容',
      ],
      [
        '回滚操作确认影响',
        '回滚显示将恢复的版本、受影响 Agent 和潜在断点，执行后显示同步进度和失败列表。',
        '回滚不是隐藏按钮',
      ],
      [
        '键盘和窄屏完成运维',
        '规则编辑、保存、确认和回滚均可键盘操作，移动端表格改为分组列表，触控目标不小于 44px。',
        '移动端也要能排障',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'LogForge 采集主链路、控制面和前端状态已经可运行。',
    goal: '能验证协议兼容、断网、慢盘、游标损坏、内存安全、规则注入和吞吐基准，证明采集器有界且可恢复。',
    guidedPractice: '运行 ASan/UBSan/TSan、断网和慢盘测试，再让旧 Agent 接收新配置，记录错误和资源。',
    independentPractice: '完成 50MB/s 基准和故障恢复报告，包含内存峰值、队列、重复、漏采和修复证据。',
    commonErrors: [
      '只跑 Debug 构建，不测试优化构建下的未定义行为。',
      '基准只测本地回环，没有模拟网络延迟和磁盘抖动。',
    ],
    sourceRefs: [
      'Clang Sanitizers. https://clang.llvm.org/docs/index.html',
      'Google Benchmark. https://github.com/google/benchmark',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
    ],
    steps: [
      [
        '协议兼容测试覆盖旧版本',
        '旧 Agent 收到未知可选字段应忽略，缺少必需字段应明确失败。控制面不能下发超出 Agent 能力的规则。',
        '协议兼容要自动回归',
      ],
      [
        '内存安全矩阵进入 CI',
        'ASan/UBSan/TSan 分别在支持平台运行，覆盖文件轮转、队列压力、取消和停机。第一条错误栈必须归档。',
        'sanitizer 不是一次性检查',
      ],
      [
        '断网和慢盘重复注入',
        '固定网络和磁盘异常模型，观察队列、内存、丢弃和恢复时间。测试不能只依赖本机偶然负载。',
        '故障注入要可重复',
      ],
      [
        '规则安全限制输入和资源',
        '正则、路径和字段规则设置长度、复杂度和匹配时间上限，避免灾难性回溯或读取任意系统文件。',
        '配置也可能成为攻击入口',
      ],
      [
        '性能报告带资源与正确性',
        'Google Benchmark 和端到端吞吐记录 MB/s、CPU、内存、P99、重复和丢弃，固定构建和硬件。',
        '正确性不通过则不谈性能',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'LogForge 测试、sanitizer 和吞吐基线已经建立。',
    goal: '能构建 C++ 与 Go 固定制品，配置 systemd/容器、指标、日志、发布签名和回滚，并验证 Agent 与控制面兼容。',
    guidedPractice: '让 CI 因 sanitizer、协议兼容和镜像扫描分别失败一次，再发布 Collector 与控制面并演练回滚。',
    independentPractice: '交付发布记录，包含二进制 digest、编译器、配置版本、最低控制面版本、指标和回滚证据。',
    commonErrors: [
      'Agent 二进制没有版本和符号，线上崩溃无法定位。',
      '控制面先升级并下发新规则，旧 Agent 全部解析失败。',
    ],
    sourceRefs: [
      'CMake Documentation. https://cmake.org/documentation/',
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'OpenTelemetry Logs Data Model. https://opentelemetry.io/docs/specs/otel/logs/data-model/',
    ],
    steps: [
      [
        '制品包含版本和符号',
        'Collector 二进制与调试符号分开归档，产物记录编译器、C++ 标准、提交和签名。部署版本可从指标查询。',
        '线上崩溃必须可符号化',
      ],
      [
        'CI 覆盖双语言与协议矩阵',
        'C++ 构建/测试/sanitizer 与 Go 控制面测试分别运行，联合测试覆盖旧 Agent 和新控制面、新 Agent 和旧控制面。',
        '跨语言项目需要联合门禁',
      ],
      [
        'Collector 指标暴露有界状态',
        '采集速率、队列水位、丢弃、发送延迟、游标错误和版本进入指标；控制面心跳展示。日志避免输出原始业务内容。',
        '先观测资源和丢失',
      ],
      [
        '发布顺序保证兼容',
        '先发布兼容旧 Agent 的控制面，再逐步升级 Agent。配置只使用能力协商允许的字段，失败可回滚规则版本。',
        '控制面先向前兼容',
      ],
      [
        '回滚验证采集连续性',
        '回滚 Agent 或控制面后检查游标继续、队列恢复和重复可去重，执行一次真实文件采集冒烟。',
        '版本回滚不能造成漏采',
      ],
    ],
  },
  {
    name: '综合训练 · LogForge 日志采集器 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'LogForge 已部署测试环境，具备指标、日志、协议兼容和回滚能力。',
    goal: '能演练内存增长、目标断网、慢盘、游标损坏、规则爆炸和 Agent 升级失败，完成降级、恢复、对账和源码答辩。',
    guidedPractice: '同时制造后端慢响应和规则匹配变慢，观察队列、CPU、丢弃与内存，再恢复并核对游标。',
    independentPractice: '写故障报告，区分触发因素、放大因素、根因、恢复动作、重复或漏采数量和后续修复。',
    commonErrors: [
      '恢复后只看到采集继续，没有核对从断点到恢复的事件数量。',
      '只优化 CPU，没有观察队列和内存是否仍无界。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'Boost.Asio Documentation. https://www.boost.org/doc/libs/release/doc/html/boost_asio.html',
      'Clang Sanitizers. https://clang.llvm.org/docs/index.html',
    ],
    steps: [
      [
        '目标断网演练有界队列',
        '暂停接收端，观察队列达到高水位后的读取暂停或丢弃策略。恢复后按游标继续并记录重复数量。',
        '断网时内存不能增长',
      ],
      [
        '慢盘演练控制读取频率',
        '降低磁盘吞吐或注入延迟，检查轮询、CPU、队列和超时。慢盘恢复后不能重复读取已完成位置。',
        '磁盘故障不能忙等',
      ],
      [
        '游标损坏演练安全恢复',
        '篡改游标和临时文件，验证校验失败、保留现场和人工恢复路径。恢复后说明可能重复范围。',
        '损坏恢复必须可审计',
      ],
      [
        '规则爆炸演练限制资源',
        '下发高复杂度正则或超大过滤规则，确认配置校验、匹配上限和回滚有效，不拖垮 EventLoop。',
        '控制面错误不能拖死 Agent',
      ],
      [
        '答辩解释内存与一致性取舍',
        '回答 Asio 模型、有界队列、批次幂等、游标提交和协议兼容为何这样设计；用吞吐、sanitizer、断网和恢复数据支撑。',
        '系统项目答辩以资源证据为核心',
      ],
    ],
  },
];

const LOGFORGE_STEP_SUFFIXES: Readonly<Record<string, string>> = {
  '把有界内存写成硬约束': '队列高水位、硬上限和丢弃策略都要进入指标与压测。',
  '形成首版闭环': '每项非目标要说明会在什么容量或故障条件下重新评估。',
  '范围收敛到采集闭环': '规则、队列、批次和游标形成最小可恢复链路。',
  '吞吐与资源共同验收': '报告必须同时包含 MB/s、CPU、内存、P99 和丢弃率。',
  '断网和慢磁盘是必测场景': '故障注入要固定网络和磁盘模型并可持续复现。',
  '崩溃恢复检查重复与漏采': '恢复报告要列出断点、批次和可解释的重复范围。',
  '冻结规则和协议版本': '配置能力协商和最低兼容版本进入发布门禁。',
  '配置下发以声明式规则为主': 'Agent 校验失败时保留旧版本并报告稳定错误码。',
  '心跳报告资源与积压': '控制面按心跳时间判断离线，并保留最近错误摘要。',
  '运维台只展示可行动状态': '每个异常状态都要给出下一步操作和影响范围。',
  '控制面保存期望与观测状态': '配置、心跳和审计分开保存，避免覆盖历史。',
  '游标写入必须原子': '恢复时要校验内容和文件身份，失败则保留现场。',
  '事件 ID 支持去重': '同一批重发使用相同 ID，接收端才能安全去重。',
  '配置版本不可变': '每次下发生成新版本，回滚只是切换引用。',
  '迁移兼容旧 Agent': '新字段保持可选，能力协商决定是否下发。',
  'Collector 按输入、处理、输出分层': '跨线程对象用明确所有权和生命周期管理。',
  '控制面和 Collector 独立发布': '兼容矩阵必须覆盖双版本组合。',
  'README 跑通注册到发送': '失败场景也要给出命令、日志和预期错误。',
  '队列容量和背压策略显式': '达到硬上限时必须停止读取或按策略丢弃。',
  '批次发送与游标分离': '接收成功和游标提交之间允许可去重重复。',
  '慢盘和文件轮转稳定处理': '比较 inode、大小和头部指纹后再切换文件。',
  '优雅停机保存状态': '停机等待在途批次、提交游标并记录超时。',
  'Agent 列表突出健康与版本': '异常项应优先排序并显示最后心跳。',
  '配置编辑先校验再确认': '提交前显示 diff、影响 Agent 和回滚版本。',
  '吞吐图表要可读': '图表提供单位、时间范围、阈值和文字摘要。',
  '回滚操作确认影响': '执行后展示同步进度和失败 Agent 列表。',
  '键盘和窄屏完成运维': '移动端表格改为分组列表并保持触控目标。',
  '协议兼容测试覆盖旧版本': '未知字段、缺失字段和能力不足都要有样例。',
  '内存安全矩阵进入 CI': 'ASan、UBSan 和 TSan 分工运行并归档错误栈。',
  '断网和慢盘重复注入': '观察队列、内存、丢弃和恢复时间是否有界，并记录关键指标。',
  '规则安全限制输入和资源': '正则长度、复杂度和单次匹配时间都要设上限。',
  '性能报告带资源与正确性': '必须先通过功能与恢复测试，再比较性能。',
  '制品包含版本和符号': '二进制、调试符号和构建 ID 要一起归档。',
  'Collector 指标暴露有界状态': '队列、丢弃、游标错误和版本必须可查询。',
  '发布顺序保证兼容': '控制面先支持旧 Agent，再逐步升级采集端。',
  '回滚验证采集连续性': '回滚后执行真实文件采集并核对重复范围。',
  '目标断网演练有界队列': '恢复后检查队列下降、内存回落并保留水位快照。',
  '慢盘演练控制读取频率': '慢盘恢复后不能重复读取已完成偏移，并记录恢复时间。',
  '游标损坏演练安全恢复': '恢复动作必须记录可能重复的数据范围和人工确认记录。',
  '规则爆炸演练限制资源': '配置校验和回滚必须阻止 EventLoop 被拖垮。',
  '答辩解释内存与一致性取舍': '回答要引用 sanitizer、吞吐和故障恢复数据。',
};

export const PROGRAMMING_PROJECT_TRAINING_BATCH_06_COURSES =
  LOGFORGE_COURSES_BASE.map((course) => ({
    ...course,
    steps: course.steps.map((step) => {
      const suffix = LOGFORGE_STEP_SUFFIXES[step[0]];
      return [step[0], suffix ? `${step[1]} ${suffix}` : step[1], step[2]] as const;
    }),
  }));
