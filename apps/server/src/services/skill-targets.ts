// Skill 出向分发的「目标适配器」注册表（2026-12-28）
//
// ★ 定位：本文件只负责「某个 skill 在某个外部编辑器里应该长成什么样」——
//   纯字符串/路径计算，不碰磁盘、不碰数据库。真正写盘在 services/skill-distribution.ts。
//   这样拆是为了让 layout 的单测能在没有文件系统的情况下断言字节级输出。
//
// 机制参考 PromptHub 的「一份母版 → 多工具分发」，但不引入其代码（AGPL-3.0）。
// 关键差异（有意为之）：
//   1. 只做 copy，不做 symlink（见 skill-distribution.ts 注释）；
//   2. 只出向、不回写：DB 永远是真相源（与 skill-files.ts:4-5 的既有立场一致）。
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { skillDirName, type SkillFileEntry } from './skill-files.js';

export type SkillTargetScope = 'global' | 'project';

export interface SkillTargetContext {
  /** 用户主目录（os.homedir()） */
  home: string;
  /** 项目根：本机 = 有效工作目录，设备壳 = 下发的 workspaceDir；拿不到为空串 */
  projectRoot: string;
  isWin: boolean;
}

export interface SkillTargetAdapter {
  id: string;
  label: string;
  scope: SkillTargetScope;
  /** 目标是否要求单文件（codex prompts / AGENTS.md）：子目录文件必须内联成附录 */
  singleFile: boolean;
  /** UI 文案：会往哪里写、会不会进 git */
  note: string;
  /** 解析目标根目录；返回空串表示当前上下文拿不到该目标（例如没有项目根） */
  rootDir(ctx: SkillTargetContext): string;
  /** 该 rootDir 是否已存在（决定 UI 显示「已检测到」还是「将创建」） */
  exists(rootDir: string): boolean;
  /** 产出待写文件列表；rel 相对于 rootDir */
  layout(input: SkillRenderInput, ctx: SkillTargetContext): Array<{ rel: string; content: string }>;
}

export interface SkillRenderInput {
  name: string;
  description: string;
  triggers: string[];
  body: string;
  files: SkillFileEntry[];
}

/** frontmatter 标量值的安全写出：含 YAML 特殊字符时加双引号 */
function yamlValue(value: string): string {
  const v = value.trim();
  if (!v) return '""';
  // 双引号、冒号+空格、井号、行首特殊符、花/方括号 ⇒ 必须引号包裹
  if (/["#]|:\s|^[-?:,[\]{}&*!|>%@`]|[[\]{},]/.test(v) || /[{}[\]]/.test(v)) {
    return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
  }
  return v;
}

/**
 * 反序列化：把 DB 里的 (name, description, triggers, body) 拼回带 YAML frontmatter 的 SKILL.md。
 * 与 packages/core/src/skill/loader.ts:12 parseSkillMd 的键口径对齐（name/description/triggers），
 * 保证分发出去的文件再被言智导入时能被同一套解析读回来（往返一致）。
 */
export function stringifySkillMd(input: SkillRenderInput): string {
  const lines: string[] = ['---'];
  lines.push(`name: ${yamlValue(input.name || 'skill')}`);
  if (input.description) lines.push(`description: ${yamlValue(input.description)}`);
  const triggers = (input.triggers || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (triggers.length) lines.push(`triggers: [${triggers.map((t) => yamlValue(t)).join(', ')}]`);
  lines.push('---', '', input.body || '');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/**
 * 单文件目标的正文摊平：把子目录文件内联成附录。
 * ★ 为什么摊平而不是丢弃：Codex 的 prompts/ 与 AGENTS.md 只有一个文件，
 *   丢掉 references/*.md 等于静默少内容，比"附录难看一点"糟得多。
 */
export function flattenToSingleFile(input: SkillRenderInput): string {
  const main = input.body || '';
  const files = (input.files || []).filter((f) => f && f.content != null);
  if (!files.length) return main;
  const appendix = files
    .map((f) => `\n\n---\n\n## 附：${f.path}\n\n${f.content}`)
    .join('');
  return `${main}${appendix}`;
}

/** 归一成一个可比较/可哈希的稳定文本（换行统一 \n，去掉尾部空白） */
export function normalizeForHash(content: string): string {
  return String(content || '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
}

export function contentHash(entries: Array<{ rel: string; content: string }>): string {
  const h = createHash('sha256');
  for (const e of [...entries].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    h.update(e.rel.replace(/\\/g, '/'));
    h.update('\0');
    h.update(normalizeForHash(e.content));
    h.update('\0');
  }
  return h.digest('hex');
}

function joinPosix(base: string, rel: string): string {
  return path.join(base, ...String(rel).split('/'));
}

/** AGENTS.md 的幂等哨兵（唯一允许「往用户既有文件里写」的目标，必须可精确摘除） */
export const AGENTS_BLOCK_BEGIN = (name: string) => `<!-- yanzhi:skill:begin:${name} -->`;
export const AGENTS_BLOCK_END = (name: string) => `<!-- yanzhi:skill:end:${name} -->`;

export function buildAgentsBlock(name: string, input: SkillRenderInput): string {
  const inner = normalizeForHash(flattenToSingleFile(input));
  return `${AGENTS_BLOCK_BEGIN(name)}\n\n${inner}\n\n${AGENTS_BLOCK_END(name)}`;
}

/**
 * 把「已经渲染好的块文本」写进 AGENTS.md：只替换自己那对哨兵之间的内容；
 * 没有哨兵就追加到文件末尾；**永远不整文件覆盖**（AGENTS.md 是用户文件）。
 * ★ 参数是字面块文本而不是渲染入参 —— 否则调用方传进来的块会被再摊平一次，
 *   子目录文件的附录会重复出现（真机踩到）。
 */
export function upsertAgentsBlockText(
  original: string,
  name: string,
  block: string,
): { next: string; changed: boolean; appended: boolean } {
  const begin = AGENTS_BLOCK_BEGIN(name);
  const end = AGENTS_BLOCK_END(name);
  const i = original.indexOf(begin);
  const j = original.indexOf(end);
  if (i >= 0 && j > i) {
    const next = original.slice(0, i) + block + original.slice(j + end.length);
    return { next, changed: next !== original, appended: false };
  }
  const trimmed = original.replace(/\s+$/, '');
  const next = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  return { next, changed: next !== original, appended: true };
}

/** 便捷封装：按渲染入参现算块文本再写入 */
export function upsertAgentsBlock(
  original: string,
  name: string,
  input: SkillRenderInput,
): { next: string; changed: boolean; appended: boolean } {
  return upsertAgentsBlockText(original, name, buildAgentsBlock(name, input));
}

/** 从 AGENTS.md 文本里摘掉某个 skill 的块（撤销分发用；不动其它任何内容） */
export function removeAgentsBlock(original: string, name: string): { next: string; changed: boolean } {
  const begin = AGENTS_BLOCK_BEGIN(name);
  const end = AGENTS_BLOCK_END(name);
  const i = original.indexOf(begin);
  const j = original.indexOf(end);
  if (i < 0 || j <= i) return { next: original, changed: false };
  const next = (original.slice(0, i) + original.slice(j + end.length)).replace(/\n{3,}/g, '\n\n');
  return { next, changed: next !== original };
}

function safeTriggers(input: SkillRenderInput): string[] {
  return (input.triggers || []).map((t) => String(t || '').trim()).filter(Boolean);
}

const claudeGlobal: SkillTargetAdapter = {
  id: 'claude-global',
  label: 'Claude Code（全局技能）',
  scope: 'global',
  singleFile: false,
  note: '写入 ~/.claude/skills/<技能名>/，含子目录文件；目录不存在会创建。',
  rootDir: (ctx) => joinPosix(ctx.home, '.claude/skills'),
  exists: (root) => existsSync(root),
  layout: (input) => {
    const dir = skillDirName(input.name);
    const entries = [{ rel: `${dir}/SKILL.md`, content: stringifySkillMd(input) }];
    for (const f of input.files || []) {
      if (f && typeof f.content === 'string') entries.push({ rel: `${dir}/${f.path}`, content: f.content });
    }
    return entries;
  },
};

const codexGlobal: SkillTargetAdapter = {
  id: 'codex-global',
  label: 'Codex（自定义提示）',
  scope: 'global',
  singleFile: true,
  note: '写入 ~/.codex/prompts/<技能名>.md；Codex 提示是单文件，子目录文件内联为附录。',
  rootDir: (ctx) => {
    const prompts = joinPosix(ctx.home, '.codex/prompts');
    if (existsSync(prompts)) return prompts;
    // 只有 prompts/ 不存在时才认 skills/，避免把提示写到一个 Codex 不读的地方
    const skills = joinPosix(ctx.home, '.codex/skills');
    if (existsSync(skills)) return skills;
    return prompts;
  },
  exists: (root) => existsSync(root),
  layout: (input) => [{ rel: `${skillDirName(input.name)}.md`, content: flattenToSingleFile(input) }],
};

const cursorProject: SkillTargetAdapter = {
  id: 'cursor-project',
  label: 'Cursor（项目规则）',
  scope: 'project',
  singleFile: true,
  note: '写入 <工作目录>/.cursor/rules/<技能名>.mdc —— 这是仓库文件，会进 git、会出现在 diff 里。',
  rootDir: (ctx) => (ctx.projectRoot ? joinPosix(ctx.projectRoot, '.cursor/rules') : ''),
  exists: (root) => !!root && existsSync(root),
  layout: (input) => {
    const desc = (input.description || input.name).replace(/\s+/g, ' ').slice(0, 260);
    const fm = ['---', `description: ${yamlValue(desc)}`, 'globs:', 'alwaysApply: false', '---', ''].join('\n');
    return [{ rel: `${skillDirName(input.name)}.mdc`, content: fm + flattenToSingleFile(input) }];
  },
};

const agentsBlock: SkillTargetAdapter = {
  id: 'agents-block',
  label: 'AGENTS.md（通用项目约定）',
  scope: 'project',
  singleFile: true,
  note: '在 <工作目录>/AGENTS.md 里用哨兵注释维护本技能那一段；只替换自己那段、首次写入前备份，绝不整文件覆盖。同样是仓库文件，会进 git。',
  rootDir: (ctx) => (ctx.projectRoot ? ctx.projectRoot : ''),
  exists: (root) => !!root && existsSync(joinPosix(root, 'AGENTS.md')),
  layout: (input) => [{ rel: 'AGENTS.md', content: buildAgentsBlock(skillDirName(input.name), input) }],
};

export const SKILL_TARGETS: SkillTargetAdapter[] = [claudeGlobal, codexGlobal, cursorProject, agentsBlock];

export function getTargetAdapter(id: string): SkillTargetAdapter | null {
  return SKILL_TARGETS.find((t) => t.id === id) || null;
}

export interface TargetStatus {
  id: string;
  label: string;
  scope: SkillTargetScope;
  singleFile: boolean;
  note: string;
  root: string;
  /** 目录/文件已存在 = 编辑器在用；不存在也可能可写（会被 mkdir） */
  detected: boolean;
  /** 当前上下文能不能拿到这个根（project 目标在没有工作目录时拿不到） */
  available: boolean;
  granted: boolean;
}

export function detectTargets(ctx: SkillTargetContext, grantedIds: string[] = []): TargetStatus[] {
  const granted = new Set(grantedIds);
  return SKILL_TARGETS.map((adapter) => {
    let root = '';
    try { root = adapter.rootDir(ctx) || ''; } catch { root = ''; }
    return {
      id: adapter.id,
      label: adapter.label,
      scope: adapter.scope,
      singleFile: adapter.singleFile,
      note: adapter.note,
      root,
      detected: !!root && adapter.exists(root),
      available: !!root,
      granted: granted.has(adapter.id),
    };
  });
}
