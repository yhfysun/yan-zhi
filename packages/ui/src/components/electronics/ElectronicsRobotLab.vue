<template>
  <div class="erl-layout">
    <aside class="erl-side" aria-label="机器人设置与程序">
      <section class="erl-section">
        <div class="erl-section-title"><span>机器人模板</span><small>{{ ROBOT_TEMPLATES.length }} 个</small></div>
        <div class="erl-template-list">
          <button
            v-for="item in ROBOT_TEMPLATES"
            :key="item.key"
            type="button"
            :class="{ active: config.template === item.key }"
            @click="applyTemplate(item.key)"
          >
            <span><Bot :size="15" /></span>
            <div><strong>{{ item.label }}</strong><small>{{ item.description }}</small></div>
          </button>
        </div>
      </section>

      <section class="erl-section">
        <div class="erl-section-title"><span>程序动作</span><small>{{ config.program.length }} 步</small></div>
        <div class="erl-program-list">
          <div v-for="(item, index) in config.program" :key="item.id" class="erl-step">
            <span>{{ String(index + 1).padStart(2, '0') }}</span>
            <strong>{{ actionLabel(item) }}</strong>
            <small>{{ stepValueLabel(item) }}</small>
            <button type="button" title="删除步骤" aria-label="删除步骤" @click="removeStep(item.id)">
              <X :size="12" />
            </button>
          </div>
        </div>
        <div class="erl-add-step">
          <select v-model="newStep.action">
            <option v-for="item in availableActions" :key="item" :value="item">{{ actionText(item) }}</option>
          </select>
          <input v-model.number="newStep.value" type="number" min="0" max="180" step="0.1" aria-label="动作数值">
          <input v-if="newStep.action === 'servo'" v-model.number="newStep.channel" type="number" min="0" max="2" aria-label="舵机通道">
          <button type="button" @click="addStep"><Plus :size="13" />追加</button>
        </div>
        <p class="erl-hint">小车数值单位为秒；舵机数值为 0–180°。程序只做行为模拟，不代表真机物理验证。</p>
      </section>

      <section class="erl-section">
        <div class="erl-section-title"><span>关键配置</span><small>{{ meta.label }}</small></div>
        <label v-if="config.template === 'rover'" class="erl-field">
          <span>超声停止距离</span>
          <div><input v-model.number="config.obstacleStopCm" type="range" min="8" max="60" step="1"><b>{{ config.obstacleStopCm }} cm</b></div>
        </label>
        <template v-else>
          <div class="erl-pin-grid">
            <span v-for="(pin, key) in meta.pins" :key="key"><small>{{ key }}</small><strong>GPIO{{ pin }}</strong></span>
          </div>
        </template>
        <div class="erl-pin-grid">
          <template v-if="config.template === 'rover'">
            <span v-for="(pin, key) in meta.pins" :key="key"><small>{{ key }}</small><strong>GPIO{{ pin }}</strong></span>
          </template>
        </div>
      </section>

      <section class="erl-section erl-exports">
        <div class="erl-section-title"><span>工程输出</span><small>源码与物料</small></div>
        <button type="button" class="erl-primary" @click="exportFirmware"><FileCode2 :size="14" />导出 firmware.ino</button>
        <div class="erl-export-row">
          <button type="button" @click="exportProject"><FileJson :size="13" />项目 JSON</button>
          <button type="button" @click="exportBom"><FileSpreadsheet :size="13" />BOM CSV</button>
        </div>
        <p>固件默认启动先停机；烧录前检查逻辑电平、共地和电机/舵机独立供电。</p>
      </section>
    </aside>

    <main class="erl-main">
      <section class="erl-stage">
        <svg viewBox="0 0 240 170" class="erl-canvas" aria-label="机器人行为仿真">
          <defs>
            <pattern id="erl-grid" width="10" height="10" patternUnits="userSpaceOnUse">
              <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#6d8996" stroke-width="0.35" opacity="0.25" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="240" height="170" rx="10" fill="#eef3f4" />
          <rect x="0" y="0" width="240" height="170" rx="10" fill="url(#erl-grid)" />

          <template v-if="config.template === 'rover'">
            <circle cx="152" cy="92" r="17" fill="#f1d9cf" stroke="#c56549" stroke-width="1.2" stroke-dasharray="3 2" />
            <circle cx="152" cy="92" r="8" fill="#c56549" opacity="0.8" />
            <text x="152" y="73" text-anchor="middle" class="erl-label is-warn">障碍物 · {{ config.obstacleStopCm }}cm 停止区</text>
            <polyline :points="tracePoints" fill="none" stroke="#2f9b82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            <g :transform="`translate(${currentPose.x} ${currentPose.y}) rotate(${currentPose.heading})`">
              <rect x="-10" y="-7" width="20" height="14" rx="3" fill="#234f68" stroke="#173544" stroke-width="1.5" />
              <circle cx="11" cy="0" r="3" fill="#e7ad45" />
              <rect x="-7" y="-10" width="5" height="20" rx="2" fill="#435964" />
              <rect x="4" y="-10" width="5" height="20" rx="2" fill="#435964" />
              <line x1="13" y1="0" x2="46" y2="0" stroke="#d05742" stroke-width="0.8" stroke-dasharray="2 2" />
            </g>
            <text x="14" y="18" class="erl-label">行为仿真 · 路线 {{ Math.round(currentPose.x) }}, {{ Math.round(currentPose.y) }}</text>
            <text x="226" y="158" text-anchor="end" class="erl-label">{{ simulation.blocked ? '触发停止/边界保护' : '未触发碰撞' }}</text>
          </template>

          <template v-else>
            <line x1="46" y1="138" x2="194" y2="138" stroke="#9fb2ba" stroke-width="2" />
            <circle cx="120" cy="138" r="10" fill="#234f68" />
            <polyline :points="armPoints" fill="none" stroke="#2f9b82" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" />
            <polyline :points="armPoints" fill="none" stroke="#6ac7b1" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
            <circle v-for="(point, index) in armJoints" :key="index" :cx="point.x" :cy="point.y" r="5" fill="#f4e1a0" stroke="#80662a" stroke-width="1.2" />
            <text x="14" y="18" class="erl-label">三轴角度 {{ formattedAngles }}</text>
            <text x="226" y="158" text-anchor="end" class="erl-label">仅运动学示意 · 不校核扭矩与碰撞</text>
          </template>
        </svg>
        <div class="erl-stage-top">
          <span><strong>{{ config.title }}</strong> · {{ config.template === 'rover' ? 'ESP32 双路电机' : 'ESP32 三轴舵机' }}</span>
          <div>
            <button type="button" :disabled="playing" @click="playSimulation"><Play :size="13" />运行</button>
            <button type="button" @click="resetSimulation"><RotateCcw :size="13" />重置</button>
          </div>
        </div>
        <div class="erl-events">
          <span v-for="event in visibleEvents" :key="event">{{ event }}</span>
        </div>
      </section>

      <section class="erl-bottom">
        <div class="erl-code-card">
          <header>
            <div><span>生成固件</span><strong>firmware.ino</strong></div>
            <button type="button" @click="copyFirmware"><Copy :size="13" />复制</button>
          </header>
          <pre>{{ firmware }}</pre>
        </div>
        <div class="erl-bom-card">
          <header><div><span>物料与接线</span><strong>{{ meta.parts.length }} 类物料</strong></div></header>
          <div class="erl-bom-list">
            <div v-for="item in meta.parts" :key="item.name">
              <span>×{{ item.qty }}</span>
              <div><strong>{{ item.name }}</strong><small>{{ item.note }}</small></div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Bot,
  Copy,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  Play,
  Plus,
  RotateCcw,
  X,
} from 'lucide-vue-next';
import {
  ROBOT_TEMPLATES,
  createRobotConfig,
  generateRobotFirmware,
  robotTemplateMeta,
  simulateRobotProgram,
  type RobotAction,
  type RobotConfig,
  type RobotStep,
  type RobotTemplateKey,
} from './electronicsStudioModel';

const STORAGE_KEY = 'yz.electronics-studio.robot.v1';
const emit = defineEmits<{
  summary: [summary: Record<string, unknown>];
  notice: [message: string];
}>();

const config = ref<RobotConfig>(createRobotConfig('rover'));
const newStep = reactive<{ action: RobotAction; value: number; channel: number }>({
  action: 'forward',
  value: 1,
  channel: 0,
});
const playing = ref(false);
const playIndex = ref(0);
const playFrames = ref<Array<{ x: number; y: number; heading: number }>>([]);
const animatedAngles = ref([90, 90, 90]);
let playTimer: ReturnType<typeof setInterval> | null = null;

const meta = computed(() => robotTemplateMeta(config.value.template));
const simulation = computed(() => simulateRobotProgram(config.value));
const firmware = computed(() => generateRobotFirmware(config.value));
const availableActions = computed<RobotAction[]>(() => (
  config.value.template === 'servo-arm'
    ? ['servo', 'wait', 'stop']
    : ['forward', 'back', 'left', 'right', 'wait', 'stop']
));
const currentPose = computed(() => playFrames.value[playIndex.value] || simulation.value.finalPose);
const tracePoints = computed(() => simulation.value.trace.map((point) => `${point.x},${point.y}`).join(' '));
const visibleEvents = computed(() => simulation.value.events.slice(0, 5));
const armJoints = computed(() => {
  const base = { x: 120, y: 138 };
  const lengths = [54, 42, 28];
  const angles = animatedAngles.value;
  const a0 = -angles[0] * Math.PI / 180;
  const a1 = -(angles[0] + (angles[1] - 90)) * Math.PI / 180;
  const a2 = -(angles[0] + (angles[1] - 90) + (angles[2] - 90)) * Math.PI / 180;
  const p1 = { x: base.x + Math.cos(a0) * lengths[0], y: base.y + Math.sin(a0) * lengths[0] };
  const p2 = { x: p1.x + Math.cos(a1) * lengths[1], y: p1.y + Math.sin(a1) * lengths[1] };
  const p3 = { x: p2.x + Math.cos(a2) * lengths[2], y: p2.y + Math.sin(a2) * lengths[2] };
  return [base, p1, p2, p3];
});
const armPoints = computed(() => armJoints.value.map((point) => `${point.x},${point.y}`).join(' '));
const formattedAngles = computed(() => animatedAngles.value.map((value) => `${Math.round(value)}°`).join(' / '));

function actionText(action: RobotAction): string {
  if (action === 'forward') return '前进';
  if (action === 'back') return '后退';
  if (action === 'left') return '左转';
  if (action === 'right') return '右转';
  if (action === 'wait') return '等待';
  if (action === 'servo') return '舵机角度';
  return '停止';
}

function actionLabel(item: RobotStep): string {
  if (item.action === 'servo') return `舵机 ${item.channel ?? 0} → ${Math.round(item.value)}°`;
  return actionText(item.action);
}

function stepValueLabel(item: RobotStep): string {
  if (item.action === 'servo' || item.action === 'stop') return '';
  return `${Number(item.value).toFixed(1)} 秒`;
}

function applyTemplate(key: RobotTemplateKey): void {
  config.value = createRobotConfig(key);
  newStep.action = key === 'servo-arm' ? 'servo' : 'forward';
  resetSimulation();
  emit('notice', `已切换机器人模板：${meta.value.label}`);
}

function addStep(): void {
  const action = availableActions.value.includes(newStep.action) ? newStep.action : availableActions.value[0];
  const value = action === 'servo'
    ? Math.max(0, Math.min(180, Number(newStep.value) || 90))
    : action === 'stop'
      ? 0
      : Math.max(0.05, Math.min(5, Number(newStep.value) || 1));
  config.value.program.push({
    id: `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    action,
    value,
    ...(action === 'servo' ? { channel: Math.max(0, Math.min(2, Number(newStep.channel) || 0)) } : {}),
  });
  resetSimulation();
}

function removeStep(id: string): void {
  config.value.program = config.value.program.filter((item) => item.id !== id);
  resetSimulation();
}

function stopTimer(): void {
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  playing.value = false;
}

function resetSimulation(): void {
  stopTimer();
  playIndex.value = 0;
  playFrames.value = simulation.value.trace.map((point) => ({ ...point }));
  animatedAngles.value = simulation.value.servoAngles.map((value) => value ?? 90) as number[];
}

function servoFrames(): number[][] {
  const angles = [90, 90, 90];
  const frames = [[...angles]];
  for (const item of config.value.program) {
    if (item.action === 'servo') angles[Math.max(0, Math.min(2, item.channel ?? 0))] = item.value;
    frames.push([...angles]);
  }
  return frames;
}

function playSimulation(): void {
  stopTimer();
  playing.value = true;
  if (config.value.template === 'rover') {
    playFrames.value = simulation.value.trace.map((point) => ({ ...point }));
    playIndex.value = 0;
    playTimer = setInterval(() => {
      if (playIndex.value >= playFrames.value.length - 1) {
        stopTimer();
        return;
      }
      playIndex.value += 1;
    }, 430);
    return;
  }
  const frames = servoFrames();
  let index = 0;
  animatedAngles.value = [...frames[0]];
  playTimer = setInterval(() => {
    index += 1;
    if (index >= frames.length) {
      stopTimer();
      return;
    }
    animatedAngles.value = [...frames[index]];
  }, 520);
}

function download(content: string, filename: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function exportFirmware(): void {
  download(firmware.value, 'firmware.ino', 'text/plain;charset=utf-8');
  emit('notice', '已导出 Arduino/ESP32 firmware.ino');
}

function exportProject(): void {
  download(JSON.stringify({ format: 'yanzhi.electronics.robot', version: 1, config: config.value }, null, 2), 'robot.yzrobot.json', 'application/json');
  emit('notice', '已导出机器人项目 JSON');
}

function exportBom(): void {
  const rows = [['名称', '数量', '说明'], ...meta.value.parts.map((item) => [item.name, String(item.qty), item.note])];
  const csv = rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
  download(csv, 'robot-bom.csv', 'text/csv;charset=utf-8');
  emit('notice', '已导出机器人 BOM CSV');
}

async function copyFirmware(): Promise<void> {
  try {
    await navigator.clipboard.writeText(firmware.value);
    emit('notice', '固件源码已复制');
  } catch {
    emit('notice', '复制失败，请检查剪贴板权限');
  }
}

function persist(): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(config.value)); } catch { /* ignore */ }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as RobotConfig;
    if (parsed && ROBOT_TEMPLATES.some((item) => item.key === parsed.template) && Array.isArray(parsed.program)) {
      config.value = { ...createRobotConfig(parsed.template), ...parsed };
    }
  } catch { /* ignore */ }
}

watch(config, () => {
  persist();
  resetSimulation();
  emit('summary', {
    tab: 'robot',
    title: config.value.title,
    ready: true,
    stats: `${meta.value.label} · ${config.value.program.length} 步程序`,
    detail: simulation.value.blocked ? '模拟触发保护/碰撞停止' : '已生成固件与行为仿真；真机仍须验收',
  });
}, { deep: true });

onMounted(() => {
  restore();
  persist();
  resetSimulation();
  emit('summary', {
    tab: 'robot',
    title: config.value.title,
    ready: true,
    stats: `${meta.value.label} · ${config.value.program.length} 步程序`,
    detail: '已生成固件与行为仿真；真机仍须验收',
  });
});

onBeforeUnmount(stopTimer);
</script>

<style scoped>
.erl-layout {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  overflow: hidden;
}

.erl-side {
  min-height: 0;
  overflow-y: auto;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
  scrollbar-width: none;
}

.erl-side::-webkit-scrollbar { display: none; }

.erl-section {
  padding: 12px;
  border-bottom: 1px solid var(--color-border);
}

.erl-section-title,
.erl-code-card header,
.erl-bom-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.erl-section-title span,
.erl-code-card header span,
.erl-bom-card header span {
  color: var(--color-text);
  font-size: 11px;
  font-weight: 650;
}

.erl-section-title small,
.erl-code-card header span,
.erl-bom-card header span {
  color: var(--color-text-tertiary);
  font-size: 8px;
  font-weight: 400;
}

.erl-template-list {
  display: grid;
  gap: 5px;
}

.erl-template-list button {
  min-height: 58px;
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  padding: 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.erl-template-list button > span {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.erl-template-list strong,
.erl-template-list small {
  display: block;
}

.erl-template-list strong { color: var(--color-text); font-size: 10px; }
.erl-template-list small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; line-height: 1.35; }
.erl-template-list button.active { border-color: var(--color-primary); background: var(--color-primary-soft); }

.erl-program-list {
  display: grid;
  gap: 4px;
  max-height: 180px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.erl-step {
  min-height: 31px;
  display: grid;
  grid-template-columns: 21px minmax(0, 1fr) auto 23px;
  align-items: center;
  gap: 5px;
  padding: 3px 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
  font-size: 9px;
}

.erl-step > span { color: var(--color-primary); font-family: var(--font-mono); }
.erl-step strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.erl-step small { color: var(--color-text-tertiary); font-size: 8px; }
.erl-step button { width: 22px; height: 22px; display: grid; place-items: center; border: 0; color: var(--color-text-tertiary); background: transparent; cursor: pointer; }
.erl-step button:hover { color: var(--color-danger); }

.erl-add-step {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 56px 44px auto;
  gap: 4px;
  margin-top: 7px;
}

.erl-add-step select,
.erl-add-step input,
.erl-field input,
.erl-field select {
  min-width: 0;
  min-height: 29px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-bg);
  font-size: 9px;
}

.erl-add-step button,
.erl-export-row button,
.erl-stage-top button,
.erl-code-card header button {
  min-height: 29px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.erl-hint,
.erl-exports p {
  margin: 7px 0 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.5;
}

.erl-field {
  display: grid;
  gap: 5px;
  font-size: 9px;
  color: var(--color-text-secondary);
}

.erl-field > div {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 8px;
}

.erl-field input[type="range"] { padding: 0; accent-color: var(--color-primary); }
.erl-field b { font-family: var(--font-mono); color: var(--color-text); }

.erl-pin-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px;
  margin-top: 7px;
}

.erl-pin-grid span {
  min-width: 0;
  padding: 5px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.erl-pin-grid small,
.erl-pin-grid strong { display: block; }
.erl-pin-grid small { color: var(--color-text-tertiary); font-size: 7px; }
.erl-pin-grid strong { margin-top: 1px; font-family: var(--font-mono); font-size: 9px; }

.erl-exports {
  display: grid;
  gap: 6px;
}

.erl-exports .erl-section-title { margin-bottom: 0; }

.erl-primary {
  min-height: 33px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  color: #fff;
  background: var(--color-primary);
  font-size: 10px;
  font-weight: 650;
  cursor: pointer;
}

.erl-export-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.erl-main {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(280px, 1fr) 190px;
  gap: 8px;
  padding: 8px;
  overflow: hidden;
  background: var(--surface-canvas);
}

.erl-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.erl-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

.erl-label {
  fill: #526b76;
  font-family: var(--font-mono);
  font-size: 5px;
}

.erl-label.is-warn { fill: #a24a37; }

.erl-stage-top {
  position: absolute;
  inset: 8px 8px auto 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;
}

.erl-stage-top > span {
  padding: 5px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  font-size: 9px;
}

.erl-stage-top > span strong { color: var(--color-text); }
.erl-stage-top > div { display: flex; gap: 4px; pointer-events: auto; }

.erl-events {
  position: absolute;
  left: 8px;
  bottom: 8px;
  max-width: calc(100% - 16px);
  display: flex;
  gap: 4px;
  overflow: hidden;
}

.erl-events span {
  flex: none;
  padding: 3px 6px;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  font-size: 8px;
}

.erl-bottom {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(190px, 0.7fr);
  gap: 8px;
  min-height: 0;
}

.erl-code-card,
.erl-bom-card {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.erl-code-card header,
.erl-bom-card header { flex: none; margin-bottom: 5px; }
.erl-code-card header strong,
.erl-bom-card header strong { display: block; margin-top: 1px; font-size: 10px; }

.erl-code-card pre {
  min-height: 0;
  flex: 1;
  margin: 0;
  padding: 8px;
  overflow: auto;
  border-radius: var(--radius-xs);
  color: #cfe4df;
  background: #172a31;
  font-family: var(--font-mono);
  font-size: 8px;
  line-height: 1.5;
  white-space: pre;
}

.erl-bom-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
}

.erl-bom-list > div {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 5px;
  padding: 5px 2px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
}

.erl-bom-list > div > span { color: var(--color-primary); font-family: var(--font-mono); font-size: 9px; }
.erl-bom-list strong,
.erl-bom-list small { display: block; }
.erl-bom-list strong { font-size: 9px; }
.erl-bom-list small { margin-top: 1px; color: var(--color-text-tertiary); font-size: 8px; }

@media (max-width: 1120px) {
  .erl-layout { grid-template-columns: 236px minmax(0, 1fr); }
  .erl-main { grid-template-rows: minmax(250px, 1fr) 176px; }
  .erl-bottom { grid-template-columns: 1fr 170px; }
}
</style>
