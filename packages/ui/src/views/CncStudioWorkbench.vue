<template>
  <div class="cnc-page" :class="`is-lead-${lead}`">
    <header class="cnc-appbar">
      <div class="cnc-project-id">
        <span class="cnc-mark" aria-hidden="true">
          <Boxes :size="18" />
        </span>
        <div class="cnc-project-copy">
          <span>数控工作室 / CNC STUDIO · PRO</span>
          <input v-model="projectTitle" aria-label="项目名称" maxlength="36" />
        </div>
        <span class="cnc-revision">rev {{ revision }}</span>
      </div>

      <nav class="cnc-workflow-tabs" aria-label="打印工作流">
        <span class="active"><Box :size="14" />{{ modelMode === 'manual' ? '精确零件' : modelMode === 'free' ? '自由建模' : '建模与参数' }}</span>
        <span><ShieldCheck :size="14" />打印检查</span>
        <span><Layers3 :size="14" />{{ modelMode === 'manual' ? '仿真分析' : '层纹预演' }}</span>
        <span><Download :size="14" />导出</span>
      </nav>

      <div class="cnc-app-actions">
        <span class="cnc-save-state"><i />{{ savedState }}</span>
        <button type="button" class="cnc-icon-button" title="导入项目 JSON" aria-label="导入项目 JSON" @click="pickProjectFile">
          <Upload :size="15" />
        </button>
        <button type="button" class="cnc-icon-button" title="恢复当前模板默认值" aria-label="恢复当前模板默认值" @click="resetTemplate">
          <RotateCcw :size="15" />
        </button>
        <button
          type="button"
          class="cnc-secondary-button"
          title="导出项目快照 JSON"
          @click="exportProjectJson"
        >
          <FileJson :size="14" />
          JSON
        </button>
        <button
          type="button"
          class="cnc-export-button"
          :disabled="!isReady"
          :title="isReady ? '导出当前摆放方向下的 ASCII STL' : '先处理打印阻断项'"
          @click="exportStl"
        >
          <Download :size="15" />
          导出 STL
        </button>
      </div>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="importProjectFile" />
    </header>

    <div class="cnc-commandbar">
      <div v-if="modelMode === 'template'" class="cnc-mobile-actions">
        <button type="button" title="模型参数" aria-label="打开模型参数" @click="leftOpen = !leftOpen">
          <PanelLeft :size="15" />
        </button>
        <button type="button" title="打印检查" aria-label="打开打印检查" @click="rightOpen = !rightOpen">
          <PanelRight :size="15" />
        </button>
      </div>

      <button type="button" class="cnc-device-button" @click="openDevicePanel">
        <Plug :size="14" />
        <span>设备与发送</span>
      </button>

      <div class="cnc-model-mode" role="group" aria-label="建模方式">
        <button
          type="button"
          :class="{ active: modelMode === 'template' }"
          :aria-pressed="modelMode === 'template'"
          @click="setModelMode('template')"
        >
          模板
        </button>
        <button
          type="button"
          :class="{ active: modelMode === 'free' }"
          :aria-pressed="modelMode === 'free'"
          @click="setModelMode('free')"
        >
          自由建模
        </button>
        <button
          type="button"
          :class="{ active: modelMode === 'manual' }"
          :aria-pressed="modelMode === 'manual'"
          @click="setModelMode('manual')"
        >
          精确零件
        </button>
      </div>

      <div class="cnc-command-summary">
        <span class="cnc-live-dot" />
        <strong>{{ modelMode === 'manual' ? '精确零件' : modelMode === 'free' ? '自由建模' : template.label }}</strong>
        <span>{{ dimsLabel }}</span>
        <span>{{ modelMode === 'manual'
          ? (manualMetrics?.geometryMode === 'mesh' ? 'STL 网格 · 打印准备' : '真实 B-Rep · 特征树重算')
          : modelMode === 'free'
            ? '点线面 · 细分修改器 · 打印链路'
            : '拖拽旋转 · 滚轮缩放' }}</span>
      </div>

      <div class="cnc-viewcontrols">
        <div v-if="modelMode === 'template'" class="cnc-segment" role="group" aria-label="预览方式">
          <button
            type="button"
            :class="{ active: previewMode === 'solid' }"
            :aria-pressed="previewMode === 'solid'"
            @click="previewMode = 'solid'"
          >
            <Box :size="13" />实体
          </button>
          <button
            type="button"
            :class="{ active: previewMode === 'layers' }"
            :aria-pressed="previewMode === 'layers'"
            @click="previewMode = 'layers'"
          >
            <Layers3 :size="13" />层次
          </button>
        </div>

        <el-dropdown trigger="click" @command="setPrinter">
          <button type="button" class="cnc-printer-select" :title="printer.description">
            <Printer :size="14" />
            <span>{{ printer.label }}</span>
            <ChevronDown :size="12" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="item in CNC_PRINTERS" :key="item.key" :command="item.key">
                <div class="cnc-printer-option">
                  <strong>{{ item.label }}</strong>
                  <span>{{ item.description }}</span>
                </div>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <div v-if="modelMode === 'free'" class="cnc-manual-host">
      <FreeModelWorkbench
        ref="freeRef"
        context="print"
        :document="freeDocument"
        @update:document="updateFreeDocument"
        @metrics="handleFreeMetrics"
        @notice="showNotice"
      />
    </div>

    <div v-else-if="modelMode === 'manual'" class="cnc-manual-host">
      <CadManualWorkbench
        ref="manualRef"
        :document="cadDocument"
        :printer="printer"
        @update:document="updateCadDocument"
        @metrics="handleCadMetrics"
        @notice="showNotice"
        @save="persist"
        @export-stl="exportStl"
        @import-project="pickProjectFile"
      />
    </div>

    <SplitPane
      v-else-if="lead === 'human'"
      class="cnc-workspace"
      storage-key="cnc-left-rail"
      :default-size="286"
      :min="200"
      :max="460"
      collapsible
      aria-label="调整参数栏与预览区宽度"
    >
      <template #first>
      <aside class="cnc-left-panel" :class="{ 'is-mobile-open': leftOpen }" aria-label="模型与打印参数">
        <div class="cnc-panel-head">
          <div>
            <strong>模型参数</strong>
            <span>参数变化立即重建网格与检查结果</span>
          </div>
          <button type="button" title="收起参数" aria-label="收起参数" @click="leftOpen = false">
            <PanelLeftClose :size="15" />
          </button>
        </div>

        <div class="cnc-left-scroll">
          <section class="cnc-param-section">
            <div class="cnc-section-title">
              <span>起始模板</span>
              <small>{{ CNC_TEMPLATES.length }} 个可编辑基型</small>
            </div>
            <div class="cnc-template-grid">
              <button
                v-for="item in CNC_TEMPLATES"
                :key="item.key"
                type="button"
                :class="{ active: params.template === item.key }"
                :title="item.description"
                @click="applyTemplate(item.key)"
              >
                <span><component :is="templateIcon(item.key)" :size="17" /></span>
                <strong>{{ item.shortLabel }}</strong>
                <small>{{ item.description }}</small>
              </button>
            </div>
          </section>

          <section class="cnc-param-section">
            <div class="cnc-section-title">
              <span>尺寸与结构</span>
              <small>{{ template.key === 'vase' ? '直径同步控制宽度与深度' : '单位 mm' }}</small>
            </div>

            <div class="cnc-field">
              <label for="cnc-width">{{ template.widthLabel }}</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-width"
                  v-model.number="params.widthMm"
                  type="range"
                  :min="CNC_PARAM_LIMITS.widthMm.min"
                  :max="CNC_PARAM_LIMITS.widthMm.max"
                  :step="CNC_PARAM_LIMITS.widthMm.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input v-model.number="params.widthMm" type="number" aria-label="宽度数值" @change="normalizeParams" />
                  <span>mm</span>
                </div>
              </div>
            </div>

            <div class="cnc-field" :class="{ 'is-disabled': params.template === 'vase' }">
              <label for="cnc-depth">{{ template.depthLabel }}</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-depth"
                  v-model.number="params.depthMm"
                  type="range"
                  :disabled="params.template === 'vase'"
                  :min="CNC_PARAM_LIMITS.depthMm.min"
                  :max="CNC_PARAM_LIMITS.depthMm.max"
                  :step="CNC_PARAM_LIMITS.depthMm.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input
                    v-model.number="params.depthMm"
                    type="number"
                    aria-label="深度数值"
                    :disabled="params.template === 'vase'"
                    @change="normalizeParams"
                  />
                  <span>mm</span>
                </div>
              </div>
            </div>

            <div class="cnc-field">
              <label for="cnc-height">高度</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-height"
                  v-model.number="params.heightMm"
                  type="range"
                  :min="CNC_PARAM_LIMITS.heightMm.min"
                  :max="CNC_PARAM_LIMITS.heightMm.max"
                  :step="CNC_PARAM_LIMITS.heightMm.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input v-model.number="params.heightMm" type="number" aria-label="高度数值" @change="normalizeParams" />
                  <span>mm</span>
                </div>
              </div>
            </div>

            <div class="cnc-field">
              <label for="cnc-wall">{{ template.wallLabel }}</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-wall"
                  v-model.number="params.wallMm"
                  type="range"
                  :min="CNC_PARAM_LIMITS.wallMm.min"
                  :max="CNC_PARAM_LIMITS.wallMm.max"
                  :step="CNC_PARAM_LIMITS.wallMm.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input v-model.number="params.wallMm" type="number" aria-label="壁厚数值" step="0.1" @change="normalizeParams" />
                  <span>mm</span>
                </div>
              </div>
            </div>
          </section>

          <section class="cnc-param-section">
            <div class="cnc-section-title">
              <span>材料与颜色</span>
              <small>耗材密度与估算流量</small>
            </div>
            <div class="cnc-material-grid" role="group" aria-label="打印材料">
              <button
                v-for="item in CNC_MATERIALS"
                :key="item.key"
                type="button"
                :class="{ active: params.material === item.key }"
                :title="item.note"
                @click="params.material = item.key"
              >
                <strong>{{ item.label }}</strong>
                <span>¥{{ item.pricePerKg }}/kg</span>
              </button>
            </div>
            <div class="cnc-color-row" role="group" aria-label="模型颜色">
              <button
                v-for="item in CNC_COLORS"
                :key="item.value"
                type="button"
                class="cnc-swatch"
                :class="{ active: params.color.toLowerCase() === item.value.toLowerCase() }"
                :title="item.label"
                :aria-label="`颜色：${item.label}`"
                :style="{ '--swatch-color': item.value }"
                @click="params.color = item.value"
              />
            </div>
          </section>

          <section class="cnc-param-section">
            <div class="cnc-section-title">
              <span>打印策略</span>
              <small>{{ printer.nozzleMm.toFixed(1) }} mm 喷嘴</small>
            </div>

            <div class="cnc-field">
              <label>摆放方向</label>
              <div class="cnc-segment is-full" role="group" aria-label="摆放方向">
                <button
                  v-for="item in ORIENTATION_OPTIONS"
                  :key="item.value"
                  type="button"
                  :class="{ active: params.orientation === item.value }"
                  :aria-pressed="params.orientation === item.value"
                  @click="params.orientation = item.value"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>

            <div class="cnc-field">
              <label for="cnc-layer">层高</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-layer"
                  v-model.number="params.layerHeightMm"
                  type="range"
                  :min="CNC_PARAM_LIMITS.layerHeightMm.min"
                  :max="CNC_PARAM_LIMITS.layerHeightMm.max"
                  :step="CNC_PARAM_LIMITS.layerHeightMm.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input v-model.number="params.layerHeightMm" type="number" aria-label="层高数值" step="0.02" @change="normalizeParams" />
                  <span>mm</span>
                </div>
              </div>
            </div>

            <div class="cnc-field">
              <label for="cnc-infill">填充率</label>
              <div class="cnc-field-control">
                <input
                  id="cnc-infill"
                  v-model.number="params.infillPercent"
                  type="range"
                  :min="CNC_PARAM_LIMITS.infillPercent.min"
                  :max="CNC_PARAM_LIMITS.infillPercent.max"
                  :step="CNC_PARAM_LIMITS.infillPercent.step"
                  @change="normalizeParams"
                />
                <div class="cnc-number-box">
                  <input v-model.number="params.infillPercent" type="number" aria-label="填充率数值" @change="normalizeParams" />
                  <span>%</span>
                </div>
              </div>
            </div>

            <div class="cnc-toggle-row">
              <button
                type="button"
                role="switch"
                :aria-checked="params.supports"
                :class="{ active: params.supports }"
                @click="params.supports = !params.supports"
              >
                <span><i /></span>
                <strong>生成支撑</strong>
                <small>托住高风险悬垂</small>
              </button>
              <button
                type="button"
                role="switch"
                :aria-checked="params.brim"
                :class="{ active: params.brim }"
                @click="params.brim = !params.brim"
              >
                <span><i /></span>
                <strong>首层裙边</strong>
                <small>增加底面附着</small>
              </button>
            </div>
          </section>
        </div>
      </aside>

      </template>
      <template #second>
      <SplitPane
        class="cnc-right-split"
        storage-key="cnc-right-rail"
        :default-size="352"
        :min="260"
        :max="520"
        reverse
        aria-label="调整检查栏宽度"
      >
      <template #first>
      <main class="cnc-stage-column">
        <section class="cnc-stage" aria-label="三维打印模型预览">
          <CncModelStage :params="params" :printer="printer" :preview-mode="previewMode" />
          <div class="cnc-stage-badge">
            <span>{{ previewMode === 'layers' ? '层纹预演 · 示意' : '三维实体 · 实时参数网格' }}</span>
            <strong>{{ template.label }}</strong>
          </div>
          <div class="cnc-stage-orientation">
            <span>{{ printer.nozzleMm.toFixed(1) }} mm 喷嘴</span>
            <strong>{{ orientationLabel(params.orientation) }}打印</strong>
          </div>
          <div class="cnc-stage-legend">
            <span><i class="is-model" />模型</span>
            <span><i class="is-plate" />成型平台</span>
            <span><i class="is-volume" />成型空间</span>
          </div>
        </section>

        <section class="cnc-metrics" aria-label="打印估算">
          <div>
            <span><Ruler :size="13" />摆放尺寸</span>
            <strong>{{ dimsLabel }}</strong>
            <small>X × Y × Z</small>
          </div>
          <div>
            <span><Layers3 :size="13" />估算层数</span>
            <strong>{{ estimate.layerCount }}</strong>
            <small>{{ params.layerHeightMm.toFixed(2) }} mm 层高</small>
          </div>
          <div>
            <span><Clock3 :size="13" />预计耗时</span>
            <strong>{{ formatCncDuration(estimate.printMinutes) }}</strong>
            <small>原型估算 · 非 G-code</small>
          </div>
          <div>
            <span><Weight :size="13" />耗材重量</span>
            <strong>{{ formatCncGrams(estimate.materialGrams) }}</strong>
            <small>{{ estimate.filamentMeters.toFixed(2) }} m · {{ params.infillPercent }}% 填充</small>
          </div>
          <div>
            <span><Coins :size="13" />材料成本</span>
            <strong>¥{{ estimate.costCny.toFixed(1) }}</strong>
            <small>{{ params.material }} · {{ materialMeta(params.material).pricePerKg }} 元/kg</small>
          </div>
        </section>
      </main>

      </template>
      <template #second>
      <aside class="cnc-right-panel" :class="{ 'is-mobile-open': rightOpen }" aria-label="打印检查与 AI 助手">
        <div class="cnc-panel-head">
          <div>
            <strong>打印前检查</strong>
            <span>{{ readinessSummary }}</span>
          </div>
          <button type="button" title="收起检查" aria-label="收起检查" @click="rightOpen = false">
            <PanelRightClose :size="15" />
          </button>
        </div>

        <section class="cnc-readiness" :class="`is-${readinessTone}`">
          <span class="cnc-readiness-icon">
            <CheckCircle2 v-if="readinessTone === 'pass'" :size="18" />
            <AlertTriangle v-else-if="readinessTone === 'warn'" :size="18" />
            <CircleX v-else :size="18" />
          </span>
          <div>
            <strong>{{ readinessTitle }}</strong>
            <span>{{ readinessSummary }}</span>
          </div>
        </section>

        <div class="cnc-check-list" aria-label="检查项">
          <div v-for="item in checks" :key="item.id" class="cnc-check-item" :class="`is-${item.status}`" :title="item.detail">
            <CheckCircle2 v-if="item.status === 'pass'" :size="14" />
            <AlertTriangle v-else-if="item.status === 'warn'" :size="14" />
            <CircleX v-else :size="14" />
            <div>
              <strong>{{ item.label }}</strong>
              <span>{{ item.detail }}</span>
            </div>
            <small>{{ item.short }}</small>
          </div>
        </div>

        <section v-if="visibleProposal" class="cnc-proposal" aria-label="参数提案">
          <header>
            <span><Sparkles :size="14" />可审阅提案</span>
            <button type="button" title="暂不接受" aria-label="暂不接受提案" @click="dismissProposal">
              <CircleX :size="14" />
            </button>
          </header>
          <strong>{{ visibleProposal.title }}</strong>
          <p>{{ visibleProposal.summary }}</p>
          <div class="cnc-proposal-changes">
            <div v-for="change in visibleProposal.changes.slice(0, 4)" :key="change.key">
              <span>{{ change.label }}</span>
              <strong>{{ change.before }} → {{ change.after }}</strong>
              <small>{{ change.reason }}</small>
            </div>
          </div>
          <footer>
            <button type="button" class="cnc-proposal-reject" @click="dismissProposal">暂不采用</button>
            <button type="button" class="cnc-proposal-accept" @click="acceptProposal">
              <CheckCircle2 :size="14" />接受变更
            </button>
          </footer>
        </section>

        <CncAssistant
          class="cnc-assistant-embedded"
          compact
          :params="params"
          :printer="printer"
          :checks="checks"
          :estimate="estimate"
        />
      </aside>
      </template>
      </SplitPane>
      </template>
    </SplitPane>

    <div v-else class="cnc-ai-workspace">
      <CncAssistant
        main
        :params="params"
        :printer="printer"
        :checks="checks"
        :estimate="estimate"
      />
      <aside class="cnc-ai-context" aria-label="当前模型上下文">
        <header>
          <div>
            <span>当前打印上下文</span>
            <strong>{{ template.label }} · rev {{ revision }}</strong>
          </div>
          <button type="button" title="恢复模板默认值" aria-label="恢复模板默认值" @click="resetTemplate">
            <RotateCcw :size="14" />
          </button>
        </header>
        <div class="cnc-ai-preview">
          <CncModelStage :params="params" :printer="printer" :preview-mode="previewMode" />
        </div>
        <div class="cnc-ai-facts">
          <div><span>摆放尺寸</span><strong>{{ dimsLabel }}</strong></div>
          <div><span>打印机</span><strong>{{ printer.label }}</strong></div>
          <div><span>材料 / 层高</span><strong>{{ params.material }} · {{ params.layerHeightMm.toFixed(2) }} mm</strong></div>
          <div><span>预计耗时</span><strong>{{ formatCncDuration(estimate.printMinutes) }}</strong></div>
          <div><span>耗材重量</span><strong>{{ formatCncGrams(estimate.materialGrams) }}</strong></div>
          <div><span>风险分</span><strong>{{ riskScore }} / {{ riskScore >= 10 ? '需修复' : riskScore > 0 ? '需复核' : '通过' }}</strong></div>
        </div>
        <div class="cnc-ai-checks">
          <div v-for="item in checks" :key="item.id" :class="`is-${item.status}`">
            <component
              :is="item.status === 'pass' ? CheckCircle2 : item.status === 'warn' ? AlertTriangle : CircleX"
              :size="14"
            />
            <span>{{ item.label }}</span>
            <strong>{{ item.short }}</strong>
          </div>
        </div>
      </aside>
    </div>

    <transition name="cnc-notice">
      <div v-if="notice" class="cnc-notice" role="status">{{ notice }}</div>
    </transition>
    <CncDevicePanel
      v-if="devicePanelOpen"
      :model-name="modelMode === 'manual' ? '精确零件' : modelMode === 'free' ? freeDocument.name : template.label"
      :stl-base64="panelStlBase64"
      @close="closeDevicePanel"
      @notice="showNotice"
    />
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  AlertTriangle,
  Blocks,
  Box,
  Boxes,
  CheckCircle2,
  ChevronDown,
  CircleX,
  Clock3,
  Coins,
  Download,
  FileJson,
  Layers3,
  Package,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Plug,
  Printer,
  RotateCcw,
  Ruler,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  Weight,
} from 'lucide-vue-next';
import SplitPane from '../components/common/SplitPane.vue';
import CncAssistant from '../components/cnc-studio/CncAssistant.vue';
import CncDevicePanel from '../components/cnc-studio/CncDevicePanel.vue';
import CncModelStage from '../components/cnc-studio/CncModelStage.vue';
import CadManualWorkbench from '../components/cnc-studio/cad/CadManualWorkbench.vue';
import FreeModelWorkbench from '../components/free-modeling/FreeModelWorkbench.vue';
import {
  createDefaultCadDocument,
  parseCadDocument,
  type CadDocument,
} from '../components/cnc-studio/cad/cadDocument';
import type { CadMeshPayload } from '../components/cnc-studio/cad/cadEvaluator';
import {
  createFreeModelDocument,
  normalizeFreeModelDocument,
  type FreeModelDocument,
} from '../components/free-modeling/freeModelDocument';
import {
  buildCncGeometry,
  serializeCncAsciiStl,
} from '../components/cnc-studio/cncStudioGeometry';
import {
  CNC_COLORS,
  CNC_DEFAULT_PRINTER_KEY,
  CNC_MATERIALS,
  CNC_PARAM_LIMITS,
  CNC_PRINTERS,
  CNC_TEMPLATES,
  cncParamsSignature,
  createCncProjectSnapshot,
  createCncProposal,
  defaultCncParams,
  estimateCncPrint,
  formatCncDuration,
  formatCncGrams,
  materialMeta,
  normalizeCncParams,
  orientationLabel,
  parseCncProjectSnapshot,
  placedDimensionsMm,
  printerPreset,
  templateMeta,
  validateCncPrint,
  type CncOrientation,
  type CncParams,
  type CncCheck,
  type CncPreviewMode,
  type CncProposal,
  type CncTemplateKey,
} from '../components/cnc-studio/cncStudioModel';
import { leadOf, type LeadMode } from '../stores/mode';

interface StoredCncWorkspace {
  title?: string;
  revision?: number;
  printerKey?: string;
  params?: Partial<CncParams>;
  modelMode?: 'template' | 'manual' | 'free';
  cad?: CadDocument;
  freeModel?: FreeModelDocument;
}

interface CadManualWorkbenchHandle {
  exportStl: (binary?: boolean) => Promise<Uint8Array>;
  exportStepBytes: () => Promise<Uint8Array>;
  resetDocument: () => void;
  replaceDocument: (document: CadDocument) => void;
  rebuild: () => Promise<void>;
}

interface FreeModelWorkbenchHandle {
  exportStl: (binary?: boolean) => Promise<Uint8Array>;
  resetDocument: () => void;
  replaceDocument: (document: FreeModelDocument) => void;
  fit: () => void;
}

const STORAGE_KEY = 'yz.cnc-studio.workspace.v1';
const MODELING_HANDOFF_KEY = 'yz.cnc-studio.free-handoff.v1';
const ORIENTATION_OPTIONS: ReadonlyArray<{ value: CncOrientation; label: string }> = [
  { value: 'upright', label: '直立' },
  { value: 'flat', label: '平放' },
  { value: 'side', label: '侧放' },
];

const lead = computed<LeadMode>(() => leadOf('cnc-studio'));
const params = ref<CncParams>(defaultCncParams('organizer'));
const modelMode = ref<'template' | 'manual' | 'free'>('template');
const cadDocument = ref<CadDocument>(createDefaultCadDocument());
const freeDocument = ref<FreeModelDocument>(createFreeModelDocument('print'));
const manualMetrics = ref<CadMeshPayload | null>(null);
const freeMetrics = ref<{
  vertices: number;
  faces: number;
  triangles: number;
  sizeMm: [number, number, number];
} | null>(null);
const manualReady = ref(false);
const freeReady = ref(false);
const manualRef = ref<CadManualWorkbenchHandle | null>(null);
const freeRef = ref<FreeModelWorkbenchHandle | null>(null);
const printerKey = ref(CNC_DEFAULT_PRINTER_KEY);
const projectTitle = ref('桌面收纳盒 · 打印方案');
const revision = ref(1);
const previewMode = ref<CncPreviewMode>('solid');
const savedState = ref('本地已保存');
const leftOpen = ref(false);
const rightOpen = ref(false);
const notice = ref('');
const devicePanelOpen = ref(false);
const panelStlBase64 = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const dismissedSignature = ref('');
const hydrating = ref(true);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

const printer = computed(() => printerPreset(printerKey.value));
const template = computed(() => templateMeta(params.value.template));
const estimate = computed(() => estimateCncPrint(params.value, printer.value));
const freeChecks = computed<CncCheck[]>(() => {
  const metrics = freeMetrics.value;
  if (!metrics) {
    return [{
      id: 'free-geometry',
      label: '自由建模几何',
      status: 'error',
      short: '等待模型',
      detail: '当前自由建模场景还没有可求值网格',
    }];
  }
  const build = [printer.value.buildXMm, printer.value.buildYMm, printer.value.buildZMm];
  const fits = metrics.sizeMm.every((size, index) => size <= build[index]);
  return [
    {
      id: 'free-geometry',
      label: '自由建模几何',
      status: metrics.triangles > 0 ? 'pass' : 'error',
      short: `${metrics.triangles.toLocaleString()} 三角面`,
      detail: metrics.triangles > 0
        ? `当前场景求值得到 ${metrics.vertices.toLocaleString()} 顶点、${metrics.faces.toLocaleString()} 面`
        : '场景中没有可导出的三角面',
    },
    {
      id: 'free-fit',
      label: '打印空间',
      status: fits ? 'pass' : 'error',
      short: fits ? '尺寸可放入' : '超出打印空间',
      detail: fits
        ? `模型包围盒 ${metrics.sizeMm.map((value) => Math.round(value)).join(' × ')} mm，可放入 ${printer.value.label}`
        : `模型包围盒 ${metrics.sizeMm.map((value) => Math.round(value)).join(' × ')} mm，超出 ${printer.value.label} 成型空间`,
    },
    {
      id: 'free-wall',
      label: '壁厚与闭合',
      status: 'warn',
      short: '需切片器复核',
      detail: '自由建模可生成开放边和薄片，本视口不把面数统计冒充实体闭合或壁厚验证；导出后必须在切片器检查。',
    },
    {
      id: 'free-overhang',
      label: '悬垂与支撑',
      status: 'warn',
      short: '导出后检查',
      detail: '当前不按自由网格逐面计算悬垂；请在切片器中复核摆放方向、桥接和支撑接触面。',
    },
  ];
});
const checks = computed<CncCheck[]>(() => (
  modelMode.value === 'free'
    ? freeChecks.value
    : validateCncPrint(params.value, printer.value)
));
const errors = computed(() => checks.value.filter((item) => item.status === 'error'));
const warnings = computed(() => checks.value.filter((item) => item.status === 'warn'));
const isReady = computed(() => (
  modelMode.value === 'manual'
    ? manualReady.value
    : modelMode.value === 'free'
      ? freeReady.value && errors.value.length === 0
      : errors.value.length === 0
));
const riskScore = computed(() => checks.value.reduce(
  (sum, item) => sum + (item.status === 'error' ? 10 : item.status === 'warn' ? 3 : 0),
  0,
));
const dims = computed(() => (
  modelMode.value === 'manual' && manualMetrics.value
    ? manualMetrics.value.sizeMm.map((value) => Math.round(value))
    : modelMode.value === 'free' && freeMetrics.value
      ? freeMetrics.value.sizeMm.map((value) => Math.round(value))
      : placedDimensionsMm(params.value).map((value) => Math.round(value))
));
const dimsLabel = computed(() => `${dims.value[0]} × ${dims.value[1]} × ${dims.value[2]} mm`);
const readinessTone = computed(() => errors.value.length ? 'error' : warnings.value.length ? 'warn' : 'pass');
const readinessTitle = computed(() => {
  if (errors.value.length) return '先处理阻断项';
  if (warnings.value.length) return '可导出，仍需复核';
  return '可进入切片器';
});
const readinessSummary = computed(() => {
  if (errors.value.length) return `${errors.value.length} 个阻断项 · ${warnings.value.length} 个提醒`;
  if (warnings.value.length) return `${warnings.value.length} 个提醒 · STL 可导出`;
  return '原型检查全部通过 · STL 可导出';
});
const proposal = computed<CncProposal | null>(() => (
  modelMode.value === 'template' ? createCncProposal(params.value, printer.value) : null
));
const proposalSignature = computed(() => cncParamsSignature(params.value, printerKey.value));
const visibleProposal = computed(() => {
  if (!proposal.value || dismissedSignature.value === proposalSignature.value) return null;
  return proposal.value;
});

function templateIcon(key: CncTemplateKey) {
  if (key === 'vase') return Boxes;
  if (key === 'organizer') return Package;
  if (key === 'phone-stand') return Smartphone;
  return Blocks;
}

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 2600);
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      title: projectTitle.value,
      revision: revision.value,
      printerKey: printerKey.value,
      params: params.value,
      modelMode: modelMode.value,
      cad: cadDocument.value,
      freeModel: freeDocument.value,
    } satisfies StoredCncWorkspace));
    savedState.value = '本地已保存';
  } catch {
    savedState.value = '保存失败';
  }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as StoredCncWorkspace;
    if (saved && typeof saved === 'object') {
      params.value = normalizeCncParams(saved.params);
      printerKey.value = printerPreset(String(saved.printerKey || '')).key;
      projectTitle.value = typeof saved.title === 'string' && saved.title.trim()
        ? saved.title.trim()
        : `${templateMeta(params.value.template).label} · 打印方案`;
      revision.value = Math.max(1, Math.round(Number(saved.revision) || 1));
      const restoredFree = normalizeFreeModelDocument(saved.freeModel);
      modelMode.value = saved.modelMode === 'free' && restoredFree
        ? 'free'
        : saved.modelMode === 'manual' && parseCadDocument(saved.cad)
          ? 'manual'
          : 'template';
      if (restoredFree) freeDocument.value = restoredFree;
      const restoredCad = parseCadDocument(saved.cad);
      if (restoredCad) cadDocument.value = restoredCad;
      manualReady.value = false;
      freeReady.value = false;
    }
  } catch {
    showNotice('本地项目数据损坏，已恢复默认模板');
  }
}

function normalizeParams(): void {
  params.value = normalizeCncParams(params.value);
  if (params.value.template === 'vase') params.value.depthMm = params.value.widthMm;
}

function applyTemplate(key: CncTemplateKey): void {
  modelMode.value = 'template';
  const next = defaultCncParams(key);
  if (key === template.value.key && params.value.material) next.material = params.value.material;
  params.value = next;
  projectTitle.value = `${templateMeta(key).label} · 打印方案`;
  showNotice(`已切换到「${templateMeta(key).label}」模板`);
}

function resetTemplate(): void {
  if (modelMode.value === 'free') {
    freeRef.value?.resetDocument();
    showNotice('已恢复自由建模打印模板');
    return;
  }
  if (modelMode.value === 'manual') {
    manualRef.value?.resetDocument();
    showNotice('已恢复精确零件默认特征');
    return;
  }
  params.value = defaultCncParams(params.value.template);
  showNotice('已恢复当前模板默认参数');
}

function setModelMode(next: 'template' | 'manual' | 'free'): void {
  if (modelMode.value === next) return;
  modelMode.value = next;
  if (next === 'manual') {
    manualReady.value = false;
    if (!projectTitle.value.trim() || projectTitle.value.includes('打印方案')) {
      projectTitle.value = '手动零件 · 建模方案';
    }
    showNotice('已进入精确零件；使用真实 B-Rep 特征重建');
  } else if (next === 'free') {
    freeReady.value = Boolean(freeMetrics.value?.triangles);
    if (!freeDocument.value.objects.length) {
      freeDocument.value = createFreeModelDocument('print');
    }
    if (!projectTitle.value.trim() || projectTitle.value.includes('打印方案')) {
      projectTitle.value = '自由建模 · 打印方案';
    }
    showNotice('已进入自由建模；点线面与修改器结果直接进入打印检查');
  } else {
    showNotice(`已返回「${template.value.label}」参数模板`);
  }
}

function updateCadDocument(next: CadDocument): void {
  cadDocument.value = next;
  manualReady.value = false;
}

function handleCadMetrics(payload: CadMeshPayload | null): void {
  if (payload) manualMetrics.value = payload;
  manualReady.value = Boolean(payload);
}

function updateFreeDocument(next: FreeModelDocument): void {
  freeDocument.value = next;
  freeReady.value = false;
}

function handleFreeMetrics(payload: {
  vertices: number;
  faces: number;
  triangles: number;
  sizeMm: [number, number, number];
}): void {
  freeMetrics.value = payload;
  freeReady.value = payload.triangles > 0;
}

function setPrinter(key: string): void {
  printerKey.value = printerPreset(String(key)).key;
  showNotice(`已切换到 ${printer.value.label}`);
}

function dismissProposal(): void {
  dismissedSignature.value = proposalSignature.value;
}

function acceptProposal(): void {
  const active = visibleProposal.value;
  if (!active) return;
  params.value = normalizeCncParams(active.nextParams);
  showNotice(`已接受 ${active.changes.length} 项参数变更，写入 rev ${revision.value + 1}`);
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  downloadBlob(filename, blob);
}

function downloadBytes(filename: string, bytes: Uint8Array, mime: string): void {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  downloadBlob(filename, new Blob([buffer], { type: mime }));
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function safeFileName(): string {
  return (projectTitle.value || template.value.label)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 40) || 'cnc-project';
}

async function exportStl(): Promise<void> {
  if (!isReady.value) {
    showNotice(modelMode.value === 'manual'
      ? '当前手动零件尚未完成 B-Rep 重建，先处理特征错误'
      : modelMode.value === 'free'
        ? '当前自由建模场景没有可导出的几何，或模型超出打印空间'
      : `仍有 ${errors.value.length} 个阻断项，先修复后再导出 STL`);
    return;
  }
  if (modelMode.value === 'free') {
    try {
      const bytes = await freeRef.value?.exportStl(false);
      if (!bytes?.byteLength) throw new Error('自由建模视口没有返回 STL');
      downloadBytes(`${safeFileName()}.stl`, bytes, 'model/stl');
      showNotice('已从自由建模场景导出 STL；壁厚与悬垂仍需切片器确认');
    } catch (error) {
      showNotice(`STL 导出失败：${(error as Error).message}`);
    }
    return;
  }
  if (modelMode.value === 'manual') {
    try {
      const bytes = await manualRef.value?.exportStl(false);
      if (!bytes?.byteLength) throw new Error('CAD 内核没有返回 STL');
      downloadBytes(`${safeFileName()}.stl`, bytes, 'model/stl');
      showNotice('已从当前 B-Rep 特征导出 ASCII STL');
    } catch (error) {
      showNotice(`STL 导出失败：${(error as Error).message}`);
    }
    return;
  }
  const geometry = buildCncGeometry(params.value);
  try {
    const stl = serializeCncAsciiStl(geometry, safeFileName());
    downloadText(`${safeFileName()}.stl`, stl, 'model/stl');
    showNotice('已导出当前摆放方向下的 ASCII STL');
  } finally {
    geometry.dispose();
  }
}

async function openDevicePanel(): Promise<void> {
  panelStlBase64.value = '';
  if (modelMode.value === 'free' && isReady.value) {
    try {
      const bytes = await freeRef.value?.exportStl(true);
      if (bytes?.byteLength) panelStlBase64.value = bytesToBase64(bytes);
    } catch (error) {
      showNotice(`生成设备用 STL 失败：${(error as Error).message}`);
    }
  } else if (modelMode.value === 'manual' && isReady.value) {
    try {
      const bytes = await manualRef.value?.exportStl(true);
      if (bytes?.byteLength) panelStlBase64.value = bytesToBase64(bytes);
    } catch (error) {
      showNotice(`生成设备用 STL 失败：${(error as Error).message}`);
    }
  } else if (isReady.value) {
    const geometry = buildCncGeometry(params.value);
    try {
      panelStlBase64.value = btoa(serializeCncAsciiStl(geometry, safeFileName()));
    } finally {
      geometry.dispose();
    }
  }
  devicePanelOpen.value = true;
}

function closeDevicePanel(): void {
  devicePanelOpen.value = false;
  panelStlBase64.value = '';
}

function exportProjectJson(): void {
  const snapshot = createCncProjectSnapshot(
    projectTitle.value,
    revision.value,
    printerKey.value,
    params.value,
    modelMode.value === 'manual' ? cadDocument.value : null,
    modelMode.value === 'free' ? freeDocument.value : null,
  );
  downloadText(`${safeFileName()}.yzcnc.json`, JSON.stringify(snapshot, null, 2), 'application/json');
  showNotice('已导出数控工作室项目 JSON');
}

function pickProjectFile(): void {
  fileInput.value?.click();
}

async function importProjectFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const parsed = parseCncProjectSnapshot(JSON.parse(await file.text()));
    if (!parsed) throw new Error('不是有效的数控工作室项目快照');
    params.value = parsed.params;
    printerKey.value = parsed.printerKey;
    projectTitle.value = parsed.title;
    revision.value = parsed.revision;
    if (parsed.modelMode === 'free' && parsed.freeModel) {
      freeDocument.value = parsed.freeModel;
      modelMode.value = 'free';
      freeReady.value = false;
      await nextTick();
      freeRef.value?.replaceDocument(parsed.freeModel);
    } else if (parsed.modelMode === 'manual' && parsed.cad) {
      cadDocument.value = parsed.cad;
      modelMode.value = 'manual';
      manualReady.value = false;
      await nextTick();
      manualRef.value?.replaceDocument(parsed.cad);
    } else {
      modelMode.value = 'template';
    }
    showNotice(`已导入 ${parsed.title}`);
  } catch (error) {
    showNotice(`导入失败：${(error as Error).message}`);
  }
}

watch(
  () => [
    params.value,
    printerKey.value,
    projectTitle.value,
    modelMode.value,
    cadDocument.value,
    freeDocument.value,
  ] as const,
  () => {
    if (hydrating.value) return;
    revision.value += 1;
    savedState.value = '保存中…';
    dismissedSignature.value = '';
    persist();
  },
  { deep: true },
);

watch(
  () => params.value.widthMm,
  (width) => {
    if (params.value.template === 'vase' && params.value.depthMm !== width) {
      params.value.depthMm = width;
    }
  },
);

function restoreModelingHandoff(): 'free' | 'cad' | null {
  try {
    const raw = localStorage.getItem(MODELING_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { domain?: string; title?: string; document?: unknown; cad?: unknown };
    if (parsed.domain === 'cad' || parsed.cad) {
      const cad = parseCadDocument(parsed.cad);
      if (!cad) return null;
      cadDocument.value = cad;
      modelMode.value = 'manual';
      projectTitle.value = parsed.title?.trim() || '工程零件 · 打印方案';
      localStorage.removeItem(MODELING_HANDOFF_KEY);
      return 'cad';
    }
    const document = normalizeFreeModelDocument(parsed.document);
    if (!document) return null;
    freeDocument.value = document;
    modelMode.value = 'free';
    projectTitle.value = parsed.title?.trim() || document.name || '自由建模 · 打印方案';
    localStorage.removeItem(MODELING_HANDOFF_KEY);
    return 'free';
  } catch {
    return null;
  }
}

function locationQueryValue(name: string): string {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash || '';
  const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  return new URLSearchParams(hashQuery || window.location.search).get(name) || '';
}

onMounted(async () => {
  restore();
  const handoff = locationQueryValue('from') === 'modeling-studio' ? restoreModelingHandoff() : null;
  await nextTick();
  if (handoff === 'free') {
    freeRef.value?.replaceDocument(freeDocument.value);
    showNotice('已接收建模工作室模型，可直接检查尺寸并导出 STL');
  } else if (handoff === 'cad') {
    manualRef.value?.replaceDocument(cadDocument.value);
    showNotice('已接收获模工作室工程零件，可继续特征修改、打印检查与导出');
  }
  hydrating.value = false;
});

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
});
</script>

<style scoped>
.cnc-page {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.cnc-appbar {
  flex: none;
  min-height: 54px;
  display: grid;
  grid-template-columns: minmax(260px, 1fr) auto minmax(300px, 1fr);
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.cnc-project-id {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.cnc-mark {
  width: 35px;
  height: 35px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background:
    linear-gradient(135deg, var(--color-primary-soft), color-mix(in srgb, var(--color-surface) 70%, #e4b34d 30%));
}

.cnc-project-copy {
  min-width: 0;
  flex: 1;
}

.cnc-project-copy span {
  display: block;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-project-copy input {
  width: min(260px, 100%);
  display: block;
  margin-top: 1px;
  padding: 0;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: 650;
}

.cnc-project-copy input:focus {
  box-shadow: 0 1px 0 var(--color-primary);
}

.cnc-revision {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.cnc-workflow-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cnc-workflow-tabs span {
  min-height: 29px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border-bottom: 2px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}

.cnc-workflow-tabs span.active {
  color: var(--color-primary);
  border-bottom-color: var(--color-primary);
  background: var(--color-surface);
}

.cnc-app-actions,
.cnc-viewcontrols,
.cnc-command-summary,
.cnc-mobile-actions {
  display: flex;
  align-items: center;
}

.cnc-app-actions {
  justify-content: flex-end;
  gap: 5px;
}

.cnc-save-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 3px;
  color: var(--color-text-secondary);
  font-size: 10px;
  white-space: nowrap;
}

.cnc-save-state i,
.cnc-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.cnc-icon-button,
.cnc-secondary-button,
.cnc-export-button,
.cnc-device-button,
.cnc-mobile-actions button,
.cnc-printer-select {
  min-height: 31px;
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

.cnc-icon-button {
  width: 31px;
  padding: 0;
}

.cnc-secondary-button,
.cnc-export-button,
.cnc-device-button {
  padding: 0 10px;
  font-size: var(--font-size-xs);
}

.cnc-device-button {
  min-width: 94px;
  flex: none;
  font-size: 10px;
}

.cnc-model-mode {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cnc-model-mode button {
  min-height: 27px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.cnc-model-mode button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.cnc-icon-button:hover,
.cnc-icon-button:focus-visible,
.cnc-secondary-button:hover,
.cnc-secondary-button:focus-visible,
.cnc-device-button:hover,
.cnc-device-button:focus-visible,
.cnc-printer-select:hover,
.cnc-printer-select:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.cnc-export-button {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
  font-weight: 600;
}

.cnc-export-button:hover:not(:disabled),
.cnc-export-button:focus-visible:not(:disabled) {
  border-color: var(--color-primary-dark);
  background: var(--color-primary-dark);
  outline: none;
}

.cnc-export-button:disabled {
  cursor: not-allowed;
  opacity: 0.46;
}

.cnc-commandbar {
  flex: none;
  min-height: 46px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.cnc-mobile-actions {
  display: none;
  gap: 4px;
}

.cnc-mobile-actions button {
  width: 31px;
  padding: 0;
}

.cnc-command-summary {
  min-width: 0;
  gap: 7px;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.cnc-command-summary strong {
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cnc-command-summary span:last-child {
  color: var(--color-text-tertiary);
}

.cnc-viewcontrols {
  margin-left: auto;
  gap: 7px;
}

.cnc-segment {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cnc-segment button {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.cnc-segment button:hover,
.cnc-segment button:focus-visible {
  color: var(--color-text);
  outline: none;
}

.cnc-segment button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.cnc-segment.is-full {
  width: 100%;
}

.cnc-segment.is-full button {
  flex: 1;
}

.cnc-printer-select {
  padding: 0 9px;
  font-size: 10px;
}

.cnc-printer-option {
  display: grid;
  gap: 2px;
  padding: 2px 0;
}

.cnc-printer-option strong {
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cnc-printer-option span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.cnc-workspace,
.cnc-ai-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.cnc-right-split { flex: 1 1 auto; min-height: 0; display: flex; }

.cnc-manual-host {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.cnc-left-panel,
.cnc-right-panel,
.cnc-ai-context {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.cnc-left-panel {
  border-right: 1px solid var(--color-border);
}

.cnc-right-panel,
.cnc-ai-context {
  border-left: 1px solid var(--color-border);
}

.cnc-panel-head,
.cnc-ai-context > header {
  flex: none;
  min-height: 46px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.cnc-panel-head strong,
.cnc-panel-head span,
.cnc-ai-context > header span,
.cnc-ai-context > header strong {
  display: block;
}

.cnc-panel-head strong,
.cnc-ai-context > header strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.cnc-panel-head span,
.cnc-ai-context > header span {
  margin-top: 1px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cnc-panel-head > button,
.cnc-ai-context > header button {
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

.cnc-panel-head > button:hover,
.cnc-panel-head > button:focus-visible,
.cnc-ai-context > header button:hover,
.cnc-ai-context > header button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-border);
  outline: none;
}

.cnc-left-scroll {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: none;
}

.cnc-left-scroll::-webkit-scrollbar {
  display: none;
}

.cnc-param-section {
  padding: var(--space-3);
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 78%, transparent);
}

.cnc-section-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: 10px;
}

.cnc-section-title span {
  color: var(--color-text);
  font-size: var(--font-size-xs);
  font-weight: 650;
}

.cnc-section-title small {
  color: var(--color-text-tertiary);
  font-size: 9px;
  text-align: right;
}

.cnc-template-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.cnc-template-grid button {
  min-width: 0;
  min-height: 76px;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-content: center;
  gap: 2px 7px;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.cnc-template-grid button > span {
  grid-row: 1 / 3;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.cnc-template-grid button strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-template-grid button small {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.35;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.cnc-template-grid button:hover,
.cnc-template-grid button:focus-visible {
  border-color: var(--color-primary-ring);
  outline: none;
}

.cnc-template-grid button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: inset 2px 0 0 var(--color-primary);
}

.cnc-field {
  display: grid;
  gap: 5px;
  margin-top: 11px;
}

.cnc-field.is-disabled {
  opacity: 0.55;
}

.cnc-field > label {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.cnc-field-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 82px;
  align-items: center;
  gap: 8px;
}

.cnc-field-control input[type="range"] {
  width: 100%;
  height: 4px;
  accent-color: var(--color-primary);
  cursor: pointer;
}

.cnc-number-box {
  min-height: 30px;
  display: flex;
  align-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.cnc-number-box:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}

.cnc-number-box input {
  min-width: 0;
  width: 100%;
  padding: 0 2px 0 7px;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font-family: var(--font-mono);
  font-size: 10px;
  text-align: right;
}

.cnc-number-box span {
  padding-right: 6px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cnc-material-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.cnc-material-grid button {
  min-width: 0;
  min-height: var(--ctl-h);
  display: grid;
  align-content: center;
  gap: 2px;
  padding: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  cursor: pointer;
}

.cnc-material-grid button strong {
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 10px;
}

.cnc-material-grid button span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cnc-material-grid button:hover,
.cnc-material-grid button:focus-visible {
  border-color: var(--color-primary-ring);
  outline: none;
}

.cnc-material-grid button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.cnc-material-grid button.active strong {
  color: var(--color-primary);
}

.cnc-color-row {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 10px;
}

.cnc-swatch {
  position: relative;
  width: 26px;
  height: 26px;
  flex: 1;
  max-width: 34px;
  border: 2px solid var(--color-surface);
  border-radius: 50%;
  background: var(--swatch-color);
  box-shadow: 0 0 0 1px var(--color-border);
  cursor: pointer;
}

.cnc-swatch:hover,
.cnc-swatch:focus-visible {
  transform: translateY(-1px);
  outline: none;
}

.cnc-swatch.active {
  box-shadow: 0 0 0 2px var(--color-primary);
}

.cnc-toggle-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 12px;
}

.cnc-toggle-row button {
  min-width: 0;
  min-height: 56px;
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-items: center;
  gap: 1px 6px;
  padding: 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.cnc-toggle-row button > span {
  grid-row: 1 / 3;
  width: 28px;
  height: 16px;
  padding: 2px;
  border-radius: 999px;
  background: var(--color-border);
}

.cnc-toggle-row button > span i {
  width: 12px;
  height: 12px;
  display: block;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
  transition: transform 140ms ease;
}

.cnc-toggle-row button strong {
  color: var(--color-text);
  font-size: 10px;
}

.cnc-toggle-row button small {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-toggle-row button.active {
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.cnc-toggle-row button.active > span {
  background: var(--color-primary);
}

.cnc-toggle-row button.active > span i {
  transform: translateX(12px);
}

.cnc-stage-column {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(250px, 1fr) auto;
  gap: var(--space-2);
  padding: var(--space-2);
  overflow: hidden;
}

.cnc-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.cnc-stage > :first-child {
  position: absolute;
  inset: 0;
}

.cnc-stage-badge,
.cnc-stage-orientation,
.cnc-stage-legend {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border: 1px solid color-mix(in srgb, var(--color-border) 72%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 86%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(10px);
}

.cnc-stage-badge {
  top: var(--space-3);
  left: var(--space-3);
}

.cnc-stage-badge span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cnc-stage-badge strong {
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cnc-stage-orientation {
  top: var(--space-3);
  right: var(--space-3);
}

.cnc-stage-orientation span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.cnc-stage-orientation strong {
  color: var(--color-primary);
  font-size: 10px;
}

.cnc-stage-legend {
  left: var(--space-3);
  bottom: var(--space-3);
  gap: 10px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cnc-stage-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.cnc-stage-legend i {
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

.cnc-stage-legend .is-model { background: #2f9b82; }
.cnc-stage-legend .is-plate { background: #273038; }
.cnc-stage-legend .is-volume {
  border: 1px solid #88a3b5;
  background: transparent;
}

.cnc-metrics {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.cnc-metrics > div {
  min-width: 0;
  min-height: 70px;
  display: grid;
  align-content: center;
  gap: 2px;
  padding: 9px 11px;
  border-right: 1px solid var(--color-border);
}

.cnc-metrics > div:last-child {
  border-right: 0;
}

.cnc-metrics span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cnc-metrics strong {
  overflow: hidden;
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-metrics small {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-right-panel {
  display: flex;
  flex-direction: column;
}

.cnc-readiness {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
}

.cnc-readiness-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
}

.cnc-readiness strong,
.cnc-readiness span {
  display: block;
}

.cnc-readiness strong {
  font-size: var(--font-size-sm);
}

.cnc-readiness span {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cnc-readiness.is-pass .cnc-readiness-icon {
  color: var(--color-success);
  background: color-mix(in srgb, var(--color-success) 13%, transparent);
}

.cnc-readiness.is-warn .cnc-readiness-icon {
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 14%, transparent);
}

.cnc-readiness.is-error .cnc-readiness-icon {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 13%, transparent);
}

.cnc-check-list {
  flex: 0 1 142px;
  min-height: 44px;
  max-height: 142px;
  overflow-y: auto;
  padding: 5px var(--space-2);
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.cnc-check-list::-webkit-scrollbar {
  width: 4px;
}

.cnc-check-list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--color-border);
}

.cnc-check-item {
  display: grid;
  grid-template-columns: 17px minmax(0, 1fr) auto;
  align-items: start;
  gap: 6px;
  padding: 7px 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
}

.cnc-check-item:last-child {
  border-bottom: 0;
}

.cnc-check-item > svg {
  margin-top: 1px;
}

.cnc-check-item.is-pass > svg { color: var(--color-success); }
.cnc-check-item.is-warn > svg { color: var(--color-warning); }
.cnc-check-item.is-error > svg { color: var(--color-danger); }

.cnc-check-item strong,
.cnc-check-item span {
  display: block;
}

.cnc-check-item strong {
  color: var(--color-text);
  font-size: 10px;
}

.cnc-check-item span {
  display: -webkit-box;
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.cnc-check-item small {
  max-width: 88px;
  padding: 2px 5px;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 8px;
  line-height: 1.3;
  text-align: right;
}

.cnc-check-item.is-warn small { color: var(--color-warning); }
.cnc-check-item.is-error small { color: var(--color-danger); }

.cnc-proposal {
  flex: 0 0 auto;
  max-height: 176px;
  margin: 0 var(--space-2) var(--space-2);
  padding: 10px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
  border: 1px solid color-mix(in srgb, var(--color-primary) 34%, var(--color-border));
  border-radius: var(--radius-sm);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 76%, var(--color-surface) 24%), var(--color-surface));
}

.cnc-proposal::-webkit-scrollbar {
  width: 4px;
}

.cnc-proposal::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--color-border);
}

.cnc-proposal > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 7px;
}

.cnc-proposal > header span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-primary);
  font-size: 9px;
  font-weight: 650;
}

.cnc-proposal > header button {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.cnc-proposal > strong {
  display: block;
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cnc-proposal > p {
  margin: 4px 0 8px;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.cnc-proposal-changes {
  display: grid;
  gap: 5px;
}

.cnc-proposal-changes > div {
  display: grid;
  grid-template-columns: 54px minmax(0, 1fr);
  gap: 2px 6px;
  padding: 6px;
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--color-surface) 76%, transparent);
}

.cnc-proposal-changes span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cnc-proposal-changes strong {
  overflow: hidden;
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-proposal-changes small {
  grid-column: 1 / 3;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.35;
}

.cnc-proposal > footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 9px;
}

.cnc-proposal > footer button {
  min-height: 29px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  border-radius: var(--radius-xs);
  font-size: 9px;
  cursor: pointer;
}

.cnc-proposal-reject {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.cnc-proposal-accept {
  border: 1px solid var(--color-primary);
  color: #fff;
  background: var(--color-primary);
}

.cnc-assistant-embedded {
  flex: 1 1 390px;
  min-height: 320px;
  border-top: 1px solid var(--color-border);
}

.cnc-ai-context > header > div {
  min-width: 0;
}

.cnc-ai-preview {
  position: relative;
  flex: none;
  height: 280px;
  margin: var(--space-2);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.cnc-ai-preview > :first-child {
  position: absolute;
  inset: 0;
}

.cnc-ai-facts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  margin: 0 var(--space-2);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-border);
}

.cnc-ai-facts > div {
  min-width: 0;
  padding: 8px 9px;
  background: var(--color-surface);
}

.cnc-ai-facts span,
.cnc-ai-facts strong {
  display: block;
}

.cnc-ai-facts span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cnc-ai-facts strong {
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-ai-checks {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  margin: var(--space-2);
  padding: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  scrollbar-width: none;
}

.cnc-ai-checks::-webkit-scrollbar {
  display: none;
}

.cnc-ai-checks > div {
  display: grid;
  grid-template-columns: 17px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 65%, transparent);
  font-size: 9px;
}

.cnc-ai-checks > div:last-child {
  border-bottom: 0;
}

.cnc-ai-checks > div.is-pass > svg { color: var(--color-success); }
.cnc-ai-checks > div.is-warn > svg { color: var(--color-warning); }
.cnc-ai-checks > div.is-error > svg { color: var(--color-danger); }

.cnc-ai-checks span {
  color: var(--color-text-secondary);
}

.cnc-ai-checks strong {
  color: var(--color-text);
  font-size: 9px;
}

.cnc-notice {
  position: absolute;
  z-index: 30;
  left: 50%;
  bottom: 18px;
  max-width: min(520px, calc(100% - 32px));
  padding: 9px 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 32%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  box-shadow: var(--shadow-2);
  font-size: var(--font-size-xs);
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
}

.cnc-notice-enter-active,
.cnc-notice-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.cnc-notice-enter-from,
.cnc-notice-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

@media (max-width: 1320px) {
  .cnc-workflow-tabs span {
    padding: 0 7px;
  }
}

@media (max-width: 1120px) {
  .cnc-appbar {
    grid-template-columns: minmax(230px, 1fr) auto;
  }

  .cnc-workflow-tabs {
    display: none;
  }

  .cnc-metrics {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .cnc-metrics > div:nth-child(5) {
    display: none;
  }

  .cnc-command-summary span:last-child {
    display: none;
  }

  .cnc-device-button {
    min-width: 32px;
    padding: 0 8px;
  }

  .cnc-device-button span {
    display: none;
  }
}

@media (max-width: 900px) {
  .cnc-appbar {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-2);
  }

  .cnc-project-copy input {
    width: 100%;
  }

  .cnc-save-state,
  .cnc-secondary-button,
  .cnc-icon-button {
    display: none;
  }

  .cnc-mobile-actions {
    display: flex;
  }

  .cnc-command-summary span:not(.cnc-live-dot) {
    display: none;
  }

  .cnc-printer-select span {
    display: none;
  }

  .cnc-workspace {
    position: relative;
  }
  .cnc-workspace > .yz-split-handle,
  .cnc-right-split > .yz-split-handle { display: none; }

  .cnc-stage-column {
    height: 100%;
    grid-template-rows: minmax(240px, 1fr) auto;
  }

  .cnc-left-panel,
  .cnc-right-panel {
    position: absolute;
    z-index: 12;
    inset: 0 auto 0 0;
    width: min(340px, calc(100% - 28px));
    box-shadow: var(--shadow-2);
    transform: translateX(-105%);
    transition: transform 180ms ease;
  }

  .cnc-right-panel {
    inset: 0 0 0 auto;
    transform: translateX(105%);
  }

  .cnc-left-panel.is-mobile-open,
  .cnc-right-panel.is-mobile-open {
    transform: translateX(0);
  }

  .cnc-ai-workspace {
    grid-template-columns: 1fr;
  }

  .cnc-ai-context {
    display: none;
  }
}

@media (max-width: 620px) {
  .cnc-appbar {
    min-height: 50px;
    padding: 4px 8px;
  }

  .cnc-mark {
    width: 31px;
    height: 31px;
  }

  .cnc-project-copy span {
    display: none;
  }

  .cnc-revision {
    display: none;
  }

  .cnc-export-button {
    min-width: 34px;
    padding: 0 8px;
    font-size: 0;
  }

  .cnc-commandbar {
    padding: 5px 8px;
  }

  .cnc-viewcontrols {
    gap: 4px;
  }

  .cnc-segment button {
    padding: 0 7px;
  }

  .cnc-stage-column {
    padding: 8px;
    gap: 8px;
  }

  .cnc-stage-badge span,
  .cnc-stage-orientation span,
  .cnc-stage-legend {
    display: none;
  }

  .cnc-stage-badge {
    top: 8px;
    left: 8px;
  }

  .cnc-stage-orientation {
    top: 8px;
    right: 8px;
  }

  .cnc-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .cnc-metrics > div:nth-child(n + 3) {
    display: none;
  }

  .cnc-metrics > div {
    min-height: 58px;
  }
}
</style>
