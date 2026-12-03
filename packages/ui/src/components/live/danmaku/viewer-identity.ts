import type { Side } from './shared'

/** 未选边观众按昵称稳定分边，避免所有礼物都被默认算给 A 方。 */
export function stableViewerSide(user: string): Side {
  const text = String(user || '观众')
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 2 === 0 ? 'a' : 'b'
}

export function viewerSideOrStable(known: ReadonlyMap<string, Side>, user: string): Side {
  return known.get(user) || stableViewerSide(user)
}

export interface JoinedCounts {
  a: number
  b: number
}

/** 记录或切换观众阵营，并维护双方人数；同一阵营重复输入不会重复计数。 */
export function assignViewerSide(
  known: Map<string, Side>,
  counts: JoinedCounts,
  user: string,
  side: Side,
): boolean {
  const previous = known.get(user)
  if (previous === side) return false
  if (previous) counts[previous] = Math.max(0, counts[previous] - 1)
  known.set(user, side)
  counts[side] += 1
  return true
}
