// P15 综合训练第五批手写样板：Nimbus 预约票务 10 个阶段。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const NIMBUS_COURSES_BASE: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · Nimbus 预约票务 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '理解时间、库存和订单基础，能设计简单 HTTP API。',
    goal: '能区分预约用户、运营、客服和值班 SRE 的任务，建立场馆、时段、库存、预约、支付和取消的业务流程，并识别时间、并发和未知结果风险。',
    guidedPractice: '模拟用户抢最后一张票、运营关闭时段、客服查重复预约和 SRE 处理 Redis 故障，记录输入、反馈、失败代价和人工兜底。',
    independentPractice: '交付用户任务卡、时段预约状态图和风险清单，覆盖超卖、重复预约、支付超时、取消和时区变化。',
    commonErrors: [
      '只设计“选择时段并支付成功”路径，没有说明库存何时占用和超时释放。',
      '把日期时间当成本地字符串，忽略场馆时区、夏令时和跨日时段。',
    ],
    sourceRefs: [
      'The Go Programming Language Documentation. https://go.dev/doc/',
      'PostgreSQL Concurrency Control. https://www.postgresql.org/docs/current/mvcc.html',
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
    ],
    steps: [
      [
        '按角色拆预约任务',
        '用户要看到可预约时段、剩余容量和明确支付结果；运营要调整容量、关闭时段和处理异常；客服要定位重复预约和退款；SRE 要判断高峰、依赖故障和 Pod 驱逐的影响。每个角色写成功证据与操作入口。',
        '角色任务必须覆盖异常和人工处理',
      ],
      [
        '把时段与库存分开建模',
        '场馆拥有地点和时区，时段拥有开始结束时间和容量，库存记录可用、预占和已确认数量。用户提交预约时先占位，支付成功再确认，超时或取消释放，所有时间统一存储为 UTC。',
        '时区和库存是业务核心',
      ],
      [
        '记录未知支付结果',
        '支付超时后不能直接认定失败，预约应保持预占等待主动查询或回调。重复回调以支付流水幂等，取消和退款必须根据最终状态执行。',
        '未知结果需要可查询的中间状态',
      ],
      [
        '识别容量与热点',
        '热门时段可能瞬间流量很高，数据库行锁、连接池、Redis 和 Pod 扩缩都会成为瓶颈。先根据预约峰值和单次事务成本估算容量，再设计限流和排队。',
        '并发问题不只是库存数量',
      ],
      [
        '形成首版闭环',
        '首版包含场馆、时段、库存、预约、取消、模拟支付回调和运营容量调整；不做选座图、真实支付和跨区域多活。每个非目标写清风险与重新评估条件。',
        '首版闭环必须可对账',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 Nimbus 角色任务、预约状态和风险清单。',
    goal: '能把首版限定为场馆、时段、库存、预约、取消和模拟支付，写出并发抢位、重复提交、超时释放、取消补偿、P95 和恢复的可执行验收。',
    guidedPractice: '为最后一张票并发抢购、重复预约、支付回调重复和关闭时段写 Given/When/Then，并定义观察数据库和用户界面的指标。',
    independentPractice: '交付验收矩阵、压测目标和容量假设，每条包含触发、观察值、通过线、证据和失败修复动作。',
    commonErrors: [
      '只写库存不能小于零，没有定义同一预约被重复确认和取消后的结果。',
      '只测单个 Pod，没有覆盖扩容后数据库连接池和热点行锁。',
    ],
    sourceRefs: [
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
      'KEDA Documentation. https://keda.sh/docs/',
    ],
    steps: [
      [
        'MVP 收敛到可验证闭环',
        '首版必须能查询场馆与时段、创建预占、模拟支付、确认或取消预约、运营调整容量和查询预约状态。无支付和付款中状态要明确显示，不能只保留成功页面。',
        '业务状态必须完整',
      ],
      [
        '并发验收使用最后库存',
        '让多个请求同时争抢最后一个容量，通过数据库最终可用、预占和确认数量判断。成功数只能一个，其他请求得到稳定冲突错误。',
        '并发验证检查最终账实',
      ],
      [
        '幂等验收覆盖重复请求',
        '同一用户和幂等键重复提交只返回原预约，同一支付流水重复回调只确认一次，取消重复执行结果不变。错误正文区分幂等冲突和库存不足。',
        '重复请求必须有同一业务结果',
      ],
      [
        '质量和容量写成数字',
        '定义高峰并发、预约 P95、错误率、占位释放时间和数据库连接池上限，再用压测基线验证。目标要绑定数据规模、Pod 数量和依赖配置。',
        '容量目标必须可复测',
      ],
      [
        '冻结带证据的范围',
        '新增功能要说明影响哪个状态、库存事务和容量目标。没有并发和恢复验收的场景不进入首版。',
        '范围变更更新状态机',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Nimbus MVP、状态机和并发验收。',
    goal: '能定义场馆、时段、预约、支付和运营接口，处理幂等键、库存冲突、未知支付、取消、时区和分页，并让前端稳定呈现状态。',
    guidedPractice: '写出创建预约、支付回调、取消和调整容量接口，再模拟重复提交、库存不足、支付超时和关闭时段。',
    independentPractice: '交付 API 契约、错误码表、SSE/轮询或查询策略和前端请求矩阵，覆盖所有中间状态。',
    commonErrors: [
      '创建预约返回 200 但没有幂等语义，重试生成第二条记录。',
      '支付失败和支付结果未知共用同一个错误码，前端无法决定是否释放库存。',
    ],
    sourceRefs: [
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'RFC 9110 HTTP Semantics. https://www.rfc-editor.org/rfc/rfc9110',
      'IANA Time Zone Database. https://www.iana.org/time-zones',
    ],
    steps: [
      [
        '资源与动作语义稳定',
        'venues、slots、reservations 和 payments 使用资源路径；创建预约和取消属于明确状态动作。每个接口声明权限、幂等和失败状态。',
        '资源边界对应业务生命周期',
      ],
      [
        '幂等键与用户绑定',
        '创建预约要求用户和 Idempotency-Key 唯一，保存请求摘要和首次结果。不同用户复用相同键不能共享预约。',
        '幂等作用域必须包含主体',
      ],
      [
        '时间字段带时区和绝对时间',
        'API 同时返回 UTC 开始时间和场馆时区、显示时区，前端用统一格式化展示。跨日、夏令时变化和关闭时段不能依赖客户端本地时区猜测。',
        '服务器时间语义优先',
      ],
      [
        '错误码支持恢复',
        '409 表示库存或状态冲突，422 表示输入校验失败，429 表示限流，503 表示支付或依赖暂不可用；未知支付使用明确业务状态和查询接口，不混成失败。',
        '错误应指导下一步动作',
      ],
      [
        '契约样例覆盖状态转换',
        '创建、等待支付、确认、取消、超时关闭和退款各有一致请求响应。前端按 state 渲染，不解析自由文本决定是否重试。',
        '状态是稳定前端契约',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Nimbus API、预约状态和幂等要求。',
    goal: '能设计场馆、时段、库存、预约、支付、取消和审计模型，用条件更新、唯一约束、超时扫描和迁移保护不超卖与不重复。',
    guidedPractice: '为最后库存设计条件更新和唯一预约约束，再模拟重复支付回调和取消超时扫描。',
    independentPractice: '交付 ER 图、约束、索引和迁移计划，覆盖预约释放、历史回填和容量调整。',
    commonErrors: [
      '库存单独一列先读后写，应用层判断无法阻止并发覆盖。',
      '取消直接删除预约，支付和客服审计失去依据。',
    ],
    sourceRefs: [
      'PostgreSQL Locking. https://www.postgresql.org/docs/current/explicit-locking.html',
      'Redis Documentation. https://redis.io/docs/latest/',
      'Testcontainers for Go. https://golang.testcontainers.org/',
    ],
    steps: [
      [
        '预约与库存记录同事务',
        '创建预约时在同一事务内插入预约并条件更新库存，库存行使用 version 或 available 条件。受影响行数为零返回冲突，不能先查后改。',
        '判断和写入必须原子',
      ],
      [
        '唯一约束保护幂等',
        '预约表对 user_id 与 idempotency_key 建唯一索引，支付表对 provider_trade_no 建唯一索引，取消记录以预约和版本唯一。冲突返回已有结果。',
        '幂等需要数据库最后防线',
      ],
      [
        '状态转换带版本',
        '预约保存 version、expires_at 和 state，确认与取消使用条件更新。旧回调不能把已取消预约确认，过期扫描也不能关闭已支付预约。',
        '并发状态转换需要版本',
      ],
      [
        '索引服务查询与扫描',
        '按场馆时段查询、用户预约、过期预占扫描和支付回调建立不同索引。扫描任务分批并记录处理量，避免长时间锁表。',
        '定时任务也要容量设计',
      ],
      [
        '迁移保留历史兼容',
        '新增时区、版本或幂等列先提供默认值和回填，旧新应用并存都能读写。容量调整作为审计记录而不是直接覆盖历史值。',
        '迁移必须支持双版本运行',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已有 Nimbus 数据模型、状态机与 API 契约。',
    goal: '能建立 Go API、React 管理端和本地 PostgreSQL、Redis、Kafka 环境，固定配置、迁移、健康检查和测试入口。',
    guidedPractice: '从空目录创建 Go 服务、React 页面和 Compose 依赖，跑通一次预约、模拟支付和取消。',
    independentPractice: '删除生成物后按 README 重建，并验证数据库、Redis、Kafka 任一不可用时的启动或降级提示。',
    commonErrors: [
      '把连接池和超时使用库默认值，压测时先被数据库连接耗尽。',
      '本地使用 SQLite 替代 PostgreSQL，错过条件更新和锁行为。',
    ],
    sourceRefs: [
      'Docker Compose Documentation. https://docs.docker.com/compose/',
      'Gin Web Framework. https://gin-gonic.com/docs/',
      'React Documentation. https://react.dev/',
    ],
    steps: [
      [
        '领域与适配器分层',
        '预约状态和库存规则放在领域服务，HTTP、PostgreSQL、Redis 和 Kafka 是适配器；handler 只做解析、鉴权调用和错误映射，避免业务散落在路由。',
        '路由不是领域层',
      ],
      [
        '本地依赖固定真实版本',
        'Compose 固定 PostgreSQL、Redis 和 Kafka tag，初始化迁移、测试数据和健康检查。集成测试使用 Testcontainers 或同一配置，不用 SQLite 模拟事务语义。',
        '本地依赖匹配生产',
      ],
      [
        '配置显式验证',
        '数据库 DSN、连接池、Redis、Kafka 和端口来自环境变量，启动时检查必需项和范围。日志输出版本但不输出 DSN 秘密。',
        '启动失败要指出缺失配置',
      ],
      [
        '健康检查分层',
        '存活检查只看进程，准备检查数据库、迁移和必要配置；Redis 或 Kafka 故障是否阻止接流量要按业务降级策略决定。',
        '探针语义不能一刀切',
      ],
      [
        '一条命令完成冒烟',
        'README 写出依赖启动、迁移、服务启动、创建预约、支付回调和取消命令。新成员从空目录执行后得到同一状态。',
        '首次运行路径必须可复制',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Nimbus 本地环境、库存迁移和预约接口已可运行。',
    goal: '能实现原子占位、幂等创建、支付回调、超时释放、取消和通知，处理数据库锁、Redis 故障、未知支付和队列积压。',
    guidedPractice: '并发预约最后一张票，再让支付回调重复和超时扫描同时发生，观察预约与库存最终状态。',
    independentPractice: '为 Redis 故障和 Kafka 中断各设计降级与恢复，证明不会超卖或重复通知。',
    commonErrors: [
      '占位成功后 Redis 缓存失败导致整个预约回滚，数据库与缓存状态矛盾。',
      '超时扫描直接关闭支付中预约，晚到成功回调无处恢复。',
    ],
    sourceRefs: [
      'Go database/sql. https://pkg.go.dev/database/sql',
      'PostgreSQL Concurrency Control. https://www.postgresql.org/docs/current/transaction-iso.html',
      'Apache Kafka Documentation. https://kafka.apache.org/documentation/',
    ],
    steps: [
      [
        '原子占位与预约创建',
        '条件更新库存并插入预约在同一事务完成，失败回滚。幂等键先查或依赖唯一约束，重复请求返回原预约而不是再次扣库存。',
        '预约创建是一个事务',
      ],
      [
        '支付回调幂等确认',
        '回调校验签名、金额和预约状态，支付流水唯一约束防止重复。成功确认更新预约和库存确认量，发布事件的 Outbox 同事务提交。',
        '支付成功只能确认一次',
      ],
      [
        '超时释放条件化执行',
        '扫描只关闭已过期且仍待支付的预约，更新预约状态并返回预占量。与支付回调竞争时由版本和状态条件决定唯一胜者。',
        '扫描不能覆盖新状态',
      ],
      [
        '缓存不承担真相',
        'Redis 可缓存时段余量，但数据库库存是权威。缓存失败回源数据库，写操作先提交数据库再删除缓存，不能用缓存计数替代事务。',
        '缓存只是一份提示',
      ],
      [
        '通知失败不阻塞交易',
        '确认或取消后通过 Outbox 发布消息，通知服务幂等消费。Kafka 中断可积压和重放，交易状态仍可从数据库查询。',
        '通知是派生副作用',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Nimbus 库存、预约、支付和取消接口已可联调。',
    goal: '能实现时段选择、预约确认、支付结果、取消和运营容量调整页面，处理倒计时、库存变化、未知支付、限流和移动端操作。',
    guidedPractice: '完成抢最后一个时段、支付超时、取消和运营关闭时段四条路径，检查页面状态和用户恢复入口。',
    independentPractice: '用键盘和 320px 视口完成预约与取消，补齐焦点、错误、倒计时和触控目标。',
    commonErrors: [
      '前端拿到剩余库存后自行减一，接口冲突时页面仍显示预约成功。',
      '倒计时结束后直接显示失败，不查询服务端预约最终状态。',
    ],
    sourceRefs: [
      'React Documentation. https://react.dev/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'MDN Intl.DateTimeFormat. https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat',
    ],
    steps: [
      [
        '库存与预约结果以服务端为准',
        '时段余量用于展示，提交后以接口返回预约状态为准。库存冲突显示刷新和选择其他时段，不能乐观宣布成功。',
        '客户端不能自行扣库存',
      ],
      [
        '支付中状态允许查询恢复',
        '倒计时结束进入结果确认中，页面通过查询获取待支付、已确认或关闭状态。未知结果不能显示成失败。',
        '倒计时不是支付结论',
      ],
      [
        '取消操作说明后果',
        '取消前显示所属时段、预约号和退款或释放状态，提交中防重复。取消成功后刷新库存和订单，失败保留重试入口。',
        '高风险动作需要确认',
      ],
      [
        '运营容量调整可审计',
        '运营页面显示当前容量、已确认和预占，调整需要原因和确认，成功后展示审计记录。不能直接编辑其他用户预约状态。',
        '后台操作也要有权限和审计',
      ],
      [
        '键盘与移动端完成主流程',
        '时段卡使用按钮语义，错误关联字段，动态余量用适度 aria-live。320px 下时间、价格、余量和主按钮不重叠。',
        '移动端优先保证抢位效率',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Nimbus 主流程、并发事务和前端恢复路径已经可运行。',
    goal: '能验证并发库存、重复请求、超时竞争、对象授权、限流、数据库锁和高峰 P95，并用故障注入证明降级与恢复。',
    guidedPractice: '并发抢最后一张票并同时发送重复支付回调和取消，记录成功数、冲突数、锁等待和最终库存。',
    independentPractice: '完成高峰压测与安全审查，修复连接池、热点锁或越权问题并保存前后证据。',
    commonErrors: [
      '压测只发查询请求，没有模拟真实占位、支付和取消事务。',
      '测试用户能通过修改预约 ID 查看他人预约。',
    ],
    sourceRefs: [
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'Playwright Documentation. https://playwright.dev/docs/intro',
      'Go Diagnostics. https://go.dev/doc/diagnostics',
    ],
    steps: [
      [
        '领域测试覆盖状态不变量',
        '预约不能超容量，确认和取消只能从合法状态进入，重复请求返回同一结果。领域测试不依赖网络和数据库。',
        '状态机先独立验证',
      ],
      [
        '真实数据库并发测试',
        '使用 PostgreSQL 集成测试并发占位、支付和超时扫描，断言最终库存、预约和支付一致。测试必须可重复清理数据。',
        '并发测试要用真实事务',
      ],
      [
        '安全覆盖对象和运营边界',
        '用户不能读取或取消他人预约，运营接口需要角色和场馆范围，日志不泄露支付和身份信息。',
        '每个资源入口验证归属',
      ],
      [
        '压测模拟混合业务',
        '压测比例包含查询、占位、支付、取消和运营调整，记录 P95/P99、错误率、数据库连接、锁等待和 Redis 命中。',
        '只压查询会得出虚假容量',
      ],
      [
        '故障注入验证降级',
        'Redis 不可用回源数据库，Kafka 中断保留 Outbox，Pod 驱逐后未完成请求可重试。恢复后对账预约与库存。',
        '降级后仍需业务一致',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Nimbus 测试、压测基线和降级策略已经建立。',
    goal: '能构建 distroless Go 镜像，配置探针、资源、HPA/KEDA、数据库和 Redis 依赖，并建立预约、库存、支付和队列指标及回滚流程。',
    guidedPractice: '让 CI 因并发测试和镜像扫描失败一次，再完成测试环境发布和一次配置回滚。',
    independentPractice: '交付发布记录，包含镜像 digest、迁移版本、容量、冒烟、仪表盘和回滚证据。',
    commonErrors: [
      '扩容 Pod 但数据库连接池不变，新增实例迅速耗尽数据库连接。',
      '只按 CPU 扩容，Kafka 积压或请求排队时无法及时增加消费者。',
    ],
    sourceRefs: [
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'KEDA Documentation. https://keda.sh/docs/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '构建最小 Go 运行镜像',
        '多阶段构建静态二进制，运行层使用 distroless 或最小镜像、非 root、只读文件系统和固定 tag，产物记录 digest 与 SBOM。',
        '镜像只包含运行需求',
      ],
      [
        '容量与连接池一起扩缩',
        'HPA 根据请求或 CPU，KEDA 根据 Kafka 积压；数据库连接上限按实例数和总配额规划，扩 Pod 前先验证数据库容量。',
        '扩容不是无限增加实例',
      ],
      [
        '探针与优雅停机保护发布',
        '就绪探针验证迁移与关键依赖，存活探针检查进程，终止时先停止接收请求再等待在途预约事务完成。',
        '滚动发布需要连接排空',
      ],
      [
        '业务指标进入仪表盘',
        '观察预约成功率、库存冲突、待支付、超时释放、支付回调、Kafka lag 和数据库锁等待。日志带预约号和 requestId。',
        '从用户和库存视角监控',
      ],
      [
        '发布和回滚都可验证',
        '灰度后先做查询、占位、支付和取消冒烟，再扩大流量；失败时回滚镜像和配置，并核对预约、库存和消息积压。',
        '回滚后仍要对账',
      ],
    ],
  },
  {
    name: '综合训练 · Nimbus 预约票务 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'Nimbus 已部署测试环境，具备并发、限流、消息和回滚能力。',
    goal: '能演练热门时段热点、Redis 故障、Kafka 积压、数据库连接耗尽、Pod 驱逐和错误扩容，完成降级、恢复与容量答辩。',
    guidedPractice: '制造热门时段流量和 Redis 故障，观察数据库压力、限流、错误码和恢复后的库存一致性。',
    independentPractice: '写故障报告，包含时间线、容量瓶颈、错误率、恢复动作、对账结果和后续 ADR。',
    commonErrors: [
      '故障恢复后只确认接口返回 200，没有核对预占、确认和取消数量。',
      '复盘只归因流量大，不分析热点锁、连接池和重试如何放大。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'Kubernetes Debugging. https://kubernetes.io/docs/tasks/debug/',
      'Go Diagnostics. https://go.dev/doc/diagnostics',
    ],
    steps: [
      [
        '热点时段演练验证限流',
        '集中流量抢同一时段，记录成功、冲突、429、数据库锁等待和 P99。限流应保护系统并返回可重试时间。',
        '过载时主动拒绝优于雪崩',
      ],
      [
        'Redis 故障回源演练',
        '关闭 Redis 后库存查询回源数据库，确认缓存不可用不会改变预约真相。恢复后删除旧缓存并核对余量。',
        '缓存故障不能阻止交易',
      ],
      [
        'Kafka 积压与通知恢复',
        '停止消费者制造积压，恢复后按预约和支付流水去重，检查通知最终状态。交易不能被消息积压阻塞。',
        '消息恢复需要幂等',
      ],
      [
        '数据库连接耗尽演练',
        '降低连接池或增加慢查询，观察排队、超时和 Pod 状态，修复查询或连接配置后再压测。',
        '先找饱和资源再扩实例',
      ],
      [
        '答辩用容量与一致性证据',
        '解释条件更新、幂等键、状态机、限流和 KEDA 选择，说明高峰容量、数据库上限和剩余风险，并用压测与演练数据支撑。',
        '预约系统答辩以不超卖为核心',
      ],
    ],
  },
];

const NIMBUS_STEP_SUFFIXES: Readonly<Record<string, string>> = {
  '记录未知支付结果': '支付渠道查询还应记录 traceId、查询时间和下一次重试时间。',
  '形成首版闭环': '每项非目标都要绑定一个未来触发条件和重新评估负责人。',
  '并发验收使用最后库存': '测试要保存并发请求数、锁等待时间和最终账实数量。',
  '幂等验收覆盖重复请求': '相同键不同正文必须返回冲突，而不是静默复用旧预约。',
  '质量和容量写成数字': '压测同时记录数据库连接、限流拒绝率和预约 P99。',
  '冻结带证据的范围': '任何延期都要更新风险清单、验收矩阵和负责人，并定期复核。',
  '幂等键与用户绑定': '幂等键在同一用户范围内不可复用，跨用户必须隔离。',
  '契约样例覆盖状态转换': '未知支付状态必须保留可查询、可重试和可人工处理入口。',
  '索引服务查询与扫描': '过期扫描索引要支持按状态和过期时间分批遍历并记录游标。',
  '迁移保留历史兼容': '回填期间要允许旧新字段双读，并保存校验结果。',
  '健康检查分层': 'Redis 故障是否影响就绪状态要由明确的降级策略决定。',
  '一条命令完成冒烟': '脚本输出预约号、支付结果和最终库存供人工复核。',
  '原子占位与预约创建': '唯一约束冲突应返回原预约，而不是再次扣减库存。',
  '支付回调幂等确认': '回调校验失败要保留原始请求摘要和安全审计记录。',
  '超时释放条件化执行': '释放动作要记录预约版本、批次数和释放数量。',
  '缓存不承担真相': '缓存删除失败时由短 TTL 和数据库回源共同兜底。',
  '通知失败不阻塞交易': '通知消息必须携带预约号、事件 ID 和可重放时间。',
  '库存与预约结果以服务端为准': '冲突响应要给出刷新余量和选择其他时段的明确动作。',
  '支付中状态允许查询恢复': '轮询要有退避上限，并允许用户返回订单查看最终结果。',
  '取消操作说明后果': '取消成功后还要刷新支付、退款和库存释放状态。',
  '运营容量调整可审计': '调整前后的容量、原因和操作者都要进入审计日志。',
  '键盘与移动端完成主流程': '时间、余量和价格要按同一条阅读顺序展示且触控目标达标。',
  '领域测试覆盖状态不变量': '每个非法状态转换都要有独立用例和稳定错误码。',
  '真实数据库并发测试': '测试数据必须隔离，失败后可以安全清理和重跑。',
  '安全覆盖对象和运营边界': '运营权限还要限制到具体场馆、时段、动作、审计和日志。',
  '压测模拟混合业务': '压测失败样本要保留请求、数据库状态和日志时间线。',
  '故障注入验证降级': '恢复后执行库存、预约、支付和取消总数对账。',
  '探针与优雅停机保护发布': '终止前要等待在途事务提交或回滚，并停止新连接。',
  '发布和回滚都可验证': '回滚后还要观察库存冲突、支付回调延迟和队列积压。',
  '热点时段演练验证限流': '限流响应应包含重试时间、错误码和 requestId。',
  'Redis 故障回源演练': '恢复后要清理不一致缓存键并核对数据库余量。',
  'Kafka 积压与通知恢复': '消费者恢复前要限制并发，避免瞬间打满数据库。',
  '数据库连接耗尽演练': '修复后重新测量连接水位、排队时间、P99 和恢复负责人。',
  '答辩用容量与一致性证据': '每个架构选择都要能追溯到压测、故障注入或事故数据。',
};

export const PROGRAMMING_PROJECT_TRAINING_BATCH_05_COURSES =
  NIMBUS_COURSES_BASE.map((course) => ({
    ...course,
    steps: course.steps.map((step) => {
      const suffix = NIMBUS_STEP_SUFFIXES[step[0]];
      return [step[0], suffix ? `${step[1]} ${suffix}` : step[1], step[2]] as const;
    }),
  }));
