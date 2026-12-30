<template>
  <div class="admin-page">
    <div class="admin-header">
      <h2>组织管理</h2>
      <el-button type="primary" @click="openCreate()">新建组织</el-button>
    </div>

    <el-table :data="orgTree" v-loading="loading" border row-key="id" default-expand-all>
      <el-table-column label="组织名称" min-width="240">
        <template #default="{ row }">
          <span
            class="org-name"
            draggable="true"
            :title="'拖到另一个组织上 = 变成它的子组织'"
            @dragstart="onDragStart(row)"
            @dragover.prevent
            @drop.stop="onDrop(row)"
          >
            {{ row.name }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="负责人" width="140">
        <template #default="{ row }">
          <span v-if="row.leader_id">{{ row.leader_name || row.leader_id }}</span>
          <span v-else class="dim">未指定</span>
        </template>
      </el-table-column>
      <el-table-column label="角色授权" min-width="180">
        <template #default="{ row }">
          <el-tag v-for="rid in row.role_ids" :key="rid" size="small" type="warning" class="tag">
            {{ roleName(rid) }}
          </el-tag>
          <span v-if="!row.role_ids?.length" class="dim">未授权</span>
        </template>
      </el-table-column>
      <el-table-column prop="user_count" label="成员数" width="90" />
      <el-table-column label="操作" width="410" fixed="right">
        <template #default="{ row }">
          <el-button link @click="move(row, -1)">↑</el-button>
          <el-button link @click="move(row, 1)">↓</el-button>
          <el-button link type="primary" @click="openCreate(row.id)">加子组织</el-button>
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="primary" @click="openMembers(row)">成员</el-button>
          <el-button link type="warning" @click="openRoles(row)">授权角色</el-button>
          <el-button link type="danger" :disabled="row.id === 'org_root'" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialog" :title="form.id ? '编辑组织' : '新建组织'" width="460px">
      <el-form label-width="90px">
        <el-form-item label="名称">
          <el-input v-model="form.name" placeholder="组织名称" />
        </el-form-item>
        <el-form-item label="父组织">
          <el-tree-select
            v-model="form.parentId"
            :data="orgSelectTree"
            check-strictly
            placeholder="不选则为顶级组织"
            clearable
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="负责人">
          <el-select v-model="form.leaderId" clearable filterable placeholder="部门负责人（审批流可用）" style="width: 100%">
            <el-option v-for="u in users" :key="u.id" :label="u.username" :value="u.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="membersDialog" :title="`成员 · ${memberOrg?.name || ''}`" width="480px">
      <el-select v-model="selectedUserIds" multiple filterable placeholder="选择成员" style="width: 100%">
        <el-option v-for="u in users" :key="u.id" :label="`${u.username}（${(u.orgs || []).map((o) => o.name).join('、') || '无组织'}）`" :value="u.id" />
      </el-select>
      <div class="dim" style="margin-top: 8px">一个用户可同时属于多个组织；成员会自动继承该组织的角色授权。</div>
      <template #footer>
        <el-button @click="membersDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveMembers">保存成员</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="rolesDialog" title="给组织授权角色（该组织成员自动继承）" width="440px">
      <el-select v-model="selectedRoleIds" multiple placeholder="选择角色" style="width: 100%">
        <el-option v-for="r in roles" :key="r.id" :label="r.name" :value="r.id" />
      </el-select>
      <template #footer>
        <el-button @click="rolesDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveRoles">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { adminApi, type AdminOrg, type AdminRole, type AdminUser } from '../../api/admin';

interface OrgRow extends AdminOrg { role_ids: string[]; children?: OrgRow[] }

const orgs = ref<OrgRow[]>([]);
const roles = ref<AdminRole[]>([]);
const users = ref<AdminUser[]>([]);
const loading = ref(false);
const dialog = ref(false);
const rolesDialog = ref(false);
const membersDialog = ref(false);
const saving = ref(false);
const form = ref({ id: '', name: '', parentId: null as string | null, leaderId: null as string | null });
const selectedOrg = ref<OrgRow | null>(null);
const selectedRoleIds = ref<string[]>([]);
const memberOrg = ref<OrgRow | null>(null);
const selectedUserIds = ref<string[]>([]);

function roleName(id: string): string {
  return roles.value.find((r) => r.id === id)?.name || id;
}

/** 平铺 → 树（el-table 树形 + el-tree-select 共用） */
const orgTree = computed<OrgRow[]>(() => {
  const byParent = new Map<string | null, OrgRow[]>();
  for (const o of orgs.value) {
    const list = byParent.get(o.parent_id) || [];
    list.push(o);
    byParent.set(o.parent_id, list);
  }
  const build = (parentId: string | null): OrgRow[] =>
    (byParent.get(parentId) || []).map((o) => ({ ...o, children: build(o.id) }));
  return build(null);
});

const orgSelectTree = computed(() => orgTree.value.map(function walk(o: any): any {
  return { value: o.id, label: o.name, children: (o.children || []).map(walk) };
}));

async function reload() {
  loading.value = true;
  try {
    orgs.value = ((await adminApi.orgs()) as OrgRow[]) || [];
    roles.value = (await adminApi.roles())?.roles || [];
    users.value = (await adminApi.users()) || [];
  } finally {
    loading.value = false;
  }
}

function openCreate(parentId: string | null = null) {
  form.value = { id: '', name: '', parentId, leaderId: null };
  dialog.value = true;
}

function openEdit(org: OrgRow) {
  form.value = { id: org.id, name: org.name, parentId: org.parent_id, leaderId: org.leader_id || null };
  dialog.value = true;
}

async function save() {
  if (!form.value.name.trim()) { ElMessage.warning('请填写组织名称'); return; }
  saving.value = true;
  try {
    const res = form.value.id
      ? await adminApi.updateOrg(form.value.id, {
          name: form.value.name,
          parentId: form.value.parentId,
          leaderId: form.value.leaderId,
        })
      : await adminApi.createOrg({
          name: form.value.name,
          parentId: form.value.parentId,
          leaderId: form.value.leaderId,
        });
    if ('error' in res) { ElMessage.error((res as { error: string }).error); return; }
    ElMessage.success('已保存');
    dialog.value = false;
    await reload();
  } finally {
    saving.value = false;
  }
}

function openMembers(org: OrgRow) {
  memberOrg.value = org;
  selectedUserIds.value = (org.members || []).map((m) => m.id);
  membersDialog.value = true;
}

async function saveMembers() {
  if (!memberOrg.value) return;
  saving.value = true;
  try {
    const res = await adminApi.setOrgMembers(memberOrg.value.id, selectedUserIds.value);
    if ('error' in res) { ElMessage.error((res as { error: string }).error); return; }
    ElMessage.success('成员已更新');
    membersDialog.value = false;
    await reload();
  } finally {
    saving.value = false;
  }
}

function openRoles(org: OrgRow) {
  selectedOrg.value = org;
  selectedRoleIds.value = [...(org.role_ids || [])];
  rolesDialog.value = true;
}

async function saveRoles() {
  if (!selectedOrg.value) return;
  saving.value = true;
  try {
    const res = await adminApi.setOrgRoles(selectedOrg.value.id, selectedRoleIds.value);
    if ('error' in res) { ElMessage.error((res as { error: string }).error); return; }
    ElMessage.success('已保存授权');
    rolesDialog.value = false;
    await reload();
  } finally {
    saving.value = false;
  }
}

/** 同层排序：上下移动兄弟组织，落库时按新顺序重排 sort_order（避免全是 0 时交换无效） */
async function move(org: OrgRow, delta: number) {
  const siblings = orgs.value
    .filter((o) => o.parent_id === org.parent_id)
    .sort((a, b) => a.sort_order - b.sort_order);
  const index = siblings.findIndex((o) => o.id === org.id);
  const target = index + delta;
  if (target < 0 || target >= siblings.length) return;
  const reordered = [...siblings];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  saving.value = true;
  try {
    for (let i = 0; i < reordered.length; i += 1) {
      if (reordered[i].sort_order === i) continue;
      await adminApi.updateOrg(reordered[i].id, { sortOrder: i });
    }
    await reload();
  } finally {
    saving.value = false;
  }
}

// 拖拽：把组织拖到另一个组织上 → 变成它的子组织（防环：不能拖进自己的子树）
const draggingOrg = ref<OrgRow | null>(null);

function onDragStart(org: OrgRow): void {
  draggingOrg.value = org;
}

async function onDrop(target: OrgRow): Promise<void> {
  const dragged = draggingOrg.value;
  draggingOrg.value = null;
  if (!dragged || dragged.id === target.id) return;
  if (dragged.id === 'org_root') {
    ElMessage.warning('根组织不能挂到其它组织下');
    return;
  }
  // 防环：从 target 往上走，遇到 dragged 就说明 target 在 dragged 的子树里
  let cursor: string | null = target.id;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === dragged.id) {
      ElMessage.warning('不能把组织拖进自己的子组织');
      return;
    }
    seen.add(cursor);
    const row = orgs.value.find((o) => o.id === cursor);
    cursor = row?.parent_id ?? null;
  }
  saving.value = true;
  try {
    const res = await adminApi.updateOrg(dragged.id, { parentId: target.id });
    if ('error' in res) {
      ElMessage.error((res as { error: string }).error);
      return;
    }
    ElMessage.success(`「${dragged.name}」已挂到「${target.name}」下`);
    await reload();
  } finally {
    saving.value = false;
  }
}

async function remove(org: OrgRow) {
  const confirmed = await ElMessageBox.confirm(`确定删除组织「${org.name}」？`, '删除组织', { type: 'warning' }).catch(() => false);
  if (!confirmed) return;
  const res = await adminApi.deleteOrg(org.id);
  if ('error' in res) { ElMessage.error((res as { error: string }).error); return; }
  ElMessage.success('已删除');
  await reload();
}

onMounted(reload);
</script>

<style scoped>
.admin-page { padding: 20px 24px; height: 100%; overflow: auto; display: flex; flex-direction: column; }
.admin-page :deep(.el-table) { flex: 1; min-height: 240px; }
.admin-page :deep(.el-table__inner-wrapper) { height: 100%; }
.admin-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
.admin-header h2 { margin: 0; font-size: 18px; }
.tag { margin-right: 4px; }
.dim { color: var(--color-text-secondary); font-size: 12px; }
</style>
