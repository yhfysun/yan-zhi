<template>
  <div class="pq-tab">
    <div class="pq-summary">
      <span class="pq-badge pending">待确认 {{ counts.pending }}</span>
      <span class="pq-badge approved">已确认 {{ counts.approved }}</span>
      <el-button class="pq-account-entry" size="small" text @click="openAccountDialog">
        <el-icon><Link /></el-icon>
        账号连接
      </el-button>
      <el-icon class="pq-refresh" title="刷新" @click="load"><Refresh /></el-icon>
    </div>

    <div class="pq-clip-row" data-publish-clip>
      <el-input
        v-model="clipUrl"
        size="small"
        placeholder="贴网页链接，采集正文转 Markdown 进发布内容包"
        clearable
        data-clip-url
      />
      <el-button size="small" type="primary" :loading="clipping" data-clip-submit @click="clipFromUrl">采集翻新</el-button>
    </div>

    <div v-if="matrixRows.length" class="pq-matrix" data-publish-matrix>
      <span class="pq-matrix-title">平台 × 状态 × 草稿</span>
      <div v-for="row in matrixRows" :key="row.targetId" class="pq-matrix-row">
        <b>{{ platformLabel(row.platform) }}</b>
        <em :class="`s-${row.status}`">{{ targetStatusLabel(row.status) }}</em>
        <a v-if="row.platformUrl" :href="row.platformUrl" target="_blank" rel="noopener noreferrer">草稿链接</a>
        <span v-else-if="row.remoteRef" class="pq-remote-ref">草稿 {{ row.remoteRef }}</span>
        <span v-else class="pq-remote-ref">暂无链接</span>
      </div>
    </div>

    <div v-if="loading" class="pq-empty">加载中…</div>
    <div v-else-if="items.length === 0" class="pq-empty">
      <p>还没有待发布内容</p>
      <p class="pq-hint">在上方贴网页链接采集正文，或从内容与目标提交；发布前需确认内容并选择平台账号。</p>
      <el-button size="small" @click="openAccountDialog()">连接平台账号</el-button>
    </div>

    <div v-for="it in items" :key="it.id" class="pq-item" :class="`is-${it.status}`">
      <div class="pq-item-head">
        <span class="pq-platform">{{ platformLabel(it.platform) }}</span>
        <span v-if="it.collection" class="pq-collection" :title="`合集：${it.collection}`">合集 · {{ it.collection }}</span>
        <span class="pq-status" :class="`s-${it.status}`">{{ statusLabel(it.status) }}</span>
      </div>
      <div class="pq-title" :title="it.title">{{ it.title }}</div>
      <div v-if="it.content" class="pq-content" :title="it.content">{{ it.content }}</div>
      <div v-if="it.mediaPaths?.length" class="pq-media">{{ it.mediaPaths.length }} 个媒体文件</div>
      <div v-if="it.stats" class="pq-stats">
        <span v-if="it.stats.views !== undefined">播放 {{ it.stats.views }}</span>
        <span v-if="it.stats.likes !== undefined">点赞 {{ it.stats.likes }}</span>
        <span v-if="it.stats.comments !== undefined">评论 {{ it.stats.comments }}</span>
        <span v-if="it.stats.shares !== undefined">转发 {{ it.stats.shares }}</span>
      </div>

      <div v-if="it.targets?.length" class="pq-targets">
        <div
          v-for="t in it.targets"
          :key="t.id"
          class="pq-target"
          :class="`t-${t.status}`"
        >
          <div class="pq-target-head">
            <span class="pq-channel" :class="`c-${t.channel}`">{{ channelLabel(t.channel) }}</span>
            <span class="pq-target-platform">{{ platformLabel(t.platform) }}</span>
            <span class="pq-target-status">{{ targetStatusLabel(t.status) }}</span>
            <a
              v-if="t.platformUrl"
              class="pq-result-link"
              :href="t.platformUrl"
              target="_blank"
              rel="noopener noreferrer"
            >查看作品</a>
          </div>

          <template v-if="t.channel === 'official_api'">
            <div class="pq-target-config">
              <el-select
                :model-value="t.accountId || ''"
                size="small"
                placeholder="选择发布账号"
                :disabled="busyTarget === t.id || !canEditTarget(t.status)"
                @change="(value: string) => changeAccount(t, value)"
              >
                <el-option
                  v-for="account in accountsFor(t.platform)"
                  :key="account.id"
                  :label="account.label"
                  :value="account.id"
                />
              </el-select>
              <el-button
                v-if="accountsFor(t.platform).length === 0"
                size="small"
                text
                type="primary"
                @click="openAccountDialog(t.platform)"
              >连接账号</el-button>
            </div>

            <div v-if="t.status === 'pending_confirm' && variantDrafts[t.id]" class="pq-variant">
              <template v-if="t.platform === 'bilibili'">
                <el-input
                  v-model="variantDrafts[t.id].partitionId"
                  size="small"
                  placeholder="分区 ID"
                />
                <el-input
                  v-model="variantDrafts[t.id].tags"
                  size="small"
                  placeholder="标签，逗号分隔"
                />
                <el-input
                  v-model="variantDrafts[t.id].coverPath"
                  size="small"
                  placeholder="封面图绝对路径（可选，JPEG/PNG）"
                />
              </template>
              <el-input
                v-if="t.platform === 'kuaishou'"
                v-model="variantDrafts[t.id].coverPath"
                size="small"
                placeholder="封面图绝对路径（也可用第二个媒体文件）"
              />
              <template v-if="t.platform === 'douyin'">
                <el-input
                  v-model="variantDrafts[t.id].text"
                  size="small"
                  placeholder="作品标题与话题（可选）"
                />
                <el-input
                  v-model="variantDrafts[t.id].tags"
                  size="small"
                  placeholder="话题标签，逗号分隔"
                />
              </template>
              <template v-if="t.platform === 'wechat'">
                <el-input
                  v-model="variantDrafts[t.id].title"
                  size="small"
                  maxlength="32"
                  show-word-limit
                  placeholder="公众号标题（≤32字）"
                />
                <el-input
                  v-model="variantDrafts[t.id].coverPath"
                  size="small"
                  placeholder="封面图绝对路径（永久图片素材）"
                />
                <el-input
                  v-model="variantDrafts[t.id].author"
                  size="small"
                  placeholder="作者（可选）"
                />
              </template>
              <template v-if="t.platform === 'weibo'">
                <el-input
                  v-model="variantDrafts[t.id].text"
                  size="small"
                  placeholder="微博文案（可选，不填则使用标题、正文和标签）"
                />
              </template>
              <el-button
                size="small"
                :loading="busyTarget === t.id"
                @click="saveVariant(t)"
              >保存参数</el-button>
            </div>

            <div class="pq-target-actions">
              <el-button
                v-if="t.status === 'pending_confirm'"
                size="small"
                type="primary"
                :loading="busyTarget === t.id"
                @click="approveTarget(t)"
              >确认目标</el-button>
              <el-button
                v-if="t.status === 'approved'"
                size="small"
                type="primary"
                :loading="busyTarget === t.id"
                @click="publishTarget(t)"
              >官方发布</el-button>
              <el-button
                v-if="canQueryTarget(t.status) && t.platformContentId"
                size="small"
                :loading="busyTarget === t.id"
                @click="queryTarget(t)"
              >查询状态</el-button>
              <el-button
                v-if="canResetTarget(t.status)"
                size="small"
                :loading="busyTarget === t.id"
                @click="resetTarget(t)"
              >重新编辑</el-button>
              <el-button
                v-if="canRetryTarget(t.status)"
                size="small"
                type="warning"
                :loading="busyTarget === t.id"
                data-retry-target
                @click="retryTarget(t)"
              >重试失败项</el-button>
            </div>

            <div v-if="t.lastErrorMessage" class="pq-target-error">
              {{ t.lastErrorCode ? `[${t.lastErrorCode}] ` : '' }}{{ t.lastErrorMessage }}
            </div>
          </template>
        </div>
      </div>

      <div class="pq-actions">
        <template v-if="!hasOfficialTargets(it)">
          <template v-if="it.status === 'pending'">
            <el-button size="small" type="primary" @click="act(it, 'confirm')">确认</el-button>
            <el-button size="small" @click="act(it, 'reject')">驳回</el-button>
          </template>
          <template v-else-if="it.status === 'approved'">
            <el-button size="small" type="primary" :loading="dispatching === it.id" @click="dispatch(it)">派发网页任务</el-button>
            <el-button size="small" @click="act(it, 'markPublished')">手动标记已发布</el-button>
            <el-button size="small" @click="act(it, 'backToPending')">撤回待确认</el-button>
          </template>
          <template v-else-if="it.status === 'rejected'">
            <el-button size="small" @click="act(it, 'backToPending')">重新待确认</el-button>
          </template>
          <template v-else>
            <el-button size="small" @click="act(it, 'backToPending')">撤回待确认</el-button>
          </template>
        </template>
        <el-button
          v-if="hasOfficialTargets(it) && it.status === 'pending'"
          size="small"
          text
          @click="act(it, 'confirm')"
        >网页方式</el-button>
        <el-button
          v-if="hasOfficialTargets(it) && it.status === 'approved'"
          size="small"
          text
          :loading="dispatching === it.id"
          @click="dispatch(it)"
        >网页兜底</el-button>
        <el-button size="small" text type="danger" @click="remove(it)">删除</el-button>
      </div>
    </div>

    <el-dialog v-model="accountDialog" title="发布账号连接" width="560px" append-to-body>
      <div v-if="accounts.length" class="pq-account-list">
        <div v-for="account in accounts" :key="account.id" class="pq-account-row">
          <span class="pq-account-platform">{{ platformLabel(account.platform) }}</span>
          <span class="pq-account-label">{{ account.label }}</span>
          <el-button size="small" text type="danger" @click="removeAccount(account)">
            <el-icon><Delete /></el-icon>
          </el-button>
        </div>
      </div>

      <el-form label-position="top" class="pq-account-form" @submit.prevent>
        <el-form-item label="平台">
          <el-select v-model="accountForm.platform" @change="resetAccountFields">
            <el-option label="快手" value="kuaishou" />
            <el-option label="哔哩哔哩" value="bilibili" />
            <el-option label="抖音" value="douyin" />
            <el-option label="微信公众号" value="wechat" />
            <el-option label="微博" value="weibo" />
          </el-select>
        </el-form-item>
        <el-form-item label="账号名称">
          <el-input v-model="accountForm.label" placeholder="例如：品牌快手号" />
        </el-form-item>
        <template v-if="accountForm.platform === 'kuaishou'">
          <el-form-item label="App ID">
            <el-input v-model="accountForm.appId" autocomplete="off" />
          </el-form-item>
          <el-form-item label="App Secret">
            <el-input v-model="accountForm.appSecret" type="password" show-password autocomplete="off" />
          </el-form-item>
          <el-form-item label="Access Token">
            <el-input v-model="accountForm.accessToken" type="password" show-password autocomplete="off" />
          </el-form-item>
          <el-form-item label="OAuth 回调地址">
            <el-input v-model="accountForm.redirectUri" autocomplete="off" />
          </el-form-item>
        </template>
        <template v-else-if="accountForm.platform === 'bilibili'">
          <el-form-item label="Client ID / AccessKeyId">
            <el-input v-model="accountForm.clientId" autocomplete="off" />
          </el-form-item>
          <el-form-item label="App Secret">
            <el-input v-model="accountForm.appSecret" type="password" show-password autocomplete="off" />
          </el-form-item>
          <el-form-item label="Access Token">
            <el-input v-model="accountForm.accessToken" type="password" show-password autocomplete="off" />
          </el-form-item>
          <el-form-item label="OAuth 回调地址">
            <el-input v-model="accountForm.redirectUri" autocomplete="off" />
          </el-form-item>
        </template>
        <template v-else-if="accountForm.platform === 'douyin'">
          <el-form-item label="Access Token">
            <el-input v-model="accountForm.accessToken" type="password" show-password autocomplete="off" />
          </el-form-item>
          <el-form-item label="Open ID">
            <el-input v-model="accountForm.openId" autocomplete="off" />
          </el-form-item>
        </template>
        <template v-else-if="accountForm.platform === 'weibo'">
          <el-form-item label="Access Token">
            <el-input v-model="accountForm.accessToken" type="password" show-password autocomplete="off" />
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item label="AppID">
            <el-input v-model="accountForm.appId" autocomplete="off" />
          </el-form-item>
          <el-form-item label="AppSecret">
            <el-input v-model="accountForm.appSecret" type="password" show-password autocomplete="off" />
          </el-form-item>
        </template>
      </el-form>

      <template #footer>
        <el-button @click="accountDialog = false">取消</el-button>
        <el-button
          v-if="accountForm.platform === 'kuaishou' || accountForm.platform === 'bilibili'"
          :loading="savingAccount"
          @click="startOAuth"
        >开始 OAuth 授权</el-button>
        <el-button type="primary" :loading="savingAccount" @click="saveAccount">保存手动连接</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Delete, Link, Refresh } from '@element-plus/icons-vue';
import { api, API_BASE } from '../../api/client';

interface QueueStats {
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  note?: string;
  recordedAt?: number;
}

type TargetStatus =
  | 'draft'
  | 'pending_confirm'
  | 'approved'
  | 'queued'
  | 'uploading'
  | 'submitted'
  | 'under_review'
  | 'needs_user_action'
  | 'retry_wait'
  | 'failed'
  | 'unknown'
  | 'published'
  | 'canceled';

interface PublishTarget {
  id: string;
  contentId: string;
  platform: string;
  accountId: string | null;
  format: string;
  channel: 'official_api' | 'browser_recipe' | 'manual_handoff';
  variant: Record<string, unknown>;
  status: TargetStatus;
  platformContentId: string | null;
  platformUrl: string | null;
  remoteRef?: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
}

interface QueueItem {
  id: string;
  platform: string;
  title: string;
  content?: string;
  mediaPaths?: string[];
  tags?: string;
  status: 'pending' | 'approved' | 'rejected' | 'published';
  note?: string;
  collection?: string;
  stats?: QueueStats | null;
  createdAt?: number;
  targets?: PublishTarget[];
}

interface PublishAccount {
  id: string;
  platform: string;
  label: string;
  credentialFields: string[];
}

interface VariantDraft {
  partitionId: string;
  tags: string;
  coverPath: string;
  title: string;
  text: string;
  author: string;
  digest: string;
}

const items = ref<QueueItem[]>([]);
const accounts = ref<PublishAccount[]>([]);
const counts = ref({ pending: 0, approved: 0 });
const loading = ref(false);
const dispatching = ref('');
const busyTarget = ref('');
const clipUrl = ref('');
const clipping = ref(false);
const savingAccount = ref(false);
const accountDialog = ref(false);
const variantDrafts = reactive<Record<string, VariantDraft>>({});
const accountForm = reactive({
  platform: 'kuaishou',
  label: '',
  appId: '',
  clientId: '',
  appSecret: '',
  accessToken: '',
  openId: '',
  redirectUri: '',
});

const PLATFORM_LABELS: Record<string, string> = {
  douyin: '抖音',
  kuaishou: '快手',
  xiaohongshu: '小红书',
  bilibili: 'B站',
  wechat: '公众号',
  weibo: '微博',
  csdn: 'CSDN',
  juejin: '掘金',
  zhihu: '知乎',
  toutiao: '头条号',
  baijiahao: '百家号',
  shipinhao: '视频号',
  multi: '多平台',
};

const LEGACY_STATUS_LABELS: Record<string, string> = {
  pending: '待确认',
  approved: '已确认',
  rejected: '已驳回',
  published: '已发布',
};

const TARGET_STATUS_LABELS: Record<TargetStatus, string> = {
  draft: '草稿',
  pending_confirm: '待确认',
  approved: '已确认',
  queued: '排队中',
  uploading: '上传中',
  submitted: '已提交',
  under_review: '审核中',
  needs_user_action: '需处理',
  retry_wait: '等待重试',
  failed: '失败',
  unknown: '结果未知',
  published: '已发布',
  canceled: '已取消',
};

function unwrap<T>(result: any): T {
  if (result?.error) throw new Error(String(result.error));
  return result?.data as T;
}

function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] || platform;
}

function statusLabel(status: string): string {
  return LEGACY_STATUS_LABELS[status] || status;
}

function targetStatusLabel(status: TargetStatus): string {
  return TARGET_STATUS_LABELS[status] || status;
}

function channelLabel(channel: PublishTarget['channel']): string {
  if (channel === 'official_api') return '官方接口';
  if (channel === 'manual_handoff') return '人工接力';
  return '网页配方';
}

function accountsFor(platform: string): PublishAccount[] {
  return accounts.value.filter((account) => account.platform === platform);
}

function hasOfficialTargets(item: QueueItem): boolean {
  return (item.targets || []).some((target) => target.channel === 'official_api');
}

function canEditTarget(status: TargetStatus): boolean {
  return status === 'pending_confirm' || status === 'needs_user_action' || status === 'failed';
}

function canQueryTarget(status: TargetStatus): boolean {
  return status === 'submitted' || status === 'under_review' || status === 'unknown';
}

function canResetTarget(status: TargetStatus): boolean {
  return status === 'needs_user_action' || status === 'failed' || status === 'unknown';
}

function canRetryTarget(status: TargetStatus): boolean {
  return status === 'failed' || status === 'needs_user_action' || status === 'retry_wait';
}

const matrixRows = computed(() => items.value.flatMap((item) => (item.targets || []).map((target) => ({
  targetId: target.id,
  title: item.title,
  platform: target.platform,
  status: target.status,
  platformUrl: target.platformUrl,
  remoteRef: target.remoteRef,
}))));

function syncVariantDrafts(): void {
  const keep = new Set<string>();
  for (const item of items.value) {
    for (const target of item.targets || []) {
      keep.add(target.id);
      if (!variantDrafts[target.id]) {
        variantDrafts[target.id] = {
          partitionId: target.variant.partitionId ? String(target.variant.partitionId) : '',
          tags: target.variant.tags !== undefined ? String(target.variant.tags) : String(item.tags || ''),
          coverPath: target.variant.coverPath ? String(target.variant.coverPath) : '',
          title: target.variant.title ? String(target.variant.title) : String(item.title || ''),
          text: target.variant.text ? String(target.variant.text) : '',
          author: target.variant.author ? String(target.variant.author) : '',
          digest: target.variant.digest ? String(target.variant.digest) : '',
        };
      }
    }
  }
  for (const key of Object.keys(variantDrafts)) {
    if (!keep.has(key)) delete variantDrafts[key];
  }
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const [itemsResult, accountsResult, countsResult] = await Promise.all([
      api.get<QueueItem[]>('/publish-queue'),
      api.get<PublishAccount[]>('/publishing/accounts'),
      api.get<{ pending: number; approved: number }>('/publish-queue/counts'),
    ]);
    items.value = unwrap<QueueItem[]>(itemsResult);
    accounts.value = unwrap<PublishAccount[]>(accountsResult);
    counts.value = unwrap<{ pending: number; approved: number }>(countsResult);
    syncVariantDrafts();
  } catch (error: any) {
    ElMessage.error('加载发布队列失败：' + (error?.message || error));
  } finally {
    loading.value = false;
  }
}

async function act(item: QueueItem, action: string): Promise<void> {
  try {
    unwrap(await api.post(`/publish-queue/${item.id}/status`, { action }));
    if (action === 'confirm') ElMessage.success('已确认，进入待发布状态');
    await load();
  } catch (error: any) {
    ElMessage.error('操作失败：' + (error?.message || error));
  }
}

async function dispatch(item: QueueItem): Promise<void> {
  dispatching.value = item.id;
  try {
    unwrap(await api.post(`/publish-queue/${item.id}/dispatch`, {}));
    ElMessage.success(`网页发布任务已派发，可在任务列表「${item.title}」里跟踪进度`);
    await load();
  } catch (error: any) {
    ElMessage.error('派发失败：' + (error?.message || error));
  } finally {
    dispatching.value = '';
  }
}

async function targetAction(
  target: PublishTarget,
  action: 'approve' | 'publish' | 'query' | 'reset',
): Promise<void> {
  busyTarget.value = target.id;
  try {
    const result = unwrap<any>(await api.post(`/publishing/targets/${target.id}/${action}`, {}));
    if (action === 'publish') {
      ElMessage.success(result?.target?.status === 'queued' ? '已进入后台发布队列' : '发布任务已提交');
      if (result?.preflight?.warnings?.[0]?.message) {
        ElMessage.warning(result.preflight.warnings[0].message);
      }
    } else if (action === 'query') {
      ElMessage.success(`平台状态：${targetStatusLabel(result?.status || 'under_review')}`);
    } else if (action === 'approve') {
      ElMessage.success('目标已确认');
    } else {
      ElMessage.success('已回到待确认状态');
    }
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '发布操作失败');
    await load();
  } finally {
    busyTarget.value = '';
  }
}

async function retryTarget(target: PublishTarget): Promise<void> {
  busyTarget.value = target.id;
  try {
    const result = unwrap<any>(await api.post(`/publishing/targets/${target.id}/retry`, {}));
    ElMessage.success(result?.queued ? '失败项已重新入队' : '重试已提交');
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '重试失败');
    await load();
  } finally {
    busyTarget.value = '';
  }
}

async function clipFromUrl(): Promise<void> {
  const url = clipUrl.value.trim();
  if (!url) { ElMessage.warning('请先贴网页链接'); return; }
  clipping.value = true;
  try {
    const result = unwrap<any>(await api.post('/publishing/contents/clip', { url }));
    ElMessage.success(`已采集：${result?.clipped?.title || '内容已进入内容包'}`);
    clipUrl.value = '';
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '采集失败');
  } finally {
    clipping.value = false;
  }
}

async function changeAccount(target: PublishTarget, accountId: string): Promise<void> {
  busyTarget.value = target.id;
  try {
    unwrap(await api.patch(`/publishing/targets/${target.id}`, { accountId: accountId || null }));
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '选择账号失败');
  } finally {
    busyTarget.value = '';
  }
}

async function saveVariant(target: PublishTarget): Promise<void> {
  busyTarget.value = target.id;
  try {
    const draft = variantDrafts[target.id] || { partitionId: '', tags: '', coverPath: '' };
    const variant: Record<string, unknown> = { ...target.variant };
    if (target.platform === 'bilibili') {
      const partition = Number(String(draft.partitionId || '').trim());
      variant.partitionId = Number.isFinite(partition) && partition > 0 ? partition : null;
      variant.tags = String(draft.tags || '').trim();
    }
    if (target.platform === 'kuaishou') {
      variant.coverPath = String(draft.coverPath || '').trim() || null;
    }
    if (target.platform === 'douyin') {
      variant.text = String(draft.text || '').trim() || null;
      variant.tags = String(draft.tags || '').trim();
    }
    if (target.platform === 'wechat') {
      variant.title = String(draft.title || '').trim() || null;
      variant.coverPath = String(draft.coverPath || '').trim() || null;
      variant.author = String(draft.author || '').trim() || null;
      variant.digest = String(draft.digest || '').trim() || null;
    }
    if (target.platform === 'weibo') {
      variant.text = String(draft.text || '').trim() || null;
    }
    unwrap(await api.patch(`/publishing/targets/${target.id}`, { variant }));
    ElMessage.success('平台参数已保存，请重新确认目标');
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '保存参数失败');
  } finally {
    busyTarget.value = '';
  }
}

function openAccountDialog(platform?: string): void {
  if (platform && ['kuaishou', 'bilibili', 'douyin', 'wechat', 'weibo'].includes(platform)) {
    accountForm.platform = platform;
  }
  if (!accountForm.redirectUri) accountForm.redirectUri = defaultOAuthRedirect(accountForm.platform);
  accountDialog.value = true;
}

function defaultOAuthRedirect(platform: string): string {
  const base = /^https?:\/\//i.test(API_BASE)
    ? API_BASE
    : `${window.location.origin}${API_BASE.startsWith('/') ? '' : '/'}${API_BASE}`;
  return `${base.replace(/\/+$/, '')}/publishing/oauth/${platform}/callback`;
}

function resetAccountFields(): void {
  accountForm.appId = '';
  accountForm.clientId = '';
  accountForm.appSecret = '';
  accountForm.accessToken = '';
  accountForm.openId = '';
  accountForm.redirectUri = defaultOAuthRedirect(accountForm.platform);
}

async function saveAccount(): Promise<void> {
  const platform = accountForm.platform;
  const labels: Record<string, string> = {
    kuaishou: '快手账号',
    bilibili: 'B站账号',
    douyin: '抖音账号',
    wechat: '公众号账号',
    weibo: '微博账号',
  };
  const label = accountForm.label.trim() || labels[platform] || '发布账号';
  const credentials = platform === 'kuaishou'
    ? {
      appId: accountForm.appId.trim(),
      appSecret: accountForm.appSecret.trim(),
      accessToken: accountForm.accessToken.trim(),
    }
    : platform === 'douyin'
      ? { accessToken: accountForm.accessToken.trim(), openId: accountForm.openId.trim() }
      : platform === 'wechat'
        ? { appId: accountForm.appId.trim(), appSecret: accountForm.appSecret.trim() }
        : platform === 'weibo'
          ? { accessToken: accountForm.accessToken.trim() }
        : {
      clientId: accountForm.clientId.trim(),
      appSecret: accountForm.appSecret.trim(),
      accessToken: accountForm.accessToken.trim(),
    };
  const required = platform === 'wechat'
    ? [credentials.appId, credentials.appSecret]
    : platform === 'douyin'
      ? [credentials.accessToken, credentials.openId]
      : platform === 'kuaishou'
        ? [credentials.appId, credentials.accessToken]
        : platform === 'weibo'
          ? [credentials.accessToken]
        : [credentials.clientId, credentials.appSecret, credentials.accessToken];
  if (required.some((value) => !String(value || '').trim())) {
    ElMessage.warning('请填写完整账号凭据');
    return;
  }
  savingAccount.value = true;
  try {
    unwrap(await api.post('/publishing/accounts', { platform, label, credentials }));
    ElMessage.success('账号已连接');
    accountDialog.value = false;
    accountForm.label = '';
    resetAccountFields();
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '保存账号失败');
  } finally {
    savingAccount.value = false;
  }
}

async function startOAuth(): Promise<void> {
  const platform = accountForm.platform;
  if (platform !== 'kuaishou' && platform !== 'bilibili') return;
  const clientId = platform === 'kuaishou' ? accountForm.appId.trim() : accountForm.clientId.trim();
  const clientSecret = accountForm.appSecret.trim();
  const redirectUri = accountForm.redirectUri.trim() || defaultOAuthRedirect(platform);
  if (!clientId || !clientSecret || !redirectUri) {
    ElMessage.warning('请填写 Client/App ID、App Secret 和回调地址');
    return;
  }
  savingAccount.value = true;
  try {
    const result = unwrap<{ authorizeUrl: string }>(await api.post(`/publishing/oauth/${platform}/start`, {
      clientId,
      clientSecret,
      redirectUri,
      label: accountForm.label.trim() || undefined,
    }));
    const opened = window.open(result.authorizeUrl, '_blank');
    if (opened) {
      try { opened.opener = null; } catch { /* ignore */ }
    } else {
      window.location.href = result.authorizeUrl;
    }
    ElMessage.success('已打开授权页面，完成后返回发布中心刷新');
  } catch (error: any) {
    ElMessage.error(error?.message || '发起 OAuth 授权失败');
  } finally {
    savingAccount.value = false;
  }
}

async function removeAccount(account: PublishAccount): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除账号连接「${account.label}」？`, '删除账号', { type: 'warning' });
  } catch {
    return;
  }
  try {
    unwrap(await api.delete(`/publishing/accounts/${account.id}`));
    ElMessage.success('账号连接已删除');
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '删除账号失败');
  }
}

async function remove(item: QueueItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除「${item.title}」？`, '删除', { type: 'warning' });
  } catch {
    return;
  }
  try {
    unwrap(await api.delete(`/publish-queue/${item.id}`));
    await load();
  } catch (error: any) {
    ElMessage.error('删除失败：' + (error?.message || error));
  }
}

function approveTarget(target: PublishTarget): Promise<void> {
  return targetAction(target, 'approve');
}

function publishTarget(target: PublishTarget): Promise<void> {
  return targetAction(target, 'publish');
}

function queryTarget(target: PublishTarget): Promise<void> {
  return targetAction(target, 'query');
}

async function resetTarget(target: PublishTarget): Promise<void> {
  if (target.status === 'unknown') {
    try {
      await ElMessageBox.confirm(
        '上次提交结果未知。重新编辑会允许再次提交，可能产生重复作品；请先确认平台作品列表中不存在该内容。',
        '结果未知',
        { type: 'warning', confirmButtonText: '已核对，继续', cancelButtonText: '取消' },
      );
    } catch {
      return;
    }
  }
  await targetAction(target, 'reset');
}

onMounted(load);
</script>

<style scoped>
.pq-tab {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  padding: 10px;
}
.pq-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 2px 6px;
}
.pq-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color, #f4f4f5);
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11.5px;
}
.pq-badge.pending {
  background: color-mix(in srgb, var(--el-color-warning, #efaa17) 18%, transparent);
  color: var(--el-color-warning, #b47a0a);
}
.pq-badge.approved {
  background: color-mix(in srgb, var(--el-color-success, #1dc981) 16%, transparent);
  color: var(--el-color-success, #0d9668);
}
.pq-account-entry {
  margin-left: auto;
}
.pq-refresh {
  cursor: pointer;
  color: var(--el-text-color-secondary, #64748b);
}
.pq-refresh:hover {
  color: var(--el-text-color-primary, #1e293b);
}
.pq-empty {
  padding: 30px 10px;
  color: var(--el-text-color-secondary, #94a3b8);
  font-size: 12.5px;
  text-align: center;
}
.pq-hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.6;
  opacity: 0.8;
}
.pq-empty .el-button {
  margin-top: 12px;
}
.pq-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter, color-mix(in srgb, var(--color-text) 8%, transparent));
  border-radius: 8px;
}
.pq-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pq-platform {
  padding: 1px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-primary, #4f46e5) 12%, transparent);
  color: var(--el-color-primary, #4f46e5);
  font-size: 11px;
}
.pq-collection {
  max-width: 40%;
  padding: 1px 7px;
  overflow: hidden;
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-success, #1dc981) 14%, transparent);
  color: var(--el-color-success, #0d9668);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pq-status {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
}
.pq-status.s-pending {
  color: var(--el-color-warning, #b47a0a);
}
.pq-status.s-approved,
.pq-status.s-published {
  color: var(--el-color-success, #0d9668);
}
.pq-status.s-rejected {
  color: var(--el-color-danger, #e8463a);
}
.pq-title {
  overflow: hidden;
  color: var(--el-text-color-primary, #1e293b);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pq-content {
  display: -webkit-box;
  overflow: hidden;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11.5px;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.pq-media {
  color: var(--el-text-color-secondary, #94a3b8);
  font-size: 11px;
}
.pq-stats {
  display: flex;
  gap: 10px;
  padding: 2px 0;
  color: var(--el-text-color-regular, #475569);
  font-size: 11.5px;
}
.pq-targets {
  display: flex;
  flex-direction: column;
}
.pq-target {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 0 7px;
  border-top: 1px solid var(--el-border-color-lighter, color-mix(in srgb, var(--color-text) 8%, transparent));
}
.pq-target-head {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
}
.pq-channel {
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-info, #64748b) 12%, transparent);
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10.5px;
}
.pq-channel.c-official_api {
  background: color-mix(in srgb, #2563eb 12%, transparent);
  color: #2563eb;
}
.pq-channel.c-manual_handoff {
  background: color-mix(in srgb, #b45309 12%, transparent);
  color: #b45309;
}
.pq-target-platform {
  color: var(--el-text-color-primary, #1e293b);
  font-size: 11.5px;
  font-weight: 600;
}
.pq-target-status {
  margin-left: auto;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
}
.pq-target.t-under_review .pq-target-status,
.pq-target.t-queued .pq-target-status,
.pq-target.t-uploading .pq-target-status {
  color: #b45309;
}
.pq-target.t-failed .pq-target-status,
.pq-target.t-unknown .pq-target-status,
.pq-target.t-needs_user_action .pq-target-status {
  color: var(--el-color-danger, #e8463a);
}
.pq-target.t-published .pq-target-status {
  color: var(--el-color-success, #0d9668);
}
.pq-result-link {
  color: var(--el-color-primary, #4f46e5);
  font-size: 11px;
  text-decoration: none;
}
.pq-target-config,
.pq-variant,
.pq-target-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pq-target-config :deep(.el-select) {
  width: min(240px, 100%);
}
.pq-variant :deep(.el-input) {
  width: min(190px, calc(100% - 84px));
}
.pq-target-error {
  color: var(--el-color-danger, #e8463a);
  font-size: 11px;
  line-height: 1.45;
}
.pq-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.pq-actions .el-button + .el-button {
  margin-left: 4px;
}
.pq-account-list {
  display: flex;
  max-height: 180px;
  flex-direction: column;
  margin-bottom: 14px;
  overflow-y: auto;
  border-bottom: 1px solid var(--el-border-color-lighter, #ebeef5);
}
.pq-account-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding: 7px 2px;
}
.pq-account-platform {
  flex: none;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
}
.pq-account-label {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--el-text-color-primary, #1e293b);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pq-account-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
}
.pq-account-form :deep(.el-form-item:first-child) {
  grid-column: 1 / -1;
}
@media (max-width: 620px) {
  .pq-account-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
.pq-clip-row {
  grid-column: 1 / -1;
  display: flex;
  gap: 8px;
  align-items: center;
}
.pq-clip-row :deep(.el-input) { flex: 1; }
.pq-matrix {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 8px 10px;
  border: 1px solid var(--color-border, #e2e5e9);
  border-radius: 8px;
  font-size: 12px;
}
.pq-matrix-title { width: 100%; font-weight: 600; color: var(--color-text-secondary, #6b7280); }
.pq-matrix-row { display: inline-flex; align-items: center; gap: 6px; }
.pq-matrix-row em { font-style: normal; }
.pq-matrix-row a { color: var(--color-primary, #2563eb); }
.pq-remote-ref { color: var(--color-text-tertiary, #6b7280); }
</style>
