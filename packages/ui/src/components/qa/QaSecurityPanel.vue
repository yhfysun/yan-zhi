<template>
  <section class="qa-feature-panel">
    <header class="qa-feature-head">
      <div>
        <span class="qa-feature-eyebrow">安全与渗透测试</span>
        <h2>扫描作业、分级发现与基线复测</h2>
      </div>
      <div class="qa-sec-head-actions">
        <button class="qa-sec-icon-btn" type="button" title="刷新扫描历史" aria-label="刷新扫描历史" @click="refreshJobs">
          <el-icon><Refresh /></el-icon>
        </button>
        <button class="qa-feature-link" type="button" @click="openSecurityTemplate">报告模板</button>
        <button class="qa-feature-link" type="button" @click="useAppScan">本机 AppScan</button>
        <button class="qa-feature-link" type="button" @click="openSecurityMode">
          <el-icon><Lock /></el-icon>
          <span>打开安全模式</span>
        </button>
      </div>
    </header>

    <div class="qa-sec-summary" :class="{ unavailable: !available }">
      <el-icon><component :is="available ? CircleCheck : Warning" /></el-icon>
      <span v-if="available">已连接安全模式扫描引擎；一键渗透验证会自动完成一次性授权与交战联动。</span>
      <span v-else>安全模式未启用或当前端不可用，请在完整桌面端启用安全插件。</span>
    </div>

    <div class="qa-sec-composer">
      <div class="qa-sec-types">
        <button type="button" :class="{ active: testType === 'security' }" @click="setType('security')">安全测试</button>
        <button type="button" :class="{ active: testType === 'pentest' }" @click="setType('pentest')">渗透验证</button>
      </div>

      <div class="qa-sec-target">
        <input v-model="target" class="qa-url-input" :placeholder="targetPlaceholder" aria-label="测试目标" />
        <select
          v-model="kind"
          class="qa-native-select qa-sec-select"
          :disabled="testType === 'pentest'"
          @change="onKindChange"
        >
          <option value="url">URL / Web</option>
          <option value="source">源码目录</option>
          <option value="package">安装包 / 制品</option>
          <option value="self">自有资产体检</option>
        </select>
        <select v-model="profile" class="qa-native-select qa-sec-select">
          <option v-for="item in profileOptions" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
        <button class="qa-send-btn" type="button" :disabled="!canRun" @click="runScan">
          <el-icon><VideoPlay as Play /></el-icon>
          <span>{{ running ? '扫描中' : testType === 'pentest' ? '一键渗透验证' : '开始扫描' }}</span>
        </button>
      </div>

      <div v-if="profileDescription" class="qa-sec-profile-desc">{{ profileDescription }}</div>

      <div v-if="showApiCredentials" class="qa-sec-advanced">
        <label>
          <span>OpenAPI / HAR 路径</span>
          <input v-model="apiInput" class="qa-url-input" placeholder="可选，留空则读取代理抓包或目标 OpenAPI 文档" />
        </label>
        <label>
          <span>普通用户凭证</span>
          <input v-model="apiAuth" class="qa-url-input" type="password" autocomplete="off" placeholder="Bearer ... / Cookie / Name: value" />
        </label>
        <label>
          <span>管理员凭证</span>
          <input v-model="apiAdminAuth" class="qa-url-input" type="password" autocomplete="off" placeholder="只用于本次只读鉴权矩阵，不落盘" />
        </label>
      </div>

      <div v-if="testType === 'pentest'" class="qa-sec-active-box">
        <div class="qa-sec-active-head">
          <strong>一键主动漏洞验证</strong>
          <span class="ready">自动联动安全模式</span>
        </div>
        <p>点击后只需确认一次：自动创建仅本次有效的一次性主动授权并临时具备交战能力，不修改长期安全配置，也不会跳转到安全模式。</p>
        <label class="qa-sec-jwt-field">
          <span>JWT 令牌（可选）</span>
          <input
            v-model="activeJwt"
            class="qa-url-input"
            type="password"
            autocomplete="off"
            placeholder="可从普通用户 Bearer 凭证自动识别；仅本次内存使用"
          />
        </label>
        <p>确认后自动执行：SQL 注入、反射型 XSS、JWT 伪造/弱密钥、CORS 凭据暴露、开放重定向。只用于自有或已获得明确授权的目标。</p>
      </div>

      <div class="qa-sec-rules">
        <span>普通扫描与一键渗透验证共用同一套安全护栏和审计；凭证与 JWT 只进入本次内存执行，不写入作业或报告。</span>
        <button type="button" @click="openSecurityMode">高级设置</button>
      </div>
    </div>

    <SplitPane
      class="qa-sec-workspace"
      storage-key="qa-security-jobs"
      :default-size="286"
      :min="220"
      :max="460"
      aria-label="调整扫描历史与详情宽度"
    >
      <template #first>
      <aside class="qa-sec-jobs">
        <div class="qa-sec-pane-head">
          <strong>扫描历史</strong>
          <span>{{ jobs.length }} 个作业</span>
        </div>
        <div v-if="!jobs.length" class="qa-sec-empty-list">还没有扫描作业</div>
        <div v-else class="qa-sec-job-list">
          <button
            v-for="job in jobs"
            :key="job.id"
            type="button"
            :class="{ active: selectedJobId === job.id }"
            @click="selectJob(job.id)"
          >
            <div class="qa-sec-job-top">
              <span class="qa-sec-status" :class="job.status">{{ statusLabel(job.status) }}</span>
              <time>{{ formatTime(job.createdAt) }}</time>
            </div>
            <strong :title="job.target">{{ job.target || `自有资产：${kindLabel(job.kind)}` }}</strong>
            <div class="qa-sec-job-meta">{{ kindLabel(job.kind) }} · {{ job.profile }} · {{ job.activeCount }} 条</div>
            <div class="qa-sec-job-severity">
              <span v-if="job.severityCounts.critical" class="critical">严重 {{ job.severityCounts.critical }}</span>
              <span v-if="job.severityCounts.high" class="high">高危 {{ job.severityCounts.high }}</span>
              <span v-if="job.severityCounts.medium" class="medium">中危 {{ job.severityCounts.medium }}</span>
              <span v-if="job.suppressedCount" class="suppressed">基线 {{ job.suppressedCount }}</span>
            </div>
          </button>
        </div>
      </aside>

      </template>
      <template #second>
      <section class="qa-sec-detail">
        <div v-if="!selectedJob" class="qa-sec-detail-empty">
          <el-icon><Lock /></el-icon>
          <strong>选择一个扫描作业</strong>
          <span>发起新扫描后，阶段进度、严重度、证据、基线和复测会显示在这里。</span>
        </div>
        <template v-else>
          <div class="qa-sec-detail-head">
            <div>
              <span class="qa-sec-status" :class="selectedJob.status">{{ statusLabel(selectedJob.status) }}</span>
              <h3 :title="selectedJob.target">{{ selectedJob.target }}</h3>
              <div class="qa-sec-detail-meta">
                {{ kindLabel(selectedJob.kind) }} · {{ selectedJob.profile }} · {{ selectedJob.id }}
                <template v-if="selectedJob.durationMs !== undefined"> · {{ formatDuration(selectedJob.durationMs) }}</template>
              </div>
            </div>
            <div class="qa-sec-detail-actions">
              <button type="button" :disabled="actionBusy !== ''" @click="makeBaseline">
                <el-icon><Check /></el-icon>
                <span>设为基线</span>
              </button>
              <button type="button" :disabled="actionBusy !== '' || selectedJob.status === 'running'" @click="retest">
                <el-icon><Refresh /></el-icon>
                <span>复测</span>
              </button>
              <button type="button" :disabled="actionBusy !== ''" @click="exportReport">
                <el-icon><Download /></el-icon>
                <span>导出报告</span>
              </button>
              <button type="button" :disabled="actionBusy !== ''" @click="openFormalReport">
                <el-icon><Document /></el-icon>
                <span>正式报告</span>
              </button>
            </div>
          </div>

          <p v-if="selectedJob.error" class="qa-sec-error">{{ selectedJob.error }}</p>
          <p v-else-if="selectedJob.summary" class="qa-sec-job-summary">{{ selectedJob.summary }}</p>

          <div class="qa-sec-kpis">
            <button
              v-for="item in severityKpis"
              :key="item.key"
              type="button"
              :class="[item.key, { active: severityFilter === item.key }]"
              @click="severityFilter = item.key"
            >
              <span>{{ item.label }}</span>
              <strong>{{ severityValue(item.key) }}</strong>
            </button>
          </div>

          <div class="qa-sec-compare">
            <span v-if="selectedJob.baselineUsed">本次使用基线，已抑制 {{ selectedJob.suppressedCount }} 条存量发现。</span>
            <span v-else-if="selectedJob.comparison.available">
              对比上一作业 {{ selectedJob.comparison.previousJobId }}：
              新增 {{ selectedJob.comparison.addedCount }} · 持续 {{ selectedJob.comparison.persistingCount }} · 已修复 {{ selectedJob.comparison.resolvedCount }}
            </span>
            <span v-else>该目标暂无可对比的历史作业。</span>
            <span v-if="selectedJob.suppressedCount && selectedJob.baselineUsed">
              总计 {{ selectedJob.activeCount + selectedJob.suppressedCount }} 条指纹
            </span>
          </div>

          <div class="qa-sec-stages">
            <div v-for="stage in selectedJob.stages" :key="stage.name" class="qa-sec-stage" :class="stage.status">
              <i />
              <span>{{ stage.name }}</span>
              <small v-if="stage.note" :title="stage.note">{{ stage.note }}</small>
            </div>
          </div>

          <div class="qa-sec-findings-head">
            <strong>发现项 {{ visibleFindings.length }}</strong>
            <label v-if="selectedJob.suppressedCount">
              <input v-model="showSuppressed" type="checkbox" />
              <span>显示基线内 {{ selectedJob.suppressedCount }} 条</span>
            </label>
          </div>

          <div v-if="!visibleFindings.length" class="qa-sec-no-findings">
            {{ selectedJob.status === 'running' ? '扫描仍在执行，发现项会在阶段完成后出现。' : '当前筛选下没有发现项。' }}
          </div>
          <div v-else class="qa-sec-findings">
            <details
              v-for="finding in visibleFindings"
              :key="finding.fingerprint"
              class="qa-sec-finding"
              :class="[finding.severity, { suppressed: finding.suppressed }]"
            >
              <summary>
                <span class="qa-sec-sev" :class="finding.severity">{{ severityLabel(finding.severity) }}</span>
                <span class="qa-sec-finding-title">{{ finding.title }}</span>
                <span v-if="finding.suppressed" class="qa-sec-suppressed-tag">基线内</span>
              </summary>
              <div class="qa-sec-finding-body">
                <div class="qa-sec-location">{{ finding.location }}</div>
                <p>{{ finding.detail }}</p>
                <template v-if="finding.evidence">
                  <span class="qa-sec-field-label">证据</span>
                  <pre>{{ finding.evidence }}</pre>
                </template>
                <template v-if="finding.remediation">
                  <span class="qa-sec-field-label">修复建议</span>
                  <p>{{ finding.remediation }}</p>
                </template>
              </div>
            </details>
          </div>
        </template>
      </section>
      </template>
    </SplitPane>

    <QaReportPreview
      v-model:visible="formalPreviewVisible"
      :title="formalPreviewTitle"
      :markdown="formalPreviewMarkdown"
      :filename="formalPreviewFilename"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Check,
  CircleCheck,
  Document,
  Download,
  Lock,
  Refresh,
  VideoPlay as Play,
  Warning,
} from '@element-plus/icons-vue';
import type {
  QaSecurityFinding,
  QaSecurityJobDetail,
  QaSecurityJobSummary,
  QaSecurityProfileOption,
  QaSecurityScanKind,
  QaSecurityScanStatus,
  QaSecuritySeverity,
} from '@yan-zhi/shared';
import { api } from '../../api/client';
import QaReportPreview from './QaReportPreview.vue';
import SplitPane from '../common/SplitPane.vue';

type TestType = 'security' | 'pentest';
type SeverityFilter = 'all' | QaSecuritySeverity;

const emit = defineEmits<{ (event: 'open-appscan', url: string): void }>();
const router = useRouter();
const available = ref(true);
const scopes = ref<Array<Record<string, unknown>>>([]);
const testType = ref<TestType>('security');
const kind = ref<QaSecurityScanKind>('url');
const profile = ref('quick');
const target = ref('');
const apiInput = ref('');
const apiAuth = ref('');
const apiAdminAuth = ref('');
const activeJwt = ref('');
const running = ref(false);
const actionBusy = ref<'' | 'baseline' | 'retest' | 'report'>('');
const jobs = ref<QaSecurityJobSummary[]>([]);
const profiles = ref<QaSecurityProfileOption[]>(fallbackProfiles());
const selectedJobId = ref('');
const selectedJob = ref<QaSecurityJobDetail | null>(null);
const severityFilter = ref<SeverityFilter>('all');
const showSuppressed = ref(false);
const formalPreviewVisible = ref(false);
const formalPreviewTitle = ref('安全测试报告');
const formalPreviewMarkdown = ref('');
const formalPreviewFilename = ref('security-formal-report.md');
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let loadingJobs = false;

const severityKpis: Array<{ key: SeverityFilter; label: string }> = [
  { key: 'all', label: '全部有效' },
  { key: 'critical', label: '严重' },
  { key: 'high', label: '高危' },
  { key: 'medium', label: '中危' },
  { key: 'low', label: '低危' },
  { key: 'info', label: '信息' },
];

function fallbackProfiles(): QaSecurityProfileOption[] {
  return [
    { kind: 'source', key: 'quick', label: '快速', desc: '规则包 + 高熵密钥检测，秒级完成' },
    { kind: 'source', key: 'standard', label: '标准', desc: '规则包 + 依赖快照 + Electron 配置审计' },
    { kind: 'source', key: 'deep', label: '深度', desc: '全量规则 + 依赖 + 跨文件上下文复核' },
    { kind: 'url', key: 'quick', label: '快速', desc: '被动画像 + 安全头 + TLS + 基线' },
    { kind: 'url', key: 'standard', label: '标准', desc: '增加爬虫、JS 接口、目录与模板 POC' },
    { kind: 'url', key: 'deep', label: '深度', desc: '完整内容面与暴露模板；确认后可加 SQLi / XSS / JWT / CORS 主动验证' },
    { kind: 'url', key: 'api', label: '接口鉴权矩阵', desc: '接口枚举与鉴权矩阵；确认后可加 JWT 伪造、SQLi / XSS 主动验证' },
    { kind: 'package', key: 'quick', label: '快速', desc: '清单属性 + 签名 + 明文流量' },
    { kind: 'package', key: 'standard', label: '标准', desc: '增加 DEX 字符串、资源明文与 WebView 配置' },
    { kind: 'package', key: 'deep', label: '深度', desc: '反编译后做关键类语义审计' },
    { kind: 'self', key: 'quick', label: '快速', desc: '源码规则 + 运行时配置 + 制品清单' },
    { kind: 'self', key: 'standard', label: '标准', desc: '增加依赖、URL 基线与安装包检查' },
    { kind: 'self', key: 'deep', label: '深度', desc: '全链路 + 关键类语义复核' },
  ];
}

const targetPlaceholder = computed(() => {
  if (testType.value === 'pentest') return 'https://authorized-target.example.com';
  if (kind.value === 'source') return 'D:\\work\\project';
  if (kind.value === 'package') return 'D:\\build\\app.apk';
  if (kind.value === 'self') return '留空自动识别仓库，或填写自有资产路径';
  return 'https://authorized-target.example.com';
});

const profileOptions = computed(() => profiles.value.filter((item) => (
  item.kind === kind.value
  && (testType.value !== 'pentest' || item.key === 'deep' || item.key === 'api')
)));
const profileDescription = computed(() => profileOptions.value.find((item) => item.key === profile.value)?.desc || '');
const showApiCredentials = computed(() => (
  kind.value === 'url' && profile.value === 'api'
));
const canRun = computed(() => (
  available.value
  && !running.value
  && (Boolean(target.value.trim()) || (testType.value === 'security' && kind.value === 'self'))
));

const visibleFindings = computed<QaSecurityFinding[]>(() => {
  const findings = selectedJob.value?.findings || [];
  return findings.filter((finding) => (
    (showSuppressed.value || !finding.suppressed)
    && (severityFilter.value === 'all' || finding.severity === severityFilter.value)
  ));
});

function statusLabel(status: QaSecurityScanStatus): string {
  return {
    queued: '排队中',
    running: '扫描中',
    done: '已完成',
    failed: '失败',
    canceled: '已取消',
  }[status] || status;
}

function kindLabel(value: QaSecurityScanKind): string {
  return {
    url: 'URL / Web',
    source: '源码',
    package: '制品',
    self: '自有资产',
  }[value] || value;
}

function toolForKind(value: QaSecurityScanKind): string {
  return {
    url: 'scan_url',
    source: 'scan_source',
    package: 'scan_package',
    self: 'scan_self',
  }[value];
}

function severityLabel(severity: QaSecuritySeverity): string {
  return {
    critical: '严重',
    high: '高危',
    medium: '中危',
    low: '低危',
    info: '信息',
  }[severity] || severity;
}

function severityValue(key: SeverityFilter): number {
  if (!selectedJob.value) return 0;
  if (key === 'all') return selectedJob.value.activeCount;
  return selectedJob.value.severityCounts[key];
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}

function openSecurityMode(): void {
  void router.push('/sec');
}

/** 直接用本机 AppScan：带入当前目标，授权确认仍由用户显式勾选 */
function useAppScan(): void {
  emit('open-appscan', target.value.trim());
}

function setType(value: TestType): void {
  testType.value = value;
  if (value === 'pentest') {
    kind.value = 'url';
    if (profile.value !== 'deep' && profile.value !== 'api') profile.value = 'deep';
  } else {
    activeJwt.value = '';
    if (!profileOptions.value.some((item) => item.key === profile.value)) profile.value = 'quick';
  }
}

function onKindChange(): void {
  if (!profileOptions.value.some((item) => item.key === profile.value)) {
    profile.value = profileOptions.value[0]?.key || 'quick';
  }
}

async function loadScopes(): Promise<void> {
  const res = await api.get<Array<Record<string, unknown>>>('/plugin/sec-lab/scopes');
  if ('error' in res) {
    available.value = false;
    scopes.value = [];
    return;
  }
  available.value = true;
  scopes.value = res.data || [];
}

async function loadProfiles(): Promise<void> {
  const res = await api.get<QaSecurityProfileOption[]>('/plugin/sec-lab/scan/profiles');
  if ('error' in res) return;
  if (Array.isArray(res.data) && res.data.length) profiles.value = res.data;
  onKindChange();
}

async function loadDetail(id = selectedJobId.value): Promise<void> {
  if (!id) {
    selectedJob.value = null;
    return;
  }
  const res = await api.get<QaSecurityJobDetail>(`/plugin/sec-lab/scan/jobs/${encodeURIComponent(id)}`);
  if ('error' in res) {
    selectedJob.value = null;
    return;
  }
  if (selectedJobId.value === id) selectedJob.value = res.data;
}

async function refreshJobs(): Promise<void> {
  if (loadingJobs) return;
  loadingJobs = true;
  try {
    const res = await api.get<QaSecurityJobSummary[]>('/plugin/sec-lab/scan/jobs');
    if ('error' in res) {
      available.value = false;
      return;
    }
    available.value = true;
    jobs.value = res.data || [];
    if (!selectedJobId.value || !jobs.value.some((job) => job.id === selectedJobId.value)) {
      selectedJobId.value = jobs.value[0]?.id || '';
    }
    await loadDetail();
  } finally {
    loadingJobs = false;
  }
}

async function selectJob(id: string): Promise<void> {
  selectedJobId.value = id;
  severityFilter.value = 'all';
  showSuppressed.value = false;
  await loadDetail(id);
}

function stopPolling(): void {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

function startPolling(): void {
  stopPolling();
  const tick = async () => {
    await refreshJobs();
    if (running.value || jobs.value.some((job) => job.status === 'running' || job.status === 'queued')) {
      pollTimer = setTimeout(tick, 1500);
    } else {
      pollTimer = undefined;
    }
  };
  pollTimer = setTimeout(tick, 800);
}

async function runScan(): Promise<void> {
  if (running.value) return;
  if (!target.value.trim() && !(testType.value === 'security' && kind.value === 'self')) {
    ElMessage.warning('请填写目标');
    return;
  }
  if (testType.value === 'pentest' && !/^https?:\/\//i.test(target.value.trim())) {
    ElMessage.warning('一键渗透验证需要 http:// 或 https:// URL');
    return;
  }
  const scanKind = testType.value === 'pentest' ? 'url' : kind.value;
  if (testType.value === 'pentest') {
    try {
      await ElMessageBox.confirm(
        `将对 ${target.value.trim()} 发送主动漏洞验证请求，包括 SQL 注入、反射型 XSS、JWT 伪造、CORS 与开放重定向探测。请确认该目标是自有资产或已获得明确书面授权。`,
        '确认一键渗透验证',
        {
          type: 'warning',
          confirmButtonText: '确认授权并开始',
          cancelButtonText: '取消',
          confirmButtonClass: 'yz-confirm-danger',
        },
      );
    } catch {
      return;
    }
  }
  const args: Record<string, unknown> = {
    target: target.value.trim() || 'self',
    profile: profile.value,
  };
  if (showApiCredentials.value) {
    if (apiInput.value.trim()) args.input = apiInput.value.trim();
    if (apiAuth.value) args.auth = apiAuth.value;
    if (apiAdminAuth.value) args.adminAuth = apiAdminAuth.value;
  }
  running.value = true;
  try {
    if (testType.value === 'pentest') {
      const grant = await api.post<{ grantId: string }>('/plugin/sec-lab/scan/prepare-active', {
        target: target.value.trim(),
        profile: profile.value,
        confirmed: true,
      });
      if ('error' in grant) {
        ElMessage.error(String(grant.error));
        return;
      }
      args.activeChecks = true;
      args.activeConfirmed = true;
      args.activeGrantId = grant.data.grantId;
      if (activeJwt.value.trim()) args.jwt = activeJwt.value.trim();
    }
    startPolling();
    const res = await api.post<{ ok: boolean; text: string; jobId?: string }>('/plugin/sec-lab/run', {
      tool: toolForKind(scanKind),
      args,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    if (!res.data.ok) ElMessage.error((res.data.text || '扫描被拒绝').slice(0, 240));
    if (res.data.jobId) selectedJobId.value = res.data.jobId;
    await refreshJobs();
  } finally {
    running.value = false;
    stopPolling();
    await refreshJobs();
  }
}

async function makeBaseline(): Promise<void> {
  if (!selectedJob.value || actionBusy.value) return;
  actionBusy.value = 'baseline';
  try {
    const res = await api.post<{ baselineId: string; count: number }>(
      `/plugin/sec-lab/scan/jobs/${encodeURIComponent(selectedJob.value.id)}/baseline`,
      {},
    );
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    ElMessage.success(`已建立基线，共 ${res.data.count} 条指纹。后续同目标扫描会抑制这些存量发现。`);
  } finally {
    actionBusy.value = '';
  }
}

async function retest(): Promise<void> {
  if (!selectedJob.value || actionBusy.value) return;
  actionBusy.value = 'retest';
  running.value = true;
  startPolling();
  try {
    const res = await api.post<{ ok: boolean; jobId?: string; text?: string }>(
      `/plugin/sec-lab/scan/jobs/${encodeURIComponent(selectedJob.value.id)}/retest`,
      {},
    );
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    if (!res.data.ok) ElMessage.error((res.data.text || '复测被拒绝').slice(0, 240));
    if (res.data.jobId) selectedJobId.value = res.data.jobId;
    await refreshJobs();
  } finally {
    running.value = false;
    actionBusy.value = '';
    stopPolling();
    await refreshJobs();
  }
}

function downloadBase64(base64: string, filename: string, mimeType: string): void {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function exportReport(): Promise<void> {
  if (!selectedJob.value || actionBusy.value) return;
  actionBusy.value = 'report';
  try {
    const res = await api.post<{ filename: string; mimeType: string; base64: string; count: number }>(
      '/plugin/sec-lab/report/export',
      { format: 'markdown', jobId: selectedJob.value.id },
    );
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    downloadBase64(res.data.base64, res.data.filename, res.data.mimeType);
  } finally {
    actionBusy.value = '';
  }
}

async function openSecurityTemplate(): Promise<void> {
  const res = await api.post<{ markdown: string; filename: string }>(
    '/plugin/sec-lab/report/export',
    { format: 'template' },
  );
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  formalPreviewTitle.value = '安全测试报告模板';
  formalPreviewMarkdown.value = res.data.markdown || '';
  formalPreviewFilename.value = res.data.filename || 'security-report-template.md';
  formalPreviewVisible.value = true;
}

async function openFormalReport(): Promise<void> {
  if (!selectedJob.value || actionBusy.value) return;
  actionBusy.value = 'report';
  try {
    const res = await api.post<{ filename: string; markdown: string; title: string; count: number }>(
      '/plugin/sec-lab/report/export',
      { format: 'formal', jobId: selectedJob.value.id },
    );
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    formalPreviewTitle.value = res.data.title || '安全测试报告';
    formalPreviewMarkdown.value = res.data.markdown || '';
    formalPreviewFilename.value = res.data.filename || 'security-formal-report.md';
    formalPreviewVisible.value = true;
  } finally {
    actionBusy.value = '';
  }
}

function onHandoff(event: Event): void {
  const detail = (event as CustomEvent<{ url?: string }>).detail;
  if (!detail?.url) return;
  kind.value = 'url';
  target.value = detail.url;
  ElMessage.success('已带入当前请求地址；请确认目标在授权范围内再扫描');
}

onMounted(async () => {
  window.addEventListener('yz:qa-send-to-security', onHandoff);
  await Promise.all([loadScopes(), loadProfiles()]);
  await refreshJobs();
});

onBeforeUnmount(() => {
  window.removeEventListener('yz:qa-send-to-security', onHandoff);
  stopPolling();
});
</script>

<style scoped>
.qa-feature-panel { height: 100%; min-height: 0; overflow-y: auto; padding: 18px 20px 28px; background: var(--color-bg, #f6f7f9); color: var(--color-text, #1f2933); }
.qa-feature-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; max-width: 1200px; margin-bottom: 14px; }
.qa-feature-eyebrow { display: block; margin-bottom: 3px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-feature-head h2 { margin: 0; font-size: 18px; }
.qa-sec-head-actions { display: flex; gap: 7px; }
.qa-feature-link, .qa-sec-icon-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; padding: 7px 10px; color: #0f766e; background: var(--color-surface, #fff); border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; cursor: pointer; }
.qa-sec-icon-btn { width: 34px; padding: 0; }
.qa-sec-summary { display: flex; align-items: center; gap: 8px; max-width: 1200px; margin-bottom: 12px; padding: 9px 11px; color: #047857; background: #ecfdf5; border-radius: 7px; font-size: 12px; }
.qa-sec-summary.unavailable { color: #b45309; background: #fffbeb; }
.qa-sec-composer { max-width: 1200px; padding: 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-sec-types { display: inline-flex; gap: 3px; padding: 3px; margin-bottom: 12px; background: var(--color-surface-sunken, #f1f4f7); border-radius: 7px; }
.qa-sec-types button { padding: 6px 14px; color: var(--color-text-secondary, #667085); background: transparent; border: 0; border-radius: 5px; cursor: pointer; }
.qa-sec-types button.active { color: #fff; background: #0f766e; font-weight: 600; }
.qa-sec-target { display: flex; gap: 8px; }
.qa-sec-select { width: 142px; }
.qa-sec-profile-desc { margin-top: 8px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-advanced { display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 8px; margin-top: 11px; padding-top: 11px; border-top: 1px solid var(--color-border, #d9dee5); }
.qa-sec-advanced label { display: flex; flex-direction: column; gap: 4px; min-width: 0; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-active-box { display: flex; flex-direction: column; gap: 8px; margin-top: 11px; padding: 11px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 7px; }
.qa-sec-active-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.qa-sec-active-head strong { font-size: 12px; }
.qa-sec-active-head span { padding: 2px 6px; color: #b45309; background: #fef3c7; border-radius: 4px; font-size: 10px; }
.qa-sec-active-head span.ready { color: #047857; background: #d1fae5; }
.qa-sec-active-box > label { display: flex; align-items: center; gap: 6px; color: var(--color-text, #1f2933); font-size: 11px; }
.qa-sec-jwt-field { align-items: stretch !important; flex-direction: column; color: var(--color-text-secondary, #667085) !important; }
.qa-sec-active-box p { margin: 0; color: #92400e; font-size: 10px; line-height: 1.55; }
.qa-sec-rules { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-rules button { flex: 0 0 auto; color: #0f766e; background: transparent; border: 0; cursor: pointer; }
.qa-sec-workspace { display: flex; max-width: 1200px; margin-top: 12px; align-items: stretch; }
.qa-sec-workspace > .yz-split-second { padding-left: 12px; }
.qa-sec-jobs, .qa-sec-detail { min-width: 0; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-sec-jobs { padding: 10px; }
.qa-sec-pane-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 2px 2px 9px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-pane-head strong { color: var(--color-text, #1f2933); font-size: 13px; }
.qa-sec-empty-list { padding: 24px 10px; text-align: center; color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-sec-job-list { display: flex; flex-direction: column; gap: 5px; }
.qa-sec-job-list button { display: block; width: 100%; padding: 9px 10px; text-align: left; color: var(--color-text, #1f2933); background: transparent; border: 1px solid transparent; border-radius: 6px; cursor: pointer; }
.qa-sec-job-list button:hover { background: var(--color-surface-sunken, #f8fafc); }
.qa-sec-job-list button.active { background: color-mix(in srgb, #0f766e 7%, var(--color-surface, #fff)); border-color: color-mix(in srgb, #0f766e 35%, var(--color-border, #d9dee5)); }
.qa-sec-job-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
.qa-sec-job-top time { color: var(--color-text-secondary, #667085); font-size: 10px; }
.qa-sec-job-list strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.qa-sec-job-meta { margin-top: 3px; color: var(--color-text-secondary, #667085); font-size: 10px; }
.qa-sec-job-severity { display: flex; flex-wrap: wrap; gap: 4px; min-height: 16px; margin-top: 5px; }
.qa-sec-job-severity span { padding: 1px 5px; border-radius: 4px; font-size: 9px; }
.qa-sec-job-severity .critical, .qa-sec-sev.critical { color: #9f1239; background: #ffe4e6; }
.qa-sec-job-severity .high, .qa-sec-sev.high { color: #b45309; background: #ffedd5; }
.qa-sec-job-severity .medium, .qa-sec-sev.medium { color: #92400e; background: #fef3c7; }
.qa-sec-job-severity .suppressed { color: #475467; background: #eaecf0; }
.qa-sec-status { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 5px; color: #475467; background: #eaecf0; font-size: 10px; font-weight: 600; }
.qa-sec-status.running, .qa-sec-status.queued { color: #1d4ed8; background: #dbeafe; }
.qa-sec-status.done { color: #047857; background: #d1fae5; }
.qa-sec-status.failed { color: #be123c; background: #ffe4e6; }
.qa-sec-detail { min-height: 360px; padding: 14px; }
.qa-sec-detail-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; min-height: 320px; color: var(--color-text-secondary, #667085); text-align: center; font-size: 12px; }
.qa-sec-detail-empty .el-icon { font-size: 24px; color: #0f766e; }
.qa-sec-detail-empty strong { color: var(--color-text, #1f2933); font-size: 14px; }
.qa-sec-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.qa-sec-detail-head h3 { margin: 7px 0 3px; overflow-wrap: anywhere; font-size: 16px; }
.qa-sec-detail-meta { color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-detail-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.qa-sec-detail-actions button { display: inline-flex; align-items: center; gap: 4px; padding: 6px 8px; color: var(--color-text, #1f2933); background: var(--color-surface-sunken, #f8fafc); border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; cursor: pointer; font-size: 11px; }
.qa-sec-detail-actions button:disabled { opacity: .5; cursor: not-allowed; }
.qa-sec-job-summary { margin: 11px 0 0; padding: 9px 10px; white-space: pre-wrap; color: var(--color-text-secondary, #667085); background: var(--color-surface-sunken, #f8fafc); border-radius: 6px; font-size: 11px; line-height: 1.55; }
.qa-sec-error { margin: 11px 0 0; padding: 9px 10px; color: #be123c; background: #fff1f2; border-radius: 6px; font-size: 12px; }
.qa-sec-kpis { display: grid; grid-template-columns: repeat(6, minmax(70px, 1fr)); gap: 6px; margin-top: 12px; }
.qa-sec-kpis button { padding: 8px 9px; text-align: left; color: var(--color-text, #1f2933); background: var(--color-surface-sunken, #f8fafc); border: 1px solid transparent; border-radius: 6px; cursor: pointer; }
.qa-sec-kpis button.active { border-color: #0f766e; }
.qa-sec-kpis span { display: block; color: var(--color-text-secondary, #667085); font-size: 10px; }
.qa-sec-kpis strong { font-size: 17px; }
.qa-sec-kpis .critical strong { color: #9f1239; }
.qa-sec-kpis .high strong { color: #b45309; }
.qa-sec-kpis .medium strong { color: #92400e; }
.qa-sec-compare { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; padding: 8px 10px; color: var(--color-text-secondary, #667085); background: #f0fdfa; border-radius: 6px; font-size: 11px; }
.qa-sec-stages { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.qa-sec-stage { display: grid; grid-template-columns: auto minmax(0, auto); align-items: center; gap: 2px 5px; max-width: 210px; padding: 5px 7px; background: var(--color-surface-sunken, #f8fafc); border-radius: 5px; font-size: 10px; }
.qa-sec-stage i { width: 6px; height: 6px; border-radius: 50%; background: #98a2b3; }
.qa-sec-stage.running i { background: #2563eb; }
.qa-sec-stage.done i { background: #059669; }
.qa-sec-stage.failed i { background: #e11d48; }
.qa-sec-stage small { grid-column: 2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary, #667085); }
.qa-sec-findings-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--color-border, #d9dee5); font-size: 12px; }
.qa-sec-findings-head label { display: flex; align-items: center; gap: 5px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-sec-no-findings { padding: 24px 10px; text-align: center; color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-sec-findings { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.qa-sec-finding { border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; overflow: hidden; }
.qa-sec-finding.suppressed { opacity: .62; background: var(--color-surface-sunken, #f8fafc); }
.qa-sec-finding summary { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 7px; padding: 9px 10px; cursor: pointer; list-style: none; }
.qa-sec-finding summary::-webkit-details-marker { display: none; }
.qa-sec-sev { padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
.qa-sec-sev.low { color: #1d4ed8; background: #dbeafe; }
.qa-sec-sev.info { color: #475467; background: #eaecf0; }
.qa-sec-finding-title { overflow-wrap: anywhere; font-size: 12px; font-weight: 600; }
.qa-sec-suppressed-tag { padding: 2px 5px; color: #475467; background: #eaecf0; border-radius: 4px; font-size: 9px; }
.qa-sec-finding-body { padding: 0 10px 10px 10px; border-top: 1px solid var(--color-border, #d9dee5); }
.qa-sec-location { margin-top: 8px; overflow-wrap: anywhere; color: var(--color-text-secondary, #667085); font: 10px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
.qa-sec-finding-body p { margin: 6px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 11px; line-height: 1.55; }
.qa-sec-field-label { display: block; margin-top: 9px; color: var(--color-text-secondary, #667085); font-size: 10px; font-weight: 600; }
.qa-sec-finding-body pre { max-height: 240px; overflow: auto; margin: 5px 0 0; padding: 8px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--color-surface-sunken, #f8fafc); border-radius: 5px; font: 10px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 980px) {
  .qa-sec-workspace > .yz-split-handle,
  .qa-sec-workspace > .yz-split-first { display: none; }
  .qa-sec-workspace > .yz-split-second { padding-left: 0; }
  .qa-sec-job-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .qa-sec-advanced { grid-template-columns: 1fr; }
}
@media (max-width: 780px) {
  .qa-feature-panel { padding: 14px 12px 24px; }
  .qa-feature-head, .qa-sec-target, .qa-sec-rules, .qa-sec-detail-head, .qa-sec-compare { flex-direction: column; }
  .qa-sec-head-actions { width: 100%; justify-content: flex-end; }
  .qa-sec-select { width: 100%; }
  .qa-sec-job-list { grid-template-columns: 1fr; }
  .qa-sec-detail-actions { justify-content: flex-start; }
  .qa-sec-kpis { grid-template-columns: repeat(3, minmax(70px, 1fr)); }
}
</style>
