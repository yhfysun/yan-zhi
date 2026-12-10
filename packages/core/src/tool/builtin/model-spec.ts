// model_spec 内置工具 —— 按主题查 YGeo-Pipe 语言参考。
//
// 为什么不把整份语法塞进 model_eval 的 description：语法有 8 个主题，
// 全量注入每轮都要花上下文；按主题查只在需要时取，且能拿到更完整的说明。

import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { toolError } from '../result';
import { ygeo } from '@yan-zhi/shared';

export class ModelSpecTool implements BuiltInTool {
  name = 'model_spec';

  description =
    '查 YGeo-Pipe 建模语言的语法参考。不传 topic 时返回主题索引；'
    + '传 topic 返回该主题全文（basics / primitives / transforms / features / selectors / queries / constraints / exports）。'
    + '写 model_eval 脚本前不确定语法就先查这里。';

  inputSchema = {
    type: 'object',
    properties: {
      topic: {
        type: 'string',
        enum: [...ygeo.YGEO_SPEC_TOPICS],
        description: '主题；缺省返回索引',
      },
    },
    required: [],
  };

  async execute(args: Record<string, unknown>): Promise<McpCallResult> {
    try {
      const topic = args.topic ? String(args.topic) : '';
      if (!topic) {
        const lines = [
          'YGeo-Pipe 主题索引（用 model_spec(topic=...) 取全文）：',
          ...ygeo.specIndex().map((e) => `- ${e.topic}：${e.summary}`),
          '★ 语言只提供参数化特征，不做通用布尔与 B-Rep/STEP。',
        ];
        return { content: [{ type: 'text', text: lines.join('\n') }] };
      }
      const text = ygeo.specText(topic as ygeo.YGeoSpecTopic);
      return { content: [{ type: 'text', text }] };
    } catch (e) {
      return toolError(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
