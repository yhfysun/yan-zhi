# 视觉学习与知识游戏统一推进交接

日期：2026-12-08

## 当前执行环境

- 当前 worktree：`C:\Users\yhfys\.codex\worktrees\subscription-codex-provider\ai-assistant`
- 当前分支：`codex/subscription-codex-provider`
- 基线：`fcb80085c0172ea3a4ea5afa4e3014a5dd7258fe`
- 当前提交：`1fcc4e88`
- 请求基线提交 `6b7f3fa7`、`15e35c5b`、`9bb438f4`、`fcb80085` 不得回退。
- 主工作区 `C:\Users\yhfys\Desktop\ai-assistant` 当前不是本任务分支，且存在未提交改动；不要在那里混入本任务。

## 已完成

### 契约切片

提交 `fd7dfa96` 完成：

- `KnowledgeGameDefinition` 和 `RhythmKnowledgeGameDefinition` 增加稳定 `gameRef`。
- 已声明两个稳定引用：`game.sorting-dispatch.v1`、`game.rhythm-meter.v1`。
- 自定义视觉模式包升级到 `formatVersion: 2`。
- 新增 `VisualModeActivity`，支持两类活动：
  - `scene`，字段为 `sceneId`。
  - `knowledge-game`，字段为 `gameRef`。
- `activities` 数组是当前契约中的顺序真相。
- v1 包仍可导入，`sceneIds` 会按原顺序迁移为场景活动。
- v2 导出同时保留 `activities` 和由其派生的 `sceneIds`，让旧 UI 读取不中断。
- 场景 ID 和游戏引用都只接受白名单。
- `script`、`html`、`url`、`entry`、`renderer` 字段会被拒绝，不会静默导入。
- 未知场景或未知游戏引用会被过滤；全部无效时导入失败。

主要文件：

- `packages/shared/src/learning/knowledge-game.ts`
- `packages/shared/src/learning/visual-mode-packages.ts`
- `packages/shared/src/learning/visual-mode-packages.test.ts`

UI 只做了类型兼容：

- `packages/ui/src/views/VisualModeAuthor.vue`
- `packages/ui/src/views/CustomVisualLearningWorkbench.mount.test.ts`

尚没有把作者台实际改为可编辑活动顺序，也尚没有让沉浸学习台按 `activities` 顺序渲染。

### 作者台有序活动

提交 `0cb2ffb8` 完成：

- 作者台以 `activities` 为唯一编辑对象，`sceneIds` 只做派生同步。
- 新增有序活动列表，支持上移、下移、移除；白名单场景勾选即新增活动。
- 至少保留一个活动，最后一个活动的移除会被拒绝并给出提示。
- 沉浸学习台新增 `activities` 属性，自定义模式工作台按 `activities` 顺序渲染场景。
- `packages/shared` 导出活动工厂、白名单游戏引用与活动标题，供作者台直接消费。

遗留边界：

- 知识游戏活动可以显示、上移、下移、移除，但作者台还没有“新增知识游戏活动”的入口，沉浸学习台也暂不渲染知识游戏活动；这两项属于第 5 步。

### 定向验证

以下命令已通过：

```powershell
pnpm --filter @yan-zhi/shared exec vitest run visual-mode-packages.test.ts knowledge-game.test.ts knowledge-game-rhythm.test.ts
pnpm --filter @yan-zhi/ui exec vitest run VisualModeAuthor.mount.test.ts CustomVisualLearningWorkbench.mount.test.ts
pnpm --filter @yan-zhi/shared typecheck
pnpm --filter @yan-zhi/ui typecheck
```

运行前需要设置：

```powershell
$env:PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN='false'
```

原因是本 worktree 第一次依赖状态校验会触发完整安装，而 `better-sqlite3` 原生构建需要 Visual Studio C++ 工具链。本机缺少该工具链时，先用 `pnpm install --ignore-scripts` 安装 JavaScript 依赖，再跑不依赖原生模块的目标测试。

## 下一步执行顺序

### 1. 作者台有序活动（已完成，提交 `0cb2ffb8`）

目标：

- 作者台以 `activities` 为唯一编辑对象，不再只用 `sceneIds`。
- 有序活动列表支持上移、下移、移除、新增。
- 保存、重载、导出、导入后顺序保持一致。
- 沉浸学习台和自定义模式工作台按 `activities` 顺序渲染。

建议优先改：

- `packages/ui/src/views/VisualModeAuthor.vue`
- `packages/ui/src/components/learning/visual/custom-visual-modes.ts`
- `packages/ui/src/components/learning/visual/VisualLearningMode.vue`
- `packages/ui/src/views/CustomVisualLearningWorkbench.vue`

验收测试：

```powershell
pnpm --filter @yan-zhi/shared exec vitest run visual-mode-packages.test.ts
pnpm --filter @yan-zhi/ui exec vitest run VisualModeAuthor.mount.test.ts VisualLearningMode.mount.test.ts CustomVisualLearningWorkbench.mount.test.ts
```

### 2. 三个新视觉场景（已完成，提交 `ecc3f446`、`1fcc4e88`）

新增场景：

- 热学：`thermal-transfer`。
- 机械波：`mechanical-wave`。
- 磁场合成：`magnetic-superposition`。

已完成：

- 公式、采样与零场点计算全部在 `packages/shared/src/learning/visual-learning-scenes.ts` 纯函数中。
- 新增三个独立 Stage 组件：`ThermalStage.vue`、`WaveStage.vue`、`MagneticSuperpositionStage.vue`。
- 复用现有单步学习台、参数控件、重置、降级说明和使用边界；机械波支持播放/暂停与时间单步。
- 课程名映射已接入三个新场景。

未验证：

- 移动端 320px 实际不横向溢出只做了 CSS 层面的保证，没有真实低端设备或浏览器验证，属于第 6 步。

验收测试：

```powershell
pnpm --filter @yan-zhi/shared exec vitest run visual-learning-scenes.test.ts
pnpm --filter @yan-zhi/ui exec vitest run VisualLearningMode.mount.test.ts VisualLearningWorkbench.mount.test.ts
```

### 3. 真实教育游戏 E2E（已完成，提交 `4bf0d034`）

新增文件：

- `apps/server/test/fixtures/sorting-knowledge-game.ts`：真实可运行的排序调度台工程 fixture。
- `apps/server/test/game-groundtruth-e2e.test.ts`：真实预览服务 + 真实浏览器 E2E，不注入 mock launcher。

fixture 约定：

- 动作编码为 `${roundIndex}:${methodId}`，`actionTags(action)` 只凭动作即可判断规则标签。
- 三轮分别对应 K1 / K2 / K3，`informed` 取最小比较次数方法，`misconception` 在对应轮次取误区方法。
- 得分 `score = budget - totalCost`，终局 `status` 为 `won` / `lost`。

已覆盖路径：

1. 有效 `design/knowledge.json`：passed，报告三条规则全部 `follow` / `violate` 覆盖且 `gapRatio >= 0.05`。
2. 缺少知识表：`GROUND_TRUTH_KNOWLEDGE_MISSING`。
3. 坏 schema（skill 规则缺 misconception）：`GROUND_TRUTH_KNOWLEDGE_INVALID`。
4. 缺少 `nextAction` / 缺少 `actionTags`：均为 `GROUND_TRUTH_UNSUPPORTED`。
5. 误区无代价：`GROUND_TRUTH_NO_ADVANTAGE`。

验收命令：

```powershell
pnpm --filter @yan-zhi/server exec vitest run game-groundtruth-e2e.test.ts
```

未覆盖：

- 浏览器崩溃、Promise 不返回、无限循环等超时场景仍属第 4 步。
- 仿真（simulate）路径没有为该 fixture 单独加真实浏览器 E2E。

### 4. QA 硬超时与取消（已完成，提交 `e5bd58a7`）

把工程 QA 锁升级为 QA job 注册表，全部目标已落地：

- 单次 `page.evaluate` 硬超时（`guard('evaluate')`，默认 20s，playtest/groundTruth/simulate 均纳入）。
- 整次任务硬超时（`overall` 默认 180s，到点 `controller.abort`）。
- 浏览器启动 / 新建页 / 跳转 / 稳定窗口 / hook 探测 / 截图 / 关页 / 关浏览器都套阶段超时；关页关浏览器用 `closeQaQuietly` 限时吞错。
- 可取消的 QA job：`cancelQaJob(projectId)`，任务侧经 `run.signal` 感知。
- 超时与取消都在 `withProjectQaLock` 的 `finally` 释放工程锁（`clearTimeout` + `qaJobs.delete`），可用同一工程再跑。
- 浏览器崩溃 / Promise 不返回 / 无限循环 → `hangEvaluate` 场景落 `*_TIMEOUT` 失败证据；取消落 `status:'cancelled'` + `*_CANCELLED`。
- UI：编辑器 QA 工具栏在 `qaRunning` 时显示「取消 XXX」按钮，走 `POST /projects/:id/qa/cancel`；`GET /projects/:id/qa` 可查运行态。

诊断码：`qaDiagnosticCode(kind, error, fallback)` 映射为 `GROUND_TRUTH_TIMEOUT` / `GROUND_TRUTH_CANCELLED` / `SIMULATE_TIMEOUT` / `PLAYTEST_TIMEOUT` 等；`qaEvidenceStatus` 把取消映射 `cancelled`、超时映射 `failed`。

验收命令：

```powershell
pnpm --filter @yan-zhi/server exec vitest run game-qa-timeout.test.ts game-groundtruth-service.test.ts game-knowledge-service.test.ts game-qa-service.test.ts
```

新增测试 `apps/server/test/game-qa-timeout.test.ts`（6 项）：单次 evaluate 永不返回、浏览器启动永不返回、整次超时、运行中查询+取消、并发第二个任务 `QA_TASK_BUSY`、simulate 超时。

已知无关问题：`packages/ui/src/views/GameProjectEditor.ai-panel.test.ts` 有 7 项在 HEAD 上即失败（分栏 `gridColumns()` / `.gs-resizer` 布局断言与实现不一致），与本次第 4 步无关，未处理，归属 UI 布局后续单独修。

### 5. 稳定绑定与作者台接入（部分完成，提交 `c1621956` `2704c1f4` `6a7da5ec`）

已完成：

- 作者台加入知识游戏活动入口（`c1621956`）：白名单游戏区可勾选 `game.sorting-dispatch.v1` / `game.rhythm-meter.v1` 进入有序活动列表，复用单步上移/下移/移除；游戏活动不进 `sceneIds`。`VisualModeAuthor.mount.test.ts` 新增用例。
- 学习台按活动顺序渲染知识游戏（`2704c1f4`）：`VisualLearningMode.vue` 在 profile 模式总览列出知识游戏活动，点击进入并复用现有单步 `KnowledgeGameLab` / `RhythmKnowledgeGameLab`；场景与游戏选择互斥，返回回到活动总览。采用纯增量分支（顶层 `!selectedScene && !selectedGameRef` 总览 / `v-else-if=selectedScene` / `v-else-if=selectedGame`），既有场景流程与 19 个 VisualLearningMode 用例不变。`VisualLearningMode.mount.test.ts` 新增「列出并打开单步游戏」用例。
- 稳定绑定解析器（`6a7da5ec`，goal #1 共享层）：两个游戏定义补充稳定 `subjectKey` / `courseId` 字段；新增 `knowledgeGameByRef(gameRef)` 与 `knowledgeGameByCourse(subjectKey, courseId)`，绑定不依赖显示课程名。`knowledge-game.test.ts` 新增解析用例。
- goal #2「视觉模式包不保存临时工程 ID」在第 1 步已满足：`visual-mode-packages` 活动只存 `gameRef`，不存工程 ID。

未完成（明确边界）：

- goal #2 服务端部分：已完成（`d1206b83`）。`GameProjectManifest` 增加 `gameRef`（normalizeGameManifest 读取收敛，空/非法回落 null）；`game_project` 迁移加 `game_ref` 列 + 非 NULL 部分唯一索引；创建/更新可绑定或解绑（写入严格校验 `[a-z0-9][a-z0-9._-]*` ≤64，非法报 INVALID_INPUT，重复报 DUPLICATE_GAME_REF→409）；新增 `findGameProjectByRef` 与 `GET /projects/by-ref/:gameRef`。测试：`game-project-store.test.ts` + `game-studio-routes.test.ts` 23 项全绿；server/shared typecheck 干净。gameRef、courseId、project ID 保持三个独立字段。
- goal #1 迁移部分：已完成（`3e2cb50a`）。`LearningV2Course` 增加 `courseId`、`LearningV2CourseRef` 增加 `stableId` 并在目录 flatten 与内容包路径透传；算法排序课与音乐「现代通用乐理」课登记稳定 courseId（prototype-data.js 的 `course()` 助手加第三参数并重新生成目录）；`LearningV2.vue` 选课优先 `knowledgeGameByCourse(subjectKey, stableId)`，未声明 stableId 的课程回落按名匹配 `knowledgeGameForCourse`。目录位置派生 id（`subject:track:idx`）不变，进度存储键不受影响。验证：shared `v2.test.ts` 20 项、知识游戏测试 6 项（含 stableId→gameRef 直连断言）全绿；ui `LearningV2.mount` + `visualHandoff` + `KnowledgeGameLearningPanel` 87 项全绿；shared/ui typecheck 干净。
- 验收命令：`pnpm --filter @yan-zhi/ui exec vitest run VisualLearningMode.mount.test.ts CustomVisualLearningWorkbench.mount.test.ts VisualModeAuthor.mount.test.ts VisualLearningWorkbench.mount.test.ts`（28 通过）；`pnpm --filter @yan-zhi/shared exec vitest run knowledge-game.test.ts knowledge-game-rhythm.test.ts visual-mode-packages.test.ts`（16 通过）。

后续不要把 gameRef、courseId 和 project ID 混在一个字段里。

### 6. 视觉端侧验收（真实 Chromium 档位已验证；Electron Pro 真包与真机仍是边界）

已完成 — web 生产构建 bundle 增量记录（`pnpm build:web`，对比基点 `fa730a55` 与 `b263af78` 的 vite 产物，单位 kB，未压缩）：

| 特性 chunk | before | after | 增量 | 说明 |
|---|---|---|---|---|
| `VisualLearningMode` | 105.38 | 122.98 | +17.60 | 热学/机械波/磁场三个新 Stage + 知识游戏活动渲染 |
| `VisualModeAuthor` | 7.94 | 10.95 | +3.01 | 有序活动编辑 + 知识游戏入口 |
| `Knowledge`（游戏 chunk） | 49.58 | 49.58 | 0 | 游戏组件基线已随 LearningV2 产出，本次仅被视觉台复用 |
| `LearningV2`（主 chunk） | 916.54 | 893.21 | — | rollup 分块再平衡带来的噪声，不作逐特性增量依据 |

视觉特性净增约 +20.6 kB（未压缩，仅特性 chunk）。构建本身成功，无 error/警告阻断（除既有 @vueuse/core 注解噪声）。

已完成 — 真实 Chromium 端侧验收（新增 `scripts/visual-device-acceptance.mjs`）：

- 环境：真实 Chromium 158.0.8127.18（系统 Chrome，headless）+ 本机真实 guest 后端（`node --import tsx apps/server/src/index.ts`，`PORT=3199`、独立 `DATA_DIR`），前端为 `pnpm build:web` 产物；没有使用 mock 浏览器，也没有注入鉴权桩。
- 档位：桌面 1440×900、桌面低端（CPU ×4 降速）、移动 390×844（CPU ×4 降速）、移动 320×568（CPU ×4 降速）。
- 结果：四档全部通过，控制台错误 0 条。

| 档位 | 模式可交互 | 热学 | 机械波 | 磁场合成 | 二次函数 | 横向溢出 |
|---|---|---|---|---|---|---|
| 桌面 1440×900 | 1088 ms | 60.2 fps | 60.3 fps | 60.2 fps | 60.5 fps | 0 |
| 桌面低端（CPU ×4） | 4168 ms | 55.6 fps | 57.7 fps | 60.4 fps | 60.1 fps | 0 |
| 移动 390×844（CPU ×4） | 3846 ms | 59.3 fps | 58.9 fps | 60.4 fps | 60.4 fps | 0 |
| 移动 320×568（CPU ×4） | 3983 ms | 60.3 fps | 57.2 fps | 60.4 fps | 59.0 fps | 0 |

- 总览列出全部 12 个场景（含 `thermal-transfer` / `mechanical-wave` / `magnetic-superposition`）。
- document、模式容器、舞台三层 `scrollWidth - clientWidth` 均为 0；第 2 步遗留的「320px 不横向溢出」已在真实 Chromium 320×568 下核验通过。
- 报告与截图落在 `artifacts/visual-device-acceptance/`（`report.json` + 每档总览与场景截图），按仓库规范不提交。

未完成（明确边界，不得冒充）：

- Electron Pro 多账号包构建：只跑通 `node scripts/package-desktop-pro.cjs --auth-mode=multi --name=pro-multi --yes --dry-run`（环境检查通过、计划打印正常）。**真实构建未执行**：当前 worktree 存在另一任务的大量未提交改动（剪贴板同步 / KVM / 任务看板等），真实打包会把这些半成品打进发行包；并且需要内置 Python 运行时下载与签名链。
- 真实低端硬件性能：移动与低端档位是「真实 Chromium 视口 + CPU ×4 降速」，不等同真机或对应硬件档位实测。
- Android 端：无真机，固定标记「未验证」，不用浏览器模拟冒充。

验收/复测命令：

```powershell
pnpm build:web   # 记录 dist/assets 视觉 chunk 尺寸

# 起一个真实 guest 后端（独立数据目录，避免污染本机数据）
$env:PORT = '3199'; $env:YZ_HOST = '127.0.0.1'; $env:DATA_DIR = Join-Path $env:TEMP 'yz-acceptance-data'
node --import tsx apps/server/src/index.ts

# 另一个终端：真实 Chromium 四档验收（报告写入 artifacts/visual-device-acceptance/）
node scripts/visual-device-acceptance.mjs --api=http://127.0.0.1:3199
```

## 全局约束

- 所有 Codex 提交备注使用中文。
- 提交拆分，不要做一个大混合提交。
- 只跑定向测试和对应构建，不跑全量测试。
- 保持白名单 ID，不允许模式包执行脚本。
- 不回退排序/节奏知识游戏、五次尝试、groundTruth 证据链相关提交。
- 学习模式必须保持“一次只显示一个学习步骤”；路线和课程列表属于总览层。
