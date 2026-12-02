<template>
  <div class="game-studio-page" :class="`is-lead-${lead}`">
    <!-- hero 只在人工模式显示：AI 模式要让位给对话，标题不需要占一屏 -->
    <header v-if="lead === 'human'" class="gs-hero">
      <div class="gs-heading">
        <span class="gs-eyebrow"><el-icon :size="14"><VideoPlay /></el-icon>游戏工作室</span>
        <h2>制作自己的游戏</h2>
        <p>从空白工程开始：创建可运行的 Canvas 2D 最小工程，编辑源码、真实预览，再逐步开放校验与发布。工程、版本和产物都保存在本机工作区。</p>
      </div>
    </header>

    <!-- ===== AI 模式：左「工程清单」+ 右「游戏制作人对话」，对话是主视觉 ===== -->
    <div v-if="lead === 'ai'" class="gs-ai-layout">
      <main class="gs-ai-chat">
        <div class="gs-ai-chat-head">
          <el-icon :size="14"><Monitor /></el-icon>
          <span class="gs-ai-chat-title">{{ convTitle }}</span>
          <span class="gs-ai-chat-hint">描述你想做的游戏，我来建工程、改代码、跑校验</span>
        </div>
        <div class="gs-ai-chat-msgs"><ChatMessageList /></div>
        <ChatInputArea />
      </main>

      <aside class="gs-ai-side" aria-label="工程清单">
        <div class="gs-ai-side-head">
          <strong>我的工程</strong>
          <el-button text size="small" :loading="loading" @click="refresh">
            <el-icon><Refresh /></el-icon>
          </el-button>
        </div>
        <div v-if="!projects.length" class="gs-ai-side-empty">
          还没有工程，直接在左侧对我说你想要的游戏
        </div>
        <button
          v-for="p in projects"
          :key="p.id"
          type="button"
          class="gs-ai-proj"
          :title="p.title"
          @click="openEditor(p)"
        >
          <span class="gs-ai-proj-title">{{ p.title }}</span>
          <span class="gs-ai-proj-meta">{{ p.orientation === 'portrait' ? '9:16' : '16:9' }} · rev {{ p.currentRevision }}</span>
        </button>
      </aside>
    </div>

    <!-- ===== 人工模式：工程库（新建 + 模板 + 我的工程）+ 能力说明 ===== -->
    <div v-else class="gs-layout">
      <main class="gs-main">
        <section class="gs-section">
          <div class="gs-section-head">
            <div>
              <h3>新建工程</h3>
              <p>创建后即可预览运行的最小 Canvas 2D 工程（占位玩法 + 设计文档脚手架）。</p>
            </div>
          </div>
          <form class="gs-create" @submit.prevent="createProject">
            <el-input
              v-model="newTitle"
              maxlength="60"
              show-word-limit
              placeholder="工程名称，例如：灯笼跳跃"
              :disabled="creating"
            />
            <el-radio-group v-model="newOrientation" :disabled="creating">
              <el-radio-button value="landscape">横屏 16:9</el-radio-button>
              <el-radio-button value="portrait">竖屏 9:16</el-radio-button>
            </el-radio-group>
            <el-button type="primary" native-type="submit" :loading="creating">创建工程</el-button>
          </form>
        </section>

        <section class="gs-section">
          <div class="gs-section-head">
            <div>
              <h3>从模板开始</h3>
              <p>可玩模板均含完整来源与许可记录（Apache-2.0 合规移植）；Remix 会复制成独立工程，原模板不变。</p>
            </div>
            <span v-if="templates.length" class="gs-count">{{ templates.length }} 个模板</span>
          </div>
          <div v-if="!templates.length" class="gs-state gs-empty">
            <el-icon :size="24"><Files /></el-icon>
            <strong>模板库为空</strong>
            <span>运行模板移植脚本或通过安装接口导入模板包。</span>
          </div>
          <div v-else class="gs-template-grid">
            <article v-for="tpl in templates" :key="tpl.id" class="gs-template-card">
              <div class="gs-template-head">
                <strong>{{ tpl.title }}</strong>
                <span class="gs-badge" :class="{ 'is-portrait': tpl.orientation === 'portrait' }">
                  {{ tpl.orientation === 'portrait' ? '9:16' : '16:9' }}
                </span>
              </div>
              <p class="gs-template-desc">{{ tpl.description || '暂无简介' }}</p>
              <div class="gs-template-foot">
                <span class="gs-template-meta">{{ tpl.runtime === 'three3d' ? '3D' : 'Canvas 2D' }} · {{ tpl.provenance?.license || '未标注' }}</span>
                <el-button size="small" type="primary" :loading="remixingId === tpl.id" @click="remixTemplate(tpl)">Remix 创建</el-button>
              </div>
            </article>
          </div>
        </section>

        <section class="gs-section">
          <div class="gs-section-head">
            <div>
              <h3>我的工程</h3>
              <p>数据来自本机游戏工作室工作区，重启后仍在。</p>
            </div>
            <el-button text :loading="loading" @click="refresh">
              <el-icon><Refresh /></el-icon>刷新
            </el-button>
          </div>

          <div v-if="loadError" class="gs-state gs-state-error" role="alert">
            <el-icon :size="22"><WarningFilled /></el-icon>
            <strong>读取工程失败</strong>
            <span>{{ loadError }}</span>
            <el-button size="small" @click="refresh">重试</el-button>
          </div>

          <div v-else-if="loading && !projects.length" class="gs-state" role="status">
            <el-icon :size="22" class="is-spin"><Loading /></el-icon>
            <span>正在读取工程…</span>
          </div>

          <div v-else-if="!projects.length" class="gs-state gs-empty">
            <el-icon :size="24"><FolderOpened /></el-icon>
            <strong>还没有游戏工程</strong>
            <span>在上方输入名称，创建第一个可运行版本。</span>
          </div>

          <div v-else class="gs-project-list">
            <article v-for="project in projects" :key="project.id" class="gs-project">
              <div class="gs-project-cover" aria-hidden="true">
                <el-icon :size="22"><Film /></el-icon>
              </div>
              <div class="gs-project-copy">
                <strong>{{ project.title }}</strong>
                <span>{{ statusLabel(project.status) }} · {{ project.runtime === 'canvas2d' ? 'Canvas 2D' : project.runtime }} · {{ project.orientation === 'portrait' ? '竖屏 9:16' : '横屏 16:9' }} · rev {{ project.currentRevision }}</span>
                <span class="gs-project-time">更新于 {{ formatTime(project.updatedAt) }}</span>
              </div>
              <div class="gs-project-actions">
                <el-button size="small" type="primary" @click="openEditor(project)">继续制作</el-button>
                <el-button size="small" :loading="previewingId === project.id" @click="openPreview(project)">预览运行</el-button>
                <el-button size="small" @click="confirmDelete(project)">删除</el-button>
              </div>
            </article>
          </div>
        </section>

        <section class="gs-section">
          <div class="gs-section-head">
            <div>
              <h3>本地游戏库</h3>
              <p>通过质量门槛并导出的构建（含工程、来源与许可记录）。</p>
            </div>
            <span v-if="publications.length" class="gs-count">{{ publications.length }} 个发布</span>
          </div>
          <div v-if="!publications.length" class="gs-state gs-empty">
            <el-icon :size="24"><Box /></el-icon>
            <strong>还没有发布记录</strong>
            <span>在编辑器的"质量与证据"面板导出 ZIP 后，发布记录会出现在这里。</span>
          </div>
          <div v-else class="gs-project-list">
            <article v-for="pub in publications" :key="pub.id" class="gs-project">
              <div class="gs-project-cover" aria-hidden="true">
                <el-icon :size="22"><Box /></el-icon>
              </div>
              <div class="gs-project-copy">
                <strong>{{ pub.projectTitle }}</strong>
                <span>{{ pub.status === 'published' ? '已发布' : pub.status }} · {{ pub.target === 'local-zip' ? '独立 ZIP 包' : pub.target }} · rev {{ pub.revision }}</span>
                <span class="gs-project-time">{{ formatTime(pub.createdAt) }}</span>
              </div>
            </article>
          </div>
        </section>

        <section class="gs-production">
          <div class="gs-production-head">
            <h3>生产闭环</h3>
            <span>每一次结果都来自真实工程和真实产物</span>
          </div>
          <ol class="gs-pipeline">
            <li class="is-active"><b>01</b><span>创建</span></li>
            <li class="is-active"><b>02</b><span>源码编辑</span></li>
            <li class="is-active"><b>03</b><span>真实预览</span></li>
            <li><b>04</b><span>validate</span></li>
            <li><b>05</b><span>simulate / playtest</span></li>
            <li><b>06</b><span>封面 / 预告片</span></li>
            <li><b>07</b><span>本地发布</span></li>
          </ol>
        </section>
      </main>

      <!-- 右栏：能力与边界说明（人工模式专用；AI 模式的对话在主区） -->
      <aside class="gs-side">
        <section class="gs-side-card">
          <div class="gs-side-title">
            <el-icon><Monitor /></el-icon>
            <strong>预览运行器</strong>
          </div>
          <div class="gs-capability">
            <span>本机预览服务</span>
            <em :class="{ ok: previewStatus.running }">{{ previewStatus.running ? '运行中' : '按需启动' }}</em>
          </div>
          <div class="gs-capability">
            <span>隔离 origin</span>
            <em class="ok">游戏与宿主互不可见</em>
          </div>
          <div class="gs-capability">
            <span>控制台错误回传</span>
            <em class="ok">预览窗自动上报</em>
          </div>
          <div class="gs-capability">
            <span>校验 / 仿真 / 发布</span>
            <em>按阶段开放</em>
          </div>
        </section>

        <section class="gs-side-card gs-boundary">
          <div class="gs-side-title">
            <el-icon><InfoFilled /></el-icon>
            <strong>和 AI 代玩有什么区别？</strong>
          </div>
          <p><b>游戏工作室</b>制作、修改和测试自己的游戏工程，产出源码、封面、预告片和发布包。</p>
          <p><b>AI 代玩</b>在顶栏游戏窗里操作你打开的现成网页游戏，不创建工程，也不修改源码。</p>
          <el-button size="small" @click="openAiPlay">
            <el-icon><Gamepad2 /></el-icon>打开 AI 代玩
          </el-button>
        </section>
      </aside>
    </div>

    <GameProjectEditor
      v-if="editingProject"
      :project="editingProject"
      :on-close="closeEditor"
      :on-project-updated="onEditorRevision"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Box,
  Files,
  Film,
  FolderOpened,
  InfoFilled,
  Loading,
  Monitor,
  Refresh,
  VideoPlay,
  WarningFilled,
} from '@element-plus/icons-vue';
import { Gamepad2 } from 'lucide-vue-next';
import { api } from '../api/client';
import GameProjectEditor from './GameProjectEditor.vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import { activeMode, leadOf } from '../stores/mode';
import { useChatStore } from '../stores/chat';
import { useAgentStore } from '../stores/agent';

// 与 apps/server/src/plugins/game-studio/seed.ts 的 GAME_DESIGNER_AGENT_ID 同源
const GAME_DESIGNER_AGENT_ID = 'a_builtin_game_designer';

// 主导方：human = 现在这套「工程库 + 能力说明」布局；ai = 「对话主视觉 + 工程清单」。
// 与 dev/ops/clip 一致（顶栏 WorkspaceModeSwitch 切的就是这个状态位），
// 之前 game-studio 只写不读，切过去画面毫无变化。
const lead = computed(() => leadOf(activeMode.value));
const chatStore = useChatStore();
const agentStore = useAgentStore();
const convTitle = computed(
  () => chatStore.conversations.find((c) => c.id === chatStore.currentConvId)?.title || '游戏制作人',
);

// AI 模式下对话默认用游戏制作人：切进来时如果选中的是别的场景智能体（如短剧导演），改回来。
// 只在「智能体已加载」时改，不持久化，避免污染其他模式的选择。
watch(
  () => lead.value,
  (v) => {
    if (v !== 'ai') return;
    if (agentStore.agents.some((a) => a.id === GAME_DESIGNER_AGENT_ID)) {
      agentStore.selectedId = GAME_DESIGNER_AGENT_ID;
    }
  },
  { immediate: true },
);

interface GameProjectSummary {
  id: string;
  title: string;
  runtime: string;
  orientation: 'landscape' | 'portrait';
  status: string;
  currentRevision: number;
  createdAt: number;
  updatedAt: number;
}

interface GamePublicationSummary {
  id: string;
  projectId: string;
  revision: number;
  buildId: string;
  target: string;
  status: string;
  createdAt: number;
  projectTitle: string;
  projectRuntime: string;
}

interface GameTemplateSummary {
  id: string;
  title: string;
  description: string;
  runtime: string;
  orientation: 'landscape' | 'portrait';
  provenance?: { source: string; license: string; author: string };
}

interface PreviewStatus {
  running: boolean;
  port?: number;
  origin?: string;
}

const router = useRouter();
const loading = ref(false);
const creating = ref(false);
const loadError = ref('');
const projects = ref<GameProjectSummary[]>([]);
const templates = ref<GameTemplateSummary[]>([]);
const publications = ref<GamePublicationSummary[]>([]);
const remixingId = ref('');
const previewStatus = ref<PreviewStatus>({ running: false });
const newTitle = ref('');
const newOrientation = ref<'landscape' | 'portrait'>('landscape');
const previewingId = ref('');
const editingProject = ref<GameProjectSummary | null>(null);

const canCreate = computed(() => newTitle.value.trim().length > 0 && !creating.value);

function openEditor(project: GameProjectSummary): void {
  editingProject.value = project;
}

function closeEditor(): void {
  editingProject.value = null;
  void refresh();
}

function onEditorRevision(revision: number): void {
  if (editingProject.value) editingProject.value.currentRevision = revision;
}

function apiError(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const row = result as { error?: { message?: string }; data?: { error?: { message?: string }; message?: string } };
  return String(row.data?.error?.message || row.data?.message || row.error?.message || '');
}

async function refresh(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const [projectResult, previewResult, templateResult, pubResult] = await Promise.all([
      api.get<{ projects: GameProjectSummary[] }>('/plugin/game-studio/projects'),
      api.get<PreviewStatus>('/plugin/game-studio/preview/status'),
      api.get<{ templates: GameTemplateSummary[] }>('/plugin/game-studio/templates'),
      api.get<{ publications: GamePublicationSummary[] }>('/plugin/game-studio/publications'),
    ]);
    if ('data' in projectResult && projectResult.data) {
      projects.value = projectResult.data.projects || [];
    } else {
      loadError.value = apiError(projectResult) || '读取工程列表失败';
    }
    if ('data' in previewResult && previewResult.data) previewStatus.value = previewResult.data;
    if ('data' in templateResult && templateResult.data) templates.value = templateResult.data.templates || [];
    if ('data' in pubResult && pubResult.data) publications.value = pubResult.data.publications || [];
  } catch (error) {
    loadError.value = (error as Error)?.message || '读取游戏工作室状态失败';
  } finally {
    loading.value = false;
  }
}

async function remixTemplate(tpl: GameTemplateSummary): Promise<void> {
  let title = '';
  try {
    const answer = await ElMessageBox.prompt(
      `从模板「${tpl.title}」复制一个独立工程。原模板不受影响，来源与许可记录会随工程保存。`,
      'Remix 创建',
      {
        inputValue: `${tpl.title} Remix`,
        inputPattern: /\S+/,
        inputErrorMessage: '工程名称不能为空',
        confirmButtonText: '创建',
        cancelButtonText: '取消',
      },
    );
    title = String(answer.value || '').trim();
  } catch {
    return; // 用户取消
  }
  remixingId.value = tpl.id;
  try {
    const result = await api.post<{ project: GameProjectSummary }>(
      `/plugin/game-studio/templates/${tpl.id}/remix`,
      { title },
    );
    if ('data' in result && result.data?.project) {
      ElMessage.success(`已从模板创建「${result.data.project.title}」`);
      await refresh();
      openEditor(result.data.project); // 直接进入编辑器
    } else {
      ElMessage.error(apiError(result) || 'Remix 失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || 'Remix 失败');
  } finally {
    remixingId.value = '';
  }
}

async function createProject(): Promise<void> {
  if (!canCreate.value) return;
  creating.value = true;
  try {
    const result = await api.post<{ project: GameProjectSummary }>('/plugin/game-studio/projects', {
      title: newTitle.value.trim(),
      orientation: newOrientation.value,
    });
    if ('data' in result && result.data?.project) {
      ElMessage.success(`已创建「${result.data.project.title}」`);
      newTitle.value = '';
      await refresh();
    } else {
      ElMessage.error(apiError(result) || '创建工程失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '创建工程失败');
  } finally {
    creating.value = false;
  }
}

async function openPreview(project: GameProjectSummary): Promise<void> {
  previewingId.value = project.id;
  try {
    const result = await api.post<{ url: string; running: boolean }>(
      '/plugin/game-studio/preview/start',
      { projectId: project.id },
    );
    if (!('data' in result) || !result.data?.url) {
      ElMessage.error(apiError(result) || '无法启动预览');
      return;
    }
    previewStatus.value = { running: true, origin: result.data.url.split('/p/')[0] };
    const electron = (window as unknown as {
      electronAPI?: { childWindow?: { openUrl?: (opts: Record<string, unknown>) => Promise<{ ok?: boolean }> } };
    }).electronAPI;
    if (electron?.childWindow?.openUrl) {
      const opened = await electron.childWindow.openUrl({
        key: `game-preview-${project.id}`,
        url: result.data.url,
        width: project.orientation === 'portrait' ? 560 : 1120,
        height: project.orientation === 'portrait' ? 920 : 760,
        title: `${project.title} - 预览`,
      });
      if (!opened?.ok) ElMessage.warning('预览窗口未能打开，请检查桌面端窗口能力');
    } else {
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '启动预览失败');
  } finally {
    previewingId.value = '';
  }
}

async function confirmDelete(project: GameProjectSummary): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `删除工程「${project.title}」？源码、版本历史与产物将一并清除，且不可恢复。`,
      '删除工程',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', confirmButtonClass: 'yz-confirm-danger' },
    );
  } catch {
    return; // 用户取消
  }
  try {
    const result = await api.delete<{ removed: boolean }>(`/plugin/game-studio/projects/${project.id}`);
    if ('data' in result && result.data?.removed) {
      ElMessage.success('工程已删除');
      await refresh();
    } else {
      ElMessage.error(apiError(result) || '删除失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '删除失败');
  }
}

function openAiPlay(): void {
  const child = (window as unknown as {
    electronAPI?: { childWindow?: { open?: (opts: Record<string, unknown>) => Promise<unknown> } };
  }).electronAPI?.childWindow;
  if (child?.open) {
    void child.open({
      key: 'browser-game',
      route: '/browser?window=game&szwin=1',
      width: 1024,
      height: 760,
      alwaysOnTop: false,
    });
    return;
  }
  void router.push('/browser');
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    draft: '草稿',
    building: '构建中',
    verified: '已验证',
    published: '已发布',
    failed: '异常',
  };
  return map[status] || status;
}

function formatTime(value: number): string {
  const time = Number(value);
  if (!Number.isFinite(time) || time <= 0) return '未知时间';
  return new Date(time).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

onMounted(() => void refresh());
</script>

<style scoped>
.game-studio-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 24px 28px 36px;
  color: var(--el-text-color-primary);
  background:
    radial-gradient(circle at 8% 0%, color-mix(in srgb, #0f9f8f 10%, transparent), transparent 34%),
    linear-gradient(180deg, color-mix(in srgb, var(--el-bg-color) 94%, #dff8f1), var(--el-bg-color));
}
.gs-hero, .gs-layout { max-width: 1320px; margin: 0 auto; }
.gs-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
.gs-heading { max-width: 760px; }
.gs-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #0f766e;
  font-size: 12px;
  font-weight: 700;
}
.gs-heading h2 { margin: 8px 0 8px; font-size: 28px; line-height: 1.2; letter-spacing: 0; }
.gs-heading p { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.75; }
.gs-layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 18px; margin-top: 18px; align-items: start; }
.gs-main { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.gs-section, .gs-production, .gs-side-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: color-mix(in srgb, var(--el-bg-color) 88%, transparent);
}
.gs-section { padding: 18px; }
.gs-section-head, .gs-production-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.gs-section h3, .gs-production h3 { margin: 0; font-size: 15px; }
.gs-section-head p { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
.gs-create {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 10px;
  align-items: center;
  margin-top: 14px;
}
.gs-state {
  margin-top: 14px;
  min-height: 130px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--el-text-color-secondary);
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
  text-align: center;
}
.gs-state strong { color: var(--el-text-color-primary); font-size: 13px; }
.gs-state span { font-size: 12px; }
.gs-state-error { border-color: color-mix(in srgb, var(--el-color-danger) 40%, var(--el-border-color)); }
.gs-state .is-spin { animation: gs-spin 1s linear infinite; }
.gs-project-list { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
.gs-project {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}
.gs-project:hover { border-color: color-mix(in srgb, #0f9f8f 45%, var(--el-border-color)); }
.gs-project-cover {
  width: 54px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  flex: none;
}
.gs-project-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.gs-project-copy strong { font-size: 13px; }
.gs-project-copy span { color: var(--el-text-color-secondary); font-size: 11px; }
.gs-project-time { color: var(--el-text-color-placeholder); }
.gs-project-actions { display: flex; gap: 6px; flex: none; }
.gs-template-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.gs-template-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-blank);
}
.gs-template-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.gs-template-head strong { font-size: 13px; }
.gs-badge {
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 10px;
  color: #0f766e;
  background: color-mix(in srgb, #0f9f8f 12%, transparent);
  flex: none;
}
.gs-badge.is-portrait { color: #7c3aed; background: color-mix(in srgb, #7c3aed 12%, transparent); }
.gs-template-desc {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 2.6em;
}
.gs-template-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; }
.gs-template-meta { color: var(--el-text-color-placeholder); font-size: 11px; }
.gs-production { padding: 16px 18px 18px; }
.gs-production-head span { color: var(--el-text-color-secondary); font-size: 11px; }
.gs-pipeline {
  list-style: none;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 1px;
  margin: 16px 0 0;
  padding: 0;
  overflow: hidden;
  border-radius: 6px;
  background: var(--el-border-color-lighter);
}
.gs-pipeline li { padding: 10px 8px; background: var(--el-bg-color); }
.gs-pipeline li.is-active { background: color-mix(in srgb, #0f9f8f 8%, var(--el-bg-color)); }
.gs-pipeline li.is-active b { color: #0f766e; }
.gs-pipeline b { display: block; margin-bottom: 8px; color: var(--el-text-color-placeholder); font-size: 10px; }
.gs-pipeline span { font-size: 11px; }
/* ===== AI 模式：对话主视觉 + 左侧工程清单 ===== */
/* 与人工模式的区别必须一眼可见：没有大标题、没有「新建工程」表单、没有模板墙，
   中间直接是对话。之前只把右栏换掉、主区不动，切过去几乎没有视觉差异。 */
.gs-ai-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  gap: 16px;
  height: calc(100vh - 130px);
  min-height: 480px;
  max-width: 1320px;
  margin: 6px auto 0;
  align-items: stretch;
}
.gs-ai-chat {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: var(--el-bg-color);
}
.gs-ai-chat-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  height: 40px;
  padding: 0 14px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.gs-ai-chat-title { font-size: 13px; font-weight: 600; }
.gs-ai-chat-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-ai-chat-msgs { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

.gs-ai-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  padding: 10px 8px;
  overflow-y: auto;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: var(--el-fill-color-lighter);
}
.gs-ai-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px 6px;
  font-size: 12px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
  margin-bottom: 4px;
}
.gs-ai-side-empty {
  padding: 14px 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-placeholder);
}
.gs-ai-proj {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.gs-ai-proj:hover { background: var(--el-fill-color); }
.gs-ai-proj-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.gs-ai-proj-meta { font-size: 11px; color: var(--el-text-color-placeholder); }

.gs-side { display: flex; flex-direction: column; gap: 14px; }
.gs-side-card { padding: 16px; }
.gs-side-title { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; font-size: 13px; }
.gs-capability { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; font-size: 12px; border-top: 1px solid var(--el-border-color-extra-light); }
.gs-capability:first-of-type { border-top: 0; }
.gs-capability span { color: var(--el-text-color-secondary); }
.gs-capability em { font-style: normal; color: var(--el-text-color-placeholder); }
.gs-capability em.ok { color: #0f766e; }
.gs-boundary p { margin: 0 0 10px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.7; }
.gs-boundary b { color: var(--el-text-color-primary); }
@keyframes gs-spin { to { transform: rotate(360deg); } }
@media (max-width: 1100px) {
  .gs-layout { grid-template-columns: 1fr; }
  .gs-side { display: grid; grid-template-columns: 1fr 1fr; }
}
@media (max-width: 760px) {
  .game-studio-page { padding: 18px 16px 28px; }
  .gs-hero { flex-direction: column; }
  .gs-create { grid-template-columns: 1fr; }
  .gs-pipeline { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
