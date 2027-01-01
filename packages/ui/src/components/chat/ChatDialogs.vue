<template>
  <el-dialog v-model="snapshotDialog" title="查看提示词" width="780px" class="snapshot-dialog">
    <el-tabs v-model="snapshotActiveTab" type="card">
      <el-tab-pane v-for="s in currentSnapshots" :key="s.id" :label="s.label" :name="s.id">
        <pre class="snapshot-body">{{ s.content }}</pre>
        <!-- 统计尾注（2026-10-20）：字符数 / token 估算 / 花费预估 + 一键复制 -->
        <div class="snapshot-meta">
          <span class="snapshot-meta-item">{{ s.chars.toLocaleString() }} 字符</span>
          <span class="snapshot-meta-sep">|</span>
          <span class="snapshot-meta-item">≈ {{ s.tokens.toLocaleString() }} tokens</span>
          <span class="snapshot-meta-sep">|</span>
          <span class="snapshot-meta-item">花费 {{ s.costLabel }}</span>
          <el-button size="small" text type="primary" class="snapshot-copy-btn" @click="copySnapshot(s)">
            <el-icon style="margin-right: 4px"><CopyDocument /></el-icon>复制
          </el-button>
        </div>
      </el-tab-pane>
    </el-tabs>
    <el-empty v-if="currentSnapshots.length === 0" description="没有找到提示词数据" :image-size="80" />
  </el-dialog>

  <AgentEditDialog v-model="showAgentEdit" :agent="editingAgent" @saved="onAgentSaved" @deleted="onAgentDeleted" />

  <WorkspaceDirDialog v-model="showWorkspaceDir" :current-path="hasWorkspaceDir ? workspaceDir : ''" @selected="onWorkspaceDirSelected" />

  <el-dialog

    v-model="platformConfigDialogVisible"
    :title="platformConfigEditId ? '编辑模型平台' : ''"
    :width="useWizard ? '880px' : '560px'"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    class="platform-config-dialog"
    @close="onPlatformConfigClose"
  >
    <ModelOnboardingWizard
      v-if="useWizard"
      mode="create"
      @saved="onWizardSaved"
      @open-free-center="onOpenFreeCenter"
    />
    <div class="cfg-mode-switch">
      <button type="button" class="cfg-link" @click="useWizard = !useWizard">
        {{ useWizard ? '手动填写完整表单 →' : '← 返回接入向导' }}
      </button>
    </div>
    <el-form v-show="!useWizard" label-width="96px" class="platform-config-form" autocomplete="off">
      <el-form-item label="平台名称">
        <el-input v-model="platformConfigForm.name" name="yz-platform-name" autocomplete="off" placeholder="如：OpenAI / DeepSeek" />
      </el-form-item>
      <el-form-item label="协议">
        <!-- 目录厂商平台（preset）：协议/API URL 是厂商文档常量，编辑态只读 -->
        <el-select v-model="platformConfigForm.protocol" :disabled="presetLocked">
          <el-option label="OpenAI" value="openai" />
          <el-option label="OpenAI Responses" value="openai-responses" />
          <el-option label="Anthropic" value="anthropic" />
          <el-option label="Google Gemini" value="gemini" />
          <el-option label="自定义" value="custom" />
        </el-select>
      </el-form-item>
      <el-form-item label="API URL">
        <el-input v-model="platformConfigForm.apiUrl" name="yz-platform-api-url" autocomplete="off" inputmode="url" :disabled="presetLocked" placeholder="https://api.openai.com" />
      </el-form-item>
      <el-form-item label="API Key">
        <el-input v-model="platformConfigForm.apiKey" type="password" show-password name="yz-platform-api-key" autocomplete="new-password" :placeholder="platformConfigEditId ? '留空则不修改' : 'sk-...'" />
      </el-form-item>
    </el-form>

    <!-- 测试连接 / 拉取模型：与「模型平台」页同一套口径（2026-10-18 用户实报「拉取模型的怎么没了」） -->
    <StatusActionBar v-if="!useWizard" :status="cfgStatus" :status-type="cfgStatusType">
      <el-button :loading="cfgTesting" :icon="Connection" @click="cfgTest">测试连接</el-button>
      <el-button v-if="platformConfigEditId" :loading="cfgSyncing" :icon="Download" @click="cfgSync">拉取远程模型</el-button>
    </StatusActionBar>

    <div v-if="!useWizard && !platformConfigEditId" class="cfg-auto-pull-tip">
      保存后会直接拉取远端模型列表，无需提前填写模型 ID。
    </div>

    <template #footer>
      <el-button @click="onPlatformConfigCancel">取消</el-button>
      <el-button v-if="!useWizard" type="primary" :loading="platformConfigSaving" @click="onPlatformConfigSubmit">{{ platformConfigEditId ? '保存' : '保存并拉取模型' }}</el-button>
    </template>
  </el-dialog>

  <DistillDialog v-model:visible="showDistill" :messages="distillMessages" />
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Connection, Download, CopyDocument } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useChat } from '../../composables/chat/useChat';
import { useChatStore, usePlatformStore } from '../../stores';
import ModelOnboardingWizard from '../model-onboarding/ModelOnboardingWizard.vue';
import StatusActionBar from '../common/StatusActionBar.vue';
import AgentEditDialog from '../AgentEditDialog.vue';
import WorkspaceDirDialog from '../WorkspaceDirDialog.vue';
import DistillDialog from '../DistillDialog.vue';

const {
  snapshotDialog, snapshotActiveTab, currentSnapshots, showAgentEdit, editingAgent, onAgentSaved,
  onAgentDeleted, showWorkspaceDir, workspaceDir, hasWorkspaceDir, onWorkspaceDirSelected,
  store, platformConfigDialogVisible, platformConfigEditId, platformConfigForm, platformConfigSaving,
  onPlatformConfigCancel, onPlatformConfigSubmit, onPlatformConfigClose, showDistill, distillMessages,
} = useChat();

const platformStore = usePlatformStore();
const chatStore = useChatStore();
const router = useRouter();
// 主动点「配置模型」也先给分步向导；编辑存量平台保留直接表单
const useWizard = ref(!platformConfigEditId.value);
watch(platformConfigDialogVisible, (open) => {
  if (open) useWizard.value = !platformConfigEditId.value;
});
function onWizardSaved(payload: { platformId: string; modelId?: string }) {
  if (chatStore.pendingPlatformConfig) {
    chatStore.submitPlatformConfig({
      cancelled: false, platformId: payload.platformId, modelId: payload.modelId,
      message: '已通过接入向导完成模型配置',
    });
  }
  onPlatformConfigCancel();
}
function onOpenFreeCenter() {
  onPlatformConfigCancel();
  void router.push('/free-token-center');
}

/** 复制当前快照正文（2026-10-20）：clipboard API 不可用（非 https/权限）时回退 execCommand */
async function copySnapshot(s: { content: string }) {
  try {
    await navigator.clipboard.writeText(s.content);
    ElMessage.success('已复制到剪贴板');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = s.content;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); ElMessage.success('已复制到剪贴板'); } catch { ElMessage.error('复制失败，请手动选择文本'); }
    ta.remove();
  }
}

// ── 测试连接 / 拉取模型（口径与 Models.vue 同源：store.testPlatformConfig / fetchModelsPreview / fetchRemoteModels） ──
/** 编辑目录厂商平台（preset）：协议/API URL 只读（厂商文档常量，服务端同样拦截） */
const presetLocked = computed(() => {
  const p = platformStore.platforms.find((x) => x.id === platformConfigEditId.value);
  return !!p?.isBuiltin && !!p?.presetKey;
});

const cfgTesting = ref(false);
const cfgStatus = ref('');
const cfgStatusType = ref<'ok' | 'err'>('ok');
const cfgSyncing = ref(false);

async function cfgTest() {
  const f = platformConfigForm.value;
  if (!f.apiUrl.trim()) { ElMessage.warning('请先填写 API URL'); return; }
  cfgTesting.value = true;
  cfgStatus.value = '';
  try {
    // 编辑态无明文 Key：带 platformId 让后端回退 Token 池轮换（与 Models.vue 同口径）
    const r = await platformStore.testPlatformConfig({
      apiUrl: f.apiUrl.trim(), apiKey: f.apiKey.trim(), protocol: f.protocol,
      platformId: platformConfigEditId.value || undefined,
    });
    cfgStatus.value = r.ok ? `${r.msg}（${r.durationMs}ms）` : r.msg;
    cfgStatusType.value = r.ok ? 'ok' : 'err';
    if (r.ok) ElMessage.success(r.msg); else ElMessage.error(r.msg);
  } finally {
    cfgTesting.value = false;
  }
}

/** 编辑态：全量同步远程模型（fetchRemoteModels 去重安全：同名启用、新增入库、多余隐藏） */
async function cfgSync() {
  const id = platformConfigEditId.value;
  if (!id) return;
  cfgSyncing.value = true;
  cfgStatus.value = '';
  try {
    const ids = await platformStore.fetchRemoteModels(id);
    cfgStatus.value = `已同步 ${ids.length} 个远程模型`;
    cfgStatusType.value = 'ok';
    ElMessage.success(`已同步 ${ids.length} 个远程模型`);
  } catch (e: any) {
    cfgStatus.value = '拉取失败: ' + (e?.message || e);
    cfgStatusType.value = 'err';
    ElMessage.error('拉取失败: ' + (e?.message || e));
  } finally {
    cfgSyncing.value = false;
  }
}
</script>

<style scoped>
.cfg-mode-switch { display: flex; justify-content: flex-end; margin: 8px 0 4px; }
.cfg-link { border: 0; background: none; padding: 0; font-size: 12px; color: var(--el-color-primary, #3b5bdb); cursor: pointer; }
.cfg-link:hover { text-decoration: underline; }
.cfg-auto-pull-tip {
  margin-top: 4px;
  color: var(--el-text-color-secondary, #909399);
  font-size: 12px;
  line-height: 1.5;
}

/* ===== 快照统计尾注（2026-10-20）：字符数 / token / 花费 + 复制 ===== */
.snapshot-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px 2px;
  border-top: 1px solid var(--color-border-light, #e2e8f0);
  margin-top: 8px;
  color: var(--el-text-color-secondary, #909399);
  font-size: 12px;
  line-height: 18px;
}
.snapshot-meta-item { white-space: nowrap; }
.snapshot-meta-sep { opacity: 0.5; }
.snapshot-copy-btn { margin-left: auto; }
</style>
