<template>
  <section class="awp" aria-label="任务工作区">
    <header class="awp-head">
      <div class="awp-heading">
        <strong>任务工作区</strong>
        <span :title="repoRoot">{{ projectLabel }}</span>
      </div>
      <div class="awp-head-actions">
        <button
          type="button"
          class="awp-icon-btn"
          title="刷新任务工作区"
          aria-label="刷新任务工作区"
          :disabled="loading"
          @click="load"
        >
          <RefreshCw :size="14" :class="{ spinning: loading }" />
        </button>
        <button
          type="button"
          class="awp-icon-btn"
          title="清理已结束任务工作区"
          aria-label="清理已结束任务工作区"
          :disabled="!repoRoot"
          @click="openCleanup"
        >
          <Trash2 :size="14" />
        </button>
        <button
          type="button"
          class="awp-primary"
          :disabled="!repoRoot"
          @click="openCreate"
        >
          <Plus :size="14" />
          新任务
        </button>
      </div>
    </header>

    <div v-if="!repoRoot" class="awp-empty">
      <FolderGit2 :size="24" />
      <strong>先选择 Git 项目</strong>
      <span>任务工作区会从当前项目基线创建独立分支和目录。</span>
    </div>

    <template v-else>
      <button
        v-if="isInsideWorktree"
        type="button"
        class="awp-main-root"
        @click="openMainProject"
      >
        <ArrowLeft :size="13" />
        返回主工作区
      </button>

      <div class="awp-list" role="list">
        <button
          v-for="cell in workcells"
          :key="cell.id"
          type="button"
          role="listitem"
          class="awp-item"
          :class="{ active: samePath(cell.worktreePath, code.projectDir), failed: cell.status === 'failed' || cell.jobStatus === 'failed' }"
          @click="openDetail(cell)"
        >
          <span class="awp-state-dot" :class="attentionClass(cell)" aria-hidden="true"></span>
          <span class="awp-item-main">
            <span class="awp-item-title">{{ cell.title }}</span>
            <span class="awp-item-meta">
              <span>{{ attentionLabel(cell) }}</span>
              <span v-if="cell.branch" class="awp-branch" :title="cell.branch">{{ cell.branch }}</span>
            </span>
          </span>
          <span v-if="cell.latestRun?.changedFiles?.length" class="awp-change-count" :title="`${cell.latestRun.changedFiles.length} 个文件有改动`">
            {{ cell.latestRun.changedFiles.length }}
          </span>
        </button>

        <div v-if="!workcells.length && !loading" class="awp-empty compact">
          <GitBranch :size="20" />
          <strong>还没有任务工作区</strong>
          <span>新建任务后，Agent 的改动会留在独立目录中，不碰当前工作区。</span>
        </div>
      </div>
    </template>

    <el-dialog v-model="createOpen" title="新建任务工作区" width="620px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="任务名称">
          <el-input v-model="createForm.title" maxlength="120" placeholder="例如：修复登录超时并补回归测试" />
        </el-form-item>
        <el-form-item label="目标与验收约束">
          <el-input
            v-model="createForm.instruction"
            type="textarea"
            :rows="5"
            placeholder="说明要改什么、不能碰什么、完成后怎样验证"
          />
        </el-form-item>
        <el-form-item label="验收标准（每行一条）">
          <el-input v-model="createForm.acceptanceText" type="textarea" :rows="3" />
        </el-form-item>
        <div class="awp-form-grid">
          <el-form-item label="执行 Agent">
            <el-select v-model="createForm.agentId" filterable style="width: 100%" @change="loadSelectedBinding">
              <el-option v-for="agent in agents" :key="agent.id" :label="agent.name" :value="agent.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="执行方式">
            <el-select v-model="createForm.executorKind" style="width: 100%">
              <el-option label="原生 Agent" value="native" />
              <el-option label="外部 CLI" value="cli" />
            </el-select>
          </el-form-item>
        </div>
        <div v-if="createForm.executorKind === 'cli'" class="awp-form-grid">
          <el-form-item label="运行节点">
            <el-select v-model="createForm.runtimeNodeId" style="width: 100%">
              <el-option v-for="node in onlineNodes" :key="node.id" :label="node.name" :value="node.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="CLI">
            <el-select v-model="createForm.provider" style="width: 100%">
              <el-option label="Codex CLI" value="codex" />
              <el-option label="Claude Code" value="claude" />
              <el-option label="OpenCode" value="opencode" />
            </el-select>
          </el-form-item>
        </div>
        <div class="awp-target-note">
          <FolderGit2 :size="14" />
          <span>从基线 <code>{{ shortRevision(repoRootRevision) }}</code> 创建独立任务工作区，不直接修改主工作区。</span>
        </div>
        <el-checkbox
          v-model="createForm.runSetup"
          class="awp-setup-check"
        >
          执行仓库声明的 setup 后再启动 Agent（会显式运行项目命令）
        </el-checkbox>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitCreate">创建并执行</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="cleanupOpen" title="清理已结束任务工作区" width="580px" append-to-body>
      <div class="awp-cleanup-rule">
        <p class="awp-hint">
          只列出超过指定天数且已合入或已放弃的工作区。自动清理默认关闭；删除前请确认，带检查点的分支会保留。
        </p>
        <el-input-number v-model="cleanupDays" :min="1" :max="365" size="small" @change="refreshCleanupPreview" />
      </div>
      <div v-if="cleanupCandidates.length" class="awp-cleanup-list">
        <div v-for="item in cleanupCandidates" :key="item.id" class="awp-cleanup-item">
          <span>
            <strong>{{ item.title }}</strong>
            <small>{{ item.branch || item.id }} · {{ item.reason }}</small>
          </span>
          <el-tag size="small" :type="item.keepBranch ? 'warning' : 'info'">
            {{ item.keepBranch ? '保留分支' : '可清理' }}
          </el-tag>
        </div>
      </div>
      <div v-else class="awp-empty compact">
        <CheckCircle2 :size="20" />
        <strong>没有符合条件的工作区</strong>
        <span>未合入、仍在运行或有检查点保护的分支不会被静默删除。</span>
      </div>
      <template #footer>
        <el-button @click="cleanupOpen = false">取消</el-button>
        <el-button type="danger" :disabled="!cleanupCandidates.length" :loading="acting" @click="runCleanup">
          清理 {{ cleanupCandidates.length }} 个工作区
        </el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="detailOpen" title="任务工作区" size="min(560px, 94vw)" append-to-body>
      <div v-if="selected" class="awp-detail">
        <header class="awp-detail-head">
          <div>
            <h3>{{ selected.title }}</h3>
            <p>
              <el-tag size="small" :type="jobTag(selected.jobStatus)">{{ attentionLabel(selected) }}</el-tag>
              <span v-if="selected.executionScope === 'remote'">运行节点执行</span>
              <span v-else>本机隔离工作区</span>
            </p>
          </div>
          <button
            v-if="selected.worktreePath"
            type="button"
            class="awp-primary"
            @click="openWorktree(selected)"
          >
            <FolderOpen :size="14" />
            打开目录
          </button>
        </header>

        <dl class="awp-facts">
          <div>
            <dt>仓库</dt>
            <dd :title="selected.repoRoot">{{ selected.repoRoot }}</dd>
          </div>
          <div>
            <dt>工作目录</dt>
            <dd :title="selected.worktreePath">{{ selected.worktreePath || '等待执行节点准备' }}</dd>
          </div>
          <div>
            <dt>分支</dt>
            <dd>{{ selected.branch || '-' }}</dd>
          </div>
          <div v-if="portSummary(selected)">
            <dt>专用端口</dt>
            <dd :title="portSummary(selected)">{{ portSummary(selected) }}</dd>
          </div>
          <div>
            <dt>最近执行</dt>
            <dd>
              {{ selected.latestRun ? `第 ${selected.latestRun.attempt} 次 · ${runStatusLabel(selected.latestRun.status)}` : '尚未开始' }}
            </dd>
          </div>
        </dl>

        <p v-if="selected.lastError || selected.jobError || selected.latestRun?.errorSummary" class="awp-error">
          {{ selected.lastError || selected.jobError || selected.latestRun?.errorSummary }}
        </p>

        <div class="awp-browser-policy">
          <el-checkbox v-model="isolatedBrowser" @change="saveBrowserPolicy">
            独立浏览器身份
          </el-checkbox>
          <p>为这个任务工作区单独保留 Cookie 与登录态，避免多个 localhost 预览互相串会话。</p>
        </div>

        <section v-if="selected.latestRun?.changedFiles?.length" class="awp-section">
          <div class="awp-section-title">
            <h4>最近改动</h4>
            <span>{{ selected.latestRun.changedFiles.length }} 个文件</span>
          </div>
          <div class="awp-file-list">
            <code v-for="file in selected.latestRun.changedFiles.slice(0, 40)" :key="file">{{ file }}</code>
            <span v-if="selected.latestRun.changedFiles.length > 40">
              其余 {{ selected.latestRun.changedFiles.length - 40 }} 个文件
            </span>
          </div>
        </section>

        <section class="awp-section">
          <div class="awp-section-title">
            <h4>检查点</h4>
            <button
              type="button"
              class="awp-text-btn"
              :disabled="acting"
              @click="createCheckpoint"
            >
              <History :size="13" />
              保存当前现场
            </button>
          </div>
          <p v-if="selected.executionScope === 'remote'" class="awp-hint">
            远程节点会在每次执行前自动保存检查点；恢复操作会下发到该节点执行，并先保留当前现场。
          </p>
          <div v-if="checkpoints.length" class="awp-checkpoints">
            <div v-for="cp in checkpoints" :key="cp.id" class="awp-checkpoint">
              <span class="awp-checkpoint-main">
                <strong>{{ checkpointReason(cp.reason) }}</strong>
                <small>{{ formatTime(cp.createdAt ?? cp.created_at) }}</small>
              </span>
              <code :title="cp.commitSha || cp.commit_sha">{{ shortSha(cp.commitSha || cp.commit_sha) }}</code>
              <button
                type="button"
                class="awp-text-btn"
                :disabled="acting"
                @click="restoreCheckpoint(cp)"
              >
                <RotateCcw :size="13" />
                恢复
              </button>
            </div>
          </div>
          <div v-else class="awp-hint">每次 Agent 执行前会自动保存一个检查点。</div>
        </section>

        <section class="awp-section">
          <div class="awp-section-title">
            <h4>任务操作</h4>
          </div>
          <div class="awp-actions">
            <button
              v-if="selected.jobStatus === 'queued' || selected.jobStatus === 'running'"
              type="button"
              class="awp-danger-btn"
              :disabled="acting"
              @click="cancelSelected"
            >
              <Square :size="13" />
              取消执行
            </button>
            <button type="button" class="awp-text-btn" @click="openInTeamHub(selected)">
              <ExternalLink :size="13" />
              查看完整执行记录
            </button>
          </div>
        </section>
      </div>
    </el-drawer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  GitBranch,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-vue-next';
import { useAgentStore } from '../../../stores/agent';
import { useCodeStore } from '../../../stores/code';
import { useBrowserStore } from '../../../stores/browser';
import { agentJobsApi } from '../../../api/agent-jobs';
import { enterpriseApi, type RuntimeNode } from '../../../api/enterprise';
import {
  workcellsApi,
  type AgentWorkcellCheckpoint,
  type AgentWorkcellItem,
} from '../../../api/workcells';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: false });
const router = useRouter();
const code = useCodeStore();
const previewBrowser = useBrowserStore('preview');
const agentStore = useAgentStore();

const loading = ref(false);
const saving = ref(false);
const acting = ref(false);
const repoRoot = ref('');
const workcells = ref<AgentWorkcellItem[]>([]);
const nodes = ref<RuntimeNode[]>([]);
const createOpen = ref(false);
const cleanupOpen = ref(false);
const cleanupDays = ref(14);
const detailOpen = ref(false);
const selected = ref<AgentWorkcellItem | null>(null);
const checkpoints = ref<AgentWorkcellCheckpoint[]>([]);
const cleanupCandidates = ref<Array<{
  id: string;
  title: string;
  status: string;
  branch: string | null;
  updatedAt: number;
  checkpointCount: number;
  keepBranch: boolean;
  reason: string;
}>>([]);
const isolatedBrowser = ref(false);
let pollTimer: ReturnType<typeof setInterval> | null = null;

const createForm = reactive({
  title: '',
  instruction: '',
  acceptanceText: '',
  agentId: '',
  executorKind: 'native' as 'native' | 'cli',
  runtimeNodeId: '',
  provider: 'codex',
  runSetup: false,
});

const agents = computed(() => agentStore.agents || []);
const onlineNodes = computed(() => nodes.value.filter((node) => node.status === 'online'));
const projectLabel = computed(() => {
  const root = repoRoot.value || code.projectDir;
  return root.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '未选择项目';
});
const repoRootRevision = computed(() =>
  workcells.value.find((cell) => samePath(cell.repoRoot, repoRoot.value))?.baseRevision || '',
);
const isInsideWorktree = computed(() =>
  !!repoRoot.value && !!code.projectDir && !samePath(repoRoot.value, code.projectDir),
);

function resultData<T>(result: { data: T } | { error: string }): T | null {
  return 'data' in result ? result.data : null;
}

function samePath(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const norm = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function shortSha(value?: string | null): string {
  return value ? value.slice(0, 8) : '-';
}

function shortRevision(value?: string | null): string {
  return value ? value.slice(0, 8) : '当前 HEAD';
}

function formatTime(value?: number | null): string {
  return value ? new Date(value).toLocaleString() : '-';
}

function attentionLabel(cell: AgentWorkcellItem): string {
  if (cell.jobStatus === 'failed' || cell.status === 'failed') return '执行失败';
  if (cell.latestRun && ['waiting_input', 'waiting_approval'].includes(cell.latestRun.status)) return '等你处理';
  if (cell.jobStatus === 'awaiting_review') return '待审查';
  if (cell.jobStatus === 'running' || cell.latestRun?.status === 'running') return '执行中';
  if (cell.jobStatus === 'queued' || ['requested', 'creating'].includes(cell.status)) return '准备中';
  if (cell.jobStatus === 'completed') return '已采纳';
  if (cell.jobStatus === 'canceled') return '已取消';
  return cell.status === 'ready' ? '就绪' : cell.status;
}

function attentionClass(cell: AgentWorkcellItem): string {
  if (cell.jobStatus === 'failed' || cell.status === 'failed') return 'is-failed';
  if (cell.jobStatus === 'awaiting_review' || cell.latestRun?.status?.startsWith('waiting_')) return 'is-attention';
  if (cell.jobStatus === 'running' || cell.latestRun?.status === 'running') return 'is-running';
  if (cell.jobStatus === 'completed') return 'is-done';
  return 'is-idle';
}

function jobTag(status: string): 'primary' | 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'running') return 'primary';
  if (status === 'awaiting_review') return 'warning';
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  return 'info';
}

function runStatusLabel(status: string): string {
  return {
    queued: '排队',
    claimed: '已认领',
    preparing: '准备中',
    running: '执行中',
    waiting_input: '等待输入',
    waiting_approval: '等待审批',
    verifying: '验证中',
    succeeded: '完成',
    failed: '失败',
    canceled: '已取消',
    interrupted: '已中断',
  }[status] || status;
}

function checkpointReason(reason: string): string {
  if (reason === 'manual') return '手动检查点';
  if (reason.startsWith('before_restore:')) return '恢复前保护现场';
  const match = reason.match(/^run_(\d+)_start$/);
  return match ? `第 ${match[1]} 轮开始前` : reason;
}

function portSummary(cell: AgentWorkcellItem): string {
  const ports = cell.runtimeEnv?.ports || {};
  return Object.entries(ports).map(([name, port]) => `${name}:${port}`).join(' · ');
}

async function load() {
  if (!code.projectDir) {
    repoRoot.value = '';
    workcells.value = [];
    return;
  }
  loading.value = true;
  try {
    const result = await workcellsApi.list(code.projectDir);
    const data = resultData(result);
    if (!data) return;
    repoRoot.value = data.repoRoot || code.projectDir;
    workcells.value = data.workcells || [];
    if (selected.value) {
      selected.value = workcells.value.find((cell) => cell.id === selected.value?.id) || selected.value;
    }
  } catch {
    workcells.value = [];
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  try { await agentStore.ensureAgents(); } catch { /* 保留已有列表 */ }
  try {
    const result = await enterpriseApi.myNodes();
    nodes.value = result || [];
  } catch {
    nodes.value = [];
  }
}

async function openCreate() {
  await loadOptions();
  Object.assign(createForm, {
    title: '',
    instruction: '',
    acceptanceText: '',
    agentId: agents.value[0]?.id || '',
    executorKind: 'native',
    runtimeNodeId: onlineNodes.value[0]?.id || '',
    provider: 'codex',
    runSetup: false,
  });
  await loadSelectedBinding();
  createOpen.value = true;
}

async function openCleanup() {
  const result = await workcellsApi.cleanupPreview(cleanupDays.value);
  const data = resultData(result);
  if (!data) {
    ElMessage.error('读取清理预览失败');
    return;
  }
  cleanupCandidates.value = data.candidates || [];
  cleanupOpen.value = true;
}

async function refreshCleanupPreview() {
  const result = await workcellsApi.cleanupPreview(cleanupDays.value);
  const data = resultData(result);
  if (data) cleanupCandidates.value = data.candidates || [];
}

async function runCleanup() {
  if (!cleanupCandidates.value.length) return;
  try {
    await ElMessageBox.confirm(
      `将清理 ${cleanupCandidates.value.length} 个已结束工作区目录。带检查点的任务分支会保留；主工作区不会受影响。`,
      '确认清理',
      { confirmButtonText: '清理', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  acting.value = true;
  try {
    const result = await workcellsApi.cleanupRun(cleanupDays.value);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success(`已清理 ${result.data.removed} 个工作区`);
    cleanupOpen.value = false;
    await load();
  } finally {
    acting.value = false;
  }
}

async function loadSelectedBinding() {
  if (!createForm.agentId) return;
  try {
    const binding = resultData(await agentJobsApi.getBinding(createForm.agentId));
    if (!binding) return;
    createForm.executorKind = binding.executor_kind || 'native';
    createForm.runtimeNodeId = binding.runtime_node_id || onlineNodes.value[0]?.id || '';
    createForm.provider = binding.provider || 'codex';
  } catch { /* 使用默认值 */ }
}

async function submitCreate() {
  if (!createForm.title.trim() || !createForm.instruction.trim() || !createForm.agentId) {
    ElMessage.warning('请填写任务名称、目标和执行 Agent');
    return;
  }
  if (createForm.executorKind === 'cli' && (!createForm.runtimeNodeId || !createForm.provider)) {
    ElMessage.warning('外部 CLI 需要可用运行节点和 Provider');
    return;
  }
  saving.value = true;
  try {
    const result = await agentJobsApi.create({
      title: createForm.title.trim(),
      instruction: createForm.instruction.trim(),
      acceptance: createForm.acceptanceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      agentId: createForm.agentId,
      executorKind: createForm.executorKind,
      runtimeNodeId: createForm.runtimeNodeId || null,
      provider: createForm.executorKind === 'cli' ? createForm.provider : null,
      repoRoot: repoRoot.value,
      workspaceDir: repoRoot.value,
      permissionMode: 'workspace-write',
      runSetup: createForm.runSetup,
    });
    const data = resultData(result);
    if (!data) {
      ElMessage.error('创建失败');
      return;
    }
    createOpen.value = false;
    ElMessage.success(data.created ? '任务已进入独立工作区执行' : '已返回现有任务');
    await load();
  } finally {
    saving.value = false;
  }
}

async function openDetail(cell: AgentWorkcellItem) {
  selected.value = cell;
  isolatedBrowser.value = readBrowserIsolation(cell.id);
  detailOpen.value = true;
  await loadDetail(cell.id);
}

async function loadDetail(id: string) {
  const result = await workcellsApi.detail(id);
  const data = resultData(result);
  if (!data) return;
  selected.value = data.workcell;
  isolatedBrowser.value = readBrowserIsolation(id);
  checkpoints.value = data.checkpoints || [];
}

function openWorktree(cell: AgentWorkcellItem) {
  if (!cell.worktreePath) return;
  applyBrowserPolicy(cell.id, readBrowserIsolation(cell.id));
  code.setProjectDir(cell.worktreePath);
  detailOpen.value = false;
}

function openMainProject() {
  previewBrowser.setBrowserPartition('persist:browser-view');
  if (repoRoot.value) code.setProjectDir(repoRoot.value);
}

function browserPolicyKey(id: string): string {
  return `yz:workcell:browser-isolated:${id}`;
}

function readBrowserIsolation(id: string): boolean {
  try { return localStorage.getItem(browserPolicyKey(id)) === '1'; } catch { return false; }
}

function applyBrowserPolicy(id: string, isolated: boolean): void {
  const safeId = String(id || 'workcell').replace(/[^A-Za-z0-9_-]/g, '_');
  previewBrowser.setBrowserPartition(isolated ? `persist:yz-workcell-${safeId}` : 'persist:browser-view');
}

function saveBrowserPolicy(): void {
  if (!selected.value) return;
  try { localStorage.setItem(browserPolicyKey(selected.value.id), isolatedBrowser.value ? '1' : '0'); }
  catch { /* ignore */ }
  if (samePath(code.projectDir, selected.value.worktreePath)) {
    applyBrowserPolicy(selected.value.id, isolatedBrowser.value);
  }
}

async function createCheckpoint() {
  if (!selected.value) return;
  acting.value = true;
  try {
    const result = await workcellsApi.checkpoint(selected.value.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('已保存当前工作区检查点');
    await loadDetail(selected.value.id);
    await load();
  } finally {
    acting.value = false;
  }
}

async function restoreCheckpoint(checkpoint: AgentWorkcellCheckpoint) {
  if (!selected.value) return;
  try {
    await ElMessageBox.confirm(
      '将把任务工作区恢复到该检查点。当前现场会先自动保存为保护检查点，主工作区不受影响。',
      '恢复检查点',
      { confirmButtonText: '恢复', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  acting.value = true;
  try {
    const result = await workcellsApi.restoreCheckpoint(selected.value.id, checkpoint.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    const data = resultData(result);
    ElMessage.success(data && 'queued' in data && data.queued
      ? '恢复任务已下发到运行节点'
      : '已恢复检查点，恢复前的现场也已保留');
    await loadDetail(selected.value.id);
    await load();
  } finally {
    acting.value = false;
  }
}

async function cancelSelected() {
  if (!selected.value?.agentJobId) return;
  acting.value = true;
  try {
    const result = await agentJobsApi.cancel(selected.value.agentJobId);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('已取消执行，工作区和现场仍保留');
    await loadDetail(selected.value.id);
    await load();
  } finally {
    acting.value = false;
  }
}

function openInTeamHub(cell: AgentWorkcellItem) {
  detailOpen.value = false;
  void router.push({ path: '/team', query: { tab: 'ai', job: cell.agentJobId || '' } });
}

function startPolling() {
  stopPolling();
  if (!props.active) return;
  pollTimer = setInterval(() => {
    if (!loading.value && props.active) void load();
  }, 4_000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

watch(() => code.projectDir, () => { void load(); });
watch(() => props.active, (active) => {
  if (active) {
    void load();
    startPolling();
  } else {
    stopPolling();
  }
});

onMounted(() => {
  if (props.active) {
    void load();
    startPolling();
  }
});
onBeforeUnmount(stopPolling);
</script>

<style scoped>
.awp {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  background: var(--glass-bg, rgba(255, 255, 255, 0.86));
  color: var(--color-text, #1a1a1a);
}
.awp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 8px 12px;
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
}
.awp-heading { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.awp-heading strong { font-size: 12px; font-weight: 650; }
.awp-heading span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--color-text-secondary, #777); }
.awp-head-actions { display: flex; align-items: center; gap: 5px; }
.awp-icon-btn,
.awp-primary,
.awp-text-btn,
.awp-danger-btn,
.awp-main-root {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 0;
  font: inherit;
  cursor: pointer;
}
.awp-icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: var(--color-text-secondary, #666);
  background: transparent;
}
.awp-icon-btn:hover:not(:disabled) { background: var(--glass-bg-hover, #efede7); color: var(--color-text, #111); }
.awp-primary {
  min-height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  background: var(--color-primary, #2563eb);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}
.awp-primary:disabled, .awp-text-btn:disabled, .awp-danger-btn:disabled, .awp-icon-btn:disabled { opacity: .5; cursor: default; }
.awp-main-root {
  margin: 8px 8px 0;
  min-height: 32px;
  justify-content: flex-start;
  padding: 0 9px;
  border-radius: 7px;
  background: var(--glass-bg-hover, #efede7);
  color: var(--color-text-secondary, #555);
  font-size: 11px;
}
.awp-list { flex: 1; min-height: 0; overflow-y: auto; padding: 6px; }
.awp-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 50px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.awp-item:hover, .awp-item.active { background: var(--glass-bg-hover, #efede7); }
.awp-item.active { box-shadow: inset 2px 0 0 var(--color-primary, #2563eb); }
.awp-state-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #8d8d8d; }
.awp-state-dot.is-running { background: #3b82f6; box-shadow: 0 0 0 3px rgba(59, 130, 246, .13); }
.awp-state-dot.is-attention { background: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, .14); }
.awp-state-dot.is-failed { background: #dc2626; }
.awp-state-dot.is-done { background: #16a34a; }
.awp-item-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.awp-item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
.awp-item-meta { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 10px; color: var(--color-text-secondary, #888); }
.awp-branch { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-left: 6px; border-left: 1px solid var(--glass-border, #ddd); }
.awp-change-count {
  flex: none;
  min-width: 21px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--color-primary, #2563eb) 12%, transparent);
  color: var(--color-primary, #2563eb);
  font-size: 10px;
  line-height: 18px;
  text-align: center;
}
.awp-empty {
  display: flex;
  min-height: 180px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 24px 18px;
  text-align: center;
  color: var(--color-text-secondary, #777);
}
.awp-empty.compact { min-height: 150px; }
.awp-empty strong { font-size: 12px; color: var(--color-text, #333); }
.awp-empty span { max-width: 210px; font-size: 11px; line-height: 1.55; }
.awp-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.awp-target-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 9px 10px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary, #2563eb) 7%, transparent);
  color: var(--color-text-secondary, #666);
  font-size: 12px;
  line-height: 1.5;
}
.awp-target-note svg { flex: none; margin-top: 2px; }
.awp-target-note code { color: var(--color-text, #222); }
.awp-setup-check { margin-top: 10px; height: auto; white-space: normal; }
.awp-detail { display: flex; flex-direction: column; gap: 18px; }
.awp-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.awp-detail-head h3 { margin: 0 0 7px; font-size: 17px; line-height: 1.35; }
.awp-detail-head p { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; color: var(--color-text-secondary, #777); font-size: 12px; }
.awp-facts { display: grid; gap: 1px; margin: 0; overflow: hidden; border: 1px solid var(--glass-border, #e2ded5); border-radius: 8px; background: var(--glass-border, #e2ded5); }
.awp-facts > div { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px; padding: 9px 10px; background: var(--glass-bg, #fff); }
.awp-facts dt { color: var(--color-text-secondary, #888); font-size: 11px; }
.awp-facts dd { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.awp-error { margin: 0; padding: 9px 10px; border-left: 3px solid #dc2626; background: rgba(220, 38, 38, .07); color: #b91c1c; font-size: 12px; line-height: 1.55; word-break: break-word; }
.awp-browser-policy { padding: 8px 10px; border: 1px solid var(--glass-border, #e2ded5); border-radius: 8px; }
.awp-browser-policy p { margin: 4px 0 0; color: var(--color-text-secondary, #777); font-size: 11px; line-height: 1.5; }
.awp-cleanup-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.awp-cleanup-rule { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.awp-cleanup-rule .awp-hint { flex: 1; }
.awp-cleanup-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--glass-border, #e2ded5); border-radius: 7px; }
.awp-cleanup-item > span { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.awp-cleanup-item strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.awp-cleanup-item small { color: var(--color-text-secondary, #777); font-size: 10px; }
.awp-section { display: flex; flex-direction: column; gap: 8px; }
.awp-section-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.awp-section-title h4 { margin: 0; font-size: 13px; }
.awp-section-title > span { color: var(--color-text-secondary, #888); font-size: 11px; }
.awp-text-btn { min-height: 28px; padding: 0 4px; background: transparent; color: var(--color-primary, #2563eb); font-size: 11px; }
.awp-danger-btn { min-height: 30px; padding: 0 9px; border-radius: 7px; background: rgba(220, 38, 38, .08); color: #b91c1c; font-size: 11px; }
.awp-file-list { display: flex; flex-wrap: wrap; gap: 5px; }
.awp-file-list code { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 6px; border-radius: 5px; background: var(--glass-bg-hover, #efede7); font-size: 10px; }
.awp-file-list span { align-self: center; color: var(--color-text-secondary, #888); font-size: 11px; }
.awp-hint { margin: 0; color: var(--color-text-secondary, #888); font-size: 11px; line-height: 1.55; }
.awp-checkpoints { display: flex; flex-direction: column; border: 1px solid var(--glass-border, #e2ded5); border-radius: 8px; overflow: hidden; }
.awp-checkpoint { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 8px 6px 10px; background: var(--glass-bg, #fff); }
.awp-checkpoint + .awp-checkpoint { border-top: 1px solid var(--glass-border, #e2ded5); }
.awp-checkpoint-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.awp-checkpoint-main strong { font-size: 11px; }
.awp-checkpoint-main small { color: var(--color-text-secondary, #888); font-size: 10px; }
.awp-checkpoint code { color: var(--color-text-secondary, #777); font-size: 10px; }
.awp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.spinning { animation: awp-spin .8s linear infinite; }
@keyframes awp-spin { to { transform: rotate(360deg); } }
@media (max-width: 700px) {
  .awp-form-grid { grid-template-columns: 1fr; gap: 0; }
  .awp-detail-head { flex-direction: column; }
  .awp-detail-head .awp-primary { width: 100%; min-height: 36px; }
}
</style>
