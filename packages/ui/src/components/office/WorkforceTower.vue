<!--
  WorkforceTower.vue — 办公模式「大楼」视图（言智商务园区）

  建筑参考腾讯滨海大厦：错落双塔 + 三道暖金格栅玻璃连廊 + 切角幕墙 + 全息广场。
  每层按真实模式配置不同办公设施，复用项目自带二次元 VRM 角色（桌面端），
  移动端不打包 34MB VRM、自动降级轻量 Q 版；WebGL 不可用降级楼层列表。
-->
<template>
  <div class="wt-wrap" :class="{ 'is-mobile': mobile }">
    <div class="wt-main">
      <aside v-if="!mobile" class="wt-rail" aria-label="楼层与模式">
        <div class="wt-stats">
          <div><b>{{ workingCount }}</b><span>工作中</span></div>
          <div><b>{{ floors.length }}</b><span>楼层</span></div>
          <div><b>{{ waitCount }}</b><span>待确认</span></div>
        </div>
        <div class="wt-sec">楼层 · 模式 <span>点选派活</span></div>
        <button
          v-for="f in floors"
          :key="f.no"
          type="button"
          class="wt-floor"
          :class="{ on: selected === f.no, 'is-active': isFloorActive(f), 'is-waiting': isFloorWaiting(f) }"
          :title="`${f.name} · ${f.route}`"
          @click="openFloor(f.no)"
          @mouseenter="setHover(f)"
          @mouseleave="clearHover"
        >
          <span class="wt-no">{{ f.no }}<i class="wt-dot" :class="floorStatusClass(f)"></i></span>
          <span class="wt-meta"><b>{{ f.name }}</b><small>{{ f.desc }}</small></span>
          <span v-if="f.wait" class="wt-wait">{{ f.wait }} 件</span>
          <span v-else-if="f.running" class="wt-run">{{ f.running }} 运行</span>
        </button>
      </aside>

      <section class="wt-stage" aria-label="言智商务园区 3D 视图">
        <header class="wt-stage-head">
          <h3>言智商务园区</h3>
          <div class="wt-actions">
            <button type="button" class="wt-mini" @click="emit('switch-view', 'nebula')">切换星系办公</button>
            <button type="button" class="wt-mini" aria-label="缩小视图" title="缩小视图" @click="zoomOut">−</button>
            <button type="button" class="wt-mini" aria-label="放大视图" title="放大视图" @click="zoomIn">＋</button>
            <button type="button" class="wt-mini" @click="resetView">复位视角</button>
          </div>
        </header>
        <div ref="hostRef" class="wt-host">
          <div v-if="fallback" class="wt-fallback" role="status">
            <p>当前环境不支持 3D 渲染，已切换为楼层列表</p>
            <button v-for="f in floors" :key="f.no" type="button" @click="openFloor(f.no)">
              <b>{{ f.no }} · {{ f.name }}</b><small>{{ f.route }}</small>
            </button>
          </div>
        </div>
        <div ref="labelHostRef" class="wt-labels"></div>
        <div v-if="hoverFloor" class="wt-hover" aria-live="polite">
          <b>{{ hoverFloor.no }} · {{ hoverFloor.name }}</b> · {{ hoverFloor.route }}
          <template v-if="hoverFloor.tasks && hoverFloor.tasks.length">
            <span v-for="t in hoverFloor.tasks" :key="t.id" class="wt-hover-task" :class="t.status">
              <i></i>{{ t.agent }}：{{ t.title }}<em>{{ t.status === 'amber' ? '待确认' : '执行中' }}</em>
            </span>
          </template>
          <span v-else class="wt-hover-idle">{{ hoverFloor.agents.map((a) => a.name).join(' / ') }} · 摸鱼喝茶中，暂无任务</span>
        </div>
      </section>

      <aside v-if="!mobile" class="wt-command" aria-label="今日简报与审批">
        <div class="wt-brief"><b><i></i>今日简报 · 总管</b><p v-if="workingCount">{{ workingCount }} 个智能体工作中 · {{ waitCount }} 件待确认 · {{ activeFloorCount }} 层亮灯</p><p v-else>全楼待命中 · 员工摸鱼喝茶中，派个活就开工</p></div>
        <div class="wt-sec">待我确认</div>
        <div v-for="item in waitApprovals" :key="item.floor + item.agent" class="wt-approval">
          <b>{{ item.floor }} · 需要老板确认</b>
          <p>{{ item.task }}</p>
          <div class="wt-btns">
            <button type="button" class="yes" @click="decide('accepted', item)">接受</button>
            <button type="button" class="no" @click="decide('rejected', item)">拒绝</button>
          </div>
        </div>
        <div v-if="!waitApprovals.length" class="wt-empty">没有待确认事项，有需要审批的动作时会在这里提醒</div>
        <div class="wt-sec">派活</div>
        <textarea v-model="dispatchText" rows="2" placeholder="给大厦派个活，自动分派到对应楼层…" aria-label="给大厦派活"></textarea>
        <button type="button" class="wt-primary" :disabled="!dispatchText.trim()" @click="submitDispatch">派活</button>
      </aside>
    </div>

    <div v-if="mobile" class="wt-mobile-bottom">
      <div class="wt-chips">
        <button
          v-for="f in floors"
          :key="f.no"
          type="button"
          :class="{ 'is-active': isFloorActive(f), 'is-waiting': isFloorWaiting(f) }"
          @click="openFloor(f.no)"
        >
          <b>{{ f.no }}</b>{{ f.short }}
          <em v-if="f.wait">{{ f.wait }}</em>
          <em v-else-if="f.running" class="run">{{ f.running }}</em>
        </button>
      </div>
      <div class="wt-sec">待我确认</div>
      <div v-for="item in waitApprovals" :key="`${item.floor}-${item.agent}-${item.task}`" class="wt-approval">
        <b>{{ item.floor }} · 需要老板确认</b><p>{{ item.task }}</p>
        <div class="wt-btns">
          <button type="button" class="yes" @click="decide('accepted', item)">接受</button>
          <button type="button" class="no" @click="decide('rejected', item)">拒绝</button>
        </div>
      </div>
    </div>

    <div v-if="selectedFloor" class="wt-overlay" @click.self="closeFloor">
      <div class="wt-modal" role="dialog" aria-modal="true" :aria-label="selectedFloor.name">
        <header>
          <b>{{ selectedFloor.no }} · {{ selectedFloor.name }}</b>
          <button type="button" aria-label="关闭" @click="closeFloor">✕</button>
        </header>
        <p>对应模式：<code>{{ selectedFloor.route }}</code> · {{ selectedFloor.desc }}</p>
        <template v-if="selectedFloor.tasks && selectedFloor.tasks.length">
          <div v-for="t in selectedFloor.tasks" :key="t.id" class="wt-agent">
            <b>{{ t.agent }} · {{ statusLabel[t.status] }}</b><span>{{ t.title }}</span>
          </div>
        </template>
        <template v-else>
          <div v-for="a in selectedFloor.agents" :key="a.name" class="wt-agent is-idle">
            <b>{{ a.name }} · 摸鱼喝茶中</b><span>暂无任务，待命中</span>
          </div>
        </template>
        <textarea v-model="floorTask" rows="2" placeholder="给这一层派个活…" aria-label="给这一层派活"></textarea>
        <div class="wt-modal-actions">
          <button type="button" class="wt-primary" @click="sendAndGo">发送任务并进入</button>
          <button type="button" @click="emit('open-route', selectedFloor.route)">直接进入</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  createWorkforceTowerScene,
  type TowerFloor,
  type TowerSceneController,
} from '../../utils/workforce-tower-scene';
import { useSettingsStore } from '../../stores/settings';

const props = defineProps<{
  floors: TowerFloor[];
  mobile?: boolean;
}>();

const emit = defineEmits<{
  'open-route': [route: string];
  'send-task': [payload: { floor: string; agent: string; title: string; route: string }];
  'decide': [payload: { decision: 'accepted' | 'rejected'; floor: string; agent: string; task: string }];
  'switch-view': [view: 'tower' | 'nebula'];
}>();

const STATUS_LABEL = { green: '执行中', amber: '待确认', blue: '审查中', gray: '待命' };
const statusLabel = STATUS_LABEL;
const settingsStore = useSettingsStore();
/** 白天/黑夜统一跟随全局主题按钮（顶栏的日月切换），不再单独放内部切换按钮 */
const isDarkTheme = computed(() => settingsStore.settings.darkMode);
const hostRef = ref<HTMLElement | null>(null);
const labelHostRef = ref<HTMLElement | null>(null);
const selected = ref('');
const hoverFloor = ref<TowerFloor | null>(null);
const fallback = ref(false);
const dispatchText = ref('');
const floorTask = ref('');
let controller: TowerSceneController | null = null;

const selectedFloor = computed(() => props.floors.find((f) => f.no === selected.value) || null);
const workingCount = computed(() => props.floors.reduce((n, f) => (
  n + (typeof f.running === 'number' ? f.running : f.agents.filter((a) => a.status === 'green' || a.status === 'blue').length)
), 0));
const waitCount = computed(() => props.floors.reduce((n, f) => n + (typeof f.waiting === 'number' ? f.waiting : f.wait), 0));
const activeFloorCount = computed(() => props.floors.filter(isFloorActive).length);
const waitApprovals = computed(() => props.floors.flatMap((f) => {
  const tasks = (f.tasks || []).filter((t) => t.status === 'amber');
  if (tasks.length) return tasks.map((t) => ({ floor: f.no, agent: t.agent, task: t.title }));
  return f.agents.filter((a) => a.status === 'amber').map((a) => ({ floor: f.no, agent: a.name, task: a.task }));
}));
function floorStatusClass(f: TowerFloor): string {
  if (f.agents.some((a) => a.status === 'amber')) return 'amber';
  if (f.agents.some((a) => a.status === 'green')) return 'green';
  if (f.agents.some((a) => a.status === 'blue')) return 'blue';
  return 'gray';
}
function isFloorActive(f: TowerFloor): boolean {
  return typeof f.active === 'boolean' ? f.active : floorStatusClass(f) !== 'gray';
}
function isFloorWaiting(f: TowerFloor): boolean {
  return (f.wait || 0) > 0 || f.agents.some((a) => a.status === 'amber');
}

/** 左侧楼层列表 / 3D 标签 hover 时同步高亮楼体对应楼层 */
function setHover(f: TowerFloor | null) {
  hoverFloor.value = f;
  controller?.setHoverFloor(f?.no || null);
}
function clearHover() {
  hoverFloor.value = null;
  controller?.setHoverFloor(null);
}
function openFloor(no: string) {
  selected.value = no;
  floorTask.value = '';
  controller?.focusFloor(no);
}
function closeFloor() {
  selected.value = '';
  controller?.resetView();
}
function sendAndGo() {
  const f = selectedFloor.value;
  if (!f) return;
  const title = floorTask.value.trim();
  if (title) emit('send-task', { floor: f.no, agent: f.agents[0]?.name || '', title, route: f.route });
  emit('open-route', f.route);
  closeFloor();
}
function decide(decision: 'accepted' | 'rejected', item: { floor: string; agent: string; task: string }) {
  emit('decide', { decision, ...item });
}
function submitDispatch() {
  const text = dispatchText.value.trim();
  if (!text) return;
  const f = props.floors.find((x) => text.includes(x.name) || text.includes(x.short)) || props.floors[0];
  if (f) emit('send-task', { floor: f.no, agent: f.agents[0]?.name || '', title: text, route: f.route });
  dispatchText.value = '';
}
function resetView() { controller?.resetView(); }
function zoomIn() { controller?.zoomBy(0.82); }
function zoomOut() { controller?.zoomBy(1.22); }

function mountScene() {
  const host = hostRef.value, labelHost = labelHostRef.value;
  if (!host || !labelHost) return;
  controller?.dispose();
  controller = null;
  try {
    // 移动端 APK 裁剪 34MB VRM，自动降级轻量 Q 版人物；桌面/Web 加载项目自带二次元 VRM
    const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
    controller = createWorkforceTowerScene({
      host, labelHost, floors: props.floors,
      vrmBase: props.mobile ? '' : `${base}vrm/`,
      onSelectFloor: openFloor,
      onHoverFloor: (f) => { setHover(f); },
    });
    controller.setDay(!isDarkTheme.value);
    fallback.value = false;
  } catch {
    fallback.value = true;
  }
}
onMounted(mountScene);
onBeforeUnmount(() => { controller?.dispose(); controller = null; });
// 任务状态实时联动：只更新楼层灯条/员工姿态/标签，不重建场景，避免视角重置与闪烁
watch(() => props.floors, (next) => { controller?.setFloors(next); }, { deep: true });
watch(isDarkTheme, (dark) => { controller?.setDay(!dark); });
</script>

<style scoped>
.wt-wrap{--gold:#f0c47a;--muted:#8c9cb5;--line:rgba(140,175,220,.16);--bg:#081020;--card:rgba(13,22,38,.9);
  display:flex;flex-direction:column;height:100%;min-height:360px;background:var(--bg);color:#e6eefb;font-size:12px}
.wt-main{display:flex;flex:1;min-height:0}
.wt-rail{width:206px;flex:none;border-right:1px solid var(--line);overflow-y:auto;padding:10px}
.wt-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-bottom:10px}
.wt-stats div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:7px 4px;text-align:center}
.wt-stats b{display:block;font-size:15px}.wt-stats span{font-size:9.5px;color:var(--muted)}
.wt-sec{font-size:10px;font-weight:750;color:var(--muted);padding:6px 4px;display:flex;gap:6px}
.wt-sec span{margin-left:auto;color:var(--gold)}
.wt-floor{display:flex;align-items:center;gap:7px;width:100%;border:1px solid transparent;background:transparent;
  color:#e6eefb;border-radius:8px;padding:7px 6px;cursor:pointer;text-align:left;font-size:11.5px;white-space:nowrap}
.wt-floor:hover,.wt-floor.on{background:var(--card);border-color:var(--line)}
.wt-no{font-size:10px;font-weight:800;color:var(--gold);width:38px;flex:none;display:flex;align-items:center;gap:4px}
.wt-dot{width:6px;height:6px;border-radius:50%;background:rgb(85,99,122);flex:none}
.wt-dot.green{background:rgb(92,230,170);box-shadow:0 0 6px rgba(92,230,170,.75)}
.wt-dot.amber{background:rgb(246,183,92);box-shadow:0 0 6px rgba(246,183,92,.8)}
.wt-dot.blue{background:rgb(108,200,255)}
.wt-floor.is-active .wt-meta b{color:rgba(244,249,255,1)}
.wt-floor.is-waiting .wt-meta b{color:rgba(255,215,154,1)}
.wt-run{background:rgba(92,230,170,.18);color:rgb(125,255,200);font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px;flex:none}
.wt-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.wt-meta b{overflow:hidden;text-overflow:ellipsis}.wt-meta small{font-size:9.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}
.wt-wait{background:#f6b75c;color:#1a2030;font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px;flex:none}
.wt-stage{flex:1;min-width:0;position:relative;background:#060c1a;overflow:hidden}
.wt-stage-head{position:absolute;left:12px;right:12px;top:10px;z-index:5;display:flex;align-items:center;gap:8px;flex-wrap:nowrap}
.wt-stage-head h3{margin:0;font-size:12.5px;white-space:nowrap;background:rgba(10,20,35,.55);padding:2px 6px;border-radius:6px}
.wt-actions{margin-left:auto;display:flex;gap:6px;flex:none}
.wt-mini{border:1px solid var(--line);background:var(--card);color:#e6eefb;border-radius:7px;padding:4px 9px;
  font-size:10.5px;font-weight:650;cursor:pointer;white-space:nowrap;flex:none}
.wt-mini.on,.wt-mini:hover{border-color:var(--gold);color:var(--gold)}
.wt-host{position:absolute;inset:0}
.wt-labels{position:absolute;inset:0;pointer-events:none;z-index:4}
.wt-labels :deep(.yz-tower-floor-label){position:absolute;display:flex;align-items:center;gap:4px;transform:translate(-100%,-50%);
  border:1px solid rgba(240,196,122,.32);background:rgba(8,16,30,.82);color:#e6eefb;border-radius:6px;
  padding:3px 6px;font-size:10px;cursor:pointer;pointer-events:auto;white-space:nowrap;transition:border-color .15s,background .15s,opacity .15s}
.wt-labels :deep(.yz-tower-floor-label::after){content:'';position:absolute;left:100%;top:50%;width:10px;height:1px;
  background:linear-gradient(90deg,rgba(240,196,122,.55),rgba(240,196,122,0));pointer-events:none}
.wt-labels :deep(.yz-tower-floor-label.is-hover){opacity:1!important;border-color:var(--gold);background:rgba(10,22,38,.95);
  box-shadow:0 0 0 2px rgba(240,196,122,.16)}
.wt-labels :deep(.yz-tower-floor-label i){font-style:normal;color:var(--gold);font-weight:800}
.wt-labels :deep(.yz-tower-floor-label em){font-style:normal;background:rgb(246,183,92);color:rgb(26,32,48);font-size:9px;font-weight:800;border-radius:6px;padding:0 4px;margin-left:1px}
.wt-labels :deep(.yz-tower-floor-label[data-status="green"]){border-color:rgba(92,230,170,.55)}
.wt-labels :deep(.yz-tower-floor-label[data-status="amber"]){border-color:rgba(246,183,92,.7)}
.wt-labels :deep(.yz-tower-floor-label[data-status="gray"]){opacity:.6}
.wt-hover{position:absolute;left:10px;right:10px;bottom:10px;background:rgba(10,17,30,.9);border:1px solid var(--line);
  border-radius:8px;padding:6px 10px;font-size:10.5px;pointer-events:none;z-index:5}
.wt-hover-task{display:flex;align-items:center;gap:6px;color:rgb(219,232,248);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wt-hover-task i{width:6px;height:6px;border-radius:50%;background:rgb(92,230,170);flex:none}
.wt-hover-task.amber i{background:rgb(246,183,92)}
.wt-hover-task em{font-style:normal;margin-left:auto;color:var(--gold);font-size:9.5px;flex:none}
.wt-hover-idle{display:block;color:var(--muted);margin-top:2px}
.wt-command{width:288px;flex:none;border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0;overflow-y:auto;padding:8px 10px}
.wt-brief{border:1px solid var(--line);background:var(--card);border-radius:10px;padding:9px 10px;margin-bottom:8px}
.wt-brief b{font-size:12px;display:flex;align-items:center;gap:6px}
.wt-brief b i{width:6px;height:6px;border-radius:50%;background:#3dd090;display:inline-block}
.wt-brief p{margin:4px 0 0;font-size:10.5px;color:var(--muted)}
.wt-approval{border:1px solid rgba(246,183,92,.35);background:rgba(246,183,92,.08);border-radius:10px;padding:9px 10px;margin-bottom:7px}
.wt-approval b{font-size:11.5px;color:#f6b75c;display:block}
.wt-approval p{margin:4px 0 7px;font-size:10.5px;color:var(--muted)}
.wt-btns{display:flex;gap:6px}
.wt-btns button{border:0;border-radius:6px;padding:5px 10px;font-size:10.5px;font-weight:700;cursor:pointer;white-space:nowrap}
.wt-btns .yes{background:#3dd090;color:#072218}.wt-btns .no{background:rgba(255,255,255,.12);color:#e6eefb}
.wt-command textarea,.wt-modal textarea{width:100%;box-sizing:border-box;resize:vertical;border-radius:8px;
  border:1px solid var(--line);background:#0d1728;color:#e6eefb;padding:7px 8px;font:inherit;font-size:11px}
.wt-primary{width:100%;margin-top:6px;border:0;border-radius:8px;background:#3f7ee0;color:#fff;
  padding:7px 10px;font-size:11.5px;font-weight:650;cursor:pointer}
.wt-primary:disabled{opacity:.45;cursor:default}
.wt-empty{color:var(--muted);font-size:11px;padding:8px 4px}
.wt-fallback{padding:16px;height:100%;overflow-y:auto}
.wt-fallback p{color:var(--muted);font-size:11px;margin:0 0 10px}
.wt-fallback button{display:flex;flex-direction:column;width:100%;text-align:left;border:1px solid var(--line);
  background:var(--card);color:#e6eefb;border-radius:8px;padding:8px;margin-bottom:6px;cursor:pointer}
.wt-fallback button small{color:var(--muted);font-size:10px}
.wt-overlay{position:absolute;inset:0;background:rgba(4,8,16,.72);display:flex;align-items:center;justify-content:center;z-index:10;padding:16px}
.wt-modal{width:min(420px,100%);max-height:90%;overflow-y:auto;background:#101b2e;border:1px solid var(--line);
  border-radius:12px;padding:14px;box-shadow:0 16px 48px rgba(0,0,0,.55)}
.wt-modal header{display:flex;align-items:center;gap:8px;font-size:13px}
.wt-modal header button{margin-left:auto;border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:14px}
.wt-modal p{color:var(--muted);font-size:11px;margin:7px 0 10px}
.wt-agent{border:1px solid var(--line);background:var(--card);border-radius:8px;padding:7px 9px;margin-bottom:5px}
.wt-agent b{font-size:11.5px}.wt-agent span{display:block;font-size:10px;color:var(--muted);margin-top:2px}
.wt-modal-actions{display:flex;gap:8px;margin-top:10px}
.wt-modal-actions .wt-primary{margin-top:0;flex:1}
.wt-modal-actions button:last-child{border:1px solid var(--line);background:transparent;color:#e6eefb;
  border-radius:8px;padding:7px 12px;cursor:pointer;white-space:nowrap}
.wt-wrap.is-mobile .wt-main{flex-direction:column}
.wt-wrap.is-mobile .wt-stage{height:340px;flex:none}
.wt-wrap.is-mobile .wt-stage-head{flex-wrap:wrap;row-gap:6px}
.wt-wrap.is-mobile .wt-actions{flex-wrap:wrap;justify-content:flex-end;gap:4px}
.wt-wrap.is-mobile .wt-mini{font-size:10.5px;padding:3px 6px}
.wt-wrap.is-mobile .wt-mobile-bottom{flex:1;overflow-y:auto;padding:10px}
.wt-chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.wt-chips button{display:flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--card);
  color:#e6eefb;border-radius:999px;padding:6px 10px;font-size:11px;cursor:pointer;white-space:nowrap}
.wt-chips button b{color:var(--gold)}
.wt-chips button em{font-style:normal;background:#f6b75c;color:#1a2030;border-radius:8px;padding:0 4px;font-size:9px}
.wt-chips button em.run{background:rgba(92,230,170,.85);color:rgb(7,34,24)}
.wt-chips button.is-active{border-color:rgba(92,230,170,.5)}
.wt-chips button.is-waiting{border-color:rgba(246,183,92,.65)}
.wt-agent.is-idle{opacity:.72}
@media(max-width:1150px){.wt-rail,.wt-command{display:none}}
@media(prefers-reduced-motion:reduce){.wt-mini,.wt-floor{transition:none}}

/* ===== 2027-01-02 主题统一：面板走应用语义 token，白天/黑夜跟随顶栏全局主题按钮 ===== */
.wt-wrap{--gold:var(--color-primary);--muted:var(--color-text-secondary);--line:var(--color-border-light,var(--color-border));--bg:var(--color-bg);--card:var(--color-surface);
  background:var(--bg);color:var(--color-text)}
.wt-stats div,.wt-brief,.wt-agent,.wt-fallback button{background:var(--card);border-color:var(--line);color:var(--color-text)}
.wt-floor{color:var(--color-text)}
.wt-floor:hover{background:var(--color-surface-hover,var(--color-bg-secondary));border-color:var(--line)}
.wt-floor.on{background:color-mix(in srgb,var(--color-primary) 10%,transparent);border-color:color-mix(in srgb,var(--color-primary) 38%,transparent)}
.wt-floor.is-active .wt-meta b{color:var(--color-text)}
.wt-floor.is-waiting .wt-meta b{color:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 85%,var(--color-text))}
.wt-run{background:color-mix(in srgb,var(--color-success,rgb(16,185,129)) 14%,transparent);color:color-mix(in srgb,var(--color-success,rgb(16,185,129)) 82%,var(--color-text))}
.wt-wait{background:var(--color-warning,rgb(246,183,92));color:rgb(26,32,48)}
.wt-stage{background:var(--color-bg)}
.wt-stage-head h3{background:rgba(10,20,35,.62);color:rgb(230,238,251)}
.wt-mini{background:var(--card);border-color:var(--line);color:var(--color-text)}
.wt-mini:hover{border-color:var(--color-primary);color:var(--color-primary)}
.wt-labels :deep(.yz-tower-floor-label){border-color:color-mix(in srgb,var(--color-primary) 40%,transparent);background:rgba(8,16,30,.86);color:rgb(230,238,251)}
.wt-labels :deep(.yz-tower-floor-label::after){background:linear-gradient(90deg,color-mix(in srgb,var(--color-primary) 60%,transparent),transparent)}
.wt-labels :deep(.yz-tower-floor-label.is-hover){border-color:var(--color-primary);background:rgba(8,16,30,.96);box-shadow:0 0 0 2px color-mix(in srgb,var(--color-primary) 18%,transparent)}
.wt-labels :deep(.yz-tower-floor-label i){color:var(--color-primary)}
.wt-hover{background:rgba(10,17,30,.92);border-color:rgba(140,175,220,.2);color:rgb(230,238,251)}
.wt-hover-task{color:rgb(219,232,248)}
.wt-hover-idle{color:rgb(140,156,181)}
.wt-brief b i{background:var(--color-success,rgb(16,185,129))}
.wt-brief p,.wt-approval p,.wt-agent span,.wt-modal-desc,.wt-modal p,.wt-fallback p,.wt-empty{color:var(--muted)}
.wt-approval{border-color:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 38%,transparent);background:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 10%,transparent)}
.wt-approval b{color:color-mix(in srgb,var(--color-warning,rgb(217,119,6)) 88%,var(--color-text))}
.wt-btns .yes{background:var(--color-success,rgb(16,185,129));color:rgb(7,34,24)}
.wt-btns .no{background:var(--color-surface-hover,rgba(127,127,127,.14));color:var(--color-text)}
.wt-command textarea,.wt-modal textarea{background:var(--color-bg-secondary,var(--color-surface));border-color:var(--line);color:var(--color-text)}
.wt-primary{background:var(--color-primary);color:rgb(255,255,255)}
.wt-modal{background:var(--color-surface);border-color:var(--line);color:var(--color-text)}
.wt-modal header button{color:var(--muted)}
.wt-modal-actions button:last-child{border-color:var(--line);color:var(--color-text)}
.wt-chips button{background:var(--card);border-color:var(--line);color:var(--color-text)}
.wt-chips button em{background:var(--color-warning,rgb(246,183,92));color:rgb(26,32,48)}
</style>
