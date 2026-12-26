/**
 * Skill 正文注入策略。
 *
 * 默认仍按 triggers 命中后注入，避免把所有 Skill 常驻进上下文。
 * alwaysInject 只给少量全局工程底线使用。
 */
export function shouldInjectSkillBody(input: {
  triggerHit: boolean;
  userQuery?: string | null;
  alwaysInject?: boolean;
}): boolean {
  if (input.alwaysInject === true) return true;
  if (!String(input.userQuery || '').trim()) return true;
  return input.triggerHit === true;
}
