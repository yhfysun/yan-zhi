<template>
  <div class="admin-page">
    <div class="admin-header">
      <div>
        <h2>推广中心</h2>
        <p>定制需求与在线咨询统一跟进，聊天按问题自动选择对应智能体回答</p>
      </div>
      <div class="header-actions">
        <el-button :loading="loading" @click="reload">刷新</el-button>
        <el-button v-if="activeScope === 'requests'" :disabled="!filteredItems.length" @click="exportCsv">
          导出 CSV
        </el-button>
        <template v-else>
          <el-button @click="openAgentChat">打开聊天页</el-button>
          <el-button type="primary" plain @click="openAgentConfig('service')">配置言智客服</el-button>
          <el-button type="primary" plain @click="openAgentConfig('sales')">配置销售智能体</el-button>
        </template>
        <el-button @click="openPromo">打开推广页</el-button>
      </div>
    </div>

    <div class="promo-funnel" data-yz-id="promo-funnel" aria-label="推广转化漏斗">
      <div v-for="stage in funnelStages" :key="stage.key" class="promo-funnel-stage">
        <div class="pf-count">{{ stage.count }}</div>
        <div class="pf-label">{{ stage.label }}</div>
        <div v-if="stage.conversion !== null" class="pf-cv">转化率 {{ stage.conversion }}%</div>
      </div>
    </div>

    <div class="scope-tabs" role="tablist" aria-label="推广线索类型">
      <button
        type="button"
        role="tab"
        :aria-selected="activeScope === 'requests'"
        :class="{ active: activeScope === 'requests' }"
        @click="setScope('requests')"
      >
        定制表单 <span>{{ counts.total || 0 }}</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeScope === 'chats'"
        :class="{ active: activeScope === 'chats' }"
        @click="setScope('chats')"
      >
        在线咨询 <span>{{ chatCounts.total || 0 }}</span>
      </button>
    </div>

    <template v-if="activeScope === 'requests'">
      <div class="summary-row">
        <button type="button" class="summary-item" :class="{ active: filter === '' }" @click="setFilter('')">
          <span>全部</span><strong>{{ counts.total || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: filter === 'new' }" @click="setFilter('new')">
          <span>新需求</span><strong>{{ counts.new || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: filter === 'contacted' }" @click="setFilter('contacted')">
          <span>已联系</span><strong>{{ counts.contacted || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: filter === 'proposal' }" @click="setFilter('proposal')">
          <span>方案沟通</span><strong>{{ counts.proposal || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: filter === 'closed' }" @click="setFilter('closed')">
          <span>已结束</span><strong>{{ counts.closed || 0 }}</strong>
        </button>
      </div>

      <div class="list-toolbar">
        <el-input
          v-model="search"
          clearable
          placeholder="搜索编号、联系人、邮箱、描述"
          style="max-width: 360px"
        />
        <span>当前显示 {{ filteredItems.length }} 条</span>
      </div>

      <el-table :data="filteredItems" v-loading="loading" border stripe>
        <el-table-column prop="referenceNo" label="查询编号" width="174">
          <template #default="{ row }">
            <code class="ref-code">{{ row.referenceNo }}</code>
          </template>
        </el-table-column>
        <el-table-column label="联系人" min-width="160">
          <template #default="{ row }">
            <div class="contact-cell">
              <strong>{{ row.name }}</strong>
              <span>{{ identityLabel(row.identity) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="定制内容" min-width="210">
          <template #default="{ row }">
            <div class="type-list">
              <span v-for="type in row.requestTypes" :key="type" class="type-chip">{{ typeLabel(type) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="优先联系" min-width="190">
          <template #default="{ row }">
            <div class="contact-methods">
              <span class="preferred">{{ preferredLabel(row.preferredContact) }}</span>
              <span>{{ primaryContact(row) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="预算 / 时间" min-width="176">
          <template #default="{ row }">
            <div class="contact-methods">
              <span>{{ budgetLabel(row.budget) }}</span>
              <span>{{ timelineLabel(row.timeline) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="104">
          <template #default="{ row }">
            <span class="status-pill" :class="`is-${row.status}`">{{ statusLabel(row.status) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="提交时间" width="172">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="86" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </template>

    <template v-else>
      <div class="summary-row">
        <button type="button" class="summary-item" :class="{ active: chatFilter === '' }" @click="setChatFilter('')">
          <span>全部</span><strong>{{ chatCounts.total || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: chatFilter === 'open' }" @click="setChatFilter('open')">
          <span>新咨询</span><strong>{{ chatCounts.open || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: chatFilter === 'contacted' }" @click="setChatFilter('contacted')">
          <span>已跟进</span><strong>{{ chatCounts.contacted || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: chatFilter === 'qualified' }" @click="setChatFilter('qualified')">
          <span>有效线索</span><strong>{{ chatCounts.qualified || 0 }}</strong>
        </button>
        <button type="button" class="summary-item" :class="{ active: chatFilter === 'closed' }" @click="setChatFilter('closed')">
          <span>已结束</span><strong>{{ chatCounts.closed || 0 }}</strong>
        </button>
      </div>

      <div class="list-toolbar">
        <el-input
          v-model="chatSearch"
          clearable
          placeholder="搜索访客标题、聊天内容、会话 ID"
          style="max-width: 360px"
        />
        <span>当前显示 {{ filteredChats.length }} 条</span>
      </div>

      <el-table :data="filteredChats" v-loading="loading" border stripe>
        <el-table-column label="访客会话" min-width="240">
          <template #default="{ row }">
            <div class="contact-cell">
              <strong>{{ row.title }}</strong>
              <span>{{ shortId(row.id) }} · {{ formatTime(row.createdAt) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="108">
          <template #default="{ row }">
            <span class="status-pill" :class="`is-${row.status}`">{{ chatStatusLabel(row.status) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="最近处理" width="116">
          <template #default="{ row }">
            <span class="model-name">{{ row.agentName || '自动分流' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="跟进级别" width="100">
          <template #default="{ row }">
            <span class="intent-pill" :class="`is-${row.intentLevel}`">{{ intentLabel(row.intentLevel) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="messageCount" label="消息" width="78" />
        <el-table-column label="最近消息" min-width="300">
          <template #default="{ row }">
            <span class="last-message">{{ row.lastMessage }}</span>
          </template>
        </el-table-column>
        <el-table-column label="模型" min-width="150">
          <template #default="{ row }">
            <span class="model-name">{{ row.model || '兜底回复' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="最近活动" width="172">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="86" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openChatDetail(row)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </template>

    <el-drawer v-model="detailOpen" size="min(640px, 96vw)" title="定制需求详情">
      <div v-if="selected" class="detail">
        <div class="detail-meta">
          <span class="status-pill" :class="`is-${selected.status}`">{{ statusLabel(selected.status) }}</span>
          <code class="ref-code">{{ selected.referenceNo }}</code>
          <time>{{ formatTime(selected.createdAt) }}</time>
        </div>

        <div class="detail-title-row">
          <div>
            <h3>{{ selected.name }}</h3>
            <p>{{ identityLabel(selected.identity) }}</p>
          </div>
          <span class="preferred-large">{{ preferredLabel(selected.preferredContact) }}优先</span>
        </div>

        <section class="detail-section">
          <h4>联系方式</h4>
          <div class="contact-grid">
            <a :href="`mailto:${selected.email}`">{{ selected.email }}</a>
            <a v-if="selected.phone" :href="`tel:${selected.phone}`">{{ selected.phone }}</a>
            <span v-if="selected.wechat">微信：{{ selected.wechat }}</span>
            <a v-if="selected.website" :href="selected.website" target="_blank" rel="noopener noreferrer">{{ selected.website }}</a>
          </div>
        </section>

        <section class="detail-section">
          <h4>想定制什么</h4>
          <div class="type-list is-large">
            <span v-for="type in selected.requestTypes" :key="type" class="type-chip">{{ typeLabel(type) }}</span>
          </div>
        </section>

        <section class="detail-section">
          <h4>业务场景和目标</h4>
          <p class="content">{{ selected.description }}</p>
        </section>

        <section v-if="selected.currentFlow" class="detail-section">
          <h4>现有流程 / 希望接入的平台</h4>
          <p class="content">{{ selected.currentFlow }}</p>
        </section>

        <div class="planning-grid">
          <div><span>预算范围</span><strong>{{ budgetLabel(selected.budget) }}</strong></div>
          <div><span>希望上线时间</span><strong>{{ timelineLabel(selected.timeline) }}</strong></div>
        </div>

        <div class="process-box">
          <label>处理状态</label>
          <el-select v-model="editStatus" style="width: 100%">
            <el-option v-for="(label, value) in PROMO_REQUEST_STATUS_LABELS" :key="value" :label="label" :value="value" />
          </el-select>
          <label>内部备注</label>
          <el-input
            v-model="editNote"
            type="textarea"
            :rows="5"
            maxlength="2000"
            show-word-limit
            placeholder="记录沟通结果、报价、后续动作等"
          />
          <div class="detail-actions">
            <el-button @click="detailOpen = false">关闭</el-button>
            <el-button type="primary" :loading="saving" @click="save">保存处理结果</el-button>
          </div>
        </div>
      </div>
    </el-drawer>

    <el-drawer v-model="chatDetailOpen" size="min(700px, 96vw)" title="在线咨询会话">
      <div v-if="selectedChat" class="detail" v-loading="chatLoadingDetail">
        <div class="detail-meta">
          <span class="status-pill" :class="`is-${selectedChat.status}`">{{ chatStatusLabel(selectedChat.status) }}</span>
          <code class="ref-code">{{ shortId(selectedChat.id) }}</code>
          <time>{{ formatTime(selectedChat.createdAt) }}</time>
        </div>
        <div class="detail-title-row">
          <div>
            <h3>{{ selectedChat.title }}</h3>
            <p>{{ selectedChat.messageCount }} 条消息 · {{ selectedChat.model || '兜底回复' }}</p>
          </div>
          <span class="preferred-large">{{ selectedChat.agentName || '自动分流' }}</span>
        </div>

        <section class="analysis-panel">
          <div class="analysis-head">
            <strong>咨询摘要与跟进建议</strong>
            <span class="intent-pill" :class="`is-${selectedChat.intentLevel}`">{{ intentLabel(selectedChat.intentLevel) }}</span>
          </div>
          <p>{{ selectedChat.summary || '等待更多对话后自动总结需求。' }}</p>
          <dl class="analysis-facts">
            <div><dt>判断依据</dt><dd>{{ selectedChat.intentReason || '暂无' }}</dd></div>
            <div><dt>下一步建议</dt><dd>{{ selectedChat.nextAction || '继续了解需求。' }}</dd></div>
          </dl>
          <div v-if="selectedChat.recommendedServices?.length" class="type-list is-large analysis-services">
            <span v-for="service in selectedChat.recommendedServices" :key="service" class="type-chip">{{ service }}</span>
          </div>
        </section>

        <div class="chat-log-title">原始对话记录（完整保留）</div>
        <div class="chat-thread" aria-label="售前聊天记录">
          <div
            v-for="message in chatMessages"
            :key="message.id"
            class="chat-msg"
            :class="message.role === 'user' ? 'is-user' : 'is-assistant'"
          >
            <div>{{ message.content }}</div>
            <small>{{ formatTime(message.createdAt) }}<template v-if="message.agentName"> · {{ message.agentName }}</template></small>
          </div>
        </div>

        <div class="process-box">
          <label>处理状态</label>
          <el-select v-model="chatEditStatus" style="width: 100%">
            <el-option v-for="(label, value) in PROMO_SUPPORT_STATUS_LABELS" :key="value" :label="label" :value="value" />
          </el-select>
          <label>内部备注</label>
          <el-input
            v-model="chatEditNote"
            type="textarea"
            :rows="4"
            maxlength="2000"
            show-word-limit
            placeholder="记录线索判断、待补信息、后续动作等"
          />
          <div class="detail-actions">
            <el-button @click="chatDetailOpen = false">关闭</el-button>
            <el-button type="primary" :loading="chatSaving" @click="saveChat">保存处理结果</el-button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  PROMO_REQUEST_BUDGET_LABELS,
  PROMO_REQUEST_IDENTITY_LABELS,
  PROMO_REQUEST_STATUS_LABELS,
  PROMO_REQUEST_TIMELINE_LABELS,
  PROMO_REQUEST_TYPE_LABELS,
  PROMO_SUPPORT_STATUS_LABELS,
  getAdminPromoSupportSession,
  listAdminPromoRequests,
  listAdminPromoSupportSessions,
  updateAdminPromoRequest,
  updateAdminPromoSupportSession,
  type PromoCustomRequest,
  type PromoRequestIdentity,
  type PromoRequestStatus,
  type PromoRequestType,
  type PromoSupportMessage,
  type PromoSupportAgentType,
  type PromoSupportSession,
  type PromoSupportStatus,
} from '../../api/promo-custom-requests';
import { buildPromoFunnel } from '../../utils/promo-funnel';

const funnelStages = computed(() => buildPromoFunnel({ chats: chatSessions.value, requests: items.value }));

const PREFERRED_LABELS: Record<PromoCustomRequest['preferredContact'], string> = {
  email: '邮箱',
  phone: '手机',
  wechat: '微信',
};
const INTENT_LABELS: Record<PromoSupportSession['intentLevel'], string> = {
  unknown: '待判断',
  low: '低意向',
  medium: '中意向',
  high: '高意向',
};

const router = useRouter();
const AGENT_IDS: Record<PromoSupportAgentType, string> = {
  service: 'a_builtin_yanzhi_service_agent',
  sales: 'a_builtin_yanzhi_sales_agent',
};

type AdminScope = 'requests' | 'chats';
const activeScope = ref<AdminScope>('requests');
const loading = ref(false);
const saving = ref(false);
const chatSaving = ref(false);
const chatLoadingDetail = ref(false);

const items = ref<PromoCustomRequest[]>([]);
const counts = ref<Record<string, number>>({});
const filter = ref('');
const search = ref('');
const detailOpen = ref(false);
const selected = ref<PromoCustomRequest | null>(null);
const editStatus = ref<PromoRequestStatus>('new');
const editNote = ref('');

const chatSessions = ref<PromoSupportSession[]>([]);
const chatCounts = ref<Record<string, number>>({});
const chatFilter = ref('');
const chatSearch = ref('');
const chatDetailOpen = ref(false);
const selectedChat = ref<PromoSupportSession | null>(null);
const chatMessages = ref<PromoSupportMessage[]>([]);
const chatEditStatus = ref<PromoSupportStatus>('open');
const chatEditNote = ref('');

const filteredItems = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  if (!keyword) return items.value;
  return items.value.filter((item) => {
    const haystack = [
      item.referenceNo,
      item.name,
      item.email,
      item.phone,
      item.wechat,
      item.description,
      item.currentFlow,
    ].join(' ').toLowerCase();
    return haystack.includes(keyword);
  });
});

const filteredChats = computed(() => {
  const keyword = chatSearch.value.trim().toLowerCase();
  if (!keyword) return chatSessions.value;
  return chatSessions.value.filter((item) => {
    const haystack = [item.id, item.title, item.lastMessage, item.status, item.model].join(' ').toLowerCase();
    return haystack.includes(keyword);
  });
});

function formatTime(value: number) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
}

function shortId(value: string) {
  return value ? `#${value.slice(0, 8)}` : '';
}

function statusLabel(value: PromoRequestStatus) {
  return PROMO_REQUEST_STATUS_LABELS[value] || value;
}

function chatStatusLabel(value: PromoSupportStatus) {
  return PROMO_SUPPORT_STATUS_LABELS[value] || value;
}

function intentLabel(value: PromoSupportSession['intentLevel']) {
  return INTENT_LABELS[value] || '待判断';
}

function identityLabel(value: PromoRequestIdentity) {
  return PROMO_REQUEST_IDENTITY_LABELS[value] || value;
}

function typeLabel(value: PromoRequestType) {
  return PROMO_REQUEST_TYPE_LABELS[value] || value;
}

function budgetLabel(value: PromoCustomRequest['budget']) {
  return PROMO_REQUEST_BUDGET_LABELS[value] || value;
}

function timelineLabel(value: PromoCustomRequest['timeline']) {
  return PROMO_REQUEST_TIMELINE_LABELS[value] || value;
}

function preferredLabel(value: PromoCustomRequest['preferredContact']) {
  return PREFERRED_LABELS[value] || value;
}

function primaryContact(item: PromoCustomRequest) {
  if (item.preferredContact === 'phone') return item.phone || item.email;
  if (item.preferredContact === 'wechat') return item.wechat || item.email;
  return item.email;
}

async function loadRequests() {
  const result = await listAdminPromoRequests(filter.value);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  items.value = result.data?.requests || [];
  counts.value = result.data?.counts || {};
}

async function loadChats() {
  const result = await listAdminPromoSupportSessions(chatFilter.value);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  chatSessions.value = result.data?.sessions || [];
  chatCounts.value = result.data?.counts || {};
}

async function reload() {
  loading.value = true;
  await Promise.all([loadRequests(), loadChats()]);
  loading.value = false;
}

function setFilter(value: string) {
  filter.value = value;
  void loadRequests();
}

function setScope(scope: AdminScope) {
  activeScope.value = scope;
  if (scope === 'chats') {
    chatFilter.value = '';
    void loadChats();
  }
}

function setChatFilter(value: string) {
  chatFilter.value = value;
  void loadChats();
}

function openDetail(item: PromoCustomRequest) {
  selected.value = item;
  editStatus.value = item.status;
  editNote.value = item.adminNote || '';
  detailOpen.value = true;
}

async function save() {
  if (!selected.value) return;
  saving.value = true;
  const result = await updateAdminPromoRequest(selected.value.id, {
    status: editStatus.value,
    adminNote: editNote.value,
  });
  saving.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  ElMessage.success('处理结果已保存');
  if (result.data?.item) selected.value = result.data.item;
  detailOpen.value = false;
  await reload();
}

async function openChatDetail(row: PromoSupportSession) {
  selectedChat.value = row;
  chatMessages.value = [];
  chatEditStatus.value = row.status;
  chatEditNote.value = row.adminNote || '';
  chatDetailOpen.value = true;
  chatLoadingDetail.value = true;
  const result = await getAdminPromoSupportSession(row.id);
  chatLoadingDetail.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  selectedChat.value = result.data?.session || row;
  chatMessages.value = result.data?.messages || [];
  chatEditStatus.value = selectedChat.value.status;
  chatEditNote.value = selectedChat.value.adminNote || '';
}

async function saveChat() {
  if (!selectedChat.value) return;
  chatSaving.value = true;
  const result = await updateAdminPromoSupportSession(selectedChat.value.id, {
    status: chatEditStatus.value,
    adminNote: chatEditNote.value,
  });
  chatSaving.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  ElMessage.success('会话处理结果已保存');
  if (result.data?.session) selectedChat.value = result.data.session;
  chatDetailOpen.value = false;
  await reload();
}

function openPromo() {
  window.open('/promo/', '_blank', 'noopener,noreferrer');
}

function openAgentChat() {
  window.open('/promo/contact.html', '_blank', 'noopener,noreferrer');
}

function openAgentConfig(agent: PromoSupportAgentType) {
  void router.push({
    path: '/agents',
    query: { view: 'local-agents', agent: AGENT_IDS[agent] },
  });
}

function csvCell(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function exportCsv() {
  if (!filteredItems.value.length) return;
  const header = [
    '查询编号', '称呼', '身份', '邮箱', '手机', '微信', '主页', '优先联系方式',
    '定制内容', '业务场景和目标', '现有流程', '预算', '上线时间', '状态', '内部备注', '提交时间',
  ];
  const rows = filteredItems.value.map((item) => [
    item.referenceNo,
    item.name,
    identityLabel(item.identity),
    item.email,
    item.phone,
    item.wechat,
    item.website,
    preferredLabel(item.preferredContact),
    item.requestTypes.map(typeLabel).join('、'),
    item.description,
    item.currentFlow,
    budgetLabel(item.budget),
    timelineLabel(item.timeline),
    statusLabel(item.status),
    item.adminNote,
    formatTime(item.createdAt),
  ]);
  const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `yan-zhi-custom-requests-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

onMounted(reload);
</script>

<style scoped>
.admin-page {
  height: 100%;
  overflow: auto;
  padding: 20px 24px;
}

.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.admin-header h2 { margin: 0; font-size: 18px; }
.admin-header p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 12px; }
.header-actions { display: flex; gap: 8px; }

.scope-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--color-border);
}

.scope-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}

.scope-tabs button span {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  font-size: 10px;
}

.scope-tabs button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.scope-tabs button.active span { background: rgba(255, 255, 255, .7); }

.summary-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}

.summary-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 56px;
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.summary-item strong {
  color: var(--color-text);
  font-size: 20px;
  line-height: 1;
}

.summary-item.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.list-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.list-toolbar > span { color: var(--color-text-secondary); font-size: 12px; }
.ref-code { font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 11px; color: var(--color-text); }
.contact-cell strong,
.contact-cell span,
.contact-methods span { display: block; }
.contact-cell strong { font-size: 13px; }
.contact-cell span,
.contact-methods span { margin-top: 2px; color: var(--color-text-secondary); font-size: 11px; overflow-wrap: anywhere; }
.contact-methods .preferred { margin-top: 0; color: var(--color-primary); font-weight: 700; }
.last-message { display: -webkit-box; overflow: hidden; color: var(--color-text-secondary); font-size: 12px; line-height: 1.5; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.model-name { color: var(--color-text-secondary); font-size: 11px; overflow-wrap: anywhere; }

.type-list { display: flex; flex-wrap: wrap; gap: 5px; }
.type-list.is-large { gap: 7px; }
.type-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 650;
}
.type-list.is-large .type-chip { padding: 4px 9px; font-size: 12px; }

.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
}
.status-pill.is-new,
.status-pill.is-open { background: rgba(245, 158, 11, .14); color: #b45309; }
.status-pill.is-contacted { background: rgba(59, 130, 246, .14); color: #1d4ed8; }
.status-pill.is-proposal,
.status-pill.is-qualified { background: rgba(139, 92, 246, .14); color: #6d28d9; }
.status-pill.is-closed { background: var(--color-surface-hover); color: var(--color-text-secondary); }

.intent-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 700;
}
.intent-pill.is-low { background: rgba(100, 116, 139, .13); color: #475569; }
.intent-pill.is-medium { background: rgba(245, 158, 11, .15); color: #b45309; }
.intent-pill.is-high { background: rgba(220, 38, 38, .13); color: #b91c1c; }

.detail { display: flex; flex-direction: column; gap: 14px; }
.detail-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--color-text-secondary); font-size: 12px; }
.detail-meta time { margin-left: auto; }
.detail-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.detail-title-row h3 { margin: 0; font-size: 22px; line-height: 1.35; }
.detail-title-row p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 12px; }
.preferred-large { flex: none; padding: 3px 8px; border-radius: 5px; background: var(--color-primary-soft); color: var(--color-primary); font-size: 11px; font-weight: 700; }
.detail-section { padding-top: 14px; border-top: 1px solid var(--color-border); }
.detail-section h4 { margin: 0 0 9px; color: var(--color-text-secondary); font-size: 11px; font-weight: 750; }
.contact-grid { display: grid; gap: 7px; font-size: 12px; overflow-wrap: anywhere; }
.contact-grid a { color: var(--color-primary); text-decoration: none; }
.contact-grid a:hover { text-decoration: underline; }
.content { margin: 0; padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface-hover); line-height: 1.72; white-space: pre-wrap; overflow-wrap: anywhere; }
.planning-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.planning-grid > div { padding: 11px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.planning-grid span,
.planning-grid strong { display: block; }
.planning-grid span { color: var(--color-text-secondary); font-size: 10px; }
.planning-grid strong { margin-top: 4px; font-size: 12px; }

.analysis-panel {
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 14px;
  border: 1px solid rgba(20, 112, 90, .2);
  border-radius: 8px;
  background: var(--color-primary-soft);
}
.analysis-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.analysis-head strong { font-size: 13px; }
.analysis-panel > p { margin: 0; color: var(--color-text); font-size: 12.5px; line-height: 1.7; white-space: pre-wrap; }
.analysis-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; }
.analysis-facts div { padding: 9px 10px; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-surface); }
.analysis-facts dt { color: var(--color-text-secondary); font-size: 10px; font-weight: 700; }
.analysis-facts dd { margin: 4px 0 0; font-size: 11.5px; line-height: 1.6; }
.analysis-services { margin-top: 1px; }
.chat-log-title { color: var(--color-text-secondary); font-size: 11px; font-weight: 750; }

.chat-thread {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 440px;
  padding: 14px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface-hover);
}

.chat-msg {
  max-width: 86%;
  padding: 9px 12px;
  border-radius: 11px;
  font-size: 12.5px;
  line-height: 1.68;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-msg small {
  display: block;
  margin-top: 5px;
  opacity: .58;
  font-size: 9.5px;
}

.chat-msg.is-user {
  align-self: flex-end;
  border-bottom-right-radius: 3px;
  background: var(--color-primary);
  color: #fff;
}

.chat-msg.is-assistant {
  align-self: flex-start;
  border: 1px solid var(--color-border);
  border-bottom-left-radius: 3px;
  background: var(--color-surface);
  color: var(--color-text);
}

.process-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.process-box label { margin-top: 4px; color: var(--color-text-secondary); font-size: 12px; font-weight: 650; }
.detail-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

.promo-funnel { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.promo-funnel-stage { padding: 10px 12px; border: 1px solid var(--color-border); border-radius: var(--radius-card); background: var(--color-surface); }
.pf-count { font-size: 20px; font-weight: 700; line-height: 1.2; }
.pf-label { font-size: 12px; color: var(--color-text-secondary); margin-top: 2px; }
.pf-cv { font-size: 11px; color: var(--color-primary); margin-top: 4px; }

@media (max-width: 900px) {
  .summary-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 720px) {
  .admin-page { padding: 14px; }
  .admin-header { align-items: flex-start; flex-direction: column; }
  .header-actions { flex-wrap: wrap; }
  .scope-tabs { overflow-x: auto; }
  .summary-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .list-toolbar { align-items: stretch; flex-direction: column; }
  .list-toolbar :deep(.el-input) { max-width: none !important; width: 100%; }
  .planning-grid { grid-template-columns: 1fr; }
  .analysis-facts { grid-template-columns: 1fr; }
  .chat-msg { max-width: 94%; }
  .promo-funnel { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
