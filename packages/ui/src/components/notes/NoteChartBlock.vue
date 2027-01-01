<script setup lang="ts">
/**
 * 笔记「可编辑表格 / 信息图」块（2027-01-01）。
 *
 * 与 MindEditor 同级：```chart 围栏只作存储，用户只看到表格与图表本身。
 * 单元格直接改字改数值，切换折线 / 柱状 / 饼图复用同一张表，改数值即刷新。
 * 图表走仓库已有的 AntV Infographic（SVG，不用 ECharts），异步按需加载。
 */
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import {
  NOTE_CHART_KINDS,
  NOTE_CHART_LABELS,
  addNoteColumn,
  addNoteRow,
  buildNoteInfographicSyntax,
  deleteNoteColumn,
  deleteNoteRow,
  parseNoteTableData,
  serializeNoteTableData,
  setNoteCell,
  setNoteChartKind,
  setNoteColumn,
  type NoteChartKind,
  type NoteTableData,
} from '../../utils/note-table-block';

const InfographicBlock = defineAsyncComponent(() => import('../chat/InfographicBlock.vue'));

const props = withDefaults(defineProps<{ modelValue: string; deletable?: boolean }>(), { deletable: true });
const emit = defineEmits<{ 'update:modelValue': [md: string]; delete: [] }>();

const data = ref<NoteTableData>(parseNoteTableData(props.modelValue));
const selRow = ref<number | null>(null);
const selCol = ref<number | null>(null);
const syntaxes = computed(() => buildNoteInfographicSyntax(data.value));

function commit(next: NoteTableData) {
  data.value = next;
  emit('update:modelValue', serializeNoteTableData(next));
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

watch(() => props.modelValue, (md) => {
  if (md === serializeNoteTableData(data.value)) return; // 本地回写，不重挂表格
  data.value = parseNoteTableData(md);
  selRow.value = null;
  selCol.value = null;
});
</script>

<template>
  <div class="ntb" data-note-chart-block>
    <div class="ntb-bar">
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
        <button type="button" data-table-act="addRow" @click="applyAct('addRow')">加行</button>
        <button type="button" data-table-act="addCol" @click="applyAct('addCol')">加列</button>
        <button type="button" data-table-act="delRow" :disabled="data.rows.length <= 1" @click="applyAct('delRow')">删行</button>
        <button type="button" data-table-act="delCol" :disabled="data.columns.length <= 1" @click="applyAct('delCol')">删列</button>
      </div>
      <button v-if="deletable" type="button" class="ntb-del" title="删除这张表格/图表" aria-label="删除表格或图表" @click="emit('delete')">×</button>
    </div>

    <div class="ntb-table-wrap">
      <table class="ntb-table">
        <thead>
          <tr>
            <th v-for="(col, ci) in data.columns" :key="ci" :class="{ 'is-sel-col': selCol === ci }">
              <input :value="col" :aria-label="`列名 ${ci + 1}`" @focus="selCol = ci; selRow = null" @input="onHead(ci, $event)" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, ri) in data.rows" :key="ri" :class="{ 'is-sel-row': selRow === ri }">
            <td v-for="(cell, ci) in row" :key="ci" :class="{ 'is-sel-col': selCol === ci }">
              <input :value="cell" :aria-label="`第 ${ri + 1} 行第 ${ci + 1} 列`" @focus="selRow = ri; selCol = ci" @input="onCell(ri, ci, $event)" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="data.chart !== 'table'" class="ntb-charts">
      <InfographicBlock
        v-for="(syntax, i) in syntaxes"
        :key="i"
        :syntax="syntax"
        :height="260"
        bare
      />
      <div v-if="!syntaxes.length" class="ntb-chart-empty">填入数值后生成{{ NOTE_CHART_LABELS[data.chart] }}</div>
    </div>
  </div>
</template>

<style scoped>
.ntb {
  position: relative;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 8px;
  background: var(--np-paper, #fff);
  overflow: hidden;
}
.ntb-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border-bottom: 1px solid var(--np-line, #eceee9);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 4%, var(--np-paper, #fff));
}
.ntb-kinds, .ntb-acts { display: inline-flex; gap: 3px; }
.ntb-bar button {
  padding: 2px 7px;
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
.ntb-del { margin-left: auto; color: var(--np-muted, #94a3b8) !important; font-size: 13px !important; }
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
.ntb-charts { border-top: 1px solid var(--np-line, #eceee9); background: var(--np-paper, #fff); }
.ntb-charts > * + * { border-top: 1px dashed var(--np-line, #eceee9); }
.ntb-chart-empty {
  padding: 40px 12px;
  text-align: center;
  color: var(--np-muted, #94a3b8);
  font-size: 11px;
}
</style>
