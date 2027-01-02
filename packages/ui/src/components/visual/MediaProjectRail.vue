<!-- 多媒体工作室统一分类项目台：筛选固定顶部、列表独立滚动。 -->
<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { mediaProjectsApi, type MediaProjectItem } from '../../api/visual-studio';

const props = defineProps<{ category: string; label?: string; activeId?: string }>();
const emit = defineEmits<{ select: [item: MediaProjectItem]; create: [] }>();

const items = ref<MediaProjectItem[]>([]);
const keyword = ref('');
const loading = ref(false);
const error = ref('');

async function reload() {
  loading.value = true;
  error.value = '';
  try {
    items.value = await mediaProjectsApi.list(props.category, keyword.value.trim());
  } catch (e) {
    items.value = [];
    error.value = e instanceof Error ? e.message : '读取项目失败';
  } finally {
    loading.value = false;
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
function onSearch() {
  clearTimeout(timer);
  timer = setTimeout(() => { void reload(); }, 180);
}

defineExpose({ reload });
watch(() => props.category, () => { keyword.value = ''; void reload(); });
onMounted(() => { void reload(); });

function statusLabel(status: string): string {
  return status === 'delivered' ? '已交付' : status === 'in-progress' ? '进行中' : '草稿';
}
</script>

<template>
  <aside class="mpr" :aria-label="`${category}项目台`">
    <div class="mpr-head">
      <div class="mpr-title">
        <strong>{{ label || '项目' }}</strong>
        <span>{{ items.length }}</span>
      </div>
      <input
        v-model="keyword"
        class="mpr-search"
        type="search"
        placeholder="搜索项目"
        aria-label="搜索项目"
        @input="onSearch"
      />
      <button type="button" class="mpr-new" @click="emit('create')">+ 新建项目</button>
    </div>
    <div class="mpr-list">
      <div v-if="error" class="mpr-error" role="alert">{{ error }}</div>
      <div v-else-if="loading" class="mpr-empty">正在读取项目…</div>
      <div v-else-if="!items.length" class="mpr-empty">
        还没有项目
        <button type="button" @click="emit('create')">新建第一个项目</button>
      </div>
      <template v-else>
        <button
          v-for="item in items"
          :key="item.id"
          type="button"
          class="mpr-item"
          :class="{ 'is-active': item.id === activeId }"
          @click="emit('select', item)"
        >
          <span class="mpr-mark" aria-hidden="true">{{ item.name.slice(0, 1) }}</span>
          <span class="mpr-copy">
            <strong :title="item.name">{{ item.name }}</strong>
            <small :title="item.meta">{{ item.meta }}</small>
          </span>
          <span class="mpr-status" :class="`is-${item.status}`">{{ statusLabel(item.status) }}</span>
        </button>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.mpr { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--color-surface); border-right: 1px solid var(--color-border); }
.mpr-head { flex: 0 0 auto; padding: var(--space-3) var(--space-3) var(--space-2); border-bottom: 1px solid var(--color-border); display: flex; flex-direction: column; gap: var(--space-2); }
.mpr-title { display: flex; align-items: baseline; gap: 6px; font-size: var(--font-size-sm); }
.mpr-title span { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.mpr-search {
  width: 100%; box-sizing: border-box; border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-bg); color: var(--color-text); padding: 6px 8px; font-size: var(--font-size-sm); outline: none;
}
.mpr-search:focus { border-color: var(--color-primary); }
.mpr-new {
  border: 1px solid var(--color-primary); border-radius: var(--radius-sm); background: var(--color-primary);
  color: var(--viz-on-solid); padding: 7px 10px; font-size: var(--font-size-sm); font-weight: 600; cursor: pointer;
}
.mpr-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: var(--space-2); display: flex; flex-direction: column; gap: 4px; }
.mpr-item {
  display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; padding: 8px;
  border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent;
  color: var(--color-text); cursor: pointer;
}
.mpr-item:hover { background: var(--color-surface-hover); }
.mpr-item.is-active { background: var(--color-primary-soft, var(--color-surface-hover)); border-color: var(--color-primary); }
.mpr-mark {
  width: 30px; height: 30px; flex: 0 0 auto; border-radius: var(--radius-sm);
  display: grid; place-items: center; font-weight: 600; font-size: var(--font-size-xs);
  background: var(--color-primary-soft, var(--color-surface-hover)); color: var(--color-primary);
}
.mpr-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
.mpr-copy strong, .mpr-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpr-copy strong { font-size: var(--font-size-sm); font-weight: 600; }
.mpr-copy small { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.mpr-status { font-size: var(--font-size-xs); color: var(--color-text-tertiary); white-space: nowrap; }
.mpr-status.is-delivered { color: var(--color-success, var(--color-primary)); }
.mpr-empty { font-size: var(--font-size-xs); color: var(--color-text-tertiary); padding: var(--space-4) var(--space-2); text-align: center; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.mpr-empty button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text); padding: 4px 8px; cursor: pointer; }
.mpr-error { font-size: var(--font-size-xs); padding: var(--space-2); color: var(--color-text); }
</style>
