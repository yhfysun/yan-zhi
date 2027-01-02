// 电商出海 7 步工作流模板（2027-01-02；依据 WorkBuddy+PixTV 案例）
// ★ 示例数据一律模拟，禁用真实商品或经营数据；生图/视频走现有额度校验链路，不返回占位图。
export interface CommerceStep {
  index: number;
  key: string;
  label: string;
  detail: string;
  tools: string[];
}

export const COMMERCE_STEPS: CommerceStep[] = [
  { index: 1, key: 'select', label: '选品算账', detail: '查需求与竞品，核算进货/包装/物流/平台费后的毛利', tools: ['Google Trends', 'Kalodata', '1688'] },
  { index: 2, key: 'team', label: '组 AI 团队', detail: '授权连接器，在对话中调用视觉/视频/表格能力', tools: ['连接器授权'] },
  { index: 3, key: 'selling-points', label: '评论找卖点', detail: '把买家高频问题结合规格生成多语种标题与卖点', tools: ['评论分析', '多语种文案'] },
  { index: 4, key: 'shots', label: '商品套图', detail: '白底主图 / 佩戴效果图 / 细节图 / 背面展示图并行生成', tools: ['构图参考库', '智造设计生图'] },
  { index: 5, key: 'video', label: '分镜带货视频', detail: '按 8 大营销模板写分镜与口播，逐镜生成', tools: ['分镜模板', '视频生成'] },
  { index: 6, key: 'inventory', label: '发货与库存', detail: '核单、查物流、按尺码管理库存避免断货', tools: ['店小秘', '17TRACK', '多维表格'] },
  { index: 7, key: 'review', label: 'A/B 复盘', detail: '对比两版开头的数据，给出下一轮投放结论', tools: ['数据对比'] },
];

export const COMMERCE_SHOT_TYPES = ['白底商品主图', '宠物佩戴效果图', '细节特写图', '背面打结展示图'] as const;
export const COMMERCE_VIDEO_TEMPLATES = [
  '痛点解决', '产品演示', '产品口播', '反应展示',
  '带货短剧', 'TVC 广告', 'UGC 种草', '开箱种草',
] as const;

export function buildCommerceWorkflow(enabledKeys?: string[]): CommerceStep[] {
  return enabledKeys ? COMMERCE_STEPS.filter((s) => enabledKeys.includes(s.key)) : [...COMMERCE_STEPS];
}
