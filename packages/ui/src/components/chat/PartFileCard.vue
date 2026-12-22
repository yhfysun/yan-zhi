<!--
模型卡片（model_eval 产物）
- 只拿到模型定义（.ypart.json）+ 产物路径；网格数据由前端按路径读取，不进模型上下文。
- 预览走内核产出的**矢量蓝图**（零 GPU）；像素级预览复用现有 three 视口，不在这里另起渲染器。
- 硬约束 2：卡片必须写明「仅几何事实」，不得出现可制造/可施工/结构复核字样。
-->
<template>
  <div class="pf-card">
    <div class="pf-head">
      <el-icon><Box /></el-icon>
      <span class="pf-title">{{ part.name }}</span>
      <span class="pf-tag">{{ part.partCount }} 个部件</span>
      <span class="pf-tag">单位 {{ part.units }}</span>
      <div class="pf-actions">
        <a
          v-for="item in downloads"
          :key="item.format"
          class="pf-btn"
          :href="item.url"
          target="_blank"
          rel="noopener"
        >{{ item.label }}</a>
      </div>
    </div>

    <div class="pf-body">
      <div v-if="error" class="pf-err">{{ error }}</div>
      <div v-else class="pf-main">
        <div class="pf-preview">
          <img v-if="svgUrl" class="pf-svg" :src="svgUrl" :alt="`${part.name} 几何示意图`" />
          <div v-else class="pf-empty">本次未产出 SVG 蓝图</div>
        </div>
        <div class="pf-facts">
          <div v-for="p in part.parts" :key="p.name" class="pf-part">
            <div class="pf-part-name">
              {{ p.name }}
              <span class="pf-state" :class="{ bad: !p.watertight }">
                {{ p.watertight ? '水密' : '非水密' }}
              </span>
            </div>
            <div class="pf-row">尺寸 {{ p.boundingBox.size.join(' × ') }}</div>
            <div class="pf-row">体积 {{ p.volume }}</div>
            <div class="pf-row">表面积 {{ p.surfaceArea }}</div>
            <div class="pf-row">最小壁厚 {{ p.wallThickness.min }}</div>
          </div>
          <div v-if="part.violations.length" class="pf-violations">
            <div class="pf-violations-title">约束违反 {{ part.violations.length }} 条</div>
            <div v-for="(v, i) in part.violations" :key="i" class="pf-row">{{ v }}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="pf-foot">
      几何示意图：仅表达几何事实，不含公差、工艺与结构复核，不可作为工程图使用。
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Box } from '@element-plus/icons-vue';
import { API_BASE, mediaAuthQuery } from '../../api/client';
import type { ModelOutputFormat, PartFile } from '../../utils/part-file';

const props = defineProps<{ part: PartFile }>();

/** 本轮没有产物路径时报错（文件被清理或工具异常），不静默显示空卡片 */
const error = computed(() => {
  if (!props.part.partFile) return '模型定义缺失（可能已被清理）';
  if (Object.keys(props.part.outputs).length === 0) return '本次没有产出可预览的文件';
  return '';
});

function streamUrl(path: string): string {
  return `${API_BASE}/workspace/file-stream?path=${encodeURIComponent(path)}${mediaAuthQuery()}`;
}

const svgUrl = computed(() => {
  const path = props.part.outputs.svg;
  return path ? streamUrl(path) : '';
});

const LABELS: Record<ModelOutputFormat, string> = {
  glb: 'GLB',
  svg: 'SVG 蓝图',
  obj: 'OBJ',
  stl: 'STL',
};

const downloads = computed(() =>
  (Object.entries(props.part.outputs) as Array<[ModelOutputFormat, string]>)
    .map(([format, path]) => ({ format, label: LABELS[format] ?? format, url: streamUrl(path) })),
);
</script>

<style scoped>
.pf-card { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; background: var(--el-fill-color-blank); margin: 10px 0; overflow: hidden; }
.pf-head { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-bottom: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-lighter); }
.pf-head .el-icon { color: var(--el-color-primary); }
.pf-title { font-size: 13px; font-weight: 600; color: var(--color-text); }
.pf-tag { font-size: 11px; color: var(--color-text-secondary); border: 1px solid var(--el-border-color-lighter); border-radius: 4px; padding: 0 5px; }
.pf-actions { margin-left: auto; display: flex; gap: 6px; }
.pf-btn { font-size: 12px; padding: 2px 9px; border-radius: 5px; border: 1px solid var(--btn-border); background: var(--btn-bg); color: var(--color-text-secondary); cursor: pointer; text-decoration: none; }
.pf-btn:hover { background: var(--btn-bg-hover); color: var(--color-text); }
.pf-body { padding: 10px; }
.pf-main { display: flex; gap: 12px; align-items: flex-start; }
.pf-preview { flex: 1 1 auto; min-width: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--color-surface); padding: 4px; }
.pf-svg { display: block; width: 100%; height: auto; }
.pf-facts { flex: 0 0 220px; font-size: 12px; color: var(--color-text-secondary); }
.pf-part { padding: 6px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.pf-part:last-child { border-bottom: none; }
.pf-part-name { font-weight: 600; color: var(--color-text); margin-bottom: 3px; }
.pf-state { font-size: 11px; margin-left: 6px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--el-color-success); color: var(--el-color-success); }
.pf-state.bad { border-color: var(--el-color-danger); color: var(--el-color-danger); }
.pf-row { line-height: 1.7; }
.pf-violations { margin-top: 8px; color: var(--el-color-danger); }
.pf-violations-title { font-weight: 600; }
.pf-empty { display: flex; align-items: center; justify-content: center; height: 160px; font-size: 12px; color: var(--color-text-tertiary); }
.pf-err { font-size: 12px; color: var(--el-color-danger); padding: 6px; white-space: pre-wrap; }
.pf-foot { padding: 7px 12px; font-size: 11px; color: var(--color-text-tertiary); border-top: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-lighter); }
</style>
