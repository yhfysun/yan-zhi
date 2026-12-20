<script setup lang="ts">
/**
 * 记忆同步源管理（2026-12-19，融入 OpenHuman O1）。
 *
 * 配置外部数据源（GitHub/Notion…）定时增量拉取 → 写进智能体记忆树。
 * 复用「连接器市场」里已 OAuth 授权的 MCP 连接器作为取数通道。
 */
import { onMounted, ref } from 'vue';
import { api } from '../api/client';
import PageFrame from '../components/common/PageFrame.vue';
import SearchToolbar from '../components/common/SearchToolbar.vue';
import { Plus, Zap, Trash2, RefreshCw, Download, FolderOpen } from 'lucide-vue-next';

const sources = ref<any[]>([]);
const query = ref('');
const loading = ref(false);

// ── Obsidian 导出（O2）──
const obs = ref({ enabled: false, outDir: '' });
const obsBusy = ref(false);
const obsMsg = ref('');
async function loadObs() {
  const r = await api.get('/api/memory/obsidian/config');
  if (!('error' in r)) obs.value = { ...obs.value, ...(r as any).data };
}
async function saveObs() {
  await api.post('/api/memory/obsidian/config', obs.value);
  obsMsg.value = '已保存';
}
async function runExport() {
  if (!obs.value.outDir) { obsMsg.value = '请先填写导出目录'; return; }
  obsBusy.value = true; obsMsg.value = '';
  const r = await api.post('/api/memory/obsidian/export', { outDir: obs.value.outDir });
  obsBusy.value = false;
  if ('error' in r) obsMsg.value = '导出失败：' + (r as any).error;
  else {
    const d = (r as any).data;
    obsMsg.value = d?.ok ? `已导出 ${d.files} 个文件 / ${d.nodes} 节点 / ${d.memories} 条记忆 → 用 Obsidian 打开该目录` : ('导出失败：' + (d?.error || ''));
  }
}

onMounted(() => { loadObs(); });

const TYPES = [
  { v: 'github', label: 'GitHub', hint: '通知 + PR/Review/Push 事件' },
  { v: 'notion', label: 'Notion', hint: '最近编辑的页面正文' },
];

async function load() {
  loading.value = true;
  const r = await api.get('/api/memory/sync-sources');
  if (!('error' in r)) sources.value = (r as any).data || [];
  loading.value = false;
}
onMounted(load);

const filtered = () => sources.value.filter((s) => !query.value || s.label.includes(query.value));

// 新建
const showAdd = ref(false);
const form = ref({ type: 'github', label: '', connectorId: '', username: '', intervalMin: 20 });
async function add() {
  const payload: any = {
    type: form.value.type,
    label: form.value.label.trim(),
    connectorId: form.value.connectorId.trim() || undefined,
    intervalMs: Math.max(5, form.value.intervalMin) * 60_000,
    config: form.value.type === 'github' ? { username: form.value.username.trim() } : {},
  };
  if (!payload.label) return;
  const r = await api.post('/api/memory/sync-sources', payload);
  if (!('error' in r)) { showAdd.value = false; form.value = { type: 'github', label: '', connectorId: '', username: '', intervalMin: 20 }; await load(); }
}

async function toggle(s: any) { await api.patch(`/api/memory/sync-sources/${s.id}`, { enabled: !s.enabled }); await load(); }
async function trigger(s: any) { s._busy = true; await api.post(`/api/memory/sync-sources/${s.id}/trigger`); s._busy = false; await load(); }
async function remove(s: any) { await api.delete(`/api/memory/sync-sources/${s.id}`); await load(); }

function fmtTs(ts?: number) { return ts ? new Date(ts).toLocaleString() : '从未'; }
</script>

<template>
  <PageFrame title="记忆同步" subtitle="让智能体定时同步外部数据，主动积累上下文（数据只写本机记忆，不外传）" compact>
    <template #toolbar>
      <SearchToolbar v-model:query="query" placeholder="搜索同步源" :count="sources.length">
        <template #actions>
          <button class="ms-btn primary" @click="showAdd = !showAdd"><Plus :size="14" /> 添加数据源</button>
        </template>
      </SearchToolbar>
    </template>

    <div v-if="showAdd" class="ms-add">
      <div class="ms-row">
        <label>类型
          <select v-model="form.type">
            <option v-for="t in TYPES" :key="t.v" :value="t.v">{{ t.label }} — {{ t.hint }}</option>
          </select>
        </label>
        <label>名称<input v-model="form.label" placeholder="如：我的 GitHub" /></label>
      </div>
      <div class="ms-row">
        <label>关联连接器 ID<input v-model="form.connectorId" placeholder="在连接器市场 OAuth 授权后的连接器 ID" /></label>
        <label v-if="form.type==='github'">GitHub 用户名<input v-model="form.username" placeholder="事件流按用户名拉取" /></label>
        <label>间隔(分钟)<input v-model.number="form.intervalMin" type="number" min="5" /></label>
      </div>
      <div class="ms-row">
        <button class="ms-btn primary" @click="add">保存并启用</button>
        <button class="ms-btn" @click="showAdd = false">取消</button>
      </div>
      <p class="ms-tip">提示：先在「设置 · 连接器市场」里对 GitHub / Notion 完成 OAuth 授权，再把连接器 ID 填到这里。首次同步即整理你的邮件/代码/文档脉络，无需磨合数周。</p>
    </div>

    <div class="ms-list">
      <div v-for="s in filtered()" :key="s.id" class="ms-item">
        <div class="ms-info">
          <div class="ms-name">{{ s.label }} <span class="ms-type">{{ s.type }}</span></div>
          <div class="ms-meta">上次 {{ fmtTs(s.lastSyncAt) }} · 新增 {{ s.lastItemCount || 0 }} 条 · 每 {{ Math.round((s.intervalMs||1200000)/60000) }} 分钟</div>
        </div>
        <div class="ms-ops">
          <button class="ms-btn" :disabled="s._busy" @click="trigger(s)"><RefreshCw :size="13" :class="{ spin: s._busy }" /> 立即同步</button>
          <button class="ms-btn" @click="toggle(s)"><Zap :size="13" /> {{ s.enabled ? '停用' : '启用' }}</button>
          <button class="ms-btn danger" @click="remove(s)"><Trash2 :size="13" /></button>
        </div>
      </div>
      <div v-if="!filtered().length && !loading" class="ms-empty">还没有同步源。点「添加数据源」接入 GitHub / Notion。</div>
    </div>

    <!-- Obsidian 兼容导出（O2） -->
    <section class="ms-obs">
      <div class="ms-obs-h"><FolderOpen :size="15" /> Obsidian 兼容知识库导出</div>
      <p class="ms-tip">把记忆树导出成 Obsidian 可直接打开的 Markdown 目录（节点=文件、层级=wikilink、带图谱配置），你能亲自翻看 AI 到底记住了什么。全程只读本机数据、写本机目录，不外传。</p>
      <div class="ms-obs-row">
        <label class="ms-obs-enable"><input type="checkbox" v-model="obs.enabled" /> 每日自动导出（随记忆整理触发）</label>
      </div>
      <div class="ms-obs-row">
        <input v-model="obs.outDir" class="ms-obs-dir" placeholder="导出目录绝对路径，如 C:\Users\me\Documents\ObsidianVault\YanZhi" />
        <button class="ms-btn" @click="saveObs">保存设置</button>
        <button class="ms-btn primary" :disabled="obsBusy" @click="runExport"><Download :size="14" /> {{ obsBusy ? '导出中…' : '立即导出' }}</button>
      </div>
      <p v-if="obsMsg" class="ms-obs-msg">{{ obsMsg }}</p>
    </section>
  </PageFrame>
</template>

<style scoped>
.ms-add { background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 12px; padding: 14px; margin-bottom: 14px; }
.ms-row { display: flex; gap: 12px; margin-bottom: 10px; flex-wrap: wrap; }
.ms-row label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--color-text-secondary); flex: 1; min-width: 160px; }
.ms-row input, .ms-row select { padding: 7px 10px; border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); font-size: 14px; }
.ms-tip { font-size: 12px; color: var(--color-text-secondary); margin: 4px 0 0; line-height: 1.6; }
.ms-list { display: flex; flex-direction: column; gap: 8px; }
.ms-item { display: flex; justify-content: space-between; align-items: center; background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 12px; padding: 12px 14px; }
.ms-name { font-size: 15px; font-weight: 600; }
.ms-type { font-size: 11px; font-weight: 400; padding: 1px 6px; border-radius: 5px; background: var(--color-primary-soft, rgba(90,120,255,.12)); color: var(--color-primary, #5a78ff); margin-left: 4px; }
.ms-meta { font-size: 12px; color: var(--color-text-secondary); margin-top: 4px; }
.ms-ops { display: flex; gap: 6px; }
.ms-btn { display: inline-flex; align-items: center; gap: 4px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); cursor: pointer; font-size: 13px; }
.ms-btn.primary { background: var(--color-primary, #5a78ff); color: #fff; border-color: transparent; }
.ms-btn.danger { color: #e5484d; }
.ms-btn:disabled { opacity: .6; cursor: not-allowed; }
.ms-empty { text-align: center; color: var(--color-text-secondary); padding: 40px 0; font-size: 14px; }
.ms-obs { margin-top: 18px; background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 12px; padding: 14px; }
.ms-obs-h { display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 600; margin-bottom: 6px; }
.ms-obs-row { display: flex; gap: 10px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
.ms-obs-enable { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--color-text-secondary); }
.ms-obs-enable input { width: 16px; height: 16px; }
.ms-obs-dir { flex: 1; min-width: 280px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); font-size: 14px; }
.ms-obs-msg { font-size: 13px; color: var(--color-primary, #5a78ff); margin: 8px 0 0; }
.spin { animation: sp 1s linear infinite; }
@keyframes sp { to { transform: rotate(360deg); } }
</style>
