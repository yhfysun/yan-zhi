<script setup lang="ts">
/**
 * 带货视频工作台（2026-12-23 P0：真实出片版）。
 *
 * ① 商品输入（名称/图/卖点 + 形式 + 免费/AI 档 + 比例 + 镜头运动 + BGM/音色）
 * ② 脚本闸门（确认后才创建付费生产项目）
 * ③ 后台真实生产：轮询进度 → 逐镜预览/重做/切候选 → 成片播放/下载 + 配套文案
 */
import { computed, onBeforeUnmount, ref } from 'vue';
import { api, API_BASE, withMediaAuthQuery } from '../api/client';
import PageFrame from '../components/common/PageFrame.vue';
import {
  AlertTriangle, CheckCircle2, Copy, Download, Film, Image as ImageIcon, Loader2,
  RefreshCw, RotateCcw, Sparkles, Upload, Video, Wand2, X,
} from 'lucide-vue-next';

const PLUGIN = '/api/plugin/video-commerce-pipeline';

type SellingMode = 'smart_recommend' | 'talking_head' | 'scenario_drama' | 'image_text_mix';
type ComposeTier = 'free' | 'ai';
type MotionMode = 'static' | 'i2v';

const productName = ref('');
const productImageText = ref('');
const productImageData = ref('');
const productImageUrl = computed(() => productImageData.value || productImageText.value);
const imageFileName = ref('');
const productCategory = ref('');
const sellingPoints = ref('');
const sellingMode = ref<SellingMode>('smart_recommend');
const composeTier = ref<ComposeTier>('free');
const aspectRatio = ref<'9:16' | '1:1' | '16:9'>('9:16');
const motionMode = ref<MotionMode>('static');
const bgmEnabled = ref(true);
const voiceGender = ref<'female' | 'male'>('female');
const fileInput = ref<HTMLInputElement | null>(null);

const MODES: Array<{ v: SellingMode; label: string; hint: string }> = [
  { v: 'smart_recommend', label: '智能推荐', hint: '突出商品主体与利益点，适合标品' },
  { v: 'talking_head', label: '口播带货', hint: '画外音讲解 + 字幕/卖点包装（不含唇形同步）' },
  { v: 'scenario_drama', label: '情景短剧', hint: '生活化场景植入商品' },
  { v: 'image_text_mix', label: '图文混剪', hint: '商品图/场景图轮播 + 文字，最快最稳' },
];
const TIERS: Array<{ v: ComposeTier; label: string; hint: string }> = [
  { v: 'free', label: '免费快剪', hint: '真实素材/原商品图 + 免费配音 + 本地配乐，0 元' },
  { v: 'ai', label: 'AI 成片', hint: 'AI 生成逐镜画面，按模型额度计费' },
];

const script = ref<any>(null);
const scriptLoading = ref(false);
const step = ref<1 | 2 | 3>(1);

const project = ref<any>(null);
const projectId = ref('');
const composeLoading = ref(false);
const copywriting = ref<{ title: string; tags: string[]; description: string } | null>(null);
const err = ref('');
let pollTimer: ReturnType<typeof setTimeout> | null = null;

const product = computed(() => ({
  name: productName.value.trim(),
  imageUrl: productImageUrl.value.trim() || undefined,
  category: productCategory.value.trim() || undefined,
  sellingPoints: sellingPoints.value.trim() || undefined,
}));

function mediaSrc(url?: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return withMediaAuthQuery(url);
  if (url.startsWith('/api/') && API_BASE.startsWith('http')) {
    return withMediaAuthQuery(API_BASE.replace('/api', '') + url);
  }
  return withMediaAuthQuery(url);
}

function stopPolling(): void {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

onBeforeUnmount(stopPolling);

function chooseImage(): void {
  fileInput.value?.click();
}

function onPickImage(ev: Event): void {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  err.value = '';
  if (!file.type.startsWith('image/')) {
    err.value = '请选择图片文件（PNG/JPG/WebP）';
    input.value = '';
    return;
  }
  if (file.size > 6 * 1024 * 1024) {
    err.value = '商品图请控制在 6MB 以内';
    input.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    productImageData.value = String(reader.result || '');
    imageFileName.value = file.name;
  };
  reader.onerror = () => { err.value = '读取商品图失败，请重试'; };
  reader.readAsDataURL(file);
}

function clearImage(): void {
  productImageText.value = '';
  productImageData.value = '';
  imageFileName.value = '';
  if (fileInput.value) fileInput.value.value = '';
}

function onImageTextInput(): void {
  productImageData.value = '';
  imageFileName.value = '';
  if (fileInput.value) fileInput.value.value = '';
}

function currentConfig() {
  return {
    sellingMode: sellingMode.value,
    composeTier: composeTier.value,
    aspectRatio: aspectRatio.value,
    motionMode: motionMode.value,
    bgm: bgmEnabled.value,
    voiceGender: voiceGender.value,
  };
}

async function genScript(): Promise<void> {
  err.value = '';
  if (!product.value.name) {
    err.value = '请先填商品名称';
    return;
  }
  stopPolling();
  scriptLoading.value = true;
  project.value = null;
  projectId.value = '';
  composeLoading.value = false;
  copywriting.value = null;
  step.value = 2;
  const r = await api.post(`${PLUGIN}/script`, {
    product: product.value,
    config: currentConfig(),
  });
  scriptLoading.value = false;
  if ('error' in r) {
    err.value = (r as any).error;
    return;
  }
  script.value = (r as any).data;
}

async function approveScript(): Promise<void> {
  step.value = 3;
  await runCompose();
}

async function runCompose(): Promise<void> {
  if (!script.value) return;
  err.value = '';
  composeLoading.value = true;
  project.value = null;
  projectId.value = '';
  copywriting.value = null;
  const r = await api.post(`${PLUGIN}/projects`, {
    product: product.value,
    script: script.value,
    config: currentConfig(),
  });
  if ('error' in r) {
    composeLoading.value = false;
    err.value = (r as any).error;
    return;
  }
  project.value = (r as any).data;
  projectId.value = project.value?.id || '';
  schedulePoll(500);
}

function schedulePoll(delay = 1200): void {
  stopPolling();
  pollTimer = setTimeout(() => { void pollProject(); }, delay);
}

async function pollProject(): Promise<void> {
  if (!projectId.value) return;
  const r = await api.get(`${PLUGIN}/projects/${projectId.value}`);
  if ('error' in r) {
    err.value = (r as any).error;
    composeLoading.value = false;
    return;
  }
  project.value = (r as any).data;
  const status = project.value?.status;
  if (status === 'completed') {
    composeLoading.value = false;
    copywriting.value = project.value?.copywriting || null;
    return;
  }
  if (status === 'failed' || status === 'cancelled') {
    composeLoading.value = false;
    return;
  }
  composeLoading.value = true;
  schedulePoll(1200);
}

async function resumeProject(): Promise<void> {
  if (!projectId.value) return;
  err.value = '';
  const r = await api.post(`${PLUGIN}/projects/${projectId.value}/resume`, {});
  if ('error' in r) {
    err.value = (r as any).error;
    return;
  }
  project.value = (r as any).data;
  composeLoading.value = true;
  schedulePoll(800);
}

async function cancelProject(): Promise<void> {
  if (!projectId.value) return;
  const r = await api.post(`${PLUGIN}/projects/${projectId.value}/cancel`, {});
  if ('error' in r) {
    err.value = (r as any).error;
    return;
  }
  project.value = (r as any).data;
}

async function retryShot(shotId: string): Promise<void> {
  if (!projectId.value || composeLoading.value) return;
  err.value = '';
  const r = await api.post(`${PLUGIN}/projects/${projectId.value}/shots/${encodeURIComponent(shotId)}/retry`, {});
  if ('error' in r) {
    err.value = (r as any).error;
    return;
  }
  project.value = (r as any).data;
  composeLoading.value = true;
  schedulePoll(800);
}

async function selectVariant(shotId: string, variantId: string): Promise<void> {
  if (!projectId.value || composeLoading.value) return;
  err.value = '';
  const r = await api.post(`${PLUGIN}/projects/${projectId.value}/shots/${encodeURIComponent(shotId)}/select`, { variantId });
  if ('error' in r) {
    err.value = (r as any).error;
    return;
  }
  project.value = (r as any).data;
  composeLoading.value = true;
  schedulePoll(800);
}

async function copyAll(): Promise<void> {
  if (!copywriting.value) return;
  const text = [
    copywriting.value.title,
    copywriting.value.description,
    (copywriting.value.tags || []).join(' '),
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
  } catch { /* ignore */ }
}

function selectedVariant(shot: any): any | null {
  if (!shot || !Array.isArray(shot.variants)) return null;
  return shot.variants.find((v: any) => v.id === shot.selectedVariantId) || null;
}

function variantLabel(v: any): string {
  if (!v) return '未生成';
  if (v.mode === 'image-to-video') return '图生视频';
  if (v.mode === 'ai-image') return 'AI 生图 · 静帧动效';
  if (v.mode === 'original-product') return '原商品图 · 静帧动效';
  if (v.mode === 'original-product-fallback') return '原商品图兜底';
  if (v.mode === 'openverse-stock' || v.mode === 'openverse-fallback') return '免版权素材';
  return v.kind === 'video' ? '视频' : '图片';
}

function shotStatusText(shot: any): string {
  if (shot.error || shot.status === 'failed') return '失败';
  if (shot.status === 'generating') return '生成中';
  if (shot.selectedVariantId) return '就绪';
  return '排队中';
}

function statusText(status: string): string {
  return {
    queued: '排队中', running: '生产中', completed: '已完成', failed: '失败', cancelled: '已取消',
  }[status] || status || '未开始';
}

const segTotal = computed(() => script.value?.segments?.reduce((s: number, x: any) => s + (x.durationSec || 0), 0) || 0);
const finalVideo = computed(() => project.value?.assembly?.finalVideo || null);
const running = computed(() => project.value?.status === 'queued' || project.value?.status === 'running');
</script>

<template>
  <PageFrame>
    <div class="vc-wrap">
      <div class="vc-steps">
        <div :class="{ on: step >= 1 }">① 商品输入</div>
        <div :class="{ on: step >= 2 }">② 脚本闸门</div>
        <div :class="{ on: step >= 3 }">③ 逐镜生产 &amp; 成片</div>
        <span class="vc-badge vc-steps-badge">
          {{ composeTier === 'free' ? '免费快剪 · 0 元' : (motionMode === 'i2v' ? 'AI 成片 · 尝试图生视频' : 'AI 成片 · 静帧动效') }}
        </span>
      </div>

      <!-- ① 商品输入 -->
      <section class="vc-card">
        <div class="vc-grid">
          <label>商品名称<input v-model="productName" placeholder="如：便携手冲咖啡套装" /></label>
          <label>商品分类<input v-model="productCategory" placeholder="如：饮品 / 家居" /></label>
          <label class="full">
            商品图
            <div class="vc-image-row">
              <input
                v-model="productImageText"
                placeholder="粘贴图片 URL，或点击右侧上传本机图片"
                @input="onImageTextInput"
              />
              <input ref="fileInput" type="file" accept="image/*" class="vc-hidden-file" @change="onPickImage" />
              <button type="button" class="vc-ghost" title="上传商品图" @click="chooseImage">
                <Upload :size="14" /> 上传
              </button>
              <button v-if="productImageUrl" type="button" class="vc-icon-btn" title="清除商品图" @click="clearImage">
                <X :size="14" />
              </button>
            </div>
            <span v-if="imageFileName" class="vc-file-name">{{ imageFileName }}</span>
          </label>
          <div v-if="productImageUrl" class="full vc-product-preview">
            <img :src="mediaSrc(productImageUrl)" alt="商品图预览" />
          </div>
          <label class="full">核心卖点<textarea v-model="sellingPoints" rows="2" placeholder="可留空；填写后脚本与画面更贴近真实卖点" /></label>
        </div>

        <div class="vc-field">
          <span class="vc-lb">带货形式</span>
          <div class="vc-chips">
            <button
              v-for="m in MODES" :key="m.v" type="button" :class="{ on: sellingMode === m.v }"
              :title="m.hint" @click="sellingMode = m.v"
            >{{ m.label }}</button>
          </div>
        </div>
        <div class="vc-field">
          <span class="vc-lb">出片档位</span>
          <div class="vc-chips">
            <button
              v-for="t in TIERS" :key="t.v" type="button" :class="{ on: composeTier === t.v }"
              :title="t.hint" @click="composeTier = t.v"
            >{{ t.label }}</button>
          </div>
        </div>
        <div v-if="composeTier === 'ai'" class="vc-field">
          <span class="vc-lb">镜头运动</span>
          <div class="vc-chips">
            <button
              type="button" :class="{ on: motionMode === 'static' }"
              title="AI 生成静态画面 + 推拉/转场动效；稳定、可本地渲染，不冒充图生视频"
              @click="motionMode = 'static'"
            >静帧动效（稳）</button>
            <button
              type="button" :class="{ on: motionMode === 'i2v' }"
              title="先生成静帧，再尝试图生视频；模型需支持首帧，失败/超时会自动回落静帧并说明原因"
              @click="motionMode = 'i2v'"
            >尝试图生视频</button>
          </div>
        </div>
        <div class="vc-field">
          <span class="vc-lb">平台比例</span>
          <div class="vc-chips">
            <button type="button" :class="{ on: aspectRatio === '9:16' }" @click="aspectRatio = '9:16'">9:16 抖音/快手</button>
            <button type="button" :class="{ on: aspectRatio === '1:1' }" @click="aspectRatio = '1:1'">1:1 小红书</button>
            <button type="button" :class="{ on: aspectRatio === '16:9' }" @click="aspectRatio = '16:9'">16:9 横屏</button>
          </div>
        </div>
        <div class="vc-field vc-options-row">
          <label class="vc-check"><input v-model="bgmEnabled" type="checkbox" /> 本地配乐</label>
          <label class="vc-inline-select">
            <span>配音音色</span>
            <select v-model="voiceGender">
              <option value="female">女声</option>
              <option value="male">男声</option>
            </select>
          </label>
        </div>
        <button type="button" class="vc-primary" :disabled="scriptLoading" @click="genScript">
          <Wand2 :size="16" /> {{ scriptLoading ? '生成脚本中…' : '生成种草脚本' }}
        </button>
      </section>

      <p v-if="err" class="vc-err"><AlertTriangle :size="15" /> {{ err }}</p>

      <!-- ② 脚本闸门 -->
      <section v-if="script" class="vc-card">
        <div class="vc-h">脚本（确认后才进入生产）<span class="vc-dur">总时长 ~{{ segTotal }}s</span></div>
        <ol class="vc-segs">
          <li v-for="(s, i) in script.segments" :key="s.id">
            <span class="vc-role">{{ s.role }}</span>
            <span class="vc-text">{{ s.text }}</span>
            <span class="vc-sec">{{ s.durationSec }}s</span>
          </li>
        </ol>
        <div class="vc-gate">
          <button type="button" class="vc-primary" :disabled="scriptLoading || composeLoading" @click="approveScript">
            <Video :size="16" /> {{ composeTier === 'ai' ? '确认脚本，开始 AI 生产' : '确认脚本，开始免费快剪' }}
          </button>
          <button type="button" class="vc-ghost" :disabled="scriptLoading || composeLoading" @click="genScript">
            <RefreshCw :size="14" /> 重写脚本
          </button>
        </div>
      </section>

      <!-- ③ 逐镜生产 + 成片 -->
      <section v-if="step === 3" class="vc-card">
        <div class="vc-h">
          成片
          <span v-if="project" class="vc-status" :class="'is-' + project.status">
            {{ statusText(project.status) }}
          </span>
        </div>

        <div v-if="project" class="vc-progress-box">
          <div class="vc-progress-head">
            <span>{{ project.progress?.message || '准备中…' }}</span>
            <span>{{ project.progress?.percent || 0 }}%</span>
          </div>
          <div class="vc-progress-track">
            <div class="vc-progress-bar" :style="{ width: (project.progress?.percent || 0) + '%' }"></div>
          </div>
          <div v-if="running" class="vc-progress-actions">
            <span class="vc-muted">
              <Loader2 :size="13" class="spin" /> 第 {{ (project.progress?.current || 0) + 1 }}/{{ project.shots?.length || 0 }} 镜
            </span>
            <button type="button" class="vc-ghost" @click="cancelProject">取消</button>
          </div>
        </div>

        <div v-if="project?.status === 'failed'" class="vc-alert">
          <AlertTriangle :size="16" />
          <div>
            <strong>生产失败</strong>
            <p>{{ project.error || '未知错误' }}</p>
          </div>
          <button type="button" class="vc-primary" @click="resumeProject">继续生产</button>
        </div>
        <div v-if="project?.status === 'cancelled'" class="vc-alert is-warn">
          <AlertTriangle :size="16" />
          <div><strong>已取消</strong><p>已完成镜头已保留，可继续生产。</p></div>
          <button type="button" class="vc-primary" @click="resumeProject">继续生产</button>
        </div>

        <template v-if="project?.shots?.length">
          <div class="vc-section-title">逐镜素材</div>
          <div class="vc-shot-list">
            <article v-for="shot in project.shots" :key="shot.id" class="vc-shot" :class="{ 'is-failed': shot.status === 'failed' }">
              <div class="vc-shot-preview">
                <template v-if="selectedVariant(shot)">
                  <video
                    v-if="selectedVariant(shot).kind === 'video'"
                    :src="mediaSrc(selectedVariant(shot).url)" muted playsinline preload="metadata"
                  ></video>
                  <img v-else :src="mediaSrc(selectedVariant(shot).url)" :alt="`第 ${shot.index + 1} 镜`" />
                </template>
                <div v-else class="vc-shot-empty">
                  <Loader2 v-if="shot.status === 'generating'" :size="20" class="spin" />
                  <ImageIcon v-else :size="20" />
                </div>
              </div>
              <div class="vc-shot-body">
                <div class="vc-shot-head">
                  <span class="vc-role">{{ shot.role }}</span>
                  <span class="vc-shot-index">第 {{ shot.index + 1 }} 镜 · {{ shot.timelineDurationSec || shot.plannedDurationSec }}s</span>
                  <span class="vc-shot-state" :class="'is-' + (shot.error || shot.status === 'failed' ? 'failed' : shot.selectedVariantId ? 'ready' : shot.status)">
                    <CheckCircle2 v-if="shot.selectedVariantId && !shot.error" :size="13" />
                    <AlertTriangle v-else-if="shot.error || shot.status === 'failed'" :size="13" />
                    <Loader2 v-else-if="shot.status === 'generating'" :size="13" class="spin" />
                    {{ shotStatusText(shot) }}
                  </span>
                </div>
                <p class="vc-shot-text">{{ shot.text }}</p>
                <div v-if="selectedVariant(shot)" class="vc-shot-meta">
                  <Film :size="12" /> {{ variantLabel(selectedVariant(shot)) }}
                  <span v-if="selectedVariant(shot).model"> · {{ selectedVariant(shot).model }}</span>
                </div>
                <p v-if="shot.error" class="vc-shot-error">{{ shot.error }}</p>
                <p v-else-if="shot.downgradeReason" class="vc-shot-warn">{{ shot.downgradeReason }}</p>
                <div v-if="shot.variants?.length > 1" class="vc-variants">
                  <button
                    v-for="(v, vi) in shot.variants" :key="v.id" type="button"
                    class="vc-variant" :class="{ on: v.id === shot.selectedVariantId }"
                    :disabled="running"
                    :title="v.note || variantLabel(v)"
                    @click="selectVariant(shot.id, v.id)"
                  >
                    <img v-if="v.kind === 'image'" :src="mediaSrc(v.url)" alt="" />
                    <Film v-else :size="14" />
                    <span>候选 {{ vi + 1 }}</span>
                  </button>
                </div>
              </div>
              <div class="vc-shot-actions">
                <button
                  type="button" class="vc-ghost vc-small" :disabled="running || composeLoading"
                  :title="shot.selectedVariantId ? '重做这一镜，保留旧候选' : '重试这一镜'"
                  @click="retryShot(shot.id)"
                >
                  <RotateCcw :size="13" /> {{ shot.selectedVariantId ? '重做' : '重试' }}
                </button>
              </div>
            </article>
          </div>
        </template>

        <ul v-if="project?.warnings?.length" class="vc-warnings">
          <li v-for="(w, i) in project.warnings" :key="i"><AlertTriangle :size="13" /> {{ w }}</li>
        </ul>

        <div v-if="finalVideo" class="vc-final">
          <div class="vc-section-title">成片预览</div>
          <video
            class="vc-final-video" :src="mediaSrc(finalVideo.url)"
            :poster="finalVideo.coverUrl ? mediaSrc(finalVideo.coverUrl) : undefined"
            controls playsinline preload="metadata"
          ></video>
          <div class="vc-final-meta">
            <span>{{ project.assembly?.note || '成片已生成' }}</span>
            <div class="vc-final-actions">
              <a class="vc-primary vc-download" :href="mediaSrc(finalVideo.url)" :download="`${product.name || '带货'}-成片.mp4`">
                <Download :size="15" /> 下载成片
              </a>
              <a v-if="finalVideo.coverUrl" class="vc-ghost vc-download" :href="mediaSrc(finalVideo.coverUrl)" target="_blank" rel="noreferrer">
                <ImageIcon :size="14" /> 查看封面
              </a>
            </div>
          </div>
        </div>

        <div v-if="copywriting" class="vc-copy">
          <div class="vc-h2">
            配套文案
            <button type="button" class="vc-mini" @click="copyAll"><Copy :size="13" /> 复制</button>
          </div>
          <div class="vc-title">{{ copywriting.title }}</div>
          <div class="vc-desc">{{ copywriting.description }}</div>
          <div class="vc-tags">{{ (copywriting.tags || []).join('  ') }}</div>
        </div>
      </section>
    </div>
  </PageFrame>
</template>

<style scoped>
.vc-wrap { display: flex; flex-direction: column; gap: 14px; max-width: 960px; }
.vc-badge {
  display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px;
  font-size: 12px; color: var(--color-text-secondary); background: var(--color-bg-secondary);
  border: 1px solid var(--color-border);
}
.vc-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--color-text-secondary); }
.vc-steps-badge { margin-left: auto; }
.vc-steps div { padding: 4px 10px; border-radius: 8px; background: var(--color-bg-secondary); opacity: .55; }
.vc-steps div.on { opacity: 1; color: var(--color-text); background: var(--color-primary-soft, rgba(90,120,255,.12)); }
.vc-card {
  background: var(--color-bg-secondary); border: 1px solid var(--color-border);
  border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
}
.vc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.vc-grid .full { grid-column: 1 / -1; }
.vc-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--color-text-secondary); }
.vc-grid input, .vc-grid textarea, .vc-inline-select select {
  padding: 8px 10px; border-radius: 8px; border: 1px solid var(--color-border);
  background: var(--color-bg); color: var(--color-text); font-size: 14px; font-family: inherit;
}
.vc-image-row { display: flex; gap: 8px; align-items: center; }
.vc-image-row input[type="text"], .vc-image-row > input:first-child { flex: 1; min-width: 0; }
.vc-hidden-file { display: none; }
.vc-file-name { font-size: 12px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vc-product-preview img { max-height: 140px; max-width: 100%; border-radius: 8px; object-fit: contain; background: var(--color-bg); }
.vc-field { display: flex; flex-direction: column; gap: 6px; }
.vc-lb { font-size: 12px; color: var(--color-text-secondary); }
.vc-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.vc-chips button {
  min-height: var(--ctl-h); padding: 0 10px; border-radius: 8px; border: 1px solid var(--color-border);
  background: var(--color-bg); color: var(--color-text); font-size: 13px; cursor: pointer;
}
.vc-chips button.on { border-color: var(--color-primary); color: var(--color-primary); background: var(--color-primary-soft, rgba(90,120,255,.10)); }
.vc-options-row { flex-direction: row; align-items: center; gap: 18px; flex-wrap: wrap; }
.vc-check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--color-text); cursor: pointer; }
.vc-inline-select { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--color-text-secondary); }
.vc-inline-select select { padding: 6px 8px; font-size: 13px; }
.vc-primary {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; width: fit-content;
  min-height: var(--ctl-h); padding: 0 14px; border-radius: 8px; border: 1px solid var(--color-primary);
  background: var(--color-primary); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
  text-decoration: none;
}
.vc-primary:disabled { opacity: .55; cursor: not-allowed; }
.vc-ghost {
  display: inline-flex; align-items: center; gap: 5px; min-height: var(--ctl-h); padding: 0 10px; border-radius: 8px;
  border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text);
  font-size: 13px; cursor: pointer; text-decoration: none;
}
.vc-ghost:disabled { opacity: .5; cursor: not-allowed; }
.vc-small { min-height: var(--ctl-h); padding: 0 8px; font-size: 12px; }
.vc-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: var(--ctl-h); height: var(--ctl-h);
  border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg);
  color: var(--color-text-secondary); cursor: pointer; flex: none;
}
.vc-btn-row { display: flex; gap: 8px; align-items: center; }
.vc-err {
  display: flex; align-items: center; gap: 6px; margin: 0; padding: 10px 12px; border-radius: 8px;
  color: var(--color-danger, #d64545); background: rgba(214,69,69,.08); font-size: 13px;
}
.vc-h { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 14px; font-weight: 600; }
.vc-dur { font-size: 12px; font-weight: 400; color: var(--color-text-secondary); }
.vc-status { padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 500; background: var(--color-bg); color: var(--color-text-secondary); }
.vc-status.is-completed { color: #1f8a5b; background: rgba(31,138,91,.12); }
.vc-status.is-failed { color: #c0392b; background: rgba(192,57,43,.12); }
.vc-status.is-running, .vc-status.is-queued { color: var(--color-primary); background: var(--color-primary-soft, rgba(90,120,255,.12)); }
.vc-segs { margin: 0; padding: 0 0 0 20px; display: flex; flex-direction: column; gap: 8px; }
.vc-segs li { display: grid; grid-template-columns: 42px 1fr 36px; gap: 8px; align-items: start; font-size: 14px; line-height: 1.5; }
.vc-role {
  display: inline-flex; align-items: center; justify-content: center; padding: 1px 6px; border-radius: 6px;
  font-size: 12px; color: var(--color-primary); background: var(--color-primary-soft, rgba(90,120,255,.10)); white-space: nowrap;
}
.vc-sec { text-align: right; font-size: 12px; color: var(--color-text-secondary); }
.vc-gate { display: flex; flex-wrap: wrap; gap: 8px; }
.vc-progress-box { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 8px; background: var(--color-bg); border: 1px solid var(--color-border); }
.vc-progress-head { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; color: var(--color-text); }
.vc-progress-track { height: 6px; border-radius: 999px; background: var(--color-bg-secondary); overflow: hidden; }
.vc-progress-bar { height: 100%; border-radius: 999px; background: var(--color-primary); transition: width .3s ease; }
.vc-progress-actions { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.vc-muted { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--color-text-secondary); }
.vc-alert { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 8px; background: rgba(192,57,43,.08); color: #c0392b; font-size: 13px; }
.vc-alert.is-warn { background: rgba(190,130,20,.10); color: #9a6a0a; }
.vc-alert > div { flex: 1; min-width: 0; }
.vc-alert p { margin: 4px 0 0; white-space: pre-wrap; word-break: break-word; line-height: 1.5; }
.vc-section-title { font-size: 13px; font-weight: 600; color: var(--color-text); margin-top: 4px; }
.vc-shot-list { display: flex; flex-direction: column; gap: 10px; }
.vc-shot {
  display: grid; grid-template-columns: 108px minmax(0, 1fr) auto; gap: 12px; align-items: start;
  padding: 10px; border-radius: 10px; background: var(--color-bg); border: 1px solid var(--color-border);
}
.vc-shot.is-failed { border-color: rgba(192,57,43,.45); }
.vc-shot-preview { width: 108px; aspect-ratio: 9 / 16; border-radius: 8px; overflow: hidden; background: var(--color-bg-secondary); display: flex; align-items: center; justify-content: center; }
.vc-shot-preview img, .vc-shot-preview video { width: 100%; height: 100%; object-fit: cover; display: block; }
.vc-shot-empty { color: var(--color-text-secondary); opacity: .75; }
.vc-shot-body { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.vc-shot-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.vc-shot-index { font-size: 12px; color: var(--color-text-secondary); }
.vc-shot-state { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: var(--color-text-secondary); }
.vc-shot-state.is-ready { color: #1f8a5b; }
.vc-shot-state.is-failed { color: #c0392b; }
.vc-shot-state.is-generating { color: var(--color-primary); }
.vc-shot-text { margin: 0; font-size: 13px; line-height: 1.55; color: var(--color-text); word-break: break-word; }
.vc-shot-meta { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--color-text-secondary); }
.vc-shot-error, .vc-shot-warn { margin: 0; font-size: 12px; line-height: 1.45; word-break: break-word; }
.vc-shot-error { color: #c0392b; }
.vc-shot-warn { color: #9a6a0a; }
.vc-variants { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.vc-variant {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 6px; border-radius: 6px;
  border: 1px solid var(--color-border); background: var(--color-bg-secondary); color: var(--color-text-secondary);
  font-size: 11px; cursor: pointer;
}
.vc-variant img { width: 22px; height: 22px; object-fit: cover; border-radius: 3px; }
.vc-variant.on { border-color: var(--color-primary); color: var(--color-primary); }
.vc-variant:disabled { opacity: .55; cursor: not-allowed; }
.vc-shot-actions { display: flex; align-items: center; }
.vc-warnings { list-style: none; margin: 0; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px; border-radius: 8px; background: rgba(190,130,20,.08); color: #9a6a0a; font-size: 12px; }
.vc-warnings li { display: flex; align-items: flex-start; gap: 5px; line-height: 1.45; word-break: break-word; }
.vc-final { display: flex; flex-direction: column; gap: 8px; padding-top: 6px; border-top: 1px solid var(--color-border); }
.vc-final-video { width: 100%; max-height: 520px; border-radius: 10px; background: #000; object-fit: contain; }
.vc-final-meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--color-text-secondary); }
.vc-final-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.vc-copy { display: flex; flex-direction: column; gap: 5px; padding-top: 6px; border-top: 1px solid var(--color-border); }
.vc-h2 { display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 600; }
.vc-mini { display: inline-flex; align-items: center; gap: 4px; min-height: var(--ctl-h); padding: 0 8px; border-radius: 6px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text-secondary); font-size: 12px; cursor: pointer; }
.vc-title { font-size: 14px; font-weight: 600; word-break: break-word; }
.vc-desc { font-size: 13px; line-height: 1.55; color: var(--color-text-secondary); word-break: break-word; }
.vc-tags { font-size: 12px; color: var(--color-primary); word-break: break-word; }
.spin { animation: vc-spin 1s linear infinite; }
@keyframes vc-spin { to { transform: rotate(360deg); } }
@media (max-width: 720px) {
  .vc-grid { grid-template-columns: 1fr; }
  .vc-shot { grid-template-columns: 84px minmax(0, 1fr); }
  .vc-shot-preview { width: 84px; }
  .vc-shot-actions { grid-column: 1 / -1; justify-content: flex-end; }
  .vc-segs li { grid-template-columns: 42px 1fr; }
  .vc-sec { grid-column: 2; text-align: left; }
}
</style>
