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
              :loading="(nextStep.action === 'build' && building) || (nextStep.action === 'auto-flow' && autoReleasing) || (nextStep.action === 'upload' && uploading) || (nextStep.action === 'verify-export' && exportingGuide)"
              :disabled="autoReleasing || building || uploading || autoConfiguring || exportingGuide"
              @click="runNextStep"
            >
              {{ nextStep.actionLabel }}
            </el-button>
          </div>
          <div v-if="preflightChecks.length" class="gr-checks" aria-label="发布前检查">
            <div
              v-for="check in preflightChecks"
              :key="check.key"
              class="gr-check"
              :class="`is-${check.state}`"
            >
              <span class="gr-check-mark" aria-hidden="true">{{ check.mark }}</span>
              <div class="gr-check-copy">
                <strong>{{ check.label }}</strong>
                <span>{{ check.detail }}</span>
              </div>
              <button
                v-if="check.actionLabel"
                type="button"
                class="gr-check-action"
                @click="runCheckAction(check)"
              >
                {{ check.actionLabel }}
              </button>
            </div>
          </div>
          <div v-if="localVerifyFailures.length" class="gr-verify-fail" role="alert">
            <div class="gr-verify-fail-head">
              <strong>验收未通过：硬门 {{ localVerifyFailures.length }} 项待处理，尚未导出</strong>
              <el-button size="small" text @click="openBuildRepair">去制作页修复</el-button>
            </div>
            <div v-for="check in localVerifyFailures" :key="check.id" class="gr-verify-fail-row">
              <span>{{ check.label }}</span>
              <code v-if="check.diagnostics?.[0]">{{ check.diagnostics[0].code }}</code>
              <small v-if="check.diagnostics?.[0]">{{ check.diagnostics[0].message }}</small>
            </div>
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
                :disabled="autoReleasing || building || uploading"
                @click="autoConfigure"
              >
                <el-icon><MagicStick /></el-icon>从账号自动匹配
              </el-button>
              <el-button
                v-if="selectedTargetId !== 'web'"
                size="small"
                type="primary"
                :loading="savingConfig"
                :disabled="!configDirty || autoReleasing || building || uploading"
                :title="configDirty ? '保存配置后需要重新构建当前 revision' : '配置未变化'"
                @click="saveTargetConfig"
              >
                保存配置
              </el-button>
            </div>
          </div>

          <div v-if="resourceCandidates.length" class="gr-candidates" role="group" aria-label="候选平台资源">
            <span>账号下有多个候选，请选择要发布的目标：</span>
            <div class="gr-candidate-list">
              <button
                v-for="candidate in resourceCandidates"
                :key="candidate.externalId"
                type="button"
                @click="pickResourceCandidate(candidate)"
              >
                <strong>{{ candidate.name }}</strong>
                <code>{{ candidate.externalId }}</code>
              </button>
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
              <el-input ref="steamBranchInputRef" v-model="form.steamBranch" placeholder="qa" clearable />
            </label>
            <div v-if="selectedTargetId === 'web'" class="gr-config-empty">
              {{ externalEngine ? 'Web 目标使用当前 revision 直接构建，无需额外平台参数。' : '内置 Canvas / Three.js 工程无需平台配置；在下方一键验收并导出独立 ZIP。' }}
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
              <h4>{{ externalEngine ? '构建与上传' : '验收与导出' }}</h4>
            </div>
            <span v-if="activeBuild" class="gr-build-ref">最新构建 {{ activeBuild.id.slice(0, 10) }}… · rev {{ activeBuild.revision }}</span>
          </div>

          <div v-if="selectedToolchainHint" class="gr-prereq" :class="{ ok: selectedToolchainReady }">
            <el-icon><Tools /></el-icon>
            <span>{{ selectedToolchainHint }}</span>
          </div>

          <div v-if="!externalEngine" class="gr-action-row">
            <el-button
              type="primary"
              :loading="exportingGuide"
              :disabled="exportingGuide"
              @click="runBuiltInVerifyAndExport"
            >
              <el-icon><MagicStick /></el-icon>{{ localExportBuild ? '重新验收并导出' : '一键验收并导出' }}
            </el-button>
            <el-button text @click="emit('open-build')">
              <el-icon><EditPen /></el-icon>打开制作页
            </el-button>
          </div>
          <div v-else class="gr-action-row">
            <el-button
              type="primary"
              :disabled="!canBuild || autoReleasing || uploading"
              :loading="building"
              @click="buildTarget"
            >
              <el-icon><Tools /></el-icon>{{ building ? '构建中…' : '构建当前 revision' }}
            </el-button>
            <el-button
              :disabled="!canUpload || autoReleasing || building"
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
          <p v-if="!externalEngine" class="gr-upload-note">
            内置工程会在六道验收硬门全部通过后自动导出独立 ZIP；如需发布到微信 / 支付宝小游戏或 Steam，请使用 Cocos Creator / Godot 等外部引擎工程。
          </p>
          <p v-if="externalEngine && uploadHint" class="gr-upload-note">{{ uploadHint }}</p>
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
            <div v-for="tool in toolchainRows" :key="tool.id" :class="{ ok: tool.installed }" :title="tool.note || ''">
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
import { verifyAndExportGame, type GameVerifyReport } from '../../utils/gameVerifyExport';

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

interface AssetAuditIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  file?: string;
  fix?: string;
  source?: string;
}

interface AssetAuditResult {
  ok: boolean;
  blocking: AssetAuditIssue[];
  warnings: AssetAuditIssue[];
  db?: {
    registered: number;
    missingProvenance: string[];
    missingAiDisclosure: string[];
  };
  csv?: {
    exists: boolean;
    diagnostics: AssetAuditIssue[];
  };
}

interface PreflightCheckView {
  key: string;
  label: string;
  detail: string;
  state: 'ok' | 'warn' | 'block' | 'pending';
  mark: string;
  actionLabel?: string;
  onClick?: () => void;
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
const autoReleasing = ref(false);
const building = ref(false);
const uploading = ref(false);
const steamBranchInputRef = ref<{ focus?: () => void; select?: () => void } | null>(null);
const resourceCandidates = ref<Array<{ externalId: string; name: string; type?: string }>>([]);
const connectionDialog = ref(false);
const connectionPlatform = ref<'wechat' | 'alipay' | 'steam'>('wechat');
const connectingPlatform = ref('');
const disconnecting = ref(false);
const syncingResource = ref(false);
const testingAds = ref(false);
const openingEditor = ref(false);
const exportingGuide = ref(false);
const assetAudit = ref<AssetAuditResult | null>(null);
const assetAuditError = ref('');
const localVerifyReport = ref<GameVerifyReport | null>(null);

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
      || form.steamBranch.trim() !== (profile.steamBranch || 'qa');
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
const localExportBuild = computed(() => builds.value.find((item) =>
  item.status === 'passed'
  && item.revision === revision.value
  && (!item.target || item.target === 'local-zip')
  && item.artifacts.some((artifact) => /\.zip$/i.test(artifact))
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
    note: String(item.note || ''),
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
  return ['built', 'ready-to-upload', 'failed', 'uploaded-dev'].includes(target.status);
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
const selectedUploadToolId = computed(() => {
  const platform = platformOfTarget.value;
  if (platform === 'wechat') return 'wechat-devtools';
  if (platform === 'alipay') return 'alipay-devtools';
  if (platform === 'steam') return 'steamcmd';
  return '';
});
const selectedUploadTool = computed(() =>
  toolchainRows.value.find((item) => item.id === selectedUploadToolId.value) || null,
);

const stageSteps = computed(() => {
  const target = selectedTarget.value;
  if (!externalEngine.value) {
    const exported = !!localExportBuild.value;
    const verified = localVerifyReport.value?.ok === true;
    return [
      { key: 'gate', label: '发布闸门', detail: exported ? '校验与素材审计通过' : '出包时自动校验', state: exported ? 'done' : 'todo', mark: exported ? '✓' : '1' },
      { key: 'verify', label: '六道验收', detail: verified ? '硬门通过' : '一键验收时执行', state: verified ? 'done' : 'todo', mark: verified ? '✓' : '2' },
      { key: 'package', label: '独立包', detail: exported ? `rev ${revision.value} ZIP` : '导出后生成', state: exported ? 'done' : 'todo', mark: exported ? '✓' : '3' },
      { key: 'platform', label: '平台上传', detail: '内置包不直接上传', state: 'todo', mark: '—' },
    ];
  }
  const status = target?.status || 'not-configured';
  const needsConfig = target?.id !== 'web';
  const configured = !needsConfig || ['configured', 'building', 'built', 'ready-to-upload', 'uploaded-dev', 'in-review', 'published', 'failed'].includes(status);
  const buildingNow = status === 'building' || building.value || autoReleasing.value;
  const currentBuilt = (!!activeBuild.value && !['not-configured', 'configured', 'preflight-failed'].includes(status))
    || status === 'in-review'
    || status === 'published';
  const built = currentBuilt && !buildingNow;
  const uploaded = (status === 'uploaded-dev' && !!activeBuild.value) || status === 'in-review' || status === 'published';
  const released = status === 'published';
  return [
    { key: 'config', label: '配置', detail: needsConfig ? (configured ? '已完成' : '待配置') : '无需配置', state: configured ? 'done' : 'todo', mark: configured ? '✓' : '1' },
    { key: 'build', label: '构建', detail: built ? `rev ${revision.value}` : buildingNow ? '构建中' : '待构建', state: built ? 'done' : buildingNow ? 'running' : 'todo', mark: built ? '✓' : '2' },
    { key: 'dev', label: '开发版', detail: uploaded ? '已上传' : '未上传', state: uploaded ? 'done' : 'todo', mark: uploaded ? '✓' : '3' },
    { key: 'review', label: '提审/上线', detail: status === 'in-review' ? '审核中' : released ? '已上线' : '未提交', state: released ? 'done' : status === 'in-review' ? 'running' : 'todo', mark: released ? '✓' : '4' },
  ];
});

const preflightChecks = computed<PreflightCheckView[]>(() => {
  const checks: PreflightCheckView[] = [];
  const target = selectedTarget.value;
  if (!target) return checks;
  const pendingMark = '…';
  const okMark = '✓';
  const issueMark = '!';

  if (!externalEngine.value) {
    checks.push({
      key: 'runtime',
      label: '内置运行器',
      detail: `${engineLabel.value} 工程无需外部引擎，可直接验收并导出 ZIP`,
      state: 'ok',
      mark: okMark,
    });
  } else {
    checks.push({
      key: 'engine',
      label: '引擎工具链',
      detail: selectedToolchainReady.value
        ? `${engineLabel.value} 已检出`
        : `未检测到 ${engineLabel.value}，安装官方编辑器后重新检测`,
      state: selectedToolchainReady.value ? 'ok' : 'block',
      mark: selectedToolchainReady.value ? okMark : issueMark,
    });

    if (platformOfTarget.value) {
      const connection = selectedPlatformConnection.value;
      const connected = connection?.status === 'connected';
      const resourceCount = connection?.resources?.length || 0;
      const accountReady = connected && resourceCount > 0;
      checks.push({
        key: 'account',
        label: '账号与资源',
        detail: !connection
          ? '尚未连接平台账号'
          : !connected
            ? '等待平台登录或验证完成'
            : resourceCount === 0
              ? '已连接，等待同步账号资源'
              : `已连接 · ${resourceCount} 项资源`,
        state: accountReady ? 'ok' : 'block',
        mark: accountReady ? okMark : issueMark,
      });

      const uploadTool = selectedUploadTool.value;
      const uploadReady = !!uploadTool?.installed;
      checks.push({
        key: 'upload-tool',
        label: '上传工具链',
        detail: uploadReady
          ? `${uploadTool?.label || '官方工具'} 已检出`
          : `${uploadTool?.label || '官方上传工具'}：${uploadTool?.note || '未检测到，安装并登录后再上传'}`,
        state: uploadReady ? 'ok' : 'block',
        mark: uploadReady ? okMark : issueMark,
      });

      const configReady = !targetNeedsAutoConfig(target) && target.status !== 'not-configured';
      const configDetail = !configReady
        ? '尚未配置目标 AppID / Depot'
        : target.id.startsWith('steam-')
          ? `AppID ${target.profile.steamAppId} / Depot ${target.profile.steamDepotId} / 分支 ${target.profile.steamBranch || 'qa'}`
          : `AppID ${target.profile.appId}${target.profile.adPlacements?.length ? ` · ${target.profile.adPlacements.length} 个广告位` : ''}`;
      checks.push({
        key: 'target-config',
        label: '目标配置',
        detail: configDetail,
        state: configReady ? 'ok' : 'block',
        mark: configReady ? okMark : issueMark,
      });
    }
  }

  if (assetAudit.value?.blocking?.length) {
    const first = assetAudit.value.blocking[0];
    checks.push({
      key: 'assets',
      label: '素材与 AI 披露',
      detail: `${first.code}：${first.message}${assetAudit.value.blocking.length > 1 ? `（共 ${assetAudit.value.blocking.length} 项）` : ''}`,
      state: 'block',
      mark: issueMark,
      actionLabel: '让制作人处理',
      onClick: askAiToFixAssets,
    });
  } else if (assetAudit.value?.warnings?.length) {
    checks.push({
      key: 'assets',
      label: '素材与 AI 披露',
      detail: `有 ${assetAudit.value.warnings.length} 条台账提醒，不阻断上传`,
      state: 'warn',
      mark: issueMark,
      actionLabel: '让制作人整理',
      onClick: askAiToFixAssets,
    });
  } else if (assetAudit.value) {
    const registered = assetAudit.value.db?.registered || 0;
    checks.push({
      key: 'assets',
      label: '素材与 AI 披露',
      detail: registered ? `已登记 ${registered} 项素材，来源与披露通过` : '未登记素材，无需额外审计',
      state: 'ok',
      mark: okMark,
    });
  } else if (assetAuditError.value) {
    checks.push({
      key: 'assets',
      label: '素材与 AI 披露',
      detail: '暂时无法读取素材审计，上传前服务端仍会复核',
      state: 'warn',
      mark: issueMark,
    });
  } else {
    checks.push({
      key: 'assets',
      label: '素材与 AI 披露',
      detail: '正在检查素材台账',
      state: 'pending',
      mark: pendingMark,
    });
  }

  return checks;
});

const localVerifyFailures = computed(() => {
  const report = localVerifyReport.value;
  if (!report || report.ok) return [];
  const gated = report.checks.filter((check) => check.gate === true);
  return (gated.length ? gated : report.checks).filter((check) => check.status !== 'passed');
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
  action?: 'connect' | 'sync' | 'configure' | 'auto-flow' | 'build' | 'upload' | 'refresh' | 'open-admin' | 'verify-export' | 'open-build' | 'focus-branch';
  tone: 'primary' | 'warning' | 'success';
} | null>(() => {
  const target = selectedTarget.value;
  if (!target) return null;
  if (!externalEngine.value) {
    if (localExportBuild.value) {
      const zipPath = localExportBuild.value.artifacts.find((artifact) => /\.zip$/i.test(artifact))
        || localExportBuild.value.artifacts[0]
        || '';
      return {
        tag: '已导出',
        title: '当前 revision 已验收并导出',
        detail: zipPath ? `独立游戏包：${zipPath}` : '独立游戏包已生成，可在制作页分享或交付。',
        tone: 'success',
      };
    }
    return {
      tag: '下一步',
      title: '一键验收并导出独立游戏包',
      detail: '先跑六道聚合验收，硬门全部通过才导出 ZIP；不会生成平台发布记录，也不会提审或上线。',
      actionLabel: '一键验收并导出',
      action: 'verify-export',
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
    if (activeBuild.value) {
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
  if (target.status === 'uploaded-dev' && activeBuild.value) {
    return {
      tag: '开发版已就绪',
      title: '等待后续提审与上线',
      detail: '开发版已上传；提审、审核和正式上线仍需在平台完成。',
      actionLabel: '打开平台后台',
      action: 'open-admin',
      tone: 'success',
    };
  }
  if (autoReleasing.value || target.status === 'building' || building.value) {
    return {
      tag: '进行中',
      title: autoReleasing.value ? '正在自动准备开发版' : '正在构建当前 revision',
      detail: autoReleasing.value
        ? '将自动完成资源匹配与构建；上传开发版前仍会请你确认一次。'
        : '构建完成后会显示产物数量、日志和上传入口。',
      tone: 'primary',
    };
  }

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
  if (!selectedToolchainReady.value) {
    return {
      tag: '构建前置',
      title: `${engineLabel.value} 未检测到`,
      detail: '安装官方编辑器并重新检测后才能构建。',
      actionLabel: '重新检测',
      action: 'refresh',
      tone: 'warning',
    };
  }
  const uploadTool = selectedUploadTool.value;
  if (uploadTool && !uploadTool.installed) {
    return {
      tag: '上传前置',
      title: `未检测到${uploadTool.label}`,
      detail: platform === 'alipay'
        ? '安装 minidev 并登录后可自动上传开发版，也可打开平台后台手动上传。'
        : '安装并登录官方工具后，才能自动上传开发版。',
      actionLabel: '重新检测',
      action: 'refresh',
      tone: 'warning',
    };
  }
  if (target.id.startsWith('steam-') && (!form.steamBranch.trim() || form.steamBranch.trim().toLowerCase() === 'default')) {
    return {
      tag: '上传前置',
      title: '设置非 default 测试分支',
      detail: '例如 qa，避免自动覆盖正式分支。',
      actionLabel: '设置测试分支',
      action: 'focus-branch',
      tone: 'warning',
    };
  }
  if (target.status === 'failed' && activeBuild.value) {
    return {
      tag: '上一步失败',
      title: '开发版上传失败',
      detail: target.lastError || '查看最近记录里的真实日志后重试上传。',
      actionLabel: '重试上传',
      action: 'upload',
      tone: 'warning',
    };
  }

  const needsConfig = targetNeedsAutoConfig(target);
  const needsBuild = !hasUsableCurrentBuild(target);
  if (needsConfig || needsBuild) {
    if (needsConfig) {
      return {
        tag: '3/4 自动准备',
        title: '自动匹配、构建并准备上传',
        detail: '自动从账号匹配目标资源并构建当前 revision；上传开发版前只确认一次，不会提交审核或正式上线。',
        actionLabel: '自动匹配并构建',
        action: 'auto-flow',
        tone: 'primary',
      };
    }
    return {
      tag: '3/4 自动准备',
      title: target.status === 'failed' ? '重新构建并准备上传' : '构建当前 revision 并准备上传',
      detail: '自动构建当前 revision；上传开发版前只确认一次，不会提交审核或正式上线。',
      actionLabel: '自动构建并准备上传',
      action: 'auto-flow',
      tone: target.status === 'failed' ? 'warning' : 'primary',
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
  const targetChanged = selectedTargetId.value !== id;
  selectedTargetId.value = id;
  form.appId = target.profile.appId || '';
  form.remoteResourceUrl = target.profile.remoteResourceUrl || '';
  form.subpackages = !!target.profile.subpackages;
  form.steamAppId = target.profile.steamAppId || '';
  form.steamDepotId = target.profile.steamDepotId || '';
  form.steamBranch = target.profile.steamBranch || 'qa';
  if (targetChanged) resourceCandidates.value = [];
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
    const [targetResult, releaseResult, toolchainResult, connectionResult, assetResult] = await Promise.all([
      api.get<any>(`/plugin/game-studio/projects/${props.project.id}/targets`),
      api.get<any>(`/plugin/game-studio/projects/${props.project.id}/releases`),
      api.get<any>('/plugin/game-studio/toolchains'),
      api.get<any>('/plugin/game-studio/platform/connections'),
      api.get<any>(`/plugin/game-studio/projects/${props.project.id}/asset-audit`),
    ]);
    const targetData = unwrap<any>(targetResult);
    if (!targetData) throw new Error(apiError(targetResult));
    targets.value = targetData.targets || [];
    builds.value = unwrap<any>(releaseResult)?.builds || [];
    operations.value = unwrap<any>(releaseResult)?.operations || [];
    toolchains.value = unwrap<any>(toolchainResult) || { engines: {}, platformTools: [] };
    connections.value = unwrap<any>(connectionResult)?.connections || [];
    const assetData = unwrap<any>(assetResult);
    assetAudit.value = assetData && Array.isArray(assetData.blocking) ? assetData : null;
    assetAuditError.value = assetAudit.value ? '' : (apiError(assetResult) || '读取素材审计失败');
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

async function loadAssetAudit(): Promise<void> {
  const result = await api.get<any>(`/plugin/game-studio/projects/${props.project.id}/asset-audit`);
  const data = unwrap<any>(result);
  if (!data || !Array.isArray(data.blocking)) {
    assetAudit.value = null;
    assetAuditError.value = apiError(result) || '读取素材审计失败';
    return;
  }
  assetAudit.value = data;
  assetAuditError.value = '';
}

function targetConfigNeedsRebuild(): boolean {
  const profile = selectedTarget.value?.profile;
  if (!profile) return false;
  if (selectedTargetId.value === 'wechat-minigame' || selectedTargetId.value === 'alipay-minigame') {
    return form.appId.trim() !== (profile.appId || '')
      || form.remoteResourceUrl.trim() !== (profile.remoteResourceUrl || '')
      || form.subpackages !== !!profile.subpackages;
  }
  if (selectedTargetId.value.startsWith('steam-')) {
    return form.steamAppId.trim() !== (profile.steamAppId || '')
      || form.steamDepotId.trim() !== (profile.steamDepotId || '');
  }
  return false;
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
    // 只改 Steam 上传分支等“不影响产物”的字段时保留当前构建状态，
    // 避免用户修一个分支就被迫重新构建一遍。
    const preserveStatus = !targetConfigNeedsRebuild() && selectedTarget.value.status !== 'not-configured';
    const result = await api.patch<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}`,
      {
        ...(preserveStatus ? {} : { status: 'configured' }),
        profile,
      },
    );
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    targets.value = data.targets || [];
    if (selectedTargetId.value) selectTarget(selectedTargetId.value);
    resourceCandidates.value = [];
    ElMessage.success('目标配置已保存');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '保存目标配置失败');
  } finally {
    savingConfig.value = false;
  }
}

function targetNeedsAutoConfig(target: TargetView): boolean {
  if (target.status === 'not-configured') return true;
  if (target.id === 'wechat-minigame' || target.id === 'alipay-minigame') return !target.profile.appId;
  if (target.id.startsWith('steam-')) return !target.profile.steamAppId || !target.profile.steamDepotId;
  return false;
}

function hasUsableCurrentBuild(target: TargetView): boolean {
  if (!activeBuild.value) return false;
  return !['not-configured', 'configured', 'preflight-failed', 'building'].includes(target.status);
}

function extractCandidates(response: any): Array<{ externalId: string; name: string; type?: string }> {
  const raw = response?.details?.candidates ?? response?.error?.details?.candidates;
  if (!Array.isArray(raw)) return [];
  const resources = selectedPlatformConnection.value?.resources || [];
  return raw
    .map((item: any) => {
      const externalId = String(item?.externalId || '').trim();
      const type = String(item?.type || resources.find((resource) => resource.externalId === externalId)?.type || '');
      return {
        externalId,
        name: String(item?.name || externalId).trim(),
        ...(type ? { type } : {}),
      };
    })
    .filter((item) => item.externalId);
}

function pickResourceCandidate(candidate: { externalId: string; name: string; type?: string }): void {
  if (selectedTargetId.value.startsWith('steam-')) {
    if (candidate.type === 'depot') form.steamDepotId = candidate.externalId;
    else form.steamAppId = candidate.externalId;
  } else {
    form.appId = candidate.externalId;
  }
  resourceCandidates.value = [];
  ElMessage.success(`已填入 ${candidate.name}（${candidate.externalId}），保存配置后继续`);
}

function focusSteamBranch(): void {
  steamBranchInputRef.value?.focus?.();
  steamBranchInputRef.value?.select?.();
}

async function autoConfigure(): Promise<boolean> {
  if (!selectedTarget.value || !platformOfTarget.value || autoConfiguring.value) return false;
  autoConfiguring.value = true;
  try {
    const result = await api.post<any>(
      `/plugin/game-studio/projects/${props.project.id}/targets/${selectedTargetId.value}/auto-configure`,
      {},
    );
    const data = unwrap<any>(result);
    if (!data) {
      const candidates = extractCandidates(result);
      resourceCandidates.value = candidates;
      throw new Error(apiError(result) || '自动匹配失败');
    }
    resourceCandidates.value = [];
    targets.value = data.targets?.targets || [];
    selectTarget(selectedTargetId.value);
    ElMessage.success(`已自动匹配 ${data.matchedResources?.length || 0} 项平台资源`);
    return true;
  } catch (error) {
    ElMessage.error((error as Error)?.message || '自动匹配失败');
    return false;
  } finally {
    autoConfiguring.value = false;
  }
}

async function buildTarget(): Promise<boolean> {
  if (building.value) return false;
  building.value = true;
  try {
    const result = await api.post<any>(`/plugin/game-studio/projects/${props.project.id}/build`, {
      targetId: selectedTargetId.value,
    });
    const data = unwrap<any>(result);
    if (!data) throw new Error(apiError(result));
    await Promise.all([loadTargetsOnly(), loadReleasesOnly()]);
    if (data.status === 'passed') {
      ElMessage.success(`构建完成 · ${data.artifacts?.length || 0} 个产物已入库`);
      return true;
    }
    ElMessage.error('构建失败，已保留真实日志和错误');
    return false;
  } catch (error) {
    ElMessage.error((error as Error)?.message || '构建失败');
    await loadReleasesOnly().catch(() => {});
    return false;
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

async function runAutoReleaseFlow(): Promise<boolean> {
  if (autoReleasing.value || autoConfiguring.value || building.value || uploading.value) return false;
  const target = selectedTarget.value;
  const platform = platformOfTarget.value;
  if (!target || !platform || !externalEngine.value) return false;

  const connection = selectedPlatformConnection.value;
  if (!connection) {
    openConnectionPlatform(platform);
    ElMessage.info('先完成平台账号连接，再自动匹配、构建并上传开发版');
    return false;
  }
  if (connection.status !== 'connected' || !connection.resources.length) {
    openConnectionPlatform(platform);
    ElMessage.info('请先完成平台登录并同步账号资源');
    return false;
  }
  if (!selectedToolchainReady.value) {
    ElMessage.warning(`${engineLabel.value} 未检测到，请安装官方编辑器后重新检测`);
    return false;
  }
  const uploadTool = selectedUploadTool.value;
  if (uploadTool && !uploadTool.installed) {
    ElMessage.warning(`未检测到${uploadTool.label}，请先安装并登录后再上传开发版`);
    return false;
  }
  if (target.id.startsWith('steam-') && (!form.steamBranch.trim() || form.steamBranch.trim().toLowerCase() === 'default')) {
    ElMessage.warning('Steam 只上传到非 default 测试分支，请先填写 qa 等测试分支');
    focusSteamBranch();
    return false;
  }
  await loadAssetAudit().catch(() => {});
  if (assetAudit.value?.blocking?.length) {
    const first = assetAudit.value.blocking[0];
    ElMessage.error(`发布前素材审计未通过：${first.code} ${first.message}`);
    return false;
  }

  autoReleasing.value = true;
  try {
    if (targetNeedsAutoConfig(target)) {
      const configured = await autoConfigure();
      if (!configured) return false;
    }
    if (!selectedTarget.value || !hasUsableCurrentBuild(selectedTarget.value)) {
      if (!selectedTarget.value || !canBuild.value) {
        ElMessage.warning('当前目标无法构建，请检查引擎与目标配置');
        return false;
      }
      const built = await buildTarget();
      if (!built) return false;
    }
    if (!activeBuild.value) {
      ElMessage.error('构建完成后未找到当前 revision 的可用产物，已停止上传');
      return false;
    }
    ElMessage.success('自动准备完成，请确认上传开发版');
    return await uploadTarget();
  } finally {
    autoReleasing.value = false;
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
  if (action === 'configure') { await autoConfigure(); return; }
  if (action === 'auto-flow') { await runAutoReleaseFlow(); return; }
  if (action === 'build') { await buildTarget(); return; }
  if (action === 'upload') { await uploadTarget(); return; }
  if (action === 'verify-export') { await runBuiltInVerifyAndExport(); return; }
  if (action === 'refresh') { await refreshAll(); return; }
  if (action === 'open-admin') { openPlatformAdmin(); return; }
  if (action === 'focus-branch') { focusSteamBranch(); return; }
  if (action === 'open-build') {
    emit('open-build');
    return;
  }
}

async function runBuiltInVerifyAndExport(): Promise<void> {
  if (exportingGuide.value) return;
  exportingGuide.value = true;
  localVerifyReport.value = null;
  try {
    const outcome = await verifyAndExportGame(props.project.id);
    const report = 'report' in outcome ? outcome.report : null;
    if (report) localVerifyReport.value = report;
    if (!outcome.ok) {
      if (outcome.stage === 'verify' && report) {
        const gated = report.checks.filter((check) => check.gate === true);
        const failed = (gated.length ? gated : report.checks).filter((check) => check.status !== 'passed');
        const firstDiag = failed.map((check) => check.diagnostics?.[0]).find(Boolean);
        const detail = firstDiag ? `（${firstDiag.code}: ${firstDiag.message}）` : '';
        ElMessage.warning(`验收未通过：${failed.length || 1} 道硬门未通过，已停止导出${detail}`);
      } else {
        ElMessage.error(outcome.error || (outcome.stage === 'verify' ? '验收执行失败' : '导出游戏包失败'));
      }
      return;
    }
    await loadReleasesOnly().catch(() => {});
    ElMessage.success(`验收通过，独立游戏包已导出：${outcome.exported.zipPath}`);
  } finally {
    exportingGuide.value = false;
  }
}

function askAiToFixAssets(): void {
  const issues = assetAudit.value?.blocking?.length
    ? assetAudit.value.blocking
    : assetAudit.value?.warnings || [];
  const list = issues.slice(0, 8).map((item, index) =>
    `${index + 1}. ${item.code}：${item.message}${item.fix ? `（修复：${item.fix}）` : ''}`
  ).join('\n');
  chatInput.value = `请处理游戏工程「${props.project.title}」的素材台账与 AI 披露问题：
${list || '1. 先运行 game_asset_audit 查看缺项。'}
要求：
- 已登记进素材库的素材用 game_asset_register 补齐 source、license、author 与 aiDisclosure；
- 使用 design/assets.csv 的项目同步更新台账，确保 AI 素材有 disclosed 说明、假透明 PNG 重新导出；
- 修复后再运行 game_asset_audit 复核；
- 本次不要上传开发版、提交审核或正式上线。`;
  emit('open-ai');
}

function runCheckAction(check: PreflightCheckView): void {
  check.onClick?.();
}

function openBuildRepair(): void {
  emit('open-build');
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
4. 资源同步完成后调用 game_target_auto_configure 匹配 ${targetText}；优先按作品标题唯一强匹配，存在多个同等候选时把清单发给我选择，不要猜。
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

async function uploadTarget(): Promise<boolean> {
  if (!selectedTarget.value || !activeBuild.value || uploading.value) return false;
  if (selectedTargetId.value.startsWith('steam-') && (!form.steamBranch.trim() || form.steamBranch.trim().toLowerCase() === 'default')) {
    ElMessage.warning('Steam 只上传到非 default 测试分支，请先填写 qa 等测试分支');
    focusSteamBranch();
    return false;
  }
  await loadAssetAudit().catch(() => {});
  if (assetAudit.value?.blocking?.length) {
    const first = assetAudit.value.blocking[0];
    ElMessage.error(`发布前素材审计未通过：${first.code} ${first.message}`);
    return false;
  }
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
    return false;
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
    if (data.status === 'succeeded') {
      ElMessage.success('开发版上传完成，尚未提交审核或上线');
      return true;
    }
    ElMessage.error('上传失败，已保留真实日志');
    return false;
  } catch (error) {
    ElMessage.error((error as Error)?.message || '上传开发版失败');
    await loadReleasesOnly().catch(() => {});
    return false;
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
      const rememberedUsername = String(
        currentConnection.value?.metadata?.username
        || currentConnection.value?.metadata?.steamUsername
        || '',
      ).trim();
      const answer = await ElMessageBox.prompt(
        rememberedUsername
          ? `填写本机 SteamCMD 已登录的构建账号用户名（已记住 ${rememberedUsername}）；不需要也不应填写密码。`
          : '填写本机 SteamCMD 已登录的构建账号用户名；不需要也不应填写密码。',
        'Steam 构建账号',
        { confirmButtonText: '保存', cancelButtonText: '取消', inputPlaceholder: 'steam_builder', inputValue: rememberedUsername },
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
.gr-checks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px 16px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--el-border-color-lighter);
}
.gr-check { display: flex; align-items: flex-start; gap: 7px; min-width: 0; }
.gr-check-mark {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  border-radius: 50%;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 9px;
  font-weight: 700;
  flex: none;
}
.gr-check.is-ok .gr-check-mark { background: color-mix(in srgb, #2fa987 14%, transparent); color: #248468; }
.gr-check.is-block .gr-check-mark { background: color-mix(in srgb, var(--el-color-danger) 12%, transparent); color: var(--el-color-danger); }
.gr-check.is-warn .gr-check-mark { background: color-mix(in srgb, var(--el-color-warning) 13%, transparent); color: var(--el-color-warning); }
.gr-check-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
.gr-check-copy strong { font-size: 10px; color: var(--el-text-color-regular); }
.gr-check-copy span { color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.45; word-break: break-word; }
.gr-check-action {
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font: inherit;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}
.gr-check-action:hover { text-decoration: underline; }
.gr-verify-fail {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 32%, var(--el-border-color-lighter));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-danger) 5%, transparent);
  font-size: 11px;
}
.gr-verify-fail-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.gr-verify-fail-row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding-top: 5px; }
.gr-verify-fail-row span { font-weight: 600; }
.gr-verify-fail-row code { color: var(--el-color-danger); font-size: 10px; }
.gr-verify-fail-row small { color: var(--el-text-color-secondary); font-size: 10px; }
.gr-config-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.gr-candidates {
  margin-bottom: 10px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-warning) 35%, var(--el-border-color-lighter));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-warning) 7%, transparent);
  font-size: 11px;
}
.gr-candidates > span { display: block; margin-bottom: 6px; color: var(--el-text-color-regular); }
.gr-candidate-list { display: flex; flex-wrap: wrap; gap: 6px; }
.gr-candidate-list button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 5px;
  background: var(--el-bg-color);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.gr-candidate-list button:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.gr-candidate-list strong { font-size: 11px; font-weight: 600; }
.gr-candidate-list code { color: var(--el-text-color-secondary); font-size: 10px; }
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
  .gr-checks { grid-template-columns: minmax(0, 1fr); }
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
