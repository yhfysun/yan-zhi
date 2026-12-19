export type DramaSkillScope = 'once' | 'project' | 'session';

export interface DramaSkillBinding {
  skillIds: string[];
  scope: DramaSkillScope;
  updatedAt: number;
}

export const DRAMA_SKILL_SCOPE_LABEL: Record<DramaSkillScope, string> = {
  once: '本次',
  project: '本项目',
  session: '本会话',
};

export function normalizeDramaSkillBinding(
  input: unknown,
  fallbackScope: DramaSkillScope = 'once',
): DramaSkillBinding | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = input as Partial<DramaSkillBinding>;
  const ids = Array.isArray(raw.skillIds)
    ? [...new Set(raw.skillIds.map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 8)
    : [];
  if (!ids.length) return undefined;
  const scope: DramaSkillScope = raw.scope === 'project' || raw.scope === 'session' || raw.scope === 'once'
    ? raw.scope
    : fallbackScope;
  return {
    skillIds: ids,
    scope,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : Date.now(),
  };
}
