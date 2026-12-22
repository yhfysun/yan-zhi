<!--
教学模型舞台（kind === 'model'）：由 ygeo 内核按 sceneId 现场生成。

- 预览走内核产出的**矢量蓝图**（零 GPU）；像素级预览复用现有 three 视口。
- 遵守 docs/学习模式设计准则.md：模型是**当前步骤的讲解素材**，
  不做筛选器、不做科目页签、不带浏览导航。
- 硬约束 2：只呈现几何事实，不出现可制造/可施工/结构复核字样。
-->
<template>
  <div class="kms-root" :data-kernel-scene="sceneId">
    <div v-if="error" class="kms-error" role="alert">
      <strong>教学模型构建失败</strong>
      <span>{{ error }}</span>
    </div>

    <template v-else-if="asset">
      <div class="kms-preview">
        <!-- 内核产出的 SVG 是自生成的矢量图，用 <img> 渲染（不执行脚本） -->
        <img class="kms-svg" :src="svgDataUrl" :alt="`${asset.name} 几何示意图`" />
      </div>

      <dl class="kms-facts">
        <div v-for="f in asset.facts" :key="f.partId" class="kms-part">
          <dt>{{ f.partId }}</dt>
          <dd>
            尺寸 {{ f.size.join(' × ') }} {{ asset.units }} ·
            体积 {{ f.volume }} ·
            {{ f.watertight ? '水密' : '非水密' }} ·
            最小壁厚 {{ f.minWallThickness }}
          </dd>
        </div>
        <div v-for="(o, i) in observations" :key="`obs-${i}`" class="kms-part">
          <dt>{{ o.label }}</dt>
          <dd>{{ o.text }}</dd>
        </div>
      </dl>

      <p class="kms-boundary">
        几何示意图：仅表达几何事实，不含公差、工艺与结构复核。
      </p>
    </template>

    <div v-else class="kms-empty">该场景没有绑定教学模型</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { buildVisualLearningModel, findVisualLearningModel, type KernelAsset } from '@yan-zhi/shared';

const props = defineProps<{
  sceneId: string;
  /** 可调参数（缺省用 spec 里的默认值） */
  params?: Record<string, number>;
}>();

const asset = ref<KernelAsset | null>(null);
const error = ref('');

function rebuild(): void {
  error.value = '';
  asset.value = null;
  try {
    asset.value = buildVisualLearningModel(props.sceneId, props.params ?? {});
    if (!asset.value) error.value = `没有为场景 ${props.sceneId} 定义教学模型`;
  } catch (e) {
    // ★ 不静默回退：构建失败要如实报出来（例如参数组合让 pipe 内半径 ≥ 外半径）
    error.value = e instanceof Error ? e.message : String(e);
  }
}

// ★ 参数变化也要重建：脚本即真相源，参数是它的一部分
watch(() => [props.sceneId, JSON.stringify(props.params ?? {})], rebuild, { immediate: true });

const svgDataUrl = computed(() =>
  asset.value ? `data:image/svg+xml;utf8,${encodeURIComponent(asset.value.svg)}` : '',
);

const observations = computed(() => {
  const list: Array<{ label: string; text: string }> = [];
  for (const o of asset.value?.observations ?? []) {
    if (o.kind === 'clearance') {
      list.push({ label: `间隙 ${o.a} ↔ ${o.b}`, text: `${o.distance.toFixed(3)}` });
    } else if (o.kind === 'contact') {
      for (const p of o.pairs) {
        list.push({ label: `接触 ${p.a} ↔ ${p.b}`, text: `${p.relation}（距离 ${p.distance.toFixed(3)}）` });
      }
    } else if (o.kind === 'section') {
      list.push({ label: `截面 ${o.part} @ z=${o.z}`, text: `${o.loops} 个环，净面积 ${o.area.toFixed(2)}` });
    }
  }
  return list;
});

const observe = computed(() => findVisualLearningModel(props.sceneId)?.observe ?? '');
defineExpose({ observe });
</script>

<style scoped>
.kms-root { display: flex; flex-direction: column; gap: 10px; height: 100%; min-height: 0; }
.kms-preview { flex: 1 1 auto; min-height: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--color-surface); padding: 6px; overflow: auto; }
.kms-svg { display: block; width: 100%; height: auto; }
.kms-facts { margin: 0; font-size: 12px; color: var(--color-text-secondary); }
.kms-part { display: flex; gap: 8px; padding: 3px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.kms-part:last-child { border-bottom: none; }
.kms-part dt { flex: 0 0 auto; font-weight: 600; color: var(--color-text); }
.kms-part dd { margin: 0; }
.kms-boundary { margin: 0; font-size: 11px; color: var(--color-text-tertiary); }
.kms-error { display: flex; flex-direction: column; gap: 6px; padding: 12px; color: var(--el-color-danger); font-size: 12px; }
.kms-error span { font-family: var(--font-mono); white-space: pre-wrap; }
.kms-empty { display: flex; align-items: center; justify-content: center; height: 100%; font-size: 12px; color: var(--color-text-tertiary); }
</style>
