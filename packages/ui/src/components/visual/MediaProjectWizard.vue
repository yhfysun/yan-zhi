<!-- 分类新建项目向导：视觉创作给样板预览与商品事实；其他分类给专属配置。 -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { VisualTemplate, VisualTarget } from '@yan-zhi/shared';
import { mediaProjectsApi, visualStudioApi } from '../../api/visual-studio';

const props = defineProps<{ category: string; open: boolean }>();
const emit = defineEmits<{ close: []; created: [id: string, category: string] }>();

const templates = ref<VisualTemplate[]>([]);
const selectedTemplateId = ref('');
const productName = ref('');
const sellingPoints = ref('');
const target = ref<VisualTarget>('detail-page');
const imageFile = ref<File | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const name = ref('');
const goal = ref('');
const duration = ref('45 秒');
const ratio = ref('9:16');
const style = ref('');
const busy = ref(false);
const error = ref('');

const selectedTemplate = computed(() => templates.value.find((t) => t.id === selectedTemplateId.value) || null);

const CATEGORY_META: Record<string, { title: string; goalLabel: string; fields: string[] }> = {
  script: { title: '口播 / 解说', goalLabel: '选题与内容要求', fields: ['时长', '画幅'] },
  audio: { title: '音频 / 配音', goalLabel: '文案与配音要求', fields: ['时长', '音色'] },
  video: { title: '视频 / 混剪', goalLabel: '素材与成片要求', fields: ['时长', '画幅'] },
};

onMounted(async () => {
  try {
    templates.value = await visualStudioApi.templates();
    if (templates.value.length && !selectedTemplateId.value) selectedTemplateId.value = templates.value[0].id;
  } catch { /* 加载失败时保留空态 */ }
});

watch(() => props.open, (open) => {
  if (!open) return;
  error.value = '';
  name.value = '';
  goal.value = '';
  productName.value = '';
  sellingPoints.value = '';
  imageFile.value = null;
  duration.value = '45 秒';
  ratio.value = '9:16';
  style.value = '';
  if (templates.value.length && !selectedTemplateId.value) selectedTemplateId.value = templates.value[0].id;
});

function pickImage(event: Event) {
  imageFile.value = ((event.target as HTMLInputElement).files || [])[0] || null;
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    if (props.category === 'image') {
      const tpl = selectedTemplate.value;
      if (!tpl) throw new Error('请先选择一个样板');
      const brief = {
        productName: productName.value.trim(),
        sellingPoints: sellingPoints.value.split('\n').map((s) => s.trim()).filter(Boolean),
      };
      const created = await visualStudioApi.createProject({
        name: productName.value.trim() || `${tpl.name}项目`,
        templateId: tpl.id,
        brief,
      });
      const filePath = String((imageFile.value as any)?.path || '').trim();
      if (filePath) await visualStudioApi.addAsset(created.id, { filePath });
      await visualStudioApi.compilePlan(created.id, { templateId: tpl.id, target: target.value });
      emit('created', created.id, 'image');
    } else {
      const meta = CATEGORY_META[props.category];
      const item = await mediaProjectsApi.create({
        category: props.category,
        name: name.value.trim(),
        goal: goal.value.trim(),
        brief: { duration: duration.value, ratio: ratio.value, style: style.value.trim() },
      });
      emit('created', item.id, props.category);
    }
    emit('close');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建项目失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="mpw-mask" @click.self="emit('close')">
    <section class="mpw" role="dialog" aria-modal="true" :aria-label="category === 'image' ? '新建视觉项目' : `新建${CATEGORY_META[category]?.title || '项目'}`">
      <header class="mpw-head">
        <h2>{{ category === 'image' ? '新建视觉项目' : `新建${CATEGORY_META[category]?.title || '项目'}` }}</h2>
        <button type="button" aria-label="关闭" @click="emit('close')">×</button>
      </header>

      <div class="mpw-body">
        <div v-if="error" class="mpw-error" role="alert">{{ error }}</div>

        <template v-if="category === 'image'">
          <h3 class="mpw-step">选择样板</h3>
          <div class="mpw-tpls">
            <button
              v-for="tpl in templates"
              :key="tpl.id"
              type="button"
              class="mpw-tpl"
              :class="{ 'is-active': selectedTemplateId === tpl.id }"
              @click="selectedTemplateId = tpl.id"
            >
              <img :src="tpl.thumbnail" :alt="tpl.name" />
              <span>
                <strong>{{ tpl.name }}</strong>
                <small>{{ tpl.summary }}</small>
                <small>{{ tpl.canvas.width }}×{{ tpl.canvas.height }} · {{ tpl.modules.length }} 模块</small>
              </span>
            </button>
          </div>

          <h3 class="mpw-step">商品事实</h3>
          <div class="mpw-upload">
            <button type="button" class="mpw-file" @click="fileInput?.click()">
              {{ imageFile ? '更换商品图' : '上传商品图' }}
            </button>
            <input ref="fileInput" type="file" accept="image/*" hidden @change="pickImage" />
            <span>{{ imageFile ? imageFile.name : '可选，上传后自动归档到项目' }}</span>
          </div>
          <label class="mpw-field"><span>商品名</span><input v-model="productName" placeholder="已确认的商品名" /></label>
          <label class="mpw-field">
            <span>已确认卖点（每行一条，未填事实留空）</span>
            <textarea v-model="sellingPoints" rows="3" placeholder="不自动编造"></textarea>
          </label>
          <label class="mpw-field">
            <span>交付类型</span>
            <select v-model="target">
              <option value="detail-page">商品详情页（逐页 + 长图）</option>
              <option value="hero-image">商品主图</option>
              <option value="poster">活动海报</option>
              <option value="social-set">社媒套图</option>
            </select>
          </label>
        </template>

        <template v-else>
          <label class="mpw-field"><span>项目名称</span><input v-model="name" placeholder="给这个项目起个名字" /></label>
          <label class="mpw-field"><span>{{ CATEGORY_META[category]?.goalLabel || '创作目标' }}</span><textarea v-model="goal" rows="4" placeholder="写清时长、素材和交付要求"></textarea></label>
          <div class="mpw-grid">
            <label class="mpw-field"><span>时长</span><input v-model="duration" placeholder="45 秒" /></label>
            <label class="mpw-field"><span>{{ category === 'audio' ? '音色' : '画幅' }}</span><input v-model="ratio" :placeholder="category === 'audio' ? '自然女声' : '9:16'" /></label>
          </div>
        </template>
      </div>

      <footer class="mpw-foot">
        <button type="button" @click="emit('close')">取消</button>
        <button type="button" class="is-primary" :disabled="busy" @click="submit">{{ busy ? '创建中…' : '创建项目' }}</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.mpw-mask { position: fixed; inset: 0; z-index: 80; background: rgba(16, 20, 40, .38); display: grid; place-items: center; }
.mpw { width: 660px; max-width: 92vw; max-height: 88vh; display: flex; flex-direction: column; border-radius: var(--radius); background: var(--color-surface); border: 1px solid var(--color-border); box-shadow: 0 18px 48px rgba(10, 14, 40, .18); color: var(--color-text); }
.mpw-head { flex: 0 0 auto; padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--color-border); display: flex; align-items: center; justify-content: space-between; }
.mpw-head h2 { margin: 0; font-size: var(--font-size-md, 15px); }
.mpw-head button { border: 0; background: transparent; font-size: 18px; color: var(--color-text-tertiary); cursor: pointer; }
.mpw-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: var(--space-4); }
.mpw-step { margin: 0 0 var(--space-2); font-size: var(--font-size-sm); color: var(--color-text-secondary); }
.mpw-step:not(:first-child) { margin-top: var(--space-4); }
.mpw-tpls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.mpw-tpl { display: flex; gap: 8px; text-align: left; padding: 8px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text); cursor: pointer; }
.mpw-tpl.is-active { border-color: var(--color-primary); box-shadow: 0 0 0 2px var(--color-primary-soft, transparent); }
.mpw-tpl img { width: 108px; height: 76px; object-fit: cover; border-radius: var(--radius-sm); flex: 0 0 auto; }
.mpw-tpl span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mpw-tpl strong { font-size: var(--font-size-sm); }
.mpw-tpl small { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.mpw-upload { display: flex; align-items: center; gap: 10px; margin-bottom: var(--space-3); font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.mpw-file, .mpw-foot button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text); padding: 6px 10px; font-size: var(--font-size-sm); cursor: pointer; }
.mpw-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: var(--space-3); }
.mpw-field span { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.mpw-field input, .mpw-field textarea, .mpw-field select { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); padding: 7px 9px; font-size: var(--font-size-sm); outline: none; }
.mpw-field textarea { resize: vertical; }
.mpw-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.mpw-foot { flex: 0 0 auto; padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-border); display: flex; justify-content: flex-end; gap: 8px; }
.mpw-foot .is-primary { background: var(--color-primary); color: var(--viz-on-solid); border-color: var(--color-primary); font-weight: 600; }
.mpw-error { padding: 8px 10px; margin-bottom: var(--space-3); border-radius: var(--radius-sm); background: var(--color-surface-hover); font-size: var(--font-size-sm); }
</style>
