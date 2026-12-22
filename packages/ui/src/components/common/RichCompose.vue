<template>
  <Teleport to="body" :disabled="!fs">
  <div class="rc" :class="{ 'rc-fs': fs }">
    <div class="rc-bar">
      <button class="rc-b" title="加粗" @mousedown.prevent="exec('bold')"><b>B</b></button>
      <button class="rc-b" title="斜体" @mousedown.prevent="exec('italic')"><i>I</i></button>
      <button class="rc-b" title="下划线" @mousedown.prevent="exec('underline')"><u>U</u></button>
      <span class="rc-sep"></span>
      <button class="rc-b" title="项目符号" @mousedown.prevent="exec('insertUnorderedList')">•≡</button>
      <button class="rc-b" title="编号列表" @mousedown.prevent="exec('insertOrderedList')">1.</button>
      <button class="rc-b" title="链接" @mousedown.prevent="addLink()">🔗</button>
      <button class="rc-b" title="插入图片 / 公司 Logo" @mousedown.prevent="openImg()">🖼</button>
      <button class="rc-b" title="清除格式" @mousedown.prevent="exec('removeFormat')">⌫</button>
      <span class="rc-grow"></span>
      <button class="rc-b" :title="fs ? '退出全屏' : '全屏编辑'" @mousedown.prevent="fs = !fs">{{ fs ? '⤡ 收起' : '⤢ 全屏' }}</button>
      <span class="rc-sep"></span>
      <div class="rc-tpl-wrap">
        <button class="rc-b rc-tpl" @mousedown.prevent="tplOpen = !tplOpen">模板 ▾</button>
        <div v-if="tplOpen" class="rc-menu" @mousedown.stop>
          <div v-for="t in templates" :key="t.name" class="rc-mi" @click="applyTemplate(t)">{{ t.name }}</div>
          <template v-if="customs.length">
            <div class="rc-mdiv"></div>
            <div class="rc-mgrp">我的模板</div>
            <div v-for="c in customs" :key="c.name" class="rc-mi" @click="applyCustom(c)">
              {{ c.name }}<span class="rc-del" @click.stop="delCustom(c.name)">✕</span>
            </div>
          </template>
          <div class="rc-mdiv"></div>
          <div class="rc-mi rc-set" @click="saveCustom()">＋ 把当前内容存为模板</div>
          <div class="rc-mi rc-set" @click="openSettings()">⚙ 公司签名 / Logo</div>
        </div>
      </div>
    </div>

    <div
      ref="ed"
      class="rc-ed"
      contenteditable="true"
      :data-ph="placeholder"
      @input="onInput"
      @blur="onInput"
    ></div>

    <div v-if="fs" class="rc-fsbar">
      <button class="rc-btn" @click="fs = false">完成</button>
      <button class="rc-btn rc-ghost" @click="fs = false">收起全屏</button>
    </div>

    <!-- 图片 URL -->
    <div v-if="imgOpen" class="rc-pop">
      <input v-model="imgUrl" class="rc-in" placeholder="图片 https 地址（公司 Logo 链接）" />
      <button class="rc-btn" @click="insertImg()">插入</button>
      <button class="rc-btn rc-ghost" @click="imgOpen=false">取消</button>
    </div>

    <!-- 公司设置 -->
    <div v-if="setOpen" class="rc-pop rc-pop-set">
      <div class="rc-row"><span>公司名称/署名</span><input v-model="cfg.name" class="rc-in" placeholder="例：张三 · 蓝海科技 市场部" /></div>
      <div class="rc-row"><span>Logo URL</span><input v-model="cfg.logo" class="rc-in" placeholder="https://…/logo.png（可留空）" /></div>
      <div class="rc-row"><span>联系电话</span><input v-model="cfg.phone" class="rc-in" placeholder="选填" /></div>
      <button class="rc-btn" @click="saveSettings()">保存</button>
      <button class="rc-btn rc-ghost" @click="setOpen=false">取消</button>
    </div>
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, watch } from 'vue';

const props = defineProps<{ modelValue?: string; placeholder?: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();

const ed = ref<HTMLElement | null>(null);
const fs = ref(false);
const tplOpen = ref(false);
const imgOpen = ref(false);
const imgUrl = ref('');
const setOpen = ref(false);

const CFG_KEY = 'yz_mail_company_cfg';
const CUSTOM_KEY = 'yz_mail_custom_tpl';
const customs = ref<{ name: string; html: string }[]>([]);
function loadCustoms() { try { const a = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]'); customs.value = Array.isArray(a) ? a : []; } catch {} }
loadCustoms();
function persistCustoms() { try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs.value)); } catch {} }
function saveCustom() {
  const html = ed.value?.innerHTML || '';
  if (htmlToTextLocal(html).length === 0) { tplOpen.value = false; return; }
  const name = window.prompt('给这个模板起个名字');
  if (!name) return;
  const i = customs.value.findIndex((c) => c.name === name);
  if (i >= 0) customs.value[i] = { name, html }; else customs.value.push({ name, html });
  persistCustoms(); tplOpen.value = false;
}
function applyCustom(c: { name: string; html: string }) { if (ed.value) ed.value.innerHTML = c.html; tplOpen.value = false; sync(); ed.value?.focus(); }
function delCustom(name: string) { customs.value = customs.value.filter((c) => c.name !== name); persistCustoms(); }
function htmlToTextLocal(h: string) { const d = document.createElement('div'); d.innerHTML = h || ''; return (d.textContent || '').trim(); }
const cfg = reactive({ name: '', logo: '', phone: '' });
try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch {}

// 转义文本，避免把用户签名里的尖括号当标签
function esc(s: string) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function logoHtml() {
  return cfg.logo && /^https:\/\//i.test(cfg.logo)
    ? `<p><img src="${cfg.logo.replace(/"/g, '')}" alt="logo" style="max-width:160px;height:auto"></p>`
    : '';
}
function signBlock() {
  const lines = [cfg.name, cfg.phone].filter(Boolean).map((x) => `<div>${esc(x)}</div>`).join('');
  return lines ? `<p><br></p><p style="color:#888;font-size:13px">${lines}</p>` : '';
}

const templates = [
  { name: '正式回复', html: () => `${logoHtml()}<p>您好：</p><p>感谢您的来信。</p><p>关于您提到的事项，我们的答复如下：</p><ul><li></li></ul>${signBlock()}` },
  { name: '感谢 / 确认', html: () => `${logoHtml()}<p>您好：</p><p>已收到，非常感谢您的支持与配合！</p>${signBlock()}` },
  { name: '婉拒', html: () => `${logoHtml()}<p>您好：</p><p>感谢您的邀请。经慎重考虑，我们暂时无法参与此次合作，望谅解。</p><p>期待未来有机会再合作。</p>${signBlock()}` },
  { name: '报价 / 方案', html: () => `${logoHtml()}<p>您好：</p><p>附上我们的方案与报价要点：</p><ul><li>项目范围：</li><li>交付时间：</li><li>费用：</li></ul><p>如需进一步沟通请随时告知。</p>${signBlock()}` },
];

function sync() { if (ed.value) emit('update:modelValue', ed.value.innerHTML); }
function onInput() { sync(); }

function exec(cmd: string, val?: string) {
  ed.value?.focus();
  try { document.execCommand(cmd, false, val); } catch {}
  sync();
}
function addLink() {
  const url = window.prompt('链接地址（http/https）');
  if (url && /^https?:\/\//i.test(url)) exec('createLink', url);
}
function openImg() { imgUrl.value = cfg.logo || ''; imgOpen.value = true; }
function insertImg() {
  const u = imgUrl.value.trim();
  if (/^https:\/\//i.test(u)) { ed.value?.focus(); exec('insertImage', u); }
  imgOpen.value = false;
}
function applyTemplate(t: { name: string; html: () => string }) {
  ed.value!.innerHTML = t.html();
  tplOpen.value = false;
  sync();
  ed.value?.focus();
}
function openSettings() { tplOpen.value = false; setOpen.value = true; }
function saveSettings() {
  try { localStorage.setItem(CFG_KEY, JSON.stringify({ name: cfg.name, logo: cfg.logo, phone: cfg.phone })); } catch {}
  setOpen.value = false;
}

function setHtml(v: string) { if (ed.value && ed.value.innerHTML !== v) ed.value.innerHTML = v || ''; }

onMounted(() => { setHtml(props.modelValue || ''); });
watch(() => props.modelValue, (v) => { if ((v || '') !== (ed.value?.innerHTML || '')) setHtml(v || ''); });

defineExpose({ focus: () => ed.value?.focus(), clear: () => { if (ed.value) ed.value.innerHTML = ''; sync(); }, reload: loadCustoms, insertHtml: (h: string) => { if (ed.value) { ed.value.innerHTML = h; sync(); } } });
</script>

<style scoped>
.rc { border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--color-surface); }
.rc-bar { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; padding: 6px 8px; border-bottom: 1px solid var(--el-border-color-lighter); background: #f2f3f5; border-radius: 8px 8px 0 0; }
.rc-b { border: none; background: transparent; cursor: pointer; color: var(--el-text-color-regular); font-size: 13px; padding: 3px 7px; border-radius: 6px; line-height: 1; }
.rc-b:hover { background: var(--el-fill-color); }
.rc-sep { width: 1px; height: 16px; background: var(--el-border-color); margin: 0 4px; }
.rc-tpl-wrap { position: relative; }
.rc-menu { position: absolute; top: calc(100% + 4px); right: 0; left: auto; z-index: 30; min-width: 168px; max-width: 280px; background: var(--color-surface); border: 1px solid var(--el-border-color); border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,.18); padding: 4px; margin-top: 4px; }
.rc-mi { padding: 7px 10px; font-size: 13px; color: var(--el-text-color-regular); border-radius: 6px; cursor: pointer; white-space: nowrap; }
.rc-mi:hover { background: var(--el-fill-color); }
.rc-set { color: var(--el-color-primary); }
.rc-mgrp { padding: 4px 10px; font-size: 12px; color: var(--el-text-color-secondary); }
.rc-del { float: right; color: var(--el-text-color-placeholder); padding: 0 2px; }
.rc-del:hover { color: var(--el-color-danger); }
.rc-mdiv { height: 1px; background: var(--el-border-color-lighter); margin: 4px 2px; }
.rc-ed { min-height: 120px; max-height: 320px; overflow-y: auto; padding: 10px 12px; font-size: 14px; line-height: 1.6; color: var(--el-text-color-primary); outline: none; }
.rc-grow { flex: 1; }
/* 全屏模式：占满视口，编辑区自适应撑高 */
.rc.rc-fs { position: fixed; inset: 0; z-index: 3000; display: flex; flex-direction: column; border: none; border-radius: 0; background: #f6f7f9; }
.rc.rc-fs .rc-bar { background: #eceef1; }
.rc.rc-fs .rc-ed { flex: 1; min-height: 0; max-height: none; padding: 22px clamp(16px, 8vw, 140px); font-size: 15px; background: #f6f7f9; color: #1f2329; }
.rc.rc-fs .rc-fsbar { background: #eceef1; }
[data-theme="dark"] .rc.rc-fs { background: #15171c; }
[data-theme="dark"] .rc.rc-fs .rc-bar { background: #1e2128; }
[data-theme="dark"] .rc.rc-fs .rc-ed { background: #15171c; color: #e6eaf2; }
[data-theme="dark"] .rc.rc-fs .rc-fsbar { background: #1e2128; }
.rc-fsbar { display: flex; gap: 10px; justify-content: flex-end; padding: 10px 16px; border-top: 1px solid var(--el-border-color-lighter); background: #f6f7f9; }
.rc-ed:empty:before { content: attr(data-ph); color: var(--el-text-color-placeholder); }
.rc-ed :deep(img) { max-width: 100%; height: auto; }
.rc-pop { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--el-border-color-lighter); background: #f6f7f9; }
.rc-pop-set { flex-direction: column; align-items: stretch; gap: 8px; }
.rc-row { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--el-text-color-secondary); }
.rc-row span { width: 92px; flex: none; }
.rc-in { flex: 1; border: 1px solid var(--el-border-color); border-radius: 6px; padding: 6px 8px; font-size: 13px; background: var(--color-surface); color: var(--el-text-color-primary); outline: none; }
.rc-in:focus { border-color: var(--el-color-primary); }
.rc-btn { border: none; background: var(--el-color-primary); color: #fff; border-radius: 6px; padding: 6px 12px; font-size: 13px; cursor: pointer; }
.rc-ghost { background: transparent; color: var(--el-text-color-secondary); }
/* 深色主题：内联编辑器/菜单/浮层/输入框统一不透明，避免玻璃透出底下内容 */
[data-theme="dark"] .rc { background: #171a21; }
[data-theme="dark"] .rc-bar { background: #1e2128; }
[data-theme="dark"] .rc-ed { background: #171a21; color: #e6eaf2; }
[data-theme="dark"] .rc-menu { background: #1e2128; }
[data-theme="dark"] .rc-pop, [data-theme="dark"] .rc-fsbar { background: #15171c; }
[data-theme="dark"] .rc-in { background: #101216; color: #e6eaf2; }
</style>
