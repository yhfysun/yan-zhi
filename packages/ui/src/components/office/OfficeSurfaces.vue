<!--
  OfficeSurfaces.vue — 办公模式内新增视图（对话 / 动态 / 星系 / 点子 / 资料库）

  与 OfficeWorkbench 现有的「任务台 / 文件编辑」并列，原功能零丢失。
  所有数据来自真实会话、审计时间线与工作区文件；无数据时显示空态，不造假请求与假进度。
-->
<template>
  <div class="os-view" :class="{ 'is-mobile': mobile }">
    <!-- 对话：真实会话列表，进入工作形态即 /chat -->
    <section v-if="surface === 'chat'" class="os-panel">
      <PageHeader title="对话" :subtitle="`办公模式真实会话 · 共 ${tasks.length} 条`">
        <template #actions>
          <button type="button" class="os-btn primary" @click="emit('go-work')">进入工作形态</button>
        </template>
      </PageHeader>
      <div class="os-list">
        <div v-if="!tasks.length" class="os-empty">暂无办公会话，点「进入工作形态」开始对话</div>
        <button v-for="t in tasks.slice(0, 40)" :key="t.id" type="button" class="os-row" @click="emit('open-task', t.id)">
          <span class="os-dot" :class="{ run: runningIds.has(t.id), wait: waitingIds.has(t.id) }"></span>
          <span class="os-row-main"><b>{{ t.title || '未命名任务' }}</b><small>{{ t.updatedAt || t.createdAt || '' }}</small></span>
          <!-- 统一四态状态徽标（批次 4）：执行中→running、待处理→needs-input、其余（最近/静止）→idle -->
          <StatusPill :status="runningIds.has(t.id) ? 'running' : waitingIds.has(t.id) ? 'needs-input' : 'idle'" />
        </button>
      </div>
    </section>

    <!-- 动态：真实审计时间线 -->
    <section v-else-if="surface === 'activity'" class="os-panel">
      <PageHeader title="动态" subtitle="审计时间线">
        <template #actions>
          <div class="os-filters">
            <button v-for="c in categories" :key="c.key" type="button" :class="{ on: category === c.key }" @click="setCategory(c.key)">{{ c.label }}</button>
          </div>
        </template>
      </PageHeader>
      <div class="os-list">
        <div v-if="loading" class="os-empty">加载审计事件…</div>
        <div v-else-if="!events.length" class="os-empty">还没有审计事件，执行操作后会记录在这里</div>
        <div v-for="(e, i) in events" :key="e.id || i" class="os-row static">
          <span class="os-dot" :class="e.level === 'error' ? 'wait' : 'run'"></span>
          <span class="os-row-main"><b>{{ e.title || e.summary || e.action || e.category || '审计事件' }}</b><small>{{ e.detail || e.reason || '' }}</small></span>
          <span class="os-time">{{ formatTime(e.createdAt || e.ts) }}</span>
        </div>
      </div>
    </section>

    <!-- 大楼：不对称三体塔群 3D，每层对应真实模式与办公设施 -->
    <section v-else-if="surface === 'tower'" class="os-panel os-tower">
      <WorkforceTower
        :floors="towerFloors"
        :mobile="mobile"
        @send-task="onTowerSendTask"
        @decide="onTowerDecide"
        @open-route="onOpenRoute"
        @switch-view="(v) => emit('switch-view', v)"
      />
    </section>

    <!-- 星系：22 模式星云 3D（碰撞/反弹/hover 最近任务/单击派活），与大楼可一键切换 -->
    <section v-else-if="surface === 'nebula'" class="os-panel os-nebula">
      <WorkforceNebula
        :mobile="mobile"
        :requests="nebulaRequests"
        @send-task="onNebulaSendTask"
        @open-route="onOpenRoute"
        @switch-view="(v) => emit('switch-view', v)"
      />
    </section>

    <!-- 点子：基于真实待处理/运行中任务的依据式建议 -->
    <section v-else-if="surface === 'ideas'" class="os-panel">
      <PageHeader title="点子" subtitle="依据当前任务生成 · 采纳即派活" />
      <div class="os-list">
        <div v-if="!ideas.length" class="os-empty">暂无可执行建议；先创建或运行一个任务</div>
        <div v-for="idea in ideas" :key="idea.id" class="os-idea">
          <div class="os-idea-head"><b>{{ idea.title }}</b><span>{{ idea.basis }}</span></div>
          <p>{{ idea.reason }}</p>
          <button type="button" class="os-btn primary" @click="emit('send-task', idea.prompt)">采纳并派活</button>
        </div>
      </div>
    </section>

    <!-- 资料库：工作区文件 + Artifacts 直达 -->
    <section v-else class="os-panel">
      <PageHeader title="资料库" subtitle="工作区文件与 Artifacts">
        <template #actions>
          <button type="button" class="os-btn" @click="onOpenRoute('/library')">打开资料库</button>
        </template>
      </PageHeader>
      <div class="os-list">
        <div v-if="!files.length" class="os-empty">工作区还没有文件，先在「任务台」选择工作目录</div>
        <button v-for="f in files" :key="f" type="button" class="os-row" @click="emit('open-file', f)">
          <span class="os-dot"></span>
          <span class="os-row-main"><b>{{ f.split(/[\\/]/).pop() }}</b><small>{{ f }}</small></span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../../api/client';
import { ALL_WORKFORCE_MODES, MOBILE_WORKFORCE_MODE_SET } from '../../utils/workforce-modes';
import WorkforceTower from './WorkforceTower.vue';
import WorkforceNebula from './WorkforceNebula.vue';
import PageHeader from '../common/PageHeader.vue';
import StatusPill from '../common/StatusPill.vue';
import type { TowerFloor } from '../../utils/workforce-tower-scene';

export interface OfficeTaskLike {
  id: string;
  title?: string;
  mode?: string;
  updatedAt?: number;
  createdAt?: number;
}

const props = defineProps<{
  surface: string;
  tasks: OfficeTaskLike[];
  runningIds: Set<string>;
  waitingIds: Set<string>;
  mobile?: boolean;
  files?: string[];
}>();

const emit = defineEmits<{
  'go-work': [];
  'open-task': [id: string];
  'open-file': [path: string];
  'send-task': [title: string];
  'open-route': [route: string];
  'decide': [payload: { decision: 'accepted' | 'rejected'; floor: string; agent: string; task: string }];
  'switch-view': [view: 'tower' | 'nebula'];
}>();

const categories = [
  { key: '', label: '全部' },
  { key: 'tool', label: '工具' },
  { key: 'approval', label: '审批' },
  { key: 'system', label: '系统' },
] as const;
const category = ref<string>('');
const events = ref<Record<string, any>[]>([]);
const loading = ref(false);

/** 七层 → 真实模式映射（路由/描述统一从 BUILD_MODE_DEFS 派生，不硬编码） */
const FLOOR_DEFS: { no: string; name: string; short: string; modeKey: string; roles: [string, string] }[] = [
  { no: '7F', name: '平台与连接', short: '平台连接', modeKey: 'dev', roles: ['模型调度员', '连接管理员'] },
  { no: '6F', name: '知识与学习', short: '知识学习', modeKey: 'learning', roles: ['单词教练', '阅读助教'] },
  { no: '5F', name: '内容与资料', short: '内容资料', modeKey: 'design-studio', roles: ['文档撰稿人', '笔记管家'] },
  { no: '4F', name: '业务模式', short: '业务模式', modeKey: 'novel', roles: ['小说主笔', '设计师'] },
  { no: '3F', name: '工程与数据', short: '工程数据', modeKey: 'qa', roles: ['代码工程师', '审查员'] },
  { no: '2F', name: '协同与自动化', short: '协同自动', modeKey: 'wf', roles: ['自动化专员', '日程秘书'] },
  { no: '1F', name: '办公总管', short: '办公总管', modeKey: 'office', roles: ['总管', '验收员'] },
];

/** 真实任务 → 楼层员工状态；没有任务时全部待命，不造本地假审批与假请求 */
const towerFloors = computed<TowerFloor[]>(() => {
  const defs = props.mobile
    ? FLOOR_DEFS.filter((d) => MOBILE_WORKFORCE_MODE_SET.has(d.modeKey))
    : FLOOR_DEFS;
  return defs.map((d) => {
    const mode = ALL_WORKFORCE_MODES.find((m) => m.key === d.modeKey);
    const tasks = props.tasks.filter((t) => t.mode === d.modeKey || (t.title || '').includes(mode?.short || ''));
    const running = tasks.filter((t) => props.runningIds.has(t.id));
    const waiting = tasks.filter((t) => props.waitingIds.has(t.id));
    return {
      no: d.no, name: d.name, short: d.short,
      route: mode?.route || '/chat',
      desc: mode?.desc || '',
      wait: waiting.length,
      agents: d.roles.map((role, i) => ({
        name: role,
        status: (waiting[i] ? 'amber' : running[i] ? 'green' : 'gray') as TowerFloor['agents'][number]['status'],
        task: waiting[i]?.title || running[i]?.title || '待命',
      })),
    };
  });
});

/** 真实任务 → 星云请求流（无任务时星体按真实待命态呈现，不造本地假请求） */
const nebulaRequests = computed(() =>
  props.tasks.map((t) => ({
    id: t.id,
    mode: t.mode || 'office',
    title: t.title || '',
    status: (props.waitingIds.has(t.id) ? 'wait' : props.runningIds.has(t.id) ? 'run' : 'done') as 'run' | 'wait' | 'queue' | 'done',
  })),
);

const ideas = computed(() => {
  const waiting = props.tasks.filter((t) => props.waitingIds.has(t.id)).slice(0, 3);
  const running = props.tasks.filter((t) => props.runningIds.has(t.id)).slice(0, 3);
  return [
    ...waiting.map((t, i) => ({
      id: `wait-${t.id}`,
      title: `推进「${t.title || '未命名任务'}」`,
      basis: `依据：待处理任务`,
      reason: '该任务存在待处理步骤，采纳后将带着上下文重新派活，避免卡住。',
      prompt: `继续推进任务「${t.title || '未命名任务'}」，先列出阻塞点再执行下一步。`,
    })),
    ...running.map((t, i) => ({
      id: `run-${t.id}`,
      title: `汇总「${t.title || '未命名任务'}」的阶段结果`,
      basis: '依据：执行中任务',
      reason: '该任务正在运行，采纳后生成阶段结果与验收清单。',
      prompt: `汇总任务「${t.title || '未命名任务'}」当前阶段结果，并给出验收要点。`,
    })),
  ];
});

const files = computed(() => props.files || []);

async function loadAudit() {
  loading.value = true;
  try {
    const query = category.value ? `&category=${encodeURIComponent(category.value)}` : '';
    const r = await api.get<any>(`/audit/timeline?limit=100${query}`);
    const data = (r as any)?.data || {};
    events.value = Array.isArray(data.events) ? data.events : [];
  } catch {
    events.value = [];
  } finally {
    loading.value = false;
  }
}
function setCategory(key: string) { category.value = key; void loadAudit(); }
function formatTime(ts: unknown): string {
  if (!ts && ts !== 0) return '';
  const n = Number(ts);
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(String(ts));
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN', { hour12: false });
}
function onTowerSendTask(payload: { floor: string; agent: string; title: string; route: string }) {
  emit('send-task', payload.title);
  if (payload.route) emit('open-route', payload.route);
}
function onTowerDecide(payload: { decision: 'accepted' | 'rejected'; floor: string; agent: string; task: string }) {
  emit('decide', payload);
}
function onNebulaSendTask(payload: { mode: string; title: string; route: string }) {
  emit('send-task', payload.title);
  if (payload.route) emit('open-route', payload.route);
}
function onOpenRoute(route: string) { emit('open-route', route); }

watch(() => props.surface, (s) => { if (s === 'activity') void loadAudit(); });
onMounted(() => { if (props.surface === 'activity') void loadAudit(); });
</script>

<style scoped>
.os-view { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--color-bg, #fff); color: var(--color-text, #1f2937); }
.os-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* 页头改用统一 PageHeader 组件（批次 4），原 .os-head 自写标题区样式已删除 */
.os-tower { overflow: hidden; }
.os-btn { border: 1px solid var(--color-border, #d1d5db); background: var(--color-surface, #fff); color: inherit; border-radius: 7px; padding: 5px 10px; font-size: 11px; cursor: pointer; white-space: nowrap; }
.os-btn.primary { background: var(--color-primary, #2563eb); border-color: transparent; color: #fff; }
.os-filters { display: flex; gap: 4px; flex-wrap: wrap; }
.os-filters button { border: 1px solid var(--color-border, #d1d5db); background: transparent; color: var(--color-text-secondary, #4b5563); border-radius: 6px; padding: 3px 8px; font-size: 10.5px; cursor: pointer; white-space: nowrap; }
.os-filters button.on { background: var(--color-surface-hover, #eef2ff); color: var(--color-primary, #2563eb); }
.os-list { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 14px; }
.os-row { display: flex; align-items: center; gap: 9px; width: 100%; text-align: left; border: 1px solid var(--color-border, #e5e7eb); background: var(--color-surface, #fff); color: inherit; border-radius: 9px; padding: 9px 10px; margin-bottom: 7px; cursor: pointer; }
.os-row.static { cursor: default; }
.os-row:hover:not(.static) { border-color: var(--color-primary, #2563eb); }
.os-dot { width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; flex: none; }
.os-dot.run { background: #3dd090; }
.os-dot.wait { background: #f0a83a; }
.os-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.os-row-main b { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.os-row-main small { font-size: 10px; color: var(--color-text-tertiary, #6b7280); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.os-time { font-size: 10px; color: var(--color-text-tertiary, #6b7280); white-space: nowrap; flex: none; }
.os-empty { text-align: center; color: var(--color-text-tertiary, #6b7280); font-size: 11.5px; padding: 30px 10px; }
.os-idea { border: 1px solid var(--color-border, #e5e7eb); background: var(--color-surface, #fff); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; }
.os-idea-head { display: flex; align-items: center; gap: 8px; }
.os-idea-head b { font-size: 12px; }
.os-idea-head span { font-size: 9.5px; color: var(--color-primary, #2563eb); background: var(--color-surface-hover, #eef2ff); padding: 2px 6px; border-radius: 5px; }
.os-idea p { margin: 6px 0 8px; font-size: 11px; color: var(--color-text-secondary, #4b5563); line-height: 1.5; }
.os-view.is-mobile :deep(.yz-page-header) { padding: 8px 10px; }
.os-view.is-mobile :deep(.yz-page-header .ph-row) { flex-wrap: wrap; }
.os-view.is-mobile .os-list { padding: 8px 10px 14px; }
</style>
