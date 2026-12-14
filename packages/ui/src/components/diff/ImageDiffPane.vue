<!--
  ImageDiffPane.vue — 图片对比（并排 / 叠加滑杆 / 差分）

  · 纯展示：aBase64 / bBase64 由父级传入，支持裸 base64 或完整 data: URL。
  · 差分：Canvas 逐像素比较（getImageData）。
      - 尺寸不同 → 先统一到「较大画布」再比较，两侧都左上对齐绘制，
        空白（对侧不存在）区域按差异处理，并在工具条上提示「尺寸不同」。
      - 大图保护：任一边超过 4000px 时先等比缩到最长边 2000px 再逐像素比较，
        避免一次读 4M+ 像素把主线程卡住。
      - 分块：按行分批、requestAnimationFrame 驱动（无 rAF 时退回 setTimeout），
        每帧只 flush 新算完的行（putImageData 的 dirty rect），不会整屏重绘。
      - 缓存 + 取消（2026-12-14）：完成的差分结果按 aBase64/bBase64 双 key 缓存一份
        （容量 1），「并排 ⇄ 差分」来回切不再全量重算；计算中显示进度并可随时取消，
        取消会清掉半成品，避免半张图被当成完整结果。
  · 差异像素用醒目红标出；相同像素保留一层中性灰剪影，便于看出图片轮廓（深浅色下都可见）。
-->
<template>
  <div class="idp">
    <!-- ===== 工具条：模式切换 + 状态提示 ===== -->
    <div class="idp-bar">
      <div class="idp-seg" role="group" aria-label="图片对比模式">
        <button
          v-for="item in MODES"
          :key="item.key"
          type="button"
          class="idp-seg-btn"
          :class="{ 'is-on': mode === item.key }"
          :aria-pressed="mode === item.key"
          @click="mode = item.key"
        >{{ item.label }}</button>
      </div>
      <span class="idp-spacer"></span>
      <span v-if="sizeMismatch" class="idp-chip is-warn">尺寸不同</span>
      <span v-if="compareScaled" class="idp-chip">已缩放到 {{ compareW }}×{{ compareH }} 比较</span>
      <span v-if="mode === 'diff' && diffState === 'running'" class="idp-chip is-busy">
        比较中 {{ diffPercent }}%
      </span>
      <button
        v-if="mode === 'diff' && (diffState === 'done' || diffState === 'cancelled' || diffState === 'error')"
        type="button"
        class="idp-btn"
        title="忽略缓存，重新逐像素比较"
        @click="forceDiff"
      >重新计算</button>
    </div>

    <!-- ===== 两侧都没有内容 ===== -->
    <div v-if="!hasA && !hasB" class="idp-state">两侧都没有可显示的图片内容</div>

    <!-- ===== 只有一侧：单图展示 + 明示缺哪一侧 ===== -->
    <div v-else-if="!hasA || !hasB" class="idp-single">
      <div class="idp-note">
        仅一侧有该文件：{{ hasA ? sideLabel('b') : sideLabel('a') }} 缺失。
        差异来自「这一侧整个文件不存在」—— 等同于整文件{{ hasA ? '被删除（B 空）' : '新增（A 空）' }}，没有可逐像素比较的内容。
      </div>
      <figure class="idp-figure">
        <figcaption class="idp-cap">
          <span class="idp-cap-name" :title="hasA ? aTitle : bTitle">{{ hasA ? aTitle : bTitle }}</span>
          <span class="idp-cap-meta">{{ dimText(hasA ? aDims : bDims) }} · {{ humanSize(hasA ? aBytes : bBytes) }}</span>
        </figcaption>
        <div class="idp-imgbox">
          <img
            v-if="(hasA ? aImg : bImg) && !(hasA ? aError : bError)"
            class="idp-img"
            :src="hasA ? aSrc : bSrc"
            :alt="hasA ? aTitle : bTitle"
          />
          <div v-else class="idp-img-err">{{ (hasA ? aError : bError) || '图片加载中…' }}</div>
        </div>
      </figure>
    </div>

    <template v-else>
      <!-- ===== 并排 ===== -->
      <div v-if="mode === 'side'" class="idp-pair">
        <figure class="idp-figure">
          <figcaption class="idp-cap">
            <span class="idp-cap-name" :title="aTitle">{{ aTitle }}</span>
            <span class="idp-cap-meta">{{ dimText(aDims) }} · {{ humanSize(aBytes) }}</span>
          </figcaption>
          <div class="idp-imgbox">
            <img v-if="aImg && !aError" class="idp-img" :src="aSrc" :alt="aTitle" />
            <div v-else class="idp-img-err">{{ aError || '图片加载中…' }}</div>
          </div>
        </figure>
        <figure class="idp-figure">
          <figcaption class="idp-cap">
            <span class="idp-cap-name" :title="bTitle">{{ bTitle }}</span>
            <span class="idp-cap-meta">{{ dimText(bDims) }} · {{ humanSize(bBytes) }}</span>
          </figcaption>
          <div class="idp-imgbox">
            <img v-if="bImg && !bError" class="idp-img" :src="bSrc" :alt="bTitle" />
            <div v-else class="idp-img-err">{{ bError || '图片加载中…' }}</div>
          </div>
        </figure>
      </div>

      <!-- ===== 叠加滑杆：B 当底，A 按 clip-path 裁切盖在上面 ===== -->
      <div v-else-if="mode === 'overlay'" class="idp-overlay-wrap">
        <div class="idp-overlay" :style="overlayBoxStyle">
          <img class="idp-overlay-img" :src="bSrc" :alt="bTitle" />
          <img
            class="idp-overlay-img idp-overlay-top"
            :src="aSrc"
            :alt="aTitle"
            :style="{ clipPath: `inset(0 ${100 - overlayPct}% 0 0)` }"
          />
          <span class="idp-overlay-line" :style="{ left: `${overlayPct}%` }" aria-hidden="true"></span>
        </div>
        <div class="idp-range-row">
          <span class="idp-range-tag">A</span>
          <input
            v-model.number="overlayPct"
            class="idp-range"
            type="range"
            min="0"
            max="100"
            step="1"
            aria-label="叠加滑杆：控制 A 侧显示比例"
          />
          <span class="idp-range-tag">B</span>
          <span class="idp-range-val">{{ overlayPct }}%</span>
        </div>
        <div class="idp-hint">拖动滑杆：左侧显示 {{ aTitle }}，右侧显示 {{ bTitle }}</div>
      </div>

      <!-- ===== 差分：Canvas 逐像素比较 ===== -->
      <div v-else class="idp-diff-wrap">
        <div class="idp-diff-stage">
          <canvas ref="diffCanvasRef" class="idp-diff-canvas" aria-label="图片差异高亮"></canvas>
          <div v-if="diffState === 'running'" class="idp-diff-cover">
            <span>逐像素比较中… {{ diffPercent }}%</span>
            <button type="button" class="idp-btn" @click="cancelDiff">取消</button>
          </div>
          <div v-else-if="diffState === 'error'" class="idp-diff-cover is-err">{{ diffError }}</div>
        </div>
        <div class="idp-diff-meta">
          <span v-if="diffState === 'done' && diffStats">
            差异像素 <b>{{ diffStats.px.toLocaleString() }}</b> / {{ diffStats.total.toLocaleString() }}
            （{{ diffRatio }}%）
          </span>
          <span v-else-if="diffState === 'idle'">切换到「差分」开始比较</span>
          <span v-else-if="diffState === 'cancelled'">已取消比较（点「重新计算」可再次比较）</span>
          <span v-if="diffState === 'done' && diffStats && diffStats.px === 0" class="idp-same">两图逐像素一致</span>
        </div>
        <div v-if="sizeMismatch" class="idp-hint">
          尺寸不同：A {{ dimText(aDims) }} / B {{ dimText(bDims) }}。
          已统一到 {{ compareW }} × {{ compareH }} 画布（左上对齐）比较，缺像素的区域按差异标红。
        </div>
        <div class="idp-legend">
          <span class="idp-legend-item"><i class="idp-dot is-diff"></i>差异像素</span>
          <span class="idp-legend-item"><i class="idp-dot is-same"></i>相同像素（灰色剪影）</span>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{
  aBase64: string;
  bBase64: string;
  aName?: string;
  bName?: string;
}>();

type Mode = 'side' | 'overlay' | 'diff';
const MODES: Array<{ key: Mode; label: string }> = [
  { key: 'side', label: '并排' },
  { key: 'overlay', label: '叠加滑杆' },
  { key: 'diff', label: '差分' },
];

/** 超过该边长就先降采样，避免读 4000×4000 像素时卡住主线程 */
const DIFF_MAX_EDGE = 4000;
/** 降采样后的最长边 */
const DIFF_TARGET_EDGE = 2000;
/** 通道差之和阈值（0~1020）：滤掉 JPEG 压缩噪声，只算真实改动 */
const PIXEL_TOLERANCE = 24;
/** 每帧处理约 1/48 的行数，保证一帧只占几毫秒 */
const ROW_CHUNKS = 48;

const mode = ref<Mode>('side');
const overlayPct = ref(50);

const aImg = ref<HTMLImageElement | null>(null);
const bImg = ref<HTMLImageElement | null>(null);
const aError = ref('');
const bError = ref('');

const diffCanvasRef = ref<HTMLCanvasElement | null>(null);
const diffState = ref<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle');
const diffPercent = ref(0);
const diffError = ref('');
const diffStats = ref<{ px: number; total: number; w: number; h: number } | null>(null);
const compareW = ref(0);
const compareH = ref(0);
const compareScaled = ref(false);

/**
 * 最近一次「同一对图片」的差分结果缓存（容量 1）。
 * 为什么需要：逐像素比较即使分帧也要几百毫秒，而「并排 → 差分 → 叠加 → 差分」这种来回切
 * 会反复全量重算。缓存按 aBase64/bBase64 双 key 校验（父级换文件时 reload 里会清空），
 * 重进差分时只把整张 ImageData 贴回新建的 canvas，不再算一遍。
 * 只保留一份是刻意的：ImageData 最多约 16MB（2000×2000×4），容量 1 足够覆盖来回切模式。
 */
interface DiffCache {
  aRaw: string;
  bRaw: string;
  w: number;
  h: number;
  px: number;
  total: number;
  scaled: boolean;
  image: ImageData;
}
let diffCache: DiffCache | null = null;

/** 比较/加载的世代号：切换文件或卸载时自增，旧任务在下一帧自行退出 */
let diffRun = 0;
let loadRun = 0;

/** 按 base64 头猜 MIME（后端可能只给裸 base64，没有 data: 前缀） */
function sniffMime(b64: string): string {
  const head = b64.slice(0, 8);
  if (head.startsWith('iVBOR')) return 'image/png';
  if (head.startsWith('/9j/')) return 'image/jpeg';
  if (head.startsWith('R0lGOD')) return 'image/gif';
  if (head.startsWith('UklGR')) return 'image/webp';
  if (head.startsWith('Qk')) return 'image/bmp';
  return 'image/png';
}

function toDataUrl(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) return s;
  return `data:${sniffMime(s)};base64,${s.replace(/\s+/g, '')}`;
}

/** base64 解码后的字节数（估算文件大小用，不解码） */
function b64Bytes(raw: string): number {
  const s = (raw || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!s) return 0;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - pad);
}

const aSrc = computed(() => toDataUrl(props.aBase64));
const bSrc = computed(() => toDataUrl(props.bBase64));
const hasA = computed(() => !!aSrc.value);
const hasB = computed(() => !!bSrc.value);
const aBytes = computed(() => b64Bytes(props.aBase64));
const bBytes = computed(() => b64Bytes(props.bBase64));
const aTitle = computed(() => props.aName || 'A 侧');
const bTitle = computed(() => props.bName || 'B 侧');

interface Dim { w: number; h: number }
const aDims = computed<Dim | null>(() => {
  const img = aImg.value;
  if (!img) return null;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  return w && h ? { w, h } : null;
});
const bDims = computed<Dim | null>(() => {
  const img = bImg.value;
  if (!img) return null;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  return w && h ? { w, h } : null;
});

const sizeMismatch = computed(() => !!aDims.value && !!bDims.value
  && (aDims.value.w !== bDims.value.w || aDims.value.h !== bDims.value.h));

const diffRatio = computed(() => {
  const s = diffStats.value;
  if (!s || !s.total) return '0.00';
  return ((s.px / s.total) * 100).toFixed(2);
});

const overlayBoxStyle = computed<Record<string, string>>(() => {
  // 注意：不要写成 `d ? { aspectRatio } : {}` —— 三元会把分支并成
  // `{ aspectRatio?: undefined }`，可选属性里的 undefined 不满足索引签名，vue-tsc 会报错。
  const d = bDims.value || aDims.value;
  const style: Record<string, string> = {};
  if (d) style.aspectRatio = `${d.w} / ${d.h}`;
  return style;
});
function dimText(d: Dim | null): string {
  return d ? `${d.w} × ${d.h}` : '尺寸未知';
}

function humanSize(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

function sideLabel(side: 'a' | 'b'): string {
  return side === 'a' ? (props.aName || 'A 侧') : (props.bName || 'B 侧');
}

/** 用 Image 解码（拿 naturalWidth/Height，Canvas drawImage 也要求已解码） */
function loadOne(src: string, side: 'a' | 'b', run: number): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (run !== loadRun) { resolve(); return; }
      if (side === 'a') aImg.value = img;
      else bImg.value = img;
      resolve();
    };
    img.onerror = () => {
      if (run !== loadRun) { resolve(); return; }
      if (side === 'a') aError.value = 'A 侧图片加载失败';
      else bError.value = 'B 侧图片加载失败';
      resolve();
    };
    img.src = src;
  });
}

async function reload(): Promise<void> {
  const run = ++loadRun;
  diffRun += 1; // 图变了，正在跑的差分必须作废
  diffCache = null; // 图变了，旧结果缓存立即释放（约 16MB）
  aImg.value = null;
  bImg.value = null;
  aError.value = '';
  bError.value = '';
  diffState.value = 'idle';
  diffStats.value = null;
  diffPercent.value = 0;
  compareScaled.value = false;
  // 清掉上一张图的差分像素：新图还在解码时不至于先显示旧结果
  const canvas = diffCanvasRef.value;
  const ctx = canvas?.getContext('2d');
  if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);

  const jobs: Array<Promise<void>> = [];
  if (aSrc.value) jobs.push(loadOne(aSrc.value, 'a', run));
  if (bSrc.value) jobs.push(loadOne(bSrc.value, 'b', run));
  await Promise.all(jobs);
  if (run !== loadRun) return;
  if (mode.value === 'diff' && aImg.value && bImg.value) runDiff();
}

/** 主线程分帧调度：优先 rAF，环境不支持时退回 setTimeout */
function nextFrame(cb: () => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(() => cb());
  return window.setTimeout(cb, 16);
}

/**
 * 逐像素差分。
 * 步骤：算比较画布尺寸（大图降采样）→ 两侧各画一张离屏画布 → getImageData
 *      → 按行分块比较并逐块 putImageData → 统计差异像素数。
 */
function runDiff(): void {
  const run = ++diffRun;
  const a = aImg.value;
  const b = bImg.value;
  const canvas = diffCanvasRef.value;
  if (!a || !b || !canvas) return;

  diffState.value = 'running';
  diffError.value = '';
  diffPercent.value = 0;
  diffStats.value = null;

  const aw = a.naturalWidth || a.width;
  const ah = a.naturalHeight || a.height;
  const bw = b.naturalWidth || b.width;
  const bh = b.naturalHeight || b.height;
  const longest = Math.max(aw, ah, bw, bh);
  const scale = longest > DIFF_MAX_EDGE ? DIFF_TARGET_EDGE / longest : 1;
  const cw = Math.max(1, Math.round(Math.max(aw, bw) * scale));
  const ch = Math.max(1, Math.round(Math.max(ah, bh) * scale));

  compareScaled.value = scale < 1;
  compareW.value = cw;
  compareH.value = ch;
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    diffState.value = 'error';
    diffError.value = '当前环境不支持 Canvas 2D，无法逐像素比较';
    return;
  }
  ctx.clearRect(0, 0, cw, ch);

  /** 把一侧图片按统一缩放画进离屏画布（左上对齐；对侧不存在的区域保持透明 = 会被判为差异） */
  function paint(img: HTMLImageElement, w: number, h: number): ImageData | null {
    const off = document.createElement('canvas');
    off.width = cw;
    off.height = ch;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) return null;
    octx.imageSmoothingEnabled = true;
    octx.drawImage(img, 0, 0, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    try {
      return octx.getImageData(0, 0, cw, ch);
    } catch {
      return null;
    }
  }

  const dataA = paint(a, aw, ah);
  const dataB = paint(b, bw, bh);
  if (!dataA || !dataB) {
    diffState.value = 'error';
    diffError.value = '读取像素失败（图片可能过大或跨域受限）';
    return;
  }

  const out = ctx.createImageData(cw, ch);
  const srcA = dataA.data;
  const srcB = dataB.data;
  const dst = out.data;
  const total = cw * ch;
  const rowsPerFrame = Math.max(1, Math.ceil(ch / ROW_CHUNKS));
  let y = 0;
  let drawnTo = 0;
  let diffPx = 0;

  const step = (): void => {
    if (run !== diffRun) return; // 已被新的比较 / 卸载取代
    const yEnd = Math.min(ch, y + rowsPerFrame);
    for (; y < yEnd; y += 1) {
      let i = y * cw * 4;
      for (let x = 0; x < cw; x += 1, i += 4) {
        const delta = Math.abs(srcA[i] - srcB[i])
          + Math.abs(srcA[i + 1] - srcB[i + 1])
          + Math.abs(srcA[i + 2] - srcB[i + 2])
          + Math.abs(srcA[i + 3] - srcB[i + 3]);
        if (delta > PIXEL_TOLERANCE) {
          // 差异像素：醒目的红（深浅色下都能看清）
          dst[i] = 239;
          dst[i + 1] = 68;
          dst[i + 2] = 68;
          dst[i + 3] = 235;
          diffPx += 1;
        } else {
          // 相同像素：中性灰剪影（固定灰，不跟随主题，保证黑白底都可读）
          dst[i] = 138;
          dst[i + 1] = 143;
          dst[i + 2] = 152;
          dst[i + 3] = 40;
        }
      }
    }
    // 只把「刚算完的这批行」刷进画布（dirty rect），避免每帧重刷整张大图
    ctx.putImageData(out, 0, 0, 0, drawnTo, cw, y - drawnTo);
    drawnTo = y;
    diffPercent.value = Math.min(100, Math.round((y / ch) * 100));

    if (y < ch) {
      nextFrame(step);
    } else {
      diffStats.value = { px: diffPx, total, w: cw, h: ch };
      diffCache = {
        aRaw: props.aBase64,
        bRaw: props.bBase64,
        w: cw,
        h: ch,
        px: diffPx,
        total,
        scaled: compareScaled.value,
        image: out,
      };
      diffPercent.value = 100;
      diffState.value = 'done';
    }
  };

  nextFrame(step);
}

/** 把缓存结果贴回 canvas（重进「差分」时 canvas 是新建的，必须整张重贴） */
function applyCachedDiff(): boolean {
  const c = diffCache;
  if (!c || c.aRaw !== props.aBase64 || c.bRaw !== props.bBase64) return false;
  const canvas = diffCanvasRef.value;
  if (!canvas) return false;
  canvas.width = c.w;
  canvas.height = c.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, c.w, c.h);
  ctx.putImageData(c.image, 0, 0);
  compareScaled.value = c.scaled;
  compareW.value = c.w;
  compareH.value = c.h;
  diffStats.value = { px: c.px, total: c.total, w: c.w, h: c.h };
  diffError.value = '';
  diffPercent.value = 100;
  diffState.value = 'done';
  return true;
}

/** 取消正在跑的逐像素比较：清掉半成品，避免半张图被误认成完整结果 */
function cancelDiff(): void {
  if (diffState.value !== 'running') return;
  diffRun += 1;
  diffPercent.value = 0;
  diffStats.value = null;
  const canvas = diffCanvasRef.value;
  const ctx = canvas?.getContext('2d');
  if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  diffState.value = 'cancelled';
}

/** 强制重算：丢掉缓存后重跑（用户怀疑结果过时，或取消后想再算） */
function forceDiff(): void {
  diffCache = null;
  runDiff();
}

/** 进入「差分」：优先贴缓存，没有缓存才重算 */
async function enterDiff(): Promise<void> {
  // ★ 必须等 DOM 更新：canvas 只在「差分」分支里渲染，watcher 默认在渲染前触发，
  //   此时 diffCanvasRef 还是 null，直接贴图/重算会静默什么都不做、面板永远空白。
  await nextTick();
  if (mode.value !== 'diff') return;
  if (!aImg.value || !bImg.value) return;
  if (applyCachedDiff()) return;
  runDiff();
}

watch([() => props.aBase64, () => props.bBase64], () => { void reload(); }, { immediate: true });

watch(mode, (m) => {
  if (m === 'diff') {
    void enterDiff();
  } else {
    // 切走就作废正在跑的任务；已完成的结果留在缓存里，切回来直接贴图、不重算
    diffRun += 1;
    if (diffState.value === 'running') diffState.value = 'idle';
  }
});

onBeforeUnmount(() => {
  diffRun += 1;
  loadRun += 1;
  diffCache = null; // 卸载时释放缓存的 ImageData（最大约 16MB）
});
</script>

<style scoped>
.idp {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-base, 13px);
}

/* ===== 工具条 ===== */
.idp-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  flex-shrink: 0;
  background: var(--el-fill-color-light, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.idp-spacer { flex: 1; }
.idp-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--el-bg-color, var(--color-surface));
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.idp-seg-btn {
  height: 24px;
  padding: 0 10px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-xs, 11px);
  cursor: pointer;
  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;
}
.idp-seg-btn:hover { color: var(--el-color-primary); }
.idp-seg-btn.is-on {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 600;
}
.idp-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--el-fill-color, color-mix(in srgb, var(--color-text) 6%, transparent));
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-xs, 11px);
}
.idp-chip.is-warn {
  color: var(--el-color-warning);
  background: var(--el-color-warning-light-9);
}
.idp-chip.is-busy {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.idp-btn {
  height: 22px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color, var(--color-border));
  border-radius: 6px;
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-regular, var(--color-text));
  font-size: var(--font-size-xs, 11px);
  cursor: pointer;
  white-space: nowrap;
}
.idp-btn:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

/* ===== 状态 / 单侧 ===== */
.idp-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 16px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-sm, 12px);
}
.idp-single {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
  overflow: auto;
}
.idp-note {
  padding: 6px 10px;
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning);
  font-size: var(--font-size-sm, 12px);
}
.idp-single .idp-figure { max-width: 720px; }

/* ===== 并排 ===== */
.idp-pair {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
  overflow: auto;
}
.idp-figure {
  flex: 1 1 0;
  min-width: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.idp-cap {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}
.idp-cap-name {
  font-weight: 600;
  color: var(--el-text-color-primary, var(--color-text));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.idp-cap-meta { font-variant-numeric: tabular-nums; }
.idp-imgbox {
  min-height: 80px;
  padding: 8px;
  border-radius: var(--el-border-radius-base, 8px);
  /* 棋盘格底：透明 PNG 也能看出边界（深浅色都适用） */
  background-color: var(--el-fill-color-lighter, var(--color-surface-hover));
  background-image:
    linear-gradient(45deg, color-mix(in srgb, var(--el-text-color-placeholder) 14%, transparent) 25%, transparent 25%),
    linear-gradient(-45deg, color-mix(in srgb, var(--el-text-color-placeholder) 14%, transparent) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--el-text-color-placeholder) 14%, transparent) 75%),
    linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--el-text-color-placeholder) 14%, transparent) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}
.idp-img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}
.idp-img-err {
  padding: 24px 8px;
  text-align: center;
  color: var(--el-color-danger);
  font-size: var(--font-size-sm, 12px);
}

/* ===== 叠加滑杆 ===== */
.idp-overlay-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
  overflow: auto;
}
.idp-overlay {
  position: relative;
  width: 100%;
  max-width: 100%;
  align-self: center;
  overflow: hidden;
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-fill-color-lighter, var(--color-surface-hover));
  line-height: 0;
  touch-action: none;
  /* 尺寸未知（图片还没解码）时给个最小高度，避免容器塌成一条线 */
  min-height: 120px;
  background-image:
    linear-gradient(45deg, color-mix(in srgb, var(--el-text-color-placeholder) 12%, transparent) 25%, transparent 25%),
    linear-gradient(-45deg, color-mix(in srgb, var(--el-text-color-placeholder) 12%, transparent) 25%, transparent 25%);
  background-size: 16px 16px;
}
.idp-overlay-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
/* 第一张需要占位撑开高度；用 aspect-ratio 已在容器上设好，故这里仍绝对定位 */
.idp-overlay-top { pointer-events: none; }
.idp-overlay-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: var(--el-color-primary);
  box-shadow: 0 0 0 1px var(--el-bg-color);
}
.idp-range-row {
  display: flex;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: 0 2px;
}
.idp-range {
  flex: 1;
  min-width: 0;
  accent-color: var(--el-color-primary);
}
.idp-range-tag {
  font-size: var(--font-size-xs, 11px);
  font-weight: 700;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}
.idp-range-val {
  min-width: 40px;
  text-align: right;
  font-size: var(--font-size-xs, 11px);
  font-variant-numeric: tabular-nums;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}
.idp-hint {
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-tertiary, var(--color-text-tertiary));
}

/* ===== 差分 ===== */
.idp-diff-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
  overflow: auto;
}
.idp-diff-stage {
  position: relative;
  align-self: center;
  max-width: 100%;
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-fill-color-lighter, var(--color-surface-hover));
  overflow: hidden;
}
.idp-diff-canvas {
  display: block;
  max-width: 100%;
  height: auto;
  image-rendering: auto;
}
.idp-diff-cover {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2, 8px);
  background: color-mix(in srgb, var(--el-bg-color) 78%, transparent);
  color: var(--el-color-primary);
  font-size: var(--font-size-sm, 12px);
}
.idp-diff-cover.is-err { color: var(--el-color-danger); }
.idp-diff-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  font-size: var(--font-size-sm, 12px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-variant-numeric: tabular-nums;
}
.idp-diff-meta b { color: var(--el-color-danger); }
.idp-same { color: var(--el-color-success); }
.idp-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3, 12px);
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}
.idp-legend-item { display: inline-flex; align-items: center; gap: 4px; }
.idp-dot {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}
.idp-dot.is-diff { background: #ef4444; }
.idp-dot.is-same { background: rgb(138 143 152 / 40%); }

/* ===== ≤900px：单列自适应，不横向溢出 ===== */
@media (max-width: 900px) {
  .idp-pair {
    flex-direction: column;
    padding: var(--space-2, 8px);
  }
  .idp-cap-name { white-space: normal; word-break: break-all; }
  .idp-diff-stage,
  .idp-overlay { max-width: 100%; }
  .idp-single,
  .idp-overlay-wrap,
  .idp-diff-wrap { padding: var(--space-2, 8px); }
}
</style>
