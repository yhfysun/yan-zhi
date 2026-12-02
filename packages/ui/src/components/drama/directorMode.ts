import type { DramaShotStatus, DramaStageKey } from '@yan-zhi/shared';

export type DirectorPlanStatus = 'done' | 'active' | 'pending' | 'blocked';

export interface DirectorWorkbenchShot {
  id: string;
  title: string;
  status: DramaShotStatus;
  duration: number;
  stillUrl?: string;
}

export interface DirectorWorkbenchContext {
  projectId: string;
  projectTitle: string;
  posteredAt: number;
  stage: DramaStageKey;
  progress: number;
  episodeId: string;
  episodeTitle: string;
  shotId: string;
  shotTitle: string;
  shotStatus: DramaShotStatus;
  shotDuration: number;
  characterNames: string[];
  characterCount: number;
  sceneCount: number;
  shotCount: number;
  pendingShotCount: number;
  previsCount: number;
  approvedShotCount: number;
  proposalLocked: boolean;
  productionStatus: string;
  shots: DirectorWorkbenchShot[];
}

export interface DirectorPlanStep {
  id: 'script' | 'assets' | 'shots' | 'previs' | 'generate' | 'review';
  label: string;
  detail: string;
  status: DirectorPlanStatus;
}

const STAGE_ORDER: Record<DramaStageKey, number> = {
  script: 0,
  assets: 1,
  proposal: 2,
  episodes: 3,
};

const RUNNING_STATES = new Set(['queued', 'dispatching', 'running', 'paused']);
const COMPLETE_STATES = new Set(['completed', 'done']);

export function countPendingShots(shots: Array<Pick<DirectorWorkbenchShot, 'status'>>): number {
  return shots.filter((shot) => shot.status !== 'approved').length;
}

export function buildDirectorPlan(context: DirectorWorkbenchContext): DirectorPlanStep[] {
  const stage = STAGE_ORDER[context.stage];
  const productionRunning = RUNNING_STATES.has(context.productionStatus);
  const productionDone = COMPLETE_STATES.has(context.productionStatus);
  return [
    {
      id: 'script',
      label: '理解剧本',
      detail: context.shotCount ? `${context.shotCount} 个镜头已有结构` : '读取剧本、角色与节拍',
      status: stage > 0 || context.shotCount > 0 ? 'done' : 'active',
    },
    {
      id: 'assets',
      label: '锁定资产',
      detail: `${context.characterCount} 个角色 · ${context.sceneCount} 个场景`,
      status: stage > 1
        ? 'done'
        : stage === 1
          ? 'active'
          : context.characterCount && context.sceneCount
            ? 'done'
            : 'pending',
    },
    {
      id: 'shots',
      label: '拆分镜头',
      detail: context.shotCount ? `${context.shotCount} 镜 · ${context.pendingShotCount} 个待确认` : '等待镜头拆分',
      status: stage > 2
        ? 'done'
        : stage === 2 && context.shotCount
          ? 'done'
          : 'active',
    },
    {
      id: 'previs',
      label: '3D 预演',
      detail: context.previsCount ? `${context.previsCount} 个演播产物` : '首帧与运镜预演',
      status: stage === 2
        ? 'active'
        : context.previsCount > 0 && stage > 2
          ? 'done'
          : 'pending',
    },
    {
      id: 'generate',
      label: '逐镜生成',
      detail: productionRunning
        ? context.productionStatus === 'paused' ? '任务已暂停' : '后台任务运行中'
        : productionDone
          ? '本轮生成已完成'
          : '等待批准范围与预算',
      status: productionRunning
        ? 'active'
        : productionDone
          ? 'done'
          : stage === 3 && context.proposalLocked
            ? 'active'
            : 'pending',
    },
    {
      id: 'review',
      label: '审片与交付',
      detail: `${context.approvedShotCount}/${context.shotCount} 镜已通过`,
      status: productionDone || stage === 3
        ? 'active'
        : 'pending',
    },
  ];
}
