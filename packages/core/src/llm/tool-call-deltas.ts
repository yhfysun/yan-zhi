import type { DeltaToolCall } from '@yan-zhi/shared';

/**
 * 将流式 tool_call 增量合并进按 index 分组的目标数组。
 *
 * OpenAI 兼容流通常把 id/name 和 arguments 拆在多个 chunk 里；非流式聚合必须按
 * index 合并，不能简单 append，否则一次工具调用会变成多条。
 */
export function mergeToolCallDeltas(target: DeltaToolCall[], incoming: DeltaToolCall[]): void {
  for (const delta of incoming) {
    const index = Number.isInteger(delta.index) ? Number(delta.index) : target.length;
    const current = target[index] || { index };
    target[index] = {
      ...current,
      ...(delta.id ? { id: delta.id } : {}),
      ...(delta.type ? { type: delta.type } : {}),
      function: {
        ...(current.function || {}),
        ...(delta.function?.name ? { name: delta.function.name } : {}),
        ...(delta.function?.arguments !== undefined
          ? { arguments: String(current.function?.arguments || '') + String(delta.function.arguments) }
          : {}),
      },
    };
  }
}
