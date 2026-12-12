/**
 * 统一剪贴板工具（2026-12-12 编辑器/阅读器优化）
 *
 * 背景：全仓 40+ 处直接裸调 `navigator.clipboard.writeText(...)`，处理方式五花八门——
 * 有的没加可选链会在剪贴板不可用时抛未捕获异常，几乎没有 execCommand 兜底，
 * 反馈也不统一（有的 toast、有的改按钮文字、有的什么都不给）。
 * 这里收口成一个健壮、带降级、反馈一致的入口。
 *
 * 安全基线：纯文本走 writeText / textarea+execCommand；富文本（HTML）仅在浏览器
 * 支持 ClipboardItem 时使用，否则降级为纯文本，绝不静默丢内容。
 */
import { ElMessage } from 'element-plus';

/** 经典降级：隐藏 textarea + execCommand('copy')。Electron file://、旧内核、非安全上下文可用。 */
function legacyCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    // 只读会阻止 select()，所以不置 readonly；放视口外避免闪一下
    ta.value = text;
    ta.setAttribute('readonly', 'false');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export interface CopyOptions {
  /** 成功提示文案，默认「已复制」；传 false 则不弹提示（调用方自行反馈，如改按钮文字）。 */
  toast?: string | false;
  /** 失败提示文案，默认「复制失败，请手动选择文本」；传 false 则静默。 */
  errorToast?: string | false;
}

/**
 * 复制纯文本。优先异步 Clipboard API，失败/不可用时降级 execCommand。
 * @returns 是否成功
 */
export async function copyText(text: string, opts: CopyOptions = {}): Promise<boolean> {
  const { toast = '已复制', errorToast = '复制失败，请手动选择文本' } = opts;
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) ok = legacyCopy(text);

  if (ok) {
    if (toast) ElMessage.success(toast);
  } else if (errorToast) {
    ElMessage.error(errorToast);
  }
  return ok;
}

/** 读取剪贴板纯文本（用于粘贴）。不可用/被拒绝时返回空串，调用方自行降级。 */
export async function readText(): Promise<string> {
  try {
    if (navigator.clipboard?.readText) return await navigator.clipboard.readText();
  } catch {
    /* 权限被拒或非安全上下文 */
  }
  return '';
}

/**
 * 复制富文本（HTML + 纯文本兜底）。用于「复制为带格式文本」一类场景。
 * 浏览器不支持 ClipboardItem 时自动降级为纯文本。
 */
export async function copyHtml(html: string, plain: string, opts: CopyOptions = {}): Promise<boolean> {
  try {
    const CI = (window as any).ClipboardItem;
    if (CI && navigator.clipboard?.write) {
      const item = new CI({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      const { toast = '已复制' } = opts;
      if (toast) ElMessage.success(toast);
      return true;
    }
  } catch {
    /* 降级纯文本 */
  }
  return copyText(plain, opts);
}

/** 复制当前选区文本；无选区返回 false（不弹错误提示）。 */
export async function copySelection(opts: CopyOptions = {}): Promise<boolean> {
  const sel = window.getSelection()?.toString() ?? '';
  if (!sel) return false;
  return copyText(sel, opts);
}

/**
 * 复制"选区"为富文本：保留加粗/列表/表格/代码等结构，粘到 Word / 飞书 / Notion 不掉格式。
 * 取选区所在容器（rootEl）内的 HTML 片段；无选区返回 false。
 * 会剥离 rootEl 上标记为 [data-no-copy] 的装饰节点（复制按钮、语言角标等），避免把 UI 也复制进去。
 */
export async function copySelectionRich(rootEl: HTMLElement | null, opts: CopyOptions = {}): Promise<boolean> {
  const selObj = window.getSelection();
  const plain = selObj?.toString() ?? '';
  if (!plain) return false;
  let html = '';
  try {
    if (selObj && selObj.rangeCount) {
      const frag = selObj.getRangeAt(0).cloneContents();
      const box = document.createElement('div');
      box.appendChild(frag);
      stripCopyChrome(box, rootEl);
      html = box.innerHTML;
    }
  } catch {
    html = '';
  }
  if (!html) return copyText(plain, opts);
  return copyHtml(html, plain, opts);
}

/**
 * 把"已渲染元素"整段复制为富文本（阅读态一键复制带格式正文）。
 * 同样剥离 [data-no-copy] 装饰，纯文本兜底用元素 innerText。
 */
export async function copyElementRich(el: HTMLElement | null, opts: CopyOptions = {}): Promise<boolean> {
  if (!el) return false;
  const plain = (el.innerText || el.textContent || '').trim();
  if (!plain) return false;
  const clone = el.cloneNode(true) as HTMLElement;
  stripCopyChrome(clone, null);
  return copyHtml(clone.innerHTML, plain, opts);
}

/** 剥离复制内容里不该出现的 UI 装饰：标记 [data-no-copy] 的节点（复制按钮、语言角标）。导出供单测。 */
export function stripCopyChrome(container: HTMLElement, _root: HTMLElement | null): void {
  container.querySelectorAll('[data-no-copy]').forEach((n) => n.remove());
  // 兜底：常见代码块复制按钮类名，即便渲染端忘了打标记也不会被复制走
  container.querySelectorAll('.fp-copy-btn, .md-copy-btn, .code-copy-btn, .fp-code-lang, .md-code-lang').forEach((n) => n.remove());
}

/**
 * 复制后把按钮文案切成「已复制」并在 1.5s 后还原，失败弹错误。
 * 收敛 FilePreview / MarkdownPreview / useChat 三处代码块复制按钮的重复逻辑。
 */
export function flashCopied(btn: HTMLElement, raw: string, okText = '已复制', backText = '复制'): void {
  copyText(decodeURIComponent(raw), { toast: false }).then((ok) => {
    if (!ok) {
      ElMessage.error('复制失败，请手动选择文本');
      return;
    }
    btn.textContent = okText;
    setTimeout(() => { btn.textContent = backText; }, 1500);
  });
}
