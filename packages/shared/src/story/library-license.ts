import { getLearningV2BookSources, getLearningV2ReadingCatalog } from '../learning/v2-library.js';
import type { StoryLibraryAccess, StoryLibraryUsageMode } from './index.js';

/**
 * 小说项目从图书馆取材时的服务端许可判定。
 *
 * 客户端只能提交书目 id 与请求的使用模式；是否允许复制正文一律由服务端
 * 根据内置书目目录和书源许可重新推导，避免伪造 access / usageMode。
 */
export interface StoryLibraryCapability {
  recognized: boolean;
  access: StoryLibraryAccess;
  usageModes: readonly StoryLibraryUsageMode[];
  canImport: boolean;
  /** true = 需要在服务端抓取正文后再导入（外链书目）。 */
  fetchRequired?: boolean;
  title?: string;
  author?: string;
  sourceId?: string;
  sourceName: string;
  sourceUrl?: string;
  licenseSummary: string;
  reason?: string;
}

const REFERENCE_ONLY: readonly StoryLibraryUsageMode[] = ['reference-only'];
const IMPORT_MODES: readonly StoryLibraryUsageMode[] = [
  'fulltext-import',
  'excerpt-import',
  'reference-only',
];

/** 只有服务端目录里「内置全文 + 公版书源」的书目允许复制正文。 */
export function resolveCatalogStoryLibraryCapability(libraryBookId: string): StoryLibraryCapability {
  const id = String(libraryBookId || '').trim();
  const entry = getLearningV2ReadingCatalog().find((item) => item.id === id);
  if (!entry) {
    return {
      recognized: false,
      access: 'platform',
      usageModes: REFERENCE_ONLY,
      canImport: false,
      sourceName: '图书馆',
      licenseSummary: '未识别的书目，服务端无法核验正文授权',
      reason: 'UNRECOGNIZED_BOOK',
    };
  }
  const source = getLearningV2BookSources().find((item) => item.id === entry.sourceId);
  const sourceIsOpen = source?.access === 'public-domain' && !/-official$/u.test(entry.sourceId);
  const builtin = entry.readingMode === 'builtin' && !!entry.assetKey;
  // ★ 外链书目同样可导入：应用内本来就能读它，服务端抓下来缓存即可。
  //   能不能抓只取决于书源许可，与「正文是否随包内置」无关。
  const external = entry.readingMode === 'external' && !!entry.url;
  const allowed = sourceIsOpen && (builtin || external);
  return {
    recognized: true,
    access: allowed ? 'public-domain' : 'platform',
    usageModes: allowed ? IMPORT_MODES : REFERENCE_ONLY,
    canImport: allowed,
    fetchRequired: allowed && !builtin,
    title: entry.title,
    author: entry.author,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName || source?.name || '图书馆',
    ...(entry.url ? { sourceUrl: entry.url } : {}),
    licenseSummary: entry.license,
    reason: allowed ? undefined : 'REFERENCE_ONLY_SOURCE',
  };
}

export interface StoryFoundationBook {
  libraryBookId: string;
  assetKey: string;
  title: string;
  author: string;
  category: string;
  language: string;
  edition: string;
  license: string;
  sourceName: string;
  description: string;
  chapterCount?: number;
  canRead: boolean;
  canAdapt: boolean;
  /** true = 正文要由服务端抓取后缓存（外链书目）；false = 已随包内置。 */
  fetchable?: boolean;
  reason?: string;
}

/**
 * 平台底本 shelf：内置全文优先，其次是应用内可读的外链书目。
 *
 * ★ 外链书目既然能在应用里读，就能抓下来缓存后当底本——不能因为「正文不在包里」
 *   就把它判成不可改编。许可仍由书源与目录决定，抓取能力由服务端提供。
 */
export function listStoryFoundationBooks(): StoryFoundationBook[] {
  return getLearningV2ReadingCatalog()
    .flatMap((entry) => {
      if (entry.category === 'comics') return [];
      const capability = resolveCatalogStoryLibraryCapability(entry.id);
      if (!capability.recognized) return [];
      const builtin = !!entry.assetKey;
      if (!capability.canImport) return [];
      const fetchable = builtin ? false : (capability.fetchRequired === true || !!entry.url);
      if (!builtin && !fetchable) return [];
      return [{
        libraryBookId: entry.id,
        assetKey: entry.assetKey || '',
        title: entry.title,
        author: entry.author,
        category: entry.category,
        language: entry.language,
        edition: entry.edition || (builtin ? '内置离线校读版' : '在线阅读版'),
        license: entry.license,
        sourceName: entry.sourceName,
        description: entry.description,
        ...(entry.chapterCount ? { chapterCount: entry.chapterCount } : {}),
        canRead: true,
        canAdapt: true,
        fetchable,
        reason: undefined,
      } satisfies StoryFoundationBook];
    })
    .sort((left, right) => left.category.localeCompare(right.category) || left.title.localeCompare(right.title));
}

/** 本地导入书稿的 id 形状；目录内书目不能用这个入口伪装成自有书稿。 */
export function isOwnedLocalLibraryBookId(libraryBookId: string): boolean {
  const id = String(libraryBookId || '').trim();
  return /^import-[A-Za-z0-9][A-Za-z0-9._-]{3,120}$/u.test(id)
    && !getLearningV2ReadingCatalog().some((entry) => entry.id === id);
}

/** 客户端与服务端共用的导入正文指纹，用于核验本地自有书稿未被替换。 */
export function fingerprintStoryImportChapters(
  chapters: readonly { title?: unknown; content?: unknown }[],
): string {
  const payload = chapters
    .map((chapter, index) => `${index}\u0000${String(chapter?.title || '')}\u0000${String(chapter?.content || '')}`)
    .join('\u0001');
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < payload.length; index += 1) {
    const code = payload.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ (code + 0x9e3779b9), 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}
