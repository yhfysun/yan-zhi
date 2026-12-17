# 游戏工作室 × awesome-gamedev-agent-skills 融入方案（落地记录）

- 日期：2026-12-16（方案）/ 2026-12-17（落地）
- 来源仓库：`gamedev-skills/awesome-gamedev-agent-skills`（Apache-2.0）
- 钉定 commit：`70affc740b0922045f13f673e582c9605b3e7069`
- 状态：**已落地并真库验证**（非纯方案）

## 1. 背景与判断

上游有 79 个 SKILL.md + 一个 router，覆盖 Godot/Unity/Unreal/Roblox/Phaser/Pixi/three.js 等 12 引擎。
我们的游戏工作室是 **自研 Web 路线**（HTML5 + three.js / Canvas 2D），内置模板、vocab-quest、弹幕玩法都走这条。

结论：**不整包搬**。

| 类别 | 处理 |
| --- | --- |
| Godot/Unity/Unreal/Roblox/Bevy/pygame/LÖVE/Defold 等原生引擎专项（~48） | **不移植**——构建与验收链路不驱动那些工具链，搬进来纯占 context、误导模型 |
| Web 引擎：three.js×3、Phaser、Pixi | three.js 三个直接对口；其余按贴合度取 |
| 跨引擎方法论 disciplines（13） | **最值钱**，引擎无关：game-loop / game-ai / procedural-gen / save-systems / dialogue / audio-design / shader / physics / level-design / input / game-feel / game-ui-ux / camera / perf |
| 玩法模板 genres | 取贴合 Web 的 platformer/roguelike/rpg/puzzle/塔防/卡牌/视觉小说/FPS/生存 |
| workflows | game-docs / prototype-fast / web-playtest 等；Steam/itch 发布流程不取（依赖本机 steamcmd/butler，我们没挂） |

最终精选 **32 条**（按 six-agent 角色分组）。

## 2. 为什么几乎零改造

我们有一套原生吃 Agent Skills 标准的加载器（`services/project-skills.ts` / DB 内置 skill 链路）：扫 `<名>/SKILL.md`，读 frontmatter（name/description/triggers），命中 triggers 才截断注入正文，子目录 `references/*.md` 不注入、让模型按需 `file_read`。与上游结构完全对齐——**上游 router 不用搬**，triggers + 注入 + 上限本身就是轻量路由。

第三方技能语料沿用仓库已验证范式（同 jianying）：

```
scripts/sync-gamedev-skills-seed.cjs
  → apps/server/src/skills/gamedev-skills.generated.ts   (GAMEDEV_SKILL_SEEDS + GAMEDEV_SKILLS_CATALOG_MD)
  → db.ts builtinSkillDefaults 并入 + SKILL_BODY_REFRESH_IDS 白名单
  → 运行时落盘 references/*.md 供按需 file_read
  → plugins/game-studio/seed.ts 按角色挂 skill_ids
```

生成器把上游钉死的引擎版本名 / 其它引擎 API 一律中性化，并加一句收口：「本工程是 Web 路线，其余引擎节点名/API 只取原则、用 Web 等价实现」。

## 3. 关键 bug：内置技能「假生效」（is_public）

新增 32 条起初停在 `user_id='guest' + is_public=0`。而提示词注入查的是
`WHERE id = ? AND (user_id = ? OR user_id IS NULL OR is_public = 1)`——真实登录用户**三条全不匹配**：
库里有权、岗位也挂上了、UI 可见，但系统提示词里一条都不会出现。单测用 guest 跑，**假绿**。

根因与历史 `skill_video_long_take` / `skill_ygeo_modeling` / `skill_antialgorithm` / `skill_ui_state_coverage` 同一个坑。

修复（`db.ts` 批量种子路径）：INSERT/UPDATE 一律 `is_public=1`（内置技能属所有用户，同内置 agent 语义）。
另对齐 `routes/conversations.ts` 上下文分段估算查询（补 `OR is_public=1`），否则面板 Skill 段显示 0、与实际生效对不上。

真库证据：重启后端跑新种子后，真实用户注入命中 **32/32**，连那 4 条历史失效技能一并修好。

## 4. P1：catalog 接进工程脚手架

生成物额外导出 `GAMEDEV_SKILLS_CATALOG_MD`（按 category 分组，只列 name/触发词/何时用，不含正文，236KB 全量不进插件包）。
`plugins/game-studio/scaffold.ts` 新建工程（Canvas2D 与 Godot2D）落 `design/skills.md`，让六个岗位在工程里一眼看到「这类问题该用哪条方法论」。

## 5. P2：素材台账纪律（create-game-assets 真正值得补的缺口）

先核实现状：**素材 manifest + 来源/许可 + Credits + 发布审计本就存在**——
- `design/assets.csv`（工程内台账，Agent 唯一的登记面）
- DB `game_asset` 表 + `listGameAssetsMissingProvenance`（导出闸门 `game-export-service.ts` 强制拦无许可素材）

所以 P2 不是重造台账，而是补上游点名、我们缺失的两项纪律：

1. **Steam AI 披露**：`game_asset` 加 `ai_generated`/`ai_disclosure` 列（ALTER 迁移），
   `design/assets.csv` 加 `ai_generated,disclosed,transparent` 列。AI 素材未披露 → 静态校验 `ASSET_AI_UNDISCLOSED`（error）拦下，导出随之失败；CREDITS.md 单列「AI 生成素材披露」。DB 侧 `listGameAssetsMissingAiDisclosure` 同步拦。
2. **假透明 QA**：校验器读 PNG IHDR 色彩类型，台账标 `transparent` 但图无 alpha 通道 → `ASSET_FAKE_TRANSPARENCY`（error），抓出生成图把棋盘格背景烤进像素。
3. **孤儿素材**：`assets/` 下素材既没进 `design/assets.csv`、也没进 DB 素材库 → `ASSET_UNREGISTERED`（warning，提醒不拦硬门）。
   - ★ 修过一个自相矛盾的假告警：`capture_cover` 把封面写进 DB `game_asset`、从不写 CSV，若孤儿校验只看 CSV，**每个做过封面的正常工程都会平白报 ASSET_UNREGISTERED**。故孤儿判定接受「CSV ∪ DB game_asset」两套登记面任一即算已登记（`checkAssetsLedger` 传 `dbRegisteredPaths`）。

统一落点：`services/game-assets-ledger.ts`（`parseAssetsCsv` / `pngHasAlpha` / `checkAssetsLedger`），被静态校验器复用，从而**导出闸门自动继承**（校验不过 → 不通过 → 导出拒绝）。美术/UI 与 QA 岗位提示补上对应纪律。

> 上游 `scripts/*.py`（asset_report 等）**不移植**：我们没跑 Python 的旁路，且验收本就用更强的六道闸门 + ground truth + arena，不拿人工 checklist 降级。

## 6. 许可与维护

Apache-2.0，保留署名 + NOTICE + 商标说明，登记来源 commit `70affc74`（见 `build/game-studio/NOTICE.md §5`）。
`.gitignore` 排除上游克隆 `build/game-studio/gamedev-skills-source/`；生成物入库。
改精选集或上游版本后重跑 `node scripts/sync-gamedev-skills-seed.cjs`，一致性由 `gamedev-skills.test.ts` 守。

## 7. 验证

- `tsc --noEmit`（server，含 shared 类型改动）干净。
- `game-validator.test.ts` 12 绿（含假透明 / 真透明不误报 / 未登记 / AI 未披露拦下+已披露放行 5 新例）。
- `gamedev-skills.test.ts` 14 绿（含 catalog 落盘 2 新例、非 guest 真实用户端到端注入）。
- `game-studio-preview.test.ts` 9 绿（脚手架加 skills.md 无回归）。
- 真库：真实用户注入 32/32；新工程落 design/skills.md 与扩列 assets.csv。

## 8. 引擎扩容（2026-12-17 追加，回应「全部都要」）

核实更正：我们**早就有**外部引擎/发布的框架——`GameRuntimeKind` 含 `external-godot/unity/unreal/cocos`；工具链检测、官方 CLI 构建（`game_target_build`）、Steam/微信/支付宝上传（`game_target_upload`、`game_platform_*`）已在 `game-release-adapter` / 各 service 里。缺口是「内容 + 脚手架 + 静态预检」，按 A 方案补齐：

- **#2 引擎脚手架**：新增 `createBlankUnityScaffold` / `createBlankUnrealScaffold` / `createBlankCocosScaffold`（与 Godot 同构：可被官方编辑器打开的最小骨架 + `design/<engine>-setup.md` 打开/构建说明）。`game_project_create` 与 `POST /projects` 已分发 `canvas/godot/unity/unreal/cocos`。**实跑构建/打开仍需本机装对应编辑器**（`game_toolchain_detect` 会如实反馈未检出）。
- **#4 全量技能（A 按需参考，零污染）**：生成器新增 `gamedev-engine-skills.generated.ts`（godot16/unity9/unreal6，294KB），**故意不进 `builtinSkillDefaults`、不挂 `agent.skill_ids`**。`scaffold.ts` 仅在工程引擎匹配时把对应整篇 `SKILL.md` 落进 `design/gamedev-skills/` 供 `file_read`，并把本引擎清单追加到 `design/skills.md`。实测：Web 工程 0 条引擎专项、Unity 工程才见 unity 专项、skill 表里 godot/unity 专项=0。
- **#1 素材体检（升级版）**：`game-assets-ledger.ts` 的 `analyzePng` 从零依赖 PNG IHDR 升级为**像素级**（内置 `zlib` 解 IDAT + 反滤波），可判上游最狠那条「RGBA 但每像素全不透明＝背景被烤进像素」。修掉了 ESM 下 `require('node:zlib')` 会静默失效的坑（改静态 `import { inflateSync }`）。
- **#3 Steam 上传预检**：新增 `steam-build-check.ts` 的 `checkSteamBuildVdf`（移植 `check_steam_build.py` 静态核心：appid/depot 数值、depot 去重/存在、DepotID 一致、ContentRoot/FileMapping），接进 `game-release-adapter` 上传前——配置面有错直接拦下并记日志，不白跑 steamcmd。上游 996 行的通配符枚举/大小写审计依赖真实目录、我们自生成正确 vdf，故未移植。

## 9. 过程中揪出的真 bug
- 生成器里我新增的 `readFrontmatter` 与脚本原有同名函数冲突（函数声明提升后覆盖），导致 `stripFrontmatter` 失效、全文参考没剥 frontmatter。一致性测试当场抓出，改名 `parseFmFields` 修复。这正是保留「生成物与真相源逐字一致」回读校验的价值。

## 10. 验证（本轮）
- `tsc --noEmit` 干净。
- 测试累计：`game-validator` 15、`gamedev-skills` 18（含 canvas 零污染 / Unity / Godot 互不串 / Unreal）、`steam-build-check` 7、以及 routes/tools/adapter/export/verify/store/templates/preview/external-engine 批次，全绿。
- 插件重建（含引擎脚手架 + 内联引擎专项）；后端干净重启。
- 真库：注入 32/32、`game_asset` AI 列在、skill 表引擎专项 0（零污染）。

## 11. 对外接口对接补全（2026-12-17）
- `steam-build-check` 此前只是上传链路内部函数；按「有接口就对接到可调用入口」补成 **Agent 工具 `game_steam_build_check`**（只读，扫描/指定工程内 app_build.vdf 跑同一套校验），并挂到发布岗 `a_builtin_game_release` 工具面（工具数 24）。工具面测试计数 28→29 同步更新。
- 发布岗 prompt 增补「缺账号/凭据/工具链时逐条列『需要你在哪里填什么』并引导用 game_target_configure / 连接中心补全，绝不臆造凭据」。
- 平台链本就对接了文档化面：`game_platform_connection_*`（browser-session/official-cli/manual 三种 auth）、`game_target_*`、`game_project_build/upload`，均挂发布岗。
- 重启教训：反复重启曾残留旧后端实例占 3001，导致「改了看似没生效」；彻底清场起单实例后活库全部一致（steam_check 工具/引导话术/注入 32/32/引擎专项 0/AI 列）。

## 12. 素材台账接口对接 + 工具面白名单对账（2026-12-17 补）

§11 那轮仍然漏了两类「有接口没接上」，这轮补齐：

1. **DB 侧 AI 披露审计是死代码**。P2a 加了 `listGameAssetsMissingAiDisclosure` 并接进导出闸门，但**没有任何 Agent 入口能写 `ai_generated`/`ai_disclosure`**——`registerGameAsset` 只被 `captureCover` 调用且不传 AI 字段 → 审计永远返回空 → 闸门形同虚设。补两个工具：
   - `game_asset_register`：写 DB 素材台账（source/license/author/modifications + `aiGenerated`/`aiDisclosure`）。硬约束：path 必须是工程内真实存在的文件；`aiGenerated=true` 必须同时给 `aiDisclosure`，否则拒绝并说明要填什么。
   - `game_asset_audit`：**与发布闸门完全同口径**的只读自查（复用 `checkAssetsLedger` + 三个 DB 审计函数），返回缺来源 / AI 未披露 / 孤儿素材 / 假透明。口径不一致会出现「自查通过、发布被拦」，比不拦更糟。
2. **`builtin_tool_ids` 是白名单，新工具不列进去岗位就看不见**。按 §11 同类思路做双向对账并固化成测试（`gamedev-skills.test.ts` 「岗位工具面白名单对账」）：seed 绑的每个 id 必须已注册（拼错 id＝调不到），注册的每个工具必须至少被一个岗位绑（没人绑＝死接口）。当前 31 ↔ 31，两个方向都空。
3. **制作人也该能答「能不能发 Steam」**：`game_steam_build_check` 原先只挂发布岗，而用户常直接问制作人。已并入 `GAME_PROJECT_TOOL_IDS`。
   - 踩坑记录：这次插入 `gameTool('game_target_upload'),` 时，2 空格缩进的 oldString 同时是 6 空格行的子串，编辑落到了发布岗数组（造成重复项），而 `GAME_PROJECT_TOOL_IDS` 没改到。**按数组名 + 上下文锚点改，改完用脚本核对每个数组的元素数与重复项**，别只信「Edit applied successfully」。
4. 岗位接线（真库核对，非单测）：制作人 = register + audit + steam_check；美术与 UI = register + audit；QA = audit；发布 = audit + steam_check。
5. prompt 与校验码对齐：美术岗明确「两套登记面都要落 + 用 game_asset_register 写 DB」；QA/发布岗明确「先跑 game_asset_audit」。另做了一次「prompt 提到的 game_* 工具名是否都已注册」的反向核对，结果为空集。
6. UI 面确认无缺口：`GameReleaseCenter.vue` 已接 `/platform/connections`（连接、断开、资源同步、auto_configure），账号录入入口本就存在，引导话术有落地处；游戏工作室没有独立的 DB 素材面板，AI 披露经 CREDITS.md + 审计工具呈现。
7. 验证：`tsc --noEmit` 干净；`game-studio-tools` 6 绿（工具数 29→31，含新素材用例：空路径拒绝 / AI 无披露拒绝 / 完整登记后审计无缺项）、`gamedev-skills` 22 绿、`game-validator` 15、`steam-build-check` 7、`game-studio-plugin` 3。插件重建 + 干净重启后活库复查：注入 32/32、AI 列在、引擎专项 0、岗位绑定如上。
8. **自己写出来的假生效**：`game_asset_register` 最初给缺省的 source/license/author 填了占位值「未说明」。而 `listGameAssetsMissingProvenance` 判的是真值（`!a.provenance.source`）——占位串是 truthy，于是「登记了但什么信息都没给」的素材会被审计当成合规放行，AI 披露同样形同虚设。已改为留空即存空值，并加断言：只登记路径不填来源 → 仍必须出现在 `missingProvenance` 里。教训同 §3：**接了写入口不等于接对了口径**，凡是「闸门读自己的字段」，都要用一条「空值必须被拦」的用例去证。


