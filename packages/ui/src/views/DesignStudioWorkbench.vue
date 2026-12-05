<template>
  <div class="ds-page" :class="`is-lead-${lead}`">
    <header class="ds-appbar">
      <div class="ds-project-id">
        <span class="ds-mark" aria-hidden="true">
          <Boxes :size="17" />
        </span>
        <div class="ds-project-copy">
          <span>智造设计 / DESIGN STUDIO</span>
          <strong :title="project.title">{{ project.title }}</strong>
        </div>
        <button type="button" class="ds-project-pick" title="打开项目总览" aria-label="打开项目总览" @click="overviewOpen = true">
          <ChevronDown :size="14" />
        </button>
        <span class="ds-revision">rev {{ project.revision }}</span>
      </div>

      <nav class="ds-domain-tabs" role="tablist" aria-label="设计专业域">
        <button
          v-for="domain in DESIGN_DOMAINS"
          :key="domain.key"
          type="button"
          role="tab"
          :aria-selected="state.domain === domain.key"
          :class="{ active: state.domain === domain.key }"
          :title="domain.description"
          @click="setDomain(domain.key)"
        >
          <component :is="domainIcon(domain.key)" :size="14" />
          {{ domain.label }}
        </button>
      </nav>

      <div class="ds-app-actions">
        <span class="ds-save-state">
          <span />
          {{ saveState }}
        </span>
        <button type="button" class="ds-icon-button" title="撤销" aria-label="撤销" :disabled="!canUndo" @click="undo">
          <Undo2 :size="15" />
        </button>
        <button type="button" class="ds-icon-button" title="重做" aria-label="重做" :disabled="!canRedo" @click="redo">
          <Redo2 :size="15" />
        </button>
        <button type="button" class="ds-icon-button" title="项目总览" aria-label="项目总览" @click="overviewOpen = true">
          <LayoutDashboard :size="15" />
        </button>
        <el-dropdown trigger="click" @command="handleExport">
          <button type="button" class="ds-export-button">
            <Download :size="15" />
            导出
            <ChevronDown :size="12" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="plan" :disabled="state.domain === 'mechanical'">
                <FileImage :size="14" />当前楼层平面 SVG
              </el-dropdown-item>
              <el-dropdown-item command="mechanical" :disabled="state.domain !== 'mechanical'">
                <FileImage :size="14" />机械工程图 SVG
              </el-dropdown-item>
              <el-dropdown-item command="png" :disabled="state.domain === 'mechanical'">
                <Camera :size="14" />当前视口 4K PNG
              </el-dropdown-item>
              <el-dropdown-item command="snapshot">
                <FileJson :size="14" />项目快照 JSON
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>

    <div class="ds-commandbar">
      <div class="ds-mobile-panel-actions">
        <button type="button" title="模型树" aria-label="打开模型树" @click="leftOpen = !leftOpen">
          <PanelLeft :size="15" />
        </button>
        <button type="button" title="检查器" aria-label="打开检查器" @click="rightOpen = !rightOpen">
          <PanelRight :size="15" />
        </button>
      </div>

      <div class="ds-toolgroup" aria-label="建模工具">
        <button
          v-for="tool in activeTools"
          :key="tool.key"
          type="button"
          :class="{ active: activeTool === tool.key }"
          :aria-pressed="activeTool === tool.key"
          @click="activeTool = tool.key"
        >
          <component :is="tool.icon" :size="14" />
          {{ tool.label }}
        </button>
      </div>

      <div class="ds-viewcontrols">
        <div v-if="state.domain !== 'mechanical'" class="ds-dimension-switch" role="group" aria-label="二维与三维视图">
          <button
            type="button"
            title="二维平面视图"
            aria-label="二维平面视图"
            :class="{ active: state.viewMode === '2d' }"
            :aria-pressed="state.viewMode === '2d'"
            @click="setViewMode('2d')"
          >
            <Map :size="14" />
            2D
          </button>
          <button
            type="button"
            title="三维模型视图"
            aria-label="三维模型视图"
            :class="{ active: state.viewMode === '3d' }"
            :aria-pressed="state.viewMode === '3d'"
            @click="setViewMode('3d')"
          >
            <Box :size="14" />
            3D
          </button>
        </div>
        <div v-if="state.domain !== 'mechanical' && state.viewMode === '3d'" class="ds-segment" role="group" aria-label="视图">
          <button
            v-for="view in presentationOptions"
            :key="view.key"
            type="button"
            :class="{ active: state.presentation === view.key }"
            :aria-pressed="state.presentation === view.key"
            @click="setPresentation(view.key)"
          >
            {{ view.label }}
          </button>
        </div>
        <button
          type="button"
          class="ds-reset"
          :title="state.viewMode === '2d' ? '适合窗口' : '重置视口'"
          :aria-label="state.viewMode === '2d' ? '适合窗口' : '重置视口'"
          @click="resetView"
        >
          <RotateCcw :size="14" />
        </button>
      </div>

      <div v-if="state.domain !== 'mechanical' && state.viewMode === '3d'" class="ds-quality" role="group" aria-label="渲染质量">
        <button
          v-for="quality in QUALITY_OPTIONS"
          :key="quality.key"
          type="button"
          :class="{ active: state.quality === quality.key }"
          :aria-pressed="state.quality === quality.key"
          @click="state.quality = quality.key"
        >
          {{ quality.label }}
        </button>
      </div>
    </div>

    <div v-if="lead === 'human'" class="ds-workspace">
      <aside class="ds-tree-panel" :class="{ 'is-mobile-open': leftOpen }" aria-label="模型树">
        <div class="ds-panel-head">
          <div>
            <strong>{{ state.domain === 'mechanical' ? '特征树' : '模型树' }}</strong>
            <span>{{ objectCountLabel }}</span>
          </div>
          <button type="button" title="收起模型树" aria-label="收起模型树" @click="leftOpen = false">
            <PanelLeftClose :size="15" />
          </button>
        </div>
        <label class="ds-search">
          <Search :size="14" />
          <input v-model.trim="treeSearch" type="search" :placeholder="state.domain === 'mechanical' ? '搜索特征、参数或装配' : '搜索房间、构件或材质'" />
        </label>
        <div class="ds-tree-scroll">
          <section v-for="section in visibleTree" :key="section.id" class="ds-tree-section">
            <button type="button" class="ds-tree-section-head" @click="toggleSection(section.id)">
              <ChevronRight :size="13" :class="{ open: !collapsedSections.has(section.id) }" />
              <span>{{ section.label }}</span>
              <small>{{ section.items.length }}</small>
            </button>
            <div v-if="!collapsedSections.has(section.id)" class="ds-tree-items">
              <button
                v-for="item in section.items"
                :key="item.id"
                type="button"
                :class="{ active: state.selectedObjectId === item.id }"
                :title="`${item.name} · ${item.type}`"
                @click="selectObject(item.id)"
              >
                <span class="ds-tree-icon"><component :is="objectIcon(item.type)" :size="13" /></span>
                <span>{{ item.name }}</span>
                <small>{{ item.status === 'locked' ? '锁定' : item.status === 'review' ? '复核' : item.dimensions.split(' × ')[0] }}</small>
              </button>
            </div>
          </section>
        </div>
        <div class="ds-panel-foot" :class="{ 'is-warning': proposal?.checks.some((check) => !check.ok) }">
          <span>{{ state.domain === 'mechanical' ? '制造检查' : '设计规范检查' }}</span>
          <strong>{{ passedChecks }}/{{ totalChecks }} 项通过</strong>
        </div>
      </aside>

      <main class="ds-stage-column">
        <div class="ds-stage">
          <MechanicalDrawing
            v-if="state.domain === 'mechanical'"
            :view="mechanicalView"
            :selected-object-id="state.selectedObjectId"
          />
          <DesignStudioPlan
            v-else-if="state.viewMode === '2d'"
            ref="planRef"
            :floor="state.floor"
            :selected-room-id="state.roomId"
            @select-room="selectPlanRoom"
            @create-model="createModelFromPlan"
          />
          <DesignStudioScene
            v-else
            ref="sceneRef"
            :domain="state.domain"
            :presentation="state.presentation"
            :floor="state.floor"
            :quality="state.quality"
            :selected-object-id="state.selectedObjectId"
            :room-id="state.roomId"
            @select="selectObject"
            @enter-room="enterRoom"
            @error="onSceneError"
          />

          <div v-if="selectedObject" class="ds-selection-chip">
            <span>{{ selectedObject.type }}</span>
            <strong>{{ selectedObject.name }}</strong>
            <small>{{ selectedObject.dimensions }}</small>
          </div>

          <button
            v-if="state.domain !== 'mechanical' && state.viewMode === '3d'"
            type="button"
            class="ds-camera-button"
            title="当前视口全屏查看"
            aria-label="当前视口全屏查看"
            @click="stageExpanded = !stageExpanded"
          >
            <Maximize2 :size="15" />
          </button>

          <div v-if="state.viewMode === '3d' && state.presentation === 'tour'" class="ds-tour-nav">
            <div class="ds-tour-floor">
              <button
                v-for="floor in FLOOR_OPTIONS"
                :key="floor.key"
                type="button"
                :class="{ active: state.floor === floor.key }"
                @click="setFloor(floor.key)"
              >
                {{ floor.label }}
              </button>
            </div>
            <div class="ds-tour-rooms">
              <button
                v-for="room in roomsForFloor"
                :key="room.id"
                type="button"
                :class="{ active: room.id === state.roomId }"
                @click="selectRoom(room.id)"
              >
                {{ room.name }}
              </button>
            </div>
            <button type="button" class="ds-tour-exit" @click="setPresentation('cutaway')">
              <X :size="14" />退出看房
            </button>
          </div>
        </div>

        <div v-if="state.domain !== 'mechanical' && state.viewMode === '3d'" class="ds-plan-strip">
          <div class="ds-plan-copy">
            <span>{{ state.floor === 'floor2' ? 'F2' : 'F1' }} · PLAN</span>
            <strong>{{ state.floor === 'floor2' ? '二层平面' : '一层平面' }}</strong>
            <small>由当前模型视图派生 · 1:100</small>
          </div>
          <div class="ds-plan-preview" aria-hidden="true" v-html="floorPlanPreview" />
          <el-button size="small" @click="downloadPlanSvg">
            <Download :size="13" />SVG
          </el-button>
        </div>

        <footer class="ds-statusbar">
          <span class="ds-status-primary"><i />{{ state.viewMode === '2d' ? 'READY · 2D 平面' : 'READY · 本地演示模型' }}</span>
          <span>{{ state.domain === 'mechanical' ? '约束检查 6/8' : '结构检查 8/8' }}</span>
          <span>单位 {{ state.domain === 'mechanical' ? 'mm · 1:2' : state.viewMode === '2d' ? 'mm · 1:100' : 'mm · 1:50' }}</span>
          <strong>非施工依据</strong>
        </footer>
      </main>

      <aside class="ds-right-panel" :class="{ 'is-mobile-open': rightOpen }" aria-label="检查器与 AI">
        <div class="ds-panel-head ds-right-head">
          <div class="ds-right-tabs" role="tablist" aria-label="右侧面板">
            <button
              type="button"
              role="tab"
              :aria-selected="rightTab === 'inspector'"
              :class="{ active: rightTab === 'inspector' }"
              @click="rightTab = 'inspector'"
            >
              <SlidersHorizontal :size="14" />检查器
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="rightTab === 'assistant'"
              :class="{ active: rightTab === 'assistant' }"
              @click="rightTab = 'assistant'"
            >
              <Sparkles :size="14" />{{ state.domain === 'mechanical' ? 'AI 工程师' : 'AI 设计师' }}
            </button>
          </div>
          <button type="button" title="收起检查器" aria-label="收起检查器" @click="rightOpen = false">
            <PanelRightClose :size="15" />
          </button>
        </div>

        <div v-if="rightTab === 'inspector'" class="ds-inspector">
          <section v-if="selectedObject" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><component :is="objectIcon(selectedObject.type)" :size="17" /></span>
              <div>
                <strong>{{ selectedObject.name }}</strong>
                <small>{{ selectedObject.type }} · {{ roomName(selectedObject.roomId) }}</small>
              </div>
              <button type="button" title="在视口中聚焦" aria-label="在视口中聚焦" @click="focusSelection">
                <Focus :size="14" />
              </button>
            </div>
            <dl class="ds-properties">
              <div><dt>尺寸</dt><dd>{{ selectedObject.dimensions }}</dd></div>
              <div><dt>材质</dt><dd>{{ selectedObject.material }}</dd></div>
              <div><dt>楼层</dt><dd>{{ floorLabel(selectedObject.floor) }}</dd></div>
              <div><dt>状态</dt><dd>{{ statusLabel(selectedObject.status) }}</dd></div>
            </dl>
          </section>

          <section class="ds-check-card">
            <header>
              <span>PROJECT CHECK</span>
              <strong>{{ passedChecks }}/{{ totalChecks }}</strong>
            </header>
            <div v-for="check in activeChecks" :key="check.label" :class="{ 'is-warning': !check.ok }">
              <Check v-if="check.ok" :size="13" />
              <TriangleAlert v-else :size="13" />
              <span>{{ check.label }}</span>
            </div>
          </section>

          <section v-if="proposal" class="ds-proposal" aria-label="AI 变更审阅">
            <header>
              <div>
                <span>AI 变更审阅</span>
                <strong>{{ proposal.title }}</strong>
              </div>
              <button type="button" title="关闭提案" aria-label="关闭提案" @click="proposalDismissed = true">
                <X :size="14" />
              </button>
            </header>
            <div class="ds-proposal-diff">
              <div>
                <span>变更前</span>
                <p>{{ proposal.before }}</p>
              </div>
              <div>
                <span>变更后</span>
                <p>{{ proposal.after }}</p>
              </div>
            </div>
            <div class="ds-proposal-scope">
              <span>影响范围</span>
              <code v-for="id in proposal.scope" :key="id">{{ id }}</code>
            </div>
            <ul>
              <li v-for="item in proposal.impact" :key="item">{{ item }}</li>
            </ul>
            <div class="ds-proposal-checks">
              <span v-for="check in proposal.checks" :key="check.label" :class="{ warning: !check.ok }">
                <Check v-if="check.ok" :size="12" />
                <TriangleAlert v-else :size="12" />
                {{ check.label }}
              </span>
            </div>
            <div class="ds-proposal-actions">
              <button type="button" class="secondary" @click="rejectProposal">拒绝</button>
              <button type="button" class="primary" @click="acceptProposal">接受变更到 rev {{ nextRevision(project.revision) }}</button>
            </div>
          </section>
          <button v-else-if="proposalDismissed" type="button" class="ds-reopen-proposal" @click="proposalDismissed = false">
            <Sparkles :size="14" />重新打开 AI 变更提案
          </button>

          <section class="ds-render-card">
            <header><span>RENDER</span><strong>{{ qualityLabel }}</strong></header>
            <div class="ds-render-preview" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <p>工作视口用于稳定编辑；照片级渲染作为独立队列任务，不阻塞几何操作。</p>
            <div>
              <span>模型 revision</span>
              <strong>rev {{ project.revision }}</strong>
            </div>
            <div>
              <span>当前素材</span>
              <strong>HDRI · PBR · GLTF</strong>
            </div>
          </section>
        </div>

        <DesignStudioAssistant
          v-else
          class="ds-embedded-assistant"
          :domain="state.domain"
          :selected-object="selectedObject"
        />
      </aside>
    </div>

    <div v-else class="ds-ai-workspace">
      <DesignStudioAssistant class="ds-ai-main" main :domain="state.domain" :selected-object="selectedObject" />
      <aside class="ds-ai-context">
        <header>
          <span>当前设计上下文</span>
          <strong>{{ project.title }}</strong>
          <small>{{ domainMeta.label }} · rev {{ project.revision }}</small>
        </header>
        <div class="ds-ai-preview">
          <MechanicalDrawing v-if="state.domain === 'mechanical'" :view="mechanicalView" />
          <DesignStudioPlan
            v-else-if="state.viewMode === '2d'"
            ref="aiPlanRef"
            :floor="state.floor"
            :selected-room-id="state.roomId"
            @select-room="selectPlanRoom"
            @create-model="createModelFromPlan"
          />
          <DesignStudioScene
            v-else
            ref="aiSceneRef"
            :domain="state.domain"
            :presentation="state.presentation"
            :floor="state.floor"
            :quality="state.quality"
            :selected-object-id="state.selectedObjectId"
            :room-id="state.roomId"
            @select="selectObject"
            @enter-room="enterRoom"
          />
        </div>
        <div class="ds-ai-facts">
          <div><span>当前对象</span><strong>{{ selectedObject?.name || '无' }}</strong></div>
          <div><span>完成检查</span><strong>{{ passedChecks }}/{{ totalChecks }}</strong></div>
          <div><span>模型边界</span><strong>评审演示</strong></div>
        </div>
      </aside>
    </div>

    <div v-if="stageExpanded && state.domain !== 'mechanical'" class="ds-lightbox" role="dialog" aria-modal="true" aria-label="全屏设计视口">
      <header>
        <div>
          <span>{{ domainMeta.label }}</span>
          <strong>{{ project.title }}</strong>
        </div>
        <button type="button" aria-label="关闭全屏视口" @click="stageExpanded = false">
          <X :size="17" />
        </button>
      </header>
      <DesignStudioScene
        ref="expandedSceneRef"
        :domain="state.domain"
        :presentation="state.presentation"
        :floor="state.floor"
        :quality="state.quality"
        :selected-object-id="state.selectedObjectId"
        :room-id="state.roomId"
        @select="selectObject"
        @enter-room="enterRoom"
      />
    </div>

    <el-dialog v-model="overviewOpen" title="智造设计 · 项目总览" width="760px" append-to-body>
      <div class="ds-overview">
        <section class="ds-overview-feature">
          <span>最近项目</span>
          <div class="ds-overview-project">
            <div class="ds-overview-thumb">
              <Building2 :size="26" />
              <span>F1 / F2</span>
            </div>
            <div>
              <strong>{{ project.title }}</strong>
              <p>118㎡ · 三房两卫 · 现代自然风 · 当前 rev {{ project.revision }}</p>
              <span>上次编辑于刚刚 · 本地自动保存</span>
            </div>
            <el-button type="primary" @click="overviewOpen = false">继续设计</el-button>
          </div>
        </section>
        <div class="ds-overview-grid">
          <section>
            <header><span>模板</span><small>住宅 / 室内</small></header>
            <button type="button" @click="applyTemplate('architecture')">
              <House :size="18" />
              <span><strong>两层住宅起点</strong><small>轴网、楼层、门窗与外观</small></span>
            </button>
            <button type="button" @click="applyTemplate('interior')">
              <Sofa :size="18" />
              <span><strong>室内布置起点</strong><small>家具、材质与软装清单</small></span>
            </button>
          </section>
          <section>
            <header><span>待审阅</span><small>{{ proposal ? 1 : 0 }} 项</small></header>
            <button v-if="proposal" type="button" @click="proposalDismissed = false; overviewOpen = false">
              <Sparkles :size="18" />
              <span><strong>{{ proposal.title }}</strong><small>AI 提案 · 尚未写入模型</small></span>
            </button>
            <div v-else class="ds-overview-empty">暂无待审阅变更</div>
          </section>
          <section>
            <header><span>渲染队列</span><small>异步任务</small></header>
            <div class="ds-render-row">
              <span class="ds-render-dot" />
              <div><strong>实时拟真预览</strong><small>绑定 rev {{ project.revision }} · 当前视口</small></div>
              <em>已就绪</em>
            </div>
            <div class="ds-render-row">
              <span class="ds-render-dot is-muted" />
              <div><strong>照片级 4K</strong><small>需要离线渲染后端</small></div>
              <em>未配置</em>
            </div>
          </section>
        </div>
        <div class="ds-overview-boundary">
          <TriangleAlert :size="15" />
          <span>当前是阶段 A 评审工作台：支持视图、审阅、导出和演示几何，不宣称已具备 BIM/B-Rep 专业 CAD 内核。</span>
        </div>
      </div>
    </el-dialog>

    <div v-if="notice" class="ds-toast" role="status" @click="notice = ''">{{ notice }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import {
  Box,
  Boxes,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Cog,
  Columns3,
  DoorOpen,
  Download,
  FileImage,
  FileJson,
  Focus,
  Frame,
  Grid3X3,
  House,
  LayoutDashboard,
  Map,
  Maximize2,
  MousePointer2,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Redo2,
  RotateCcw,
  Ruler,
  Search,
  SlidersHorizontal,
  Sofa,
  Sparkles,
  Square,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-vue-next';
import { ElMessage } from 'element-plus';
import { leadOf, type LeadMode } from '../stores/mode';
import {
  DESIGN_DOMAINS,
  DESIGN_PROPOSALS,
  DESIGN_ROOMS,
  buildProjectSnapshot,
  createMechanicalSvg,
  createPlanSvg,
  nextRevision,
  objectById,
  objectsForDomain,
  presentationForDomain,
  roomById,
  type DesignDomain,
  type DesignFloor,
  type DesignObject,
  type DesignPresentation,
} from '../components/design-studio/designStudioModel';
import DesignStudioAssistant from '../components/design-studio/DesignStudioAssistant.vue';
import DesignStudioPlan from '../components/design-studio/DesignStudioPlan.vue';
import DesignStudioScene from '../components/design-studio/DesignStudioScene.vue';
import MechanicalDrawing from '../components/design-studio/MechanicalDrawing.vue';

type SceneExpose = {
  capturePng: (width?: number, height?: number) => string;
  resetView: () => void;
  focusSelected: () => void;
};

type PlanExpose = {
  resetView: () => void;
};

type WorkspaceState = {
  projectId: string;
  title: string;
  revision: number;
  domain: DesignDomain;
  viewMode: '2d' | '3d';
  presentation: DesignPresentation;
  floor: DesignFloor;
  selectedObjectId: string;
  roomId: string;
  quality: 'realtime' | 'realistic' | 'photo';
};

const STORAGE_KEY = 'yz.design-studio.workspace.v1';
const HISTORY_LIMIT = 20;
const FLOOR_OPTIONS: Array<{ key: DesignFloor; label: string }> = [
  { key: 'floor1', label: 'F1 公共区' },
  { key: 'floor2', label: 'F2 私密区' },
];
const QUALITY_OPTIONS = [
  { key: 'realtime' as const, label: '实时' },
  { key: 'realistic' as const, label: '拟真' },
  { key: 'photo' as const, label: '照片级' },
];

const lead = computed<LeadMode>(() => leadOf('design-studio'));
const domainMeta = computed(() => DESIGN_DOMAINS.find((item) => item.key === state.domain) || DESIGN_DOMAINS[0]);
const selectedObject = computed(() => objectById(state.selectedObjectId) || objectsForDomain(state.domain)[0] || null);
const proposal = computed(() => proposalDismissed.value ? null : DESIGN_PROPOSALS[state.domain]);
const activeChecks = computed(() => proposal.value?.checks || []);
const passedChecks = computed(() => activeChecks.value.filter((check) => check.ok).length);
const totalChecks = computed(() => Math.max(activeChecks.value.length, 1));
const objectCountLabel = computed(() => `${objectsForDomain(state.domain).length} 个对象`);
const qualityLabel = computed(() => QUALITY_OPTIONS.find((item) => item.key === state.quality)?.label || '实时');
const roomsForFloor = computed(() => DESIGN_ROOMS.filter((room) => room.floor === state.floor));
const floorPlanPreview = computed(() => createPlanSvg(state.floor));
const mechanicalView = computed<'drawing' | 'solid' | 'exploded'>(() => (
  state.presentation === 'solid' || state.presentation === 'exploded' ? state.presentation : 'drawing'
));

const defaultState: WorkspaceState = {
  projectId: 'design-yunqi-118',
  title: '云栖 118㎡ 三居',
  revision: 8,
  domain: 'architecture' as DesignDomain,
  viewMode: '3d' as '2d' | '3d',
  presentation: 'exterior' as DesignPresentation,
  floor: 'floor1' as DesignFloor,
  selectedObjectId: 'wall-living-south',
  roomId: 'living',
  quality: 'realistic' as 'realtime' | 'realistic' | 'photo',
};

function loadState(): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return { ...defaultState };
    return {
      ...defaultState,
      ...saved,
      revision: Number(saved.revision) || defaultState.revision,
      domain: DESIGN_DOMAINS.some((item) => item.key === saved.domain) ? saved.domain : defaultState.domain,
      viewMode: saved.viewMode === '2d' || saved.viewMode === '3d' ? saved.viewMode : defaultState.viewMode,
    };
  } catch {
    return { ...defaultState };
  }
}

const state = reactive<WorkspaceState>(loadState());
const project = reactive({ id: state.projectId, title: state.title, revision: state.revision });
const history = ref<WorkspaceState[]>([]);
const future = ref<WorkspaceState[]>([]);
const overviewOpen = ref(false);
const leftOpen = ref(false);
const rightOpen = ref(false);
const rightTab = ref<'inspector' | 'assistant'>('inspector');
const activeTool = ref('select');
const treeSearch = ref('');
const collapsedSections = ref(new Set<string>());
const proposalDismissed = ref(false);
const stageExpanded = ref(false);
const saveState = ref('已自动保存');
const notice = ref('');
const sceneRef = ref<SceneExpose | null>(null);
const planRef = ref<PlanExpose | null>(null);
const aiSceneRef = ref<SceneExpose | null>(null);
const aiPlanRef = ref<PlanExpose | null>(null);
const expandedSceneRef = ref<SceneExpose | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

const SPATIAL_TOOLS = [
  { key: 'select', label: '选择', icon: MousePointer2 },
  { key: 'wall', label: '墙体', icon: Frame },
  { key: 'door', label: '门窗', icon: DoorOpen },
  { key: 'dimension', label: '尺寸', icon: Ruler },
  { key: 'grid', label: '轴网', icon: Grid3X3 },
];
const MECHANICAL_TOOLS = [
  { key: 'select', label: '选择', icon: MousePointer2 },
  { key: 'sketch', label: '草图', icon: Square },
  { key: 'extrude', label: '拉伸', icon: Columns3 },
  { key: 'hole', label: '孔', icon: Grid3X3 },
  { key: 'dimension', label: '尺寸', icon: Ruler },
];
const activeTools = computed(() => state.domain === 'mechanical' ? MECHANICAL_TOOLS : SPATIAL_TOOLS);

const presentationOptions = computed<Array<{ key: DesignPresentation; label: string }>>(() => {
  if (state.domain === 'mechanical') {
    return [
      { key: 'drawing', label: '工程图' },
      { key: 'solid', label: '立体' },
      { key: 'exploded', label: '分解' },
    ];
  }
  if (state.domain === 'interior') {
    return [
      { key: 'cutaway', label: '剖切' },
      { key: 'floor1', label: 'F1' },
      { key: 'floor2', label: 'F2' },
      { key: 'tour', label: '人眼看房' },
    ];
  }
  if (state.domain === 'structure') {
    return [
      { key: 'frame', label: '结构' },
      { key: 'floor1', label: 'F1' },
      { key: 'floor2', label: 'F2' },
    ];
  }
  return [
    { key: 'exterior', label: '外观' },
    { key: 'floor1', label: 'F1' },
    { key: 'floor2', label: 'F2' },
  ];
});

const visibleTree = computed(() => {
  const query = treeSearch.value.toLowerCase();
  const match = (item: DesignObject) => !query || `${item.name} ${item.type} ${item.material}`.toLowerCase().includes(query);
  const objectButton = (item: DesignObject) => item;
  const objects = objectsForDomain(state.domain).filter(match);

  if (state.domain === 'mechanical') {
    return [
      { id: 'mechanical-main', label: 'MB-120 电机支架装配', items: objects.filter((item) => item.type === '机械特征').map(objectButton) },
      { id: 'mechanical-ribs', label: '钣金与加强筋', items: objects.filter((item) => item.type !== '机械特征').map(objectButton) },
    ].filter((section) => section.items.length);
  }

  const floorSections = ['floor1', 'floor2'].map((floor) => ({
    id: floor,
    label: floor === 'floor1' ? 'F1 · 公共区' : 'F2 · 私密区',
    items: objects.filter((item) => item.floor === floor),
  })).filter((section) => section.items.length);
  const structureItems = objects.filter((item) => item.floor === 'whole');
  return [
    ...floorSections,
    ...(structureItems.length ? [{ id: 'structure', label: '结构构件', items: structureItems }] : []),
  ];
});

const canUndo = computed(() => history.value.length > 0);
const canRedo = computed(() => future.value.length > 0);

function snapshotState(): WorkspaceState {
  return {
    projectId: state.projectId,
    title: state.title,
    revision: state.revision,
    domain: state.domain,
    viewMode: state.viewMode,
    presentation: state.presentation,
    floor: state.floor,
    selectedObjectId: state.selectedObjectId,
    roomId: state.roomId,
    quality: state.quality,
  };
}

function restoreState(value: WorkspaceState): void {
  Object.assign(state, value);
  project.id = value.projectId;
  project.title = value.title;
  project.revision = value.revision;
}

function pushHistory(): void {
  history.value = [...history.value, snapshotState()].slice(-HISTORY_LIMIT);
  future.value = [];
}

function undo(): void {
  const previous = history.value.at(-1);
  if (!previous) return;
  future.value = [snapshotState(), ...future.value];
  history.value = history.value.slice(0, -1);
  restoreState(previous);
}

function redo(): void {
  const next = future.value[0];
  if (!next) return;
  history.value = [...history.value, snapshotState()].slice(-HISTORY_LIMIT);
  future.value = future.value.slice(1);
  restoreState(next);
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...snapshotState(),
      projectId: project.id,
      title: project.title,
      revision: project.revision,
    }));
    saveState.value = '已自动保存';
  } catch {
    saveState.value = '本地保存失败';
  }
}

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = '';
    noticeTimer = null;
  }, 3600);
}

function setDomain(domain: DesignDomain): void {
  if (state.domain === domain) return;
  pushHistory();
  state.domain = domain;
  state.presentation = presentationForDomain(domain);
  state.floor = domain === 'mechanical' ? state.floor : state.floor;
  const first = objectsForDomain(domain)[0];
  state.selectedObjectId = first?.id || '';
  activeTool.value = 'select';
  if (domain === 'interior') {
    state.roomId = 'living';
  }
  persist();
}

function setViewMode(viewMode: '2d' | '3d'): void {
  if (state.viewMode === viewMode) return;
  pushHistory();
  state.viewMode = viewMode;
  activeTool.value = 'select';
  persist();
}

function setPresentation(presentation: DesignPresentation): void {
  pushHistory();
  state.presentation = presentation;
  if (presentation === 'floor1' || presentation === 'floor2') {
    state.floor = presentation === 'floor2' ? 'floor2' : 'floor1';
  }
  if (presentation === 'tour') {
    state.floor = roomById(state.roomId)?.floor || state.floor;
  }
  persist();
}

function setFloor(floor: DesignFloor): void {
  pushHistory();
  state.floor = floor;
  const room = roomsForFloor.value[0];
  if (room) state.roomId = room.id;
  if (state.presentation === 'floor1' || state.presentation === 'floor2') {
    state.presentation = floor === 'floor2' ? 'floor2' : 'floor1';
  }
  persist();
}

function selectObject(objectId: string): void {
  const item = objectById(objectId);
  if (!item) return;
  state.selectedObjectId = objectId;
  if (item.roomId) state.roomId = item.roomId;
  rightOpen.value = true;
  persist();
}

function selectRoom(roomId: string): void {
  const room = roomById(roomId);
  if (!room) return;
  pushHistory();
  state.roomId = roomId;
  state.floor = room.floor;
  state.selectedObjectId = room.objects[0] || state.selectedObjectId;
  state.presentation = 'tour';
  persist();
}

function selectPlanRoom(roomId: string): void {
  const room = roomById(roomId);
  if (!room) return;
  state.roomId = roomId;
  state.floor = room.floor;
  state.selectedObjectId = room.objects[0] || state.selectedObjectId;
  rightOpen.value = true;
  persist();
}

function enterRoom(roomId: string): void {
  selectRoom(roomId);
}

function toggleSection(sectionId: string): void {
  const next = new Set(collapsedSections.value);
  if (next.has(sectionId)) next.delete(sectionId);
  else next.add(sectionId);
  collapsedSections.value = next;
}

function resetView(): void {
  if (state.viewMode === '2d' && state.domain !== 'mechanical') {
    const activePlan = lead.value === 'ai' ? aiPlanRef.value : planRef.value;
    activePlan?.resetView();
    showNotice('平面图已恢复为适合窗口');
    return;
  }
  const activeScene = lead.value === 'ai' ? aiSceneRef.value : stageExpanded.value ? expandedSceneRef.value : sceneRef.value;
  activeScene?.resetView();
  showNotice('视口已恢复到当前专业域的默认构图');
}

function focusSelection(): void {
  sceneRef.value?.focusSelected();
  aiSceneRef.value?.focusSelected();
  expandedSceneRef.value?.focusSelected();
}

function applyTemplate(domain: DesignDomain): void {
  pushHistory();
  state.domain = domain;
  state.presentation = presentationForDomain(domain);
  state.selectedObjectId = objectsForDomain(domain)[0]?.id || '';
  state.roomId = 'living';
  state.floor = 'floor1';
  project.title = domain === 'interior' ? '室内布置起点' : '两层住宅起点';
  project.id = `design-${Date.now()}`;
  project.revision = 1;
  overviewOpen.value = false;
  persist();
  showNotice('已从模板创建新项目');
}

function createModelFromPlan(): void {
  if (state.domain === 'mechanical') return;
  pushHistory();
  state.viewMode = '3d';
  state.presentation = state.floor === 'floor2' ? 'floor2' : 'floor1';
  activeTool.value = 'select';
  persist();
  const floor = state.floor === 'floor2' ? 'F2' : 'F1';
  showNotice(`已根据 ${floor} 平面生成基础三维模型，材质与家具继续后台载入`);
}

function acceptProposal(): void {
  if (!proposal.value) return;
  pushHistory();
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  proposalDismissed.value = true;
  persist();
  showNotice(`AI 变更已写入 rev ${project.revision}，原始对象仍可撤销`);
}

function rejectProposal(): void {
  proposalDismissed.value = true;
  showNotice('已拒绝本次 AI 变更，模型未修改');
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function downloadPlanSvg(): void {
  const floor = state.floor === 'floor2' ? '二层' : '一层';
  downloadBlob(new Blob([createPlanSvg(state.floor)], { type: 'image/svg+xml;charset=utf-8' }), `云栖-${floor}平面-${fileStamp()}.svg`);
  showNotice(`已导出 ${floor}平面 SVG`);
}

function downloadMechanicalSvg(): void {
  downloadBlob(new Blob([createMechanicalSvg()], { type: 'image/svg+xml;charset=utf-8' }), `MB-120-机械工程图-${fileStamp()}.svg`);
  showNotice('已导出机械工程图 SVG');
}

function downloadPng(): void {
  const scene = stageExpanded.value ? expandedSceneRef.value : sceneRef.value;
  try {
    const dataUrl = scene?.capturePng(3840, 2160);
    if (!dataUrl) throw new Error('三维视口尚未就绪');
    const [meta, base64] = dataUrl.split(',');
    const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/png';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    downloadBlob(new Blob([bytes], { type: mime }), `云栖-设计视口-4K-${fileStamp()}.png`);
    showNotice('已导出当前视口 4K PNG');
  } catch (error) {
    showNotice(error instanceof Error ? error.message : 'PNG 导出失败');
  }
}

function downloadProjectSnapshot(): void {
  const snapshot = buildProjectSnapshot({
    projectId: project.id,
    projectTitle: project.title,
    domain: state.domain,
    presentation: state.presentation,
    revision: project.revision,
    selectedObjectId: state.selectedObjectId,
  });
  downloadBlob(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' }), `云栖-项目快照-rev${project.revision}-${fileStamp()}.json`);
  showNotice('已导出项目快照 JSON');
}

function handleExport(command: string): void {
  if (command === 'plan') downloadPlanSvg();
  else if (command === 'mechanical') downloadMechanicalSvg();
  else if (command === 'png') downloadPng();
  else if (command === 'snapshot') downloadProjectSnapshot();
}

function onSceneError(message: string): void {
  ElMessage.error(message);
}

function domainIcon(domain: DesignDomain) {
  return {
    architecture: Building2,
    interior: Sofa,
    structure: Frame,
    mechanical: Cog,
  }[domain];
}

function objectIcon(type: string) {
  if (type.includes('家具')) return Sofa;
  if (type.includes('门窗')) return DoorOpen;
  if (type.includes('墙')) return Frame;
  if (type.includes('柱') || type.includes('板')) return Frame;
  if (type.includes('机械') || type.includes('钣金')) return Cog;
  return Boxes;
}

function roomName(roomId?: string): string {
  return DESIGN_ROOMS.find((room) => room.id === roomId)?.name || '全屋';
}

function floorLabel(floor: DesignObject['floor']): string {
  return floor === 'floor1' ? 'F1 公共区' : floor === 'floor2' ? 'F2 私密区' : floor === 'whole' ? '全楼' : '机械项目';
}

function statusLabel(status: DesignObject['status']): string {
  return { ready: '已就绪', review: '待复核', locked: '锁定' }[status];
}

watch(
  () => [state.domain, state.viewMode, state.presentation, state.floor, state.selectedObjectId, state.roomId, state.quality],
  () => {
    saveState.value = '保存中…';
    window.setTimeout(persist, 180);
  },
  { deep: true },
);

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
});
</script>

<style scoped>
.ds-page {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.ds-appbar {
  flex: none;
  min-height: 52px;
  display: grid;
  grid-template-columns: minmax(250px, 1fr) auto minmax(250px, 1fr);
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-project-id {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.ds-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-project-copy {
  min-width: 0;
}

.ds-project-copy span,
.ds-project-copy strong {
  display: block;
}

.ds-project-copy span {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-project-copy strong {
  margin-top: 1px;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-project-pick {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  flex: none;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  cursor: pointer;
}

.ds-project-pick:hover,
.ds-project-pick:focus-visible {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  outline: none;
}

.ds-revision {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-domain-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-domain-tabs button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: var(--font-size-xs);
  white-space: nowrap;
  cursor: pointer;
}

.ds-domain-tabs button:hover,
.ds-domain-tabs button:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-domain-tabs button.active {
  color: var(--color-primary);
  border-bottom-color: var(--color-primary);
  background: var(--color-surface);
}

.ds-app-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.ds-save-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 3px;
  color: var(--color-text-secondary);
  font-size: 10px;
  white-space: nowrap;
}

.ds-save-state > span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-icon-button,
.ds-export-button,
.ds-mobile-panel-actions button,
.ds-reset,
.ds-camera-button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-icon-button,
.ds-reset,
.ds-camera-button {
  width: 30px;
  padding: 0;
}

.ds-icon-button:hover,
.ds-icon-button:focus-visible,
.ds-export-button:hover,
.ds-export-button:focus-visible,
.ds-reset:hover,
.ds-reset:focus-visible,
.ds-camera-button:hover,
.ds-camera-button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-icon-button:disabled {
  cursor: default;
  opacity: .42;
}

.ds-export-button {
  min-width: 76px;
  padding: 0 10px;
  color: var(--el-color-white);
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ds-export-button:hover,
.ds-export-button:focus-visible {
  color: var(--el-color-white);
  border-color: var(--color-primary-dark);
}

.ds-commandbar {
  flex: none;
  min-height: 46px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-mobile-panel-actions {
  display: none;
}

.ds-toolgroup {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ds-toolgroup button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.ds-toolgroup button:hover,
.ds-toolgroup button:focus-visible {
  background: var(--color-surface-hover);
  outline: none;
}

.ds-toolgroup button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-viewcontrols {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.ds-dimension-switch {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-dimension-switch button {
  min-width: 48px;
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-family: var(--font-mono);
  font-size: 9px;
  cursor: pointer;
}

.ds-dimension-switch button:hover,
.ds-dimension-switch button:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-dimension-switch button.active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: inset 0 0 0 1px var(--color-primary-ring);
}

.ds-segment,
.ds-quality {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-segment button,
.ds-quality button {
  min-height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-segment button:hover,
.ds-segment button:focus-visible,
.ds-quality button:hover,
.ds-quality button:focus-visible {
  color: var(--color-text);
  outline: none;
}

.ds-segment button.active,
.ds-quality button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.ds-workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr) 352px;
  overflow: hidden;
}

.ds-tree-panel,
.ds-right-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.ds-tree-panel {
  border-right: 1px solid var(--color-border);
}

.ds-right-panel {
  border-left: 1px solid var(--color-border);
}

.ds-panel-head {
  flex: none;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-panel-head > div:not(.ds-right-tabs) {
  min-width: 0;
}

.ds-panel-head strong,
.ds-panel-head span {
  display: block;
}

.ds-panel-head strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-panel-head span {
  margin-top: 1px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-panel-head > button,
.ds-object-title > button,
.ds-proposal > header > button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.ds-panel-head > button:hover,
.ds-panel-head > button:focus-visible,
.ds-object-title > button:hover,
.ds-object-title > button:focus-visible,
.ds-proposal > header > button:hover,
.ds-proposal > header > button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-border);
  outline: none;
}

.ds-search {
  flex: none;
  min-height: 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: var(--space-2);
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.ds-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: var(--font-size-xs);
}

.ds-tree-scroll,
.ds-inspector {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: none;
}

.ds-tree-scroll::-webkit-scrollbar,
.ds-inspector::-webkit-scrollbar {
  display: none;
}

.ds-tree-section {
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 75%, transparent);
}

.ds-tree-section-head {
  width: 100%;
  min-height: 34px;
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding: 0 var(--space-2);
  border: 0;
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-tree-section-head:hover {
  background: var(--color-surface-hover);
}

.ds-tree-section-head svg {
  transition: transform var(--motion-fast) var(--ease-standard);
}

.ds-tree-section-head svg.open {
  transform: rotate(90deg);
}

.ds-tree-section-head span {
  font-size: var(--font-size-xs);
  font-weight: 550;
}

.ds-tree-section-head small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-tree-items {
  padding: 0 var(--space-1) var(--space-1);
}

.ds-tree-items > button {
  width: 100%;
  min-height: 32px;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-tree-items > button:hover,
.ds-tree-items > button:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-tree-items > button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-tree-icon {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--color-surface) 68%, transparent);
}

.ds-tree-items > button > span:nth-child(2) {
  overflow: hidden;
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-tree-items > button small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-panel-foot {
  flex: none;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-2);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-panel-foot strong {
  color: var(--color-success);
  font-size: 9px;
}

.ds-panel-foot.is-warning strong {
  color: var(--color-warning);
}

.ds-stage-column {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: var(--space-2);
  gap: var(--space-2);
  overflow: hidden;
}

.ds-stage {
  position: relative;
  flex: 1;
  min-height: 280px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.ds-selection-chip {
  position: absolute;
  z-index: 4;
  left: var(--space-3);
  bottom: var(--space-3);
  max-width: min(380px, calc(100% - 72px));
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 86%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(10px);
}

.ds-selection-chip span {
  padding: 2px 5px;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 9px;
}

.ds-selection-chip strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-selection-chip small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
  white-space: nowrap;
}

.ds-camera-button {
  position: absolute;
  z-index: 5;
  top: var(--space-3);
  right: var(--space-3);
  border-color: rgba(255, 255, 255, 0.46);
  background: color-mix(in srgb, var(--color-surface) 82%, transparent);
  backdrop-filter: blur(10px);
}

.ds-tour-nav {
  position: absolute;
  z-index: 6;
  left: 50%;
  bottom: var(--space-3);
  width: min(680px, calc(100% - 160px));
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1);
  border: 1px solid rgba(255, 255, 255, 0.48);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  box-shadow: var(--shadow-2);
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
}

.ds-tour-floor,
.ds-tour-rooms {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ds-tour-rooms {
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}

.ds-tour-floor button,
.ds-tour-rooms button,
.ds-tour-exit {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-tour-floor button.active,
.ds-tour-rooms button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-tour-exit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-danger);
}

.ds-plan-strip {
  flex: none;
  min-height: 72px;
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 240px) auto;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-plan-copy span,
.ds-plan-copy strong,
.ds-plan-copy small {
  display: block;
}

.ds-plan-copy span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-plan-copy strong {
  margin-top: 2px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-plan-copy small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-plan-preview {
  height: 58px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-plan-preview :deep(svg) {
  width: 100%;
  height: 100%;
  display: block;
}

.ds-statusbar {
  flex: none;
  min-height: 24px;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-2);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-statusbar strong {
  margin-left: auto;
  color: var(--color-warning);
  font-weight: 500;
}

.ds-status-primary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-secondary);
}

.ds-status-primary i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-right-head {
  padding-left: var(--space-2);
}

.ds-right-tabs {
  min-width: 0;
  display: flex;
  align-items: stretch;
  align-self: stretch;
  gap: var(--space-2);
}

.ds-right-tabs button {
  position: relative;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 2px;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.ds-right-tabs button.active {
  color: var(--color-primary);
  border-bottom-color: var(--color-primary);
}

.ds-inspector {
  padding: var(--space-2);
}

.ds-inspector-card,
.ds-check-card,
.ds-proposal,
.ds-render-card {
  overflow: hidden;
  margin-bottom: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-object-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-object-title > span {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-object-title > div {
  min-width: 0;
  flex: 1;
}

.ds-object-title strong,
.ds-object-title small {
  display: block;
}

.ds-object-title strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-object-title small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-properties {
  margin: 0;
  padding: var(--space-1) var(--space-2);
}

.ds-properties > div {
  min-height: 30px;
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 74%, transparent);
}

.ds-properties > div:last-child {
  border-bottom: 0;
}

.ds-properties dt {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-properties dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--color-text);
  font-size: 10px;
  text-align: right;
}

.ds-check-card {
  padding: var(--space-2);
}

.ds-check-card header,
.ds-render-card header,
.ds-proposal header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-check-card header span,
.ds-render-card header span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-check-card header strong,
.ds-render-card header strong {
  color: var(--color-success);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-check-card > div {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin-top: var(--space-2);
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.45;
}

.ds-check-card > div svg {
  flex: none;
  margin-top: 1px;
  color: var(--color-success);
}

.ds-check-card > div.is-warning svg {
  color: var(--color-warning);
}

.ds-proposal {
  border-top-color: color-mix(in srgb, var(--color-primary) 44%, var(--color-border));
}

.ds-proposal > header {
  align-items: flex-start;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal > header > div {
  min-width: 0;
}

.ds-proposal header span,
.ds-proposal header strong {
  display: block;
}

.ds-proposal header span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-proposal header strong {
  margin-top: 3px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.4;
}

.ds-proposal-diff {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.ds-proposal-diff > div {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal-diff > div + div {
  border-left: 1px solid var(--color-border);
  background: var(--color-primary-soft);
}

.ds-proposal-diff span,
.ds-proposal-scope > span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-proposal-diff p {
  margin: 4px 0 0;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.55;
}

.ds-proposal-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal-scope code {
  padding: 1px 5px;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-proposal ul {
  margin: 0;
  padding: var(--space-2) var(--space-2) var(--space-2) 28px;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.65;
}

.ds-proposal-checks {
  display: grid;
  gap: 4px;
  padding: var(--space-2);
}

.ds-proposal-checks span {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.4;
}

.ds-proposal-checks span svg {
  flex: none;
  margin-top: 1px;
  color: var(--color-success);
}

.ds-proposal-checks span.warning {
  color: var(--color-warning);
}

.ds-proposal-checks span.warning svg {
  color: var(--color-warning);
}

.ds-proposal-actions {
  display: grid;
  grid-template-columns: 0.8fr 1.2fr;
  gap: var(--space-1);
  padding: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-proposal-actions button,
.ds-reopen-proposal {
  min-height: 34px;
  border-radius: var(--radius-sm);
  font-size: 10px;
  cursor: pointer;
}

.ds-proposal-actions .secondary {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.ds-proposal-actions .primary {
  border: 1px solid var(--color-primary);
  color: var(--el-color-white);
  background: var(--color-primary);
}

.ds-reopen-proposal {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-bottom: var(--space-2);
  border: 1px dashed var(--color-primary-ring);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-render-card {
  padding: var(--space-2);
}

.ds-render-preview {
  height: 82px;
  display: flex;
  align-items: flex-end;
  gap: 4px;
  margin: var(--space-2) 0;
  padding: var(--space-2);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 9%, transparent), transparent 52%),
    linear-gradient(180deg, #dce8e4, #aab8ad);
}

.ds-render-preview span {
  flex: 1;
  border-radius: 2px 2px 0 0;
  background: rgba(255, 255, 255, .4);
}

.ds-render-preview span:nth-child(1) { height: 44%; }
.ds-render-preview span:nth-child(2) { height: 74%; }
.ds-render-preview span:nth-child(3) { height: 58%; }

.ds-render-card p {
  margin: 0 0 var(--space-2);
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.55;
}

.ds-render-card > div:not(.ds-render-preview) {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 5px 0;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-render-card > div strong {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-embedded-assistant {
  flex: 1;
  min-height: 0;
}

.ds-ai-workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: var(--space-2);
  padding: var(--space-2);
  overflow: hidden;
}

.ds-ai-main {
  min-height: 0;
}

.ds-ai-context {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-ai-context > header {
  flex: none;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.ds-ai-context header span,
.ds-ai-context header strong,
.ds-ai-context header small {
  display: block;
}

.ds-ai-context header span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-ai-context header strong {
  margin-top: 3px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-ai-context header small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-ai-preview {
  flex: 1;
  min-height: 220px;
  margin: var(--space-2);
  overflow: hidden;
  border-radius: var(--radius-card);
}

.ds-ai-preview :deep(.design-scene),
.ds-ai-preview :deep(.mechanical-drawing) {
  height: 100%;
}

.ds-ai-facts {
  flex: none;
  display: grid;
  gap: 0;
  padding: 0 var(--space-2) var(--space-2);
}

.ds-ai-facts div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 7px var(--space-1);
  border-top: 1px solid var(--color-border);
  font-size: 9px;
}

.ds-ai-facts span {
  color: var(--color-text-tertiary);
}

.ds-ai-facts strong {
  overflow: hidden;
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-lightbox {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay);
  display: flex;
  flex-direction: column;
  padding: var(--space-3);
  background: color-mix(in srgb, var(--color-bg) 90%, transparent);
  backdrop-filter: blur(14px);
}

.ds-lightbox header {
  flex: none;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-2);
}

.ds-lightbox header span,
.ds-lightbox header strong {
  display: block;
}

.ds-lightbox header span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-lightbox header strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-lightbox header button {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-lightbox > :deep(.design-scene) {
  flex: 1;
  min-height: 0;
}

.ds-overview {
  display: grid;
  gap: var(--space-3);
}

.ds-overview-feature > span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-overview-project {
  min-height: 92px;
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.ds-overview-thumb {
  height: 72px;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 4px;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 8%, transparent), transparent),
    var(--color-surface);
}

.ds-overview-thumb span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-overview-project > div:nth-child(2) {
  min-width: 0;
}

.ds-overview-project strong,
.ds-overview-project p,
.ds-overview-project span {
  display: block;
}

.ds-overview-project strong {
  color: var(--color-text);
  font-size: var(--font-size-md);
}

.ds-overview-project p {
  margin: 4px 0;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.ds-overview-project span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-overview-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.ds-overview-grid > section {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
}

.ds-overview-grid > section > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-overview-grid header span {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.ds-overview-grid header small {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-overview-grid section > button {
  width: 100%;
  min-height: 60px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 0;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-primary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-overview-grid section > button:last-child {
  border-bottom: 0;
}

.ds-overview-grid section > button:hover,
.ds-overview-grid section > button:focus-visible {
  background: var(--color-surface-hover);
  outline: none;
}

.ds-overview-grid button span {
  min-width: 0;
}

.ds-overview-grid button strong,
.ds-overview-grid button small {
  display: block;
}

.ds-overview-grid button strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-overview-grid button small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-overview-empty {
  padding: var(--space-4);
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-align: center;
}

.ds-render-row {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-render-row:last-child {
  border-bottom: 0;
}

.ds-render-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-render-dot.is-muted {
  background: var(--color-text-tertiary);
}

.ds-render-row div {
  min-width: 0;
}

.ds-render-row strong,
.ds-render-row small {
  display: block;
}

.ds-render-row strong {
  color: var(--color-text);
  font-size: 9px;
}

.ds-render-row small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-render-row em {
  color: var(--color-text-secondary);
  font-style: normal;
  font-size: 8px;
}

.ds-overview-boundary {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid color-mix(in srgb, var(--color-warning) 28%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-warning);
  background: var(--color-warning-soft);
  font-size: 10px;
  line-height: 1.55;
}

.ds-overview-boundary svg {
  flex: none;
  margin-top: 1px;
}

.ds-toast {
  position: absolute;
  z-index: var(--z-message);
  left: 50%;
  bottom: var(--space-5);
  max-width: min(560px, calc(100% - var(--space-6)));
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  font-size: var(--font-size-xs);
  text-align: center;
  transform: translateX(-50%);
  cursor: pointer;
}

@media (max-width: 1240px) {
  .ds-workspace {
    grid-template-columns: 218px minmax(0, 1fr) 320px;
  }

  .ds-appbar {
    grid-template-columns: minmax(200px, 0.8fr) auto minmax(190px, 0.8fr);
  }

  .ds-save-state {
    display: none;
  }
}

@media (max-width: 1020px) {
  .ds-appbar {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .ds-domain-tabs {
    grid-column: 1 / -1;
    grid-row: 2;
    overflow-x: auto;
    justify-self: stretch;
    scrollbar-width: none;
  }

  .ds-domain-tabs::-webkit-scrollbar {
    display: none;
  }

  .ds-workspace {
    grid-template-columns: 210px minmax(0, 1fr);
  }

  .ds-right-panel {
    position: absolute;
    z-index: 20;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(360px, 88vw);
    border-left: 1px solid var(--color-border);
    box-shadow: var(--shadow-3);
    transform: translateX(101%);
    transition: transform var(--motion-panel) var(--ease-standard);
  }

  .ds-right-panel.is-mobile-open {
    transform: translateX(0);
  }

  .ds-right-head > button {
    display: grid;
  }

  .ds-mobile-panel-actions {
    display: flex;
    gap: 2px;
  }

  .ds-mobile-panel-actions button {
    width: 30px;
    padding: 0;
  }

  .ds-ai-workspace {
    grid-template-columns: minmax(0, 1fr) 300px;
  }
}

@media (max-width: 820px) {
  .ds-page {
    overflow: auto;
  }

  .ds-appbar {
    position: sticky;
    z-index: 15;
    top: 0;
    grid-template-columns: minmax(0, 1fr) auto;
    padding: var(--space-1);
  }

  .ds-project-copy span,
  .ds-revision,
  .ds-icon-button {
    display: none;
  }

  .ds-project-copy strong {
    max-width: 42vw;
  }

  .ds-domain-tabs button {
    min-height: 34px;
  }

  .ds-commandbar {
    position: sticky;
    z-index: 14;
    top: 84px;
    min-height: auto;
    flex-wrap: wrap;
    padding: var(--space-1);
  }

  .ds-toolgroup {
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-toolgroup::-webkit-scrollbar {
    display: none;
  }

  .ds-toolgroup button {
    flex: none;
    min-height: 34px;
  }

  .ds-viewcontrols {
    width: 100%;
    margin-left: 0;
    justify-content: space-between;
  }

  .ds-dimension-switch {
    flex: none;
  }

  .ds-dimension-switch button {
    min-height: 32px;
  }

  .ds-segment {
    min-width: 0;
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-segment::-webkit-scrollbar {
    display: none;
  }

  .ds-segment button {
    flex: 1;
    min-height: 32px;
  }

  .ds-quality {
    flex: none;
  }

  .ds-quality button {
    min-height: 32px;
  }

  .ds-workspace {
    min-height: 0;
    display: flex;
    overflow: visible;
  }

  .ds-tree-panel {
    position: absolute;
    z-index: 19;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(280px, 86vw);
    border-right: 1px solid var(--color-border);
    box-shadow: var(--shadow-3);
    transform: translateX(-101%);
    transition: transform var(--motion-panel) var(--ease-standard);
  }

  .ds-tree-panel.is-mobile-open {
    transform: translateX(0);
  }

  .ds-stage-column {
    width: 100%;
    min-height: 68vh;
    padding: var(--space-2);
  }

  .ds-stage {
    min-height: 56vh;
  }

  .ds-selection-chip {
    max-width: calc(100% - 56px);
  }

  .ds-selection-chip small {
    display: none;
  }

  .ds-plan-strip {
    grid-template-columns: minmax(0, 1fr) 120px;
  }

  .ds-plan-strip > .el-button {
    grid-column: 1 / -1;
    width: 100%;
  }

  .ds-statusbar {
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
  }

  .ds-statusbar strong {
    margin-left: 0;
  }

  .ds-tour-nav {
    width: calc(100% - var(--space-4));
    flex-wrap: wrap;
  }

  .ds-tour-rooms {
    order: 3;
    flex-basis: 100%;
  }

  .ds-ai-workspace {
    display: flex;
    flex-direction: column;
    overflow: visible;
  }

  .ds-ai-main {
    min-height: 64vh;
  }

  .ds-ai-context {
    min-height: 360px;
  }

  .ds-overview-project {
    grid-template-columns: 82px minmax(0, 1fr);
  }

  .ds-overview-project > .el-button {
    grid-column: 1 / -1;
  }

  .ds-overview-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 430px) {
  .ds-appbar {
    min-height: 48px;
  }

  .ds-project-pick {
    display: none;
  }

  .ds-domain-tabs button {
    padding: 0 8px;
  }

  .ds-commandbar {
    top: 80px;
  }

  .ds-quality button {
    padding: 0 6px;
  }

  .ds-stage {
    min-height: 52vh;
  }

  .ds-plan-preview {
    display: none;
  }

  .ds-plan-strip {
    grid-template-columns: 1fr;
  }

  .ds-proposal-diff {
    grid-template-columns: 1fr;
  }

  .ds-proposal-diff > div + div {
    border-left: 0;
  }
}
</style>
