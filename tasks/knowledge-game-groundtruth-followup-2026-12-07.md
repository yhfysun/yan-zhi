# 知识游戏与 groundTruth 后续任务

日期：2026-12-07

## 当前完成

- 排序知识游戏已接入“算法与数据结构 · 归并、快排、堆排和稳定性”。
- 音乐“节拍修复台”已接入“现代通用乐理”，覆盖 R1–R3。
- 两款游戏均保存五次尝试、首次/第五次误差和游戏外迁移题。
- 游戏工作室新增 `design/knowledge.json` 契约、静态校验、`groundTruth` 证据、REST 路由、智能体工具和编辑器按钮。
- `groundTruth` 在固定 seed 上比较 `informed` 与 `mis:Kx`，检查 follow/violate 覆盖和得分差，并写入 `evidence/ground-truth/report.json`。
- 相关验证：服务端 44/44、共享 8/8、Learning V2 与知识游戏 UI 104/104；服务端、Web 构建通过。

## 后续优先级

### P0：真实教育游戏端到端验收

使用一个真实游戏工程，而不是 mock launcher：

1. 工程包含有效的 `design/knowledge.json`。
2. 游戏暴露 `reset(seed)`、`step(action)`、`getState()`、`nextAction({strategy,ruleId})`、`actionTags(action)`。
3. 在系统 Chrome/Edge 下执行静态校验、groundTruth、无头试玩。
4. 验证通过后确认 `evidence/ground-truth/report.json` 内容、revision 绑定和旧证据过期。
5. 验证缺少知识表、坏 schema、缺少钩子、误区无代价四种失败路径。

### P0：执行超时与取消

- 当前 `page.evaluate` 和游戏内的 `nextAction` 只有步数上限，没有硬超时。
- 为单次策略、整次 groundTruth 和浏览器操作增加可取消超时。
- 无限循环、未返回 Promise、浏览器崩溃都必须落失败证据，不能卡住 QA 锁。

### P1：独立 coverage 与 dominance 证据

- `coverage`：每条 skill 规则和声明内容 ID 在 held-out seed、场景和难度上至少执行一次。
- `dominance`：持续偏向同一动作族时，不得在 40 局以上样本中稳定获胜。
- 与当前 `groundTruth` 分开展示证据，避免一个“通过”掩盖覆盖或平衡问题。

### P1：教育游戏发布门禁

- 教育游戏导出 ZIP 或发布前必须同时具备 `validate`、`groundTruth`、`playtest`。
- `knowledge.json` 变化后旧证据自动过期。
- UI 质量清单逐项显示“未开始 / 运行中 / 通过 / 未通过 / 不适用”。

### P1：课程与游戏工程稳定绑定

- 现在排序/节奏游戏直接写在 Learning V2 组件中，尚未通过游戏工作室工程启动。
- 增加稳定 `gameRef` 和课程绑定，不保存运行时临时工程 ID。
- 从课程实践阶段进入真实游戏工程；退出后恢复原课程、步骤和滚动位置。

### P2：知识规则检查器

- 游戏工作室内提供规则列表、来源、边界、误区和验证状态查看。
- 不强迫用户直接编辑裸 JSON。
- 编辑后先跑 schema 校验，再运行 groundTruth。

### P2：学习证据跨端同步

- 五次尝试和迁移题目前主要保存在 localStorage。
- 增加服务端学习证据同步、冲突合并和隐私清理。
- 课程完成页明确区分“游戏规则通过”“五次趋势成立”“迁移题通过”。

### P2：测试与运维

- 增加旧版 `game_evidence` 表迁移的真实回归测试，包括数据保留和索引重建。
- 对不可信游戏策略增加信任边界：策略脚本仅能在隔离预览环境运行。
- 增加第三个学科 POC，优先网络安全防御或医学合成病例。

## 建议执行顺序

1. 真实工程 E2E + 超时取消。
2. 发布门禁和证据过期。
3. coverage / dominance 独立套件。
4. 课程与游戏工程稳定绑定。
5. 规则检查器和跨端学习证据。

## 常用验证

```powershell
pnpm --filter @yan-zhi/server test -- game-knowledge-service.test.ts game-groundtruth-service.test.ts game-validator.test.ts game-studio-tools.test.ts game-studio-routes.test.ts
pnpm --filter @yan-zhi/shared test -- knowledge-game.test.ts knowledge-game-rhythm.test.ts
pnpm --filter @yan-zhi/ui test -- LearningV2.mount.test.ts KnowledgeGameLab.mount.test.ts RhythmKnowledgeGameLab.mount.test.ts KnowledgeGameLearningPanel.mount.test.ts gameProjectEditor.mount.test.ts
pnpm --filter @yan-zhi/server build
pnpm --filter @yan-zhi/web build
```
