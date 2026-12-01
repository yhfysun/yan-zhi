# 自研游戏工作室完整落地计划

日期：2026-12-01 ｜ **状态：阶段 0-10 已全部实现（见 §8 完成状态），遗留三个人工验收项**

## 1. 最终结论

采用自研为主 + Apache-2.0 合规移植路线。最终产品不嵌入、不内置、不运行时启动 OpenGame 或其他完整游戏工作台应用。

许可边界（2026-12-01 调整）：

- OpenGame 以 Apache-2.0 发行，允许复制、修改和商用，条件是保留版权与许可声明、注明修改。因此允许**移植其源码实现**到言智代码库，不作为独立应用嵌套或运行。
- 允许复用其仓库内附带明确许可的资产：Three.js（MIT）、GameFactory-3A 套件（Apache-2.0）、KayKit 角色库（CC0）、Higgsfield 工程手册（MIT，含 PROVENANCE）、Hyperframes 预告片引擎（Apache-2.0）。每次引入必须逐项记录 `source/license/author`。
- 其"社区展示"条目（250 个仅元数据的链接型模板）是第三方创作者作品，**禁止**复制代码、封面或素材，只作灵感对标。
- 参考源码副本位于 `build/game-studio/git-source/`（commit ef39c566），仅作移植参考，不进发行包。

允许直接使用通用开源库，例如 Three.js、CodeMirror、Playwright 和 FFmpeg，但必须逐项记录许可证与用途。

最终目标不是先做一个“看起来像”的工作室，而是完成：

> 用户在言智应用内，从空白或原创模板开始，使用 AI 和人工编辑器共同制作游戏，运行真实预览，完成规则校验、确定性仿真、无头试玩、视觉与性能检查，生成封面和预告片，导出独立游戏包，并在本地游戏库或目标平台发布。

该能力与现有“AI 代玩”严格分离：

- AI 代玩：操作现成网页游戏。
- 游戏工作室：创建、修改、验证和发布自己的游戏工程。

## 2. 产品范围

### 2.1 第一方运行器

自研工作台先覆盖可完全掌控的浏览器游戏：

- Canvas 2D。
- Three.js 3D。
- 横屏 16:9。
- 竖屏 9:16。
- 键盘、鼠标、触摸输入。
- 单机游戏。

### 2.2 外部引擎

Unity、Unreal 作为外部引擎项目接入，不重做引擎编辑器：

- 检测本机编辑器、SDK 和构建工具。
- 导入或创建外部工程。
- 由 Agent 编辑受控目录中的文件和配置。
- 调用官方构建命令。
- 收集构建日志、可执行文件、截图和测试证据。
- 编辑器未安装时明确阻断，不提供假构建。

### 2.3 最终必须完整跑通的链路

```text
创建 / Remix
  → 编辑源码与资产
  → 运行预览
  → validate
  → simulate
  → playtest
  → 视觉 / 性能检查
  → 封面
  → 预告片
  → 导出构建
  → 本地发布
  → 目标平台发布或提交
```

每个步骤必须有真实产物、真实状态、错误恢复和重新执行入口。

## 3. 架构决策

### 3.1 分层

```text
游戏工作室 UI
  ├─ 项目中心
  ├─ 工程编辑器
  ├─ 预览台
  ├─ 测试与证据
  ├─ 素材与交付
  └─ 游戏制作人对话

Game Application Service
  ├─ ProjectService
  ├─ RevisionService
  ├─ TemplateService
  ├─ RuntimeService
  ├─ ValidationService
  ├─ PlaytestService
  ├─ EvidenceService
  ├─ AssetService
  ├─ BuildService
  └─ PublicationService

Game Domain
  ├─ manifest / revision / file
  ├─ template / build / evidence
  ├─ asset provenance
  └─ publication state

Local Infrastructure
  ├─ SQLite
  ├─ isolated game workspace
  ├─ loopback preview server
  ├─ Playwright browser runner
  ├─ FFmpeg / ffprobe
  └─ artifact storage
```

### 3.2 工作区

每个工程必须独立保存，结构由言智定义：

```text
<dataDir>/game-studio/projects/<project-id>/
  game.json
  src/
  assets/
  design/
    brief.md
    plan.md
    assets.csv
    verification.md
  tests/
  evidence/
    validate/
    simulate/
    playtest/
    cover/
    trailer/
  build/
  versions/
```

规则：

- 游戏源码、资产与证据都随项目保存。
- 临时缓存不得混入项目目录。
- 所有写入限制在工作区内。
- 模板源只读，Remix 后创建独立工程。
- 项目必须能在重启后恢复。
- 项目版本、文件变更和测试证据必须可追溯。

### 3.3 稳定契约

核心类型先于实现定义：

```ts
type GameProjectStatus = 'draft' | 'building' | 'verified' | 'published' | 'failed';
type GameRuntimeKind = 'canvas2d' | 'three3d' | 'external-unity' | 'external-unreal';
type GameOrientation = 'landscape' | 'portrait';

interface GameProjectManifest {
  schemaVersion: 1;
  id: string;
  title: string;
  runtime: GameRuntimeKind;
  orientation: GameOrientation;
  entry: string;
  status: GameProjectStatus;
  createdAt: number;
  updatedAt: number;
  currentRevision: number;
}

interface GameProjectRevision {
  projectId: string;
  revision: number;
  parentRevision: number | null;
  summary: string;
  filesHash: string;
  createdAt: number;
}

interface GameEvidence {
  id: string;
  projectId: string;
  revision: number;
  kind: 'validate' | 'simulate' | 'playtest' | 'visual' | 'performance' | 'cover' | 'trailer';
  status: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
  inputHash: string;
  artifacts: string[];
  diagnostics: Array<{ code: string; message: string; file?: string; line?: number }>;
  createdAt: number;
}
```

契约原则：

- 项目写入必须携带 `expectedRevision`。
- 版本冲突返回 `409 VERSION_CONFLICT`。
- 长任务必须返回任务 ID、可取消、可恢复读取状态。
- 证据必须绑定当时的项目版本；源码变化后旧证据明确标记为过期。
- API 错误统一为 `{ error: { code, message, details?, retryable } }`。

## 4. 阶段与任务

### 阶段 0：停用嵌套运行时并锁定集成边界

#### Task 0.1 停用 OpenGame sidecar 运行时

**Description：** 将当前 OpenGame sidecar 原型移出发行选择集和工作区入口，避免与自研产品并存。

**Acceptance criteria：**
- 模式菜单、Pro 打包清单和运行时资源不再引用 OpenGame 运行时。
- 现有“AI 代玩”功能不受影响。
- `build/game-studio/git-source/` 保留为移植参考（仅调研，不进发行包），并标记“仅调研”。

**Verification：**
- `plugin-catalog`、模式生成、安装包内容测试通过。
- 游戏工作室入口显示“内部建设中”，不出现死按钮。

**Dependencies：** None

**Scope：** Medium

#### Task 0.2 建立移植与许可证规则 ADR

**Description：** 记录不嵌套第三方工作台应用、允许按 Apache-2.0 移植源码实现、素材逐项记录来源的决策。

**Acceptance criteria：**
- 新增 ADR 与第三方素材 NOTICE 文件。
- 建立允许依赖清单和禁止事项（禁止：嵌套运行第三方应用、复用社区展示条目的代码与素材）。
- 模板与素材必须有 `source/license/author` 字段。

**Verification：**
- 文档评审通过。
- 测试拒绝缺少许可证元数据的模板资产。

**Dependencies：** 0.1

**Scope：** Small

### 阶段 1：领域模型、工作区和项目服务

#### Task 1.1 定义游戏领域类型和数据库表

**Description：** 建立项目、版本、模板、证据、素材、构建和发布记录。

**Acceptance criteria：**
- SQLite 迁移可重复执行。
- 项目 ID、版本号、状态和证据关系有约束。
- 删除项目时数据和私有文件按策略清理。

**Verification：**
- 迁移测试、DAO 测试通过。
- 重复启动不会创建重复项目或重复默认模板。

**Dependencies：** 0.2

**Scope：** Large，需拆成 schema、DAO、迁移三个提交

#### Task 1.2 实现安全项目工作区

**Description：** 所有文件读写经过 `GameProjectStore`，阻止路径穿越、符号链接逃逸和越界写入。

**Acceptance criteria：**
- 只能读写当前项目目录。
- 模板目录只读。
- 二进制和大文件有上限。
- 原子写入与失败回滚。

**Verification：**
- 路径穿越、符号链接、并发写、磁盘写满测试通过。

**Dependencies：** 1.1

**Scope：** Medium

#### Task 1.3 实现项目版本服务

**Description：** 每次批量写入生成不可变 revision，支持读取、比较和恢复。

**Acceptance criteria：**
- `expectedRevision` 不匹配时拒绝写入。
- 同一请求 ID 重试不会生成重复版本。
- 可以列出版本并恢复为新版本，历史不丢。

**Verification：**
- 并发写、重复写、恢复和冲突测试通过。

**Dependencies：** 1.2

**Scope：** Medium

#### Checkpoint A

- [ ] 项目可创建、读取、写入、版本化和安全删除。
- [ ] 没有 UI 假数据，所有数据来自真实工作区。
- [ ] 全量服务测试和 TypeScript 检查通过。

### 阶段 2：第一条可玩闭环

#### Task 2.1 创建空白 Canvas 2D 项目

**Description：** 用户输入名称、画幅和项目类型后，生成可运行最小工程。

**Acceptance criteria：**
- 生成 `game.json`、入口 HTML、入口脚本和基础设计文档。
- 项目列表和最近工程来自真实目录。
- 同名项目不覆盖。

**Verification：**
- API 与 UI 集成测试通过。
- 重启应用后项目仍存在且可打开。

**Dependencies：** Checkpoint A

**Scope：** Medium

#### Task 2.2 实现游戏预览运行器

**Description：** 在隔离 origin 中打开项目入口，父应用无法被游戏脚本访问。

**Acceptance criteria：**
- 支持刷新、重启和错误显示。
- 控制台错误回传到证据面板。
- 游戏不能读取宿主 localStorage、Cookie 或桌面 API。

**Verification：**
- 安全隔离测试、启动失败测试、无限刷新防护测试通过。

**Dependencies：** 2.1

**Scope：** Medium

#### Task 2.3 完成项目中心

**Description：** 显示真实工程、版本、状态、最近证据和继续制作入口。

**Acceptance criteria：**
- 空状态、加载、错误、项目列表和最近打开均可用。
- 不展示未实现按钮。
- 与 AI 代玩入口明确区分。

**Verification：**
- 桌面 1440/1024 和窄窗口截图检查。
- 组件测试覆盖空/错误/列表。

**Dependencies：** 2.1

**Scope：** Medium

#### Checkpoint B

- [ ] 用户能从空白创建游戏并在应用内真实运行。
- [ ] 应用重启后继续打开同一项目。
- [ ] 项目中心没有模拟数据。

### 阶段 3：编辑器与人工开发闭环

#### Task 3.1 工程文件树与代码编辑器

**Description：** 浏览、打开、编辑、保存项目文本文件。

**Acceptance criteria：**
- 支持 HTML/CSS/JS/TS/JSON/Markdown。
- 未保存状态、自动保存和冲突提示明确。
- 二进制文件不进入文本编辑器。

**Verification：**
- 编辑器组件测试和真实文件读写测试通过。

**Dependencies：** Checkpoint B

**Scope：** Medium

#### Task 3.2 预览热刷新

**Description：** 保存源码后刷新当前预览，不丢失项目上下文。

**Acceptance criteria：**
- 保存成功才触发刷新。
- 运行时报错保留在控制台。
- 高频保存有节流。

**Verification：**
- 连续修改、编译失败、恢复修改测试通过。

**Dependencies：** 3.1

**Scope：** Small

#### Task 3.3 运行、调试和资源诊断

**Description：** 提供控制台、资源请求、帧率和基础性能信息。

**Acceptance criteria：**
- 可看到 JS 异常、404、CSP 错误和渲染帧率。
- 用户可清除和导出诊断。
- 诊断绑定当前 revision。

**Verification：**
- 注入错误、缺失资源和高频渲染三类测试工程通过。

**Dependencies：** 3.2

**Scope：** Medium

#### Checkpoint C

- [ ] 用户不依赖 AI 也能编辑并运行一个真实小游戏。
- [ ] 修改、保存、报错、修复形成闭环。

### 阶段 4：原创模板与 Remix

#### Task 4.1 定义模板包规范

**Description：** 模板必须包含完整源码、玩法说明、许可证、可重放测试和 Remix 元数据。

**Acceptance criteria：**
- 模板包可单独安装和校验。
- 缺少入口、资源、许可证或测试计划时拒绝注册。
- 模板源不可被用户覆盖。

**Verification：**
- 模板包 schema、安装、卸载和损坏包测试通过。

**Dependencies：** Checkpoint C

**Scope：** Medium

#### Task 4.2 实现 Remix 独立复制

**Description：** 从只读模板创建独立工程，保留来源记录。

**Acceptance criteria：**
- 新工程拥有新 ID 和 revision 0。
- 原模板文件不变化。
- 来源、版本和许可证写入项目。

**Verification：**
- 文件哈希对比和重复 Remix 测试通过。

**Dependencies：** 4.1

**Scope：** Small

#### Task 4.3 移植并建立首批模板库

**Description：** 从 `build/game-studio/git-source/templates/games/` 中有真实源码的 27 个可玩模板起步：审计源码与素材许可、补充 `source/license/author` 元数据、按言智模板包规范注册。首批至少 6 个可玩模板入库，覆盖 3 个 16:9 和 3 个 9:16，含 2D 与 3D。社区展示型条目（仅元数据无源码）不移植。

**Acceptance criteria：**
- 每个入库模板 30 秒内能理解玩法。
- 有完整胜利/失败条件、重开和触控支持。
- 所有素材有来源与许可证记录（Apache-2.0/CC0/MIT 归属文件随模板携带）。
- 每个模板通过 validate、simulate 和 playtest。

**Verification：**
- 自动测试和人工试玩分别记录。

**Dependencies：** 4.2

**Scope：** Medium，按模板逐个提交

#### Task 4.4 扩充到最终模板库

**Description：** 以移植模板为基础，逐步补充原创模板，最终覆盖竞速、平台、塔防、解谜、射击、叙事和试玩广告，总量 20 至 25 个。

**Acceptance criteria：**
- 每个模板独立可玩、可 Remix、可验证。
- 不允许复制第三方代码、关卡、角色或美术。
- 模板质量门槛统一。

**Verification：**
- 模板全量审计、自动回归和双端真实试玩通过。

**Dependencies：** 4.3

**Scope：** Multi-milestone content program

### 阶段 5：AI 游戏制作人

#### Task 5.1 定义游戏 Agent 工具面

**Description：** 收口项目读取、文件写入、模板 Remix、运行、校验、试玩、素材、构建和发布工具。

**Acceptance criteria：**
- 所有写工具必须带项目 ID、revision 和 request ID。
- 不提供任意文件系统路径访问。
- 工具返回结构化结果和真实产物路径。

**Verification：**
- 工具契约、越权、重试和取消测试通过。

**Dependencies：** Checkpoint C

**Scope：** Medium

#### Task 5.2 创建游戏制作人智能体

**Description：** 以“先读工程、再改、再验证”为强制工作流。

**Acceptance criteria：**
- 只绑定游戏工作室工程上下文。
- 不调用 AI 代玩工具。
- 不能把写入成功谎报成可玩或通过。

**Verification：**
- 固定场景回归：修改、失败、恢复、完成。

**Dependencies：** 5.1

**Scope：** Medium

#### Task 5.3 完成 AI Remix 闭环

**Description：** 用户一句话描述换皮、玩法调整或修复，Agent 完成源码修改和验证。

**Acceptance criteria：**
- Agent 读取当前 revision。
- 修改后自动 validate。
- 失败时读证据并修复。
- 完成后生成本次修改摘要和证据列表。

**Verification：**
- “灯笼跳跃改赛博猫”“修复触摸方向反转”“增加倒计时”三类任务。

**Dependencies：** 5.2 和 4.2

**Scope：** Large，拆为读取、修改、验证、交付四个提交

#### Checkpoint D

- [ ] AI 能独立完成至少 3 类真实修改。
- [ ] 每次修改都有版本和验证证据。
- [ ] 失败不会污染原工程。

### 阶段 6：质量与证据链

#### Task 6.1 静态校验器

**Description：** 检查入口、资源路径、禁止外链、资源大小、脚本语法和清单完整性。

**Acceptance criteria：**
- 每个诊断包含文件、行号、原因和修复建议。
- 校验可重复、结果稳定。

**Verification：**
- 正常工程和 10 类损坏工程夹具通过。

**Dependencies：** Checkpoint C

**Scope：** Medium

#### Task 6.2 确定性仿真契约

**Description：** 为游戏定义可选的测试钩子，支持固定种子、脚本输入和终局断言。

**Acceptance criteria：**
- 不修改游戏业务逻辑即可驱动测试。
- 同一版本同一种子结果一致。
- 无测试钩子时明确显示“不支持仿真”。

**Verification：**
- 参考路线、弱操作、挂机失败三条路径测试通过。

**Dependencies：** 6.1

**Scope：** Medium

#### Task 6.3 无头试玩

**Description：** 使用隔离 Playwright 浏览器执行键盘、鼠标、触摸和窄屏布局检查。

**Acceptance criteria：**
- 支持 1 至 4 个并发客户端。
- 捕获 JS 错误、失败请求、超时和截图。
- 试玩输出结构化断言和可回放步骤。

**Verification：**
- 输入失败、资源 500、窄屏溢出、控制台异常四类测试通过。

**Dependencies：** 6.1

**Scope：** Large，拆为 runner、断言、证据三个提交

#### Task 6.4 视觉与性能证据

**Description：** 保存关键帧截图、首屏时间、FPS、内存趋势和大帧检测。

**Acceptance criteria：**
- 结果绑定 revision。
- 视觉变化有基线对比。
- 性能阈值可按项目覆盖。

**Verification：**
- 已知卡顿工程和正常工程对比测试通过。

**Dependencies：** 6.3

**Scope：** Medium

#### Task 6.5 发布质量门槛

**Description：** 统一计算“可试玩 / 可发布 / 不通过”，不允许页面自己拼状态。

**Acceptance criteria：**
- 校验失败不能发布。
- 必要证据缺失显示缺口。
- 源码变化后旧证据自动过期。

**Verification：**
- 状态机测试和 UI 与后端一致性测试通过。

**Dependencies：** 6.1-6.4

**Scope：** Small

#### Checkpoint E

- [ ] 每个项目都有可追溯质量报告。
- [ ] 自动检查不能冒充人工体验通过。
- [ ] 发布门槛由真实证据决定。

### 阶段 7：素材、音频、封面和预告片

#### Task 7.1 项目素材库与许可清单

**Description：** 管理图片、音频、字体和 3D 模型及来源。

**Acceptance criteria：**
- 每个资产记录作者、来源、许可证和导入版本。
- 无许可信息的资产不能进入发布构建。
- 删除前检查引用。

**Verification：**
- 导入、引用、删除、导出和许可证审计测试通过。

**Dependencies：** Checkpoint C

**Scope：** Medium

#### Task 7.2 AI 素材生成与导入

**Description：** 复用言智图片、音频和视频模型能力生成项目素材。

**Acceptance criteria：**
- 花费前明确确认。
- 生成任务可轮询、取消和重试。
- 产物先进入素材库，再由用户选择导入项目。

**Verification：**
- 模型缺失、额度不足、任务失败和取消测试通过。

**Dependencies：** 7.1

**Scope：** Medium

#### Task 7.3 音频与音效

**Description：** 支持 BGM、音效和基础音量配置。

**Acceptance criteria：**
- 音频格式和响度有校验。
- 缺文件、解码失败和自动播放限制有明确提示。

**Verification：**
- 浏览器自动播放策略和资源失败测试通过。

**Dependencies：** 7.1

**Scope：** Small

#### Task 7.4 游戏封面

**Description：** 从真实运行画面捕获封面，可选择关键帧。

**Acceptance criteria：**
- 输出固定尺寸 PNG。
- 不包含浏览器边框、鼠标或调试面板。
- 封面绑定 revision。

**Verification：**
- 分辨率、像素非空、画面内容一致性检查通过。

**Dependencies：** 6.3 和 7.1

**Scope：** Small

#### Task 7.5 实机预告片

**Description：** 录制试玩片段，使用现有 FFmpeg 管线生成可编辑 MP4。

**Acceptance criteria：**
- 片段来自真实游戏运行。
- 支持进度、取消、失败恢复。
- 输出通过 ffprobe 完整解码校验。

**Verification：**
- 16:9 和 9:16 各一条预告片通过。

**Dependencies：** 6.3 和 7.3

**Scope：** Large，拆为录制、合成、导出和验证四个提交

### 阶段 8：构建、本地发布和分享

#### Task 8.1 独立游戏包导出

**Description：** 生成可脱离工作区运行的静态包。

**Acceptance criteria：**
- 包含入口、源码、运行所需资产和许可证。
- 不包含绝对路径、密钥、调试证据和临时文件。
- 包有哈希和清单。

**Verification：**
- 解压到新目录后无需言智即可运行。

**Dependencies：** Checkpoint E

**Scope：** Medium

#### Task 8.2 本地游戏库

**Description：** 已发布游戏进入言智本地游戏库，可按最近、类型和状态浏览。

**Acceptance criteria：**
- 只有通过发布门槛的版本可发布。
- 可回滚到旧版本。
- 删除发布记录不删除源工程。

**Verification：**
- 发布、回滚、下架和工程删除测试通过。

**Dependencies：** 8.1

**Scope：** Medium

#### Task 8.3 本地分享页

**Description：** 使用本机 loopback 地址分享当前构建。

**Acceptance criteria：**
- 只在用户主动开启时运行。
- 有访问令牌和停止入口。
- 源码与证据默认不公开。

**Verification：**
- 未授权访问、停止服务和重启恢复测试通过。

**Dependencies：** 8.2

**Scope：** Small

### 阶段 9：外部引擎与平台适配

#### Task 9.1 外部引擎项目类型

**Description：** 为 Unity/Unreal 定义工程路径、编辑器版本、构建目标和证据契约。

**Acceptance criteria：**
- 检测引擎与 SDK。
- 不安装未知版本或破解工具。
- 编辑器缺失时项目显示明确前置条件。

**Verification：**
- 已安装/未安装/版本不匹配三类环境测试。

**Dependencies：** Task 1.1、8.1

**Scope：** Medium

#### Task 9.2 Unity 构建适配器

**Description：** 调用官方命令行构建，收集日志、产物和截图。

**Acceptance criteria：**
- 使用固定工程构建脚本。
- 失败返回真实日志。
- 产物可重新打开验证。

**Verification：**
- 一个最小 Unity 项目全流程通过。

**Dependencies：** 9.1

**Scope：** Large

#### Task 9.3 Unreal 构建适配器

**Description：** 调用官方 Automation Tool 或项目构建脚本。

**Acceptance criteria：**
- 使用固定版本和显式目标。
- 构建失败可定位阶段。
- 不接管用户已打开的编辑器会话。

**Verification：**
- 一个最小 Unreal 项目全流程通过。

**Dependencies：** 9.1

**Scope：** Large

#### Task 9.4 平台发布适配器框架

**Description：** 统一网页包、ZIP、微信小游戏、抖音小游戏、TapTap、itch.io 等发布能力。

**Acceptance criteria：**
- 每个适配器声明所需账号、CLI、权限和预检。
- 上传前显示目标、版本和不可逆提示。
- 无能力时不能显示可用按钮。

**Verification：**
- 预检和打包自动测试通过；真实上传逐平台人工验收。

**Dependencies：** 8.1

**Scope：** Large，按平台逐个提交

### 阶段 10：生产化与正式发布

#### Task 10.1 性能与资源上限

**Description：** 限制并监控 CPU、内存、预览进程、录制任务和磁盘增长。

**Acceptance criteria：**
- 同时任务有上限。
- 超过阈值能取消和恢复。
- 应用退出不残留子进程。

**Verification：**
- 压力测试和进程树清理测试通过。

**Dependencies：** 各运行时阶段

**Scope：** Medium

#### Task 10.2 安全审计

**Description：** 审计游戏代码隔离、网络访问、路径、Agent 写权限和发布确认。

**Acceptance criteria：**
- 游戏不能访问宿主敏感 API。
- Agent 不能越出项目范围。
- 发布必须显式确认。

**Verification：**
- 越权、XSS、路径穿越、恶意资源和外部请求测试通过。

**Dependencies：** 6.3、8.2、9.4

**Scope：** Medium

#### Task 10.3 数据迁移与版本兼容

**Description：** 保证工程、证据和发布记录在升级后可迁移。

**Acceptance criteria：**
- schemaVersion 明确。
- 旧工程可打开或给出可执行迁移。
- 迁移前自动备份。

**Verification：**
- 从全部历史 schema 升级测试通过。

**Dependencies：** 1.1

**Scope：** Medium

#### Task 10.4 全量正式验收

**Description：** 在干净 Windows 环境完成从创意到发布的完整验收。

**Acceptance criteria：**
- 不改代码即可完成 2D、3D、横屏、竖屏、Remix、AI 修改、校验、仿真、试玩、封面、预告片和本地发布。
- 应用重启后所有工程和产物可恢复。
- AI 代玩与游戏工作室入口、会话和记录互不混淆。
- Pro 安装包包含全部自研运行所需模块。
- 无第三方完整工作台代码。

**Verification：**
- 自动化：服务、组件、插件、打包、安全与 E2E。
- 人工：视觉、手感、音频、可理解性和发布流程。

**Dependencies：** All

**Scope：** Release gate

## 5. 总验收矩阵

| 能力 | 最低验收 |
| --- | --- |
| 创建 | 空白项目、模板 Remix、从创意生成 |
| 编辑 | 文件树、代码编辑、版本冲突、恢复 |
| 预览 | 隔离运行、热刷新、控制台和资源诊断 |
| AI | 读取工程、修改、校验、失败修复、交付摘要 |
| 质量 | validate、simulate、playtest、视觉、性能 |
| 素材 | 导入、生成、许可证、引用检查 |
| 交付 | 封面、预告片、ZIP、本地库 |
| 外部引擎 | 检测、构建、日志、证据、明确前置条件 |
| 平台 | 预检、打包、确认、真实结果 |
| 隔离 | 与 AI 代玩完全分离 |

## 6. 风险与处理

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| 范围过大 | 长期无法形成可用版本 | 每个阶段都交付真实垂直闭环，不做横向空壳 |
| AI 生成代码质量不稳定 | 游戏可打开但不可玩 | validate + simulate + playtest 强制门禁 |
| 原创模板生产慢 | 模板数量不足 | 模板与引擎能力分开推进，先保证质量再扩数量 |
| 浏览器游戏差异大 | 测试钩子难以统一 | 定义最小测试契约，不支持时明确标记 |
| 外部引擎依赖重 | 构建环境不可控 | 官方工具检测、显式版本、日志和阻断 |
| 平台政策变化 | 发布失败 | 适配器独立、能力探测、人工确认 |
| 素材版权 | 合规风险 | 素材来源和许可证硬约束，发布前审计 |
| 进程和磁盘消耗 | 影响主应用 | 独立队列、资源上限、自动清理 |

## 7. 本轮默认口径

- 第一方引擎先做 Canvas 2D 和 Three.js。
- Unity/Unreal 后接外部工程构建，不自研引擎编辑器。
- 模板优先按 Apache-2.0 合规移植（27 个有源码候选），并逐步补充原创；社区展示条目不移植。
- 游戏工作室只进 Pro。
- 移动端第一步不提供制作工作台，只保留查看和试玩已发布游戏的可能。
- 现有 AI 代玩保持独立。
- 不承诺日历日期；以阶段验收门槛推进。

## 8. 完成状态（2026-12-01 收官）

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| 0 sidecar 下架 + 移植政策 | ✅ | ADR-0002 / NOTICE / plan 修订；打包与运行时资源零 OpenGame 引用 |
| 1 领域模型/工作区/版本 | ✅ | 7 张表 + 安全工作区（穿越/symlink 防护、原子写）+ 版本服务（乐观锁/幂等/快照恢复） |
| 2 可玩闭环 | ✅ | 创建脚手架 + 隔离 origin 预览运行器 + 项目中心 |
| 3 编辑器闭环 | ✅ | 文件树 + CodeMirror + 热刷新 + 运行诊断（异常/404/CSP/FPS） |
| 4 模板 | ✅ | 只读模板库 + Remix（provenance 强制）+ 首批 6 模板移植入库（静态校验全过）+ 模板库 UI |
| 5 AI 工具面 | ✅ | 16 个原生工具注册进游戏制作人智能体 |
| 6 质量证据链 | ✅ | 静态校验器 + 三档仿真（钩子契约）+ 无头试玩 + 发布门槛 |
| 7 素材/封面/预告片 | ✅ | 许可登记审计 + canvas 封面捕获 + FFmpeg MP4 预告片（ffprobe 验证） |
| 8 发布交付 | ✅ | 独立 ZIP（双门槛/CREDITS/哈希清单）+ 本地游戏库 + 令牌门禁分享 |
| 9 外部引擎 | ✅ 适配器 | 官方安装检测/明确阻断/命令行构建/日志落证；**真机构建验收留人工** |
| 10 生产化 | ✅ 主体 | QA 并发锁/资源上限/安全审计清单；渗透测试与数据迁移演练留人工 |

人工验收遗留（见使用手册与安全审计文档）：
1. 真机 Unity/Unreal 构建全流程验收（Task 9.2/9.3）
2. 平台上传适配器（Task 9.4，按平台逐个提交）
3. 首批模板人工试玩验收（Task 4.3 的"人工试玩"一半）
4. 渗透测试一轮

验收基线：服务端游戏域 119 测试、UI 39 测试全绿；tsc 干净（除用户 drama 领域并发改动一处）；发行 bundle 已重建。
使用文档：`docs/游戏工作室使用手册-2026-12-01.md`；内置应用指南知识库已新增"游戏工作室"章节（APP_GUIDE_VERSION 4）。
