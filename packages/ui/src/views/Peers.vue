<template>
  <PageFrame title="聊天" subtitle="和其它客户端互发消息" class="peer-page">
    <template #actions>
      <div class="header-actions">
        <div class="my-nickname">
          <span class="nickname-label">昵称</span>
          <span class="nickname-value">{{ myNickname || '未设置' }}</span>
          <el-button size="small" :icon="Edit" @click="showNickname = true">设置</el-button>
        </div>
        <el-button :icon="Refresh" @click="loadPeers" />
        <el-button :icon="Setting" @click="showRegister = true">节点设置</el-button>
      </div>
    </template>

    <div class="peer-layout">
      <aside class="peer-list glass-card">
        <div class="panel-title">在线节点</div>
        <div v-if="loading" class="panel-state">
          <el-skeleton :rows="5" animated />
        </div>
        <el-empty v-else-if="otherPeers.length === 0" description="暂时没有其他在线节点，节点上线后会自动出现" :image-size="64" />
        <button
          v-for="peer in otherPeers"
          :key="peer.nodeId"
          type="button"
          class="peer-item"
          :class="{ active: activePeer?.nodeId === peer.nodeId }"
          @click="selectPeer(peer)"
        >
          <span class="peer-avatar">{{ (peer.name || '?').slice(0, 1) }}</span>
          <span class="peer-info">
            <span class="peer-name">{{ peer.name }}</span>
            <span class="peer-meta">{{ peer.nodeId }}</span>
          </span>
          <span class="online-dot" />
        </button>
      </aside>

      <section class="chat-panel glass-card">
        <div v-if="!activePeer" class="chat-empty">
          <el-empty description="选择左侧节点开始聊天" />
        </div>
        <template v-else>
          <div class="chat-head">
            <div>
              <span class="chat-title">{{ activePeer.name }}</span>
              <span class="chat-sub">{{ activePeer.baseUrl }}</span>
            </div>
            <el-button size="small" :icon="Refresh" @click="reloadMessages" />
          </div>

          <div ref="messageList" class="message-list">
            <div v-if="messages.length === 0" class="message-empty">还没有消息，发送一条吧</div>
            <div
              v-for="m in messages"
              :key="m.id"
              class="message-row"
              :class="{ mine: m.direction === 'outgoing' || m.fromPeerId === ownNodeId }"
            >
              <div class="message-bubble">
                <div v-if="m.direction === 'incoming'" class="message-sender">{{ m.senderName || m.fromPeerId }}</div>
                <div class="message-text">{{ m.content }}</div>
                <div v-if="m.file" class="message-file">
                  <el-icon><Document /></el-icon>
                  {{ m.file.name || '附件' }}
                </div>
              </div>
            </div>
          </div>

          <form class="message-composer" @submit.prevent="sendMessage">
            <el-input v-model="draft" placeholder="输入消息..." />
            <el-button type="primary" :loading="sendingMessage" @click="sendMessage">发送</el-button>
          </form>
        </template>
      </section>
    </div>

    <!-- 昵称 / 节点设置弹窗：公共组件（原两段 el-dialog 已收敛到 common/NodeSettingsDialog） -->
    <NodeSettingsDialog
      v-model:nickname-visible="showNickname"
      v-model:register-visible="showRegister"
      :nickname="myNickname"
      :node="registerForm"
      :saving-nickname="savingNickname"
      :saving-register="savingRegister"
      @save-nickname="saveNickname"
      @save-register="saveRegister"
    />
  </PageFrame>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageFrame from '../components/common/PageFrame.vue';
import { Refresh, Document, Edit, Setting } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { api, LOCAL_API_BASE } from '../api/client';
import { startVisiblePolling } from '../utils/visible-polling';
import NodeSettingsDialog from '../components/common/NodeSettingsDialog.vue';

const peers = ref<any[]>([]);
const activePeer = ref<any | null>(null);
const messages = ref<any[]>([]);
const ownNodeId = ref('');
const draft = ref('');
const loading = ref(false);
const showRegister = ref(false);
const savingRegister = ref(false);
const sendingMessage = ref(false);
const lastSince = ref(0);
const messageList = ref<HTMLElement | null>(null);
/** 可见性感知轮询的停止函数（2026-10-11：切走标签页时不再空转） */
let stopPolling: (() => void) | null = null;

const showNickname = ref(false);
const savingNickname = ref(false);
const myNickname = ref('');

const registerForm = ref({ nodeId: '', baseUrl: '', capabilities: 'chat' });

const otherPeers = computed(() => peers.value.filter((p) => p.nodeId !== ownNodeId.value));

function callbackBase(): string {
  if (typeof window !== 'undefined' && window.location && window.location.origin && !window.location.origin.startsWith('file')) {
    return window.location.origin;
  }
  // file:// (Electron) 下没有可用 origin → 用本实例后端基址（端口随实例，不写死 3001）
  return LOCAL_API_BASE.replace(/\/api$/, '');
}

function genNodeId(): string {
  const g = (globalThis as any).crypto;
  if (g?.randomUUID) return `peer-${g.randomUUID()}`;
  return `peer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function lsGet(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function lsSet(key: string, val: string) {
  try { localStorage.setItem(key, val); } catch {}
}

onMounted(async () => {
  await ensureSelf();
  loadPeers();
  // ★★★ 2026-10-11：改用可见性感知轮询（节点消息在服务端无推送通道，只能拉；
  //   但切走标签页时不该继续空转，见 utils/visible-polling）。
  stopPolling = startVisiblePolling(pollMessages, { intervalMs: 3000 });
});

onBeforeUnmount(() => {
  if (stopPolling) { stopPolling(); stopPolling = null; }
});

async function ensureSelf() {
  let nodeId = lsGet('peer_node_id');
  let name = lsGet('peer_name');
  let baseUrl = lsGet('peer_base_url');
  if (!nodeId) {
    nodeId = genNodeId();
    name = `用户${Math.floor(Math.random() * 9000 + 1000)}`;
    baseUrl = callbackBase();
    lsSet('peer_node_id', nodeId);
    lsSet('peer_name', name);
    lsSet('peer_base_url', baseUrl);
  }
  const res = await api.post<any>('/peers/register', {
    nodeId,
    name: name || '匿名',
    baseUrl: baseUrl || callbackBase(),
    capabilities: ['chat'],
  });
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  ownNodeId.value = nodeId;
  myNickname.value = res.data?.name || name;
  registerForm.value = { nodeId, baseUrl: baseUrl || callbackBase(), capabilities: 'chat' };
}

async function loadPeers() {
  loading.value = true;
  const res = await api.get<any[]>('/peers');
  loading.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  peers.value = res.data || [];
  const me = peers.value.find((p) => p.nodeId === ownNodeId.value);
  if (me) myNickname.value = me.name;
}

async function saveNickname(name: string) {
  savingNickname.value = true;
  const baseUrl = registerForm.value.baseUrl || callbackBase();
  const res = await api.post<any>('/peers/register', {
    nodeId: ownNodeId.value,
    name,
    baseUrl,
    capabilities: ['chat'],
  });
  savingNickname.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  myNickname.value = name;
  lsSet('peer_name', name);
  ElMessage.success('昵称已更新');
  showNickname.value = false;
  await loadPeers();
}

async function saveRegister(values: { baseUrl: string; capabilities: string }) {
  savingRegister.value = true;
  const res = await api.post<any>('/peers/register', {
    nodeId: ownNodeId.value,
    name: myNickname.value || '匿名',
    baseUrl: values.baseUrl,
    capabilities: values.capabilities.split(',').map((s) => s.trim()).filter(Boolean),
  });
  savingRegister.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  lsSet('peer_base_url', values.baseUrl);
  ElMessage.success('已保存');
  showRegister.value = false;
  await loadPeers();
}

function selectPeer(peer: any) {
  activePeer.value = peer;
  messages.value = [];
  lastSince.value = 0;
  reloadMessages();
}

async function reloadMessages() {
  if (!activePeer.value || !ownNodeId.value) return;
  lastSince.value = 0;
  messages.value = [];
  await pollMessages();
}

async function pollMessages() {
  if (!activePeer.value || !ownNodeId.value) return;
  const res = await api.get<any[]>(
    `/peers/chat/poll?peerId=${encodeURIComponent(ownNodeId.value)}&since=${lastSince.value}&limit=100`,
  );
  if ('error' in res) return;
  const next = res.data || [];
  if (next.length > 0) {
    const existing = new Set(messages.value.map((m) => m.id));
    for (const msg of next) if (!existing.has(msg.id)) messages.value.push(msg);
    lastSince.value = Math.max(...next.map((m) => Number(m.createdAt) || 0), lastSince.value);
    scrollToBottom();
  }
}

async function sendMessage() {
  if (!activePeer.value || !ownNodeId.value || !draft.value.trim()) return;
  sendingMessage.value = true;
  const res = await api.post<any>('/peers/chat/send', {
    fromPeerId: ownNodeId.value,
    toPeerId: activePeer.value.nodeId,
    content: draft.value.trim(),
    senderName: myNickname.value,
  });
  sendingMessage.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  draft.value = '';
  await pollMessages();
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    if (messageList.value) messageList.value.scrollTop = messageList.value.scrollHeight;
  });
}
</script>

<style scoped>
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.my-nickname {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  font-size: 13px;
}

.nickname-label {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.nickname-value {
  font-weight: 600;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.peer-layout {
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 16px;
  min-height: 0;
}

.peer-list,
.chat-panel {
  min-height: 520px;
  border-radius: var(--radius-md);
  padding: 16px;
}

.peer-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.panel-title {
  font-size: 14px;
  font-weight: 700;
}

.panel-state {
  padding: 16px 0;
}

.peer-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  background: transparent;
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
}

.peer-item:hover {
  background: var(--glass-bg-hover);
}

.peer-item.active {
  border-color: var(--color-primary);
  background: rgba(124, 58, 237, 0.08);
}

.peer-avatar {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  background: var(--gradient-primary);
  color: white;
}

.peer-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.peer-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.peer-meta {
  font-size: 11px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.online-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #22c55e;
  box-shadow: 0 0 6px rgba(34, 197, 94, 0.8);
}

.chat-panel {
  display: flex;
  flex-direction: column;
}

.chat-empty {
  margin: auto;
}

.chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--glass-border);
}

.chat-title {
  font-weight: 700;
}

.chat-sub {
  margin-left: 8px;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.message-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 0;
}

.message-empty {
  margin: auto;
  color: var(--color-text-secondary);
  font-size: 13px;
}

.message-row {
  display: flex;
}

.message-row.mine {
  justify-content: flex-end;
}

.message-bubble {
  max-width: 72%;
  padding: 10px 12px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--color-text) 5%, transparent);
}

.message-row.mine .message-bubble {
  background: var(--color-primary);
  color: white;
}

.message-sender {
  font-size: 11px;
  margin-bottom: 4px;
  color: var(--color-text-secondary);
}

.message-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.message-file {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
}

.message-composer {
  display: flex;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--glass-border);
}

@media (max-width: 767px) {
  .peer-layout {
    grid-template-columns: 1fr;
  }
  .peer-list,
  .chat-panel {
    min-height: 0;
  }
}
</style>
