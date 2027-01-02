// 构图参考目录（2027-01-02；依据 nevertoday/350-layout-compositions 公开目录）
// ★ 合规：仅作提示词素材编号索引，绝不返回参考图冒充生成结果；不触碰生图模型选择/额度链路
// （见 docs/CodeGraph与智造设计生图稳定性规范.md）。
export interface CompositionItem {
  code: number;
  name: string;
  category: string;
  topic: string;
  hint: string;
}

export const COMPOSITION_CATEGORIES = [
  '构图逻辑', '视觉原则', '出版广告', '字体网格', '网页 UI', '影视画面', '中国传统', '演示文稿',
] as const;

export const COMPOSITION_CATALOG: CompositionItem[] = [
  { code: 1, name: '三分法构图', category: '构图逻辑', topic: '经典法则与空间留白', hint: '主体置于三分线交点，保留视线空间' },
  { code: 2, name: '黄金比例构图', category: '构图逻辑', topic: '经典法则与空间留白', hint: '按 1:1.618 划分主次区域' },
  { code: 13, name: '负空间构图', category: '构图逻辑', topic: '经典法则与空间留白', hint: '大面积留白突出单一主体' },
  { code: 14, name: '框中框构图', category: '构图逻辑', topic: '经典法则与空间留白', hint: '用前景结构围出内框' },
  { code: 15, name: '引导线构图', category: '构图逻辑', topic: '经典法则与空间留白', hint: '线条把视线引向主体' },
  { code: 16, name: '居中构图', category: '构图逻辑', topic: '重心 / 线条 / 轴线', hint: '主体居中，强调对称与稳定' },
  { code: 17, name: '偏心构图', category: '构图逻辑', topic: '重心 / 线条 / 轴线', hint: '重心偏离中轴制造张力' },
  { code: 18, name: '对称构图', category: '构图逻辑', topic: '重心 / 线条 / 轴线', hint: '左右或上下镜像对称' },
  { code: 23, name: '对角线构图', category: '构图逻辑', topic: '重心 / 线条 / 轴线', hint: '沿对角线组织主体产生动势' },
  { code: 31, name: 'X 形构图', category: '构图逻辑', topic: '字母形与曲线', hint: '交叉结构汇聚于视觉中心' },
  { code: 35, name: 'Z 形构图', category: '构图逻辑', topic: '字母形与曲线', hint: '视线沿 Z 字折返阅读' },
  { code: 39, name: '波浪形构图', category: '构图逻辑', topic: '字母形与曲线', hint: '连续曲线营造节奏感' },
  { code: 87, name: '视觉层级', category: '视觉原则', topic: '层级与对比', hint: '明确主次大小与对比关系' },
  { code: 96, name: '网格对齐', category: '视觉原则', topic: '秩序与对齐', hint: '元素对齐统一栅格基线' },
  { code: 142, name: '杂志封面版式', category: '出版广告', topic: '封面与海报', hint: '大标题 + 主视觉 + 信息带' },
  { code: 165, name: '瑞士网格排版', category: '字体网格', topic: '国际主义风格', hint: '严格栏宽与无衬线字重对比' },
  { code: 240, name: '卡片式仪表盘', category: '网页 UI', topic: '仪表盘布局', hint: '固定筛选项 + 卡片网格独立滚动' },
  { code: 261, name: '侧栏 + 主画布', category: '网页 UI', topic: '工作台布局', hint: '导航与内容分离，主画布铺满' },
  { code: 315, name: '三分法镜头', category: '影视画面', topic: '镜头构图', hint: '人物置于三分线，保留运动空间' },
  { code: 332, name: '留白意境', category: '中国传统', topic: '山水画构图', hint: '以虚代实，留白承载气韵' },
  { code: 339, name: '左右对称章法', category: '中国传统', topic: '传统版式', hint: '中轴对称，讲求均衡' },
  { code: 345, name: '金字塔结构', category: '演示文稿', topic: '信息组织', hint: '结论先行，论据分层支撑' },
];

export function searchCompositions(keyword: string, category?: string): CompositionItem[] {
  const q = keyword.trim().toLowerCase();
  return COMPOSITION_CATALOG.filter((c) => {
    if (category && category !== '全部' && c.category !== category) return false;
    if (!q) return true;
    return String(c.code) === q || String(c.code).padStart(3, '0') === q
      || c.name.toLowerCase().includes(q) || c.topic.toLowerCase().includes(q) || c.hint.includes(q);
  });
}

/** 把选中的构图编号拼成可直接注入生图提示词的指令片段 */
export function buildCompositionPrompt(codes: number[]): string {
  const picked = COMPOSITION_CATALOG.filter((c) => codes.includes(c.code));
  if (!picked.length) return '';
  const lines = picked.map((c, i) => `${i + 1}. 编号 ${String(c.code).padStart(3, '0')}「${c.name}」：${c.hint}`);
  return `构图参考（按编号试排）：\n${lines.join('\n')}\n一次生成 ${picked.length} 版用于对比，仅以实际生成图作为结果。`;
}
