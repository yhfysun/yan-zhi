<template>
  <PageFrame
    compact
    :title="frameTitle"
    :subtitle="frameSubtitle"
    :scroll="currentView !== 'local-agents'"
    :pad="currentView !== 'local-agents'"
  >
    <template #back>
      <el-button
        v-if="currentView !== 'marketplace'"
        text
        :icon="ArrowLeft"
        class="back-btn"
        @click="goToMarketplace()"
      >返回商城</el-button>
    </template>

    <template #actions v-if="currentView === 'local-agents'">
      <!-- 智能体平台默认候选池：对所有智能体生效（单个智能体未单独配时用这里） -->
      <el-button :icon="MagicStick" @click="openPools">候选池</el-button>
      <el-button
        v-if="isMobileShell"
        type="primary"
        :icon="Plus"
        circle
        class="fab-add"
        aria-label="新建智能体"
        title="新建智能体"
        @click="createAgent"
      />
      <el-button
        v-else
        type="primary"
        :icon="Plus"
        class="fab-add"
        @click="createAgent"
      >
        <span class="fab-add-label">新建智能体</span>
      </el-button>
    </template>

    <template #toolbar>
      <SearchToolbar
        v-if="currentView === 'local-agents'"
        v-model:query="agentKeyword"
        placeholder="搜索智能体名称 / 描述 / 分类"
        :count="visibleAgents.length"
      />
      <div v-else-if="currentView === 'remote-agents'" class="remote-toolbar">
        <SearchToolbar
          v-model:query="remoteAgentKeyword"
          placeholder="搜索远程智能体名称 / 描述"
          :count="filteredRemoteAgents.length"
        />
        <el-button size="small" @click="browseAgentSource(selectedRemoteSource)">刷新列表</el-button>
      </div>
    </template>

    <!-- ===== 商城卡片入口页 ===== -->
    <template v-if="currentView === 'marketplace'">
      <MarketplaceShell title="智能体商店" subtitle="管理本地智能体，或接入远程智能体商城">
        <div class="marketplace-grid">
          <MarketplaceCard variant="local" @click="goToLocalAgents()">
            <template #icon><el-icon :size="28"><UserFilled /></el-icon></template>
            <template #title>本地智能体</template>
            <template #description>管理内置智能体和自定义创建的智能体</template>
            <template #meta>
              内置 {{ builtinCount }} 个 · 自定义 {{ customCount }} 个
            </template>
            <template #actions>
              <!-- ★ 必须自带 @click（2026-10-13 修，用户实报「这个按钮去掉都没用啊」）：
                   MarketplaceCard 的动作区是 `<div class="marketplace-card-actions" @click.stop>`，
                   `.stop` 刻意不冒泡到卡片根的 @click —— 所以动作区内的按钮**没有自己的处理器
                   就永远是死的**。同区右侧远程卡片的「浏览/测试/删除」都带 @click，只有这个漏了。 -->
              <el-button type="primary" size="small" @click="goToLocalAgents()">进入管理</el-button>
            </template>
          </MarketplaceCard>

          <MarketplaceCard
            v-for="s in agentRemoteSources"
            :key="s.id"
            variant="remote"
            @click="goToRemoteAgents(s)"
          >
            <template #icon><el-icon :size="28"><Monitor /></el-icon></template>
            <template #title>
              {{ s.name }}
              <span class="connect-dot" :class="s.status || 'unknown'"></span>
            </template>
            <template #description>{{ s.base_url }}</template>
            <template #meta>
              <el-tag size="small" :type="s.enabled ? 'success' : 'info'">
                {{ s.enabled ? '启用' : '禁用' }}
              </el-tag>
            </template>
            <template #actions>
              <el-button size="small" text @click="browseAgentSource(s)">浏览</el-button>
              <el-button size="small" text @click="testAgentSource(s.id)">测试</el-button>
              <el-button size="small" text type="danger" @click="delAgentSource(s.id)">删除</el-button>
            </template>
          </MarketplaceCard>

          <MarketplaceCard variant="add" @click="showAgentSourceForm = true">
            <template #icon><el-icon :size="28"><Plus /></el-icon></template>
            <template #title>添加远程商城</template>
            <template #description>接入远程智能体商城</template>
          </MarketplaceCard>
        </div>

        <MarketplaceEmpty
          v-if="agentRemoteSources.length === 0 && !loading"
          description="暂无远程商城源，点击上方卡片添加"
          :image-size="80"
        />
      </MarketplaceShell>
    </template>

    <!-- ===== 本地智能体列表页 ===== -->
    <template v-if="currentView === 'local-agents'">
      <div class="agents-layout">
        <!-- 分类侧栏：按自定义分类标签分组筛选 -->
        <aside class="cat-sidebar" v-if="!loading">
          <div class="cat-sidebar-title">分类</div>
          <div class="cat-side-item" :class="{ active: selectedCategory === '' }" @click="selectedCategory = ''">
            全部<span class="cat-side-count">{{ store.agents.length }}</span>
          </div>
          <div
            v-for="c in categories"
            :key="c.key"
            class="cat-side-item"
            :class="{ active: selectedCategory === c.key }"
            @click="selectedCategory = c.key"
          >{{ c.label }}<span class="cat-side-count">{{ c.count }}</span></div>
        </aside>

        <div class="agents-content" v-loading="loading">
          <div class="agents-scroll">
          <template v-if="loading">
            <el-skeleton v-for="n in 4" :key="n" animated style="padding:16px">
              <template #template><el-skeleton-item variant="text" style="width:60%" /><el-skeleton-item variant="text" style="width:40%" /><el-skeleton-item variant="rect" style="height:40px;margin-top:8px" /></template>
            </el-skeleton>
          </template>
          <div v-for="g in groupedAgents" :key="g.key" class="agent-cat">
            <span
              class="cat-tag"
              :class="{ collapsed: agentCollapsed[g.key] }"
              @click="toggleAgentCat(g.key)"
            ><el-icon class="cat-tag-arrow"><ArrowRight v-if="agentCollapsed[g.key]" /><ArrowDown v-else /></el-icon>{{ g.label }}</span>
            <div v-show="!agentCollapsed[g.key]" class="agent-grid">
              <el-card
                v-for="agent in g.agents"
                :key="agent.id"
                class="agent-card"
                :class="{ 'is-default': agent.isDefault }"
                shadow="hover"
              >
                <div class="agent-card-head" @click="openAgent(agent)">
                  <div class="agent-avatar"><AgentAvatar :id="agent.id" :name="agent.name" :avatar="agent.avatar" :icon-size="22" /></div>
                  <div class="agent-info">
                    <div class="agent-name">
                      <el-icon v-if="agent.isDefault" class="lock-icon"><Lock /></el-icon>
                      {{ agent.name }}
                    </div>
                    <div class="agent-desc">{{ agent.description || '暂无描述' }}</div>
                  </div>
                </div>
                <div class="agent-meta">
                  <el-tag v-if="agent.agentKind === 'sub'" size="small" type="warning">子智能体</el-tag>
                  <el-tag v-else size="small" type="success">主智能体</el-tag>
                  <el-tag v-if="agent.category" size="small" type="info">{{ agent.category }}</el-tag>
                  <el-tag size="small" type="info">{{ agent.workflow.nodes.length }} 节点</el-tag>
                  <el-tag size="small" type="info">{{ agent.workflow.edges.length }} 连线</el-tag>
                  <span class="agent-time">{{ formatTime(agent.updatedAt) }}</span>
                </div>
                <div class="agent-actions" @click.stop>
                  <el-button text size="small" :icon="EditPen" @click="openAgent(agent)">编辑</el-button>
                  <el-button v-if="agent.type === 'workflow'" text size="small" :icon="Setting" @click="openCanvas(agent.id)">设计</el-button>
                  <el-button v-if="!agent.isDefault && !agent.isBuiltin" text size="small" type="danger" :icon="Delete" @click="remove(agent)">删除</el-button>
                </div>
              </el-card>
            </div>
          </div>
          <el-empty v-if="!loading && store.agents.length === 0" description="还没有智能体，点击右上角新建">
            <el-button type="primary" :icon="Plus" @click="createAgent">立即创建</el-button>
          </el-empty>
          <!-- 有数据但被搜索/分类筛空：给出复位入口，避免看着像"页面坏了" -->
          <el-empty
            v-else-if="!loading && visibleAgents.length === 0"
            description="没有匹配的智能体，换个关键字或分类试试"
            :image-size="60"
          >
            <el-button v-if="agentKeyword" size="small" @click="agentKeyword = ''">清空搜索</el-button>
            <el-button v-if="selectedCategory" size="small" @click="selectedCategory = ''">查看全部</el-button>
          </el-empty>
          </div>
        </div>

        <!-- 右侧详情（2026-11-02，P1-2）：宽屏编辑走容器而不是弹窗，宽度可拖拽并记忆 -->
        <template v-if="detailOpen">
          <div class="rs-handle" @mousedown="detailR.startDrag($event, 'right')"></div>
          <aside class="agent-detail-pane" :style="{ width: detailW + 'px' }">
            <header class="agent-detail-head">
              <span class="agent-detail-title">{{ detailAgent?.name || '智能体' }}</span>
              <el-button text :icon="Close" title="关闭详情" @click="closeDetail" />
            </header>
            <AgentEditForm
              v-if="detailAgent"
              ref="detailFormRef"
              :agent="detailAgent"
              @close="closeDetail"
              @saved="onDetailSaved"
              @deleted="onDetailDeleted"
            />
            <footer class="agent-detail-foot">
              <el-button v-if="canDeleteDetail" type="danger" plain :disabled="!detailFormRef" @click="detailFormRef?.remove()">删除</el-button>
              <el-button v-if="canResetDetail" plain :disabled="!detailFormRef" @click="detailFormRef?.reset()">恢复默认</el-button>
              <span class="agent-detail-gap"></span>
              <el-button @click="closeDetail">关闭</el-button>
              <el-button type="primary" :disabled="!detailFormRef" @click="detailFormRef?.save()">保存</el-button>
            </footer>
          </aside>
        </template>
      </div>
    </template>

    <!-- ===== 远程智能体列表页 ===== -->
    <template v-if="currentView === 'remote-agents'">
      <div v-if="filteredRemoteAgents.length === 0 && remoteAgentKeyword.trim()" style="padding: 40px 0; text-align: center; color: var(--color-text-secondary);">
        没有匹配的远程智能体
      </div>

      <div v-else-if="remoteAgentItems.length === 0" style="padding: 40px 0; text-align: center; color: var(--color-text-secondary);">
        该远程商城暂无可用智能体
      </div>

      <div v-else class="agent-grid">
        <el-card v-for="item in filteredRemoteAgents" :key="item.id" class="agent-card remote-agent-card" shadow="hover">
          <div class="agent-card-head">
            <div class="agent-avatar remote-avatar"><AgentAvatar :id="item.id" :name="item.name" :avatar="(item as any).avatar" :icon-size="22" /></div>
            <div class="agent-info">
              <div class="agent-name">{{ item.name }}</div>
              <div class="agent-desc">{{ item.description || '暂无描述' }}</div>
            </div>
          </div>
          <div class="agent-meta">
            <span class="agent-time">v{{ item.version || 1 }}</span>
          </div>
          <div class="agent-actions">
            <el-button size="small" type="primary" @click="installRemoteAgent(item.id)">复制到本地</el-button>
          </div>
        </el-card>
      </div>
    </template>

    <!-- 远程商城源添加弹窗：统一 FormDialog（取消/保存底栏由组件默认渲染） -->
    <FormDialog v-model="showAgentSourceForm" title="添加远程智能体商城" width="480px" @submit="addAgentSource">
      <el-form label-width="80px">
        <el-form-item label="名称"><el-input v-model="agentSourceForm.name" placeholder="如: 官方智能体源" /></el-form-item>
        <el-form-item label="URL"><el-input v-model="agentSourceForm.baseUrl" placeholder="http://192.168.1.100:3001" /></el-form-item>
        <el-form-item label="认证">
          <el-select v-model="agentSourceForm.authType">
            <el-option label="无认证" value="none" />
            <el-option label="Bearer Token" value="bearer" />
            <el-option label="API Key" value="api-key" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="agentSourceForm.authType !== 'none'" label="凭证">
          <el-input v-model="agentSourceForm.authValue" :placeholder="agentSourceForm.authType === 'bearer' ? 'Token' : 'API Key'" />
        </el-form-item>
      </el-form>
    </FormDialog>

    <!-- 智能体平台默认候选池（model-candidate-pools）：四槽位有序多选，对该平台下**所有智能体**生效 -->
    <el-dialog v-model="showPools" title="智能体平台候选池" width="600px" destroy-on-close>
      <div class="pool-dialog-hint">
        这里配的是<strong>所有智能体</strong>的默认候选池（跨模型平台可选）。某个智能体自己配了池就用它自己的；
        都没配再回退「设置 → 通用」的全局默认池。顺序即优先级，第一个是首选。
      </div>
      <el-form label-width="80px">
        <el-form-item label="路由策略">
          <div class="pool-routing-control">
            <el-radio-group v-model="poolForm.routing" size="small">
              <el-radio-button
                v-for="option in MODEL_ROUTING_OPTIONS"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </el-radio-button>
            </el-radio-group>
            <span class="pool-routing-hint">{{ MODEL_ROUTING_OPTIONS.find(o => o.value === poolForm.routing)?.tip }}</span>
          </div>
        </el-form-item>
        <el-form-item v-for="slot in POOL_SLOTS" :key="slot" :label="POOL_LABELS[slot]">
          <el-select
            v-model="poolForm[slot]"
            :placeholder="`${POOL_LABELS[slot]}候选：可多选，顺序即优先级`"
            filterable clearable multiple collapse-tags style="width:100%"
          >
            <el-option-group v-for="g in poolSlotGroups[slot]" :key="g.platformId" :label="g.platformName">
              <el-option
                v-for="m in g.models"
                :key="m.id"
                :label="poolOptionLabel(m, modelPoolStore.healthByModelId[m.id]?.state)"
                :value="m.id"
              />
            </el-option-group>
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showPools = false">取消</el-button>
        <el-button type="primary" :loading="poolSaving" @click="savePools">保存</el-button>
      </template>
    </el-dialog>

    <AgentEditDialog v-model="showEdit" :agent="editing" @saved="onSaved" @deleted="onDeleted" />
  </PageFrame>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Plus, EditPen, Delete, Setting, Lock, ArrowLeft, UserFilled, Monitor, ArrowRight, ArrowDown, MagicStick, Close } from '@element-plus/icons-vue';
import { ElMessageBox, ElMessage } from 'element-plus';
import { useAgentStore } from '../stores/agent';
import { useModelPoolStore, usePlatformStore } from '../stores';
import {
  POOL_SLOTS, POOL_LABELS, MODEL_ROUTING_OPTIONS, groupModelsForSlot, poolModelsOf, poolOptionLabel,
} from '../utils/model-pools';
import { api } from '../api/client';
import { waitForBackend } from '../api/backend-ready';
import type { Agent, ModelPools } from '@yan-zhi/shared';
import AgentAvatar from '../components/AgentAvatar.vue';
import AgentEditDialog from '../components/AgentEditDialog.vue';
import AgentEditForm from '../components/AgentEditForm.vue';
import { useResizable } from '../composables/useResizable';
import FormDialog from '../components/FormDialog.vue';
import MarketplaceShell from '../components/marketplace/MarketplaceShell.vue';
import MarketplaceCard from '../components/marketplace/MarketplaceCard.vue';
import MarketplaceEmpty from '../components/marketplace/MarketplaceEmpty.vue';
import PageFrame from '../components/common/PageFrame.vue';
import SearchToolbar from '../components/common/SearchToolbar.vue';
import { useMobileShell } from '../composables/useMobileShell';

const router = useRouter();
const route = useRoute();
const store = useAgentStore();
const isMobileShell = useMobileShell();
const platformStore = usePlatformStore();
const modelPoolStore = useModelPoolStore();

// ===== 智能体平台默认候选池（model-candidate-pools）=====
// ★ 这一层不是「模型平台」（/models = 百炼/agnes 这类供应商），而是「智能体平台」的默认池：
//   对所有智能体生效、跨供应商可选。见 services/model-pools.ts 文件头。
const showPools = ref(false);
const poolSaving = ref(false);
const poolForm = ref<ModelPools>({ llm: [], vision: [], image: [], video: [], routing: 'priority' });
/** 各槽位可选模型（跨所有平台，按平台分组）；数据源走 modelPoolStore 的独立全量清单
 *  （platformStore.models 会被 loadModels(pid) 整体替换成单平台清单而变空） */
const poolSlotGroups = computed(() => {
  const src = poolModelsOf(modelPoolStore, platformStore.models);
  const out: Record<string, ReturnType<typeof groupModelsForSlot>> = {};
  for (const slot of POOL_SLOTS) {
    out[slot] = groupModelsForSlot(src, platformStore.platforms, slot);
  }
  return out;
});
async function openPools() {
  await Promise.all([
    modelPoolStore.ensureModels().catch(() => {}),
    modelPoolStore.loadHealth().catch(() => {}),
    platformStore.platformsLoaded ? Promise.resolve() : platformStore.loadPlatforms().catch(() => {}),
  ]);
  await modelPoolStore.load().catch(() => {});
  const p = modelPoolStore.agentPlatformPools;
  poolForm.value = {
    llm: [...(p.llm || [])], vision: [...(p.vision || [])],
    image: [...(p.image || [])], video: [...(p.video || [])],
    routing: p.routing || 'priority',
  };
  showPools.value = true;
}
async function savePools() {
  poolSaving.value = true;
  try {
    const err = await modelPoolStore.saveAgentPlatform(poolForm.value as any);
    if (err) ElMessage.error(err);
    else { ElMessage.success('智能体平台候选池已保存'); showPools.value = false; }
  } finally { poolSaving.value = false; }
}

const loading = ref(false);
const showEdit = ref(false);
const editing = ref<Agent | null>(null);

// 视图状态：marketplace | local-agents | remote-agents
const currentView = ref<'marketplace' | 'local-agents' | 'remote-agents'>('marketplace');

// 远程智能体商城
const showAgentSourceForm = ref(false);
const agentRemoteSources = ref<any[]>([]);
const remoteAgentItems = ref<any[]>([]);
/** 远程商城列表关键字搜索（远程源一次可返回几十上百个智能体） */
const remoteAgentKeyword = ref('');
const filteredRemoteAgents = computed(() => {
  const kw = remoteAgentKeyword.value.trim().toLowerCase();
  if (!kw) return remoteAgentItems.value;
  return remoteAgentItems.value.filter((it: any) =>
    (it.name || '').toLowerCase().includes(kw)
    || (it.description || '').toLowerCase().includes(kw),
  );
});
const selectedRemoteSource = ref<any>(null);
const agentSourceForm = ref({ name: '', baseUrl: '', authType: 'none', authValue: '' });

/** PageFrame 页头：商城入口页保留 MarketplaceShell 自己的标题，管理页交给统一骨架 */
const frameTitle = computed(() => {
  if (currentView.value === 'local-agents') return '本地智能体';
  if (currentView.value === 'remote-agents') return selectedRemoteSource.value?.name || '远程商城';
  return '';
});
const frameSubtitle = computed(() => {
  if (currentView.value === 'local-agents') return '内置智能体与自定义创建的智能体';
  if (currentView.value === 'remote-agents') return selectedRemoteSource.value?.base_url || '';
  return '';
});

// 统计：内置 = 默认助理 + 内置标记（pageAgent / 数据查询分析助手）
const builtinCount = computed(() => store.agents.filter((a) => a.isDefault || a.isBuiltin).length);
const customCount = computed(() => store.agents.filter((a) => !a.isDefault && !a.isBuiltin).length);

// ---- 本地智能体分类分组 ----
interface AgentGroup { key: string; label: string; agents: Agent[]; }
// 自定义分类标签筛选（侧栏）：'' = 全部；'__uncat__' = 未分类
const selectedCategory = ref('');
// 关键字搜索（名称 / 描述 / 分类），与侧栏分类 AND
const agentKeyword = ref('');
const categories = computed(() => {
  const map = new Map<string, number>();
  let uncat = 0;
  for (const a of store.agents) {
    const c = (a.category || '').trim();
    if (c) map.set(c, (map.get(c) || 0) + 1);
    else uncat += 1;
  }
  const items = [...map.entries()]
    .map(([label, count]) => ({ key: label, label, count }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  if (uncat) items.push({ key: '__uncat__', label: '未分类', count: uncat });
  return items;
});
const visibleAgents = computed(() => {
  // 关键字搜索收口在这里（分类筛选的唯一入口）：侧栏分类与搜索词是 AND 关系
  const kw = agentKeyword.value.trim().toLowerCase();
  const hit = (a: Agent) => !kw
    || (a.name || '').toLowerCase().includes(kw)
    || (a.description || '').toLowerCase().includes(kw)
    || (a.category || '').toLowerCase().includes(kw);
  let list = store.agents;
  if (selectedCategory.value === '__uncat__') list = list.filter((a) => !(a.category || '').trim());
  else if (selectedCategory.value) list = list.filter((a) => (a.category || '').trim() === selectedCategory.value);
  return list.filter(hit);
});
const groupedAgents = computed<AgentGroup[]>(() => {
  const builtin: Agent[] = [];
  const main: Agent[] = [];
  const sub: Agent[] = [];
  for (const a of visibleAgents.value) {
    if (a.isDefault || a.isBuiltin) builtin.push(a);
    else if (a.agentKind === 'sub') sub.push(a);
    else main.push(a);
  }
  const groups: AgentGroup[] = [];
  if (builtin.length) groups.push({ key: 'builtin', label: `内置智能体（${builtin.length}）`, agents: builtin });
  if (main.length) groups.push({ key: 'main', label: `主智能体（${main.length}）`, agents: main });
  if (sub.length) groups.push({ key: 'sub', label: `子智能体（${sub.length}）`, agents: sub });
  return groups;
});
const agentCollapsed = reactive<Record<string, boolean>>({});
function toggleAgentCat(key: string) { agentCollapsed[key] = !agentCollapsed[key]; }

// 视图切换
function goToMarketplace() {
  currentView.value = 'marketplace';
  remoteAgentItems.value = [];
  selectedRemoteSource.value = null;
}
function goToLocalAgents() {
  currentView.value = 'local-agents';
}
function goToRemoteAgents(source: any) {
  currentView.value = 'remote-agents';
  selectedRemoteSource.value = source;
  browseAgentSource(source);
}

async function loadAgentRemoteSources() {
  try { const r = await api.get<any[]>('/agent-marketplace'); agentRemoteSources.value = (r as any).data || []; } catch {}
}
async function addAgentSource() {
  if (!agentSourceForm.value.name || !agentSourceForm.value.baseUrl) { ElMessage.warning('名称和 URL 为必填项'); return; }
  const authConfig: any = {};
  if (agentSourceForm.value.authType === 'bearer') authConfig.token = agentSourceForm.value.authValue;
  else if (agentSourceForm.value.authType === 'api-key') authConfig.apiKey = agentSourceForm.value.authValue;
  await api.post('/agent-marketplace', { name: agentSourceForm.value.name, baseUrl: agentSourceForm.value.baseUrl, authType: agentSourceForm.value.authType, authConfig });
  showAgentSourceForm.value = false; await loadAgentRemoteSources(); ElMessage.success('已添加');
}
async function testAgentSource(id: string) {
  const r = await api.post<any>(`/agent-marketplace/${id}/test`);
  const payload: any = (r as any).error ? { ok: false, error: (r as any).error } : ((r as any).data ?? r);
  ElMessage[payload.ok ? 'success' : 'error'](payload.ok ? '连接成功' : (payload.error || '连接失败'));
}
async function delAgentSource(id: string) {
  try { await ElMessageBox.confirm('删除该远程源？', '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' }); await api.delete(`/agent-marketplace/${id}`); await loadAgentRemoteSources(); ElMessage.success('已删除'); } catch {}
}
async function browseAgentSource(s: any) {
  selectedRemoteSource.value = s;
  const r = await api.get<any>(`/agent-marketplace/${s.id}/agents`);
  if (r && 'error' in r) { ElMessage.error((r as any).error || '获取远程智能体列表失败'); return; }
  remoteAgentItems.value = r?.data?.items || [];
}
async function installRemoteAgent(agentId: string) {
  if (!selectedRemoteSource.value) return;
  const r = await store.installFromMarketplace(selectedRemoteSource.value.id, agentId);
  if (r.ok) ElMessage.success('已复制到本地');
  else ElMessage.error(r.error || '安装失败');
}

onMounted(async () => {
  // ★ 与 useChat 同口径：`loadAgents` 自身没有重试，后端未就绪时会**静默清空**成 []
  //   （2026-09-22 实测：冷启动下 agents 永久为 0）。这里先等就绪。
  await waitForBackend();
  loading.value = true;
  try { await store.loadAgents(); } finally { loading.value = false; }
  await loadAgentRemoteSources();
  // 从画布等页面返回时通过 query.view 恢复子视图（本地智能体/远程商城），默认停留在商城首页
  restoreViewFromQuery();
});

/** 按 route.query.view 恢复页内子视图 */
function restoreViewFromQuery() {
  const view = route.query.view;
  if (view === 'local-agents') {
    currentView.value = 'local-agents';
    return;
  }
  if (view === 'remote-agents') {
    const sourceId = String(route.query.source || '');
    const source = agentRemoteSources.value.find((s: any) => s.id === sourceId);
    if (source) {
      goToRemoteAgents(source);
      return;
    }
  }
  currentView.value = 'marketplace';
}

function formatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function openCanvas(id: string) {
  router.push(`/agents/${id}`);
}

function createAgent() {
  editing.value = null;
  showEdit.value = true;
}

function editAgent(agent: Agent) {
  editing.value = agent;
  showEdit.value = true;
}

function onSaved(_id: string) {
  showEdit.value = false;
}

function onDeleted(_id: string) {
  showEdit.value = false;
}

// ===== 列表 + 右侧详情（P1-2，2026-11-02）=====
// 宽屏（>=1100）点卡片/编辑进右侧容器；窄屏仍走弹窗，避免详情把列表挤没。
const wide = ref(typeof window !== 'undefined' ? window.innerWidth >= 1100 : true);
function syncWide() { wide.value = window.innerWidth >= 1100; }
onMounted(() => window.addEventListener('resize', syncWide));
onUnmounted(() => window.removeEventListener('resize', syncWide));

const detailAgentId = ref('');
const detailAgent = computed(() => store.agents.find((a) => a.id === detailAgentId.value) || null);
const detailOpen = computed(() => wide.value && !!detailAgentId.value && !!detailAgent.value);
const canDeleteDetail = computed(() => !!detailAgent.value && !detailAgent.value.isDefault && !detailAgent.value.isBuiltin);
const canResetDetail = computed(() => !!detailAgent.value && !!(detailAgent.value.isBuiltin || detailAgent.value.isDefault));
const detailR = useResizable('agents_detail', 560, 380, 920);
const { width: detailW } = detailR;
const detailFormRef = ref<InstanceType<typeof AgentEditForm> | null>(null);
function closeDetail() { detailAgentId.value = ''; }
function onDetailSaved() { /* 保存后 store 已更新，详情保持打开便于继续调 */ }
function onDetailDeleted() { closeDetail(); }

/** 卡片/编辑入口：工作流仍进画布；宽屏进右侧详情，窄屏弹窗 */
function openAgent(agent: Agent) {
  if (agent.type === 'workflow') { openCanvas(agent.id); return; }
  if (wide.value) { detailAgentId.value = agent.id; return; }
  editAgent(agent);
}

async function remove(agent: Agent) {
  await ElMessageBox.confirm(`确定删除智能体「${agent.name}」？此操作不可恢复。`, '确认删除', {
    type: 'warning',
    confirmButtonClass: 'yz-confirm-danger',
  });
  await store.deleteAgent(agent.id);
  ElMessage.success('已删除');
}
</script>

<style scoped>
/* .page / .page-header / .page-title / .page-sub come from App.vue global */
.page-sub.mono { font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 12px; overflow-wrap: anywhere; } /* base_url 长串断词 */
/* 页头右侧按钮组（候选池 + 新建智能体）：改为弹性行内排布，避免两个按钮各占一行 */
.header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
/* 候选池弹窗顶部说明（说明"对所有智能体生效"，避免与"模型平台"混淆） */
.pool-dialog-hint {
  margin-bottom: 14px; padding: 10px 12px; border-radius: 8px;
  background: var(--el-fill-color-light); color: var(--el-text-color-regular);
  font-size: 12px; line-height: 1.7;
}
.pool-routing-control { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; width: 100%; }
.pool-routing-hint { font-size: 12px; line-height: 1.5; color: var(--el-text-color-secondary); }

/* ===== 返回导航 ===== */
.back-header { display: flex; align-items: flex-start; gap: 12px; }
.back-btn { flex-shrink: 0; margin-top: 2px; }

/* ===== 商城卡片网格（入口层） ===== */
.marketplace-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 20px;
}
.connect-dot {
  display: inline-block; width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
}
.connect-dot.connected { background: #22c55e; box-shadow: 0 0 6px rgba(34, 197, 94, 0.5); }
.connect-dot.disconnected,
.connect-dot.unknown { background: #94a3b8; }

/* ===== 智能体列表：侧栏 + 内容布局 ===== */
/* PageFrame 已承担页头/工具条与页面留白，这里只负责两栏自身撑满剩余高度 */
.agents-layout { display: flex; gap: 16px; align-items: stretch; height: 100%; padding: 0 36px 24px; }
.cat-sidebar {
  flex-shrink: 0; width: 168px;
  display: flex; flex-direction: column; gap: 4px;
  padding: 10px 8px;
  background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: var(--radius-md);
  height: 100%; overflow-y: auto;
}
.cat-sidebar-title { font-size: 11px; font-weight: 700; color: var(--color-text-secondary); text-transform: uppercase; padding: 2px 8px 6px; }
.cat-side-item {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 7px 10px; border-radius: 8px; cursor: pointer; user-select: none;
  font-size: 13px; color: var(--color-text-secondary); transition: all 0.15s;
}
.cat-side-item:hover { background: rgba(99,102,241,0.06); color: var(--color-text); }
.cat-side-item.active { background: rgba(99,102,241,0.12); color: var(--color-primary); font-weight: 600; }
.cat-side-count { font-size: 11px; font-weight: 600; color: var(--color-text-secondary); background: color-mix(in srgb, var(--color-text) 6%, transparent); border-radius: 8px; padding: 0 6px; }
.cat-side-item.active .cat-side-count { color: var(--color-primary); background: rgba(99,102,241,0.15); }
/* 列表区独立滚动：搜索条固定在顶部，滚动只发生在卡片区（筛选条不被内容顶走） */
.agents-content { flex: 1; min-width: 0; display: flex; flex-direction: column; height: 100%; min-height: 0; }

/* ===== 右侧详情（P1-2）：列表保持可滚，详情独立滚动 ===== */
.agent-detail-pane {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
  overflow: hidden;
}
.agent-detail-head {
  flex: 0 0 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border);
}
.agent-detail-title {
  font-size: 12.5px; font-weight: 600; color: var(--color-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.agent-detail-head .el-button { margin-left: auto; }
.agent-detail-pane :deep(.aef-root) { flex: 1; min-height: 0; height: auto; }
.agent-detail-foot {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--color-border);
}
.agent-detail-gap { flex: 1; }
.agents-scroll { flex: 1; min-height: 0; overflow-y: auto; padding-right: 2px; }

/* ===== 智能体卡片网格 ===== */
.agent-cat { margin-bottom: 14px; }
.cat-tag {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 12px; margin-bottom: 8px;
  font-size: 13px; font-weight: 600; color: var(--color-text);
  cursor: pointer; user-select: none;
  background: transparent; border: 1px solid var(--color-border-light);
  background-image: var(--skin-cat-tag-pattern, none); background-size: var(--skin-pattern-size, auto); background-repeat: var(--skin-pattern-repeat, repeat); background-position: center;
  border-radius: 16px; transition: all 0.15s;
}
.cat-tag:hover { border-color: var(--color-primary); color: var(--color-primary); }
.cat-tag.collapsed { opacity: 0.5; }
.cat-tag-arrow { font-size: 12px; flex-shrink: 0; }
.agent-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 20px; }
.agent-card {
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
  transition: transform 0.2s, box-shadow 0.2s;
}
.agent-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 25px rgba(0, 0, 0, 0.06);
  border-color: var(--glass-border-strong);
}
.agent-card.is-default { border-color: rgba(59, 130, 246, 0.25); }
.agent-card-head { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; }
.agent-avatar {
  width: 48px; height: 48px; border-radius: 12px;
  background: linear-gradient(135deg, #8B5CF6, #6366F1);
  color: white; display: flex; align-items: center; justify-content: center;
  font-weight: 700; flex-shrink: 0;
}
.agent-avatar.remote-avatar {
  background: linear-gradient(135deg, #22c55e, #10b981);
}
.agent-info { flex: 1; min-width: 0; }
.agent-name {
  font-weight: 600; font-size: 15px;
  display: flex; align-items: center; gap: 4px;
}
.agent-name .lock-icon { font-size: 12px; color: var(--color-text-secondary); }
.agent-desc { font-size: 12px; color: var(--color-text-secondary); margin: 4px 0 0; line-height: 1.4; }
.agent-meta { display: flex; align-items: center; gap: 6px; margin: 12px 0 8px; flex-wrap: wrap; }
.agent-time { font-size: 11px; color: var(--color-text-secondary); margin-left: auto; }
.agent-actions { display: flex; flex-wrap: wrap; gap: 4px; border-top: 1px solid var(--color-border-light); padding-top: 8px; }
.agent-actions .el-button + .el-button { margin-left: 0; }

/* ===== 远程工具条 ===== */
.remote-toolbar { display: flex; align-items: center; gap: 8px; }
.remote-toolbar :deep(.st-bar) { flex: 1; min-width: 0; }

@media (max-width: 767px) {
  .marketplace-grid, .agent-grid { grid-template-columns: 1fr; gap: 12px; }
  .agents-layout { flex-direction: column; gap: 10px; height: auto; padding: 0 16px 16px; }
  .cat-sidebar {
    width: 100%;
    height: auto;
    max-height: none;
    position: static;
    flex-direction: row;
    flex-wrap: nowrap;
    gap: 8px;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .cat-sidebar::-webkit-scrollbar { display: none; }
  .cat-sidebar-title { display: none; }
  .cat-side-item {
    flex: 0 0 auto;
    min-height: 40px;
    padding: 7px 12px;
    border: 1px solid var(--color-border-light);
    border-radius: 999px;
    background: var(--color-surface);
    white-space: nowrap;
  }
  .agents-content { height: auto; }
  .agents-scroll { overflow: visible; }
  .sub-header { flex-wrap: wrap; gap: 10px; }
  .sub-header-info { width: 100%; }
  .agent-actions { flex-wrap: wrap; }
}

</style>
