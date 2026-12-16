<template>
  <Teleport to="body">
    <div class="gtp-backdrop" @click.self="$emit('close')">
      <section
        ref="dialogEl"
        class="gtp-dialog"
        :class="{ 'is-portrait': template.orientation === 'portrait' }"
        role="dialog"
        aria-modal="true"
        :aria-label="`${template.title} 玩法预览`"
      >
        <header class="gtp-head">
          <div>
            <span class="gtp-kicker">PLAYABLE TEMPLATE</span>
            <h3>{{ template.title }}</h3>
          </div>
          <button ref="closeEl" type="button" class="gtp-icon-btn" aria-label="关闭预览" @click="$emit('close')">
            <X :size="17" />
          </button>
        </header>

        <div class="gtp-body">
          <div ref="stageEl" class="gtp-stage" :class="{ 'is-portrait': template.orientation === 'portrait' }">
          <iframe
            v-if="previewUrl"
            :key="frameKey"
            ref="frameEl"
            :src="previewUrl"
            class="gtp-frame"
            :style="frameStyle"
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

          <div class="gtp-side">
        <div v-if="live && previewUrl" class="gtp-sim" aria-label="试玩弹幕">
          <div class="gtp-sim-head">
            <span class="gtp-sim-title"><MessageCircle :size="14" />试玩弹幕</span>
            <label class="gtp-sim-toggle">
              <input v-model="autoDemo" type="checkbox" />
              <span>自动演示</span>
            </label>
            <button type="button" class="gtp-sim-reset" @click="restartPreview">重开一局</button>
          </div>
          <div class="gtp-sim-actions">
            <button
              v-for="action in demoActions"
              :key="action.label"
              type="button"
              @click="sendDemoEvent(action.event)"
            >
              {{ action.label }}
            </button>
            <button type="button" class="is-gift" @click="sendGift">送礼物</button>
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
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Hammer, MessageCircle, MonitorPlay, Radio, X } from 'lucide-vue-next'
import { api } from '../../api/client'
import {
  gameTemplateKey,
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
const frameEl = ref<HTMLIFrameElement | null>(null)
const stageEl = ref<HTMLElement | null>(null)
const frameKey = ref(0)
const autoDemo = ref(true)
const frameStyle = reactive({ width: '100%', height: '100%' })
let previousFocus: HTMLElement | null = null
let demoTimer: ReturnType<typeof setInterval> | null = null
let stageObserver: ResizeObserver | null = null
let demoStep = 0
const live = computed(() => isLiveDanmakuTemplate(props.template))
const badges = computed(() => templateBadges(props.template))
const audienceHint = computed(() => templateAudienceHint(props.template))
const templateKey = computed(() => gameTemplateKey(props.template))

interface DemoAction {
  label: string
  event: Record<string, unknown>
}

const demoActions = computed<DemoAction[]>(() => {
  const key = templateKey.value
  if (key === 'chibi3d' || key === 'chibi') {
    return [
      { label: '发「东风」', event: { kind: 'comment', user: '试玩观众', text: '东风' } },
      { label: '发「火」', event: { kind: 'comment', user: '试玩观众', text: '火' } },
      { label: '发「守」', event: { kind: 'comment', user: '试玩观众', text: '守' } },
    ]
  }
  if (key === 'stars') {
    return [
      { label: '发「点灯」', event: { kind: 'comment', user: '试玩观众', text: '点灯' } },
      { label: '发「观星」', event: { kind: 'comment', user: '试玩观众', text: '观星' } },
      { label: '发「守心」', event: { kind: 'comment', user: '试玩观众', text: '守心' } },
    ]
  }
  if (key === 'debate') {
    return [
      { label: '甜党 +1', event: { kind: 'comment', user: '试玩观众', text: '甜' } },
      { label: '咸党 +1', event: { kind: 'comment', user: '试玩观众', text: '咸' } },
    ]
  }
  if (key === 'surname') {
    return [
      { label: '姓「王」', event: { kind: 'comment', user: '试玩观众', text: '王' } },
      { label: '姓「赵」', event: { kind: 'comment', user: '试玩观众', text: '赵' } },
      { label: '姓「陈」', event: { kind: 'comment', user: '试玩观众', text: '陈' } },
    ]
  }
  if (key === 'mbti') {
    return [
      { label: 'INFP', event: { kind: 'comment', user: '试玩观众', text: 'INFP' } },
      { label: 'ENTJ', event: { kind: 'comment', user: '试玩观众', text: 'ENTJ' } },
      { label: 'ISFJ', event: { kind: 'comment', user: '试玩观众', text: 'ISFJ' } },
    ]
  }
  return []
})

const demoPool: Record<string, Array<Record<string, unknown>>> = {
  chibi3d: [
    { kind: 'comment', text: '东风' }, { kind: 'comment', text: '火' }, { kind: 'comment', text: '东风' },
    { kind: 'comment', text: '火' }, { kind: 'comment', text: '守' }, { kind: 'comment', text: '东风' },
    { kind: 'comment', text: '稳' }, { kind: 'comment', text: '火' }, { kind: 'gift', giftId: 'bomb', giftName: '火球', value: 16 },
  ],
  chibi: [
    { kind: 'comment', text: '东风' }, { kind: 'comment', text: '火' }, { kind: 'comment', text: '借风' },
    { kind: 'comment', text: '守' }, { kind: 'comment', text: '东风' }, { kind: 'comment', text: '稳' },
    { kind: 'comment', text: '风' }, { kind: 'gift', giftId: 'bomb', giftName: '火球', value: 16 },
  ],
  stars: [
    { kind: 'comment', text: '点灯' }, { kind: 'comment', text: '观星' }, { kind: 'comment', text: '点灯' },
    { kind: 'comment', text: '守心' }, { kind: 'comment', text: '亮' }, { kind: 'comment', text: '随命' },
    { kind: 'gift', giftId: 'super', giftName: '星辉', value: 24 },
  ],
  debate: [
    { kind: 'comment', text: '甜' }, { kind: 'comment', text: '咸' }, { kind: 'comment', text: '甜' },
    { kind: 'comment', text: '甜' }, { kind: 'comment', text: '咸' }, { kind: 'comment', text: '咸' },
  ],
  surname: [
    { kind: 'comment', text: '王' }, { kind: 'comment', text: '李' }, { kind: 'comment', text: '张' },
    { kind: 'comment', text: '刘' }, { kind: 'comment', text: '陈' }, { kind: 'comment', text: '赵' },
    { kind: 'comment', text: '黄' }, { kind: 'comment', text: '周' }, { kind: 'comment', text: '马' },
  ],
  mbti: [
    { kind: 'comment', text: 'INFP' }, { kind: 'comment', text: 'ENTJ' }, { kind: 'comment', text: 'ISFJ' },
    { kind: 'comment', text: 'ENFP' }, { kind: 'comment', text: 'INTJ' }, { kind: 'comment', text: 'ESFJ' },
    { kind: 'comment', text: 'ISTP' }, { kind: 'comment', text: 'ENFJ' },
  ],
}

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
    if ('data' in result && result.data?.url) {
      previewUrl.value = result.data.url
      if (live.value && autoDemo.value) startDemo()
    }
    else error.value = apiError(result) || '预览服务没有返回地址'
  } catch (err) {
    error.value = (err as Error)?.message || '无法启动模板试玩'
    ElMessage.error(error.value)
  }
}

function postToGame(event: Record<string, unknown>): void {
  const win = frameEl.value?.contentWindow
  if (!win) return
  win.postMessage({ source: 'yz-danmaku', at: Date.now(), ...event }, '*')
}

function sendDemoEvent(event: Record<string, unknown>): void {
  const name = String(event.user || `试玩观众${++demoStep}`);
  postToGame({ ...event, user: name })
}

function sendGift(): void {
  const gift = templateKey.value === 'chibi3d' || templateKey.value === 'chibi'
    ? { giftId: 'bomb', giftName: '火球', value: 16 }
    : { giftId: 'super', giftName: '星辉', value: 24 }
  postToGame({
    kind: 'gift',
    user: `榜一观众${++demoStep}`,
    text: '',
    ...gift,
  })
}

function stopDemo(): void {
  if (demoTimer) {
    clearInterval(demoTimer)
    demoTimer = null
  }
}

function startDemo(): void {
  stopDemo()
  const pool = demoPool[templateKey.value] || []
  if (!pool.length) return
  demoTimer = setInterval(() => {
    if (!autoDemo.value || document.hidden) return
    const first = pool[demoStep % pool.length]
    const second = pool[(demoStep + 2) % pool.length]
    demoStep += 1
    postToGame({ ...first, user: `观众${demoStep}` })
    if (demoStep % 2 === 0) postToGame({ ...second, user: `观众${demoStep + 100}` })
  }, 420)
}

function restartPreview(): void {
  demoStep = 0
  frameKey.value += 1
  if (autoDemo.value) startDemo()
}

function fitFrameToStage(): void {
  const el = stageEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const availW = Math.max(120, rect.width - 16)
  const availH = Math.max(180, rect.height - 16)
  const ratio = props.template.orientation === 'portrait' ? 9 / 16 : 16 / 9
  let width = availW
  let height = width / ratio
  if (height > availH) {
    height = availH
    width = height * ratio
  }
  frameStyle.width = `${Math.floor(width)}px`
  frameStyle.height = `${Math.floor(height)}px`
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
  if (typeof ResizeObserver !== 'undefined') {
    stageObserver = new ResizeObserver(() => fitFrameToStage())
    if (stageEl.value) stageObserver.observe(stageEl.value)
  }
  fitFrameToStage()
  void startPreview()
  void nextTick(() => closeEl.value?.focus())
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopDemo()
  stageObserver?.disconnect()
  previousFocus?.focus()
})

watch(autoDemo, (enabled) => {
  if (enabled && live.value && previewUrl.value) startDemo()
  else stopDemo()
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
  height: min(870px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgba(125, 226, 209, 0.24);
  border-radius: 8px;
  background: #0c1216;
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.55);
}
.gtp-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.gtp-side {
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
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
  min-height: 260px;
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  padding: 8px;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 30%, rgba(78, 198, 177, 0.13), transparent 32%),
    #05090c;
}
.gtp-stage.is-portrait { min-height: 300px; }
.gtp-frame {
  display: block;
  border: 0;
  border-radius: 6px;
  background: #04070a;
  box-shadow: 0 12px 42px rgba(0, 0, 0, 0.42);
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
.gtp-sim {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 18px 2px;
  padding: 10px 12px;
  border: 1px solid rgba(111, 222, 202, 0.16);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.035);
}
.gtp-sim-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gtp-sim-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: rgba(232, 246, 242, 0.86);
  font-size: 11px;
  font-weight: 600;
}
.gtp-sim-title svg { color: #6fe1cc; }
.gtp-sim-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: rgba(211, 227, 223, 0.68);
  font-size: 10px;
  cursor: pointer;
}
.gtp-sim-toggle input { accent-color: #6fe1cc; margin: 0; }
.gtp-sim-reset {
  margin-left: auto;
  padding: 4px 8px;
  border: 1px solid rgba(220, 240, 235, 0.14);
  border-radius: 5px;
  color: rgba(226, 241, 237, 0.74);
  background: transparent;
  font-size: 10px;
  cursor: pointer;
}
.gtp-sim-reset:hover { color: #fff; border-color: rgba(111, 226, 207, 0.45); }
.gtp-sim-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.gtp-sim-actions button {
  padding: 5px 10px;
  border: 1px solid rgba(111, 222, 202, 0.2);
  border-radius: 5px;
  color: rgba(232, 248, 244, 0.9);
  background: rgba(72, 170, 152, 0.12);
  font-size: 11px;
  line-height: 1.2;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.gtp-sim-actions button:hover {
  border-color: rgba(111, 226, 207, 0.5);
  background: rgba(72, 170, 152, 0.24);
}
.gtp-sim-actions button.is-gift {
  color: #ffd8a4;
  border-color: rgba(255, 184, 102, 0.26);
  background: rgba(167, 96, 36, 0.16);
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
.gtp-actions :deep(.el-button:not(.el-button--primary):not(.is-text):not(.is-link):not(.is-disabled):not(:disabled)) {
  color: rgba(237, 247, 244, 0.86) !important;
  border-color: rgba(215, 237, 232, 0.18) !important;
  background: rgba(255, 255, 255, 0.055) !important;
  background-image: none !important;
  box-shadow: none !important;
}
.gtp-actions :deep(.el-button:not(.el-button--primary):not(.is-text):not(.is-link):not(.is-disabled):not(:disabled):hover) {
  color: #fff !important;
  border-color: rgba(111, 226, 207, 0.46) !important;
  background: rgba(108, 224, 202, 0.15) !important;
  background-image: none !important;
}
@keyframes gtp-spin { to { transform: rotate(360deg); } }
@media (min-width: 860px) {
  .gtp-dialog.is-portrait { width: min(1060px, 100%); }
  .gtp-dialog.is-portrait .gtp-body {
    display: grid;
    grid-template-columns: minmax(320px, 420px) minmax(0, 1fr);
    min-height: 0;
  }
  .gtp-dialog.is-portrait .gtp-stage {
    height: 100%;
    padding: 14px;
  }
  .gtp-dialog.is-portrait .gtp-side {
    justify-content: center;
    padding: 16px 22px 16px 4px;
    overflow: auto;
  }
  .gtp-dialog.is-portrait .gtp-sim { margin: 0 0 12px; }
  .gtp-dialog.is-portrait .gtp-info { padding: 0 0 10px; }
  .gtp-dialog.is-portrait .gtp-actions {
    padding: 10px 0 0;
    justify-content: flex-start;
  }
}
@media (max-height: 780px) {
  .gtp-info { padding: 8px 18px 4px; }
  .gtp-info p { display: none; }
}
@media (max-width: 640px) {
  .gtp-backdrop { padding: 0; }
  .gtp-dialog { width: 100%; height: 100%; max-height: none; border: 0; border-radius: 0; }
  .gtp-stage { min-height: 200px; padding: 8px; }
  .gtp-stage.is-portrait { min-height: 200px; }
  .gtp-sim { margin: 0 12px; }
  .gtp-actions { display: grid; grid-template-columns: 1fr 1fr; }
}
</style>
