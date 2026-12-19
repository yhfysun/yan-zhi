# 智造设计 · 本地素材包

本目录保存空间设计工作台离线使用的基础模型、PBR 材质、HDRI 与预览图。
运行 `pnpm sync:design-assets` 可按白名单重新同步并生成 `asset-manifest.json`。

## 当前核心包

截至 2026-12-19 同步结果：

- 30 个模型
- 40 套 PBR 材质
- 6 张 HDRI
- 282 个资产文件，约 141.6 MB

模型、材质和 HDRI 优先采用 `1k` 版本，保证桌面端实时场景可快速载入；
离线渲染仍可对已有 2K 素材保持更高规格。

## 来源与许可

### Poly Haven

模型、PBR 材质和 HDRI 来自 [Poly Haven](https://polyhaven.com/)。
官方许可页确认全部资产为 CC0 1.0：
<https://polyhaven.com/license>

每项资产的名称、来源 URL、作者、许可、文件列表和 SHA-256 均记录在：

`asset-manifest.json`

### Khronos glTF Sample Assets

- `models/khronos/GlamVelvetSofa.glb`
  - 来源：Khronos glTF Sample Assets
  - 版权：© 2021 Wayfair, LLC
  - 许可：CC BY 4.0
- `models/khronos/SheenChair.glb`
  - 来源：Khronos glTF Sample Assets
  - 版权：© 2020 Wayfair, LLC
  - 许可：CC0 1.0

## 使用边界

程序化建筑主体、家具布置、图纸和检查结果仍是评审演示数据，
不代表 BIM/B-Rep 工程实体，不得直接作为施工或制造依据。
素材库许可记录不等于模型几何已经通过工程或制造验证。
