<script setup lang="ts">
/**
 * 笔记内手写 / 画图板（Word「绘图 / 墨迹」等价能力）。
 * 画完直接以 PNG 图片插入当前笔记光标处（走宿主 /notes/media 上传，与截图贴图同链路）。
 */
import { nextTick, ref, watch } from 'vue';

const props = withDefaults(defineProps<{ visible: boolean }>(), { visible: false });
const emit = defineEmits<{ close: []; insert: [dataUrl: string] }>();

const COLORS = ['#1f2937', '#d05656', '#2563eb', '#3f8a67', '#d97706', '#ffffff'];
const SIZES = [2, 4, 8, 14];

const canvasEl = ref<HTMLCanvasElement | null>(null);
const color = ref(COLORS[0]);
const size = ref(SIZES[1]);
const eraser = ref(false);
let drawing = false;

watch(() => props.visible, async (v) => {
  if (!v) return;
  await nextTick();
  const canvas = canvasEl.value;
  if (!canvas) return;
  canvas.width = Math.max(320, canvas.clientWidth || 560);
  canvas.height = Math.max(200, canvas.clientHeight || 260);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }
});

function point(ev: PointerEvent) {
  const c = canvasEl.value;
  if (!c) return null;
  const r = c.getBoundingClientRect();
  return {
    x: (ev.clientX - r.left) * (c.width / Math.max(1, r.width)),
    y: (ev.clientY - r.top) * (c.height / Math.max(1, r.height)),
  };
}

function onDown(ev: PointerEvent) {
  const c = canvasEl.value;
  const p = point(ev);
  const ctx = c?.getContext('2d');
  if (!c || !p || !ctx) return;
  drawing = true;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.strokeStyle = eraser.value ? '#ffffff' : color.value;
  ctx.lineWidth = eraser.value ? size.value * 3 : size.value;
  c.setPointerCapture(ev.pointerId);
}

function onMove(ev: PointerEvent) {
  if (!drawing) return;
  const p = point(ev);
  const ctx = canvasEl.value?.getContext('2d');
  if (!p || !ctx) return;
  ctx.lineTo(p.x, p.y);
  ctx.stroke();
}

function onUp() {
  drawing = false;
}

function clear() {
  const c = canvasEl.value;
  const ctx = c?.getContext('2d');
  if (c && ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
  }
}

function commit() {
  const c = canvasEl.value;
  if (!c) return;
  try {
    const url = c.toDataURL('image/png');
    if (url.length > 2000) emit('insert', url); // 空白画布不插入
  } catch { /* 忽略 */ }
}
</script>

<template>
  <div v-if="visible" class="ndp" @mousedown.stop @pointerdown.stop>
    <div class="ndp-bar">
      <b>手写 / 画图</b>
      <span class="ndp-sep" />
      <button
        v-for="c in COLORS"
        :key="c"
        type="button"
        class="ndp-dot"
        :class="{ on: !eraser && color === c }"
        :style="{ background: c }"
        :aria-label="`画笔颜色 ${c}`"
        @click="eraser = false; color = c"
      />
      <span class="ndp-sep" />
      <button
        v-for="s in SIZES"
        :key="s"
        type="button"
        class="ndp-size"
        :class="{ on: size === s && !eraser }"
        @click="eraser = false; size = s"
      >{{ s }}</button>
      <button type="button" class="ndp-tool" :class="{ on: eraser }" @click="eraser = !eraser">橡皮</button>
      <button type="button" class="ndp-tool" @click="clear">清空</button>
      <button type="button" class="ndp-tool" @click="emit('close')">取消</button>
      <button type="button" class="ndp-tool primary" @click="commit">插入笔记</button>
    </div>
    <canvas
      ref="canvasEl"
      class="ndp-canvas"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
    />
  </div>
</template>

<style scoped>
.ndp {
  position: absolute; inset: 0; z-index: 20;
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px; background: var(--np-paper, #fff);
}
.ndp-bar { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; font-size: 11px; }
.ndp-bar b { margin-right: 4px; }
.ndp-sep { width: 1px; height: 14px; background: var(--np-line, #d8ded9); }
.ndp-dot { width: 15px; height: 15px; padding: 0; border: 1.5px solid transparent; border-radius: 50%; cursor: pointer; }
.ndp-dot.on { border-color: var(--lv2-accent, #3f8a67); transform: scale(1.15); }
.ndp-size, .ndp-tool {
  padding: 3px 7px; border: 1px solid var(--np-line, #d8ded9); border-radius: 5px;
  background: transparent; color: inherit; font-size: 10.5px; cursor: pointer;
}
.ndp-size.on, .ndp-tool.on { border-color: var(--lv2-accent, #3f8a67); color: var(--lv2-accent, #3f8a67); }
.ndp-tool.primary { border-color: var(--lv2-accent, #3f8a67); background: var(--lv2-accent, #3f8a67); color: #fff; }
.ndp-canvas {
  flex: 1; min-height: 0; width: 100%; border: 1px solid var(--np-line, #d8ded9);
  border-radius: 6px; background: #fff; touch-action: none; cursor: crosshair;
}
</style>
