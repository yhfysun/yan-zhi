import { describe, expect, it } from 'vitest';
import {
  isComputerUseIntent,
  recallScore,
  recallTopK,
  tokenizeForRecall,
  type RecallCandidate,
} from '../src/services/context-recall.js';
import { dynamicToolRoute, TOOL_ROUTE_CORE, TOOL_ROUTE_THRESHOLD } from '../src/services/tool-router.js';

const candidates: RecallCandidate[] = [
  { key: 'sk_video', title: '短视频脚本', description: '生成分镜与口播文案', keywords: ['短视频', '分镜'] },
  { key: 'sk_wechat', title: '微信回复', description: '整理聊天并发送消息', keywords: ['微信', '聊天'] },
  { key: 'sk_sql', title: 'SQL 分析', description: '数据查询与报表', keywords: ['sql', '数据'] },
];

describe('上下文文本匹配召回', () => {
  it('中英混合分词覆盖英文词与中文 2-gram', () => {
    const t = tokenizeForRecall('帮我用 WeChat 发个消息');
    expect(t).toContain('wechat');
    expect(t).toContain('消'); // 单字兜底
    expect(t).toContain('消息'); // 2-gram
  });

  it('按任务文本召回相关 Skill，不相关的不进上下文', () => {
    const r = recallTopK(candidates, '用微信给客户发个消息', { topK: 2 });
    expect(r.hits.map((c) => c.key)).toContain('sk_wechat');
    expect(r.hits.map((c) => c.key)).not.toContain('sk_sql');
    expect(r.omitted).toBe(2);
  });

  it('关键词精确命中权重高于普通描述命中', () => {
    const tokens = tokenizeForRecall('微信');
    expect(recallScore(tokens, candidates[1])).toBeGreaterThan(recallScore(tokens, candidates[0]));
  });

  it('无任务文本 → 零召回、全部省略（不靠主观猜测）', () => {
    const r = recallTopK(candidates, undefined, { topK: 3 });
    expect(r.hits).toEqual([]);
    expect(r.omitted).toBe(candidates.length);
  });

  it('maxChars 限制召回目录总长', () => {
    const r = recallTopK(candidates, '微信 消息 聊天', { topK: 3, maxChars: 40 });
    expect(r.hits.length).toBeLessThan(3);
  });
});

describe('工具面召回与挂载边界', () => {
  it('核心集收敛到 L0 底座且阈值大于核心集（动态召回真正生效）', () => {
    expect(TOOL_ROUTE_THRESHOLD).toBeGreaterThan(TOOL_ROUTE_CORE.size);
    expect(TOOL_ROUTE_CORE.size).toBeLessThan(20);
    expect(TOOL_ROUTE_CORE.has('tool_catalog')).toBe(true);
    // 按需详情入口不再常驻核心集：由挂载 + tool_catalog 分类激活按需取得
    for (const n of ['api_kb_search', 'api_skill_get', 'api_rule_read', 'prompt_prune_sections']) {
      expect(TOOL_ROUTE_CORE.has(n), n).toBe(false);
    }
    for (const n of ['tool_list', 'tool_search', 'tool_detail', 'tool_activate']) {
      expect(TOOL_ROUTE_CORE.has(n), n).toBe(false);
    }
  });

  it('桌面操作族不再按意图无条件豁免，统一受分类激活/预算约束', () => {
    const t = (name: string, description = '') => ({ function: { name, description } });
    const tools = [
      ...[...TOOL_ROUTE_CORE].map((n) => t(n)),
      ...Array.from({ length: 20 }, (_, i) => t(`plugin_misc_${i}`, '无关')),
      ...Array.from({ length: 14 }, (_, i) => t(`plugin_computer-use__computer_op_${i}`, '桌面操作')),
    ];
    expect(isComputerUseIntent('帮我在微信发条消息')).toBe(true);
    const r = dynamicToolRoute(tools, '帮我在微信发条消息');
    expect(r.tools.length).toBeLessThanOrEqual(TOOL_ROUTE_THRESHOLD);
    expect(r.dropped.length).toBeGreaterThan(0);
    expect(r.dropped.some((n) => n.startsWith('plugin_computer-use__'))).toBe(true);
  });

  it('非桌面任务不保留无关 computer-use 工具', () => {
    const t = (name: string, description = '') => ({ function: { name, description } });
    const tools = [
      ...[...TOOL_ROUTE_CORE].map((n) => t(n)),
      ...Array.from({ length: 10 }, (_, i) => t(`plugin_computer-use__computer_op_${i}`, '桌面操作')),
      ...Array.from({ length: 20 }, (_, i) => t(`plugin_other_${i}`, '无关')),
    ];
    expect(isComputerUseIntent('写一段快速排序代码')).toBe(false);
    const r = dynamicToolRoute(tools, '写一段快速排序代码');
    expect(r.tools.filter((x) => x.function.name.startsWith('plugin_computer-use__'))).toEqual([]);
  });
});
