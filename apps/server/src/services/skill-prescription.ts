export interface SkillPrescriptionCandidate {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  category?: string | null;
  enabled?: boolean;
  source?: string | null;
}

export interface SkillPrescriptionMatch {
  id: string;
  score: number;
  reasons: string[];
}

function normalize(value: unknown): string {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function goalTerms(goal: string): string[] {
  const lower = normalize(goal);
  const out = new Set<string>();
  for (const match of lower.matchAll(/[a-z0-9][a-z0-9_+#.-]{1,}|[\u4e00-\u9fff]{2,}/g)) {
    const token = match[0];
    if (/^[\u4e00-\u9fff]+$/.test(token)) {
      out.add(token);
      for (let i = 0; i < token.length - 1; i++) out.add(token.slice(i, i + 2));
    } else {
      out.add(token);
    }
  }
  return [...out].filter((term) => term.length >= 2);
}

export function scoreSkillPrescription(
  goal: string,
  candidate: SkillPrescriptionCandidate,
): SkillPrescriptionMatch {
  const normalizedGoal = normalize(goal);
  const terms = goalTerms(goal);
  const name = normalize(candidate.name);
  const description = normalize(candidate.description);
  const category = normalize(candidate.category);
  const reasons: string[] = [];
  let score = 0;

  const matchedTriggers = candidate.triggers
    .map(normalize)
    .filter((trigger) => trigger.length >= 2 && normalizedGoal.includes(trigger));
  if (matchedTriggers.length) {
    const unique = [...new Set(matchedTriggers)].slice(0, 4);
    score += Math.min(28, unique.length * 8 + Math.max(0, unique[0].length - 4));
    reasons.push(`命中触发词：${unique.join('、')}`);
  }

  if (name && normalizedGoal.includes(name)) {
    score += 14;
    reasons.push(`名称直接匹配：${candidate.name}`);
  } else {
    const nameHits = terms.filter((term) => name.includes(term));
    if (nameHits.length) {
      score += Math.min(9, nameHits.length * 3);
      reasons.push(`名称相关：${nameHits.slice(0, 3).join('、')}`);
    }
  }

  const descriptionHits = terms.filter((term) => description.includes(term));
  if (descriptionHits.length) {
    score += Math.min(12, descriptionHits.length * 2);
    reasons.push(`描述相关：${descriptionHits.slice(0, 4).join('、')}`);
  }

  if (category && normalizedGoal.includes(category)) {
    score += 4;
    reasons.push(`分类匹配：${candidate.category}`);
  }

  if (candidate.enabled === false) score -= 2;
  return { id: candidate.id, score, reasons };
}

export function prescribeSkills(
  goal: string,
  candidates: SkillPrescriptionCandidate[],
  limit = 7,
): SkillPrescriptionMatch[] {
  const safeLimit = Math.min(12, Math.max(1, Math.floor(limit)));
  return candidates
    .map((candidate) => scoreSkillPrescription(goal, candidate))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, safeLimit);
}
