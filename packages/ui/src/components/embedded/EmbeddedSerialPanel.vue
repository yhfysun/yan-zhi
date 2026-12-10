<script setup lang="ts">
/**
 * 嵌入式串口面板（应用内，无驱动 / 无管理员权限即可跑）。
 *
 * 用共享层 SerialSession 跑课程实验：
 *  - simulated-device：打开即按 deviceFrames 上报，发送命中 deviceReplies 得回包。
 *  - virtual-loopback：自己发的帧原样回环收到。
 * 面板只做「显示 + 发送 + 判分 + 证据」，字节进出不经服务端；真实串口属 P1。
 *
 * 硬约束：同一会话只有一个写者（open 后 acquireWriter('user')）；坏帧不静默丢弃，
 * 界面标注校验不符与偏移；证据只带摘要（buildEmbeddedEvidence 内部用 serialSummaryOf）。
 */
import { ref, computed, onBeforeUnmount, watch } from 'vue';
import {
  SerialSession,
  buildEmbeddedEvidence,
  evalCheck,
  formatAscii,
  formatHex,
  looksLikeHex,
  EMBEDDED_COURSE_PACKAGE_ID,
  type EmbeddedLessonExperiment,
  type EmbeddedLessonEvidence,
  type SerialFrame,
} from '@yan-zhi/shared';

const props = defineProps<{
  experiment: EmbeddedLessonExperiment;
  lessonId?: string;
}>();

const emit = defineEmits<{
  (e: 'recorded', evidence: EmbeddedLessonEvidence): void;
}>();

const WRITER_ID = 'user';

const session = ref<SerialSession | null>(null);
const isOpen = ref(false);
const displayMode = ref<'ascii' | 'hex'>('hex');
const paused = ref(false);
const autoScroll = ref(true);
const timestamped = ref(true);
const draft = ref('');
const sendHistory = ref<string[]>([]);
const manualChecks = ref<Record<string, boolean>>({});
const lastEvidence = ref<EmbeddedLessonEvidence | null>(null);
const errorText = ref('');
const logEl = ref<HTMLElement | null>(null);

/** 显示帧（暂停时冻结，但底层 session 仍在记录，证据用全量）。 */
const displayed = ref<SerialFrame[]>([]);

function fmtTime(at: number): string {
  const d = new Date(at);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function renderBytes(frame: SerialFrame): string {
  return displayMode.value === 'hex' ? formatHex(frame.bytes) : formatAscii(frame.bytes);
}

function appendFrame(frame: SerialFrame) {
  if (paused.value) return;
  displayed.value.push(frame);
  if (displayed.value.length > 2000) displayed.value.splice(0, displayed.value.length - 2000);
  if (autoScroll.value) {
    requestAnimationFrame(() => {
      if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight;
    });
  }
}

function open() {
  const s = new SerialSession({
    transport: props.experiment.transport,
    deviceFrames: props.experiment.deviceFrames,
    deviceReplies: props.experiment.deviceReplies,
  });
  s.subscribe(appendFrame);
  s.openSession();
  s.acquireWriter(WRITER_ID);
  session.value = s;
  isOpen.value = true;
  errorText.value = '';
  displayed.value = [];
  // openSession 里的 deviceFrames 是同步 push 的，subscribe 之前已发生 → 先补一次全量渲染
  for (const frame of s.frames) if (!displayed.value.includes(frame)) appendFrame(frame);
  lastEvidence.value = null;
}

function close() {
  session.value?.closeSession();
  isOpen.value = false;
}

function clearScreen() {
  displayed.value = [];
  session.value?.clear();
}

function resumeDisplay() {
  paused.value = false;
  const s = session.value;
  if (s) displayed.value = [...s.frames];
}

function togglePause() {
  if (paused.value) resumeDisplay();
  else paused.value = true;
}

function doSend(payload: string) {
  const s = session.value;
  const text = payload.trim();
  if (!s || !isOpen.value) {
    errorText.value = '会话未打开，无法发送。';
    return;
  }
  if (!text) {
    errorText.value = '发送内容为空。';
    return;
  }
  if (looksLikeHex(text) && !/^[0-9a-fA-F\s,:-]+$/.test(text)) {
    errorText.value = 'HEX 含非法字符。';
    return;
  }
  const result = s.write(WRITER_ID, text);
  if (!result.ok) {
    errorText.value =
      result.reason === 'not-writer' ? '当前不是写者（同一串口同一时间只有一个写者）。' :
      result.reason === 'bad-payload' ? 'payload 非法，无法编码为字节。' :
      '会话已关闭。';
    return;
  }
  errorText.value = '';
  sendHistory.value = [text, ...sendHistory.value.filter((x) => x !== text)].slice(0, 20);
  draft.value = '';
}

function framePassed(checkKind: 'frame-received' | 'frame-sent', expect: string): boolean {
  const s = session.value;
  if (!s) return false;
  return evalCheck(
    { id: '_probe', title: '', kind: checkKind, expect },
    s.frames,
  );
}

/** 实时检查结论：auto 走帧判定，manual 走勾选。 */
const checkResults = computed(() =>
  props.experiment.checks.map((check) => {
    const passed = check.kind === 'manual'
      ? manualChecks.value[check.id] === true
      : isOpen.value && framePassed(check.kind as 'frame-received' | 'frame-sent', check.expect ?? '');
    return { check, passed };
  }),
);

const allPassed = computed(() => checkResults.value.length > 0 && checkResults.value.every((c) => c.passed));

function buildLogDigest(): string {
  const s = session.value;
  if (!s) return '';
  return `${props.experiment.experimentId}:${s.frames.length}`;
}

function record() {
  const s = session.value;
  if (!s) return;
  const evidence = buildEmbeddedEvidence(
    props.experiment,
    s.frames,
    {
      coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
      lessonId: props.lessonId || props.experiment.experimentId,
      manualChecks: manualChecks.value,
      board: props.experiment.boardProfileId,
      buildLogDigest: buildLogDigest(),
      flashResult: 'skipped',
    },
  );
  lastEvidence.value = evidence;
  emit('recorded', evidence);
}

// 切换实验时重置为关闭态
watch(() => props.experiment.experimentId, () => {
  close();
  manualChecks.value = {};
  sendHistory.value = [];
  displayed.value = [];
  errorText.value = '';
});

onBeforeUnmount(() => {
  session.value?.closeSession();
});
</script>

<template>
  <section class="esp">
    <header class="esp-head">
      <div class="esp-title">
        <strong>{{ experiment.title }}</strong>
        <span class="esp-transport">{{ experiment.transport }}</span>
      </div>
      <div class="esp-actions">
        <button class="esp-btn" :disabled="isOpen" @click="open">打开串口</button>
        <button class="esp-btn" :disabled="!isOpen" @click="close">关闭</button>
        <button class="esp-btn" :disabled="!isOpen" @click="togglePause">{{ paused ? '继续显示' : '暂停显示' }}</button>
        <button class="esp-btn" :disabled="!isOpen" @click="clearScreen">清屏</button>
      </div>
    </header>

    <p class="esp-brief">{{ experiment.brief }}</p>

    <div class="esp-toolbar">
      <label class="esp-toggle">
        <span>显示</span>
        <select v-model="displayMode">
          <option value="hex">HEX</option>
          <option value="ascii">ASCII</option>
        </select>
      </label>
      <label class="esp-check"><input v-model="timestamped" type="checkbox" /> 时间戳</label>
      <label class="esp-check"><input v-model="autoScroll" type="checkbox" /> 自动滚动</label>
      <span class="esp-count">帧 {{ displayed.length }}</span>
    </div>

    <div ref="logEl" class="esp-log">
      <div
        v-for="frame in displayed"
        :key="frame.seq"
        class="esp-frame"
        :class="[
          frame.direction === 'tx' ? 'is-tx' : 'is-rx',
          frame.parsed && !frame.parsed.ok ? 'is-bad' : '',
        ]"
      >
        <span v-if="timestamped" class="esp-time">{{ fmtTime(frame.at) }}</span>
        <span class="esp-dir">{{ frame.direction === 'tx' ? '↑' : '↓' }}</span>
        <span class="esp-src">{{ frame.source }}</span>
        <code class="esp-bytes">{{ renderBytes(frame) }}</code>
        <span
          v-if="frame.parsed && !frame.parsed.ok"
          class="esp-bad"
          :title="frame.parsed.reason"
        >坏帧@{{ frame.parsed.failureOffset ?? 0 }}/{{ frame.parsed.failureLength ?? frame.bytes.length }}：{{ frame.parsed.reason }}</span>
      </div>
      <div v-if="!displayed.length" class="esp-empty">暂无帧。点「打开串口」，模拟设备会按脚本上报。</div>
    </div>

    <div class="esp-send">
      <div v-if="experiment.sendFrames.length" class="esp-presets">
        <button
          v-for="preset in experiment.sendFrames"
          :key="preset.label"
          class="esp-btn esp-btn-preset"
          :disabled="!isOpen"
          @click="doSend(preset.payload)"
        >{{ preset.label }}</button>
      </div>
      <div class="esp-send-row">
        <input
          v-model="draft"
          class="esp-input"
          placeholder="输入 HEX（空格分隔）或 ASCII 文本后发送"
          @keyup.enter="doSend(draft)"
        />
        <button class="esp-btn esp-btn-primary" :disabled="!isOpen" @click="doSend(draft)">发送</button>
      </div>
      <div v-if="sendHistory.length" class="esp-history">
        <span class="esp-history-label">历史</span>
        <button
          v-for="(item, idx) in sendHistory"
          :key="idx"
          class="esp-history-chip"
          :disabled="!isOpen"
          @click="doSend(item)"
        >{{ item }}</button>
      </div>
      <p v-if="errorText" class="esp-error">{{ errorText }}</p>
    </div>

    <div class="esp-checks">
      <div class="esp-checks-title">
        实验检查（{{ checkResults.filter((c) => c.passed).length }}/{{ checkResults.length }}）
        <span v-if="allPassed" class="esp-pass">全部通过</span>
      </div>
      <ul>
        <li v-for="{ check, passed } in checkResults" :key="check.id" :class="passed ? 'ok' : 'no'">
          <span class="esp-mark">{{ passed ? '✓' : '○' }}</span>
          <div>
            <div>{{ check.title }}</div>
            <label v-if="check.kind === 'manual'" class="esp-manual">
              <input v-model="manualChecks[check.id]" type="checkbox" />
              我确认：{{ check.note || '已手动核对' }}
            </label>
            <code v-else-if="check.expect" class="esp-expect">期望 {{ check.expect }}</code>
          </div>
        </li>
      </ul>
      <button class="esp-btn esp-btn-record" :disabled="!isOpen" @click="record">
        生成并提交实验证据
      </button>
      <div v-if="lastEvidence" class="esp-evidence" :class="lastEvidence.status">
        结果 {{ lastEvidence.status }} ｜ {{ lastEvidence.serialSummary }}
      </div>
    </div>
  </section>
</template>

<style scoped>
.esp { display: flex; flex-direction: column; gap: 10px; height: 100%; }
.esp-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.esp-title { display: flex; align-items: baseline; gap: 8px; }
.esp-transport { font-size: 12px; color: var(--el-text-color-secondary); border: 1px solid var(--el-border-color); border-radius: 4px; padding: 1px 6px; }
.esp-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.esp-brief { margin: 0; color: var(--el-text-color-regular); font-size: 13px; }
.esp-toolbar { display: flex; align-items: center; gap: 14px; font-size: 12px; color: var(--el-text-color-secondary); flex-wrap: wrap; }
.esp-toggle { display: flex; align-items: center; gap: 6px; }
.esp-toggle select { height: 30px; }
.esp-check { display: flex; align-items: center; gap: 4px; }
.esp-count { margin-left: auto; }
.esp-log { flex: 1; min-height: 180px; overflow: auto; background: #0f1115; color: #d6e2ff; border-radius: 8px; padding: 8px; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
.esp-frame { display: flex; gap: 8px; align-items: baseline; padding: 2px 0; border-bottom: 1px solid rgba(255,255,255,0.05); }
.esp-frame.is-tx .esp-dir { color: #7fd1b9; }
.esp-frame.is-rx .esp-dir { color: #8fb8ff; }
.esp-frame.is-bad .esp-bytes { color: #ff9a9a; }
.esp-time { color: #6b7480; }
.esp-src { color: #8a94a6; min-width: 56px; }
.esp-bytes { flex: 1; word-break: break-all; }
.esp-bad { color: #ff9a9a; font-size: 11px; }
.esp-empty { color: #6b7480; padding: 16px; text-align: center; }
.esp-send { display: flex; flex-direction: column; gap: 8px; }
.esp-presets { display: flex; gap: 6px; flex-wrap: wrap; }
.esp-send-row { display: flex; gap: 8px; }
.esp-input { flex: 1; height: 34px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--el-border-color); }
.esp-history { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.esp-history-label { font-size: 12px; color: var(--el-text-color-secondary); }
.esp-history-chip { font-size: 12px; padding: 2px 8px; border-radius: 12px; border: 1px solid var(--el-border-color); background: transparent; cursor: pointer; font-family: ui-monospace, monospace; }
.esp-error { margin: 0; color: #f56c6c; font-size: 12px; }
.esp-btn { min-height: 32px; padding: 0 12px; border-radius: 6px; border: 1px solid var(--el-border-color); background: var(--el-fill-color-blank); cursor: pointer; }
.esp-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.esp-btn-primary { background: var(--el-color-primary); color: #fff; border-color: var(--el-color-primary); }
.esp-btn-preset { font-family: ui-monospace, monospace; font-size: 12px; }
.esp-checks { border-top: 1px solid var(--el-border-color-lighter); padding-top: 8px; }
.esp-checks-title { font-weight: 600; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
.esp-pass { color: #67c23a; font-size: 12px; }
.esp-checks ul { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.esp-checks li { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; }
.esp-checks li.ok .esp-mark { color: #67c23a; }
.esp-checks li.no .esp-mark { color: var(--el-text-color-secondary); }
.esp-mark { width: 16px; }
.esp-manual { font-size: 12px; color: var(--el-text-color-secondary); display: flex; gap: 4px; align-items: center; }
.esp-expect { font-size: 12px; color: var(--el-text-color-secondary); }
.esp-btn-record { align-self: flex-start; }
.esp-evidence { font-size: 12px; padding: 6px 8px; border-radius: 6px; background: var(--el-fill-color-light); }
.esp-evidence.simulated-pass, .esp-evidence.real-pass { color: #67c23a; }
.esp-evidence.failed { color: #f56c6c; }
</style>
