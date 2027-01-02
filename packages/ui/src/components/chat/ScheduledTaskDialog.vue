<template>
  <div class="scheduled-task-panel">
    <!-- 任务列表 -->
    <template v-if="!formVisible">
      <div class="st-toolbar">
        <el-input v-model="search" placeholder="搜索定时任务" size="small" clearable :prefix-icon="Search" />
      </div>
      <div v-loading="taskStore.loading" class="st-list" @contextmenu.prevent.stop="openBlankMenu($event)">
        <!-- 分组节点 -->
        <div v-for="g in displayGroups" :key="g.id" class="st-group">
          <div class="st-group-header" @click="toggleGroup(g.id)" @contextmenu.prevent.stop="openGroupMenu($event, g)">
            <el-icon class="st-collapse-icon" :class="{ expanded: !collapsedGroups[g.id] }"><CaretRight /></el-icon>
            <template v-if="renamingGroupId === g.id">
              <input
                ref="renameInputRef"
                v-model="renamingGroupName"
                class="st-group-rename"
                @click.stop
                @keyup.enter="commitGroupRename"
                @keyup.esc="renamingGroupId = null"
                @blur="commitGroupRename"
              />
            </template>
            <template v-else>
              <span class="st-group-name" :title="g.name">{{ g.name }}</span>
              <span class="st-group-count">{{ groupTaskCount(g.id) }}</span>
            </template>
          </div>
          <div v-show="!collapsedGroups[g.id]" class="st-group-body">
            <div
              v-for="task in groupTasks(g.id)"
              :key="task.id"
              class="st-item glass-card"
              @contextmenu.prevent.stop="openTaskMenu($event, task)"
            >
              <div class="st-item-main">
                <div class="st-item-name" :title="task.name">{{ task.name }}</div>
                <div class="st-item-meta">
                  <el-tag size="small" effect="plain" round>{{ scheduleText(task) }}</el-tag>
                  <span v-if="boundAgentName(task.agentId)" class="st-item-sub">智能体：{{ boundAgentName(task.agentId) }}</span>
                  <span v-if="task.taskType === 'agent_job'" class="st-item-sub">AI 工作单 · {{ task.agentJobConfig?.concurrencyPolicy || 'skip' }}</span>
                  <span v-if="task.taskType === 'runbook'" class="st-item-sub">
                    Runbook：{{ task.runbookName || task.runbookId }} · v{{ task.runbookVersion }}
                  </span>
                  <span
                    v-if="task.lastRunbookRun"
                    class="st-item-sub"
                    :class="`st-runbook-${task.lastRunbookRun.status}`"
                    :title="task.lastRunbookRun.error || ''"
                  >
                    上次 Runbook：{{ runbookRunStatusLabel(task.lastRunbookRun.status) }} · {{ formatTime(task.lastRunbookRun.startedAt) }}
                  </span>
                  <span v-if="task.runbookApproval" class="st-item-sub st-runbook-approved">
                    无人值守已授权
                  </span>
                  <span v-if="boundSpaceName(task.spaceId)" class="st-item-sub">空间：{{ boundSpaceName(task.spaceId) }}</span>
                  <span v-if="task.conversationId" class="st-item-sub">已绑定会话</span>
                  <span class="st-item-sub">上次：{{ task.lastRunAt ? formatTime(task.lastRunAt) : '未运行' }}</span>
                  <span
                    v-if="task.lastResult"
                    class="st-item-sub"
                    :class="{ 'st-runbook-failed': task.lastResult === 'failed' }"
                    :title="task.lastError || ''"
                  >
                    结果：{{ lastResultLabel(task.lastResult) }}
                  </span>
                  <span v-if="task.enabled && task.nextRunAt" class="st-item-sub">下次：{{ formatTime(task.nextRunAt) }}</span>
                </div>
              </div>
              <div class="st-item-actions" @click.stop>
                <el-switch :model-value="task.enabled" size="small" @change="(v: any) => onToggle(task, v)" />
                <el-tooltip content="立即运行" placement="top">
                  <el-button size="small" circle :loading="runningId === task.id" @click="onRun(task)">
                    <el-icon><VideoPlay /></el-icon>
                  </el-button>
                </el-tooltip>
                <el-tooltip content="编辑" placement="top">
                  <el-button size="small" circle @click="openEdit(task)">
                    <el-icon><EditPen /></el-icon>
                  </el-button>
                </el-tooltip>
                <el-tooltip content="删除" placement="top">
                  <el-button size="small" circle type="danger" @click="onDelete(task)">
                    <el-icon><Delete /></el-icon>
                  </el-button>
                </el-tooltip>
              </div>
            </div>
          </div>
        </div>
        <!-- 未分组 -->
        <div v-if="ungroupedTasks.length > 0 || taskStore.groups.length === 0" class="st-group">
          <div class="st-group-header" @click="toggleGroup(UNGROUPED)" @contextmenu.prevent.stop="openUngroupedMenu($event)">
            <el-icon class="st-collapse-icon" :class="{ expanded: !collapsedGroups[UNGROUPED] }"><CaretRight /></el-icon>
            <span class="st-group-name">未分组</span>
            <span class="st-group-count">{{ ungroupedTasks.length }}</span>
          </div>
          <div v-show="!collapsedGroups[UNGROUPED]" class="st-group-body">
            <div
              v-for="task in ungroupedTasks"
              :key="task.id"
              class="st-item glass-card"
              @contextmenu.prevent.stop="openTaskMenu($event, task)"
            >
              <div class="st-item-main">
                <div class="st-item-name" :title="task.name">{{ task.name }}</div>
                <div class="st-item-meta">
                  <el-tag size="small" effect="plain" round>{{ scheduleText(task) }}</el-tag>
                  <span v-if="boundAgentName(task.agentId)" class="st-item-sub">智能体：{{ boundAgentName(task.agentId) }}</span>
                  <span v-if="task.taskType === 'agent_job'" class="st-item-sub">AI 工作单 · {{ task.agentJobConfig?.concurrencyPolicy || 'skip' }}</span>
                  <span v-if="task.taskType === 'runbook'" class="st-item-sub">
                    Runbook：{{ task.runbookName || task.runbookId }} · v{{ task.runbookVersion }}
                  </span>
                  <span
                    v-if="task.lastRunbookRun"
                    class="st-item-sub"
                    :class="`st-runbook-${task.lastRunbookRun.status}`"
                    :title="task.lastRunbookRun.error || ''"
                  >
                    上次 Runbook：{{ runbookRunStatusLabel(task.lastRunbookRun.status) }} · {{ formatTime(task.lastRunbookRun.startedAt) }}
                  </span>
                  <span v-if="task.runbookApproval" class="st-item-sub st-runbook-approved">
                    无人值守已授权
                  </span>
                  <span v-if="boundSpaceName(task.spaceId)" class="st-item-sub">空间：{{ boundSpaceName(task.spaceId) }}</span>
                  <span v-if="task.conversationId" class="st-item-sub">已绑定会话</span>
                  <span class="st-item-sub">上次：{{ task.lastRunAt ? formatTime(task.lastRunAt) : '未运行' }}</span>
                  <span v-if="task.enabled && task.nextRunAt" class="st-item-sub">下次：{{ formatTime(task.nextRunAt) }}</span>
                </div>
              </div>
              <div class="st-item-actions" @click.stop>
                <el-switch :model-value="task.enabled" size="small" @change="(v: any) => onToggle(task, v)" />
                <el-tooltip content="立即运行" placement="top">
                  <el-button size="small" circle :loading="runningId === task.id" @click="onRun(task)">
                    <el-icon><VideoPlay /></el-icon>
                  </el-button>
                </el-tooltip>
                <el-tooltip content="编辑" placement="top">
                  <el-button size="small" circle @click="openEdit(task)">
                    <el-icon><EditPen /></el-icon>
                  </el-button>
                </el-tooltip>
                <el-tooltip content="删除" placement="top">
                  <el-button size="small" circle type="danger" @click="onDelete(task)">
                    <el-icon><Delete /></el-icon>
                  </el-button>
                </el-tooltip>
              </div>
            </div>
          </div>
        </div>
        <!-- 加载 / 空态（Task 3.2）：首次加载用 SkeletonList，空列表统一 EmptyState（CTA 走既有 openCreate） -->
        <SkeletonList v-if="taskStore.tasks.length === 0 && taskStore.loading" :rows="4" :row-height="56" />
        <EmptyState
          v-else-if="taskStore.tasks.length === 0"
          icon="⏰"
          title="还没有定时任务"
          description="按设定时间自动执行，适合周期提醒与批量处理；也可右击空白处新建分组。"
          action-text="新建定时任务"
          @action="openCreate()"
        />
      </div>
    </template>

    <!-- 新建 / 编辑表单 -->
    <template v-else>
      <div class="st-form-header">
        <span class="st-form-title">{{ editingId ? '编辑任务' : '新建任务' }}</span>
        <el-button text size="small" @click="formVisible = false">返回</el-button>
      </div>
      <el-form label-width="72px" class="st-form" size="small">
        <el-form-item label="任务名称">
          <el-input v-model="form.name" placeholder="如：每日早报" maxlength="50" />
        </el-form-item>
        <el-form-item label="所属分组">
          <el-select v-model="form.groupId" placeholder="未分组" clearable filterable>
            <el-option v-for="g in taskStore.groups" :key="g.id" :value="g.id" :label="g.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="任务类型">
          <el-radio-group v-model="form.taskType">
            <el-radio value="chat">对话任务</el-radio>
            <el-radio value="agent_job">AI 工作单</el-radio>
            <el-radio value="workflow">工作流任务</el-radio>
            <el-radio value="runbook">Runbook 任务</el-radio>
          </el-radio-group>
          <div class="st-hint">
            {{
              form.taskType === 'workflow'
                ? '按固定入参直接运行工作流流水线，产出自动回写到会话'
                : form.taskType === 'runbook'
                  ? '固定 Runbook 版本与参数，到点直接执行并写入运行历史'
                  : form.taskType === 'agent_job'
                    ? '按计划创建 TeamHub 的 AI 工作单并排队执行，不直接改人员任务状态'
                  : '把提示词定时发给智能体，由它自主决策'
            }}
          </div>
        </el-form-item>

        <!-- 对话任务：提示词 -->
        <el-form-item v-if="form.taskType === 'chat'" label="提示词">
          <el-input v-model="form.prompt" type="textarea" :rows="4" placeholder="定时发送给模型的提示词" />
        </el-form-item>

        <template v-else-if="form.taskType === 'agent_job'">
          <el-form-item label="工作单说明">
            <el-input v-model="form.prompt" type="textarea" :rows="4" placeholder="要 AI 完成的目标、约束与验收标准" />
          </el-form-item>
          <el-form-item label="并发策略">
            <el-select v-model="form.agentJobConcurrencyPolicy" style="width: 100%">
              <el-option label="上次未完成则跳过" value="skip" />
              <el-option label="允许排队" value="queue" />
              <el-option label="替换上次未完成" value="replace" />
            </el-select>
          </el-form-item>
          <el-form-item label="代码仓库">
            <el-input v-model="form.agentJobRepoRoot" placeholder="可选；外部 CLI 代码任务建议填写仓库目录" />
          </el-form-item>
        </template>

        <!-- 工作流任务：选工作流 + 填固定入参 -->
        <template v-else-if="form.taskType === 'workflow'">
          <el-form-item label="工作流">
            <el-select v-model="form.workflowAgentId" placeholder="选择要定时运行的工作流" filterable>
              <el-option
                v-for="w in wfStore.agents.value"
                :key="w.id"
                :value="w.id"
                :label="`${w.name}（${w.nodeCount} 节点）`"
              />
            </el-select>
          </el-form-item>
          <el-form-item v-for="f in wfFields" :key="f.key" :label="f.label || f.key">
            <el-input
              v-model="form.workflowInputs[f.key]"
              :placeholder="(f.required ? '必填 · ' : '可选 · ') + (f.description || '')"
              :type="f.type === 'array' || f.type === 'object' ? 'textarea' : 'text'"
              :rows="2"
              clearable
            />
          </el-form-item>
          <div v-if="form.workflowAgentId && !wfFields.length" class="st-hint">该工作流未声明入参，可直接运行</div>
        </template>

        <!-- Runbook 任务：固定版本 + 固定参数；生产连接只允许只读、无回滚定义 -->
        <template v-else>
          <el-form-item label="Runbook">
            <el-select v-model="form.runbookId" placeholder="选择运维 Runbook" filterable @change="onRunbookPick">
              <el-option
                v-for="rb in runbooks"
                :key="rb.id"
                :value="rb.id"
                :label="`${rb.name} · v${rb.version}${rb.enabled ? '' : '（已停用）'}`"
                :disabled="!rb.enabled"
              />
            </el-select>
          </el-form-item>
          <div v-if="runbookDefinition" class="st-hint">
            固定版本 v{{ runbookDefinition.version }} · {{ runbookDefinition.steps.length }} 个步骤
            <span v-if="runbookDefinition.parameters?.length"> · {{ runbookDefinition.parameters.length }} 个参数</span>
          </div>
          <el-form-item
            v-for="parameter in runbookDefinition?.parameters || []"
            :key="parameter.key"
            :label="parameter.label || parameter.key"
          >
            <el-input
              v-model="form.runbookInputs[parameter.key]"
              :placeholder="(parameter.required ? '必填 · ' : '可选 · ') + (parameter.defaultValue || '')"
              clearable
            />
          </el-form-item>
          <div v-if="form.runbookId && !runbookDefinition?.parameters?.length" class="st-hint">该 Runbook 无需运行参数</div>
          <div v-if="form.runbookRequiresApproval" class="st-danger-hint">
            生产连接包含写操作或回滚步骤。保存时会再次确认长期无人值守授权。
            <span v-if="form.runbookPolicyReason"> {{ form.runbookPolicyReason }}</span>
          </div>
          <div v-if="runbooksError" class="st-hint">{{ runbooksError }}</div>
        </template>
        <el-form-item label="定时方式">
          <el-radio-group v-model="form.scheduleMode">
            <el-radio value="cycle">周期</el-radio>
            <el-radio value="interval">间隔</el-radio>
          </el-radio-group>
        </el-form-item>

        <template v-if="form.scheduleMode === 'cycle'">
          <el-form-item label="周期类型">
            <el-radio-group v-model="form.cycleType">
              <el-radio value="once">单次</el-radio>
              <el-radio value="daily">每天</el-radio>
              <el-radio value="weekly">每周</el-radio>
              <el-radio value="biweekly">双周</el-radio>
              <el-radio value="monthly">每月</el-radio>
              <el-radio value="yearly">每年</el-radio>
            </el-radio-group>
          </el-form-item>

          <el-form-item v-if="form.cycleType === 'once'" label="执行时间">
            <div class="st-sched-stack">
              <el-date-picker v-model="form.onceDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" />
              <el-time-picker v-model="form.onceTime" format="HH:mm" value-format="HH:mm" placeholder="时间" />
            </div>
          </el-form-item>
          <el-form-item v-else-if="form.cycleType === 'daily'" label="运行时间">
            <el-time-picker v-model="form.dailyTime" format="HH:mm" value-format="HH:mm" placeholder="选择时间" />
          </el-form-item>
          <el-form-item v-else-if="form.cycleType === 'weekly' || form.cycleType === 'biweekly'" label="星期 / 时间">
            <div class="st-sched-stack">
              <el-select v-model="form.weekDay" placeholder="选择星期">
                <el-option v-for="(w, i) in WEEK_LABELS" :key="i" :value="i" :label="w" />
              </el-select>
              <el-time-picker v-model="form.weekTime" format="HH:mm" value-format="HH:mm" placeholder="时间" />
            </div>
          </el-form-item>
          <el-form-item v-else-if="form.cycleType === 'monthly'" label="日期 / 时间">
            <div class="st-sched-stack">
              <el-input-number v-model="form.monthDay" :min="1" :max="31" placeholder="几号" />
              <el-time-picker v-model="form.monthTime" format="HH:mm" value-format="HH:mm" placeholder="时间" />
            </div>
          </el-form-item>
          <el-form-item v-else-if="form.cycleType === 'yearly'" label="月 / 日 / 时间">
            <div class="st-sched-stack">
              <el-input-number v-model="form.yearMonth" :min="1" :max="12" placeholder="月" />
              <el-input-number v-model="form.yearDay" :min="1" :max="31" placeholder="日" />
              <el-time-picker v-model="form.yearTime" format="HH:mm" value-format="HH:mm" placeholder="时间" />
            </div>
          </el-form-item>
        </template>

        <template v-else>
          <el-form-item label="星期">
            <el-select v-model="form.intervalWeekDays" multiple clearable placeholder="不限（默认每天都可执行）">
              <el-option v-for="(w, i) in WEEK_LABELS" :key="i" :value="i" :label="w" />
            </el-select>
          </el-form-item>
          <el-form-item label="间隔">
            <div class="st-sched-row">
              <el-input-number v-model="form.intervalDays" :min="0" :max="365" placeholder="天" />
              <span class="st-sched-unit">天</span>
              <el-input-number v-model="form.intervalHours" :min="0" :max="23" placeholder="时" />
              <span class="st-sched-unit">时</span>
              <el-input-number v-model="form.intervalMinutes" :min="0" :max="59" placeholder="分" />
              <span class="st-sched-unit">分</span>
            </div>
          </el-form-item>
        </template>

        <el-form-item label="有效期">
          <el-date-picker v-model="form.expireAt" type="date" value-format="YYYY-MM-DD" placeholder="永久有效" clearable />
        </el-form-item>
        <el-form-item v-if="form.taskType !== 'runbook'" label="智能体">
          <el-select v-model="form.agentId" placeholder="不绑定则用默认智能体" clearable filterable @change="onAgentPick">
            <el-option v-for="ag in agentStore.chatAgents" :key="ag.id" :value="ag.id" :label="ag.name" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.taskType !== 'runbook'" label="大模型">
          <!-- filterable 的 el-select 点选后不会自动收起（留给用户继续筛选），
               这里选中即主动 blur 收起，否则下拉一直挂着挡住下面的表单项 -->
          <el-select
            ref="modelSelectRef"
            v-model="form.modelId"
            placeholder="不绑定则用默认模型"
            clearable
            filterable
            @change="onModelPick"
          >
            <el-option-group v-for="group in modelGroups" :key="group.platformId" :label="group.platformName">
              <el-option v-for="model in group.models" :key="model.id" :value="model.id" :label="model.alias || model.modelId" />
            </el-option-group>
          </el-select>
        </el-form-item>
        <el-form-item label="空间">
          <el-select v-model="form.spaceId" placeholder="不绑定则不归类" clearable filterable>
            <el-option v-for="sp in spaceStore.spaces" :key="sp.id" :value="sp.id" :label="sp.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="绑定会话">
          <el-checkbox v-model="form.bindConversation" :disabled="!currentConv">
            {{ currentConv ? `写入当前会话「${currentConv.title}」` : '当前无会话' }}
          </el-checkbox>
        </el-form-item>
        <el-form-item label="预检命令（可选）">
          <el-input
            v-model="form.precheckCmd"
            placeholder="例如：gh pr list --json number -q '.[0].number'"
          />
          <div class="st-hint">
            定时触发前先执行；退出码为 0 才启动任务，否则跳过且不消耗模型额度。手动运行会绕过预检。
          </div>
        </el-form-item>
        <el-form-item v-if="form.precheckCmd.trim()" label="预检超时（秒）">
          <el-input-number v-model="form.precheckTimeoutSec" :min="1" :max="300" />
        </el-form-item>
      </el-form>
      <div class="st-form-hint">
        {{
          form.taskType === 'runbook'
            ? '生产连接上的写操作和回滚步骤需要保存时显式建立长期无人值守授权；授权与 Runbook 版本、参数和连接指纹绑定。'
            : '不绑定会话时，将在首次运行时自动创建独立会话；绑定智能体/大模型/空间后，任务发起的会话会继承这些配置。'
        }}
      </div>
      <div class="st-form-footer">
        <el-button size="small" @click="formVisible = false">取消</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="onSave">{{ editingId ? '保存' : '创建' }}</el-button>
      </div>
    </template>

    <!-- 右击菜单：传送到 body，脱离 .sidebar 的 backdrop-filter containing block，保证 fixed 定位相对视窗 -->
    <Teleport to="body">
      <ul v-if="ctxMenu.visible" class="ctx-menu" :style="{ top: ctxMenu.y + 'px', left: ctxMenu.x + 'px' }" @click.stop>
        <li
          v-for="item in ctxMenu.items"
          :key="item.label"
          :class="{ danger: item.danger }"
          @click="item.handler(); closeCtxMenu()"
        >
          <el-icon v-if="item.icon"><component :is="item.icon" /></el-icon>{{ item.label }}
        </li>
      </ul>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick, markRaw } from 'vue';
import { clampMenuPos } from '../../utils/menuPosition';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Delete, EditPen, Plus, VideoPlay, Search, CaretRight, FolderOpened, ChatDotRound,
} from '@element-plus/icons-vue';
import { useScheduledTaskStore, type ScheduledTask, type ScheduleConfig } from '../../stores/scheduledTask';
import { useWorkflowStore } from '../../stores/workflow';
import { useChat } from '../../composables/chat/useChat';
import { api } from '../../api/client';
import EmptyState from '../common/EmptyState.vue';
import SkeletonList from '../common/SkeletonList.vue';

interface RunbookParameter {
  key: string;
  label: string;
  required: boolean;
  defaultValue?: string;
}
interface RunbookDefinition {
  id: string;
  name: string;
  enabled: boolean;
  version: number;
  parameters: RunbookParameter[];
  steps: Array<{ id: string; name: string; type: string }>;
  production?: boolean;
  requiresStandingApproval?: boolean;
  policyReason?: string;
}

const taskStore = useScheduledTaskStore();
const { store, currentConv, agentStore, spaceStore, modelGroups } = useChat();

const UNGROUPED = '__ungrouped__';

const formVisible = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const runningId = ref('');
const search = ref('');
const renamingGroupId = ref<string | null>(null);
const renamingGroupName = ref('');
const renameInputRef = ref<HTMLInputElement | null>(null);
const collapsedGroups = ref<Record<string, boolean>>({});
const runbooks = ref<RunbookDefinition[]>([]);
const runbookDefinition = ref<RunbookDefinition | null>(null);
const runbooksError = ref('');

// 工作流任务用：可选工作流清单（wfFields / watch 必须在下方 form 声明之后——
// watch getter 创建即执行一次收集依赖，提前引用未初始化的 form 会 TDZ 崩溃）
const wfStore = useWorkflowStore();

const WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const form = reactive({
  name: '',
  // 任务类型：对话走 ReAct；工作流起 DAG；Runbook 直接执行固定版本运维流程
  taskType: 'chat' as 'chat' | 'workflow' | 'runbook' | 'agent_job',
  agentJobConcurrencyPolicy: 'skip' as 'skip' | 'queue' | 'replace',
  agentJobRepoRoot: '',
  workflowAgentId: '' as string,
  workflowInputs: {} as Record<string, unknown>,
  runbookId: '' as string,
  runbookVersion: 0,
  runbookInputs: {} as Record<string, string>,
  runbookRequiresApproval: false,
  runbookPolicyReason: '',
  prompt: '',
  scheduleMode: 'cycle' as 'cycle' | 'interval',
  cycleType: 'daily' as 'once' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly',
  onceDate: '',
  onceTime: '09:00',
  dailyTime: '09:00',
  weekDay: 1,
  weekTime: '09:00',
  monthDay: 1,
  monthTime: '09:00',
  yearMonth: 1,
  yearDay: 1,
  yearTime: '09:00',
  intervalDays: 0,
  intervalHours: 0,
  intervalMinutes: 30,
  intervalWeekDays: [] as number[],
  expireAt: '',
  precheckCmd: '',
  precheckTimeoutSec: 60,
  bindConversation: false,
  agentId: '' as string,
  platformId: '' as string,
  modelId: '' as string,
  spaceId: '' as string,
  groupId: '' as string,
});

// 选中工作流的入参字段（须在 form 声明之后）
const wfFields = computed(() => {
  const w = wfStore.agents.value.find((a) => a.id === form.workflowAgentId);
  return w?.fields || [];
});
// 数组/对象入参在提交前统一解析成真值（后端按类型预检，传字符串会被拦）
watch(
  () => [form.taskType, form.workflowAgentId] as const,
  () => {
    if (form.taskType === 'workflow' && wfStore.agents.value.length === 0) void wfStore.loadAgents();
    if (form.taskType === 'runbook' && runbooks.value.length === 0) void loadRunbooks();
  },
);

async function loadRunbooks(): Promise<void> {
  const result = await api.get<RunbookDefinition[]>('/plugin/ops-shell/runbooks');
  if ('error' in result) {
    runbooks.value = [];
    runbooksError.value = result.error || '无法加载 Runbook，请确认运维插件已启用';
    return;
  }
  runbooks.value = Array.isArray(result.data) ? result.data : [];
  runbooksError.value = '';
}

function runbookDefaults(runbook: RunbookDefinition): Record<string, string> {
  return Object.fromEntries(
    (runbook.parameters || []).map((parameter) => [parameter.key, parameter.defaultValue || '']),
  );
}

function onRunbookPick(runbookId: string): void {
  runbooksError.value = '';
  const runbook = runbooks.value.find((item) => item.id === runbookId) || null;
  runbookDefinition.value = runbook;
  form.runbookVersion = runbook?.version || 0;
  form.runbookInputs = runbook ? runbookDefaults(runbook) : {};
  form.runbookRequiresApproval = runbook?.requiresStandingApproval === true;
  form.runbookPolicyReason = runbook?.policyReason || '';
}

async function loadPinnedRunbook(runbookId: string, version: number): Promise<void> {
  runbooksError.value = '';
  if (!runbookId || !version) {
    runbookDefinition.value = null;
    return;
  }
  const current = runbooks.value.find((item) => item.id === runbookId);
  if (current?.version === version) {
    runbookDefinition.value = current;
    return;
  }
  const result = await api.get<{ snapshot: RunbookDefinition }>(
    `/plugin/ops-shell/runbooks/${encodeURIComponent(runbookId)}/versions/${version}`,
  );
  runbookDefinition.value = 'data' in result ? result.data.snapshot : null;
  if ('error' in result) runbooksError.value = result.error || '固定 Runbook 版本不可用';
}

onMounted(() => {
  if (taskStore.tasks.length === 0) taskStore.loadTasks();
  if (taskStore.groups.length === 0) taskStore.loadGroups();
  document.addEventListener('mousedown', onDocMouseDown, true);
});
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocMouseDown, true));

function onDocMouseDown(e: MouseEvent) {
  // 右键（button=2）不在这里收：mousedown 先于 contextmenu，会废掉「再次右击 = 收起」的判据
  if (e.button === 2) return;
  if ((e.target as HTMLElement)?.closest('.ctx-menu')) return;
  closeCtxMenu();
}

const filteredTasks = computed(() => {
  const kw = search.value.trim().toLowerCase();
  if (!kw) return taskStore.tasks;
  return taskStore.tasks.filter((t) => t.name.toLowerCase().includes(kw));
});

const displayGroups = computed(() => {
  const kw = search.value.trim().toLowerCase();
  if (!kw) return taskStore.groups;
  return taskStore.groups.filter((g) => filteredTasks.value.some((t) => t.groupId === g.id));
});

const ungroupedTasks = computed(() => filteredTasks.value.filter((t) => !t.groupId));

function groupTasks(groupId: string): ScheduledTask[] {
  return filteredTasks.value.filter((t) => t.groupId === groupId);
}
function groupTaskCount(groupId: string): number {
  return taskStore.tasks.filter((t) => t.groupId === groupId).length;
}
function toggleGroup(id: string) {
  collapsedGroups.value[id] = !collapsedGroups.value[id];
}

// ===== 右击菜单 =====
interface MenuItem {
  label: string;
  icon?: any;
  handler: () => void;
  danger?: boolean;
}
const ctxMenu = ref<{ visible: boolean; x: number; y: number; items: MenuItem[]; key: string }>({
  visible: false, x: 0, y: 0, items: [], key: '',
});

/** 打开右击菜单（四处菜单共用；原先各写一遍 ctxMenu.value = {...}）。
 *  ★ items 必须 markRaw：MenuItem.icon 是**组件对象**，塞进 ref 后被 reactive() 深度代理 →
 *    `<component :is="item.icon">` 拿到代理，Vue 在 createVNode 的 isProxy(type) 检查里
 *    每次渲染都警告「Component that was made a reactive object」（同 SceneCarousel 图标问题）。
 *    标记落在数组自身，ctxMenu 的 visible/x/y 仍是响应式，菜单开合不受影响。
 *  ★ key 是右键目标的身份：再次右击同一目标 = 收起（toggle）。 */
function showCtxMenu(e: MouseEvent, items: MenuItem[], key: string) {
  if (ctxMenu.value.visible && ctxMenu.value.key === key) { closeCtxMenu(); return; }
  ctxMenu.value = { visible: true, ...clampMenuPos(e), items: markRaw(items), key };
}

function openBlankMenu(e: MouseEvent) {
  if (formVisible.value) return;
  showCtxMenu(e, [
    { label: '新建定时任务', icon: ChatDotRound, handler: () => openCreate() },
    { label: '新建分组', icon: FolderOpened, handler: () => createGroupInline() },
  ], 'blank');
}

function openGroupMenu(e: MouseEvent, group: { id: string; name: string }) {
  showCtxMenu(e, [
    { label: '新建定时任务', icon: ChatDotRound, handler: () => openCreate(group.id) },
    { label: '重命名分组', icon: EditPen, handler: () => startGroupRename(group.id, group.name) },
    { label: '删除分组', icon: Delete, handler: () => deleteGroupConfirm(group.id, group.name), danger: true },
  ], `group:${group.id}`);
}

function openUngroupedMenu(e: MouseEvent) {
  showCtxMenu(e, [
    { label: '新建定时任务', icon: ChatDotRound, handler: () => openCreate() },
    { label: '新建分组', icon: FolderOpened, handler: () => createGroupInline() },
  ], 'ungrouped');
}

function openTaskMenu(e: MouseEvent, task: ScheduledTask) {
  showCtxMenu(e, [
    { label: '编辑', icon: EditPen, handler: () => openEdit(task) },
    { label: '立即运行', icon: VideoPlay, handler: () => onRun(task) },
    { label: '删除', icon: Delete, handler: () => onDelete(task), danger: true },
  ], `task:${task.id}`);
}

function closeCtxMenu() {
  ctxMenu.value.visible = false;
}

// ===== 分组操作 =====
async function createGroupInline() {
  try {
    const name = await ElMessageBox.prompt('请输入分组名称', '新建分组', {
      confirmButtonText: '创建',
      cancelButtonText: '取消',
      inputPlaceholder: '分组名称',
      inputValidator: (v: string) => (v && v.trim() ? true : '分组名称不能为空'),
    });
    await taskStore.createGroup(name.value.trim());
    ElMessage.success('分组已创建');
  } catch { /* 取消 */ }
}

function startGroupRename(id: string, name: string) {
  renamingGroupId.value = id;
  renamingGroupName.value = name;
  nextTick(() => renameInputRef.value?.focus());
}

async function commitGroupRename() {
  if (!renamingGroupId.value) return;
  const id = renamingGroupId.value;
  const name = renamingGroupName.value.trim();
  renamingGroupId.value = null;
  if (!name) return;
  const old = taskStore.groups.find((g) => g.id === id)?.name || '';
  if (name === old) return;
  try {
    await taskStore.renameGroup(id, name);
    ElMessage.success('分组已重命名');
  } catch (e: any) {
    ElMessage.error(e?.message || '重命名失败');
  }
}

async function deleteGroupConfirm(id: string, name: string) {
  try {
    await ElMessageBox.confirm(
      `确定删除分组「${name}」吗？组内任务将移至未分组。`,
      '删除分组',
      { type: 'warning', confirmButtonClass: 'yz-confirm-danger', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
    await taskStore.deleteGroup(id);
    ElMessage.success('分组已删除');
  } catch { /* 取消 */ }
}

function boundAgentName(id?: string | null): string {
  if (!id) return '';
  return agentStore.agents.find((a) => a.id === id)?.name || '';
}
function boundSpaceName(id?: string | null): string {
  if (!id) return '';
  return spaceStore.spaces.find((s) => s.id === id)?.name || '';
}

function onAgentPick(agentId: string) {
  if (!agentId) return;
  const ag = agentStore.agents.find((a) => a.id === agentId);
  if (ag) {
    form.platformId = ag.platformId || '';
    form.modelId = ag.modelId || '';
  }
}

function onModelPick(modelId: string) {
  // 选中即收起下拉：filterable 的 el-select 默认点选后保持展开
  closeModelSelect();
  if (!modelId) { form.platformId = ''; return; }
  for (const group of modelGroups.value) {
    if (group.models.find((m) => m.id === modelId)) {
      form.platformId = group.platformId;
      return;
    }
  }
}

/** 收起「大模型」下拉（filterable select 不会自动关，需显式 blur 触发失焦收起） */
const modelSelectRef = ref<any>(null);
function closeModelSelect() {
  nextTick(() => {
    try { modelSelectRef.value?.blur?.(); } catch { /* 组件未挂载/结构差异时忽略 */ }
  });
}

function resetSchedule() {
  form.scheduleMode = 'cycle';
  form.cycleType = 'daily';
  form.onceDate = '';
  form.onceTime = '09:00';
  form.dailyTime = '09:00';
  form.weekDay = 1;
  form.weekTime = '09:00';
  form.monthDay = 1;
  form.monthTime = '09:00';
  form.yearMonth = 1;
  form.yearDay = 1;
  form.yearTime = '09:00';
  form.intervalDays = 0;
  form.intervalHours = 0;
  form.intervalMinutes = 30;
  form.intervalWeekDays = [];
  form.expireAt = '';
}

function applySchedule(s: ScheduleConfig) {
  resetSchedule();
  if (!s) return;
  if (s.mode === 'interval') {
    form.scheduleMode = 'interval';
    form.intervalDays = s.days || 0;
    form.intervalHours = s.hours || 0;
    form.intervalMinutes = s.minutes || 0;
    form.intervalWeekDays = s.daysOfWeek ? [...s.daysOfWeek] : [];
    return;
  }
  form.scheduleMode = 'cycle';
  form.cycleType = s.type || 'daily';
  switch (s.type) {
    case 'once':
      if (s.datetime) {
        const d = new Date(s.datetime);
        form.onceDate = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        form.onceTime = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      }
      break;
    case 'daily': form.dailyTime = s.time || '09:00'; break;
    case 'weekly':
    case 'biweekly':
      form.weekDay = s.dayOfWeek ?? 1;
      form.weekTime = s.time || '09:00';
      break;
    case 'monthly': form.monthDay = s.dayOfMonth ?? 1; form.monthTime = s.time || '09:00'; break;
    case 'yearly': form.yearMonth = s.month ?? 1; form.yearDay = s.dayOfMonth ?? 1; form.yearTime = s.time || '09:00'; break;
  }
}

function buildSchedule(): ScheduleConfig {
  if (form.scheduleMode === 'cycle') {
    const s: ScheduleConfig = { mode: 'cycle', type: form.cycleType };
    switch (form.cycleType) {
      case 'once':
        if (form.onceDate) s.datetime = new Date(form.onceDate + 'T' + (form.onceTime || '09:00') + ':00').getTime();
        break;
      case 'daily': s.time = form.dailyTime || '09:00'; break;
      case 'weekly':
      case 'biweekly':
        s.dayOfWeek = form.weekDay;
        s.time = form.weekTime || '09:00';
        if (form.cycleType === 'biweekly') s.anchor = Date.now();
        break;
      case 'monthly': s.dayOfMonth = form.monthDay; s.time = form.monthTime || '09:00'; break;
      case 'yearly': s.month = form.yearMonth; s.dayOfMonth = form.yearDay; s.time = form.yearTime || '09:00'; break;
    }
    return s;
  }
  const s: ScheduleConfig = { mode: 'interval', days: form.intervalDays, hours: form.intervalHours, minutes: form.intervalMinutes };
  if (form.intervalWeekDays.length) s.daysOfWeek = [...form.intervalWeekDays];
  return s;
}

function openCreate(groupId?: string, presetDate?: string) {
  editingId.value = null;
  form.name = '';
  form.prompt = '';
  form.taskType = 'chat';
  form.agentJobConcurrencyPolicy = 'skip';
  form.agentJobRepoRoot = '';
  form.precheckCmd = '';
  form.precheckTimeoutSec = 60;
  form.workflowAgentId = '';
  form.workflowInputs = {};
  form.runbookId = '';
  form.runbookVersion = 0;
  form.runbookInputs = {};
  form.runbookRequiresApproval = false;
  form.runbookPolicyReason = '';
  runbookDefinition.value = null;
  runbooksError.value = '';
  resetSchedule();
  // 从日历「在此日新建任务」进入：预选「一次性」并带入所选日期
  if (presetDate && /^\d{4}-\d{2}-\d{2}$/.test(presetDate)) {
    form.scheduleMode = 'cycle';
    form.cycleType = 'once';
    form.onceDate = presetDate;
  }
  form.bindConversation = !!currentConv.value;
  form.agentId = agentStore.selectedId || '';
  const ag = agentStore.agents.find((a) => a.id === form.agentId);
  form.platformId = ag?.platformId || '';
  form.modelId = ag?.modelId || '';
  form.spaceId = spaceStore.currentSpaceId || '';
  form.groupId = groupId || '';
  formVisible.value = true;
}

async function openEdit(task: ScheduledTask) {
  editingId.value = task.id;
  form.name = task.name;
  form.prompt = task.prompt || '';
  // 工作流任务回填类型与固定入参（否则编辑一条工作流任务会退化成对话任务）
  form.taskType = task.taskType === 'workflow'
    ? 'workflow'
    : task.taskType === 'runbook'
      ? 'runbook'
      : task.taskType === 'agent_job'
        ? 'agent_job'
        : 'chat';
  form.agentJobConcurrencyPolicy = task.agentJobConfig?.concurrencyPolicy || 'skip';
  form.agentJobRepoRoot = task.agentJobConfig?.repoRoot || '';
  form.precheckCmd = task.precheckCmd || '';
  form.precheckTimeoutSec = Math.max(1, Math.round((Number(task.precheckTimeoutMs) || 60_000) / 1000));
  form.workflowAgentId = task.workflowAgentId || '';
  form.workflowInputs = { ...(task.workflowInputs || {}) };
  form.runbookId = task.runbookId || '';
  form.runbookVersion = task.runbookVersion || 0;
  form.runbookInputs = { ...(task.runbookInputs || {}) };
  form.runbookRequiresApproval = task.runbookApprovalRequired === true;
  form.runbookPolicyReason = task.runbookApproval?.reason || '';
  if (form.taskType === 'workflow' && wfStore.agents.value.length === 0) void wfStore.loadAgents();
  if (form.taskType === 'runbook') {
    await loadRunbooks();
    await loadPinnedRunbook(form.runbookId, form.runbookVersion);
    const currentPolicy = runbooks.value.find((item) => item.id === form.runbookId);
    if (!form.runbookRequiresApproval && currentPolicy?.requiresStandingApproval) {
      form.runbookRequiresApproval = true;
      form.runbookPolicyReason = currentPolicy.policyReason || '';
    }
  } else {
    runbookDefinition.value = null;
  }
  if (task.schedule) {
    applySchedule(task.schedule);
  } else if (task.intervalMinutes && task.intervalMinutes > 0) {
    form.scheduleMode = 'interval';
    form.intervalDays = Math.floor(task.intervalMinutes / 1440);
    form.intervalHours = Math.floor((task.intervalMinutes % 1440) / 60);
    form.intervalMinutes = task.intervalMinutes % 60;
  } else {
    form.scheduleMode = 'cycle';
    form.cycleType = 'daily';
    const parts = (task.cronExpr || '').trim().split(/\s+/);
    const minute = parseInt(parts[0], 10);
    const hour = parseInt(parts[1], 10);
    form.dailyTime = Number.isFinite(minute) && Number.isFinite(hour)
      ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      : '09:00';
  }
  if (task.expireAt) {
    const d = new Date(task.expireAt);
    form.expireAt = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  } else {
    form.expireAt = '';
  }
  form.bindConversation = !!task.conversationId;
  form.agentId = task.agentId || '';
  form.platformId = task.platformId || '';
  form.modelId = task.modelId || '';
  form.spaceId = task.spaceId || '';
  form.groupId = task.groupId || '';
  formVisible.value = true;
}

function scheduleText(task: ScheduledTask): string {
  const s = task.schedule;
  if (s) {
    if (s.mode === 'interval') {
      const parts: string[] = [];
      if (s.days) parts.push(s.days + '天');
      if (s.hours) parts.push(s.hours + '时');
      if (s.minutes) parts.push(s.minutes + '分');
      const base = parts.length ? '每 ' + parts.join('') : '未设置';
      if (s.daysOfWeek && s.daysOfWeek.length) {
        return base + '（' + s.daysOfWeek.map((d) => WEEK_LABELS[d]).join('、') + '）';
      }
      return base;
    }
    switch (s.type) {
      case 'once': return s.datetime ? '单次 ' + formatTime(s.datetime) : '单次';
      case 'daily': return '每天 ' + (s.time || '');
      case 'weekly': return '每周' + WEEK_LABELS[s.dayOfWeek ?? 0] + ' ' + (s.time || '');
      case 'biweekly': return '双周' + WEEK_LABELS[s.dayOfWeek ?? 0] + ' ' + (s.time || '');
      case 'monthly': return '每月' + (s.dayOfMonth ?? 1) + '日 ' + (s.time || '');
      case 'yearly': return '每年' + (s.month ?? 1) + '月' + (s.dayOfMonth ?? 1) + '日 ' + (s.time || '');
    }
    return '未设置';
  }
  if (task.intervalMinutes && task.intervalMinutes > 0) return `每 ${task.intervalMinutes} 分钟`;
  const parts = (task.cronExpr || '').trim().split(/\s+/);
  if (parts.length === 5 && parts[2] === '*' && parts[3] === '*' && (parts[4] === '*' || parts[4] === '?')) {
    const hour = String(parseInt(parts[1], 10) || 0).padStart(2, '0');
    const minute = String(parseInt(parts[0], 10) || 0).padStart(2, '0');
    return `每天 ${hour}:${minute}`;
  }
  return task.cronExpr ? `Cron ${task.cronExpr}` : '未设置';
}

function lastResultLabel(result: string): string {
  return {
    executed: '已执行',
    skipped_precheck: '预检跳过',
    failed: '失败',
  }[result] || result;
}

function runbookRunStatusLabel(status: NonNullable<ScheduledTask['lastRunbookRun']>['status']): string {
  return {
    running: '运行中',
    success: '成功',
    failed: '失败',
    rolled_back: '已回滚',
    cancelled: '已取消',
  }[status];
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

async function onSave() {
  if (!form.name.trim()) { ElMessage.warning('请填写任务名称'); return; }
  // 按任务类型分别校验：工作流任务不读 prompt，缺的是工作流本身与它的必填入参
  if (form.taskType === 'workflow') {
    if (!form.workflowAgentId) { ElMessage.warning('请选择要运行的工作流'); return; }
    const wf = wfStore.agents.value.find((a) => a.id === form.workflowAgentId);
    const missing = (wf?.fields || [])
      .filter((f) => f.required && (form.workflowInputs[f.key] === undefined || form.workflowInputs[f.key] === ''))
      .map((f) => f.label || f.key);
    if (missing.length) { ElMessage.warning(`请填写必填入参：${missing.join('、')}`); return; }
  } else if (form.taskType === 'runbook') {
    if (!form.runbookId || !runbookDefinition.value) {
      ElMessage.warning('请选择要运行的 Runbook');
      return;
    }
    const missing = (runbookDefinition.value.parameters || [])
      .filter((parameter) => parameter.required && !String(form.runbookInputs[parameter.key] || '').trim())
      .map((parameter) => parameter.label || parameter.key);
    if (missing.length) { ElMessage.warning(`请填写 Runbook 必填参数：${missing.join('、')}`); return; }
  } else if (!form.prompt.trim()) {
    ElMessage.warning('请填写提示词'); return;
  }
  if (form.taskType === 'agent_job' && !form.agentId) {
    ElMessage.warning('AI 工作单需要选择执行智能体');
    return;
  }
  if (form.scheduleMode === 'cycle' && form.cycleType === 'once' && !form.onceDate) {
    ElMessage.warning('请选择单次任务的执行日期'); return;
  }
  if (form.scheduleMode === 'interval' && form.intervalDays <= 0 && form.intervalHours <= 0 && form.intervalMinutes <= 0) {
    ElMessage.warning('请设置间隔时长（天/时/分至少一项大于 0）'); return;
  }
  let approveProductionWrite = false;
  if (form.taskType === 'runbook' && form.runbookRequiresApproval) {
    const ok = await ElMessageBox.confirm(
      `生产 Runbook「${runbookDefinition.value?.name || form.runbookId}」v${form.runbookVersion} 包含写操作或回滚步骤。\n\n`
      + `授权后将在无人值守情况下按固定版本和固定参数自动执行，并在失败时自动回滚。\n\n`
      + `${form.runbookPolicyReason || ''}\n\n确认建立长期授权？`,
      '生产无人值守长期授权',
      {
        type: 'error',
        confirmButtonText: '确认无人值守授权',
        cancelButtonText: '取消',
        confirmButtonClass: 'yz-confirm-danger',
      },
    ).then(() => true).catch(() => false);
    if (!ok) return;
    approveProductionWrite = true;
  }
  const schedule = buildSchedule();
  const input: any = {
    name: form.name.trim(),
    taskType: form.taskType,
    prompt: form.prompt.trim(),
    // 工作流任务：绑定的工作流 + 固定入参（后端据此直接起 DAG，不走 prompt）
    workflowAgentId: form.taskType === 'workflow' ? (form.workflowAgentId || null) : null,
    workflowInputs: form.taskType === 'workflow' ? form.workflowInputs : null,
    runbookId: form.taskType === 'runbook' ? form.runbookId : null,
    runbookName: form.taskType === 'runbook' ? runbookDefinition.value?.name || null : null,
    runbookVersion: form.taskType === 'runbook' ? form.runbookVersion : null,
    runbookInputs: form.taskType === 'runbook' ? form.runbookInputs : null,
    agentJobConfig: form.taskType === 'agent_job'
      ? {
          concurrencyPolicy: form.agentJobConcurrencyPolicy,
          repoRoot: form.agentJobRepoRoot.trim() || null,
        }
      : null,
    approveProductionWrite,
    conversationId: form.bindConversation && currentConv.value ? currentConv.value.id : null,
    agentId: form.taskType === 'runbook' ? null : form.agentId || null,
    platformId: form.taskType === 'runbook' ? null : form.platformId || null,
    modelId: form.taskType === 'runbook' ? null : form.modelId || null,
    spaceId: form.spaceId || null,
    groupId: form.groupId || null,
    schedule,
    expireAt: form.expireAt ? new Date(form.expireAt + 'T23:59:59').getTime() : null,
    precheckCmd: form.precheckCmd.trim() || null,
    precheckTimeoutMs: Math.max(1, Number(form.precheckTimeoutSec) || 60) * 1000,
    cronExpr: null,
    intervalMinutes: null,
  };
  saving.value = true;
  try {
    if (editingId.value) {
      await taskStore.updateTask(editingId.value, input);
      ElMessage.success('定时任务已更新');
    } else {
      await taskStore.createTask(input);
      ElMessage.success('定时任务已创建');
    }
    formVisible.value = false;
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function onToggle(task: ScheduledTask, value: string | number | boolean) {
  try {
    await taskStore.updateTask(task.id, { enabled: !!value });
    ElMessage.success(value ? '任务已启用' : '任务已暂停');
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  }
}

async function onRun(task: ScheduledTask) {
  runningId.value = task.id;
  try {
    const r = await taskStore.runTask(task.id);
    if (r.ok) {
      ElMessage.success('任务已运行');
      await store.loadConversations();
      if (r.conversationId && r.conversationId === store.currentConvId) {
        await store.loadMessages(store.currentConvId);
      }
    } else {
      ElMessage.error(r.error || '任务执行失败');
    }
  } finally {
    runningId.value = '';
  }
}

async function onDelete(task: ScheduledTask) {
  try {
    await ElMessageBox.confirm(
      `确定删除定时任务「${task.name}」吗？已产生的会话不受影响。`,
      '删除任务',
      { type: 'warning', confirmButtonClass: 'yz-confirm-danger', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
    await taskStore.deleteTask(task.id);
    ElMessage.success('任务已删除');
  } catch { /* 取消 */ }
}

defineExpose({
  openCreate,
  formVisible,
});
</script>

<style scoped>
/* 任务类型/入参的说明文字（比 el-form-item 默认提示更紧凑） */
.st-hint {
  font-size: var(--font-size-xs);
  color: var(--el-text-color-secondary);
  line-height: 1.6;
  margin-top: 4px;
  width: 100%;
}
.st-danger-hint {
  width: 100%;
  padding: 7px 8px;
  border: 1px solid color-mix(in srgb, var(--el-color-danger, #ef4444) 35%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-danger, #ef4444) 7%, transparent);
  color: var(--el-color-danger, #ef4444);
  font-size: var(--font-size-xs);
  line-height: 1.55;
}
.scheduled-task-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 8px 10px;
  overflow: hidden;
}

.st-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.st-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  overflow-y: auto;
  padding: 2px;
}

/* 空态（EmptyState）在列表里吃满剩余高度居中（2026-12-29 空间审计：
   0 任务时整屏下半空白）。非空态时该节点不存在，无副作用。 */
.st-list :deep(.es-wrap) {
  flex: 1;
}

.st-group {
  display: flex;
  flex-direction: column;
}

.st-group-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
}
.st-group-header:hover {
  background: var(--glass-bg-hover, color-mix(in srgb, var(--color-text) 4%, transparent));
}

.st-collapse-icon {
  transition: transform 0.15s;
  font-size: 12px;
  opacity: 0.6;
}
.st-collapse-icon.expanded {
  transform: rotate(90deg);
}

.st-group-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.st-group-count {
  color: var(--el-text-color-secondary, #94a3b8);
  font-size: 11px;
  font-weight: 400;
}

.st-group-rename {
  flex: 1;
  min-width: 0;
  height: 24px;
  border: 1px solid var(--el-color-primary, #409eff);
  border-radius: 4px;
  padding: 0 6px;
  font-size: 13px;
  font-weight: 600;
  background: var(--glass-bg, #fff);
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
  outline: none;
}

.st-group-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 0 4px 16px;
}

.st-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  background: var(--el-fill-color-blank, #fff);
}

.st-item-main {
  min-width: 0;
  flex: 1;
}

.st-item-name {
  font-weight: 600;
  font-size: 13px;
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.st-item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.st-item-sub {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
}
.st-runbook-success { color: var(--el-color-success, #22c55e); }
.st-runbook-failed { color: var(--el-color-danger, #ef4444); }
.st-runbook-rolled_back,
.st-runbook-cancelled { color: var(--el-color-warning, #f59e0b); }
.st-runbook-approved { color: var(--el-color-success, #22c55e); }

.st-item-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.st-form-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.st-form-title {
  font-weight: 600;
  font-size: 14px;
}

.st-form {
  flex: 1;
  overflow-y: auto;
  padding-right: 4px;
}
.st-form :deep(.el-input-number),
.st-form :deep(.el-time-picker),
.st-form :deep(.el-date-editor) { width: 100%; }

.st-sched-stack { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.st-sched-stack :deep(.el-input-number),
.st-sched-stack :deep(.el-date-editor),
.st-sched-stack :deep(.el-select) { width: 100%; }
.st-sched-row { display: flex; align-items: center; gap: 6px; width: 100%; }
.st-sched-row :deep(.el-input-number) { flex: 1; }
.st-sched-unit { font-size: 12px; color: var(--el-text-color-secondary, #64748b); flex-shrink: 0; }

.st-form-hint {
  color: var(--el-text-color-secondary, #64748b);
  font-size: var(--font-size-xs);
  margin: 6px 0 10px;
  line-height: 1.5;
}

.st-form-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--el-border-color-lighter, var(--glass-border, color-mix(in srgb, var(--color-text) 6%, transparent)));
}

@media (max-width: 767px) {
  .st-item {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
