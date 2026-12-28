<template>
  <el-dialog
    v-model="visible"
    title="办公模板"
    width="1040px"
    top="4vh"
    append-to-body
    destroy-on-close
    :fullscreen="mobileShell"
    :modal-class="mobileShell ? 'office-template-overlay' : undefined"
    :show-close="!mobileShell"
    :close-on-click-modal="false"
    class="office-template-dialog"
    @closed="resetState"
  >
    <div ref="shellEl" class="otp-shell" :class="{ 'is-mobile': mobileShell }">
      <header v-if="mobileShell" class="otp-mobile-head">
        <button
          v-if="step !== 'browse'"
          class="otp-icon-btn"
          type="button"
          aria-label="返回模板列表"
          @click="step = 'browse'"
        >
          <el-icon :size="18"><ArrowLeft /></el-icon>
        </button>
        <span v-else class="otp-head-spacer" aria-hidden="true"></span>
        <div class="otp-mobile-title">
          <b>{{ mobileTitle }}</b>
          <small>{{ mobileSubtitle }}</small>
        </div>
        <button class="otp-icon-btn" type="button" aria-label="关闭" @click="visible = false">
          <el-icon :size="18"><Close /></el-icon>
        </button>
      </header>

      <!-- 模板浏览 -->
      <template v-if="step === 'browse'">
        <section class="otp-toolbar">
          <div class="otp-search">
            <el-icon :size="16"><Search /></el-icon>
            <input
              ref="searchInputEl"
              v-model="query"
              type="search"
              spellcheck="false"
              placeholder="搜索通知、合同、报销、汇报…"
              aria-label="搜索模板"
            />
            <button v-if="query" type="button" class="otp-search-clear" aria-label="清空搜索" @click="query = ''">
              <el-icon :size="13"><Close /></el-icon>
            </button>
          </div>
          <div class="otp-toolbar-actions">
            <button type="button" class="otp-action-btn" @click="openAiPurpose('free')">
              <el-icon :size="15"><MagicStick /></el-icon>
              <span>AI 自由生成</span>
            </button>
            <button type="button" class="otp-action-btn subtle" @click="openAiPurpose('create-template')">
              <el-icon :size="15"><Collection /></el-icon>
              <span>生成新模板</span>
            </button>
          </div>
        </section>

        <section class="otp-filters" aria-label="模板筛选">
          <div class="otp-kind-tabs" role="tablist" aria-label="文件类型">
            <button
              v-for="tab in kindTabs"
              :key="tab.value"
              type="button"
              role="tab"
              :aria-selected="kindFilter === tab.value"
              :class="{ active: kindFilter === tab.value }"
              @click="kindFilter = tab.value"
            >
              {{ tab.label }}
              <small>{{ tab.count }}</small>
            </button>
          </div>
          <div class="otp-category-row">
            <button
              type="button"
              :class="{ active: categoryFilter === '全部' }"
              @click="categoryFilter = '全部'"
            >全部</button>
            <button
              v-for="category in availableCategories"
              :key="category"
              type="button"
              :class="{ active: categoryFilter === category }"
              @click="categoryFilter = category"
            >{{ category }}</button>
          </div>
        </section>

        <section class="otp-content">
          <div v-if="loadingTemplates" class="otp-state">
            <span class="otp-spinner" aria-hidden="true"></span>
            <b>正在读取模板</b>
          </div>
          <div v-else-if="loadError" class="otp-state is-error" role="alert">
            <b>模板加载失败</b>
            <span>{{ loadError }}</span>
            <button type="button" class="otp-link-btn" @click="loadTemplateList">
              <el-icon :size="14"><Refresh /></el-icon>重试
            </button>
          </div>
          <div v-else-if="filteredTemplates.length === 0" class="otp-state">
            <b>没有匹配的模板</b>
            <span>可以直接让 AI 按你的要求生成，不必套现有模板。</span>
            <button type="button" class="otp-link-btn" @click="openAiPurpose('free')">
              <el-icon :size="14"><MagicStick /></el-icon>让 AI 生成
            </button>
          </div>
          <div v-else class="otp-grid">
            <button
              v-for="template in filteredTemplates"
              :key="template.id"
              type="button"
              class="otp-card"
              :style="{ '--tpl-accent': template.accent }"
              @click="chooseTemplate(template)"
            >
              <TemplatePreview :template="template" />
              <span class="otp-card-body">
                <span class="otp-card-topline">
                  <span class="otp-kind-dot" :class="'is-' + template.kind">{{ kindShort(template.kind) }}</span>
                  <span class="otp-category">{{ template.category }}</span>
                  <span v-if="template.source === 'workspace'" class="otp-source">工作区</span>
                </span>
                <strong>{{ template.name }}</strong>
                <span class="otp-summary">{{ template.summary }}</span>
                <span class="otp-card-foot">
                  <span>{{ template.tags.slice(0, 2).join(' · ') }}</span>
                  <span v-if="template.fields.length">{{ template.fields.length }} 个字段</span>
                  <span v-else>AI 改写</span>
                </span>
              </span>
            </button>
          </div>
        </section>
      </template>

      <!-- AI 自由生成 / 生成新模板 -->
      <template v-else-if="step === 'ai'">
        <section class="otp-ai-page">
          <div class="otp-ai-heading">
            <span class="otp-ai-icon"><el-icon :size="19"><MagicStick /></el-icon></span>
            <div>
              <h3>{{ aiPurpose === 'create-template' ? '让 AI 生成可复用模板' : '让 AI 直接生成文档' }}</h3>
              <p>{{ aiPurpose === 'create-template'
                ? '描述你想要的版式和用途。AI 会先生成一份代表文档，再保存到工作区模板库。'
                : '直接说清用途、对象、时间、金额和交付格式。AI 会先匹配模板，不合适就自由生成。' }}</p>
            </div>
          </div>

          <label class="otp-field otp-ai-prompt">
            <span>需求描述</span>
            <textarea
              ref="aiPromptEl"
              v-model="aiPrompt"
              :placeholder="aiPromptPlaceholder"
              rows="8"
              @keydown.ctrl.enter.prevent="submitAi"
              @keydown.meta.enter.prevent="submitAi"
            ></textarea>
            <small>{{ aiPurpose === 'create-template'
              ? '例如：做一套制造企业项目周报模板，封面稳重，正文包含目标、进度、风险、下周计划和责任人。'
              : '例如：根据本周项目进展，写一份下周工作安排通知，重点写交付节点、风险和责任部门。' }}</small>
          </label>
          <div class="otp-quick-prompts" aria-label="快速示例">
            <button
              v-for="item in aiQuickPrompts"
              :key="item.label"
              type="button"
              @click="useQuickPrompt(item.prompt)"
            >{{ item.label }}</button>
          </div>

          <div class="otp-ai-notes">
            <span><b>会自动匹配模板</b>多个候选时会先让你选择</span>
            <span><b>不被模板限制</b>没有合适模板时直接生成</span>
            <span><b>生成到当前目录</b>{{ targetDirLabel }}</span>
          </div>
          <div v-if="renderError" class="otp-error" role="alert">{{ renderError }}</div>
        </section>
        <footer class="otp-foot">
          <button type="button" class="otp-btn ghost" @click="step = 'browse'">返回</button>
          <span class="otp-foot-spacer"></span>
          <button type="button" class="otp-btn primary" :disabled="!canSubmitAi" @click="submitAi">
            <el-icon :size="15"><MagicStick /></el-icon>
            交给 AI
          </button>
        </footer>
      </template>

      <!-- 已选模板：默认 AI 代填，也可直接填 -->
      <template v-else-if="selectedTemplate">
        <section class="otp-form-head">
          <button type="button" class="otp-back-btn" aria-label="返回模板列表" @click="step = 'browse'">
            <el-icon :size="16"><ArrowLeft /></el-icon>
          </button>
          <div class="otp-selected-preview" :style="{ '--tpl-accent': selectedTemplate.accent }">
            <TemplatePreview :template="selectedTemplate" compact />
          </div>
          <div class="otp-selected-main">
            <span class="otp-selected-meta">{{ kindLabel(selectedTemplate.kind) }} · {{ selectedTemplate.category }}</span>
            <h3>{{ selectedTemplate.name }}</h3>
            <p>{{ selectedTemplate.summary }}</p>
          </div>
        </section>

        <div class="otp-mode-tabs" role="tablist" aria-label="生成方式">
          <button
            type="button"
            role="tab"
            :aria-selected="formMode === 'ai'"
            :class="{ active: formMode === 'ai' }"
            @click="formMode = 'ai'"
          >
            <el-icon :size="15"><MagicStick /></el-icon>
            AI 帮我写
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="formMode === 'direct'"
            :class="{ active: formMode === 'direct' }"
            @click="formMode = 'direct'"
          >
            <el-icon :size="15"><Document /></el-icon>
            直接填写
          </button>
        </div>

        <section v-if="formMode === 'ai'" class="otp-form-body otp-ai-use">
          <label class="otp-field">
            <span>你要生成什么内容</span>
            <textarea
              ref="aiPromptEl"
              v-model="aiPrompt"
              :placeholder="useTemplatePlaceholder"
              rows="8"
              @keydown.ctrl.enter.prevent="submitTemplateAi"
              @keydown.meta.enter.prevent="submitTemplateAi"
            ></textarea>
            <small>AI 会按「{{ selectedTemplate.name }}」的字段和版式来写；信息不足会一次集中追问。</small>
          </label>
          <div class="otp-quick-prompts" aria-label="快速示例">
            <button
              v-for="item in templateQuickPrompts"
              :key="item.label"
              type="button"
              @click="useQuickPrompt(item.prompt)"
            >{{ item.label }}</button>
          </div>
          <div class="otp-selection-summary">
            <span><b>模板</b>{{ selectedTemplate.name }}</span>
            <span><b>输出</b>{{ targetDirLabel }}</span>
            <span><b>方式</b>AI 按语义匹配后生成</span>
          </div>
          <div v-if="renderError" class="otp-error" role="alert">{{ renderError }}</div>
        </section>

        <section v-else class="otp-form-body">
          <div class="otp-form-grid">
            <label class="otp-field">
              <span>文件名 <em>*</em></span>
              <div class="otp-name-input">
                <input v-model="docName" type="text" maxlength="120" placeholder="例如：年度安全检查通知" />
                <code>{{ kindExt(selectedTemplate.kind) }}</code>
              </div>
            </label>
            <div class="otp-target-dir">
              <span>生成位置</span>
              <b :title="targetDirLabel">{{ targetDirLabel }}</b>
            </div>
          </div>

          <div v-if="selectedTemplate.fields.length" class="otp-fields">
            <label
              v-for="field in selectedTemplate.fields"
              :key="field.key"
              class="otp-field"
              :class="{ 'is-wide': field.type === 'textarea' || field.type === 'table' }"
            >
              <span>{{ field.label }} <em v-if="field.required">*</em></span>
              <textarea
                v-if="field.type === 'textarea'"
                v-model="formValues[field.key]"
                rows="4"
                :placeholder="field.placeholder || ''"
              ></textarea>
              <select v-else-if="field.type === 'select'" v-model="formValues[field.key]">
                <option v-for="option in field.options || []" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
              <input
                v-else-if="field.type !== 'table'"
                v-model="formValues[field.key]"
                :type="field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'"
                :placeholder="field.placeholder || ''"
              />
              <small v-if="field.help">{{ field.help }}</small>

              <div v-if="field.type === 'table'" class="otp-table-field">
                <div class="otp-table-scroll">
                  <div
                    class="otp-table-row is-head"
                    :style="{ '--cols': String((field.columns || []).length || 1) }"
                  >
                    <span v-for="column in field.columns || []" :key="column.key">{{ column.label }}</span>
                    <span aria-hidden="true"></span>
                  </div>
                  <div
                    v-for="(row, rowIndex) in tableRows(field)"
                    :key="`${field.key}-${rowIndex}`"
                    class="otp-table-row"
                    :style="{ '--cols': String((field.columns || []).length || 1) }"
                  >
                    <input
                      v-for="column in field.columns || []"
                      :key="column.key"
                      v-model="row[column.key]"
                      :type="column.type === 'number' ? 'number' : column.type === 'date' ? 'date' : 'text'"
                      :placeholder="column.placeholder || column.label"
                      :aria-label="`${field.label} 第 ${rowIndex + 1} 行 ${column.label}`"
                    />
                    <button
                      type="button"
                      class="otp-row-remove"
                      :aria-label="`删除第 ${rowIndex + 1} 行`"
                      @click="removeTableRow(field, rowIndex)"
                    >
                      <el-icon :size="14"><Delete /></el-icon>
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  class="otp-add-row"
                  :disabled="tableRows(field).length >= (field.maxRows || 200)"
                  @click="addTableRow(field)"
                >
                  <el-icon :size="13"><Plus /></el-icon>添加一行
                </button>
              </div>
            </label>
          </div>

          <div v-else class="otp-workspace-note">
            <el-icon :size="18"><Collection /></el-icon>
            <div>
              <b>这是工作区模板</b>
              <span>会复制一份新文件，原模板不变。生成后可以继续编辑，也可以让 AI 读取后改写内容。</span>
            </div>
          </div>
          <div v-if="renderError" class="otp-error" role="alert">{{ renderError }}</div>
        </section>

        <footer class="otp-foot">
          <button type="button" class="otp-btn ghost" @click="step = 'browse'">返回</button>
          <span class="otp-foot-spacer"></span>
          <button
            v-if="formMode === 'ai'"
            type="button"
            class="otp-btn primary"
            :disabled="!canSubmitTemplateAi"
            @click="submitTemplateAi"
          >
            <el-icon :size="15"><MagicStick /></el-icon>
            交给 AI
          </button>
          <button
            v-else
            type="button"
            class="otp-btn primary"
            :disabled="generating"
            @click="submitDirect"
          >
            <el-icon v-if="!generating" :size="15"><Document /></el-icon>
            <span v-else class="otp-spinner is-small" aria-hidden="true"></span>
            {{ selectedTemplate.source === 'workspace' ? '复制到工作区' : '直接生成' }}
          </button>
        </footer>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, nextTick, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft, Close, Collection, Delete, Document, MagicStick, Plus, Refresh, Search,
} from '@element-plus/icons-vue';
import {
  OFFICE_TEMPLATE_KIND_EXT,
  OFFICE_TEMPLATE_KIND_LABEL,
  fillOfficeTemplateDefaults,
  normalizeOfficeTemplateValues,
  type OfficeTemplateField,
  type OfficeTemplateKind,
  type OfficeTemplatePublicItem,
} from '@yan-zhi/shared';
import { useMobileShell } from '../../composables/useMobileShell';
import { useWorkspaceFiles, type OfficeDocKind } from '../../composables/office/useWorkspaceFiles';

const props = withDefaults(defineProps<{
  modelValue: boolean;
  initialKind?: OfficeDocKind | 'all';
}>(), {
  initialKind: 'all',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'created', path: string): void;
  (e: 'ai-generate', prompt: string): void;
}>();

const TemplatePreview = defineComponent({
  name: 'OfficeTemplatePreview',
  props: {
    template: { type: Object as () => OfficeTemplatePublicItem, required: true },
    compact: { type: Boolean, default: false },
  },
  setup(p) {
    return () => h('span', {
      class: ['otp-preview', `is-${p.template.kind}`, { compact: p.compact }],
      style: { '--tpl-accent': p.template.accent },
      'aria-hidden': 'true',
    }, p.template.kind === 'doc'
      ? [
          h('i', { class: 'otp-paper-mark' }),
          h('b', { class: 'otp-paper-title' }),
          h('u', { class: 'otp-paper-line' }),
          h('u', { class: 'otp-paper-line short' }),
          h('u', { class: 'otp-paper-line' }),
        ]
      : p.template.kind === 'sheet'
        ? [
            h('i', { class: 'otp-sheet-bar' }),
            h('span', { class: 'otp-sheet-grid' }, Array.from({ length: 12 }, (_, index) => h('u', { key: index }))),
          ]
        : [
            h('i', { class: 'otp-slide-strip' }),
            h('b', { class: 'otp-slide-title' }),
            h('u', { class: 'otp-slide-line' }),
            h('span', { class: 'otp-slide-cards' }, [h('em'), h('em'), h('em')]),
          ]);
  },
});

const mobileShell = useMobileShell();
const {
  rootDir, listTemplates, createFromTemplate, targetDir,
} = useWorkspaceFiles();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

type Step = 'browse' | 'form' | 'ai';
type FormMode = 'ai' | 'direct';
type AiPurpose = 'free' | 'create-template';

const step = ref<Step>('browse');
const formMode = ref<FormMode>('ai');
const aiPurpose = ref<AiPurpose>('free');
const templates = ref<OfficeTemplatePublicItem[]>([]);
const loadingTemplates = ref(false);
const loadError = ref('');
const kindFilter = ref<OfficeDocKind | 'all'>('all');
const categoryFilter = ref('全部');
const query = ref('');
const selectedId = ref('');
const docName = ref('');
const formValues = ref<Record<string, any>>({});
const aiPrompt = ref('');
const renderError = ref('');
const generating = ref(false);
const searchInputEl = ref<HTMLInputElement | null>(null);
const aiPromptEl = ref<HTMLTextAreaElement | null>(null);
const shellEl = ref<HTMLElement | null>(null);

const selectedTemplate = computed(() =>
  templates.value.find((template) => template.id === selectedId.value) || null,
);

const kindTabs = computed(() => [
  { value: 'all' as const, label: '全部', count: templates.value.length },
  { value: 'doc' as const, label: 'Word', count: templates.value.filter((t) => t.kind === 'doc').length },
  { value: 'sheet' as const, label: 'Excel', count: templates.value.filter((t) => t.kind === 'sheet').length },
  { value: 'slides' as const, label: 'PPT', count: templates.value.filter((t) => t.kind === 'slides').length },
]);

const availableCategories = computed(() => {
  const names = templates.value
    .filter((template) => kindFilter.value === 'all' || template.kind === kindFilter.value)
    .map((template) => template.category);
  return [...new Set(names)];
});

const filteredTemplates = computed(() => {
  const q = query.value.trim().toLowerCase();
  return templates.value.filter((template) => {
    if (kindFilter.value !== 'all' && template.kind !== kindFilter.value) return false;
    if (categoryFilter.value !== '全部' && template.category !== categoryFilter.value) return false;
    if (!q) return true;
    return [template.name, template.category, template.summary, ...template.tags]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
});

const targetDirLabel = computed(() => {
  const root = String(rootDir.value || '').replace(/[\\/]+$/, '');
  const target = String(targetDir() || root).replace(/[\\/]+$/, '');
  if (!target) return '未设置工作目录';
  if (!root) return target;
  if (target.toLowerCase() === root.toLowerCase()) return '工作区根目录';
  if (target.toLowerCase().startsWith(root.toLowerCase())) {
    return target.slice(root.length).replace(/^[\\/]+/, '') || '工作区根目录';
  }
  return target;
});

const mobileTitle = computed(() => {
  if (step.value === 'browse') return '办公模板';
  if (step.value === 'ai') return aiPurpose.value === 'create-template' ? '生成新模板' : 'AI 生成文档';
  return selectedTemplate.value?.name || '选择模板';
});

const mobileSubtitle = computed(() => {
  if (step.value === 'browse') return 'AI 优先 · 内置模板 · 工作区模板';
  if (step.value === 'ai') return '描述需求，交给 AI 完成';
  return formMode.value === 'ai' ? 'AI 按模板生成' : `生成到 ${targetDirLabel.value}`;
});

const aiPromptPlaceholder = computed(() => aiPurpose.value === 'create-template'
  ? '描述模板的类型、风格、必填栏目和使用场景。例如：做一份项目周报模板，封面简洁，包含目标、本周进展、风险、下周计划和负责人。'
  : '直接说你想生成什么。例如：根据本周项目进展，写一份下周工作安排通知，发给各部门负责人。');

const useTemplatePlaceholder = computed(() => {
  const name = selectedTemplate.value?.name || '模板';
  if (selectedTemplate.value?.kind === 'sheet') {
    return `说明要生成哪份${name}，以及现有数据、时间范围、部门或人员。例如：整理 12 月市场部销售月报，月份为 1 月至 12 月，目标 80 万，实际 92 万。`;
  }
  if (selectedTemplate.value?.kind === 'slides') {
    return `说明这份${name}的主题、听众、重点和已有材料。例如：为项目周会做 6 页工作汇报，突出进度、风险和下周计划。`;
  }
  return `说明这份${name}的用途、对象、核心事项和时间要求。例如：写一份关于开展消防安全检查的通知，检查时间为下周一至周三。`;
});

const canSubmitAi = computed(() => aiPrompt.value.trim().length >= 4);
const canSubmitTemplateAi = computed(() => aiPrompt.value.trim().length >= 4);

const aiQuickPrompts = computed(() => aiPurpose.value === 'create-template'
  ? [
      { label: '项目周报模板', prompt: '帮我设计一套可复用的项目周报模板，包含项目概况、本周进展、风险问题、下周计划和责任人，版式清晰稳重。' },
      { label: '审批单模板', prompt: '帮我设计一份可复用的内部审批单模板，包含申请事项、金额、申请人、部门、审批节点和备注。' },
      { label: '培训课件模板', prompt: '帮我设计一份可复用的培训课件模板，包含课程目标、章节安排、重点内容、案例练习和总结。' },
    ]
  : [
      { label: '工作通知', prompt: '写一份关于开展专项检查的工作通知，明确时间范围、责任部门和反馈要求，缺少的关键信息请一次问清。' },
      { label: '会议纪要', prompt: '根据会议材料整理一份正式会议纪要，包含基本信息、议定事项和待办任务。' },
      { label: '费用报销', prompt: '整理一份费用报销单，包含部门、报销人、日期和费用明细，金额不确定的地方先问我。' },
    ]);

const templateQuickPrompts = computed(() => {
  const name = selectedTemplate.value?.name || '当前模板';
  return [
    {
      label: '生成完整示例',
      prompt: `请按「${name}」模板写一份结构完整、语气正式的常用文档，关键信息可合理补全，并在交付时标出待确认项。`,
    },
    {
      label: '先梳理结构',
      prompt: `请先根据「${name}」模板说明需要准备哪些字段和材料，再给出文档提纲，最后补全内容并生成文件。`,
    },
    {
      label: '根据材料提炼',
      prompt: `我会补充材料或数据。请先让我粘贴材料，再按「${name}」模板提取关键信息并生成文档。`,
    },
  ];
});

function useQuickPrompt(prompt: string): void {
  aiPrompt.value = prompt;
  void nextTick(() => aiPromptEl.value?.focus());
}

function kindShort(kind: OfficeTemplateKind): string {
  return kind === 'doc' ? 'W' : kind === 'sheet' ? 'X' : 'P';
}

function kindLabel(kind: OfficeTemplateKind): string {
  return OFFICE_TEMPLATE_KIND_LABEL[kind];
}

function kindExt(kind: OfficeTemplateKind): string {
  return OFFICE_TEMPLATE_KIND_EXT[kind];
}

function resetState(): void {
  step.value = 'browse';
  formMode.value = 'ai';
  aiPurpose.value = 'free';
  selectedId.value = '';
  docName.value = '';
  formValues.value = {};
  aiPrompt.value = '';
  renderError.value = '';
  generating.value = false;
  query.value = '';
  categoryFilter.value = '全部';
  kindFilter.value = 'all';
}

async function loadTemplateList(): Promise<void> {
  loadingTemplates.value = true;
  loadError.value = '';
  try {
    const result = await listTemplates();
    if (result.error) {
      loadError.value = result.error;
      templates.value = [];
      return;
    }
    templates.value = result.items;
  } finally {
    loadingTemplates.value = false;
  }
}

async function openTemplateDialog(): Promise<void> {
  resetState();
  kindFilter.value = props.initialKind || 'all';
  await loadTemplateList();
  await nextTick();
  searchInputEl.value?.focus();
}

watch(
  () => props.modelValue,
  (open) => { if (open) void openTemplateDialog(); },
  { immediate: true },
);

function chooseTemplate(template: OfficeTemplatePublicItem): void {
  selectedId.value = template.id;
  docName.value = template.name;
  formValues.value = fillOfficeTemplateDefaults(template);
  aiPrompt.value = '';
  renderError.value = '';
  formMode.value = 'ai';
  step.value = 'form';
}

function openAiPurpose(purpose: AiPurpose): void {
  aiPurpose.value = purpose;
  aiPrompt.value = '';
  renderError.value = '';
  step.value = 'ai';
  void nextTick(() => aiPromptEl.value?.focus());
}

function tableRows(field: OfficeTemplateField): Array<Record<string, any>> {
  const current = formValues.value[field.key];
  if (Array.isArray(current)) return current as Array<Record<string, any>>;
  const rows = Array.from({ length: field.defaultRows || 0 }, () => {
    const row: Record<string, any> = {};
    for (const column of field.columns || []) row[column.key] = '';
    return row;
  });
  formValues.value[field.key] = rows;
  return rows;
}

function addTableRow(field: OfficeTemplateField): void {
  const rows = tableRows(field);
  if (rows.length >= (field.maxRows || 200)) return;
  const row: Record<string, any> = {};
  for (const column of field.columns || []) row[column.key] = '';
  rows.push(row);
}

function removeTableRow(field: OfficeTemplateField, index: number): void {
  const rows = tableRows(field);
  rows.splice(index, 1);
}

function buildBasePrompt(fixedTemplate = false): string {
  const dir = targetDir() || rootDir.value || '';
  const dirLine = dir ? `输出目录：${dir}。` : '输出到当前工作目录。';
  if (fixedTemplate) {
    return `${dirLine}\n执行要求：用户已经明确选择模板，不要再换成其他内置模板；按指定模板完成生成。信息不足时一次集中问清，不要逐项追问。生成后回读文件确认可打开，并告诉我文件路径。`;
  }
  return `${dirLine}\n执行要求：先用 office_template_list 查看并语义匹配模板；明确唯一合适才直接套用，有两个以上合理候选时先一次 ask_user 让我选择，并加“不使用模板，直接生成”；没有合适模板就自由生成。信息不足时一次集中问清，不要逐项追问。生成后回读文件确认可打开，并告诉我文件路径。`;
}

function submitAi(): void {
  if (!canSubmitAi.value) return;
  const text = aiPrompt.value.trim();
  if (aiPurpose.value === 'create-template') {
    emit('ai-generate', [
      '请先帮我设计并生成一份可复用的办公模板，不要直接套用现有模板外壳。',
      `模板需求：${text}`,
      '请先生成一份有代表性的示例文档，版式和内容都要完整，再调用 office_template_save 把这份文件保存为工作区模板；保存时填写清晰的 name、description 和 tags，方便以后用 office_template_list 语义发现。',
      buildBasePrompt(),
    ].join('\n'));
  } else {
    emit('ai-generate', [
      '请帮我生成一份办公文档，优先考虑现有模板，但不要被模板限制。',
      `需求：${text}`,
      buildBasePrompt(),
    ].join('\n'));
  }
  visible.value = false;
}

function submitTemplateAi(): void {
  const template = selectedTemplate.value;
  if (!template || !canSubmitTemplateAi.value) return;
  const idHint = template.source === 'workspace'
    ? `这是工作区模板「${template.name}」（模板 ID：${template.id}）。请先 office_template_list({ id: "${template.id}" }) 确认文件位置，再用 office_template_render 复制一份，然后读取并改写为新内容；不要把复制当成已经完成内容生成。`
    : `使用内置模板「${template.name}」（模板 ID：${template.id}，类型：${kindLabel(template.kind)}）。请先 office_template_list({ id: "${template.id}" }) 查看 fields，再调用 office_template_render 生成。`;
  emit('ai-generate', [
    `请按办公模板生成文档。${idHint}`,
    `用户需求：${aiPrompt.value.trim()}`,
    buildBasePrompt(true),
  ].join('\n'));
  visible.value = false;
}

async function submitDirect(): Promise<void> {
  const template = selectedTemplate.value;
  if (!template) return;
  renderError.value = '';
  const name = docName.value.trim();
  if (!name) {
    renderError.value = '请填写文件名';
    return;
  }
  const normalized = normalizeOfficeTemplateValues(template, formValues.value);
  if (normalized.errors.length) {
    renderError.value = normalized.errors[0];
    return;
  }
  generating.value = true;
  try {
    const result = await createFromTemplate(template.id, name, normalized.values);
    if (!result.ok || !result.path) {
      renderError.value = result.error || '模板生成失败';
      return;
    }
    ElMessage.success(template.source === 'workspace' ? '已复制模板' : '已按模板生成文档');
    emit('created', result.path);
    visible.value = false;
  } finally {
    generating.value = false;
  }
}
</script>

<style scoped>
:global(.office-template-dialog) {
  border-radius: 10px;
  overflow: hidden;
}
:global(.office-template-dialog.is-fullscreen) {
  padding: 0 !important;
  overflow: hidden !important;
}
:global(.office-template-dialog .el-dialog__header) {
  margin: 0;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--color-border);
}
:global(.office-template-dialog .el-dialog__title) {
  font-size: 16px;
  font-weight: 700;
  color: var(--color-text);
}
:global(.office-template-dialog .el-dialog__body) {
  padding: 0 !important;
  overflow: hidden;
}
:global(.office-template-overlay) {
  z-index: 10080 !important;
  overflow: hidden;
}
:global(.office-template-overlay .el-overlay-dialog) {
  align-items: stretch !important;
  justify-content: stretch !important;
  padding: 0 !important;
  overflow: hidden !important;
}

.otp-shell {
  --otp-accent: var(--color-primary, #0f766e);
  display: flex;
  flex-direction: column;
  width: 100%;
  height: min(720px, 78vh);
  min-height: 520px;
  background: var(--color-bg, #f8fafc);
  color: var(--color-text, #111827);
}

.otp-shell.is-mobile {
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  min-height: 0;
}

.otp-mobile-head {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: center;
  min-height: 56px;
  padding: 4px 6px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg, #f8fafc);
}
.otp-head-spacer { width: 44px; height: 44px; }
.otp-mobile-title { min-width: 0; text-align: center; }
.otp-mobile-title b,
.otp-mobile-title small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.otp-mobile-title b { font-size: 15px; }
.otp-mobile-title small { margin-top: 1px; font-size: 10.5px; color: var(--color-text-tertiary); }
.otp-icon-btn {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.otp-icon-btn:hover { background: var(--glass-bg-hover); color: var(--color-text); }

.otp-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 20px 10px;
}
.otp-search {
  flex: 1;
  min-width: 0;
  height: 40px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text-tertiary);
}
.otp-search:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 12%, transparent);
}
.otp-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
}
.otp-search-clear {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}
.otp-search-clear:hover { background: var(--glass-bg-hover); color: var(--color-text); }
.otp-toolbar-actions { display: flex; gap: 8px; }
.otp-action-btn {
  min-height: 40px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 13px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  color: var(--color-primary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.otp-action-btn:hover { background: color-mix(in srgb, var(--color-primary) 14%, var(--color-surface)); }
.otp-action-btn.subtle {
  border-color: var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-secondary);
}
.otp-action-btn.subtle:hover { color: var(--color-text); border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border)); }

.otp-filters {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 20px 12px;
  border-bottom: 1px solid var(--color-border);
}
.otp-kind-tabs { display: flex; gap: 4px; padding: 3px; width: fit-content; border-radius: 8px; background: var(--color-surface-2, var(--color-bg)); border: 1px solid var(--color-border); }
.otp-kind-tabs button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.otp-kind-tabs button small {
  min-width: 17px;
  height: 17px;
  display: inline-grid;
  place-items: center;
  border-radius: 9px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-size: 10px;
}
.otp-kind-tabs button.active {
  background: var(--color-surface);
  color: var(--color-primary);
  font-weight: 700;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.otp-category-row { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
.otp-category-row::-webkit-scrollbar { display: none; }
.otp-category-row button {
  flex: 0 0 auto;
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.otp-category-row button:hover { background: var(--glass-bg-hover); }
.otp-category-row button.active {
  border-color: color-mix(in srgb, var(--color-primary) 25%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  color: var(--color-primary);
  font-weight: 600;
}

.otp-content { flex: 1; min-height: 0; overflow: auto; padding: 14px 20px 20px; }
.otp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.otp-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}
.otp-card:hover {
  border-color: color-mix(in srgb, var(--tpl-accent) 55%, var(--color-border));
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.09);
  transform: translateY(-1px);
}
.otp-card:focus-visible { outline: 2px solid var(--tpl-accent); outline-offset: 2px; }
.otp-preview {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 7.4;
  overflow: hidden;
  border-bottom: 1px solid color-mix(in srgb, var(--tpl-accent) 14%, var(--color-border));
  background: color-mix(in srgb, var(--tpl-accent) 7%, var(--color-bg));
}
.otp-preview.compact { width: 92px; aspect-ratio: 4 / 3; border: 1px solid var(--color-border); border-radius: 6px; }
.otp-preview.is-doc::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 10%;
  bottom: 6%;
  width: 50%;
  transform: translateX(-50%);
  border-radius: 2px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.12);
}
:deep(.otp-paper-mark) {
  position: absolute;
  z-index: 1;
  left: 50%;
  top: 18%;
  width: 28%;
  height: 5px;
  transform: translateX(-50%);
  background: var(--tpl-accent);
  border-radius: 2px;
}
:deep(.otp-paper-title) {
  position: absolute;
  z-index: 1;
  left: 50%;
  top: 30%;
  width: 34%;
  height: 7px;
  transform: translateX(-50%);
  background: #334155;
  border-radius: 2px;
}
:deep(.otp-paper-line) {
  position: absolute;
  z-index: 1;
  left: 31%;
  height: 3px;
  width: 38%;
  border-radius: 2px;
  background: #cbd5e1;
}
:deep(.otp-paper-line:nth-of-type(1)) { top: 45%; }
:deep(.otp-paper-line:nth-of-type(2)) { top: 55%; width: 28%; left: 36%; }
:deep(.otp-paper-line:nth-of-type(3)) { top: 65%; }
.otp-preview.is-sheet {
  padding: 18% 8% 8%;
  background: #fff;
}
:deep(.otp-sheet-bar) { position: absolute; inset: 0 0 auto 0; height: 15%; background: var(--tpl-accent); }
:deep(.otp-sheet-grid) { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; height: 78%; }
:deep(.otp-sheet-grid u) {
  border: 1px solid color-mix(in srgb, var(--tpl-accent) 21%, #e2e8f0);
  border-radius: 1px;
  background: color-mix(in srgb, var(--tpl-accent) 4%, #fff);
}
.otp-preview.is-slides {
  background: #fff;
  padding: 16% 9% 8%;
}
:deep(.otp-slide-strip) { position: absolute; inset: 0 0 auto 0; height: 7%; background: var(--tpl-accent); }
:deep(.otp-slide-title) { display: block; width: 44%; height: 9px; border-radius: 2px; background: #334155; }
:deep(.otp-slide-line) { display: block; width: 30%; height: 4px; margin-top: 5px; border-radius: 2px; background: var(--tpl-accent); }
:deep(.otp-slide-cards) { display: flex; gap: 5px; margin-top: 13%; height: 24%; }
:deep(.otp-slide-cards em) { flex: 1; border-radius: 3px; background: color-mix(in srgb, var(--tpl-accent) 16%, #f1f5f9); }
.otp-card-body { min-width: 0; display: flex; flex-direction: column; flex: 1; padding: 11px 12px 10px; }
.otp-card-topline { display: flex; align-items: center; gap: 6px; min-height: 18px; }
.otp-kind-dot {
  width: 18px;
  height: 18px;
  display: inline-grid;
  place-items: center;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 800;
  color: #fff;
}
.otp-kind-dot.is-doc { background: #2563eb; }
.otp-kind-dot.is-sheet { background: #15803d; }
.otp-kind-dot.is-slides { background: #c2410c; }
.otp-category { font-size: 10.5px; color: var(--color-text-tertiary); }
.otp-source {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--tpl-accent) 10%, transparent);
  color: var(--tpl-accent);
  font-size: 10px;
  font-weight: 600;
}
.otp-card-body strong {
  margin-top: 7px;
  font-size: 14px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.otp-summary {
  margin-top: 4px;
  min-height: 36px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  line-height: 1.55;
}
.otp-card-foot {
  margin-top: auto;
  padding-top: 9px;
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
  white-space: nowrap;
}
.otp-card-foot span { overflow: hidden; text-overflow: ellipsis; }

.otp-state {
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px;
  color: var(--color-text-secondary);
  text-align: center;
  font-size: 12.5px;
}
.otp-state b { color: var(--color-text); font-size: 14px; }
.otp-state.is-error { color: var(--color-danger, #b91c1c); }
.otp-link-btn {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.otp-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid color-mix(in srgb, var(--color-primary) 20%, transparent);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: otp-spin 0.75s linear infinite;
}
.otp-spinner.is-small { width: 14px; height: 14px; border-width: 1.5px; border-top-color: currentColor; border-color: color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; }
@keyframes otp-spin { to { transform: rotate(360deg); } }

.otp-ai-page,
.otp-form-body { flex: 1; min-height: 0; overflow: auto; padding: 20px; }
.otp-ai-page { display: flex; flex-direction: column; gap: 16px; max-width: 840px; width: 100%; margin: 0 auto; }
.otp-ai-heading { display: flex; align-items: flex-start; gap: 12px; }
.otp-ai-icon {
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 11%, var(--color-surface));
  color: var(--color-primary);
}
.otp-ai-heading h3,
.otp-selected-main h3 { margin: 0; font-size: 17px; line-height: 1.35; }
.otp-ai-heading p,
.otp-selected-main p { margin: 5px 0 0; color: var(--color-text-secondary); font-size: 12px; line-height: 1.65; }
.otp-ai-notes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.otp-ai-notes span {
  min-width: 0;
  padding: 10px 11px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.55;
}
.otp-ai-notes b { display: block; margin-bottom: 2px; color: var(--color-text); font-size: 11.5px; }
.otp-ai-notes span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.otp-quick-prompts { display: flex; flex-wrap: wrap; gap: 7px; }
.otp-quick-prompts button {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 15px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.otp-quick-prompts button:hover {
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-surface));
  color: var(--color-primary);
}

.otp-form-head {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px 20px 12px;
}
.otp-back-btn {
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}
.otp-back-btn:hover { color: var(--color-primary); border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border)); }
.otp-selected-preview { flex: 0 0 auto; }
.otp-selected-preview .otp-preview { border: 1px solid var(--color-border); border-radius: 6px; aspect-ratio: 4 / 3; width: 92px; }
.otp-selected-main { min-width: 0; }
.otp-selected-meta { display: block; margin-bottom: 3px; color: var(--color-text-tertiary); font-size: 10.5px; }
.otp-selected-main p { max-width: 760px; }

.otp-mode-tabs {
  flex: 0 0 auto;
  display: flex;
  gap: 4px;
  padding: 0 20px 12px;
  border-bottom: 1px solid var(--color-border);
}
.otp-mode-tabs button {
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.otp-mode-tabs button:hover { background: var(--glass-bg-hover); }
.otp-mode-tabs button.active {
  border-color: color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  color: var(--color-primary);
  font-weight: 700;
}
.otp-ai-use { display: flex; flex-direction: column; gap: 14px; max-width: 860px; width: 100%; margin: 0 auto; }
.otp-selection-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.otp-selection-summary span {
  min-width: 0;
  padding: 9px 11px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.otp-selection-summary b { display: block; margin-bottom: 2px; color: var(--color-text); font-size: 11px; }

.otp-form-grid { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 12px; align-items: end; }
.otp-target-dir {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}
.otp-target-dir span { display: block; color: var(--color-text-tertiary); font-size: 10.5px; }
.otp-target-dir b { display: block; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.otp-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 14px; }
.otp-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 12px; }
.otp-field.is-wide { grid-column: 1 / -1; }
.otp-field > span { color: var(--color-text-secondary); font-weight: 600; }
.otp-field em { color: var(--color-danger, #b91c1c); font-style: normal; }
.otp-field input,
.otp-field textarea,
.otp-field select,
.otp-name-input input,
.otp-name-input code {
  font: inherit;
}
.otp-field input,
.otp-field textarea,
.otp-field select {
  width: 100%;
  min-height: 38px;
  box-sizing: border-box;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-text);
  padding: 8px 10px;
  outline: none;
}
.otp-field textarea { resize: vertical; min-height: 92px; line-height: 1.6; }
.otp-field input:focus,
.otp-field textarea:focus,
.otp-field select:focus { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 11%, transparent); }
.otp-field small { color: var(--color-text-tertiary); font-size: 10.5px; line-height: 1.5; }
.otp-name-input { display: flex; align-items: center; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-surface); padding-right: 8px; }
.otp-name-input:focus-within { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 11%, transparent); }
.otp-name-input input { flex: 1; min-width: 0; border: 0; box-shadow: none !important; background: transparent; }
.otp-name-input code { color: var(--color-text-tertiary); font-size: 11.5px; }
.otp-table-field { display: flex; flex-direction: column; gap: 7px; }
.otp-table-scroll { overflow-x: auto; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-surface); }
.otp-table-row {
  min-width: calc(var(--cols) * 128px + 44px);
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(120px, 1fr)) 36px;
  gap: 0;
  border-bottom: 1px solid var(--color-border);
}
.otp-table-row:last-child { border-bottom: 0; }
.otp-table-row > span,
.otp-table-row > input {
  min-width: 0;
  height: 36px;
  box-sizing: border-box;
  border: 0 !important;
  border-right: 1px solid var(--color-border) !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  padding: 0 8px !important;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 11.5px;
}
.otp-table-row.is-head { background: color-mix(in srgb, var(--color-primary) 7%, var(--color-surface)); }
.otp-table-row.is-head span { display: flex; align-items: center; color: var(--color-text-secondary); font-weight: 700; }
.otp-row-remove {
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}
.otp-row-remove:hover { color: var(--color-danger, #b91c1c); background: color-mix(in srgb, var(--color-danger, #b91c1c) 8%, transparent); }
.otp-add-row {
  align-self: flex-start;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px dashed color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
  border-radius: 7px;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.otp-add-row:disabled { opacity: 0.45; cursor: default; }
.otp-workspace-note {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-top: 14px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-surface));
  color: var(--color-primary);
}
.otp-workspace-note b,
.otp-workspace-note span { display: block; }
.otp-workspace-note b { font-size: 12.5px; color: var(--color-text); }
.otp-workspace-note span { margin-top: 3px; color: var(--color-text-secondary); font-size: 11.5px; line-height: 1.6; }

.otp-error {
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--color-danger, #b91c1c) 32%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-danger, #b91c1c) 7%, transparent);
  color: var(--color-danger, #b91c1c);
  font-size: 12px;
  line-height: 1.5;
}
.otp-foot {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface);
}
.otp-foot-spacer { flex: 1; }
.otp-btn {
  min-height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 14px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.otp-btn.ghost { background: var(--color-surface); color: var(--color-text-secondary); }
.otp-btn.ghost:hover { color: var(--color-text); background: var(--glass-bg-hover); }
.otp-btn.primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
}
.otp-btn.primary:hover:not(:disabled) { filter: brightness(1.05); }
.otp-btn:disabled { opacity: 0.48; cursor: default; }

@media (max-width: 1060px) {
  .otp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .otp-toolbar { flex-wrap: wrap; }
  .otp-search { flex-basis: 100%; }
  .otp-toolbar-actions { margin-left: auto; }
}

@media (max-width: 900px) {
  .otp-shell.is-mobile { height: 100vh; height: 100dvh; }
  .otp-toolbar { padding: 10px 12px 8px; gap: 8px; }
  .otp-search { height: 44px; }
  .otp-toolbar-actions { width: 100%; }
  .otp-action-btn { flex: 1; min-height: 44px; justify-content: center; }
  .otp-filters { padding: 0 12px 10px; }
  .otp-kind-tabs { width: 100%; box-sizing: border-box; }
  .otp-kind-tabs button { flex: 1; min-height: 40px; justify-content: center; padding: 0 6px; }
  .otp-category-row button { min-height: 38px; padding: 0 12px; font-size: 12px; }
  .otp-content { padding: 10px 12px 16px; }
  .otp-grid { grid-template-columns: 1fr; gap: 9px; }
  .otp-card { display: grid; grid-template-columns: 98px minmax(0, 1fr); }
  .otp-preview { height: 100%; aspect-ratio: auto; border-bottom: 0; border-right: 1px solid color-mix(in srgb, var(--tpl-accent) 14%, var(--color-border)); }
  .otp-card-body { padding: 9px 10px 8px; }
  .otp-card-body strong { font-size: 14px; }
  .otp-summary { min-height: 34px; font-size: 11px; }
  .otp-card-foot { padding-top: 5px; }

  .otp-ai-page,
  .otp-form-body { padding: 14px 12px 18px; }
  .otp-ai-notes { grid-template-columns: 1fr; }
  .otp-quick-prompts button { min-height: 40px; padding: 0 12px; font-size: 12px; }
  .otp-ai-notes span:last-child { white-space: normal; }
  .otp-form-head { padding: 12px 12px 10px; gap: 9px; }
  .otp-selected-preview .otp-preview { width: 72px; }
  .otp-selected-main h3 { font-size: 16px; }
  .otp-selected-main p { font-size: 11.5px; }
  .otp-back-btn { width: 44px; height: 44px; flex-basis: 44px; }
  .otp-mode-tabs { padding: 0 12px 10px; }
  .otp-mode-tabs button { flex: 1; min-height: 44px; justify-content: center; }
  .otp-selection-summary { grid-template-columns: 1fr; }
  .otp-form-grid { grid-template-columns: 1fr; }
  .otp-fields { grid-template-columns: 1fr; gap: 11px; }
  .otp-field input,
  .otp-field textarea,
  .otp-field select { min-height: 44px; font-size: 14px; }
  .otp-field textarea { min-height: 112px; }
  .otp-table-field { margin-left: -1px; margin-right: -1px; }
  .otp-table-row { min-width: calc(var(--cols) * 136px + 44px); }
  .otp-table-row > span,
  .otp-table-row > input { height: 44px; font-size: 13px; }
  .otp-row-remove { min-width: 44px; min-height: 44px; }
  .otp-add-row { min-height: 44px; }
  .otp-foot {
    padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
    gap: 8px;
  }
  .otp-btn { min-height: 44px; min-width: 88px; }
  .otp-state { min-height: 220px; }
}
</style>
