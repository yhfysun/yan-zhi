<!--
  DiffHistoryDrawer.vue —— 对比中心「历史抽屉」

  为什么拆出来：
    · 抽屉是"列最近 30 条会话 + 恢复 + 删除"，是自成一体的展示层；它的加载/空/失败重试
      三态和列表行排版占了不少模板，跟对比主流程混在一起时每次改历史都要在 3000 行里翻。
    · 本组件只渲染"已经算好文案的行"（时间/类型/摘要/tooltip/两侧名字由父级算）：
      恢复语义（一律重跑 /diff/compare，不复用旧结果）与删除请求都留在父级，
      这里只 emit restore / remove / retry —— 不 fetch、不碰会话数据形状。
    · 结构保留「整行是按钮 + 删除是兄弟按钮」（按钮嵌套是非法 HTML 且事件会串），
      文案（「对比历史」「还没有对比记录…」「删除中」「重试」）原样保留。
-->
<template>
  <el-drawer
    :model-value="open"
    title="对比历史"
    direction="rtl"
    size="min(430px, 94vw)"
    append-to-body
    class="dh-hist-drawer"
    @update:model-value="(v) => emit('update:open', Boolean(v))"
  >
    <div class="dh-hist">
      <p class="dh-hist-tip">
        每次「开始对比」都会自动记录一条（服务端落库）。点一条会恢复它的来源与选项并<strong>重新比对</strong>，
        不是回放旧结果；右侧「删除」只删记录，不动文件。
      </p>

      <div v-if="loading" class="dh-hist-state">
        <el-icon class="spin" :size="14"><Loading /></el-icon>正在加载历史…
      </div>

      <div v-else-if="error" class="dh-hist-state err">
        <el-icon :size="14"><Warning /></el-icon>
        <span>{{ error }}</span>
        <button class="dh-btn" type="button" @click="emit('retry')">重试</button>
      </div>

      <div v-else-if="!rows.length" class="dh-hist-state">
        <el-icon :size="22"><Clock /></el-icon>
        <span>还没有对比记录。做一次对比后，它会自动出现在这里。</span>
      </div>

      <div v-else class="dh-hist-list">
        <div v-for="row in rows" :key="row.id" class="dh-hist-item">
          <!-- 整行是按钮（主操作 = 恢复并重开）；删除是独立的兄弟按钮，避免按钮嵌套 -->
          <button type="button" class="dh-hist-main" :title="row.title" @click="emit('restore', row.id)">
            <span class="dh-hist-line">
              <span class="dh-hist-time">{{ row.when }}</span>
              <span class="dh-hist-kind">{{ row.kind }}</span>
              <span class="dh-hist-sum">{{ row.summary }}</span>
            </span>
            <span class="dh-hist-src">{{ row.aName }} ↔ {{ row.bName }}<template v-if="row.cName"> ↔ {{ row.cName }}</template></span>
          </button>
          <button
            type="button"
            class="dh-hist-del"
            :disabled="deletingId === row.id"
            title="只删除这条历史记录（不影响磁盘文件）"
            @click="emit('remove', row.id)"
          >{{ deletingId === row.id ? '删除中' : '删除' }}</button>
        </div>
      </div>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { ElDrawer, ElIcon } from 'element-plus';
import { Clock, Loading, Warning } from '@element-plus/icons-vue';

/** 一行历史 = 父级算好的展示字段（本组件不解析 DiffRef / 会话 summary） */
interface HistoryRow {
  id: string;
  /** 相对时间：刚刚 / N 分钟前 / … */
  when: string;
  /** 文本 / 目录 / 三路 */
  kind: string;
  /** +N −M ~K / +N −M / 三路 · 缺失 N 侧 */
  summary: string;
  /** 整行 tooltip：时间 + 各侧引用原文 */
  title: string;
  aName: string;
  bName: string;
  /** 三路才有 */
  cName: string;
}

defineProps<{
  open: boolean;
  loading: boolean;
  /** 非空 → 错误态 + 重试（失败必须可见，不能静默成"没有历史"） */
  error: string;
  rows: HistoryRow[];
  /** 正在删除的会话 id：只禁用那一行的按钮，不阻塞其它行 */
  deletingId: string;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'retry'): void;
  (e: 'restore', id: string): void;
  (e: 'remove', id: string): void;
}>();
</script>

<style scoped>
.dh-hist { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.dh-hist-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}
.dh-hist-tip strong { color: var(--el-text-color-primary); }
.dh-hist-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 18px 4px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}
.dh-hist-state.err { color: var(--el-color-danger); }
.dh-hist-list { display: flex; flex-direction: column; gap: 6px; }
.dh-hist-item {
  display: flex;
  align-items: stretch;
  min-width: 0;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 8px;
  overflow: hidden;
}
.dh-hist-item:hover { border-color: var(--el-color-primary-light-5, #a0cfff); }
/* 主区域是按钮（恢复并重开）；删除是兄弟按钮，避免按钮嵌套（HTML 非法且事件会串） */
.dh-hist-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 8px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.dh-hist-main:hover { background: var(--el-fill-color-light, rgba(0, 0, 0, 0.03)); }
.dh-hist-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 12px;
}
.dh-hist-time { flex: none; color: var(--el-text-color-secondary); }
.dh-hist-kind {
  flex: none;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--el-fill-color);
  font-size: 11px;
  color: var(--el-text-color-regular);
}
.dh-hist-sum {
  margin-left: auto;
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 11px;
  color: var(--el-text-color-regular);
  white-space: nowrap;
}
.dh-hist-src {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 12px;
  color: var(--el-text-color-primary);
}
.dh-hist-del {
  flex: none;
  width: 58px;
  border: 0;
  border-left: 1px solid var(--el-border-color-lighter, #e5e7eb);
  background: transparent;
  color: var(--el-color-danger);
  font-size: 12px;
  cursor: pointer;
}
.dh-hist-del:hover:not(:disabled) {
  background: color-mix(in srgb, var(--el-color-danger) 8%, transparent);
}
.dh-hist-del:disabled { opacity: 0.5; cursor: not-allowed; }

/* 抽屉 append-to-body 到 <body>：父级的 :deep(.dh-btn) 作用不到这里，
   重试按钮自带一份最小样式（与全局 .dh-btn 视觉一致）。 */
.dh-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  border: 1px solid var(--el-border-color, #d1d5db);
  border-radius: 6px;
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-regular, #1a1a1a);
  cursor: pointer;
  white-space: nowrap;
}

.spin { animation: dh-hist-spin 0.9s linear infinite; }
@keyframes dh-hist-spin { to { transform: rotate(360deg); } }

/* 移动端（≤900px）：每行改竖排，删除按钮整行 44px 可点 */
@media (max-width: 900px) {
  .dh-hist-item { flex-direction: column; align-items: stretch; }
  .dh-hist-del {
    width: auto;
    min-height: 44px;
    border-left: 0;
    border-top: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
}
</style>
