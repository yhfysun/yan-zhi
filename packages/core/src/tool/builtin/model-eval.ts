// model_eval 内置工具 —— 执行 YGeo-Pipe 建模脚本，产出 GLB / SVG / OBJ / STL 与几何事实摘要。
//
// 范式对齐 build_chart_dsl：模型只给脚本与产物格式，网格数据**不进模型上下文**；
// 结果里的 [ypart] 标记由前端拦截渲染。
//
// 硬约束 2：摘要与产物都带 geometryOnly 标记。工具只报告几何事实
// （尺寸 / 体积 / 拓扑 / 壁厚 / 间隙），不得声称可制造、可施工或已通过结构复核。

import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { toolError } from '../result';
import { ygeo } from '@yan-zhi/shared';
import {
  type PartFile,
  formatPartMarker,
  parseOutputFormats,
  summarizeParts,
  writeModelArtifactsOnSurface,
} from './model-kernel';

export class ModelEvalTool implements BuiltInTool {
  name = 'model_eval';

  description =
    '执行 YGeo-Pipe 建模脚本，产出参数化三维模型与几何事实摘要（网格数据不进上下文）。'
    + '脚本形如 `flange = box(120, 80, 12) | hole(12, at=[(-40,-20,6)]) | bevel(outer_rim, 2)`；'
    + '语法用 model_spec 按主题查（basics / primitives / transforms / features / selectors / queries / constraints / exports）。'
    + 'out 一次请求多个产物（glb / svg / obj / stl），减少来回轮次；缺省 glb + svg。'
    + 'strict=true 时违反脚本里声明的约束会拒绝执行，不产出半成品。'
    + '★ 内核只做参数化特征（孔 / 倒角 / 圆角 / 抽壳），不做通用布尔，也不做 B-Rep/STEP；'
    + '产物只表达几何事实，不含公差、工艺与结构复核。';

  inputSchema = {
    type: 'object',
    properties: {
      script: { type: 'string', description: 'YGeo-Pipe 脚本源码' },
      name: { type: 'string', description: '产物名称（语义化，如 法兰盘）；缺省 model' },
      out: {
        description: '产物格式，可为数组或单个字符串；可选 glb / svg / obj / stl，缺省 ["glb","svg"]',
      },
      strict: { type: 'boolean', description: '严格模式：违反声明约束时拒绝执行（缺省 false）' },
    },
    required: ['script'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      const workspaceDir = (ctx?.workspaceDir || '').trim();
      if (!workspaceDir) return toolError('Error: 没有会话工作目录，无法落盘模型产物');

      const script = String(args.script || '');
      if (!script.trim()) return toolError('Error: script 不能为空；语法见 model_spec');

      const name = String(args.name || 'model').trim() || 'model';
      const formats = parseOutputFormats(args.out);
      const outputs = formats.length > 0 ? formats : (['glb', 'svg'] as const);
      const strict = args.strict === true;

      const { model, violations } = ygeo.runPipe(script, { strict });

      const written = await writeModelArtifactsOnSurface(workspaceDir, name, model, outputs);
      const file: PartFile = {
        version: 1,
        geometryOnly: true,
        name,
        units: model.units,
        partCount: model.parts.length,
        partFile: written.partFile,
        outputs: written.outputs,
        parts: summarizeParts(model),
        observations: model.observations,
        violations: violations.map((v) => v.message),
        createdAt: Date.now(),
      };

      const lines = [
        `已生成模型：${name}（${model.parts.length} 个部件，单位 ${model.units}）`,
        `part_file: ${file.partFile}`,
        ...Object.entries(written.outputs).map(([fmt, p]) => `${fmt}_file: ${p}`),
        ...file.parts.map(
          (p) =>
            `部件 ${p.name}：尺寸 ${p.boundingBox.size.join(' × ')}，体积 ${p.volume}，`
            + `${p.watertight ? '水密' : '非水密'}，最小壁厚 ${p.wallThickness.min}`,
        ),
        // ★ 检查全通过时不追加冗余诊断，省上下文
        ...(file.violations.length > 0 ? [`约束违反 ${file.violations.length} 条：`, ...file.violations] : []),
        'geometry_only: true（仅几何事实，不含公差/工艺/结构复核）',
        formatPartMarker(file),
      ];
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (e) {
      return toolError(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
