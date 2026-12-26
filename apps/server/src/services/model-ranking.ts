// 模型自动调度排序的唯一口径。
//
// 显式传入/显式绑定的模型永远由调用方优先处理；进入自动候选后，模型平台里配置的
// priority 必须先于各业务自己的默认偏好生效。priority 相同（默认均为 0）时，调用方
// 保留原有 `is_default`、时间、内置策略等次级排序，不改变旧行为。

export interface ModelPriorityLike {
  priority?: unknown;
}

export function modelPriorityValue(row: ModelPriorityLike | null | undefined): number {
  const value = Number(row?.priority);
  return Number.isFinite(value) ? value : 0;
}

export function comparePriorityValues(a: unknown, b: unknown): number {
  const aValue = Number(a);
  const bValue = Number(b);
  return (Number.isFinite(bValue) ? bValue : 0) - (Number.isFinite(aValue) ? aValue : 0);
}

export function compareModelPriority(
  a: ModelPriorityLike | null | undefined,
  b: ModelPriorityLike | null | undefined,
): number {
  return comparePriorityValues(modelPriorityValue(a), modelPriorityValue(b));
}

/** SQL ORDER BY 片段：只能传固定内部别名（如 m / model）。 */
export function modelPriorityOrderSql(alias = ''): string {
  const column = alias ? `${alias}.priority` : 'priority';
  return `COALESCE(${column}, 0) DESC`;
}
