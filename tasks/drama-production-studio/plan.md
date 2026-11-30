# 短剧制片台首版实施计划

## Overview

在剪辑模式项目首页增加“剧集制作”入口，新增一个全屏制片工作台。首版交付共享数据模型、作品库、四阶段制作界面、导演站位、资产变体、提案比较、分集状态和本机持久化，不接入真实模型批量生成。

## Architecture Decisions

- 剧集项目是剪辑工程的上层对象，不把作品、集和资产塞进 `ClipProject`。
- 首版数据保存在 `localStorage`，P1 再迁移到会话中间目录和 `drama_project` 工具。
- 制片台通过剪辑模式内嵌全屏层打开，不新增一级模式或插件路由。
- 导演站位使用 `0~1` 归一化坐标，可直接转成模型提示词和预览位置。
- 首版生成按钮只推进明确标记的模拟状态，不伪装真实产物。

## Task List

### Phase 1: Foundation

- [x] Task 1: 建立共享剧集模型、种子作品、提示词拼装和进度函数。
- [x] Task 2: 添加模型纯函数测试。

### Checkpoint: Foundation

- [x] `@yan-zhi/shared` 类型检查通过。
- [x] 剧集模型测试通过。

### Phase 2: Studio

- [x] Task 3: 建立制片台外框、作品库和四阶段导航。
- [x] Task 4: 实现剧本阶段、镜头字段和导演站位。
- [x] Task 5: 实现资产、提案和分集阶段。
- [x] Task 6: 接入本机持久化和剪辑模式入口。

### Checkpoint: Studio

- [x] 制片台挂载测试通过。
- [x] 入口、阶段切换、状态编辑和持久化路径可在源码中验证。

### Phase 3: Verification

- [x] Task 7: 运行 focused tests、shared/UI 类型检查。
- [x] Task 8: 启动应用进行桌面与移动视口检查。

### Checkpoint: Complete

- [x] 无横向溢出、控制台错误或空白状态。
- [x] 首版交互闭环可用。

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| 首版本机存储与未来服务端项目分裂 | Medium | 数据模型带版本号，P1 用统一迁移函数导入服务端目录 |
| 制片台与剪辑时间线重复编辑 | Medium | 制片台只管上游结构，镜头产出后交给 ClipProject |
| 组件过大 | Medium | 四个阶段拆成独立组件和共享导演台 |
| 模拟生成被误认成真实生成 | High | 界面明确标注“流程预演”，不产出可下载媒体 |

## Open Questions

- P1 是否允许一部作品绑定多个剪辑工程，还是固定一集一个 `clipProjectId`。
- 真实模型路由是否沿用用户手动选择，还是按“草稿/均衡/精品”固定策略。
