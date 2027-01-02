<template>
  <div
    ref="inputAreaEl"
    data-yz-id="chat-input-area"
    class="input-area"
    :class="{
      'is-mobile-collapsed': isMobileShell && !mobileExpanded,
      'is-mobile-running': isMobileShell && store.streaming,
    }"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="onDragOver"
    @dragleave="onDragLeave"
    @drop.prevent="onDrop"
  >
    <!-- 引用区（2026-10-28）：消息引用 / 文件引用 / 网页引用统一放在输入框**上方**，
         与下方「本次上传的附件」分成两行；三组共用一条横向滚动条，引再多也只占一行。
         ★ 右键 chip 出菜单（固定引用 / 打开 / 删除）—— 不再挂一个要额外点开的小箭头。 -->
    <div
      v-if="selectedWorkFiles.length > 0 || quotedMessages.length > 0 || allQuotedUrls.length > 0"
      class="file-chips ref-chips-bar"
    >
      <div
        v-for="f in selectedWorkFiles"
        :key="'f-' + f.path"
        class="file-chip ref-chip"
        :class="{ 'is-pinned': f.pinned }"
        :title="f.pinned ? `${f.path}
固定引用：之后每轮都会带上（右键可取消）` : `${f.path}
引用：只带这一次（右键可固定）`"
        @contextmenu.prevent="openRefMenu($event, { kind: 'file', key: f.path, name: f.name, path: f.path, pinned: f.pinned })"
      >
        <el-icon class="file-chip-icon" :style="{ color: refIconMeta(f).color }">
          <component :is="refIconMeta(f).icon" />
        </el-icon>
        <span class="file-chip-name">{{ f.name }}</span>
        <el-icon v-if="f.pinned" class="ref-pin-mark" :size="12"><Star /></el-icon>
      </div>

      <div
        v-for="q in quotedMessages"
        :key="'q-' + q.id"
        class="file-chip ref-chip quote-chip"
        :class="{ 'is-pinned': q.pinned }"
        :title="q.pinned ? `${q.preview}
固定引用：之后每轮都会带上（右键可取消）` : `${q.preview}
引用：只带这一次（右键可固定）`"
        @contextmenu.prevent="openRefMenu($event, { kind: 'quote', key: q.id, name: q.preview, pinned: q.pinned })"
      >
        <el-icon class="file-chip-icon quote-chip-icon"><ChatDotRound /></el-icon>
        <span class="file-chip-name">引用：{{ q.preview }}</span>
        <el-icon v-if="q.pinned" class="ref-pin-mark" :size="12"><Star /></el-icon>
      </div>

      <div
        v-for="q in allQuotedUrls"
        :key="'u-' + q.url"
        class="file-chip ref-chip url-chip"
        :class="{ 'is-pinned': q.pinned }"
        :title="q.pinned ? `${q.url}
固定引用：之后每轮都会带上（右键可取消）` : `${q.url}
引用：只带这一次（右键可固定）`"
        @contextmenu.prevent="openRefMenu($event, { kind: 'url', key: q.url, name: q.name, url: q.url, pinned: q.pinned })"
      >
        <el-icon class="file-chip-icon url-chip-icon"><Link /></el-icon>
        <span class="file-chip-name">{{ q.name }}</span>
        <el-icon v-if="q.pinned" class="ref-pin-mark" :size="12"><Star /></el-icon>
      </div>
    </div>

    <!-- 引用 chip 的右键菜单（2026-10-28） -->
    <Teleport to="body">
      <div
        v-if="refMenu.visible"
        class="ref-menu"
        :style="{ left: refMenu.x + 'px', top: refMenu.y + 'px' }"
        @click.stop
        @mousedown.stop
        @contextmenu.prevent
      >
        <button type="button" class="ref-menu-item" @click="onRefMenuCommand('pin')">
          <el-icon :size="13"><Star /></el-icon>
          <span>{{ refMenu.pinned ? '取消固定引用' : '固定引用' }}</span>
        </button>
        <button v-if="refMenu.kind !== 'quote'" type="button" class="ref-menu-item" @click="onRefMenuCommand('open')">
          <el-icon :size="13"><View /></el-icon>
          <span>{{ refMenu.kind === 'url' ? '打开页面' : '打开预览' }}</span>
        </button>
        <button type="button" class="ref-menu-item is-danger" @click="onRefMenuCommand('remove')">
          <el-icon :size="13"><Delete /></el-icon>
          <span>删除引用</span>
        </button>
      </div>
    </Teleport>

    <div v-if="computerControlPaused" class="computer-input-pause" role="status">
      <el-icon><VideoPause /></el-icon>
      <div>
        <strong>AI 已暂停，等待你交还控制</strong>
        <span>你正在操作目标窗口；交还前聊天输入不会发送给 AI。</span>
      </div>
    </div>

    <div v-if="store.currentGoal" class="goal-status-bar" :data-status="store.currentGoal.status">
      <el-icon class="goal-status-ic" :class="{ 'is-loading': goalIsActive }">
        <Loading v-if="goalIsActive" />
        <Check v-else-if="store.currentGoal.status === 'completed'" />
        <Clock v-else />
      </el-icon>
      <span class="goal-status-label">目标 · {{ goalStatusLabel }}</span>
      <span class="goal-status-objective" :title="store.currentGoal.objective">{{ store.currentGoal.objective }}</span>
      <span v-if="goalNeedsOperationReconcile" class="goal-status-hint" :title="formatGoalOperationArgs(unknownGoalOperation?.args)">
        {{ unknownGoalOperation?.toolName || '外部操作' }} 结果不明
      </span>
      <span v-if="store.currentGoal.status === 'retry_wait' && store.currentGoal.nextRunAt" class="goal-status-hint">
        {{ formatGoalRetry(store.currentGoal.nextRunAt) }}
      </span>
      <button
        v-if="goalNeedsOperationReconcile"
        type="button"
        class="goal-action-btn is-primary"
        @click="resolveGoalOperation('done')"
      >
        <el-icon><Check /></el-icon>已生效
      </button>
      <button
        v-if="goalNeedsOperationReconcile"
        type="button"
        class="goal-action-btn"
        @click="resolveGoalOperation('not_done')"
      >
        未生效，继续
      </button>
      <button
        v-else-if="store.currentGoal.status === 'needing_approval'"
        type="button"
        class="goal-action-btn is-primary"
        @click="approveGoal"
      >
        <el-icon><Check /></el-icon>验收通过
      </button>
      <button
        v-else-if="store.currentGoal.status === 'paused'"
        type="button"
        class="goal-action-btn"
        @click="resumeGoal"
      >
        <el-icon><CaretRight /></el-icon>继续
      </button>
      <button
        v-else-if="goalIsActive"
        type="button"
        class="goal-action-btn"
        @click="pauseGoal"
      >
        暂停
      </button>
      <button
        v-if="goalCanStop"
        type="button"
        class="goal-action-btn is-danger"
        @click="cancelGoal"
      >
        结束
      </button>
      <button
        v-if="goalCanSaveTemplate"
        type="button"
        class="goal-action-btn"
        @click="saveGoalTemplate"
      >
        存模板
      </button>
      <button
        v-if="store.currentGoal"
        type="button"
        class="goal-action-btn"
        @click="exportGoalAudit"
      >
        <el-icon><Download /></el-icon>审计
      </button>
    </div>

    <div class="input-box" :class="{ focused: inputFocused, 'is-dragover': dragOver }">

      <!-- 7.3 任务运行中：输入区上方常驻一行运行指示 + 停止按钮。
           步骤数来自 task_plan/task_step 登记的任务计划（有就显示 步骤 x/y，没有就转圈+文案）。
           ★ 有计划时点击该行可展开/收缩「主任务步骤详情」（与浏览器预览里的 pageAgent 步骤悬浮卡是两回事）。
           ★ 打断入口收敛：此处是唯一的「停止」，工具条发送键不再兼任停止（见下方发送按钮注释）。 -->
      <div
        v-if="store.streaming && !store.currentGoal"
        class="run-indicator"
        :class="{ expandable: planTotal > 0, 'is-paused': store.browserPaused }"
        @click="planTotal > 0 && (runDetailOpen = !runDetailOpen)"
      >
        <el-icon v-if="store.browserPaused" class="run-spinner"><VideoPause /></el-icon>
        <el-icon v-else class="run-spinner is-loading"><Loading /></el-icon>
        <span class="run-text">
          {{ store.browserPaused ? pauseIndicatorText : '任务运行中' }}
          <template v-if="planTotal"> · 步骤 {{ planDoneCount }}/{{ planTotal }}</template>
          · 已用时 <span class="run-elapsed">{{ formatDur(runElapsedSec) }}</span>
        </span>
        <el-icon v-if="planTotal > 0" class="run-caret" :class="{ open: runDetailOpen }"><CaretRight /></el-icon>
        <button
          v-if="store.browserPaused"
          type="button"
          class="run-stop-btn run-resume-btn"
          title="立即继续任务"
          @click.stop="store.resumeTask()"
        >继续</button>
        <button type="button" class="run-stop-btn" title="停止任务" @click.stop="stopChat">
          <span class="run-stop-square" aria-hidden="true"></span>停止
        </button>
        <!-- 顺便问（/btw，WorkBuddy 对标）：任务运行中问个不相干的小问题，不打断、不占任务上下文 -->
        <button type="button" class="run-stop-btn btw-btn" title="顺带问一句，不打断当前任务" @click.stop="btwOpen = !btwOpen">
          顺便问
        </button>
      </div>
      <div v-if="store.streaming && btwOpen" class="btw-panel" @click.stop>
        <div class="btw-row">
          <input
            v-model="btwQuestion"
            class="btw-input"
            placeholder="顺带问一句（不进入任务，也不打断它）"
            @keyup.enter="askBtw"
          />
          <button type="button" class="btw-send" :disabled="btwBusy || !btwQuestion.trim()" @click="askBtw">{{ btwBusy ? '…' : '问' }}</button>
        </div>
        <div v-if="btwAnswer" class="btw-answer">{{ btwAnswer }}</div>
      </div>

      <!-- 附件 chip（2026-12-31 用户实报「图片和文件能不能像 WorkBuddy 一样放输入框」）：
           chip 行从输入框**外部**下方移进 `.input-box` 内部、textarea 之上 —— 与 WorkBuddy 同款，
           附件在输入框本体里，发送/追加（含运行中入队）一条视觉流。hover 预览卡保持不变。 -->
      <div v-if="uploadedFiles.length > 0" class="file-chips">
        <el-popover
          v-for="(f, idx) in uploadedFiles"
          :key="idx"
          placement="top"
          trigger="hover"
          :width="320"
          :show-after="260"
          :hide-after="60"
          :show-arrow="false"
          popper-class="atp-popper"
        >
          <template #reference>
            <div class="file-chip">
              <el-icon class="file-chip-icon" :style="{ color: fileTypeMeta(f.name).color }">
                <component :is="fileTypeMeta(f.name).icon" />
              </el-icon>
              <span class="file-chip-name">{{ f.name }}</span>
              <span class="file-chip-size">{{ formatSize(f.size) }}</span>
              <el-button size="small" link class="file-chip-remove" @click="removeFile(idx)">
                <el-icon><Close /></el-icon>
              </el-button>
            </div>
          </template>
          <AttachmentPreview :file="f" />
        </el-popover>
      </div>
      <!-- 运行进度条：登记了任务计划按 步骤x/y 填充；没计划走不定态流动条（表示"在跑，但无步骤可量"） -->
      <div v-if="store.streaming && !store.currentGoal" class="run-progress" :class="{ indeterminate: planTotal === 0 }" aria-hidden="true">
        <div class="run-progress-fill" :style="planTotal > 0 ? { width: planPercent + '%' } : undefined"></div>
      </div>
      <!-- 结束状态回执：任务收尾后短暂停留 10s（完成/停止/失败 + 总耗时），新任务开跑即清 -->
      <div v-else-if="runResult" class="run-result" :class="runResult.status">
        <el-icon v-if="runResult.status === 'completed'" class="run-result-icon"><Check /></el-icon>
        <el-icon v-else-if="runResult.status === 'error'" class="run-result-icon"><Close /></el-icon>
        <span v-else class="run-result-icon run-result-square" aria-hidden="true"></span>
        <span class="run-text">{{ runResultLabel }} · 用时 {{ formatDur(runResult.seconds) }}</span>
      </div>
      <!-- 主任务步骤详情：整份任务计划（task_plan/task_step），点击运行指示行展开/收缩 -->
      <div v-if="store.streaming && runDetailOpen && planTotal > 0" class="run-steps">
        <div
          v-for="(s, i) in store.planSteps"
          :key="s.id || 'run-step-' + i"
          class="run-step is-clickable"
          :class="s.status"
          title="点击查看该步骤的运行详情"
          @click.stop="openPlanStep(i + 1)"
        >
          <span class="run-step-idx">{{ i + 1 }}</span>
          <el-icon v-if="s.status === 'done'" class="run-step-mark done"><Check /></el-icon>
          <el-icon v-else-if="s.status === 'running'" class="run-step-mark running is-loading"><Loading /></el-icon>
          <el-icon v-else-if="s.status === 'failed'" class="run-step-mark failed"><Close /></el-icon>
          <span v-else class="run-step-mark pending"></span>
          <div class="run-step-body">
            <div class="run-step-title">{{ s.title }}</div>
            <div v-if="s.note || s.description" class="run-step-note">{{ s.note || s.description }}</div>
          </div>
          <span v-if="planTopIndexes.has(i + 1)" class="run-step-top">Top</span>
          <span class="run-step-dur">{{ planStepDurText(s) }}</span>
        </div>
      </div>

      <!-- 追加消息队列：任务运行中发送的消息堆叠在输入框上方。
           限高 + 可滚动，逐条可「立即发送 / 编辑 / 删除」；任务收尾后未发出的会自动补发。 -->
      <div v-if="queuedList.length > 0" class="queue-panel">
        <div class="queue-head">
          <el-icon :size="12"><Clock /></el-icon>
          <span class="queue-head-text">{{ queuedList.length }} 条追加消息 · 任务本轮结束后自动发送</span>
        </div>
        <div class="queue-list">
          <div
            v-for="(q, i) in queuedList"
            :key="q.id"
            class="queue-item"
            :class="{
              dragging: queueDragId === q.id,
              'queue-drop-before': queueDropIndex === i,
              'queue-drop-after': queueDropIndex === queuedList.length && i === queuedList.length - 1,
            }"
            draggable="true"
            @dragstart="startQueueDrag($event, q.id)"
            @dragenter.prevent.stop
            @dragover.prevent.stop="onQueueDragOver($event, i)"
            @drop.prevent.stop="dropQueueItem($event, i)"
            @dragend="endQueueDrag"
          >
            <span class="queue-drag-handle" title="拖动调整发送顺序" aria-hidden="true">
              <el-icon :size="13"><Operation /></el-icon>
            </span>
            <span class="queue-idx">{{ i + 1 }}</span>
            <!-- ★ 追加消息支持附件（2026-12-31）：带附件的条目给一枚极简角标（数即可，不加 tip 文案） -->
            <span v-if="q.files?.length" class="queue-attach">
              <el-icon :size="12"><Document /></el-icon>{{ q.files.length }}
            </span>
            <div class="queue-text">{{ q.content }}</div>
            <div class="queue-actions">
              <el-tooltip content="立即发送（下一轮调用大模型时带上）" placement="top">
                <button type="button" class="queue-btn" aria-label="立即发送" @click="sendQueuedNow(q.id)">
                  <el-icon :size="13"><Promotion /></el-icon>
                </button>
              </el-tooltip>
              <el-tooltip content="编辑（回到输入框）" placement="top">
                <button type="button" class="queue-btn" aria-label="编辑" @click="editQueued(q.id)">
                  <el-icon :size="13"><EditPen /></el-icon>
                </button>
              </el-tooltip>
              <el-tooltip content="删除" placement="top">
                <button type="button" class="queue-btn danger" aria-label="删除" @click="removeQueued(q.id)">
                  <el-icon :size="13"><Delete /></el-icon>
                </button>
              </el-tooltip>
            </div>
          </div>
        </div>
      </div>

      <!-- ★ 移动端「默认小、点击变大」（用户拍板：默认 1 行，点击展开）：
           收起态给容器挂 `is-collapsed`，由 CSS 把 textarea 压成**恰好一行**
           （`.input-textarea .el-textarea__inner { height: 行高 + 内边距 }`），
           聚焦后去掉该类 → textarea 回到 autosize 配置的行数（移动展开态 3~6 行）。
           ⚠️ 为什么不靠 autosize 的 minRows=1：Element Plus 算高度时用
           `value || placeholder`，本输入框 placeholder 较长（"输入消息，Enter 发送…"）
           → **placeholder 把 1 行顶成 2 行**，minRows 形同虚设（实测 taHeight 恒 40px）。
           走 CSS 才能真正压到一行，且桌面端完全不受影响（类名只在移动端挂）。 -->
      <!-- ★ 移动端长按输入框弹自定义菜单（复制 / 粘贴 / 发送 / 新建任务）。
           ⚠️ 为什么不直接把 v-on 挂在 el-input 上：组件上的 v-on 走的是**自定义事件**，
              `toHandlers` 展开出来的原生事件名对组件无效 → 永远不会触发。
              所以包一层原生 div 承接 pointer 事件（Pointer 从 textarea 正常冒泡上来）。
           ★ 桌面端零影响：bindLongPress 内部只认 `pointerType === 'touch'`，
             鼠标按下直接 return（详见 useLongPress 文件头）。 -->
      <div
        class="input-textarea-wrap"
        :class="{ 'is-voice-hold-ready': voiceHoldReady }"
        v-on="bindLongPress(onInputLongPress)"
        @pointerdown="onInputHoldStart"
        @pointermove="onInputHoldMove"
        @pointerup="onInputHoldEnd"
        @pointercancel="onInputHoldCancel"
        @touchmove="onInputTouchMove"
        @contextmenu="onInputContextMenu"
        @mouseup="trackSelection"
        @keyup="trackSelection"
      >
        <el-input
          ref="inputRef"
          v-model="input"
          type="textarea"
          :autosize="inputAutosize"
          class="input-textarea"
          :class="{
            'is-collapsed': collapsedOneLine,
            'is-expanded': isMobileShell && mobileExpanded,
          }"
          :placeholder="computerControlPaused ? 'AI 已暂停，请在电脑操作面板交还控制' : (ghostVisible ? '' : inputPlaceholder)"
          :disabled="currentConvArchived || computerControlPaused"
          @keydown.enter.exact="onEnter"
          @keydown.enter.ctrl="onCtrlEnter"
          @keydown.up="onKeyUp"
          @keydown.down="onKeyDown"
          @keydown.tab="onTab"
          @keydown.esc="onEsc"
          @keydown.z.ctrl="onUndoRewrite"
          @keydown.z.meta="onUndoRewrite"
          @paste="onPaste"
          @focus="onInputFocus"
          @blur="onInputBlur"
        />
        <!-- 选区原地改写（2026-12-28）：选中 2~2000 字时出现 -->
        <button
          v-if="selRewrite.active"
          type="button"
          class="yz-sel-rewrite"
          :disabled="selRewrite.busy"
          title="把选中的内容整理一遍（Ctrl+Z 可撤销这次改写）"
          @mousedown.prevent
          @click="rewriteSelection"
        >{{ selRewrite.busy ? '整理中…' : 'AI 改写选区' }}</button>
        <!-- 下一步建议（2026-10-31）：会话空闲且输入为空时，用灰色 ghost 文本预测下一句；
             Tab 整句填入（再 Enter 发送）。仅桌面端（移动端没有 Tab 键）；鼠标事件穿透，
             点输入框仍是正常聚焦。 -->
        <div
          v-if="ghostVisible"
          class="input-ghost"
          aria-hidden="true"
        >
          <span class="input-ghost-text">{{ nextSuggestion }}</span>
          <span class="input-ghost-key">Tab</span>
        </div>
        <button
          v-if="voiceHoldActive || voiceRecording"
          type="button"
          class="voice-hold-overlay"
          :class="{ 'is-cancel': voiceHoldCancel, 'is-toggle': !voiceHoldActive }"
          :disabled="voiceHoldActive"
          role="status"
          aria-live="polite"
          @pointerdown.stop
          @click.stop="onVoiceOverlayClick"
        >
          <span class="voice-hold-dot"><el-icon :size="14"><Microphone /></el-icon></span>
          <span>
            {{ voiceHoldActive
              ? (voiceHoldCancel ? '松手取消' : '正在听，松开结束')
              : '正在录音，点击结束' }}
          </span>
        </button>
      </div>

      <!-- 输入框长按菜单（移动端）。Teleport 到 body：输入区在收起态会被压成一行的
           overflow 裁切范围内，留在原地会被裁掉半个面板。 -->
      <Teleport to="body">
        <div
          v-if="inputMenu.visible"
          class="ilm-layer"
          @click="onInputMenuLayerClick"
          @contextmenu.prevent="closeInputMenu"
        >
          <ul class="ilm-menu" :style="{ left: inputMenu.x + 'px', top: inputMenu.y + 'px' }" @click.stop>
            <li class="ilm-item" :class="{ 'is-disabled': !hasInputText }" @click="ilmCopy">
              <el-icon :size="14"><CopyDocument /></el-icon><span>复制</span>
            </li>
            <li class="ilm-item" @click="ilmPaste">
              <el-icon :size="14"><DocumentCopy /></el-icon><span>粘贴</span>
            </li>
            <li class="ilm-sep"></li>
            <li class="ilm-item" :class="{ 'is-disabled': !canSubmit }" @click="ilmSend">
              <el-icon :size="14"><Promotion /></el-icon><span>发送</span>
            </li>
            <li class="ilm-item" @click="ilmNewTask">
              <el-icon :size="14"><FolderAdd /></el-icon><span>新建任务</span>
            </li>
          </ul>
        </div>
      </Teleport>

      <!-- 命令 / 文件引用浮层 -->
      <transition name="cmd-fade">
        <div v-if="slashMenuOpen || atMenuOpen" class="cmd-menu" @mousedown.prevent>
          <!-- D2 命令菜单 -->
          <template v-if="slashMenuOpen">
            <template v-if="slashMode === 'command'">
              <!-- 分组渲染：分组头不参与键盘索引（见 slashRows 的注释） -->
              <template v-for="(row, ri) in slashRows" :key="row.kind === 'group' ? `g-${row.label}-${ri}` : row.item.cmd">
                <div v-if="row.kind === 'group'" class="cmd-menu-group">{{ row.label }}</div>
                <div
                  v-else
                  class="cmd-menu-item"
                  :class="{ active: row.index === slashIndex }"
                  @click="enterSlashCommand(row.item.cmd)"
                >
                  <el-icon class="cmd-menu-icon"><component :is="row.item.icon" /></el-icon>
                  <div class="cmd-menu-info">
                    <div class="cmd-menu-label">{{ row.item.cmd }}</div>
                    <div class="cmd-menu-desc">{{ row.item.hint }}</div>
                  </div>
                </div>
              </template>
              <div v-if="!slashRows.length" class="cmd-menu-group">没有匹配的命令</div>
            </template>
            <template v-else-if="slashMode === 'agent'">
              <div
                v-for="(ag, i) in agentStore.chatAgents"
                :key="ag.id"
                class="cmd-menu-item"
                :class="{ active: i === slashIndex }"
                @click="pickSlashAgent(ag)"
              >
                <span class="cmd-opt-avatar"><AgentAvatar :id="ag.id" :name="ag.name" :avatar="ag.avatar" :icon-size="15" /></span>
                <div class="cmd-menu-info">
                  <div class="cmd-menu-label">{{ ag.name }}</div>
                  <div class="cmd-menu-desc">{{ ag.description || '—' }}</div>
                </div>
              </div>
            </template>
            <template v-else-if="slashMode === 'model'">
              <!-- 数据源与两个模型弹层一致：候选池优先（池空回落全量），slash 键盘导航同源不漂移 -->
              <template v-for="g in dropdownModelGroups" :key="g.platformId">
                <div class="cmd-menu-group">{{ g.platformName }}</div>
                <div
                  v-for="(m, i) in g.models"
                  :key="m.id"
                  class="cmd-menu-item"
                  :class="{ active: (flatModelOffset(g) + i) === slashIndex }"
                  @click="pickSlashModel(m)"
                >
                  <el-icon class="cmd-menu-icon"><Cpu /></el-icon>
                  <span class="cmd-menu-label">{{ m.alias || m.modelId }}</span>
                </div>
              </template>
            </template>
          </template>
          <!-- D3 文件引用 -->
          <template v-else-if="atMenuOpen">
            <div class="cmd-menu-head">
              <span>引用工作区文件</span>
              <span class="cmd-menu-hint">@ 模糊匹配 · 回车引用</span>
            </div>
            <div
              v-for="(f, i) in atFileList"
              :key="f.path"
              class="cmd-menu-item"
              :class="{ active: i === atIndex }"
              @click="pickAtFile(f)"
            >
              <el-icon class="cmd-menu-icon" :style="{ color: refIconMeta(f).color }">
                <component :is="refIconMeta(f).icon" />
              </el-icon>
              <span class="cmd-menu-label">{{ f.name }}<span v-if="(f as any).isSymbol" style="color:var(--el-text-color-secondary,#94a3b8);font-size:11px;margin-left:2px">:{{ (f as any).line }}</span></span>
            </div>
            <div v-if="atFileList.length === 0" class="cmd-menu-empty">无匹配文件，可先在文件管理中上传</div>
          </template>
        </div>
      </transition>

      <div class="input-toolbar">
        <div class="toolbar-left">
          <!-- ★ 智能体选择器 + 场景标识：2026-12-15 从输入框上方整行挪到工具条内，
               省掉一整行高度（用户实报「高度太高，智能体放下面选」）。编辑齿轮按用户要求移除。
               v-if 语义原样保留；WebConnector/场景 chip 仍按条件出现。 -->
          <div v-if="!props.hideAgentBar" class="input-agent-bar">
            <template v-if="!agentBarHidden">
              <!-- ★ 2026-12-29：主智能体统一跟随当前模式，输入框不再提供手动选择 -->
              <WebConnectorPicker
                v-if="agentStore.selectedId === 'a_builtin_web_connector_agent'"
                @change="setWebConnectorSelection"
              />
            </template>
            <ModeTeamPicker
              @delegate="onTeamDelegate"
              @use-tool="onTeamUseTool"
            />
            <!-- 场景标识（新会话草稿态显示，随首条消息注入场景提示词后不再出现） -->
            <div
              v-if="!agentBarHidden && currentScene && !store.currentConvId"
              class="scene-chip"
              :style="{ '--scene-color': currentScene.color }"
              :title="currentScene.desc"
            >
              <el-icon :size="12"><component :is="currentScene.icon" /></el-icon>
              <span class="scene-chip-label">{{ currentScene.label }}</span>
              <el-icon class="scene-chip-close" :size="10" @click="clearScene"><Close /></el-icon>
            </div>
          </div>

          <!-- 上下文用量胶囊（2026-12-11 分工调整）：
               · 桌面/Web → 移到**应用底部状态栏**（AppStatusBar），与运行统计并排，工具条不再挂它；
               · 移动端 → 仍留在工具条左下（移动端不渲染底部状态栏，TabBar 占了那一条）。
               ★ 两侧必须 `v-if` 严格互斥、不能只靠 CSS 隐藏：el-popover 的内容 Teleport 到 body，
                 父容器 display:none 对它无效，两份同时存在会「点一次弹两个明细」（本项目踩过）。
               数据绑定仍在本组件（tokenCount/tokenPercent 来自 useChat），胶囊自身不变。 -->
          <ContextUsagePill
            v-if="isMobileShell"
            :used-tokens="tokenCount"
            :limit-tokens="contextLimit"
            :declared-window="declaredContextWindow"
            :percent="tokenPercent"
            :compact-count="compactCount"
            :conversation-id="store.currentConvId || ''"
            :agent-id="agentStore.selectedId || ''"
            :partial-window="loadedConvHasMore"
          />
          <!-- 语音输入：录音 → /learning/voice(whisper，无 expected 时自动判语种) → 追加到输入框（不发消息，用户可先改）。
               学习模式保留带文字的胶囊；其它模式渲染成麦克风图标按钮（对齐工具条其它圆钮）。 -->
          <button
            class="voice-input-btn"
            :class="{ recording: voiceRecording, 'is-icon': activeMode !== 'learning' }"
            :disabled="voiceBusy" type="button"
            :title="voiceBusy ? '识别中…' : voiceRecording ? '停止录音' : (activeMode === 'learning' ? '语音输入（英语）' : '语音输入')"
            @click="toggleVoiceInput"
          >
            <el-icon :size="16"><Microphone /></el-icon>
            <span v-if="activeMode === 'learning'">{{ voiceBusy ? '识别中' : voiceRecording ? '停止' : '语音' }}</span>
          </button>
          <el-popover v-model:visible="plusOpen" placement="top-start" :width="264" trigger="click" :show-arrow="false" popper-class="plus-menu-popper">
            <template #reference>
              <el-button size="small" circle class="ctx-btn plus-btn" :class="{ 'is-active': plusOpen }">
                <el-icon><Plus /></el-icon>
              </el-button>
            </template>
            <div class="plus-menu-wrap" :class="{ 'is-mobile-shell': isMobileShell }" @mouseleave="scheduleCloseSub">
              <div class="plus-menu">
                <!-- ★★ 原第一项「助手」（hover 展开助手列表 + 点击切换）已删除：
                     它与工具条里的 `.input-agent-bar` 智能体下拉是同一个动作
                     （都调 agentStore.select / onAgentSwitch），属于"同一动作两个入口"。
                     2026-12-15 智能体选择器已从输入框上方整行挪到**下方工具条**，
                     这里仍不重复放（2026-09-21 复核确认冗余）。 -->
                <div class="plus-menu-item" :class="{ 'has-sub-open': hoverSub === 'skills' }" @mouseenter="openSubHover('skills', $event)" @click="openSub('skills', $event)">
                  <span class="plus-menu-ic"><el-icon><Files /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">技能 · Skill</div>
                    <div class="plus-menu-desc">{{ mountedSkillIds.length ? `已挂载 ${mountedSkillIds.length} 个` : '未挂载' }}</div>
                  </div>
                  <el-icon class="plus-menu-arrow"><ArrowRight /></el-icon>
                </div>
                <div class="plus-menu-item" :class="{ 'has-sub-open': hoverSub === 'connectors' }" @mouseenter="openSubHover('connectors', $event)" @click="openSub('connectors', $event)">
                  <span class="plus-menu-ic"><el-icon><Connection /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">连接器</div>
                    <div class="plus-menu-desc">{{ store.mountedMcpServers.length ? `已挂载 ${store.mountedMcpServers.length} 个` : '未挂载' }}</div>
                  </div>
                  <el-icon class="plus-menu-arrow"><ArrowRight /></el-icon>
                </div>
                <div class="plus-menu-item" :class="{ 'has-sub-open': hoverSub === 'modes' }" @mouseenter="openSubHover('modes', $event)" @click="openSub('modes', $event)">
                  <span class="plus-menu-ic"><el-icon><Operation /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">模式</div>
                    <div class="plus-menu-desc">{{ modesDesc }}</div>
                  </div>
                  <el-icon class="plus-menu-arrow"><ArrowRight /></el-icon>
                </div>
                <!-- 移动端工具条只保留高频主操作，语音入口收进 + 菜单，避免与模型/发送等按钮争宽。 -->
                <div v-if="isMobileShell" class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(toggleVoiceInput)">
                  <span class="plus-menu-ic"><el-icon><Microphone /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">{{ voiceRecording ? '停止语音输入' : voiceBusy ? '识别中…' : '语音输入' }}</div>
                    <div class="plus-menu-desc">{{ voiceRecording ? '结束录音并转为文字' : '录音后转为文字填入输入框' }}</div>
                  </div>
                </div>
                <div v-if="isMobileShell" class="plus-menu-item voice-lang-item" @mouseenter="closeSubNow" @click.stop>
                  <span class="plus-menu-ic"><el-icon><Microphone /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">语音语言 / 方言</div>
                    <select v-model="voiceLang" class="voice-lang-select" aria-label="语音语言" @change="saveVoiceLang">
                      <option v-for="opt in VOICE_LANGUAGE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                    </select>
                  </div>
                </div>
                <!-- 说话即成稿（2026-12-28）：默认关闭，开启后语音填入会再整理一遍 -->
                <div class="plus-menu-item voice-lang-item" @mouseenter="closeSubNow" @click.stop>
                  <span class="plus-menu-ic"><el-icon><MagicStick /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">
                      说话即成稿
                      <el-switch v-model="voicePolish.enabled" size="small" @change="saveVoicePolish" />
                    </div>
                    <select v-model="voicePolish.scene" class="voice-lang-select" aria-label="成稿场景" @change="saveVoicePolish">
                      <option value="chat">工作消息</option>
                      <option value="doc">书面段落</option>
                      <option value="mail">邮件正文</option>
                      <option value="task">任务描述</option>
                    </select>
                    <div class="plus-menu-desc">先把原文填进输入框，整理稿就绪后原地替换；你动过就不再覆盖。</div>
                  </div>
                </div>
                <div v-if="isMobileShell" class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(() => { void ilmPaste(); })">
                  <span class="plus-menu-ic"><el-icon><DocumentCopy /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">粘贴</div>
                    <div class="plus-menu-desc">从系统剪贴板填入输入框</div>
                  </div>
                </div>
                <!-- 工具权限：窄屏不再单独占一个工具条按钮（用户拍板「权限放到加号按钮里面」），
                     桌面端工具条上仍保留独立的权限胶囊，此处是它的窄屏落点。
                     两侧写同一个 store.permissionMode，避免两种真相。 -->
                <div v-if="hasLocalDataPermission" class="plus-menu-item" :class="{ 'has-sub-open': hoverSub === 'perm' }" @mouseenter="openSubHover('perm', $event)" @click="openSub('perm', $event)">
                  <span class="plus-menu-ic"><el-icon><Lock /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">工具权限</div>
                    <div class="plus-menu-desc">{{ permissionLabel }}</div>
                  </div>
                  <el-icon class="plus-menu-arrow"><ArrowRight /></el-icon>
                </div>
                <div class="plus-menu-divider"></div>
                <div class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(triggerFileUpload)">
                  <span class="plus-menu-ic"><el-icon><UploadFilled /></el-icon></span>
                  <div class="plus-menu-info"><div class="plus-menu-label">上传文件</div></div>
                </div>
                <div class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(openCameraCapture)">
                  <span class="plus-menu-ic"><el-icon><VideoCamera /></el-icon></span>
                  <div class="plus-menu-info"><div class="plus-menu-label">摄像头拍一张</div></div>
                </div>
                <div class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(openWorkspaceDirPicker)">
                  <span class="plus-menu-ic"><el-icon><FolderOpened /></el-icon></span>
                  <div class="plus-menu-info">
                    <div class="plus-menu-label">工作目录</div>
                    <div class="plus-menu-desc">{{ hasWorkspaceDisplay ? workspaceDisplayDir : '未设置' }}</div>
                  </div>
                </div>
                <div class="plus-menu-divider"></div>
                <!-- 「新建任务」在顶栏与左栏任务树都有常驻入口 → 此处去掉，避免同一动作三处入口 -->
                <div class="plus-menu-item" @mouseenter="closeSubNow" @click="closePlus(openPlatformConfig)">
                  <!-- 这里就是「配置模型平台」的主入口，图标与侧栏 TabBar 的「我的」(Setting)、
                       以及空态 CTA 都不同，互不撞脸。 -->
                  <span class="plus-menu-ic"><el-icon><Coin /></el-icon></span>
                  <div class="plus-menu-info"><div class="plus-menu-label">配置模型平台</div></div>
                </div>
              </div>
              <!-- 桌面端 hover 右侧弹出；移动端改为可点按的底部面板 -->
              <Teleport to="body">
              <transition name="plus-sub-fade">
                <div
                  v-if="hoverSub"
                  class="plus-sub-layer"
                  :class="{ 'is-mobile': isMobileShell }"
                  @pointerdown.stop
                  @touchstart.stop
                  @click="onSubLayerClick"
                >
                <div
                  class="plus-menu plus-menu-sub"
                  :class="{ 'is-mobile-sub': isMobileShell }"
                  :style="isMobileShell ? undefined : { top: subTop + 'px', left: subLeft + 'px' }"
                  role="dialog"
                  :aria-modal="isMobileShell ? 'true' : undefined"
                  :aria-label="submenuTitle"
                  @mouseenter="cancelCloseSub"
                >
                  <div v-if="isMobileShell" class="plus-sub-mobile-head">
                    <div class="plus-sub-mobile-title">{{ submenuTitle }}</div>
                    <button type="button" class="plus-sub-mobile-close" aria-label="关闭子菜单" @click.stop="closeSubNow">
                      <el-icon><Close /></el-icon>
                    </button>
                  </div>
                  <!-- 原 `hoverSub === 'agents'` 分支（助手列表 + 编辑当前助手）已随主菜单「助手」项一并删除：
                       选助手 = 输入框上方的 .input-agent-bar 下拉；编辑助手 = 同区域的 Tools 圆钮。
                       两处入口都在输入框上方，不再在 + 菜单里重复一份。 -->
                  <template v-if="hoverSub === 'skills'">
                    <div class="plus-sub-search" @mousedown.stop>
                      <el-input v-model="skillSearch" placeholder="搜索技能" size="small" :prefix-icon="Search" clearable />
                    </div>
                    <div class="plus-sub-list">
                      <div
                        v-for="s in filteredSkillStore"
                        :key="s.id"
                        class="plus-menu-item"
                        :class="{ 'is-active': mountedSkillIds.includes(s.id) }"
                        @click="toggleSkillMountLive(s.id)"
                      >
                        <span class="plus-menu-ic"><el-icon><Files /></el-icon></span>
                        <div class="plus-menu-info">
                          <div class="plus-menu-label">{{ s.name }}</div>
                          <div class="plus-menu-desc">{{ s.description || '—' }}</div>
                        </div>
                        <el-icon v-if="mountedSkillIds.includes(s.id)" class="plus-menu-check"><Check /></el-icon>
                      </div>
                      <div v-if="!filteredSkillStore.length" class="plus-menu-empty">无匹配技能</div>
                    </div>
                    <div class="plus-menu-item" @click="closePlus(() => { showSkills = true; })">
                      <span class="plus-menu-ic"><el-icon><Setting /></el-icon></span>
                      <div class="plus-menu-info"><div class="plus-menu-label">管理技能</div></div>
                    </div>
                  </template>
                  <template v-else-if="hoverSub === 'connectors'">
                    <div class="plus-sub-search" @mousedown.stop>
                      <el-input v-model="connectorSearch" placeholder="搜索..." size="small" :prefix-icon="Search" clearable />
                    </div>
                    <div class="plus-sub-list">
                      <div v-for="s in filteredConnectors" :key="s.id" class="plus-conn-wrap">
                        <div class="plus-menu-item" :class="{ 'is-active': isConnectorMounted(s.id) }">
                          <span class="plus-menu-ic" @click="toggleConnector(s.id)"><el-icon><Connection /></el-icon></span>
                          <div class="plus-menu-info" @click="toggleConnector(s.id)">
                            <div class="plus-menu-label">{{ s.name }}</div>
                            <div class="plus-menu-desc">{{ (mcpStore.tools[s.id] || []).length }} 工具{{ s.status === 'connected' ? '' : ' · 未连接' }}</div>
                          </div>
                          <el-icon v-if="isConnectorMounted(s.id)" class="plus-menu-check" @click="toggleConnector(s.id)"><Check /></el-icon>
                          <span class="plus-conn-expander" title="展开到单个工具" @click.stop="toggleConnectorExpand(s.id)">
                            <el-icon><ArrowRight v-if="!expandedConnector[s.id]" /><ArrowDown v-else /></el-icon>
                          </span>
                        </div>
                        <div v-if="expandedConnector[s.id]" class="plus-conn-tools">
                          <div
                            v-for="t in (mcpStore.tools[s.id] || [])"
                            :key="t.name"
                            class="plus-menu-item plus-conn-tool"
                            :class="{ 'is-active': isToolMounted(s.id, t.name) }"
                            @click="toggleConnectorTool(s.id, t.name)"
                          >
                            <div class="plus-menu-info">
                              <div class="plus-menu-label">{{ t.alias || t.name }}</div>
                              <div class="plus-menu-desc">{{ t.description || '—' }}</div>
                            </div>
                            <el-icon v-if="isToolMounted(s.id, t.name)" class="plus-menu-check"><Check /></el-icon>
                          </div>
                          <div v-if="!(mcpStore.tools[s.id] || []).length" class="plus-menu-empty">该连接器暂无工具（先点名称连接/授权）</div>
                        </div>
                      </div>
                      <div v-if="!filteredConnectors.length" class="plus-menu-empty">没有匹配的能力，换个关键词试试</div>
                    </div>
                    <div class="plus-menu-divider"></div>
                    <div class="plus-menu-item" @click="closePlus(openManageConnectors)">
                      <span class="plus-menu-ic"><el-icon><Operation /></el-icon></span>
                      <div class="plus-menu-info"><div class="plus-menu-label">管理连接器</div></div>
                    </div>
                  </template>
                  <template v-else-if="hoverSub === 'modes'">
                    <div class="plus-menu-item" @click="store.thinkingMode = !store.thinkingMode">
                      <span class="plus-menu-ic"><el-icon><ChatDotRound /></el-icon></span>
                      <div class="plus-menu-info">
                        <div class="plus-menu-label">深度思考</div>
                        <div class="plus-menu-desc">查证 · 归纳 · 分步完成（更慢）</div>
                      </div>
                      <el-switch v-model="store.thinkingMode" size="small" @click.stop />
                    </div>
                    <div class="plus-menu-item" @click="store.planMode = !store.planMode">
                      <span class="plus-menu-ic"><el-icon><Tickets /></el-icon></span>
                      <div class="plus-menu-info">
                        <div class="plus-menu-label">计划</div>
                        <div class="plus-menu-desc">先出计划，再逐项执行</div>
                      </div>
                      <el-switch v-model="store.planMode" size="small" @click.stop />
                    </div>
                    <div class="plus-menu-item" @click="store.answerOnly = !store.answerOnly">
                      <span class="plus-menu-ic"><el-icon><Memo /></el-icon></span>
                      <div class="plus-menu-info">
                        <div class="plus-menu-label">仅回答</div>
                        <div class="plus-menu-desc">不调用工具，直接作答</div>
                      </div>
                      <el-switch v-model="store.answerOnly" size="small" @click.stop />
                    </div>
                    <div class="plus-menu-item" @click="store.goalMode = !store.goalMode">
                      <span class="plus-menu-ic"><el-icon><Aim /></el-icon></span>
                      <div class="plus-menu-info">
                        <div class="plus-menu-label">目标模式</div>
                        <div class="plus-menu-desc">持续执行到验收通过，重启后继续</div>
                      </div>
                      <el-switch v-model="store.goalMode" size="small" @click.stop />
                    </div>
                    <template v-if="store.goalMode && store.goalTemplates.length">
                      <div class="plus-menu-divider">目标模板</div>
                      <div
                        v-for="t in store.goalTemplates.slice(0, 6)"
                        :key="t.id"
                        class="plus-menu-item"
                        @click="closePlus(() => applyGoalTemplate(t))"
                      >
                        <span class="plus-menu-ic"><el-icon><DocumentCopy /></el-icon></span>
                        <div class="plus-menu-info">
                          <div class="plus-menu-label">{{ t.name }}</div>
                          <div class="plus-menu-desc">{{ t.objective }}</div>
                        </div>
                      </div>
                    </template>
                  </template>
                  <!-- 工具权限子菜单：与桌面端工具条的权限胶囊同一个 store.permissionMode -->
                  <template v-else-if="hoverSub === 'perm'">
                    <div
                      v-for="p in permissionOptions"
                      :key="p.value"
                      class="plus-menu-item"
                      :class="{ 'is-active': store.permissionMode === p.value }"
                      @click="closePlus(() => onPermissionChange(p.value))"
                    >
                      <span class="plus-menu-ic"><el-icon><Lock /></el-icon></span>
                      <div class="plus-menu-info">
                        <div class="plus-menu-label">{{ p.label }}</div>
                        <div class="plus-menu-desc">{{ p.desc }}</div>
                      </div>
                      <el-icon v-if="store.permissionMode === p.value" class="plus-menu-check"><Check /></el-icon>
                    </div>
                  </template>
                </div>
                </div>
              </transition>
              </Teleport>
            </div>
          </el-popover>
          <!-- 7.1（2026-10-04 回退）：附件 / 技能 / MCP 不平铺，统一收在「+」菜单里，
               避免工具条一排图标又挤又乱。需要直达时点「+」即可。 -->
          <!-- 截图按钮（对齐微信设计）：主体点击即框选；右侧小箭头下拉 =
               「截图时隐藏本应用窗口」勾选项 + 快捷键设置入口。tooltip 带快捷键。 -->
          <div v-if="canScreenshot" class="shot-btn-group">
            <span v-if="screenRecorder.isRecording" class="shot-rec-dot" title="正在录屏（从截图下拉里停止）"></span>
            <el-tooltip :content="shotTooltip" placement="top">
              <el-button size="small" circle class="ctx-btn shot-main" :disabled="snipping" @click="startScreenshot()">
                <el-icon><Camera /></el-icon>
              </el-button>
            </el-tooltip>
            <el-dropdown trigger="click" placement="top-end" popper-class="shot-menu-popper" @command="onShotMenu">
              <button type="button" class="shot-caret" :disabled="snipping" aria-label="截图设置">
                <el-icon><ArrowDown /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="record">
                    <span class="shot-menu-row">
                      <span>{{ screenRecorder.isRecording ? '停止录屏' : '录屏（选区）' }}</span>
                      <span v-if="screenRecorder.isRecording" class="shot-rec-text">录制中</span>
                    </span>
                  </el-dropdown-item>
                  <el-dropdown-item command="toggleHideApp" divided>
                    <span class="shot-menu-row">
                      <span>截图时隐藏本应用窗口</span>
                      <el-icon v-if="shotHideApp" class="shot-menu-check"><Check /></el-icon>
                    </span>
                  </el-dropdown-item>
                  <el-dropdown-item command="openSettings" divided>
                    <span class="shot-menu-row"><span>截图快捷键设置…</span></span>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>

        <!-- 窄屏专属补充项。用户拍板（2026-08-21 二次澄清）：
               · 智能体切换**移到输入框上方**（见 .input-agent-bar）→ 这里不再放
               · 工具条只留：`+`（含工具权限）/ 切换模型 / 新增任务 / 发送
             ★★ 必须 `v-if="isMobileShell"`：不能只靠 CSS 隐藏 ——
               el-popover 的内容是 Teleport 到 body 的，**父容器 display:none 对它无效**，
               只隐藏不卸载会让弹层"隐身但可弹"，与桌面端胶囊一起造成"点一次两个弹窗"。
               加 v-if 后与桌面胶囊严格互斥（同一时刻只有一个模型入口存在于 DOM）。 -->
        <div v-if="isMobileShell && !isWebConnectorAgent" class="toolbar-mobile-selects">
          <!-- 切换模型（窄屏入口）。
               ★★ 与桌面端那个模型胶囊是**两个独立的 el-popover**，但**绝不能共用同一个 visible**：
               Element Plus 的 popover 内容是 Teleport 到 body 的，**不受父容器 display:none 影响** ——
               窄屏下桌面胶囊虽然被 CSS 隐藏，它的 popover 内容照样会渲染出来。
               两者共用 `modelPopOpen` 时，点一次移动端按钮 → 两个弹窗同时打开
               （用户 2026-09-22 报的「模型下拉点击两个弹窗」）。
               故移动端用**独立的** `mobileModelPopOpen`。
               ★ 真机 isMobilePlatform=true 时桌面那个 popover 是 v-if 不渲染，不会出现双开；
                 但"窄窗 Web / 桌面预览"下两者都在 DOM 里，共用 visible 必然双开（实测复现）。 -->
          <el-popover v-model:visible="mobileModelPopOpen" placement="top" trigger="click" :width="260" :show-arrow="false" popper-class="model-select-popper-mobile">
            <template #reference>
              <el-button size="small" circle class="mobile-model-btn" :title="`切换模型：${currentModelName}`">
                <!-- 用 Aim 而非 Cpu：Cpu 是 TabBar「模型」项的图标（移动端常驻同屏），
                     这里若再用 Cpu，一屏会出现两个相同的「芯片」图标
                     （2026-09-21 实测 fp=1rogz5v 两组重复）。 -->
                <el-icon><Aim /></el-icon>
              </el-button>
            </template>
            <div class="pop-select-list pop-select-models">
              <el-input v-model="modelSearch" size="small" placeholder="搜索模型" clearable class="pop-model-search">
                <template #prefix><el-icon><Search /></el-icon></template>
              </el-input>
              <div
                class="pop-select-item pop-select-auto"
                :class="{ active: autoModelMode }"
                @click.stop="pickAutoModel"
              >
                <span class="pop-select-name"><el-icon :size="13"><Aim /></el-icon> 自动模式</span>
                <span class="pop-select-auto-hint">按稳定性自动探测</span>
              </div>
              <!-- 候选池开关：仅配置了池时可点（池空 = 本来就是全量，不显示该行） -->
              <div
                v-if="effectivePoolGroups.length"
                class="pop-select-item pool-toggle-row"
                @click.stop="showAllModels = !showAllModels"
              >
                <span class="pop-select-name">{{ showAllModels ? '只看候选池' : '显示全部模型' }}</span>
              </div>
              <div class="pop-model-scroll" ref="mobileModelScrollEl">
                <template v-for="g in filteredModelGroups" :key="g.platformId">
                  <div class="pop-select-label pop-model-group" @click="togglePlatformGroup(g.platformId)">
                    <el-icon :size="12" class="pop-model-caret">
                      <ArrowDown v-if="isPlatformExpanded(g.platformId)" />
                      <ArrowRight v-else />
                    </el-icon>
                    <span class="pop-model-platform">{{ g.platformName }}</span>
                    <span class="pop-model-count">{{ g.models.length }}</span>
                  </div>
                  <template v-if="isPlatformExpanded(g.platformId)">
                    <div
                      v-for="m in g.models"
                      :key="m.id"
                      class="pop-select-item pop-select-model"
                      :class="{ active: m.id === selectedModelId }"
                      @click="pickModel(m.id)"
                    >
                      <span class="pop-select-name">{{ m.alias || m.modelId }}<em v-if="m.shared" class="yz-team-tag">团队</em></span>
                      <span class="pop-select-price" :title="modelPriceTitle(m)">{{ modelPriceShort(m) }}</span>
                      <span class="pop-select-ctx">{{ formatContextWindow(m.contextWindow) }}</span>
                    </div>
                  </template>
                </template>
                <div v-if="!filteredModelGroups.length" class="pop-model-empty">没有匹配的模型</div>
              </div>
              <!-- 思考强度行：与桌面端模型弹层同一形态（同一 store.reasoningEffortOverride，两种入口一个真相） -->
              <div class="pop-effort-sep"></div>
              <div class="pop-select-item pop-effort-row" @click.stop="modelEffortOpen = !modelEffortOpen">
                <span class="pop-select-name"><el-icon :size="12"><Odometer /></el-icon>思考强度</span>
                <span class="pop-select-ctx">{{ effortLabel }} <el-icon :size="11"><ArrowRight /></el-icon></span>
              </div>
              <template v-if="modelEffortOpen">
                <div class="pop-effort-options">
                  <div
                    v-for="o in EFFORT_OPTIONS"
                    :key="String(o.value)"
                    class="pop-select-item pop-effort-opt"
                    :class="{ active: store.reasoningEffortOverride === o.value }"
                    @click.stop="pickEffort(o.value)"
                  >
                    <span class="pop-select-name">{{ o.label }}</span>
                    <el-icon v-if="store.reasoningEffortOverride === o.value"><Check /></el-icon>
                  </div>
                </div>
              </template>
            </div>
          </el-popover>
        </div>

        <div class="toolbar-right">
          <!-- 上下文用量指示已收敛为工具条左下角的 ContextUsagePill 胶囊（Task 6）：
               原 2026-10-02 的 18px 用量环（hover tooltip）删除，同一信息不摆两个入口。 -->
          <!-- 会话级工具权限：选择值持久化到 conversation.permission_mode，后端按此裁剪/拦截写类工具 -->
          <el-popover v-if="hasLocalDataPermission" placement="top-end" :width="250" trigger="click" :show-arrow="false">
            <template #reference>
              <!-- ★ 2026-12-15：去掉常显文字，只留锁图标 + 三档颜色区分，
                   hover 用 title 显示完整档位名+说明（用户实报「权限的字不用这么长，用颜色区分 hover 显示」）。
                   ★ tooltip 不能套在 button 外层——会吃掉事件导致 popover 点不开（源码既有坑），故用 title。 -->
              <button
                type="button"
                class="model-select-btn perm-select-btn perm-icon-only"
                :class="{
                  'perm-readonly': store.permissionMode === 'readonly',
                  'perm-default': store.permissionMode === 'default',
                  'perm-all': store.permissionMode === 'all',
                }"
                :title="`工具权限：${permissionLabel} —— ${permissionOptions.find((p) => p.value === store.permissionMode)?.desc || ''}`"
              >
                <el-icon :size="15"><Lock /></el-icon>
              </button>
            </template>
            <div class="pop-select-list">
              <div
                v-for="p in permissionOptions"
                :key="p.value"
                class="pop-select-item"
                :class="{ active: store.permissionMode === p.value }"
                @click="onPermissionChange(p.value)"
              >
                <div class="pop-perm-info">
                  <span>{{ p.label }}</span>
                  <span class="pop-perm-desc">{{ p.desc }}</span>
                </div>
                <el-icon v-if="store.permissionMode === p.value" class="pop-perm-check"><Check /></el-icon>
              </div>
            </div>
          </el-popover>
          <!-- ★★ 桌面端模型胶囊：`v-if="!isMobileShell"` 必须加。
               原实现只靠 CSS 在窄屏 `display:none` 隐藏它，但 el-popover 的内容是
               **Teleport 到 body** 的，父容器隐藏对弹层无效 —— 于是窄屏点移动端模型钮时，
               这个（被隐藏但仍存在于 DOM 的）popover 也会一起弹出来 → 「点一次两个弹窗」。
               加 v-if 后与 .toolbar-mobile-selects 严格互斥（同一时刻只有一个模型入口存在）。 -->
          <el-popover
            v-if="!isMobileShell && !isWebConnectorAgent"
            v-model:visible="modelPopOpen"
            placement="top-end"
            :width="336"
            trigger="click"
            :show-arrow="false"
            transition="pop-select-fade"
            popper-class="model-select-popper"
          >
            <template #reference>
              <!-- 注意：tooltip 不能套在 button 外层——会吃掉事件导致 popover 点不开。
                   改为让 popover 直接持有 button，tooltip 走 title 属性。 -->
              <button type="button" class="model-select-btn" :title="`模型：${currentModelName}`">
                <el-icon :size="13"><Cpu /></el-icon>
                <span class="model-select-name">{{ currentModelName }}</span>
                <el-icon :size="11"><ArrowDown /></el-icon>
              </button>
            </template>
            <div class="pop-select-list pop-select-models">
              <!-- 几百个模型的平台靠搜索定位；平台分组可整体折叠，收起后只留一行标题 -->
              <el-input
                v-model="modelSearch"
                size="small"
                placeholder="搜索模型"
                clearable
                class="pop-model-search"
              >
                <template #prefix><el-icon><Search /></el-icon></template>
              </el-input>
              <div
                class="pop-select-item pop-select-auto"
                :class="{ active: autoModelMode }"
                @click.stop="pickAutoModel"
              >
                <span class="pop-select-name"><el-icon :size="13"><Aim /></el-icon> 自动模式</span>
                <span class="pop-select-auto-hint">按稳定性自动探测</span>
              </div>
              <!-- 候选池开关：仅配置了池时可点（池空 = 本来就是全量，不显示该行） -->
              <div
                v-if="effectivePoolGroups.length"
                class="pop-select-item pool-toggle-row"
                @click.stop="showAllModels = !showAllModels"
              >
                <span class="pop-select-name">{{ showAllModels ? '只看候选池' : '显示全部模型' }}</span>
              </div>
              <div class="pop-model-scroll" ref="modelScrollEl">
                <template v-for="g in filteredModelGroups" :key="g.platformId">
                  <div class="pop-select-label pop-model-group" @click="togglePlatformGroup(g.platformId)">
                    <el-icon :size="12" class="pop-model-caret">
                      <ArrowDown v-if="isPlatformExpanded(g.platformId)" />
                      <ArrowRight v-else />
                    </el-icon>
                    <span class="pop-model-platform">{{ g.platformName }}</span>
                    <span class="pop-model-count">{{ g.models.length }}</span>
                  </div>
                  <template v-if="isPlatformExpanded(g.platformId)">
                    <div
                      v-for="m in g.models"
                      :key="m.id"
                      class="pop-select-item pop-select-model"
                      :class="{ active: m.id === selectedModelId }"
                      @mouseenter="openCtxPanel(m, $event)"
                      @mouseleave="scheduleCloseCtxPanel"
                      @click="pickModel(m.id)"
                    >
                      <span class="pop-select-name">{{ m.alias || m.modelId }}<em v-if="m.shared" class="yz-team-tag">团队</em></span>
                      <span class="pop-select-price" :title="modelPriceTitle(m)">{{ modelPriceShort(m) }}</span>
                      <span class="pop-select-ctx">{{ formatContextWindow(m.contextWindow) }}</span>
                    </div>
                  </template>
                </template>
                <div v-if="!filteredModelGroups.length" class="pop-model-empty">没有匹配的模型</div>
              </div>
              <!-- 思考强度（reasoning_effort API 参数，对齐 WorkBuddy 模型卡片形态）：
                   参数跟着模型走 → 入口放模型弹层底部（2026-10-18 用户拍板的概念归属），
                   「+」菜单只放工作模式（深度思考/计划/仅回答）。 -->
              <div class="pop-effort-sep"></div>
              <div class="pop-select-item pop-effort-row" @click.stop="modelEffortOpen = !modelEffortOpen">
                <span class="pop-select-name"><el-icon :size="12"><Odometer /></el-icon>思考强度</span>
                <span class="pop-select-ctx">{{ effortLabel }} <el-icon :size="11"><ArrowRight /></el-icon></span>
              </div>
              <template v-if="modelEffortOpen">
                <!-- 关闭 = '' 不下发该参数（用模型默认档）；不传显式 'none' —— 仅 5.1+ 支持，
                     第三方网关/老模型会 400，跨平台不安全。minimal/xhigh 仅部分模型支持，
                     模型不认时由模型侧报 400 兜底。 -->
                <div class="pop-effort-options">
                  <div
                    v-for="o in EFFORT_OPTIONS"
                    :key="String(o.value)"
                    class="pop-select-item pop-effort-opt"
                    :class="{ active: store.reasoningEffortOverride === o.value }"
                    @click.stop="pickEffort(o.value)"
                  >
                    <span class="pop-select-name">{{ o.label }}</span>
                    <el-icon v-if="store.reasoningEffortOverride === o.value"><Check /></el-icon>
                  </div>
                </div>
              </template>
            </div>
          </el-popover>
          <!-- 模型项 hover → 左侧弹出上下文窗口快捷设置（与顶栏模型菜单共用同一面板组件） -->
          <Teleport to="body">
            <transition name="plus-sub-fade">
              <div
                v-if="ctxPanelModel"
                ref="ctxPanelEl"
                class="ctx-panel-pop"
                :style="{ top: ctxPanelTop + 'px', left: ctxPanelLeft + 'px' }"
                @mouseenter="cancelCloseCtxPanel"
                @mouseleave="scheduleCloseCtxPanel"
              >
                <ModelContextPanel
                  :name="ctxPanelModel.alias || ctxPanelModel.modelId"
                  :context-window="ctxPanelModel.contextWindow"
                  :model-id="ctxPanelModel.id"
                  @change="onCtxWindowChange"
                />
              </div>
            </transition>
          </Teleport>
          <!-- 「新建任务」入口已收敛：只保留顶栏 ChatTopbar 与左侧栏任务树的「+」。
               此处原有一个 EditPen 圆钮，与顶栏同名同图标 → 一行工具条里两个完全相同的按钮，
               且加号菜单里还有第三处。输入框工具条至此只留「上下文/权限/模型/发送」四类主动作。 -->
          <!-- 「新建任务」入口：桌面端在工具条给一个图标入口
               （2026-10-04 用户要求输入框里要有新建任务图标）。
               2026-12-18：移动端顶栏已有同功能图标、长按菜单也有入口，工具条不再重复摆一颗，
               把宽度留给发送键与其余主操作。 -->
          <el-tooltip v-if="!isMobileShell" content="新建任务" placement="top">
            <el-button size="small" circle class="ctx-btn" @click="startNewChat()">
              <el-icon><FolderAdd /></el-icon>
            </el-button>
          </el-tooltip>
          <!-- 7.3 打断入口收敛：停止键移到输入区上方「任务运行中」一行（见 .run-indicator），
               此处恒为发送键 —— 运行中点击发送即入追加队列（原有行为），不再在两处各摆一个停止。
               ★ disabled 只看 canSubmit（内容+模型），**不看** sending —— 见 canSubmit 注释。
               ★ tooltip 恒定文案（2026-10-11）：此前运行中会换成「发送（任务运行中将加入队列）」，
                 用户明确反感（重复弹出 + 冗余提示）→ 简化为恒定「发送 (Enter)」。 -->
          <el-tooltip :content="`发送 (${sendKeyHint})`" placement="top">
            <span>
              <el-button type="primary" :icon="Promotion" :disabled="!canSubmit || computerControlPaused" @click="send" circle class="send-btn" />
            </span>
          </el-tooltip>
        </div>
      </div>
    </div>

    <!-- 附件 chip 已移入 .input-box 内部（见上方 textarea 之前）—— 与 WorkBuddy 输入框同款 -->

    <div v-if="inputTooLong" class="long-input-hint">内容较长（{{ input.length }} 字），发送时将自动转为附件</div>

    <input ref="fileInputRef" type="file" multiple accept="image/*,.pdf,.txt,.md,.json,.csv,.py,.js,.ts,.vue,.html,.css,.xml,.yaml,.yml,.log,.doc,.docx,.xlsx,.pptx,.zip" style="display:none" @change="handleFileChange" />

  </div>

  <!-- 计划步骤运行详情（2026-10-23）：点击运行指示行里的任一步骤打开 -->
  <PlanStepDetailDialog ref="planStepDialogRef" :conv-id="store.currentConvId" />

  <!-- 「摄像头拍一张」（Teamily 对标 P0-3）：预览一帧→作为图片附件塞进输入框，
       挂图链路复用 attachPinnedImage。前置优先（自拍/看东西给 AI 一眼），桌面失败回落默认。 -->
  <Teleport to="body">
    <div v-if="cameraOpen" class="cam-mask" @click.self="closeCameraCapture">
      <div class="cam-panel" role="dialog" aria-modal="true" aria-label="摄像头拍一张">
        <div class="cam-head">
          <span>摄像头拍一张</span>
          <button type="button" class="cam-x" aria-label="关闭" @click="closeCameraCapture"><el-icon><Close /></el-icon></button>
        </div>
        <div class="cam-stage">
          <video v-show="!cameraError" ref="cameraVideoRef" class="cam-video" playsinline muted autoplay></video>
          <p v-if="cameraError" class="cam-err">{{ cameraError }}</p>
        </div>
        <div class="cam-actions">
          <button type="button" class="cam-cancel" @click="closeCameraCapture">取消</button>
          <button type="button" class="cam-shoot" :disabled="!!cameraError" @click="captureCameraFrame"><el-icon><Camera /></el-icon>拍照</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import type { Component } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, isCapacitor, isElectron } from '../../api/client';
// 命令中枢（2026-10-16）：`/` 菜单的清单来自命令总线，不在本文件写死
import type { CommandDef } from '@yan-zhi/core';
import { useCommandsStore } from '../../stores/commands';
import { groupCommands, isPrefixOf, slashOf } from '../../utils/commandBridge';
import {
  findCommand, formatCommandHelp, formatHelp, planCommandInput, planPlaybookSummon,
  pushHistory, type ParsedCommand,
} from '../../utils/commandParser';
import {
  FolderOpened, ArrowDown, ArrowRight, Connection, Files, UploadFilled, User, EditPen, Cpu, Setting, Plus, Camera,
  Promotion, Close, Lock, Check, Picture, Document, Tickets, Box, VideoCamera, VideoPause, Headset, Memo, ChatDotRound,
  Operation, Search, Link, Delete, Clock, Coin, DocumentAdd, Aim, FolderAdd, CopyDocument, DocumentCopy, Loading, CaretRight, Odometer, Star, View, Download, Microphone, MagicStick,
} from '@element-plus/icons-vue';
import { activeMode, isFixedAgentMode } from '../../stores/mode';
import { useChat } from '../../composables/chat/useChat';
// ★ 移动端长按（触屏专属，内部只认 pointerType==='touch'，桌面端零影响）
import { bindLongPress } from '../../composables/useLongPress';
import {
  ensureTranscribeEngine, getNativeAsr, nativeAsrReasonMessage, nativeVoiceTranscribe,
  nativeVoiceStop, getVoiceLanguage, setVoiceLanguage, VOICE_LANGUAGE_OPTIONS,
  nativeVoiceLanguage, whisperVoiceLanguage,
} from '../../utils/voice-engine';
import { useMobileShell } from '../../composables/useMobileShell';
import AttachmentPreview from './AttachmentPreview.vue';
import ModelContextPanel from './ModelContextPanel.vue';
import ContextUsagePill from './ContextUsagePill.vue';
import PlanStepDetailDialog from './PlanStepDetailDialog.vue';
import { fmtDuration, planStepBusyMs, slowestPlanSteps } from '../../composables/chat/round-timing';
import { useCodeStore } from '../../stores/code';
import { useSettingsStore, usePlatformStore, useModelPoolStore } from '../../stores';
import { poolModelsOf } from '../../utils/model-pools';
import { useScreenRecorderStore } from '../../stores/screen-recorder';
import { formatContextWindow } from '../../utils/context-window';
import { AUTO_MODEL_ID } from '../../utils/model-auto';
import { normalizePricing, resolvePresetPricing, type Model, type GoalTemplate } from '@yan-zhi/shared';
import { useRouter } from 'vue-router';
import AgentAvatar from '../AgentAvatar.vue';
import ModeTeamPicker from './ModeTeamPicker.vue';
import WebConnectorPicker from './WebConnectorPicker.vue';
import { useComputerUseStore } from '../../stores/computer-use';

const props = defineProps<{
  hideAgentBar?: boolean;
  /** 轨迹态：默认收成一行省高度，聚焦展开、离开且空则再收起（复用移动端同一套一行折叠 CSS） */
  compact?: boolean;
}>();
const agentSwitchLocked = computed(() => isFixedAgentMode(activeMode.value));
const agentBarHidden = computed(() => !!props.hideAgentBar || agentSwitchLocked.value);

const {
  inputFocused, workspaceDir, hasWorkspaceDir, workspaceDisplayDir, hasWorkspaceDisplay, openWorkspaceDirPicker,
  clearWorkspaceDir, showWorkspaceDir, showMount, store, showSkills, mountedSkillIds,
  skillStore, skillSearch, filteredSkillStore, toggleSkillMountLive,
  mountableServers, mcpStore, isAllToolsMounted, toggleAllTools, saveMount, initMountSelection,
  isToolMounted, toggleMountTool,
  triggerFileUpload, input, inputRef, send, sending, agentStore, onAgentSwitch, modelGroups,
  webConnectorSelection, setWebConnectorSelection,
  currentScene, clearScene,
  selectedModelId, autoModelMode, onModelChange, openPlatformConfig, startNewChat, uploadedFiles, stopChat,
  queuedList, sendQueuedNow, editQueued, removeQueued, reorderQueued,
  formatSize, removeFile, fileInputRef, handleFileChange, addFiles,
  workspaceFiles, selectedFilePaths, pinnedFilePaths, toggleFileSelect, toggleFilePin, previewFile,
  quotedUrls, allQuotedUrls, removeQuotedUrl, toggleUrlPin,
  quotedMessages, removeQuotedMessage, toggleQuotePin, LONG_INPUT_THRESHOLD,
  // 上下文用量（2026-10-02）：这几项此前已由 useChat 算好却无人消费 → 这里接上 UI。
  // ★ contextLimit 是**有效可用窗口**（有效比例折算），declaredContextWindow 才是模型标称值 ——
  //   两者都展示，否则用户按标称算会误以为"还有很大空间"。
  // ★ Task 6 起由工具条左下的 ContextUsagePill 胶囊承载（原右侧用量环已删）。
  tokenCount, contextLimit, tokenPercent, declaredContextWindow, messageRounds,
  loadedConvHasMore,
  // 归档会话只读（2026-10-16）：禁用输入 + 占位符说明去向
  currentConvArchived,
} = useChat();
const pauseIndicatorText = computed(() => {
  if (store.currentPauseReason === 'network_unavailable') return '网络异常暂停 · 等待网络恢复';
  if (store.currentPauseReason === 'resource_pressure') return '资源保护暂停 · 等待机器恢复';
  return '任务已暂停';
});
const computerUseStore = useComputerUseStore();

function onTeamDelegate(agent: { id: string; name: string }): void {
  const prefix = input.value.trim() ? `${input.value.trim()}\n\n` : '';
  input.value = `${prefix}请委派「${agent.name}」处理：`;
  void nextTick(() => inputRef.value?.focus?.());
}

function onTeamUseTool(name: string): void {
  const prefix = input.value.trim() ? `${input.value.trim()}\n\n` : '';
  input.value = `${prefix}请使用工具 \`${name}\` 完成：`;
  void nextTick(() => inputRef.value?.focus?.());
}

// 顺便问（/btw）：独立小问答，不落库不打断；任务收尾后弹层自然消失（面板只在 streaming 时渲染）
const btwOpen = ref(false);
const btwQuestion = ref('');
const btwAnswer = ref('');
const btwBusy = ref(false);
async function askBtw() {
  const cid = store.currentConvId;
  const q = btwQuestion.value.trim();
  if (!cid || !q || btwBusy.value) return;
  btwBusy.value = true;
  btwAnswer.value = '';
  try {
    const r = await api.post<{ answer: string }>('/llm/tasks/btw', { conversationId: cid, question: q });
    btwAnswer.value = String((r as any)?.data?.answer || '') || '（空回答）';
  } catch (e: any) {
    ElMessage.error(e?.message || '侧问失败');
  } finally {
    btwBusy.value = false;
  }
}
const computerControlPaused = computed(() => computerUseStore.isPaused(store.currentConvId || ''));
/** 当前会话已发生的自动压缩次数（消息流里的 compact_boundary 标记数），供胶囊明细展示 */
const compactCount = computed(() =>
  messageRounds.value.reduce((n, r) => n + (r.compactMarkers?.length || 0), 0),
);

const queueDragId = ref('');
const queueDropIndex = ref(-1);

function startQueueDrag(event: DragEvent, id: string) {
  queueDragId.value = id;
  queueDropIndex.value = -1;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-yanzhi-queue', id);
  }
}

function onQueueDragOver(event: DragEvent, index: number) {
  if (!queueDragId.value) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  queueDropIndex.value = event.clientY >= rect.top + rect.height / 2 ? index + 1 : index;
}

function dropQueueItem(event: DragEvent, fallbackIndex: number) {
  const id = queueDragId.value || event.dataTransfer?.getData('application/x-yanzhi-queue') || '';
  if (id) reorderQueued(id, queueDropIndex.value >= 0 ? queueDropIndex.value : fallbackIndex);
  endQueueDrag();
}

function endQueueDrag() {
  queueDragId.value = '';
  queueDropIndex.value = -1;
}

const isCodeMode = useCodeStore().codeModeActive;
const inputTooLong = computed(() => input.value.length > LONG_INPUT_THRESHOLD);

// ── 语音输入（全模式）：录音 → /learning/voice(whisper，无 expected 自动判语种) → 追加到输入框 ──
// 转写结果先填入输入框由用户确认，不自动发送（避免半句被发出去）。
const voiceBusy = ref(false);
const voiceRecording = ref(false);
const voiceHoldActive = ref(false);
const voiceHoldCancel = ref(false);
let voiceRecorder: MediaRecorder | null = null;
let voiceChunks: Blob[] = [];
let voiceHoldRequested = false;
let voiceDiscardOnStop = false;
let nativeListening = false;
const voiceLang = ref(getVoiceLanguage());

function saveVoiceLang(): void {
  voiceLang.value = setVoiceLanguage(voiceLang.value);
}

/**
 * 说话即成稿（2026-12-28）：默认关闭，设置从后端惰性读取（首次语音时）。
 * ★ 不做「等润色完再插入」：语音后用户常停顿继续说，延迟插入会让文字跳到错误位置。
 *   先插原文，整理稿就绪后**只在整段仍与刚插入内容一致时**原地替换 —— 用户动过就放弃。
 */
const voicePolish = reactive<{ enabled: boolean; scene: 'chat' | 'doc' | 'mail' | 'task'; tone: 'concise' | 'formal' | 'as-is' }>({
  enabled: false,
  scene: 'chat',
  tone: 'concise',
});
let voicePolishLoaded = false;

async function ensureVoicePolishSettings(): Promise<void> {
  if (voicePolishLoaded) return;
  voicePolishLoaded = true;
  const r = await api.get<{ enabled: boolean; scene: string; tone: string }>('/voice/polish/settings');
  if (r && !('error' in r) && r.data) {
    voicePolish.enabled = r.data.enabled === true;
    voicePolish.scene = (r.data.scene as any) || 'chat';
    voicePolish.tone = (r.data.tone as any) || 'concise';
  }
}

function saveVoicePolish(): void {
  void api.put('/voice/polish/settings', { ...voicePolish });
}

function appendRecognizedText(text: string): void {
  const prefix = input.value ? String(input.value).trimEnd() + ' ' : '';
  input.value = prefix + text;
  ElMessage.success('已填入输入框，确认后再发送');
  void polishRecognizedText(prefix, text);
}

/**
 * 选区原地改写（2026-12-28，机制参考 Chatterfly 的「就地改写」）。
 * ★ 不劫持原生撤销：只有自己产生的那一次替换（当前值恰等于替换后的值）才接管 Ctrl+Z，
 *   其余情况一律放行给浏览器，避免把用户自己的撤销链弄坏。
 */
const selRewrite = reactive({ active: false, start: 0, end: 0, busy: false });
const rewriteUndoStack: Array<{ before: string; after: string }> = [];
const REWRITE_MIN = 2;
const REWRITE_MAX = 2000;
const REWRITE_UNDO_CAP = 20;

function trackSelection(): void {
  const el = inputRef.value?.textarea as HTMLTextAreaElement | undefined;
  if (!el) { selRewrite.active = false; return; }
  const s = Number(el.selectionStart ?? 0);
  const e = Number(el.selectionEnd ?? 0);
  selRewrite.start = s;
  selRewrite.end = e;
  const len = e - s;
  selRewrite.active = len >= REWRITE_MIN && len <= REWRITE_MAX;
}

function selectedSlice(): string {
  return String(input.value || '').slice(selRewrite.start, selRewrite.end);
}

async function rewriteSelection(): Promise<void> {
  const target = selectedSlice();
  if (target.length < REWRITE_MIN) { selRewrite.active = false; return; }
  selRewrite.busy = true;
  try {
    const r = await api.post<{ ok: boolean; text: string; reason?: string }>('/voice/polish', {
      raw: target,
      scene: 'doc',
      // 选区改写的默认意图就是「整理一下」，所以 as-is 在这里提升为 concise
      tone: voicePolish.tone === 'as-is' ? 'concise' : voicePolish.tone,
    });
    if (r && 'error' in r) { ElMessage.error((r as { error: string }).error || '改写失败'); return; }
    const out = (r as { data: { ok: boolean; text: string } }).data;
    if (!out?.ok || !out.text || out.text === target) { ElMessage.info('没有可用的改写结果'); return; }
    // ★ 二次校验：请求期间用户可能又动了选区
    if (String(input.value || '').slice(selRewrite.start, selRewrite.end) !== target) {
      ElMessage.info('选区内容已变化，未改写');
      return;
    }
    const before = String(input.value || '');
    const after = before.slice(0, selRewrite.start) + out.text + before.slice(selRewrite.end);
    rewriteUndoStack.push({ before, after });
    if (rewriteUndoStack.length > REWRITE_UNDO_CAP) rewriteUndoStack.shift();
    input.value = after;
    selRewrite.active = false;
    ElMessage.success('已改写选区');
  } finally {
    selRewrite.busy = false;
  }
}

/** Ctrl/Cmd+Z：只在「当前值就是我们改写后的值」时接管，否则放行给原生撤销 */
function onUndoRewrite(): void {
  const top = rewriteUndoStack[rewriteUndoStack.length - 1];
  if (!top || String(input.value || '') !== top.after) return;
  rewriteUndoStack.pop();
  input.value = top.before;
  ElMessage.info('已撤销上一次改写');
}

async function polishRecognizedText(prefix: string, raw: string): Promise<void> {
  if (!voicePolish.enabled || voicePolish.tone === 'as-is') return;
  const r = await api.post<{ ok: boolean; text: string; reason?: string }>('/voice/polish', {
    raw,
    scene: voicePolish.scene,
    tone: voicePolish.tone,
  });
  if (r && 'error' in r) return; // 失败保留原文，绝不吞字
  const out = (r as { data: { ok: boolean; text: string } }).data;
  if (!out?.ok || !out.text || out.text === raw) return;
  // ★ 区间校验：整段值仍等于「前缀 + 原始识别文本」才替换（用户已经动过就放弃）
  if (String(input.value || '') !== prefix + raw) {
    ElMessage.info('输入框内容已被修改，未自动替换整理稿');
    return;
  }
  input.value = prefix + out.text;
  ElMessage.success('已整理成稿');
}

/**
 * Android 系统 SpeechRecognizer 链路。
 * - 点击/松手都能通过 nativeListening + stop/cancel 真正结束录音；
 * - 系统没有识别服务时，点击模式自动回落 MediaRecorder → /learning/voice（若后端可用）；
 * - 方言由系统语音服务或后端模型能力决定，前端只传正确的语言标签。
 */
async function runNativeVoice(hold: boolean): Promise<'ok' | 'fallback' | 'cancelled' | 'error'> {
  void ensureVoicePolishSettings();
  const lang = activeMode.value === 'learning' ? 'en-US' : nativeVoiceLanguage(voiceLang.value);
  nativeListening = true;
  voiceRecording.value = true;
  voiceHoldActive.value = hold;
  voiceBusy.value = false;
  try {
    const r = await nativeVoiceTranscribe(lang);
    if (!r) return 'fallback';
    if (!r.ok) {
      if (r.reason === 'CANCELLED') return 'cancelled';
      if (!hold && ['NOT_AVAILABLE', 'CLIENT_ERROR', 'PLUGIN_ERROR', 'PLUGIN_MISSING', 'START_FAILED'].includes(String(r.reason || ''))) {
        return 'fallback';
      }
      ElMessage.error(nativeAsrReasonMessage(r.reason));
      return 'error';
    }
    const text = String(r.text || '').trim();
    if (!text) {
      ElMessage.warning('没有识别到语音内容');
      return 'error';
    }
    appendRecognizedText(text);
    return 'ok';
  } finally {
    nativeListening = false;
    voiceRecording.value = false;
    voiceHoldActive.value = false;
    voiceBusy.value = false;
  }
}

async function startVoiceInput(hold = false, forceWeb = false) {
  if (voiceBusy.value) return;
  if (voiceRecording.value) return;
  // Android 原生壳：系统 SpeechRecognizer 自行录音并识别，跳过 whisper 链路
  if (!forceWeb && getNativeAsr()) {
    const outcome = await runNativeVoice(hold);
    if (outcome === 'fallback') await startVoiceInput(false, true);
    return;
  }
  voiceHoldRequested = hold;
  voiceDiscardOnStop = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // 首次授权弹窗期间手指已经松开：拿到的流立刻释放，不偷偷录一段。
    if (hold && !voiceHoldRequested) {
      stream.getTracks().forEach((t) => t.stop());
      voiceHoldActive.value = false;
      return;
    }
    voiceChunks = [];
    voiceRecorder = new MediaRecorder(stream);
    voiceRecorder.ondataavailable = (e) => { if (e.data.size) voiceChunks.push(e.data); };
    voiceRecorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      voiceRecording.value = false;
      voiceHoldActive.value = false;
      voiceBusy.value = false;
      ElMessage.error('麦克风录音失败，请检查系统输入设备');
    };
    voiceRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      voiceRecording.value = false;
      voiceHoldActive.value = false;
      const discard = voiceDiscardOnStop;
      voiceDiscardOnStop = false;
      if (discard) return;
      const blob = new Blob(voiceChunks, { type: voiceRecorder?.mimeType || 'audio/webm' });
      if (blob.size < 2000) { ElMessage.warning('没录到声音，请检查麦克风后重试'); return; }
      voiceBusy.value = true;
      try {
        // 首次使用自动探测/下载转写引擎，与任务语音按钮共用同一就绪缓存。
        const engine = await ensureTranscribeEngine();
        if (!engine.ok) throw new Error(engine.error || '语音转写引擎准备失败');
        const b64 = await new Promise<string>((resolve) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
          fr.readAsDataURL(blob);
        });
        const r = await api.post<{ data: { text: string } }>('/learning/voice', {
          audioBase64: b64,
          mime: blob.type,
          language: whisperVoiceLanguage(voiceLang.value),
        });
        const payload = r && typeof r === 'object' && 'data' in r ? (r as { data: { text?: string } }).data : null;
        const text = String(payload?.text || '').trim();
        if (!text) { ElMessage.warning('没有识别到语音内容'); return; }
        appendRecognizedText(text);
      } catch (e) {
        ElMessage.error(`语音识别失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        voiceBusy.value = false;
      }
    };
    // ★ 定时吐数据：避免部分 WebView stop() 不 flush 缓冲导致空录音。
    voiceRecorder.start(250);
    voiceRecording.value = true;
  } catch {
    voiceHoldActive.value = false;
    voiceHoldRequested = false;
    ElMessage.error('无法访问麦克风（请检查应用权限）');
  }
}

function stopVoiceInput(discard = false) {
  voiceHoldRequested = false;
  voiceDiscardOnStop = discard;
  if (nativeListening) {
    voiceRecording.value = false;
    voiceHoldActive.value = false;
    voiceBusy.value = true;
    void nativeVoiceStop(discard);
    return;
  }
  if (voiceRecorder && voiceRecorder.state !== 'inactive') {
    voiceRecorder.stop();
  }
}

async function toggleVoiceInput() {
  if (voiceBusy.value) return;
  if (voiceRecording.value) {
    stopVoiceInput(false);
    return;
  }
  voiceHoldActive.value = false;
  voiceHoldCancel.value = false;
  await startVoiceInput(false);
}

function onVoiceOverlayClick() {
  if (!voiceHoldActive.value && voiceRecording.value) stopVoiceInput(false);
}

/**
 * 智能体下拉展开时兜底加载（2026-10-09）：
 * 全新/覆盖安装后首启，后端冷启（建库+迁移+平台同步）可能超过启动时 loadAgents
 * 的重试预算（~10.5s）→ 列表永久为空。用户能展开下拉时后端必然已就绪，
 * 此时若列表仍为空就补拉一次（ensureAgents 幂等 + inflight 去重，不会重复请求）。
 */
function onAgentDropdownVisible(visible: boolean) {
  if (visible) agentStore.ensureAgents();
}

// ===== 7.3 运行指示的步骤进度：任务计划（task_plan/task_step）登记了步骤才显示「步骤 x/y」=====
const planTotal = computed(() => store.planSteps.length);
const planDoneCount = computed(() => store.planSteps.filter((s) => s.status === 'done').length);

// 计划步骤耗时（2026-10-23）：时间戳由服务端写入，这里只展示 + 标出最慢的 3 步。
const planTopIndexes = computed(
  () => new Set(slowestPlanSteps({ steps: store.planSteps }, 3).map((d) => d.index)),
);
// 运行中的步骤要实时走秒：借 runElapsedSec 的每秒 tick 重新求值（不新增计时器）
const planNow = computed(() => { void runElapsedSec.value; return Date.now(); });
function planStepDurText(step: { startedAt?: number; finishedAt?: number; activeMs?: number; waitMs?: number }): string {
  const ms = planStepBusyMs(step, planNow.value);
  return ms > 0 ? fmtDuration(ms) : '—';
}
const planStepDialogRef = ref<{ open: (index: number) => void } | null>(null);
function openPlanStep(index: number) {
  planStepDialogRef.value?.open(index);
}

// ===== 7.3 运行指示增强（2026-10-07）：进度条填充 + 总耗时走秒 + 结束状态回执 =====
// 数据源是 store.runStatsByConv（SSE 终态 / callLlm finally 落定），UI 只负责展示与走秒。
const runStat = computed(() => store.runStatsByConv?.[store.currentConvId]);
const planPercent = computed(() => (planTotal.value > 0 ? Math.round((planDoneCount.value / planTotal.value) * 100) : 0));

/** 秒数 → mm:ss（超 1 小时进位成 h:mm:ss） */
function formatDur(totalSec: number) {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const runElapsedSec = ref(0);
const runResult = ref<null | { status: 'completed' | 'aborted' | 'error'; seconds: number }>(null);
const runResultLabel = computed(() =>
  runResult.value?.status === 'completed' ? '任务已完成' : runResult.value?.status === 'error' ? '任务失败' : '已停止',
);
// 任务计时器（1s 走秒）。
// ★ 2026-10-11 刻意**保留 setInterval**（未走 visible-polling）：这是**用户可见的本地计时**，
//   不是网络轮询 —— 切走标签页时它只是更新一个数字，开销极小；而挂起会导致切回来"计时少了"，
//   与用户对"任务已跑了多久"的预期不符。（轮询收口只针对**打接口**的定时器。）
let runTimer: ReturnType<typeof setInterval> | null = null;
let runResultHideTimer: ReturnType<typeof setTimeout> | null = null;

function stopRunTimer() {
  if (runTimer) { clearInterval(runTimer); runTimer = null; }
}

watch(
  () => [store.streaming, store.currentConvId, runStat.value?.status, runStat.value?.startedAt] as const,
  () => {
    const rec = runStat.value;
    if (store.streaming && rec?.status === 'running') {
      // 运行中：清掉上一轮回执，按任务真实 startedAt 走秒（重连恢复的任务也能对上起点）
      runResult.value = null;
      if (runResultHideTimer) { clearTimeout(runResultHideTimer); runResultHideTimer = null; }
      stopRunTimer();
      const startedAt = rec.startedAt || Date.now();
      const tick = () => { runElapsedSec.value = Math.max(0, Math.floor((Date.now() - startedAt) / 1000)); };
      tick();
      runTimer = setInterval(tick, 1000);
    } else if (!store.streaming && rec && rec.status !== 'running' && rec.endedAt && Date.now() - rec.endedAt < 3000) {
      // 刚结束（3s 内捕捉到终态）：停表、展示回执，10s 后自动收走
      stopRunTimer();
      runElapsedSec.value = rec.endedAt && rec.startedAt ? Math.max(0, Math.floor((rec.endedAt - rec.startedAt) / 1000)) : runElapsedSec.value;
      runResult.value = { status: rec.status, seconds: runElapsedSec.value };
      runResultHideTimer = setTimeout(() => { runResult.value = null; runResultHideTimer = null; }, 10000);
    } else if (!store.streaming) {
      // 空闲且无新鲜终态（切会话/回执已收走）：只保证计时器停了
      stopRunTimer();
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => { stopRunTimer(); if (runResultHideTimer) { clearTimeout(runResultHideTimer); runResultHideTimer = null; } });

/** 主任务步骤详情展开态：有计划的任务开跑 → 自动展开；任务结束 → 收起复位；点击行可手动切换 */
const runDetailOpen = ref(false);
watch(() => [store.streaming, planTotal.value] as const, ([streaming, total]) => {
  if (streaming && total > 0) runDetailOpen.value = true;
  if (!streaming) runDetailOpen.value = false;
});

// ===== 会话级工具权限（只读/标准/All 不确认）=====
// 选择持久化到 conversation.permission_mode；readonly 模式下后端会构建期裁剪写工具 + 运行时硬拦截。
// 原 'full'（全部放行）与 all 语义重复，2026-10-07 并入 all —— 存量 full 会话读出来即迁移为 all。
type PermissionMode = 'readonly' | 'default' | 'all';
const PERMISSION_OPTIONS: Array<{ value: PermissionMode; label: string; desc: string }> = [
  // ★ 默认档沿用内部值 readonly（2026-09-27 默认安全档）。
  //   2026-12-27 用户口径：任务页权限控制的是**用户本机数据**（读/改写/新增）——
  //   默认安全档可读本机数据，改写/新增/删除本机文件与执行命令需确认。
  { value: 'readonly', label: '安全（默认）', desc: '可读取本机数据；改写/新增/删除本机文件与执行命令需确认' },
  { value: 'default', label: '标准权限', desc: '工作目录内可读写本机数据；越界访问与执行命令需确认' },
  // all 档：全放行 + 路径守卫关闭 —— 跨目录访问/脚本执行不再逐次弹授权窗。
  { value: 'all', label: 'All（不确认）', desc: '本机数据读写/新增/删除与命令执行均不再弹授权确认' },
];
// Web 与桌面共用同一套会话权限选项。图片、文件、数据分析等 Web 工具由服务端
// 受管工作区能力面直接提供，不再因为运行在 Web 就强迫会话保持只读。
const permissionOptions = computed(() => PERMISSION_OPTIONS);
// 只有能访问用户本机数据的客户端（个人版桌面 / 网络客户端壳 / 移动原生端）才显示权限选择；
// 纯浏览器读不到用户本地文件，没有本机数据权限可选（2026-12-27 用户口径）。
const hasLocalDataPermission = computed(() => isElectron || isCapacitor);
const permissionLabel = computed(() =>
  permissionOptions.value.find((p) => p.value === store.permissionMode)?.label || '安全（默认）',
);
function onPermissionChange(mode: PermissionMode) {
  void store.setPermissionMode(mode);
}
// ===== 截图（桌面端专属）：调主进程全屏框选截图，结果作为图片附件加入输入框 =====
// 仅 electronAPI.screenshot 存在（桌面 preload 注入）时显示按钮；web / 移动端自动隐藏。
const canScreenshot = typeof window !== 'undefined' && !!(window as any).electronAPI?.screenshot;
const snipping = ref(false);

// ===== 移动端输入框：默认 1 行，点击（聚焦）后展开 =====
// 用户拍板：「输入框一开始就很小点击后在变大」「默认 1 行，点击展开」。
//
// 与 App.vue / SideNav.vue 共用唯一判定：视口窄、Capacitor 原生平台、
// Web 的 shell=mobile 预览都走同一口径，避免横屏预览仍按桌面 3 行高度计算。
const isMobileShell = useMobileShell();
const voiceHoldReady = computed(() => (
  isMobileShell.value
  && (
    voiceHoldActive.value
    || (
      !String(input.value || '').trim()
      && !voiceBusy.value
      && !voiceRecording.value
    )
  )
));

/** 是否处于「已展开」态。聚焦即展开；失焦后**有内容则保持展开**（避免边打字边收）。 */
const mobileExpanded = ref(false);

/** 轨迹（compact）态的展开标志，语义同移动端：聚焦即展开、失焦且空再收起。 */
const compactExpanded = ref(false);
/** 是否处于「可收起为一行」的上下文：移动端 shell 或 轨迹态。桌面普通对话态恒为 false，零影响。 */
const collapsible = computed(() => isMobileShell.value || !!props.compact);
/** 当前是否真的收成一行的态（决定 textarea 的 is-collapsed 类与 autosize 行数）。 */
const collapsedOneLine = computed(
  () => (isMobileShell.value && !mobileExpanded.value) || (!!props.compact && !compactExpanded.value),
);
// 每次切入轨迹态都从「一行」起步（即便上次离开时是展开的）——读流程时先腾高度，要打字点一下即开。
watch(() => props.compact, (v) => { if (v) compactExpanded.value = false; });
// 注：inputFocused 由 useChat 提供（上方已解构），这里复用同一个 ref，不另建。

// ★ 2026-10-28：上限从 12 行收到 6 行（用户实报"输入框能长到半个屏幕"）。
//   长内容走"自动转附件"（LONG_INPUT_THRESHOLD），不需要靠输入框硬撑高度。
// ★ 2026-12-15：桌面默认行数 3→2（用户「还能再矮点」）。原因：placeholder 至少占 2 行
//   （见上方 textarea 注释：minRows=1 实测被 placeholder 顶成 40px），所以 2 行是"看着不空又不浪费"的
//   最矮稳态；聚焦输入长文本仍 autosize 到 6 行，不影响书写。移动/轨迹展开态保持 3 行不变。
const inputAutosize = computed(() => {
  // 桌面普通态（非移动、非轨迹）恒 2 行；移动/轨迹按各自展开态在 1↔3 行之间切。
  if (isMobileShell.value) return mobileExpanded.value ? { minRows: 3, maxRows: 6 } : { minRows: 1, maxRows: 1 };
  if (props.compact) return compactExpanded.value ? { minRows: 3, maxRows: 6 } : { minRows: 1, maxRows: 1 };
  return { minRows: 2, maxRows: 6 };
});

/**
 * 占位文案。
 * ★ 移动端收起态只有 1 行高，长的桌面提示（"输入消息，Enter 发送，Shift+Enter 换行；
 * 输入 / 打开命令，@ 引用文件"）会被裁掉半截（实测截图里后半句直接看不见）→
 * 移动端换短文案。桌面端保持原文案不变。
 */
const inputPlaceholder = computed(() => {
  // 归档会话只读（2026-10-16）：占位符直接说清"为什么不能输入 + 该怎么办"，
  // 用户看到灰掉的输入框时不需要猜。
  if (currentConvArchived.value) return '该会话已归档（只读）—— 取消归档后可继续对话';
  if (isMobileShell.value) return isCodeMode ? '描述代码任务，按住说话' : '输入消息，按住说话';
  if (props.compact) return '输入消息，Enter 发送';
  return isCodeMode
    ? `描述代码任务，${sendKeyHint.value} 发送，Shift+Enter 换行；输入 / 打开命令，@ 引用文件`
    : `输入消息，${sendKeyHint.value} 发送，Shift+Enter 换行；输入 / 打开命令，@ 引用文件`;
});

/** 输入区根节点：失焦收起的判定要用它做「焦点是否还在输入区内」的范围检查
 *  （声明必须在 onInputBlur 之前 —— 虽然 setTimeout 异步执行不会 TDZ，但可读性上更稳）。 */
const inputAreaEl = ref<HTMLElement | null>(null);

/**
 * 移动端「收起」的唯一判定入口。
 * ★★★ 为什么不能直接在 blur 里收起（2026-09-27 用户报「点击按钮输入框也会收缩成一样」）：
 *   `+` / 模型 / 新建任务 / 发送 这些按钮都**在 `.input-area` 内部**。点它们必然先让
 *   textarea 失焦 → 若 blur 里直接 `mobileExpanded = false`，整条输入区（连按钮自己）
 *   瞬间被 `.is-mobile-collapsed` 压成一行：用户看到「点按钮输入框收缩成一样」，
 *   且按钮按下即消失、动作丢失（popover 因 Teleport 到 body 仍会弹，更显错乱）。
 *   ⇒ 判据必须是「**用户点到了输入区之外**」，而不是「textarea 失焦了」。
 *
 * ★★ 实现要点：**不能用「blur 之后再挂一个 pointerdown 监听」**——
 *   事件顺序是 `pointerdown → blur`（焦点转移是 pointerdown 的默认动作），
 *   在 blur 里才注册监听，那一次 pointerdown 早就过去了 → 永远等不到（退化成只靠定时器）。
 *   正解：**常驻**一个 document 捕获阶段的 pointerdown 监听，实时记住"这一点落在哪"
 *   （捕获阶段早于默认动作 → blur 触发时该标记已就绪），blur 里只读这个标记。
 */
/** 最近一次 pointerdown 是否落在输入区内部（工具条按钮 / textarea 自身都算）。 */
let lastPointerdownInArea = false;
function onDocPointerdownTrack(e: PointerEvent) {
  const t = e.target as Node | null;
  lastPointerdownInArea = !!(t && inputAreaEl.value?.contains(t));
}

function maybeCollapseMobileInput() {
  if (String(input.value || '').trim()) return; // 有内容 → 保持展开（继续接着写）
  if (isMobileShell.value) mobileExpanded.value = false;
  if (props.compact) compactExpanded.value = false;
}

function onInputFocus(e: FocusEvent) {
  inputFocused.value = true;
  if (isMobileShell.value) mobileExpanded.value = true;
  if (props.compact) compactExpanded.value = true;
  // 原模板里 @focus 只置 inputFocused，这里保持等价行为（不拦截事件）
  void e;
}
function onInputBlur(e: FocusEvent) {
  inputFocused.value = false;
  if (!collapsible.value) return;
  // 下一拍判定：默认动作（焦点转移）此刻已完成，activeElement 是可靠读数
  window.setTimeout(() => {
    const inArea = lastPointerdownInArea
      // 兜底：非聚焦按钮（部分机型触屏点 <button> 不夺焦）→ 位置判定不成立时看焦点
      || !!(document.activeElement && inputAreaEl.value?.contains(document.activeElement));
    lastPointerdownInArea = false; // 消费掉，避免影响下一次程序化 blur
    if (inArea) return;
    maybeCollapseMobileInput();
  }, 0);
  void e;
}

// ===== 移动端：输入框长按菜单（复制 / 粘贴 / 发送 / 新建任务）=====
// ★★★ 为什么需要（2026-09-27 用户反馈「输入框里面长按没有复制粘贴发送新建任务」）：
//   输入框此前只绑了 `@paste`（拦截文件粘贴），**没有任何长按处理** →
//   触屏长按 textarea 走的是 WebView 系统菜单：Android WebView 上要么不弹，
//   要么弹出的「复制/粘贴」按钮与短文案叠加后大半被裁掉（textarea 收起态只有一行高）。
//   与其和系统菜单抢，不如给一个**稳定的自定义菜单**，且顺带把「发送 / 新建任务」
//   这两个高频动作也放进来（此前它们只在工具条上，收起态还看不见）。
const inputMenu = reactive({ visible: false, x: 0, y: 0 });
const hasInputText = computed(() => !!String(input.value || ''));
const VOICE_HOLD_DELAY = 360;
const VOICE_HOLD_MOVE_TOLERANCE = 10;
const VOICE_HOLD_CANCEL_DISTANCE = 56;
let voiceHoldTimer: ReturnType<typeof setTimeout> | null = null;
let voiceHoldGesture = false;
let voiceHoldTriggered = false;
let voiceHoldMoved = false;
let voiceHoldStartX = 0;
let voiceHoldStartY = 0;

function clearVoiceHoldTimer() {
  if (voiceHoldTimer !== null) {
    clearTimeout(voiceHoldTimer);
    voiceHoldTimer = null;
  }
}

/**
 * 移动端空输入框：按住说话，松手转写；上滑超过阈值则松手取消。
 * 已有文字时长按仍进入复制/粘贴/发送菜单。
 */
function onInputHoldStart(e: PointerEvent) {
  if (!isMobileShell.value || e.pointerType !== 'touch') return;
  if (String(input.value || '').trim() || voiceBusy.value || voiceRecording.value) return;
  e.preventDefault(); // 先别弹键盘，短按松手后再手动聚焦
  try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* 合成事件无 pointerId */ }
  clearVoiceHoldTimer();
  voiceHoldGesture = true;
  voiceHoldTriggered = false;
  voiceHoldMoved = false;
  voiceHoldCancel.value = false;
  voiceHoldStartX = e.clientX;
  voiceHoldStartY = e.clientY;
  voiceHoldTimer = setTimeout(() => {
    voiceHoldTimer = null;
    voiceHoldTriggered = true;
    voiceHoldActive.value = true;
    if (inputFocused.value) nextTick(() => inputRef.value?.blur?.());
    void startVoiceInput(true);
  }, VOICE_HOLD_DELAY);
}

function onInputHoldMove(e: PointerEvent) {
  if (e.pointerType !== 'touch' || !voiceHoldGesture) return;
  e.preventDefault();
  if (voiceHoldTimer !== null) {
    if (
      Math.abs(e.clientX - voiceHoldStartX) > VOICE_HOLD_MOVE_TOLERANCE
      || Math.abs(e.clientY - voiceHoldStartY) > VOICE_HOLD_MOVE_TOLERANCE
    ) {
      voiceHoldMoved = true;
      clearVoiceHoldTimer();
    }
    return;
  }
  if (!voiceHoldActive.value) return;
  voiceHoldCancel.value = voiceHoldStartY - e.clientY >= VOICE_HOLD_CANCEL_DISTANCE;
}

function onInputTouchMove(e: TouchEvent) {
  // 触屏长按语音需要接管纵向滑动（上滑取消）；非空输入不拦，避免影响正常选字/页面滚动。
  if (voiceHoldGesture) e.preventDefault();
}

function finishInputHold(cancelled: boolean) {
  if (!voiceHoldTriggered) {
    clearVoiceHoldTimer();
    voiceHoldGesture = false;
    voiceHoldMoved = false;
    voiceHoldCancel.value = false;
    return;
  }
  const discard = cancelled || voiceHoldCancel.value;
  voiceHoldGesture = false;
  voiceHoldTriggered = false;
  voiceHoldMoved = false;
  voiceHoldCancel.value = false;
  voiceHoldActive.value = false;
  stopVoiceInput(discard);
}

function onInputHoldEnd(e: PointerEvent) {
  if (e.pointerType !== 'touch' || !voiceHoldGesture) return;
  const wasVoiceHold = voiceHoldTriggered;
  const moved = voiceHoldMoved;
  finishInputHold(false);
  e.preventDefault();
  // 短按（未进入长按语音）时补回焦点与键盘；手指移动过则不误弹键盘。
  if (!wasVoiceHold && !moved && isMobileShell.value && !String(input.value || '').trim()) {
    void nextTick(() => inputRef.value?.focus?.());
  }
}

function onInputHoldCancel(e: PointerEvent) {
  if (e.pointerType !== 'touch' || !voiceHoldGesture) return;
  finishInputHold(true);
}

/** 能否提交 —— **唯一**判据：有内容（文字/文件/引用任一）且选了模型。
 *
 *  ★★★ 为什么不再看 sending / streaming（2026-10-10，用户实报）：
 *   - `sending` 是 `send()` 的**防重入锁**（跨"建空间→建会话→落附件"多个 await），
 *     它的语义是"拦住重复提交"，**不是"禁止发送"**。挂在按钮 disabled 上会让
 *     用户在那几百 ms~几秒的窗口里**点不动按钮**，尤其任务运行中想追加时最明显。
 *   - 防重入已由 `send()` 内部的 `if (sending.value) return` + "取走内容即清空 input"
 *     两道防线保证，按钮无需再重复表达。
 *   - 任务运行中的追加走 `enqueueMessage`（useChat 2438），本就该允许点击。
 *   - 唯一保留的额外条件是 `selectedModelId`：没选模型时发出去也没有执行面。
 */
const isWebConnectorAgent = computed(() => agentStore.selectedId === 'a_builtin_web_connector_agent');

// 有内容（文字 / 上传文件 / 文件引用 / 网页引用任一）+ 选了模型即可发送。
// ★ 引用按「一次性 + 固定」的合并视图算（selectedWorkFiles / allQuotedUrls），
//   否则"只固定了一个引用、没打字"时发送按钮是灰的。
const canSubmit = computed(() => (
  !!input.value.trim()
  || uploadedFiles.value.length > 0
  || selectedWorkFiles.value.length > 0
  || allQuotedUrls.value.length > 0
) && (
  !!selectedModelId.value
  || (isWebConnectorAgent.value && !!webConnectorSelection.value)
) && !computerControlPaused.value);

function openInputMenu(x: number, y: number) {
  // 贴边收口：菜单宽约 132、高约 180（4 项 + 分隔线）
  const W = 138, H = 186;
  const viewportH = window.visualViewport?.height || window.innerHeight;
  const tabbarRect = document.querySelector('.tab-bar')?.getBoundingClientRect();
  const tabbarReserve = isMobileShell.value && tabbarRect && tabbarRect.top < viewportH
    ? Math.max(0, viewportH - tabbarRect.top)
    : 0;
  inputMenu.x = Math.max(8, Math.min(x, window.innerWidth - W - 8));
  inputMenu.y = Math.max(8, Math.min(y, viewportH - tabbarReserve - H - 8));
  inputMenu.visible = true;
  // ★ 记录打开时刻：长按是"松手前弹出"，松手后浏览器仍会补派发一次 click，
  //   它会落在刚渲染出来的遮罩上 → 菜单"刚弹出就被自己关掉"。
  //   用时间窗吞掉这一次 click（同 ChatMessageList 的 actionsOpenedAt 手法）。
  inputMenuOpenedAt = Date.now();
}
let inputMenuOpenedAt = 0;
function closeInputMenu() { inputMenu.visible = false; }
/** 遮罩点击：长按后紧随的那一次 click 视为"同一手势"，不关闭 */
function onInputMenuLayerClick() {
  if (Date.now() - inputMenuOpenedAt < 400) return;
  closeInputMenu();
}

/** 长按输入框：弹出操作菜单（面板定位在手指位置，与右键菜单同形） */
function onInputLongPress(ev: { clientX: number; clientY: number }) {
  // 空输入框长按交给按住说话；有文字时才进入复制/粘贴菜单。
  if (isMobileShell.value && !String(input.value || '').trim()) return;
  openInputMenu(ev.clientX, ev.clientY);
}
/** 触屏上若仍派发了 contextmenu，只拦系统菜单（已触发长按的不重复弹） */
function onInputContextMenu(e: MouseEvent) {
  if (!isMobileShell.value) return; // 桌面端保留浏览器原生右键菜单
  e.preventDefault();
}

/** 复制：优先用 textarea 自身选区（长按菜单点「复制」时用户多半已选中一段）；
 *  无选区时复制全文。用 execCommand 兜底 —— 部分 WebView 的 clipboard API 受权限限制。 */
async function ilmCopy() {
  if (!hasInputText.value) return;
  const el = inputRef.value?.textarea as HTMLTextAreaElement | undefined;
  const start = el?.selectionStart ?? 0;
  const end = el?.selectionEnd ?? 0;
  const text = start !== end ? input.value.slice(start, end) : input.value;
  closeInputMenu();
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制');
  } catch {
    try {
      const tmp = document.createElement('textarea');
      tmp.value = text;
      tmp.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      document.body.removeChild(tmp);
      ElMessage.success('已复制');
    } catch { ElMessage.error('复制失败'); }
  }
}

/** 粘贴：插到光标处。clipboard.readText 在 https（androidScheme=https）下可用；
 *  失败时给出可读提示，不静默什么都不做。 */
async function ilmPaste() {
  closeInputMenu();
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    ElMessage.warning('系统未授权读取剪贴板，请用键盘/输入法的粘贴');
    return;
  }
  if (!text) { ElMessage.info('剪贴板为空'); return; }
  const el = inputRef.value?.textarea as HTMLTextAreaElement | undefined;
  const start = el?.selectionStart ?? input.value.length;
  const end = el?.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + text + input.value.slice(end);
  await nextTick();
  el?.focus();
  const caret = start + text.length;
  el?.setSelectionRange(caret, caret);
}

/** 发送：与工具条发送按钮同一条路径（send 内部自己判断入队还是直发） */
function ilmSend() {
  closeInputMenu();
  if (computerControlPaused.value) {
    ElMessage.warning('AI 已暂停，请先在电脑操作面板交还控制');
    return;
  }
  if (!canSubmit.value) return;
  send();
}

/** 新建任务：与工具条 FolderAdd 按钮同一个入口 */
function ilmNewTask() {
  closeInputMenu();
  startNewChat();
}

// ===== 截图按钮微信式设计：tooltip 带快捷键 + 下拉「隐藏窗口」开关 =====
const router = useRouter();
const settingsStore2 = useSettingsStore();
// 选区录屏（2026-10-26）：与浏览器面板「更多」菜单共用同一份全局状态
const screenRecorder = useScreenRecorderStore();
// 聊天发送键模式（settings.sendKeyMode）：'enter'（默认，与历史行为逐字节一致）=
// Enter 发送 / Shift+Enter 换行；'ctrlEnter' = Ctrl+Enter 发送 / Enter 换行。
// Shift+Enter 恒为换行，两种模式一致（用户拍板 2026-10-17 三态互换）。
const sendKeyMode = computed<'enter' | 'ctrlEnter'>(
  () => (settingsStore2.settings.sendKeyMode === 'ctrlEnter' ? 'ctrlEnter' : 'enter'),
);
const sendKeyHint = computed(() => (sendKeyMode.value === 'ctrlEnter' ? 'Ctrl+Enter' : 'Enter'));
const shotHideApp = computed(() => settingsStore2.settings.screenshotHideApp !== false);
const shotTooltip = computed(() => {
  const acc = String(settingsStore2.settings.screenshotAccelerator ?? '')
    .replace(/Control/g, 'Ctrl').replace(/\+/g, '+');
  return acc ? `截图（${acc}）` : '截图';
});
function onShotMenu(cmd: string | number | object) {
  if (cmd === 'record') {
    void screenRecorder.toggle();
  } else if (cmd === 'toggleHideApp') {
    void settingsStore2.update({ screenshotHideApp: !shotHideApp.value });
  } else if (cmd === 'openSettings') {
    void (router as any)?.push?.('/settings');
  }
}

/**
 * data URL → Blob（不走 fetch）。
 *
 * ★ 2026-10-24 实报：`fetch(res.dataUrl)` 被 CSP 的 `connect-src` 拦下
 *   （渲染层日志里刷出整条 base64：`Fetch API cannot load data:image/png;base64,...`
 *   + `violates the Content Security Policy directive: "connect-src ..."`）。
 *   后果有两层：① 截图附件永远加不进去；② 每次失败都会把几 MB 的 data URL
 *   完整打进控制台 → 主进程日志被刷爆（当天 main 日志里就有两条）。
 *   base64 直接解码不经过网络栈，CSP 管不到，也不会产生那条巨型错误。
 */
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const meta = comma >= 0 ? dataUrl.slice(0, comma) : '';
  const body = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const mime = /^data:([^;,]+)/i.exec(meta)?.[1] || 'image/png';
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function startScreenshot(fromHotkey = false) {
  if (snipping.value || !canScreenshot) return;
  snipping.value = true;
  try {
    // 先清掉可能残留的上一次框选会话（必备自愈：主进程侧已有同名兜底，
    // 这里让未升级的主进程也能被复用，避免「已有截图会话进行中」把用户卡死）
    try { await (window as any).electronAPI.screenshot.cancel(); } catch { /* 旧主进程无此接口，忽略 */ }
    // 截图时是否隐藏本应用窗口：设置页可关（用户想截自己界面里的内容）
    const shotSettings = useSettingsStore().settings;
    const hideApp = shotSettings.screenshotHideApp !== false;
    // P0-4（2026-12-14）：失焦是否自动取消。关掉后系统通知 / 输入法候选抢焦点
    // 不再静默丢掉整轮框选与已画标注（主进程默认按「取消」兼容旧值）。
    const blurCancel = shotSettings.screenshotBlurCancel !== false;
    const res = await (window as any).electronAPI.screenshot.capture({ hideApp, blurCancel });
    // ★ P2-1 就地录屏（G）：选区已在遮罩里框好，直接用这个矩形开录，不再二次框选。
    if (res?.ok && res.mode === 'region' && res.rect) {
      const r = await screenRecorder.start({ rect: res.rect, display: res.display });
      if (r.ok) ElMessage.success('开始录制选区（上限 10 分钟）');
      else if (r.error) ElMessage.warning('录屏未开始：' + r.error);
      return;
    }
    // ★ P2-1 仅复制到剪贴板（Shift+C）：图已写入剪贴板，结束即可，不塞附件。
    if (res?.ok && res.mode === 'clipboard') {
      if (res.warning) ElMessage.warning(String(res.warning));
      ElMessage.success(res.copied ? '已复制到剪贴板，可直接粘贴' : '截图完成，但剪贴板写入失败');
      return;
    }
    if (res?.ok && res.dataUrl) {
      // ★ P0-1：合成超时降级时主进程带 warning —— 标注其实没写进这张图，
      //   以前是静默的（用户以为截好了），现在必须显式告知。
      if (res.warning) ElMessage.warning(String(res.warning));
      // ★ 2026-10-24：确认后一律写系统剪贴板 —— 截图最常见的去向是"粘到别的应用"，
      //   此前只塞进聊天输入框，用户在 Excel/钉钉里 Ctrl+V 自然什么都粘不出来。
      let copied = false;
      try {
        const r = await (window as any).electronAPI?.clipboard?.writeImage?.(res.dataUrl);
        copied = !!(r && r.ok !== false);
      } catch { /* 剪贴板失败不影响后续 */ }
      if (fromHotkey) {
        // 快捷键截图（多半在别的应用里触发）→ 只进剪贴板，不往输入框里加附件，
        // 避免用户本来只想粘贴却被塞了一个待发送附件。
        ElMessage.success(copied ? '截图已复制到剪贴板，可直接粘贴' : '截图完成，但剪贴板写入失败');
        return;
      }
      const blob = dataUrlToBlob(res.dataUrl);
      const ts = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const name = `截图_${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}_${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.png`;
      addFiles([new File([blob], name, { type: 'image/png' })]);
      inputRef.value?.focus();
    } else if (res && res.ok === false && !res.cancelled && res.error) {
      ElMessage.error(`截图失败：${res.error}`);
    }
    // 用户取消（cancelled）静默返回，不打扰
  } catch (err: any) {
    ElMessage.error(`截图失败：${err?.message || err}`);
  } finally {
    snipping.value = false;
  }
}

// ===== 「+」聚合菜单（桌面 hover 子菜单；移动端使用触屏底部面板） =====
const plusOpen = ref(false);
function closePlus(fn?: () => void) { fn?.(); plusOpen.value = false; hoverSub.value = null; }

// 子菜单：桌面记录触发行坐标并按 hover 定位；移动端只维护当前面板，不参与 hover 关闭。
const hoverSub = ref<'modes' | 'skills' | 'perm' | 'connectors' | null>(null);
const submenuTitle = computed(() => ({
  skills: '技能',
  modes: '模式',
  perm: '工具权限',
  connectors: '连接器',
})[hoverSub.value || 'skills']);

// ===== 连接器二级浮层：会话级整服务挂载，复用「挂载 MCP 工具」弹窗同一真相 =====
const connectorSearch = ref('');
let connectorsLoaded = false;
function ensureConnectorsLoaded() {
  if (connectorsLoaded) return;
  connectorsLoaded = true;
  void mcpStore.loadServers?.().catch(() => {});
}
const filteredConnectors = computed(() => {
  const q = connectorSearch.value.trim().toLowerCase();
  const list = mountableServers.value || [];
  return q ? list.filter((s: any) => (s.name || '').toLowerCase().includes(q)) : list;
});
function isConnectorMounted(sid: string): boolean {
  return store.mountedMcpServers.includes(sid);
}
async function toggleConnector(sid: string) {
  // 先按当前会话状态重建工作副本，避免 saveMount 误清其它已挂载服务
  initMountSelection();
  if (!isConnectorMounted(sid) && (mcpStore.tools[sid] || []).length === 0) {
    // 已安装但未连接/未发现工具：先尝试连接拉取工具清单，否则整服务挂载无意义
    try { await mcpStore.connect(sid); } catch { /* 连接失败仍允许挂载，待后续发现 */ }
  }
  toggleAllTools(sid);
  await saveMount();
}
function openManageConnectors() {
  router.push({ path: '/tools', query: { tab: 'mcp' } });
}
// 展开到单个工具勾选（复用挂载弹窗同一 mountToolSelection 真相）
const expandedConnector = ref<Record<string, boolean>>({});
function toggleConnectorExpand(sid: string) {
  expandedConnector.value[sid] = !expandedConnector.value[sid];
}
async function toggleConnectorTool(sid: string, toolName: string) {
  initMountSelection();
  toggleMountTool(sid, toolName);
  await saveMount();
}

const subTop = ref(0);
const subLeft = ref(0);
let subCloseTimer: ReturnType<typeof setTimeout> | undefined;
function openSubHover(kind: 'modes' | 'skills' | 'perm' | 'connectors', evt: MouseEvent) {
  // 触屏会先合成 mouseenter；若在这里打开遮罩，同一次触摸的 click 会落到遮罩并立即关闭。
  if (isMobileShell.value) return;
  openSub(kind, evt);
}
function openSub(kind: 'modes' | 'skills' | 'perm' | 'connectors', evt?: MouseEvent) {
  if (subCloseTimer) { clearTimeout(subCloseTimer); subCloseTimer = undefined; }
  if (kind === 'skills') skillSearch.value = '';
  if (kind === 'connectors') { connectorSearch.value = ''; ensureConnectorsLoaded(); }
  hoverSub.value = kind;
  if (isMobileShell.value) return;
  const el = evt?.currentTarget as HTMLElement | undefined;
  if (!el) return;
  const wrap = el.closest('.plus-menu-wrap') as HTMLElement | null;
  if (wrap) {
    const wr = wrap.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const subW = 260;
    subLeft.value = wr.right + 10 + subW > window.innerWidth ? wr.left - subW - 10 : wr.right + 10;
    subTop.value = Math.min(er.top, window.innerHeight - 400);
  }
}
function closeSubNow() {
  if (subCloseTimer) { clearTimeout(subCloseTimer); subCloseTimer = undefined; }
  hoverSub.value = null;
}
function onSubLayerClick(evt: MouseEvent) {
  // Teleport 到 body 后，子面板点击会被一级 el-popover 判为“外部点击”。
  // 在面板边界截断事件，关闭子面板时保留一级菜单。
  evt.stopPropagation();
  if (evt.target === evt.currentTarget) closeSubNow();
}
function scheduleCloseSub() {
  if (isMobileShell.value) return;
  // 延迟关闭，留出指针移入子菜单的时间
  if (subCloseTimer) clearTimeout(subCloseTimer);
  subCloseTimer = setTimeout(() => { hoverSub.value = null; }, 150);
}
function cancelCloseSub() {
  if (subCloseTimer) { clearTimeout(subCloseTimer); subCloseTimer = undefined; }
}
watch(plusOpen, (v) => { if (!v) closeSubNow(); });

const modesDesc = computed(() => {
  const on: string[] = [];
  if (store.thinkingMode) on.push('深度思考');
  if (store.planMode) on.push('计划');
  if (store.answerOnly) on.push('仅回答');
  if (store.goalMode) on.push('目标');
  // 注：思考强度（reasoning_effort API 参数）不属于工作模式，入口在模型选择弹层底部 ——
  // 这里刻意不展示，避免「模式」摘要里混进模型参数（2026-10-18 用户拍板的概念归属）。
  return on.length ? on.join(' · ') : '默认';
});

const GOAL_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  planning: '规划中',
  running: '执行中',
  verifying: '验收中',
  needing_approval: '待验收',
  waiting_external: '等待外部条件',
  retry_wait: '等待重试',
  blocked: '已阻塞',
  failed: '执行失败',
  completed: '已完成',
  paused: '已暂停',
  cancelled: '已结束',
};
const goalNeedsOperationReconcile = computed(() => {
  const goal = store.currentGoal;
  return goal?.status === 'needing_approval' && (goal.result as any)?.kind === 'operation_reconcile';
});
const goalStatusLabel = computed(() =>
  goalNeedsOperationReconcile.value
    ? '待核实操作'
    : GOAL_STATUS_LABELS[store.currentGoal?.status || ''] || '运行中',
);
const unknownGoalOperation = computed(() =>
  store.currentGoal?.operations?.find(op => op.status === 'unknown') || null,
);
const goalIsActive = computed(() => {
  const s = store.currentGoal?.status;
  return !!s && !['completed', 'failed', 'cancelled', 'blocked', 'needing_approval', 'paused'].includes(s);
});
const goalCanStop = computed(() => {
  const s = store.currentGoal?.status;
  return !!s && !['completed', 'failed', 'cancelled', 'blocked'].includes(s);
});
const goalCanSaveTemplate = computed(() => {
  const s = store.currentGoal?.status;
  return !!s && ['completed', 'failed', 'cancelled', 'blocked'].includes(s);
});
watch(() => store.goalMode, (enabled) => {
  if (!enabled) return;
  store.answerOnly = false;
  store.planMode = true;
  void store.loadGoalTemplates();
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => {});
  }
});

function applyGoalTemplate(template: GoalTemplate) {
  store.selectGoalTemplate(template);
  input.value = template.objective;
  ElMessage.success(`已载入目标模板：${template.name}`);
}

function formatGoalRetry(at: number): string {
  const seconds = Math.max(0, Math.ceil((at - Date.now()) / 1000));
  if (seconds < 60) return `${seconds} 秒后重试`;
  return `${Math.ceil(seconds / 60)} 分钟后重试`;
}

function formatGoalOperationArgs(args: unknown): string {
  try {
    const text = JSON.stringify(args ?? {});
    return text.length > 240 ? `${text.slice(0, 240)}…` : text;
  } catch {
    return '';
  }
}

async function approveGoal() {
  try {
    const ok = await store.approveCurrentGoal();
    ElMessage[ok ? 'success' : 'error'](ok ? '目标已验收完成' : '验收失败');
  } catch (e: any) {
    ElMessage.error(e?.message || '验收失败');
  }
}

async function pauseGoal() {
  try {
    await store.pauseCurrentGoal();
  } catch (e: any) {
    ElMessage.error(e?.message || '暂停目标失败');
  }
}

async function resumeGoal() {
  try {
    await store.resumeCurrentGoal();
  } catch (e: any) {
    ElMessage.error(e?.message || '恢复目标失败');
  }
}

async function cancelGoal() {
  try {
    await store.cancelCurrentGoal();
    ElMessage.success('目标已结束');
  } catch (e: any) {
    ElMessage.error(e?.message || '结束目标失败');
  }
}

async function resolveGoalOperation(outcome: 'done' | 'not_done') {
  try {
    const ok = await store.resolveCurrentGoalOperation(outcome, outcome === 'done' ? '用户核实：操作已生效' : '用户核实：操作未生效');
    if (ok) {
      ElMessage.success(outcome === 'done' ? '已确认操作生效，目标继续' : '已确认操作未生效，目标继续重试');
    } else {
      ElMessage.error('没有待核实的目标操作');
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '目标操作核实失败');
  }
}

async function saveGoalTemplate() {
  try {
    const template = await store.saveCurrentGoalTemplate();
    if (template) ElMessage.success(`已保存模板：${template.name}`);
  } catch (e: any) {
    ElMessage.error(e?.message || '保存目标模板失败');
  }
}

async function exportGoalAudit() {
  try {
    const filename = await store.exportCurrentGoalAudit();
    ElMessage.success(`审计文件已导出：${filename}`);
  } catch (e: any) {
    ElMessage.error(e?.message || '导出目标审计失败');
  }
}
const currentModelName = computed(() => {
  if (autoModelMode.value) return '自动模式';
  for (const g of modelGroups.value) {
    const m = g.models.find((x) => x.id === selectedModelId.value);
    if (m) return m.alias || m.modelId;
  }
  return '选择模型';
});

function resolvedModelPrice(model: any) {
  const manual = normalizePricing(model?.pricing);
  if (manual?.configured) return { pricing: manual, manual: true };
  const preset = resolvePresetPricing(String(model?.modelId || ''));
  return preset ? { pricing: preset.pricing, manual: false } : null;
}

function modelPriceShort(model: any): string {
  const resolved = resolvedModelPrice(model);
  if (!resolved) return '未配价';
  const p = resolved.pricing;
  const symbol = p.currency === 'USD' ? '$' : '¥';
  return `${resolved.manual ? '' : '≈'}${symbol}${p.input}/${symbol}${p.output}`;
}

function modelPriceTitle(model: any): string {
  const resolved = resolvedModelPrice(model);
  if (!resolved) return '未配置价格，调用费用会标记为未计价';
  const p = resolved.pricing;
  return `${resolved.manual ? '手动价格' : '内置参考价'}：输入 ${p.input} / 输出 ${p.output}，每百万 tokens${p.perRequest ? `，每次另收 ${p.perRequest}` : ''}`;
}

// ===== 思考强度（reasoning_effort API 参数）=====
// 概念归属（2026-10-18 用户拍板）：「+」菜单·模式 = 工作模式（深度思考/计划/仅回答，提示词层）；
// 思考强度 = 模型 API 参数，跟着模型走 → 入口挂两个模型弹层（桌面胶囊 + 移动端）底部，
// 同一份 store.reasoningEffortOverride，两种入口一个真相。
const EFFORT_OPTIONS: Array<{ label: string; value: string | null }> = [
  { label: '跟随智能体', value: null },   // 用智能体编辑里配的档位（后端回退 agent.config）
  { label: '关闭', value: '' },           // 请求不带该参数（模型默认档）
  { label: '最小', value: 'minimal' },
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '超高', value: 'xhigh' },
];
const modelEffortOpen = ref(false);
const effortLabel = computed(() => {
  const v = store.reasoningEffortOverride;
  if (v === null) return '跟随智能体';
  return ({ '': '关闭', minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '超高' } as Record<string, string>)[v] ?? v;
});
function pickEffort(v: string | null) {
  store.reasoningEffortOverride = v;
  modelEffortOpen.value = false;
}

// ===== 模型候选池下拉瘦身（model-candidate-pools P2）=====
const platformStore = usePlatformStore();
// ★ 候选池自己的跨全平台清单：platformStore.models 会被 loadModels(pid) 替换成单平台
const modelPoolStore = useModelPoolStore();

// 仅开发模式：把「打开页面」暴露到 window，便于用 CDP 直接验证（生产构建不生效）
if (import.meta.env.DEV) {
  onMounted(() => { (window as any).__yzOpenBrowser = store.openBrowserUrl; });
}
// 命令中枢（2026-10-16）：`/` 菜单的清单来自这里（内置命令 + 插件 contributes.commands）
const commandsStore = useCommandsStore();
// 数据源：GET /api/model-pools 的 effective 字段（llm + vision 合并展示）——
// 回退顺序（agent → 平台 → 全局 → 兜底）在后端解析，前端不重复实现。
// 池为空或用户点「显示全部模型」时回落全量（modelGroups），行为与旧版一致。
const showAllModels = ref(false);
// ★ platformName 必须保留：后端 effective 已带回真实平台名（agnes / new-api），
//   丢掉它就只能靠 platformStore.platforms 反查——共享平台不在当前用户列表里 → 显示成 ID。
const poolEntries = ref<Array<{ modelId: string; platformId: string; platformName?: string; alias?: string; modelApiId: string }>>([]);
const poolAgentKey = ref('');
const poolAgentId = computed(() => agentStore.selectedAgent?.id || '');

async function loadPoolForAgent(agentId: string, force = false) {
  if (!agentId) { poolEntries.value = []; poolAgentKey.value = ''; return; }
  if (!force && poolAgentKey.value === agentId) return; // 切智能体才自动拉；打开下拉时 force 重拉
  poolAgentKey.value = agentId;
  try {
    const r = await api.get<any>(`/model-pools?agentId=${encodeURIComponent(agentId)}`);
    if ('error' in r || !r.data?.effective) { poolEntries.value = []; return; }
    // llm 池在前、vision 池在后，各自保持池内顺序
    const merged = [
      ...((r.data.effective.llm || []) as any[]).map((e) => ({ modelId: e.modelId, platformId: e.platformId, platformName: e.platformName, alias: e.alias, modelApiId: e.modelApiId })),
      ...((r.data.effective.vision || []) as any[]).map((e) => ({ modelId: e.modelId, platformId: e.platformId, platformName: e.platformName, alias: e.alias, modelApiId: e.modelApiId })),
    ];
    // ★ 按 modelId 去重（保序留首个）：`type='llm'` 且带 vision 能力的模型**同时命中 llm 与 vision
    //   两个槽位**（shared/matchesModelSlot：llm 判据「非多模态」、vision 判据「有 vision 能力」，
    //   交集非空），两个槽位各自解析后在这里合并 → 同一模型出现两次：
    //     · 下拉里冒出两个一模一样的条目；
    //     · `:key="m.id"` 命中重复 key → Vue「Duplicate keys found during update」警告刷屏。
    //   未配池时同样会撞：auto 兜底按槽位各筛一遍，视觉模型两边都进（用户零配置也见这个警告）。
    const seen = new Set<string>();
    poolEntries.value = merged.filter((e) => {
      if (seen.has(e.modelId)) return false;
      seen.add(e.modelId);
      return true;
    });
  } catch {
    poolEntries.value = []; // 后端不可达 → 回落全量，下拉不空
  }
}
watch(poolAgentId, (id) => { void loadPoolForAgent(id); }, { immediate: true });

/** 生效池分组：用候选池自己的跨全平台清单反查完整 Model 对象（上下文面板/类型标注需要全字段）。
 *  ★ 绝不能直吃 platformStore.models：loadModels(pid) 会把它整体替换成单平台清单，
 *    另一个平台的池条目在这里 `find` 不到 → 被 continue 跳过 → 下拉只剩一个平台（2026-12-05 实报）。 */
const effectivePoolGroups = computed(() => {
  if (!poolEntries.value.length) return [];
  const all = poolModelsOf(modelPoolStore, platformStore.models);
  const groups: Array<{ platformId: string; platformName: string; models: Model[] }> = [];
  const index = new Map<string, { platformId: string; platformName: string; models: Model[] }>();
  for (const e of poolEntries.value) {
    const m = all.find((x: any) => x.id === e.modelId);
    if (!m) continue; // 池内模型可能刚被停用，全量列表里已没有 → 跳过（后端 effective 已过滤，这里兜底）
    let g = index.get(e.platformId);
    if (!g) {
      g = {
        platformId: e.platformId,
        // ★ 优先用后端 effective 自带的真实名字；共享/外部平台不在 platformStore.platforms 里，
        //   只剩 id 可显示时会变成「6E258430-D6FB-…」这种鬼东西（2026-12-05 用户实报）。
        platformName: e.platformName || platformStore.platforms.find((p: any) => p.id === e.platformId)?.name || e.platformId,
        models: [],
      };
      index.set(e.platformId, g);
      groups.push(g);
    }
    g.models.push(m);
  }
  return groups;
});

/** 下拉真正用的数据源：池优先，空池/显示全部时回落全量 */
const dropdownModelGroups = computed(() =>
  showAllModels.value || !effectivePoolGroups.value.length ? modelGroups.value : effectivePoolGroups.value,
);

// ===== 模型上下文窗口快捷设置（hover 模型项 → 左侧浮层，对齐 WorkBuddy）=====
// 保存写回 model 表（platformStore.updateModel），与「配置模型平台」里的上下文窗口是同一个值
/** 桌面端模型胶囊的弹层开关。 */
const modelPopOpen = ref(false);
/** ★ 窄屏模型钮的弹层开关 —— **必须与 modelPopOpen 分开**：
 *  两者是两个独立 el-popover，popover 内容 Teleport 到 body 不受父容器 display:none 影响，
 *  共用同一个 visible 会导致"点一次弹两个窗"（用户 2026-09-22 报）。
 *  已配色 `v-if` 互斥（移动端壳隐藏桌面胶囊、反之亦然），双保险。 */
const mobileModelPopOpen = ref(false);

/** 下拉搜索关键字：按别名 / 模型 id 过滤（有些平台动辄五六百个模型，只能靠搜） */
const modelSearch = ref('');
/** 折叠的平台分组 id：搜索状态下忽略折叠，命中项一律展开 */
const collapsedPlatforms = ref<string[]>([]);
function isPlatformExpanded(platformId: string): boolean {
  if (modelSearch.value.trim()) return true;
  return !collapsedPlatforms.value.includes(platformId);
}
function togglePlatformGroup(platformId: string) {
  if (modelSearch.value.trim()) return;
  const i = collapsedPlatforms.value.indexOf(platformId);
  if (i >= 0) collapsedPlatforms.value.splice(i, 1);
  else collapsedPlatforms.value.push(platformId);
}
/** 下拉里真正渲染的分组：数据源取候选池（池空/显示全部时回落全量），再按关键字过滤 */
const filteredModelGroups = computed(() => {
  const kw = modelSearch.value.trim().toLowerCase();
  const groups = dropdownModelGroups.value
    .map((g) => ({
      ...g,
      models: kw
        ? g.models.filter((m) => `${m.alias || ''} ${m.modelId}`.toLowerCase().includes(kw))
        : g.models,
    }))
    .filter((g) => g.models.length > 0);
  return kw ? groups.slice().sort((a, b) => b.models.length - a.models.length) : groups;
});

/**
 * 选中模型：切模型 + 立即收起下拉。
 * el-popover 的 trigger="click" 只在点击「浮层外部」时收起，点浮层内的模型项不会关，
 * 所以必须显式置 false（否则选中后下拉框一直挂在那挡住输入框）。
 * 上下文窗口浮层是 Teleport 到 body 的独立层，一并收掉。
 */
function pickModel(modelId: string) {
  onModelChange(modelId);
  modelPopOpen.value = false;
  // ★ 移动端那个 popover 也必须关：它是独立开关（见 mobileModelPopOpen 注释），
  //   只关桌面那个 → 触屏上点完模型下拉一直挂在那挡住输入框（与原缺陷同类）。
  mobileModelPopOpen.value = false;
  closeCtxPanelNow();
}
/** 自动模式：发送时按模型稳定性自动探测并快速切换（选择器高亮「自动模式」） */
function pickAutoModel() {
  onModelChange(AUTO_MODEL_ID);
  modelPopOpen.value = false;
  mobileModelPopOpen.value = false;
  closeCtxPanelNow();
  ElMessage.success('已开启自动模式：按模型稳定性自动探测，失败自动切换下一个');
}

// ===== 打开模型下拉时定位到「当前选中的模型」=====
// ★★ 用户诉求（2026-09-27）：「模型选择下拉点击不会跳转到选中的那个模型的位置」。
//   此前打开下拉一律从列表顶部开始 —— 平台多、模型几百个时，当前选中项常在视口外，
//   用户得自己滚着找。这里在打开后把 active 项滚进视野并居中。
//
// ★★ 两个必须写对的地方（漏任一个都表现为"没反应"）：
//   ① 必须等 popover 真正挂载并布局完：`v-model:visible` 置真时内容还没渲染，
//      立刻查 DOM 必然 null → 必须 `await nextTick()`（滚动容器在 el-popover 的默认插槽里，
//      随 popover 一起渲染，nextTick 之后即可查到）。
//   ② 必须滚**内层滚动容器**（`.pop-model-scroll`）本身：平台分组标题是 `position: sticky`，
//      它是滚动容器的子节点，锚在容器内 —— 所以「scrollIntoView 作用在容器上、选择器取容器内项」
//      两条约束能同时满足。若直接对 active 项调 scrollIntoView，会连带滚动它所有的可滚动祖先
//      （含消息区），把用户正在看的对话也滚走。
//
// ★ 命中不到时不报错（选中项可能被折叠在某个平台分组里）—— 表现为"停在顶部"，
//   这是可接受的降级，不要因此去强行展开分组（会打乱用户的折叠意图）。
const modelScrollEl = ref<HTMLElement | null>(null);
const mobileModelScrollEl = ref<HTMLElement | null>(null);

function scrollActiveModelIntoView(mobile = false) {
  const box = mobile ? mobileModelScrollEl.value : modelScrollEl.value;
  if (!box) return;
  const active = box.querySelector<HTMLElement>('.pop-select-model.active');
  if (!active) return;
  // 直接算 scrollTop，不调用 scrollIntoView：
  //   · 只影响这一个容器，不会连带滚动页面/消息区；
  //   · 居中而非贴边，上下都能看到相邻项，用户能立刻判断"上下文在哪"。
  const target = active.offsetTop - (box.clientHeight - active.offsetHeight) / 2;
  box.scrollTop = Math.max(0, target);
}
const ctxPanelModelId = ref('');
const ctxPanelTop = ref(0);
const ctxPanelLeft = ref(0);
let ctxCloseTimer: ReturnType<typeof setTimeout> | undefined;

// 按 id 实时反查：updateModel 后 store 会重建 models 数组，持有旧对象引用会读不到新值
const ctxPanelModel = computed<Model | null>(() => {
  if (!ctxPanelModelId.value) return null;
  for (const g of modelGroups.value) {
    const m = g.models.find((x) => x.id === ctxPanelModelId.value);
    if (m) return m;
  }
  return null;
});

const CTX_PANEL_W = 244;
const CTX_PANEL_GAP = 10;

function openCtxPanel(m: Model, evt: MouseEvent) {
  cancelCloseCtxPanel();
  const el = evt.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  // 模型下拉贴右下角展开，优先往左弹；左边放不下再翻到右侧
  const left = r.left - CTX_PANEL_W - CTX_PANEL_GAP;
  ctxPanelLeft.value = left >= 8 ? left : Math.min(r.right + CTX_PANEL_GAP, window.innerWidth - CTX_PANEL_W - 8);
  ctxPanelTop.value = Math.max(8, Math.min(r.top - 6, window.innerHeight - 210));
  ctxPanelModelId.value = m.id;
}
function scheduleCloseCtxPanel() {
  if (ctxCloseTimer) clearTimeout(ctxCloseTimer);
  // 延迟关闭：留出指针从模型项移入浮层的时间
  ctxCloseTimer = setTimeout(() => { ctxPanelModelId.value = ''; }, 150);
}
function cancelCloseCtxPanel() {
  if (ctxCloseTimer) { clearTimeout(ctxCloseTimer); ctxCloseTimer = undefined; }
}
function closeCtxPanelNow() {
  cancelCloseCtxPanel();
  ctxPanelModelId.value = '';
}
async function onCtxWindowChange(tokens: number) {
  const m = ctxPanelModel.value;
  if (!m) return;
  try {
    await platformStore.updateModel(m.id, { contextWindow: tokens });
  } catch (err: any) {
    ElMessage.error(err?.message || '上下文窗口保存失败');
  }
}
// 下拉收起时一并收掉上下文窗口浮层、清掉搜索词（下次打开是干净列表）
// ★ 两个开关都要收尾（移动端与桌面端各自的弹层），漏一个会留下"幽灵弹层"没被清理
watch([modelPopOpen, mobileModelPopOpen], ([desktopOpen, mobileOpen]) => {
  if (!desktopOpen && !mobileOpen) { closeCtxPanelNow(); modelSearch.value = ''; modelEffortOpen.value = false; return; }
  // ★ 展开时兜底加载（2026-10-16，与 onAgentDropdownVisible 完全同口径）：
  //   冷启动那轮预热若没落地（后端未就绪 / 授权码未就绪 / 重试预算耗尽），共享缓存为空 →
  //   下拉只剩一个「显示全部模型」的空壳。用户能展开下拉时后端必然已就绪，这里补一次即可，
  //   不必再让他进「模型平台」页逛一圈。ensure* 幂等（空才拉 + 进行中复用），不会重复打接口。
  void platformStore.ensurePlatforms();
  void platformStore.ensureModels();
  // ★ 候选池全量清单独立预热：上面两条只管共享缓存，被单平台覆盖过的缓存救不回
  //   另一个平台的条目；ensureModels 每次展开都重新向后端取（并发去重），不永久缓存。
  void modelPoolStore.ensureModels();
  // 生效池（含平台名/可见模型集合）同理：每次展开都强制重拉，避免停在旧快照。
  if (poolAgentId.value) void loadPoolForAgent(poolAgentId.value, true);
  // 打开 → 定位到当前选中的模型。
  // ★ 必须 nextTick + 两帧 rAF：popover 内容是 Teleport 到 body 的、打开瞬间才挂载，
  //   nextTick 后 DOM 在，但布局（含 sticky 分组标题占位）要等一帧才稳定 ——
  //   直接在 nextTick 里读 offsetTop 会拿到尚未布局的值（表现为滚到错的位置或不动）。
  void nextTick().then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (desktopOpen) scrollActiveModelIntoView(false);
    if (mobileOpen) scrollActiveModelIntoView(true);
  })));
});

// 浮层 Teleport 到 body，落在模型下拉的 popper 之外 —— el-popover 的「外部点击」判定
// 会把面板内的点击当成外部而收掉整个下拉。在 window 捕获阶段挡下（早于 document 层判定），
// 只阻止传播不影响默认行为，面板里的输入框仍可正常聚焦。
const ctxPanelEl = ref<HTMLElement | null>(null);
function onCtxPanelMousedownCapture(ev: MouseEvent) {
  const el = ctxPanelEl.value;
  if (!el) return;
  const t = ev.target as Node | null;
  if (t && (t === el || el.contains(t))) ev.stopPropagation();
}
watch(
  () => !!ctxPanelModel.value,
  (open) => {
    if (open) window.addEventListener('mousedown', onCtxPanelMousedownCapture, true);
    else window.removeEventListener('mousedown', onCtxPanelMousedownCapture, true);
  },
);
onBeforeUnmount(() => {
  window.removeEventListener('mousedown', onCtxPanelMousedownCapture, true);
  cancelCloseCtxPanel();
});

// ===== D2 `/` 命令菜单 =====
type SlashMode = 'command' | 'agent' | 'model';

const slashMenuOpen = ref(false);
const slashMode = ref<SlashMode>('command');
const slashQuery = ref('');
const slashIndex = ref(0);

/**
 * 命令清单**不再写死在本文件**（2026-10-16 命令中枢）：内置命令与插件贡献的命令
 * 都来自命令总线 `useCommandsStore().globalCommands`（`contributes.commands`）。
 *
 * ★ 本文件只负责"渲染 + 分发"：
 *   · 图标是 UI 关注点，留在这里按命令名映射（新命令没配图标时给中性图标，而不是渲染不出来）；
 *   · 过滤口径交给总线（名称 / 别名 / 说明），这里不再另写一份 includes。
 */
const COMMAND_ICONS: Record<string, Component> = {
  agent: User, model: Cpu, skill: Files, dir: FolderOpened, new: Plus,
};

/** 菜单项 = 命令总线给出的 CommandDef + 本地图标 */
function toMenuItem(c: CommandDef): { cmd: string; hint: string; icon: Component } {
  return { cmd: slashOf(c), hint: c.desc, icon: COMMAND_ICONS[c.name] || Operation };
}
function toMenuItems(defs: CommandDef[]) {
  return defs.map(toMenuItem);
}

/** 面板一打开/一输入就要显示的那批命令（搜索口径归总线：名称 / 别名 / 说明） */
const slashHits = computed<CommandDef[]>(() => {
  const q = slashQuery.value.trim();
  return q ? commandsStore.search(q) : commandsStore.globalCommands;
});

/** 扁平项列表：**键盘导航的索引基准**，顺序与下面渲染出来的分组顺序逐项一致 */
const filteredCommands = computed(() => toMenuItems(slashHits.value));

/** 渲染行：分组头 + 命令项 */
type SlashRow = { kind: 'group'; label: string } | { kind: 'item'; index: number; item: ReturnType<typeof toMenuItem> };

/**
 * 按分组组织的渲染行（方案 §4.3.1：面板按流程分组）。
 *
 * ★ 分组头**不占** `slashIndex`（上下键只在真实命令之间走）—— 否则"按了三次下键停在标题上"
 *   会让人以为键盘坏了。所以这里显式算 index，而不是靠模板里的 $index。
 */
const slashRows = computed<SlashRow[]>(() => {
  const rows: SlashRow[] = [];
  let index = 0;
  for (const g of groupCommands(slashHits.value)) {
    rows.push({ kind: 'group', label: g.group });
    for (const c of g.commands) rows.push({ kind: 'item', index: index++, item: toMenuItem(c) });
  }
  return rows;
});

const flatModels = computed<Array<{ id: string; name: string }>>(() => {
  const arr: Array<{ id: string; name: string }> = [];
  for (const g of dropdownModelGroups.value) {
    for (const m of g.models) arr.push({ id: m.id, name: m.alias || m.modelId });
  }
  return arr;
});

// 某个 platform 分组在扁平模型列表中的起始下标，用于高亮对应项
// ★ 缓存随数据源失效：池/全量切换（或搜索过滤）后分组集合变了，旧 offset 全部作废
const modelGroupOffset = new Map<string, number>();
watch(dropdownModelGroups, () => { modelGroupOffset.clear(); });
function flatModelOffset(g: { platformId: string }) {
  if (!modelGroupOffset.has(g.platformId)) {
    let acc = 0;
    for (const gg of dropdownModelGroups.value) {
      if (gg.platformId === g.platformId) { modelGroupOffset.set(g.platformId, acc); break; }
      acc += gg.models.length;
    }
  }
  return modelGroupOffset.get(g.platformId) || 0;
}

function slashListLength(): number {
  if (slashMode.value === 'agent') return agentStore.chatAgents.length;
  if (slashMode.value === 'model') return flatModels.value.length;
  return filteredCommands.value.length;
}

function enterSlashCommand(cmd: string) {
  // ★ 按命令的 `run`（动作 id）分发，而不是按 '/xxx' 字符串 ——
  //   字符串分发会把"命令叫什么"和"点了做什么"焊死在一起（改名即失效）。
  const def = commandsStore.globalCommands.find((c) => c.name === cmd.replace(/^\//, ''));
  runCommandDef(def);
}

/**
 * 执行一条命令（**唯一分发点**：菜单点击、回车提交、`;` 串联都走这里）。
 * ★ 命令总线只报"要执行哪一条"，真正的动作在这里 —— 总线不认识任何弹窗。
 */
function runCommandDef(def: CommandDef | undefined | null, parsed?: ParsedCommand) {
  if (!def) return;
  if (def.run === 'help') { showCommandHelp(parsed?.args?.[0] || ''); return; }
  // ★ 工具型命令（kind='tool'，如安全模式的 /portscan）：先确认再执行，结果以"运行卡"呈现
  if (def.kind === 'tool') { void runToolCommand(def, parsed); return; }
  if (def.run === 'agent') {
    ElMessage.info('主智能体跟随当前模式自动选择，不再手动切换');
    return;
  }
  if (def.run === 'model') { slashMode.value = 'model'; slashIndex.value = 0; slashMenuOpen.value = true; return; }
  slashMenuOpen.value = false;
  input.value = '';
  if (def.run === 'skill') showSkills.value = true;
  else if (def.run === 'dir') showWorkspaceDir.value = true;
  else if (def.run === 'new') startNewChat();
  // ★ 不静默吞掉：插件以后可以贡献命令，但执行器得有人接。
  //   真走到这里时必须说出来，而不是点了没反应。
  else ElMessage.info(`「${def.name}」已登记到命令中枢，但当前还没有它的执行通道。`);
}

/** 结果/帮助文本共用的等宽块样式（MessageBox 是 teleport 到 body 的，scoped 样式够不到，只能内联） */
const CMD_PRE_STYLE = 'max-height:420px;overflow:auto;white-space:pre-wrap;word-break:break-word;'
  + 'font-size:12px;line-height:1.7;margin:0;font-family:inherit';

/**
 * 工具型命令的执行：**二次确认 → 走命令总线 → 结果以"运行卡"呈现**。
 *
 * ★ 为什么危险级要先确认：服务端对 lab 类工具要求 `confirmed: true`（不传就只回一句
 *   "必须为 true 才真正部署"），`attack_sim` 更是 `HUMAN_ONLY_TOOLS` —— 这里与安全控制台
 *   点「▶ 执行」时的行为保持一致（同样弹确认）。
 * ★ 权限判断**不在这里**：服务端的 `withGuard` 是唯一判定处（授权范围 / 风险级 / 交战模式 /
 *   危险黑名单），前端再判一遍必然与它漂移。
 */
async function runToolCommand(def: CommandDef, parsed?: ParsedCommand) {
  const p: ParsedCommand = parsed || { raw: slashOf(def), name: def.name, args: [], flags: {} };
  // ★ `confirm` 来自声明（与工具 schema 是否要求 confirmed 同源），danger I/S 再兜一层
  if (def.confirm || def.danger === 'I' || def.danger === 'S') {
    try {
      await ElMessageBox.confirm(
        `确认执行 <b>${escapeHtml(def.name)}</b>？<br>${escapeHtml(def.desc)}`
        + '<br><br><span style="color:#e6a23c">该类动作只应在**已授权目标或隔离靶场**上使用，执行全程留痕审计。</span>',
        '高风险命令',
        { dangerouslyUseHTMLString: true, confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning' },
      );
    } catch { return; }   // 取消：什么都不做（不是失败）
    p.flags = { ...p.flags, confirmed: true };
  }
  const tip = ElMessage({ message: `正在执行 ${slashOf(def)}…`, duration: 0 });
  try {
    const r = await commandsStore.runTool(def, p);
    tip.close();
    void ElMessageBox.alert(
      `<pre style="${CMD_PRE_STYLE}">${escapeHtml(r.text)}</pre>`,
      `${slashOf(def)} ${r.ok ? '执行结果' : '执行失败'}`,
      { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' },
    );
  } catch (e: any) {
    tip.close();
    ElMessage.error(`执行失败：${e?.message || e}`);
  }
}

/** 转义 HTML（帮助文本进 MessageBox 的 HTML 分支，必须自己转义 —— 命令名可能带 <>） */
function escapeHtml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * `/help`：帮助文本**由 CommandDef 自动生成**（`formatHelp` / `formatCommandHelp`）。
 * 手写的帮助清单会随命令增长而漂移，而"帮助里没有这条命令"会让用户以为它不存在。
 */
function showCommandHelp(name = '') {
  const all = commandsStore.globalCommands;
  const preStyle = CMD_PRE_STYLE;
  if (name) {
    const def = findCommand(all, name);
    if (!def) { ElMessage.warning(`没有 /${name} 这条命令（/help 看全部）`); return; }
    void ElMessageBox.alert(`<pre style="${preStyle}">${escapeHtml(formatCommandHelp(def))}</pre>`,
      `命令 ${slashOf(def)}`, { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' });
    return;
  }
  void ElMessageBox.alert(`<pre style="${preStyle}">${escapeHtml(formatHelp(all))}</pre>`,
    '可用命令', { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' });
}

// ===== 命令历史（↑↓，localStorage 持久化；与方案的 "↑↓ 翻历史" 对齐）=====
const CMD_HISTORY_KEY = 'yz_cmd_history';
function readCmdHistory(): string[] {
  try {
    const raw = localStorage.getItem(CMD_HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch { return []; }   // 隐私模式 / 坏数据：当没有历史，不阻断输入
}
const cmdHistory = ref<string[]>(readCmdHistory());
/** 历史游标：-1 = 当前不在翻历史（正在写新内容） */
const historyCursor = ref(-1);

function rememberCommand(line: string) {
  cmdHistory.value = pushHistory(cmdHistory.value, line);
  historyCursor.value = -1;
  try { localStorage.setItem(CMD_HISTORY_KEY, JSON.stringify(cmdHistory.value)); } catch { /* 忽略 */ }
}

/** ↑：往前翻（越翻越旧）；没有历史时什么都不做 */
function historyPrev() {
  if (!cmdHistory.value.length) return;
  historyCursor.value = Math.min(historyCursor.value + 1, cmdHistory.value.length - 1);
  input.value = cmdHistory.value[historyCursor.value];
}

/** ↓：往回翻；翻到最新之后再按一次回到空输入 */
function historyNext() {
  if (historyCursor.value < 0) return;
  historyCursor.value -= 1;
  input.value = historyCursor.value < 0 ? '' : cmdHistory.value[historyCursor.value];
}

// ===== 输入框「下一步建议」ghost（2026-10-31）=====
// 会话空闲且输入为空时由后端预测用户下一句，显示为输入框内的灰字；
// Tab 整句填入（再 Enter 走原发送路径），Esc 忽略，手动输入即隐藏。
// 成本：服务端按最后一条消息指纹缓存 5 分钟；前端只在「切会话 / 流式结束 / 消息变化」时预取。
const nextSuggestion = ref('');
/** 建议对应的会话 id：异步回来时若已切走就不展示（防串会话） */
const suggestionConvId = ref('');
/** 请求序号：只接受最新一次请求的结果（旧请求后到不覆盖） */
let suggestSeq = 0;
let suggestTimer: ReturnType<typeof setTimeout> | null = null;

const ghostVisible = computed(() => (
  !isMobileShell.value
  && !currentConvArchived.value
  && !store.streaming
  && !input.value.trim()
  && !!nextSuggestion.value
  && suggestionConvId.value === store.currentConvId
));

function clearSuggestion() {
  nextSuggestion.value = '';
  suggestionConvId.value = '';
}

async function prefetchSuggestion() {
  const cid = store.currentConvId;
  // 关闭开关 / 无会话 / 归档 / 正在执行 / 用户已有输入或会话无消息 → 不请求
  if (settingsStore2.settings.nextStepSuggest === false) return;
  // 网页会话按问题计次，建议预取会额外发一次模型请求；专用连接器任务必须禁用。
  if (isWebConnectorAgent.value) return;
  if (!cid || currentConvArchived.value || store.streaming) return;
  if (input.value.trim() || !messageRounds.value.length) return;

  const seq = ++suggestSeq;
  const model = platformStore.models.find((m) => m.id === selectedModelId.value);
  try {
    const r = await api.post<{ suggestion: string | null }>(`/conversations/${cid}/suggest-next`, {
      platformId: model?.platformId,
      modelId: model?.id,
    });
    if (seq !== suggestSeq) return;
    if (store.currentConvId !== cid || store.streaming || input.value.trim()) return;
    const text = String((r as any)?.data?.suggestion || '');
    if (!text) return;
    nextSuggestion.value = text;
    suggestionConvId.value = cid;
  } catch {
    // 建议是锦上添花：网络/模型失败一律静默，不影响输入框
  }
}

/** 去抖预取：切会话时消息是异步加载的，等一拍再请求才能拿到素材 */
function schedulePrefetch(delay = 350) {
  if (suggestTimer) clearTimeout(suggestTimer);
  suggestTimer = setTimeout(() => { suggestTimer = null; void prefetchSuggestion(); }, delay);
}

/** Tab / 点击：整句填入输入框并聚焦到末尾（不直接发送，回车仍走原发送路径） */
async function acceptSuggestion() {
  if (!nextSuggestion.value) return;
  const text = nextSuggestion.value;
  clearSuggestion();
  input.value = text;
  await nextTick();
  const el = inputRef.value?.textarea as HTMLTextAreaElement | undefined;
  el?.focus();
  el?.setSelectionRange(input.value.length, input.value.length);
}

// 触发面：切会话（消息加载完成）/ 流式结束 / 消息数变化 → 去抖后预取
watch(
  () => [store.currentConvId, store.streaming, messageRounds.value.length] as const,
  (nv, ov) => {
    if (nv[0] !== ov?.[0]) clearSuggestion();
    schedulePrefetch();
  },
);
// 用户开始打字 → 旧建议立刻让位；清空且仍聚焦时再补一次
watch(input, (v) => {
  if (v.trim()) { clearSuggestion(); return; }
  if (inputFocused.value) schedulePrefetch(600);
});
onBeforeUnmount(() => { if (suggestTimer) clearTimeout(suggestTimer); });

/**
 * Tab 补全命令名。
 * ★ 只在**唯一候选**时补：多个候选时 Tab 补哪一个是猜的，猜错比不补更烦人。
 */
function onTab(e: KeyboardEvent) {
  // ① 下一步建议优先：输入框为空且显示 ghost → 整句填入（用户紧接着 Enter 发送）
  if (ghostVisible.value) {
    e.preventDefault();
    void acceptSuggestion();
    return;
  }
  if (e.isComposing || slashMode.value !== 'command') return;
  const q = slashQuery.value.trim();
  if (!q) return;
  const cands = commandsStore.globalCommands.filter((c) => isPrefixOf(c, q));
  if (cands.length !== 1) return;
  e.preventDefault();
  input.value = `${slashOf(cands[0])} `;
  slashMenuOpen.value = false;
}

/**
 * 输入框里是一整条命令（`/xxx …`，可能含 `;` 串联）⇒ 按命令跑，**绝不发给模型**。
 * ★ 为什么必须拦在这里：`watch(input)` 只认 `/单词` 这种形态来开菜单，
 *   `/help agent`、`/a; /b` 这类带空格/分号的行不会开菜单，回车就会走到 `send()` ——
 *   一条命令被当成聊天内容发给模型，用户与模型都会一头雾水。
 * @returns 是否已按命令处理（true ⇒ 调用方不要再 send）
 */
/**
 * 整行 `@名字` = **剧本召唤**：把剧本展开成命令行填进输入框（不直接跑）。
 * ★ 为什么是"填进去"而不是"直接跑"：聊天框这边没有"当前目标"这个概念，
 *   剧本里 `${target}` 这类占位符得由人来填；摊在输入框里让人看见并改完再回车，
 *   比让它在后台拿空目标扫一遍诚实得多。
 * @returns 是否命中剧本（true ⇒ 调用方不要再 send）
 */
function summonPlaybook(): boolean {
  const hit = planPlaybookSummon(input.value, commandsStore.playbooks);
  if (!hit) return false;
  input.value = hit.steps.join('; ');
  const rest = hit.steps.filter((s) => /\$\{\w+\}/.test(s)).length;
  ElMessage.info(rest
    ? `已展开剧本「${hit.playbook.name}」：把 ${'${target}'} 换成实际目标后回车执行`
    : `已展开剧本「${hit.playbook.name}」，回车执行`);
  return true;
}

function runCommandInput(): boolean {
  const line = input.value.trim();
  const plan = planCommandInput(line, commandsStore.globalCommands);
  // 不是命令 ⇒ 交给 send()（普通聊天）
  if (plan.length === 1 && plan[0].kind === 'chat') return false;
  input.value = '';
  slashMenuOpen.value = false;
  rememberCommand(line);
  for (const step of plan) {
    if (step.kind === 'unknown') { ElMessage.warning(`没有 /${step.name} 这条命令（/help 看全部）`); continue; }
    if (step.kind === 'interactive') {
      // 单条（如 `/agent ` 带空格手敲的）照常打开子菜单；串联里才拒绝
      if (plan.length === 1) { runCommandDef(step.def); continue; }
      ElMessage.info(`「${step.def.name}」需要交互选择，不能放进 ; 串联里`);
      continue;
    }
    // 防御：chat 只可能**单独**出现（上面那条 return 已拦），串联里不会有
    if (step.kind !== 'run') continue;
    runCommandDef(step.def, step.parsed);
  }
  return true;
}

function pickSlashAgent(_ag: { id: string }) {
  slashMenuOpen.value = false;
  ElMessage.info('主智能体跟随当前模式自动选择，不再手动切换');
}

function pickSlashModel(m: { id: string }) {
  onModelChange(m.id);
  slashMenuOpen.value = false;
  input.value = '';
}

function executeSlashActive() {
  if (slashMode.value === 'agent') {
    const ag = agentStore.chatAgents[slashIndex.value];
    if (ag) pickSlashAgent(ag);
  } else if (slashMode.value === 'model') {
    const m = flatModels.value[slashIndex.value];
    if (m) pickSlashModel(m);
  } else {
    const c = filteredCommands.value[slashIndex.value];
    if (c) enterSlashCommand(c.cmd);
  }
}

// ===== D3 `@` 文件引用 =====
const atMenuOpen = ref(false);
const atQuery = ref('');
const atIndex = ref(0);

/** 工作区目录集合（从文件索引的路径推导：目录不进索引，但父目录可以枚举出来） */
const workspaceFolders = computed(() => {
  const map = new Map<string, { name: string; path: string }>();
  for (const f of workspaceFiles.value) {
    const parts = (f.path || '').split(/[\\/]/);
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!dir || map.has(dir)) continue;
      map.set(dir, { name: parts[i - 1], path: dir });
    }
  }
  return [...map.values()];
});

/** @ 浮层候选：目录在前（@folder 引用），文件在后，符号殿后（@symbol 引用，P2-1） */
const atFileList = computed(() => {
  const q = atQuery.value.toLowerCase();
  const folders = workspaceFolders.value
    .filter((d) => !q || d.name.toLowerCase().includes(q) || d.path.toLowerCase().includes(q))
    .slice(0, 6)
    .map((d) => ({ name: `${d.name}/`, path: d.path, size: 0, isDir: true, isFolder: true }));
  const files = (q ? workspaceFiles.value.filter((f) => f.name.toLowerCase().includes(q)) : workspaceFiles.value)
    .slice(0, q ? 14 : 20)
    .map((f) => ({ ...f, isFolder: false }));
  const symbols = atSymbols.value
    .filter((d) => !q || d.name.toLowerCase().includes(q))
    .slice(0, 6)
    .map((d) => ({ name: d.name, path: d.path, size: 0, isDir: false, isFolder: false, isSymbol: true as const, line: d.line, kind: d.kind, signature: d.signature }));
  return [...folders, ...files, ...symbols].slice(0, 22);
});

// ===== @ 符号候选（P2-1）：对匹配到的代码文件懒取符号表，双缓存（前端 Map + 服务端 mtime）=====
interface AtSymbol { name: string; line: number; kind: string; signature: string; path: string }
const atSymbols = ref<AtSymbol[]>([]);
const symbolCacheByPath = new Map<string, Array<{ name: string; line: number; kind: string; signature: string }>>();
const SYMBOL_CODE_EXTS = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue']);
let symbolFetchSeq = 0;

watch([atMenuOpen, atQuery], async ([open, q]) => {
  if (!open) return;
  const query = q.trim().toLowerCase();
  if (query.length < 2) { atSymbols.value = []; return; }
  // 匹配到的代码文件里取前 3 个，拉符号表（缓存命中零请求）
  const codeFiles = workspaceFiles.value
    .filter((f) => !f.isDir && SYMBOL_CODE_EXTS.has((f.name.split('.').pop() || '').toLowerCase()))
    .filter((f) => f.name.toLowerCase().includes(query) || query.length >= 3)
    .slice(0, 3);
  const seq = ++symbolFetchSeq;
  const results: AtSymbol[] = [];
  await Promise.all(codeFiles.map(async (f) => {
    let decls = symbolCacheByPath.get(f.path);
    if (!decls) {
      try {
        const r = await api.get<{ decls: Array<{ name: string; line: number; kind: string; signature: string }> }>(
          `/workspace/symbols?path=${encodeURIComponent(f.path)}`,
        );
        if (!('error' in r)) {
          decls = r.data.decls || [];
          symbolCacheByPath.set(f.path, decls);
        }
      } catch { return; }
    }
    for (const d of decls || []) {
      if (d.name.toLowerCase().includes(query)) results.push({ ...d, path: f.path } as AtSymbol);
    }
  }));
  if (seq === symbolFetchSeq) atSymbols.value = results;
});

/** 选中符号：以内联 token 注入输入框（模型可读「name · 路径:行号」直达位置） */
function pickAtSymbol(d: AtSymbol) {
  const rel = d.path.replace(/^[A-Za-z]:[\\/]/, '');
  input.value = input.value.replace(/@([^\s@]*)$/, '').trimEnd() + ` [符号 ${d.name} · ${rel}:${d.line}] `;
  atMenuOpen.value = false;
}

const selectedWorkFiles = computed(() => {
  const folderPaths = new Set(workspaceFolders.value.map((d) => d.path));
  // 一次性引用 + 固定引用合起来显示；固定项在 chip 上带 📌 标记
  const pinned = pinnedFilePaths.value;
  return [...new Set([...selectedFilePaths.value, ...pinned])]
    .map((p) => {
      const f = workspaceFiles.value.find((w) => w.path === p);
      const isPinned = pinned.has(p);
      if (f) return { name: f.name, path: f.path, size: f.size, isDir: false, isFolder: false, pinned: isPinned };
      // 目录引用：不在文件索引里，按路径归属识别
      if (folderPaths.has(p)) return { name: `${(p.split(/[\\/]/).pop() || p)}/`, path: p, size: 0, isDir: true, isFolder: true, pinned: isPinned };
      // ★ 不在索引里的真实文件（交付物 / 上传件，经预览面板「引用」加进来的）：
      //   仍然显示成 chip —— 发送侧按路径兜底注入，这里不显示会让人以为按钮没生效。
      const base = p.split(/[\\/]/).pop() || p;
      return { name: base, path: p, size: 0, isDir: false, isFolder: false, pinned: isPinned };
    })
    .filter((f): f is { name: string; path: string; size: number; isDir: boolean; isFolder: boolean; pinned: boolean } => !!f);
});

/** 引用 chip 右键菜单（2026-10-28）：固定/取消固定 · 打开 · 删除。
 *  ★ 不再用"点小箭头弹 dropdown"——用户明确要右键；文件/网页/消息三处同一套。 */
type RefMenuTarget = {
  kind: 'file' | 'url' | 'quote';
  key: string;
  name: string;
  path?: string;
  url?: string;
  pinned: boolean;
};
const REF_MENU_W = 172;
const REF_MENU_H = 124;
const refMenu = reactive<RefMenuTarget & { visible: boolean; x: number; y: number }>({
  visible: false, x: 0, y: 0, kind: 'file', key: '', name: '', pinned: false,
});

function openRefMenu(e: MouseEvent, t: RefMenuTarget) {
  Object.assign(refMenu, t, {
    x: Math.min(e.clientX, window.innerWidth - REF_MENU_W - 8),
    y: Math.min(e.clientY, window.innerHeight - REF_MENU_H - 8),
    visible: true,
  });
  // ★ 延后一帧再挂关闭监听：当前这次 contextmenu 还在冒泡，立刻挂会被自己关掉
  setTimeout(() => {
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('contextmenu', closeRefMenu);
  }, 0);
}
/** ★ 点菜单内部不算"点外面"：早先 mousedown 就关菜单，按钮的 click 根本收不到 →
 *  表现为"右键菜单里的项点了没反应"（打开页面 / 固定 / 删除全中）。 */
function onDocMouseDown(e: MouseEvent) {
  const el = e.target as HTMLElement | null;
  if (el && el.closest('.ref-menu')) return;
  closeRefMenu();
}
function closeRefMenu() {
  refMenu.visible = false;
  document.removeEventListener('mousedown', onDocMouseDown);
  document.removeEventListener('contextmenu', closeRefMenu);
}
function onRefMenuCommand(cmd: string) {
  const t = { ...refMenu };
  closeRefMenu();
  if (cmd === 'pin') {
    if (t.kind === 'file') toggleFilePin(t.key);
    else if (t.kind === 'url') toggleUrlPin(t.key);
    else toggleQuotePin(t.key);
    return;
  }
  if (cmd === 'remove') {
    if (t.kind === 'file') removeFileRef(t.key);
    else if (t.kind === 'url') removeQuotedUrl(t.key);
    else removeQuotedMessage(t.key);
    return;
  }
  if (cmd === 'open') {
    if (t.kind === 'url' && t.url) {
      // ★ 站内浏览器**并真导航过去**（只 openTab 只会挂一个空白浏览器壳）。
      //   没有内置浏览器（Web/移动端）才回落系统浏览器。
      void store.openBrowserUrl(t.url, t.name).then((ok) => {
        if (!ok) window.open(t.url as string, '_blank', 'noopener,noreferrer');
      });
    } else if (t.kind === 'file' && t.path) {
      previewFile({ name: t.name, path: t.path, isDir: false });
    }
  }
}

/** 删除引用：一次性与固定一起撤（只撤一个会出现"删了还在"的迷惑） */
function removeFileRef(path: string) {
  const s = new Set(selectedFilePaths.value); s.delete(path); selectedFilePaths.value = s;
  const p = new Set(pinnedFilePaths.value); p.delete(path); pinnedFilePaths.value = p;
}

/** 引用图标：目录 FolderOpened / 符号按 kind 着色 / 文件按扩展名 */
function refIconMeta(f: { name: string; isFolder?: boolean; isSymbol?: boolean; kind?: string }) {
  if (f.isFolder) return { icon: FolderOpened as Component, color: '#0ea5e9' };
  if (f.isSymbol) {
    const color = f.kind === 'function' ? '#22a06b' : (f.kind === 'class' || f.kind === 'interface') ? '#8b5cf6' : '#f59e0b';
    return { icon: Operation as Component, color };
  }
  return fileTypeMeta(f.name);
}

function pickAtFile(f: { name: string; path: string; isSymbol?: boolean; line?: number; kind?: string; signature?: string }) {
  // 符号候选（P2-1）：内联注入，不进文件 chip
  if (f.isSymbol) {
    pickAtSymbol(f as AtSymbol);
    return;
  }
  toggleFileSelect(f.path);
  input.value = input.value.replace(/@([^\s@]*)$/, '').trimEnd();
  atMenuOpen.value = false;
}

// ===== 键盘 / 触发 =====
// 发送动作收口：slash / @ / 剧本召唤 / 命令行 / send 的原有顺序 —— onEnter 与 onCtrlEnter
// 两种模式共用同一条链路，只做"哪个键触发"的区分，动作语义零漂移。
function handleSendIntent() {
  if (computerControlPaused.value) {
    ElMessage.warning('AI 已暂停，请先在电脑操作面板交还控制');
    return;
  }
  if (slashMenuOpen.value) { executeSlashActive(); return; }
  if (atMenuOpen.value) {
    const f = atFileList.value[atIndex.value];
    if (f) pickAtFile(f);
    return;
  }
  // ★ 一整行剧本召唤（`@信息收集`）：把展开后的命令**填进输入框**，用户改完占位符再回车。
  //   （`@` 在句子中间仍是文件引用，两者靠"是不是独立一行"区分，见 planPlaybookSummon）
  if (summonPlaybook()) return;
  // ★ 一整条命令（`/help agent`、`/a; /b` 这类带空格/分号的行不会开菜单）⇒ 按命令跑。
  //   不拦的话它会走到下面的 send()，被当成聊天内容发给模型 —— 用户与模型都会一头雾水。
  if (runCommandInput()) return;
  // 任务运行中不再拦：send() 内部会判断——本会话在跑就入队到输入框上方，
  // 切到别的会话则正常发送（此前这里直接 return，是「跑着就发不出消息」的根因）。
  send();
}

/** 无修饰 Enter（`enter.exact` 绑定）：'enter' 模式的发送键；'ctrlEnter' 模式下放行换行 */
function onEnter(e: KeyboardEvent) {
  // 中文输入法组合态（isComposing / keyCode 229）：回车是「确认候选词」，不是发送。
  // 若不拦截，用户用 Enter 选词时会误触发发送，表现为「问一条自动再发一条」。
  if (e.isComposing || e.keyCode === 229) return;
  // ★ ctrlEnter 模式：Enter 是换行 —— 不 preventDefault，走 textarea 默认行为
  if (sendKeyMode.value === 'ctrlEnter') return;
  e.preventDefault();
  handleSendIntent();
}

/** Ctrl+Enter（`enter.ctrl` 绑定）：'ctrlEnter' 模式的发送键。
 *  'enter' 模式保持历史行为（此前 .enter.exact 不匹配 → 无动作），不发送也不换行。 */
function onCtrlEnter(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  if (sendKeyMode.value !== 'ctrlEnter') return;
  e.preventDefault();
  handleSendIntent();
}

function onKeyUp(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (slashMenuOpen.value || atMenuOpen.value) { e.preventDefault(); moveIndex(-1); return; }
  // 菜单没开：↑ 翻命令历史（游标只在历史里走，不影响正常输入）
  if (e.key === 'ArrowUp') { e.preventDefault(); historyPrev(); }
}
function onKeyDown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (slashMenuOpen.value || atMenuOpen.value) { e.preventDefault(); moveIndex(1); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); historyNext(); }
}
function onEsc() { slashMenuOpen.value = false; atMenuOpen.value = false; clearSuggestion(); }

function moveIndex(delta: number) {
  if (slashMenuOpen.value) {
    const len = slashListLength();
    if (len > 0) slashIndex.value = (slashIndex.value + delta + len) % len;
  } else if (atMenuOpen.value) {
    const len = atFileList.value.length;
    if (len > 0) atIndex.value = (atIndex.value + delta + len) % len;
  }
}

watch(input, (val) => {
  const s = val.match(/^\/(\w*)$/);
  if (s) {
    slashMode.value = 'command';
    slashQuery.value = s[1];
    slashIndex.value = 0;
    slashMenuOpen.value = true;
    atMenuOpen.value = false;
  } else {
    slashMenuOpen.value = false;
  }
  const a = val.match(/@([^\s@]*)$/);
  if (a) {
    atQuery.value = a[1];
    atIndex.value = 0;
    atMenuOpen.value = true;
  } else {
    atMenuOpen.value = false;
  }
});

// ===== 文件类型 → 图标 + 着色（沿用右侧面板 tab 配色体系） =====
const FILE_TYPE_META: Record<string, { icon: Component; color: string }> = {
  image: { icon: Picture, color: '#22c55e' },
  code: { icon: Document, color: '#3b82f6' },
  data: { icon: Tickets, color: '#10b981' },
  doc: { icon: Memo, color: '#f59e0b' },
  archive: { icon: Box, color: '#8b5cf6' },
  video: { icon: VideoCamera, color: '#ef4444' },
  audio: { icon: Headset, color: '#ec4899' },
  other: { icon: Files, color: '#94a3b8' },
};

const EXT_GROUP: Record<string, string> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', ico: 'image',
  js: 'code', ts: 'code', jsx: 'code', tsx: 'code', vue: 'code', py: 'code', java: 'code', go: 'code', rs: 'code',
  c: 'code', cpp: 'code', h: 'code', html: 'code', css: 'code', scss: 'code', less: 'code', json: 'code',
  xml: 'code', yaml: 'code', yml: 'code', sh: 'code', sql: 'code', php: 'code', rb: 'code', kt: 'code', swift: 'code',
  csv: 'data', xlsx: 'data', xls: 'data',
  md: 'doc', txt: 'doc', pdf: 'doc', doc: 'doc', docx: 'doc', ppt: 'doc', pptx: 'doc', rtf: 'doc', log: 'doc',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive', bz2: 'archive',
  mp4: 'video', mov: 'video', avi: 'video', mkv: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio', ogg: 'audio', m4a: 'audio',
};

function fileTypeMeta(name: string) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return FILE_TYPE_META[EXT_GROUP[ext] || 'other'];
}

// ===== 剪贴板粘贴文件 / 图片：截图、从资源管理器复制的文件都会出现在 clipboardData.files 里。
// 有文件时拦截默认行为并走 addFiles（与拖拽/上传同一条路径）；纯文本粘贴不拦截，保持默认。
function onPaste(e: ClipboardEvent) {
  const files = e.clipboardData?.files;
  if (files && files.length) {
    e.preventDefault();
    addFiles(files);
  }
}

// ===== 从系统文件管理器拖入 → 加入上传列表（桌面前端，原生 drop 即可拿到 File，与上传按钮同条路径） =====
// 不依赖 electronAPI（File 对象 + FileReader 都能拿到内容 + 文件名）。
// web 端同样支持（只是拿不到绝对路径），所以不强求 isElectron。
const isLikelyFileDrag = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types || []).includes('Files');

const dragOver = ref(false);
let dragDepth = 0;

function onDragEnter(e: DragEvent) {
  if (!isLikelyFileDrag(e)) return;
  dragDepth += 1;
  dragOver.value = true;
}
function onDragOver(e: DragEvent) {
  if (!isLikelyFileDrag(e)) return;
  // dragover 持续触发，必须 preventDefault 才能在外部来源上 drop
  e.dataTransfer && (e.dataTransfer.dropEffect = 'copy');
}
function onDragLeave(e: DragEvent) {
  if (!isLikelyFileDrag(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragOver.value = false;
}
function onDrop(e: DragEvent) {
  const files = e.dataTransfer?.files;
  if (files && files.length) addFiles(files);
  dragDepth = 0;
  dragOver.value = false;
}

/** 供页面内工作台预填并发送结构化指令，复用同一套发送、上下文和工具链。 */
function fillInputForAi(text: string): void {
  input.value = text;
  void nextTick(() => inputRef.value?.focus?.());
}

async function fillAndSendForAi(text: string): Promise<void> {
  input.value = text;
  await nextTick();
  await send();
}

defineExpose({
  fillInput: fillInputForAi,
  fillAndSend: fillAndSendForAi,
});

// 兜底：拖出窗口 / 异常情况下未能正确配对 dragleave，重置遮罩
function onWindowDragEnd() {
  dragDepth = 0;
  dragOver.value = false;
}
onMounted(() => {
  window.addEventListener('dragend', onWindowDragEnd);
  window.addEventListener('drop', onWindowDragEnd);
  // 剪贴板 / OCR 交给 AI：监听事件 + 挂载时消费一次（请求可能先于输入区挂载到达）
  window.addEventListener('yz:clip-ai', consumeClipAiRequest);
  window.setTimeout(consumeClipAiRequest, 0);
  // ★ 常驻记录「最近一次 pointerdown 落在哪」——供失焦收起判定使用。
  //   必须常驻 + 捕获阶段：事件顺序是 pointerdown → blur，在 blur 里才注册监听会永远错过。
  document.addEventListener('pointerdown', onDocPointerdownTrack, true);
  // 全局截图热键：ipcRenderer.on 是按进程累加的监听器，组件重复挂载会导致一次热键
  // 触发 N 次；这里用 window 上的标记保证整个渲染进程只绑一次。
  if (canScreenshot) {
    const w = window as any;
    if (!w.__yzShotHotkeyBound) {
      w.__yzShotHotkeyBound = true;
      w.electronAPI.screenshot.onHotkey(() => { void startScreenshot(true); });
      // ★ P1 贴图（2026-12-14）：贴图窗右键「问 AI」把图带回会话 → 直接塞进输入框附件。
      if (typeof w.electronAPI.screenshot.onPinToChat === 'function') {
        w.electronAPI.screenshot.onPinToChat((info: any) => { attachPinnedImage(info?.dataUrl); });
      }
      void syncScreenshotHotkey();
      void syncPinHotkey();
    }
  }
  // AI 急停热键：主进程启动已按默认键注册（无真空期），这里只把用户改过的组合覆盖上去。
  // 与截图键同用「进程级只绑一次」标记模式；急停不可禁用，主进程对空值回退默认键。
  {
    const w = window as any;
    if (!w.__yzPanicHotkeySynced && (w.electronAPI as any)?.panicHotkey) {
      w.__yzPanicHotkeySynced = true;
      void syncPanicHotkey();
    }
  }
});

// 剪贴板 / 截图 OCR 交给 AI（2026-10-29）：App.vue 收到主进程请求后写 window.__yzClipAi
// 并派发 yz:clip-ai 事件；这里取走，填进输入框后走现有 send()。
// ★ 用 window 桥而不是跨文件 ref：这个巨型 SFC 在 HMR 下曾出现 ESM 绑定丢失
//   （ReferenceError: pendingClipAi is not defined → 整个输入区不渲染），window 桥不依赖模块绑定。
function consumeClipAiRequest() {
  const req = (window as any).__yzClipAi;
  if (!req || !req.prompt) return;
  (window as any).__yzClipAi = null;
  input.value = req.prompt;
  // autosend === false：只填进输入框（多选"发送到会话"走这条，用户可补充问题再发）
  if (req.autosend === false) { void nextTick(() => inputRef.value?.focus?.()); return; }
  void nextTick(() => send());
}

// 把本地保存的快捷键同步给主进程：主进程启动时只注册了内置默认值，用户改过的组合
// 必须在这里补注册。先读再比对，避免每次挂载都 unregister/register 造成抖动。
async function syncScreenshotHotkey() {
  try {
    const api = (window as any).electronAPI?.screenshot;
    if (!api) return;
    const wanted = String(useSettingsStore().settings.screenshotAccelerator ?? 'Control+Alt+A');
    const cur = await api.getAccelerator();
    if ((cur?.accelerator || '') === wanted) return;
    const r = await api.setAccelerator(wanted);
    if (r && r.ok === false && r.error) console.warn('[截图快捷键]', r.error);
  } catch {
    /* 热键同步失败不阻断界面 */
  }
}

/** ★ P1 贴图「问 AI」：把贴图窗带回的 dataUrl 作为附件塞进输入框，用户可直接追问。 */
function attachPinnedImage(dataUrl?: string) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
  try {
    const blob = dataUrlToBlob(dataUrl);
    const ts = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `贴图_${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}_${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.png`;
    addFiles([new File([blob], name, { type: 'image/png' })]);
    inputRef.value?.focus();
  } catch { /* 附件失败不打断，用户仍可手动粘贴 */ }
}

// ── 「摄像头拍一张」（Teamily 对标 P0-3）：抓一帧塞进附件，不做视频流。 ──
const cameraOpen = ref(false);
const cameraError = ref('');
const cameraVideoRef = ref<HTMLVideoElement | null>(null);
let cameraStream: MediaStream | null = null;

function stopCameraStream() {
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
    cameraStream = null;
  }
}

async function openCameraCapture() {
  cameraError.value = '';
  cameraOpen.value = true;
  await nextTick();
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) { cameraError.value = '当前环境不支持摄像头，可改用「上传文件」'; return; }
  try {
    // 前置优先（自拍/把手边实物给 AI 看一眼）；桌面多为后置或唯一摄像头，失败回落默认设备。
    let stream: MediaStream;
    try {
      stream = await md.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch {
      stream = await md.getUserMedia({ video: true, audio: false });
    }
    if (!cameraOpen.value) { stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } }); return; }
    cameraStream = stream;
    const video = cameraVideoRef.value;
    if (video) {
      video.srcObject = stream;
      try { await video.play(); } catch { /* autoplay 被拦：用户点拍照时仍可从 video 取帧 */ }
    }
  } catch (e: any) {
    const name = e?.name;
    cameraError.value = name === 'NotAllowedError' || name === 'SecurityError'
      ? '摄像头权限被拒绝，请在系统/浏览器设置中允许后重试'
      : name === 'NotFoundError' ? '未检测到摄像头设备'
        : `无法打开摄像头：${e?.message || String(e)}`;
  }
}

function captureCameraFrame() {
  const video = cameraVideoRef.value;
  if (!video || !video.videoWidth) { cameraError.value = '画面还没就绪，稍等再拍'; return; }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画布初始化失败');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    attachPinnedImage(dataUrl);
    closeCameraCapture();
    ElMessage.success('已把这一帧加到附件，可直接提问');
  } catch (e: any) {
    cameraError.value = `抓拍失败：${e?.message || String(e)}`;
  }
}

function closeCameraCapture() {
  stopCameraStream();
  cameraOpen.value = false;
  cameraError.value = '';
  if (cameraVideoRef.value) cameraVideoRef.value.srcObject = null;
}

// 组件卸载务必关摄像头，否则设备指示灯可能常亮。
onBeforeUnmount(() => { stopCameraStream(); });

/** 贴图热键 sync：与截图键同模式（先读再比对，避免每次挂载都重注册抖动）。 */
async function syncPinHotkey() {
  try {
    const api = (window as any).electronAPI?.screenshot;
    if (!api || typeof api.getPinAccelerator !== 'function') return;
    const wanted = String(useSettingsStore().settings.screenshotPinAccelerator ?? 'Control+Alt+2');
    const cur = await api.getPinAccelerator();
    if ((cur?.accelerator || '') === wanted) return;
    const r = await api.setPinAccelerator(wanted);
    if (r && r.ok === false && r.error) console.warn('[贴图快捷键]', r.error);
  } catch {
    /* 热键同步失败不阻断界面 */
  }
}

/** 急停热键 sync：与截图键同一模式（先读再比对，避免每次挂载都重注册抖动）。 */
async function syncPanicHotkey() {
  try {
    const api = (window as any).electronAPI?.panicHotkey;
    if (!api) return;
    const wanted = String(useSettingsStore().settings.panicAccelerator ?? 'Control+Alt+Escape').trim() || 'Control+Alt+Escape';
    const cur = await api.get();
    if ((cur?.accelerator || '') === wanted) return;
    const r = await api.set(wanted);
    if (r && r.ok === false && r.error) console.warn('[急停快捷键]', r.error);
  } catch {
    /* 热键同步失败不阻断界面（主进程仍有默认键兜底） */
  }
}
onBeforeUnmount(() => {
  clearVoiceHoldTimer();
  voiceHoldGesture = false;
  stopVoiceInput(true);
  window.removeEventListener('dragend', onWindowDragEnd);
  window.removeEventListener('drop', onWindowDragEnd);
  window.removeEventListener('yz:clip-ai', consumeClipAiRequest);
  document.removeEventListener('pointerdown', onDocPointerdownTrack, true);
  closeInputMenu();
});
</script>

<style scoped>
/* ===== 下一步建议 ghost（2026-10-31）=====
   绝对定位盖在 textarea 上方：padding / 字号 / 行高必须与 chat.css 里
   `.input-textarea .el-textarea__inner` 的 10px 12px / 14px / 1.6 逐项一致，
   否则灰字会比真实输入文字错开半个字。移动端不渲染（没有 Tab 键）。 */
.input-textarea-wrap { position: relative; }
/* 选区改写浮标：贴在输入框右上角，不遮挡正文 */
.yz-sel-rewrite {
  position: absolute;
  top: 2px;
  right: 6px;
  z-index: 3;
  font-size: 12px;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 10px;
  border: 1px solid var(--el-color-primary-light-5, #a4c8b8);
  background: var(--el-color-primary-light-9, #eef6f2);
  color: var(--el-color-primary, #2f7a5c);
  cursor: pointer;
}
.yz-sel-rewrite:disabled { opacity: 0.6; cursor: default; }
.input-textarea-wrap.is-voice-hold-ready {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.input-textarea-wrap.is-voice-hold-ready :deep(textarea) {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.voice-hold-overlay {
  position: absolute;
  inset: 4px;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary, #3370ff) 35%, var(--color-border, transparent));
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-surface, #fff) 94%, transparent);
  color: var(--color-primary, #3370ff);
  font-size: 13px;
  font-weight: 600;
  cursor: default;
  pointer-events: none;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
.voice-hold-overlay:disabled { opacity: 1; }
.voice-hold-overlay.is-toggle { cursor: pointer; pointer-events: auto; }
.voice-hold-overlay.is-cancel {
  color: var(--color-text-secondary, #646a73);
  border-color: var(--color-border, rgba(0, 0, 0, 0.08));
}
.voice-hold-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--color-primary, #3370ff) 12%, transparent);
  animation: voice-hold-pulse 1.2s ease-in-out infinite;
}
.voice-hold-overlay.is-cancel .voice-hold-dot {
  color: var(--color-text-secondary, #646a73);
  background: color-mix(in srgb, var(--color-text-secondary, #646a73) 12%, transparent);
  animation: none;
}
@keyframes voice-hold-pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(0.92); opacity: 0.68; }
}
.input-ghost {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  font-size: 14px;
  line-height: 22px;
  /* 穿透：点「建议文字」等同于点输入框（聚焦），不会误触发 */
  pointer-events: none;
  overflow: hidden;
  user-select: none;
}
.input-ghost-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-secondary, #999);
  opacity: 0.62;
}
.input-ghost-key {
  flex: 0 0 auto;
  margin-top: 2px;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--color-text-secondary, #999) 42%, transparent);
  border-radius: 4px;
  font-size: 11px;
  line-height: 15px;
  color: var(--color-text-secondary, #999);
  opacity: 0.72;
}

/* 拖入文件悬停：input 容器边框/背景轻微变化（沿用主题朱砂色） */
.input-box.is-dragover {
  border-color: var(--color-primary, #c2410c) !important;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary, #c2410c) 14%, transparent) !important;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}
.input-area {
  border-radius: 14px;
  /* 让 input-box 的边框过渡看起来更自然 */
  display: flex;
  flex-direction: column;
}

/* 目标模式：当前目标跨任务持续存在，状态条常驻输入框上方。 */
.goal-status-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 8px 0 0;
  padding: 6px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--radius-sm);
  background: var(--el-fill-color-lighter);
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
}
.goal-status-bar[data-status='needing_approval'],
.goal-status-bar[data-status='retry_wait'] {
  border-color: color-mix(in srgb, var(--color-primary) 32%, var(--el-border-color-lighter));
}
.goal-status-bar[data-status='blocked'],
.goal-status-bar[data-status='failed'] {
  border-color: color-mix(in srgb, var(--el-color-danger) 35%, var(--el-border-color-lighter));
}
.goal-status-ic { flex: 0 0 auto; }
.goal-status-label { flex: 0 0 auto; font-weight: 600; color: var(--color-text-primary); }
.goal-status-objective {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1 1 auto;
}
.goal-status-hint { flex: 0 0 auto; font-size: var(--font-size-xs); }
.goal-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
  padding: 2px 7px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--radius-sm);
  background: var(--el-bg-color);
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}
.goal-action-btn:hover { color: var(--color-text-primary); border-color: var(--el-border-color-dark); }
.goal-action-btn.is-primary { color: var(--el-color-primary); border-color: color-mix(in srgb, var(--el-color-primary) 45%, transparent); }
.goal-action-btn.is-danger { color: var(--el-color-danger); }
@media (max-width: 640px) {
  .goal-status-bar { flex-wrap: wrap; }
  .goal-status-objective { flex-basis: calc(100% - 110px); }
}

/* ===== 7.3 任务运行中：输入区上方常驻运行指示行（含唯一停止入口）===== */
.run-indicator {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 0 0;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--color-primary) 6%, transparent);
  font-size: var(--font-size-sm);
  color: var(--color-text-secondary);
  flex: 0 0 auto;
}
/* 有计划时整行可点（展开/收缩步骤详情） */
.run-indicator.expandable { cursor: pointer; user-select: none; }
.run-caret {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--color-text-secondary);
  transition: transform 0.15s ease;
}
.run-caret.open { transform: rotate(90deg); }
/* 主任务步骤详情列表 */
.run-steps {
  margin: 4px 0 0;
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  max-height: 180px;
  overflow-y: auto;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.run-step { display: flex; align-items: flex-start; gap: 8px; padding: 3px 0; }
.run-step.is-clickable { cursor: pointer; border-radius: 6px; }
.run-step.is-clickable:hover { background: var(--el-fill-color-light, #f5f7fa); }
.run-step-dur {
  flex: 0 0 auto;
  margin-left: 4px;
  font-size: 11px;
  line-height: 18px;
  color: var(--color-text-secondary);
}
.run-step-top {
  flex: 0 0 auto;
  margin-top: 2px;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 14px;
  background: color-mix(in srgb, var(--el-color-warning, #e6a23c) 14%, transparent);
  color: var(--el-color-warning-dark-2, #b88230);
}
.run-step-idx {
  flex: 0 0 auto;
  min-width: 16px;
  font-size: 11px;
  color: var(--color-text-secondary);
  line-height: 18px;
  text-align: right;
}
.run-step-mark { flex: 0 0 auto; font-size: 13px; line-height: 18px; width: 14px; text-align: center; }
.run-step-mark.done { color: var(--el-color-success); }
.run-step-mark.running { color: var(--color-primary); }
.run-step-mark.failed { color: var(--el-color-danger); }
.run-step-mark.pending {
  width: 8px; height: 8px; margin: 5px 3px 0;
  border-radius: 50%;
  border: 1.5px solid var(--color-text-secondary);
  opacity: 0.5;
}
.run-step-body { flex: 1 1 auto; min-width: 0; }
.run-step-title { font-size: var(--font-size-sm); color: var(--color-text-primary); line-height: 18px; }
.run-step.running .run-step-title { color: var(--color-primary); font-weight: 600; }
.run-step.done .run-step-title { color: var(--color-text-secondary); }
.run-step-note {
  font-size: var(--font-size-xs);
  color: var(--color-text-secondary);
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.run-spinner { color: var(--color-primary); font-size: 14px; flex: 0 0 auto; }
.run-indicator.is-paused .run-spinner,
.run-indicator.is-paused .run-text { color: var(--el-color-warning-dark-2, #b88230); }
.run-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.run-stop-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 9px;
  border: none;
  border-radius: 999px;
  background: var(--el-color-danger);
  color: #fff;
  font-size: var(--font-size-xs);
  font-weight: 600;
  cursor: pointer;
  flex: 0 0 auto;
  transition: filter 0.15s ease;
}
.run-stop-btn:hover { filter: brightness(0.92); }
.run-resume-btn { background: var(--el-color-primary); }
.run-stop-square { width: 7px; height: 7px; border-radius: 1px; background: currentColor; }
.run-elapsed { font-variant-numeric: tabular-nums; color: var(--color-text); }

/* 顺便问（/btw）：中性色按钮（不用危险红）+ 独立弹层 */
.btw-btn { background: var(--color-surface-raised, rgba(255, 255, 255, 0.12)); color: var(--color-text); }
.btw-panel {
  margin-top: 6px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  padding: 8px 10px;
  background: var(--color-surface);
}
.btw-row { display: flex; gap: 8px; align-items: center; }
.btw-input {
  flex: 1; min-width: 0; height: 28px; padding: 0 10px;
  border: 1px solid var(--color-border); border-radius: 8px;
  background: transparent; color: var(--color-text); font-size: var(--font-size-sm);
  outline: none;
}
.btw-input:focus { border-color: var(--color-primary); }
.btw-send {
  height: 28px; padding: 0 14px; border: none; border-radius: 8px;
  background: var(--color-primary); color: #fff; font-weight: 600; cursor: pointer;
}
.btw-send:disabled { opacity: 0.5; cursor: default; }
.btw-answer {
  margin-top: 8px; font-size: var(--font-size-sm); line-height: 1.6;
  color: var(--color-text); white-space: pre-wrap; word-break: break-word;
}

/* 运行进度条：紧贴运行指示行下方，3px 细条（对齐设计稿「气泡 hover 操作 + 状态」卡）。
   有任务计划 → 按 步骤x/y 填充；无计划 → indeterminate 流动条（在跑但无步骤可量）。 */
.run-progress {
  position: relative;
  height: 3px;
  margin: 6px 0 0;
  border-radius: 2px;
  overflow: hidden;
  background: color-mix(in srgb, var(--color-primary) 14%, transparent);
}
.run-progress-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--color-primary);
  transition: width 0.45s ease;
}
.run-progress.indeterminate .run-progress-fill {
  width: 36%;
  animation: run-indet 1.4s ease-in-out infinite;
}
@keyframes run-indet {
  0% { margin-left: -36%; }
  100% { margin-left: 100%; }
}

/* 结束状态回执：任务收尾后停留 10s 的结果行（完成=主色 / 停止=次级灰 / 失败=红） */
.run-result {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 0 0;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12px;
  color: var(--color-text-secondary);
  background: var(--glass-bg, rgba(0, 0, 0, 0.03));
}
.run-result.completed { color: var(--color-primary); }
.run-result.error { color: var(--color-danger, #e5484d); }
.run-result-icon { font-size: 13px; flex: 0 0 auto; display: inline-flex; }
.run-result-square { width: 8px; height: 8px; border-radius: 2px; background: currentColor; }

/* ===== 追加消息队列（任务运行中，堆叠在输入框上方）===== */
.queue-panel {
  margin: 8px 0 6px;
  border-radius: 10px;
  border: 1px solid var(--color-border, rgba(0, 0, 0, 0.08));
  background: var(--color-surface, rgba(127, 127, 127, 0.05));
  overflow: hidden;
  flex: 0 0 auto;
}
.queue-head {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  font-size: 11.5px;
  color: var(--color-text-secondary, #8a8f98);
  border-bottom: 1px solid var(--color-border, rgba(0, 0, 0, 0.06));
}
.queue-head-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 高度可控的关键：限高约 3 条，超出内部滚动，绝不把输入区撑高 */
.queue-list {
  max-height: 130px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
/* 细滚动条：只写 ::-webkit-*。不要同时写 scrollbar-width/color ——
   Chromium 121+ 一设标准属性就禁用 ::-webkit-scrollbar，反而变成粗条。 */
.queue-list::-webkit-scrollbar { width: 6px; }
.queue-list::-webkit-scrollbar-track { background: transparent; }
.queue-list::-webkit-scrollbar-thumb {
  background: rgba(127, 127, 127, 0.28);
  border-radius: 3px;
}
.queue-list::-webkit-scrollbar-thumb:hover { background: rgba(127, 127, 127, 0.45); }

.queue-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 6px 7px;
  border-radius: 8px;
  background: var(--color-bg-subtle, rgba(127, 127, 127, 0.05));
  border: 1px solid var(--color-border, rgba(0, 0, 0, 0.06));
  cursor: grab;
}
.queue-item:active { cursor: grabbing; }
.queue-item.dragging { opacity: .42; }
.queue-item.queue-drop-before::before,
.queue-item.queue-drop-after::after {
  position: absolute;
  right: 0;
  left: 0;
  height: 2px;
  border-radius: 999px;
  background: var(--color-primary, #c2410c);
  content: "";
}
.queue-item.queue-drop-before::before { top: -4px; }
.queue-item.queue-drop-after::after { bottom: -4px; }
.queue-drag-handle {
  flex: 0 0 auto;
  display: inline-grid;
  width: 14px;
  min-height: 17px;
  margin-top: 0;
  place-items: center;
  color: var(--color-text-tertiary, #9aa0a6);
}
.queue-idx {
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  margin-top: 1px;
  border-radius: 50%;
  background: var(--color-primary, #c2410c);
  color: #fff;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
}
/* 追加条目附件角标（2026-12-31）：极简一枚，数字即可 */
.queue-attach {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary, #c2410c) 12%, transparent);
  color: var(--color-primary, #c2410c);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.queue-text {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--color-text, #1f2328);
  white-space: pre-wrap;
  word-break: break-word;
  /* 单条最多 2 行，超长省略——完整内容点「编辑」回到输入框查看 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.queue-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
}
.queue-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary, #8a8f98);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.queue-btn:hover {
  background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent);
  color: var(--color-primary, #c2410c);
}
.queue-btn.danger:hover {
  background: rgba(239, 68, 68, 0.1);
  color: #ef4444;
}

.scene-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  margin-left: 6px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--scene-color);
  background: color-mix(in srgb, var(--scene-color) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--scene-color) 28%, transparent);
  white-space: nowrap;
  /* 窄屏兜底：允许被压缩，文字走省略号，避免整行溢出到右侧面板上 */
  min-width: 0;
  flex-shrink: 1;
  overflow: hidden;
}
.scene-chip-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scene-chip-close {
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 0.15s ease;
  flex-shrink: 0;
}
.scene-chip-close:hover { opacity: 1; }
/* 极窄：先收起场景文字只留图标+关闭，把宽度让给智能体名 */
@container inputbar (max-width: 480px) {
  .scene-chip { padding: 0 6px; }
  .scene-chip-label { display: none; }
}
</style>

<!-- 附件 hover 预览浮层外壳：el-popper 会 teleport 到 body，样式必须写在非 scoped 块里 -->
<style>
/* ⚠️ 用固定色而非 --glass-* 变量：皮肤模式下玻璃 token 是半透明的，
   预览卡下面会透出弹窗底图，白底内容会变脏。这里只要一层干净投影。 */
.atp-popper.el-popper {
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.24) !important;
}
.atp-popper.el-popper.is-light {
  background-image: none !important;
}

/* ===== 移动端输入框长按菜单（Teleport 到 body，必须写在非 scoped 块）=====
   与 MediaContextMenu 保持同一视觉语言：定宽、圆角、细边框、投影、条目 6px 圆角。
   ★ 触控友好：条目高度 40px（>= 44 的推荐值略低但配合内边距实测够用，
     再高会把 4 项菜单推到 200px+，在收起态的小键盘上方容易顶出视口）。 */
.ilm-layer {
  position: fixed;
  inset: 0;
  z-index: 4100; /* 与 media-ctx-layer 同层：都高于 EP 弹层（2000-3000） */
}
.ilm-menu {
  position: fixed;
  min-width: 138px;
  margin: 0;
  padding: 4px;
  list-style: none;
  border-radius: 10px;
  border: 1px solid var(--glass-border, rgba(0, 0, 0, 0.08));
  background: var(--color-bg-elevated, #fff);
  box-shadow: 0 8px 26px color-mix(in srgb, var(--color-text) 18%, transparent);
}
.ilm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 13.5px;
  color: var(--color-text, #1f2328);
  cursor: pointer;
  user-select: none;
}
.ilm-item:active { background: var(--glass-bg-hover, rgba(0, 0, 0, 0.05)); }
.ilm-item .el-icon { color: var(--color-text-secondary, #8a8f98); flex-shrink: 0; }
/* 不可用项：置灰且不响应（如空输入框的「复制」/「发送」）——但不能隐藏，
   否则菜单高度随内容跳变，长按位置会错位。 */
.ilm-item.is-disabled {
  opacity: 0.4;
  pointer-events: none;
}
.ilm-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--color-border, rgba(0, 0, 0, 0.08));
}

.computer-input-pause {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 6px 0;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: 7px;
  padding: 8px 10px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 7%, transparent);
}
.computer-input-pause > div {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.computer-input-pause strong { font-size: 12px; }
.computer-input-pause span {
  color: var(--color-text-secondary, #646a73);
  font-size: 11px;
  line-height: 1.45;
}
</style>

<style scoped>
/* 语音输入按钮：学习模式带文字胶囊，其它模式用 is-icon 圆形图标钮 */
.voice-input-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--color-border, rgba(0, 0, 0, 0.08));
  background: transparent;
  color: var(--color-text-secondary, #646a73);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.voice-input-btn.is-icon {
  width: 30px;
  height: 30px;
  padding: 0;
  justify-content: center;
  border-radius: 50%;
  font-size: 0;
}
.voice-input-btn:hover { color: var(--color-primary, #3370ff); border-color: var(--color-primary, #3370ff); }
.voice-input-btn.recording { color: #d4380d; border-color: #d4380d; background: #fff4ef; }
.voice-input-btn:disabled { opacity: .5; cursor: default; }

/* 移动端“+”菜单里的语音语言/方言选择；只做紧凑内联控件，不额外增加弹层 */
.voice-lang-item { cursor: default; }
.voice-lang-select {
  margin-top: 4px;
  width: 100%;
  min-height: 36px;
  padding: 0 8px;
  border: 1px solid var(--color-border, rgba(0, 0, 0, 0.12));
  border-radius: 8px;
  background: var(--color-bg-elevated, #fff);
  color: var(--color-text, #1f2329);
  font: inherit;
  font-size: 12.5px;
}

/* 「摄像头拍一张」弹层（Teamily 对标 P0-3） */
.cam-mask {
  position: fixed;
  inset: 0;
  z-index: 8000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}
.cam-panel {
  width: min(460px, calc(100vw - 32px));
  border-radius: 12px;
  background: var(--color-bg-elevated, #fff);
  color: var(--color-text, #1f2329);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
  overflow: hidden;
}
.cam-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  font-weight: 600;
  border-bottom: 1px solid var(--color-border, rgba(0, 0, 0, 0.08));
}
.cam-x {
  border: none;
  background: transparent;
  color: var(--color-text-secondary, #646a73);
  cursor: pointer;
  display: inline-flex;
}
.cam-stage {
  position: relative;
  aspect-ratio: 4 / 3;
  background: #000;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cam-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  /* 前置自拍镜像预览更直观；抓拍写入的是未镜像的原始像素 */
  transform: scaleX(-1);
}
.cam-err {
  position: absolute;
  margin: 0;
  padding: 0 20px;
  text-align: center;
  color: #fff;
  font-size: 14px;
}
.cam-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 14px;
}
.cam-cancel {
  border: 1px solid var(--color-border, rgba(0, 0, 0, 0.12));
  background: transparent;
  color: var(--color-text-secondary, #646a73);
  border-radius: 8px;
  padding: 6px 14px;
  cursor: pointer;
}
.cam-shoot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: var(--color-primary, #3370ff);
  color: #fff;
  border-radius: 8px;
  padding: 6px 16px;
  cursor: pointer;
}
.cam-shoot:disabled { opacity: .5; cursor: default; }
</style>
