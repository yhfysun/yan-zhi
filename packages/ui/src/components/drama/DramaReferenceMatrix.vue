<template>
  <!-- 方案 §5.3 参考矩阵：生成前按模型契约校验，超上限展示「被阻止 + 可删除项」。 -->
  <section class="drm" aria-label="参考矩阵">
    <header class="drm-head">
      <span class="drm-kicker">参考矩阵</span>
      <span class="drm-count">{{ references.length }} 项参考</span>
    </header>

    <div v-if="!references.length" class="drm-empty">
      还没有登记参考。角色、服装、场景、首尾帧与音频在演播台生成后会自动入列。
    </div>

    <div v-else class="drm-grid">
      <article
        v-for="reference in references"
        :key="reference.id"
        class="drm-item"
        :class="{ 'is-problem': problemIds.has(reference.id) }"
      >
        <span class="drm-role">{{ roleLabel(reference.role) }}</span>
        <span class="drm-label" :title="reference.label">{{ reference.label }}</span>
        <span class="drm-source">{{ sourceLabel(reference.source) }}</span>
        <span v-if="reference.required" class="drm-required">必需</span>
        <button
          v-if="removableIds.has(reference.id)"
          type="button"
          class="drm-remove"
          :title="'移除该参考以解除契约阻断'"
          @click="emit('remove-reference', reference.id)"
        >
          <X :size="12" />
          移除
        </button>
      </article>
    </div>

    <div v-if="contractMissing" class="drm-blocked is-warn">
      模型契约尚未发现：连接 LibTV 并选择模型后才能校验参考矩阵与时长上限。
    </div>
    <div v-else-if="validation && !validation.ok" class="drm-blocked" role="alert">
      <strong><ShieldAlert :size="13" /> 生成被模型契约阻止</strong>
      <ul>
        <li v-for="(issue, index) in validation.issues" :key="`${issue.code}-${index}`">
          {{ issue.message }}
        </li>
      </ul>
      <p v-if="validation.removableReferenceIds.length" class="drm-hint">
        可先移除上方标注「移除」的非必需参考，再重新发起生成。
      </p>
    </div>
    <div v-else-if="validation?.ok" class="drm-pass">
      <ShieldCheck :size="13" /> 参考矩阵通过当前模型契约校验。
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ShieldAlert, ShieldCheck, X } from 'lucide-vue-next';
import {
  validateDramaReferencesAgainstContract,
  type DramaMediaReference,
  type DramaReferenceRole,
} from '@yan-zhi/shared';

const props = defineProps<{
  references: DramaMediaReference[];
  /** 来自运行时 get_model 的最小契约；缺 key 表示契约未发现，此时不误判、只提示。 */
  contract?: {
    maxReferences: number;
    supportedReferenceRoles: DramaReferenceRole[];
    supportsFirstFrame?: boolean;
    nativeAudio: boolean;
    maxDurationSec?: number;
  } | null;
  requestedDurationSec?: number;
}>();

const emit = defineEmits<{
  (event: 'remove-reference', referenceId: string): void;
}>();

const ROLE_LABELS: Record<DramaReferenceRole, string> = {
  'character-identity': '角色身份',
  'character-outfit': '服装造型',
  'character-action': '动作参考',
  scene: '场景',
  prop: '道具',
  style: '风格',
  'first-frame': '首帧',
  'last-frame': '尾帧',
  audio: '音频',
  'video-motion': '视频动作',
};

function roleLabel(role: DramaReferenceRole): string { return ROLE_LABELS[role] || role; }
function sourceLabel(source: string): string {
  return { project: '项目', user: '手动', generated: '生成', external: '外部' }[source] || source;
}

const validation = computed(() => {
  if (!props.contract) return null;
  return validateDramaReferencesAgainstContract(props.references, props.contract, {
    ...(props.requestedDurationSec ? { requestedDurationSec: props.requestedDurationSec } : {}),
  });
});

const contractMissing = computed(() => !props.contract);

const problemIds = computed(() => new Set(
  (validation.value?.issues || [])
    .map((issue) => issue.referenceId)
    .filter((id): id is string => !!id),
));

const removableIds = computed(() => new Set(validation.value?.removableReferenceIds || []));
</script>

<style scoped>
.drm {
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.drm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.drm-kicker {
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 700;
}

.drm-count {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
}

.drm-empty {
  margin-top: 8px;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
}

.drm-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--space-2);
  margin-top: 8px;
}

.drm-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
}

.drm-item.is-problem {
  border-color: var(--color-danger);
}

.drm-role {
  padding: 1px var(--space-1);
  border-radius: var(--radius-xs);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.drm-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drm-source,
.drm-required {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.drm-required {
  color: var(--color-warning);
}

.drm-remove {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-danger);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.drm-remove:hover {
  border-color: var(--color-danger);
}

.drm-blocked {
  margin-top: 8px;
  padding: var(--space-2);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--color-danger) 8%, transparent);
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.drm-blocked.is-warn {
  border-color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 8%, transparent);
}

.drm-blocked strong {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--font-size-xs);
}

.drm-blocked ul {
  margin: 4px 0 0;
  padding-left: 18px;
  color: var(--color-text-secondary);
  line-height: var(--line-height-sm);
}

.drm-hint {
  margin: 4px 0 0;
  color: var(--color-text-tertiary);
}

.drm-pass {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  color: var(--color-success, var(--color-primary));
  font-size: var(--font-size-xs);
}
</style>
