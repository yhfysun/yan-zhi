// Octop 对照优化 ④（2026-12-11）：字段级证据核验。
//
// 背景：召回会注入"词面高重合但答非所问"的记忆——典型如「问负责人电话，却召回签字人」。
// 文章据此把误注入压到 0%。本模块只在【注入侧做减法】：当 query 明确索要某类"有固定值形态"的
// 字段（电话/邮箱/链接/日期/数量上限等）时，剔除正文里根本不含该类型具体值的候选，宁空勿错。
//
// 安全边界（避免误伤正常排障）：
//  - 采用"白名单式弃权"——只有当 query 高置信命中某字段意图、且该类型有可靠值形态正则时才生效；
//  - 候选只要满足【任一】被索要类型的值存在性即放行，取最温和口径；
//  - 不触碰写入侧，不改 content，不改分数；纯过滤。

/** 字段意图：query 触发词 → 该字段"值存在性"正则 */
interface FieldRule {
  key: string;
  /** query 是否在意此类字段（索要意图） */
  intent: RegExp;
  /** 候选正文是否真含该类型的具体值 */
  value: RegExp;
}

const FIELD_RULES: FieldRule[] = [
  {
    key: 'phone',
    intent: /(电话|手机号?|座机|联系方式|联系电话|tel(?:ephone)?|mobile)/i,
    value: /(1[3-9]\d{9})|((?:\+?86[\-\s]?)?\d{3,4}[\-\s]?\d{7,8})|(\d{3}[\-\s]\d{4}[\-\s]\d{4})/,
  },
  {
    key: 'email',
    intent: /(邮箱|邮件地址|电子信箱|e-?mail)/i,
    value: /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/,
  },
  {
    key: 'url',
    intent: /(链接|网址|地址(?!.*电)|url|域名|看板地址|文档地址)/i,
    value: /(https?:\/\/[^\s]+|www\.[^\s]+)/i,
  },
  {
    key: 'date',
    intent: /(日期|截止|到期|生效|时间点是?|几号|哪天|deadline|due)/i,
    value: /(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}|\d{1,2}月\d{1,2}日|\d{1,2}[/.-]\d{1,2})/,
  },
  {
    key: 'quantity',
    intent: /(上限|限额|额度|保留期|数量|多少个?|几天|多久|阈值|容量|大小|频次|报销额|额度是)/i,
    value: /\d+\s*(天|日|个|次|元|块|万|k|K|M|G|MB|GB|%|％|个月|年|小时|分钟)?/,
  },
];

/** 检测 query 索要了哪些字段类型 */
export function detectFieldIntents(query: string): string[] {
  const q = String(query || '');
  if (!q.trim()) return [];
  return FIELD_RULES.filter((r) => r.intent.test(q)).map((r) => r.key);
}

/**
 * 字段级证据过滤：返回通过核验的候选子集。
 * @param query 用户本轮问题
 * @param items 已打分排序的召回候选（需含 content 字段）
 * @returns 过滤后的候选；query 无字段意图时原样返回
 */
export function filterByFieldAssertion<T extends { content: string }>(
  query: string,
  items: T[],
): T[] {
  const intents = detectFieldIntents(query);
  if (!intents.length || !items.length) return items;
  const rules = FIELD_RULES.filter((r) => intents.includes(r.key));
  return items.filter((it) => {
    const c = it.content || '';
    // 候选只要含【任一】被索要字段类型的具体值即保留，宁松勿严以免误伤
    return rules.some((r) => r.value.test(c));
  });
}
