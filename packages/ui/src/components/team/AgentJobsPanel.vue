<template>
  <section class="ajp">
    <div class="ajp-toolbar">
      <div class="ajp-title">
        <h3>AI 执行台</h3>
        <span>持久化工作单与每次执行记录；人员任务板仍由人负责</span>
      </div>
      <div class="ajp-actions">
        <el-select v-model="statusFilter" size="small" placeholder="全部状态" style="width: 132px" @change="loadJobs">
          <el-option label="全部状态" value="" />
          <el-option label="排队中" value="queued" />
          <el-option label="执行中" value="running" />
          <el-option label="待验收" value="awaiting_review" />
          <el-option label="已完成" value="completed" />
          <el-option label="失败" value="failed" />
          <el-option label="已取消" value="canceled" />
        </el-select>
        <el-button :icon="Refresh" :loading="loading" size="small" @click="reload">刷新</el-button>
        <el-button type="primary" :icon="Plus" size="small" @click="openCreate">新建工作单</el-button>
      </div>
    </div>

    <div class="ajp-summary">
      <span><b>{{ counts.active }}</b> 执行中</span>
      <span><b>{{ counts.review }}</b> 待验收</span>
      <span><b>{{ counts.failed }}</b> 失败</span>
      <span><b>{{ counts.completed }}</b> 已采纳</span>
    </div>
    <div v-if="usageSummary?.windows?.length" class="ajp-usage">
      <span v-for="item in usageSummary.windows" :key="item.days">
        近 {{ item.days }} 天：{{ formatNumber(item.tokens) }} token · {{ item.calls }} 次 · ¥{{ item.costCny.toFixed(4) }}
        <template v-if="item.unpricedCalls"> · {{ item.unpricedCalls }} 次无结算价</template>
      </span>
    </div>

    <el-table v-loading="loading" :data="jobs" border size="small" class="ajp-table" @row-click="openDetail">
      <el-table-column label="工作单" min-width="250">
        <template #default="{ row }">
          <div class="ajp-job-title">
            <strong>{{ row.title }}</strong>
            <small v-if="row.sourceLabel">{{ row.sourceLabel }}</small>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="执行者" min-width="150">
        <template #default="{ row }">{{ agentName(row.assignee_id) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="112">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTag(row.status)">{{ statusLabel(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="执行方式" width="130">
        <template #default="{ row }">{{ runMode(row.latestRun) }}</template>
      </el-table-column>
      <el-table-column label="最近更新" width="170">
        <template #default="{ row }">{{ formatTime(row.updated_at) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="120">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="openDetail(row)">查看</el-button>
          <el-button
            v-if="row.status === 'queued' || row.status === 'running'"
            link
            type="danger"
            @click.stop="cancelJob(row)"
          >取消</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="createOpen" title="新建 AI 工作单" width="680px" append-to-body>
      <el-form label-position="top">
        <div class="ajp-form-grid">
          <el-form-item label="工作单名称">
            <el-input v-model="createForm.title" maxlength="120" placeholder="例如：修复登录超时" />
          </el-form-item>
          <el-form-item label="执行 Agent">
            <el-select v-model="createForm.agentId" filterable style="width: 100%" @change="loadSelectedBinding">
              <el-option v-for="a in agents" :key="a.id" :label="a.name" :value="a.id" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="目标与约束">
          <el-input
            v-model="createForm.instruction"
            type="textarea"
            :rows="5"
            placeholder="说明要做什么、不能改什么、完成后如何验证"
          />
        </el-form-item>
        <el-form-item label="验收标准（每行一条）">
          <el-input v-model="createForm.acceptanceText" type="textarea" :rows="3" />
        </el-form-item>
        <div class="ajp-form-grid">
          <el-form-item label="执行方式">
            <el-select v-model="createForm.executorKind" style="width: 100%">
              <el-option label="原生 Agent（言智主循环）" value="native" />
              <el-option label="外部 CLI Agent" value="cli" />
            </el-select>
          </el-form-item>
          <el-form-item label="权限">
            <el-select v-model="createForm.permissionMode" style="width: 100%">
              <el-option label="工作区可写" value="workspace-write" />
              <el-option label="只读" value="read-only" />
            </el-select>
          </el-form-item>
        </div>
        <template v-if="createForm.executorKind === 'cli'">
          <div class="ajp-form-grid">
            <el-form-item label="运行节点">
              <el-select v-model="createForm.runtimeNodeId" style="width: 100%">
                <el-option v-for="n in nodes" :key="n.id" :label="`${n.name}（${n.status}）`" :value="n.id" />
              </el-select>
            </el-form-item>
            <el-form-item label="CLI Provider">
              <el-select v-model="createForm.provider" style="width: 100%">
                <el-option label="Codex CLI" value="codex" />
                <el-option label="Claude Code" value="claude" />
                <el-option label="OpenCode" value="opencode" />
              </el-select>
            </el-form-item>
          </div>
          <el-form-item label="代码仓库（可选；填写后自动创建隔离 worktree）">
            <el-input v-model="createForm.repoRoot" placeholder="例如：C:\\work\\repo" />
          </el-form-item>
        </template>
        <div class="ajp-form-grid">
          <el-form-item label="并发上限">
            <el-input-number v-model="createForm.concurrencyLimit" :min="1" :max="16" />
          </el-form-item>
          <el-form-item label="模型（可选）">
            <el-input v-model="createForm.modelId" placeholder="留空使用 Agent 默认模型" />
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitCreate">创建并入队</el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="detailOpen" title="AI 执行详情" size="min(760px, 94vw)">
      <div v-if="detail" class="ajp-detail">
        <header class="ajp-detail-head">
          <div>
            <h3>{{ detail.job.title }}</h3>
            <p>
              <el-tag size="small" :type="statusTag(detail.job.status)">{{ statusLabel(detail.job.status) }}</el-tag>
              <span>{{ agentName(detail.job.assignee_id) }}</span>
              <span v-if="detail.job.error_summary" class="ajp-error">{{ detail.job.error_summary }}</span>
            </p>
          </div>
          <div class="ajp-detail-actions">
            <el-button
              v-if="detail.job.status === 'queued' || detail.job.status === 'running'"
              size="small"
              type="danger"
              plain
              @click="cancelCurrent"
            >取消执行</el-button>
            <el-button
              v-if="detail.job.status === 'awaiting_review'"
              size="small"
              type="success"
              @click="acceptCurrent"
            >采纳结果</el-button>
            <el-button
              v-if="detail.job.status === 'awaiting_review' || detail.job.status === 'failed'"
              size="small"
              @click="retryCurrent"
            >{{ detail.job.status === 'failed' ? '重试' : '重新执行' }}</el-button>
          </div>
        </header>

        <section class="ajp-detail-section">
          <h4>任务与边界</h4>
          <p class="ajp-pre">{{ detail.job.instruction }}</p>
          <div v-if="detail.job.acceptance.length" class="ajp-acceptance">
            <strong>验收标准</strong>
            <ul>
              <li v-for="item in detail.job.acceptance" :key="item">{{ item }}</li>
            </ul>
          </div>
        </section>

        <section class="ajp-detail-section">
          <div class="ajp-section-head">
            <h4>执行记录</h4>
            <el-select v-model="selectedRunId" size="small" style="width: 220px">
              <el-option
                v-for="run in detail.runs"
                :key="run.id"
                :label="`第 ${run.attempt} 次 · ${runStatusLabel(run.status)}`"
                :value="run.id"
              />
            </el-select>
          </div>
          <div v-if="selectedRun" class="ajp-run-meta">
            <span>执行器：{{ selectedRun.executor_kind === 'cli' ? (selectedRun.provider || 'CLI') : '原生 Agent' }}</span>
            <span v-if="selectedRun.workcell_id">隔离区：{{ selectedRun.workcell_id }}</span>
            <span v-if="selectedRun.started_at">耗时：{{ duration(selectedRun) }}</span>
          </div>
          <div v-if="selectedRun?.summary" class="ajp-run-summary">
            <strong>结果摘要</strong>
            <p class="ajp-pre">{{ selectedRun.summary }}</p>
          </div>
          <div v-if="selectedWorktree" class="ajp-worktree">
            <div class="ajp-worktree-head">
              <strong>隔离执行结果</strong>
              <span v-if="selectedWorktree.branch">分支：{{ selectedWorktree.branch }}</span>
            </div>
            <div v-if="selectedWorktree.changedFiles?.length" class="ajp-files">
              <code v-for="file in selectedWorktree.changedFiles.slice(0, 30)" :key="file">{{ file }}</code>
              <span v-if="selectedWorktree.changedFiles.length > 30">+{{ selectedWorktree.changedFiles.length - 30 }}</span>
            </div>
            <details v-if="selectedWorktree.diff" class="ajp-diff">
              <summary>查看 diff 摘要{{ selectedWorktree.diffTruncated ? '（已截断）' : '' }}</summary>
              <pre>{{ selectedWorktree.diff.slice(0, 30000) }}</pre>
            </details>
          </div>
          <div v-if="selectedRun?.events?.length" class="ajp-events">
            <div v-for="event in selectedRun.events.slice(-200)" :key="`${event.seq}:${event.kind}`" class="ajp-event">
              <span>#{{ event.seq }}</span>
              <b>{{ event.kind }}</b>
              <pre>{{ eventText(event) }}</pre>
            </div>
          </div>
          <el-empty v-else description="还没有执行事件" :image-size="60" />
        </section>

        <section v-if="detail.job.status === 'awaiting_review'" class="ajp-detail-section">
          <h4>验收与后续</h4>
          <el-input
            v-model="feedback"
            type="textarea"
            :rows="3"
            placeholder="如果结果不满意，写明要改什么"
          />
          <div class="ajp-inline-actions">
            <el-button size="small" :loading="acting" @click="requestChanges">打回继续修改</el-button>
            <el-button size="small" :loading="acting" @click="makeSkillDraft">沉淀为 Skill 草稿</el-button>
            <el-button size="small" :loading="acting" @click="openHumanTask">转成人员待办</el-button>
          </div>
          <el-checkbox v-if="detail.job.workcell_id" v-model="freshWorktree">
            在全新任务工作区从原基线重做
          </el-checkbox>
        </section>

        <section v-if="detail.job.status === 'completed'" class="ajp-detail-section">
          <h4>已完成后续</h4>
          <div class="ajp-inline-actions">
            <el-button size="small" :loading="acting" @click="makeSkillDraft">沉淀为 Skill 草稿</el-button>
            <el-button size="small" :loading="acting" @click="openHumanTask">转成人员待办</el-button>
          </div>
        </section>

        <section v-if="detail.job.status === 'queued' || detail.job.status === 'running'" class="ajp-detail-section">
          <h4>发给 AI</h4>
          <el-input
            v-model="liveMessage"
            type="textarea"
            :rows="2"
            placeholder="补充要求；原生 Agent 下一轮生效，外部 CLI 会排队到下一轮"
          />
          <div class="ajp-inline-actions">
            <el-button size="small" type="primary" :loading="acting" @click="sendMessage">发给 AI</el-button>
          </div>
        </section>
      </div>
    </el-drawer>

    <el-dialog v-model="humanTaskOpen" title="转成人员待办" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="看板项目">
          <el-select v-model="humanTaskForm.projectId" style="width: 100%">
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="待办标题">
          <el-input v-model="humanTaskForm.title" />
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="humanTaskForm.description" type="textarea" :rows="4" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="humanTaskOpen = false">取消</el-button>
        <el-button type="primary" :loading="acting" @click="submitHumanTask">创建草稿</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { api } from '../../api/client';
import { enterpriseApi, type RuntimeNode } from '../../api/enterprise';
import {
  agentJobsApi,
  type AgentJob,
  type AgentJobDetail,
  type AgentJobStatus,
  type AgentRun,
  type AgentJobUsageSummary,
} from '../../api/agent-jobs';
import { useAgentStore } from '../../stores/agent';
import type { BoardProject } from '../../stores/taskBoard';

const agentStore = useAgentStore();
const route = useRoute();
const loading = ref(false);
const saving = ref(false);
const acting = ref(false);
const jobs = ref<AgentJob[]>([]);
const usageSummary = ref<AgentJobUsageSummary | null>(null);
const nodes = ref<RuntimeNode[]>([]);
const projects = ref<BoardProject[]>([]);
const statusFilter = ref('');
const createOpen = ref(false);
const detailOpen = ref(false);
const humanTaskOpen = ref(false);
const detail = ref<AgentJobDetail | null>(null);
const selectedRunId = ref('');
const feedback = ref('');
const freshWorktree = ref(false);
const liveMessage = ref('');
let pollTimer: ReturnType<typeof setInterval> | null = null;

const createForm = reactive({
  title: '',
  instruction: '',
  acceptanceText: '',
  agentId: '',
  executorKind: 'native' as 'native' | 'cli',
  runtimeNodeId: '',
  provider: 'codex',
  modelId: '',
  repoRoot: '',
  permissionMode: 'workspace-write' as 'read-only' | 'workspace-write',
  concurrencyLimit: 1,
});
const humanTaskForm = reactive({ projectId: '', title: '', description: '' });

const agents = computed(() => agentStore.agents || []);
const counts = computed(() => ({
  active: jobs.value.filter((job) => job.status === 'running').length,
  review: jobs.value.filter((job) => job.status === 'awaiting_review').length,
  failed: jobs.value.filter((job) => job.status === 'failed').length,
  completed: jobs.value.filter((job) => job.status === 'completed').length,
}));
const selectedRun = computed<AgentRun | null>(() =>
  detail.value?.runs.find((run) => run.id === selectedRunId.value)
  || detail.value?.runs[detail.value.runs.length - 1]
  || null,
);
const selectedWorktree = computed<Record<string, any> | null>(() => {
  const result = selectedRun.value?.result as any;
  return result?.worktree && typeof result.worktree === 'object' ? result.worktree : null;
});

function unwrap<T>(result: { data: T } | { error: string }): T | null {
  return 'data' in result ? result.data : null;
}

function formatTime(value: number | null | undefined): string {
  if (!value) return '-';
  return new Date(value).toLocaleString();
}

function duration(run: AgentRun): string {
  const end = run.ended_at || Date.now();
  const start = run.started_at || run.created_at;
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分`;
}

function agentName(id: string): string {
  return agents.value.find((agent: any) => agent.id === id)?.name || id;
}

function statusLabel(status: AgentJobStatus): string {
  return {
    queued: '排队中',
    running: '执行中',
    awaiting_review: '待验收',
    completed: '已采纳',
    failed: '失败',
    canceled: '已取消',
  }[status] || status;
}

function statusTag(status: AgentJobStatus): 'primary' | 'success' | 'warning' | 'danger' | 'info' {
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
    running: '运行中',
    waiting_input: '等待人工输入',
    waiting_approval: '等待审批',
    verifying: '验证中',
    succeeded: '成功',
    failed: '失败',
    canceled: '已取消',
    interrupted: '已中断',
  }[status] || status;
}

function runMode(run?: AgentRun | null): string {
  if (!run) return '-';
  return run.executor_kind === 'cli' ? `${run.provider || 'CLI'} · ${run.model || '默认模型'}` : '原生 Agent';
}

function eventText(event: { payload: Record<string, unknown> }): string {
  const payload = event.payload || {};
  if (typeof payload.text === 'string') return payload.text.slice(0, 4000);
  if (payload.event) return JSON.stringify(payload.event, null, 2).slice(0, 4000);
  return JSON.stringify(payload, null, 2).slice(0, 4000);
}

function formatNumber(value: number): string {
  return Number(value || 0).toLocaleString();
}

async function loadJobs() {
  loading.value = true;
  try {
    const [result, usage] = await Promise.all([
      agentJobsApi.list(statusFilter.value),
      agentJobsApi.usageSummary(),
    ]);
    jobs.value = unwrap(result) || [];
    usageSummary.value = unwrap(usage);
  } catch {
    jobs.value = [];
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  try { await agentStore.ensureAgents(); } catch { /* 保持现有列表 */ }
  const [nodeResult, projectResult] = await Promise.all([
    enterpriseApi.myNodes(),
    api.get<BoardProject[]>('/task-board/projects'),
  ]);
  nodes.value = nodeResult || [];
  projects.value = unwrap(projectResult) || [];
}

async function reload() {
  await Promise.all([loadJobs(), loadOptions()]);
  if (detailOpen.value && detail.value?.job.id) await loadDetail(detail.value.job.id);
}

async function openDetail(job: AgentJob) {
  detailOpen.value = true;
  await loadDetail(job.id);
}

async function loadDetail(id: string) {
  const result = await agentJobsApi.detail(id);
  const next = unwrap(result);
  if (!next) return;
  detail.value = next;
  if (!next.runs.some((run) => run.id === selectedRunId.value)) {
    selectedRunId.value = next.runs[next.runs.length - 1]?.id || '';
  }
}

function resetCreateForm() {
  Object.assign(createForm, {
    title: '',
    instruction: '',
    acceptanceText: '',
    agentId: agents.value[0]?.id || '',
    executorKind: 'native',
    runtimeNodeId: nodes.value.find((node) => node.status === 'online')?.id || '',
    provider: 'codex',
    modelId: '',
    repoRoot: '',
    permissionMode: 'workspace-write',
    concurrencyLimit: 1,
  });
}

function openCreate() {
  resetCreateForm();
  void loadSelectedBinding();
  createOpen.value = true;
}

async function loadSelectedBinding() {
  if (!createForm.agentId) return;
  const result = await agentJobsApi.getBinding(createForm.agentId);
  const binding = unwrap(result);
  if (!binding) return;
  createForm.executorKind = binding.executor_kind || 'native';
  createForm.runtimeNodeId = binding.runtime_node_id || createForm.runtimeNodeId;
  createForm.provider = binding.provider || createForm.provider;
  createForm.modelId = binding.model || '';
  createForm.permissionMode = binding.permission_mode || 'workspace-write';
  createForm.concurrencyLimit = binding.concurrency_limit || 1;
}

async function submitCreate() {
  if (!createForm.title.trim() || !createForm.instruction.trim() || !createForm.agentId) {
    ElMessage.warning('请填写工作单名称、目标和执行 Agent');
    return;
  }
  if (createForm.executorKind === 'cli' && (!createForm.runtimeNodeId || !createForm.provider)) {
    ElMessage.warning('外部 CLI 需要选择运行节点和 Provider');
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
      modelId: createForm.modelId.trim() || null,
      repoRoot: createForm.repoRoot.trim() || null,
      permissionMode: createForm.permissionMode,
      concurrencyLimit: createForm.concurrencyLimit,
    });
    const data = unwrap(result);
    if (!data) {
      ElMessage.error('创建失败');
      return;
    }
    createOpen.value = false;
    ElMessage.success(data.created ? '工作单已入队' : '已返回现有工作单');
    await loadJobs();
    await openDetail(data.job);
  } finally {
    saving.value = false;
  }
}

async function cancelJob(job: AgentJob) {
  const result = await agentJobsApi.cancel(job.id);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  ElMessage.success('已取消');
  await loadJobs();
  if (detailOpen.value && detail.value?.job.id === job.id) await loadDetail(job.id);
}

async function cancelCurrent() {
  if (!detail.value) return;
  await cancelJob(detail.value.job);
}

async function acceptCurrent() {
  if (!detail.value) return;
  acting.value = true;
  try {
    const result = await agentJobsApi.accept(detail.value.job.id);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('已采纳结果；人员任务仍需按原流程完成');
    await loadDetail(detail.value.job.id);
    await loadJobs();
  } finally {
    acting.value = false;
  }
}

async function requestChanges() {
  if (!detail.value) return;
  if (!feedback.value.trim()) {
    ElMessage.warning('请填写需要修改的内容');
    return;
  }
  acting.value = true;
  try {
    const result = await agentJobsApi.requestChanges(
      detail.value.job.id,
      feedback.value.trim(),
      false,
      freshWorktree.value,
    );
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    feedback.value = '';
    freshWorktree.value = false;
    ElMessage.success('已创建新的执行尝试');
    await loadDetail(detail.value.job.id);
    await loadJobs();
  } finally {
    acting.value = false;
  }
}

async function retryCurrent() {
  if (!detail.value) return;
  acting.value = true;
  try {
    const result = await agentJobsApi.requestChanges(detail.value.job.id, '', true);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success('已重新入队');
    await loadDetail(detail.value.job.id);
    await loadJobs();
  } finally {
    acting.value = false;
  }
}

async function sendMessage() {
  if (!detail.value || !liveMessage.value.trim()) return;
  acting.value = true;
  try {
    const result = await agentJobsApi.sendMessage(detail.value.job.id, liveMessage.value.trim());
    const data = unwrap(result);
    if (!data) {
      ElMessage.error('发送失败');
      return;
    }
    liveMessage.value = '';
    ElMessage.success(data.mode === 'injected' ? '已发给当前执行' : '已排队，下一轮生效');
    await loadDetail(detail.value.job.id);
  } finally {
    acting.value = false;
  }
}

async function makeSkillDraft() {
  if (!detail.value) return;
  acting.value = true;
  try {
    const result = await agentJobsApi.createSkillDraft(detail.value.job.id);
    const data = unwrap(result);
    if (!data) {
      ElMessage.error('沉淀失败');
      return;
    }
    ElMessage.success(`已生成 Skill 草稿：${data.skillName}`);
  } finally {
    acting.value = false;
  }
}

function openHumanTask() {
  if (!detail.value) return;
  humanTaskForm.projectId = projects.value[0]?.id || '';
  humanTaskForm.title = `处理 AI 阻塞：${detail.value.job.title}`;
  humanTaskForm.description = detail.value.job.instruction;
  humanTaskOpen.value = true;
}

async function submitHumanTask() {
  if (!detail.value || !humanTaskForm.projectId) {
    ElMessage.warning('请选择看板项目');
    return;
  }
  acting.value = true;
  try {
    const result = await agentJobsApi.createHumanTask(detail.value.job.id, { ...humanTaskForm });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    humanTaskOpen.value = false;
    ElMessage.success('已创建人员待办草稿');
  } finally {
    acting.value = false;
  }
}

onMounted(() => {
  void (async () => {
    await reload();
    const jobId = String(route.query.job || '').trim();
    if (jobId) {
      detailOpen.value = true;
      await loadDetail(jobId);
    }
  })();
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void loadJobs();
      if (detailOpen.value && detail.value?.job.id) void loadDetail(detail.value.job.id);
    }
  }, 4000);
});

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
});
</script>

<style scoped>
.ajp { display: flex; flex-direction: column; gap: 12px; }
.ajp-toolbar, .ajp-section-head, .ajp-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.ajp-title h3 { margin: 0; font-size: 15px; }
.ajp-title span { display: block; margin-top: 4px; color: var(--color-text-secondary); font-size: 12px; }
.ajp-actions, .ajp-detail-actions, .ajp-inline-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.ajp-summary { display: grid; grid-template-columns: repeat(4, minmax(100px, 1fr)); gap: 8px; }
.ajp-summary span { padding: 9px 11px; border: 1px solid var(--color-border); border-radius: 7px; color: var(--color-text-secondary); font-size: 12px; background: var(--color-surface); }
.ajp-summary b { margin-right: 4px; color: var(--color-text); font-size: 16px; }
.ajp-usage { display: flex; flex-wrap: wrap; gap: 8px 16px; color: var(--color-text-secondary); font-size: 11px; }
.ajp-table { width: 100%; }
.ajp-job-title { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ajp-job-title strong, .ajp-job-title small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ajp-job-title small { color: var(--color-text-secondary); font-size: 11px; }
.ajp-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.ajp-detail { display: flex; flex-direction: column; gap: 16px; }
.ajp-detail-head h3 { margin: 0; font-size: 17px; }
.ajp-detail-head p { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; color: var(--color-text-secondary); font-size: 12px; }
.ajp-error { color: var(--el-color-danger); }
.ajp-detail-section { padding-top: 14px; border-top: 1px solid var(--color-border); }
.ajp-detail-section h4 { margin: 0 0 10px; font-size: 13px; }
.ajp-pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--color-text-secondary); font-size: 13px; line-height: 1.7; }
.ajp-acceptance { margin-top: 12px; padding: 10px 12px; border-radius: 7px; background: var(--color-surface-hover); font-size: 12px; }
.ajp-acceptance ul { margin: 6px 0 0; padding-left: 18px; }
.ajp-run-meta { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; color: var(--color-text-secondary); font-size: 11px; }
.ajp-run-summary { margin-bottom: 12px; padding: 10px 12px; border-left: 3px solid var(--color-primary); background: var(--color-surface-hover); }
.ajp-run-summary strong { display: block; margin-bottom: 5px; font-size: 12px; }
.ajp-worktree { margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-surface); }
.ajp-worktree-head { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; }
.ajp-worktree-head span { color: var(--color-text-secondary); }
.ajp-files { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
.ajp-files code { padding: 2px 6px; border-radius: 4px; background: var(--color-surface-hover); font-size: 10.5px; }
.ajp-diff { margin-top: 8px; }
.ajp-diff summary { cursor: pointer; color: var(--color-text-secondary); font-size: 12px; }
.ajp-diff pre { max-height: 280px; overflow: auto; margin: 8px 0 0; padding: 8px; border-radius: 6px; background: var(--color-bg); white-space: pre-wrap; overflow-wrap: anywhere; font-size: 10.5px; }
.ajp-events { display: flex; flex-direction: column; gap: 6px; max-height: 390px; overflow: auto; padding-right: 2px; }
.ajp-event { display: grid; grid-template-columns: 42px 128px minmax(0, 1fr); gap: 8px; padding: 8px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); font-size: 11px; }
.ajp-event > span { color: var(--color-text-tertiary); }
.ajp-event > b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ajp-event pre { margin: 0; max-height: 150px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10.5px; }
@media (max-width: 760px) {
  .ajp-toolbar, .ajp-detail-head { flex-direction: column; }
  .ajp-actions { width: 100%; }
  .ajp-summary, .ajp-form-grid { grid-template-columns: 1fr 1fr; }
  .ajp-event { grid-template-columns: 36px minmax(0, 1fr); }
  .ajp-event pre { grid-column: 1 / -1; }
}
</style>
