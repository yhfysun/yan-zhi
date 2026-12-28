<!-- Skill 出向分发弹窗（2026-12-28，机制参考 PromptHub 的跨工具分发）
     设计要点（与后端 services/skill-distribution.ts 的五条守则一一对应）：
     · 总开关 + 每个目标单独授权；授权记的是「当时解析出的目录」，目录变了必须重新授权；
     · 关闭开关 / 收回授权 **都不删已分发文件**，删除只走显式「撤销」；
     · 冲突（磁盘同名文件内容不同且不是我们写的）如实报出来，绝不静默覆盖。 -->
<template>
  <el-dialog
    :model-value="modelValue"
    title="分发到编辑器"
    width="620px"
    :close-on-click-modal="false"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="load"
  >
    <div class="yz-sd">
      <div class="yz-sd-head">
        <span class="yz-sd-skill">{{ skill?.name || '' }}</span>
        <el-switch v-model="enabled" :loading="busy" @change="saveEnabled" />
        <span class="yz-sd-hint">总开关</span>
      </div>
      <el-alert
        v-if="!enabled"
        type="info"
        :closable="false"
        show-icon
        title="开关关闭时不会写入任何本机文件。关闭开关也不会删除此前已分发的内容 —— 需要清理请点「撤销」。"
      />

      <div v-if="loadError" class="yz-sd-error">{{ loadError }}</div>
      <div v-else-if="!desktopCapable" class="yz-sd-error">
        该功能需要本机文件系统权限：请在完整桌面端使用，或在网络版里连接并授权本机执行端。
      </div>

      <ul v-else class="yz-sd-list">
        <li v-for="t in targets" :key="t.id" class="yz-sd-item">
          <label class="yz-sd-check">
            <input
              type="checkbox"
              :disabled="!enabled || !t.available || !t.writable"
              :checked="picked.includes(t.id)"
              @change="togglePick(t.id)"
            />
            <span class="yz-sd-label">{{ t.label }}</span>
          </label>
          <div class="yz-sd-meta">
            <el-tag v-if="!t.available" size="small" type="info" effect="plain">当前不可用</el-tag>
            <el-tag v-else-if="t.detected" size="small" type="success" effect="plain">已检测到</el-tag>
            <el-tag v-else size="small" type="warning" effect="plain">目录不存在，将创建</el-tag>
            <el-tag v-if="stateOf(t.id)" :type="stateTagType(stateOf(t.id)!)" size="small" effect="dark">{{ stateText(stateOf(t.id)!) }}</el-tag>
          </div>
          <div class="yz-sd-path">{{ t.root || '—' }}</div>
          <div class="yz-sd-note">{{ t.note }}<template v-if="t.scope === 'project'"> · 属于仓库文件，会进 git</template></div>
          <div class="yz-sd-ops">
            <el-button v-if="!t.writable && t.available" size="small" :loading="busy" @click="grant(t.id)">允许写入</el-button>
            <el-button v-else-if="t.writable" size="small" text @click="ungroup(t.id)">收回授权</el-button>
            <el-button
              v-if="t.writable && picked.includes(t.id)"
              size="small"
              text
              type="primary"
              :loading="busy"
              @click="applyOne(t.id)"
            >分发</el-button>
            <el-button
              v-if="recordsOf(t.id).length"
              size="small"
              text
              type="danger"
              :loading="busy"
              @click="revokeOne(t.id)"
            >撤销</el-button>
          </div>
        </li>
      </ul>

      <div v-if="result.length" class="yz-sd-result">
        <div v-for="(r, i) in result" :key="i" :class="['yz-sd-row', `is-${r.status}`]">
          <b>{{ targetLabel(r.targetId) }}</b>
          <span>{{ statusText(r.status) }}</span>
          <span v-if="r.message" class="yz-sd-msg">{{ r.message }}</span>
        </div>
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
      <el-button type="primary" :disabled="!pickable.length || !enabled" :loading="busy" @click="applyAll">
        分发到已选目标
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { apiFetch } from '../../api/client';

interface TargetStatus {
  id: string;
  label: string;
  scope: 'global' | 'project';
  singleFile: boolean;
  note: string;
  root: string;
  detected: boolean;
  available: boolean;
  granted: boolean;
  writable: boolean;
}
interface DistRow {
  target_id: string;
  abs_path: string;
  status: string;
  last_error: string | null;
}
interface ApplyItem {
  targetId: string;
  path: string;
  status: 'written' | 'unchanged' | 'conflict' | 'error';
  message?: string;
}

const props = defineProps<{ modelValue: boolean; skill: { id: string; name: string } | null }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

/**
 * apiFetch 的失败是**返回值**不是异常（见 api/client.ts:437 的设计说明），
 * 这里统一拆包并抛成 Error，好让下面每个动作共用一套 catch。
 */
async function call<T>(path: string, options: RequestInit = {}): Promise<T> {
  const r = await apiFetch<T>(path, options);
  if (r && 'error' in r) {
    const err = new Error((r as { error: string }).error || '请求失败') as Error & { status?: number };
    err.status = (r as { status?: number }).status;
    throw err;
  }
  return (r as { data: T }).data;
}

const enabled = ref(false);
const busy = ref(false);
const targets = ref<TargetStatus[]>([]);
const records = ref<DistRow[]>([]);
const picked = ref<string[]>([]);
const result = ref<ApplyItem[]>([]);
const loadError = ref('');
const desktopCapable = ref(true);

const pickable = computed(() => picked.value.filter((id) => {
  const t = targets.value.find((x) => x.id === id);
  return !!t && t.writable && t.available;
}));

function targetLabel(id: string): string {
  return targets.value.find((t) => t.id === id)?.label || id;
}
function stateOf(id: string): string | null {
  const rows = recordsOf(id);
  if (!rows.length) return null;
  if (rows.some((r) => r.status === 'conflict')) return 'conflict';
  if (rows.some((r) => r.status === 'error')) return 'error';
  return 'synced';
}
function recordsOf(id: string): DistRow[] {
  return records.value.filter((r) => r.target_id === id);
}
function statusText(s: string): string {
  return ({ written: '已写入', unchanged: '已是最新', conflict: '冲突，未覆盖', error: '失败' } as Record<string, string>)[s] || s;
}
function stateText(s: string): string {
  return ({ synced: '已分发', conflict: '有冲突', error: '有失败' } as Record<string, string>)[s] || s;
}
function stateTagType(s: string): 'success' | 'warning' | 'danger' {
  if (s === 'synced') return 'success';
  if (s === 'conflict') return 'warning';
  return 'danger';
}
function togglePick(id: string): void {
  const i = picked.value.indexOf(id);
  if (i >= 0) picked.value.splice(i, 1);
  else picked.value.push(id);
}

async function load(opts: { keepResult?: boolean } = {}): Promise<void> {
  loadError.value = '';
  // ★ 刷新状态时**保留上一次的分发结果**：runApply 末尾会 load() 同步标签，
  //   无条件清空会让「冲突/失败的具体原因」在 UI 上闪一下就没了（真机验出）。
  if (!opts.keepResult) result.value = [];
  try {
    const d = await call<{ enabled: boolean; targets: TargetStatus[] }>('/skill-distribution/targets');
    enabled.value = !!d?.enabled;
    targets.value = d?.targets || [];
    // 默认勾选「已授权且可用」的目标，少一次点击
    picked.value = targets.value.filter((t) => t.writable && t.available).map((t) => t.id);
  } catch (e: any) {
    // 403 = 本机/设备能力闸门没过（index.ts 的 requireLocalOrDeviceSurface）⇒ 给能力说明而非空列表
    desktopCapable.value = e?.status !== 403;
    loadError.value = desktopCapable.value ? String(e?.message || e) : '';
    return;
  }
  if (props.skill?.id) {
    try {
      records.value = await call<DistRow[]>(`/skill-distribution?skillId=${encodeURIComponent(props.skill.id)}`);
    } catch { records.value = []; }
  }
}

async function saveEnabled(): Promise<void> {
  busy.value = true;
  try {
    const next = await call<{ enabled: boolean }>('/skill-distribution/settings', {
      method: 'PUT',
      body: JSON.stringify({ enabled: enabled.value }),
    });
    enabled.value = !!next?.enabled;
  } catch (e: any) {
    enabled.value = !enabled.value;
    ElMessage.error(e?.message || '保存失败');
  } finally {
    busy.value = false;
  }
}

async function grant(targetId: string): Promise<void> {
  busy.value = true;
  try {
    await call('/skill-distribution/grant', { method: 'POST', body: JSON.stringify({ targetId }) });
    await load();
    if (!picked.value.includes(targetId)) picked.value.push(targetId);
    ElMessage.success('已授权');
  } catch (e: any) {
    ElMessage.error(e?.message || '授权失败');
  } finally {
    busy.value = false;
  }
}

async function ungroup(targetId: string): Promise<void> {
  busy.value = true;
  try {
    await call(`/skill-distribution/grant/${encodeURIComponent(targetId)}`, { method: 'DELETE' });
    await load();
    ElMessage.success('已收回授权（已分发文件保持不变）');
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  } finally {
    busy.value = false;
  }
}

async function runApply(targetIds: string[]): Promise<void> {
  if (!props.skill?.id || !targetIds.length) return;
  busy.value = true;
  result.value = [];
  try {
    const items = await call<ApplyItem[]>('/skill-distribution/apply', {
      method: 'POST',
      body: JSON.stringify({ skillId: props.skill.id, targetIds }),
    });
    result.value = items || [];
    const bad = result.value.filter((i) => i.status === 'conflict' || i.status === 'error');
    if (bad.length) ElMessage.warning(`${bad.length} 个目标未完成，见下方原因`);
    else ElMessage.success('已分发');
    await load({ keepResult: true });
  } catch (e: any) {
    ElMessage.error(e?.message || '分发失败');
  } finally {
    busy.value = false;
  }
}

function applyAll(): Promise<void> {
  return runApply(pickable.value);
}
function applyOne(id: string): Promise<void> {
  return runApply([id]);
}

async function revokeOne(id: string): Promise<void> {
  if (!props.skill?.id) return;
  busy.value = true;
  try {
    const items = await call<ApplyItem[]>('/skill-distribution/apply', {
      method: 'DELETE',
      body: JSON.stringify({ skillId: props.skill.id, targetIds: [id] }),
    });
    result.value = items || [];
    await load({ keepResult: true });
  } catch (e: any) {
    ElMessage.error(e?.message || '撤销失败');
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.yz-sd { display: flex; flex-direction: column; gap: 12px; }
.yz-sd-head { display: flex; align-items: center; gap: 10px; }
.yz-sd-skill { font-weight: 600; }
.yz-sd-hint { font-size: 12px; opacity: 0.7; }
.yz-sd-error { font-size: 13px; color: var(--el-color-danger, #c45656); }
.yz-sd-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.yz-sd-item { border: 1px solid var(--el-border-color-lighter, #ebeef5); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
.yz-sd-check { display: flex; align-items: center; gap: 8px; }
.yz-sd-label { font-weight: 600; font-size: 13px; }
.yz-sd-meta { display: flex; gap: 6px; flex-wrap: wrap; }
.yz-sd-path { font-size: 12px; opacity: 0.65; word-break: break-all; }
.yz-sd-note { font-size: 12px; opacity: 0.75; }
.yz-sd-ops { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.yz-sd-result { display: flex; flex-direction: column; gap: 4px; border-top: 1px dashed var(--el-border-color-lighter, #ebeef5); padding-top: 8px; }
.yz-sd-row { font-size: 12px; display: flex; gap: 8px; flex-wrap: wrap; }
.yz-sd-row.is-conflict, .yz-sd-row.is-error { color: var(--el-color-warning, #b88230); }
.yz-sd-msg { opacity: 0.75; word-break: break-all; }
</style>
