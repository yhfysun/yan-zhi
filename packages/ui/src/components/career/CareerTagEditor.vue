<template>
  <div class="career-tag-editor" :class="{ 'is-full': reachedLimit }">
    <div v-if="modelValue.length" class="career-tag-list">
      <span v-for="(item, index) in modelValue" :key="`${item}-${index}`" class="career-tag">
        <span>{{ item }}</span>
        <button
          type="button"
          :aria-label="`移除 ${item}`"
          :disabled="disabled"
          @click="remove(index)"
        >
          <X :size="12" />
        </button>
      </span>
    </div>
    <div class="career-tag-entry">
      <input
        v-model="draft"
        type="text"
        :placeholder="reachedLimit ? `最多 ${maxItems} 项` : placeholder"
        :disabled="disabled || reachedLimit"
        @keydown="onKeydown"
        @blur="commit"
      />
      <button
        class="career-button small"
        type="button"
        :disabled="disabled || reachedLimit || !draft.trim()"
        @mousedown.prevent
        @click="commit"
      >
        <Plus :size="14" />
        添加
      </button>
    </div>
    <div v-if="availableSuggestions.length" class="career-tag-suggestions">
      <button
        v-for="suggestion in availableSuggestions"
        :key="suggestion"
        type="button"
        :disabled="disabled"
        @mousedown.prevent
        @click="addValues([suggestion])"
      >
        <Plus :size="11" />
        {{ suggestion }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, X } from 'lucide-vue-next';

const props = withDefaults(defineProps<{
  modelValue: readonly string[];
  placeholder?: string;
  suggestions?: readonly string[];
  maxItems?: number;
  disabled?: boolean;
}>(), {
  placeholder: '输入一项后回车，可连续添加多项',
  suggestions: () => [],
  maxItems: 12,
  disabled: false,
});
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>();

const draft = ref('');

const reachedLimit = computed(() => props.modelValue.length >= props.maxItems);
const availableSuggestions = computed(() => {
  const existing = new Set(props.modelValue.map((item) => item.trim().toLowerCase()));
  return props.suggestions
    .filter((item) => item.trim() && !existing.has(item.trim().toLowerCase()))
    .slice(0, 6);
});

function normalize(value: string): string[] {
  return value
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function addValues(values: string[]): void {
  if (props.disabled || reachedLimit.value) return;
  const seen = new Set(props.modelValue.map((item) => item.trim().toLowerCase()));
  const next = [...props.modelValue];
  for (const value of values) {
    const trimmed = value.trim().slice(0, 80);
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key) || next.length >= props.maxItems) continue;
    seen.add(key);
    next.push(trimmed);
  }
  if (next.length !== props.modelValue.length) emit('update:modelValue', next);
}

function commit(): void {
  const values = normalize(draft.value);
  if (!values.length) {
    draft.value = '';
    return;
  }
  addValues(values);
  draft.value = '';
}

function remove(index: number): void {
  if (props.disabled) return;
  emit('update:modelValue', props.modelValue.filter((_, itemIndex) => itemIndex !== index));
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commit();
  }
}
</script>
