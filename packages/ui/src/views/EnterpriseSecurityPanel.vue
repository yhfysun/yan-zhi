<script setup lang="ts">
/**
 * 企业安全设置 + 快捷入口管理（2026-12-19，融入百智办公 B5/B3）。
 *
 * 安全设置：管理员聚合控制普通成员能否加模型/建技能/建规则/分享/连外部 MCP。
 * 快捷入口：配置输入框下方的高频场景卡片（海报/PPT/记账…），可设可见范围。
 */
import { onMounted, ref } from 'vue';
import { api } from '../api/client';
import PageFrame from '../components/common/PageFrame.vue';
import { Plus, Trash2, Lock } from 'lucide-vue-next';

// ── 安全设置 ──
const security = ref({
  member_add_model: true, member_create_skill: true, member_create_rule: true,
  member_share: true, allow_mcp_external: true,
});
const SEC_ITEMS = [
  { k: 'member_add_model', label: '成员可添加模型', hint: '关闭后只有管理员能新增模型配置' },
  { k: 'member_create_skill', label: '成员可创建技能/快捷入口', hint: '关闭后成员不能自建技能与场景卡片' },
  { k: 'member_create_rule', label: '成员可创建规则', hint: '关闭后规则统一由管理员维护' },
  { k: 'member_share', label: '成员可分享资源', hint: '关闭后不能把配置共享给他人' },
  { k: 'allow_mcp_external', label: '允许连接外部 MCP', hint: '关闭后不能新增外部连接器（安全收口）' },
];
const secSaving = ref(false);

async function loadSecurity() {
  const r = await api.get('/api/admin/enterprise/security');
  if (!('error' in r)) security.value = { ...security.value, ...(r as any).data };
}
async function saveSecurity() {
  secSaving.value = true;
  await api.put('/api/admin/enterprise/security', security.value);
  secSaving.value = false;
}

// ── 快捷入口 ──
const actions = ref<any[]>([]);
const showAdd = ref(false);
const af = ref({ label: '', prompt: '', icon: '✨', mode: '', visibleScope: 'owner' });

async function loadActions() {
  const r = await api.get('/api/admin/enterprise/quick-actions');
  if (!('error' in r)) actions.value = (r as any).data || [];
}
async function add() {
  if (!af.value.label.trim() || !af.value.prompt.trim()) return;
  await api.post('/api/admin/enterprise/quick-actions', af.value);
  af.value = { label: '', prompt: '', icon: '✨', mode: '', visibleScope: 'owner' };
  showAdd.value = false;
  await loadActions();
}
async function remove(a: any) { await api.delete(`/api/admin/enterprise/quick-actions/${a.id}`); await loadActions(); }
async function toggle(a: any) { await api.patch(`/api/admin/enterprise/quick-actions/${a.id}`, { enabled: !a.enabled }); await loadActions(); }

onMounted(() => { loadSecurity(); loadActions(); });
</script>

<template>
  <PageFrame title="安全与入口" subtitle="管控成员能力，配置输入框下方的场景快捷入口" compact>
    <!-- 安全设置 -->
    <section class="es-card">
      <div class="es-h"><Lock :size="15" /> 成员能力管控</div>
      <div class="es-grid">
        <label v-for="it in SEC_ITEMS" :key="it.k" class="es-toggle">
          <div class="es-tl"><span>{{ it.label }}</span><small>{{ it.hint }}</small></div>
          <input type="checkbox" v-model="(security as any)[it.k]" />
        </label>
      </div>
      <button class="es-btn primary" :disabled="secSaving" @click="saveSecurity">{{ secSaving ? '保存中…' : '保存安全设置' }}</button>
    </section>

    <!-- 快捷入口 -->
    <section class="es-card">
      <div class="es-h">
        <span>输入框快捷入口</span>
        <button class="es-btn primary sm" @click="showAdd = !showAdd"><Plus :size="14" /> 新增卡片</button>
      </div>

      <div v-if="showAdd" class="es-add">
        <input v-model="af.icon" class="es-icon" placeholder="图标" />
        <input v-model="af.label" placeholder="卡片名称（如：做海报）" />
        <input v-model="af.prompt" class="es-full" placeholder="点击后填入输入框的内容 / 指令" />
        <div class="es-add2">
          <select v-model="af.visibleScope">
            <option value="owner">仅自己</option>
            <option value="all">全员可见</option>
          </select>
          <input v-model="af.mode" placeholder="触发模式（可选，如 clip）" />
          <button class="es-btn primary sm" @click="add">保存</button>
        </div>
      </div>

      <div class="es-list">
        <div v-for="a in actions" :key="a.id" class="es-item">
          <span class="es-aicon">{{ a.icon || '✨' }}</span>
          <div class="es-ainfo">
            <div class="es-alabel">{{ a.label }}</div>
            <div class="es-aprompt">{{ a.prompt }}</div>
          </div>
          <div class="es-aops">
            <button class="es-btn sm" @click="toggle(a)">{{ a.enabled ? '停用' : '启用' }}</button>
            <button class="es-btn sm danger" @click="remove(a)"><Trash2 :size="13" /></button>
          </div>
        </div>
        <div v-if="!actions.length" class="es-empty">还没有快捷入口卡片。</div>
      </div>
    </section>
  </PageFrame>
</template>

<style scoped>
.es-card { background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: 14px; padding: 16px; margin-bottom: 14px; max-width: 820px; }
.es-h { display: flex; align-items: center; gap: 6px; justify-content: space-between; font-size: 15px; font-weight: 600; margin-bottom: 12px; }
.es-grid { display: flex; flex-direction: column; gap: 10px; }
.es-toggle { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-bg); cursor: pointer; }
.es-tl { display: flex; flex-direction: column; }
.es-tl span { font-size: 14px; }
.es-tl small { font-size: 12px; color: var(--color-text-secondary); }
.es-toggle input { width: 18px; height: 18px; cursor: pointer; }
.es-btn { display: inline-flex; align-items: center; gap: 4px; padding: 8px 16px; border-radius: 9px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); cursor: pointer; font-size: 14px; }
.es-btn.sm { padding: 5px 10px; font-size: 13px; }
.es-btn.primary { background: var(--color-primary, #5a78ff); color: #fff; border-color: transparent; margin-top: 12px; }
.es-btn.primary.sm { margin-top: 0; }
.es-btn.danger { color: #e5484d; }
.es-add { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.es-add input, .es-add select, .es-add2 input, .es-add2 select { padding: 7px 10px; border-radius: 8px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-text); font-size: 14px; }
.es-add .es-icon { width: 60px; }
.es-add .es-full { flex: 1 1 100%; }
.es-add2 { display: flex; gap: 8px; flex: 1 1 100%; }
.es-add2 input { flex: 1; }
.es-list { display: flex; flex-direction: column; gap: 8px; }
.es-item { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-bg); }
.es-aicon { font-size: 20px; }
.es-ainfo { flex: 1; }
.es-alabel { font-size: 14px; font-weight: 600; }
.es-aprompt { font-size: 12px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.es-aops { display: flex; gap: 6px; }
.es-empty { text-align: center; color: var(--color-text-secondary); padding: 20px; font-size: 14px; }
</style>
