# 2026-11-30 AI 导演与宽屏对话体验整改

> 目标：把用户截图里的无效留白、AI 导演断链、角色形象无建模依据和
> 中断任务提示不可操作的问题落到代码与验证证据上。

## 发现

- `UI-D01` 办公 AI 对话在 1920px 下仍固定按 820px 居中，左右出现大面积空舞台。
- `DIR-01` 制片台派发真实生产时没有把 `projectId / episodeId` 传给 AI 导演，
  导演无法稳定调用 `drama_project` 读写同一份作品。
- `DIR-02` 成片完成后没有把当前剪辑会话写回 `episode.clipProjectId`。
- `DIR-03` 角色资产只有文字锚点与“参考图就绪”状态，3D/VRM 只接在直播和宠物，
  导演台没有角色建模依据与站位替身。
- `DIR-04` 派发后没有在作品里保留最近一次导演任务与可回跳会话。
- `DIR-05` 专用制片队列的暂停、续跑和成本回传仍未接入，不能伪装成已完成。
- `UX-01` 应用重启中断任务只提示“把要求再发一次”，没有明确可续路径。

## 本轮处理

- [x] `UI-D01`：办公 AI 宽屏使用更宽的桌面工作面。
- [x] `DIR-01`：生产包与导演任务携带作品、剧集、派发 id，并写入会话来源元数据。
- [x] `DIR-02`：`drama_project.record_output(kind=final)` 自动写回当前剪辑会话。
- [x] `DIR-03`：角色资产增加可持久化的 3D 站位替身、建模依据与依据完整性检查。
- [x] `DIR-04`：作品保存最近一次导演任务，分集页可回跳导演会话。
- [x] `UX-01`：应用重启/中断提示改为明确可继续。
- [x] `DIR-05`：真实制片队列接入统一后台任务表，支持暂停/继续/终止、重启恢复、逐镜重试和费用回写。

## 验收

- [x] shared / UI / server focused tests。
- [x] Web 生产构建。
- [x] 1920px、1440px、1024px 视觉检查；1920px 办公内容从 820px 扩展为可用宽度 1280px。
- [x] 角色资产刷新后 3D 替身与建模依据仍保留。
- [x] 派发任务可从作品分集页回跳。
- [x] 队列控制直接作用于真实 LLM 任务，不是界面模拟。
- [x] 同一作品只允许一个运行中的导演任务，避免并发改写作品。

## 验证证据

- `pnpm --filter @yan-zhi/shared typecheck`
- `pnpm --filter @yan-zhi/core typecheck`
- `pnpm --filter @yan-zhi/ui typecheck`
- `pnpm --filter @yan-zhi/server exec tsc --noEmit`
- `pnpm --filter @yan-zhi/web build`
- shared 10/10、UI 141/141、server 29/29、core 5/5 focused tests。
- 1920px：`.messages` 可用宽度 1359px，左右内边距 39.5px，不再锁 820px。
- 1440px：`.messages` 可用宽度 879px，24px 内边距，右侧上下文栏常驻。
- 1024px：上下文栏转覆盖层，对话主列 756px。
- 390px：AI 导演四阶段全部可见，`scrollWidth=390=clientWidth`，无页面横向溢出。
- 3D 预览实际加载 `Sendagaya Shino` VRM；页面明示“只作站位替身，不冒充最终角色模型”。
- 隔离本地实例控制台错误为 0。
- 制片队列路由、持久化、镜头进度、费用、终态和作品回写由 server focused tests 覆盖。
- 真实运行态验证：作品队列创建成功、页面显示排队状态和 0/4 进度；“终止”调用后台任务控制接口后变为“已终止”，控制台错误为 0。
- 390px 实测队列面板宽 350px，`scrollWidth=clientWidth=390`，无横向溢出。
