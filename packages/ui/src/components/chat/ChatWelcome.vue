<template>
  <div class="chat-welcome">
    <div class="cw-greeting">
      <div class="cw-avatar"><el-icon :size="26"><ChatDotRound /></el-icon></div>
      <h2 class="cw-title">{{ greeting }}，今天想做什么？</h2>
      <p class="cw-sub">选择一个场景开始，或直接在下方输入你的任务</p>
      <!-- 工作目录（2026-10-23 用户实报「不知道是在哪个工作目录下面」）：
           新建任务的文件读写、产物落点全在这个目录，欢迎页就要看得见 + 能改 -->
      <button
        type="button"
        class="cw-dir"
        :class="{ 'is-empty': !hasWorkspaceDisplay }"
        :title="hasWorkspaceDisplay ? workspaceDisplayDir : '未设置工作目录，点击选择一个'"
        @click="openWorkspaceDirPicker"
      >
        <el-icon :size="13"><FolderOpened /></el-icon>
        <span class="cw-dir-label">{{ activeRemoteWorkspace ? '远程目录' : '工作目录' }}</span>
        <code class="cw-dir-path">{{ hasWorkspaceDisplay ? workspaceDisplayDir : '未设置 · 点击选择' }}</code>
        <span v-if="canOpenWorkspaceDir" class="cw-dir-edit">更改</span>
      </button>
    </div>

    <!-- 3D 循环轮播（容器不够宽自动降级为横向列表 / 按钮行） -->
    <SceneCarousel
      :scenes="welcomeScenes"
      :active-key="sceneMode"
      :agent-label="agentLabel"
      @pick="pickScene"
      @example="applyExample"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick } from 'vue';
import { ChatDotRound, FolderOpened } from '@element-plus/icons-vue';
import SceneCarousel from './SceneCarousel.vue';
import { useChat } from '../../composables/chat/useChat';
import { useSceneConfigStore } from '../../stores/sceneConfig';

const {
  sceneMode, setScene, clearScene, input, agentStore,
  workspaceDisplayDir, hasWorkspaceDisplay, activeRemoteWorkspace, canOpenWorkspaceDir, openWorkspaceDirPicker,
} = useChat();
// 场景（模式）配置：运行时以后端 scene_config 表为准（含用户/应用自建模式）；
// store 初始值 = scenes.ts 内置兜底，首屏立即可见
const sceneConfigStore = useSceneConfigStore();
const welcomeScenes = computed(() => sceneConfigStore.welcomeScenes);

function agentLabel(id: string): string {
  return agentStore.agents.find((a) => a.id === id)?.name || '日常办公助手';
}

const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
});

function pickScene(key: string) {
  if (sceneMode.value === key) {
    // 再次点击已选中的场景 = 取消
    clearScene();
    return;
  }
  setScene(key);
  focusInput();
}

async function applyExample(text: string) {
  input.value = text;
  await focusInput();
}

async function focusInput() {
  await nextTick();
  const ta = document.querySelector('.input-textarea textarea') as HTMLTextAreaElement | null;
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
</script>

<style scoped>
/* 整块在可视区上下居中（不缩尺寸，只是垂直位置下移） */
.chat-welcome {
  max-width: 720px;
  margin: 0 auto;
  min-height: 100%;
  justify-content: center;
  padding: 20px;
  /* 底部多留一段：内容盒变小 → 居中点随之上移，问候语「稍微往上点」。
     （不用 translateY 改视觉位置，避免影响本块高度与滚动计算） */
  padding-bottom: 76px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.cw-greeting { text-align: center; }

.cw-avatar {
  width: 44px; height: 44px;
  margin: 0 auto 10px;
  border-radius: 13px;
  display: flex; align-items: center; justify-content: center;
  color: var(--color-primary, #7c3aed);
  background: color-mix(in srgb, var(--color-primary, #7c3aed) 12%, transparent);
}

.cw-title {
  margin: 0 0 4px;
  font-size: 20px;
  font-weight: 700;
  color: var(--skin-text, var(--el-text-color-primary, #1e293b));
}

.cw-sub {
  margin: 0;
  font-size: 13px;
  color: var(--el-text-color-secondary, #64748b);
}

/* 工作目录：低调一行、长路径省略；点击打开既有的目录选择对话框 */
.cw-dir {
  margin: 10px auto 0;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 999px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
  cursor: pointer;
}
.cw-dir:hover {
  border-color: var(--el-color-primary-light-5, #a78bfa);
  color: var(--el-color-primary, #7c3aed);
}
.cw-dir.is-empty { border-style: dashed; }
.cw-dir-label { white-space: nowrap; }
.cw-dir-path {
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--el-font-family-mono, ui-monospace, monospace);
}
.cw-dir-edit { white-space: nowrap; opacity: 0.75; }

@media (max-width: 767px) {
  .chat-welcome { padding: 20px 12px 8px; gap: 14px; }
  .cw-title { font-size: 18px; }
}
</style>
