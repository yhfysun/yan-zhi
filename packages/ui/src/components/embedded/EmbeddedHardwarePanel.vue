<script setup lang="ts">
/**
 * 嵌入式「真机工作台」（P1/P2）。桌面端 /embedded 的硬件面。
 *
 * 与模拟面板（EmbeddedSerialPanel）互补：模拟走前端 SerialSession，真机走服务端
 * serial-bridge —— 前端只 POST 打开/写、GET 轮询帧、POST 关闭，绝不碰本机串口或命令。
 *
 * 能力（对应方案 §十 P1/P2 通过条件）：
 *  · 板卡选择（含 stc89c52），按工具链探测 → 编译 → 烧录（烧录需二次确认；keil 走人工提示）；
 *  · 真实串口枚举/打开/收发/断开；TCP 远程实验台桥（ser2net/ESP32 串口转 TCP）；
 *  · 多通道曲线（帧负载按 ChannelSpec 取数）+ CSV 导出；
 *  · 完整串口日志只留服务器，前端「同步证据」仅回写摘要到服务器 + 本地课程桥。
 */
import { ref, computed, onUnmounted } from 'vue';
import {
  EMBEDDED_BOARD_PROFILES,
  embeddedBoardProfileOf,
  buildCurveSeries,
  buildCurvePoints,
  curveReadoutAt,
  framesToCsv,
  validateFrameSpec,
  parseByteInput,
  assembleFrameWithSpec,
  DEFAULT_GENERIC_FRAME_SPEC,
  describeFrame,
  buildTroubleshootingContext,
  matchFaultCases,
  type GenericFrameSpec,
  type SerialFrame,
  type EmbeddedLessonEvidence,
} from '@yan-zhi/shared';
import {
  embeddedBoards,
  embeddedPorts,
  embeddedDetect,
  embeddedBuild,
  embeddedFlash,
  embeddedErase,
  embeddedCoreInstall,
  embeddedReport,
  embeddedOpenSerial,
  embeddedWrite,
  embeddedFrames,
  embeddedClose,
  embeddedPushEvidence,
  type EmbeddedBoardDto,
  type EmbeddedFrameDto,
  type EmbeddedToolchainDto,
} from '../../api/embedded';
import { recordEmbeddedEvidence } from '../../stores/embedded';

const props = defineProps<{ coursePackageId?: string; lessonId?: string; experimentId?: string }>();
const emit = defineEmits<{ (e: 'synced', value: EmbeddedLessonEvidence): void }>();

const boards = ref<EmbeddedBoardDto[]>([]);
const boardId = ref('esp32-s3');
const ports = ref<string[]>([]);
const portsHint = ref('');
const port = ref('');
const baud = ref(115200);
const busy = ref(false);
const log = ref<string[]>([]);
const toolResult = ref<EmbeddedToolchainDto | null>(null);
const manualFlash = ref(false);

const kind = ref<'serial' | 'tcp'>('serial');
const host = ref('127.0.0.1');
const tcpPort = ref(23);
const token = ref('');
const useTls = ref(false);
const heartbeatSec = ref(15);
const sessionId = ref('');
const sessionLabel = ref('');
const frames = ref<EmbeddedFrameDto[]>([]);
const payload = ref('');
const reconnectable = ref(false);
let pollTimer: ReturnType<typeof setInterval> | null = null;

// §2.3 core 安装引导：默认填当前板 FQBN 前缀（vendor:arch）。
const coreRef = ref('');
const curveChannelDef = ref('0,1'); // 默认取负载第 0、1 字节为两通道
const boardProfile = computed(() => embeddedBoardProfileOf(boardId.value));
const needsProject = computed(() => boardProfile.value?.toolchain !== 'keil-c51');

// §3.3 曲线实时化
const paused = ref(false);
const zoomMs = ref(0);
const cursorMs = ref<number | null>(null);
// §3.1 自定义帧规格编辑器
const specStart = ref('0xAA');
const specLenOff = ref('1');
const specCmdOff = ref('2');
const specCrc = ref<'none' | 'sum8' | 'crc8'>('sum8');
// §3.2 协议展开 / §2.4 AI 排障 / §4.3 报告
const expandedSeq = ref<number | null>(null);
const aiHint = ref<{ suggestions: string[]; faultCases: Array<{ id: string; cause: string; fix: string }> } | null>(null);
const reportSummary = ref('');

function say(line: string): void {
  log.value = [`${new Date().toLocaleTimeString()} · ${line}`, ...log.value].slice(0, 80);
}

function fail(err: { error?: string; status?: number }): string {
  return err?.error || `请求失败${err?.status ? `（${err.status}）` : ''}`;
}

async function loadBoards(): Promise<void> {
  const res = await embeddedBoards();
  if ('error' in res) { say(`板卡加载失败：${fail(res)}`); return; }
  boards.value = res.data.boards;
}

async function loadPorts(): Promise<void> {
  const res = await embeddedPorts();
  if ('error' in res) { say(`端口枚举失败：${fail(res)}`); return; }
  ports.value = res.data.ports.map((p) => p.path);
  portsHint.value = res.data.hint ?? '';
  if (!port.value && ports.value[0]) port.value = ports.value[0];
  say(`枚举到 ${ports.value.length} 个串口${ports.value.length ? '' : '（无，或需装 serialport/驱动）'}`);
}

async function runDetect(): Promise<void> {
  busy.value = true;
  const res = await embeddedDetect(boardId.value);
  busy.value = false;
  if ('error' in res) { toolResult.value = null; say(`探测失败：${fail(res)}`); return; }
  toolResult.value = res.data;
  say(`探测：${res.data.kind}${res.data.detail ? ` · ${res.data.detail.slice(0, 60)}` : ''}`);
}

async function runBuild(): Promise<void> {
  const projectName = port.value || 'lesson';
  busy.value = true;
  const res = await embeddedBuild({ boardId: boardId.value, project: projectName });
  busy.value = false;
  if ('error' in res) { toolResult.value = null; say(`编译失败：${fail(res)}`); return; }
  toolResult.value = res.data;
  manualFlash.value = false;
  if (res.data.kind === 'manual-required') manualFlash.value = true;
  say(`编译：${res.data.ok ? '成功' : `失败(${res.data.kind})`}`);
}

async function runFlash(): Promise<void> {
  if (!port.value) { say('烧录需先选择串口'); return; }
  // 方案红线：烧录/擦除必须显式确认。
  // eslint-disable-next-line no-alert
  if (typeof window !== 'undefined' && !window.confirm(`确认向 ${port.value}（${boardProfile.value?.chip}）烧录固件？这会改写板卡闪存。`)) {
    say('已取消烧录');
    return;
  }
  busy.value = true;
  const res = await embeddedFlash({ boardId: boardId.value, port: port.value, baud: baud.value, confirm: true });
  busy.value = false;
  if ('error' in res) { toolResult.value = null; say(`烧录失败：${fail(res)}`); return; }
  toolResult.value = res.data;
  manualFlash.value = res.data.kind === 'manual-required';
  say(`烧录：${res.data.kind}`);
}

function startPoll(): void {
  stopPoll();
  pollTimer = setInterval(async () => {
    if (!sessionId.value) return;
    const since = frames.value.length ? frames.value[frames.value.length - 1].seq : 0;
    const res = await embeddedFrames(sessionId.value, since);
    if ('error' in res) return;
    if (!paused.value && res.data.frames.length) frames.value = [...frames.value, ...res.data.frames].slice(-5000);
    if (res.data.closed) {
      void stopPoll();
      sessionId.value = '';
      // §1.3 明确恢复：桥端断开不自动重开，仅给出「重连」入口与断线摘要。
      if (res.data.reconnectable) { reconnectable.value = true; say(`连接断开${res.data.lastSummary ? `（${res.data.lastSummary}）` : ''}，可点「重连」显式恢复`); }
      else say('会话已在服务器侧断开');
    }
  }, 700);
}

function stopPoll(): void {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

function tcpOpenReq(): { kind: 'tcp'; host: string; tcpPort: number; token?: string; tls?: boolean; heartbeatMs?: number; reconnect?: boolean } {
  return {
    kind: 'tcp',
    host: host.value,
    tcpPort: tcpPort.value,
    ...(token.value ? { token: token.value } : {}),
    ...(useTls.value ? { tls: true } : {}),
    ...(heartbeatSec.value > 0 ? { heartbeatMs: heartbeatSec.value * 1000 } : {}),
    reconnect: true,
  };
}

async function openSession(): Promise<void> {
  stopPoll();
  frames.value = [];
  reconnectable.value = false;
  expandedSeq.value = null;
  cursorMs.value = null;
  busy.value = true;
  const req = kind.value === 'serial'
    ? { kind: 'serial' as const, port: port.value, baud: baud.value }
    : tcpOpenReq();
  const res = await embeddedOpenSerial(req);
  busy.value = false;
  if ('error' in res) { say(`打开失败：${fail(res)}`); return; }
  sessionId.value = res.data.sessionId;
  sessionLabel.value = res.data.label;
  startPoll();
  say(`已连接 ${res.data.kind}:${res.data.label}`);
}

/** §1.3 断线显式重连（不自动；用户点一下复用同一端点参数）。 */
async function reconnectSession(): Promise<void> {
  reconnectable.value = false;
  await openSession();
}

async function closeSession(): Promise<void> {
  if (!sessionId.value) return;
  const res = await embeddedClose(sessionId.value);
  stopPoll();
  if ('error' in res) { say(`关闭异常：${fail(res)}`); }
  else say(`已断开，摘要：${res.data.summary}`);
  sessionId.value = '';
}

async function send(): Promise<void> {
  if (!sessionId.value || !payload.value) return;
  const res = await embeddedWrite(sessionId.value, payload.value);
  if ('error' in res) { say(`发送失败：${fail(res)}`); return; }
  payload.value = '';
}

/** DTO 帧 → shared SerialFrame（还原字节），供曲线与 CSV 复用共享层实现。 */
function toSerialFrames(source: readonly EmbeddedFrameDto[] = frames.value): SerialFrame[] {
  return source.map((f) => ({
    seq: f.seq,
    at: f.at,
    direction: f.direction === 'rx' ? 'rx' : 'tx',
    source: f.source === 'user' ? 'user' : 'device',
    bytes: hexToBytes(f.hex),
  }));
}

function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/[\s,:-]/g, '');
  const out = new Uint8Array(Math.floor(cleaned.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

const channelSpecs = computed(() => curveChannelDef.value
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
  .map((s, i) => ({ name: `CH${i + 1}`, offset: Number(s) || 0, width: 1 as const })));

const curve = computed(() => buildCurveSeries(toSerialFrames(), channelSpecs.value));

const curvePaths = computed(() => {
  const { t, channels } = curve.value;
  const names = Object.keys(channels).filter((n) => channels[n].length > 1);
  if (!names.length || t.length < 2) return [] as { name: string; d: string }[];
  return names.map((name) => {
    const vals = channels[name];
    const max = Math.max(...vals, 1);
    const min = Math.min(...vals, 0);
    const range = max - min || 1;
    const stepX = 320 / (vals.length - 1 || 1);
    const d = vals.map((v, i) => `${(i * stepX).toFixed(1)},${(70 - ((v - min) / range) * 70).toFixed(1)}`).join(' ');
    return { name, d: `M${d}` };
  });
});

// ── §3.3 曲线实时化：缩放窗口 + 游标读数 ──
const curvePts = computed(() => {
  const all = toSerialFrames();
  if (!all.length) return buildCurvePoints(all, channelSpecs.value).points;
  const maxAt = all[all.length - 1].at;
  const win = zoomMs.value > 0 ? all.filter((f) => f.at >= maxAt - zoomMs.value) : all;
  return buildCurvePoints(win, channelSpecs.value).points;
});

const cursorReadout = computed(() => {
  if (cursorMs.value === null || !curvePts.value.length) return null;
  const r = curveReadoutAt(curvePts.value, cursorMs.value);
  if (!r) return null;
  return { t: r.t, values: r.values.map((v, i) => `CH${i + 1}=${Number.isFinite(v) ? v : '—'}`).join('  ') };
});

function setCursor(evt: MouseEvent): void {
  const svg = evt.currentTarget as SVGSVGElement | null;
  const pts = curvePts.value;
  if (!svg || !pts.length) return;
  const rect = svg.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (evt.clientX - rect.left) / (rect.width || 1)));
  cursorMs.value = Math.round(frac * (pts[pts.length - 1].t || 1));
}

function exportCsv(): void {
  const csv = framesToCsv(toSerialFrames());
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `embedded-serial-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  say('已导出 CSV');
}

// ── §3.1 自定义帧规格编辑器 ──
const editorSpec = computed<GenericFrameSpec>(() => ({
  startByte: parseByteInput(specStart.value) ?? DEFAULT_GENERIC_FRAME_SPEC.startByte,
  lengthOffset: parseByteInput(specLenOff.value) ?? DEFAULT_GENERIC_FRAME_SPEC.lengthOffset,
  commandOffset: parseByteInput(specCmdOff.value) ?? DEFAULT_GENERIC_FRAME_SPEC.commandOffset,
  crc: specCrc.value,
}));
const specErrors = computed(() => validateFrameSpec(editorSpec.value));

function tryAssemble(): void {
  if (specErrors.value.length) { say(`帧规格无效：${specErrors.value[0]}`); return; }
  payload.value = assembleFrameWithSpec(0x10, new Uint8Array(0), editorSpec.value);
  say('已按帧规格试组一帧（命令 0x10）填入发送框');
}

// ── §3.2 协议字段级展开 ──
const expanded = computed(() => {
  if (expandedSeq.value === null) return null;
  const f = frames.value.find((x) => x.seq === expandedSeq.value);
  if (!f) return null;
  return { seq: f.seq, ...describeFrame(hexToBytes(f.hex)) };
});

function toggleExpand(seq: number): void {
  expandedSeq.value = expandedSeq.value === seq ? null : seq;
}

// ── §2.4 AI 排障联动（本地脱敏：上下文 + 故障案例） ──
function runTroubleshoot(): void {
  const profile = boardProfile.value;
  const tr = toolResult.value;
  if (!profile || !tr) { say('先执行一次探测/编译/烧录，再点排障'); return; }
  const ctx = buildTroubleshootingContext(profile, { action: tr.action, ok: tr.ok, kind: tr.kind, message: tr.message });
  aiHint.value = { suggestions: [...ctx.suggestions], faultCases: matchFaultCases(ctx).map((c) => ({ id: c.id, cause: c.cause, fix: c.fix })) };
  say(`排障：${ctx.kind}${ctx.suggestions.length ? ` · ${ctx.suggestions[0]}` : ''}`);
}

// ── §4.3 掌握度报告 ──
async function runReport(): Promise<void> {
  const res = await embeddedReport(props.coursePackageId || '嵌入式开发');
  if ('error' in res) { say(`报告失败：${fail(res)}`); return; }
  reportSummary.value = res.data.summary;
  say('已生成学习报告');
}

/** §6.2 全片擦除：显式确认 + 后端审计（esp-idf 可自动，其余引导专用工具/人工）。 */
async function runErase(): Promise<void> {
  // eslint-disable-next-line no-alert
  if (typeof window !== 'undefined' && !window.confirm(`确认擦除 ${boardProfile.value?.chip} 全片闪存？此操作不可逆。`)) {
    say('已取消擦除');
    return;
  }
  busy.value = true;
  const res = await embeddedErase({ boardId: boardId.value, port: port.value || undefined, confirm: true });
  busy.value = false;
  if ('error' in res) { say(`擦除失败：${fail(res)}`); return; }
  toolResult.value = res.data;
  say(`擦除：${res.data.ok ? '完成' : res.data.kind}`);
}

/** §2.3 一键装 core：默认装当前板 FQBN 前缀（vendor:arch）。 */
async function runCoreInstall(): Promise<void> {
  const ref = coreRef.value || arduinoFqbnPrefixFromBoard();
  if (!ref) { say('该板非 arduino-cli 路线，无需 core 安装'); return; }
  busy.value = true;
  const res = await embeddedCoreInstall({ ref });
  busy.value = false;
  if ('error' in res) { say(`core 安装失败：${fail(res)}`); return; }
  const last = res.data.steps[res.data.steps.length - 1];
  say(`core ${ref}：${res.data.ok ? '安装成功' : `失败(${last?.digest.slice(0, 60) ?? '执行异常'})`}`);
}

function arduinoFqbnPrefixFromBoard(): string {
  const m = /--fqbn\s+([A-Za-z0-9][A-Za-z0-9_.-]*:[A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(boardProfile.value?.buildCommandTemplate ?? '');
  return m ? m[1] : '';
}

async function syncEvidence(): Promise<void> {
  const coursePackageId = props.coursePackageId || '嵌入式开发';
  const lessonId = props.lessonId || 'hardware';
  const experimentId = props.experimentId || 'embedded-real-serial';
  const rx = frames.value.filter((f) => f.direction === 'rx').length;
  const tx = frames.value.filter((f) => f.direction === 'tx').length;
  const evidence: EmbeddedLessonEvidence = {
    coursePackageId,
    lessonId,
    experimentId,
    status: rx > 0 ? 'real-pass' : 'failed',
    toolchain: boardProfile.value?.toolchain ?? '',
    board: boardProfile.value?.id ?? '',
    flashResult: manualFlash.value ? 'skipped' : 'passed',
    serialSummary: `rx=${rx} tx=${tx}（真机串口）`,
    checks: [{ id: 'real-rx', passed: rx > 0, note: rx > 0 ? '收到真机数据' : '未收到数据' }],
    recordedAt: Date.now(),
  };
  recordEmbeddedEvidence(evidence);
  emit('synced', evidence);
  const res = await embeddedPushEvidence(evidence);
  if ('error' in res) say(`证据同步失败：${fail(res)}`);
  else say('证据已同步到服务器');
}

void loadBoards();

onUnmounted(() => {
  stopPoll();
  if (sessionId.value) void embeddedClose(sessionId.value);
});
</script>

<template>
  <div class="ehp">
    <div class="ehp-col">
      <div class="ehp-h">板卡与工具链</div>
      <label class="ehp-field">
        <span>目标板</span>
        <select v-model="boardId">
          <option v-for="b in (boards.length ? boards : EMBEDDED_BOARD_PROFILES.map((x) => ({ id: x.id, chip: x.chip } as EmbeddedBoardDto)))" :key="b.id" :value="b.id">
            {{ b.chip }}
          </option>
        </select>
      </label>
      <div class="ehp-req" v-if="boardProfile">{{ boardProfile.requirements.join(' · ') }}</div>
      <div class="ehp-btns">
        <button :disabled="busy" @click="runDetect">探测工具链</button>
        <button v-if="needsProject" :disabled="busy" @click="runBuild">编译</button>
        <button :disabled="busy" @click="runFlash">烧录（需确认）</button>
        <button :disabled="busy" class="danger" @click="runErase">擦除（需确认）</button>
      </div>
      <div class="ehp-field core">
        <span>装核心</span>
        <input v-model="coreRef" :placeholder="arduinoFqbnPrefixFromBoard() || 'arduino-cli core（如 STM32:stm32）'" />
        <button class="ehp-mini" :disabled="busy" @click="runCoreInstall">core 安装</button>
      </div>
      <div v-if="manualFlash" class="ehp-warn">
        {{ boardProfile?.chip }} 的下载由图形工具（如 STC-ISP）完成：在工具里选 .hex、COM 口与波特率，点下载并按提示冷启动，再用下方真机串口验证。
      </div>
      <div v-if="toolResult" class="ehp-tool" :class="{ ok: toolResult.ok }">
        <strong>{{ toolResult.kind }}</strong> — {{ toolResult.message }}
        <div v-if="toolResult.hint" class="ehp-hint">{{ toolResult.hint }}</div>
      </div>
      <div class="ehp-btns">
        <button class="ghost" @click="runTroubleshoot">AI 排障联动</button>
        <button class="ghost" @click="runReport">学习报告</button>
      </div>
      <div v-if="aiHint" class="ehp-tool">
        <div v-for="(s, i) in aiHint.suggestions" :key="'s'+i" class="ehp-hint">· {{ s }}</div>
        <div v-for="fc in aiHint.faultCases" :key="fc.id" class="ehp-fault"><b>{{ fc.cause }}</b><div class="ehp-hint">{{ fc.fix }}</div></div>
      </div>
      <div v-if="reportSummary" class="ehp-tool ok">{{ reportSummary }}</div>
    </div>

    <div class="ehp-col">
      <div class="ehp-h">真机串口 / 远程实验台</div>
      <div class="ehp-tabs">
        <button :class="{ on: kind === 'serial' }" @click="kind = 'serial'">本机串口</button>
        <button :class="{ on: kind === 'tcp' }" @click="kind = 'tcp'">TCP 远程</button>
      </div>
      <template v-if="kind === 'serial'">
        <div class="ehp-field">
          <span>串口</span>
          <input v-model="port" list="ehp-ports" placeholder="COM5 / /dev/ttyUSB0" />
          <datalist id="ehp-ports"><option v-for="p in ports" :key="p" :value="p" /></datalist>
          <button class="ehp-mini" :disabled="busy" @click="loadPorts">枚举</button>
        </div>
        <div class="ehp-field"><span>波特率</span><input v-model.number="baud" type="number" /></div>
        <div v-if="portsHint" class="ehp-hint">{{ portsHint }}</div>
      </template>
      <template v-else>
        <div class="ehp-field"><span>主机</span><input v-model="host" placeholder="192.168.1.20" /></div>
        <div class="ehp-field"><span>端口</span><input v-model.number="tcpPort" type="number" /></div>
        <div class="ehp-field"><span>Token</span><input v-model="token" placeholder="言智串口桥鉴权（ser2net 原始流留空）" /></div>
        <div class="ehp-field inline">
          <label class="ehp-chk"><input type="checkbox" v-model="useTls" /> TLS 加密</label>
          <label class="ehp-chk">心跳 <input v-model.number="heartbeatSec" type="number" style="width:56px" /> 秒</label>
        </div>
        <div class="ehp-hint">ser2net 原始流无鉴权：建议套 TLS/反向代理或改用言智串口桥并填 Token；心跳走 TCP keepalive，断开需手动「重连」（不自动重开）。</div>
      </template>
      <div class="ehp-btns">
        <button v-if="!sessionId" :disabled="busy" @click="openSession">连接</button>
        <button v-else class="danger" @click="closeSession">断开</button>
        <button v-if="reconnectable && !sessionId" @click="reconnectSession">重连</button>
      </div>

      <div v-if="sessionId" class="ehp-io">
        <div class="ehp-field send">
          <input v-model="payload" placeholder="HEX（AA 03）或 ASCII，回车发送" @keyup.enter="send" />
          <button @click="send">发送</button>
        </div>
        <div class="ehp-spec">
          <span class="ehp-h">帧规格编辑器</span>
          <div class="ehp-actions">
            <label class="ehp-chan">起始<input v-model="specStart" style="width:64px" /></label>
            <label class="ehp-chan">长偏<input v-model="specLenOff" style="width:44px" type="number" /></label>
            <label class="ehp-chan">令偏<input v-model="specCmdOff" style="width:44px" type="number" /></label>
            <select v-model="specCrc" class="ehp-crc"><option value="sum8">sum8</option><option value="crc8">crc8</option><option value="none">none</option></select>
            <button class="mini" @click="tryAssemble">试组帧</button>
          </div>
          <div v-if="specErrors.length" class="ehp-badr">✗ {{ specErrors[0] }}</div>
        </div>
        <div class="ehp-actions">
          <button class="mini" @click="exportCsv">导出 CSV</button>
          <button class="mini" @click="syncEvidence">同步证据</button>
          <button class="mini" :class="{ on: paused }" @click="paused = !paused">{{ paused ? '继续采集' : '暂停显示' }}</button>
          <label class="ehp-chan">曲线取字节<input v-model="curveChannelDef" style="width:80px" /></label>
          <label class="ehp-chan">窗口ms<input v-model.number="zoomMs" type="number" min="0" style="width:64px" /></label>
        </div>
        <svg v-if="curvePaths.length" class="ehp-curve" viewBox="0 0 320 72" preserveAspectRatio="none" @click="setCursor">
          <path v-for="(p, i) in curvePaths" :key="p.name" :d="p.d" :stroke="i === 0 ? '#409eff' : '#67c23a'" fill="none" stroke-width="1.4" />
        </svg>
        <div v-if="cursorReadout" class="ehp-readout">游标 t={{ cursorReadout.t }}ms · {{ cursorReadout.values }}</div>
        <div class="ehp-frames">
          <div v-for="f in frames.slice(-60)" :key="f.seq" class="ehp-frame" :class="[f.direction, { bad: !f.parsedOk }]" @click="toggleExpand(f.seq)">
            <span class="dir">{{ f.direction }}</span>
            <span class="hex">{{ f.hex }}</span>
            <span class="asc">{{ f.ascii }}</span>
            <span v-if="!f.parsedOk" class="badr">✗ {{ f.parsedReason }}</span>
          </div>
        </div>
        <div v-if="expanded" class="ehp-expand">
          <div class="ehp-h">结构展开 · {{ expanded.protocol }}</div>
          <div v-for="(fl, i) in expanded.fields" :key="i" class="ehp-kv"><span>{{ fl.name }}</span><b>{{ fl.value }}</b><em v-if="fl.note">{{ fl.note }}</em></div>
        </div>
      </div>
      <div v-else class="ehp-empty">连接后可收发光机数据、画曲线、导出 CSV。真实串口需装 serialport 与 USB 驱动。</div>
    </div>

    <div class="ehp-col log">
      <div class="ehp-h">操作日志</div>
      <div class="ehp-logline" v-for="(line, i) in log" :key="i">{{ line }}</div>
      <div v-if="!log.length" class="ehp-empty">—</div>
    </div>
  </div>
</template>

<style scoped>
.ehp { display: flex; gap: 14px; flex-wrap: wrap; }
.ehp-col { flex: 1 1 260px; min-width: 240px; border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.ehp-col.log { flex: 1 1 200px; max-height: 420px; overflow: auto; }
.ehp-h { font-size: 12px; font-weight: 600; color: var(--el-text-color-secondary); letter-spacing: .04em; }
.ehp-field { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.ehp-field > span { width: 56px; color: var(--el-text-color-secondary); flex: none; }
.ehp-field input, .ehp-field select { flex: 1; min-width: 0; min-height: 34px; padding: 0 8px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-bg-color); color: inherit; }
.ehp-btns { display: flex; gap: 8px; flex-wrap: wrap; }
.ehp-btns button { min-height: 34px; padding: 0 12px; border-radius: 6px; border: 1px solid var(--el-color-primary); background: var(--el-color-primary); color: #fff; cursor: pointer; }
.ehp-btns button:disabled { opacity: .5; cursor: not-allowed; }
.ehp-btns button.danger { border-color: #f56c6c; background: #f56c6c; }
.ehp-tabs { display: flex; gap: 6px; }
.ehp-tabs button { flex: 1; min-height: 32px; border: 1px solid var(--el-border-color); background: transparent; border-radius: 6px; cursor: pointer; }
.ehp-tabs button.on { border-color: var(--el-color-primary); color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.ehp-mini, .ehp-actions .mini { min-height: 30px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--el-border-color); background: transparent; cursor: pointer; font-size: 12px; }
.ehp-io { display: flex; flex-direction: column; gap: 8px; }
.ehp-io.send { flex-direction: row; }
.send button { min-height: 34px; padding: 0 14px; border-radius: 6px; border: 0; background: var(--el-color-primary); color: #fff; cursor: pointer; }
.ehp-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ehp-chan { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.ehp-curve { width: 100%; height: 72px; background: var(--el-fill-color-light); border-radius: 6px; }
.ehp-frames { max-height: 220px; overflow: auto; border-top: 1px dashed var(--el-border-color); padding-top: 6px; display: flex; flex-direction: column; gap: 2px; }
.ehp-frame { display: flex; gap: 8px; font-family: monospace; font-size: 12px; }
.ehp-frame.tx .dir { color: var(--el-color-primary); }
.ehp-frame.rx .dir { color: #67c23a; }
.ehp-frame.bad .hex { color: #f56c6c; }
.ehp-frame .dir { width: 20px; flex: none; }
.ehp-frame .asc { color: var(--el-text-color-secondary); }
.ehp-frame .badr { color: #f56c6c; }
.ehp-req, .ehp-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.ehp-warn { font-size: 12px; color: #e6a23c; background: #fdf6ec; border-radius: 6px; padding: 8px; }
.ehp-tool { font-size: 13px; padding: 8px; border-radius: 6px; background: var(--el-fill-color-light); }
.ehp-tool.ok { background: #f0f9eb; }
.ehp-empty { font-size: 12px; color: var(--el-text-color-secondary); }
.ehp-field.core { margin-top: 2px; }
.ehp-field.inline { flex-wrap: wrap; }
.ehp-field.inline input { flex: none; }
.ehp-chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.ehp-actions .mini.on { border-color: #e6a23c; color: #e6a23c; background: #fdf6ec; }
.ehp-readout { font-size: 12px; font-family: monospace; color: var(--el-color-primary); }
.ehp-curve { cursor: crosshair; }

/* §6.1 320px 窄屏：单列堆叠、触控区加大，避免横向溢出 */
@media (max-width: 360px) {
  .ehp { gap: 10px; }
  .ehp-col, .ehp-col.log { flex: 1 1 100%; min-width: 0; }
  .ehp-field > span { width: 44px; }
  .ehp-btns button, .send button, .ehp-mini, .ehp-actions .mini { min-height: 44px; }
  .ehp-frames { max-height: 160px; }
  .ehp-actions { gap: 6px; }
}
.ehp-logline { font-size: 12px; font-family: monospace; color: var(--el-text-color-regular); }
.ehp-spec { display: flex; flex-direction: column; gap: 6px; border: 1px dashed var(--el-border-color); border-radius: 8px; padding: 8px; }
.ehp-crc { min-height: 30px; width: 76px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-bg-color); color: inherit; }
.ehp-badr { font-size: 12px; color: #f56c6c; }
.ehp-btns button.ghost { border: 1px solid var(--el-border-color); background: transparent; color: var(--el-text-color-regular); }
.ehp-frame { cursor: pointer; }
.ehp-expand { border-top: 1px dashed var(--el-border-color); padding-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.ehp-kv { display: flex; gap: 10px; font-size: 12px; font-family: monospace; }
.ehp-kv > span { width: 92px; color: var(--el-text-color-secondary); flex: none; }
.ehp-kv > b { color: var(--el-text-color-primary); }
.ehp-kv > em { color: var(--el-text-color-secondary); font-style: normal; }
.ehp-fault { margin-top: 6px; padding-top: 6px; border-top: 1px dotted var(--el-border-color); font-size: 13px; }
</style>
