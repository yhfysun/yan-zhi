<!--
  多媒体工作室（2026-12-02 原 AI 导演工作台，2026-12-19 升格为多媒体工作室）

  一级模式是多媒体工作室；AI 导演是工作室里的专家智能体，负责短剧/漫剧的剧本拆解、分镜、
  镜头调度与审片建议；当代短剧制片台作为「短剧 / 漫剧」创作类型保留，剪辑模式独立保留。
  协作阶段由「形态」决定，**不是两套页面**：
   · review（历史 human，默认）：作品库 / 分镜 / 演播台居中，导演对话在右栏（可收起）
   · work  （历史 ai）         ：导演会话居中，工作区收到右栏

  沿用全仓统一的 lead 机制（stores/mode.ts 的 leadOf / setLead / chatPlacementOf），
  与 dev / wf / clip 完全同口径；切换只换排布，不新建会话、不清消息、不换工作目录。
  详见 tasks/3d-previz/design-director-dual-mode-2026-12-02.md
-->
<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, reactive, ref, type Component } from 'vue';
import { useRouter } from 'vue-router';
import { Clapperboard, Image as ImageIcon, Mic, Music, Sparkles, Users, Video } from 'lucide-vue-next';
import { api } from '../api/client';
import { useChat } from '../composables/chat/useChat';
import { leadOf, setLead, type LeadMode } from '../stores/mode';
import DramaProductionStudio from '../components/drama/DramaProductionStudio.vue';
import DirectorAssistantPanel from '../components/drama/DirectorAssistantPanel.vue';
import DirectorRunCanvas from '../components/drama/DirectorRunCanvas.vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import type { DirectorWorkbenchContext } from '../components/drama/directorMode';

// 视觉创作工作台按需加载：仅在多媒体工作室「视觉创作」页签使用，不进短剧首屏包。
const VisualCreationWorkbench = defineAsyncComponent(
  () => import('../components/visual/VisualCreationWorkbench.vue'),
);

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

type CreationTypeKey = 'drama' | 'script' | 'image' | 'audio' | 'video';
interface CreationTypeDef {
  key: CreationTypeKey;
  label: string;
  summary: string;
  icon: Component;
  placeholder: string;
  defaultGoal: string;
  suggestions: string[];
}

const creationTypes: CreationTypeDef[] = [
  {
    key: 'drama',
    label: '短剧 / 漫剧',
    summary: '作品库 · 剧本 · 分镜 · 3D 演播 · 逐镜生产',
    icon: Clapperboard,
    placeholder: '',
    defaultGoal: '',
    suggestions: [],
  },
  {
    key: 'script',
    label: '口播 / 解说',
    summary: '口播稿 · 解说词 · 分镜脚本',
    icon: Mic,
    placeholder: '例如：写一条 60 秒口播，先给钩子再讲三点',
    defaultGoal: '写一条可直接朗读的短视频口播稿',
    suggestions: [
      '写一条 60 秒口播，先给钩子再讲三点',
      '把这段材料改成口播解说稿，标出停顿和画面',
    ],
  },
  {
    key: 'image',
    label: '视觉创作',
    summary: '商品详情页 · 主图 · 海报 · 项目式创作',
    icon: ImageIcon,
    placeholder: '例如：做一张 3:4 新品海报，主体居中',
    defaultGoal: '生成一张符合主题的图片 / 海报并交付文件路径',
    suggestions: [
      '做一张 3:4 产品海报，主体居中，文字后补',
      '做一套 3 张同风格配图，先出一张定方向',
    ],
  },
  {
    key: 'audio',
    label: '音频 / 配音',
    summary: '配音 · 配乐 · 音频处理',
    icon: Music,
    placeholder: '例如：把这段文案配成 60 秒旁白，语气自然',
    defaultGoal: '把文案配成音频并交付文件路径',
    suggestions: [
      '先出一段 15 秒样音，选定音色后再批量合成',
      '为这段口播配一段轻快 BGM，并保留人声清晰',
    ],
  },
  {
    key: 'video',
    label: '视频 / 混剪',
    summary: '素材整理 · 混剪 · 成片交付',
    icon: Video,
    placeholder: '例如：把这几段素材剪成 45 秒竖屏成片',
    defaultGoal: '整理素材并产出视频混剪方案或成片',
    suggestions: [
      '按竖屏 9:16 做一版 45 秒混剪方案',
      '先列素材清单和剪辑节奏，再进入时间线',
    ],
  },
];

const activeCreationType = ref<CreationTypeKey>('drama');
/** 视觉创作默认进入项目式工作台，同时保留自由生成兜底；key 仍为 image，兼容历史会话。 */
const imageSubMode = ref<'project' | 'free'>('project');
const currentCreationType = computed<CreationTypeDef>(() =>
  creationTypes.find((item) => item.key === activeCreationType.value) || creationTypes[0],
);
const quickDrafts = reactive<Record<string, string>>({});
const quickStarting = ref(false);
const quickConversationTitle = ref('');
const mediaTeamRoles = ['多媒体制作人', 'AI 导演', '编剧 / 分镜', '视觉设计', '配音', '剪辑师', '发布'];

// 多媒体工作室形态（review 默认）；内部模式 key 保留 director 兼容历史会话与路由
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
      agentId: 'a_builtin_ai_director',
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

function buildQuickPrompt(type: CreationTypeDef, goal: string): string {
  const focus: Record<Exclude<CreationTypeKey, 'drama'>, string> = {
    script: '产出可直接朗读的口播 / 解说稿，标出画面、停顿和字幕建议；需要配音时再委派配音角色。',
    image: '先确认用途、画幅、风格和文字内容，调用可用的图像工具生成真实图片文件并给出路径，不要把调用成功当最终效果。',
    audio: '先确认音色、语速、时长和用途，先出样音再批量合成，交付真实音频路径与参数。',
    video: '先确认平台、画幅、时长和素材，整理素材并给出剪辑 / 混剪方案；需要精细时间线时说明进入独立剪辑模式。',
  };
  const typeFocus = type.key === 'drama' ? '' : focus[type.key];
  return `【多媒体工作室｜${type.label}】
目标：${goal}
请由多媒体制作人牵头推进：${typeFocus}

执行要求：
1. 先确认影响结果的关键约束，信息不足一次问清；
2. 团队分工：AI 导演负责分镜和镜头调度，必要时委派编剧、视觉、配音、剪辑和发布；
3. 批量或付费生成前先征得确认，不伪造生成、下载、渲染或发布结果；
4. 最终交付真实产物路径、已完成项和未完成项。`;
}

async function startQuickCreation(): Promise<void> {
  if (quickStarting.value) return;
  const type = currentCreationType.value;
  if (type.key === 'drama') return;
  const model = pickModel();
  if (!model) {
    note.value = '没有可用的对话模型，无法启动多媒体创作';
    return;
  }
  const goal = String(quickDrafts[type.key] || '').trim() || type.defaultGoal;
  quickStarting.value = true;
  try {
    const title = `多媒体工作室｜${type.label}｜${goal.slice(0, 16)}`;
    const convId = await chat.store.createConversation(title, {
      platformId: model.platformId,
      modelId: model.modelId,
      agentId: 'a_builtin_media_producer',
      taskType: 'multimedia',
      source: 'media-studio',
      sourceMeta: { scope: 'multimedia-quick', creationType: type.key, goal },
    });
    await chat.selectConv(convId);
    await nextTick();
    chat.input.value = buildQuickPrompt(type, goal);
    const running = chat.send();
    quickConversationTitle.value = title;
    note.value = `已交给多媒体制作人：${type.label}`;
    setLead('director', 'ai');
    void running.catch((error: unknown) => {
      note.value = `任务启动后失败：${error instanceof Error ? error.message : String(error)}`;
    });
  } catch (error) {
    note.value = error instanceof Error ? error.message : '启动多媒体创作失败';
  } finally {
    quickStarting.value = false;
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
    note.value = '先选择作品和当前镜头，再交给 AI 导演';
    return;
  }
  setLead('director', 'ai');
  note.value = `已交给 AI 导演继续：${directorContext.value.shotTitle}`;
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
    <header v-if="lead === 'human'" class="ms-topbar">
      <div class="ms-brand">
        <span class="ms-brand-mark"><Sparkles :size="14" /></span>
        <strong>多媒体工作室</strong>
        <span class="ms-brand-sub">短剧 · 口播 · 图片 · 音频 · 视频</span>
      </div>
      <nav class="ms-types" role="tablist" aria-label="创作类型">
        <button
          v-for="type in creationTypes"
          :key="type.key"
          type="button"
          role="tab"
          :aria-selected="activeCreationType === type.key"
          :class="{ 'is-active': activeCreationType === type.key }"
          @click="activeCreationType = type.key"
        >
          <component :is="type.icon" :size="14" />
          <span>{{ type.label }}</span>
        </button>
      </nav>
      <span class="ms-primary">
        <Users :size="13" />
        <span>主智能体</span>
        <strong>多媒体制作人</strong>
      </span>
    </header>

    <div class="dw-body">
      <!-- 形态切换只在应用顶栏；此处只负责当前创作类型的工作区。 -->
      <section class="dw-main">
        <div v-show="lead === 'human'" class="dw-studio-shell">
          <DramaProductionStudio
            v-show="activeCreationType === 'drama'"
            ref="studioRef"
            embedded
            :web-connectors="webConnectors"
            @close="router.push('/clip')"
            @start-production="startProduction"
            @open-production="openProduction"
            @context-change="onDirectorContext"
          />
          <section
            v-if="activeCreationType !== 'drama'"
            class="ms-quick"
            :class="{ 'is-visual-workbench': activeCreationType === 'image' && imageSubMode === 'project' }"
            :aria-label="`${currentCreationType.label}创作`"
          >
            <div v-if="activeCreationType === 'image'" class="ms-subtabs" role="tablist" aria-label="视觉创作模式">
              <button
                type="button"
                role="tab"
                :aria-selected="imageSubMode === 'project'"
                :class="{ 'is-active': imageSubMode === 'project' }"
                @click="imageSubMode = 'project'"
              >视觉项目</button>
              <button
                type="button"
                role="tab"
                :aria-selected="imageSubMode === 'free'"
                :class="{ 'is-active': imageSubMode === 'free' }"
                @click="imageSubMode = 'free'"
              >自由生成</button>
            </div>
            <VisualCreationWorkbench
              v-if="activeCreationType === 'image' && imageSubMode === 'project'"
            />
            <template v-else>
              <header class="ms-quick-head">
                <span class="ms-kicker">MULTIMEDIA STUDIO</span>
                <h1>{{ currentCreationType.label }}</h1>
                <p>{{ currentCreationType.summary }}</p>
                <div class="ms-team-chips" aria-label="协作团队">
                  <span v-for="role in mediaTeamRoles" :key="role">{{ role }}</span>
                </div>
              </header>
              <div class="ms-quick-compose">
                <label class="ms-quick-label" for="ms-quick-goal">描述这次要做的内容</label>
                <textarea
                  id="ms-quick-goal"
                  v-model="quickDrafts[activeCreationType]"
                  class="ms-quick-input"
                  rows="4"
                  :placeholder="currentCreationType.placeholder"
                />
                <div class="ms-quick-suggestions">
                  <button
                    v-for="suggestion in currentCreationType.suggestions"
                    :key="suggestion"
                    type="button"
                    @click="quickDrafts[activeCreationType] = suggestion"
                  >
                    {{ suggestion }}
                  </button>
                </div>
                <div class="ms-quick-actions">
                  <button type="button" class="ms-primary-btn" :disabled="quickStarting" @click="startQuickCreation">
                    <Sparkles :size="14" />
                    {{ quickStarting ? '正在启动…' : '交给制作人开始' }}
                  </button>
                  <button
                    v-if="activeCreationType === 'video'"
                    type="button"
                    class="ms-secondary-btn"
                    @click="router.push('/clip')"
                  >
                    <Clapperboard :size="14" />
                    进入剪辑模式
                  </button>
                </div>
              </div>
            </template>
          </section>
        </div>
        <DirectorRunCanvas
          v-if="lead === 'ai' && activeCreationType === 'drama'"
          :context="directorContext"
          :dispatching="dispatching"
          @takeover="takeOverDirection"
          @approve="approveDirectorRun"
          @select-shot="selectDirectorShot"
          @open-library="openDirectorLibrary"
        />
        <section
          v-else-if="lead === 'ai'"
          class="ms-quick-run"
          :aria-label="`${currentCreationType.label}创作会话`"
        >
          <header class="ms-quick-run-head">
            <div>
              <span class="ms-kicker">MULTIMEDIA STUDIO</span>
              <strong>{{ currentCreationType.label }}</strong>
              <small>{{ quickConversationTitle || '多媒体制作人正在推进' }}</small>
            </div>
            <div class="ms-quick-run-actions">
              <button
                v-if="activeCreationType === 'video'"
                type="button"
                class="ms-secondary-btn"
                @click="router.push('/clip')"
              >
                <Clapperboard :size="13" />
                剪辑模式
              </button>
              <button type="button" class="ms-secondary-btn" @click="setLead('director', 'human')">
                回到配置
              </button>
            </div>
          </header>
          <div class="ms-quick-chat">
            <ChatMessageList />
            <ChatInputArea hide-agent-bar />
          </div>
        </section>
      </section>

      <DirectorAssistantPanel
        v-if="lead === 'human' && activeCreationType === 'drama' && directorContext"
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
  --dw-chat-w: 328px;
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

.ms-topbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}
.ms-brand { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 0 1 auto; }
.ms-brand-mark {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}
.ms-brand strong { flex: none; color: var(--color-text); font-size: var(--font-size-base); font-weight: 650; white-space: nowrap; }
.ms-brand-sub {
  min-width: 0;
  padding-left: 8px;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ms-types {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin-left: 8px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  overflow-x: auto;
  scrollbar-width: none;
}
.ms-types::-webkit-scrollbar { display: none; }
.ms-types button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  padding: 0 9px;
  flex: none;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-size-xs);
  white-space: nowrap;
  cursor: pointer;
}
.ms-types button:hover { color: var(--color-text); background: var(--color-surface-hover); }
.ms-types button.is-active {
  background: var(--color-surface);
  color: var(--color-primary);
  font-weight: 600;
  box-shadow: var(--shadow-1);
}
.ms-primary {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}
.ms-primary strong { color: var(--color-text); font-size: var(--font-size-xs); font-weight: 600; }
.ms-kicker {
  display: block;
  color: var(--color-primary);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .08em;
}
.ms-quick {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 28px clamp(18px, 4vw, 48px);
  background: var(--surface-canvas);
}
.ms-quick.is-visual-workbench { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
.ms-quick.is-visual-workbench > *:last-child { flex: 1 1 auto; min-height: 0; }
.ms-subtabs {
  display: flex; gap: 6px; flex: 0 0 auto; padding: 8px 16px;
  border-bottom: 1px solid var(--color-border); background: var(--color-surface);
}
.ms-subtabs button {
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-surface-hover); color: var(--color-text);
  padding: 4px 12px; font-size: var(--font-size-sm); cursor: pointer;
}
.ms-subtabs button.is-active { border-color: var(--color-primary); color: var(--color-primary); }
.ms-quick-head { max-width: 860px; margin: 0 auto; }
.ms-quick-head h1 { margin: 6px 0 4px; color: var(--color-text); font-size: 22px; font-weight: 650; }
.ms-quick-head p { margin: 0; color: var(--color-text-secondary); font-size: var(--font-size-sm); }
.ms-team-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
.ms-team-chips span {
  padding: 3px 8px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}
.ms-quick-compose {
  max-width: 860px;
  margin: 22px auto 0;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}
.ms-quick-label { display: block; margin-bottom: 7px; color: var(--color-text); font-size: var(--font-size-sm); font-weight: 600; }
.ms-quick-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 110px;
  resize: vertical;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.55;
  outline: none;
}
.ms-quick-input:focus { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 14%, transparent); }
.ms-quick-suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.ms-quick-suggestions button {
  padding: 5px 9px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-size-xs);
  text-align: left;
  cursor: pointer;
}
.ms-quick-suggestions button:hover { border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border)); color: var(--color-text); }
.ms-quick-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.ms-primary-btn, .ms-secondary-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border-radius: 7px;
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}
.ms-primary-btn { border: 1px solid var(--color-primary); background: var(--color-primary); color: var(--viz-on-solid); }
.ms-primary-btn:disabled { opacity: .55; cursor: default; }
.ms-secondary-btn { border: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text); }
.ms-secondary-btn:hover { border-color: var(--color-primary); color: var(--color-primary); }
.ms-quick-run {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-canvas);
}
.ms-quick-run-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}
.ms-quick-run-head > div:first-child { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ms-quick-run-head strong { color: var(--color-text); font-size: var(--font-size-sm); }
.ms-quick-run-head small { overflow: hidden; color: var(--color-text-secondary); font-size: var(--font-size-xs); text-overflow: ellipsis; white-space: nowrap; }
.ms-quick-run-actions { display: flex; align-items: center; gap: 6px; flex: none; }
.ms-quick-chat {
  flex: 1 1 auto;
  width: 100%;
  max-width: 980px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin: 0 auto;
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
  .dw-page { --dw-chat-w: 304px; }
  .ms-topbar { flex-wrap: wrap; gap: 8px 12px; }
  .ms-primary { margin-left: 0; }
}

@media (max-width: 980px) {
  .ms-brand-sub { display: none; }
}

@media (max-width: 760px) {
  .ms-topbar { padding: 6px 12px; }
  .ms-types { order: 3; flex-basis: 100%; margin-left: 0; }
  .ms-quick { padding: 18px 14px; }
  .ms-quick-compose { padding: 12px; }
}
</style>
