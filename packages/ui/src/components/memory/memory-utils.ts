import type { MemoryCandidateAction, MemoryCandidateRow, MemoryRow } from '../../stores/memory';

export function parseMemoryJson<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export function formatMemoryTime(value: unknown): string {
  if (!value) return '—';
  const date = new Date(value as string | number);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function memoryKindLabel(kind?: string): string {
  return ({
    preference: '偏好',
    decision: '决策',
    fact: '事实',
    experience: '经验',
    reference: '参考',
    episode: '事件',
  } as Record<string, string>)[String(kind || 'fact')] || '事实';
}

export function memoryNodeKindLabel(kind?: string): string {
  return ({
    directory: '目录',
    topic: '主题',
    experience: '经验',
  } as Record<string, string>)[String(kind || 'topic')] || '主题';
}

export function memoryScopeLabel(scope?: string): string {
  return ({
    user: '个人画像',
    agent: '智能体',
    session: '当前会话',
    workspace: '工作区',
  } as Record<string, string>)[String(scope || 'user')] || '个人画像';
}

export function candidateActionLabel(action: MemoryCandidateAction): string {
  return ({
    add: '新增记忆',
    supersede: '更新旧记忆',
    merge: '合并重复记忆',
    promote: '提升为长期记忆',
    delete: '删除失效记忆',
    archive: '归档记忆',
  } as Record<string, string>)[action] || '记忆建议';
}

export function candidateRiskLabel(risk: MemoryCandidateRow['risk']): string {
  return risk === 'high' ? '需要确认' : risk === 'medium' ? '建议查看' : '低风险';
}

export function memorySourceLabel(row: MemoryRow | MemoryCandidateRow): string {
  const source = parseMemoryJson<Record<string, any>>(
    'source_json' in row ? row.source_json : undefined,
    {},
  );
  if (source.sourceType === 'user_statement') return '对话原文';
  if (source.sourceType === 'dreaming') return '后台整理';
  if (source.sourceType === 'flush') return '压缩前抢救';
  if (source.candidateId) return '记忆建议';
  return '手动添加';
}

export function memoryDimensionOf(row: MemoryRow): string {
  if (row.type === 'daily' || row.type === 'session' || row.type === 'pet') return row.type;
  return row.agent_id ? 'agent' : 'profile';
}
