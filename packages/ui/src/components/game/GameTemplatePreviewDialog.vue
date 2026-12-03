<template>
  <Teleport to="body">
    <div class="gtp-backdrop" @click.self="$emit('close')">
      <section ref="dialogEl" class="gtp-dialog" role="dialog" aria-modal="true" :aria-label="`${template.title} 玩法预览`">
        <header class="gtp-head">
          <div>
            <span class="gtp-kicker">PLAYABLE TEMPLATE</span>
            <h3>{{ template.title }}</h3>
          </div>
          <button ref="closeEl" type="button" class="gtp-icon-btn" aria-label="关闭预览" @click="$emit('close')">
            <X :size="17" />
          </button>
        </header>

        <div class="gtp-stage" :class="{ 'is-portrait': template.orientation === 'portrait' }">
          <iframe
            v-if="previewUrl"
            :src="previewUrl"
            class="gtp-frame"
            sandbox="allow-scripts allow-same-origin allow-pointer-lock"
            title="模板实时试玩"
          />
          <div v-else class="gtp-stage-state" :class="{ 'is-error': !!error }" role="status" aria-live="polite">
            <span v-if="!error" class="gtp-spinner" />
            <MonitorPlay v-else :size="24" />
            <strong>{{ error ? '试玩加载失败' : '正在启动真实试玩' }}</strong>
            <small>{{ error || '准备隔离运行环境与弹幕桥…' }}</small>
          </div>
        </div>

        <div class="gtp-info">
          <div class="gtp-badges">
            <span v-for="badge in badges" :key="badge">{{ badge }}</span>
            <span>{{ template.orientation === 'portrait' ? '9:16' : '16:9' }}</span>
          </div>
          <p>{{ template.description || '可玩模板，可直接预览或 Remix 后继续修改。' }}</p>
          <div class="gtp-audience">
            <MessageCircle :size="15" />
            <span>{{ audienceHint }}</span>
          </div>
          <div class="gtp-provenance">
            来源 {{ template.provenance?.author || '未登记' }} · {{ template.provenance?.license || '授权待补充' }}
          </div>
        </div>

        <footer class="gtp-actions">
          <el-button @click="$emit('remix', template)">
            <Hammer :size="15" />Remix 制作
          </el-button>
          <el-button type="primary" :disabled="!live" @click="$emit('open-live', template)">
            <Radio :size="15" />{{ live ? '直接开播' : '通用模板，需适配直播钩子' }}
          </el-button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Hammer, MessageCircle, MonitorPlay, Radio, X } from 'lucide-vue-next'
import { api } from '../../api/client'
import {
  isLiveDanmakuTemplate,
  templateAudienceHint,
  templateBadges,
  type GameTemplateLike,
} from './game-template-meta'

const props = defineProps<{ template: GameTemplateLike }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'remix', template: GameTemplateLike): void
  (e: 'open-live', template: GameTemplateLike): void
}>()

const previewUrl = ref('')
const error = ref('')
const dialogEl = ref<HTMLElement | null>(null)
const closeEl = ref<HTMLButtonElement | null>(null)
let previousFocus: HTMLElement | null = null
const live = computed(() => isLiveDanmakuTemplate(props.template))
const badges = computed(() => templateBadges(props.template))
const audienceHint = computed(() => templateAudienceHint(props.template))

function apiError(result: unknown): string {
  const row = result as {
    error?: { message?: string }
    data?: { error?: { message?: string }; message?: string }
  }
  return String(row?.data?.error?.message || row?.data?.message || row?.error?.message || '')
}

async function startPreview(): Promise<void> {
  try {
    const result = await api.post<{ url: string }>(
      '/plugin/game-studio/preview/start',
      { templateId: props.template.id },
    )
    if ('data' in result && result.data?.url) previewUrl.value = result.data.url
    else error.value = apiError(result) || '预览服务没有返回地址'
  } catch (err) {
    error.value = (err as Error)?.message || '无法启动模板试玩'
    ElMessage.error(error.value)
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), iframe, [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.offsetParent !== null || el.tagName === 'IFRAME')
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  void startPreview()
  void nextTick(() => closeEl.value?.focus())
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  previousFocus?.focus()
})
</script>

<style scoped>
.gtp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 4200;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(3, 6, 8, 0.78);
  backdrop-filter: blur(8px);
}
.gtp-dialog {
  width: min(960px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgba(125, 226, 209, 0.24);
  border-radius: 8px;
  background: #0c1216;
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.55);
}
.gtp-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 18px;
  border-bottom: 1px solid rgba(174, 216, 207, 0.12);
}
.gtp-kicker {
  color: #66d9c7;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.gtp-head h3 {
  margin: 4px 0 0;
  color: #f0f7f5;
  font-size: 20px;
  line-height: 1.25;
}
.gtp-icon-btn {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(238, 249, 246, 0.12);
  border-radius: 6px;
  color: rgba(236, 246, 243, 0.72);
  background: rgba(255, 255, 255, 0.035);
  cursor: pointer;
}
.gtp-icon-btn:hover { color: #fff; border-color: rgba(110, 226, 207, 0.45); }
.gtp-stage {
  position: relative;
  min-height: 360px;
  flex: 1 1 auto;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 30%, rgba(78, 198, 177, 0.13), transparent 32%),
    #05090c;
}
.gtp-stage.is-portrait {
  min-height: 440px;
}
.gtp-frame {
  width: 100%;
  height: 100%;
  min-height: 440px;
  display: block;
  border: 0;
}
.gtp-stage-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: rgba(221, 237, 233, 0.58);
  text-align: center;
}
.gtp-stage-state strong { color: #eef8f5; font-size: 13px; }
.gtp-stage-state small { max-width: 420px; font-size: 10px; line-height: 1.6; }
.gtp-stage-state.is-error { color: #ff9a9d; }
.gtp-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(105, 225, 204, 0.2);
  border-top-color: #6fe1cc;
  border-radius: 50%;
  animation: gtp-spin 0.8s linear infinite;
}
.gtp-info {
  flex: none;
  padding: 14px 18px 8px;
}
.gtp-badges { display: flex; flex-wrap: wrap; gap: 6px; }
.gtp-badges span {
  padding: 3px 7px;
  border: 1px solid rgba(104, 224, 203, 0.2);
  border-radius: 999px;
  color: #a9eee4;
  background: rgba(55, 139, 126, 0.1);
  font-size: 9px;
}
.gtp-info p {
  margin: 10px 0 8px;
  color: rgba(225, 237, 234, 0.72);
  font-size: 12px;
  line-height: 1.7;
}
.gtp-audience {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: #e8f3f1;
  font-size: 11px;
  line-height: 1.6;
}
.gtp-audience svg { flex: none; margin-top: 1px; color: #6fe1cc; }
.gtp-provenance {
  margin-top: 8px;
  color: rgba(190, 207, 203, 0.42);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
}
.gtp-actions {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px 16px;
}
.gtp-actions :deep(.el-button:not(.el-button--primary)) {
  color: rgba(237, 247, 244, 0.82);
  border-color: rgba(215, 237, 232, 0.16);
  background: rgba(255, 255, 255, 0.045);
}
@keyframes gtp-spin { to { transform: rotate(360deg); } }
@media (max-width: 640px) {
  .gtp-backdrop { padding: 0; }
  .gtp-dialog { width: 100%; height: 100%; max-height: none; border: 0; border-radius: 0; }
  .gtp-stage { min-height: 300px; }
  .gtp-frame { min-height: 300px; }
  .gtp-actions { display: grid; grid-template-columns: 1fr 1fr; }
}
</style>
