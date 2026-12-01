export type Drama3dTargetKind = 'character' | 'scene' | 'prop';
export type Drama3dMode = 'text' | 'image';
export type Drama3dQuality = 'standard' | 'high';
export type Drama3dJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type Drama3dProvider = 'meshy' | 'replicate';
export type Drama3dJobStage =
  | 'queued'
  | 'reference'
  | 'mesh'
  | 'download'
  | 'done'
  | 'failed'
  | 'canceled';

export interface Drama3dJob {
  id: string;
  projectId: string;
  targetKind: Drama3dTargetKind;
  targetId: string;
  targetName: string;
  mode: Drama3dMode;
  quality: Drama3dQuality;
  prompt: string;
  status: Drama3dJobStatus;
  stage: Drama3dJobStage;
  progress: number;
  provider: Drama3dProvider;
  model: string;
  createdAt: number;
  updatedAt: number;
  referencePredictionId?: string;
  meshPredictionId?: string;
  previewTaskId?: string;
  refineTaskId?: string;
  referenceUrl?: string;
  referenceReady?: boolean;
  modelFile?: string;
  fileName?: string;
  fileSize?: number;
  error?: string;
  logs?: string;
}

export interface Drama3dConfig {
  defaultTextProvider: 'meshy';
  defaultImageProvider: 'replicate';
  hasMeshyToken: boolean;
  hasReplicateToken: boolean;
  models: {
    textTo3d: string;
    textToImage: string;
    imageTo3d: string;
  };
  pricing: {
    currency: 'USD';
    trellisApproxPerRun: number;
    note: string;
  };
}

export interface CreateDrama3dJobInput {
  projectId: string;
  targetKind: Drama3dTargetKind;
  targetId: string;
  targetName: string;
  mode: Drama3dMode;
  quality?: Drama3dQuality;
  prompt?: string;
  sourceImageDataUrl?: string;
}
