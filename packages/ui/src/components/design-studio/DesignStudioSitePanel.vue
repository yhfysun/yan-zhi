<template>
  <section class="ds-site-panel" aria-label="基地与环境">
    <header>
      <span>SITE & CONTEXT</span>
      <strong>{{ metrics.plotAreaM2 }}㎡</strong>
    </header>

    <div class="ds-site-fields">
      <label class="ds-site-wide">
        <span>地址 / 场地备注</span>
        <div class="ds-site-address">
          <input v-model.trim="context.address" type="text" placeholder="如：江西 赣州 南康" />
          <button type="button" :disabled="geocodeBusy || !context.address" @click="resolveAddress">
            {{ geocodeBusy ? '解析中…' : '解析地址' }}
          </button>
        </div>
        <small v-if="geocodeMessage" :class="{ warning: geocodeFailed }">{{ geocodeMessage }}</small>
      </label>
      <label>
        <span>纬度</span>
        <input v-model.number="context.latitude" type="number" step="0.0001" min="-90" max="90" />
      </label>
      <label>
        <span>经度</span>
        <input v-model.number="context.longitude" type="number" step="0.0001" min="-180" max="180" />
      </label>
      <label>
        <span>基地面宽</span>
        <input v-model.number="site.plotWidthMm" type="number" min="1800" max="60000" step="100" />
      </label>
      <label>
        <span>基地进深</span>
        <input v-model.number="site.plotDepthMm" type="number" min="1800" max="60000" step="100" />
      </label>
      <label>
        <span>用地类型</span>
        <select v-model="site.landType">
          <option value="villageVacant">宅基地 / 空闲地</option>
          <option value="cultivated">耕地</option>
          <option value="wasteSlope">荒山荒坡</option>
        </select>
      </label>
    </div>

    <dl class="ds-site-metrics">
      <div><dt>建筑占地</dt><dd>{{ metrics.buildingFootprintM2 }}㎡</dd></div>
      <div><dt>院子面积</dt><dd>{{ metrics.courtyardAreaM2 }}㎡</dd></div>
      <div><dt>建筑密度</dt><dd>{{ metrics.buildingCoveragePercent }}%</dd></div>
      <div><dt>宅基地上限</dt><dd>{{ metrics.homesteadLimitM2 }}㎡</dd></div>
    </dl>

    <DesignStudioSiteOutlineEditor
      @before-change="emit('before-site-change')"
      @changed="emit('site-changed')"
    />
    <DesignStudioSiteZonesEditor
      @before-change="emit('before-site-change')"
      @changed="emit('site-changed')"
    />

    <section class="ds-floor-manager" aria-label="楼层管理">
      <div class="ds-floor-manager-head">
        <div>
          <span>FLOORS</span>
          <strong>{{ floorModels().length }} 层</strong>
        </div>
        <button
          type="button"
          data-testid="add-floor"
          :disabled="floorModels().length >= MAX_FLOORS"
          @click="addNextFloor"
        >
          <Plus :size="12" />加层
        </button>
      </div>
      <div class="ds-floor-list">
        <article v-for="floor in floorModels()" :key="floor.id" class="ds-floor-row">
          <div class="ds-floor-row-head">
            <strong>{{ floorLabel(floor.id) }}</strong>
            <button
              type="button"
              :data-testid="`remove-floor-${floor.id}`"
              :aria-label="`删除 ${floorLabel(floor.id)}`"
              title="删除楼层"
              @click="removeFloorRow(floor.id)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
          <div class="ds-floor-fields">
            <label>
              <span>层高 mm</span>
              <input
                :data-testid="`floor-height-${floor.id}`"
                :value="floor.heightMm"
                type="number"
                min="1800"
                max="12000"
                step="50"
                @change="updateFloorHeight(floor.id, $event)"
              />
            </label>
            <label>
              <span>类型</span>
              <select
                :data-testid="`floor-kind-${floor.id}`"
                :value="floor.kind"
                @change="updateFloorKind(floor.id, $event)"
              >
                <option v-for="kind in floorKindOptions" :key="kind.value" :value="kind.value">
                  {{ kind.label }}
                </option>
              </select>
            </label>
          </div>
        </article>
      </div>
      <small v-if="floorMessage" :class="{ warning: floorMessageIsError }" role="status">
        {{ floorMessage }}
      </small>
    </section>

    <div class="ds-site-setback" aria-label="退界与门楼">
      <div class="ds-site-setback-head">
        <span>退界 / 门楼</span>
        <button type="button" class="ds-site-link" @click="clearSiteOverrides">用默认</button>
      </div>
      <label>
        <span>前</span>
        <input :value="overrides.setbacks.frontMm ?? ''" type="number" min="0" max="20000" step="100" placeholder="默认" @input="onSetback('frontMm', $event)" />
      </label>
      <label>
        <span>侧</span>
        <input :value="overrides.setbacks.sideMm ?? ''" type="number" min="0" max="20000" step="100" placeholder="默认" @input="onSetback('sideMm', $event)" />
      </label>
      <label>
        <span>后</span>
        <input :value="overrides.setbacks.backMm ?? ''" type="number" min="0" max="20000" step="100" placeholder="默认" @input="onSetback('backMm', $event)" />
      </label>
      <label>
        <span>门楼</span>
        <input :value="overrides.gateWidthMm ?? ''" type="number" min="1200" max="12000" step="100" placeholder="默认" @input="onGateWidth($event)" />
      </label>
      <label>
        <span>门楼中心</span>
        <input :value="overrides.gateCenterMm ?? ''" type="number" min="0" max="60000" step="100" placeholder="居中" @input="onGateCenter($event)" />
      </label>
    </div>

    <div v-if="sitePlanIssues.length > 0" class="ds-site-plan-issues" aria-label="总平面提示">
      <p v-for="issue in sitePlanIssues" :key="issue.code + issue.message" :class="['ds-site-issue', issue.level]">
        {{ issue.level === 'error' ? '阻断：' : '提示：' }}{{ issue.message }}
      </p>
    </div>

    <div class="ds-site-toggles" aria-label="院子功能">
      <button
        v-for="item in courtyardUses"
        :key="item.key"
        type="button"
        :class="{ active: site.courtyard[item.key] }"
        @click="toggleUse(item.key)"
      >
        {{ item.label }}
      </button>
    </div>

    <div class="ds-site-environment">
      <label>
        <span>洪涝</span>
        <select v-model="context.environment.floodRisk">
          <option value="">未填</option>
          <option value="low">低</option>
          <option value="medium">中</option>
          <option value="high">高</option>
        </select>
      </label>
      <label>
        <span>噪声道路</span>
        <select v-model="context.environment.noisyRoadSide">
          <option value="">未填</option>
          <option v-for="side in compassSides" :key="side" :value="side">{{ side }}</option>
        </select>
      </label>
      <label>
        <span>污染源</span>
        <select v-model="context.environment.pollutionSide">
          <option value="">未填</option>
          <option v-for="side in compassSides" :key="side" :value="side">{{ side }}</option>
        </select>
      </label>
      <label>
        <span>相邻遮挡</span>
        <select v-model="context.environment.adjacentShadingSide">
          <option value="">未填</option>
          <option v-for="side in compassSides" :key="side" :value="side">{{ side }}</option>
        </select>
      </label>
      <label>
        <span>入户门向</span>
        <select v-model="context.doors.mainEntranceOrientation">
          <option value="">未填</option>
          <option v-for="side in compassSides" :key="side" :value="side">{{ side }}</option>
        </select>
      </label>
    </div>

    <div class="ds-site-doors">
      <button
        v-for="item in doorObservations"
        :key="item.key"
        type="button"
        :class="{ active: context.doors[item.key] }"
        @click="toggleDoor(item.key)"
      >
        {{ item.label }}
      </button>
    </div>

    <div class="ds-site-findings">
      <div
        v-for="finding in contextResult.findings"
        :key="finding.id"
        :class="{ warning: finding.severity === 'warning' }"
      >
        <strong>{{ finding.message }}</strong>
        <small v-if="finding.recommendation">{{ finding.recommendation }}</small>
        <code>{{ finding.kind === 'folk-preference' ? '民俗偏好' : '环境气候' }}</code>
      </div>
    </div>

    <div class="ds-site-ai">
      <span>AI 方案</span>
      <textarea
        v-model="requirement"
        rows="2"
        placeholder="如：三代同堂，三居，带老人房和前院"
      ></textarea>
      <button type="button" :disabled="aiBusy || !requirement.trim()" @click="generatePlan">
        {{ aiBusy ? '生成中…' : '生成并写入平面' }}
      </button>
      <small v-if="aiMessage" :class="{ warning: aiFailed }">{{ aiMessage }}</small>
    </div>

    <div class="ds-site-raster">
      <span>栅格户型图</span>
      <div class="ds-raster-actions">
        <button type="button" :disabled="rasterBusy" @click="rasterInput?.click()">
          <Upload :size="12" />{{ rasterBusy ? '识别中…' : '上传并结构化' }}
        </button>
      </div>
      <input
        ref="rasterInput"
        data-testid="raster-floorplan-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        @change="onRasterFile"
      />
      <small v-if="rasterMessage" :class="{ warning: rasterFailed }">{{ rasterMessage }}</small>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, Trash2, Upload } from 'lucide-vue-next';
import type { DesignCompass } from '@yan-zhi/shared';
import { designSiteMetrics, designSiteState, updateCourtyardUse } from './designStudioSiteStore';
import {
  applyDesignGeocode,
  designSiteContext,
  designSiteContextState,
  updateDesignSiteContext,
} from './designStudioContextStore';
import { resolveAddressGeocode } from './designStudioGeocodeApi';
import { generateRoomGraph, reviewRoomGraph, solveRoomGraph } from './designStudioRoomGraphApi';
import { importRasterFloorplan } from './designStudioFloorplanApi';
import { applySolvedRoomsToPlan } from './designStudioApplySolvedPlan';
import { planOutlineSize } from './designStudioPlanStore';
import {
  currentSitePlan,
  resetSitePlanOverrides,
  setSiteGateWidth,
  setSiteGateCenter,
  setSiteSetback,
  sitePlanOverrides,
} from './designStudioSitePlan';
import type { SiteSetback } from '@yan-zhi/shared';
import {
  addFloor,
  floorLabel,
  floorModels,
  FLOOR_KINDS,
  MAX_FLOORS,
  removeFloor,
  updateFloor,
  type FloorKind,
} from './designStudioFloors';
import DesignStudioSiteOutlineEditor from './DesignStudioSiteOutlineEditor.vue';
import DesignStudioSiteZonesEditor from './DesignStudioSiteZonesEditor.vue';

type FloorChange = {
  action: 'add' | 'remove' | 'update';
  floorId: string;
  ok: boolean;
  message: string;
};

const emit = defineEmits<{
  (event: 'before-floor-change'): void;
  (event: 'floors-changed', change: FloorChange): void;
  (event: 'before-site-change'): void;
  (event: 'site-changed'): void;
}>();

const site = designSiteState();
const context = designSiteContextState();
const metrics = computed(() => designSiteMetrics());
const overrides = sitePlanOverrides();
const sitePlanIssues = computed(() => currentSitePlan().issues);

const floorKindOptions = [
  { value: 'ground', label: '首层' },
  { value: 'standard', label: '标准层' },
  { value: 'roof', label: '屋顶层' },
  { value: 'basement', label: '地下层' },
  { value: 'terrace', label: '露台层' },
] as const satisfies ReadonlyArray<{ value: FloorKind; label: string }>;

const floorMessage = ref('');
const floorMessageIsError = ref(false);

function reportFloorChange(action: FloorChange['action'], floorId: string, result: { ok: boolean; message: string }): void {
  floorMessage.value = result.message;
  floorMessageIsError.value = !result.ok;
  if (result.ok) {
    emit('floors-changed', { action, floorId, ok: result.ok, message: result.message });
  }
}

function addNextFloor(): void {
  emit('before-floor-change');
  const level = Math.max(0, ...floorModels().map((floor) => floor.level)) + 1;
  const result = addFloor({ level });
  reportFloorChange('add', `floor${level}`, result);
}

function removeFloorRow(floorId: string): void {
  emit('before-floor-change');
  const result = removeFloor(floorId);
  reportFloorChange('remove', floorId, result);
}

function updateFloorHeight(floorId: string, event: Event): void {
  emit('before-floor-change');
  const raw = (event.target as HTMLInputElement).value.trim();
  const result = updateFloor(floorId, { heightMm: raw === '' ? Number.NaN : Number(raw) });
  reportFloorChange('update', floorId, result);
}

function updateFloorKind(floorId: string, event: Event): void {
  emit('before-floor-change');
  const kind = (event.target as HTMLSelectElement).value as FloorKind;
  if (!FLOOR_KINDS.includes(kind)) {
    reportFloorChange('update', floorId, { ok: false, message: '楼层类型非法' });
    return;
  }
  const result = updateFloor(floorId, { kind });
  reportFloorChange('update', floorId, result);
}

function onSetback(edge: keyof SiteSetback, event: Event): void {
  emit('before-site-change');
  const raw = (event.target as HTMLInputElement).value.trim();
  setSiteSetback(edge, raw === '' ? null : Number(raw));
  emit('site-changed');
}

function onGateWidth(event: Event): void {
  emit('before-site-change');
  const raw = (event.target as HTMLInputElement).value.trim();
  setSiteGateWidth(raw === '' ? null : Number(raw));
  emit('site-changed');
}

function onGateCenter(event: Event): void {
  emit('before-site-change');
  const raw = (event.target as HTMLInputElement).value.trim();
  setSiteGateCenter(raw === '' ? null : Number(raw));
  emit('site-changed');
}

function clearSiteOverrides(): void {
  emit('before-site-change');
  resetSitePlanOverrides();
  emit('site-changed');
}
const contextResult = computed(() => {
  return designSiteContext();
});

const geocodeBusy = ref(false);
const geocodeFailed = ref(false);
const geocodeMessage = ref('');

const PRECISION_LABEL: Record<string, string> = {
  country: '国家级',
  province: '省级',
  city: '市级',
  district: '区县级',
  street: '街道级',
  point: '门牌级',
};

const SOURCE_LABEL: Record<string, string> = {
  amap: '高德',
  tencent: '腾讯位置服务',
  nominatim: 'OpenStreetMap',
  offline: '离线省级中心点',
};

/** 解析地址：失败时保留用户输入，只提示，不覆盖已有坐标 */
async function resolveAddress(): Promise<void> {
  if (geocodeBusy.value || !context.address) return;
  geocodeBusy.value = true;
  geocodeFailed.value = false;
  geocodeMessage.value = '';
  try {
    const outcome = await resolveAddressGeocode(context.address);
    if (outcome.ok) {
      applyDesignGeocode(outcome.result);
      const precision = PRECISION_LABEL[outcome.result.precision] || outcome.result.precision;
      const source = SOURCE_LABEL[outcome.result.source] || outcome.result.source;
      geocodeMessage.value = `已解析：${outcome.result.formattedAddress || outcome.result.province || ''}（${source}，精度 ${precision}）`;
      if (outcome.result.source === 'offline') {
        geocodeFailed.value = true;
        geocodeMessage.value += '；仅到省级，请核对或手动修正经纬度';
      }
    } else {
      geocodeFailed.value = true;
      geocodeMessage.value = outcome.message;
    }
  } finally {
    geocodeBusy.value = false;
  }
}

const courtyardUses = [
  { key: 'supportsParking', label: '停车' },
  { key: 'supportsFarmEquipment', label: '农机' },
  { key: 'supportsDrying', label: '晾晒' },
  { key: 'supportsVegetableGarden', label: '菜园' },
] as const;

const doorObservations = [
  { key: 'mainDoorFacesKitchen', label: '门对厨' },
  { key: 'mainDoorFacesBathroom', label: '门对卫' },
  { key: 'mainDoorAlignedWithLargeWindow', label: '门对大窗' },
  { key: 'toiletDoorFacesKitchenOrDining', label: '卫对餐厨' },
  { key: 'bedAgainstWindow', label: '床头贴窗' },
  { key: 'bedFacesDoor', label: '门冲床' },
  { key: 'beamAboveBed', label: '梁压床' },
] as const;

const compassSides: DesignCompass[] = [
  'north', 'south', 'east', 'west',
  'northeast', 'northwest', 'southeast', 'southwest',
];

function toggleUse(key: (typeof courtyardUses)[number]['key']): void {
  updateCourtyardUse(key, !site.courtyard[key]);
}

function toggleDoor(key: (typeof doorObservations)[number]['key']): void {
  updateDesignSiteContext({ doors: { [key]: !context.doors[key] } });
}

// ---- AI 方案：需求 → 房间关系图 → 规则校验 → 求解 → 写入平面 ----
const requirement = ref('');
const aiBusy = ref(false);
const aiFailed = ref(false);
const aiMessage = ref('');

async function generatePlan(): Promise<void> {
  if (aiBusy.value || !requirement.value.trim()) return;
  aiBusy.value = true;
  aiFailed.value = false;
  aiMessage.value = '';
  try {
    const generated = await generateRoomGraph({
      requirement: requirement.value,
      site: {
        landType: site.landType,
        plotAreaM2: metrics.value.plotAreaM2,
        buildingAreaM2: metrics.value.buildingFootprintM2,
        plotWidthMm: site.plotWidthMm,
        plotDepthMm: site.plotDepthMm,
      },
      context: {
        latitude: context.latitude,
        longitude: context.longitude,
        address: context.address,
        environment: { ...context.environment },
        doors: { ...context.doors },
      },
    });
    if (!generated.ok) {
      aiFailed.value = true;
      aiMessage.value = generated.message;
      return;
    }
    if (generated.data.blocked || !generated.data.graph) {
      aiFailed.value = true;
      aiMessage.value = generated.data.issues
        .filter((item) => item.severity === 'error')
        .map((item) => item.message)
        .join('；') || 'AI 生成的关系图未通过校验';
      return;
    }

    const outline = planOutlineSize('floor1');
    const footprintWidthMm = outline.widthMm > 0 ? outline.widthMm : site.plotWidthMm;
    const footprintDepthMm = outline.depthMm > 0 ? outline.depthMm : site.plotDepthMm;
    const solved = await solveRoomGraph({
      graph: generated.data.graph,
      footprintWidthMm,
      footprintDepthMm,
    });
    if (!solved.ok) {
      aiFailed.value = true;
      aiMessage.value = solved.message;
      return;
    }

    const applied = applySolvedRoomsToPlan(solved.data.rooms);
    if (!applied.ok) {
      aiFailed.value = true;
      aiMessage.value = applied.message;
      return;
    }
    const review = generated.data.review;
    const ruleNote = review
      ? `；江西规则 ${review.summary.errors} 项不合规、${review.summary.warnings} 项提示`
      : '';
    aiMessage.value = `${applied.message}${ruleNote}`;
    if (applied.issues.length) aiMessage.value += `；注意：${applied.issues.join('；')}`;
    if (review?.summary.errors) aiFailed.value = true;
  } finally {
    aiBusy.value = false;
  }
}

const rasterBusy = ref(false);
const rasterFailed = ref(false);
const rasterMessage = ref('');
const rasterInput = ref<HTMLInputElement | null>(null);

function readImageBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function onRasterFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || rasterBusy.value) return;
  if (file.size > 8 * 1024 * 1024) {
    rasterFailed.value = true;
    rasterMessage.value = '图片超过 8MB，请压缩后重试';
    return;
  }
  rasterBusy.value = true;
  rasterFailed.value = false;
  rasterMessage.value = '';
  try {
    const imageBase64 = await readImageBase64(file);
    const imported = await importRasterFloorplan({
      name: `上传户型 ${new Date().toLocaleDateString('zh-CN')}`,
      license: '用户上传 · 授权由用户负责',
      imageBase64,
      imageMime: file.type,
      scaleMmPerUnit: 1,
    });
    if (!imported.ok) {
      rasterFailed.value = true;
      rasterMessage.value = imported.message;
      return;
    }
    const record = imported.data.record;
    const solved = await solveRoomGraph({
      graph: record.graph,
      footprintWidthMm: record.widthMm,
      footprintDepthMm: record.depthMm,
    });
    if (!solved.ok) {
      rasterFailed.value = true;
      rasterMessage.value = `${imported.data.record.name} 已入库，但求解失败：${solved.message}`;
      return;
    }
    const applied = applySolvedRoomsToPlan(solved.data.rooms);
    if (!applied.ok) {
      rasterFailed.value = true;
      rasterMessage.value = `${record.name} 已入库，但写入平面失败：${applied.message}`;
      return;
    }

    // 栅格识别结果同样要过江西规则确定性复核，AI 链路能拦住的问题这里也不能放过
    const reviewed = await reviewRoomGraph({
      graph: record.graph,
      site: {
        landType: site.landType,
        plotAreaM2: metrics.value.plotAreaM2,
        buildingAreaM2: metrics.value.buildingFootprintM2,
        plotWidthMm: site.plotWidthMm,
        plotDepthMm: site.plotDepthMm,
      },
    });
    const reviewNote = reviewed.ok && reviewed.data.review
      ? `；江西规则 ${reviewed.data.review.summary.errors} 项不合规、${reviewed.data.review.summary.warnings} 项提示`
      : reviewed.ok
        ? '；规则复核未产出结论'
        : `；规则复核失败：${reviewed.message}`;
    if (reviewed.ok && reviewed.data.review?.summary.errors) rasterFailed.value = true;

    rasterMessage.value = `${applied.message}；识别结果已入库，请复核房间类型和尺寸。${imported.data.warnings.length ? ` 提示：${imported.data.warnings.join('；')}` : ''}${reviewNote}`;
  } catch (error) {
    rasterFailed.value = true;
    rasterMessage.value = error instanceof Error ? error.message : '栅格图导入失败';
  } finally {
    rasterBusy.value = false;
  }
}
</script>

<style scoped>
.ds-site-panel {
  padding: var(--space-2);
}

.ds-site-panel > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-site-panel > header span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-site-panel > header strong {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-site-fields,
.ds-site-environment {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: var(--space-2);
}

.ds-site-fields label,
.ds-site-environment label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-site-fields .ds-site-wide {
  grid-column: 1 / -1;
}

.ds-site-address {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.ds-site-address input {
  flex: 1;
  min-width: 0;
}

.ds-site-address button {
  flex: none;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 9px;
  cursor: pointer;
}

.ds-site-address button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ds-site-wide small {
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.4;
}

.ds-site-wide small.warning {
  color: var(--color-warning, #b7791f);
}

.ds-site-ai {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-top: var(--space-2);
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-site-ai textarea {
  width: 100%;
  padding: 4px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 9px;
  resize: vertical;
}

.ds-site-ai button {
  height: 28px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 9px;
  cursor: pointer;
}

.ds-site-ai button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ds-site-ai small {
  line-height: 1.4;
}

.ds-site-ai small.warning {
  color: var(--color-warning, #b7791f);
}

.ds-site-raster {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-top: var(--space-2);
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-raster-actions {
  display: flex;
  gap: var(--space-1);
}

.ds-site-raster button {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-site-raster button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ds-site-raster small {
  line-height: 1.4;
}

.ds-site-raster small.warning {
  color: var(--color-warning, #b7791f);
}

.ds-site-fields input,
.ds-site-environment input,
.ds-site-fields select,
.ds-site-environment select {
  width: 100%;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-site-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 8px;
  margin: var(--space-2) 0 0;
}

.ds-site-metrics div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 5px 0;
  border-top: 1px solid var(--color-border);
  font-size: 8px;
}

.ds-site-metrics dt {
  color: var(--color-text-tertiary);
}

.ds-site-metrics dd {
  margin: 0;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
}

.ds-floor-manager {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-floor-manager-head,
.ds-floor-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-floor-manager-head > div {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.ds-floor-manager-head span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-floor-manager-head strong {
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-floor-manager-head > button {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-floor-manager-head > button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ds-floor-list {
  display: grid;
  gap: 5px;
  margin-top: 6px;
}

.ds-floor-row {
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.ds-floor-row-head strong {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-floor-row-head button {
  flex: none;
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

.ds-floor-row-head button:hover,
.ds-floor-row-head button:focus-visible {
  color: var(--color-error, #b00020);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-floor-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 5px;
  margin-top: 5px;
}

.ds-floor-fields label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-floor-fields input,
.ds-floor-fields select {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-floor-manager > small {
  display: block;
  margin-top: 5px;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
}

.ds-floor-manager > small.warning {
  color: var(--color-error, #b00020);
}

.ds-site-setback {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 6px;
  margin-top: var(--space-2);
}

.ds-site-setback-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-site-link {
  padding: 0;
  border: 0;
  color: var(--color-primary);
  background: none;
  font-size: 8px;
  text-decoration: underline;
  cursor: pointer;
}

.ds-site-setback label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-secondary);
  font-size: 8px;
}

.ds-site-setback input {
  width: 62px;
  padding: 3px 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-primary);
  background: var(--color-bg);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-site-plan-issues {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: var(--space-2);
  padding: 6px 7px;
  border-left: 2px solid var(--color-border);
  background: var(--color-bg-secondary);
}

.ds-site-issue {
  margin: 0;
  font-size: 8px;
  line-height: 1.5;
}

.ds-site-issue.warning {
  color: #7a5a00;
}

.ds-site-issue.error {
  color: #b00020;
}

.ds-site-toggles,
.ds-site-doors {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: var(--space-2);
}

.ds-site-toggles button,
.ds-site-doors button {
  padding: 4px 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 8px;
  cursor: pointer;
}

.ds-site-toggles button.active,
.ds-site-doors button.active {
  border-color: var(--color-primary-ring);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-site-findings {
  margin-top: var(--space-2);
}

.ds-site-findings > div {
  padding: 6px 0;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 8px;
  line-height: 1.45;
}

.ds-site-findings > div.warning strong {
  color: var(--color-warning);
}

.ds-site-findings strong,
.ds-site-findings small,
.ds-site-findings code {
  display: block;
}

.ds-site-findings small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
}

.ds-site-findings code {
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 7px;
}

@media (max-width: 560px) {
  .ds-site-fields,
  .ds-site-environment,
  .ds-site-metrics {
    grid-template-columns: 1fr;
  }
}
</style>
