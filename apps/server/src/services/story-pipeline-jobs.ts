import crypto from 'node:crypto';
import {
  runStoryChapterPipeline,
  type StoryPipelineResult,
  type StoryPipelineStage,
} from './story-pipeline.js';

const STAGES: StoryPipelineStage[] = ['plan', 'context', 'draft', 'review', 'settle'];

export interface StoryPipelineJob {
  id: string;
  userId: string;
  projectId: string;
  chapterId: string;
  status: 'running' | 'completed' | 'failed';
  stages: Record<StoryPipelineStage, 'pending' | 'running' | 'done' | 'failed'>;
  result?: StoryPipelineResult;
  error?: string;
  createdAt: number;
}

const jobs = new Map<string, StoryPipelineJob>();

function emptyStages(): StoryPipelineJob['stages'] {
  return {
    plan: 'pending',
    context: 'pending',
    draft: 'pending',
    review: 'pending',
    settle: 'pending',
  };
}

/** 生成任务立即返回 job id；阶段状态由真实流水线回调推进，不用假百分比。 */
export function startStoryPipelineJob(
  userId: string,
  projectId: string,
  chapterId: string,
): StoryPipelineJob {
  const id = `story-job-${crypto.randomUUID()}`;
  const job: StoryPipelineJob = {
    id,
    userId,
    projectId,
    chapterId,
    status: 'running',
    stages: emptyStages(),
    createdAt: Date.now(),
  };
  jobs.set(id, job);
  if (jobs.size > 100) {
    const oldest = [...jobs.entries()]
      .filter(([, item]) => item.status !== 'running')
      .sort(([, left], [, right]) => left.createdAt - right.createdAt)[0];
    if (oldest) jobs.delete(oldest[0]);
  }

  let active: StoryPipelineStage | null = null;
  void runStoryChapterPipeline(userId, projectId, chapterId, {
    onStage: (stage) => {
      if (active) job.stages[active] = 'done';
      active = stage;
      job.stages[stage] = 'running';
    },
  }).then((result) => {
    if (active) job.stages[active] = 'done';
    job.result = result;
    job.status = 'completed';
  }).catch((error: unknown) => {
    if (active) job.stages[active] = 'failed';
    job.error = error instanceof Error ? error.message : String(error);
    job.status = 'failed';
  });
  return job;
}

export function getStoryPipelineJob(userId: string, id: string): StoryPipelineJob | null {
  const job = jobs.get(id);
  return job?.userId === userId ? job : null;
}

export const STORY_PIPELINE_STAGES = STAGES;
