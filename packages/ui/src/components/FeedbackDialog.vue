<template>
  <el-dialog
    v-model="feedbackDialogOpen"
    width="min(680px, 94vw)"
    :show-close="false"
    append-to-body
    destroy-on-close
    class="feedback-dialog"
  >
    <div class="fb-shell">
      <header class="fb-head">
        <div>
          <span class="fb-kicker">帮助与改进</span>
          <h2>问题反馈</h2>
        </div>
        <button type="button" class="fb-close" aria-label="关闭问题反馈" @click="closeFeedbackDialog">
          <el-icon :size="18"><Close /></el-icon>
        </button>
      </header>

      <div class="fb-tabs" role="tablist" aria-label="反馈视图">
        <button type="button" role="tab" :aria-selected="feedbackDialogTab === 'submit'" :class="{ active: feedbackDialogTab === 'submit' }" @click="feedbackDialogTab = 'submit'">
          提交反馈
        </button>
        <button type="button" role="tab" :aria-selected="feedbackDialogTab === 'mine'" :class="{ active: feedbackDialogTab === 'mine' }" @click="feedbackDialogTab = 'mine'">
          我的反馈
        </button>
      </div>

      <div v-if="feedbackDialogTab === 'submit'" class="fb-body">
        <el-form label-position="top" @submit.prevent="submit">
          <el-form-item label="反馈类型">
            <el-select v-model="form.category" style="width: 100%">
              <el-option v-for="item in categoryOptions" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
          </el-form-item>
          <el-form-item label="问题描述">
            <el-input
              v-model="form.content"
              type="textarea"
              :rows="6"
              maxlength="5000"
              show-word-limit
              resize="vertical"
              placeholder="请写下操作步骤、实际结果和预期结果"
            />
          </el-form-item>

          <div class="fb-upload-head">
            <span>图片（最多 {{ maxImages }} 张，单张不超过 4MB）</span>
            <span>{{ images.length }}/{{ maxImages }}</span>
          </div>
          <input
            ref="fileInput"
            class="fb-file-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            @change="onPickFiles"
          />
          <div class="fb-images">
            <div v-for="(image, index) in images" :key="`${image.name}-${index}`" class="fb-image-card">
              <img :src="image.data" :alt="image.name" />
              <button type="button" class="fb-image-remove" :aria-label="`移除 ${image.name}`" @click="removeImage(index)">
                <el-icon :size="13"><Close /></el-icon>
              </button>
              <span class="fb-image-name">{{ image.name }}</span>
            </div>
            <button v-if="images.length < maxImages" type="button" class="fb-add-image" @click="fileInput?.click()">
              <el-icon :size="22"><Picture /></el-icon>
              <span>添加图片</span>
            </button>
          </div>

          <el-alert v-if="submitError" :title="submitError" type="error" show-icon :closable="false" class="fb-alert" />
          <div class="fb-actions">
            <el-button @click="closeFeedbackDialog">取消</el-button>
            <el-button type="primary" :loading="submitting" @click="submit">提交反馈</el-button>
          </div>
        </el-form>
      </div>

      <div v-else class="fb-body fb-history">
        <div class="fb-history-toolbar">
          <span>最近提交的反馈</span>
          <el-button text size="small" :loading="mineLoading" @click="loadMine">刷新</el-button>
        </div>
        <div v-if="mineLoading && !mineItems.length" class="fb-skeleton">
          <el-skeleton :rows="4" animated />
        </div>
        <el-empty v-else-if="!mineItems.length" description="还没有提交过反馈" :image-size="76" />
        <div v-else class="fb-history-list">
          <article v-for="item in mineItems" :key="item.id" class="fb-entry">
            <div class="fb-entry-head">
              <div class="fb-entry-badges">
                <span class="fb-category">{{ FEEDBACK_CATEGORY_LABELS[item.category] }}</span>
                <span class="fb-status" :class="`is-${item.status}`">{{ FEEDBACK_STATUS_LABELS[item.status] }}</span>
              </div>
              <time>{{ formatTime(item.createdAt) }}</time>
            </div>
            <h3>{{ item.title }}</h3>
            <p>{{ item.content }}</p>
            <div v-if="item.images.length" class="fb-history-images">
              <a v-for="image in item.images" :key="image.id" :href="feedbackImageSrc(image)" target="_blank" rel="noopener">
                <img :src="feedbackImageSrc(image)" :alt="image.name" loading="lazy" />
              </a>
            </div>
            <div v-if="item.adminNote" class="fb-reply">
              <strong>处理回复</strong>
              <p>{{ item.adminNote }}</p>
            </div>
          </article>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Close, Picture } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { feedbackDialogOpen, feedbackDialogTab, closeFeedbackDialog } from '../composables/useFeedbackDialog';
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  feedbackImageSrc,
  listMyFeedback,
  submitFeedback,
  type FeedbackCategory,
  type FeedbackItem,
} from '../api/feedback';

const maxImages = 4;
const maxFileBytes = 4 * 1024 * 1024;
const clientVersion = String((import.meta as any).env?.VITE_APP_VERSION || '0.1.1');
const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const fileInput = ref<HTMLInputElement | null>(null);
const submitting = ref(false);
const submitError = ref('');
const mineLoading = ref(false);
const mineItems = ref<FeedbackItem[]>([]);
const images = ref<Array<{ name: string; mime: string; data: string }>>([]);
const form = reactive({
  category: 'bug' as FeedbackCategory,
  content: '',
});

const categoryOptions = computed(() =>
  (Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((value) => ({
    value,
    label: FEEDBACK_CATEGORY_LABELS[value],
  })),
);

function formatTime(value: number) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
}

function resetForm() {
  form.category = 'bug';
  form.content = '';
  images.value = [];
  submitError.value = '';
  if (fileInput.value) fileInput.value.value = '';
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function onPickFiles(event: Event) {
  submitError.value = '';
  const input = event.target as HTMLInputElement;
  const selected = Array.from(input.files || []);
  input.value = '';
  if (!selected.length) return;
  if (images.value.length + selected.length > maxImages) {
    ElMessage.warning(`最多上传 ${maxImages} 张图片`);
    return;
  }
  for (const file of selected) {
    if (!allowedTypes.has(file.type)) {
      ElMessage.warning(`${file.name} 不是支持的图片格式`);
      continue;
    }
    if (file.size > maxFileBytes) {
      ElMessage.warning(`${file.name} 超过 4MB`);
      continue;
    }
    try {
      const data = await readFile(file);
      images.value.push({ name: file.name, mime: file.type, data });
    } catch {
      ElMessage.warning(`${file.name} 读取失败`);
    }
  }
}

function removeImage(index: number) {
  images.value.splice(index, 1);
}

async function loadMine() {
  if (mineLoading.value) return;
  mineLoading.value = true;
  const result = await listMyFeedback();
  mineLoading.value = false;
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  mineItems.value = result.data?.feedback || [];
}

async function submit() {
  submitError.value = '';
  if (form.content.trim().length < 5) {
    submitError.value = '请填写至少 5 个字符的问题描述';
    return;
  }
  const content = form.content.trim();
  const title = content.replace(/\s+/g, ' ').slice(0, 40);
  submitting.value = true;
  const result = await submitFeedback({
    category: form.category,
    title,
    content,
    pageUrl: typeof window !== 'undefined' ? window.location.href : '',
    clientVersion,
    images: images.value,
  });
  submitting.value = false;
  if ('error' in result) {
    submitError.value = result.error;
    return;
  }
  ElMessage.success('反馈已提交，感谢你的帮助');
  resetForm();
  feedbackDialogTab.value = 'mine';
  await loadMine();
}

watch(
  () => feedbackDialogOpen.value && feedbackDialogTab.value === 'mine',
  (active) => { if (active) void loadMine(); },
  { immediate: true },
);
</script>

<style scoped>
.fb-shell {
  color: var(--color-text);
}

.fb-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 2px 2px 14px;
}

.fb-kicker {
  display: block;
  margin-bottom: 3px;
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 700;
}

.fb-head h2 {
  margin: 0;
  font-size: 21px;
  line-height: 1.25;
}

.fb-close {
  display: grid;
  width: 36px;
  height: 36px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 9px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.fb-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  margin-bottom: 18px;
  border-radius: 10px;
  background: var(--color-surface-hover);
}

.fb-tabs button {
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.fb-tabs button.active {
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: 0 1px 5px rgba(15, 23, 42, 0.12);
}

.fb-body {
  max-height: min(68vh, 720px);
  overflow: auto;
  padding: 2px 4px 4px 2px;
}

.fb-upload-head,
.fb-history-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.fb-file-input { display: none; }

.fb-images {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 10px;
}

.fb-image-card,
.fb-add-image {
  position: relative;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border-radius: 9px;
}

.fb-image-card {
  border: 1px solid var(--color-border);
  background: var(--color-surface-hover);
}

.fb-image-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fb-image-remove {
  position: absolute;
  top: 5px;
  right: 5px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.76);
  color: #fff;
  cursor: pointer;
}

.fb-image-name {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  overflow: hidden;
  padding: 14px 6px 4px;
  background: linear-gradient(transparent, rgba(15, 23, 42, 0.78));
  color: #fff;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fb-add-image {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px dashed var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.fb-add-image:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.fb-alert { margin-top: 14px; }
.fb-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }

.fb-history { min-height: 220px; }

.fb-history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fb-entry {
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  background: var(--color-surface);
}

.fb-entry-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.fb-entry-badges { display: flex; flex-wrap: wrap; gap: 6px; }

.fb-category,
.fb-status {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.fb-category { background: var(--color-surface-hover); color: var(--color-text-secondary); }
.fb-status.is-open { background: rgba(245, 158, 11, 0.13); color: #b45309; }
.fb-status.is-in_progress { background: rgba(59, 130, 246, 0.13); color: #1d4ed8; }
.fb-status.is-resolved { background: rgba(34, 197, 94, 0.13); color: #15803d; }
.fb-status.is-closed { background: var(--color-surface-hover); color: var(--color-text-secondary); }

.fb-entry time {
  flex: none;
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.fb-entry h3 {
  margin: 10px 0 5px;
  font-size: 14px;
}

.fb-entry > p,
.fb-reply p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-history-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.fb-history-images a {
  width: 68px;
  height: 52px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 7px;
}

.fb-history-images img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fb-reply {
  margin-top: 10px;
  padding: 9px 10px;
  border-left: 2px solid var(--color-primary);
  border-radius: 0 7px 7px 0;
  background: var(--color-primary-soft);
}

.fb-reply strong { display: block; margin-bottom: 3px; font-size: 12px; }

@media (max-width: 540px) {
  .fb-body { max-height: 72vh; }
  .fb-images { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fb-entry-head { align-items: flex-start; flex-direction: column; gap: 6px; }
}
</style>
