// P15 综合训练第三批手写样板：Orbit 内容社区微服务 10 个阶段。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const ORBIT_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · Orbit 内容社区微服务 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '完成一个全栈单体项目，理解发布、Feed、搜索和通知的基础流程。',
    goal: '能区分创作者、读者、审核员和 SRE 的任务，建立从发布到 Feed、搜索、互动和通知的事件链，并识别哪些边界值得拆成独立服务。',
    guidedPractice: '模拟一次内容发布、一次审核通过、一次 Feed 拉取和一次通知失败，记录每个角色的输入、可观察反馈和失败代价。',
    independentPractice: '交付角色任务卡、内容生命周期图和拆分判据表，说明独立变化、独立伸缩和故障隔离分别由哪些证据支持。',
    commonErrors: [
      '按 controller、service、repository 等技术层拆服务，而不是按业务所有权和变化节奏。',
      '只看发布成功，没有定义审核拒绝、搜索延迟和通知失败时用户看到什么。',
    ],
    sourceRefs: [
      'Spring Cloud Gateway. https://docs.spring.io/spring-cloud-gateway/reference/',
      'Apache Kafka Documentation. https://kafka.apache.org/documentation/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '按角色写清楚社区任务',
        '创作者关注发布是否成功、内容何时可见和审核反馈；读者关注 Feed 是否相关、搜索是否找得到；审核员要定位违规证据并执行下架；SRE 要判断单服务故障是否影响主流程。每个任务写触发条件、成功证据和失败后的替代路径。',
        '角色任务要连接到内容生命周期',
      ],
      [
        '画出内容从草稿到通知的链路',
        '内容先进入草稿，提交后进入待审核或已发布，审核结果影响 Feed 与搜索索引，互动产生通知，下架还要清理外部索引。每一步记录事件、所有者、可重复动作和可见状态，避免把数据库提交误当成整个社区已更新。',
        '数据库状态不是完整业务结果',
      ],
      [
        '用证据判断是否拆服务',
        '拆分需要独立变化、独立伸缩或故障隔离证据，例如 Feed 读流量远高于发布写流量、搜索索引需要独立扩容、通知失败不应阻塞发布。若只是一组代码文件不同，应先保持模块化单体并建立清晰边界。',
        '服务数量不是成熟度指标',
      ],
      [
        '记录失败对用户的影响',
        'Feed 不可用时可回退最新内容列表，搜索延迟时可显示“索引更新中”，通知失败不应影响发布成功，审核服务故障应停止公开新内容而不是静默放行。每个降级都必须有可见状态和恢复动作。',
        '降级不是隐藏错误',
      ],
      [
        '形成首版边界',
        '首版包含身份、发布、基础 Feed、关键词搜索、审核和通知；不做推荐模型训练、Service Mesh 和无边界全库搜索。每个非目标写清原因、风险和重新评估条件。',
        '首版边界服务于可验证闭环',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 Orbit 角色任务卡、内容生命周期和拆分判据。',
    goal: '能把首版限定为身份、发布、Feed、搜索、审核和通知闭环，写出事件重复、服务超时、索引延迟、通知积压和降级的可执行验收。',
    guidedPractice: '把每个服务写成“负责什么、不负责什么、失败时谁降级”，再为 Feed P95、通知幂等和 Trace 覆盖写验收场景。',
    independentPractice: '交付一张跨服务验收矩阵，每条包含输入、触发服务、可观察状态、通过线、证据和恢复动作。',
    commonErrors: [
      '只写服务列表，没有写服务失败时主流程如何继续。',
      '把最终一致写成“等一会儿就好”，没有延迟上限和修复入口。',
    ],
    sourceRefs: [
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'RFC 9110 HTTP Semantics. https://www.rfc-editor.org/rfc/rfc9110',
      'OpenTelemetry Semantic Conventions. https://opentelemetry.io/docs/specs/semconv/',
    ],
    steps: [
      [
        '定义每个服务的责任边界',
        '身份服务负责登录、会话和用户状态；内容服务拥有草稿、发布和审核状态；Feed 服务拥有个性化读取模型；搜索服务拥有倒排索引；通知服务消费事件并投递消息。每个服务明确自己的数据和失败域。',
        '数据所有者就是服务边界',
      ],
      [
        '把主流程转成可观测场景',
        '发布成功要能在内容服务查询到状态，Kafka 事件进入 Feed 和搜索，通知失败仍保留发布成功。读者打开 Feed 要看到更新延迟提示，搜索索引滞后要有时间和告警。',
        '最终一致必须有时间窗口',
      ],
      [
        '验收重复和乱序',
        '同一内容发布事件重复消费不能生成重复 Feed 项或通知，旧版本审核事件不能覆盖新状态。事件 schema 带 version 和 occurredAt，消费者按内容 ID、事件 ID 和版本执行幂等。',
        '消息至少一次要求消费去重',
      ],
      [
        '失败降级写入范围',
        'Feed 服务超时回退最新内容列表，搜索服务故障保留关键词按钮但显示暂不可用，通知积压不阻塞发布，审核服务不可用时新内容保持待审核。每个降级要有负责人、指标和恢复条件。',
        '降级必须可解释和可恢复',
      ],
      [
        '冻结可测试的首版闭环',
        '任何新增能力必须说明它服务哪条角色任务、属于哪个服务、增加哪种一致性问题。没有事件所有权、失败域和验收证据的需求不进入首版，并由产品、架构和运维共同确认。',
        '范围变更必须带故障分析',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Orbit 服务责任、内容生命周期和首版验收。',
    goal: '能设计 BFF 聚合接口、内部服务契约和领域事件 schema，处理版本兼容、鉴权、分页、降级响应与 requestId 传播。',
    guidedPractice: '为发布、Feed、搜索和通知写出 BFF 响应与内部事件样例，再模拟字段新增、消费者未知字段和旧版本事件。',
    independentPractice: '交付 API 与事件目录、兼容规则和前端请求矩阵，覆盖加载、空、无权限、依赖超时和降级状态。',
    commonErrors: [
      'BFF 直接暴露多个服务字段和内部错误，让前端承担协调和重试。',
      '事件删除或改变字段含义，消费者升级顺序没有兼容方案。',
    ],
    sourceRefs: [
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'Kafka Schema Registry. https://docs.confluent.io/platform/current/schema-registry/index.html',
      'gRPC Documentation. https://grpc.io/docs/',
    ],
    steps: [
      [
        'BFF 聚合用户任务而不是服务列表',
        'Feed 页面响应需要内容摘要、作者信息、互动状态和降级标记，BFF 负责并行调用并合成视图，内部服务仍保留各自契约。BFF 不能变成第二个业务数据库，也不能隐藏权限错误。',
        '聚合层只做边界转换',
      ],
      [
        '内部契约明确超时和错误',
        '内部 REST 或 gRPC 定义请求、响应、deadline、重试条件和错误码。调用方区分不可用、超时、限流和业务拒绝，只有幂等读请求才允许自动重试。',
        '超时预算向调用链传播',
      ],
      [
        '事件 schema 只做兼容演进',
        '新增可选字段通常兼容，删除字段、修改语义和复用编号需要新版本。消费者忽略未知字段，生产者保留事件 ID、聚合 ID、版本和发生时间。',
        '事件契约需要版本和所有者',
      ],
      [
        '权限信息进入每个读取边界',
        'BFF 先验证会话，再把主体和 requestId 传给内部服务；内容服务和搜索服务仍要按可见性、租户和审核状态过滤，不能因为来自内网就跳过授权。',
        '内网调用仍需授权',
      ],
      [
        '前端只依赖 BFF 用户契约',
        '前端请求矩阵覆盖首次加载、空 Feed、搜索无结果、审核中、服务降级和重试。字段和状态由契约解释，前端不从多个内部服务猜组合逻辑。',
        '前端可见契约保持稳定',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Orbit 服务与事件契约，理解 Kafka、Redis、PostgreSQL 和搜索索引。',
    goal: '能为身份、内容、Feed、搜索和通知建立独立数据所有权，用 Outbox、幂等表、版本字段和索引迁移保证最终一致和故障恢复。',
    guidedPractice: '为发布事件到 Feed、搜索和通知设计 Outbox、消费幂等表和索引版本，再制造重复事件与旧版本覆盖。',
    independentPractice: '交付数据所有权表、事件流图、迁移计划和查询索引，覆盖旧数据回填、重建索引和消息重放。',
    commonErrors: [
      '多个服务共享一张内容表，表面上拆服务，实际仍无法独立发布。',
      'Feed 和搜索只按事件追加，不保存版本，重复或乱序后无法判断最新状态。',
    ],
    sourceRefs: [
      'PostgreSQL Documentation. https://www.postgresql.org/docs/',
      'Redis Documentation. https://redis.io/docs/latest/',
      'OpenSearch Documentation. https://docs.opensearch.org/',
    ],
    steps: [
      [
        '数据所有权按服务切开',
        '身份服务拥有用户和会话，内容服务拥有草稿、发布和审核，通知服务拥有投递记录，Feed 与搜索保存可重建投影。跨服务只传 ID 和事件，不直接读取对方数据库。',
        '每个数据只有一个写所有者',
      ],
      [
        'Outbox 与内容事务同提交',
        '发布或审核状态更新与 Outbox 事件在同一数据库事务中提交，发布器异步投递 Kafka，成功后标记发送时间。服务崩溃后可以重放未发送事件。',
        '可靠事件依赖本地事务',
      ],
      [
        '消费者用事件版本幂等写入',
        'Feed 和搜索投影保存内容 ID、事件版本和更新时间，旧事件不覆盖新版本；通知表保存 event_id 和 content_id 唯一约束，重复消费只返回已处理结果。',
        '幂等键和版本缺一不可',
      ],
      [
        'Feed 与搜索是可重建投影',
        'Feed 索引可以用内容快照和关系重建，OpenSearch 索引可以全量重建后别名切换。保存重建游标、索引版本和失败位置，避免故障时无路可退。',
        '投影必须可重建',
      ],
      [
        '迁移按兼容顺序执行',
        '先新增事件字段和索引版本，双写或双读验证，再回填历史内容，最后删除旧路径。旧消费者和新消费者在过渡期必须都能处理同一事件，并记录数据校验结果。',
        '服务发布与数据迁移成对设计',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已有 Orbit 数据所有权、事件契约和迁移计划。',
    goal: '能建立多服务工作区、共享契约包和本地编排，固定每个服务端口、健康检查、数据库、Kafka topic 与 Trace 配置，并避免共享内部代码。',
    guidedPractice: '创建 gateway、identity、content、feed、search 和 notification 服务，用 Docker Compose 启动 PostgreSQL、Kafka、Redis 和 OpenSearch。',
    independentPractice: '删除本地生成物后按 README 重建全部服务，跑通一次发布事件到 Feed 和通知的本地链路。',
    commonErrors: [
      '所有服务共享一个 domain 包，修改一个服务直接依赖另一个服务内部实现。',
      '本地环境只启动部分依赖，测试通过但真实消息和索引从未联调。',
    ],
    sourceRefs: [
      'Gradle Multi-project Builds. https://docs.gradle.org/current/userguide/multi_project_builds.html',
      'Docker Compose Documentation. https://docs.docker.com/compose/',
      'Kubernetes Local Development. https://kubernetes.io/docs/tasks/tools/',
    ],
    steps: [
      [
        '工作区保留独立发布边界',
        '每个服务拥有自己的构建、配置和测试，共享包只包含 OpenAPI、事件 schema 和测试样例，不包含业务实体和数据库访问。服务间通过契约协作。',
        '共享契约，不共享内部实现',
      ],
      [
        '本地编排覆盖真实依赖',
        'Compose 固定 PostgreSQL、Kafka、Redis 和 OpenSearch 版本，初始化 topic、数据库和索引。每个服务有健康检查和明确端口，README 说明启动和清理顺序。',
        '本地也要验证消息和索引',
      ],
      [
        '配置按环境与秘密分层',
        '服务名、Kafka topic、数据库地址和超时来自环境变量，真实秘密不进入仓库。启动时校验必需配置并输出服务版本，禁止默认值冒充生产秘密。',
        '配置错误要在启动时显式失败',
      ],
      [
        'Trace 与 requestId 从入口注入',
        '网关生成 requestId 并传播 W3C traceparent，HTTP、Kafka 生产者和消费者继续 span。Blazor 或 React 客户端不需要知道全部内部服务，但日志可关联同一请求。',
        '跨进程上下文必须传播',
      ],
      [
        '用一条发布事件完成环境验收',
        '从内容服务发布事件，观察 Feed 投影、搜索索引和通知记录。若任一服务暂时不可用，事件仍保留并可重放，证明本地环境验证的是最终一致而不是同步假象。',
        '端到端样例先于批量开发',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Orbit 多服务工作区与真实本地依赖已经可运行。',
    goal: '能实现发布、审核、Feed 扇出、搜索同步、通知重试和幂等消费，处理服务超时、重复事件、旧版本覆盖和降级回退。',
    guidedPractice: '让内容服务发布成功但搜索服务暂时下线，再恢复消费者并重放事件，检查索引最终一致和通知不重复。',
    independentPractice: '为一次审核下架设计 Feed、搜索和通知的清理流程，并验证中途失败后可以继续恢复。',
    commonErrors: [
      '发布请求同步调用所有下游，任一通知失败导致内容发布回滚。',
      '消费者没有版本判断，重复或乱序事件把已下架内容重新放回 Feed。',
    ],
    sourceRefs: [
      'Apache Kafka Consumer Design. https://kafka.apache.org/documentation/#consumerconfigs',
      'Spring Cloud Gateway. https://docs.spring.io/spring-cloud-gateway/reference/',
      'gRPC Deadlines. https://grpc.io/docs/guides/deadlines/',
    ],
    steps: [
      [
        '发布事务只保证内容状态和 Outbox',
        '内容服务在本地事务中保存草稿发布状态和事件，不等待 Feed、搜索或通知同步完成。接口返回内容 ID 和当前状态，下游失败通过重放和指标处理。',
        '主事务不等待所有下游',
      ],
      [
        '审核状态控制可见性',
        '审核通过事件携带内容版本和可见范围，Feed 与搜索先检查版本再写入；下架事件把投影标记不可见。审核拒绝不应删除历史审计记录，并保留审批人和时间。',
        '审核是状态转换，不是物理删除',
      ],
      [
        '派生服务按 key 幂等消费',
        'Feed 使用 Redis 有序集合或数据库投影保存内容版本，搜索按内容 ID upsert 并记录索引版本，通知按 event_id 去重。重复消费必须返回已处理结果。',
        '幂等表保护外部副作用',
      ],
      [
        '超时和降级返回稳定响应',
        'BFF 对 Feed 设置短 deadline，超时回退最新公开内容并标记 degraded；搜索不可用时返回可操作的暂不可用状态。错误码和 requestId 写入日志与 Trace。',
        '降级结果也要可观察',
      ],
      [
        '重放与重建验证恢复能力',
        '模拟 Kafka 中断、消费者崩溃和搜索索引删除，使用 Outbox 重放、消费 offset 和索引重建恢复。最终验证内容、Feed、搜索和通知状态一致。',
        '恢复完成以状态对账判定',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Orbit 发布、Feed、搜索、审核和降级接口已可联调。',
    goal: '能实现发布、Feed、搜索、审核台和服务降级提示，处理加载、空、无权限、审核中、实时更新和依赖超时，并保证键盘与移动端可用。',
    guidedPractice: '从发布内容到 Feed 和搜索命中走完整流程，再制造搜索服务超时、通知失败和审核拒绝，检查页面状态。',
    independentPractice: '用键盘和 320px 视口完成发布、搜索和审核，补齐焦点管理、错误提示、加载骨架和降级文案。',
    commonErrors: [
      '发布后立即把内容塞入 Feed，服务端审核未通过时用户误以为已公开。',
      '搜索超时只显示空白页，没有重试、返回 Feed 或状态说明。',
    ],
    sourceRefs: [
      'React Documentation. https://react.dev/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'MDN Server-Sent Events. https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events',
    ],
    steps: [
      [
        '发布状态由内容服务决定',
        '提交后显示待审核、已发布或拒绝原因，Feed 只在服务端投影可见后出现。前端轮询或订阅有上限，离开页面后停止无用请求并显示审核时间。',
        '客户端不能先行公开内容',
      ],
      [
        'Feed 状态区分新鲜与降级',
        '正常 Feed、空 Feed、索引更新中和依赖降级使用不同文案与操作；加载骨架保持布局稳定，错误提供重试、刷新和回退最新内容入口。',
        '降级状态必须可理解',
      ],
      [
        '搜索提供修改条件的入口',
        '关键词、标签和时间筛选进入 URL，无结果时显示当前筛选并提供清除条件。搜索服务超时保留用户输入，重试不会丢参数，并为按钮提供键盘说明。',
        '搜索上下文要可恢复',
      ],
      [
        '审核台强调证据和安全动作',
        '审核页面显示内容版本、举报理由和可见范围，拒绝、下架和恢复需要明确确认。高风险动作后刷新状态并记录操作者，不依赖乐观按钮颜色。',
        '审核动作必须有确认和审计',
      ],
      [
        '键盘和移动端完成主任务',
        '发布、Feed、搜索和审核均可只用键盘操作，动态状态使用 aria-live 传达。移动端检查触控目标、长标题、图片和底部操作不重叠。',
        '主任务不能依赖鼠标',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Orbit 主流程、事件消费和前端降级已可运行。',
    goal: '能验证跨服务契约、重复消息、审核可见性、对象授权、Feed P95 和 Trace 完整性，并用故障注入证明降级有效。',
    guidedPractice: '重复发送发布和下架事件，暂停搜索消费者，制造 Feed 依赖超时，观察最终状态、告警和前端降级。',
    independentPractice: '完成安全与性能报告，覆盖越权读取、审核绕过、通知重复、Feed 尾延迟和 Trace 断链。',
    commonErrors: [
      '只测单个服务，没有验证事件重复后 Feed 和搜索是否一致。',
      '断言接口返回 200，却没有检查用户是否读到未审核内容。',
    ],
    sourceRefs: [
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'Playwright Documentation. https://playwright.dev/docs/intro',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '契约测试覆盖生产与消费双方',
        '内容事件 schema、BFF 响应和内部调用都有样例测试，新增字段由旧消费者忽略，删除和语义变化先升级版本，并保存样例版本且由双方 CI 自动执行。',
        '生产者与消费者共同验收契约',
      ],
      [
        '重复与乱序注入必须自动运行',
        '重复发布、旧审核事件晚到和下架后重放都要进入集成测试。断言最终 Feed、搜索和通知只保留最新可见状态，并记录重放证据与测试报告。',
        '最终状态比单次响应更重要',
      ],
      [
        '安全测试沿对象边界展开',
        '普通用户不能读取未审核内容或他人私密内容，审核员操作需要角色与对象级授权，BFF 不能泄露内部错误和堆栈，并覆盖单条与批量越权与审计。',
        '每个服务都验证资源授权',
      ],
      [
        '性能和 Trace 一起验收',
        'Feed P95 目标 250ms 在固定数据与并发下测量，Trace 从网关覆盖内容服务、Kafka 消费和搜索索引。断链必须有告警和修复路径。',
        '性能结论必须可追溯',
      ],
      [
        '故障注入验证降级而非只验证报错',
        '关闭搜索、延迟 Feed 和停止通知消费者，检查用户看到的状态、指标、告警和恢复后的最终一致。降级按钮要真的可操作，并验证恢复路径。',
        '降级必须通过用户路径验证',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Orbit 服务测试、降级和性能基线已经建立。',
    goal: '能为每个服务构建固定镜像，配置 Kubernetes、HPA、NetworkPolicy、Kafka 与 OpenSearch 依赖，并建立发布、Trace、指标、日志和回滚流程。',
    guidedPractice: '让 CI 构建并发布一个独立服务，再修改错误配置触发回滚，观察网关、服务和 Trace 的状态。',
    independentPractice: '完成一次全链路灰度发布，保存镜像 digest、事件版本、配置、冒烟、指标和回滚证据。',
    commonErrors: [
      '多个服务共用同一镜像和发布节奏，失去独立部署能力。',
      '只监控 Pod 数量，没有 Feed、消息积压和搜索索引延迟指标。',
    ],
    sourceRefs: [
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'Helm Documentation. https://helm.sh/docs/',
      'Prometheus Documentation. https://prometheus.io/docs/',
    ],
    steps: [
      [
        '每个服务拥有独立制品和版本',
        'CI 为 gateway、identity、content、feed、search 和 notification 分别构建镜像、SBOM 和 digest，发布记录关联提交、契约版本和数据库迁移。',
        '独立发布能力来自独立制品',
      ],
      [
        'Kubernetes 配置明确资源边界',
        'Deployment、Service、Ingress、HPA、PDB、NetworkPolicy、探针和资源 requests/limits 一起设计。服务允许哪些调用方由网络策略和身份授权共同约束。',
        '网络策略不是身份授权替代品',
      ],
      [
        '消息与索引依赖进入发布检查',
        '发布前验证 Kafka topic、消费者组、OpenSearch 索引别名和 Redis 连接。错误 schema 或错误索引版本必须阻止流量切换。',
        '依赖契约也属于发布门禁',
      ],
      [
        '可观测性覆盖用户和队列',
        '仪表盘包含 Feed 成功率与 P95、搜索索引延迟、通知积压、Kafka lag、消费错误和 Trace 采样。日志包含 requestId、contentId 和事件 ID。',
        '跨服务故障从业务指标发现',
      ],
      [
        '灰度与回滚按服务执行',
        '发布后先小流量验证 Feed 和发布链路，再扩大流量。失败时回滚镜像或关闭新功能开关，重放未消费事件并检查投影是否恢复，同时再次进行数据对账。',
        '回滚后要验证最终一致',
      ],
    ],
  },
  {
    name: '综合训练 · Orbit 内容社区微服务 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'Orbit 已部署到测试环境，具备服务治理、消息、索引和回滚能力。',
    goal: '能演练搜索宕机、Feed 超时、通知积压、Kafka 重复、审核服务不可用和错误配置，完成降级、恢复、对账和架构答辩。',
    guidedPractice: '同时制造搜索不可用和 Feed 延迟，检查前端降级、告警和 Trace，再恢复服务并验证索引和 Feed 状态一致。',
    independentPractice: '写一份故障报告，区分触发因素、放大因素、根因、恢复动作、数据对账和后续 ADR。',
    commonErrors: [
      '服务恢复后只看到请求成功，不检查积压事件和旧索引是否已清理。',
      '复盘只归因于某个服务，不分析重试、超时和缓存策略如何放大故障。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'Kubernetes Debugging. https://kubernetes.io/docs/tasks/debug/',
      'Kafka Operations. https://kafka.apache.org/documentation/#operations',
    ],
    steps: [
      [
        '搜索故障验证降级路径',
        '关闭搜索服务后，BFF 应保留 Feed 主路径并显示搜索暂不可用。记录错误率、用户可操作状态、恢复后索引重建时间和恢复时长，并核对仪表盘。',
        '降级服务不拖垮主流程',
      ],
      [
        'Feed 超时验证预算和缓存',
        '人为增加 Feed 延迟，观察 BFF deadline、回退最新内容、缓存命中率和前端状态。禁止无限重试导致请求风暴，并确认没有出现重试放大。',
        '重试必须消耗有限预算',
      ],
      [
        '通知积压验证幂等恢复',
        '停止通知消费者并制造大量事件，恢复后检查通知去重、积压下降和死信处理。发布成功不能被通知阻塞，并检查死信原因、恢复时间线和负责人。',
        '通知是派生副作用',
      ],
      [
        'Kafka 重复与错误 schema 演练',
        '重复事件、旧事件和未知字段同时进入消费者，验证版本、幂等和兼容策略。错误消费者应隔离，不阻塞其他消费组，并记录 schema 版本。',
        '消息兼容要向前向后验证',
      ],
      [
        '答辩解释拆分与一致性取舍',
        '回答为什么将这些能力拆服务、哪些状态最终一致、如何降级、如何重放和如何防止重试风暴。用 Feed P95、Kafka lag、Trace 和事故演练结果支撑结论。',
        '架构结论必须由运行证据支撑',
      ],
    ],
  },
];

export const PROGRAMMING_PROJECT_TRAINING_BATCH_03_COURSES = ORBIT_COURSES;
