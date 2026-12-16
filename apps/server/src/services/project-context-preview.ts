import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { loadProjectSkills } from './project-skills.js';
import { getModeTeamView } from './mode-team-service.js';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'build', '.git', '.cache', 'coverage', '.codegraph']);

interface ContextItem {
  id: string;
  type: 'rule' | 'skill' | 'memory' | 'team';
  title: string;
  source: string;
  summary: string;
  chars: number;
  estimatedTokens: number;
}

function parseArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
  } catch {
    return [];
  }
}

function rulesInWorkspace(root: string): Array<{ source: string; content: string }> {
  const out: Array<{ source: string; content: string }> = [];
  const rootPath = path.resolve(root);
  const rootAgents = path.join(rootPath, 'AGENTS.md');
  if (fs.existsSync(rootAgents)) {
    try { out.push({ source: 'AGENTS.md', content: fs.readFileSync(rootAgents, 'utf8') }); } catch { /* ignore */ }
  }
  const rulesDir = path.join(rootPath, '.yan-zhi', 'rules');
  try {
    for (const name of fs.readdirSync(rulesDir).filter((n) => n.toLowerCase().endsWith('.md')).sort()) {
      try {
        out.push({
          source: `.yan-zhi/rules/${name}`,
          content: fs.readFileSync(path.join(rulesDir, name), 'utf8'),
        });
      } catch { /* ignore */ }
    }
  } catch { /* absent */ }
  return out;
}

function nestedRules(root: string): Array<{ source: string; content: string }> {
  const out: Array<{ source: string; content: string }> = [];
  const stack: Array<{ dir: string; rel: string; depth: number }> = [{ dir: root, rel: '', depth: 0 }];
  let visited = 0;
  while (stack.length && visited < 160) {
    const cur = stack.pop()!;
    visited += 1;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch { continue; }
    if (cur.depth > 0) {
      const found = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === 'agents.md');
      if (found) {
        const rel = cur.rel ? `${cur.rel}/${found.name}` : found.name;
        try { out.push({ source: rel, content: fs.readFileSync(path.join(cur.dir, found.name), 'utf8') }); } catch { /* ignore */ }
      }
    }
    if (cur.depth >= 2) continue;
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      stack.push({
        dir: path.join(cur.dir, entry.name),
        rel: cur.rel ? `${cur.rel}/${entry.name}` : entry.name,
        depth: cur.depth + 1,
      });
    }
  }
  return out;
}

function estimateTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 2));
}

export function buildProjectContextPreview(userId: string, conversationId: string) {
  const conv = db.prepare(
    'SELECT id, title, mode, space_id, agent_id FROM conversation WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).get(conversationId, userId) as {
    id: string;
    title?: string;
    mode?: string;
    space_id?: string | null;
    agent_id?: string | null;
  } | undefined;
  if (!conv) throw new Error('会话不存在或不属于当前用户');

  const space = conv.space_id
    ? db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(conv.space_id, userId) as any
    : undefined;
  const dirs = Array.from(new Set([
    ...(space?.dir_path ? [String(space.dir_path)] : []),
    ...parseArray(space?.dirs_json),
  ])).filter((dir) => {
    try { return fs.statSync(dir).isDirectory(); } catch { return false; }
  });

  const items: ContextItem[] = [];
  const seenRuleSources = new Set<string>();
  for (const dir of dirs) {
    for (const rule of [...rulesInWorkspace(dir), ...nestedRules(dir)]) {
      const key = `${path.resolve(dir)}\u0000${rule.source}`;
      if (seenRuleSources.has(key)) continue;
      seenRuleSources.add(key);
      const content = rule.content.slice(0, 8000);
      items.push({
        id: `rule:${key}`,
        type: 'rule',
        title: rule.source,
        source: dir,
        summary: content.replace(/\s+/g, ' ').trim().slice(0, 180),
        chars: content.length,
        estimatedTokens: estimateTokens(content.length),
      });
    }
    for (const skill of loadProjectSkills(dir)) {
      items.push({
        id: `skill:${dir}:${skill.name}`,
        type: 'skill',
        title: skill.name,
        source: skill.source,
        summary: skill.description || skill.body.slice(0, 180),
        chars: skill.body.length,
        estimatedTokens: estimateTokens(skill.body.length),
      });
    }
  }

  // 空间记忆节点（L0/L1）与条目。只返回当前项目空间的节点。
  if (conv.space_id) {
    try {
      const nodes = db.prepare(
        `SELECT id, path, title, abstract, overview
           FROM memory_node
          WHERE user_id = ? AND scope_type = 'space' AND scope_id = ?
          ORDER BY updated_at DESC LIMIT 30`,
      ).all(userId, conv.space_id) as any[];
      for (const node of nodes) {
        const content = String(node.overview || node.abstract || '');
        items.push({
          id: `memory:${node.id}`,
          type: 'memory',
          title: String(node.title || node.path || '项目记忆'),
          source: String(node.path || ''),
          summary: String(node.abstract || content.slice(0, 180)),
          chars: content.length,
          estimatedTokens: estimateTokens(content.length),
        });
      }
    } catch { /* 记忆地图表不存在时忽略 */ }
  }

  const mode = String(conv.mode || 'office');
  const team = getModeTeamView(userId, mode, conversationId);
  for (const member of team.members) {
    const content = `${member.roleLabel} ${member.summary}`;
    items.push({
      id: `team:${member.agentId}`,
      type: 'team',
      title: member.name,
      source: member.source,
      summary: `${member.roleLabel}：${member.summary}`,
      chars: content.length,
      estimatedTokens: estimateTokens(content.length),
    });
  }

  return {
    conversationId,
    mode,
    space: space ? {
      id: String(space.id),
      name: String(space.name || ''),
      dirs,
    } : null,
    items,
    counts: {
      rule: items.filter((item) => item.type === 'rule').length,
      skill: items.filter((item) => item.type === 'skill').length,
      memory: items.filter((item) => item.type === 'memory').length,
      team: items.filter((item) => item.type === 'team').length,
    },
    estimatedTokens: items.reduce((sum, item) => sum + item.estimatedTokens, 0),
  };
}
