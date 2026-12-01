# ADR-0002: 游戏工作室采用自研为主 + Apache-2.0 合规移植

## Status

Accepted

## Date

2026-12-01

## Context

游戏工作室（mode key：`game-studio`）此前以"受控 sidecar"方式嵌套第三方 OpenGame 应用：
Pro 安装包整体携带 OpenGame 仓库快照（`apps/desktop/resources/game-studio/runtime/`），
服务端 spawn 子进程并桥接其 12 个 MCP 工具。该形态存在三类问题：

- 产品层面：核心体验运行在第三方应用的 UI/进程里，无法深度整合，也无法保证完整可用；
- 工程层面：运行时体积大、随包维护成本高、升级受制于上游；
- 边界层面：与"AI 代玩"的定位虽已隔离，但"游戏工作室"实际是外链而非言智功能。

同时，自研完整游戏工作台的 QA 管线（validate/simulate/playtest/封面/预告片）工作量巨大。
OpenGame 以 Apache-2.0 发行，法律上允许复制、修改和商用，条件是保留版权与许可声明、注明修改；
其仓库内还附带许可明确的第三方资产（Three.js MIT、GameFactory-3A Apache-2.0、KayKit CC0、
Higgsfield 手册 MIT、Hyperframes Apache-2.0）。另有 250 个"社区展示"条目是第三方创作者作品，
OpenGame 自身声明不复制、版权归创作者。

用户决策（2026-12-01）：不嵌套别人的应用；但允许下载其源码与素材作为参考和合规复用。

## Decision

1. **不嵌套第三方应用**：不内置、不随包、不运行时启动 OpenGame 或其他完整游戏工作台。
   sidecar 编排层（`plugins/game-studio/runtime.ts`、`mcp.ts`）、运行时打包条目与
   `game-studio:prepare/verify` 脚本全部移除。
2. **允许 Apache-2.0 合规移植**：将 OpenGame 的源码实现移植进言智代码库作为自有实现，
   条件：保留版权与许可声明（NOTICE）、注明修改；每次引入记录 `source/license/author`。
3. **资产许可逐项审计**：仅复用仓库内附带明确许可的资产；社区展示条目（仅元数据、无源码）
   的代码、封面与素材一律禁止复用，只作灵感对标。
4. **参考副本定位**：`build/game-studio/git-source/`（commit ef39c566）保留为移植参考，
   属调研资料，不进任何发行包，打包配置不得引用。
5. **自研范围**：领域模型/版本服务、预览运行器、Studio 沉浸 UI、与
   background-jobs 及智能体工具体系的对接按 `tasks/game-studio-self-developed/plan.md` 推进。

## Consequences

- Pro 安装包体积显著下降；打包链不再依赖运行时准备步骤。
- QA 管线与模板库以移植为起点，首版可用时间大幅提前。
- 后续引入任何 OpenGame 派生代码时，必须同步更新 NOTICE 与模板许可元数据，
  否则模板注册测试应拒绝。
