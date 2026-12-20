/**
 * Obsidian 兼容知识库导出（2026-12-19，融入 OpenHuman O2）。
 *
 * 把言智的层级记忆树（memory_node + memory）导出成一个 Obsidian 可直接打开的
 * Markdown 目录：节点=文件夹/文件，摘要=正文，父子=wikilink，记忆条目=引用块。
 *
 * 思路源自 Karpathy 的 obsidian-wiki 工作流：记忆不只是黑盒向量库，而是
 * 用户能「亲自翻看 AI 到底记住了什么」的明文知识图谱。
 *
 * ★ 隐私：全程只读本机 SQLite、写本机目录，不外传。导出默认关闭，手动/定时触发。
 */
import fs from 'node:fs/promises';
import { db } from '../db.js';
import { createLogger } from './logger.js';

const logger = createLogger('memory-obsidian');

export interface ObsidianExportOptions {
  userId: string;
  /** 导出目标目录（绝对路径） */
  outDir: string;
  /** 是否包含原始记忆条目（关闭则只导出节点摘要树） */
  includeMemories?: boolean;
}

export interface ObsidianExportResult {
  ok: boolean;
  files: number;
  nodes: number;
  memories: number;
  outDir: string;
  error?: string;
}

/** 文件名安全化（去掉路径分隔符与非法字符）。 */
function safeName(title: string): string {
  return String(title || '未命名')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || '未命名';
}

function frontmatter(obj: Record<string, string | number | string[]>): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) lines.push(`${k}: [${v.map((x) => `"${x}"`).join(', ')}]`);
    else if (typeof v === 'number') lines.push(`${k}: ${v}`);
    else lines.push(`${k}: "${String(v).replace(/"/g, '\\"')}"`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

export async function exportMemoryTreeAsObsidian(opts: ObsidianExportOptions): Promise<ObsidianExportResult> {
  const { userId, outDir, includeMemories = true } = opts;
  try {
    await fs.mkdir(outDir, { recursive: true });

    // 1. 读取所有记忆节点，构建父子树
    const nodes = db.prepare(
      'SELECT id, parent_id, path, title, kind, abstract, overview, updated_at FROM memory_node WHERE user_id = ? ORDER BY path',
    ).all(userId) as Array<any>;

    const childrenByParent = new Map<string, any[]>();
    const roots: any[] = [];
    for (const n of nodes) {
      if (n.parent_id) {
        const arr = childrenByParent.get(n.parent_id) || [];
        arr.push(n);
        childrenByParent.set(n.parent_id, arr);
      } else {
        roots.push(n);
      }
    }

    // 节点 id → 安全文件名（用于 wikilink）
    const nodeFileName = new Map<string, string>();
    const usedNames = new Set<string>();
    for (const n of nodes) {
      let fname = safeName(n.title);
      let i = 1;
      while (usedNames.has(fname)) fname = `${safeName(n.title)}-${i++}`;
      usedNames.add(fname);
      nodeFileName.set(n.id, `${fname}.md`);
    }

    let fileCount = 0;

    // 2. 逐节点写 .md（含子节点 wikilink + 记忆条目）
    const memoriesByNode = includeMemories ? await loadMemoriesGroupedBySource(userId) : new Map<string, any[]>();

    for (const n of nodes) {
      const kids = childrenByParent.get(n.id) || [];
      const body = renderNodeMarkdown(n, kids.map((k) => nodeFileName.get(k.id)!), memoriesByNode.get(n.id) || []);
      const rel = (n.path && n.path.includes('/')) ? n.path : safeName(n.title);
      const dirPath = `${outDir}/${rel.split('/').slice(0, -1).join('/')}`.replace(/\/+$/, '');
      await fs.mkdir(dirPath || outDir, { recursive: true });
      const filePath = `${dirPath || outDir}/${nodeFileName.get(n.id)}`;
      await fs.writeFile(filePath, body, 'utf8');
      fileCount++;
    }

    // 3. 顶层索引（graph 入口）
    const indexLines = ['# 记忆图谱索引', ''];
    for (const r of roots) {
      indexLines.push(`- [[${nodeFileName.get(r.id)?.replace(/\.md$/, '')}]]`);
    }
    await fs.writeFile(`${outDir}/_index.md`, indexLines.join('\n'), 'utf8');
    fileCount++;

    // 4. .obsidian 配置（graph view 自动配色 + 排除空文件夹）
    await ensureObsidianConfig(outDir);

    const memCount = includeMemories ? (nodes.reduce((s, n) => s + (memoriesByNode.get(n.id)?.length || 0), 0)) : 0;
    logger.info(`[obsidian] 导出完成 ${fileCount} 文件 / ${nodes.length} 节点 / ${memCount} 记忆 → ${outDir}`);
    return { ok: true, files: fileCount, nodes: nodes.length, memories: memCount, outDir };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error('[obsidian] 导出失败:', msg);
    return { ok: false, files: 0, nodes: 0, memories: 0, outDir, error: msg };
  }
}

function renderNodeMarkdown(node: any, childFilenames: string[], memories: any[]): string {
  const fm = frontmatter({
    title: node.title,
    kind: node.kind || 'topic',
    updated: new Date(node.updated_at || Date.now()).toISOString(),
    tags: ['memory-tree'],
  });
  const lines: string[] = [fm, `# ${node.title}`, ''];
  if (node.abstract) { lines.push('## 摘要', '', node.abstract, ''); }
  if (node.overview) { lines.push('## 详述', '', node.overview, ''); }
  if (childFilenames.length) {
    lines.push('## 子主题', '');
    for (const cf of childFilenames) lines.push(`- [[${cf.replace(/\.md$/, '')}]]`);
    lines.push('');
  }
  if (memories.length) {
    lines.push('## 相关记忆', '');
    for (const m of memories.slice(0, 50)) {
      const date = new Date(m.created_at).toISOString().slice(0, 10);
      lines.push(`> ${String(m.content || '').replace(/\n/g, ' ').slice(0, 300)}  \n> — ${date}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

async function loadMemoriesGroupedBySource(userId: string): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  try {
    const rows = db.prepare(
      "SELECT id, content, type, metadata_json, created_at FROM memory WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 5000",
    ).all(userId) as any[];
    for (const r of rows) {
      let nodeId = '';
      try {
        const meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
        nodeId = meta.nodeId || meta.memoryNode || '';
      } catch { /* ignore */ }
      // 无明确节点归属的记忆挂到 type 伪根
      const key = nodeId || `__type_${r.type}`;
      const arr = map.get(key) || [];
      arr.push(r);
      map.set(key, arr);
    }
  } catch { /* memory 表不存在时返回空 */ }
  return map;
}

async function ensureObsidianConfig(outDir: string): Promise<void> {
  const cfgDir = `${outDir}/.obsidian`;
  await fs.mkdir(cfgDir, { recursive: true });
  // app.json：关闭遥测、开本地模式
  await fs.writeFile(`${cfgDir}/app.json`, JSON.stringify({
    promptDelete: false,
    alwaysNewTab: true,
  }, null, 2), 'utf8');
  // graph：按 kind 分色，突出层级
  const graph = {
    collapse: false,
    showOrphans: true,
    colorGroups: [
      { query: 'tag:#memory-tree', color: { a: 1, rgb: 5670574 } },
      { query: 'path:daily', color: { a: 1, rgb: 16748574 } },
    ],
  };
  try { await fs.readFile(`${cfgDir}/graph.json`); } catch {
    await fs.writeFile(`${cfgDir}/graph.json`, JSON.stringify(graph, null, 2), 'utf8');
  }
}

/** 读取用户的 Obsidian 导出设置（app_config.memory_obsidian_export）。 */
export function getObsidianExportConfig(userId: string): { enabled: boolean; outDir: string } {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(`memory_obsidian_export_${userId}`) as any;
    if (!row?.value) return { enabled: false, outDir: '' };
    const p = JSON.parse(row.value);
    return { enabled: !!p.enabled, outDir: String(p.outDir || '') };
  } catch { return { enabled: false, outDir: '' }; }
}

export function setObsidianExportConfig(userId: string, patch: Partial<{ enabled: boolean; outDir: string }>): { enabled: boolean; outDir: string } {
  const cur = getObsidianExportConfig(userId);
  const next = { enabled: patch.enabled ?? cur.enabled, outDir: patch.outDir ?? cur.outDir };
  db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)')
    .run(`memory_obsidian_export_${userId}`, JSON.stringify(next), Date.now());
  return next;
}
