<template>
  <div class="canvas-page">
    <!-- 顶部工具栏 -->
    <header class="toolbar">
      <div class="toolbar-left">
        <el-button :icon="ArrowLeft" text @click="goBack">返回</el-button>
        <el-divider direction="vertical" />
        <el-input v-model="agent.name" class="title-input" size="small" @input="markDirty" />
      </div>
      <div class="toolbar-right">
        <el-tag v-if="dirty" size="small" type="warning">未保存</el-tag>
        <el-button :icon="Document" size="small" @click="save">保存</el-button>
        <el-button type="primary" :icon="CaretRight" size="small" :loading="store.running" @click="run">运行</el-button>
        <el-button v-if="isMobile" class="palette-toggle-btn" size="small" circle @click="paletteOpen = !paletteOpen">
          <el-icon :size="16"><Grid /></el-icon>
        </el-button>
        <el-button v-if="isMobile" class="inspector-toggle-btn" size="small" circle @click="inspectorOpen = !inspectorOpen">
          <el-icon :size="16"><Setting /></el-icon>
        </el-button>
      </div>
    </header>

    <div class="canvas-body">
      <!-- 移动端节点库遮罩 -->
      <div v-if="isMobile && paletteOpen" class="palette-overlay" @click="paletteOpen = false"></div>
      <!-- 左侧节点库 -->
      <aside class="palette" :class="{ 'palette-open': paletteOpen }">
        <div class="palette-title">节点库</div>
        <div
          v-for="g in nodePalette"
          :key="g.type"
          class="palette-item"
          draggable="true"
          @dragstart="onDragStart($event, g.type)"
          @click="addNode(g.type)"
        >
          <div class="palette-icon" :style="{ background: g.color }"><component :is="g.icon" /></div>
          <div class="palette-text">
            <div class="palette-name">{{ g.name }}</div>
            <div class="palette-desc">{{ g.desc }}</div>
          </div>
        </div>
        <div class="palette-tip">点击或拖拽到画布添加</div>
      </aside>

      <!-- 中间画布 -->
      <main class="flow-wrap" @drop="onDrop" @dragover.prevent>
        <VueFlow
          v-model:nodes="vfNodes"
          v-model:edges="vfEdges"
          :node-types="(nodeTypes as any)"
          :default-viewport="{ x: 0, y: 0, zoom: 0.9 }"
          fit-view-on-init
          @nodes-change="onNodesChange"
          @edges-change="onEdgesChange"
          @node-click="onNodeClick"
          @pane-click="selectedNodeId = ''"
        >
          <template #background>
            <div class="grid-bg" />
          </template>
        </VueFlow>
        <!-- 自定义缩放控件 -->
        <div class="flow-controls">
          <el-button size="small" circle @click="zoomIn">+</el-button>
          <el-button size="small" circle @click="zoomOut">−</el-button>
          <el-button size="small" circle @click="fitView">⤢</el-button>
        </div>
      </main>

      <!-- 右侧属性面板 -->
      <!-- 移动端遮罩 -->
      <div v-if="isMobile && inspectorOpen" class="inspector-overlay" @click="inspectorOpen = false"></div>
      <aside class="inspector" :class="{ 'inspector-open': inspectorOpen }">
        <div class="inspector-title">{{ selectedNode ? '节点属性' : '智能体设置' }}</div>
        <div v-if="!selectedNode" class="inspector-empty">
          <el-form label-position="top" size="small">
            <el-form-item label="描述">
              <el-input v-model="agent.description" type="textarea" :rows="3" @input="markDirty" />
            </el-form-item>
            <el-form-item label="运行入参（JSON）">
              <el-input v-model="inputsText" type="textarea" :rows="4" placeholder='{"topic":"hello"}' />
            </el-form-item>
            <el-alert type="info" :closable="false" show-icon>
              选中节点可编辑其配置；点击空白处回到智能体设置
            </el-alert>
          </el-form>
        </div>
        <div v-else class="inspector-form">
          <el-form label-position="top" size="small">
            <el-form-item label="节点 ID">
              <el-input :model-value="selectedNode.id" disabled />
            </el-form-item>

            <!-- LLM 节点 -->
            <template v-if="selectedNode.type === 'llm'">
              <el-form-item label="平台">
                <el-select v-model="cfg.platformId" placeholder="选择平台" @change="onPlatformChange">
                  <el-option v-for="p in platforms" :key="p.id" :label="p.name" :value="p.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="模型">
                <el-select v-model="cfg.modelId" placeholder="选择模型">
                  <el-option v-for="m in filteredModels" :key="m.id" :label="m.alias || m.modelId" :value="m.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="系统提示词">
                <el-input v-model="cfg.systemPrompt" type="textarea" :rows="4" />
              </el-form-item>
              <el-form-item label="temperature">
                <el-slider v-model="cfg.temperature" :min="0" :max="2" :step="0.1" show-input />
              </el-form-item>
              <el-form-item label="maxTokens">
                <el-input-number v-model="cfg.maxTokens" :min="1" :max="32768" />
              </el-form-item>
            </template>

            <!-- Tool 节点 -->
            <template v-else-if="selectedNode.type === 'tool'">
              <el-form-item label="工具来源">
                <el-select v-model="cfg.toolSource" placeholder="选择来源">
                  <el-option label="MCP 工具" value="mcp" />
                  <el-option label="内置工具" value="builtin" />
                  <el-option label="自定义工具" value="custom" />
                </el-select>
              </el-form-item>
              <template v-if="cfg.toolSource === 'mcp' || !cfg.toolSource">
                <el-form-item label="MCP 服务">
                  <el-select v-model="cfg.mcpServerId" placeholder="选择服务" @change="onServerChange">
                    <el-option v-for="s in mcpServers" :key="s.id" :label="s.name" :value="s.id" />
                  </el-select>
                </el-form-item>
                <el-form-item label="工具">
                  <el-select v-model="cfg.toolName" placeholder="选择工具">
                    <el-option v-for="t in filteredTools" :key="t.name" :label="t.name" :value="t.name" />
                  </el-select>
                </el-form-item>
              </template>
              <template v-if="cfg.toolSource === 'builtin'">
                <el-form-item label="工具">
                  <el-select v-model="cfg.toolName" placeholder="选择内置工具">
                    <el-option v-for="t in builtinToolNames" :key="t" :label="t" :value="t" />
                  </el-select>
                </el-form-item>
              </template>
              <template v-if="cfg.toolSource === 'custom'">
                <el-form-item label="工具">
                  <el-select v-model="cfg.toolName" placeholder="选择自定义工具">
                    <el-option v-for="t in customToolNames" :key="t.name" :label="t.name" :value="t.name" />
                  </el-select>
                </el-form-item>
              </template>
              <el-form-item label="参数（JSON，{} 表示用上游输入）">
                <el-input v-model="cfg.argumentsText" type="textarea" :rows="4" placeholder='{}' />
              </el-form-item>
            </template>

            <!-- Input 节点 -->
            <template v-else-if="selectedNode.type === 'input'">
              <el-form-item label="输入字段（JSON Schema，可空）">
                <el-input v-model="cfg.schemaText" type="textarea" :rows="6" placeholder='{"type":"object","properties":{}}' />
              </el-form-item>
            </template>

            <!-- Output 节点 -->
            <template v-else-if="selectedNode.type === 'output'">
              <el-form-item label="输出键名">
                <el-input v-model="cfg.key" placeholder="result" />
              </el-form-item>
            </template>

            <!-- Code 节点 -->
            <template v-else-if="selectedNode.type === 'code'">
              <el-form-item label="表达式（ctx 为运行上下文）">
                <el-input v-model="cfg.expression" type="textarea" :rows="8" placeholder='return ctx.inputs.topic;' />
              </el-form-item>
              <el-alert type="warning" :closable="false" show-icon>
                代码节点用 new Function 执行，请勿运行不受信任的表达式
              </el-alert>
            </template>

            <!-- Condition 节点 -->
            <template v-else-if="selectedNode.type === 'condition'">
              <el-form-item label="条件表达式（返回 truthy/falsy）">
                <el-input v-model="cfg.expression" type="textarea" :rows="4" placeholder='return ctx.inputs.score > 0.5;' />
              </el-form-item>
              <el-alert type="info" :closable="false" show-icon>
                条件节点输出两条分支：true → sourceHandle=true，false → sourceHandle=false。连线时选择对应出口。
              </el-alert>
            </template>

            <!-- Loop 节点 -->
            <template v-else-if="selectedNode.type === 'loop'">
              <el-form-item label="最大迭代次数">
                <el-input-number v-model="cfg.maxIterations" :min="1" :max="100" />
              </el-form-item>
              <el-form-item label="迭代变量名">
                <el-input v-model="cfg.iterateKey" placeholder="item" />
              </el-form-item>
              <el-form-item label="循环体表达式（ctx.item / ctx.index 可用）">
                <el-input v-model="cfg.bodyExpr" type="textarea" :rows="6" placeholder='return ctx.item.toUpperCase();' />
              </el-form-item>
              <el-alert type="info" :closable="false" show-icon>
                上游输出需为数组；输出为每次迭代结果的数组
              </el-alert>
            </template>

            <!-- SubAgent 节点 -->
            <template v-else-if="selectedNode.type === 'sub_agent'">
              <el-form-item label="子智能体">
                <el-select v-model="cfg.subAgentId" placeholder="选择智能体" filterable>
                  <el-option
                    v-for="a in subAgents"
                    :key="a.id"
                    :label="a.name"
                    :value="a.id"
                    :disabled="a.id === agentId"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="入参映射（JSON，支持 ${ctx.xxx}）">
                <el-input v-model="cfg.inputsMappingText" type="textarea" :rows="6" placeholder='{"topic":"${ctx.inputs.topic}"}' />
              </el-form-item>
              <el-alert type="warning" :closable="false" show-icon>
                被调用的智能体须允许作为子智能体；避免循环调用
              </el-alert>
            </template>

            <!-- MemoryRead 节点 -->
            <template v-else-if="selectedNode.type === 'memory_read'">
              <el-form-item label="智能体 ID（可空）">
                <el-select v-model="cfg.agentId" placeholder="留空查全部" clearable filterable>
                  <el-option v-for="a in subAgents" :key="a.id" :label="a.name" :value="a.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="查询关键词（可空）">
                <el-input v-model="cfg.query" placeholder="如：用户偏好" />
              </el-form-item>
              <el-form-item label="topK">
                <el-input-number v-model="cfg.topK" :min="1" :max="20" />
              </el-form-item>
            </template>

            <!-- MemoryWrite 节点 -->
            <template v-else-if="selectedNode.type === 'memory_write'">
              <el-form-item label="归属智能体（可空）">
                <el-select v-model="cfg.agentId" placeholder="留空不归属" clearable filterable>
                  <el-option v-for="a in subAgents" :key="a.id" :label="a.name" :value="a.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="内容来源字段">
                <el-input v-model="cfg.contentKey" placeholder="content" />
              </el-form-item>
              <el-form-item label="标签（逗号分隔）">
                <el-input v-model="cfg.tagsText" placeholder="用户,偏好" />
              </el-form-item>
              <el-alert type="info" :closable="false" show-icon>
                上游输出为字符串则直接写入；为对象则取 contentKey 字段
              </el-alert>
            </template>

            <!-- 人工确认节点：流水线中途暂停等用户确认 -->
            <template v-else-if="selectedNode.type === 'human_confirm'">
              <el-form-item label="形态">
                <el-radio-group v-model="cfg.kind">
                  <el-radio value="ask">单问（ask）</el-radio>
                  <el-radio value="confirm">多页向导（confirm）</el-radio>
                </el-radio-group>
              </el-form-item>
              <el-form-item label="问题（单问形态）">
                <el-input v-model="cfg.question" type="textarea" :rows="2" placeholder="例：分镜脚本已生成，可以开始制作吗？" />
              </el-form-item>
              <el-form-item v-if="cfg.kind === 'confirm'" label="多页问题（每行一页）">
                <el-input
                  v-model="cfg.pagesText"
                  type="textarea"
                  :rows="3"
                  placeholder="每行一个问题"
                />
              </el-form-item>
              <el-form-item label="被打回时">
                <el-radio-group v-model="cfg.onReject">
                  <el-radio value="retry">标记打回（下游决定重做）</el-radio>
                  <el-radio value="abort">中止整条流水线</el-radio>
                </el-radio-group>
              </el-form-item>
              <el-form-item label="待确认产物（可空）">
                <el-input v-model="cfg.artifact" placeholder="例：分镜.md（会提示用户去看）" />
              </el-form-item>
              <el-alert type="info" :closable="false" show-icon>
                流水线会在此真的停下来等用户回答（刷新页面也不丢），确认后才继续 ——
                这就是「不确认走不到下一步」的机械保证。
              </el-alert>
            </template>

            <el-form-item>
              <el-button type="danger" plain :icon="Delete" size="small" @click="removeSelected">删除节点</el-button>
            </el-form-item>
          </el-form>
        </div>
      </aside>
    </div>

    <!-- 运行结果对话框 -->
    <el-dialog v-model="showRunResult" title="运行结果" width="640px" top="6vh">
      <div v-if="store.runLogs.length" class="run-logs">
        <div v-for="(log, i) in store.runLogs" :key="i" class="run-log-item" :class="log.status">
          <span class="log-time">{{ new Date(log.time).toLocaleTimeString() }}</span>
          <el-tag size="small" :type="log.status === 'ok' ? 'success' : log.status === 'error' ? 'danger' : 'info'">
            {{ log.status }}
          </el-tag>
          <span class="log-msg">{{ log.nodeId === '__end__' ? '完成' : `节点 ${log.nodeId}` }}</span>
          <span v-if="log.msg" class="log-err">{{ log.msg }}</span>
        </div>
      </div>
      <el-divider />
      <div v-if="runOutput" class="run-output">
        <div class="run-output-title">最终输出</div>
        <pre>{{ typeof runOutput === 'string' ? runOutput : JSON.stringify(runOutput, null, 2) }}</pre>
      </div>
      <el-empty v-else description="等待节点执行，完成后显示输出" />
    </el-dialog>

    <!-- 运行入参对话框：工作流含 input 节点时，运行前先收集必填入参 -->
    <el-dialog v-model="inputDialogVisible" title="填写运行入参" width="560px" top="8vh">
      <el-alert type="info" :closable="false" show-icon class="input-hint">
        该工作流包含入参节点，请先填写以下参数再运行。
      </el-alert>
      <el-form label-position="top" size="small" class="input-form">
        <el-form-item
          v-for="f in inputFields"
          :key="f.name"
          :label="`${f.title}${f.required ? ' *' : ''}`"
        >
          <div v-if="f.description" class="field-desc">{{ f.description }}</div>
          <el-input
            v-if="f.type === 'string'"
            v-model="inputForm[f.name]"
            :placeholder="f.name"
          />
          <el-input-number
            v-else-if="f.type === 'number' || f.type === 'integer'"
            v-model="inputForm[f.name]"
            :controls="false"
            class="full-width"
          />
          <el-switch
            v-else-if="f.type === 'boolean'"
            v-model="inputForm[f.name]"
          />
          <el-input
            v-else
            v-model="inputForm[f.name]"
            :placeholder="f.name"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="inputDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="store.running" @click="confirmRun">运行</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch, markRaw, h, defineComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { VueFlow, useVueFlow, type Node, type Edge, type NodeChange, type EdgeChange } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import { ArrowLeft, Document, CaretRight, Delete, ChatDotRound, Tools, Upload, Download, Lightning, Switch, Refresh, Avatar, Reading, Memo, Grid, Setting, QuestionFilled } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useAgentStore } from '../stores/agent';
import { usePlatformStore } from '../stores/platform';
import { useMcpStore } from '../stores/mcp';
import { useToolsStore } from '../stores/tools';
import { api } from '../api/client';
import { useIsMobile } from '../composables/useIsMobile';
import type { NodeType, WorkflowNode } from '@yan-zhi/shared';

const route = useRoute();
const router = useRouter();
const store = useAgentStore();
const platformStore = usePlatformStore();
const mcpStore = useMcpStore();
const toolsStore = useToolsStore();

const agentId = computed(() => route.params.id as string);

// 画布只能从「智能体 → 本地智能体」列表进入，返回时通过 query 恢复该子视图，
// 避免直接 push('/agents') 落回最外层的智能体商店视图。
function goBack() {
  router.push({ path: '/agents', query: { view: 'local-agents' } });
}

const isMobile = useIsMobile();
const paletteOpen = ref(false);
const inspectorOpen = ref(false);

const agent = reactive<{ name: string; description: string }>({ name: '', description: '' });
const inputsText = ref('{}');
const dirty = ref(false);
const selectedNodeId = ref('');

const platforms = computed(() => platformStore.platforms);
const mcpServers = computed(() => mcpStore.servers);
/** 子智能体候选列表（排除当前智能体本身） */
const subAgents = computed(() => store.agents.filter((a) => a.id !== agentId.value));
const filteredModels = computed(() => {
  if (!cfg.platformId) return platformStore.models;
  return platformStore.models.filter((m) => m.platformId === cfg.platformId);
});
const filteredTools = computed(() => {
  if (!cfg.mcpServerId) return [];
  return (mcpStore.tools as Record<string, any[]>)[cfg.mcpServerId as string] || [];
});

const builtinToolNames = computed(() => toolsStore.builtinTools.map((t: any) => t.name));
const customToolNames = computed(() => toolsStore.customTools.filter((t: any) => t.enabled));

// 节点配置 reactive
const cfg = reactive<Record<string, any>>({});

const vfNodes = ref<Node[]>([]);
const vfEdges = ref<Edge[]>([]);

const nodePalette = [
  { type: 'input' as NodeType, name: '输入', desc: '接收运行时入参', icon: markRaw(Upload), color: '#10B981' },
  { type: 'llm' as NodeType, name: 'LLM', desc: '调用大模型生成', icon: markRaw(ChatDotRound), color: '#6366F1' },
  { type: 'tool' as NodeType, name: '工具', desc: '调用 MCP 工具', icon: markRaw(Tools), color: '#F59E0B' },
  { type: 'code' as NodeType, name: '代码', desc: '执行 JS 表达式', icon: markRaw(Lightning), color: '#8B5CF6' },
  { type: 'condition' as NodeType, name: '条件分支', desc: '根据表达式结果路由', icon: markRaw(Switch), color: '#0EA5E9' },
  { type: 'loop' as NodeType, name: '循环', desc: '对数组迭代执行', icon: markRaw(Refresh), color: '#F97316' },
  { type: 'sub_agent' as NodeType, name: '子智能体', desc: '调用其他智能体', icon: markRaw(Avatar), color: '#EC4899' },
  { type: 'memory_read' as NodeType, name: '记忆读取', desc: '查询记忆库', icon: markRaw(Reading), color: '#14B8A6' },
  { type: 'memory_write' as NodeType, name: '记忆写入', desc: '持久化到记忆库', icon: markRaw(Memo), color: '#A855F7' },
  // 人工确认：流水线中途停下等用户确认（不确认物理上走不到下一个节点）
  { type: 'human_confirm' as NodeType, name: '人工确认', desc: '暂停等用户确认', icon: markRaw(QuestionFilled), color: '#D97706' },
  { type: 'output' as NodeType, name: '输出', desc: '收集最终结果', icon: markRaw(Download), color: '#EF4444' },
];

// 自定义节点渲染组件
function makeNodeComponent(type: string, color: string, Icon: any) {
  return markRaw(
    defineComponent({
      name: `Node-${type}`,
      props: ['id', 'data', 'selected'],
      setup(props: any) {
        return () =>
          h(
            'div',
            {
              class: ['custom-node', `custom-node-${type}`, { selected: props.selected }],
              style: { '--node-color': color },
            },
            [
              h('div', { class: 'custom-node-head' }, [
                h(Icon, { class: 'custom-node-icon' }),
                h('span', { class: 'custom-node-type' }, type.toUpperCase()),
              ]),
              h('div', { class: 'custom-node-body' }, props.data?.label || '未配置'),
            ],
          );
      },
    }),
  );
}

const nodeTypes = {
  llm: makeNodeComponent('llm', '#6366F1', ChatDotRound),
  tool: makeNodeComponent('tool', '#F59E0B', Tools),
  input: makeNodeComponent('input', '#10B981', Upload),
  output: makeNodeComponent('output', '#EF4444', Download),
  code: makeNodeComponent('code', '#8B5CF6', Lightning),
  condition: makeNodeComponent('condition', '#0EA5E9', Switch),
  loop: makeNodeComponent('loop', '#F97316', Refresh),
  sub_agent: makeNodeComponent('sub_agent', '#EC4899', Avatar),
  memory_read: makeNodeComponent('memory_read', '#14B8A6', Reading),
  memory_write: makeNodeComponent('memory_write', '#A855F7', Memo),
  human_confirm: makeNodeComponent('human_confirm', '#D97706', QuestionFilled),
};

const { zoomIn, zoomOut, fitView } = useVueFlow();

function markDirty() {
  dirty.value = true;
}

// 仅用户主动操作（拖动/增删节点、增删连线）才标记未保存；
// select/dimensions 等 VueFlow 内部变化不算修改，否则一进页面/点节点就误报「未保存」。
function onNodesChange(changes: NodeChange[]) {
  if (changes.some((c) => (c.type === 'position' && c.dragging) || c.type === 'add' || c.type === 'remove')) markDirty();
}
function onEdgesChange(changes: EdgeChange[]) {
  if (changes.some((c) => c.type === 'add' || c.type === 'remove')) markDirty();
}

function onNodeClick({ node }: { node: Node }) {
  selectedNodeId.value = node.id;
  syncCfgFromNode();
}

function syncCfgFromNode() {
  const n = vfNodes.value.find((x) => x.id === selectedNodeId.value);
  if (!n) return;
  Object.keys(cfg).forEach((k) => delete cfg[k]);
  const c = n.data?.config || {};
  Object.assign(cfg, JSON.parse(JSON.stringify(c)));
  if (n.type === 'tool' && typeof cfg.arguments === 'object') {
    cfg.argumentsText = JSON.stringify(cfg.arguments || {}, null, 2);
  }
  if (n.type === 'input' && typeof cfg.schema === 'object') {
    cfg.schemaText = JSON.stringify(cfg.schema || {}, null, 2);
  }
  if (n.type === 'sub_agent' && typeof cfg.inputsMapping === 'object') {
    cfg.inputsMappingText = JSON.stringify(cfg.inputsMapping || {}, null, 2);
  }
  if (n.type === 'memory_write' && Array.isArray(cfg.tags)) {
    cfg.tagsText = cfg.tags.join(',');
  }
  // 人工确认：每页问题 ↔ 多行文本（与其它节点的 "文本 ↔ 结构化" 转换同构）
  if (n.type === 'human_confirm' && Array.isArray(cfg.pages)) {
    cfg.pagesText = cfg.pages.map((p: any) => (typeof p === 'string' ? p : String(p?.question || ''))).filter(Boolean).join('\n');
  }
}

const selectedNode = computed(() => vfNodes.value.find((n) => n.id === selectedNodeId.value));

watch(
  cfg,
  () => {
    if (!selectedNodeId.value) return;
    const idx = vfNodes.value.findIndex((n) => n.id === selectedNodeId.value);
    if (idx < 0) return;
    const n = vfNodes.value[idx];
    const newCfg = JSON.parse(JSON.stringify(cfg));
    if (n.type === 'tool' && newCfg.argumentsText !== undefined) {
      try {
        newCfg.arguments = JSON.parse(newCfg.argumentsText || '{}');
      } catch {}
      delete newCfg.argumentsText;
    }
    if (n.type === 'input' && newCfg.schemaText !== undefined) {
      try {
        newCfg.schema = JSON.parse(newCfg.schemaText || '{}');
      } catch {}
      delete newCfg.schemaText;
    }
    if (n.type === 'sub_agent' && newCfg.inputsMappingText !== undefined) {
      try {
        newCfg.inputsMapping = JSON.parse(newCfg.inputsMappingText || '{}');
      } catch {}
      delete newCfg.inputsMappingText;
    }
    if (n.type === 'human_confirm' && newCfg.pagesText !== undefined) {
      newCfg.pages = String(newCfg.pagesText)
        .split('\n')
        .map((x: string) => x.trim())
        .filter(Boolean)
        .map((q: string) => ({ question: q, allowText: true, allowSupplement: true }));
      delete newCfg.pagesText;
    }
    if (n.type === 'memory_write' && newCfg.tagsText !== undefined) {
      newCfg.tags = String(newCfg.tagsText)
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      delete newCfg.tagsText;
    }
    // 原地更新 data（不替换 node 对象，避免与 VueFlow 内部状态互踩导致 config 丢失）
    const target = vfNodes.value[idx];
    target.data = { ...target.data, config: newCfg, label: labelFor(target.type as NodeType, newCfg) };
    markDirty();
  },
  { deep: true },
);

function labelFor(type: NodeType, c: Record<string, any>): string {
  switch (type) {
    case 'llm': {
      const p = platforms.value.find((x) => x.id === c.platformId);
      const m = platformStore.models.find((x) => x.id === c.modelId);
      return `${p?.name || '?'} / ${m?.alias || m?.modelId || '?'}`;
    }
    case 'tool': {
      const s = mcpServers.value.find((x) => x.id === c.mcpServerId);
      return `${s?.name || '?'}.${c.toolName || '?'}`;
    }
    case 'input':
      return '入参';
    case 'output':
      return c.key || 'result';
    case 'code':
      return (c.expression || '').slice(0, 30) || 'expression';
    case 'condition':
      return (c.expression || '').slice(0, 24) || 'condition';
    case 'loop':
      return `×${c.maxIterations || '?'}（${c.iterateKey || 'item'}）`;
    case 'sub_agent': {
      const a = store.agents.find((x) => x.id === c.subAgentId);
      return a?.name || '未选择';
    }
    case 'memory_read':
      return `topK=${c.topK || 3}${c.query ? ` q="${String(c.query).slice(0, 12)}"` : ''}`;
    case 'memory_write':
      return `${c.contentKey || 'content'} → ${Array.isArray(c.tags) ? c.tags.join(',') : (c.tags || '')}`;
    case 'human_confirm':
      return (c.question || (Array.isArray(c.pages) && c.pages[0]?.question) || '等待确认').slice(0, 24);
    default:
      return type;
  }
}

function onPlatformChange() {
  cfg.modelId = '';
}

function onServerChange() {
  cfg.toolName = '';
  if (cfg.mcpServerId && !(mcpStore.tools as Record<string, unknown[]>)[cfg.mcpServerId]) {
    mcpStore.connect(cfg.mcpServerId).catch(() => {});
  }
}

function onDragStart(e: DragEvent, type: NodeType) {
  e.dataTransfer?.setData('node-type', type);
}

function onDrop(e: DragEvent) {
  const type = e.dataTransfer?.getData('node-type') as NodeType;
  if (!type) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  addNode(type, { x: e.clientX - rect.left, y: e.clientY - rect.top });
}

function addNode(type: NodeType, position?: { x: number; y: number }) {
  const wfNode = store.addNode(type, position || randomPos());
  const node: Node = {
    id: wfNode.id,
    type,
    position: wfNode.position,
    data: { label: labelFor(type, wfNode.config), config: wfNode.config },
  };
  vfNodes.value = [...vfNodes.value, node];
  selectedNodeId.value = node.id;
  syncCfgFromNode();
  markDirty();
}

function randomPos() {
  return { x: 200 + Math.random() * 200, y: 100 + Math.random() * 100 };
}

function removeSelected() {
  if (!selectedNodeId.value) return;
  vfNodes.value = vfNodes.value.filter((n) => n.id !== selectedNodeId.value);
  vfEdges.value = vfEdges.value.filter((e) => e.source !== selectedNodeId.value && e.target !== selectedNodeId.value);
  selectedNodeId.value = '';
  markDirty();
}

async function save(): Promise<boolean> {
  const workflow = toWorkflow();
  // 一次性提交 workflow + 名称/描述到后端（后端唯一数据源，不写本地遗留库），
  // 失败时明确报错并保持「未保存」状态，不静默吞错。
  const r = await api.patch<any>(`/agents/${agentId.value}`, {
    name: agent.name.trim() || '未命名工作流',
    description: agent.description,
    workflow,
  });
  if (r && 'error' in r) {
    ElMessage.error('保存失败: ' + (r as any).error);
    return false;
  }
  // 刷新 store 缓存，保证列表页/子智能体下拉等处读到最新数据
  await Promise.all([store.loadAgents(), store.loadAgent(agentId.value)]);
  dirty.value = false;
  ElMessage.success('已保存');
  return true;
}

function toWorkflow() {
  const nodes: WorkflowNode[] = vfNodes.value.map((n) => ({
    id: n.id,
    type: n.type as NodeType,
    config: n.data?.config || {},
    position: { x: n.position.x, y: n.position.y },
  }));
  const edges = vfEdges.value.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle || undefined,
    targetHandle: e.targetHandle || undefined,
    label: e.label as string | undefined,
  }));
  return { nodes, edges };
}

const showRunResult = ref(false);
const runOutput = ref<unknown>(null);

// ── 运行入参对话框：工作流含 input 节点时，运行前先收集必填入参 ──
const inputDialogVisible = ref(false);
const inputForm = ref<Record<string, any>>({});
const inputFields = ref<{ name: string; type: string; title: string; description?: string; required: boolean }[]>([]);

/** 从工作流的 input 节点 Schema 收集入参字段；无则返回空数组（直接运行，沿用旧逻辑） */
function collectInputFields(): { name: string; type: string; title: string; description?: string; required: boolean }[] {
  const wf = store.current?.workflow;
  if (!wf?.nodes) return [];
  const map: Record<string, { name: string; type: string; title: string; description?: string; required: boolean }> = {};
  for (const n of wf.nodes) {
    if (n.type !== 'input') continue;
    const schema = (n.config as any)?.schema;
    if (!schema || typeof schema !== 'object') continue;
    const props = schema.properties || {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const [key, defRaw] of Object.entries(props)) {
      const def = (defRaw || {}) as any;
      map[key] = {
        name: key,
        type: typeof def.type === 'string' ? def.type : 'string',
        title: def.title || def.description || key,
        description: def.description,
        required: required.includes(key),
      };
    }
  }
  return Object.values(map);
}

function parseInputs(): Record<string, unknown> {
  try {
    return JSON.parse(inputsText.value || '{}');
  } catch {
    ElMessage.warning('输入参数 JSON 解析失败，已使用空对象');
    return {};
  }
}

async function run() {
  if (dirty.value && !(await save())) return;
  const fields = collectInputFields();
  if (fields.length > 0) {
    inputFields.value = fields;
    const prev = parseInputs();
    const form: Record<string, any> = {};
    for (const f of fields) {
      if (prev[f.name] !== undefined) form[f.name] = prev[f.name];
      else if (f.type === 'boolean') form[f.name] = false;
      else if (f.type === 'number' || f.type === 'integer') form[f.name] = null;
      else form[f.name] = '';
    }
    inputForm.value = form;
    inputDialogVisible.value = true;
    return;
  }
  await doRun(parseInputs());
}

async function confirmRun() {
  for (const f of inputFields.value) {
    if (f.required && f.type !== 'boolean' &&
      (inputForm.value[f.name] === '' || inputForm.value[f.name] === null || inputForm.value[f.name] === undefined)) {
      ElMessage.warning(`请填写必填项：${f.title}`);
      return;
    }
  }
  const inputs: Record<string, unknown> = {};
  for (const f of inputFields.value) {
    let v = inputForm.value[f.name];
    if (f.type === 'number' || f.type === 'integer') {
      v = (v === '' || v === null || v === undefined) ? undefined : Number(v);
    } else if (f.type === 'boolean') {
      v = !!v;
    }
    if (v !== undefined) inputs[f.name] = v;
  }
  // 同步回文本框，保证「智能体设置」里的 JSON 与本次运行入参一致
  inputsText.value = JSON.stringify(inputs);
  inputDialogVisible.value = false;
  await doRun(inputs);
}

async function doRun(inputs: Record<string, unknown>) {
  showRunResult.value = true;
  runOutput.value = null;
  try {
    const result = await store.runAgent(agentId.value, inputs);
    runOutput.value = result;
    ElMessage.success('运行完成');
  } catch (e: any) {
    ElMessage.error('运行失败: ' + e.message);
  }
}

async function load() {
  await Promise.all([
    store.loadAgent(agentId.value),
    store.loadAgents(),
    platformStore.loadPlatforms(),
    platformStore.loadModels(),
    mcpStore.loadServers(),
  ]);
  const a = store.current;
  if (!a) {
    ElMessage.error('智能体不存在');
    goBack();
    return;
  }
  agent.name = a.name;
  agent.description = a.description || '';
  vfNodes.value = a.workflow.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position,
    data: { label: labelFor(n.type, n.config), config: n.config },
  }));
  vfEdges.value = a.workflow.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    label: e.label,
    animated: true,
  }));
  dirty.value = false;
}

onMounted(load);
</script>

<style scoped>
.canvas-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  background: var(--glass-bg);
}
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  border-bottom: 1px solid var(--color-border);
}
.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.title-input {
  width: 240px;
}
.canvas-body {
  flex: 1;
  display: flex;
  min-height: 0;
}
.palette {
  width: 220px;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  border-right: 1px solid var(--color-border);
  padding: 12px;
  overflow-y: auto;
}
.palette-title {
  font-size: 12px;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 1px;
  margin-bottom: 12px;
}
.palette-item {
  display: flex;
  gap: 10px;
  padding: 10px;
  border-radius: 10px;
  cursor: grab;
  transition: background 0.2s;
  margin-bottom: 6px;
  border: 1px solid transparent;
}
.palette-item:hover {
  background: rgba(99, 102, 241, 0.1);
  border-color: rgba(99, 102, 241, 0.3);
}
.palette-item:active {
  cursor: grabbing;
}
.palette-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: white;
  flex-shrink: 0;
}
.palette-text {
  flex: 1;
  min-width: 0;
}
.palette-name {
  font-size: 13px;
  font-weight: 600;
}
.palette-desc {
  font-size: 11px;
  color: var(--color-text-secondary);
  margin-top: 2px;
}
.palette-tip {
  font-size: 11px;
  color: var(--color-text-secondary);
  margin-top: 12px;
  text-align: center;
}
.flow-wrap {
  flex: 1;
  position: relative;
}
.flow-controls {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  z-index: 5;
}
.inspector {
  width: 320px;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  border-left: 1px solid var(--color-border);
  padding: 12px;
  overflow-y: auto;
}
.inspector-title {
  font-size: 12px;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 1px;
  margin-bottom: 12px;
}
.inspector-empty,
.inspector-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.run-logs {
  max-height: 240px;
  overflow-y: auto;
}
.run-log-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  font-size: 12px;
}
.run-log-item.error .log-msg {
  color: var(--el-color-danger);
}
.log-time {
  color: var(--color-text-secondary);
  font-family: monospace;
}
.log-err {
  color: var(--el-color-danger);
  margin-left: auto;
  min-width: 0;
  overflow-wrap: anywhere;
  text-align: right;
}
.run-output {
  margin-top: 8px;
}
.run-output-title {
  font-size: 12px;
  color: var(--color-text-secondary);
  margin-bottom: 6px;
}
.run-output pre {
  background: var(--color-bg-secondary);
  padding: 12px;
  border-radius: 6px;
  font-size: 12px;
  overflow-x: auto;
  max-height: 240px;
}
.input-hint {
  margin-bottom: 14px;
}
.input-form {
  max-height: 60vh;
  overflow-y: auto;
}
.field-desc {
  font-size: 11px;
  color: var(--color-text-secondary);
  margin-bottom: 4px;
  line-height: 1.4;
}
.full-width {
  width: 100%;
}

.grid-bg {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(circle, #2a2a35 1px, transparent 1px);
  background-size: 20px 20px;
  pointer-events: none;
}

/* Vue Flow 自定义节点样式 */
:deep(.custom-node) {
  min-width: 160px;
  background: var(--color-bg-secondary);
  border: 2px solid var(--node-color, #6366f1);
  border-radius: 10px;
  padding: 8px 12px;
  color: var(--color-text);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}
:deep(.custom-node.selected) {
  box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.4);
}
:deep(.custom-node-head) {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
  color: var(--node-color);
  letter-spacing: 1px;
}
:deep(.custom-node-icon) {
  width: 14px;
  height: 14px;
}
:deep(.custom-node-body) {
  font-size: 12px;
  margin-top: 4px;
  opacity: 0.85;
}

:deep(.vue-flow__edge-path) {
  stroke: #6366f1;
  stroke-width: 2;
}
:deep(.vue-flow__handle) {
  background: #6366f1;
  border: 2px solid var(--color-bg);
  width: 8px;
  height: 8px;
}

/* ===== Mobile responsive ===== */
@media (max-width: 767px) {
  .canvas-page { height: 100%; min-height: 0; }

  .toolbar {
    padding: 6px 10px; gap: 4px;
  }
  .toolbar-left { gap: 4px; }
  .title-input { width: 120px; }
  .toolbar-right { gap: 4px; }
  .palette-toggle-btn, .inspector-toggle-btn { flex-shrink: 0; }

  .canvas-body { flex-direction: column; position: relative; }

  /* Palette: overlay drawer from left */
  .palette {
    position: fixed; left: 0; top: 0; bottom: 0; z-index: 300;
    width: 260px; transform: translateX(-100%);
    transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    padding-top: env(safe-area-inset-top, 0px);
  }
  .palette.palette-open { transform: translateX(0); box-shadow: 4px 0 24px rgba(0,0,0,0.2); }
  .palette-overlay {
    position: fixed; inset: 0; z-index: 299;
    background: rgba(0,0,0,0.4); backdrop-filter: blur(2px);
  }

  /* Inspector: bottom sheet */
  .inspector {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 300;
    width: 100vw; max-height: 55vh; border-radius: 16px 16px 0 0;
    border-left: none; border-top: 1px solid var(--color-border);
    transform: translateY(100%);
    transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    box-shadow: 0 -4px 24px rgba(0,0,0,0.2);
    padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 8px);
  }
  .inspector.inspector-open { transform: translateY(0); }
  .inspector-overlay {
    position: fixed; inset: 0; z-index: 299;
    background: rgba(0,0,0,0.4); backdrop-filter: blur(2px);
  }

  .flow-wrap { flex: 1; min-height: 300px; }
  .flow-controls { right: 8px; bottom: 8px; gap: 4px; }
  .flow-controls .el-button { width: 30px; height: 30px; font-size: 10px; }
}

</style>
