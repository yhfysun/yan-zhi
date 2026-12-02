# 方案：游戏工作室编辑器内嵌 AI 对话面板（2026-12-02）

## 一、目标

用户反馈："应该是能看到文件列表，文件然后还有个对话的入口？预览也要都在一屏？"

把 `GameProjectEditor` 从「文件树 | 代码 | 预览」三栏，扩为「文件树 | 代码 | 预览 | AI 对话」四栏一屏共存；顶栏「让 AI 改」从切走式改为面板显隐开关。

## 二、现状（基于实际源码）

- `packages/ui/src/views/GameProjectEditor.vue:25-150`：浮层 `Teleport to="body"`；`bodyGridStyle`（279-281 行）是 5 列 grid：`tree | 5px | editor | 5px | preview`，`treeWidth` 200（150–440），`previewWidth` 380（300–720）。
- 同文件 `askAi()`（314-322 行）：`dirty` 拦截 → `setLead('game-studio','ai')` → `props.onClose()`，即关浮层回项目中心，这就是"切走式"的来源。
- `packages/ui/src/views/CodeWorkbench.vue:158-189`：lead=ai 形态已实现「编辑器 + 对话」一屏（`ChatMessageList` + `ChatInputArea`）；对话栏宽度变量 `--code-chat-w` 默认 420px（1027 行），拖拽条 `.rs-handle`（1013-1023 行）。
- `apps/server/src/plugins/game-studio/seed.ts:58-70`：builtin scene `key='game-studio'` 已绑定 `agentId='a_builtin_game_designer'`（游戏制作人）。会话按 mode 隔离，game-studio 在白名单内。

## 三、实施方案

### 1. 布局与交互

- `bodyGridStyle` 由 5 列扩为 7 列：`tree | 5px | editor | 5px | preview | 5px | aiChat`。
- 新增 `chatWidth = ref(380)`，范围 300–560；复用现有 `startResize`，加 `chat` 分支（delta 取负：`startWidth - delta`）。三根分隔条共用同一套 pointer 事件，不另写拖拽实现。
- 新增 `chatOpen = ref(false)`，默认收起（保留现有三栏手感）；顶栏「让 AI 改」点击切换展开/收起，展开时按钮为激活态。收起时 grid 回到 5 列，AI 面板用 `v-show` 保活（草稿 / 滚动位置不丢，与 `CodeWorkbench` 一致）。
- 对话面板结构照 `CodeWorkbench` 的 `.cp-chat`：头部（会话标题 + 新建任务）→ `ChatMessageList`（flex:1，min-height:0）→ `ChatInputArea`。样式用主题 token，不硬编码颜色。
- 浮层仍是 `Teleport to="body"`，不改动 `yz-game-editor-open` / inert 隔离逻辑。

### 2. 会话与智能体

- 内嵌组件直接复用全局 `ChatMessageList` / `ChatInputArea`（Teleport 保留 Vue 上下文，pinia 正常注入）。打开浮层时确认 `activeMode === 'game-studio'`，不是则切过去；不新建 mode 会话。
- 游戏制作人由现有 builtin scene 机制保证：会话 `mode=game-studio` → 后端注入 `a_builtin_game_designer`。**不新增 agent 绑定代码**。
- 【本次不做】工程上下文注入（当前 `projectId` / `revision` / 激活文件）：现有惯例是「前端下发薄 id → 后端回查拼 system prompt」（参 `opsContext`），会动到服务端与提示词。本次先让 AI 用 `game_project_list` / `game_project_get` 工具自己取工程；确实需要再单独立项。

### 3. 脏状态

- `askAi()` 的 dirty 拦截原样保留：未保存先提示，不展开面板、不关浮层。
- 保存 / 切文件 / 关闭浮层行为不变；面板展开时编辑器继续可用，不锁输入。

### 4. 影响范围

- 改：`packages/ui/src/views/GameProjectEditor.vue`（模板 / script / style 三处）。
- 增：`packages/ui/src/views/GameProjectEditor.ai-panel.test.ts`（正式组件测试）。
- 不改服务端、不改插件资源 → **不需要重建内置插件**，也不需要改后端配置。

## 四、测试计划（正式测试类，非临时脚本）

参考 `packages/ui/src/views/LearningV2.mount.test.ts` 的挂载写法，覆盖：

1. 默认不渲染 AI 面板，grid 为 5 列；
2. 点「让 AI 改」→ 面板出现、grid 为 7 列、`onClose` **未被调用**（不再是切走式）；
3. 当前文件 dirty 时点按钮 → 仅警告，面板不展开、浮层不关闭；
4. 再点按钮 → 面板收起，编辑内容不变；
5. AI 栏分隔条拖拽边界：300–560px。

真机回归：桌面端 dev 打开「霓虹漂移 Remix」→ 四栏共存、预览仍可玩、AI 面板可发消息且由游戏制作人回复、三层 CSP 无回归。

## 五、风险分级

| 风险 | 等级 | 兜底 |
| --- | --- | --- |
| 聊天组件与浮层样式冲突（高度 / 滚动） | medium | 容器显式 `flex + min-height:0`；真机截图确认 |
| 会话 mode 不一致导致显示别的场景会话 | medium | 打开时校验 `activeMode='game-studio'`，测试钉住 |
| 四栏挤压导致预览过小 | medium | 最小宽度约束（树 150 / 预览 300 / 对话 300）；窄屏允许横向滚动 |
| AI 面板遮挡 QA 证据区 | low | QA 区在预览栏内纵向排布，宽度不变 |

## 六、验收清单

- [ ] 文件树 / 代码 / 预览 / 对话四栏一屏，各自可拖拽调宽
- [ ] 「让 AI 改」不再关闭浮层、不切走布局
- [ ] 未保存修改拦截仍在
- [ ] AI 面板会话为 game-studio 场景（游戏制作人）
- [ ] 预览仍可玩、CSP 无回归
- [ ] 组件测试全部通过

## 七、实施中用户现场追加（已并入实现）

- **多文件 tab**：编辑器上方增加文件标签栏，打开过的文件各自保留独立内容/脏状态，切 tab 不丢未保存修改；关闭 tab 不影响其他文件。顶栏 rev 标记与保存/QA/导出/关闭/AI 入口的拦截统一改为「任一打开的文件有改动」。
- **每一栏可独立折叠展开**：顶栏增加「文件 / 代码 / 预览 / AI」四个开关，grid 按可见栏动态拼列（隐藏栏 `display:none` 不占列），分隔条按相邻可见栏条件渲染；折叠后由顶栏开关恢复。
- **场景修正**：打开 AI 面板时若当前选中的会话不属于 game-studio，退回草稿态；草稿态所选智能体切为游戏制作人（不持久化，避免污染其他模式）。
- 实测：组件测试 9/9 通过；桌面端真机两 tab、折叠/展开、AI 栏显示「游戏制作人」均确认。
