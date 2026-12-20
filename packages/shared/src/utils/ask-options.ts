// 交互工具（ask_user / confirm_user）选项归一化。
// schema 要求 options 是字符串数组，但小模型（如 spark-x2.6-1.7b）高频写歪成两种形态：
//  1) 整段被双重编码成 JSON 字符串 "[{...}]"；
//  2) 数组元素写成 {label, description} 对象（照搬别的工具的格式）。
// 若直接 `Array.isArray ? map(String)`：对象元素会渲染成 "[object Object]"，
// 字符串形态会让整组选项被丢成 undefined → 退化成纯文本框。这里统一兜住，
// 保证弱模型的调用也能渲染出可点选项。UI 主面板与 IM 回传通道共用此函数。

function tryParseJsonArray(s: string): unknown[] | null {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** 归一化为去空的字符串数组；无有效项时返回 undefined。 */
export function normalizeAskOptions(raw: unknown): string[] | undefined {
  let list: unknown = raw;
  // 形态 1：字符串 → 尝试解析为数组；解析不出数组就当单个选项处理（非空时）
  if (typeof list === 'string') {
    const t = list.trim();
    if (!t) return undefined;
    const parsed = tryParseJsonArray(t);
    list = parsed ?? [t];
  }
  if (!Array.isArray(list)) return undefined;
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.trim()) out.push(item);
      continue;
    }
    if (item && typeof item === 'object') {
      // 形态 2：对象元素 → 取语义标签，依次兜底
      const o = item as Record<string, unknown>;
      const pick = [o.label, o.text, o.value, o.name, o.title, o.description].find(
        (v) => typeof v === 'string' && (v as string).trim(),
      );
      if (typeof pick === 'string') out.push(pick.trim());
      continue;
    }
    if (item != null && item !== '') out.push(String(item));
  }
  return out.length ? out : undefined;
}
