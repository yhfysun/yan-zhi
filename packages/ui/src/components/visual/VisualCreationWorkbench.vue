<!--
  视觉创作工作台（商品详情页 / 主图 / 海报）。
  两栏结构：左「样板与事实 + 模块编排」，右「画布与交付 + 资产库」；
  筛选固定顶部、列表独立滚动；生成前必须确认 VisualPlan 闸门。
-->
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import type { VisualAsset, VisualModule, VisualPlan, VisualProject, VisualTemplate, VisualTarget, VisualDelivery } from '@yan-zhi/shared';
import { visualStudioApi, type VisualCapabilities, type VisualPlanResult } from '../../api/visual-studio';
import SplitPane from '../common/SplitPane.vue';

const props = defineProps<{ projectId?: string }>();
const emit = defineEmits<{ create: [] }>();

const templates = ref<VisualTemplate[]>([]);
const projects = ref<VisualProject[]>([]);
const brandKits = ref<Array<{ projectId: string; brandName: string; revision: number }>>([]);
const capabilities = ref<VisualCapabilities | null>(null);
const comfyui = ref<{ status: string; detail: string } | null>(null);
const currentProject = ref<VisualProject | null>(null);
const plan = ref<VisualPlan | null>(null);
const planResult = ref<VisualPlanResult | null>(null);
const planStatus = ref<'draft' | 'confirmed' | null>(null);
const assets = ref<VisualAsset[]>([]);
const imageUrls = reactive<Record<string, string>>({});
const pageUrls = ref<string[]>([]);
const longUrl = ref('');
const canvasTab = ref<'pages' | 'long' | 'assets'>('pages');
const selectedTemplateId = ref('');
const templateFilter = ref('');
const target = ref<VisualTarget>('detail-page');
const delivery = ref<VisualDelivery>('both');
const productName = ref('');
const sellingPointsText = ref('');
const sourceImagePath = ref('');
const brandKitProjectId = ref('');
const busy = ref(false);
const error = ref('');
const notice = ref('');
const regionTargetId = ref('');
const newModuleType = ref<VisualModule['type']>('feature');
const regionPrompt = ref('');
const regionRightsConfirmed = ref(false);
const videoHandoff = ref<{ product: any; motionMode: string; reason?: string } | null>(null);
const sourceFileInput = ref<HTMLInputElement | null>(null);

const filteredTemplates = computed(() => {
  const q = templateFilter.value.trim().toLowerCase();
  return q ? templates.value.filter((t) => `${t.name} ${t.style} ${t.summary}`.toLowerCase().includes(q)) : templates.value;
});
const selectedTemplate = computed(() => templates.value.find((t) => t.id === selectedTemplateId.value) || null);
const estimatedImageCalls = computed(() => (planResult.value?.calls || []).filter((c) => c.tool !== 'layout-only').length);
const selectedAsset = computed(() => assets.value.find((a) => a.id === regionTargetId.value) || null);
const sourceImageUrl = computed(() => {
  const asset = assets.value.find((a) => a.filePath && a.filePath === sourceImagePath.value && imageUrls[a.id]);
  return asset ? imageUrls[asset.id] : '';
});

const MODULE_TYPE_OPTIONS: Array<{ value: VisualModule['type']; label: string }> = [
  { value: 'hero', label: '首屏定调' },
  { value: 'pain', label: '痛点 / 场景' },
  { value: 'feature', label: '核心卖点' },
  { value: 'scenario', label: '使用场景' },
  { value: 'step', label: '使用步骤' },
  { value: 'spec', label: '参数规格' },
  { value: 'proof', label: '对比 / 证明' },
  { value: 'compare', label: '对比' },
  { value: 'brand', label: '品牌 / 信任' },
  { value: 'cta', label: '行动引导' },
];

async function loadAssetsPreview(list: VisualAsset[]) {
  for (const asset of list) {
    if (!asset.filePath || asset.status === 'failed' || imageUrls[asset.id]) continue;
    try {
      imageUrls[asset.id] = await visualStudioApi.assetDataUrl(currentProject.value!.id, asset.id);
    } catch { /* 预览失败保留真实错误，不显示占位图 */ }
  }
}

function syncPreviews(list: VisualAsset[]) {
  const exports = list.filter((a) => a.kind === 'export' && a.filePath && imageUrls[a.id]);
  const nameOf = (a: VisualAsset) => String(a.name || '');
  pageUrls.value = exports.filter((a) => nameOf(a).startsWith('逐页-')).map((a) => imageUrls[a.id]);
  longUrl.value = exports.find((a) => nameOf(a).includes('长图'))?.id
    ? imageUrls[exports.find((a) => nameOf(a).includes('长图'))!.id]
    : '';
  if (!pageUrls.value.length && !longUrl.value) pageUrls.value = exports.map((a) => imageUrls[a.id]);
}

async function loadAll() {
  busy.value = true;
  error.value = '';
  try {
    const [cap, tpls, projs, kits] = await Promise.all([
      visualStudioApi.capabilities(),
      visualStudioApi.templates(),
      visualStudioApi.projects(),
      visualStudioApi.brandKits().catch(() => []),
    ]);
    capabilities.value = cap.capabilities;
    comfyui.value = cap.comfyui;
    templates.value = tpls;
    projects.value = projs;
    brandKits.value = kits;
    if (tpls.length && !selectedTemplateId.value) selectedTemplateId.value = tpls[0].id;
    const targetId = props.projectId || projs[0]?.id;
    if (targetId) await selectProject(targetId);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载视觉项目失败';
  } finally {
    busy.value = false;
  }
}

function selectTemplate(id: string) {
  const tpl = templates.value.find((t) => t.id === id);
  if (!tpl) return;
  selectedTemplateId.value = id;
  target.value = tpl.target;
  plan.value = null;
  planResult.value = null;
  planStatus.value = null;
}

async function selectProject(id: string) {
  busy.value = true;
  error.value = '';
  videoHandoff.value = null;
  try {
    const detail = await visualStudioApi.getProject(id);
    currentProject.value = detail.project;
    plan.value = detail.plan;
    planStatus.value = detail.planStatus;
    assets.value = detail.assets;
    productName.value = detail.project.brief.productName || '';
    sellingPointsText.value = (detail.project.brief.sellingPoints || []).join('\n');
    sourceImagePath.value = detail.project.brief.sourceImagePath || '';
    brandKitProjectId.value = detail.project.brandKitProjectId || '';
    if (detail.project.templateId) selectedTemplateId.value = detail.project.templateId;
    if (detail.plan) {
      target.value = detail.plan.target;
      delivery.value = detail.plan.delivery;
      planResult.value = {
        plan: detail.plan,
        calls: detail.calls || [],
        warnings: detail.plan.warnings,
        capabilities: capabilities.value || { hasImageModel: false, supportsImageToImage: false },
      };
    } else {
      planResult.value = null;
    }
    await loadAssetsPreview(detail.assets);
    syncPreviews(detail.assets);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取视觉项目失败';
  } finally {
    busy.value = false;
  }
}

async function uploadSourceImage(event: Event) {
  const file = ((event.target as HTMLInputElement).files || [])[0];
  if (!file || !currentProject.value) return;
  const filePath = String((file as any).path || '').trim();
  if (!filePath) {
    error.value = '请在桌面端选择本地图片（浏览器无法读取绝对路径）';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await visualStudioApi.addAsset(currentProject.value.id, { filePath, name: file.name });
    await selectProject(currentProject.value.id);
    notice.value = '商品图已归档到项目并绑定模块';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传商品图失败';
  } finally {
    busy.value = false;
    if (sourceFileInput.value) sourceFileInput.value.value = '';
  }
}

async function compilePlan() {
  if (!currentProject.value) {
    error.value = '请先新建或选择视觉项目';
    return;
  }
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    await visualStudioApi.updateProject(currentProject.value.id, {
      brief: {
        productName: productName.value.trim(),
        sellingPoints: sellingPointsText.value.split('\n').map((s) => s.trim()).filter(Boolean),
        sourceImagePath: sourceImagePath.value.trim() || undefined,
      },
      brandKitProjectId: brandKitProjectId.value || undefined,
    });
    const result = await visualStudioApi.compilePlan(currentProject.value.id, {
      templateId: selectedTemplateId.value,
      modules: plan.value?.modules,
      target: target.value,
      delivery: delivery.value,
      sourceImagePath: sourceImagePath.value.trim() || undefined,
      brandKitProjectId: brandKitProjectId.value || undefined,
    });
    planResult.value = result;
    plan.value = result.plan;
    planStatus.value = 'draft';
    notice.value = `方案已生成：${result.plan.modules.length} 个模块，预计调用生图 ${estimatedImageCalls.value} 次`;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '编译方案失败';
  } finally {
    busy.value = false;
  }
}

async function confirmPlan() {
  if (!currentProject.value || !plan.value) return;
  busy.value = true;
  error.value = '';
  try {
    await visualStudioApi.confirmPlan(currentProject.value.id, plan.value.id);
    planStatus.value = 'confirmed';
    notice.value = '方案已确认，可执行生成';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '确认方案失败';
  } finally {
    busy.value = false;
  }
}

async function runGenerate(onlyModuleIds?: string[]) {
  if (!currentProject.value || !plan.value) return;
  if (planStatus.value !== 'confirmed') {
    error.value = '请先确认方案再执行生成或局部重试';
    return;
  }
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const result = await visualStudioApi.generate(currentProject.value.id, { planId: plan.value.id, onlyModuleIds });
    assets.value = result.assets;
    await loadAssetsPreview(result.assets);
    syncPreviews(result.assets);
    if (result.errors.length) {
      error.value = result.errors.map((x) => `${x.moduleId}: ${x.message}`).join('；');
    } else {
      notice.value = `生成完成：${result.pageFiles.length} 张逐页图${result.longFile ? ' + 1 张长图' : ''}`;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '生成失败';
  } finally {
    busy.value = false;
  }
}

function addModule(type: VisualModule['type']) {
  if (!plan.value) return;
  const tpl = selectedTemplate.value?.modules.find((m) => m.type === type);
  const id = `${type}_${Date.now().toString(36)}`;
  plan.value.modules.push({
    id,
    type,
    order: plan.value.modules.length,
    title: tpl?.title || '',
    body: tpl?.body || '',
    layoutSpec: { ...(tpl?.layoutSpec || {}) },
    assetSlots: [{ id: `${id}-image`, role: 'module-image' }],
    renderMode: tpl?.renderMode || 'image-plus-layout',
  });
  planStatus.value = 'draft';
}

function removeModule(id: string) {
  if (!plan.value || plan.value.modules.length <= 1) return;
  plan.value.modules = plan.value.modules.filter((m) => m.id !== id).map((m, i) => ({ ...m, order: i }));
  planStatus.value = 'draft';
}

function moveModule(index: number, delta: number) {
  if (!plan.value) return;
  const next = index + delta;
  if (next < 0 || next >= plan.value.modules.length) return;
  const list = [...plan.value.modules];
  const [item] = list.splice(index, 1);
  list.splice(next, 0, item);
  plan.value.modules = list.map((m, i) => ({ ...m, order: i }));
  planStatus.value = 'draft';
}

async function setAsset(id: string, action: 'select' | 'reject') {
  if (!currentProject.value) return;
  try {
    await visualStudioApi.setAssetStatus(currentProject.value.id, id, action);
    await selectProject(currentProject.value.id);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '更新选版失败';
  }
}

async function runRegionEdit() {
  if (!currentProject.value || !selectedAsset.value) return;
  if (!regionRightsConfirmed.value) {
    error.value = '局部改稿前需确认你拥有处理该素材的权利';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await visualStudioApi.regionEdit(currentProject.value.id, {
      assetId: selectedAsset.value.id,
      prompt: regionPrompt.value.trim(),
      rightsConfirmed: true,
    });
    regionPrompt.value = '';
    await selectProject(currentProject.value.id);
    notice.value = '局部改稿已生成新版本，原图未覆盖';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '局部改稿失败';
  } finally {
    busy.value = false;
  }
}

async function exportPptx() {
  if (!currentProject.value) return;
  busy.value = true;
  error.value = '';
  try {
    await visualStudioApi.exportPptx(currentProject.value.id);
    await selectProject(currentProject.value.id);
    notice.value = '可编辑 PPT 已导出并登记';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '导出 PPT 失败';
  } finally {
    busy.value = false;
  }
}

async function handoffVideo() {
  if (!currentProject.value) return;
  try {
    videoHandoff.value = await visualStudioApi.videoHandoff(
      currentProject.value.id,
      comfyui.value?.status === 'ready',
    );
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取视频交接参数失败';
  }
}

watch(() => props.projectId, (id) => { if (id && id !== currentProject.value?.id) void selectProject(id); });
onMounted(() => { void loadAll(); });
</script>

<template>
  <div class="vcw">
    <header class="vcw-toolbar">
      <select
        class="vcw-project-select"
        :value="currentProject?.id || ''"
        aria-label="切换视觉项目"
        @change="selectProject(($event.target as HTMLSelectElement).value)"
      >
        <option value="">选择项目…</option>
        <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <span class="vcw-cap" :class="{ 'is-off': !capabilities?.hasImageModel }">
        {{ capabilities?.hasImageModel ? capabilities.model || capabilities.engine || '本机生图可用' : '无可用生图模型（仅版式导出）' }}
      </span>
      <span class="vcw-spacer"></span>
      <button type="button" class="vcw-btn" @click="emit('create')">新建项目</button>
      <button type="button" class="vcw-btn" :disabled="!currentProject || busy" @click="exportPptx">导出 PPT</button>
      <button type="button" class="vcw-btn" :disabled="!currentProject" @click="handoffVideo">送入视频</button>
    </header>

    <div v-if="error" class="vcw-banner is-error" role="alert">{{ error }}</div>
    <div v-if="notice" class="vcw-banner" role="status">{{ notice }}</div>

    <SplitPane
      class="vcw-grid"
      storage-key="visual-workbench"
      :default-size="360"
      :min="280"
      :max="560"
      collapsible
      aria-label="调整样板与画布宽度"
    >
      <template #first>
      <!-- ① 样板与事实 + 模块编排 -->
      <section class="vcw-pane">
        <div class="vcw-pane-head">
          <strong>样板与编排</strong>
          <input v-model="templateFilter" class="vcw-filter" placeholder="筛选样板" aria-label="筛选样板" />
        </div>
        <div class="vcw-scroll">
          <div class="vcw-tpl-grid">
            <button
              v-for="tpl in filteredTemplates"
              :key="tpl.id"
              type="button"
              class="vcw-tpl"
              :class="{ 'is-active': selectedTemplateId === tpl.id }"
              @click="selectTemplate(tpl.id)"
            >
              <img :src="tpl.thumbnail" :alt="tpl.name" />
              <span class="vcw-tpl-copy">
                <strong>{{ tpl.name }}</strong>
                <small>{{ tpl.canvas.width }}×{{ tpl.canvas.height }} · {{ tpl.modules.length }} 模块</small>
                <small class="vcw-license">{{ tpl.license }}</small>
              </span>
            </button>
            <p v-if="!filteredTemplates.length" class="vcw-empty">没有匹配的样板</p>
          </div>

          <div class="vcw-card">
            <h3>商品事实</h3>
            <div class="vcw-upload">
              <img v-if="sourceImageUrl" :src="sourceImageUrl" alt="商品图" />
              <span v-else class="vcw-upload-mark">商品图</span>
              <button type="button" class="vcw-btn sm" :disabled="!currentProject || busy" @click="sourceFileInput?.click()">
                {{ sourceImagePath ? '更换商品图' : '上传商品图' }}
              </button>
              <input ref="sourceFileInput" type="file" accept="image/*" hidden @change="uploadSourceImage" />
            </div>
            <label class="vcw-field"><span>商品名</span><input v-model="productName" placeholder="已确认的商品名" /></label>
            <label class="vcw-field">
              <span>已确认卖点（每行一条，未填事实留空）</span>
              <textarea v-model="sellingPointsText" rows="3" placeholder="不自动编造"></textarea>
            </label>
            <label class="vcw-field">
              <span>BrandKit（可选）</span>
              <select v-model="brandKitProjectId">
                <option value="">不关联品牌包</option>
                <option v-for="kit in brandKits" :key="kit.projectId" :value="kit.projectId">{{ kit.brandName || kit.projectId }} · v{{ kit.revision }}</option>
              </select>
            </label>
            <div class="vcw-row">
              <select v-model="target" aria-label="交付类型">
                <option value="detail-page">详情页</option>
                <option value="hero-image">主图</option>
                <option value="poster">海报</option>
                <option value="social-set">社媒套图</option>
              </select>
              <select v-model="delivery" aria-label="交付形式">
                <option value="both">逐页 + 长图</option>
                <option value="pages">逐页</option>
                <option value="long-image">长图</option>
              </select>
              <button type="button" class="vcw-btn sm" :disabled="busy || !currentProject" @click="compilePlan">生成方案</button>
            </div>
          </div>

          <div class="vcw-card">
            <h3>模块编排</h3>
            <div v-if="!plan" class="vcw-empty">选择样板并点「生成方案」，先审阅再执行</div>
            <div v-for="(m, idx) in plan?.modules || []" :key="m.id" class="vcw-module">
              <div class="vcw-module-head">
                <strong>{{ idx + 1 }}. {{ MODULE_TYPE_OPTIONS.find((o) => o.value === m.type)?.label || m.type }}</strong>
                <div class="vcw-row">
                  <button type="button" @click="moveModule(idx, -1)" :disabled="idx === 0" aria-label="上移">↑</button>
                  <button type="button" @click="moveModule(idx, 1)" :disabled="idx === (plan?.modules.length || 1) - 1" aria-label="下移">↓</button>
                  <button type="button" @click="removeModule(m.id)" :disabled="(plan?.modules.length || 1) <= 1" aria-label="删除模块">×</button>
                </div>
              </div>
              <input v-model="m.title" placeholder="标题" />
              <textarea v-model="m.body" rows="2" placeholder="正文（未填事实留空）" />
              <input v-model="m.extraNote" placeholder="补充要求（可选）" />
            </div>
            <div class="vcw-row vcw-add">
              <select v-model="newModuleType" aria-label="新增模块类型">
                <option v-for="o in MODULE_TYPE_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
              <button type="button" class="vcw-btn sm" :disabled="!plan" @click="addModule(newModuleType)">新增模块</button>
            </div>
          </div>
        </div>
      </section>

      </template>
      <template #second>
      <!-- ② 画布与交付 -->
      <section class="vcw-pane">
        <div class="vcw-pane-head">
          <strong>画布与交付</strong>
          <span class="vcw-spacer"></span>
          <span v-if="plan" class="vcw-status" :class="`is-${planStatus}`">{{ planStatus === 'confirmed' ? '已确认' : '待确认' }}</span>
        </div>
        <div class="vcw-subtabs" role="tablist" aria-label="交付视图">
          <button type="button" role="tab" :aria-selected="canvasTab === 'pages'" :class="{ 'is-active': canvasTab === 'pages' }" @click="canvasTab = 'pages'">逐页</button>
          <button type="button" role="tab" :aria-selected="canvasTab === 'long'" :class="{ 'is-active': canvasTab === 'long' }" @click="canvasTab = 'long'">长图</button>
          <button type="button" role="tab" :aria-selected="canvasTab === 'assets'" :class="{ 'is-active': canvasTab === 'assets' }" @click="canvasTab = 'assets'">资产库</button>
        </div>
        <div class="vcw-scroll">
          <template v-if="canvasTab === 'assets'">
            <div v-if="videoHandoff" class="vcw-card vcw-handoff">
              交接参数：{{ videoHandoff.product.name }} · 运动模式 {{ videoHandoff.motionMode }}
              <small v-if="videoHandoff.reason">{{ videoHandoff.reason }}</small>
            </div>
            <div v-for="a in assets" :key="a.id" class="vcw-asset" :class="{ 'is-selected': a.status === 'selected', 'is-failed': a.status === 'failed' }">
              <img v-if="imageUrls[a.id]" :src="imageUrls[a.id]" :alt="a.name || a.id" />
              <div class="vcw-asset-copy">
                <strong>{{ a.name || a.id }} <small>{{ a.status }}</small></strong>
                <small>{{ a.kind }} / {{ a.role }} / {{ a.operation }} · 父版本 {{ a.parentAssetIds.join(',') || '无' }}</small>
                <small>模型 {{ a.model || '—' }} · 引擎 {{ a.engine || '—' }} · 来源 {{ a.sourceLicense || '本项目生成' }}</small>
                <small v-if="a.error" class="vcw-err">{{ a.error }}</small>
                <div class="vcw-row">
                  <button type="button" @click="setAsset(a.id, 'select')" :disabled="a.status === 'failed'">选为交付</button>
                  <button type="button" @click="setAsset(a.id, 'reject')" :disabled="a.status === 'failed'">拒绝</button>
                  <button type="button" @click="runGenerate([String(a.params?.moduleId || '')])" v-if="a.params?.moduleId" :disabled="planStatus !== 'confirmed'">仅重试本模块</button>
                  <button type="button" @click="regionTargetId = a.id" v-if="a.status !== 'failed'">局部改稿</button>
                </div>
              </div>
            </div>
            <p v-if="!assets.length" class="vcw-empty">还没有资产</p>
            <div v-if="selectedAsset" class="vcw-card vcw-region">
              <strong>局部改稿 · {{ selectedAsset.name || selectedAsset.id }}</strong>
              <input v-model="regionPrompt" placeholder="一句话修改要求" />
              <label class="vcw-check"><input v-model="regionRightsConfirmed" type="checkbox" />我确认拥有处理该素材的权利</label>
              <button type="button" class="vcw-btn sm" :disabled="busy || !regionPrompt.trim()" @click="runRegionEdit">生成新版本（不覆盖原图）</button>
            </div>
          </template>

          <template v-else>
            <div v-if="plan" class="vcw-card vcw-gate">
              <div class="vcw-gate-meta">
                <span>{{ plan.modules.length }} 模块 · {{ plan.canvas.width }}×{{ plan.canvas.height }}</span>
                <span>预计生图 {{ estimatedImageCalls }} 次 · 交付 {{ delivery === 'both' ? '逐页 + 长图' : delivery }}</span>
              </div>
              <div v-if="plan.warnings.length" class="vcw-warnings">
                <div v-for="(w, i) in plan.warnings" :key="i" class="vcw-warn" :class="`is-${w.severity}`">[{{ w.code }}] {{ w.message }}</div>
              </div>
              <div class="vcw-row">
                <button type="button" class="vcw-btn sm" :disabled="busy || planStatus === 'confirmed'" @click="confirmPlan">确认方案</button>
                <button type="button" class="vcw-btn sm is-primary" :disabled="busy || planStatus !== 'confirmed'" @click="runGenerate()">执行生成</button>
              </div>
            </div>
            <div v-if="canvasTab === 'long' && longUrl" class="vcw-preview"><img :src="longUrl" alt="长图成品" /></div>
            <div v-else-if="canvasTab === 'pages' && pageUrls.length" class="vcw-preview-list">
              <img v-for="(url, i) in pageUrls" :key="i" :src="url" :alt="`逐页成品 ${i + 1}`" />
            </div>
            <p v-else class="vcw-empty">{{ plan ? '确认方案并执行生成后，这里显示真实成品预览' : '尚未生成方案' }}</p>
          </template>
        </div>
      </section>
      </template>
    </SplitPane>
  </div>
</template>

<style scoped>
.vcw { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--color-text); }
.vcw-toolbar { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-4); border-bottom: 1px solid var(--color-border); background: var(--color-surface); flex: 0 0 auto; }
.vcw-project-select { min-width: 180px; max-width: 280px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); padding: 6px 9px; font-size: var(--font-size-sm); }
.vcw-cap { font-size: var(--font-size-xs); color: var(--color-text-secondary); white-space: nowrap; }
.vcw-cap.is-off { color: var(--color-text-tertiary); }
.vcw-spacer { flex: 1 1 auto; }
.vcw-btn { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text); padding: 6px 10px; font-size: var(--font-size-sm); cursor: pointer; white-space: nowrap; }
.vcw-btn.sm { padding: 4px 8px; font-size: var(--font-size-xs); }
.vcw-btn.is-primary { background: var(--color-primary); color: var(--viz-on-solid); border-color: var(--color-primary); }
.vcw-btn:disabled, button:disabled { opacity: .5; cursor: not-allowed; }
.vcw-banner { flex: 0 0 auto; padding: 6px var(--space-4); font-size: var(--font-size-sm); border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.vcw-banner.is-error { font-weight: 600; }
.vcw-grid { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.vcw-pane { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--color-border); }
.vcw-pane:last-child { border-right: 0; }
.vcw-pane-head, .vcw-subtabs { display: flex; align-items: center; gap: var(--space-2); flex: 0 0 auto; padding: var(--space-2) var(--space-4); border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.vcw-pane-head strong { font-size: var(--font-size-sm); }
.vcw-filter { margin-left: auto; width: 140px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); padding: 4px 8px; font-size: var(--font-size-xs); }
.vcw-subtabs button { border: 0; background: transparent; color: var(--color-text-secondary); padding: 4px 10px; font-size: var(--font-size-sm); cursor: pointer; border-bottom: 2px solid transparent; }
.vcw-subtabs button.is-active { color: var(--color-primary); border-bottom-color: var(--color-primary); font-weight: 600; }
.vcw-status { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.vcw-status.is-confirmed { color: var(--color-primary); }
.vcw-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.vcw-tpl-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.vcw-tpl { display: flex; gap: 8px; text-align: left; padding: 6px; cursor: pointer; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text); }
.vcw-tpl.is-active { border-color: var(--color-primary); }
.vcw-tpl img { width: 88px; height: 66px; object-fit: cover; border-radius: var(--radius-sm); flex: 0 0 auto; }
.vcw-tpl-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.vcw-tpl-copy strong { font-size: var(--font-size-xs); }
.vcw-tpl-copy small, .vcw-license, .vcw-asset-copy small, .vcw-gate-meta span { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.vcw-card, .vcw-module, .vcw-asset, .vcw-region, .vcw-gate { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); }
.vcw-card h3 { margin: 0; font-size: var(--font-size-sm); }
.vcw-field { display: flex; flex-direction: column; gap: 4px; }
.vcw-field span { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.vcw-field textarea { resize: vertical; }
.vcw-field input, .vcw-field textarea, .vcw-field select, .vcw-filter, .vcw-module input, .vcw-module textarea,
.vcw-region input, .vcw-row select {
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-bg); color: var(--color-text); padding: 5px 8px; font-size: var(--font-size-sm);
}
.vcw-upload { display: flex; align-items: center; gap: 10px; }
.vcw-upload img, .vcw-upload-mark { width: 52px; height: 52px; object-fit: cover; border-radius: var(--radius-sm); border: 1px solid var(--color-border); display: grid; place-items: center; font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.vcw-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.vcw-row button, .vcw-module-head button, .vcw-asset-copy button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text); padding: 3px 7px; font-size: var(--font-size-xs); cursor: pointer; }
.vcw-module-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: var(--font-size-sm); }
.vcw-asset { flex-direction: row; }
.vcw-asset img { width: 64px; height: 64px; object-fit: cover; border-radius: var(--radius-sm); flex: 0 0 auto; }
.vcw-asset-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 auto; }
.vcw-asset.is-selected { border-color: var(--color-primary); }
.vcw-asset.is-failed, .vcw-err { color: var(--color-text-tertiary); }
.vcw-gate-meta { display: flex; flex-direction: column; gap: 2px; }
.vcw-warn { font-size: var(--font-size-xs); padding: 3px 6px; border-radius: var(--radius-sm); background: var(--color-bg); }
.vcw-warn.is-blocking { font-weight: 600; }
.vcw-preview-list, .vcw-preview { display: flex; flex-direction: column; gap: 8px; }
.vcw-preview-list img, .vcw-preview img { width: 100%; border: 1px solid var(--color-border); border-radius: var(--radius-sm); }
.vcw-empty { font-size: var(--font-size-xs); color: var(--color-text-tertiary); padding: var(--space-2) 0; }
.vcw-check { display: flex; align-items: center; gap: 6px; font-size: var(--font-size-xs); }
</style>
