<template>
  <section class="tad">
    <div class="tad-row">
      <div class="tad-status">
        <span class="tad-label">AI 代办</span>
        <el-tag v-if="links?.marker" size="small" :type="markerType">{{ links.marker }}</el-tag>
        <span v-else-if="issue.status === 'in_progress'" class="tad-hint">可将已领取任务交给 AI 执行，结果回来仍由你验收</span>
        <span v-else class="tad-hint">任务领取后可交给 AI 代办</span>
      </div>
      <div class="tad-actions">
        <el-button
          v-if="links?.activeJob"
          size="small"
          @click="openAiExecution(links.activeJob.id)"
        >查看 AI 执行</el-button>
        <el-button
          v-else-if="issue.status === 'in_progress'"
          size="small"
          type="primary"
          :icon="MagicStick"
          @click="openDialog"
        >交给 AI</el-button>
      </div>
    </div>
    <div v-if="links?.activeJob" class="tad-active">
      <span>当前工作单：{{ links.activeJob.title }}</span>
      <span>负责人仍是你；AI 结果只回写评论与证据，不自动完成任务。</span>
      <div class="tad-feedback">
        <el-input
          v-model="feedback"
          size="small"
          placeholder="补充要求：会发给当前 AI；不支持的 CLI 会在下一轮生效"
          @keyup.enter="sendFeedback"
        />
        <el-button size="small" :loading="sending" @click="sendFeedback">发给 AI</el-button>
      </div>
    </div>

    <el-dialog v-model="dialogOpen" title="交给 AI 完成" width="620px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="执行 Agent">
          <el-select v-model="form.agentId" filterable style="width: 100%" @change="loadBinding">
            <el-option v-for="agent in agentOptions" :key="agent.id" :label="agent.name" :value="agent.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="执行方式">
          <el-radio-group v-model="form.executorKind">
            <el-radio-button value="native">原生 Agent</el-radio-button>
            <el-radio-button value="cli">外部 CLI</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <div v-if="form.executorKind === 'cli'" class="tad-grid">
          <el-form-item label="运行节点">
            <el-select v-model="form.runtimeNodeId" style="width: 100%">
              <el-option v-for="node in nodes" :key="node.id" :label="`${node.name}（${node.status}）`" :value="node.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="CLI Provider">
            <el-select v-model="form.provider" style="width: 100%">
              <el-option label="Codex CLI" value="codex" />
              <el-option label="Claude Code" value="claude" />
              <el-option label="OpenCode" value="opencode" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="补充要求（可选）">
          <el-input
            v-model="form.instruction"
            type="textarea"
            :rows="3"
            placeholder="例如：先复现问题，再修复并跑相关测试"
          />
        </el-form-item>
        <el-form-item label="验收标准（每行一条）">
          <el-input v-model="form.acceptanceText" type="textarea" :rows="3" />
        </el-form-item>
        <div class="tad-grid">
          <el-form-item label="权限">
            <el-select v-model="form.permissionMode" style="width: 100%">
              <el-option label="工作区可写" value="workspace-write" />
              <el-option label="只读" value="read-only" />
            </el-select>
          </el-form-item>
          <el-form-item label="并发上限">
            <el-input-number v-model="form.concurrencyLimit" :min="1" :max="16" />
          </el-form-item>
        </div>
        <el-form-item v-if="form.executorKind === 'cli'" label="代码仓库（可选）">
          <el-input v-model="form.repoRoot" placeholder="例如：C:\\work\\repo" />
        </el-form-item>
        <div class="tad-boundary">
          交给 AI 不会改变任务负责人与「处理中」状态；默认禁止 push、发布和生产操作。
        </div>
      </el-form>
      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="!form.agentId" @click="submit">交给 AI</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { MagicStick } from '@element-plus/icons-vue';
import { agentJobsApi, type IssueAiLinks, type AgentRuntimeBinding } from '../../api/agent-jobs';
import { enterpriseApi, type RuntimeNode } from '../../api/enterprise';
import { useAgentStore } from '../../stores/agent';
import type { BoardIssue } from '../../stores/taskBoard';

const props = defineProps<{ issue: BoardIssue }>();
const emit = defineEmits<{ updated: [] }>();

const router = useRouter();
const agentStore = useAgentStore();
const dialogOpen = ref(false);
const saving = ref(false);
const sending = ref(false);
const feedback = ref('');
const links = ref<IssueAiLinks | null>(null);
const nodes = ref<RuntimeNode[]>([]);
const binding = ref<AgentRuntimeBinding | null>(null);
let linkTimer: ReturnType<typeof setInterval> | null = null;
const form = reactive({
  agentId: '',
  executorKind: 'native' as 'native' | 'cli',
  runtimeNodeId: '',
  provider: 'codex',
  instruction: '',
  acceptanceText: '产出结果与证据，并回写本任务',
  permissionMode: 'workspace-write' as 'read-only' | 'workspace-write',
  concurrencyLimit: 1,
  repoRoot: '',
});

const agentOptions = computed(() =>
  (agentStore.agents || []).filter((agent: any) => agent.type !== 'workflow'),
);
const markerType = computed(() => {
  if (links.value?.marker === '执行失败') return 'danger';
  if (links.value?.marker === '待你验收' || links.value?.marker === '等待你处理') return 'warning';
  if (links.value?.marker === '已采纳') return 'success';
  return 'info';
});

async function loadLinks() {
  if (!props.issue?.id) return;
  const result = await agentJobsApi.issueLinks(props.issue.id);
  links.value = 'data' in result ? result.data : null;
}

async function openDialog() {
  await agentStore.ensureAgents().catch(() => {});
  const nodeResult = await enterpriseApi.myNodes();
  nodes.value = nodeResult || [];
  const firstAgent = agentOptions.value[0];
  form.agentId = firstAgent?.id || '';
  form.executorKind = 'native';
  form.runtimeNodeId = nodes.value.find((node) => node.status === 'online')?.id || nodes.value[0]?.id || '';
  form.provider = 'codex';
  form.instruction = '';
  form.acceptanceText = '产出结果与证据，并回写本任务';
  form.permissionMode = 'workspace-write';
  form.concurrencyLimit = 1;
  form.repoRoot = props.issue.workspacePath || '';
  await loadBinding();
  dialogOpen.value = true;
}

async function loadBinding() {
  if (!form.agentId) return;
  const result = await agentJobsApi.getBinding(form.agentId);
  binding.value = 'data' in result ? result.data : null;
  if (!binding.value) return;
  form.executorKind = binding.value.executor_kind || 'native';
  form.runtimeNodeId = binding.value.runtime_node_id || form.runtimeNodeId;
  form.provider = binding.value.provider || 'codex';
  form.permissionMode = binding.value.permission_mode || 'workspace-write';
  form.concurrencyLimit = binding.value.concurrency_limit || 1;
}

function openAiExecution(jobId: string) {
  void router.push({ path: '/team', query: { tab: 'ai', job: jobId } });
}

async function sendFeedback() {
  const job = links.value?.activeJob;
  const content = feedback.value.trim();
  if (!job || !content) return;
  sending.value = true;
  try {
    const result = await agentJobsApi.issueFeedback(props.issue.id, job.id, content);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    feedback.value = '';
    ElMessage.success(result.data.mode === 'injected' ? '已发给当前 AI 执行' : '已排队，下一轮 AI 生效');
    await loadLinks();
  } finally {
    sending.value = false;
  }
}

async function submit() {
  if (!form.agentId) return;
  if (form.executorKind === 'cli' && (!form.runtimeNodeId || !form.provider)) {
    ElMessage.warning('外部 CLI 需要选择运行节点和 Provider');
    return;
  }
  saving.value = true;
  try {
    const result = await agentJobsApi.delegateIssue(props.issue.id, {
      agentId: form.agentId,
      executorKind: form.executorKind,
      runtimeNodeId: form.executorKind === 'cli' ? form.runtimeNodeId : null,
      provider: form.executorKind === 'cli' ? form.provider : null,
      instruction: form.instruction.trim(),
      acceptance: form.acceptanceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      permissionMode: form.permissionMode,
      concurrencyLimit: form.concurrencyLimit,
      repoRoot: form.executorKind === 'cli' ? form.repoRoot.trim() || null : null,
      workspaceDir: props.issue.workspacePath || form.repoRoot.trim() || null,
    });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success(result.data.created ? '已交给 AI，可在团队工作台查看执行' : '已打开现有 AI 代办');
    dialogOpen.value = false;
    await loadLinks();
    emit('updated');
  } finally {
    saving.value = false;
  }
}

watch(
  () => [props.issue?.id, props.issue?.updatedAt],
  () => { void loadLinks(); },
);
onMounted(() => {
  void loadLinks();
  linkTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && props.issue?.status === 'in_progress') {
      void loadLinks();
    }
  }, 5000);
});
onUnmounted(() => {
  if (linkTimer) clearInterval(linkTimer);
});
</script>

<style scoped>
.tad { padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.tad-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.tad-status { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.tad-label { font-size: 12px; font-weight: 700; color: var(--color-text); }
.tad-hint, .tad-active { color: var(--color-text-secondary); font-size: 12px; }
.tad-active { display: flex; flex-direction: column; gap: 3px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--color-border); }
.tad-feedback { display: flex; gap: 8px; margin-top: 5px; }
.tad-feedback :deep(.el-input) { flex: 1; }
.tad-actions { display: flex; gap: 8px; flex: none; }
.tad-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tad-boundary { padding: 9px 10px; border-radius: 7px; background: var(--color-surface-hover); color: var(--color-text-secondary); font-size: 12px; line-height: 1.6; }
@media (max-width: 640px) {
  .tad-row { align-items: flex-start; flex-direction: column; }
  .tad-actions { width: 100%; }
  .tad-grid { grid-template-columns: 1fr; }
}
</style>
