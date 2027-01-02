/**
 * useNativeContextMenu.ts —— 桌面端原生右键菜单（2027-01-02，设计审查 §八-2）
 *
 * 为什么需要：Electron 默认不弹任何右键菜单，输入框里右键没反应、选中文本不能复制，
 * 这是「桌面应用不像桌面应用」的典型缺失。这里接入 Electron 主进程的
 * `Menu.buildFromTemplate + popup`（见 apps/desktop/main.cjs → context-menu:show），
 * 全局接管两类场景：
 *   ① 输入框 / 可编辑区：剪切 / 复制 / 粘贴 / 全选（原生 role，作用于当前焦点元素）；
 *   ② 普通文本选中：复制 / 全选（通过剪贴板 API 复制选中文本）。
 * 非 Electron（浏览器）环境不安装监听，保留浏览器原生菜单。
 */
export type NativeMenuRole = 'cut' | 'copy' | 'paste' | 'selectAll' | 'undo' | 'redo';

export interface NativeMenuItem {
  id?: string;
  label?: string;
  role?: NativeMenuRole;
  type?: 'separator';
  enabled?: boolean;
}

interface ElectronMenuAPI {
  show?: (payload: { items: NativeMenuItem[] }) => Promise<string | null>;
}

function menuApi(): ElectronMenuAPI | null {
  const api = (globalThis as { electronAPI?: { contextMenu?: ElectronMenuAPI } }).electronAPI;
  return api?.contextMenu?.show ? api.contextMenu : null;
}

export function isNativeContextMenuAvailable(): boolean {
  return !!menuApi();
}

/** 调主进程弹原生菜单，返回被点中项的 id；取消返回 null */
export async function showNativeContextMenu(items: NativeMenuItem[]): Promise<string | null> {
  const api = menuApi();
  if (!api?.show || !items.length) return null;
  try {
    return await api.show({ items });
  } catch {
    return null;
  }
}

/**
 * 生成文本右键菜单项（纯函数，便于测试）。
 * - 可编辑区：cut/copy 依选区有无决定可用，paste/selectAll 恒可用；
 * - 非编辑区：有选区才给「复制 / 全选」，无选区返回空（不弹空菜单）。
 */
export function buildTextContextMenu(opts: { editable: boolean; hasSelection: boolean }): NativeMenuItem[] {
  if (opts.editable) {
    return [
      { role: 'undo', label: '撤销' },
      { type: 'separator' },
      { role: 'cut', label: '剪切', enabled: opts.hasSelection },
      { role: 'copy', label: '复制', enabled: opts.hasSelection },
      { role: 'paste', label: '粘贴' },
      { type: 'separator' },
      { role: 'selectAll', label: '全选' },
    ];
  }
  if (opts.hasSelection) {
    return [
      { id: 'copy-selection', label: '复制' },
      { id: 'select-all', label: '全选' },
    ];
  }
  return [];
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true;
  return !!el.isContentEditable;
}

function install(onCopy?: (text: string) => void): () => void {
  if (typeof document === 'undefined' || !isNativeContextMenuAvailable()) return () => {};
  const handler = (e: MouseEvent) => {
    const editable = isEditableTarget(e.target);
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
    const selectedText = sel ? sel.toString() : '';
    const input = e.target as HTMLInputElement | HTMLTextAreaElement | null;
    const inputSelection = editable && input && typeof input.selectionStart === 'number'
      ? String(input.value || '').slice(input.selectionStart, input.selectionEnd ?? input.selectionStart)
      : '';
    const hasSelection = editable ? inputSelection.length > 0 : selectedText.length > 0;
    const items = buildTextContextMenu({ editable, hasSelection });
    if (!items.length) return;
    // 阻止 WebView 默认菜单（Electron 下本来没有，防止个别内嵌 webview 出现第三方菜单）
    e.preventDefault();
    void showNativeContextMenu(items).then((id) => {
      if (id === 'copy-selection' && selectedText) {
        if (onCopy) onCopy(selectedText);
        else void navigator.clipboard?.writeText(selectedText).catch(() => {});
      } else if (id === 'select-all' && sel) {
        const anchor = document.querySelector('.main-content') || document.body;
        const range = document.createRange();
        range.selectNodeContents(anchor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });
  };
  document.addEventListener('contextmenu', handler);
  return () => document.removeEventListener('contextmenu', handler);
}

/** 安装全局原生右键菜单，返回卸载函数（App.vue onMounted 调用） */
export function installNativeContextMenu(): () => void {
  return install();
}
