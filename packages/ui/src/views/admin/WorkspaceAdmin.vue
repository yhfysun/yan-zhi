<template>
  <div class="workspace-admin-page">
    <header class="ws-page-head">
      <div class="ws-page-title">
        <span class="ws-title-icon"><el-icon :size="21"><OfficeBuilding /></el-icon></span>
        <div>
          <span class="ws-eyebrow">ENTERPRISE WORKSPACE</span>
          <h1>{{ workspace?.name || '企业空间设置' }}</h1>
          <p>配置企业登录页、启用模块和成员角色。企业管理员只能管理当前企业。</p>
        </div>
      </div>
      <div class="ws-head-actions">
        <span class="ws-role-chip">{{ roleLabel }}</span>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button v-if="activeTab !== 'members'" type="primary" :loading="saving" @click="saveSettings">保存设置</el-button>
      </div>
    </header>

    <nav class="ws-tabs" aria-label="企业空间设置">
      <button type="button" :class="{ active: activeTab === 'branding' }" @click="activeTab = 'branding'">
        <el-icon><Brush /></el-icon><span>品牌与登录页</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'modules' }" @click="activeTab = 'modules'">
        <el-icon><Grid /></el-icon><span>功能模块</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'store' }" @click="activeTab = 'store'">
        <el-icon><Shop /></el-icon><span>商城管理</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'members' }" @click="activeTab = 'members'">
        <el-icon><User /></el-icon><span>成员与角色</span>
      </button>
    </nav>

    <div v-loading="loading" class="ws-body">
      <template v-if="activeTab === 'branding'">
        <div class="ws-branding-grid">
          <section class="ws-panel ws-form-panel">
            <div class="ws-panel-head">
              <div><h2>企业品牌</h2><p>登录页、侧栏和移动端会使用这里的名称与主色。</p></div>
            </div>
            <el-form label-position="top" class="ws-form">
              <div class="ws-form-grid">
                <el-form-item label="企业名称">
                  <el-input v-model="form.name" maxlength="60" placeholder="例如：言智科技" />
                </el-form-item>
                <el-form-item label="企业编码">
                  <el-input v-model="form.slug" maxlength="40" placeholder="tianting">
                    <template #prepend>/</template>
                  </el-input>
                </el-form-item>
              </div>
              <div class="ws-form-grid">
                <el-form-item label="企业 Logo">
                  <div class="ws-logo-editor">
                    <div class="ws-logo-preview">
                      <img v-if="formLogoPreview" :src="formLogoPreview" alt="" />
                      <span v-else>{{ (form.name || '言').slice(0, 1) }}</span>
                    </div>
                    <div class="ws-logo-controls">
                      <div class="ws-logo-buttons">
                        <el-button :icon="Upload" @click="logoInput?.click()">上传 Logo</el-button>
                        <el-button v-if="formLogoPreview" :icon="Delete" @click="form.logoUrl = ''">清除</el-button>
                        <input
                          ref="logoInput"
                          class="ws-hidden-input"
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          @change="onLogoPick"
                        />
                      </div>
                      <small>支持 PNG、JPG、WebP、GIF，单张不超过 1.5MB；建议使用方形透明底图片。</small>
                    </div>
                  </div>
                  <el-input
                    v-if="!isManagedLogo"
                    v-model="form.logoUrl"
                    placeholder="或填写图片地址 https://example.com/logo.png"
                    clearable
                  />
                  <div v-else class="ws-logo-managed">已上传企业 Logo，保存后登录页和桌面、Web、移动端导航会同步使用。</div>
                </el-form-item>
                <el-form-item label="品牌主色">
                  <div class="ws-color-field">
                    <input v-model="form.primaryColor" type="color" aria-label="选择品牌主色" />
                    <el-input v-model="form.primaryColor" placeholder="#14705a" />
                  </div>
                </el-form-item>
              </div>
              <el-form-item label="登录页标题">
                <el-input v-model="form.loginTitle" maxlength="80" placeholder="登录企业空间" />
              </el-form-item>
              <el-form-item label="登录页说明">
                <el-input v-model="form.loginSubtitle" maxlength="160" placeholder="使用企业账号登录，进入当前工作空间" />
              </el-form-item>
              <div class="ws-form-grid">
                <el-form-item label="登录页背景图（可选）">
                  <el-input v-model="form.backgroundUrl" placeholder="https://example.com/background.jpg" clearable />
                </el-form-item>
                <el-form-item label="客服或管理员联系方式">
                  <el-input v-model="form.supportContact" maxlength="120" placeholder="邮箱、电话或企业微信" clearable />
                </el-form-item>
              </div>
              <div class="ws-inline-note">
                <el-icon><InfoFilled /></el-icon>
                <span>只支持配置图片、文字和颜色，不开放任意 HTML/JS，避免企业登录页成为注入入口。</span>
              </div>
            </el-form>
          </section>

          <aside class="ws-preview-wrap">
            <div class="ws-preview-label">登录页实时预览</div>
            <div class="login-preview" :style="previewStyle">
              <div class="lp-bg" />
              <div class="lp-card">
                <div class="lp-logo">
                  <img v-if="formLogoPreview" :src="formLogoPreview" alt="" />
                  <span v-else>{{ (form.name || '言').slice(0, 1) }}</span>
                </div>
                <h3>{{ form.loginTitle || '登录企业空间' }}</h3>
                <p>{{ form.loginSubtitle || '使用企业账号登录，进入当前工作空间' }}</p>
                <div class="lp-field">企业账号</div>
                <div class="lp-field">密码</div>
                <div class="lp-button">登录</div>
                <small>{{ form.name || '企业空间' }} · 由言智提供支持</small>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <template v-else-if="activeTab === 'modules'">
        <section class="ws-panel">
          <div class="ws-panel-head">
            <div>
              <h2>企业启用模块</h2>
              <p>普通成员可用的模式跟随这里启用的模块；关闭后不会出现在该企业的导航中。</p>
            </div>
            <span class="ws-count">{{ enabledCount }} / {{ modules.length }} 已启用</span>
          </div>
          <div class="ws-module-grid">
            <article v-for="m in modules" :key="m.key" class="ws-module-card" :class="{ enabled: isModuleEnabled(m.key) }">
              <div class="ws-module-main">
                <div class="ws-module-title">
                  <strong>{{ m.label }}</strong>
                  <span v-if="m.key === 'office'" class="ws-fixed-tag">必需</span>
                </div>
                <p>{{ m.description }}</p>
                <div class="ws-platforms">
                  <span v-for="p in m.platforms" :key="p">{{ platformLabel(p) }}</span>
                </div>
              </div>
              <el-switch
                :model-value="isModuleEnabled(m.key)"
                :disabled="m.key === 'office'"
                @change="(v: string | number | boolean) => setModuleEnabled(m.key, !!v)"
              />
            </article>
          </div>
          <div class="ws-feature-gate">
            <div>
              <strong>智造设计 · 专业模式</strong>
              <p>默认关闭。开启后，本企业成员才能在智造设计里切换到专业模式。</p>
            </div>
            <el-switch v-model="form.designStudioProEnabled" />
          </div>
        </section>
      </template>

      <template v-else-if="activeTab === 'store'">
        <div class="ws-store-grid">
          <section class="ws-panel">
            <div class="ws-panel-head">
              <div>
                <h2>官方默认商城</h2>
                <p>控制本企业是否上架官方默认智能体、技能和工具商城。</p>
              </div>
              <el-switch v-model="form.officialMarketplaceEnabled" />
            </div>
            <div class="ws-inline-note">
              <el-icon><InfoFilled /></el-icon>
              <span>官方默认内容只由超级管理员新增和维护；本地修改或删除不会影响官方版本，成员可随时从官方商城重新拉取副本。</span>
            </div>
          </section>

          <section class="ws-panel">
            <div class="ws-panel-head">
              <div>
                <h2>企业商城</h2>
                <p>企业管理员创建商城，成员推送自己的条目，其他成员拉取后使用。</p>
              </div>
              <span class="ws-count">{{ marketChannels.length }} 个</span>
            </div>

            <div class="ws-channel-create">
              <el-select v-model="channelForm.kind" style="width: 112px">
                <el-option label="智能体" value="agent" />
                <el-option label="技能" value="skill" />
                <el-option label="工具" value="tool" />
              </el-select>
              <el-input v-model="channelForm.name" maxlength="60" placeholder="商城名称" />
              <el-button type="primary" :icon="Plus" :loading="channelBusy" @click="createMarketChannel">新建商城</el-button>
            </div>

            <div class="ws-channel-list">
              <article v-for="channel in marketChannels" :key="channel.id" class="ws-channel-card">
                <div class="ws-channel-main">
                  <div class="ws-channel-name">
                    <strong>{{ channel.name }}</strong>
                    <el-tag size="small" :type="channel.scope === 'official' ? 'primary' : 'success'">
                      {{ channel.scope === 'official' ? '官方默认' : marketKindLabel(channel.kind) }}
                    </el-tag>
                    <el-tag v-if="channel.scope === 'workspace' && !channel.enabled" size="small" type="info">已停用</el-tag>
                  </div>
                  <small>{{ channel.description || '暂无说明' }} · {{ channel.listingCount }} 个条目</small>
                </div>
                <el-switch
                  v-if="channel.canManage"
                  :model-value="channel.enabled"
                  @change="(value: string | number | boolean) => toggleMarketChannel(channel, !!value)"
                />
                <el-button
                  v-if="channel.canManage && channel.scope === 'workspace'"
                  text
                  type="danger"
                  :icon="Delete"
                  aria-label="删除商城"
                  @click="removeMarketChannel(channel)"
                />
              </article>
              <div v-if="!marketChannels.length" class="ws-empty">还没有企业商城。</div>
            </div>
          </section>
        </div>
      </template>

      <template v-else>
        <section class="ws-panel">
          <div class="ws-panel-head">
            <div>
              <h2>企业成员</h2>
              <p>企业管理员可管理成员；普通成员使用本企业已启用模块，并保留个人模型配置和基础设置。</p>
            </div>
            <el-button type="primary" :icon="Plus" @click="openAddMember">新增成员</el-button>
          </div>

          <div class="ws-member-tools">
            <el-button :icon="Link" :loading="inviteLoading" @click="createInvite">生成邀请码</el-button>
            <div v-if="inviteCode" class="ws-invite-code">
              <span>邀请码</span>
              <code>{{ inviteCode }}</code>
              <el-button text :icon="CopyDocument" @click="copyInvite">复制</el-button>
            </div>
          </div>

          <div class="ws-member-list">
            <article v-for="member in members" :key="member.id" class="ws-member-card">
              <span class="ws-member-avatar" :title="member.username">{{ userAvatarLabel(member) }}</span>
              <div class="ws-member-main">
                <div class="ws-member-name">
                  <strong>{{ member.displayName || member.username }}</strong>
                  <span v-if="member.displayName && member.displayName !== member.username">{{ member.username }}</span>
                </div>
                <small>{{ member.email || '未填写邮箱' }} · 加入于 {{ formatDate(member.joinedAt) }}</small>
              </div>
              <el-select
                :model-value="member.role"
                class="ws-role-select"
                :disabled="member.id === authStore.user?.id"
                @change="(v: string) => changeRole(member, v as 'tenant_admin' | 'member')"
              >
                <el-option label="企业管理员" value="tenant_admin" />
                <el-option label="普通成员" value="member" />
              </el-select>
              <el-button
                text
                type="danger"
                :icon="Delete"
                :disabled="member.id === authStore.user?.id"
                aria-label="移出成员"
                @click="removeMember(member)"
              />
            </article>
            <div v-if="!members.length" class="ws-empty">暂无成员，点击“新增成员”添加账号。</div>
          </div>
        </section>
      </template>
    </div>

    <el-dialog v-model="memberDialog" title="新增企业成员" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="登录账号">
          <el-input v-model="memberForm.username" placeholder="3-32 位账号" />
        </el-form-item>
        <el-form-item label="显示名称">
          <el-input v-model="memberForm.displayName" placeholder="例如：张三" />
        </el-form-item>
        <el-form-item label="邮箱（可选）">
          <el-input v-model="memberForm.email" placeholder="name@company.com" />
        </el-form-item>
        <el-form-item label="初始密码">
          <el-input v-model="memberForm.password" type="password" show-password placeholder="至少 6 位" />
        </el-form-item>
        <el-form-item label="角色">
          <el-radio-group v-model="memberForm.role">
            <el-radio-button value="member">普通成员</el-radio-button>
            <el-radio-button value="tenant_admin">企业管理员</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="memberDialog = false">取消</el-button>
        <el-button type="primary" :loading="memberSaving" @click="addMember">创建成员</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  OfficeBuilding, Brush, Grid, User, Plus, Link, CopyDocument, Delete,
  InfoFilled, Refresh, Upload, Shop,
} from '@element-plus/icons-vue';
import { useAuthStore } from '../../stores/auth';
import { userAvatarLabel } from '../../utils/userIdentity';
import {
  marketplaceHubApi,
  type MarketChannel,
  type MarketItemType,
} from '../../api/marketplace-hub';
import {
  resolveWorkspaceAssetUrl,
  workspaceApi,
  type WorkspaceBranding,
  type WorkspaceMember,
  type WorkspaceModule,
} from '../../api/workspace';

const authStore = useAuthStore();
const loading = ref(false);
const saving = ref(false);
const activeTab = ref<'branding' | 'modules' | 'store' | 'members'>('branding');
const workspace = ref<WorkspaceBranding | null>(null);
const modules = ref<WorkspaceModule[]>([]);
const role = ref<'super_admin' | 'tenant_admin' | 'member'>('member');
const members = ref<WorkspaceMember[]>([]);
const logoInput = ref<HTMLInputElement | null>(null);
const form = ref({
  name: '',
  slug: '',
  logoUrl: '',
  primaryColor: '#14705a',
  loginTitle: '',
  loginSubtitle: '',
  backgroundUrl: '',
  supportContact: '',
  enabledModules: [] as string[],
  officialMarketplaceEnabled: true,
  designStudioProEnabled: false,
});
const marketChannels = ref<MarketChannel[]>([]);
const channelBusy = ref(false);
const channelForm = ref<{ kind: MarketItemType; name: string }>({ kind: 'agent', name: '' });
const memberDialog = ref(false);
const memberSaving = ref(false);
const memberForm = ref({
  username: '',
  displayName: '',
  email: '',
  password: '',
  role: 'member' as 'tenant_admin' | 'member',
});
const inviteLoading = ref(false);
const inviteCode = ref('');

const roleLabel = computed(() => {
  if (role.value === 'super_admin') return '超级管理员视角';
  if (role.value === 'tenant_admin') return '企业管理员';
  return '普通成员';
});
const enabledCount = computed(() => modules.value.filter((m) => form.value.enabledModules.includes(m.key)).length);
const previewStyle = computed(() => ({
  '--tenant-color': form.value.primaryColor || '#14705a',
  '--tenant-bg': form.value.backgroundUrl ? `url("${form.value.backgroundUrl}")` : 'none',
}));
const formLogoPreview = computed(() => resolveWorkspaceAssetUrl(form.value.logoUrl));
const isManagedLogo = computed(() =>
  form.value.logoUrl.startsWith('data:image/') || form.value.logoUrl.startsWith('/api/public/workspaces/'),
);

function onLogoPick(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const allowed = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  if (!allowed.has(file.type)) {
    ElMessage.warning('Logo 仅支持 PNG、JPG、WebP、GIF 图片');
    return;
  }
  if (file.size > 1.5 * 1024 * 1024) {
    ElMessage.warning('Logo 图片不能超过 1.5MB');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => { form.value.logoUrl = String(reader.result || ''); };
  reader.onerror = () => ElMessage.warning('Logo 图片读取失败');
  reader.readAsDataURL(file);
}

function applyWorkspace(ws: WorkspaceBranding | null): void {
  if (!ws) return;
  workspace.value = ws;
  form.value = {
    name: ws.name || '',
    slug: ws.slug || '',
    logoUrl: ws.logoUrl || '',
    primaryColor: ws.primaryColor || '#14705a',
    loginTitle: ws.loginTitle || '',
    loginSubtitle: ws.loginSubtitle || '',
    backgroundUrl: ws.backgroundUrl || '',
    supportContact: ws.supportContact || '',
    enabledModules: [...(ws.enabledModules || [])],
    officialMarketplaceEnabled: ws.settings?.officialMarketplaceEnabled !== false,
    designStudioProEnabled: ws.settings?.designStudioProEnabled === true,
  };
}

function marketKindLabel(kind: MarketItemType): string {
  if (kind === 'agent') return '智能体商城';
  if (kind === 'skill') return '技能商城';
  return '工具商城';
}

async function loadMarketChannels(): Promise<void> {
  const result = await marketplaceHubApi.listChannels();
  if ('error' in result) {
    ElMessage.error(result.error || '商城加载失败');
    return;
  }
  marketChannels.value = result.data.items || [];
}

async function createMarketChannel(): Promise<void> {
  if (!channelForm.value.name.trim()) {
    ElMessage.warning('请输入商城名称');
    return;
  }
  channelBusy.value = true;
  try {
    const result = await marketplaceHubApi.createChannel({
      kind: channelForm.value.kind,
      name: channelForm.value.name.trim(),
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    channelForm.value.name = '';
    await loadMarketChannels();
    ElMessage.success('企业商城已创建');
  } finally {
    channelBusy.value = false;
  }
}

async function toggleMarketChannel(channel: MarketChannel, enabled: boolean): Promise<void> {
  const result = await marketplaceHubApi.updateChannel(channel.id, { enabled });
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  await loadMarketChannels();
}

async function removeMarketChannel(channel: MarketChannel): Promise<void> {
  const ok = await ElMessageBox.confirm(`删除商城“${channel.name}”？`, '删除商城', {
    type: 'warning',
    confirmButtonText: '删除',
    cancelButtonText: '取消',
  }).catch(() => false);
  if (!ok) return;
  const result = await marketplaceHubApi.deleteChannel(channel.id);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  await loadMarketChannels();
  ElMessage.success('商城已删除');
}

function isModuleEnabled(key: string): boolean {
  return key === 'office' || form.value.enabledModules.includes(key);
}

function setModuleEnabled(key: string, enabled: boolean): void {
  if (key === 'office') return;
  const next = new Set(form.value.enabledModules);
  if (enabled) next.add(key);
  else next.delete(key);
  next.add('office');
  form.value.enabledModules = [...next];
}

function platformLabel(p: string): string {
  if (p === 'desktop') return '桌面端';
  if (p === 'mobile') return '手机端';
  return 'Web';
}

function formatDate(v: number): string {
  return v ? new Date(v).toLocaleDateString('zh-CN') : '-';
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await workspaceApi.current();
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    role.value = result.data.role;
    modules.value = result.data.modules || [];
    applyWorkspace(result.data.workspace);
    if (activeTab.value === 'members') await loadMembers();
    if (activeTab.value === 'store') await loadMarketChannels();
  } finally {
    loading.value = false;
  }
}

async function loadMembers(): Promise<void> {
  const result = await workspaceApi.members();
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  members.value = result.data.members || [];
}

async function saveSettings(): Promise<void> {
  if (!workspace.value) return;
  saving.value = true;
  try {
    const result = await workspaceApi.updateCurrent({
      name: form.value.name,
      slug: form.value.slug,
      logoUrl: form.value.logoUrl,
      primaryColor: form.value.primaryColor,
      loginTitle: form.value.loginTitle,
      loginSubtitle: form.value.loginSubtitle,
      backgroundUrl: form.value.backgroundUrl,
      supportContact: form.value.supportContact,
      enabledModules: form.value.enabledModules,
      settings: {
        ...(workspace.value.settings || {}),
        officialMarketplaceEnabled: form.value.officialMarketplaceEnabled,
        designStudioProEnabled: form.value.designStudioProEnabled,
      },
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    applyWorkspace(result.data.workspace);
    authStore.updateWorkspaceInfo(result.data.workspace);
    ElMessage.success('企业空间设置已保存');
  } finally {
    saving.value = false;
  }
}

function openAddMember(): void {
  memberForm.value = { username: '', displayName: '', email: '', password: '', role: 'member' };
  memberDialog.value = true;
}

async function addMember(): Promise<void> {
  if (!memberForm.value.username.trim() || memberForm.value.username.trim().length < 3) {
    ElMessage.warning('请输入至少 3 位登录账号');
    return;
  }
  if (memberForm.value.password.length < 6) {
    ElMessage.warning('初始密码至少 6 位');
    return;
  }
  memberSaving.value = true;
  try {
    const result = await workspaceApi.addMember({
      username: memberForm.value.username.trim(),
      displayName: memberForm.value.displayName.trim() || memberForm.value.username.trim(),
      email: memberForm.value.email.trim() || undefined,
      password: memberForm.value.password,
      role: memberForm.value.role,
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    members.value = result.data.members || [];
    memberDialog.value = false;
    ElMessage.success('成员已添加');
  } finally {
    memberSaving.value = false;
  }
}

async function changeRole(member: WorkspaceMember, next: 'tenant_admin' | 'member'): Promise<void> {
  const result = await workspaceApi.setMemberRole(member.id, next);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  members.value = result.data.members || [];
  ElMessage.success('成员角色已更新');
}

async function removeMember(member: WorkspaceMember): Promise<void> {
  const ok = await ElMessageBox.confirm(
    `确定将“${member.displayName || member.username}”移出当前企业空间？`,
    '移出成员',
    { type: 'warning', confirmButtonText: '移出', cancelButtonText: '取消' },
  ).catch(() => false);
  if (!ok) return;
  const result = await workspaceApi.removeMember(member.id);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  members.value = result.data.members || [];
  ElMessage.success('已移出企业空间');
}

async function createInvite(): Promise<void> {
  inviteLoading.value = true;
  try {
    const result = await workspaceApi.createInvite({ role: 'member', expiresInHours: 168, maxUses: 20 });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    inviteCode.value = result.data.invite.code;
  } finally {
    inviteLoading.value = false;
  }
}

async function copyInvite(): Promise<void> {
  try {
    await navigator.clipboard.writeText(inviteCode.value);
    ElMessage.success('邀请码已复制');
  } catch {
    ElMessage.warning('复制失败，请手动选择邀请码');
  }
}

onMounted(async () => {
  await load();
});

watch(activeTab, (tab) => {
  if (tab === 'members') void loadMembers();
  if (tab === 'store') void loadMarketChannels();
});
</script>

<style scoped>
.workspace-admin-page {
  min-height: 100%;
  padding: 4px 4px 32px;
}
.ws-page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 20px;
}
.ws-page-title { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
.ws-title-icon {
  flex: none;
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.ws-eyebrow { font-size: 10px; font-weight: 700; letter-spacing: .12em; color: var(--color-text-tertiary); }
.ws-page-title h1 { margin: 2px 0 4px; font-size: 23px; line-height: 1.25; color: var(--color-text); }
.ws-page-title p { margin: 0; color: var(--color-text-secondary); font-size: 13px; }
.ws-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.ws-role-chip {
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 600;
}
.ws-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  background: var(--color-surface-hover);
}
.ws-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: var(--ctl-h);
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.ws-tabs button.active { background: var(--color-surface); color: var(--color-primary); box-shadow: 0 1px 3px rgba(16, 24, 40, .1); }
.ws-body { min-height: 360px; }
.ws-branding-grid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(300px, .75fr); gap: 18px; align-items: start; }
.ws-panel {
  padding: 18px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: 0 1px 2px rgba(16, 24, 40, .03), 0 10px 24px -20px rgba(16, 24, 40, .25);
}
.ws-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.ws-panel-head h2 { margin: 0 0 4px; font-size: 16px; color: var(--color-text); }
.ws-panel-head p { margin: 0; color: var(--color-text-secondary); font-size: 12px; }
.ws-count { flex: none; padding: 4px 9px; border-radius: 999px; background: var(--color-primary-soft); color: var(--color-primary); font-size: 11px; font-weight: 700; }
.ws-form-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; }
.ws-form :deep(.el-form-item__label) { font-size: 12px; color: var(--color-text-secondary); }
.ws-logo-editor { display: flex; align-items: center; gap: 12px; width: 100%; }
.ws-logo-preview {
  width: 58px;
  height: 58px;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 13px;
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
  color: var(--color-primary);
  font-size: 20px;
  font-weight: 800;
}
.ws-logo-preview img { width: 100%; height: 100%; display: block; object-fit: contain; background: var(--color-surface); }
.ws-logo-controls { min-width: 0; flex: 1; }
.ws-logo-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.ws-logo-buttons :deep(.el-button + .el-button) { margin-left: 0; }
.ws-logo-controls small { display: block; margin-top: 7px; color: var(--color-text-tertiary); font-size: 11px; line-height: 1.45; }
.ws-hidden-input { display: none; }
.ws-logo-managed {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 5%, var(--color-surface));
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.ws-color-field { display: flex; gap: 8px; width: 100%; }
.ws-color-field input[type="color"] { width: 42px; height: 32px; padding: 2px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); cursor: pointer; }
.ws-inline-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.6;
}
.ws-inline-note .el-icon { margin-top: 2px; color: var(--color-primary); }
.ws-store-grid { display: grid; grid-template-columns: minmax(260px, .7fr) minmax(0, 1.3fr); gap: 16px; align-items: start; }
.ws-channel-create { display: flex; gap: 8px; margin-bottom: 12px; }
.ws-channel-create .el-input { flex: 1; min-width: 0; }
.ws-channel-list { display: flex; flex-direction: column; gap: 8px; }
.ws-channel-card {
  display: flex; align-items: center; gap: 10px; padding: 10px 12px;
  border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface);
}
.ws-channel-main { flex: 1; min-width: 0; }
.ws-channel-name { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.ws-channel-name strong { color: var(--color-text); font-size: 13px; }
.ws-channel-main small { display: block; margin-top: 4px; color: var(--color-text-tertiary); font-size: 11px; }
.ws-preview-wrap { position: sticky; top: 12px; }
.ws-preview-label { margin: 0 0 8px 2px; color: var(--color-text-tertiary); font-size: 11px; font-weight: 700; }
.login-preview {
  position: relative;
  min-height: 410px;
  overflow: hidden;
  display: grid;
  place-items: center;
  padding: 24px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--tenant-color) 9%, var(--color-surface));
}
.lp-bg { position: absolute; inset: 0; background-image: var(--tenant-bg); background-size: cover; background-position: center; opacity: .16; }
.lp-card {
  position: relative;
  width: min(100%, 270px);
  padding: 24px 20px 18px;
  border: 1px solid color-mix(in srgb, var(--tenant-color) 18%, var(--color-border));
  border-radius: 14px;
  background: var(--color-surface);
  box-shadow: 0 18px 40px -24px color-mix(in srgb, var(--tenant-color) 48%, transparent);
  text-align: center;
}
.lp-logo {
  width: 46px;
  height: 46px;
  margin: 0 auto 12px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 12px;
  background: var(--tenant-color);
  color: #fff;
  font-size: 19px;
  font-weight: 800;
}
.lp-logo img { width: 100%; height: 100%; object-fit: contain; background: var(--color-surface); }
.lp-card h3 { margin: 0 0 5px; font-size: 16px; color: var(--color-text); }
.lp-card p { min-height: 34px; margin: 0 0 14px; color: var(--color-text-secondary); font-size: 11px; line-height: 1.5; }
.lp-field { height: 32px; margin: 8px 0; padding: 0 10px; display: flex; align-items: center; border: 1px solid var(--color-border); border-radius: 8px; color: var(--color-text-tertiary); font-size: 11px; }
.lp-button { height: var(--ctl-h); margin-top: 12px; display: grid; place-items: center; border-radius: 8px; background: var(--tenant-color); color: #fff; font-size: 12px; font-weight: 700; }
.lp-card small { display: block; margin-top: 12px; color: var(--color-text-tertiary); font-size: 10px; }
.ws-module-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.ws-feature-gate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-top: 16px;
  padding: 15px 16px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-bg);
}
.ws-feature-gate strong { font-size: 13px; }
.ws-feature-gate p { margin: 4px 0 0; color: var(--color-text-tertiary); font-size: 12px; }
.ws-module-card {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  transition: border-color .16s ease, background .16s ease;
}
.ws-module-card.enabled { border-color: color-mix(in srgb, var(--color-primary) 32%, var(--color-border)); background: color-mix(in srgb, var(--color-primary) 4%, var(--color-surface)); }
.ws-module-title { display: flex; align-items: center; gap: 7px; }
.ws-module-title strong { font-size: 13px; color: var(--color-text); }
.ws-fixed-tag { padding: 1px 6px; border-radius: 999px; background: var(--color-primary-soft); color: var(--color-primary); font-size: 10px; }
.ws-module-main p { margin: 6px 0 9px; color: var(--color-text-secondary); font-size: 12px; line-height: 1.55; }
.ws-platforms { display: flex; flex-wrap: wrap; gap: 5px; }
.ws-platforms span { padding: 1px 6px; border-radius: 5px; background: var(--color-surface-hover); color: var(--color-text-tertiary); font-size: 10px; }
.ws-member-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
.ws-invite-code { display: inline-flex; align-items: center; gap: 8px; padding: 4px 8px 4px 10px; border: 1px dashed var(--color-border-strong); border-radius: 8px; color: var(--color-text-secondary); font-size: 12px; }
.ws-invite-code code { color: var(--color-primary); font-family: var(--font-mono); font-weight: 700; letter-spacing: .06em; }
.ws-member-list { display: flex; flex-direction: column; gap: 8px; }
.ws-member-card { display: flex; align-items: center; gap: 11px; padding: 11px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface); }
.ws-member-avatar { width: 36px; height: 36px; flex: none; display: grid; place-items: center; border-radius: 10px; background: var(--color-primary-soft); color: var(--color-primary); font-weight: 700; }
.ws-member-main { flex: 1; min-width: 0; }
.ws-member-name { display: flex; align-items: baseline; gap: 7px; }
.ws-member-name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text); font-size: 13px; }
.ws-member-name span { color: var(--color-text-tertiary); font-size: 11px; }
.ws-member-main small { display: block; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-tertiary); font-size: 11px; }
.ws-role-select { width: 126px; flex: none; }
.ws-empty { padding: 30px 12px; text-align: center; color: var(--color-text-tertiary); font-size: 13px; }
@media (max-width: 1100px) { .ws-module-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 860px) {
  .ws-page-head { flex-direction: column; }
  .ws-head-actions { width: 100%; flex-wrap: wrap; }
  .ws-branding-grid { grid-template-columns: 1fr; }
  .ws-store-grid { grid-template-columns: 1fr; }
  .ws-preview-wrap { position: static; }
  .ws-form-grid { grid-template-columns: 1fr; gap: 0; }
}
@media (max-width: 600px) {
  .workspace-admin-page { padding: 0 0 24px; }
  .ws-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: 100%; }
  .ws-tabs button { justify-content: center; padding: 0 6px; font-size: 12px; }
  .ws-tabs button .el-icon { display: none; }
  .ws-module-grid { grid-template-columns: 1fr; }
  .ws-panel { padding: 14px; }
  .ws-channel-create { flex-wrap: wrap; }
  .ws-channel-create .el-input { flex-basis: 100%; order: 3; }
  .ws-channel-create .el-button { flex: 1; }
  .ws-member-card { align-items: flex-start; flex-wrap: wrap; }
  .ws-member-main { flex-basis: calc(100% - 50px); }
  .ws-role-select { margin-left: 47px; width: calc(100% - 92px); }
}
</style>
