<template>
  <PageFrame
    compact
    title="模型平台管理"
    subtitle="平台、模型与调用配额；内置平台/模型只读，自定义项随平台管理。"
    :scroll="false"
    :pad="false"
  >
    <template #actions v-if="!isMobileShell">
      <el-button :icon="Coin" @click="openFreeTokenCenter">免费 Token 中心</el-button>
      <el-button :icon="Download" @click="showLocalMarket = true">本地模型商城</el-button>
      <el-button type="primary" :icon="Plus" @click="openAdd" class="add-btn-desktop">新增平台</el-button>
    </template>

    <!-- 平台搜索 / 筛选：平台多了之后靠肉眼扫卡片找不动了 -->
    <template #toolbar>
      <SearchToolbar v-model:query="platformKeyword" placeholder="搜索平台名称 / API URL" :count="filteredPlatforms.length">
        <template #actions>
          <el-button v-if="isMobileShell" size="small" text type="warning" @click="openFreeTokenCenter">免费 Token</el-button>
          <el-tooltip v-if="isMobileShell" content="本地模型商城">
            <el-button
              circle
              :icon="Download"
              aria-label="本地模型商城"
              @click="showLocalMarket = true"
            />
          </el-tooltip>
          <el-select v-model="protocolFilter" size="small" placeholder="全部协议" class="filter-select">
            <el-option label="全部协议" value="" />
            <el-option label="OpenAI" value="openai" />
            <el-option label="OpenAI Responses" value="openai-responses" />
            <el-option label="Anthropic" value="anthropic" />
            <el-option label="Google Gemini" value="gemini" />
            <el-option label="网页会话" value="web-session" />
            <el-option label="订阅账号" value="subscription" />
            <el-option label="自定义" value="custom" />
          </el-select>
          <el-select v-model="statusFilter" size="small" placeholder="全部状态" class="filter-select">
            <el-option label="全部状态" value="" />
            <el-option label="正常" value="healthy" />
            <el-option label="掉线" value="down" />
            <el-option label="未知" value="unknown" />
          </el-select>
          <el-button v-if="platformFilterActive" size="small" text @click="clearPlatformFilter">重置</el-button>
        </template>
      </SearchToolbar>
    </template>

    <!-- 内置厂商宫格已收进「新增平台」弹窗（2026-10-18）：页面不再常驻，点按钮先选厂商、再填信息 -->

    <div class="models-body" :class="{ 'has-detail': splitOpen }">
      <div class="platform-list-pane">
        <div class="platform-grid">
      <div
        v-if="store.loading"
        class="platform-loading"
        :class="{ compact: store.platforms.length > 0 }"
        role="status"
        aria-live="polite"
      >
        <span class="platform-loading-spinner" aria-hidden="true"></span>
        <span>
          <strong>{{ store.platforms.length > 0 ? '正在刷新平台' : '正在加载模型平台' }}</strong>
          <small>同步平台状态与模型数量，请稍候</small>
        </span>
      </div>
      <el-card v-for="p in filteredPlatforms" :key="p.id" class="platform-card" :class="{ 'platform-card-disabled': p.llmEnabled === false }">
        <div class="card-head">
          <div class="platform-logo">{{ p.name.slice(0, 2) }}</div>
          <div class="card-info" @click="openPlatform(p.id)">
            <div class="platform-name">{{ p.name }}</div>
            <div class="platform-url">{{ p.apiUrl }}</div>
          </div>
          <el-tag v-if="p.isBuiltin" size="small" type="warning" effect="dark">内置</el-tag>
          <el-tag v-if="p.shared" size="small" type="success" effect="dark">共享</el-tag>
          <el-tag v-else-if="p.isPublic" size="small" type="success" effect="plain">已共享</el-tag>
          <span :class="['status-dot', p.status]" :title="p.lastHealthAt ? `最近健康：${p.lastHealthAt}` : ''"></span>
        </div>
        <div class="platform-meta">
          <span>协议：{{ protocolLabel(p.protocol) }}</span>
          <span class="meta-sep">·</span>
          <span>{{ modelCount(p.id) }} 个模型</span>
          <el-tag v-if="p.llmEnabled === false" size="small" type="danger" effect="dark">已禁用</el-tag>
        </div>
        <div class="card-actions">
          <el-button
            size="small"
            type="primary"
            plain
            :icon="Setting"
            class="platform-manage-btn"
            @click="openPlatform(p.id)"
          >{{ p.protocol === 'subscription' ? '管理账号' : '管理模型' }}</el-button>
          <el-button
            size="small"
            :icon="Connection"
            :loading="testing === p.id"
            class="platform-test-btn"
            @click="test(p.id)"
          >{{ p.protocol === 'subscription' ? '连接' : '测试' }}</el-button>
          <template v-if="!p.shared">
            <el-dropdown trigger="click" placement="bottom-end" class="platform-action-menu">
              <el-button size="small" circle :icon="MoreFilled" aria-label="更多平台操作" title="更多平台操作" />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="!p.isBuiltin || p.presetKey" @click="editPlatform(p)">编辑平台</el-dropdown-item>
                  <!-- 平台级禁用会同时隐藏下拉并拒绝全部调用，放在更多菜单里避免误触。 -->
                  <el-dropdown-item :disabled="togglingId === p.id" @click="toggleDisabled(p)">
                    {{ p.llmEnabled === false ? '启用平台' : '禁用平台' }}
                  </el-dropdown-item>
                  <!-- 共享需 share.platform.publish 权限；guest 单机恒有。 -->
                  <el-dropdown-item v-if="canShare && p.protocol !== 'subscription'" :disabled="sharingId === p.id" @click="toggleShare(p)">
                    {{ p.isPublic ? '取消共享' : '共享平台' }}
                  </el-dropdown-item>
                  <el-dropdown-item divided @click="del(p.id)">
                    <span class="platform-action-danger">删除平台</span>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </div>
      </el-card>
      <EmptyState v-if="!store.loading && store.platforms.length === 0" compact title="还没有平台，点击右下角新增" />
      <EmptyState
        v-else-if="!store.loading && filteredPlatforms.length === 0"
        compact
        title="没有匹配的平台，换个关键字或筛选条件试试"
      />
        </div>
      </div>

      <!-- 右侧详情（2026-11-02）：宽屏用容器而不是弹窗，宽度可拖拽并记忆 -->
      <template v-if="splitOpen">
        <div class="rs-handle rs-handle-left" @mousedown="detailR.startDrag($event, 'right')"></div>
        <aside class="platform-detail-pane" :style="{ width: detailW + 'px' }">
          <el-button class="detail-close" text :icon="Close" title="关闭详情" @click="closeDetail" />
          <PlatformDetail :key="detailId" :platform-id="detailId" embedded @models-changed="refreshModelCounts" />
        </aside>
      </template>
    </div>

    <FormDialog
      v-model="showAdd"
      :title="editingId ? '编辑平台' : '新增平台'"
      width="640px"
      top="6vh"
      dialog-class="platform-edit-dialog"
      :confirm-text="editingId ? '保存修改' : '保存'"
      :loading="saving"
      @submit="save"
      @closed="resetForm"
    >
      <el-form label-width="90px" autocomplete="off">
        <el-form-item label="名称"><el-input v-model="form.name" name="yz-platform-name" autocomplete="off" placeholder="如：OpenAI / DeepSeek" /></el-form-item>
        <el-form-item label="协议">
          <!-- 三格式（2026-10-17 方案 §2.1）：文案对齐厂商文档；custom 是历史遗留值，UI 不再提供 -->
          <!-- 目录厂商平台（preset）：协议/API URL 是厂商文档常量，编辑态只读 -->
          <el-select v-model="form.protocol" :disabled="editingPresetLocked">
            <el-option label="OpenAI Chat Completions 格式" value="openai" />
            <el-option label="OpenAI Responses API 格式" value="openai-responses" />
            <el-option label="Anthropic Messages 格式" value="anthropic" />
            <el-option label="Google Gemini 原生协议" value="gemini" />
          </el-select>
        </el-form-item>
        <el-form-item label="API URL">
          <el-input v-model="form.apiUrl" name="yz-platform-api-url" autocomplete="off" inputmode="url" :disabled="editingPresetLocked" placeholder="https://api.openai.com（照厂商文档填完整基础地址，含版本段如 /v2、/api/v3）" />
          <div class="form-tip">{{ editingPresetLocked ? '目录厂商平台的协议 / API URL 来自厂商文档，不可修改（名称与 Token 可编辑）' : '填厂商文档给的完整基础地址即可：带版本段的（讯飞星辰 /v2、火山 /api/v3、智谱 /api/paas/v4）照文档带上，OpenAI/DeepSeek 这类无版本段就填到域名；/chat/completions 等端点尾巴由系统自动拼接，别填进来' }}</div>
        </el-form-item>
        <el-form-item label="API Key">
          <div class="apikey-list">
            <div v-for="(k, i) in formKeys" :key="i" class="apikey-row">
              <el-input
                v-model="k.apiKey"
                type="password"
                show-password
                name="yz-platform-api-key"
                autocomplete="new-password"
                placeholder="sk-..."
                class="apikey-input"
              />
              <el-input v-model="k.label" placeholder="备注" class="apikey-label" />
              <el-button size="small" :loading="testingFormKeyIndex === i" :disabled="!k.apiKey.trim()" @click="testFormKey(k, i)">测试</el-button>
              <el-button :icon="Delete" circle size="small" @click="formKeys.splice(i, 1)" />
            </div>
            <el-button size="small" :icon="Plus" @click="formKeys.push({ apiKey: '', label: '' })">添加 Token</el-button>
            <div class="form-tip">配置多个 Token 加权随机轮询：请求失败只降低该 Token 的被选概率（失败次数越多权重越低），不会停用；单次请求失败自动换 Token 重试（最多 3 次）。要排除某个 Token 请用开关手动停用</div>
          </div>
        </el-form-item>
        <el-form-item label="请求停顿">
          <div class="pause-range">
            <el-input-number v-model="form.pauseMinMs" :min="0" :max="60000" :step="100" controls-position="right" placeholder="最小" />
            <span class="pause-sep">~</span>
            <el-input-number v-model="form.pauseMaxMs" :min="0" :max="60000" :step="100" controls-position="right" placeholder="最大" />
            <span class="pause-unit">毫秒</span>
          </div>
          <div class="form-tip">每次请求前随机停顿此区间，避免短时间请求过多被限流。0 表示不停顿</div>
        </el-form-item>
      </el-form>

      <div v-if="editingId" class="apikey-manage">
        <div class="apikey-manage-title">已配置 Token（实时管理）</div>
        <div v-for="k in store.apiKeys" :key="k.id" class="apikey-manage-row">
          <el-switch v-model="k.enabled" size="small" :disabled="keyBusy(k.id)" @change="toggleKey(k)" />
          <span class="apikey-manage-key" :class="{ 'apikey-disabled': !k.enabled }">{{ k.apiKey.slice(0, 8) }}****{{ k.apiKey.slice(-4) }}</span>
          <el-tag v-if="k.label" size="small" type="info">{{ k.label }}</el-tag>
          <el-tag v-if="!k.enabled" size="small" type="warning">已停用</el-tag>
          <el-tag v-if="k.failCount > 0" size="small" type="danger">失败 {{ k.failCount }} 次</el-tag>
          <div class="apikey-actions">
            <el-tooltip content="测试" placement="top"><el-button size="small" :icon="Connection" :loading="testingKeyId === k.id" :disabled="keyBusy(k.id)" @click="testKey(k)" /></el-tooltip>
            <el-tooltip v-if="k.failCount > 0" content="重置失败次数" placement="top"><el-button size="small" :icon="RefreshLeft" @click="resetKey(k)" /></el-tooltip>
            <el-tooltip content="删除" placement="top"><el-button size="small" :icon="Delete" type="danger" @click="delKey(k)" /></el-tooltip>
          </div>
        </div>
        <el-empty v-if="store.apiKeys.length === 0" description="暂无 Token" :image-size="40" />
      </div>

      <StatusActionBar :status="formStatus" :status-type="formStatusType">
        <el-button :loading="testingForm" :icon="Connection" @click="testForm">测试连接</el-button>
        <!-- 新增态：可先预览并只勾选部分模型；不勾时保存后自动同步全部远程模型 -->
        <el-button v-if="!editingId" :loading="fetching" :icon="Download" @click="fetchModels">拉取模型（可选）</el-button>
        <el-button v-else :loading="syncing" :icon="Download" @click="syncRemoteModels">拉取远程模型</el-button>
      </StatusActionBar>

      <div v-if="!editingId" class="form-tip model-autosync-tip">
        不用先选模型：直接保存会请求远端 /models 并自动同步；也可以先拉取，只导入需要的模型。
      </div>

      <div v-if="!editingId && fetchedModels.length > 0" class="fetched-models">
        <div class="fetched-header">
          <el-checkbox v-model="checkAll" :indeterminate="isIndeterminate" @change="onCheckAll">全选</el-checkbox>
          <span class="fetched-count">
            <template v-if="fetchedFilterActive">显示 {{ filteredFetchedModels.length }} / </template>
            共 {{ fetchedModels.length }} 个，已选 {{ checkedModelIds.length }}
          </span>
          <!-- 平台一次可返回上百个模型，没搜索只能一路往下滚着找 -->
          <el-input
            v-model="fetchedKeyword"
            size="small"
            placeholder="搜索模型 ID / 类型"
            clearable
            class="fetched-search"
          />
        </div>
        <el-checkbox-group v-model="checkedModelIds" class="fetched-list">
          <el-checkbox v-for="m in filteredFetchedModels" :key="m.id" :value="m.id" class="fetched-item">
            <span class="model-id">{{ m.id }}</span>
            <el-tag v-if="m.type" size="small" type="info">{{ m.type }}</el-tag>
          </el-checkbox>
        </el-checkbox-group>
        <EmptyState v-if="filteredFetchedModels.length === 0" compact title="没有匹配的模型，换个关键字试试" />
      </div>

      <!-- footer：新增态带「上一步」回厂商选择；编辑态维持默认底栏 -->
      <template #footer="{ close }">
        <el-button v-if="!editingId" :disabled="saving" @click="backToVendorPicker">← 上一步</el-button>
        <span style="flex:1"></span>
        <el-button :disabled="saving" @click="close">{{ editingId ? '取消' : '取消' }}</el-button>
        <el-button type="primary" :loading="saving" @click="save">{{ editingId ? '保存修改' : '保存' }}</el-button>
      </template>
    </FormDialog>

    <!-- 管理模型：宽屏走右侧分栏（见上），窄屏回落弹窗内嵌详情 -->
    <el-dialog
      v-if="!wide"
      v-model="showDetail"
      :title="detailTitle + ' · 模型管理'"
      width="860px"
      top="6vh"
      class="platform-detail-dialog"
      destroy-on-close
      @closed="refreshModelCounts"
    >
      <PlatformDetail :key="detailId" :platform-id="detailId" embedded @models-changed="refreshModelCounts" />
    </el-dialog>

    <!-- 新增平台 · 第一步：选择厂商（搜索 + 分类宫格；网页会话/订阅账号为轻量入口卡） -->
    <el-dialog
      v-model="showVendorPicker"
      width="920px"
      top="6vh"
      class="vendor-picker-dialog"
      :show-close="false"
      destroy-on-close
    >
      <template #header>
        <div class="vp-head">
          <div class="vp-head-text">
            <h2 class="vp-title">添加模型平台</h2>
            <p class="vp-sub">选一个厂商填入 API Key，或接入网页会话 / 订阅账号</p>
          </div>
          <button type="button" class="vp-close" aria-label="关闭" @click="showVendorPicker = false">
            <el-icon :size="16"><Close /></el-icon>
          </button>
        </div>
      </template>
      <div class="vp-quick">
        <button type="button" class="vp-quick-card" @click="openGenericWebSession">
          <span class="vp-quick-ic"><el-icon :size="16"><Monitor /></el-icon></span>
          <span class="vp-quick-txt">
            <b>网页 AI 连接器</b>
            <small>AFS / 豆包 / 千问 / DeepSeek / 海外模型</small>
          </span>
          <el-icon class="vp-quick-arrow" :size="14"><ArrowRight /></el-icon>
        </button>
        <button
          type="button"
          class="vp-quick-card"
          title="订阅账号接入（Codex / CodeBuddy / WorkBuddy / Trae CN）"
          @click="openSubscriptionProviders"
        >
          <span class="vp-quick-ic"><el-icon :size="16"><Key /></el-icon></span>
          <span class="vp-quick-txt">
            <b>订阅账号接入</b>
            <small>Codex / CodeBuddy / WorkBuddy / Trae CN</small>
          </span>
          <el-icon class="vp-quick-arrow" :size="14"><ArrowRight /></el-icon>
        </button>
      </div>
      <PlatformPresetGrid ref="presetGridRef" :show-head="false" @pick="onPickPreset" @open="onPresetOpen" @custom="onCustomPick" />
      <div class="vp-foot">
        <span>没找到需要的厂商？</span>
        <button type="button" class="vp-link" @click="openManualForm">用完整表单手动配置</button>
      </div>
    </el-dialog>

    <!-- Mobile FAB -->
    <el-button v-if="!showDetail" type="primary" :icon="Plus" circle class="mobile-fab" @click="openAdd" />

    <!-- 「添加 {厂商}」对话框（宫格未添加项点击后弹出） -->
    <AddPresetDialog v-model="showAddPreset" :preset="addPresetTarget" @saved="onPresetSaved" />
    <!-- 「自定义平台」对话框：建平台 + Key，保存后自动拉取模型 -->
    <CustomModelDialog v-model="showCustom" @created="onCustomCreated" />
    <WebSessionPlatformDialog
      v-model="showWebSession"
      :preset="webSessionPreset"
      :platform-id="webSessionPlatformId"
      @saved="onWebSessionSaved"
    />
    <SubscriptionPlatformDialog
      v-model="showSubscription"
      :platform-id="subscriptionPlatformId"
      @saved="onSubscriptionSaved"
    />
    <SubscriptionProvidersDialog
      v-model="showSubscriptionProviders"
      :focus-preset-key="providersFocusKey"
      @open-codex="openSubscriptionPlatform"
      @saved="onSubscriptionSaved"
    />

    <!-- 本地模型商城：国内源下载 / 测试启用 / 删除 / Ollama 接入 -->
    <LocalModelMarket v-model="showLocalMarket" />
  </PageFrame>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { Plus, Connection, Download, Delete, RefreshLeft, Close, MoreFilled, Setting, Coin, Monitor, Key, ArrowRight } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ModelType, PlatformApiKey } from '@yan-zhi/shared';
import { usePlatformStore } from '../stores';
import { useAuthStore } from '../stores/auth';
import { api } from '../api/client';
import { useResizable } from '../composables/useResizable';
import { useMobileShell } from '../composables/useMobileShell';
import { waitForBackend } from '../api/backend-ready';
import { DEFAULT_CONTEXT_WINDOW } from '../utils/context-window';
import { dedupePlatformList } from '../utils/platform-list-dedupe';
import PlatformDetail from './PlatformDetail.vue';
import LocalModelMarket from '../components/LocalModelMarket.vue';
import FormDialog from '../components/FormDialog.vue';
import StatusActionBar from '../components/common/StatusActionBar.vue';
import PageFrame from '../components/common/PageFrame.vue';
import EmptyState from '../components/common/EmptyState.vue';
import SearchToolbar from '../components/common/SearchToolbar.vue';
import PlatformPresetGrid from '../components/PlatformPresetGrid.vue';
import AddPresetDialog from '../components/AddPresetDialog.vue';
import CustomModelDialog from '../components/CustomModelDialog.vue';
import WebSessionPlatformDialog from '../components/WebSessionPlatformDialog.vue';
import SubscriptionPlatformDialog from '../components/SubscriptionPlatformDialog.vue';
import SubscriptionProvidersDialog from '../components/SubscriptionProvidersDialog.vue';
import type { ModelProviderPreset } from '@yan-zhi/shared';

const store = usePlatformStore();
const router = useRouter();
const isMobileShell = useMobileShell();
function openFreeTokenCenter() {
  void router.push('/free-token-center');
}
const showAdd = ref(false);
const showLocalMarket = ref(false);

// ── 内置厂商宫格 / 自定义平台（2026-10-18 宫格收进「新增平台」弹窗） ──
const presetGridRef = ref<InstanceType<typeof PlatformPresetGrid> | null>(null);
const showVendorPicker = ref(false);
const showAddPreset = ref(false);
const addPresetTarget = ref<ModelProviderPreset | null>(null);
const showCustom = ref(false);
const showWebSession = ref(false);
const webSessionPreset = ref<ModelProviderPreset | null>(null);
const webSessionPlatformId = ref('');
const showSubscription = ref(false);
const subscriptionPlatformId = ref('');
const showSubscriptionProviders = ref(false);
const providersFocusKey = ref('');

/** 新增平台第一步：弹厂商选择；宫格首次打开时由自身 onMounted 加载，之后每次打开刷新「已添加」态 */
function openAdd() {
  showVendorPicker.value = true;
  void presetGridRef.value?.refresh();
}

function onPickPreset(preset: ModelProviderPreset) {
  if (preset.protocol === 'web-session') {
    showVendorPicker.value = false;
    webSessionPreset.value = preset;
    webSessionPlatformId.value = '';
    showWebSession.value = true;
    return;
  }
  addPresetTarget.value = preset;
  showAddPreset.value = true; // 第二步：填信息（叠在厂商选择之上）
}

/** 第一步里点了「已添加」厂商 → 关掉选择弹窗直接进详情 */
function onPresetOpen(platformId: string) {
  showVendorPicker.value = false;
  openPlatform(platformId);
}

/** 第一步里点了「自定义平台」→ 关掉选择弹窗，进入建平台流程 */
function onCustomPick() {
  showVendorPicker.value = false;
  showCustom.value = true;
}

function openGenericWebSession() {
  showVendorPicker.value = false;
  webSessionPreset.value = null;
  webSessionPlatformId.value = '';
  showWebSession.value = true;
}

function openSubscriptionPlatform() {
  showVendorPicker.value = false;
  subscriptionPlatformId.value = '';
  showSubscription.value = true;
}

/** 订阅账号专区（方案 §3.3）：Codex / Trae CN / C 类通用渠道统一入口 */
function openSubscriptionProviders() {
  showVendorPicker.value = false;
  providersFocusKey.value = '';
  showSubscriptionProviders.value = true;
}

/** 订阅平台按渠道分派：只有 Codex 走 ChatGPT OAuth 对话框，其余进订阅账号接入专区 */
function openSubscriptionFor(p: { id: string; presetKey?: string | null }): void {
  if (p.presetKey === 'codex-subscription') {
    subscriptionPlatformId.value = p.id;
    showSubscription.value = true;
    return;
  }
  providersFocusKey.value = p.presetKey || '';
  showSubscriptionProviders.value = true;
}

function onSubscriptionSaved(platformId: string) {
  subscriptionPlatformId.value = platformId;
  void refreshModelCounts();
  void store.loadPlatforms();
}

/** 第一步兜底：宫格里没有的厂商 → 旧版完整表单（多 Token / 停顿 / 拉取模型） */
function openManualForm() {
  showVendorPicker.value = false;
  resetForm();
  formKeys.value = [{ apiKey: '', label: '' }];
  showAdd.value = true;
}

/** 表单「上一步」：放弃手填内容，回到厂商选择 */
function backToVendorPicker() {
  showAdd.value = false;
  resetForm();
  openAdd();
}

/** 厂商添加成功：关掉选择弹窗，刷新宫格「已添加」态 + 平台列表（新平台立即可见） */
async function onPresetSaved(platformId: string) {
  showVendorPicker.value = false;
  void presetGridRef.value?.refresh();
  await store.loadPlatforms();
  await refreshModelCounts();
  if (platformId) openPlatform(platformId);
}

/** 自定义平台创建成功：刷新平台/计数，并直接打开详情查看已拉取模型 */
async function onCustomCreated(platformId: string) {
  showVendorPicker.value = false;
  void presetGridRef.value?.refresh();
  await store.loadPlatforms();
  await refreshModelCounts();
  if (platformId) openPlatform(platformId);
}

async function onWebSessionSaved(platformId: string) {
  showVendorPicker.value = false;
  void presetGridRef.value?.refresh();
  await store.loadPlatforms();
  await refreshModelCounts();
  if (platformId) openPlatform(platformId);
}

// 本地模型商城关闭后重拉计数（拉取/接入本地模型会影响平台模型数）
watch(showLocalMarket, (v) => { if (!v) refreshModelCounts(); });

// ★ 候选池不在这里：候选池的第二层是「**智能体平台**」（所有智能体的默认池，跨供应商），
//   不是「模型平台」（本页 = 百炼/agnes 这类大模型供应商）。入口在 /agents（智能体平台）页。
//   见 services/model-pools.ts 文件头与 pages/Agents.vue 的候选池入口。

// ── 平台搜索 / 筛选（纯前端，不动数据） ──
const platformKeyword = ref('');
const protocolFilter = ref('');
const statusFilter = ref('');
const filteredPlatforms = computed(() => {
  const kw = platformKeyword.value.trim().toLowerCase();
  return dedupePlatformList(store.platforms).filter((p: any) => {
    if (protocolFilter.value && (p.protocol || 'openai') !== protocolFilter.value) return false;
    if (statusFilter.value && (p.status || 'unknown') !== statusFilter.value) return false;
    if (!kw) return true;
    return (p.name || '').toLowerCase().includes(kw) || (p.apiUrl || '').toLowerCase().includes(kw);
  });
});
const platformFilterActive = computed(() => !!platformKeyword.value.trim() || !!protocolFilter.value || !!statusFilter.value);
function clearPlatformFilter() {
  platformKeyword.value = '';
  protocolFilter.value = '';
  statusFilter.value = '';
}

const showDetail = ref(false);
const detailId = ref('');
const detailTitle = computed(() => {
  const p = store.platforms.find((x) => x.id === detailId.value);
  return p ? p.name : '平台详情';
});

/** 宽屏（>=1100px）走「列表 + 右侧详情」分栏；窄屏回落弹窗，避免详情挤压主列表 */
const wide = ref(typeof window !== 'undefined' ? window.innerWidth >= 1100 : true);
function syncWide() { wide.value = window.innerWidth >= 1100; }
onMounted(() => window.addEventListener('resize', syncWide));
onUnmounted(() => window.removeEventListener('resize', syncWide));
const splitOpen = computed(() => wide.value && showDetail.value && !!detailId.value);
/** 右侧详情宽度：拖拽调宽 + localStorage 记忆（useResizable 内建持久化） */
const detailR = useResizable('models_detail', 560, 380, 920);
const { width: detailW } = detailR;
function closeDetail() {
  showDetail.value = false;
  detailId.value = '';
}
const editingId = ref('');
const testing = ref('');
/** 编辑目录厂商平台（preset）：协议/API URL 只读（厂商文档常量），名称/Token/停顿可改 */
const editingPresetLocked = computed(() => {
  const p = store.platforms.find((x) => x.id === editingId.value);
  return !!p?.isBuiltin && !!p?.presetKey;
});
/** 编辑态「拉取远程模型」全量同步中（fetchRemoteModels 去重安全：同名启用、新增入库、多余隐藏） */
const syncing = ref(false);
const form = ref({ name: '', protocol: 'openai', apiUrl: '', pauseMinMs: 0, pauseMaxMs: 0 });
const formKeys = ref<Array<{ apiKey: string; label: string }>>([]);

// 测试 / 拉取状态
const testingForm = ref(false);
const testingFormKeyIndex = ref<number | null>(null);
const fetching = ref(false);
const saving = ref(false);
const formStatus = ref('');
const formStatusType = ref<'ok' | 'err'>('ok');
const fetchedModels = ref<{ id: string; type?: string }[]>([]);
const checkedModelIds = ref<string[]>([]);

// ── 拉取列表的搜索（平台一次可返回上百个模型） ──
const fetchedKeyword = ref('');
const filteredFetchedModels = computed(() => {
  const kw = fetchedKeyword.value.trim().toLowerCase();
  if (!kw) return fetchedModels.value;
  return fetchedModels.value.filter((m) =>
    (m.id || '').toLowerCase().includes(kw) || (m.type || '').toLowerCase().includes(kw),
  );
});
const fetchedFilterActive = computed(() => !!fetchedKeyword.value.trim());

// ★ 全选/半选只对**当前可见项**判定：筛掉的模型不该让"全选"永远勾不上
const visibleFetchedIds = computed(() => filteredFetchedModels.value.map((m) => m.id));
const checkAll = computed(() =>
  visibleFetchedIds.value.length > 0 && visibleFetchedIds.value.every((id) => checkedModelIds.value.includes(id)),
);
const isIndeterminate = computed(() =>
  visibleFetchedIds.value.some((id) => checkedModelIds.value.includes(id)) && !checkAll.value,
);

// 以数据库 status 为准，不进页自动 ping（避免线上平台因瞬时抖动被误判掉线）。
// 需要校验时由用户手动点"测试连通性"按钮。
onMounted(async () => {
  // ★ 与 useChat 同口径：先等后端就绪再拉，避免移动端冷启动时静默拿到空数据
  //   （`loadPlatforms` 内部虽有 getWithRetry，但这里等待能让首帧就拿到数据、少一次空态闪烁）。
  await waitForBackend();
  store.loadPlatforms();
  refreshModelCounts();
});

// ── 各平台模型计数：跨实体视图**自带独立清单**，绝不读 platformStore.models ──
// ★★ 2026-10-15 用户实报：点某平台「管理模型」看到模型后，**其他平台的「N 个模型」全部变 0**。
//   根因：modelCount() 原来读 platformStore.models 共享缓存，而 PlatformDetail onMounted 会
//   `store.loadModels(pid)` 把该缓存**整体替换**成单平台清单（与候选池下拉曾静默变空同根因，
//   见 stores/model-pool.ts 文件头注释）。本页是「一眼看全部平台」的跨实体视图，
//   计数型视图只需要计数 → 自己拉一份 /platforms/all-models 统计，与共享缓存互不影响。
const modelCounts = ref<Record<string, number>>({});

async function refreshModelCounts() {
  const r = await api.get<any[]>('/platforms/all-models');
  if ('error' in r || !Array.isArray(r.data)) return;
  const counts: Record<string, number> = {};
  for (const row of r.data) {
    const pid = row?.platform_id;
    if (typeof pid !== 'string' || !pid) continue;
    counts[pid] = (counts[pid] || 0) + 1;
  }
  modelCounts.value = counts;
}

function modelCount(platformId: string) {
  return modelCounts.value[platformId] || 0;
}

function protocolLabel(protocol: string) {
  if (protocol === 'web-session') return '网页会话';
  if (protocol === 'subscription') return '订阅账号';
  if (protocol === 'openai-responses') return 'OpenAI Responses';
  if (protocol === 'anthropic') return 'Anthropic';
  if (protocol === 'gemini') return 'Google Gemini';
  return 'OpenAI';
}

function setStatus(msg: string, type: 'ok' | 'err' = 'ok') {
  formStatus.value = msg;
  formStatusType.value = type;
}

async function testForm() {
  if (!form.value.apiUrl) { ElMessage.warning('请先填写 API URL'); return; }
  testingForm.value = true;
  formStatus.value = '';
  try {
    const firstKey = formKeys.value.find((k) => k.apiKey.trim())?.apiKey.trim() || '';
    // 编辑已有平台时表单里没有明文 Key：带 platformId 让后端回退 Token 池轮换
    const r = await store.testPlatformConfig({
      apiUrl: form.value.apiUrl, apiKey: firstKey,
      platformId: editingId.value || undefined, protocol: form.value.protocol,
    });
    if (r.ok) {
      setStatus(`${r.msg}（${r.durationMs}ms）`, 'ok');
      ElMessage.success(r.msg);
    } else {
      setStatus(r.msg, 'err');
      ElMessage.error(r.msg);
    }
  } finally {
    testingForm.value = false;
  }
}

async function testFormKey(k: { apiKey: string; label: string }, index: number) {
  if (!form.value.apiUrl) { ElMessage.warning('请先填写 API URL'); return; }
  const key = k.apiKey.trim();
  if (!key) { ElMessage.warning('请先填写 API Key'); return; }
  testingFormKeyIndex.value = index;
  formStatus.value = '';
  try {
    const r = await store.testPlatformConfig({
      apiUrl: form.value.apiUrl, apiKey: key,
      platformId: editingId.value || undefined, protocol: form.value.protocol,
    });
    if (r.ok) {
      setStatus(`${r.msg}（${r.durationMs}ms）`, 'ok');
      ElMessage.success(r.msg);
    } else {
      setStatus(r.msg, 'err');
      ElMessage.error(r.msg);
    }
  } finally {
    testingFormKeyIndex.value = null;
  }
}

async function fetchModels() {
  if (!form.value.apiUrl) { ElMessage.warning('请先填写 API URL'); return; }
  fetching.value = true;
  formStatus.value = '';
  fetchedModels.value = [];
  fetchedKeyword.value = '';
  checkedModelIds.value = [];
  try {
    const firstKey = formKeys.value.find((k) => k.apiKey.trim())?.apiKey.trim() || '';
    // 同 testForm：编辑已有平台时无明文 Key，带 platformId 回退 Token 池
    const r = await store.fetchModelsPreview({
      apiUrl: form.value.apiUrl, apiKey: firstKey,
      platformId: editingId.value || undefined, protocol: form.value.protocol,
    });
    if (r.ok) {
      fetchedModels.value = r.models;
      checkedModelIds.value = r.models.map((m: { id: string }) => m.id);
      setStatus(r.msg, 'ok');
      ElMessage.success(`拉取到 ${r.models.length} 个模型`);
    } else {
      setStatus(r.msg, 'err');
      ElMessage.error(r.msg);
    }
  } finally {
    fetching.value = false;
  }
}

function onCheckAll(val: any) {
  // 只增删**当前可见项**：不会因为在某个筛选条件下点了全选，就丢掉此前在别处勾上的模型
  const visible = new Set(visibleFetchedIds.value);
  if (val) {
    checkedModelIds.value = [...new Set([...checkedModelIds.value, ...visible])];
  } else {
    checkedModelIds.value = checkedModelIds.value.filter((id) => !visible.has(id));
  }
}

/** 编辑态拉取远程模型：与 PlatformDetail「拉取远程模型」同一全量同步语义（POST /models/batch） */
async function syncRemoteModels() {
  if (!editingId.value) return;
  syncing.value = true;
  try {
    const ids = await store.fetchRemoteModels(editingId.value);
    setStatus(`已同步 ${ids.length} 个远程模型`, 'ok');
    ElMessage.success(`已同步 ${ids.length} 个远程模型（同名启用、新增入库）`);
  } catch (e: any) {
    setStatus('拉取失败: ' + (e?.message || e), 'err');
    ElMessage.error('拉取失败: ' + (e?.message || e));
  } finally {
    syncing.value = false;
  }
}

function editPlatform(p: any) {
  if (p.protocol === 'web-session') {
    webSessionPreset.value = null;
    webSessionPlatformId.value = p.id;
    showWebSession.value = true;
    return;
  }
  if (p.protocol === 'subscription') {
    openSubscriptionFor(p);
    return;
  }
  // 目录厂商平台（preset）可编辑：名称/Token/停顿开放，协议/API URL 由厂商文档决定（表单内只读）
  if (p.isBuiltin && !p.presetKey) { ElMessage.warning('内置平台不可编辑'); return; }
  editingId.value = p.id;
  form.value = { name: p.name, protocol: p.protocol || 'openai', apiUrl: p.apiUrl, pauseMinMs: p.pauseMinMs || 0, pauseMaxMs: p.pauseMaxMs || 0 };
  formKeys.value = [];
  fetchedModels.value = [];
  fetchedKeyword.value = '';
  checkedModelIds.value = [];
  formStatus.value = '';
  store.loadApiKeys(p.id);
  showAdd.value = true;
}

async function save() {
  if (!form.value.name || !form.value.apiUrl) {
    ElMessage.warning('名称和 API URL 必填');
    return;
  }
  saving.value = true;
  try {
    if (editingId.value) {
      // 目录厂商平台：协议/API URL 是厂商文档常量（服务端也拦），不发这些字段
      const patch: any = editingPresetLocked.value
        ? {
            name: form.value.name,
            pauseMinMs: form.value.pauseMinMs,
            pauseMaxMs: form.value.pauseMaxMs,
          }
        : {
            name: form.value.name,
            protocol: form.value.protocol as any,
            apiUrl: form.value.apiUrl,
            pauseMinMs: form.value.pauseMinMs,
            pauseMaxMs: form.value.pauseMaxMs,
          };
      await store.updatePlatform(editingId.value, patch);
      for (const k of formKeys.value) {
        if (k.apiKey.trim()) {
          await store.addApiKey(editingId.value, k.apiKey.trim(), k.label.trim() || undefined);
        }
      }
      ElMessage.success('已更新');
    } else {
      const firstKey = formKeys.value.find((k) => k.apiKey.trim());
      const platformId = await store.addPlatform({
        name: form.value.name,
        protocol: form.value.protocol as any,
        apiUrl: form.value.apiUrl,
        apiKeyEnc: firstKey?.apiKey.trim() || '',
        headers: {},
        status: 'unknown',
        pauseMinMs: form.value.pauseMinMs,
        pauseMaxMs: form.value.pauseMaxMs,
      });
      for (const k of formKeys.value) {
        if (k.apiKey.trim() && k !== firstKey) {
          await store.addApiKey(platformId, k.apiKey.trim(), k.label.trim() || undefined);
        }
      }
      if (checkedModelIds.value.length > 0) {
        for (const modelId of checkedModelIds.value) {
          await store.addModel({
            platformId,
            modelId,
            alias: modelId.split('/').pop() || modelId,
            type: (fetchedModels.value.find((m: any) => m.id === modelId)?.type || 'llm') as ModelType,
            contextWindow: DEFAULT_CONTEXT_WINDOW,
            enabled: true,
            isDefault: false,
          });
        }
        ElMessage.success(`已添加平台，含 ${checkedModelIds.value.length} 个模型`);
      } else {
        try {
          const remoteIds = await store.fetchRemoteModels(platformId);
          ElMessage.success(remoteIds.length > 0
            ? `已添加平台，自动拉取到 ${remoteIds.length} 个模型`
            : '已添加平台，远端暂未返回模型');
        } catch (e: any) {
          const msg = e?.message || String(e);
          setStatus(`平台已添加，但自动拉取模型失败：${msg}`, 'err');
          ElMessage.warning(`平台已添加，但自动拉取模型失败：${msg}`);
        }
      }
    }
    // 平台/模型刚发生过增删 → 计数清单过期，关闭前重拉（否则卡片显示旧数）
    await refreshModelCounts();
    showAdd.value = false;
    resetForm();
  } catch (e: any) {
    ElMessage.error('保存失败: ' + e.message);
  } finally {
    saving.value = false;
  }
}

function resetForm() {
  editingId.value = '';
  form.value = { name: '', protocol: 'openai', apiUrl: '', pauseMinMs: 0, pauseMaxMs: 0 };
  formKeys.value = [];
  formStatus.value = '';
  fetchedModels.value = [];
  fetchedKeyword.value = '';
  checkedModelIds.value = [];
}

async function resetKey(k: PlatformApiKey) {
  await store.resetApiKeyFailCount(k.id, k.platformId);
  ElMessage.success('已重置失败次数');
}

// 单 Key 测试 / 启停
const testingKeyId = ref('');
const busyKeyIds = ref(new Set<string>());
function keyBusy(id: string) {
  return busyKeyIds.value.has(id) || testingKeyId.value === id;
}

async function testKey(k: PlatformApiKey) {
  testingKeyId.value = k.id;
  try {
    const r = await store.testApiKey(k.id, k.platformId);
    if (r.ok) ElMessage.success(`${r.message}（${r.durationMs ?? 0}ms）`);
    else ElMessage.error(r.message);
  } finally {
    testingKeyId.value = '';
  }
}

async function toggleKey(k: PlatformApiKey) {
  busyKeyIds.value.add(k.id);
  const newVal = k.enabled; // v-model 已先改值，即目标状态
  try {
    await store.updateApiKey(k.id, { enabled: newVal }, k.platformId);
    ElMessage.success(newVal ? '已启用' : '已停用');
  } catch {
    k.enabled = !newVal; // 失败回滚开关显示
  } finally {
    busyKeyIds.value.delete(k.id);
  }
}

async function delKey(k: PlatformApiKey) {
  try {
    await ElMessageBox.confirm('确认删除此 Token？', '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await store.deleteApiKey(k.id, k.platformId);
    ElMessage.success('已删除');
  } catch {}
}

async function test(id: string) {
  const platform = store.platforms.find((item) => item.id === id);
  if (platform?.protocol === 'subscription') {
    openSubscriptionFor(platform);
    return;
  }
  testing.value = id;
  try {
    const r = await store.testConnectivity(id);
    if (r.ok) ElMessage.success(`${r.msg}（${r.durationMs}ms）`);
    else ElMessage.error(r.msg);
  } finally {
    testing.value = '';
  }
}

function openPlatform(id: string) {
  const platform = store.platforms.find((item) => item.id === id);
  if (platform?.protocol === 'subscription') {
    openSubscriptionFor(platform);
    return;
  }
  detailId.value = id;
  showDetail.value = true;
}

/** 平台级禁用开关（复用 llm_enabled 单一语义）：禁用 = 下拉隐藏 + 全部调用通道拒绝 */
const togglingId = ref('');
async function toggleDisabled(p: any) {
  const enabling = p.llmEnabled === false; // 当前已禁用 → 本次点的是「启用」
  togglingId.value = p.id;
  try {
    await store.updatePlatform(p.id, { llmEnabled: enabling });
    // 以重拉后的库里状态为准确认生效（api 层不抛业务错误，不能只信"没抛异常"）
    const now = store.platforms.find((x) => x.id === p.id);
    if (!now || (now.llmEnabled === false) === enabling) {
      ElMessage.success(enabling ? '已启用：平台模型恢复可用' : '已禁用：该平台模型已从下拉隐藏，且不可再调用');
    } else {
      ElMessage.error('操作未生效，请重试');
    }
  } catch (e: any) {
    ElMessage.error('操作失败: ' + (e?.message || e));
  } finally {
    togglingId.value = '';
  }
}

async function del(id: string) {
  const p = store.platforms.find((x) => x.id === id);

  try {
    await ElMessageBox.confirm('删除平台会同时删除其下所有模型，确认？', '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await store.deletePlatform(id);
    await refreshModelCounts();
    ElMessage.success('已删除');
  } catch {}
}

/** 共享开关（管理员统一创建语义）：guest 单机恒可；multi 模式需 share.platform.publish 权限 */
const authStore = useAuthStore();
const canShare = computed(() => {
  if (!authStore.authRequired) return true;
  return authStore.hasPermission('share.platform.publish');
});
const sharingId = ref('');
async function toggleShare(p: any) {
  const toPublic = !p.isPublic;
  if (toPublic) {
    const ok = await ElMessageBox.confirm(
      '共享后所有用户都能看到并使用该平台的模型（API Key 一并共用）。确认共享？',
      '共享平台', { type: 'warning' },
    ).catch(() => false);
    if (!ok) return;
  }
  sharingId.value = p.id;
  try {
    await store.setPlatformShared(p.id, toPublic);
    ElMessage.success(toPublic ? '已共享：全部用户可见可用' : '已取消共享');
  } catch (e: any) {
    ElMessage.error('操作失败: ' + (e?.message || e));
  } finally {
    sharingId.value = '';
  }
}
</script>

<style scoped>
/* .page / .page-header / .page-title come from App.vue global */

/* ===== 列表 + 右侧详情（2026-11-02）=====
   宽屏时详情用容器而不是弹窗；宽度由 .rs-handle 拖拽（useResizable 持久化）。 */
.models-body { display: flex; height: 100%; min-height: 0; }
.platform-list-pane { flex: 1; min-width: 320px; overflow-y: auto; padding: 0 20px 24px; }
.platform-detail-pane {
  flex: 0 0 auto;
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding-top: 36px;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
  overflow: hidden;
}
.detail-close { position: absolute; top: 4px; right: 8px; z-index: 5; }
.platform-detail-pane :deep(.page) { flex: 1; min-height: 0; overflow-y: auto; padding: 0 18px 16px; }
.platform-detail-pane :deep(.page-header) { padding-top: 0; }

/* 默认全宽铺满：1320px 下排三列等宽，不留右侧 380px 空白。
   仅详情面板打开（左侧 pane 收窄到 ~661px）时封顶 460px，
   避免单列被 1fr 拉伸到卡片内容只占 234px、右侧 400px 全空（2026-12-05 审计）。 */
.platform-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 14px;
}
.models-body.has-detail .platform-grid {
  grid-template-columns: repeat(auto-fill, minmax(340px, 460px));
  justify-content: start;
}
.filter-select { width: 116px; }

.platform-card {
  background: var(--color-surface);
  border: 1px solid var(--color-border-light, var(--color-border));
  border-radius: 12px;
  transition: border-color .15s ease, background .15s ease;
}
.platform-card:hover {
  border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 3%, var(--color-surface));
}
.platform-card :deep(.el-card__body) { padding: 14px 16px; }
/* 禁用的平台整卡降透明度 + 名称变灰，一眼可辨 */
.platform-card-disabled { opacity: 0.55; }
.platform-card-disabled .platform-name { text-decoration: line-through; color: var(--color-text-secondary); }
.card-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
.card-info { flex: 1; min-width: 0; cursor: pointer; }
.card-info:hover .platform-name { color: var(--color-primary); }
.platform-logo {
  width: 40px; height: 40px; flex: 0 0 auto; border-radius: 10px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  display: flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 600; letter-spacing: .02em;
}
.platform-name { overflow: hidden; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; transition: color 0.2s; }
.platform-url { overflow: hidden; font-size: 11.5px; color: var(--color-text-secondary); text-overflow: ellipsis; white-space: nowrap; }
.status-dot { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; }
.status-dot.healthy { background: rgb(16, 185, 129); box-shadow: 0 0 0 3px rgba(16, 185, 129, .14); }
.status-dot.down { background: rgb(239, 68, 68); }
.status-dot.unknown { background: rgb(148, 163, 184); }
.platform-meta { margin-top: 10px; font-size: 12px; color: var(--color-text-secondary); display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.meta-sep { opacity: 0.5; }
/* ★ 卡片操作行最多 6 个按钮（测试/管理模型/编辑/禁用/共享/删除），340px 卡片装不下一行
   → 必须 wrap，否则溢出被 el-card(overflow:hidden) 裁掉「删除」+ 出横向滚动条（2026-11-01 用户实报）。
   EP 自带 .el-button+.el-button{margin-left:12px} 会与 gap 叠加成 20px 且换行后行首仍缩进
   → 统一归零，间距只由 gap 控制（同 shop.css 的 .shop-mcard-actions 写法）。 */
.card-actions { margin-top: 10px; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.card-actions .el-button + .el-button { margin-left: 0; }
/* 2026-12-05：去掉 flex:1 —— 它让「管理模型」独占整行剩余宽度，宽得变形。
   改为内容自适应宽度，与「测试」「更多」自然并排。 */
.card-actions .platform-manage-btn { flex: 0 0 auto; min-width: 132px; }
.card-actions .platform-test-btn { flex: 0 0 auto; }
/* 2026-12-05：circle 按钮必须宽高相等才是正圆。原来只设固定宽度，
   高度仍是 small 档的 ~24px → 被拉成扁椭圆（用户截图红框实报）。 */
.platform-action-menu .el-button { width: var(--ctl-h); height: var(--ctl-h); padding: 0; }
.platform-action-danger { color: var(--el-color-danger); }
.form-tip { font-size: 12px; color: var(--color-text-secondary); margin-top: 4px; line-height: 1.5; }
.form-tip code { background: rgba(59, 130, 246, 0.1); padding: 1px 4px; border-radius: 3px; font-family: "JetBrains Mono", "Cascadia Code", monospace; }
.model-autosync-tip { margin: -2px 0 10px 90px; }

/* Desktop show button, mobile hide it */
.add-btn-desktop { }
.mobile-fab {
  display: none;
  position: fixed;
  right: 20px;
  z-index: 99;
  width: 48px;
  height: 48px;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--color-primary) 28%, transparent);
  border-radius: 50%;
  bottom: calc(56px + 12px + env(safe-area-inset-bottom, 0px));
}

@media (max-width: 767px) {
  .add-btn-desktop { display: none; }
  .mobile-fab { display: flex; }
  .platform-list-pane { padding: 0 8px 76px; }
  .platform-grid { grid-template-columns: 1fr; gap: 14px; }
  .platform-card :deep(.el-card__body) { padding: 12px; }
  .card-head { gap: 10px; }
  .platform-logo { width: 42px; height: 42px; border-radius: 10px; }
  .platform-meta { margin-top: 8px; font-size: 12px; }
  .card-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .card-actions .el-button {
    width: auto;
    min-width: 0;
    min-height: var(--ctl-h);
    margin: 0;
    padding: 0 11px;
    font-size: 12px;
  }
  .card-actions .platform-manage-btn { flex: 1; min-width: 0; }
  .card-actions .platform-test-btn { flex: 0 0 68px; }
  .platform-action-menu .el-button { width: var(--ctl-h); height: var(--ctl-h); padding: 0; }
}

.platform-loading {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 180px;
  color: var(--color-text-secondary);
}

.platform-loading.compact {
  min-height: 44px;
  justify-content: flex-start;
  padding: 0 4px;
}

.platform-loading-spinner {
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  border: 2px solid color-mix(in srgb, var(--color-primary) 18%, transparent);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: platform-loading-spin 0.75s linear infinite;
}

.platform-loading > span:last-child,
.platform-loading strong,
.platform-loading small {
  display: block;
}

.platform-loading strong {
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
}

.platform-loading small {
  margin-top: 3px;
  font-size: 11px;
}

@keyframes platform-loading-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .platform-loading-spinner { animation-duration: 1.8s; }
}

/* Dialog action buttons bar / form-status 已抽到 common/StatusActionBar.vue */

.fetched-models {
  margin-top: 8px;
  border: 1px solid var(--color-border-light);
  border-radius: 8px;
  padding: 8px 12px;
  max-height: 240px;
  overflow-y: auto;
  background: var(--color-bg-secondary);
}
.fetched-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--color-border-light);
  margin-bottom: 8px;
}
.fetched-count { font-size: 12px; color: var(--color-text-secondary); }
.fetched-search { width: 180px; margin-left: auto; flex-shrink: 0; }
.fetched-list { display: flex; flex-direction: column; gap: 4px; }
.fetched-item {
  display: flex !important;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: 4px;
}
.fetched-item:hover { background: rgba(99, 102, 241, 0.08); }
.model-id { font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 12px; }

.apikey-list { display: flex; flex-direction: column; gap: 8px; width: 100%; }
.apikey-row { display: flex; align-items: center; gap: 8px; }
.apikey-input { flex: 1; }
.apikey-label { width: 120px; }
.pause-range { display: flex; align-items: center; gap: 8px; }
.pause-sep { color: var(--color-text-secondary); }
.pause-unit { font-size: 13px; color: var(--color-text-secondary); }
.apikey-manage { margin: 8px 0; padding: 12px; border: 1px solid var(--color-border-light); border-radius: 8px; background: var(--color-bg-secondary); }
.apikey-manage-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.apikey-manage-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--color-border-light); }
.apikey-manage-row:last-child { border-bottom: none; }
.apikey-manage-key { font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 12px; flex: 1; }
.apikey-manage-key.apikey-disabled { opacity: 0.45; text-decoration: line-through; }
.apikey-actions { display: flex; align-items: center; gap: 4px; margin-left: auto; }
.apikey-actions .el-button { padding: 5px 6px; }

/* 新增平台弹窗第一步：入口卡与弹窗样式见下方全局块（.vendor-picker-dialog） */

</style>

<style>
/* 平台详情弹窗：内容区限高独立滚动，避免模型多时撑出屏幕；
   内嵌的 .page 去掉整页 padding/滚动，并恢复被设置抽屉隐藏的页内标题 */
/* 平台编辑弹窗：Token 配置多时内容区限高、内部上下滚动，避免弹窗撑出屏幕 */
.platform-edit-dialog .el-dialog__body {
  max-height: calc(88vh - 130px);
  overflow-y: auto;
}
.platform-detail-dialog .el-dialog__body {
  max-height: calc(88vh - 120px);
  overflow-y: auto;
  padding-top: 8px;
}
.platform-detail-dialog .page {
  padding: 0 !important;
  min-height: 0;
  overflow: visible;
}
.platform-detail-dialog .page-header {
  justify-content: space-between !important;
}
.platform-detail-dialog .page-title {
  display: block !important;
}
/* 新增平台 · 第一步厂商选择弹窗（2027-01-02 重做：轻量入口卡 + 可搜索分类宫格） */
.vendor-picker-dialog {
  --vp-border: var(--color-border-light, var(--color-border));
  border-radius: 16px;
  overflow: hidden;
  background: var(--color-surface);
}
.vendor-picker-dialog .el-dialog__header { margin: 0; padding: 18px 20px 12px; }
.vendor-picker-dialog .el-dialog__body { padding: 0 20px 16px; }
.vp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.vp-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--color-text); letter-spacing: -.01em; line-height: 1.35; }
.vp-sub { margin: 4px 0 0; font-size: 12px; color: var(--color-text-secondary); line-height: 1.5; }
.vp-close {
  flex: none; width: 28px; height: 28px; border: 0; border-radius: 8px;
  background: transparent; color: var(--color-text-secondary);
  display: flex; align-items: center; justify-content: center; cursor: pointer;
  transition: background .15s ease, color .15s ease;
}
.vp-close:hover { background: var(--color-bg-secondary); color: var(--color-text); }
.vp-quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.vp-quick-card {
  display: flex; align-items: center; gap: 10px; padding: 10px 12px;
  border: 1px solid var(--vp-border); border-radius: 12px;
  background: var(--color-surface); color: inherit; text-align: left; cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.vp-quick-card:hover {
  border-color: color-mix(in srgb, var(--color-primary) 45%, var(--vp-border));
  background: color-mix(in srgb, var(--color-primary) 4%, var(--color-surface));
}
.vp-quick-ic {
  flex: none; width: 32px; height: 32px; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
}
.vp-quick-txt { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.vp-quick-txt b { font-size: 12.5px; font-weight: 600; color: var(--color-text); line-height: 1.3; }
.vp-quick-txt small {
  font-size: 11px; color: var(--color-text-secondary); line-height: 1.35;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.vp-quick-arrow { margin-left: auto; flex: none; color: var(--color-text-secondary); opacity: .5; transition: transform .15s ease, opacity .15s ease; }
.vp-quick-card:hover .vp-quick-arrow { opacity: 1; transform: translateX(2px); }
.vp-foot {
  display: flex; align-items: center; justify-content: center; gap: 4px;
  padding-top: 12px; font-size: 12px; color: var(--color-text-secondary);
}
.vp-link { border: 0; background: transparent; padding: 0; color: var(--color-primary); font: inherit; cursor: pointer; }
.vp-link:hover { text-decoration: underline; }

/* 新增平台 · 厂商选择弹窗：窄屏收窄，避免 920px 溢出 */
@media (max-width: 767px) {
  .vendor-picker-dialog {
    width: calc(100vw - 16px) !important;
    max-width: none !important;
    margin: 8px auto !important;
  }
  .vendor-picker-dialog .el-dialog__header { padding: 14px 14px 10px; }
  .vendor-picker-dialog .el-dialog__body { padding: 0 12px 12px; }
  .vp-quick { grid-template-columns: 1fr; }
}
@media (max-width: 767px) {
  .platform-detail-dialog {
    width: calc(100vw - 16px) !important;
    max-width: none !important;
    margin: 8px auto !important;
  }
  .platform-detail-dialog .el-dialog__header {
    margin-right: 0;
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }
  .platform-detail-dialog .el-dialog__title {
    font-size: 15px;
    font-weight: 600;
  }
  .platform-detail-dialog .el-dialog__body {
    max-height: calc(100dvh - 96px);
    overflow-x: hidden;
    padding: 10px 10px 14px;
  }
  .platform-detail-dialog .page-header {
    display: none !important;
  }
  .model-edit-dialog {
    width: calc(100vw - 16px) !important;
    max-width: none !important;
  }
  .model-edit-dialog .el-dialog__body {
    max-height: calc(100dvh - 176px);
  }
  .model-edit-dialog .el-dialog__footer > .fd-footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
    width: 100%;
  }
  .model-edit-dialog .el-dialog__footer .fd-spacer {
    display: none;
  }
  .model-edit-dialog .el-dialog__footer .el-button {
    width: 100%;
    min-height: var(--ctl-h);
    margin: 0;
  }
  .vendor-picker-dialog { width: 94% !important; }
  /* ★ P1：apikey 备注 120px 不缩、fetched-search 180px flex-shrink:0 挤占、
     平台 URL / 模型 ID 长串无断词（逐字符竖排） */
  .apikey-row { flex-wrap: wrap; }
  .apikey-label { width: auto; flex: 1 1 140px; min-width: 0; }
  .fetched-header { flex-wrap: wrap; }
  .fetched-search { width: auto; flex: 1 1 140px; margin-left: 0; min-width: 0; }
  .model-id, .platform-url { overflow-wrap: anywhere; }
}
</style>
