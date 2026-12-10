// 智造设计 · 房间关系图路由。
//   POST /api/design/room-graph/generate  需求 + 基地 + 环境 → AI 房间关系图 + 服务端规则校验
//   POST /api/design/room-graph/review    确定性复核：关系图结构 + 江西规则（不调大模型）
//   POST /api/design/room-graph/solve     确定性求解：关系图 + 外包尺寸 → 每层房间矩形布局

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { solveDesignPlan, validateDesignRoomGraph } from '@yan-zhi/shared';
import {
  generateRoomGraph,
  reviewRoomGraph,
  type DesignRoomGraphSite,
} from '../services/design-room-graph-ai.js';

const router = Router();
router.use(authMiddleware);

const LAND_TYPES = new Set(['villageVacant', 'cultivated', 'wasteSlope']);

function parseSite(body: Record<string, unknown>): DesignRoomGraphSite | null {
  const raw = body.site;
  if (!raw || typeof raw !== 'object') return null;
  const site = raw as Record<string, unknown>;
  const landType = String(site.landType || '');
  const plotAreaM2 = Number(site.plotAreaM2);
  if (!LAND_TYPES.has(landType) || !Number.isFinite(plotAreaM2) || plotAreaM2 <= 0) return null;

  const optionalNumber = (value: unknown): number | undefined => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  };
  const buildingAreaM2 = optionalNumber(site.buildingAreaM2);
  const plotWidthMm = optionalNumber(site.plotWidthMm);
  const plotDepthMm = optionalNumber(site.plotDepthMm);

  return {
    landType: landType as DesignRoomGraphSite['landType'],
    plotAreaM2,
    ...(buildingAreaM2 != null ? { buildingAreaM2 } : {}),
    ...(plotWidthMm != null ? { plotWidthMm } : {}),
    ...(plotDepthMm != null ? { plotDepthMm } : {}),
  };
}

router.post('/review', (req: Request, res: Response) => {
  const site = parseSite((req.body ?? {}) as Record<string, unknown>);
  if (!site) {
    res.status(400).json({ error: 'site 需包含合法 landType 与正数 plotAreaM2', code: 'SITE_INVALID' });
    return;
  }
  const outcome = reviewRoomGraph((req.body ?? {}).graph, site);
  res.json({
    data: {
      graph: outcome.graph,
      issues: outcome.issues,
      review: outcome.review,
      blocked: outcome.issues.some((item) => item.severity === 'error'),
    },
  });
});

router.post('/solve', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const widthMm = Number(body.footprintWidthMm);
  const depthMm = Number(body.footprintDepthMm);
  if (!Number.isFinite(widthMm) || widthMm <= 0 || !Number.isFinite(depthMm) || depthMm <= 0) {
    res.status(400).json({
      error: 'footprintWidthMm / footprintDepthMm 必须是正数（毫米）',
      code: 'FOOTPRINT_INVALID',
    });
    return;
  }

  const graphValidation = validateDesignRoomGraph(body.graph);
  if (!graphValidation.graph || graphValidation.issues.some((item) => item.severity === 'error')) {
    res.status(422).json({
      error: '房间关系图未通过校验，无法求解',
      code: 'ROOM_GRAPH_INVALID',
      data: { issues: graphValidation.issues },
    });
    return;
  }

  const solved = solveDesignPlan({
    graph: graphValidation.graph,
    footprintWidthMm: widthMm,
    footprintDepthMm: depthMm,
    ...(Number.isFinite(Number(body.originXMm)) ? { originXMm: Number(body.originXMm) } : {}),
    ...(Number.isFinite(Number(body.originYMm)) ? { originYMm: Number(body.originYMm) } : {}),
  });

  res.json({
    data: {
      rooms: solved.rooms,
      issues: [...graphValidation.issues, ...solved.issues],
      usedAreaM2: solved.usedAreaM2,
      availableAreaM2: solved.availableAreaM2,
    },
  });
});

router.post('/generate', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const site = parseSite(body);
  if (!site) {
    res.status(400).json({ error: 'site 需包含合法 landType 与正数 plotAreaM2', code: 'SITE_INVALID' });
    return;
  }
  const requirement = typeof body.requirement === 'string' ? body.requirement : '';
  if (!requirement.trim()) {
    res.status(400).json({ error: 'requirement 不能为空', code: 'REQUIREMENT_INVALID' });
    return;
  }

  try {
    const outcome = await generateRoomGraph({
      userId: req.user!.userId,
      requirement,
      site,
      context: (body.context ?? undefined) as never,
      floorplanId: typeof body.floorplanId === 'string' ? body.floorplanId : undefined,
    });
    res.json({
      data: {
        graph: outcome.graph,
        issues: outcome.issues,
        review: outcome.review,
        contextFindings: outcome.contextFindings,
        blocked: outcome.issues.some((item) => item.severity === 'error'),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('没有可用的 LLM') ? 412 : 502;
    res.status(status).json({
      error: message,
      code: status === 412 ? 'LLM_NOT_CONFIGURED' : 'ROOM_GRAPH_GENERATION_FAILED',
    });
  }
});

export default router;
