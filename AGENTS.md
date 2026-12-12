# Repository Instructions

## Learning UI

- Immersive learning is a product requirement for every learning subject.
- Separate browsing/navigation from studying: route maps and course lists belong to the overview layer.
- When a learner opens a knowledge point, show only the current lesson step and the minimum navigation needed to move or exit.
- Do not use inline accordions or expandable module rows as the primary learning experience.
- Apply this requirement to all learning modes over time, but do not refactor subjects outside the scope of the current request.
- Read `docs/学习模式设计准则.md` before changing learning-mode UI.

## 开发启动（本机多智能体共享，强制规范）

- **任何智能体在启动 / 停止 dev 实例（`dev:desktop` / `dev:web` / `dev:server`）之前，MUST 先读 `docs/开发启动规范.md` 并遵守之。** 这是跨智能体的绑定性规范，不是建议。
- 要点（详见规范）：本机同一时刻只跑一套完整栈（`dev.mjs` 会抢端口/杀桌面进程，双开=互杀重启）；dev 与安装版共用同一份 `data.db`，禁止多后端并发抢库；鉴权走 `YZ_AUTH_MODE=multi`（勿改回 guest、勿用 `bin/dev-desktop.bat`）；登录账号 `yanZhiPower`（密码见 gitignored `.env.local`）；测完杀干净进程、不留残留。
- `bin/dev.mjs` 已加**实例锁**做机械强制：检测到存活的同实例持有者会拒绝启动而非静默抢占；确需抢占用 `--force` / `YZ_DEV_FORCE=1`。
