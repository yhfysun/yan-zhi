<template>
  <div class="fs-simple">
    <p class="fs-boundary">仅作居住偏好与环境提醒，不作吉凶断言，也不替代结构、消防或施工规范。</p>

    <div class="fs-orientation">
      <span>这套房子的大门实际朝向</span>
      <div role="group" aria-label="选择大门朝向">
        <button
          v-for="item in sides"
          :key="item.key"
          type="button"
          :class="{ active: orientation === item.key }"
          :aria-pressed="orientation === item.key"
          @click="orientation = item.key"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="fs-summary">
      <strong>{{ doorSummary }}</strong>
    </div>

    <div v-if="!hasLayout" class="fs-state">
      当前楼层还没有房间布局，先加载模板或绘制平面后再分析。
    </div>
    <div v-else-if="loading" class="fs-state is-loading">
      <LoaderCircle :size="13" class="fs-spin" />正在结合当前布局分析…
    </div>
    <div v-else-if="errorMessage" class="fs-state is-error" role="alert">
      <span>{{ errorMessage }}</span>
      <button type="button" @click="runAnalysis(true)">重试</button>
    </div>
    <template v-else-if="result">
      <div class="fs-result-head">
        <span>分析结论</span>
        <button type="button" :disabled="loading" title="按当前布局重新分析" aria-label="重新分析" @click="runAnalysis(true)">
          <RefreshCw :size="11" />重算
        </button>
      </div>
      <p class="fs-summary-text">{{ result.summary }}</p>
      <div class="fs-findings">
        <article
          v-for="(finding, index) in result.findings"
          :key="`${finding.title}-${index}`"
          :class="`level-${finding.level}`"
        >
          <div class="fs-finding-head">
            <strong>{{ finding.title }}</strong>
            <span>{{ levelLabel[finding.level] }}</span>
          </div>
          <p>{{ finding.detail }}</p>
          <small v-if="finding.recommendation">建议：{{ finding.recommendation }}</small>
        </article>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LoaderCircle, RefreshCw } from 'lucide-vue-next';
import {
  planOpenings,
  planOutlineSize,
  planRoomPolygons,
  planWalls,
} from './designStudioPlanStore';
import type { PlanOpening, PlanRoom, PlanWall } from './designStudioGeometry';
import {
  analyzeDesignFengShui,
  type DesignFengShuiPayload,
  type DesignFengShuiResult,
  type FengShuiEntranceInput,
  type FengShuiFindingLevel,
  type FengShuiOpeningInput,
  type FengShuiOrientation,
  type FengShuiRoomInput,
} from './designStudioFengShuiApi';

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Point {
  x: number;
  y: number;
}

const props = defineProps<{ floor: string }>();
const sides: Array<{ key: FengShuiOrientation; label: string }> = [
  { key: 'east', label: '东' },
  { key: 'south', label: '南' },
  { key: 'west', label: '西' },
  { key: 'north', label: '北' },
];
const sideLabel: Record<FengShuiOrientation, string> = { east: '东', south: '南', west: '西', north: '北' };
const levelLabel: Record<FengShuiFindingLevel, string> = { info: '提示', warning: '留意', folk: '民俗' };

const orientation = ref<FengShuiOrientation>('south');
const loading = ref(false);
const errorMessage = ref('');
const result = ref<DesignFengShuiResult | null>(null);
const cache = new Map<string, DesignFengShuiResult>();
let sequence = 0;
let inflightKey = '';
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

const rooms = computed(() => planRoomPolygons(props.floor));
const walls = computed(() => planWalls(props.floor));
const openings = computed(() => planOpenings(props.floor));
const outline = computed(() => planOutlineSize(props.floor));
const hasLayout = computed(() => rooms.value.length > 0);

function roomKind(room: PlanRoom): string {
  const text = `${room.name} ${room.roomId}`;
  if (/厨房|餐厨|kitchen/i.test(text)) return '厨房';
  if (/卫生间|卫浴|厕所|bathroom/i.test(text)) return '卫生间';
  if (/餐厅|dining/i.test(text)) return '餐厅';
  if (/客厅|起居|living/i.test(text)) return '客厅';
  if (/卧室|老人房|主卧|次卧|bedroom/i.test(text)) return '卧室';
  if (/书房|study/i.test(text)) return '书房';
  if (/楼梯|电梯|stair/i.test(text)) return '楼梯';
  if (/阳台|露台|balcony/i.test(text)) return '阳台';
  if (/车库|garage/i.test(text)) return '车库';
  if (/储藏|杂物|storage/i.test(text)) return '储藏';
  return '其他';
}

function boxOf(room: PlanRoom): Box {
  const xs = room.polygon.map((point) => point[0]);
  const ys = room.polygon.map((point) => point[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function polygonAreaM2(polygon: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const [x1, y1] = polygon[i];
    const [x2, y2] = polygon[(i + 1) % polygon.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2 / 1_000_000;
}

function pointInPolygon(x: number, y: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects = ((yi > y) !== (yj > y))
      && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointOfOpening(opening: PlanOpening): Point | null {
  const wall = walls.value.find((item) => item.id === opening.wallId);
  if (!wall) return null;
  const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
  const ratio = Math.max(0, Math.min(1, opening.center / length));
  return {
    x: wall.x1 + (wall.x2 - wall.x1) * ratio,
    y: wall.y1 + (wall.y2 - wall.y1) * ratio,
  };
}

function sideOfPoint(point: Point): FengShuiOrientation | null {
  const size = outline.value;
  const threshold = Math.max(250, Math.min(600, Math.min(size.widthMm, size.depthMm) * 0.08));
  if (point.y <= threshold) return 'south';
  if (point.y >= size.depthMm - threshold) return 'north';
  if (point.x <= threshold) return 'west';
  if (point.x >= size.widthMm - threshold) return 'east';
  return null;
}

function nearestRoom(point: Point): PlanRoom | null {
  const containing = rooms.value.find((room) => pointInPolygon(point.x, point.y, room.polygon));
  if (containing) return containing;
  return [...rooms.value].sort((a, b) => {
    const ba = boxOf(a);
    const bb = boxOf(b);
    const da = Math.hypot((ba.minX + ba.maxX) / 2 - point.x, (ba.minY + ba.maxY) / 2 - point.y);
    const db = Math.hypot((bb.minX + bb.maxX) / 2 - point.x, (bb.minY + bb.maxY) / 2 - point.y);
    return da - db;
  })[0] || null;
}

function openingNearRoom(opening: PlanOpening, room: PlanRoom, tolerance = 320): boolean {
  const point = pointOfOpening(opening);
  if (!point) return false;
  const box = boxOf(room);
  const onVerticalEdge = (Math.abs(point.x - box.minX) <= tolerance || Math.abs(point.x - box.maxX) <= tolerance)
    && point.y >= box.minY - tolerance && point.y <= box.maxY + tolerance;
  const onHorizontalEdge = (Math.abs(point.y - box.minY) <= tolerance || Math.abs(point.y - box.maxY) <= tolerance)
    && point.x >= box.minX - tolerance && point.x <= box.maxX + tolerance;
  return onVerticalEdge || onHorizontalEdge;
}

function adjacentRoomNames(opening: PlanOpening): string[] {
  const point = pointOfOpening(opening);
  return rooms.value
    .filter((room) => (point ? pointInPolygon(point.x, point.y, room.polygon) : false) || openingNearRoom(opening, room, 360))
    .map((room) => room.name)
    .slice(0, 2);
}

const entranceCandidate = computed(() => {
  const doors = openings.value
    .filter((opening) => opening.kind === 'door')
    .map((opening) => ({
      opening,
      point: pointOfOpening(opening),
      wall: walls.value.find((wall) => wall.id === opening.wallId) || null,
    }))
    .filter((item): item is { opening: PlanOpening; point: Point; wall: PlanWall | null } => !!item.point);
  if (!doors.length) return null;
  const external = doors.filter((item) => item.wall?.kind === 'external');
  const pool = external.length ? external : doors;
  return [...pool].sort((a, b) => (
    Number(b.opening.double || false) - Number(a.opening.double || false)
    || b.opening.width - a.opening.width
  ))[0];
});

const detectedSide = computed<FengShuiOrientation | null>(() => (
  entranceCandidate.value ? sideOfPoint(entranceCandidate.value.point) : null
));

const entranceRoom = computed(() => {
  if (!entranceCandidate.value) return null;
  const side = detectedSide.value;
  const point = entranceCandidate.value.point;
  return nearestRoom({
    x: point.x + (side === 'west' ? 650 : side === 'east' ? -650 : 0),
    y: point.y + (side === 'south' ? 650 : side === 'north' ? -650 : 0),
  });
});

watch(detectedSide, (side) => {
  if (side) orientation.value = side;
}, { immediate: true });

const roomsInput = computed<FengShuiRoomInput[]>(() => rooms.value.map((room) => {
  const box = boxOf(room);
  return {
    id: room.id,
    name: room.name,
    kind: roomKind(room),
    areaM2: Math.round(polygonAreaM2(room.polygon) * 10) / 10,
    centerX: Math.round((box.minX + box.maxX) / 2),
    centerY: Math.round((box.minY + box.maxY) / 2),
  };
}));

const openingsInput = computed<FengShuiOpeningInput[]>(() => openings.value.map((opening) => {
  const point = pointOfOpening(opening);
  return {
    kind: opening.kind,
    ...(opening.code ? { code: opening.code } : {}),
    widthMm: Math.round(opening.width),
    side: point ? sideOfPoint(point) : null,
    adjacentRooms: adjacentRoomNames(opening),
  };
}));

const entranceInput = computed<FengShuiEntranceInput | null>(() => {
  const found = entranceCandidate.value;
  if (!found) return null;
  return {
    side: detectedSide.value,
    ...(found.opening.code ? { code: found.opening.code } : {}),
    widthMm: Math.round(found.opening.width),
    ...(entranceRoom.value ? { roomName: entranceRoom.value.name } : {}),
  };
});

const layoutKey = computed(() => JSON.stringify({
  outline: { ...outline.value },
  rooms: roomsInput.value,
  openings: openingsInput.value,
  entrance: entranceInput.value,
}));

const payloadInput = computed<DesignFengShuiPayload>(() => ({
  floor: props.floor,
  orientation: orientation.value,
  outline: { widthMm: outline.value.widthMm, depthMm: outline.value.depthMm },
  entrance: entranceInput.value,
  rooms: roomsInput.value,
  openings: openingsInput.value,
}));

const doorSummary = computed(() => {
  const side = detectedSide.value;
  if (!side) {
    return `未识别到明确外缘入口 · 按大门朝${sideLabel[orientation.value]}分析`;
  }
  return `真实入口位于平面图${sideLabel[side]}侧 · 实际大门朝${sideLabel[orientation.value]}`;
});

async function runAnalysis(force = false): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const payload = payloadInput.value;
  if (!payload.rooms.length) {
    sequence += 1;
    inflightKey = '';
    loading.value = false;
    errorMessage.value = '';
    result.value = null;
    return;
  }
  const key = `${payload.floor}|${payload.orientation}|${layoutKey.value}`;
  if (!force && cache.has(key)) {
    sequence += 1;
    inflightKey = '';
    loading.value = false;
    errorMessage.value = '';
    result.value = cache.get(key)!;
    return;
  }
  if (!force && loading.value && inflightKey === key) return;

  const current = ++sequence;
  inflightKey = key;
  loading.value = true;
  errorMessage.value = '';
  const response = await analyzeDesignFengShui(payload);
  if (current !== sequence) return;
  loading.value = false;
  inflightKey = '';
  if (response.ok) {
    cache.set(key, response.data);
    result.value = response.data;
  } else {
    result.value = null;
    errorMessage.value = response.message;
  }
}

function scheduleAnalysis(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runAnalysis();
  }, 260);
}

watch(orientation, () => {
  void runAnalysis();
});
watch([() => props.floor, layoutKey], scheduleAnalysis);
onMounted(() => {
  void runAnalysis();
});
onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer);
  sequence += 1;
});
</script>

<style scoped>
.fs-simple { display: flex; flex-direction: column; gap: 10px; color: var(--color-text); }
.fs-boundary { margin: 0; padding: 7px 9px; border-radius: 8px; color: var(--color-text-secondary); background: var(--color-bg-secondary); font-size: 11px; line-height: 1.5; }
.fs-orientation { display: flex; flex-direction: column; gap: 6px; }
.fs-orientation > span { color: var(--color-text-secondary); font-size: 11px; }
.fs-orientation > div { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; padding: 3px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-bg-secondary); }
.fs-orientation button { min-height: 28px; border: 0; border-radius: 6px; color: var(--color-text-secondary); background: transparent; font-size: 12px; cursor: pointer; }
.fs-orientation button.active { color: var(--color-primary); background: var(--color-surface); box-shadow: 0 1px 4px color-mix(in srgb, var(--color-text) 12%, transparent); font-weight: 700; }
.fs-summary { padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.fs-summary strong { font-size: 12px; line-height: 1.5; }
.fs-state { display: flex; align-items: center; gap: 6px; padding: 10px; border: 1px dashed var(--color-border); border-radius: 8px; color: var(--color-text-secondary); font-size: 11px; line-height: 1.55; }
.fs-state.is-loading { color: var(--color-text-secondary); }
.fs-state.is-error { flex-direction: column; align-items: flex-start; color: var(--color-danger); border-color: color-mix(in srgb, var(--color-danger) 40%, transparent); }
.fs-state.is-error button { align-self: flex-end; padding: 3px 10px; border: 1px solid currentColor; border-radius: 6px; color: inherit; background: transparent; font-size: 11px; cursor: pointer; }
.fs-spin { animation: fs-spin 1s linear infinite; }
@keyframes fs-spin { to { transform: rotate(360deg); } }
.fs-result-head { display: flex; align-items: center; justify-content: space-between; margin-top: 2px; color: var(--color-text-secondary); font-size: 11px; }
.fs-result-head button { display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border: 1px solid var(--color-border); border-radius: 6px; color: var(--color-text-secondary); background: var(--color-surface); font-size: 10px; cursor: pointer; }
.fs-result-head button:disabled { opacity: 0.5; cursor: default; }
.fs-summary-text { margin: 0; color: var(--color-text); font-size: 12px; line-height: 1.6; }
.fs-findings { display: flex; flex-direction: column; gap: 6px; }
.fs-findings article { display: flex; flex-direction: column; gap: 3px; padding: 8px 9px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); }
.fs-finding-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.fs-finding-head strong { min-width: 0; font-size: 11px; line-height: 1.5; }
.fs-finding-head span { flex: none; padding: 1px 6px; border-radius: 999px; color: var(--color-text-tertiary); background: var(--color-bg-secondary); font-size: 9px; }
.fs-findings p { margin: 0; color: var(--color-text-secondary); font-size: 11px; line-height: 1.55; }
.fs-findings small { color: var(--color-text-tertiary); font-size: 10px; line-height: 1.5; }
.fs-findings article.level-warning .fs-finding-head strong { color: var(--color-warning); }
.fs-findings article.level-folk .fs-finding-head span { color: var(--color-primary); }
</style>
