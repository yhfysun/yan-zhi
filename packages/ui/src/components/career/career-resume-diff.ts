import type { CareerResumeBullet, CareerResumeVersion } from '@yan-zhi/shared';

export interface CareerResumeDiffSection {
  key: 'headline' | 'summary' | 'bullets';
  label: string;
  changed: boolean;
  before: string;
  after: string;
}

export interface CareerResumeDiff {
  changed: boolean;
  changedLines: number;
  addedClaims: string[];
  removedClaims: string[];
  sections: CareerResumeDiffSection[];
}

function bulletLines(bullets: readonly CareerResumeBullet[]): string[] {
  return bullets.map((bullet) => bullet.text.trim()).filter(Boolean);
}

function changedLineCount(before: readonly string[], after: readonly string[]): number {
  const beforeCounts = new Map<string, number>();
  for (const line of before) beforeCounts.set(line, (beforeCounts.get(line) || 0) + 1);
  let removed = 0;
  for (const line of after) {
    const count = beforeCounts.get(line) || 0;
    if (count > 0) beforeCounts.set(line, count - 1);
    else removed += 1;
  }
  for (const count of beforeCounts.values()) removed += count;
  return removed;
}

export function diffResumeVersions(
  before: CareerResumeVersion,
  after: CareerResumeVersion,
): CareerResumeDiff {
  const beforeBullets = bulletLines(before.bullets);
  const afterBullets = bulletLines(after.bullets);
  const sections: CareerResumeDiffSection[] = [
    {
      key: 'headline',
      label: '简历标题',
      changed: before.headline !== after.headline,
      before: before.headline,
      after: after.headline,
    },
    {
      key: 'summary',
      label: '个人概述',
      changed: before.summary !== after.summary,
      before: before.summary,
      after: after.summary,
    },
    {
      key: 'bullets',
      label: '经历要点',
      changed: beforeBullets.join('\n') !== afterBullets.join('\n'),
      before: beforeBullets.map((line) => `• ${line}`).join('\n'),
      after: afterBullets.map((line) => `• ${line}`).join('\n'),
    },
  ];
  const beforeClaims = new Set(before.bullets.flatMap((bullet) => bullet.claimIds));
  const afterClaims = new Set(after.bullets.flatMap((bullet) => bullet.claimIds));
  return {
    changed: sections.some((section) => section.changed),
    changedLines: changedLineCount(
      [
        before.headline,
        before.summary,
        ...beforeBullets,
        ...before.bullets.flatMap((bullet) => bullet.claimIds),
      ].filter(Boolean),
      [
        after.headline,
        after.summary,
        ...afterBullets,
        ...after.bullets.flatMap((bullet) => bullet.claimIds),
      ].filter(Boolean),
    ),
    addedClaims: [...afterClaims].filter((id) => !beforeClaims.has(id)),
    removedClaims: [...beforeClaims].filter((id) => !afterClaims.has(id)),
    sections,
  };
}
