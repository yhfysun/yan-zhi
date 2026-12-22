<template>
  <div class="esw-layout">
    <aside class="esw-side" aria-label="智能开关配置">
      <section class="esw-section">
        <div class="esw-section-title"><span>开关模板</span><small>ESPHome</small></div>
        <div class="esw-presets">
          <button
            v-for="(preset, index) in SMART_SWITCH_PRESETS"
            :key="preset.label"
            type="button"
            :class="{ active: selectedPreset === index }"
            @click="applyPreset(index)"
          >
            <strong>{{ preset.label }}</strong>
            <small>{{ preset.detail }}</small>
          </button>
        </div>
      </section>

      <section class="esw-section">
        <div class="esw-section-title"><span>引脚与策略</span><small>ESP32-C3</small></div>
        <label class="esw-field">
          <span>项目名称</span>
          <input v-model.trim="config.title" maxlength="40" @input="markDirty">
        </label>
        <div class="esw-pin-grid">
          <label><span>继电器</span><input v-model.number="config.relayPin" type="number" min="0" max="21"></label>
          <label><span>实体按键</span><input v-model.number="config.buttonPin" type="number" min="0" max="21"></label>
          <label><span>状态灯</span><input v-model.number="config.ledPin" type="number" min="0" max="21"></label>
          <label><span>消抖 ms</span><input v-model.number="config.debounceMs" type="number" min="5" max="200"></label>
        </div>
        <label class="esw-field">
          <span>继电器上电恢复模式</span>
          <select v-model="config.restoreMode">
            <option value="ALWAYS_OFF">ALWAYS_OFF · 始终关闭（推荐）</option>
            <option value="RESTORE_DEFAULT_OFF">RESTORE_DEFAULT_OFF · 恢复默认关闭</option>
            <option value="RESTORE_DEFAULT_ON">RESTORE_DEFAULT_ON · 恢复默认开启</option>
          </select>
        </label>
        <label class="esw-check">
          <input v-model="config.relayActiveLow" type="checkbox">
          <span>继电器输入低电平有效</span>
        </label>
        <label class="esw-check">
          <input v-model="config.homeAssistantApi" type="checkbox">
          <span>启用 Home Assistant 本地 API</span>
        </label>
        <label class="esw-check">
          <input v-model="config.otaUpdates" type="checkbox">
          <span>启用 ESPHome OTA 更新</span>
        </label>
      </section>

      <section class="esw-section">
        <div class="esw-section-title"><span>传感器与联动</span><small>可选</small></div>
        <label class="esw-check">
          <input v-model="config.sensor" type="checkbox" true-value="DHT22" false-value="none">
          <span>DHT22 温湿度传感器</span>
        </label>
        <template v-if="config.sensor === 'DHT22'">
          <div class="esw-pin-grid">
            <label><span>DHT22 引脚</span><input v-model.number="config.sensorPin" type="number" min="0" max="21"></label>
            <label><span>阈值 °C</span><input v-model.number="config.autoThresholdC" type="number" min="0" max="80" step="0.5"></label>
          </div>
          <label class="esw-check">
            <input v-model="config.autoHeatOn" type="checkbox">
            <span>超过阈值自动开启（仅风扇等安全负载）</span>
          </label>
        </template>
      </section>

      <section class="esw-section esw-exports">
        <div class="esw-section-title"><span>配置输出</span><small>可直接交给 ESPHome</small></div>
        <button type="button" class="esw-primary" :disabled="safetyErrors.length > 0" @click="exportYaml"><FileCode2 :size="14" />导出 lazy-switch.yaml</button>
        <div class="esw-export-row">
          <button type="button" @click="exportSecrets"><KeyRound :size="13" />secrets 示例</button>
          <button type="button" @click="exportBom"><FileSpreadsheet :size="13" />BOM CSV</button>
        </div>
        <p>YAML 中的 Wi-Fi 凭据只以 <code>!secret</code> 引用，不写入项目配置文件。</p>
      </section>
    </aside>

    <main class="esw-main">
      <section class="esw-device-stage">
        <div class="esw-device-card">
          <header>
            <div class="esw-device-identity">
              <span class="esw-device-mark"><Zap :size="18" /></span>
              <div><small>低电压控制侧</small><strong>{{ config.title }}</strong></div>
            </div>
            <span class="esw-connectivity" :class="{ offline: !state.online }">
              <WifiOff v-if="!state.online" :size="13" />
              <Wifi v-else :size="13" />
              {{ state.online ? 'Home Assistant 在线' : '离线 · 本地按键仍可用' }}
            </span>
          </header>

          <div class="esw-relay-showcase" :class="{ on: state.relayOn }">
            <button type="button" class="esw-big-switch" :aria-pressed="state.relayOn" @click="togglePhysical">
              <span><i /></span>
              <strong>{{ state.relayOn ? 'RELAY ON' : 'RELAY OFF' }}</strong>
              <small>点击模拟实体按键</small>
            </button>
            <div class="esw-state-facts">
              <div><span>继电器 GPIO</span><strong>GPIO{{ config.relayPin }}</strong></div>
              <div><span>按键 GPIO</span><strong>GPIO{{ config.buttonPin }}</strong></div>
              <div><span>状态灯</span><strong>GPIO{{ config.ledPin }}</strong></div>
              <div><span>上电恢复</span><strong>{{ config.restoreMode }}</strong></div>
            </div>
          </div>

          <div class="esw-sim-controls">
            <button type="button" @click="togglePhysical"><MousePointerClick :size="14" />模拟本地按键</button>
            <button type="button" :disabled="!state.online" @click="toggleRemote"><Radio :size="14" />Home Assistant 切换</button>
            <button type="button" @click="simulateOffline"><WifiOff :size="14" />{{ state.online ? '模拟断网' : '恢复联网' }}</button>
            <button type="button" @click="simulatePowerCycle"><Power :size="14" />模拟断电重启</button>
            <button type="button" class="is-ghost" @click="resetState"><RotateCcw :size="14" />重置</button>
          </div>
        </div>

        <div class="esw-event-log">
          <header><span>运行状态</span><strong>{{ state.lastEvent }}</strong></header>
          <div>
            <span v-for="event in state.history" :key="event">{{ event }}</span>
          </div>
        </div>
      </section>

      <section class="esw-lower">
        <div class="esw-code-card">
          <header>
            <div><span>ESPHome 配置</span><strong>lazy-switch.yaml</strong></div>
            <button type="button" @click="copyYaml"><Copy :size="13" />复制</button>
          </header>
          <pre>{{ yaml }}</pre>
        </div>
        <div class="esw-info-column">
          <section class="esw-check-card">
            <header><div><span>安全与部署</span><strong>{{ safetyChecks.length }} 项边界</strong></div></header>
            <div class="esw-check-list">
              <div v-for="item in safetyChecks" :key="item.id" :class="`is-${item.status}`" :title="item.detail">
                <CheckCircle2 v-if="item.status === 'pass'" :size="14" />
                <AlertTriangle v-else-if="item.status === 'warn'" :size="14" />
                <CircleX v-else :size="14" />
                <span>{{ item.label }}</span>
                <strong>{{ item.short }}</strong>
              </div>
            </div>
          </section>
          <section class="esw-bom-card">
            <header><div><span>BOM</span><strong>{{ bom.length }} 类物料</strong></div></header>
            <div class="esw-bom-list">
              <div v-for="item in bom" :key="item.name">
                <span>×{{ item.qty }}</span>
                <div><strong>{{ item.name }}</strong><small>{{ item.note }}</small></div>
              </div>
            </div>
          </section>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  CircleX,
  Copy,
  FileCode2,
  FileSpreadsheet,
  KeyRound,
  MousePointerClick,
  Power,
  Radio,
  RotateCcw,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-vue-next';
import {
  SMART_SWITCH_PRESETS,
  createSmartSwitchState,
  defaultSmartSwitchConfig,
  generateEspHomeYaml,
  powerCycleSmartSwitch,
  pressSmartSwitch,
  smartSwitchBom,
  smartSwitchSafetyChecks,
  toggleSmartSwitchFromRemote,
  type SmartSwitchConfig,
  type SmartSwitchState,
} from './electronicsStudioModel';

const STORAGE_KEY = 'yz.electronics-studio.smart-switch.v1';
const emit = defineEmits<{
  summary: [summary: Record<string, unknown>];
  notice: [message: string];
}>();

const config = ref<SmartSwitchConfig>(defaultSmartSwitchConfig());
const state = ref<SmartSwitchState>(createSmartSwitchState());
const selectedPreset = ref(0);
const yaml = computed(() => generateEspHomeYaml(config.value));
const safetyChecks = computed(() => smartSwitchSafetyChecks(config.value));
const safetyErrors = computed(() => safetyChecks.value.filter((item) => item.status === 'error'));
const bom = computed(() => smartSwitchBom(config.value));

function markDirty(): void {
  selectedPreset.value = -1;
}

function applyPreset(index: number): void {
  const preset = SMART_SWITCH_PRESETS[index];
  if (!preset) return;
  config.value = { ...preset.config };
  selectedPreset.value = index;
  resetState();
  emit('notice', `已切换开关模板：${preset.label}`);
}

function togglePhysical(): void {
  state.value = pressSmartSwitch(state.value);
}

function toggleRemote(): void {
  state.value = toggleSmartSwitchFromRemote(state.value);
}

function simulateOffline(): void {
  state.value = {
    ...state.value,
    online: !state.value.online,
    lastEvent: state.value.online ? '网络已断开，本地按键继续工作' : '网络已恢复，Home Assistant 可重新控制',
    history: [
      state.value.online ? '网络已断开，本地按键继续工作' : '网络已恢复，Home Assistant 可重新控制',
      ...state.value.history,
    ].slice(0, 8),
  };
}

function simulatePowerCycle(): void {
  state.value = powerCycleSmartSwitch(state.value, config.value);
}

function resetState(): void {
  state.value = createSmartSwitchState();
}

function download(content: string, filename: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function exportYaml(): void {
  if (safetyErrors.value.length) {
    emit('notice', '请先修复 GPIO 安全错误再导出 ESPHome YAML');
    return;
  }
  download(yaml.value, 'lazy-switch.yaml', 'text/yaml;charset=utf-8');
  emit('notice', '已导出 ESPHome lazy-switch.yaml');
}

function exportSecrets(): void {
  download([
    'wifi_ssid: "your-2.4g-ssid"',
    'wifi_password: "your-wifi-password"',
    '',
  ].join('\n'), 'secrets.yaml.example', 'text/yaml;charset=utf-8');
  emit('notice', '已导出 secrets.yaml.example（不含真实凭据）');
}

function exportBom(): void {
  const rows = [['名称', '数量', '说明'], ...bom.value.map((item) => [item.name, String(item.qty), item.note])];
  const csv = rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
  download(csv, `${config.value.title || 'smart-switch'}-bom.csv`, 'text/csv;charset=utf-8');
  emit('notice', '已导出智能开关 BOM CSV');
}

async function copyYaml(): Promise<void> {
  try {
    await navigator.clipboard.writeText(yaml.value);
    emit('notice', 'ESPHome YAML 已复制');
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
    const parsed = JSON.parse(raw) as SmartSwitchConfig;
    if (parsed && typeof parsed.title === 'string' && typeof parsed.relayPin === 'number') {
      config.value = { ...defaultSmartSwitchConfig(), ...parsed };
      selectedPreset.value = -1;
    }
  } catch { /* ignore */ }
}

function emitSummary(): void {
  emit('summary', {
    tab: 'switch',
    title: config.value.title,
    ready: config.value.restoreMode !== 'RESTORE_DEFAULT_ON' && safetyErrors.value.length === 0,
    stats: `${config.value.restoreMode} · ${config.value.sensor === 'DHT22' ? 'DHT22 联动' : '单路开关'} · 离线可操作`,
    detail: safetyErrors.value.length
      ? safetyErrors.value[0].detail
      : config.value.restoreMode === 'RESTORE_DEFAULT_ON'
        ? '上电自动闭合存在风险，建议 ALWAYS_OFF'
        : 'ESPHome YAML 已生成；负载侧必须由认证继电器模块与现场电气人员处理',
  });
}

watch(config, () => {
  persist();
  const preset = SMART_SWITCH_PRESETS[selectedPreset.value];
  if (preset && JSON.stringify(preset.config) !== JSON.stringify(config.value)) {
    selectedPreset.value = -1;
  }
  emitSummary();
}, { deep: true });

onMounted(() => {
  restore();
  persist();
  emitSummary();
});
</script>

<style scoped>
.esw-layout {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  overflow: hidden;
}

.esw-side {
  min-height: 0;
  overflow-y: auto;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
  scrollbar-width: none;
}

.esw-side::-webkit-scrollbar { display: none; }

.esw-section {
  display: grid;
  gap: 7px;
  padding: 12px;
  border-bottom: 1px solid var(--color-border);
}

.esw-section-title,
.esw-code-card header,
.esw-check-card header,
.esw-bom-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 2px;
}

.esw-section-title span,
.esw-code-card header span,
.esw-check-card header span,
.esw-bom-card header span {
  color: var(--color-text);
  font-size: 11px;
  font-weight: 650;
}

.esw-section-title small,
.esw-code-card header span,
.esw-check-card header span,
.esw-bom-card header span {
  color: var(--color-text-tertiary);
  font-size: 8px;
  font-weight: 400;
}

.esw-presets {
  display: grid;
  gap: 5px;
}

.esw-presets button {
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.esw-presets strong,
.esw-presets small { display: block; }
.esw-presets strong { color: var(--color-text); font-size: 10px; }
.esw-presets small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; }
.esw-presets button.active { border-color: var(--color-primary); background: var(--color-primary-soft); }

.esw-field {
  display: grid;
  gap: 4px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.esw-field input,
.esw-field select,
.esw-pin-grid input {
  width: 100%;
  min-height: 30px;
  min-width: 0;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  outline: none;
  color: var(--color-text);
  background: var(--color-bg);
  font: inherit;
  font-size: 9px;
}

.esw-pin-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.esw-pin-grid label {
  display: grid;
  gap: 4px;
  color: var(--color-text-secondary);
  font-size: 8px;
}

.esw-pin-grid input { font-family: var(--font-mono); }

.esw-check {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.4;
  cursor: pointer;
}

.esw-exports {
  align-content: start;
}

.esw-primary {
  min-height: 34px;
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

.esw-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.esw-export-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.esw-export-row button,
.esw-code-card header button {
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

.esw-exports p {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.5;
}

.esw-exports code { font-family: var(--font-mono); }

.esw-main {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(260px, 0.9fr) minmax(240px, 1.1fr);
  gap: 8px;
  padding: 8px;
  overflow: hidden;
  background: var(--surface-canvas);
}

.esw-device-stage {
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 7px;
}

.esw-device-card {
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 10px;
  padding: 12px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background:
    radial-gradient(circle at 78% 20%, rgba(47, 155, 130, 0.12), transparent 36%),
    var(--color-surface);
}

.esw-device-card > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.esw-device-identity {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.esw-device-mark {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
  color: #fff;
  background: var(--color-primary);
}

.esw-device-identity small,
.esw-device-identity strong { display: block; }
.esw-device-identity small { color: var(--color-text-tertiary); font-size: 8px; }
.esw-device-identity strong { margin-top: 1px; font-size: 13px; }

.esw-connectivity {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 7px;
  border-radius: var(--radius-sm);
  color: var(--color-success);
  background: color-mix(in srgb, var(--color-success) 11%, var(--color-surface));
  font-size: 9px;
  white-space: nowrap;
}

.esw-connectivity.offline {
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 12%, var(--color-surface));
}

.esw-relay-showcase {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(150px, 0.85fr) minmax(200px, 1.15fr);
  align-items: center;
  gap: 16px;
}

.esw-big-switch {
  min-height: 130px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-bg) 78%, var(--color-surface) 22%);
  cursor: pointer;
}

.esw-big-switch > span {
  width: 62px;
  height: 32px;
  padding: 4px;
  border-radius: 999px;
  background: #a4b2b9;
  transition: background 180ms ease;
}

.esw-big-switch > span i {
  width: 24px;
  height: 24px;
  display: block;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: 0 2px 6px rgba(25, 42, 50, 0.28);
  transition: transform 180ms ease;
}

.esw-big-switch strong { color: var(--color-text); font-family: var(--font-mono); font-size: 15px; }
.esw-big-switch small { font-size: 8px; }
.esw-relay-showcase.on .esw-big-switch { border-color: var(--color-primary-ring); background: var(--color-primary-soft); }
.esw-relay-showcase.on .esw-big-switch > span { background: var(--color-primary); }
.esw-relay-showcase.on .esw-big-switch > span i { transform: translateX(30px); }

.esw-state-facts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-border);
}

.esw-state-facts > div {
  min-width: 0;
  padding: 9px 10px;
  background: var(--color-surface);
}

.esw-state-facts span,
.esw-state-facts strong { display: block; }
.esw-state-facts span { color: var(--color-text-tertiary); font-size: 8px; }
.esw-state-facts strong { margin-top: 2px; overflow: hidden; font-family: var(--font-mono); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }

.esw-sim-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.esw-sim-controls button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.esw-sim-controls button:hover:not(:disabled) { color: var(--color-primary); border-color: var(--color-primary); }
.esw-sim-controls button:disabled { opacity: 0.42; cursor: not-allowed; }
.esw-sim-controls button.is-ghost { margin-left: auto; }

.esw-event-log {
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.esw-event-log header span,
.esw-event-log header strong { display: block; }
.esw-event-log header span { color: var(--color-text-tertiary); font-size: 8px; }
.esw-event-log header strong { margin-top: 1px; overflow: hidden; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.esw-event-log > div { min-width: 0; display: flex; gap: 4px; overflow: hidden; }
.esw-event-log > div span { flex: 0 0 auto; padding: 3px 6px; border-radius: var(--radius-xs); color: var(--color-text-secondary); background: var(--color-bg); font-size: 8px; }

.esw-lower {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(220px, 0.85fr);
  gap: 8px;
}

.esw-code-card,
.esw-check-card,
.esw-bom-card {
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

.esw-code-card header,
.esw-check-card header,
.esw-bom-card header { flex: none; }
.esw-code-card header strong,
.esw-check-card header strong,
.esw-bom-card header strong { display: block; margin-top: 1px; font-size: 10px; }

.esw-code-card pre {
  min-height: 0;
  flex: 1;
  margin: 5px 0 0;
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

.esw-info-column {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 8px;
}

.esw-check-list,
.esw-bom-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
}

.esw-check-list > div {
  min-height: 28px;
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 3px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
  font-size: 9px;
}

.esw-check-list .is-pass svg { color: var(--color-success); }
.esw-check-list .is-warn svg { color: var(--color-warning); }
.esw-check-list .is-error svg { color: var(--color-danger); }
.esw-check-list span { color: var(--color-text-secondary); }
.esw-check-list strong { font-size: 8px; text-align: right; }

.esw-bom-list > div {
  display: grid;
  grid-template-columns: 25px minmax(0, 1fr);
  gap: 5px;
  padding: 4px 2px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 64%, transparent);
}

.esw-bom-list > div > span { color: var(--color-primary); font-family: var(--font-mono); font-size: 8px; }
.esw-bom-list strong,
.esw-bom-list small { display: block; }
.esw-bom-list strong { font-size: 8px; }
.esw-bom-list small { margin-top: 1px; color: var(--color-text-tertiary); font-size: 7px; line-height: 1.3; }

@media (max-width: 1120px) {
  .esw-layout { grid-template-columns: 246px minmax(0, 1fr); }
  .esw-main { grid-template-rows: minmax(245px, 0.9fr) minmax(225px, 1.1fr); }
  .esw-lower { grid-template-columns: 1fr 200px; }
  .esw-relay-showcase { grid-template-columns: 150px minmax(0, 1fr); gap: 9px; }
  .esw-event-log { grid-template-columns: 175px minmax(0, 1fr); }
}
</style>
