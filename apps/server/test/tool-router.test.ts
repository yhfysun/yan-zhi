// P2-1 测试：动态工具路由（services/tool-router.ts，纯函数零 DB 依赖）
import { describe, it, expect } from 'vitest';
import { estimateCompactToolSchemaTokens } from '../src/services/tool-schema-diet.js';
import {
  extractTaskKeywords,
  scoreToolRelevance,
  dynamicToolRoute,
  TOOL_ROUTE_THRESHOLD,
  TOOL_ROUTE_CORE,
} from '../src/services/tool-router.js';

const t = (name: string, description = '') => ({ function: { name, description } });

describe('extractTaskKeywords', () => {
  it('中英混合：拉丁词 ≥2 保留，CJK 保留单字', () => {
    const kws = extractTaskKeywords('抓取 Playwright 报价 数据');
    expect(kws).toContain('抓取');
    expect(kws).toContain('playwright');
    expect(kws).toContain('报');
  });
  it('空文本 → 空数组（无信号不裁的判据）', () => {
    expect(extractTaskKeywords('')).toEqual([]);
    expect(extractTaskKeywords(undefined)).toEqual([]);
  });
});

describe('scoreToolRelevance', () => {
  it('名字命中权重（+5）高于描述命中（+1）', () => {
    const kws = ['news'];
    expect(scoreToolRelevance('web_news_search', '', kws))
      .toBeGreaterThan(scoreToolRelevance('web_search', 'searches news', kws));
  });
  it('描述命中封顶 +10（防长描述刷分）', () => {
    const kws = Array.from({ length: 30 }, (_, i) => `kw${i}`);
    const desc = kws.map((k) => `关于${k}的说明`).join(' ');
    expect(scoreToolRelevance('some_tool', desc, kws)).toBeLessThanOrEqual(10);
  });
});

describe('dynamicToolRoute', () => {
  it('不超阈值 → 原样返回（不裁）', () => {
    const tools = Array.from({ length: 10 }, (_, i) => t(`tool_${i}`));
    const r = dynamicToolRoute(tools, '调研 playwright', { threshold: TOOL_ROUTE_THRESHOLD });
    expect(r.tools).toHaveLength(10);
    expect(r.dropped).toEqual([]);
  });

  it('超阈值：核心集与 custom_/mcp_ 全保留，其余按相关性裁到阈值', () => {
    const coreTools = [...TOOL_ROUTE_CORE].map((n) => t(n));
    const customs = [t('custom_abc_mytool'), t('mcp_xx__query')];
    // 40 个与任务无关的候选 → 应被裁掉大半
    const noise = Array.from({ length: 40 }, (_, i) => t(`plugin_misc_${i}`, '无关功能'));
    const hot = t('web_price_monitor', '抓取报价 价格监控 报价');
    const tools = [...coreTools, ...customs, ...noise, hot];
    const r = dynamicToolRoute(tools, '帮我做 报价 价格监控', {});
    expect(r.tools.length).toBeLessThanOrEqual(TOOL_ROUTE_THRESHOLD);    // 核心集一个不少
    for (const c of [...coreTools, ...customs]) {
      expect(r.tools).toContainEqual(c);
    }
    // 高相关工具存活
    expect(r.tools).toContainEqual(hot);
    // 被裁的都在 dropped 里且确实是噪声
    expect(r.dropped.length).toBeGreaterThan(0);
    expect(r.dropped.every((n) => n.startsWith('plugin_misc_'))).toBe(true);
  });

  it('桌面操作族不再无条件豁免，按相关性/预算参与裁剪', () => {
    const coreTools = [...TOOL_ROUTE_CORE].map((n) => t(n));
    const desktop = Array.from({ length: 14 }, (_, i) => t(`plugin_computer-use__tool_${i}`, '桌面元素操作'));
    const r = dynamicToolRoute([...coreTools, ...desktop], '帮我发微信给张三');
    expect(r.tools.length).toBeLessThanOrEqual(TOOL_ROUTE_THRESHOLD);
    expect(r.dropped.length).toBeGreaterThan(0);
    expect(r.dropped.some((n) => n.startsWith('plugin_computer-use__'))).toBe(true);
  });

  it('无任务文本 → 不裁（无信号不做主观决策）', () => {
    const tools = Array.from({ length: 60 }, (_, i) => t(`tool_${i}`));
    const r = dynamicToolRoute(tools, undefined);
    expect(r.tools).toHaveLength(60);
    expect(r.dropped).toEqual([]);
  });

  it('核心集已超阈值 → 核心/custom 全保留，仅裁非核心噪声', () => {
    const coreTools = [...TOOL_ROUTE_CORE, ...Array.from({ length: 30 }, (_, i) => `custom_x${i}`)].map((n) => t(n));
    const r = dynamicToolRoute([...coreTools, t('noise_a', '无关')], '随便');
    for (const c of coreTools) expect(r.tools).toContainEqual(c);
    expect(r.dropped).toEqual(['noise_a']);
  });

  it('中文长 schema 超 token 预算时继续裁低相关非核心工具，核心集不丢', () => {
    const coreTools = [...TOOL_ROUTE_CORE].map((n) => ({
      function: { name: n, description: '核心工具', parameters: { type: 'object', properties: { p: { type: 'string', description: '参数' } } } },
    }));
    const heavy = (name: string, kw: string) => ({
      function: {
        name,
        description: `${kw} 执行复杂操作`.repeat(40),
        parameters: { type: 'object', properties: { path: { type: 'string', description: '文件路径'.repeat(40) } } },
      },
    });
    const hot = heavy('hot_task', '报价');
    const cold = heavy('cold_task', '报价');
    const noise = Array.from({ length: 10 }, (_, i) => t(`unrelated_${i}`, '与任务无关'));
    const tools = [...coreTools, hot, cold, ...noise];
    const resident = coreTools.reduce((s, item) => s + estimateCompactToolSchemaTokens(item), 0);
    const oneHeavy = estimateCompactToolSchemaTokens(hot);
    const r = dynamicToolRoute(tools, '帮我做报价', { tokenBudget: resident + oneHeavy + 10 });
    for (const c of coreTools) expect(r.tools).toContainEqual(c);
    expect(r.tools.filter((x) => x.function.name === 'hot_task' || x.function.name === 'cold_task')).toHaveLength(1);
    expect(r.dropped.some((n) => n === 'hot_task' || n === 'cold_task')).toBe(true);
  });

  it('低信号泛化文本不再塞满非核心工具（相关性门槛 ≥2）', () => {
    const coreTools = [...TOOL_ROUTE_CORE].map((n) => t(n));
    // 描述与任务文本零重合（得分 0 < 门槛 2）；过往「处理任务相关事项」会被 CJK 单字命中刷分
    const vague = Array.from({ length: 30 }, (_, i) => t(`misc_${i}`, '执行标准化内部校验'));
    const r = dynamicToolRoute([...coreTools, ...vague], '帮我处理一个任务');
    expect(r.tools).toHaveLength(TOOL_ROUTE_CORE.size);
    expect(r.dropped).toHaveLength(30);
  });

  it('角色主能力 minimumTools 保底优先占位，且仍受阈值与 token 预算约束', () => {
    const coreTools = [...TOOL_ROUTE_CORE].map((n) => t(n));
    const primary = ['browser_click', 'browser_type', 'browser_get_tabs'].map((n) => t(n, '浏览器操作'));
    const filler = Array.from({ length: 20 }, (_, i) => t(`filler_${i}`, '浏览器操作 浏览器操作'));
    const tools = [...coreTools, ...primary, ...filler];
    const r = dynamicToolRoute(tools, '帮我处理一个任务', { minimumTools: ['browser_click', 'browser_type', 'browser_get_tabs'] });
    for (const n of ['browser_click', 'browser_type', 'browser_get_tabs']) {
      expect(r.tools.map((x) => x.function.name), n).toContain(n);
    }
    expect(r.tools.length).toBeLessThanOrEqual(TOOL_ROUTE_THRESHOLD);
    // 保底项占掉预算后，多余的同分 filler 仍被裁掉
    expect(r.dropped.length).toBeGreaterThan(0);
    // 预算耗尽时保底项也跳过，不突破 tokenBudget
    const tiny = dynamicToolRoute(tools, '帮我处理一个任务', {
      minimumTools: ['browser_click', 'browser_type', 'browser_get_tabs'],
      tokenBudget: 10,
    });
    expect(tiny.tools.map((x) => x.function.name)).toEqual([...TOOL_ROUTE_CORE]);
  });
});
// 追加 coreNames 豁免用例（2026-12-31 pageAgent 工具面分级）
describe('coreNames 豁免（pageAgent 分级激活）', () => {
  const t = (name: string, description = '') => ({ function: { name, description } });
  const coreNames = new Set(['browser_click', 'browser_type', 'file_read', 'browser_run_script']);

  it('已激活命名空间的工具不被相关性二次裁掉（激活不能白做）', () => {
    const tools = [
      t('browser_click', '点击页面元素'),
      t('browser_run_script', '在页面执行脚本，批量提取数据'),
      t('browser_run_recipe', '执行站点配方，确定性完成整站流程'),
      t('file_read', '读取本地文件内容'),
      ...Array.from({ length: 25 }, (_, i) => t(`filler_${i}`, '杂项能力')),
    ];
    const r = dynamicToolRoute(tools, '帮我处理一个任务', {
      threshold: 20,
      tokenBudget: 3000,
      coreNames,
    });
    const names = r.tools.map((x) => x.function.name);
    expect(names, 'coreNames 内工具不得被裁').toEqual(expect.arrayContaining(['browser_click', 'browser_run_script', 'file_read']));
    expect(names, '不在豁免集且无相关性的工具被裁').not.toContain('browser_run_recipe');
  });

  it('threshold 低于常驻面时不裁（提前返回）', () => {
    const tools = Array.from({ length: 30 }, (_, i) => t(`tool_${i}`));
    const r = dynamicToolRoute(tools, '随便什么任务', { threshold: 46, coreNames });
    expect(r.dropped).toEqual([]);
    expect(r.tools).toHaveLength(30);
  });
});
