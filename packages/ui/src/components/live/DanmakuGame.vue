<template>
  <div class="dg">
    <Danmaku3DStage
      :state="stageState"
      :active="active"
      @ready="onStage3dReady"
      @failed="onStage3dFailed"
    />
    <div v-if="!stage3dReady && !stage3dFailed" class="dg-stage-loading">
      <i />
      <strong>正在构建 3D 战场</strong>
      <span>镜头 · 材质 · 阵营单位</span>
    </div>
    <canvas
      ref="canvasEl"
      class="danmaku-canvas"
      :class="{ 'is-3d-hidden': !stage3dFailed }"
    />
    <div
      class="dg-hud"
      :class="{ 'is-judged': hud.resolved, 'is-urgent': hud.urgent }"
      :style="{ '--dg-side-a': hud.colorA, '--dg-side-b': hud.colorB }"
    >
      <div class="dg-hud-top">
        <div class="dg-hud-side is-a" :class="{ 'is-bump': hud.bumpSide === 'a' }">
          <span>{{ hud.sideA }}</span>
          <strong>{{ hud.scoreA }}</strong>
          <em>{{ hud.joinedA }} 人</em>
        </div>
        <div class="dg-hud-round">
          <span>{{ hud.phase }}</span>
          <strong>{{ hud.countdown }}</strong>
          <em>{{ hud.modeName }}</em>
        </div>
        <div class="dg-hud-side is-b" :class="{ 'is-bump': hud.bumpSide === 'b' }">
          <span>{{ hud.sideB }}</span>
          <strong>{{ hud.scoreB }}</strong>
          <em>{{ hud.joinedB }} 人</em>
        </div>
      </div>
      <div
        class="dg-hud-meter"
        role="progressbar"
        :aria-label="`${hud.modeName} 战局进度`"
        :aria-valuenow="hud.progress"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <i :style="{ width: `${hud.progress}%` }" />
        <span v-if="!hud.team" :style="{ left: `${hud.gate}%` }" />
      </div>
      <div class="dg-objective">
        <span>本局目标</span>
        <strong>{{ hud.objective }}</strong>
        <em>{{ hud.nextAction }}</em>
      </div>
      <div class="dg-hud-bottom">
        <Transition name="dg-feed" mode="out-in">
          <div :key="hud.feedId" class="dg-hud-feed" role="status" aria-live="polite">
            <b>{{ hud.feedSide }}</b>
            <span>{{ hud.feed }}</span>
          </div>
        </Transition>
        <div class="dg-hud-command">{{ hud.command }}</div>
      </div>
    </div>
    <Transition name="dg-fade">
      <div v-if="report" class="dg-report">
        <div class="dg-report__k">{{ reportKey }}</div>
        <div class="dg-report__t">{{ report.title }}</div>
        <div class="dg-report__s">{{ report.sub }}</div>

        <div v-if="report.mvp" class="dg-report__mvp">
          <span class="dg-report__crown">★</span>
          本局 MVP：<b>{{ report.mvp.name }}</b>
          <span class="dg-report__dim">{{ report.mvp.coins }} 抖 · 最高连击 ×{{ report.mvp.combo }}</span>
        </div>

        <div class="dg-report__h">谁改写了这一局</div>
        <div class="report-list">
          {{ report.paid.length ? report.paid.join(' · ') : '无人打赏，纯观战' }}
        </div>
        <div v-if="report.acts.length" class="report-list dim">关键一手：{{ report.acts.join('，') }}</div>

        <div class="dg-report__h">接下来会发生什么</div>
        <div class="report-list ok">
          <div v-for="(x, i) in report.live" :key="'a' + i">· {{ x }}</div>
        </div>

        <div class="dg-report__h">败方表彰</div>
        <div class="report-list honor">
          <div v-for="(x, i) in report.honor" :key="'h' + i">· {{ x }}</div>
        </div>

        <div class="dg-report__h">什么不会发生了</div>
        <div class="report-list no">
          <div v-for="(x, i) in report.dead" :key="'b' + i">· {{ x }}</div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
/**
 * 弹幕游戏 · 引擎（直播场景画面源）。
 *
 * 引擎管：60s 一局计时（40s 判定）、拉锯台账、连击/打赏账目、判赏红线
 * （判定后不再改结论）；玩法（danmaku/ 目录）管画面模拟与动作词表。
 * 主播台词通过 say 事件抛给直播页走既有 Cue 队列。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GIFTS, GIFT_BY_ID } from './danmaku/gifts'
import { GATE, ROUND_MS, JUDGE_AT } from './danmaku/shared-constants'
import { W, H, clamp, hexToRgba, FONT } from './danmaku/shared'
import { createModeByKey, MODE_FACTORIES } from './danmaku/registry'
import type { DanmakuGameMode, EngineState, ModeEvents, Side } from './danmaku/types'
import { assignViewerSide, viewerSideOrStable } from './danmaku/viewer-identity'
import Danmaku3DStage from './Danmaku3DStage.vue'
import type { DanmakuWorldState } from './danmaku/world3d'

const props = defineProps<{ active?: boolean }>()
const emit = defineEmits<{ (e: 'say', text: string): void }>()

const canvasEl = ref<HTMLCanvasElement | null>(null)
const report = ref<Report | null>(null)
const reportKey = ref('')
const stage3dReady = ref(false)
const stage3dFailed = ref(false)
const stageState = ref<DanmakuWorldState>({
  modeKey: 'chibi',
  roundStartedAt: Date.now(),
  rewrite: 0,
  share: 50,
  joinedA: 0,
  joinedB: 0,
  team: false,
  resolved: false,
  urgent: false,
  bumpSide: '',
  bumpAt: 0,
})

function onStage3dReady(): void {
  stage3dFailed.value = false
  stage3dReady.value = true
}

function onStage3dFailed(): void {
  stage3dReady.value = false
  stage3dFailed.value = true
}

interface Report {
  title: string
  sub: string
  paid: string[]
  acts: string[]
  live: string[]
  dead: string[]
  honor: string[]
  mvp: { name: string; coins: number; combo: number } | null
}

let api: {
  gift: (id: string, user?: string) => void
  comment: (text: string, from?: string) => void
  reset: () => void
  dispose: () => void
  setMode: (key: string) => void
  modes: () => Array<{ key: string; name: string }>
} | null = null

defineExpose({
  gift: (id: string, user?: string) => api?.gift(id, user),
  comment: (text: string, from?: string) => api?.comment(text, from),
  reset: () => api?.reset(),
  setMode: (key: string) => api?.setMode(key),
  modeList: () => api?.modes() ?? [],
})

const active = ref(props.active !== false)
watch(
  () => props.active,
  (v) => { active.value = v !== false },
)

interface HudState {
  sideA: string
  sideB: string
  colorA: string
  colorB: string
  scoreA: string
  scoreB: string
  joinedA: number
  joinedB: number
  modeName: string
  phase: string
  countdown: string
  progress: number
  gate: number
  team: boolean
  urgent: boolean
  resolved: boolean
  feed: string
  feedSide: string
  command: string
  objective: string
  nextAction: string
  bumpSide: '' | Side
  feedId: number
}

const hud = ref<HudState>({
  sideA: '改写方',
  sideB: '守常方',
  colorA: '#ff6f76',
  colorB: '#76b9ff',
  scoreA: '—',
  scoreB: '—',
  joinedA: 0,
  joinedB: 0,
  modeName: '弹幕互动',
  phase: '等待开局',
  countdown: '01:00',
  progress: 50,
  gate: 60,
  team: false,
  urgent: false,
  resolved: false,
  feed: '观众评论与礼物会实时改变战局',
  feedSide: 'LIVE',
  command: '发 1 / 2 选边 · 评论触发关键词 · 礼物放大战局',
  objective: '先选边，再参与本局',
  nextAction: '发 1 或 2 加入阵营',
  bumpSide: '',
  feedId: 0,
});
let hudFeedId = 0;

onMounted(() => {
  const el = canvasEl.value
  if (!el) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  el.width = W * dpr
  el.height = H * dpr
  el.style.width = '100%'
  el.style.height = '100%'
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  api = createEngine(ctx, (text) => emit('say', text), (r, key) => {
    report.value = r
    reportKey.value = key
  })
})

onBeforeUnmount(() => {
  api?.dispose()
  api = null
})

/* ===================================================================== */

interface Floater { x: number; y: number; text: string; t: number; color: string }
interface Pulse { x: number; y: number; t: number; color: string }
interface Banner { title: string; sub: string; color: string; t: number }

const PHASE_SAY_CD = 1200

function createEngine(
  g: CanvasRenderingContext2D,
  say: (text: string) => void,
  onReport: (r: Report | null, key: string) => void,
) {
  /* ---------------- 引擎台账 ---------------- */
  let modeKey = 'chibi'
  const initialMode = createModeByKey(modeKey)
  if (!initialMode) throw new Error('弹幕玩法 chibi 未注册')
  let mode: DanmakuGameMode = initialMode
  let rewrite = 0
  let resolved = false
  let outcome: 'base' | 'altered' | null = null
  let running = true
  let startedAt = performance.now()
  let raf = 0
  let last = 0
  let endTimer = 0
  let lastShare = 50

  const sides = new Map<string, Side>()
  const joined = { a: 0, b: 0 }
  const paidBy = new Map<string, number>()
  let contribs: Array<{ name: string; action: string; coins: number }> = []
  const combos = new Map<string, { n: number; last: number }>()
  const commentCombos = new Map<string, { side: Side; n: number; last: number }>()

  let floaters: Floater[] = []
  let pulses: Pulse[] = []
  let banner: Banner | null = null
  let phaseIdx = -1
  let comebackSide: Side | null = null
  let pendingRevenge: Side | null = null
  let revengeSide: Side | null = null
  let lastSayAt = 0
  let lastHudAt = 0
  let sideBumpTimer = 0

  function pushHudFeed(text: string, side = 'LIVE') {
    if (!text) return
    hudFeedId += 1
    hud.value = {
      ...hud.value,
      feed: text.slice(0, 54),
      feedSide: side,
      feedId: hudFeedId,
    }
  }

  function syncHud(t: number, force = false) {
    if (!force && t - lastHudAt < 120) return
    lastHudAt = t
    const remaining = resolved ? Math.max(0, ROUND_MS - t) : Math.max(0, JUDGE_AT - t)
    const seconds = Math.ceil(remaining / 1000)
    const percent = mode.team ? Math.round(lastShare) : Math.round(rewrite)
    const commandWords = mode.freeWords.slice(0, 3).join(' / ')
    const joinedTotal = joined.a + joined.b
    const gapToGate = Math.max(0, mode.gate - percent)
    const objective = mode.team
      ? `${mode.sides.a} / ${mode.sides.b} 抢榜，票多者胜`
      : modeKey === 'debate'
        ? '争夺 50% 中线，领先方获胜'
        : percent >= mode.gate
          ? `「${mode.sides.a}」已越过 ${mode.gate}% 目标`
          : `把「${mode.sides.a}」推进到 ${mode.gate}%`
    let nextAction = joinedTotal === 0
      ? '先发 1 或 2，再参与战局'
      : mode.team
        ? `发 ${commandWords} 为阵营记票`
        : modeKey === 'debate'
          ? percent > 50
            ? `${mode.sides.a}领先 ${percent - 50}%`
            : percent < 50
              ? `${mode.sides.b}领先 ${50 - percent}%`
              : '平局，下一票打破僵局'
          : percent >= mode.gate
            ? '已过目标，用礼物守住优势'
            : `还差 ${gapToGate}%，礼物可加速`
    if (!resolved && joinedTotal > 0 && remaining <= 10_000) {
      nextAction = '最后 10 秒，礼物可冲刺'
    }
    hud.value = {
      ...hud.value,
      sideA: mode.sides.a,
      sideB: mode.sides.b,
      colorA: mode.sides.colorA,
      colorB: mode.sides.colorB,
      scoreA: mode.team ? '阵营' : `${percent}%`,
      scoreB: mode.team ? '阵营' : `${100 - percent}%`,
      joinedA: joined.a,
      joinedB: joined.b,
      modeName: mode.name,
      phase: mode.phases[Math.max(0, phaseIdx)]?.label || mode.phases[0]?.label || '进行中',
      countdown: `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`,
      progress: percent,
      gate: mode.gate,
      team: mode.team,
      urgent: !resolved && remaining <= 10_000,
      resolved,
      command: `1 ${mode.sides.a} · 2 ${mode.sides.b} · ${commandWords}`,
      objective,
      nextAction,
    }
    const bumpActive = Date.now() - stageState.value.bumpAt < 350
    stageState.value = {
      modeKey,
      roundStartedAt: stageState.value.roundStartedAt,
      rewrite,
      share: lastShare,
      joinedA: joined.a,
      joinedB: joined.b,
      team: mode.team,
      resolved,
      urgent: !resolved && remaining <= 10_000,
      bumpSide: bumpActive ? stageState.value.bumpSide : '',
      bumpAt: stageState.value.bumpAt,
    }
  }

  /* ---------------- 玩法切换 ---------------- */
  function setMode(key: string) {
    const next = createModeByKey(key)
    if (!next) return
    modeKey = key
    mode = next
    startRound()
  }

  function modes() {
    // 每个工厂跑一次拿元数据；工厂无外部副作用，实例即弃
    return MODE_FACTORIES.map((f) => {
      const m = f()
      return { key: m.key, name: m.name }
    })
  }

  /* ---------------- 一局生命周期 ---------------- */
  function startRound() {
    rewrite = mode.startAt
    resolved = false
    outcome = null
    running = true
    startedAt = performance.now()
    sides.clear()
    joined.a = 0
    joined.b = 0
    paidBy.clear()
    contribs = []
    combos.clear()
    commentCombos.clear()
    floaters = []
    pulses = []
    banner = null
    phaseIdx = -1
    comebackSide = null
    revengeSide = pendingRevenge
    pendingRevenge = null
    lastShare = 50
    stageState.value = { ...stageState.value, roundStartedAt: Date.now() }
    mode.reset()
    onReport(null, modeKey)
    pushHudFeed(mode.note, mode.name)
    syncHud(0, true)
    say(mode.note)
  }

  /** 弱势方：拉锯玩法专用。开局 10 秒内不判，免得一开播就叫 */
  function losingSideNow(): Side | null {
    if (mode.team) return null
    if (performance.now() - startedAt < 10_000) return null
    if (rewrite < 25) return 'a'
    if (rewrite > 75) return 'b'
    return null
  }

  function judge() {
    if (resolved) return
    resolved = true
    if (mode.team) {
      outcome = 'altered'
    } else {
      outcome = rewrite >= mode.gate ? 'altered' : 'base'
    }
    const lead: Side | null = mode.team ? null : outcome === 'altered' ? 'a' : 'b'
    const ev = mode.onJudge(outcome === 'altered', lead, engineState())
    if (ev) applyEvents(ev)
    pushHudFeed(outcome === 'altered' ? '改写结果已锁定' : '守常结果已锁定', '判定')
    syncHud(performance.now() - startedAt, true)
  }

  function finish() {
    if (!running) return
    running = false
    buildReport()
  }

  function engineState(): EngineState {
    return { rewrite, resolved }
  }

  function flashSide(side: Side) {
    hud.value = { ...hud.value, bumpSide: side }
    stageState.value = { ...stageState.value, bumpSide: side, bumpAt: Date.now() }
    clearTimeout(sideBumpTimer)
    sideBumpTimer = window.setTimeout(() => {
      hud.value = { ...hud.value, bumpSide: '' }
      stageState.value = { ...stageState.value, bumpSide: '', bumpAt: Date.now() }
    }, 240)
  }

  function setViewerSide(user: string, side: Side): boolean {
    const changed = assignViewerSide(sides, joined, user, side)
    if (changed) flashSide(side)
    return changed
  }

  function commentCombo(user: string, side: Side): number {
    const now = performance.now()
    const previous = commentCombos.get(user)
    const n = previous && previous.side === side && now - previous.last <= 6000
      ? previous.n + 1
      : 1
    commentCombos.set(user, { side, n, last: now })
    return n
  }

  /* ---------------- 战报 ---------------- */
  function buildReport() {
    const altered = outcome === 'altered'
    const paid = [...paidBy.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([n, v]) => `${n} ${v} 抖`)
    const acts = contribs.slice(-3).reverse().map((c) => `${c.name} 的「${c.action}」`)
    const topEntry = [...paidBy.entries()].sort((a, b) => b[1] - a[1])[0]
    const mvp = topEntry
      ? { name: topEntry[0], coins: topEntry[1], combo: combos.get(topEntry[0])?.n ?? 1 }
      : null

    // 败方表彰（团队玩法：无基线，不表彰，战报由玩法给）
    const loser: Side | null = mode.team
      ? null
      : outcome === 'altered' ? 'b' : 'a'
    const loserTop = loser
      ? [...paidBy.entries()]
          .filter(([n]) => (sides.get(n) || 'a') === loser)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([n, v]) => `${n} ${v} 抖`)
      : []
    const honor = mode.team
      ? []
      : [
          (loser === 'a' ? `${mode.sides.a} · 虽败犹荣` : `${mode.sides.b} · 守土有责`) +
            '：' + (loserTop.length ? loserTop.join(' · ') : '本局无人应援'),
          '下一局该方享有 15 秒复仇加成 ×3',
        ]
    if (loser) pendingRevenge = loser

    const percent = mode.team ? lastShare : Math.round(rewrite)
    const rep = mode.report({
      outcome: outcome ?? 'base',
      lead: mode.team ? null : outcome === 'altered' ? 'a' : 'b',
      percent,
      top: topEntry ? { name: topEntry[0], coins: topEntry[1] } : null,
      comboTop: null,
      contribs,
      losers: loserTop,
    })
    onReport(
      {
        title: rep.title,
        sub: rep.sub,
        paid,
        acts,
        live: rep.live,
        dead: rep.dead,
        honor,
        mvp,
      },
      modeKey,
    )
    say('这一局收场了。')
    endTimer = window.setTimeout(startRound, 9000)
  }

  /* ---------------- 事件应用 ---------------- */
  function applyEvents(ev: ModeEvents) {
    if (ev.say) {
      const now = performance.now()
      // 主播台词节流 1.2s，大额礼物/判定话不被淹没
      if (now - lastSayAt >= PHASE_SAY_CD) {
        lastSayAt = now
        say(ev.say)
      }
    }
    if (ev.floater) {
      const anchor = anchorOf(ev.floater.at ?? 'a')
      floaters.push({
        x: ev.floater.x ?? anchor.x,
        y: ev.floater.y ?? anchor.y,
        text: ev.floater.text,
        t: 0,
        color: ev.floater.color,
      })
    }
    if (ev.banner) banner = { ...ev.banner, t: 0 }
    if (ev.pulse) {
      const keys: Array<'a' | 'b'> = ev.pulse === 'both' ? ['a', 'b'] : [ev.pulse]
      for (const k of keys) {
        const a = anchorOf(k)
        pulses.push({ x: a.x, y: a.y, t: 0, color: k === 'a' ? 'rgba(255,140,140,.6)' : 'rgba(140,200,255,.6)' })
      }
    }
  }

  function anchorOf(side: 'a' | 'b') {
    const custom = mode.anchors?.()
    const base = custom ?? {
      a: { x: W * 0.3, y: H * 0.42 },
      b: { x: W * 0.7, y: H * 0.42 },
    }
    return base[side]
  }

  /* ---------------- 输入：礼物 ---------------- */
  function gift(id: string, user = '主播') {
    const gf = GIFT_BY_ID[id]
    if (!gf || !running || !mode) return
    const hadSide = sides.has(user)
    const side = viewerSideOrStable(sides, user)
    setViewerSide(user, side)
    // 复仇加成（上局败方，开局 15 秒）优先于绝地反击（弱势方小额）
    const revenge = revengeSide === side && performance.now() - startedAt < 15_000
    const comeback = !revenge && comebackSide === side && gf.coins <= 52
    const mult = revenge ? 3 : comeback ? 2.5 : 1
    const gain = Math.round(gf.push * mult)

    if (!resolved && !mode.team) {
      const dir = side === 'a' ? 1 : -1
      rewrite = clamp(rewrite + gain * dir, 0, 100)
    }
    paidBy.set(user, (paidBy.get(user) || 0) + gf.coins)
    const action = mode.giftLabels[id]?.[side === 'a' ? 0 : 1] ?? gf.name
    contribs.push({ name: user, action, coins: gf.coins })
    pushHudFeed(
      `${user}${hadSide ? '' : ` · 自动归入${side === 'a' ? mode.sides.a : mode.sides.b}`} · ${action}`,
      side === 'a' ? mode.sides.a : mode.sides.b,
    )

    // 连击：8 秒内连刷算同一串，只做展示不给数值加成
    const stamp = performance.now()
    const rec = combos.get(user) || { n: 0, last: 0 }
    rec.n = stamp - rec.last < 8000 ? rec.n + 1 : 1
    rec.last = stamp
    combos.set(user, rec)

    // 玩法反应：判定后也照发（玩法在回调里读 resolved 自律，只做展示）
    const ev = mode.onGift(id, side, user, mult, engineState())
    if (ev) applyEvents(ev)

    // 引擎级飘字：倍率与连击（玩法没画时兜底可见）
    const anchor = anchorOf(side)
    if (mult > 1) {
      floaters.push({
        x: anchor.x,
        y: anchor.y - 8,
        text: mult === 3 ? `+${gain} ×3` : `+${gain} ×2.5`,
        t: 0,
        color: mult === 3 ? '#c9b6ff' : '#5fe0b0',
      })
    }
    if (rec.n >= 3) {
      floaters.push({ x: anchor.x, y: anchor.y - 26, text: `连击 ×${rec.n}`, t: 0, color: '#ffc857' })
      pulses.push({ x: anchor.x, y: anchor.y + 8, t: 0, color: 'rgba(255,200,87,.55)' })
    }
  }

  /* ---------------- 输入：弹幕 ---------------- */
  function comment(text: string, from = '观众') {
    if (!running || !mode) return
    const t = String(text || '').trim()
    if (!t) return

    // 1/2 选边是引擎级约定
    if (t === '1') {
      setViewerSide(from, 'a')
      pushHudFeed(`${from} 加入${mode.sides.a}`, mode.sides.a)
      return
    }
    if (t === '2') {
      setViewerSide(from, 'b')
      pushHudFeed(`${from} 加入${mode.sides.b}`, mode.sides.b)
      return
    }

    const side = sides.get(from) ?? null
    const consumed = mode.onComment(t, from, side, engineState())
    if (consumed && typeof consumed === 'object' && 'join' in consumed) {
      // 玩法识别出主题站队词（如「甜」）：记队 + 按方向推拉锯
      setViewerSide(from, consumed.join)
      pushHudFeed(`${from} 投给${consumed.join === 'a' ? mode.sides.a : mode.sides.b}`, consumed.join === 'a' ? mode.sides.a : mode.sides.b)
      if (!resolved && !mode.team) {
        const dir = consumed.join === 'a' ? 1.2 : -1.2
        rewrite = clamp(rewrite + dir, 0, 100)
      }
      const n = commentCombo(from, consumed.join)
      if (n === 3 || n % 5 === 0) {
        const anchor = anchorOf(consumed.join)
        floaters.push({ x: anchor.x, y: anchor.y + 22, text: `${from} 连发 ×${n}`, t: 0, color: '#ffd184' })
      }
      return
    }
    if (consumed === false) {
      if (!side) {
        pushHudFeed(`${from} · 先发 1 或 2 选边`, '提示')
        return
      }
      if (!resolved && !mode.team) {
        // 引擎兜底：只让已选边观众的普通弹幕小幅推动，不奖励乱发。
        const dir = side === 'a' ? 0.8 : -0.8
        rewrite = clamp(rewrite + dir, 0, 100)
        const n = commentCombo(from, side)
        if (n === 3 || n % 5 === 0) {
          rewrite = clamp(rewrite + dir * 0.25, 0, 100)
          const anchor = anchorOf(side)
          floaters.push({ x: anchor.x, y: anchor.y + 22, text: `${from} 应援 ×${n}`, t: 0, color: '#ffd184' })
          pulses.push({ x: anchor.x, y: anchor.y + 8, t: 0, color: 'rgba(255,200,87,.45)' })
        }
      }
    }
  }

  /* ---------------- 主循环 ---------------- */
  function tick(dt: number, t: number) {
    // 阶段推进
    let pi = 0
    for (let i = 0; i < mode.phases.length; i++) if (t >= mode.phases[i].at * 1000) pi = i
    if (pi !== phaseIdx) {
      phaseIdx = pi
      pushHudFeed(mode.phases[pi]?.label || `阶段 ${pi + 1}`, '阶段')
      const ev = mode.onPhase?.(pi, mode.phases[pi].label)
      if (ev) applyEvents(ev)
    }

    const ls = losingSideNow()
    if (ls !== comebackSide) {
      comebackSide = ls
      if (ls === 'a') say(`${mode.sides.a}快顶不住了——现在小额打赏效果加倍。`)
      else if (ls === 'b') say(`${mode.sides.b}快顶不住了——现在小额打赏效果加倍。`)
    }

    if (t >= JUDGE_AT && !resolved) judge()
    if (t >= ROUND_MS && running) finish()
    syncHud(t)

    if (running) {
      const ev = mode.tick(t, dt, engineState())
      if (ev) {
        if (typeof ev.share === 'number') lastShare = ev.share
        applyEvents(ev)
      }
    }
  }

  function draw() {
    mode.draw(g, performance.now() - startedAt, 0.016, engineState())

    // 引擎叠加层：横幅
    if (banner) {
      banner.t += 0.016
      if (banner.t > 2.2) {
        banner = null
      } else {
        g.globalAlpha = Math.min(1, (2.2 - banner.t) / 0.4)
        g.fillStyle = 'rgba(8,10,16,.78)'
        g.fillRect(0, 150, W, 46)
        g.fillStyle = banner.color
        g.font = `700 16px ${FONT}`
        g.textAlign = 'center'
        g.fillText(banner.title, W / 2, 172)
        g.fillStyle = 'rgba(232,236,246,.85)'
        g.font = `600 11px ${FONT}`
        g.fillText(banner.sub, W / 2, 188)
        g.globalAlpha = 1
      }
    }
  }

  function drawOverlays() {
    // 脉冲
    for (const p of pulses) p.t += 0.016
    pulses = pulses.filter((p) => p.t < 1.2)
    for (const p of pulses) {
      const k = p.t / 1.2
      g.beginPath(); g.arc(p.x, p.y, 10 + k * 90, 0, 6.28)
      g.globalAlpha = 1 - k
      g.strokeStyle = p.color
      g.lineWidth = 3
      g.stroke()
      g.globalAlpha = 1
    }

    // 飘字
    for (const f of floaters) f.t += 0.016
    floaters = floaters.filter((f) => f.t < 1.4)
    for (const f of floaters) {
      const k = f.t / 1.4
      g.globalAlpha = 1 - k
      g.fillStyle = f.color
      g.font = `700 15px ${FONT}`
      g.textAlign = 'center'
      g.fillText(f.text, f.x, f.y - k * 34)
      g.globalAlpha = 1
    }

    // 复仇/绝地提示（拉锯玩法才有）
    if (!mode.team && revengeSide && performance.now() - startedAt < 15_000) {
      const a = anchorOf(revengeSide)
      g.textAlign = 'center'
      g.font = `700 10px ${FONT}`
      g.fillStyle = 'rgba(201,182,255,.95)'
      g.fillText('复仇加成 ×3', a.x, a.y - 44)
    }
    if (!mode.team && comebackSide) {
      const a = anchorOf(comebackSide)
      g.textAlign = 'center'
      g.font = `700 10px ${FONT}`
      g.fillStyle = 'rgba(95,224,176,.95)'
      g.fillText('绝地反击 ×2.5', a.x, a.y - 30)
    }
  }

  function loop(ts: number) {
    raf = requestAnimationFrame(loop)
    const now = ts || performance.now()
    const dt = Math.min(0.05, (now - (last || now)) / 1000 || 0.016)
    last = now
    if (!active.value) return
    tick(dt, now - startedAt)
    if (!stage3dReady.value) {
      draw()
      drawOverlays()
    }
  }
  raf = requestAnimationFrame(loop)

  startRound()

  return {
    gift,
    comment,
    reset: startRound,
    setMode,
    modes,
    dispose() {
      cancelAnimationFrame(raf)
      clearTimeout(endTimer)
      clearTimeout(sideBumpTimer)
    },
  }
}
</script>

<style scoped>
.dg {
  position: absolute;
  inset: 0;
}
.danmaku-canvas {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: block;
}
.danmaku-canvas.is-3d-hidden {
  visibility: hidden;
}
.dg-stage-loading {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: rgba(225, 241, 238, 0.52);
  background:
    radial-gradient(circle at 50% 44%, rgba(74, 199, 180, 0.16), transparent 28%),
    linear-gradient(160deg, #08141a, #090d12);
  pointer-events: none;
}
.dg-stage-loading i {
  width: 22px;
  height: 22px;
  border: 2px solid rgba(105, 224, 204, 0.2);
  border-top-color: #6fe2cf;
  border-radius: 50%;
  animation: dg-stage-spin 0.8s linear infinite;
}
.dg-stage-loading strong {
  color: #edf8f5;
  font-size: 11px;
}
.dg-stage-loading span {
  font-size: 8px;
  letter-spacing: 0.08em;
}
.dg-hud {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  color: #f3f7fa;
  font-family: 'IBM Plex Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.dg-hud-top {
  position: absolute;
  top: 16px;
  left: 16px;
  right: 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: start;
  gap: 10px;
}
.dg-hud-side {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 7px;
  background: rgba(6, 10, 14, 0.7);
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}
.dg-hud-side span {
  overflow: hidden;
  color: rgba(236, 243, 247, 0.72);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-hud-side strong {
  color: var(--dg-side-a);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}
.dg-hud-side em {
  color: rgba(230, 240, 244, 0.52);
  font-style: normal;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
}
.dg-hud-side.is-b {
  align-items: flex-end;
  text-align: right;
}
.dg-hud-side.is-b strong { color: var(--dg-side-b); }
.dg-hud-side.is-bump strong {
  animation: dg-score-bump 0.24s ease-out;
}
.dg-hud-round {
  min-width: 94px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  padding: 7px 12px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(7, 11, 15, 0.78);
  backdrop-filter: blur(10px);
}
.dg-hud-round span {
  max-width: 110px;
  overflow: hidden;
  color: rgba(224, 238, 241, 0.7);
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-hud-round strong {
  color: #fff7e9;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 19px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.dg-hud-round em {
  max-width: 120px;
  overflow: hidden;
  color: #7de5d2;
  font-style: normal;
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-hud-meter {
  position: absolute;
  top: 73px;
  left: 50%;
  width: min(72%, 420px);
  height: 4px;
  overflow: visible;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  transform: translateX(-50%);
}
.dg-hud-meter i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--dg-side-a), #ffd184, var(--dg-side-b));
  transition: width 0.24s ease;
}
.dg-hud-meter span {
  position: absolute;
  top: -4px;
  width: 2px;
  height: 12px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.82);
  transform: translateX(-1px);
}
.dg-objective {
  position: absolute;
  top: 86px;
  left: 50%;
  max-width: 84%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 9px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  color: rgba(231, 241, 244, 0.74);
  background: rgba(6, 11, 15, 0.58);
  backdrop-filter: blur(7px);
  transform: translateX(-50%);
  white-space: nowrap;
}
.dg-objective span {
  flex: none;
  color: #75e2d0;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.dg-objective strong {
  min-width: 0;
  overflow: hidden;
  color: #f3f8f7;
  font-size: 9px;
  text-overflow: ellipsis;
}
.dg-objective em {
  flex: none;
  color: #ffd184;
  font-style: normal;
  font-size: 8px;
}
.dg-hud-bottom {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dg-hud-feed {
  align-self: flex-start;
  max-width: min(90%, 480px);
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid rgba(108, 224, 202, 0.18);
  border-radius: 6px;
  color: rgba(239, 248, 246, 0.92);
  background: rgba(5, 10, 12, 0.72);
  backdrop-filter: blur(8px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
  font-size: 10px;
  line-height: 1.45;
}
.dg-hud-feed b {
  max-width: 72px;
  overflow: hidden;
  color: #79e5d2;
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-hud-command {
  overflow: hidden;
  color: rgba(230, 240, 241, 0.48);
  font-size: 8px;
  letter-spacing: 0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-feed-enter-active,
.dg-feed-leave-active { transition: opacity 0.16s ease, transform 0.16s ease; }
.dg-feed-enter-from { opacity: 0; transform: translateY(4px); }
.dg-feed-leave-to { opacity: 0; transform: translateY(-3px); }
.dg-hud.is-judged .dg-hud-meter i {
  background: #ffd184;
}
.dg-hud.is-urgent .dg-hud-round {
  border-color: rgba(255, 191, 116, 0.58);
  box-shadow: 0 0 0 4px rgba(255, 191, 116, 0.08);
  animation: dg-urgent 1s ease-in-out infinite alternate;
}
.dg-hud.is-urgent .dg-hud-round strong { color: #ffd184; }
.dg-report {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 26px 20px;
  text-align: center;
  background: rgba(4, 6, 10, 0.84);
  backdrop-filter: blur(4px);
}
.dg-report__k { font-size: 9px; letter-spacing: 2px; color: #7b8496; }
.dg-report__t { font-size: 22px; font-weight: 800; letter-spacing: 2px; color: #8fa6ff; }
.dg-report__s { font-size: 10.5px; color: #9aa3b4; margin-bottom: 6px; }
.dg-report__h { align-self: flex-start; margin-top: 9px; font-size: 9.5px; letter-spacing: 1px; color: #6f7888; }
.dg-report__mvp {
  align-self: flex-start;
  text-align: left;
  margin: 6px 0 2px;
  font-size: 10.5px;
  color: #e8ecf3;
}
.dg-report__mvp b { color: #ffc857; }
.dg-report__crown { color: #ffc857; margin-right: 2px; }
.dg-report__dim { color: #8b93a3; margin-left: 4px; }
.dg-fade-enter-active,
.dg-fade-leave-active { transition: opacity 0.25s; }
.dg-fade-enter-from,
.dg-fade-leave-to { opacity: 0; }
.report-list { align-self: flex-start; text-align: left; font-size: 10.5px; line-height: 1.55; color: #d3dae6; }
.report-list.dim { color: #8b93a3; }
.report-list.ok { color: #8fe0b6; }
.report-list.no { color: #ff9ea4; }
.report-list.honor { color: #c9b6ff; }
@media (max-width: 700px) {
  .dg-hud-top {
    top: 12px;
    left: 12px;
    right: 12px;
    gap: 6px;
  }
  .dg-hud-side { padding: 7px 8px; }
  .dg-hud-side span { font-size: 8px; }
  .dg-hud-side strong { font-size: 14px; }
  .dg-hud-round { min-width: 82px; padding: 6px 9px; }
  .dg-hud-round strong { font-size: 17px; }
  .dg-hud-meter { top: 66px; width: 78%; }
  .dg-objective {
    top: 78px;
    max-width: 92%;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 5px;
    padding: 4px 7px;
    white-space: normal;
  }
  .dg-objective span { grid-row: 1 / span 2; }
  .dg-objective strong { font-size: 8px; }
  .dg-objective em {
    grid-column: 2;
    display: block;
    font-size: 7px;
  }
  .dg-hud-bottom { left: 12px; right: 12px; bottom: 12px; }
  .dg-hud-command { font-size: 7px; }
}
@keyframes dg-score-bump {
  45% { transform: scale(1.16); filter: brightness(1.35); }
}
@keyframes dg-stage-spin {
  to { transform: rotate(360deg); }
}
@keyframes dg-urgent {
  to { transform: scale(1.035); }
}
@media (prefers-reduced-motion: reduce) {
  .dg-hud.is-urgent .dg-hud-round { animation: none; }
  .dg-hud-side.is-bump strong { animation: none; }
  .dg-stage-loading i { animation: none; }
}
</style>
