/**
 * 笔记编辑器共享行为（问题账本 #17，2026-12-29 用户："笔记编辑器还没改过来不是都说了一起改？？"）。
 * 视频课笔记面板与笔记/日记/随手记共用同一套编辑行为，避免"两套编辑器各改各的"。
 */
import { nextTick } from 'vue';

/**
 * 智能 Enter：有序列表续编号、无序/任务列表续符号、引用续前缀；
 * 空列表项回车 = 删除该行标记并退出列表。返回 true 表示已处理（调用方无需再管）。
 * setValue 传内容写回函数（v-model 更新后需自行保持受控）。
 */
export function smartEnter(event: KeyboardEvent, setValue: (v: string) => void): boolean {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return false;
  const el = event.target as HTMLTextAreaElement | null;
  if (!el || el.tagName !== 'TEXTAREA') return false;
  const pos = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? pos;
  const before = el.value.slice(0, pos);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);

  const emptyItem = line.match(/^(\s*)(?:([-*+])|(\d{1,3})[.)])(\s+)(\[[ xX]\]\s+)?\s*$/);
  if (emptyItem) {
    event.preventDefault();
    setValue(el.value.slice(0, lineStart) + el.value.slice(end));
    void nextTick(() => el.setSelectionRange(lineStart, lineStart));
    return true;
  }

  const ordered = line.match(/^(\s*)(\d{1,3})([.)])(\s+)(.+)$/);
  const bullet = line.match(/^(\s*)([-*+])(\s+)(\[[ xX]\]\s+)?(.+)$/);
  const quote = line.match(/^(\s*)(>+\s?)(.+)$/);
  let insert = '';
  if (ordered) insert = `\n${ordered[1]}${Math.min(9999, Number(ordered[2]) + 1)}${ordered[3]} `;
  else if (bullet) insert = `\n${bullet[1]}${bullet[2]} ${bullet[4] ? '[ ] ' : ''}`;
  else if (quote) insert = `\n${quote[1]}${quote[2]}`;
  if (!insert) return false;
  event.preventDefault();
  setValue(before + insert + el.value.slice(end));
  const caret = pos + insert.length;
  void nextTick(() => el.setSelectionRange(caret, caret));
  return true;
}

/** 文件 → base64（去 dataURL 前缀），贴图上传统一入口。 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** 在光标处插入文本（无光标信息则追加行）。返回新光标位置由调用方 nextTick 设置。 */
export function insertAtCursor(value: string, start: number, end: number, text: string): { next: string; caret: number } {
  const before = value.slice(0, start);
  const pad = before && !before.endsWith('\n') ? '\n' : '';
  const next = before + pad + text + value.slice(end);
  return { next, caret: start + pad.length + text.length };
}
