// P15 综合训练第四批手写样板：Atlas AI 知识助手 10 个阶段。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const ATLAS_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · Atlas AI 知识助手 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能使用 Spring Boot 构建 API，理解基础检索和浏览器流式请求。',
    goal: '能区分管理员、业务用户、安全审核员和运维的任务，建立文档导入到引用回答的用户流程，并识别权限、可信度和成本三类不能外包给模型的约束。',
    guidedPractice: '模拟一次文档上传、一次索引失败、一次问答引用和一次停止生成，记录输入、反馈、失败代价和人工兜底。',
    independentPractice: '交付角色任务卡、RAG 流程图和风险清单，标出哪些步骤必须由模型生成，哪些必须由确定性代码校验。',
    commonErrors: [
      '把“接入大模型”当成产品目标，没有定义用户问答后要完成什么业务任务。',
      '认为有引用就等于可信，没有检查引用是否来自当前权限范围和支持回答。',
    ],
    sourceRefs: [
      'NIST AI Risk Management Framework. https://www.nist.gov/itl/ai-risk-management-framework',
      'OWASP LLM Top 10. https://owasp.org/www-project-top-10-for-large-language-model-applications/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '按角色定义知识任务',
        '知识库管理员要导入文档并知道索引是否完成；业务用户要在权限范围内获得带原文依据的回答；安全审核员要检查越权、提示注入和工具调用；运维要观察模型成本、延迟和失败。每个角色都写输入、成功证据和失败后的替代路径。',
        '角色任务要连接可信证据',
      ],
      [
        '画清 RAG 完整链路',
        '文档上传后进入解析、切分、向量化、索引和质量检查；提问时先鉴权，再检索、重排、组装提示、调用模型、校验引用、流式返回并记录审计。任何一步失败都要有明确用户状态和恢复动作。',
        '生成只是链路中的一段',
      ],
      [
        '把权限放在检索之前',
        '用户只能检索自己有权访问的集合，租户、文档可见性和删除状态要进入查询条件。模型不能看到越权内容后再被要求“不要说出来”，这已经不满足数据最小暴露。',
        '检索前过滤权限',
      ],
      [
        '区分事实、引用和推断',
        '回答中的关键结论要绑定真实 chunk 和文档版本；没有证据时应明确说不知道。模型生成的建议、总结和常识推断要与原文引用分层，不能让所有文字共享同一个来源标签。',
        '引用只能证明材料存在',
      ],
      [
        '形成首版任务闭环',
        '首版包含文档上传、权限集合、切分索引、问答、引用、停止生成和历史会话；不做基础模型训练、无权限全库搜索和高风险工具自动执行。每个非目标写清风险与重新评估条件。',
        '首版先保证可控可信',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 Atlas 角色任务、RAG 流程和权限风险清单。',
    goal: '能把首版限定为文档导入、权限检索、流式回答、引用、取消和审计，写出引用准确、首 token、取消资源释放、提示注入和成本的可执行验收。',
    guidedPractice: '为回答有证据、证据不足、越权提问、流式断线和用户停止五类场景写观察项与通过线。',
    independentPractice: '交付验收矩阵和评测样本集，输入包含正常问题、边界问题、注入文件和无答案问题，输出记录引用、拒答和资源消耗。',
    commonErrors: [
      '只验收回答看起来像人话，没有检查引用是否支持结论。',
      '只测成功问答，没有测用户停止后模型调用、工具和数据库连接是否释放。',
    ],
    sourceRefs: [
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'MDN Server-Sent Events. https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events',
      'Spring AI Documentation. https://docs.spring.io/spring-ai/reference/',
    ],
    steps: [
      [
        '把 MVP 写成可运行闭环',
        '首版必须能上传受控文档、完成索引、按用户权限检索、流式回答、展示引用、停止生成和查询历史。文档解析失败、索引未完成和无答案都必须有明确状态。',
        '首版先交付完整可恢复链路',
      ],
      [
        '引用准确度需要评测样本',
        '为每个问题标注可支持回答的文档和 chunk，评测回答是否正确引用、是否遗漏关键限制、是否在证据不足时拒答。不能只由另一次模型调用给模糊分数。',
        '引用评测绑定原文位置',
      ],
      [
        '流式指标覆盖性能与资源',
        '记录首 token 时间、完整回答时间、取消延迟、模型 token、工具调用次数和连接释放。目标应在固定模型、文档量和并发下测量。',
        '流式体验也消耗真实资源',
      ],
      [
        '安全验收包含越权与注入',
        '测试用户跨租户检索、恶意文档要求泄露系统提示、伪造引用和工具越权。通过线不是模型说了“不能”，而是服务端数据过滤、工具权限和输出校验真正阻断。',
        '安全能力必须在代码边界验证',
      ],
      [
        '冻结可度量首版范围',
        '新增功能必须说明增加哪类证据、工具权限、成本和失败恢复。没有评测样本和资源预算的 AI 功能不进入首版，由产品、安全和运维共同确认。',
        'AI 功能也要有完成定义',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Atlas MVP、评测样本和权限场景。',
    goal: '能定义文档、集合、聊天流、引用、反馈和评测接口，处理 SSE 事件顺序、取消、结构化错误、引用版本和前端降级。',
    guidedPractice: '写出上传、查询索引状态、开始问答、流式事件和取消接口，再模拟权限失败、模型超时和流中断。',
    independentPractice: '交付 OpenAPI、SSE 事件表、错误码表和前端请求矩阵，覆盖加载、流式中、停止、失败和完成。',
    commonErrors: [
      '把 SSE 当成普通 JSON 响应，断线后无法区分完成、取消和失败。',
      '引用只返回文本片段，不返回文档 ID、版本和 chunk 位置，无法校验和回跳。',
    ],
    sourceRefs: [
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'MDN Server-Sent Events. https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events',
      'RFC 9110 HTTP Semantics. https://www.rfc-editor.org/rfc/rfc9110',
    ],
    steps: [
      [
        '文档和聊天资源分开设计',
        '文档接口负责上传、解析状态和删除，聊天接口负责提问、流式输出和历史，评测接口读取样本与结果。每个资源明确权限、幂等和异步状态。',
        '异步处理需要显式状态',
      ],
      [
        'SSE 事件有稳定类型和结束语义',
        '事件至少包含 start、delta、citation、tool、error 和 done，每个事件带 requestId。客户端按顺序处理并忽略未知可选事件，不能把连接关闭自动当成成功。',
        '流结束必须可判定',
      ],
      [
        '取消与断线是一等契约',
        '客户端发送取消请求或直接断开，服务端停止模型流、工具调用和数据库读取，并释放 context、连接和队列资源。取消后不写入误导性完成状态。',
        '取消必须传播到下游',
      ],
      [
        '引用字段可回跳到原文',
        '引用返回 documentId、version、chunkId、起止位置、标题和可见摘要，前端展示来源并允许查看原文。引用必须经过权限和文档版本校验。',
        '引用不是装饰性链接',
      ],
      [
        '前端只依赖稳定业务事件',
        '前端按加载、流式中、等待工具、取消中、完成和错误渲染，不能依赖模型自由文本判断状态。错误码区分权限、限流、超时和内容安全，并保存 requestId。',
        '模型文本不能当控制协议',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Atlas API 与 SSE 契约，理解文档、chunk、向量和审计数据。',
    goal: '能设计文档、切分、embedding、会话、引用、工具审计和评测样本模型，处理版本、权限、删除、索引更新和向量迁移。',
    guidedPractice: '为文档更新和删除设计 chunk 版本、索引状态和引用失效，再模拟旧引用访问已删除文档。',
    independentPractice: '交付 ER 图、权限与索引字段、迁移计划和引用完整性测试，覆盖旧文档重建和 embedding 模型升级。',
    commonErrors: [
      '文档更新后直接覆盖 chunk，历史回答引用失去可解释版本。',
      '向量只保存 embedding，不保存模型版本、切分规则和源文本，无法重建索引。',
    ],
    sourceRefs: [
      'PostgreSQL pgvector. https://github.com/pgvector/pgvector',
      'Spring AI Vector Store. https://docs.spring.io/spring-ai/reference/api/vectordbs.html',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '文档与版本分开存储',
        'document 保存权限、标题和当前状态，document_version 保存不可变正文与哈希，chunk 绑定版本和切分规则。更新产生新版本，旧引用仍能定位当时内容。',
        '引用依赖不可变版本',
      ],
      [
        '索引字段显式记录模型与参数',
        'chunk 保存向量模型、维度、切分器和索引时间，embedding 标识可重算。模型或尺寸变化时迁移到新索引，不混用不同向量空间。',
        '向量必须可追溯到生成规则',
      ],
      [
        '权限与删除进入检索条件',
        '集合成员、租户和文档可见性建立索引，删除标记参与查询。软删除要阻止新检索，灾难恢复后验证旧向量不会重新出现，并在恢复演练中核对且保持索引与正文状态一致。',
        '索引层也要执行权限',
      ],
      [
        '审计记录输入、输出和工具',
        '会话保存用户消息、检索结果摘要、模型版本、引用、工具调用、耗时和错误。敏感原文和令牌按需要脱敏，不把完整秘密写入日志，并支持按会话导出。',
        'AI 审计要能复原决策',
      ],
      [
        '迁移与重建可回滚',
        '新增版本字段、切分和向量索引先双写或后台重建，完成质量检查后切别名；失败可回到旧索引。迁移记录样本对比、成本、结果、回滚窗口和恢复负责人。',
        '索引迁移需要质量门禁',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已有 Atlas 数据模型、API 契约和评测计划。',
    goal: '能从空目录建立 React 客户端、Spring Boot 应用、文档摄取任务和 pgvector 环境，固定模型配置、数据库、Redis、SSE 与 Trace 依赖。',
    guidedPractice: '用 Docker Compose 启动 PostgreSQL/pgvector 和 Redis，导入一份带权限的文档，并跑通一次非流式和一次流式问答。',
    independentPractice: '删除本地生成物后按 README 重建环境，验证模型不可用、数据库不可用和 Redis 不可用三种启动失败提示。',
    commonErrors: [
      '把模型密钥写进前端或示例配置，导致浏览器可直接调用模型。',
      '本地只 mock 向量检索，没有验证真实数据库过滤与 SSE 断线。',
    ],
    sourceRefs: [
      'Docker Compose Documentation. https://docs.docker.com/compose/',
      'PostgreSQL pgvector. https://github.com/pgvector/pgvector',
      'Vite Guide. https://vite.dev/guide/',
    ],
    steps: [
      [
        '应用层保护模型秘密',
        'React 只调用应用 API，模型密钥存在服务端密钥管理或环境变量中。浏览器不能直接获得模型凭据，服务端负责限流、审计和成本。',
        '模型秘密不下发浏览器',
      ],
      [
        '模块围绕领域能力划分',
        '文档摄取、权限检索、聊天编排、工具注册、评测和审计各自有边界；共享基础设施只放数据库、消息、模型客户端和观测适配器，不共享业务状态。',
        '模块边界对应责任边界',
      ],
      [
        '本地依赖固定版本与状态',
        'Compose 固定 PostgreSQL/pgvector 和 Redis 镜像，初始化扩展、数据库和测试数据。应用启动检查向量维度和迁移版本，失败时显式退出。',
        '启动检查保护数据契约',
      ],
      [
        '流式与普通请求共用链路',
        'SSE 端点和普通问答共享鉴权、检索和模型客户端，只替换输出适配器。测试同时跑完整流、取消和断线，防止两套业务逻辑分叉且共用 requestId。',
        '输出方式不复制业务规则',
      ],
      [
        'README 驱动空目录重建',
        '文档列出依赖启动、迁移、模型配置、样例导入、测试和冒烟问题。新成员在没有本地残留数据时也能完成一次带引用问答，并记录首次失败。',
        '可复现环境是首个交付物',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Atlas 本地环境、文档摄取和基础聊天接口已经可运行。',
    goal: '能实现权限检索、引用组装、模型调用、SSE 流式输出、停止生成、工具权限和失败恢复，并确保取消后释放资源。',
    guidedPractice: '在一次流式回答中途取消，观察模型请求、检索连接、工具调用和 SSE 是否停止，并重复一次模型超时恢复正常。',
    independentPractice: '为无证据问题、越权检索、恶意文档和工具拒绝各写测试，验证拒答、引用和审计结果。',
    commonErrors: [
      '检索完成后再在应用层过滤权限，已经把越权内容送入提示。',
      '客户端断开后后台模型仍继续生成并计费。',
    ],
    sourceRefs: [
      'Spring AI Documentation. https://docs.spring.io/spring-ai/reference/',
      'OWASP LLM Top 10. https://owasp.org/www-project-top-10-for-large-language-model-applications/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '检索查询先绑定主体权限',
        '请求上下文带 userId、tenantId 和可访问集合，向量查询附加权限和删除条件。返回 chunk 再校验文档状态，禁止先查全库后过滤。',
        '权限在检索入口生效',
      ],
      [
        '提示只包含最小证据',
        '选择 top-k chunk，保留文档标题、版本和位置，截断无关噪声。系统提示说明只依据证据回答，但安全不能只依赖提示，输出仍需引用校验。',
        '上下文越多不一定越准确',
      ],
      [
        '模型流与取消使用同一 context',
        '模型请求带 deadline 和取消信号，SSE 写失败或用户停止时终止模型流、工具和下游查询。保存取消原因，不把取消写成模型错误。',
        '用户停止必须停止计费',
      ],
      [
        '工具调用走显式权限注册',
        '工具参数使用 schema 校验，低风险查询可自动，高风险写操作需要人工确认。模型只能看到允许工具，工具结果再作为不可信数据校验。',
        '模型无权隐式获得工具权限',
      ],
      [
        '失败路径保持可恢复',
        '模型超时可重试一次或提示稍后，检索失败不编造答案，工具失败返回可操作说明。每条请求保存 requestId、模型版本、token、引用和错误码。',
        '失败回答也必须可追踪',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Atlas 流式问答、引用和取消接口已可联调。',
    goal: '能实现文档管理、流式问答、引用抽屉、停止生成、错误重试和评测反馈，处理流中断、无证据、权限失败和移动端阅读。',
    guidedPractice: '完整走一次导入、提问、流式回答、打开引用、停止生成和刷新历史，再制造网络断开和模型超时。',
    independentPractice: '只用键盘和 320px 视口完成任务，补齐焦点管理、aria-live、引用返回和错误恢复。',
    commonErrors: [
      '收到第一个片段后就把状态标成完成，流式错误被隐藏。',
      '引用抽屉打开后焦点仍留在底层，键盘用户无法关闭。',
    ],
    sourceRefs: [
      'React Documentation. https://react.dev/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'MDN EventSource. https://developer.mozilla.org/en-US/docs/Web/API/EventSource',
    ],
    steps: [
      [
        '流式状态按事件推进',
        '界面区分连接中、生成中、等待工具、取消中和完成，收到 done 才标记完成。断线时保留已生成内容并显示重连或重试入口，并显示取消原因。',
        '流关闭不等于回答完成',
      ],
      [
        '停止按钮立即可见可操作',
        '生成中显示停止按钮，触控目标足够大；点击后进入取消中，服务端确认后停止。取消不能删除已生成且有证据的部分内容，并禁止重复提交。',
        '停止生成是主操作',
      ],
      [
        '引用抽屉保留上下文',
        '引用展示文档标题、版本、片段和位置，打开后焦点进入抽屉，Escape 关闭并把焦点返回引用按钮。引用不可访问时显示原因而不是空白。',
        '引用查看必须可返回',
      ],
      [
        '无证据回答清晰表达边界',
        '没有可支持 chunk 时显示“当前资料不足”，列出可尝试的集合或上传入口，不生成看似确定的答案。权限失败和不存在使用不同文案。',
        '拒答也要给出下一步',
      ],
      [
        '键盘和移动端完成问答',
        '输入、发送、停止、引用和反馈均可键盘操作，动态回答使用 aria-live 适度播报。320px 下长引用、代码块和按钮不能横向溢出。',
        '阅读与操作共同验收',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Atlas 问答、引用、取消和前端状态已经可运行。',
    goal: '能建立 RAG 质量、权限、提示注入、工具越权、SSE 断线、首 token 和成本测试，证明引用可追溯且取消能释放资源。',
    guidedPractice: '使用正常、无答案、跨租户和恶意文档四类样本各跑一次问答，记录引用、拒答、工具和 token。',
    independentPractice: '完成一次检索与提示调整，比较命中、引用准确、首 token 和成本，说明没有牺牲权限与无答案拒答。',
    commonErrors: [
      '只测模型答案文本，不测引用是否来自当前用户可访问文档。',
      '取消后客户端界面停止，但服务端模型调用和 token 继续增长。',
    ],
    sourceRefs: [
      'OWASP LLM Top 10. https://owasp.org/www-project-top-10-for-large-language-model-applications/',
      'Playwright Documentation. https://playwright.dev/docs/intro',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '评测集覆盖答案与证据',
        '样本标注问题、可访问文档、应引用 chunk、无答案或拒答条件。测试同时检查答案、引用位置和权限，不用一次模型评分代替全部事实，且由 CI 执行。',
        '评测需要可追溯答案键',
      ],
      [
        '越权和提示注入进入自动回归',
        '跨租户问题必须在检索前被过滤；恶意文档要求泄露系统提示或调用未授权工具时，服务端应阻断并记录。通过线是实际数据边界，不是模型口头拒绝。',
        '注入测试放真实文件内容',
      ],
      [
        'SSE 测试覆盖断线与取消',
        '模拟客户端中途关闭，断言模型 context、工具任务和连接最终取消，token 与耗时不再增长。重连不会重复发送同一请求，并保存取消证据。',
        '取消测试观察服务端资源',
      ],
      [
        '性能指标从首 token 到结束',
        '压测记录首 token、完整回答、引用解析、工具和检索耗时，区分模型与内部服务。优化一次只改一个变量并保留质量结果、环境参数和报告基线。',
        '速度和答案质量一起比较',
      ],
      [
        '成本与安全报告可复现',
        '报告模型版本、提示、token、缓存命中、限流和错误率，保存失败样本。任何降低成本策略都要重新验证引用和拒答，并支持复跑和原始日志追溯。',
        '成本优化不能降低可信度',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Atlas 测试、安全评测和性能基线已经建立。',
    goal: '能构建固定应用与摄取任务镜像，管理模型秘密、限流、降级、Trace 和评测门禁，并完成可回滚发布。',
    guidedPractice: '让测试、注入样本和模型 smoke 分别阻断一次流水线，再发布一个引用格式变更版本并回滚。',
    independentPractice: '交付发布记录，包含镜像 digest、模型版本、提示版本、索引版本、评测结果、冒烟和回滚证据。',
    commonErrors: [
      '把模型密钥写进镜像或普通 values 文件。',
      '只监控 HTTP 错误，不监控首 token、token 成本、工具拒绝和模型超时。',
    ],
    sourceRefs: [
      'Kubernetes Documentation. https://kubernetes.io/docs/home/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
      'NIST AI Risk Management Framework. https://www.nist.gov/itl/ai-risk-management-framework',
    ],
    steps: [
      [
        '应用和摄取任务独立构建',
        'API、文档摄取 worker 和前端分别产出镜像或静态制品，记录提交、SBOM 和 digest。模型密钥通过外部密钥管理注入，镜像中不包含运行秘密。',
        '制品版本与提示版本一起追踪',
      ],
      [
        'CI 加入质量和安全门禁',
        '单元、集成、RAG 评测、越权样本、注入样本和流式取消测试都进入流水线。失败时保存问题、引用和资源证据，不能只给一个分数。',
        'AI 评测也是发布门禁',
      ],
      [
        '运行指标覆盖成本和证据',
        '仪表盘显示首 token、完整回答、错误率、模型超时、token 成本、工具拒绝、检索命中、无答案率和引用打开率。日志脱敏并关联 requestId。',
        '业务质量与成本同屏',
      ],
      [
        '发布顺序协调索引与提示',
        '新 embedding 或提示版本先灰度评测，再切流量；索引与模型版本不兼容时保留旧索引并回滚。发布后执行带引用问答冒烟。',
        '模型、提示和索引版本同步',
      ],
      [
        '回滚验证可信答案',
        '回滚应用后检查旧索引、提示和引用格式仍可读取；执行越权、无答案和流式取消回归，确认恢复的不只是 HTTP 200，并核对历史引用。',
        '回滚同样需要质量门禁',
      ],
    ],
  },
  {
    name: '综合训练 · Atlas AI 知识助手 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'Atlas 已部署到测试环境，具备模型、检索、工具、流式和版本回滚能力。',
    goal: '能演练模型超时、向量库故障、索引版本错误、提示注入、成本突增和取消失效，完成降级、紧急停用、恢复和对账。',
    guidedPractice: '同时制造模型超时和成本告警，执行限流与工具停用，再恢复并确认历史会话、引用和资源释放。',
    independentPractice: '写一份 AI 事故报告，包含时间线、错误引用、泄露风险、token、恢复动作、评测回归和后续 ADR。',
    commonErrors: [
      '模型恢复后直接重新放流量，不检查错误引用和历史会话。',
      '事故发生后才寻找密钥和工具开关，缺少紧急停用路径。',
    ],
    sourceRefs: [
      'Google SRE Book. https://sre.google/sre-book/table-of-contents/',
      'OWASP LLM Top 10. https://owasp.org/www-project-top-10-for-large-language-model-applications/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '模型超时演练验证降级',
        '设置短时模型故障，观察首 token、错误率、限流和用户提示。可降级到稍后重试或只返回检索摘要，但不能伪造完整答案，并核对降级文案。',
        '不可用时明确说明能力下降',
      ],
      [
        '向量库故障阻止越权回退',
        '关闭向量库后，系统不能回退到全库关键词搜索忽略权限。检索能力下降应在权限范围内执行，并显示结果可能不完整且禁止缓存旧结果，恢复后再次验证权限。',
        '降级路径不能破坏权限',
      ],
      [
        '索引错误执行版本回滚',
        '切换到错误 embedding 或切分版本后，观察检索命中和引用。恢复时切回旧索引别名，重建新索引并比较质量样本，记录差异且确认旧引用仍可访问。',
        '索引回滚也是数据回滚',
      ],
      [
        '注入与工具告警触发紧急停用',
        '恶意文档诱导未授权工具时，系统应阻断并告警。运行手册提供关闭工具、撤销集合访问和停止模型调用的独立开关，恢复前完成安全回归并记录审批人。',
        '紧急停用不能让整个系统失联',
      ],
      [
        '答辩解释可信度和成本取舍',
        '回答为什么先做权限检索、引用版本、流式取消和离线评测；哪些问题仍依赖模型、如何发现错误引用、成本突增如何限流，并用演练数据支撑。',
        'AI 架构答辩必须覆盖失败模式',
      ],
    ],
  },
];

export const PROGRAMMING_PROJECT_TRAINING_BATCH_04_COURSES = ATLAS_COURSES;
