// model_inspect 内置工具 —— 读取 .ypart.json，回答几何事实问题。
//
// 为什么单独一个工具：model_eval 只回精简摘要；模型要继续推理（壁厚够不够、
// 两个零件有没有干涉、截面多大）时应当**按需查**，而不是让 eval 每次把全部事实塞进上下文。
// 支持只查指定部件（part），避免大装配体一次性吐全部数据。

import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { toolError } from '../result';
import { ygeo } from '@yan-zhi/shared';
import { assertInWorkspace, readModelFileOnSurface } from './model-kernel';

const QUERIES = ['measures', 'section', 'clearance', 'contact', 'planes', 'symmetry', 'features'] as const;
type Query = typeof QUERIES[number];

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export class ModelInspectTool implements BuiltInTool {
  name = 'model_inspect';

  description =
    '查询模型的几何事实（不产出文件）。part_file 传 model_eval 返回的 .ypart.json 路径。'
    + `query 可选：${QUERIES.join(' / ')}；缺省 measures。`
    + 'measures=尺寸/体积/面积/拓扑/壁厚；section=某高度截面环数与净面积（需 part 与 z）；'
    + 'clearance=两零件最小间隙（需 a 与 b）；contact=全部零件两两的接触关系；'
    + 'planes=共面面组；symmetry=镜像对称性；features=构造期记录的特征（孔/倒角/抽壳）。'
    + '传 part 可只查一个部件（大装配体省上下文）。'
    + '★ 结果只表达几何事实，不含公差、工艺与结构复核。';

  inputSchema = {
    type: 'object',
    properties: {
      part_file: { type: 'string', description: 'model_eval 返回的 .ypart.json 绝对路径' },
      query: { type: 'string', enum: [...QUERIES], description: '查询类型，缺省 measures' },
      part: { type: 'string', description: '只查这个部件（measures / section / planes / symmetry / features 用）' },
      z: { type: 'number', description: 'section 的剖切高度' },
      a: { type: 'string', description: 'clearance 的部件 A' },
      b: { type: 'string', description: 'clearance 的部件 B' },
    },
    required: ['part_file'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      assertInWorkspace(String(args.part_file || ''), ctx?.workspaceDir || '');
      const model = await readModelFileOnSurface(String(args.part_file || ''));
      const query = (String(args.query || 'measures') as Query);
      if (!QUERIES.includes(query)) {
        return toolError(`Error: 未知 query "${query}"（可选：${QUERIES.join(' / ')}）`);
      }
      const partName = args.part ? String(args.part) : '';
      const scope = partName
        ? model.parts.filter((p) => p.name === partName)
        : model.parts;
      if (partName && scope.length === 0) {
        return toolError(
          `Error: 模型里没有部件 "${partName}"；已定义：${model.parts.map((p) => p.name).join('、') || '(无)'}`,
        );
      }

      const lines: string[] = [`query: ${query}（单位 ${model.units}，geometry_only: true）`];

      switch (query) {
        case 'measures': {
          for (const part of scope) {
            const m = ygeo.measurePart(part.mesh);
            lines.push(
              `部件 ${part.name}：`
              + `尺寸 ${m.boundingBox.size.map(round).join(' × ')}；`
              + `体积 ${round(m.volume)}；表面积 ${round(m.surfaceArea)}；`
              + `质心 ${m.centroid.map(round).join(', ')}；`
              + `${m.manifold.watertight ? '水密' : '非水密'}`
              + `（V${m.manifold.vertices} E${m.manifold.edges} F${m.manifold.faces} χ=${m.manifold.eulerCharacteristic}，分量 ${m.manifold.components}）；`
              + `壁厚 min ${round(m.wallThickness.min)} / 中位 ${round(m.wallThickness.median)}`,
            );
          }
          break;
        }
        case 'section': {
          const z = Number(args.z);
          if (!Number.isFinite(z)) return toolError('Error: section 需要数字参数 z');
          for (const part of scope) {
            const r = ygeo.section(part.mesh, z);
            lines.push(`部件 ${part.name} @ z=${z}：环 ${r.loopCount} 个，净面积 ${round(r.area)}`);
          }
          break;
        }
        case 'clearance': {
          const a = String(args.a || '');
          const b = String(args.b || '');
          const pa = model.parts.find((p) => p.name === a);
          const pb = model.parts.find((p) => p.name === b);
          if (!pa || !pb) {
            return toolError(
              `Error: clearance 需要已定义的部件 a 与 b；已定义：${model.parts.map((p) => p.name).join('、') || '(无)'}`,
            );
          }
          lines.push(`间隙 ${a} ↔ ${b}：${round(ygeo.clearance(pa.mesh, pb.mesh))}`);
          break;
        }
        case 'contact': {
          const pairs = ygeo.contactGraph(model.parts);
          for (const p of pairs) {
            lines.push(`${p.a} ↔ ${p.b}：${p.relation}（距离 ${round(p.distance)}）`);
          }
          if (pairs.length === 0) lines.push('（只有一个部件，没有接触对）');
          break;
        }
        case 'planes': {
          for (const part of scope) {
            const planes = ygeo.detectPlanes(part.mesh);
            lines.push(`部件 ${part.name}：共面组 ${planes.length} 个`);
            for (const p of planes.slice(0, 20)) {
              lines.push(
                `  法向 ${p.normal.map(round).join(', ')}，偏移 ${round(p.offset)}，面积 ${round(p.area)}，面数 ${p.faceCount}`,
              );
            }
          }
          break;
        }
        case 'symmetry': {
          for (const part of scope) {
            const s = ygeo.detectSymmetry(part.mesh);
            lines.push(`部件 ${part.name}：x ${s.x ? '对称' : '不对称'}，y ${s.y ? '对称' : '不对称'}，z ${s.z ? '对称' : '不对称'}`);
          }
          break;
        }
        case 'features': {
          for (const part of scope) {
            lines.push(`部件 ${part.name}：特征 ${part.features.length} 个`);
            for (const f of part.features) {
              if (f.kind === 'hole') {
                lines.push(
                  `  孔：半径 ${round(f.radius)}，深 ${round(f.depth)}，${f.through ? '通孔' : '盲孔'}，`
                  + `轴向 ${f.axis.map(round).join(', ')}，入口圆心 ${f.center.map(round).join(', ')}`,
                );
              } else if (f.kind === 'bevel') {
                lines.push(`  倒角/圆角：宽 ${round(f.width)}，分段 ${f.segments}，棱数 ${f.edgeCount}`);
              } else {
                lines.push(`  抽壳：厚 ${round(f.thickness)}，${f.open ? '开口' : '封闭空腔'}`);
              }
            }
          }
          break;
        }
      }

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (e) {
      return toolError(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
