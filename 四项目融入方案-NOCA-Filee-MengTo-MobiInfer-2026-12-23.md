# 四项目融入方案：NOCA / Filee / MengTo-Skills / MobiInfer（2026-12-23）

> 来源：微信公众号调研一篇，盘点四个开源/AI 工具项目。逐条对照言智现状，判断"能融入什么、要不要写代码、优先级"。
> 结论先行：**四个项目里有三个能直接复用言智已有基建**（本地网关、computer-use 验证、gamedev 技能），只有 Filee 需要新增一个轻量入口。按"改动小、价值高"排 P0/P1/P2。

---

## 0. 现状对照表（一眼看清"缺什么"）

| 项目 | 它是什么 | 言智已有的对应基建 | 真正的增量 | 需要写代码？ |
|---|---|---|---|---|
| **MobiInfer Android** | 手机跑 35B MoE，手机=局域网推理服务器 | `routes/local-gateway.ts` 已把 Ollama/OpenAI 兼容后端聚合成本机网关（`yz_gw_` key、限流、用量记账、默认 loopback-only） | 手机作为**又一个 OpenAI 兼容上游**接入；放开局域网 + 设备发现 | 极少（配置 + 一个上游注册口） |
| **MengTo / Skills** | 游戏开发 Agent Skills（Game VFX / Character Rig / AAA Realism Persistence） | `skills/gamedev-skills.generated.ts` 已精选 32 条引擎无关 + three.js 方法论技能，走 `scripts/sync-gamedev-skills-seed.cjs` | 抽 **"AAA Realism Persistence"视觉回归循环**成通用范式；VFX/Rig 按 Web 路线补录 | 主要是内容（技能种子），少量范式工具 |
| **NVIDIA NOCA** | AI 操控多台电脑，任务在独立桌面隔离并发 | `computer-use.ts` 多后端（Cua/native）、`computer-control-session.ts`、`VerifyPredicate` 视觉验证、`ops-recordings.ts`、`execution-profile.ts` subagent lanes | **一次任务编排多个设备/会话并行**（现在单会话）；把 Persistence 循环接进 verify | 中等（编排层） |
| **Filee** | 拖拽即转格式（桌面批量转换） | `office-preview-files.ts` 的 `officeConvert` 按钮、`routes/office.ts`、`onlyoffice.ts`、`files.ts`/`workspace-files.ts`/`design-assets.ts` | 一个**拖拽→选格式→批量转换**的轻入口；文档走 OnlyOffice、图片走 canvas/wasm | 中等（前端面板 + 路由） |

优先级：MobiInfer（近零成本）> MengTo-Persistence（跨域复用）> NOCA-编排 / Filee-面板 > VFX/Rig 精选补录。

---

## 1. MobiInfer → 复用本地网关（P0，近零代码）

**判断**：MobiInfer 的本质就是"手机起一个 OpenAI 兼容的推理服务"。言智的 `local-gateway.ts` 已经是这个网关的反向——它把上游（Ollama 及任意 OpenAI 兼容后端）聚合成本机统一入口。所以**不用为手机单独写支持**，把手机端点当成一个普通上游注册进来即可。

**落地点**（`apps/server/src/routes/local-gateway.ts` 已确认）：
- 网关已有：`/v1/chat/completions`、`/v1/embeddings`、`/v1/responses`、`/v1/messages`、`/api_key_management`、`yz_gw_` key、`requireLocalHostSurface` 默认只允许 loopback。
- **唯一门槛**：默认 loopback-only 会拦住"局域网里的手机"。手机接入需要 `YZ_GATEWAY_ALLOW_REMOTE=1` 放开 LAN——这个开关已存在，是文档化 + 引导问题，不是新代码。
- 增量（可选）：一个"局域网推理上游"的注册口 + mDNS 设备发现（`device-debug.ts`/`devices.ts` 有设备底子），让用户在设置里填 `http://<手机IP>:<port>` 就能把手机模型列入可路由的 platform/model。

**红线**：放开 LAN 前保持默认关闭；上游鉴权沿用网关 key，绝不做"任何局域网设备免密可用"。文档里 `platforms.api_key/api_url` 走 safeStorage 加密（AGENTS.md 明令），手机上游同样处理。

**工作量**：半天（引导 + 一个上游表单校验）；设备发现若做，1 天。

---

## 2. MengTo → 抽"视觉一致性验证循环"通用范式（P0/P1）

**判断**：MengTo 三个 Skill 里，前两个（Game VFX、Character Rig）偏原生引擎/3D 骨骼美术管线，与言智 Web 路线部分重叠（现有"着色器效果"≈VFX 要点）。真正**跨域有价值**的是第三个 **AAA Realism Persistence**：截图→与目标比对→定位差异→回改→再截图，直到达标的**回归验证循环**。

**这个范式言智已经有零件，只是没成"一条可复用技能"**：
- 游戏侧：`plugins/game-pilot.ts` + `desktop/game-harness.ts`（注入 harness、抓帧）已有"自动化试玩"。
- 电脑操控侧：`computer-use.ts` 已有 `VerifyPredicate`（`actionRequiresConfirmation` 归一为后端可消费的 verify，最多 8 条）、`computer_control_observe`、`ops-recordings`。

**落地**：
1. 新增一条技能种子 `skill_visual_persistence_loop`（"视觉一致性验证循环"）：**写清"目标态如何客观判定 + 每轮截图/量测 + 差异定位 + 收敛判据/最大轮次"的方法论**，而不是某个引擎命令。挂到 gamedev 智能体与 computer-use 命中场景（画面不像/效果不达标/回归）。纯内容，走 db.ts `builtinSkillDefaults` + `SKILL_BODY_REFRESH_IDS`。
2. `computer-use` 的 verify 侧，把"多轮 observe→diff→重做"的收敛循环作为技能层引导补上（引擎无关，强调"截图比对要有客观判据，别靠模型自我感觉"）。

**VFX / Character Rig**：按现有 gamedev 精选的做法——**只提炼引擎无关要点**补进 `scripts/sync-gamedev-skills-seed.cjs` 精选集（重跑生成 `gamedev-skills.generated.ts`，不手改），Godot/Unity/Unreal 原生管线不移植（与现有"引擎无关+Web 路线"边界一致）。

**工作量**：技能种子 0.5 天；computer-use verify 循环引导 0.5 天；VFX/Rig 补录 0.5 天。

---

## 3. NOCA → 多设备/多会话编排（P1，中等）

**判断**：NOCA 的差异化是"AI 同时操控多台电脑、任务在独立桌面隔离"。言智的 `computer-use.ts` 已经是**多后端**（Cua Driver / 本地 native 回退，`backendKind`），有 `computer-control-session.ts`（会话、租约 `leaseExpiresAt`）、`ops-recordings.ts`（录屏）——单会话能力齐全，**缺的是"一个任务里并行编排多个设备/会话"**。

**落地**（复用已有编排底子，不新造轮子）：
- `services/execution-profile.ts` 已有 subagent `lanes:4` 并发；`routes/agent-teams.ts` 有团队编排。把"每个 lane 绑定一个 computer-control 会话/设备"作为一条编排规则，让"多设备并行"走既有 lanes，而不是给 computer-use 单开并发模型。
- `computer-control-session.ts` 的会话 + 租约天然提供"任务隔离"：给每个并行子任务发独立 session，互不抢占（租约过期自动放锁）。
- 安全沿用 `tool-permission.ts` / `hard-readonly-gate.ts` / `computer-control-policy.ts`：跨设备操作一律走确认与权限闸门，禁止绕过（AGENTS.md 红线）。

**范围控制**：先支持"本机 + 已配对的远程设备/虚拟机"有限并行（复用 `remote-control.ts` 配对），不做"任意数量桌面农场"。NOCA 的 VDI 全托管形态不追。

**工作量**：编排打通 1–2 天；把 Persistence 循环接进 verify（见 §2）另计。

---

## 4. Filee → 拖拽转格式轻入口（P1，中等，前端为主）

**判断**：Filee 是"拖进去、点一下出目标格式"的本地批处理。言智**已有文档转换的底**（`office-preview-files.ts` 里 `officeConvert` 按钮 → OnlyOffice 转换、`routes/office.ts`/`onlyoffice.ts`、`files.ts`/`workspace-files.ts`），但入口藏在预览里、没有"拖拽即转 + 批量"的独立面板。言智服务端**没有打包 ffmpeg**（grep 无命中），音视频转换需额外引依赖，要谨慎。

**落地（分层，控范围）**：
- **文档类（office→pdf / pdf→docx 等）**：复用现有 OnlyOffice 转换口，前端加一个"拖入文件 → 选目标格式 → 批量转换 → 落到工作区产物"的面板（`apps/web` 组件 + 复用 `officeConvert` 后端路由）。这是 Filee 的主场景，也是言智最省力的部分。
- **图片类**：走浏览器 canvas / 轻量 wasm（png↔jpg↔webp），前端即可完成，无需服务端依赖。
- **音视频类**：**默认不做**。若确需，单独评审是否引入 `ffmpeg-static`（体积/许可/安全），不塞进本轮。
- 配一条 `skill_file_convert` 技能：告诉模型"文档批量转走 office 转换口、图片走前端、别为转格式去装东西"，把已有能力串成"一句话转格式"体验。

**红线**：转换产物统一落到工作区（`workspace-files.ts` 路径校验），不越界写用户目录；删除走安全删除。PDF→PPT"保留可编辑文本框"这类高保真诉求，OnlyOffice 能覆盖一部分，达不到的如实说明、不夸大。

**工作量**：前端面板 + 复用后端 1–1.5 天；技能 0.2 天。

---

## 5. 汇总：落地顺序与"要不要动代码"

| 步骤 | 内容 | 动代码 | 优先级 | 预估 |
|---|---|---|---|---|
| A | MobiInfer 手机上游接入本地网关（引导 + 上游校验，LAN 开关已存在） | 极少 | **P0** | 0.5–1 天 |
| B | `skill_visual_persistence_loop` 视觉一致性验证循环技能 + 挂 computer-use verify 引导 | 少量 | **P0/P1** | 1 天 |
| C | Filee 拖拽转格式面板（复用 OnlyOffice + 图片走前端）+ `skill_file_convert` | 中（前端为主） | **P1** | 1.5 天 |
| D | NOCA 多设备/多会话并行编排（复用 lanes + control-session 租约） | 中（编排层） | **P1** | 1–2 天 |
| E | MengTo VFX / Character Rig 引擎无关要点补录（重跑 sync 脚本） | 内容（生成物不手改） | **P2** | 0.5 天 |

**共同注意点**：
- 技能一律走 `builtinSkillDefaults` + `SKILL_BODY_REFRESH_IDS`，命中触发词才注入正文；生成文件（`*.generated.ts`）由 sync 脚本产出，**不手改**。
- 手机/LAN/多设备相关，鉴权与 `safeStorage` 加密不破；跨设备/操控类操作权限闸门与确认不可绕过。
- 前端改动按 AGENTS.md：改完看 `dev.log` 的 vite HMR + `server.log`，不要盲目重启。

**不做什么**：不追 NOCA 的 VDI 桌面农场；不在言智端复刻 MobiInfer 的端侧 35B 推理（那是手机 App 的事，言智只做上游消费方）；不为 Filee 默认引入 ffmpeg。
