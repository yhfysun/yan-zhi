// P15 综合训练第一批手写样板：Studio、Pulse、TeamFlow 各 10 个阶段。
// 课程名必须与 projects.ts 中 PHASE_META 生成的 courseName 逐字一致。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P15 · 综合训练项目' as const;

const STUDIO_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · Studio 企业官网 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '不要求编程经验，但需要能使用终端、编辑器和浏览器 DevTools，并愿意记录访谈与流程证据。',
    goal: '能把品牌负责人、潜在客户、内容编辑和移动访客的任务分开描述，产出一张可验证的用户任务卡、一张主流程与异常流程图，以及 Studio 首版明确不做的边界清单。',
    guidedPractice: '分别模拟四类角色完成一次咨询、更新案例、移动端浏览和内容审核；为每个动作记录触发条件、输入、系统反馈、成功标准和失败代价，再把同一条需求改写成“任务而不是页面”。',
    independentPractice: '独立交付三张用户任务卡、一张从首页到案例再到咨询的主流程图、一张包含空结果、网络失败和内容过期的异常流程图，并用一次同伴走查证明每张卡都能被第三人复述。',
    commonErrors: [
      '把“做一个案例页”直接当成需求，却没有说明访客为何进入、要比较什么证据、何时算完成咨询任务。',
      '只访谈品牌负责人，遗漏内容编辑和移动访客，导致页面上线后无法更新案例或用触屏提交表单。',
    ],
    sourceRefs: [
      'Nielsen Norman Group: User Interviews. https://www.nngroup.com/articles/user-interviews/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'WHATWG HTML Living Standard. https://html.spec.whatwg.org/',
    ],
    steps: [
      [
        '先画角色与决策链',
        'Studio 官网同时服务于外部客户和内部内容人员：品牌负责人决定服务如何表达，潜在客户判断案例是否可信，内容编辑负责长期更新，移动访客常在碎片时间完成浏览与咨询。先记录每个角色知道什么、需要比较什么、在哪个动作上会离开，而不是只写年龄和职业画像。',
        '角色描述必须连接到具体任务',
      ],
      [
        '把任务、阻碍和替代方案分开记录',
        '潜在客户的任务可能是“在三十秒内判断这家工作室做过同行业项目”，阻碍包括案例缺少行业标签、结果不可量化或联系入口埋在页尾，替代方案可能是去社交平台查看更新。内容编辑的任务是“不改代码发布案例”，阻碍是内容散落在组件中。三类信息分开记录，后续才能设计页面和验收。',
        '任务卡先写结果，再写界面',
        {
          title: '把四类用户任务打印成可检查的任务卡',
          language: 'javascript',
          code: `const tasks = [
  { actor: '潜在客户', trigger: '看到案例', success: '30 秒内找到行业与结果' },
  { actor: '内容编辑', trigger: '发布新案例', success: '不改组件即可更新内容' },
  { actor: '移动访客', trigger: '打开联系页', success: '触屏完成咨询且错误可读' },
  { actor: '品牌负责人', trigger: '评审首页', success: '服务差异与报价方式清晰' },
];

for (const task of tasks) {
  console.log([task.actor, task.trigger, task.success].join(' | '));
}`,
          output: `潜在客户 | 看到案例 | 30 秒内找到行业与结果
内容编辑 | 发布新案例 | 不改组件即可更新内容
移动访客 | 打开联系页 | 触屏完成咨询且错误可读
品牌负责人 | 评审首页 | 服务差异与报价方式清晰`,
        },
      ],
      [
        '主流程和异常流程一起走',
        '主流程从访客进入首页开始，经过服务理解、案例筛选和联系提交；异常流程至少包含案例为空、筛选无结果、表单请求失败、图片加载失败和内容过期。每一步都写输入、界面状态、系统反馈和退出路径，尤其是提交失败后保留已填内容，避免用户重新输入。',
        '异常流程必须能回到主任务',
      ],
      [
        '用真实内容验证理解是否成立',
        '从工作室现有资料中选三条案例，分别记录客户背景、问题、做了什么、结果和可公开证据；若缺少结果数据，就把“结果待补充”标成内容风险，不要编造指标。联系方式也要和真实工作流对齐，明确首版是邮件通知、本地 mock 还是人工复制，避免把未接 CRM 说成已经自动化。',
        '内容缺口也是需求证据',
      ],
      [
        '用可复述性完成阶段交接',
        '阶段结束前让另一位同学只看任务卡和流程图，复述谁会访问、为什么来、如何判断成功、失败后去哪里。若对方需要猜测页面结构或业务规则，说明证据仍不完整。最后把非目标写清：首版不做在线支付、不接真实 CRM、不做复杂动画系统，并记录这些决定由谁确认。',
        '第三人能复述才算理解完成',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已完成 Studio 用户任务卡和主流程，能区分访客目标、内容编辑目标与品牌负责人的约束。',
    goal: '能把 Studio 首版收敛为五个页面和三条真实案例，写出可执行的成功与失败验收场景，并把 LCP、CLS、移动宽度、键盘操作和表单错误纳入同一张验收表。',
    guidedPractice: '把原始需求拆成“必须有、以后再做、明确不做”三列；把首页、案例和联系流程各写一条 Given/When/Then，再把 LCP、CLS、320px 溢出和 axe 严重问题转成可测量的门槛。',
    independentPractice: '交付一份 MVP 范围表和一张验收矩阵，要求每条标准都包含触发条件、观察值、通过线和不通过的修复动作，并用另一个同学检查是否存在无法判断好坏的空泛表述。',
    commonErrors: [
      '把“页面好看”“体验流畅”写成验收标准，却没有视口、时间、交互路径或可观察结果。',
      '把内容编辑、SEO、表单失败和移动导航都塞进首版，导致页面数量与项目时间失控。',
    ],
    sourceRefs: [
      'web.dev Core Web Vitals. https://web.dev/articles/vitals',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'Playwright Documentation. https://playwright.dev/docs/intro',
    ],
    steps: [
      [
        '先把 MVP 钉在页面与内容上',
        'Studio 首版锁定首页、服务页、案例页、关于页和联系页，内容侧只保留三条真实案例；案例筛选、在线支付、真实 CRM 和复杂动画分别标成后续或非目标。页面清单必须对应导航与 URL，避免开发到一半才临时增加“团队博客”或“客户登录”。',
        '页面数量与内容条数都要固定',
      ],
      [
        '验收语句必须能被第三者执行',
        '把“首页清楚”改写成“访客能在 30 秒内从首屏找到服务、行业案例与咨询入口”，把“表单可用”改写成“空邮箱提交后焦点落到邮箱输入，错误文本通过 aria-describedby 关联且页面不刷新”。每条场景都写前置状态、操作、预期反馈和失败证据。',
        'Given/When/Then 不要省略输入状态',
      ],
      [
        '性能预算绑定真实页面',
        '首屏 LCP 目标为 2.5 秒以内，CLS 目标小于 0.1，320 到 1440 像素不得横向溢出；图片必须预留宽高或宽高比，首屏主图不能依赖滚动后才加载。预算要在同一台设备、同一网络模板和同一构建产物上测量，开发服务器热更新数据不能作为上线结论。',
        '性能数字必须绑定测量环境',
        {
          title: '用脚本检查 Studio 的验收预算',
          language: 'javascript',
          code: `const acceptance = [
  { id: 'A1', metric: 'LCP', observed: 2.1, budget: 2.5 },
  { id: 'A2', metric: 'CLS', observed: 0.04, budget: 0.1 },
  { id: 'A3', metric: 'overflowPx', observed: 0, budget: 0 },
  { id: 'A4', metric: 'axeSerious', observed: 0, budget: 0 },
];

for (const item of acceptance) {
  const passed = item.observed <= item.budget;
  console.log((passed ? 'PASS ' : 'FAIL ') + item.id + ' ' + item.metric +
    ' observed=' + item.observed + ' budget=' + item.budget);
}`,
          output: `PASS A1 LCP observed=2.1 budget=2.5
PASS A2 CLS observed=0.04 budget=0.1
PASS A3 overflowPx observed=0 budget=0
PASS A4 axeSerious observed=0 budget=0`,
        },
      ],
      [
        '非功能目标同时覆盖无障碍与移动端',
        '键盘用户可以打开移动导航、关闭导航、筛选案例并完成表单；焦点顺序与视觉顺序一致，错误不能只靠颜色表达。320px 视口下导航、案例标题和提交按钮不得被固定元素遮住，触控目标至少保持可操作尺寸。axe 只做自动扫描，仍需人工走一遍 Tab、Esc 和错误提示朗读。',
        '自动扫描不能替代真实键盘路径',
      ],
      [
        '范围变更必须带回验收表',
        '任何新增页面、动画或第三方脚本都先回答：它服务哪张任务卡、影响哪条指标、会增加哪些资源与失败路径。若答案不能写进验收矩阵，就进入待办而不是当前迭代。阶段结束时冻结首版范围，并把未做项、原因和重新评估条件交给下一阶段。',
        '没有验收关联的需求不进入首版',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有冻结的 Studio MVP 与验收矩阵，理解 HTTP 请求、响应状态码和 JSON 对象。',
    goal: '能定义页面、案例、服务和联系表单的内容 schema，写清联系请求的成功、校验失败、限流和重复提交响应，并让前端在只有契约的情况下独立开发加载、空、错误和离线状态。',
    guidedPractice: '先写三个资源的字段、必填性、枚举和示例 JSON，再定义 POST /api/inquiries 的请求与响应；用故意错误的邮箱、重复提交和超时分别走一次契约评审，并把前端需要展示的错误文案与稳定错误码分开。',
    independentPractice: '交付 content.schema.json、inquiry.request.json、inquiry.error.json 和一张前端请求矩阵，矩阵覆盖首次加载、筛选无结果、提交成功、422 校验失败、429 限流、超时和重复提交。',
    commonErrors: [
      '只定义成功响应，前端遇到 422、429 或网络中断时只能显示“出错了”，用户不知道如何修正。',
      '把页面标题、SEO 描述和案例正文分别散落在组件里，内容编辑更新时无法形成一个可验证的内容对象。',
    ],
    sourceRefs: [
      'JSON Schema. https://json-schema.org/',
      'MDN HTTP response status codes. https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status',
      'web.dev Fetch API. https://web.dev/articles/introduction-to-fetch',
    ],
    steps: [
      [
        '内容对象先有稳定标识和版本',
        '案例不能只是一段展示文本，至少包含 slug、行业、标题、摘要、问题、行动、结果、证据链接和发布状态；服务和页面也有稳定 id、排序和 SEO 字段。每个接口要固定方法、路径、请求与响应 schema，并说明字段是否必填、枚举范围和更新规则；前端只依赖 schema，不从组件名称倒推数据结构。',
        'slug 与 id 不能互相代替',
      ],
      [
        '联系表单只暴露必要字段',
        '请求字段限定为姓名、邮箱、公司、项目类型、预算区间、需求描述和页面来源，不收集与服务无关的敏感信息。前端必须在提交前做格式校验，服务端仍需重复校验；邮箱、描述和项目类型分别返回字段级错误，方便把错误关联到具体输入框。',
        '前端校验不等于服务端校验',
      ],
      [
        '错误结构要稳定且可本地化',
        '建议使用 code、message、field、requestId 四个核心字段：code 供程序判断，message 供人阅读，field 指向输入，requestId 用于日志追踪。422 表示字段校验失败，429 表示限流，503 表示通知服务暂不可用；不要让前端解析不同句子的错误文案来决定重试。',
        '程序判断 code，人阅读 message',
        {
          title: '生成一次稳定可读的联系请求校验结果',
          language: 'javascript',
          code: `function validateContact(input) {
  const errors = [];
  if (!input.name?.trim()) errors.push({ code: 'NAME_REQUIRED', field: 'name' });
  if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(input.email || '')) {
    errors.push({ code: 'EMAIL_INVALID', field: 'email' });
  }
  if ((input.message || '').length < 20) {
    errors.push({ code: 'MESSAGE_TOO_SHORT', field: 'message' });
  }
  return errors.length === 0
    ? { ok: true, request: { ...input, source: 'studio-site' } }
    : { ok: false, errors };
}

console.log(JSON.stringify(validateContact({
  name: '林舟',
  email: 'linzhou.example.com',
  message: '需要重做官网',
}), null, 2));`,
          output: `{
  "ok": false,
  "errors": [
    {
      "code": "EMAIL_INVALID",
      "field": "email"
    },
    {
      "code": "MESSAGE_TOO_SHORT",
      "field": "message"
    }
  ]
}`,
        },
      ],
      [
        '前端数据边界按状态拆开',
        '首页首屏优先读取已发布的服务与三条案例，案例筛选只改变查询参数并保留 URL 可恢复性；联系表单维护 idle、validating、submitting、success、error 状态，提交失败保留草稿。离线、超时和 429 要显示不同恢复动作，不能都自动重试并造成重复申请。',
        '每个状态都要有退出路径',
      ],
      [
        '用契约样例做并行开发',
        '后端尚未接真实通知时，前端使用固定样例和 mock service，但请求路径、错误码和字段结构与契约一致。为 schema 写样例校验，为错误响应写快照，为重复提交写幂等键测试；只有契约测试通过后，才允许替换 mock 实现。',
        'mock 与真实实现必须共享契约',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已完成 Studio 内容与联系接口契约，能写基本 SQL，并理解主键、唯一约束和发布状态。',
    goal: '能为页面、服务、案例和咨询提交设计最小数据模型，用唯一约束保护 slug、用状态字段表达草稿与发布，并写出可在旧数据存在时执行的迁移、回填和回滚步骤。',
    guidedPractice: '在本地 SQLite 或 PostgreSQL 建 case_study、inquiry 两张表，插入三条草稿和一条重复 slug，观察约束拒绝；再写 publish_at、status 和索引，用查询计划检查案例列表与行业筛选。',
    independentPractice: '交付一份 DDL、一份带三条案例的 seed、一份重复 slug 与非法状态实验、一份迁移回滚说明；要求数据库能主动拒绝空标题、未知状态和重复案例键。',
    commonErrors: [
      '只在 TypeScript 类型里限制发布状态，数据库仍允许写入拼错的状态或空 slug。',
      '直接删掉旧列完成迁移，没有兼容旧版本、回填数据和回滚方案。',
    ],
    sourceRefs: [
      'SQLite Constraint Documentation. https://www.sqlite.org/lang_createtable.html',
      'PostgreSQL Documentation: Constraints. https://www.postgresql.org/docs/current/ddl-constraints.html',
      'PostgreSQL Documentation: Indexes. https://www.postgresql.org/docs/current/indexes.html',
    ],
    steps: [
      [
        '页面、服务与案例分开建模',
        'page 保存路由、标题和 SEO 元数据，service 保存服务名称、摘要和排序，case_study 保存客户背景、行业、结果和证据；页面与案例通过稳定 slug 建立可读链接。不要把整页 HTML 塞进一个 JSON 字段后完全放弃关系，也不要在首版为了未来复杂性过度拆表。',
        '模型先服务查询与更新',
      ],
      [
        'slug 和状态需要数据库级约束',
        'slug 必须非空且唯一，状态限定为 draft、review、published、archived，发布时间在发布状态下不能为空；标题和摘要设置长度边界。约束位置越靠近数据越可靠，前端和后端校验负责给出友好错误，数据库负责最终拒绝非法数据。',
        '数据库是最后一道状态守卫',
      ],
      [
        '咨询提交只保留完成服务所需信息',
        'inquiry 记录姓名、邮箱、项目类型、预算区间、描述、来源页面、创建时间、处理状态和 request_id；request_id 唯一可以配合幂等，敏感字段不能出现在公开内容表。删除或导出策略要提前说明，避免把用户描述永久散落在日志和备份里。',
        'request_id 同时服务幂等与追踪',
        {
          title: '用唯一约束验证案例 slug',
          language: 'sql',
          code: `CREATE TABLE case_study (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (length(title) > 0),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  published_at TEXT
);

INSERT INTO case_study (id, slug, title, status, published_at)
VALUES (1, 'atlas-onboarding', 'Atlas 新人引导', 'published', '2026-10-01');

INSERT OR IGNORE INTO case_study (id, slug, title, status, published_at)
VALUES (2, 'atlas-onboarding', '重复案例', 'draft', NULL);

SELECT COUNT(*) AS cases FROM case_study;
SELECT changes() AS duplicate_inserted;`,
          output: `cases
1
duplicate_inserted
0`,
        },
      ],
      [
        '迁移按先兼容再切换执行',
        '新增列先允许空，回填旧数据的默认值和发布时间，再部署同时能读新旧结构的代码，最后加非空或唯一约束。删除旧列前保留一个发布周期的兼容读路径，并准备从备份或兼容视图恢复的脚本；迁移文件只向前执行，回滚通过新迁移完成。',
        '旧代码与新代码必须短暂并存',
      ],
      [
        '查询模式决定索引与缓存',
        '案例列表按 status、published_at 和行业筛选，索引应覆盖状态和发布时间；后台按 slug 读取单条案例，唯一索引已经足够。缓存键要包含内容版本和筛选条件，发布后主动失效列表；用 EXPLAIN 验证查询计划，避免只凭数据量小就认为索引无用。',
        '先写查询再补索引',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '已确认内容 schema 和联系接口，能使用 Node.js、pnpm 以及浏览器 DevTools。',
    goal: '能从空目录建立 Vite、TypeScript 和静态资源工程，按页面、内容适配器、组件和 mock service 划分边界，并让另一名同学按 README 在本地完成安装、启动、构建和测试。',
    guidedPractice: '创建 src/pages、src/features、src/content、src/lib 和 tests 目录；把页面路由、案例数据读取、表单校验和 mock 请求分别放到独立模块，运行 dev、build、test 三条命令并记录耗时与依赖版本。',
    independentPractice: '交付可运行骨架、模块依赖图、package.json 脚本、锁定文件和一页环境复现说明；在干净目录按说明重装一次，确认不依赖你机器上的全局包或未提交配置。',
    commonErrors: [
      '把内容、请求、DOM 操作和页面布局都写进 main.ts，导致案例筛选和表单无法单测。',
      '只提交 src 而不提交 package.json、锁文件和配置文件，另一台机器无法复现同一构建。',
    ],
    sourceRefs: [
      'Vite Guide. https://vite.dev/guide/',
      'pnpm Documentation. https://pnpm.io/motivation',
      'TypeScript tsconfig Reference. https://www.typescriptlang.org/tsconfig/',
    ],
    steps: [
      [
        '目录边界对应变化来源',
        'src/pages 只负责路由与页面组合，src/features 按案例筛选、联系表单等任务拆分，src/content 提供内容读取与类型适配，src/lib 放通用纯函数。内容编辑和交互逻辑不直接依赖彼此，组件才能在不启动整页的情况下测试。',
        '目录应表达职责而不是技术堆叠',
      ],
      [
        '内容适配器隔离文件格式',
        '首版可以读取本地 JSON，但页面只调用 getPublishedCases 和 getServices，不直接 import 数据文件。适配器负责校验 schema、排序、默认值和发布过滤；未来改接口或 CMS 时只替换适配器，页面和组件契约保持稳定。',
        '页面不依赖具体存储介质',
      ],
      [
        'mock 只模拟网络边界',
        '联系表单通过 submitInquiry 调用 mock service，mock 返回稳定成功、422、429 和超时结构；页面不判断 fetch 是否失败，而是消费统一结果。切换到真实接口时仍保留同一函数签名，这样错误 UI 与重试策略可以提前完成。',
        'mock 的返回要和契约一致',
      ],
      [
        '本地环境固定版本和命令',
        'README 记录 Node.js、pnpm、浏览器和 Playwright 版本，package.json 提供 dev、build、test、test:e2e 脚本，锁文件必须提交。环境变量只保存公开的 base URL 或 mock 开关，不把访问令牌和密钥写进示例文件。',
        '版本与命令必须进入仓库',
        {
          title: '检查 Studio 骨架是否包含可复现入口',
          language: 'javascript',
          code: `import { access, readFile } from 'node:fs/promises';

const required = [
  'src/main.ts',
  'src/pages/home.ts',
  'src/content/cases.json',
  'src/features/contact.ts',
  'vite.config.ts',
  'pnpm-lock.yaml',
];

await Promise.all(required.map((path) => access(path)));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
console.log('files=ok');
console.log('scripts=' + Object.keys(pkg.scripts).sort().join(','));`,
          output: `files=ok
scripts=build,dev,test,test:e2e`,
        },
      ],
      [
        '用干净环境完成复现验收',
        '阶段结束前，在临时目录删除 node_modules，按 README 执行安装、启动、构建和测试；记录首次失败信息与修复。若必须使用全局命令或手动复制文件才能跑通，说明环境仍未固化。最后把模块依赖图与非目标交给下一阶段。',
        '能复现才算完成项目骨架',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: '已完成 Studio 工程骨架和联系接口契约，能写 TypeScript 函数并用 curl 或 fetch 发送请求。',
    goal: '能实现联系申请的校验、幂等、模拟通知、结构化错误和日志脱敏，证明重复提交不会产生两条申请，且网络失败后用户仍能保留草稿并安全重试。',
    guidedPractice: '用 Node.js 内置 HTTP 服务实现 POST /api/inquiries，先将请求校验、idempotency-key 和响应状态拆开，再依次发送正确请求、相同幂等键的重复请求和非法邮箱请求。',
    independentPractice: '交付一个可运行的联系 mock 服务、三条 curl 或 fetch 实验记录、一份错误码表和一页日志样例；日志不能出现完整邮箱、完整需求描述或密钥。',
    commonErrors: [
      '只在前端校验邮箱，服务端收到空字段或超长描述后仍然写入申请。',
      '把每次按钮点击都当成新申请，网络超时后用户重试会生成重复咨询记录。',
    ],
    sourceRefs: [
      'Node.js HTTP Documentation. https://nodejs.org/api/http.html',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'MDN HTTP Idempotent. https://developer.mozilla.org/en-US/docs/Glossary/Idempotent',
    ],
    steps: [
      [
        '申请先进入明确的状态机',
        '联系申请可以处于 received、validated、queued、notified、failed 和 retryable 等状态；收到请求只代表服务端已接收，不代表通知已经送达。状态转换必须由事件驱动，失败后保留请求 id、错误码和下一次可重试时间，不能靠页面按钮文字猜测后端进度。',
        '收到请求不等于通知成功',
      ],
      [
        '校验规则在服务端再次执行',
        '姓名、邮箱、需求描述和项目类型都要设置长度与格式边界，未知字段不进入存储，HTML 和脚本片段按纯文本处理。服务端返回字段级错误，不把内部堆栈和数据库信息发给浏览器；前端根据 field 和 code 将焦点带回对应输入。',
        '服务端负责拒绝非法输入',
      ],
      [
        '通知服务通过接口隔离',
        '首版不接真实 CRM 时，通知模块接收 normaliseInquiry 后生成一条固定消息，并记录 delivery_status；未来替换为邮件或 Webhook 只改适配器。发送超时要进入 retryable，发送成功也不能把用户原文写入普通日志，只记录 request_id 和模板版本。',
        '适配器隔离外部副作用',
      ],
      [
        '幂等键保护重复提交',
        '浏览器首次提交时生成随机 idempotency-key，同一次表单会话的重试复用该键；服务端把键与请求摘要关联，相同摘要返回之前的 201 或 200，不同内容返回 409。这样既防止重复写入，也能发现客户端误用旧键。',
        '幂等键与业务结果必须绑定',
        {
          title: '验证联系接口的校验、幂等和重试',
          language: 'javascript',
          code: `import { createServer } from 'node:http';

const seen = new Map();
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  if (!String(body.email || '').includes('@')) {
    res.writeHead(422, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 'EMAIL_INVALID', field: 'email' }));
    return;
  }
  const key = String(req.headers['idempotency-key'] || '');
  if (seen.has(key)) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ requestId: seen.get(key), duplicate: true }));
    return;
  }
  const requestId = 'req-' + (seen.size + 1);
  seen.set(key, requestId);
  res.writeHead(201, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ requestId, duplicate: false }));
});

await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
const url = 'http://127.0.0.1:' + port + '/api/inquiries';
const send = (email, key) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': key },
  body: JSON.stringify({ email, message: '希望讨论官网改版项目' }),
});
const first = await send('hello@example.com', 'form-7');
const retry = await send('hello@example.com', 'form-7');
const invalid = await send('bad', 'form-8');
console.log('first', first.status);
console.log('retry', retry.status);
console.log('invalid', invalid.status);
server.close();`,
          output: `first 201
retry 200
invalid 422`,
        },
      ],
      [
        '失败恢复以用户草稿为中心',
        '提交前保存非敏感草稿，提交超时显示“请求可能已收到，请使用同一提交号重试”，而不是清空所有输入。429 展示等待时间，503 提供稍后重试和邮件备用入口；进入成功页后清除草稿，并记录 request_id 供客服查询。',
        '重试不能制造第二次申请',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: '完成内容适配器、联系 mock 和验收矩阵，能使用语义化 HTML、CSS 布局及浏览器键盘操作。',
    goal: '能实现 Studio 的响应式导航、案例筛选和联系表单，覆盖加载、空结果、错误、成功、键盘焦点和 320px 移动布局，并保证动效减弱偏好下仍可完成任务。',
    guidedPractice: '先写语义化 HTML 与可聚焦控件，再加 CSS 和少量状态脚本；用 Tab、Shift+Tab、Enter、Space、Esc 走通移动导航和表单错误修复，最后在 320、768 和 1440 三个视口截图。',
    independentPractice: '交付首页、案例页和联系页的可访问版本，附桌面与移动截图、键盘走查表、空筛选截图、422 错误截图和 reduced-motion 检查记录。',
    commonErrors: [
      '用 div 加 click 监听模拟按钮和链接，导致键盘不能聚焦，屏幕阅读器也听不到可操作角色。',
      '移动导航打开后遮住页面内容却没有关闭按钮和焦点管理，用户只能刷新页面才能继续。',
    ],
    sourceRefs: [
      'WAI-ARIA Authoring Practices. https://www.w3.org/WAI/ARIA/apg/',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'Playwright Accessibility Testing. https://playwright.dev/docs/accessibility-testing',
    ],
    steps: [
      [
        '响应式导航先解决遮挡和焦点',
        '导航在桌面显示为水平链接，窄屏改为有明确名称的菜单按钮；打开后焦点进入菜单，Esc 可关闭并把焦点还给按钮，关闭后页面滚动恢复。菜单不能用只有图标的无名称按钮，也不能用固定定位盖住当前标题而不给关闭路径。',
        '打开、关闭和焦点归还都要验收',
      ],
      [
        '案例筛选保留 URL 与空状态',
        '行业筛选使用可操作控件而不是只靠颜色矩形，筛选值写入 URL 查询参数，刷新后能够恢复；无结果时说明当前筛选与清除方式，并保留返回全部案例的按钮。卡片标题、行业和结果按阅读顺序排列，图片或图形不作为唯一信息来源。',
        '筛选状态必须可在刷新后恢复',
      ],
      [
        '表单错误关联到具体字段',
        'label 与输入框通过 for/id 关联，帮助文本和错误文本使用 aria-describedby；提交失败后焦点落到第一个错误字段，并通过 aria-live 播报摘要。邮箱、需求和预算错误分别可读，按钮在提交中保持状态但不重复触发。',
        '错误不能只改变边框颜色',
      ],
      [
        '焦点、滚动和动效服务阅读顺序',
        '页面路由切换后把焦点放到主标题，跳转链接允许键盘用户跳过导航；粘性页头和锚点滚动要为主内容预留空间，避免标题被遮住。prefers-reduced-motion 开启时关闭大幅位移与自动滚动，但不能删除状态反馈。',
        '焦点顺序应与视觉阅读顺序一致',
        {
          title: '验证移动联系表单的错误可读性',
          language: 'javascript',
          code: `import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
await page.goto('http://localhost:5173/contact');
await page.getByLabel('联系邮箱').fill('not-an-email');
await page.getByRole('button', { name: '提交咨询' }).click();
console.log('alert=' + await page.getByRole('alert').textContent());
console.log('focus=' + await page.evaluate(() => document.activeElement?.getAttribute('name')));
console.log('overflow=' + await page.evaluate(() =>
  document.documentElement.scrollWidth > window.innerWidth));
await browser.close();`,
          output: `alert=请输入有效的联系邮箱
focus=email
overflow=false`,
        },
      ],
      [
        '用真实路径完成页面验收',
        '除正常点击外，还要验证键盘打开导航、清空筛选、提交错误表单、成功提交和断网重试；截图只能证明某个时刻的视觉结果，不能替代可访问名称与焦点检查。检查 320px 下标题是否换行、按钮是否被遮住、长案例名是否撑破卡片。',
        '视觉、键盘和状态三条路径同时通过',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Studio 页面与联系 mock 已可运行，能运行 Playwright、读取 Lighthouse 报告并查看网络请求。',
    goal: '能建立内容适配器单测、联系契约测试、三个断点的页面测试和关键页可访问性扫描，并用 Lighthouse 与资源瀑布证据证明 LCP、CLS 和表单失败路径符合预算。',
    guidedPractice: '先为案例排序、发布过滤和表单校验写单测，再用 mock 422、429、超时验证 UI；最后在 home、cases、contact 三个页面执行 axe、键盘走查和 320/768/1440 截图矩阵。',
    independentPractice: '交付测试报告，包含测试命令、通过率、失败样本、Lighthouse 前后对比、两个缺陷的复现与修复记录，以及一份图片优化或缓存策略说明。',
    commonErrors: [
      '只测正常点击成功提交，不测超时、限流、重复提交和键盘返回路径。',
      '在开发服务器上测性能并把热更新资源算进首屏，得到无法复现的 LCP 结论。',
    ],
    sourceRefs: [
      'Playwright Test Documentation. https://playwright.dev/docs/intro',
      'axe-core Documentation. https://github.com/dequelabs/axe-core',
      'web.dev Core Web Vitals. https://web.dev/articles/vitals',
    ],
    steps: [
      [
        '测试分层从纯函数开始',
        '内容适配器和表单校验是纯函数，应先用固定样例覆盖空数组、发布过滤、非法邮箱、超长描述和重复提交键；页面测试只验证用户可见行为，避免把内部实现细节写进大量脆弱断言。',
        '先测边界逻辑，再测浏览器路径',
      ],
      [
        '断点矩阵覆盖真实移动任务',
        '320、768 和 1440 三个宽度都要打开导航、筛选案例和提交错误表单；检查横向溢出、遮挡、触控尺寸和长文本。截图命名包含页面、状态、宽度与提交版本，便于回归时定位差异。',
        '截断测试不能只看静态首页',
      ],
      [
        '自动可访问性扫描后仍需人工走查',
        'axe 能发现缺失名称、低对比度和部分结构问题，但不能判断菜单焦点是否合理、错误播报是否及时。人工用键盘完成导航、筛选、打开错误和返回首页，记录每一步焦点位置与朗读内容。',
        '扫描通过不等于键盘可用',
      ],
      [
        '性能证据来自生产构建',
        '用 pnpm build 后的静态产物启动预览服务器，再采集 LCP、CLS、资源体积和缓存头。首屏图片使用合适格式、明确尺寸和懒加载边界，字体避免阻塞，第三方脚本不得无条件加入首屏。',
        '性能只认可生产构建产物',
        {
          title: '把 Lighthouse 与页面约束汇总成门禁',
          language: 'javascript',
          code: `const result = {
  lcpSeconds: 2.1,
  cls: 0.04,
  axeSerious: 0,
  horizontalOverflow: false,
  formFailureVisible: true,
};

const checks = [
  ['LCP', result.lcpSeconds <= 2.5],
  ['CLS', result.cls < 0.1],
  ['axe', result.axeSerious === 0],
  ['overflow', result.horizontalOverflow === false],
  ['form-failure', result.formFailureVisible === true],
];

for (const [name, passed] of checks) {
  console.log((passed ? 'PASS ' : 'FAIL ') + name);
}
if (checks.some(([, passed]) => !passed)) process.exitCode = 1;`,
          output: `PASS LCP
PASS CLS
PASS axe
PASS overflow
PASS form-failure`,
        },
      ],
      [
        '安全和隐私按数据流检查',
        '联系表单不把令牌写进前端包，不接受 HTML 直接插入页面，跨域请求只允许部署域名；日志不保存完整邮箱和需求原文，第三方分析脚本要说明采集字段。静态站点也要检查依赖漏洞、资源完整性和表单垃圾提交防护。',
        '安全边界跟随每一份用户输入',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Studio 生产构建、性能和可访问性测试已通过，了解静态文件服务器、HTTP 缓存头和基础 CI。',
    goal: '能把 Studio 构建成不可变静态制品，配置 Nginx 或 CDN 的缓存与安全头，接入构建、测试、预览、发布和冒烟检查，并写清静态版本的回滚步骤。',
    guidedPractice: '写多阶段 Dockerfile 或等价静态发布脚本，固定 Node 与 Nginx 版本；构建后检查 dist 文件清单、缓存头、404 页和 gzip/brotli，再从预览环境执行一次首页、案例页和联系表单冒烟。',
    independentPractice: '交付 Dockerfile 或发布脚本、CI 配置、缓存策略表、冒烟脚本和一页回滚说明；要求另一名同学能根据文档把上一个静态版本恢复并验证资源没有混用。',
    commonErrors: [
      '把 node_modules、源码和开发服务器直接发布到生产静态目录，导致体积和攻击面扩大。',
      'HTML 与带哈希的静态资源使用相同长缓存，发布后浏览器继续引用旧资源或新页面找不到旧资源。',
    ],
    sourceRefs: [
      'Docker Multi-stage Builds. https://docs.docker.com/build/building/multi-stage/',
      'nginx Documentation. https://nginx.org/en/docs/',
      'web.dev HTTP Caching. https://web.dev/articles/http-cache',
    ],
    steps: [
      [
        '构建阶段与运行阶段分离',
        '多阶段构建只在 build 阶段安装依赖、执行测试和生成 dist，运行阶段仅包含静态文件、Nginx 与必要配置。锁文件和固定基础镜像保证同一提交产出相同文件；构建参数不得包含私人令牌。',
        '制品只保留运行所需内容',
      ],
      [
        '缓存头按文件稳定性区分',
        '带内容哈希的 JS、CSS 和字体可长缓存 immutable，HTML 和内容 JSON 使用短缓存或必须重新验证；404、错误页和安全头也要在服务器配置中验证。发布时先上传静态资源再切换 HTML，避免旧 HTML 指向尚未上传的新文件。',
        '先上传资源，再切换入口',
      ],
      [
        'CI 固定执行构建、测试和预览',
        '流水线至少包含 install、lint、test、build、image 或 artifact、preview smoke 六个阶段；失败时保留测试报告与构建产物摘要。预览环境使用与生产相同的路由和缓存头，不能只在开发者本机通过。',
        '预览环境必须接近生产',
      ],
      [
        '可观测性覆盖静态站点真实体验',
        '记录构建版本、部署时间、页面路径、LCP/CLS、资源 404、表单请求成功率和 CDN 缓存命中；RUM 数据按版本区分，日志不采集用户完整需求。没有后端时也要有前端错误与资源失败信号。',
        '指标与日志按发布版本关联',
        {
          title: '建立可回滚的静态站点多阶段镜像',
          language: 'dockerfile',
          code: `FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm test && pnpm build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]`,
          output: `docker build -t studio-site:r41 .
docker run --rm -p 8080:80 studio-site:r41
GET /studio-site/index.html -> 200
GET /_assets/app.6f3a1.css -> 200
GET /missing.png -> 404`,
        },
      ],
      [
        '回滚以入口文件为单位',
        '每次发布保留完整静态制品和版本清单，回滚时先恢复上一版 HTML 与 manifest，再确认它引用的哈希资源仍在 CDN。完成首页、案例页、联系表单和 404 冒烟后记录事故时间线；如果缓存未失效，需按代理层规则主动 pur ge 并说明传播时间。',
        '回滚也必须验证跨资源一致性',
      ],
    ],
  },
  {
    name: '综合训练 · Studio 企业官网 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'Studio 已具备静态发布、冒烟和回滚文档，能读取 CDN、Nginx 与浏览器 Network 证据。',
    goal: '能制造资源 404、表单超时、慢网络和错误静态版本，做出安全停发与回滚决定，并用架构取舍、证据和未解决问题完成项目答辩。',
    guidedPractice: '依次断开图片资源、让联系 mock 延迟十秒、替换一个错误 HTML 版本和模拟 CDN 未刷新，记录页面表现、告警、用户影响与恢复动作；每次演练只改变一个变量并保留时间线。',
    independentPractice: '交付故障演练报告、回滚录屏或日志、RUM 与 Lighthouse 对比、ADR 和答辩提纲；要求答辩能在十分钟内说明用户任务、架构、指标、两次取舍和下一步。',
    commonErrors: [
      '只看首页是否打开发布结论，没有验证案例深链、联系表单和旧资源是否仍可用。',
      '把故障原因写成“网络问题”或“CDN 问题”，没有时间、请求路径、版本和恢复证据。',
    ],
    sourceRefs: [
      'Google SRE Workbook: Incident Response. https://sre.google/workbook/incident-response/',
      'web.dev Debugging. https://web.dev/learn/performance/debug',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
    ],
    steps: [
      [
        '先演练可观察的静态资源失败',
        '删除或改名一个首屏图片和一段 CSS，观察页面是否失去可读性、是否有 404 日志、alt 与降级样式是否生效；再恢复文件确认缓存是否需要刷新。资源失败演练要区分“图片不可用”和“页面结构失效”。',
        '资源失败也要保持任务可完成',
      ],
      [
        '表单故障按用户恢复路径演练',
        '让 mock 返回 503、429 和超时，检查提示、草稿、幂等键和备用邮箱入口；失败时页面不能清空输入，也不能把网络异常显示成成功。恢复后使用同一提交号重试，确认客服端只看到一条申请。',
        '失败后的下一步必须明确',
      ],
      [
        'CDN 与缓存错误会造成版本混用',
        '模拟 HTML 已切换但旧哈希资源未上传，或旧 HTML 仍引用已删除资源；用 Network 记录请求 URL、cache-control、age 和响应版本。修复顺序应是恢复资源、切换入口、刷新缓存、再验证深链与表单。',
        '版本一致性优先于恢复速度',
      ],
      [
        '回滚决策要有门槛与负责人',
        '当关键页面无法访问、联系任务中断或错误资源超过既定时间仍无法修复时触发回滚；回滚前记录当前版本、影响页面和最后一次已知正常版本。恢复后执行首页、案例、联系、404 和移动断点检查。',
        '回滚门槛要提前写成可观察条件',
        {
          title: '用健康证据决定发布还是回滚',
          language: 'javascript',
          code: `const current = { version: 'r42', homepage: true, cases: false, form: false, lcp: 4.1 };
const previous = { version: 'r41', homepage: true, cases: true, form: true, lcp: 2.1 };

function decide(next, fallback) {
  const critical = next.homepage && next.cases && next.form;
  const performance = next.lcp <= 2.5;
  const action = critical && performance ? 'keep' : 'rollback';
  const target = action === 'keep' ? next : fallback;
  return action + ':' + target.version;
}

console.log(decide(current, previous));`,
          output: `rollback:r41`,
        },
      ],
      [
        '项目答辩用证据串起取舍',
        '答辩先说明谁会用什么任务，再展示任务卡、架构图、页面与接口契约，最后用测试和故障演练证明边界。至少解释一个没有做的功能、一个被否决的方案和一个下一步，不要只逐页展示截图。',
        '答辩要让证据支持每个设计决定',
      ],
    ],
  },
];

const PULSE_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '完成 JavaScript 与 TypeScript 基础，能够区分页面、接口和后台任务，并能记录运营流程与异常状态。',
    goal: '能把内容运营、数据分析师、值班编辑和系统管理员的驾驶舱任务分开，明确热点发现、证据查看、来源健康和告警接管四条路径，并写出 Pulse 首版不承担的分析与采集边界。',
    guidedPractice: '模拟运营在一次突发事件中查看热点、打开证据、筛选来源并接管告警，再让管理员检查来源积压；记录每个角色需要的首个数字、上下文证据、可执行动作和失败代价。',
    independentPractice: '交付四张角色任务卡、一张热点到证据再到告警的主流程图，以及一张来源中断、事件重复、数据过期和无权限的异常流程图。',
    commonErrors: [
      '只描述“做一个实时大屏”，没有说明运营看到数字后要做什么动作，也没有定义事件证据和来源。',
      '把全部角色塞进同一个权限视图，普通编辑能修改采集配置，审计员却看不到关键操作记录。',
    ],
    sourceRefs: [
      'Next.js App Router Documentation. https://nextjs.org/docs/app',
      'WHATWG Server-sent events. https://html.spec.whatwg.org/multipage/server-sent-events.html',
      'Nielsen Norman Group: Task Analysis. https://www.nngroup.com/articles/task-analysis/',
    ],
    steps: [
      [
        '先识别运营决策的触发条件',
        '内容运营通常在热点突然上升、来源失真或告警堆积时打开 Pulse；数据分析师关注趋势与对比，值班编辑需要在有限时间内接管告警，管理员关注采集健康和容量。任务卡要写触发事件、首先看到什么、下一步动作和无法判断时的替代流程。',
        '实时页面首先服务决策而非展示数据',
      ],
      [
        '热点、证据和动作必须同屏关联',
        '热点卡片不能只有分值，还要显示时间窗口、来源数量、代表性事件和最近告警；打开热点后能沿着 cursor 查看事件时间线，并回到来源健康。运营的完成标准是“能解释热度为何变化并决定是否接管”，不是“页面出现了图表”。',
        '数字必须能追溯到证据',
      ],
      [
        '来源健康与采集积压分开表达',
        '来源健康描述采集是否在线、最近成功时间和错误率，积压描述尚未处理的事件数量与最老事件年龄；两者同时恶化时，先阻止错误数据扩散，再处理容量。管理员任务要能暂停单个来源、重试失败批次并查看操作影响。',
        '健康、延迟和积压是三个状态',
        {
          title: '把运营任务按紧急度与影响排序',
          language: 'javascript',
          code: `const tasks = [
  { actor: '值班编辑', task: '接管来源中断告警', severity: 5, impact: 5 },
  { actor: '内容运营', task: '打开热点证据', severity: 3, impact: 4 },
  { actor: '数据分析师', task: '比较两个来源趋势', severity: 2, impact: 3 },
  { actor: '系统管理员', task: '查看采集积压', severity: 4, impact: 5 },
];

const ordered = [...tasks].sort((a, b) =>
  (b.severity * 2 + b.impact) - (a.severity * 2 + a.impact));
for (const item of ordered) {
  console.log(item.actor + ' | ' + item.task + ' | score=' + (item.severity * 2 + item.impact));
}`,
          output: `值班编辑 | 接管来源中断告警 | score=15
系统管理员 | 查看采集积压 | score=13
内容运营 | 打开热点证据 | score=10
数据分析师 | 比较两个来源趋势 | score=7`,
        },
      ],
      [
        '权限按可执行动作设计',
        '运营可以筛选热点和查看证据，值班编辑可以接管或关闭告警，管理员才能修改来源和容量阈值，审计员读取配置变更记录。权限不能只隐藏按钮，API 必须在对象级别检查来源、租户和动作。',
        '隐藏按钮不等于授权',
      ],
      [
        '把非目标写进产品边界',
        'Pulse 首版不做全网舆情采集、复杂推荐算法和移动原生 App，只接入预先定义的内容来源与事件流；热点分值是运营辅助信号，不是事实结论。阶段结束前用第三人复述每个角色的任务、证据和失败恢复路径。',
        '先限制数据范围再谈实时',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 Pulse 角色任务卡和主流程，能读懂 HTTP 请求、SSE 事件和浏览器性能指标。',
    goal: '能把 Pulse 首版收敛为来源列表、事件时间线、热度卡片、实时流和基础筛选，写出首屏、首事件、断线恢复和慢消费者预算，并让每条验收都有可观察证据。',
    guidedPractice: '把原始“大屏看全网热点”拆成必须有、以后再做、明确不做三列；分别写首次加载、打开事件、SSE 断开三秒后恢复、来源无权限和慢客户端积压的验收场景。',
    independentPractice: '交付一页范围表、一张失败场景矩阵和一份指标口径说明，要求每个指标说明测量入口、采样窗口、通过线和不通过时的处理动作。',
    commonErrors: [
      '把“实时”写成没有时间窗口的目标，导致首屏、流式首事件和后台刷新混为一谈。',
      '只测桌面大屏，不定义窄屏、屏幕阅读器、慢客户端和来源无权限时的体验。',
    ],
    sourceRefs: [
      'web.dev Core Web Vitals. https://web.dev/articles/vitals',
      'web.dev Interaction to Next Paint. https://web.dev/articles/inp',
      'WHATWG HTML Living Standard: Server-sent events. https://html.spec.whatwg.org/multipage/server-sent-events.html',
    ],
    steps: [
      [
        'MVP 只保留一条完整观察链路',
        '首版页面固定为来源列表、事件时间线、热度卡片、实时流和基础筛选，允许运营从热点进入证据并标记告警接管；复杂推荐、全网采集和原生 App 不进入首版。每个页面都要对应资源与权限，不临时增加无数据来源的仪表盘。',
        '先做通一条链路再加视图',
      ],
      [
        '验收语句包含时间和失败条件',
        '把“实时显示”改写成“连接建立后一秒内出现首条事件，断开后三秒内自动重连并从最后 cursor 补回缺失事件”；把“来源健康”改写成“最近成功时间超过五分钟时显示 stale 和告警入口”。',
        '实时指标必须带窗口和起点',
      ],
      [
        '预算覆盖首屏与实时流两个时间轴',
        '首屏 LCP 小于 2.5 秒，服务端首屏不等待实时流；首个 SSE 事件目标小于一秒，事件插入后的交互延迟用 INP 观察。慢消费者不能在服务端无限缓存，超过待发送上限时应记录并断开，客户端通过 cursor 恢复。',
        '首屏预算与流式预算分开测量',
      ],
      [
        '可访问性覆盖图表和实时更新',
        '热度趋势必须有文字摘要、表格或可读时间线替代，颜色不能是唯一状态；实时插入使用受控 aria-live，不能每条事件都打断屏幕阅读器。窄屏可将并排面板改为可切换区域，但筛选和告警动作仍可到达。',
        '实时更新不能制造朗读风暴',
      ],
      [
        '指标口径写进发布门禁',
        '为每个指标记录采样入口：LCP 来自浏览器，首事件来自服务端和客户端时间差，断线恢复看重连日志，慢消费者看待发送队列和断开数量。没有证据的指标不能写“符合预期”，也不能用开发环境日志代替生产观察。',
        '每项实时指标都要有采样入口',
        {
          title: '把 Pulse 的实时验收写成可执行门禁',
          language: 'javascript',
          code: `const contracts = [
  { name: 'LCP', observed: 2.2, budget: 2.5, unit: 's' },
  { name: 'first-event', observed: 720, budget: 1000, unit: 'ms' },
  { name: 'reconnect', observed: 1800, budget: 3000, unit: 'ms' },
  { name: 'slow-client-drop', observed: 0, budget: 0, unit: 'count' },
];

for (const item of contracts) {
  const passed = item.observed <= item.budget;
  console.log(item.name + '=' + item.observed + item.unit +
    ' budget=' + item.budget + item.unit + ' ' + (passed ? 'PASS' : 'FAIL'));
}`,
          output: `LCP=2.2s budget=2.5s PASS
first-event=720ms budget=1000ms PASS
reconnect=1800ms budget=3000ms PASS
slow-client-drop=0count budget=0count PASS`,
        },
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '理解 HTTP、JSON、分页游标和 SSE 基本帧格式，能写出资源字段与请求响应示例。',
    goal: '能定义 sources、events、alerts、stream 和 cursor 分页契约，区分 RSC 首屏数据、客户端筛选状态和实时流状态，并让前端在断线、重复事件和无权限时得到稳定错误。',
    guidedPractice: '为四个资源写请求方法、查询参数、响应结构、错误码和权限条件，再用 curl 或 fetch 构造一次 cursor 分页、一次 403、一次重复事件和一次断线重连。',
    independentPractice: '交付 OpenAPI 或等价契约、三个示例响应、一份前端状态矩阵，以及一套契约测试，覆盖事件去重、cursor 过期、来源禁用和流式鉴权失败。',
    commonErrors: [
      '把 SSE 当普通 fetch 响应，忽略事件 id、event 名称、空行分隔和 Last-Event-ID 恢复语义。',
      '用 offset 分页承载不断插入的实时事件，导致刷新后重复、漏读或时间线跳动。',
    ],
    sourceRefs: [
      'WHATWG Server-sent events. https://html.spec.whatwg.org/multipage/server-sent-events.html',
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'Next.js Data Fetching. https://nextjs.org/docs/app/building-your-application/data-fetching',
    ],
    steps: [
      [
        '资源按观察对象拆分',
        'source 描述采集来源和健康，event 描述时间线事件与证据，topic 描述热点聚合，alert 描述需要操作的告警，stream 只负责按 cursor 发送变化。不要把来源配置、热度和告警都塞进一个 dashboard 响应。',
        '一个资源只承担一个观察对象',
      ],
      [
        'cursor 与 Last-Event-ID 共同表达恢复点',
        '列表查询使用不透明 cursor，事件流使用 SSE id 为客户端提供 Last-Event-ID；服务端只保留有限回放窗口，游标过期返回 410 和可重新加载的 cursor。客户端不能把时间戳字符串当稳定 cursor。',
        'cursor 必须服务去重和回放',
      ],
      [
        'SSE 帧要能独立解析',
        'SSE 以空行分隔帧，event、id、data 和 retry 字段各自有语义；data 可以是多行 JSON。服务端发送事件后保持连接，并通过注释心跳维持代理层连接；客户端必须在收到 id 后用于下一次重连。',
        'event、id、data 不能混成一个字符串',
      ],
      [
        '错误区分刷新、重试和重新认证',
        '401 需要重新登录，403 表示当前用户无权读取该来源或操作告警，404 可表示对象被删除，410 表示 cursor 过期，503 可短暂重试；错误结构至少包含 code、message、retryAfterMs 和 requestId。前端根据 code 选择恢复动作，不解析自然语言。',
        '错误码决定恢复策略',
        {
          title: '解析一条 Pulse SSE 事件',
          language: 'javascript',
          code: `const wire = 'id: 42\\nevent: topic.updated\\ndata: {"topicId":"ai-capital","score":81,"sourceCount":7}\\n\\n';
const [header, data] = wire.trim().split('\\ndata: ');
const fields = Object.fromEntries(header.split('\\n').map((line) => {
  const index = line.indexOf(': ');
  return [line.slice(0, index), line.slice(index + 2)];
}));
const payload = JSON.parse(data);

console.log('event=' + fields.event);
console.log('id=' + fields.id);
console.log('topic=' + payload.topicId);
console.log('score=' + payload.score);`,
          output: `event=topic.updated
id=42
topic=ai-capital
score=81`,
        },
      ],
      [
        '前端状态边界围绕服务端与客户端职责',
        'RSC 或服务端首屏只获取初始 sources、events 和权限快照，客户端负责筛选、实时插入、断线状态和处理用户动作；客户端缓存键包含租户、查看用户和筛选条件。任何乐观插入都必须带稳定 event id，服务端确认后才能去重提交。',
        '服务端首屏与客户端流式状态分开',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 Pulse 资源契约，掌握 SQL 主键、唯一约束、索引和基本事务。',
    goal: '能为 source、event、topic、alert 和 stream cursor 设计去重键、时间窗口与索引，保证重复采集不产生重复事件，并写出游标过期、事件补回和历史表迁移方案。',
    guidedPractice: '在本地 PostgreSQL 建 source 与 event 表，使用 source_id 加 external_id 的唯一约束写入同一事件两次，再用 time_bucket 或时间范围查询生成热度样本；最后用 EXPLAIN 检查来源时间线查询。',
    independentPractice: '交付 ER 图、DDL、迁移和回填脚本、重复事件实验、来源禁用后的查询语义说明，以及一次 checkpoint 或分区索引的验证记录。',
    commonErrors: [
      '只用自增 id 标识事件，来源重复投递时会生成多条相同证据并污染热度。',
      '为所有查询都建索引，忽略写入高频事件带来的维护成本和索引选择。',
    ],
    sourceRefs: [
      'PostgreSQL Constraints. https://www.postgresql.org/docs/current/ddl-constraints.html',
      'PostgreSQL Indexes. https://www.postgresql.org/docs/current/indexes.html',
      'Redis Documentation: Expire. https://redis.io/docs/latest/commands/expire/',
    ],
    steps: [
      [
        '事件身份由来源与外部标识组成',
        'event 至少包含 source_id、external_id、occurred_at、received_at、title、evidence_url 和 payload_version；source_id 加 external_id 构成来源侧幂等键，数据库内再保留主键。topic 聚合与 alert 只引用事件 id，不复制证据正文。',
        '外部标识是采集去重的核心',
      ],
      [
        '热度查询需要时间范围与来源过滤',
        '来源时间线按 source_id 和 occurred_at 倒序索引，窗口聚合按 occurred_at 范围扫描；topic 热度是窗口内事件数量、来源权重和告警状态的派生结果，不能把每次计算结果永久写入事件行。',
        '先写查询计划再建复合索引',
      ],
      [
        '事件流与历史列表采用不同保留策略',
        '高频事件表可按月分区或归档，SSE 回放只保留最近一段时间；列表查询可读历史分区，cursor 指向事件 id 加时间或专用 checkpoint。过期 cursor 返回 410，不允许静默从头开始导致重复插入。',
        '回放窗口和历史窗口不是同一预算',
      ],
      [
        '迁移先补唯一键再切换写入',
        '已有重复数据时先清洗并记录冲突组，新增 external_id 列并回填，再建唯一索引；旧采集器仍可能发送无 external_id 的请求，需在过渡期派生临时键并打标记。删除旧列或改主键前保留回滚路径。',
        '唯一约束建立前先清理冲突数据',
        {
          title: '用唯一约束阻止重复事件',
          language: 'sql',
          code: `CREATE TABLE source (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE event (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES source(id),
  external_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  title TEXT NOT NULL,
  UNIQUE (source_id, external_id)
);

INSERT INTO source (id, name, enabled) VALUES (1, 'industry-feed', 1);
INSERT INTO event (id, source_id, external_id, occurred_at, title)
VALUES (1, 1, 'feed-9001', '2026-11-23T08:00:00Z', '模型发布');
INSERT OR IGNORE INTO event (id, source_id, external_id, occurred_at, title)
VALUES (2, 1, 'feed-9001', '2026-11-23T08:00:00Z', '重复投递');

SELECT COUNT(*) AS events FROM event;
SELECT changes() AS duplicate_inserted;`,
          output: `events
1
duplicate_inserted
0`,
        },
      ],
      [
        '缓存必须可失效且不能替代事实源',
        'Redis 只保存热度快照、来源健康摘要和短时 cursor 状态，TTL 与事件窗口保持一致；缓存失效时从 PostgreSQL 重算，不能把缓存值当成永久历史。缓存键包含租户、来源集合和时间窗口，禁用来源后主动删除相关键。',
        '缓存是加速层而不是账本',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '能使用 Node.js、pnpm、Python 虚拟环境与 Docker Compose，理解 Next.js 与 FastAPI 的基本启动方式。',
    goal: '能从空目录建立 Pulse 的 Next.js 前端、FastAPI 事件服务、PostgreSQL、Redis 与 SSE 通道骨架，划清 RSC、客户端、BFF、事件服务和数据存储的依赖方向。',
    guidedPractice: '创建 apps/pulse-web、services/events、packages/contracts 与 infra；先让 Next 首页读取固定 source 数据，再启动 FastAPI 健康检查，最后用 Compose 启动 PostgreSQL 和 Redis 并记录端口。',
    independentPractice: '交付可运行工程、依赖图、README、环境变量样例、健康检查脚本和一条从网页首屏到 FastAPI 的请求追踪记录。',
    commonErrors: [
      '把数据库密码和模型密钥写进前端环境变量，Next 构建后公开了本应只在服务端使用的秘密。',
      '前端、FastAPI 和数据库各自定义不同的事件字段，联调时靠手工改名，契约很快漂移。',
    ],
    sourceRefs: [
      'Next.js Project Structure. https://nextjs.org/docs/app/getting-started/project-structure',
      'FastAPI Documentation. https://fastapi.tiangolo.com/',
      'Docker Compose Documentation. https://docs.docker.com/compose/',
    ],
    steps: [
      [
        '目录按运行边界拆分',
        'apps/pulse-web 负责 RSC 首屏和客户端交互，services/events 负责查询、缓存和 SSE，packages/contracts 存放共享类型与 schema，infra 存放 Compose 与监控配置。运行单元不同，不应为了共享文件把所有代码塞进一个目录。',
        '目录边界对应部署边界',
      ],
      [
        'RSC 与客户端组件只共享序列化数据',
        '服务端组件读取 source 与 event 摘要，直接传给客户端筛选器；函数、数据库连接和 private 环境变量不能跨边界传递。实时事件通过明确 API 进入客户端状态，避免把整个服务端缓存对象序列化到浏览器。',
        '连接对象不能跨 RSC 边界',
      ],
      [
        'FastAPI 先暴露健康与资源契约',
        '服务启动后先验证 /healthz、/sources 和 /events 三个端点，再接入 SSE；健康检查只证明进程能响应，不证明数据库或 Redis 可用，因此需要区分 liveness、readiness 和依赖状态。',
        '进程存活不等于依赖健康',
      ],
      [
        '本地依赖通过固定版本和端口启动',
        'Compose 固定 PostgreSQL、Redis 和可选观测组件版本，端口与环境变量写入 .env.example，真实秘密不提交。Next、FastAPI 和 Compose 的启动顺序写进 README，并提供一键 smoke 脚本。',
        '本地依赖也必须可复现',
        {
          title: '创建 Pulse 前端与事件服务骨架',
          language: 'bash',
          code: `pnpm create next-app@latest apps/pulse-web --ts --app --src-dir --use-pnpm
mkdir -p services/events packages/contracts infra
python -m venv .venv
source .venv/bin/activate
pip install fastapi uvicorn
uvicorn services.events.main:app --reload --port 8000`,
          output: `apps/pulse-web created
services/events created
packages/contracts created
infra created
Uvicorn running on http://127.0.0.1:8000`,
        },
      ],
      [
        '用一次端到端请求验证骨架',
        '打开 Next 首页，确认页面通过服务端读取至少一个 source；再点击筛选触发客户端请求，Network 中应看到同源 BFF 或 FastAPI 请求，并在响应头或日志里出现 requestId。阶段结束前从干净终端重新安装与启动一次。',
        '骨架完成的标准是一条请求能追踪到底',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Pulse 工程骨架已可运行，理解异步请求、Redis 缓存、SSE 生命周期和基本事件去重。',
    goal: '能实现从来源查询、事件去重、热度缓存到 SSE 发送的后端链路，并证明心跳、慢消费者、断线重连和越权订阅都有可观察行为。',
    guidedPractice: '先写只发送单条事件的 SSE 端点，再加入 event id、心跳和有界队列；用两条重复事件验证去重，用一个故意不读取的客户端验证服务端不会无限增长。',
    independentPractice: '交付一个可运行事件服务、重复与慢消费者实验日志、重连恢复说明和权限测试，证明客户端断开后能从明确 cursor 继续而不是重新从头插入。',
    commonErrors: [
      '在 SSE 循环里无限 await 网络写入，慢客户端让单个连接占满内存且拖住其他连接。',
      '事件重复投递时只在前端去重，服务端和缓存已重复计算，热度因此被放大。',
    ],
    sourceRefs: [
      'FastAPI StreamingResponse. https://fastapi.tiangolo.com/advanced/custom-response/#streamingresponse',
      'WHATWG Server-sent events. https://html.spec.whatwg.org/multipage/server-sent-events.html',
      'Redis Streams Documentation. https://redis.io/docs/latest/develop/data-types/streams/',
    ],
    steps: [
      [
        '查询、缓存和流式发送分层',
        '事件服务先从 PostgreSQL 读取事实，再用 Redis 保存短时热度摘要和游标状态；SSE 端点只负责按 cursor 读取并发送已序列化事件。把数据库查询和网络写入拆开，才能分别设置超时、重试和指标。',
        '事实源与流式通道分开',
      ],
      [
        '去重发生在进入聚合之前',
        'source_id 与 external_id 的唯一约束拒绝重复事件，应用层捕获唯一冲突后返回 duplicate 结果；只有新事件才增加窗口计数并失效热度缓存，避免前端去重掩盖后台数据污染。',
        '先在写入边界去重',
      ],
      [
        'SSE 生命周期包含鉴权、心跳和关闭',
        '建立连接时先校验用户租户、来源集合和订阅权限，发送初始 retry 与心跳；客户端断开、服务端取消或权限撤销时及时释放队列和数据库游标。每个事件包含 id 与 event 名称，客户端用 Last-Event-ID 恢复。',
        '连接建立和取消都必须有清理路径',
      ],
      [
        '有界队列保护慢消费者',
        '每个连接只允许有限待发送事件，队列满时记录 consumer_id、积压数和最后 cursor，然后发送 lag 警告并断开；客户端重连后从最后确认 cursor 补回。不能为了“实时”把所有事件永久保存在服务进程内存。',
        '慢连接必须有明确断开阈值',
        {
          title: '模拟 Pulse 事件去重与有界发送队列',
          language: 'python',
          code: `from collections import deque

seen = set()
queue = deque(maxlen=2)
incoming = [
    ("feed-9001", "模型发布"),
    ("feed-9001", "模型发布"),
    ("feed-9002", "框架更新"),
    ("feed-9003", "融资消息"),
    ("feed-9004", "安全公告"),
]

for event_id, title in incoming:
    if event_id in seen:
        print("duplicate=" + event_id)
        continue
    seen.add(event_id)
    if len(queue) == queue.maxlen:
        dropped = queue.popleft()
        print("drop=" + dropped[1])
    queue.append((event_id, title))
    print("send=" + title)

print("pending=" + str(len(queue)))`,
          output: `send=模型发布
duplicate=feed-9001
send=框架更新
send=融资消息
drop=模型发布
send=安全公告
drop=框架更新
pending=2`,
        },
      ],
      [
        '错误与指标围绕恢复动作设计',
        '数据库超时返回可重试状态并记录 requestId，缓存故障允许回源但限制并发，游标过期返回 410，权限撤销返回 403 并关闭连接。记录连接数、首事件延迟、队列深度、断开数和重连成功率，指标标签不能含用户原文。',
        '每个错误都要对应下一步动作',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Pulse 后端已能返回来源、事件和 SSE 流，理解 React 服务端组件、客户端组件和可访问图表替代文本。',
    goal: '能实现服务端首屏、客户端筛选与实时插入，覆盖连接中、空数据、错误、无权限、断线重连和窄屏布局，并让图表、告警和事件时间线可用键盘和屏幕阅读器理解。',
    guidedPractice: '先渲染静态来源与事件，再接入 EventSource 或 fetch stream；为每个状态写可见提示，最后在桌面和 320px 窄屏走查筛选、打开事件、接管告警和断线恢复。',
    independentPractice: '交付驾驶舱页面、状态矩阵截图、键盘走查记录、图表文字摘要和无障碍自动化报告，要求实时插入不打断用户当前阅读。',
    commonErrors: [
      '把 EventSource 放在服务端组件里，试图在 RSC 渲染期间维持浏览器连接。',
      '每条实时事件都触发 aria-live 播报，屏幕阅读器被高频更新淹没，用户无法继续操作。',
    ],
    sourceRefs: [
      'React Server Components. https://react.dev/reference/rsc/server-components',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
      'Next.js Client Components. https://nextjs.org/docs/app/getting-started/server-and-client-components',
    ],
    steps: [
      [
        '首屏由服务端提供稳定上下文',
        '服务端组件读取来源列表、权限和最近事件摘要，把可序列化字段交给客户端；首屏不等待实时流建立，先显示已有快照和“正在连接”状态。数据库连接、秘密和 SSE 客户端入口不能跨到客户端包。',
        '首屏先可用，再实时增强',
      ],
      [
        '客户端筛选保留 URL 和当前选择',
        '来源、事件类型与时间范围写入查询参数，刷新后恢复；切换筛选时取消旧请求并显示上次结果与加载状态，避免旧响应覆盖新条件。实时插入只作用于当前筛选，用户打开详情时不自动滚动。',
        '筛选请求必须可取消和可恢复',
      ],
      [
        '实时插入按 event id 去重',
        '客户端维护已见 event id 的有界集合，收到 SSE 事件后更新列表和热度摘要，不从零重建整个页面；断线后显示最后更新时间并从 Last-Event-ID 恢复。超过回放窗口时提供重新载入按钮。',
        '实时更新要有稳定身份',
      ],
      [
        '图表提供文本与表格替代',
        '趋势图旁提供当前窗口、最高点、变化幅度和来源数量摘要，详情页可用表格查看同一数据；颜色不能单独表示告警级别，状态文本和形状同时存在。时间线使用有序列表和可读时间。',
        '图表信息必须存在非视觉等价物',
        {
          title: '渲染一张带可访问名称的 Pulse 热点摘要',
          language: 'tsx',
          code: `import { renderToStaticMarkup } from 'react-dom/server';

type Topic = { name: string; score: number; sources: number; status: string };

function TopicRow({ topic }: { topic: Topic }) {
  return (
    <table>
      <caption>热点摘要</caption>
      <thead><tr><th>主题</th><th>温度</th><th>来源</th><th>状态</th></tr></thead>
      <tbody>
        <tr>
          <td>{topic.name}</td>
          <td>{topic.score}</td>
          <td>{topic.sources}</td>
          <td>{topic.status}</td>
        </tr>
      </tbody>
    </table>
  );
}

console.log(renderToStaticMarkup(
  <TopicRow topic={{ name: 'AI 资本支出', score: 81, sources: 7, status: '上升' }} />,
));`,
          output: `<table><caption>热点摘要</caption><thead><tr><th>主题</th><th>温度</th><th>来源</th><th>状态</th></tr></thead><tbody><tr><td>AI 资本支出</td><td>81</td><td>7</td><td>上升</td></tr></tbody></table>`,
        },
      ],
      [
        '窄屏与键盘路径必须能完成任务',
        '窄屏把来源、时间线和告警布局改为可切换面板，切换后焦点仍可预期；告警接管使用真实按钮，打开详情后提供返回路径。实时更新不得抢走焦点，reduced-motion 下关闭滚动与大幅动画。',
        '移动端不是压缩桌面表格',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'Pulse 前后端已接入 SSE，能运行单元测试、契约测试与浏览器自动化，并查看 Redis 和数据库日志。',
    goal: '能验证契约兼容、租户权限、SSE 中断恢复、慢消费者和首屏性能，形成可复现的失败注入记录，而不是只测一次正常实时更新。',
    guidedPractice: '让事件服务分别返回重复事件、403、503、错误 cursor 和延迟事件，观察前端状态与服务端指标；再限制客户端读取速度，确认连接被断开且能从 cursor 恢复。',
    independentPractice: '交付测试报告，覆盖契约、重连、慢客户端、来源权限和首屏性能；记录一次失败如何定位到服务端队列、缓存或前端去重层。',
    commonErrors: [
      '测试只在同一条 SSE 连接上等待成功事件，没有验证断线、重启和 Last-Event-ID 恢复。',
      '只检查页面是否显示数据，不验证跨租户来源和事件是否被 API 拒绝。',
    ],
    sourceRefs: [
      'WHATWG Server-sent events. https://html.spec.whatwg.org/multipage/server-sent-events.html',
      'Playwright Network Interception. https://playwright.dev/docs/network',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
    ],
    steps: [
      [
        '契约测试固定字段与错误码',
        '对 sources、events、alerts 和 stream 各保存一份成功与失败样例，检查新增字段不会破坏客户端，删除字段或改变枚举会被发现。SSE 测试要解析 id、event、data 和空行边界，不把原始字符串当唯一断言。',
        '契约测试覆盖向前兼容',
      ],
      [
        '权限测试必须跨租户和跨来源',
        '创建两个租户、两个来源和不同角色，验证用户读取来源、事件、告警和建立流时都经过对象级检查；撤销来源权限后，已建立连接应被关闭或下一事件被拒绝，不能只依赖前端隐藏。',
        '实时连接也要持续授权',
      ],
      [
        '断线与重启按恢复点验收',
        '关闭浏览器连接或重启事件服务，三秒内重连并从 Last-Event-ID 补回；重复事件必须被去重，过期 cursor 必须显示可重新加载状态。记录重连次数、缺失事件数量和服务端最后发送位置。',
        '恢复结果要比连接状态更重要',
      ],
      [
        '慢消费者需要主动保护服务',
        '在测试客户端暂停读取，服务端队列达到上限后记录并断开，同时继续服务正常客户端。恢复时使用最后收到的事件 id，检查列表无重复和断层；若只在前端关闭 EventSource 而服务端仍缓存，实验无效。',
        '保护服务端内存优先于保持单条连接',
        {
          title: '模拟慢消费者触发有界队列断开',
          language: 'javascript',
          code: `const consumers = [
  { id: 'editor-1', pending: 0, maxPending: 2, active: true },
  { id: 'dashboard-2', pending: 0, maxPending: 2, active: true },
];
const events = [101, 102, 103, 104, 105, 106];

for (const eventId of events) {
  for (const consumer of consumers) {
    if (!consumer.active) continue;
    if (consumer.pending >= consumer.maxPending) {
      consumer.active = false;
      console.log('disconnect=' + consumer.id + ' last=event-' + (eventId - 1));
      continue;
    }
    consumer.pending += 1;
    if (consumer.id === 'dashboard-2') consumer.pending = 0;
  }
}
console.log('active=' + consumers.filter((item) => item.active).map((item) => item.id).join(','));`,
          output: `disconnect=editor-1 last=event-102
active=dashboard-2`,
        },
      ],
      [
        '性能与安全结论必须有证据',
        '记录生产构建的 LCP、首事件延迟和内存曲线，查看慢请求与连接数；检查日志是否含用户邮箱、来源密钥和完整事件正文。测试报告按场景列出通过、失败、恢复动作和残留风险，不能只贴一张流水线绿色截图。',
        '性能和安全都按真实请求链路验收',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'Pulse 前端、事件服务与数据依赖已能本地联调，理解容器、健康检查、Trace 和基础发布策略。',
    goal: '能把 Next、FastAPI、PostgreSQL 和 Redis 组合成可发布制品，配置探针、迁移、Trace、指标和冒烟流程，并写清 SSE 连接排空与版本回滚策略。',
    guidedPractice: '用 Compose 启动 web、event、postgres 和 redis，分别验证 readiness、数据库迁移、SSE 首个事件和慢消费者指标；再构建带固定标签的镜像并执行一次预览发布。',
    independentPractice: '交付 Compose 或部署清单、CI 配置、探针说明、发布顺序表、回滚手册和一次从事件服务故障中恢复的记录。',
    commonErrors: [
      '只给 Web 进程配置健康检查，事件服务连接 Redis 或数据库失败后仍被标记为健康。',
      '发布事件服务时直接终止旧连接，没有排空或重连策略，用户看到长时间断线且 cursor 丢失。',
    ],
    sourceRefs: [
      'Docker Compose Documentation. https://docs.docker.com/compose/',
      'Kubernetes Documentation: Pod Lifecycle. https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '每个运行单元使用独立镜像或构建产物',
        'Next 与 FastAPI 分别构建、打版本标签并记录提交；数据库和 Redis 使用固定版本，迁移作为显式步骤运行，不把开发依赖和秘密写入镜像层。',
        '制品身份要能追溯到提交',
      ],
      [
        'ready 与 live 分开表达依赖状态',
        'liveness 只检查事件进程能否继续运行，readiness 检查数据库和 Redis 是否可访问、迁移是否完成、必要队列是否可写；SSE 连接建立后再检查用户权限。探针失败不能无限重启一个正在等待依赖的服务。',
        '存活与可接收流量不是一回事',
      ],
      [
        '可观测性沿一次事件追踪',
        '为来源查询、去重写入、缓存刷新、SSE 发送和客户端重连生成关联 requestId 或 traceId；记录连接数、首事件延迟、待发送队列深度、断开原因和重连成功率，避免泄露用户内容。',
        '一条事件要能跨服务追踪',
      ],
      [
        '发布时先兼容契约再排空连接',
        '部署顺序先迁移兼容数据库、再滚动发布事件服务，最后发布前端；旧实例停止接新连接后允许有限时间排空，客户端收到重连提示并从 Last-Event-ID 恢复。发布期间禁止删除旧事件字段。',
        '发布顺序必须同时兼容新旧连接',
        {
          title: '定义 Pulse 发布依赖与健康检查',
          language: 'yaml',
          code: `services:
  web:
    image: pulse-web:r18
    ports: ["3000:3000"]
    depends_on: [events]
  events:
    image: pulse-events:r18
    ports: ["8000:8000"]
    environment:
      DATABASE_URL: postgresql://pulse:pulse@postgres:5432/pulse
      REDIS_URL: redis://redis:6379
      OTEL_EXPORTER_OTLP_ENDPOINT: http://otel-collector:4318
    depends_on: [postgres, redis]
  postgres:
    image: postgres:16.4
    environment:
      POSTGRES_USER: pulse
      POSTGRES_PASSWORD: local-only
      POSTGRES_DB: pulse
  redis:
    image: redis:7.4

networks:
  default:
    name: pulse-local`,
          output: `docker compose config --services
web
events
postgres
redis
docker compose up -d
events readiness=database:ok,redis:ok
web smoke=200
stream first-event=640ms`,
        },
      ],
      [
        '回滚覆盖代码、契约和缓存',
        '确认上一版镜像、数据库迁移兼容性、Redis 键格式和 Last-Event-ID 语义后再回滚；回滚后验证首屏、SSE、断线恢复和告警接管。若旧版本无法读取新 cursor，必须明确迁移或清空策略，不能直接切换。',
        '回滚不是只换镜像标签',
      ],
    ],
  },
  {
    name: '综合训练 · Pulse 实时驾驶舱 · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'Pulse 已完成本地发布和基本观测，能查看服务日志、Redis 指标、数据库连接与浏览器 Network。',
    goal: '能演练来源中断、Redis 故障、SSE 连接泄洪和错误版本发布，按影响范围决定降级、暂停或回滚，并用运行图和证据完成项目答辩。',
    guidedPractice: '逐次让一个来源停止更新、删除 Redis 热度键、制造大量短连接并回滚事件服务版本；每次只注入一个故障，记录首个异常、用户可见表现、告警触发和恢复时间。',
    independentPractice: '交付故障演练报告、恢复脚本、运行手册、一张实时链路图和十分钟答辩提纲，明确哪些失败会降级、哪些必须停止发布。',
    commonErrors: [
      'Redis 故障时事件服务直接整体返回 500，没有从 PostgreSQL 读取已有事实或限制流量。',
      '告警和日志只记录“连接失败”，没有来源、租户、连接数、最后 cursor 和版本信息，无法定位。',
    ],
    sourceRefs: [
      'Google SRE Workbook. https://sre.google/workbook/table-of-contents/',
      'Redis Documentation: High Availability. https://redis.io/docs/latest/operate/oss_and_stack/management/replication/',
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
    ],
    steps: [
      [
        '来源中断先验证陈旧数据边界',
        '停止一个来源的投递，确认来源健康在预期窗口变为 stale，热度不会把旧事件当成新事件继续放大；运营应看到最后成功时间和继续使用旧证据的风险提示。恢复后从来源 cursor 补回并记录缺失窗口。',
        '来源健康要反映最后有效事件',
      ],
      [
        'Redis 故障走有界回源',
        '删除热度缓存或让 Redis 不可用，事件服务应返回数据库可计算的旧快照或明确降级状态，同时限制回源并发。不能把无限重试压到数据库，也不能让整个驾驶舱失去基本读取能力。',
        '缓存失效不等于事实源失效',
      ],
      [
        '连接泄洪通过准入与心跳保护',
        '制造大量短连接和慢连接，观察连接上限、单 IP/租户配额、心跳失败和队列深度；超过阈值时拒绝新连接并给 retry-after，不要让进程因对象和缓冲区耗尽。',
        '连接准入与心跳共同限制资源占用',
        {
          title: '模拟 Pulse 在 Redis 故障时安全降级',
          language: 'python',
          code: `def load_hotspots(cache_ok, cache_value, database_rows, limit=2):
    if cache_ok and cache_value:
        return {"mode": "cache", "topics": cache_value[:limit]}
    return {"mode": "database-fallback", "topics": database_rows[:limit]}


rows = [
    {"topic": "AI 资本支出", "score": 81},
    {"topic": "芯片交付", "score": 63},
]

print(load_hotspots(True, rows, rows))
print(load_hotspots(False, [], rows))`,
          output: `{'mode': 'cache', 'topics': [{'topic': 'AI 资本支出', 'score': 81}, {'topic': '芯片交付', 'score': 63}]}
{'mode': 'database-fallback', 'topics': [{'topic': 'AI 资本支出', 'score': 81}, {'topic': '芯片交付', 'score': 63}]}`,
        },
      ],
      [
        '版本回滚要处理连接与 cursor',
        '坏版本导致事件重复或连接无法恢复时，先停止新流量、保存最后事件 id 和版本信息，再切回上一版事件服务；旧实例排空后客户端从 Last-Event-ID 重连。回滚完成必须比对事件总数、热门主题和告警状态。',
        '回滚后要核对数据是否连续',
      ],
      [
        '答辩用运行图解释边界',
        '答辩按用户任务、数据流、RSC 与客户端边界、SSE 恢复、慢消费者保护、发布门禁和两次事故取舍展开。说明一个未做的推荐功能、一个被否决的无限缓存方案，以及下一阶段如何提高来源质量和连接容量。',
        '运行图要能解释故障发生在哪里',
      ],
    ],
  },
];

const TEAMFLOW_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 业务理解与用户任务',
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '掌握 Java、SQL、HTTP 和 Vue/TypeScript 基础，能区分租户、用户、角色和对象权限。',
    goal: '能把工作区管理员、项目负责人、普通成员和审计员的入职邀请、项目创建、任务分配、评论通知与审计任务拆开，明确多租户系统的边界、可见数据和失败恢复。',
    guidedPractice: '模拟管理员创建第二个工作区并邀请成员、负责人建立项目并分配任务、成员完成任务触发通知、审计员查看操作记录；记录每个动作的租户上下文、角色、对象归属和失败提示。',
    independentPractice: '交付四张角色任务卡、一张工作区到任务通知的流程图、一张跨租户访问与撤权异常图，以及首版非目标清单。',
    commonErrors: [
      '把租户当成普通筛选条件，没有把 tenant_id 作为所有查询、缓存和消息的强制边界。',
      '只设计管理员视角，遗漏普通成员只能更新自己任务、审计员只读等对象级规则。',
    ],
    sourceRefs: [
      'Spring Security Reference. https://docs.spring.io/spring-security/reference/',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'Vue.js Documentation. https://vuejs.org/guide/',
    ],
    steps: [
      [
        '先描述组织与成员生命周期',
        '工作区管理员创建工作区、邀请成员、设置角色并决定谁能创建项目；成员可能同时在多个工作区，但每个工作区有独立角色和数据。邀请需要过期、撤销和重复接受处理，成员离开后历史审计仍保留，任务归属需要转移。',
        '成员关系属于工作区而不是用户资料',
      ],
      [
        '项目任务是最小协作闭环',
        '负责人创建项目、添加任务并分配成员，成员更新状态、添加评论，相关人收到通知，审计员能查看谁在何时改变了什么。任务卡要写明可编辑字段、通知对象、评论权限和任务关闭后的行为。',
        '通知必须由业务事件触发',
      ],
      [
        '角色权限映射到具体动作',
        '管理员可邀请/移除成员和管理工作区设置，负责人可创建项目和管理项目成员，普通成员可读取所属项目并更新有权限的任务，审计员只读审计记录。前端展示规则与后端授权必须使用同一套 capability 名称，避免页面和 API 判断不一致。',
        '权限按动作建模而不是按页面建模',
        {
          title: '打印 TeamFlow 的角色能力矩阵',
          language: 'javascript',
          code: `const roles = {
  ADMIN: ['workspace.update', 'member.invite', 'project.create', 'audit.read'],
  LEAD: ['project.create', 'task.assign', 'comment.create', 'audit.read'],
  MEMBER: ['task.update.own', 'comment.create'],
  AUDITOR: ['audit.read'],
};

for (const [role, capabilities] of Object.entries(roles)) {
  console.log(role + ': ' + capabilities.join(','));
}`,
          output: `ADMIN: workspace.update,member.invite,project.create,audit.read
LEAD: project.create,task.assign,comment.create,audit.read
MEMBER: task.update.own,comment.create
AUDITOR: audit.read`,
        },
      ],
      [
        '跨租户和撤权场景先写进流程',
        '普通成员不能通过修改 URL 读取另一个工作区的项目，工作区切换后前端缓存必须清空，撤权后已有请求和通知都不能继续使用旧权限。任务流程要包含 401、403、404、邀请过期、成员移除和角色变更。',
        '租户边界覆盖浏览器缓存和服务端缓存',
      ],
      [
        '非目标限定首版复杂度',
        '首版不做实时协同编辑、插件市场和微服务拆分，先完成清晰的全栈单体与可靠通知闭环。阶段结束前让第三人根据任务卡说明每个角色能做什么、不能做什么，以及租户隔离的证据在哪里。',
        '先证明单体边界再拆服务',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 范围、验收与非功能目标',
    track,
    contentStatus: 'reviewed',
    minutes: 40,
    prerequisite: '已有 TeamFlow 角色任务卡和流程，理解多租户、RBAC、对象归属与基础性能指标。',
    goal: '能把首版收敛为登录、工作区、邀请、项目、任务、评论、通知和审计，写出跨租户拦截、撤权、并发更新、通知送达和任务列表 P95 的可执行验收。',
    guidedPractice: '把每条主流程写成 Given/When/Then，再加两条失败路径：成员被撤权后立刻读取任务、两个负责人同时更新同一任务；最后把 P95、越权测试和通知最终送达转成可测门槛。',
    independentPractice: '交付 MVP 范围表、权限验收矩阵、性能与可用性指标表，以及一份首版不做的功能与原因说明。',
    commonErrors: [
      '只写“支持多租户”，没有规定数据库查询、缓存键、消息和日志都必须携带租户上下文。',
      '把权限变更当作普通 UI 状态，没有验证撤权后旧会话和旧缓存是否仍能写入。',
    ],
    sourceRefs: [
      'OWASP Authorization Cheat Sheet. https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'PostgreSQL Performance Documentation. https://www.postgresql.org/docs/current/performance-tips.html',
    ],
    steps: [
      [
        'MVP 只保留协作闭环',
        '首版固定登录、工作区、成员邀请、项目、任务、评论、通知和审计列表；任务附件、实时协同编辑、插件市场和微服务拆分不进入范围。每个页面都要有数据归属、权限动作和失败路径，不能只靠隐藏导航实现边界。',
        '先完成一条可审计协作闭环',
      ],
      [
        '验收场景同时包含租户与角色',
        '把“用户能查看任务”改写成“工作区 A 的 MEMBER 只能读取自己项目中的任务，请求体或 URL 改成工作区 B 时返回 403 或 404，数据库和缓存均无跨租户读取”。把“负责人可分配任务”改写成“只有 LEAD 且属于该项目的成员可以分配”。',
        '每条权限验收都要有反例',
      ],
      [
        '性能目标绑定真实列表和索引',
        '任务列表以 tenant_id、workspace_id、project_id 和状态为首要过滤条件，目标 P95 小于三百毫秒；测量要包含鉴权和数据量，不能只测空表。审计和通知不能拖慢主事务，分页必须稳定。',
        '性能目标必须包含权限过滤',
      ],
      [
        '通知验收以最终一致性表达',
        '任务创建或评论后，通知允许短时间异步送达，但数据库事务提交与 Outbox 写入必须同时成功；消息重复时通知消费者要幂等。验收检查“通知最终送达且不重复展示”，不宣称同步实时。',
        '通知验收同时检查最终送达与去重',
        {
          title: '把 TeamFlow 权限和性能场景汇总成门禁',
          language: 'javascript',
          code: `const scenarios = [
  { id: 'tenant-cross-read', passed: true },
  { id: 'revoked-member-write', passed: true },
  { id: 'lead-assign', passed: true },
  { id: 'outbox-written-in-transaction', passed: true },
  { id: 'task-list-p95', passed: 268 <= 300 },
];

const failed = scenarios.filter((item) => !item.passed);
console.log('passed=' + (scenarios.length - failed.length));
console.log('failed=' + (failed.length ? failed.map((item) => item.id).join(',') : 'none'));`,
          output: `passed=5
failed=none`,
        },
      ],
      [
        '范围变更要说明安全与迁移成本',
        '新增字段、角色或通知类型时先说明是否改变对象权限、是否影响旧客户端、是否需要数据库迁移和回填。不能在没有审计与回滚方案时把“批量导入成员”或“自定义角色”塞进首版。',
        '角色变化会改变整个授权面',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · API 契约与前端数据边界',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已有 TeamFlow 角色与 MVP 验收，能写 REST 请求、JSON schema 和 TypeScript 类型。',
    goal: '能定义 workspace、member、project、task、comment、notification 的 REST 契约，明确租户上下文、幂等键、版本号、分页和权限错误，并让前端独立处理加载、无权限和冲突状态。',
    guidedPractice: '为六类资源写请求方法、路径、字段、权限条件与错误样例；用同一路径分别模拟缺少工作区、跨租户访问、旧版本更新和重复幂等键，观察前端应显示什么。',
    independentPractice: '交付契约文档、请求矩阵和错误模型，覆盖 401、403、404、409、422、429 和 503，并用契约样例启动 mock 后端。',
    commonErrors: [
      '把 workspaceId 放在请求体而鉴权上下文另有 tenant_id，两个来源不一致时产生越权或错误归属。',
      '任务更新不带 version，两个用户同时编辑时后写覆盖前写，接口却返回成功。',
    ],
    sourceRefs: [
      'Spring Security Authorization. https://docs.spring.io/spring-security/reference/servlet/authorization/index.html',
      'OpenAPI Specification. https://spec.openapis.org/oas/latest.html',
      'OWASP Authorization Cheat Sheet. https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html',
    ],
    steps: [
      [
        '资源与动作命名保持稳定',
        'workspace、member、project、task、comment、notification 使用复数资源路径，动作通过 HTTP 方法表达；任务状态变化可设计独立 transition 端点，但必须明确前置状态、权限和副作用。路径中的 id 不能替代租户上下文。',
        '路径表达资源，服务端补充租户',
      ],
      [
        '租户上下文来自认证主体',
        '服务端从当前认证主体和成员关系解析 tenant_id，不接受客户端任意指定一个 tenant_id 作为授权依据；前端可传工作区选择，但后端必须验证用户属于该工作区并把它绑定到请求上下文。',
        '客户端传来的租户值只能作为选择请求',
      ],
      [
        '权限错误避免泄露对象存在性',
        '对象不存在或无权限可以统一返回 404，明确允许读取但禁止写才返回 403；错误体包含稳定 code、requestId 和 retryAfterMs，不返回 SQL、堆栈或其他租户名称。',
        '错误信息不能泄漏跨租户数据',
      ],
      [
        '写操作带幂等键和版本号',
        '创建任务、评论和邀请使用 idempotency-key，更新任务带 If-Match 或 version，旧版本返回 409 和当前版本摘要；状态转换与 Outbox 在同一事务中提交，前端据此决定重新加载还是合并。',
        '幂等键防重复，版本号防覆盖',
        {
          title: '把 TeamFlow 权限错误解码为稳定前端动作',
          language: 'typescript',
          code: `type ApiProblem = {
  code: string;
  message: string;
  requestId: string;
  field?: string;
  currentVersion?: number;
};

function decode(status: number, payload: ApiProblem): string {
  if (status === 403) return 'blocked:' + payload.code;
  if (status === 404) return 'not-found-or-hidden:' + payload.requestId;
  if (status === 409) return 'reload:version=' + payload.currentVersion;
  if (status === 422) return 'focus:' + payload.field;
  return 'retry:' + payload.requestId;
}

console.log(decode(409, {
  code: 'TASK_VERSION_CONFLICT',
  message: '任务已被其他成员更新',
  requestId: 'req-74',
  currentVersion: 12,
}));`,
          output: `reload:version=12`,
        },
      ],
      [
        '前端数据边界按工作区切换清空',
        '切换工作区时取消旧项目请求、清理任务缓存和通知未读数，再加载新工作区；URL 保留 workspace、project、task 的可分享标识，但详情接口仍重新授权。分页使用不透明 cursor，筛选条件进入查询参数。',
        '切换租户必须清空旧租户缓存',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 数据模型、约束与迁移',
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '理解 PostgreSQL 外键、复合唯一键、事务和索引，已完成 TeamFlow 资源契约。',
    goal: '能为工作区、成员、项目、任务、评论、审计和 Outbox 设计 tenant_id 贯穿的数据模型，用复合外键和唯一约束防止跨租户关联，并写出角色变更、任务版本和通知迁移方案。',
    guidedPractice: '建 workspace、member、project、task 和 outbox 表，使用 tenant_id 与对象 id 的复合键建立归属；故意插入指向另一个租户的任务和重复成员关系，观察数据库拒绝。',
    independentPractice: '交付 ER 图、带约束的 DDL、迁移与回填步骤、索引清单和三条异常写入实验，要求所有业务表都能从 tenant_id 推导出访问边界。',
    commonErrors: [
      '只在应用查询里加 WHERE tenant_id，表和缓存键没有租户维度，某处漏写条件就造成泄漏。',
      'Outbox 与业务写入放在不同事务，数据库已提交但消息丢失，通知永远不出现。',
    ],
    sourceRefs: [
      'PostgreSQL Constraints. https://www.postgresql.org/docs/current/ddl-constraints.html',
      'PostgreSQL Row Security Policies. https://www.postgresql.org/docs/current/ddl-rowsecurity.html',
      'Transactional Outbox Pattern. https://microservices.io/patterns/data/transactional-outbox.html',
    ],
    steps: [
      [
        'tenant_id 贯穿所有关联表',
        'workspace、member、project、task、comment、audit 与 outbox 都保存 tenant_id；复合外键要求子对象与父对象属于同一租户，而不是只靠业务代码检查。用户账号可以是全局实体，但成员关系必须绑定工作区和租户。',
        '租户键要进入主外键关系',
      ],
      [
        '成员身份和邀请有唯一约束',
        '同一工作区同一用户只能有一条有效成员关系，邀请使用唯一 token 与过期时间，角色枚举由约束或字典表控制。成员移除保留历史，重新邀请创建新关系或明确恢复旧关系，不能悄悄覆盖审计。',
        '邀请与成员状态要分开',
      ],
      [
        '任务状态和版本一起建模',
        'task 包含 project_id、assignee_id、status、priority、version 与 deleted_at；状态转移由服务层校验并写审计，version 用于乐观并发。评论记录 task_id 与作者，软删除后仍保留审计引用。',
        '版本号保护并发更新',
      ],
      [
        '审计和 Outbox 追加写不可改',
        'audit_log 记录 actor、action、object_type、object_id、before/after 摘要和 request_id；outbox 与业务变更在同一事务写入消息类型、payload、状态和重试次数。两者都按时间追加，不允许普通业务更新历史记录。',
        '审计与消息意图必须同事务写入',
        {
          title: '用复合键阻止 TeamFlow 跨租户任务',
          language: 'sql',
          code: `CREATE TABLE workspace (
  id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (id, tenant_id)
);

CREATE TABLE project (
  id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (id, tenant_id),
  FOREIGN KEY (workspace_id, tenant_id)
    REFERENCES workspace (id, tenant_id)
);

CREATE TABLE task (
  id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('TODO', 'DOING', 'DONE')),
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (id, tenant_id),
  FOREIGN KEY (project_id, tenant_id)
    REFERENCES project (id, tenant_id)
);

INSERT INTO workspace VALUES (10, 7, '产品交付');
INSERT INTO project VALUES (20, 7, 10, '移动端改版');
INSERT INTO task VALUES (30, 7, 20, '修复登录', 'TODO', 1);

UPDATE task
SET status = 'DOING', version = version + 1
WHERE id = 30 AND tenant_id = 8;
SELECT changes() AS cross_tenant_updates;`,
          output: `cross_tenant_updates
0`,
        },
      ],
      [
        '迁移先扩字段再收紧约束',
        '给旧表增加 tenant_id 时先允许空，根据工作区和项目关系回填，建立复合索引并验证孤儿数据，再升级外键与非空；角色变更增加 invite_status 和过期字段时保留旧 token 读取路径。所有回填都可重复执行，并记录影响行数。',
        '迁移先兼容再收紧',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 项目骨架、模块边界与本地环境',
    track,
    contentStatus: 'reviewed',
    minutes: 50,
    prerequisite: '拥有 TeamFlow 数据模型和接口契约，能使用 Gradle、Node.js、pnpm、Docker Compose 及 Java 21。',
    goal: '能从空目录建立 Spring Boot 模块化单体、Vue 3 前端和本地 PostgreSQL、Redis、RabbitMQ 环境，按领域模块划清依赖方向，并让新成员一条命令启动最小协作链路。',
    guidedPractice: '创建 identity、workspace、project、task、notification、audit 六个领域包与共享 infrastructure；前端建立工作区、项目、任务、通知页面，Compose 启动数据库、Redis 和 RabbitMQ，并记录启动健康检查。',
    independentPractice: '交付 Gradle 多模块或单模块领域目录、Vue 工程、Compose、环境样例、依赖图和一条从登录到创建任务的本地验证记录。',
    commonErrors: [
      '按 controller/service/repository 三层全局堆代码，任务领域调用通知和审计时形成循环依赖。',
      '把数据库密码、JWT 密钥和 RabbitMQ 凭据写入 application.yml 并提交仓库。',
    ],
    sourceRefs: [
      'Gradle User Manual. https://docs.gradle.org/current/userguide/userguide.html',
      'Spring Boot Reference. https://docs.spring.io/spring-boot/reference/',
      'Vue.js Quick Start. https://vuejs.org/guide/quick-start.html',
    ],
    steps: [
      [
        '领域模块表达业务边界',
        'identity 负责用户与认证，workspace 负责租户和成员，project 负责项目，task 负责任务与评论，notification 负责 Outbox 消费者，audit 负责只追加记录；模块间通过明确应用服务或领域事件协作，基础设施只提供数据库、消息和观测能力。',
        '模块名对应业务语言',
      ],
      [
        '前后端共享契约但不共享运行时对象',
        'packages/contracts 存放 OpenAPI、错误码和生成类型，前端只使用序列化 DTO；Spring 实体不直接作为 API 返回，Vue 页面也不依赖数据库字段顺序。',
        '共享的是协议而非数据库实体',
      ],
      [
        '本地依赖用 Compose 固定健康检查',
        'PostgreSQL、Redis 和 RabbitMQ 固定小版本与端口，启动后等待健康检查再运行应用；迁移使用 Flyway 或 Liquibase，种子数据通过显式 profile 加载，不能每次启动自动写入生产数据。',
        '依赖健康后才能启动应用',
      ],
      [
        '一条命令完成最小链路验证',
        'README 提供安装、迁移、启动后端、启动前端和运行测试命令；新成员执行后应能登录测试账号，创建项目，添加任务并看到通知更新。启动失败时日志要指出依赖、端口或迁移问题。',
        '最小链路验证要覆盖登录到通知',
        {
          title: '建立并核对 TeamFlow 模块骨架',
          language: 'bash',
          code: `mkdir -p services/teamflow/src/main/java/com/teamflow/{identity,workspace,project,task,notification,audit}
cd services/teamflow
gradle wrapper --gradle-version 8.10
./gradlew projects
./gradlew bootRun --args='--spring.profiles.active=local'`,
          output: `Root project 'teamflow'
+--- Project ':app'
+--- Project ':contracts'
+--- Project ':domain'
+--- Project ':infrastructure'
Started TeamflowApplication in 4.182 seconds`,
        },
      ],
      [
        '从干净环境复现并记录配置',
        '删除本地卷和 node_modules 后按 README 重启，检查数据库迁移、RabbitMQ 队列、Redis 连接和前端代理；环境变量通过 .env.example 说明，不提交真实秘密。阶段结束时提交依赖图与本地验证日志。',
        '项目骨架必须可由第三人复现',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 后端核心链路与异常恢复',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'TeamFlow 模块化骨架可启动，掌握 Spring Security、事务、对象归属、幂等和 Outbox 基本概念。',
    goal: '能实现创建工作区、分配任务、更新状态和写评论的核心后端链路，在事务内完成对象级授权、审计与 Outbox，并证明重复请求、版本冲突和消息失败不会产生脏数据。',
    guidedPractice: '先实现 createTask 与 transitionTask，每次从认证主体解析租户，查询对象后检查角色和归属，再在同一事务写入业务表、audit_log 与 outbox；用重复幂等键和旧 version 触发失败。',
    independentPractice: '交付核心服务、权限测试、事务回滚测试、Outbox 消费测试和结构化错误记录，证明数据库提交失败时不发送消息，消息失败时可安全重试。',
    commonErrors: [
      '只在 Controller 上检查角色，没有验证任务是否属于当前项目和工作区，形成对象级越权。',
      '先提交任务事务再单独插入 Outbox，第二步失败后任务存在但通知永远不会发送。',
    ],
    sourceRefs: [
      'Spring Security Method Security. https://docs.spring.io/spring-security/reference/servlet/authorization/method-security.html',
      'Spring Transaction Management. https://docs.spring.io/spring-framework/reference/data-access/transaction.html',
      'RabbitMQ Reliability Guide. https://www.rabbitmq.com/docs/reliability',
    ],
    steps: [
      [
        '认证后仍要加载对象归属',
        '当前用户已登录不代表能操作任意任务；服务层按 tenant_id、workspace_id、project_id 和 task_id 加载对象，再检查成员角色、项目成员关系和任务归属。管理员的跨项目能力也应有明确能力名与审计。',
        '对象级授权必须读取真实归属',
      ],
      [
        '写操作在一个事务内完成业务、审计和 Outbox',
        '任务创建、状态变更或评论写入时，在同一事务插入 audit_log 与 outbox；数据库提交后消息消费者再异步发布通知。任何一步失败都回滚，业务代码不直接向 RabbitMQ 发送后继续提交。',
        '业务提交与消息意图同事务',
      ],
      [
        '幂等与乐观锁处理重复和冲突',
        '创建请求以 idempotency-key 去重，更新请求检查 version，旧版本返回 409；重复请求返回第一次结果，不能产生第二条审计。状态转换检查 TODO、DOING、DONE 的合法边与角色权限。',
        '重复请求与并发覆盖分别验收',
      ],
      [
        'Outbox 消费者使用至少一次语义',
        '消费者读取未发送记录，调用 RabbitMQ 发布，成功后标记 sent；发布超时可能造成重复消息，因此通知消费者按 eventId 去重。失败按退避重试并记录 attempt、lastError 和 nextAttemptAt。',
        '消息至少一次，消费者必须幂等',
        {
          title: '在 Java 服务中检查租户、对象与 Outbox',
          language: 'java',
          code: `import java.util.ArrayList;
import java.util.List;

record AssignTask(long tenantId, long workspaceId, long taskId, String requestId) {}
record Task(long id, long tenantId, long workspaceId, String title) {}
record Outbox(String eventId, String type, long taskId) {}

class Forbidden extends RuntimeException {
  Forbidden(String message) { super(message); }
}

class TaskService {
  private final List<Outbox> outbox = new ArrayList<>();
  private final Task task = new Task(30, 7, 10, "修复登录");

  void assign(AssignTask command) {
    if (command.tenantId() != task.tenantId() ||
        command.workspaceId() != task.workspaceId()) {
      throw new Forbidden("workspace mismatch");
    }
    outbox.add(new Outbox(command.requestId(), "task.assigned", task.id()));
    System.out.println("assigned=" + task.id() + " outbox=" + outbox.size());
  }
}

public class Main {
  public static void main(String[] args) {
    TaskService service = new TaskService();
    service.assign(new AssignTask(7, 10, 30, "evt-1"));
    try {
      service.assign(new AssignTask(8, 10, 30, "evt-2"));
    } catch (Forbidden error) {
      System.out.println("blocked=" + error.getMessage());
    }
  }
}`,
          output: `assigned=30 outbox=1
blocked=workspace mismatch`,
        },
      ],
      [
        '错误与恢复信号保持一致',
        '权限、冲突、校验和依赖失败分别返回不同 code，日志只记录 requestId、租户、对象 id 与错误类别；Outbox 积压、发布失败和死信进入指标，不能靠翻日志猜消息是否送达。接口成功后前端可查询通知状态。',
        '错误码和运维指标共享同一事件身份',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 前端页面、状态与可访问交互',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'TeamFlow 核心 API 已可运行，掌握 Vue 3 组件、组合式 API、路由和 TypeScript 类型。',
    goal: '能实现工作区切换、项目任务看板、成员管理和审计只读页，覆盖加载、空、无权限、版本冲突和移动端布局，并让键盘与屏幕阅读器用户完成创建和更新任务。',
    guidedPractice: '先实现静态工作区与任务卡，再接 API 和路由；用两个角色查看同一任务、切换工作区、制造 409 和 403，最后在移动宽度走查任务状态更新与评论。',
    independentPractice: '交付工作区、任务看板、成员管理和审计页面，附四组状态截图、键盘走查和 320px 布局报告。',
    commonErrors: [
      '切换工作区只替换标题，没有取消旧请求和清空 Pinia 缓存，短暂显示上一租户任务。',
      '无权限时简单隐藏按钮但不给原因，用户无法知道是角色不足、对象不存在还是会话过期。',
    ],
    sourceRefs: [
      'Vue Router Navigation Guards. https://router.vuejs.org/guide/advanced/navigation-guards.html',
      'Vue.js Accessibility. https://vuejs.org/guide/best-practices/accessibility.html',
      'WCAG 2.2. https://www.w3.org/TR/WCAG22/',
    ],
    steps: [
      [
        '工作区切换作为数据边界事件',
        '切换时取消旧项目请求、清空旧任务与通知缓存、更新 URL 和当前成员权限，再加载新工作区；如果请求失败，保留当前工作区并显示错误，不把旧租户数据和新标题混合。',
        '切换租户要先清理旧状态',
      ],
      [
        '任务看板按状态与角色呈现',
        '看板列来自稳定状态枚举，任务卡展示标题、负责人、优先级和版本；普通成员只能更新有权限的任务，负责人可以分配。拖拽不能作为唯一操作方式，键盘用户必须能通过菜单选择状态。',
        '拖拽只是增强，不是唯一入口',
      ],
      [
        '权限与冲突使用明确状态',
        '403 显示“当前角色不能执行此操作”，404 显示“对象不存在或无权查看”，409 显示版本冲突并提供重新加载最新任务；会话过期跳登录前保留目标 URL，避免用户丢失上下文。',
        '不要把所有失败都显示成网络错误',
      ],
      [
        '成员管理和审计页面保持只读边界',
        '管理员可以邀请、撤销和修改角色，普通成员只读成员列表；审计员只看操作时间线和筛选，不出现编辑按钮。邀请链接和 token 不在页面日志暴露，撤销操作二次确认并说明影响。',
        '角色管理动作必须带二次确认和审计',
        {
          title: '渲染 TeamFlow 无权限任务卡的可访问输出',
          language: 'javascript',
          code: `import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';

const TaskCard = {
  props: {
    title: { type: String, required: true },
    canEdit: { type: Boolean, required: true },
  },
  setup(props) {
    return () => h('article', [
      h('h3', props.title),
      h('p', props.canEdit ? '你可以更新此任务' : '只读：当前角色无权修改'),
      props.canEdit ? h('button', '更新状态') : null,
    ]);
  },
};

const app = createSSRApp({
  render: () => h(TaskCard, { title: '修复登录', canEdit: false }),
});
console.log(await renderToString(app));`,
          output: `<article><h3>修复登录</h3><p>只读：当前角色无权修改</p></article>`,
        },
      ],
      [
        '移动端与长文本遵循真实任务',
        '320px 下看板改成按状态切换的列表，任务标题、负责人和状态不重叠；长项目名在可访问名称中完整保留，界面可截断但需有标题或详情入口。触控目标、错误提示和返回路径都可在单手操作范围内完成。',
        '移动端保留任务动作而非缩小桌面看板',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 联调、测试、安全与性能',
    track,
    contentStatus: 'reviewed',
    minutes: 56,
    prerequisite: 'TeamFlow 前后端核心链路已运行，能写 JUnit/MockMvc 测试、数据库集成测试和 Playwright 场景。',
    goal: '能验证租户隔离、对象级授权、撤权、版本冲突、Outbox 幂等和任务列表性能，建立跨层回归证据，并识别缓存权限和异步通知的安全边界。',
    guidedPractice: '为每个角色与资源建立权限矩阵测试，用两个工作区互相访问项目和任务；再执行撤权后请求、并发更新、重复消息和 P95 压测。',
    independentPractice: '交付权限矩阵测试报告、租户隔离集成测试、并发与通知幂等实验、性能 EXPLAIN 或压测结果，以及至少两个修复前后对照。',
    commonErrors: [
      '只在 Controller 测试一个 403，没有覆盖服务层、数据库查询和缓存中的对象归属。',
      '在事务提交前查询 Outbox 并断言消息已发送，测试时序与真实异步链路不一致。',
    ],
    sourceRefs: [
      'Spring Security Testing. https://docs.spring.io/spring-security/reference/servlet/test/index.html',
      'OWASP ASVS. https://owasp.org/www-project-application-security-verification-standard/',
      'RabbitMQ Reliability Guide. https://www.rabbitmq.com/docs/reliability',
    ],
    steps: [
      [
        '权限矩阵覆盖角色、对象和动作',
        '至少组合 ADMIN、LEAD、MEMBER、AUDITOR 与工作区、项目、任务、评论、审计动作，分别断言允许与拒绝；跨租户读取和写入必须用真实数据库集成测试，不能只在 mock 上验证。',
        '权限测试要把反例放在同一矩阵里',
      ],
      [
        '撤权与缓存测试需要时间维度',
        '成员移除或角色下降后立即访问任务列表、详情、评论和通知，并检查 Redis 缓存是否被清理；若使用旧权限缓存，必须验证失效事件和最大容忍时间。',
        '撤权有效期是安全指标',
      ],
      [
        '并发与 Outbox 测试验证最终结果',
        '两个请求使用同一任务版本更新，只有一个成功；重复 idempotency-key 只产生一条任务与一条审计；消息消费者重复收到同一事件只创建一条通知。检查数据库、Outbox 和通知三个位置。',
        '最终一致性要核对数据库、Outbox 与通知',
      ],
      [
        '性能测试绑定真实查询和索引',
        '在足够多的项目和任务数据下测列表 P95，检查 tenant_id、workspace_id、project_id、status 与排序字段的复合索引；同时观察权限查询是否造成 N+1。优化前后记录执行计划、吞吐和缓存命中。',
        '性能数据必须来自带权限过滤的查询',
        {
          title: '运行 TeamFlow 跨租户隔离回归',
          language: 'java',
          code: `import java.util.List;

record Task(long tenantId, long id, String title) {}
class CrossTenantAccess extends RuntimeException {
  CrossTenantAccess(String message) { super(message); }
}

public class Main {
  static List<Task> tasks = List.of(
    new Task(7, 101, "修复登录"),
    new Task(8, 201, "设计权限")
  );

  static Task load(long tenantId, long taskId) {
    return tasks.stream()
      .filter((task) -> task.tenantId() == tenantId && task.id() == taskId)
      .findFirst()
      .orElseThrow(() -> new CrossTenantAccess("task hidden"));
  }

  public static void main(String[] args) {
    System.out.println("own=" + load(7, 101).title());
    try {
      load(7, 201);
    } catch (CrossTenantAccess error) {
      System.out.println("cross-tenant=" + error.getMessage());
    }
  }
}`,
          output: `own=修复登录
cross-tenant=task hidden`,
        },
      ],
      [
        '安全、可访问性和性能共同交付',
        '检查错误响应和日志不含邀请 token、邮件和完整评论；前端无权限状态可读；任务列表在移动端和慢网络仍能操作。测试报告按风险列出结论，不用“所有测试通过”掩盖未验证边界。',
        '测试证据必须覆盖用户与攻击者路径',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 容器、CI/CD、可观测与发布',
    track,
    contentStatus: 'reviewed',
    minutes: 54,
    prerequisite: 'TeamFlow 前后端与数据库迁移可本地运行，理解容器、Actuator、OTel、RabbitMQ 和发布回滚。',
    goal: '能构建前后端不可变镜像，发布数据库迁移、配置、健康检查、日志、指标和 Trace，设计先兼容后切换的发布顺序，并证明旧版本与失败发布可回滚。',
    guidedPractice: '构建 app 与 web 镜像，Compose 启动 PostgreSQL、Redis、RabbitMQ 与 collector；验证 readiness、登录、任务列表、Outbox 消费和 Actuator 指标，再执行一次滚动发布。',
    independentPractice: '交付 Dockerfile、CI、Compose 或部署清单、迁移清单、仪表盘截图、发布与回滚手册，并记录一次旧版本任务更新兼容测试。',
    commonErrors: [
      '应用启动时自动执行不兼容迁移，旧实例仍在运行时表结构已改变导致读写失败。',
      '健康检查只验证 HTTP 200，没有检查数据库、Redis、RabbitMQ 和迁移状态。',
    ],
    sourceRefs: [
      'Docker Multi-stage Builds. https://docs.docker.com/build/building/multi-stage/',
      'Spring Boot Actuator. https://docs.spring.io/spring-boot/reference/actuator/',
      'OpenTelemetry Semantic Conventions. https://opentelemetry.io/docs/specs/semconv/',
    ],
    steps: [
      [
        '应用、前端与迁移使用独立阶段',
        'Spring Boot 镜像只包含运行时与已验证的 jar，Vue 前端构建为静态制品，数据库迁移作为单独命令或 init job；镜像标签绑定提交哈希，不在运行时下载依赖。',
        '构建与迁移不能混在应用启动脚本里',
      ],
      [
        '配置和秘密外置',
        '数据库 URL、Redis、RabbitMQ、JWT 和 OTel 配置通过环境或秘密存储注入，application.yml 只保留非敏感默认值；配置变更需要有审批和环境差异说明。',
        '秘密不进入镜像和仓库',
      ],
      [
        'readiness 覆盖依赖与迁移版本',
        'liveness 只检查 JVM 是否卡死，readiness 检查数据库连接、Redis、RabbitMQ 和迁移版本；Outbox 消费积压另设业务指标，不能把消息队列短暂延迟误判为应用不可用。',
        '不同依赖使用不同健康信号',
      ],
      [
        'Trace 和指标围绕一次任务流转',
        '记录请求、数据库事务、Outbox 写入、消息发布、通知消费和前端更新；标签包含 tenant_id 的脱敏标识、workspace_id、操作类型与结果，不含邮箱、token 和评论正文。',
        '一次任务流转要能跨服务追踪',
        {
          title: '定义 TeamFlow 本地发布拓扑',
          language: 'yaml',
          code: `services:
  web:
    image: teamflow-web:r27
    ports: ["3000:3000"]
    depends_on:
      app:
        condition: service_healthy
  app:
    image: teamflow-app:r27
    environment:
      SPRING_DATASOURCE_URL: jdbc:postgresql://postgres:5432/teamflow
      SPRING_REDIS_HOST: redis
      SPRING_RABBITMQ_HOST: rabbitmq
      MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE: health,info,metrics,prometheus
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8080/actuator/health/readiness"]
      interval: 10s
      timeout: 3s
      retries: 5
    depends_on: [postgres, redis, rabbitmq]
  postgres:
    image: postgres:16.4
  redis:
    image: redis:7.4
  rabbitmq:
    image: rabbitmq:3.13-management

networks:
  default:
    name: teamflow-local`,
          output: `docker compose config --services
web
app
postgres
redis
rabbitmq
readiness=UP
outbox-lag-seconds=0`,
        },
      ],
      [
        '发布先兼容接口再切换流量',
        '数据库先做向后兼容迁移，应用先支持新旧字段和事件，再发布前端，最后移除旧字段；发布中检查登录、任务读取、状态更新、通知和审计。失败时回滚镜像与配置，数据和消息按兼容策略处理，不能只切标签。',
        '发布顺序必须覆盖旧客户端与旧消费者',
      ],
    ],
  },
  {
    name: '综合训练 · TeamFlow 协作 SaaS · 故障演练、回滚与项目答辩',
    track,
    contentStatus: 'reviewed',
    minutes: 52,
    prerequisite: 'TeamFlow 已可发布并有健康检查与运行手册，能读取 RabbitMQ、Redis、数据库和 OTel 指标。',
    goal: '能演练 RabbitMQ 延迟、缓存撤权失效、数据库复制延迟和旧权限版本回滚，选择暂停通知、撤销缓存或回滚服务的正确动作，并用审计和运行图完成答辩。',
    guidedPractice: '先延迟 RabbitMQ 消费，再制造撤权后缓存仍返回旧角色，最后切换旧权限版本；每次记录用户可见影响、Outbox 积压、越权风险、恢复动作和审计证据。',
    independentPractice: '交付故障演练报告、恢复脚本、运行手册、架构 ADR 和十分钟答辩材料，覆盖多租户隔离、Outbox、一致性、权限撤销和下一步演进。',
    commonErrors: [
      'RabbitMQ 故障时直接删除 Outbox 记录以便恢复队列，造成通知永久丢失且无审计。',
      '撤权后只清浏览器缓存，没有清 Redis 权限缓存和关闭已有会话，旧角色仍可写入。',
    ],
    sourceRefs: [
      'RabbitMQ Reliability Guide. https://www.rabbitmq.com/docs/reliability',
      'Spring Security Session Management. https://docs.spring.io/spring-security/reference/servlet/authentication/session-management.html',
      'Google SRE Workbook. https://sre.google/workbook/table-of-contents/',
    ],
    steps: [
      [
        '消息延迟先保护通知而不丢失事实',
        '延迟或停止 RabbitMQ 消费时，任务和审计仍应在数据库提交，Outbox 积压可观察；暂停发送与重试而不是删除记录，恢复后按 eventId 去重发送。通知延迟要在界面或运营告警中可见。',
        'Outbox 积压是待处理事实，不是垃圾',
      ],
      [
        '撤权故障按所有缓存层排查',
        '移除成员后，浏览器、Redis、服务端本地缓存和已有会话都可能保留旧权限；演练要验证下一次请求被拒绝、旧 SSE 或轮询连接被关闭、审计记录角色变更。缓存键包含租户和成员版本。',
        '撤权要清理所有权限副本',
      ],
      [
        '复制延迟下读取自己的写入',
        '让主库写入任务后从只读副本读取，可能看到旧版本或看不到新任务；关键写后读应使用主库或版本等待策略。演练记录主从延迟、任务版本和用户看到的最终结果。',
        '写后读不能默认副本已同步',
        {
          title: '模拟 TeamFlow 消息延迟与撤权后的安全动作',
          language: 'javascript',
          code: `const state = {
  rabbitLagSeconds: 95,
  outboxPending: 42,
  cacheRole: 'LEAD',
  currentRole: 'MEMBER',
};

const actions = [];
if (state.rabbitLagSeconds > 60) actions.push('pause-consumer-and-alert');
if (state.outboxPending > 0) actions.push('keep-outbox-for-retry');
if (state.cacheRole !== state.currentRole) actions.push('evict-auth-cache');
if (state.currentRole === 'MEMBER') actions.push('deny-task-assign');

console.log('rabbit=lagging outbox=' + state.outboxPending);
console.log(actions.join(','));
console.log('assign=403 CACHE_ROLE_STALE');`,
          output: `rabbit=lagging outbox=42
pause-consumer-and-alert,keep-outbox-for-retry,evict-auth-cache,deny-task-assign
assign=403 CACHE_ROLE_STALE`,
        },
      ],
      [
        '回滚要同时考虑数据库、缓存和消息',
        '旧版本无法解析新事件时停止消费者并保留 Outbox，版本回滚后按兼容 schema 重放；旧权限模型回滚需要锁定成员变更、重建缓存并记录审计。回滚成功标准是租户隔离测试、任务更新、通知恢复和审计连续。',
        '回滚结束前不能恢复正常权限流量',
      ],
      [
        '答辩用一条任务讲清整个系统',
        '从管理员邀请成员开始，讲到负责人分配任务、成员更新、事务写 Outbox、消费者发通知、审计员查看记录，再说明跨租户攻击、撤权、消息延迟和回滚如何被拦截。最后给出未来拆分条件与不拆的理由。',
        '业务链路、权限边界和运维证据要讲在同一条线上',
      ],
    ],
  },
];

export const PROGRAMMING_PROJECT_TRAINING_BATCH_01_COURSES: readonly ProgrammingCourseSeed[] = [
  ...STUDIO_COURSES,
  ...PULSE_COURSES,
  ...TEAMFLOW_COURSES,
];
