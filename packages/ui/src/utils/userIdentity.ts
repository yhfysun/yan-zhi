export interface UserIdentityLike {
  username?: string | null;
  displayName?: string | null;
}

/** 头像短标识：体验账号用 y·1/y·2/y·3，超管显示“超管”，其余优先显示名首字。 */
export function userAvatarLabel(user?: UserIdentityLike | null): string {
  const username = String(user?.username || '').trim();
  const displayName = String(user?.displayName || '').trim();
  const demo = /^yanzhi_demo(\d+)$/i.exec(username) || /^体验账号\s*(\d+)$/.exec(displayName);
  if (demo) return `y·${demo[1]}`;
  if (/^yanzhipower$/i.test(username) || displayName === '超管') return '超管';
  const preferred = displayName || username;
  return Array.from(preferred)[0]?.toUpperCase() || 'U';
}

export function userDisplayName(user?: UserIdentityLike | null): string {
  return String(user?.displayName || user?.username || '账号').trim() || '账号';
}

export function userIdentityTitle(user?: UserIdentityLike | null): string {
  const username = String(user?.username || '').trim();
  const displayName = String(user?.displayName || '').trim();
  if (displayName && username && displayName !== username) return `${displayName}（${username}）`;
  return displayName || username || '账号';
}
