# 随手记（personal-ledger）

对话式 + 离线个人记账插件。**核心账本零大模型、零联网、零额外费用**——断网也能记、也能看报表，正面接住「离线可用、完全免费」的诉求；对话/识图只是联网时的加分项，随时可退回本地。

## 设计红线（对齐插件进化手册）

- **不碰主库**：一切持久化走 `ctx.storage`（宿主按插件 id 隔离的 KV），不建主库表。
- **零 npm 依赖**：只用 node 内置 + 相对 import（`../shared/*.js`）。因为可选插件是**原样拷进 builtin**、不走 esbuild 打包，运行期靠目录上溯解析——任何 bare import 都会在移动端/打包态解析失败。
- **报表离线**：面板图表用**纯内联 SVG** 自绘，不依赖宿主 echarts 实例（插件 HTML 是独立文档，跨窗口复用宿主单例不可靠，且 SVG 天然离线、可打印）。
- **权限最小**：`permissions: []`。记账内核只用 `ctx.storage` / `registerTool` / `registerBackendRoute`，不碰 fs/db/shell（`permissions.ts` 只门控这三个）。识图自动记若将来要接多模态，再按需加 `llm`，且**绝不写进离线免费承诺**。

## 分层

| 层 | 能力 | 是否需模型 | 是否进「离线免费」承诺 |
|---|---|---|---|
| L0 本地内核 | 手录表单 + `parse.js` 本地规则解析 + SVG 报表 + `ctx.storage` | 否 | ✅ 硬保证 |
| L1 对话增强 | 宿主 agent 调 `ledger_*` 工具，自然语言记一笔/查账 | 是 | ❌ 联网加分，断网退回 L0 |
| L2 识图自动记 | 支付截图/扣款通知→待确认一笔 | 是（且需多模态） | ❌ 加分；`/pending` 通道与工具已就位，取图入口随宿主多模态开放 |

## 测试

```
node --test plugins/optional/personal-ledger/shared/model.test.mjs \
            plugins/optional/personal-ledger/shared/parse.test.mjs \
            plugins/optional/personal-ledger/backend/routes.test.mjs \
            plugins/optional/personal-ledger/backend/tools.test.mjs \
            plugins/optional/personal-ledger/frontend/wiring.test.mjs
```
共 88 例，含三条守门：
- **★ 断网红线**：不调模型记 3 笔 → 出报表 → 模拟重开（复用同一 storage、`deactivate` 清内存态）记录仍在。
- **零联网/零模型静态断言**：源码里出现 `fetch(`、`node:http`、`fs`、`runReadContract` 即红。
- **manifest 守门**：权限必须在 `VALID_PERMS` 白名单内、窗口 entry 指向真实存在的 html（防 `validateManifest` 抛错拖垮整个插件系统）。

## 数据模型（存 `ctx.storage`）

金额一律以**整数「分」**持久化（`cents`），避免浮点误差；对外（工具/HTTP）才换算成「元」。
分两个键，记一笔只重写 `records`，不会因账本变大而每次全量重写配置：

- `records`：`[{ id, type, cents, currency, category, account, toAccount?, note, tags, ts, day, month, source, createdAt, deleted }]`
- `meta`：`{ schema, categories:[{name,kind,color,keywords[]}], accounts:[{name,kind,initial}], budgets:{分类:每月预算元}, settings:{budgetWarn,staleDays,monthlyReview,currency}, remindLog[] }`
- `rev`：状态版本号（面板轮询做最终一致）
- `pending`：识图/通知的待确认候选（确认后才进 `records`）

`day`/`month` 用**本地日历**而非 UTC 冗余存在每条记录上——账本按用户的“今天”分界，跨时区不能错一天。

## 目录

```
manifest.json  package.json  README.md
shared/    model.js  model.test.mjs   parse.js  parse.test.mjs
backend/   index.js  routes.test.mjs  tools.test.mjs
frontend/  panel.html panel.mjs  charts.js  settings.html settings.mjs  wiring.test.mjs
```

HTTP 面（挂在 `/api/plugin/personal-ledger`）：
`/state` `/records`(增删改查/restore/purge/bulk) `/parse` `/report` `/balances` `/budgets` `/categories` `/accounts` `/settings`
`/export.csv` `/export.json` `/import` `/reminders/scan` `/reminders/drain` `/pending`(confirm/discard) `/reset` `/health`

模型工具面（`ledger_*`）：`add` `list` `query` `report` `update` `delete` `restore`——与面板共用同一套领域函数，口径不分叉（有测试钉住）。

## 移动端 / 打包

安卓分支（dev0.1-mobile）对运行时 `.yzp` 安装一刀切禁（`plugins.ts:129-137`）。本插件是 `plugins/optional/*`，由打包链按选择集**原样拷进 `apps/server/plugins/builtin/personal-ledger/`** 即可随包进安卓，不依赖运行时安装门禁（`node scripts/lib/optional-plugins.cjs` 的 `loadOptionalPlugins` 已能扫到，打包点名 `--plugins=personal-ledger`）。不使用任何桌面独占权限，`placement:normal` 在移动端退化为路由页面板。

桌面入口来自 `contributes.windows[panel].menu = true`。**没有**加 `contributes.sidebar` 聊天顶栏项：侧栏项要求一个真实存在的前端 SPA 路由 + Vue 组件（见 `android-mirror` / `cicd-pipeline` 的用法），而可选插件不走 esbuild、没有可注册的组件；硬塞一个不存在的路由只会得到一个点了就 fallback 的死入口。等手册 §3 的 baked-table/mode-pluginization 打通后再补带文字的顶栏入口。
