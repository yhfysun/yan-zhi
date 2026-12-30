<script setup lang="ts">
// 笔记编辑器（学习页「写一条笔记」独立 OS 窗口内容；非桌面端降级为内嵌浮层）。
// 独立窗由 /standalone/note + ChildWindowFrame 提供标题栏与拖边缩放；正文与笔记页/视频课统一 BlockNoteEditor 单一渲染态。
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Network } from 'lucide-vue-next';
import BlockNoteEditor from './BlockNoteEditor.vue';
import { api } from '../../api/client';
import { closeSelfWindow } from '../../utils/childWindow';

const props = withDefaults(defineProps<{
  visible: boolean;
  title?: string;
  content?: string;
  categoryName?: string;
  /** 独立 OS 窗口内运行：不 Teleport、不画浮层拖拽条/关闭×，由 ChildWindowFrame 管窗口 */
  standalone?: boolean;
}>(), { standalone: false });
const emit = defineEmits<{ (e: 'update:visible', v: boolean): void; (e: 'saved'): void }>();

const title = ref('');
const content = ref('');
const saving = ref(false);
const error = ref('');
const winEl = ref<HTMLElement | null>(null);
const bneRef = ref<InstanceType<typeof BlockNoteEditor> | null>(null);

const POS_KEY = 'yz.notes.float-pos.v1';
const pos = ref<{ x: number; y: number } | null>(null);
try {
  const raw = localStorage.getItem(POS_KEY);
  if (raw) pos.value = JSON.parse(raw);
} catch { /* 首次无位置 */ }

const winStyle = computed(() => (pos.value
  ? { left: `${pos.value.x}px`, top: `${pos.value.y}px` }
  : null));

function clampOpen() {
  const el = winEl.value;
  if (!el) return;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const x = pos.value?.x ?? Math.max(16, Math.round((innerWidth - w) / 2) + 80);
  const y = pos.value?.y ?? Math.max(16, Math.round((innerHeight - h) / 2) - 20);
  pos.value = {
    x: Math.min(Math.max(8, x), Math.max(8, innerWidth - w - 8)),
    y: Math.min(Math.max(8, y), Math.max(8, innerHeight - h - 8)),
  };
}

let dragOffset: { dx: number; dy: number } | null = null;
function onDragStart(ev: PointerEvent) {
  if (props.standalone || (ev.target as HTMLElement).closest('.nfe-close')) return;
  dragOffset = { dx: ev.clientX - pos.value!.x, dy: ev.clientY - pos.value!.y };
  (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
}
function onDragMove(ev: PointerEvent) {
  if (!dragOffset || !winEl.value) return;
  const w = winEl.value.offsetWidth;
  const h = winEl.value.offsetHeight;
  pos.value = {
    x: Math.min(Math.max(8, ev.clientX - dragOffset.dx), Math.max(8, innerWidth - w - 8)),
    y: Math.min(Math.max(8, ev.clientY - dragOffset.dy), Math.max(8, innerHeight - h - 8)),
  };
}
function onDragEnd() {
  dragOffset = null;
  if (pos.value) {
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos.value)); } catch { /* best-effort */ }
  }
}

watch(() => props.visible, (v) => {
  if (v) {
    title.value = props.title || '';
    content.value = props.content || '';
    error.value = '';
    requestAnimationFrame(clampOpen);
  }
}, { immediate: true });

function close() {
  if (props.standalone) { void closeSelfWindow(); return; }
  emit('update:visible', false);
}

/** 从当前正文生成思维导图块，就地插入同一画布（与视频课「思维导图」同款，不露围栏源码） */
function insertMindFromNotes() {
  const root = title.value.trim().slice(0, 40) || '笔记导图';
  const lines = content.value.split('\n').map((l) => l.trim())
    .filter((l) => /^[-*+] |^#{1,6} |^\d+[.)] /.test(l)).slice(0, 30)
    .map((l) => l.replace(/^#{1,6}\s+|^[-*+]\s+|^\d+[.)]\s+/, '').slice(0, 80));
  let body = `# ${root}\n`;
  if (lines.length) body += `\n## 要点\n${lines.map((l) => `- ${l}`).join('\n')}\n`;
  else body += '\n## 起步\n- 双击节点改字，Tab 加子节点\n';
  const fence = `\n\`\`\`mind\n${body}\`\`\`\n`;
  if (bneRef.value?.insert?.(fence)) return;
  content.value = `${content.value}${fence}`;
}

const canSave = computed(() => title.value.trim().length > 0 && !saving.value);

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  error.value = '';
  try {
    const r = await api.post('/notes/notes', {
      title: title.value.trim(),
      content: content.value,
      categoryName: props.categoryName || '',
      kind: 'note',
      source: 'learning',
    });
    if (r && typeof r === 'object' && 'error' in r) {
      error.value = String((r as { error: unknown }).error);
      return;
    }
    emit('saved');
    close();
  } finally {
    saving.value = false;
  }
}

function onKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && props.visible) {
    ev.stopPropagation();
    close();
  }
}
window.addEventListener('keydown', onKeydown);
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body" :disabled="standalone">
    <div v-if="visible" ref="winEl" class="nfe-win" :class="{ 'nfe-standalone': standalone }" :style="standalone ? undefined : winStyle">
      <div v-if="!standalone" class="nfe-bar" @pointerdown="onDragStart" @pointermove="onDragMove" @pointerup="onDragEnd">
        <span class="nfe-grip">⠿</span>
        <b>写笔记</b>
        <span class="nfe-cat">{{ categoryName }}</span>
        <button type="button" class="nfe-close" aria-label="关闭" @click="close">×</button>
      </div>
      <div class="nfe-body">
        <input v-model="title" class="nfe-title" placeholder="笔记标题" />
        <div class="nfe-tools">
          <button type="button" class="nfe-mind-btn" title="从当前正文生成思维导图，就地编辑" @click="insertMindFromNotes">
            <Network :size="13" />思维导图
          </button>
        </div>
        <div class="nfe-body-block">
          <BlockNoteEditor
            ref="bneRef"
            v-model="content"
            compact
            placeholder="记下你的心得，渲染样式上直接改，可粘贴图片、插入导图…"
          />
        </div>
        <div v-if="error" class="nfe-error">{{ error }}</div>
      </div>
      <div class="nfe-foot">
        <button class="nfe-cancel" @click="close">取消</button>
        <button class="nfe-save" :disabled="!canSave" @click="save">{{ saving ? '保存中…' : '保存笔记' }}</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.nfe-win {
  position: fixed; z-index: 3400;
  width: 640px; max-width: calc(100vw - 24px);
  height: 560px; max-height: calc(100vh - 48px);
  display: flex; flex-direction: column;
  background: var(--color-surface, #fff);
  border: 1px solid var(--color-border, #e0e4e0);
  border-radius: 12px;
  box-shadow: 0 16px 48px rgba(20, 30, 25, .22);
}
.nfe-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 9px 12px; cursor: grab; user-select: none;
  border-bottom: 1px solid var(--color-border, #eceee9);
  font-size: 13px;
}
.nfe-bar:active { cursor: grabbing; }
.nfe-grip { color: #9aa49c; font-size: 12px; }
.nfe-cat {
  margin-left: auto; padding: 2px 8px; border-radius: 999px;
  background: color-mix(in srgb, #2f6d54 10%, transparent);
  color: #2f6d54; font-size: 10px;
}
.nfe-close {
  width: 24px; height: 24px; border: 0; border-radius: 6px;
  background: transparent; color: #6b776f; font-size: 17px; line-height: 1; cursor: pointer;
}
.nfe-close:hover { background: rgba(0, 0, 0, .06); color: inherit; }
.nfe-standalone {
  position: static; z-index: auto;
  width: 100%; height: 100%; max-width: none; max-height: none;
  border: 0; border-radius: 0; box-shadow: none;
}
.nfe-body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding: 12px; }
.nfe-tools { display: flex; justify-content: flex-end; }
.nfe-mind-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 9px; border: 1px solid var(--color-border, #e5e7eb); border-radius: 6px;
  background: transparent; color: var(--color-text-secondary, #6b776f);
  font-size: 11px; cursor: pointer;
}
.nfe-mind-btn:hover { border-color: #2f6d54; color: #2f6d54; }
.nfe-title {
  padding: 7px 10px; font-size: 13px; font-weight: 600; font-family: inherit;
  border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px;
  background: transparent; color: inherit; outline: none;
}
.nfe-title:focus { border-color: #2f6d54; }
.nfe-body-block {
  flex: 1; min-height: 0; overflow: hidden;
  border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px;
}
.nfe-body-block .bne { padding: 10px 12px; font-size: 13px; }
.nfe-error { color: #b91c1c; font-size: 12px; }
.nfe-foot {
  display: flex; justify-content: flex-end; gap: 8px;
  padding: 10px 12px; border-top: 1px solid var(--color-border, #eceee9);
}
.nfe-cancel {
  padding: 6px 14px; font-size: 12px; cursor: pointer;
  border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px;
  background: transparent; color: var(--color-text, #1f2937);
}
.nfe-save {
  padding: 6px 16px; font-size: 12px; cursor: pointer;
  border: none; border-radius: 8px;
  background: #2f6d54; color: #fff;
}
.nfe-save:disabled { opacity: .55; cursor: default; }
</style>
