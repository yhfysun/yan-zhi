<script setup lang="ts">
/**
 * 统一富笔记编辑器（问题账本 #17/#20，2026-12-29 用户拍板：引入 Vditor 即时渲染 IR 模式）。
 * - 所见即所得：Typora 式，源码标记自动收起，普通用户零门槛（解决 #20"正常用户谁懂 markdown"）。
 * - v-model 兼容旧 textarea（modelValue=markdown 字符串），可直接替换 Notes.vue / 视频课笔记面板的正文框。
 * - 贴图：粘贴/拖拽/工具栏图片 → 走宿主 /notes/media 上传（与既有链路一致），回插 markdown 图片。
 * - 智能续行等由 Vditor IR 原生处理，无需再挂 smartEnter。
 * 注意：Vditor 运行时会从 cdn 取图标/主题等静态资源。dev 有网络用默认 CDN 即可；
 *       离线打包需把 cdn 指到本地 dist（见 ledger #20 收尾项）。
 */
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { api } from '../../api/client';
import { fileToBase64 } from '../../utils/editor-behavior';

const props = withDefaults(defineProps<{
  modelValue: string;
  placeholder?: string;
  height?: number | string;
  /** 工具栏精简模式（视频课窄栏用） */
  compact?: boolean;
  /** 块编辑器内嵌时隐藏工具栏，由宿主统一提供操作条（#29） */
  showToolbar?: boolean;
  /** 块编辑器内嵌时按内容自适应高度（#29） */
  autoHeight?: boolean;
  /** 挂载完成（Vditor 异步就绪）后立即把光标放进正文，避免点击渲染文本后焦点落空 */
  autoFocus?: boolean;
  /** 本地 cdn 根（离线打包时传 vditor dist 的可访问 URL）；留空用 Vditor 默认 CDN */
  cdn?: string;
}>(), { placeholder: '开始写…', height: '100%', compact: false, showToolbar: true, autoHeight: false, autoFocus: false });

const emit = defineEmits<{ 'update:modelValue': [md: string]; focus: []; ready: [] }>();

const el = ref<HTMLElement | null>(null);
const vditor = shallowRef<any>(null);
const failed = ref('');
let ignoreNext = false; // 外部 setValue 后不回抛，避免受控回环
let pendingFocus = false; // 异步加载期间收到的 focus 请求，Vditor 就绪后补上
let pendingCmd: { cmd: string; arg?: string } | null = null; // 就绪前收到的格式命令

// 隐藏宿主工具栏时仍保留 Vditor 内部命令按钮（CSS 隐藏），供块编辑器共享格式栏 exec 驱动
const COMMAND_TOOLBAR = ['headings', 'bold', 'italic', 'strike', '|', 'list', 'ordered-list', 'check', 'outdent', 'indent', '|', 'quote', 'line', 'code', 'inline-code', '|', 'link', 'image', 'table', '|', 'undo', 'redo'];

function focusEditor(v: any) {
  try { v?.focus(); } catch { /* ignore */ }
}

function runToolbarCommand(v: any, cmd: string, arg?: string): boolean {
  try {
    focusEditor(v);
    const root = v.vditor?.toolbar?.element as HTMLElement | undefined;
    if (!root) return false;
    let btn: Element | null;
    if (cmd === 'heading' && !arg) {
      // 正文：让 Vditor 走「取消标题」分支（processHeading(vditor, "")）
      btn = root.querySelector('[data-type="headings"]');
      if (btn instanceof HTMLElement) {
        btn.classList.add('vditor-menu--current');
        btn.click();
        btn.classList.remove('vditor-menu--current');
        return true;
      }
      return false;
    }
    btn = arg
      ? root.querySelector(`[data-tag="${arg}"]`)
      : root.querySelector(`[data-type="${cmd}"]`);
    if (!(btn instanceof HTMLElement)) return false;
    btn.click();
    return true;
  } catch { return false; }
}

function runExec(v: any, cmd: string, arg?: string): boolean {
  // Vditor 4 内置工具栏没有下划线/清除格式，走 contenteditable 原生命令
  if (cmd === 'underline' || cmd === 'remove-format') {
    focusEditor(v);
    try { return !!document.execCommand(cmd === 'underline' ? 'underline' : 'removeFormat'); } catch { return false; }
  }
  return runToolbarCommand(v, cmd, arg);
}

async function init() {
  if (!el.value) return;
  try {
    const mod = await import('vditor');
    await import('vditor/dist/index.css');
    const Vditor = (mod as any).default || (mod as any).Vditor || mod;
    const toolbar = props.showToolbar
      ? (props.compact
        ? ['bold', 'italic', '|', 'list', 'ordered-list', '|', 'quote', '|', 'image', '|', 'undo', 'redo']
        : ['headings', 'bold', 'italic', 'strike', '|', 'list', 'ordered-list', 'check', '|', 'quote', 'line', 'code', 'inline-code', '|', 'link', 'image', 'table', '|', 'edit-mode', 'outline', '|', 'undo', 'redo'])
      : COMMAND_TOOLBAR;
    const v = new Vditor(el.value, {
      mode: 'ir',
      value: props.modelValue || '',
      placeholder: props.placeholder,
      height: props.autoHeight ? 'auto' : props.height,
      lang: 'zh_CN',
      cache: { enable: false },
      // 本地静态资源（已复制 vditor/dist → public/vditor/dist），离线可用，不依赖外网 CDN
      cdn: props.cdn || (typeof location !== 'undefined' && location.origin && location.origin.startsWith('http') ? `${location.origin}/vditor` : 'vditor'),
      toolbarConfig: { pin: false },
      preview: { hljs: { style: 'github' } },
      icon: undefined,
      toolbar,
      upload: {
        multiple: false,
        // 自定义上传：走宿主 /notes/media（base64），返回 Vditor 期望的 {msg,data:{errFiles,succMap}}
        handler: async (files: File[]): Promise<string | null> => {
          const file = files?.[0];
          if (!file) return null;
          try {
            const base64 = await fileToBase64(file);
            const r = await api.post<{ url: string }>('/notes/media', { name: file.name || 'image.png', base64 }) as { url?: string; data?: { url?: string } } | undefined;
            const url = r?.url || r?.data?.url || '';
            if (url) {
              v.insertValue(`\n![${file.name || '图片'}](${url})\n`);
              return null;
            }
            return '图片上传失败';
          } catch (e: any) {
            return `图片上传失败：${e?.message || e}`;
          }
        },
      },
      input: (md: string) => {
        if (ignoreNext) return;
        emit('update:modelValue', md);
      },
      focus: () => emit('focus'),
      after: () => {
        vditor.value = v;
        if (pendingCmd) {
          const { cmd, arg } = pendingCmd;
          pendingCmd = null;
          runExec(v, cmd, arg);
        } else if (props.autoFocus || pendingFocus) {
          pendingFocus = false;
          focusEditor(v);
        }
        emit('ready');
      },
    });
  } catch (e: any) {
    failed.value = `富编辑器加载失败：${String(e?.message || e).slice(0, 100)}`;
  }
}

watch(() => props.modelValue, (md) => {
  const v = vditor.value;
  if (!v) return;
  if ((md || '') !== v.getValue()) {
    ignoreNext = true;
    try { v.setValue(md || ''); } finally { setTimeout(() => { ignoreNext = false; }, 0); }
  }
});

// #32：粘贴图片在捕获层自接（Vditor 内部 upload 链路真机不可靠）：上传→光标插入→同步文档。
function onPasteCapture(ev: ClipboardEvent) {
  const items = Array.from(ev.clipboardData?.items || []);
  const imgItem = items.find((i) => i.type.startsWith('image/'));
  if (!imgItem) return;
  ev.preventDefault();
  ev.stopPropagation();
  const file = imgItem.getAsFile();
  if (!file) return;
  void (async () => {
    try {
      const b64 = await fileToBase64(file);
      const r = await api.post<{ url?: string; data?: { url?: string } }>('/notes/media', { name: file.name || 'paste.png', base64: b64 }) as { url?: string; data?: { url?: string } } | undefined;
      const url = r?.url || r?.data?.url || '';
      if (!url) return;
      const md = `\n![${file.name || '图片'}](${url})\n`;
      if (vditor.value) { try { vditor.value.insertValue(md); } catch { /* fallthrough */ } }
      emit('update:modelValue', `${props.modelValue || ''}${md}`);
    } catch { /* 上传失败静默，不打断输入 */ }
  })();
}

onMounted(init);
onBeforeUnmount(() => { try { vditor.value?.destroy(); } catch { /* ignore */ } vditor.value = null; });

defineExpose({
  focus: () => {
    if (vditor.value) focusEditor(vditor.value);
    else pendingFocus = true; // Vditor 异步加载中，after 回调补聚焦
  },
  /** 返回是否真的插入了（Vditor 未就绪返回 false，调用方需兜底直接改文档） */
  insert: (text: string): boolean => {
    if (!vditor.value) return false;
    try { vditor.value.insertValue(text); return true; } catch { return false; }
  },
  /** 驱动 Vditor 隐藏工具栏命令（格式栏/右键菜单统一入口）；未就绪时排队，after 后执行 */
  exec: (cmd: string, arg?: string): boolean => {
    const v = vditor.value;
    if (!v) { pendingCmd = { cmd, arg }; return false; }
    return runExec(v, cmd, arg);
  },
  ready: () => !!vditor.value,
});
</script>

<template>
  <div class="rne" :class="{ 'rne-bare': !showToolbar }" @paste.capture="onPasteCapture">
    <div ref="el" class="rne-edit" />
    <div v-if="failed" class="rne-fail">{{ failed }}</div>
  </div>
</template>

<style scoped>
.rne { position: relative; width: 100%; height: 100%; min-height: 0; }
.rne-edit { width: 100%; height: 100%; }
.rne-fail {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 20px; text-align: center;
  background: var(--np-paper, #fff); color: #c04a4a; font-size: 12px;
}
:deep(.vditor) { border: none !important; border-radius: 0 !important; height: 100% !important; }
:deep(.vditor-ir .vditor-reset) { padding: 12px 16px !important; min-height: 100%; font-size: 14px; line-height: 1.8; color: var(--np-ink, #1f2937); }
:deep(.vditor-toolbar) { border-bottom: 1px solid var(--np-line, #eceee9); background: transparent; padding: 2px 6px; }
/* 块编辑器内嵌（无宿主工具栏）时，Vditor 会残留「大纲 / Desktop / Tablet / Mobile」等隐藏 UI，全部压掉 */
.rne-bare :deep(.vditor-toolbar),
.rne-bare :deep(.vditor-outline),
.rne-bare :deep(.vditor-preview),
.rne-bare :deep(.vditor-hint),
.rne-bare :deep(.vditor-ir__preview) { display: none !important; }
</style>
