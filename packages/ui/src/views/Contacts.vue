<template>
  <PageFrame compact title="通讯录" subtitle="联系人 · 名片/二维码/vCard 文本识别" :scroll="true">
    <template #actions>
      <el-button :icon="Location" @click="openShareLocation">共享我的位置</el-button>
      <el-button :icon="Camera" type="primary" @click="openScan">扫一扫 / 识图</el-button>
      <el-button :icon="Postcard" @click="openRecognize">粘贴识别</el-button>
      <el-button :icon="Plus" @click="openCreate">新建</el-button>
    </template>

    <template #toolbar>
      <div class="ct-toolbar">
        <el-input
          v-model="query"
          class="ct-search"
          placeholder="搜索姓名 / 公司 / 电话 / 微信 / QQ / 备注…"
          :prefix-icon="Search"
          clearable
          @input="reload"
        />
        <span class="ct-count">{{ items.length }} 位联系人</span>
      </div>
    </template>

    <div v-if="loading && !items.length" class="ct-empty">
      <el-skeleton :rows="4" animated />
    </div>
    <el-empty v-else-if="!items.length" :description="emptyText" :image-size="90" />
    <div v-else class="ct-grid">
      <div v-for="c in items" :key="c.id" class="ct-card" @click="openEdit(c)">
        <div class="ct-card-top">
          <div class="ct-avatar">{{ initial(c.name) }}</div>
          <div class="ct-id">
            <div class="ct-name">{{ c.name }}</div>
            <div class="ct-sub">{{ subOf(c) }}</div>
          </div>
          <div class="ct-ops" @click.stop>
            <el-button v-if="c.phones.length" size="small" text :icon="Location" title="查看对方设备最近位置" @click="lookupLocation(c)" />
            <el-button size="small" text :icon="Edit" @click="openEdit(c)" />
            <el-button size="small" text type="danger" :icon="Delete" @click="remove(c)" />
          </div>
        </div>
        <div class="ct-lines">
          <div v-for="p in c.phones" :key="'p'+p" class="ct-line"><el-icon><Cellphone /></el-icon>{{ p }}</div>
          <div v-for="e in c.emails" :key="'e'+e" class="ct-line"><el-icon><Message /></el-icon>{{ e }}</div>
          <div v-if="c.wechat" class="ct-line"><el-icon><ChatDotRound /></el-icon>微信 {{ c.wechat }}</div>
              <div v-if="c.qq" class="ct-line"><el-icon><Postcard /></el-icon>QQ {{ c.qq }}</div>
              <div v-if="c.address" class="ct-line"><el-icon><Location /></el-icon>{{ c.address }}</div>
        </div>
        <div v-if="c.tags.length" class="ct-tags">
          <el-tag v-for="t in c.tags" :key="t" size="small" effect="plain" round>{{ t }}</el-tag>
        </div>
      </div>
    </div>

    <!-- 新建 / 编辑 -->
    <el-dialog v-model="formVisible" :title="form.id ? '编辑联系人' : '新建联系人'" width="560px" append-to-body>
      <el-form label-width="72px" class="ct-form">
        <el-form-item label="姓名">
          <el-input v-model="form.name" placeholder="必填（或至少填一个标识）" maxlength="60" />
        </el-form-item>
        <el-form-item label="电话">
          <el-select v-model="form.phones" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="输入后回车添加" class="ct-w">
            <el-option v-for="p in form.phones" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="邮箱">
          <el-select v-model="form.emails" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="输入后回车添加" class="ct-w">
            <el-option v-for="e in form.emails" :key="e" :label="e" :value="e" />
          </el-select>
        </el-form-item>
        <el-form-item label="微信">
          <el-input v-model="form.wechat" placeholder="微信号 / wxid_" maxlength="40" />
        </el-form-item>
        <el-form-item label="QQ">
          <el-input v-model="form.qq" placeholder="QQ 号" maxlength="12" />
        </el-form-item>
        <el-form-item label="公司">
          <el-input v-model="form.company" maxlength="60" />
        </el-form-item>
          <el-form-item label="职位">
            <el-input v-model="form.title" maxlength="40" />
          </el-form-item>
          <el-form-item label="地址">
            <el-input v-model="form.address" placeholder="办公/联系地址" maxlength="120" />
          </el-form-item>
        <el-form-item label="标签">
          <el-select v-model="form.tags" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="输入后回车添加" class="ct-w">
            <el-option v-for="t in form.tags" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" type="textarea" :rows="3" maxlength="2000" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>

    <!-- 查看对方设备最近位置（设备端授权上报的 GPS/基站/网络快照） -->
    <el-dialog v-model="locVisible" title="设备最近位置" width="460px" append-to-body>
      <div v-if="locLoading" class="rec-hint">正在查询…</div>
      <div v-else-if="locError" class="rec-hint">{{ locError }}</div>
      <div v-else-if="locResult" class="rec-result" style="margin-top:0;border-top:none;padding-top:0">
        <div class="rec-row"><span>设备</span><b>{{ locResult.deviceName || locResult.deviceId }}</b></div>
        <div class="rec-row"><span>坐标</span><b>{{ locResult.lat?.toFixed(6) }}, {{ locResult.lng?.toFixed(6) }}</b></div>
        <div class="rec-row"><span>精度</span><b>{{ locResult.accuracy != null ? `约 ${Math.round(locResult.accuracy)} 米` : '未知' }}</b></div>
        <div class="rec-row"><span>来源</span><b>{{ sourceLabel(locResult.source) }}</b></div>
        <div v-if="locResult.carrier" class="rec-row"><span>运营商</span><b>{{ locResult.carrier }}</b></div>
        <div v-if="locResult.networkType" class="rec-row"><span>网络</span><b>{{ locResult.networkType }}</b></div>
        <div v-if="locResult.signalDbm != null" class="rec-row"><span>信号</span><b>{{ locResult.signalDbm }} dBm</b></div>
        <div v-if="locResult.cellId" class="rec-row"><span>基站</span><b>{{ locResult.cellId }}</b></div>
        <div v-if="locResult.battery != null" class="rec-row"><span>电量</span><b>{{ locResult.battery }}%</b></div>
        <div class="rec-row"><span>上报</span><b>{{ timeAgo(locResult.ageSeconds) }}</b></div>
      </div>
      <template #footer>
        <el-button @click="locVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 共享我的位置（本机上报 GPS/基站信号；不是号段库） -->
    <el-dialog v-model="shareVisible" title="共享我的位置" width="500px" append-to-body>
      <p class="rec-hint">
        定位来自本机 GPS / 基站 / Wi-Fi / 网络信号；开启后通讯录里保存了你手机号的联系人可查看你设备最近一次上报的位置。
        位置只保留最近一次，不记录历史轨迹；可随时关闭。
      </p>
      <el-form label-width="84px" class="ct-form">
        <el-form-item label="本机手机号">
          <el-input v-model="sharePhone" placeholder="填写本机手机号，联系人据此匹配" maxlength="40" />
        </el-form-item>
        <el-form-item label="共享状态">
          <el-tag :type="shareEnabled ? 'success' : 'info'" effect="plain">{{ shareEnabled ? '已开启' : '未开启' }}</el-tag>
          <span v-if="shareLastAt" class="rec-hint" style="margin-left:10px">最近上报：{{ timeAgo(Math.max(0, Math.round((Date.now() - shareLastAt) / 1000))) }}</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button v-if="shareEnabled" type="danger" plain :loading="shareBusy" @click="stopShareLocation">关闭共享</el-button>
        <el-button type="primary" :loading="shareBusy" @click="reportMyLocation">{{ shareEnabled ? '重新上报位置' : '开启并上报当前位置' }}</el-button>
      </template>
    </el-dialog>

    <!-- 扫一扫 / 识图 -->
    <el-dialog v-model="scanVisible" title="扫一扫 / 识图" width="460px" append-to-body destroy-on-close>
      <ContactScan @result="onScanResult" />
    </el-dialog>

    <!-- 识别名片 / 二维码文本 -->
    <el-dialog v-model="recVisible" title="识别名片 / 二维码" width="560px" append-to-body>
      <p class="rec-hint">粘贴名片照片的识别文字、二维码扫码内容（vCard / 明文）或一段含联系方式的文本，自动抽取字段。</p>
      <el-input v-model="recText" type="textarea" :rows="6" placeholder="例如：&#10;张三  产品经理&#10;某某科技有限公司&#10;手机：138 0000 1234&#10;微信：zhangsan_2024&#10;abc@example.com" />
      <el-button class="rec-parse" :loading="recLoading" :icon="MagicStick" @click="doParse">解析</el-button>
      <div v-if="rec" class="rec-result">
        <div class="rec-row"><span>类型</span><b>{{ typeLabel(rec.type) }}</b></div>
        <div v-if="rec.name" class="rec-row"><span>姓名</span><b>{{ rec.name }}</b></div>
        <div v-if="rec.company" class="rec-row"><span>公司</span><b>{{ rec.company }}</b></div>
        <div v-if="rec.title" class="rec-row"><span>职位</span><b>{{ rec.title }}</b></div>
        <div v-if="rec.phones && rec.phones.length" class="rec-row"><span>电话</span><b>{{ joinList(rec.phones) }}</b></div>
        <div v-if="rec.emails && rec.emails.length" class="rec-row"><span>邮箱</span><b>{{ joinList(rec.emails) }}</b></div>
        <div v-if="rec.wechat" class="rec-row"><span>微信</span><b>{{ rec.wechat }}</b></div>
        <div v-if="rec.qq" class="rec-row"><span>QQ</span><b>{{ rec.qq }}</b></div>
      </div>
      <template #footer>
        <el-button @click="recVisible = false">关闭</el-button>
        <el-button type="primary" :disabled="!rec" @click="recToForm">用识别结果新建</el-button>
      </template>
    </el-dialog>
  </PageFrame>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Search, Edit, Delete, Postcard, Cellphone, Message, ChatDotRound, MagicStick, Camera, Location } from '@element-plus/icons-vue';
import PageFrame from '../components/common/PageFrame.vue';
import ContactScan from '../components/contacts/ContactScan.vue';
import { api } from '../api/client';

interface Contact {
  id: string; name: string; phones: string[]; emails: string[];
  wechat: string; qq: string; company: string; title: string; address: string;
  tags: string[]; note: string;
}

const items = ref<Contact[]>([]);
const query = ref('');
const loading = ref(false);
const emptyText = computed(() => (query.value ? '没有匹配的联系人' : '还没有联系人，点右上角新建或识别名片'));

function isErr(r: any): r is { error: string } { return !!(r && r.error); }

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/contacts' + (query.value ? '?q=' + encodeURIComponent(query.value) : ''));
    if (isErr(r)) { ElMessage.error((r as any).error); return; }
    items.value = ((r as any).data?.items || []) as Contact[];
  } finally {
    loading.value = false;
  }
}

function initial(name: string): string {
  const n = String(name || '').trim();
  return n ? n[0] : '?';
}
function subOf(c: Contact): string {
  return [c.company, c.title].filter(Boolean).join(' · ') || '—';
}
function typeLabel(t: string): string {
  if (t === 'vcard') return 'vCard';
  if (t === 'mecard') return 'MeCard';
  return '自由文本';
}
function joinList(arr: any): string {
  return Array.isArray(arr) ? arr.join('、') : '';
}

// ===== 新建 / 编辑 =====
const formVisible = ref(false);
const saving = ref(false);
const emptyForm = (): Contact & { created?: number } => ({ id: '', name: '', phones: [], emails: [], wechat: '', qq: '', company: '', title: '', address: '', tags: [], note: '' });
const form = reactive<Contact & { created?: number }>(emptyForm());

function openCreate() {
  Object.assign(form, emptyForm());
  formVisible.value = true;
}
function openEdit(c: Contact) {
  Object.assign(form, { ...c });
  formVisible.value = true;
}
async function submit() {
  saving.value = true;
  try {
    const body: any = { ...form };
    const r = form.id ? await api.patch(`/contacts/${form.id}`, body) : await api.post('/contacts', body);
    if (isErr(r)) { ElMessage.error((r as any).error); return; }
    ElMessage.success(form.id ? '已保存' : '已添加');
    formVisible.value = false;
    await reload();
  } finally {
    saving.value = false;
  }
}
async function remove(c: Contact) {
  try {
    await ElMessageBox.confirm(`删除联系人「${c.name}」？`, '确认', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  const r = await api.delete(`/contacts/${c.id}`);
  if (isErr(r)) { ElMessage.error((r as any).error); return; }
  ElMessage.success('已删除');
  await reload();
}

// ===== 识别 =====
const recVisible = ref(false);
const recText = ref('');
const recLoading = ref(false);
const rec = ref<any>(null);
const scanVisible = ref(false);
function openScan() { scanVisible.value = true; }
async function onScanResult(p: { text?: string; fields?: any; source: string }) {
  scanVisible.value = false;
  if (p.fields) {
    Object.assign(form, emptyForm());
    const f = p.fields;
    form.name = f.name || ''; form.phones = f.phones || []; form.emails = f.emails || [];
    form.wechat = f.wechat || ''; form.qq = f.qq || ''; form.company = f.company || ''; form.title = f.title || '';
    formVisible.value = true;
    return;
  }
  rec.value = null;
  recText.value = p.text || '';
  recVisible.value = true;
  await doParse();
}
function openRecognize() {
  recText.value = '';
  rec.value = null;
  recVisible.value = true;
}
async function doParse() {
  if (!recText.value.trim()) { ElMessage.warning('先粘贴要识别的文本'); return; }
  recLoading.value = true;
  try {
    const r = await api.post('/contacts/recognize', { text: recText.value });
    if (isErr(r)) { ElMessage.error((r as any).error); return; }
    rec.value = (r as any).data;
  } finally {
    recLoading.value = false;
  }
}
function recToForm() {
  if (!rec.value) return;
  const d = rec.value;
  Object.assign(form, emptyForm());
  form.name = d.name || '';
  form.phones = d.phones || [];
  form.emails = d.emails || [];
  form.wechat = d.wechat || '';
  form.qq = d.qq || '';
  form.company = d.company || '';
  form.title = d.title || '';
  recVisible.value = false;
  formVisible.value = true;
}

// ===== 设备位置（GPS / 基站信号，不是号段库） =====
interface DeviceLocationInfo {
  deviceId: string; deviceName: string; lat: number; lng: number; accuracy: number | null;
  source: string; carrier: string | null; cellId: string | null; signalDbm: number | null;
  networkType: string | null; battery: number | null; reportedAt: number; ageSeconds: number;
}
const locVisible = ref(false);
const locLoading = ref(false);
const locError = ref('');
const locResult = ref<DeviceLocationInfo | null>(null);

function sourceLabel(s: string): string {
  if (s === 'gps') return 'GPS / 卫星定位';
  if (s === 'cell') return '基站定位（Cell-ID + 信号）';
  if (s === 'wifi') return 'Wi-Fi 定位';
  return '网络定位';
}
function timeAgo(sec: number): string {
  if (!Number.isFinite(sec)) return '未知';
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.round(sec / 3600)} 小时前`;
  return `${Math.round(sec / 86400)} 天前`;
}

async function lookupLocation(c: Contact) {
  const phone = (c.phones || []).find((p) => String(p || '').trim());
  if (!phone) { ElMessage.warning('该联系人没有手机号'); return; }
  locVisible.value = true;
  locLoading.value = true;
  locError.value = '';
  locResult.value = null;
  try {
    const r = await api.get(`/device-location/lookup?phone=${encodeURIComponent(phone)}`);
    if (isErr(r)) { locError.value = (r as any).error; return; }
    const data = (r as any).data;
    if (data?.found && data.location) {
      locResult.value = data.location as DeviceLocationInfo;
    } else {
      locError.value = String(data?.message || '对方未开启位置共享');
    }
  } catch (e: any) {
    locError.value = String(e?.message || e || '查询失败');
  } finally {
    locLoading.value = false;
  }
}

const LS_SHARE = 'yz_location_share';
const LS_PHONE = 'yz_location_phone';
const LS_DEVICE = 'yz_location_device_id';
const LS_LAST = 'yz_location_last_report';
const shareVisible = ref(false);
const shareBusy = ref(false);
const sharePhone = ref('');
const shareEnabled = ref(false);
const shareLastAt = ref(0);

function ensureDeviceId(): string {
  let id = '';
  try { id = localStorage.getItem(LS_DEVICE) || ''; } catch { /* ignore */ }
  if (!id) {
    const bytes = new Uint8Array(8);
    try { crypto.getRandomValues(bytes); } catch { /* fallback */ }
    id = 'd_' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(LS_DEVICE, id); } catch { /* ignore */ }
  }
  return id;
}

function openShareLocation() {
  try {
    shareEnabled.value = localStorage.getItem(LS_SHARE) === '1';
    sharePhone.value = localStorage.getItem(LS_PHONE) || '';
    shareLastAt.value = Number(localStorage.getItem(LS_LAST) || 0) || 0;
  } catch { /* ignore */ }
  shareVisible.value = true;
}

function readBrowserPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('当前环境不支持定位'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, (err) => {
      const msg = err?.code === 1 ? '定位权限被拒绝，请在系统/浏览器设置中允许位置权限'
        : err?.code === 2 ? '暂时无法获取位置（请检查 GPS/网络信号）'
          : err?.code === 3 ? '定位超时，请到开阔处重试' : '定位失败';
      reject(new Error(msg));
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60_000 });
  });
}

async function readNativeSignal(): Promise<{ carrier?: string; cellId?: string; signalDbm?: number; networkType?: string; lat?: number; lng?: number; accuracy?: number; battery?: number } | null> {
  try {
    const bridge = (window as any)?.YzDeviceSignal;
    if (!bridge || typeof bridge.getSignal !== 'function') return null;
    const r = await bridge.getSignal();
    return r && typeof r === 'object' ? r : null;
  } catch { return null; }
}

async function reportMyLocation() {
  if (shareBusy.value) return;
  shareBusy.value = true;
  try {
    const phone = sharePhone.value.trim();
    if (!phone) { ElMessage.warning('请先填写本机手机号'); return; }
    const deviceId = ensureDeviceId();
    // 原生壳先申请系统位置权限（用户点按钮触发），再读取 GPS/基站信号
    try {
      const bridge = (window as any)?.YzDeviceSignal;
      if (bridge && typeof bridge.requestLocationPermission === 'function') {
        await bridge.requestLocationPermission();
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    } catch { /* 忽略：后续定位失败会给出原因 */ }
    let pos: GeolocationPosition | null = null;
    let posError = '';
    try { pos = await readBrowserPosition(); } catch (e: any) { posError = String(e?.message || e); }
    const native = await readNativeSignal();
    const lat = pos?.coords.latitude ?? (typeof native?.lat === 'number' ? native.lat : null);
    const lng = pos?.coords.longitude ?? (typeof native?.lng === 'number' ? native.lng : null);
    const accuracy = pos?.coords.accuracy ?? native?.accuracy ?? null;
    if (lat == null || lng == null) {
      ElMessage.error(posError || '未能获取到本机位置，请允许位置权限后重试');
      return;
    }
    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    const networkType = String(native?.networkType || conn?.effectiveType || conn?.type || '');
    const source = accuracy != null && accuracy > 500 ? 'cell' : (String(native?.carrier || '').trim() ? 'cell' : 'gps');
    const payload: Record<string, unknown> = {
      deviceId,
      deviceName: String((navigator as any)?.userAgent || '').includes('Android') ? 'Android 手机' : '本机',
      phone,
      lat, lng, accuracy,
      source,
      carrier: native?.carrier || '',
      cellId: native?.cellId || '',
      signalDbm: typeof native?.signalDbm === 'number' ? native.signalDbm : undefined,
      networkType,
      battery: typeof native?.battery === 'number' ? native.battery : undefined,
      shareEnabled: true,
    };
    const r = await api.post('/device-location/report', payload);
    if (isErr(r)) { ElMessage.error((r as any).error || '上报失败'); return; }
    try {
      localStorage.setItem(LS_SHARE, '1');
      localStorage.setItem(LS_PHONE, phone);
      localStorage.setItem(LS_LAST, String(Date.now()));
    } catch { /* ignore */ }
    shareEnabled.value = true;
    shareLastAt.value = Date.now();
    ElMessage.success('已上报当前位置并开启共享');
  } finally {
    shareBusy.value = false;
  }
}

async function stopShareLocation() {
  if (shareBusy.value) return;
  shareBusy.value = true;
  try {
    const deviceId = ensureDeviceId();
    const r = await api.post('/device-location/share', { deviceId, enabled: false });
    if (isErr(r)) { ElMessage.error((r as any).error || '关闭失败'); return; }
    try {
      localStorage.removeItem(LS_SHARE);
      localStorage.removeItem(LS_LAST);
    } catch { /* ignore */ }
    shareEnabled.value = false;
    shareLastAt.value = 0;
    ElMessage.success('已关闭位置共享');
  } finally {
    shareBusy.value = false;
  }
}

onMounted(reload);
</script>

<style scoped>
.ct-toolbar { display: flex; align-items: center; gap: 12px; width: 100%; }
.ct-search { max-width: 420px; }
.ct-count { color: var(--el-text-color-secondary); font-size: 13px; white-space: nowrap; }
.ct-empty { padding: 12px; }

.ct-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}
.ct-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  padding: 14px;
  background: var(--el-bg-color-overlay);
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s, transform .15s;
}
.ct-card:hover { border-color: var(--el-color-primary-light-5); box-shadow: 0 6px 18px rgba(0,0,0,.12); transform: translateY(-1px); }
.ct-card-top { display: flex; align-items: center; gap: 10px; }
.ct-avatar {
  width: 38px; height: 38px; flex: 0 0 auto; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--el-color-primary-light-8); color: var(--el-color-primary);
  font-weight: 600; font-size: 16px;
}
.ct-id { min-width: 0; flex: 1; }
.ct-name { font-weight: 600; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ct-sub { color: var(--el-text-color-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ct-ops { flex: 0 0 auto; }
.ct-lines { margin-top: 10px; display: flex; flex-direction: column; gap: 4px; }
.ct-line { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--el-text-color-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ct-line .el-icon { color: var(--el-text-color-secondary); flex: 0 0 auto; }
.ct-tags { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }
.ct-w { width: 100%; }
.ct-form :deep(.el-select) { width: 100%; }

.rec-hint { margin: 0 0 10px; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.5; }
.rec-parse { margin-top: 10px; }
.rec-result { margin-top: 14px; border-top: 1px solid var(--el-border-color-lighter); padding-top: 12px; display: flex; flex-direction: column; gap: 6px; }
.rec-row { display: flex; gap: 12px; font-size: 13px; }
.rec-row span { width: 44px; color: var(--el-text-color-secondary); flex: 0 0 auto; }
.rec-row b { font-weight: 500; word-break: break-all; }
</style>
