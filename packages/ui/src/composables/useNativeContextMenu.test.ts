// @vitest-environment jsdom
// 原生右键菜单 composable 测试（2027-01-02）
//   ① 可编辑区菜单：cut/copy 跟随选区有无；paste/selectAll 恒可用
//   ② 非可编辑区：仅在有选区时给「复制/全选」，无选区不弹空菜单
//   ③ 安装后输入框右键走 electronAPI.contextMenu.show，卸载后不再触发
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTextContextMenu,
  installNativeContextMenu,
  isNativeContextMenuAvailable,
} from './useNativeContextMenu';

describe('useNativeContextMenu', () => {
  const origApi = (globalThis as { electronAPI?: unknown }).electronAPI;

  beforeEach(() => {
    delete (globalThis as { electronAPI?: unknown }).electronAPI;
  });

  afterEach(() => {
    if (origApi === undefined) delete (globalThis as { electronAPI?: unknown }).electronAPI;
    else (globalThis as { electronAPI?: unknown }).electronAPI = origApi;
    document.body.innerHTML = '';
  });

  it('可编辑区：有选区时 cut/copy 可用，无选区时禁用，粘贴/全选恒可用', () => {
    const withSel = buildTextContextMenu({ editable: true, hasSelection: true });
    const cut = withSel.find((i) => i.role === 'cut')!;
    const copy = withSel.find((i) => i.role === 'copy')!;
    expect(cut.enabled).toBe(true);
    expect(copy.enabled).toBe(true);
    expect(withSel.some((i) => i.role === 'paste')).toBe(true);
    expect(withSel.some((i) => i.role === 'selectAll')).toBe(true);

    const noSel = buildTextContextMenu({ editable: true, hasSelection: false });
    expect(noSel.find((i) => i.role === 'cut')!.enabled).toBe(false);
    expect(noSel.find((i) => i.role === 'copy')!.enabled).toBe(false);
    expect(noSel.find((i) => i.role === 'paste')!.enabled).not.toBe(false);
  });

  it('非可编辑区：有选区给复制/全选，无选区返回空', () => {
    const sel = buildTextContextMenu({ editable: false, hasSelection: true });
    expect(sel.map((i) => i.id)).toEqual(['copy-selection', 'select-all']);
    expect(buildTextContextMenu({ editable: false, hasSelection: false })).toEqual([]);
  });

  it('无 electronAPI 时不视为可用，安装返回空卸载函数', () => {
    expect(isNativeContextMenuAvailable()).toBe(false);
    const off = installNativeContextMenu();
    expect(typeof off).toBe('function');
    off();
  });

  it('有 electronAPI：输入框右键弹出菜单并回传点击项，卸载后不再调用', async () => {
    const show = vi.fn(async () => 'copy-selection');
    (globalThis as { electronAPI?: unknown }).electronAPI = { contextMenu: { show } };
    expect(isNativeContextMenuAvailable()).toBe(true);
    const off = installNativeContextMenu();

    const input = document.createElement('input');
    input.value = 'hello';
    input.selectionStart = 0;
    input.selectionEnd = 5;
    document.body.appendChild(input);
    input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(show).toHaveBeenCalledTimes(1);
    const arg = (show.mock.calls[0] as unknown[])[0] as { items: Array<{ role?: string }> };
    expect(arg.items.some((i) => i.role === 'cut')).toBe(true);

    off();
    input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(show).toHaveBeenCalledTimes(1);
  });
});
