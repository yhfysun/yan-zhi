/**
 * 大纲 ↔ simple-mind-map 节点树转换（2026-12-29，问题账本 #23）。
 * 为什么不用 simple-mind-map 自带 parse/markdown.js：它经 vite 预打包后依赖 Node `assert`，
 * 浏览器里 transformMarkdownTo 直接抛 `strictEqual is not a function`（真机堆栈实锤），
 * 导致画布静默退化成空「中心主题」。这里用零依赖的缩进大纲规则替代，行为可单测。
 *
 * 规则（兼容三种写法，混用也行）：
 *  - `#`/`##`… 标题：层级 = 井号数 - 1
 *  - `- `/`* `/`+ ` 列表项：层级 = 上下文标题层级 + 1 + floor(缩进/2)（tab 记 2 空格）
 *  - 裸文本行：层级 = floor(缩进/2)（Cherry/幕布式纯大纲）
 * 第一个节点为根；后续更浅的兄弟根节点会被忽略（与脑图单根模型一致）。
 */

export interface MindNode {
  data: { text: string }
  children: MindNode[]
}

export function outlineToTree(md: string): MindNode | null {
  const lines = String(md || '').split(/\r?\n/)
  const root: MindNode = { data: { text: '' }, children: [] }
  const stack: MindNode[] = [root]
  const levels: number[] = [-1]
  let contextHeading = -1 // 最近标题的层级；无标题时列表从 0 起
  for (const raw of lines) {
    if (!raw.trim()) continue
    const m = raw.match(/^([ \t]*)((?:([-*+])\s+)|(#+)\s+)?(.*)$/)
    if (!m) continue
    const [, ws, , bullet, hashes, rest] = m
    const text = (rest || '').trim()
    if (!text) continue
    const indent = ws.replace(/\t/g, '  ').length
    let level: number
    if (hashes) {
      level = hashes.length - 1
      contextHeading = level
    } else if (bullet) {
      level = contextHeading + 1 + Math.floor(indent / 2)
    } else {
      level = Math.floor(indent / 2)
    }
    while (levels.length && levels[levels.length - 1] >= level) {
      levels.pop()
      stack.pop()
    }
    const node: MindNode = { data: { text }, children: [] }
    const parent = stack[stack.length - 1] || root
    parent.children.push(node)
    stack.push(node)
    levels.push(level)
  }
  return root.children[0] || null
}

export function treeToOutline(node: MindNode | null): string {
  if (!node?.data?.text) return ''
  const out: string[] = []
  const walk = (n: MindNode, depth: number) => {
    out.push(`${'  '.repeat(depth)}- ${n.data.text}`)
    for (const c of n.children || []) walk(c, depth + 1)
  }
  walk(node, 0)
  return out.join('\n') + '\n'
}
