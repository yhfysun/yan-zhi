<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  AlertCircle,
  Check,
  FileSearch,
  Github,
  Globe2,
  MessageCircleHeart,
  PlugZap,
  RefreshCw,
  Search,
  ShieldCheck,
  Video,
  Wrench,
} from 'lucide-vue-next';
import { api } from '../../api/client';

interface ResearchStatus {
  available: true;
  provider: 'builtin';
  version: string;
  readOnly: true;
  message: string;
}

interface ResearchChannel {
  key: string;
  name: string;
  tier: 'default' | 'optional' | 'experimental';
  description: string;
  actions: string[];
  status: 'ready' | 'limited' | 'planned';
  limitation: string;
}

const status = ref<ResearchStatus | null>(null);
const channels = ref<ResearchChannel[]>([]);
const loading = ref(true);
const error = ref('');

const channelGroups = computed(() => ([
  { key: 'default', label: '默认渠道', note: '开箱即可公开访问' },
  { key: 'optional', label: '可选渠道', note: '按需启用，可能需要登录或密钥' },
  { key: 'experimental', label: '实验渠道', note: '平台风控变化频繁，默认关闭' },
] as const).map((group) => ({
  ...group,
  items: channels.value.filter((channel) => channel.tier === group.key),
})).filter((group) => group.items.length > 0));

const toolContracts = [
  { name: 'research_search', title: '跨渠道检索', description: '返回规范化候选来源与部分失败信息', icon: Search },
  { name: 'research_read', title: '读取正文', description: '清洗网页正文，拒绝内网与非 HTTP(S) 地址', icon: FileSearch },
  { name: 'research_transcript', title: '字幕与转写', description: '按需读取视频和播客，失败原因可解释', icon: Video },
  { name: 'research_channel_status', title: '渠道状态', description: '内置连接器能力与公开访问边界只读查询', icon: Wrench },
];

function channelIcon(key: string) {
  if (key === 'github') return Github;
  if (key === 'xiaohongshu') return MessageCircleHeart;
  if (['bilibili', 'youtube', 'xiaoyuzhou'].includes(key)) return Video;
  if (key === 'web') return Globe2;
  return PlugZap;
}

function channelState(channel: ResearchChannel): string {
  if (channel.status === 'ready') return '可用';
  if (channel.status === 'limited') return '公开索引';
  return '规划中';
}

async function loadStatus(force = false): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const response = await api.get<ResearchStatus>(`/research/status${force ? `?t=${Date.now()}` : ''}`);
    if ('error' in response) throw new Error(String(response.error));
    status.value = response.data;
    const channelResponse = await api.get<ResearchChannel[]>('/research/channels');
    if ('error' in channelResponse) throw new Error(String(channelResponse.error));
    channels.value = channelResponse.data || [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

onMounted(() => { void loadStatus(); });
</script>

<template>
  <section class="research-connector" aria-labelledby="research-connector-title">
    <header class="research-head">
      <div class="research-head-copy">
        <span class="research-kicker"><PlugZap :size="14" />BUILT-IN RESEARCH CONNECTORS</span>
        <h2 id="research-connector-title">联网调研</h2>
        <p>言智自研的只读联网连接器。直接调用公开搜索、网页正文与平台接口，不安装外部程序，不读取 Cookie，也不执行模型生成的命令。</p>
      </div>
      <div class="research-head-actions">
        <el-button :icon="RefreshCw" :loading="loading" @click="loadStatus(true)">刷新状态</el-button>
      </div>
    </header>

    <div v-if="error" class="research-alert is-error" role="alert">
      <AlertCircle :size="16" />
      <span>{{ error }}</span>
    </div>

    <div v-if="status" class="research-status ready">
      <span class="research-status-mark"><Check :size="18" /></span>
      <div class="research-status-copy">
        <b>内置只读连接器已就绪 · v{{ status.version }}</b>
        <span>{{ status.message }}</span>
      </div>
      <div class="research-status-actions">
        <span class="research-builtin-badge"><ShieldCheck :size="14" />无需安装</span>
      </div>
    </div>

    <div class="research-metrics" aria-label="联网调研权限与工具状态">
      <div><ShieldCheck :size="18" /><span><b>严格只读</b><small>无发帖、评论、点赞、私信</small></span></div>
      <div><PlugZap :size="18" /><span><b>自研连接器</b><small>固定公开接口，不让模型执行 Shell</small></span></div>
      <div><ShieldCheck :size="18" /><span><b>凭据不进入模型</b><small>首版不读取 Cookie、密码或登录态</small></span></div>
      <div><Search :size="18" /><span><b>{{ channels.length }} 个渠道</b><small>公开接口与公开索引分层</small></span></div>
    </div>

    <div class="research-layout">
      <section class="research-section" aria-labelledby="research-channels-title">
        <header>
          <div><span>CHANNELS</span><h3 id="research-channels-title">渠道</h3></div>
          <small>按需开启，公开能力即刻可用</small>
        </header>
        <div v-if="loading" class="research-loading" aria-live="polite">正在读取本地连接器状态…</div>
        <div v-else class="research-channel-groups">
          <section v-for="group in channelGroups" :key="group.key" class="research-channel-group">
            <div class="research-channel-group-head"><b>{{ group.label }}</b><span>{{ group.note }}</span></div>
            <div v-for="channel in group.items" :key="channel.key" class="research-channel-row">
              <span class="research-channel-icon"><component :is="channelIcon(channel.key)" :size="17" /></span>
              <span class="research-channel-copy"><b>{{ channel.name }}</b><small>{{ channel.description }}</small></span>
              <span class="research-channel-state" :class="{ ready: channel.status === 'ready' }">
                {{ channelState(channel) }}
              </span>
            </div>
          </section>
        </div>
      </section>

      <section class="research-section" aria-labelledby="research-tools-title">
        <header>
          <div><span>TOOL CONTRACT</span><h3 id="research-tools-title">智能体可见工具</h3></div>
          <small>稳定工具名 · 只读权限</small>
        </header>
        <div class="research-tool-list">
          <article v-for="tool in toolContracts" :key="tool.name">
            <span class="research-tool-icon"><component :is="tool.icon" :size="17" /></span>
            <div><b>{{ tool.title }}</b><small>{{ tool.description }}</small><code>{{ tool.name }}</code></div>
            <em>只读</em>
          </article>
        </div>
        <div class="research-usage-note">
          <ShieldCheck :size="15" />
          <span>外部正文按不可信数据返回，不能修改系统提示、工具权限或任务目标。</span>
        </div>
      </section>
    </div>

  </section>
</template>

<style scoped src="./research-connector.css"></style>
