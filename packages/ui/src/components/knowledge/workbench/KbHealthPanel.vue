<template>
  <div v-if="canManage === false" class="kb-health kb-health-readonly">
    <el-empty description="公开知识库为只读共享，不提供审计写入操作" :image-size="64" />
  </div>
  <div v-else class="kb-health">
    <div class="kb-health-head">
      <el-button size="small" type="primary" :loading="running" @click="doRun">跑一次审计</el-button>
      <span class="kb-health-hint">结构检查（断链/孤儿页/引用失效/重复/零引用）纯 SQL 可复现；语义检查需审计员执行器</span>
    </div>
    <div class="kb-health-body">
      <div class="kb-reports">
        <span class="section-label">审计报告</span>
        <el-empty v-if="reports.length === 0" description="还没有审计报告" :image-size="40" />
        <div
          v-for="r in reports" :key="r.id"
          class="kb-report-item" :class="{ active: currentReportId === r.id }"
          @click="selectReport(r.id)"
        >
          <span class="kb-report-time">{{ new Date(r.created_at).toLocaleString() }}</span>
          <span class="kb-report-sev" :class="sevClass(r)">
            P0 {{ parseSummary(r).P0 || 0 }} / P1 {{ parseSummary(r).P1 || 0 }} / P2 {{ parseSummary(r).P2 || 0 }}
          </span>
        </div>
      </div>
      <div class="kb-issues">
        <span class="section-label">问题（按严重度）</span>
        <el-empty v-if="issues.length === 0" description="选择报告查看问题；无问题 = 库健康" :image-size="40" />
        <div v-for="i in issues" :key="i.id" class="kb-issue-item">
          <span class="kb-issue-sev" :class="i.severity.toLowerCase()">{{ i.severity }}</span>
          <div class="kb-issue-main">
            <span class="kb-issue-code">{{ i.code }} · {{ i.target_ref || '未指明对象' }}</span>
            <span v-if="evidenceOf(i)" class="kb-issue-evidence">{{ evidenceOf(i) }}</span>
          </div>
          <el-button size="small" @click="doConvert(i)">转编纂任务</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { kbWorkbenchApi } from './kb-workbench-api';

const props = withDefaults(defineProps<{ baseId: string; canManage?: boolean }>(), {
  canManage: true,
});

const running = ref(false);
const reports = ref<any[]>([]);
const currentReportId = ref('');
const issues = ref<any[]>([]);

function parseSummary(r: any): Record<string, number> {
  try { return JSON.parse(r.summary_json || '{}') || {}; } catch { return {}; }
}
function sevClass(r: any): string {
  const s = parseSummary(r);
  return s.P0 ? 'has-p0' : (s.P1 ? 'has-p1' : 'has-p2');
}
function evidenceOf(i: any): string {
  try {
    const e = JSON.parse(i.evidence_json || '{}');
    return e.detail || e.quote || (e.paths ? `重复页：${e.paths.join(' ↔ ')}` : '');
  } catch { return ''; }
}

async function loadReports() {
  if (!props.baseId || props.canManage === false) {
    reports.value = [];
    issues.value = [];
    return;
  }
  try {
    reports.value = await kbWorkbenchApi.listAuditReports(props.baseId);
    if (reports.value.length > 0 && !currentReportId.value) await selectReport(reports.value[0].id);
  } catch (e: any) { ElMessage.error(e?.message || '报告加载失败'); }
}
watch(() => [props.baseId, props.canManage], () => { currentReportId.value = ''; void loadReports(); }, { immediate: true });
defineExpose({ reload: loadReports });

async function selectReport(id: string) {
  currentReportId.value = id;
  try {
    const detail = await kbWorkbenchApi.getAuditReport(id);
    issues.value = detail.issues || [];
  } catch (e: any) { ElMessage.error(e?.message || '报告加载失败'); }
}

async function doRun() {
  if (props.canManage === false) return;
  running.value = true;
  try {
    const r = await kbWorkbenchApi.runAudit(props.baseId);
    ElMessage.success(`审计完成：${r.issues} 个问题（P0 ${r.bySeverity.P0} / P1 ${r.bySeverity.P1} / P2 ${r.bySeverity.P2}）`);
    currentReportId.value = '';
    await loadReports();
  } catch (e: any) { ElMessage.error(e?.message || '审计失败'); }
  finally { running.value = false; }
}

async function doConvert(i: any) {
  try {
    await kbWorkbenchApi.convertIssue(i.id);
    ElMessage.success('已转编纂任务（进收件箱待整理）');
  } catch (e: any) { ElMessage.error(e?.message || '转换失败'); }
}
</script>

<style scoped>
.kb-health { display: flex; flex-direction: column; gap: 10px; height: 100%; overflow: hidden; }
.kb-health-readonly { align-items: center; justify-content: center; }
.kb-health-head { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; }
.kb-health-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.kb-health-body { flex: 1 1 auto; display: flex; gap: 10px; min-height: 0; }
.kb-reports { flex: 0 0 300px; display: flex; flex-direction: column; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px; overflow: hidden; }
.kb-reports > .section-label, .kb-issues > .section-label { flex: 0 0 auto; }
.kb-report-item {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 7px 8px; border-radius: 6px; cursor: pointer; font-size: 12px;
}
.kb-report-item:hover, .kb-report-item.active { background: var(--el-fill-color-light); }
.kb-report-sev.has-p0 { color: var(--el-color-danger); }
.kb-report-sev.has-p1 { color: var(--el-color-warning); }
.kb-report-sev.has-p2 { color: var(--el-text-color-secondary); }
.kb-issues { flex: 1 1 auto; display: flex; flex-direction: column; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px; overflow: hidden; }
.kb-issue-item {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.kb-issue-item:last-child { border-bottom: none; }
.kb-issue-sev { flex: 0 0 auto; font-size: 11px; font-weight: 600; }
.kb-issue-sev.p0 { color: var(--el-color-danger); }
.kb-issue-sev.p1 { color: var(--el-color-warning); }
.kb-issue-sev.p2 { color: var(--el-text-color-secondary); }
.kb-issue-main { flex: 1 1 auto; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.kb-issue-code { font-size: 12px; }
.kb-issue-evidence { font-size: 11px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
