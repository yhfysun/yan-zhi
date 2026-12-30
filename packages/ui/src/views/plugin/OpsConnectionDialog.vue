<template>
  <el-dialog
    v-model="visible"
    :title="isEdit ? `编辑连接 · ${form.name || ''}` : '新建连接'"
    width="680px"
    class="compact-dialog ops-conn-dialog"
    :close-on-click-modal="false"
    @open="onOpen"
  >
    <div class="ops-conn-picker">
      <div class="ops-type-switch" role="tablist" aria-label="资源类型">
        <button
          v-for="item in CONN_TYPE_OPTIONS"
          :key="item.value"
          type="button"
          class="ops-type-btn"
          :class="{ 'is-active': form.type === item.value }"
          :disabled="isEdit"
          @click="setConnType(item.value)"
        >
          <el-icon :size="14"><component :is="item.icon" /></el-icon>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <div v-if="form.type === 'database'" class="ops-db-picker">
        <span class="ops-picker-label">数据库</span>
        <div class="ops-db-options">
          <button
            v-for="item in OPS_DB_TYPES"
            :key="item.value"
            type="button"
            class="ops-db-option"
            :class="{ 'is-active': form.dbType === item.value }"
            :disabled="isEdit && form.dbType !== item.value"
            @click="setDbType(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>
    </div>

    <el-form class="ops-conn-form" label-position="top" @submit.prevent>
      <el-tabs v-model="activeTab" class="ops-conn-tabs">
        <el-tab-pane label="常规" name="basic">
          <div class="ops-form-grid">
            <el-form-item label="名称" required>
              <el-input v-model="form.name" placeholder="唯一标识，如 web-1 / 主库" />
            </el-form-item>

            <el-form-item label="目录">
              <el-select v-model="form.groupId" clearable placeholder="未分组" class="ops-full-width">
                <el-option v-for="g in groups" :key="g.id" :label="g.name" :value="g.id" />
              </el-select>
            </el-form-item>

            <template v-if="isSqlite">
              <el-form-item class="is-wide" :label="databaseLabel" required>
                <el-input v-model="form.database" :placeholder="databasePlaceholder" />
                <span class="form-tip">本地文件以只读方式打开</span>
              </el-form-item>
            </template>

            <template v-else>
              <el-form-item label="主机" required>
                <el-input v-model="form.host" placeholder="IP 或域名" />
              </el-form-item>

              <el-form-item label="端口" required>
                <el-input-number
                  v-model="form.port"
                  class="ops-port-input"
                  :min="1"
                  :max="65535"
                  controls-position="right"
                />
              </el-form-item>

              <el-form-item label="用户名" required>
                <el-input v-model="form.username" :placeholder="form.type === 'database' ? '数据库用户' : 'root'" />
              </el-form-item>

              <el-form-item v-if="form.type !== 'database'" label="认证方式">
                <el-radio-group v-model="form.authType" class="ops-auth-switch">
                  <el-radio-button value="password">密码</el-radio-button>
                  <el-radio-button value="key">私钥</el-radio-button>
                </el-radio-group>
              </el-form-item>

              <el-form-item
                v-if="form.type !== 'database'"
                class="is-wide"
                :label="secretLabel"
                :required="!isEdit"
              >
                <el-input
                  v-model="form.secret"
                  :type="form.authType === 'key' ? 'textarea' : 'password'"
                  :rows="form.authType === 'key' ? 3 : 1"
                  show-password
                  :placeholder="secretPlaceholder"
                />
              </el-form-item>
            </template>

            <el-form-item
              v-if="form.type === 'database' && !isSqlite"
              :label="secretLabel"
              :required="!isEdit"
            >
              <el-input
                v-model="form.secret"
                type="password"
                show-password
                :placeholder="secretPlaceholder"
              />
            </el-form-item>

            <el-form-item
              v-if="form.type === 'database' && !isSqlite"
              class="is-wide"
              :label="databaseLabel"
              required
            >
              <el-input v-model="form.database" :placeholder="databasePlaceholder" />
            </el-form-item>
          </div>
        </el-tab-pane>

        <el-tab-pane label="高级" name="advanced">
          <div class="ops-form-grid">
            <el-form-item class="is-wide" label="跳板机">
              <el-select
                v-model="form.jumpConnectionId"
                class="ops-full-width"
                clearable
                filterable
                placeholder="直连（不经跳板）"
              >
                <el-option
                  v-for="c in jumpOptions"
                  :key="c.id"
                  :label="`${c.name}（${c.username}@${c.host}:${c.port}）`"
                  :value="c.id"
                />
              </el-select>
              <span class="form-tip">可多级中转；数据库连接不能作为跳板机</span>
            </el-form-item>

            <template v-if="form.type !== 'database'">
              <el-form-item class="is-wide" label="默认命令">
                <el-input
                  v-model="form.defaultCommand"
                  type="textarea"
                  :rows="2"
                  placeholder="进入终端后自动执行，如 cd /data/app && ls -al"
                />
              </el-form-item>

              <el-form-item class="is-wide" label="SFTP 默认路径">
                <el-input v-model="form.sftpPath" placeholder="如 /data/app/uploads" />
              </el-form-item>
            </template>

            <el-form-item label="标签">
              <el-input v-model="form.tag" placeholder="如 生产 / 测试" />
            </el-form-item>

            <el-form-item label="备注">
              <el-input v-model="form.note" placeholder="用途说明（可选）" />
            </el-form-item>
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-form>

    <div v-if="testResult" class="ops-test-result" :class="testResult.ok ? 'ok' : 'err'">
      <el-icon :size="14">
        <CircleCheck v-if="testResult.ok" />
        <WarningFilled v-else />
      </el-icon>
      <span>{{ testResult.ok ? '连接正常' : (testResult.error || '连接失败') }}</span>
    </div>

    <template #footer>
      <div class="ops-dialog-footer">
        <el-button :loading="testing" :disabled="saving" @click="testConnection">测试连接</el-button>
        <div class="ops-dialog-footer-right">
          <el-button :disabled="saving || testing" @click="visible = false">取消</el-button>
          <el-button type="primary" :loading="saving" :disabled="testing" @click="submit">
            {{ isEdit ? '保存修改' : '保存' }}
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Box, CircleCheck, Coin, Monitor, WarningFilled } from '@element-plus/icons-vue';
import { api } from '../../api/client';
import {
  OPS_DB_TYPES,
  defaultOpsDbPort,
  isFileDatabase,
  normalizeOpsDbType,
  opsDatabaseFieldLabel,
  opsDatabasePlaceholder,
  type OpsDbType,
} from './opsConnectionMeta';

export type OpsConnType = 'ssh' | 'docker' | 'database';

/** 与 OpsConsole 共享的连接结构（后端不出密钥） */
export interface OpsConn {
  id: string;
  type?: OpsConnType;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  tag?: string;
  dbType?: OpsDbType;
  database?: string;
  defaultCommand?: string;
  sftpPath?: string;
  note?: string;
  /** 所属目录 id */
  groupId?: string;
  /** 跳板机（ProxyJump）：另一条 ssh/docker 连接的 id；目标机只对跳板机可达时使用 */
  jumpConnectionId?: string;
  /**
   * 静默权限三档（按连接存）：开启后对应操作不再逐条人工批准。
   * 缺省/空对象 = 全关；危险命令黑名单始终优先。
   */
  silent?: { exec?: boolean; write?: boolean; read?: boolean };
}

interface FormState {
  type: OpsConnType;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  secret: string;
  tag: string;
  dbType: OpsDbType;
  database: string;
  defaultCommand: string;
  sftpPath: string;
  note: string;
  groupId: string;
  jumpConnectionId: string;
}

interface OpenPreset {
  type?: OpsConnType;
  dbType?: OpsDbType;
}

const CONN_TYPE_OPTIONS = [
  { value: 'ssh' as const, label: 'SSH 服务器', icon: Monitor },
  { value: 'docker' as const, label: 'Docker 主机', icon: Box },
  { value: 'database' as const, label: '数据库', icon: Coin },
];

const emit = defineEmits<{
  (e: 'saved', conn: OpsConn): void;
}>();

const visible = ref(false);
const saving = ref(false);
const testing = ref(false);
const activeTab = ref<'basic' | 'advanced'>('basic');
const testResult = ref<{ ok: boolean; error?: string } | null>(null);
/** 编辑态的原连接：id 用于 PUT 与「续用原密钥」测试；null 表示新建 */
const editing = ref<OpsConn | null>(null);
const pendingPreset = ref<OpenPreset | null>(null);
const isEdit = computed(() => !!editing.value);
const isSqlite = computed(() => form.value.type === 'database' && isFileDatabase(form.value.dbType));

function emptyForm(): FormState {
  return {
    type: 'ssh', name: '', host: '', port: 22, username: 'root',
    authType: 'password', secret: '', tag: '',
    dbType: 'mysql', database: '',
    defaultCommand: '', sftpPath: '', note: '', groupId: '', jumpConnectionId: '',
  };
}
const form = ref<FormState>(emptyForm());
watch(form, () => {
  if (testResult.value) testResult.value = null;
}, { deep: true });

/** 可选目录：与左侧资源列表同一份数据 */
const groups = ref<Array<{ id: string; name: string }>>([]);
async function loadGroups() {
  const r = await api.get<Array<{ id: string; name: string }>>('/plugin/ops-shell/groups');
  if ('data' in r) groups.value = r.data;
}

/** 跳板机候选：已有连接里可用于中转的（ssh / docker）。数据库连接没有 shell，不能当跳板 */
const conns = ref<OpsConn[]>([]);
async function loadConns() {
  const r = await api.get<OpsConn[]>('/plugin/ops-shell/connections');
  if ('data' in r) conns.value = r.data;
}
const jumpOptions = computed(() => conns.value.filter(
  (c) => c.id !== editing.value?.id && (c.type ?? 'ssh') !== 'database',
));

const secretLabel = computed(() => {
  if (form.value.type === 'database') return '密码';
  return form.value.authType === 'key' ? '私钥' : '密码';
});
const secretPlaceholder = computed(() => {
  if (form.value.type !== 'database' && form.value.authType === 'key') {
    return isEdit.value ? '留空沿用原私钥；填新值则覆盖（PEM 格式）' : 'PEM 私钥内容（OpenSSH 新格式需转 PEM）';
  }
  return isEdit.value ? '留空沿用原密码' : '密码';
});
const databaseLabel = computed(() => opsDatabaseFieldLabel(form.value.dbType));
const databasePlaceholder = computed(() => opsDatabasePlaceholder(form.value.dbType));

/** 打开弹窗：conn 传入则为编辑；preset 用于从资产栏直接进入某一种连接 */
function open(conn?: OpsConn, preset?: OpenPreset) {
  editing.value = conn ?? null;
  pendingPreset.value = preset ?? null;
  activeTab.value = 'basic';
  visible.value = true;
}

function onOpen() {
  testResult.value = null;
  void loadGroups();
  void loadConns();
  const c = editing.value;
  if (c) {
    form.value = {
      type: c.type === 'docker' || c.type === 'database' ? c.type : 'ssh',
      name: c.name, host: c.host, port: c.port, username: c.username,
      authType: c.authType || 'password', secret: '', tag: c.tag || '',
      dbType: normalizeOpsDbType(c.dbType),
      database: c.database || '',
      defaultCommand: c.defaultCommand || '', sftpPath: c.sftpPath || '', note: c.note || '',
      groupId: c.groupId || '',
      jumpConnectionId: c.jumpConnectionId || '',
    };
  } else {
    form.value = emptyForm();
    const preset = pendingPreset.value;
    if (preset?.type) form.value.type = preset.type;
    if (preset?.dbType) form.value.dbType = normalizeOpsDbType(preset.dbType);
    applyTypeDefaults(form.value.type, true);
  }
  pendingPreset.value = null;
}

function setConnType(next: OpsConnType) {
  if (isEdit.value || form.value.type === next) return;
  form.value.type = next;
  applyTypeDefaults(next, false);
}

function applyTypeDefaults(type: OpsConnType, initial: boolean) {
  const f = form.value;
  if (type === 'database') {
    if (initial || f.port === 22) f.port = defaultOpsDbPort(f.dbType);
    if (initial || f.username === 'root') f.username = '';
    if (isFileDatabase(f.dbType)) {
      f.host = '';
      f.username = '';
      f.port = 0;
    }
    return;
  }
  if (isFileDatabase(f.dbType) || f.port === 0 || initial) f.port = 22;
  if (!f.username) f.username = 'root';
}

function setDbType(next: OpsDbType) {
  if (isEdit.value || form.value.dbType === next) return;
  const f = form.value;
  const prev = f.dbType;
  if (f.port === defaultOpsDbPort(prev)) f.port = defaultOpsDbPort(next);
  f.dbType = next;
  if (isFileDatabase(next)) {
    f.host = '';
    f.username = '';
    f.port = 0;
  } else if (isFileDatabase(prev)) {
    f.port = defaultOpsDbPort(next);
    f.host = '';
    f.username = '';
  }
}

function payload() {
  const f = form.value;
  return {
    type: f.type,
    name: f.name.trim(),
    host: isSqlite.value ? '' : f.host.trim(),
    port: isSqlite.value ? 0 : f.port,
    username: isSqlite.value ? '' : f.username.trim(),
    authType: f.authType,
    secret: isSqlite.value ? '' : f.secret,
    tag: f.tag.trim() || undefined,
    dbType: f.type === 'database' ? f.dbType : undefined,
    database: f.type === 'database' ? f.database.trim() : undefined,
    defaultCommand: f.type === 'database' ? undefined : (f.defaultCommand.trim() || undefined),
    sftpPath: f.type === 'database' ? undefined : (f.sftpPath.trim() || undefined),
    note: f.note.trim() || undefined,
    groupId: f.groupId || undefined,
    // 始终下发（空串=显式清空跳板）：后端靠「字段是否存在」区分「未传」与「清空」
    jumpConnectionId: f.jumpConnectionId,
  };
}

function validationError(requireName: boolean): string {
  const f = form.value;
  if (requireName && !f.name.trim()) return '名称必填';
  if (isSqlite.value) {
    if (!f.database.trim()) return 'SQLite 文件路径必填';
    return '';
  }
  if (!f.host.trim() || !f.username.trim()) return '主机 / 用户名必填';
  if (f.type === 'database' && !f.database.trim()) return `${databaseLabel.value}必填`;
  if (!isEdit.value && !f.secret) return form.value.type !== 'database' && f.authType === 'key' ? '私钥必填' : '密码必填';
  return '';
}

/** 表单内测试：不落库，直接拿当前输入去连一次 */
async function testConnection() {
  const invalid = validationError(false);
  if (invalid) { ElMessage.warning(invalid); return; }
  testing.value = true;
  testResult.value = null;
  const body = { ...payload(), id: editing.value?.id };
  const r = await api.post<{ ok: boolean; error?: string }>('/plugin/ops-shell/connections/test', body);
  testing.value = false;
  if ('data' in r) {
    testResult.value = r.data;
    if (r.data.ok) ElMessage.success('连接正常');
    else ElMessage.error(`连接失败: ${r.data.error || '未知错误'}`);
  } else {
    testResult.value = { ok: false, error: r.error };
    ElMessage.error(r.error);
  }
}

async function submit() {
  const invalid = validationError(true);
  if (invalid) {
    ElMessage.warning(invalid);
    return;
  }
  saving.value = true;
  const r = editing.value
    ? await api.put<OpsConn>(`/plugin/ops-shell/connections/${editing.value.id}`, payload())
    : await api.post<OpsConn>('/plugin/ops-shell/connections', payload());
  saving.value = false;
  if ('error' in r) { ElMessage.error(r.error); return; }
  ElMessage.success(editing.value ? '连接已更新' : '连接已保存（密钥已加密存储）');
  visible.value = false;
  emit('saved', r.data as OpsConn);
}

defineExpose({ open });
</script>

<style scoped>
.ops-conn-dialog :deep(.el-dialog__body) {
  padding: 14px 20px 12px;
}
.ops-conn-picker {
  display: grid;
  gap: 8px;
  margin-bottom: 8px;
}
.ops-type-switch {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 3px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text) 3%, transparent);
}
.ops-type-btn {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ops-type-btn:hover:not(:disabled) { color: var(--color-text); }
.ops-type-btn.is-active {
  background: var(--color-surface);
  color: var(--color-primary);
  box-shadow: 0 1px 3px color-mix(in srgb, #000 10%, transparent);
  font-weight: 600;
}
.ops-type-btn:disabled { cursor: default; opacity: .78; }
.ops-db-picker {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.ops-picker-label {
  flex: none;
  color: var(--color-text-tertiary);
  font-size: 11px;
}
.ops-db-options {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}
.ops-db-option {
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid var(--glass-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.ops-db-option:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--color-primary) 50%, var(--glass-border));
  color: var(--color-primary);
}
.ops-db-option.is-active {
  border-color: color-mix(in srgb, var(--color-primary) 55%, transparent);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  font-weight: 600;
}
.ops-db-option:disabled { cursor: default; opacity: .55; }
.ops-db-option.is-active:disabled { opacity: 1; }

.ops-conn-form { flex: 1 1 auto; min-height: 0; }
.ops-conn-tabs :deep(.el-tabs__header) { margin-bottom: 10px; }
.ops-conn-tabs :deep(.el-tabs__nav-wrap::after) { height: 1px; }
.ops-conn-tabs :deep(.el-tabs__item) {
  height: 30px;
  padding: 0 2px;
  font-size: 12px;
}
.ops-conn-tabs :deep(.el-tabs__item + .el-tabs__item) { margin-left: 18px; }
.ops-conn-tabs :deep(.el-tabs__content) { overflow: visible; }

.ops-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 14px;
}
.ops-form-grid .is-wide { grid-column: 1 / -1; }
.ops-form-grid :deep(.el-form-item) { margin-bottom: 11px; }
.ops-form-grid :deep(.el-form-item__label) {
  height: auto;
  min-height: 18px;
  margin-bottom: 3px;
  padding: 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 18px;
}
.ops-form-grid :deep(.el-form-item.is-required .el-form-item__label::before) {
  margin-right: 3px;
}
.ops-form-grid :deep(.el-input__wrapper),
.ops-form-grid :deep(.el-select__wrapper) {
  min-height: 32px;
}
.ops-form-grid :deep(.el-form-item__error) { padding-top: 2px; }
.ops-form-grid .is-wide :deep(.el-form-item__content) { display: block; }
.ops-full-width { width: 100%; }
.ops-port-input { width: 100%; }
.ops-auth-switch { display: flex; }
.ops-auth-switch :deep(.el-radio-button) { flex: 1; }
.ops-auth-switch :deep(.el-radio-button__inner) {
  width: 100%;
  min-height: 32px;
  padding: 8px 10px;
}
.form-tip {
  display: block;
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.45;
}

.ops-test-result {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 7px;
  padding: 7px 9px;
  border-radius: 6px;
  font-size: 11.5px;
  line-height: 1.45;
  word-break: break-word;
}
.ops-test-result .el-icon { flex: none; margin-top: 1px; }
.ops-test-result.ok {
  color: var(--color-success);
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
}
.ops-test-result.err {
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 10%, transparent);
}
.ops-dialog-footer { display: flex; align-items: center; justify-content: space-between; }
.ops-dialog-footer-right { display: flex; gap: 8px; }

@media (max-width: 620px) {
  .ops-type-btn { padding: 0 5px; font-size: 11px; }
  .ops-db-picker { align-items: flex-start; flex-direction: column; gap: 5px; }
  .ops-form-grid { grid-template-columns: 1fr; }
  .ops-form-grid .is-wide { grid-column: auto; }
}
</style>
