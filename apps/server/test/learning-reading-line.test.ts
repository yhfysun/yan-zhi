// 阅读线回归（2026-12-27）：离线词典（StarDict）/ 划词收词 / 标注沉淀笔记 / 书架进度同步。
import { describe, it, expect } from 'vitest';
import {
  importStarDict, lookupDictionary, listDictionaries, deleteDictionary,
} from '../src/learning/dictionary';
import {
  createAnnotation, listAnnotations, updateAnnotation, deleteAnnotation, promoteAnnotationToNote,
  listReadingStates, upsertReadingState, syncReadingState, deleteReadingState,
  listBookmarks, createBookmark, updateBookmark, deleteBookmark,
  addReadingStats, getReadingStats, getReadingBookMeta, upsertReadingBookMeta,
} from '../src/learning/reading';
import { listNotes } from '../src/notes/service';
import { listWordBooks as listVocabBooks } from '../src/learning/service';

const uid = `reading-line-${Date.now()}`;

function buildStarDict(): Record<string, string> {
  const entries: Array<[string, string]> = [
    ['apple', 'n. 苹果'],
    ['book', 'n. 书；v. 预订'],
  ];
  const chunks: Buffer[] = [];
  const idx: Buffer[] = [];
  let offset = 0;
  for (const [word, def] of entries) {
    const data = Buffer.from(def, 'utf8');
    const wordBuf = Buffer.from(word, 'utf8');
    const rec = Buffer.alloc(wordBuf.length + 1 + 4 + 4);
    wordBuf.copy(rec, 0);
    rec[wordBuf.length] = 0;
    rec.writeUInt32BE(offset, wordBuf.length + 1);
    rec.writeUInt32BE(data.length, wordBuf.length + 5);
    idx.push(rec);
    chunks.push(data);
    offset += data.length;
  }
  const ifo = "StarDict's dict ifo file\nversion=2.4.2\nwordcount=2\nidxoffsetbits=32\nsametypesequence=m\n";
  return {
    'mini.ifo': Buffer.from(ifo, 'utf8').toString('base64'),
    'mini.idx': Buffer.concat(idx).toString('base64'),
    'mini.dict': Buffer.concat(chunks).toString('base64'),
  };
}

describe('离线词典（StarDict）与划词收词', () => {
  it('导入 StarDict → 划词查询命中释义 → 可删除', () => {
    const meta = importStarDict(uid, '迷你词典', buildStarDict());
    expect(meta.format).toBe('stardict');
    expect(meta.entryCount).toBe(2);
    expect(listDictionaries(uid).some((d) => d.id === meta.id)).toBe(true);

    const hits = lookupDictionary(uid, 'Apple');
    expect(hits.length).toBe(1);
    expect(hits[0].definition).toContain('苹果');
    expect(hits[0].dictionaryName).toBe('迷你词典');
    expect(lookupDictionary(uid, 'Book').length).toBe(1);
    expect(lookupDictionary(uid, 'missing')).toEqual([]);

    deleteDictionary(uid, meta.id);
    expect(lookupDictionary(uid, 'apple')).toEqual([]);
    expect(listDictionaries(uid).some((d) => d.id === meta.id)).toBe(false);
  });

  it('拒绝缺少必需文件的 StarDict 导入', () => {
    expect(() => importStarDict(uid, '坏词典', { 'only.ifo': Buffer.from('x').toString('base64') }))
      .toThrow(/缺少/);
  });

  it('划词收词联动学习：词书列表可读（路由层负责自动建「生词本」）', () => {
    expect(Array.isArray(listVocabBooks(uid))).toBe(true);
  });
});

describe('标注即笔记（划线/批注 → 沉淀到笔记）', () => {
  it('创建/更新/列出标注，沉淀到笔记后 notes 可查到且带来源', () => {
    const a = createAnnotation(uid, {
      bookId: 'book-en-1',
      chapterIndex: 2,
      quote: 'It was the best of times.',
      note: '开篇名句',
      color: '#FDE68A',
    });
    expect(a.id).toBeTruthy();
    expect(a.quote).toContain('best of times');
    expect(a.color).toBe('#fde68a');

    const updated = updateAnnotation(uid, a.id, { note: '改成：狄更斯开篇' });
    expect(updated.note).toContain('狄更斯');
    expect(listAnnotations(uid, 'book-en-1').length).toBe(1);

    const promoted = promoteAnnotationToNote(uid, a.id);
    expect(promoted.note.source).toBe('reading:book-en-1');
    expect(promoted.note.categoryName).toBe('阅读笔记');
    expect(promoted.note.content).toContain('best of times');
    expect(promoted.note.content).toContain('狄更斯开篇');
    expect(listNotes(uid, { q: '狄更斯开篇' }).length).toBeGreaterThan(0);

    deleteAnnotation(uid, a.id);
    expect(listAnnotations(uid, 'book-en-1').length).toBe(0);
    expect(() => deleteAnnotation(uid, a.id)).toThrow(/不存在/);
  });
});

describe('书架/阅读进度同步（并入学习云同步通道）', () => {
  it('写入进度、较旧时间戳不回写覆盖较新进度、批量同步合并', () => {
    const t0 = Date.now();
    const s1 = upsertReadingState(uid, {
      bookId: 'book-sync-1', title: '傲慢与偏见', author: '简·奥斯汀', language: 'en',
      chapterIndex: 3, scrollRatio: 0.42, addedAt: t0, updatedAt: t0,
    });
    expect(s1.chapterIndex).toBe(3);
    expect(s1.scrollRatio).toBeCloseTo(0.42, 2);
    expect(listReadingStates(uid).some((s) => s.bookId === 'book-sync-1')).toBe(true);

    // 旧设备回写更旧时间戳：不覆盖
    const stale = upsertReadingState(uid, {
      bookId: 'book-sync-1', chapterIndex: 0, scrollRatio: 0, updatedAt: t0 - 10_000,
    });
    expect(stale.chapterIndex).toBe(3);

    // 新设备更新进度：覆盖
    const s2 = upsertReadingState(uid, {
      bookId: 'book-sync-1', chapterIndex: 5, scrollRatio: 0.8, updatedAt: t0 + 10_000,
    });
    expect(s2.chapterIndex).toBe(5);
    expect(s2.title).toBe('傲慢与偏见');

    // 批量同步：states + annotations 一起写入并返回最新全量
    const synced = syncReadingState(uid, {
      states: [{ bookId: 'book-sync-2', title: '小妇人', chapterIndex: 1, scrollRatio: 0.1, updatedAt: t0 + 20_000 }],
      annotations: [{ bookId: 'book-sync-2', quote: 'Meg said', note: '摘录' }],
    });
    expect(synced.states.some((s) => s.bookId === 'book-sync-2')).toBe(true);
    expect(synced.annotations.some((a) => a.bookId === 'book-sync-2')).toBe(true);

    deleteReadingState(uid, 'book-sync-2');
    expect(listReadingStates(uid).some((s) => s.bookId === 'book-sync-2')).toBe(false);
  });
});

describe('阅读线 P0：书签 / 标注重定位锚点 / 统计 / 只读来源', () => {
  it('书签增删改查 + 搜索 + 颜色', () => {
    const b = createBookmark(uid, { bookId: 'book-bm-1', chapterIndex: 2, scrollRatio: 0.5, note: '关键转折', color: '#F59E0B' });
    expect(b.color).toBe('#f59e0b');
    expect(listBookmarks(uid, 'book-bm-1').length).toBe(1);
    expect(listBookmarks(uid, 'book-bm-1', '转折').length).toBe(1);
    expect(listBookmarks(uid, 'book-bm-1', '不存在').length).toBe(0);
    const updated = updateBookmark(uid, b.id, { note: '改备注', color: '#2563EB' });
    expect(updated.note).toBe('改备注');
    expect(updated.color).toBe('#2563eb');
    deleteBookmark(uid, b.id);
    expect(listBookmarks(uid, 'book-bm-1').length).toBe(0);
  });

  it('标注保存文本锚点（CFI/段落/滚动比例）', () => {
    const a = createAnnotation(uid, {
      bookId: 'book-anchor-1', chapterIndex: 1, quote: 'A key sentence', note: '重点',
      anchor: { chapterIndex: 1, paragraphIndex: 3, scrollRatio: 0.33, quote: 'A key sentence' },
    });
    expect(a.anchor?.paragraphIndex).toBe(3);
    const list = listAnnotations(uid, 'book-anchor-1');
    expect(list[0].anchor?.quote).toBe('A key sentence');
  });

  it('阅读统计按日累计并返回连续日期', () => {
    const now = Date.now();
    addReadingStats(uid, { seconds: 60, chars: 1200 }, now);
    addReadingStats(uid, { seconds: 30, chars: 300 }, now);
    const stats = getReadingStats(uid, 7, now);
    expect(stats.length).toBe(7);
    expect(stats[6].seconds).toBe(90);
    expect(stats[6].chars).toBe(1500);
  });

  it('阅读来源元数据：只读标记与 hash 持久化', () => {
    const meta = upsertReadingBookMeta(uid, 'book-meta-1', {
      sourceKind: 'import', sourceUri: 'file:///demo.epub', contentHash: 'abc123', readonly: true,
    });
    expect(meta.sourceKind).toBe('import');
    expect(meta.readonly).toBe(true);
    expect(getReadingBookMeta(uid, 'book-meta-1')?.contentHash).toBe('abc123');
  });
});

// 避免未使用告警
void listVocabBooks;
