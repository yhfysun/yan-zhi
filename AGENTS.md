# Repository Instructions

## 发布与版本（用户授权 + 分支版本一致，强制规范）

- **任何智能体在新建/切换/合并/删除分支、修改版本号、创建标签、提交、推送、打包、部署、修改线上数据或执行回滚之前，MUST 先读 `docs/发布与版本规范.md`，并向用户说明具体动作和影响范围，获得用户明确同意后再执行。**
- 只读检查可以直接做；没有得到当前动作的明确授权时必须停下询问，不能拿上一次发布或另一个智能体的同意代替。
- 版本分支必须与代码版本完全一致：`v0.1.0` 分支只能使用 `0.1.0`，`v0.1.1` 分支只能使用 `0.1.1`。禁止在 `v0.1.0` 上自动升成 `0.1.9`，也禁止按单个修复或单个智能体自动递增版本。
- `fix/*`、`feat/*` 开发分支不得自行改发布版本；新版本必须先获得用户对“新分支名 + 新版本号”的批准，再新建 `vX.Y.Z` 分支统一设置版本。
- 打包、服务器发布、Web/设计发布、桌面三渠道更新、提交、标签、推送是彼此独立的授权步骤，必须分别请示。

## Learning UI

- Immersive learning is a product requirement for every learning subject.
- Separate browsing/navigation from studying: route maps and course lists belong to the overview layer.
- When a learner opens a knowledge point, show only the current lesson step and the minimum navigation needed to move or exit.
- Do not use inline accordions or expandable module rows as the primary learning experience.
- Apply this requirement to all learning modes over time, but do not refactor subjects outside the scope of the current request.
- Read `docs/学习模式设计准则.md` before changing learning-mode UI.

## 任务与目录模式隔离（强制规范）

- **任何智能体修改任务列表、目录树、空间归属、归档/回收站计数、会话搜索或“新建任务”落点前，MUST 先读 `docs/任务与目录模式隔离规范.md`。**
- 任务、目录默认只属于创建它的主模式；只有显式写入 `modes` 才允许跨模式。旧数据缺少 `mode/modes` 时统一按 `office` 处理。
- 每个模式的任务列表都必须使用统一纯函数 `packages/ui/src/utils/task-mode-visibility.ts`，不得在页面里另写 `mode === ...` 或 `modes.includes(...)`；目录必须按“目录 → 子目录 → 任务”展示，固定项目筛选时也要包含可见子目录里的任务。
- 任何新增模式或新增任务列表入口，必须同时补齐模式隔离测试；只修共享组件、只改后端查询或只改一个页面都视为未完成。

## CodeGraph 与智造设计生图（强制规范）

- **任何智能体修改 CodeGraph 面板/服务端链路，或智造设计提示词生图/AI 效果图模型选择与错误提示前，MUST 先读 `docs/CodeGraph与智造设计生图稳定性规范.md`。**
- 前端不得吞掉 API 错误，`pendingChanges` 必须按 `added + modified + removed` 判断；CodeGraph 必须提供可交互的调用图谱，同步/建图失败必须显示真实原因。
- 生图模型选项必须反映当前额度是否可用；本机额度、同站占用、上游限频与超时按固定优先级分类，不得为共享额度的同站模型重复发起无效降级，也不得返回占位图或参考图冒充结果。
- 修改这两条链路必须补定向测试，并验证真实只读索引/模型选项数据；缺少错误分支、图谱为空或额度分支测试视为未完成。

## 开发启动（本机多智能体共享，强制规范）

- **任何智能体在启动 / 停止 dev 实例（`dev:desktop` / `dev:web` / `dev:server`）之前，MUST 先读 `docs/开发启动规范.md` 并遵守之。** 这是跨智能体的绑定性规范，不是建议。
- 要点（详见规范）：本机同一时刻只跑一套完整 dev 栈（`dev.mjs` 会抢端口/杀桌面进程，双开=互杀重启）；dev 默认使用独立 `%APPDATA%/yan-zhi-dev/server-data/data.db`、端口 `3002` 和独立 userData，可与正式版 `3001` 同时运行；只有显式设置 `YANZHI_DEV_SHARE_DB=1` 才共享 `%APPDATA%/yan-zhi/server-data/data.db`。共享正式库走**单库多节点**：不再使用 `server-instance.lock` 独占，后端可并行启动，以节点心跳和 SQLite WAL/`busy_timeout` 协调；定时任务调度器必须通过数据库租约选主，任意时刻只允许一个节点执行调度；鉴权走 `YZ_AUTH_MODE=multi`（勿改回 guest、勿用 `bin/dev-desktop.bat`）；登录账号 `yanZhiPower`（密码见 gitignored `.env.local`）；测完杀干净进程、不留残留。
- `bin/dev.mjs` 已加**实例锁**做机械强制：检测到存活的同实例持有者会拒绝启动而非静默抢占；确需抢占用 `--force` / `YZ_DEV_FORCE=1`。
