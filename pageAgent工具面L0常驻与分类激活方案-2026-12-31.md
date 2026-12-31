# pageAgent 工具面 L0 常驻 + 分类激活方案（2026-12-31）

> 状态：**方案待批**。批了「开干」才动码。
> 关联：工具描述瘦身已完成（browser_* 描述 15895 → ~3600 字符）；本方案解决「51 个 browser_* 一次全挂 pageAgent」。

---

## 一、结论先行

分类激活机制（tool_catalog + 命名空间分页）**12-30 第三轮已经上线**，最外层主智能体在用；pageAgent 被刻意排除（`llm-task-manager.ts:12348` `enabled: agentId !== PAGE_AGENT_ID`），排除原因是 12-30 实测回归。

**回归根因复盘（基于源码，不是猜）**：
1. **粒度不可用**：全部 `browser_*` 在 `PREFIX_RULES` 里映射到**同一个**命名空间 `browser`（tool-presentation.ts:66）——激活 = 51 个全回来，不激活 = 51 个全消失，没有中间态。「分类激活」在 pageAgent 上等于没有分类。
2. **route 二次误伤**：`dynamicToolRoute`（threshold 20）在分页之后跑，pageAgent 的 browser L0 不在 `TOOL_ROUTE_CORE`（=RESIDENT_TOOL_NAMES 12 个），泛化任务文本「帮我处理一个任务」打分不过门槛 → browser_* 被裁到归零。当时的修复是 `minimumTools` 保底 8 个 + tokenBudget 6000，**没有解决粒度问题，只是兜底**。

所以本方案的核心工作不是「开启开关」，而是三件事：**细分命名空间 → 定准 L0 → route 豁免已激活族**。

## 二、现状数字（实测）

| 项 | 现值 |
|---|---|
| pageAgent 工具面 | 51 browser_* + 17 support（PAGE_AGENT_SUPPORT_TOOLS）+ tool_catalog 等元工具 ≈ **70 个 schema** |
| browser_* 描述总量 | ~3600 字符（本轮瘦身前 15895） |
| 现有兜底 | PAGE_AGENT_MINIMUM_BROWSER_TOOLS 8 个 + tokenBudget 6000 |
| 命名空间 | browser_* 全部 → `browser` 一个 namespace（细分缺失） |
| 激活状态存储 | 会话级 `conversation_tool_state`（LRU，最多同时 3 个 namespace） |
| 运行时闸 | executeTool 顶部 7048：调用未激活 namespace 的工具 → 返回「先 tool_catalog activate」引导，不炸 |

## 三、设计

### 3.1 browser_* 细分命名空间（核心前提）

在 `tool-presentation.ts` 的 `namespaceOfTool()` 里、`PREFIX_RULES` 的 `browser_` 规则**之前**插入精确名单映射（fallback 保留 `browser_` → `browser` 不动，主智能体没挂 browser_*，无行为变化）：

| namespace | 工具 | 说明 |
|---|---|---|
| **browser-core（L0，常驻）** | navigate, click, type, fill_form, submit_form, get_page_content, get_page_info, wait_for, screenshot, get_tabs, new_tab | 「看页→操作→等待→验证」最小闭环，**永不隐藏、永不裁剪** |
| browser-read | get_dom, get_text, get_visible_text, observe, visual_locate, get_debug_state, get_page_capabilities | 深读页 |
| browser-extract | extract_list, get_api_data, get_network_log, get_console_log, run_script | 结构化提取 |
| browser-transfer | upload, download, list_upload_inputs | 文件进出 |
| browser-tabs | switch_tab, close_tab, open_external, search, next_page, prev_page | 多页/翻页 |
| browser-interact | hover, press_key, scroll, scroll_into_view, drag, select_option, check, uncheck, is_visible, wait, wait_for_request | 细粒度交互 |
| browser-automation | run_recipe, run_page_operation, run_loop, login_saved, identity_list, identity_use, forge_from_trajectory, forge_test | 确定性自动化（**run_recipe 是否进 L0 见 3.4 待确认项**） |

### 3.2 L0 常驻的实现方式

`applyToolPresentation` 增加 `opts.residentNames?: ReadonlySet<string>`（调用方可选覆盖，缺省仍用全局 `RESIDENT_TOOL_NAMES`）：
- pageAgent 调用时传 `RESIDENT_TOOL_NAMES ∪ PAGE_AGENT_L0_BROWSER_TOOLS`；
- **不改全局 RESIDENT_TOOL_NAMES**，避免影响其他智能体的分页行为。
- `PAGE_AGENT_MINIMUM_BROWSER_TOOLS`（现 8 个）扩为与 L0 同源（11 个），单一事实来源放 `packages/shared/src/page-agent.ts`（与 PAGE_AGENT_BROWSER_TOOLS 同文件，守门测试已在此挂）。

### 3.3 route 豁免：已激活族的工具不能被相关性裁掉

`dynamicToolRoute` 增加 `opts.coreNames?: ReadonlySet<string>`（并入 `isCore` 判定）。pageAgent 调用处传：
```
coreNames = RESIDENT_TOOL_NAMES ∪ L0 browser ∪ (已激活 namespace 的全部工具名)
```
- 同时 `opts.threshold` 对 pageAgent 提到 **46**（现在 L0+support+catalog ≈ 30 常驻 > 20，不抬阈值 route 必触发且 budget 为负、非 core 全裁 —— 这是必须显式处理的坑）。
- route 注释说「核心集膨胀应收敛清单而非抬阈值」：本方案是**按 agent 传参**，不改全局 threshold；全局核心集不动。

### 3.4 挂载收敛 + skill 承载低频工具知识（2026-12-31 追加，用户拍板方向）

**关键机制（已存在，直接复用）**：`tool_catalog` 的可发现集合 = **挂载 ∪ toolAccess 授权**（`api-tool-executor.ts:6762-6765`：`filterCatalogByMounts(searchable, mounted ∪ authorized)`）。也就是说：**工具可以不挂载，只要在 `config_json.toolAccess` 里授权了分类，就能被 catalog 查到、被 activate 激活、激活后进工具面**。「没有挂载上去也没事」是现成语义，不是新能力。

三层分工（与 MCP/Skill 官方分工口径一致：工具管连接、skill 管专业）：

| 层 | 承载 | 内容 | 上下文成本 |
|---|---|---|---|
| **挂载层**（builtin_tool_ids） | L0 11 个 browser + support 17 | 最小闭环，永不可见性为零 | 常驻 schema |
| **授权层**（toolAccess） | browser-read / extract / transfer / tabs / interact / automation 六族 | 只声明分类 id，不占 schema | 零（一行声明） |
| **知识层**（skills） | 各族工具的使用场景、配合方式、防坑流程 | 正文按需加载（triggers 命中才注入）；工具明细靠 `tool_catalog({action:'list'})` 现场拉 | 元数据常驻 ~百字，正文 0 常驻 |

pageAgent 专属 skills 规划（正文写「什么时候用这族工具 + 关键行为契约」，工具参数细节不复制——catalog `detail` 现查）：
1. **browser-data-extraction**（browser-extract + browser-read）：批量提取、接口直采、DOM 树、脚本边界（script_loop）、文本漂移重定位。
2. **browser-file-transfer**（browser-transfer）：上传三模式、下载终态判据、downloaded 回执、熔断规则。
3. **browser-automation**（browser-automation）：配方体系、沉淀闭环、验证码续跑、身份管理、PageAsset 操作。
4. **browser-tabs-paging**（browser-tabs + browser-interact）：多页并行、翻页采集、细粒度交互。

存量 `skill_web_page_operation` 保留（登录/委派通用 SOP），「操作规程」节按族拆进上面 4 个 skill，避免单文件过肥。

**挂载收敛动作**：pageAgent 的 `builtin_tool_ids` 从 51+17 收敛到 **11 L0 + 17 support**；六族 browser 工具改由 `PAGE_AGENT_TOOL_ACCESS`（常量，进 toolAccess）授权。守门口径变化：`PAGE_AGENT_BROWSER_TOOLS`（全量清单）不变，但断言从「全部挂载」改为「L0 挂载 + 其余在授权面」。

### 3.5 待确认项（开干前需你拍板）

1. **run_recipe 归属**：进 L0（发布/表单高频）还是 browser-automation 族（低频激活）？建议 **browser-automation 族**：导航回执【本站可用配方】会主动提醒，模型看到提醒再 activate 一步到位；不占 L0 名额。
2. **support 工具**（file_*/python_exec/js_exec/cmd_exec/image_analyze/ask_user/task_plan/task_step/api_experience_*）17 个**全部保持挂载常驻**——它们是 pageAgent 交付产物与人工接管的底座，不分页、不授权化。
3. **MAX_ACTIVE_TOOL_NAMESPACES = 3 沿用**：第 4 次激活挤掉最久未用族，与主智能体同规则。
4. **skill 触发词命中才注入正文**：4 个族 skill 的 triggers 要覆盖场景词（「批量提取」「导出下载」「配方」「翻页」等），否则模型不知道去 activate —— 常驻兜底是系统提示词里的「可用工具分类」薄目录（TOOL_CATEGORY_HINTS 机制已有，pageAgent 声明 browser 授权后自动带 browser 族提示）+ catalog `action=categories` 零门槛可查，双保险。

### 3.6 提示词注入

pageAgent 系统提示词追加一段（薄，~3 行）：
> 你的部分工具族按分类分页：未激活族不可见也不可调用。需要时先 `tool_catalog({action:'list', category})` 查看，再 `({action:'activate', category})` 整族激活（下一轮生效，最多同时 3 族）。L0 基础操作（导航/点击/填表/读页/等待/截图/标签页）始终可用。

BROWSER_DELEGATION_PROMPT（主智能体侧）同步加一句：pageAgent 会自行按需激活工具族，委派 input 不需要为此做任何事。

## 四、改动点清单（文件级）

| # | 文件 | 改动 |
|---|---|---|
| 1 | `apps/server/src/services/tool-presentation.ts` | `namespaceOfTool` 插入 browser 细分映射；`applyToolPresentation` 加 `residentNames` 参数 |
| 2 | `packages/shared/src/page-agent.ts` | 新增 `PAGE_AGENT_L0_BROWSER_TOOLS`（11 个）、细分命名空间表、`PAGE_AGENT_TOOL_ACCESS`（六族授权声明）；`PAGE_AGENT_MINIMUM_BROWSER_TOOLS` 同源 |
| 3 | `apps/server/src/services/tool-router.ts` | `dynamicToolRoute` 加 `opts.coreNames` |
| 4 | `apps/server/src/llm-task-manager.ts` | pageAgent 分支：presentation 纳入 pageAgent（env 灰度）、mode='paged'、`residentNames` 传 L0；route 传 `coreNames`（L0∪已激活族）+ `threshold: 46`；pageAgent 挂载收敛（builtin_tool_ids 种子 L0+support）+ toolAccess 授权六族 |
| 5 | `apps/server/src/db.ts`（种子） | pageAgent builtin_tool_ids 种子收敛；新增 4 个 pageAgent 族 skill 种子（body 从「操作规程」节拆出） |
| 6 | `packages/shared/src/page-agent.ts`（提示词） | pageAgent 分页说明一段；BROWSER_DELEGATION_PROMPT 加一句 |
| 7 | 灰度开关 | `YZ_PAGE_AGENT_PAGED`（默认 `1` 开；`=0` 回到现状全量） |

**明确不动的**：registry 执行面、tool_catalog 激活写入路径（conversation_tool_state，pageAgent 与主会话共享激活状态——委派内激活的族全会话受益，是特性不是 bug）、Runtime 闸 7048（现成，自动生效）、上传/下载/安全中心 write 白名单。

## 五、测试与守门

1. `tool-presentation` 纯函数测试：browser 细分命名空间逐族断言；`residentNames` 覆盖语义；browser-core 在 paged 模式下不被隐藏。
2. `tool-router` 测试：`coreNames` 豁免语义——已激活族工具在低信号文本下不被裁；未激活族工具不在池中（分页已摘）。
3. `page-agent-tool-mount-consistency.test.ts` 扩展：L0 ⊆ PAGE_AGENT_BROWSER_TOOLS；L0 ∪ 六族授权 = 全量 51 个不重不漏；L0+support 已挂载、六族仅授权未挂载。
4. 集成测试：`buildToolsForBackend(pageAgent)` 未激活态 = L0 + support + catalog；模拟 activate `browser-extract` 后下一轮含 run_script / get_api_data；**未挂载但已授权的工具可被 catalog 列出并可激活**（toolAccess 通路）。
5. skill 种子测试：4 个族 skill 存在、triggers 覆盖关键场景词、正文含对应防坑规则锚点（沿用 novel-tuiwen 种子测试的锚点断言风格）。
6. 提示词测试：pageAgent 系统提示含激活指引；BROWSER_DELEGATION_PROMPT 含新句。
7. **真机验证（必做，12-30 教训）**：dev 起栈，泛化文本「帮我处理一个任务」走浏览器委派 → L0 可用、日志无 browser 归零；「批量提取列表」场景 → 触发词命中 extraction skill 或 catalog 查询 → activate browser-extract → run_script 闭环。

## 六、风险分级

| 风险 | 级别 | 对策 |
|---|---|---|
| route 二次裁剪误伤（12-30 同款） | 高 | coreNames 显式豁免 + threshold 46 + minimumTools 双保险 + 测试 2/3/7 |
| 未激活族模型调不到 | 中 | Runtime 闸 7048 引导 activate（可自我纠正）；catalog categories 零门槛可查 |
| skill 正文没加载 → 模型不知道有低频工具 | 中 | 工具存在性有三重来源：系统提示词薄目录 + catalog categories + 族 skill 触发词；工具参数用 catalog detail 现查 |
| 挂载收敛后 toolAccess 通路断链 | 中 | 测试 4 专门覆盖「未挂载已授权可激活」；`expandToolAccess` 机制主智能体已跑通（12-30 第三轮） |
| 子智能体 activate 写入主会话状态 | 低 | 现有机制按 task.conversationId 写，委派内激活全会话受益，测试 4 覆盖 |
| 3 族 LRU 挤掉正用族 | 低 | MAX_ACTIVE=3 沿用成熟规则；L0 永不挤 |
| 回归无法快速回退 | 低 | `YZ_PAGE_AGENT_PAGED=0` 一键回退；registry 执行面不变 |

## 七、预估收益

- pageAgent **挂载 schema**：70 个 → **~29 个**（11 L0 + 17 support + catalog/控制）；六族 40 个工具零常驻 schema，激活满 3 族时也只回 ~25 个。
- 工具知识：从「51 条描述常驻」变为「4 个族 skill 元数据常驻（~400 字）+ 正文按需加载 + catalog 现查明细」。
- 常驻面进入「20-30 个」安全区间（route 注释引用的生产共识），低频族按需激活不占注意力。
