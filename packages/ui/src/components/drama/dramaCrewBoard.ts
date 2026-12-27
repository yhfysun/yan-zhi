/**
 * 短剧工作室「岗位卡流水线看板」数据推导（2026-12-26，Muse 虚拟公司形态的实用层）。
 *
 * 把 选题 → 剧本 → 分镜 → 图像 → 视频 → 配音 六个岗位映射到真实项目数据：
 * 岗位 = 阶段，模型 = 当前提案配方里的模型/引擎，状态 = 由镜头产出与验收进度推导。
 * 纯函数，便于单测；组件只负责渲染与派活点击。
 */
import type { DramaProject, DramaShot, DramaStageKey } from '@yan-zhi/shared';

export type DramaCrewStatus = 'idle' | 'working' | 'review' | 'done' | 'unconnected';
export type DramaCrewKey = 'topic' | 'script' | 'storyboard' | 'image' | 'video' | 'voice';

export type DramaCrewFloorLevel = 1 | 2 | 3;

export interface DramaCrewStage {
  key: DramaCrewKey;
  label: string;
  role: string;
  /** 负责模型/引擎展示名（未配置时显示「未接入」）。 */
  model: string;
  status: DramaCrewStatus;
  statusLabel: string;
  detail: string;
  /** 点击派活后切到的短剧工作室阶段。 */
  targetStage: DramaStageKey;
  /** 所属楼层：3=统筹层 / 2=创作层 / 1=制作层（虚拟公司楼层隐喻）。 */
  floor: DramaCrewFloorLevel;
  floorLabel: string;
}

export const DRAMA_CREW_FLOORS: ReadonlyArray<{ level: DramaCrewFloorLevel; label: string }> = [
  { level: 3, label: '统筹层' },
  { level: 2, label: '创作层' },
  { level: 1, label: '制作层' },
];

export interface DramaCrewOptions {
  /** 当前选中的 LLM 展示名（网页模型连接器或生产交接记录），缺省「默认模型」。 */
  modelLabel?: string;
}

const STATUS_LABEL: Record<DramaCrewStatus, string> = {
  idle: '空闲',
  working: '进行中',
  review: '待验收',
  done: '已完成',
  unconnected: '未接入',
};

function hasOutput(shot: DramaShot, kind: 'image' | 'video' | 'audio'): boolean {
  return (shot.outputs || []).some((o) => o.kind === kind && !!(o.file || o.url));
}

function hasStoryboard(shot: DramaShot): boolean {
  const stage = shot.stage;
  if (!stage) return false;
  return !!(stage.location?.trim() || stage.notes?.trim() || stage.camera?.angle?.trim());
}

function productionStatus(shots: DramaShot[], kind: 'image' | 'video' | 'audio', model: string): {
  status: DramaCrewStatus; count: number;
} {
  const count = shots.filter((s) => hasOutput(s, kind)).length;
  if (!model) return { status: 'unconnected', count };
  if (shots.length === 0) return { status: 'idle', count };
  if (count === shots.length) {
    return { status: shots.every((s) => s.status === 'approved') ? 'done' : 'review', count };
  }
  return { status: count > 0 ? 'working' : 'idle', count };
}

/** 构建六个岗位卡（固定顺序：选题→剧本→分镜→图像→视频→配音）。 */
export function buildDramaCrewStages(
  project: DramaProject | null | undefined,
  opts: DramaCrewOptions = {},
): DramaCrewStage[] {
  if (!project) return [];
  const episodes = project.episodes || [];
  const shots = episodes.flatMap((e) => e.shots || []);
  const proposal = project.proposals.find((p) => p.id === project.selectedProposalId) || project.proposals[0];
  const recipe = proposal?.recipe;
  const llmModel = opts.modelLabel?.trim() || '默认模型';
  const imageModel = recipe?.imageModel?.trim() || '';
  const videoModel = recipe?.videoModel?.trim() || '';
  const voiceModel = recipe?.voiceEngine?.trim() || '';

  const boardCount = shots.filter(hasStoryboard).length;
  const image = productionStatus(shots, 'image', imageModel);
  const video = productionStatus(shots, 'video', videoModel);
  const voice = productionStatus(shots, 'audio', voiceModel);

  const topicDone = !!(project.title?.trim() && project.logline?.trim());
  const scriptDone = shots.length > 0 && shots.every((s) => !!(s.action?.trim() || s.dialogue?.trim()));
  const boardDone = shots.length > 0 && boardCount === shots.length;

  const rows: Array<Omit<DramaCrewStage, 'statusLabel'>> = [
    {
      key: 'topic', label: '选题', role: '策划选题', model: llmModel,
      status: topicDone ? 'done' : 'idle',
      detail: project.genre?.trim() || '未设题材', targetStage: 'script',
      floor: 3, floorLabel: '统筹层',
    },
    {
      key: 'script', label: '剧本', role: '剧本编剧', model: llmModel,
      status: episodes.length === 0 ? 'idle' : scriptDone ? 'done' : 'working',
      detail: `${episodes.length} 集 · ${shots.length} 镜`, targetStage: 'script',
      floor: 2, floorLabel: '创作层',
    },
    {
      key: 'storyboard', label: '分镜', role: '分镜设计', model: llmModel,
      status: shots.length === 0 ? 'idle' : boardDone ? 'done' : 'working',
      detail: `${boardCount}/${shots.length} 镜已分镜`, targetStage: 'script',
      floor: 2, floorLabel: '创作层',
    },
    {
      key: 'image', label: '图像', role: '图像生成', model: imageModel || '未接入',
      status: image.status,
      detail: `${image.count}/${shots.length} 镜出图`, targetStage: 'episodes',
      floor: 1, floorLabel: '制作层',
    },
    {
      key: 'video', label: '视频', role: '视频生成', model: videoModel || '未接入',
      status: video.status,
      detail: `${video.count}/${shots.length} 镜出片`, targetStage: 'episodes',
      floor: 1, floorLabel: '制作层',
    },
    {
      key: 'voice', label: '配音', role: '配音合成', model: voiceModel || '未接入',
      status: voice.status,
      detail: `${voice.count}/${shots.length} 镜配音`, targetStage: 'episodes',
      floor: 1, floorLabel: '制作层',
    },
  ];

  return rows.map((row) => ({ ...row, statusLabel: STATUS_LABEL[row.status] }));
}
