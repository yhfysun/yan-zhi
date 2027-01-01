// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectNoteContext, placeNoteFloating, readNoteSelection } from './note-editor-selection';

function makeSelection(root: HTMLElement, text: string) {
  const p = root.querySelector('p') as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(p);
  (range as any).getBoundingClientRect = () => ({
    top: 120, bottom: 140, left: 40, right: 200, width: 160, height: 20,
    x: 40, y: 120, toJSON: () => ({}),
  });
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  expect(range.toString()).toBe(text);
  return range;
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

describe('note-editor-selection 选区与上下文判定', () => {
  it('拖选文字落在编辑器内：识别为 selection 上下文并给出矩形', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>选中这句话</p>';
    document.body.appendChild(root);
    const range = makeSelection(root, '选中这句话');
    void range;
    const info = readNoteSelection(root);
    expect(info.inside).toBe(true);
    expect(info.text).toBe('选中这句话');
    expect(info.rect?.top).toBe(120);
    expect(info.multiLine).toBe(false);
    expect(detectNoteContext(root).kind).toBe('selection');
    root.remove();
  });

  it('浮动条默认在上方，上方空间不足翻到下方，并夹在视口内', () => {
    const rect = { top: 120, bottom: 140, left: 40, right: 200, width: 160, height: 20 };
    expect(placeNoteFloating(rect, 320, 34, { width: 800, height: 600 })).toEqual({
      x: 8, y: 78, placement: 'above',
    });
    expect(placeNoteFloating({ ...rect, top: 20 }, 320, 34, { width: 800, height: 600 }).placement).toBe('below');
    expect(placeNoteFloating({ ...rect, left: 700 }, 320, 34, { width: 800, height: 600 }).x).toBe(472);
  });

  it('按元素类型分支：图片 / 表格图表块 / 导图块 / 空白', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div data-block-id="b1" data-block-type="chart"><span class="bne-img-sel"><img src="x.png"></span></div>';
    document.body.appendChild(root);
    const img = root.querySelector('img')!;
    const r = document.createRange();
    r.setStart(img.parentElement!, 0);
    r.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    expect(detectNoteContext(root).kind).toBe('image');

    const chartCell = root.querySelector('[data-block-id]') as HTMLElement;
    const r2 = document.createRange();
    r2.setStart(chartCell, 0);
    r2.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r2);
    expect(detectNoteContext(root)).toMatchObject({ kind: 'table', blockId: 'b1' });

    chartCell.dataset.blockType = 'mind';
    expect(detectNoteContext(root).kind).toBe('mind');
    root.remove();
  });
});
