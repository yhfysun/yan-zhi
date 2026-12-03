import { describe, expect, it } from 'vitest'
import { assignViewerSide, stableViewerSide, viewerSideOrStable } from './viewer-identity'

describe('观众阵营归属', () => {
  it('同一昵称每次都得到同一默认阵营', () => {
    expect(stableViewerSide('观众甲')).toBe(stableViewerSide('观众甲'))
    expect(stableViewerSide('')).toBe(stableViewerSide('观众'))
  })

  it('明确选边优先于默认阵营', () => {
    const known = new Map([['观众甲', 'b'] as const])
    expect(viewerSideOrStable(known, '观众甲')).toBe('b')
  })

  it('默认分边能覆盖两边，不会全部落到 A 方', () => {
    const sides = new Set(Array.from({ length: 20 }, (_, i) => stableViewerSide(`观众${i}`)))
    expect(sides).toEqual(new Set(['a', 'b']))
  })

  it('重复选边不重复计数，换边会同步扣减原阵营', () => {
    const known = new Map<string, 'a' | 'b'>()
    const counts = { a: 0, b: 0 }
    expect(assignViewerSide(known, counts, '观众甲', 'a')).toBe(true)
    expect(assignViewerSide(known, counts, '观众甲', 'a')).toBe(false)
    expect(counts).toEqual({ a: 1, b: 0 })
    expect(assignViewerSide(known, counts, '观众甲', 'b')).toBe(true)
    expect(counts).toEqual({ a: 0, b: 1 })
  })
})
