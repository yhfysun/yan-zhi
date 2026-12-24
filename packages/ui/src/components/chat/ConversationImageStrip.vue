<template>
  <!-- 一张都拿不出来就整条不渲染：不能因为登记过文件就硬摆一个空框（用户实反馈“没有就不要强行显示”） -->
  <div v-if="alive.length" class="cis" :class="{ 'is-collapsed': collapsed, 'is-inline': inline }">
    <div class="cis-head">
      <span class="cis-title">{{ inline ? '本轮图片' : '会话图片' }}</span>
      <span class="cis-count">{{ images.length }}</span>
      <button v-if="!inline" type="button" class="cis-toggle" @click="collapsed = !collapsed">
        {{ collapsed ? '展开' : '收起' }}
      </button>
    </div>
    <div v-show="!collapsed" class="cis-strip">
      <button
        v-for="(f, i) in shown"
        :key="f.id"
        type="button"
        class="cis-cell"
        :class="{ on: selectedId === f.id }"
        :title="f.generatorModel ? `${f.name} · 模型：${f.generatorModel}` : f.name"
        @click="pick(f)"
      >
        <img
          class="cis-img"
          :src="thumbSrc(f)"
          :alt="f.name"
          loading="lazy"
          draggable="false"
          @error="onThumbError(f)"
        />
        <span v-if="f.generatorModel" class="cis-model" :title="`生成模型：${f.generatorModel}`">{{ f.generatorModel }}</span>
        <span class="cis-idx">{{ i + 1 }}</span>
      </button>
      <button v-if="hiddenCount > 0" type="button" class="cis-more" @click="expandedAll = true">
        +{{ hiddenCount }}
      </button>
      <!-- 文件已被清理：收成一句说明，而不是留一排破图格子（真机实测：某会话 5 张截图的
           磁盘文件已不存在，原先会显示 5 个只有 alt 文本的空框） -->
      <span v-if="missingCount" class="cis-missing">{{ missingCount }} 张图片文件已不在磁盘</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ConversationFile } from '@yan-zhi/shared';
import { openMediaViewer, selectMedia } from '../../composables/useMediaPreview';
import { isImage, mediaOf, useConversationFileMedia } from '../../utils/conversation-file-media';

/**
 * 会话级图片总览带（2026-12-11）：把当前会话产出的图片汇成一条横向缩略图带，
 * 选中项给描边环，点击进既有灯箱放大。只做「选中 + 放大」，不做跳回消息等重交互。
 *
 * 数据源用 conversation_file（后端按 user_id 过滤）而不是消息正文：列表下发时工具回执
 * 正文被 stripToolResultContent 掏空、点开才懒加载，靠消息拼会漏掉未展开轮次的图。
 */
const props = defineProps<{ files: ConversationFile[]; inline?: boolean }>();

/** 首屏上限：百张图直接渲染会卡（见施工文档 R3） */
const FIRST_CAP = 60;

const { missingFiles, thumbSrc, onThumbError, resetMediaState } = useConversationFileMedia();
const collapsed = ref(false);
const expandedAll = ref(false);
const selectedId = ref('');

const images = computed(() => (props.files || []).filter(isImage));
/** 磁盘上还在的（加载失败一次即标记）才渲染成格子；失效的收成一句说明 */
const alive = computed(() => images.value.filter((f: any) => !missingFiles.value[f.id]));
const missingCount = computed(() => images.value.length - alive.value.length);
const shown = computed(() => (expandedAll.value ? alive.value : alive.value.slice(0, FIRST_CAP)));
const hiddenCount = computed(() => Math.max(0, alive.value.length - shown.value.length));

function pick(f: ConversationFile) {
  selectedId.value = f.id;
  selectMedia(mediaOf(f));
  openMediaViewer(mediaOf(f));
}

// 换会话 / 文件集合变化：复位失效判定与选中，避免上一条会话的状态串过来
watch(() => props.files.map((f) => f.id).join('|'), () => {
  resetMediaState();
  selectedId.value = '';
  expandedAll.value = false;
});
</script>

<style scoped>
.cis {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  margin: 0 0 10px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--el-bg-color, #fff);
}
.cis.is-collapsed { padding-bottom: 10px; }
/* 内嵌态：挂在某轮回复末尾，不再套自己的外框卡片，尺寸也收小一档 */
.cis.is-inline { padding: 0; margin: 10px 0 0; border: 0; border-radius: 0; background: transparent; }
.cis.is-inline .cis-cell { width: 96px; height: 62px; }
.cis.is-inline .cis-more { width: 48px; height: 62px; }
.cis.is-inline .cis-head { gap: 6px; }
.cis-head { display: flex; align-items: center; gap: 8px; }
.cis-title { font-size: 12.5px; font-weight: 600; color: var(--color-text); }
.cis-count {
  font-size: 11px; font-weight: 600; color: var(--color-text-secondary);
  background: var(--el-fill-color-light, rgba(0, 0, 0, .05));
  border-radius: 999px; padding: 1px 8px; font-variant-numeric: tabular-nums;
}
.cis-toggle {
  margin-left: auto; border: 1px solid var(--glass-border); background: transparent;
  border-radius: 999px; padding: 2px 12px; font-size: 12px; cursor: pointer;
  color: var(--color-text-secondary);
}
.cis-toggle:hover { border-color: var(--color-primary); color: var(--color-primary); }

.cis-strip {
  display: flex; align-items: flex-start; gap: 8px;
  overflow-x: auto; overflow-y: hidden; padding: 2px 2px 6px;
  scrollbar-width: thin;
}
.cis-cell {
  position: relative; flex: none; width: 112px; height: 72px; padding: 0;
  border: 1px solid var(--glass-border); border-radius: 10px; overflow: hidden;
  background: var(--el-fill-color-light, rgba(0, 0, 0, .04)); cursor: pointer;
  transition: box-shadow .15s ease, border-color .15s ease, transform .15s ease;
}
.cis-cell:hover { transform: translateY(-1px); border-color: var(--cis-sel); }
/* 选中态：绿色描边环（对齐用户给的参考形式） */
.cis-cell.on { border-color: var(--cis-sel); box-shadow: 0 0 0 2px var(--cis-sel), 0 3px 10px rgba(16, 185, 129, .22); }
.cis-img { width: 100%; height: 100%; object-fit: cover; display: block; }
.cis-idx {
  position: absolute; right: 4px; bottom: 3px; min-width: 15px; padding: 0 4px;
  font-size: 10px; line-height: 15px; text-align: center; border-radius: 5px;
  background: rgba(0, 0, 0, .55); color: #fff; font-variant-numeric: tabular-nums;
}
.cis-model {
  position: absolute;
  left: 4px;
  bottom: 4px;
  max-width: calc(100% - 32px);
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(0, 0, 0, .62);
  color: #fff;
  font-size: 9px;
  line-height: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cis-cell.on .cis-idx { background: var(--cis-sel); color: #04231a; font-weight: 700; }
.cis-cell.gone { display: none; }
.cis-missing {
  flex: none; align-self: center; font-size: 11.5px; color: var(--color-text-secondary);
  padding: 0 10px; white-space: nowrap;
}
.cis-more {
  flex: none; width: 56px; height: 72px; border: 1px dashed var(--glass-border);
  border-radius: 10px; background: transparent; cursor: pointer;
  font-size: 12px; font-weight: 600; color: var(--color-text-secondary);
}
.cis-more:hover { border-color: var(--color-primary); color: var(--color-primary); }
</style>

<style>
/* 选中环颜色：跟着应用的语义色走，深浅色各给一档 */
:root { --cis-sel: #10b981; }
[data-theme="dark"] { --cis-sel: #34d399; }
</style>
