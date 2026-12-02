# AI 导演独立模式化 + 角色真实化方案（2026-12-02）

> 现状定性：3D 演播台是「构图 / 走位 / 灯光 / 首帧」预演工具，不是角色动画系统，也不是成片渲染器。
> 把预演工具当成出片工具，是上一轮的思路错误。本方案拆成 A（结构正确）+ B（表现真实）两条线。

## 现状（源码核实）

| 维度 | 实际实现 | 位置 |
|---|---|---|
| 角色动作 | 10 个硬编码 `rotation.set` 姿态（idle/talk/walk/run/wave/point/sit/bow/look-left/look-right），无 IK、无手指曲线 | `dramaSceneRenderer.ts:2421 applyCharacterActions()` |
| **手写关键帧** | **已可用**：轨道存位置/旋转/缩放 + 动作名，线性插值；UI 可增删改、播放、导出动作预演。缺口是动作名阶跃无混合、无骨骼/表情/手指轨道 | `DramaSceneStudio.vue`、`dramaSceneRenderer.ts:2540`、`shared/drama/scene.ts:116` |
| **大模型出动画** | **没有**：AI 目前只能出模型资产（GLB/VRM）和首帧/视频，没有生成关键帧轨道或动作 clip 的通路 | — |
| 面部表情 | drama 链路**未接** `expressionManager`；直播链路有（表情 + 口型）但没复用 | `live/avatarVrm.ts` |
| 头发 / 布料 | 只有 `vrm.update(delta)` 驱动模型自带 spring bone；无主动控制；`optimize:false` 仅避免合骨破坏蒙皮 | `pet/vrmLoader.ts` |
| GLB 角色 | `GLTFLoader.parseAsync` + `fitRoot`，无 `AnimationMixer`，刚体站位移动 | `dramaSceneRenderer.ts:2380` |
| 真实资源 | Poly Haven GLB 文件级链路通（下载→打包→IndexedDB→摆放→场景 GLB 替换）；角色源仅两个 CC0 VRoid 样例；场景模板多为程序几何体 | `drama-asset-library.ts`、`drama3dAssets.ts` |
| 导演模式 | 仅 `ClipWorkbench.vue` 的 Teleport 浮层（`dramaStudioOpen`），无 mode key / 路由 / 侧栏入口 / 插件声明 | `ClipWorkbench.vue:2591` |
| 视频生成 | 首帧 + 生产包 → `startProduction('agent',{targetShotId})` 派发真实 LLM 任务；转台视频仅本地 WebGL 录屏 | `DramaSceneStudio.vue:1633`、`DramaProductionStudio.vue:722` |

---

## A. AI 导演独立模式化（结构正确，先做）

**目标**：`director` 成为与 clip/dev/wf 平级的独立模式，有独立路由、侧栏入口、插件 manifest、智能体种子；剪辑台只保留「导演产物」引用式导入。

### A1 后端插件
- 新增 `apps/server/src/plugins/director-mode.ts`：`contributes.mode`(key=`director`, route=`/director`, desktopOnly) + `contributes.routes`。
- 迁出 clip-mode 内剧本/制片路由：`drama-projects`、`/background-jobs/drama-production`、`/3d/library/*` 改挂到 director-mode（接口前缀 `/api/plugin/director-mode/*`）。
- 种子归位：`apps/server/src/plugins/clip-mode/seed.ts` 中导演智能体 + `drama_project` 工具声明迁到 `director-mode/seed.ts`；`builtin-task-mode-agents.ts` 组合顺序同步。
- 跨插件只读：clip-mode 的 `DramaOutputPickerDialog` 改为经宿主桥读导演产物（不反向依赖 director-mode 内部模块）。

### A2 前端
- `DramaProductionStudio.vue` 从 ClipWorkbench 的 Teleport 浮层抽为独立视图 `views/DramaWorkbench.vue`；`ClipWorkbench.vue` 删除 `dramaStudioOpen`、浮层与 `AI 导演` 按钮，保留「导演产物」按钮。
- `SideNav.vue` builtinNavItems 加 `/director` 入口（`mode:'director'`）；`ModeSwitcher.vue` ICONS 补图标；`stores/mode.ts` `BaseMode` 加 `director`。
- 前端随插件 bundle 走 `yz://plugin/director-mode/frontend/index.mjs`（构建期装载表兜底）。

### A3 配置与数据
- `build/plugins.catalog.json` 新增 `director-mode` 条目 + 三档预设（pro）；`scripts/select-modes.cjs` / `packages/ui/src/generated/build-modes.ts` / `build/mobile.catalog.json` 同步。
- `apps/server/src/license.ts` `EDITION_MODES` 加 `director`；`conversations.ts` / `plugins/runtime-modes.ts` 白名单走动态集合，无需硬编码。
- 数据迁移 `db.ts`：存量 `mode='clip'` 且带导演来源元数据的会话改判 `director`；`episode.clipProjectId` 不动。

### A4 守门测试
`director-mode-plugin.test.ts`（清单/路由/装载）、`mode-runtime.test.ts`、`coldStartRouteSync.test.ts`、`mode-seed-home.test.ts`（种子归位）、`clipWorkbench.test.ts`（去掉浮层断言）、license 与 db 迁移用例。构建：`build-plugins --id=director-mode --with-frontend`。

---

## B. 角色表现真实化（分三层，别混在一起）

### B1 动画层：**手写 + 大模型双通道，统一到现有关键帧模型**

先纠正：手写关键帧**已经可用**，不是待建——
- 数据模型 `DramaSceneKeyframe`（`packages/shared/src/drama/scene.ts:116`）：`{id,time,x,y,z,rotationY,scale,action?}`；轨道 `DramaSceneAnimationTrack{targetKind:'prop'|'character',targetId,keyframes[]}`。
- UI：`DramaSceneStudio.vue` 已有时间轴、`addOrUpdateKeyframe` / `deleteSelectedKeyframe` / 轨道列表 / 播放（`dss3d-keyframe-add` 等）。
- 渲染：`dramaSceneRenderer.ts:2540 setAnimationTime()` + `sampleAnimationTrack()` 对位置/旋转/缩放做线性插值；动作名目前是阶跃切换（无混合）。
- 导出：`exportPrevis()` → `recordTurntable(duration)` 本地 WebGL 录屏，有关键帧时按钮变「导出动作预演」。

要补的是**两条通道都通向同一个 `composition.animation`**：

1. **人手写（保留并加强）**
   - 扩展关键帧字段：骨骼姿态 map（含手指）、表情权重、动作 clip 引用 + 混合权重；向后兼容旧 track。
   - 手指：`relaxHands()` 一次性收手 → 每帧从关键帧的骨骼 map 写 normalized 骨骼旋转。
   - 下肢：foot IK / 地面吸附，避免走路脚穿地。
   - 动作切换从阶跃改为插值/混合。
2. **大模型出（新增）**
   - 导演 agent 按 `DramaSceneAnimation` schema 生成关键帧 JSON（文本输出，可控可审），走 `patch-scene` 同类路径写回 composition；人写完可继续手改，模型写完可继续手改。
   - 同时支持导入外部动作数据：VRM Animation（`.vrma`）或 GLB 自带 `AnimationClip` + `AnimationMixer`，导入后转成同一套 track 表示。
   - 守门：schema 校验 + 反序列化往返 + 「模型生成 → 渲染播放 → 导出预演」端到端用例。

★ 关键决策：**不要让大模型直接写二进制动画文件**，让它产出与手写同源的 JSON track；两套来源共用时间轴、播放器、导出，避免分裂成两套动画系统。

### B2 面部层
- 复用 `live/avatarVrm.ts` 的 `expressionManager` + 口型映射：演播台角色接 `neutral/happy/angry/sad` 表情预设、`aa` 口型（说话动作驱动）、随机眨眼。
- 台词文本 → 口型时序（可用 TTS 音频振幅，直播链路已有范式）。

### B3 物理与资产层
- 头发/裙摆：VRM spring bone 已在每帧 `vrm.update()` 里跑，但要**验证内置两个 CC0 模型确实带 spring bone**，并暴露强度开关；GLB 无 spring bone，靠骨骼动画。
- 角色资产源：Poly Haven 只有道具/场景，不产角色。需要新增 VRM 角色库入口（或 Meshy/Replicate 生成 VRM/GLB），否则永远是那两个 CC0 样例。
- 场景模板：把高频模板（客厅/车厢/街口）从程序几何体换成真实 CC0 GLB 组合，否则「很假」的主体是场景而不是角色。

### B4 成片链路：双通道（2026-12-02 调研后定稿）

行业主流玩法（可灵 / 即梦 Seedance / 海螺 / Vidu / Wan / Viggle）：
- **文本模型当导演，不直接出视频**：出结构化剧本、人物圣经、分镜表（含景别/机位/动作/首尾帧/时长）、批量 Prompt、QC 审片；输出必须是 JSON，供下游直接消费。
- **专门视频模型逐镜出画面**：主流是图生视频（首帧），可灵/腾讯云 AIGC 支持首帧+尾帧、多图参考（锁角色一致性）、Motion Control（运镜/运动轨迹）；异步范式统一为「提交 → task_id 轮询 → 取 video_url → 转存」。
- **一致性靠资产管理**：角色参考图 / 身份卡 / LoRA + 场景资产库 + 首尾帧衔接；不是靠骨骼动画。
- **逐镜生成再拼**，不整集一键出；每镜 3~5 候选挑一；QC 逐镜查人脸/服装/穿帮/色调。

落到本系统（两条通道并存）：

1. **通道 A（主推）：文本导演 + 视频模型**
   - 导演 agent 按 `DramaShot` schema 产出结构化分镜 JSON（角色资产锚点、首帧/尾帧、运镜、Prompt、时长、负向词）。
   - 3D 演播台提供首帧（已有 `captureStill`）；手写/LLM 关键帧决定首尾帧与运镜；两者作为图生视频输入。
   - 接入统一视频网关（腾讯云 AIGC 聚合 Kling/Vidu/Hailuo/PixVerse，或直连可灵/Seedance）；复用现有后台任务表做提交/轮询/转存/重试/费用回写。
   - 生成结果落 `shot.renderReferences` → 导演产物导入剪辑 → 成片。
2. **通道 B（探索）：大模型直接出动画文件**
   - 即你说的另一条路：LLM 直接产出 `.vrma` / GLB `AnimationClip` 或视频二进制。
   - 风险：二进制不可读、不可审、不可 diff，生成失败只能整段重来。**先以 JSON track 作中间表示**（B1 通道 2），校验通过后再可选编译成动画文件；不要一开始就让 LLM 吐字节。
   - 作为实验性入口保留，不阻塞主链路。

★ 两条通道共用：同一份 `composition.animation`、同一套 shot 产物引用、同一个后台任务表。实测需要图像/视频模型 token（当前未配置，不伪造）。

---

## 分期与风险

| 期 | 内容 | 风险 | 说明 |
|---|---|---|---|
| P1 | A 独立模式化 | medium | 结构改动大但路径清晰，插件化基建已成熟；影响会话 mode 迁移 |
| P2 | B1 动画 + B2 面部 | high | 动作数据源未定（自制 or 外购），需要定标准；GLB 与 VRM 两套链路要分别处理 |
| P3 | B3 资产源 + 场景真实化 | high | 依赖外部模型库/生成 token，网络受限 |
| P4 | B4 视频生成实测 | medium | 需 token；不伪造结果 |

**结论**：先把 A 做掉（导演不该在剪辑里），再按 B1→B2→B3 逐层补角色；指望靠现有 3D 演播台直接出「真人级视频」不现实，成片必须走 AI 生成。
