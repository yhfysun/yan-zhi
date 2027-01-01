<script setup lang="ts">
// 家长端 · 题库（AI 出题 / 资料导入 / 逐题校验 / 检查后发布）。
import { onMounted, ref } from 'vue';
import { guardianApi, type DraftQuestion, type GuardianPackage, type PackIssue } from './guardian-api';

const props = defineProps<{ childId: string; pin: string }>();
const emit = defineEmits<{ (e: 'error', msg: string): void; (e: 'changed'): void }>();

const mode = ref<'ai' | 'import' | 'variants'>('ai');
const wrongQuestions = ref<Array<{ id: string; stem: string; kind: string; knowledgeTags: string[]; box: number }>>([]);
const selectedWrongId = ref('');
const prompt = ref('');
const text = ref('');
const grade = ref('');
const subject = ref('');
const count = ref(10);
const packName = ref('');
const busy = ref(false);
const error = ref('');
const drafts = ref<DraftQuestion[]>([]);
const issues = ref<PackIssue[]>([]);
const packages = ref<GuardianPackage[]>([]);

const issuesByIndex = (i: number) => issues.value.filter((x) => x.index === i);

async function refresh() {
  packages.value = await guardianApi.listPackages(props.childId);
  wrongQuestions.value = await guardianApi.wrongQuestions(props.childId).catch(() => []);
  if (!selectedWrongId.value && wrongQuestions.value.length) selectedWrongId.value = wrongQuestions.value[0].id;
}

async function generate() {
  busy.value = true;
  error.value = '';
  try {
    if (mode.value === 'variants') {
      if (!selectedWrongId.value) throw new Error('请先选择一道错题');
      const res = await guardianApi.variants(props.childId, selectedWrongId.value, count.value);
      drafts.value = res.questions;
      issues.value = res.issues;
      if (!packName.value) packName.value = '错题变式';
      return;
    }
    const res = mode.value === 'ai'
      ? await guardianApi.aiGenerate(props.childId, { prompt: prompt.value, grade: grade.value, subject: subject.value, count: count.value })
      : await guardianApi.previewText(props.childId, text.value);
    drafts.value = res.questions;
    issues.value = res.issues;
    if (!packName.value) packName.value = mode.value === 'ai' ? 'AI 出题' : '导入题包';
  } catch (e: any) {
    error.value = e.message || '生成失败';
  } finally {
    busy.value = false;
  }
}

function pickFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { error.value = '文件超过 5MB，请拆分后导入'; return; }
  const reader = new FileReader();
  reader.onload = async () => {
    busy.value = true;
    error.value = '';
    try {
      const base64 = String(reader.result ?? '').split(',')[1] ?? '';
      const res = await guardianApi.parseFile(props.childId, file.name, base64);
      drafts.value = res.questions;
      issues.value = res.issues;
      mode.value = 'import';
      text.value = res.text.slice(0, 6000);
      if (!packName.value) packName.value = file.name.replace(/\.[^.]+$/, '');
    } catch (e: any) { error.value = e.message || '文件解析失败'; }
    finally { busy.value = false; }
  };
  reader.readAsDataURL(file);
}

function sanitizeAnswer(q: DraftQuestion): unknown {
  if (q.kind === 'multi') {
    return Array.isArray(q.answer) ? q.answer : String(q.answer ?? '').split(/[,，、\s]+/).filter(Boolean).map((v) => /^\d+$/.test(v) ? Number(v) : v);
  }
  if (['single', 'multi', 'judge'].includes(q.kind)) {
    const raw = String(q.answer ?? '').trim();
    return /^\d+$/.test(raw) ? Number(raw) : raw;
  }
  return q.answer ?? '';
}

async function save(publish: boolean) {
  if (!drafts.value.length) return;
  if (issues.value.length) { error.value = `还有 ${issues.value.length} 处题卡问题，请先修正`; return; }
  busy.value = true;
  error.value = '';
  try {
    const questions = drafts.value.map((q) => ({
      ...q,
      kind: q.kind === 'choice' ? 'single' : q.kind,
      answer: sanitizeAnswer(q),
      options: Array.isArray(q.options) ? q.options : [],
      knowledgeTags: Array.isArray(q.knowledgeTags) ? q.knowledgeTags : [],
    }));
    await guardianApi.createPackage(props.childId, {
      name: packName.value, grade: grade.value, subject: subject.value,
      source: mode.value === 'import' ? 'import' : 'ai', questions, publish,
    });
    drafts.value = [];
    issues.value = [];
    packName.value = '';
    await refresh();
    emit('changed');
  } catch (e: any) {
    error.value = e.message || '保存失败';
  } finally {
    busy.value = false;
  }
}

async function publish(pack: GuardianPackage) {
  if (!props.pin) { emit('error', '请先设置并输入家长 PIN'); return; }
  try {
    await guardianApi.publishPackage(props.childId, pack.id, props.pin);
    await refresh();
    emit('changed');
  } catch (e: any) { error.value = e.message || '发布失败'; }
}

onMounted(refresh);
</script>

<template>
  <div class="gz-bank" data-guardian-bank>
    <div class="gz-card">
      <h3>出题 / 导入</h3>
      <div class="gz-tabs">
        <button type="button" :class="{ active: mode === 'ai' }" @click="mode = 'ai'">AI 出题</button>
        <button type="button" :class="{ active: mode === 'import' }" @click="mode = 'import'">资料导入</button>
        <button type="button" :class="{ active: mode === 'variants' }" @click="mode = 'variants'">错题变式</button>
      </div>
      <div class="gz-fields">
        <input v-if="mode !== 'variants'" v-model="grade" placeholder="年级，如 五年级" />
        <input v-if="mode !== 'variants'" v-model="subject" placeholder="学科，如 数学" />
        <input v-if="mode !== 'import'" v-model.number="count" type="number" min="1" max="30" placeholder="题量" />
        <input v-model="packName" placeholder="题包名称" />
      </div>
      <template v-if="mode === 'variants'">
        <p v-if="!wrongQuestions.length" class="gz-muted">暂无错题；孩子答错后会自动进入这里。</p>
        <select v-else v-model="selectedWrongId" class="gz-select">
          <option v-for="w in wrongQuestions" :key="w.id" :value="w.id">[盒 {{ w.box }}] {{ w.stem.slice(0, 60) }}</option>
        </select>
      </template>
      <textarea
        v-else-if="mode === 'ai'"
        v-model="prompt"
        rows="3"
        placeholder="说明范围与要求，例如：小数乘除法，基础 10 道、提高 6 道，混入判断和填空"
      />
      <template v-else>
        <div class="gz-file-row">
          <input type="file" accept=".docx,.pdf,.xlsx,.xls,.pptx,.csv,.tsv,.md,.txt,.json,.html,.htm" @change="pickFile" />
          <small>或粘贴文本（Word/PDF/Excel 也可直接选文件）</small>
        </div>
        <textarea
          v-model="text"
          rows="6"
          placeholder="格式：1. 题干 / A. 选项 / 答案：0 / 解析：…"
        />
      </template>
      <button type="button" class="gz-primary" :disabled="busy" @click="generate">
        {{ mode === 'ai' ? '生成题卡' : mode === 'variants' ? '生成同知识点变式' : '解析并预览' }}
      </button>
      <p v-if="error" class="gz-error" role="alert">{{ error }}</p>
    </div>

    <div v-if="drafts.length" class="gz-card" data-guardian-drafts>
      <h3>检查题卡（{{ drafts.length }} 题，{{ issues.length }} 处问题）</h3>
      <div v-for="(q, i) in drafts" :key="q.id || i" class="gz-draft" :class="{ bad: issuesByIndex(i).length }">
        <div class="gz-draft-head"><b>第 {{ i + 1 }} 题</b><span>{{ q.kind }}</span></div>
        <textarea v-model="q.stem" rows="2" placeholder="题干" />
        <div v-if="q.options?.length" class="gz-draft-options">
          <input v-for="(_, oi) in q.options" :key="oi" v-model="q.options[oi]" :placeholder="`选项 ${String.fromCharCode(65 + oi)}`" />
        </div>
        <div class="gz-fields">
          <input v-model="q.answer" placeholder="答案（选择题填下标，判断题填对/错，填空可用 | 分隔）" />
          <input v-model="q.rubric" placeholder="主观题评分标准" />
        </div>
        <textarea v-model="q.explanation" rows="2" placeholder="解析" />
        <p v-for="(issue, ii) in issuesByIndex(i)" :key="ii" class="gz-error">{{ issue.message }}</p>
      </div>
      <div class="gz-actions">
        <button type="button" :disabled="busy || !!issues.length" @click="save(false)">保存草稿</button>
        <button type="button" class="gz-primary" :disabled="busy || !!issues.length" @click="save(true)">检查无误并发布</button>
      </div>
    </div>

    <div class="gz-card">
      <h3>已建题包</h3>
      <div v-if="!packages.length" class="gz-muted">还没有题包。</div>
      <div v-for="p in packages" :key="p.id" class="gz-package">
        <div><b>{{ p.name }}</b><small>{{ p.grade }} {{ p.subject }} · {{ p.questionCount }} 题</small></div>
        <span class="gz-tag">{{ p.status === 'published' ? '已发布' : '草稿' }}</span>
        <button v-if="p.status !== 'published'" type="button" @click="publish(p)">发布</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gz-bank { display: grid; gap: 16px; }
.gz-card { border: 1px solid var(--color-border); border-radius: 10px; padding: 18px; background: var(--el-bg-color); }
.gz-card h3 { margin: 0 0 12px; font-size: 15px; }
.gz-tabs { display: flex; gap: 8px; margin-bottom: 12px; }
.gz-tabs button { padding: 6px 14px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
.gz-tabs button.active { border-color: var(--color-primary); color: var(--color-primary); }
.gz-fields { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.gz-fields input, textarea, .gz-draft-options input { flex: 1 1 160px; min-width: 120px; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; font: inherit; box-sizing: border-box; }
textarea { width: 100%; resize: vertical; margin-bottom: 10px; }
.gz-primary { padding: 8px 18px; border: 0; border-radius: 6px; background: var(--color-primary); color: #fff; cursor: pointer; }
.gz-actions { display: flex; gap: 8px; margin-top: 12px; }
.gz-actions button, .gz-package button { padding: 8px 14px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
.gz-draft { border: 1px solid var(--color-border); border-radius: 8px; padding: 12px; margin-bottom: 10px; }
.gz-draft.bad { border-color: var(--color-danger); }
.gz-draft-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--color-text-secondary); margin-bottom: 8px; }
.gz-draft-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }
.gz-package { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--color-border); }
.gz-package > div { flex: 1; display: flex; flex-direction: column; gap: 3px; }
.gz-package small, .gz-muted { font-size: 12px; color: var(--color-text-secondary); }
.gz-tag { font-size: 12px; padding: 2px 8px; border-radius: 4px; background: color-mix(in srgb, var(--color-primary) 10%, transparent); }
.gz-error { color: var(--color-danger); font-size: 12px; margin: 4px 0; }
.gz-select, .gz-file-row input { width: 100%; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; font: inherit; margin-bottom: 8px; box-sizing: border-box; }
.gz-file-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.gz-file-row input { width: auto; flex: 1 1 260px; }
.gz-file-row small { color: var(--color-text-secondary); font-size: 12px; }
</style>
