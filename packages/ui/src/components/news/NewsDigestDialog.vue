<!-- 订阅源 + 今日日报（2026-12-28，机制参考 Horizon 多源聚合→成报）
     三块：订阅源管理、日报设置（含关键词组）、日报视图（显示每条的进榜原因）。
     ★ 生成入口是「手动生成一次」，定时由用户在自动化工作台里排 —— 服务端不起第二个定时器。 -->
<template>
  <el-dialog
    :model-value="modelValue"
    title="订阅与日报"
    width="720px"
    :close-on-click-modal="false"
    class="yz-news-dialog"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    @open="boot"
  >
    <el-tabs v-model="tab">
      <el-tab-pane label="今日日报" name="digest">
        <div class="nd-bar">
          <el-date-picker v-model="day" type="date" value-format="YYYY-MM-DD" size="small" :clearable="false" @change="loadDigest" />
          <el-button size="small" :loading="busy" @click="generate(false)">读取已存</el-button>
          <el-button size="small" type="primary" :loading="busy" :disabled="!prefs.enabled" @click="generate(true)">重新生成</el-button>
          <span v-if="digest?.stats" class="nd-stats">扫描 {{ digest.stats.scanned }} · 聚合 {{ digest.stats.clusters }} · 入选 {{ digest.stats.picked }}</span>
        </div>
        <div v-if="digestError" class="nd-error">{{ digestError }}</div>
        <div v-else-if="!prefs.enabled" class="nd-empty">
          日报未开启。到「打分设置」里打开开关，并填上你在意什么。
        </div>
        <div v-else-if="!digest || !digest.sections?.length" class="nd-empty">
          这一天没有条目达到分数线 —— 说明你的关键词太窄，或订阅源还没抓到东西。
        </div>
        <section v-for="section in digest?.sections || []" :key="section.label" class="nd-section">
          <h4>{{ section.label }}</h4>
          <article v-for="it in section.items" :key="it.itemId" class="nd-item">
            <a :href="it.url" target="_blank" rel="noopener noreferrer">{{ it.title }}</a>
            <div class="nd-item-meta">
              <span>{{ it.source }}</span>
              <span v-if="it.mergedFrom > 1" class="nd-heat">{{ it.mergedFrom }} 源</span>
              <span>{{ it.score.toFixed(1) }} 分</span>
            </div>
            <div v-if="it.reasons?.length" class="nd-reasons">{{ it.reasons.join(' · ') }}</div>
          </article>
        </section>
      </el-tab-pane>

      <el-tab-pane label="订阅源" name="sources">
        <div v-if="sourceBlocked" class="nd-error">{{ sourceBlocked }}</div>
        <div v-else class="nd-add">
          <el-input v-model="draft.name" size="small" placeholder="名称" class="nd-add-name" />
          <el-input v-model="draft.url" size="small" placeholder="https…（RSS/Atom，必须 https，不能是内网地址）" />
          <el-select v-model="draft.category" size="small" class="nd-add-cat">
            <el-option v-for="c in categoryOptions" :key="c" :label="c" :value="c" />
          </el-select>
          <el-button size="small" type="primary" :loading="busy" @click="addSource">添加</el-button>
        </div>
        <p class="nd-tip">
          自定义源让本机去抓任意外部地址，因此只开放给完整桌面端；地址会被强制 https、拒 IP 字面量与内网名，并在抓取前做私网预检。
        </p>
        <ul class="nd-list">
          <li v-for="s in sources" :key="s.id">
            <div class="nd-row">
              <b>{{ s.name }}</b>
              <span class="nd-host">{{ s.host }}</span>
              <el-tag size="small" effect="plain">{{ s.category }}</el-tag>
              <el-tag v-if="!s.enabled" size="small" type="info">已停用</el-tag>
              <span class="nd-weight">权重 {{ s.weight.toFixed(1) }}</span>
            </div>
            <div class="nd-sub">
              <span v-if="s.lastOkAt">最近成功 {{ new Date(s.lastOkAt).toLocaleString() }}</span>
              <span v-else-if="s.lastError" class="nd-error">失败：{{ s.lastError }}</span>
              <span v-else>还没抓过</span>
              <el-button size="small" text @click="toggleSource(s)">{{ s.enabled ? '停用' : '启用' }}</el-button>
              <el-button size="small" text type="danger" @click="removeSource(s.id)">删除</el-button>
            </div>
          </li>
        </ul>
        <el-empty v-if="!sources.length && !sourceBlocked" description="还没有自定义订阅源" />
      </el-tab-pane>

      <el-tab-pane label="打分设置" name="prefs">
        <div class="nd-form">
          <label class="nd-line">
            <el-switch v-model="prefs.enabled" :loading="busy" @change="savePrefs" />
            <span>开启每日日报</span>
          </label>
          <div class="nd-line">
            <span class="nd-label">分数线</span>
            <el-input-number v-model="prefs.minScore" :min="0" :max="30" :step="0.5" size="small" />
            <span class="nd-hint">低于该分不进日报（关键词命中一次 = 3 分）</span>
          </div>
          <div class="nd-line nd-line-col">
            <span class="nd-label">在意什么（一行一组，组内用逗号互为同义词）</span>
            <el-input v-model="keywordText" type="textarea" :rows="4" placeholder="芯片, 处理器, SoC&#10;机器人&#10;美联储, 降息" />
          </div>
          <div class="nd-line">
            <span class="nd-label">参与分类</span>
            <el-select v-model="prefs.categories" multiple size="small" class="nd-cats" placeholder="留空 = 综合">
              <el-option v-for="c in categoryOptions" :key="c" :label="c" :value="c" />
            </el-select>
          </div>
          <label class="nd-line">
            <el-switch v-model="prefs.useLlm" :loading="busy" @change="savePrefs" />
            <span>让模型从近期笔记提炼兴趣词（会调用你配置的模型；关闭时全程离线）</span>
          </label>
          <el-button size="small" type="primary" :loading="busy" @click="savePrefsText">保存设置</el-button>
          <p class="nd-tip">想每天自动收到：到「自动化」里新建一个任务，定时调用 <code>POST /api/news/digest/generate</code> 并把结果发给你。</p>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import type { NewsDigestPayload, NewsUserSource } from '@yan-zhi/shared';
import { apiFetch } from '../../api/client';

interface DigestPrefs {
  enabled: boolean;
  minScore: number;
  categories: string[];
  keywords: string[][];
  sourceWeights: Record<string, number>;
  useLlm: boolean;
}

const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();
defineProps<{ modelValue: boolean }>();

const tab = ref<'digest' | 'sources' | 'prefs'>('digest');
const busy = ref(false);
const day = ref(new Date().toLocaleDateString('sv-SE'));
const digest = ref<NewsDigestPayload | null>(null);
const digestError = ref('');
const sources = ref<NewsUserSource[]>([]);
const sourceBlocked = ref('');
const keywordText = ref('');
const draft = reactive({ name: '', url: '', category: 'custom' });
const prefs = reactive<DigestPrefs>({ enabled: false, minScore: 3, categories: [], keywords: [], sourceWeights: {}, useLlm: false });
const categoryOptions = ['custom', 'tech', 'finance', 'domestic', 'world', 'society', 'game', 'sports', 'culture', 'edu', 'health', 'chinese'];

/** apiFetch 的失败是返回值不是异常（api/client.ts:437）⇒ 统一拆成异常，避免静默失败 */
async function call<T>(path: string, options: RequestInit = {}): Promise<T> {
  const r = await apiFetch<T>(path, options);
  if (r && 'error' in r) {
    const err = new Error((r as { error: string }).error || '请求失败') as Error & { status?: number };
    err.status = (r as { status?: number }).status;
    throw err;
  }
  return (r as { data: T }).data;
}

async function boot(): Promise<void> {
  await Promise.all([loadPrefs(), loadSources(), loadDigest()]);
}

async function loadPrefs(): Promise<void> {
  try {
    Object.assign(prefs, await call<DigestPrefs>('/news/digest/settings'));
    keywordText.value = (prefs.keywords || []).map((g) => g.join(', ')).join('\n');
  } catch (e: any) {
    ElMessage.error(e?.message || '读取日报设置失败');
  }
}

async function loadSources(): Promise<void> {
  sourceBlocked.value = '';
  try {
    sources.value = await call<NewsUserSource[]>('/news/sources');
  } catch (e: any) {
    sources.value = [];
    if (e?.status === 403) sourceBlocked.value = e.message;
    else ElMessage.error(e?.message || '读取订阅源失败');
  }
}

async function loadDigest(): Promise<void> {
  digestError.value = '';
  try {
    digest.value = await call<NewsDigestPayload | null>(`/news/digest?day=${day.value}`);
  } catch (e: any) {
    digestError.value = e?.message || '日报读取失败';
  }
}

async function generate(force: boolean): Promise<void> {
  busy.value = true;
  digestError.value = '';
  try {
    digest.value = await call<NewsDigestPayload>('/news/digest/generate', {
      method: 'POST',
      body: JSON.stringify({ day: day.value, force }),
    });
  } catch (e: any) {
    digestError.value = e?.message || '日报生成失败';
  } finally {
    busy.value = false;
  }
}

async function savePrefs(): Promise<void> {
  busy.value = true;
  try {
    Object.assign(prefs, await call<DigestPrefs>('/news/digest/settings', {
      method: 'PUT',
      body: JSON.stringify({ ...prefs, keywords: parseKeywords(keywordText.value) }),
    }));
    keywordText.value = (prefs.keywords || []).map((g) => g.join(', ')).join('\n');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    busy.value = false;
  }
}

function parseKeywords(text: string): string[][] {
  return String(text || '')
    .split('\n')
    .map((line) => line.split(/[,，;；]/).map((w) => w.trim()).filter(Boolean))
    .filter((g) => g.length);
}

function savePrefsText(): Promise<void> {
  prefs.keywords = parseKeywords(keywordText.value);
  return savePrefs();
}

async function addSource(): Promise<void> {
  if (!draft.name.trim() || !draft.url.trim()) { ElMessage.warning('请填写名称与地址'); return; }
  busy.value = true;
  try {
    const created = await call<NewsUserSource>('/news/sources', {
      method: 'POST',
      body: JSON.stringify({ ...draft }),
    });
    sources.value = [created, ...sources.value];
    draft.name = '';
    draft.url = '';
    ElMessage.success('已添加');
  } catch (e: any) {
    ElMessage.error(e?.message || '添加失败');
  } finally {
    busy.value = false;
  }
}

async function toggleSource(s: NewsUserSource): Promise<void> {
  try {
    const next = await call<NewsUserSource>(`/news/sources/${s.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !s.enabled }),
    });
    sources.value = sources.value.map((x) => (x.id === next.id ? next : x));
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  }
}

async function removeSource(id: string): Promise<void> {
  try {
    await call(`/news/sources/${id}`, { method: 'DELETE' });
    sources.value = sources.value.filter((x) => x.id !== id);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}
</script>

<style scoped>
.nd-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.nd-stats { font-size: 12px; opacity: 0.7; }
.nd-error { color: var(--el-color-danger, #c45656); font-size: 13px; }
.nd-empty { font-size: 13px; opacity: 0.75; padding: 16px 0; }
.nd-section { margin-bottom: 14px; }
.nd-section h4 { margin: 8px 0 6px; font-size: 13px; }
.nd-item { padding: 6px 0; border-top: 1px dashed var(--el-border-color-lighter, #ebeef5); }
.nd-item a { font-size: 14px; text-decoration: none; }
.nd-item-meta { display: flex; gap: 10px; font-size: 12px; opacity: 0.7; margin-top: 2px; }
.nd-heat { color: var(--el-color-warning, #b88230); }
.nd-reasons { font-size: 12px; opacity: 0.6; margin-top: 2px; }
.nd-add { display: flex; gap: 6px; align-items: center; }
.nd-add-name { width: 120px; }
.nd-add-cat { width: 110px; }
.nd-tip { font-size: 12px; opacity: 0.65; line-height: 1.6; }
.nd-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.nd-row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.nd-host { font-size: 12px; opacity: 0.6; }
.nd-weight { font-size: 12px; opacity: 0.7; margin-left: auto; }
.nd-sub { display: flex; gap: 8px; align-items: center; font-size: 12px; opacity: 0.7; }
.nd-form { display: flex; flex-direction: column; gap: 12px; }
.nd-line { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.nd-line-col { flex-direction: column; align-items: stretch; gap: 6px; }
.nd-label { min-width: 72px; opacity: 0.8; }
.nd-hint { font-size: 12px; opacity: 0.6; }
.nd-cats { min-width: 260px; }
</style>
