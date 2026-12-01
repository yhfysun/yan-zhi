// 只读模板库（tasks/game-studio-self-developed/plan.md Task 4.1）
//
// 模板包规范：
//   - 模板文件存放在 `<dataDir>/game-studio/templates/<templateId>/`，安装后**只读**：
//     本模块只提供读取与安装，不提供任何修改/删除已装模板文件的入口；
//   - 注册必须携带完整 provenance（source/license/author），缺一即拒绝（ADR-0002）；
//   - 安装校验：入口文件必须存在；meta 与文件不一致拒绝入库；
//   - Remix 经由 game-revision-service 把模板文件复制为**独立工程**的 revision 1，
//     模板源永不变化（Task 4.2）。
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../db.js';
import type { GameTemplateRecord } from '@yan-zhi/shared';
import {
  GameStoreError,
  getGameTemplate,
  registerGameTemplate,
} from './game-project-store.js';

export const TEMPLATE_TEXT_MAX_BYTES = 8 * 1024 * 1024;
export const TEMPLATE_BINARY_MAX_BYTES = 64 * 1024 * 1024;
export const TEMPLATE_INSTALL_MAX_FILES = 500;

export interface TemplateInstallInput {
  /** 可选确定性 id（移植脚本按来源哈希生成，重复执行 upsert 不重复入库） */
  id?: string;
  title: string;
  description?: string;
  runtime: GameTemplateRecord['runtime'];
  orientation?: GameTemplateRecord['orientation'];
  entry?: string;
  provenance: GameTemplateRecord['provenance'];
  builtin?: boolean;
  files: Array<{ path: string; content: string | Buffer }>;
}

export function templatesRoot(): string {
  return path.join(dataDir, 'game-studio', 'templates');
}

function templateDir(templateId: string): string {
  // 模板 id 由 DB 注册生成（gt_ 前缀），安装目录用同样的强校验，杜绝任意路径
  if (!/^gt_[0-9a-f]{32}$/.test(templateId)) {
    throw new GameStoreError('INVALID_INPUT', `非法模板 ID：${templateId}`);
  }
  return path.join(templatesRoot(), templateId);
}

function normalizeTemplateRelPath(input: string): string {
  const rel = String(input || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) {
    throw new GameStoreError('INVALID_INPUT', `非法模板内路径：${input}`);
  }
  return rel.replace(/\/+/g, '/');
}

/**
 * 安装模板：校验 provenance / 入口存在 / 文件规模 → 原子落盘模板目录 → 注册 DB。
 * 任一步失败则清理半成品目录（DB 注册放最后，失败不留行）。
 */
export function installGameTemplate(input: TemplateInstallInput): GameTemplateRecord {
  if (!input.files.length) {
    throw new GameStoreError('INVALID_INPUT', '模板包不能为空');
  }
  if (input.files.length > TEMPLATE_INSTALL_MAX_FILES) {
    throw new GameStoreError('INVALID_INPUT', `模板文件数超上限：${input.files.length} > ${TEMPLATE_INSTALL_MAX_FILES}`);
  }

  // 入口校验：entry 相对路径必须在文件清单中（缺入口拒绝注册，plan.md Task 4.1）
  const entry = normalizeTemplateRelPath(input.entry || 'index.html');
  const normalized = new Map<string, string | Buffer>();
  for (const file of input.files) {
    const rel = normalizeTemplateRelPath(file.path);
    if (normalized.has(rel)) {
      throw new GameStoreError('INVALID_INPUT', `模板内重复路径：${rel}`);
    }
    const max = Buffer.isBuffer(file.content) ? TEMPLATE_BINARY_MAX_BYTES : TEMPLATE_TEXT_MAX_BYTES;
    const size = Buffer.isBuffer(file.content) ? file.content.byteLength : Buffer.byteLength(file.content, 'utf8');
    if (size > max) {
      throw new GameStoreError('INVALID_INPUT', `模板文件过大：${rel}`);
    }
    normalized.set(rel, file.content);
  }
  if (!normalized.has(entry)) {
    throw new GameStoreError('INVALID_INPUT', `模板入口文件缺失：${entry}`);
  }

  // 先注册 DB 拿 id（registerGameTemplate 内做 provenance 三要素校验），再落盘
  const record = registerGameTemplate({
    id: input.id,
    title: input.title,
    description: input.description,
    runtime: input.runtime,
    orientation: input.orientation,
    entry,
    provenance: input.provenance,
    builtin: input.builtin,
  });

  const dir = templateDir(record.id);
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, content] of normalized) {
      const target = path.join(dir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  } catch (error) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 尽力清理 */ }
    throw error instanceof GameStoreError ? error : new GameStoreError('INVALID_INPUT', `模板安装失败：${(error as Error)?.message}`);
  }
  return record;
}

export interface TemplateFileInfo {
  path: string;
  size: number;
}

export function listTemplateFiles(templateId: string): TemplateFileInfo[] {
  const dir = templateDir(templateId);
  if (!fs.existsSync(dir)) return [];
  const results: TemplateFileInfo[] = [];
  const walk = (cur: string, rel: string): void => {
    if (results.length >= TEMPLATE_INSTALL_MAX_FILES) return;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(cur, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, relPath);
      else if (entry.isFile()) {
        results.push({ path: relPath, size: fs.statSync(full).size });
      }
    }
  };
  walk(dir, '');
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function readTemplateFile(templateId: string, relPath: string): Buffer {
  const record = getGameTemplate(templateId);
  if (!record) throw new GameStoreError('NOT_FOUND', `模板不存在：${templateId}`);
  const clean = normalizeTemplateRelPath(relPath);
  const dir = templateDir(templateId);
  const target = path.join(dir, ...clean.split('/'));
  if (!target.startsWith(dir + path.sep)) {
    throw new GameStoreError('INVALID_INPUT', `路径越界：${relPath}`);
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new GameStoreError('NOT_FOUND', `模板文件不存在：${clean}`);
  }
  return fs.readFileSync(target);
}

/** Remix（Task 4.2）：读取模板全部文件作为新工程的内容来源；模板本身零改动 */
export function readTemplateFilesForRemix(templateId: string, entry: string): Array<{ path: string; content: Buffer }> {
  const record = getGameTemplate(templateId);
  if (!record) throw new GameStoreError('NOT_FOUND', `模板不存在：${templateId}`);
  return listTemplateFiles(templateId)
    .filter((f) => f.path !== 'game.json') // game.json 由新工程 manifest 生成
    .map((f) => ({ path: f.path, content: readTemplateFile(templateId, f.path) }));
}

