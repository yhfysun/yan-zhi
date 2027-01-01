// @yan-zhi/shared - 全局共享类型与工具
export * from './types/index';
export * from './subscription';
export * from './app-guide';
export * from './calendar-holidays';
export * from './utils/index';
export * from './execution';
export * from './verify-ledger';
export * from './run-feedback';
export * from './video-review';
export * from './code-video';
export * from './page-assets/types';
export * from './page-assets/validate';
export * from './page-assets/builtins';
export * from './page-assets/runtime';
export * from './page-agent';
export * from './automation/types';
export * from './automation/validate';
// learning/v2 携带完整课程数据（约 15MB），只允许学习页面按子路径按需导入，
// 不能经共享总入口进入 Web/桌面首屏包。
export * from './learning/knowledge-game';
export * from './learning/v2-library';
// learning-content-pack 依赖 learning/v2（完整课程数据），同样只走子路径导入。
export type * from './learning/v2-types';
export * from './learning/visual-learning-scenes';
export * from './learning/visual-mode-packages';
// 视觉学习 · 参数化教学模型（ygeo 内核按 sceneId 现场生成）
export * from './learning/visual-learning-models';
// 视觉学习 · 热学/机械波/磁场合成场景模型（ThermalStage 等的数据契约）
export * from './learning/physics-stage-models';
// UI 直接引用的内核资产类型（geometry 主体经 ygeo 命名空间导出）
export type { KernelAsset, KernelAssetFacts } from './geometry/asset';

// 内置模型价格参考表（纯数据，与厂商目录同层）
// ★ P0 必备：没有价格数据 ⇒ 费用恒 ¥0 ⇒ 阈值永不触发（见 model-pricing-presets.ts 文件头）
export * from './model-pricing-presets';

// 内置模型厂商目录（纯数据，与价格表同层；页面宫格与服务端 from-preset 共用）
export * from './model-providers';

// 网页会话模型（无稳定公开 API 的页面聊天系统）
export * from './web-session';
export * from './phone-use';
export * from './mode-teams';
export * from './mode-agents';
export * from './office-templates';

// 周易测算纯函数库（纯函数、离线、seed 伪随机；断语只查白名单规则表）
export * from './zhouyi/index';

// M1 门禁卡 NFC 复制教学内核（模拟器与真机适配层共用同一份判定）
// ★ 导出名统一 m1/M1 前缀，避免与 utils/* 的同名导出经 export * 静默覆盖
export * from './m1-nfc/index';

// 记录中心：笔记/日记/账本/进货出货/时间与任务计划的模板和字典协议。
export * from './notes/index';

// 资讯中心：公开 RSS、应用内正文与证券行情共用同一套接口类型。
export * from './news/types';

// 短剧制片：作品、剧集、资产、导演站位、提案和分镜提示词拼装。
export * from './drama/index';
// 短剧 3D 预演 · 参数化道具（ygeo 内核）
export * from './drama/kernel-props';

// 小说工作室：长篇/短篇项目、章节、来源与图书馆发布链接。
export * from './story/index';

// 求职工作台：职业档案、岗位、评估、定制简历与面试故事。
export * from './career';

// 游戏工作室：工程清单、版本、证据链、素材许可与模板登记（plan.md §3.3 契约）。
export * from './game/index';
export * from './game/page-game-analysis';
// 游戏工作室 · 3D 资产生产（ygeo 内核）
export * from './game/kernel-assets';

// 嵌入式开发：模式↔课程契约、应用内串口引擎、板卡 profile、课程实验与判分
// （docs/嵌入式开发模式与课程方案-2026-12-08.md）。
// ★ 导出名已核对与既有模块无重名（Serial* / Embedded* / formatHex / sum8 / crc8 等）。
export * from './embedded/index';

// 智造设计：建筑空间规则本体。首包按江西农房口径提供硬约束检查。
export * from './design-ontology/jiangxi-rules';
export * from './design-ontology/design-site-metrics';
export * from './design-ontology/design-site-context-rules';
export * from './design-ontology/design-site-plan';
// 智造设计 · 服务端能力契约：地理编码结果、房间关系图、户型资源库。
// ★ 导出名带 Design 前缀，避免与其它模块经 export * 静默覆盖。
export * from './design-ontology/design-geocode';
export * from './design-ontology/design-room-graph';
export * from './design-ontology/design-floorplan-library';
export * from './design-ontology/design-floorplan-matching';
export * from './design-ontology/design-floorplan-template';
export * from './design-ontology/design-floorplan-svg';
export * from './design-ontology/design-asset-sites';
export * from './design-ontology/design-plan-solver';
// 智造设计 · 零件/装配语义对象与模型驱动入口（机械域从硬编码演示升级成真几何）。
// ★ 导出名带 Design 前缀，避免与其它模块经 export * 静默覆盖。
export * from './design-ontology/design-part';

// 建筑效果图 AI 出图提示词预设（单一真相源，服务端生图工具拼接用）。
export * from './design-ontology/design-render-presets';
// 智造设计 · 空间表达提示词编译器与表达任务契约。
export * from './design-ontology/design-prompt-compiler';
export * from './design-ontology/design-expression';
export * from './design-ontology/design-asset-manifest';
// 智造设计 · 路径 B：应用侧结构化几何条件与掩膜资产传输契约。
export * from './design-ontology/design-geometry-contract';

// 自研无头参数化几何内核（ygeo）：Agent 写 DSL → 几何事实 + GLB/SVG/OBJ/STL 产物。
// ★ 用命名空间导出：内核的 box / pipe / section / Model 等短名与既有模块重名风险高，
//   经 export * 平铺会静默覆盖（项目一贯判据）。统一走 ygeo.xxx。
export * as ygeo from './geometry/index';

// 视觉创作项目契约（VisualProject / VisualPlan / VisualTemplate / VisualAsset 与纯函数校验）。
// 所有导出均以 Visual 前缀命名，已全仓 grep 确认无同名冲突。
export * from './visual/visual-contracts';
export * as visualContracts from './visual/visual-contracts';
