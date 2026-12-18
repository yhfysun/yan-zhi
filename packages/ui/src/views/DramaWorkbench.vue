<!--
  AI 导演工作台（2026-12-02）

  设计对齐同类产品（即梦短剧工作室 / 小云雀 / 纳逗 Pro）：六道工序各占一个工位，
  右侧常驻 Agent 对话。协作阶段由「形态」决定，**不是两套页面**：
   · review（历史 human，默认）：作品库 / 分镜 / 演播台居中，导演对话在右栏（可收起）
   · work  （历史 ai）         ：导演会话居中，工作区收到右栏

  沿用全仓统一的 lead 机制（stores/mode.ts 的 leadOf / setLead / chatPlacementOf），
  与 dev / wf / clip 完全同口径；切换只换排布，不新建会话、不清消息、不换工作目录。
  详见 tasks/3d-previz/design-director-dual-mode-2026-12-02.md
-->
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api/client';
import { useChat } from '../composables/chat/useChat';
import { leadOf, setLead, type LeadMode } from '../stores/mode';
import DramaProductionStudio from '../components/drama/DramaProductionStudio.vue';
import DirectorAssistantPanel from '../components/drama/DirectorAssistantPanel.vue';
import DirectorRunCanvas from '../components/drama/DirectorRunCanvas.vue';
import type { DirectorWorkbenchContext } from '../components/drama/directorMode';

type StudioPayload = {
  projectId: string;
  episodeId: string;
  handoffId: string;
  retryShotId?: string;
  targetShotId?: string;
  title: string;
  episodeTitle: string;
  tier: string;
  estimatedCost: number;
  productionPack: string;
  previewPrompt: string;
  channel: 'agent' | 'web';
  webConnectorId?: string;
  webModelRowId?: string;
};

const router = useRouter();
const chat = useChat();
const dispatching = ref(false);
const note = ref('');
const directorContext = ref<DirectorWorkbenchContext | null>(null);
const studioRef = ref<{
  startProduction: (
    channel: 'agent' | 'web',
    options?: { retryShotId?: string; targetShotId?: string },
  ) => void;
  focusShot: (shotId: string) => void;
  backToLibrary: () => void;
} | null>(null);

// 导演模式主导方（human 默认）；模式 key 固定 director，不读 activeMode 避免路由切换瞬间抖动
const lead = computed<LeadMode>(() => leadOf('director'));

const webConnectors = computed(() => chat.platformStore.platforms
  .filter((platform) => platform.protocol === 'web-session')
  .map((platform) => ({
    id: platform.id,
    name: platform.name,
    models: (chat.platformStore.models || [])
      .filter((model: any) => model.platformId === platform.id && model.enabled)
      .map((model: any) => ({
        id: model.id,
        modelId: model.modelId,
        name: model.alias || model.modelId,
        type: model.type,
      })),
  }))
  // 只传真的有可用模型的连接器：制片台的连接器选择器假定 models 非空
  .filter((connector) => connector.models.length > 0));

function pickModel(): { platformId: string; modelId: string; id: string; label: string } | null {
  const models = (chat.chatModels.value || []) as any[];
  const model = models.find((m) => m.type === 'llm' && m.enabled) || models.find((m) => m.type === 'llm');
  if (!model) return null;
  return {
    platformId: model.platformId,
    modelId: model.modelId,
    id: model.id,
    label: model.alias || model.modelId || model.id,
  };
}

function buildPrompt(payload: StudioPayload, modelLabel: string): string {
  const budget = Math.max(0.1, Number(payload.estimatedCost) || 0.1);
  const shotLine = payload.targetShotId
    ? `本次是 3D 演播台触发的单镜视频任务，只处理镜头 ${payload.targetShotId}；读取其 renderReferences，若存在 still 则把 firstFrame 绝对路径传给 api_video_generate。不要生产其他镜头。\n`
    : (payload.retryShotId ? `本次是逐镜重试，只替换 ${payload.retryShotId} 的失败版本，其他镜头不得重做。\n` : '');
  return `【短剧制片台真实生产任务】
作品：${payload.title}（projectId=${payload.projectId}）
剧集：${payload.episodeTitle}（episodeId=${payload.episodeId}）
派发记录：${payload.handoffId}
制作档位：${payload.tier}，费用上限约 ¥${budget.toFixed(2)}
当前模型：${modelLabel}
${shotLine}
执行要求：
1. 先 drama_project { op:"get", projectId:"${payload.projectId}" } 读取同一份作品与生产包，优先修正阻塞项。
2. 每类媒体模型只盘点一次能力，自动路由；预算不足只缩范围，不降关键镜头画质。
3. 每完成一镜立即 drama_project { op:"record_output", ... } 回写真实产物；成片用 kind="final" 写回 clipProjectId。
4. 不得伪造生成成功、文件路径或模型输出；缺能力时给出具体配置位置与重试方式。

以下是已锁定的生产包：

${payload.productionPack}`;
}

async function startProduction(payload: StudioPayload): Promise<void> {
  if (dispatching.value) return;
  dispatching.value = true;
  try {
    const model = pickModel();
    if (!model) {
      note.value = '没有可用的对话模型，无法启动 AI 短剧导演';
      return;
    }
    const title = `短剧制片｜${payload.title}｜${payload.episodeTitle}`;
    const convId = await chat.store.createConversation(title, {
      platformId: model.platformId,
      modelId: model.modelId,
      agentId: 'a_builtin_clip_agent',
      taskType: 'short_drama',
      source: 'drama-studio',
      sourceMeta: {
        scope: 'drama-production',
        dramaProjectId: payload.projectId,
        dramaEpisodeId: payload.episodeId,
        ...(payload.retryShotId ? { dramaShotId: payload.retryShotId } : {}),
        ...(payload.targetShotId ? { dramaShotId: payload.targetShotId } : {}),
        dramaHandoffId: payload.handoffId,
      },
    });
    const queued = await api.post<{ job?: { jobId: string } }>(
      '/background-jobs/drama-production',
      {
        projectId: payload.projectId,
        conversationId: convId,
        episodeId: payload.episodeId,
        handoffId: payload.handoffId,
        title,
        budgetCny: payload.estimatedCost,
        modelLabel: model.label,
        channel: payload.channel,
        tier: payload.tier,
        ...(payload.retryShotId ? { retryShotId: payload.retryShotId } : {}),
        ...(payload.targetShotId ? { targetShotId: payload.targetShotId } : {}),
      },
    );
    if ('error' in queued || !queued.data?.job?.jobId) {
      throw new Error(('error' in queued && queued.error) || '制片队列创建失败');
    }
    // 入队成功后把生产包作为首条消息发进该会话（导演在会话里执行）
    await chat.selectConv(convId);
    await nextTick();
    chat.input.value = buildPrompt(payload, model.label);
    const running = chat.send();
    note.value = `已启动真实制片：${model.label}`;
    // 派发后切到工作形态，让用户直接看到导演在做事
    if (lead.value !== 'ai') setLead('director', 'ai');
    void running.catch((error: unknown) => {
      note.value = `制片任务启动后失败：${error instanceof Error ? error.message : String(error)}`;
    });
  } catch (error) {
    note.value = error instanceof Error ? error.message : '启动制片失败';
  } finally {
    dispatching.value = false;
  }
}

function openProduction(conversationId: string): void {
  if (!conversationId) return;
  void chat.selectConv(conversationId);
  setLead('director', 'ai');
}

function onDirectorContext(context: DirectorWorkbenchContext | null): void {
  directorContext.value = context;
}

function handoffToDirector(): void {
  if (!directorContext.value) {
    note.value = '先选择作品和当前镜头，再交给导演';
    return;
  }
  setLead('director', 'ai');
  note.value = `已交给导演继续：${directorContext.value.shotTitle}`;
}

function takeOverDirection(): void {
  setLead('director', 'human');
  note.value = directorContext.value
    ? `已接管 ${directorContext.value.shotTitle}，当前上下文保持不变`
    : '已切到审查形态';
}

function approveDirectorRun(): void {
  if (!directorContext.value) {
    note.value = '先选择作品和当前镜头';
    return;
  }
  if (!directorContext.value.proposalLocked) {
    note.value = '请先锁定制作配方，再启动逐镜生成';
    return;
  }
  studioRef.value?.startProduction('agent', {
    targetShotId: directorContext.value.shotId || undefined,
  });
}

function selectDirectorShot(shotId: string): void {
  studioRef.value?.focusShot(shotId);
}

function openDirectorLibrary(): void {
  setLead('director', 'human');
  void nextTick(() => studioRef.value?.backToLibrary());
}

// ★ 不要在 onMounted 里强制 activeMode = 'director'：路由已由 setMode + 插件路由提供，
//   重设会触发路由守卫再次导航 → 视图卸载重建 → 页面塌成空白（实测）。
</script>

<template>
  <div class="dw-page" :class="`is-lead-${lead}`">
    <div class="dw-body">
      <!-- 主区：human = 制片台工作区；ai = 导演会话。
           ★ 工作方式切换**只在应用顶栏**（WebTopBar 的 WorkspaceModeSwitch）有一处，
             页面内不再放任何重复控件 —— 2026-12-02 实测：页内再放一组会和顶栏那组
             同时出现，用户看到「上面切换没用、下面才有用」。 -->
      <section class="dw-main">
        <div v-show="lead === 'human'" class="dw-studio-shell">
          <DramaProductionStudio
            ref="studioRef"
            embedded
            :web-connectors="webConnectors"
            @close="router.push('/clip')"
            @start-production="startProduction"
            @open-production="openProduction"
            @context-change="onDirectorContext"
          />
        </div>
        <DirectorRunCanvas
          v-if="lead === 'ai'"
          :context="directorContext"
          :dispatching="dispatching"
          @takeover="takeOverDirection"
          @approve="approveDirectorRun"
          @select-shot="selectDirectorShot"
          @open-library="openDirectorLibrary"
        />
      </section>

      <DirectorAssistantPanel
        v-if="lead === 'human'"
        :context="directorContext"
        @handoff="handoffToDirector"
      />
    </div>

    <div v-if="note" class="dw-toast" role="status" @click="note = ''">{{ note }}</div>
  </div>
</template>

<style scoped>
/* ★ 不能 position:fixed + inset:0：那会盖住应用标题栏（模式切换/最小化/关闭），
   实测截图里整条顶栏与侧栏全被压成一片。导演台是普通路由视图，正常流式占满内容区即可。
   颜色/字号/圆角全部引用 tokens.css，零硬编码。 */
.dw-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  position: relative;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.dw-body {
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
  position: relative;
}

.dw-main {
  flex: 1 1 auto;
  min-width: 0;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dw-studio-shell {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dw-toast {
  position: absolute;
  left: 50%;
  bottom: var(--space-6);
  transform: translateX(-50%);
  z-index: var(--z-message);
  max-width: 80%;
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
  cursor: pointer;
}

@media (max-width: 1100px) {
  .dw-page { --dw-chat-w: 320px; }
}
</style>
