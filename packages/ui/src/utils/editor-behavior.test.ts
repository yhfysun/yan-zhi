// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { smartEnter, insertAtCursor, fileToBase64 } from './editor-behavior';

function fireKey(value: string, caret: number, key = 'Enter') {
  const el = {
    tagName: 'TEXTAREA',
    value,
    selectionStart: caret,
    selectionEnd: caret,
    setSelectionRange: vi.fn(),
  };
  const event = {
    key,
    shiftKey: false,
    isComposing: false,
    target: el,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent & { target: typeof el };
  let next = value;
  const handled = smartEnter(event, (v) => { next = v; });
  return { handled, next, event, el };
}

describe('smartEnter（视频课与笔记共享的续行逻辑）', () => {
  it('有序列表续编号 1.→2.', () => {
    const { handled, next } = fireKey('1. 第一步', 6);
    expect(handled).toBe(true);
    expect(next).toBe('1. 第一步\n2. ');
  });

  it('括号编号 3)→4)', () => {
    const { next } = fireKey('3) 项', 4);
    expect(next).toBe('3) 项\n4) ');
  });

  it('无序列表续符号并保留缩进', () => {
    const { next } = fireKey('  - 甲', 6);
    expect(next).toBe('  - 甲\n  - ');
  });

  it('任务列表续 [ ]', () => {
    const { next } = fireKey('- [x] 完成', 8);
    expect(next).toBe('- [x] 完成\n- [ ] ');
  });

  it('引用续 >', () => {
    const { next } = fireKey('> 引用文字', 7);
    expect(next).toBe('> 引用文字\n> ');
  });

  it('空列表项回车 → 删除标记退出列表', async () => {
    // caret 在 "- " 之后（索引 5）；删标记行内容但保留原换行结构（与视频课面板既有行为一致）
    const { handled, next, el } = fireKey('前言\n- \n后记', 5);
    expect(handled).toBe(true);
    expect(next).toBe('前言\n\n后记');
    await new Promise((r) => setTimeout(r, 0)); // 等 nextTick 回调
    expect(el.setSelectionRange).toHaveBeenCalledWith(3, 3);
  });

  it('普通文本回车不拦截', () => {
    const { handled, event } = fireKey('普通段落', 4);
    expect(handled).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('shift+Enter 不拦截', () => {
    const el = { tagName: 'TEXTAREA', value: '1. 甲', selectionStart: 4, selectionEnd: 4, setSelectionRange: vi.fn() };
    const event = { key: 'Enter', shiftKey: true, isComposing: false, target: el, preventDefault: vi.fn() } as unknown as KeyboardEvent;
    expect(smartEnter(event, () => {})).toBe(false);
  });
});

describe('insertAtCursor / fileToBase64', () => {
  it('光标处插入并补行前换行', () => {
    const r = insertAtCursor('abc', 3, 3, '![i](u)');
    expect(r.next).toBe('abc\n![i](u)');
    expect(r.caret).toBe(11);
  });

  it('行首插入不加多余换行', () => {
    const r = insertAtCursor('abc', 0, 0, 'x');
    expect(r.next).toBe('xabc');
  });

  it('fileToBase64 去 dataURL 前缀', async () => {
    const file = new File(['hi'], 'a.png', { type: 'image/png' });
    const b64 = await fileToBase64(file);
    // jsdom FileReader 可用时校验纯 base64；不可用则跳过
    if (typeof FileReader !== 'undefined') expect(/^[A-Za-z0-9+/=]+$/.test(b64)).toBe(true);
    else expect(typeof b64).toBe('string');
  });
});
