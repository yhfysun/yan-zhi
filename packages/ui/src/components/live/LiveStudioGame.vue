<template>
  <div class="lsg" aria-live="polite">
    <iframe
      v-if="previewUrl"
      ref="frameEl"
      :key="frameKey"
      class="lsg-frame"
      :src="previewUrl"
      sandbox="allow-scripts allow-same-origin allow-pointer-lock"
      title="游戏工作室直播玩法"
    />
    <div v-else class="lsg-state" :class="{ 'is-error': !!error }" role="status" aria-live="polite">
      <span class="lsg-spinner" />
      <strong>{{ error ? '玩法启动失败' : '正在准备直播玩法' }}</strong>
      <small>{{ error || '加载模板、运行环境与弹幕桥…' }}</small>
    </div>
    <div v-if="previewUrl && !forward.ready.value" class="lsg-connect">
      <span class="lsg-spinner" />
      正在连接弹幕
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { api } from '../../api/client'
import { useGameDanmakuForward, type ForwardedDanmaku } from '../../composables/useGameDanmakuForward'
import { GIFT_BY_ID } from './danmaku/gifts'

const props = defineProps<{
  templateId: string
  active?: boolean
}>()

const frameEl = ref<HTMLIFrameElement | null>(null)
const previewUrl = ref('')
const error = ref('')
const frameKey = ref(0)
const pending = ref<ForwardedDanmaku[]>([])
let loadToken = 0

const forward = useGameDanmakuForward({
  target: frameEl,
  enabled: ref(false),
})

function forwardOrQueue(event: ForwardedDanmaku): void {
  if (!forward.pushLocal(event)) {
    pending.value.push(event)
    if (pending.value.length > 30) pending.value.shift()
  }
}

watch(
  () => forward.ready.value,
  (ready) => {
    if (!ready) return
    const queued = pending.value.splice(0)
    for (const event of queued) forward.pushLocal(event)
    forward.start()
  },
)

async function load(): Promise<void> {
  const token = ++loadToken
  error.value = ''
  previewUrl.value = ''
  pending.value = []
  forward.stop()
  if (!props.templateId) return
  try {
    const result = await api.post<{ url: string }>(
      '/plugin/game-studio/preview/start',
      { templateId: props.templateId },
    )
    if (token !== loadToken) return
    if ('data' in result && result.data?.url) {
      previewUrl.value = result.data.url
      await nextTick()
      if (props.active !== false) void forward.start()
    } else {
      const row = result as {
        error?: { message?: string }
        data?: { error?: { message?: string }; message?: string }
      }
      error.value = row.data?.error?.message || row.data?.message || row.error?.message || '预览服务没有返回地址'
    }
  } catch (err) {
    if (token !== loadToken) return
    error.value = (err as Error)?.message || '无法启动游戏工作室玩法'
  }
}

function gift(id: string, user = '主播'): void {
  const item = GIFT_BY_ID[id]
  if (!item) return
  forwardOrQueue({
    kind: 'gift',
    user,
    text: '',
    giftId: id,
    giftName: item.name,
    value: item.coins,
    count: 1,
    at: Date.now(),
  })
}

function comment(text: string, from = '主播'): void {
  const value = String(text || '').trim()
  if (!value) return
  forwardOrQueue({
    kind: 'comment',
    user: from,
    text: value.slice(0, 120),
    at: Date.now(),
  })
}

function reset(): void {
  pending.value = []
  frameKey.value += 1
  previewUrl.value = ''
  void nextTick(load)
}

defineExpose({ gift, comment, reset })

watch(
  () => props.templateId,
  () => void load(),
  { immediate: true },
)

watch(
  () => props.active,
  (active) => {
    if (active === false) forward.stop()
    else if (previewUrl.value) void forward.start()
  },
)

onBeforeUnmount(() => {
  loadToken += 1
  forward.stop()
})
</script>

<style scoped>
.lsg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: #05080b;
}
.lsg-frame {
  width: 100%;
  height: 100%;
  display: block;
  border: 0;
  background: #05080b;
}
.lsg-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 28px;
  color: rgba(236, 245, 242, 0.8);
  text-align: center;
  background:
    radial-gradient(circle at 50% 36%, rgba(83, 210, 189, 0.12), transparent 28%),
    #05080b;
}
.lsg-state strong {
  color: #effaf7;
  font-size: 13px;
}
.lsg-state small {
  max-width: 320px;
  color: rgba(210, 226, 221, 0.56);
  font-size: 10px;
  line-height: 1.6;
}
.lsg-state.is-error {
  background:
    radial-gradient(circle at 50% 38%, rgba(255, 113, 117, 0.11), transparent 30%),
    #09080b;
}
.lsg-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(111, 225, 204, 0.22);
  border-top-color: #70e2cf;
  border-radius: 50%;
  animation: lsg-spin 0.8s linear infinite;
}
.lsg-connect {
  position: absolute;
  top: 14px;
  right: 14px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  color: rgba(233, 244, 242, 0.72);
  background: rgba(4, 10, 12, 0.72);
  backdrop-filter: blur(8px);
  font-size: 9px;
  pointer-events: none;
}
.lsg-connect .lsg-spinner {
  width: 10px;
  height: 10px;
}
@keyframes lsg-spin {
  to { transform: rotate(360deg); }
}
</style>
