<template>
  <!-- 四段式页面骨架示范接入（Task 11.2）：桌面端 / 抽屉·弹窗内嵌（embedded/pane）时
       show-header=false，组件退化为纯内容壳，布局与旧 .page 一致；
       仅 /settings 路由页在移动外壳下渲染骨架头（返回 + 标题 + 主题切换）。 -->
  <MobilePageShell :title="shellTitle" :back="pageShell && !!mobileGroup" :show-header="pageShell" :back-handler="mobileBackHandler">
    <template #actions>
      <button v-if="pageShell" class="mobile-icon-btn" type="button" aria-label="切换主题" @click="toggleThemeQuick">
        <el-icon :size="17"><component :is="settingsStore.settings.darkMode ? Sunny : Moon" /></el-icon>
      </button>
    </template>
    <!-- 移动外壳首层：分组入口列表（四段式「首层分组 → 二级子页」，Task 10.5）。
         桌面 / Web / 弹窗内嵌（pageShell=false）走 v-else 分支，行为与旧版完全一致。 -->
    <template v-if="pageShell && !mobileGroup">
      <!-- 手机控手机 / 远程控制：用户反馈「入口太难找」→ 首屏置顶直达卡（控制端 / 被控端两个动作） -->
      <div v-if="canViewSystemSettings || authStore.isLoggedIn" class="rc-quick-entry">
        <span class="rc-quick-glow" aria-hidden="true"></span>
        <div class="rc-quick-head">
          <span class="rc-quick-icon"><el-icon :size="20"><Monitor /></el-icon></span>
          <div class="rc-quick-text">
            <strong>手机控手机 · 远程控制</strong>
            <span>同一账号一键连接，无需 SIM 卡；也可让本机被控</span>
          </div>
        </div>
        <div class="rc-quick-actions">
          <button type="button" class="rc-quick-btn is-primary" @click="openRemotePage()">
            <el-icon :size="15"><Monitor /></el-icon>控制其他设备
          </button>
          <button type="button" class="rc-quick-btn" @click="openRemotePage('host')">
            <el-icon :size="15"><Iphone /></el-icon>让本机被控
          </button>
        </div>
      </div>
      <div class="settings-group-title">设置项</div>
      <div class="settings-group-list">
        <button
          v-for="g in mobileListGroups"
          :key="g.key"
          type="button"
          class="settings-group-row"
          @click="enterMobileGroup(g)"
        >
          <span class="settings-group-icon"><el-icon :size="18"><component :is="g.icon" /></el-icon></span>
          <span class="settings-group-main">
            <span class="settings-group-name">{{ g.label }}</span>
            <span class="settings-group-desc">{{ g.desc }}</span>
          </span>
          <el-icon class="settings-group-arrow" :size="15"><ArrowRight /></el-icon>
        </button>
      </div>
    </template>
    <template v-else>
      <!-- 「设置」大标题已统一去掉（用户拍板）：tab 栏本身就是页头，标题只占一行高度；
           顶部入口九宫格也已去掉：与顶栏导航重复、白占两行高度。 -->
      <!-- 二级子页内的页内子分段（仅多 tab 分组显示） -->
      <div v-if="pageShell && mobileGroup && mobileGroup.tabs.length > 1" class="mobile-sub-tabs">
        <button
          v-for="t in mobileGroup.tabs"
          :key="t.name"
          type="button"
          class="mobile-sub-tab"
          :class="{ active: tab === t.name }"
          @click="tab = t.name"
        >{{ t.label }}</button>
      </div>
      <!-- 桌面设置按语义合并为 7 个一级分组 + 组内子分段（与移动端分组同口径），
           19 个 tab 不再横向滚动；el-tab-pane 内容与权限门控保持原样不动。
           宠物不进设置导航：统一由顶栏「更多 → 宠物伴星」直达 ?pane=pet，只渲染配置内容、不显示分组栏。 -->
      <div class="settings-shell" :class="{ 'is-grouped': desktopGrouped }">
        <div v-if="desktopGrouped && tab !== 'pet' && visibleDesktopGroups.length > 1" class="settings-group-bar">
          <button
            v-for="g in visibleDesktopGroups"
            :key="g.key"
            type="button"
            class="settings-group-tab"
            :class="{ active: activeDesktopGroup?.key === g.key }"
            @click="selectDesktopGroup(g.key)"
          >{{ g.label }}</button>
        </div>
        <div v-if="desktopGrouped && tab !== 'pet' && activeDesktopTabs.length > 1" class="settings-sub-bar">
          <button
            v-for="t in activeDesktopTabs"
            :key="t.name"
            type="button"
            class="settings-sub-tab"
            :class="{ active: tab === t.name }"
            @click="tab = t.name"
          >{{ t.label }}</button>
        </div>
      <el-tabs
        v-model="tab"
        class="glass-tabs"
        :class="{
          'is-grouped': desktopGrouped,
          'is-pane': isPaneMode || (pageShell && !!mobileGroup),
          'is-mobile-group': pageShell && !!mobileGroup,
        }"
      >
      <el-tab-pane label="通用" name="general" lazy>
        <div class="settings-form">
          <!-- 账号区只在 multi 显示。guest 是内部数据归属身份，不是登录账号。 -->
          <SettingRow v-if="authStore.authRequired" label="账号" tip="退出后可切换其它多用户账号">
            <div class="server-base-row">
              <span class="account-name">{{ accountLabel }}</span>
              <el-button v-if="authStore.isLoggedIn" size="small" type="warning" plain @click="logoutAccount">退出登录</el-button>
            </div>
          </SettingRow>
          <SettingRow
            v-if="canViewSystemSettings && authStore.activationRequired"
            label="激活码"
            tip="查看当前授权状态，或粘贴新的激活码"
            tip-after
          >
            <div class="server-base-row">
              <el-tag :type="licenseStore.verified ? 'success' : 'warning'" size="small" effect="plain">
                {{ licenseStore.verified ? '已激活' : '未激活' }}
              </el-tag>
              <span class="account-name license-edition">{{ licenseEditionLabel }}</span>
              <el-button size="small" type="primary" plain @click="router.push('/license-manage')">
                进入授权管理
              </el-button>
            </div>
          </SettingRow>
          <!-- 远程服务器地址只属于轻量壳；完整桌面版必须连接随包后端。 -->
          <SettingRow v-if="isShellMode" label="服务器地址" tip="网络版客户端连接的言智后端服务，修改后保存并自动刷新生效" tip-after>
            <div class="server-base-row">
              <el-input v-model="serverBaseDraft" placeholder="http://192.168.1.100:3001（本地可留空）" clearable style="width: 280px" />
              <el-button size="small" :type="serverBaseDirty ? 'primary' : 'default'" :disabled="!serverBaseDirty" @click="saveServerBaseSetting">保存</el-button>
              <el-button v-if="bakedServerBase && serverBaseDraft !== bakedServerBase" size="small" text @click="serverBaseDraft = ''">恢复出厂</el-button>
            </div>
          </SettingRow>
          <SettingRow
            v-if="isElectronDesktop"
            label="浏览器下载目录"
            tip="未设置时首次下载会弹窗选择；设置后智能体下载与导出文件统一落到该目录。文件仍可按完整路径交给后续上传流程"
            tip-after
          >
            <div class="server-base-row">
              <el-input
                :model-value="browserDownloadDir"
                placeholder="未设置，首次下载会弹窗选择"
                readonly
                style="flex: 1; min-width: 180px"
              />
              <el-button size="small" type="primary" plain :loading="browserDownloadDirBusy" @click="pickBrowserDownloadDir">选择目录</el-button>
              <el-button v-if="browserDownloadDir" size="small" text @click="clearBrowserDownloadDir">清除</el-button>
            </div>
          </SettingRow>
          <SettingRow label="休息提醒" tip="长时间连续使用后提醒休息；与「效率 → 时间」中的开关共用同一份状态" tip-after>
            <el-switch
              :model-value="wellbeingStore.preferences.enabled"
              :loading="breakReminderSaving"
              @change="updateBreakReminderEnabled"
            />
          </SettingRow>
          <!-- 低内存模式（B5，2026-10-13）：关掉全站毛玻璃合成，省 50~100MB 常驻内存。
               放"通用"而非"高级"是因为它解决的是"机器卡/内存紧"这类高频诉求，
               藏太深等于不存在（本项目一贯的"功能存在但不可发现 ≈ 功能不存在"）。 -->
          <SettingRow
            label="低内存模式"
            tip="关闭界面毛玻璃模糊效果（面板变实色），减少常驻合成层内存与 GPU 开销；观感差异有限，内存紧张时可开"
            tip-after
          >
            <el-switch v-model="liteMode" @change="toggleLiteMode" />
          </SettingRow>
          <SettingRow label="主题色">
            <div class="theme-grid">
              <div
                v-for="t in themes"
                :key="t.value"
                :class="['theme-chip', { active: settingsStore.settings.palette === t.value }]"
                :style="{ '--chip-color': t.color }"
                @click="setPalette(t.value)"
              >
                <div class="theme-dot"></div>
                <span>{{ t.label }}</span>
              </div>
            </div>
          </SettingRow>
          <SettingRow label="布局" tip="插件可贡献自定义布局" tip-after>
            <el-select
              :model-value="settingsStore.settings.layout"
              placeholder="选择布局"
              style="width: 220px"
              @change="setLayout"
            >
              <el-option label="默认布局" value="default" />
              <el-option
                v-for="l in pluginStore.layouts"
                :key="l.id"
                :label="l.name"
                :value="l.id"
              />
            </el-select>
          </SettingRow>
          <SettingRow label="默认平台">
            <el-select v-model="defaultPlatformId" placeholder="选择默认平台" style="width: 220px" clearable @change="onPlatformChange">
              <el-option v-for="p in platformStore.platforms" :key="p.id" :label="p.name" :value="p.id" />
            </el-select>
          </SettingRow>
          <SettingRow label="默认模型">
            <el-select v-model="defaultModelId" placeholder="选择默认模型" style="width: 220px" clearable :disabled="!defaultPlatformId">
              <el-option v-for="m in availableDefaultModels" :key="m.id" :label="m.alias || m.modelId" :value="m.id" />
            </el-select>
          </SettingRow>
          <!-- 模型候选池（model-candidate-pools）：全局默认层（第三层）。智能体未配 → 智能体平台默认池 → 这里；都没配自动兜底全部可见模型 -->
          <SettingRow label="全局模型候选池">
            <div class="pool-global-grid">
              <div class="pool-global-strategy">
                <span class="pool-global-label">策略</span>
                <div class="pool-routing-control">
                  <el-radio-group v-model="globalPools.routing" size="small">
                    <el-radio-button
                      v-for="option in MODEL_ROUTING_OPTIONS"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </el-radio-button>
                  </el-radio-group>
                </div>
                <el-tooltip
                  content="顺序即优先级（第一个为首选）。智能体自己没有配候选池时，先看「智能体平台」页的默认池，再回退到这里；都没配置则自动使用全部可见模型。"
                  placement="top"
                  :show-after="100"
                >
                  <el-icon class="pool-global-tip-icon"><InfoFilled /></el-icon>
                </el-tooltip>
              </div>
              <div class="pool-global-slots">
                <div v-for="slot in POOL_SLOTS" :key="slot" class="pool-global-row">
                  <span class="pool-global-label">{{ POOL_LABELS[slot] }}</span>
                  <el-select
                    v-model="globalPools[slot]"
                    placeholder="可多选"
                    filterable clearable multiple collapse-tags size="small"
                    style="width: 100%"
                  >
                    <el-option-group v-for="g in poolSlotGroups[slot]" :key="g.platformId" :label="g.platformName">
                      <el-option
                        v-for="m in g.models"
                        :key="m.id"
                        :label="poolOptionLabel(m, modelPoolStore.healthByModelId[m.id]?.state)"
                        :value="m.id"
                      />
                    </el-option-group>
                  </el-select>
                </div>
              </div>
            </div>
          </SettingRow>
          <SettingRow
            label="智造设计模型"
            tip="分别指定文生图、图生图、文生视频、图生视频、分析、识图模型；留空时生图优先使用模型平台里优先级最高的可用模型，分析默认天材 GPT / 免费问答"
            tip-after
          >
            <DesignStudioModelSettings />
          </SettingRow>
          <SettingRow
            label="记忆抽取模型"
            tip="留空则自动跟随全局默认模型（如 agnes 3.0 Flash，支持视觉），不可用时才回退本地小模型"
            tip-after
          >
            <div style="display:flex;gap:8px;align-items:center">
              <el-select v-model="memoryExtractPlatformId" placeholder="抽取模型平台" style="width:140px" clearable @change="onMemoryExtractPlatformChange">
                <el-option v-for="p in platformStore.platforms" :key="p.id" :label="p.name" :value="p.id" />
              </el-select>
              <el-select v-model="memoryExtractModelId" placeholder="抽取模型" style="width:140px" clearable :disabled="!memoryExtractPlatformId">
                <el-option v-for="m in availableMemoryExtractModels" :key="m.id" :label="m.alias || m.modelId" :value="m.id" />
              </el-select>
            </div>
          </SettingRow>
          <div class="settings-subhead settings-subhead--switch">
            <span class="subhead-switch-trigger" @click="enableCompression = !enableCompression">上下文与并发</span>
            <el-tooltip content="超长任务时自动摘要压缩" placement="top" :show-after="100">
              <el-icon class="subhead-tip-icon"><InfoFilled /></el-icon>
            </el-tooltip>
            <el-switch v-model="enableCompression" />
          </div>
          <SettingRow label="上下文保留条数" tip="触发压缩时保留的最近消息条数" tip-after>
            <el-input-number v-model="keepRecent" :min="2" :max="50" />
          </SettingRow>
          <!-- 小说推文并发（2026-10-23）：随任务下发为子进程 env，模型也能在工具参数里覆盖 -->
          <SettingRow label="小说推文 · TTS 并发" tip="Edge-TTS 并行路数（1-16）。网络好可调高提速；频繁 403/超时则调低" tip-after>
            <el-input-number v-model="novelTtsConcurrency" :min="1" :max="16" />
          </SettingRow>
          <SettingRow label="小说推文 · 合成并发" tip="分段并行编码段数：0=按 CPU 自动，1=关闭分段退回整片单次编码，上限 8" tip-after>
            <el-input-number v-model="novelComposeConcurrency" :min="0" :max="8" />
          </SettingRow>
          <!-- 费用预算：提醒与硬停收口到同一组参数。硬停上限独立于提醒开关，是唯一自动停费用的配置 -->
          <div class="settings-subhead settings-subhead--switch">
            <span class="subhead-switch-trigger" @click="costForm.enabled = !costForm.enabled">费用预算</span>
            <el-tooltip content="按会话累计花费提醒；关闭后仍统计、只是不再提醒，硬停上限照常生效" placement="top" :show-after="100">
              <el-icon class="subhead-tip-icon"><InfoFilled /></el-icon>
            </el-tooltip>
            <el-switch v-model="costForm.enabled" />
          </div>
          <SettingRow label="提醒档位" tip="单位：元。每跨过一个档位提醒一次；0 = 只统计不提醒" tip-after>
            <el-input-number v-model="costForm.limitCny" :min="0" :max="100000" :precision="2" :step="1" />
          </SettingRow>
          <SettingRow label="预警比例" tip="累计到档位的该比例时先提醒一次（默认 80%）" tip-after>
            <el-input-number v-model="costForm.warnRatio" :min="0.05" :max="1" :precision="2" :step="0.05" />
          </SettingRow>
          <SettingRow label="美元汇率" tip="USD→CNY；美元平台按调用当时的汇率折算；改汇率不重算历史账单" tip-after>
            <el-input-number v-model="costForm.usdToCny" :min="0.01" :max="1000" :precision="2" :step="0.1" />
          </SettingRow>
          <SettingRow label="硬停上限" tip="单位：元，0 = 永不停。唯一会自动停止任务的配置，独立于上方提醒开关；累计花费达到即停" tip-after>
            <el-input-number v-model="costForm.hardStopCny" :min="0" :max="100000" :precision="2" :step="1" />
          </SettingRow>
          <!-- 独立审查（2026-12-05 · Agent 工程闭环）：只读审查员，按需触发不强制 -->
          <div class="settings-subhead settings-subhead--switch">
            <span class="subhead-switch-trigger" @click="reviewerForm.enabled = !reviewerForm.enabled">独立审查</span>
            <el-tooltip content="编码任务可触发只读审查员复核（默认关，不强制）；审查只报告不修改代码" placement="top" :show-after="100">
              <el-icon class="subhead-tip-icon"><InfoFilled /></el-icon>
            </el-tooltip>
            <el-switch v-model="reviewerForm.enabled" />
          </div>
          <SettingRow label="审查员模型" tip="留空则跟主智能体用同一个模型；审查是只读复核，可配轻量模型省钱" tip-after>
            <div style="display:flex;gap:8px;align-items:center">
              <el-select v-model="reviewerForm.platformId" placeholder="审查模型平台" style="width:140px" clearable @change="onReviewerPlatformChange">
                <el-option v-for="p in platformStore.platforms" :key="p.id" :label="p.name" :value="p.id" />
              </el-select>
              <el-select v-model="reviewerForm.modelId" placeholder="审查模型" style="width:140px" clearable :disabled="!reviewerForm.platformId">
                <el-option v-for="m in availableReviewerModels" :key="m.id" :label="m.alias || m.modelId" :value="m.id" />
              </el-select>
            </div>
          </SettingRow>
          <!-- 压缩触发阈值已移除：是否压缩由所选模型的上下文窗口配置自动决定 -->
          <!-- 桌面端截图 / 急停快捷键与聊天发送键已迁至独立「快捷键」分区（2026-10-17）：
               混在「通用」里层级太深，用户反馈"应该是个单独的菜单" -->
          <!-- 移动端专属：远程后端地址（连自建节点；不配则走 APK 内嵌本地后端） -->
          <SettingRow
            v-if="isCapacitor"
            label="后端服务地址"
            :tip="`当前生效：${API_BASE}。保存后自动重载一次；重载前已建立的流式连接需重开会话。`"
            tip-after
          >
            <el-input
              v-model="mobileApiBaseInput"
              placeholder="https://your-node.example.com（留空用内嵌本地后端）"
              clearable
            />
            <div style="display: inline-flex; gap: 8px; margin-top: 8px">
              <el-button size="small" type="primary" @click="saveMobileApiBase">保存并重载</el-button>
              <el-button size="small" :disabled="!getMobileApiBase()" @click="clearMobileApiBase">恢复内嵌后端</el-button>
            </div>
          </SettingRow>
        </div>
      </el-tab-pane>
      <!-- 快捷键（2026-10-17 从「通用」拆为独立分区）：截图 / 急停 / 发送键集中一处。
           全局快捷键仅桌面端存在（web / 移动端无本地截图与全局热键能力，对应行自动隐藏），
           聊天发送键三端通用。 -->
      <el-tab-pane v-if="!embedded || isPaneMode" label="快捷键" name="shortcuts" lazy>
        <div class="settings-form">
          <!-- 桌面端专属：截图全局快捷键（web / 移动端无本地截图能力，自动隐藏） -->
          <SettingRow v-if="canScreenshot" label="截图快捷键">
            <el-input
              :model-value="shotAccelDisplay"
              readonly
              placeholder="点此框后按下组合键"
              style="width: 210px"
              @keydown.capture.prevent="onShotAccelKeyDown"
            />
            <div style="display: inline-flex; gap: 8px">
              <el-button size="small" @click="resetShotAccel">恢复默认</el-button>
              <el-button size="small" :disabled="!shotAccel" @click="clearShotAccel">禁用</el-button>
            </div>
          </SettingRow>
          <!-- 桌面端专属：截图时是否隐藏本应用窗口（想截自己界面时关掉） -->
          <SettingRow v-if="canScreenshot" label="截图隐藏本应用">
            <el-switch v-model="screenshotHideApp" />
          </SettingRow>
          <!-- 桌面端专属：失焦自动取消（P0-4，2026-12-14）。
               关掉后框选窗被系统通知/输入法候选抢焦点也不会丢整轮框选与标注。 -->
          <SettingRow
            v-if="canScreenshot"
            label="截图失焦自动取消"
            tip="关闭后，切到别的应用也不会丢掉已框选的选区和标注"
          >
            <el-switch v-model="screenshotBlurCancel" />
          </SettingRow>
          <!-- 桌面端专属：AI 急停全局快捷键（computer-use 唯一安全阀）。
               ★ 不可禁用（安全阀不可拆，用户拍板 2026-10-17）：只允许换键 / 恢复默认；
               主进程启动已按默认键注册（无真空期），这里改完即重注册 + 落 settings。 -->
          <SettingRow v-if="canPanicHotkey" label="AI 急停快捷键">
            <el-input
              :model-value="panicAccelDisplay"
              readonly
              placeholder="点此框后按下组合键"
              style="width: 210px"
              @keydown.capture.prevent="onPanicAccelKeyDown"
            />
            <div style="display: inline-flex; gap: 8px">
              <el-button size="small" @click="resetPanicAccel">恢复默认</el-button>
            </div>
          </SettingRow>
          <!-- 插件窗口快捷键：默认组合由插件清单声明（contributes.windows[].accelerator），
               这里只改用户覆盖值；真正注册在主进程，改完立即重注册。 -->
          <SettingRow
            v-for="row in pluginHotkeyRows"
            :key="row.key"
            :label="row.label + '快捷键'"
          >
            <el-input
              :model-value="pluginAccelDisplay(row.accelerator)"
              readonly
              placeholder="点此框后按下组合键"
              style="width: 210px"
              @keydown.capture.prevent="(e: KeyboardEvent) => onPluginAccelKeyDown(row, e)"
            />
            <div style="display: inline-flex; gap: 8px">
              <el-button size="small" @click="resetPluginAccel(row)">恢复默认</el-button>
              <el-button size="small" :disabled="!row.accelerator" @click="disablePluginAccel(row)">禁用</el-button>
            </div>
          </SettingRow>
          <!-- 聊天发送键三态互换（用户拍板 2026-10-17）：Enter 发送 ⇄ Ctrl+Enter 发送。
               Shift+Enter 恒为换行不占坑；默认 'enter' 与历史行为逐字节一致。 -->
          <SettingRow label="聊天发送键">
            <el-radio-group :model-value="sendKeyMode" @change="onSendKeyModeChange">
              <el-radio value="enter">Enter 发送（Shift+Enter 换行）</el-radio>
              <el-radio value="ctrlEnter">Ctrl+Enter 发送（Enter 换行）</el-radio>
            </el-radio-group>
          </SettingRow>
          <!-- 输入框下一步建议（2026-10-31）：会话空闲时用 LLM 预测下一句，输入框内显示为灰字。 -->
          <SettingRow label="输入框下一步建议" tip="会话结束后预测你接下来最可能输入的一句，显示为输入框内的灰色文字；Tab 填入、Enter 发送。每次生成会调用一次模型，不想花 token 可关闭">
            <el-switch v-model="nextStepSuggest" />
          </SettingRow>

          <!-- 超级剪贴板（2026-10-29）：独立卡片 + 分组，别和上面的全局快捷键挤成一条长清单；
               采集开关 / 敏感跳过 / 上限 / 保留时长直接写主进程配置（clipboard-config.json），
               面板小窗与采集器读同一份，不经过 settings store 二次同步。 -->
          <template v-if="canClipboard || clipSyncMobileSupported">
            <div class="settings-subhead clip-subhead">剪贴板</div>
            <!-- 移动端（Capacitor）：没有采集面板，只做跨设备同步（采集/拉取由原生壳前台循环完成，
                 能力经 PlatformAdapter.clipboardSync 注入，与 smsForward 同套路）。 -->
            <div v-if="!canClipboard" class="clip-section">
              <div v-if="!clipSyncMobileSupported" class="clip-hint" style="padding: 8px 0">当前环境不支持剪贴板同步</div>
              <template v-else>
                <SettingRow label="跨设备同步" tip="开启后，手机上复制的内容会推送到桌面端历史；电脑端复制的内容出现在「跨设备剪贴板」列表里，点条目才会复制到手机" tip-after>
                  <el-switch v-model="clipSyncMobileOn" :loading="clipSyncMobileBusy" @change="onClipSyncMobileToggle" />
                </SettingRow>
                <SettingRow label="同步端点" tip="桌面节点地址（与短信验证码上报地址同一台主机）；开启前必须填写">
                  <el-input v-model="clipSyncMobileEndpoint" placeholder="http://电脑IP:端口" style="width: 240px" @change="saveClipSyncMobileEndpoint" />
                </SettingRow>
                <SettingRow label="配对令牌" tip="与「短信验证码转发」共用同一份令牌（桌面端「短信验证码」页可查看）">
                  <el-input v-model="clipSyncMobileToken" placeholder="从桌面端设置页复制" show-password style="width: 200px" @change="saveClipSyncMobileToken" />
                </SettingRow>
                <SettingRow label="跳过敏感内容" tip="密码、私钥、API Key、JWT 等识别到时不推送" tip-after>
                  <el-switch v-model="clipSyncMobileSkip" @change="saveClipSyncMobileSkip" />
                </SettingRow>
                <div class="clip-actions">
                  <el-button size="small" type="primary" plain @click="openClipSyncMobile">跨设备剪贴板</el-button>
                  <span class="clip-hint">{{ clipSyncMobileHint }}</span>
                </div>
              </template>
            </div>
            <div v-else class="clip-section">
              <div class="clip-cols">
                <div class="clip-col">
                  <SettingRow label="召唤快捷键" tip="全局生效，任意应用内可唤出面板；与截图 / AI 急停冲突时会提示" tip-after>
                    <el-input
                      :model-value="clipAccelDisplay"
                      readonly
                      placeholder="点此框后按下组合键"
                      style="width: 180px"
                      @keydown.capture.prevent="onClipAccelKeyDown"
                    />
                    <div class="clip-btn-row">
                      <el-button size="small" @click="resetClipAccel">恢复默认</el-button>
                      <el-button size="small" :disabled="!clipAccel" @click="clearClipAccel">禁用</el-button>
                    </div>
                  </SettingRow>

                  <SettingRow label="采集内容" tip="关掉的类型不再进入历史；已经记录下来的条目不受影响">
                    <div class="clip-chipgroup">
                      <span class="clip-chip" :class="{ on: clipCapture.text }" @click="toggleClipCapture('text', $event)">
                        <el-switch v-model="clipCapture.text" size="small" @change="saveClipCapture" />
                        <span>文本</span>
                      </span>
                      <span class="clip-chip" :class="{ on: clipCapture.image }" @click="toggleClipCapture('image', $event)">
                        <el-switch v-model="clipCapture.image" size="small" @change="saveClipCapture" />
                        <span>图片</span>
                      </span>
                      <span class="clip-chip" :class="{ on: clipCapture.file }" @click="toggleClipCapture('file', $event)">
                        <el-switch v-model="clipCapture.file" size="small" @change="saveClipCapture" />
                        <span>文件</span>
                      </span>
                    </div>
                  </SettingRow>
                  <SettingRow label="跳过敏感内容" tip="密码、私钥、AWS AK、API Key、JWT 等识别到时不写入历史" tip-after>
                    <el-switch v-model="clipSkipSensitive" @change="saveClipSkip" />
                  </SettingRow>
                </div>
                <div class="clip-col">
                  <div class="clip-divider clip-divider--col" aria-hidden="true"></div>
                  <SettingRow label="历史上限" tip="超出后淘汰最旧的非置顶条目，置顶永久保留" tip-after>
                    <el-select v-model="clipMaxItems" style="width: 120px" @change="saveClipMax">
                      <el-option :value="200" label="200 条" />
                      <el-option :value="500" label="500 条" />
                      <el-option :value="1000" label="1000 条" />
                    </el-select>
                  </SettingRow>
                  <SettingRow label="保留时长" tip="超期未置顶的条目会被清理（启动时 + 每小时一次），置顶永久保留；默认「永久」= 不自动删任何记录" tip-after>
                    <el-select v-model="clipRetentionDays" style="width: 120px" @change="saveClipRetention">
                      <el-option :value="0" label="永久" />
                      <el-option :value="7" label="7 天" />
                      <el-option :value="30" label="30 天" />
                      <el-option :value="90" label="90 天" />
                    </el-select>
                  </SettingRow>

                  <div class="clip-divider" aria-hidden="true"></div>

                  <!-- 跨设备同步（2026-12-10,P0）：与验证码中继共用同一份配对令牌；开启会把
                       本地剪贴板送出本机，所以默认关闭且必须显式选择。远端条目只进历史面板
                       不自动改写本机剪贴板 —— 用户手动粘贴才写回。 -->
                  <SettingRow label="跨设备同步" tip="开启后，与本机后端配对的其它设备（如手机）复制的内容会出现在历史面板里；远端条目不自动改写本机剪贴板" tip-after>
                    <el-switch v-model="clipSyncEnabled" @change="saveClipSyncEnabled" />
                  </SettingRow>
                  <template v-if="clipSyncEnabled">
                    <SettingRow label="同步端点" tip="默认使用本机后端；手机与电脑共用同一后端时留空即可，指向对端节点时填 http://IP:端口">
                      <el-input v-model="clipSyncEndpoint" placeholder="留空 = 本机后端" style="width: 240px" @change="saveClipSyncEndpoint" />
                    </SettingRow>
                    <SettingRow label="配对令牌" tip="与「手机验证码中继」共用同一份令牌，两端一致才能互通">
                      <div class="clip-btn-row">
                        <el-input v-model="clipSyncPairToken" placeholder="从对端设置页复制" show-password style="width: 180px" @change="saveClipSyncToken" />
                        <el-button size="small" @click="fillClipSyncToken">一键填充</el-button>
                      </div>
                    </SettingRow>
                    <SettingRow label="跳过敏感内容" tip="同步推送同样跳过密码、私钥、API Key 等敏感内容" tip-after>
                      <el-switch v-model="clipSyncSkipSensitive" @change="saveClipSyncSkip" />
                    </SettingRow>
                    <div class="clip-actions">
                      <span class="clip-hint">{{ clipSyncStatusText }}</span>
                      <el-button size="small" plain @click="clearClipSyncPool">清空同步池</el-button>
                      <el-button size="small" plain @click="resetClipSyncToken">重置令牌</el-button>
                    </div>
                  </template>
                </div>
              </div>
              <div class="clip-actions">
                <el-button size="small" type="primary" plain @click="openClipPanel">打开剪贴板面板</el-button>
                <span class="clip-hint">单条快捷键：面板里右键条目 →「单条快捷键…」</span>
              </div>
            </div>
          </template>
        </div>
      </el-tab-pane>
      <!-- 独立管理页同时承接两种入口：直接 pane 子页，以及移动端“模型与智能 / 工具与连接”
           分组内的子分页。后者之前沿用 isPaneMode 门控，条件为假导致整页空白。 -->
      <el-tab-pane
        v-if="isPaneMode || (pageShell && !!mobileGroup)"
        label="模型服务"
        name="models"
        lazy
      >
        <div class="settings-feature-pane is-feature-models">
          <ModelsPanel />
        </div>
      </el-tab-pane>
      <el-tab-pane
        v-if="isPaneMode || (pageShell && !!mobileGroup)"
        label="智能体"
        name="agents"
        lazy
      >
        <div class="settings-feature-pane is-feature-agents">
          <AgentsPanel />
        </div>
      </el-tab-pane>
      <el-tab-pane
        v-if="isPaneMode || (pageShell && !!mobileGroup)"
        label="技能"
        name="skills"
        lazy
      >
        <div class="settings-feature-pane is-feature-skills">
          <LocalSkillMarketPanel />
        </div>
      </el-tab-pane>
      <el-tab-pane
        v-if="isPaneMode || (pageShell && !!mobileGroup)"
        label="工具与连接"
        name="tools"
        lazy
      >
        <div class="settings-feature-pane is-feature-tools">
          <ToolMarketPanel />
        </div>
      </el-tab-pane>
      <el-tab-pane
        v-if="isPaneMode || (pageShell && !!mobileGroup)"
        label="功能入口"
        name="features"
        lazy
      >
        <div class="mobile-feature-pane">
          <div v-if="mobileFeatureEntries.length" class="mobile-feature-list">
            <button
              v-for="entry in mobileFeatureEntries"
              :key="entry.route"
              type="button"
              class="mobile-feature-row"
              @click="openMobileFeature(entry.route)"
            >
              <span class="mobile-feature-icon">
                <el-icon :size="18"><component :is="resolvePluginIcon(entry.icon)" /></el-icon>
              </span>
              <span class="mobile-feature-copy">
                <strong>{{ entry.label }}</strong>
                <small>{{ entry.desc || '已启用的扩展工作台' }}</small>
              </span>
              <el-icon :size="14" class="mobile-feature-arrow"><ArrowRight /></el-icon>
            </button>
          </div>
          <EmptyState v-else compact title="当前没有可用的扩展工作台，可在设置中启用" class="mobile-feature-empty" />
          <button type="button" class="mobile-feature-manage" @click="router.push('/plugins')">
            <span class="mobile-feature-icon is-manage">
              <el-icon :size="18"><Grid /></el-icon>
            </span>
            <span class="mobile-feature-copy">
              <strong>插件管理</strong>
              <small>查看、启用或停用已安装插件</small>
            </span>
            <el-icon :size="14" class="mobile-feature-arrow"><ArrowRight /></el-icon>
          </button>
        </div>
      </el-tab-pane>
      <el-tab-pane label="皮肤" name="skin" lazy>
        <div class="skin-page">
          <div class="skin-page-tip">主题色与皮肤独立选择 —— 主题色决定按钮/链接/强调色，皮肤决定壁纸/玻璃/边框风格。可只选主题色（纯调色板），也可主题色 + 皮肤任意组合。</div>

          <div class="skin-section">
            <div class="skin-section-label">主题色</div>
            <div class="theme-grid">
              <div
                v-for="t in themes"
                :key="t.value"
                :class="['theme-chip', { active: settingsStore.settings.palette === t.value }]"
                :style="{ '--chip-color': t.color }"
                @click="setPalette(t.value)"
              >
                <div class="theme-dot"></div>
                <span>{{ t.label }}</span>
              </div>
            </div>
          </div>

          <div class="skin-section">
            <div class="skin-section-label">内置系列皮肤 <span class="skin-section-hint">（成套换肤：壁纸 + 菜单 + 代码模式 + 浏览器外壳 + 弹窗/输入框/按钮/列表纹理，选中后自动搭配同色主题）</span></div>
            <div class="skin-grid">
              <div
                v-for="bs in builtinSeries"
                :key="bs.id"
                :class="['skin-card', { active: settingsStore.settings.skin === bs.id }]"
                @click="setBuiltinSeries(bs)"
              >
                <img class="skin-thumb" :src="bs.preview" :alt="bs.name" loading="lazy" />
                <div class="skin-card-body">
                  <span class="skin-name">{{ bs.name }}</span>
                  <span class="skin-src builtin-tag">内置</span>
                </div>
                <div v-if="settingsStore.settings.skin === bs.id" class="skin-active-badge">使用中</div>
              </div>
            </div>
          </div>

          <div class="skin-section">
            <div class="skin-section-label">皮肤 <span class="skin-section-hint">（插件皮肤包；不选则纯调色板模式）</span></div>
            <div class="skin-grid">
              <div
                :class="['skin-card', 'skin-card-none', { active: !settingsStore.settings.skin }]"
                @click="setSkin('')"
              >
                <div class="skin-thumb-none"><span>纯调色板</span></div>
                <div class="skin-card-body"><span class="skin-name">无皮肤</span></div>
                <div v-if="!settingsStore.settings.skin" class="skin-active-badge">使用中</div>
              </div>
            </div>
            <div v-for="cat in skinCategories" :key="cat" class="skin-cat">
              <div class="skin-cat-label">{{ cat }}</div>
              <div class="skin-grid">
                <div
                  v-for="s in skinsByCategory(cat)"
                  :key="s.id"
                  :class="['skin-card', { active: settingsStore.settings.skin === s.id }]"
                  @click="setSkin(s.id)"
                >
                  <img class="skin-thumb" :src="skinPreviewUrl(s)" :alt="s.name" loading="lazy" />
                  <div class="skin-card-body">
                    <span class="skin-name">{{ s.name }}</span>
                    <span
                      class="skin-src"
                      title="下载源码包（壁纸 + manifest + 自定义说明），二改后打成 .yzp 可作为自定义皮肤安装"
                      @click.stop="downloadSkinSource(s)"
                    >源码包</span>
                  </div>
                  <div v-if="settingsStore.settings.skin === s.id" class="skin-active-badge">使用中</div>
                </div>
              </div>
            </div>
          </div>
          <div v-if="!allSkins.length" class="skin-empty">
            更多皮肤以插件形式提供，可在「插件管理」安装 .yzp 皮肤包（上方内置系列开箱即用）
          </div>
        </div>
      </el-tab-pane>
      <el-tab-pane label="数据" name="data" lazy>
        <div class="data-section">
          <el-button @click="exportData" :icon="Download">导出全部数据</el-button>
          <el-button @click="triggerImport" :icon="Upload">导入备份数据</el-button>
          <input ref="fileInput" type="file" accept=".json" style="display:none" @change="importData" />
          <el-button type="danger" @click="clearCache" :icon="Delete">清空缓存</el-button>
        </div>
      </el-tab-pane>
      <el-tab-pane label="卡包" name="m1wallet" lazy>
        <M1CardWallet />
      </el-tab-pane>
      <el-tab-pane label="工具钩子" name="userhooks" lazy>
        <UserHooksPanel />
      </el-tab-pane>
      <!-- pane 模式（独立设置子页直取分区）下，embedded 不再隐藏这三页。 -->
      <el-tab-pane v-if="!embedded || isPaneMode" label="记忆管理" name="memory" lazy>
        <MemoryManage />
      </el-tab-pane>
      <!-- 本机 IP 管理（2026-10-17）：选定"默认对外 IP"，所有带 IP 的链接统一用它。
           后端本就绑定 0.0.0.0（所有网卡），这里解决的是"一台机器有多个 IP，复制哪一个给别人"——
           尤其 vEthernet(Hyper-V) / VMware / VPN 虚拟网卡的地址对方根本连不上。 -->
      <el-tab-pane v-if="canViewSystemSettings && (!embedded || isPaneMode)" label="本机 IP" name="localip" lazy>
        <div class="lan-section">
          <p class="lan-tip">
            后端已绑定所有网卡（0.0.0.0），下列地址均可被同网设备访问。选定默认 IP 后，
            Web 服务地址、「商城服务端」连接地址、「短信验证码」上报地址都会换成它。
          </p>
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px">
            <span class="lan-section-label" style="font-weight: 600">默认对外 IP</span>
            <span style="display: inline-flex; gap: 8px">
              <el-button size="small" :loading="lanLoading" @click="loadLanIps">刷新</el-button>
              <el-button size="small" :disabled="!hasManualLanIp" @click="defaultLanIp = ''">恢复自动</el-button>
            </span>
          </div>
          <EmptyState v-if="lanIps.length === 0 && !lanLoading" compact title="未检测到局域网 IP（可能未连接网络）" class="lan-empty" />
          <el-radio-group v-else v-model="defaultLanIp" class="lan-ip-radio-group">
            <div v-for="ip in lanIps" :key="ip.address" class="lan-ip-row" :class="{ virtual: isVirtualNic(ip.name) }">
              <el-radio :value="ip.address">
                <code class="lan-ip-addr">{{ ip.address }}</code>
              </el-radio>
              <span class="lan-iface">{{ ip.name }}</span>
              <el-tag v-if="isVirtualNic(ip.name)" size="small" type="info">虚拟网卡</el-tag>
              <el-tag v-else size="small" type="success">物理网卡</el-tag>
              <el-tag v-if="ip.address === preferredLanIp" size="small" type="warning">当前默认</el-tag>
            </div>
          </el-radio-group>
          <div class="lan-ip-preview">
            <div class="lan-ip-preview-row">
              <span class="lan-ip-preview-label">Web 服务地址</span>
              <code>{{ webServiceUrl }}</code>
              <el-tag v-if="webServed === false" size="small" type="danger">当前模式不可用</el-tag>
            </div>
            <div class="lan-ip-preview-row">
              <span class="lan-ip-preview-label">商城服务端连接地址</span>
              <code>{{ connectUrl }}</code>
            </div>
            <div class="lan-ip-preview-row">
              <span class="lan-ip-preview-label">短信验证码上报地址</span>
              <code>{{ smsUpstreamUrl }}</code>
            </div>
          </div>
        </div>
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings && (!embedded || isPaneMode)" label="商城服务端" name="marketplace" lazy>
        <div class="settings-form">
          <SettingRow label="启用商城服务端" tip="开启后其他言智节点可连接本节点获取工具/Skill/智能体" tip-after>
            <el-switch v-model="mpEnabled" @change="onMpToggle" />
          </SettingRow>
          <SettingRow label="连接地址">
            <div class="connect-url-box">
              <code>{{ connectUrl }}</code>
              <el-button size="small" text @click="copyUrl">复制</el-button>
            </div>
          </SettingRow>
          <SettingRow label="认证方式">
            <el-select v-model="mpAuthType" style="width: 200px" @change="onMpAuthChange">
              <el-option label="无认证" value="none" />
              <el-option label="Bearer Token" value="bearer" />
              <el-option label="API Key" value="api-key" />
            </el-select>
          </SettingRow>
          <SettingRow v-if="mpAuthType !== 'none'" label="凭证">
            <el-input v-model="mpAuthValue" :placeholder="mpAuthType === 'bearer' ? '输入 Token' : '输入 API Key'" style="width: 280px" @blur="onMpAuthChange" />
          </SettingRow>
          <SettingRow label="端口" tip="默认 3001。Electron 下端口由启动环境固定，此处只作为对外展示的连接端口；要真正换端口请用 YANZHI_API_PORT 环境变量并重启" tip-after>
            <el-input-number v-model="mpPort" :min="1024" :max="65535" style="width: 180px" @change="onMpPortChange" />
          </SettingRow>
        </div>
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings && (!embedded || isPaneMode)" label="局域网访问" name="lan" lazy>
        <div class="lan-section">
          <p class="lan-tip">局域网内其他设备（手机 / 电脑）可用浏览器访问本节点的 Web 界面，数据与本机共享同一后端。默认 IP 在「本机 IP」分区设定。</p>
          <!-- dev 模式不托管前端（server/index.ts resolveWebDist 的 ③ 分支）：此时打开
               根路径会得到 Cannot GET /，而 API 类路径全部正常。
               ★ 只在这一种确切状态才提示（webServed===false），未知/可用都不显示，
                 避免把"加载中"渲染成"不可用"造成误报。 -->
          <p v-if="webServed === false" class="lan-web-warn">
            当前运行模式未托管 Web 前端：上面的「打开浏览器」会显示 Cannot GET /（API 类地址不受影响，商城服务端 / 短信验证码照常可用）。局域网访问 Web 界面请使用打包版。
          </p>
          <EmptyState v-if="lanIps.length === 0 && !lanLoading" compact title="未检测到局域网 IP（可能未连接网络）" class="lan-empty" />
          <div v-else class="lan-list">
            <div v-for="ip in lanIps" :key="ip.address" class="lan-item">
              <div class="lan-url-box">
                <code>{{ 'http://' + ip.address + ':' + lanPort }}</code>
                <span class="lan-iface">{{ ip.name }}</span>
                <el-tag v-if="isVirtualNic(ip.name)" size="small" type="info">虚拟网卡</el-tag>
                <el-tag v-if="ip.address === preferredLanIp" size="small" type="warning">默认</el-tag>
              </div>
              <div class="lan-actions">
                <el-button size="small" @click="copyLanUrl(ip.address)">复制</el-button>
                <el-button size="small" type="primary" @click="openLan(ip.address)">打开浏览器</el-button>
              </div>
            </div>
          </div>
        </div>
        <!-- 节点发现：扫描同网段其他言智节点。移动端一键设为后端（经本端后端扫描，避开 WebView 混合内容拦截） -->
        <div class="lan-section" style="margin-top: 16px">
          <div style="display: flex; align-items: center; justify-content: space-between">
            <p class="lan-tip" style="margin: 0">扫描同网段（/24）内、端口 {{ lanPort }} 上的其他言智节点。移动端可一键设为后端；桌面 / Web 可复制地址用于商城源或节点互聊。</p>
            <el-button size="small" :loading="nodeScanning" style="margin-left: 12px; flex-shrink: 0" @click="scanLanNodes">扫描节点</el-button>
          </div>
          <div v-if="lanNodes.length > 0" class="lan-list">
            <div v-for="n in lanNodes" :key="n.ip + ':' + n.port" class="lan-item">
              <div class="lan-url-box">
                <code>{{ 'http://' + n.ip + ':' + n.port }}</code>
                <span class="lan-iface">{{ n.isSelf ? '本机' : '言智节点' }}</span>
              </div>
              <div class="lan-actions">
                <el-button v-if="isCapacitor" size="small" type="primary" @click="useNodeAsBackend(n)">设为后端</el-button>
                <el-button size="small" @click="copyNodeUrl(n)">复制</el-button>
              </div>
            </div>
          </div>
          <EmptyState
            v-else-if="!nodeScanning && nodeScanDone"
            compact
            :title="`未发现其他言智节点（确认对方已启动、与本机同网段且端口为 ${lanPort}）`"
            class="lan-empty"
          />
        </div>
        <!-- 远程控制（remote-control 插件）：授权码展示/换码/自定义。
             授权码只回给带 host key 的请求（见插件 /status 实现），控制端页面拿不到。 -->
        <div class="lan-section" style="margin-top: 16px">
          <p class="lan-tip">远程控制：手机 / 局域网浏览器打开下方地址，输入授权码即可实时观看并操作本机；新设备首次连接需在本机确认（可信任后免确认）。Ctrl+Alt+Esc 急停。</p>
          <template v-if="rcEnabled">
            <div class="rc-card-box">
              <div class="rc-line">
                <span class="rc-k">授权码</span>
                <code class="rc-v rc-v-code">{{ rcCode || '—' }}</code>
                <el-button size="small" @click="rotateRcCode">换一个</el-button>
                <el-button size="small" @click="copyRcInvite">复制邀请</el-button>
              </div>
              <div class="rc-line">
                <span class="rc-k">控制端地址</span>
                <code class="rc-v">{{ preferredLanIp ? `http://${preferredLanIp}:${lanPort}/remote` : '—（未检测到局域网 IP）' }}</code>
              </div>
              <div class="rc-line rc-qr-line">
                <span class="rc-k">手机扫码</span>
                <img v-if="rcQrUrl" :src="rcQrUrl" class="rc-qr" alt="控制端地址二维码" />
                <span v-else class="rc-muted">—</span>
                <el-button size="small" type="primary" plain @click="openRemotePage">打开控制页</el-button>
              </div>
              <div class="rc-line">
                <span class="rc-k">自定义授权码</span>
                <el-input v-model="rcCustom" size="small" style="width: 170px" placeholder="6-16 位（不含 0/1/i/l/o）" />
                <el-button size="small" :disabled="!rcCustom.trim()" @click="applyRcCustom">使用</el-button>
              </div>
              <div class="rc-line rc-muted">
                <span class="rc-k">通道</span>
                <span>{{ rcMode === 'webrtc-capable' ? 'WebRTC 低延迟（本机界面已就绪）' : 'JPEG 兼容模式' }}</span>
              </div>
            </div>
          </template>
          <EmptyState v-else compact title="remote-control 插件未启用：在「插件管理」页开启后可使用远程控制" class="lan-empty" />
        </div>
      </el-tab-pane>
      <!-- 共享服务（2026-11-08）：仅 Electron 完整版（有本机后端）可见 —— 壳/Web/移动端不显示 -->
      <el-tab-pane v-if="canViewSystemSettings && (!embedded || isPaneMode) && isDesktopHost" label="共享服务" name="shared" lazy>
        <div class="lan-section">
          <p class="lan-tip">把本机当共享主机：同事安装网络版客户端（下方导出）后连到本机后端使用，聊天/远控等功能与本机一致，数据存在本机、按账号隔离。</p>
          <div class="shared-row">
            <div class="shared-row-main">
              <div>共享服务模式</div>
              <div class="shared-muted">{{ sharedAuthMulti ? 'multi：多用户模式，同事需账号登录' : 'guest：本地单机（默认，无登录）' }}</div>
            </div>
            <el-switch
              :model-value="sharedAuthMulti"
              :disabled="sharedInfo?.authModeLocked"
              @change="toggleSharedMode"
            />
          </div>
          <div v-if="sharedAuthMulti" class="shared-row">
            <el-button size="small" type="primary" plain @click="goAdminUsers">管理用户</el-button>
            <span class="shared-muted">在管理后台创建同事账号、分配角色与权限</span>
          </div>
          <div class="shared-row">
            <div class="shared-row-main">
              <div>同事连接地址</div>
              <code class="shared-code">{{ sharedConnectUrl || '—（未检测到局域网 IP，请在「本机 IP」分区检查）' }}</code>
            </div>
            <el-button size="small" :disabled="!sharedConnectUrl" @click="copyText(sharedConnectUrl, '已复制连接地址')">复制</el-button>
          </div>
          <div class="shared-row">
            <div class="shared-row-main">
              <div>Windows 防火墙（端口 {{ sharedInfo?.apiPort ?? '—' }}）</div>
              <div class="shared-muted">{{ fwExists ? '已放行，同事可以连入' : '未放行时同事将连不上本机后端' }}</div>
            </div>
            <el-tag v-if="firewallKnown" size="small" :type="fwExists ? 'success' : 'warning'">{{ fwExists ? '已放行' : '未放行' }}</el-tag>
            <el-button v-if="firewallKnown && !fwExists" size="small" type="primary" plain @click="allowFirewall">一键放行</el-button>
          </div>
        </div>
        <div class="lan-section" style="margin-top: 16px">
          <p class="lan-tip">导出网络版客户端：生成不含本地后端的轻量客户端（内置上方地址），发给同事解压后运行即可。同事机器上的浏览器自动化、电脑使用等能力会回连到同事自己的机器执行；文件与数据保存在本机。</p>
          <div class="shared-row">
            <div class="shared-row-main">
              <div>后端地址（内置到网络版客户端）</div>
              <el-input v-model="exportBaseDraft" size="small" style="width: 240px; margin-top: 6px" placeholder="http://192.168.x.x:3001" />
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; margin-top: 10px">
            <el-button type="primary" :loading="exporting" @click="startExport">导出网络版客户端</el-button>
            <el-button v-if="lastExportPath" @click="openExported">打开所在文件夹</el-button>
          </div>
          <div v-if="exporting && exportProgress" style="margin-top: 10px">
            <el-progress :percentage="Math.min(100, Math.max(0, exportProgress.pct || 0))" :stroke-width="8" />
            <div class="shared-muted">{{ exportProgress.detail || exportProgress.phase }}</div>
          </div>
          <div v-if="exportResultMsg" class="shared-muted" style="margin-top: 8px">{{ exportResultMsg }}</div>
          <div v-if="sharedInfo && !sharedInfo.isPackaged" class="shared-muted" style="margin-top: 8px">
            开发模式没有安装目录可导出（联调可设 YZ_EXPORT_SOURCE 指向打包产物目录）；请在打包版使用本功能。
          </div>
        </div>
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings && (!embedded || isPaneMode)" label="短信验证码" name="verification" lazy>
        <div class="sms-section">
          <p class="lan-tip">
            手机上的言智移动端收到短信后，会自动把验证码转发到本节点（需与本机同网络、在移动端开启「短信验证码转发」）。
            桌面端与智能体都可直接取用。
          </p>

          <div class="sms-card" :class="{ empty: !vcode.latest }">
            <template v-if="vcode.latest">
              <div class="sms-code">{{ vcode.latest.code }}</div>
              <div class="sms-meta">
                <span>{{ vcode.latest.sender || '未知号码' }}</span>
                <span>·</span>
                <span>{{ formatClock(vcode.latest.createdAt) }}</span>
                <span>·</span>
                <span>{{ Math.ceil(vcode.latest.remainingMs / 1000) }}s 后过期</span>
              </div>
              <div class="sms-actions">
                <el-button size="small" type="primary" @click="copyCode(vcode.latest!.code)">复制验证码</el-button>
                <el-button size="small" @click="vcode.refresh()">刷新</el-button>
              </div>
            </template>
            <template v-else>
              <div class="sms-code muted">点击「获取验证码」后在此显示状态</div>
              <div class="sms-meta">等待手机端转发…（未收到短信 / 已过期 / 移动端未开启转发）</div>
            </template>
          </div>

          <div v-if="vcode.list.length > 1" class="sms-history">
            <div class="sms-history-title">最近（未过期）</div>
            <div v-for="it in vcode.list.slice(1)" :key="it.id" class="sms-history-item">
              <code>{{ it.code }}</code>
              <span class="sms-history-meta">{{ it.sender || '—' }} · {{ Math.ceil(it.remainingMs / 1000) }}s</span>
              <el-button size="small" text @click="copyCode(it.code)">复制</el-button>
            </div>
          </div>

          <div class="sms-pair">
            <div class="sms-pair-title">移动端配对</div>
            <p class="lan-tip" style="margin: 0 0 8px">
              在手机端「设置 → 短信验证码转发」里填入下面的<b>上报地址</b>与<b>配对令牌</b>，保存后即可自动转发。
            </p>
            <SettingRow label="上报地址">
              <div class="connect-url-box">
                <code>{{ smsUpstreamUrl }}</code>
                <el-button size="small" text @click="copyText(smsUpstreamUrl, '已复制上报地址')">复制</el-button>
              </div>
            </SettingRow>
            <SettingRow label="配对令牌">
              <div class="connect-url-box">
                <code>{{ vcode.pairToken || '—' }}</code>
                <el-button size="small" text @click="copyText(vcode.pairToken, '已复制配对令牌')">复制</el-button>
              </div>
            </SettingRow>
            <div class="sms-pair-actions">
              <el-button size="small" @click="onResetPairToken">重新生成令牌</el-button>
              <el-button size="small" @click="onClearCodes">清空验证码</el-button>
            </div>
            <p class="lan-tip" style="margin: 8px 0 0">
              重新生成后，旧令牌立即失效，需在移动端重新填写。验证码仅保存在本机、约 5 分钟自动过期，不写入任何日志。
            </p>
          </div>

          <!-- 移动端（Android）：开启「接收短信并转发到本节点」 -->
          <div v-if="smsSupported" class="sms-pair">
            <div class="sms-pair-title">短信转发（本机 · Android）</div>
            <SettingRow label="开启转发" tip="开启后本机会接收短信并自动把验证码上报到上面的地址" tip-after>
              <el-switch v-model="smsForwardOn" :loading="smsForwardBusy" @change="onSmsForwardToggle" />
            </SettingRow>
            <p class="lan-tip" style="margin: 8px 0 0">
              需授予「短信」权限。部分手机（小米/华为等）需在系统设置里允许本应用自启动与后台运行，
              否则锁屏后可能收不到短信广播。
            </p>
          </div>
        </div>
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings && extensionsMode === 'on'" label="扩展管理" name="extensions" lazy>
        <BrowserExtensionsPanel />
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings" label="语音包" name="voicepack" lazy>
        <VoicePackPanel />
      </el-tab-pane>
      <!-- 宠物伴星（2026-10-28）：桌面悬浮宠物。2D 精灵图包 / 3D 模型二选一 -->
      <el-tab-pane v-if="HAS_PET_ASSETS" label="宠物" name="pet" lazy>
        <div class="settings-form">
          <SettingRow label="显示桌面宠物" tip="在桌面浮一个任务伴星，实时反映任务状态；桌面上可拖动。快捷键 Alt+P 开关，托盘菜单也可" tip-after>
            <el-switch :model-value="petStore.settings.enabled" @change="setPetEnabled" />
          </SettingRow>
          <SettingRow v-if="petHas2d && petHas3d" label="渲染方式" tip="2D 用开源精灵图宠物包；3D 用 three.js 实时渲染" tip-after>
            <el-radio-group :model-value="petStore.settings.renderer" @change="setPet({ renderer: $event })">
              <el-radio-button label="2d">2D 精灵图</el-radio-button>
              <el-radio-button label="3d">3D 模型</el-radio-button>
            </el-radio-group>
          </SettingRow>
          <SettingRow
            v-if="petStore.settings.renderer === '3d'"
            label="3D 形象"
            tip="内置一份 CC0 模型（VRoid 早期样例 Sendagaya Shino）；也可载入自己的 .vrm（VRoid Studio 导出即可），文件只在本机读取、不上传"
          >
            <div class="pet-slots">
              <el-radio-group :model-value="petStore.settings.vrmMode" @change="setPet({ vrmMode: $event })">
                <el-radio-button label="builtin">内置样例</el-radio-button>
                <el-radio-button label="custom">自定义文件</el-radio-button>
                <el-radio-button label="off">程序化素模</el-radio-button>
              </el-radio-group>
              <el-select
                v-if="petStore.settings.vrmMode === 'builtin'"
                :model-value="petStore.settings.vrmBuiltin"
                size="small"
                style="width: 168px"
                @change="setPet({ vrmBuiltin: $event })"
              >
                <el-option v-for="b in petBuiltinVrms" :key="b.id" :label="b.name" :value="b.id" />
              </el-select>
              <template v-if="petStore.settings.vrmMode === 'custom'">
                <el-button size="small" @click="pickPetVrm">{{ petVrmName || '选择 .vrm' }}</el-button>
                <el-button v-if="petStore.settings.vrmPath" size="small" text @click="setPet({ vrmPath: '' })">
                  清除
                </el-button>
              </template>
            </div>
          </SettingRow>
          <SettingRow
            v-if="petHas2d && petStore.settings.renderer === '2d'"
            label="宠物形象"
            tip="点缩略图切换；「＋ 导入」支持 GIF（逐帧循环）、单张图片，或带动作行的精灵图集（PNG/WebP）。文件只存本机。"
          >
            <PetPackPicker
              :model-value="petStore.settings.pack"
              @select="selectPack"
              @import="importOpen = true"
              @removed="onPackRemoved"
            />
          </SettingRow>
          <SettingRow label="大小" tip="拖动调整宠物整体尺寸" tip-after>
            <el-slider
              :model-value="petStore.settings.scale"
              :min="0.8"
              :max="1.6"
              :step="0.1"
              style="width: 180px"
              @change="setPet({ scale: $event })"
            />
          </SettingRow>
          <SettingRow label="半圆菜单" tip="右键宠物弹出的 6 个槽位，从左到右排列；把某个功能换到已占用的位置时两者互换，不会出现重复项" >
            <div class="pet-slots">
              <el-select
                v-for="(k, i) in petSlots"
                :key="i"
                :model-value="k"
                size="small"
                style="width: 124px"
                @change="setPetSlotAt(i, $event)"
              >
                <el-option v-for="o in petSlotOptions" :key="o.key" :label="o.label" :value="o.key" />
              </el-select>
              <el-button size="small" @click="resetPetSlots">恢复默认</el-button>
            </div>
          </SettingRow>
          <SettingRow label="待机踱步" tip="待机 9~20 秒后沿屏幕底边随便走一段，撞到屏幕边会折返；鼠标靠近、开菜单、有任务时立刻停下" tip-after>
            <el-switch :model-value="petStore.settings.walk" @change="setPet({ walk: !!$event })" />
          </SettingRow>
          <SettingRow label="活动气泡" tip="任务执行时在头顶显示「在干什么 + 文件名 / 网址」；气泡不吃鼠标，点击可穿透" tip-after>
            <el-switch :model-value="petStore.settings.bubble" @change="setPet({ bubble: !!$event })" />
          </SettingRow>
          <SettingRow label="系统通知" tip="任务完成 / 出错 / 等你输入时弹系统通知，点通知直达会话；同一会话 5 秒内只弹一条" tip-after>
            <el-select :model-value="petStore.settings.notifyMode" style="width: 170px" @change="setPet({ notifyMode: $event })">
              <el-option label="全部通知" value="all" />
              <el-option label="只留「等你输入」" value="input" />
              <el-option label="关闭" value="off" />
            </el-select>
          </SettingRow>
          <p class="lan-tip" style="margin: 4px 0 0">
            右键宠物可「逗一下」（摸摸/招手/张望/打盹/转圈/跳一跳）；待机会自己沿屏幕底边踱步，鼠标靠近即停。任务在跑、等你输入、出错时宠物会自动切状态。
          </p>
        </div>
        <PetImportDialog v-model="importOpen" @imported="onPetImported" />
      </el-tab-pane>
      <!-- 本地模型：统一安装入口（ffmpeg / yt-dlp / whisper / DiffSinger / ACE-Step / 语音包）
           ★ 2026-10-22：与 AI 的 install_resource 工具共用同一个安装实现 -->
      <el-tab-pane v-if="canViewSystemSettings" label="本地模型" name="localmodel" lazy>
        <LocalModelPanel />
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings" label="本地网关" name="gateway" lazy>
        <GatewayKeyPanel />
      </el-tab-pane>
      <el-tab-pane v-if="canViewSystemSettings" label="日志" name="logs" lazy>
        <div class="logs-tab-embed">
          <LlmLogs />
        </div>
      </el-tab-pane>
      <el-tab-pane label="关于" name="about" lazy>
        <div class="about-grid">
        <div class="about-section about-hero">
          <div class="about-brand">
            <span class="about-logo">言</span>
            <div class="about-brand-text">
              <h3>言智 <em>Yan-Zhi</em></h3>
              <span class="about-version">v{{ appVersion }}</span>
            </div>
          </div>
          <p class="about-desc">语言可控的跨端智能体平台 · 桌面 / Web / 移动三端统一</p>
          <div class="about-meta-row" style="margin-top: 8px">
            <span>新手引导</span>
            <button type="button" class="onb-replay" data-yz-id="replay-onboarding" @click="replayOnboarding">重看引导</button>
          </div>
          <div class="about-meta">
            <div class="about-meta-row"><span>开发者</span><strong>yhfysun</strong></div>
            <div class="about-meta-row">
              <span>源码</span>
              <a class="about-link" href="https://github.com/yhfysun/yan-zhi" target="_blank" rel="noopener">github.com/yhfysun/yan-zhi</a>
            </div>
            <div class="about-meta-row"><span>许可协议</span><strong>YAN-ZHI 商业授权协议（专有软件，非开源）</strong></div>
          </div>
        </div>

        <div v-if="canViewSystemSettings" class="about-section pressure-status-card">
          <div class="pressure-status-head">
            <h3>电脑资源状态</h3>
            <div class="pressure-status-actions">
              <el-button link type="primary" size="small" @click="router.push('/system-monitor')">
                监控历史
              </el-button>
              <el-button link type="primary" size="small" :loading="pressureLoading" @click="loadPressureStatus">
                刷新
              </el-button>
            </div>
          </div>
          <template v-if="pressureStatus">
            <div class="pressure-status-line">
              <el-tag :type="pressureTagType" size="small" effect="plain">{{ pressureLevelText }}</el-tag>
              <span class="about-tip">{{ pressureModeText }}</span>
            </div>
            <div class="pressure-metrics">
              <div class="pressure-metric">
                <span>CPU</span>
                <strong>{{ pressureStatus.cpuPct.toFixed(0) }}%</strong>
              </div>
              <div class="pressure-metric">
                <span>内存占用</span>
                <strong>{{ (pressureStatus.memoryUsedRatio * 100).toFixed(0) }}%</strong>
              </div>
              <div class="pressure-metric">
                <span>压力暂停任务</span>
                <strong>{{ pressureStatus.autoPausedTaskCount }}</strong>
              </div>
              <div class="pressure-metric">
                <span>每步落盘</span>
                <strong>{{ pressureStatus.checkpointEveryStep ? '已开启' : '未开启' }}</strong>
              </div>
            </div>
            <p class="about-tip">
              Warn：可用内存低于 {{ (pressureStatus.thresholds.warnMemFreeRatio * 100).toFixed(0) }}% 或 CPU ≥ {{ pressureStatus.thresholds.warnCpuPct }}%；
              Critical：可用内存低于 {{ (pressureStatus.thresholds.criticalMemFreeRatio * 100).toFixed(0) }}% 或 CPU ≥ {{ pressureStatus.thresholds.criticalCpuPct }}%。
              每 {{ pressureStatus.sampleIntervalMs / 1000 }} 秒采样<span v-if="pressureUpdatedText"> · {{ pressureUpdatedText }}</span>
            </p>
          </template>
          <p v-else-if="pressureLoadError" class="about-tip">暂时无法读取电脑资源状态，请稍后重试。</p>
          <p v-else class="about-tip">读取中…</p>
        </div>

        <div v-if="isElectronDesktop" class="about-section">
          <h3>软件更新</h3>
          <p class="about-tip">
            当前渠道：{{ updaterState?.channelLabel || updaterState?.channel || '读取中' }}
            <span v-if="updaterState?.feedUrl"> · 接口：<code class="about-code">{{ updaterState.feedUrl }}</code></span>
          </p>
          <div class="updater-server-row">
            <el-input
              v-model="updaterServerDraft"
              placeholder="https://vigorduovex.xyz 或 http://192.168.1.10:8080/update"
              clearable
              @input="updaterDraftTouched = true"
              @change="saveUpdaterServer"
            />
            <el-button v-if="updaterState?.isCustomServer" size="small" :loading="updaterSaving" @click="resetUpdaterServer">
              恢复默认
            </el-button>
          </div>
          <p class="about-tip">
            默认使用官方升级服务；支持域名、IP、端口和 URI 前缀。保存后元数据与安装包都会从该地址请求。
          </p>
          <div class="updater-status-row">
            <el-tag :type="updaterStatusType" size="small" effect="plain">{{ updaterStatusText }}</el-tag>
            <span v-if="updaterState?.update && updaterState.status !== 'not-available'" class="updater-version">
              v{{ updaterState.update.version }}
            </span>
            <span v-if="updaterState?.update?.releaseNotes" class="updater-notes">
              {{ updaterState.update.releaseNotes }}
            </span>
          </div>
          <!-- 检查失败时：原始报错收进折叠区（排障用），不弹大红横幅（2026-12-31 用户实报） -->
          <details
            v-if="updaterState?.status === 'error' && updaterState?.error"
            class="updater-error-detail"
          >
            <summary>错误详情（排障用）</summary>
            <code class="about-code">{{ updaterState.error }}</code>
          </details>
          <el-progress
            v-if="updaterState?.status === 'downloading'"
            :percentage="Math.max(0, Math.min(100, Number(updaterState.progress?.percent || 0)))"
            :stroke-width="8"
            style="margin-top: 10px"
          />
          <div class="updater-actions">
            <el-button
              v-if="updaterState?.canDownload"
              size="small"
              type="primary"
              :loading="updaterDownloading"
              @click="downloadUpdaterUpdate"
            >
              下载更新
            </el-button>
            <el-button
              v-if="updaterState?.canInstall"
              size="small"
              type="success"
              @click="installUpdaterUpdate"
            >
              立即重启安装
            </el-button>
            <el-button
              size="small"
              :loading="updaterState?.status === 'checking'"
              :disabled="!updaterState?.canCheck"
              @click="checkForUpdater()"
            >
              检查更新
            </el-button>
          </div>
          <p v-if="updaterState?.installPendingOnQuit" class="about-tip">
            更新已下载，退出应用时自动安装。
          </p>
        </div>

        <!-- 当前数据目录（2026-10-09）
             ★ 为什么放这里：dev 与安装版各自用**独立的数据目录**（有意设计，避免调试污染
               真实数据），但此前「跑在哪套数据上」完全不可见 —— 用户切运行方式后看到另一套库，
               会误判成「数据丢了 / 平台没了」（issues/双库数据隔离造成丢失误判）。本区块把这个
               答案摆出来：当前实例类型 + 数据目录路径 + 库体积，并支持一键复制路径排障。 -->
        <div v-if="canViewSystemSettings" class="about-section">
          <h3>当前数据目录</h3>
          <template v-if="dataDirInfo">
            <p class="about-tip">
              <el-tag :type="dataDirInfo.instance === 'dev' ? 'warning' : dataDirInfo.instance === 'packaged' ? 'success' : 'info'" size="small">
                {{ dataDirInfo.instance === 'dev' ? '开发实例' : dataDirInfo.instance === 'packaged' ? '安装版' : '自定义' }}
              </el-tag>
              <span style="margin-left: 8px">{{ dataDirInfo.instanceNote }}</span>
            </p>
            <p class="about-tip" style="word-break: break-all">
              目录：<code class="about-code">{{ dataDirInfo.dir }}</code>
              <el-button link type="primary" size="small" @click="copyDataDir">复制路径</el-button>
            </p>
            <p class="about-tip">数据库：{{ dataDirInfo.dbBytes ? formatBytes(dataDirInfo.dbBytes) : '（未找到 data.db）' }}</p>
          </template>
          <p v-else class="about-tip">读取中…</p>
        </div>
        </div>
      </el-tab-pane>
      </el-tabs>
      </div>
    </template>
  </MobilePageShell>
</template>

<script setup lang="ts">
import { ref, computed, defineAsyncComponent, defineComponent, h, onMounted, onBeforeUnmount, watch, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import QRCode from 'qrcode';
import appPackage from '../../../../package.json';
const props = withDefaults(defineProps<{ embedded?: boolean; pane?: string }>(), { embedded: false, pane: '' });
const embedded = computed(() => props.embedded);
const appVersion = String(appPackage.version || '未知');
/**
 * pane 模式：独立设置子页直取单个分区时传入，
 * 本组件隐藏自身 el-tabs 头、只渲染对应 pane（el-tab-pane lazy 保证未访问分区不挂载）。
 * /settings 路由页与 SettingsDrawer 的 embedded 用法不受影响（pane 为空）。
 */
const isPaneMode = computed(() => !!props.pane);

// 宠物伴星设置（2026-10-28）：配置存 localStorage（yz:pet:settings），主窗口改动经 IPC 推给宠物窗
const petStore = usePetStore();
petStore.init();
/** 本包随带的宠物资源（--pets 裁剪后可能为空 / 只有 2D / 只有 3D） */
const importOpen = ref(false);
/** 换形象时把帧宽高比一并写进设置：主进程按它算宠物窗宽度（图集帧各不相同） */
function selectPack(id: string) {
  setPet({ pack: id, packAspect: packAspectOf(id) });
}
function onPetImported(id: string) {
  setPet({ pack: id, packAspect: packAspectOf(id), renderer: '2d' });
}
function onPackRemoved(id: string) {
  if (petStore.settings.pack !== id) return;
  const first = PET_PACKS[0]?.id;
  if (first) setPet({ pack: first, packAspect: 192 / 208 });
}
// 设置页打开时同步一次用户形象（幂等）
void loadUserPacks();
const petHas3d = PET_VRM_MODELS.length > 0;
const petHas2d = PET_PACKS.length > 0;
function setPet(patch: Record<string, unknown>) {
  petStore.update(patch as never);
}
async function setPetEnabled(on: boolean) {
  petStore.update({ enabled: on });
  const api = (window as any).electronAPI?.pet;
  if (!api) return;
  try {
    if (on) await api.open();
    else await api.close();
  } catch {
    /* 非桌面端或窗口已关：忽略 */
  }
}

/** 3D 内置形象清单（都是 CC0 的 VRoid 早期样例） */
const petBuiltinVrms = PET_VRM_MODELS.map((v) => ({ id: v.id, name: v.label }));

/** 半圆菜单槽位：设置页与宠物窗读同一份注册表（store 里的 PET_SLOT_DEFS） */
const petSlotOptions = Object.entries(PET_SLOT_DEFS).map(([key, label]) => ({ key, label }));
const petSlots = computed(() => {
  const s = petStore.settings.slots;
  return Array.isArray(s) && s.length ? s : PET_SLOT_DEFAULTS;
});
function setPetSlotAt(i: number, key: string) {
  setPet({ slots: setPetSlot(petSlots.value, i, key) });
}
function resetPetSlots() {
  setPet({ slots: [...PET_SLOT_DEFAULTS] });
}

/** 3D 形象：弹系统文件选择框，只把路径存进设置（字节由主进程读给宠物窗） */
const petVrmName = computed(() => {
  const p = petStore.settings.vrmPath || '';
  return p ? p.split(/[\/]/).pop() || p : '';
});
async function pickPetVrm() {
  const api = (window as any).electronAPI?.pet;
  if (!api?.pickVrm) {
    ElMessage.warning('仅桌面端支持选择本地模型');
    return;
  }
  const r = await api.pickVrm();
  if (r?.ok && r.path) setPet({ vrmMode: 'custom', vrmPath: r.path });
  else if (r && !r.canceled) ElMessage.error(r.msg || '选择失败');
}
import { Download, Delete, Upload, Sunny, Moon, ArrowRight, Setting, Brush, DataLine, MagicStick, Link, InfoFilled, Monitor, Cpu, Iphone, Grid } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { resetOnboarding } from '../utils/onboarding';
import { useAuthStore } from '../stores/auth';
import { getEffectiveServerBase, getBakedServerBase, getServerBase, setServerBase, isShellMode } from '../api/client';
import {
  POOL_SLOTS, POOL_LABELS, MODEL_ROUTING_OPTIONS, groupModelsForSlot, poolModelsOf, poolOptionLabel,
} from '../utils/model-pools';
import type { ModelPools } from '@yan-zhi/shared';
import { parseNetworkIpResponse, pickDefaultLanIp, sortLanIps, isVirtualNic } from '../utils/lanIp';
import { useSettingsStore, usePlatformStore, useModelPoolStore, useCostStore } from '../stores';
import { useLicenseStore, EDITION_LABELS } from '../stores/license';
import { usePetStore, PET_SLOT_DEFS, PET_SLOT_DEFAULTS, setPetSlot } from '../stores/pet';
import { useWellbeingStore } from '../stores/wellbeing';
import { loadUserPacks, packAspectOf } from '../components/pet/user-packs';
import EmptyState from '../components/common/EmptyState.vue';
import PetPackPicker from '../components/pet/PetPackPicker.vue';
import PetImportDialog from '../components/pet/PetImportDialog.vue';
import { PET_PACKS, PET_VRM_MODELS, HAS_PET_ASSETS } from '../components/pet/pet-assets';
import { usePluginStore } from '../stores/plugin';
import { allModeDefs } from '../stores/mode';
import { resolvePluginIcon } from '../plugin-icons';
import { useToolsStore } from '../stores/tools';
import { useVerificationStore } from '../stores/verification';
import MobilePageShell from '../components/common/MobilePageShell.vue';
import SettingRow from '../components/common/SettingRow.vue';
import DesignStudioModelSettings from '../components/design-studio/DesignStudioModelSettings.vue';
import { useMobileShell } from '../composables/useMobileShell';
import { pluginWindowHotkeyRows, syncPluginWindowHotkeys, type PluginWindowHotkeyRow } from '../composables/pluginWindowHotkeys';

/** 四段式骨架头仅在「移动外壳 + /settings 独立路由页」渲染：
 *  抽屉内嵌（embedded）与独立子页 pane 用法保持原布局，桌面端完全不变 */
const isMobileShellSettings = useMobileShell();
const pageShell = computed(() => isMobileShellSettings.value && !props.embedded && !props.pane);
/** 骨架头上的主题快捷切换（顶栏被骨架页替代后的补位入口） */
function toggleThemeQuick() {
  settingsStore.update({ darkMode: !settingsStore.settings.darkMode });
}
import type { ThemeName } from '../stores/settings';
import { api, API_BASE, buildRequestHeaders, isCapacitor, isElectron, getMobileApiBase, setMobileApiBase, withMediaAuthQuery } from '../api/client';
import MemoryManage from '../components/memory/MemoryManage.vue';
import LlmLogs from './LlmLogs.vue';
import VoicePackPanel from '../components/VoicePackPanel.vue';
import LocalModelPanel from '../components/LocalModelPanel.vue';
import GatewayKeyPanel from '../components/settings/GatewayKeyPanel.vue';
import UserHooksPanel from '../components/settings/UserHooksPanel.vue';
import M1CardWallet from '../components/learning/M1CardWallet.vue';
import BrowserExtensionsPanel from '../components/settings/BrowserExtensionsPanel.vue';

const SettingsFeatureLoading = defineComponent({
  name: 'SettingsFeatureLoading',
  render: () => h('div', { class: 'settings-feature-loading', role: 'status', 'aria-live': 'polite' }, [
    h('span', { class: 'settings-feature-spinner', 'aria-hidden': 'true' }),
    h('span', '正在加载管理页面…'),
  ]),
});
const defineSettingsFeaturePanel = (loader: () => Promise<any>) => defineAsyncComponent({
  loader,
  loadingComponent: SettingsFeatureLoading,
  delay: 0,
});
const ModelsPanel = defineSettingsFeaturePanel(() => import('./Models.vue'));
const AgentsPanel = defineSettingsFeaturePanel(() => import('./Agents.vue'));
const LocalSkillMarketPanel = defineSettingsFeaturePanel(() => import('./skill-market/LocalSkillMarket.vue'));
const ToolMarketPanel = defineSettingsFeaturePanel(() => import('./ToolMarket.vue'));

const settingsStore = useSettingsStore();
const isElectronDesktop = isElectron;
const updaterState = ref<any>(null);
const updaterServerDraft = ref('');
const updaterDraftTouched = ref(false);
const updaterSaving = ref(false);
const updaterDownloading = ref(false);
let offUpdaterState: (() => void) | null = null;

function updaterApi() {
  return (window as any).electronAPI?.updater;
}

function applyUpdaterResult(result: any) {
  const state = result && result.state ? result.state : result;
  if (!state || typeof state !== 'object') return null;
  updaterState.value = state;
  if (!updaterDraftTouched.value && typeof state.serverUrl === 'string') {
    updaterServerDraft.value = state.serverUrl;
  }
  return state;
}

const updaterStatusText = computed(() => {
  const state = updaterState.value;
  if (!state) return '读取中';
  switch (state.status) {
    case 'idle': return '等待检查';
    case 'checking': return '正在检查更新';
    case 'available': return '发现新版本';
    case 'downloading': return '正在下载更新';
    case 'downloaded': return '更新已下载';
    case 'not-available': return '当前已是最新版本';
    case 'error': return friendlyUpdaterError(state.error);
    case 'disabled': return state.error ? friendlyUpdaterError(state.error) : '当前环境不支持自动更新';
    default: return state.status || '未知状态';
  }
});

/**
 * 把 electron-updater 的原始报错翻译成一句人话（2026-12-31 用户实报：
 * 「Cannot find channel "latest" … HttpError 404 … Headers {…}」整段大红横幅）。
 * 渠道 404 = 服务端还没发布该渠道的更新元数据，属于正常状态而非故障；
 * 原始报错保留在「错误详情」折叠区里供排障。
 */
function friendlyUpdaterError(raw?: string | null): string {
  const text = String(raw || '').trim();
  if (!text) return '检查更新失败';
  if (/cannot find channel/i.test(text) && /404/.test(text)) {
    return '当前渠道暂无更新元数据（服务端 404）：该渠道还没有发布更新包';
  }
  if (/HttpError|status code/i.test(text) && /40[134]/.test(text)) {
    return '升级服务拒绝访问（服务端 4xx）：请检查地址与鉴权配置';
  }
  if (/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|fetch failed|network/i.test(text)) {
    return '无法连接升级服务：请检查网络或升级地址';
  }
  if (/timeout|timed?\s?out/i.test(text)) {
    return '升级服务响应超时：请稍后重试';
  }
  const line = text.split(/\r?\n/)[0] || text;
  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

const updaterStatusType = computed<'success' | 'warning' | 'info' | 'danger'>(() => {
  const status = updaterState.value?.status;
  if (status === 'error') return 'danger';
  if (status === 'available' || status === 'downloading') return 'warning';
  if (status === 'downloaded' || status === 'not-available') return 'success';
  return 'info';
});

async function loadUpdaterState() {
  const api = updaterApi();
  if (!api?.getState) return;
  try {
    applyUpdaterResult(await api.getState());
  } catch { /* 旧版 preload 无此 IPC 时保持隐藏状态 */ }
}

async function checkForUpdater(showMessage = true) {
  const api = updaterApi();
  if (!api?.check) return;
  const result = await api.check();
  const state = applyUpdaterResult(result);
  if (!showMessage) return;
  if (result?.ok && state?.status === 'not-available') ElMessage.success('当前已是最新版本');
  else if (result?.ok && state?.status === 'available') ElMessage.info(`发现新版本 v${state.update?.version || ''}`);
  else if (!result?.ok) ElMessage.warning(friendlyUpdaterError(result?.error || state?.error));
}

async function saveUpdaterServer() {
  const api = updaterApi();
  if (!api?.setServerUrl) {
    ElMessage.warning('当前版本不支持配置升级地址');
    return;
  }
  updaterSaving.value = true;
  try {
    const result = await api.setServerUrl(updaterServerDraft.value);
    const state = applyUpdaterResult(result);
    if (!result?.ok) {
      ElMessage.warning(friendlyUpdaterError(result?.error || state?.error) || '升级地址格式不正确');
      return;
    }
    updaterDraftTouched.value = false;
    updaterServerDraft.value = state?.serverUrl || result?.normalized || updaterServerDraft.value;
    await checkForUpdater(false);
  } catch (e: any) {
    ElMessage.error(e?.message || '保存升级地址失败');
  } finally {
    updaterSaving.value = false;
  }
}

async function resetUpdaterServer() {
  const api = updaterApi();
  if (!api?.resetServerUrl) return;
  updaterSaving.value = true;
  try {
    const result = await api.resetServerUrl();
    const state = applyUpdaterResult(result);
    if (!result?.ok) {
      ElMessage.warning(friendlyUpdaterError(result?.error || state?.error) || '恢复默认地址失败');
      return;
    }
    updaterDraftTouched.value = false;
    ElMessage.success('已恢复官方升级地址');
  } finally {
    updaterSaving.value = false;
  }
}

async function downloadUpdaterUpdate() {
  const api = updaterApi();
  if (!api?.download) return;
  updaterDownloading.value = true;
  try {
    const result = await api.download();
    const state = applyUpdaterResult(result);
    if (!result?.ok && state?.status !== 'downloaded') {
      ElMessage.warning(friendlyUpdaterError(result?.error || state?.error) || '下载更新失败');
    }
  } finally {
    updaterDownloading.value = false;
  }
}

async function installUpdaterUpdate() {
  const api = updaterApi();
  if (!api?.install) return;
  try {
    await ElMessageBox.confirm(
      '安装更新会关闭当前窗口并重启应用，正在运行的任务会先收到退出信号。确认现在安装？',
      '安装更新',
      { type: 'warning', confirmButtonText: '立即安装', cancelButtonText: '稍后' },
    );
  } catch {
    return;
  }
  const result = await api.install();
  if (!result?.ok) {
    ElMessage.warning(friendlyUpdaterError(result?.error || result?.state?.error) || '启动更新安装器失败');
  }
}

const browserDownloadDir = ref('');
const browserDownloadDirBusy = ref(false);
let offBrowserDownloadDirChanged: (() => void) | null = null;
const platformStore = usePlatformStore();
const modelPoolStore = useModelPoolStore();
const pluginStore = usePluginStore();
const toolsStore = useToolsStore();
const vcode = useVerificationStore();
const authStore = useAuthStore();
const licenseStore = useLicenseStore();
const wellbeingStore = useWellbeingStore();

interface MobileFeatureEntry {
  route: string;
  label: string;
  desc: string;
  icon: string;
  order: number;
}

const mobileFeatureEntries = computed<MobileFeatureEntry[]>(() => {
  const modeRoutes = new Set([
    ...allModeDefs.value.map((def) => def.route),
    '/chat',
    '/office',
    '/remote',
    '/plugins',
  ]);
  const seen = new Set<string>();
  const entries: MobileFeatureEntry[] = [];
  for (const plugin of pluginStore.enabledPlugins) {
    for (const item of plugin.manifest.contributes?.sidebar || []) {
      const route = String(item.route || '').trim();
      const when = String(item.when || 'all');
      if (!route || route === '/' || route.startsWith('/admin/') || seen.has(route) || modeRoutes.has(route)) continue;
      if (when !== 'all' && when !== 'mobile') continue;
      seen.add(route);
      entries.push({
        route,
        label: String(item.label || plugin.manifest.name || route),
        desc: String(item.desc || plugin.manifest.description || ''),
        icon: String(item.icon || ''),
        order: Number(item.order) || 100,
      });
    }
  }
  return entries.sort((a, b) => a.order - b.order);
});
const breakReminderSaving = ref(false);
async function updateBreakReminderEnabled(value: string | number | boolean): Promise<void> {
  if (breakReminderSaving.value) return;
  breakReminderSaving.value = true;
  try {
    await wellbeingStore.savePreferences({ enabled: value === true });
  } finally {
    breakReminderSaving.value = false;
  }
}
const canViewSystemSettings = computed(() => !authStore.authRequired || authStore.isSuperAdmin);
const licenseEditionLabel = computed(() => {
  const key = licenseStore.edition || licenseStore.buildEdition || '';
  return key ? (EDITION_LABELS[key] || key) : '当前版本';
});
const SYSTEM_SETTINGS_TABS = new Set([
  'localip', 'marketplace', 'lan', 'shared', 'verification', 'extensions',
  'voicepack', 'localmodel', 'gateway', 'logs',
]);
const tab = ref('general');
// 深链：/settings?pane=lan 直达某分区（插件管理「授权码」等外部入口跳转用）。
// 仅 /settings 独立路由页生效 —— embedded / pane 模式由宿主显式传 prop，不吃 query。
// ★ route 可能不存在（设置抽屉内嵌挂载在无 router 上下文，如测试）：全防御
const route = useRoute();
const router = useRouter();
function applyQueryPane() {
  if (props.embedded || props.pane) return;
  const qp = route?.query?.pane;
  if (typeof qp !== 'string' || !qp) return;
  // 只接受真实存在的分区名（内置组 + 插件贡献的设置页签），防 ?pane=xxx 打开空白
  const valid = new Set<string>([
    ...MOBILE_GROUPS_BASE.flatMap((g) => g.tabs.map((t) => t.name)),
    'models', 'agents', 'skills', 'tools', 'shared',
    ...(HAS_PET_ASSETS ? ['pet'] : []),
    ...pluginStore.settingsTabs.map((t) => String((t as { name?: string }).name || '')),
  ]);
  if (valid.has(qp) && (!SYSTEM_SETTINGS_TABS.has(qp) || canViewSystemSettings.value)) tab.value = qp;
}
watch(
  () => route?.query?.pane,
  () => applyQueryPane(),
);
onMounted(applyQueryPane);

async function loadBrowserDownloadDir() {
  const bv = (window as any).electronAPI?.browserView;
  if (!bv?.getDownloadDir) return;
  try {
    const r = await bv.getDownloadDir();
    if (r?.ok) browserDownloadDir.value = String(r.dir || '');
  } catch { /* 主进程旧版本没有该 IPC 时保持未设置 */ }
}

async function pickBrowserDownloadDir() {
  const bv = (window as any).electronAPI?.browserView;
  if (!bv?.pickDownloadDir) return;
  browserDownloadDirBusy.value = true;
  try {
    const r = await bv.pickDownloadDir();
    if (r?.ok) {
      browserDownloadDir.value = String(r.dir || '');
      ElMessage.success('浏览器下载目录已保存');
    }
  } catch (e: any) {
    ElMessage.error('选择下载目录失败: ' + (e?.message || e));
  } finally {
    browserDownloadDirBusy.value = false;
  }
}

async function clearBrowserDownloadDir() {
  const bv = (window as any).electronAPI?.browserView;
  if (!bv?.clearDownloadDir) return;
  try {
    await bv.clearDownloadDir();
    browserDownloadDir.value = '';
    ElMessage.success('已清除下载目录；下次下载会重新弹窗选择');
  } catch (e: any) {
    ElMessage.error('清除下载目录失败: ' + (e?.message || e));
  }
}
onMounted(() => {
  void loadUpdaterState();
  const ua = updaterApi();
  if (ua?.onState) offUpdaterState = ua.onState((state: any) => applyUpdaterResult(state));
  void loadBrowserDownloadDir();
  void wellbeingStore.ensureLoaded();
  const bv = (window as any).electronAPI?.browserView;
  if (bv?.onDownloadDirChanged) {
    offBrowserDownloadDirChanged = bv.onDownloadDirChanged((dir: string) => {
      browserDownloadDir.value = String(dir || '');
    });
  }
});

onBeforeUnmount(() => {
  try { offUpdaterState?.(); } catch { /* ignore */ }
  offUpdaterState = null;
  try { offBrowserDownloadDirChanged?.(); } catch { /* ignore */ }
  offBrowserDownloadDirChanged = null;
});

// pane 模式：独立设置子页切换分类 → 同步内部 el-tabs（isPaneMode 声明在上方）
// ★ immediate 必须有（2026-10-17 用户实报「数据菜单串到通用里面」）：Settings 实例由
//   子页 v-if 挂载时组件**全新挂载**，props.pane 从「不存在」一步变成 'data'，非 immediate 的 watch
//   不触发 ⇒ tab 停留初值 'general' ⇒ 左导航高亮「数据」、内容却是通用分区。
//   （同文件 verification 轮询 watch 亦为 immediate，口径一致。）
watch(
  () => props.pane,
  (p) => { if (p) tab.value = p; },
  { immediate: true },
);

// ===== 移动端两段式层级导航（spec「设置页双端布局」）：首层分组入口 → 二级全屏子页 =====
// 仅移动外壳 + /settings 独立路由页（pageShell）生效；桌面 / Web / 抽屉内嵌不走该分支。
// 分组把现有 10 个 tab 聚合为 6 个入口行；二级子页复用 pane 直取机制（v-model=tab + lazy pane），
// 多 tab 分组在子页顶部给一排页内子分段。返回键经 MobilePageShell.backHandler 先退回首层而非离开路由。
interface SettingsGroupTab { name: string; label: string }
interface SettingsGroup {
  key: string;
  label: string;
  desc: string;
  icon: Component;
  tabs: SettingsGroupTab[];
  path?: string;
}
// P5 灰度：shadow/off 模式隐藏扩展管理入口
const extensionsMode = ref<'on' | 'shadow' | 'off'>('on');

/* 桌面设置分组（2027-01-01）：19 个平铺 tab 合并为 7 个一级分组 + 组内子分段，
   与下方 MOBILE_GROUPS_BASE 同口径；只改导航层，所有 el-tab-pane 内容与权限门控保持不变。 */
interface DesktopSettingTab { name: string; label: string }
interface DesktopSettingGroup { key: string; label: string; tabs: DesktopSettingTab[] }
const DESKTOP_GROUPS: DesktopSettingGroup[] = [
  { key: 'general', label: '通用与快捷键', tabs: [
    { name: 'general', label: '通用' },
    { name: 'shortcuts', label: '快捷键' },
  ] },
  { key: 'tools', label: '工具与扩展', tabs: [
    { name: 'userhooks', label: '工具钩子' },
    { name: 'extensions', label: '扩展管理' },
  ] },
  { key: 'data', label: '数据与记忆', tabs: [
    { name: 'data', label: '数据' },
    { name: 'memory', label: '记忆管理' },
    { name: 'logs', label: '日志' },
    { name: 'm1wallet', label: '卡包' },
  ] },
  { key: 'service', label: '服务与网络', tabs: [
    { name: 'localip', label: '本机 IP' },
    { name: 'marketplace', label: '商城服务端' },
    { name: 'lan', label: '局域网访问' },
    { name: 'shared', label: '共享服务' },
    { name: 'verification', label: '短信验证码' },
  ] },
  { key: 'local', label: '本地能力', tabs: [
    { name: 'voicepack', label: '语音包' },
    { name: 'localmodel', label: '本地模型' },
    { name: 'gateway', label: '本地网关' },
  ] },
  { key: 'appearance', label: '外观', tabs: [{ name: 'skin', label: '皮肤' }] },
  { key: 'about', label: '关于', tabs: [{ name: 'about', label: '关于' }] },
];
// 独立 /settings 路由才启用分组导航；pane / 移动 / 内嵌抽屉维持各自的导航形态
const desktopGrouped = computed(() => !pageShell.value && !isPaneMode.value && !props.embedded);
/** 与 el-tab-pane 的 v-if 条件一一对应，避免分组栏列出不可达子页 */
function isDesktopTabVisible(name: string): boolean {
  if (SYSTEM_SETTINGS_TABS.has(name)) {
    if (!canViewSystemSettings.value) return false;
    if (name === 'shared' && !isDesktopHost.value) return false;
    if (name === 'extensions' && extensionsMode.value !== 'on') return false;
    return true;
  }
  return true;
}
const visibleDesktopGroups = computed<DesktopSettingGroup[]>(() => DESKTOP_GROUPS
  .map((g) => ({ ...g, tabs: g.tabs.filter((t) => isDesktopTabVisible(t.name)) }))
  .filter((g) => g.tabs.length > 0));
// 一级分组由当前 tab 反查；仅点击分组栏时短暂固定，避免切组与深链互相打架
const pinnedDesktopGroup = ref<string | null>(null);
const activeDesktopGroup = computed(() => {
  const pinned = pinnedDesktopGroup.value
    ? visibleDesktopGroups.value.find((g) => g.key === pinnedDesktopGroup.value)
    : undefined;
  if (pinned) return pinned;
  return visibleDesktopGroups.value.find((g) => g.tabs.some((t) => t.name === tab.value))
    || visibleDesktopGroups.value[0];
});
const activeDesktopTabs = computed(() => activeDesktopGroup.value?.tabs || []);
function selectDesktopGroup(key: string) {
  const group = visibleDesktopGroups.value.find((g) => g.key === key);
  if (!group) return;
  pinnedDesktopGroup.value = key;
  if (!group.tabs.some((t) => t.name === tab.value) && group.tabs[0]) tab.value = group.tabs[0].name;
}
// 深链 ?pane=lan / 程序化切 tab 落到别组时，解除固定让分组跟随 tab
watch(tab, (name) => {
  const pinned = pinnedDesktopGroup.value
    ? visibleDesktopGroups.value.find((g) => g.key === pinnedDesktopGroup.value)
    : undefined;
  if (pinned && !pinned.tabs.some((t) => t.name === name)) pinnedDesktopGroup.value = null;
});
const MOBILE_GROUPS_BASE: SettingsGroup[] = [
  { key: 'general', label: '通用与快捷键', desc: '默认模型 · 候选池 · 费用 · 输入与快捷键', icon: Setting, tabs: [{ name: 'general', label: '通用' }, { name: 'shortcuts', label: '快捷键' }] },
  {
    key: 'intelligence',
    label: '模型与智能',
    desc: '模型平台 · 智能体 · Skill 技能',
    icon: Cpu,
    tabs: [
      { name: 'models', label: '模型服务' },
      { name: 'agents', label: '智能体' },
      { name: 'skills', label: '技能' },
    ],
  },
  {
    key: 'tools',
    label: '工具与连接',
    desc: '内置工具 · MCP · 钩子规则 · 浏览器扩展',
    icon: MagicStick,
    tabs: [
      { name: 'tools', label: '工具' },
      { name: 'userhooks', label: '钩子' },
      { name: 'extensions', label: '扩展' },
    ],
  },
  {
    key: 'features',
    label: '功能与扩展',
    desc: '已启用的扩展工作台与插件管理',
    icon: Grid,
    tabs: [{ name: 'features', label: '功能入口' }],
  },
  {
    key: 'data',
    label: '数据、记忆与卡包',
    desc: '备份恢复 · 调用日志 · 五维记忆 · M1 卡包',
    icon: DataLine,
    tabs: [
      { name: 'data', label: '数据' },
      { name: 'logs', label: '日志' },
      { name: 'memory', label: '记忆' },
      { name: 'm1wallet', label: '卡包' },
    ],
  },
  {
    key: 'service',
    label: '服务与本地能力',
    desc: '本机 IP · 局域网 · 商城 · 验证码 · 语音与本地模型',
    icon: Link,
    tabs: [
      { name: 'localip', label: '本机 IP' },
      { name: 'marketplace', label: '商城' },
      { name: 'lan', label: '局域网' },
      { name: 'verification', label: '验证码' },
      { name: 'voicepack', label: '语音包' },
      { name: 'localmodel', label: '本地模型' },
      { name: 'gateway', label: '本地网关' },
    ],
  },
  {
    key: 'appearance',
    label: '外观',
    desc: '主题色 · 皮肤包',
    icon: Brush,
    tabs: [{ name: 'skin', label: '皮肤' }],
  },
  // ★ 直达项（2026-10-25 用户反馈"埋太深没人找得到"）：不进子页，直接开 /remote 控制端。
  //   enterMobileGroup 里对 key==='remote' 特判路由跳转；tabs 空数组仅满足类型（不会进入）。
  { key: 'remote', label: '远程控制 · 手机控手机', desc: '控制另一台手机 / 电脑，或让本机被控', icon: Monitor, tabs: [] },
  { key: 'phoneuse', label: '手机操作', desc: '用无障碍服务观察和操作当前 Android 页面', icon: Iphone, tabs: [], path: '/phone-use' },
  { key: 'about', label: '关于', desc: '版本 · 开发者 · 许可协议', icon: InfoFilled, tabs: [{ name: 'about', label: '关于' }] },
];
const mobileGroups = computed<SettingsGroup[]>(() => {
  return MOBILE_GROUPS_BASE
    // 「远程控制」是手机控手机 / 账号中继的用户级入口：已登录账号都应可见（LAN 授权码等系统项仍在系统设置页）
    .filter((g) => g.key !== 'remote' || canViewSystemSettings.value || authStore.isLoggedIn)
    .map((g) => ({
      ...g,
      desc: g.key === 'features' && mobileFeatureEntries.value.length
        ? `${mobileFeatureEntries.value.length} 个扩展工作台 · 插件管理`
        : g.desc,
      tabs: g.tabs.filter((t) =>
        (extensionsMode.value === 'on' || t.name !== 'extensions')
        && (!SYSTEM_SETTINGS_TABS.has(t.name) || canViewSystemSettings.value),
      ),
    }))
    .filter((g) => g.key === 'remote' || !!g.path || g.tabs.length > 0);
});
/** 首层列表不再重复「远程控制」行：顶部置顶直达卡已承担入口（用户反馈两项重复） */
const mobileListGroups = computed<SettingsGroup[]>(() => mobileGroups.value.filter((g) => g.key !== 'remote'));
const mobileGroup = ref<SettingsGroup | null>(null);
/** 页面头标题：二级子页显示分组名，首层与桌面显示「设置」 */
const shellTitle = computed(() => (pageShell.value && mobileGroup.value ? mobileGroup.value.label : '设置'));
/** 二级子页的返回：先退回首层分组（页内层级），不离开 /settings；首层不传 → MobilePageShell 默认路由回退 */
const mobileBackHandler = computed(() => (pageShell.value && mobileGroup.value ? exitMobileGroup : undefined));
function enterMobileGroup(g: SettingsGroup) {
  // ★ 直达项：远程控制不进子页，直接开 /remote（移动端 openRemotePage 应用内跳转）
  if (g.key === 'remote') { openRemotePage(); return; }
  if (g.path) { void router.push(g.path); return; }
  if (!g.tabs.length) return;
  mobileGroup.value = g;
  if (g.tabs[0]) tab.value = g.tabs[0].name;
}
function openMobileFeature(route: string) {
  mobileGroup.value = null;
  void router.push({ path: route, query: { group: 'features' } });
}
function exitMobileGroup() {
  mobileGroup.value = null;
  tab.value = 'general';
}
// 移动外壳 → 桌面/宽视口（窗口拉宽等）时清掉页内层级态，避免桌面 el-tabs 头被 is-pane 吞掉
watch(pageShell, (v) => { if (!v) { mobileGroup.value = null; tab.value = 'general'; } });

/** 从设置子页返回时恢复“模型与智能”分组，而不是掉回设置首层。 */
function applyMobileGroupQuery() {
  if (!pageShell.value) return;
  const key = route?.query?.group;
  if (typeof key !== 'string') return;
  const group = MOBILE_GROUPS_BASE.find((g) =>
    g.key === key && (g.tabs.length > 1 || g.key === 'features'),
  );
  if (group) {
    mobileGroup.value = group;
    tab.value = group.tabs[0]?.name || 'general';
  }
}
watch(() => route?.query?.group, applyMobileGroupQuery);
onMounted(applyMobileGroupQuery);

/** Android 返回/侧滑的统一页内回退点。 */
function onMobileHardwareBack(event: Event) {
  if (!pageShell.value || !mobileGroup.value) return;
  event.preventDefault();
  exitMobileGroup();
}
onMounted(() => document.addEventListener('yz:mobile-back', onMobileHardwareBack));
onBeforeUnmount(() => document.removeEventListener('yz:mobile-back', onMobileHardwareBack));

const fileInput = ref<HTMLInputElement | null>(null);

const themes: Array<{ value: ThemeName; label: string; color: string }> = [
  { value: 'cinnabar', label: '朱砂', color: '#C7382E' },
  { value: 'ink', label: '松烟', color: '#3A3F47' },
  { value: 'indigo', label: '靛青', color: '#2864A8' },
  { value: 'pine', label: '松绿', color: '#2E7D5B' },
  { value: 'clay', label: '陶土', color: '#C4704F' },
  { value: 'cloud', label: '云霁', color: '#5B8DB8' },
  { value: 'bamboo', label: '竹篁', color: '#6CA96E' },
  { value: 'ripple', label: '涟碧', color: '#2AA198' },
  { value: 'porcelain', label: '瓷冰', color: '#9BAEAC' },
  { value: 'dune', label: '砂丘', color: '#C99559' },
];

// ===== 内置系列皮肤：每个主题色一套成套纹理（壁纸/菜单/代码模式/浏览器外壳/部件），无需插件 =====
import { BUILTIN_SKIN_SERIES } from '../styles/skinSeries';
const builtinSeries = BUILTIN_SKIN_SERIES;

function setBuiltinSeries(bs: { id: string }) {
  // update 内部会自动把 palette 同步到系列对应主题色
  settingsStore.update({ skin: bs.id });
}

// ===== 皮肤库：插件贡献的 kind='skin' 主题，按分类分组展示 =====
type SkinTheme = { id: string; name: string; category?: string; preview?: string; pluginId: string };
const allSkins = computed<SkinTheme[]>(() =>
  (pluginStore.themes as Array<SkinTheme & { kind?: string }>).filter((t) => t.kind === 'skin'),
);
const SKIN_CATEGORY_ORDER = ['动漫', '动物', '植物', '风景', '明星', '黑白', '美图', '传统文化', '太极', '简约'];
const skinCategories = computed(() => {
  const seen: string[] = [];
  for (const s of allSkins.value) {
    const c = s.category || '简约';
    if (!seen.includes(c)) seen.push(c);
  }
  return seen.sort((a, b) => {
    const ia = SKIN_CATEGORY_ORDER.indexOf(a); const ib = SKIN_CATEGORY_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
});
function skinsByCategory(cat: string): SkinTheme[] {
  return allSkins.value.filter((s) => (s.category || '简约') === cat);
}
function skinPreviewUrl(s: SkinTheme): string {
  const file = s.preview || 'preview.webp';
  return withMediaAuthQuery(`${API_BASE}/plugin-assets/${s.pluginId}/${file.replace(/^\.?\//, '')}`);
}
async function downloadSkinSource(s: SkinTheme) {
  try {
    // ★ buildRequestHeaders：授权门禁（打包版恒开）下只带 Authorization 会被 403（导出失败）
    const resp = await fetch(`${API_BASE}/plugins/${s.id}/export`, { headers: buildRequestHeaders() });
    const json = await resp.json();
    if (!json?.data?.base64) { ElMessage.error(json?.error || '导出失败'); return; }
    const bin = Uint8Array.from(atob(json.data.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bin], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url; a.download = json.data.filename || `${s.id}-source.zip`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    ElMessage.error('导出失败: ' + (e as Error).message);
  }
}


// ===== 服务器地址（multi 多用户 / 轻量壳远程后端，2026-11-01）=====
// 改的是 localStorage yz_server_base（优先级高于打包内置地址）；保存后 reload 让所有模块重连。
const bakedServerBase = getBakedServerBase();
const serverBaseDraft = ref(getEffectiveServerBase());
/** 草稿与"用户已保存配置"不同才算可保存（内置地址显示出来不算脏） */
const serverBaseDirty = computed(() => serverBaseDraft.value.trim().replace(/\/+$/, '') !== getServerBase());
function saveServerBaseSetting() {
  try {
    setServerBase(serverBaseDraft.value);
    ElMessage.success('已保存，即将刷新生效');
    setTimeout(() => window.location.reload(), 600);
  } catch (e: any) {
    ElMessage.error(e?.message || '地址格式不正确');
  }
}

// ===== 账号 / 切换账号（2026-11-01）=====
const accountLabel = computed(() => {
  if (authStore.isLoggedIn) return authStore.user?.username || '已登录';
  return authStore.authRequired ? '未登录' : '本地模式（未登录）';
});
function logoutAccount() {
  ElMessageBox.confirm('退出后需重新登录才能访问该账号的数据。确认退出？', '退出登录', { type: 'warning' })
    .then(() => {
      authStore.logout();
      ElMessage.success('已退出登录');
      setTimeout(() => { window.location.href = '/#/login'; window.location.reload(); }, 400);
    })
    .catch(() => {});
}
/** 低内存模式开关（B5，2026-10-13）：本地 ref + 即时生效（applyLiteMode 由 store.update 触发） */
const liteMode = ref(settingsStore.settings.liteMode);
function toggleLiteMode(v: boolean | string | number) {
  const on = v === true || v === 'true' || v === 1;
  settingsStore.update({ liteMode: on });
  ElMessage.success(on ? '已开启低内存模式（毛玻璃已关闭）' : '已关闭低内存模式（毛玻璃已恢复）');
}

// ===== 移动端远程后端地址（仅 Capacitor 环境显示）=====
// 保存即 location.reload()：BASE_URL 是模块级常量，改动靠重载一次性生效，
// 免去用户手动杀进程重启（这是 mobile_api_base 此前「无写入入口、改了不生效」的收尾）。
const mobileApiBaseInput = ref(isCapacitor ? getMobileApiBase() : '');
function saveMobileApiBase(): void {
  try {
    setMobileApiBase(mobileApiBaseInput.value);
  } catch (e) {
    ElMessage.error((e as Error).message || '保存失败');
    return;
  }
  ElMessage.success('已保存，正在重载…');
  setTimeout(() => location.reload(), 600);
}
function clearMobileApiBase(): void {
  setMobileApiBase('');
  ElMessage.success('已恢复内嵌本地后端，正在重载…');
  setTimeout(() => location.reload(), 600);
}

const defaultPlatformId = ref('');
const defaultModelId = ref('');
const keepRecent = ref(6);
// 小说推文并发（2026-10-23）：TTS 路数 / 分段编码段数，随任务下发为 YZ_* 环境变量
const novelTtsConcurrency = ref(5);
const novelComposeConcurrency = ref(0);
const enableCompression = ref(true);
// 输入框下一步建议（2026-10-31）：默认开，关闭后前端不再请求 /suggest-next
const nextStepSuggest = ref(true);
/** 修改即实时保存：300ms 防抖；ready 跳过初始加载，避免把已存值又写一遍 */
function autoSave<T>(source: () => T, apply: (v: T) => void | Promise<void>, ready: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  watch(source, (v) => {
    if (!ready()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void apply(v); }, 300);
  }, { deep: true });
}

// ── 费用预算（2026-10-17）────────────────────────────────────────────────────
// ★ 判定前**现读**（后端 getCostBudgetConfig 每次判定都查库）⇒ 这里保存后下一轮即生效，
//   不存在"改了没反应"。表单改动自动防抖落库，不再需要保存按钮。
const costStore = useCostStore();
const costSaving = ref(false);
const costSavedHint = ref('');
const costReady = ref(false);
const costForm = ref({ enabled: true, limitCny: 5, warnRatio: 0.8, hardStopCny: 0, usdToCny: 7.1 });

async function loadCostBudget() {
  await costStore.loadBudget();
  const b = costStore.budget;
  if (b) {
    costForm.value = {
      enabled: b.enabled, limitCny: b.limitCny, warnRatio: b.warnRatio,
      hardStopCny: b.hardStopCny, usdToCny: b.usdToCny,
    };
  }
  costReady.value = true;
}

async function saveCostBudget() {
  costSaving.value = true;
  costSavedHint.value = '';
  const ok = await costStore.saveBudget(costForm.value);
  costSaving.value = false;
  costSavedHint.value = ok ? '已保存，下一轮判定即生效' : '保存失败，请重试';
  if (!ok) ElMessage.error('费用预算保存失败，请重试');
}
autoSave(() => costForm.value, () => saveCostBudget(), () => costReady.value);

const memoryExtractPlatformId = ref('');
const memoryExtractModelId = ref('');

// ── 独立审查设置（2026-12-05 · Agent 工程闭环）──────────────────────────────
// 存后端 app_config（/api/reviewer-settings），不是 localStorage —— 桌面/移动/ guest 共用。
// ★ 门禁默认关（用户拍板：审查不强制）；模型留空 = 跟主智能体一致。
const reviewerSaving = ref(false);
const reviewerSavedHint = ref('');
const reviewerReady = ref(false);
const reviewerForm = ref({ enabled: false, platformId: '', modelId: '' });

// ★ 数据源必须是 modelPoolStore.allModels（跨全部平台的独立全量清单）——
//   platformStore.models 会被 loadModels(pid) 整体替换成单平台清单而静默变空（判据 6）。
const availableReviewerModels = computed(() => {
  const src = poolModelsOf(modelPoolStore, platformStore.models);
  return src.filter((m) => m.platformId === reviewerForm.value.platformId && m.enabled);
});

function onReviewerPlatformChange() {
  // 切平台后旧模型大概率不属于新平台 ⇒ 清空，让占位提示重新出现
  reviewerForm.value.modelId = '';
}

async function loadReviewerSettings() {
  try {
    const resp = await fetch(`${API_BASE}/reviewer-settings`, { headers: buildRequestHeaders() });
    const json = await resp.json();
    const d = json?.data;
    if (d) {
      reviewerForm.value = {
        enabled: d.enabled === true,
        platformId: String(d.platformId || ''),
        modelId: String(d.modelId || ''),
      };
    }
  } catch { /* 加载失败保持默认（开关关、模型空），不打断设置页其它块 */ }
  finally { reviewerReady.value = true; }
}

async function saveReviewerSettings() {
  reviewerSaving.value = true;
  reviewerSavedHint.value = '';
  try {
    const resp = await fetch(`${API_BASE}/reviewer-settings`, {
      method: 'PUT',
      headers: { ...buildRequestHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(reviewerForm.value),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    reviewerSavedHint.value = '已保存，下一次触发审查即生效';
  } catch {
    reviewerSavedHint.value = '保存失败，请重试';
    ElMessage.error('审查设置保存失败，请重试');
  } finally {
    reviewerSaving.value = false;
  }
}
autoSave(() => reviewerForm.value, () => saveReviewerSettings(), () => reviewerReady.value);

// ===== 截图全局快捷键（仅桌面端）=====
const canScreenshot = typeof window !== 'undefined' && !!(window as any).electronAPI?.screenshot;
const DEFAULT_SHOT_ACCEL = 'Control+Alt+A';
const shotAccel = ref(String(settingsStore.settings.screenshotAccelerator ?? DEFAULT_SHOT_ACCEL));
// store 是异步加载的，加载完成后把持久化值灌进来（不覆盖用户此刻正在录制的值）
watch(
  () => settingsStore.settings.screenshotAccelerator,
  (v) => { if (typeof v === 'string') shotAccel.value = v; },
);
const shotAccelDisplay = computed(() =>
  shotAccel.value ? shotAccel.value.replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ') : '未启用',
);
// 截图时是否隐藏本应用窗口（双向绑定到 store，store.update 负责持久化）
const screenshotHideApp = computed({
  get: () => settingsStore.settings.screenshotHideApp !== false,
  set: (v: boolean) => { void settingsStore.update({ screenshotHideApp: v }); },
});

// P0-4（2026-12-14）：失焦是否自动取消截图。默认开（与历史一致），关掉只保留 5 分钟兜底。
const screenshotBlurCancel = computed({
  get: () => settingsStore.settings.screenshotBlurCancel !== false,
  set: (v: boolean) => { void settingsStore.update({ screenshotBlurCancel: v }); },
});

/** KeyboardEvent.key → Electron accelerator 名 */
const ACCEL_KEY_MAP: Record<string, string> = {
  ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Escape: 'Escape', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
};
const ACCEL_SPECIAL = new Set([...Object.values(ACCEL_KEY_MAP), ...['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'PrintScreen', 'Numlock']]);

/** 从按键事件拼出 accelerator 串；组合不合法（无修饰键 / 单键 Tab 等）返回 null */
function accelFromEvent(e: KeyboardEvent): string | null {
  let base = '';
  if (e.key.length === 1 && /\S/.test(e.key)) base = e.key.toUpperCase();
  else if (ACCEL_KEY_MAP[e.key]) base = ACCEL_KEY_MAP[e.key];
  else if (ACCEL_SPECIAL.has(e.key)) base = e.key;
  if (!base) return null;
  // 单修饰键（只按 Ctrl）不算完整组合
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  // 必须带修饰键：否则普通打字会被当成热键吃掉整个键盘
  if (!mods.length) return null;
  return [...mods, base].join('+');
}

async function applyShotAccel(accel: string) {
  const api = (window as any).electronAPI?.screenshot;
  if (!api) return;
  const r = await api.setAccelerator(accel).catch(() => null);
  if (r && r.ok === false) {
    ElMessage.error(r.error || '快捷键设置失败');
    return;
  }
  shotAccel.value = accel;
  await settingsStore.update({ screenshotAccelerator: accel });
  ElMessage.success(accel ? `截图快捷键已设为 ${shotAccelDisplay.value}` : '截图快捷键已禁用');
}
function onShotAccelKeyDown(e: KeyboardEvent) {
  const accel = accelFromEvent(e);
  if (!accel) {
    ElMessage.warning('请按住 Ctrl / Alt / Shift 再按一个键');
    return;
  }
  void applyShotAccel(accel);
}
function resetShotAccel() { void applyShotAccel(DEFAULT_SHOT_ACCEL); }
function clearShotAccel() { void applyShotAccel(''); }

// ===== AI 急停快捷键（computer-use 唯一安全阀：★ 不可禁用，只能换键 / 恢复默认）=====
const canPanicHotkey = typeof window !== 'undefined' && !!(window as any).electronAPI?.panicHotkey;
const DEFAULT_PANIC_ACCEL = 'Control+Alt+Escape';
const panicAccel = ref(
  String(settingsStore.settings.panicAccelerator ?? '').trim() || DEFAULT_PANIC_ACCEL,
);
watch(
  () => settingsStore.settings.panicAccelerator,
  (v) => { if (typeof v === 'string' && v.trim()) panicAccel.value = v.trim(); },
);
const panicAccelDisplay = computed(() =>
  panicAccel.value.replace(/Control/g, 'Ctrl').replace(/\+/g, ' + '),
);
async function applyPanicAccel(accel: string) {
  const api = (window as any).electronAPI?.panicHotkey;
  if (!api) return;
  // 主进程对空值也回退默认 —— 这里同样归一，保证 settings 里存的恒为有效键
  const target = String(accel || '').trim() || DEFAULT_PANIC_ACCEL;
  if (target === panicAccel.value) return;
  const r = await api.set(target).catch(() => null);
  if (r && r.ok === false) {
    ElMessage.error(r.error || '快捷键设置失败');
    return;
  }
  panicAccel.value = r?.accelerator || target;
  await settingsStore.update({ panicAccelerator: panicAccel.value });
  ElMessage.success(`AI 急停快捷键已设为 ${panicAccelDisplay.value}`);
}
function onPanicAccelKeyDown(e: KeyboardEvent) {
  const accel = accelFromEvent(e);
  if (!accel) {
    ElMessage.warning('请按住 Ctrl / Alt / Shift 再按一个键');
    return;
  }
  // 冲突自检：与截图快捷键相同 → 主进程会因被自己占用而注册失败，这里提前给出更明确的原因
  if (accel === shotAccel.value) {
    ElMessage.error('与截图快捷键相同，请换一个组合');
    return;
  }
  void applyPanicAccel(accel);
}
function resetPanicAccel() { void applyPanicAccel(DEFAULT_PANIC_ACCEL); }

// ===== 插件窗口快捷键（清单 contributes.windows[].accelerator）=====
// 默认值来自插件清单，用户改过/禁用过的存在 settings.pluginHotkeys 覆盖表里。
// 注册在主进程（plugin-window:set-hotkeys 整份差量），这里只管"用户想要的值"。
const canPluginHotkeys = typeof window !== 'undefined'
  && !!(window as any).electronAPI?.pluginWindow?.setHotkeys;
const pluginHotkeyRows = computed(() => (
  canPluginHotkeys
    ? pluginWindowHotkeyRows(pluginStore.enabledPlugins, settingsStore.settings.pluginHotkeys)
    : []
));
const pluginAccelDisplay = (accel: string) =>
  accel ? accel.replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ') : '未启用';

async function applyPluginAccel(row: PluginWindowHotkeyRow, accel: string) {
  // 与默认值相同就不留覆盖（跟着插件走）；空串 = 用户主动禁用，要留
  const next = { ...(settingsStore.settings.pluginHotkeys || {}) };
  if (accel === row.defaultAccelerator) delete next[row.key];
  else next[row.key] = accel;
  await settingsStore.update({ pluginHotkeys: next });
  const results = await syncPluginWindowHotkeys(pluginStore.enabledPlugins, next);
  const mine = results.find((r) => r.key === row.key);
  if (mine && mine.ok === false) {
    ElMessage.error(mine.error || '快捷键注册失败（可能被其它软件占用）');
    return;
  }
  ElMessage.success(accel ? `已设为 ${pluginAccelDisplay(accel)}` : '已禁用该快捷键');
}
function onPluginAccelKeyDown(row: PluginWindowHotkeyRow, e: KeyboardEvent) {
  const accel = accelFromEvent(e);
  if (!accel) {
    ElMessage.warning('请按住 Ctrl / Alt / Shift 再按一个键');
    return;
  }
  if (accel === shotAccel.value || accel === panicAccel.value) {
    ElMessage.error('该组合已被截图或急停快捷键占用，请换一个');
    return;
  }
  void applyPluginAccel(row, accel);
}
function resetPluginAccel(row: PluginWindowHotkeyRow) { void applyPluginAccel(row, row.defaultAccelerator); }
function disablePluginAccel(row: PluginWindowHotkeyRow) { void applyPluginAccel(row, ''); }

// ===== 超级剪贴板（2026-10-29）：召唤键 + 采集/隐私/上限 =====
// 配置只在主进程（clipboard-config.json），这里通过 clipboardPanel.getConfig/setConfig 读写；
// 召唤键复用 accelFromEvent 与冲突自检，风格与截图/急停两行一致。
const canClipboard = typeof window !== 'undefined' && !!(window as any).electronAPI?.clipboardPanel;
const DEFAULT_CLIP_ACCEL = 'Control+Alt+V';
const clipAccel = ref('');
const clipAccelDisplay = computed(() =>
  clipAccel.value ? clipAccel.value.replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ') : '未启用',
);
const clipCapture = ref({ text: true, image: true, file: true });
const clipSkipSensitive = ref(true);
const clipMaxItems = ref(500);
// 保留天数：0 = 永久（默认）。自动删历史必须是显式选择，不能升级后默认清理。
const clipRetentionDays = ref(0);

async function loadClipConfig() {
  const api = (window as any).electronAPI?.clipboardPanel;
  if (!api) return;
  const r = await api.getConfig().catch(() => null);
  const cfg = r?.config;
  if (!cfg) return;
  clipAccel.value = String(cfg.accelerator || '');
  const cap = cfg.capture || {};
  clipCapture.value = { text: cap.text !== false, image: cap.image !== false, file: cap.file !== false };
  clipSkipSensitive.value = cfg.skipSensitive !== false;
  clipMaxItems.value = Number(cfg.maxItems) || 500;
  clipRetentionDays.value = Number(cfg.retentionDays) > 0 ? Number(cfg.retentionDays) : 0;
}
if (canClipboard) void loadClipConfig();

async function applyClipAccel(accel: string) {
  const api = (window as any).electronAPI?.clipboardPanel;
  if (!api) return;
  const r = await api.setConfig({ accelerator: accel }).catch(() => null);
  // 主进程返回 hotkey 注册结果：被占用时 hotkey.ok=false（原因直接给用户看）
  const hk = r?.hotkey;
  if (hk && hk.ok === false) {
    ElMessage.error(hk.error || '快捷键设置失败');
    return;
  }
  clipAccel.value = String(hk?.accelerator ?? accel);
  ElMessage.success(accel ? `剪贴板快捷键已设为 ${clipAccelDisplay.value}` : '剪贴板快捷键已禁用');
}
function onClipAccelKeyDown(e: KeyboardEvent) {
  const accel = accelFromEvent(e);
  if (!accel) {
    ElMessage.warning('请按住 Ctrl / Alt / Shift 再按一个键');
    return;
  }
  if (accel === shotAccel.value || accel === panicAccel.value) {
    ElMessage.error('与截图 / 急停快捷键相同，请换一个组合');
    return;
  }
  void applyClipAccel(accel);
}
function resetClipAccel() { void applyClipAccel(DEFAULT_CLIP_ACCEL); }
function clearClipAccel() { void applyClipAccel(''); }
/** 改完配置想马上试:直接唤起面板,不必去记召唤键 */
function openClipPanel() {
  const api = (window as any).electronAPI?.clipboardPanel;
  if (!api) return;
  void api.toggle?.();
}

async function patchClipConfig(patch: Record<string, unknown>) {
  const api = (window as any).electronAPI?.clipboardPanel;
  if (!api) return;
  const r = await api.setConfig(patch).catch(() => null);
  if (r && r.ok === false) ElMessage.error('剪贴板设置保存失败');
}
function saveClipCapture() { void patchClipConfig({ capture: { ...clipCapture.value } }); }
/** 点胶囊任意位置都能切换；点在开关本体上时要跳过，否则开关自己切一次、这里再切一次 = 没反应 */
function toggleClipCapture(key: 'text' | 'image' | 'file', e: MouseEvent) {
  if ((e.target as HTMLElement | null)?.closest?.('.el-switch')) return;
  clipCapture.value[key] = !clipCapture.value[key];
  saveClipCapture();
}
function saveClipSkip() { void patchClipConfig({ skipSensitive: clipSkipSensitive.value }); }
function saveClipMax() { void patchClipConfig({ maxItems: Number(clipMaxItems.value) }); }
async function saveClipRetention() {
  const days = Number(clipRetentionDays.value) || 0;
  await patchClipConfig({ retentionDays: days });
  ElMessage.success(days > 0 ? `超过 ${days} 天的非置顶记录会被清理` : '已设为永久保留，不再自动清理');
}

// ===== 剪贴板跨设备同步（2026-12-10,P0）：开关/端点/令牌走 clipboardSync IPC =====
// 与本地采集配置分离：sync 默认关闭；ready = 开关 + 令牌 + deviceId 齐备（主进程判定）。
const clipSyncEnabled = ref(false);
const clipSyncEndpoint = ref('');
const clipSyncPairToken = ref('');
const clipSyncSkipSensitive = ref(true);
const clipSyncReady = ref(false);

function syncApi() { return (window as any).electronAPI?.clipboardSync; }

async function loadClipSyncConfig() {
  const api = syncApi();
  if (!api) return;
  const s = await api.get().catch(() => null);
  if (!s) return;
  clipSyncEnabled.value = s.enabled === true;
  clipSyncEndpoint.value = String(s.endpoint || '');
  clipSyncPairToken.value = String(s.pairToken || '');
  clipSyncSkipSensitive.value = s.skipSensitive !== false;
  clipSyncReady.value = s.ready === true;
}
if (canClipboard) void loadClipSyncConfig();

const clipSyncStatusText = computed(() =>
  clipSyncReady.value
    ? '同步已就绪：两端复制的内容会出现在彼此的历史面板里'
    : '尚未就绪：确认对端服务已启动、配对令牌一致后重新开关一次',
);

async function saveClipSyncEnabled() {
  const api = syncApi();
  if (!api) return;
  const r = await api.set({ enabled: clipSyncEnabled.value }).catch(() => null);
  if (r) clipSyncReady.value = r.ready === true;
  ElMessage.success(clipSyncEnabled.value ? '跨设备同步已开启' : '跨设备同步已关闭');
}
async function saveClipSyncEndpoint() {
  const api = syncApi();
  if (!api) return;
  await api.set({ endpoint: clipSyncEndpoint.value.trim() }).catch(() => null);
}
async function saveClipSyncToken() {
  const api = syncApi();
  if (!api) return;
  const r = await api.set({ pairToken: clipSyncPairToken.value.trim() }).catch(() => null);
  if (r) clipSyncReady.value = r.ready === true;
}
async function saveClipSyncSkip() {
  const api = syncApi();
  if (!api) return;
  await api.set({ skipSensitive: clipSyncSkipSensitive.value }).catch(() => null);
}

// ===== 移动端：跨设备剪贴板同步（能力经 PlatformAdapter.clipboardSync 注入，ui 不直接依赖 @capacitor）=====
const clipSyncMobileSupported = ref(false);
const clipSyncMobileOn = ref(false);
const clipSyncMobileBusy = ref(false);
const clipSyncMobileEndpoint = ref('');
const clipSyncMobileToken = ref('');
const clipSyncMobileSkip = ref(true);

/** 惰性取适配器：core 动态导入（与上方 smsAdapter 同套路） */
async function clipSyncMobileAdapter() {
  const mod = await import('@yan-zhi/core');
  return mod.getPlatformAdapter().clipboardSync ?? null;
}
function readMobileApiBase(): string {
  try { return localStorage.getItem('mobile_api_base') || ''; } catch { return ''; }
}
onMounted(async () => {
  const a = await clipSyncMobileAdapter();
  if (!a?.isSupported?.()) return;
  clipSyncMobileSupported.value = true;
  const cfg = a.getConfig();
  clipSyncMobileOn.value = cfg.enabled;
  // 端点预填 mobile_api_base：远程模式它指向桌面节点（正确）；内嵌模式指向手机自己
  // （无意义），为空时用户必须手填 —— 与短信转发的 upstream 同一处理哲学
  clipSyncMobileEndpoint.value = cfg.endpoint || readMobileApiBase();
  clipSyncMobileToken.value = cfg.pairToken;
  clipSyncMobileSkip.value = cfg.skipSensitive;
});
const clipSyncMobileHint = computed(() =>
  clipSyncMobileOn.value
    ? '同步中：手机与电脑的复制内容会出现在彼此的列表里'
    : '未开启：需先填桌面节点地址与配对令牌',
);
async function saveClipSyncMobileEndpoint() {
  const a = await clipSyncMobileAdapter();
  if (!a) return;
  a.setConfig({ endpoint: clipSyncMobileEndpoint.value.trim() });
}
async function saveClipSyncMobileToken() {
  const a = await clipSyncMobileAdapter();
  if (!a) return;
  a.setConfig({ pairToken: clipSyncMobileToken.value.trim() });
}
async function saveClipSyncMobileSkip() {
  const a = await clipSyncMobileAdapter();
  if (!a) return;
  a.setConfig({ skipSensitive: clipSyncMobileSkip.value });
}
async function onClipSyncMobileToggle(v: boolean) {
  const a = await clipSyncMobileAdapter();
  if (!a) return;
  clipSyncMobileBusy.value = true;
  try {
    if (!v) {
      a.setConfig({ enabled: false });
      await a.stop();
      ElMessage.success('跨设备同步已关闭');
      return;
    }
    // 开启前确保端点/令牌已填，否则同步无意义（与短信转发开关同一处理哲学）
    if (!clipSyncMobileEndpoint.value.trim() || !clipSyncMobileToken.value.trim()) {
      clipSyncMobileOn.value = false;
      ElMessage.warning('请先填写同步端点与配对令牌（桌面端「短信验证码」页可复制）');
      return;
    }
    a.setConfig({ endpoint: clipSyncMobileEndpoint.value.trim(), pairToken: clipSyncMobileToken.value.trim() });
    const r = await a.start();
    if (!r.ok) {
      clipSyncMobileOn.value = false;
      a.setConfig({ enabled: false });
      ElMessage.error(r.reason || '开启失败');
      return;
    }
    a.setConfig({ enabled: true });
    ElMessage.success('跨设备同步已开启');
  } finally {
    clipSyncMobileBusy.value = false;
  }
}
function openClipSyncMobile() {
  void router.push('/clip-sync');
}
/** 一键填充：从同步端点拉配对令牌（桌面同机场景 = 本机后端） */
async function fillClipSyncToken() {
  const api = syncApi();
  if (!api) return;
  const r = await api.pair().catch(() => null);
  if (!r || r.ok === false) {
    ElMessage.error((r && r.error) || '获取配对令牌失败，请确认后端已启动');
    return;
  }
  clipSyncPairToken.value = String(r.token || '');
  const s = await api.set({ pairToken: clipSyncPairToken.value }).catch(() => null);
  if (s) clipSyncReady.value = s.ready === true;
  ElMessage.success('配对令牌已填充');
}
/** 重置令牌：两端都要同步更新，旧令牌立即失效 */
async function resetClipSyncToken() {
  const api = syncApi();
  if (!api) return;
  try {
    await ElMessageBox.confirm('重置后旧令牌立即失效，所有配对设备（含手机）都要重新填入新令牌。确定重置？', '重置配对令牌', { type: 'warning' });
  } catch { return; }
  const r = await api.resetToken().catch(() => null);
  if (!r || r.ok === false) {
    ElMessage.error((r && r.error) || '重置失败，请确认后端已启动');
    return;
  }
  clipSyncPairToken.value = String(r.token || '');
  const s = await api.set({ pairToken: clipSyncPairToken.value }).catch(() => null);
  if (s) clipSyncReady.value = s.ready === true;
  ElMessage.success('配对令牌已重置，请把新令牌填到其它设备');
}
/** 清空同步池：只删服务端同步历史，本地剪贴板历史不受影响 */
async function clearClipSyncPool() {
  const api = syncApi();
  if (!api) return;
  try {
    await ElMessageBox.confirm('清空后所有设备的同步历史都会删除，本地历史不受影响。确定清空？', '清空同步池', { type: 'warning' });
  } catch { return; }
  const r = await api.clear().catch(() => null);
  if (r && r.ok === false) { ElMessage.error(r.error || '清空失败'); return; }
  ElMessage.success('同步池已清空');
}


// ===== 聊天发送键三态互换（'enter' 默认与历史行为一致；'ctrlEnter' = Ctrl+Enter 发送 / Enter 换行）=====
const sendKeyMode = ref<'enter' | 'ctrlEnter'>(settingsStore.settings.sendKeyMode ?? 'enter');
watch(
  () => settingsStore.settings.sendKeyMode,
  (v) => { if (v === 'enter' || v === 'ctrlEnter') sendKeyMode.value = v; },
);
async function onSendKeyModeChange(v: 'enter' | 'ctrlEnter') {
  await settingsStore.update({ sendKeyMode: v });
}

const availableDefaultModels = computed(() =>
  platformStore.models.filter((m) => m.platformId === defaultPlatformId.value && m.enabled),
);
const availableMemoryExtractModels = computed(() =>
  platformStore.models.filter((m) => m.platformId === memoryExtractPlatformId.value && m.enabled),
);

// ===== 全局模型候选池（model-candidate-pools）=====
// POOL_SLOTS / POOL_LABELS / 分组口径统一取自 utils/model-pools.ts（唯一实现，避免各视图漂移）
const globalPools = ref<ModelPools>({ llm: [], vision: [], image: [], video: [], routing: 'priority' });
const poolSaving = ref(false);
const poolsReady = ref(false);
/**
 * 各槽位可选模型。
 * ★ 数据源必须是 modelPoolStore.allModels（跨全部平台的独立全量清单）——
 *   用 platformStore.models 会被 loadModels(pid) 整体替换成单平台清单而变空。
 * ★ 分组口径走 utils/model-pools.ts 的 groupModelsForSlot（唯一实现）。
 */
const poolSlotGroups = computed(() => {
  const src = poolModelsOf(modelPoolStore, platformStore.models);
  const out: Record<string, ReturnType<typeof groupModelsForSlot>> = {};
  for (const slot of POOL_SLOTS) {
    out[slot] = groupModelsForSlot(src, platformStore.platforms, slot);
  }
  return out;
});
async function saveGlobalPools() {
  poolSaving.value = true;
  try {
    const err = await modelPoolStore.saveGlobal(globalPools.value as any);
    if (err) ElMessage.error(err);
  } finally {
    poolSaving.value = false;
  }
}
autoSave(() => globalPools.value, () => saveGlobalPools(), () => poolsReady.value);

onMounted(async () => {
  await settingsStore.load();
  await platformStore.loadPlatforms();
  // 费用预算：与其它设置独立加载（失败不阻塞设置页其它块）
  void loadCostBudget();
  // 独立审查设置：同样独立加载（失败保持默认：开关关、模型空）
  void loadReviewerSettings();
  // 全局候选池：platformStore.loadPlatforms 只拉平台列表不带模型；候选池要跨所有平台选，
  // 先拉全量模型（独立清单，不受 loadModels(pid) 影响），再读已保存的全局池
  await modelPoolStore.ensureModels().catch(() => {});
  await modelPoolStore.loadHealth().catch(() => {});
  void modelPoolStore.load().then(() => {
    globalPools.value = { ...modelPoolStore.globalPools } as any;
    poolsReady.value = true;
  });
  defaultPlatformId.value = settingsStore.settings.defaultPlatformId;
  defaultModelId.value = settingsStore.settings.defaultModelId;
  liteMode.value = settingsStore.settings.liteMode;
  keepRecent.value = settingsStore.settings.keepRecent;
  novelTtsConcurrency.value = Number(settingsStore.settings.novelTtsConcurrency) || 5;
  novelComposeConcurrency.value = Math.max(0, Number(settingsStore.settings.novelComposeConcurrency) || 0);
  enableCompression.value = settingsStore.settings.enableCompression;
  nextStepSuggest.value = settingsStore.settings.nextStepSuggest !== false;
  memoryExtractPlatformId.value = settingsStore.settings.memoryExtractPlatformId;
  memoryExtractModelId.value = settingsStore.settings.memoryExtractModelId;
  if (defaultPlatformId.value) {
    await platformStore.loadModels(defaultPlatformId.value);
  }
  if (memoryExtractPlatformId.value) {
    await platformStore.loadModels(memoryExtractPlatformId.value);
  }
  // 抽取模型未配置 → 自动跟随全局默认模型（通常是 agnes 视觉模型），不再落到本地小模型
  if (!memoryExtractPlatformId.value || !memoryExtractModelId.value) {
    const pid = settingsStore.settings.defaultPlatformId || defaultPlatformId.value;
    const mid = settingsStore.settings.defaultModelId || defaultModelId.value;
    if (pid && mid) {
      if (pid !== memoryExtractPlatformId.value) await platformStore.loadModels(pid);
      const def = platformStore.models.find((m) => m.id === mid && m.enabled);
      if (def) {
        memoryExtractPlatformId.value = def.platformId;
        memoryExtractModelId.value = def.id;
        await settingsStore.update({
          memoryExtractPlatformId: memoryExtractPlatformId.value,
          memoryExtractModelId: memoryExtractModelId.value,
        });
      }
    }
  }
});

function setPalette(t: ThemeName) {
  settingsStore.update({ palette: t });
}

function setSkin(s: string) {
  settingsStore.update({ skin: s });
}

function setLayout(id: string) {
  settingsStore.update({ layout: id });
}

async function onPlatformChange() {
  defaultModelId.value = '';
  if (defaultPlatformId.value) {
    await platformStore.loadModels(defaultPlatformId.value);
    const def = platformStore.models.find((m) => m.platformId === defaultPlatformId.value && m.isDefault);
    defaultModelId.value = def?.id || '';
  }
  await settingsStore.update({
    defaultPlatformId: defaultPlatformId.value,
    defaultModelId: defaultModelId.value,
  });
}

watch([defaultModelId, keepRecent, enableCompression, novelTtsConcurrency, novelComposeConcurrency], async () => {
  await settingsStore.update({
    defaultModelId: defaultModelId.value,
    keepRecent: keepRecent.value,
    enableCompression: enableCompression.value,
    novelTtsConcurrency: novelTtsConcurrency.value,
    novelComposeConcurrency: novelComposeConcurrency.value,
  });
});

// 下一步建议开关：独立 watch（上面那组的字段语义是"上下文预算"，不要混进来）
watch(nextStepSuggest, async (v) => {
  await settingsStore.update({ nextStepSuggest: v });
});

async function onMemoryExtractPlatformChange() {
  memoryExtractModelId.value = '';
  if (memoryExtractPlatformId.value) {
    await platformStore.loadModels(memoryExtractPlatformId.value);
    const def = platformStore.models.find((m) => m.platformId === memoryExtractPlatformId.value && m.isDefault);
    memoryExtractModelId.value = def?.id || '';
  }
  await settingsStore.update({
    memoryExtractPlatformId: memoryExtractPlatformId.value,
    memoryExtractModelId: memoryExtractModelId.value,
  });
}

watch([memoryExtractPlatformId, memoryExtractModelId], async ([pid, mid]) => {
  if (pid === settingsStore.settings.memoryExtractPlatformId && mid === settingsStore.settings.memoryExtractModelId) return;
  await settingsStore.update({
    memoryExtractPlatformId: memoryExtractPlatformId.value,
    memoryExtractModelId: memoryExtractModelId.value,
  });
});

async function exportData() {
  try {
    const adapter = (await import('@yan-zhi/core')).getPlatformAdapter();
    // 动态读取所有用户表（排除 sqlite 内部表和向量索引表）
    const tableRows = await adapter.db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'vec_%' AND name NOT LIKE '_%'",
    );
    const identRe = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
    const tables = tableRows.map((r) => r.name).filter((n) => identRe.test(n));
    const data: Record<string, unknown> = {};
    for (const t of tables) {
      try { data[t] = await adapter.db.query(`SELECT * FROM "${t}"`); } catch {}
    }
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), version: 1, tables: tables.length, data }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-assistant-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success(`已导出 ${tables.length} 张表`);
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败');
  }
}

function triggerImport() {
  fileInput.value?.click();
}

async function importData(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    if (!backup.data || typeof backup.data !== 'object') {
      throw new Error('无效的备份文件格式');
    }
    await ElMessageBox.confirm(
      `将导入 ${Object.keys(backup.data).length} 张表的数据（备份于 ${backup.exportedAt || '未知时间'}），现有数据将被覆盖，确认？`,
      '导入确认',
      { type: 'warning', confirmButtonClass: 'yz-confirm-danger' },
    );
    // 表名/列名白名单校验：只允许合法 SQL 标识符，防注入
    const identRe = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
    const tableNames = Object.keys(backup.data).filter((t) => identRe.test(t));
    const adapter = (await import('@yan-zhi/core')).getPlatformAdapter();
    // 事务化导入：中途失败自动回滚，不丢数据
    await adapter.db.transaction(async () => {
      for (const table of tableNames) {
        const rows = backup.data[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        await adapter.db.exec(`DELETE FROM "${table}"`);
        for (const row of rows as Record<string, unknown>[]) {
          const cols = Object.keys(row).filter((c) => identRe.test(c));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const values = cols.map((c) => row[c]);
          await adapter.db.exec(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`, values);
        }
      }
    });
    ElMessage.success(`已导入 ${tableNames.length} 张表，刷新页面后生效`);
    // 重置文件 input，允许重复导入同一文件
    if (fileInput.value) fileInput.value.value = '';
  } catch (e: any) {
    if (e === 'cancel') return;
    ElMessage.error(e?.message || '导入失败');
  }
}

async function clearCache() {
  try {
    await ElMessageBox.confirm('清空缓存会删除所有任务和消息（保留平台/模型/MCP/Skill 配置），确认？', '危险操作', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await api.delete('/conversations/clear');
    ElMessage.success('已清空');
  } catch {}
}

// 商城服务端
const mpEnabled = ref(false);
const mpAuthType = ref('none');
const mpAuthValue = ref('');
const mpPort = ref(3001);

/**
 * 默认对外 IP：用户在「本机 IP」分区显式选定；未选则按 utils/lanIp 的
 * pickDefaultLanIp 自动取（优先物理网卡，排除 vEthernet/VMware/VPN 等虚拟网卡）。
 *
 * ★ 单一真相源：settings.defaultLanIp（持久化）。这里只做"解析成当前生效地址"，
 *   不另存一份 —— 否则换网后两处会漂移。
 * ★ 为什么不再回落 `window.location.hostname`：dev 下它是 localhost、
 *   打包版 file:// 下它是空串，两者都会把地址指回本机 —— 而这两个字段的用途
 *   恰恰是"给别人连"。宁可显示"未检测到"，也不能给一个别人连不通的地址。
 */
const preferredLanIp = computed(() =>
  pickDefaultLanIp(lanIps.value, settingsStore.settings.defaultLanIp),
);

const connectUrl = computed(() => {
  // 其他节点跨设备连接必须用局域网地址，localhost 仅本机可达
  const host = preferredLanIp.value || window.location.hostname || 'localhost';
  // ★ 端口取后端**实际监听**端口（lanPort 来自 /network/ip 回报），不用商城设置里的 mpPort：
  //   Electron 启动时固定下发 PORT，设置里的 port 改了也不改变监听端口，照它拼地址会连不上
  //   （2026-10-31 修：此前复制出去的连接地址在改过端口后必然不可达）。
  const port = lanPort.value || mpPort.value;
  return `http://${host}:${port}/api/marketplace`;
});

async function onMpToggle(v: boolean) {
  const r = await toolsStore.setMarketplaceConfig({ enabled: v });
  if (r.persisted === 'local') {
    ElMessage.info('已暂存到本地（后端接口未就绪，恢复后将自动同步）');
  } else {
    ElMessage.success('商城服务端配置已保存');
  }
}
async function onMpAuthChange() {
  await toolsStore.setMarketplaceConfig({
    auth: { authType: mpAuthType.value, token: mpAuthValue.value },
  });
}
async function onMpPortChange() {
  await toolsStore.setMarketplaceConfig({ port: mpPort.value });
}
function copyUrl() {
  navigator.clipboard.writeText(connectUrl.value).then(() => ElMessage.success('已复制连接地址'));
}

// ===== 短信验证码中继 =====
/** 上报地址：与 connectUrl 同源同口径（默认 IP 单一真相源），移动端跨设备必须用局域网地址。 */
const smsUpstreamUrl = computed(() => {
  const host = preferredLanIp.value || window.location.hostname || 'localhost';
  return `http://${host}:${lanPort.value}/api/verification-codes`;
});

/**
 * Web 服务地址：别人浏览器直接开这个就能进本节点的完整 Web 界面
 * （后端 index.ts 已托管前端静态资源，数据与本机共享同一后端）。
 * ★ 与另两个地址同源同口径 —— 都是"默认 IP + 端口"，只差路径后缀。
 *   「局域网访问」tab 里有每个 IP 的完整列表（含复制/打开浏览器），
 *   这里给的是**当前默认 IP 那一个**，与上面两行预披露成一组，免得用户来回切 tab。
 */
const webServiceUrl = computed(() => {
  const host = preferredLanIp.value || window.location.hostname || 'localhost';
  return `http://${host}:${lanPort.value}`;
});

function copyText(text: string, okMsg = '已复制') {
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => ElMessage.success(okMsg)).catch(() => ElMessage.warning('复制失败，请手动选择'));
}

// ===== 共享服务 / 导出壳安装包（2026-11-08，docs/安装版导出壳安装包-方案-2026-11-08.md）=====
// 完整桌面版当共享主机：multi 多用户 + 一键导出轻量壳（后端地址烘焙本机内网 IP）给同事。
// 仅 Electron 且有本机后端（hasLocalBackend）时可见：壳/Web/移动端不该看到"把自己当主机"。
const electronShared = (window as any).electronAPI?.sharedServer;
const isDesktopHost = computed(() =>
  !!((window as any).electronAPI?.hasLocalBackend) && !isCapacitor,
);
const sharedInfo = ref<{
  authMode?: string; authModeLocked?: boolean; isPackaged?: boolean; version?: string; apiPort?: number;
  lanIps?: Array<{ name: string; address: string }>;
} | null>(null);
const firewallKnown = ref(false);
const fwExists = ref(false);
const exportBaseDraft = ref('');
const exporting = ref(false);
const exportProgress = ref<{ phase: string; detail?: string; pct?: number } | null>(null);
const lastExportPath = ref('');
const exportResultMsg = ref('');
const sharedAuthMulti = computed(() => sharedInfo.value?.authMode === 'multi');
/** 同事连接地址：与 connectUrl/webServiceUrl 同一默认 IP 真相源（preferredLanIp），端口取后端实际监听端口 */
const sharedConnectUrl = computed(() => {
  const ip = preferredLanIp.value;
  const port = sharedInfo.value?.apiPort || lanPort.value;
  return ip ? `http://${ip}:${port}` : '';
});
async function loadSharedInfo() {
  if (!electronShared?.info) return;
  const r = await electronShared.info();
  if (!r?.ok) return;
  sharedInfo.value = r;
  if (!exportBaseDraft.value) {
    const ip = preferredLanIp.value || r.lanIps?.[0]?.address || '';
    if (ip) exportBaseDraft.value = `http://${ip}:${r.apiPort}`;
  }
}
async function loadFirewallState() {
  if (!electronShared?.firewallStatus) return;
  const r = await electronShared.firewallStatus();
  if (r?.ok) { fwExists.value = !!r.exists; firewallKnown.value = true; }
}
async function allowFirewall() {
  const r = await electronShared?.firewallAllow?.();
  if (r?.ok) { fwExists.value = true; firewallKnown.value = true; ElMessage.success('防火墙已放行本机后端端口'); }
  else ElMessage.error(r?.error || '放行失败（需要管理员授权）');
}
function toggleSharedMode(v: boolean | string | number) {
  const on = v === true || v === 'true' || v === 1;
  const tip = on
    ? '开启后本机后端将变为多用户模式（multi），同事需用账号登录、数据按账号隔离，应用会自动重启使配置生效。确认开启？'
    : '关闭后恢复本地单机模式（guest），已有账号数据保留但不再要求登录，应用会自动重启。确认关闭？';
  ElMessageBox.confirm(tip, '切换共享服务模式', { type: 'warning' })
    .then(async () => {
      const r = await electronShared.setMode(on ? 'multi' : 'guest');
      if (!r?.ok) { ElMessage.error(r?.error || '切换失败'); return; }
      ElMessage.success('配置已保存，应用即将重启…');
    })
    .catch(() => {});
}
function goAdminUsers() {
  void router.push('/admin/users');
}
async function startExport() {
  if (!electronShared?.exportShell) return;
  const base = exportBaseDraft.value.trim().replace(/\/+$/, '');
  if (base && !/^https?:\/\//i.test(base)) { ElMessage.error('后端地址必须以 http:// 或 https:// 开头'); return; }
  const picked = await electronShared.pickExportDir();
  if (!picked?.ok || !picked.dir) return;
  exporting.value = true;
  exportResultMsg.value = '';
  lastExportPath.value = '';
  exportProgress.value = { phase: '准备导出…', pct: 0 };
  // 进度事件在导出期间持续到达；off 在 finally 解绑（窗口关闭也安全：主进程侧已 try/catch）
  const off = electronShared.onExportProgress?.((p: { phase: string; detail?: string; pct?: number }) => { exportProgress.value = p; });
  try {
    const r = await electronShared.exportShell({ destDir: picked.dir, serverBase: base });
    if (r?.ok) {
      lastExportPath.value = String(r.outputPath || '');
      exportResultMsg.value = `导出完成：${r.outputPath}${r.warning ? `（${r.warning}）` : ''}`;
      ElMessage.success('网络版客户端导出完成');
    } else {
      exportResultMsg.value = r?.error || '导出失败';
      ElMessage.error(exportResultMsg.value);
    }
  } finally {
    off?.();
    exporting.value = false;
  }
}
async function openExported() {
  if (lastExportPath.value) await electronShared?.openExported?.(lastExportPath.value);
}
// 首次切到本分区时再拉信息（electronAPI 不存在的 Web/移动端天然跳过）。
// ★ immediate 必须有：pane 模式下 props.pane 的 watch（上方，immediate）
//   在本 watch 注册**之前**就把 tab 置成 'shared'，非 immediate 会错过这次赋值 ⇒ 永远拉不到 info。
watch(tab, (t) => {
  if (t === 'shared') {
    if (!sharedInfo.value) void loadSharedInfo();
    if (!firewallKnown.value) void loadFirewallState();
  }
}, { immediate: true });

function copyCode(code: string) {
  copyText(code, `已复制验证码 ${code}`);
}
function formatClock(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
async function onResetPairToken() {
  try {
    await ElMessageBox.confirm('重新生成后旧令牌立即失效，移动端需要重新填写。确定继续？', '重新生成配对令牌', { type: 'warning' });
  } catch { return; }
  const t = await vcode.resetPairToken();
  if (t) ElMessage.success('已生成新令牌');
}
async function onClearCodes() {
  try {
    await ElMessageBox.confirm('将清空本机全部未过期验证码记录。确定继续？', '清空验证码', { type: 'warning' });
  } catch { return; }
  const n = await vcode.clear();
  ElMessage.success(`已清空（${n} 条）`);
}

// ===== 移动端：短信转发开关（能力经 PlatformAdapter.smsForward 注入，ui 不直接依赖 @capacitor）=====
const smsSupported = ref(false);
const smsForwardOn = ref(false);
const smsForwardBusy = ref(false);
/** 惰性取适配器：core 动态导入（与本文件既有 getPlatformAdapter 用法一致，避免静态依赖） */
async function smsAdapter() {
  const mod = await import('@yan-zhi/core');
  return mod.getPlatformAdapter().smsForward;
}
onMounted(async () => {
  const a = await smsAdapter();
  if (a) {
    smsSupported.value = !!a.isSupported?.();
    smsForwardOn.value = a.getConfig().enabled;
  }
});
async function onSmsForwardToggle(v: boolean) {
  const a = await smsAdapter();
  if (!a) return;
  smsForwardBusy.value = true;
  try {
    if (!v) {
      a.setConfig({ enabled: false });
      await a.stop();
      ElMessage.success('已关闭短信转发');
      return;
    }
    // 开启前确保上报地址已填（否则拿不到后端地址，转发无意义）
    a.setConfig({ upstream: smsUpstreamUrl.value, token: vcode.pairToken });
    const r = await a.start();
    if (!r.ok) {
      smsForwardOn.value = false;
      a.setConfig({ enabled: false });
      ElMessage.error(r.reason || '开启失败');
      return;
    }
    a.setConfig({ enabled: true });
    ElMessage.success('已开启短信转发');
  } finally {
    smsForwardBusy.value = false;
  }
}

// 局域网访问
const lanIps = ref<Array<{ name: string; address: string }>>([]);
const lanPort = ref(3001);
const lanLoading = ref(false);

/**
 * 默认对外 IP 的读写（设置页「本机 IP」分区）。
 * 存地址不存网卡名：地址比适配器名更稳；失效时 pickDefaultLanIp 自动回落。
 * 写 '' = 恢复自动选择（优先物理网卡）。
 */
const defaultLanIp = computed({
  get: () => settingsStore.settings.defaultLanIp,
  set: (v: string) => { void settingsStore.update({ defaultLanIp: v || '' }); },
});
/** 当前生效的默认 IP 是否来自用户显式选择（用于"恢复自动"按钮的可用态） */
const hasManualLanIp = computed(() => !!settingsStore.settings.defaultLanIp);

/**
 * 后端是否托管前端静态资源（来自 /api/network/ip 的 webServed）。
 *   true  → `http://<IP>:<PORT>/` 能打开完整 Web 界面（打包版默认如此）；
 *   false → dev 模式按设计不托管，打开只会得到 Express 的 `Cannot GET /`
 *           （`/api/*` 不受影响，商城/短信类地址照常可用）；
 *   null  → 尚未问到（加载中 / 请求失败），此时**不展示任何状态**，
 *           避免把"未知"渲染成"不可用"造成误报。
 */
const webServed = ref<boolean | null>(null);

async function loadLanIps() {
  lanLoading.value = true;
  try {
    const r = await api.get<any>('/network/ip');
    // ★★★ 解析层级（2026-10-17 修）：apiFetch 已把后端 `{data: X, ...meta}` 解包成
    //   `{ data: X, ...meta }`（单层）—— 此处原先又按 `data.data` 多解一层，
    //   `Array.isArray(undefined)` 恒 false ⇒ lanIps 永远是 [] ⇒ 所有"连接地址"
    //   静默落到 localhost。解析口径收口到 utils/lanIp.ts（兼容三种形态，别再手写）。
    const { ips, port, webServed: served } = parseNetworkIpResponse(r);
    if (port) lanPort.value = port;
    // 后端是否托管前端静态资源：true=Web 界面可达；false=dev 模式按设计不托管，
    // 打开根路径只会得到 Cannot GET /（API 类路径全部正常）；undefined=没问到（不表态）。
    webServed.value = served ?? null;
    // 排序 = 默认 IP 贯通：用户选的置顶，其后物理网卡，最后虚拟网卡。
    // 所有取 lanIps[0] 的地方（connectUrl / openLanFirst / 局域网 tab 首行）自动跟随。
    lanIps.value = sortLanIps(ips, settingsStore.settings.defaultLanIp);
  } catch {
    lanIps.value = [];
  } finally {
    lanLoading.value = false;
  }
}

function copyLanUrl(ip: string) {
  navigator.clipboard.writeText(`http://${ip}:${lanPort.value}`).then(() => ElMessage.success('已复制地址'));
}

// 远程控制（remote-control 插件）：授权码查看/换码/自定义。
// 授权码属于「被控端主人」的管理面信息，/status 只对带 x-rc-host-key 的请求返回码值；
// hostkey 本身仅用于 Web UI（桌面端本机）标识，真正的门禁是 license + 插件启停。
const rcEnabled = ref(false);
const rcCode = ref('');
const rcMode = ref('');
const rcCustom = ref('');
let rcHostKey = '';

async function loadRcStatus() {
  try {
    const k = await api.get<any>('/plugin/remote-control/hostkey');
    if ('error' in k || !k?.data?.key) { rcEnabled.value = false; return; }
    rcHostKey = String(k.data.key);
    const r = await fetch(`${API_BASE}/plugin/remote-control/status`, {
      headers: { ...buildRequestHeaders(), 'x-rc-host-key': rcHostKey },
    });
    const body = await r.json();
    if (body?.error) { rcEnabled.value = false; return; }
    rcEnabled.value = true;
    rcCode.value = String(body?.data?.code?.current || '');
    rcMode.value = String(body?.data?.mode || '');
  } catch {
    rcEnabled.value = false;
  }
}

async function rotateRcCode() {
  try {
    const r = await api.post<any>('/plugin/remote-control/code/rotate');
    if ('error' in r) { ElMessage.error(r.error || '换码失败'); return; }
    rcCode.value = String(r?.data?.current || '');
    ElMessage.success('已生成新授权码（旧码立即失效）');
  } catch (e) {
    ElMessage.error((e as Error)?.message || '换码失败');
  }
}

async function applyRcCustom() {
  const code = rcCustom.value.trim();
  if (!code) return;
  try {
    const r = await api.post<any>('/plugin/remote-control/code/custom', { code });
    if ('error' in r) { ElMessage.error(r.error || '设置失败'); return; }
    rcCode.value = String(r?.data?.current || code);
    ElMessage.success('自定义授权码已生效');
  } catch (e) {
    ElMessage.error((e as Error)?.message || '设置失败');
  }
}

function copyRcInvite() {
  const ip = preferredLanIp?.value || '';
  if (!ip || !rcCode.value) return;
  const text = `言智远程控制：浏览器打开 http://${ip}:${lanPort.value}/remote?code=${rcCode.value} 即可连接（首次需在本机点允许）`;
  navigator.clipboard.writeText(text).then(() => ElMessage.success('已复制邀请信息'));
}

// 控制端地址二维码：**带授权码**（http://ip:port/remote?code=码）——手机系统相机扫码
// 即打开 /remote 并自动发起配对（被控端确认弹窗照常把关）；码与卡片上大字展示的是
// 同一个秘密，编码进二维码不增加暴露面。插件未启用/未检出 IP 时留空。
const rcQrUrl = ref('');
const rcInviteUrl = computed(() =>
  rcEnabled.value && preferredLanIp?.value && rcCode.value
    ? `http://${preferredLanIp.value}:${lanPort.value}/remote?code=${encodeURIComponent(rcCode.value)}`
    : '',
);
watch(
  rcInviteUrl,
  async (u) => {
    if (!u) { rcQrUrl.value = ''; return; }
    try { rcQrUrl.value = await QRCode.toDataURL(u, { width: 132, margin: 1 }); } catch { rcQrUrl.value = ''; }
  },
  { immediate: true },
);

// 打开控制页：桌面端走独立子窗口（主窗口 window.open 同源地址会被 setWindowOpenHandler
// 拦掉；且 /remote 是全屏裸路由，主窗口内跳转没有返回钮）——用完即关不打扰主界面；
// Web 端新标签页（浏览器可后退）。
function openRemotePage(tab?: 'host' | 'android') {
  const target = tab ? { path: '/remote', query: { tab } } : { path: '/remote' };
  const w = window as unknown as { electronAPI?: { childWindow?: { open?: (o: Record<string, unknown>) => Promise<unknown> } } };
  if (w.electronAPI?.childWindow?.open) {
    void w.electronAPI.childWindow.open({ key: 'remote-control', route: target, width: 1100, height: 760 });
    return;
  }
  // ★ 移动端（2026-10-25）：应用内跳转 —— Capacitor WebView 的 window.open('_blank')
  //   不可靠（默认拦外部窗口），且 /remote 自带返回钮（history.back），直接推路由即可。
  if (isCapacitor) {
    void router.push(target);
    return;
  }
  const href = router?.resolve ? router.resolve(target).href : (tab ? `/#/remote?tab=${tab}` : '/#/remote');
  window.open(href, '_blank');
}

function openLan(ip: string) {
  const url = `http://${ip}:${lanPort.value}`;
  // ★ 后端未托管前端静态资源时（dev 模式按设计如此，见 server/index.ts resolveWebDist），
  //   打开这个地址只会得到 Express 的 `Cannot GET /`（404）。此处**不拦路**（用户可能就是
  //   想亲眼确认，或本地另有 dist 想手动开），但必须先说清原因，否则用户无从判断
  //   —— 2026-10-17 用户实测踩过：点了「打开浏览器」看到 Cannot GET /，完全不知道
  //   问题是"dev 不托管前端"而不是 IP 选错或网络不通。
  if (webServed.value === false) {
    ElMessage.warning({
      message: '当前运行模式未托管 Web 前端，打开后会显示 Cannot GET /（API 类地址不受影响）。局域网访问 Web 界面请使用打包版。',
      duration: 6000,
      showClose: true,
    });
  }
  const w = window as any;
  // 桌面端优先用系统默认浏览器打开（Electron shell.openExternal），web 端回退新标签页
  if (w.electronAPI?.shell?.openExternal) {
    w.electronAPI.shell.openExternal(url);
    ElMessage.success('已在系统浏览器打开');
  } else if (w.open) {
    w.open(url, '_blank', 'noopener,noreferrer');
    ElMessage.success('已在新标签页打开');
  } else {
    ElMessage.warning('当前环境无法打开浏览器，请手动访问 ' + url);
  }
}

function openLanFirst() {
  if (lanIps.value.length > 0) openLan(lanIps.value[0].address);
  else ElMessage.warning('未检测到局域网 IP');
}

// ===== 局域网节点发现（扫描经本端后端做，移动端可一键设为后端）=====
const lanNodes = ref<Array<{ ip: string; port: number; isSelf: boolean }>>([]);
const nodeScanning = ref(false);
const nodeScanDone = ref(false);

async function scanLanNodes() {
  nodeScanning.value = true;
  try {
    const r = await api.post<any>('/lan/discover-nodes', {});
    // ★ 同族解析 bug（2026-10-17 修）：apiFetch 已单层解包，`data` 即业务体
    //   （{ nodes, subnets, openCount, durationMs }）。原先读 `data.data.nodes`
    //   ⇒ 恒为空 ⇒ 每次扫描都弹"未发现言智节点"。
    const data = r && 'data' in r ? (r.data as any) : r;
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    lanNodes.value = nodes;
    if (!lanNodes.value.length) ElMessage.info(`扫描完成（${Math.round((data?.durationMs || 0) / 100) / 10}s），未发现言智节点`);
  } catch (e) {
    lanNodes.value = [];
    ElMessage.error('扫描失败: ' + ((e as Error).message || '未知错误'));
  } finally {
    nodeScanning.value = false;
    nodeScanDone.value = true;
  }
}

function useNodeAsBackend(n: { ip: string; port: number }) {
  try {
    setMobileApiBase(`http://${n.ip}:${n.port}`);
  } catch (e) {
    ElMessage.error((e as Error).message || '保存失败');
    return;
  }
  ElMessage.success(`已设为后端 http://${n.ip}:${n.port}，正在重载…`);
  setTimeout(() => location.reload(), 600);
}

function copyNodeUrl(n: { ip: string; port: number }) {
  navigator.clipboard.writeText(`http://${n.ip}:${n.port}`).then(() => ElMessage.success('已复制地址'));
}

/** 「重看引导」（总方案 §八-15）：清除完成标记，下次启动重新出现三步引导 */
function replayOnboarding() {
  resetOnboarding();
  ElMessage.success('已重置新手引导，下次启动将重新显示');
}

// ===== 当前数据目录（「关于」页，2026-10-09）=====
// 解决双库 issue 的真痛点：「跑在哪套数据上」不可见 → 用户误判「数据丢了」。
// ★ 单一真相源：路径由服务端 db.ts 的 dataDir 给出，前端不自己拼（拼必然漂移）。
type DataDirInfo = {
  dir: string; dbFile: string; dbExists: boolean; dbBytes: number;
  instance: 'dev' | 'packaged' | 'unknown'; instanceNote: string;
};
const dataDirInfo = ref<DataDirInfo | null>(null);
async function loadDataDirInfo() {
  try {
    const r = await api.get<DataDirInfo>('/system/data-dir');
    if ('error' in r) return;   // 失败静默：这只是展示信息，不该打扰用户
    dataDirInfo.value = r.data;
  } catch { /* 同上 */ }
}
function copyDataDir() {
  const p = dataDirInfo.value?.dir;
  if (!p) return;
  navigator.clipboard.writeText(p).then(() => ElMessage.success('已复制数据目录路径'));
}
/** 库体积展示（字节 → 人类可读）。 */
function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

// ===== 电脑资源状态（仅超级管理员可见，设置 → 关于）=====
type PressureStatus = {
  level: 'normal' | 'warn' | 'critical';
  memFreeRatio: number;
  memoryUsedRatio: number;
  cpuPct: number;
  checkpointEveryStep: boolean;
  autoPauseActive: boolean;
  pauseAt: 'off' | 'warn' | 'critical';
  autoPausedTaskCount: number;
  thresholds: {
    warnMemFreeRatio: number;
    criticalMemFreeRatio: number;
    warnCpuPct: number;
    criticalCpuPct: number;
    confirmCount: number;
  };
  sampleIntervalMs: number;
  updatedAt: number;
};
const pressureStatus = ref<PressureStatus | null>(null);
const pressureLoading = ref(false);
const pressureLoadError = ref(false);
let pressureTimer: ReturnType<typeof setInterval> | null = null;
const pressureLevelText = computed(() => ({
  normal: '运行正常',
  warn: '资源偏紧',
  critical: '资源保护中',
}[pressureStatus.value?.level || 'normal']));
const pressureTagType = computed<'success' | 'warning' | 'danger'>(() => {
  if (pressureStatus.value?.level === 'critical') return 'danger';
  if (pressureStatus.value?.level === 'warn') return 'warning';
  return 'success';
});
const pressureModeText = computed(() => {
  const s = pressureStatus.value;
  if (!s) return '';
  if (s.autoPauseActive) return '已自动暂停新任务，等待电脑恢复后继续';
  if (s.checkpointEveryStep) return '已开启每步落盘，任务继续运行';
  return '电脑状态正常，首步/工具边界按需落盘';
});
const pressureUpdatedText = computed(() => {
  const ts = Number(pressureStatus.value?.updatedAt || 0);
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `更新于 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
});
async function loadPressureStatus() {
  if (pressureLoading.value) return;
  pressureLoading.value = true;
  try {
    const r = await api.get<PressureStatus>('/system-admin/pressure');
    if ('error' in r) {
      pressureLoadError.value = true;
      return;
    }
    pressureStatus.value = r.data;
    pressureLoadError.value = false;
  } catch {
    pressureLoadError.value = true;
  } finally {
    pressureLoading.value = false;
  }
}
function startPressurePolling() {
  stopPressurePolling();
  void loadPressureStatus();
  pressureTimer = setInterval(() => { void loadPressureStatus(); }, 5000);
}
function stopPressurePolling() {
  if (pressureTimer) {
    clearInterval(pressureTimer);
    pressureTimer = null;
  }
}

onMounted(() => {
  if (canViewSystemSettings.value) {
    void loadLanIps();
    void loadRcStatus();
    void loadDataDirInfo();
  }
  const extApi = (window as any).electronAPI?.extensions;
  if (canViewSystemSettings.value && extApi?.mode) {
    extApi.mode().then((r: any) => { if (r?.mode) extensionsMode.value = r.mode; }).catch(() => { /* ignore */ });
  }
});

// 短信验证码面板：仅在「本职区可见」时轮询（切走/卸载立刻停，避免无谓请求堆积）。
// tab 值随 external pane 同步（见上方 watch），故这里直接看 tab。
watch(tab, (t) => {
  if (canViewSystemSettings.value && t === 'verification') vcode.startPolling();
  else vcode.stopPolling();
  if (t === 'about' && canViewSystemSettings.value) startPressurePolling();
  else stopPressurePolling();
}, { immediate: true });
onBeforeUnmount(() => {
  vcode.stopPolling();
  stopPressurePolling();
});
watch(canViewSystemSettings, (allowed) => {
  if (!allowed && SYSTEM_SETTINGS_TABS.has(tab.value)) tab.value = 'general';
  if (!allowed) vcode.stopPolling();
  if (!allowed) stopPressurePolling();
});

onMounted(async () => {
  if (!canViewSystemSettings.value) return;
  await toolsStore.loadMarketplaceConfig();
  mpEnabled.value = toolsStore.marketplaceEnabled;
  mpAuthType.value = toolsStore.marketplaceAuth.authType || 'none';
  mpAuthValue.value = toolsStore.marketplaceAuth.token || '';
  mpPort.value = toolsStore.marketplacePort || 3001;
});
</script>

<style scoped>
/* 全局模型候选池：策略一行 + 槽位卡片按宽度自适应填满整行（auto-fit，不固定 2 列留白） */
.pool-global-grid { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 100%; }
.pool-global-strategy { display: flex; align-items: center; gap: 10px; }
.pool-global-slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.pool-global-row {
  display: flex; flex-direction: column; align-items: stretch; gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-fill-color-blank);
}
.pool-global-label { font-size: 12px; font-weight: 600; color: var(--el-text-color-regular); }
.pool-global-strategy .pool-global-label { font-weight: 500; color: var(--el-text-color-secondary); }
.pool-routing-control { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
/* 说明收进图标 hover，改动自动保存 */
.pool-global-tip-icon { flex: none; font-size: 13px; color: var(--el-text-color-placeholder); cursor: help; }
@media (max-width: 760px) { .pool-global-slots { grid-template-columns: 1fr; } }

/* .page / .page-title come from App.vue global */
.page-title { margin-bottom: 24px; }
/* 桌面分组导航：外层壳承载玻璃底，分组胶囊与子分段各占一行 */
.settings-shell { display: contents; }
.settings-shell.is-grouped {
  display: block;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  border-radius: var(--radius-md);
  padding: 6px 12px 8px;
}
.settings-group-bar,
.settings-sub-bar {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 12px;
  background: rgba(128,128,128,.10);
  margin-bottom: 4px;
  overflow-x: auto;
}
.settings-sub-bar {
  background: rgba(128,128,128,.06);
  border-radius: 10px;
  padding: 2px;
  margin-bottom: 6px;
}
.settings-group-tab,
.settings-sub-tab {
  border: none;
  background: transparent;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  padding: 5px 12px;
  border-radius: 9px;
  white-space: nowrap;
  cursor: pointer;
  transition: background .15s, color .15s;
}
.settings-group-tab:hover,
.settings-sub-tab:hover { color: var(--color-primary); background: rgba(128,128,128,.10); }
.settings-group-tab.active { color: #fff; background: var(--color-primary); }
.settings-sub-tab.active { color: var(--color-primary); background: var(--glass-bg); font-weight: 600; }
.glass-tabs.is-grouped {
  background: transparent;
  backdrop-filter: none;
  border-radius: 0;
  padding: 0;
}
.glass-tabs.is-grouped > :deep(.el-tabs__header) { display: none; }
.glass-tabs { background: var(--glass-bg); backdrop-filter: var(--glass-filter); border-radius: var(--radius-md); padding: 10px 16px 14px; }
/* 分段胶囊 tab：去默认下划线，选中填色圆角，紧凑省高 */
.glass-tabs > :deep(.el-tabs__header) { margin-bottom: 10px; }
.glass-tabs > :deep(.el-tabs__header .el-tabs__nav) { border: none; background: rgba(128,128,128,.10); border-radius: 12px; padding: 4px; gap: 2px; }
.glass-tabs > :deep(.el-tabs__header .el-tabs__nav-wrap::after) { display: none; }
.glass-tabs > :deep(.el-tabs__header .el-tabs__active-bar) { display: none; }
.glass-tabs > :deep(.el-tabs__header .el-tabs__item) { border: none; height: auto; line-height: 1.2; padding: 7px 14px; border-radius: 9px; color: var(--color-text); font-weight: 500; transition: background .15s, color .15s; }
.glass-tabs > :deep(.el-tabs__header .el-tabs__item:hover) { color: var(--color-primary); background: rgba(128,128,128,.10); }
.glass-tabs > :deep(.el-tabs__header .el-tabs__item.is-active) { color: #fff; background: var(--color-primary); }
/* pane 模式（独立设置子页内嵌）：tab 头由子页导航承担，隐藏自身 tab 条 */
.glass-tabs.is-pane > :deep(.el-tabs__header) { display: none; }
.settings-feature-pane {
  height: calc(100vh - 280px);
  min-height: 520px;
  max-height: 760px;
  overflow: hidden;
}
.settings-feature-pane :deep(.page-frame) { height: 100%; }
.settings-feature-pane :deep(.pf-header) { padding: 0 0 12px; }
.settings-feature-pane :deep(.pf-toolbar) { padding: 0 0 10px; }
.settings-feature-pane :deep(.settings-feature-loading) {
  height: 100%;
  min-height: 280px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--color-text-secondary);
  font-size: 13px;
}
.settings-feature-pane :deep(.settings-feature-spinner) {
  width: 16px;
  height: 16px;
  border: 2px solid color-mix(in srgb, var(--color-primary) 18%, transparent);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: settings-feature-spin .8s linear infinite;
}
@keyframes settings-feature-spin {
  to { transform: rotate(360deg); }
}
/* 移动端设置分组内的真实管理页：外层分组标题 + 子分页已经承担页头，内嵌 PageFrame
   只保留有操作意义的头部区域，避免“模型与智能 / 模型服务 / 模型平台管理”三层标题叠罗汉。 */
.glass-tabs.is-mobile-group {
  padding: 4px 0 0;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
}
.glass-tabs.is-mobile-group .settings-feature-pane {
  height: calc(100dvh - 190px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
  min-height: 320px;
  max-height: none;
}
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-models :deep(.pf-heading .pf-text),
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-agents :deep(.pf-heading .pf-text) {
  display: none;
}
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-models :deep(.pf-header) {
  padding: 0 0 8px;
  align-items: center;
}
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-skills :deep(.pf-header:not(.has-back):not(.has-actions)),
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-tools :deep(.pf-header:not(.has-back):not(.has-actions)) {
  display: none;
}
.glass-tabs.is-mobile-group .settings-feature-pane.is-feature-tools :deep(.pf-toolbar) {
  display: none;
}

/* ===== 移动端首层置顶直达卡：手机控手机 / 远程控制（用户反馈入口难找） ===== */
.rc-quick-entry {
  margin-bottom: 14px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 45%, var(--glass-border));
  border-radius: 14px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 16%, var(--glass-bg)), var(--glass-bg));
  backdrop-filter: var(--glass-filter);
}
.rc-quick-head { display: flex; align-items: center; gap: 12px; }
.rc-quick-icon {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: #fff;
  background: var(--color-primary);
}
.rc-quick-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.rc-quick-text strong { font-size: 15px; color: var(--color-text); }
.rc-quick-text span { font-size: 12px; color: var(--color-text-secondary); line-height: 1.4; }
.rc-quick-actions { display: flex; gap: 10px; margin-top: 12px; }
.rc-quick-btn {
  flex: 1;
  min-height: 44px;
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  background: var(--glass-bg);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.rc-quick-btn.is-primary { background: var(--color-primary); border-color: var(--color-primary); color: #fff; }
.rc-quick-btn:active { opacity: 0.85; }

/* ===== 移动端首层分组入口列表 + 二级子页（spec「设置页双端布局」） =====
   仅移动外壳分支渲染这些类；行高 ≥44px 触控标准，样式全部走 token。 */
.settings-group-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.settings-group-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 10px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  color: var(--color-text);
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, border-color 0.15s;
}
.settings-group-row:active { background: var(--glass-bg-hover); }
.settings-group-icon {
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
}
.settings-group-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.settings-group-name { font-size: 14px; font-weight: 600; }
.settings-group-desc {
  font-size: 12px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.settings-group-arrow { flex-shrink: 0; color: var(--color-text-secondary); }

/* 二级子页内多 tab 分组的页内子分段 */
.mobile-sub-tabs {
  display: flex;
  flex-wrap: nowrap;
  gap: 8px;
  margin-bottom: 12px;
  overflow-x: auto;
  scrollbar-width: none;
}
.mobile-sub-tabs::-webkit-scrollbar { display: none; }
.mobile-sub-tab {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 16px;
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  background: var(--glass-bg);
  color: var(--color-text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.mobile-sub-tab.active {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
}

.mobile-feature-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 12px;
}

.mobile-feature-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mobile-feature-row,
.mobile-feature-manage {
  display: grid;
  width: 100%;
  min-height: 62px;
  grid-template-columns: 40px minmax(0, 1fr) 18px;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--glass-border);
  border-radius: 13px;
  background: var(--glass-bg);
  color: var(--color-text);
  font: inherit;
  text-align: left;
}

.mobile-feature-row:active,
.mobile-feature-manage:active {
  background: var(--glass-bg-hover);
}

.mobile-feature-icon {
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  border-radius: 11px;
  background: color-mix(in srgb, var(--color-primary) 11%, transparent);
  color: var(--color-primary);
}

.mobile-feature-icon.is-manage {
  background: color-mix(in srgb, #0f9f83 11%, transparent);
  color: #0f9f83;
}

.mobile-feature-copy {
  min-width: 0;
}

.mobile-feature-copy strong,
.mobile-feature-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-feature-copy strong {
  font-size: 14px;
  line-height: 1.35;
}

.mobile-feature-copy small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.mobile-feature-arrow {
  color: var(--color-text-tertiary);
}

.mobile-feature-manage {
  margin-top: 2px;
  border-style: dashed;
}

.mobile-feature-empty {
  padding: 26px 12px;
  border: 1px dashed var(--glass-border);
  border-radius: 13px;
  color: var(--color-text-secondary);
  font-size: 12.5px;
  text-align: center;
}

@media (max-width: 767px) {
  .page-title { font-size: 18px; margin-bottom: 16px; }
  .glass-tabs { padding: 12px; }
  .glass-tabs > :deep(.el-tabs__header) { margin-bottom: 12px; }
  /* ★ Task 10.4：窄屏 tab 由「横向滚动」改「多行平铺列表」——
     10 个 tab 横排必溢出，藏进横向滚动在触屏上等于不可发现（无箭头提示）。
     直接换行平铺：全部分区入口一眼可见，行高提到 44px 触控标准。
     滚动箭头/位移与激活下划线在换行布局下语义失效，一并停用。 */
  .glass-tabs > :deep(.el-tabs__header .el-tabs__nav-wrap::after) { display: none; }
  .glass-tabs > :deep(.el-tabs__header .el-tabs__nav-scroll) { overflow: visible; }
  .glass-tabs > :deep(.el-tabs__header .el-tabs__nav) {
    flex-wrap: wrap;
    transform: none !important;
  }
  .glass-tabs > :deep(.el-tabs__header .el-tabs__nav-prev),
  .glass-tabs > :deep(.el-tabs__header .el-tabs__nav-next) { display: none; }
  .glass-tabs > :deep(.el-tabs__header .el-tabs__active-bar) { display: none; }
  .glass-tabs > :deep(.el-tabs__header .el-tabs__item) {
    height: 44px; line-height: 44px;
    padding: 0 14px;
    white-space: nowrap;
  }
  .settings-form { max-width: 100% !important; }
  .settings-form :deep(.setting-row) { margin-bottom: 14px; }
  .settings-feature-pane {
    height: calc(100dvh - 250px);
    min-height: 480px;
    max-height: none;
  }
  .settings-feature-pane :deep(.pf-header) { padding: 0 0 10px; }
  .settings-feature-pane :deep(.pf-toolbar) { padding: 0 0 8px; }
  .data-section { flex-wrap: wrap; gap: 8px; }
  .data-section .el-button:nth-child(1),
  .data-section .el-button:nth-child(2) { flex: 1 1 calc(50% - 4px); min-width: 0; white-space: nowrap; }
  .data-section .el-button:nth-child(3) { flex: 1 1 100%; }

  /* ★ P0-G3：局域网 IP 卡片纵向堆叠 —— 360px 内容列里「URL+按钮」同行必互相挤压；
     竖排后操作按钮底部平分（.rc-line 基样式已带 flex-wrap，无需重复处理）。 */
  .lan-item { flex-direction: column; align-items: stretch; }
  .lan-actions { width: 100%; }
  .lan-actions .el-button { flex: 1 1 0; margin-left: 0; }
}

.theme-grid { display: flex; gap: 8px; flex-wrap: wrap; }
.theme-chip {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  cursor: pointer;
  transition: all 0.2s;
  font-size: 13px;
}
.theme-chip:hover { background: var(--glass-bg-hover); }
.theme-chip.active { border-color: var(--chip-color); background: color-mix(in srgb, var(--chip-color) 12%, transparent); }
.theme-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--chip-color); box-shadow: 0 0 6px var(--chip-color); }

/* ===== 皮肤库（独立 tab） ===== */
.skin-page { display: flex; flex-direction: column; gap: 18px; }
.skin-page-tip { font-size: 12px; color: var(--color-text-secondary); }
.skin-cat-label { font-size: 13px; font-weight: 600; color: var(--color-text); margin-bottom: 10px; }
.skin-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
.skin-card {
  position: relative;
  border: 2px solid var(--glass-border);
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  background: var(--glass-bg);
  transition: border-color 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;
}
.skin-card:hover { border-color: var(--color-primary); transform: translateY(-2px); box-shadow: 0 6px 18px rgba(0,0,0,0.12); }
.skin-card.active { border-color: var(--color-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent); }
.skin-thumb { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; display: block; }
.skin-card-body { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; }
.skin-name { font-size: 13px; font-weight: 600; }
.skin-src { font-size: 11px; color: var(--color-text-secondary); cursor: pointer; border: none; background: transparent; padding: 2px 4px; border-radius: 6px; }
.skin-src:hover { color: var(--color-primary); background: var(--glass-bg-hover); }
.builtin-tag {
  font-size: 10px; padding: 1px 6px; border-radius: 5px; cursor: default;
  color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 12%, transparent);
}
.skin-active-badge {
  position: absolute; top: 6px; right: 6px;
  font-size: 10px; padding: 2px 8px; border-radius: 999px;
  background: var(--color-primary); color: #fff;
}
.skin-empty { font-size: 13px; color: var(--color-text-secondary); }
.skin-section { display: flex; flex-direction: column; gap: 10px; }
.skin-section-label { font-size: 14px; font-weight: 600; color: var(--color-text); }
.skin-section-hint { font-size: 12px; font-weight: 400; color: var(--color-text-secondary); }
.skin-card-none .skin-thumb-none {
  width: 100%; aspect-ratio: 16 / 10; display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, var(--glass-bg), var(--glass-bg-hover));
  color: var(--color-text-secondary); font-size: 14px; font-weight: 600;
}

.data-section { display: flex; gap: 12px; }
.settings-form {
  max-width: 1040px;
  --setting-row-label-width: 176px;
}
/* 说明已统一排在控件下方，行距压紧；所有设置分区共用同一套紧凑行高 */
.settings-form :deep(.setting-row),
.clip-section :deep(.setting-row),
.lan-section :deep(.setting-row),
.sms-section :deep(.setting-row) { margin-bottom: 4px; }
.settings-form :deep(.setting-row-label),
.clip-section :deep(.setting-row-label),
.lan-section :deep(.setting-row-label),
.sms-section :deep(.setting-row-label) { padding: 2px 10px 2px 0; line-height: 1.35; }
.settings-form :deep(.setting-row-label-text),
.clip-section :deep(.setting-row-label-text) { white-space: nowrap; }
.settings-form :deep(.setting-row-content),
.clip-section :deep(.setting-row-content),
.lan-section :deep(.setting-row-content),
.sms-section :deep(.setting-row-content) { min-height: 28px; }
.settings-form :deep(.el-input-number) { width: min(120px, 100%); }
.settings-subhead {
  margin: 10px 0 5px;
  padding: 0 0 4px;
  border-bottom: 1px solid var(--glass-border);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.05em;
  white-space: nowrap;
  color: var(--color-text-secondary, var(--el-text-color-secondary));
}
.settings-subhead:first-child { margin-top: 2px; }
/* 分区主开关紧贴标题（不甩到整行最右，眼睛不用横跨一屏去对准）；点标题也能切 */
.settings-subhead--switch { display: flex; align-items: center; gap: 6px; }
.settings-subhead--switch .subhead-switch-trigger { cursor: pointer; user-select: none; }
.settings-subhead--switch .subhead-switch-trigger:hover { color: var(--color-text, var(--el-text-color-primary)); }
.settings-subhead--switch .el-switch { margin-left: 6px; }
.subhead-tip-icon { font-size: 12px; color: var(--el-text-color-placeholder); cursor: help; }
.subhead-tip-icon:hover { color: var(--el-color-primary); }
/* 保存按钮行：与控件列左对齐，不再用空 label 的 SettingRow 占一整行 */
.settings-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin: -2px 0 6px var(--setting-row-label-width, 176px);
}
.cost-saved-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

/* ===== 剪贴板分区（2026-10-29）：卡片式，与面板视觉统一 ===== */
.clip-subhead { margin-top: 8px; }
.clip-section {
  max-width: 100%;
  padding: 10px 12px 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--color-surface-hover) 30%, var(--color-surface));
}
.clip-section :deep(.setting-row-label) { font-size: 13px; color: var(--color-text-secondary); }
.clip-cols { display: block; }
.clip-btn-row { display: inline-flex; gap: 8px; }
.clip-chipgroup { display: inline-flex; flex-wrap: wrap; gap: 8px; }
.clip-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  font-size: 12.5px;
  color: var(--color-text-secondary);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.14s, background 0.14s, color 0.14s;
}
.clip-chip:hover { border-color: var(--color-border-strong); }
.clip-chip.on {
  border-color: color-mix(in srgb, var(--color-primary) 35%, transparent);
  background: var(--color-primary-light);
  color: var(--color-primary);
  font-weight: 600;
}
.clip-divider { height: 1px; margin: 2px 0 8px; background: var(--color-border); }
.clip-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin: 0 0 8px calc(var(--setting-row-label-width, 160px));
}
.clip-hint { font-size: 12px; color: var(--el-text-color-secondary); }
/* 宽桌面：剪贴板卡片内部也走双列，把跨整行后右半边的空白用起来 */
@media (min-width: 1280px) {
  .clip-cols {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 20px;
    --setting-row-label-width: 92px;
  }
  .clip-divider--col { display: none; }
  .clip-section :deep(.setting-row-label) { font-size: 12.5px; }
  .clip-actions { margin-left: 0; }
}
.lan-section { max-width: 1040px; }
.lan-tip { color: var(--color-text-secondary); font-size: 13px; margin-bottom: 8px; }
/* 共享服务 pane（2026-11-08）：行式布局复用 lan-section 宽度 */
.shared-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--glass-border);
}
.shared-row:last-child { border-bottom: none; }
.shared-row-main { min-width: 0; }
.shared-muted { color: var(--color-text-secondary); font-size: 12px; margin-top: 2px; }
.shared-code { font-size: 12px; word-break: break-all; }
.lan-empty { color: var(--color-text-secondary); font-size: 13px; padding: 16px 0; }
/* 远程控制卡片：码值用等宽放大展示（向日葵式「报码」的可读性优先） */
.rc-card-box { border: 1px solid var(--color-border); border-radius: 10px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.rc-line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rc-qr-line { align-items: flex-start; }
.rc-qr { width: 104px; height: 104px; border-radius: 8px; background: #fff; padding: 5px; box-sizing: border-box; } /* 白底保证扫码对比度 */
.rc-k { width: 92px; flex-shrink: 0; font-size: 13px; color: var(--color-text-secondary); }
.rc-v { font-size: 13px; word-break: break-all; }
.rc-v-code { font-size: 18px; font-weight: 700; letter-spacing: 3px; }
.rc-muted { color: var(--color-text-secondary); font-size: 13px; }
/* dev 模式未托管前端时的说明条：琥珀色系（警示但不阻断），与 tab 内其他 tip 同节奏 */
.lan-web-warn {
  color: var(--el-color-warning);
  font-size: 12.5px;
  line-height: 1.6;
  margin-bottom: 16px;
  padding: 8px 12px;
  background: color-mix(in srgb, var(--el-color-warning) 10%, transparent);
  border-left: 3px solid var(--el-color-warning);
  border-radius: 4px;
}
.lan-list { display: flex; flex-direction: column; gap: 12px; }
.lan-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 10px; }
.lan-url-box { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lan-url-box code { font-family: "JetBrains Mono", monospace; font-size: 13px; color: var(--color-text); word-break: break-all; }
.lan-iface { font-size: 11px; color: var(--color-text-secondary); }
.lan-actions { display: flex; gap: 8px; flex-shrink: 0; }
/* 本机 IP 管理：radio 行 + 虚拟网卡弱化 + 生成地址预览 */
.lan-ip-radio-group { display: flex; flex-direction: column; gap: 8px; width: 100%; }.lan-ip-row { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 10px; }
/* 虚拟网卡行弱化：不是禁用它（有用户就是要把服务绑在 VPN 网卡上），只是视觉降权 */
.lan-ip-row.virtual { opacity: 0.72; }
.lan-ip-addr { font-family: "JetBrains Mono", monospace; font-size: 13px; color: var(--color-text); }
.lan-ip-preview { margin-top: 16px; padding: 12px 14px; background: var(--glass-bg-hover); border: 1px solid var(--glass-border); border-radius: 10px; display: flex; flex-direction: column; gap: 8px; }
.lan-ip-preview-row { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.lan-ip-preview-label { flex-shrink: 0; font-size: 12px; color: var(--color-text-secondary); min-width: 130px; }
.lan-ip-preview-row code { font-family: "JetBrains Mono", monospace; font-size: 12px; color: var(--color-text); word-break: break-all; }
/* 关于页桌面端：两列自适应卡片 + 品牌行（此前只有移动端样式，桌面端「言」独占一行、右侧大片空白） */
.about-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 14px; align-items: start; }
@media (max-width: 900px) { .about-grid { grid-template-columns: 1fr; } }
.about-section { min-width: 0; padding: 14px 18px; border: 1px solid var(--glass-border); border-radius: var(--radius-md); background: var(--glass-bg); }
.about-brand { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.about-logo {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 44px; height: 44px; border-radius: 12px; font-size: 22px; font-weight: 700;
  color: #fff; background: var(--color-primary);
}
.about-brand-text { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.about-brand .about-brand-text h3 { margin: 0; font-size: 18px; }
.about-brand-text em { font-style: normal; font-weight: 400; font-size: 13px; color: var(--color-text-secondary); }
.about-version { font-size: 12px; color: var(--color-text-tertiary); }
.about-meta { display: flex; flex-direction: column; gap: 4px; }
.about-meta-row { display: flex; align-items: baseline; gap: 8px; font-size: 12.5px; }
.about-meta-row > span { flex: 0 0 56px; color: var(--color-text-tertiary); }
.about-section h3 { margin-bottom: 12px; }
.about-section p { margin: 6px 0; color: var(--color-text-secondary); }
.pressure-status-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.pressure-status-head h3 { margin-bottom: 0; }
.pressure-status-actions { display: flex; align-items: center; gap: 8px; }
.pressure-status-line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.pressure-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0; }
.pressure-metric { min-width: 0; padding: 10px 12px; border-radius: 8px; background: var(--color-background-secondary, rgba(127, 127, 127, 0.08)); }
.pressure-metric span { display: block; font-size: 11px; color: var(--color-text-secondary); margin-bottom: 4px; }
.pressure-metric strong { display: block; font-size: 16px; color: var(--color-text); font-variant-numeric: tabular-nums; }
@media (max-width: 720px) {
  .pressure-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.about-tip { font-size: 12px; opacity: 0.7; }
.about-link { color: var(--color-primary); text-decoration: none; }
.about-link:hover { text-decoration: underline; }
/* 数据目录路径：等宽 + 可换行（Windows 长路径要能完整看到、方便复制排障） */
.about-code {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--color-background-secondary, rgba(127, 127, 127, 0.08));
}
.updater-server-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }
.updater-server-row .el-input { width: min(100%, 480px); }
.updater-status-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
/* 更新检查失败：给一句人话 + 可折叠的原始错误详情，不弹原始 HttpError 大红横幅 */
.updater-error-detail { margin: 6px 0 0; }
.updater-error-detail summary {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--color-surface-hover, rgba(0, 0, 0, 0.04));
  color: var(--color-text-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
  user-select: none;
}
.updater-error-detail summary:hover { color: var(--color-text, inherit); }
.updater-error-detail code.about-code {
  display: block;
  margin-top: 6px;
  max-height: 120px;
  overflow: auto;
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-all;
}
.updater-version { font-family: var(--font-mono, monospace); font-size: 13px; color: var(--color-text); }
.updater-notes { flex-basis: 100%; font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); white-space: pre-wrap; word-break: break-word; }
.updater-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.connect-url-box { display: flex; align-items: center; gap: 8px; background: color-mix(in srgb, var(--color-text) 4%, transparent); border-radius: 6px; padding: 6px 10px; }
.connect-url-box code { font-family: monospace; font-size: 13px; color: var(--color-primary); }

/* ===== 短信验证码 ===== */
.sms-section { max-width: 1040px; }
.sms-card { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 22px 16px; margin-bottom: 16px; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 12px; }
.sms-card.empty { border-style: dashed; }
.sms-code { font-family: "JetBrains Mono", monospace; font-size: 34px; font-weight: 700; letter-spacing: 6px; color: var(--color-primary); }
.sms-code.muted { font-size: 18px; font-weight: 500; letter-spacing: 1px; color: var(--color-text-secondary); }
.sms-meta { font-size: 12px; color: var(--color-text-secondary); display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.sms-actions { display: flex; gap: 8px; margin-top: 4px; }
.sms-history { margin-bottom: 16px; }
.sms-history-title { font-size: 13px; color: var(--color-text-secondary); margin-bottom: 8px; }
.sms-history-item { display: flex; align-items: center; gap: 12px; padding: 8px 12px; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 8px; margin-bottom: 8px; }
.sms-history-item code { font-family: monospace; font-size: 15px; color: var(--color-text); letter-spacing: 2px; }
.sms-history-meta { flex: 1; font-size: 12px; color: var(--color-text-secondary); }
.sms-pair { padding-top: 4px; border-top: 1px solid var(--glass-border); }
.sms-pair-title { font-size: 14px; font-weight: 600; margin: 12px 0 8px; }
.sms-pair-actions { display: flex; gap: 8px; margin-top: 8px; }

/* 日志页嵌入设置 tab 时：去掉独立滚动，让整页自然滚动 */
.logs-tab-embed { padding: 4px 0; }
.logs-tab-embed :deep(.logs-page) {
  padding: 0;
  overflow: visible;
  min-height: 0;
}
.logs-tab-embed :deep(.logs-list) {
  overflow: visible;
  flex: none;
}
.logs-tab-embed :deep(.stats-table-wrap) {
  max-height: 320px;
}
.logs-tab-embed :deep(.reqlogs) { height: auto; }
.logs-tab-embed :deep(.rl-table-wrap) { max-height: 520px; flex: none; }

/* 半圆菜单槽位：6 个下拉 + 恢复默认，窄屏自动换行 */
.pet-slots {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* 服务器地址（通用分区）：输入 + 保存 + 恢复出厂；账号行同排布局 */
.server-base-row { display: flex; align-items: center; gap: 8px; }
.account-name { font-size: 13px; color: var(--el-text-color-regular); min-width: 80px; }
.license-edition { min-width: 0; }

</style>

<style>
/* 宽桌面等宽自适应网格（瑞士极简 + 紧凑密度 9/10）：
   auto-fill 按视口自动决定列数（1280px 下 4 列，数字项一行排满不落单），
   列宽严格相等 ⇒ label 右对齐成列；下拉/输入等中等控件跨 2 列，宽块跨整行且内部自带多列。 */
@media (min-width: 1280px) {
  .glass-tabs:not(.is-pane):not(.is-mobile-group)
    > .el-tabs__content
    > .el-tab-pane
    > .settings-form {
    max-width: 100%;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    column-gap: 12px;
    align-items: start;
    --setting-row-label-width: 160px;
  }
  .glass-tabs:not(.is-pane):not(.is-mobile-group)
    > .el-tabs__content
    > .el-tab-pane
    > .settings-form
    > :is(.setting-row, .settings-subhead, .settings-actions, .clip-section) {
    min-width: 0;
  }
  /* 仅长文本输入/单选组跨 2 列；只匹配直接子级 .el-input，
     不能写 :has(.el-input) —— el-input-number 内部也含 .el-input，会误伤所有数字项使其各占 2 列 */
  .glass-tabs:not(.is-pane):not(.is-mobile-group)
    > .el-tabs__content
    > .el-tab-pane
    > .settings-form
    > .setting-row:not(:has(.pool-global-grid)):not(:has(.theme-grid)):not(:has(.ds-model-config)):is(:has(.server-base-row), :has(.el-radio-group), :has(.setting-row-content > .el-input)) {
    grid-column: span 2;
  }
  /* 宽块必须跨整行：span 2 规则已显式排除宽块，避免 :has(.el-radio-group) 优先级更高压过整行 */
  .glass-tabs:not(.is-pane):not(.is-mobile-group)
    > .el-tabs__content
    > .el-tab-pane
    > .settings-form
    > .setting-row:is(:has(.pool-global-grid), :has(.theme-grid), :has(.ds-model-config)) {
    grid-column: 1 / -1;
  }
  .glass-tabs:not(.is-pane):not(.is-mobile-group)
    > .el-tabs__content
    > .el-tab-pane
    > .settings-form
    > :is(.settings-subhead, .settings-actions, .clip-section) {
    grid-column: 1 / -1;
  }
}

/* ===== 窄屏响应式（<768px，Web 手机视口）：与移动端壳统一纵向卡片体系 =====
   按 UI/UX Pro Max 规范：label 在上、控件 100% 宽、触控目标 ≥44px、禁止横向溢出。 */
@media (max-width: 767px) {
  .settings-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    --setting-row-label-width: 100%;
  }
  .settings-form .setting-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    margin-bottom: 0;
    padding: 12px 14px;
    border: 1px solid var(--glass-border);
    border-radius: 12px;
    background: var(--glass-bg);
  }
  .settings-form .setting-row-label {
    width: 100%;
    justify-content: flex-start;
    padding: 0;
    text-align: left;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text);
  }
  .settings-form .setting-row-label-text { white-space: normal; }
  .settings-form .setting-row-body,
  .settings-form .setting-row-content { width: 100%; }
  .settings-form .setting-row-content { min-height: 0; }
  .settings-form .setting-row-content > .el-select,
  .settings-form .setting-row-content > .el-input,
  .settings-form .setting-row-content > .el-input-number,
  .settings-form .setting-row-content > .el-autocomplete,
  .settings-form .setting-row-content > .el-date-editor { width: 100% !important; }
  .settings-form .el-input__wrapper,
  .settings-form .el-select__wrapper { min-height: 44px; }
  .settings-form .el-button { min-height: 44px; }
  /* 纯开关行整行卡片：标题左、开关右，44px 触控热区 */
  .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 12px;
    min-height: 48px;
  }
  .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-body,
  .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-content { display: contents; }
  .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-label { grid-column: 1; grid-row: 1; }
  .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-content > .el-switch { grid-column: 2; grid-row: 1; justify-self: end; }
  .settings-subhead--switch { margin: 14px 4px 2px; padding-bottom: 6px; }
  .pool-global-strategy .el-radio-group { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; }
  .pool-global-strategy .el-radio-button { flex: none; }
  .pool-global-strategy .el-radio-button__inner { width: 100%; padding: 8px 6px; }
}

/* ===== 移动端设置页视觉优化（2026-12-27 用户反馈「设置页面很丑」）=====
   统一设计语言：整卡分组列表 + 圆角图标 + 分段胶囊子页签 + 全宽控件 + 卡片化二级页。
   兼容旧版 Android WebView：border/box-shadow 里不直接写 color-mix(var())（会回退成黑色）。 */
.platform-mobile .mps .mps-body {
  padding: 14px 14px 28px;
  background-color: var(--color-bg);
  background-image: radial-gradient(120% 42% at 100% 0%, color-mix(in srgb, var(--color-primary) 8%, transparent), transparent 64%);
  background-repeat: no-repeat;
}

/* ---- 首层：置顶远控卡 ---- */
.platform-mobile .mps .rc-quick-entry {
  --rc-tint: color-mix(in srgb, var(--color-primary) 30%, var(--glass-border));
  --rc-glow: color-mix(in srgb, var(--color-primary) 22%, transparent);
  --rc-glow-strong: color-mix(in srgb, var(--color-primary) 40%, transparent);
  position: relative;
  overflow: hidden;
  margin-bottom: 18px;
  padding: 16px;
  border: 1px solid var(--rc-tint);
  border-radius: 18px;
  background-color: var(--glass-bg);
  background-image: linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 15%, var(--glass-bg)) 0%, var(--glass-bg) 68%);
  box-shadow: 0 10px 24px -14px var(--rc-glow-strong), 0 1px 2px rgba(26, 26, 26, 0.04);
}
.platform-mobile .mps .rc-quick-glow {
  position: absolute;
  top: -54px;
  right: -42px;
  width: 148px;
  height: 148px;
  border-radius: 50%;
  background-color: color-mix(in srgb, var(--color-primary) 11%, transparent);
  pointer-events: none;
}
.platform-mobile .mps .rc-quick-head { position: relative; z-index: 1; gap: 12px; }
.platform-mobile .mps .rc-quick-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background-color: var(--color-primary);
  box-shadow: 0 6px 14px -6px var(--rc-glow-strong);
}
.platform-mobile .mps .rc-quick-text strong { font-size: 16px; font-weight: 700; }
.platform-mobile .mps .rc-quick-text span { font-size: 12.5px; line-height: 1.45; color: var(--color-text-secondary); }
.platform-mobile .mps .rc-quick-actions { position: relative; z-index: 1; gap: 10px; margin-top: 14px; }
.platform-mobile .mps .rc-quick-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background-color: var(--glass-bg);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  transition: transform 0.12s ease, opacity 0.12s ease;
}
.platform-mobile .mps .rc-quick-btn:active { transform: scale(0.98); opacity: 0.9; }
.platform-mobile .mps .rc-quick-btn.is-primary {
  border-color: transparent;
  background-color: var(--color-primary);
  color: #fff;
  box-shadow: 0 6px 14px -6px var(--rc-glow-strong);
}

/* ---- 首层：分组入口列表（整卡 + 分隔线）---- */
.platform-mobile .mps .settings-group-title {
  margin: 4px 4px 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--color-text-tertiary);
}
.platform-mobile .mps .settings-group-list {
  gap: 0;
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  background-color: var(--glass-bg);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
}
.platform-mobile .mps .settings-group-row {
  min-height: 64px;
  padding: 12px 14px;
  border: none;
  border-bottom: 1px solid var(--glass-border);
  border-radius: 0;
  background-color: transparent;
  box-shadow: none;
  backdrop-filter: none;
  transition: background-color 0.12s ease;
}
.platform-mobile .mps .settings-group-row:last-child { border-bottom: none; }
.platform-mobile .mps .settings-group-row:active { background-color: var(--glass-bg-hover); transform: none; }
.platform-mobile .mps .settings-group-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background-color: color-mix(in srgb, var(--color-primary) 11%, transparent);
  color: var(--color-primary);
}
.platform-mobile .mps .settings-group-name { font-size: 15px; font-weight: 600; }
.platform-mobile .mps .settings-group-desc { font-size: 12px; color: var(--color-text-secondary); }
.platform-mobile .mps .settings-group-arrow { color: var(--color-text-tertiary); }

/* ---- 二级页：子分段胶囊 ---- */
.platform-mobile .mps .mobile-sub-tabs {
  margin: 12px 0;
  padding: 4px;
  gap: 4px;
  border: none;
  border-radius: 13px;
  background-color: color-mix(in srgb, var(--color-text) 5%, transparent);
  overflow-x: auto;
  flex-wrap: nowrap;
}
.platform-mobile .mps .mobile-sub-tab {
  flex: 1 0 auto;
  min-width: 76px;
  min-height: 36px;
  padding: 0 14px;
  border: none;
  border-radius: 10px;
  background-color: transparent;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.platform-mobile .mps .mobile-sub-tab.active {
  background-color: var(--color-surface);
  color: var(--color-primary);
  box-shadow: var(--shadow-md);
}

/* ---- 二级页：设置行卡片 ---- */
.platform-mobile .mps .settings-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 100% !important;
  padding-bottom: 20px;
}
.platform-mobile .mps .settings-form .setting-row {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin: 0;
  padding: 13px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background-color: var(--glass-bg);
  box-shadow: var(--shadow-sm);
}
.platform-mobile .mps .settings-form .setting-row.is-label-less { padding: 12px; }
.platform-mobile .mps .settings-form .setting-row-label {
  width: 100%;
  justify-content: flex-start;
  padding-right: 0;
  line-height: 1.35;
  text-align: left;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
}
.platform-mobile .mps .settings-form .setting-row-body,
.platform-mobile .mps .settings-form .setting-row-content { width: 100%; }
.platform-mobile .mps .settings-form .setting-row-content { min-height: 0; gap: 10px; }
/* 分组标题与保存操作行：同属设置表单但不做成空壳卡片，避免「标题卡 / 按钮卡」割裂列表 */
.platform-mobile .mps .settings-form .settings-subhead {
  margin: 12px 4px 2px;
  padding: 0;
  border-bottom: none;
  font-size: 12px;
  color: var(--color-text-tertiary);
}
.platform-mobile .mps .settings-form .settings-subhead:first-child { margin-top: 2px; }
.platform-mobile .mps .settings-form .settings-actions {
  margin: 0 0 4px;
  padding: 0 2px;
}
.platform-mobile .mps .settings-form .clip-subhead { margin-top: 18px; }

/* 纯开关行：标题左、开关右，说明落下一行（避免标题/开关/说明三行堆叠） */
.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 12px;
  row-gap: 4px;
  padding: 12px 14px;
}
.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-body,
.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-content {
  display: contents;
}
.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-label {
  grid-column: 1;
  grid-row: 1;
}
.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch))) .setting-row-content > .el-switch {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  margin: 0;
}
/* 触控目标 ≥44px（UI/UX Pro Max Touch Target Size）：开关视觉 28px，伪元素扩大热区 */
.platform-mobile .mps .settings-form .el-switch { height: 28px; position: relative; }
.platform-mobile .mps .settings-form .el-switch::before { content: ''; position: absolute; inset: -8px -10px; }
.platform-mobile .mps .settings-form .el-input__wrapper,
.platform-mobile .mps .settings-form .el-select__wrapper {
  min-height: 44px;
  border-radius: 10px;
}
.platform-mobile .mps .settings-form .el-button {
  min-height: 44px;
  border-radius: 10px;
}
.platform-mobile .mps .settings-form .setting-row-content > .el-select,
.platform-mobile .mps .settings-form .setting-row-content > .el-input,
.platform-mobile .mps .settings-form .setting-row-content > .el-input-number,
.platform-mobile .mps .settings-form .setting-row-content > .el-autocomplete,
.platform-mobile .mps .settings-form .setting-row-content > .el-date-editor {
  width: 100% !important;
  max-width: 100%;
}
.platform-mobile .mps .settings-form .setting-row-content > div { max-width: 100%; }
.platform-mobile .mps .settings-form .el-radio-group {
  max-width: 100%;
  display: flex;
  flex-wrap: wrap;
}
.platform-mobile .mps .settings-form .el-radio-button { flex: 1 1 auto; }
.platform-mobile .mps .settings-form .el-radio-button__inner { width: 100%; padding: 8px 10px; }
/* 候选池策略四选一：移动端 2×2 等宽网格，不挤成四条竖线 */
.platform-mobile .mps .pool-global-strategy .el-radio-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: 100%;
}
.platform-mobile .mps .pool-global-strategy .el-radio-button { flex: none; }
.platform-mobile .mps .settings-form .settings-subhead--switch { padding-bottom: 6px; }
.platform-mobile .mps .connect-url-box { max-width: 100%; flex-wrap: wrap; }
.platform-mobile .mps .connect-url-box code {
  min-width: 0;
  flex: 1 1 140px;
  overflow-wrap: anywhere;
  word-break: break-all;
}
.platform-mobile .mps .server-base-row { flex-wrap: wrap; }
.platform-mobile .mps .server-base-row .el-input { width: 100% !important; max-width: 100%; }
.platform-mobile .mps .clip-actions { margin: 4px 0 14px; flex-wrap: wrap; gap: 8px; }
/* 其余设置分区的窄屏防挤压：长地址 / 长网卡名不把操作按钮推出视口 */
.platform-mobile .mps .shared-row,
.platform-mobile .mps .lan-ip-preview-row,
.platform-mobile .mps .sms-history-item { flex-wrap: wrap; }
.platform-mobile .mps .shared-row-main,
.platform-mobile .mps .sms-history-meta { min-width: 0; flex: 1 1 180px; }
.platform-mobile .mps .lan-ip-preview-label { min-width: 0; flex: 0 0 auto; }

/* 主题色：三列等宽网格，点按目标 ≥44px */
.platform-mobile .mps .theme-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}
.platform-mobile .mps .theme-chip {
  justify-content: center;
  min-height: 44px;
  padding: 6px 8px;
  border-radius: 12px;
  font-size: 13px;
  background-color: var(--color-bg);
}
.platform-mobile .mps .theme-chip.active {
  border-color: var(--chip-color);
  background-color: color-mix(in srgb, var(--chip-color) 14%, transparent);
  font-weight: 600;
}

/* ---- 数据页：卡片化操作区 ---- */
.platform-mobile .mps .data-section {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--glass-border);
  border-radius: 16px;
  background-color: var(--glass-bg);
  box-shadow: var(--shadow-sm);
}
.platform-mobile .mps .data-section .el-button {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  margin: 0;
  border-radius: 12px;
}
.platform-mobile .mps .data-section .el-button:first-child { grid-column: 1 / -1; }

/* ---- 功能与扩展 ---- */
.platform-mobile .mps .mobile-feature-row,
.platform-mobile .mps .mobile-feature-manage {
  min-height: 64px;
  padding: 10px 12px;
  border-radius: 14px;
  box-shadow: var(--shadow-sm);
}
.platform-mobile .mps .mobile-feature-manage { border-style: solid; }
.platform-mobile .mps .mobile-feature-empty {
  padding: 30px 14px;
  border-radius: 14px;
  background-color: var(--glass-bg);
  font-size: 13px;
}

/* ---- 外观 / 皮肤页 ---- */
.platform-mobile .mps .skin-page { gap: 14px; }
.platform-mobile .mps .skin-page-tip {
  padding: 12px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background-color: var(--glass-bg);
  font-size: 12.5px;
  line-height: 1.6;
}
.platform-mobile .mps .skin-section-label { font-size: 14px; }
.platform-mobile .mps .skin-section-hint { display: block; margin-top: 4px; font-size: 12px; line-height: 1.5; }
.platform-mobile .mps .skin-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }

/* ---- 关于页：品牌卡 + 信息卡 ---- */
.onb-replay {
  height: var(--ctl-h);
  padding: 0 10px;
  border-radius: var(--radius-card, 8px);
  border: var(--hairline, 1px) solid var(--color-border-strong);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm, 12px);
  cursor: pointer;
}
.onb-replay:hover {
  color: var(--color-primary, rgb(59 130 246 / 100%));
  border-color: var(--color-primary, rgb(59 130 246 / 100%));
}

.platform-mobile .mps .about-section {
  margin: 0 0 12px;
  padding: 16px;
  border: 1px solid var(--glass-border);
  border-radius: 16px;
  background-color: var(--glass-bg);
  box-shadow: var(--shadow-sm);
}
.platform-mobile .mps .about-section[style*="margin-top"] { margin-top: 12px !important; }
.platform-mobile .mps .about-hero {
  --about-glow: color-mix(in srgb, var(--color-primary) 45%, transparent);
  padding: 18px 16px;
}
.platform-mobile .mps .about-brand { display: flex; align-items: center; gap: 12px; }
.platform-mobile .mps .about-logo {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background-color: var(--color-primary);
  color: #fff;
  font-size: 22px;
  font-weight: 700;
  box-shadow: 0 6px 14px -6px var(--about-glow);
}
.platform-mobile .mps .about-brand-text h3 { margin: 0; font-size: 18px; }
.platform-mobile .mps .about-brand-text em {
  margin-left: 4px;
  font-style: normal;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-secondary);
}
.platform-mobile .mps .about-version {
  display: inline-block;
  margin-top: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-primary);
  background-color: color-mix(in srgb, var(--color-primary) 11%, transparent);
}
.platform-mobile .mps .about-desc {
  margin: 12px 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--color-text-secondary);
}
.platform-mobile .mps .about-meta {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--glass-border);
}
.platform-mobile .mps .about-meta-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  font-size: 12.5px;
  line-height: 1.5;
}
.platform-mobile .mps .about-meta-row > span { flex: 0 0 62px; color: var(--color-text-tertiary); }
.platform-mobile .mps .about-meta-row > strong,
.platform-mobile .mps .about-meta-row > a {
  flex: 1;
  min-width: 0;
  font-weight: 500;
  color: var(--color-text);
  word-break: break-all;
}
.platform-mobile .mps .about-meta-row > a { color: var(--color-primary); text-decoration: none; }
.platform-mobile .mps .about-section h3 { font-size: 15px; margin-bottom: 10px; }
.platform-mobile .mps .about-section p { font-size: 12.5px; }
.platform-mobile .mps .pressure-status-card { padding: 14px; }
.platform-mobile .mps .pressure-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }

/* ---- 内嵌管理页（模型 / 智能体 / 技能 / 工具）：tab 换行平铺、筛选控件换行，窄屏不截断 ---- */
.platform-mobile .mps .glass-tabs.is-mobile-group { padding-top: 8px; }
.platform-mobile .mps .settings-feature-pane { padding-bottom: 24px; }
.platform-mobile .mps .settings-feature-pane .el-tabs__header { margin-bottom: 10px; }
.platform-mobile .mps .settings-feature-pane .el-tabs__nav-wrap::after { display: none; }
.platform-mobile .mps .settings-feature-pane .el-tabs__nav-scroll { overflow: visible; }
.platform-mobile .mps .settings-feature-pane .el-tabs__nav {
  flex-wrap: wrap;
  transform: none !important;
  gap: 4px;
}
.platform-mobile .mps .settings-feature-pane .el-tabs__nav-prev,
.platform-mobile .mps .settings-feature-pane .el-tabs__nav-next { display: none; }
.platform-mobile .mps .settings-feature-pane .el-tabs__active-bar { display: none; }
.platform-mobile .mps .settings-feature-pane .el-tabs__item {
  height: 32px;
  line-height: 32px;
  padding: 0 12px !important;
}
/* 内嵌页的 SearchToolbar：操作区换行平铺（原窄屏是横向滚动，右侧下拉会被截断一半） */
.platform-mobile .mps .settings-feature-pane .st-actions {
  flex-wrap: wrap;
  overflow-x: visible;
}
.platform-mobile .mps .settings-feature-pane .st-actions .tool-side-segment {
  flex: 1 1 100%;
  max-width: 100%;
  overflow-x: auto;
}
.platform-mobile .mps .settings-feature-pane .st-actions .yz-cat-select {
  flex: 1 1 100%;
  width: 100%;
}
.platform-mobile .mps .settings-feature-pane .st-actions .el-button {
  flex: 1 1 100%;
  margin-left: 0;
}
</style>
