<template>
  <div class="cg-panel">
    <div class="cg-head">
      <span class="cg-title">代码图谱 · CodeGraph</span>
      <button class="cg-mini" :disabled="loading" @click="refresh">刷新</button>
    </div>

    <p class="cg-tip">多语言 / 超大仓的符号·调用·影响面索引。TS/JS 日常仍优先用内置 <code>code_graph</code>；本图适合非 TS、跨语言、超大项目。</p>

    <div v-if="busy" class="cg-state">⏳ {{ busyText }}</div>

    <div v-else-if="!capabilityAvailable" class="cg-warn">
      未检测到 <code>npx</code> / <code>codegraph</code>，无法运行 CodeGraph。请在装有 Node 的桌面环境重试（首次会自动联网拉包，不打进安装包）。
    </div>

    <div v-else-if="!projectDir" class="cg-state">先在左上角选择一个项目目录。</div>

    <div v-else-if="inactive && unparsedHint" class="cg-warn">
      当前项目的语言（{{ unparsedHint }}）不在 CodeGraph 支持范围，建图会得到空图。这类项目请直接用内置文件/搜索工具，无需建图。
    </div>

    <div v-else-if="!initialized" class="cg-idle">
      <div class="cg-line">该项目尚未建图。</div>
      <button class="cg-primary" @click="doInit">为当前项目建图</button>
      <div class="cg-sub">首次索引：小项目几秒、超大仓（十万级文件）可能十几分钟。仅在本机生成 <code>.codegraph/</code>（--local-only，不进 git），源码不出网。</div>
    </div>

    <div v-else class="cg-ok">
      <div class="cg-stats">
        <span><b>{{ st.fileCount }}</b> 文件</span>
        <span><b>{{ st.nodeCount }}</b> 符号</span>
        <span><b>{{ st.edgeCount }}</b> 关系</span>
      </div>
      <div v-if="st.languages && st.languages.length" class="cg-langs">语言：{{ langText }}</div>
      <div v-if="st.worktreeMismatch" class="cg-warn sm">⚠ 索引与当前工作树不一致（切了分支？），建议同步。</div>
      <div v-else-if="st.pendingChanges" class="cg-warn sm">有未同步改动，建议同步。</div>
      <button class="cg-mini primary" @click="doSync">同步增量</button>
      <div class="cg-impact">
        <div class="cg-impact-hd">影响面测算（改某符号会牵连哪些代码）</div>
        <div class="cg-impact-row">
          <input v-model="impSymbol" class="cg-input" placeholder="符号名，如 AuthService.login" @keyup.enter="doImpact" />
          <button class="cg-mini primary" :disabled="impRunning || !impSymbol.trim()" @click="doImpact">{{ impRunning ? '测算中…' : '算' }}</button>
        </div>
        <div v-if="impResult" class="cg-impact-res">
          <template v-if="impResult.ok">
            <div v-if="!impResult.paths.length" class="cg-sub">未命中该符号 / 无下游牵连。</div>
            <div v-else class="cg-files">
              <div v-for="(p, i) in impResult.paths" :key="'ip' + i" class="cg-file" :title="p">{{ p }}</div>
            </div>
          </template>
          <div v-else class="cg-sub">⚠ {{ impResult.error || '测算失败（符号名需为常规标识符）' }}</div>
        </div>
      </div>
      <div class="cg-sub">最后索引：{{ lastIndexedText }}。要让智能体用上图谱：去「工具 · MCP 服务」一键启用 <b>CodeGraph 代码图谱</b> 预置连接器。</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { api } from '../../../api/client';
import { useCodeStore } from '../../../stores/code';

const code = useCodeStore();
const projectDir = computed(() => code.projectDir || '');

const busy = ref(false);
const busyText = ref('');
const capabilityAvailable = ref(true);
const st = ref<any>({});
const initialized = ref(false);
const inactive = ref(false);
const loading = ref(false);
const impSymbol = ref('');
const impRunning = ref(false);
const impResult = ref<null | { ok: boolean; paths: string[]; error?: string }>(null);

const unparsedHint = computed(() => {
  const u = st.value?.unparsedLanguages;
  if (Array.isArray(u) && u.length) return u.join(', ');
  return '';
});
const langText = computed(() => {
  const l = st.value?.languages;
  if (Array.isArray(l)) return l.join(', ');
  if (l && typeof l === 'object') return Object.keys(l).join(', ');
  return '';
});
const lastIndexedText = computed(() => {
  const t = st.value?.lastIndexed;
  if (!t) return '未知';
  try { return new Date(Number(t) || t).toLocaleString(); } catch { return String(t); }
});

async function loadCapability() {
  try {
    const r: any = await api.get('/codegraph/capability');
    capabilityAvailable.value = !!(r?.data?.available ?? r?.available);
  } catch { capabilityAvailable.value = false; }
}

async function loadStatus() {
  if (!projectDir.value) { initialized.value = false; inactive.value = false; st.value = {}; return; }
  loading.value = true;
  try {
    const r: any = await api.get(`/codegraph/status?dir=${encodeURIComponent(projectDir.value)}`);
    const d = r?.data ?? r;
    st.value = d?.data ?? d;
    initialized.value = !!(st.value?.initialized);
    inactive.value = !!d?.inactive || !initialized.value;
  } catch (e: any) {
    st.value = {}; initialized.value = false; inactive.value = true;
  } finally { loading.value = false; }
}

async function refresh() { await loadStatus(); }

async function doInit() {
  if (!projectDir.value) return;
  busy.value = true; busyText.value = '正在建图（小项目几秒，超大仓十万级文件可能十几分钟，请稍候）…';
  try {
    const r: any = await api.post('/codegraph/init', { dir: projectDir.value });
    const d = r?.data ?? r;
    if (d?.inactive) { st.value = {}; initialized.value = false; inactive.value = true; busy.value = false; await loadStatus(); return; }
    if (d && d.ok === false) { busy.value = false; st.value = { error: d.error }; await loadStatus(); return; }
  } catch { /* ignore */ }
  finally { busy.value = false; }
  await loadStatus();
}

async function doSync() {
  if (!projectDir.value) return;
  busy.value = true; busyText.value = '同步中…';
  try { await api.post('/codegraph/sync', { dir: projectDir.value }); } catch { /* ignore */ }
  finally { busy.value = false; }
  await loadStatus();
}

async function doImpact() {
  const sym = impSymbol.value.trim();
  if (!projectDir.value || !sym) return;
  impRunning.value = true; impResult.value = null;
  try {
    const r: any = await api.get(`/codegraph/impact?dir=${encodeURIComponent(projectDir.value)}&symbol=${encodeURIComponent(sym)}&depth=2`);
    const cg = r?.data ?? r;
    const inner = cg?.data ?? cg;
    if (cg?.ok && Array.isArray(inner?.paths)) {
      impResult.value = { ok: true, paths: inner.paths };
    } else {
      impResult.value = { ok: false, paths: [], error: cg?.error || '测算失败' };
    }
  } catch (e: any) {
    impResult.value = { ok: false, paths: [], error: e?.message || '请求失败' };
  } finally { impRunning.value = false; }
}

onMounted(async () => { await loadCapability(); await loadStatus(); });
watch(projectDir, () => { loadStatus(); });
</script>

<style scoped>
.cg-panel { padding: 10px 12px; font-size: 13px; color: var(--color-text-primary, inherit); display: flex; flex-direction: column; gap: 8px; }
.cg-head { display: flex; align-items: center; justify-content: space-between; }
.cg-title { font-weight: 600; }
.cg-tip { color: var(--color-text-secondary); font-size: 12px; line-height: 1.5; margin: 0; }
.cg-sub { color: var(--color-text-secondary); font-size: 11px; line-height: 1.5; }
.cg-stats { display: flex; gap: 14px; }
.cg-stats b { font-size: 15px; }
.cg-langs { color: var(--color-text-secondary); font-size: 12px; }
.cg-warn { background: var(--el-color-warning-light-9, #fdf6ec); color: var(--el-color-warning, #b88230); padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; }
.cg-warn.sm { padding: 5px 8px; }
.cg-state { color: var(--color-text-secondary); font-size: 12px; }
.cg-primary, .cg-mini.primary { background: var(--el-color-primary, #409eff); color: #fff; border: none; }
.cg-primary { padding: 7px 14px; border-radius: 8px; cursor: pointer; align-self: flex-start; }
.cg-mini { padding: 3px 9px; border-radius: 6px; border: 1px solid var(--glass-border, #dcdfe6); background: transparent; cursor: pointer; font-size: 12px; }
.cg-mini:disabled { opacity: .5; cursor: default; }
code { background: rgba(127,127,127,.12); padding: 0 3px; border-radius: 4px; }
.cg-idle, .cg-ok { display: flex; flex-direction: column; gap: 8px; }
.cg-impact { display: flex; flex-direction: column; gap: 5px; padding-top: 4px; border-top: 1px solid var(--glass-border, #ebeef5); }
.cg-impact-hd { font-size: 12px; color: var(--color-text-secondary); }
.cg-impact-row { display: flex; gap: 6px; }
.cg-input { flex: 1; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--glass-border, #dcdfe6); background: var(--color-bg, transparent); color: inherit; font-size: 12px; }
.cg-input:focus { outline: none; border-color: var(--el-color-primary, #409eff); }
.cg-impact-res { max-height: 200px; overflow: auto; }
.cg-files { display: flex; flex-direction: column; gap: 1px; }
.cg-file { font-family: var(--font-mono, monospace); font-size: 11px; padding: 1px 4px; border-radius: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cg-file:hover { background: var(--el-fill-color, rgba(127,127,127,.08)); }
</style>
