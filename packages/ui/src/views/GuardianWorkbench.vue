<script setup lang="ts">
// 成长守护 · 家长端工作区（/learning/guardian，学习模式内二级页，不新增顶层模式）。
// 顶部四主区：今天 / 计划 / 题库 / 成长；设备连接、家长验证、数据设置放二级区。
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { BookOpen, ClipboardList, LayoutDashboard, Play, TrendingUp } from 'lucide-vue-next';
import QRCode from 'qrcode';
import { guardianNative, type GuardianNativeStatus } from '../native/guardian';
import GuardianBank from '../components/guardian/GuardianBank.vue';
import GuardianStudySession from '../components/guardian/GuardianStudySession.vue';
import { guardianApi, type EntitlementView, type GuardianChild, type GuardianRule, type UnlockAction } from '../components/guardian/guardian-api';

const router = useRouter();
const tab = ref<'today' | 'plan' | 'bank' | 'growth'>('today');
const children = ref<GuardianChild[]>([]);
const childId = ref('');
const pinEnabled = ref(false);
const pin = ref('');
const newPin = ref('');
const newChildName = ref('');
const newChildGrade = ref('');
const showAddChild = ref(false);
const studyMode = ref(false);

const entitlement = ref<EntitlementView | null>(null);
const rule = ref<GuardianRule | null>(null);
const daily = ref<any>(null);
const weekly = ref<any>(null);
const pending = ref<any[]>([]);
const devices = ref<any[]>([]);
const audit = ref<any[]>([]);
const error = ref('');
const busy = ref(false);
const courseMap = ref<Record<string, { subjectKey: string; subjectName: string; courseName: string } | null>>({});
const scoreInputs = ref<Record<string, number>>({});
const nativeStatus = ref<GuardianNativeStatus | null>(null);
const whitelistText = ref('');
const eyeCareMin = ref(30);
const pairQr = ref('');
const pairText = ref('');
const pairExpires = ref(0);
const redeemCode = ref('');
const calendarText = ref(''); // 逗号分隔的考试日 / 节假日 / 网课时段，保存时解析到 rule.calendar

function parseCalendarInput(raw: string): Record<string, unknown> {
  const parts = String(raw ?? '').split(/[;；\n]/).map((s) => s.trim()).filter(Boolean);
  const examDays: string[] = [];
  const holidays: string[] = [];
  const onlineClassWindows: Array<{ start: string; end: string }> = [];
  for (const part of parts) {
    const m = /^(exam|holiday|class)[:=：]\s*(.+)$/i.exec(part);
    if (!m) continue;
    const value = m[2].trim();
    if (m[1].toLowerCase() === 'exam') examDays.push(...value.split(/[,，\s]+/).filter(Boolean));
    else if (m[1].toLowerCase() === 'holiday') holidays.push(...value.split(/[,，\s]+/).filter(Boolean));
    else {
      for (const span of value.split(/[,，\s]+/).filter(Boolean)) {
        const w = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(span);
        if (w) onlineClassWindows.push({ start: w[1], end: w[2] });
      }
    }
  }
  return { examDays, holidays, onlineClassWindows };
}

function loadCalendarText() {
  if (rule.value && !rule.value.allowedWindows.length) {
    rule.value.allowedWindows.push({ start: '18:00', end: '21:00' });
  }
  const c = rule.value?.calendar ?? {};
  const lines: string[] = [];
  if (Array.isArray(c.examDays) && c.examDays.length) lines.push(`exam: ${c.examDays.join(', ')}`);
  if (Array.isArray(c.holidays) && c.holidays.length) lines.push(`holiday: ${c.holidays.join(', ')}`);
  const windows = Array.isArray(c.onlineClassWindows) ? c.onlineClassWindows : [];
  if (windows.length) lines.push(`class: ${windows.map((w: any) => `${w.start}-${w.end}`).join(', ')}`);
  calendarText.value = lines.join('\n');
}

async function generatePairCode() {
  try {
    const res = await guardianApi.pairCode(childId.value);
    pairText.value = res.code;
    pairExpires.value = res.expiresAt;
    pairQr.value = await QRCode.toDataURL(res.uri, { width: 180, margin: 1 });
    error.value = '';
  } catch (e: any) { error.value = e.message || '生成配对码失败'; }
}

async function redeemPair() {
  try {
    const res = await guardianApi.redeemPair({
      code: redeemCode.value,
      deviceId: `web-${Math.random().toString(36).slice(2, 10)}`,
      name: '守护端设备',
      platform: 'web',
    });
    redeemCode.value = '';
    entitlement.value = res.entitlement;
    await refresh();
  } catch (e: any) { error.value = e.message || '绑定失败'; }
}

function aiDraftOf(a: any): { score: number | null; reason: string } | null {
  try { return a.ai_draft_json ? JSON.parse(a.ai_draft_json) : null; } catch { return null; }
}

const currentChild = computed(() => children.value.find((c) => c.id === childId.value) ?? null);
const STATUS_LABEL: Record<string, string> = {
  study: '学习中', free: '娱乐已解锁', paused: '已暂停', locked: '已锁定',
};

async function refresh() {
  if (!childId.value) return;
  error.value = '';
  try {
    const [state, d, w, p, dv, au] = await Promise.all([
      guardianApi.getState(childId.value),
      guardianApi.dailyReport(childId.value),
      guardianApi.weeklyReport(childId.value),
      guardianApi.pendingSubjective(childId.value),
      guardianApi.devices(childId.value),
      guardianApi.audit(childId.value),
    ]);
    entitlement.value = state.entitlement;
    rule.value = state.rule;
    daily.value = d;
    weekly.value = w;
    pending.value = p;
    devices.value = dv;
    audit.value = au;
    loadCalendarText();
    for (const tag of (d?.weakTags ?? []) as string[]) {
      if (!(tag in courseMap.value)) {
        courseMap.value[tag] = await guardianApi.v2Course(tag).catch(() => null);
      }
    }
    if (guardianNative.isSupported()) nativeStatus.value = await guardianNative.status();
  } catch (e: any) { error.value = e.message || '加载失败'; }
}

async function nativeAction(kind: 'usage' | 'overlay' | 'admin' | 'start' | 'stop' | 'lock') {
  try {
    if (kind === 'usage') await guardianNative.requestUsageAccess();
    else if (kind === 'overlay') await guardianNative.requestOverlay();
    else if (kind === 'admin') await guardianNative.requestDeviceAdmin();
    else if (kind === 'lock') await guardianNative.lockScreen();
    else {
      const policy = {
        whitelist: whitelistText.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean),
        eyeCareMin: eyeCareMin.value,
        lockUntil: 0,
      };
      if (kind === 'start') await guardianNative.startGuardian(policy);
      else await guardianNative.stopGuardian();
    }
    nativeStatus.value = await guardianNative.status();
    error.value = '';
  } catch (e: any) { error.value = e.message || '原生守护操作失败'; }
}

async function init() {
  try {
    pinEnabled.value = (await guardianApi.pinStatus()).enabled;
    children.value = await guardianApi.listChildren();
    if (children.value.length) childId.value = children.value[0].id;
    await refresh();
  } catch (e: any) { error.value = e.message || '初始化失败'; }
}

function requirePin(): boolean {
  if (!pinEnabled.value) { error.value = '请先设置家长 PIN'; return false; }
  if (!pin.value) { error.value = '请输入家长 PIN'; return false; }
  return true;
}

async function setPin() {
  try {
    await guardianApi.setPin(newPin.value);
    pinEnabled.value = true;
    pin.value = newPin.value;
    newPin.value = '';
    error.value = '';
  } catch (e: any) { error.value = e.message || '设置 PIN 失败'; }
}

async function addChild() {
  try {
    const created = await guardianApi.createChild(newChildName.value, newChildGrade.value);
    children.value.push(created);
    childId.value = created.id;
    newChildName.value = '';
    newChildGrade.value = '';
    showAddChild.value = false;
    await refresh();
  } catch (e: any) { error.value = e.message || '创建失败'; }
}

async function doAction(action: UnlockAction, minutes = 0) {
  if (!requirePin()) return;
  busy.value = true;
  try {
    entitlement.value = await guardianApi.action(childId.value, action, minutes, pin.value);
    await refresh();
  } catch (e: any) { error.value = e.message || '操作失败'; }
  finally { busy.value = false; }
}

async function saveRule() {
  if (!rule.value || !requirePin()) return;
  busy.value = true;
  try {
    rule.value.calendar = parseCalendarInput(calendarText.value);
    await guardianApi.saveRule(childId.value, rule.value, pin.value);
    await refresh();
  } catch (e: any) { error.value = e.message || '保存规则失败'; }
  finally { busy.value = false; }
}

async function confirmGrade(answerId: string, score: number) {
  if (!requirePin()) return;
  try {
    await guardianApi.confirmGrade(childId.value, answerId, score, pin.value);
    await refresh();
  } catch (e: any) { error.value = e.message || '确认评分失败'; }
}

function openV2Course(subjectKey: string) {
  router.push({ path: '/learning-v2', query: { subject: subjectKey } });
}

onMounted(init);
</script>

<template>
  <section class="gz-page" data-guardian-workbench>
    <header class="gz-header">
      <div>
        <h1>成长守护</h1>
        <p>学完再看，进步看得见</p>
      </div>
      <div class="gz-header-tools">
        <select v-model="childId" aria-label="选择孩子" @change="refresh">
          <option v-for="c in children" :key="c.id" :value="c.id">{{ c.name }}{{ c.grade ? ` · ${c.grade}` : '' }}</option>
        </select>
        <button type="button" @click="showAddChild = !showAddChild">新增孩子</button>
        <button v-if="currentChild" type="button" class="gz-primary" @click="studyMode = true">
          <Play :size="15" />今日学习
        </button>
      </div>
    </header>

    <div v-if="showAddChild" class="gz-card gz-inline-form">
      <input v-model="newChildName" placeholder="孩子姓名" />
      <input v-model="newChildGrade" placeholder="年级，如 五年级" />
      <button type="button" class="gz-primary" @click="addChild">创建档案</button>
    </div>

    <div class="gz-card gz-pin-bar">
      <span>{{ pinEnabled ? '家长验证已开启' : '请先设置家长 PIN，再修改规则或临时解锁' }}</span>
      <input v-if="pinEnabled" v-model="pin" type="password" placeholder="家长 PIN" aria-label="家长 PIN" />
      <template v-else>
        <input v-model="newPin" type="password" placeholder="4~8 位数字 PIN" />
        <button type="button" class="gz-primary" @click="setPin">设置 PIN</button>
      </template>
    </div>

    <p v-if="error" class="gz-error" role="alert">{{ error }}</p>

    <GuardianStudySession
      v-if="studyMode && currentChild"
      :child-id="childId"
      :child-name="currentChild.name"
      @exit="studyMode = false; refresh()"
    />

    <template v-else-if="currentChild">
      <nav class="gz-tabs" aria-label="成长守护主区">
        <button type="button" :class="{ active: tab === 'today' }" @click="tab = 'today'"><LayoutDashboard :size="15" />今天</button>
        <button type="button" :class="{ active: tab === 'plan' }" @click="tab = 'plan'"><ClipboardList :size="15" />计划</button>
        <button type="button" :class="{ active: tab === 'bank' }" @click="tab = 'bank'"><BookOpen :size="15" />题库</button>
        <button type="button" :class="{ active: tab === 'growth' }" @click="tab = 'growth'"><TrendingUp :size="15" />成长</button>
      </nav>

      <!-- 今天 -->
      <div v-if="tab === 'today'" class="gz-grid">
        <div class="gz-card">
          <h3>今天怎么样</h3>
          <div class="gz-metrics">
            <div><small>状态</small><b>{{ entitlement ? STATUS_LABEL[entitlement.status] : '—' }}</b></div>
            <div><small>今日答题</small><b>{{ daily?.answered ?? 0 }}</b></div>
            <div><small>正确率</small><b>{{ daily?.accuracy ?? '—' }}{{ daily?.accuracy !== null && daily?.accuracy !== undefined ? '%' : '' }}</b></div>
            <div><small>学习 / 娱乐</small><b>{{ daily?.studyMin ?? 0 }} / {{ daily?.usedMin ?? 0 }} 分钟</b></div>
            <div><small>剩余娱乐</small><b>{{ entitlement?.remainingPlayMin ?? 0 }} 分钟</b></div>
            <div><small>待批改</small><b>{{ daily?.pendingReview ?? 0 }}</b></div>
          </div>
          <p class="gz-hint">{{ entitlement?.reason }}</p>
          <div class="gz-actions">
            <button type="button" :disabled="busy" @click="doAction('temporary', 15)">临时解锁 15 分钟</button>
            <button type="button" :disabled="busy" @click="doAction('temporary', 30)">30 分钟</button>
            <button type="button" :disabled="busy" @click="doAction('temporary', 60)">60 分钟</button>
            <button type="button" :disabled="busy" @click="doAction('add', 15)">加时 15 分钟</button>
            <button type="button" :disabled="busy" @click="doAction('pause')">暂停娱乐</button>
            <button type="button" :disabled="busy" @click="doAction('resume')">恢复</button>
            <button type="button" :disabled="busy" @click="doAction('until_shutdown')">解锁到本次关机</button>
            <button type="button" :disabled="busy" @click="doAction('cancel_temporary')">取消临时规则</button>
          </div>
          <p class="gz-muted">应用内守护仅覆盖守护会话与已约定娱乐时段；未获得系统权限时不能计量或限制第三方应用 / 电视。</p>
        </div>

        <div class="gz-card">
          <h3>待批改主观题</h3>
          <p v-if="!pending.length" class="gz-muted">暂无待批改答案。</p>
          <div v-for="a in pending" :key="a.id" class="gz-pending">
            <b>{{ a.stem }}</b>
            <p>孩子答案：{{ a.ocr_text || a.submitted_answer }}</p>
            <p class="gz-muted">参考答案：{{ a.reference_answer }}</p>
            <p class="gz-muted">评分标准：{{ a.rubric }}</p>
            <p v-if="aiDraftOf(a)">AI 草稿：{{ aiDraftOf(a)?.score ?? '需家长判断' }} · {{ aiDraftOf(a)?.reason }}</p>
            <div class="gz-actions">
              <button type="button" @click="guardianApi.aiDraft(childId, a.id).then(refresh).catch(e => error = e.message)">生成 AI 草稿</button>
              <button v-if="aiDraftOf(a)?.score !== null && aiDraftOf(a)" type="button" @click="confirmGrade(a.id, aiDraftOf(a)!.score ?? 0)">确认草稿分</button>
              <input v-model.number="scoreInputs[a.id]" type="number" min="0" max="100" placeholder="家长评分" />
              <button type="button" @click="confirmGrade(a.id, Number(scoreInputs[a.id] ?? 0))">确认评分</button>
            </div>
          </div>
        </div>

        <div class="gz-card">
          <h3>设备与操作记录</h3>
          <p v-if="!devices.length" class="gz-muted">未绑定设备（当前为本机守护）。</p>
          <div v-for="d in devices" :key="d.id" class="gz-row">
            <span>{{ d.name || d.device_id }} · {{ d.platform }}</span>
            <small>{{ d.status }} · 能力 L{{ d.capability_level }}</small>
          </div>
          <h4>设备守护能力（Android 原生）</h4>
          <p v-if="!nativeStatus" class="gz-muted">当前为应用内守护（L0）：未启用系统级计时/白名单/锁屏，不承诺防卸载。</p>
          <template v-else>
            <p class="gz-muted">能力 L{{ nativeStatus.capabilityLevel }} · 前台检测 {{ nativeStatus.usageAccess ? '已授权' : '未授权' }} · 悬浮窗 {{ nativeStatus.overlay ? '已授权' : '未授权' }} · 设备管理员 {{ nativeStatus.deviceAdmin ? '已授权' : '未授权' }} · 守护服务 {{ nativeStatus.serviceRunning ? '运行中' : '未启动' }}</p>
            <div class="gz-actions">
              <button type="button" @click="nativeAction('usage')">授权前台检测</button>
              <button type="button" @click="nativeAction('overlay')">授权悬浮窗</button>
              <button type="button" @click="nativeAction('admin')">授权设备管理员</button>
              <button type="button" @click="nativeAction('lock')">立即锁屏</button>
            </div>
            <div class="gz-fields">
              <label>允许应用包名（逗号分隔，空=不限）<input v-model="whitelistText" placeholder="com.yanzhi.mobile" /></label>
              <label>护眼提醒（分钟）<input v-model.number="eyeCareMin" type="number" min="0" max="240" /></label>
            </div>
            <div class="gz-actions">
              <button type="button" @click="nativeAction('start')">启动后台守护</button>
              <button type="button" @click="nativeAction('stop')">停止后台守护</button>
            </div>
            <p v-if="nativeStatus.lastEvent" class="gz-muted">最近原生事件：{{ nativeStatus.lastEvent }}{{ nativeStatus.blockedPackage ? ` (${nativeStatus.blockedPackage})` : '' }}</p>
          </template>

          <h4>扫码绑定学生守护端</h4>
          <div class="gz-pair">
            <button type="button" @click="generatePairCode">生成绑定二维码</button>
            <img v-if="pairQr" :src="pairQr" alt="学生端绑定二维码" width="140" height="140" />
            <p v-if="pairText" class="gz-muted">配对码 {{ pairText }}（5 分钟内有效，扫描或手动输入）</p>
          </div>
          <div class="gz-actions">
            <input v-model="redeemCode" placeholder="学生端输入配对码" />
            <button type="button" @click="redeemPair">绑定此设备</button>
          </div>
          <h4>最近家长动作</h4>
          <div v-for="u in audit.slice(0, 8)" :key="u.id" class="gz-row">
            <span>{{ u.action }} {{ u.minutes ? `${u.minutes} 分钟` : '' }}</span>
            <small>{{ new Date(u.created_at).toLocaleString('zh-CN') }}</small>
          </div>
        </div>
      </div>

      <!-- 计划 -->
      <div v-else-if="tab === 'plan' && rule" class="gz-card">
        <h3>学习计划</h3>
        <div class="gz-templates">
          <button type="button" :class="{ active: rule.template === 'study_first' }" @click="rule.template = 'study_first'">先学后看</button>
          <button type="button" :class="{ active: rule.template === 'limited' }" @click="rule.template = 'limited'">限量使用</button>
          <button type="button" :class="{ active: rule.template === 'review_first' }" @click="rule.template = 'review_first'">复习优先</button>
        </div>
        <div class="gz-fields">
          <label>每天娱乐配额（分钟）<input v-model.number="rule.dailyQuotaMin" type="number" min="0" max="480" /></label>
          <label>每次解锁需答题数<input v-model.number="rule.unlockRequirement.questions" type="number" min="1" max="50" /></label>
          <label>最少答对题数<input v-model.number="rule.unlockRequirement.minCorrect" type="number" min="0" max="50" /></label>
          <label>每次奖励（分钟）<input v-model.number="rule.rewardMin" type="number" min="0" max="180" /></label>
          <label>允许娱乐开始<input v-model="rule.allowedWindows[0].start" type="time" /></label>
          <label>允许娱乐结束<input v-model="rule.allowedWindows[0].end" type="time" /></label>
        </div>
        <label class="gz-calendar-label">特殊日程（每行一条）
          <textarea v-model="calendarText" rows="3" placeholder="exam: 2027-01-10, 2027-01-11&#10;holiday: 2027-01-20&#10;class: 18:30-19:30"></textarea>
        </label>
        <button type="button" class="gz-primary" :disabled="busy" @click="saveRule">保存计划</button>
      </div>

      <!-- 题库 -->
      <GuardianBank v-else-if="tab === 'bank'" :child-id="childId" :pin="pin" @error="error = $event" @changed="refresh" />

      <!-- 成长 -->
      <div v-else-if="tab === 'growth'" class="gz-grid">
        <div class="gz-card">
          <h3>本周趋势</h3>
          <p>答题 {{ weekly?.answered ?? 0 }} 题 · 正确率 {{ weekly?.accuracy ?? '—' }}% · 娱乐 {{ weekly?.playMin ?? 0 }} 分钟</p>
          <p>{{ weekly?.suggestion }}</p>
        </div>
        <div class="gz-card">
          <h3>薄弱点与课程</h3>
          <p v-if="!(daily?.weakTags?.length)" class="gz-muted">暂无需要重点巩固的知识点。</p>
          <div v-for="tag in daily?.weakTags ?? []" :key="tag" class="gz-row">
            <span>{{ tag }}</span>
            <button v-if="courseMap[tag]" type="button" @click="openV2Course(courseMap[tag]!.subjectKey)">
              {{ courseMap[tag]!.subjectName }} · {{ courseMap[tag]!.courseName }}
            </button>
            <small v-else>暂无匹配课程，先练变式题</small>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="gz-card">
      <h3>还没有孩子档案</h3>
      <p class="gz-muted">创建档案后即可设置规则、出题并进入今日学习。</p>
      <button type="button" class="gz-primary" @click="showAddChild = true">新增孩子</button>
    </div>
  </section>
</template>

<style scoped>
.gz-page { max-width: 1120px; margin: 0 auto; padding: 24px 20px 60px; }
.gz-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
.gz-header h1 { margin: 0; font-size: 22px; }
.gz-header p { margin: 4px 0 0; font-size: 13px; color: var(--color-text-secondary); }
.gz-header-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.gz-header-tools select, .gz-inline-form input, .gz-pin-bar input, .gz-fields input, .gz-pending input { padding: 7px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
button { padding: 7px 12px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
button:disabled { opacity: .5; cursor: not-allowed; }
.gz-primary { background: var(--color-primary); border-color: var(--color-primary); color: #fff; display: inline-flex; align-items: center; gap: 6px; }
.gz-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--color-border); margin-bottom: 16px; }
.gz-tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; display: inline-flex; align-items: center; gap: 6px; }
.gz-tabs button.active { color: var(--color-primary); border-bottom-color: var(--color-primary); font-weight: 600; }
.gz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; align-items: start; }
.gz-card { border: 1px solid var(--color-border); border-radius: 10px; padding: 18px; background: var(--el-bg-color); margin-bottom: 14px; }
.gz-card h3 { margin: 0 0 12px; font-size: 15px; }
.gz-card h4 { margin: 16px 0 8px; font-size: 13px; color: var(--color-text-secondary); }
.gz-inline-form, .gz-pin-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.gz-pin-bar span { flex: 1; }
.gz-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.gz-metrics div { display: flex; flex-direction: column; gap: 3px; }
.gz-metrics small, .gz-muted, .gz-hint { font-size: 12px; color: var(--color-text-secondary); }
.gz-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.gz-templates { display: flex; gap: 8px; margin-bottom: 14px; }
.gz-templates button.active { border-color: var(--color-primary); color: var(--color-primary); }
.gz-fields { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 12px; }
.gz-fields label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--color-text-secondary); }
.gz-fields input { width: 150px; }
.gz-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--color-border); font-size: 13px; }
.gz-row small { color: var(--color-text-secondary); }
.gz-pending { padding: 12px 0; border-top: 1px solid var(--color-border); font-size: 13px; }
.gz-pending p { margin: 5px 0; }
.gz-error { color: var(--color-danger); font-size: 13px; }
.gz-pair { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin: 8px 0; }
.gz-pair img { border: 1px solid var(--color-border); border-radius: 8px; }
.gz-actions input { padding: 6px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
.gz-calendar-label { display: block; font-size: 12px; color: var(--color-text-secondary); }
.gz-calendar-label textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: transparent; color: inherit; font: inherit; margin-top: 6px; }
</style>
