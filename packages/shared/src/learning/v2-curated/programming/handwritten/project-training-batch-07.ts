// P15 综合训练第七批手写样板：LaunchPad 发布平台 10 个阶段。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const LAUNCHPAD_COURSES_BASE: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · LaunchPad 发布平台 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '理解 Docker、Git、Kubernetes 基础，能运行一个可部署应用。',
    goal: '能区分开发者、发布经理、审批人、SRE 和安全审核员的发布任务，画清应用、环境、版本、审批、部署、观测和回滚链路。',
    guidedPractice: '模拟一次正常发布、一次配置差异、一次审批拒绝、一次部署失败和一次回滚，记录每步输入、反馈和责任人。',
    independentPractice: '交付角色任务卡、发布状态图和风险清单，标出哪些步骤必须人工审批，哪些证据必须自动保存。',
    commonErrors: [
      '把发布平台做成执行 kubectl 的按钮，没有版本、审批和回滚状态。',
      '只关注部署成功，没有定义指标异常和事故触发条件。',
    ],
    sourceRefs: [
      'Argo CD Documentation. https://argo-cd.readthedocs.io/',
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
    ],
    steps: [
      [
        '按角色定义发布责任',
        '开发者提交版本和变更说明，发布经理检查范围与顺序，审批人确认风险和回滚条件，SRE 观察指标并决定继续或停止，安全审核员检查秘密、镜像和高权限。每个角色都写清可执行动作和证据。',
        '发布责任不能集中到一个按钮',
      ],
      [
        '把发布拆成可恢复状态机',
        '发布单从草稿进入待审批、已批准、同步中、已部署、验证中、成功或失败回滚。每个状态有进入条件、超时、负责人和副作用，停止后不能继续执行下一阶段。',
        '发布状态必须可暂停和回滚',
      ],
      [
        '版本与配置一起追踪',
        '镜像 digest、Helm values、配置版本、数据库迁移和 Git commit 共同组成发布输入。只记录镜像 tag 无法证明环境真实运行内容。',
        '发布的是一组版本化输入',
      ],
      [
        '观测和事故进入同一流程',
        '发布后必须检查错误率、延迟、SLO 和业务指标，失败可暂停、回滚或触发事故。事故记录把发布版本和时间线关联起来。',
        '部署结束不等于发布结束',
      ],
      [
        '形成首版闭环',
        '首版包含应用、环境、发布单、审批、GitOps 同步、指标关联和回滚；不做通用低代码流水线、多云成本优化和直接保存集群管理员凭据。',
        '首版必须可审计可停止',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 LaunchPad 角色任务、发布状态和证据清单。',
    goal: '能把首版限定为应用、环境、发布单、审批、Argo 同步和回滚，写出状态可追踪、越权阻断、失败回滚和 SLO 关联的可执行验收。',
    guidedPractice: '为正常发布、审批越权、GitOps 漂移、部署失败和 5 分钟回滚各写观察指标与通过线。',
    independentPractice: '交付验收矩阵、发布风险等级和审批策略，每条包含触发、观察值、证据、失败恢复和负责人。',
    commonErrors: [
      '只测发布成功，不测审批拒绝和回滚失败。',
      '用部署状态代替用户影响，没有把 SLO 和事故纳入验收。',
    ],
    sourceRefs: [
      'Argo CD Documentation. https://argo-cd.readthedocs.io/',
      'Helm Documentation. https://helm.sh/docs/',
      'Prometheus Documentation. https://prometheus.io/docs/',
    ],
    steps: [
      [
        '范围围绕一次发布闭环',
        '首版要能创建发布单、绑定应用与环境、展示版本差异、提交审批、触发 GitOps、观察同步、执行回滚并保存审计。每个功能都服务这一个闭环。',
        '范围围绕发布生命周期',
      ],
      [
        '权限和审批可验证',
        '开发者不能自批自己的高风险发布，审批人只能处理授权环境，危险操作需要额外角色。越权请求必须被服务端拒绝并写入审计。',
        '审批权限不能只隐藏按钮',
      ],
      [
        'GitOps 漂移是独立状态',
        '集群实际状态与 Git 期望不一致时显示 drift，允许重新同步或阻止发布。不能把漂移自动覆盖为成功。',
        '发布平台显示真实差异',
      ],
      [
        '失败回滚有时间和证据',
        '失败发布在目标时间窗口内回滚到上一固定版本，保存触发指标、操作者、旧新版本和冒烟结果。回滚本身就是一次受控发布。',
        '回滚需要演练和审计',
      ],
      [
        'SLO 与告警关联应用',
        '每个应用定义关键 SLI 和告警，发布详情显示同一时间窗口。没有观测对象的应用不能进入生产发布。',
        '发布验收包含用户影响',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 LaunchPad 发布状态、权限和回滚验收。',
    goal: '能定义应用、环境、发布单、审批、同步、事故和指标接口，处理幂等、版本差异、危险操作确认和实时状态更新。',
    guidedPractice: '写出创建发布、提交审批、执行同步、查看差异和回滚接口，再模拟重复提交、越权审批和 GitOps 冲突。',
    independentPractice: '交付 API 契约、错误码和前端状态矩阵，覆盖草稿、审批中、同步中、漂移、失败和回滚。',
    commonErrors: [
      '同一个发布接口可被重复调用并触发多次部署。',
      '审批接口只接收布尔值，没有记录版本、原因和审批范围。',
    ],
    sourceRefs: [
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'Kubernetes API Concepts. https://kubernetes.io/docs/reference/using-api/',
      'Argo CD Documentation. https://argo-cd.readthedocs.io/',
    ],
    steps: [
      [
        '应用与环境稳定建模',
        '应用保存代码和部署元数据，环境保存集群、命名空间、保护和审批等级。发布单引用固定应用版本和环境版本，不能靠前端重复传自由字符串。',
        '发布引用稳定对象 ID',
      ],
      [
        '创建和执行分离',
        '创建发布只保存草稿和差异，批准后才进入可执行状态。执行请求带发布版本和幂等键，重复请求返回同一同步结果。',
        '审批后也不能无限重放',
      ],
      [
        '差异接口返回结构而非文本',
        '版本差异包含镜像、配置、资源、迁移和策略变化，敏感值脱敏但不隐藏键。前端据此展示风险，不解析 kubectl 输出。',
        '差异必须可机器判断',
      ],
      [
        '实时状态与轮询兼容',
        '同步状态可以通过 SSE 或轮询更新，事件有版本和终态。断线后从接口重新读取完整状态，不能依赖只收到一次事件。',
        '状态恢复不依赖连接历史',
      ],
      [
        '危险操作需要二次确认',
        '回滚、强制同步和生产发布要求原因、目标版本和确认 token，服务端再次校验角色和环境，不信任客户端按钮状态。',
        '危险动作在服务端确认',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 LaunchPad 发布、审批和环境 API。',
    goal: '能为应用、环境、发布、审批、同步、事故和审计建立模型，用不可变版本、唯一幂等键和状态约束保证发布可追溯。',
    guidedPractice: '设计发布版本、审批记录和幂等执行表，再模拟重复执行、审批后修改差异和回滚并发。',
    independentPractice: '交付 ER 图、约束、索引和迁移计划，覆盖历史发布保留、环境保护和旧版本回滚。',
    commonErrors: [
      '审批记录只保存最终 approved，没有保存审批的输入版本。',
      '发布成功后覆盖原发布内容，事故复盘无法还原当时差异。',
    ],
    sourceRefs: [
      'PostgreSQL Documentation. https://www.postgresql.org/docs/',
      'Argo CD ApplicationSet. https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '发布输入不可变',
        '每个 release revision 保存应用版本、镜像 digest、配置、迁移和差异摘要，后续状态更新只追加事件。修改草稿产生新 revision。',
        '审批必须绑定 revision',
      ],
      [
        '审批记录包含主体与范围',
        '审批表保存用户、角色、环境、revision、原因、时间和决定，高风险发布可要求多人审批。审批后 revision 变化必须重新审批。',
        '审批不是一次性布尔标记',
      ],
      [
        '执行幂等键防止重复部署',
        '同步和回滚请求带 releaseId、revision 和 actionKey 唯一约束，同一个动作只产生一个外部操作。执行结果通过状态和事件展示。',
        '运维动作也需要幂等',
      ],
      [
        '状态约束阻止非法跳转',
        '待审批不能直接成功，失败回滚需要记录目标版本，已成功发布修改必须创建新 revision。数据库和领域层共同校验。',
        '状态机约束写入持久层',
      ],
      [
        '保留历史与审计查询索引',
        '按应用、环境、时间和操作者查询发布历史，审计记录不可修改。归档旧发布时保留索引和差异摘要。',
        '发布历史就是运维证据',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已有 LaunchPad 数据模型、发布状态机和 API 契约。',
    goal: '能建立 Go 控制面、React 控制台和本地 PostgreSQL、Argo CD 或模拟 GitOps 环境，固定配置、迁移、权限和测试入口。',
    guidedPractice: '从空目录启动控制面和控制台，创建应用、环境、发布单并让模拟 GitOps 同步到目标状态。',
    independentPractice: '删除生成物后重建环境，分别模拟数据库、Argo 不可用和配置错误，并保留启动诊断。',
    commonErrors: [
      '控制面直接持有集群管理员 kubeconfig 并允许任意 YAML。',
      '本地只模拟按钮状态，没有验证 GitOps 同步和漂移。',
    ],
    sourceRefs: [
      'Docker Compose Documentation. https://docs.docker.com/compose/',
      'Kubernetes Local Development. https://kubernetes.io/docs/tasks/tools/',
      'React Documentation. https://react.dev/',
    ],
    steps: [
      [
        '控制面与执行器分离',
        '控制台和 API 管理发布意图与审批，GitOps 执行器负责读取受控仓库和同步集群。控制面不直接保存管理员凭据，也不自由执行 YAML。',
        '权限边界隔离控制面',
      ],
      [
        '本地环境可模拟真实同步',
        '使用轻量 Kubernetes 或模拟控制器接收应用 revision，保存期望状态、实际状态和 drift。集成测试覆盖同步成功与失败。',
        '本地要验证 GitOps 语义',
      ],
      [
        '配置和秘密分层',
        '数据库、Git 仓库、集群和 OIDC 配置由环境注入，真实秘密不进入示例值。启动时检查缺失和权限。',
        '配置错误应阻止发布',
      ],
      [
        '测试入口覆盖权限和状态机',
        '单元测试覆盖审批与状态，集成测试覆盖数据库约束和 GitOps 回调，UI 测试覆盖危险操作确认。',
        '发布平台测试重点是状态和权限',
      ],
      [
        'README 跑通一次发布',
        '新成员从空目录创建应用、提交发布、审批、同步和回滚，所有版本和证据都能在界面查询。',
        '首次发布路径必须可复制',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'LaunchPad 控制面、审批和本地 GitOps 已经可运行。',
    goal: '能实现发布创建、审批锁定、同步执行、GitOps 回调、漂移检测、回滚和事故关联，处理重复执行、配置冲突和部分失败。',
    guidedPractice: '让同步请求重复到达、GitOps 返回冲突和部署后指标异常，检查发布状态、审计和回滚入口。',
    independentPractice: '为控制面与 Argo 短暂断连设计恢复，保证发布不会重复执行且最终状态可重建。',
    commonErrors: [
      'GitOps 回调丢失后发布永远停在同步中，没有主动对账。',
      '回滚只修改发布状态，没有实际切换 GitOps 版本。',
    ],
    sourceRefs: [
      'Argo CD Documentation. https://argo-cd.readthedocs.io/',
      'Helm Documentation. https://helm.sh/docs/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '审批通过锁定发布输入',
        '审批时校验 revision 未变化，批准后禁止修改输入，只允许执行或撤回。撤回和回收发布也要写审计。',
        '审批后输入不可变',
      ],
      [
        '执行器幂等提交 GitOps 操作',
        '同步请求用 actionKey 去重，GitOps 侧用应用和 revision 识别同一操作。控制面保存 operationId 和超时。',
        '同一动作只能执行一次',
      ],
      [
        '回调与主动对账结合',
        'Argo 回调更新状态，同时定时查询实际同步结果修正丢回调。终态以持久化对账和事件共同决定。',
        '不能只依赖一次回调',
      ],
      [
        '漂移和部分失败显式记录',
        '同步出现 resource diff、超时或部分资源失败时进入明确失败状态，保存资源、日志和版本，不覆盖成成功。',
        '失败详情必须可行动',
      ],
      [
        '回滚执行真实版本切换',
        '回滚请求创建新操作指向上一固定 revision，经权限与审批执行，完成后保存冒烟和指标。失败回滚进入事故。',
        '回滚不能被简化成改状态字段',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'LaunchPad 发布、审批、同步和指标接口已可联调。',
    goal: '能实现应用发布面板、版本差异、审批、同步时间线、漂移告警、回滚和事故入口，处理危险操作、失败和移动端运维。',
    guidedPractice: '走完创建发布、查看差异、审批、同步、指标异常和回滚，检查每个状态的下一步动作。',
    independentPractice: '用键盘和窄屏完成审批与回滚，补齐焦点、确认、错误和图表文本。',
    commonErrors: [
      '把高风险审批做成无上下文的绿色按钮。',
      '同步时间线只显示 loading，没有资源级失败原因。',
    ],
    sourceRefs: [
      'React Documentation. https://react.dev/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'Argo CD UI Concepts. https://argo-cd.readthedocs.io/en/stable/user-guide/ui/',
    ],
    steps: [
      [
        '发布详情围绕决策展示',
        '页面显示 revision、镜像、配置差异、影响环境、审批状态、同步资源和指标。首屏突出需要处理的异常，而不是大量静态元数据。',
        '界面服务发布决策',
      ],
      [
        '差异支持可读和机器判断',
        '结构化差异用分组与文本解释，敏感值脱敏但不隐藏变更键。用户可以定位到资源、配置和迁移。',
        '差异展示不能只贴 YAML',
      ],
      [
        '审批包含上下文和原因',
        '审批面板显示 revision、风险、回滚版本和将影响的环境，要求填写原因。审批失败保留状态并给出权限或冲突说明。',
        '审批按钮必须有完整上下文',
      ],
      [
        '同步时间线与指标关联',
        '每个资源状态、操作者、时间和错误可展开，发布后的错误率和 SLO 在同一视图。异常时提供停止和回滚。',
        '运维界面保持时间线一致',
      ],
      [
        '键盘和移动端可执行回滚',
        '关键操作可用键盘完成，移动端采用分组列表，危险按钮有标签和确认，不依赖悬浮小图标。',
        '关键恢复动作触手可及',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'LaunchPad 发布主流程、权限和 GitOps 状态已可运行。',
    goal: '能验证审批越权、重复执行、GitOps 冲突、漂移、回滚、审计和发布列表性能，覆盖控制面与真实执行器。',
    guidedPractice: '重复发送审批和执行请求，制造 GitOps 漂移和回滚失败，检查数据库、审计和用户提示。',
    independentPractice: '完成安全与性能报告，覆盖权限矩阵、危险操作、查询分页、审计完整性和回归。',
    commonErrors: [
      '只在 UI 隐藏审批按钮，API 仍允许任意用户批准。',
      '发布历史无分页索引，应用多版本后列表拖慢整个控制台。',
    ],
    sourceRefs: [
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'Playwright Documentation. https://playwright.dev/docs/intro',
      'Kubernetes Testing. https://kubernetes.io/docs/tasks/debug/',
    ],
    steps: [
      [
        '权限矩阵覆盖所有动作',
        '开发者、发布经理、审批人、SRE 和安全员对创建、批准、同步、回滚、查看秘密分别有明确权限，服务端和 UI 双重校验。',
        'API 是最终权限边界',
      ],
      [
        '状态机做并发测试',
        '重复审批、审批后修改 revision、并发同步和回滚都必须只有一个合法结果，数据库约束和版本检查参与验证。',
        '并发测试围绕 revision',
      ],
      [
        'GitOps 故障注入',
        '模拟 Argo 不可达、回调丢失、资源部分失败和 drift，验证主动对账、审计和用户可见状态。',
        '同步失败不能停在 loading',
      ],
      [
        '安全测试覆盖秘密和执行边界',
        '控制面不能接受任意 YAML 和集群凭据，日志脱敏，审批和回滚有原因与操作者。',
        '发布平台是高权限系统',
      ],
      [
        '性能测试查询与时间线',
        '大量应用、发布历史和同步事件下测试分页、索引和前端渲染，避免一次性加载全部审计。',
        '历史数据会持续增长',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'LaunchPad 测试、安全矩阵和真实 GitOps 环境已经建立。',
    goal: '能为发布控制台和控制面构建固定制品，配置 Kubernetes、权限、探针、指标和告警，并用 GitOps 发布自身与回滚。',
    guidedPractice: '用平台发布自身新版本，制造一个错误配置触发自动暂停和回滚，保存全部审计。',
    independentPractice: '交付发布记录，包含镜像 digest、迁移、配置、审批、同步、告警和回滚证据。',
    commonErrors: [
      '发布平台自身升级绕过平台审批。',
      '控制面和执行器共用高权限账户。',
    ],
    sourceRefs: [
      'Argo CD Documentation. https://argo-cd.readthedocs.io/',
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '平台自身也走发布流程',
        '控制台、API 和执行器用独立制品和版本，升级自身时使用同一审批、GitOps、冒烟和回滚流程。',
        '吃自己的发布流程',
      ],
      [
        '最小权限划分控制器',
        'API 只拥有业务数据库和配置权限，执行器拥有受限的目标环境权限，二者通过明确接口协作。',
        '高权限执行器单独隔离',
      ],
      [
        '指标覆盖发布闭环',
        '仪表盘显示发布数、审批等待、同步成功率、漂移、回滚时间、失败资源和 SLO 影响，日志中保留 releaseId。',
        '发布平台也要可观测',
      ],
      [
        '冒烟与自动暂停',
        '发布后自动检查关键接口和指标，错误率或 SLO 超阈值时暂停后续阶段并提示回滚。',
        '自动暂停保留人工决策',
      ],
      [
        '回滚平台自身可验证',
        '控制面或执行器回滚后检查历史发布、审批和指标仍可查询，已有 GitOps 操作不被重复触发。',
        '回滚平台不能丢失审计',
      ],
    ],
  },
  {
    name: '综合训练 · LaunchPad 发布平台 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'LaunchPad 已部署，具备审批、GitOps、指标、回滚和事故流程。',
    goal: '能演练 GitOps 漂移、错误镜像、审批越权、回调丢失、SLO 下降和回滚失败，完成恢复、审计和平台答辩。',
    guidedPractice: '发布一个错误镜像并制造 GitOps 回调丢失，观察自动暂停、告警、人工回滚和审计。',
    independentPractice: '写事故报告，区分触发、放大、根因、恢复、用户影响和修复项，并给出版本与时间线。',
    commonErrors: [
      '演练只关注平台界面，不检查目标集群和用户指标。',
      '复盘没有分析审批策略和控制面权限为何允许错误发布。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'Argo CD Troubleshooting. https://argo-cd.readthedocs.io/en/stable/operator-manual/troubleshooting/',
      'Kubernetes Debugging. https://kubernetes.io/docs/tasks/debug/',
    ],
    steps: [
      [
        '漂移演练验证对账',
        '手动修改目标资源制造 drift，平台显示差异并阻止错误继续发布，重新同步后保存资源状态。',
        '漂移必须可见可处理',
      ],
      [
        '错误镜像演练自动暂停',
        '发布错误 tag 或 digest，在冒烟失败后暂停并触发告警，执行回滚到上一固定 revision。',
        '暂停和回滚都要记录指标',
      ],
      [
        '审批越权演练',
        '尝试自批、跨环境审批和审批后修改 revision，服务端拒绝并保存审计。',
        '权限故障也要有回归',
      ],
      [
        '回调丢失演练主动对账',
        '断开 Argo 回调，让发布进入等待，主动查询和定时对账恢复终态并避免重复执行。',
        '回调不是唯一真相',
      ],
      [
        '答辩解释治理与恢复',
        '回答为何控制面与执行器分离、审批绑定 revision、回滚创建新操作，以及 SLO 如何进入发布决策；用演练和审计数据证明。',
        '发布平台答辩强调可追溯',
      ],
    ],
  },
];

const LAUNCHPAD_STEP_SUFFIXES: Readonly<Record<string, string>> = {
  '观测和事故进入同一流程': '每个事故都要关联 releaseId、版本和时间线。',
  '形成首版闭环': '每项非目标要绑定未来触发条件和安全前提。',
  '权限和审批可验证': '审批权限必须在 API、数据库和审计三层一致。',
  'GitOps 漂移是独立状态': '漂移处理动作和结果需要保留审计。',
  '失败回滚有时间和证据': '回滚结果必须包含指标、版本和冒烟结果。',
  'SLO 与告警关联应用': '每个生产应用至少定义一项用户 SLI。',
  '创建和执行分离': '执行必须引用已批准 revision 和幂等键。',
  '差异接口返回结构而非文本': '前端根据结构识别镜像、配置和迁移风险。',
  '实时状态与轮询兼容': '事件断线后从完整快照恢复最终状态。',
  '危险操作需要二次确认': '确认 token 绑定 revision 和当前用户。',
  '状态约束阻止非法跳转': '非法转换返回稳定冲突码并保留原状态。',
  '保留历史与审计查询索引': '按应用、环境、时间和操作者组合查询，并保留归档策略。',
  '配置和秘密分层': '缺失配置在启动时失败，秘密只在运行时注入。',
  '测试入口覆盖权限和状态机': '集成测试使用真实数据库和模拟 GitOps。',
  'README 跑通一次发布': '文档包含创建、审批、同步、回滚和审计命令。',
  '审批通过锁定发布输入': '撤回和重新审批要生成新状态事件。',
  '回调与主动对账结合': '超时任务定期读取实际同步状态并修正。',
  '漂移和部分失败显式记录': '资源级错误和日志要能定位到具体对象。',
  '回滚执行真实版本切换': '回滚完成后执行冒烟并记录新旧版本。',
  '差异支持可读和机器判断': '敏感值脱敏但变更键、风险标记和资源归属不能隐藏。',
  '审批包含上下文和原因': '审批失败要说明权限、冲突或 revision 已变化。',
  '同步时间线与指标关联': '资源和指标共享同一发布时间窗口。',
  '键盘和移动端可执行回滚': '危险动作使用文字标签并保留二次确认和操作者记录。',
  '权限矩阵覆盖所有动作': '每个 API 都有正反权限用例和审计断言。',
  '状态机做并发测试': '重复审批和执行只能产生一个合法终态。',
  'GitOps 故障注入': '模拟回调丢失、部分失败和漂移后的对账。',
  '安全测试覆盖秘密和执行边界': '控制面不能接受任意 YAML 或管理员凭据，并验证审计。',
  '性能测试查询与时间线': '历史事件分页、索引、渲染和分页上限都要有基线。',
  '平台自身也走发布流程': '自身升级同样需要审批、冒烟和回滚。',
  '最小权限划分控制器': '控制面与执行器使用独立账户和权限范围。',
  '指标覆盖发布闭环': '审批等待、同步成功率、漂移和回滚时间都可见。',
  '冒烟与自动暂停': '阈值触发时暂停后续阶段并保留人工决策。',
  '回滚平台自身可验证': '回滚后历史、审批和执行操作仍可查询。',
  '漂移演练验证对账': '重新同步后保存资源差异和恢复时间线。',
  '错误镜像演练自动暂停': '失败冒烟触发告警并引导执行回滚。',
  '审批越权演练': '自批、跨环境和 revision 变更均被服务端阻断。',
  '回调丢失演练主动对账': '定时对账恢复终态，不重复执行同步，并保存超时恢复证据。',
};

export const PROGRAMMING_PROJECT_TRAINING_BATCH_07_COURSES =
  LAUNCHPAD_COURSES_BASE.map((course) => ({
    ...course,
    steps: course.steps.map((step) => {
      const suffix = LAUNCHPAD_STEP_SUFFIXES[step[0]];
      return [step[0], suffix ? `${step[1]} ${suffix}` : step[1], step[2]] as const;
    }),
  }));
