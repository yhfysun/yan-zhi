# NOTICE — 第三方代码与素材来源登记

本目录登记游戏工作室自研过程中引入的第三方派生代码与资产。
规则（ADR-0002）：允许按 Apache-2.0 等许可移植；每次引入必须在此登记；
社区展示条目（无源码的链接型模板）禁止复制任何内容。

## 1. 参考源码库（仅调研，不进发行包）

| 项目 | 来源 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- | --- |
| OpenGame | https://github.com/nexu-io/opengame | commit ef39c566145004f53c7d2c0d407d59f562cd9827 | Apache-2.0 | 移植参考：QA 管线（validate/simulate/playtest/封面/预告片）、Game-as-Code 工程结构、模板包规范 |

路径：`build/game-studio/git-source/`。该目录仅供阅读与移植，**任何打包配置不得引用**。

## 2. 上游自带资产（移植模板时随模板登记）

| 项目 | 许可证 | 位置（参考库内） | 说明 |
| --- | --- | --- | --- |
| Three.js | MIT | templates/game-kits/vendor/LICENSE-three.txt | 3D 渲染引擎 |
| GameFactory-3A 套件（VfxKit/CollisionProbe/GameFeel/VisualKit） | Apache-2.0 | templates/game-kits/vendor/ | 3D 运行时套件，pinned 889fcac |
| KayKit Adventurers Character Pack | CC0 | templates/game-kits/characters/ | 离线 3D 角色 |
| Higgsfield 游戏工程手册 | MIT | skills/openmotion-game/（含 PROVENANCE.md） | 18 本工程手册 |
| Hyperframes 预告片合成引擎 | Apache-2.0 | studio/LICENSE | 自动试玩录制与 MP4 渲染 |

### 2026-12-16 增补的 OpenGame 模板

以下模板均来自同一 pinned 参考库 `nexu-io/opengame`（commit `ef39c566145004f53c7d2c0d407d59f562cd9827`，Apache-2.0），
均为仓库内**带完整源码**的模板，由 `apps/server/scripts/port-opengame-templates.ts` 移植；
其中 `slime-swell` / `sky-runner` / `pin-rescue` 的 `assets/*.webp` 通过 GitHub LFS media 端点还原为真实素材（非指针文本）。

| 模板 slug | 中文名 | 形态 |
| --- | --- | --- |
| `slime-swell` | 史莱姆膨胀城 | 竖屏 2D 吞噬成长 |
| `sky-runner` | 霓虹天际跑者 | 竖屏 2D 跑酷 |
| `pin-rescue` | 熔金拔针 | 竖屏 2D 物理解谜 |
| `fruit-gym` | 水果健身房 | 竖屏 2D 模拟经营 |
| `tidebreaker` | 破潮者 | 横屏 3D 快艇闯关 |
| `jingyang-ridge` | 景阳冈 | 横屏水墨动作 |
| `merge-bakery` | 合成小烘焙 | 竖屏 2D 合成经营 |
| `tilt-temple` | 倾斜神庙 | 竖屏 3D 倾斜迷宫 |
| `castle-crush` | 弹弓攻城 | 竖屏 2D 弹弓物理 |
| `periscope-depth` | 潜望深渊 | 横屏 2D 潜望镜海战 |

## 3. 禁止清单

- OpenGame `templates/games/` 中**无源码**的社区展示条目（约 250 个，仅 game.json + cover.webp）：
  其封面与元数据指向第三方创作者作品，禁止复制代码、封面、素材或文案。
- 任何未在本文件登记的第三方代码/素材进入发行包。

## 4. 模板许可元数据规范

自研模板包（阶段 4 起实现）的每个模板必须携带：

```jsonc
{
  "provenance": {
    "source": "opengame@ef39c56:templates/games/<id>",  // 移植来源；原创填 "original"
    "license": "Apache-2.0",                             // 模板整体许可
    "author": "nexu-io / 言智原创",                       // 原作者
    "modifications": "2026-12-01 言智适配：接入宿主测试钩子", // 修改说明
    "assets": [ { "path": "assets/xxx.png", "source": "...", "license": "CC0" } ]
  }
}
```

缺少 `provenance` 的模板在注册时拒绝（Task 0.2 验收测试）。

## 5. 上游方法论技能（Agent Skills 语料，2026-12-17）

| 项目 | 来源 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- | --- |
| awesome-gamedev-agent-skills | https://github.com/gamedev-skills/awesome-gamedev-agent-skills | commit 70affc740b0922045f13f673e582c9605b3e7069 | Apache-2.0 | 游戏工作室「引擎无关玩法方法论 + three.js/Web 专项」智能体技能语料 |

- 参考克隆路径：`build/game-studio/gamedev-skills-source/`（浅克隆，**仅供阅读与移植，任何打包配置不得引用**，已加入 `.gitignore`）。
- 发行物：`apps/server/src/skills/gamedev-skills.generated.ts`（AUTO-GENERATED，由 `scripts/sync-gamedev-skills-seed.cjs` 从上述克隆生成），经 `db.ts` 的 `builtinSkillDefaults` 落进 `skill` 表，按岗位挂在游戏工作室 6 个内置智能体的 `skill_ids` 上。
- **移植范围（方案 A，2026-12-17 扩容）**：
  - 自动注入层（32/79）：`skills/disciplines/*`、`skills/genres/*`、`skills/web-engines/`（three.js 与网页试玩）与 `workflows/{game-loop,prototype-fast,game-docs}`，进 `builtinSkillDefaults`、命中 triggers 才注入。
  - 按需参考层（新增）：`skills/{godot,unity,unreal}/*` 共 31 个引擎专项，**不进 `builtinSkillDefaults`、不挂任何 `agent.skill_ids`**，只由生成物 `apps/server/src/skills/gamedev-engine-skills.generated.ts` 提供，`plugins/game-studio/scaffold.ts` 在工程引擎匹配时把整篇 `SKILL.md` 落进 `design/gamedev-skills/` 供 `file_read`。故 Web 工程零污染、Unity 工程才见 Unity 专项。Ebitengine/Bevy/pygame/LÖVE/Defold/Roblox 无对应工程 runtime，仍不移植。
  - `workflows/{steam,itch}-publish` 整篇技能不进自动注入；其**静态校验逻辑**改以 Node 移植（见下）。
- **改写说明**：正文由脚本从上游 `SKILL.md` 压缩为 ≤1740 字的自洽流程摘要（剔除代码块与 `Patterns`/`References`/`Version notes` 小节），
  并统一追加「Web 路线落地口径」收口句；中文名称、描述与 triggers 为言智自撰索引层。
- **脚本移植（衍生，Apache-2.0）**：
  - `skills/disciplines/create-game-assets/scripts/asset_report.py` 的核心 alpha/假透明判定 → `apps/server/src/services/game-assets-ledger.ts` 的 `analyzePng`（零依赖，内置 `zlib` 解 IDAT + 反滤波，可判「RGBA 全不透明＝烤背景」），接进静态校验器与导出闸门。
  - `skills/workflows/steam-publish/scripts/check_steam_build.py` 的 AppBuild 静态核心 → `apps/server/src/services/steam-build-check.ts` 的 `checkSteamBuildVdf`（appid/depot 数值、去重、脚本存在、DepotID 一致、ContentRoot/FileMapping），接进 `game-release-adapter` 上传前预检。上游 996 行的通配符枚举/大小写审计等依赖真实目录的重活未移植（我们自生成结构正确的 vdf）。
- **不引入**：`agents/openai.yaml`、`router/`（我们的 `triggers` 命中注入 + `file_read` 按需读取已覆盖同等能力）。

- 上游 NOTICE/商标说明：项目名 `awesome-gamedev-agent-skills` 与引擎商标归各自所有者；本处仅为文本引用。

