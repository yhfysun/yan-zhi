# Muse（Meta 个人 Agent）调研与融入方案 · 2026-12-26

> 口径：只谈机制借鉴与工程落点，不接 Meta 产品外壳；对齐本仓既有「XX调研与融入方案」文档风格——不另起炉灶，落到既有链路上。

## 一、Muse 是什么

Meta 于 2026-09-08 发布的个人 AI Agent（Personal Agent），到 2026-12 已扩张到美国、新加坡、英国、法国、印度（iOS / Android / muse.ai / WhatsApp）。

核心机制（来源：Meta 官方发布公告）：

| 机制 | 说明 |
|---|---|
| **Muse Secure VM** | 每个用户一台云端专属 VM：Agent、浏览器、账号凭证都住里面，与别人的 Agent 物理隔离。规划中的 Muse Confidential VM 用只有用户持有的密钥加密整个 VM |
| **Sentinel 审查 Agent** | 与 Muse 同机运行但系统级隔离的另一个 Agent；Muse 任何出网动作必须经 Sentinel 批准，敏感动作（发邮件、付款）回问用户 |
| **凭证「用而不见」** | Muse 看不到用户密码和支付卡：凭证进 secure storage，Agent 只拿句柄使用；用户在浏览器里自己输的密码 Muse 也看不见 |
| **动作前确认 + 全量审计** | 敏感操作先确认；用户可看到它做过/计划做的一切的完整审计轨迹 |
| **后台长任务** | 关掉 App 它继续干，出结果或需要批准时回来找你 |
| **长期目标（Goals）** | 用户说目标 → Muse 生成计划 → 自主推进并协调时间资源 |
| **主动记忆** | 记住重要细节，可无提示主动建议；用户可命令「忘掉某事」 |
| **代理支付** | Stripe Link 钱包生成一次性虚拟卡替用户结账（首个接入 Link 购买保障的 Agent）；1Password 支持在路上 |
| **模型** | Muse Spark（Meta 自研，1.3 版已见 research.meta.ai 博客） |

外围生态：

- **Muse Gadgets**（2026-10 开源）：Meta 开放的硬件外设 SDK，社区可给 Muse 造 AI 硬件。
- **技能生态**：社区已有 `awesome-muse-skills`（2384 个经安全审核的 Muse 技能）、`awesome-muse-connectors`（集成目录），技能走 MCP 形态。

## 二、OpenMuse：可抄的工程参考实现

CopilotKit（AG-UI 协议作者）在 Muse 发布两周后开源的对照实现，**MIT 协议**，Expo + React Native 三端（iOS/Android/Web），alpha 阶段。仓库 `github.com/CopilotKit/openmuse`。

值得细看的四件事：

1. **检查点 + 租约 + CAS 的长任务复活**（`apps/server/src/engine/`）
   - 任务函数每完成一步把产出写回 `task.state`（checkpoint），重跑时按 state 跳过已完成步骤；
   - Worker 每秒扫描任务表（排队/定时/待审批/**租约过期的执行中**），CAS 抢占后生成 `leaseId`、60s 租约、每 20s 续租；
   - 续租失败（被暂停/取消/被别个 Worker 接手）立即中止当前执行；checkpoint 写入带同一 `leaseId` 条件；
   - 崩溃后 60s 租约自然过期 → 下一轮被重新领走 → checkpoint 跳过已完成步骤。
2. **Agent 浏览器的克制与 SSRF 防护**（`apps/worker/src/browser.ts / proxy.ts`）
   - 浏览器只做「导航 + 读页面文本」（worker 固定 evaluate，调用方无法注入 JS）——离 Meta Muse 的「填表下单」还很远，但安全边界清晰；
   - 出网只放 80/443 公网；`localhost/local/internal/home/lan` 直接拦截；DNS 解析出的任一 IP 不合规即全拒；
   - 防 DNS 重绑定：本地代理固定连接校验时解析出的那个 IP，**绝不做第二次 DNS 查询**。
3. **单表 + JSONB + CAS**：全库一张 `records` 表，实体存 `data` JSONB，乐观锁用 `@>` 包含运算符实现。
4. **默认配置陷阱**：遥测采样率默认 1（全量上报 PostHog）、网页搜索默认走第三方 Search MCP——自用/集成前先关。

边界：OpenMuse 目前只能读网页，不能代订代买；Nat Friedman 公开承认 Muse 深受 OpenClaw 启发——即 Muse 的本质是「更安全、更易上手、服务几十亿人的 OpenClaw」，形态差异在 Personal Agent 的**人不在场**用法。

## 三、与言智现状对照

| Muse/OpenMuse 机制 | 言智现状 | 差距 |
|---|---|---|
| 后台长任务 | ✅ 有 `llm-task-manager` + 长任务韧性测试；dev 栈已有数据库租约选主调度器 | 任务级**检查点/断点续跑**没有：中断后多从头再来 |
| 敏感动作确认 | ✅ confirm-user 工具 + WRITE_TOOLS 权限 + 不可逆工具强制 `confirm=true`（mail_send 等） | 是「模型自查 + 用户确认」，缺**独立审查者**——模型自己批自己 |
| 凭证安全 | ✅ 邮件密码 AES-256-GCM 不回显 | 只覆盖邮件；凭证散在各模块，agent 拿到的是明文参数而非句柄 |
| 审计轨迹 | ✅ remote-control 有审计；工具调用有记录 | 缺面向用户的全量「它做过什么」时间线 UI |
| Goals 长期目标 | 🟡 任务看板有项目/工作流；定时任务调度器有租约 | 「目标 → 自动生成计划 → 定时检查网页变化 → 自主推进」没有 |
| 主动建议 | 🟡 next-step-suggestion + 今日简报 | 未与记忆联动成「无提示主动建议」 |
| 浏览器操控 | ✅ PageAgent 比只有读页的 OpenMuse 强得多 | SSRF/DNS 重绑定防护未见系统化（内嵌浏览器场景不同，需评估） |
| 技能生态 | ✅ `mcp/index.ts` 已有 MCP 注册面 | 未系统接入社区技能目录 |
| 代理支付 | 🚫 无 | 合规（支付/实名）红线，不接，参照《五篇文章调研》的定调 |

## 四、融入方案（按价值排，P0 优先）

**P0-1 后台任务检查点 + 租约复活**（抄 OpenMuse，直接增强）
- 落点：`llm-task-manager` 长任务；每步执行完把产物写入任务状态（复用现有产物目录规范），中断后按状态跳过已完成步骤；
- 租约语义可直接参考 dev 栈调度器的数据库租约实现（`leaseId + 续租失败即中止`），把「租约过期的执行中任务被重新领走」纳入 `long-task-resilience` 测试。

**P0-2 Sentinel 式独立出网审查**（借鉴，不照抄）
- 现状是模型自查 + 用户确认；升级为：不可逆/出网类工具（mail_send、unsubscribe、remote-control input、文件删除）在执行前先过一个**独立的审查步骤**（小型模型或规则审查器），输出放行/拦截/回问用户三态；
- 落点：工具执行管道统一拦截点（`packages/core` tool 层），不动各工具本体；拦截理由进审计。
- 风险控制：审查器失败默认放行 + 标记（避免审查器故障卡死主流程），与「不静默失败」规范对齐——必须留痕。

**P0-3 接社区技能生态**
- `mcp/index.ts` 已有注册面，直接评估 `awesome-muse-skills` / `awesome-muse-connectors` 里可用的 MCP 技能（安全审核过的优先），按现有工具权限分级（READ/WRITE + confirm）映射授权。

**P1-4 凭证保管箱「用而不见」**
- 把邮件的 AES-256-GCM 存储推广成统一凭证表：agent 侧只拿凭证句柄（引用 ID），执行时由后端解密注入，模型上下文永不出现明文；
- 配套「忘掉」能力：用户可删任意凭证及关联记忆（记忆管理已有入口）。

**P1-5 Goals 目标追踪**
- 任务看板加「目标」层：目标 → 自动拆计划 → 落成任务 + 定时检查项（网页变化监控走现成定时调度器 + 浏览器读取能力）；
- 与今日简报合并出口，不新建产品线。

**P1-6 全量审计时间线**
- 把 remote-control 的审计模式推广：工具调用、出网动作、凭证使用统一入审计表，用户侧一页时间线「它替我做了什么」。

**P2 后置**
- SSRF 固定 IP 代理防护：评估内嵌浏览器/PageAgent 的出网面后另立专项；
- Muse Gadgets 硬件外设：无硬件场景，不接；
- 代理支付：合规红线，不接（参照既有定调）。

## 五、补充：抖音「AI 虚拟公司」形态（同日见）

抖音博主 @江野北秋 展示的「AI 员工公司」编排形态：3D 大楼楼层 = 组织层级（3F 总裁办 / 2F 创作层 / 1F 制作层），员工 = 各家大模型（GPT/Claude 编剧、DeepSeek/Kimi 选题、Gemini 分镜、豆包/GLM 图像、Qwen 视频生成），点员工派活，流水线看板显示工序状态（空闲/未接入）。Meta Muse 被挂在 CEO 位且标「未接入」——说明此类工具支持把外部 agent 作为可选员工接入。未搜到产品本体（疑似自研 demo）。

判断：验证的是「agent 组织拟人化 + 点员工派活」的 UI 隐喻传播力，不是新技术。言智多智能体协同/模式专家/工作流子智能体的里子已全有且护栏更强（审批/审查/审计），值得借的只是壳：

- **P1 虚拟团队视图**：工作流子智能体呈现为岗位卡（模型+岗位+状态），状态语义复用底部运行状态栏与工作审查双形态（空闲/工作中/待验收/未接入），点击派活=派工作流任务。
- **P1 短剧工作室试点**：选题→剧本→分镜→图像→视频→配音天然对应部门划分，先在小说到短剧工作室做岗位卡流水线看板，验证后推广到其他多智能体模式。
- **审慎：3D 大楼壳**——桌面端轻量 isometric（复用智造设计 3D 能力），移动端降级为分组列表；先做「派活+状态」实用层，装饰壳后议。

## 六、来源

- Meta Muse 发布：about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/
- Muse 扩张（印度/英国/法国/新加坡）：about.fb.com/news/2026/12/ 等
- OpenMuse（MIT, alpha）：github.com/CopilotKit/openmuse
- OpenMuse 工程解读：juejin.cn/post/7694205589761048591
- 技能生态：awesome-muse-skills（aicodedecode）、awesome-muse-connectors（Anil-matcha）
- Muse Gadgets：news.pedaily.cn/202610/569834.shtml
