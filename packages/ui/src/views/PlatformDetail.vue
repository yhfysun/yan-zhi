<template>
  <div class="page">
    <header class="page-header">
      <div class="header-left">
        <el-button v-if="!embedded" text @click="back"><el-icon><ArrowLeft /></el-icon> 返回</el-button>
        <h2 class="page-title">{{ platform?.name || '平台详情' }}</h2>
        <span :class="['status-dot', platform?.status]"></span>
      </div>
      <div v-if="platformManageable" class="header-actions header-actions-desktop">
        <el-button @click="fetchRemote" :loading="fetching">拉取远程模型</el-button>
        <el-button @click="batchMode = !batchMode" :type="batchMode ? 'warning' : ''">
          {{ batchMode ? '取消' : '批量' }}
        </el-button>
        <el-button type="primary" @click="openAddModel"><el-icon><Plus /></el-icon> 手动添加</el-button>
      </div>
    </header>

    <div v-if="platformManageable" class="header-actions-mobile">
      <el-button size="small" @click="fetchRemote" :loading="fetching">同步模型</el-button>
      <el-button size="small" @click="batchMode = !batchMode" :type="batchMode ? 'warning' : ''">
        {{ batchMode ? '取消' : '批量' }}
      </el-button>
      <el-button size="small" type="primary" :icon="Plus" @click="openAddModel">添加</el-button>
    </div>

    <!-- 平台级总开关：关掉后本平台全部模型不进下拉、不参与智能体选型，且所有调用通道（代理/定时任务）直接拒绝（模型行保留，随时可恢复） -->
    <div class="llm-expose-bar" :class="{ off: platform?.llmEnabled === false }">
      <div class="llm-expose-text">
        <span class="llm-expose-title">可供大模型调用</span>
        <span class="llm-expose-desc">关闭后，本平台模型会从下拉中隐藏并拒绝调用；模型数据不会删除。</span>
      </div>
      <el-switch :model-value="platform?.llmEnabled !== false" :loading="llmExposeSaving" @change="togglePlatformLlm" />
    </div>

    <!-- 模型搜索 / 类型筛选：模型多时按关键字与类型快速定位，不改动任何数据 -->
    <SearchToolbar
      v-model:query="modelKeyword"
      placeholder="搜索模型 ID / 别名 / 描述"
      :count="filteredModels.length"
    >
      <template #actions>
        <el-select v-model="modelTypeFilter" size="small" class="model-filter-type" placeholder="全部类型">
          <el-option label="全部类型" value="" />
          <el-option v-for="t in modelTypeOptions" :key="t.value" :label="t.label" :value="t.value" />
        </el-select>
        <span v-if="filterActive" class="model-filter-count">显示 {{ filteredModels.length }} / {{ models.length }}</span>
        <el-button v-if="filterActive" size="small" text @click="clearModelFilter">重置</el-button>
      </template>
    </SearchToolbar>

    <div v-if="batchMode" class="batch-toolbar">
      <span>已选 {{ selectedModelIds.size }} 个</span>
      <el-button size="small" :disabled="models.length === 0" @click="batchSelectAll">全选</el-button>
      <el-button size="small" type="primary" :disabled="selectedModelIds.size === 0" @click="showBatchContext = true">批量设置上下文</el-button>
      <el-button size="small" type="danger" :disabled="selectedModelIds.size === 0" @click="batchDeleteModels">批量删除</el-button>
    </div>

    <div class="model-grid">
      <div
        v-for="m in filteredModels"
        :key="m.id"
        class="model-card"
        :class="{ disabled: !m.enabled, 'llm-hidden': m.visible === false }"
        @click="onCardClick(m)"
      >
        <el-checkbox
          v-if="batchMode && !m.isBuiltin"
          :model-value="selectedModelIds.has(m.id)"
          class="model-card-check"
          @click.stop
          @change="toggleModelSelect(m.id)"
        />
        <div class="model-card-top">
          <div class="model-card-icon" :class="m.type">{{ (m.alias || m.modelId).slice(0, 2) }}</div>
          <div class="model-card-head">
            <div class="model-card-name">{{ m.alias || m.modelId }}</div>
            <div class="model-card-id">{{ m.modelId }}</div>
          </div>
          <el-switch v-if="!m.isBuiltin" v-model="m.enabled" size="small" @click.stop @change="toggleEnabled(m)" />
        </div>

        <div class="model-card-meta">
          <div class="model-card-tags">
            <el-tag size="small" :type="m.type === 'llm' ? 'primary' : 'info'" effect="light">{{ m.type }}</el-tag>
            <el-tag v-if="m.isDefault" size="small" type="warning" effect="dark">默认</el-tag>
            <el-tag
              v-if="priorityOf(m) !== 0"
              size="small"
              :type="priorityOf(m) > 0 ? 'success' : priorityOf(m) < 0 ? 'danger' : 'info'"
              effect="plain"
            >优先级 {{ priorityOf(m) }}</el-tag>
            <el-tag v-if="m.visible === false" size="small" type="info" effect="dark">已隐藏</el-tag>
            <el-tag v-if="m.isBuiltin" size="small" type="warning" effect="dark">内置</el-tag>
            <el-tag v-for="cap in (m.capabilities || [])" :key="cap" size="small" type="info">
              {{ capabilityLabel(cap) }}
            </el-tag>
          </div>

          <div class="model-card-stats">
            <div class="stat-item">
              <el-icon><Expand /></el-icon>
              <span>{{ formatWindow(m.contextWindow) }} 上下文</span>
            </div>
            <div class="stat-item price-stat" :title="priceTitle(m)">
              <span>{{ priceLabel(m) }}</span>
            </div>
          </div>
        </div>

        <div v-if="m.description" class="model-card-desc">{{ m.description }}</div>

        <div class="model-card-foot">
          <div class="model-card-actions" @click.stop>
            <el-dropdown trigger="click" @command="(k: string) => runCapabilityTest(m, k)">
              <el-button size="small" :loading="testing === m.id">
                测试<el-icon class="el-icon--right"><ArrowDown /></el-icon>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-for="k in testKindsOf(m)" :key="k.kind" :command="k.kind">
                    {{ k.label }}
                  </el-dropdown-item>
                  <el-dropdown-item command="__auto" divided>
                    自动检测全部并勾选
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-tag v-if="m.isPublic && (platformShared || !canShareModels)" size="small" type="success" effect="plain">共享</el-tag>
            <el-dropdown trigger="click" placement="bottom-end" @command="(action: string) => runModelAction(m, action)">
              <el-button size="small" circle :icon="MoreFilled" aria-label="更多模型操作" title="更多模型操作" />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="visibility">
                    {{ m.visible === false ? '恢复可见' : '隐藏模型' }}
                  </el-dropdown-item>
                  <el-dropdown-item v-if="!m.isBuiltin" command="edit">编辑模型</el-dropdown-item>
                  <el-dropdown-item v-if="!m.isBuiltin && !m.isDefault" command="default">设为默认</el-dropdown-item>
                  <el-dropdown-item
                    v-if="canShareModels && !platformShared"
                    command="share"
                    :disabled="sharingModelId === m.id"
                  >{{ m.isPublic ? '取消共享' : '共享模型' }}</el-dropdown-item>
                  <el-dropdown-item v-if="canShareModels" command="authorize">设置授权</el-dropdown-item>
                  <el-dropdown-item divided command="delete">
                    <span class="model-action-danger">删除模型</span>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
      </div>

      <div v-if="platformManageable" class="model-card add-card" @click="openAddModel">
        <el-icon :size="32"><Plus /></el-icon>
        <span>添加模型</span>
      </div>

      <EmptyState v-if="models.length === 0 && !fetching" compact title="暂无模型，点击拉取远程模型或手动添加" />
      <EmptyState v-else-if="filteredModels.length === 0" compact title="没有匹配的模型，换个关键字或类型试试" />
    </div>

    <!-- 手动添加 / 编辑模型：分类 Tab，常用字段放首页；内容自适应高度，不再强制 80vh 滚动 -->
    <FormDialog
      v-model="showAdd"
      :title="editingModelId ? '编辑模型' : '添加模型'"
      width="720px"
      dialog-class="compact-dialog model-edit-dialog"
      @closed="resetModelForm"
    >
      <div class="model-dialog">
        <header class="model-dialog-identity">
          <div class="model-dialog-avatar" :class="form.type">
            {{ (form.alias || form.modelId || 'M').slice(0, 2).toUpperCase() }}
          </div>
          <div class="model-dialog-identity-copy">
            <strong>{{ form.alias || form.modelId || (editingModelId ? '未命名模型' : '新模型') }}</strong>
            <span>{{ form.modelId || '填写平台真实模型 ID' }} · {{ currentTypeLabel }}</span>
          </div>
          <el-tag v-if="editingModelId" size="small" effect="plain">编辑中</el-tag>
          <el-tag v-else size="small" type="success" effect="plain">新增</el-tag>
        </header>

        <div class="model-dialog-tabs" role="tablist" aria-label="模型配置分类">
          <button
            v-for="tab in modelTabs"
            :key="tab.key"
            type="button"
            role="tab"
            class="model-dialog-tab"
            :class="{ active: modelTab === tab.key }"
            :aria-selected="modelTab === tab.key"
            :title="tab.hint"
            @click="modelTab = tab.key"
          >
            <component :is="tab.icon" :size="14" />
            <span>{{ tab.label }}</span>
            <em v-if="tab.key === 'capabilities'">{{ form.capabilities.length }}</em>
            <i v-else-if="tab.key === 'pricing' && hasPricing" class="model-tab-dot" aria-label="已配置价格" />
          </button>
        </div>

        <section v-show="modelTab === 'basic'" class="model-tab-pane" role="tabpanel" aria-label="常用信息">
          <el-form class="model-edit-form model-basic-form" label-position="top">
            <div class="model-form-grid">
              <el-form-item label="模型 ID" class="span-2">
                <el-input v-model="form.modelId" class="model-id-input" placeholder="如：gpt-4o-mini" />
                <div class="form-hint">必须与平台 API 的模型名一致，保存后作为调用参数。</div>
              </el-form-item>
              <el-form-item label="显示别名" class="span-2">
                <el-input v-model="form.alias" placeholder="展示在模型列表与对话里的名字，留空则显示模型 ID" />
              </el-form-item>
              <el-form-item label="模型类型">
                <div v-if="isMobileShell" class="model-type-grid" role="group" aria-label="模型类型">
                  <button
                    v-for="option in modelTypeChoices"
                    :key="option.value"
                    type="button"
                    class="model-type-choice"
                    :class="{ active: form.type === option.value }"
                    :aria-pressed="form.type === option.value"
                    @click="form.type = option.value"
                  >
                    {{ option.label }}
                  </button>
                </div>
                <el-select v-else v-model="form.type">
                  <el-option v-for="option in modelTypeChoices" :key="option.value" :label="option.label" :value="option.value" />
                </el-select>
              </el-form-item>
              <el-form-item label="上下文窗口">
                <div class="ctx-field">
                  <el-input-number v-model="form.contextWindowK" :min="1" :step="16" :precision="0" controls-position="right" />
                  <span class="ctx-unit">K tokens</span>
                  <el-button
                    v-for="p in ctxPresets"
                    :key="p.k"
                    size="small"
                    class="ctx-preset-btn"
                    :type="form.contextWindowK === p.k ? 'primary' : ''"
                    @click="form.contextWindowK = p.k"
                  >{{ p.label }}</el-button>
                </div>
                <div class="form-hint">留空 = 未声明；1M 档按 1048576 tokens 保存。</div>
              </el-form-item>
              <el-form-item label="输出上限">
                <el-input-number v-model="form.maxTokens" :min="256" :step="1024" :precision="0" controls-position="right" placeholder="跟随厂商默认" />
                <div class="form-hint">留空 = 按模型厂商默认（不向请求发 max_tokens）；本地小模型可在此填实际支持的上限。</div>
              </el-form-item>
              <el-form-item label="思考强度">
                <el-select v-model="form.reasoningEffort" placeholder="跟随厂商默认" clearable>
                  <el-option label="最小" value="minimal" /><el-option label="低" value="low" />
                  <el-option label="中" value="medium" /><el-option label="高" value="high" />
                  <el-option label="超高" value="xhigh" />
                </el-select>
              </el-form-item>
              <el-form-item label="描述" class="span-2">
                <el-input v-model="form.description" type="textarea" :rows="2" placeholder="模型描述：用途、专长、适用场景等（供智能体选型时参考）" />
              </el-form-item>
            </div>
          </el-form>
        </section>

        <section v-show="modelTab === 'capabilities'" class="model-tab-pane" role="tabpanel" aria-label="能力测试">
          <div class="model-section-head">
            <div>
              <strong>能力清单与实测</strong>
              <span>勾选声明能力，或点「测试」按真实调用结果自动勾上；未保存的新模型需先保存再测试。</span>
            </div>
          </div>
          <el-checkbox-group v-model="form.capabilities" class="cap-grid">
            <div
              v-for="c in CAP_DEFS"
              :key="c.value"
              class="cap-row"
              :class="{ selected: form.capabilities.includes(c.value) }"
            >
              <div class="cap-row-main">
                <el-checkbox :value="c.value">{{ c.label }}</el-checkbox>
                <span class="cap-desc">{{ c.desc }}</span>
              </div>
              <el-button
                size="small"
                text
                type="primary"
                class="cap-test-btn"
                :loading="capTesting === c.kind"
                :disabled="!editingModelId"
                :title="editingModelId ? `实测${c.label}` : '保存模型后可测试'"
                @click="testCapabilityInForm(c)"
              >
                <FlaskConical v-if="capTesting !== c.kind" :size="13" />
                测试
              </el-button>
            </div>
          </el-checkbox-group>
          <div class="model-dialog-note">
            <Info :size="14" />
            <span>推理（问答）能正常多步回答即默认具备；图片 / 视频生成对所有模型开放测试，以实测为准。</span>
          </div>
        </section>

        <section v-show="modelTab === 'priority'" class="model-tab-pane" role="tabpanel" aria-label="调度优先级">
          <div class="model-section-head">
            <div>
              <strong>调度优先级</strong>
              <span>所有工具自动选模时数值越大越优先；显式指定模型或手工候选池顺序仍优先，默认「普通」。</span>
            </div>
          </div>
          <div class="priority-options" role="group" aria-label="调度优先级预设">
            <button
              v-for="p in priorityPresets"
              :key="p.value"
              type="button"
              class="priority-option"
              :class="{ active: form.priority === p.value }"
              :aria-pressed="form.priority === p.value"
              :title="`优先级 ${p.value}`"
              @click="form.priority = p.value"
            >
              <strong>{{ p.label }}</strong>
              <small>{{ p.value > 0 ? `+${p.value}` : p.value }}</small>
            </button>
          </div>
          <div class="priority-custom">
            <span>自定义数值</span>
            <el-input-number
              v-model="form.priority"
              :min="-1000"
              :max="1000"
              :step="10"
              :precision="0"
              aria-label="模型调度优先级"
            />
            <small>当前：{{ priorityLabel(form.priority) }}，数值越大越优先</small>
          </div>
        </section>

        <section v-show="modelTab === 'pricing'" class="model-tab-pane" role="tabpanel" aria-label="价格计费">
          <div class="model-section-head">
            <div>
              <strong>价格与计费（可选）</strong>
              <span>按厂商价目表填写每百万 tokens 单价；全部为 0 表示未配置，不展示为免费。</span>
            </div>
            <el-select v-model="form.pricingCurrency" size="small" class="price-currency-select" aria-label="计费币种">
              <el-option label="CNY · 元" value="CNY" />
              <el-option label="USD · 美元" value="USD" />
            </el-select>
          </div>
          <div class="price-grid">
            <div class="price-item">
              <span class="price-label">输入</span>
              <el-input-number v-model="form.pricingInput" :min="0" :step="1" :precision="2" controls-position="right" />
            </div>
            <div class="price-item">
              <span class="price-label">输出</span>
              <el-input-number v-model="form.pricingOutput" :min="0" :step="1" :precision="2" controls-position="right" />
            </div>
            <div class="price-item">
              <span class="price-label">缓存命中</span>
              <el-input-number v-model="form.pricingCacheRead" :min="0" :step="0.5" :precision="2" controls-position="right" />
            </div>
            <div class="price-item">
              <span class="price-label">缓存写入</span>
              <el-input-number v-model="form.pricingCacheWrite" :min="0" :step="0.5" :precision="2" controls-position="right" />
            </div>
          </div>
          <div class="model-dialog-note">
            <Info :size="14" />
            <span>留空或全为 0 时使用内置参考价（如有）；未配价的调用在费用统计里记为「未计价」，金额会偏低。</span>
          </div>
        </section>
      </div>

      <template #footer="{ close }">
        <div class="model-dialog-footer">
          <div class="model-dialog-footer-info">
            <Info :size="14" />
            <span>{{ editingModelId ? '保存后会立即应用到后续调用。' : '保存后可在模型卡片上继续测试能力、设为默认或共享。' }}</span>
          </div>
          <div class="model-dialog-footer-actions">
            <el-button :disabled="modelSaving" @click="close">取消</el-button>
            <el-button type="primary" :loading="modelSaving" @click="addOrEditModel">
              {{ editingModelId ? '保存修改' : '添加模型' }}
            </el-button>
          </div>
        </div>
      </template>
    </FormDialog>

    <FormDialog
      v-model="showBatchContext"
      title="批量设置上下文窗口"
      width="420px"
      :confirm-text="`应用 (${selectedModelIds.size} 个)`"
      :loading="batchSaving"
      @submit="applyBatchContext"
    >
      <el-form label-width="100px">
        <el-form-item label="上下文窗口">
          <div class="ctx-editor">
            <div class="ctx-input-row">
              <el-input-number v-model="batchContextWindowK" :min="1" :step="16" :precision="0" />
              <span class="form-tip">K tokens</span>
              <el-button
                v-for="p in ctxPresets"
                :key="p.k"
                size="small"
                class="ctx-preset-btn"
                :type="batchContextWindowK === p.k ? 'primary' : ''"
                @click="batchContextWindowK = p.k"
              >{{ p.label }}</el-button>
            </div>
          </div>
        </el-form-item>
      </el-form>
    </FormDialog>

    <!-- 测试结果 -->
    <el-dialog v-model="testResultDialog" :title="testResult.title || '模型测试结果'" width="520px">
      <div class="test-result">
        <el-result
          v-if="!testResult.list?.length"
          :icon="testResult.ok ? 'success' : 'error'"
          :title="testResult.ok ? '测试通过' : '测试未通过'"
          :sub-title="testResult.msg"
        />
        <div v-else class="cap-result-list">
          <div v-for="r in testResult.list" :key="r.kind" class="cap-result-row">
            <el-tag size="small" :type="r.ok ? 'success' : 'danger'" effect="light">{{ r.label }}</el-tag>
            <span class="cap-result-msg">{{ r.ok ? '通过' : '未通过' }} · {{ r.msg }}</span>
            <span class="cap-result-ms">{{ r.durationMs }}ms</span>
          </div>
        </div>
        <div v-if="testResult.ok && !testResult.list?.length" class="test-detail">
          <div>耗时：{{ testResult.durationMs }}ms</div>
          <div v-if="testResult.finishReason">finish_reason：{{ testResult.finishReason }}</div>
        </div>
        <div v-if="testResult.detail" class="test-detail">模型回答：{{ testResult.detail }}</div>
        <div v-if="testResult.applied?.length" class="test-detail">
          已自动勾选能力：{{ testResult.applied.join('、') }}
        </div>
      </div>
    </el-dialog>

    <ResourceAclDialog v-model:visible="aclVisible" type="model" :id="aclTarget?.id || ''" :name="aclTarget?.name || '模型'" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Plus, ArrowLeft, Expand, ArrowDown, MoreFilled } from '@element-plus/icons-vue';
import {
  SlidersHorizontal,
  Sparkles,
  Gauge,
  CircleDollarSign,
  Info,
  FlaskConical,
} from 'lucide-vue-next';
import { ElMessage, ElMessageBox } from 'element-plus';
import { usePlatformStore } from '../stores';
import { useAuthStore } from '../stores/auth';
import { normalizePricing, resolvePresetPricing } from '@yan-zhi/shared';
import ResourceAclDialog from '../components/common/ResourceAclDialog.vue';
import { filterModels, modelTypeOptions as buildModelTypeOptions, isFilterActive } from '../utils/modelFilter';
import SearchToolbar from '../components/common/SearchToolbar.vue';
import EmptyState from '../components/common/EmptyState.vue';
import FormDialog from '../components/FormDialog.vue';
import { useMobileShell } from '../composables/useMobileShell';

const props = defineProps<{
  /** 弹窗内嵌时直接传入平台 ID；不传则回退到路由参数（/models/:platformId） */
  platformId?: string;
  /** 内嵌模式（如设置弹窗中）：隐藏「返回」按钮 */
  embedded?: boolean;
}>();
const emit = defineEmits<{ (e: 'models-changed'): void }>();

const route = useRoute();
const router = useRouter();
const store = usePlatformStore();
const platformId = computed(() => props.platformId || (route.params.platformId as string));
const platform = computed(() => store.platforms.find((p) => p.id === platformId.value));
/**
 * 平台是否开放「拉取远程模型 / 手动添加 / 批量」管理入口。
 * ★ 与数据层守卫同语义（stores/platform.ts 的 assertEditablePlatform / fetchRemoteModels、
 *   本文件 fetchRemote()）：目录厂商平台（isBuiltin 且有 presetKey，如 DeepSeek / Z.ai）
 *   本就允许管理，UI 不能只按 isBuiltin 一刀切隐藏——否则数据层开放、入口却不存在。
 *   非目录内置平台（isBuiltin 且无 presetKey，模型由本地模型商城等服务端直写）才隐藏。
 */
const platformManageable = computed(
  () => !platform.value?.isBuiltin || !!(platform.value as any)?.presetKey,
);
const models = computed(() => store.models.filter((m) => m.platformId === platformId.value));

// ── 单模型共享（管理员统一创建语义；guest 单机恒可，multi 需 share.model.publish） ──
const authStore = useAuthStore();
const canShareModels = computed(() => {
  if (!authStore.authRequired) return true;
  return authStore.hasPermission('share.model.publish');
});
const aclVisible = ref(false);
const aclTarget = ref<{ id: string; name: string } | null>(null);
/** 别人的共享平台：模型行只读（共享开关/编辑/删除都归 owner） */
const platformShared = computed(() => !!platform.value?.shared);
const sharingModelId = ref('');
async function toggleShareModel(m: any) {
  const toPublic = !m.isPublic;
  sharingModelId.value = m.id;
  try {
    await store.setModelShared(m.id, toPublic);
    ElMessage.success(toPublic ? '已共享：全部用户可见可用' : '已取消共享');
  } catch (e: any) {
    ElMessage.error('操作失败: ' + (e?.message || e));
  } finally {
    sharingModelId.value = '';
  }
}

function runModelAction(m: any, action: string): void {
  if (action === 'visibility') void toggleVisible(m);
  else if (action === 'edit') editModel(m);
  else if (action === 'default') void setDefault(m);
  else if (action === 'share') void toggleShareModel(m);
  else if (action === 'authorize') {
    aclTarget.value = { id: m.id, name: m.alias || m.modelId };
    aclVisible.value = true;
  } else if (action === 'delete') {
    void del(m);
  }
}

// ── 模型搜索 / 类型筛选（纯前端过滤，不动数据；空关键字 + 空类型 = 全量） ──
const modelKeyword = ref('');
const modelTypeFilter = ref('');
/** 类型下拉只列本平台真实出现过的类型（不列空选项） */
const modelTypeOptions = computed(() => buildModelTypeOptions(models.value));
/** 过滤逻辑收口在 utils/modelFilter（唯一实现，见该文件注释） */
const filteredModels = computed(() =>
  filterModels(models.value, { keyword: modelKeyword.value, type: modelTypeFilter.value }),
);
const filterActive = computed(() => isFilterActive({ keyword: modelKeyword.value, type: modelTypeFilter.value }));
function clearModelFilter() {
  modelKeyword.value = '';
  modelTypeFilter.value = '';
}

const supportsEmbeddings = computed(() => platform.value?.protocol !== 'anthropic');
const isMobileShell = useMobileShell();
const modelTypeChoices = computed(() => [
  { value: 'llm', label: 'LLM' },
  ...(supportsEmbeddings.value ? [{ value: 'embedding', label: '向量' }] : []),
  { value: 'rerank', label: '重排' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'tts', label: 'TTS' },
]);
const showAdd = ref(false);
const editingModelId = ref('');
const modelSaving = ref(false);
const modelTabs = [
  { key: 'basic', label: '常用', hint: '模型 ID、别名、类型、上下文窗口', icon: SlidersHorizontal },
  { key: 'capabilities', label: '能力', hint: '能力声明与实测', icon: Sparkles },
  { key: 'priority', label: '调度', hint: '调度优先级', icon: Gauge },
  { key: 'pricing', label: '价格', hint: '价格与计费', icon: CircleDollarSign },
] as const;
type ModelTabKey = typeof modelTabs[number]['key'];
const modelTab = ref<ModelTabKey>('basic');
const fetching = ref(false);
const testing = ref('');
const testResultDialog = ref(false);
const testResult = ref<{
  ok: boolean;
  msg: string;
  title?: string;
  durationMs?: number;
  finishReason?: string;
  detail?: string;
  applied?: string[];
  list?: { kind: string; label: string; ok: boolean; msg: string; durationMs: number }[];
}>({ ok: false, msg: '' });
const batchMode = ref(false);
const selectedModelIds = ref<Set<string>>(new Set());
const showBatchContext = ref(false);
const batchContextWindowK = ref(1024);
const batchSaving = ref(false);
// 上下文窗口预设档位（K tokens 为单位；1M = 1024K = 1048576 tokens，存储层仍存 token 数）
// 只保留 1M 快捷档：默认档已经是 1M，档位按钮太多反而占版面
const ctxPresets = [{ k: 1024, label: '1M' }];
const priorityPresets = [
  { value: 100, label: '最高' },
  { value: 50, label: '高' },
  { value: 0, label: '普通' },
  { value: -50, label: '低' },
  { value: -100, label: '最低' },
];
/** 能力项与对应测试：推理用「基础问答」测（能问答即具备多步推理）；图片/视频生成对所有模型放开 */
const CAP_DEFS = [
  { value: 'function_call', label: '函数调用', kind: 'function_call', desc: '工具 / MCP 调用' },
  { value: 'vision', label: '视觉', kind: 'vision', desc: '识图、看截图' },
  { value: 'reasoning', label: '推理（问答）', kind: 'chat', desc: '多步回答与规划' },
  { value: 'image', label: '图片生成', kind: 'image', desc: '生图模型' },
  { value: 'video', label: '视频生成', kind: 'video', desc: '生视频模型' },
];
// 能力不按模型类型收窄：平台目录里的 type 常与实际能力不符（如媒体模型被标成 llm），
// 一律放开勾选与测试，以实测结果为准（通过自动勾上，不通过不勾）
const capTesting = ref('');

/**
 * ★★★ D7（2026-10-10）：`contextWindowK` 默认**留空**（此前是 1024 = 1M）。
 *
 * ★ 为什么必须改（实测）：后端 `resolveContextWindow` 把"**恰好等于 1M**"判为
 *   "用户没填、是我们写进去的默认值"→ 退回 32K 保守估算（注释里论证过"误判成本不对称"）。
 *   但本表单**新增时预填 1024K** ⇒ "没填"与"真 1M"在数据层**完全同形**（都是 1048576）——
 *   实测生产库 **561 个模型全是 1048576**（含 `glm-5.3-prime`、`deepseek-v4.1-flash`
 *   等**确实 1M** 的模型）⇒ **全部被按 32K 估算**（不是"极少数误判"，是普遍过度保守）。
 * ★ 改法：新增时留空，让用户**显式**选（`ctxPresets` 的 1M 按钮或手填）——
 *   于是"未填"（null）与"真 1M"（1048576）可区分，两边的判据都恢复准确。
 * ★ 留空时提交为 `null`（不是 0/1024）：后端 `resolveContextWindow` 对非有限值退保守值。
 */
const form = ref({
  modelId: '', alias: '', type: 'llm',
  contextWindowK: undefined as number | undefined,
  maxTokens: undefined as number | undefined,
  reasoningEffort: '' as string,
  priority: 0,
  capabilities: ['reasoning'] as string[],
  description: '',
  // 价格四栏（2026-10-17 方案 §3.3）：单位**元/百万**（厂商价目表口径）。
  // 读侧经 normalizePricing 归一化（unit 缺失的旧数据自动 ×1000 —— 读时兜底层，
  // 见同文件 addOrEditModel 的写入侧：新写入一律 unit:'per_1m'）。
  pricingInput: 0, pricingCacheRead: 0, pricingCacheWrite: 0, pricingOutput: 0,
  pricingCurrency: 'CNY' as 'CNY' | 'USD',
});
const currentTypeLabel = computed(() => (
  modelTypeChoices.value.find((item) => item.value === form.value.type)?.label || form.value.type
));
const hasPricing = computed(() => {
  const f = form.value;
  return f.pricingInput > 0 || f.pricingOutput > 0 || f.pricingCacheRead > 0 || f.pricingCacheWrite > 0;
});
function priorityLabel(value: number): string {
  return priorityPresets.find((item) => item.value === value)?.label || '自定义';
}

onMounted(async () => {
  await store.loadPlatforms();
  await store.loadModels(platformId.value);
});

function back() { router.push('/models'); }

function capabilityLabel(cap: string) {
  const m: Record<string, string> = { function_call: '函数调用', vision: '视觉', reasoning: '推理', image: '图片生成', video: '视频生成' };
  return m[cap] || cap;
}

function openAddModel() {
  resetModelForm();
  showAdd.value = true;
}

function formatWindow(n: number | null): string {
  // ★ D7：null = 未声明（不兜成 1M，避免与"真 1M"同形）
  if (n === null || n === undefined) return '未声明';
  if (n >= 1048576) {
    const m = n / 1048576;
    return `${m % 1 === 0 ? m : m.toFixed(1)}M`;
  }
  if (n >= 1024) return `${Math.round(n / 1024)}K`;
  return String(n);
}

function priceLabel(model: any): string {
  const manual = normalizePricing(model?.pricing);
  const pricing = manual?.configured ? manual : resolvePresetPricing(String(model?.modelId || ''))?.pricing;
  if (!pricing?.configured) return '价格未配置';
  const symbol = pricing.currency === 'USD' ? '$' : '¥';
  const prefix = manual?.configured ? '' : '参考 ';
  return `${prefix}${symbol}${pricing.input} / ${symbol}${pricing.output} · 1M`;
}

function priceTitle(model: any): string {
  const manual = normalizePricing(model?.pricing);
  if (manual?.configured) return '手动配置价格：输入 / 输出，每百万 tokens';
  const preset = resolvePresetPricing(String(model?.modelId || ''));
  if (preset) return `${preset.note || '内置参考价'}；用于估算，不替代管理员售价`;
  return '尚未配置输入与输出价格，费用统计会标为未计价';
}

async function fetchRemote() {
  // ★ 目录来源内置平台（有 presetKey）可拉模型（数据层开放，2026-10-18）；
  //   非目录内置平台仍禁（模型由本地模型商城等服务端直写管理）。
  if (platform.value?.isBuiltin && !(platform.value as any)?.presetKey) {
    ElMessage.warning('内置平台不可拉取或修改模型');
    return;
  }
  fetching.value = true;
  try {
    const ids = await store.fetchRemoteModels(platformId.value);
    emit('models-changed');
    ElMessage.success(`拉取成功，新增 ${ids.length} 个模型`);
  } catch (e: any) {
    ElMessage.error(e?.message || '拉取失败');
  } finally { fetching.value = false; }
}

/** 卡片整块可点：直接进编辑，省得去找卡片右下角那个小到看不见的「编辑」 */
function onCardClick(m: any) {
  if (batchMode.value) { toggleModelSelect(m.id); return; }
  editModel(m);
}

function editModel(m: any) {
  if (m.isBuiltin) { ElMessage.warning('内置模型不可编辑'); return; }
  editingModelId.value = m.id;
  modelTab.value = 'basic';
  capTesting.value = '';
  // 读侧归一化走 shared 的 normalizePricing（唯一实现）：unit 缺失的旧数据（元/千）自动 ×1000
  const np = normalizePricing(m.pricing);
  form.value = {
    modelId: m.modelId, alias: m.alias || '', type: m.type || 'llm',
    contextWindowK: Math.max(1, Math.round((m.contextWindow || 1048576) / 1024)),
    maxTokens: m.maxTokens ?? undefined,
    reasoningEffort: m.reasoningEffort || '',
    priority: Number(m.priority) || 0,
    // 历史模型未标能力且是 llm → 预勾「推理」（能问答即具备），其它能力仍以数据库为准
    capabilities: (m.capabilities || []).length
      ? [...(m.capabilities || [])]
      : (m.type || 'llm') === 'llm' ? ['reasoning'] : [],
    description: m.description || '',
    pricingInput: np?.input ?? 0,
    pricingCacheRead: np?.cacheRead ?? 0,
    pricingCacheWrite: np?.cacheWrite ?? 0,
    pricingOutput: np?.output ?? 0,
    pricingCurrency: (np?.currency as 'CNY' | 'USD') || 'CNY',
  };
  showAdd.value = true;
}

/** 价格写入侧（方案 §3.3）：新写入一律 `unit:'per_1m'` + configured 三态。
 *  ★ 「全是 0」= 没配价（configured:false，费用统计记未计价），不是免费。 */
function pricingToSave() {
  const f = form.value;
  const configured = f.pricingInput > 0 || f.pricingOutput > 0 || f.pricingCacheRead > 0 || f.pricingCacheWrite > 0;
  if (!configured) return {};
  return {
    unit: 'per_1m' as const,
    currency: f.pricingCurrency,
    configured: true,
    input: f.pricingInput, output: f.pricingOutput,
    cacheRead: f.pricingCacheRead > 0 ? f.pricingCacheRead : undefined,
    cacheWrite: f.pricingCacheWrite > 0 ? f.pricingCacheWrite : undefined,
  };
}

async function addOrEditModel() {
  const modelId = form.value.modelId.trim();
  const alias = form.value.alias.trim();
  if (!modelId) {
    modelTab.value = 'basic';
    ElMessage.warning('模型 ID 必填');
    return;
  }
  if (modelSaving.value) return;
  modelSaving.value = true;
  try {
    if (editingModelId.value) {
      await store.updateModel(editingModelId.value, {
        modelId, alias,
        type: form.value.type as any,
        // ★ D7：留空 → null（"未声明"），让后端按保守窗口估算；不再兜成 1M
        contextWindow: form.value.contextWindowK ? form.value.contextWindowK * 1024 : null,
        maxTokens: form.value.maxTokens ?? null,
        reasoningEffort: form.value.reasoningEffort || null,
        priority: form.value.priority,
        capabilities: form.value.capabilities,
        description: form.value.description,
        pricing: pricingToSave(),
      });
      ElMessage.success('已更新');
    } else {
      await store.addModel({
        platformId: platformId.value, modelId,
        alias, type: form.value.type as any,
        // ★ D7：同上（留空 → null）
        contextWindow: form.value.contextWindowK ? form.value.contextWindowK * 1024 : null,
        priority: form.value.priority,
        enabled: true, isDefault: false,
        capabilities: form.value.capabilities,
        description: form.value.description,
        pricing: pricingToSave(),
      });
      emit('models-changed');
      ElMessage.success('已添加');
    }
    showAdd.value = false;
    resetModelForm();
  } catch (error: any) {
    ElMessage.error(error?.message || '保存失败');
  } finally {
    modelSaving.value = false;
  }
}

function resetModelForm() {
  editingModelId.value = '';
  modelTab.value = 'basic';
  capTesting.value = '';
  modelSaving.value = false;
  form.value = { modelId: '', alias: '', type: 'llm', contextWindowK: 1024, maxTokens: undefined, reasoningEffort: '', priority: 0, capabilities: ['reasoning'], description: '', pricingInput: 0, pricingCacheRead: 0, pricingCacheWrite: 0, pricingOutput: 0, pricingCurrency: 'CNY' };
}

function priorityOf(m: any): number {
  return Number(m?.priority) || 0;
}

async function toggleEnabled(row: any) { if (row.isBuiltin) return; await store.updateModel(row.id, { enabled: row.enabled }); }

/** 平台级「可供大模型调用」总开关：关掉后整个平台的模型对下拉与智能体选型隐藏 */
const llmExposeSaving = ref(false);
async function togglePlatformLlm(v: string | number | boolean) {
  const pid = platformId.value;
  if (!pid) return;
  llmExposeSaving.value = true;
  try {
    await store.updatePlatform(pid, { llmEnabled: !!v });
    ElMessage.success(v ? '已启用：本平台模型恢复可调用' : '已禁用：本平台模型不可再调用，且不进下拉');
  } catch (e: any) {
    ElMessage.error(e?.message || '设置失败');
  } finally {
    llmExposeSaving.value = false;
  }
}

/** 单模型可见性：内置模型也能隐藏（使用偏好），只影响下拉与智能体选型，不动远端同步结果 */
async function toggleVisible(row: any) {
  try {
    await store.updateModel(row.id, { visible: row.visible === false });
  } catch (e: any) {
    ElMessage.error(e?.message || '设置失败');
  }
}
async function setDefault(row: any) { if (row.isBuiltin) { ElMessage.warning('内置模型不可设为默认'); return; } await store.updateModel(row.id, { isDefault: true }); ElMessage.success(`已设为默认：${row.modelId}`); }

function toggleModelSelect(id: string) {
  const m = models.value.find((x) => x.id === id);
  if (m?.isBuiltin) return;
  const next = new Set(selectedModelIds.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  selectedModelIds.value = next;
}
function batchSelectAll() {
  selectedModelIds.value = new Set(models.value.filter(m => m.enabled && !m.isBuiltin).map(m => m.id));
}
async function applyBatchContext() {
  if (selectedModelIds.value.size === 0) return;
  batchSaving.value = true;
  try {
    for (const id of selectedModelIds.value) {
      await store.updateModel(id, { contextWindow: (batchContextWindowK.value || 1024) * 1024 });
    }
    ElMessage.success(`已设置 ${selectedModelIds.value.size} 个模型的上下文窗口`);
    selectedModelIds.value = new Set();
    showBatchContext.value = false;
    batchMode.value = false;
  } catch (e: any) {
    ElMessage.error(e?.message || '设置失败');
  } finally { batchSaving.value = false; }
}
async function batchDeleteModels() {
  if (selectedModelIds.value.size === 0) return;
  try {
    await ElMessageBox.confirm(`删除 ${selectedModelIds.value.size} 个模型？`, '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    for (const id of selectedModelIds.value) {
      await store.deleteModel(id);
    }
    ElMessage.success(`已删除 ${selectedModelIds.value.size} 个模型`);
    emit('models-changed');
    selectedModelIds.value = new Set();
    batchMode.value = false;
  } catch {}
}
async function del(row: any) {

  try {
    await ElMessageBox.confirm(`删除模型 ${row.modelId}？`, '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await store.deleteModel(row.id);
    ElMessage.success('已删除');
    emit('models-changed');
  } catch {}
}

async function testModel(row: any) {
  testing.value = row.id;
  try {
    const r = await store.testModel(row.id);
    testResult.value = { ...r, title: `连通测试 · ${row.modelId}` };
    testResultDialog.value = true;
  } finally { testing.value = ''; }
}

/** 每种模型类型可跑的测试项 */
function testKindsOf(m: any): { kind: string; label: string }[] {
  // 专项类型只给对应测试项（2026-11-08 用户：「向量模型测试应该只有一个吧」）：
  // embedding/image/video 这类专用模型跑问答/视觉/工具测试必然失败，只会制造报错噪音。
  // llm 是兜底类型 —— 平台目录的 type 常与实际能力不符，维持全项 + 实测为准
  //（不支持会在结果里如实报失败，通过的那项自动勾上）。
  if (m.type === 'embedding') return [{ kind: 'embedding', label: '向量嵌入' }];
  if (m.type === 'image') return [{ kind: 'image', label: '图片生成' }];
  if (m.type === 'video') return [{ kind: 'video', label: '视频生成' }];
  return [
    { kind: 'chat', label: '基础问答' },
    { kind: 'vision', label: '视觉识图' },
    { kind: 'function_call', label: '工具调用' },
    { kind: 'image', label: '图片生成' },
    { kind: 'video', label: '视频生成' },
  ];
}

/** 卡片下拉：单项测试 / 自动检测全部 */
async function runCapabilityTest(m: any, kind: string) {
  if (kind === '__auto') { await autoDetectCapabilities(m); return; }
  testing.value = m.id;
  try {
    const r = await store.testModelCapability(m.id, kind as any);
    testResult.value = {
      ok: r.ok,
      msg: r.msg,
      title: `${r.label} · ${m.modelId}`,
      durationMs: r.durationMs,
      detail: r.detail,
      applied: r.ok && r.capability ? [capabilityLabel(r.capability)] : [],
    };
    testResultDialog.value = true;
  } catch (e: any) {
    ElMessage.error(e?.message || '测试失败');
  } finally { testing.value = ''; }
}

/** 自动检测：按模型类型的可测项逐项跑，把通过的写回能力 */
async function autoDetectCapabilities(m: any) {
  testing.value = m.id;
  try {
    // 与下拉菜单同一份清单（testKindsOf 唯一实现）：专项类型只测对应项，
    // llm 兜底类型全项都跑（图片/视频项对所有 llm 都跑，通过即勾上，不通过就不勾）
    const kinds = testKindsOf(m).map((k) => k.kind);
    const list: { kind: string; label: string; ok: boolean; msg: string; durationMs: number }[] = [];
    const applied: string[] = [];
    for (const k of kinds) {
      const r = await store.testModelCapability(m.id, k as any);
      list.push({ kind: k, label: r.label, ok: r.ok, msg: r.msg, durationMs: r.durationMs });
      if (r.ok && r.capability) applied.push(capabilityLabel(r.capability));
    }
    testResult.value = {
      ok: list.some((x) => x.ok),
      msg: `通过 ${list.filter((x) => x.ok).length}/${list.length} 项`,
      title: `自动检测 · ${m.modelId}`,
      list,
      applied,
    };
    testResultDialog.value = true;
  } catch (e: any) {
    ElMessage.error(e?.message || '自动检测失败');
  } finally { testing.value = ''; }
}

/** 编辑弹窗里：点某个能力旁的「测试」，通过即勾上 */
async function testCapabilityInForm(c: { value: string; label: string; kind: string }) {
  if (!editingModelId.value) { ElMessage.warning('请先保存模型，再测试能力'); return; }
  capTesting.value = c.kind;
  try {
    // autoApply=false：编辑态只回显结果，由用户决定是否保存；通过则顺手勾上
    const r = await store.testModelCapability(editingModelId.value, c.kind as any, { autoApply: false });
    if (r.ok) {
      if (!form.value.capabilities.includes(c.value)) form.value.capabilities.push(c.value);
      ElMessage.success(`${c.label}：通过（${r.durationMs}ms）${r.detail ? ` — ${r.detail}` : ''}`);
    } else {
      ElMessage.warning(`${c.label}：未通过 — ${r.msg}`);
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '测试失败');
  } finally { capTesting.value = ''; }
}
</script>

<style scoped>
/* .page / .page-header / .page-title come from App.vue global */
.header-left { display: flex; align-items: center; gap: 12px; }
.header-actions { display: flex; gap: 8px; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; }
.status-dot.healthy { background: #10b981; box-shadow: 0 0 6px rgba(16,185,129,0.4); }
.status-dot.down { background: #ef4444; }
.status-dot.unknown { background: #94a3b8; }

.model-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 14px;
  min-width: 0;
}

/* 平台级开关条：开启=常态，关闭时整条弱化并给出边框提示 */
.llm-expose-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  margin-bottom: 14px; padding: 10px 16px;
  background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 10px;
}
.llm-expose-bar.off { border-color: color-mix(in srgb, var(--color-primary) 35%, transparent); }
.llm-expose-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.llm-expose-title { font-size: 13px; font-weight: 600; color: var(--color-text); }
.llm-expose-desc { font-size: 11.5px; color: var(--color-text-secondary); }

.model-card { position: relative; min-width: 0;
  background: var(--glass-bg); backdrop-filter: var(--glass-filter); -webkit-backdrop-filter: var(--glass-filter);
  border: 1px solid var(--glass-border); border-radius: var(--radius-md);
  padding: 16px; display: flex; flex-direction: column; gap: 12px;
  transition: all 0.2s ease; cursor: pointer;
}
.model-card-check { position: absolute; top: 16px; left: 16px; z-index: 1; }
.model-card:hover { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(0,0,0,0.06); border-color: var(--glass-border-strong); }

/* 模型搜索 / 类型筛选：搜索条常驻列表上方（列表区自己滚，筛选条不被顶走） */
.model-filter-type { width: 130px; flex-shrink: 0; }
.model-filter-count { font-size: 12px; color: var(--color-text-secondary); }

.batch-toolbar {
  display: flex; align-items: center; gap: 10px; margin-bottom: 12px;
  padding: 10px 16px; background: var(--glass-bg); border: 1px solid var(--glass-border);
  border-radius: 10px; font-size: 13px; color: var(--color-text-secondary);
}
.batch-toolbar span:first-child { font-weight: 600; }
.model-card.disabled { opacity: 0.6; }
/* 已隐藏的模型：卡面弱化 + 虚线边框，一眼看出它不参与调用（与停用区分：停用是远端不可用） */
.model-card.llm-hidden { opacity: 0.5; border-style: dashed; }
.model-card-top { display: flex; align-items: center; gap: 12px; min-width: 0; }
.model-card-icon {
  width: 40px; height: 40px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 14px; flex-shrink: 0;
  background: rgba(59,130,246,0.1); color: var(--color-primary);
}
.model-card-icon.embedding { background: rgba(245,158,11,0.1); color: #f59e0b; }
.model-card-icon.rerank { background: rgba(139,92,246,0.1); color: #8B5CF6; }

.model-card-head { flex: 1; min-width: 0; }
.model-card-name { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.model-card-id { font-size: 11px; color: var(--color-text-secondary); font-family: "JetBrains Mono", monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.model-card-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.model-card-tags { display: flex; gap: 4px; flex-wrap: wrap; min-width: 0; }

.model-card-stats { display: flex; flex-shrink: 0; gap: 14px; }
.stat-item { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--color-text-secondary); }
.price-stat { color: var(--color-primary); font-variant-numeric: tabular-nums; }
.model-card-desc { font-size: 12px; color: var(--color-text-secondary); line-height: 1.5; }

.model-card-foot {
  display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  padding-top: 8px; border-top: 1px solid var(--glass-border);
}
.model-card-actions { display: flex; flex-wrap: nowrap; gap: 6px; margin-left: auto; min-width: 0; }
.model-card-actions .el-button + .el-button { margin-left: 0; }
/* 2026-12-05：圆按钮宽高必须相等，否则 small 高度 ~24px 配 30px 宽 → 扁椭圆。 */
.model-card-actions .el-button.is-circle { width: 30px; height: 30px; padding: 0; }
.model-action-danger { color: var(--el-color-danger); }

/* 添加卡片 */
.add-card {
  border: 1.5px dashed var(--glass-border);
  display: flex; flex-direction: column; align-items: center;
  justify-content: center; min-height: 160px; cursor: pointer;
  color: var(--color-text-secondary); gap: 8px;
}
.add-card:hover { color: var(--color-primary); border-color: var(--color-primary); background: rgba(59,130,246,0.04); }

.form-tip { font-size: 12px; color: var(--color-text-secondary); margin-left: 8px; }
.model-type-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}
.model-type-choice {
  min-height: var(--ctl-h);
  padding: 6px 8px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.model-type-choice.active {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
  color: var(--color-primary);
  font-weight: 600;
}

/* ===== 模型编辑弹窗：分类 Tab + 自适应高度（不再强制 80vh 滚动） ===== */
.model-dialog { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.model-dialog-identity {
  display: flex; align-items: center; gap: 12px; min-width: 0;
  padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 10px;
  background: var(--color-bg-secondary);
}
.model-dialog-avatar {
  width: 36px; height: 36px; flex: 0 0 36px; border-radius: 9px;
  display: grid; place-items: center;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary); font-size: 12px; font-weight: 700;
}
.model-dialog-avatar.embedding { background: rgba(245, 158, 11, 0.12); color: #d97706; }
.model-dialog-avatar.rerank { background: rgba(139, 92, 246, 0.12); color: #7c3aed; }
.model-dialog-avatar.image { background: rgba(236, 72, 153, 0.12); color: #db2777; }
.model-dialog-avatar.video { background: rgba(14, 165, 233, 0.12); color: #0284c7; }
.model-dialog-avatar.audio { background: rgba(20, 184, 166, 0.12); color: #0d9488; }
.model-dialog-avatar.tts { background: rgba(34, 197, 94, 0.12); color: #16a34a; }
.model-dialog-identity-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.model-dialog-identity-copy strong {
  font-size: 14px; font-weight: 650; color: var(--color-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.model-dialog-identity-copy span {
  font-size: 11.5px; color: var(--color-text-secondary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.model-dialog-tabs {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px;
  padding: 4px; border: 1px solid var(--color-border); border-radius: 10px;
  background: var(--color-bg-secondary);
}
.model-dialog-tab {
  position: relative; display: flex; align-items: center; justify-content: center; gap: 6px;
  min-width: 0; height: var(--ctl-h); padding: 0 8px; border: 0; border-radius: 7px;
  background: transparent; color: var(--color-text-secondary);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}
.model-dialog-tab :deep(svg) { flex-shrink: 0; }
.model-dialog-tab:hover { color: var(--color-text); }
.model-dialog-tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 45%, transparent); outline-offset: 1px;
}
.model-dialog-tab.active {
  background: var(--color-surface); color: var(--color-primary);
  box-shadow: 0 1px 3px rgb(0 0 0 / 10%);
}
.model-dialog-tab em {
  min-width: 18px; padding: 0 5px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary); font-style: normal; font-size: 10.5px; line-height: 17px; text-align: center;
}
.model-tab-dot { width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%; background: var(--color-primary); }
.model-tab-pane { min-height: 300px; min-width: 0; }
.model-form-grid { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr); gap: 0 16px; }
.model-form-grid .span-2 { grid-column: 1 / -1; }
.model-basic-form :deep(.el-form-item) { margin-bottom: 12px; }
.model-basic-form :deep(.el-form-item__label) {
  width: 100%; height: auto; margin-bottom: 5px; padding: 0; justify-content: flex-start;
  font-size: 12px; font-weight: 600; line-height: 1.45; color: var(--color-text-secondary);
}
.model-basic-form :deep(.el-form-item__content) {
  display: block; width: 100%; margin-left: 0 !important; line-height: 1.35;
}
.form-hint { margin-top: 5px; font-size: 11.5px; line-height: 1.5; color: var(--color-text-secondary); }
.model-id-input :deep(.el-input__inner) { font-family: "JetBrains Mono", ui-monospace, monospace; }
.ctx-field { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; }
.ctx-field :deep(.el-input-number) { width: 132px; flex: 0 0 132px; }
.ctx-unit { flex-shrink: 0; font-size: 12px; color: var(--color-text-secondary); white-space: nowrap; }
.ctx-field .ctx-preset-btn { margin-left: auto; }
.model-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.model-section-head > div { min-width: 0; }
.model-section-head strong { display: block; font-size: 14px; font-weight: 650; color: var(--color-text); }
.model-section-head span { display: block; margin-top: 3px; font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
.cap-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; width: 100%; }
.cap-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0;
  padding: 9px 10px 9px 12px; border: 1px solid var(--color-border); border-radius: 8px;
  background: var(--color-surface);
  transition: border-color 0.16s ease, background 0.16s ease;
}
.cap-row.selected {
  border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 5%, var(--color-surface));
}
.cap-row-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cap-row-main :deep(.el-checkbox) { height: auto; margin-right: 0; }
.cap-row-main :deep(.el-checkbox__label) { padding-left: 8px; font-size: 13px; font-weight: 600; color: var(--color-text); }
.cap-desc { padding-left: 22px; font-size: 11px; line-height: 1.35; color: var(--color-text-secondary); }
.cap-test-btn { flex-shrink: 0; margin-left: 0 !important; }
.cap-test-btn :deep(svg) { margin-right: 2px; }
.model-dialog-note {
  display: flex; align-items: flex-start; gap: 7px; margin-top: 12px; padding: 9px 12px;
  border-radius: 8px; background: var(--color-bg-secondary);
  color: var(--color-text-secondary); font-size: 12px; line-height: 1.55;
}
.model-dialog-note :deep(svg) { flex-shrink: 0; margin-top: 2px; color: var(--color-primary); }
.priority-options { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; width: 100%; }
.priority-option {
  display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 6px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface);
  font: inherit; color: var(--color-text-secondary); cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
}
.priority-option strong { font-size: 13px; font-weight: 650; color: var(--color-text); }
.priority-option small { font-size: 10.5px; color: var(--color-text-secondary); }
.priority-option:hover { border-color: color-mix(in srgb, var(--color-primary) 40%, var(--color-border)); }
.priority-option.active {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  box-shadow: inset 0 0 0 1px var(--color-primary);
}
.priority-option.active strong { color: var(--color-primary); }
.priority-option:focus-visible { outline: 2px solid color-mix(in srgb, var(--color-primary) 45%, transparent); outline-offset: 1px; }
.priority-custom {
  display: flex; align-items: center; gap: 10px; margin-top: 14px; padding: 10px 12px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-bg-secondary);
}
.priority-custom > span { flex-shrink: 0; font-size: 12px; font-weight: 600; color: var(--color-text-secondary); white-space: nowrap; }
.priority-custom :deep(.el-input-number) { width: 132px; flex: 0 0 132px; }
.priority-custom small { min-width: 0; font-size: 11.5px; line-height: 1.45; color: var(--color-text-secondary); }
.price-currency-select { width: 132px; flex-shrink: 0; }
.price-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 18px; width: 100%; }
.price-item { display: flex; align-items: center; gap: 10px; min-width: 0; }
.price-label { width: 64px; flex-shrink: 0; font-size: 12.5px; font-weight: 600; color: var(--color-text-secondary); }
.price-item :deep(.el-input-number) { flex: 1; min-width: 0; width: auto; }
.model-dialog-footer {
  flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 16px;
}
.model-dialog-footer-info {
  min-width: 0; display: flex; align-items: flex-start; gap: 6px;
  color: var(--color-text-secondary); font-size: 12px; line-height: 1.5;
}
.model-dialog-footer-info :deep(svg) { flex-shrink: 0; margin-top: 2px; color: var(--color-primary); }
.model-dialog-footer-actions { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
.model-dialog-footer-actions .el-button { min-width: 84px; margin-left: 0; }

.ctx-editor { display: flex; flex-direction: column; gap: 8px; width: 100%; }
.ctx-input-row { display: flex; align-items: center; }
.ctx-preset-btn { margin-left: 8px; }
.test-result { padding: 12px; }
.test-detail { margin-top: -8px; padding: 0 24px 12px; font-size: 13px; color: var(--color-text-secondary); line-height: 1.8; }

.cap-result-list { display: flex; flex-direction: column; gap: 10px; padding: 4px 24px 8px; }
.cap-result-row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.cap-result-msg { color: var(--color-text-secondary); flex: 1; min-width: 0; }
.cap-result-ms { color: var(--color-text-secondary); font-size: 12px; }

/* Desktop: show header actions, hide mobile toolbar/FAB */
.header-actions-desktop { display: flex; }
.header-actions-mobile { display: none; }

@media (max-width: 767px) {
  .header-actions-desktop { display: none; }
  .header-actions-mobile {
    display: flex;
    gap: 8px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .header-actions-mobile .el-button:last-child { margin-left: auto; }
  .model-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    overflow: hidden;
    border: 1px solid var(--glass-border);
    border-radius: 10px;
    background: var(--glass-bg);
  }
  .model-filter-type { width: 110px; }
  .batch-toolbar { flex-wrap: wrap; gap: 8px; font-size: 12px; padding: 8px 12px; }
  .llm-expose-bar { align-items: flex-start; gap: 10px; padding: 10px 12px; }
  .llm-expose-desc {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .model-card {
    gap: 7px;
    padding: 12px 14px;
    border: 0;
    border-radius: 0;
    background: transparent;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    box-shadow: none;
  }
  .model-card + .model-card { border-top: 1px solid var(--glass-border); }
  .model-card:hover { transform: none; border-color: transparent; box-shadow: none; }
  .model-card-top { gap: 10px; }
  .model-card-icon { width: 36px; height: 36px; border-radius: 8px; font-size: 12px; }
  .model-card-name { font-size: 14px; }
  .model-card-id { font-size: 10px; }
  .model-card-meta { gap: 5px 8px; }
  .model-card-stats { margin-left: auto; }
  .model-card-desc {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .model-card-foot { flex-wrap: nowrap; gap: 6px; padding-top: 6px; }
  .model-card-actions { width: auto; margin-left: auto; flex-wrap: nowrap; justify-content: flex-end; }
  .model-card-actions .el-button { min-height: 30px; }
  .add-card { display: none; }

  .model-edit-form :deep(.el-form-item) {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    margin-bottom: 14px;
  }
  .model-edit-form :deep(.el-form-item__label) {
    width: 100% !important;
    height: auto;
    justify-content: flex-start;
    margin-bottom: 5px;
    padding: 0;
    font-size: 12px;
    line-height: 1.4;
    text-align: left;
  }
  .model-edit-form :deep(.el-form-item__content) {
    width: 100%;
    margin-left: 0 !important;
  }
  .model-edit-form :deep(.el-input__wrapper),
  .model-edit-form :deep(.el-select__wrapper) {
    min-height: 40px;
  }
  .model-edit-form :deep(.el-textarea__inner) {
    min-height: 76px;
  }
  .model-type-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

/* 模型编辑弹窗窄屏：分类 Tab 保持一行，表单与底栏纵向排布 */
@media (max-width: 767px) {
  .model-dialog { gap: 12px; }
  .model-dialog-identity { padding: 10px; }
  .model-dialog-identity-copy span { white-space: normal; overflow-wrap: anywhere; }
  .model-dialog-tab { height: 34px; padding: 0 4px; gap: 4px; font-size: 12px; }
  .model-tab-pane { min-height: 0; }
  .model-form-grid { grid-template-columns: minmax(0, 1fr); }
  .model-form-grid .span-2 { grid-column: auto; }
  .model-section-head { flex-wrap: wrap; }
  .cap-grid { grid-template-columns: minmax(0, 1fr); }
  .priority-options { gap: 4px; }
  .priority-option { padding: 8px 2px; }
  .priority-custom { flex-wrap: wrap; }
  .priority-custom small { flex-basis: 100%; }
  .price-grid { grid-template-columns: minmax(0, 1fr); }
  .model-dialog-footer { flex-direction: column; align-items: stretch; gap: 10px; }
  .model-dialog-footer-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); }
  .model-dialog-footer-actions .el-button { width: 100%; min-height: 40px; }
}
@media (max-width: 420px) {
  .model-dialog-tab :deep(svg) { display: none; }
}
</style>
