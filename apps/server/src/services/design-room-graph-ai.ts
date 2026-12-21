// 智造设计 · AI 房间关系图生成 + 服务端规则校验。
//
// 链路（交接文档第五节 4）：
//   需求 + 基地 + 环境 + 江西规则 + 户型库 → AI 输出房间关系图 → 规则校验 → （求解器/用户审阅）
// 硬性约束：
//   - AI 只输出房间与关系，**不得输出任何墙顶点坐标**；
//   - 民俗偏好（folk-preference）在提示词里明确标为软偏好，不得当成硬约束或吉凶断言；
//   - 生成结果必须过 validateDesignRoomGraph 与 validateJiangxiRuralPlan，error 一律不放行。

import {
  deriveDesignSiteContext,
  designRoomGraphJsonContract,
  roomGraphToJiangxiPlanInput,
  validateDesignRoomGraph,
  validateJiangxiRuralPlan,
  type DesignRoomGraph,
  type DesignRoomGraphIssue,
  type DesignSiteContextFinding,
  type DesignSiteContextInput,
  type JiangxiHomesteadLandType,
  type JiangxiPlanReview,
} from '@yan-zhi/shared';
import { loadModelRow } from './model-row.js';
import { resolveDesignModelOwnerId } from './design-model-config.js';
import { chatViaRow } from './llm-call.js';
import { getFloorplan } from './design-floorplan-library.js';

const AI_TIMEOUT_MS = 120_000;
const MAX_REQUIREMENT_LENGTH = 4000;

export interface DesignRoomGraphSite {
  landType: JiangxiHomesteadLandType;
  plotAreaM2: number;
  buildingAreaM2?: number;
  plotWidthMm?: number;
  plotDepthMm?: number;
}

export interface DesignRoomGraphRequest {
  userId: string;
  requirement: string;
  site: DesignRoomGraphSite;
  context?: DesignSiteContextInput;
  /** 参考户型（户型库 id），可选 */
  floorplanId?: string;
}

export interface DesignRoomGraphOutcome {
  graph: DesignRoomGraph | null;
  issues: DesignRoomGraphIssue[];
  review: JiangxiPlanReview | null;
  contextFindings: DesignSiteContextFinding[];
}

const HARD_RULE_DIGEST = [
  '宅基地面积上限：空闲地/宅基地 180㎡、耕地 120㎡、荒山荒坡 240㎡。',
  '三层及以上需专业设计，不得静默放行。',
  '主要房间（客厅、卧室、老人房）宜朝南；单面采光房间进深不宜过大。',
  '厨房与卧室应做脏净分区；卫生间门不应正对厨房或餐厅。',
  '多层必须布置楼梯，梯段与平台净高需满足通行。',
].join('\n');

/** 宽松取 JSON 对象（容忍 ```json 围栏与前后废话）。导出供单测钉行为。 */
export function extractJsonObject(raw: string): unknown | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const text = (fenced ? fenced[1] : raw).trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatFindings(findings: DesignSiteContextFinding[]): string {
  if (!findings.length) return '（无）';
  return findings
    .map((item) => {
      const tag = item.kind === 'folk-preference' ? '软偏好' : item.severity === 'warning' ? '警示' : '提示';
      return `- [${tag}] ${item.message}${item.recommendation ? `（建议：${item.recommendation}）` : ''}`;
    })
    .join('\n');
}

export function buildRoomGraphPrompts(request: DesignRoomGraphRequest): {
  system: string;
  user: string;
  contextFindings: DesignSiteContextFinding[];
} {
  const context = deriveDesignSiteContext(request.context ?? {});
  const reference = request.floorplanId ? getFloorplan(request.userId, request.floorplanId) : null;

  const system = [
    '你是农村自建房的方案设计助手。你的唯一输出是一个 JSON 对象，表示"房间关系图"。',
    '严禁输出墙体顶点坐标、门窗位置或任何几何坐标 —— 几何由平面求解器负责。',
    '严禁输出解释文字、Markdown 或代码块围栏。',
    '民俗偏好只是软偏好：可以作为布局倾向，但不能写成硬约束，也不能做吉凶断言。',
    '必须满足下列硬规则：',
    HARD_RULE_DIGEST,
    '输出 JSON 结构：',
    designRoomGraphJsonContract(),
  ].join('\n\n');

  const site = request.site;
  const user = [
    `【需求】\n${request.requirement.trim()}`,
    [
      '【基地】',
      `用地类型：${site.landType}`,
      `基地面积：${site.plotAreaM2}㎡`,
      site.buildingAreaM2 != null ? `拟建建筑面积：${site.buildingAreaM2}㎡` : '',
      site.plotWidthMm && site.plotDepthMm ? `基地尺寸：${site.plotWidthMm}×${site.plotDepthMm}mm` : '',
    ].filter(Boolean).join('\n'),
    `【气候与环境结论】\n${formatFindings(context.findings)}`,
    reference
      ? `【参考户型】${reference.name}（${reference.widthMm}×${reference.depthMm}mm，${reference.floors} 层）\n${JSON.stringify(reference.graph)}`
      : '',
    '请给出房间关系图 JSON。',
  ].filter(Boolean).join('\n\n');

  return { system, user, contextFindings: context.findings };
}

/** 只做确定性校验：关系图结构 + 江西规则。供前端在写入墙网前复核，也供 AI 结果复用。 */
export function reviewRoomGraph(
  rawGraph: unknown,
  site: DesignRoomGraphSite,
): DesignRoomGraphOutcome {
  const validation = validateDesignRoomGraph(rawGraph);
  if (!validation.graph) {
    return { graph: null, issues: validation.issues, review: null, contextFindings: [] };
  }
  const hasError = validation.issues.some((item) => item.severity === 'error');
  const review = hasError
    ? null
    : validateJiangxiRuralPlan(roomGraphToJiangxiPlanInput(validation.graph, {
      landType: site.landType,
      plotAreaM2: site.plotAreaM2,
      ...(site.buildingAreaM2 != null ? { buildingAreaM2: site.buildingAreaM2 } : {}),
    }));
  return { graph: validation.graph, issues: validation.issues, review, contextFindings: [] };
}

/**
 * 调大模型生成房间关系图并做服务端校验。
 * 没有可用模型、模型返回非 JSON 等情况一律抛错，由路由转成可读错误，不静默降级。
 */
export async function generateRoomGraph(request: DesignRoomGraphRequest): Promise<DesignRoomGraphOutcome> {
  const requirement = (request.requirement || '').trim();
  if (!requirement) throw new Error('需求不能为空');
  if (requirement.length > MAX_REQUIREMENT_LENGTH) {
    throw new Error(`需求长度不能超过 ${MAX_REQUIREMENT_LENGTH} 个字符`);
  }

  const model = loadModelRow(resolveDesignModelOwnerId(request.userId));
  if (!model) throw new Error('没有可用的 LLM（请先在「模型平台」配置并启用一个对话模型）');

  const { system, user, contextFindings } = buildRoomGraphPrompts(request);
  const { content } = await chatViaRow(
    model,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    { maxTokens: 4000, signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
  );

  const parsed = extractJsonObject(content);
  if (!parsed) {
    throw new Error('AI 返回格式异常（不是 JSON 房间关系图），请重试');
  }

  const outcome = reviewRoomGraph(parsed, request.site);
  return { ...outcome, contextFindings };
}
