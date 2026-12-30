<template>
  <PageFrame compact title="邮件" :scroll="false" class="mail-page">
    <template #actions>
      <el-button type="primary" :icon="EditPen" @click="openCompose">写新邮件</el-button>
      <el-button :icon="Setting" @click="manageVisible = true">管理账号</el-button>
      <el-button type="primary" plain :icon="Refresh" :loading="syncing" :disabled="!accounts.length" @click="doSync">同步</el-button>
    </template>

    <template #toolbar>
      <div class="ml-toolbar">
        <el-select v-model="selAccts" multiple collapse-tags collapse-tags-tooltip filterable clearable
          placeholder="全部账号" class="ml-acct-sel" @change="onAcctFilter">
          <el-option v-for="a in accounts" :key="a.id" :label="a.label || a.email" :value="a.id" />
        </el-select>
        <div class="ml-seg">
          <button v-for="c in CATS" :key="c.k" :class="['ml-seg-btn', { on: category === c.k, warn: c.k === 'suspicious' && catCount('suspicious') > 0 }]" @click="setCat(c.k)">{{ c.label }}<span v-if="catCount(c.k)" class="ml-seg-n">{{ catCount(c.k) }}</span></button>
        </div>
        <el-input v-model="query" class="ml-search" placeholder="搜索发件人 / 主题 / 内容…" :prefix-icon="Search" clearable @input="loadMessages" />
        <span class="ml-meta">{{ metaText }}</span>
      </div>
    </template>

    <div class="ml-wrap" :class="{ 'has-detail': !!cur }">
      <div v-if="digest.sentence && accounts.length" class="ml-digest">
        <span class="ml-digest-ic">🤖</span>
        <span class="ml-digest-txt">{{ digest.sentence }}</span>
        <button v-if="catCount('reply')" class="ml-digest-cta" @click="setCat('reply')">去回复 {{ catCount('reply') }}</button>
        <button v-if="catCount('suspicious')" class="ml-digest-cta warn" @click="setCat('suspicious')">看可疑 {{ catCount('suspicious') }}</button>
      </div>
      <div class="ml-body">
      <!-- 左：列表 -->
      <div class="ml-list">
        <el-empty v-if="!accounts.length" :description="noAcctText" :image-size="70">
          <el-button type="primary" :icon="Plus" @click="openAdd">添加账号</el-button>
        </el-empty>
        <template v-else>
          <div class="ml-selbar">
            <label class="ml-selall">
              <input type="checkbox" :checked="allSelected" @change="toggleAll" />
              <span>全选</span>
            </label>
            <span class="ml-selcount">已选 {{ selected.size }}</span>
            <el-button size="small" type="warning" plain :loading="batchLoading" :disabled="!selected.size" @click="batchUnsub">批量退订</el-button>
          </div>
          <div v-if="!messages.length" class="ml-tip">{{ emptyMsgText }}</div>
          <div v-for="m in messages" :key="m.id" :class="['ml-item', { unread: !m.seen, active: m.id === curId }]">
            <input type="checkbox" class="ml-check" :checked="selected.has(m.id)" @click.stop="toggleSel(m.id)" />
            <div class="ml-item-main" @click="select(m.id)">
              <div class="ml-item-top">
                <span class="ml-from">{{ m.fromName || m.fromEmail || '未知' }}</span>
                <span class="ml-time">{{ fmtTime(m.dateTs) }}</span>
              </div>
              <div class="ml-subj">{{ m.subject }}</div>
              <div class="ml-snip">{{ m.snippet }}</div>
              <div class="ml-badges">
                <el-tag v-if="m.bucket === 'suspicious'" size="small" type="danger" effect="dark">⚠ 需复核</el-tag>
                <el-tag v-else-if="m.needsReply" size="small" type="warning" effect="light">需回复</el-tag>
                <el-tag v-if="m.unsub && m.unsub.done" size="small" type="success" effect="plain">已退订</el-tag>
                <el-tag v-else-if="m.unsub && m.unsub.has" size="small" :type="m.unsub.oneClick ? 'success' : 'info'" effect="plain">{{ m.unsub.oneClick ? '可一键退订' : '可退订' }}</el-tag>
                <el-tag v-if="m.category === 'verification' && m.verifyCode" size="small" type="danger" effect="plain">验证码 {{ m.verifyCode }}</el-tag>
                <el-tag v-else-if="m.category === 'transaction'" size="small" type="warning" effect="plain">账单</el-tag>
                <el-tag v-if="multiAcct" size="small" effect="plain" class="ml-acct-tag">{{ acctLabelOf(m.accountId) }}</el-tag>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- 右：详情 -->
      <div class="ml-detail">
        <button v-if="cur" type="button" class="ml-detail-back" @click="closeDetail">
          <el-icon><ArrowLeft /></el-icon><span>返回邮件列表</span>
        </button>
        <el-empty v-if="!cur" description="选择一封邮件查看详情" :image-size="70" />
        <template v-else>
          <div class="ml-d-title">{{ cur.subject }}</div>
          <div class="ml-d-from">
            <b>{{ cur.fromName || cur.fromEmail }}</b>
            <span class="ml-d-mail">&lt;{{ cur.fromEmail }}&gt;</span>
            <span class="ml-d-date">{{ fmtTime(cur.dateTs) }}</span>
          </div>
          <div class="ml-d-acct">来自账号：<b>{{ acctLabelOf(cur.accountId) }}</b></div>
          <div v-if="cur.category === 'verification' && cur.verifyCode" class="ml-code">验证码：<b>{{ cur.verifyCode }}</b></div>

          <div class="ml-d-acts">
            <el-button v-if="cur.unsub && cur.unsub.oneClick" size="small" type="success" plain :loading="unsubLoading" @click="doUnsub">一键退订</el-button>
            <el-button v-else-if="cur.unsub && cur.unsub.has" size="small" plain @click="openManualUnsub">退订指引</el-button>
            <el-button size="small" plain @click="toggleSeen">{{ cur.seen ? '标为未读' : '标为已读' }}</el-button>
          </div>

          <div v-if="cur.htmlSafe" class="ml-d-html" v-html="cur.htmlSafe"></div>
          <pre v-else class="ml-d-body">{{ cur.body || cur.snippet }}</pre>

          <div class="ml-reply">
            <div class="ml-reply-tips">
              <span>{{ cur.needsReply ? '这封可能需要你回复' : '回复这封邮件' }}</span>
              <el-button size="small" type="primary" plain :loading="drafting" @click="aiDraft">✨ AI 按口吻起草</el-button>
            </div>
            <div v-if="cur.quickReplies && cur.quickReplies.length" class="ml-reply-chips">
              <el-button v-for="(q, i) in cur.quickReplies" :key="i" size="small" round @click="pickReply(q.text)">{{ q.label }}</el-button>
            </div>
            <RichCompose v-model="replyHtml" placeholder="编辑回复内容，可加粗/列表/链接/公司 Logo 与模板…" />
            <div class="ml-reply-foot">
              <el-checkbox v-model="replyToAll">回复全部</el-checkbox>
              <el-button type="primary" size="small" :loading="replying" :disabled="!replyHasText" @click="doReply">发送回复</el-button>
            </div>
          </div>
        </template>
      </div>
    </div>
    </div>

    <!-- 管理账号 -->
    <el-dialog v-model="manageVisible" class="tm-solid-dialog" title="邮箱账号管理" width="540px" append-to-body>
      <div v-if="!accounts.length" class="ml-mgmt-empty">还没有邮箱账号</div>
      <div v-for="a in accounts" :key="a.id" class="ml-mgmt-row">
        <i :class="['ml-adot', a.status === 'ok' ? 'ok' : a.status === 'error' ? 'bad' : 'wait']"></i>
        <div class="ml-mgmt-info">
          <div class="ml-mgmt-label">{{ a.label || a.email }}</div>
          <div class="ml-mgmt-sub">{{ a.email }} · {{ a.imapHost }}</div>
        </div>
        <el-button size="small" type="danger" plain @click="removeAcct(a.id)">移除</el-button>
      </div>
      <template #footer>
        <el-button @click="manageVisible = false">关闭</el-button>
        <el-button type="primary" :icon="Plus" @click="openAdd">添加账号</el-button>
      </template>
    </el-dialog>

    <!-- 添加账号 -->
    <el-dialog v-model="addVisible" class="tm-solid-dialog" title="添加邮箱账号" width="560px" append-to-body>
      <el-form label-width="96px" class="ml-form">
        <el-form-item label="邮箱类型">
          <el-select v-model="provider" class="ml-w" placeholder="选择常见邮箱自动填服务器" @change="applyProvider">
            <el-option v-for="pr in PRESETS" :key="pr.k" :label="pr.label" :value="pr.k" />
          </el-select>
        </el-form-item>
        <div v-if="providerHint" class="ml-hint">{{ providerHint }}</div>
        <el-form-item label="邮箱地址"><el-input v-model="acct.email" placeholder="you@163.com / qq / 企业邮箱" @input="onEmailInput" /></el-form-item>
        <el-form-item label="备注名"><el-input v-model="acct.label" placeholder="可选，如 工作邮箱" /></el-form-item>
        <el-form-item label="IMAP 服务器"><el-input v-model="acct.imapHost" placeholder="如 imap.163.com" /></el-form-item>
        <el-form-item label="IMAP 端口"><el-input v-model.number="acct.imapPort" placeholder="993" /></el-form-item>
        <el-form-item label="账号"><el-input v-model="acct.user" placeholder="通常等于邮箱" /></el-form-item>
        <div v-if="curProvider && curProvider.needsCode" class="ml-code-help">
          <div class="ml-code-warn">⚠️ 这里要填的是<b>「{{ codeLabel }}」</b>，<b>不是</b>你的邮箱登录密码</div>
          <ol v-if="curProvider.codeSteps && curProvider.codeSteps.length" class="ml-code-steps">
            <li v-for="(st, i) in curProvider.codeSteps" :key="i">{{ st }}</li>
          </ol>
          <el-button v-if="curProvider.codeUrl" size="small" type="primary" plain :icon="Position" @click="openExternal(curProvider.codeUrl)">{{ curProvider.codeUrlLabel || '打开邮箱设置' }}</el-button>
        </div>
        <el-form-item :label="codeLabel"><el-input v-model="acct.password" type="password" show-password :placeholder="curProvider && curProvider.needsCode ? '按上面步骤获取的授权码，不是登录密码' : '邮箱登录密码'" /></el-form-item>
        <el-form-item label="SMTP 服务器"><el-input v-model="acct.smtpHost" placeholder="如 smtp.163.com（发送/回复需要）" /></el-form-item>
        <el-form-item label="SMTP 端口"><el-input v-model.number="acct.smtpPort" placeholder="465" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addVisible = false">取消</el-button>
        <el-button type="primary" :loading="adding" @click="submitAccount">保存</el-button>
      </template>
    </el-dialog>

    <!-- 写新邮件 -->
    <el-dialog v-model="composeVisible" class="tm-solid-dialog" title="写新邮件" width="min(760px, 94vw)" top="6vh" :close-on-click-modal="false" append-to-body>
      <div class="ml-cp">
        <div class="ml-cp-row">
          <span>发件</span>
          <el-select v-model="composeFrom" placeholder="选择发信账号" size="small" class="ml-w">
            <el-option v-for="a in accounts" :key="a.id" :label="(a.label || a.email)" :value="a.id" />
          </el-select>
        </div>
          <div class="ml-cp-row"><span>收件人</span>
            <el-select v-model="composeToArr" multiple filterable allow-create default-first-option :reserve-keyword="false" size="small" class="ml-cp-sel" placeholder="选联系人或输入邮箱，可多选">
              <el-option v-for="p in recipientOptions" :key="p.email" :value="p.email" :label="p.label">
                <div class="ml-op"><span class="ml-op-n">{{ p.name || p.email }}</span><span class="ml-op-e">{{ p.email }}</span><span v-if="p.contact" class="ml-op-t">通讯录</span><span v-else-if="p.count" class="ml-op-t">往来 {{ p.count }}</span></div>
              </el-option>
            </el-select>
          </div>
          <div class="ml-cp-row"><span>抄送</span>
            <el-select v-model="composeCcArr" multiple filterable allow-create default-first-option :reserve-keyword="false" size="small" class="ml-cp-sel" placeholder="选填">
              <el-option v-for="p in recipientOptions" :key="p.email" :value="p.email" :label="p.label" />
            </el-select>
          </div>
        <div class="ml-cp-row"><span>主题</span><input v-model="composeSubject" class="ml-cp-in" placeholder="邮件主题（AI 起草也用它当要点）" /></div>
        <div class="ml-cp-ai">
          <el-button size="small" type="primary" plain :loading="styling" @click="aiStyleDraft">✨ AI 起草（学我历史发件风格）</el-button>
          <input v-model="composeTone" class="ml-cp-tone" placeholder="语气（选填：正式/亲切/简洁…）" />
          <span class="ml-cp-hint">会参考你已发送过的邮件来模仿你的写法</span>
        </div>
        <RichCompose ref="composeEd" v-model="composeHtml" placeholder="正文（可全屏、加 Logo / 模板）…" />
      </div>
      <template #footer>
        <el-button :loading="importing" size="small" plain @click="importTemplates">从草稿箱导入模板</el-button>
        <span class="ml-cp-sp"></span>
        <el-button size="small" @click="composeVisible = false">取消</el-button>
        <el-button type="primary" size="small" :loading="sending" :disabled="!canSend" @click="sendCompose">发送</el-button>
      </template>
    </el-dialog>
  </PageFrame>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Plus, Refresh, Search, Setting, Position, EditPen } from '@element-plus/icons-vue';
import PageFrame from '../components/common/PageFrame.vue';
import RichCompose from '../components/common/RichCompose.vue';
import { api, isElectron } from '../api/client';
import { useRouter } from 'vue-router';

interface Msg { id: string; accountId?: string; seen: boolean; subject: string; snippet: string; fromName: string; fromEmail: string; dateTs: number; category: string; verifyCode?: string; needsReply?: boolean; bucket?: string; htmlSafe?: string; unsub: { has: boolean; oneClick: boolean; http?: string; mailto?: string; done?: boolean }; body?: string; quickReplies?: { label: string; text: string }[] }

// Copilot 决策队列：按「要不要我做、多急」分桶，而非按邮件类型
const CATS = [
  { k: 'all', label: '全部' },
  { k: 'reply', label: '需回复' },
  { k: 'followup', label: '需跟进' },
  { k: 'suspicious', label: '需复核' },
  { k: 'clean', label: '可清理' },
  { k: 'fyi', label: '仅知悉' },
  { k: 'unread', label: '未读' },
];

const accounts = ref<any[]>([]);
const selAccts = ref<string[]>([]);
const multiAcct = computed(() => accounts.value.length > 1);
function acctLabelOf(id?: string) { const a = accounts.value.find((x) => x.id === id); return a ? (a.label || a.email) : '未知账号'; }
function onAcctFilter() { selected.value = new Set(); loadMessages(); }

const messages = ref<Msg[]>([]);
const category = ref('all');
const query = ref('');
const curId = ref('');
const cur = ref<Msg | null>(null);
const syncing = ref(false);
const adding = ref(false);
const replying = ref(false);
const drafting = ref(false);
const unsubLoading = ref(false);
const batchLoading = ref(false);
const manageVisible = ref(false);
const replyHtml = ref('');
function textToHtml(t: string) { return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split(/\n{2,}/).map((p) => '<p>' + p.replace(/\n/g, '<br>') + '</p>').join(''); }
function htmlToText(h: string) { const d = document.createElement('div'); d.innerHTML = h || ''; return (d.textContent || '').replace(/\n+$/, '').trim(); }
const replyHasText = computed(() => htmlToText(replyHtml.value).length > 0);
const replyToAll = ref(false);
const stats = reactive({ total: 0, unread: 0, unsubable: 0, needsReply: 0, accounts: 0 });
const digest = reactive<{ sentence: string; counts: Record<string, number>; buckets: Record<string, Msg[]> }>({ sentence: '', counts: {}, buckets: {} });

const selected = ref<Set<string>>(new Set());
const allSelected = computed(() => messages.value.length > 0 && messages.value.every((m) => selected.value.has(m.id)));
function toggleSel(id: string) { const s = new Set(selected.value); if (s.has(id)) s.delete(id); else s.add(id); selected.value = s; }
function toggleAll() { selected.value = allSelected.value ? new Set() : new Set(messages.value.map((m) => m.id)); }

const noAcctText = computed(() => '还没有邮箱账号，添加后可同步收件箱');
const emptyMsgText = computed(() => (query.value || category.value !== 'all' || selAccts.value.length ? '没有符合条件的邮件' : '收件箱是空的，点右上角同步'));
const metaText = computed(() => digest.sentence || `共 ${stats.total} 封 · 未读 ${stats.unread}`);
function catCount(k: string): number { return k === 'all' ? (stats.total || 0) : (digest.counts[k] || 0); }

function isErr(r: any): boolean { return !!(r && r.error); }

function fmtTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts); const now = new Date();
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0'); const mm = String(d.getMinutes()).padStart(2, '0');
  if (same) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function loadStats() { const r = await api.get('/mail/stats'); if (!isErr(r)) Object.assign(stats, (r as any).data); }
async function loadDigest() { const r = await api.get('/mail/digest'); if (!isErr(r)) { const d = (r as any).data; digest.sentence = d.sentence; digest.counts = d.counts; digest.buckets = d.buckets; } }
async function loadAccounts() { const r = await api.get('/mail/accounts'); if (!isErr(r)) accounts.value = (r as any).data.items || []; }
async function loadMessages() {
  const seen = category.value === 'unread' ? '0' : '';
  const cat = category.value === 'unread' ? 'all' : category.value;
  let u = '/mail/messages?category=' + encodeURIComponent(cat) + (seen ? '&seen=' + seen : '');
  if (selAccts.value.length) u += '&accountIds=' + encodeURIComponent(selAccts.value.join(','));
  if (query.value) u += '&q=' + encodeURIComponent(query.value);
  const r = await api.get(u);
  if (!isErr(r)) messages.value = (r as any).data.items || [];
}
async function reloadAll() { await Promise.all([loadAccounts(), loadMessages(), loadStats(), loadDigest()]); }

function setCat(k: string) { category.value = k; selected.value = new Set(); loadMessages(); }

async function select(id: string) {
  curId.value = id;
  const r = await api.get('/mail/messages/' + id);
  if (!isErr(r)) {
    cur.value = (r as any).data;
    if (cur.value && !cur.value.seen) { await api.post('/mail/messages/' + id + '/read', { seen: true }); const m = messages.value.find((x) => x.id === id); if (m) m.seen = true; loadStats(); }
  }
}
function closeDetail(): void {
  curId.value = '';
  cur.value = null;
}
async function toggleSeen() {
  if (!cur.value) return;
  const next = !cur.value.seen;
  await api.post('/mail/messages/' + cur.value.id + '/read', { seen: next });
  cur.value.seen = next;
  const m = messages.value.find((x) => x.id === cur.value!.id); if (m) m.seen = next;
  loadStats();
}

async function doSync() {
  if (!accounts.value.length) return;
  syncing.value = true;
  try {
    const results = await Promise.all(accounts.value.map((a) => api.post('/mail/accounts/' + a.id + '/sync', { limit: 50 })));
    let added = 0; const errs: string[] = []; let authHint: any = null;
    for (const r of results as any[]) {
      if (isErr(r)) { errs.push(r.error); if (r.likelyWrongPassword && !authHint) authHint = r; }
      else added += (r.data?.added || 0);
    }
    if (added) ElMessage.success(`同步完成，新增 ${added} 封`);
    else if (authHint) showAuthCodeGuide(authHint);
    else if (errs.length) ElMessage.error(errs[0]);
    else ElMessage.info('没有新邮件');
    await reloadAll();
  } finally { syncing.value = false; }
}
function showAuthCodeGuide(r: any) {
  const byName: Record<string, string> = { '网易邮箱': '163', '腾讯邮箱': 'qq', 'Gmail': 'gmail', '飞书邮箱': 'feishu', 'Outlook': 'outlook' };
  const pr = PRESETS.find((x) => x.k === byName[String(r.provider || '')]) || null;
  const stepsHtml = (pr?.codeSteps || []).map((s) => '<li>' + s + '</li>').join('');
  const who = r.provider || '该邮箱';
  ElMessageBox.confirm(
    '<div style="line-height:1.7">' + who + ' 拒绝了登录——大概率是填了<b>邮箱登录密码</b>，但它需要<b>「授权码 / 应用专用密码」</b>，两者不是同一个东西。</div>' +
    (stepsHtml ? '<ol style="margin:10px 0 0;padding-left:20px;line-height:1.8">' + stepsHtml + '</ol>' : ''),
    '需要授权码，不是登录密码',
    { type: 'warning', dangerouslyUseHTMLString: true, confirmButtonText: pr && pr.codeUrl ? '打开获取页面 ↗' : '知道了', cancelButtonText: '稍后再说' }
  ).then(() => { if (pr && pr.codeUrl) openExternal(pr.codeUrl); }).catch(() => { /* noop */ });
}

const addVisible = ref(false);
const provider = ref('');
const PRESETS: Array<{ k: string; label: string; imapHost?: string; imapPort?: number; smtpHost?: string; smtpPort?: number; smtpTls?: boolean; hint?: string; needsCode?: boolean; codeLabel?: string; codeSteps?: string[]; codeUrl?: string; codeUrlLabel?: string }> = [
  { k: '163', label: '网易 163', imapHost: 'imap.163.com', imapPort: 993, smtpHost: 'smtp.163.com', smtpPort: 465, hint: '要填「客户端授权码」，不是登录密码（下面有获取步骤）', needsCode: true, codeLabel: '客户端授权码', codeUrl: 'https://mail.163.com/', codeUrlLabel: '打开 163 邮箱', codeSteps: ['登录网页邮箱 → 顶部「设置」→「POP3/SMTP/IMAP」', '开启「IMAP/SMTP 服务」，按提示用手机发短信验证', '在「新增授权密码」处生成一串授权码，复制填到下面'] },
  { k: '126', label: '网易 126', imapHost: 'imap.126.com', imapPort: 993, smtpHost: 'smtp.126.com', smtpPort: 465, hint: '同 163：填「客户端授权码」，不是登录密码', needsCode: true, codeLabel: '客户端授权码', codeUrl: 'https://mail.126.com/', codeUrlLabel: '打开 126 邮箱', codeSteps: ['登录网页邮箱 → 「设置」→「POP3/SMTP/IMAP」', '开启 IMAP/SMTP 服务（手机短信验证）', '生成并复制「客户端授权密码」填到下面'] },
  { k: 'qq', label: 'QQ 邮箱', imapHost: 'imap.qq.com', imapPort: 993, smtpHost: 'smtp.qq.com', smtpPort: 465, hint: '要填 16 位「授权码」，不是 QQ 密码', needsCode: true, codeLabel: 'QQ 邮箱授权码', codeUrl: 'https://mail.qq.com/', codeUrlLabel: '打开 QQ 邮箱', codeSteps: ['登录网页邮箱 → 顶部「设置」→「账户」', '找到「POP3/IMAP/SMTP…服务」→ 开启（需手机验证）', '点「生成授权码」，把得到的 16 位授权码填到下面'] },
  { k: 'exmail', label: '腾讯企业邮箱', imapHost: 'imap.exmail.qq.com', imapPort: 993, smtpHost: 'smtp.exmail.qq.com', smtpPort: 465, hint: '企业邮箱一般直接用登录密码', needsCode: false, codeLabel: '登录密码', codeUrl: 'https://exmail.qq.com/', codeUrlLabel: '打开企业邮箱', codeSteps: ['企业邮箱通常直接填登录密码', '若管理员要求「客户端专用密码」，请按管理员指引获取'] },
  { k: 'ali', label: '阿里企业邮箱', imapHost: 'imap.mxhichina.com', imapPort: 993, smtpHost: 'smtp.mxhichina.com', smtpPort: 465, hint: '一般直接用登录密码', needsCode: false, codeLabel: '登录密码', codeUrl: 'https://mail.aliyun.com/', codeUrlLabel: '打开阿里邮箱', codeSteps: ['阿里/万网企业邮箱通常填登录密码', '如开启了两步验证，需向管理员索取客户端专用密码'] },
  { k: 'feishu', label: '飞书邮箱', imapHost: 'imap.feishu.cn', imapPort: 993, smtpHost: 'smtp.feishu.cn', smtpPort: 465, hint: '需在飞书邮箱开启 IMAP/SMTP 并获取密码', needsCode: true, codeLabel: '邮箱密码/授权码', codeUrl: 'https://www.feishu.cn/', codeUrlLabel: '打开飞书', codeSteps: ['登录飞书网页邮箱 →「设置」→「收发信设置」', '开启「IMAP/SMTP」服务', '设置或获取「邮箱密码」后填到下面'] },
  { k: 'gmail', label: 'Gmail', imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465, hint: '要填「应用专用密码」，不是登录密码', needsCode: true, codeLabel: '应用专用密码 (App Password)', codeUrl: 'https://myaccount.google.com/apppasswords', codeUrlLabel: '打开 Google 应用专用密码页', codeSteps: ['Gmail 需先开启「两步验证」才能生成', '打开 Google 账号的「应用专用密码」页面', '生成一串 16 位密码（如 abcd efgh ijkl mnop），填到下面'] },
  { k: 'outlook', label: 'Outlook / Hotmail', imapHost: 'outlook.office365.com', imapPort: 993, smtpHost: 'smtp.office365.com', smtpPort: 587, smtpTls: false, hint: '微软正停用普通密码，可能需「应用密码」；SMTP 用 587', needsCode: true, codeLabel: '应用密码（或登录密码）', codeUrl: 'https://account.live.com/proofs/manage/additional', codeUrlLabel: '打开微软账户安全设置', codeSteps: ['微软逐步停用第三方客户端的普通密码登录', '若登录失败：在微软账户开启两步验证后生成「应用密码」', '把应用密码填到下面'] },
  { k: 'custom', label: '自定义 / 其它', hint: '手动填写 IMAP / SMTP 服务器', needsCode: false, codeLabel: '密码/授权码', codeSteps: [] },
];
const providerHint = computed(() => (PRESETS.find((x) => x.k === provider.value) || {}).hint || '');
const curProvider = computed(() => PRESETS.find((x) => x.k === provider.value) || null);
const codeLabel = computed(() => curProvider.value?.codeLabel || '密码/授权码');
const router = useRouter();
function openExternal(url: string) {
  // 优先在应用内浏览器打开：会话持久（persist:browser-view），用户用账号密码登录后
  // 直接照步骤在设置页生成授权码，无需切到系统浏览器、也不用重新登录。
  if (isElectron && /^https?:\/\//i.test(url)) {
    router.push('/browser?url=' + encodeURIComponent(url));
    ElMessage.success('已在应用内浏览器打开，登录后按步骤获取授权码');
    return;
  }
  const w = window as any;
  if (w.electronAPI?.shell?.openExternal) { w.electronAPI.shell.openExternal(url); ElMessage.success('已在系统浏览器打开'); }
  else if (w.open) { w.open(url, '_blank', 'noopener,noreferrer'); ElMessage.success('已在新标签页打开'); }
  else ElMessage.warning('无法自动打开，请手动访问：' + url);
}
const acct = reactive({ email: '', label: '', imapHost: '', imapPort: 993, user: '', password: '', smtpHost: '', smtpPort: 465 });
function applyProvider(k: string) {
  const pr = PRESETS.find((x) => x.k === k);
  if (!pr || k === 'custom') return;
  acct.imapHost = pr.imapHost || '';
  acct.imapPort = pr.imapPort || 993;
  acct.smtpHost = pr.smtpHost || '';
  acct.smtpPort = pr.smtpPort || 465;
}
const DOMAIN_MAP: Array<[RegExp, string]> = [
  [/@163\.com$/i, '163'], [/@126\.com$/i, '126'], [/@yeah\.net$/i, '163'],
  [/@qq\.com$/i, 'qq'], [/@foxmail\.com$/i, 'qq'],
  [/@exmail\.qq\.com$/i, 'exmail'], [/@(?:mail\.)?aliyun\.com$/i, 'ali'], [/@mxhichina\.com$/i, 'ali'],
  [/@feishu\.cn$/i, 'feishu'], [/@larksuite\.com$/i, 'feishu'],
  [/@gmail\.com$/i, 'gmail'],
  [/@(?:outlook|hotmail|live)\.(?:com|cn)$/i, 'outlook'], [/@office365\.com$/i, 'outlook'],
];
function onEmailInput() {
  const e = String(acct.email || '').trim().toLowerCase();
  const hit = DOMAIN_MAP.find(([re]) => re.test(e));
  if (hit && provider.value !== hit[1]) { provider.value = hit[1]; applyProvider(hit[1]); }
}
function openAdd() { provider.value = ''; Object.assign(acct, { email: '', label: '', imapHost: '', imapPort: 993, user: '', password: '', smtpHost: '', smtpPort: 465 }); manageVisible.value = false; addVisible.value = true; }
async function submitAccount() {
  adding.value = true;
  try {
    const r = await api.post('/mail/accounts', { ...acct });
    if (isErr(r)) { ElMessage.error((r as any).error); return; }
    addVisible.value = false;
    await reloadAll();
    ElMessage.success('已添加，正在同步收件箱…');
    await doSync();
  } finally { adding.value = false; }
}
async function removeAcct(id: string) {
  try { await ElMessageBox.confirm('移除该邮箱账号？本地已同步的邮件会一并删除，此操作不可撤销。', '移除账号', { type: 'warning', confirmButtonText: '确认移除', cancelButtonText: '取消' }); } catch { return; }
  const r = await api.delete('/mail/accounts/' + id);
  if (!isErr(r)) { selAccts.value = selAccts.value.filter((x) => x !== id); ElMessage.success('已移除'); await reloadAll(); } else ElMessage.error((r as any).error);
}

function pickReply(text: string) { replyHtml.value = textToHtml(text); }

// —— 写新邮件 ——
const composeVisible = ref(false);
const composeEd = ref<any>(null);
const composeFrom = ref('');
const composeToArr = ref<string[]>([]);
const composeCcArr = ref<string[]>([]);
const recipients = ref<any[]>([]);
let recipientsLoaded = false;
async function loadRecipients() {
  if (recipientsLoaded) return;
  try { const r = await api.get('/mail/recipients'); const items = ((r as any).data && (r as any).data.items) || []; recipients.value = items; recipientsLoaded = true; } catch { /* 拉不到不影响手输 */ }
}
const recipientOptions = computed(() => recipients.value.map((p: any) => ({
  email: p.email, name: p.name, contact: !!p.contact, count: p.count || 0,
  label: p.name ? p.name + ' <' + p.email + '>' : p.email,
})));
const composeSubject = ref('');
const composeHtml = ref('');
const sending = ref(false);
const importing = ref(false);
const styling = ref(false);
const composeTone = ref('');
async function aiStyleDraft() {
  styling.value = true;
  try {
    const toName = composeToArr.value.map((e) => { const hit = recipients.value.find((r: any) => r.email === e); return (hit && hit.name) || e; }).join(', ');
    const r = await api.post('/mail/compose-style', { topic: composeSubject.value, toName, tone: composeTone.value });
    const d = (r as any).data || {};
    if (r && (r as any).ok && d.draft) { composeEd.value?.insertHtml(textToHtml(d.draft)); ElMessage.success(d.source === 'ai' ? (d.exampleCount ? `已学你 ${d.exampleCount} 封历史邮件起草，可编辑后发送` : '已按风格起草，可编辑后发送') : '已填入模板（先发送过邮件后，AI 会学你的写法）'); }
    else ElMessage.error(d.error || (r as any).error || '起草失败');
  } finally { styling.value = false; }
}
const canSend = computed(() => composeToArr.value.some((e) => String(e).includes('@')) && (htmlToText(composeHtml.value).length > 0 || composeSubject.value.trim().length > 0));
function openCompose() { if (!accounts.value.length) { ElMessage.warning('请先添加邮箱账号'); return; } loadRecipients(); composeFrom.value = composeFrom.value || (accounts.value[0] && accounts.value[0].id) || ''; composeVisible.value = true; }
async function sendCompose() {
  sending.value = true;
  try {
    const r = await api.post('/mail/send', { accountId: composeFrom.value, to: composeToArr.value.filter((e) => String(e).includes('@')).join(', '), cc: composeCcArr.value.filter((e) => String(e).includes('@')).join(', '), subject: composeSubject.value, html: composeHtml.value });
    const d = (r as any).data || {};
    if (r && (r as any).ok) { ElMessage.success('已发送'); composeVisible.value = false; composeToArr.value = []; composeCcArr.value = []; composeSubject.value = ''; composeHtml.value = ''; composeEd.value?.clear(); recipientsLoaded = false; loadRecipients(); }
    else ElMessage.error(d.error || (r as any).error || '发送失败');
  } finally { sending.value = false; }
}
async function importTemplates() {
  const id = composeFrom.value || (accounts.value[0] && accounts.value[0].id);
  if (!id) { ElMessage.warning('先选一个发信账号'); return; }
  importing.value = true;
  try {
    const r = await api.post('/mail/accounts/' + id + '/templates/import', { folder: 'Drafts', limit: 30 });
    const d = (r as any).data || {};
    if (r && (r as any).ok && Array.isArray(d.templates)) {
      if (!d.templates.length) { ElMessage.info('草稿箱里没找到可导入的模板'); return; }
      const cur = JSON.parse(localStorage.getItem('yz_mail_custom_tpl') || '[]');
      const base = Array.isArray(cur) ? cur : [];
      for (const t of d.templates) { if (!base.some((x: any) => x.name === t.name)) base.push({ name: t.name, html: t.html }); }
      localStorage.setItem('yz_mail_custom_tpl', JSON.stringify(base.slice(0, 60)));
      composeEd.value?.reload();
      ElMessage.success(`已导入 ${d.templates.length} 个模板（在「模板 ▾ → 我的模板」），文件夹：${d.folder}`);
    } else ElMessage.error(d.error || (r as any).error || '导入失败');
  } finally { importing.value = false; }
}
async function aiDraft() {
  if (!cur.value) return;
  drafting.value = true;
  try {
    const r = await api.post('/mail/messages/' + cur.value.id + '/draft', {});
    const d = (r as any).data || {};
    if (d.draft) { replyHtml.value = textToHtml(d.draft); ElMessage.success(d.source === 'ai' ? '已按口吻起草，可编辑后发送' : '已填入建议草稿'); }
    else ElMessage.error(d.error || '起草失败');
  } finally { drafting.value = false; }
}
async function doReply() {
  if (!cur.value) return;
  replying.value = true;
  try {
    const r = await api.post('/mail/messages/' + cur.value.id + '/reply', { html: replyHtml.value, text: htmlToText(replyHtml.value), toAll: replyToAll.value });
    const d = (r as any).data || {};
    if (r && (r as any).ok) { ElMessage.success('已发送'); replyHtml.value = ''; }
    else ElMessage.error(d.error || (r as any).error || '发送失败');
  } finally { replying.value = false; }
}

async function doUnsub() {
  if (!cur.value) return;
  try { await ElMessageBox.confirm('向退订地址发起一键退订请求？', '一键退订', { type: 'info', confirmButtonText: '退订', cancelButtonText: '取消' }); } catch { return; }
  unsubLoading.value = true;
  try {
    const r = await api.post('/mail/messages/' + cur.value.id + '/unsubscribe', {});
    const d = (r as any).data || {};
    if (r && (r as any).ok) ElMessage.success('退订请求已发出');
    else ElMessage.error(d.error || '退订失败');
  } finally { unsubLoading.value = false; }
}
function openManualUnsub() {
  if (!cur.value) return;
  const u = cur.value.unsub || {};
  const lines: string[] = [];
  if (u.http) lines.push('网页退订链接：' + u.http);
  if (u.mailto) lines.push('邮件退订：' + u.mailto);
  ElMessageBox.alert(lines.join('\n') || '未找到退订入口', '退订指引', { confirmButtonText: '知道了' });
}

async function batchUnsub() {
  const ids = [...selected.value];
  if (!ids.length) return;
  try { await ElMessageBox.confirm(`对已选 ${ids.length} 封邮件执行退订？支持一键的将自动发送，mailto 的会代发退订信，其余汇总退订链接给你。`, '批量退订', { type: 'warning', confirmButtonText: '开始退订', cancelButtonText: '取消' }); } catch { return; }
  batchLoading.value = true;
  try {
    const r = await api.post('/mail/messages/unsubscribe-batch', { ids });
    const d = (r as any).data || {};
    const s = d.summary || {};
    const results: any[] = d.results || [];
    ElMessage.success(`退订处理：一键 ${s.oneclick || 0} · 代发退订信 ${s.mailto || 0} · 需手动 ${s.manual || 0}`);
    const manual = results.filter((x) => x.mode === 'manual' && x.url);
    if (manual.length) ElMessageBox.alert(manual.map((x) => (x.subject || '') + '\n' + x.url).join('\n\n'), '需手动打开的退订链接', { confirmButtonText: '知道了' });
    selected.value = new Set();
    await reloadAll();
  } finally { batchLoading.value = false; }
}

onMounted(reloadAll);
</script>

<style scoped>
.ml-toolbar { display: flex; align-items: center; gap: 12px; width: 100%; flex-wrap: wrap; }
.ml-wrap { display: flex; flex-direction: column; height: 100%; min-height: 0; gap: 10px; }
.ml-digest { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 12px; background: var(--el-color-primary-light-9); border: 1px solid var(--el-color-primary-light-7); font-size: 13.5px; }
.ml-digest-ic { font-size: 16px; }
.ml-digest-txt { color: var(--el-text-color-primary); line-height: 1.5; }
.ml-digest-cta { margin-left: 8px; border: 1px solid var(--el-color-primary); background: var(--el-color-primary); color: #fff; border-radius: 8px; padding: 4px 12px; font-size: 12.5px; cursor: pointer; white-space: nowrap; }
.ml-digest-cta.warn { border-color: var(--el-color-danger); background: var(--el-color-danger); }
.ml-seg-n { margin-left: 5px; font-size: 11px; opacity: .85; }
.ml-seg-btn.warn:not(.on) { color: var(--el-color-danger); }
.ml-seg-btn.warn.on { background: var(--el-color-danger); }
.ml-acct-sel { width: 200px; flex: 0 0 auto; }
.ml-search { max-width: 280px; flex: 1 1 200px; }
.ml-meta { color: var(--el-text-color-secondary); font-size: 13px; white-space: nowrap; margin-left: auto; }
.ml-seg { display: inline-flex; gap: 2px; padding: 3px; background: var(--el-fill-color-light); border-radius: 10px; flex-wrap: wrap; }
.ml-seg-btn { border: 0; background: transparent; color: var(--el-text-color-regular); padding: 5px 11px; border-radius: 7px; cursor: pointer; font-size: 13px; line-height: 1; transition: background .15s, color .15s; }
.ml-seg-btn:hover { color: var(--el-text-color-primary); }
.ml-seg-btn.on { background: var(--el-color-primary); color: #fff; }

.ml-body { display: flex; gap: 0; flex: 1; min-height: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 12px; overflow: hidden; background: var(--el-bg-color); }
.ml-list { width: 380px; flex: 0 0 auto; overflow-y: auto; border-right: 1px solid var(--el-border-color-lighter); display: flex; flex-direction: column; }
/* 空态在列表列内垂直撑满居中（2026-12-29 空间审计：顶部一小坨+下方整列空白） */
.ml-list > .el-empty { flex: 1; display: flex; flex-direction: column; justify-content: center; }
.ml-detail > .el-empty { min-height: 100%; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; }
.ml-selbar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: var(--el-bg-color); border-bottom: 1px solid var(--el-border-color-lighter); font-size: 12.5px; color: var(--el-text-color-secondary); }
.ml-selall { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.ml-selcount { margin-right: auto; }
.ml-tip { padding: 20px; color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
.ml-item { display: flex; align-items: flex-start; gap: 8px; padding: 11px 12px; border-bottom: 1px solid var(--el-border-color-lighter); }
.ml-item:hover { background: var(--el-fill-color-light); }
.ml-item.active { background: var(--el-color-primary-light-9); }
.ml-check { margin-top: 3px; width: 15px; height: 15px; flex: 0 0 auto; cursor: pointer; accent-color: var(--el-color-primary); }
.ml-item-main { flex: 1; min-width: 0; cursor: pointer; }
.ml-item-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.ml-from { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-item.unread .ml-from::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--el-color-primary); margin-right: 6px; vertical-align: middle; }
.ml-time { color: var(--el-text-color-secondary); font-size: 12px; flex: 0 0 auto; }
.ml-subj { font-size: 13.5px; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--el-text-color-primary); }
.ml-snip { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ml-badges { margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap; }
.ml-acct-tag { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }

.ml-detail { flex: 1; min-width: 0; overflow-y: auto; padding: 18px 22px; }
.ml-detail-back { display: none; }
.ml-d-title { font-size: 17px; font-weight: 700; }
.ml-d-from { margin-top: 8px; font-size: 13px; color: var(--el-text-color-regular); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ml-d-mail { color: var(--el-text-color-secondary); }
.ml-d-date { color: var(--el-text-color-secondary); margin-left: auto; }
.ml-d-acct { color: var(--el-text-color-secondary); font-size: 12.5px; margin: 4px 0 8px; }
.ml-d-acct b { color: var(--el-text-color-regular); font-weight: 600; }
.ml-code { margin-top: 12px; padding: 10px 14px; background: var(--el-color-danger-light-9); border-radius: 10px; font-size: 15px; }
.ml-code b { font-size: 18px; letter-spacing: 1px; }
.ml-d-acts { margin-top: 14px; display: flex; gap: 8px; flex-wrap: wrap; }
.ml-d-body { margin-top: 14px; white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 14px; line-height: 1.6; color: var(--el-text-color-primary); }
.ml-d-html { margin-top: 14px; font-size: 14px; line-height: 1.7; color: var(--el-text-color-primary); word-break: break-word; }
.ml-d-html :deep(p) { margin: 0 0 10px; }
.ml-d-html :deep(a) { color: var(--el-color-primary); text-decoration: none; word-break: break-all; }
.ml-d-html :deep(a:hover) { text-decoration: underline; }
.ml-d-html :deep(img) { max-width: 100%; height: auto; border-radius: 6px; margin: 4px 0; }
.ml-d-html :deep(table) { border-collapse: collapse; max-width: 100%; }
.ml-d-html :deep(td), .ml-d-html :deep(th) { border: 1px solid var(--el-border-color-lighter); padding: 4px 8px; }
.ml-d-html :deep(h1), .ml-d-html :deep(h2), .ml-d-html :deep(h3) { margin: 12px 0 8px; font-size: 16px; font-weight: 700; }
.ml-d-html :deep(ul), .ml-d-html :deep(ol) { margin: 0 0 10px; padding-left: 22px; }
.ml-d-html :deep(blockquote) { margin: 8px 0; padding-left: 12px; border-left: 3px solid var(--el-border-color); color: var(--el-text-color-secondary); }
.ml-d-html :deep(hr) { border: 0; border-top: 1px solid var(--el-border-color-lighter); margin: 12px 0; }
.ml-reply { margin-top: 18px; border-top: 1px solid var(--el-border-color-lighter); padding-top: 14px; }
.ml-cp { display: flex; flex-direction: column; gap: 10px; }
.ml-cp-row { display: flex; align-items: center; gap: 10px; }
.ml-cp-row > span { width: 56px; flex: none; font-size: 13px; color: var(--el-text-color-secondary); }
.ml-cp-in { flex: 1; border: 1px solid var(--el-border-color); border-radius: 6px; padding: 7px 10px; font-size: 14px; background: var(--color-bg, #ffffff); color: var(--el-text-color-primary); outline: none; }
.ml-cp-sel { flex: 1; min-width: 0; }
.ml-op { display: flex; align-items: center; gap: 8px; }
.ml-op-n { font-size: 13px; color: var(--el-text-color-primary); max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-op-e { font-size: 12px; color: var(--el-text-color-secondary); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-op-t { font-size: 11px; padding: 1px 6px; border-radius: 8px; background: var(--color-bg, #f2f3f5); color: var(--el-text-color-regular); flex: none; }
.ml-cp-in:focus { border-color: var(--el-color-primary); }
.ml-cp-sp { flex: 1; }
.ml-cp-ai { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 2px 0 2px 66px; }
.ml-cp-tone { flex: 1; min-width: 140px; border: 1px solid var(--el-border-color); border-radius: 6px; padding: 6px 10px; font-size: 13px; background: var(--color-bg, #ffffff); color: var(--el-text-color-primary); outline: none; }
.ml-cp-tone:focus { border-color: var(--el-color-primary); }
.ml-cp-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.ml-reply-tips { font-size: 13px; color: var(--el-text-color-secondary); margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ml-reply-chips { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.ml-reply-foot { margin-top: 10px; display: flex; align-items: center; justify-content: space-between; }

.ml-mgmt-empty { padding: 18px; text-align: center; color: var(--el-text-color-secondary); }
.ml-mgmt-row { display: flex; align-items: center; gap: 10px; padding: 10px 4px; border-bottom: 1px solid var(--el-border-color-lighter); }
.ml-adot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.ml-adot.ok { background: var(--el-color-success); }
.ml-adot.bad { background: var(--el-color-danger); }
.ml-adot.wait { background: var(--el-color-info); }
.ml-mgmt-info { flex: 1; min-width: 0; }
.ml-mgmt-label { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-mgmt-sub { font-size: 12px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ml-w { width: 100%; }
.ml-hint { margin: -6px 0 12px 96px; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.ml-form :deep(.el-select) { width: 100%; }

.ml-code-help { margin: 0 0 14px 96px; padding: 12px 14px; background: var(--el-color-warning-light-9); border: 1px solid var(--el-color-warning-light-7); border-radius: 10px; }
.ml-code-warn { font-size: 13px; color: var(--el-text-color-primary); line-height: 1.6; }
.ml-code-warn b { color: var(--el-color-warning-dark-2); }
.ml-code-steps { margin: 8px 0 12px; padding-left: 22px; font-size: 12.5px; line-height: 1.8; color: var(--el-text-color-regular); }
.ml-code-steps li { margin: 2px 0; }
</style>

<style>
/* 移动端邮件：列表与正文改为单页切换，不再让 380px 列表把正文挤出屏幕。 */
.platform-mobile .mail-page .pf-header { padding-top: 8px; }
.platform-mobile .mail-page .pf-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.platform-mobile .mail-page .pf-actions .el-button {
  width: 100%;
  margin: 0;
  padding: 0 6px;
  font-size: 12px;
}
.platform-mobile .ml-toolbar { gap: 8px; }
.platform-mobile .ml-acct-sel,
.platform-mobile .ml-search {
  width: 100%;
  max-width: none;
  flex: 1 1 100%;
}
.platform-mobile .ml-meta { margin-left: 0; white-space: normal; }
.platform-mobile .ml-seg {
  width: 100%;
  flex-wrap: nowrap;
  overflow-x: auto;
  padding: 3px;
}
.platform-mobile .ml-seg-btn {
  min-height: 36px;
  flex: none;
  padding: 0 12px;
}
.platform-mobile .ml-digest { flex-wrap: wrap; padding: 10px; }
.platform-mobile .ml-body {
  flex-direction: column;
  min-height: 0;
}
.platform-mobile .ml-list {
  width: 100%;
  flex: 1 1 auto;
  border-right: 0;
}
.platform-mobile .ml-wrap.has-detail .ml-list { display: none; }
.platform-mobile .ml-detail {
  display: none;
  width: 100%;
  flex: 1 1 auto;
  padding: 14px;
}
.platform-mobile .ml-wrap.has-detail .ml-detail { display: block; }
.platform-mobile .ml-detail-back {
  display: inline-flex;
  min-height: 40px;
  align-items: center;
  gap: 5px;
  margin: 0 0 12px;
  padding: 0 10px 0 4px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 650;
}
.platform-mobile .ml-detail-back:active { background: var(--color-surface-hover); }
.platform-mobile .ml-cp-ai { padding-left: 0; }
.platform-mobile .ml-hint,
.platform-mobile .ml-code-help { margin-left: 0; }
</style>
