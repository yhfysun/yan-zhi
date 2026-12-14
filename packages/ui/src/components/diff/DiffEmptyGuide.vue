<!--
  DiffEmptyGuide.vue —— 对比中心「首屏引导」：三张示例卡 +「上次对比」一键恢复

  为什么拆出来：
    · 它是"还没跑过对比"时的一条独立分支：三张只摆类型、不写死路径的示例卡，加上
      「上次对比」入口。纯粹的引导文案 + 布局，跟对比/写回逻辑零耦合，单独一个文件
      改文案时一目了然。
    · 组件只 emit：点哪张卡（apply-example）、要不要一键恢复（restore-last）。
      真正"摆好来源类型 / 聚焦输入框 / 重跑对比"都在父级 —— 引导层不直接改状态。
    · 卡片文案与「上次对比（N 分钟前）」的拼接方式原样保留（时间文案由父级算好传入）。
-->
<template>
  <div class="dh-guide">
    <h2 class="dh-guide-title">开始一次对比</h2>
    <p class="dh-guide-sub">
      先选 A / B 两侧来源。下面三个示例只帮你把来源类型摆好，路径仍然要你自己填（不会写死任何路径）。
    </p>
    <div class="dh-guide-grid">
      <button type="button" class="dh-guide-card" @click="emit('apply-example', 'dirs')">
        <b>两个目录</b>
        <span>分别填两个目录的绝对路径 → 得到新增 / 删除 / 修改条目列表，点条目看单文件差异。</span>
      </button>
      <button type="button" class="dh-guide-card" @click="emit('apply-example', 'files')">
        <b>两个文件 / 两张图片</b>
        <span>文本按行并排；图片按像素并排；csv / tsv 按行列对齐。两侧各填一个文件路径。</span>
      </button>
      <button type="button" class="dh-guide-card" @click="emit('apply-example', 'git')">
        <b>同一文件的前后两次</b>
        <span>A 用「Git」或「快照 ID」，B 用盘上文件路径，就能看这次改动；也可勾「三路对比」。</span>
      </button>
    </div>
    <div v-if="hint" class="dh-guide-hint">{{ hint }}</div>
    <div class="dh-guide-foot">
      <button v-if="lastLabel" type="button" class="dh-btn" @click="emit('restore-last')">
        <el-icon :size="13"><Refresh /></el-icon>上次对比（{{ lastLabel }}）
      </button>
      <span v-else class="dh-src-note">完成一次对比后，这里会出现「上次对比」一键恢复。</span>
      <span v-if="!canBrowse" class="dh-src-note">当前环境没有原生选路径，请手动输入绝对路径。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ElIcon } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';

/** 三张示例卡：只决定"把来源类型摆成什么"，不填任何路径 */
type GuideExample = 'dirs' | 'files' | 'git';

defineProps<{
  /** 点完示例卡后的一行提示（父级生成，如「已把 A / B 切到「路径」…」） */
  hint: string;
  /** 「上次对比」的相对时间文案；空串 = 还没有成功的对比（显示占位说明） */
  lastLabel: string;
  /** 没有原生选路径能力（Web / 移动端）时要补一句"请手输" */
  canBrowse: boolean;
}>();

const emit = defineEmits<{
  (e: 'apply-example', kind: GuideExample): void;
  (e: 'restore-last'): void;
}>();
</script>

<style scoped>
.dh-guide {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 22px;
}
.dh-guide-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--el-text-color-primary);
}
.dh-guide-sub {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}
.dh-guide-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
  gap: 10px;
}
.dh-guide-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 12px 13px;
  text-align: left;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 10px;
  background: var(--el-bg-color, #fff);
  color: inherit;
  cursor: pointer;
}
.dh-guide-card:hover,
.dh-guide-card:focus-visible {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 5%, transparent);
}
.dh-guide-card b { font-size: 13px; color: var(--el-text-color-primary); }
.dh-guide-card span { font-size: 12px; line-height: 1.65; color: var(--el-text-color-secondary); }
.dh-guide-hint {
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: #92400e;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
  border: 1px solid color-mix(in srgb, #f59e0b 30%, transparent);
}
.dh-guide-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: auto;
}
.dh-src-note { font-size: 11px; color: var(--el-text-color-secondary); }

/* 移动端（≤900px）：单列排布、留白收紧 */
@media (max-width: 900px) {
  .dh-guide { padding: 14px; }
  .dh-guide-grid { grid-template-columns: 1fr; }
  .dh-guide-card { padding: 12px; }
}
</style>
