<script setup lang="ts">
import { ref } from 'vue';
import {
  AlertTriangle,
  Box,
  Check,
  Database,
  FileUp,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-vue-next';
import {
  formatLoadTime,
  formatModelBytes,
  formatModelCount,
  qualityStatusLabel,
  visualModelQualityChecks,
  type VisualModelAsset,
  type VisualModelQualityStatus,
} from './visualModelLibrary';

const props = defineProps<{
  models: VisualModelAsset[];
  activeModelId: string;
  loadTimes: Record<string, number>;
  loading: boolean;
  busy: boolean;
  message: string;
  error: string;
}>();

const emit = defineEmits<{
  'import-file': [file: File];
  select: [id: string];
  approve: [id: string];
  reject: [id: string];
  remove: [id: string];
}>();

const pendingDeleteId = ref('');

function statusClass(status: VisualModelQualityStatus): string {
  return `is-${status}`;
}

function importFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) emit('import-file', file);
  input.value = '';
}

function deleteModel(model: VisualModelAsset): void {
  if (pendingDeleteId.value !== model.id) {
    pendingDeleteId.value = model.id;
    return;
  }
  pendingDeleteId.value = '';
  emit('remove', model.id);
}
</script>

<template>
  <section class="visual-model-library" data-visual-model-library aria-labelledby="visual-model-library-title">
    <header class="visual-model-library-head">
      <div>
        <span>真实 GLB 模型库</span>
        <h2 id="visual-model-library-title">模型与教学验收</h2>
        <p>本地文件缓存在当前设备；只有通过教学可用性验收的模型才能接入医学三维场景。</p>
      </div>
      <label
        class="visual-model-import"
        :class="{ disabled: busy }"
        :aria-disabled="busy"
        data-visual-model-import
      >
        <FileUp :size="16" />
        <span>{{ busy ? '正在处理' : '导入 GLB' }}</span>
        <input
          type="file"
          accept=".glb,model/gltf-binary"
          :disabled="busy"
          aria-label="导入本地 GLB 模型"
          @change="importFile"
        />
      </label>
    </header>

    <div v-if="loading" class="visual-model-library-state" role="status">
      <Database :size="16" />正在读取本机模型缓存
    </div>
    <p v-if="message" class="visual-model-library-state is-success" role="status">
      <Check :size="15" />{{ message }}
    </p>
    <p v-if="error" class="visual-model-library-state is-error" role="alert">
      <AlertTriangle :size="15" />{{ error }}
    </p>

    <div class="visual-model-grid">
      <article
        v-for="model in models"
        :key="model.id"
        class="visual-model-card"
        :class="{ 'is-active': model.id === activeModelId }"
        :data-visual-model-card="model.id"
      >
        <header>
          <span class="visual-model-mark">
            <Box :size="20" />
          </span>
          <div>
            <small>{{ model.origin === 'builtin' ? '内置审核模型' : '本地缓存模型' }}</small>
            <h3>{{ model.name }}</h3>
          </div>
          <span class="visual-model-status" :class="statusClass(model.qualityStatus)">
            <ShieldCheck v-if="model.qualityStatus === 'approved'" :size="13" />
            <AlertTriangle v-else :size="13" />
            {{ qualityStatusLabel(model.qualityStatus) }}
          </span>
        </header>

        <p class="visual-model-description">{{ model.description }}</p>

        <dl class="visual-model-metrics">
          <div><dt>文件大小</dt><dd>{{ formatModelBytes(model.metrics.fileBytes) }}</dd></div>
          <div><dt>三角面</dt><dd>{{ formatModelCount(model.metrics.triangleCount) }}</dd></div>
          <div><dt>网格</dt><dd>{{ formatModelCount(model.metrics.meshCount) }}</dd></div>
          <div><dt>贴图</dt><dd>{{ formatModelCount(model.metrics.textureCount) }}</dd></div>
          <div>
            <dt>加载耗时</dt>
            <dd>{{ formatLoadTime(model.metrics.loadTimeMs ?? loadTimes[model.id]) }}</dd>
          </div>
        </dl>

        <section class="visual-model-usability" aria-label="教学可用性检查">
          <header>
            <b>教学可用性</b>
            <span>{{ model.reviewNote }}</span>
          </header>
          <ul>
            <li
              v-for="check in visualModelQualityChecks(model)"
              :key="check.key"
              :class="{ failed: !check.ok }"
            >
              <Check v-if="check.ok" :size="13" />
              <X v-else :size="13" />
              <span><b>{{ check.label }}</b><small>{{ check.detail }}</small></span>
            </li>
          </ul>
        </section>

        <footer>
          <p>
            <span>{{ model.license || '未标注许可' }}</span>
            <a
              v-if="model.licenseUrl"
              :href="model.licenseUrl"
              target="_blank"
              rel="noreferrer"
            >许可原文</a>
          </p>
          <div class="visual-model-actions">
            <button
              v-if="model.qualityStatus === 'pending'"
              type="button"
              class="approve"
              :disabled="busy"
              @click="emit('approve', model.id)"
            >
              <ShieldCheck :size="14" />通过验收
            </button>
            <button
              v-if="model.origin === 'local' && model.qualityStatus !== 'rejected'"
              type="button"
              :disabled="busy"
              @click="emit('reject', model.id)"
            >
              <AlertTriangle :size="14" />标记问题
            </button>
            <button
              type="button"
              class="select"
              :class="{ active: model.id === activeModelId }"
              :disabled="busy || model.qualityStatus !== 'approved'"
              @click="emit('select', model.id)"
            >
              <Check v-if="model.id === activeModelId" :size="14" />
              {{ model.id === activeModelId ? '医学场景使用中' : '用于医学场景' }}
            </button>
            <button
              v-if="model.origin === 'local'"
              type="button"
              class="danger"
              :disabled="busy"
              @click="deleteModel(model)"
            >
              <Trash2 :size="14" />
              {{ pendingDeleteId === model.id ? '再次点击删除' : '删除缓存' }}
            </button>
          </div>
        </footer>
      </article>
    </div>
  </section>
</template>

<style scoped src="./visual-model-library.css"></style>
