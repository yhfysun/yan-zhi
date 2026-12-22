/**
 * 任务与目录的模式可见性（办公侧栏、开发/运维/安全任务树共用）。
 *
 * 默认按主模式隔离；只有显式写入 modes 的额外模式才允许跨模式显示。
 * 旧数据没有 mode / modes 时统一归 office。
 */
type ModeCarrier = {
  mode?: string | null;
  modes?: string[] | null;
};

type SpaceModeCarrier = {
  id?: string;
  parentId?: string | null;
  modes?: string[] | null;
};

function normalizeMode(value: unknown): string {
  const mode = String(value || '').trim();
  return mode || 'office';
}

export function conversationVisibleInMode(conv: ModeCarrier | null | undefined, activeMode: string): boolean {
  const mode = normalizeMode(activeMode);
  if (normalizeMode(conv?.mode) === mode) return true;
  return Array.isArray(conv?.modes) && conv.modes.includes(mode);
}

export function spaceVisibleInMode(space: SpaceModeCarrier | null | undefined, activeMode: string): boolean {
  const mode = normalizeMode(activeMode);
  const modes = Array.isArray(space?.modes)
    ? space.modes.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  return (modes.length ? modes : ['office']).includes(mode);
}

/**
 * 当前模式应显示的目录 ID：
 *   1. 目录 modes 显式包含当前模式；
 *   2. 或者目录树中存在当前模式的可见任务（含挂在子目录的任务，父目录一并纳入）。
 * 未归档/未删除任务才会让目录显形，避免回收站里的历史任务把空目录重新拉出来。
 */
export function visibleTaskSpaceIds(
  spaces: SpaceModeCarrier[] | null | undefined,
  conversations: Array<ModeCarrier & { spaceId?: string | null; archivedAt?: number | null; deletedAt?: number | null }> | null | undefined,
  activeMode: string,
): Set<string> {
  const list = Array.isArray(spaces) ? spaces : [];
  const byId = new Map<string, SpaceModeCarrier>();
  const visible = new Set<string>();
  for (const space of list) {
    if (!space?.id) continue;
    byId.set(space.id, space);
    if (spaceVisibleInMode(space, activeMode)) visible.add(space.id);
  }
  for (const conv of Array.isArray(conversations) ? conversations : []) {
    if (!conv || conv.archivedAt || conv.deletedAt || !conv.spaceId) continue;
    if (!conversationVisibleInMode(conv, activeMode)) continue;
    let current: SpaceModeCarrier | undefined = byId.get(conv.spaceId);
    const guard = new Set<string>();
    while (current?.id && !guard.has(current.id)) {
      guard.add(current.id);
      visible.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return visible;
}

/**
 * 从某个已选目录出发，取当前模式下该目录及其全部可见子目录。
 * 任务固定在项目根 spaceId 时，子目录里的任务也必须一起进入列表；
 * 子目录本身若不属于当前模式，不会因为父目录可见就被带出来。
 */
export function visibleTaskSpaceSubtreeIds(
  spaces: SpaceModeCarrier[] | null | undefined,
  rootId: string | null | undefined,
  visibleIds: Set<string>,
): Set<string> {
  const out = new Set<string>();
  if (!rootId || !visibleIds.has(rootId)) return out;
  const childrenByParent = new Map<string, string[]>();
  for (const space of Array.isArray(spaces) ? spaces : []) {
    if (!space?.id || !space.parentId) continue;
    const children = childrenByParent.get(space.parentId) || [];
    children.push(space.id);
    childrenByParent.set(space.parentId, children);
  }
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const childId of childrenByParent.get(id) || []) {
      if (visibleIds.has(childId)) stack.push(childId);
    }
  }
  return out;
}
