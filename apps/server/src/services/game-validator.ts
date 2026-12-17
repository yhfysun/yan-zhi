// 游戏工程静态校验器（tasks/game-studio-self-developed/plan.md Task 6.1）
//
// 检查项：清单完整性、入口存在、资源引用存在性、禁止外链、脚本语法、资源体积。
// 契约（plan.md §3.3 / Task 6.1 验收）：
//   - 每个诊断带 file / line / 原因 / 修复建议（fix）；
//   - 同一版本同一份文件，校验结果可重复、顺序稳定（诊断按 (file,line,code) 排序）；
//   - 结果作为 validate 证据入库（kind='validate'，绑定当时 revision）。
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import type { GameEvidenceDiagnostic } from '@yan-zhi/shared';
import { getGameProject, GameStoreError, insertGameEvidence, listGameAssets } from './game-project-store.js';
import { listProjectFiles, readProjectTextFile, readProjectFile } from './game-workspace-store.js';
import { computeFilesHash } from './game-revision-service.js';
import { parseGameKnowledgeMap } from './game-knowledge-service.js';
import { checkAssetsLedger } from './game-assets-ledger.js';

export type GameDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface GameValidationDiagnostic extends GameEvidenceDiagnostic {
  severity: GameDiagnosticSeverity;
  fix?: string;
}

export interface GameValidationResult {
  projectId: string;
  revision: number;
  ok: boolean;
  checkedFiles: number;
  diagnostics: GameValidationDiagnostic[];
  inputHash: string;
}

interface TextFile { path: string; content: string }

const EXTERNAL_RE = /^(https?:)?\/\//i;
const ALLOWED_SCHEME_RE = /^(data:|blob:|mailto:|#)/i;
const TEXT_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.md', '.csv', '.txt', '.svg', '.glsl']);
/** 单文件软上限：超过给 warning（素材层硬上限在 workspace，发布审计在素材清单） */
const LARGE_FILE_BYTES = 5 * 1024 * 1024;

function lineOf(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

function collectHtmlRefs(content: string): Array<{ attr: string; ref: string; line: number }> {
  const out: Array<{ attr: string; ref: string; line: number }> = [];
  const re = /\b(src|href)\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    out.push({ attr: m[1].toLowerCase(), ref: m[2], line: lineOf(content, m.index) });
  }
  return out;
}

function collectCssUrls(content: string): Array<{ ref: string; line: number }> {
  const out: Array<{ ref: string; line: number }> = [];
  const re = /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    out.push({ ref: m[1].trim(), line: lineOf(content, m.index) });
  }
  return out;
}

function collectJsHttpLiterals(content: string): Array<{ ref: string; line: number }> {
  const out: Array<{ ref: string; line: number }> = [];
  const re = /["'](https?:\/\/[^"'\s]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    out.push({ ref: m[1], line: lineOf(content, m.index) });
  }
  return out;
}

function refToFile(ref: string): string | null {
  // 去掉 query/hash；以 / 开头 = 工程根；否则相对（HTML 相对其所在目录，简化按根解析并接受 ../）
  let clean = ref.split('#')[0].split('?')[0];
  if (!clean || ALLOWED_SCHEME_RE.test(clean) || EXTERNAL_RE.test(clean)) return null;
  if (clean.startsWith('/')) clean = clean.slice(1);
  // 解析 ./ 与 ../（工程根相对）
  const parts: string[] = [];
  for (const seg of clean.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/** 静态校验主入口：只读工作区，不修改任何文件；重复调用结果一致 */
export function validateGameProject(projectId: string): GameValidationResult {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);

  const diagnostics: GameValidationDiagnostic[] = [];
  const files = listProjectFiles(projectId);
  const fileSet = new Set(files.map((f) => f.path));
  const textContents = new Map<string, string>();

  const readText = (path: string): string | null => {
    if (!TEXT_EXTS.has(extOf(path))) return null;
    if (!textContents.has(path)) {
      try {
        textContents.set(path, readProjectTextFile(projectId, path));
      } catch {
        return null;
      }
    }
    return textContents.get(path) ?? null;
  };

  // 1. 清单完整性：game.json 必须可解析且关键字段齐全
  const manifestText = readText('game.json');
  if (manifestText === null) {
    diagnostics.push({
      code: 'MANIFEST_MISSING', severity: 'error',
      message: 'game.json 不存在或不是文本文件', file: 'game.json',
      fix: '重新创建工程，或从模板 Remix 恢复清单',
    });
  } else {
    try {
      const parsed = JSON.parse(manifestText) as Record<string, unknown>;
      for (const field of ['schemaVersion', 'id', 'title', 'runtime', 'orientation', 'entry', 'status', 'currentRevision']) {
        if (parsed[field] === undefined) {
          diagnostics.push({
            code: 'MANIFEST_FIELD_MISSING', severity: 'error',
            message: `game.json 缺少字段 ${field}`, file: 'game.json',
            fix: `补上 "${field}" 字段（参考其它工程或模板）`,
          });
        }
      }
      if (typeof parsed.entry === 'string' && !fileSet.has(parsed.entry)) {
        diagnostics.push({
          code: 'MANIFEST_ENTRY_MISSING', severity: 'error',
          message: `清单入口文件不存在：${parsed.entry}`, file: 'game.json',
          fix: `创建 ${parsed.entry}，或修改 entry 指向已有 HTML`,
        });
      }
    } catch (e) {
      diagnostics.push({
        code: 'MANIFEST_INVALID_JSON', severity: 'error',
        message: `game.json 不是合法 JSON：${(e as Error).message}`, file: 'game.json',
        fix: '修复 JSON 语法（多见于漏逗号/多余引号）',
      });
    }
  }

  // 2. 入口存在（与清单 entry 双保险）
  if (!fileSet.has(project.entry)) {
    diagnostics.push({
      code: 'ENTRY_MISSING', severity: 'error',
      message: `入口文件不存在：${project.entry}`, file: project.entry,
      fix: `创建 ${project.entry}（可参考模板），或更新工程清单`,
    });
  }

  // 5. 可选教育知识契约：缺失允许；一旦存在必须可解析且字段完整。
  const knowledgeText = readText('design/knowledge.json');
  if (knowledgeText !== null) {
    const knowledge = parseGameKnowledgeMap(knowledgeText);
    for (const item of knowledge.diagnostics) {
      diagnostics.push({
        code: item.code,
        severity: 'error',
        message: item.message,
        file: 'design/knowledge.json',
        fix: '补全 knowledge goal、K 编号、来源、边界说明和 skill misconception，或删除该文件并声明本游戏不验证知识规则',
      });
    }
  }

  // 6. 素材台账契约（design/assets.csv，融入 create-game-assets 纪律）：
  //    孤儿素材 / Steam AI 披露 / 假透明（PNG 无 alpha）——见 game-assets-ledger.ts。
  //    ★ DB 素材库（game_asset）里已登记的（如 capture_cover 的 assets/cover.png）
  //      也算「已登记」，否则每个做过封面的工程都会被误报孤儿。
  {
    const ledgerText = readText('design/assets.csv');
    let dbAssetPaths = new Set<string>();
    try {
      dbAssetPaths = new Set(listGameAssets(projectId).map((a) => a.path.replace(/\\/g, '/')));
    } catch { /* 素材库读失败不阻断静态校验 */ }
    const ledgerDiags = checkAssetsLedger({
      csvText: ledgerText,
      assetFilePaths: files.map((f) => f.path),
      dbRegisteredPaths: dbAssetPaths,
      readPng: (p) => {
        try { return readProjectFile(projectId, p); } catch { return null; }
      },
    });
    for (const d of ledgerDiags) diagnostics.push(d);
  }

  // 3. HTML 资源引用 + 禁外链；CSS url() + 禁外链
  for (const file of files) {
    const ext = extOf(file.path);
    if (file.size > LARGE_FILE_BYTES) {
      diagnostics.push({
        code: 'LARGE_FILE', severity: 'warning',
        message: `文件较大：${formatBytes(file.size)}（软上限 ${formatBytes(LARGE_FILE_BYTES)}）`, file: file.path,
        fix: '压缩或拆分资源，避免预览/发布包过大',
      });
    }
    if (ext === '.html' || ext === '.htm') {
      const content = readText(file.path);
      if (content === null) continue;
      for (const { attr, ref, line } of collectHtmlRefs(content)) {
        if (EXTERNAL_RE.test(ref)) {
          diagnostics.push({
            code: 'EXTERNAL_LINK', severity: 'error',
            message: `禁止外链资源：${ref}`, file: file.path, line,
            fix: '把资源下载进 assets/ 并改为工程内相对路径（预览与发布均禁外链）',
          });
          continue;
        }
        if (ALLOWED_SCHEME_RE.test(ref)) continue;
        if (attr === 'href' && (ref.startsWith('#') || /\.html?($|[?#])/i.test(ref))) continue; // 页内锚点/页面跳转
        const resolved = refToFile(ref);
        if (resolved && !pathExistsInSet(fileSet, resolved)) {
          diagnostics.push({
            code: 'MISSING_RESOURCE', severity: 'error',
            message: `引用的资源不存在：${ref} → ${resolved}`, file: file.path, line,
            fix: `补齐文件 ${resolved}，或修正引用路径`,
          });
        }
      }
    }
    if (ext === '.css') {
      const content = readText(file.path);
      if (content === null) continue;
      for (const { ref, line } of collectCssUrls(content)) {
        if (EXTERNAL_RE.test(ref)) {
          diagnostics.push({
            code: 'EXTERNAL_LINK', severity: 'error',
            message: `CSS 禁止外链资源：${ref}`, file: file.path, line,
            fix: '把资源放入工程并使用相对路径',
          });
          continue;
        }
        const resolved = refToFile(ref);
        if (resolved && !fileSet.has(resolved)) {
          diagnostics.push({
            code: 'MISSING_RESOURCE', severity: 'error',
            message: `CSS 引用的资源不存在：${ref} → ${resolved}`, file: file.path, line,
            fix: `补齐文件 ${resolved}，或修正 url() 路径`,
          });
        }
      }
    }
    if (ext === '.js' || ext === '.mjs') {
      const content = readText(file.path);
      if (content === null) continue;
      for (const { ref, line } of collectJsHttpLiterals(content)) {
        diagnostics.push({
          code: 'EXTERNAL_LINK', severity: 'error',
          message: `脚本内发现外链地址：${ref}`, file: file.path, line,
          fix: '游戏运行不得请求外部网络；移除或替换为工程内资源',
        });
      }
      // 4. 脚本语法：vm 编译（含 import/export 的模块语法跳过深度检查，标记 info）
      const usesModules = /(^|\n)\s*(import|export)\s/.test(content);
      if (usesModules) {
        diagnostics.push({
          code: 'SYNTAX_SKIPPED_MODULE', severity: 'info',
          message: '使用了 ES module 语法，跳过深度语法编译检查', file: file.path,
        });
      } else {
        try {
          new vm.Script(content, { filename: file.path });
        } catch (e) {
          const err = e as SyntaxError & { stack?: string };
          // V8 编译错误首行为 "文件名:行号"（后续 at 行是内部帧，不含源码位置）
          const firstLine = (err.stack || '').split('\n')[0] || '';
          const lineMatch = /:(\d+)\s*$/.exec(firstLine);
          diagnostics.push({
            code: 'SYNTAX_ERROR', severity: 'error',
            message: `JS 语法错误：${err.message}`, file: file.path,
            line: lineMatch ? Number(lineMatch[1]) : undefined,
            fix: '按报错行修复语法（多见于漏括号/引号未闭合）',
          });
        }
      }
    }
  }

  // 稳定排序（可重复性契约）
  diagnostics.sort((a, b) =>
    (a.file ?? '').localeCompare(b.file ?? '') ||
    (a.line ?? 0) - (b.line ?? 0) ||
    a.code.localeCompare(b.code));

  const inputHash = computeFilesHash(
    files.map((f) => ({ path: f.path, content: textContents.get(f.path) ?? Buffer.from(`${f.path}:${f.size}`) })),
  );

  return {
    projectId,
    revision: project.currentRevision,
    ok: !diagnostics.some((d) => d.severity === 'error'),
    checkedFiles: files.length,
    diagnostics,
    inputHash: createHash('sha256').update(`${project.currentRevision}:${inputHash}`).digest('hex'),
  };
}

function extOf(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

/** 资源存在性：精确文件命中，或作为目录前缀命中（模板常见 `./assets/xxx` 动态拼接） */
function pathExistsInSet(fileSet: Set<string>, resolved: string): boolean {
  if (fileSet.has(resolved)) return true;
  const prefix = resolved.endsWith('/') ? resolved : `${resolved}/`;
  for (const p of fileSet) {
    if (p.startsWith(prefix)) return true;
  }
  return false;
}

function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.round(n / 1024)}KB`;
}

/**
 * 校验并把结果入库为 validate 证据（HTTP 路由与 Agent 工具共用同一入口，保证
 * "谁跑了校验谁就留证据"，不允许只返回结果不留痕）。
 */
export function validateAndRecordGameProject(projectId: string): GameValidationResult & { evidenceId: string } {
  const result = validateGameProject(projectId);
  const evidence = insertGameEvidence({
    projectId,
    revision: result.revision,
    kind: 'validate',
    status: result.ok ? 'passed' : 'failed',
    inputHash: result.inputHash,
    diagnostics: result.diagnostics.map((d) => ({
      code: d.code,
      message: d.fix ? `${d.message}（修复建议：${d.fix}）` : d.message,
      file: d.file, line: d.line,
    })),
  });
  return { ...result, evidenceId: evidence.id };
}
