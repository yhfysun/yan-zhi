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

## 开发启动（本机多智能体共享，强制规范）

- **任何智能体在启动 / 停止 dev 实例（`dev:desktop` / `dev:web` / `dev:server`）之前，MUST 先读 `docs/开发启动规范.md` 并遵守之。** 这是跨智能体的绑定性规范，不是建议。
- 要点（详见规范）：本机同一时刻只跑一套完整栈（`dev.mjs` 会抢端口/杀桌面进程，双开=互杀重启）；dev 与安装版共用 `%APPDATA%/yan-zhi/server-data/data.db`，但**端口必须错开：正式 `3001` / dev `3002`**，dev Electron userData 独立为 `yan-zhi-dev`；同一 `data.db` 仍禁止多后端并发抢库；鉴权走 `YZ_AUTH_MODE=multi`（勿改回 guest、勿用 `bin/dev-desktop.bat`）；登录账号 `yanZhiPower`（密码见 gitignored `.env.local`）；测完杀干净进程、不留残留。
- `bin/dev.mjs` 已加**实例锁**做机械强制：检测到存活的同实例持有者会拒绝启动而非静默抢占；确需抢占用 `--force` / `YZ_DEV_FORCE=1`。
