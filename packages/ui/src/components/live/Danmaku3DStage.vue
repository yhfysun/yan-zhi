<template>
  <div class="danmaku-3d-shell" :class="`is-${state.modeKey}`">
    <img
      v-if="state.modeKey === 'chibi'"
      class="danmaku-3d-backdrop"
      :src="gorgeBackdrop"
      alt=""
      aria-hidden="true"
    />
    <canvas
      ref="canvasEl"
      class="danmaku-3d-stage"
      aria-label="三维弹幕游戏战场"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  DanmakuWorldRenderer,
  type DanmakuWorldState,
} from './danmaku/world3d'

const props = defineProps<{
  state: DanmakuWorldState
  active?: boolean
}>()
const emit = defineEmits<{
  (e: 'ready'): void
  (e: 'failed'): void
}>()

const canvasEl = ref<HTMLCanvasElement | null>(null)
let world: DanmakuWorldRenderer | null = null
let disposed = false
const gorgeBackdrop = new URL('../../assets/danmaku/gorge-night.webp', import.meta.url).href

onMounted(() => {
  const canvas = canvasEl.value
  if (!canvas) return
  if (typeof WebGLRenderingContext === 'undefined' || /jsdom/i.test(navigator.userAgent)) {
    emit('failed')
    return
  }
  try {
    world = new DanmakuWorldRenderer(canvas, props.state)
    world.setActive(props.active !== false)
    emit('ready')
  } catch {
    emit('failed')
  }
})

watch(
  () => props.state,
  (state) => world?.setState(state),
  { deep: true },
)

watch(
  () => props.active,
  (active) => world?.setActive(active !== false),
)

onBeforeUnmount(() => {
  disposed = true
  const current = world
  world = null
  current?.dispose()
})
</script>

<style scoped>
.danmaku-3d-shell {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  background:
    radial-gradient(circle at 50% 35%, rgba(96, 175, 255, 0.14), transparent 32%),
    linear-gradient(155deg, #07121a, #070b10);
}
.danmaku-3d-shell.is-chibi {
  background: #08121a;
}
.danmaku-3d-shell.is-stars {
  background:
    radial-gradient(circle at 50% 36%, rgba(131, 156, 255, 0.28), transparent 26%),
    radial-gradient(circle at 18% 72%, rgba(79, 217, 213, 0.1), transparent 22%),
    linear-gradient(160deg, #070b1a, #090b16 55%, #05060d);
}
.danmaku-3d-shell.is-debate {
  background:
    radial-gradient(circle at 50% 32%, rgba(255, 189, 102, 0.18), transparent 34%),
    linear-gradient(155deg, #211810, #100e0c 60%, #080808);
}
.danmaku-3d-shell.is-surname {
  background:
    radial-gradient(circle at 50% 26%, rgba(255, 178, 89, 0.16), transparent 30%),
    linear-gradient(160deg, #21150f, #110d0b 64%, #070707);
}
.danmaku-3d-shell.is-mbti {
  background:
    radial-gradient(circle at 48% 32%, rgba(148, 119, 255, 0.22), transparent 30%),
    radial-gradient(circle at 78% 64%, rgba(255, 126, 122, 0.12), transparent 24%),
    linear-gradient(160deg, #0d0c1b, #090912 58%, #050609);
}
.danmaku-3d-stage {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  background: transparent;
}
.danmaku-3d-backdrop {
  position: absolute;
  inset: 0;
  z-index: 0;
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  opacity: 0.9;
}
</style>
