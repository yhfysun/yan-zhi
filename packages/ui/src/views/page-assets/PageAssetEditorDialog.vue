<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="min(900px, 94vw)"
    append-to-body
    destroy-on-close
    class="pa-editor-dialog"
    @update:model-value="close"
  >
    <div class="pa-editor">
      <div class="pa-editor-note">
        <span>页面资产是"在某平台页上的一段受控操作契约"。优先用表单填，复杂字段(inputSchema/paramMap)再切 JSON。</span>
        <span class="pa-editor-id">{{ spec?.id || '未命名资产' }}</span>
      </div>

      <label class="pa-field">
        <span>变更说明</span>
        <el-input v-model="changeSummary" maxlength="160" show-word-limit placeholder="例如：更新抖音上传按钮语义锚点" />
      </label>

      <el-tabs v-model="tab" class="pa-editor-tabs">
        <!-- ===== 表单 ===== -->
        <el-tab-pane label="表单" name="form">
          <div class="pa-form" v-if="spec">
            <div class="pa-form-grid">
              <label class="pa-field"><span>资产 id（唯一，供模型引用）</span><el-input v-model="spec.id" placeholder="social.douyin.creator" /></label>
              <label class="pa-field"><span>标题</span><el-input v-model="spec.title" placeholder="抖音创作者中心" /></label>
              <label class="pa-field"><span>平台</span><el-input v-model="spec.platform" placeholder="douyin / kuaishou / xiaohongshu …" /></label>
              <label class="pa-field"><span>可见范围</span>
                <el-select v-model="spec.scope"><el-option label="私有 private" value="private" /><el-option label="公开 public" value="public" /></el-select>
              </label>
            </div>
            <label class="pa-field"><span>公共能力 capability（回车添加，供 Skill/模型按能力选用）</span>
              <el-select v-model="spec.capabilities" multiple filterable allow-create default-first-option placeholder="如 social.content.publish.video" style="width:100%" />
            </label>
            <div class="pa-form-grid">
              <label class="pa-field"><span>匹配域名 hosts</span>
                <el-select v-model="spec.match.hosts" multiple filterable allow-create default-first-option placeholder="creator.douyin.com" style="width:100%" />
              </label>
              <label class="pa-field"><span>匹配路由 routes（可空）</span>
                <el-select v-model="spec.match.routes" multiple filterable allow-create default-first-option placeholder="/video/upload" style="width:100%" />
              </label>
            </div>
            <label class="pa-field"><span>使用说明 instructions（每行一条）</span>
              <el-input :model-value="(spec.instructions||[]).join('\n')" type="textarea" :rows="2"
                placeholder="给模型的注意事项" @update:model-value="(v:string)=>spec!.instructions = v.split('\n').map(s=>s.trim()).filter(Boolean)" />
            </label>

            <div class="pa-ops-head">
              <span class="pa-editor-label">操作 operations</span>
              <el-button size="small" :icon="Plus" @click="addOperation">添加操作</el-button>
            </div>
            <div v-if="!spec.operations.length" class="pa-muted">暂无操作，点右上「添加操作」。</div>
            <div v-for="(op, i) in spec.operations" :key="i" class="pa-op">
              <div class="pa-op-grid">
                <label class="pa-field"><span>操作 id</span><el-input v-model="op.id" placeholder="publish-video" /></label>
                <label class="pa-field"><span>名称</span><el-input v-model="op.title" placeholder="发布视频" /></label>
                <label class="pa-field"><span>capability（可选）</span><el-input v-model="op.capability" placeholder="social.content.publish.video" /></label>
                <label class="pa-field"><span>执行 recipeId</span><el-input v-model="op.executor.recipeId" placeholder="douyin.publish-video" /></label>
                <label class="pa-field"><span>确认策略</span>
                  <el-select v-model="op.confirmation"><el-option label="无需 none" value="none" /><el-option label="需确认 required" value="required" /></el-select>
                </label>
                <label class="pa-field pa-op-desc"><span>描述</span><el-input v-model="op.description" placeholder="这个操作做什么" /></label>
              </div>
              <el-button size="small" text type="danger" :icon="Trash2" class="pa-op-del" @click="spec.operations.splice(i,1)">删除</el-button>
            </div>
          </div>
        </el-tab-pane>

        <!-- ===== JSON（高级） ===== -->
        <el-tab-pane label="JSON" name="json">
          <div class="pa-editor-toolbar">
            <span class="pa-editor-label">PageAssetSpec</span>
            <div class="pa-editor-actions">
              <el-button size="small" :icon="Braces" @click="formatJson">格式化</el-button>
              <el-button size="small" :icon="RotateCcw" @click="reset">恢复</el-button>
            </div>
          </div>
          <el-input v-model="jsonText" type="textarea" :rows="20" resize="vertical" spellcheck="false"
            class="pa-json-editor" aria-label="页面资产 JSON 契约" @keydown.ctrl.enter.prevent="submit" @keydown.meta.enter.prevent="submit" />
        </el-tab-pane>
      </el-tabs>

      <el-alert v-if="localError || error" :title="localError || error" type="error" :closable="false" show-icon />
      <p class="pa-editor-hint">表单与 JSON 双向同步；保存后仍需校验，启用会产生新版本。</p>
    </div>

    <template #footer>
      <el-button @click="close(false)">取消</el-button>
      <el-button type="primary" :loading="saving" :icon="Save" @click="submit">保存草稿</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { Braces, RotateCcw, Save, Plus, Trash2 } from 'lucide-vue-next';
import type { PageAssetOperation, PageAssetSpec } from '@yan-zhi/shared';
import { parsePageAssetSpecJson, copyPageAssetSpec, createBlankPageAssetSpec } from './pageAssetUi';

const props = defineProps<{ modelValue: boolean; title: string; initialSpec: PageAssetSpec | null; saving?: boolean; error?: string }>();
const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'save', payload: { spec: PageAssetSpec; changeSummary: string }): void;
}>();

const tab = ref<'form' | 'json'>('form');
const spec = ref<PageAssetSpec | null>(null);
const jsonText = ref('');
const changeSummary = ref('');
const localError = ref('');

watch(() => [props.modelValue, props.initialSpec] as const, ([open]) => {
  if (!open) return;
  const base = props.initialSpec ? copyPageAssetSpec(props.initialSpec) : createBlankPageAssetSpec();
  base.match.routes = base.match.routes || [];
  base.instructions = base.instructions || [];
  spec.value = base;
  jsonText.value = JSON.stringify(base, null, 2);
  changeSummary.value = '';
  localError.value = '';
  tab.value = 'form';
}, { immediate: true });

// 切 Tab 时双向同步
watch(tab, (next, prev) => {
  if (prev === 'form' && next === 'json' && spec.value) jsonText.value = JSON.stringify(spec.value, null, 2);
  if (prev === 'json' && next === 'form') {
    const parsed = parsePageAssetSpecJson(jsonText.value);
    if (parsed.ok) { spec.value = parsed.spec; localError.value = ''; }
    else localError.value = `JSON 格式错误，切回表单失败：${parsed.error}`;
  }
});

function addOperation(): void {
  const s = spec.value as PageAssetSpec | null;
  if (!s) return;
  const op = { id: '', title: '', confirmation: 'required', executor: { kind: 'recipe', recipeId: '' } } as PageAssetOperation;
  s.operations.push(op);
}

function close(value = false): void { emit('update:modelValue', value); }
function reset(): void {
  const base = props.initialSpec ? copyPageAssetSpec(props.initialSpec) : createBlankPageAssetSpec();
  spec.value = base; jsonText.value = JSON.stringify(base, null, 2); localError.value = '';
}
function formatJson(): void {
  const parsed = parsePageAssetSpecJson(jsonText.value);
  if (!parsed.ok) { localError.value = `JSON 格式错误：${parsed.error}`; return; }
  jsonText.value = JSON.stringify(parsed.spec, null, 2); localError.value = '';
}
function submit(): void {
  let final: PageAssetSpec | null = null;
  if (tab.value === 'json') {
    const parsed = parsePageAssetSpecJson(jsonText.value);
    if (!parsed.ok) { localError.value = `JSON 格式错误：${parsed.error}`; return; }
    final = parsed.spec;
  } else {
    const s = spec.value as PageAssetSpec | null;
    if (!s) return;
    if (!s.id.trim()) { localError.value = '请填写资产 id'; return; }
    if (!s.title.trim()) { localError.value = '请填写标题'; return; }
    for (const op of s.operations) {
      if (!op.id.trim() || !op.executor?.recipeId?.trim()) { localError.value = `操作「${op.id || op.title || '(未命名)'}」缺少 id 或 recipeId`; return; }
    }
    final = copyPageAssetSpec(s);
  }
  if (!changeSummary.value.trim()) { localError.value = '请填写变更说明，便于后续回滚和审计'; return; }
  localError.value = '';
  emit('save', { spec: final, changeSummary: changeSummary.value.trim() });
}
</script>

<style scoped>
.pa-editor { display: flex; flex-direction: column; gap: var(--space-3); }
.pa-editor-note { display: flex; justify-content: space-between; gap: var(--space-3); padding: 10px 12px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text-secondary); font-size: var(--font-size-sm); line-height: var(--line-height-sm); }
.pa-editor-id { flex: 0 0 auto; color: var(--color-text-tertiary); font-family: var(--font-mono); }
.pa-field { display: flex; flex-direction: column; gap: 6px; color: var(--color-text-secondary); font-size: var(--font-size-sm); }
.pa-form { display: flex; flex-direction: column; gap: var(--space-3); }
.pa-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.pa-ops-head { display: flex; align-items: center; justify-content: space-between; margin-top: var(--space-2); }
.pa-op { position: relative; border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: 12px; margin-top: var(--space-2); background: var(--color-bg-elevated); }
.pa-op-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.pa-op-desc { grid-column: 1 / -1; }
.pa-op-del { position: absolute; top: 8px; right: 8px; }
.pa-editor-toolbar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-2); }
.pa-editor-label { color: var(--color-text); font-size: var(--font-size-md); font-weight: 600; }
.pa-editor-actions { display: flex; gap: var(--space-2); }
.pa-json-editor :deep(textarea) { font-family: var(--font-mono); font-size: var(--font-size-sm); line-height: 1.65; tab-size: 2; white-space: pre; }
.pa-muted { color: var(--color-text-tertiary); font-size: var(--font-size-sm); }
.pa-editor-hint { margin: 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
@media (max-width: 640px) { .pa-editor-note { flex-direction: column; } .pa-form-grid, .pa-op-grid { grid-template-columns: 1fr; } }
</style>
