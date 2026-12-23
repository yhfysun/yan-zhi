<template>
  <Teleport to="body">
    <div v-if="media.menuVisible" class="media-ctx-layer" @click="closeMediaMenu" @contextmenu.prevent="closeMediaMenu">
      <ul class="media-ctx-menu" :style="{ left: media.menuX + 'px', top: media.menuY + 'px' }" @click.stop>
        <li v-if="media.menuTarget?.kind === 'image'" class="media-ctx-item" @click="run(openMediaViewer)">放大查看</li>
        <li v-else-if="media.menuTarget?.kind === 'video'" class="media-ctx-item" @click="run(openMediaViewer)">播放</li>
        <!-- 音频没有灯箱（见 MediaViewer 注释）：不提供「播放」项，直接在消息卡片内的播放器上操作 -->
        <li v-if="media.menuTarget?.kind !== 'file'" class="media-ctx-sep"></li>
        <li class="media-ctx-item" @click="run(saveMediaAs)">另存为…</li>
        <li v-if="media.menuTarget?.path" class="media-ctx-item" @click="run(revealMedia)">打开所在目录</li>
        <li v-if="media.menuTarget?.kind === 'image'" class="media-ctx-item" @click="run(copyMedia)">复制图片</li>
        <li class="media-ctx-item" @click="run(copyMediaPath)">{{ media.menuTarget?.path ? '复制路径' : '复制地址' }}</li>
        <!-- Filee 融入：图片/音频/视频一键转格式，复用后端 media_edit convert，不新造引擎 -->
        <template v-if="convertItems.length">
          <li class="media-ctx-sep"></li>
          <li class="media-ctx-item media-ctx-title">转格式</li>
          <li v-for="it in convertItems" :key="it.to" class="media-ctx-item media-ctx-sub" @click="runConvert(it.to)">{{ it.label }}</li>
        </template>
      </ul>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// 媒体右键菜单：只放「对这一个媒体文件」的操作。
// 导出 Word 是整轮响应结果的导出（含正文与全部附图），入口在助手回复的操作条上，
// 不属于单个媒体的操作，故不在此重复。
import { computed } from 'vue';
import {
  useMediaPreview,
  closeMediaMenu,
  openMediaViewer,
  saveMediaAs,
  revealMedia,
  copyMedia,
  copyMediaPath,
  convertMediaAs,
  CONVERT_TARGETS_BY_KIND,
  type MediaTarget,
} from '../../composables/useMediaPreview';

const { media } = useMediaPreview();

/** 当前目标可用的转格式项：仅图片/音频/视频，且必须有本机路径（服务端按路径转换） */
const convertItems = computed(() => {
  const t = media.menuTarget;
  if (!t || !t.path) return [];
  if (t.kind === 'image' || t.kind === 'audio' || t.kind === 'video') return CONVERT_TARGETS_BY_KIND[t.kind];
  return [];
});

/** 菜单项点击后统一关闭菜单 */
function run(action: (t: MediaTarget) => void | Promise<void>) {
  const target = media.menuTarget;
  closeMediaMenu();
  if (!target) return;
  void action(target);
}

/** 转格式：关菜单后按目标格式调用（转换自身有 loading/toast） */
function runConvert(to: string) {
  const target = media.menuTarget;
  closeMediaMenu();
  if (!target) return;
  void convertMediaAs(target, to);
}
</script>

<style scoped>
.media-ctx-layer {
  position: fixed;
  inset: 0;
  z-index: 4100;
}
.media-ctx-menu {
  position: fixed;
  min-width: 168px;
  margin: 0;
  padding: 4px;
  list-style: none;
  border-radius: 10px;
  border: 1px solid var(--glass-border);
  background: var(--glass-bg, #fff);
  box-shadow: 0 8px 26px color-mix(in srgb, var(--color-text) 16%, transparent);
  backdrop-filter: blur(12px);
}
.media-ctx-item {
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--color-text);
  cursor: pointer;
  user-select: none;
}
.media-ctx-item:hover {
  background: var(--glass-bg-hover);
}
.media-ctx-title {
  color: var(--color-text-secondary, color-mix(in srgb, var(--color-text) 55%, transparent));
  font-size: 11.5px;
  cursor: default;
  pointer-events: none;
}
.media-ctx-sub {
  padding-left: 18px;
}
.media-ctx-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--color-border-tertiary, color-mix(in srgb, var(--color-text) 8%, transparent));
}
</style>
