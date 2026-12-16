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
