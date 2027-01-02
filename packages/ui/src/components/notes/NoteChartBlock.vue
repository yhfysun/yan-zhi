<script setup lang="ts">
/**
 * 笔记「可编辑表格 / 统计图表」块（2027-01-01 重做）。
 *
 * 阅读态只显示干净的表格或单张多系列图表，不露任何编辑控件；
 * 双击块进入编辑态，才出现类型切换 / 行列增删 / 单元格输入，改数值即刷新图表。
 * 图表由 note-chart-svg.ts 产出单张 SVG（一张图多条线 / 多组柱 / 饼图 / 环形图）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  NOTE_CHART_KINDS,
  NOTE_CHART_LABELS,
  addNoteColumn,
  addNoteRow,
  deleteNoteColumn,
  deleteNoteRow,
  parseNoteTableData,
  serializeNoteTableData,
  setNoteCell,
  setNoteChartKind,
  setNoteColumn,
  setNotePieSeries,
  type NoteChartKind,
  type NoteTableData,
} from '../../utils/note-table-block';
import { buildNoteChartModel, buildNoteChartSvg } from '../../utils/note-chart-svg';

const props = withDefaults(defineProps<{ modelValue: string; deletable?: boolean }>(), { deletable: true });
const emit = defineEmits<{ 'update:modelValue': [md: string]; delete: [] }>();

const root = ref<HTMLElement | null>(null);
const editing = ref(false);
const data = ref<NoteTableData>(parseNoteTableData(props.modelValue));
const selRow = ref<number | null>(null);
const selCol = ref<number | null>(null);
const model = computed(() => buildNoteChartModel(data.value));
const chartSvg = computed(() => buildNoteChartSvg(data.value));
const isPie = computed(() => data.value.chart === 'pie' || data.value.chart === 'donut');

function commit(next: NoteTableData) {
  data.value = next;
  emit('update:modelValue', serializeNoteTableData(next));
}

function enterEdit() {
  editing.value = true;
}
function exitEdit() {
  editing.value = false;
  selRow.value = null;
  selCol.value = null;
}

function applyAct(act: 'addRow' | 'addCol' | 'delRow' | 'delCol') {
  const cur = data.value;
  if (act === 'addRow') { commit(addNoteRow(cur)); selRow.value = cur.rows.length; return; }
  if (act === 'addCol') { commit(addNoteColumn(cur)); selCol.value = cur.columns.length; return; }
  if (act === 'delRow') {
    const idx = selRow.value ?? cur.rows.length - 1;
    commit(deleteNoteRow(cur, idx));
    selRow.value = null;
    return;
  }
  const idx = selCol.value ?? cur.columns.length - 1;
  commit(deleteNoteColumn(cur, idx));
  selCol.value = null;
}

function onCell(row: number, col: number, ev: Event) {
  selRow.value = row;
  selCol.value = col;
  commit(setNoteCell(data.value, row, col, (ev.target as HTMLInputElement).value));
}

function onHead(col: number, ev: Event) {
  selCol.value = col;
  commit(setNoteColumn(data.value, col, (ev.target as HTMLInputElement).value));
}

function onKind(kind: NoteChartKind) {
  commit(setNoteChartKind(data.value, kind));
}

function onPieSeries(col: number) {
  commit(setNotePieSeries(data.value, col));
}

function onWindowMouseDown(ev: MouseEvent) {
  if (!editing.value) return;
  const target = ev.target as Node | null;
  if (!target || root.value?.contains(target)) return;
  // 宿主右键菜单 / 格式栏浮层里的操作不算离开编辑态
  const el = target as Element;
  if (el.closest?.('.bne-ctx, .bne-ctx-backdrop, .nfb-pop, .nse-bar, .ncf-menu')) return;
  exitEdit();
}

function onWindowKey(ev: KeyboardEvent) {
  if (editing.value && ev.key === 'Escape') exitEdit();
}

onMounted(() => {
  window.addEventListener('mousedown', onWindowMouseDown);
  window.addEventListener('keydown', onWindowKey);
});
onBeforeUnmount(() => {
  window.removeEventListener('mousedown', onWindowMouseDown);
  window.removeEventListener('keydown', onWindowKey);
});

watch(() => props.modelValue, (md) => {
  if (md === serializeNoteTableData(data.value)) return; // 本地回写，不重挂表格
  data.value = parseNoteTableData(md);
  selRow.value = null;
  selCol.value = null;
});

defineExpose({ enterEdit, exitEdit, applyAct });
</script>

<template>
  <div
    ref="root"
    class="ntb"
    :class="{ 'is-editing': editing }"
    :data-editing="editing ? 'true' : 'false'"
    data-note-chart-block
    title="双击编辑表格 / 图表"
    @dblclick.stop="enterEdit"
  >
    <!-- 编辑态才出现的控制条 -->
    <div v-if="editing" class="ntb-bar" data-chart-bar>
      <div class="ntb-kinds">
        <button
          v-for="kind in NOTE_CHART_KINDS"
          :key="kind"
          type="button"
          :data-chart-kind="kind"
          :class="{ on: data.chart === kind }"
          @click="onKind(kind)"
        >{{ NOTE_CHART_LABELS[kind] }}</button>
      </div>
      <span class="ntb-sep" />
      <div class="ntb-acts">
        <button type="button" data-table-act="addRow" title="在末尾加一行" @click="applyAct('addRow')">+行</button>
        <button type="button" data-table-act="addCol" title="在末尾加一列" @click="applyAct('addCol')">+列</button>
        <button type="button" data-table-act="delRow" :disabled="data.rows.length <= 1" title="删除选中行（或末行）" @click="applyAct('delRow')">−行</button>
        <button type="button" data-table-act="delCol" :disabled="data.columns.length <= 1" title="删除选中列（或末列）" @click="applyAct('delCol')">−列</button>
      </div>
      <button type="button" class="ntb-done" data-chart-done @click="exitEdit">完成</button>
      <button v-if="deletable" type="button" class="ntb-del" title="删除这张表格/图表" aria-label="删除表格或图表" @click="emit('delete')">×</button>
    </div>

    <!-- 阅读态：静态表格；编辑态：就地输入 -->
    <div v-if="editing || data.chart === 'table'" class="ntb-table-wrap">
      <table class="ntb-table">
        <thead>
          <tr>
            <th v-for="(col, ci) in data.columns" :key="ci" :class="{ 'is-sel-col': editing && selCol === ci }">
              <input v-if="editing" :value="col" :aria-label="`列名 ${ci + 1}`" @focus="selCol = ci; selRow = null" @input="onHead(ci, $event)" />
              <span v-else>{{ col }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, ri) in data.rows" :key="ri" :class="{ 'is-sel-row': editing && selRow === ri }">
            <td v-for="(cell, ci) in row" :key="ci" :class="{ 'is-sel-col': editing && selCol === ci }">
              <input v-if="editing" :value="cell" :aria-label="`第 ${ri + 1} 行第 ${ci + 1} 列`" @focus="selRow = ri; selCol = ci" @input="onCell(ri, ci, $event)" />
              <span v-else>{{ cell }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 图表：单张多系列 SVG；编辑态同上方可编辑表格联动 -->
    <template v-if="data.chart !== 'table'">
      <div v-if="chartSvg" class="ntb-chart" data-chart-svg v-html="chartSvg" />
      <div v-else class="ntb-chart-empty">填入数值后生成{{ NOTE_CHART_LABELS[data.chart] }}</div>
      <div v-if="isPie && model.series.length > 1" class="ntb-pie-pills" data-pie-series>
        <button
          v-for="s in model.series"
          :key="s.col"
          type="button"
          :class="{ on: model.pieIndex === s.col }"
          @dblclick.stop
          @click="onPieSeries(s.col)"
        >{{ s.name }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ntb {
  position: relative;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 9px;
  background: var(--np-paper, #fff);
  overflow: hidden;
  cursor: default;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.ntb:not(.is-editing):hover { border-color: color-mix(in srgb, var(--lv2-accent, #3f8a67) 45%, var(--np-line, #d8ded9)); }
.ntb.is-editing { border-color: var(--lv2-accent, #3f8a67); box-shadow: 0 0 0 2px color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.ntb-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  border-bottom: 1px solid var(--np-line, #eceee9);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 4%, var(--np-paper, #fff));
}
.ntb-kinds, .ntb-acts { display: inline-flex; gap: 2px; }
.ntb-bar button {
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--np-ink, #334155);
  font-size: 10.5px;
  line-height: 1.5;
  cursor: pointer;
}
.ntb-bar button:hover:not(:disabled) { border-color: var(--np-line, #d8ded9); background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 8%, transparent); }
.ntb-bar button:disabled { opacity: .4; cursor: not-allowed; }
.ntb-kinds button.on {
  border-color: var(--lv2-accent, #3f8a67);
  background: var(--lv2-accent, #3f8a67);
  color: #fff;
}
.ntb-sep { width: 1px; height: 14px; background: var(--np-line, #d8ded9); }
.ntb-done { margin-left: auto; color: var(--lv2-accent, #3f8a67) !important; font-weight: 600; }
.ntb-del { color: var(--np-muted, #94a3b8) !important; font-size: 13px !important; }
.ntb-del:hover { color: #c04a4a !important; }
.ntb-table-wrap { overflow-x: auto; }
.ntb-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11.5px; }
.ntb-table th, .ntb-table td {
  min-width: 56px;
  border-bottom: 1px solid var(--np-line, #eceee9);
  border-right: 1px solid var(--np-line, #eceee9);
  padding: 0;
}
.ntb-table th:last-child, .ntb-table td:last-child { border-right: none; }
.ntb-table tbody tr:last-child td { border-bottom: none; }
.ntb-table th {
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 9%, var(--np-paper, #fff));
  color: var(--np-ink, #334155);
  font-weight: 600;
}
.ntb-table tbody tr:nth-child(even) { background: color-mix(in srgb, var(--np-line, #eceee9) 28%, transparent); }
.ntb-table th.is-sel-col, .ntb-table td.is-sel-col { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.ntb-table td.is-sel-row { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 8%, transparent); }
.ntb-table th span, .ntb-table td span { display: block; padding: 6px 8px; }
.ntb-table input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  outline: none;
}
.ntb-table input:focus { box-shadow: inset 0 0 0 1.5px var(--lv2-accent, #3f8a67); }
.ntb-chart { padding: 6px 4px 2px; }
.ntb-chart :deep(svg.ntb-svg) { display: block; width: 100%; height: auto; max-height: 270px; font-family: inherit; }
.ntb-chart-empty {
  padding: 40px 12px;
  text-align: center;
  color: var(--np-muted, #94a3b8);
  font-size: 11px;
}
.ntb-pie-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 0 8px 8px;
}
.ntb-pie-pills button {
  padding: 2px 8px;
  border: 1px solid var(--np-line, #eceee9);
  border-radius: 999px;
  background: transparent;
  color: var(--np-muted, #64748b);
  font-size: 10px;
  cursor: pointer;
}
.ntb-pie-pills button.on {
  border-color: var(--lv2-accent, #3f8a67);
  color: var(--lv2-accent, #3f8a67);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 10%, transparent);
}
</style>
