<template>
  <div class="task-board">
    <div class="tb-toolbar">
      <div class="tb-toolbar-left">
        <el-button v-if="!isMobileShell" size="small" text @click="goBack">返回任务</el-button>
        <el-select
          v-model="store.activeProjectId"
          size="small"
          class="tb-project-select"
          placeholder="选择看板项目"
          @change="onProjectChange"
        >
          <el-option v-for="p in store.projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
        <el-button v-if="!isMobileShell" size="small" @click="projectDialog = true">新建项目</el-button>
        <el-button size="small" type="primary" class="tb-new-issue" @click="openIssueDialog">新建议题</el-button>
        <el-button v-if="!isMobileShell" size="small" type="danger" plain :disabled="!store.activeProjectId" @click="onDeleteProject">删除项目</el-button>
        <el-dropdown v-if="isMobileShell" trigger="click" @command="onMobileToolbarCommand">
          <el-button size="small" class="tb-more-btn">
            <el-icon><MoreFilled /></el-icon><span>更多</span>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="new-project">新建项目</el-dropdown-item>
              <el-dropdown-item command="delete-project" :disabled="!store.activeProjectId" divided>删除项目</el-dropdown-item>
              <el-dropdown-item command="automation" :disabled="!store.activeProjectId" divided>自动化</el-dropdown-item>
              <el-dropdown-item command="workflow" :disabled="!store.activeProjectId">审批模板</el-dropdown-item>
              <el-dropdown-item command="notifications">通知</el-dropdown-item>
              <el-dropdown-item command="export" :disabled="!store.activeProjectId" divided>导出</el-dropdown-item>
              <el-dropdown-item command="import" :disabled="!store.activeProjectId">导入</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <el-radio-group v-model="viewMode" size="small" class="tb-view-switch">
        <el-radio-button value="board">看板</el-radio-button>
        <el-radio-button value="list">列表</el-radio-button>
        <el-radio-button value="dashboard">仪表盘</el-radio-button>
        <el-radio-button value="gantt">甘特</el-radio-button>
      </el-radio-group>
      <el-button
        v-if="isMobileShell"
        size="small"
        class="tb-mobile-filter-toggle"
        :class="{ 'is-active': mobileFiltersOpen || activeFilterCount > 0 }"
        @click="mobileFiltersOpen = !mobileFiltersOpen"
      >
        <el-icon><Filter /></el-icon><span>{{ mobileFiltersOpen ? '收起' : '筛选' }}</span>
        <span v-if="activeFilterCount" class="tb-filter-badge">{{ activeFilterCount }}</span>
      </el-button>

      <div v-if="!isMobileShell" class="tb-toolbar-right">
        <el-button size="small" :disabled="!store.activeProjectId" @click="openAutomation">自动化</el-button>
        <el-button size="small" :disabled="!store.activeProjectId" @click="openWorkflow">审批模板</el-button>
        <el-button size="small" @click="onOpenNotifications">
          <span>通知</span>
          <span v-if="store.unreadCount" class="tb-bell-badge">{{ store.unreadCount > 99 ? '99+' : store.unreadCount }}</span>
        </el-button>
        <el-button size="small" :disabled="!store.activeProjectId" @click="onExport">导出</el-button>
        <el-button size="small" :disabled="!store.activeProjectId" @click="importDialog = true">导入</el-button>
        <span class="tb-stream" :class="{ on: store.streaming }">
          <i class="tb-stream-dot" />{{ store.streaming ? '实时已连接' : '实时未连接' }}
        </span>
      </div>

      <div class="tb-filters" :class="{ 'tb-filters-collapsed': isMobileShell && !mobileFiltersOpen }">
        <el-input v-model="filters.query" size="small" clearable placeholder="搜索标题 / 描述 / 编号" class="tb-search" />
        <el-select v-model="filters.status" size="small" clearable placeholder="状态" class="tb-filter">
          <el-option v-for="c in BOARD_COLUMNS" :key="c.key" :label="c.label" :value="c.key" />
        </el-select>
        <el-select v-model="filters.priority" size="small" clearable placeholder="优先级" class="tb-filter">
          <el-option v-for="(label, key) in BOARD_PRIORITY_LABELS" :key="key" :label="label" :value="key" />
        </el-select>
        <el-select v-model="filters.assignee" size="small" clearable placeholder="负责人" class="tb-filter" filterable>
          <el-option v-for="a in agentOptions" :key="a.id" :label="a.name" :value="a.id" />
        </el-select>
        <el-input v-model="filters.label" size="small" clearable placeholder="标签" class="tb-filter" />
        <el-button size="small" text @click="resetFilters">重置</el-button>
      </div>
    </div>

    <div class="tb-workspace">
      <EmptyState
        v-if="!store.projects.length && !store.loading"
        class="tb-empty"
        compact
        title="还没有看板项目，先新建一个"
        action-text="新建看板项目"
        @action="projectDialog = true"
      />

      <!-- 看板视图 -->
      <div v-else-if="viewMode === 'board'" class="tb-columns">
        <section
          v-for="col in visibleColumns"
          :key="col.key"
          class="tb-col"
          @dragover.prevent
          @drop="onDrop(col.key)"
        >
          <header class="tb-col-head">
            <span class="tb-col-label">{{ col.label }}</span>
            <span class="tb-count">{{ col.issues.length }}</span>
          </header>
          <div class="tb-cards">
            <article
              v-for="issue in col.issues"
              :key="issue.id"
              class="tb-card"
              :class="`is-${issue.priority}`"
              draggable="true"
              @dragstart="onDragStart(issue)"
              @click="openDetail(issue.id)"
            >
              <div class="tb-card-top">
                <span class="tb-ident">
                  {{ issue.identifier }}
                  <i v-if="issue.issueType === 'bug'" class="tb-bug">BUG</i>
                </span>
                <span class="tb-priority" :class="`is-${issue.priority}`">{{ BOARD_PRIORITY_LABELS[issue.priority] }}</span>
              </div>
              <div class="tb-card-title">{{ issue.title }}</div>
              <p v-if="issue.description" class="tb-card-desc">{{ issue.description }}</p>
              <div v-if="issue.assignees.length" class="tb-card-assignees">
                <span v-for="a in issue.assignees" :key="`${a.kind}:${a.id}`" class="tb-chip" :class="`is-${a.kind}`">{{ a.name }}</span>
              </div>
              <div v-if="issue.labels.length || issue.conversationId || issue.worktreePath || store.aiMarkers[issue.id]" class="tb-card-meta">
                <span v-for="label in issue.labels" :key="label" class="tb-chip">{{ label }}</span>
                <span v-if="store.aiMarkers[issue.id]" class="tb-chip is-ai">{{ store.aiMarkers[issue.id] }}</span>
                <span v-if="issue.conversationId" class="tb-chip is-bound">已绑会话</span>
                <span v-if="issue.worktreePath" class="tb-chip is-bound">worktree</span>
              </div>
              <!-- 触屏 / 键盘没有拖拽：给一个状态下拉兜底 -->
              <el-select
                size="small"
                class="tb-status-select"
                :model-value="issue.status"
                @change="(value: BoardIssueStatus) => onStatusChange(issue, value)"
                @click.stop
              >
                <el-option v-for="c in BOARD_COLUMNS" :key="c.key" :label="c.label" :value="c.key" />
              </el-select>
            </article>
            <div v-if="!col.issues.length" class="tb-col-empty">拖到这里</div>
          </div>
        </section>
      </div>

      <!-- 列表视图 -->
      <div v-else-if="viewMode === 'list'" class="tb-list">
        <el-table :data="filteredIssues" size="small" border height="100%" @row-click="(row: BoardIssue) => openDetail(row.id)">
          <el-table-column prop="identifier" label="编号" width="96" />
          <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip />
          <el-table-column label="状态" width="110">
            <template #default="{ row }">{{ statusLabel(row.status) }}</template>
          </el-table-column>
          <el-table-column label="优先级" width="90">
            <template #default="{ row }">{{ BOARD_PRIORITY_LABELS[row.priority as BoardIssuePriority] }}</template>
          </el-table-column>
          <el-table-column label="负责人" width="140">
            <template #default="{ row }">{{ agentName(row.assigneeAgentId) }}</template>
          </el-table-column>
          <el-table-column label="开始" width="110">
            <template #default="{ row }">{{ row.startAt ? formatDate(row.startAt) : '—' }}</template>
          </el-table-column>
          <el-table-column label="截止" width="110">
            <template #default="{ row }">{{ row.dueAt ? formatDate(row.dueAt) : '—' }}</template>
          </el-table-column>
          <el-table-column prop="version" label="版本" width="70" />
        </el-table>
      </div>

      <!-- 仪表盘 -->
      <div v-else-if="viewMode === 'dashboard'" class="tb-dashboard">
        <div class="tb-kpis">
          <div v-for="k in dashboardKpis" :key="k.key" class="tb-kpi">
            <span class="tb-kpi-label">{{ k.label }}</span>
            <strong class="tb-kpi-value">{{ k.value }}</strong>
          </div>
        </div>
        <div class="tb-dash-grid">
          <section class="tb-dash-card">
            <h4>按状态</h4>
            <div v-for="c in BOARD_COLUMNS" :key="c.key" class="tb-bar-row">
              <span class="tb-bar-label">{{ c.label }}</span>
              <div class="tb-bar-track">
                <div class="tb-bar-fill" :style="{ width: percent(countByStatus(c.key), filteredIssues.length) }" />
              </div>
              <span class="tb-bar-num">{{ countByStatus(c.key) }}</span>
            </div>
          </section>
          <section class="tb-dash-card">
            <h4>按优先级</h4>
            <div v-for="(label, key) in BOARD_PRIORITY_LABELS" :key="key" class="tb-bar-row">
              <span class="tb-bar-label">{{ label }}</span>
              <div class="tb-bar-track">
                <div class="tb-bar-fill" :style="{ width: percent(countByPriority(key as BoardIssuePriority), filteredIssues.length) }" />
              </div>
              <span class="tb-bar-num">{{ countByPriority(key as BoardIssuePriority) }}</span>
            </div>
          </section>
          <section class="tb-dash-card">
            <h4>按负责人</h4>
            <div v-for="row in assigneeRows" :key="row.id" class="tb-bar-row">
              <span class="tb-bar-label">{{ row.name }}</span>
              <div class="tb-bar-track">
                <div class="tb-bar-fill" :style="{ width: percent(row.count, filteredIssues.length) }" />
              </div>
              <span class="tb-bar-num">{{ row.count }}</span>
            </div>
            <div v-if="!assigneeRows.length" class="tb-muted">还没有指派负责人</div>
          </section>
          <section class="tb-dash-card">
            <h4>已逾期</h4>
            <div v-for="issue in overdueIssues" :key="issue.id" class="tb-overdue" @click="openDetail(issue.id)">
              <span class="tb-ident">{{ issue.identifier }}</span>
              <span class="tb-overdue-title">{{ issue.title }}</span>
              <span class="tb-muted">{{ issue.dueAt ? formatDate(issue.dueAt) : '' }}</span>
            </div>
            <div v-if="!overdueIssues.length" class="tb-muted">没有逾期议题</div>
          </section>
        </div>
      </div>

      <!-- 甘特 -->
      <div v-else class="tb-gantt">
        <div class="tb-gantt-head">
          <span>排期（开始 → 截止）</span>
          <span class="tb-muted">{{ ganttRangeLabel }}</span>
        </div>
        <div v-for="row in ganttRows" :key="row.issue.id" class="tb-gantt-row" @click="openDetail(row.issue.id)">
          <span class="tb-gantt-name">{{ row.issue.identifier }} {{ row.issue.title }}</span>
          <div class="tb-gantt-track">
            <div v-if="row.left !== null" class="tb-gantt-bar" :style="{ left: row.left + '%', width: row.width + '%' }" />
            <span v-else class="tb-muted tb-gantt-unscheduled">未排期</span>
          </div>
        </div>
        <div v-if="!ganttRows.length" class="tb-muted">还没有议题</div>
      </div>
    </div>

    <!-- 议题详情 -->
    <el-drawer v-model="drawerOpen" :size="isMobileShell ? '100%' : '580px'" :title="detailTitle" destroy-on-close append-to-body>
      <template v-if="store.detail">
        <div class="tb-detail-actions">
          <el-button size="small" @click="openInNewConversation">在新对话打开</el-button>
          <el-button v-if="store.detail.issue.status === 'todo'" size="small" type="primary" @click="onClaim">
            认领
          </el-button>
          <el-button v-if="store.detail.issue.status === 'in_progress'" size="small" @click="onSubmitReview">
            提交测试
          </el-button>
          <el-button v-if="store.detail.issue.status === 'in_review'" size="small" type="warning" plain @click="rejectDialog = true">
            测试打回
          </el-button>
          <el-button v-if="store.detail.issue.status === 'in_review'" size="small" type="success" @click="onAccept">
            验收通过
          </el-button>
          <el-button size="small" @click="startEdit">编辑</el-button>
        </div>

        <div class="tb-muted tb-mt">
          提示：若议题绑定的会话是「只读」权限，智能体的认领 / 流转 / 写验证记录会被服务端拒绝（读不受影响）。
        </div>

        <TaskAiDelegation
          :issue="store.detail.issue"
          class="tb-mt"
          @updated="refreshCurrentIssue"
        />

        <el-descriptions :column="1" size="small" border class="tb-desc">
          <el-descriptions-item label="状态">
            <el-select
              size="small"
              :model-value="store.detail.issue.status"
              @change="(value: BoardIssueStatus) => onStatusChange(store.detail!.issue, value)"
            >
              <el-option v-for="c in BOARD_COLUMNS" :key="c.key" :label="c.label" :value="c.key" />
            </el-select>
          </el-descriptions-item>
          <el-descriptions-item label="优先级">
            <el-select
              size="small"
              :model-value="store.detail.issue.priority"
              @change="(value: BoardIssuePriority) => onPriorityChange(value)"
            >
              <el-option v-for="(label, key) in BOARD_PRIORITY_LABELS" :key="key" :label="label" :value="key" />
            </el-select>
          </el-descriptions-item>
          <el-descriptions-item label="负责人">
            <el-select
              size="small"
              clearable
              filterable
              placeholder="未分配"
              :model-value="store.detail.issue.assigneeAgentId"
              @change="(value: string) => onAssigneeChange(value)"
            >
              <el-option v-for="a in agentOptions" :key="a.id" :label="a.name" :value="a.id" />
            </el-select>
          </el-descriptions-item>
          <el-descriptions-item label="受派人">
            <div class="tb-assignees">
              <span v-for="a in store.detail.issue.assignees" :key="`${a.kind}:${a.id}`" class="tb-chip" :class="`is-${a.kind}`">
                {{ a.name }}<i v-if="a.kind === 'agent'" class="tb-chip-role">智能体</i>
              </span>
              <span v-if="!store.detail.issue.assignees.length" class="tb-muted">未分派</span>
              <el-button size="small" text type="primary" @click="openAssign">分派</el-button>
            </div>
          </el-descriptions-item>
          <el-descriptions-item v-if="store.detail.issue.issueType === 'bug'" label="类型">
            <el-tag size="small" type="danger">缺陷</el-tag>
            <el-button
              v-if="store.detail.issue.parentIssueId"
              size="small"
              text
              @click="openDetail(store.detail!.issue.parentIssueId!)"
            >
              查看来源议题
            </el-button>
          </el-descriptions-item>
          <el-descriptions-item label="排期">
            <div class="tb-date-row">
              <el-date-picker
                size="small"
                type="date"
                value-format="x"
                placeholder="开始"
                :model-value="store.detail.issue.startAt"
                @change="(value: string | null) => onDateChange('startAt', value)"
              />
              <el-date-picker
                size="small"
                type="date"
                value-format="x"
                placeholder="截止"
                :model-value="store.detail.issue.dueAt"
                @change="(value: string | null) => onDateChange('dueAt', value)"
              />
            </div>
          </el-descriptions-item>
          <el-descriptions-item label="版本">v{{ store.detail.issue.version }}</el-descriptions-item>
          <el-descriptions-item label="开发上下文">
            <div>
              <span v-if="store.detail.issue.workspacePath">目录：{{ store.detail.issue.workspacePath }}</span>
              <span v-if="store.detail.issue.gitBranch"> · 分支：{{ store.detail.issue.gitBranch }}</span>
              <span v-if="store.detail.issue.worktreePath"> · worktree：{{ store.detail.issue.worktreePath }}</span>
              <span v-if="store.detail.issue.conversationId"> · 会话：{{ store.detail.issue.conversationId }}</span>
              <span
                v-if="!store.detail.issue.workspacePath && !store.detail.issue.conversationId && !store.detail.issue.worktreePath"
              >
                未绑定
              </span>
            </div>
            <div class="tb-worktree-row">
              <el-input v-model="worktreeBranch" size="small" placeholder="分支名（缺省 board/编号）" />
              <el-button size="small" @click="onBindWorktree">绑定 worktree</el-button>
            </div>
          </el-descriptions-item>
        </el-descriptions>

        <section class="tb-section">
          <h4>描述</h4>
          <div v-if="editing">
            <el-input v-model="editForm.title" size="small" placeholder="标题" class="tb-mb" />
            <el-input v-model="editForm.description" type="textarea" :rows="8" placeholder="需求与验收条件" />
            <div class="tb-detail-actions">
              <el-button size="small" type="primary" @click="saveEdit">保存</el-button>
              <el-button size="small" @click="editing = false">取消</el-button>
            </div>
          </div>
          <MarkdownPreview v-else :content="store.detail.issue.description || '（无描述）'" />
        </section>

        <section class="tb-section">
          <h4>关系</h4>
          <div class="tb-rel-row">
            <span class="tb-rel-label">前置阻塞</span>
            <el-tag
              v-for="b in store.detail.relations.blockedBy"
              :key="b.id"
              size="small"
              type="warning"
              @click="openDetail(b.id)"
            >
              {{ b.identifier }} {{ b.title }}
            </el-tag>
            <span v-if="!store.detail.relations.blockedBy.length" class="tb-muted">无</span>
          </div>
          <div class="tb-rel-row">
            <span class="tb-rel-label">父议题</span>
            <el-tag v-for="p in store.detail.relations.parent" :key="p.id" size="small" @click="openDetail(p.id)">
              {{ p.identifier }} {{ p.title }}
            </el-tag>
            <span v-if="!store.detail.relations.parent.length" class="tb-muted">无</span>
          </div>
          <div class="tb-rel-add">
            <el-select v-model="relationForm.type" size="small" class="tb-filter">
              <el-option label="被它阻塞" value="blocks" />
              <el-option label="它是父议题" value="parent" />
              <el-option label="相关" value="related" />
            </el-select>
            <el-select v-model="relationForm.toIssueId" size="small" filterable placeholder="选择议题" class="tb-rel-select">
              <el-option
                v-for="other in relationCandidates"
                :key="other.id"
                :label="`${other.identifier} ${other.title}`"
                :value="other.id"
              />
            </el-select>
            <el-button size="small" @click="submitRelation">添加</el-button>
          </div>
        </section>

        <section class="tb-section">
          <h4>附件（会话产物）</h4>
          <div v-for="att in store.detail.attachments" :key="att.id" class="tb-attachment">
            <span class="tb-att-name">{{ att.name }}</span>
            <span class="tb-muted tb-att-path">{{ att.path }}</span>
            <el-button size="small" text type="danger" @click="onDetach(att.id)">摘掉</el-button>
          </div>
          <div v-if="!store.detail.attachments.length" class="tb-muted">还没有附件</div>
          <div v-if="store.detail.issue.conversationId" class="tb-rel-add">
            <el-select v-model="attachFileId" size="small" filterable placeholder="选择会话产物" class="tb-rel-select">
              <el-option v-for="f in conversationFiles" :key="f.id" :label="f.name" :value="f.id" />
            </el-select>
            <el-button size="small" @click="onAttach">挂上</el-button>
          </div>
          <div v-else class="tb-muted">议题绑定会话后，可把会话产物挂成附件</div>
        </section>

        <section class="tb-section">
          <h4>
            审批
            <el-button size="small" text type="primary" @click="openApproval">发起审批</el-button>
          </h4>
          <div v-if="flowItems.length" class="tb-flow">
            <template v-for="(item, index) in flowItems" :key="item.key">
              <span class="tb-flow-node" :class="[`is-${item.state}`, `is-type-${item.type}`]" :title="item.sub">
                {{ item.label }}
                <i v-if="item.type === 'condition'" class="tb-flow-sub">{{ item.sub }}</i>
              </span>
              <span v-if="index < flowItems.length - 1" class="tb-flow-arrow">→</span>
            </template>
            <span class="tb-flow-arrow">→</span>
            <span class="tb-flow-node" :class="store.detail.issue.status === 'done' ? 'is-approved' : 'is-todo'">验收</span>
          </div>
          <div v-for="ap in store.detail.approvals" :key="ap.id" class="tb-approval" :class="`is-${ap.status}`">
            <div class="tb-approval-head">
              <span class="tb-approval-step">{{ ap.step }}</span>
              <el-tag size="small" :type="ap.status === 'approved' ? 'success' : ap.status === 'rejected' ? 'danger' : 'warning'">
                {{ ap.status === 'approved' ? '已通过' : ap.status === 'rejected' ? '已驳回' : '待审批' }}
              </el-tag>
              <span class="tb-muted">{{ ap.approvers.map((a) => a.name).join('、') }}</span>
            </div>
            <div v-if="ap.comment" class="tb-muted">{{ ap.comment }}</div>
            <div v-if="ap.formData" class="tb-approval-form">
              <div v-for="[key, value] in formEntries(ap)" :key="key" class="tb-approval-form-row">
                <span class="tb-muted">{{ formFieldLabel(ap.formId, String(key)) }}</span>
                <span>{{ String(value) }}</span>
              </div>
            </div>
            <div v-if="ap.status === 'pending'" class="tb-approval-actions">
              <el-button v-if="ap.formId && !ap.formData" size="small" @click="openFill(ap.id, ap.formId!)">
                填写表单
              </el-button>
              <el-button v-if="ap.editFields.length" size="small" @click="openEditForm(ap)">改表单</el-button>
              <el-button size="small" type="success" plain @click="onDecideApproval(ap.id, true)">通过</el-button>
              <el-button size="small" type="danger" plain @click="onDecideApproval(ap.id, false)">驳回</el-button>
              <el-button size="small" text @click="openTransfer(ap.id)">转交</el-button>
              <el-button size="small" text @click="openAddSigner(ap.id)">加签</el-button>
              <el-button size="small" text @click="onRemind(ap.id)">催办</el-button>
              <el-button v-if="ap.decided.length" size="small" text type="warning" @click="onResetApproval(ap.id)">
                重开
              </el-button>
            </div>
            <div v-else class="tb-muted">由 {{ ap.decidedBy || '—' }} 于 {{ formatTime(ap.decidedAt || 0) }} 处理</div>
          </div>
          <div v-if="!store.detail.approvals.length" class="tb-muted">还没有审批单</div>
        </section>

        <section v-if="store.detail.bugs.length" class="tb-section">
          <h4>由它引出的缺陷（{{ store.detail.bugs.length }}）</h4>
          <div v-for="bug in store.detail.bugs" :key="bug.id" class="tb-bug-row" @click="openDetail(bug.id)">
            <span class="tb-ident">{{ bug.identifier }}</span>
            <span class="tb-bug-title">{{ bug.title }}</span>
            <el-tag size="small" :type="bug.status === 'done' ? 'success' : 'danger'">{{ statusLabel(bug.status) }}</el-tag>
          </div>
        </section>

        <section class="tb-section">
          <h4>评论与验证记录</h4>
          <div v-for="c in store.detail.comments" :key="c.id" class="tb-comment" :class="`is-${c.kind}`">
            <div class="tb-comment-head">
              <span>{{ c.authorKind === 'agent' ? '智能体' : '我' }}</span>
              <el-tag size="small" :type="c.kind === 'agent_result' ? 'primary' : c.kind === 'verification' ? 'success' : c.kind === 'requirement' ? 'warning' : 'info'">
                {{ commentKindLabel(c.kind) }}
              </el-tag>
              <span class="tb-muted">{{ formatTime(c.createdAt) }}</span>
            </div>
            <MarkdownPreview :content="c.body" />
            <dl v-if="c.verification" class="tb-verify">
              <dt>改动</dt><dd>{{ c.verification.changes || '—' }}</dd>
              <dt>已验</dt><dd>{{ c.verification.verified || '—' }}</dd>
              <dt>未验</dt><dd class="tb-warn">{{ c.verification.unverified || '—' }}</dd>
              <dt>风险</dt><dd class="tb-warn">{{ c.verification.risks || '—' }}</dd>
            </dl>
          </div>
          <div v-if="!store.detail.comments.length" class="tb-muted">还没有评论</div>

          <div class="tb-comment-form">
            <el-select v-model="commentForm.kind" size="small" class="tb-filter">
              <el-option label="备注" value="note" />
              <el-option label="补充需求" value="requirement" />
              <el-option label="验证记录" value="verification" />
            </el-select>
            <el-input v-model="commentForm.body" type="textarea" :rows="3" placeholder="内容" />
            <template v-if="commentForm.kind === 'verification'">
              <el-input v-model="commentForm.changes" size="small" placeholder="改动" class="tb-mb" />
              <el-input v-model="commentForm.verified" size="small" placeholder="已验项（带具体结果）" class="tb-mb" />
              <el-input v-model="commentForm.unverified" size="small" placeholder="未验项" class="tb-mb" />
              <el-input v-model="commentForm.risks" size="small" placeholder="剩余风险" class="tb-mb" />
            </template>
            <el-button size="small" type="primary" @click="submitComment">发送</el-button>
          </div>
        </section>

        <section class="tb-section">
          <h4>活动记录</h4>
          <div v-for="a in store.detail.activity" :key="a.id" class="tb-activity">
            <span class="tb-muted">{{ formatTime(a.createdAt) }}</span>
            <span>{{ a.actorKind === 'agent' ? '智能体' : '我' }} · {{ a.action }}</span>
            <span v-if="a.fromStatus || a.toStatus" class="tb-muted">{{ a.fromStatus }} → {{ a.toStatus }}</span>
          </div>
        </section>
      </template>
    </el-drawer>

    <!-- 新建项目 -->
    <el-dialog v-model="projectDialog" title="新建看板项目" width="420px">
      <el-input v-model="projectForm.name" placeholder="项目名" class="tb-mb" />
      <el-input v-model="projectForm.readme" type="textarea" :rows="5" placeholder="项目约定（智能体规划前会先读）" />
      <template #footer>
        <el-button size="small" @click="projectDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitProject">创建</el-button>
      </template>
    </el-dialog>

    <!-- 新建议题 -->
    <el-dialog v-model="issueDialog" title="新建议题" width="520px">
      <el-input v-model="issueForm.title" placeholder="标题" class="tb-mb" />
      <el-input v-model="issueForm.description" type="textarea" :rows="6" placeholder="需求与验收条件（写清怎么算做完）" class="tb-mb" />
      <div class="tb-voice-row">
        <VoiceInputButton @text="onVoiceIssue" />
        <span class="tb-voice-tip">点「语音」说完自动写进描述</span>
      </div>
      <div class="tb-form-row">
        <el-select v-model="issueForm.status" size="small" class="tb-filter">
          <el-option v-for="c in BOARD_COLUMNS" :key="c.key" :label="c.label" :value="c.key" />
        </el-select>
        <el-select v-model="issueForm.priority" size="small" class="tb-filter">
          <el-option v-for="(label, key) in BOARD_PRIORITY_LABELS" :key="key" :label="label" :value="key" />
        </el-select>
      </div>
      <template #footer>
        <el-button size="small" @click="issueDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitIssue">创建</el-button>
      </template>
    </el-dialog>

    <!-- 自动化（自动认领） -->
    <el-dialog v-model="automationDialog" title="自动认领" width="460px">
      <el-switch v-model="automationForm.enabled" active-text="启用自动认领" />
      <div class="tb-mt">
        <el-select v-model="automationForm.agentId" size="small" clearable filterable placeholder="执行智能体（缺省项目默认）" class="tb-full">
          <el-option v-for="a in agentOptions" :key="a.id" :label="a.name" :value="a.id" />
        </el-select>
      </div>
      <div class="tb-mt">
        <el-select v-model="automationForm.permissionMode" size="small" class="tb-full">
          <el-option label="默认（按需授权）" value="default" />
          <el-option label="全放行" value="all" />
          <el-option label="只读" value="readonly" />
        </el-select>
      </div>
      <div class="tb-mt">
        <el-input-number v-model="automationForm.maxPerTick" size="small" :min="1" :max="10" />
        <span class="tb-muted">每轮最多派发条数（60s 一轮）</span>
      </div>
      <div class="tb-muted tb-mt">
        只派「等待认领 + 未绑会话 + 前置已完成 + 无 no-auto-claim 标签」的议题；派发后仍由智能体自己认领。
      </div>
      <template #footer>
        <el-button size="small" @click="automationDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="saveAutomation">保存</el-button>
      </template>
    </el-dialog>

    <!-- 分派（人 + 智能体，可多人） -->
    <el-dialog v-model="assignDialog" title="分派议题" width="480px">
      <el-select v-model="assignForm.ids" multiple filterable placeholder="选择受派人（可多人）" class="tb-full">
        <el-option-group label="人">
          <el-option v-for="a in assignable.users" :key="`user:${a.id}`" :label="a.name" :value="`user:${a.id}`" />
        </el-option-group>
        <el-option-group label="智能体">
          <el-option v-for="a in assignable.agents" :key="`agent:${a.id}`" :label="a.name" :value="`agent:${a.id}`" />
        </el-option-group>
      </el-select>
      <div class="tb-muted tb-mt">受派人可以是人也可以是智能体；认领的智能体会自动加进这张清单。</div>
      <template #footer>
        <el-button size="small" @click="assignDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitAssign">保存分派</el-button>
      </template>
    </el-dialog>

    <!-- 测试打回 -->
    <el-dialog v-model="rejectDialog" title="测试打回" width="520px">
      <el-input
        v-model="rejectForm.reason"
        type="textarea"
        :rows="4"
        placeholder="看到了什么 / 期望是什么（会写进评论，并生成一张缺陷单派回开发）"
      />
      <el-checkbox v-model="rejectForm.createBug" class="tb-mt">同时生成缺陷单（派给同一位开发）</el-checkbox>
      <template #footer>
        <el-button size="small" @click="rejectDialog = false">取消</el-button>
        <el-button size="small" type="warning" @click="submitReject">确认打回</el-button>
      </template>
    </el-dialog>

    <!-- 发起审批（OA 地基） -->
    <el-dialog v-model="approvalDialog" title="发起审批" width="480px">
      <el-input v-model="approvalForm.step" placeholder="审批环节，例如：上线审批 / 预算审批" class="tb-mb" />
      <el-select v-model="approvalForm.ids" multiple filterable placeholder="审批人（可多人）" class="tb-full">
        <el-option-group label="人">
          <el-option v-for="a in assignable.users" :key="`user:${a.id}`" :label="a.name" :value="`user:${a.id}`" />
        </el-option-group>
        <el-option-group label="智能体">
          <el-option v-for="a in assignable.agents" :key="`agent:${a.id}`" :label="a.name" :value="`agent:${a.id}`" />
        </el-option-group>
      </el-select>
      <el-input v-model="approvalForm.comment" placeholder="说明（可选）" class="tb-mt" />
      <div class="tb-muted tb-mt">有未处理的审批时，「验收通过」会被服务端拒绝 —— 这是审批与验收的最小闭环。</div>
      <template #footer>
        <el-button size="small" @click="approvalDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitApproval">发起</el-button>
      </template>
    </el-dialog>

    <!-- 审批流程设计器（对齐钉钉/飞书的流程设计：发起 → 节点 → 结束） -->
    <el-dialog v-model="workflowDialog" title="审批流程设计" width="860px" top="5vh">
      <div class="tb-muted tb-mb">
        发起人 → 流程节点 → 结束。节点可加「审批人 / 抄送人 / 条件分支」：审批人支持或签、会签、依次，
        也能设为自动通过或自动拒绝；条件分支命中后，它后面的节点才走；节点还能绑一张表单，发起时填、审批人照着批。
      </div>

      <div class="tb-fd">
        <div class="tb-fd-node is-start">发起人</div>
        <template v-for="(node, index) in workflowForm.nodes" :key="node.id">
          <div class="tb-fd-link" />
          <div class="tb-fd-node" :class="`is-${node.type}`">
            <div class="tb-fd-head">
              <el-tag size="small" :type="node.type === 'approver' ? 'primary' : node.type === 'cc' ? 'info' : 'warning'">
                {{ node.type === 'approver' ? '审批人' : node.type === 'cc' ? '抄送人' : '条件分支' }}
              </el-tag>
              <el-input v-model="node.name" size="small" class="tb-fd-name" placeholder="节点名" />
              <el-button size="small" text @click="moveFlowNode(index, -1)">↑</el-button>
              <el-button size="small" text @click="moveFlowNode(index, 1)">↓</el-button>
              <el-button size="small" text type="danger" @click="removeFlowNode(index)">删除</el-button>
            </div>

            <div v-if="node.type === 'condition'" class="tb-fd-branches">
              <div v-for="(branch, bi) in node.branches" :key="branch.id" class="tb-fd-row">
                <span class="tb-muted">如果</span>
                <el-select v-model="branch.field" size="small" class="tb-fd-sel-sm">
                  <el-option label="优先级" value="priority" />
                  <el-option label="议题类型" value="issueType" />
                  <el-option label="标题" value="title" />
                  <el-option label="编号" value="identifier" />
                </el-select>
                <el-select v-model="branch.op" size="small" class="tb-fd-sel-sm">
                  <el-option label="等于" value="eq" />
                  <el-option label="包含" value="contains" />
                  <el-option label="大于" value="gt" />
                  <el-option label="小于" value="lt" />
                </el-select>
                <el-input v-model="branch.value" size="small" placeholder="urgent / bug" class="tb-fd-val" />
                <span class="tb-muted">→ 跳到</span>
                <el-select v-model="branch.target" size="small" class="tb-fd-sel" placeholder="目标节点">
                  <el-option
                    v-for="target in workflowForm.nodes.filter((n) => n.type !== 'condition')"
                    :key="target.id"
                    :label="target.name || '未命名节点'"
                    :value="target.id"
                  />
                </el-select>
                <el-button size="small" text type="danger" @click="removeBranch(index, bi)">×</el-button>
              </div>
              <div class="tb-fd-row">
                <span class="tb-muted">都不命中 → 跳到</span>
                <el-select v-model="node.elseTarget" size="small" clearable placeholder="（继续往下走）" class="tb-fd-sel">
                  <el-option
                    v-for="target in workflowForm.nodes.filter((n) => n.type !== 'condition')"
                    :key="target.id"
                    :label="target.name || '未命名节点'"
                    :value="target.id"
                  />
                </el-select>
                <el-button size="small" text @click="addBranch(index)">+ 分支</el-button>
              </div>
            </div>

            <div v-else class="tb-fd-row">
              <el-select v-model="node.ids" size="small" multiple filterable placeholder="选择人 / 智能体 / 角色 / 组织" class="tb-fd-people">
                <el-option-group label="人">
                  <el-option v-for="a in assignable.users" :key="`user:${a.id}`" :label="a.name" :value="`user:${a.id}`" />
                </el-option-group>
                <el-option-group label="智能体">
                  <el-option v-for="a in assignable.agents" :key="`agent:${a.id}`" :label="a.name" :value="`agent:${a.id}`" />
                </el-option-group>
                <el-option-group label="角色">
                  <el-option v-for="a in assignable.roles" :key="`role:${a.id}`" :label="a.name" :value="`role:${a.id}`" />
                </el-option-group>
                <el-option-group label="组织（含子部门）">
                  <el-option v-for="a in assignable.orgs" :key="`org:${a.id}`" :label="a.name" :value="`org:${a.id}`" />
                </el-option-group>
                <el-option-group label="组织负责人">
                  <el-option
                    v-for="a in assignable.orgs"
                    :key="`orgLeader:${a.id}`"
                    :label="`${a.name}负责人`"
                    :value="`orgLeader:${a.id}`"
                  />
                </el-option-group>
                <el-option-group label="直属上级">
                  <el-option
                    v-for="a in assignable.users"
                    :key="`manager:${a.id}`"
                    :label="`${a.name}的上级`"
                    :value="`manager:${a.id}`"
                  />
                </el-option-group>
                <el-option-group label="连续多级上级">
                  <el-option
                    v-for="a in assignable.users"
                    :key="`managerChain:${a.id}`"
                    :label="`${a.name}的两级上级`"
                    :value="`managerChain:${a.id}#2`"
                  />
                  <el-option
                    v-for="a in assignable.users"
                    :key="`managerChain3:${a.id}`"
                    :label="`${a.name}的三级上级`"
                    :value="`managerChain:${a.id}#3`"
                  />
                </el-option-group>
              </el-select>
              <template v-if="node.type === 'approver'">
                <el-select v-model="node.mode" size="small" class="tb-fd-sel">
                  <el-option label="或签（任一人）" value="any" />
                  <el-option label="会签（全部）" value="all" />
                  <el-option label="依次审批" value="sequential" />
                </el-select>
                <el-select v-model="node.auto" size="small" class="tb-fd-sel">
                  <el-option label="人工审批" value="manual" />
                  <el-option label="自动通过" value="approve" />
                  <el-option label="自动拒绝" value="reject" />
                </el-select>
                <el-select v-model="node.onReject" size="small" class="tb-fd-sel">
                  <el-option label="驳回即结束" value="end" />
                  <el-option label="驳回重启流程" value="restart" />
                </el-select>
                <el-select v-model="node.formId" size="small" clearable placeholder="绑定表单" class="tb-fd-sel">
                  <el-option v-for="f in workflowForm.forms" :key="f.id" :label="f.name || '未命名表单'" :value="f.id" />
                </el-select>
              </template>
            </div>

            <div v-if="node.type === 'approver' && node.formId" class="tb-fd-row">
              <span class="tb-muted">可见字段</span>
              <el-select v-model="node.formReadFields" size="small" multiple collapse-tags placeholder="空 = 全部可见" class="tb-fd-people">
                <el-option v-for="f in fieldsOfForm(node.formId)" :key="f.key" :label="f.label" :value="f.key" />
              </el-select>
              <span class="tb-muted">可编辑</span>
              <el-select v-model="node.formEditFields" size="small" multiple collapse-tags placeholder="空 = 只读" class="tb-fd-people">
                <el-option v-for="f in fieldsOfForm(node.formId)" :key="f.key" :label="f.label" :value="f.key" />
              </el-select>
            </div>

            <div v-if="node.type === 'approver'" class="tb-fd-row">
              <span class="tb-muted">超时</span>
              <el-input-number v-model="node.timeoutHours" size="small" :min="0" :max="720" controls-position="right" class="tb-fd-hours" />
              <span class="tb-muted">小时 →</span>
              <el-select v-model="node.timeoutAction" size="small" class="tb-fd-sel">
                <el-option label="仅提醒" value="remind" />
                <el-option label="自动通过" value="approve" />
                <el-option label="自动拒绝" value="reject" />
              </el-select>
              <span class="tb-muted">0 小时 = 不限时</span>
            </div>
          </div>
        </template>
        <div class="tb-fd-link" />
        <div class="tb-fd-node is-end">结束</div>
      </div>

      <div class="tb-fd-add">
        <el-button size="small" @click="addFlowNode('approver')">+ 审批人</el-button>
        <el-button size="small" @click="addFlowNode('cc')">+ 抄送人</el-button>
        <el-button size="small" @click="addFlowNode('condition')">+ 条件分支</el-button>
        <span class="tb-muted tb-fd-rounds">
          驳回重启最多
          <el-input-number v-model="workflowForm.maxRounds" size="small" :min="1" :max="10" controls-position="right" />
          轮
        </span>
      </div>

      <h4 class="tb-wf-h4">表单模板</h4>
      <div v-for="(form, fi) in workflowForm.forms" :key="form.id" class="tb-wf-form-card">
        <div class="tb-wf-step-row">
          <el-input v-model="form.name" size="small" placeholder="表单名，如：上线变更单" class="tb-wf-name" />
          <el-button size="small" text type="danger" @click="removeWorkflowForm(fi)">删除表单</el-button>
        </div>
        <div v-for="(field, key) in form.fields" :key="`${form.id}-${key}`" class="tb-wf-field-row">
          <el-input v-model="field.label" size="small" placeholder="字段名，如：风险等级" class="tb-wf-field-label" />
          <el-select v-model="field.type" size="small" class="tb-wf-field-type">
            <el-option label="单行文本" value="text" />
            <el-option label="多行文本" value="textarea" />
            <el-option label="数字" value="number" />
            <el-option label="日期" value="date" />
            <el-option label="下拉" value="select" />
            <el-option label="勾选" value="checkbox" />
          </el-select>
          <el-input
            v-if="field.type === 'select'"
            v-model="field.options"
            size="small"
            placeholder="选项，逗号分隔"
            class="tb-wf-field-options"
          />
          <el-checkbox v-model="field.required">必填</el-checkbox>
          <el-button size="small" text type="danger" @click="removeWorkflowField(fi, key)">×</el-button>
        </div>
        <el-button size="small" @click="addWorkflowField(fi)">添加字段</el-button>
      </div>
      <el-button size="small" @click="addWorkflowForm">添加表单</el-button>

      <template #footer>
        <el-button size="small" @click="workflowDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="saveWorkflow">保存流程</el-button>
      </template>
    </el-dialog>

    <!-- 补填审批表单 -->
    <el-dialog v-model="fillDialog" :title="fillMode === 'edit' ? '修改审批表单' : '填写审批表单'" width="520px">
      <div v-for="field in fillFields" :key="field.key" class="tb-fill-row">
        <label>{{ field.label }}<i v-if="field.required" class="tb-required">*</i></label>
        <el-select v-if="field.type === 'select'" v-model="fillValues[field.key]" size="small" class="tb-full">
          <el-option v-for="o in field.options || []" :key="o" :label="o" :value="o" />
        </el-select>
        <el-checkbox v-else-if="field.type === 'checkbox'" v-model="fillValues[field.key]">是</el-checkbox>
        <el-input
          v-else
          v-model="fillValues[field.key]"
          size="small"
          :type="field.type === 'textarea' ? 'textarea' : 'text'"
          :rows="field.type === 'textarea' ? 3 : undefined"
        />
      </div>
      <div class="tb-muted">
        {{ fillMode === 'edit' ? '只列出该节点「可编辑」的字段；其余字段保持发起人填写的内容。' : '命中「自动通过」规则时，提交后这条审批会直接通过（系统代办）。' }}
      </div>
      <template #footer>
        <el-button size="small" @click="fillDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitFill">提交表单</el-button>
      </template>
    </el-dialog>

    <!-- 转交 / 加签 -->
    <el-dialog v-model="transferDialog" :title="signMode === 'add' ? '加签' : '转交审批'" width="480px">
      <el-select v-model="transferForm.ids" size="small" multiple filterable :placeholder="signMode === 'add' ? '加给谁' : '转交给谁'" class="tb-full">
        <el-option-group label="人">
          <el-option v-for="a in assignable.users" :key="`user:${a.id}`" :label="a.name" :value="`user:${a.id}`" />
        </el-option-group>
        <el-option-group label="智能体">
          <el-option v-for="a in assignable.agents" :key="`agent:${a.id}`" :label="a.name" :value="`agent:${a.id}`" />
        </el-option-group>
        <el-option-group label="角色">
          <el-option v-for="a in assignable.roles" :key="`role:${a.id}`" :label="a.name" :value="`role:${a.id}`" />
        </el-option-group>
        <el-option-group label="组织">
          <el-option v-for="a in assignable.orgs" :key="`org:${a.id}`" :label="a.name" :value="`org:${a.id}`" />
        </el-option-group>
      </el-select>
      <div class="tb-muted tb-mt">
        {{ signMode === 'add' ? '加签是在原审批人之外追加（保留已表态记录）；会签/依次审批下，新加的人也要表态。' : '角色/组织会在提交时展开成具体的人；转交后原有表态记录清空。' }}
      </div>
      <template #footer>
        <el-button size="small" @click="transferDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitTransfer">{{ signMode === 'add' ? '加签' : '转交' }}</el-button>
      </template>
    </el-dialog>

    <!-- 站内信 -->
    <el-dialog v-model="notifyDialog" title="通知" width="520px">
      <div class="tb-notify-head">
        <span class="tb-muted">{{ store.unreadCount ? `${store.unreadCount} 条未读` : '没有未读通知' }}</span>
        <el-button size="small" text @click="onMarkAllRead">全部已读</el-button>
      </div>
      <div
        v-for="item in store.notifications"
        :key="item.id"
        class="tb-notify-item"
        :class="{ 'is-unread': !item.readAt }"
        @click="openNotification(item)"
      >
        <div class="tb-notify-title">{{ item.title }}</div>
        <div v-if="item.body" class="tb-muted">{{ item.body }}</div>
        <div class="tb-muted">{{ formatTime(item.createdAt) }}</div>
      </div>
      <el-empty v-if="!store.notifications.length" description="还没有通知" />
    </el-dialog>

    <!-- 导入 -->
    <el-dialog v-model="importDialog" title="导入看板（生成新项目）" width="520px">
      <input type="file" accept="application/json" @change="onImportFile" />
      <el-input v-model="importText" type="textarea" :rows="8" placeholder="或直接粘贴导出的 JSON" class="tb-mt" />
      <template #footer>
        <el-button size="small" @click="importDialog = false">取消</el-button>
        <el-button size="small" type="primary" @click="submitImport">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Filter, MoreFilled } from '@element-plus/icons-vue';
import MarkdownPreview from '../components/code/MarkdownPreview.vue';
import VoiceInputButton from '../components/common/VoiceInputButton.vue';
import EmptyState from '../components/common/EmptyState.vue';
import TaskAiDelegation from '../components/task/TaskAiDelegation.vue';
import { useAgentStore } from '../stores/agent';
import { useAuthStore } from '../stores/auth';
import { useMobileShell } from '../composables/useMobileShell';
import {
  BOARD_COLUMNS,
  BOARD_PRIORITY_LABELS,
  useTaskBoardStore,
  type BoardApproval,
  type BoardAssignee,
  type BoardApproverMode,
  type BoardCommentKind,
  type BoardFormField,
  type BoardFormFieldType,
  type BoardIssue,
  type BoardIssuePriority,
  type BoardIssueStatus,
  type BoardNodeAuto,
  type BoardNodeType,
  type BoardNotification,
  type BoardRelationType,
} from '../stores/taskBoard';

const store = useTaskBoardStore();
const agentStore = useAgentStore();
const authStore = useAuthStore();
const router = useRouter();
const isMobileShell = useMobileShell();
const mobileFiltersOpen = ref(false);

type ViewMode = 'board' | 'list' | 'dashboard' | 'gantt';
const viewMode = ref<ViewMode>('board');

const filters = reactive<{
  query: string;
  status: BoardIssueStatus | '';
  priority: BoardIssuePriority | '';
  assignee: string;
  label: string;
}>({ query: '', status: '', priority: '', assignee: '', label: '' });

const drawerOpen = ref(false);
const editing = ref(false);
const editForm = reactive({ title: '', description: '' });
const dragging = ref<BoardIssue | null>(null);
const worktreeBranch = ref('');
const attachFileId = ref('');
const conversationFiles = ref<Array<{ id: string; name: string; path: string; size: number }>>([]);

const projectDialog = ref(false);
const projectForm = reactive({ name: '', readme: '' });

const issueDialog = ref(false);
const issueForm = reactive<{
  title: string;
  description: string;
  status: BoardIssueStatus;
  priority: BoardIssuePriority;
}>({ title: '', description: '', status: 'todo', priority: 'medium' });

const automationDialog = ref(false);
const automationForm = reactive<{ enabled: boolean; agentId: string; permissionMode: string; maxPerTick: number }>({
  enabled: false,
  agentId: '',
  permissionMode: 'default',
  maxPerTick: 1,
});

const importDialog = ref(false);
const importText = ref('');

// ── 分派 / 转测试 / 打回 / 审批 ──
const assignDialog = ref(false);
const assignForm = reactive<{ ids: string[] }>({ ids: [] });
const rejectDialog = ref(false);
const rejectForm = reactive({ reason: '', createBug: true });
const approvalDialog = ref(false);
const approvalForm = reactive<{ step: string; ids: string[]; comment: string }>({ step: '', ids: [], comment: '' });
const assignable = ref<{
  users: BoardAssignee[];
  agents: BoardAssignee[];
  roles: BoardAssignee[];
  orgs: BoardAssignee[];
}>({ users: [], agents: [], roles: [], orgs: [] });

// 审批模板（流程设计器）+ 表单
const workflowDialog = ref(false);
type FlowBranchDraft = {
  id: string;
  name: string;
  field: string;
  op: 'eq' | 'gt' | 'lt' | 'contains';
  value: string;
  target: string;
};
type FlowNodeDraft = {
  id: string;
  type: BoardNodeType;
  name: string;
  ids: string[];
  mode: BoardApproverMode;
  auto: BoardNodeAuto;
  formId: string;
  onReject: 'end' | 'restart';
  branches: FlowBranchDraft[];
  elseTarget: string;
  formReadFields: string[];
  formEditFields: string[];
  timeoutHours: number;
  timeoutAction: 'remind' | 'approve' | 'reject';
};
const workflowForm = reactive<{
  maxRounds: number;
  nodes: FlowNodeDraft[];
  forms: Array<{
    id: string;
    name: string;
    fields: Array<{ key: string; label: string; type: BoardFormFieldType; required: boolean; options: string }>;
  }>;
}>({ maxRounds: 2, nodes: [], forms: [] });

const commentForm = reactive<{
  kind: BoardCommentKind;
  body: string;
  changes: string;
  verified: string;
  unverified: string;
  risks: string;
}>({ kind: 'note', body: '', changes: '', verified: '', unverified: '', risks: '' });

const relationForm = reactive<{ type: BoardRelationType; toIssueId: string }>({ type: 'blocks', toIssueId: '' });

const agentOptions = computed(() => agentStore.agents.map((a) => ({ id: a.id, name: a.name })));

const detailTitle = computed(() =>
  store.detail ? `${store.detail.issue.identifier} ${store.detail.issue.title}` : '议题详情',
);

/** 审批流程图节点：优先用已挂的审批单（真实状态），没有就用项目模板（待办态） */
/** 流程地图：按模板节点顺序展示（含条件分支/抄送），审批状态用已挂的审批单回填 */
interface FlowItem {
  key: string;
  label: string;
  sub: string;
  state: string;
  type: 'approver' | 'cc' | 'condition';
}
const flowItems = computed<FlowItem[]>(() => {
  const nodes = store.activeProject?.workflow?.nodes || [];
  const approvals = store.detail?.approvals || [];
  return nodes.map((node) => {
    if (node.type === 'condition') {
      const branches = (node.branches || []).map((branch) => `${branch.field}=${branch.value}`).join(' / ');
      return {
        key: node.id,
        label: node.name || '条件分支',
        sub: branches || '条件分支',
        state: 'condition',
        type: 'condition' as const,
      };
    }
    if (node.type === 'cc') {
      return { key: node.id, label: node.name, sub: '抄送', state: 'cc', type: 'cc' as const };
    }
    const approval = approvals.find((item) => item.step === node.name);
    return {
      key: node.id,
      label: node.name,
      sub: node.approvers.length ? `${node.approvers.length} 人 · ${node.mode === 'all' ? '会签' : node.mode === 'sequential' ? '依次' : '或签'}` : '',
      state: approval ? approval.status : approvals.length ? 'skipped' : 'todo',
      type: 'approver' as const,
    };
  });
});

const flowSteps = computed<Array<{ name: string; state: string }>>(() => {
  const approvals = store.detail?.approvals || [];
  if (approvals.length) return approvals.map((a) => ({ name: a.step, state: a.status }));
  return (store.activeProject?.workflow?.nodes || [])
    .filter((node) => node.type === 'approver')
    .map((node) => ({ name: node.name, state: 'todo' }));
});
const filteredIssues = computed(() =>
  store.issues.filter((issue) => {
    if (filters.status && issue.status !== filters.status) return false;
    if (filters.priority && issue.priority !== filters.priority) return false;
    if (filters.assignee && issue.assigneeAgentId !== filters.assignee) return false;
    if (filters.label && !issue.labels.includes(filters.label)) return false;
    if (filters.query) {
      const q = filters.query.toLowerCase();
      const hit =
        issue.title.toLowerCase().includes(q) ||
        issue.description.toLowerCase().includes(q) ||
        issue.identifier.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  }),
);

const visibleColumns = computed(() =>
  BOARD_COLUMNS.map((col) => ({
    ...col,
    issues: filteredIssues.value.filter((issue) => issue.status === col.key),
  })),
);

const dashboardKpis = computed(() => [
  { key: 'total', label: '议题总数', value: filteredIssues.value.length },
  { key: 'todo', label: '等待认领', value: countByStatus('todo') },
  { key: 'in_progress', label: '处理中', value: countByStatus('in_progress') },
  { key: 'in_review', label: '等你确认', value: countByStatus('in_review') },
  { key: 'blocked', label: '遇到阻碍', value: countByStatus('blocked') },
  { key: 'done', label: '完成', value: countByStatus('done') },
]);

const assigneeRows = computed(() => {
  const map = new Map<string, number>();
  for (const issue of filteredIssues.value) {
    if (!issue.assigneeAgentId) continue;
    map.set(issue.assigneeAgentId, (map.get(issue.assigneeAgentId) || 0) + 1);
  }
  return [...map.entries()].map(([id, count]) => ({ id, name: agentName(id), count }));
});

const overdueIssues = computed(() => {
  const now = Date.now();
  return filteredIssues.value.filter(
    (issue) => issue.dueAt && issue.dueAt < now && issue.status !== 'done' && issue.status !== 'canceled',
  );
});

const ganttRows = computed(() => {
  const withDates = filteredIssues.value.filter((i) => i.startAt || i.dueAt);
  const starts = withDates.map((i) => i.startAt || i.dueAt || 0);
  const ends = withDates.map((i) => i.dueAt || i.startAt || 0);
  const min = starts.length ? Math.min(...starts) : 0;
  const max = ends.length ? Math.max(...ends) : 0;
  const span = Math.max(max - min, 1);
  return filteredIssues.value.map((issue) => {
    const start = issue.startAt || issue.dueAt;
    const end = issue.dueAt || issue.startAt;
    if (!start || !end) return { issue, left: null as number | null, width: 0 };
    const left = ((start - min) / span) * 100;
    const width = Math.max(((end - start) / span) * 100, 2);
    return { issue, left: Math.min(Math.max(left, 0), 98), width: Math.min(width, 100 - left) };
  });
});

const ganttRangeLabel = computed(() => {
  const rows = ganttRows.value.filter((r) => r.left !== null);
  if (!rows.length) return '';
  const starts = rows.map((r) => r.issue.startAt || r.issue.dueAt || 0);
  const ends = rows.map((r) => r.issue.dueAt || r.issue.startAt || 0);
  return `${formatDate(Math.min(...starts))} → ${formatDate(Math.max(...ends))}`;
});

/** 关系候选：同项目其它议题（排除自己与已有父议题） */
const relationCandidates = computed(() => {
  const current = store.detail?.issue;
  if (!current) return [];
  const parentIds = new Set((store.detail?.relations.parent || []).map((i) => i.id));
  return store.issues.filter((i) => i.projectId === current.projectId && i.id !== current.id && !parentIds.has(i.id));
});

function countByStatus(status: BoardIssueStatus): number {
  return filteredIssues.value.filter((i) => i.status === status).length;
}

function countByPriority(priority: BoardIssuePriority): number {
  return filteredIssues.value.filter((i) => i.priority === priority).length;
}

function percent(count: number, total: number): string {
  if (!total) return '0%';
  return `${Math.round((count / total) * 100)}%`;
}

function statusLabel(status: BoardIssueStatus): string {
  return BOARD_COLUMNS.find((c) => c.key === status)?.label || status;
}

function agentName(agentId: string | null): string {
  if (!agentId) return '—';
  return agentOptions.value.find((a) => a.id === agentId)?.name || agentId;
}

function commentKindLabel(kind: BoardCommentKind): string {
  if (kind === 'agent_result') return 'AI 结果';
  if (kind === 'verification') return '验证记录';
  if (kind === 'requirement') return '需求';
  return '备注';
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function resetFilters(): void {
  filters.query = '';
  filters.status = '';
  filters.priority = '';
  filters.assignee = '';
  filters.label = '';
}

/** 移动端筛选角标：提示当前生效的筛选条件数量 */
const activeFilterCount = computed(() => {
  let count = 0;
  if (filters.query.trim()) count++;
  if (filters.status) count++;
  if (filters.priority) count++;
  if (filters.assignee) count++;
  if (filters.label.trim()) count++;
  return count;
});

/** 新建议题：没有项目时先引导新建项目（移动端按钮不再灰掉无反馈） */
function openIssueDialog(): void {
  if (!store.activeProjectId) {
    ElMessage.info('先新建一个看板项目，再创建议题');
    projectDialog.value = true;
    return;
  }
  issueDialog.value = true;
}

function onMobileToolbarCommand(command: string): void {
  if (command === 'new-project') projectDialog.value = true;
  else if (command === 'delete-project') void onDeleteProject();
  else if (command === 'automation') openAutomation();
  else if (command === 'workflow') openWorkflow();
  else if (command === 'notifications') void onOpenNotifications();
  else if (command === 'export') void onExport();
  else if (command === 'import') importDialog.value = true;
}

function goBack(): void {
  void router.push('/chat');
}

async function onProjectChange(): Promise<void> {
  store.closeIssue();
  drawerOpen.value = false;
  await store.loadIssues();
}

async function openDetail(id: string): Promise<void> {
  try {
    await store.openIssue(id);
    drawerOpen.value = true;
    editing.value = false;
    worktreeBranch.value = '';
    attachFileId.value = '';
    conversationFiles.value = store.detail?.issue.conversationId
      ? await store.listConversationFiles(store.detail.issue.conversationId)
      : [];
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '读取议题详情失败');
  }
}

function onDragStart(issue: BoardIssue): void {
  dragging.value = issue;
}

async function onDrop(status: BoardIssueStatus): Promise<void> {
  const issue = dragging.value;
  dragging.value = null;
  if (!issue || issue.status === status) return;
  await onStatusChange(issue, status);
}

async function onStatusChange(issue: BoardIssue, status: BoardIssueStatus): Promise<void> {
  if (issue.status === status) return;
  try {
    await store.moveIssue(issue.id, status, issue.version);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '流转失败');
  }
}

async function onPriorityChange(priority: BoardIssuePriority): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.patchIssue(issue.id, { priority }, issue.version);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '更新优先级失败');
  }
}

async function onAssigneeChange(agentId: string): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.patchIssue(issue.id, { assigneeAgentId: agentId || null }, issue.version);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '更新负责人失败');
  }
}

async function onDateChange(field: 'startAt' | 'dueAt', value: string | null): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.patchIssue(issue.id, { [field]: value ? Number(value) : null }, issue.version);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '更新排期失败');
  }
}

async function onAccept(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.acceptIssue(issue.id, issue.version);
    ElMessage.success('已验收通过');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '验收失败');
  }
}

// ── 分派 / 转测试 / 打回 / 审批 ──
async function loadAssignable(): Promise<void> {
  try {
    assignable.value = await store.loadAssignableActors();
  } catch {
    /* 选择器拉不到时不影响手动输入 */
  }
}

function toActorIds(list: BoardAssignee[]): string[] {
  return list.map((a) => `${a.kind}:${a.id}`);
}

function parseActorIds(ids: string[]): BoardAssignee[] {
  const pool = [
    ...assignable.value.users,
    ...assignable.value.agents,
    ...assignable.value.roles,
    ...assignable.value.orgs,
  ];
  return ids.map((raw) => {
    const idx = raw.indexOf(':');
    const prefix = raw.slice(0, idx);
    let rest = raw.slice(idx + 1);
    let levels: number | undefined;
    if (prefix === 'managerChain' && rest.includes('#')) {
      const [id, levelText] = rest.split('#');
      rest = id;
      levels = Number(levelText) || 2;
    }
    const kind: BoardAssignee['kind'] =
      prefix === 'agent'
        ? 'agent'
        : prefix === 'role'
          ? 'role'
          : prefix === 'org'
            ? 'org'
            : prefix === 'orgLeader'
              ? 'orgLeader'
              : prefix === 'manager'
                ? 'manager'
                : prefix === 'managerChain'
                  ? 'managerChain'
                  : 'user';
    const hit = pool.find((a) => a.kind === kind && a.id === rest);
    return { id: rest, kind, name: hit?.name || rest, ...(levels ? { levels } : {}) };
  });
}

function openAssign(): void {
  const issue = store.detail?.issue;
  if (!issue) return;
  assignForm.ids = toActorIds(issue.assignees);
  void loadAssignable();
  assignDialog.value = true;
}

async function submitAssign(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.assignIssue(issue.id, parseActorIds(assignForm.ids), issue.version);
    assignDialog.value = false;
    ElMessage.success('已保存分派');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '分派失败');
  }
}

/** 人工认领：服务端要求带认领人/会话/智能体之一，这里带当前登录用户 */
async function onClaim(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.claimIssue(issue.id, {
      version: issue.version,
      assignee: {
        id: authStore.user?.id || 'guest',
        kind: 'user',
        name: authStore.user?.username || '我',
      },
    });
    ElMessage.success('已认领');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '认领失败');
  }
}

async function refreshCurrentIssue(): Promise<void> {
  if (!store.detail) return;
  const issueId = store.detail.issue.id;
  await Promise.all([store.openIssue(issueId), store.loadIssues()]);
}

async function onSubmitReview(): Promise<void> {  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.submitForReview(issue.id, undefined, issue.version);
    ElMessage.success('已交给测试');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '转测试失败');
  }
}

async function submitReject(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  if (!rejectForm.reason.trim()) {
    ElMessage.warning('请写打回原因');
    return;
  }
  try {
    const dev = issue.assignees.find((a) => a.kind === 'user');
    const result = await store.rejectToDev(issue.id, {
      reason: rejectForm.reason,
      dev,
      createBug: rejectForm.createBug,
      version: issue.version,
    });
    rejectDialog.value = false;
    rejectForm.reason = '';
    ElMessage.success(result.bug ? `已打回，并生成缺陷单 ${result.bug.identifier}` : '已打回');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '打回失败');
  }
}

// ── 审批模板（项目级工作流）──
function openWorkflow(): void {
  const project = store.activeProject;
  if (!project) return;
  workflowForm.maxRounds = project.workflow?.maxRounds || 2;
  workflowForm.nodes = (project.workflow?.nodes || []).map((node) => ({
    id: node.id,
    type: node.type,
    name: node.name,
    ids: toActorIds(node.approvers),
    mode: node.mode,
    auto: node.auto,
    formId: node.formId || '',
    onReject: node.onReject === 'restart' ? 'restart' : 'end',
    branches: (node.branches || []).map((branch) => ({
      id: branch.id,
      name: branch.name,
      field: branch.field,
      op: branch.op,
      value: branch.value,
      target: branch.target,
    })),
    elseTarget: node.elseTarget || '',
    formReadFields: node.formReadFields || [],
    formEditFields: node.formEditFields || [],
    timeoutHours: node.timeoutHours || 0,
    timeoutAction: node.timeoutAction || 'remind',
  }));
  workflowForm.forms = (project.workflow?.forms || []).map((form) => ({
    id: form.id,
    name: form.name,
    fields: form.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required === true,
      options: (field.options || []).join(','),
    })),
  }));
  void loadAssignable();
  workflowDialog.value = true;
}

function addFlowNode(type: BoardNodeType): void {
  const base: FlowNodeDraft = {
    id: `n_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    type,
    name: type === 'cc' ? '抄送' : type === 'condition' ? '条件分支' : '审批',
    ids: [],
    mode: 'any',
    auto: 'manual',
    formId: '',
    onReject: 'end',
    branches: type === 'condition' ? [newBranch()] : [],
    elseTarget: '',
    formReadFields: [],
    formEditFields: [],
    timeoutHours: 0,
    timeoutAction: 'remind',
  };
  workflowForm.nodes.push(base);
}

function newBranch(): FlowBranchDraft {
  return {
    id: `br_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`,
    name: '',
    field: 'priority',
    op: 'eq',
    value: '',
    target: '',
  };
}

function addBranch(nodeIndex: number): void {
  workflowForm.nodes[nodeIndex].branches.push(newBranch());
}

function removeBranch(nodeIndex: number, branchIndex: number): void {
  workflowForm.nodes[nodeIndex].branches.splice(branchIndex, 1);
}

function removeFlowNode(index: number): void {
  workflowForm.nodes.splice(index, 1);
}

function moveFlowNode(index: number, delta: number): void {
  const target = index + delta;
  if (target < 0 || target >= workflowForm.nodes.length) return;
  const [node] = workflowForm.nodes.splice(index, 1);
  workflowForm.nodes.splice(target, 0, node);
}

function addWorkflowForm(): void {
  workflowForm.forms.push({ id: `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: '', fields: [] });
}

function removeWorkflowForm(index: number): void {
  workflowForm.forms.splice(index, 1);
}

function addWorkflowField(formIndex: number): void {
  workflowForm.forms[formIndex].fields.push({ key: '', label: '', type: 'text', required: false, options: '' });
}

function removeWorkflowField(formIndex: number, fieldIndex: number): void {
  workflowForm.forms[formIndex].fields.splice(fieldIndex, 1);
}

async function saveWorkflow(): Promise<void> {
  const project = store.activeProject;
  if (!project) return;
  const forms = workflowForm.forms
    .filter((form) => form.name.trim() && form.fields.some((field) => field.label.trim()))
    .map((form) => ({
      id: form.id,
      name: form.name.trim(),
      fields: form.fields
        .filter((field) => field.label.trim())
        .map((field) => ({
          key: (field.key || field.label).trim(),
          label: field.label.trim(),
          type: field.type,
          ...(field.required ? { required: true } : {}),
          ...(field.type === 'select'
            ? { options: field.options.split(',').map((o) => o.trim()).filter(Boolean) }
            : {}),
        })),
    }));
  const nodes = workflowForm.nodes
    .map((node) => ({
      id: node.id,
      type: node.type,
      name: node.name.trim(),
      approvers: node.type === 'condition' ? [] : parseActorIds(node.ids),
      mode: node.mode,
      auto: node.auto,
      ...(node.type !== 'condition' && node.formId ? { formId: node.formId } : {}),
      ...(node.type === 'approver' && node.onReject === 'restart' ? { onReject: 'restart' as const } : {}),
      ...(node.type === 'approver' && node.formReadFields.length ? { formReadFields: node.formReadFields } : {}),
      ...(node.type === 'approver' && node.formEditFields.length ? { formEditFields: node.formEditFields } : {}),
      ...(node.type === 'approver' && node.timeoutHours > 0
        ? { timeoutHours: node.timeoutHours, timeoutAction: node.timeoutAction }
        : {}),
      ...(node.type === 'condition'
        ? {
            branches: node.branches
              .filter((branch) => branch.field && branch.value && branch.target)
              .map((branch) => ({
                id: branch.id,
                name: branch.name || branch.field,
                field: branch.field,
                op: branch.op,
                value: branch.value,
                target: branch.target,
              })),
            ...(node.elseTarget ? { elseTarget: node.elseTarget } : {}),
          }
        : {}),
    }))
    .filter((node) =>
      node.type === 'condition'
        ? (node as any).branches?.length > 0
        : node.name && (node.approvers.length || node.auto !== 'manual'),
    );
  try {
    await store.updateProject(project.id, {
      workflow: { nodes, forms, maxRounds: workflowForm.maxRounds },
    } as any);
    workflowDialog.value = false;
    ElMessage.success(`已保存 ${nodes.length} 个流程节点、${forms.length} 张表单`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存审批模板失败');
  }
}

// ── 补填 / 修改审批表单 ──
const fillDialog = ref(false);
const fillTarget = ref<{ approvalId: string; formId: string } | null>(null);
const fillFields = ref<BoardFormField[]>([]);
const fillValues = reactive<Record<string, unknown>>({});
const fillMode = ref<'fill' | 'edit'>('fill');

/** 审批卡片里把表单 key 翻成中文标签 */
function formFieldLabel(formId: string | null, key: string): string {
  const form = store.activeProject?.workflow?.forms?.find((f) => f.id === formId);
  return form?.fields.find((f) => f.key === key)?.label || key;
}

function openFill(approvalId: string, formId: string): void {
  const form = store.activeProject?.workflow?.forms?.find((f) => f.id === formId);
  if (!form) {
    ElMessage.warning('找不到这张表单模板，可能已被项目管理员删除');
    return;
  }
  fillMode.value = 'fill';
  fillTarget.value = { approvalId, formId };
  fillFields.value = form.fields;
  for (const key of Object.keys(fillValues)) delete fillValues[key];
  for (const field of form.fields) fillValues[field.key] = field.type === 'checkbox' ? false : '';
  fillDialog.value = true;
}

/** 审批人改表单：只渲染该节点「可编辑字段」 */
function openEditForm(approval: BoardApproval): void {
  if (!approval.formId) return;
  const form = store.activeProject?.workflow?.forms?.find((f) => f.id === approval.formId);
  if (!form) {
    ElMessage.warning('找不到这张表单模板');
    return;
  }
  const editable = new Set(approval.editFields);
  fillMode.value = 'edit';
  fillTarget.value = { approvalId: approval.id, formId: approval.formId };
  fillFields.value = form.fields.filter((field) => editable.has(field.key));
  for (const key of Object.keys(fillValues)) delete fillValues[key];
  for (const field of fillFields.value) {
    fillValues[field.key] = approval.formData?.[field.key] ?? (field.type === 'checkbox' ? false : '');
  }
  fillDialog.value = true;
}

async function submitFill(): Promise<void> {
  const target = fillTarget.value;
  if (!target) return;
  try {
    if (fillMode.value === 'edit') {
      await store.updateApprovalForm(target.approvalId, { ...fillValues });
      fillDialog.value = false;
      ElMessage.success('表单已更新');
      return;
    }
    const approval = await store.fillApprovalForm(target.approvalId, { ...fillValues });
    fillDialog.value = false;
    ElMessage.success(approval.status === 'approved' ? '已提交，命中自动通过规则，审批已自动通过' : '已提交表单');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : fillMode.value === 'edit' ? '更新表单失败' : '提交表单失败');
  }
}

/** 审批卡片里按「可见字段」过滤展示 */
function formEntries(approval: BoardApproval): Array<[string, unknown]> {
  if (!approval.formData) return [];
  const entries = Object.entries(approval.formData);
  if (!approval.readFields.length) return entries;
  const allowed = new Set(approval.readFields);
  return entries.filter(([key]) => allowed.has(key));
}

/** 设计师里按表单模板列字段（给字段权限多选） */
function fieldsOfForm(formId: string): Array<{ key: string; label: string }> {
  const form = workflowForm.forms.find((f) => f.id === formId);
  if (!form) return [];
  return form.fields
    .filter((f) => f.label.trim())
    .map((f) => ({ key: (f.key || f.label).trim(), label: f.label.trim() }));
}

// ── 站内信 ──
const notifyDialog = ref(false);

async function onOpenNotifications(): Promise<void> {
  try {
    await store.loadNotifications();
  } catch {
    /* 拉不到就当空列表 */
  }
  notifyDialog.value = true;
}

async function openNotification(item: BoardNotification): Promise<void> {
  try {
    await store.markNotificationRead(item.id);
  } catch {
    /* 标记失败不影响打开 */
  }
  if (item.issueId) {
    notifyDialog.value = false;
    await openDetail(item.issueId);
  }
}

async function onMarkAllRead(): Promise<void> {
  try {
    await store.markAllNotificationsRead();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '标记失败');
  }
}

function openApproval(): void {
  approvalForm.step = '';
  approvalForm.ids = [];
  approvalForm.comment = '';
  void loadAssignable();
  approvalDialog.value = true;
}

async function submitApproval(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  if (!approvalForm.ids.length) {
    ElMessage.warning('至少选一个审批人');
    return;
  }
  try {
    await store.requestApproval(issue.id, {
      step: approvalForm.step || '审批',
      approvers: parseActorIds(approvalForm.ids),
      comment: approvalForm.comment,
    });
    approvalDialog.value = false;
    ElMessage.success('已发起审批');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '发起审批失败');
  }
}

async function onDecideApproval(id: string, approve: boolean): Promise<void> {
  try {
    await store.decideApproval(id, { approve });
    ElMessage.success(approve ? '已通过' : '已驳回');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '审批失败');
  }
}

// ── 转交 / 加签 / 催办 / 重开 ──
const transferDialog = ref(false);
const transferForm = reactive<{ approvalId: string; ids: string[] }>({ approvalId: '', ids: [] });
const signMode = ref<'transfer' | 'add'>('transfer');

function openTransfer(approvalId: string): void {
  signMode.value = 'transfer';
  transferForm.approvalId = approvalId;
  transferForm.ids = [];
  void loadAssignable();
  transferDialog.value = true;
}

function openAddSigner(approvalId: string): void {
  signMode.value = 'add';
  transferForm.approvalId = approvalId;
  transferForm.ids = [];
  void loadAssignable();
  transferDialog.value = true;
}

async function submitTransfer(): Promise<void> {
  if (!transferForm.ids.length) {
    ElMessage.warning(signMode.value === 'add' ? '至少选一个加签对象' : '至少选一个转交对象');
    return;
  }
  try {
    const actors = parseActorIds(transferForm.ids);
    if (signMode.value === 'add') {
      await store.addApprover(transferForm.approvalId, actors);
      ElMessage.success('已加签');
    } else {
      await store.transferApproval(transferForm.approvalId, actors);
      ElMessage.success('已转交');
    }
    transferDialog.value = false;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '操作失败');
  }
}

async function onRemind(approvalId: string): Promise<void> {
  try {
    const sent = await store.remindApproval(approvalId);
    ElMessage.success(sent ? `已催办 ${sent} 人` : '当前审批人不是系统用户，没能发出通知');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '催办失败');
  }
}

async function onResetApproval(approvalId: string): Promise<void> {
  try {
    await store.resetApproval(approvalId);
    ElMessage.success('已重开该节点');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '重开失败');
  }
}

// 桌面通知：未读数增加时（SSE 推来的分派/审批/打回）弹系统通知；浏览器/Electron 都走 Notification API
watch(
  () => store.unreadCount,
  (next, prev) => {
    if (!next || next <= (prev ?? 0)) return;
    try {
      if (typeof Notification === 'undefined') return;
      if (Notification.permission === 'granted') {
        new Notification('任务看板', { body: `有 ${next} 条未读通知（分派 / 审批 / 打回）` });
      } else if (Notification.permission === 'default') {
        void Notification.requestPermission();
      }
    } catch {
      /* 非桌面环境静默 */
    }
  },
);

function startEdit(): void {
  const issue = store.detail?.issue;
  if (!issue) return;
  editForm.title = issue.title;
  editForm.description = issue.description;
  editing.value = true;
}

async function saveEdit(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.patchIssue(issue.id, { title: editForm.title, description: editForm.description }, issue.version);
    editing.value = false;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败');
  }
}

async function submitComment(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  if (!commentForm.body.trim()) {
    ElMessage.warning('评论内容不能为空');
    return;
  }
  const verification =
    commentForm.kind === 'verification'
      ? {
          changes: commentForm.changes,
          verified: commentForm.verified,
          unverified: commentForm.unverified,
          risks: commentForm.risks,
        }
      : undefined;
  try {
    await store.addComment(issue.id, { kind: commentForm.kind, body: commentForm.body, verification });
    commentForm.body = '';
    commentForm.changes = '';
    commentForm.verified = '';
    commentForm.unverified = '';
    commentForm.risks = '';
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '评论失败');
  }
}

async function submitRelation(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue || !relationForm.toIssueId) return;
  try {
    // 语义统一为「对方 → 当前议题」：blocks = 对方阻塞我；parent = 对方是我父议题
    const fromId = relationForm.type === 'related' ? issue.id : relationForm.toIssueId;
    const toId = relationForm.type === 'related' ? relationForm.toIssueId : issue.id;
    await store.addRelation(fromId, toId, relationForm.type);
    relationForm.toIssueId = '';
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '建立关系失败');
  }
}

async function onAttach(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue || !attachFileId.value) return;
  try {
    await store.attachFile(issue.id, attachFileId.value);
    attachFileId.value = '';
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '挂附件失败');
  }
}

async function onDetach(attachmentId: string): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.detachAttachment(attachmentId, issue.id);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '摘附件失败');
  }
}

async function onBindWorktree(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    await store.bindWorktree(issue.id, { branch: worktreeBranch.value || undefined }, issue.version);
    ElMessage.success('已绑定 worktree');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '绑定 worktree 失败');
  }
}

async function openInNewConversation(): Promise<void> {
  const issue = store.detail?.issue;
  if (!issue) return;
  try {
    const { conversationId } = await store.openInNewConversation(issue.id);
    drawerOpen.value = false;
    await router.push(`/chat/${conversationId}`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '打开新对话失败');
  }
}

async function submitProject(): Promise<void> {
  if (!projectForm.name.trim()) {
    ElMessage.warning('项目名不能为空');
    return;
  }
  try {
    await store.createProject({ name: projectForm.name, readme: projectForm.readme });
    projectDialog.value = false;
    projectForm.name = '';
    projectForm.readme = '';
    await store.loadIssues();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '创建项目失败');
  }
}

function onVoiceIssue(text: string): void {
  const t = text.trim();
  if (!t) return;
  if (!issueForm.title.trim()) {
    // 标题空 → 取首句做标题，其余进描述
    const first = t.split(/[。！？!?\n]/)[0].slice(0, 40);
    issueForm.title = first;
    const rest = t.slice(first.length).trim();
    if (rest) issueForm.description = (issueForm.description ? issueForm.description + '\n' : '') + rest;
  } else {
    issueForm.description = (issueForm.description ? issueForm.description + '\n' : '') + t;
  }
}

async function submitIssue(): Promise<void> {
  if (!store.activeProjectId) return;
  if (!issueForm.title.trim()) {
    ElMessage.warning('标题不能为空');
    return;
  }
  try {
    await store.createIssue({
      projectId: store.activeProjectId,
      title: issueForm.title,
      description: issueForm.description,
      status: issueForm.status,
      priority: issueForm.priority,
    });
    issueDialog.value = false;
    issueForm.title = '';
    issueForm.description = '';
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '创建议题失败');
  }
}

async function onDeleteProject(): Promise<void> {
  const project = store.activeProject;
  if (!project) return;
  try {
    await ElMessageBox.confirm(`删除看板项目「${project.name}」及其全部议题？此操作不可撤销。`, '删除项目', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return; // 用户取消
  }
  try {
    await store.deleteProject(project.id);
    drawerOpen.value = false;
    ElMessage.success('已删除项目');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '删除项目失败');
  }
}

function openAutomation(): void {
  const raw = (store.activeProject?.automation || {}) as Record<string, unknown>;
  const cfg = (raw.autoClaim || {}) as Record<string, unknown>;
  automationForm.enabled = cfg.enabled === true;
  automationForm.agentId = cfg.agentId ? String(cfg.agentId) : '';
  automationForm.permissionMode = cfg.permissionMode ? String(cfg.permissionMode) : 'default';
  automationForm.maxPerTick = Number(cfg.maxPerTick) > 0 ? Number(cfg.maxPerTick) : 1;
  automationDialog.value = true;
}

async function saveAutomation(): Promise<void> {
  const project = store.activeProject;
  if (!project) return;
  const automation = {
    ...(project.automation || {}),
    autoClaim: {
      enabled: automationForm.enabled,
      agentId: automationForm.agentId || undefined,
      permissionMode: automationForm.permissionMode,
      maxPerTick: automationForm.maxPerTick,
    },
  };
  try {
    await store.updateProject(project.id, { automation });
    automationDialog.value = false;
    ElMessage.success('自动化设置已保存');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存自动化设置失败');
  }
}

async function onExport(): Promise<void> {
  const project = store.activeProject;
  if (!project) return;
  try {
    const data = await store.exportProject(project.id);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name}-board.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导出失败');
  }
}

function onImportFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    importText.value = String(reader.result || '');
  };
  reader.readAsText(file);
}

async function submitImport(): Promise<void> {
  if (!store.activeProjectId) return;
  if (!importText.value.trim()) {
    ElMessage.warning('请先选择或粘贴导出的 JSON');
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(importText.value);
  } catch {
    ElMessage.error('JSON 解析失败');
    return;
  }
  try {
    const result = await store.importProject(store.activeProjectId, parsed);
    importDialog.value = false;
    importText.value = '';
    ElMessage.success(`已导入 ${result.imported} 条议题到新项目「${result.project.name}」`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导入失败');
  }
}

watch(
  () => store.detail?.issue.conversationId,
  async (conversationId) => {
    conversationFiles.value = conversationId ? await store.listConversationFiles(conversationId) : [];
  },
);

onMounted(async () => {
  try {
    await store.refreshAll();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '读取看板失败');
  }
  void agentStore.loadAgents?.();
  try {
    await store.loadUnreadCount();
  } catch {
    /* 通知拉不到不影响看板 */
  }
  store.startStream();
});

onBeforeUnmount(() => {
  store.stopStream();
});
</script>

<style scoped>
/* ===== 页面骨架：与 PublishQueue / Notes 同一套房屋风格（--color-* token 驱动） ===== */
.task-board {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 14px;
  overflow: hidden;
  padding: 14px 20px 18px;
  background: transparent;
}

.tb-toolbar-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.tb-project-select {
  width: 200px;
}

/* ===== 工具条：视图切换 / 筛选 / 导入导出各占一组 ===== */
.tb-toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}

.tb-filters {
  display: flex;
  /* 筛选永远独占一行：工具条第一行留给「项目 + 操作 + 视图切换」，避免搜索框与
     状态列被挤到第二行左半、重置又落在看板切换下面那种半截错位。 */
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tb-toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  /* 靠右并与下方筛选行错开：第一行「操作 + 视图切换 + 自动化/导入导出」 */
  margin-left: auto;
}

.tb-search {
  width: 210px;
}

.tb-filter {
  width: 124px;
}

.tb-full {
  width: 100%;
}

.tb-stream {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-text-tertiary);
}

.tb-stream-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
}

.tb-stream.on {
  color: var(--el-color-success);
}

.tb-stream.on .tb-stream-dot {
  background: var(--el-color-success);
}

/* ===== 工作区：内容都在这张卡片里，四视图共用 ===== */
.tb-workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}

.tb-empty {
  margin: auto;
}

.tb-columns {
  display: flex;
  flex: 1;
  min-height: 0;
  align-items: stretch;
  gap: 12px;
  overflow-x: auto;
  padding: 14px;
}

.tb-col {
  display: flex;
  flex: 0 0 272px;
  min-height: 0;
  flex-direction: column;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--glass-bg-panel, var(--color-bg));
}

.tb-col-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px 10px;
}

.tb-col-label {
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
}

.tb-count {
  min-width: 22px;
  padding: 1px 7px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}

.tb-cards {
  display: flex;
  min-height: 48px;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.tb-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  /* 优先级色条：卡片刻意只靠一条 3px 左沿区分紧急度，不把整卡染色（避免整页花）。 */
  border-left: 3px solid transparent;
  border-radius: 8px;
  background: var(--color-surface);
  cursor: pointer;
  transition: border-color 0.16s ease, transform 0.16s ease;
}

.tb-card.is-urgent {
  border-left-color: var(--el-color-danger);
}

.tb-card.is-high {
  border-left-color: var(--el-color-warning);
}

.tb-card.is-medium {
  border-left-color: var(--color-primary);
}

.tb-card-desc {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.tb-card:hover {
  border-color: var(--color-primary);
  transform: translateY(-1px);
}

.tb-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.tb-ident {
  color: var(--color-text-tertiary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.tb-priority {
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 18px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
}

.tb-priority.is-urgent {
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 12%, transparent);
}

.tb-priority.is-high {
  color: var(--el-color-warning);
  background: color-mix(in srgb, var(--el-color-warning) 14%, transparent);
}

.tb-card-title {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-text);
  font-size: 13px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.tb-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.tb-chip {
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 18px;
}

.tb-chip.is-bound {
  border-color: color-mix(in srgb, var(--color-primary) 40%, transparent);
  color: var(--color-primary);
}

.tb-chip.is-ai {
  border-color: color-mix(in srgb, #f59e0b 44%, transparent);
  color: #9a5b00;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
}

.tb-status-select {
  width: 100%;
}

.tb-status-select :deep(.el-select__wrapper) {
  min-height: 24px;
  padding: 0 8px;
  font-size: 12px;
}

.tb-col-empty {
  padding: 16px 0;
  border: 1px dashed var(--color-border);
  border-radius: 8px;
  color: var(--color-text-tertiary);
  font-size: 12px;
  text-align: center;
}

/* ===== 列表 / 仪表盘 / 甘特 ===== */
.tb-list,
.tb-dashboard,
.tb-gantt {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 14px;
}

.tb-kpis {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.tb-kpi {
  display: flex;
  flex: 0 0 148px;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--glass-bg-panel, var(--color-bg));
}

.tb-kpi-label {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tb-kpi-value {
  color: var(--color-text);
  font-size: 22px;
  line-height: 1.2;
}

.tb-dash-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}

.tb-dash-card {
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}

.tb-dash-card h4 {
  margin: 0 0 10px;
  color: var(--color-text);
  font-size: 13px;
}

.tb-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
}

.tb-bar-label {
  width: 72px;
  color: var(--color-text-secondary);
}

.tb-bar-track {
  flex: 1;
  height: 8px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--color-bg);
}

.tb-bar-fill {
  height: 100%;
  border-radius: 4px;
  background: var(--color-primary);
}

.tb-bar-num {
  width: 28px;
  color: var(--color-text);
  text-align: right;
}

.tb-overdue {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  font-size: 12px;
  cursor: pointer;
}

.tb-overdue-title {
  flex: 1;
  overflow: hidden;
  color: var(--color-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tb-gantt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
}

.tb-gantt-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  cursor: pointer;
}

.tb-gantt-name {
  width: 220px;
  overflow: hidden;
  color: var(--color-text);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tb-gantt-track {
  position: relative;
  flex: 1;
  height: 16px;
  border-radius: 6px;
  background: var(--color-bg);
}

.tb-gantt-bar {
  position: absolute;
  top: 3px;
  height: 10px;
  border-radius: 5px;
  background: var(--color-primary);
}

.tb-gantt-unscheduled {
  position: absolute;
  top: 0;
  left: 8px;
  line-height: 16px;
}

/* ===== 详情抽屉 ===== */
.tb-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0;
}

.tb-desc {
  margin: 10px 0 12px;
}

.tb-date-row,
.tb-worktree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}

.tb-section {
  margin-top: 16px;
}

.tb-section h4 {
  margin: 0 0 8px;
  color: var(--color-text);
  font-size: 13px;
}

.tb-mb {
  margin-bottom: 8px;
}

.tb-mt {
  margin-top: 8px;
}

.tb-muted {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tb-warn {
  color: var(--el-color-warning);
}

.tb-rel-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.tb-rel-label {
  width: 64px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tb-rel-add {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.tb-rel-select {
  flex: 1;
}

.tb-attachment {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}

.tb-att-name {
  color: var(--color-text);
  font-weight: 600;
}

.tb-att-path {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tb-comment {
  margin-bottom: 8px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.tb-comment.is-verification {
  border-color: color-mix(in srgb, var(--el-color-success) 55%, var(--color-border));
}

.tb-comment-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  font-size: 12px;
}

.tb-verify {
  display: grid;
  grid-template-columns: 48px 1fr;
  gap: 4px 8px;
  margin: 8px 0 0;
  font-size: 12px;
}

.tb-verify dt {
  color: var(--color-text-secondary);
}

.tb-verify dd {
  margin: 0;
}

.tb-comment-form {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
}

.tb-activity {
  display: flex;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}

.tb-form-row {
  display: flex;
  gap: 8px;
}
.tb-voice-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.tb-voice-tip {
  font-size: 12px;
  color: var(--color-text-tertiary, #8b97ab);
}

/* ===== 分派 / 缺陷 / 审批 ===== */
.tb-bug {
  margin-left: 6px;
  padding: 0 4px;
  border-radius: 4px;
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 12%, transparent);
  font-size: 10px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.tb-card-assignees {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.tb-assignees {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.tb-chip.is-user {
  color: var(--color-text);
  background: var(--color-bg);
}

.tb-chip.is-agent {
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
}

.tb-chip-role {
  margin-left: 4px;
  font-size: 10px;
  font-style: normal;
  opacity: 0.7;
}

.tb-approval {
  margin-bottom: 8px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-border);
  border-radius: 8px;
}

.tb-approval.is-pending {
  border-left-color: var(--el-color-warning);
}

.tb-approval.is-approved {
  border-left-color: var(--el-color-success);
}

.tb-approval.is-rejected {
  border-left-color: var(--el-color-danger);
}

.tb-approval-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.tb-approval-step {
  font-size: 13px;
  font-weight: 600;
}

.tb-approval-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.tb-wf-step {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.tb-wf-name {
  width: 150px;
  flex: none;
}

.tb-wf-approvers {
  flex: 1;
  min-width: 0;
}

.tb-wf-h4 {
  margin: 14px 0 8px;
  color: var(--color-text);
  font-size: 13px;
}

.tb-wf-step-card,
.tb-wf-form-card {
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.tb-wf-step-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ===== 流程设计器 ===== */
.tb-fd {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 0;
  border: 1px dashed var(--color-border);
  border-radius: 10px;
  background: var(--color-bg);
}

.tb-fd-node {
  width: min(680px, 100%);
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.tb-fd-node.is-start,
.tb-fd-node.is-end {
  width: auto;
  padding: 4px 16px;
  border-radius: 999px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tb-fd-node.is-approver {
  border-left-color: var(--color-primary);
}

.tb-fd-node.is-cc {
  border-left-color: var(--el-color-info);
}

.tb-fd-node.is-condition {
  border-left-color: var(--el-color-warning);
}

.tb-fd-link {
  width: 2px;
  height: 14px;
  background: var(--color-border);
}

.tb-fd-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tb-fd-name {
  flex: 1;
  min-width: 0;
}

.tb-fd-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.tb-fd-people {
  flex: 1 1 180px;
  min-width: 0;
}

.tb-fd-sel {
  width: 150px;
  flex: none;
}

.tb-fd-sel-sm {
  width: 96px;
  flex: none;
}

.tb-fd-val {
  width: 150px;
  flex: none;
}

.tb-fd-add {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.tb-fd-branches {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.tb-fd-rounds {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.tb-fd-rounds :deep(.el-input-number) {
  width: 92px;
}

.tb-fd-hours :deep(.el-input-number) {
  width: 92px;
}

.tb-wf-form {
  width: 170px;
  flex: none;
}

.tb-wf-auto {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.tb-wf-auto-field {
  width: 130px;
  flex: none;
}

.tb-wf-auto-op {
  width: 96px;
  flex: none;
}

.tb-wf-auto-value {
  width: 120px;
  flex: none;
}

.tb-wf-field-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.tb-wf-field-label {
  width: 170px;
  flex: none;
}

.tb-wf-field-type {
  width: 118px;
  flex: none;
}

.tb-wf-field-options {
  flex: 1;
  min-width: 0;
}

.tb-fill-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.tb-fill-row > label {
  width: 110px;
  flex: none;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tb-fill-row > .el-input,
.tb-fill-row > .el-select {
  flex: 1;
}

.tb-required {
  margin-left: 2px;
  color: var(--el-color-danger);
  font-style: normal;
}

.tb-approval-form {
  margin-top: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--color-bg);
}

.tb-approval-form-row {
  display: flex;
  gap: 10px;
  font-size: 12px;
  line-height: 1.7;
}

.tb-approval-form-row > .tb-muted {
  width: 96px;
  flex: none;
}

/* ===== 站内信 / 流程图 / 缺陷回挂 ===== */
.tb-bell-badge {
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 9px;
  color: #fff;
  background: var(--el-color-danger);
  font-size: 11px;
  line-height: 16px;
}

.tb-notify-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.tb-notify-item {
  padding: 8px 10px;
  border-bottom: 1px solid var(--color-border);
  cursor: pointer;
}

.tb-notify-item:hover {
  background: var(--color-bg);
}

.tb-notify-item.is-unread .tb-notify-title {
  font-weight: 600;
}

.tb-notify-item.is-unread::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--el-color-primary);
  vertical-align: middle;
}

.tb-notify-title {
  font-size: 13px;
  line-height: 1.6;
}

.tb-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}

.tb-flow-node {
  padding: 2px 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 20px;
}

.tb-flow-node.is-approved {
  border-color: var(--el-color-success);
  color: var(--el-color-success);
}

.tb-flow-node.is-rejected {
  border-color: var(--el-color-danger);
  color: var(--el-color-danger);
}

.tb-flow-node.is-pending {
  border-color: var(--el-color-warning);
  color: var(--el-color-warning);
}

.tb-flow-node.is-skipped {
  opacity: 0.45;
  text-decoration: line-through;
}

.tb-flow-node.is-cc {
  border-style: dotted;
}

.tb-flow-node.is-condition {
  border-style: dashed;
  border-color: var(--el-color-warning);
  color: var(--el-color-warning);
}

.tb-flow-sub {
  display: block;
  margin-top: 1px;
  font-size: 10px;
  font-style: normal;
  line-height: 1.2;
  opacity: 0.75;
}

.tb-flow-arrow {
  color: var(--color-text-tertiary);
  font-size: 12px;
}

.tb-bug-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--color-border);
  cursor: pointer;
}

.tb-bug-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

@media (max-width: 900px) {
  .task-board {
    gap: 10px;
    padding: 12px;
  }

  .tb-col {
    flex-basis: 240px;
  }
}
</style>

<style>
/* 移动端任务看板：工具条改两列网格 ——
   第 1 行「项目选择 + 更多」、第 2 行「新建议题 + 筛选」、第 3 行「视图切换」整行；
   筛选面板展开为独立卡片，不再让「更多」「筛选」各自独占一行。 */
.platform-mobile .task-board {
  gap: 10px;
  padding: 10px 12px 16px;
  overflow-y: auto;
}
.platform-mobile .tb-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border-radius: 14px;
  background-color: var(--color-surface);
  box-shadow: var(--shadow-sm);
}
.platform-mobile .tb-toolbar-left {
  display: contents;
}
.platform-mobile .tb-toolbar-left > .el-button,
.platform-mobile .tb-toolbar-left .el-dropdown {
  margin: 0;
}
.platform-mobile .tb-project-select {
  grid-column: 1;
  grid-row: 1;
  width: 100%;
  min-width: 0;
}
.platform-mobile .tb-project-select .el-select__wrapper {
  min-height: var(--ctl-h);
  border-radius: 10px;
}
.platform-mobile .tb-toolbar-left > .el-dropdown {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
}
.platform-mobile .tb-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: var(--ctl-h);
  padding: 0 10px;
  border-radius: 10px;
}
.platform-mobile .tb-new-issue {
  grid-column: 1;
  grid-row: 2;
  width: 100%;
  min-height: var(--ctl-h);
  margin: 0;
  border-radius: 11px;
  font-weight: 600;
}
.platform-mobile .tb-mobile-filter-toggle {
  grid-column: 2;
  grid-row: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 84px;
  min-height: var(--ctl-h);
  margin: 0;
  border-radius: 11px;
}
.platform-mobile .tb-mobile-filter-toggle.is-active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background-color: color-mix(in srgb, var(--color-primary) 9%, transparent);
}
.platform-mobile .tb-filter-badge {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background-color: var(--color-primary);
  color: #fff;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}
.platform-mobile .tb-view-switch {
  grid-column: 1 / -1;
  grid-row: 3;
  display: flex;
  width: 100%;
  min-width: 0;
}
.platform-mobile .tb-view-switch .el-radio-button {
  min-width: 0;
  flex: 1;
}
.platform-mobile .tb-view-switch .el-radio-button__inner {
  width: 100%;
  padding: 8px 4px;
  font-size: 12.5px;
}
.platform-mobile .tb-filters {
  grid-column: 1 / -1;
  grid-row: 4;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background-color: var(--color-bg);
}
.platform-mobile .tb-filters-collapsed { display: none; }
.platform-mobile .tb-search {
  width: 100%;
  grid-column: 1 / -1;
}
.platform-mobile .tb-filter {
  width: 100%;
  min-width: 0;
}
.platform-mobile .tb-filters > .el-button {
  grid-column: 1 / -1;
  justify-self: end;
  min-height: var(--ctl-h);
  margin: 0;
  padding: 0 8px;
  color: var(--color-text-secondary);
}
.platform-mobile .tb-workspace {
  min-height: 320px;
  flex: 1 0 320px;
  border-radius: 14px;
}
.platform-mobile .tb-columns { padding: 10px; gap: 10px; }
.platform-mobile .tb-col { flex-basis: 82vw; border-radius: 12px; }
.platform-mobile .tb-list,
.platform-mobile .tb-dashboard,
.platform-mobile .tb-gantt { padding: 10px; }
.platform-mobile .tb-kpis {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.platform-mobile .tb-kpi { min-width: 0; }
.platform-mobile .tb-dash-grid { grid-template-columns: 1fr; }
.platform-mobile .tb-gantt-name { width: 120px; }
.platform-mobile .tb-empty { padding: 0 12px; }
</style>
