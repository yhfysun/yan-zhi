// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyParagraphLayout,
  clampParagraphLayout,
  findParagraphLayout,
  loadParagraphLayouts,
  paragraphKey,
  paragraphLayoutStyle,
  saveParagraphLayout,
} from './note-paragraph-layout';

describe('note-paragraph-layout Word 式字体/段落排版', () => {
  beforeEach(() => localStorage.clear());

  it('段落签名标准化空白，续写后可按前缀找回', () => {
    expect(paragraphKey('  多个   空格\n换行  ')).toBe('多个 空格 换行');
    const el = document.createElement('p');
    el.textContent = '今天讲配方法，第二句补充说明';
    expect(findParagraphLayout({ 今天讲配方法: { a: 'center' } }, el)).toEqual({ a: 'center' });
  });

  it('字号/行距/缩进按边界收敛，不产生非法值', () => {
    expect(clampParagraphLayout('18', 12, 32)).toBe(18);
    expect(clampParagraphLayout('99', 12, 32)).toBe(32);
    expect(clampParagraphLayout('abc', 12, 32)).toBeUndefined();
  });

  it('生成对齐、行距、缩进、段间距、字体字号颜色样式', () => {
    expect(paragraphLayoutStyle({
      a: 'center', lh: 1.7, indent: 2, gap: 8, fs: 18, ff: '宋体', color: '#d05656', bg: '#fff2a8',
    })).toEqual({
      textAlign: 'center',
      lineHeight: '1.7',
      textIndent: '2em',
      marginTop: '8px',
      marginBottom: '8px',
      fontSize: '18px',
      fontFamily: '宋体',
      color: '#d05656',
      backgroundColor: '#fff2a8',
    });
  });

  it('命中前缀索引时沿用旧 key，改字不分裂样式；高亮背景持久化', () => {
    const el = document.createElement('p');
    el.textContent = '重点段落内容';
    saveParagraphLayout(loadParagraphLayouts(), el, { bg: '#fff2a8' });
    const edited = document.createElement('p');
    edited.textContent = '重点段落内容（改了几个字）';
    saveParagraphLayout(loadParagraphLayouts(), edited, { a: 'center' });
    expect(loadParagraphLayouts()['重点段落内容']).toEqual({ bg: '#fff2a8', a: 'center' });
    expect(edited.style.backgroundColor).toBe('rgb(255, 242, 168)');
  });

  it('持久化读写并把排版应用到段落元素，不污染 markdown', () => {
    const el = document.createElement('p');
    el.textContent = '居中标题段落';
    const layout = { a: 'center' as const, fs: 20 };
    applyParagraphLayout(el, layout);
    expect(el.style.textAlign).toBe('center');
    expect(el.style.fontSize).toBe('20px');
    expect(el.dataset.yzParaKey).toBe('居中标题段落');
    saveParagraphLayout(loadParagraphLayouts(), el, layout);
    expect(loadParagraphLayouts()['居中标题段落']).toEqual(layout);
    // 续写后重新渲染的新 DOM 元素也能凭前缀签名找回排版
    const nextEl = document.createElement('p');
    nextEl.textContent = '居中标题段落（续写）';
    applyParagraphLayout(nextEl, findParagraphLayout(loadParagraphLayouts(), nextEl));
    expect(nextEl.style.textAlign).toBe('center');
  });
});
