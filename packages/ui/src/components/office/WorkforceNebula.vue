<!--
  WorkforceNebula.vue — 办公模式「星系」视图（代替大楼，2027-01-01）

  每个星体 = 一个真实模式（桌面 22 / 移动端白名单 7），22 张真实天体贴图一一对应。
  星体大小/状态环/请求光点仅由传入的真实 requests 驱动，不制造本地假请求与假进度。
  点击星体 → 弹窗显示最近任务，可「发送任务并进入真实路由」；WebGL 不可用自动降级为列表。
-->
<template>
  <div class="wf-nebula" :class="{ 'is-mobile': mobile }">
    <div class="wf-nebula-main">
      <aside v-if="!mobile" class="wf-rail" aria-label="模式分组">
        <div class="wf-rail-head">
          <b>模式星云</b>
          <span class="wf-gold">{{ modes.length }} 模式</span>
        </div>
        <div class="wf-nums">
          <div><b>{{ runningCount }}</b><span>执行中</span></div>
          <div><b>{{ waitingCount }}</b><span>待确认</span></div>
          <div><b>{{ requests.length }}</b><span>总请求</span></div>
        </div>
        <div v-for="zone in zones" :key="zone.tier" class="wf-zone">
          <div class="wf-zone-title">{{ zone.name }}</div>
          <button
            v-for="m in modes.filter((x) => x.tier === zone.tier)"
            :key="m.key"
            type="button"
            class="wf-mode-row"
            :class="{ on: selected === m.key }"
            :title="`${m.label} · ${m.route}`"
            @click="openMode(m.key)"
            @mouseenter="hoverKey = m.key"
            @mouseleave="hoverKey = ''"
          >
            <i :style="{ background: accentOf(m.key) }"></i>
            <span class="wf-short">{{ m.short }}</span>
            <span class="wf-count" :class="{ wait: modeRequests(m.key).some((r) => r.status === 'wait') }">
              {{ activeCount(m.key) }}
            </span>
          </button>
        </div>
      </aside>

      <section class="wf-stage" aria-label="模式星云 3D 视图">
        <header class="wf-stage-head">
          <h3>星系 · 模式星云</h3>
          <div class="wf-stage-actions">
            <button type="button" class="wf-mini" @click="emit('switch-view', 'tower')">切换办公大楼</button>
            <button type="button" class="wf-mini" @click="wake">唤醒星云</button>
            <button type="button" class="wf-mini" :class="{ on: flowOn }" @click="toggleFlow">请求流</button>
            <button type="button" class="wf-mini" aria-label="缩小视图" title="缩小视图" @click="zoomOut">−</button>
            <button type="button" class="wf-mini" aria-label="放大视图" title="放大视图" @click="zoomIn">＋</button>
            <button type="button" class="wf-mini" @click="resetView">复位视角</button>
          </div>
        </header>
        <div ref="hostRef" class="wf-canvas-host">
          <div v-if="fallback" class="wf-fallback" role="status">
            <p>当前环境不支持 3D 渲染，已切换为模式列表</p>
            <div class="wf-fallback-grid">
              <button v-for="m in modes" :key="m.key" type="button" @click="openMode(m.key)">
                <i :style="{ background: accentOf(m.key) }"></i>{{ m.short }}
                <small>{{ m.route }}</small>
              </button>
            </div>
          </div>
        </div>
        <footer v-if="hoverMode" class="wf-hover-bar" aria-live="polite">
          <b>{{ hoverMode.label }}</b> · {{ hoverMode.route }} · {{ hoverMode.desc }}
          <span v-if="hoverActive.length">正在执行 {{ hoverActive.length }} 项：{{ hoverActive.map((r) => `${r.agent ? `${r.agent}：` : ''}${r.title}（${STATUS[r.status]}）`).join(' / ') }}</span>
          <span v-else>暂无任务 · 静止待命中</span>
        </footer>
      </section>

      <aside v-if="!mobile" class="wf-command" aria-label="请求流">
        <div class="wf-filter">
          <button
            v-for="f in filters"
            :key="f.key"
            type="button"
            :class="{ on: filter === f.key }"
            @click="filter = f.key"
          >{{ f.label }}</button>
        </div>
        <div class="wf-req-list">
          <div v-if="!filteredRequests.length" class="wf-empty">
            暂无{{ filter === 'all' ? '' : STATUS[filter] }}请求；发起任务后按模式分派。
          </div>
          <button
            v-for="r in filteredRequests"
            :key="r.id || r.title"
            type="button"
            class="wf-req"
            @click="emit('open-route', modeOf(r.mode)?.route || '')"
          >
            <div class="wf-req-t"><b>{{ r.title }}</b><span class="wf-rs" :class="r.status">{{ STATUS[r.status] }}</span></div>
            <div class="wf-req-m"><em>{{ modeOf(r.mode)?.short || r.mode }}</em><span>{{ modeOf(r.mode)?.route }}</span></div>
          </button>
        </div>
        <div class="wf-dispatch">
          <textarea v-model="dispatchText" rows="2" placeholder="发起新请求，自动匹配模式…" aria-label="发起新请求"></textarea>
          <button type="button" class="wf-primary" :disabled="!dispatchText.trim()" @click="submitDispatch">发起请求</button>
        </div>
      </aside>
    </div>

    <div v-if="mobile" class="wf-mobile-bottom">
      <div class="wf-chips">
        <button v-for="m in modes" :key="m.key" type="button" @click="openMode(m.key)">
          <i :style="{ background: accentOf(m.key) }"></i>{{ m.short }}
        </button>
      </div>
      <div class="wf-req-list">
        <div v-if="!requests.length" class="wf-empty">暂无请求；点星体或模式发任务。</div>
        <button
          v-for="r in requests.slice(0, 8)"
          :key="r.id || r.title"
          type="button"
          class="wf-req"
          @click="emit('open-route', modeOf(r.mode)?.route || '')"
        >
          <div class="wf-req-t"><b>{{ r.title }}</b><span class="wf-rs" :class="r.status">{{ STATUS[r.status] }}</span></div>
          <div class="wf-req-m"><em>{{ modeOf(r.mode)?.short || r.mode }}</em><span>{{ modeOf(r.mode)?.route }}</span></div>
        </button>
      </div>
    </div>

    <div v-if="selected" class="wf-overlay" @click.self="selected = ''">
      <div class="wf-modal" role="dialog" aria-modal="true" :aria-label="selectedMode?.label">
        <header>
          <b>{{ selectedMode?.label }} · {{ selectedMode?.short }}</b>
          <button type="button" aria-label="关闭" @click="selected = ''">✕</button>
        </header>
        <p class="wf-modal-desc">{{ selectedMode?.desc }} · 真实路由 <code>{{ selectedMode?.route }}</code></p>
        <div class="wf-modal-title">最近任务</div>
        <div v-if="!selectedRecent.length" class="wf-empty">该模式暂无最近任务</div>
        <div v-for="r in selectedRecent" :key="r.id || r.title" class="wf-modal-row" @click="emit('open-route', selectedMode?.route || '')">
          <span>{{ r.agent ? `${r.agent}：` : '' }}{{ r.title }}</span><span class="wf-rs" :class="r.status">{{ STATUS[r.status] }}</span>
        </div>
        <textarea v-model="modalTask" rows="2" placeholder="给该模式派个活…" aria-label="给该模式派活"></textarea>
        <div class="wf-modal-actions">
          <button type="button" class="wf-primary" @click="sendAndGo">发送任务并进入</button>
          <button type="button" @click="emit('open-route', selectedMode?.route || '')">直接进入</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getWorkforceModes, modeAccentColor, WORKFORCE_ZONES, type WorkforceModeMeta } from '../../utils/workforce-modes';
import { createWorkforceNebulaScene, type WorkforceNebulaController, type WorkforceRequestLike } from '../../utils/workforce-nebula-scene';
import { useSettingsStore } from '../../stores/settings';

const props = defineProps<{
  requests?: WorkforceRequestLike[];
  mobile?: boolean;
}>();

const emit = defineEmits<{
  'select-mode': [key: string];
  'open-route': [route: string];
  'send-task': [payload: { mode: string; title: string; route: string }];
  'switch-view': [view: 'tower' | 'nebula'];
}>();

const STATUS = { run: '执行中', wait: '待确认', queue: '排队中', done: '已完成' } as const;
const filters = [
  { key: 'all', label: '全部' },
  { key: 'run', label: '执行中' },
  { key: 'wait', label: '待确认' },
  { key: 'queue', label: '排队中' },
  { key: 'done', label: '已完成' },
] as const;

const settingsStore = useSettingsStore();
/** 星系明暗跟随全局主题按钮（亮色主题=较亮的暮蓝星场，暗色=深空） */
const isDarkTheme = computed(() => settingsStore.settings.darkMode);
const requests = computed(() => props.requests || []);
const modes = computed(() => getWorkforceModes(Boolean(props.mobile)));
const zones = [
  { tier: 1 as const, ...WORKFORCE_ZONES[1] },
  { tier: 2 as const, ...WORKFORCE_ZONES[2] },
  { tier: 3 as const, ...WORKFORCE_ZONES[3] },
];
const runningCount = computed(() => requests.value.filter((r) => r.status === 'run').length);
const waitingCount = computed(() => requests.value.filter((r) => r.status === 'wait').length);
const filter = ref<'all' | 'run' | 'wait' | 'queue' | 'done'>('all');
const filteredRequests = computed(() =>
  filter.value === 'all' ? requests.value : requests.value.filter((r) => r.status === filter.value));
const dispatchText = ref('');
const modalTask = ref('');
const selected = ref('');
const hoverKey = ref('');
const fallback = ref(false);
const flowOn = ref(true);
const hostRef = ref<HTMLElement | null>(null);
let controller: WorkforceNebulaController | null = null;

const selectedMode = computed(() => modeOf(selected.value));
const hoverMode = computed(() => modeOf(hoverKey.value));
const selectedRecent = computed(() => sortActiveFirst(modeRequests(selected.value)).slice(0, 4));
const hoverActive = computed(() => modeRequests(hoverKey.value).filter((r) => r.status !== 'done').slice(0, 3));
const activitySignature = computed(() => requests.value.map((r) => `${r.id || r.title}:${r.mode}:${r.status}`).join('|'));
function sortActiveFirst(list: WorkforceRequestLike[]): WorkforceRequestLike[] {
  return [...list.filter((r) => r.status !== 'done'), ...list.filter((r) => r.status === 'done')];
}

function modeOf(key: string): WorkforceModeMeta | undefined {
  return modes.value.find((m) => m.key === key);
}
function modeRequests(key: string): WorkforceRequestLike[] {
  return requests.value.filter((r) => r.mode === key);
}
function activeCount(key: string): number {
  return modeRequests(key).filter((r) => r.status !== 'done').length;
}
function accentOf(key: string): string {
  const idx = modes.value.findIndex((m) => m.key === key);
  return modeAccentColor(idx < 0 ? 0 : idx);
}
function openMode(key: string) {
  selected.value = key;
  modalTask.value = '';
  emit('select-mode', key);
}
function sendAndGo() {
  const m = selectedMode.value;
  if (!m) return;
  const title = modalTask.value.trim();
  if (title) emit('send-task', { mode: m.key, title, route: m.route });
  emit('open-route', m.route);
  selected.value = '';
}
function submitDispatch() {
  const text = dispatchText.value.trim();
  if (!text) return;
  const mode = modes.value.find((m) => text.includes(m.short) || text.includes(m.label.replace(/模式|工作室|工作台/g, '')))
    || modes.value[0];
  emit('send-task', { mode: mode.key, title: text, route: mode.route });
  dispatchText.value = '';
}
function wake() { controller?.wake(); }
function toggleFlow() { flowOn.value = !flowOn.value; controller?.setFlow(flowOn.value); }
function resetView() { controller?.resetView(); }
function zoomIn() { controller?.zoomBy(0.82); }
function zoomOut() { controller?.zoomBy(1.22); }

function mountScene() {
  const host = hostRef.value;
  if (!host) return;
  controller?.dispose();
  controller = null;
  try {
    controller = createWorkforceNebulaScene(host, {
      modes: modes.value,
      requests: requests.value,
      onSelectMode: openMode,
      onHoverMode: (key) => { hoverKey.value = key || ''; },
    });
    controller.setLight(!isDarkTheme.value);
    fallback.value = false;
  } catch {
    fallback.value = true;
  }
}

onMounted(mountScene);
onBeforeUnmount(() => { controller?.dispose(); controller = null; });
watch(() => props.mobile, () => requestAnimationFrame(mountScene));
watch(isDarkTheme, (dark) => { controller?.setLight(!dark); });
// 只在活动状态真正变化（任务新增/开始/结束/待确认）时重建星云，避免消息流更新导致视角反复重置
watch(activitySignature, () => requestAnimationFrame(mountScene));
</script>

<style scoped>
.wf-nebula{--gold:#f0c47a;--muted:#8c9cb5;--line:rgba(140,175,220,.16);--bg:#0a1120;--card:rgba(13,22,38,.86);
  display:flex;flex-direction:column;height:100%;min-height:360px;background:var(--bg);color:#e6eefb;font-size:12px}
.wf-nebula-main{display:flex;flex:1;min-height:0}
.wf-rail{width:196px;flex:none;border-right:1px solid var(--line);overflow-y:auto;padding:10px}
.wf-rail-head{display:flex;align-items:center;gap:6px;font-size:13px;margin-bottom:8px}
.wf-gold{color:var(--gold);margin-left:auto;font-size:10px}
.wf-nums{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-bottom:8px}
.wf-nums div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 4px;text-align:center}
.wf-nums b{display:block;font-size:14px}.wf-nums span{color:var(--muted);font-size:9.5px}
.wf-zone-title{font-size:9.5px;font-weight:700;color:var(--muted);padding:7px 4px 3px;letter-spacing:.4px}
.wf-mode-row{display:flex;align-items:center;gap:6px;width:100%;border:0;background:transparent;color:#dfe8f7;
  padding:5px 6px;border-radius:7px;cursor:pointer;text-align:left;font-size:11px;white-space:nowrap}
.wf-mode-row:hover,.wf-mode-row.on{background:rgba(90,140,210,.16)}
.wf-mode-row i{width:7px;height:7px;border-radius:50%;flex:none}
.wf-short{overflow:hidden;text-overflow:ellipsis}
.wf-count{margin-left:auto;font-size:10px;color:var(--muted)}
.wf-count.wait{color:var(--gold);font-weight:700}
.wf-stage{flex:1;min-width:0;display:flex;flex-direction:column;position:relative;background:#050812}
.wf-stage-head{display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.wf-stage-head h3{margin:0;font-size:13px;white-space:nowrap}
.wf-stage-head span{color:var(--muted);font-size:10.5px;white-space:nowrap}
.wf-stage-actions{margin-left:auto;display:flex;gap:6px;flex-wrap:nowrap}
.wf-mini{border:1px solid var(--line);background:var(--card);color:#e6eefb;border-radius:7px;padding:4px 9px;
  font-size:10.5px;font-weight:650;cursor:pointer;white-space:nowrap;flex:none}
.wf-mini.on{border-color:rgba(240,196,122,.55);color:var(--gold)}
.wf-canvas-host{position:relative;flex:1;min-height:0;overflow:hidden}
.wf-hover-bar{position:absolute;left:10px;right:10px;bottom:10px;background:rgba(10,17,30,.9);
  border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:10.5px;pointer-events:none}
.wf-hover-bar span{display:block;color:var(--muted);margin-top:2px}
.wf-command{width:280px;flex:none;border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0}
.wf-filter{display:flex;gap:4px;padding:8px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.wf-filter button{border:1px solid var(--line);background:transparent;color:var(--muted);border-radius:6px;
  padding:3px 7px;font-size:10px;cursor:pointer;white-space:nowrap}
.wf-filter button.on{background:rgba(90,140,210,.2);color:#e6eefb;border-color:rgba(140,175,220,.4)}
.wf-req-list{flex:1;overflow-y:auto;padding:6px 8px}
.wf-req{display:block;width:100%;text-align:left;border:1px solid transparent;background:var(--card);
  border-radius:8px;padding:7px 8px;margin-bottom:6px;color:#e6eefb;cursor:pointer}
.wf-req:hover{border-color:rgba(140,175,220,.4)}
.wf-req-t{display:flex;align-items:center;gap:6px}.wf-req-t b{flex:1;min-width:0;font-size:11px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wf-rs{font-size:9.5px;padding:1px 5px;border-radius:5px;white-space:nowrap;flex:none}
.wf-rs.run{background:rgba(61,208,144,.16);color:#66e0a8}
.wf-rs.wait{background:rgba(240,168,58,.18);color:#f0b45c}
.wf-rs.queue{background:rgba(91,156,246,.16);color:#8dc0ff}
.wf-rs.done{background:rgba(140,155,181,.16);color:#a9b7cd}
.wf-req-m{display:flex;gap:6px;color:var(--muted);font-size:9.5px;margin-top:3px}
.wf-req-m em{font-style:normal;color:var(--gold)}
.wf-dispatch{border-top:1px solid var(--line);padding:8px}
.wf-dispatch textarea,.wf-modal textarea{width:100%;box-sizing:border-box;resize:vertical;border-radius:8px;
  border:1px solid var(--line);background:#0d1728;color:#e6eefb;padding:7px 8px;font:inherit;font-size:11px}
.wf-primary{width:100%;margin-top:6px;border:0;border-radius:8px;background:#3f7ee0;color:#fff;
  padding:7px 10px;font-size:11.5px;font-weight:650;cursor:pointer}
.wf-primary:disabled{opacity:.45;cursor:default}
.wf-empty{padding:14px 6px;color:var(--muted);font-size:11px;text-align:center}
.wf-fallback{padding:16px;height:100%;overflow-y:auto}
.wf-fallback p{color:var(--muted);font-size:11px;margin:0 0 10px}
.wf-fallback-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:7px}
.wf-fallback-grid button{display:flex;align-items:center;gap:6px;flex-wrap:wrap;border:1px solid var(--line);
  background:var(--card);color:#e6eefb;border-radius:8px;padding:8px;cursor:pointer;font-size:11px}
.wf-fallback-grid button i{width:7px;height:7px;border-radius:50%}
.wf-fallback-grid button small{width:100%;color:var(--muted);font-size:9.5px;text-align:left}
.wf-overlay{position:absolute;inset:0;background:rgba(4,8,16,.72);display:flex;align-items:center;justify-content:center;z-index:10;padding:16px}
.wf-modal{width:min(420px,100%);max-height:90%;overflow-y:auto;background:#101b2e;border:1px solid var(--line);
  border-radius:12px;padding:14px;box-shadow:0 16px 48px rgba(0,0,0,.55)}
.wf-modal header{display:flex;align-items:center;gap:8px;font-size:13px}
.wf-modal header button{margin-left:auto;border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:14px}
.wf-modal-desc{color:var(--muted);font-size:11px;margin:7px 0 10px}
.wf-modal-title{font-size:11px;font-weight:700;color:var(--gold);margin:6px 0}
.wf-modal-row{display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--card);border-radius:7px;margin-bottom:4px;cursor:pointer}
.wf-modal-row span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wf-modal-actions{display:flex;gap:8px;margin-top:10px}
.wf-modal-actions .wf-primary{margin-top:0;flex:1}
.wf-modal-actions button:last-child{border:1px solid var(--line);background:transparent;color:#e6eefb;
  border-radius:8px;padding:7px 12px;cursor:pointer;white-space:nowrap}
.wf-nebula.is-mobile .wf-nebula-main{flex-direction:column}
.wf-nebula.is-mobile .wf-stage{height:300px;flex:none}
.wf-nebula.is-mobile .wf-stage-head{flex-wrap:wrap;row-gap:6px}
.wf-nebula.is-mobile .wf-stage-actions{flex-wrap:wrap;justify-content:flex-end;gap:4px}
.wf-nebula.is-mobile .wf-mini{font-size:10.5px;padding:3px 6px}
.wf-nebula.is-mobile .wf-mobile-bottom{flex:1;overflow-y:auto;padding:10px}
.wf-chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.wf-chips button{display:flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--card);
  color:#e6eefb;border-radius:999px;padding:6px 10px;font-size:11px;cursor:pointer;white-space:nowrap}
.wf-chips button i{width:6px;height:6px;border-radius:50%}
@media(max-width:1150px){.wf-rail,.wf-command{display:none}}
@media(prefers-reduced-motion:reduce){.wf-mini,.wf-mode-row{transition:none}}

/* ===== 2027-01-02 主题统一：面板走应用语义 token，星场亮暗跟随顶栏全局主题按钮 ===== */
.wf-nebula{--gold:var(--color-primary);--muted:var(--color-text-secondary);--line:var(--color-border-light,var(--color-border));--bg:var(--color-bg);--card:var(--color-surface);
  background:var(--bg);color:var(--color-text)}
.wf-rail,.wf-command{border-color:var(--line)}
.wf-nums div,.wf-req,.wf-fallback-grid button,.wf-chips button{background:var(--card);border-color:var(--line);color:var(--color-text)}
.wf-mode-row{color:var(--color-text)}
.wf-mode-row:hover,.wf-mode-row.on{background:color-mix(in srgb,var(--color-primary) 10%,transparent)}
.wf-count.wait{color:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 85%,var(--color-text))}
.wf-stage{background:var(--bg)}
.wf-canvas-host{background:rgb(5,8,18)}
.wf-stage-head{border-color:var(--line)}
.wf-mini{background:var(--card);border-color:var(--line);color:var(--color-text)}
.wf-mini:hover,.wf-mini.on{border-color:var(--color-primary);color:var(--color-primary)}
.wf-hover-bar{background:rgba(10,17,30,.92);border-color:rgba(140,175,220,.2);color:rgb(230,238,251)}
.wf-hover-bar span{color:rgb(140,156,181)}
.wf-filter{border-color:var(--line)}
.wf-filter button{color:var(--muted);border-color:var(--line)}
.wf-filter button.on{background:color-mix(in srgb,var(--color-primary) 12%,transparent);color:var(--color-primary);border-color:color-mix(in srgb,var(--color-primary) 40%,transparent)}
.wf-req:hover{border-color:color-mix(in srgb,var(--color-primary) 42%,transparent)}
.wf-rs.run{background:color-mix(in srgb,var(--color-success,rgb(16,185,129)) 14%,transparent);color:color-mix(in srgb,var(--color-success,rgb(16,185,129)) 82%,var(--color-text))}
.wf-rs.wait{background:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 15%,transparent);color:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 85%,var(--color-text))}
.wf-rs.queue{background:color-mix(in srgb,var(--color-primary) 14%,transparent);color:var(--color-primary)}
.wf-rs.done{background:color-mix(in srgb,var(--color-text-secondary) 14%,transparent);color:var(--muted)}
.wf-dispatch{border-color:var(--line)}
.wf-dispatch textarea,.wf-modal textarea{background:var(--color-bg-secondary,var(--color-surface));border-color:var(--line);color:var(--color-text)}
.wf-primary{background:var(--color-primary);color:rgb(255,255,255)}
.wf-fallback p,.wf-empty,.wf-modal-desc{color:var(--muted)}
.wf-modal{background:var(--color-surface);border-color:var(--line);color:var(--color-text);box-shadow:0 16px 48px rgba(0,0,0,.35)}
.wf-modal header button{color:var(--muted)}
.wf-modal-row{background:var(--color-bg-secondary,var(--color-bg));color:var(--color-text)}
.wf-modal-actions button:last-child{border-color:var(--line);color:var(--color-text)}
.wf-chips button{color:var(--color-text)}
</style>
