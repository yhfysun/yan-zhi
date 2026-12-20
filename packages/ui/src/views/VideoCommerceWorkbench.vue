<script setup lang="ts">
/**
 * 带货视频工作台（2026-12-19，融入 ClipForge）。
 *
 * 三步流水线（对齐 C1/C2/C3/C10）：
 *  ① 商品输入（名称/图/卖点 + 带货形式 + 免费/AI 档 + 比例）
 *  ② 脚本闸门（生成脚本 → 用户确认后才进入出片，确认前不扣费）
 *  ③ 成片（免费快剪 / AI 成片 + 配套标题/话题/文案一键复制）
 *
 * ★ 复用后端 /api/plugin/video-commerce-pipeline/*；渲染出片交 clip_project 工具/剪辑工作台。
 */
import { computed, ref } from 'vue';
import { api } from '../api/client';
import PageFrame from '../components/common/PageFrame.vue';
import { Sparkles, RefreshCw, Copy, Wand2, Video } from 'lucide-vue-next';

const PLUGIN = '/api/plugin/video-commerce-pipeline';

// ① 商品输入
const productName = ref('');
const productImageUrl = ref('');
const productCategory = ref('');
const sellingPoints = ref('');
const sellingMode = ref<'smart_recommend' | 'talking_head' | 'scenario_drama' | 'image_text_mix'>('smart_recommend');
const composeTier = ref<'free' | 'ai'>('free');
const aspectRatio = ref<'9:16' | '1:1' | '16:9'>('9:16');

const MODES: Array<{ v: 'smart_recommend' | 'talking_head' | 'scenario_drama' | 'image_text_mix'; label: string; hint: string }> = [
  { v: 'smart_recommend', label: '智能推荐', hint: '突出商品主体，适合标品' },
  { v: 'talking_head', label: '真人口播', hint: '人设讲解，信任感强' },
  { v: 'scenario_drama', label: '情景短剧', hint: '剧情植入，适合种草' },
  { v: 'image_text_mix', label: '图文混剪', hint: '图片轮播+文字，最快' },
];
const TIERS = [
  { v: 'free', label: '免费快剪', hint: '真实素材混剪 + 免费配音，约 2 分钟，0 元' },
  { v: 'ai', label: 'AI 成片', hint: '模型生成画面，按秒计费（走你的模型池）' },
];

// ② 脚本闸门
const script = ref<any>(null);
const scriptLoading = ref(false);
const confirmed = ref(false);
const step = ref<1 | 2 | 3>(1);

// ③ 成片 + 文案
const composeLoading = ref(false);
const composeResult = ref<any>(null);
const copywriting = ref<{ title: string; tags: string[]; description: string } | null>(null);
const err = ref('');

const product = computed(() => ({
  name: productName.value.trim(),
  imageUrl: productImageUrl.value.trim() || undefined,
  category: productCategory.value.trim() || undefined,
  sellingPoints: sellingPoints.value.trim() || undefined,
}));

async function genScript() {
  err.value = '';
  if (!product.value.name) { err.value = '请先填商品名称'; return; }
  scriptLoading.value = true;
  confirmed.value = false;
  composeResult.value = null;
  copywriting.value = null;
  step.value = 2;
  const r = await api.post(`${PLUGIN}/script`, {
    product: product.value,
    config: { sellingMode: sellingMode.value, composeTier: composeTier.value, aspectRatio: aspectRatio.value },
  });
  scriptLoading.value = false;
  if ('error' in r) { err.value = (r as any).error; return; }
  script.value = (r as any).data;
}

async function regenerate() { await genScript(); }

async function approveScript() {
  confirmed.value = true;
  step.value = 3;
  await runCompose();
}

async function runCompose() {
  if (!script.value) return;
  composeLoading.value = true;
  err.value = '';
  composeResult.value = null;
  const payload = { product: product.value, script: script.value, config: { sellingMode: sellingMode.value, composeTier: composeTier.value, aspectRatio: aspectRatio.value } };
  if (composeTier.value === 'free') {
    const r = await api.post(`${PLUGIN}/compose-free`, payload);
    if ('error' in r) err.value = (r as any).error;
    else composeResult.value = (r as any).data;
  } else {
    // AI 档：先拿画面 prompt 骨架（含商品锁定），交 agent/图像工具落地，再回成片
    const r = await api.post(`${PLUGIN}/compose-ai`, payload);
    if ('error' in r) err.value = (r as any).error;
    else composeResult.value = { ai: true, ...(r as any).data };
  }
  // 配套文案（C10）并行生成
  const cw = await api.post(`${PLUGIN}/copywriting`, payload);
  if (!('error' in cw)) copywriting.value = (cw as any).data;
  composeLoading.value = false;
}

async function copyAll() {
  if (!copywriting.value) return;
  const t = [copywriting.value.title, copywriting.value.description, (copywriting.value.tags || []).join(' ')].join('\n');
  try { await navigator.clipboard.writeText(t); } catch { /* ignore */ }
}

const segTotal = computed(() => script.value?.segments?.reduce((s: number, x: any) => s + (x.durationSec || 0), 0) || 0);
</script>

<template>
  <PageFrame title="带货视频工作台" subtitle="商品图 → 脚本（确认后才出片）→ 成片 + 文案" compact>
    <template #actions>
      <span class="vc-badge">{{ composeTier === 'free' ? '免费快剪 · 0 元' : 'AI 成片 · 按秒计费' }}</span>
    </template>

    <div class="vc-wrap">
      <!-- 步骤条 -->
      <div class="vc-steps">
        <div :class="{ on: step >= 1 }">① 商品输入</div>
        <div :class="{ on: step >= 2 }">② 脚本闸门</div>
        <div :class="{ on: step >= 3 }">③ 成片 & 文案</div>
      </div>

      <!-- ① 商品输入 -->
      <section class="vc-card">
        <div class="vc-grid">
          <label>商品名称<input v-model="productName" placeholder="如：便携手冲咖啡套装" /></label>
          <label>分类<input v-model="productCategory" placeholder="如：饮品 / 家居" /></label>
          <label>商品图 URL<input v-model="productImageUrl" placeholder="首镜锁定商品外观，可留空" /></label>
          <label class="full">核心卖点<textarea v-model="sellingPoints" rows="2" placeholder="可不填，AI 会推断；填了脚本更准" /></label>
        </div>
        <div class="vc-field">
          <span class="vc-lb">带货形式</span>
          <div class="vc-chips">
            <button v-for="m in MODES" :key="m.v" :class="{ on: sellingMode === m.v }" :title="m.hint"
                    @click="sellingMode = m.v">{{ m.label }}</button>
          </div>
        </div>
        <div class="vc-field">
          <span class="vc-lb">出片档位</span>
          <div class="vc-chips">
            <button v-for="t in TIERS" :key="t.v" :class="{ on: composeTier === t.v }" :title="t.hint"
                    @click="composeTier = t.v as any">{{ t.label }}</button>
          </div>
        </div>
        <div class="vc-field">
          <span class="vc-lb">平台比例</span>
          <div class="vc-chips">
            <button :class="{ on: aspectRatio==='9:16' }" @click="aspectRatio='9:16'">9:16 抖音/快手</button>
            <button :class="{ on: aspectRatio==='1:1' }" @click="aspectRatio='1:1'">1:1 小红书</button>
            <button :class="{ on: aspectRatio==='16:9' }" @click="aspectRatio='16:9'">16:9 横屏</button>
          </div>
        </div>
        <button class="vc-primary" :disabled="scriptLoading" @click="genScript">
          <Wand2 :size="16" /> {{ scriptLoading ? '生成脚本中…' : '生成种草脚本' }}
        </button>
      </section>

      <p v-if="err" class="vc-err">{{ err }}</p>

      <!-- ② 脚本闸门 -->
      <section v-if="script" class="vc-card">
        <div class="vc-h">脚本（确认后才进入付费出片）<span class="vc-dur">总时长 ~{{ segTotal }}s</span></div>
        <ol class="vc-segs">
          <li v-for="(s, i) in script.segments" :key="s.id">
            <span class="vc-role">{{ s.role }}</span>
            <span class="vc-text">{{ s.text }}</span>
            <span class="vc-sec">{{ s.durationSec }}s</span>
          </li>
        </ol>
        <div class="vc-gate">
          <button class="vc-primary" @click="approveScript"><Video :size="16" /> 满意，开始成片</button>
          <button class="vc-ghost" :disabled="scriptLoading" @click="regenerate"><RefreshCw :size="14" /> 重写</button>
        </div>
      </section>

      <!-- ③ 成片 -->
      <section v-if="step === 3" class="vc-card">
        <div class="vc-h">成片</div>
        <div v-if="composeLoading" class="vc-loading"><Sparkles class="spin" :size="16" /> {{ composeTier === 'free' ? '免费快剪合成中（下载素材+配音）…' : 'AI 出片中…' }}</div>
        <template v-else-if="composeResult">
          <div v-if="composeResult.ai" class="vc-note">
            已生成 {{ composeResult.prompts?.length || 0 }} 段画面 prompt（含商品本体锁定）。到「剪辑 / 导演模式」由智能体回填画面并渲染成片。
          </div>
          <div v-else class="vc-note">
            免费快剪已产出工程（{{ composeResult.timeline?.length || 0 }} 段，目录 {{ composeResult.projectDir }}）。打开「剪辑模式」即可预览并导出成片。
          </div>
        </template>

        <div v-if="copywriting" class="vc-copy">
          <div class="vc-h2">配套文案（复制即可发）<button class="vc-mini" @click="copyAll"><Copy :size="13" /> 复制</button></div>
          <div class="vc-title">{{ copywriting.title }}</div>
          <div class="vc-desc">{{ copywriting.description }}</div>
          <div class="vc-tags">{{ (copywriting.tags || []).join('  ') }}</div>
        </div>
      </section>
    </div>
  </PageFrame>
</template>

<style scoped>
.vc-wrap { display: flex; flex-direction: column; gap: 14px; max-width: 820px; }
.vc-steps { display: flex; gap: 8px; font-size: 13px; color: var(--color-text-secondary); }
.vc-steps div { padding: 4px 10px; border-radius: 8px; background: var(--color-bg-secondary); opacity: .5; }
.vc-steps div.on { opacity: 1; color: var(--color-text); background: var(--color-primary-soft, rgba(90,120,255,.12)); }
.vc-card { background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 14px; padding: 16px; }
.vc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.vc-grid .full { grid-column: 1 / -1; }
.vc-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--color-text-secondary); }
.vc-grid input, .vc-grid textarea { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); font-size: 14px; font-family: inherit; }
.vc-field { margin-top: 12px; }
.vc-lb { font-size: 13px; color: var(--color-text-secondary); }
.vc-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.vc-chips button { padding: 5px 12px; border-radius: 20px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); cursor: pointer; font-size: 13px; }
.vc-chips button.on { border-color: var(--color-primary, #5a78ff); background: var(--color-primary-soft, rgba(90,120,255,.12)); color: var(--color-primary, #5a78ff); }
.vc-primary { margin-top: 14px; display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: 10px; border: none; background: var(--color-primary, #5a78ff); color: #fff; cursor: pointer; font-size: 14px; }
.vc-primary:disabled { opacity: .6; cursor: not-allowed; }
.vc-ghost { display: inline-flex; align-items: center; gap: 4px; padding: 8px 14px; border-radius: 10px; border: 1px solid var(--color-border); background: transparent; color: var(--color-text); cursor: pointer; }
.vc-err { color: #e5484d; font-size: 13px; }
.vc-h { font-size: 15px; font-weight: 600; margin-bottom: 10px; display: flex; justify-content: space-between; }
.vc-dur, .vc-sec { font-size: 12px; color: var(--color-text-secondary); font-weight: 400; }
.vc-segs { margin: 0; padding-left: 4px; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.vc-segs li { display: flex; gap: 10px; align-items: baseline; }
.vc-role { flex: none; font-size: 12px; padding: 2px 8px; border-radius: 6px; background: var(--color-primary-soft, rgba(90,120,255,.12)); color: var(--color-primary, #5a78ff); }
.vc-text { flex: 1; font-size: 14px; }
.vc-gate { display: flex; gap: 10px; margin-top: 14px; }
.vc-note { font-size: 13px; color: var(--color-text-secondary); line-height: 1.6; }
.vc-loading { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--color-text-secondary); }
.spin { animation: sp 1s linear infinite; }
@keyframes sp { to { transform: rotate(360deg); } }
.vc-copy { margin-top: 16px; border-top: 1px solid var(--color-border); padding-top: 12px; }
.vc-h2 { font-size: 14px; font-weight: 600; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
.vc-mini { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--color-border); background: transparent; color: var(--color-text); cursor: pointer; }
.vc-title { font-weight: 600; font-size: 15px; }
.vc-desc { margin-top: 6px; font-size: 14px; line-height: 1.5; }
.vc-tags { margin-top: 6px; font-size: 13px; color: var(--color-primary, #5a78ff); }
.vc-badge { font-size: 12px; padding: 3px 10px; border-radius: 20px; background: var(--color-bg-secondary); color: var(--color-text-secondary); }
</style>
