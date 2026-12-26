<template>
  <div v-if="readOnly" class="kb-pages kb-pages-readonly">
    <el-empty description="公开知识库为只读共享，仅支持原文查看与问答" :image-size="64" />
  </div>
  <div v-else class="kb-pages">
    <!-- 待审核提案（置顶，写入口只在这里） -->
    <div class="kb-proposals">
      <div class="kb-proposals-head">
        <span class="section-label">待审核提案</span>
        <span class="kb-proposals-count">{{ pendingProposals.length }}</span>
      </div>
      <div class="kb-proposals-body">
        <el-empty v-if="pendingProposals.length === 0" description="编纂提案确认写入后，知识页才会变化" :image-size="40" />
        <div v-for="p in pendingProposals" :key="p.id" class="kb-proposal-item">
          <div class="kb-proposal-info">
            <span class="kb-proposal-kind">{{ PROPOSAL_KIND_LABEL[p.kind] || p.kind }}</span>
            <span class="kb-proposal-summary">{{ summaryOf(p) }}</span>
            <span v-if="errorsOf(p).length" class="kb-proposal-errors">校验未通过：{{ errorsOf(p).join('；') }}</span>
          </div>
          <div class="kb-proposal-actions">
            <el-button size="small" @click="reviewing = p">查看差异</el-button>
            <el-button size="small" type="primary" :loading="actingId === p.id" :disabled="!!errorsOf(p).length" @click="doApprove(p)">批准</el-button>
            <el-button size="small" type="danger" plain :loading="actingId === p.id" @click="doReject(p)">驳回</el-button>
          </div>
        </div>
      </div>
    </div>

    <!-- 知识页树 + 阅读（宽度可拖动，localStorage 记忆） -->
    <div class="kb-pages-main">
      <div class="kb-pages-tree" :style="{ flexBasis: pagesTreeWidth + 'px' }">
        <div class="kb-pages-tree-head"><span class="section-label">知识页</span></div>
        <div class="kb-pages-tree-body">
          <el-empty v-if="pages.length === 0" description="还没有知识页：收录来源 → 整理成提案 → 批准写入" :image-size="50" />
          <div
            v-for="p in pages" :key="p.id"
            class="kb-page-item" :class="{ active: current?.id === p.id }"
            @click="selectPage(p)"
          >
            <span class="kb-page-path">{{ p.path }}</span>
            <span class="kb-page-rev">rev {{ p.current_revision }}</span>
          </div>
        </div>
      </div>
      <KbSplitter v-model="pagesTreeWidth" storage-key="kb.pagesTreeWidth" :min="180" :max="420" />
      <div class="kb-page-reader">
        <el-empty v-if="!current" description="点击左侧页面查看" :image-size="60" />
        <template v-else>
          <div class="kb-page-reader-head">
            <div class="kb-page-reader-head-text">
              <span class="kb-page-reader-title">{{ current.title }}</span>
              <span class="kb-page-reader-path">{{ current.path }} · rev {{ current.current_revision }}</span>
            </div>
            <div v-if="!editing" class="kb-page-reader-actions">
              <el-button size="small" @click="startEdit">编辑</el-button>
            </div>
          </div>
          <!-- 编辑模式：手编走修订记录（手编也是一版历史，不是覆盖） -->
          <div v-if="editing" class="kb-page-edit">
            <el-input v-model="draftTitle" size="small" placeholder="页面标题" />
            <el-input v-model="draftContent" type="textarea" :rows="18" placeholder="页面 Markdown 内容" />
            <div class="kb-page-edit-actions">
              <el-button size="small" @click="cancelEdit">取消</el-button>
              <el-button size="small" type="primary" :loading="saving" @click="saveEdit">保存（记一版修订）</el-button>
            </div>
          </div>
          <pre v-else class="kb-page-reader-body">{{ current.content_md }}</pre>
          <div v-if="citations.length" class="kb-page-citations">
            <span class="section-label">引用（可回查原文）</span>
            <div v-for="c in citations" :key="c.id" class="kb-cite-item">
              <span class="kb-cite-quote">“{{ c.quote }}”</span>
              <span class="kb-cite-meta">v{{ c.source_version }} · {{ c.quote_hash.slice(0, 18) }}…</span>
              <a
                v-if="c.sourceUrl"
                class="kb-cite-link"
                :title="c.sourceUrl"
                @click.prevent="openCiteUrl(c.sourceUrl)"
              >↗ 原文</a>
            </div>
          </div>
        </template>
      </div>
    </div>

    <!-- 提案差异审核弹层 -->
    <el-dialog :model-value="reviewing !== null" title="提案差异审核" width="720px" @update:model-value="onReviewDialogClose">
      <template v-if="reviewing">
        <div class="kb-review-meta">
          <span>{{ PROPOSAL_KIND_LABEL[reviewing.kind] }}</span>
          <span>提案 id：{{ reviewing.id }}</span>
        </div>
        <pre class="kb-review-body">{{ prettyJson(reviewing.proposal_json) }}</pre>
        <div class="kb-review-hint">
          确认写入 = 单事务更新页面/引用/关系/收件箱；原始资料在任何流程中修改数为 0。
        </div>
      </template>
      <template #footer>
        <el-button @click="reviewing = null">关闭</el-button>
        <el-button type="danger" plain @click="doReject(reviewing!); reviewing = null">驳回</el-button>
        <el-button type="primary" :disabled="!!errorsOf(reviewing!).length" @click="doApproveAndApply(reviewing!)">
          批准并写入
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import KbSplitter from './KbSplitter.vue';
import { ElMessage } from 'element-plus';
import {
  kbWorkbenchApi, PROPOSAL_KIND_LABEL, type ProposalLite,
} from './kb-workbench-api';

const props = withDefaults(defineProps<{ baseId: string; canManage?: boolean }>(), {
  canManage: true,
});
const readOnly = computed(() => props.canManage === false);

const proposals = ref<ProposalLite[]>([]);
const pages = ref<any[]>([]);
const current = ref<any | null>(null);
const citations = ref<any[]>([]);
const reviewing = ref<ProposalLite | null>(null);
const actingId = ref('');
const pagesTreeWidth = ref(220);
const editing = ref(false);
const saving = ref(false);
const draftTitle = ref('');
const draftContent = ref('');

function openCiteUrl(url: string): void {
  const w = window as any;
  if (w.electronAPI?.shell?.openExternal) { w.electronAPI.shell.openExternal(url); return; }
  if (w.open) { w.open(url, '_blank', 'noopener,noreferrer'); return; }
  ElMessage.warning('无法自动打开，请手动访问：' + url);
}

function startEdit(): void {
  if (!current.value) return;
  draftTitle.value = String(current.value.title || '');
  draftContent.value = String(current.value.content_md || '');
  editing.value = true;
}
function cancelEdit(): void { editing.value = false; }
async function saveEdit(): Promise<void> {
  if (!current.value) return;
  saving.value = true;
  try {
    await kbWorkbenchApi.editPage(current.value.id, {
      title: draftTitle.value.trim(),
      contentMd: draftContent.value,
    });
    ElMessage.success('已保存（记一版修订）');
    editing.value = false;
    await selectPage(current.value);
  } catch (e: any) { ElMessage.error(e?.message || '保存失败'); }
  finally { saving.value = false; }
}

const pendingProposals = computed(() => proposals.value.filter((p) => p.status === 'awaiting_review'));

function errorsOf(p: ProposalLite | null): string[] {
  if (!p) return [];
  try { return JSON.parse(p.validation_json || '{}')?.errors || []; } catch { return []; }
}
function summaryOf(p: ProposalLite): string {
  try {
    const b = JSON.parse(p.proposal_json || '{}');
    return `${b.targetPath || ''} ${b.summary || ''}`.trim() || '(无摘要)';
  } catch { return '(提案内容解析失败)'; }
}
function onReviewDialogClose(v: boolean): void {
  if (!v) reviewing.value = null;
}
function prettyJson(s: string): string {
  try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; }
}

async function load() {
  if (!props.baseId || readOnly.value) {
    proposals.value = [];
    pages.value = [];
    current.value = null;
    citations.value = [];
    return;
  }
  try {
    proposals.value = await kbWorkbenchApi.listProposals(props.baseId);
    pages.value = await kbWorkbenchApi.listPages(props.baseId);
    current.value = null;
    citations.value = [];
  } catch (e: any) { ElMessage.error(e?.message || '提案加载失败'); }
}
watch(() => [props.baseId, props.canManage], () => { void load(); }, { immediate: true });
defineExpose({ reload: load });

async function selectPage(p: any) {
  current.value = p;
  try {
    const detail = await kbWorkbenchApi.getPage(p.id);
    current.value = detail.page;
    citations.value = detail.citations || [];
  } catch (e: any) { ElMessage.error(e?.message || '页面加载失败'); citations.value = []; }
}

async function doApprove(p: ProposalLite) {
  actingId.value = p.id;
  try {
    await kbWorkbenchApi.approve(p.id);
    ElMessage.success('已批准，点「批准并写入」完成事务写入');
    void load();
  } catch (e: any) { ElMessage.error(e?.message || '批准失败'); }
  finally { actingId.value = ''; }
}

async function doApproveAndApply(p: ProposalLite) {
  actingId.value = p.id;
  try {
    const { token } = await kbWorkbenchApi.approve(p.id);
    const r = await kbWorkbenchApi.apply(p.id, token);
    ElMessage.success(`已写入（rev ${r.revision}）`);
    reviewing.value = null;
    void load();
  } catch (e: any) { ElMessage.error(e?.message || '写入失败'); }
  finally { actingId.value = ''; }
}

async function doReject(p: ProposalLite) {
  actingId.value = p.id;
  try {
    await kbWorkbenchApi.reject(p.id);
    ElMessage.success('已驳回');
    void load();
  } catch (e: any) { ElMessage.error(e?.message || '驳回失败'); }
  finally { actingId.value = ''; }
}
</script>

<style scoped>
.kb-pages { display: flex; flex-direction: column; gap: 10px; height: 100%; overflow: hidden; }
.kb-pages-readonly { align-items: center; justify-content: center; }
.kb-proposals { flex: 0 0 auto; display: flex; flex-direction: column; }
.kb-proposals-head { display: flex; align-items: center; gap: 8px; }
.kb-proposals-count { font-size: 12px; color: var(--el-color-warning); }
.kb-proposals-body { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; max-height: 200px; overflow-y: auto; }
.kb-proposal-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px 10px;
}
.kb-proposal-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kb-proposal-kind { font-size: 12px; font-weight: 600; }
.kb-proposal-summary { font-size: 12px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-proposal-errors { font-size: 11px; color: var(--el-color-danger); }
.kb-proposal-actions { flex: 0 0 auto; }
.kb-pages-main { flex: 1 1 auto; display: flex; gap: 10px; min-height: 0; }
.kb-pages-tree { flex: 0 0 auto; display: flex; flex-direction: column; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; overflow: hidden; }
.kb-pages-tree-head { padding: 8px 10px; border-bottom: 1px solid var(--el-border-color-lighter); }
.kb-pages-tree-body { flex: 1 1 auto; overflow-y: auto; }
.kb-page-item { display: flex; align-items: center; gap: 6px; padding: 7px 10px; cursor: pointer; font-size: 13px; }
.kb-page-item:hover, .kb-page-item.active { background: var(--el-fill-color-light); }
.kb-page-path { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-page-rev { font-size: 11px; color: var(--el-text-color-secondary); flex: 0 0 auto; }
.kb-page-reader { flex: 1 1 auto; display: flex; flex-direction: column; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; overflow: hidden; min-width: 0; }
.kb-page-reader-head { padding: 10px 12px; border-bottom: 1px solid var(--el-border-color-lighter); display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.kb-page-reader-head-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kb-page-edit { flex: 1 1 auto; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; overflow-y: auto; min-height: 0; }
.kb-page-edit-actions { display: flex; justify-content: flex-end; gap: 6px; }
.kb-page-reader-title { font-size: 14px; font-weight: 600; }
.kb-page-reader-path { font-size: 11px; color: var(--el-text-color-secondary); }
.kb-page-reader-body { flex: 1 1 auto; overflow-y: auto; margin: 0; padding: 12px; font-size: 13px; line-height: 1.7; white-space: pre-wrap; font-family: inherit; }
.kb-page-citations { border-top: 1px solid var(--el-border-color-lighter); padding: 8px 12px; max-height: 160px; overflow-y: auto; }
.kb-cite-link { margin-left: 6px; color: var(--el-color-primary); cursor: pointer; font-size: 12px; text-decoration: none; }
.kb-cite-link:hover { text-decoration: underline; }
.kb-cite-item { display: flex; flex-direction: column; gap: 2px; padding: 4px 0; }
.kb-cite-quote { font-size: 12px; }
.kb-cite-meta { font-size: 11px; color: var(--el-text-color-secondary); }
.kb-review-meta { display: flex; gap: 12px; font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 8px; }
.kb-review-body { margin: 0; max-height: 420px; overflow-y: auto; padding: 10px; background: var(--el-fill-color-lighter); border-radius: 6px; font-size: 12px; white-space: pre-wrap; }
.kb-review-hint { margin-top: 8px; font-size: 12px; color: var(--el-text-color-secondary); }
</style>
