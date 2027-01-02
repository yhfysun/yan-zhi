<template>
  <div class="game-studio-page" :class="[`is-lead-${lead}`, { 'is-editing': !!editingProject }]">
    <div v-if="!editingProject && lead === 'ai'" class="gs-ai-shell">
      <div class="gs-ai-layout">
        <main class="gs-ai-chat">
          <div class="gs-ai-commandbar">
            <span><el-icon :size="14"><Monitor /></el-icon>描述目标，制作人会读取工程、修改并跑校验</span>
            <div class="gs-ai-command-meta">
              <span>{{ uniqueProjects.length }} 个作品 · {{ projectCopies }} 个历史副本已收纳</span>
              <span class="gs-live-chip"><i />{{ previewStatus.running ? '预览服务运行中' : '本机预览待命' }}</span>
              <el-button text size="small" :loading="loading" title="刷新工作室数据" aria-label="刷新工作室数据" @click="refresh">
                <el-icon><Refresh /></el-icon>
              </el-button>
            </div>
          </div>
          <div class="gs-ai-chat-msgs"><ChatMessageList /></div>
          <ChatInputArea />
        </main>

        <aside class="gs-ai-side" aria-label="工程清单">
          <section v-if="featuredProject" class="gs-ai-stage">
            <GameStagePreview
              :variant="stageVariant(featuredProject)"
              :label="featuredProject.title"
              :caption="`${runtimeLabel(featuredProject.runtime, featuredProject.engine)} · ${targetSummary(featuredProject)} · ${orientationLabel(featuredProject.orientation)}`"
            />
            <div class="gs-ai-stage-copy">
              <div>
                <strong>{{ featuredProject.title }}</strong>
                <span>{{ statusLabel(featuredProject.status) }} · rev {{ featuredProject.currentRevision }}</span>
              </div>
              <el-button type="primary" size="small" @click="openEditor(featuredProject)">继续制作</el-button>
            </div>
          </section>
          <div class="gs-ai-side-head">
            <div>
              <strong>我的工程</strong>
              <span>按最近修改排序</span>
            </div>
            <span class="gs-count">{{ uniqueProjects.length }}</span>
          </div>
          <EmptyState
            v-if="!uniqueProjects.length"
            class="gs-ai-side-empty"
            title="还没有工程，直接在左侧描述你想做的游戏。"
            compact
          />
          <button
            v-for="p in uniqueProjects.slice(0, 18)"
            :key="p.id"
            type="button"
            class="gs-ai-proj"
            :title="p.title"
            @click="openEditor(p)"
          >
            <span class="gs-ai-proj-mark" :class="`is-${stageVariant(p)}`"><el-icon><VideoPlay /></el-icon></span>
            <span class="gs-ai-proj-copy">
              <strong>{{ p.title }}</strong>
              <span>{{ statusLabel(p.status) }} · {{ orientationLabel(p.orientation) }} · rev {{ p.currentRevision }}</span>
            </span>
          </button>
        </aside>
      </div>
    </div>

    <div v-else-if="!editingProject" class="gs-human-shell">
      <PageHeader hide-title
        class="gs-studio-head gs-studio-title"
        title="制作自己的游戏"
        subtitle="先看作品，再进舞台。把模板、试玩、3D 预演和发布证据收进同一条创作路径。"
      >
        <template #meta>
          <span class="gs-eyebrow"><el-icon :size="14"><VideoPlay /></el-icon>GAME WORKBENCH</span>
        </template>
        <template #actions>
          <div class="gs-studio-summary" aria-label="工作室概况">
            <div><strong>{{ uniqueProjects.length }}</strong><span>作品</span></div>
            <div><strong>{{ playableProjects }}</strong><span>已验证</span></div>
            <div><strong>{{ templates.length }}</strong><span>模板</span></div>
            <div><strong>{{ publications.length }}</strong><span>发布</span></div>
          </div>
        </template>
      </PageHeader>

      <SplitPane
        class="gs-cockpit-grid"
        storage-key="game-studio-rail"
        :default-size="318"
        :min="260"
        :max="480"
        reverse
        aria-label="调整新建工程栏宽度"
      >
        <template #first>
        <main class="gs-cockpit-main">
          <section v-if="featuredProject" class="gs-feature-stage" aria-label="当前作品">
            <GameStagePreview
              :variant="stageVariant(featuredProject)"
              :label="featuredProject.title"
              :caption="`${runtimeLabel(featuredProject.runtime, featuredProject.engine)} · ${targetSummary(featuredProject)} · ${orientationLabel(featuredProject.orientation)} · rev ${featuredProject.currentRevision}`"
            />
            <div class="gs-feature-copy">
              <div class="gs-feature-kicker">
                <span>继续创作</span>
                <span>{{ statusLabel(featuredProject.status) }}</span>
                <span>更新于 {{ formatTime(featuredProject.updatedAt) }}</span>
              </div>
              <h3>{{ featuredProject.title }}</h3>
              <p>{{ featuredProject.runtime === 'three3d' ? '3D 场景作品已接入导演预演引擎，可先看空间、镜头与氛围，再进入试玩台验证玩法。' : '从当前版本继续：进入作品舞台，优先试玩，再按任务展开代码、资产与质量诊断。' }}</p>
              <div class="gs-feature-actions">
                <el-button type="primary" @click="openEditor(featuredProject)">
                  <el-icon><VideoPlay /></el-icon>进入舞台
                </el-button>
                <el-button :loading="previewingId === featuredProject.id" @click="openPreview(featuredProject)">
                  <el-icon><Monitor /></el-icon>预览运行
                </el-button>
              </div>
            </div>
          </section>

          <section v-else class="gs-empty-stage gs-empty">
            <div class="gs-empty-grid" aria-hidden="true" />
            <el-icon :size="28"><FolderOpened /></el-icon>
            <strong>还没有游戏工程</strong>
            <span>从右侧命名新作，或从下方挑一个可玩模板。</span>
          </section>

          <section class="gs-projects-section">
            <div class="gs-section-head">
              <div>
                <span class="gs-section-index">01</span>
                <h3>我的工程</h3>
                <p>同名历史副本已合并显示，只保留最近可继续的版本入口。</p>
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
              <strong>还没有游戏工程</strong>
              <span>创建后会出现在这里，并保留真实版本记录。</span>
            </div>
            <div v-else class="gs-project-grid">
              <article
                v-for="project in recentProjects"
                :key="project.id"
                class="gs-project"
                :class="`is-${stageVariant(project)}`"
              >
                <button type="button" class="gs-project-open" :title="`打开 ${project.title}`" @click="openEditor(project)" />
                <div class="gs-project-visual" aria-hidden="true">
                  <span class="gs-project-scan" />
                  <span class="gs-project-runtime">{{ project.runtime === 'three3d' ? '3D' : '2D' }}</span>
                  <el-icon :size="25"><Film /></el-icon>
                </div>
                <div class="gs-project-copy">
                  <strong>{{ project.title }}</strong>
                  <span>{{ statusLabel(project.status) }} · {{ runtimeLabel(project.runtime, project.engine) }} · {{ targetSummary(project) }} · {{ orientationLabel(project.orientation) }} · rev {{ project.currentRevision }}</span>
                  <span class="gs-project-time">更新于 {{ formatTime(project.updatedAt) }}</span>
                </div>
                <div class="gs-project-actions">
                  <el-button size="small" type="primary" @click.stop="openEditor(project)">继续制作</el-button>
                  <el-button size="small" :loading="previewingId === project.id" @click.stop="openPreview(project)">试玩</el-button>
                  <el-button size="small" text @click.stop="confirmDelete(project)">删除</el-button>
                </div>
              </article>
              <button v-if="uniqueProjects.length > recentProjects.length" type="button" class="gs-show-all" @click="showAllProjects = !showAllProjects">
                {{ showAllProjects ? '收起历史作品' : `查看全部 ${uniqueProjects.length} 个作品` }}
              </button>
              <article
                v-for="project in showAllProjects ? uniqueProjects.slice(recentProjects.length) : []"
                :key="project.id"
                class="gs-project is-compact"
                :class="`is-${stageVariant(project)}`"
              >
                <div class="gs-project-visual" aria-hidden="true"><el-icon :size="22"><Film /></el-icon></div>
                <div class="gs-project-copy">
                  <strong>{{ project.title }}</strong>
                  <span>{{ statusLabel(project.status) }} · rev {{ project.currentRevision }}</span>
                </div>
                <el-button size="small" @click="openEditor(project)">打开</el-button>
              </article>
            </div>
          </section>

          <section class="gs-template-section">
            <div class="gs-section-head">
              <div>
                <span class="gs-section-index">02</span>
                <h3>直播玩法与游戏模板</h3>
                <p>先看真实画面和观众输入，再决定直接开播或 Remix 成自己的版本。</p>
              </div>
              <span v-if="templates.length" class="gs-count">{{ templates.length }} 个模板</span>
            </div>
            <div v-if="!templates.length" class="gs-state gs-empty">
              <el-icon :size="24"><Files /></el-icon>
              <strong>模板库为空</strong>
              <span>安装模板包后，可玩起点会出现在这里。</span>
            </div>
            <div v-else class="gs-template-toolbar">
              <div class="gs-template-tabs" role="tablist" aria-label="模板类型">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="effectiveTemplateView === 'live'"
                  :class="{ active: effectiveTemplateView === 'live' }"
                  @click="templateView = 'live'"
                >
                  <Radio :size="13" />直播玩法
                  <span>{{ liveTemplates.length }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="effectiveTemplateView === 'all'"
                  :class="{ active: effectiveTemplateView === 'all' }"
                  @click="templateView = 'all'"
                >
                  全部模板
                  <span>{{ templates.length }}</span>
                </button>
              </div>
              <span>模板运行在独立 origin，可试玩、开播与导出</span>
            </div>

            <article
              v-if="effectiveTemplateView === 'live' && featuredLiveTemplate"
              class="gs-live-template"
            >
              <button
                type="button"
                class="gs-live-template-cover"
                :aria-label="`试玩 ${featuredLiveTemplate.title}`"
                @click="openTemplatePreview(featuredLiveTemplate)"
              >
                <img
                  v-if="templateCover(featuredLiveTemplate)"
                  :src="templateCover(featuredLiveTemplate)"
                  :alt="`${featuredLiveTemplate.title} 游戏画面`"
                />
                <span class="gs-live-template-shade" />
                <span class="gs-live-template-play"><Play :size="18" />真实试玩</span>
              </button>
              <div class="gs-live-template-copy">
                <div class="gs-live-template-flags">
                  <span>LIVE READY</span>
                  <span v-for="badge in templateBadges(featuredLiveTemplate)" :key="badge">{{ badge }}</span>
                </div>
                <h4>{{ featuredLiveTemplate.title }}</h4>
                <p>{{ featuredLiveTemplate.description }}</p>
                <div class="gs-live-template-input">
                  <MessageCircle :size="15" />
                  <span>{{ templateAudienceHint(featuredLiveTemplate) }}</span>
                </div>
                <div class="gs-live-template-actions">
                  <el-button class="gs-live-action" @click="openTemplatePreview(featuredLiveTemplate)">
                    <VideoPlay :size="14" />试玩
                  </el-button>
                  <el-button class="gs-live-action" type="primary" @click="openTemplateLive(featuredLiveTemplate)">
                    <Radio :size="14" />直接开播
                  </el-button>
                  <el-button class="gs-live-action" text @click="remixTemplate(featuredLiveTemplate)">
                    <Hammer :size="14" />Remix
                  </el-button>
                </div>
              </div>
            </article>

            <div v-if="visibleTemplates.length" class="gs-template-grid is-curated">
              <article
                v-for="tpl in visibleTemplates"
                :key="tpl.id"
                class="gs-template-card"
                :class="`is-${stageVariant(tpl)}`"
              >
                <button
                  type="button"
                  class="gs-template-cover"
                  :aria-label="`试玩 ${tpl.title}`"
                  @click="openTemplatePreview(tpl)"
                >
                  <img v-if="templateCover(tpl)" :src="templateCover(tpl)" :alt="`${tpl.title} 游戏画面`" />
                  <span v-else class="gs-template-cover-fallback">{{ templateCategory(tpl) }}</span>
                  <span class="gs-template-cover-shade" />
                  <span class="gs-template-cover-action"><Play :size="14" />试玩</span>
                  <span class="gs-template-cover-format">{{ isThreeDTemplate(tpl) ? '3D' : tpl.orientation === 'portrait' ? '9:16' : '16:9' }}</span>
                </button>
                <div class="gs-template-body">
                  <div class="gs-template-head">
                    <strong>{{ tpl.title }}</strong>
                    <span class="gs-badge" :class="{ 'is-portrait': tpl.orientation === 'portrait' }">
                      {{ tpl.orientation === 'portrait' ? '9:16' : '16:9' }}
                    </span>
                  </div>
                  <p class="gs-template-desc">{{ tpl.description || '可玩模板，Remix 后可继续修改。' }}</p>
                  <div class="gs-template-tags">
                    <span v-for="badge in templateBadges(tpl)" :key="badge">{{ badge }}</span>
                  </div>
                  <div class="gs-template-foot">
                    <span class="gs-template-meta">{{ tpl.provenance?.license || '授权待补充' }}</span>
                    <div class="gs-template-actions">
                      <el-button size="small" @click="openTemplatePreview(tpl)">试玩</el-button>
                      <el-button
                        v-if="isLiveDanmakuTemplate(tpl)"
                        size="small"
                        type="primary"
                        @click="openTemplateLive(tpl)"
                      >开播</el-button>
                      <el-button size="small" :loading="remixingId === tpl.id" @click="remixTemplate(tpl)">Remix 创建</el-button>
                    </div>
                  </div>
                </div>
              </article>
            </div>
            <button v-if="templatePool.length > visibleTemplates.length" type="button" class="gs-show-all" @click="showAllTemplates = !showAllTemplates">
              {{ showAllTemplates ? '收起模板' : `查看全部 ${templatePool.length} 个模板` }}
            </button>
          </section>

          <section class="gs-publications-section">
            <div class="gs-section-head">
              <div>
                <span class="gs-section-index">03</span>
                <h3>本地游戏库</h3>
                <p>通过质量门槛并导出的构建，才会进入这里。</p>
              </div>
              <span v-if="publications.length" class="gs-count">{{ publications.length }} 个发布</span>
            </div>
            <div v-if="!publications.length" class="gs-publish-empty">
              <el-icon :size="20"><Box /></el-icon>
              <span>还没有发布记录</span>
              <small>在创作舞台完成试玩和质量检查后，可导出独立游戏包。</small>
            </div>
            <div v-else class="gs-publication-list">
              <article v-for="pub in publications" :key="pub.id">
                <span class="gs-publication-mark"><el-icon><Box /></el-icon></span>
                <div>
                  <strong>{{ pub.projectTitle }}</strong>
                  <span>{{ pub.target === 'local-zip' ? '独立 ZIP 包' : pub.target }} · rev {{ pub.revision }}</span>
                </div>
                <time>{{ formatTime(pub.createdAt) }}</time>
              </article>
            </div>
          </section>
        </main>

        </template>
        <template #second>
        <aside class="gs-studio-rail">
          <section class="gs-rail-create">
            <div class="gs-rail-head">
              <span class="gs-section-index">NEW</span>
              <h3>新建工程</h3>
            </div>
            <form class="gs-create" @submit.prevent="createProject">
              <el-input
                v-model="newTitle"
                maxlength="60"
                placeholder="作品名，例如：灯笼跳跃"
                :disabled="creating"
              />
              <el-radio-group v-model="newOrientation" :disabled="creating">
                <el-radio-button value="landscape">横屏 16:9</el-radio-button>
                <el-radio-button value="portrait">竖屏 9:16</el-radio-button>
              </el-radio-group>
              <el-radio-group v-model="newEngine" class="gs-engine-choice" :disabled="creating">
                <el-radio-button value="canvas">Canvas 2D</el-radio-button>
                <el-radio-button value="godot">Godot 2D</el-radio-button>
                <el-radio-button value="cocos">Cocos Creator</el-radio-button>
              </el-radio-group>
              <div class="gs-create-hint">
                {{ newEngine === 'cocos'
                  ? 'Cocos：面向微信 / 支付宝小游戏，支持官方 CLI 构建与开发版上传'
                  : newEngine === 'godot'
                    ? 'Godot：面向 Steam / Web 的 2D 工程，使用官方导出预设'
                    : 'Canvas 2D：内置运行器，适合快速原型与 Web 独立包' }}
              </div>
              <el-button type="primary" native-type="submit" :loading="creating" :disabled="!canCreate">创建工程</el-button>
            </form>
            <div class="gs-import">
              <div class="gs-import-label">导入现有工程</div>
              <template v-if="hasDirectoryPicker">
                <el-button size="small" :loading="importing" :disabled="importing" @click="pickProjectDirectory">
                  <el-icon><FolderOpened /></el-icon>{{ importPath ? '重新选择工程目录' : '选择 Cocos / Godot 目录' }}
                </el-button>
                <div v-if="importPath" class="gs-import-path" :title="importPath">
                  <span>{{ importPath }}</span>
                  <button
                    type="button"
                    class="gs-import-clear"
                    aria-label="清除已选目录"
                    :disabled="importing"
                    @click="importPath = ''"
                  >×</button>
                </div>
                <div class="gs-import-hint">选择 Cocos Creator 3.x 或 Godot 4 工程目录，选中后自动导入</div>
              </template>
              <template v-else>
                <el-input
                  v-model="importPath"
                  size="small"
                  placeholder="Cocos / Godot 工程目录绝对路径"
                  :disabled="importing"
                  clearable
                />
                <el-button size="small" :loading="importing" :disabled="!importPath.trim()" @click="importProject">
                  <el-icon><FolderOpened /></el-icon>导入 Cocos / Godot
                </el-button>
                <div class="gs-import-hint">桌面端可直接选择目录；当前环境请粘贴工程绝对路径</div>
              </template>
            </div>
          </section>

          <section class="gs-rail-block">
            <div class="gs-rail-head">
              <el-icon><Monitor /></el-icon>
              <h3>预览运行器</h3>
            </div>
            <div class="gs-capability">
              <span>本机预览服务</span>
              <em :class="{ ok: previewStatus.running }">{{ previewStatus.running ? '运行中' : '按需启动' }}</em>
            </div>
            <div class="gs-capability">
              <span>游戏隔离 origin</span>
              <em class="ok">已启用</em>
            </div>
            <div class="gs-capability">
              <span>3D 场景预演</span>
              <em class="ok">导演引擎复用</em>
            </div>
            <div class="gs-capability">
              <span>发布目标</span>
              <em class="ok" title="Cocos 工程支持微信/支付宝小游戏；Godot / Unity / Unreal 支持 Steam">Web / 小游戏 / Steam</em>
            </div>
          </section>

          <section class="gs-rail-block">
            <div class="gs-rail-head">
              <span class="gs-section-index">FLOW</span>
              <h3>生产闭环</h3>
            </div>
            <ol class="gs-pipeline">
              <li class="is-active"><b>01</b><span>选作品</span></li>
              <li class="is-active"><b>02</b><span>试玩</span></li>
              <li class="is-active"><b>03</b><span>改玩法</span></li>
              <li><b>04</b><span>质量诊断</span></li>
              <li><b>05</b><span>预览发布</span></li>
            </ol>
          </section>

          <section class="gs-rail-block gs-boundary">
            <div class="gs-rail-head">
              <el-icon><InfoFilled /></el-icon>
              <h3>和 AI 代玩有什么区别？</h3>
            </div>
            <p><b>游戏工作室</b>制作和修改你的游戏工程，产出源码、场景、试玩证据和发布包。</p>
            <p><b>AI 代玩</b>操作现成网页游戏，不创建工程，也不修改源码。</p>
            <el-button size="small" @click="openAiPlay">
              <el-icon><Gamepad2 /></el-icon>打开 AI 代玩
            </el-button>
          </section>
        </aside>
        </template>
      </SplitPane>
    </div>

    <GameProjectEditor
      v-if="editingProject"
      :project="editingProject"
      :on-close="closeEditor"
      :on-project-updated="onEditorRevision"
    />
    <GameTemplatePreviewDialog
      v-if="previewingTemplate"
      :template="previewingTemplate"
      @close="previewingTemplate = null"
      @remix="remixFromPreview"
      @open-live="openTemplateLive"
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
import { Gamepad2, Hammer, MessageCircle, Play, Radio } from 'lucide-vue-next';
import { api } from '../api/client';
import SplitPane from '../components/common/SplitPane.vue';
import PageHeader from '../components/common/PageHeader.vue';
import EmptyState from '../components/common/EmptyState.vue';
import GameProjectEditor from './GameProjectEditor.vue';
import GameStagePreview from '../components/game/GameStagePreview.vue';
import GameTemplatePreviewDialog from '../components/game/GameTemplatePreviewDialog.vue';
import {
  isLiveDanmakuTemplate,
  isThreeDTemplate,
  liveTemplateRank,
  templateAudienceHint,
  templateBadges,
  templateCover,
} from '../components/game/game-template-meta';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import { activeMode, leadOf } from '../stores/mode';
import { useAgentStore } from '../stores/agent';

// 与 apps/server/src/plugins/game-studio/seed.ts 的 GAME_DESIGNER_AGENT_ID 同源
const GAME_DESIGNER_AGENT_ID = 'a_builtin_game_designer';

// 主导方：human = 现在这套「工程库 + 能力说明」布局；ai = 「对话主视觉 + 工程清单」。
// 与 dev/ops/clip 一致（顶栏 WorkspaceModeSwitch 切的就是这个状态位），
// 之前 game-studio 只写不读，切过去画面毫无变化。
const lead = computed(() => leadOf(activeMode.value));
const agentStore = useAgentStore();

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
  engine?: string;
  targets?: Array<{ id: string; status: string }>;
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
const importing = ref(false);
const loadError = ref('');
const projects = ref<GameProjectSummary[]>([]);
const templates = ref<GameTemplateSummary[]>([]);
const publications = ref<GamePublicationSummary[]>([]);
const remixingId = ref('');
const previewStatus = ref<PreviewStatus>({ running: false });
const newTitle = ref('');
const newOrientation = ref<'landscape' | 'portrait'>('landscape');
const newEngine = ref<'canvas' | 'godot' | 'cocos'>('canvas');
const importPath = ref('');
const hasDirectoryPicker = typeof window !== 'undefined'
  && !!((window as unknown as { electronAPI?: { dialog?: { showOpenDir?: unknown } } }).electronAPI?.dialog?.showOpenDir);
const previewingId = ref('');
const editingProject = ref<GameProjectSummary | null>(null);
const showAllProjects = ref(false);
const showAllTemplates = ref(false);
const templateView = ref<'live' | 'all'>('live');
const previewingTemplate = ref<GameTemplateSummary | null>(null);

watch(templateView, () => {
  showAllTemplates.value = false;
});

const canCreate = computed(() => newTitle.value.trim().length > 0 && !creating.value);
const sortedProjects = computed(() => [...projects.value].sort((a, b) => b.updatedAt - a.updatedAt));
const uniqueProjects = computed(() => {
  const seen = new Set<string>();
  return sortedProjects.value.filter((project) => {
    const key = `${project.title.trim()}|${project.engine || project.runtime}|${project.orientation}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
});
const projectCopies = computed(() => Math.max(0, projects.value.length - uniqueProjects.value.length));
const featuredProject = computed(() => uniqueProjects.value[0] || null);
const recentProjects = computed(() => uniqueProjects.value.slice(0, 6));
const liveTemplates = computed(() => templates.value
  .filter(isLiveDanmakuTemplate)
  .sort((a, b) => liveTemplateRank(a) - liveTemplateRank(b)));
const effectiveTemplateView = computed<'live' | 'all'>(() => (
  templateView.value === 'live' && liveTemplates.value.length ? 'live' : 'all'
));
const featuredLiveTemplate = computed(() => (
  effectiveTemplateView.value === 'live' ? liveTemplates.value[0] || null : null
));
const templatePool = computed(() => (
  effectiveTemplateView.value === 'live'
    ? liveTemplates.value.slice(featuredLiveTemplate.value ? 1 : 0)
    : templates.value
));
const visibleTemplates = computed(() => (
  showAllTemplates.value ? templatePool.value : templatePool.value.slice(0, effectiveTemplateView.value === 'live' ? 6 : 8)
));
const playableProjects = computed(() => uniqueProjects.value.filter((project) => (
  project.status === 'verified' || project.status === 'published'
)).length);

type StageVariant = 'chibi' | 'neon' | 'stars' | 'studio';

function stageVariant(item: { title: string; runtime: string }): StageVariant {
  const text = `${item.title} ${item.runtime}`.toLowerCase();
  if (/霓虹|赛博|neon|racing|漂移|太空|space/.test(text)) return 'neon';
  if (/观星|mbti|人格|姓氏|甜咸|星空|stars/.test(text)) return 'stars';
  if (/赤壁|三国|chibi|three3d|3d/.test(text)) return 'chibi';
  return 'studio';
}

function templateCategory(tpl: GameTemplateSummary): string {
  const text = `${tpl.title} ${tpl.description}`;
  if (/赤壁|三国|观星|姓氏|甜咸|MBTI/i.test(text)) return '直播互动';
  if (tpl.runtime === 'three3d') return '3D 玩法';
  return 'Canvas 玩法';
}

function runtimeLabel(runtime: string, engine = ''): string {
  const key = engine || runtime;
  if (key === 'three' || runtime === 'three3d') return '3D 场景';
  if (key === 'canvas' || runtime === 'canvas2d') return 'Canvas 2D';
  if (key === 'cocos') return 'Cocos Creator';
  if (key === 'godot') return 'Godot';
  if (key === 'unity') return 'Unity';
  if (key === 'unreal') return 'Unreal';
  return runtime || '游戏工程';
}

function targetSummary(project: { targets?: Array<{ id: string }> }): string {
  const labels: Record<string, string> = {
    web: 'Web',
    'wechat-minigame': '微信',
    'alipay-minigame': '支付宝',
    'steam-windows': 'Steam Win',
    'steam-linux': 'Steam Linux',
    'steam-macos': 'Steam macOS',
  };
  const ids = (project.targets || []).map((target) => target.id);
  return ids.length ? ids.map((id) => labels[id] || id).join(' / ') : 'Web';
}

function orientationLabel(orientation: GameProjectSummary['orientation']): string {
  return orientation === 'portrait' ? '竖屏 9:16' : '横屏 16:9';
}

function openEditor(project: GameProjectSummary): void {
  editingProject.value = project;
}

function openTemplatePreview(tpl: GameTemplateSummary): void {
  previewingTemplate.value = tpl;
}

function openTemplateLive(tpl: GameTemplateSummary): void {
  previewingTemplate.value = null;
  try {
    sessionStorage.setItem('yz:liveStudioTemplate', tpl.id);
  } catch { /* 存储不可用时仍进入直播页，用户可手动选择 */ }
  void router.push('/live');
}

function remixFromPreview(tpl: GameTemplateSummary): void {
  previewingTemplate.value = null;
  void remixTemplate(tpl);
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
      engine: newEngine.value,
    });
    if ('data' in result && result.data?.project) {
      ElMessage.success(`已创建「${result.data.project.title}」`);
      newTitle.value = '';
      await refresh();
      openEditor(result.data.project);
    } else {
      ElMessage.error(apiError(result) || '创建工程失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '创建工程失败');
  } finally {
    creating.value = false;
  }
}

async function importProject(): Promise<void> {
  const sourcePath = importPath.value.trim();
  if (!sourcePath || importing.value) return;
  importing.value = true;
  try {
    const result = await api.post<{ project: GameProjectSummary; importedFiles: number }>(
      '/plugin/game-studio/projects/import',
      { sourcePath },
    );
    if ('data' in result && result.data?.project) {
      ElMessage.success(`已导入 ${result.data.project.title} · ${result.data.importedFiles} 个文件`);
      importPath.value = '';
      await refresh();
      editingProject.value = result.data.project;
    } else {
      ElMessage.error(apiError(result) || '导入工程失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '导入工程失败');
  } finally {
    importing.value = false;
  }
}

async function pickProjectDirectory(): Promise<void> {
  if (importing.value) return;
  const dialogApi = (window as unknown as {
    electronAPI?: {
      dialog?: {
        showOpenDir?: (opts?: Record<string, unknown>) => Promise<string | null>;
      };
    };
  }).electronAPI?.dialog;
  if (!dialogApi?.showOpenDir) {
    ElMessage.warning('当前环境不支持系统目录选择，请手动填写工程绝对路径');
    return;
  }
  try {
    const selected = await dialogApi.showOpenDir({ title: '选择 Cocos / Godot 工程目录' });
    if (!selected) return;
    importPath.value = String(selected);
    await importProject();
  } catch (error) {
    ElMessage.error((error as Error)?.message || '打开目录选择器失败');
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
  --gs-bg: var(--glass-bg-panel, var(--glass-bg, var(--color-bg)));
  --gs-panel: var(--glass-bg-panel-sm, var(--glass-bg, var(--color-surface)));
  --gs-panel-2: color-mix(in srgb, var(--gs-panel) 86%, var(--color-surface-hover));
  --gs-line: var(--color-border);
  --gs-line-strong: var(--color-border-strong);
  --gs-text: var(--color-text);
  --gs-text-2: var(--color-text-secondary);
  --gs-text-3: var(--color-text-tertiary);
  --gs-accent: var(--color-primary);
  --gs-accent-2: var(--el-color-warning);
  --gs-danger: var(--el-color-danger);
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 24px 28px 40px;
  color: var(--gs-text);
  background:
    radial-gradient(circle at 8% 2%, color-mix(in srgb, var(--color-primary) 12%, transparent), transparent 24%),
    radial-gradient(circle at 100% 32%, color-mix(in srgb, var(--el-color-warning) 8%, transparent), transparent 24%),
    color-mix(in srgb, var(--gs-bg) 92%, transparent);
  font-family: 'IBM Plex Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.game-studio-page.is-editing {
  display: flex;
  padding: 12px 14px 14px;
  overflow: hidden;
}
/* 2026-12-05：删掉硬编码 border-radius:5px —— 它把全局按尺寸分档的按钮圆角
   （大 10 / 中 8 / 小 6）一刀切压成 5px，小按钮又回到"变形"的老问题。
   圆角统一交给 skin.css / tokens.css 的 --radius-* 分档。 */
.game-studio-page :deep(.el-button--primary) {
  font-weight: 700;
}
.gs-human-shell,
.gs-ai-shell {
  width: min(1480px, 100%);
  margin: 0 auto;
}
.gs-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--gs-accent);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
/* 页头改用统一 PageHeader 组件（批次 5）：只保留落位，标题/副题/发丝线由组件承接 */
.gs-studio-head {
  gap: 14px;
  padding: 0 0 14px;
  background: transparent;
}
.gs-studio-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(58px, 1fr));
  gap: 1px;
  min-width: 292px;
  overflow: hidden;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: var(--gs-line);
}
.gs-studio-summary div {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px 11px;
  background: var(--gs-panel);
}
.gs-studio-summary strong {
  color: var(--gs-text);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 16px;
  line-height: 1.1;
}
.gs-studio-summary span {
  color: var(--gs-text-3);
  font-size: 10px;
}
.gs-cockpit-grid {
  display: flex;
  padding-top: 16px;
  align-items: stretch;
}
.gs-cockpit-grid > .yz-split-second { padding-left: 16px; }
.gs-cockpit-main {
  display: flex;
  flex-direction: column;
  gap: 30px;
  min-width: 0;
}
.gs-feature-stage {
  position: relative;
  min-height: 510px;
  overflow: hidden;
  border: 1px solid var(--gs-line-strong);
  border-radius: 8px;
  background: #0a1013;
}
.gs-feature-stage :deep(.game-stage-preview) {
  position: absolute;
  inset: 0;
}
.gs-feature-copy {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  width: min(420px, 44%);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding: 56px 34px 34px;
  background:
    linear-gradient(90deg, transparent 0%, rgba(8, 13, 16, 0.74) 26%, rgba(8, 13, 16, 0.97) 100%);
  pointer-events: none;
}
.gs-feature-copy > * { pointer-events: auto; }
.gs-feature-kicker {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}
.gs-feature-kicker span {
  padding: 3px 7px;
  border: 1px solid rgba(112, 226, 207, 0.24);
  border-radius: 999px;
  color: #b8eee5;
  background: rgba(18, 55, 50, 0.52);
  font-size: 10px;
}
.gs-feature-copy h3 {
  margin: 0 0 10px;
  color: #f3fbf9;
  font-size: 22px;
  line-height: 1.25;
  overflow-wrap: anywhere;
  text-shadow: 0 2px 16px rgba(0, 0, 0, 0.38);
}
.gs-feature-copy p {
  margin: 0;
  color: rgba(227, 241, 238, 0.78);
  font-size: 12px;
  line-height: 1.75;
}
.gs-feature-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 22px;
}
.gs-empty-stage {
  position: relative;
  min-height: 390px;
  overflow: hidden;
}
.gs-empty-grid {
  position: absolute;
  inset: 0;
  opacity: 0.35;
  background:
    linear-gradient(90deg, transparent 49.7%, rgba(108, 224, 202, 0.18) 50%, transparent 50.3%),
    linear-gradient(0deg, transparent 49.7%, rgba(108, 224, 202, 0.12) 50%, transparent 50.3%);
  background-size: 46px 46px;
  transform: perspective(420px) rotateX(56deg) scale(1.5);
  transform-origin: center 80%;
}
.gs-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 0 2px 12px;
}
.gs-section-head > div {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 10px;
  align-items: baseline;
}
.gs-section-index {
  color: var(--gs-accent);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.gs-section-head h3,
.gs-rail-head h3 {
  margin: 0;
  color: var(--gs-text);
  font-size: 15px;
  line-height: 1.3;
}
.gs-section-head p {
  grid-column: 2;
  margin: 4px 0 0;
  color: var(--gs-text-3);
  font-size: 11px;
  line-height: 1.6;
}
.gs-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--gs-line);
  border-radius: 999px;
  color: var(--gs-text-2);
  background: var(--gs-panel);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 10px;
}
.gs-project-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.gs-project {
  position: relative;
  min-width: 0;
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  grid-template-rows: 1fr auto;
  gap: 0 12px;
  min-height: 136px;
  padding: 10px;
  overflow: hidden;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--gs-panel) 94%, var(--color-surface-hover)),
    var(--gs-panel)
  );
  transition: border-color 0.16s ease, transform 0.16s ease;
}
.gs-project:hover {
  border-color: rgba(108, 224, 202, 0.38);
  transform: translateY(-1px);
}
.gs-project.is-compact {
  grid-column: 1 / -1;
  grid-template-columns: 64px minmax(0, 1fr) auto;
  align-items: center;
  min-height: 76px;
}
.gs-project-open {
  position: absolute;
  inset: 0;
  z-index: 1;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.gs-project-visual {
  position: relative;
  grid-row: 1 / span 2;
  min-height: 112px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 5px;
  color: rgba(236, 250, 247, 0.5);
  background:
    radial-gradient(circle at 30% 20%, rgba(110, 224, 202, 0.22), transparent 32%),
    #111a1e;
}
.gs-project.is-compact .gs-project-visual {
  grid-row: auto;
  min-height: 48px;
}
.gs-project.is-neon .gs-project-visual {
  background:
    linear-gradient(140deg, transparent 45%, rgba(255, 104, 142, 0.2) 45% 55%, transparent 55%),
    radial-gradient(circle at 80% 0%, rgba(73, 225, 211, 0.34), transparent 34%),
    #0d161c;
}
.gs-project.is-stars .gs-project-visual {
  background:
    radial-gradient(circle at 55% 35%, rgba(166, 182, 255, 0.58) 0 1px, transparent 2px),
    radial-gradient(circle at 28% 72%, rgba(166, 182, 255, 0.45) 0 1px, transparent 2px),
    radial-gradient(circle at 72% 62%, rgba(255, 197, 122, 0.42) 0 1px, transparent 2px),
    linear-gradient(160deg, #0c1020, #090c15);
  background-size: 34px 34px, 47px 47px, 41px 41px, auto;
}
.gs-project.is-chibi .gs-project-visual {
  background:
    linear-gradient(180deg, rgba(7, 11, 14, 0.08), rgba(7, 11, 14, 0.74)),
    url('../../assets/danmaku/ground.png') center / cover;
}
.gs-project-scan {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 0%, rgba(108, 224, 202, 0.14) 50%, transparent 100%);
  transform: translateY(-100%);
  transition: transform 0.6s ease;
}
.gs-project:hover .gs-project-scan { transform: translateY(100%); }
.gs-project-runtime {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 1px 5px;
  border-radius: 3px;
  color: #c9f5ee;
  background: rgba(5, 16, 15, 0.76);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
}
.gs-project-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
}
.gs-project-copy strong {
  overflow: hidden;
  color: var(--gs-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-project-copy span {
  overflow: hidden;
  color: var(--gs-text-3);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-project-time { color: #61716f !important; }
.gs-project-actions {
  position: relative;
  z-index: 2;
  grid-column: 2;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-top: 8px;
}
.gs-project.is-compact .gs-project-actions { grid-column: 3; padding: 0; }
.gs-show-all {
  min-height: 34px;
  border: 1px dashed var(--gs-line-strong);
  border-radius: 5px;
  color: var(--gs-text-2);
  background: color-mix(in srgb, var(--gs-panel) 74%, transparent);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.gs-show-all:hover {
  color: var(--gs-accent);
  border-color: rgba(108, 224, 202, 0.42);
}
.gs-template-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.gs-template-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: var(--gs-panel);
}
.gs-template-toolbar > span {
  padding-right: 4px;
  color: var(--gs-text-3);
  font-size: 9px;
}
.gs-template-tabs {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.035);
}
.gs-template-tabs button {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--gs-text-3);
  background: transparent;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.gs-template-tabs button span {
  color: inherit;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
}
.gs-template-tabs button.active {
  color: var(--gs-text);
  border-color: rgba(108, 224, 202, 0.22);
  background: rgba(108, 224, 202, 0.09);
}
.gs-live-template {
  height: 360px;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(300px, 0.9fr);
  margin-bottom: 10px;
  overflow: hidden;
  border: 1px solid rgba(111, 222, 202, 0.25);
  border-radius: 8px;
  background: #0a1013;
}
.gs-live-template-cover {
  position: relative;
  min-width: 0;
  height: 100%;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  color: inherit;
  background: #081014;
  cursor: pointer;
}
.gs-live-template-cover img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  object-position: center 38%;
  transition: transform 0.35s ease;
}
.gs-live-template-cover:hover img { transform: scale(1.025); }
.gs-live-template-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, transparent 45%, rgba(8, 15, 18, 0.72) 100%),
    linear-gradient(0deg, rgba(5, 8, 10, 0.6), transparent 40%);
}
.gs-live-template-play,
.gs-template-cover-action {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  color: #f4fbf9;
  background: rgba(5, 12, 14, 0.72);
  backdrop-filter: blur(8px);
  font-size: 10px;
}
.gs-live-template-play {
  left: 16px;
  bottom: 16px;
  padding: 8px 11px;
}
.gs-live-template-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 24px 24px 22px;
  background:
    radial-gradient(circle at 100% 0%, rgba(108, 224, 202, 0.11), transparent 38%),
    #0c1316;
}
.gs-live-template-flags,
.gs-template-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.gs-live-template-flags span,
.gs-template-tags span {
  padding: 2px 6px;
  border: 1px solid rgba(108, 224, 202, 0.18);
  border-radius: 999px;
  color: #a9e9df;
  background: rgba(52, 139, 125, 0.08);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
}
.gs-live-template-flags span:first-child {
  color: #ffce8f;
  border-color: rgba(255, 188, 105, 0.22);
  background: rgba(145, 87, 30, 0.12);
}
.gs-live-template-copy h4 {
  margin: 12px 0 8px;
  color: #f3faf8;
  font-size: 24px;
  line-height: 1.18;
  overflow-wrap: anywhere;
}
.gs-live-template-copy p {
  margin: 0;
  color: rgba(210, 227, 223, 0.74);
  font-size: 11px;
  line-height: 1.72;
}
.gs-live-template-input {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 13px;
  padding-top: 12px;
  border-top: 1px solid rgba(173, 219, 210, 0.14);
  color: rgba(221, 237, 233, 0.78);
  font-size: 10px;
  line-height: 1.6;
}
.gs-live-template-input svg {
  flex: none;
  margin-top: 1px;
  color: var(--gs-accent);
}
.gs-live-template-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 17px;
}
/* 深色直播卡上的按钮必须压过三层全局规则：
   1) App.vue 默认按钮（0,6,0）；
   2) skin.css 的 [data-skin="on"] 按钮皮肤底板与贴图（0,7,0，且 background-image !important）；
   3) Element Plus 自己的 hover。少一个 :not 都会让默认按钮继续变成白块。 */
.gs-live-template-actions :deep(.el-button.gs-live-action:not(.el-button--primary):not(.is-text):not(.is-link):not(.is-disabled):not(:disabled)) {
  color: rgba(239, 249, 246, 0.92) !important;
  border-color: rgba(210, 233, 228, 0.22) !important;
  background: rgba(255, 255, 255, 0.07) !important;
  background-image: none !important;
  box-shadow: none !important;
}
.gs-live-template-actions :deep(.el-button.gs-live-action:not(.el-button--primary):not(.is-text):not(.is-link):not(.is-disabled):not(:disabled):hover) {
  color: #fff !important;
  border-color: rgba(111, 226, 207, 0.5) !important;
  background: rgba(108, 224, 202, 0.16) !important;
  background-image: none !important;
}
.gs-live-template-actions :deep(.el-button.is-text.gs-live-action),
.gs-live-template-actions :deep(.el-button.is-text.gs-live-action:hover) {
  color: rgba(225, 242, 238, 0.82) !important;
  border-color: transparent !important;
  background: transparent !important;
  background-image: none !important;
}
.gs-template-grid.is-curated {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.gs-template-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: var(--gs-panel);
}
.gs-template-cover {
  position: relative;
  width: 100%;
  height: 166px;
  display: block;
  padding: 0;
  overflow: hidden;
  border: 0;
  color: inherit;
  background: #101a1e;
  cursor: pointer;
}
.gs-template-cover img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  object-position: center top;
  transition: transform 0.3s ease;
}
.gs-template-cover:hover img { transform: scale(1.025); }
.gs-template-cover-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(0deg, rgba(4, 8, 10, 0.7), transparent 48%),
    linear-gradient(90deg, rgba(5, 10, 12, 0.26), transparent 55%);
}
.gs-template-cover-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(230, 245, 241, 0.42);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.08em;
}
.gs-template-cover-action {
  left: 10px;
  bottom: 10px;
  padding: 5px 8px;
  opacity: 0;
  transform: translateY(3px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.gs-template-cover:hover .gs-template-cover-action,
.gs-template-cover:focus-visible .gs-template-cover-action {
  opacity: 1;
  transform: translateY(0);
}
.gs-template-cover-format {
  position: absolute;
  top: 9px;
  right: 9px;
  padding: 2px 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
  color: rgba(241, 249, 247, 0.84);
  background: rgba(4, 10, 12, 0.72);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
}
.gs-template-visual {
  position: relative;
  height: 92px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  padding: 11px;
  overflow: hidden;
  background:
    linear-gradient(130deg, rgba(108, 224, 202, 0.16), transparent 58%),
    #182327;
}
.gs-template-visual::before {
  content: '';
  position: absolute;
  inset: 18px -20px -50px;
  border: 1px solid rgba(108, 224, 202, 0.15);
  transform: perspective(100px) rotateX(54deg);
  background:
    linear-gradient(90deg, transparent 49.5%, rgba(108, 224, 202, 0.08) 50%, transparent 50.5%),
    linear-gradient(0deg, transparent 49.5%, rgba(108, 224, 202, 0.08) 50%, transparent 50.5%);
  background-size: 22px 22px;
}
.gs-template-card.is-chibi .gs-template-visual {
  background:
    linear-gradient(180deg, rgba(8, 12, 14, 0.05), rgba(8, 12, 14, 0.82)),
    url('../../assets/danmaku/ground.png') center 58% / cover;
}
.gs-template-card.is-stars .gs-template-visual {
  background:
    radial-gradient(circle at 68% 24%, rgba(179, 193, 255, 0.5) 0 1px, transparent 2px),
    radial-gradient(circle at 28% 54%, rgba(179, 193, 255, 0.38) 0 1px, transparent 2px),
    linear-gradient(155deg, #10152a, #090c16);
  background-size: 31px 31px, 43px 43px, auto;
}
.gs-template-card.is-neon .gs-template-visual {
  background:
    linear-gradient(145deg, transparent 42%, rgba(255, 109, 141, 0.2) 42% 54%, transparent 54%),
    radial-gradient(circle at 78% 16%, rgba(71, 232, 214, 0.32), transparent 34%),
    #0b151a;
}
.gs-template-visual span,
.gs-template-visual strong {
  position: relative;
  z-index: 1;
}
.gs-template-visual span {
  padding: 2px 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  color: rgba(236, 248, 245, 0.7);
  background: rgba(4, 11, 13, 0.52);
  font-size: 9px;
}
.gs-template-visual strong {
  color: var(--gs-accent);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 18px;
}
.gs-template-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px;
}
.gs-template-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.gs-template-head strong {
  min-width: 0;
  overflow: hidden;
  color: var(--gs-text);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-badge {
  padding: 1px 7px;
  border: 1px solid rgba(108, 224, 202, 0.2);
  border-radius: 999px;
  color: #a8ede2;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  flex: none;
}
.gs-badge.is-portrait {
  color: #ffd0a0;
  border-color: rgba(255, 191, 116, 0.24);
}
.gs-template-desc {
  min-height: 2.8em;
  margin: 0;
  overflow: hidden;
  color: var(--gs-text-3);
  font-size: 10px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.gs-template-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
}
.gs-template-tags { margin-top: -1px; }
.gs-template-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
}
.gs-template-actions .el-button { margin-left: 0; }
.gs-template-meta {
  overflow: hidden;
  color: #697977;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-publications-section {
  padding-top: 1px;
}
.gs-publish-empty {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 64px;
  padding: 12px 16px;
  border: 1px dashed var(--gs-line);
  border-radius: 6px;
  color: var(--gs-text-2);
}
.gs-publish-empty span { font-size: 12px; }
.gs-publish-empty small {
  margin-left: auto;
  color: var(--gs-text-3);
  font-size: 10px;
}
.gs-publication-list { display: flex; flex-direction: column; }
.gs-publication-list article {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--gs-line);
}
.gs-publication-mark {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: var(--gs-accent);
  background: rgba(108, 224, 202, 0.08);
}
.gs-publication-list article div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.gs-publication-list strong { font-size: 12px; }
.gs-publication-list span,
.gs-publication-list time { color: var(--gs-text-3); font-size: 10px; }
.gs-studio-rail {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.gs-rail-create,
.gs-rail-block {
  padding: 15px;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: var(--gs-panel);
}
.gs-rail-create {
  border-top-color: rgba(108, 224, 202, 0.52);
}
.gs-rail-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 12px;
  color: var(--gs-text-2);
}
.gs-rail-head h3 { font-size: 12px; }
.gs-create {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.gs-create :deep(.el-radio-group) {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
}
.gs-create :deep(.gs-engine-choice) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.gs-create :deep(.gs-engine-choice .el-radio-button__inner) {
  padding: 8px 3px;
  font-size: 10px;
}
.gs-create :deep(.el-radio-button) { width: 100%; }
.gs-create :deep(.el-radio-button__inner) {
  width: 100%;
  padding: 8px 6px;
  font-size: 11px;
}
.gs-create-hint {
  color: var(--gs-text-2);
  font-size: 10px;
  line-height: 1.45;
}
.gs-import {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--gs-line);
}
.gs-import-label { color: var(--gs-text-2); font-size: 10px; }
.gs-import :deep(.el-button) { width: 100%; }
.gs-import-path {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 6px 7px 6px 9px;
  border: 1px solid var(--gs-line);
  border-radius: 6px;
  background: color-mix(in srgb, var(--gs-panel) 82%, var(--color-primary) 8%);
  color: var(--gs-text-2);
}
.gs-import-path span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-import-clear {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  color: var(--gs-text-3);
  background: transparent;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.gs-import-clear:hover { color: var(--gs-text); background: color-mix(in srgb, var(--gs-text) 8%, transparent); }
.gs-import-hint { color: var(--gs-text-3); font-size: 9px; line-height: 1.5; }
.gs-capability {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--gs-line);
  font-size: 11px;
}
.gs-capability:first-of-type { border-top: 0; }
.gs-capability span { color: var(--gs-text-3); }
.gs-capability em {
  color: var(--gs-text-2);
  font-style: normal;
  font-size: 10px;
}
.gs-capability em.ok { color: var(--gs-accent); }
.gs-pipeline {
  list-style: none;
  margin: 0;
  padding: 0;
}
.gs-pipeline li {
  display: grid;
  grid-template-columns: 30px 1fr;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px solid var(--gs-line);
  color: var(--gs-text-3);
  font-size: 11px;
}
.gs-pipeline li:first-child { border-top: 0; }
.gs-pipeline b {
  color: #5c6c6a;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
}
.gs-pipeline li.is-active { color: var(--gs-text); }
.gs-pipeline li.is-active b { color: var(--gs-accent); }
.gs-boundary p {
  margin: 0 0 8px;
  color: var(--gs-text-3);
  font-size: 10px;
  line-height: 1.65;
}
.gs-boundary b { color: var(--gs-text-2); }
.gs-state {
  min-height: 128px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  border: 1px dashed var(--gs-line-strong);
  border-radius: 6px;
  color: var(--gs-text-3);
  text-align: center;
}
.gs-state strong { color: var(--gs-text-2); font-size: 12px; }
.gs-state span { max-width: 480px; font-size: 10px; line-height: 1.7; }
.gs-state-error { border-color: rgba(255, 126, 132, 0.42); }
.gs-state .is-spin { animation: gs-spin 1s linear infinite; }
.gs-ai-shell {
  height: calc(100vh - 112px);
  min-height: 560px;
  display: flex;
  flex-direction: column;
}
.gs-live-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--gs-line);
  border-radius: 999px;
  color: var(--gs-text-2);
  font-size: 10px;
}
.gs-live-chip i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--gs-accent);
  box-shadow: 0 0 0 3px rgba(108, 224, 202, 0.12);
}
.gs-ai-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 330px;
  gap: 14px;
  padding-top: 14px;
}
.gs-ai-chat,
.gs-ai-side {
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--gs-line);
  border-radius: 7px;
  background: var(--gs-panel);
}
.gs-ai-chat { display: flex; flex-direction: column; }
.gs-ai-commandbar {
  flex: none;
  min-height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 13px;
  border-bottom: 1px solid var(--gs-line);
  color: var(--gs-text-3);
  font-size: 10px;
}
.gs-ai-commandbar span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.gs-ai-command-meta {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.gs-ai-command-meta > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-ai-chat-msgs {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.gs-ai-side {
  display: flex;
  flex-direction: column;
  padding: 9px;
  overflow-y: auto;
}
.gs-ai-stage {
  overflow: hidden;
  border: 1px solid var(--gs-line);
  border-radius: 6px;
  background: #0c1215;
}
.gs-ai-stage :deep(.game-stage-preview) { height: 164px; min-height: 164px; }
.gs-ai-stage-copy {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px;
}
.gs-ai-stage-copy div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.gs-ai-stage-copy strong {
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-ai-stage-copy span { color: var(--gs-text-3); font-size: 9px; }
.gs-ai-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12px 3px 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--gs-line);
}
.gs-ai-side-head > div { display: flex; flex-direction: column; gap: 2px; }
.gs-ai-side-head strong { font-size: 11px; }
.gs-ai-side-head span { color: var(--gs-text-3); font-size: 9px; }
.gs-ai-side-empty {
  padding: 12px 6px;
  color: var(--gs-text-3);
  font-size: 11px;
  line-height: 1.7;
}
.gs-ai-proj {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 7px;
  border: 0;
  border-bottom: 1px solid rgba(193, 225, 219, 0.07);
  border-radius: 4px;
  color: inherit;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.gs-ai-proj:hover { background: rgba(108, 224, 202, 0.055); }
.gs-ai-proj-mark {
  width: 30px;
  height: 30px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: var(--gs-accent);
  background: rgba(108, 224, 202, 0.1);
}
.gs-ai-proj-mark.is-neon { color: #ff9eb2; background: rgba(255, 126, 156, 0.1); }
.gs-ai-proj-mark.is-stars { color: #bdc8ff; background: rgba(151, 167, 255, 0.1); }
.gs-ai-proj-copy {
  min-width: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}
.gs-ai-proj-copy strong {
  overflow: hidden;
  color: var(--gs-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-ai-proj-copy span { color: var(--gs-text-3); font-size: 9px; }
@keyframes gs-spin { to { transform: rotate(360deg); } }
@media (max-width: 1240px) {
  .gs-project-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gs-studio-summary { min-width: 280px; }
  .gs-live-template { grid-template-columns: minmax(0, 1.1fr) minmax(280px, 0.9fr); }
}
@media (max-width: 1020px) {
  .game-studio-page { padding: 20px; }
  .gs-studio-head :deep(.ph-row) { flex-wrap: wrap; align-items: flex-start; }
  .gs-studio-head :deep(.ph-title-wrap) { flex-wrap: wrap; }
  .gs-studio-head :deep(.ph-title) { white-space: normal; }
  .gs-studio-summary { width: 100%; min-width: 0; }
  .gs-cockpit-grid > .yz-split-handle { display: none; }
  .gs-cockpit-grid { flex-direction: column; }
  .gs-cockpit-grid > .yz-split-second { padding-left: 0; }
  .gs-studio-rail {
    position: static;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .gs-rail-create { grid-column: 1 / -1; }
  .gs-ai-layout { grid-template-columns: minmax(0, 1fr) 288px; }
  .gs-live-template { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 760px) {
  .game-studio-page { padding: 10px 13px 28px; }
  .game-studio-page.is-editing { padding: 0; }
  .gs-studio-head { gap: 9px; padding-bottom: 9px; }
  .gs-studio-summary { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .gs-studio-summary div { padding: 6px 7px; }
  .gs-studio-summary strong { font-size: 14px; }
  .gs-feature-stage { min-height: 540px; }
  .gs-feature-copy {
    top: auto;
    width: 100%;
    min-height: 270px;
    padding: 54px 18px 18px;
    background: linear-gradient(180deg, transparent 0%, rgba(8, 13, 16, 0.86) 25%, rgba(8, 13, 16, 0.98) 100%);
  }
  .gs-feature-copy h3 { font-size: 18px; }
  .gs-project-grid,
  .gs-template-grid,
  .gs-studio-rail { grid-template-columns: 1fr; }
  .gs-template-grid.is-curated { grid-template-columns: 1fr; }
  .gs-live-template { height: auto; grid-template-columns: 1fr; }
  .gs-live-template-cover { height: 300px; min-height: 0; }
  .gs-live-template-shade {
    background: linear-gradient(0deg, rgba(8, 15, 18, 0.72), transparent 52%);
  }
  .gs-live-template-copy { padding: 18px; }
  .gs-live-template-copy h4 { font-size: 21px; }
  .gs-live-template-actions { display: grid; grid-template-columns: 1fr 1fr; }
  .gs-live-template-actions .el-button:last-child { grid-column: 1 / -1; }
  .gs-template-toolbar { align-items: flex-start; flex-direction: column; }
  .gs-template-toolbar > span { padding: 0 4px 2px; }
  .gs-template-cover { height: 190px; }
  .gs-rail-create { grid-column: auto; }
  .gs-project { grid-template-columns: 82px minmax(0, 1fr); }
  .gs-project-actions { grid-column: 1 / -1; }
  .gs-publish-empty { align-items: flex-start; flex-wrap: wrap; }
  .gs-publish-empty small { width: 100%; margin-left: 32px; }
  .gs-ai-shell { height: auto; min-height: calc(100vh - 96px); }
  .gs-ai-layout { grid-template-columns: 1fr; }
  .gs-ai-chat { min-height: 58vh; }
  .gs-ai-side { max-height: 52vh; }
  .gs-ai-commandbar span:last-child { display: none; }
}
</style>

<style>
/* PageHeader 标题沿用工作室紧凑字号档（桌面 20px / 窄屏 18px），覆盖组件默认 16px。
   h2 在子组件内部，scoped 样式够不到，故这里用全局选择器 + 根类提高特异性。 */
.gs-studio-head.gs-studio-title h2 {
  font-size: 20px;
  line-height: 1.25;
  letter-spacing: 0;
}
@media (max-width: 760px) {
  .gs-studio-head.gs-studio-title h2 { font-size: 18px; }
}
</style>
