export interface ImExecutionProfileForm {
  mode: string;
  agentId: string;
  platformId: string | null;
  modelId: string | null;
  reasoningEffort: string;
  spaceId: string | null;
  permissionMode: string;
  pathGuard: string;
  taskType: string | null;
  messagePolicy: 'queue' | 'steer';
}

export interface ImExecutionAgentOption {
  id: string;
  name: string;
  agent_kind?: string | null;
  agentKind?: string | null;
  type?: string | null;
  platform_id?: string | null;
  platformId?: string | null;
  model_id?: string | null;
  modelId?: string | null;
}

export interface ImExecutionModelOption {
  id: string;
  platformId: string;
  modelId: string;
  alias?: string;
  type?: string;
  enabled?: boolean;
  visible?: boolean;
}

export interface ImExecutionSpaceOption {
  id: string;
  name: string;
  dirPath?: string | null;
}

export interface ImExecutionPlatformOption {
  id: string;
  name: string;
}

export interface ImAccessPolicyForm {
  allowedUsers: string[];
  allowedGroups: string[];
  allowedCommands: string[];
  groupRequireMention: boolean;
}

export interface ImAccessAttempt {
  id: string;
  senderId: string;
  chatId: string;
  reason: string;
  createdAt: number;
}

export function defaultImExecutionProfile(): ImExecutionProfileForm {
  return {
    mode: 'office',
    agentId: 'a_default_assistant',
    platformId: null,
    modelId: null,
    reasoningEffort: 'auto',
    spaceId: null,
    permissionMode: 'readonly',
    pathGuard: 'ask',
    taskType: null,
    messagePolicy: 'queue',
  };
}

export function defaultImAccessPolicy(): ImAccessPolicyForm {
  return {
    allowedUsers: [],
    allowedGroups: [],
    allowedCommands: ['*'],
    groupRequireMention: true,
  };
}
