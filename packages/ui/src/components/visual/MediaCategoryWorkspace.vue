<!-- 口播 / 音频 / 视频分类专属工作区：结构化配置 + 真实会话产物，不再共用一张空表单。 -->
<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { api, apiUrl } from '../../api/client';
import { mediaProjectsApi } from '../../api/visual-studio';

const props = defineProps<{ category: string; projectId: string }>();
const emit = defineEmits<{ dispatch: [prompt: string]; openClip: [] }>();

const CONFIG_FIELDS: Record<string, Array<{ key: string; label: string; type?: string; placeholder?: string }>> = {
  script: [
    { key: 'duration', label: '时长', placeholder: '60 秒' },
    { key: 'style', label: '风格', placeholder: '口播自然、节奏紧凑' },
    { key: 'scriptText', label: '文案 / 脚本', type: 'textarea', placeholder: '可直接编辑脚本，未填由制作人按目标起草' },
  ],
  audio: [
    { key: 'voice', label: '音色', placeholder: '自然女声' },
    { key: 'speed', label: '语速', placeholder: '1.0x' },
    { key: 'bgm', label: '配乐', placeholder: '轻快 / 无' },
    { key: 'scriptText', label: '配音文案', type: 'textarea', placeholder: '粘贴要配音的文案' },
  ],
  video: [
    { key: 'ratio', label: '画幅', placeholder: '9:16' },
    { key: 'duration', label: '时长', placeholder: '45 秒' },
    { key: 'pace', label: '节奏', placeholder: '紧凑 / 舒缓' },
    { key: 'assetsNote', label: '素材清单', type: 'textarea', placeholder: '素材路径或作品库引用' },
  ],
};

const name = ref('');
const goal = ref('');
const config = ref<Record<string, string>>({});
const files = ref<Array<{ id: string; name: string; category: string; mime_type?: string; path?: string }>>([]);
const busy = ref(false);
const error = ref('');
const notice = ref('');

async function load() {
  if (!props.projectId) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const detail = await mediaProjectsApi.detail(props.projectId);
    name.value = detail.name;
    goal.value = detail.goal || '';
    const brief = detail.brief || {};
    config.value = Object.fromEntries((CONFIG_FIELDS[props.category] || []).map((f) => [f.key, String(brief[f.key] || '')]));
    const res = await api.get(`/conversations/${encodeURIComponent(props.projectId)}/files`) as any;
    files.value = Array.isArray(res?.data) ? res.data : [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取项目失败';
  } finally {
    busy.value = false;
  }
}

async function save() {
  if (!props.projectId) return;
  busy.value = true;
  error.value = '';
  try {
    await mediaProjectsApi.update(props.projectId, { goal: goal.value, brief: config.value });
    notice.value = '配置已保存';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    busy.value = false;
  }
}

function dispatch() {
  const fields = (CONFIG_FIELDS[props.category] || [])
    .filter((f) => config.value[f.key]?.trim())
    .map((f) => `${f.label}：${config.value[f.key].trim()}`)
    .join('\n');
  const prompt = [goal.value.trim(), fields].filter(Boolean).join('\n');
  emit('dispatch', prompt || `继续推进「${name.value}」`);
}

watch(() => props.projectId, () => { void load(); });
onMounted(() => { void load(); });
</script>

<template>
  <div class="mcw">
    <header class="mcw-head">
      <div>
        <strong>{{ name || '选择项目' }}</strong>
        <span>分类专属工作区</span>
      </div>
      <div class="mcw-actions">
        <button v-if="category === 'video'" type="button" @click="emit('openClip')">进入剪辑模式</button>
        <button type="button" :disabled="busy" @click="save">保存配置</button>
        <button type="button" class="is-primary" :disabled="busy" @click="dispatch">交给制作人推进</button>
      </div>
    </header>
    <div v-if="error" class="mcw-banner is-error" role="alert">{{ error }}</div>
    <div v-if="notice" class="mcw-banner" role="status">{{ notice }}</div>
    <div class="mcw-grid">
      <section class="mcw-col">
        <header class="mcw-col-head">项目配置</header>
        <div class="mcw-body">
          <label class="mcw-field">
            <span>项目目标</span>
            <textarea v-model="goal" rows="3" placeholder="写清本次交付目标"></textarea>
          </label>
          <label v-for="f in CONFIG_FIELDS[category] || []" :key="f.key" class="mcw-field">
            <span>{{ f.label }}</span>
            <textarea v-if="f.type === 'textarea'" v-model="config[f.key]" rows="5" :placeholder="f.placeholder"></textarea>
            <input v-else v-model="config[f.key]" :placeholder="f.placeholder" />
          </label>
        </div>
      </section>
      <section class="mcw-col">
        <header class="mcw-col-head">项目产物 <span>{{ files.length }}</span></header>
        <div class="mcw-body">
          <p v-if="!files.length" class="mcw-empty">暂无产物。点击「交给制作人推进」后，真实文件会归档在这里。</p>
          <div v-for="f in files" :key="f.id" class="mcw-file">
            <img v-if="(f.mime_type || '').startsWith('image/')" :src="apiUrl(`/api/conversations/${encodeURIComponent(projectId)}/file-stream?name=${encodeURIComponent(f.name)}`)" :alt="f.name" />
            <div>
              <strong>{{ f.name }}</strong>
              <small>{{ f.category }} · {{ f.mime_type || '文件' }}</small>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.mcw { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--color-text); }
.mcw-head { flex: 0 0 auto; padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--color-border); display: flex; align-items: center; justify-content: space-between; gap: 10px; background: var(--color-surface); }
.mcw-head > div:first-child { display: flex; flex-direction: column; gap: 2px; }
.mcw-head strong { font-size: var(--font-size-md, 15px); }
.mcw-head span { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.mcw-actions { display: flex; gap: 6px; }
.mcw-actions button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text); padding: 6px 10px; font-size: var(--font-size-sm); cursor: pointer; }
.mcw-actions .is-primary { background: var(--color-primary); color: var(--viz-on-solid); border-color: var(--color-primary); font-weight: 600; }
.mcw-banner { padding: 6px var(--space-4); font-size: var(--font-size-sm); border-bottom: 1px solid var(--color-border); }
.mcw-banner.is-error { font-weight: 600; }
.mcw-grid { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); overflow: hidden; }
.mcw-col { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--color-border); }
.mcw-col:last-child { border-right: 0; }
.mcw-col-head { flex: 0 0 auto; padding: var(--space-2) var(--space-4); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2, var(--color-surface)); font-size: var(--font-size-sm); font-weight: 600; }
.mcw-col-head span { color: var(--color-text-tertiary); font-weight: 400; }
.mcw-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: var(--space-4); }
.mcw-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: var(--space-3); }
.mcw-field span { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.mcw-field input, .mcw-field textarea { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); padding: 7px 9px; font-size: var(--font-size-sm); outline: none; }
.mcw-field textarea { resize: vertical; }
.mcw-empty, .mcw-file small { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.mcw-file { display: flex; gap: 10px; align-items: center; padding: 8px; margin-bottom: 6px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); }
.mcw-file img { width: 48px; height: 48px; object-fit: cover; border-radius: var(--radius-sm); }
.mcw-file div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mcw-file strong { font-size: var(--font-size-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
