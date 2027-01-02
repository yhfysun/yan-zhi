<template>
  <div class="git-settings">
    <header class="gs-head">
      <div>
        <span class="gs-eyebrow">GIT EXPLORER</span>
        <h2>Git 插件设置</h2>
        <p>管理常用仓库、默认打开项与差异视图偏好；全部落本地，不上传。</p>
      </div>
      <button class="gs-btn" type="button" @click="router.push('/git-explorer')">返回 Git 资源管理器</button>
    </header>

    <section class="gs-section">
      <div class="gs-section-head">
        <strong>常用仓库</strong>
        <span>{{ repos.length }} 个</span>
      </div>
      <div class="gs-add-row">
        <input
          v-model="newRepo"
          class="gs-input"
          aria-label="新增仓库路径"
          placeholder="输入或粘贴本机 Git 仓库绝对路径"
          @keydown.enter="addRepo"
        />
        <button class="gs-btn" type="button" :disabled="!newRepo.trim()" @click="addRepo">添加并探测</button>
        <button class="gs-btn" type="button" @click="pickDirectory">浏览…</button>
      </div>
      <p v-if="probeNote" class="gs-note" :class="{ ok: probeOk }">{{ probeNote }}</p>
      <div v-if="!repos.length" class="gs-empty">还没有常用仓库，添加后可在 Git 资源管理器一键切换。</div>
      <div v-else class="gs-repo-list">
        <div v-for="(repo, index) in repos" :key="repo" class="gs-repo-row" :class="{ 'is-default': index === 0 }">
          <span class="gs-repo-index" :title="index === 0 ? '默认打开' : '点击设为默认'">{{ index + 1 }}</span>
          <span class="gs-repo-path" :title="repo">{{ repo }}</span>
          <span v-if="index === 0" class="gs-default-tag">默认</span>
          <button class="gs-btn sm" type="button" @click="makeDefault(index)">设为默认</button>
          <button class="gs-btn sm danger" type="button" @click="removeRepo(index)">移除</button>
        </div>
      </div>
    </section>

    <section class="gs-section">
      <div class="gs-section-head"><strong>差异视图</strong></div>
      <label class="gs-check">
        <input v-model="prefs.showWhitespace" type="checkbox" @change="savePrefs" />
        <span>显示空白字符差异</span>
      </label>
      <label class="gs-field">
        <span>差异上下文行数</span>
        <input v-model.number="prefs.contextLines" type="number" min="1" max="20" @change="savePrefs" />
      </label>
      <label class="gs-field">
        <span>自动刷新间隔（秒，0 = 关闭）</span>
        <input v-model.number="prefs.refreshSec" type="number" min="0" max="600" @change="savePrefs" />
      </label>
      <p class="gs-note">偏好已保存到本机浏览器配置，Git 资源管理器下次打开即生效。</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { probeGitRepo } from '../../stores/git';

const router = useRouter();
const REPO_LS_KEY = 'yz:git-explorer:repo';
const PREF_LS_KEY = 'yz:git-explorer:prefs';

const repos = ref<string[]>([]);
const newRepo = ref('');
const probeNote = ref('');
const probeOk = ref(false);
const prefs = reactive({ showWhitespace: false, contextLines: 3, refreshSec: 0 });

function saveRepos(): void {
  try { localStorage.setItem(REPO_LS_KEY, JSON.stringify(repos.value)); } catch { /* ignore */ }
}

function savePrefs(): void {
  try { localStorage.setItem(PREF_LS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

async function addRepo(): Promise<void> {
  const path = newRepo.value.trim();
  if (!path) return;
  const ok = await probeGitRepo(path);
  if (ok === false) {
    probeOk.value = false;
    probeNote.value = `「${path}」不是 Git 仓库，已拒绝添加`;
    return;
  }
  repos.value = [path, ...repos.value.filter((r) => r !== path)].slice(0, 12);
  saveRepos();
  probeOk.value = ok === true;
  probeNote.value = ok === true ? `已添加并确认为 Git 仓库：${path}` : `已添加（探测服务不可用，使用时再校验）：${path}`;
  newRepo.value = '';
}

function makeDefault(index: number): void {
  if (index <= 0) return;
  const next = [...repos.value];
  const [picked] = next.splice(index, 1);
  repos.value = [picked, ...next];
  saveRepos();
}

function removeRepo(index: number): void {
  repos.value = repos.value.filter((_, i) => i !== index);
  saveRepos();
}

async function pickDirectory(): Promise<void> {
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const picked = await (getPlatformAdapter() as any).dialog?.pickDirectory?.();
    if (picked) {
      newRepo.value = picked;
      await addRepo();
    } else {
      probeNote.value = '当前平台不支持目录浏览，请手动输入路径';
    }
  } catch {
    probeNote.value = '当前平台不支持目录浏览，请手动输入路径';
  }
}

onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(REPO_LS_KEY) || '[]');
    if (Array.isArray(saved)) repos.value = saved.filter((x) => typeof x === 'string');
    const p = JSON.parse(localStorage.getItem(PREF_LS_KEY) || '{}');
    if (typeof p.showWhitespace === 'boolean') prefs.showWhitespace = p.showWhitespace;
    if (Number.isFinite(Number(p.contextLines))) prefs.contextLines = Number(p.contextLines);
    if (Number.isFinite(Number(p.refreshSec))) prefs.refreshSec = Number(p.refreshSec);
  } catch { /* ignore invalid preferences */ }
});
</script>

<style scoped>
.git-settings { height: 100%; min-height: 0; overflow-y: auto; padding: 20px 24px 32px; background: var(--color-bg, #f6f7f9); color: var(--color-text, #1f2933); }
.gs-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
.gs-eyebrow { display: block; font-size: 11px; color: var(--color-text-secondary, #667085); }
.gs-head h2 { margin: 3px 0 4px; font-size: 18px; }
.gs-head p { margin: 0; font-size: 12px; color: var(--color-text-secondary, #667085); }
.gs-section { max-width: 860px; margin-bottom: 14px; padding: 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.gs-section-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 10px; font-size: 13px; }
.gs-section-head span { font-size: 11px; color: var(--color-text-secondary, #667085); }
.gs-add-row { display: flex; gap: 8px; }
.gs-input { flex: 1; min-width: 0; padding: 7px 9px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface-sunken, #f8fafc); color: var(--color-text, #1f2933); font-size: 12px; }
.gs-btn { flex: none; padding: 7px 11px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface, #fff); color: var(--color-text, #1f2933); font-size: 12px; cursor: pointer; }
.gs-btn:hover:not(:disabled) { border-color: var(--color-primary, #0f766e); color: var(--color-primary, #0f766e); }
.gs-btn.sm { padding: 4px 8px; font-size: 11px; }
.gs-btn.danger:hover { border-color: #dc2626; color: #dc2626; }
.gs-note { margin: 8px 0 0; font-size: 11px; color: var(--color-text-secondary, #667085); }
.gs-note.ok { color: #047857; }
.gs-empty { margin-top: 10px; padding: 20px; text-align: center; font-size: 12px; color: var(--color-text-secondary, #667085); border: 1px dashed var(--color-border, #d9dee5); border-radius: 6px; }
.gs-repo-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.gs-repo-row { display: flex; align-items: center; gap: 8px; padding: 7px 9px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; }
.gs-repo-row.is-default { border-color: color-mix(in srgb, var(--color-primary, #0f766e) 45%, transparent); }
.gs-repo-index { width: 20px; height: 20px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; background: var(--color-surface-sunken, #f3f5f7); font-size: 11px; }
.gs-repo-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
.gs-default-tag { font-size: 10px; padding: 2px 6px; border-radius: 999px; color: var(--color-primary, #0f766e); background: color-mix(in srgb, var(--color-primary, #0f766e) 10%, transparent); }
.gs-check { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; font-size: 12px; }
.gs-field { display: flex; flex-direction: column; gap: 4px; max-width: 260px; margin-bottom: 10px; font-size: 11px; color: var(--color-text-secondary, #667085); }
.gs-field input { padding: 6px 8px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; }
@media (max-width: 640px) {
  .gs-head, .gs-add-row, .gs-repo-row { flex-direction: column; align-items: stretch; }
}
</style>
