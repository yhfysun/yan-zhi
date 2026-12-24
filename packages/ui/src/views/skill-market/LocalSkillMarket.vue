<template>
  <PageFrame compact title="本地商城" subtitle="内置 Skill 与自定义 Skill" :scroll="false" :pad="false">
    <template #back>
      <el-button text @click="$router.push('/skills')"><el-icon><ArrowLeft /></el-icon> 商城首页</el-button>
    </template>

    <template #toolbar>
      <SearchToolbar v-model:query="search" placeholder="搜索...">
        <template #actions>
          <el-select v-model="catFilter" size="default" class="yz-cat-select" placeholder="全部分类">
            <el-option label="全部分类" value="all" />
            <el-option v-for="c in categoryOptions" :key="c.key" :label="c.label" :value="c.key" />
          </el-select>
          <el-tooltip content="按任务帮我选 Skill">
            <el-button @click="openRecommend" class="yz-icon-btn"><el-icon :size="16"><MagicStick /></el-icon></el-button>
          </el-tooltip>
          <el-button
            v-if="isMobileShell"
            type="primary"
            :icon="Plus"
            circle
            class="fab-add"
            aria-label="新增 Skill"
            title="新增 Skill"
            @click="openNew"
          />
          <el-button
            v-else
            type="primary"
            :icon="Plus"
            class="fab-add"
            @click="openNew"
          >
            <span class="fab-add-label">新增 Skill</span>
          </el-button>
          <el-tooltip content="Markdown 导入">
            <el-button @click="importMd" class="yz-icon-btn"><el-icon :size="16"><UploadFilled /></el-icon></el-button>
          </el-tooltip>
          <el-tooltip content="文件夹导入">
            <el-button @click="importFolder" class="yz-icon-btn"><el-icon :size="16"><FolderOpened /></el-icon></el-button>
          </el-tooltip>
          <el-tooltip content="压缩包导入">
            <el-button @click="importZip" class="yz-icon-btn"><el-icon :size="16"><Box /></el-icon></el-button>
          </el-tooltip>
        </template>
      </SearchToolbar>
    </template>

    <div class="skills-body">
      <div class="skills-main">
    <div class="skill-groups">
      <CollapsibleCategory
        v-for="group in groupedSkills"
        :key="group.category"
        :label="group.category"
        :count="group.skills.length"
        :collapsed="!!collapsedCats[group.category]"
        @update:collapsed="toggleCat(group.category)"
      >
        <CardGrid :min-card-width="220">
          <GlassCard
            v-for="s in group.skills"
            :key="s.id"
            :title="s.name"
            :description="s.description"
            @click="previewSkill(s)"
          >
            <template #icon>
              <div class="card-icon" :class="{ off: !s.enabled }"><el-icon :size="24"><Files /></el-icon></div>
            </template>
            <template #badge>
              <el-tag v-if="s.isPublic" type="primary" size="small" effect="dark">已公开</el-tag>
              <el-tag :type="s.source === 'local' ? 'warning' : 'success'" size="small" effect="plain">{{ s.source === 'local' ? '自建' : '内置' }}</el-tag>
            </template>
            <template #actions>
              <!-- 共享开关（发布到商城 = is_public）：guest 单机恒可；multi 需 share.skill.publish 权限 -->
              <el-tooltip v-if="canShare" :content="s.isPublic ? '点击下架' : '发布到商城'" placement="top">
                <el-switch :model-value="!!s.isPublic" size="small" @change="(v: boolean) => togglePublish(s.id, v)" />
              </el-tooltip>
              <!-- 定向授权名单（2026-11-01 ACL）：不开公开也能指定某些用户可用 -->
              <el-button v-if="canShare" size="small" text type="primary" @click="aclTarget = { id: s.id, name: s.name }; aclVisible = true">授权</el-button>
              <el-switch :model-value="s.enabled" size="small" @change="(v: boolean) => toggle(s.id, v)" />
              <el-tooltip content="导出（.zip，含子目录）" placement="top"><el-button size="small" circle @click="exportSkill(s)"><el-icon :size="14"><Download /></el-icon></el-button></el-tooltip>
              <el-tooltip v-if="s.source === 'local' && !s.shared" content="推送到企业商城" placement="top"><el-button size="small" circle @click="openPush(s)"><el-icon :size="14"><Upload /></el-icon></el-button></el-tooltip>
              <el-tooltip content="体检：检查预算、触发词与危险指令" placement="top"><el-button size="small" circle @click="runAudit(s)"><el-icon :size="14"><CircleCheck /></el-icon></el-button></el-tooltip>
              <el-tooltip v-if="s.source === 'local'" content="编辑" placement="top"><el-button size="small" circle @click="openEdit(s)"><el-icon :size="14"><Edit /></el-icon></el-button></el-tooltip>
              <el-tooltip :content="s.source === 'local' ? '删除' : '卸载'" placement="top"><el-button size="small" circle type="danger" @click="removeSkill(s.id)"><el-icon :size="14"><Delete /></el-icon></el-button></el-tooltip>
            </template>
          </GlassCard>
        </CardGrid>
      </CollapsibleCategory>
      <el-empty v-if="filteredSkills.length === 0" description="还没有 Skill" />
    </div>
      </div>

    <!-- 右侧编辑详情（2026-11-02，P1-2）：宽屏在容器里编辑，窄屏仍弹窗 -->
    <template v-if="detailOpen">
      <div class="rs-handle" @mousedown="detailR.startDrag($event, 'right')"></div>
      <aside class="skill-detail-pane" :style="{ width: detailW + 'px' }">
        <header class="skill-detail-head">
          <span class="skill-detail-title">{{ editing?.name || 'Skill' }}</span>
          <el-button text :icon="Close" title="关闭详情" @click="closeDetail" />
        </header>
        <div class="skill-detail-body">
          <div class="editor-layout">
            <div class="editor-form">
              <el-form label-width="80px">
                <el-form-item label="名称"><el-input v-model="editor.name" disabled /></el-form-item>
                <el-form-item label="描述"><el-input v-model="editor.description" type="textarea" :rows="2" /></el-form-item>
                <el-form-item label="触发词">
                  <el-input v-model="triggersText" placeholder="逗号分隔，如：excel,xlsx,数据分析" />
                </el-form-item>
                <el-form-item label="内容">
                  <el-input v-model="editor.bodyMd" type="textarea" :rows="10" placeholder="Skill Markdown 内容（SKILL.md 本体）" />
                </el-form-item>
                <el-form-item label="子目录">
                  <div class="subfiles">
                    <div v-for="(f, i) in editorFiles" :key="i" class="subfile-row">
                      <el-input v-model="f.path" size="small" placeholder="相对路径，如 references/api-notes.md" class="subfile-path" @focus="editingFile = i" />
                      <el-button size="small" @click="editingFile = i">编辑内容</el-button>
                      <el-button size="small" type="danger" text @click="editorFiles.splice(i, 1); if (editingFile === i) editingFile = null"><el-icon><Delete /></el-icon></el-button>
                    </div>
                    <el-button size="small" @click="editorFiles.push({ path: '', content: '' })">+ 添加子文件</el-button>
                  </div>
                </el-form-item>
              </el-form>
              <el-form v-if="editingFile !== null" label-width="80px" class="subfile-editor">
                <el-form-item :label="editorFiles[editingFile]?.path || '路径'">
                  <el-input v-model="editorFiles[editingFile].content" type="textarea" :rows="8" placeholder="子文件内容" />
                </el-form-item>
                <el-button size="small" @click="editingFile = null">收起</el-button>
              </el-form>
            </div>
            <div class="editor-preview">
              <div class="preview-title">实时预览</div>
              <pre class="preview-md">{{ previewMd }}</pre>
            </div>
          </div>
        </div>
        <footer class="skill-detail-foot">
          <span class="skill-detail-gap"></span>
          <el-button @click="closeDetail">取消</el-button>
          <el-button type="primary" @click="saveSkill">保存</el-button>
        </footer>
      </aside>
    </template>
    </div>

    <!-- 新建/编辑弹窗 -->
    <el-dialog v-model="showEditor" :title="editing ? '编辑 Skill' : '新建 Skill'" width="900px" :close-on-click-modal="false">
      <div class="editor-layout">
        <div class="editor-form">
          <el-form label-width="80px">
            <el-form-item label="名称"><el-input v-model="editor.name" :disabled="!!editing" /></el-form-item>
            <el-form-item label="描述"><el-input v-model="editor.description" type="textarea" :rows="2" /></el-form-item>
            <el-form-item label="触发词">
              <el-input v-model="triggersText" placeholder="逗号分隔，如：excel,xlsx,数据分析" />
            </el-form-item>
            <el-form-item label="内容">
              <el-input v-model="editor.bodyMd" type="textarea" :rows="14" placeholder="Skill Markdown 内容（SKILL.md 本体）" />
            </el-form-item>
            <el-form-item label="子目录">
              <div class="subfiles">
                <div v-for="(f, i) in editorFiles" :key="i" class="subfile-row">
                  <el-input v-model="f.path" size="small" placeholder="相对路径，如 references/api-notes.md" class="subfile-path" @focus="editingFile = i" />
                  <el-button size="small" @click="editingFile = i">编辑内容</el-button>
                  <el-button size="small" type="danger" text @click="editorFiles.splice(i, 1); if (editingFile === i) editingFile = null"><el-icon><Delete /></el-icon></el-button>
                </div>
                <el-button size="small" @click="editorFiles.push({ path: '', content: '' })">+ 添加子文件</el-button>
              </div>
            </el-form-item>
          </el-form>
          <el-form v-if="editingFile !== null" label-width="80px" class="subfile-editor">
            <el-form-item :label="editorFiles[editingFile]?.path || '路径'">
              <el-input v-model="editorFiles[editingFile].content" type="textarea" :rows="10" placeholder="子文件内容" />
            </el-form-item>
            <el-button size="small" @click="editingFile = null">收起</el-button>
          </el-form>
        </div>
        <div class="editor-preview">
          <div class="preview-title">实时预览</div>
          <pre class="preview-md">{{ previewMd }}</pre>
        </div>
      </div>
      <template #footer>
        <el-button @click="showEditor = false">取消</el-button>
        <el-button type="primary" @click="saveSkill">保存</el-button>
      </template>
    </el-dialog>

    <!-- 预览弹窗：层级文件树 + 内容预览（2026-10-06 子目录化） -->
    <el-dialog v-model="showPreview" :title="previewTitle" width="760px">
      <div class="preview-layout" v-if="previewFiles.length">
        <div class="preview-tree">
          <div
            v-for="row in previewRows" :key="row.key"
            class="preview-tree-item"
            :class="{ active: !row.isDir && previewActive === row.key, dir: row.isDir }"
            :style="{ paddingLeft: 6 + row.depth * 14 + 'px' }"
            @click="row.isDir ? toggleDir(row.key) : (previewActive = row.key)"
          >
            <template v-if="row.isDir">
              <el-icon :size="12" class="preview-caret"><CaretBottom v-if="expandedDirs.has(row.key)" /><CaretRight v-else /></el-icon>
              <el-icon :size="13"><Folder /></el-icon>
            </template>
            <el-icon v-else :size="13"><Document /></el-icon>
            <span>{{ row.name }}</span>
          </div>
        </div>
        <pre class="preview-content preview-content-pane">{{ previewFiles.find(f => f.path === previewActive)?.content }}</pre>
      </div>
      <pre v-else class="preview-content">{{ previewContent }}</pre>
    </el-dialog>

    <el-dialog v-model="showAudit" :title="`Skill 体检 · ${auditTargetName}`" width="720px">
      <div v-if="auditLoading" class="skill-audit-loading">正在检查正文预算、触发词、危险指令与子文件…</div>
      <div v-else-if="auditError" class="skill-audit-error">{{ auditError }}</div>
      <template v-else-if="auditResult">
        <div class="skill-audit-summary" :class="`is-${auditResult.status}`">
          <el-icon :size="22">
            <CircleCheck v-if="auditResult.status === 'pass'" />
            <Warning v-else-if="auditResult.status === 'warn'" />
            <CircleClose v-else />
          </el-icon>
          <div>
            <strong>{{ auditStatusText(auditResult.status) }}</strong>
            <span>{{ auditResult.summary }}</span>
          </div>
        </div>
        <div class="skill-audit-metrics">
          <span>正文 {{ auditResult.bodyChars }} / {{ auditResult.bodyBudget }} 字</span>
          <span>子文件 {{ auditResult.fileCount }} 个</span>
          <span>子文件合计 {{ auditResult.totalFileChars }} 字</span>
        </div>
        <div class="skill-audit-checks">
          <div v-for="check in auditResult.checks" :key="check.id" class="skill-audit-check" :class="`is-${check.status}`">
            <el-tag size="small" :type="auditTagType(check.status)" effect="light">{{ auditStatusText(check.status) }}</el-tag>
            <div>
              <strong>{{ check.label }}</strong>
              <span>{{ check.detail }}</span>
            </div>
          </div>
        </div>
        <p class="skill-audit-note">体检是只读静态检查，不会执行 Skill、子文件或其中的命令，也不能替代来源与许可证复核。</p>
      </template>
      <template #footer>
        <el-button @click="showAudit = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="showRecommend" title="按任务选 Skill" width="720px">
      <div class="skill-recommend-intro">
        描述你手头要做的事，会从当前可见 Skill 中按触发词、名称、描述和分类做确定性匹配，不会自动安装或挂载。
      </div>
      <el-input
        v-model="recommendGoal"
        type="textarea"
        :rows="3"
        placeholder="例如：把两张 Excel 按商品编号对齐，找出销量下降最多的 10 个商品，并做成图表"
      />
      <div class="skill-recommend-actions">
        <el-button type="primary" :loading="recommendLoading" :disabled="!recommendGoal.trim()" @click="loadRecommendations">
          推荐 Skill
        </el-button>
      </div>
      <div v-if="recommendError" class="skill-audit-error">{{ recommendError }}</div>
      <div v-else-if="recommendations.length" class="skill-recommend-list">
        <div v-for="item in recommendations" :key="item.skill.id" class="skill-recommend-row">
          <div class="skill-recommend-head">
            <strong>{{ item.skill.name }}</strong>
            <el-tag v-if="!item.skill.enabled" size="small" type="info">未启用</el-tag>
            <span class="skill-recommend-score">{{ item.score }} 分</span>
          </div>
          <p>{{ item.skill.description }}</p>
          <div class="skill-recommend-reasons">
            <span v-for="reason in item.reasons" :key="reason">{{ reason }}</span>
          </div>
          <el-button size="small" text type="primary" @click="openRecommendedSkill(item.skill)">查看 Skill</el-button>
        </div>
      </div>
      <div v-else-if="recommendSearched && !recommendLoading" class="skill-audit-loading">
        没有足够的词面匹配，请把任务里的数据类型、动作和输出写得更具体。
      </div>
      <template #footer>
        <el-button @click="showRecommend = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 导入弹窗 -->
    <el-dialog v-model="showImport" title="从 Markdown 导入" width="640px" :close-on-click-modal="false">
      <el-input v-model="importText" type="textarea" :rows="12" placeholder="粘贴 Skill Markdown（含 frontmatter）" />
      <template #footer>
        <el-button @click="showImport = false">取消</el-button>
        <el-button type="primary" @click="doImport">导入</el-button>
      </template>
    </el-dialog>

    <input ref="zipInput" type="file" accept=".zip" style="display: none" @change="onZipFile" />
  
    <ResourceAclDialog v-model:visible="aclVisible" type="skill" :id="aclTarget?.id || ''" :name="aclTarget?.name || 'Skill'" />
    <el-dialog v-model="showPush" title="推送到企业商城" width="460px" destroy-on-close>
      <el-form label-position="top">
        <el-form-item label="Skill"><el-input :model-value="pushSkillTarget?.name || ''" disabled /></el-form-item>
        <el-form-item label="目标商城">
          <el-select v-model="pushChannelId" placeholder="选择企业商城" style="width:100%">
            <el-option v-for="channel in pushChannels" :key="channel.id" :label="channel.name" :value="channel.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <div v-if="!pushChannels.length" class="push-empty">当前企业还没有可用技能商城，请联系企业管理员创建。</div>
      <template #footer>
        <el-button @click="showPush = false">取消</el-button>
        <el-button type="primary" :loading="pushBusy" :disabled="!pushChannelId" @click="submitPush">推送</el-button>
      </template>
    </el-dialog>
  </PageFrame>
</template>

<script setup lang="ts">
import ResourceAclDialog from '../../components/common/ResourceAclDialog.vue';
import PageFrame from '../../components/common/PageFrame.vue';
import { useResizable } from '../../composables/useResizable';
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import { Plus, Files, ArrowLeft, Edit, Delete, FolderOpened, Folder, UploadFilled, Upload, Box, Document, Download, CaretRight, CaretBottom, Close, CircleCheck, Warning, CircleClose, MagicStick } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useSkillStore, useAuthStore } from '../../stores';
import { getPlatformAdapter } from '@yan-zhi/core';
import type { Skill, SkillAuditResult, SkillRecommendation } from '../../stores/skill';
import SearchToolbar from '../../components/common/SearchToolbar.vue';
import { useMobileShell } from '../../composables/useMobileShell';
import GlassCard from '../../components/common/GlassCard.vue';
import CardGrid from '../../components/common/CardGrid.vue';
import CollapsibleCategory from '../../components/common/CollapsibleCategory.vue';
import { marketplaceHubApi, type MarketChannel } from '../../api/marketplace-hub';
import {
  agentPluginIgnoredEntryKinds,
  parseAgentPluginManifest,
  type AgentPluginManifestSummary,
} from '../../utils/agentPluginBundle';

const store = useSkillStore();
const isMobileShell = useMobileShell();
const authStore = useAuthStore();
const marketChannels = ref<MarketChannel[]>([]);
const showPush = ref(false);
const pushSkillTarget = ref<Skill | null>(null);
const pushChannelId = ref('');
const pushBusy = ref(false);
const pushChannels = computed(() => marketChannels.value.filter((channel) =>
  channel.kind === 'skill' && channel.canSubmit && channel.enabled,
));
/** 共享开关可见性：guest 单机恒可；multi 模式需 share.skill.publish 权限（后端也收口） */
const aclVisible = ref(false);
const aclTarget = ref<{ id: string; name: string } | null>(null);
const canShare = computed(() => {
  if (!authStore.authRequired) return true;
  return authStore.isSuperAdmin;
});
const search = ref('');

async function loadMarketChannels() {
  const result = await marketplaceHubApi.listChannels('skill');
  if ('error' in result) return;
  marketChannels.value = result.data.items || [];
}

function openPush(skill: Skill) {
  pushSkillTarget.value = skill;
  pushChannelId.value = pushChannels.value[0]?.id || '';
  showPush.value = true;
}

async function submitPush() {
  if (!pushSkillTarget.value || !pushChannelId.value) return;
  pushBusy.value = true;
  try {
    const result = await marketplaceHubApi.submitItem(pushChannelId.value, 'skill', pushSkillTarget.value.id);
    if ('error' in result) { ElMessage.error(result.error); return; }
    showPush.value = false;
    await loadMarketChannels();
    ElMessage.success('已推送到企业商城');
  } finally {
    pushBusy.value = false;
  }
}

const showEditor = ref(false);
const showPreview = ref(false);
const showImport = ref(false);
const showAudit = ref(false);
const auditLoading = ref(false);
const auditError = ref('');
const auditTargetName = ref('');
const auditResult = ref<SkillAuditResult | null>(null);
const showRecommend = ref(false);
const recommendGoal = ref('');
const recommendLoading = ref(false);
const recommendError = ref('');
const recommendSearched = ref(false);
const recommendations = ref<SkillRecommendation[]>([]);

// ===== 右侧编辑详情（P1-2，2026-11-02）：宽屏容器编辑，窄屏弹窗 =====
const wide = ref(typeof window !== 'undefined' ? window.innerWidth >= 1100 : true);
function syncWide() { wide.value = window.innerWidth >= 1100; }
onMounted(() => window.addEventListener('resize', syncWide));
onUnmounted(() => window.removeEventListener('resize', syncWide));
const detailSkillId = ref('');
const detailR = useResizable('skills_detail', 560, 380, 920);
const { width: detailW } = detailR;
const detailOpen = computed(() => wide.value && !!detailSkillId.value);
function closeDetail() { detailSkillId.value = ''; }
const editing = ref<Skill | null>(null);
const previewContent = ref('');
const editor = ref({ name: '', description: '', bodyMd: '' });
const triggersText = ref('');
const importText = ref('');
// 子目录文件（2026-10-06）：预览文件树 + 编辑器子文件管理
interface SkillFile { path: string; content: string }
const previewFiles = ref<SkillFile[]>([]);
const previewActive = ref('SKILL.md');
const previewTitle = ref('Skill 内容');

// ===== 折叠式文件树（2026-10-06）：路径平铺 → 目录节点可折叠，像文件管理器一样 =====
interface TreeNode { key: string; name: string; isDir: boolean; children: TreeNode[] }
interface PreviewRow { key: string; name: string; isDir: boolean; depth: number }

const previewTree = computed<TreeNode[]>(() => {
  const root: TreeNode[] = [];
  for (const f of previewFiles.value) {
    const segs = f.path.split('/');
    let level = root;
    let key = '';
    segs.forEach((seg, i) => {
      key = key ? `${key}/${seg}` : seg;
      const isDir = i < segs.length - 1;
      let node = level.find((n) => n.name === seg && n.isDir === isDir);
      if (!node) { node = { key, name: seg, isDir, children: [] }; level.push(node); }
      level = node.children;
    });
  }
  return root;
});

const expandedDirs = ref<Set<string>>(new Set());

function expandAllDirs(nodes: TreeNode[], set: Set<string>) {
  nodes.forEach((n) => { if (n.isDir) { set.add(n.key); expandAllDirs(n.children, set); } });
}

/** 渲染行：目录在前、按名排序；目录折叠时跳过子树 */
const previewRows = computed<PreviewRow[]>(() => {
  const rows: PreviewRow[] = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    // SKILL.md 恒置顶，其余目录在前、按名排序
    const rank = (n: TreeNode) => (!n.isDir && n.name === 'SKILL.md' ? 0 : n.isDir ? 1 : 2);
    const sorted = [...nodes].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    for (const n of sorted) {
      rows.push({ key: n.key, name: n.name, isDir: n.isDir, depth });
      if (n.isDir && expandedDirs.value.has(n.key)) walk(n.children, depth + 1);
    }
  };
  walk(previewTree.value, 0);
  return rows;
});

function toggleDir(key: string) {
  const s = new Set(expandedDirs.value);
  if (s.has(key)) s.delete(key); else s.add(key);
  expandedDirs.value = s;
}
const editorFiles = ref<SkillFile[]>([]);
const editingFile = ref<number | null>(null);

onMounted(() => { store.loadSkills(); loadMarketChannels(); });

const filteredSkills = computed(() => {
  if (!search.value) return store.skills;
  const q = search.value.toLowerCase();
  return store.skills.filter(s =>
    s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)
  );
});

/** 获取 skill 的分类（兼容本地 sqlite frontmatter.category 和 server 端 category 字段） */
function getSkillCategory(s: Skill): string {
  return (s as any).category || (s.frontmatter as any)?.category || '其他';
}

/** 分类下拉选项（含数量） */
const catFilter = ref('all');
const categoryOptions = computed(() => {
  const map = new Map<string, number>();
  for (const s of store.skills) {
    const cat = getSkillCategory(s);
    map.set(cat, (map.get(cat) || 0) + 1);
  }
  return Array.from(map.entries()).map(([category, count]) => ({ key: category, label: `${category}（${count}）` }));
});

/** 按分类分组（分类名在区块左上角，卡片全铺开、不再折叠），再叠加分类下拉 + 搜索词筛选 */
const groupedSkills = computed(() => {
  const q = search.value;
  const map = new Map<string, Skill[]>();
  for (const s of filteredSkills.value) {
    const cat = getSkillCategory(s);
    if (catFilter.value !== 'all' && cat !== catFilter.value) continue;
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat)!.push(s);
  }
  return Array.from(map.entries()).map(([category, skills]) => ({ category, skills }));
});

/** 分类折叠状态：默认全展开 */
const collapsedCats = reactive<Record<string, boolean>>({});
function toggleCat(cat: string) { collapsedCats[cat] = !collapsedCats[cat]; }

const previewMd = computed(() => {
  const fm = ['---', `name: ${editor.value.name || '(未填写)'}`];
  if (editor.value.description) fm.push(`description: ${editor.value.description}`);
  if (triggersText.value) {
    const ts = triggersText.value.split(',').map(s => s.trim()).filter(Boolean);
    if (ts.length) fm.push(`triggers:\n${ts.map(t => `  - ${t}`).join('\n')}`);
  }
  fm.push('---', '');
  return fm.join('\n') + (editor.value.bodyMd || '');
});

function openNew() {
  editing.value = null;
  editor.value = { name: '', description: '', bodyMd: '' };
  editorFiles.value = [];
  editingFile.value = null;
  triggersText.value = '';
  showEditor.value = true;
}

function openEdit(s: Skill) {
  editing.value = s;
  editor.value = {
    name: s.name,
    description: (s.frontmatter as any).description || s.description || '',
    bodyMd: s.bodyMd,
  };
  editorFiles.value = (s.files || []).map(f => ({ ...f }));
  editingFile.value = null;
  triggersText.value = (s.frontmatter?.triggers || []).join(', ');
  if (wide.value) { detailSkillId.value = s.id; showEditor.value = false; }
  else { showEditor.value = true; }
}

async function saveSkill() {
  if (!editor.value.name) { ElMessage.warning('名称必填'); return; }
  const triggers = triggersText.value.split(',').map(s => s.trim()).filter(Boolean);
  // 过滤无效子文件（无路径/无内容）
  const files = editorFiles.value.filter(f => f.path.trim() && f.content.trim())
    .map(f => ({ path: f.path.trim().replace(/\\/g, '/'), content: f.content }));
  if (editing.value) {
    await store.updateSkill(editing.value.id, {
      description: editor.value.description,
      bodyMd: editor.value.bodyMd,
      triggers,
      files,
    });
    ElMessage.success('已保存');
  } else {
    await store.createCustom(editor.value.name, editor.value.description, editor.value.bodyMd, triggers, files);
    ElMessage.success('已创建');
  }
  showEditor.value = false;
  detailSkillId.value = '';
}

function previewSkill(s: Skill) {
  previewTitle.value = s.name;
  const files: SkillFile[] = [{ path: 'SKILL.md', content: store.exportToMd(s) }];
  for (const f of (s.files || [])) files.push({ ...f });
  previewFiles.value = files;
  // 打开时默认全展开（文件数少，折叠状态由用户手动收起）
  const allOpen = new Set<string>();
  expandAllDirs(previewTree.value, allOpen);
  expandedDirs.value = allOpen;
  previewActive.value = 'SKILL.md';
  previewContent.value = files[0].content;
  showPreview.value = true;
}

function auditStatusText(status: SkillAuditResult['status']): string {
  if (status === 'pass') return '通过';
  if (status === 'warn') return '提醒';
  return '需修正';
}

function auditTagType(status: SkillAuditResult['status']): 'success' | 'warning' | 'danger' {
  if (status === 'pass') return 'success';
  if (status === 'warn') return 'warning';
  return 'danger';
}

async function runAudit(skill: Skill) {
  auditTargetName.value = skill.name;
  auditResult.value = null;
  auditError.value = '';
  showAudit.value = true;
  auditLoading.value = true;
  try {
    auditResult.value = await store.auditSkill(skill);
  } catch (e: any) {
    auditError.value = e?.message || 'Skill 体检失败';
  } finally {
    auditLoading.value = false;
  }
}

function openRecommend() {
  recommendError.value = '';
  recommendSearched.value = false;
  recommendations.value = [];
  showRecommend.value = true;
}

async function loadRecommendations() {
  if (!recommendGoal.value.trim() || recommendLoading.value) return;
  recommendLoading.value = true;
  recommendError.value = '';
  recommendSearched.value = true;
  try {
    recommendations.value = await store.recommendSkills(recommendGoal.value);
  } catch (e: any) {
    recommendations.value = [];
    recommendError.value = e?.message || 'Skill 推荐失败';
  } finally {
    recommendLoading.value = false;
  }
}

function openRecommendedSkill(skill: Skill) {
  showRecommend.value = false;
  openEdit(skill);
}

async function exportSkill(s: Skill) {
  const files = (s.files || []).filter(f => f.path && f.content);
  if (files.length === 0) {
    // 无子目录 → 单文件 .md
    const md = store.exportToMd(s);
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${s.name}.md`; a.click();
    URL.revokeObjectURL(url);
    return;
  }
  // 有子目录 → .zip（SKILL.md + 层级文件）
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file('SKILL.md', store.exportToMd(s));
  for (const f of files) zip.file(f.path, f.content);
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${s.name}.zip`; a.click();
  URL.revokeObjectURL(url);
}

async function toggle(id: string, enabled: boolean) {
  await store.toggleEnabled(id, enabled);
}

async function togglePublish(id: string, isPublic: boolean) {
  try {
    await store.togglePublic(id, isPublic);
    ElMessage.success(isPublic ? '已发布到商城' : '已从商城下架');
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  }
}

async function removeSkill(id: string) {
  try {
    await ElMessageBox.confirm('确认删除该 Skill？', '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await store.uninstall(id);
    ElMessage.success('已删除');
  } catch {}
}

function importMd() {
  importText.value = '';
  showImport.value = true;
}

async function doImport() {
  if (!importText.value.trim()) { ElMessage.warning('请粘贴 Markdown 内容'); return; }
  try {
    await store.importFromMd(importText.value);
    ElMessage.success('已导入');
    showImport.value = false;
  } catch (e: any) {
    ElMessage.error(e?.message || '导入失败');
  }
}

/** 批量导入解析后的 Skill Markdown（文件夹/压缩包共用），返回导入数量 */
async function importSkillTexts(items: { path: string; text: string }[]): Promise<number> {
  let imported = 0;
  const nameSet = new Set(store.skills.map(s => s.name));
  for (const { text } of items) {
    try {
      const parsed = parseSkillMd(text);
      if (!parsed.frontmatter.name) continue;
      // 跳过已存在同名的
      if (nameSet.has(parsed.frontmatter.name)) continue;
      await store.createCustom(
        parsed.frontmatter.name,
        parsed.frontmatter.description || '',
        parsed.bodyMd || parsed.body,
        parsed.frontmatter.triggers || [],
      );
      nameSet.add(parsed.frontmatter.name);
      imported++;
    } catch {}
  }
  return imported;
}

/** 从「条目集」里按目录分组出 skill：每个含 SKILL.md 的目录 = 一个 skill（其余文件为子目录文件）；
 *  根级散装 .md 每个 = 一个独立 skill。返回可导入的 skill 列表（含子文件）。 */
function groupEntriesToSkills(
  entries: { path: string; text: string }[],
): Array<{ name: string; description: string; bodyMd: string; triggers: string[]; files: SkillFile[] }> {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');
  const out: Array<{ name: string; description: string; bodyMd: string; triggers: string[]; files: SkillFile[] }> = [];
  const used = new Set<unknown>();
  // 1) 找所有 SKILL.md
  const skillMdEntries = entries.filter(e => norm(e.path).toLowerCase().endsWith('skill.md'));
  for (const sm of skillMdEntries) {
    const root = norm(sm.path).slice(0, -'SKILL.md'.length).replace(/\/$/, '');
    const parsed = parseSkillMd(sm.text);
    if (!parsed.frontmatter.name) continue;
    const files: SkillFile[] = [];
    for (const e of entries) {
      const np = norm(e.path);
      if (e === sm || used.has(e)) continue;
      if (root === '' ? np.includes('/') : np.startsWith(root + '/')) {
        const rel = root === '' ? np : np.slice(root.length + 1);
        if (rel && !rel.toLowerCase().endsWith('skill.md')) {
          files.push({ path: rel, content: e.text });
          used.add(e);
        }
      }
    }
    used.add(sm);
    out.push({
      name: parsed.frontmatter.name,
      description: parsed.frontmatter.description || '',
      bodyMd: parsed.bodyMd || parsed.body,
      triggers: parsed.frontmatter.triggers || [],
      files,
    });
  }
  // 2) 根级散装 .md（未被分组消费的）
  for (const e of entries) {
    if (used.has(e)) continue;
    const np = norm(e.path);
    if (!np.toLowerCase().endsWith('.md')) continue;
    const parsed = parseSkillMd(e.text);
    if (!parsed.frontmatter.name) continue;
    out.push({
      name: parsed.frontmatter.name,
      description: parsed.frontmatter.description || '',
      bodyMd: parsed.bodyMd || parsed.body,
      triggers: parsed.frontmatter.triggers || [],
      files: [],
    });
    used.add(e);
  }
  return out;
}

/** 批量导入结构化 skill（含子文件），返回导入数量 */
async function importGrouped(
  groups: Array<{ name: string; description: string; bodyMd: string; triggers: string[]; files: SkillFile[] }>,
): Promise<number> {
  let imported = 0;
  const nameSet = new Set(store.skills.map(s => s.name));
  for (const g of groups) {
    if (nameSet.has(g.name)) continue;
    await store.createCustom(g.name, g.description, g.bodyMd, g.triggers, g.files);
    nameSet.add(g.name);
    imported++;
  }
  return imported;
}

function pluginImportSuccess(
  sourceLabel: string,
  imported: number,
  manifest: AgentPluginManifestSummary | null,
  ignored: string[],
): string {
  if (!manifest) return `已从${sourceLabel}导入 ${imported} 个 Skill`;
  const version = manifest.version ? ` v${manifest.version}` : '';
  const ignoredText = ignored.length ? `；未启用：${ignored.join('、')}` : '';
  return `已从 Agent Plugins 1.0「${manifest.name}${version}」导入 ${imported} 个 Skill${ignoredText}`;
}

async function importFolder() {
  try {
    const adapter = getPlatformAdapter();
    // 文件夹选择：优先 Electron 原生对话框，回退 Tauri
    const w = window as any;
    let path: string | null = null;
    if (w.electronAPI?.dialog?.showOpenDir) {
      path = await w.electronAPI.dialog.showOpenDir({ directory: true, title: '选择 Skill 文件夹' });
    } else if (w.__TAURI__?.dialog?.open) {
      path = await w.__TAURI__.dialog.open({ directory: true, multiple: false, title: '选择 Skill 文件夹' });
    }
    if (!path) return;
    // 递归收集 .md 文件
    const items: { path: string; text: string }[] = [];
    async function scan(dir: string) {
      const entries = await adapter.fs.readDir(dir);
      for (const name of entries) {
        const full = dir + '/' + name;
        try {
          // 是子目录，递归
          await scan(full);
        } catch {
          // 是文件
          if (name.endsWith('.md') || name.toLowerCase() === 'plugin.json') {
            items.push({ path: full, text: await adapter.fs.readFile(full) });
          }
        }
      }
    }
    await scan(path);
    if (items.length === 0) {
      ElMessage.warning('所选文件夹中没有 .md 文件');
      return;
    }
    // 含 SKILL.md 的目录结构 → 按 skill 分组导入（子目录文件随 files 落库）
    const hasSkillMd = items.some(it => it.path.replace(/\\/g, '/').toLowerCase().endsWith('skill.md'));
    if (hasSkillMd) {
      const manifestItem = items.find((it) => it.path.replace(/\\/g, '/').toLowerCase().endsWith('plugin.json'));
      const manifest = manifestItem ? parseAgentPluginManifest(manifestItem.text) : null;
      const imported = await importGrouped(groupEntriesToSkills(items));
      if (imported > 0) ElMessage.success(pluginImportSuccess('文件夹', imported, manifest, ['脚本/MCP/Hook']));
      else ElMessage.info('没有可导入的新 Skill（可能是名称重复）');
      return;
    }
    const imported = await importSkillTexts(items);
    if (imported > 0) {
      ElMessage.success(`已从文件夹导入 ${imported} 个 Skill`);
    } else {
      ElMessage.info('没有可导入的新 Skill（可能是名称重复）');
    }
  } catch (e: any) {
    ElMessage.error('文件夹导入仅支持桌面端（需要文件系统权限）');
  }
}

const zipInput = ref<HTMLInputElement | null>(null);

function importZip() {
  zipInput.value?.click();
}

async function onZipFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  // 重置 value，保证同一名文件可重复选择
  input.value = '';
  if (!file) return;
  try {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const items: { path: string; text: string }[] = [];
    const allPaths: string[] = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      allPaths.push(entry.name);
      const lower = entry.name.toLowerCase();
      const isManifest = lower.endsWith('plugin.json');
      if (!lower.endsWith('.md') && !isManifest) continue;
      // 跳过 macOS 元数据与普通隐藏文件；Agent Plugins 清单仍可读取
      if (entry.name.startsWith('__MACOSX') || (/(^|\/)\./.test(entry.name) && !isManifest)) continue;
      items.push({ path: entry.name, text: await entry.async('string') });
    }
    if (items.length === 0) {
      ElMessage.warning('压缩包中没有 .md 文件');
      return;
    }
    // 含 SKILL.md 的压缩包结构 → 按 skill 分组导入（子目录文件随 files 落库）
    const hasSkillMd = items.some(it => it.path.replace(/\\/g, '/').toLowerCase().endsWith('skill.md'));
    if (hasSkillMd) {
      const manifestItem = items.find((it) => it.path.replace(/\\/g, '/').toLowerCase().endsWith('plugin.json'));
      const manifest = manifestItem ? parseAgentPluginManifest(manifestItem.text) : null;
      const imported = await importGrouped(groupEntriesToSkills(items));
      if (imported > 0) {
        ElMessage.success(pluginImportSuccess(
          '压缩包',
          imported,
          manifest,
          agentPluginIgnoredEntryKinds(allPaths),
        ));
      }
      else ElMessage.info('没有可导入的新 Skill（可能是名称重复）');
      return;
    }
    const imported = await importSkillTexts(items);
    if (imported > 0) {
      ElMessage.success(`已从压缩包导入 ${imported} 个 Skill`);
    } else {
      ElMessage.info('没有可导入的新 Skill（可能是名称重复）');
    }
  } catch (err: any) {
    ElMessage.error(err?.message || '压缩包解析失败');
  }
}

function parseSkillMd(md: string): { frontmatter: any; bodyMd: string; body: string } {
  const fmMatch = md.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!fmMatch) return { frontmatter: {}, bodyMd: md, body: md };
  const [, fmRaw, body] = fmMatch;
  const fm: any = {};
  const lines = fmRaw.split('\n');
  let currentKey = '';
  for (const line of lines) {
    const keyMatch = line.match(/^(\w+)\s*:\s*(.*)$/);
    if (keyMatch) {
      currentKey = keyMatch[1];
      if (currentKey === 'triggers' || currentKey === 'tools') {
        fm[currentKey] = [];
      } else {
        fm[currentKey] = keyMatch[2].trim();
      }
    } else if (currentKey === 'triggers' || currentKey === 'tools') {
      const itemMatch = line.match(/^\s+-\s+(.*)/);
      if (itemMatch) fm[currentKey].push(itemMatch[1].trim());
    }
  }
  return { frontmatter: fm, bodyMd: fmRaw + '\n\n' + body.trim(), body: body.trim() };
}
</script>

<style scoped>
/* 页头与工具条由 PageFrame 提供（2026-11-02），本页只保留内容区样式 */

/* ===== 右侧编辑详情（P1-2）===== */
.skills-body { display: flex; height: 100%; min-height: 0; }
.skills-main { flex: 1; min-width: 0; overflow-y: auto; padding: 0 36px 24px; }
.skill-detail-pane {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
  overflow: hidden;
}
.skill-detail-head {
  flex: 0 0 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border);
}
.skill-detail-title {
  flex: 1; min-width: 0;
  font-size: 12.5px; font-weight: 600; color: var(--color-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.skill-detail-body {
  flex: 1; min-height: 0; overflow-y: auto;
  padding: 12px 14px 20px;
}
/* 面板较窄：表单与预览上下叠放，避免双栏挤压 */
.skill-detail-pane .editor-layout { grid-template-columns: 1fr; gap: 12px; }
.skill-detail-foot {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--color-border);
}
.skill-detail-gap { flex: 1; }
/* 搜索框 / 分类筛选 / 导入图标按钮的尺寸规范统一在 styles/surface.css：
   .yz-cat-select（筛选下拉）+ .yz-icon-btn（32×32 正圆图标按钮），各管理页共用 */

.skill-groups { display: flex; flex-direction: column; gap: 16px; }
.skill-group { }
.group-header {
  display: flex; align-items: center; gap: 8px; cursor: pointer; user-select: none;
  padding: 8px 12px; border-radius: var(--radius-md); margin-bottom: 10px;
  background: var(--glass-bg); border: 1px solid var(--glass-border);
  transition: all 0.15s;
}
.group-header:hover { border-color: rgba(124,58,237,0.3); }
.group-arrow { font-size: 14px; color: var(--color-text-secondary); transition: transform 0.2s; }
.group-arrow.collapsed { transform: rotate(0deg); }
.group-arrow:not(.collapsed) { transform: rotate(90deg); }
.group-title { font-size: 15px; font-weight: 600; color: var(--color-text); }
.group-count {
  font-size: 12px; color: var(--color-text-secondary);
  background: rgba(124,58,237,0.08); padding: 2px 8px; border-radius: 10px;
}

/* 分类标签 / 卡片网格 / 玻璃卡片：由 CollapsibleCategory / CardGrid / GlassCard 承载 */
.card-icon { color: var(--color-primary); flex-shrink: 0; }
.card-icon.off { opacity: 0.35; }

.editor-layout { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.editor-preview { display: flex; flex-direction: column; }
.preview-title { font-size: 13px; color: var(--color-text-secondary); margin-bottom: 8px; font-weight: 600; }
.preview-md {
  flex: 1; background: color-mix(in srgb, var(--color-text) 4%, transparent); padding: 12px; border-radius: 6px;
  font-family: "JetBrains Mono", monospace; font-size: 12px; overflow: auto;
  white-space: pre-wrap; min-height: 360px; max-height: 480px; word-break: break-word;
}
.preview-content {
  background: color-mix(in srgb, var(--color-text) 4%, transparent); padding: 16px; border-radius: 6px;
  font-family: "JetBrains Mono", monospace; font-size: 13px; max-height: 500px;
  overflow: auto; white-space: pre-wrap;
}
/* 预览文件树 + 编辑器子文件（2026-10-06 子目录化） */
.preview-layout { display: grid; grid-template-columns: 220px 1fr; gap: 12px; }
.preview-tree { border: 1px solid var(--glass-border); border-radius: 6px; padding: 6px; max-height: 500px; overflow: auto; }
.preview-tree-item {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 4px;
  cursor: pointer; font-size: 13px; color: var(--color-text); word-break: break-all;
  white-space: nowrap;
}
.preview-tree-item:hover { background: rgba(124,58,237,0.08); }
.preview-tree-item.active { background: rgba(124,58,237,0.15); font-weight: 600; }
.preview-tree-item.dir { font-weight: 500; }
.preview-caret { color: var(--color-text-secondary, #999); flex: none; }
.preview-content-pane { min-height: 460px; }
.subfiles { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.subfile-row { display: flex; gap: 6px; align-items: center; }
.subfile-path { flex: 1; }
.subfile-editor { margin-top: 8px; }
.skill-audit-loading, .skill-audit-error { padding: 22px 4px; text-align: center; font-size: 13px; color: var(--color-text-secondary); }
.skill-audit-error { color: var(--el-color-danger); }
.skill-audit-summary {
  display: flex; align-items: center; gap: 12px; padding: 13px 14px;
  border-radius: 8px; border-left: 3px solid #22c55e;
  background: color-mix(in srgb, #22c55e 8%, var(--color-surface));
}
.skill-audit-summary.is-warn { border-left-color: #e6a23c; background: color-mix(in srgb, #e6a23c 9%, var(--color-surface)); }
.skill-audit-summary.is-fail { border-left-color: #ef4444; background: color-mix(in srgb, #ef4444 9%, var(--color-surface)); }
.skill-audit-summary strong { display: block; margin-bottom: 2px; font-size: 14px; }
.skill-audit-summary span { font-size: 12px; color: var(--color-text-secondary); }
.skill-audit-metrics { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 12px 2px; font-size: 12px; color: var(--color-text-secondary); }
.skill-audit-checks { display: flex; flex-direction: column; border-top: 1px solid var(--color-border); }
.skill-audit-check { display: flex; align-items: flex-start; gap: 10px; padding: 11px 2px; border-bottom: 1px solid var(--color-border); }
.skill-audit-check :deep(.el-tag) { flex: 0 0 auto; min-width: 54px; justify-content: center; }
.skill-audit-check strong { display: block; margin-bottom: 3px; font-size: 13px; }
.skill-audit-check span { font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
.skill-audit-note { margin: 12px 2px 0; font-size: 11.5px; line-height: 1.5; color: var(--color-text-secondary); }
.skill-recommend-intro { margin-bottom: 10px; font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
.skill-recommend-actions { display: flex; justify-content: flex-end; margin-top: 10px; }
.skill-recommend-list { margin-top: 14px; border-top: 1px solid var(--color-border); }
.skill-recommend-row { padding: 12px 2px; border-bottom: 1px solid var(--color-border); }
.skill-recommend-head { display: flex; align-items: center; gap: 8px; }
.skill-recommend-head strong { font-size: 13px; }
.skill-recommend-score { margin-left: auto; font-size: 11px; color: var(--color-text-secondary); }
.skill-recommend-row p { margin: 5px 0; font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
.skill-recommend-reasons { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 4px; }
.skill-recommend-reasons span {
  padding: 2px 7px; border-radius: 999px; font-size: 10.5px; color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 9%, transparent);
}

/* ===== Mobile ===== */
@media (max-width: 767px) {
  /* 页头/工具条由 PageFrame 提供；列表区自己补留白（卡片网格内已有 14px） */
  .skills-main { padding: 0 8px 76px; }
  /* 卡片网格在 CardGrid 内部：窄屏收成单列并补页面留白 */
  .skill-groups :deep(.cg) { grid-template-columns: minmax(0, 1fr); gap: 10px; width: 100%; padding: 0 14px 14px; box-sizing: border-box; }
  .editor-layout { grid-template-columns: 1fr; gap: 12px; }
  .preview-md { min-height: 180px; max-height: 280px; }
  /* ★ preview-layout 220px+1fr 双栏此前漏收（editor-layout 已收、唯独漏它）；
     subfile-row 无 wrap，长路径+按钮同行溢出 */
  .preview-layout { grid-template-columns: 1fr; }
  .preview-tree { max-height: 220px; }
  .subfile-row { flex-wrap: wrap; }
  .subfile-path { flex: 1 1 100%; min-width: 0; }
}
.push-empty { margin-top: 8px; color: var(--color-text-secondary); font-size: 12px; }
</style>
