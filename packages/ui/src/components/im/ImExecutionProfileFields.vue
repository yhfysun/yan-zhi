<template>
  <section class="execution-profile" aria-labelledby="im-execution-title">
    <header class="execution-profile-head">
      <div class="execution-profile-icon" aria-hidden="true">
        <el-icon :size="17"><Cpu /></el-icon>
      </div>
      <div>
        <h3 id="im-execution-title">机器人执行配置</h3>
        <p>决定收到消息后使用哪个模式、智能体、模型和工作区。</p>
      </div>
    </header>

    <div class="execution-grid">
      <label class="execution-field">
        <span>执行模式</span>
        <el-select v-model="profile.mode" filterable allow-create placeholder="选择模式">
          <el-option
            v-for="option in modeOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </label>

      <label class="execution-field">
        <span>智能体</span>
        <el-select
          v-model="profile.agentId"
          filterable
          placeholder="选择主智能体"
          @change="syncAgentDefaults"
        >
          <el-option
            v-for="agent in availableAgents"
            :key="agent.id"
            :label="agent.name"
            :value="agent.id"
          />
        </el-select>
      </label>

      <label class="execution-field">
        <span>默认模型</span>
        <el-select
          :model-value="profile.modelId || ''"
          filterable
          clearable
          placeholder="跟随用户默认模型"
          @update:model-value="selectModel"
        >
          <el-option-group
            v-for="group in modelGroups"
            :key="group.id"
            :label="group.name"
          >
            <el-option
              v-for="model in group.models"
              :key="model.id"
              :label="model.alias || model.modelId"
              :value="model.id"
            >
              <span>{{ model.alias || model.modelId }}</span>
              <span class="model-api-id">{{ model.modelId }}</span>
            </el-option>
          </el-option-group>
        </el-select>
      </label>

      <label class="execution-field">
        <span>思考强度</span>
        <el-select v-model="profile.reasoningEffort" placeholder="跟随模型默认">
          <el-option
            v-for="option in effortOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </label>

      <label class="execution-field execution-field-wide">
        <span>工作区</span>
        <el-select
          :model-value="profile.spaceId || ''"
          clearable
          filterable
          placeholder="不绑定工作区"
          @update:model-value="(value: string) => profile.spaceId = value || null"
        >
          <el-option
            v-for="space in spaces"
            :key="space.id"
            :label="space.name"
            :value="space.id"
          >
            <span>{{ space.name }}</span>
            <span class="space-dir">{{ space.dirPath || '未设置目录' }}</span>
          </el-option>
        </el-select>
      </label>

      <label class="execution-field">
        <span>工具权限</span>
        <el-select v-model="profile.permissionMode">
          <el-option label="只读，敏感操作单独授权" value="readonly" />
          <el-option label="标准，读写按规则执行" value="default" />
          <el-option label="完全，本会话不弹路径授权" value="all" />
        </el-select>
      </label>

      <div class="execution-field execution-field-wide">
        <span id="im-message-policy-label">运行中收到新消息</span>
        <div class="execution-segment" role="radiogroup" aria-labelledby="im-message-policy-label">
          <button
            v-for="option in messagePolicyOptions"
            :key="option.value"
            type="button"
            role="radio"
            :aria-checked="profile.messagePolicy === option.value"
            :class="{ active: profile.messagePolicy === option.value }"
            @click="profile.messagePolicy = option.value"
          >
            <el-icon :size="14"><component :is="option.icon" /></el-icon>
            <span>{{ option.label }}</span>
            <small>{{ option.desc }}</small>
          </button>
        </div>
      </div>
    </div>

    <div class="execution-foot">
      <span class="execution-note">
        配置变更只影响之后创建的会话；当前会话发送 <code>/new</code> 后生效。
      </span>
      <span class="execution-scope">{{ modeLabel }} · {{ agentLabel }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Clock, Cpu, Message } from '@element-plus/icons-vue';
import type {
  ImExecutionAgentOption,
  ImExecutionModelOption,
  ImExecutionPlatformOption,
  ImExecutionProfileForm,
  ImExecutionSpaceOption,
} from './execution-profile';

const profile = defineModel<ImExecutionProfileForm>({ required: true });

const props = withDefaults(defineProps<{
  agents?: ImExecutionAgentOption[];
  models?: ImExecutionModelOption[];
  spaces?: ImExecutionSpaceOption[];
  platforms?: ImExecutionPlatformOption[];
}>(), {
  agents: () => [],
  models: () => [],
  spaces: () => [],
  platforms: () => [],
});

const modeOptions = [
  { value: 'office', label: '办公模式' },
  { value: 'dev', label: '开发模式' },
  { value: 'ops', label: '运维模式' },
  { value: 'sec', label: '安全模式' },
  { value: 'wf', label: '工作流模式' },
  { value: 'rpa', label: '自动化模式' },
  { value: 'clip', label: '剪辑模式' },
  { value: 'shop', label: '店铺运营模式' },
  { value: 'learning', label: '学习模式' },
];

const effortOptions = [
  { value: 'auto', label: '跟随智能体' },
  { value: 'minimal', label: '最小' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '超高' },
];

const messagePolicyOptions = [
  { value: 'queue' as const, label: '排队', desc: '任务完成后处理', icon: Clock },
  { value: 'steer' as const, label: '插话', desc: '并入当前任务', icon: Message },
];

const availableAgents = computed(() => props.agents.filter((agent) => {
  const kind = agent.agent_kind ?? agent.agentKind ?? 'main';
  return kind !== 'sub' && agent.type !== 'workflow';
}));

const modelGroups = computed(() => {
  const platformNames = new Map(props.platforms.map((platform) => [platform.id, platform.name]));
  const groups = new Map<string, { id: string; name: string; models: ImExecutionModelOption[] }>();
  for (const model of props.models) {
    if (model.enabled === false || model.visible === false || model.type !== 'llm') continue;
    const id = model.platformId;
    if (!id) continue;
    if (!groups.has(id)) {
      groups.set(id, { id, name: platformNames.get(id) || id, models: [] });
    }
    groups.get(id)!.models.push(model);
  }
  return [...groups.values()];
});

const modeLabel = computed(() => (
  modeOptions.find((option) => option.value === profile.value.mode)?.label || profile.value.mode
));

const agentLabel = computed(() => (
  availableAgents.value.find((agent) => agent.id === profile.value.agentId)?.name || '未选择智能体'
));

function syncAgentDefaults(agentId: string): void {
  const agent = availableAgents.value.find((item) => item.id === agentId);
  const platformId = agent?.platform_id || agent?.platformId || '';
  const modelId = agent?.model_id || agent?.modelId || '';
  if (platformId && modelId) {
    profile.value.platformId = platformId;
    profile.value.modelId = modelId;
  }
}

function selectModel(modelId: string): void {
  if (!modelId) {
    profile.value.platformId = null;
    profile.value.modelId = null;
    return;
  }
  const model = props.models.find((item) => item.id === modelId);
  profile.value.platformId = model?.platformId || null;
  profile.value.modelId = modelId;
}
</script>

<style scoped>
.execution-profile {
  margin: 0 0 18px 110px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 13%, transparent);
  border-radius: 8px;
  background: var(--skin-panel-bg, var(--glass-bg));
  color: var(--color-text);
}

.execution-profile-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}

.execution-profile-icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}

.execution-profile-head h3 {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
}

.execution-profile-head p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 18px;
}

.execution-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.execution-field {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.execution-field > span {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 18px;
}

.execution-field-wide {
  grid-column: 1 / -1;
}

.model-api-id,
.space-dir {
  margin-left: 10px;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.execution-segment {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.execution-segment button {
  min-height: 48px;
  padding: 8px 10px;
  display: grid;
  grid-template-columns: 16px auto;
  gap: 3px 7px;
  align-content: center;
  justify-content: start;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 13%, transparent);
  border-radius: 7px;
  background: var(--skin-input-bg, var(--color-bg-elevated));
  color: var(--color-text);
  text-align: left;
  transition: border-color 140ms ease, background 140ms ease;
}

.execution-segment button:hover {
  border-color: color-mix(in srgb, var(--color-primary) 45%, transparent);
}

.execution-segment button.active {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 9%, var(--skin-input-bg, var(--color-bg-elevated)));
  color: var(--color-primary);
}

.execution-segment button span {
  font-size: 12px;
  font-weight: 650;
}

.execution-segment button small {
  grid-column: 2;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.execution-foot {
  margin-top: 12px;
  padding-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-top: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
}

.execution-note {
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.5;
}

.execution-note code {
  padding: 1px 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--skin-text, var(--color-text)) 6%, transparent);
  color: var(--color-primary);
}

.execution-scope {
  flex: none;
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 650;
}

@media (max-width: 767px) {
  .execution-profile {
    margin-left: 0;
  }

  .execution-grid {
    grid-template-columns: 1fr;
  }

  .execution-field-wide {
    grid-column: auto;
  }

  .execution-foot {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
