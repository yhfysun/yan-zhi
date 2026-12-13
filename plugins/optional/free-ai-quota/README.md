# 免费额度助手（free-ai-quota，可后装插件）

把「全网官方免费 AI 额度」做成言智内的**省钱信息中台**：经核验的免费 API / 网页应用 / AI 编程工具 / 学生创业算力券目录，支持国内直连·免绑卡·免费 API·人群筛选，并提供一个只读智能体工具 `query_free_quota`，让对话里能直接引用最新免费渠道。

## 当前状态：P0（只读）

- ✅ 渠道数据集（内置种子，25+ 条，字段含官方 URL / 额度规则 / 重置周期 / 人群 / 接入模板 / 避坑 / 核验日期 / 风险）
- ✅ 后端只读 API（挂载于 `/api/plugin/free-ai-quota`）：`GET /stats`、`GET /channels`（筛选：`domestic`/`nocard`/`freeapi`/`kind`/`audience`/`q`）、`GET /channels/:id`（详情含接入模板）
- ✅ 智能体工具 `query_free_quota`（只读，输出不含密钥模板）
- ✅ 桌面「AI 省钱中心」窗口页（`frontend/index.html` + `index.mjs`，`contributes.windows[].menu:true` 出侧栏入口）
- ✅ 持久化走宿主按插件 id 隔离的 `ctx.storage`，**零改主库 / schema / 多智能体热点文件**
- ✅ 自测：`node --test backend/index.test.mjs`（假 ctx，覆盖清单校验/筛选/详情/模板安全/reseed 守卫）

**安全边界（P0）**：`permissions: []`。不声明 fs/shell/db/network/llm；接入模板里密钥一律占位符，绝不含真实 token；reseed 需 `confirmed`。

## 后续路线（对齐方案文档）

- **P1** 一键接入言智模型池：`POST /quote/:id/apply` 写 `platforms / model-pools`（高危，安装期确认；需 `db`/平台权限）
- **P2** 省钱真账：`usage-ledger` 标记免费渠道调用 → 真实「本月已省 ¥X」
- **P3** 官方域名白名单巡检 + 额度重置错峰提醒（`scheduled-tasks` / `notifications`）
- **P4** Web/移动端目录视图（`contributes.sidebar` + `routes`，需前端 bundle 或烘焙视图清单化）

## 安装 / 运行

默认**不随安装包分发**。

- 随包分发：打包时点名 —— `node apps/desktop/scripts/build-plugins.mjs --plugins=free-ai-quota`（可选插件无构建步骤，由打包链原样拷入 `apps/server/plugins/builtin`）。
- 开发期自动装载：把本目录拷入 `apps/server/plugins/installed/free-ai-quota/`，dev 启动器设 `YZ_DEV_AUTOLOAD_PLUGINS=free-ai-quota`（多个逗号分隔，默认含 `desktop-manager`）。
- 线上：「插件管理 → 上传 `.yzp`」（`node scripts/package-plugin.cjs` 打包本目录）。
