// 双语发布门（对标 Game-Anything GameHub 要求 EN + zh-CN 才可入目录）—— 自研、只读、免迁移。
//
// 只做“如实检测 + 建议”，不强改发布流程：读取工程入口与本地化资源，判定是否具备 zh-CN 与 en。
// 教育游戏上架策展目录前应同时提供双语；本模块给出可审计结论，供发布校验/验收引用。
import { GameStoreError, getGameProject } from './game-project-store.js';
import { listProjectFiles, readProjectTextFile } from './game-workspace-store.js';
import { normalizeGameEntryPath } from '@yan-zhi/shared';

export interface GameLocalizationReport {
  version: 1;
  projectId: string;
  revision: number;
  langs: string[];
  zh: boolean;
  en: boolean;
  ready: boolean;
  diagnostics: Array<{ code: string; message: string }>;
}

function detectLangs(files: Array<{ path: string }>, entry: string, entryHtml: string): string[] {
  const langs = new Set<string>();
  // 入口 lang 属性
  const langAttr = /<html[^>]*\blang=["']([^"']+)["']/i.exec(entryHtml);
  if (langAttr) {
    const tag = langAttr[1].toLowerCase();
    if (tag.startsWith('zh')) langs.add('zh-CN');
    if (tag.startsWith('en')) langs.add('en');
  }
  // 常见本地化文件命名：locales/en(.json)/zh(.json)、i18n/、*.en.json、index.en.html
  for (const f of files) {
    const p = f.path.toLowerCase();
    const m = /(?:locales?|i18n|lang)\/([a-z]{2}(?:[-_][a-z]{2})?)\.(?:json|ya?ml|csv|js|ts)(?:$|\.)/i.exec(p)
      || /\.([a-z]{2}(?:[-_][a-z]{2})?)\.(?:json|html|js)\b/i.exec(p);
    const code = (m ? m[1] : '').toLowerCase().replace('_', '-');
    if (code.startsWith('zh')) langs.add('zh-CN');
    else if (code === 'en' || code.startsWith('en-')) langs.add('en');
  }
  // 没有任何语言信号时，脚手架默认按 zh-CN（<html lang="zh-CN"> 已覆盖多数情况）
  if (langs.size === 0 && /[\u4e00-\u9fff]/.test(entryHtml)) langs.add('zh-CN');
  void entry;
  return [...langs];
}

export function assessGameLocalization(projectId: string): GameLocalizationReport {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const files = listProjectFiles(projectId);
  const entry = normalizeGameEntryPath(project.entry);
  let entryHtml = '';
  try {
    entryHtml = readProjectTextFile(projectId, entry);
  } catch {
    entryHtml = '';
  }
  const langs = detectLangs(files, entry, entryHtml);
  const zh = langs.includes('zh-CN');
  const en = langs.includes('en');
  const diagnostics: GameLocalizationReport['diagnostics'] = [];
  if (!zh) diagnostics.push({ code: 'L10N_ZH_MISSING', message: '未检测到简体中文内容（脚手架默认应为 <html lang="zh-CN">）。' });
  if (!en) diagnostics.push({ code: 'L10N_EN_MISSING', message: '未检测到英文版本；上架策展目录（对标 GameHub）需同时提供 en 与 zh-CN。' });
  return {
    version: 1,
    projectId,
    revision: project.currentRevision,
    langs,
    zh,
    en,
    ready: zh && en,
    diagnostics,
  };
}
