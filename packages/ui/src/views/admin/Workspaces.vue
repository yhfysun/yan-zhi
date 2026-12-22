<template>
  <div class="platform-ws-page">
    <header class="pws-head">
      <div>
        <span class="pws-eyebrow">PLATFORM ADMIN</span>
        <h1>企业管理</h1>
        <p>内置超级管理员管理所有企业空间。进入某个企业后，再配置该企业的登录页、模块和成员。</p>
      </div>
      <div class="pws-head-actions">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" :icon="Plus" @click="openCreate">创建企业</el-button>
      </div>
    </header>

    <div v-loading="loading" class="pws-grid">
      <article v-for="ws in workspaces" :key="ws.id" class="pws-card">
        <div class="pws-card-top">
          <div class="pws-logo" :style="{ background: ws.primaryColor || '#14705a' }">
            <img v-if="ws.logoUrl" :src="resolveWorkspaceAssetUrl(ws.logoUrl)" alt="" />
            <span v-else>{{ (ws.name || '企').slice(0, 1) }}</span>
          </div>
          <div class="pws-title">
            <div class="pws-name-line">
              <strong>{{ ws.name }}</strong>
              <el-tag v-if="ws.id === 'ws_default'" size="small" effect="plain">默认</el-tag>
            </div>
            <code>/{{ ws.slug }}/login</code>
          </div>
          <el-dropdown trigger="click">
            <button class="pws-more" type="button" aria-label="更多操作"><el-icon><MoreFilled /></el-icon></button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item @click="openEdit(ws)">编辑企业</el-dropdown-item>
                <el-dropdown-item :disabled="ws.id === 'ws_default'" @click="removeWorkspace(ws)">删除企业</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
        <p class="pws-desc">{{ ws.loginTitle || '企业登录页' }} · {{ ws.loginSubtitle || '企业账号登录后进入当前空间' }}</p>
        <dl class="pws-metrics">
          <div><dt>成员</dt><dd>{{ ws.memberCount }}</dd></div>
          <div><dt>模块</dt><dd>{{ ws.enabledModules?.length || 0 }}</dd></div>
          <div><dt>状态</dt><dd>{{ ws.status === 'disabled' ? '停用' : '启用' }}</dd></div>
        </dl>
        <div class="pws-card-actions">
          <el-button type="primary" plain :icon="Setting" @click="enterWorkspace(ws)">进入企业空间</el-button>
          <el-button :icon="EditPen" @click="openEdit(ws)">编辑</el-button>
        </div>
      </article>
    </div>

    <el-dialog v-model="dialog" :title="editing ? '编辑企业' : '创建企业'" width="520px" append-to-body>
      <el-form label-position="top">
        <div class="pws-form-grid">
          <el-form-item label="企业名称">
            <el-input v-model="form.name" maxlength="60" placeholder="例如：言智科技" />
          </el-form-item>
          <el-form-item label="企业编码">
            <el-input v-model="form.slug" maxlength="40" placeholder="tianting">
              <template #prepend>/</template>
            </el-input>
          </el-form-item>
        </div>
        <div class="pws-form-grid">
          <el-form-item label="登录页标题">
            <el-input v-model="form.loginTitle" maxlength="80" placeholder="登录企业空间" />
          </el-form-item>
          <el-form-item label="品牌主色">
            <el-input v-model="form.primaryColor" placeholder="#14705a" />
          </el-form-item>
        </div>
        <el-form-item label="登录页说明">
          <el-input v-model="form.loginSubtitle" maxlength="160" placeholder="使用企业账号登录，进入当前工作空间" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Plus, Setting, EditPen, MoreFilled } from '@element-plus/icons-vue';
import { useAuthStore } from '../../stores/auth';
import { resolveWorkspaceAssetUrl, workspaceApi, type PlatformWorkspace } from '../../api/workspace';

const authStore = useAuthStore();
const loading = ref(false);
const saving = ref(false);
const workspaces = ref<PlatformWorkspace[]>([]);
const dialog = ref(false);
const editing = ref<PlatformWorkspace | null>(null);
const form = ref({ name: '', slug: '', primaryColor: '#14705a', loginTitle: '', loginSubtitle: '' });

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await workspaceApi.platformList();
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    workspaces.value = result.data.workspaces || [];
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  editing.value = null;
  form.value = { name: '', slug: '', primaryColor: '#14705a', loginTitle: '', loginSubtitle: '' };
  dialog.value = true;
}

function openEdit(ws: PlatformWorkspace): void {
  editing.value = ws;
  form.value = {
    name: ws.name,
    slug: ws.slug,
    primaryColor: ws.primaryColor || '#14705a',
    loginTitle: ws.loginTitle || '',
    loginSubtitle: ws.loginSubtitle || '',
  };
  dialog.value = true;
}

async function save(): Promise<void> {
  if (!form.value.name.trim() || !form.value.slug.trim()) {
    ElMessage.warning('请填写企业名称和企业编码');
    return;
  }
  saving.value = true;
  try {
    const result = editing.value
      ? await workspaceApi.platformUpdate(editing.value.id, form.value)
      : await workspaceApi.platformCreate(form.value);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    dialog.value = false;
    ElMessage.success(editing.value ? '企业已更新' : '企业已创建');
    await load();
  } finally {
    saving.value = false;
  }
}

async function removeWorkspace(ws: PlatformWorkspace): Promise<void> {
  const ok = await ElMessageBox.confirm(`确定删除“${ws.name}”？`, '删除企业', {
    type: 'warning',
    confirmButtonText: '删除',
    cancelButtonText: '取消',
  }).catch(() => false);
  if (!ok) return;
  const result = await workspaceApi.platformDelete(ws.id);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  ElMessage.success('企业已删除');
  await load();
}

function enterWorkspace(ws: PlatformWorkspace): void {
  authStore.switchWorkspace(ws.id);
  window.location.hash = '#/admin/workspace';
  window.location.reload();
}

onMounted(load);
</script>

<style scoped>
.platform-ws-page { min-height: 100%; padding: 4px 4px 32px; }
.pws-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; margin-bottom: 20px; }
.pws-eyebrow { font-size: 10px; font-weight: 700; letter-spacing: .12em; color: var(--color-text-tertiary); }
.pws-head h1 { margin: 2px 0 4px; font-size: 23px; color: var(--color-text); }
.pws-head p { margin: 0; max-width: 700px; color: var(--color-text-secondary); font-size: 13px; }
.pws-head-actions { display: flex; gap: 8px; flex: none; }
.pws-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.pws-card {
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: 0 1px 2px rgba(16, 24, 40, .03), 0 12px 28px -24px rgba(16, 24, 40, .32);
}
.pws-card-top { display: flex; align-items: flex-start; gap: 11px; }
.pws-logo { width: 42px; height: 42px; flex: none; display: grid; place-items: center; overflow: hidden; border-radius: 11px; color: #fff; font-weight: 800; }
.pws-logo img { width: 100%; height: 100%; object-fit: contain; background: var(--color-surface); }
.pws-title { flex: 1; min-width: 0; }
.pws-name-line { display: flex; align-items: center; gap: 7px; }
.pws-name-line strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text); font-size: 15px; }
.pws-title code { display: inline-block; margin-top: 4px; color: var(--color-text-tertiary); font-size: 11px; }
.pws-more { width: 32px; height: 32px; display: grid; place-items: center; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-secondary); cursor: pointer; }
.pws-more:hover { background: var(--color-surface-hover); }
.pws-desc { min-height: 40px; margin: 13px 0; color: var(--color-text-secondary); font-size: 12px; line-height: 1.6; }
.pws-metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0 0 14px; }
.pws-metrics div { padding: 8px; border-radius: 8px; background: var(--color-surface-hover); }
.pws-metrics dt { color: var(--color-text-tertiary); font-size: 10px; }
.pws-metrics dd { margin: 3px 0 0; color: var(--color-text); font-size: 13px; font-weight: 650; }
.pws-card-actions { display: flex; gap: 8px; }
.pws-card-actions .el-button { flex: 1; margin: 0; }
.pws-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
@media (max-width: 1100px) { .pws-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) {
  .pws-head { flex-direction: column; }
  .pws-head-actions { width: 100%; }
  .pws-grid { grid-template-columns: 1fr; }
  .pws-form-grid { grid-template-columns: 1fr; gap: 0; }
}
</style>
