/**
 * 模型候选池：前端分组口径 + 元数据唯一实现（model-candidate-pools P4 收口）。
 *
 * 背景（用户实报 2026-10-13）：
 *   「？？？平台级别的设置不了？进入管理按钮没用啊。。。」+「设置页面都有问题了？」
 *   —— 截图表现为**候选池下拉全空**、提示文字与「保存候选池」挤在一行。
 *
 * 两个真实根因（都已修）：
 *   ① **数据源错**：候选池选项原先取自 `platformStore.models`，而 `loadModels(pid)`
 *      会**整体替换**这份共享缓存为单平台清单（设置页切平台 / 平台详情页进详情都会触发）
 *      ⇒ 候选池要跨所有平台选，却被喂了单平台（甚至为空）的清单 ⇒ 下拉全空。
 *      正解：候选池走 `useModelPoolStore.allModels` 自己的独立全量清单。
 *   ② **口径漂移**：四个视图各写一份「按槽位过滤」与 `POOL_LABELS`
 *      （设置页漏了平台 `llm_enabled` 过滤；智能体编辑漏了 `visible` 过滤；
 *       智能体编辑的 label 带「候选」后缀 → 80px 下折行 + placeholder 出现「视觉候选 候选」）。
 *      正解：收口到本文件 = 唯一实现。
 *
 * ★ 为什么分两段测：
 *   ① 纯函数真跑（本文件）：过滤是"作用在哪个对象上"的判定，错了不报错、只是筛空 —— 必须真跑。
 *   ② 组件接线静态断言：纯函数对了，宿主 .vue 仍可能没用它（写了 helper 没人调 = 摆设）。
 *      Settings/Agents/AgentEditDialog 依赖 pinia/vue-router，vitest(node) 下
 *      无法直接挂载，故采用与 views/modelFilter.test.ts 一致的"读源码结构断言"范式。
 *
 * ★ 2026-10-13 第二处语义修正（用户指正：「候选是智能体平台啊不是大模型平台啊」）：
 *   候选池的第二层是「**智能体平台**」（/agents 页，所有智能体的默认池，跨供应商可选），
 *   **不是**「模型平台」（/models 页 = 百炼/agnes 这类大模型供应商）。
 *   旧实现以 platform 表为 L2 ⇒ 逼用户按供应商拆配置，且入口挂在 /models 上，用户找不到。
 *   现：入口在 /agents；两层都是 app_config 单例（agent_platform_model_pools / model_pools）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  POOL_SLOTS,
  POOL_LABELS,
  MODEL_ROUTING_OPTIONS,
  isEffectiveModel,
  groupModelsForSlot,
  flatModelsForSlot,
  poolOptionLabel,
} from './model-pools';
import type { Model, Platform } from '@yan-zhi/shared';

const here = path.dirname(fileURLToPath(import.meta.url));
const UI_SRC = path.resolve(here, '..');
/** 剥注释：只剥整行注释与块注释，保留行尾注释所在行的代码（见 TESTING-NOTES） */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');
const read = (rel: string) => strip(readFileSync(path.join(UI_SRC, rel), 'utf8'));

// ---------- 夹具 ----------
const P = (id: string, name: string, llmEnabled?: boolean): Platform => ({
  id, name, protocol: 'openai', apiUrl: 'https://x', apiKeyEnc: '',
  status: 'healthy', llmEnabled, createdAt: 0,
});
const M = (o: Partial<Model> & { id: string; platformId: string }): Model => ({
  modelId: o.id, type: 'llm', contextWindow: null, enabled: true, isDefault: false, ...o,
} as Model);

const PLATFORMS = [
  P('p1', '平台一'),
  P('p2', '平台二'),
  P('p3', '已关闭LLM调用', false), // llm_enabled=false → 平台下模型对候选池不可见
];

const MODELS = [
  // llm 槽位：普通 llm（纯文本）
  M({ id: 'a-plain', platformId: 'p1', type: 'llm' }),
  // vision 槽位：llm + vision 能力（视作 llm 但有媒体能力 → **不进** llm 槽，见 matchesModelSlot）
  M({ id: 'b-vision', platformId: 'p1', type: 'llm', capabilities: ['vision'] }),
  // image 槽位
  M({ id: 'c-image', platformId: 'p2', type: 'image', capabilities: ['image'] }),
  // video 槽位
  M({ id: 'd-video', platformId: 'p2', type: 'video', capabilities: ['video'] }),
  // 各种应被排除的
  M({ id: 'e-disabled', platformId: 'p1', type: 'llm', enabled: false }),
  M({ id: 'f-hidden', platformId: 'p1', type: 'llm', visible: false }),
  M({ id: 'g-platform-off', platformId: 'p3', type: 'llm' }),
  M({ id: 'h-embedding', platformId: 'p2', type: 'embedding' }),
];

const llmEnabled = (p: Platform) => p.llmEnabled !== false;
const enabledOf = new Map(PLATFORMS.map((p) => [p.id, llmEnabled(p)]));

describe('POOL_SLOTS / POOL_LABELS · 元数据唯一实现', () => {
  it('槽位顺序固定 llm → vision → image → video（顺序即语义：后端回退链按它遍历）', () => {
    expect([...POOL_SLOTS]).toEqual(['llm', 'vision', 'image', 'video']);
  });

  it('★ 槽位短名必须短 —— 「智能体编辑」弹窗 label-width 仅 80px', () => {
    // 反例：曾用「生视频候选」（5 字）→ 80px 下折成两行，且 placeholder 拼出「视觉候选 候选」
    for (const slot of POOL_SLOTS) {
      const label = POOL_LABELS[slot];
      expect(label.length, `${slot} 的槽位名过长会折行`).toBeLessThanOrEqual(3);
      expect(label).not.toMatch(/候选/); // 后缀由 placeholder 负责，避免重复
    }
    expect(POOL_LABELS.video).toBe('生视频');
  });

  it('★ 候选池视图都从 utils/model-pools 取 POOL_LABELS，不得再有本地副本', () => {
    for (const f of [
      'views/Settings.vue', 'views/Agents.vue',
      'components/AgentEditForm.vue',
    ]) {
      const src = read(f);
      expect(src, `${f} 未从 utils/model-pools 导入 POOL_LABELS`).toMatch(
        /import\s*\{[^}]*POOL_LABELS[^}]*\}\s*from\s*['"][^'"]*utils\/model-pools['"]/,
      );
      // 本地再写一份 Record 定义 = 漂移源头（这正是修复前的病根）
      expect(src, `${f} 仍存在本地 POOL_LABELS 定义`).not.toMatch(
        /const\s+POOL_LABELS\s*[:=]/,
      );
    }
  });

  it('★ 候选池不得出现在「模型平台」页（/models 及其详情页）—— 那是大模型供应商，不是第二层', () => {
    // 用户 2026-10-13 指正：候选池的第二层是「智能体平台」(/agents)，不是「模型平台」(/models)。
    // 模型平台页只该有"这个供应商下有哪些模型"，不该有候选池配置。
    for (const f of ['views/Models.vue', 'views/PlatformDetail.vue']) {
      const src = read(f);
      expect(src, `${f} 不该再引用候选池（POOL_SLOTS/POOL_LABELS/openPools/savePools）`).not.toMatch(
        /POOL_SLOTS|POOL_LABELS|openPools|savePools|modelPoolStore/,
      );
    }
  });

  it('★ 智能体平台页（/agents）必须提供候选池入口，且写的是 agent-platform 层', () => {
    const src = read('views/Agents.vue');
    expect(src, '智能体平台页缺候选池入口按钮').toMatch(/@click="openPools"/);
    expect(src, '未从 utils/model-pools 导入 POOL_LABELS').toMatch(/POOL_LABELS/);
    // 保存必须走 store 的 agent-platform 出口（不是旧的 per-platform 出口）
    expect(src, '未调用 saveAgentPlatform').toMatch(/saveAgentPlatform\s*\(/);
    expect(src, '仍在使用已废弃的 savePlatform/loadPlatform').not.toMatch(/savePlatform\s*\(|loadPlatform\s*\(/);
  });
});

describe('模型池路由策略 · 顺序、健康与模型优先级', () => {
  it('策略取值稳定，默认行为不改变现有顺序语义', () => {
    expect(MODEL_ROUTING_OPTIONS.map((option) => option.value))
      .toEqual(['priority', 'health', 'modelPriority', 'cost']);
  });

  it('健康状态只作为模型选项后缀，不修改模型本身', () => {
    const model = M({ id: 'm1', platformId: 'p1', alias: '主力模型' });
    expect(poolOptionLabel(model, 'healthy')).toBe('主力模型');
    expect(poolOptionLabel(model, 'degraded')).toContain('不稳定');
    expect(poolOptionLabel(model, 'cooling')).toContain('冷却中');
  });

  it('非零模型优先级显示在候选池选项里，便于配置时直接比较', () => {
    const model = M({ id: 'm2', platformId: 'p1', alias: '本地模型', priority: 80 });
    expect(poolOptionLabel(model, 'healthy')).toContain('优先级 80');
  });

  it('三层候选池配置都提供同一组路由策略，并读取健康状态', () => {
    for (const file of ['views/Settings.vue', 'views/Agents.vue', 'components/AgentEditForm.vue']) {
      const src = read(file);
      expect(src, `${file} 缺少路由策略入口`).toContain('MODEL_ROUTING_OPTIONS');
      expect(src, `${file} 缺少健康状态标签`).toContain('poolOptionLabel');
    }
  });

  it('候选池 store 单独拉取健康快照，保存结构保留 routing', () => {
    const src = read('stores/model-pool.ts');
    expect(src).toContain('/model-pools/health');
    expect(src).toMatch(/healthByModelId/);
    expect(src).toMatch(/v\.routing\s*===\s*'priority'/);
    expect(src).toMatch(/v\.routing\s*===\s*'health'/);
    expect(src).toMatch(/v\.routing\s*===\s*'modelPriority'/);
    expect(src).toMatch(/v\.routing\s*===\s*'cost'/);
  });
});

describe('isEffectiveModel · 生效模型口径（须与后端 loadEffectiveModels 一致）', () => {
  it('enabled + visible + 平台 llm_enabled 同时满足才生效', () => {
    expect(isEffectiveModel(MODELS[0], (pid) => enabledOf.get(pid) !== false)).toBe(true);
    expect(isEffectiveModel(MODELS[4], (pid) => enabledOf.get(pid) !== false), 'enabled=false').toBe(false);
    expect(isEffectiveModel(MODELS[5], (pid) => enabledOf.get(pid) !== false), 'visible=false').toBe(false);
    expect(isEffectiveModel(MODELS[6], (pid) => enabledOf.get(pid) !== false), '平台 llm_enabled=false').toBe(false);
  });

  it('visible 未声明（undefined/null）视为可见 —— 存量数据多为缺列', () => {
    const m = M({ id: 'x', platformId: 'p1', type: 'llm' });
    delete (m as any).visible;
    expect(isEffectiveModel(m, () => true)).toBe(true);
  });
});

describe('groupModelsForSlot · 按槽位分组（跨平台）', () => {
  it('llm 槽：收 llm 类型且无「媒体」能力者；vision 不是媒体能力 ⇒ 视觉模型同时在 llm 槽', () => {
    // ★ 槽位**可重叠**是有意为之（与后端 matchesSlot 同源）：
    //   `matchesModelSlot` 里 hasMedia 只看 image/video，vision 模型既能当视觉模型、
    //   也能当普通对话模型 —— 若强行互斥，「视觉候选」配了模型后普通对话就没模型可用。
    const groups = groupModelsForSlot(MODELS, PLATFORMS, 'llm');
    const ids = groups.flatMap((g) => g.models.map((m) => m.id));
    expect(ids).toEqual(['a-plain', 'b-vision']);
  });

  it('vision 槽：收 llm + vision 能力', () => {
    const ids = groupModelsForSlot(MODELS, PLATFORMS, 'vision').flatMap((g) => g.models.map((m) => m.id));
    expect(ids).toEqual(['b-vision']);
  });

  it('image / video 槽：按 type 或能力命中', () => {
    expect(groupModelsForSlot(MODELS, PLATFORMS, 'image').flatMap((g) => g.models.map((m) => m.id))).toEqual(['c-image']);
    expect(groupModelsForSlot(MODELS, PLATFORMS, 'video').flatMap((g) => g.models.map((m) => m.id))).toEqual(['d-video']);
  });

  it('天材 GPT 即使原始类型是 llm，也出现在生图模型后台候选里', () => {
    const gpt = M({ id: 'gpt-6.2-sol-wm', platformId: 'p1', type: 'llm', capabilities: ['reasoning'] });
    const ids = groupModelsForSlot([...MODELS, gpt], PLATFORMS, 'image')
      .flatMap((g) => g.models.map((m) => m.id));
    expect(ids).toContain('gpt-6.2-sol-wm');
  });

  it('★ 分组保留平台归属与平台名（跨平台时下拉要按平台分组显示）', () => {
    const groups = groupModelsForSlot(MODELS, PLATFORMS, 'image');
    expect(groups[0].platformId).toBe('p2');
    expect(groups[0].platformName).toBe('平台二');
  });

  it('★ 传入 platformId 时只列该平台模型（平台级候选池的边界）', () => {
    const ids = flatModelsForSlot(MODELS, PLATFORMS, 'llm', 'p1').map((m) => m.id);
    expect(ids).toEqual(['a-plain', 'b-vision']); // p1 下两个 llm 类型模型；p2 的 c-image 不在内
    expect(flatModelsForSlot(MODELS, PLATFORMS, 'image', 'p1')).toEqual([]); // p1 无生图模型
    expect(flatModelsForSlot(MODELS, PLATFORMS, 'image', 'p2').map((m) => m.id)).toEqual(['c-image']);
  });

  it('★ llm_enabled=false 的平台，其模型在所有槽位都不出现（与后端读路径一致）', () => {
    const all = POOL_SLOTS.flatMap((s) => groupModelsForSlot(MODELS, PLATFORMS, s).flatMap((g) => g.models.map((m) => m.id)));
    expect(all).not.toContain('g-platform-off');
    expect(all).not.toContain('h-embedding'); // embedding 不属于任何槽位
  });
});

describe('候选池数据源 · 必须独立于 platformStore.models', () => {
  it('★ 候选池视图都以 poolModelsOf 作为数据源（不得直吃 platformStore.models）', () => {
    // 修复前病根：loadModels(pid) 会把 store.models 整体替换成单平台清单 → 候选池下拉变空
    for (const f of [
      'views/Settings.vue',
      'views/Agents.vue',
      'components/AgentEditForm.vue',
    ]) {
      const src = read(f);
      expect(src, `${f} 未使用 poolModelsOf 兜底数据源`).toMatch(/poolModelsOf\s*\(/);
    }
  });

  it('★ 候选池 store 自己拉全量模型（/platforms/all-models），且幂等', () => {
    const src = read('stores/model-pool.ts');
    expect(src).toMatch(/allModels/);
    expect(src).toMatch(/ensureModels\s*\(/);
    expect(src).toMatch(/\/platforms\/all-models/);
    // 不做永久缓存：每次按需重拉（并发去重），否则平台新增模型后下拉永远停在旧清单
    expect(src).not.toMatch(/if\s*\(\s*modelsLoaded\.value\s*\)\s*return/);
    expect(src).toMatch(/if\s*\(\s*!modelsInflight\s*\)/);
  });

  it('★ 候选池 store 的第二层是 agentPlatform（应用级单例），不再按 platformId 存字典', () => {
    const src = read('stores/model-pool.ts');
    expect(src, '缺少 agentPlatformPools').toMatch(/agentPlatformPools/);
    expect(src, '缺少 saveAgentPlatform').toMatch(/saveAgentPlatform/);
    // 已废弃的 per-platform 出口不得残留
    expect(src, '仍残留 platformPools 字典').not.toMatch(/platformPools/);
    expect(src, '仍残留 savePlatform / loadPlatform / platformPoolOf').not.toMatch(
      /savePlatform|loadPlatform|platformPoolOf/,
    );
    // 写出口必须打 agent-platform 端点（与后端路由一致）
    expect(src, '未调用 /model-pools/agent-platform').toMatch(/\/model-pools\/agent-platform/);
  });

  it('★ 候选池取数路径不得调用 loadModels(单平台)（会污染共享缓存）', () => {
    // ★ 必须切片：`onMounted` 里的 `loadModels(platformId.value)` 在平台详情页是**合法**的
    //   （模型卡片本来就要按平台拉），只有候选池取数路径才禁止。
    //   对整文件断言会把合法调用一起判红 —— 断言范围不锁死 = 假红。
    const cases: [string, string, string][] = [
      ['views/Agents.vue', 'async function openPools', 'async function savePools'],
      ['stores/model-pool.ts', 'async function ensureModels', 'async function load'],
    ];
    for (const [f, startAnchor, endAnchor] of cases) {
      const src = read(f);
      const start = src.indexOf(startAnchor);
      expect(start, `${f} 未找到锚点 ${startAnchor}`).toBeGreaterThan(-1);
      const end = src.indexOf(endAnchor, start + startAnchor.length);
      const body = src.slice(start, end > 0 ? end : undefined);
      expect(body, `${f} 的候选池取数路径不应调用 loadModels(单平台)`).not.toMatch(/loadModels\s*\(/);
    }
  });
});

describe('渲染接线 · 设置页排版与候选池入口', () => {
  it('★ 设置页：说明收进 hover 图标，保存按钮已去掉、改动自动保存', () => {
    const src = read('views/Settings.vue');
    expect(src).toMatch(/class="pool-global-tip-icon"/);
    expect(src).toMatch(/<el-tooltip\s+content="顺序即优先级/);
    expect(src).not.toMatch(/class="pool-global-hint"/);
    expect(src).not.toMatch(/保存候选池/);
    expect(src).toMatch(/autoSave\(\(\) => globalPools\.value/);
  });

  it('★ 设置页候选池：槽位 auto-fit 填满整行，不固定 2 列留半边空白', () => {
    const src = read('views/Settings.vue');
    expect(src).toMatch(/class="pool-global-slots"/);
    expect(src).toMatch(/\.pool-global-slots\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(240px,\s*1fr\)\)/);
    expect(src).toMatch(/\.pool-global-grid\s*\{[^}]*max-width:\s*100%/);
  });

  it('★ 智能体平台页（/agents）候选池弹窗：说明"对所有智能体生效" + 按平台分组 + 有保存出口', () => {
    const src = read('views/Agents.vue');
    expect(src, '弹窗缺说明（用户就是分不清"智能体平台"和"模型平台"才报的障）').toMatch(/pool-dialog-hint/);
    expect(src, '候选池选项未按平台分组').toMatch(/el-option-group/);
    expect(src, '保存未走 store 出口').toMatch(/saveAgentPlatform\s*\(/);
  });

  it('★ 智能体编辑：placeholder 里「候选」只出现一次（不得「视觉候选 候选」）', () => {
    const src = read('components/AgentEditForm.vue');
    // 精确截出 placeholder 那一行（锚点必须带 POOL_LABELS，别用整文件 toMatch —— 注释里也有「候选」）
    const line = src.split('\n').find((l) => l.includes('placeholder=') && l.includes('POOL_LABELS[slot]'));
    expect(line, '未找到候选池 placeholder 行').toBeTruthy();
    const occurrences = (line!.match(/候选/g) || []).length;
    expect(occurrences, `placeholder 里「候选」出现了 ${occurrences} 次：${line!.trim()}`).toBe(1);
    expect(line).toMatch(/\$\{POOL_LABELS\[slot\]\}候选：/);
  });
});
