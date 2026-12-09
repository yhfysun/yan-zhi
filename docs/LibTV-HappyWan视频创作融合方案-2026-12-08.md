# LibTV / HappyWan 视频创作融合方案（2026-12-08）

参考文章：

- [Happywan 效果太狠了，一镜到底 45s 阿里这次真支棱起来了](https://mp.weixin.qq.com/s/47Mm-F5xpmXvtnh9XVzqbQ)
- [LibTV 首发上线 HappyWan，实测相当给劲...](https://mp.weixin.qq.com/s/fytWZ84EBYSh7t04aWIHjQ)

补充调研：

- [LibTV Plugin 官方接入页](https://www.liblib.tv/plugin)
- [LibTV Marketplace 官方仓库](https://github.com/liblib-ai/marketplace)
- LibTV Remote MCP：`https://mcp.liblib.tv/mcp`
- LibTV Remote MCP 文档：`https://mcp.liblib.tv/docs`

> 文章中的效果、价格与模型能力属于作者实测和平台宣传，正式上线前必须以 LibTV 当前工具 schema、模型契约和实际账单为准，不把文章中的模型名称、时长、参考数量或单价硬编码进业务代码。

## 一、结论

建议把这次参考拆成两类能力：

1. **模型能力接入**：通过 LibTV 官方 Remote MCP 接入 HappyWan，不直接抓网页、不逆向私有接口。
2. **生产方法融合**：把“长镜头直出、多模态参考锁、Agent 自动拆分镜、Skills 约束专业流程、画布式生产、逐镜验收”融入现有 AI 导演和短剧制片台。

不建议复制一个 LibTV，也不建议新增一个与 `/director` 平行的视频创作模式。言智的定位应是**导演、项目事实源和验收入口**，LibTV 是**媒体生成与画布执行引擎**。

首个落地场景选择短剧。当前 `DramaWorkbench`、`DramaProductionStudio`、`drama_project`、镜头生产包和 3D 演播首帧已经形成完整链路，新增 HappyWan 长镜头能力的改造成本最低、产品差异也最明显。

## 二、两篇文章的产品信号

两篇文章实测的是同一个产品组合，不是单纯的文生视频按钮：

| 能力 | 文章中的表现 | 对言智的启发 |
| --- | --- | --- |
| 长镜头直出 | 单次最长 45 秒，减少拼接和角色漂移 | 镜头模型要从“单镜 3~8 秒”扩展到“短镜 / 长镜”双模式 |
| 多模态参考 | 最多约 70 个参考，覆盖人物、场景、道具和风格 | 参考资产必须成为结构化生产事实，而不是散落在提示词里 |
| Agent 生产 | Agent 读取剧本、加载制作规范、拆分镜、生成资产 | 复用 `storyboardAgent`，增强为可调用外部媒体引擎的导演 |
| Skills | 动作导演、广告、长镜头等专业流程约束 | 新增影视创作 Skills，不让一次对话重新发明流程 |
| 画布 | 节点展示剧本、分镜、参考、生成任务和成片 | 映射到现有导演工作区/运行画布，不另造无限画布 |
| 表演与语言 | 情绪递进、动作连贯、多语种原声 | 验收要覆盖身份、动作、情绪、口型、语言和环境声 |
| 成本 | 文章称官方价约 0.60 元/秒，活动价可更低 | 生产前必须展示实时价格与预算上限，禁止静默重试付费任务 |

核心模式可以概括为：

```text
剧本 / 创意
  -> Agent 理解与任务拆解
  -> Skill 约束制作方法
  -> 分镜 / 锚点 / 参考矩阵
  -> 试拍与用户确认
  -> 长镜头或逐镜生成
  -> 按证据验收
  -> 回写项目 / 剪辑台 / 交付
```

## 三、言智现状

### 已经具备

| 能力 | 当前入口 |
| --- | --- |
| AI 导演工作台 | `packages/ui/src/views/DramaWorkbench.vue` |
| 短剧项目、角色、场景、分镜和产物 | `packages/shared/src/drama/production.ts` |
| 单镜生产包与首帧交接 | `buildDramaShotPromptPack` |
| 分集生产计划、调用预算和验收集 | `buildDramaEpisodeProductionPlan` |
| 3D 场景预演和演播帧 | `DramaSceneStudio.vue`、`drama-3d.ts` |
| 项目和真实产物回写 | `drama_project` 内置工具 |
| 视频生成工具 | `api_video_generate`、`api_video_status` |
| AI 导演智能体和 Skills | `storyboardAgent`、Skill 商店、Skill 蒸馏 |
| 外部 MCP | stdio、SSE、Streamable HTTP |
| OAuth 安全底座 | 企业 MCP Provider、PKCE、加密 Token、刷新和撤销 |
| 剪辑与素材回写 | `ClipWorkbench`、关联剪辑工程、素材库 |

### 主要缺口

| 缺口 | 影响 |
| --- | --- |
| 个人 MCP 连接器没有 OAuth 2.1 动态注册/授权 UI | 无法像 Codex 一样一键连接 LibTV |
| Streamable HTTP 未完整处理 `Mcp-Session-Id`、协议版本和事件恢复 | 与远程 MCP 的长会话可能不稳定 |
| 工具调用没有统一的 20 分钟级后台任务契约 | 45 秒生成和批量镜头容易占住对话或超时 |
| 镜头模型最高只表达 8 秒能力 | 无法自然描述 20~45 秒长镜头 |
| 参考素材没有结构化角色与数量校验 | 多参考能力无法复用，也无法防止错绑 |
| 验收只看“是否产出文件” | 不能证明人物一致、动作连贯、原声和口型合格 |
| 没有外部任务的幂等键、恢复和费用证据 | 断线后容易重复发起付费生成 |

## 四、目标架构

```text
言智导演工作台
  ├─ 项目事实源：剧本 / 分镜 / 角色 / 场景 / 产物 / 审批
  ├─ 生产计划：镜头模式 / 时长 / 参考预算 / 费用上限
  ├─ 验收中心：身份 / 动作 / 情绪 / 音频 / 语言 / 连续性
  └─ Agent + Skills
        │
        ▼
LibTV Video Engine Adapter
  ├─ OAuth 2.1：动态注册 / PKCE / Token 加密 / 刷新
  ├─ Remote MCP：doctor / target_project / upload / models
  ├─ Task Gateway：幂等键 / 进度 / 暂停或恢复 / 产物核验
  └─ Normalizer：LibTV 节点与媒体 -> 言智 shot / output
        │
        ▼
LibTV Remote MCP
  ├─ HappyWan / Seedance / Kling / Hailuo / Wan 等动态模型
  ├─ 图片、视频、音频、角色、声音和资产
  ├─ 画布节点、剧本、分镜、时间线和导出
  └─ 用户自己的 LibTV 项目
```

### 边界原则

- 言智保存项目、审批、费用、镜头证据和本地交付；LibTV 保存或处理其画布中的执行副本。
- 所有模型和参数通过 `search_models`、`get_model` 和当前工具 schema 动态发现，不写死 `HappyWan`。
- 不在前端直接持有 LibTV OAuth Token，不把 Token 写进聊天、日志或项目 JSON。
- 不通过浏览器自动化绕过 LibTV 登录、配额或付费流程；官方 Remote MCP 不可用时明确报错。
- 外部任务必须使用稳定 `idempotency_key`；断线后先按原任务 ID 回读，不重新发起付费生成。

## 五、产品形态

### 1. 导演总览层

继续使用现有作品库和四阶段：剧本、资产、提案、分集。

在提案阶段增加“执行引擎”：

- 言智原生媒体通道。
- LibTV 连接器。
- 单镜试拍、长镜头、整集生产。
- 模型、时长、画幅、语言、原生音频和参考预算。

没有完成 LibTV 授权时显示“未连接”，不把连接按钮藏进设置深处。

### 2. 沉浸生产层

进入一集或一个镜头后，只显示当前制作工作面：

- 左侧：场次、镜号、镜头状态和连续性提示。
- 中间：当前剧本、分镜、镜头时间轴、参考矩阵和视频预览。
- 右侧：AI 导演、当前 Skill、任务进度和费用。

不把项目库、模型列表、技能市场、资产市场同时铺在同一屏。文章中的画布能力映射到现有导演运行画布，不新增平行入口。

### 3. 参考矩阵

每个镜头维护结构化参考包：

```ts
type DramaReferenceRole =
  | 'character-identity'
  | 'character-outfit'
  | 'character-action'
  | 'scene'
  | 'prop'
  | 'style'
  | 'first-frame'
  | 'last-frame'
  | 'audio'
  | 'video-motion';

interface DramaMediaReference {
  id: string;
  role: DramaReferenceRole;
  nodeId?: string;
  file?: string;
  url?: string;
  label: string;
  required: boolean;
  source: 'project' | 'user' | 'generated' | 'external';
}
```

生成前按当前模型契约校验：

- 支持哪些参考类型。
- 最多多少项。
- 图片、视频和音频是否有单独时长/大小限制。
- 首尾帧、人物身份和产品身份是否冲突。
- 模型实际支持的时长、分辨率和音频能力。

### 4. 生产前确认

“开始生成”前固定展示：

- 执行引擎和真实模型名称。
- 生产范围：镜头、场次或整集。
- 预计时长、参考数和输出规格。
- 实时价格、预计费用和项目预算余量。
- 原生音频、语言、口型、字幕和环境声策略。
- 当前 Skill 与失败回退方案。

试拍与批量生产分开授权。超出预算、视频参考包含敏感素材或需要重新付费重试时再次确认。

### 5. 验收层

视频有文件不等于镜头完成。每个镜头至少记录以下证据：

- 身份一致：人物、服装、关键道具。
- 动作连续：出手、接招、碰撞、落点和镜头跟随。
- 情绪连续：起始状态、递进和收束。
- 空间连续：轴线、方向、光源和场景布局。
- 音频一致：对白、口型、语言、环境声和音乐。
- 技术规格：时长、分辨率、帧率、编码和文件完整性。
- 成本证据：模型、参数、任务 ID、实际费用或不可得说明。

验收结果写回 `DramaShot.outputs` 或新的证据字段，不能只保存在聊天气泡里。

## 六、核心数据契约

### 1. 扩展镜头生产模式

现有：

```ts
type DramaShotRenderMode = 'still-motion' | 'image-to-video' | 'text-to-video';
```

建议改为：

```ts
type DramaShotRenderMode =
  | 'still-motion'
  | 'image-to-video'
  | 'text-to-video'
  | 'reference-to-video'
  | 'long-take-video';
```

`long-take-video` 不是固定 45 秒，而是“当前模型单次可生成且内容不需要切镜”的最长连续段。具体上限来自模型契约。

### 2. 制作配方

在 `DramaProposalRecipe` 中增加可选字段，兼容旧项目：

```ts
interface DramaEngineRecipe {
  engine: 'native' | 'libtv';
  platformId?: string;
  modelKey?: string;
  maxDurationSec?: number;
  maxReferences?: number;
  nativeAudio?: boolean;
  supportedLanguages?: string[];
  inputKinds?: Array<'text' | 'image' | 'video' | 'audio'>;
  pricing?: {
    currency: 'CNY';
    perSecond?: number;
    source: 'provider-live' | 'manual' | 'unknown';
  };
}
```

旧项目缺少这些字段时继续使用当前配方，不做批量迁移。

### 3. 外部任务

```ts
interface DramaExternalRenderTask {
  id: string;
  shotId: string;
  engine: 'libtv';
  projectId?: string;
  nodeId?: string;
  taskId?: string;
  idempotencyKey: string;
  status: 'queued' | 'running' | 'review' | 'completed' | 'failed' | 'cancelled';
  modelKey?: string;
  requestedDurationSec?: number;
  referenceCounts?: Record<string, number>;
  estimatedCostCny?: number;
  actualCostCny?: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}
```

外部任务挂在镜头或剧集下，而不是只挂在会话里。应用重启后仍能恢复状态和展示失败原因。

## 七、MCP 接入设计

### P0：官方 Remote MCP

新增内置连接器模板，而不是让用户手工填写：

- 名称：LibTV
- 地址：`https://mcp.liblib.tv/mcp`
- 协议：Streamable HTTP
- 授权：OAuth 2.1 Authorization Code + PKCE
- 动态客户端注册：`https://mcp.liblib.tv/register`
- 资源：`https://mcp.liblib.tv/mcp`

需要补全现有 MCP Client：

1. 连接前读取 `/.well-known/oauth-protected-resource`。
2. 读取 `/.well-known/oauth-authorization-server`。
3. 支持动态客户端注册，不要求用户手工填写 client ID/secret。
4. 每用户独立授权；Token、刷新 Token 和过期时间加密落库。
5. 保存并回传 `Mcp-Session-Id`。
6. 发送 `MCP-Protocol-Version`，必要时支持事件 ID 恢复。
7. 捕获 `WWW-Authenticate` 中的资源元数据地址，刷新失败时转为“需要重新授权”。
8. 对长任务提供后台任务包装，不依赖单次模型轮次一直挂起。

### P1：LibTV 工具适配

优先支持以下稳定的业务动作，工具名以运行时实际 schemas 为准：

- 身份与连接：`doctor`、能力发现。
- 项目：`list_projects`、`create_project`、`target_project`、项目快照。
- 模型：`search_models`、`get_model`、视频模型推荐。
- 素材：上传票据、真实字节上传、完成上传、写入画布。
- 生成：图片、视频、音频和长任务状态。
- 画布：节点、连线、分组、读取与更新。
- 结果：节点检查、媒体检查、导出和交付清单。

不要在业务代码里复制 LibTV 官方 Skill 的大段专有内容。应用内只内置言智自己的流程 Skill，并通过 MCP instructions 与实时 schema 获取官方最新契约；如果允许分发，再按官方仓库许可导入对应 Skill。

## 八、Skills 设计

建议新增五个影视创作 Skill：

| Skill | 用途 |
| --- | --- |
| `video-long-take` | 把剧本拆成连续动作节拍，判断是否真的适合长镜头，并锁定时空连续性 |
| `video-performance` | 情绪递进、微表情、对白节奏、多语言和口型策略 |
| `video-action-director` | 一招一接、碰撞、镜头跟随、动作落点和环境音 |
| `video-product-ad` | 产品身份、Logo/文字、材质微距、品牌调性和同一产品贯穿 |
| `video-shot-review` | 按身份、动作、情绪、音频、语言、连续性和成本给出验收证据 |

每个 Skill 必须遵守：

- 先探测当前模型能力，不假定 HappyWan 一定存在某个参数。
- 生成前给出镜头计划、参考清单和预算。
- 不把“调用成功”当作“效果合格”。
- 失败时保留已有产物，先恢复原任务，不盲目重复付费生成。
- 用户明确指定模型、时长或语言时优先使用用户参数。

## 九、分期落地

### P0：可连接、可生成、可回写

范围：

- LibTV Remote MCP 一键授权和 Token 安全管理。
- 模型动态发现，不硬编码 HappyWan。
- 在导演提案阶段选择 LibTV。
- 当前镜头生产包转换为 LibTV 生成请求。
- 外部任务落库、进度展示、幂等和失败恢复。
- 视频产物回写 `DramaShot.outputs`，进入审核与剪辑素材库。

验收：

- 新用户可从导演台完成 LibTV 授权，不需要填写 client ID。
- 断开应用或重启服务后能看到原任务，不会重复提交。
- 生成结果能预览、下载、回写镜头并进入剪辑工程。
- 授权过期时显示重新授权入口，不泄露 Token。

### P1：长镜头、多参考和专业 Skill

范围：

- `reference-to-video` 与 `long-take-video`。
- 参考矩阵和模型契约校验。
- 45 秒级时长的动态能力展示，不写死。
- 原生音频、多语言、情绪表演和动作导演 Skills。
- 预算预估、试拍、批量授权和费用证据。
- 7 项验收清单与“局部重做 / 整镜重拍”动作。

验收：

- 同一人物在三类场景和至少两个动作段中保持身份与服装一致。
- 产品广告中的产品轮廓、材质、Logo 和包装文字保持稳定。
- 长镜头中的方向、轴线、光源和环境声连续。
- 参考数超过模型上限时在本地阻止生成并说明可删除项。

### P2：项目级生产与规模化

范围：

- 剧本、分镜、角色、时间和节点与 LibTV 项目的受控同步。
- 多模型同一提示词对比。
- 时间戳编辑、局部重生成、配音和字幕变体。
- 多语言版本矩阵与广告 A/B 变体。
- 批量任务队列、部分失败重试和成本报表。
- 移动端任务进度、审片和批准。

不进入首期：

- 完整复刻 LibTV 无限画布。
- 用户脚本插件或任意节点代码执行。
- 自动抓取 LibTV 网页接口。
- 无上限批量自动跑付费生成。

## 十、UI 关键状态

每个镜头必须有明确的生产状态：

- 未配置：缺模型、授权、参考或制作配方。
- 待试拍：已生成计划和预算，尚未扣费。
- 生成中：显示真实任务、阶段和已等待时间。
- 待验收：视频已返回，但未通过证据检查。
- 需重做：指出具体失败项，允许局部或整镜重做。
- 已通过：产物、证据、模型和费用都完整。
- 已失效：外部项目或素材变更后，需要重新核验。

所有按钮使用现有设计系统与 Lucide 图标；不新增营销式大卡片、不把生成按钮放在不可达区域、不在移动端展示过密画布。

## 十一、安全、费用与合规

- LibTV Token 按用户加密存储，日志和错误统一脱敏。
- 首次连接说明提示词、图片和音视频会上传至第三方服务。
- 生成真人、品牌、字体、音乐和影视素材时提示用户确认授权与肖像权。
- 不绕过登录、验证码、配额、付费或地区限制。
- 所有费用均以平台实时结果和实际账单为准；文章价格只做调研参考。
- 对外部来源临时 URL 及时下载到应用管理目录，避免把签名 URL长期写入项目。
- 涉及商业广告和出海素材时，语言、地区文化和敏感元素必须有独立复核。

## 十二、推荐决策

推荐按以下顺序推进：

1. 先完成 LibTV Remote MCP 连接器和导演台单镜回写。
2. 再把长镜头与多参考纳入镜头生产模式。
3. 随后补齐动作、表演、广告和验收 Skills。
4. 最后再做项目级双向画布同步和批量生产。

这个顺序能最快验证“真实模型是否可用、成本是否可控、产物是否值得进入现有剪辑流程”，同时避免一开始就复制外部平台。

