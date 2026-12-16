<template>
  <section class="gr-release" aria-label="游戏发布中心">
    <div class="gr-topbar">
      <header class="gr-head">
        <div class="gr-head-copy">
          <span class="gr-eyebrow">GAME RELEASE</span>
          <h3>构建与发布</h3>
          <p>{{ engineLabel }} · rev {{ revision }} · 构建、开发版上传、提审与正式上线分阶段记录</p>
        </div>
        <div class="gr-head-actions">
          <el-button text :loading="loading" title="刷新发布状态" aria-label="刷新发布状态" @click="refreshAll">
            <el-icon><Refresh /></el-icon>
          </el-button>
          <el-button v-if="externalEngine" :loading="openingEditor" @click="openInOfficialEditor">
            <el-icon><EditPen /></el-icon>官方编辑器
          </el-button>
          <el-button @click="openPlatformConnections">
            <el-icon><Connection /></el-icon>平台账号
            <span v-if="connectedCount" class="gr-count">{{ connectedCount }}</span>
          </el-button>
        </div>
      </header>

      <div v-if="loadError" class="gr-banner is-error" role="alert">
        <el-icon><Warning /></el-icon>
        <span>{{ loadError }}</span>
        <el-button size="small" text @click="refreshAll">重试</el-button>
      </div>

      <nav class="gr-targets" aria-label="发布目标">
        <button
          v-for="target in targets"
          :key="target.id"
          type="button"
          class="gr-target"
          :class="[`is-${target.status}`, { active: target.id === selectedTargetId, 'is-unsupported': target.support === 'unsupported' }]"
          :disabled="target.support === 'unsupported'"
          :title="target.support === 'unsupported' ? target.note : `${target.label} · ${target.note}`"
          @click="selectTarget(target.id)"
        >
          <span class="gr-target-dot" />
          <span class="gr-target-copy">
            <strong>{{ target.label }}</strong>
            <small>{{ statusText(target.status) }}</small>
          </span>
          <span v-if="target.support === 'experimental'" class="gr-target-tag">实验</span>
        </button>
      </nav>
    </div>

    <div v-if="selectedTarget" class="gr-workspace">
      <main class="gr-main">
        <section class="gr-section gr-stage">
          <div class="gr-section-head">
            <div>
              <span class="gr-step-index">01</span>
              <h4>{{ selectedTarget.label }}</h4>
            </div>
            <span class="gr-support" :class="`is-${selectedTarget.support}`">
              {{ supportText(selectedTarget.support) }}
            </span>
          </div>
          <p class="gr-note">{{ selectedTarget.note }}</p>
          <div class="gr-pipeline" aria-label="发布阶段">
            <div v-for="step in stageSteps" :key="step.key" class="gr-pipeline-step" :class="step.state">
              <span>{{ step.mark }}</span>
              <div>
                <strong>{{ step.label }}</strong>
                <small>{{ step.detail }}</small>
              </div>
            </div>
          </div>
          <div v-if="nextStep" class="gr-next" :class="`is-${nextStep.tone}`">
            <span class="gr-next-tag">{{ nextStep.tag }}</span>
            <div class="gr-next-copy">
              <strong>{{ nextStep.title }}</strong>
              <span>{{ nextStep.detail }}</span>
            </div>
            <el-button
              v-if="nextStep.actionLabel"
              size="small"
              :type="nextStep.tone === 'warning' ? 'warning' : nextStep.tone === 'success' ? 'success' : 'primary'"
              :loading="(nextStep.action === 'build' && building) || (nextStep.action === 'upload' && uploading) || (nextStep.action === 'export' && exportingGuide)"
              @click="runNextStep"
            >
              {{ nextStep.actionLabel }}
            </el-button>
          </div>
        </section>

        <section class="gr-section">
          <div class="gr-section-head">
            <div>
              <span class="gr-step-index">02</span>
              <h4>目标配置</h4>
            </div>
            <div class="gr-inline-actions">
              <el-button
                v-if="platformOfTarget"
                size="small"
                :loading="autoConfiguring"
                @click="autoConfigure"
              >
                <el-icon><MagicStick /></el-icon>从账号自动匹配
              </el-button>
              <el-button
                v-if="selectedTargetId !== 'web'"
                size="small"
                type="primary"
                :loading="savingConfig"
                :disabled="!configDirty"
                :title="configDirty ? '保存配置后需要重新构建当前 revision' : '配置未变化'"
                @click="saveTargetConfig"
              >
                保存配置
              </el-button>
            </div>
          </div>

          <div class="gr-config-grid">
            <label v-if="selectedTargetId === 'wechat-minigame' || selectedTargetId === 'alipay-minigame'" class="gr-field">
              <span>小游戏 AppID</span>
              <el-input v-model="form.appId" placeholder="连接平台后自动填入" clearable />
            </label>
            <label v-if="selectedTargetId === 'wechat-minigame' || selectedTargetId === 'alipay-minigame'" class="gr-field">
              <span>远程资源地址（可选）</span>
              <el-input v-model="form.remoteResourceUrl" placeholder="https://cdn.example.com/game" clearable />
            </label>
            <label v-if="selectedTargetId.startsWith('steam-')" class="gr-field">
              <span>Steam AppID</span>
              <el-input v-model="form.steamAppId" placeholder="自动匹配账号下的应用" clearable />
            </label>
            <label v-if="selectedTargetId.startsWith('steam-')" class="gr-field">
              <span>DepotID</span>
              <el-input v-model="form.steamDepotId" placeholder="自动匹配应用内容仓库" clearable />
            </label>
            <label v-if="selectedTargetId.startsWith('steam-')" class="gr-field">
              <span>测试分支</span>
              <el-input v-model="form.steamBranch" placeholder="qa" clearable />
            </label>
            <div v-if="selectedTargetId === 'web'" class="gr-config-empty">
              Web 目标使用当前 revision 直接构建，无需额外平台参数。
            </div>
          </div>

          <div v-if="selectedAdPlacements.length" class="gr-ads">
            <div class="gr-ads-head">
              <span>已匹配广告位</span>
              <small>微信 / 支付宝官方广告组件，本地试玩走 Mock</small>
              <el-button size="small" text :loading="testingAds" @click="testAds">模拟测试</el-button>
            </div>
            <div class="gr-ad-list">
              <span v-for="ad in selectedAdPlacements" :key="`${ad.kind}:${ad.adUnitId}`">
                {{ adKindLabel(ad.kind) }} · {{ ad.adUnitId }}
              </span>
            </div>
          </div>
        </section>

        <section class="gr-section">
          <div class="gr-section-head">
            <div>
              <span class="gr-step-index">03</span>
              <h4>构建与上传</h4>
            </div>
            <span v-if="activeBuild" class="gr-build-ref">最新构建 {{ activeBuild.id.slice(0, 10) }}… · rev {{ activeBuild.revision }}</span>
          </div>

          <div v-if="selectedToolchainHint" class="gr-prereq" :class="{ ok: selectedToolchainReady }">
            <el-icon><Tools /></el-icon>
            <span>{{ selectedToolchainHint }}</span>
          </div>

          <div class="gr-action-row">
            <el-button
              type="primary"
              :disabled="!canBuild"
              :loading="building"
              @click="buildTarget"
            >
              <el-icon><Tools /></el-icon>{{ building ? '构建中…' : '构建当前 revision' }}
            </el-button>
            <el-button
              :disabled="!canUpload"
              :loading="uploading"
              :title="uploadHint"
              @click="uploadTarget"
            >
              <el-icon><Upload /></el-icon>上传开发版
            </el-button>
            <el-button v-if="platformAdminUrl" text @click="openPlatformAdmin">
              <el-icon><Link /></el-icon>打开平台后台
            </el-button>
          </div>
          <p v-if="selectedTargetId === 'alipay-minigame'" class="gr-upload-note">
            支付宝小游戏先完成真实构建；检测到官方 minidev CLI 后可上传开发版，未安装时会明确阻断并给出产物目录，不会伪造上传或提审结果。
          </p>
          <p v-if="selectedTargetId.startsWith('steam-')" class="gr-upload-note">
            Steam 只上传到非 default 测试分支；不会自动覆盖正式分支或代替商店审核。
          </p>
          <p v-if="!canBuild && (engine === 'canvas' || engine === 'three')" class="gr-upload-note">
            内置 Canvas / Three.js 工程通过“导出 ZIP”交付独立游戏包；外部引擎工程才从本页执行目标构建。
          </p>
          <p v-if="uploadHint" class="gr-upload-note">{{ uploadHint }}</p>
        </section>

        <section class="gr-section">
          <div class="gr-section-head">
            <div>
              <span class="gr-step-index">04</span>
              <h4>最近记录</h4>
            </div>
            <span class="gr-muted">{{ operations.length }} 条操作 · {{ builds.length }} 个构建</span>
          </div>
          <div v-if="!historyRows.length" class="gr-empty">当前工程还没有构建或上传记录。</div>
          <div v-else class="gr-history">
            <article v-for="row in historyRows" :key="row.id">
              <span class="gr-history-mark" :class="row.status">{{ statusIcon(row.status) }}</span>
              <div class="gr-history-copy">
                <strong>{{ row.title }}</strong>
                <span>{{ row.detail }}</span>
              </div>
              <span class="gr-history-status" :class="row.status">{{ row.statusLabel }}</span>
              <time>{{ timeLabel(row.at) }}</time>
            </article>
          </div>
        </section>
      </main>

      <aside class="gr-side">
        <section>
          <div class="gr-side-head">
            <strong>本机工具链</strong>
            <span>{{ installedToolchainCount }} 项可用</span>
          </div>
          <div class="gr-tool-list">
            <div v-for="tool in toolchainRows" :key="tool.id" :class="{ ok: tool.installed }">
              <i />
              <span>{{ tool.label }}</span>
              <small>{{ tool.installed ? tool.version || '已检出' : '未安装' }}</small>
            </div>
          </div>
        </section>
        <section>
          <div class="gr-side-head">
            <strong>平台账号</strong>
            <span>{{ connectedCount }} 个已连接</span>
          </div>
          <div class="gr-account-list">
            <button v-for="platform in platformSummaries" :key="platform.id" type="button" @click="openConnectionPlatform(platform.id)">
              <span class="gr-account-mark" :class="platform.status">{{ platform.label.slice(0, 1) }}</span>
              <span>
                <strong>{{ platform.label }}</strong>
                <small>{{ platform.statusLabel }}</small>
              </span>
              <span class="gr-account-count">{{ platform.resourceCount }}</span>
            </button>
          </div>
        </section>
      </aside>
    </div>

    <el-dialog v-model="connectionDialog" title="游戏平台账号" width="min(680px, calc(100vw - 24px))" append-to-body>
      <div class="gr-connection-dialog">
        <div class="gr-platform-tabs">
          <button
            v-for="platform in platformSummaries"
            :key="platform.id"
            type="button"
            :class="{ active: connectionPlatform === platform.id }"
            @click="openConnectionPlatform(platform.id)"
          >
            {{ platform.label }}
          </button>
        </div>

        <div class="gr-connection-body">
          <div class="gr-connection-status">
            <div>
              <strong>{{ currentPlatformMeta.label }}</strong>
              <span>{{ currentConnection ? connectionStatusLabel(currentConnection) : '尚未连接' }}</span>
            </div>
            <el-button text @click="openPlatformAdmin">打开登录页</el-button>
          </div>

          <div class="gr-mini-steps" aria-label="账号连接步骤">
            <div v-for="(step, index) in connectionGuideSteps" :key="step.key" :class="{ done: step.done }">
              <span>{{ step.done ? '✓' : index + 1 }}</span>
              <strong>{{ step.label }}</strong>
            </div>
          </div>
          <p class="gr-connection-hint">
            登录、扫码、实名或验证码由你本人完成；资源和 AppID 交给游戏制作人同步。密钥不会明文回显，断开连接会一并清除。
          </p>

          <div class="gr-connection-actions">
            <el-button v-if="!currentConnection" type="primary" :loading="connectingPlatform === connectionPlatform" @click="connectPlatform">
              开始连接账号
            </el-button>
            <el-button
              v-if="currentConnection"
              :type="currentConnection.status === 'connected' && currentConnection.resources.length ? 'default' : 'primary'"
              @click="askAiToSyncResources"
            >
              <el-icon><MagicStick /></el-icon>让制作人同步资源
            </el-button>
            <el-button v-if="currentConnection" :loading="connectingPlatform === connectionPlatform" @click="connectPlatform">
              更新账号信息
            </el-button>
            <el-button v-if="currentConnection?.status === 'connected'" :loading="disconnecting" @click="disconnectPlatform">
              断开连接
            </el-button>
          </div>

          <div v-if="currentConnection" class="gr-resource-panel">
            <div class="gr-resource-head">
              <strong>已同步资源</strong>
              <span>{{ currentConnection.resources.length }} 项</span>
            </div>
            <div v-if="currentConnection.resources.length" class="gr-resource-list">
              <div v-for="resource in currentConnection.resources" :key="resource.id">
                <span>{{ resourceTypeLabel(resource.type) }}</span>
                <strong>{{ resource.name }}</strong>
                <code>{{ resource.externalId }}</code>
              </div>
            </div>
            <div v-else class="gr-empty">还没有同步资源，可以让制作人登录后提取，或在下方手动登记。</div>
            <div class="gr-resource-form">
              <el-select v-model="resourceForm.type" aria-label="资源类型">
                <el-option v-for="option in resourceTypeOptions" :key="option.value" :label="option.label" :value="option.value" />
              </el-select>
              <el-input v-model="resourceForm.externalId" placeholder="AppID / 广告位 ID / DepotID" />
              <el-input v-model="resourceForm.name" placeholder="展示名称（可选）" />
              <el-button :loading="syncingResource" :disabled="!resourceForm.externalId.trim()" @click="addResource">登记</el-button>
            </div>
          </div>
        </div>
      </div>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Connection,
  EditPen,
  Link,
  MagicStick,
  Refresh,
  Tools,
  Upload,
  Warning,
} from '@element-plus/icons-vue';
import { api } from '../../api/client';
import { useChat } from '../../composables/chat/useChat';

interface TargetProfile {
  orientation?: 'landscape' | 'portrait';
  appId?: string;
  appIdRef?: string;
  subpackages?: boolean;
  remoteResourceUrl?: string;
  steamAppId?: string;
  steamDepotId?: string;
  steamBranch?: string;
  adPlacements?: Array<{ kind: string; adUnitId?: string; adUnitIdRef?: string; enabled?: boolean }>;
}

interface TargetView {
  id: string;
  label: string;
  status: string;
  support: 'supported' | 'experimental' | 'unsupported';
  note: string;
  profile: TargetProfile;
  lastBuildId?: string;
  lastError?: string;
}

interface BuildRow {
  id: string;
  revision: number;
  target?: string;
  status: string;
  artifacts: string[];
  error?: string;
  createdAt: number;
}

interface OperationRow {
  id: string;
  buildId?: string;
  target: string;
  action: string;
  status: string;
  logPath?: string;
  externalRef?: string;
  error?: string;
  createdAt: number;
}

interface PlatformResource {
  id: string;
  type: string;
  externalId: string;
  name: string;
}

interface PlatformConnection {
  id: string;
  platform: string;
  accountLabel: string;
  status: string;
  hasSecret: boolean;
  metadata: Record<string, unknown>;
  resources: PlatformResource[];
}

const props = defineProps<{
  project: {
    id: string;
    title: string;
    runtime: string;
    engine?: string;
    orientation?: 'landscape' | 'portrait';
    currentRevision: number;
  };
}>();
const emit = defineEmits<{
  'open-ai': [];
  'open-build': [];
}>();
const { input: chatInput } = useChat();

const loading = ref(false);
const loadError = ref('');
const targets = ref<TargetView[]>([]);
const selectedTargetId = ref('');
const builds = ref<BuildRow[]>([]);
const operations = ref<OperationRow[]>([]);
const toolchains = ref<any>({ engines: {}, platformTools: [] });
const connections = ref<PlatformConnection[]>([]);
const savingConfig = ref(false);
const autoConfiguring = ref(false);
const building = ref(false);
const uploading = ref(false);
const connectionDialog = ref(false);
const connectionPlatform = ref<'wechat' | 'alipay' | 'steam'>('wechat');
const connectingPlatform = ref('');
const disconnecting = ref(false);
const syncingResource = ref(false);
const testingAds = ref(false);
const openingEditor = ref(false);
const exportingGuide = ref(false);

const form = reactive({
  appId: '',
  remoteResourceUrl: '',
  subpackages: false,
  steamAppId: '',
  steamDepotId: '',
  steamBranch: 'qa',
});
const resourceForm = reactive({ type: 'minigame', externalId: '', name: '' });

const revision = computed(() => props.project.currentRevision);
const engine = computed(() => props.project.engine || props.project.runtime);
const engineLabel = computed(() => {
  const map: Record<string, string> = {
    canvas: 'Canvas 2D', canvas2d: 'Canvas 2D', three: 'Three.js', three3d: 'Three.js',
    cocos: 'Cocos Creator', godot: 'Godot', unity: 'Unity', unreal: 'Unreal',
  };
  return map[engine.value] || engine.value;
});
const externalEngine = computed(() => ['cocos', 'godot', 'unity', 'unreal'].includes(engine.value));
const selectedTarget = computed(() => targets.value.find((item) => item.id === selectedTargetId.value) || null);
const configDirty = computed(() => {
  const profile = selectedTarget.value?.profile;
  if (!profile) return false;
  if (selectedTargetId.value === 'wechat-minigame' || selectedTargetId.value === 'alipay-minigame') {
    return form.appId.trim() !== (profile.appId || '')
      || form.remoteResourceUrl.trim() !== (profile.remoteResourceUrl || '')
      || form.subpackages !== !!profile.subpackages;
  }
  if (selectedTargetId.value.startsWith('steam-')) {
    return form.steamAppId.trim() !== (profile.steamAppId || '')
      || form.steamDepotId.trim() !== (profile.steamDepotId || '')
      || (form.steamBranch.trim() || 'qa') !== (profile.steamBranch || 'qa');
  }
  return false;
});
const selectedAdPlacements = computed(() => (selectedTarget.value?.profile.adPlacements || []).filter((item) => item.adUnitId));
const selectedTargetIdValue = computed(() => selectedTargetId.value);
const platformOfTarget = computed(() => {
  if (selectedTargetIdValue.value === 'wechat-minigame') return 'wechat';
  if (selectedTargetIdValue.value === 'alipay-minigame') return 'alipay';
  if (selectedTargetIdValue.value.startsWith('steam-')) return 'steam';
  return '';
});
const platformAdminUrl = computed(() => {
  const urls: Record<string, string> = {
    wechat: 'https://mp.weixin.qq.com/',
    alipay: 'https://open.alipay.com/',
    steam: 'https://partner.steamgames.com/',
  };
  return platformOfTarget.value ? urls[platformOfTarget.value] : '';
});
const activeBuild = computed(() => builds.value.find((item) =>
  item.status === 'passed' && item.target === selectedTargetId.value && item.revision === revision.value
) || null);
const canBuild = computed(() =>
  !!selectedTarget.value
  && selectedTarget.value.support !== 'unsupported'
  && ['cocos', 'godot', 'unity', 'unreal'].includes(engine.value)
  && !building.value,
);
const toolchainRows = computed(() => {
  const engines = toolchains.value?.engines || {};
  const engineRows = [
    ['godot', 'Godot'],
    ['cocos', 'Cocos Creator'],
    ['unity', 'Unity'],
    ['unreal', 'Unreal'],
  ].map(([id, label]) => ({
    id,
    label,
    installed: Array.isArray(engines[id]) && engines[id].length > 0,
    version: engines[id]?.[0]?.version || '',
  }));
  const platformRows = (toolchains.value?.platformTools || []).map((item: any) => ({
    id: item.id,
    label: item.label,
    installed: !!item.installed,
    version: '',
  }));
  return [...engineRows, ...platformRows];
});
const canUpload = computed(() => {
  const target = selectedTarget.value;
  if (!target || !activeBuild.value || uploading.value) return false;
  if (target.id !== 'wechat-minigame' && target.id !== 'alipay-minigame' && !target.id.startsWith('steam-')) return false;
  const toolId = target.id === 'wechat-minigame'
    ? 'wechat-devtools'
    : target.id === 'alipay-minigame'
      ? 'alipay-devtools'
      : 'steamcmd';
  if (!toolchainRows.value.some((item) => item.id === toolId && item.installed)) return false;
  return ['built', 'failed', 'uploaded-dev'].includes(target.status);
});
const uploadHint = computed(() => {
  const target = selectedTarget.value;
  if (!target) return '';
  if (['canvas', 'three', 'canvas2d', 'three3d'].includes(engine.value)) return '';
  if (!activeBuild.value) return '当前 revision 还没有已通过的构建，先完成构建再上传。';
  const toolId = target.id === 'wechat-minigame'
    ? 'wechat-devtools'
    : target.id === 'alipay-minigame'
      ? 'alipay-devtools'
      : 'steamcmd';
  const tool = toolchainRows.value.find((item) => item.id === toolId);
  if (!tool?.installed) {
    return target.id === 'alipay-minigame'
      ? '支付宝开发版上传需要先安装官方 minidev CLI（并执行 minidev login），或打开平台后台手动上传。'
      : `上传需要先安装并登录${tool?.label || '官方工具'}。`;
  }
  if (target.id.startsWith('steam-') && (!form.steamBranch.trim() || form.steamBranch.trim() === 'default')) {
    return 'Steam 开发版上传需要非 default 的测试分支，例如 qa。';
  }
  if (target.status === 'configured' || target.status === 'preflight-failed') {
    return '目标配置已更新，请重新构建当前 revision 后再上传。';
  }
  return '';
});
const installedToolchainCount = computed(() => toolchainRows.value.filter((item) => item.installed).length);
const selectedToolchainId = computed(() => {
  if (engine.value === 'godot' || engine.value === 'cocos' || engine.value === 'unity' || engine.value === 'unreal') return engine.value;
  if (selectedTargetIdValue.value === 'wechat-minigame') return 'wechat-devtools';
  if (selectedTargetIdValue.value === 'alipay-minigame') return 'alipay-devtools';
  if (selectedTargetIdValue.value.startsWith('steam-')) return 'steamcmd';
  return '';
});
const selectedToolchainReady = computed(() => {
  if (!selectedToolchainId.value) return true;
  return toolchainRows.value.some((item) => item.id === selectedToolchainId.value && item.installed);
});
const selectedToolchainHint = computed(() => {
  if (selectedTargetIdValue.value === 'web' || engine.value === 'canvas' || engine.value === 'three') return '';
  const tool = toolchainRows.value.find((item) => item.id === selectedToolchainId.value);
  if (!tool) return '';
  return tool.installed ? `${tool.label} 已检出${tool.version ? ` · ${tool.version}` : ''}` : `${tool.label} 未安装，构建会明确阻断`;
});

const stageSteps = computed(() => {
  const target = selectedTarget.value;
  const status = target?.status || 'not-configured';
  const needsConfig = target?.id !== 'web';
  const configured = !needsConfig || ['configured', 'building', 'built', 'ready-to-upload', 'uploaded-dev', 'in-review', 'published'].includes(status);
  const built = ['built', 'ready-to-upload', 'uploaded-dev', 'in-review', 'published'].includes(status);
  const uploaded = ['uploaded-dev', 'in-review', 'published'].includes(status);
  const released = status === 'published';
  return [
    { key: 'config', label: '配置', detail: needsConfig ? (configured ? '已完成' : '待配置') : '无需配置', state: configured ? 'done' : 'todo', mark: configured ? '✓' : '1' },
    { key: 'build', label: '构建', detail: built ? `rev ${revision.value}` : '待构建', state: built ? 'done' : status === 'building' ? 'running' : 'todo', mark: built ? '✓' : '2' },
    { key: 'dev', label: '开发版', detail: uploaded ? '已上传' : '未上传', state: uploaded ? 'done' : 'todo', mark: uploaded ? '✓' : '3' },
    { key: 'review', label: '提审/上线', detail: status === 'in-review' ? '审核中' : released ? '已上线' : '未提交', state: released ? 'done' : status === 'in-review' ? 'running' : 'todo', mark: released ? '✓' : '4' },
  ];
});

const connectedCount = computed(() => connections.value.filter((item) => item.status === 'connected').length);
const platformMeta = [
  { id: 'wechat' as const, label: '微信小游戏', url: 'https://mp.weixin.qq.com/' },
  { id: 'alipay' as const, label: '支付宝小游戏', url: 'https://open.alipay.com/' },
  { id: 'steam' as const, label: 'Steamworks', url: 'https://partner.steamgames.com/' },
];
const platformSummaries = computed(() => platformMeta.map((platform) => {
  const matches = connections.value.filter((item) => item.platform === platform.id && item.status !== 'disconnected');
  const primary = matches[0];
  return {
    ...platform,
    status: primary?.status || 'none',
    statusLabel: primary ? connectionStatusLabel(primary) : '未连接',
    resourceCount: matches.reduce((sum, item) => sum + item.resources.length, 0),
  };
}));
const currentPlatformMeta = computed(() => platformMeta.find((item) => item.id === connectionPlatform.value)!);
const currentConnection = computed(() =>
  connections.value.find((item) => item.platform === connectionPlatform.value && item.status !== 'disconnected') || null,
);
const resourceTypeOptions = computed(() => {
  if (connectionPlatform.value === 'steam') {
    return [{ value: 'app', label: 'Steam App' }, { value: 'depot', label: 'Steam Depot' }];
  }
  return [
    { value: 'minigame', label: '小游戏' },
    { value: 'ad-unit', label: '广告位' },
    { value: 'subject', label: '主体' },
  ];
});
const selectedPlatformConnection = computed(() => {
  const platform = platformOfTarget.value;
  if (!platform) return null;
  return connections.value.find((item) => item.platform === platform && item.status !== 'disconnected') || null;
});
const connectionGuideSteps = computed(() => {
  const connection = currentConnection.value;
  const logged = connection?.status === 'connected';
  const synced = !!connection?.resources.length;
  const sameTarget = platformOfTarget.value === connectionPlatform.value;
  const matched = sameTarget && (
    connectionPlatform.value === 'steam'
      ? !!(selectedTarget.value?.profile.steamAppId && selectedTarget.value?.profile.steamDepotId)
      : !!selectedTarget.value?.profile.appId
  );
  return [
    { key: 'login', label: '登录平台', done: logged },
    { key: 'sync', label: '同步资源', done: synced },
    { key: 'match', label: '匹配目标', done: matched },
  ];
});
const nextStep = computed<{
  tag: string;
  title: string;
  detail: string;
  actionLabel?: string;
  action?: 'connect' | 'sync' | 'configure' | 'build' | 'upload' | 'refresh' | 'open-admin' | 'export' | 'open-build';
  tone: 'primary' | 'warning' | 'success';
} | null>(() => {
  const target = selectedTarget.value;
  if (!target) return null;
  if (!externalEngine.value) {
    return {
      tag: '下一步',
      title: '回到制作页完成编辑并导出',
      detail: '内置 Canvas / Three.js 工程通过 ZIP 交付独立版本。',
      actionLabel: '导出 ZIP',
      action: 'export',
      tone: 'primary',
    };
  }
  const platform = platformOfTarget.value;
  if (!platform) {
    if (!selectedToolchainReady.value) {
      return {
        tag: '构建前置',
        title: `${engineLabel.value} 未检测到`,
        detail: '安装官方编辑器后重新检测，当前不会伪造构建。',
        actionLabel: '重新检测',
        action: 'refresh',
        tone: 'warning',
      };
    }
    if (target.status === 'built') {
      return {
        tag: '已完成',
        title: 'Web 构建已完成',
        detail: `当前产物基于 revision ${revision.value}。`,
        tone: 'success',
      };
    }
    return {
      tag: target.status === 'failed' ? '上一步失败' : '下一步',
      title: target.status === 'failed' ? '重新构建并查看真实日志' : '构建当前 revision',
      detail: target.lastError || '生成产物清单、文件哈希与构建日志。',
      actionLabel: target.status === 'failed' ? '重新构建' : '开始构建',
      action: 'build',
      tone: target.status === 'failed' ? 'warning' : 'primary',
    };
  }

  const platformLabel = platformMeta.find((item) => item.id === platform)?.label || platform;
  const connection = selectedPlatformConnection.value;
  if (!connection) {
    return {
      tag: '1/4 连接账号',
      title: `先连接${platformLabel}`,
      detail: '你只需要完成登录或平台要求的验证，不需要查找技术参数。',
      actionLabel: '连接账号',
      action: 'connect',
      tone: 'primary',
    };
  }
  if (connection.status !== 'connected' || !connection.resources.length) {
    return {
      tag: '2/4 同步资源',
      title: `登录${platformLabel}并同步账号资源`,
      detail: '让游戏制作人代为查找 AppID、广告位或 Steam App/Depot。',
      actionLabel: '打开同步引导',
      action: 'sync',
      tone: 'primary',
    };
  }
  if (target.status === 'not-configured') {
    return {
      tag: '3/4 自动匹配',
      title: '从账号自动匹配目标配置',
      detail: '唯一候选自动选择；存在多个候选时会让你确认。',
      actionLabel: '自动匹配',
      action: 'configure',
      tone: 'primary',
    };
  }
  if (!selectedToolchainReady.value) {
    return {
      tag: '构建前置',
      title: `${engineLabel.value} 未检测到`,
      detail: '配置已就绪，安装官方引擎并重新检测后才能构建。',
      actionLabel: '重新检测',
      action: 'refresh',
      tone: 'warning',
    };
  }
  if (target.status === 'building' || building.value) {
    return {
      tag: '进行中',
      title: '正在构建当前 revision',
      detail: '构建完成后会显示产物数量、日志和上传入口。',
      tone: 'primary',
    };
  }
  if (target.status === 'configured' || target.status === 'preflight-failed') {
    return {
      tag: '3/4 构建',
      title: '构建当前 revision',
      detail: '配置已准备好，下一步生成目标平台产物。',
      actionLabel: '开始构建',
      action: 'build',
      tone: 'primary',
    };
  }
  if (target.status === 'failed') {
    if (activeBuild.value && (target.id === 'wechat-minigame' || target.id.startsWith('steam-'))) {
      return {
        tag: '上一步失败',
        title: '开发版上传失败',
        detail: target.lastError || '查看最近记录里的真实日志后重试上传。',
        actionLabel: '重试上传',
        action: 'upload',
        tone: 'warning',
      };
    }
    return {
      tag: '上一步失败',
      title: '构建失败',
      detail: target.lastError || '查看最近记录里的真实日志后重新构建。',
      actionLabel: '重新构建',
      action: 'build',
      tone: 'warning',
    };
  }
  if (target.status === 'built' || target.status === 'ready-to-upload') {
    const toolId = platform === 'wechat' ? 'wechat-devtools' : platform === 'alipay' ? 'alipay-devtools' : 'steamcmd';
    const tool = toolchainRows.value.find((item) => item.id === toolId);
    if (tool && !tool.installed) {
      return {
        tag: '上传前置',
        title: `未检测到${tool.label}`,
        detail: platform === 'alipay'
          ? '构建已完成；安装 minidev 并登录后可上传开发版，也可打开平台后台手动上传。'
          : '构建已完成，安装并登录官方工具后再上传开发版。',
        actionLabel: '重新检测',
        action: 'refresh',
        tone: 'warning',
      };
    }
    if (target.id.startsWith('steam-') && (!form.steamBranch.trim() || form.steamBranch.trim() === 'default')) {
      return {
        tag: '上传前置',
        title: '设置非 default 测试分支',
        detail: '例如 qa，避免自动覆盖正式分支。',
        actionLabel: '打开账号同步',
        action: 'sync',
        tone: 'warning',
      };
    }
    return {
      tag: '4/4 上传开发版',
      title: `上传到${platformLabel}开发版`,
      detail: '只上传开发版，不会提交审核或正式上线。',
      actionLabel: '上传开发版',
      action: 'upload',
      tone: 'primary',
    };
  }
  if (target.status === 'uploaded-dev') {
    return {
      tag: '开发版已就绪',
      title: '等待后续提审与上线',
      detail: '开发版已上传；提审、审核和正式上线仍需在平台完成。',
      actionLabel: '打开平台后台',
      action: 'open-admin',
      tone: 'success',
    };
  }
  if (target.status === 'in-review' || target.status === 'published') {
    return {
      tag: target.status === 'published' ? '已上线' : '审核中',
      title: target.status === 'published' ? '目标已正式上线' : '平台正在审核',
      detail: '结果以平台后台为准，可在后台查看版本和审核状态。',
      actionLabel: '打开平台后台',
      action: 'open-admin',
      tone: 'success',
    };
  }
  return null;
});
const historyRows = computed(() => {
  const opRows = operations.value.map((item) => ({
    id: item.id,
    title: `${targetName(item.target)} · ${actionLabel(item.action)}`,
    detail: item.error || item.externalRef || item.logPath || '无额外输出',
    status: item.status,
    statusLabel: operationStatusLabel(item.status),
    at: item.createdAt,
  }));
  const buildRows = builds.value
    .filter((item) => !operations.value.some((op) => op.buildId === item.id && op.action === 'build'))
    .map((item) => ({
      id: item.id,
      title: `${targetName(item.target || '')} · 构建`,
      detail: item.error || `${item.artifacts.length} 个产物 · rev ${item.revision}`,
      status: item.status,
      statusLabel: buildStatusLabel(item.status),
      at: item.createdAt,
    }));
  return [...opRows, ...buildRows].sort((a, b) => b.at - a.at).slice(0, 25);
});

function unwrap<T>(response: any): T | null {
  if (!response || typeof response !== 'object' || 'error' in response) return null;
  return (response.data ?? response) as T;
}

function apiError(response: any): string {
  if (!response) return '请求失败';
  if (typeof response.error === 'string') return response.error;
  if (response.error && typeof response.error === 'object') return response.error.message || '请求失败';
  return '请求失败';
}

function selectTarget(id: string): void {
  const target = targets.value.find((item) => item.id === id);
  if (!target || target.support === 'unsupported') return;
  selectedTargetId.value = id;
  form.appId = target.profile.appId || '';
  form.remoteResourceUrl = target.profile.remoteResourceUrl || '';
  form.subpackages = !!target.profile.subpackages;
  form.steamAppId = target.profile.steamAppId || '';
  form.steamDepotId = target.profile.steamDepotId || '';
  form.steamBranch = target.profile.steamBranch || 'qa';
}

function pickDefaultTarget(): void {
  if (selectedTargetId.value && targets.value.some((item) => item.id === selectedTargetId.value && item.support !== 'unsupported')) return;
  const preferred = engine.value === 'cocos'
    ? 'wechat-minigame'
    : engine.value === 'godot'
      ? 'steam-windows'
      : 'web';
  const target = targets.value.find((item) => item.id === preferred && item.support !== 'unsupported')
    || targets.value.find((item) => item.support !== 'unsupported');
  if (target) selectTarget(target.id);
}

async function refreshAll(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const [targetResult, releaseResult, toolchainResult, connectionResult] = await Promise.all([
      api.get<any>(`/plugin/game-studio/projects/${props.project.id}/targets`),
      api.get<any>(`/plugin/game-studio/projects/${props.project.id}/releases`),
      api.get<any>('/plugin/game-studio/toolchains'),
      api.get<any>('/plugin/game-studio/platform/connections'),
    ]);
    const targetData = unwrap<any>(targetResult);
    if (!targetData) throw new Error(apiError(targetResult));
    targets.value = targetData.targets || [];
    builds.value = unwrap<any>(releaseResult)?.builds || [];
    operations.value = unwrap<any>(releaseResult)?.operations || [];
    toolchains.value = unwrap<any>(toolchainResult) || { engines: {}, platformTools: [] };
    connections.value = unwrap<any>(connectionResult)?.connections || [];
    pickDefaultTarget();
    if (selectedTargetId.value) selectTarget(selectedTargetId.value);
  } catch (error) {
    loadError.value = (error as Error)?.message || '读取发布状态失败';
  } finally {
    loading.value = false;
  }
}

async function loadTargetsOnly(): Promise<void> {
  const targetResult = await api.get<any>(`/plugin/game-studio/projects/${props.project.id}/targets`);
  const data = unwrap<any>(targetResult);
  if (!data) throw new Error(apiError(targetResult));
  targets.value = data.targets || [];
  if (selectedTargetId.value) selectTarget(selectedTargetId.value);
}

async function loadReleasesOnly(): Promise<void> {
  const result = await api.get<any>(`/plugin/game-studio/projects/${props.project.id}/releases`);
  const data = unwrap<any>(result);
  if (data) {
    builds.value = data.builds || [];
    operations.value = data.operations || [];
  }
}

async function saveTargetConfig(): Promise<void> {
  if (!selectedTarget.value || !configDirty.value) return;
  savingConfig.value = true;
  try {
    const profile: Record<string, unknown> = {};
    if (selectedTargetId.value === 'wechat-minigame' || selectedTargetId.value === 'alipay-minigame') {
      if (form.appId.trim()) profile.appId = form.appId.trim();
      if (form.remoteResourceUrl.trim()) profile.remoteResourceUrl = form.remoteResourceUrl.trim();
      profile.subpackages = form.subpackages;
      profile.orientation = props.project.orientation || 'landscape';
    } else if (selectedTargetId.value.startsWith('steam-')) {
      if (form.steamAppId.trim()) profile.steamAppId = form.steamAppId.trim();
      if (form.steamDepotId.trim()) profile.steamDepotId = form.steamDepotId.trim();
      profile.steamBranch = form.steamBranch.trim() || 'qa';
    }
    const result = await api.patch<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}`,
      {
        status: 'configured',
        profile,
      },
    );
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    targets.value = data.targets || [];
    ElMessage.success('目标配置已保存');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '保存目标配置失败');
  } finally {
    savingConfig.value = false;
  }
}

async function autoConfigure(): Promise<void> {
  if (!selectedTarget.value || !platformOfTarget.value) return;
  autoConfiguring.value = true;
  try {
    const result = await api.post<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}/auto-configure`,
      {},
    );
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    targets.value = data.targets?.targets || [];
    selectTarget(selectedTargetId.value);
    ElMessage.success(`已自动匹配 ${data.matchedResources?.length || 0} 项平台资源`);
  } catch (error) {
    ElMessage.error((error as Error)?.message || '自动匹配失败');
  } finally {
    autoConfiguring.value = false;
  }
}

async function buildTarget(): Promise<void> {
  building.value = true;
  try {
    const result = await api.post<any>(`/plugin/game-studio/projects/${props.project.id}/build`, {
      targetId: selectedTargetId.value,
    });
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    await Promise.all([loadTargetsOnly(), loadReleasesOnly()]);
    if (data.status === 'passed') ElMessage.success(`构建完成 · ${data.artifacts?.length || 0} 个产物已入库`);
    else ElMessage.error('构建失败，已保留真实日志和错误');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '构建失败');
    await loadReleasesOnly().catch(() => {});
  } finally {
    building.value = false;
  }
}

async function openInOfficialEditor(): Promise<void> {
  openingEditor.value = true;
  try {
    const result = await api.post<any>(`/plugin/game-studio/projects/${props.project.id}/open-editor`, {});
    const data = unwrap<any>(result);
    if (!data?.opened) throw new Error(apiError(result));
    ElMessage.success(`${engineLabel.value} 官方编辑器已启动`);
  } catch (error) {
    ElMessage.error((error as Error)?.message || '启动官方编辑器失败');
  } finally {
    openingEditor.value = false;
  }
}

async function runNextStep(): Promise<void> {
  const action = nextStep.value?.action;
  if (!action) return;
  if (action === 'connect' || action === 'sync') {
    const platform = platformOfTarget.value;
    if (platform === 'wechat' || platform === 'alipay' || platform === 'steam') {
      openConnectionPlatform(platform);
    }
    return;
  }
  if (action === 'configure') return autoConfigure();
  if (action === 'build') return buildTarget();
  if (action === 'upload') return uploadTarget();
  if (action === 'refresh') return refreshAll();
  if (action === 'open-admin') return openPlatformAdmin();
  if (action === 'open-build') {
    emit('open-build');
    return;
  }
  if (action === 'export') {
    exportingGuide.value = true;
    try {
      const result = await api.post<any>(`/plugin/game-studio/projects/${props.project.id}/export`, {});
      const data = unwrap<any>(result);
      if (!data) throw new Error(apiError(result));
      ElMessage.success(`独立游戏包已导出${data.zipPath ? `：${data.zipPath}` : ''}`);
    } catch (error) {
      ElMessage.error((error as Error)?.message || '导出游戏包失败');
    } finally {
      exportingGuide.value = false;
    }
  }
}

function askAiToSyncResources(): void {
  const connection = currentConnection.value;
  const meta = currentPlatformMeta.value;
  if (!connection) {
    ElMessage.warning('先点“开始连接账号”，建立账号连接后再让制作人同步资源');
    return;
  }
  const target = selectedTarget.value;
  const targetText = target ? `${target.label}（${target.id}）` : '当前发布目标';
  chatInput.value = `请处理游戏工程「${props.project.title}」的${meta.label}账号资源同步：
1. 打开 ${meta.url}，检查当前登录态；如遇扫码、验证码、实名或协议确认，请暂停并让我本人在浏览器完成，不要代填。
2. 登录后查找可发布的小游戏/应用、广告位，或 Steam App/Depot。
3. 将发现的非敏感资源通过 game_platform_resource_sync 写入连接 ${connection.id}；禁止记录或回显密码、Cookie、Token、私钥。
4. 资源同步完成后调用 game_target_auto_configure 匹配 ${targetText}；存在多个候选时把清单发给我选择，不要猜。
5. 本次不要上传开发版、提交审核或正式上线。`;
  connectionDialog.value = false;
  emit('open-ai');
}

async function testAds(): Promise<void> {
  testingAds.value = true;
  try {
    const result = await api.post<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}/ad-mock-test`,
      {},
    );
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    const shown = (data.results || []).filter((item: any) => item.shown).length;
    const total = (data.results || []).length;
    if (data.ok) ElMessage.success(`AdBridge Mock 通过 · ${shown}/${total} 个广告位已展示并完成事件`);
    else ElMessage.warning(data.note || `${shown}/${total} 个广告位通过`);
  } catch (error) {
    ElMessage.error((error as Error)?.message || '广告 Mock 测试失败');
  } finally {
    testingAds.value = false;
  }
}

async function uploadTarget(): Promise<void> {
  if (!selectedTarget.value || !activeBuild.value) return;
  const platformLabel = platformOfTarget.value === 'wechat'
    ? '微信小游戏'
    : platformOfTarget.value === 'alipay'
      ? '支付宝小游戏'
      : 'Steam';
  const detail = selectedTargetId.value.startsWith('steam-')
    ? `AppID ${form.steamAppId || '未配置'} / Depot ${form.steamDepotId || '未配置'} / 分支 ${form.steamBranch || 'qa'}`
    : `AppID ${form.appId || '由构建产物配置决定'}`;
  try {
    await ElMessageBox.confirm(
      `确认将当前 revision ${revision.value} 的构建上传为 ${platformLabel} 开发版？${detail}。这不会提交审核或正式上线。`,
      '确认上传开发版',
      { confirmButtonText: '确认上传', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  uploading.value = true;
  try {
    const connection = connections.value.find((item) => item.platform === platformOfTarget.value && item.status === 'connected');
    const steamUsername = platformOfTarget.value === 'steam'
      ? String(connection?.metadata?.username || connection?.metadata?.steamUsername || '')
      : undefined;
    const result = await api.post<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}/upload`,
      {
        confirm: true,
        buildId: activeBuild.value.id,
        version: `0.1.${revision.value}`,
        steamUsername,
      },
    );
    const data = unwrap<any>(result);
    if (!data?.status) throw new Error(apiError(result));
    await Promise.all([loadTargetsOnly(), loadReleasesOnly()]);
    if (data.status === 'succeeded') ElMessage.success('开发版上传完成，尚未提交审核或上线');
    else ElMessage.error('上传失败，已保留真实日志');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '上传开发版失败');
    await loadReleasesOnly().catch(() => {});
  } finally {
    uploading.value = false;
  }
}

function openPlatformAdmin(): void {
  const url = platformAdminUrl.value
    || connections.value.find((item) => item.platform === connectionPlatform.value)?.metadata?.loginUrl
    || currentPlatformMeta.value.url;
  if (url) window.open(String(url), '_blank', 'noopener');
}

function openPlatformConnections(): void {
  if (platformOfTarget.value === 'wechat' || platformOfTarget.value === 'alipay' || platformOfTarget.value === 'steam') {
    openConnectionPlatform(platformOfTarget.value);
    return;
  }
  connectionPlatform.value = 'wechat';
  connectionDialog.value = true;
  resourceForm.type = 'minigame';
  resourceForm.externalId = '';
  resourceForm.name = '';
}

function openConnectionPlatform(platform: 'wechat' | 'alipay' | 'steam'): void {
  connectionPlatform.value = platform;
  connectionDialog.value = true;
  resourceForm.type = platform === 'steam' ? 'app' : 'minigame';
  resourceForm.externalId = '';
  resourceForm.name = '';
}

async function connectPlatform(): Promise<void> {
  const platform = connectionPlatform.value;
  connectingPlatform.value = platform;
  try {
    let metadata: Record<string, unknown> = {};
    let accountLabel = currentPlatformMeta.value.label;
    if (platform === 'steam') {
      const answer = await ElMessageBox.prompt(
        '填写本机 SteamCMD 已登录的构建账号用户名；不需要也不应填写密码。',
        'Steam 构建账号',
        { confirmButtonText: '保存', cancelButtonText: '取消', inputPlaceholder: 'steam_builder' },
      );
      const username = String(answer.value || '').trim();
      if (!username) throw new Error('Steam 构建账号用户名不能为空');
      metadata = { username };
      accountLabel = `Steam · ${username}`;
    }
    const result = await api.post<any>('/plugin/game-studio/platform/connections', {
      ...(currentConnection.value ? { connectionId: currentConnection.value.id } : {}),
      platform,
      accountLabel,
      authMode: platform === 'steam' ? 'official-cli' : 'browser-session',
      status: 'pending-login',
      metadata,
    });
    const data = unwrap<any>(result);
    if (!data?.connection) throw new Error(apiError(result));
    connections.value = connections.value.filter((item) => item.id !== data.connection.id);
    connections.value = [data.connection, ...connections.value];
    openPlatformAdmin();
    ElMessage.success(platform === 'steam' ? 'Steam 账号已登记；首次上传成功后才会标记为已验证' : '已打开平台登录页，登录后同步资源');
  } catch (error) {
    if ((error as Error)?.message && !/cancel/i.test((error as Error).message)) {
      ElMessage.error((error as Error).message);
    }
  } finally {
    connectingPlatform.value = '';
  }
}

async function disconnectPlatform(): Promise<void> {
  if (!currentConnection.value) return;
  disconnecting.value = true;
  try {
    await api.post(`/plugin/game-studio/platform/connections/${currentConnection.value.id}/disconnect`, {});
    const result = await api.get<any>('/plugin/game-studio/platform/connections');
    connections.value = unwrap<any>(result)?.connections || [];
    ElMessage.success('平台连接已断开');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '断开连接失败');
  } finally {
    disconnecting.value = false;
  }
}

async function addResource(): Promise<void> {
  if (!currentConnection.value || !resourceForm.externalId.trim()) return;
  syncingResource.value = true;
  try {
    const existing = currentConnection.value.resources.map((item) => ({
      type: item.type,
      externalId: item.externalId,
      name: item.name,
    }));
    const result = await api.put<any>(
      `/plugin/game-studio/platform/connections/${currentConnection.value.id}/resources`,
      {
        resources: [
          ...existing,
          {
            type: resourceForm.type,
            externalId: resourceForm.externalId.trim(),
            name: resourceForm.name.trim() || resourceForm.externalId.trim(),
            status: 'available',
          },
        ],
      },
    );
    const data = unwrap<any>(result);
    if (!data?.connection) throw new Error(apiError(result));
    connections.value = connections.value.map((item) => item.id === data.connection.id ? data.connection : item);
    resourceForm.externalId = '';
    resourceForm.name = '';
    ElMessage.success('资源已写入本地缓存');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '登记资源失败');
  } finally {
    syncingResource.value = false;
  }
}

function statusText(status: string): string {
  const labels: Record<string, string> = {
    'not-configured': '未配置',
    configured: '已配置',
    building: '构建中',
    built: '已构建',
    'preflight-failed': '预检未通过',
    'ready-to-upload': '可上传',
    'uploaded-dev': '已上传开发版',
    'in-review': '审核中',
    published: '已上线',
    failed: '失败',
  };
  return labels[status] || status;
}
function supportText(support: string): string {
  if (support === 'supported') return '正式支持';
  if (support === 'experimental') return '实验支持';
  return '暂不支持';
}
function connectionStatusLabel(connection: PlatformConnection): string {
  const labels: Record<string, string> = {
    connected: `已连接 · ${connection.accountLabel}`,
    'pending-login': '等待登录',
    'needs-verification': '需要重新验证',
    error: '连接异常',
    disconnected: '已断开',
  };
  return labels[connection.status] || connection.status;
}
function adKindLabel(kind: string): string {
  return kind === 'rewarded' ? '激励视频' : kind === 'interstitial' ? '插屏' : kind === 'banner' ? 'Banner' : kind;
}
function targetName(id: string): string {
  const labels: Record<string, string> = {
    web: 'Web', 'wechat-minigame': '微信小游戏', 'alipay-minigame': '支付宝小游戏',
    'steam-windows': 'Steam Windows', 'steam-linux': 'Steam Linux', 'steam-macos': 'Steam macOS',
  };
  return labels[id] || id;
}
function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    build: '构建', 'upload-dev': '上传开发版', preview: '预览', 'submit-review': '提交审核', release: '正式发布',
  };
  return labels[action] || action;
}
function operationStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: '排队中', running: '进行中', succeeded: '已完成', failed: '失败', blocked: '前置条件缺失',
  };
  return labels[status] || status;
}
function buildStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: '排队中', running: '构建中', passed: '构建通过', failed: '构建失败', cancelled: '已取消',
  };
  return labels[status] || status;
}
function resourceTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    minigame: '小游戏', app: 'Steam App', depot: 'Steam Depot', 'ad-unit': '广告位', subject: '主体', unknown: '资源',
  };
  return labels[type] || type;
}
function statusIcon(status: string): string {
  if (['succeeded', 'passed', 'published', 'uploaded-dev'].includes(status)) return '✓';
  if (['failed', 'blocked', 'preflight-failed'].includes(status)) return '!';
  return '·';
}
function timeLabel(value: number): string {
  if (!value) return '';
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

watch(() => [props.project.id, props.project.currentRevision], () => {
  void refreshAll();
}, { immediate: true });
</script>

<style scoped>
.gr-release {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow: auto;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
}
.gr-topbar {
  position: sticky;
  top: 0;
  z-index: 3;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-bg-color) 95%, transparent);
  backdrop-filter: blur(10px);
}
.gr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 18px;
}
.gr-head-copy { min-width: 0; }
.gr-eyebrow {
  display: block;
  color: var(--el-color-primary);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.gr-head h3 { margin: 3px 0 2px; font-size: 17px; line-height: 1.25; }
.gr-head p { margin: 0; color: var(--el-text-color-secondary); font-size: 11px; }
.gr-head-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex: 0 1 auto; flex-wrap: wrap; }
.gr-count {
  min-width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 5px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--el-color-primary);
  color: #fff;
  font-size: 10px;
}
.gr-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 18px;
  font-size: 12px;
}
.gr-banner.is-error { color: var(--el-color-danger); background: color-mix(in srgb, var(--el-color-danger) 8%, transparent); }
.gr-targets {
  display: flex;
  gap: 6px;
  padding: 10px 18px;
  overflow-x: auto;
  scrollbar-width: none;
}
.gr-targets::-webkit-scrollbar { display: none; }
.gr-target {
  min-width: 126px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 7px;
  background: transparent;
  color: var(--el-text-color-regular);
  text-align: left;
  cursor: pointer;
}
.gr-target:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); }
.gr-target.active {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 8%, transparent);
  color: var(--el-text-color-primary);
}
.gr-target.is-unsupported { opacity: 0.42; cursor: not-allowed; }
.gr-target-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--el-text-color-placeholder); flex: none; }
.gr-target.is-configured .gr-target-dot, .gr-target.is-built .gr-target-dot { background: #2fa987; }
.gr-target.is-building .gr-target-dot { background: var(--el-color-warning); }
.gr-target.is-failed .gr-target-dot, .gr-target.is-preflight-failed .gr-target-dot { background: var(--el-color-danger); }
.gr-target.is-uploaded-dev .gr-target-dot, .gr-target.is-published .gr-target-dot { background: #2c8fe6; }
.gr-target-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.gr-target-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.gr-target-copy small { color: var(--el-text-color-secondary); font-size: 10px; white-space: nowrap; }
.gr-target-tag {
  margin-left: auto;
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-warning) 14%, transparent);
  color: var(--el-color-warning);
  font-size: 9px;
}
.gr-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 250px;
  align-items: stretch;
  width: 100%;
}
.gr-main { min-width: 0; padding: 0 18px 26px; }
.gr-side {
  min-width: 0;
  border-left: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-fill-color-lighter) 36%, transparent);
}
.gr-section { padding: 18px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.gr-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.gr-section-head > div:first-child { display: flex; align-items: center; gap: 8px; min-width: 0; }
.gr-step-index {
  color: var(--el-color-primary);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
}
.gr-section h4 { margin: 0; font-size: 13px; }
.gr-inline-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.gr-support, .gr-muted {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  white-space: nowrap;
}
.gr-support.is-supported { color: #229673; }
.gr-support.is-experimental { color: var(--el-color-warning); }
.gr-note { margin: 0 0 12px; color: var(--el-text-color-secondary); font-size: 11px; line-height: 1.6; }
.gr-pipeline {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  overflow: hidden;
}
.gr-pipeline-step { display: flex; align-items: center; gap: 8px; padding: 10px; border-right: 1px solid var(--el-border-color-lighter); }
.gr-pipeline-step:last-child { border-right: 0; }
.gr-pipeline-step > span {
  width: 21px;
  height: 21px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--el-border-color);
  border-radius: 50%;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  flex: none;
}
.gr-pipeline-step.done > span { border-color: #2fa987; background: #2fa987; color: #fff; }
.gr-pipeline-step.running > span { border-color: var(--el-color-warning); color: var(--el-color-warning); }
.gr-pipeline-step div { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.gr-pipeline-step strong { font-size: 11px; }
.gr-pipeline-step small { overflow: hidden; color: var(--el-text-color-secondary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.gr-next {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 11px;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-left: 3px solid var(--el-color-primary);
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-primary) 5%, transparent);
}
.gr-next.is-warning {
  border-left-color: var(--el-color-warning);
  background: color-mix(in srgb, var(--el-color-warning) 6%, transparent);
}
.gr-next.is-success {
  border-left-color: #2fa987;
  background: color-mix(in srgb, #2fa987 6%, transparent);
}
.gr-next-tag {
  flex: none;
  padding: 2px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 700;
  white-space: nowrap;
}
.gr-next.is-warning .gr-next-tag { color: var(--el-color-warning); background: color-mix(in srgb, var(--el-color-warning) 11%, transparent); }
.gr-next.is-success .gr-next-tag { color: #248468; background: color-mix(in srgb, #2fa987 12%, transparent); }
.gr-next-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
.gr-next-copy strong { font-size: 11px; }
.gr-next-copy span { color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.45; }
.gr-next :deep(.el-button) { flex: none; margin-left: auto; }
.gr-config-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.gr-field { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.gr-field > span { color: var(--el-text-color-secondary); font-size: 11px; }
.gr-config-empty { grid-column: 1 / -1; color: var(--el-text-color-secondary); font-size: 12px; }
.gr-ads { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--el-border-color-lighter); }
.gr-ads-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 11px; }
.gr-ads-head small { color: var(--el-text-color-secondary); font-size: 10px; }
.gr-ads-head :deep(.el-button) { margin-left: auto; padding: 0; }
.gr-ad-list { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
.gr-ad-list span { padding: 3px 7px; border: 1px solid var(--el-border-color-lighter); border-radius: 5px; color: var(--el-text-color-regular); background: var(--el-fill-color-lighter); font-size: 10px; }
.gr-build-ref { overflow: hidden; color: var(--el-text-color-secondary); font-family: 'JetBrains Mono', Consolas, monospace; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.gr-prereq {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 9px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-danger) 7%, transparent);
  color: var(--el-color-danger);
  font-size: 11px;
}
.gr-prereq.ok { background: color-mix(in srgb, #2fa987 9%, transparent); color: #248468; }
.gr-action-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.gr-upload-note { margin: 9px 0 0; color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.55; }
.gr-empty { padding: 12px 0; color: var(--el-text-color-secondary); font-size: 11px; }
.gr-history { display: flex; flex-direction: column; }
.gr-history article { display: flex; align-items: center; gap: 9px; padding: 8px 0; border-top: 1px solid var(--el-border-color-extra-light); }
.gr-history article:first-child { border-top: 0; }
.gr-history-mark {
  width: 21px;
  height: 21px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 10px;
  flex: none;
}
.gr-history-mark.succeeded, .gr-history-mark.passed { background: color-mix(in srgb, #2fa987 13%, transparent); color: #248468; }
.gr-history-mark.failed, .gr-history-mark.blocked { background: color-mix(in srgb, var(--el-color-danger) 12%, transparent); color: var(--el-color-danger); }
.gr-history-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.gr-history-copy strong { overflow: hidden; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.gr-history-copy span { overflow: hidden; color: var(--el-text-color-secondary); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.gr-history-status { font-size: 10px; white-space: nowrap; }
.gr-history-status.succeeded, .gr-history-status.passed { color: #248468; }
.gr-history-status.failed, .gr-history-status.blocked { color: var(--el-color-danger); }
.gr-history time { color: var(--el-text-color-placeholder); font-size: 9px; white-space: nowrap; }
.gr-side > section { padding: 16px 14px; border-bottom: 1px solid var(--el-border-color-lighter); }
.gr-side-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.gr-side-head strong { font-size: 12px; }
.gr-side-head span { color: var(--el-text-color-secondary); font-size: 10px; }
.gr-tool-list, .gr-account-list { display: flex; flex-direction: column; gap: 5px; }
.gr-tool-list > div { display: flex; align-items: center; gap: 6px; min-height: 25px; font-size: 11px; }
.gr-tool-list i { width: 6px; height: 6px; border-radius: 50%; background: var(--el-text-color-placeholder); flex: none; }
.gr-tool-list > div.ok i { background: #2fa987; }
.gr-tool-list span { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gr-tool-list small { color: var(--el-text-color-secondary); font-size: 9px; }
.gr-account-list button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.gr-account-list button:hover { background: var(--el-fill-color-light); }
.gr-account-mark {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 700;
  flex: none;
}
.gr-account-mark.connected { background: color-mix(in srgb, #2fa987 14%, transparent); color: #248468; }
.gr-account-list button > span:nth-child(2) { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
.gr-account-list strong { font-size: 11px; }
.gr-account-list small { overflow: hidden; color: var(--el-text-color-secondary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.gr-account-count { color: var(--el-text-color-secondary); font-size: 10px; }
.gr-connection-dialog { min-height: 350px; }
.gr-platform-tabs { display: flex; gap: 4px; padding-bottom: 10px; border-bottom: 1px solid var(--el-border-color-lighter); }
.gr-platform-tabs button {
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.gr-platform-tabs button.active { border-color: var(--el-color-primary-light-5); background: color-mix(in srgb, var(--el-color-primary) 8%, transparent); color: var(--el-color-primary); }
.gr-connection-body { padding-top: 14px; }
.gr-connection-status { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.gr-connection-status > div { display: flex; flex-direction: column; gap: 3px; }
.gr-connection-status strong { font-size: 14px; }
.gr-connection-status span { color: var(--el-text-color-secondary); font-size: 11px; }
.gr-mini-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 12px 0 8px;
}
.gr-mini-steps > div {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-lighter);
}
.gr-mini-steps > div > span {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--el-fill-color);
  font-size: 9px;
  flex: none;
}
.gr-mini-steps strong { overflow: hidden; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.gr-mini-steps > div.done {
  border-color: color-mix(in srgb, #2fa987 35%, var(--el-border-color-lighter));
  color: #248468;
  background: color-mix(in srgb, #2fa987 7%, transparent);
}
.gr-mini-steps > div.done > span { background: #2fa987; color: #fff; }
.gr-connection-hint {
  margin: 0 0 12px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.55;
}
.gr-connection-actions { display: flex; gap: 7px; flex-wrap: wrap; }
.gr-resource-panel { margin-top: 15px; padding-top: 13px; border-top: 1px solid var(--el-border-color-lighter); }
.gr-resource-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-size: 12px; }
.gr-resource-head span { color: var(--el-text-color-secondary); font-size: 10px; }
.gr-resource-list { display: flex; flex-direction: column; gap: 5px; max-height: 150px; overflow: auto; }
.gr-resource-list > div { display: flex; align-items: center; gap: 8px; padding: 5px 7px; border-radius: 5px; background: var(--el-fill-color-lighter); font-size: 11px; }
.gr-resource-list span { color: var(--el-text-color-secondary); font-size: 10px; flex: none; }
.gr-resource-list strong { overflow: hidden; flex: 1; text-overflow: ellipsis; white-space: nowrap; }
.gr-resource-list code {
  max-width: 44%;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-resource-form { display: grid; grid-template-columns: 105px minmax(0, 1fr) minmax(0, 1fr) auto; gap: 6px; margin-top: 10px; }
@media (max-width: 900px) {
  .gr-workspace { grid-template-columns: minmax(0, 1fr); }
  .gr-side { border-top: 1px solid var(--el-border-color-lighter); border-left: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gr-side > section { border-bottom: 0; }
}
@media (max-width: 640px) {
  .gr-topbar { position: static; }
  .gr-head { align-items: flex-start; flex-wrap: wrap; padding: 11px 12px; }
  .gr-head-actions { width: 100%; justify-content: flex-start; }
  .gr-targets { padding: 8px 12px; }
  .gr-main { padding: 0 12px 20px; }
  .gr-pipeline { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gr-pipeline-step:nth-child(2) { border-right: 0; }
  .gr-pipeline-step:nth-child(-n+2) { border-bottom: 1px solid var(--el-border-color-lighter); }
  .gr-next { align-items: flex-start; flex-wrap: wrap; }
  .gr-next-copy { flex-basis: calc(100% - 90px); }
  .gr-next :deep(.el-button) { margin-left: 0; }
  .gr-config-grid { grid-template-columns: minmax(0, 1fr); }
  .gr-side { grid-template-columns: minmax(0, 1fr); }
  .gr-section-head { align-items: flex-start; flex-wrap: wrap; }
  .gr-inline-actions { justify-content: flex-start; }
  .gr-resource-form { grid-template-columns: 1fr 1fr; }
  .gr-resource-form :deep(.el-select) { grid-column: 1 / -1; }
  .gr-history article { flex-wrap: wrap; }
  .gr-history time { margin-left: auto; }
}
</style>
