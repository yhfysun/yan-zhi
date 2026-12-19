import { db } from '../db.js';

export interface DramaSkillBrief {
  id: string;
  name: string;
  description: string;
}

export function resolveDramaSkillBriefs(skillIds: string[]): DramaSkillBrief[] {
  const ids = [...new Set(skillIds.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 8);
  if (!ids.length) return [];
  try {
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id, name, description FROM skill WHERE id IN (${placeholders}) AND enabled = 1`,
    ).all(...ids) as Array<{ id: string; name?: string; description?: string }>;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids
      .map((id) => byId.get(id))
      .filter((row): row is { id: string; name?: string; description?: string } => !!row)
      .map((row) => ({
        id: row.id,
        name: String(row.name || row.id),
        description: String(row.description || '').replace(/\s+/g, ' ').trim(),
      }));
  } catch {
    return [];
  }
}

export function applyDramaSkillContext(
  prompt: string,
  skillIds: string[],
): { prompt: string; skills: DramaSkillBrief[] } {
  const skills = resolveDramaSkillBriefs(skillIds);
  if (!skills.length) return { prompt, skills };
  const lines = skills
    .map((skill) => `${skill.name}${skill.description ? `：${skill.description.slice(0, 160)}` : ''}`)
    .slice(0, 4);
  const suffix = `制作方法约束：${lines.join('；')}`;
  return {
    prompt: `${prompt.trim()}\n\n${suffix}`.slice(0, 30000),
    skills,
  };
}
