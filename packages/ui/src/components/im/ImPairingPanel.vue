<template>
  <section class="pairing-panel" :aria-labelledby="titleId">
    <header class="pairing-head">
      <span class="pairing-icon" aria-hidden="true"><el-icon :size="17"><Key /></el-icon></span>
      <div>
        <h3 :id="titleId">一次性配对</h3>
        <p>陌生身份仍需配对码加入白名单，不会因为首次来信自动放行。</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" aria-label="刷新配对码" @click="loadCodes" />
    </header>

    <div class="pairing-form">
      <label class="pairing-field">
        <span>配对类型</span>
        <el-radio-group v-model="targetKind" size="small" aria-label="配对类型">
          <el-radio-button value="user">私聊身份</el-radio-button>
          <el-radio-button value="group">目标群</el-radio-button>
        </el-radio-group>
      </label>
      <label class="pairing-field pairing-ttl">
        <span>有效期</span>
        <el-select v-model="ttlMinutes" aria-label="配对码有效期">
          <el-option :value="5" label="5 分钟" />
          <el-option :value="10" label="10 分钟" />
          <el-option :value="30" label="30 分钟" />
        </el-select>
      </label>
      <label class="pairing-field pairing-target">
        <span>目标 ID</span>
        <el-input
          v-model="targetId"
          :placeholder="targetKind === 'group' ? '目标群 chat_id / cid' : '私聊 open_id / userid'"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <el-button class="pairing-create" type="primary" :icon="Key" :loading="creating" @click="createCode">
        生成配对码
      </el-button>
    </div>

    <div v-if="latestCode" class="pairing-code-result" role="status">
      <div class="pairing-code-meta">
        <span>本次配对码</span>
        <small>{{ latestCode.expiresAt ? `${formatTime(latestCode.expiresAt)} 前有效` : '' }}</small>
      </div>
      <div class="pairing-code-line">
        <code>{{ latestCode.code }}</code>
        <el-button size="small" :icon="CopyDocument" @click="copyCode">复制</el-button>
      </div>
      <p v-if="latestCode.targetKind === 'group'">
        在目标群发送 <code>/pair {{ latestCode.code }} confirm</code>
      </p>
      <p v-else>在目标私聊发送 <code>/pair {{ latestCode.code }}</code></p>
    </div>

    <div class="pairing-list-head">
      <span>最近配对码</span>
      <small>{{ codes.length }} 条</small>
    </div>
    <div v-if="loading && !codes.length" class="pairing-empty" role="status">正在读取配对码…</div>
    <div v-else-if="loadError" class="pairing-empty error" role="alert">{{ loadError }}</div>
    <div v-else-if="!codes.length" class="pairing-empty">还没有生成过配对码。</div>
    <div v-else class="pairing-list">
      <article v-for="item in codes" :key="item.id" class="pairing-row">
        <div class="pairing-row-main">
          <b>{{ item.targetKind === 'group' ? '群聊' : '私聊' }} · {{ item.codePrefix }}••••</b>
          <code :title="item.targetId">{{ item.targetId }}</code>
        </div>
        <div class="pairing-row-meta">
          <span :class="['pairing-status', item.status]">{{ statusLabel(item.status) }}</span>
          <small>尝试 {{ item.attempts }}/{{ item.maxAttempts }}</small>
          <small>{{ formatTime(item.expiresAt) }}</small>
          <el-button
            v-if="item.status === 'active'"
            size="small"
            text
            type="danger"
            :icon="CloseBold"
            @click="revoke(item)"
          >
            撤销
          </el-button>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, useId, watch } from 'vue';
import { CloseBold, CopyDocument, Key, Refresh } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../../api/client';

interface PairingCode {
  id: string;
  codePrefix: string;
  targetKind: 'user' | 'group';
  targetId: string;
  status: 'active' | 'used' | 'expired' | 'revoked' | 'exhausted';
  attempts: number;
  maxAttempts: number;
  expiresAt: number;
}

interface CreatedPairingCode {
  id: string;
  code: string;
  targetKind: 'user' | 'group';
  targetId: string;
  expiresAt: number;
}

const props = defineProps<{ connectorId: string }>();
const titleId = useId();
const targetKind = ref<'user' | 'group'>('user');
const targetId = ref('');
const ttlMinutes = ref(10);
const codes = ref<PairingCode[]>([]);
const latestCode = ref<CreatedPairingCode | null>(null);
const loading = ref(false);
const creating = ref(false);
const loadError = ref('');

async function loadCodes(): Promise<void> {
  if (!props.connectorId) return;
  loading.value = true;
  loadError.value = '';
  const res = await api.get<PairingCode[]>(
    `/im/connectors/${encodeURIComponent(props.connectorId)}/pairing-codes`,
  );
  loading.value = false;
  if ('error' in res) {
    loadError.value = res.error;
    return;
  }
  codes.value = Array.isArray(res.data) ? res.data : [];
}

async function createCode(): Promise<void> {
  const target = targetId.value.trim();
  if (!target) {
    ElMessage.warning('请填写配对目标 ID');
    return;
  }
  creating.value = true;
  const res = await api.post<CreatedPairingCode>(
    `/im/connectors/${encodeURIComponent(props.connectorId)}/pairing-codes`,
    {
      targetKind: targetKind.value,
      targetId: target,
      ttlMinutes: ttlMinutes.value,
      maxAttempts: 5,
    },
  );
  creating.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  latestCode.value = res.data;
  targetId.value = '';
  await loadCodes();
}

async function copyCode(): Promise<void> {
  if (!latestCode.value?.code) return;
  await navigator.clipboard.writeText(latestCode.value.code);
  ElMessage.success('配对码已复制');
}

async function revoke(item: PairingCode): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `撤销 ${item.targetKind === 'group' ? '群聊' : '私聊'}配对码 ${item.codePrefix}••••？`,
      '撤销配对码',
      { type: 'warning', confirmButtonText: '撤销', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  const res = await api.post(
    `/im/connectors/${encodeURIComponent(props.connectorId)}/pairing-codes/${encodeURIComponent(item.id)}/revoke`,
    {},
  );
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  ElMessage.success('配对码已撤销');
  await loadCodes();
}

function statusLabel(status: PairingCode['status']): string {
  return {
    active: '有效',
    used: '已使用',
    expired: '已过期',
    revoked: '已撤销',
    exhausted: '尝试过多',
  }[status];
}

function formatTime(value: number): string {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

onMounted(loadCodes);
watch(() => props.connectorId, loadCodes);
</script>

<style scoped>
.pairing-panel {
  margin: 0 0 18px 110px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 13%, transparent);
  border-radius: 8px;
  background: var(--skin-panel-bg, var(--glass-bg));
}

.pairing-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}

.pairing-icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
}

.pairing-head > div {
  min-width: 0;
  flex: 1;
}

.pairing-head h3 {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
}

.pairing-head p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 18px;
}

.pairing-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: end;
  gap: 10px;
}

.pairing-field {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.pairing-field > span {
  color: var(--color-text-secondary);
  font-size: 11px;
}

.pairing-target,
.pairing-create {
  grid-column: 1 / -1;
}

.pairing-create {
  justify-self: end;
}

.pairing-code-result {
  margin-top: 12px;
  padding: 10px;
  display: grid;
  gap: 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 20%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary) 6%, var(--skin-panel-bg, var(--glass-bg)));
}

.pairing-code-meta,
.pairing-code-line,
.pairing-list-head,
.pairing-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pairing-code-meta span,
.pairing-list-head span {
  font-size: 12px;
  font-weight: 650;
}

.pairing-code-meta small,
.pairing-list-head small {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.pairing-code-line {
  justify-content: flex-start;
}

.pairing-code-line code {
  min-width: 0;
  color: var(--color-primary);
  font-family: var(--font-mono, monospace);
  font-size: 18px;
  font-weight: 750;
  letter-spacing: 0;
  overflow-wrap: anywhere;
  user-select: all;
}

.pairing-code-result p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.pairing-code-result p code {
  color: var(--color-text);
  user-select: all;
}

.pairing-list-head {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
}

.pairing-list {
  margin-top: 7px;
  display: grid;
  gap: 6px;
}

.pairing-row {
  min-width: 0;
  padding: 7px 8px;
  align-items: flex-start;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
  border-radius: 6px;
  background: var(--skin-input-bg, var(--color-bg-elevated));
}

.pairing-row-main {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.pairing-row-main b {
  font-size: 11px;
}

.pairing-row-main code {
  max-width: 260px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pairing-row-meta {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}

.pairing-row-meta small {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.pairing-status {
  padding: 2px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-text) 7%, transparent);
  color: var(--color-text-secondary);
  font-size: 10px;
}

.pairing-status.active {
  background: color-mix(in srgb, var(--color-success) 11%, transparent);
  color: var(--color-success);
}

.pairing-status.exhausted,
.pairing-status.expired {
  background: color-mix(in srgb, var(--color-warning) 11%, transparent);
  color: var(--color-warning);
}

.pairing-status.revoked {
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
  color: var(--color-danger);
}

.pairing-empty {
  margin-top: 7px;
  padding: 14px 10px;
  border: 1px dashed color-mix(in srgb, var(--skin-text, var(--color-text)) 12%, transparent);
  border-radius: 6px;
  color: var(--color-text-secondary);
  font-size: 11px;
  text-align: center;
}

.pairing-empty.error {
  color: var(--color-danger);
}

@media (max-width: 767px) {
  .pairing-panel {
    margin-left: 0;
  }

  .pairing-form {
    grid-template-columns: 1fr;
  }

  .pairing-row {
    display: grid;
  }

  .pairing-row-meta {
    justify-content: flex-start;
  }

  .pairing-row-main code {
    max-width: min(100%, 260px);
  }
}
</style>
