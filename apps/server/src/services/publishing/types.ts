export const PUBLISH_FORMATS = ['video', 'image_text', 'article', 'audio'] as const;
export type PublishFormat = typeof PUBLISH_FORMATS[number];

export const PUBLISH_CHANNELS = ['official_api', 'browser_recipe', 'manual_handoff'] as const;
export type PublishChannel = typeof PUBLISH_CHANNELS[number];

export const PUBLISH_TARGET_STATUSES = [
  'draft',
  'pending_confirm',
  'approved',
  'queued',
  'uploading',
  'submitted',
  'under_review',
  'needs_user_action',
  'retry_wait',
  'failed',
  'unknown',
  'published',
  'canceled',
] as const;
export type PublishTargetStatus = typeof PUBLISH_TARGET_STATUSES[number];

export interface PublishAccountPublic {
  id: string;
  userId: string;
  platform: string;
  label: string;
  authMode: 'oauth' | 'browser_session' | 'manual';
  status: 'active' | 'expired' | 'revoked';
  credentialFields: string[];
  metadata: Record<string, unknown>;
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PublishAccountWithCredentials extends PublishAccountPublic {
  credentials: Record<string, string>;
}

export interface PublishContentRecord {
  id: string;
  userId: string;
  conversationId: string | null;
  title: string;
  content: string;
  tags: string;
  mediaPaths: string[];
  collection: string | null;
  contentHash: string;
  createdAt: number;
  updatedAt: number;
}

export interface PublishTargetRecord {
  id: string;
  contentId: string;
  userId: string;
  platform: string;
  accountId: string | null;
  format: PublishFormat;
  channel: PublishChannel;
  variant: Record<string, unknown>;
  snapshotHash: string;
  status: PublishTargetStatus;
  idempotencyKey: string | null;
  scheduledAt: number | null;
  attemptCount: number;
  submittedAt: number | null;
  publishedAt: number | null;
  platformContentId: string | null;
  platformUrl: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  legacySource: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PublishContentWithTargets extends PublishContentRecord {
  targets: PublishTargetRecord[];
}

export interface PublishAttemptRecord {
  id: string;
  targetId: string;
  userId: string;
  action: string;
  status: 'success' | 'failed';
  requestId: string | null;
  platformCode: string | null;
  message: string | null;
  evidence: Record<string, unknown>;
  startedAt: number;
  finishedAt: number | null;
}

export interface PublishMetricRecord {
  id: string;
  targetId: string;
  userId: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  favorites: number | null;
  raw: Record<string, unknown>;
  capturedAt: number;
}

export interface PreflightIssue {
  code: string;
  message: string;
  field?: string;
}

export interface PreflightResult {
  ok: boolean;
  errors: PreflightIssue[];
  warnings: PreflightIssue[];
}

export interface ChannelCapabilities {
  platform: string;
  label: string;
  formats: PublishFormat[];
  channels: PublishChannel[];
  supportsAutoPublish: boolean;
  supportsQuery: boolean;
  supportsMetrics: boolean;
  credentialFields: Array<{
    key: string;
    label: string;
    secret?: boolean;
    placeholder?: string;
  }>;
  notes: string[];
}

export interface PublishAdapterContext {
  content: PublishContentRecord;
  target: PublishTargetRecord;
  account: PublishAccountWithCredentials;
  videoPath: string | null;
  coverPath: string | null;
}

export interface PublishSubmitResult {
  platformContentId: string;
  platformUrl?: string | null;
  status: 'submitted' | 'under_review' | 'published';
  raw: Record<string, unknown>;
}

export interface PublishQueryInput {
  content: PublishContentRecord;
  target: PublishTargetRecord;
  account: PublishAccountWithCredentials;
}

export interface PublishQueryResult {
  status: 'submitted' | 'under_review' | 'published' | 'failed';
  platformUrl?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  raw: Record<string, unknown>;
}

export interface RawPublishMetric {
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  favorites?: number | null;
  raw?: Record<string, unknown>;
}

export interface PublishAdapter {
  readonly platform: string;
  readonly capabilities: ChannelCapabilities;
  validate(context: PublishAdapterContext): Promise<PreflightResult>;
  publish(context: PublishAdapterContext): Promise<PublishSubmitResult>;
  query(input: PublishQueryInput): Promise<PublishQueryResult>;
  collectMetrics?(input: PublishQueryInput): Promise<RawPublishMetric | null>;
}
