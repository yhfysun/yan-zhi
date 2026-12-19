# AI Motion（huashu-art-motion）融入言智方案

> 调研日期：2026-12-19 · 仓库：dev0.1-mobile（言智）
> 结论一句话：**huashu-art-motion 与 gamedev-skills 不同构，走「知识层注入 + 渲染层分层」。渲染默认复用现成的 `code_video_render`（零新依赖）；huashu 的 Python 渲染作为「按能力缺口启用」的可选第二层，走 whisper/ffmpeg 同款按需装惯例，不并入常驻 Python 依赖、不默认触发。**

> 修订 2026-12-19（二）：撤回初版「Python 一行不搬 / 违背瘦身红线」的过强结论。经核实 `python-ondemand.ts` 已有成熟的「按需装 Python」成品能力，「有环境就用、用到再装」合规；正确形态是**分层**而非**否决**。详见 §1.5。

---

## 0. 调研对象确认

「AI Motion 动画」锁定为 **huashu-art-motion**（花叔的开源 AI 动画技能，MIT，35+ 风格）。
它的本质是：让 Coding Agent **用代码（SVG / Canvas / Web Audio）把静态画面做成动画**，而不是调用视频大模型。

这与 12-16 那次「gamedev-skills 融入言智」是同一类需求（给 Agent 注入一套动画创作know-how + 落地能力）。

---

## 1. 关键发现：渲染闭环言智早已跑通

调研言智现状后，最重要的结论是——**huashu 最重的「代码→成片」渲染层，言智已经有了，而且架构几乎同构**：

| 环节 | huashu-art-motion 上游 | 言智现状（已落地、有单测） | 处置 |
|---|---|---|---|
| 场景模型 | 代码驱动 Canvas/SVG，元素是时间 t 的函数 | `code-video.ts` motlab 契约：`window.renderAt(t)/TOTAL/ready` + `<canvas id="c">` | **完全对齐，直接复用** |
| 出帧 | Playwright Chromium 截帧 | `code-video-renderer.ts` `renderCodeVideo()`：本机 Chrome 驱动场景页 `renderAt(t)` | **复用** |
| 编码 | Python 侧调 ffmpeg | 页内 **WebCodecs** 编码（无 Python） | **复用，优于上游** |
| 拼接 | Python `deliver.py` | `buildCodeVideoFfmpegArgs()` 纯 TS 拼 ffmpeg 命令（concat demuxer 流复制） | **复用** |
| Agent 入口 | 无（脚本手动跑） | 内置工具 **`code_video_render`**（`packages/core/.../code-video-render.ts`，已在 `execution-profile.ts:85` 白名单，已 `registry.register`） | **闭环已通** |
| 校验 | Python `qa.py` | `validateCodeVideoProject()` 纯 TS（含分辨率/fps/scenes/transition 校验，已有测试） | **复用替代** |

**含义**：Agent 生成场景页 → 调 `code_video_render` → Chrome+WebCodecs+ffmpeg 出 MP4，这条链在言智里已经可用。**默认走这条，零新依赖。** huashu 的 `render.py / qa.py / deliver.py` 不必作为默认渲染路径；是否保留为可选层见下 §1.5。

### 1.5 渲染层不是「否决 Python」，而是「分层用」（2026-12-19 二修订）

撤回初版「Python 一行不搬」的过强结论。核实后修正如下：

**「用到再装」在言智已是成品能力，不是设想** —— `services/python-ondemand.ts`：
`installPythonOnDemand()` 从 npmmirror 装 `python-build-standalone` 解释器 → 清华/阿里 pip 装钉版依赖 → `import` 自检通过才算就绪，并复用 `install_resource(python)` 确认卡 + UI 进度。所以「机器有 Python 就跑 huashu 的 py」本身合规，不构成对 `YZ_BUNDLE_PYTHON=0`（不随包）的违背。

**但启用 Python 渲染层有两条硬约束**（决定了它只能是可选层、且不能并进常驻依赖）：
1. **不得把 huashu 渲染库塞进 `PYTHON_ONDEMAND_DEPS`**。`pythonOnDemandStamp()` 把**排序后的依赖清单**哈希成戳（`python-ondemand.ts:71-79`），加库 → 戳变 → **所有已就绪的 Python 用户被迫重下一遍**（真实爆炸半径）。
2. **避免重复浏览器**：huashu `render.py` 依赖 Playwright-Chromium，而 `code_video_render` 已在驱动本机 Chrome（`code-video-renderer.ts`），同装=多一个浏览器。

**正确启用姿势**：若确需 Python 层，挂成**独立可选运行时**，照搬 `mcp/whisper-runtime.ts` / `ffmpeg-runtime.ts` 惯例——不随包、按需下载到数据目录、支持手动放置、解析序 `env > 数据目录 > 随包 > PATH`、失败给明确指引**绝不静默降级**。只在命中能力缺口时才触发下载。

**触发条件（唯一杠杆）**：只有当 huashu 的 Python 渲染能做 `code_video_render` 做不到的事才启用。
**已核实（拉真实仓库 `alchaincyf/huashu-art-motion` v1.3.2 一手确认）**：
- huashu 场景是 **JS Canvas**：`SCENES[id]=()=>({draw(ctx,局部秒)})`，依赖 `lib/*.js`（24 个：brush/camera/motion/paint/render/rig/toon/typo…+three.min.js）+ eras.js，全局 `window.renderFrame(t)` 由 `render.py` 驱动 Chromium 调用。
- **契约几乎同语言**：`renderFrame(t)` ↔ 言智 `renderAt(t)` 都是「浏览器里把画面画成时间的函数」，逐帧采集即桥接。**Python 只是驱动器**——`render.py` 用 Playwright 截帧喂 ffmpeg，言智 `code_video_render` 用 Chrome+WebCodecs 同机制且更快。
- huashu 全部 Python 脚本的 import：除 `playwright`（被 `code_video_render` 取代）与 `fontTools`（字体子集，可选）外，`numpy/cv2/PIL/requests` **已在 `PYTHON_ONDEMAND_DEPS`** → `qa.py`/`breakdown.py`/`film_gate.py` 现成按需装即可跑，**不加依赖、不改戳**。
- **唯一真能力缺口**：`--alpha` 透明底 ProRes 4444 输出（言智 mp4 路径无 alpha）。仅此一项值得按需 Python 层。

→ 判定：**Python 层确为「可选第二层」而非必用**；默认全走 `code_video_render`。

---

## 6.5 已实施（2026-12-19，按本方案落地）

已照 gamedev 融入范式落地「知识层注入 + 渲染复用」，全链路验证通过：

| 工件 | 说明 |
|---|---|
| `build/ai-motion/huashu-source/` | 上游浅克隆（MIT，已加 `.gitignore`，不进仓库/发行包） |
| `build/ai-motion/NOTICE.md` | 许可与素材边界留档（含上游非 MIT 的角色/字体/笔顺数据告警） |
| `scripts/sync-huashu-motion-seed.cjs` | 生成脚本：读上游参考 → 手撰桥接 → 产出种子 → **回读校验 + 死指针自检**（仿 `sync-gamedev-skills-seed.cjs`） |
| `apps/server/src/skills/huashu-motion-skills.generated.ts` | 内置技能种子 `HUASHU_MOTION_SKILL_SEEDS`（正文 1673/1740 字，4 个按需参考含 `言智落地.md` 桥接文档） |
| `apps/server/src/db.ts` | 并入 `builtinSkillDefaults`（is_public=1 种子）+ 进 `SKILL_BODY_REFRESH_IDS` 白名单 + 挂到 **storyboard agent** 的 `skill_ids` 与 `builtin_tool_ids`（补 `code_video_render`） |
| `apps/server/test/huashu-motion-skills.test.ts` | 守门：种子完整性/预算/融入立场/参考非死链/**挂载接线**/真实版本 |
| `apps/server/test/huashu-motion-render-at-smoke.test.ts` | **真·端到端冒烟** |

**冒烟结果（已真跑，非 mock）**：包豪斯（几何构成）+ 水墨（晕染+会动高光）两个 huashu 风格「材料层」场景，写成言智原生 `renderAt(t)` 裸 JS 页 → `renderCodeVideo` 经本机 Chrome + WebCodecs（**首选路径、无截图降级**）+ ffmpeg concat 合成出 MP4（~6s）。证明「huashu 风格 → code_video_render」桥接契约闭环可用。

**验证汇总**：`tsc --noEmit` 0 错误；`huashu-motion-skills` 6 + `render-at-smoke` 1 + `gamedev-skills` 22 + `skill-body-budget` 2 = **31/31 通过**（含与既有种子共存的回归）。

**关键工程发现（落地时坐实）**：场景文件**是裸 JS**——`buildSceneHostHtml` 自动套 `<canvas id="c">` 与 `<script>` 并按 resolution 设尺寸，Agent 只需暴露 `renderAt(t)/TOTAL/ready`（初版误给整页 HTML 会导致 script 提前闭合、ready 不置位超时；已在桥接文档与冒烟里修正为裸 JS）。

---

## 2. 真正需要融入的：知识层（35+ 风格 / 转场 / 动画技法）

huashu 的价值不在渲染脚本（我们有更好的），而在**「怎么把一张画做出好看动画」的 know-how**：
- 35+ 风格配方（每种风格的运动/缓动/图层组织范式）
- 转场语法
- 关键帧 / 缓动 / 视差 / 粒子等动画技法模板

这部分**照搬 gamedev-skills 已验证的注入管线**即可（见 12-16 方案留档）：
1. 把 huashu 风格/技法整理成 **SKILL.md 目录**（配方 + 可用 `renderAt(t)` 片段示例），落到 `project-skills.ts` 原生吃的技能目录。
2. 内置技能需置 **`is_public=1`** 才对 Agent 可见。
3. esbuild 产物改动后**重新打包**（沿用上次流程）。
4. 注意 `conversations.ts` 注入估算口径，避免技能正文把上下文撑爆——风格配方按「索引进技能、正样本按需读」组织，不要把 35 个配方全量塞进系统提示。

---

## 3. 两个必须处理的差异点

### 3.1 转场枚举不匹配（核心 gap）
- 现状：`CodeVideoTransition = 'none' | 'fade' | 'cut'`，`validateCodeVideoProject` 会**硬拒绝**其它值（code-video.ts:100）。
- huashu 转场更丰富（滑动/缩放/擦除等）。
- **对策（二选一，推荐 A）：**
  - **A. 场景内实现**：把丰富转场写进**场景页自身的 `renderAt(t)`**（交叉淡化、位移进出来），project.json 的 `transition` 仍只用 `fade`/`cut`。零 schema 改动，最稳。
  - **B. 扩枚举**：在 `code-video.ts` 增加 transition 取值 + 渲染层实现对应 ffmpeg filter。**成本高、收益低**，除非要跨场景统一转场才考虑。

### 3.2 QA / 交付脚本
- huashu 的 `qa.py` 校验思路（分辨率、时长、黑帧等）用现有 `validateCodeVideoProject()` + `code-video-review-flow` 覆盖，默认**不引 Python**。个别画面级 QA（黑帧检测）可后续用 WebCodecs 解码采样补齐；若确需 OCR/CV 级校验，则走 §1.5 的可选 Python 运行时层，而非常驻依赖。

---

## 4. 落地步骤（对齐现有最佳范本，不新造轮子）

**阶段一：知识注入（可独立交付，先出效果）**
1. 拉取 huashu-art-motion，梳理 35+ 风格 → 归纳成「风格索引 + 每个风格一段 `renderAt(t)` 配方示例」。
2. 组织成 SKILL.md 目录，接入 `project-skills.ts`；置 `is_public=1`；esbuild 重打包。
3. 在系统提示里把该技能与现有 `code_video_render` 工具**显式串起来**：告诉 Agent「做动画 → 按 huashu 风格写场景页 → 调 `code_video_render` 出片」，形成一条推荐路径。
4. 与 `api_video_generate`（大模型直出）、`novel_tuiwen` 划清适用边界（`code_video_render` 描述里已有三分法，沿用即可）。

**阶段二：渲染层校验（几乎零开发）**
5. 冒烟：让 Agent 产一个 3 场景 huashu 风格 project.json + 场景页 → 跑 `code_video_render` → 确认出片。复用 `code-video-e2e.test.ts` 的 harness。
6. 验证 ffmpeg 拼接走 concat demuxer 流复制路径（已实测 `-filter_complex` 与 `-c:v copy` 不能共存，现状已规避）。

**阶段三（可选）：体验增强**
7. 转场丰富度：优先方案 A（场景内 `renderAt` 交叉淡化）。
8. 画面级 QA：WebCodecs 解码采样黑帧/静音检测（非阻塞，后续）。

---

## 5. 工作量与风险判断

- **渲染层：默认路径近乎零开发**（已存在、已注册、已测）。可选 Python 层仅在命中能力缺口时启用，按 whisper/ffmpeg 可选运行时惯例落地。
- **主要工作：知识层整理**——把 huashu 的风格配方翻译成符合 `renderAt(t)` 契约的 SKILL.md，与 gamedev 融入体量相当。
- **风险点**：
  1. **不要**为启用 Python 渲染而把 huashu 依赖并进 `PYTHON_ONDEMAND_DEPS` → 改戳 → 全体 Python 用户重下（`python-ondemand.ts:71-79`）。要 Python 就走独立可选运行时。
  2. 35+ 风格全量注入撑爆上下文 → 用「索引+按需读」组织。
  3. transition 枚举限制 → 走场景内实现规避，不改 schema。

---

## 6. 一句话方案

> **huashu-art-motion = 一套「动画风格与技法知识」，不是一个必须照搬的渲染引擎。**
> 把它的 35+ 风格配方按 gamedev-skills 的老路子注入成 SKILL.md（`is_public=1` + esbuild 重打包），
> 让 Agent 用 huashu 风格写符合言智 `renderAt(t)` 契约的场景页，
> **默认**调用已有的 `code_video_render`（Chrome + WebCodecs + ffmpeg）出片，零新依赖。
> **Python 渲染不是「否决」而是「分层可选」**：`python-ondemand.ts` 已证明按需装是成品能力；
> 若 huashu 的 py 渲染确有 WebCodecs 路径给不了的能力，再按 whisper/ffmpeg 可选运行时惯例挂成第二层，
> 只在命中缺口时按需装——绝不并入常驻依赖，绝不默认触发。
