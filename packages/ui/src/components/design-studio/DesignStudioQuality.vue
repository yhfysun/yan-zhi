<script setup lang="ts">
// 智造设计 · 出图前质量复核面板
//   · 仅作用于已建模 / AI 生成的墙网（不含照片/扫描件栅格链路）
//   · error = 可 100% 判定的硬问题（断口/零长线/重复线/门窗挂空墙/描摹多段线）
//   · 建议确认 = 墙厚等规范偏差，不阻断出图
//   · 点击「定位」跳回编辑器选中那面墙 / 那个门窗（P0 验收）
import { computed } from 'vue';
import { ElMessage } from 'element-plus';
import { Check, TriangleAlert, MapPin, ShieldCheck, Download } from 'lucide-vue-next';
import {
  checkPlanQuality,
  type QualityFinding,
  type QualityTarget,
} from './design-quality';
import { buildQualityOverlayDoc, type OverlayFloor } from './design-quality-overlay';
import { planOpenings, planWalls } from './designStudioPlanStore';
import { floorLabel } from './designStudioFloors';

const emit = defineEmits<{
  (e: 'focus', payload: { floor: string; target: QualityTarget }): void;
}>();

const report = computed(() => checkPlanQuality());

const errors = computed(() => report.value.findings.filter((f) => f.severity === 'error'));
const advices = computed(() => report.value.findings.filter((f) => f.severity === 'advice'));
const wallsChecked = computed(() => report.value.floors.reduce((sum, r) => sum + r.checkedWalls, 0));
const openingsChecked = computed(() => report.value.floors.reduce((sum, r) => sum + r.checkedOpenings, 0));

function targetsLabel(finding: QualityFinding): string {
  return finding.targets
    .map((t) => (t.type === 'wall' ? '墙' : '门窗') + ' ' + t.id)
    .join('、');
}

function focusFirst(finding: QualityFinding): void {
  const target = finding.targets[0];
  if (!target) return;
  emit('focus', { floor: finding.floor, target });
}

/** 导出「复核叠图」单文件 HTML（甲方在微信里直接打开，无需 CAD/DXF） */
function exportOverlay(): void {
  const floors: OverlayFloor[] = report.value.floors.map((r) => ({
    floor: r.floor,
    label: floorLabel(r.floor),
    walls: planWalls(r.floor),
    openings: planOpenings(r.floor),
    report: r,
  }));
  if (!floors.length) {
    ElMessage.warning('当前没有可复核的墙网');
    return;
  }
  const html = buildQualityOverlayDoc(floors, {
    title: '出图前质量复核',
    generatedAt: new Date().toLocaleString('zh-CN'),
  });
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '质量复核叠图.html';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  ElMessage.success('已导出复核叠图，可直接发给甲方在微信里打开');
}
</script>

<template>
  <section class="ds-quality-card" :class="{ 'has-error': errors.length > 0 }" aria-label="出图前质量复核">
    <header class="ds-quality-head">
      <div>
        <span>QUALITY REVIEW · 出图前复核</span>
        <strong v-if="errors.length">
          <TriangleAlert :size="14" /> {{ errors.length }} 项需修复
        </strong>
        <strong v-else><ShieldCheck :size="14" /> 墙网通过复核</strong>
      </div>
    </header>

    <p class="ds-quality-note">
      仅复核已建模 / AI 生成的平面墙网；照片、扫描件等栅格识别结果不在本范围。
    </p>

    <div v-if="!report.floors.length" class="ds-quality-empty">当前没有可复核的墙网。</div>

    <ul v-if="errors.length" class="ds-quality-list">
      <li
        v-for="finding in errors"
        :key="finding.id"
        class="ds-quality-item error"
      >
        <button type="button" class="ds-quality-focus" @click="focusFirst(finding)" :title="`定位 ${targetsLabel(finding)}`">
          <MapPin :size="13" />
        </button>
        <div class="ds-quality-body">
          <strong>{{ finding.title }} · {{ floorLabel(finding.floor) }}</strong>
          <p>{{ finding.message }}</p>
          <small v-if="finding.recommendation">{{ finding.recommendation }}</small>
        </div>
      </li>
    </ul>

    <div v-if="advices.length" class="ds-quality-advice">
      <header><TriangleAlert :size="13" /> 建议确认 {{ advices.length }} 项（不阻断出图）</header>
      <ul class="ds-quality-list">
        <li
          v-for="finding in advices"
          :key="finding.id"
          class="ds-quality-item advice"
        >
          <button type="button" class="ds-quality-focus" @click="focusFirst(finding)" :title="`定位 ${targetsLabel(finding)}`">
            <MapPin :size="13" />
          </button>
          <div class="ds-quality-body">
            <strong>{{ finding.title }} · {{ floorLabel(finding.floor) }}</strong>
            <p>{{ finding.message }}</p>
            <small v-if="finding.recommendation">{{ finding.recommendation }}</small>
          </div>
        </li>
      </ul>
    </div>

    <footer class="ds-quality-foot">
      <span><Check :size="12" /> {{ wallsChecked }} 面墙 · {{ openingsChecked }} 个门窗已复核</span>
      <button type="button" class="ds-quality-export" @click="exportOverlay">
        <Download :size="13" /> 导出复核叠图（微信可看）
      </button>
    </footer>
  </section>
</template>

<style scoped>
.ds-quality-card {
  border: 1px solid var(--ds-border, #2a2f3a);
  border-radius: 10px;
  padding: 12px;
  margin: 10px 0;
  background: var(--ds-panel, rgba(255, 255, 255, 0.02));
}
.ds-quality-card.has-error {
  border-color: rgba(220, 80, 80, 0.5);
}
.ds-quality-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ds-quality-head span {
  font-size: 11px;
  letter-spacing: 0.08em;
  opacity: 0.6;
}
.ds-quality-head strong {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 14px;
}
.ds-quality-note {
  font-size: 12px;
  opacity: 0.6;
  margin: 8px 0;
  line-height: 1.4;
}
.ds-quality-empty {
  font-size: 13px;
  opacity: 0.7;
  padding: 6px 0;
}
.ds-quality-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ds-quality-item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 8px;
  border-radius: 8px;
  background: rgba(220, 80, 80, 0.08);
}
.ds-quality-item.advice {
  background: rgba(220, 170, 60, 0.08);
}
.ds-quality-item.error strong {
  color: #e57373;
}
.ds-quality-focus {
  flex: none;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 2px;
  border-radius: 6px;
}
.ds-quality-focus:hover {
  background: rgba(255, 255, 255, 0.12);
}
.ds-quality-body strong {
  font-size: 13px;
  display: block;
}
.ds-quality-body p {
  margin: 2px 0;
  font-size: 12px;
  line-height: 1.4;
}
.ds-quality-body small {
  font-size: 11px;
  opacity: 0.65;
}
.ds-quality-advice {
  margin-top: 10px;
}
.ds-quality-advice > header {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  opacity: 0.8;
  margin-bottom: 6px;
}
.ds-quality-foot {
  margin-top: 10px;
  font-size: 11px;
  opacity: 0.6;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ds-quality-foot span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.ds-quality-export {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--ds-border, #333);
  background: transparent;
  color: inherit;
  opacity: 1;
  border-radius: 8px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
.ds-quality-export:hover {
  border-color: #5b9dff;
  color: #5b9dff;
}
</style>
