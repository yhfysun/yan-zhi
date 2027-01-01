/**
 * 模型下拉跨全平台取数守门（2026-12-05 用户实报：「两个平台啊怎么只有一个」）
 *
 * 现象：候选池配了两个平台，桌面端模型下拉只显示一个平台（AGNES 6 个模型）。
 * 根因：poolEntries（GET /api/model-pools 的 effective）确实含两个平台，但反查完整 Model
 *       对象用的是 platformStore.models —— 这份共享缓存被 loadModels(pid) 整体替换成
 *       单平台清单（设置页切平台 / 进平台详情页都会触发）→ 另一个平台的条目 find 不到，
 *       在 effectivePoolGroups 里被 continue 跳过，且不报错。
 *       同一份缓存还是「显示全部模型」的 modelGroups / chatModels 数据源，同样只剩一个平台。
 * 修法：两处统一走候选池自己的跨全平台清单 poolModelsOf(modelPoolStore, ...)，
 *       并在下拉展开时幂等 ensureModels() 把独立清单拉下来。
 *
 * 判据：静态断言一律剥注释后再匹配（注释里出现同一个词会假绿）；核心取数逻辑真跑。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { poolModelsOf } from '../../utils/model-pools';

const UI_SRC = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(UI_SRC, p), 'utf8');

/** 剥注释：整行注释与块注释，保留行尾注释所在行的代码 */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, '')
   .replace(/<!--[\s\S]*?-->/g, ' ');

/** 从锚点起取固定长度片段（覆盖函数开头，避开顶层 } 缩进差异） */
function snippet(src: string, anchor: string, len = 1000): string {
  const i = src.indexOf(anchor);
  expect(i, `★ 找不到锚点: ${anchor}`).toBeGreaterThan(-1);
  return src.slice(i, i + len);
}

describe('① 候选池分组反查必须用跨全平台清单', () => {
  const code = strip(read('components/chat/ChatInputArea.vue'));
  const fn = snippet(code, 'const effectivePoolGroups = computed');

  it('★ 数据源是 poolModelsOf(modelPoolStore, platformStore.models)', () => {
    expect(fn).toMatch(/const all\s*=\s*poolModelsOf\(\s*modelPoolStore\s*,\s*platformStore\.models\s*\)/);
  });

  it('★ 不得直接把 platformStore.models 赋给 all（旧病根）', () => {
    expect(fn).not.toMatch(/const all\s*=\s*platformStore\.models/);
  });

  it('★ 展开下拉时独立预热候选池全量清单（共享缓存被污染后救不回来）', () => {
    expect(code).toMatch(/void modelPoolStore\.ensureModels\(\)/);
  });

  it('★ 每次展开下拉都强制重拉生效池（不能停在旧快照）', () => {
    const fn = snippet(code, 'async function loadPoolForAgent', 1800);
    expect(fn).toMatch(/async function loadPoolForAgent\(agentId: string,\s*force = false\)/);
    expect(code).toMatch(/if\s*\(\s*poolAgentId\.value\s*\)\s*void\s+loadPoolForAgent\(poolAgentId\.value,\s*true\)/);
  });
});

describe('② 「显示全部模型」的全量分组走同一份清单', () => {
  const code = strip(read('composables/chat/useChat.ts'));
  const fn = snippet(code, 'const chatModels = computed');

  it('★ chatModels 不再直吃 platformStore.models', () => {
    expect(fn).toMatch(/modelDisplayModels\.value\.filter\(/);
    expect(fn).not.toMatch(/=\s*platformStore\.models\.filter/);
    const display = snippet(code, 'const modelDisplayModels = computed', 180);
    expect(display).toMatch(/poolModelsOf\(\s*modelPoolStore\s*,\s*platformStore\.models\s*\)/);
  });

  it('★ modelGroups 按 chatModels 自身分组，不遍历 platformStore.platforms（共享平台不漏组）', () => {
    const mg = snippet(code, 'const modelGroups = computed', 900);
    expect(mg).toMatch(/for \(const m of chatModels\.value\)/);
    expect(mg).not.toMatch(/platformStore\.platforms\s*\.map/);
  });
});

describe('④ 平台名取后端返回值，不能只靠本地平台列表反查', () => {
  const code = strip(read('components/chat/ChatInputArea.vue'));

  it('★ llm/vision 两槽位 map 都保留后端给的 platformName', () => {
    const fn = snippet(code, 'async function loadPoolForAgent', 1400);
    expect((fn.match(/platformName: e\.platformName/g) || []).length).toBe(2);
  });

  it('★ 分组名优先用 e.platformName，再回退本地平台名/id', () => {
    const g = snippet(code, 'const effectivePoolGroups = computed', 1400);
    expect(g).toMatch(/platformName:\s*e\.platformName \|\| platformStore\.platforms\.find/);
  });
});

describe('③ 真跑：共享缓存被单平台污染时两个平台都能反查到', () => {
  const agnes = { id: 'm-agnes', modelId: 'agnes-6', platformId: 'p-agnes' } as any;
  const other = { id: 'm-other', modelId: 'other-1', platformId: 'p-other' } as any;
  const polluted = [agnes];        // loadModels('p-agnes') 之后的共享缓存
  const independent = [agnes, other]; // 候选池自己拉的 /platforms/all-models

  it('★ 独立清单已加载 → 返回全量，第二个平台不会在反查时丢失', () => {
    const all = poolModelsOf({ allModels: independent, modelsLoaded: true } as any, polluted);
    expect(all.map((m) => m.platformId)).toEqual(['p-agnes', 'p-other']);
    const poolEntries = [
      { modelId: 'm-agnes', platformId: 'p-agnes' },
      { modelId: 'm-other', platformId: 'p-other' },
    ];
    const found = poolEntries.map((e) => all.find((m) => m.id === e.modelId));
    expect(found.every(Boolean)).toBe(true);
  });

  it('独立清单未加载时才回退共享缓存（冷启动短暂态，展开后 ensureModels 补齐）', () => {
    expect(poolModelsOf({ allModels: [], modelsLoaded: false } as any, polluted)).toBe(polluted);
  });
});

describe('⑤ 切换模型与消息模型标签都跟随跨平台全量清单', () => {
  it('onModelChange 必须从 chatModels 查找，不能漏掉独立清单里的跨平台模型', () => {
    const code = strip(read('composables/chat/useChat.ts'));
    const fn = snippet(code, 'function onModelChange(modelId: string)', 800);
    expect(fn).toMatch(/const model\s*=\s*chatModels\.value\.find\(/);
    expect(fn).not.toMatch(/platformStore\.models\.find/);
  });

  it('消息卡片解析模型别名时使用跨平台展示清单', () => {
    const code = strip(read('components/chat/ChatMessageList.vue'));
    expect(code).toMatch(/resolveModelDisplayName\(modelDisplayModels\.value,\s*conv\?\.modelId\)/);
    expect(code).toMatch(/resolveModelDisplayName\(modelDisplayModels\.value,\s*msg\?\.modelId\)/);
  });

  it('故障转移后同步落库和前端消息标签', () => {
    const server = strip(readFileSync(resolve(UI_SRC, '../../../apps/server/src/llm-task-manager.ts'), 'utf8'));
    const store = strip(read('stores/chat.ts'));
    expect(server).toMatch(/updateMessageModel\(activeAssistantMsgId,\s*next\.model\.id\)/);
    expect(server).toMatch(/updateMessageModel\(assistantMsgId,\s*nextId\)/);
    expect(server).toMatch(/type:\s*'task:model_switched'[\s\S]{0,220}messageId:/);
    expect(store).toMatch(/case 'task:model_switched':[\s\S]{0,700}modelId:\s*String\(event\.toModelId\)/);
  });

  it('故障转移是内部优化：不弹窗、不逐个试完所有模型（2027-01-01）', () => {
    const store = strip(read('stores/chat.ts'));
    const server = strip(readFileSync(resolve(UI_SRC, '../../../apps/server/src/llm-task-manager.ts'), 'utf8'));
    expect(store).not.toContain('已自动切换备用模型继续执行');
    expect(server).toMatch(/MAX_FAILOVER_CANDIDATES\s*=\s*2/);
    expect(server).toMatch(/\.slice\(0,\s*MAX_FAILOVER_CANDIDATES\)/);
    expect(server).toMatch(/failFastIfModelUnreachable/);
  });

  it('消息卡片与轨迹记录显示真实模型名，hover 展示平台明细', () => {
    const list = strip(read('components/chat/ChatMessageList.vue'));
    const traj = strip(read('views/TrajectoryView.vue'));
    const helper = read('utils/model-display.ts');
    expect(helper).toContain('resolveModelHoverInfo');
    expect(helper).toContain('平台：');
    expect(list).toMatch(/:content="messageModelHover\(/);
    expect(list).not.toContain('agent-card-model-fix');
    expect(traj).toContain('stepModelChip');
    expect(traj).toContain('tv-model-chip');
  });
});
