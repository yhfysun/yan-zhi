<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { outlineToTree, treeToOutline } from '../../utils/outline-mind';

/**
 * 可编辑思维导图组件（2026-12-29 调研后选型 simple-mind-map）。
 * ★ 为什么换掉 markmap：markmap 是只读渲染库（官方明确不负责编辑/拖拽），
 *   用户要的是「像 XMind/幕布那样能画能改」的脑图，所以改用 simple-mind-map。
 * 对外以 Markdown 大纲为数据源（v-model），与笔记/日记/随手记双向同步：
 *   markdown → transformMarkdownTo → 脑图；脑图改动 → transformToMarkdown → markdown。
 * 库走动态 import（独立 chunk，~数百 KB，只在打开脑图时加载）。
 */
const props = withDefaults(defineProps<{
  modelValue: string;
  /** 容器高度；脑图必须有确定尺寸，否则 init 画不出（调研踩坑点）。 */
  height?: number;
  readonly?: boolean;
  /** 内嵌进笔记画布：隐藏独立工具条与边框，导图节点直接双击改字（Tab/Enter 增删），与普通文本同一编辑流。 */
  compact?: boolean;
}>(), { height: 460, readonly: false, compact: false });

const emit = defineEmits<{ 'update:modelValue': [md: string] }>();

const wrapEl = ref<HTMLElement | null>(null);
const mindMap = shallowRef<any>(null);
let mdApiRef: { transformMarkdownTo: (m: string) => any; transformToMarkdown: (d: any) => string } | null = null;
const loading = ref(true);
const failed = ref('');
const layout = ref('logicalStructure');
const LAYOUTS = [
  { id: 'logicalStructure', label: '逻辑图' },
  { id: 'mindMap', label: '脑图' },
  { id: 'catalogOrganization', label: '目录' },
  { id: 'timeline', label: '时间轴' },
  { id: 'fishbone', label: '鱼骨图' },
];
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let resizeObs: ResizeObserver | null = null;

// markdown 大纲 → simple-mind-map 树；空内容给一个可编辑的根节点
function mdToData(md: string, transformMarkdownTo: (m: string) => any) {
  const text = String(md || '').trim();
  if (!text) return { data: { text: '中心主题' }, children: [] };
  try {
    const tree = transformMarkdownTo(text);
    if (tree && tree.data) return tree;
  } catch { /* 落到兜底 */ }
  return { data: { text: '中心主题' }, children: [] };
}

async function init() {
  if (!wrapEl.value) return;
  try {
    const [{ default: MindMap }, drag, exp, kb, touch] = await Promise.all([
      import('simple-mind-map'),
      import('simple-mind-map/src/plugins/Drag.js'),
      import('simple-mind-map/src/plugins/Export.js'),
      import('simple-mind-map/src/plugins/KeyboardNavigation.js'),
      import('simple-mind-map/src/plugins/TouchEvent.js'),
    ]);
    await import('simple-mind-map/dist/simpleMindMap.esm.css');
    const MM = MindMap as any;
    MM.usePlugin(drag.default).usePlugin(exp.default).usePlugin(kb.default).usePlugin(touch.default);
    // 解析走自研零依赖转换器（库自带 parse/markdown.js 在 vite 预打包后依赖 Node assert，浏览器必炸 → #23 根因）
    const mdApi = { transformMarkdownTo: outlineToTree, transformToMarkdown: treeToOutline };
    mdApiRef = mdApi;
    const transformMarkdownTo = outlineToTree;
    const transformToMarkdown = treeToOutline;
    const data = mdToData(props.modelValue, transformMarkdownTo);
    const inst = new MM({
      el: wrapEl.value,
      data,
      readonly: props.readonly,
      layout: layout.value,
      theme: 'default',
      // #28：双击编辑框默认 append 到 body，在弹层/放大窗里会被 z-index 遮罩盖住
      // （真机证实 wrap 存在但看不见）→ 挂进画布容器内，随弹窗层叠上下文显示
      customInnerElsAppendTo: wrapEl.value,
      // 触屏/平板：双指缩放交给库；容器已限定高度，不会与页面滚动打架
      mousewheelAccurate: true,
      // #24：初始渲染后自动全览适配（库的真实 API 是构造项 fit + view.fit()，不是 inst.fit()）
      fit: true,
      fitPadding: 24,
    });
    inst.on('data_change', () => {
      if (changeTimer) clearTimeout(changeTimer);
      changeTimer = setTimeout(() => {
        try {
          lastEmitted = transformToMarkdown(inst.getData(false));
          emit('update:modelValue', lastEmitted);
        } catch { /* 转换失败不动数据 */ }
      }, 500);
    });
    mindMap.value = inst;
    // 容器尺寸就绪后再渲染并**全览适配**（#24：不 fit 节点会超出容器被裁，用户"都看不全"）
    const fitView = () => {
      try { inst.view?.fit?.(); } catch { /* ignore */ }
    };
    requestAnimationFrame(() => { try { inst.render(); } catch { /* ignore */ } fitView(); });
    if (typeof ResizeObserver !== 'undefined') {
      let roFirst = true;
      resizeObs = new ResizeObserver(() => {
        try { inst.render(); } catch { /* ignore */ }
        if (roFirst) { roFirst = false; return; }
        fitView();
      });
      resizeObs.observe(wrapEl.value);
    }
    loading.value = false;
  } catch (e: unknown) {
    failed.value = `脑图引擎加载失败：${String((e as Error)?.message || e).slice(0, 80)}`;
    loading.value = false;
  }
}

function exec(cmd: string) {
  try { mindMap.value?.execCommand(cmd); } catch { /* 未选中节点等，忽略 */ }
}

// 外部大纲栏编辑 → 画布同步（大窗双栏模式）；lastEmitted 防自发回环。
let lastEmitted = '';
watch(() => props.modelValue, (md) => {
  if (!mindMap.value || !mdApiRef || md === lastEmitted) return;
  try {
    const tree = mdApiRef.transformMarkdownTo(String(md || '').trim());
    mindMap.value.setData(tree?.data ? tree : { data: { text: '中心主题' }, children: [] });
    requestAnimationFrame(() => { try { mindMap.value?.view?.fit?.(); } catch { /* ignore */ } });
  } catch { /* 非法大纲不动画布 */ }
});
function setLayout(id: string) {
  layout.value = id;
  try { mindMap.value?.setLayout(id); } catch { /* ignore */ }
}
async function exportPng() {
  // 库签名：export(type, isDownload, fileName)——之前把名字传到了 isDownload 位导致导出行为怪异（#24）
  try {
    try { mindMap.value?.view?.fit?.(); } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 120));
    await mindMap.value?.export('png', true, `mindmap-${Date.now()}`);
  } catch { failed.value = '导出失败，可能缺 Export 依赖'; }
}

onMounted(init);
onBeforeUnmount(() => {
  if (changeTimer) clearTimeout(changeTimer);
  resizeObs?.disconnect();
  try { mindMap.value?.destroy(); } catch { /* ignore */ }
  mindMap.value = null;
});
</script>

<template>
  <div class="me" :class="{ 'me-fill': !height, 'me-compact': compact }" :style="height ? { height: height + 'px' } : undefined">
    <div v-if="!readonly && !compact" class="me-bar">
      <button type="button" @click="exec('INSERT_CHILD_NODE')">＋子节点</button>
      <button type="button" @click="exec('INSERT_NODE')">＋同级</button>
      <button type="button" @click="exec('REMOVE_NODE')">删除</button>
      <span class="me-sep" />
      <select :value="layout" aria-label="布局" @change="setLayout(($event.target as HTMLSelectElement).value)">
        <option v-for="l in LAYOUTS" :key="l.id" :value="l.id">{{ l.label }}</option>
      </select>
      <span class="me-sep" />
      <button type="button" @click="exec('RESET')">复位</button>
      <button type="button" @click="exportPng">导出图片</button>
      <span class="me-tip">双击改字 · Tab 加子 · Enter 加同级 · 拖拽换层级</span>
    </div>
    <div ref="wrapEl" class="me-canvas" />
    <div v-if="loading" class="me-mask">脑图引擎加载中…</div>
    <div v-else-if="failed" class="me-mask me-fail">{{ failed }}</div>
  </div>
</template>

<style scoped>
.me { position: relative; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--lv2-line, #d8ded9); border-radius: 10px; background: var(--lv2-surface, #fff); }
.me-fill { height: 100%; border: none; border-radius: 0; }
.me-compact { border: none; border-radius: 0; background: transparent; }
.me-compact .me-canvas { padding: 0; }
.me-bar { display: flex; flex: 0 0 auto; flex-wrap: wrap; gap: 6px; align-items: center; padding: 7px 10px; border-bottom: 1px solid var(--lv2-line, #d8ded9); }
.me-bar button { padding: 4px 10px; border: 1px solid var(--lv2-line, #d8ded9); border-radius: 6px; background: var(--lv2-surface, #fff); color: inherit; font-size: 10.5px; cursor: pointer; }
.me-bar button:hover { border-color: var(--lv2-accent, #3f8a67); color: var(--lv2-accent, #3f8a67); }
.me-bar select { padding: 4px 6px; border: 1px solid var(--lv2-line, #d8ded9); border-radius: 6px; background: var(--lv2-surface, #fff); color: inherit; font-size: 10.5px; }
.me-sep { width: 1px; height: 16px; background: var(--lv2-line, #d8ded9); }
.me-tip { margin-left: auto; color: var(--lv2-muted, #748078); font-size: 9.5px; }
.me-canvas { position: relative; min-height: 0; flex: 1; }
.me-mask { position: absolute; inset: 34px 0 0; display: grid; place-items: center; background: color-mix(in srgb, var(--lv2-surface, #fff) 86%, transparent); color: var(--lv2-muted, #748078); font-size: 11px; }
.me-fail { color: #c04a4a; padding: 0 20px; text-align: center; }
</style>
