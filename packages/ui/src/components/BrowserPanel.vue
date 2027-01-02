<template>
  <!-- ★★★ 全屏实况 Teleport（2026-11-22）：skin 开启时 .right-panel 带 backdrop-filter，
       而 backdrop-filter 与 transform 一样会把 fixed 后代的包含块从窗口变成右栏本身
       ⇒ shell-expanded 的 fixed inset:0 只铺在右栏里，聊天区/顶栏/状态条全盖不住。
       展开时把整个 shell 搬到 body 直接子级（含块变回视口）⇒ 真铺满整窗。
       仅 BrowserView 引擎允许搬：shell 里的视口只是占位 div（native view 由 bounds 驱动），
       DOM 搬动不影响 guest；webview 引擎搬动 = guest 元素重挂载 = 页面重载，禁止（见下方历史注释）。
       收起即搬回原位（teleport disabled），恢复面板内常规布局。 -->
  <Teleport to="body" :disabled="!shellTeleport">
  <div
    class="browser-shell"
    :class="{ 'shell-expanded': browserExpanded, 'shell-teleported': shellTeleport, 'fs-chrome-revealed': fsChromeRevealed, 'reader-mode': readerMode }"
    @keydown="onShellKeydown"
    @click="dismissBrowserPopups"
  >
    <!-- E12: 移动端不支持内置浏览器——整面板占位提示 -->
    <div v-if="!supportsBrowser" class="browser-unsupported">
      <p class="bu-title">当前平台不支持内置浏览器</p>
      <p class="bu-sub">内置浏览器仅支持桌面端与 Web 端，移动端请在电脑上使用，或用系统浏览器打开链接。</p>
    </div>
    <template v-else>
    <!-- 全屏实况唤出热区：展开态 chrome 默认滑出屏幕外，鼠标碰到窗口顶缘滑入（Chrome 全屏同款） -->
    <div class="fs-hover-strip" @mouseenter="fsChromeShow" @mouseleave="fsChromeScheduleHide"></div>
    <!-- 多标签页栏（Chrome 风格）
         ★ 省空间（2026-12-12）：单标签时整条 tabbar（36px）是纯冗余，隐藏它、把新建「+」并入工具栏；
           多标签或全屏展开态（browserExpanded，fs-chrome 动画按 36px 定位 toolbar，需保留 tabbar）时正常显示。 -->
    <!-- 标签条（2026-12-20 Chrome 化：常驻，不再单标签时隐藏）
         ★ 为什么改：单标签藏 tabbar 省的那 36px，代价是"浏览器看起来没有标签能力"、
           新建/重排/关闭入口全部消失，且切标签的肌肉记忆（点标签条）断裂。
           Chrome/Edge/Comet 都是常驻一条，这里对齐；窄面板由 @container 规则压缩宽度。 -->
    <div v-if="tabs.length > 0" class="browser-tabbar" @mouseenter="fsChromeShow" @mouseleave="fsChromeScheduleHide">
      <div class="tab-list">
        <div
          v-for="tab in tabs" :key="tab.id"
          class="tab-item"
          :class="{ active: tab.id === activeTabId }"
          draggable="true"
          @dragstart="onTabDragStart(tab.id, $event)"
          @dragover.prevent="onTabDragOver(tab.id)"
          @drop.prevent="onTabDragEnd()"
          @dragend="onTabDragEnd()"
          @click="onTabClick(tab.id)"
          @auxclick="onTabAuxClick(tab.id, $event)"
          @dblclick="closeTab(tab.id)"
          @contextmenu.prevent="openTabContextMenu(tab.id, $event)"
        >
          <!-- 站点图标：有真 favicon 用真的（多标签一眼认出），加载中仍给转圈语义占位 -->
          <img v-if="tab.favicon" class="tab-favicon-img" :src="tab.favicon" alt="" @error="onFaviconError(tab)" />
          <span v-else class="tab-favicon" :class="{ loading: tab.loading }">{{ tab.loading ? '○' : '●' }}</span>

          <span class="tab-title">{{ tab.title || tab.url || '新标签页' }}</span>
          <!-- 后台流的工作页打标：它是 agent 自己开的页，别让用户以为是自己开的（方案 §4.6） -->
          <span class="tab-bg-badge" v-if="tab.background" title="后台页面">后台</span>
          <!-- 休眠页（内存回收）：页面进程已释放，切到该 tab 会按 url 自动重载 -->
          <span class="tab-sleep-badge" v-if="tab.suspended" title="已休眠释放内存，点击切换即恢复">休眠</span>
          <button class="tab-close" @click.stop="closeTab(tab.id)" title="关闭标签页 (Ctrl+W)"><el-icon><Close /></el-icon></button>
        </div>
        <button class="tab-new" @click="newTab()" title="新建标签页">
          <svg viewBox="0 0 24 24" width="15" height="15"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" fill="currentColor"/></svg>
        </button>
      </div>
      <!-- Tab 右键批量关闭菜单 -->
      <Teleport to="body">
<div v-if="tabCtx.visible" ref="tabCtxEl" class="ctx-menu" :style="{ left: tabCtx.x + 'px', top: tabCtx.y + 'px' }"
        @click.stop @contextmenu.prevent>
        <div class="ctx-item" @click="ctxClose('tab')">关闭该标签页</div>
        <div class="ctx-item" @click="ctxClose('left')">关闭左侧标签页</div>
        <div class="ctx-item" @click="ctxClose('right')">关闭右侧标签页</div>
        <div class="ctx-item" @click="ctxClose('others')">关闭其他标签页</div>
        <div class="ctx-sep"></div>
        <div class="ctx-item danger" @click="ctxClose('all')">关闭全部标签页</div>
      </div>
</Teleport>
      <!-- 页内右键菜单（2026-12-20）：沿用全局 .ctx-menu 基座，按上下文出项。
           普通浏览器该有的（链接/图片/剪贴板/导航）+ AI 浏览器该有的（划词问 AI/总结/翻译/批注）。 -->
      <Teleport to="body">
        <div v-if="pageCtx.visible" ref="pageCtxEl" class="ctx-menu browser-page-ctx"
          :style="{ left: pageCtx.x + 'px', top: pageCtx.y + 'px' }" @click.stop @contextmenu.prevent>
          <template v-if="pageCtx.linkURL">
            <div class="ctx-item" @click="pageCtxRun('open-link-tab')">在新标签页中打开链接</div>
            <div class="ctx-item" @click="pageCtxRun('copy-link')">复制链接地址</div>
            <div class="ctx-sep"></div>
          </template>
          <template v-if="pageCtx.mediaType === 'image' && pageCtx.srcURL">
            <div class="ctx-item" @click="pageCtxRun('open-image')">打开图片</div>
            <div class="ctx-item" @click="pageCtxRun('copy-image-url')">复制图片地址</div>
            <div class="ctx-sep"></div>
          </template>
          <template v-if="pageCtx.isEditable">
            <div class="ctx-item" @click="pageCtxRun('cut')">剪切</div>
            <div class="ctx-item" @click="pageCtxRun('copy')">复制</div>
            <div class="ctx-item" @click="pageCtxRun('paste')">粘贴</div>
            <div class="ctx-sep"></div>
          </template>
          <template v-if="!pageCtx.isEditable && pageCtx.selectionText">
            <div class="ctx-item" @click="pageCtxRun('copy')">复制</div>
            <div class="ctx-item" @click="pageCtxRun('select-all')">全选</div>
            <div class="ctx-sep"></div>
            <!-- AI 组：选中内容直接进页面对话，不让用户复制粘贴（外部评测点名的失败模式） -->
            <div class="ctx-item is-ai" @click="pageCtxRun('ask-ai')">问 AI：这段讲的是什么</div>
            <div class="ctx-item is-ai" @click="pageCtxRun('summarize')">AI 总结选中内容</div>
            <div class="ctx-item is-ai" @click="pageCtxRun('translate')">AI 翻译选中内容</div>
            <div class="ctx-item is-ai" @click="pageCtxRun('annotate')">批注这一块</div>
            <div class="ctx-sep"></div>
          </template>
          <div class="ctx-item" :class="{ 'is-disabled': !pageCtx.canGoBack }" @click="pageCtx.canGoBack && pageCtxRun('back')">后退</div>
          <div class="ctx-item" :class="{ 'is-disabled': !pageCtx.canGoForward }" @click="pageCtx.canGoForward && pageCtxRun('forward')">前进</div>
          <div class="ctx-item" @click="pageCtxRun('reload')">重新加载</div>
          <div class="ctx-sep"></div>
          <div class="ctx-item" @click="pageCtxRun('save-page')">截图当前页</div>
          <div class="ctx-item" @click="pageCtxRun('external')">用系统浏览器打开</div>
        </div>
      </Teleport>
    </div>

    <!-- 一体化工具栏：导航组 | 外部/引用 | 地址栏(pill) | 缩放 | 收藏/历史/密码 | 交给 AI | 全屏 | 更多 -->
    <div class="browser-toolbar" @mouseenter="fsChromeShow" @mouseleave="fsChromeScheduleHide">
      <!-- 单标签时的「+」内联按钮已删（2026-12-20 布局收口）：标签条现在常驻，
           新建入口统一在标签条右侧的 +，不再出现"同一个动作两个位置"。 -->

      <!-- 导航组（2026-12-20 布局收口，对齐 Chrome）：只留 后退/前进/刷新(停止)。
           ★ 「主页」从常驻位撤下：Chrome 默认也不显示主页键，我们这里收进 ⋮ 更多
             （command=home），行为不变、少一个常年占位的图标。 -->
      <div class="nav-group">
        <button class="nav-btn" @click="goBack" :disabled="!canBack" title="后退 (Alt+←)">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M15.5 19l-7-7 7-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="nav-btn" @click="goForward" :disabled="!canForward" title="前进">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M8.5 5l7 7-7 7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <!-- 对齐 Chrome：加载中时刷新键变「✕ 停止」，不用另找按钮中断卡住的页面 -->
        <button v-if="!loading" class="nav-btn" @click="refresh" title="刷新 (Ctrl+R)">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M17.65 6.35A7.95 7.95 0 0012 4a8 8 0 108 8h-2a6 6 0 11-6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" fill="currentColor"/></svg>
        </button>
        <button v-else class="nav-btn" @click="stopLoad" title="停止加载">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
        </button>
      </div>

      <span class="toolbar-sep"></span>

      <!-- 「用系统浏览器打开」已收进 ⋮ 更多；「引用到任务」已收进 🤖 AI 菜单（command=quote）。
           工具栏瘦身（2026-12-12，用户反馈头部太重/菜单太多）：低频入口不再常驻一行。 -->

      <!-- 地址栏 -->
      <div class="url-bar" :class="{ focused: urlFocused || omniboxOpen }">
        <!-- 地址栏站点图标（2026-12-20 Chrome 化）：有 favicon 显示站点图标，否则保留原来的锁形安全图标 -->
        <img v-if="activeTab?.favicon" class="url-favicon" :src="activeTab.favicon" alt="" @error="onFaviconError(activeTab)" />
        <svg class="url-lock" viewBox="0 0 24 24" width="14" height="14" v-else-if="isSecure"><path fill="currentColor" d="M12 1a5 5 0 00-5 5v3H6a2 2 0 00-2 2v9a2 2 0 002 2h12a2 2 0 002-2v-9a2 2 0 00-2-2h-1V6a5 5 0 00-5-5zm3 8H9V6a3 3 0 016 0v3z"/></svg>
        <input ref="urlInputRef" v-model="urlInput" class="url-input" placeholder="输入网址或搜索…" @input="onUrlInput" @keydown="onUrlKeydown" @focus="onUrlFocus" @blur="onUrlBlur" />
        <button v-if="urlInput" class="url-clear" @click="urlInput = ''"><el-icon><Close /></el-icon></button>
        <!-- 地址栏联想（接入参考客户端的 OmniboxSuggest）：书签 / 历史 / 搜索，↑↓ 选择、回车直达 -->
        <div v-if="omniboxOpen" class="omnibox-panel" @mousedown.prevent>
          <div
            v-for="(it, i) in omniboxItems" :key="it.kind + ':' + it.url"
            class="omnibox-item" :class="{ active: i === omniboxActive }"
            @mousedown.prevent="pickOmnibox(it)"
            @mouseenter="omniboxActive = i"
          >
            <span class="omnibox-kind" :class="'kind-' + it.kind">{{ it.kind === 'bookmark' ? '书签' : it.kind === 'history' ? '历史' : '搜索' }}</span>
            <span class="omnibox-title">{{ it.title }}</span>
            <span class="omnibox-host" v-if="it.host">{{ it.host }}</span>
          </div>
        </div>
      </div>

      <!-- 页面缩放：不再常驻工具栏（对齐 Chrome）。缩放入口收进「⋮ 更多」菜单；
           任何缩放变化（菜单 / Ctrl+滚轮 / Ctrl +加/减/0）都会短暂弹出 ZoomBubble 浮窗（见下方）。 -->

      <span class="toolbar-sep"></span>

      <!-- 浏览历史入口已收进 ⋮ 更多（command=history） -->
      <!-- 收藏按钮 -->
      <button class="nav-btn bookmark-btn" :class="{ active: isBookmarked }" @click="openBookmarkEditor" :title="isBookmarked ? '编辑收藏' : '收藏此页'">
        <svg viewBox="0 0 24 24" width="18" height="18"><path :fill="isBookmarked ? 'currentColor' : 'none'" d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
      </button>

      <!-- 密码管理 / 元素编号高亮 / 页面批注 均已收进 ⋮ 更多（command=passwords / highlight / annotation） -->

      <!-- 🤖 AI 菜单（页面内对话方案 §4.5）：
           ① 页面对话 = 就地停靠对话面板（P0 新增，轻任务在这页上直接做）；
           ② 页面移交给主智能体 / ③ 页面追加到任务中 = 原有的「交给 AI」「引用到任务」两个入口，
              行为逐字不变，只是收进菜单（腾出工具条宽度给全屏/更多）。 -->
      <el-dropdown trigger="click" @command="onAiMenuCommand">
        <button class="handoff-btn" :class="{ active: pageChatOpen }" title="页面 AI：就地对话 / 移交给主智能体">
          <span class="handoff-ico">🤖</span><span class="handoff-label">AI</span>
          <!-- P3-1 指令自动推荐：本站有专属指令时在按钮上打角标（全局指令每页都有，标了没信息量） -->
          <span
            v-if="siteCommandCount > 0" class="handoff-badge"
            :title="`当前站点有 ${siteCommandCount} 条专属页面指令`"
          >{{ siteCommandCount }}</span>
          <span class="handoff-caret">▾</span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="chat" :disabled="!currentUrl">
              {{ pageChatOpen ? '关闭页面对话' : '开启页面对话' }}
            </el-dropdown-item>
            <el-dropdown-item command="handoff" :disabled="!currentUrl" divided>页面移交给主智能体</el-dropdown-item>
            <el-dropdown-item command="quote" :disabled="!currentUrl">页面追加到任务中</el-dropdown-item>
            <!-- 页面指令（P1）：站点匹配 + 任务描述的指令库，命中当前页的在对话面板里一键发出 -->
            <el-dropdown-item command="commands" divided>页面指令…</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <!-- 沉浸浏览入口（2026-12-20 布局收口）：撤出工具栏，收进 ⋮（command=immersive）。
           与「全屏实况」是两档强度：沉浸=只隐藏应用顶栏、工具栏常显；全屏=整个浏览器铺满。 -->

      <!-- 全屏实况开关：原地放大（DOM 不动，避免 webview 重载） -->
      <button class="nav-btn expand-btn" :class="{ active: browserExpanded }" @click="toggleExpanded" :title="browserExpanded ? '收起全屏' : '全屏实况'">
        <svg v-if="!browserExpanded" viewBox="0 0 24 24" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
        <svg v-else viewBox="0 0 24 24" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>
      </button>

      <!-- 扩展工具条（chrome.action / browserAction）：图标 + 角标，点击开弹窗或触发 onClicked -->
      <button
        v-for="action in extensionActions"
        :key="action.key"
        class="nav-btn ext-action-btn"
        :class="{ disabled: !action.enabled }"
        :title="action.title"
        @click="clickExtensionAction(action)"
      >
        <img v-if="action.iconDataUrl" :src="action.iconDataUrl" alt="" />
        <span v-else class="ext-action-fallback">{{ (action.name || '?').slice(0, 1) }}</span>
        <span v-if="action.badgeText" class="ext-action-badge" :style="{ background: action.badgeColor }">{{ action.badgeText }}</span>
      </button>

      <!-- 批注入口（2026-12-20 布局收口）：从工具栏撤下，只保留 ⋮ 更多里的一条
           （command=annotation，行为与快捷键完全同源）。此前工具栏与菜单各有一个批注入口，
           是"同一功能两处按钮"的典型冗余；右侧图标数从 6 降到 3，视觉锚点回到 AI 胶囊。 -->

      <!-- 更多菜单 ⋮ -->
      <el-dropdown trigger="click" popper-class="browser-more-popper" @visible-change="onMoreMenuVisible" @command="onMenuCommand">
        <button class="nav-btn" title="更多工具">
          <svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <!-- Chrome 化菜单（2026-12-20）：分组顺序对齐 Chrome ⋮（标签页 → 刷新/查找 →
                 历史记录 → 书签/下载 → 清除数据 → 工具 → 缩放），键帽右对齐由 .menu-kbd 承担。 -->
            <el-dropdown-item command="new-tab">新建标签页<span class="menu-kbd">Ctrl T</span></el-dropdown-item>
            <el-dropdown-item command="restore-tab">重新打开关闭的标签页<span class="menu-kbd">Ctrl Shift T</span></el-dropdown-item>
            <el-dropdown-item command="close-tab" divided>关闭标签页<span class="menu-kbd">Ctrl W</span></el-dropdown-item>
            <el-dropdown-item command="refresh">重新加载<span class="menu-kbd">Ctrl R</span></el-dropdown-item>
            <el-dropdown-item command="refresh-bypass">硬性重新加载（跳过缓存）<span class="menu-kbd">Ctrl Shift R</span></el-dropdown-item>
            <el-dropdown-item command="find" :disabled="!isElectron">在页内查找…<span class="menu-kbd">Ctrl F</span></el-dropdown-item>
            <el-dropdown-item command="focus-address" divided>地址栏输入<span class="menu-kbd">Ctrl L</span></el-dropdown-item>
            <el-dropdown-item command="capture">截图当前页</el-dropdown-item>
            <el-dropdown-item command="record">{{ screenRecorder.isRecording ? '停止录屏' : '录屏（选区）' }}</el-dropdown-item>
            <!-- 窄面板工具栏放不下的入口收进这里（见 @container browser-panel ≤560）：等价行为、不漏功能 -->
            <el-dropdown-item command="home">打开主页</el-dropdown-item>
            <el-dropdown-item v-if="browserScope === 'game'" command="immersive">{{ browserImmersive ? '退出沉浸（恢复应用顶栏）' : '沉浸浏览（隐藏应用顶栏）' }}</el-dropdown-item>
            <el-dropdown-item command="fullscreen" divided>{{ browserExpanded ? '退出全屏' : '全屏实况' }}</el-dropdown-item>
            <el-dropdown-item command="bookmark">{{ isBookmarked ? '编辑收藏' : '收藏此页' }}<span class="menu-kbd">Ctrl D</span></el-dropdown-item>
            <el-dropdown-item v-if="isElectron" command="highlight" divided>{{ highlightOn ? '关闭元素编号高亮' : '高亮可点击元素并编号' }}</el-dropdown-item>
            <el-dropdown-item v-if="isElectron" command="annotation" :disabled="annotationBlocked">{{ annotationActive ? '关闭批注模式' : '批注：点选元素或框选区域' }}</el-dropdown-item>
            <el-dropdown-item command="external" :disabled="!urlInput" divided>用系统浏览器打开</el-dropdown-item>
            <el-dropdown-item command="history">浏览历史 ({{ recentList.length }})<span class="menu-kbd">Ctrl H</span></el-dropdown-item>
            <el-dropdown-item command="passwords">密码管理 ({{ savedPasswords.length }})</el-dropdown-item>
            <el-dropdown-item command="shortcuts" divided>键盘快捷键…</el-dropdown-item>
            <el-dropdown-item command="settings">浏览器设置</el-dropdown-item>
            <el-dropdown-item v-if="!extensionsHidden" command="extensions">扩展管理</el-dropdown-item>
            <el-dropdown-item command="bookmarks" divided>收藏夹 ({{ bookmarkTotal }})</el-dropdown-item>
            <el-dropdown-item command="toggleBookmarksBar">{{ showBookmarksBar ? '隐藏收藏栏' : '显示收藏栏' }}</el-dropdown-item>
            <!-- Chrome「历史记录和网站数据」位置：默认只清缓存，登录态不动（见 clearBrowserCache） -->
            <el-dropdown-item command="clear-cache" divided>
              {{ clearingCache ? '正在清理缓存…' : '清理缓存（不影响登录）' }}<span class="menu-kbd">Ctrl Shift Del</span>
            </el-dropdown-item>
            <!-- 缩放（对齐 Chrome：从工具栏移到这里；当前非 100% 时标题带百分比） -->
            <el-dropdown-item command="zoom-in" divided>放大　<span class="menu-kbd">Ctrl +</span></el-dropdown-item>
            <el-dropdown-item command="zoom-out">缩小　<span class="menu-kbd">Ctrl −</span></el-dropdown-item>
            <el-dropdown-item command="zoom-reset" :disabled="Math.round(pageZoom * 100) === 100">
              {{ Math.round(pageZoom * 100) === 100 ? '重置缩放' : `重置缩放（当前 ${Math.round(pageZoom * 100)}%）` }}
              <span class="menu-kbd">Ctrl 0</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <!-- 沉浸态常驻窗口控制（仅独立页、应用顶栏已隐藏时）：无边框窗隐藏标题栏后没了控窗入口，
           这里直连 electronAPI，一键最小化/最大化/关闭，彻底替代此前不稳定的顶缘悬停浮层。 -->
      <div v-if="!isPreviewScope && browserImmersive && isElectron" class="winctl-group">
        <button class="winctl-btn" title="最小化" @click="winctlMinimize">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 12h14" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>
        </button>
        <button class="winctl-btn" title="最大化 / 还原" @click="winctlMaximize">
          <svg viewBox="0 0 24 24" width="15" height="15"><rect x="5" y="5" width="14" height="14" rx="1.5" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>
        </button>
        <button class="winctl-btn winctl-close" title="关闭" @click="winctlClose">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>
        </button>
      </div>

      <!-- ZoomBubble（对齐 Chrome）：仅在缩放≠100% 或刚发生缩放变化时短暂出现，几秒自动收起。
           悬停其上保持不消失（便于连点 +/-），移出后重新计时。锚定工具栏下缘。 -->
      <transition name="zb-fade">
        <div
          v-if="zoomBubbleVisible"
          class="zoom-bubble"
          role="group"
          aria-label="页面缩放"
          @mouseenter="holdZoomBubble"
          @mouseleave="scheduleZoomBubbleHide"
        >
          <button class="zb-btn" @click="zoomOut" title="缩小 (Ctrl −)">
            <svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 12h14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
          </button>
          <button class="zb-pct" @click="resetZoom" title="重置为 100% (Ctrl 0)">{{ Math.round(pageZoom * 100) }}%</button>
          <button class="zb-btn" @click="zoomIn" title="放大 (Ctrl +)">
            <svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
          </button>
          <span class="zb-sep"></span>
          <button class="zb-reset" :disabled="Math.round(pageZoom * 100) === 100" @click="resetZoom">重置</button>
        </div>
      </transition>
    </div>

    <!-- P1a: Chrome 镜像状态条（当前身份为 chrome 引擎时显示） -->
    <div v-if="chromeMirrorActive" class="chrome-mirror-bar">
      <span class="chrome-dot connected"></span>
      <span class="chrome-label">真实 Chrome · Tab {{ chromeMirrorTabId }}</span>
      <img v-if="chromeMirrorSrc" :src="chromeMirrorSrc" class="chrome-mirror-thumb" alt="mirror" />
      <span class="chrome-spacer"></span>
      <button class="chrome-btn" @click="focusChromeWindow" title="聚焦 Chrome 窗口">在 Chrome 中接管</button>
      <button class="chrome-btn danger" @click="disconnectChrome" title="断开（释放调试器）">断开</button>
    </div>

    <!-- Agent 接管形态：顶部常驻步骤进度条（preview 空间、浏览器任务运行中显示）。
        有 task_plan → 第 x/y 步 + 进度条；无计划 → 只显示「执行中」，不硬造数据。
        暂停/恢复 + 「↩ 收回控制权」（映射既有 chatStore.stop）。 -->
    <div v-if="liveControlVisible" class="agent-takeover-bar" :class="{ paused: pausedNow }">
      <span class="takeover-dot" :class="'dot-' + activityPhase"></span>
      <span class="takeover-label">
        <template v-if="pausedNow">已暂停 · 你已接管页面</template>
        <template v-else-if="planTotal > 0">Agent 接管中 · 第 {{ currentStepNo }}/{{ planTotal }} 步<span v-if="lastActionLabel"> · {{ lastActionLabel }}</span></template>
        <template v-else>Agent 接管中 · {{ lastActionLabel || '执行中' }}</template>
      </span>
      <el-progress
        v-if="planTotal > 0"
        class="takeover-progress"
        :percentage="planPercent"
        :stroke-width="6"
        :show-text="false"
        :status="planFailed ? 'exception' : undefined"
      />
      <span class="takeover-spacer"></span>
      <button v-if="isConvStreamingNow && !pausedNow" class="takeover-btn" @click="onPauseTask" title="暂停">
        <svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
        <span class="takeover-btn-text">暂停</span>
      </button>
      <button v-else-if="pausedNow" class="takeover-btn resume" @click="onResumeTask" title="恢复执行">
        <svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>
        <span class="takeover-btn-text">恢复</span>
      </button>
      <button class="takeover-btn takeover-back" @click="onStopTask" title="停止任务并收回页面控制权">
        <svg viewBox="0 0 24 24" width="14" height="14"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 14L4 9l5-5"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 9h10a6 6 0 016 6v1"/></svg>
        <span class="takeover-btn-text">收回控制权</span>
      </button>
    </div>

    <!-- 收藏夹栏：根级网址直接点开；文件夹点开弹出子项（支持多级） -->
    <div v-if="showBookmarksBar && bookmarks.length > 0" class="bookmarks-bar">
      <template v-for="bm in bookmarks" :key="bm.id">
        <el-popover
          v-if="bm.type === 'folder'"
          trigger="click"
          :width="260"
          placement="bottom-start"
          popper-class="bm-popover"
        >
          <template #reference>
            <button class="bookmark-item bookmark-folder" :title="bm.title">
              <svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z"/></svg>
              <span>{{ bm.title }}</span>
            </button>
          </template>
          <div class="bm-popover-list">
            <BookmarkTreeNode
              v-for="child in bm.children"
              :key="child.id"
              :node="child"
              @open="visitBookmark"
            />
          </div>
        </el-popover>
        <button v-else class="bookmark-item" @click="visitBookmark(bm.url || '')" :title="bm.url">
          <svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
          <span>{{ bm.title }}</span>
        </button>
      </template>
    </div>

    <!-- 内容区：起始主页 / 网页视口 +（右侧）页面对话停靠面板。
         注：子块保持原缩进 —— 只为套一层横向 flex 而整块重排会产生 ~150 行无意义 diff，
         评审时反而看不清真正的改动（本文件改动一律以可读性优先）。 -->
    <div class="browser-body">

    <!-- 起始主页（无导航时显示） -->
    <div v-if="showHome" class="home-page">
      <div class="home-search">
        <div class="home-logo">浏览</div>
        <div class="home-search-box">
          <svg viewBox="0 0 24 24" width="18" height="18" class="home-search-ico"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 10-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1114 9.5 4.5 4.5 0 019.5 14z"/></svg>
          <input v-model="homeInput" class="home-search-input" :placeholder="`用 ${engineName} 搜索，或输入网址`" @keyup.enter="homeSearch" />
          <button class="home-search-btn" @click="homeSearch">搜索</button>
        </div>
      </div>

      <!-- 常用网站 -->
      <div class="home-section">
        <div class="home-section-title">常用网站</div>
        <div class="site-grid">
          <div v-for="s in commonSites" :key="s.host" class="site-tile" @click="openSite(s.url)" :title="s.url">
            <div class="site-avatar" :style="{ background: avatarColor(s.host) }">{{ siteInitial(s.name) }}</div>
            <div class="site-name">{{ s.name }}</div>
          </div>
          <div v-if="commonSites.length === 0" class="home-hint">还没有常用网站，去逛逛吧～</div>
        </div>
      </div>

      <!-- 最近浏览 -->
      <div class="home-section" v-if="recentList.length">
        <div class="home-section-title">最近浏览</div>
        <div class="recent-list">
          <div v-for="r in recentList.slice(0, 8)" :key="r.time + r.url" class="recent-item" @click="openSite(r.url)" :title="r.url">
            <div class="site-avatar sm" :style="{ background: avatarColor(r.host) }">{{ siteInitial(r.title || r.host) }}</div>
            <div class="recent-meta">
              <div class="recent-title">{{ r.title || r.host }}</div>
              <div class="recent-sub">{{ r.host }} · {{ formatTime(r.time) }}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- 今日 AI 分析（内部自动生成，对用户无感，不显示任何提示） -->
      <div class="home-section" v-if="analysis">
        <div class="home-section-title">今日 AI 分析</div>
        <div class="analysis-card">
          <div class="analysis-summary">{{ analysis.summary }}</div>
          <div class="analysis-tags" v-if="analysis.topSites && analysis.topSites.length">
            <span v-for="t in analysis.topSites" :key="t.host" class="analysis-tag">{{ t.host }} · {{ t.count }}次</span>
          </div>
          <ul class="analysis-highlights" v-if="analysis.highlights && analysis.highlights.length">
            <li v-for="(h, i) in analysis.highlights" :key="i">{{ h }}</li>
          </ul>
          <div class="analysis-suggest" v-if="analysis.suggestion">💡 {{ analysis.suggestion }}</div>
        </div>
      </div>
    </div>

    <!-- 远程浏览器渲染区 -->
    <!-- ★★★ 2026-10-12 P1-B：viewport 由 `v-else` 改为 `v-show`。
         为什么（用户实报"pageAgent 一跑就卡" + 实测 `MaxListenersExceededWarning: 11
         did-stop-loading listeners`）：`showHome = !(activeTab.url)`，而 agent 建 tab 时
         `url` 初始为空 ⇒ `showHome` 在会话流程中**频繁翻转** ⇒ 旧写法（`v-else`）每次翻转都会
         **销毁并重建整个 viewport（含全部 webview 元素）** ⇒ guest 元素重造、旧 guest 的
         `did-stop-loading` 等监听器**堆在 WebContents 上不释放**，且每重建一次多一个渲染进程。
         ⇒ 改 `v-show`：元素常驻、只切 `display`，guest 与监听器都稳定存活。 -->
    <div v-show="!showHome" class="browser-viewport" ref="viewportRef" @mouseup="onViewportMouseUp" @wheel.passive="hideSelBar">
      <!-- Agent 实况锁定 shield：agent 驱动浏览器期间挡住人的一切输入（点击/双击/右键/键盘）。
           只盖视口区不盖工具条 —— 暂停/停止/收起始终可点。capture 阶段拦截 + preventDefault。 -->
      <div
        v-if="inputLocked"
        class="agent-lock-shield"
        @mousedown.prevent.stop
        @click.prevent.stop
        @dblclick.prevent.stop
        @contextmenu.prevent.stop
        @wheel.prevent.stop
        @keydown.capture.prevent.stop
      ></div>
      <!-- Electron + webview 引擎：DOM 内嵌 <webview>，浮层可覆盖（替代原生 BrowserView 图层） -->
      <template v-if="isWebviewEngine">
        <template v-for="t in tabs" :key="t.id + ':' + browserPartition + ':' + (webviewGen[t.id] || 0)">
          <webview
            v-if="!t.suspended"
            :ref="bindWebviewRef(t.id)"
            class="page-webview"
            :class="{ 'wv-active': t.id === activeTabId, 'wv-locked': inputLocked, 'wv-capturing': !!captureVisibleTabs[t.id] }"
            :src="t.srcUrl || 'about:blank'"
            :partition="browserPartition"
            allowpopups="true"
            @dom-ready="onWebviewReady(t.id)"
            @did-navigate="onWebviewNavigated(t.id, $event)"
            @did-navigate-in-page="onWebviewNavigated(t.id, $event)"
            @page-title-updated="onWebviewTitle(t.id, $event)"
            @page-favicon-updated="onWebviewFavicon(t.id, $event)"
            @did-start-loading="onWebviewLoading(t.id, true)"
            @did-stop-loading="onWebviewLoading(t.id, false)"
            @did-fail-load="onWebviewFailed(t.id, $event)"
          ></webview>
        </template>
      </template>
      <!-- Electron + 旧引擎：BrowserView 占位 div（原生 BrowserView 会覆盖此区域） -->
      <div v-else-if="isElectron" ref="browserViewPlaceholder" class="browser-view-placeholder"></div>
      <!-- Web 端：iframe + Playwright DOM 预渲染 -->
      <iframe v-else-if="frameSrc" :key="iframeKey" :src="frameSrc" class="page-frame"
        referrerpolicy="no-referrer" @load="onFrameLoad"
        sandbox="allow-same-origin allow-forms allow-popups"></iframe>
      <!-- Web 端自定义滚动条（屏蔽原生，应用层自绘） -->
      <div v-if="!isElectron && frameSrc && scrollbarVisible" class="custom-scrollbar" @pointerdown="onScrollbarTrack">
        <div ref="scrollThumbRef" class="custom-scrollbar-thumb" :style="thumbStyle"
          @pointerdown.stop="onScrollbarThumb" @pointermove="onScrollbarThumbMove"
          @pointerup="onScrollbarThumbUp" @pointercancel="onScrollbarThumbUp"></div>
      </div>
      <!-- 加载中遮罩 -->
      <div v-if="loading && !activeTab?.loadError" class="loading-overlay">
        <div class="loading-spinner"></div>
        <p>正在加载...</p>
      </div>

      <!-- 划词 AI 浮条（对标夸克/豆包「划词即问」）：选中网页文字后贴在选区上方，
           一次点击就把内容交给页面对话，不需要用户复制粘贴。 -->
      <div v-if="selBar.visible" class="sel-bar" :style="{ left: selBar.x + 'px', top: selBar.y + 'px' }"
        @mousedown.stop @contextmenu.prevent>
        <button class="sel-btn primary" @click="askAboutSelection(selBar.text)">问 AI</button>
        <button class="sel-btn" @click="askAboutSelection(selBar.text, '总结下面这段网页内容，给出要点：')">总结</button>
        <button class="sel-btn" @click="askAboutSelection(selBar.text, '把下面这段网页内容翻译成中文（原文是中文则翻译成英文）：')">翻译</button>
        <button class="sel-btn" @click="copyText(selBar.text)">复制</button>
      </div>

      <!-- 页内查找（对齐 Chrome Ctrl+F）：命中数「n / m」、Enter 下一个、Shift+Enter 上一个 -->
      <div v-if="findOpen" class="find-bar" role="search" aria-label="页内查找">
        <input
          ref="findInputRef"
          v-model="findText"
          class="find-input"
          placeholder="在页面中查找"
          @keydown.enter.prevent="stepFind(!$event.shiftKey)"
          @keydown.esc.prevent="closeFind"
        />
        <span class="find-count" :class="{ none: !!findText && findHits === 0 }">{{ findCountText }}</span>
        <button class="find-btn" title="上一个 (Shift+Enter)" @click="stepFind(false)">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M6 14l6-6 6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="find-btn" title="下一个 (Enter)" @click="stepFind(true)">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M6 10l6 6 6-6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="find-btn find-case" :class="{ on: findCase }" title="区分大小写" @click="toggleFindCase">Aa</button>
        <button class="find-btn" title="关闭 (Esc)" @click="closeFind">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
        </button>
      </div>

      <!-- 断网 / DNS / 连接失败 / 加载超时：不能把错误吞掉后只留一片白。 -->
      <div v-if="activeTab?.loadError" class="browser-load-error" role="alert" aria-live="assertive">
        <div class="load-error-content">
          <div class="load-error-icon" aria-hidden="true"><el-icon :size="30"><CircleClose /></el-icon></div>
          <h2 class="load-error-title">{{ loadErrorTitle(activeTab.loadError) }}</h2>
          <p class="load-error-detail">{{ loadErrorDetail(activeTab.loadError) }}</p>
          <p v-if="activeTab.loadError.url" class="load-error-url" :title="activeTab.loadError.url">{{ activeTab.loadError.url }}</p>
          <p v-if="loadErrorTechnical(activeTab.loadError)" class="load-error-code">{{ loadErrorTechnical(activeTab.loadError) }}</p>
          <div class="load-error-actions">
            <button type="button" class="load-error-primary" @click="retryLoadError">
              <el-icon><Refresh /></el-icon>重新加载
            </button>
            <button type="button" class="load-error-secondary" @click="goHome">返回主页</button>
          </div>
        </div>
      </div>

      <!-- 批注队列（P0，2026-10-28）：标了几条 / 清空 / 发送。
           空队列时退化成一行模式提示，避免用户开了批注却不知道下一步做什么。 -->
      <div v-if="annotationActive || currentAnnotations.length > 0" class="anno-dock">
        <div class="anno-modes" role="group" aria-label="批注选择方式">
          <button
            type="button"
            :class="{ active: annotationMode === 'element' }"
            @click="setAnnotationMode('element')"
          >元素/区域</button>
          <button
            type="button"
            :class="{ active: annotationMode === 'text' }"
            @click="setAnnotationMode('text')"
          >选中文字</button>
        </div>
        <template v-if="annotationCount > 0">
          <span class="anno-dock-n">{{ annotationCount }}</span>
          <span class="anno-dock-txt">条批注待发送</span>
        </template>
        <span v-else class="anno-dock-txt">
          {{ annotationMode === 'text' ? '选中文字后写批注' : annotationMode === 'style' ? '点选元素后直接调样式，实时预览' : '点选元素、Shift 多选或拖拽框选' }}
        </span>
        <span class="anno-dock-grow"></span>
        <button
          v-if="allAnnotations.length > currentAnnotations.length"
          class="anno-dock-ghost"
          :class="{ active: annotationPanelAll }"
          @click="annotationPanelAll = !annotationPanelAll; annotationPanelOpen = true"
        >
          全部 {{ allAnnotations.length }}
        </button>
        <button v-if="currentAnnotations.length" class="anno-dock-ghost" @click="annotationPanelOpen = !annotationPanelOpen">
          {{ annotationPanelOpen ? '收起列表' : '管理' }}
        </button>
        <button v-if="annotationCount > 0" class="anno-dock-ghost" @click="clearAnnotations">清除待发送</button>
        <button v-if="annotationCount > 0" class="anno-dock-ghost" @click="sendAnnotationsToPageChat">问这页</button>
        <button v-if="annotationCount > 0" class="anno-dock-send" @click="sendAnnotations">交给智能体</button>
        <button v-else class="anno-dock-ghost" @click="toggleAnnotation">退出</button>
      </div>

      <!-- Agent 虚拟鼠标（宿主层常驻）：webview 引擎下 guest 内光标被 shield 盖住且瞬闪看不见，
           主进程动作完成后广播坐标，这里画在 webview/shield 之上。仅预览空间 + 有步骤日志时显示。 -->
      <div
        v-if="cursorShown"
        class="agent-cursor"
        :class="{ 'cursor-clicking': cursorShown.kind === 'click', 'cursor-working': cursorShown.x < 0 }"
        :data-cursor-variant="agentCursor.id"
        :key="cursorShown.at"
        :style="{ ...cursorStyle(cursorShown), '--agent-cursor-accent': agentCursor.accent }"
      >
        <img class="cursor-arrow" :src="agentCursor.src" alt="" width="26" height="26" draggable="false" />
        <span v-if="cursorShown.label" class="cursor-label">{{ cursorShown.label }}</span>
      </div>

      <!-- Agent 步骤清单：实况锁定时叠加视口右上，与当前会话的 task_plan 同步
           （✅ done / 🔄 running / ○ pending / ❌ failed）。只读展示 pointer-events:none。
           无 task_plan 数据时不渲染（顶部进度条退化为「执行中」），不硬造步骤。 -->
      <div v-if="inputLocked && planTotal > 0" class="agent-step-panel">
        <div class="agent-step-panel-head">
          <el-icon><List /></el-icon>
          <span class="agent-step-panel-title">{{ chatStore.browserPlanTitle || '任务计划' }}</span>
          <span class="agent-step-count">{{ planDone }}/{{ planTotal }}</span>
        </div>
        <ul class="agent-step-items">
          <li v-for="(s, i) in planStepsNow" :key="s.id" class="agent-step-item" :class="'status-' + s.status">
            <span class="agent-step-icon">
              <el-icon v-if="s.status === 'done'"><CircleCheck /></el-icon>
              <el-icon v-else-if="s.status === 'failed'"><CircleClose /></el-icon>
              <el-icon v-else-if="s.status === 'running'" class="is-loading"><Loading /></el-icon>
              <span v-else class="agent-step-dot" />
            </span>
            <span class="agent-step-title" :title="s.title">{{ i + 1 }}. {{ s.title }}</span>
          </li>
        </ul>
      </div>

    </div>

    <BrowserAnnotationPanel
      v-if="annotationPanelOpen && !showHome"
      :annotations="panelAnnotations"
      @close="annotationPanelOpen = false"
      @focus="focusAnnotation"
      @update="updateAnnotation"
      @remove="(item) => annotation.remove(item.id)"
      @resolve="resolveAnnotation"
      @clear-draft="clearAnnotations"
      @clear-page="clearPageAnnotations"
    />

    <!-- 页面对话（P0）：轻任务就地做，重任务走上方 AI 菜单的「移交给主智能体」。
         状态按 tab 隔离（stores/page-chat.ts），关 tab 即清；面板卸载只中止不烧 token。
         ⚠️ 必须在 .browser-viewport **外面**：webview 是 position:absolute 铺满视口的，
         放里面会被它盖住（面板点了没反应）。 -->
    <PageChatDock
      v-if="pageChatOpen && activeTabId"
      :tab-id="activeTabId"
      :url="currentUrl"
      :title="activeTab?.title || ''"
      :scope="browserScope"
      :conv-id="pageChatConvId"
      :agent-id="pageChatAgentId"
      :tab-count="tabs.length"
      @close="setPageChatOpen(false)"
      @manage="showPageCommands = true"
    />
    </div>

    <!-- 页面指令管理（P1）：站点匹配 + 任务描述的指令库；命中当前页的在对话面板里一键发出 -->
    <PageCommandsDialog v-model="showPageCommands" :url="currentUrl" />

    <!-- 收藏夹管理弹窗（文件夹 / 搜索 / 从 Chrome 导入） -->
    <BookmarksManagerDialog
      v-model="showBookmarks"
      :nodes="bookmarks"
      :can-import="isElectron"
      @change="onBookmarksChange"
      @open-url="visitBookmark"
    />

    <!-- 收藏编辑弹窗（点星号） -->
    <BookmarkEditorDialog
      v-model="showBookmarkEditor"
      :url="bookmarkEditorUrl"
      :default-title="bookmarkEditorTitle"
      :nodes="bookmarks"
      :existing="bookmarkEditorExisting"
      @save="saveBookmark"
      @remove="removeBookmark"
    />

    <!-- 浏览历史弹窗 -->
    <el-dialog v-model="showHistory" title="浏览历史" width="520px" class="el-dialog--sm" append-to-body>
      <div v-if="recentList.length === 0" style="text-align:center;padding:30px;color:var(--el-text-color-secondary)">还没有浏览记录，打开网页后这里会显示最近访问</div>
      <div v-for="r in recentList" :key="r.time + r.url" class="history-row" @click="openFromHistory(r.url)">
        <div class="site-avatar sm" :style="{ background: avatarColor(r.host) }">{{ siteInitial(r.title || r.host) }}</div>
        <div class="recent-meta">
          <div class="recent-title">{{ r.title || r.host }}</div>
          <div class="recent-sub">{{ r.host }} · {{ formatTime(r.time) }}{{ r.proxy ? ' · 代理' : '' }}</div>
        </div>
      </div>
    </el-dialog>

    <!-- 键盘快捷键总览（⋮ → 键盘快捷键…）：清单与执行器同源，改了行为不会漏改这里 -->
    <el-dialog v-model="showShortcutsDialog" title="键盘快捷键" width="560px" class="el-dialog--sm kbd-dialog" append-to-body>
      <div class="kbd-list">
        <section v-for="g in BROWSER_SHORTCUTS" :key="g.group" class="kbd-group">
          <h4 class="kbd-title">{{ g.group }}</h4>
          <div v-for="[k, v] in g.items" :key="k" class="kbd-row">
            <span class="kbd-keys"><template v-for="(part, pi) in k.split(' / ')" :key="part"><i v-if="pi" class="kbd-slash">/</i><kbd>{{ part }}</kbd></template></span>
            <span class="kbd-desc">{{ v }}</span>
          </div>
        </section>
      </div>
    </el-dialog>

    <!-- 浏览器设置弹窗 -->
    <el-dialog v-model="showSettings" title="浏览器设置" width="480px" class="el-dialog--sm" append-to-body>
      <SettingRow class="browser-setting" label="默认搜索引擎">
        <el-select v-model="searchEngine" size="small" style="width:160px" @change="onEngineChange">
          <el-option label="百度" value="baidu" />
          <el-option label="必应" value="bing" />
          <el-option label="Google" value="google" />
        </el-select>
      </SettingRow>
      <SettingRow class="browser-setting" label="外部站点默认走代理">
        <el-switch v-model="defaultProxy" @change="onDefaultProxyChange" />
      </SettingRow>
      <!-- P2：脚本型页面指令的"信任"总闸。默认关 —— 用户拍板口径是"每次执行都要确认"，
           要免确认必须先在这里显式打开，再在具体那条指令上打开"信任"。 -->
      <SettingRow class="browser-setting" label="允许信任脚本指令">
        <el-switch v-model="trustScriptCommands" />
      </SettingRow>
      <div class="browser-setting-hint">
        只在想让某条**脚本**指令免确认时才需开启（开启后仍需在「页面指令」里逐条打开"信任"）。
        脚本以你自己的身份在这一页运行：能读本页内容与登录态、可发请求、可改并提交表单。
      </div>
      <el-divider>常用网站管理</el-divider>
      <div v-for="(p, i) in pinned" :key="p.url" class="pin-row">
        <span class="pin-name">{{ p.name }}</span>
        <span class="pin-url">{{ p.url }}</span>
        <button class="pin-del" @click="removePin(i)"><el-icon><Close /></el-icon></button>
      </div>
      <div class="pin-add">
        <el-input v-model="newPinName" size="small" placeholder="名称" style="width:90px" />
        <el-input v-model="newPinUrl" size="small" placeholder="https://..." style="flex:1" />
        <el-button size="small" type="primary" @click="addPin">添加</el-button>
      </div>
    </el-dialog>

    <!-- 密码管理弹窗 -->
    <el-dialog v-model="showPasswords" title="密码管理" width="560px" append-to-body>
      <div class="pwd-toolbar">
        <el-button size="small" type="primary" @click="openPasswordEditor(null)">添加密码</el-button>
        <el-button size="small" @click="loadSavedPasswords">刷新</el-button>
      </div>
      <div v-if="savedPasswords.length === 0" style="text-align:center;padding:30px;color:var(--el-text-color-secondary)">还没有已保存密码，在浏览器登录页保存后会出现在这里</div>
      <div v-for="p in savedPasswords" :key="p.id" class="pwd-row">
        <div class="pwd-main">
          <div class="pwd-host">{{ p.name || p.host }}</div>
          <div class="pwd-sub">{{ p.username }} · {{ p.host }}<span v-if="revealedPwd[p.id]"> · {{ revealedPwd[p.id] }}</span></div>
        </div>
        <div class="pwd-actions">
          <el-button size="small" text @click="revealPassword(p)">查看</el-button>
          <el-button size="small" text @click="loginWithPassword(p)">登录</el-button>
          <el-button size="small" text @click="openPasswordEditor(p)">编辑</el-button>
          <el-button size="small" text type="danger" @click="deletePassword(p)">删除</el-button>
        </div>
      </div>
    </el-dialog>

    <!-- 保存/编辑密码弹窗 -->
    <el-dialog v-model="showPasswordEditor" :title="editingPassword ? '编辑密码' : '保存密码'" width="420px" class="el-dialog--sm" append-to-body :close-on-click-modal="false">
      <el-form label-width="72px" size="small">
        <el-form-item label="站点名">
          <el-input v-model="pwdForm.name" placeholder="可选，如 某AI视频站" />
        </el-form-item>
        <el-form-item label="网址">
          <el-input v-model="pwdForm.url" placeholder="https://..." @blur="syncPwdHost" />
        </el-form-item>
        <el-form-item label="域名">
          <el-input v-model="pwdForm.host" placeholder="example.com" />
        </el-form-item>
        <el-form-item label="用户名">
          <el-input v-model="pwdForm.username" placeholder="账号/邮箱/手机号" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="pwdForm.password" type="password" show-password placeholder="密码" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="showPasswordEditor = false">取消</el-button>
        <el-button size="small" type="primary" @click="savePasswordForm">保存</el-button>
      </template>
    </el-dialog>
    </template>
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick, type Ref } from 'vue';
import { storeToRefs } from 'pinia';
import { ElMessage } from 'element-plus';
import { CircleCheck, CircleClose, Loading, List, Refresh } from '@element-plus/icons-vue';
import { usePlatformStore } from '../stores/platform';
import { useChatStore } from '../stores/chat';
import { useBrowserStore, claimPopup, type BrowserLoadError, type BrowserTab } from '../stores/browser';
import { useBrowserAnnotation } from '../composables/useBrowserAnnotation';
import {
  captureAnnotationScreenshot,
  formatAnnotationBlock,
  stashAnnotations,
} from '../utils/browser-annotation-message';
import { annotationsForPage } from '../utils/browser-annotation';
// 页内右键 / 划词浮条复用仓库既有基座：真实网页判定 + 渲染后菜单定位（防"菜单离鼠标老远"）
import { isRealPageUrl } from '../utils/pageContext';
import { placeMenuAfterRender } from '../composables/useMenuPlacement';
import { usePageChatStore } from '../stores/page-chat';
import { usePageCommandsStore } from '../stores/page-commands';
import { useSettingsStore } from '../stores/settings';
import PageChatDock from './browser/PageChatDock.vue';
import BrowserAnnotationPanel from './browser/BrowserAnnotationPanel.vue';
import PageCommandsDialog from './browser/PageCommandsDialog.vue';
import BookmarkTreeNode from './browser/BookmarkTreeNode.vue';
import BookmarkEditorDialog from './browser/BookmarkEditorDialog.vue';
import BookmarksManagerDialog from './browser/BookmarksManagerDialog.vue';
import { moveTabOrder } from './browser/tab-order';
import { buildOmniboxSuggestions } from './browser/omnibox';
import { useScreenRecorderStore } from '../stores/screen-recorder';
import { formatTakeoverNote } from '../composables/chat/takeover-note';
import { getAgentCursorOption } from '../utils/agentCursor';
import {
  addNode,
  countUrls,
  findUrlNode,
  makeFolderNode,
  makeUrlNode,
  moveNode,
  parseStoredBookmarks,
  removeNode,
  serializeBookmarks,
  updateNode,
  type BookmarkNode,
} from '../utils/browserBookmarks';
import { usePlatform } from '../composables/usePlatform';
import { LlmClient } from '@yan-zhi/core';
import { API_BASE, buildRequestHeaders, mediaAuthQuery } from '../api/client';
import { useRoute } from 'vue-router';
import { settingsDrawerOpen, openSettingsDrawer } from '../composables/useSettingsDrawer';
import { startVisiblePolling } from '../utils/visible-polling';
import { titleBarOverlayOpen } from '../composables/useTitleBarOverlay';
import { useChat } from '../composables/chat/useChat';
import SettingRow from './common/SettingRow.vue';

// ── 平台检测 ──
const { isDesktop, supportsBrowser } = usePlatform();

// 检测是否在 Electron 桌面端（有 electronAPI 标识）
const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;

// ── 浏览器引擎 ──
// webview：<webview> DOM 内嵌，参与正常层叠，应用内浮层（弹窗/下拉/设置抽屉）可覆盖网页 —— 与豆包一致
// browserview：旧原生图层，永远盖在 DOM 之上（回退用）
// 初始值与主进程 BROWSER_ENGINE_DEFAULT 保持一致，挂载后以主进程为准校正一次。
const browserEngine = ref<'webview' | 'browserview'>('webview');
const isWebviewEngine = computed(() => isElectron && browserEngine.value === 'webview');

// ── P1a: Chrome 镜像状态 ──
const chromeMirrorActive = ref(false);
const chromeMirrorTabId = ref('');
const chromeMirrorSrc = ref('');
let chromeMirrorTimer: (() => void) | null = null;

async function startChromeMirror() {
  chromeMirrorActive.value = true;
  // Poll screenshot every 1.5s from the server bridge
  if (chromeMirrorTimer) chromeMirrorTimer();
  chromeMirrorTimer = startVisiblePolling(async () => {
    try {
      const res = await fetch('/api/browser/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'screenshot', __chromeTabId: chromeMirrorTabId.value }),
      });
      const body = await res.json();
      if (body?.data?.result?.data) chromeMirrorSrc.value = `data:image/jpeg;base64,${body.data.result.data}`;
    } catch { /* ignore */ }
  }, { intervalMs: 1500 });
}
function stopChromeMirror() {
  chromeMirrorActive.value = false;
  chromeMirrorSrc.value = '';
  if (chromeMirrorTimer) { chromeMirrorTimer(); chromeMirrorTimer = null; }
}
async function disconnectChrome() {
  stopChromeMirror();
  try { await (window as any).electronAPI?.browserView?.action(null, 'detach_all_chrome', {}); } catch { /* ignore */ }
}
async function focusChromeWindow() {
  try { await (window as any).electronAPI?.browserView?.action(null, 'chrome_focus', {}); } catch { /* ignore */ }
}

// ── 组件空间：preview=对话页右栏预览（pageAgent 执行面）| page=/browser 独立浏览器页 ──
// 两边 tab 列表完全隔离（各自独立的 browser store 实例）。
// 多会话隔离：preview 后可追加 :<convId>（ChatPreviewPane 传 preview:<currentConvId>），
// 不同会话的 tab/激活/历史互不串台，浏览器工具的 get_page_content/click 等都路由到对应会话的 tab。
const props = defineProps<{
  scope?: string;
  initialUrl?: string;
  readerMode?: boolean;
}>();
const browserScope = (props.scope || 'page');
const readerMode = computed(() => props.readerMode === true);

// ── 多标签页管理（Electron 桌面端）──
// tabs/激活 tab/视图状态按空间存对应 browser store：路由切换组件卸载不丢，
// 重新挂载恢复访问状态（切到任务页再回浏览器，该空间的 tab 原样保留）。
//
// 关键：pinia 的 setup 形式 store 经 useStore() 访问时**会自动 unwrap ref**，
// 直接 `browserStore.tabs` 拿到的是 `BrowserTab[]`（不是 Ref），写 `.value` 就崩。
// 必须 `storeToRefs(store)` 才能保留 ref 形态给响应式 / 模板 / watch 用。
// 之前用 `as Ref<...>` 强转把数组当 ref 用，`history.value[histIndex.value]` 变成
// `string[][number]` —— `string[].value === undefined` → 「Cannot read properties
// of undefined (reading 'undefined')」，关 tab 触发响应式刷新时立刻挂。
const browserStore = useBrowserStore(browserScope);

// ── Agent 实况控制（放大/锁定/暂停/停止）──
// 只在对话页预览空间启用：page 空间（/browser 独立页）没有聊天任务上下文。
const chatStore = useChatStore();
const isPreviewScope = browserScope === 'preview' || browserScope.startsWith('preview:');
/**
 * 裸 'preview' 与任意 'preview:*' 是否同一空间（升级兼容判定）。
 * ★ 2026-10-15 起浏览器是应用级单例、scope 固定 'preview'，但主进程侧与存量 tab
 *   的 scope 标签可能还是旧的 'preview:<convId>' —— 两侧必须按"同一家族"匹配，
 *   否则壳被静默挡掉（agent 等 guest 30s 超时，任务断）。
 * ★ 收口成唯一实现：onOpenTab / onForceOpen / onTabCreated 三处共用（此前各写一份，
 *   是"平行实现漂移"的老病灶）。
 */
function isSamePreviewFamily(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return (a === 'preview' && b.startsWith('preview')) || (b === 'preview' && a.startsWith('preview'));
}
// ★ 全屏实况不再只属于 preview（2026-11-22 游戏窗实报）：游戏窗（scope=game）/ 主窗
//   /browser（scope=page）同样可用 —— 之前绑死 isPreviewScope，游戏窗里点全屏按钮是空操作。
//   preview 仍走 chatStore（agent 任务自动展开/用户手动收起等既有联动不变），其余 scope 用本地态。
const localExpanded = ref(false);
const browserExpanded = computed({
  get: () => (isPreviewScope ? chatStore.browserExpanded : localExpanded.value),
  set: (v: boolean) => { if (isPreviewScope) chatStore.browserExpanded = v; else localExpanded.value = v; },
});
// 全屏实况展开且是 BrowserView 引擎时，把整个 shell 搬到 body 直接子级
// （skin 的 .right-panel 带 backdrop-filter → fixed 包含块困在右栏，铺不满整窗，见模板顶部注释）
const shellTeleport = computed(() => browserExpanded.value && isElectron && !isWebviewEngine.value);
// 搬动后占位 div 矩形突变（右栏 → 整窗）：两端都强同步一次 bounds，不依赖 ResizeObserver 恰好回调
watch(shellTeleport, () => { nextTick(() => syncBrowserViewBounds(true)); });
// ★★★ Agent 实况锁定（2026-10-08 二次加固 —— 上一次加固**没修干净**）：
//   上一版（2026-10-07）把判据从"脆弱标志"改成"运行态推导"，但**兜底分支仍是同一个脆弱标志**
//   （`chatStore.browserLockInput`），而它由「browserSteps 0→N」watch 置位、又被
//   「任务结束/切会话/reset」多处清零 —— 只兜住了一半。
//
//   更根本的问题：判据里的 `browserSteps.length > 0` 是**事件日志**，SSE 断流时最先归零。
//   实测（用户实报）三者同时失效：「pageAgent 在执行吗？啥进度没有？而且用户还能操作页面？」
//   —— 因为 inputLocked / liveControlVisible / agentCursorVisible **共用同一个空数组**。
//
//   ⇒ 控制信号改从 `chatStore.browserTaskActive` 取：它是**会话级单调记账**，由 tool:start /
//     tool:result / tool:execute 三条独立路径登记，不受断流清空影响；只有任务收尾才整表清。
//     `browserSteps` 退回它本来的职责 —— 只管"步骤清单/进度条"的展示。
//   ★ 保留 `browserLockInput` 作为**附加**放行条件（不是必要条件）：它现在还承担
//     "用户手动点了暂停"之外的额外抑制语义，去掉会让旧行为回退。
// ★ 2026-10-09 接管实况改用「本会话」运行态（chatStore.streaming = runningConvIds.has(currentConvId)）：
//   旧判据 taskRunningNow 是全局的（任一会话在跑都为真），A 会话的接管条能借 B 会话的运行态苟活；
//   且此前 liveControlVisible 完全不带运行态判据 → SSE 终态事件丢失时（断流放弃/服务重启
//   interrupted）browserTaskActive 永远不清，出现「任务都结束了，接管条还挂着啥也不干」。
//   现在任务收尾 runningConvIds 删除 → 实况条/虚拟鼠标随任务结束立即消失；
//   断流期间订阅仍在重试（streaming 仍为真），接管条照常保留，行为不回退。
const convTaskRunning = computed(() => isPreviewScope && chatStore.streaming);
// ★★★ 2026-10-11 硬上限兜底（第二道网，防"自愈本身失败"）：
//   用户实报「没有任务，禁用标志也一直存在着」。
//   第一道网是**会话级长连订阅**（`subscribeConversationEvents`，服务端终态双发，实时）；
//   第二道网是 store 的 `sweepStaleBrowserTakeover()`（60s 一跳，兜双向断连）；
//   它靠 `GET /llm/tasks/active` 问服务端 —— **但查询本身可能一直失败**（后端挂了/网络异常）。
//   ⇒ 这里加**不依赖网络**的兜底：距最后一次浏览器工具事件超过 `STALE_LOCK_MS`（5 分钟）
//     就认定锁定是残留，主动解除。真在跑的任务不会静默 5 分钟（有 wait_for 上限 30s、
//     有 tool:start 心跳），所以这个上限只会命中"残留"，不会误伤"真在跑"。
//   ★ `lastBrowserToolAt === 0` 表示从未跑过浏览器工具 → 不适用（`browserTaskActive` 本就不为真）。
const STALE_LOCK_MS = 5 * 60 * 1000;
// ★★★ 2026-10-11 二次修订：**去掉 3s 轮询节拍器，改事件驱动的精确定时**。
//
//   用户原话：「轮询？…轮询效率肯定差啊」。
//   旧实现是一个常驻的 `setInterval(3000)` 更新 `nowTick`，用来让两个"按时失效"的
//   判定（`browserLiveFresh` 的 45s 宽限、`lockStaleByHardLimit` 的 5min 上限）自动翻转。
//   问题：**组件一挂载就永久每 3s 跳一次**（不论有没有浏览器任务），是纯粹的常驻开销，
//   而且 3s 粒度意味着"到点"最多迟 3s 才反映。
//
//   ⇒ 改为**按需挂单次定时器**：只在"有活性计时需要观察"时，算准最近的到期时刻挂一个
//     `setTimeout`；到点更新 `nowTick` 并**重新算下一次**。无任务时**零定时器**。
//   ★ 语义完全等价（甚至更准）：`nowTick` 仍单调递增，两个 computed 照旧按差值判定。
//
//   ★★★ 2026-10-11 修复 TDZ 崩溃（本文件重大回归）：
//     上一版把 `nowTick` 声明放到了使用它的 `lockStaleByHardLimit` computed **之后**，
//     而 `watch(inputLocked, cb)`（见下）在创建时会**同步求值** inputLocked →
//     lockStaleByHardLimit → 读 `nowTick.value`，此刻 const 尚未初始化 → 
//     `ReferenceError: Cannot access 'nowTick' before initialization`。
//     后果是 setup 直接抛异常 → 组件挂载失败 → `<webview>` 从不创建（预览打不开）、
//     每次 update 重试刷爆主线程（页面卡死滚不动）、浏览器工具全挂（任务报错）。
//     ⇒ 必须保证声明顺序：`nowTick` → `lockStaleByHardLimit` → `inputLocked` → watch。
const nowTick = ref(Date.now());
let nowTickTimer: ReturnType<typeof setTimeout> | null = null;
/** 重算下一次"需要更新 nowTick"的时刻（取两个宽限中更早到期的那个） */
function scheduleNowTick() {
  if (nowTickTimer) { clearTimeout(nowTickTimer); nowTickTimer = null; }
  const last = chatStore.lastBrowserToolAt || 0;
  // 没有任何活性计时需要观察（从未跑过浏览器工具）→ 不挂定时器
  if (!last) return;
  const now = Date.now();
  // 两个到期时刻：45s 活性宽限、5min 残留硬上限
  const liveDeadline = last + chatStore.BROWSER_LIVE_GRACE_MS;
  const staleDeadline = last + STALE_LOCK_MS;
  // 取"下一个还没到的到期时刻"（都已过 → 无需再定时，值已足够）
  const next = [liveDeadline, staleDeadline].filter((d) => d > now).sort((a, b) => a - b)[0];
  if (next === undefined) return;
  nowTickTimer = setTimeout(() => {
    nowTick.value = Date.now();
    scheduleNowTick();   // 递归：算准下一个到期点
  }, Math.max(0, next - now));
}
// 事件驱动：任何一次浏览器工具事件（lastBrowserToolAt 变化）都可能改变"下一个到期时刻"
watch(() => chatStore.lastBrowserToolAt, () => {
  nowTick.value = Date.now();
  scheduleNowTick();
}, { immediate: true });
const lockStaleByHardLimit = computed(() => {
  const last = chatStore.lastBrowserToolAt || 0;
  return last > 0 && (nowTick.value - last) > STALE_LOCK_MS;
});
// ★ 2026-10-23：**浏览器已经不干活就立刻解锁** —— 与接管条/虚拟鼠标用同一个活性判据。
//   此前只认「任务在跑（convTaskRunning）+ 本会话跑过浏览器工具（browserTaskActive）」：
//   pageAgent 收工后主任务还要继续跑 python / 文件等好几分钟，预览浏览器就一直禁用
//   （实测 15:09 收工、15:14 才被 5 分钟硬上限放开，用户实报「pageAgent 结束了还是禁用」）。
//   45s 宽限覆盖 wait_for(30s) / run_script(15s) 这类长工具，不会在操作中途误放。
const browserIdleNow = computed(() =>
  nowTick.value - (chatStore.lastBrowserToolAt || 0) >= chatStore.BROWSER_LIVE_GRACE_MS,
);
const inputLocked = computed(() =>
  isPreviewScope && !chatStore.browserPaused
  && convTaskRunning.value
  && chatStore.browserTaskActive
  && !browserIdleNow.value
  && !lockStaleByHardLimit.value,   // ★ 硬上限兜底：残留锁定主动解除（不依赖服务端查询）
);
// ★ 可观测（2026-10-11，排障命门）：禁用标志**只在翻转时**打一条日志 ——
//   这是"输入框为什么锁着/凭什么解开"的唯一现场证据（此前该判定零日志，
//   用户实报「没有任务禁用标志还一直在」时只能靠读代码猜）。
//   ★ 只在翻转时打印（不是每次求值），不刷屏；且打印出**四个条件各自的值**，
//     一眼看出是哪一项导致的锁 —— 这比只打 `inputLocked=true` 有用得多。
watch(inputLocked, (now, prev) => {
  console.log(
    `[BrowserPanel] 输入锁 ${prev ? 'true' : 'false'} → ${now ? 'true' : 'false'}` +
    `（scope=${browserScope} paused=${chatStore.browserPaused} streaming=${convTaskRunning.value}` +
    ` browserTaskActive=${chatStore.browserTaskActive} 浏览器空闲=${browserIdleNow.value}` +
    ` 超5min兜底=${lockStaleByHardLimit.value}）`,
  );
});
// ★ 2026-10-27（用户实报「pageAgent 停止了，页面打开着，最小化还弹『浏览器任务运行中』」）：
//   主进程的最小化提示按「10 分钟内有过动作」判定 ⇒ pageAgent 收工后仍按"有任务在跑"弹窗。
//   面板已按 45s 空闲判定收工（与输入锁同源），这里显式告知主进程清掉"最近有动作"的记账；
//   真有动作在途时主进程用 tabActionBusy 兜住，不会误清。
watch(browserIdleNow, (idle) => {
  if (!idle || !isPreviewScope || !chatStore.lastBrowserToolAt) return;
  try { (window as any).electronAPI?.browserView?.agentIdle?.(); } catch { /* 纯提示清理 */ }
});
onUnmounted(() => {
  if (nowTickTimer) { clearTimeout(nowTickTimer); nowTickTimer = null; }
  clearLoadingWatchdog();
  // 接管留痕只在暂停期间有效：面板卸载时撤掉页面内监听（不上报）
  void endTakeoverRecording(false);
  // 每日分析调度器一并收口（此前无清理 → 组件卸载后 30 分钟一跳仍在跑）
  if (dailyAnalysisTimer) { dailyAnalysisTimer(); dailyAnalysisTimer = null; }
  // ★ 2026-10-23：卸载时必须把编号层收掉。卸载后本组件不再有任何 watcher/事件，
  //   主进程的 highlightEnabled 会一直为真 —— 之后每次导航/新开页都把橙框重画回来，
  //   用户看到的就是「任务早停了，中间层还在」。
  if (highlightOn.value) void applyHighlight(false, true);
});
const browserLiveFresh = computed(() =>
  pausedNow.value
  || (nowTick.value - (chatStore.lastBrowserToolAt || 0) < chatStore.BROWSER_LIVE_GRACE_MS),
);
// 实况条 / 虚拟鼠标：与锁定同源（断流后仍显示"接管中"，而不是整条消失）。
// ★ 有 browserSteps 时照常展示步骤进度；没有（断流/重放中）也保留"执行中"形态。
const liveControlVisible = computed(() =>
  isPreviewScope && convTaskRunning.value && browserLiveFresh.value
  && (chatStore.browserTaskActive || chatStore.browserSteps.length > 0),
);
// Agent 接管形态的步骤进度/清单：取当前会话已登记的 task_plan（无计划 → 只显示「执行中」，不硬造步骤）
const planStepsNow = computed(() => (isPreviewScope ? chatStore.browserPlanSteps : []));
// ★ 2026-10-24 接入 AgentScope 客户端的「活动标签」：状态条说人话（「正在点击「发布」」），
//   而不是永远「执行中」。数据源就是既有 browserSteps（此前只记账、无 UI 渲染）；
//   tool:start 事件带 args，标签在入栈时算好（见 stores/chat.ts + browser-step-label.ts）。
const lastActionLabel = computed(() => {
  const steps = chatStore.browserSteps;
  for (let i = steps.length - 1; i >= 0; i--) {
    const label = steps[i].label;
    if (label) return label;
  }
  return '';
});
// 状态点相位（接入参考客户端 AgentStatusBar 的语义配色）：
//   思考蓝 = 还没动作 / 刚思考完；执行紫 = 有一步在等回执；重试黄 = 上一步超时未回执；暂停灰。
const activityPhase = computed(() => {
  if (pausedNow.value) return 'paused';
  const s = chatStore.browserSteps[chatStore.browserSteps.length - 1];
  if (s && /⏱|超时/.test(s.result)) return 'retrying';
  if (s && s.result === '执行中...') return 'executing';
  return 'thinking';
});
const planTotal = computed(() => planStepsNow.value.length);
const planDone = computed(() => planStepsNow.value.filter(s => s.status === 'done').length);
const planFailed = computed(() => planStepsNow.value.some(s => s.status === 'failed'));
const planPercent = computed(() => (planTotal.value ? Math.round((planDone.value / planTotal.value) * 100) : 0));
/** 当前进行到第几步：优先取 running 中的步骤，否则落到已完成数 +1（全部完成时钳到总数） */
const currentStepNo = computed(() => {
  const steps = planStepsNow.value;
  if (!steps.length) return 0;
  const runIdx = steps.findIndex(s => s.status === 'running');
  if (runIdx >= 0) return runIdx + 1;
  return Math.min(planDone.value + 1, steps.length);
});
// Agent 虚拟鼠标：只认当前激活 tab 的坐标（多 tab 隔离），预览空间 + 浏览器实况期才显示。
// ★ 判据与 liveControlVisible 同源（browserTaskActive）—— 断流后 steps 为空时，
//   后续工具动作仍会通过主进程广播坐标，若这里依赖 steps 就会"看不见光标"。
// ★★ 2026-10-27 用户实报「pageAgent 停止了鼠标还在」：光标没有活性判据，pageAgent 收工后
//   只要主任务还在等模型/跑别的工具就常驻。补 `!browserIdleNow`（45s 没动作 = 已收工），
//   与输入锁/编号层同源 —— 收工后光标随锁一起收回。
const agentCursorVisible = computed(() =>
  isPreviewScope && convTaskRunning.value && !browserIdleNow.value && !lockStaleByHardLimit.value
  && (chatStore.browserTaskActive || chatStore.browserSteps.length > 0),
);
const agentCursor = getAgentCursorOption();
const cursorPos = computed(() => {
  const c = chatStore.agentCursor;
  if (!c) return null;
  if (c.tabId && c.tabId !== activeTabId.value) return null;
  return c;
});
// 常驻光标：任务进行中默认停在视口中部（"AI 工作中"），有真实坐标就移到目标上并停住。
const cursorShown = computed(() => {
  if (!agentCursorVisible.value || !activeTabId.value) return null;
  if (cursorPos.value) return cursorPos.value;
  return { tabId: activeTabId.value, x: -1, y: -1, label: 'AI 工作中', kind: '', at: 0 };
});
function cursorStyle(c: { x: number; y: number }) {
  return c.x < 0 ? { left: '50%', top: '50%' } : { left: c.x + 'px', top: c.y + 'px' };
}
const isConvStreamingNow = computed(() => isPreviewScope && chatStore.streaming);
const pausedNow = computed(() => isPreviewScope && chatStore.browserPaused);
function toggleExpanded() {
  if (browserExpanded.value) {
    // 手动收起 = 本次浏览器任务内不再自动放大（仅 preview 有 agent 联动语义）
    browserExpanded.value = false;
    if (isPreviewScope) chatStore.browserUserDismissed = true;
  } else {
    browserExpanded.value = true;
    if (isPreviewScope) chatStore.browserUserDismissed = false;
  }
}

// ── 沉浸浏览（2026-12-12，用户反馈 /browser 页「应用顶栏 + 浏览器工具栏」双重菜单太重）──
// 只隐藏应用标题栏（复用 yz-browser-fs 同款全局规则），保留浏览器工具栏/标签栏常显；
// 不进 OS 全屏、不自动滑出 chrome —— 比 ⛶ 更轻，适合边看页面边挂机。仅独立页（非 preview）生效。
// ★ 默认关闭（2026-12-12 用户实报「顶栏别一进来就没了，要有按钮控制」）：进入 /browser 保留应用顶栏，
//   点工具栏「沉浸」按钮才隐藏；隐藏后工具栏自带「最小化/最大化/关闭」接管控窗，再点按钮即还原。
//   选择写 localStorage 记忆——开过一次保持开，关过一次保持关。
const IMMERSIVE_LS_KEY = 'yz:browser:immersive';
const browserImmersive = ref(false);
function applyImmersive(v: boolean) {
  try { document.documentElement.classList.toggle('yz-browser-immersive', v); } catch { /* ignore */ }
  // 隐藏标题栏 → 浏览器占位变高：BrowserView 原生层 bounds 需重算（webview 走 CSS 自动回流）
  nextTick(() => { if (isElectron && !isWebviewEngine.value) syncBrowserViewBounds(true); });
}
function toggleImmersive() {
  browserImmersive.value = !browserImmersive.value;
  applyImmersive(browserImmersive.value);
  // 只有独立游戏窗允许隐藏应用顶栏；普通 /browser 页始终保留全局导航。
  const key = IMMERSIVE_LS_KEY + ':game';
  try { localStorage.setItem(key, browserImmersive.value ? '1' : '0'); } catch { /* ignore */ }
}
// 沉浸态常驻窗口控制：应用顶栏 display:none 后，工具栏右缘直接控窗（替代旧悬停浮层）
function winctlMinimize() { try { (window as any).electronAPI?.minimize?.(); } catch { /* ignore */ } }
function winctlMaximize() { try { (window as any).electronAPI?.maximize?.(); } catch { /* ignore */ } }
function winctlClose() { try { (window as any).electronAPI?.close?.(); } catch { /* ignore */ } }
// 独立 /browser 页挂载时应用沉浸（无记录=默认开；有记录=尊重用户选择）；
// 卸载（离开页面）务必摘掉 html class，避免把「隐藏应用顶栏」带到其它页面。preview（聊天内嵌）不参与。
onMounted(() => {
  if (isPreviewScope) return;
  // ★ 只有独立游戏窗允许沉浸隐藏应用顶栏；普通 /browser 页永远保留顶栏。
  //   同时清掉旧版本可能遗留在 /browser 上的沉浸标记，避免一进浏览器就“头没了”。
  try {
    document.documentElement.classList.remove('yz-browser-immersive', 'yz-browser-fs');
    localStorage.removeItem(IMMERSIVE_LS_KEY);
  } catch { /* ignore */ }
  if (browserScope !== 'game') {
    browserImmersive.value = false;
    return;
  }
  const key = IMMERSIVE_LS_KEY + ':game';
  let v = true;
  try { const s = localStorage.getItem(key); if (s === '1') v = true; else if (s === '0') v = false; } catch { /* ignore */ }
  browserImmersive.value = v;
  if (v) applyImmersive(true);
});
onUnmounted(() => {
  try { document.documentElement.classList.remove('yz-browser-immersive', 'yz-browser-fs'); } catch { /* ignore */ }
});

// ── 全屏实况只留画面（2026-11-22）──
// 展开态把浏览器 chrome（标签栏/工具条/收藏栏）滑出屏幕外，只剩页面画面；
// ① 鼠标碰到窗口顶缘（fs-hover-strip）或悬停 chrome 上 → 滑入（Chrome 全屏同款）；
// ② 展开时窗口一并置为 OS 全屏（隐藏任务栏），收起还原 —— guest 持有键盘焦点时
//    Esc 由主进程转发（onHostEsc），页面自身全屏由 onHtmlFullscreen 联动进出；
// ③ html 根挂 yz-browser-fs 类：非预览 scope（游戏窗//browser 页）shell 仍留在常规流里
//    （不覆盖底部游戏执行条），靠全局规则隐藏应用标题栏让页面再抬一格。
const fsChromeRevealed = ref(false);
let fsChromeHideTimer: ReturnType<typeof setTimeout> | null = null;
let htmlFsAuto = false; // 本轮展开是页面 HTML 全屏自动带入的（退出时随之收起、不算用户手动展开）
function fsChromeShow() {
  if (!browserExpanded.value) return;
  if (fsChromeHideTimer) { clearTimeout(fsChromeHideTimer); fsChromeHideTimer = null; }
  fsChromeRevealed.value = true;
}
function fsChromeScheduleHide() {
  if (!browserExpanded.value) return;
  if (fsChromeHideTimer) clearTimeout(fsChromeHideTimer);
  // 小延迟：从顶缘热区移入 chrome 的间隙（两个 mouseleave/enter 之间）不至于闪隐
  fsChromeHideTimer = setTimeout(() => { fsChromeHideTimer = null; fsChromeRevealed.value = false; }, 150);
}
/** 页面 HTML 全屏联动：BrowserView 广播与 webview DOM 事件共用这一份（唯一实现） */
function onGuestHtmlFullscreen(on: boolean) {
  if (on) {
    if (!browserExpanded.value) {
      htmlFsAuto = true;
      browserExpanded.value = true;
    }
  } else if (htmlFsAuto) {
    htmlFsAuto = false;
    browserExpanded.value = false;
    if (isPreviewScope) chatStore.browserUserDismissed = false; // 页面自动带入的收起不算"用户手动收起"
  }
}
watch(browserExpanded, (v) => {
  if (fsChromeHideTimer) { clearTimeout(fsChromeHideTimer); fsChromeHideTimer = null; }
  fsChromeRevealed.value = false;
  // 仅独立游戏窗的全屏态允许隐藏应用顶栏；普通 /browser 页不能把全局导航盖掉。
  const hideAppTitlebar = browserScope === 'game' && !!v;
  try { document.documentElement.classList.toggle('yz-browser-fs', hideAppTitlebar); } catch { /* ignore */ }
  if (!isElectron || browserScope !== 'game') return;
  try { (window as any).electronAPI?.setFullScreen?.(!!v); } catch { /* ignore */ }
});
// 唤出/收起 chrome → 视口矩形要让位/复原：BrowserView bounds 必须强同步一次
// （BrowserView 是原生图层，DOM chrome 只在 bounds 让位后才可见、可点）
watch(fsChromeRevealed, () => {
  if (!isElectron || isWebviewEngine.value) return;
  syncBrowserViewBounds(true);
});
// Esc 收起全屏（展开态才拦截，避免影响页面内 Esc 语义）
function onShellKeydown(e: KeyboardEvent) {
  // Esc 优先级：查找条 > 自绘浮层（右键菜单/划词条）> 收起全屏（Chrome 同序）
  if (e.key === 'Escape' && findOpen.value) { e.stopPropagation(); closeFind(); return; }
  if (e.key === 'Escape' && (pageCtx.value.visible || selBar.value.visible || tabCtx.value.visible)) {
    e.stopPropagation(); dismissBrowserPopups(); return;
  }
  if (e.key === 'Escape' && browserExpanded.value) {
    e.stopPropagation();
    browserExpanded.value = false;
    chatStore.browserUserDismissed = true;
    return;
  }
  // 缩放快捷键（对齐 Chrome）：Ctrl/⌘ + (=|+) / - / 0。
  // 注意：焦点在地址栏/输入框时也允许，因为这是浏览器级命令、非文本编辑。
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomIn(); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomOut(); return; }
    if (e.key === '0') { e.preventDefault(); resetZoom(); return; }
  }
  // 其余浏览器级快捷键：与 guest 侧同一执行器（见 applyBrowserCommand），
  // 保证「焦点在网页里」和「焦点在工具栏/地址栏」两条路行为完全一致。
  const cmd = mapHostShortcut(e);
  if (cmd) { e.preventDefault(); e.stopPropagation(); void applyBrowserCommand(cmd); }
}



// ── 用户接管留痕（2026-10-24，接入 AgentScope 客户端的 takeover recorder）──
// 暂停 = 用户接管页面。暂停期间在页面内记录**用户真实改动**（主进程按 isTrusted 过滤，
// agent 自己派发的合成事件不算），恢复时先把改动作为一条观察注入任务、再放行下一轮 ——
// 否则 agent 会把用户刚手填的值再覆盖一遍。
// 任务收尾会顺带清 paused 标记，那条路径只清监听、不上报（不是"恢复执行"）。
let takeoverRecording = false;
async function beginTakeoverRecording() {
  const api = (window as any).electronAPI?.browserView;
  const tid = activeTabId.value;
  if (!api || !tid || takeoverRecording) return;
  try {
    const r: any = await api.action(tid, 'takeover', { on: true });
    takeoverRecording = !(r && r.error);
  } catch {
    takeoverRecording = false;
  }
}
async function endTakeoverRecording(report: boolean) {
  if (!takeoverRecording) return;
  takeoverRecording = false;
  const api = (window as any).electronAPI?.browserView;
  const tid = activeTabId.value;
  if (!api || !tid) return;
  let snap: any = null;
  try { snap = await api.action(tid, 'takeover', { on: false }); } catch { return; }
  if (!report || !snap || snap.error) return;
  const note = formatTakeoverNote({
    interacted: !!snap.interacted,
    fields: Array.isArray(snap.fields) ? snap.fields : [],
    omitted: Number(snap.omitted) || 0,
  });
  if (!note) return;
  const convId = chatStore.currentConvId;
  if (!convId) return;
  const ok = await chatStore.injectTaskNote(convId, note);
  if (ok) ElMessage.info('已把你接管期间的改动告知 AI');
}
function onResumeTask() {
  void (async () => {
    await endTakeoverRecording(true);   // 先注入用户改动，再让 agent 继续
    void chatStore.resumeTask();
  })();
}

function onPauseTask() {
  void chatStore.pauseTask();
}

function onStopTask() {
  void (async () => {
    await endTakeoverRecording(true);
    chatStore.stop();
  })();
}

// ── 人工浏览形态：「🤖 交给 AI」移交按钮 ──
// 按现有能力落地：复用 addQuotedUrl 把当前页 URL 引用到关联会话输入框（preview 空间即当前会话），
// 由用户在对话里补一句指令发送即可启动 Agent 驱动 —— 不硬造自动移交/自动下发链路。
function handPageToAgent() {
  const u = currentUrl.value;
  if (!u) { ElMessage.warning('请先打开一个网页，再交给 AI'); return; }
  addQuotedUrl(u);
  ElMessage.info('已引用到任务：在对话里补充指令并发送，AI 将接管浏览该页面');
}
// 动态 defineStore 的返回类型与静态 Store 不严格匹配（storeToRefs 要 StoreGeneric）；
// 运行时 storeToRefs 实际能正确取出 ref，这里用 `as any` 跳过编译期类型检查。
const {
  tabs,
  activeTabId,
  urlInput,
  history,
  histIndex,
  pageZoom,
  electronCanBack,
  electronCanForward,
  loading,
  browserPartition,
} = storeToRefs(browserStore as any) as unknown as {
  tabs: Ref<BrowserTab[]>;
  activeTabId: Ref<string>;
  urlInput: Ref<string>;
  history: Ref<string[]>;
  histIndex: Ref<number>;
  pageZoom: Ref<number>;
  electronCanBack: Ref<boolean>;
  electronCanForward: Ref<boolean>;
  loading: Ref<boolean>;
  browserPartition: Ref<string>;
};
const activeTab = computed(() => tabs.value.find((t: BrowserTab) => t.id === activeTabId.value));

// ★ 2026-10-24 用户实报「任务我都停止了浏览器还在转圈」：加载遮罩的总闸。
//   webview 引擎的导航只靠 guest 的 did-start/did-stop-loading 收尾（navigate() 在 webview
//   分支提前 return，连旧引擎那条 15s 超时都没有）。guest 换页/被回收、页面长连接不结束、
//   或加载事件落在非激活 tab 上时，loading 会一直为真 —— 转圈盖住页面，用户以为任务没停。
//   ⇒ loading 置真即起表，到点仍未收尾就强制收尾（并留一条日志，便于事后定位是哪次导航）。
const LOADING_WATCHDOG_MS = 20000;
let loadingWatchdog: ReturnType<typeof setTimeout> | null = null;
function clearLoadingWatchdog() {
  if (loadingWatchdog) { clearTimeout(loadingWatchdog); loadingWatchdog = null; }
}
function forceFinishLoading(reason: string, showLoadError = false) {
  if (!loading.value) return;
  console.warn(`[BrowserPanel] 强制结束加载态：${reason}`);
  loading.value = false;
  if (activeTab.value) activeTab.value.loading = false;
  if (showLoadError && activeTab.value && !activeTab.value.loadError) {
    setBrowserLoadError(activeTabId.value, {
      kind: 'timeout',
      url: activeTab.value.url || activeTab.value.srcUrl || currentUrl.value,
    });
  }
}
watch(loading, (on) => {
  clearLoadingWatchdog();
  if (!on) return;
  loadingWatchdog = setTimeout(() => {
    loadingWatchdog = null;
    forceFinishLoading(`${LOADING_WATCHDOG_MS / 1000}s 内未收到 did-stop-loading`, true);
  }, LOADING_WATCHDOG_MS);
});

function clearBrowserLoadError(tabId = activeTabId.value) {
  const tab = tabs.value.find(t => t.id === tabId);
  if (tab) tab.loadError = null;
}

function setBrowserLoadError(tabId: string, error: BrowserLoadError) {
  const tab = tabs.value.find(t => t.id === tabId);
  if (!tab) return;
  tab.loadError = {
    ...error,
    url: error.url || tab.url || tab.srcUrl || '',
    offline: error.offline ?? (typeof navigator !== 'undefined' && !navigator.onLine),
  };
  tab.loading = false;
  if (tabId === activeTabId.value) loading.value = false;
}

function loadErrorTitle(error: BrowserLoadError): string {
  if (error.kind === 'timeout') return '页面加载超时';
  if (error.kind === 'crash') return '页面已停止运行';
  if (error.offline || error.code === -106) return '当前没有网络连接';
  if (error.code === -105) return '找不到这个网站';
  if (error.code === -102) return '网站拒绝了连接';
  return '网页打不开';
}

function loadErrorDetail(error: BrowserLoadError): string {
  if (error.kind === 'timeout') return '等待页面响应的时间过长，请检查网络状态后重试。';
  if (error.kind === 'crash') return '页面进程异常退出，重新加载通常可以恢复。';
  if (error.offline || error.code === -106) return '请检查 Wi-Fi 或移动网络连接，恢复联网后再试。';
  if (error.code === -105) return '无法解析网站地址，请检查网址是否正确，或换一个可用的网络。';
  if (error.code === -102) return '目标网站暂时无法访问，可能正在维护或拒绝了当前请求。';
  return '页面没有成功加载，请检查网络连接后重试。';
}

function loadErrorTechnical(error: BrowserLoadError): string {
  const description = String(error.description || '').trim();
  if (description && error.code) return `${description} (${error.code})`;
  if (description) return description;
  return error.code ? `错误代码 ${error.code}` : '';
}

// 常驻元素编号高亮（2026-10-20）：面板开关 → 主进程 browserView:action 'highlight' 注入覆盖层。
const highlightOn = ref(false);
// ★ 2026-10-21：编号层改为「agent 操作时自动开启」。用户手动关过一次后，本次挂载内不再自动开。
const highlightUserOff = ref(false);
// 本次开启是否由"agent 开始操作"自动触发 —— 任务结束时只自动关掉这种，不动用户手动开的。
const highlightAuto = ref(false);
// ★ 2026-10-24：蒙版/编号框的**唯一判据** —— 参考 AgentScope 客户端的设计
//   （apps/desktop/src/agent-bundle/page-agent-entry.ts + page-agent-mask-gate.ts）：
//   遮罩归 execute() 生命周期所有：开始即挂、暂停/结束必摘、finally 里复位状态；
//   页面加载只负责"重画"，不负责"决定要不要画"。
//   我们此前的判据散在多个 watcher（各自带半套条件），任务收尾清 paused 标记时被
//   "恢复执行"分支把编号层画回来、再没人关 —— 用户实报的残留就是这么来的。
// ★ 2026-10-27（用户实报「pageAgent 停止了鼠标还在」）：判据补上 `!browserIdleNow` ——
//   此前只看"任务在跑 + 本会话跑过浏览器工具"，pageAgent 收工后主任务继续等模型/跑脚本时
//   它仍为真 ⇒ 编号层被切 tab 补画回来、光标常驻。输入锁/接管条早就按 45s 空闲判活，
//   这里与它们同源（同一 `lastBrowserToolAt` + `BROWSER_LIVE_GRACE_MS`）。
const agentOperating = computed(() =>
  isPreviewScope && !chatStore.browserPaused && chatStore.browserTaskActive
  && convTaskRunning.value && !browserIdleNow.value,
);
async function applyHighlight(on: boolean, silent = false, persist = false) {
  if (!on) {
    // 关：先让主进程按自己的 tab 表全量清（含不在本面板 tabs 里的页/已隐藏页）。
    // ★ 2026-10-23：此前只遍历本地 tabs 逐个发 off —— 面板状态一漂移就漏关，
    //   而主进程的 highlightEnabled 仍为真，之后每次导航/新开页都把编号框重画回来。
    highlightOn.value = false;
    const api = (window as any).electronAPI?.browserView;
    if (typeof api?.highlightOffAll === 'function') {
      try { await api.highlightOffAll(); return; } catch { /* 落回逐 tab 兜底 */ }
    }
    for (const t of tabs.value) {
      try { api?.action(t.id, 'highlight', { on: false }); } catch { /* ignore */ }
    }
    return;
  }
  if (!activeTabId.value) { if (!silent) ElMessage.warning('请先打开一个网页'); return; }
  try {
    // ★ 2026-10-26：persist 只在「用户手动开」时为真。自动开必须让主进程能按
    //   「最近 4s 内确有 agent 动作」判定，否则任务去做别的事时橙框会一直糊在页面上。
    const r: any = await (window as any).electronAPI.browserView.action(activeTabId.value, 'highlight', { on, persist });
    if (r && r.error) { if (!silent) ElMessage.warning(r.error); highlightOn.value = false; return; }
    highlightOn.value = !!(r && r.highlight);
  } catch (e: any) {
    highlightOn.value = false;
    if (!silent) ElMessage.warning('高亮切换失败：' + (e?.message || e));
  }
}
async function toggleHighlight() {
  // 当前开着 = 用户要关：记住这个意图，之后不再自动开启
  highlightUserOff.value = highlightOn.value;
  highlightAuto.value = false;   // 手动操作后不再视为"自动开"，避免任务结束时被自动关掉
  // 手动开 → 收尾不自动关；手动关 → 收尾照常清（本就是要它消失）
  chatStore.browserHighlightManual = !highlightOn.value;
  // 手动开 = 明确要看编号 ⇒ persist（主进程不做 4s 空闲收起）；手动关时该值无意义
  await applyHighlight(!highlightOn.value, false, !highlightOn.value);
}
// 切 tab / 面板挂载时：若开着高亮，或 agent 正在操作（且用户没手动关过），给激活页补一层（幂等）。
watch(activeTabId, (tid) => {
  if (!tid) return;
  if (!highlightOn.value && (highlightUserOff.value || !agentOperating.value)) return;
  // ★ 2026-10-23：这条「挂载/切 tab 补一层」同样属于**自动开**。此前不置 highlightAuto，
  //   于是任务结束时 watcher 因 highlightAuto=false 而不关 —— 编号框永远留在页面上
  //   （面板中途重挂一次就必现，用户反复实报「任务停了中间层还在」）。
  if (!highlightOn.value) highlightAuto.value = true;
  void applyHighlight(true, true);
}, { immediate: true });
// agent 开始操作 → 自动开编号层；任务结束 → 自动关（用户自己操作时不该满屏编号框）。
watch(() => chatStore.browserTaskActive, (active) => {
  if (active && !highlightOn.value && !highlightUserOff.value && activeTabId.value) {
    highlightAuto.value = true;
    void applyHighlight(true, true);
  } else if (!active && highlightOn.value && (highlightAuto.value || !chatStore.browserHighlightManual)) {
    // ★ 2026-10-24：补上"状态漂移"分支 —— 层明明开着（highlightOn）但 highlightAuto 已被
    //   别的路径清掉时，旧判据不放行 ⇒ 编号框永驻。只要不是用户手动开的，agent 停手就收起。
    highlightAuto.value = false;
    void applyHighlight(false, true);
  }
});
// 任务收尾：agent 这次导航若还悬着，别让转圈盖住用户接下来要自己操作的页面
//（页面真在加载会继续，下次导航会重新亮；这里只收 UI，不动 webview）。
watch(convTaskRunning, (running) => {
  if (!running) forceFinishLoading('任务已结束');
});

// ★ 2026-10-23 用户实报「暂停的时候这些也都要隐藏啊」「用户能操作的时候就要隐藏」：
//   暂停 = 用户接管页面，编号框是给 agent 定位用的，挡在用户面前只会误触/看不清。
//   暂停时一律收起；恢复执行后按原状态（手动开 / 自动开）补回来。
const highlightPausedRestore = ref(false);
watch(() => chatStore.browserPaused, (paused) => {
  if (paused) {
    // 蒙版/编号框都是「agent 在操作」的标识：用户一接管（暂停）就一起收掉，
    // 不能等页面事件来收（事件可能永远不到）。
    forceFinishLoading('用户暂停接管');
    void beginTakeoverRecording();
    if (highlightOn.value) {
      highlightPausedRestore.value = true;
      void applyHighlight(false, true);
    }
    return;
  }
  // 兜底：非"点恢复"路径（任务收尾顺带清 paused）只清监听、不上报
  void endTakeoverRecording(false);
  if (!highlightPausedRestore.value) return;
  highlightPausedRestore.value = false;
  // ★★★ 2026-10-24 根因修复（用户实报「任务我都停止了浏览器还在转圈/还是满屏编号」）：
  //   任务收尾的 onTaskFinished 会**顺带清 pausedConvIds**，于是这里也会收到 paused→false。
  //   此前把它当成"恢复执行"，又把编号层补了回来 —— 而那时 browserTaskActive 已被清、
  //   之后没有任何 watcher 会再关它（主进程空闲收起也只在有动作时重排），编号框就永驻页面。
  //   ⇒ 只有任务确实还在跑、agent 确实还在操作时才恢复。
  if (!agentOperating.value) return;
  if (highlightUserOff.value || !activeTabId.value) return;
  if (!chatStore.browserHighlightManual) highlightAuto.value = true;
  void applyHighlight(true, true);
});

// 路由 query（支持从对话页跳转并传初始 URL）
const route = useRoute();

// 聊天区弹窗开关（useChat 单例）：任一打开时隐藏原生 BrowserView，避免弹窗被其遮挡
const {
  showMount, showSkills, platformConfigDialogVisible, snapshotDialog,
  showAgentEdit, showWorkspaceDir, showSpaceEdit,
  addQuotedUrl,
  send: sendChatMessage,
} = useChat();

// ============================================================
// 页面批注（P0，2026-10-28）
//
// 交互契约见 docs/浏览器批注方案-2026-10-28.md：
//   工具栏「批注」→ 页面内点选/框选 + 写评论 → 底部队列 → 发送到对话。
// 注入层在主进程（main.cjs 的 yzAnnotationBootstrap），这里只管开关、队列与发送。
//
// ★ 三方互斥：批注模式 / agent 占用浏览器 / agent 编号框。
//   前两者靠按钮 disabled + 主进程 annotation_begin 的 agent_busy 拒绝，
//   批注与编号框在主进程侧互斥（begin 会先撤编号层）。
// ============================================================
const annotation = useBrowserAnnotation(browserScope, (text) => ElMessage.info(text));
const annotationActive = annotation.active;
const annotationMode = annotation.mode;
const allAnnotations = annotation.annotations;
const annotationPanelOpen = ref(false);
const annotationPanelAll = ref(false);
const currentAnnotations = computed(() => annotationsForPage(
  annotation.annotations.value,
  activeTabId.value,
  currentUrl.value,
));
const panelAnnotations = computed(() => annotationPanelAll.value
  ? [...allAnnotations.value].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
  : currentAnnotations.value);
const draftAnnotations = computed(() => currentAnnotations.value.filter(
  (item) => (item.status || 'draft') === 'draft',
));
const annotationCount = computed(() => draftAnnotations.value.length);
/** agent 正在驱动页面（实况锁定 / 编号层自动开启的同一判据）时不许开批注 */
const annotationBlocked = computed(() => inputLocked.value || agentOperating.value);

async function toggleAnnotation() {
  if (annotationBlocked.value) {
    ElMessage.warning('agent 正在操作浏览器，等它做完再批注');
    return;
  }
  const tabId = activeTabId.value;
  if (!tabId) {
    ElMessage.warning('请先打开一个网页');
    return;
  }
  if (annotationActive.value) {
    await annotation.stop();
    // 退出时只有真有批注才展开列表；样式模式弹侧拉会挤占页面（2026-12-16 用户实报）
    if (currentAnnotations.value.length && annotationMode.value !== 'style') annotationPanelOpen.value = true;
    return;
  }
  // 和编号层互斥：两套全屏覆盖层叠在一起会变成两套编号
  if (highlightOn.value) await applyHighlight(false, true);
  const r = await annotation.start(tabId, currentUrl.value, annotationMode.value);
  // 开启只留底部细条 + 页内提示，不自动弹宿主侧拉（2026-12-16 用户实报「页面不够用」）；
  // 列表按需点「管理」才展开
  if (!r.ok) ElMessage.warning(r.error || '批注模式开启失败');
}

function clearAnnotations() {
  if (!activeTabId.value || !draftAnnotations.value.length) return;
  for (const item of draftAnnotations.value) annotation.remove(item.id);
}

function clearPageAnnotations() {
  annotation.clear(activeTabId.value, currentUrl.value);
}

function updateAnnotation(item: any, comment: string) {
  annotation.update(item.id, { comment });
}

function resolveAnnotation(item: any) {
  annotation.markStatus([item.id], 'resolved');
  void annotation.hideMarker(item.id);
}

async function focusAnnotation(item: any) {
  const itemTabId = String(item.tabId || activeTabId.value);
  if (!itemTabId) return;
  if (itemTabId !== activeTabId.value && tabs.value.some((tab) => tab.id === itemTabId)) {
    await switchTab(itemTabId);
    await nextTick();
  }
  if (!annotationActive.value) {
    const r = await annotation.start(itemTabId, item.pageUrl || currentUrl.value, annotationMode.value);
    if (!r.ok) { ElMessage.warning(r.error || '定位失败'); return; }
  }
  const r = await annotation.focus(itemTabId, item);
  if (!r.ok) ElMessage.warning(r.error || '当前页面已找不到这条批注');
}

async function setAnnotationMode(nextMode: 'element' | 'text' | 'style') {
  await annotation.setMode(nextMode);
  // 切到样式微调时收起侧拉，视口留给页面内的样式面板
  annotationPanelOpen.value = nextMode !== 'style';
}

// dev 右栏头部 / 办公右栏 tab 条的「样式微调」一级按钮（2026-12-15）：
// 面板托管在 App 根层、宿主组件够不到这里的函数 → 走 store 信号：递增即直开样式批注
watch(() => (browserStore as any).styleTweakRequest, (nv, ov) => {
  if (typeof nv === 'number' && typeof ov === 'number' && nv > ov && activeTabId.value) {
    void startAnnotationMode('style');
  }
});

/** 指定模式开启批注（⋮ 菜单样式项 / store 信号用）；同模式再触发 = 退出 */
async function startAnnotationMode(mode: 'element' | 'text' | 'style') {
  if (annotationBlocked.value) {
    ElMessage.warning('agent 正在操作浏览器，等它做完再批注');
    return;
  }
  if (!activeTabId.value) {
    ElMessage.warning('请先打开一个网页');
    return;
  }
  if (annotationActive.value && annotationMode.value === mode) {
    await toggleAnnotation(); // 走 stop 分支
    return;
  }
  if (annotationActive.value) {
    await setAnnotationMode(mode);
    return;
  }
  annotationMode.value = mode; // toggleAnnotation.start 用 annotationMode.value
  await toggleAnnotation();
}

async function prepareAnnotationBlock(items: any[]): Promise<string> {
  const viewport = viewportRef.value
    ? { width: viewportRef.value.clientWidth, height: viewportRef.value.clientHeight }
    : undefined;
  const perItem: Record<string, string> = {};
  const prepared = items.map((item) => ({ ...item }));
  for (const item of prepared.slice(0, 5)) {
    if (item.type === 'region' || item.rect?.w > 0) {
      const shot = await captureAnnotationScreenshot(activeTabId.value, item.rect, viewport);
      if (shot.path) {
        item.screenshotPath = shot.path;
        perItem[item.id] = shot.path;
      }
    }
  }
  const full = await captureAnnotationScreenshot(activeTabId.value);
  return formatAnnotationBlock(prepared, { fullPage: full.path, perItem });
}

// 发送：把批注交给聊天链路（useChat.sendInner 会拼成消息块 + 自动带截图）。
// ★ 不在这里拼消息 —— 拼装与截图在 useChat 里，两处各写一份必然漂移。
async function sendAnnotations() {
  if (!annotationCount.value) return;
  // 先关批注模式：stop() 会把未 drain 的残留合并进队列，之后读到的才是完整的
  if (annotationActive.value) await annotation.stop();
  const items = [...draftAnnotations.value];
  const tabId = activeTabId.value || '';
  // ★ /browser 独立页用的是 page scope，而发消息的 useChat 只认 preview 那份队列 ——
  //   不交接到一次性槽里，点「发送到对话」会静默什么都不发（实测踩到过）。
  if (!isPreviewScope) {
    stashAnnotations({ items, tabId });
    annotation.markStatus(items.map((item) => item.id), 'sent');
  }
  await sendChatMessage();
}

async function sendAnnotationsToPageChat() {
  if (!annotationCount.value || !activeTabId.value || !activeTab.value) return;
  const items = [...draftAnnotations.value];
  const question = await prepareAnnotationBlock(items);
  if (!question) return;
  setPageChatOpen(true);
  const r = await pageChat.send({
    tabId: activeTabId.value,
    tab: { url: currentUrl.value, title: activeTab.value.title || '' },
    question,
    displayText: `请结合这 ${items.length} 条页面批注处理当前页面。`,
    convId: pageChatConvId.value,
    agentId: pageChatAgentId.value,
    tabCount: tabs.value.length,
  });
  if (r.ok) annotation.markStatus(items.map((item) => item.id), 'sent');
  else if (r.msg) ElMessage.warning(r.msg);
}

// 切 tab 就收掉批注层：注入层只存在于它被注入的那一页，
// 跟着切页会让光标停在旧页、用户以为自己还在批注。
watch(activeTabId, () => {
  if (annotationActive.value) void annotation.stop();
  annotationPanelOpen.value = false;
  annotationPanelAll.value = false;
});



interface ExtensionAction {
  key: string;
  extensionId: string;
  name: string;
  title: string;
  badgeText: string;
  badgeColor: string;
  iconDataUrl: string;
  hasPopup: boolean;
  enabled: boolean;
}
interface Pin { name: string; url: string; host?: string; }

const SEARCH_ENGINES: Record<string, { name: string; url: (q: string) => string }> = {
  baidu: { name: '百度', url: (q) => 'https://www.baidu.com/s?wd=' + encodeURIComponent(q) },
  bing: { name: '必应', url: (q) => 'https://www.bing.com/search?q=' + encodeURIComponent(q) },
  google: { name: 'Google', url: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q) },
};
const DEFAULT_PINNED: Pin[] = [
  { name: '百度', url: 'https://www.baidu.com' },
  { name: '淘宝', url: 'https://www.taobao.com' },
  { name: '知乎', url: 'https://www.zhihu.com' },
  { name: 'GitHub', url: 'https://github.com' },
  { name: 'Bilibili', url: 'https://www.bilibili.com' },
  { name: '稀土掘金', url: 'https://juejin.cn' },
  { name: '微博', url: 'https://weibo.com' },
  { name: '网易', url: 'https://www.163.com' },
];

const homeInput = ref('');
const urlFocused = ref(false);

// ── 远程浏览器状态 ──
const viewportRef = ref<HTMLDivElement>();
const browserViewPlaceholder = ref<HTMLDivElement>();
const iframeKey = ref(0);

/** 向同源 iframe 内部文档注入 zoom（模拟浏览器 Ctrl+/- 缩放） */
function injectIframeZoom(zoom: number) {
  const iframe = document.querySelector('.page-frame') as HTMLIFrameElement | null;
  if (!iframe?.contentDocument) return;
  try {
    const doc = iframe.contentDocument;
    doc.documentElement.style.zoom = String(zoom);
  } catch { /* 跨域时静默跳过 */ }
}

function applyZoom() {
  if (isElectron) {
    const bv = (window as any).electronAPI?.browserView;
    // Electron 桌面端：原生 BrowserView 支持 setZoomFactor
    if (bv?.setZoomFactor) {
      try { bv.setZoomFactor(activeTabId.value, pageZoom.value); } catch { /* ignore */ }
    }
    return;
  }
  // Web 端：向 iframe 内部文档注入 zoom（CSS zoom 对 iframe 元素本身不可靠）
  injectIframeZoom(pageZoom.value);
  refreshCustomScrollbar();
}
function zoomIn() { pageZoom.value = Math.min(3, +(pageZoom.value + 0.1).toFixed(2)); applyZoom(); }
function zoomOut() { pageZoom.value = Math.max(0.3, +(pageZoom.value - 0.1).toFixed(2)); applyZoom(); }
function resetZoom() { pageZoom.value = 1; applyZoom(); }

// ── ZoomBubble（对齐 Chrome）：缩放≠100% 或刚变化时短暂浮窗，2s 自动收；悬停保持；回到 100% 立即隐藏。──
const zoomBubbleVisible = ref(false);
let zbTimer: ReturnType<typeof setTimeout> | null = null;
function holdZoomBubble() { if (zbTimer) { clearTimeout(zbTimer); zbTimer = null; } }
function scheduleZoomBubbleHide() {
  if (zbTimer) clearTimeout(zbTimer);
  zbTimer = setTimeout(() => { zoomBubbleVisible.value = false; zbTimer = null; }, 2000);
}
function showZoomBubble() { holdZoomBubble(); zoomBubbleVisible.value = true; scheduleZoomBubbleHide(); }
watch(pageZoom, (v) => {
  if (Math.round(v * 100) === 100) { holdZoomBubble(); zoomBubbleVisible.value = false; }
  else showZoomBubble();
});

/** 用系统默认浏览器（桌面端）或新标签页（Web 端）打开当前地址，原生预览，非 iframe/弹窗 */
function openExternal() {
  const u = urlInput.value.trim();
  if (!u || !/^https?:\/\//i.test(u)) { ElMessage.warning('请先输入有效网址'); return; }
  const electronShell = (window as any).electronAPI?.shell;
  if (electronShell?.openExternal) { electronShell.openExternal(u); return; }
  window.open(u, '_blank', 'noopener,noreferrer');
}

// ── Electron 桌面端：通知主进程当前主题，由主进程用 insertCSS 美化原生滚动条（BrowserView 是原生图层，无法用 HTML 叠加）──
function applyElectronScrollbarTheme() {
  if (!isElectron) return;
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const api = (window as any).electronAPI?.browserView;
  // 主进程会在页面加载完成时注入滚动条样式；这里只同步主题色
  if (api?.setTheme) api.setTheme(activeTabId.value, dark ? 'dark' : 'light');
}

// ── 多标签页管理函数 ──
/**
 * ★ 弹窗/内嵌意图页面套 iframe 宿主页（2026-10-11）。
 * 根因：抖音创作者后台跳「即梦授权页」这类 URL 带 `is_in_frame=1`（天生为**被嵌入**设计），
 * 应用把 popup 重定向成**顶层**标签页后，页面的嵌入检测/握手失败 → 整页白屏
 * （日志实证：该 tab 反复 dom-ready 却始终白屏；真 Chrome 里它走小弹窗所以正常）。
 * 修法：这类 URL 不直接顶层加载，改为加载一个宿主页，在 100% iframe 里渲染它 —— 还原其预期的
 * 被嵌入环境。地址栏仍显示原始 URL（tab.url 不变，只把 srcUrl 换成宿主页）。
 */
function wrapEmbedIntent(url: string): string {
  if (!url || !/[?&]is_in_frame=1(?:&|$)/.test(url)) return url;
  const safe = url.replace(/"/g, '&quot;');
  const html = '<!doctype html><html><head><meta charset="utf-8">'
    + '<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}'
    + 'iframe{border:0;width:100%;height:100%;display:block}</style></head>'
    + '<body><iframe src="' + safe + '" allow="*"></iframe></body></html>';
  try {
    return 'data:text/html;charset=utf-8;base64,' + btoa(unescape(encodeURIComponent(html)));
  } catch { return url; }   // 编码失败就退回直接打开，不比现状更差
}

/**
 * 挂载时先认领主进程已有的 tab。
 *
 * Agent 首次 navigate 的时序是：主进程 createBrowserTab(tab-1) → 广播 tabCreated →
 * 渲染层展开预览面板 → BrowserPanel 才挂载。面板自己的 store 此时仍为空；若直接
 * newTab() 就会再建一个空白 tab-2 并激活，用户看到的就是“预览窗口停在浏览器首页”。
 * 因此必须先问主进程要当前空间已有的 tab（含目标 URL），有则恢复；只有确实没有才新建。
 */
async function adoptExistingTabsFromMain(): Promise<boolean> {
  if (!isElectron) return false;
  const bv = (window as any).electronAPI?.browserView;
  if (!bv?.listTabs) return false;
  let raw: any;
  try {
    raw = await bv.listTabs(browserScope);
  } catch {
    return false;
  }
  const rows: any[] = Array.isArray(raw) ? raw : (Array.isArray(raw?.tabs) ? raw.tabs : []);
  const mine = rows.filter((r) => {
    const sc = String(r?.scope || 'preview');
    return sc === browserScope || isSamePreviewFamily(sc, browserScope);
  });
  if (!mine.length) return false;

  for (const r of mine) {
    const id = String(r?.tabId || '');
    if (!id) continue;
    const url = String(r?.url || '');
    const existing = tabs.value.find((t) => t.id === id);
    if (existing) {
      if (!existing.url && url) existing.url = url;
      if (!existing.srcUrl && url) existing.srcUrl = wrapEmbedIntent(url);
      if (!existing.title && r?.title) existing.title = String(r.title);
      continue;
    }
    tabs.value.push({
      id,
      url,
      srcUrl: wrapEmbedIntent(url),
      title: String(r?.title || ''),
      loading: !!r?.loading,
      urlInput: url,
      history: url ? [url] : [],
      histIndex: url ? 0 : -1,
      pageZoom: 1,
      canBack: false,
      canForward: false,
      suspended: !!r?.suspended,
    });
  }

  const preferred = mine.find((r) => r?.active)
    || mine.find((r) => String(r?.url || ''))
    || mine[0];
  const preferredId = String(preferred?.tabId || '');
  if (preferredId && tabs.value.some((t) => t.id === preferredId)) {
    if (activeTabId.value !== preferredId) {
      activeTabId.value = '';
      await switchTab(preferredId);
    }
  }
  return tabs.value.length > 0;
}

async function newTab(url?: string) {
  hideTabCtx();
  const api = (window as any).electronAPI;
  let tabId = '';
  if (isElectron && api?.browserView?.createTab) {
    // 主进程记录 tab 归属空间：agent 工具链的 ensureActiveTab('preview') 据此只认预览空间的 tab
    tabId = await api.browserView.createTab(browserScope);
  } else {
    tabId = 'web-tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  }
  const tab: BrowserTab = {
    id: tabId,
    url: url || '',
    // 内嵌意图页（is_in_frame=1）用 iframe 宿主页做 src，地址栏仍显示原始 url
    srcUrl: wrapEmbedIntent(url || ''),
    title: '',
    loading: false,
    urlInput: url || '',
    history: url ? [url] : [],
    histIndex: url ? 0 : -1,
    pageZoom: 1,
    canBack: false,
    canForward: false,
  };
  tabs.value.push(tab);
  await switchTab(tabId);
  if (url) {
    urlInput.value = url;
    navigate();
  }
}

async function switchTab(tabId: string) {
  hideTabCtx();
  // 切标签：收起地址栏联想浮层，避免上一个 tab 的输入残留盖住新页面。
  omniboxEngaged.value = false; closeOmnibox();
  if (tabId === activeTabId.value) return;
  // 保存当前标签状态
  if (activeTab.value) {
    activeTab.value.urlInput = urlInput.value;
    activeTab.value.history = [...history.value];
    activeTab.value.histIndex = histIndex.value;
    activeTab.value.pageZoom = pageZoom.value;
    activeTab.value.canBack = electronCanBack.value;
    activeTab.value.canForward = electronCanForward.value;
  }
  // 切换激活标签
  activeTabId.value = tabId;
  const tab = tabs.value.find(t => t.id === tabId);
  if (!tab) return;
  // 休眠页切回：清休眠标记让 <webview> 重新挂载，:src 按最后 url 重载
  if (tab.suspended) {
    if (tab.url) tab.srcUrl = tab.url;
    tab.suspended = false;
  }
  // 恢复标签状态到当前 ref
  urlInput.value = tab.urlInput;
  history.value = [...tab.history];
  histIndex.value = tab.histIndex;
  // 兜底：tab.url 由 navigate/onNavigated 实时维护，是"当前真实页面"的单一真相；
  // 若快照历史与它脱节（历史版本只存快照、页内跳转漏记等），以 tab.url 重建当前项，
  // 防止恢复后 currentUrl 为空而误显示起始主页。
  if (tab.url && currentUrl.value !== tab.url) {
    pushHistory(tab.url);
    tab.history = [...history.value];
    tab.histIndex = histIndex.value;
  }
  // guest 已不在（面板重挂 / 从主页切出后 <webview> 是新建的）→ 把 srcUrl 对齐真实 URL。
  // 否则新挂的 <webview> 会按旧的 srcUrl 加载，页面"跳回上一个地址"。
  if (tab.url && !webviewEls.has(tabId)) tab.srcUrl = tab.url;
  pageZoom.value = tab.pageZoom;
  electronCanBack.value = tab.canBack;
  electronCanForward.value = tab.canForward;
  loading.value = tab.loading;
  // Electron 端：通知主进程激活该标签的 BrowserView
  if (isElectron) {
    const api = (window as any).electronAPI;
    await api.browserView.activateTab(tabId);
    // 缩放单一真相源已迁到主进程 entry.zoomFactor：切换标签时以实际因子校正 UI 显示，
    // 避免只恢复 display（tab.pageZoom）而与实际缩放脱节。
    try {
      const z = await api.browserView.getZoomFactor(tabId);
      if (typeof z === 'number' && z > 0) {
        pageZoom.value = +z.toFixed(2);
        tab.pageZoom = pageZoom.value;
      }
    } catch { /* ignore */ }
    if (tab.url) {
      await nextTick();
      syncBrowserViewBounds();
    } else {
      api.browserView.hide(tabId);
    }
    // 切回标签后以主进程实际状态为准刷新一次前进/后退（本地栈仍在，取不到也不影响可用）
    await syncNavState(tabId);
  }
}

// ── Tab 拖拽排序（接入参考客户端的标签手感：拖到哪一格就占哪一格）──
// 用原生 HTML5 DnD：格子上悬停即换位，结束落盘到 store（顺序随 scope 保留）。
// 拖拽尾随的 click 会误切页面 ⇒ 被拖过的这一次点击吞掉。
const tabDragId = ref<string | null>(null);
let tabDragJustMoved = false;
function onTabDragStart(id: string, e: DragEvent) {
  tabDragId.value = id;
  tabDragJustMoved = false;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  }
}
function onTabDragOver(id: string) {
  if (!tabDragId.value || tabDragId.value === id) return;
  const list = tabs.value;
  const from = list.findIndex(t => t.id === tabDragId.value);
  const to = list.findIndex(t => t.id === id);
  if (from < 0 || to < 0) return;
  tabs.value = moveTabOrder(list, from, to);
  tabDragJustMoved = true;
}
function onTabDragEnd() {
  tabDragId.value = null;
}
function onTabClick(id: string) {
  if (tabDragJustMoved) { tabDragJustMoved = false; return; }
  void switchTab(id);
}

// ── Tab 右键批量关闭菜单（关闭该页/左侧/右侧/其他/全部）──
const tabCtx = ref<{ visible: boolean; x: number; y: number; tabId: string }>({ visible: false, x: 0, y: 0, tabId: '' });
const tabCtxEl = ref<HTMLElement | null>(null);
function openTabContextMenu(tabId: string, e: MouseEvent) {
  // 再次右击同一标签 = 收起（toggle）；根容器只监听 click，右键不会被提前收掉
  if (tabCtx.value.visible && tabCtx.value.tabId === tabId) { hideTabCtx(); return; }
  // 先按光标落位，渲染后再按真实尺寸校正（旧实现猜死 172×206，靠窗口底部右击会弹得很远）
  const pos = { visible: true, x: e.clientX, y: e.clientY, tabId };
  pageCtx.value.visible = false;
  tabCtx.value = pos;
  placeMenuAfterRender(tabCtxEl, pos, p => { tabCtx.value = { ...tabCtx.value, x: p.x, y: p.y }; });
}
function hideTabCtx() { if (tabCtx.value.visible) tabCtx.value.visible = false; }
/** 一次点击收掉所有自绘浮层（标签右键 / 页内右键 / 划词浮条），互不残留 */
function dismissBrowserPopups() { hideTabCtx(); hidePageCtx(); hideSelBar(); }
async function ctxClose(mode: 'tab' | 'left' | 'right' | 'others' | 'all') {
  const target = tabCtx.value.tabId;
  hideTabCtx();
  const list: string[] = [];
  const i = tabs.value.findIndex(t => t.id === target);
  if (mode === 'tab') { list.push(target); }
  else if (mode === 'left' && i >= 0) { for (let k = 0; k < i; k++) list.push(tabs.value[k].id); }
  else if (mode === 'right' && i >= 0) { for (let k = i + 1; k < tabs.value.length; k++) list.push(tabs.value[k].id); }
  else if (mode === 'others' && i >= 0) { for (let k = 0; k < tabs.value.length; k++) if (k !== i) list.push(tabs.value[k].id); }
  else if (mode === 'all') { for (const t of tabs.value) list.push(t.id); }
  if (mode !== 'all') {
    // 逐个关闭：用闭包固定待关集合(closeTab 内部会改 tabs,不能在循环里取 idx)
    for (const id of [...list]) {
      // idx 仅用于「该 tab 是否还存在」的存在性判断；真正摘除必须在 await IPC **之后**
      // 按 tabId 重算 —— 主进程 broadcastTabClosed 先到时 onTabClosed 已摘过壳，
      // 用 await 前算的 idx splice 会误删相邻 tab（2026-10-12 实报「关第一个全关」）。
      if (!tabs.value.some((t) => t.id === id)) continue;
      if (isElectron) { try { await (window as any).electronAPI.browserView.closeTab(id, true); } catch { /* ignore */ } }
      webviewEls.delete(id);
      pageChat.dropTab(id);   // 页面对话随 tab 一起清（同 closeTab 口径）
      const liveIdx = tabs.value.findIndex((t) => t.id === id);
      if (liveIdx >= 0) tabs.value.splice(liveIdx, 1);
      if (activeTabId.value === id) {
        // 顶替目标同样按当前 tabs 重算（广播路径可能已摘壳/已顶替）
        const livePos = tabs.value.findIndex((t) => t.id === id);
        const nextTab = tabs.value[livePos] || tabs.value[livePos - 1] || null;
        if (nextTab) await switchTab(nextTab.id);
        else { activeTabId.value = ''; urlInput.value = ''; history.value = []; histIndex.value = -1; }
      }
    }
    await ensureTabExists();   // 浏览器常保至少一个 tab
  } else {
    // 关闭全部：关光后自动新建一个空白标签，避免出现空标签栏
    for (const id of [...list]) {
      if (isElectron) { try { await (window as any).electronAPI.browserView.closeTab(id, true); } catch { /* ignore */ } }
      const k = tabs.value.findIndex(t => t.id === id);
      if (k >= 0) tabs.value.splice(k, 1);
      webviewEls.delete(id);
      pageChat.dropTab(id);
    }
    if (tabs.value.length === 0) await newTab();
  }
}

async function closeTab(tabId: string) {
  const idx = tabs.value.findIndex(t => t.id === tabId);
  if (idx === -1) return;
  // Ctrl+Shift+T 重开已关闭标签：记下 url（起始页/空页不值得记），最多留 10 条
  const closing = tabs.value.find((t) => t.id === tabId);
  if (closing?.url) {
    closedTabs.push({ url: closing.url, title: closing.title || '' });
    if (closedTabs.length > 10) closedTabs.shift();
  }
  // Electron 端：关闭主进程中的 BrowserView。
  // fromUi=true：渲染层自行顶替相邻 tab，主进程不做 R5 顶替/广播，避免双顶替抖动。
  if (isElectron) {
    const api = (window as any).electronAPI;
    await api.browserView.closeTab(tabId, true);
  }
  // 关闭即清空：该 tab 的前进/后退轨迹随 tab 对象一起丢弃，guest 引用也一并摘掉
  webviewEls.delete(tabId);
  // ★★★ 按 tabId **重算**下标再摘除（2026-10-12 用户实报「打开多个 tab，关第一个就全关」）：
  //   await IPC 期间，主进程 closeTabById 的 broadcastTabClosed 会**先于 invoke 返回**
  //   到达渲染层 ⇒ onTabClosed 处理器已按同一 tabId 摘过壳 ⇒ 关闭前算的 idx 已失效，
  //   直接拿旧下标 splice 会把**相邻 tab 误删**（开 2 个关 1 个 → 两个都没了）。
  //   广播路径幂等（findIndex 不到就 return），此处重算后天然幂等。
  const liveIdx = tabs.value.findIndex((t) => t.id === tabId);
  if (liveIdx >= 0) tabs.value.splice(liveIdx, 1);
  // 如果关闭的是当前标签，切换到相邻标签
  // （顶替目标同样按当前 tabs 重算：广播路径可能已摘壳/已顶替，await 前算的 idx 已失效）
  if (activeTabId.value === tabId) {
    const nextTab = tabs.value[liveIdx] || tabs.value[liveIdx - 1];
    if (nextTab) {
      await switchTab(nextTab.id);
    } else {
      activeTabId.value = '';
      urlInput.value = '';
      history.value = [];
      histIndex.value = -1;
      electronCanBack.value = false;
      electronCanForward.value = false;
    }
  }
  // 页面对话随 tab 一起消失（"关闭标签页后即清除"）：中止在跑任务 + 丢弃该页对话状态
  pageChat.dropTab(tabId);
  // ★ 兜底（2026-10-11）：关掉最后一个 tab 后自动补一个空白 tab —— 浏览器**始终至少一个 tab**。
  //   此前会停在"只剩 + 号"的无 tab 空态，而该状态下 activeTab 为空 → 地址栏回车与常用网站
  //   点击都会静默失败（navigate 无处写 url、webview 元素不存在）。空白 tab 内仍显示起始主页。
  await ensureTabExists();
}

/** 浏览器常保至少一个标签页：无 tab 时补一个空白 tab（起始主页在其内展示）。 */
async function ensureTabExists() {
  if (tabs.value.length > 0) return;
  try { await newTab(); } catch { /* 建 tab 失败不阻断关闭主流程 */ }
}

// ── 页面内对话（P0）：就地停靠面板 ──
// 方案：docs/浏览器-页面内对话与页面指令-方案-20261016.md §4
// 状态不放在这里：全部按 tabId 落在 stores/page-chat.ts（组件不持消息状态 ⇒ 切 tab 天然不串）。
const pageChat = usePageChatStore();
/** 面板开关（localStorage 记忆：切路由/重挂载后保持用户上次的选择） */
/**
 * 面板开关。
 * ★ 默认值 2026-12-20 从「关」改成「开」：这是 AI 浏览器，不是带聊天按钮的浏览器。
 *   此前默认收起 ⇒ 用户打开浏览器只看到一个网页 + 一个藏在 🤖 下拉里的入口，
 *   "AI 原生"完全不可见（用户原话：ai浏览器不像ai浏览器）。
 * ★ 为什么不用"一次性迁移标记"（真机实测推翻过）：面板实例挂在 App 根层，
 *   **切路由不会重挂 setup**，一次性标记只在该实例首次启动那一次生效，
 *   之后无论怎么改默认值，用户看到的仍是存量值 —— 实测清掉键再切路由，
 *   迁移函数根本没被调用（writes 为空）。
 *   ⇒ 改成"只认真实用户选择"：`sidebarUserChoice` 仅由 setPageChatOpen（唯一的用户
 *     开关入口）写入；没有这个标记时，存量的 '0' 一律视为旧默认，不按用户意愿处理。
 *   用户主动关过一次之后，标记存在，就永远尊重他关的选择。
 */
const SIDEBAR_USER_CHOICE = 'yz:browser:sidebarUserChoice';
function readPageChatOpenPref(): boolean {
  try {
    if (localStorage.getItem(SIDEBAR_USER_CHOICE) !== '1') return true;   // 没表态过 → 默认常驻
    return localStorage.getItem('browser_page_chat_open') !== '0';
  } catch { return true; }
}
const pageChatOpen = ref(readPageChatOpenPref());
function setPageChatOpen(v: boolean) {
  pageChatOpen.value = v;
  safeSetString('browser_page_chat_open', v ? '1' : '0');
  // ★ 记"用户已表态"（2026-12-20）：本函数是侧栏唯一的开关入口（AI 下拉、面板关闭按钮），
  //   写过之后 readPageChatOpenPref 就不再拿旧默认 '0' 当"没表态"处理，
  //   用户主动关过的会一直是关的。
  try { localStorage.setItem(SIDEBAR_USER_CHOICE, '1'); } catch { /* ignore */ }
  // 视口宽度变了：原生图层/占位要重新对齐一次（否则 BrowserView 会比占位宽出一块）
  if (v) nextTick(() => syncBrowserViewBounds(true));
  else hideTabCtx();
}
// 游戏窗口执行条需要把「AI 已接管」即时反馈到页面面板：执行条与 BrowserPanel 是兄弟组件，
// 经 page-chat store 的递增请求触发；只在请求目标就是当前 tab（或未指定 tab）时打开。
watch(() => pageChat.dockOpenRequest.seq, () => {
  const target = pageChat.dockOpenRequest.tabId;
  if (!target || target === activeTabId.value) setPageChatOpen(true);
});
/**
 * 页面对话的会话归属（方案 §4.6 的落地）：
 * - preview 空间（对话右栏）：**共用当前会话** —— 那页归本会话所有（或就是它的可见页），
 *   换成别的会话会被"跨会话认页"闸门挡住（browser-target.cjs:117-124）。
 * - page 空间（/browser 独立页）：留空 ⇒ 由 store 给**每个 tab** 自建专用会话
 *   （page 空间的 tab 永不被任何会话认领，靠"未锚定 + 建页类动作回落可见页"绑定，提示词已写明）。
 */
const pageChatConvId = computed(() => (browserScope === 'preview' ? (chatStore.currentConvId as string) || '' : ''));
const pageChatAgentId = computed(() => {
  if (browserScope !== 'preview') return '';
  const conv = (chatStore.conversations as any[] | undefined)?.find?.((c: any) => c.id === chatStore.currentConvId);
  return conv?.agentId || '';
});
/** AI 菜单命令（原「交给 AI」「引用到任务」的行为逐字保留，只是入口收进菜单） */
function onAiMenuCommand(cmd: string) {
  if (cmd === 'chat') setPageChatOpen(!pageChatOpen.value);
  else if (cmd === 'handoff') handPageToAgent();
  else if (cmd === 'quote') addQuotedUrl(currentUrl.value);
  else if (cmd === 'commands') showPageCommands.value = true;   // P1：页面指令管理
}

// ── 页面指令（P1/P2，方案 §5）──管理对话框的开关（与页面对话面板解耦：不开对话也能管理指令）
const showPageCommands = ref(false);
// 脚本型指令的"信任"总闸（P2）：默认关，写进设置（跨端一致）；单条指令的"信任"以它为前置
const settingsStore = useSettingsStore();
const trustScriptCommands = computed({
  get: () => !!settingsStore.settings.browserTrustScriptCommands,
  set: (v: boolean) => { void settingsStore.update({ browserTrustScriptCommands: v }); },
});

// P3-1 指令自动推荐：面板挂载即拉一次指令库，本站有**专属**指令时在 AI 按钮上打角标。
// （对话面板自己也会 load 一次，store 内部幂等去重，不会重复请求。）
const cmdsStore = usePageCommandsStore();
onMounted(() => { void cmdsStore.load(); });
const siteCommandCount = computed(() => cmdsStore
  .matched(currentUrl.value)
  .filter((c) => !!c.match_url || (!!c.match_host && c.match_host !== '*'))
  .length);

// ── BrowserView 尺寸同步：监听占位 div 尺寸/位置变化，调用 setBounds 同步原生 BrowserView ──
let browserViewResizeObserver: ResizeObserver | null = null;
let browserViewScrollHandler: (() => void) | null = null;
let browserViewResizeHandler: (() => void) | null = null;
// 监听外层主题切换，同步到 iframe 内部滚动条
let themeObserver: MutationObserver | null = null;

/** 计算占位 div 在 BrowserWindow 内的坐标，同步到 BrowserView bounds */
let resizeRafId: number | null = null;
let lastSyncAt = 0;
let pendingSync = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** bounds 同步最小间隔：ResizeObserver 在拖拽/过渡期间每帧回调，过密的 IPC 会拖慢 UI */
const SYNC_MIN_INTERVAL = 100;

function hideBrowserView() {
  try { (window as any).electronAPI.browserView.hide(activeTabId.value); } catch { /* ignore */ }
}

function runBoundsSync() {
  // 用 requestAnimationFrame 等布局稳定后再计算，确保窗口缩放时等比例更新
  if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = null;
    lastSyncAt = Date.now();
    // 单一闸门：面板收起 / 当前不是浏览器 tab → 隐藏。
    // 面板收起时 CSS 只是宽度过渡归 0 + 透明（并非 display:none），占位元素仍在 DOM，
    // ResizeObserver 会在过渡期间连续回调；不判断可见性会把 hide() 的效果覆盖回去，
    // 导致原生图层残留（容器 UI 已隐藏、网页却仍浮在窗口上）。
    const el = browserViewPlaceholder.value;
    // ★ 2026-10-22：webview 引擎没有占位 div（el 恒为 null），此前会一路 hideBrowserView()
    //   ⇒ 主进程 webviewPanelVisible 被永久置假 ⇒ 面板明明可见，截图却一直报"面板处于收起/隐藏状态"。
    //   网页本身是 DOM 节点不需要 bounds，但仍要经 resize 通道上报可见性，截图闸门才准。
    if (isWebviewEngine.value) {
      const host = viewportRef.value;
      if (!shouldBeVisible.value || !host) { hideBrowserView(); return; }
      const r = host.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      (window as any).electronAPI.browserView.resize(
        activeTabId.value,
        Math.round(r.left),
        Math.round(r.top),
        Math.round(r.width),
        Math.round(r.height),
      );
      return;
    }
    if (!shouldBeVisible.value || !el) { hideBrowserView(); return; }
    const rect = el.getBoundingClientRect();
    // 面板可见但尺寸仍为 0（CSS 过渡中）：跳过本次，等尾部补的那一次同步对齐
    if (rect.width < 1 || rect.height < 1) return;
    // ★ 全屏实况唤出 chrome 时给视口矩形让位（2026-11-22）：BrowserView 是原生图层，
    //   恒在窗口 DOM 之上 —— 不让位的话，滑入的标签栏/工具条会被网页盖住、点不到。
    let viewTop = rect.top;
    let viewH = rect.height;
    if (browserExpanded.value && fsChromeRevealed.value) {
      const shell = el.closest('.browser-shell');
      const tabbar = shell?.querySelector('.browser-tabbar') as HTMLElement | null;
      const toolbar = shell?.querySelector('.browser-toolbar') as HTMLElement | null;
      const chromeH = (tabbar?.offsetHeight || 0) + (toolbar?.offsetHeight || 0);
      if (chromeH > 0 && chromeH < viewH) {
        viewTop += chromeH;
        viewH -= chromeH;
      }
    }
    // Electron 33 的 setBounds 使用 CSS 像素（逻辑像素），不需要乘以 DPR
    (window as any).electronAPI.browserView.resize(
      activeTabId.value,
      Math.round(rect.left),
      Math.round(viewTop),
      Math.round(rect.width),
      Math.round(viewH),
    );
  });
}

/**
 * 同步占位 div 矩形到原生 BrowserView。
 * 100ms 节流 + 尾部补一次：纯 rAF 防抖在拖拽期间会被每帧回调饿死（一次都不执行），
 * 改成节流后拖拽过程可见跟随，松手后再补一次保证 bounds 精确对齐。
 */
function syncBrowserViewBounds(force = false) {
  if (!isElectron) return;
  const elapsed = Date.now() - lastSyncAt;
  if (force || elapsed >= SYNC_MIN_INTERVAL) {
    if (syncTimer !== null) { clearTimeout(syncTimer); syncTimer = null; }
    pendingSync = false;
    runBoundsSync();
    return;
  }
  pendingSync = true;
  if (syncTimer === null) {
    syncTimer = setTimeout(() => {
      syncTimer = null;
      if (pendingSync) { pendingSync = false; runBoundsSync(); }
    }, SYNC_MIN_INTERVAL - elapsed);
  }
}

// ── 历史栈 ──
// history/histIndex/electronCanBack/electronCanForward 存全局 browser store（见顶部解构），
// 此处只保留依赖它们的派生状态。
const currentUrl = computed(() => history.value[histIndex.value] || '');
// 本地栈是兜底真值：主进程原生状态取不到（guest 未注册/视图回收）时按钮仍可用，
// 走 loadFromStack 直接加载上一/下一项，不再"恒灰点不动"。
const canBack = computed(() => isElectron
  ? (electronCanBack.value || histIndex.value > 0)
  : histIndex.value > 0);
const canForward = computed(() => isElectron
  ? (electronCanForward.value || histIndex.value < history.value.length - 1)
  : histIndex.value < history.value.length - 1);
const isSecure = computed(() => /^https:\/\//i.test(currentUrl.value));
const currentHost = computed(() => { try { return new URL(currentUrl.value).host; } catch { return ''; } });

// Pinia store 必须在 setup 同步顶层创建，不能在 async 函数中调用
const platformStore = usePlatformStore();

// localStorage 安全读写（防止损坏数据导致 setup 抛错白屏）
function safeGetJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function safeGetString(key: string, fallback: string): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function safeSetJson(key: string, value: any) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}
function safeSetString(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

// 收藏夹：树形（文件夹 + 网址），旧扁平数据在 parseStoredBookmarks 里自动迁移
const bookmarks = ref<BookmarkNode[]>(parseStoredBookmarks(safeGetString('browser_bookmarks', '')));
const bookmarkTotal = computed(() => countUrls(bookmarks.value));
const isBookmarked = computed(() => !!findUrlNode(bookmarks.value, currentUrl.value));
const showBookmarksBar = ref(safeGetString('browser_bookmarks_bar', '1') === '1');

const showBookmarkEditor = ref(false);
const bookmarkEditorUrl = ref('');
const bookmarkEditorTitle = ref('');
const bookmarkEditorExisting = computed(() => (
  bookmarkEditorUrl.value ? findUrlNode(bookmarks.value, bookmarkEditorUrl.value) : null
));

function persistBookmarks() {
  safeSetString('browser_bookmarks', serializeBookmarks(bookmarks.value));
}
function onBookmarksChange(nodes: BookmarkNode[]) {
  bookmarks.value = nodes;
  persistBookmarks();
}
function openBookmarkEditor() {
  const url = currentUrl.value;
  if (!url) {
    ElMessage.warning('请先打开一个网页');
    return;
  }
  bookmarkEditorUrl.value = url;
  bookmarkEditorTitle.value = activeTab.value?.title || '';
  showBookmarkEditor.value = true;
}
function saveBookmark(payload: { title: string; folderId: string | null; newFolderTitle: string }) {
  const url = bookmarkEditorUrl.value;
  if (!url) return;
  let nodes = bookmarks.value;
  let targetFolderId = payload.folderId;
  if (payload.newFolderTitle) {
    const folder = makeFolderNode(payload.newFolderTitle);
    nodes = addNode(nodes, null, folder);
    targetFolderId = folder.id;
  }
  const existing = findUrlNode(nodes, url);
  if (existing) {
    nodes = updateNode(nodes, existing.id, { title: payload.title });
    nodes = moveNode(nodes, existing.id, targetFolderId);
  } else {
    nodes = addNode(nodes, targetFolderId, makeUrlNode(url, payload.title));
  }
  bookmarks.value = nodes;
  persistBookmarks();
  ElMessage.success(existing ? '收藏已更新' : '已收藏');
}
function removeBookmark() {
  const url = bookmarkEditorUrl.value;
  const existing = url ? findUrlNode(bookmarks.value, url) : null;
  if (!existing) return;
  bookmarks.value = removeNode(bookmarks.value, existing.id);
  persistBookmarks();
  ElMessage.success('已取消收藏');
}
function toggleBookmarksBar() {
  showBookmarksBar.value = !showBookmarksBar.value;
  safeSetString('browser_bookmarks_bar', showBookmarksBar.value ? '1' : '0');
  if (showBookmarksBar.value) nextTick(() => syncBrowserViewBounds(true));
}

// ── 主页数据：常用/最近/今日分析 ──
const recentList = ref<any[]>([]);

// ── 扩展工具条 action ──
const extensionActions = ref<ExtensionAction[]>([]);
const extensionsHidden = ref(false);
// 非激活 webview 默认 visibility:hidden（Chromium 视作隐藏 → 停 rAF/降频）；
// 截图前主进程会临时点亮目标 tab，这里记录临时可见的 tab。
const captureVisibleTabs = ref<Record<string, boolean>>({});

async function loadExtensionActions() {
  if (extensionsHidden.value) { extensionActions.value = []; return; }
  const ext = (window as any).electronAPI?.extensions;
  if (!ext?.actions) return;
  try {
    const r = await ext.actions();
    if (r?.ok && !extensionsHidden.value) extensionActions.value = r.actions || [];
  } catch { /* 扩展模块不可用时静默 */ }
}

/** 主进程推送单个扩展状态；{refresh:true} 表示安装/开关后整体刷新 */
function applyExtensionAction(state: any) {
  if (!state) return;
  if (state.refresh) {
    if (Array.isArray(state.actions)) extensionActions.value = state.actions;
    else void loadExtensionActions();
    return;
  }
  if (!state.key) return;
  const index = extensionActions.value.findIndex((item) => item.key === state.key);
  if (index >= 0) extensionActions.value[index] = { ...extensionActions.value[index], ...state };
  else extensionActions.value = [...extensionActions.value, state];
}

async function clickExtensionAction(action: ExtensionAction) {
  const ext = (window as any).electronAPI?.extensions;
  if (!ext?.actionClick || !action.enabled) return;
  const result = await ext.actionClick(action.key);
  if (result && result.ok === false && result.error) ElMessage.warning(result.error);
}
const frequentList = ref<any[]>([]);
const analysis = ref<any>(null);
const analysisGenerating = ref(false);
const analysisError = ref('');
// 是否停留在"起始主页"。webview 引擎以激活 tab 的 url（单 tab 真相源）为准；
// 旧引擎/Web 端沿用历史栈(iframe/地址依赖 currentUrl)，语义不变。
// 根因修复：曾有"tab.url 已为目标网址、currentUrl(全局历史)却为空 → 显示首页而非网页"的
// 状态脱节；用 activeTab.url 判据可消除(URL 到了 tab 就应切走主页)。
const showHome = computed(() => isWebviewEngine.value
  ? !(activeTab.value && activeTab.value.url)
  : !currentUrl.value);

const pinned = ref<Pin[]>(safeGetJson('browser_pinned', DEFAULT_PINNED));
const searchEngine = ref(safeGetString('browser_search_engine', 'baidu'));
const defaultProxy = ref(safeGetString('browser_default_proxy', '1') === '1');
const engineName = computed(() => (SEARCH_ENGINES[searchEngine.value] || SEARCH_ENGINES.baidu).name);

// ── 地址栏联想（2026-10-24 接入参考客户端的 OmniboxSuggest）──
// 书签/历史按前缀→包含打分，搜索兜底永远在最后；↑↓ 选择、回车直达、Esc 收起。
// ★ 用户口径（2026-10-24）：点别处不要立刻收起 —— 失焦后下拉与 hover 高亮都保留，
//   直到 Esc / 选中一项 / 回车导航 / 清空输入。所以开关用 engaged 标记，不跟焦点走。
const omniboxActive = ref(-1);
const omniboxEngaged = ref(false);   // 聚焦过一次就开始"参与"；失焦不清
const omniboxClosed = ref(false);    // Esc / 选中 / 导航后显式关闭
const omniboxItems = computed(() => {
  const eng = SEARCH_ENGINES[searchEngine.value] || SEARCH_ENGINES.baidu;
  return buildOmniboxSuggestions({
    query: urlInput.value,
    bookmarks: bookmarks.value,
    history: recentList.value,
    searchName: eng.name,
    searchUrl: eng.url,
  });
});
const omniboxOpen = computed(() => omniboxEngaged.value && !omniboxClosed.value && omniboxItems.value.length > 0
  // ★ 修复（2026-12-12 用户实报「联想浮层不消失，盖住游戏画面」）：
  //   地址栏内容就是「当前页网址」时（导航后回写 / 重开后预填、用户没在编辑新东西）不弹联想，
  //   否则 buildOmniboxSuggestions 会拿这个网址生成一条「用百度搜索 [当前网址]」常驻盖屏。
  //   保留原口径（2026-10-24）：用户一旦改动输入（≠ 当前 URL）即恢复联想、点别处不收起。
  && urlInput.value.trim() !== currentUrl.value.trim());
function onUrlFocus() {
  urlFocused.value = true;
  omniboxEngaged.value = true;
  omniboxClosed.value = false;
}
function onUrlBlur() {
  // 只收聚焦样式；下拉与 hover 高亮保持（用户要求点别处也保留）
  urlFocused.value = false;
}
function onUrlInput() {
  omniboxClosed.value = false;
  omniboxActive.value = -1;
}
function closeOmnibox() {
  omniboxClosed.value = true;
  omniboxActive.value = -1;
}
function pickOmnibox(item: { url: string }) {
  urlInput.value = item.url;
  omniboxEngaged.value = false;
  closeOmnibox();
  navigate();
}
function onUrlKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;   // 中文输入法组词中的 Enter/Esc 不当作导航
  const items = omniboxItems.value;
  if (e.key === 'Escape') { closeOmnibox(); return; }
  if (e.key === 'ArrowDown' && items.length) {
    e.preventDefault();
    omniboxActive.value = (omniboxActive.value + 1) % items.length;
    return;
  }
  if (e.key === 'ArrowUp' && items.length) {
    e.preventDefault();
    omniboxActive.value = (omniboxActive.value - 1 + items.length) % items.length;
    return;
  }
  if (e.key === 'Enter') {
    const pick = omniboxActive.value >= 0 ? items[omniboxActive.value] : null;
    if (pick) { e.preventDefault(); pickOmnibox(pick); return; }
    closeOmnibox();
    navigate();
  }
}

const showBookmarks = ref(false);
const showHistory = ref(false);
const showSettings = ref(false);
const showPasswords = ref(false);
const showPasswordEditor = ref(false);
const newPinName = ref('');
const newPinUrl = ref('');

// Electron 桌面端：BrowserView 是原生图层，永远覆盖主窗口 DOM 之上，
// 任何 el-dialog / 全局设置抽屉 / "更多"下拉菜单（teleport 到 body 的 popper）展开时
// 都落在页面区域上方，会被它挡住。统一做法：这些浮层打开期间把 BrowserView 隐藏，
// 关闭后由 shouldBeVisible 的 watch 自动恢复（见下方单一闸门，防止节流中的 bounds 同步把视图盖回来）。
const moreMenuOpen = ref(false);
function onMoreMenuVisible(visible: boolean) {
  moreMenuOpen.value = visible;
}

// ★ 弹窗不再「避让」右侧预览面板（2026-10-18 用户实报：编辑模型平台弹窗被挤成左侧一条，极丑）：
//   旧做法是不隐藏 BrowserView、把 .el-overlay-dialog 压到面板左侧（applyDialogAvoidPanel + chat.css
//   的 body.yz-right-panel-open 约束）—— 弹窗宽度被 max-width 压到两百多像素，不可用。
//   现在与全局设置抽屉同一闸门：聊天弹窗打开期间直接隐藏 BrowserView（shouldBeVisible 返回 false），
//   弹窗全窗口居中，关闭后由既有 watch 自动恢复预览。单一闸门，不再维护第二套避让机制。
const chatDialogsOpen = computed(() =>
  showMount.value || showSkills.value || platformConfigDialogVisible.value || snapshotDialog.value
    || showAgentEdit.value || showWorkspaceDir.value || showSpaceEdit.value,
);

// 常用网站 = 固定 pin + 历史常用（去重 host）
const commonSites = computed<Pin[]>(() => {
  const list: Pin[] = pinned.value.map(p => ({ name: p.name, url: p.url, host: hostOf(p.url) }));
  const seen = new Set(list.map(s => s.host!));
  for (const f of frequentList.value) {
    if (!seen.has(f.host)) { seen.add(f.host); list.push({ name: f.host, url: 'https://' + f.host, host: f.host }); }
    if (list.length >= 12) break;
  }
  return list.slice(0, 12);
});

// ── 工具函数 ──
function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}
function siteInitial(name: string): string {
  const s = (name || '?').trim();
  return s ? s[0].toUpperCase() : '?';
}
function avatarColor(host?: string): string {
  const s = host || '';
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return `hsl(${h}, 55%, 55%)`;
}
function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `今天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function normalizeUrl(raw: string): string {
  // ★★★ 剥离首尾引号/反引号/空白（2026-10-10 实据修复）：
  //   模型（尤其 pageAgent）给出的 URL 常被引号包裹 —— JSON 序列化残留、markdown 代码标记等：
  //     `"https://creator.douyin.com/..."`  /  `` `https://...` ``
  //   此前不做剥离 ⇒ 落入最后一条「当成搜索词」分支 ⇒ 变成百度搜索（"导航了但打开的是搜索页"，
  //   且**无任何报错**——最典型的静默失效）。
  //   ★ 主进程侧 main.cjs 的 navigate 分支**早已**做同样的剥离（`replace(/^[`"'\s]+|[`"'\s]+$/g,'')`），
  //     渲染层这里漏了 ⇒ 两处口径不一致（"平行实现漂移"）。此处补齐，与主进程同口径。
  const url = raw.trim().replace(/^[`"'\s]+|[`"'\s]+$/g, '');
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^[\w-]+(\.[\w-]+)+/.test(url)) return 'https://' + url;
  const eng = SEARCH_ENGINES[searchEngine.value] || SEARCH_ENGINES.baidu;
  return eng.url(url);
}

// ── 残留 IPC 监听器守卫 ──
// preload 只提供 on*（没有对应的 off），右栏按 browser tab 的 v-if 反复挂载会不断累积监听器：
// 已卸载实例的闭包依然会响应主进程广播并 newTab —— 这是"点一个链接开出 5 个 tab"的另一半原因
// （另一半是主进程 session 级 + guest 级两个 handler 各广播一次）。
// ★★★ 2026-10-11 大修（pageAgent 失效根因 + 监听器泄漏）：
//   ① `componentAlive` 必须**每次挂载重置**（见 onMounted 顶部）—— 它是模块级变量，
//      onUnmounted 置 false 后，第 2 次挂载若不重置 ⇒ 所有 aliveGuard 监听器全短路
//      ⇒ onTabCreated 不执行 ⇒ <webview> 建不出 ⇒ waitForGuest 超时（wc=NULL）⇒ pageAgent 全挂。
//   ② preload 的 on* 现已**返回 unsubscribe**（2026-10-11 改造）⇒ 本处收集到 ipcOffs，
//      onUnmounted 逐个调用，彻底消除监听器累积（实测曾 11 个 tabCreated 监听器泄漏）。
//   ★ ①是"决定性命中"（不改则功能全废）；②是"根治泄漏"（不改则反复挂载后事件重复消费）。
let componentAlive = true;
/** 本实例注册的所有 IPC 监听器的注销函数（onMounted 收集，onUnmounted 统一调用） */
const ipcOffs: Array<() => void> = [];
function aliveGuard<A extends any[]>(fn: (...args: A) => void) {
  return (...args: A) => { if (componentAlive) fn(...args); };
}
/** 包装 on* 调用：注册监听并把 unsubscribe 收入 ipcOffs（兼容旧 preload 不返回 off 的情况） */
function trackIpc(onResult: unknown) {
  if (typeof onResult === 'function') ipcOffs.push(onResult as () => void);
}

// ── 每标签页的本地导航栈（前进/后退的兜底真值来源）──
// 桌面端原生历史（BrowserView/webview guest）可能因 guest 未注册、跨进程重建等原因取不到，
// 表现为"后退/前进按钮一直灰着或点了没反应"。这里自己维护一份每 tab 的轨迹栈并设 20 条
// 上限：既能兜底驱动导航，也让地址栏/按钮状态不依赖主进程。tab 关闭 → 该栈随 tab 一起清空。
const MAX_TAB_HISTORY = 20;

function pushHistory(url: string) {
  if (!url) return;
  // 与当前项相同不入栈（did-navigate 会对同一跳回调多次）
  if (history.value[histIndex.value] === url) return;
  if (histIndex.value < history.value.length - 1) {
    history.value = history.value.slice(0, histIndex.value + 1);
  }
  history.value.push(url);
  histIndex.value = history.value.length - 1;
  const over = history.value.length - MAX_TAB_HISTORY;
  if (over > 0) {
    history.value = history.value.slice(over);
    histIndex.value = Math.max(0, histIndex.value - over);
  }
}

/** 把当前历史栈/指针写回激活 tab（路由切换重挂后不丢轨迹） */
function snapshotToTab() {
  const t = activeTab.value;
  if (!t) return;
  t.history = [...history.value];
  t.histIndex = histIndex.value;
}

/** 主动导航的"待落地 URL"：did-navigate 回写时若与它不同（重定向）→ 原地替换，不新增一条 */
let pendingNavUrl = '';

/**
 * 页面导航（did-navigate / 页内跳转 / 原生前进后退）后把本地栈与真实页面对齐：
 * 命中相邻项说明是原生前进/后退；否则按新跳入栈（此前是"原地替换"，导致栈里永远只有一条）。
 */
function syncStackFromNavigation(url: string) {
  const idx = histIndex.value;
  if (history.value[idx] === url) return;
  if (idx > 0 && history.value[idx - 1] === url) { histIndex.value = idx - 1; pendingNavUrl = ''; return; }
  if (history.value[idx + 1] === url) { histIndex.value = idx + 1; pendingNavUrl = ''; return; }
  if (pendingNavUrl && history.value[idx] === pendingNavUrl) {
    history.value[idx] = url; // 主动导航后发生重定向：修正当前项
    pendingNavUrl = '';
    return;
  }
  pendingNavUrl = '';
  pushHistory(url);
}

/** 只移动栈指针、不加载页面（原生 back/forward 已把页面切走，用它同步 UI 与指针） */
function stepStack(delta: number) {
  const next = histIndex.value + delta;
  if (next < 0 || next >= history.value.length) return;
  histIndex.value = next;
  urlInput.value = history.value[next] || '';
  snapshotToTab();
}

/** 本地栈兜底导航：直接加载指定栈项（原生历史不可用时才走这条） */
async function loadFromStack(index: number) {
  const target = history.value[index];
  if (!target) return;
  histIndex.value = index;
  urlInput.value = target;
  loading.value = true;
  const tid = activeTabId.value;
  const tab = activeTab.value;
  if (isWebviewEngine.value) {
    if (tab) { tab.srcUrl = target; tab.url = target; }
    await nextTick();
    const el = await waitWebviewEl(tid);
    if (el && el.getAttribute('src') !== target) {
      el.src = target; // :src 已是 target 时赋值不触发加载，需显式 load
    } else {
      try { await (window as any).electronAPI.browserView.load(tid, target); } catch { /* ignore */ }
    }
  } else if (isElectron) {
    if (tab) tab.url = target;
    try { await (window as any).electronAPI.browserView.load(tid, target); } catch { /* ignore */ }
  } else {
    iframeKey.value++;
  }
  snapshotToTab();
  if (tab) tab.urlInput = target;
  setTimeout(() => { loading.value = false; }, 15000);
}

/** 同步主进程的原生可前进/后退状态到 UI（失败不影响本地栈兜底） */
async function syncNavState(tid = activeTabId.value) {
  if (!isElectron || !tid) return;
  const api = (window as any).electronAPI;
  try {
    const [b, f] = await Promise.all([api.browserView.canGoBack(tid), api.browserView.canGoForward(tid)]);
    electronCanBack.value = !!b;
    electronCanForward.value = !!f;
    if (activeTab.value) {
      activeTab.value.canBack = electronCanBack.value;
      activeTab.value.canForward = electronCanForward.value;
    }
  } catch { /* 主进程不可用时保持本地栈判定 */ }
}


// 获取 viewport 尺寸（同步前端视口大小，传给后端 Playwright）
function getViewportSize() {
  const el = viewportRef.value;
  if (!el) return { width: 1280, height: 800 };
  return { width: el.clientWidth, height: el.clientHeight };
}

// iframe src：指向后端 /render 路由（Playwright 预渲染 DOM）
const frameSrc = computed(() => {
  const u = currentUrl.value;
  if (!u) return '';
  // Electron 桌面端：用 BrowserView 加载 URL，不再用 iframe
  if (isElectron) return '';
  // Web 端：通过后端 /render 预渲染 DOM
  const vp = getViewportSize();
  // iframe 发不了 Authorization / x-license 头，沿用媒体 GET 的查询令牌通道。
  return `${API_BASE}/browser/render?url=${encodeURIComponent(u)}&w=${vp.width}&h=${vp.height}${mediaAuthQuery()}`;
});

async function navigate() {
  const target = normalizeUrl(urlInput.value);
  if (!target) return;
  // ★ 空态兜底（2026-10-11 实测）：起始主页（无任何标签页，仅"+"号）时在地址栏输 URL 回车，
  //   activeTab 为空 → url 写不进 tab、webview 元素不存在 → load('') 静默失败，回车"没反应"。
  //   先建 tab 再导航（newTab(url) 内部会设好 urlInput 并回调 navigate，此时 tab 已就绪）。
  if (!activeTab.value) {
    await newTab(target);
    return;
  }
  clearBrowserLoadError(activeTabId.value);
  pendingNavUrl = target;
  pushHistory(target);
  loading.value = true;
  // 更新当前标签的 url
  if (activeTab.value) {
    activeTab.value.url = target;
    activeTab.value.urlInput = target;
    // srcUrl 只在"主动导航"时推进：页面自己点链接跳转只更新 url（见 applyNavigated），
    // 回写 :src 会让 webview 重新 loadURL → 历史栈出现两条相同记录 → 后退"看着没动"。
    // 内嵌意图页（is_in_frame=1）改挂 iframe 宿主页，避免顶层打开白屏。
    activeTab.value.srcUrl = wrapEmbedIntent(target);
    // 快照实时同步：tab.history/histIndex 只在 switchTab 时互存的话，路由切换（/browser 页 ↔
    // 对话页预览面板）重挂后 switchTab 会恢复到过期快照（history=[]），currentUrl 清空 →
    // showHome 误显示起始主页（"点了百度、tab 标题是百度、页面却变首页"的串扰根因）。
    snapshotToTab();
  }
  // webview 引擎：由 :src 响应式驱动加载，且需等 guest 出现（Vue 渲染 <webview> 后 dom-ready 注册）
  if (isWebviewEngine.value) {
    // 首次导航时 <webview> 可能刚随 showHome 切走而新建，等元素出现再确认 src 已生效；
    // 元素迟迟不出现就交给主进程 waitForGuest 兜底（否则"第一次点链接没反应"）。
    const el = await waitWebviewEl(activeTabId.value);
    if (!el) {
      try { await (window as any).electronAPI.browserView.load(activeTabId.value, target); } catch { /* ignore */ }
    }
    // 归还控制权：导航实际由 guest 的 did-navigate 事件回写（onWebviewNavigated）
    return;
  }
  loading.value = true;
  iframeKey.value++;
  // Electron + 旧引擎：用 BrowserView 加载 URL，并同步 bounds
  if (isElectron) {
    const tid = activeTabId.value;
    // 等待 Vue 重新渲染（browserViewPlaceholder 需要先出现在 DOM 中才能计算 bounds）
    await nextTick();
    syncBrowserViewBounds();
    try {
      await (window as any).electronAPI.browserView.load(tid, target);
      // 加载后再次同步 bounds（确保 BrowserView 尺寸正确）
      syncBrowserViewBounds();
    } catch (e) {
      console.warn('[browser] BrowserView load 失败', e);
    }
    await syncNavState(tid);
  }
  // 超时保护：15 秒后自动清除 loading
  setTimeout(() => { loading.value = false; }, 15000);
}

function homeSearch() {
  const target = normalizeUrl(homeInput.value);
  if (!target) return;
  // 复用 navigate 流程（内部会 pushHistory + 调用后端导航）
  urlInput.value = target;
  navigate();
}

function openSite(url: string) {
  urlInput.value = url;
  navigate();
}

function goHome() {
  history.value = [];
  histIndex.value = -1;
  urlInput.value = '';
  if (activeTab.value) {
    activeTab.value.loadError = null;
    activeTab.value.url = '';
    activeTab.value.srcUrl = '';
    activeTab.value.urlInput = '';
    // 快照实时同步（同 navigate()）：回主页即清空该 tab 的前进/后退轨迹
    activeTab.value.history = [];
    activeTab.value.histIndex = -1;
  }
  // Electron 桌面端：隐藏 BrowserView，让主页可见
  if (isElectron) {
    electronCanBack.value = false;
    electronCanForward.value = false;
  }
  // webview 引擎：activeTab.url 清空 → :src 变 about:blank，且 v-if(!currentUrl) 隐藏视口显示主页
}

// 后退/前进/刷新
// 两条路径：
//  ① 原生历史可用 → 走原生 back/forward（保留 SPA/表单/滚动状态），栈指针同步移动一格；
//  ② 原生不可用（guest 未注册、视图被回收、主进程取不到状态）→ 用本地栈兜底直接加载上一/下一项。
// 之前只走 ① 且把可用性完全交给主进程，取不到状态就"按钮恒灰、点了没反应"。
async function goBack() {
  if (loading.value) return;
  const tid = activeTabId.value;
  if (isElectron) {
    if (electronCanBack.value) {
      try { await (window as any).electronAPI.browserView.back(tid); } catch { /* ignore */ }
      stepStack(-1);
      syncNavState(tid);
      return;
    }
    if (histIndex.value > 0) await loadFromStack(histIndex.value - 1);
    return;
  }
  // Web 端：更新历史栈 + 重新加载
  if (histIndex.value <= 0) return;
  histIndex.value--;
  urlInput.value = currentUrl.value;
  loading.value = true;
  iframeKey.value++;
  snapshotToTab();
}

async function goForward() {
  if (loading.value) return;
  const tid = activeTabId.value;
  if (isElectron) {
    if (electronCanForward.value) {
      try { await (window as any).electronAPI.browserView.forward(tid); } catch { /* ignore */ }
      stepStack(1);
      syncNavState(tid);
      return;
    }
    if (histIndex.value < history.value.length - 1) await loadFromStack(histIndex.value + 1);
    return;
  }
  // Web 端：更新历史栈 + 重新加载
  if (histIndex.value >= history.value.length - 1) return;
  histIndex.value++;
  urlInput.value = currentUrl.value;
  loading.value = true;
  iframeKey.value++;
  snapshotToTab();
}

async function refresh() {
  if (!currentUrl.value) return;
  clearBrowserLoadError(activeTabId.value);
  // webview 引擎：直接 reload 激活的 guest（.src 指向相同 url 不会触发重新加载，须显式 reload）
  if (isWebviewEngine.value) {
    const webEl = webviewEls.get(activeTabId.value);
    if (!webEl) return;
    loading.value = true;
    try {
      await (window as any).electronAPI.browserView.reload(activeTabId.value);
    } catch (e) {
      console.warn('[browser] reload 失败', e);
    }
    return;
  }
  // Electron + 旧引擎：调用 BrowserView.reload（不检查 loading，允许刷新正在加载的页面）
  if (isElectron) {
    loading.value = true;
    try {
      await (window as any).electronAPI.browserView.reload(activeTabId.value);
    } catch (e) {
      console.warn('[browser] reload 失败', e);
    }
    return;
  }
  // Web 端：重新加载 iframe
  loading.value = true;
  iframeKey.value++;
}

// 屏蔽 iframe 内部原生滚动条（真正的滚动由应用层自绘滚动条驱动）
function hideNativeScrollbar(doc: Document | null, retry = false) {
  if (!doc) return;
  try {
    // head 可能尚未就绪（尤其是 sandbox 无 allow-scripts 时），等一帧再试
    if (!doc.head) {
      if (!retry) requestAnimationFrame(() => hideNativeScrollbar(doc, true));
      return;
    }
    // 彻底隐藏网页原生滚动条：Firefox/IE 用 scrollbar-width:none，WebKit 用 display:none
    const css = `
      html, body, * { scrollbar-width: none !important; -ms-overflow-style: none !important; }
      html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
    `;
    let styleEl = doc.getElementById('yz-scrollbar') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'yz-scrollbar';
      doc.head.appendChild(styleEl);
    }
    styleEl.textContent = css;

    // 延迟再注入一次：防止页面后续脚本/动态内容覆盖
    if (!retry) setTimeout(() => hideNativeScrollbar(doc, true), 800);
  } catch { /* 跨域文档无法访问时静默跳过 */ }
}

// ── 自定义滚动条（应用层自绘，控制 iframe 文档根滚动）──
const scrollThumbRef = ref<HTMLDivElement>();
const scrollbarVisible = ref(false);
const thumbStyle = ref<{ height: string; top: string }>({ height: '0px', top: '0px' });
let attachedScrollWin: Window | null = null;
let scrollDragState: { startY: number; startScrollTop: number; startThumbTop: number } | null = null;

/** 取同源 iframe 的根文档元素（跨域时返回 null） */
function getFrameDocEl(): HTMLElement | null {
  const iframe = document.querySelector('.page-frame') as HTMLIFrameElement | null;
  try { return iframe?.contentDocument?.documentElement ?? null; } catch { return null; }
}

/** 读取 iframe 根滚动指标，刷新自绘滚动条尺寸与位置 */
function refreshCustomScrollbar() {
  const docEl = getFrameDocEl();
  const viewportH = viewportRef.value?.clientHeight ?? 0;
  if (!docEl || !viewportH) { scrollbarVisible.value = false; return; }
  try {
    const scrollTop = docEl.scrollTop;
    const scrollHeight = docEl.scrollHeight;
    const clientHeight = docEl.clientHeight;
    if (!clientHeight || scrollHeight <= clientHeight + 1) {
      scrollbarVisible.value = false;
      return;
    }
    scrollbarVisible.value = true;
    const trackH = viewportH;
    const thumbH = Math.max(28, (clientHeight / scrollHeight) * trackH);
    const maxThumbTop = trackH - thumbH;
    const thumbTop = maxThumbTop <= 0 ? 0 : (scrollTop / (scrollHeight - clientHeight)) * maxThumbTop;
    thumbStyle.value = { height: `${thumbH}px`, top: `${thumbTop}px` };
  } catch { scrollbarVisible.value = false; }
}

/** iframe 内部滚动时同步自绘滚动条位置 */
function onIframeScroll() { refreshCustomScrollbar(); }

/** 点击轨道：跳转到点击位置 */
function onScrollbarTrack(e: PointerEvent) {
  const docEl = getFrameDocEl();
  if (!docEl) return;
  const trackH = viewportRef.value?.clientHeight ?? 0;
  const thumbH = parseFloat(thumbStyle.value.height) || 28;
  const maxThumbTop = trackH - thumbH;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  let newThumbTop = e.clientY - rect.top - thumbH / 2;
  newThumbTop = Math.max(0, Math.min(maxThumbTop, newThumbTop));
  const newScrollTop = maxThumbTop <= 0 ? 0 : (newThumbTop / maxThumbTop) * (docEl.scrollHeight - docEl.clientHeight);
  docEl.scrollTop = newScrollTop;
}

/** 拖拽滑块：跟随指针移动，反向驱动 iframe 文档滚动 */
function onScrollbarThumb(e: PointerEvent) {
  e.stopPropagation();
  const docEl = getFrameDocEl();
  if (!docEl) return;
  scrollDragState = {
    startY: e.clientY,
    startScrollTop: docEl.scrollTop,
    startThumbTop: parseFloat(thumbStyle.value.top) || 0,
  };
  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
}

function onScrollbarThumbMove(e: PointerEvent) {
  if (!scrollDragState) return;
  const docEl = getFrameDocEl();
  if (!docEl) return;
  const trackH = viewportRef.value?.clientHeight ?? 0;
  const thumbH = parseFloat(thumbStyle.value.height) || 28;
  const maxThumbTop = trackH - thumbH;
  const dy = e.clientY - scrollDragState.startY;
  const newThumbTop = Math.max(0, Math.min(maxThumbTop, scrollDragState.startThumbTop + dy));
  const newScrollTop = maxThumbTop <= 0 ? 0 : (newThumbTop / maxThumbTop) * (docEl.scrollHeight - docEl.clientHeight);
  docEl.scrollTop = newScrollTop;
  thumbStyle.value = { height: `${thumbH}px`, top: `${newThumbTop}px` };
}

function onScrollbarThumbUp(e: PointerEvent) {
  scrollDragState = null;
  (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
}

/** 应用窗口尺寸变化：刷新自绘滚动条 */
function onAppResize() { refreshCustomScrollbar(); }

// iframe 加载完成后拦截链接点击 + 同步地址栏
function onFrameLoad() {
  loading.value = false;
  // Electron 桌面端：BrowserView 的导航事件由 onNavigated/onLoaded 回调处理，这里直接返回
  if (isElectron) return;
  // Web 端 iframe：拦截链接点击（原有逻辑）
  // 同源 iframe（无 allow-scripts），可以访问 contentDocument 拦截链接
  const iframe = document.querySelector('.page-frame') as HTMLIFrameElement | null;
  if (!iframe || !iframe.contentDocument) return;
  const doc = iframe.contentDocument;

  // 屏蔽 iframe 内部原生滚动条（改用应用层自绘滚动条）
  hideNativeScrollbar(doc);

  // 恢复当前缩放级别（导航/刷新后需要重新注入）
  if (pageZoom.value !== 1) applyZoom();

  // 监听 iframe 内部滚动，同步自绘滚动条位置
  const cw = iframe.contentWindow;
  if (cw && cw !== attachedScrollWin) {
    if (attachedScrollWin) attachedScrollWin.removeEventListener('scroll', onIframeScroll, true);
    cw.addEventListener('scroll', onIframeScroll, true);
    attachedScrollWin = cw;
  }
  refreshCustomScrollbar();

  // 拦截链接点击（capture 阶段，优先于页面内 handler）
  doc.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const link = target.closest('a') as HTMLAnchorElement | null;
    if (link && link.href) {
      e.preventDefault();
      e.stopPropagation();
      urlInput.value = link.href;
      navigate();
    }
  }, true);

  // 拦截表单提交（防止原生提交导致 iframe 跳出代理壳）
  doc.addEventListener('submit', (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // 同步地址栏（页面可能发生重定向，从后端 state 取真实 URL）
  try {
    fetch(`${API_BASE}/browser/state`, { headers: buildRequestHeaders() }).then(r => r.json()).then(resp => {
      if (resp.data?.url && resp.data.url !== currentUrl.value) {
        urlInput.value = resp.data.url;
        history.value[histIndex.value] = resp.data.url;
      }
    });
  } catch { /* ignore */ }
}


// 智能体（LLM）调 browser_navigate 时，store.currentBrowserUrl 写入 url，
// 这里 watch 到后复用 openSite 导航 —— 让智能体打开的页面与预览面板共用同一浏览器（桌面 BrowserView）
// 注：chatStore 已在上方（Agent 实况控制区）声明，此处复用同一实例

// 每次导航变化 → 记录到后端（供最近浏览/常用/每日 AI 分析）
// pageAgent 导航时 skipNextRecordVisit=true，跳过记录（不记录智能体浏览历史）。
// skip 标记只由 preview 空间实例消费：page 空间（/browser 页）的浏览照常记录，
// 且不能误吃掉 agent 导航的 skip 标记。
watch(currentUrl, (u) => {
  if (!u) return;
  if (browserScope === 'preview' && chatStore.skipNextRecordVisit) { chatStore.skipNextRecordVisit = false; return; }
  recordVisit(u);
});

/**
 * 渲染层单一可见性闸门：整个组件只有这一处判断 BrowserView 该不该可见。
 * 主进程侧由 applyVisibility(entry) 收敛挂载/摘除，这里只负责表达意图。
 * 早期两侧各有两份重复判断（syncBrowserViewBounds / onNavigated），容易漂移。
 *
 * 按空间区分：
 * - page（/browser 独立页）：整页即浏览器，随路由可见。绝不能用对话页右栏状态判断——
 *   否则 rightPanelOpen=false 时在 /browser 导航会被闸门 hide，表现为"第一次进百度黑屏"。
 * - preview（对话页右栏）：右栏展开且激活 tab 是浏览器时可见。
 */
const isBrowserPageRoute = computed(() => route.name === 'browser');
const shouldBeVisible = computed(() => {
  // 浮层避让：仅旧 BrowserView 原生图层需要（它永远盖在 DOM 上方，弹窗会被挡）。
  // webview 引擎下网页是普通 DOM 节点，弹窗/下拉天然浮在其上，无需本地隐藏。
  if (!isWebviewEngine.value) {
    if (moreMenuOpen.value || titleBarOverlayOpen.value || showBookmarks.value || showHistory.value ||
        showSettings.value || showPasswords.value || showPasswordEditor.value || settingsDrawerOpen.value ||
        chatDialogsOpen.value) return false;
  }
  return browserScope === 'page'
    ? isBrowserPageRoute.value
    : chatStore.rightPanelOpen && chatStore.activeTab?.kind === 'browser';
});
// 可见性变化（右栏收起展开、切 tab）立即同步一次，不等节流窗口
watch(shouldBeVisible, () => { nextTick(() => syncBrowserViewBounds(true)); }, { flush: 'post' });

// webview 引擎：激活 tab 切换时补一次滚动条样式注入——
// 后台 tab 加载结束(did-stop-loading)时 onWebviewLoading 不覆盖非激活，故切回时主动重注入样式。
watch(
  () => (isWebviewEngine.value ? activeTabId.value : ''),
  () => { if (isWebviewEngine.value) { nextTick(() => applyElectronScrollbarTheme()); } },
  { flush: 'post' },
);

// ── webview 引擎：DOM 内嵌网页的元素级事件处理 ──
// 旧引擎下这些状态由主进程推送（browserView:onNavigated/onLoaded/onTitleUpdated）；
// webview 引擎下 guest 就在渲染层 DOM 里，直接监听元素事件，链路更短也更可靠。
const webviewEls = new Map<string, any>();
/** ★ 2026-10-12 P1-B：按 tabId 缓存 ref 回调，保证同一元素跨渲染复用同一函数引用。 */
const webviewRefCache = new Map<string, (el: any) => void>();
function setWebviewRef(tabId: string, el: any) {
  if (el) webviewEls.set(tabId, el);
  else { webviewEls.delete(tabId); webviewRefCache.delete(tabId); }
}

/**
 * 每个 tab 的 `<webview>` **代次** —— 递增即让模板 key 变化，强制销毁并重建该 tab 的
 * `<webview>` 元素（等价于给这个 tab 换一个全新的 guest）。
 * ★ 2026-10-29 为什么需要：guest 会死（渲染进程崩溃 / 被主进程休眠 / 被重载拖到无响应），
 *   而 tab **壳**还在。此前没有任何"换掉这个元素"的入口 —— 壳在就永远复用同一个死元素。
 */
const webviewGen = ref<Record<string, number>>({});

/** 该 tab 的 guest 是否真的活着（元素在 + 未休眠 + webContentsId 有效）
 *
 * ★ 判据必须查 `getWebContentsId()`：元素可能存在但 guest 已销毁（此时返回 0），
 *   只看 `webviewEls.has()` 会把死壳当活页 —— 正是 `waitForGuest` 30s 超时的来源。
 */
function isGuestAlive(tabId: string): boolean {
  const tab = tabs.value.find(t => t.id === tabId);
  if (!tab || tab.suspended) return false;
  const el = webviewEls.get(tabId);
  if (!el) return false;
  try {
    const id = typeof el.getWebContentsId === 'function' ? el.getWebContentsId() : 0;
    return !!id;
  } catch { return false; }
}

/** 强制重建该 tab 的 `<webview>`（新 guest），并让它重新加载当前 URL。
 *
 * ★ 用于"壳在、guest 已死"：主进程每次 navigate 都会重播 `tabCreated` 直到 guest 注册成功，
 *   渲染层据此重建即可，不需要新建 tab（新建会丢 url/历史/会话锚定）。
 */
async function reviveGuest(tabId: string, url?: string) {
  const tab = tabs.value.find(t => t.id === tabId);
  if (!tab) return;
  const target = url || tab.url || tab.srcUrl || '';
  if (target) { tab.url = target; tab.urlInput = target; tab.srcUrl = target; }
  tab.loadError = null;
  tab.suspended = false;
  tab.loading = !!target;
  // 摘掉旧元素的登记与去重键：代次变了，这些引用全部作废
  webviewEls.delete(tabId);
  webviewRefCache.delete(tabId);
  for (const k of [...wvRegDedupe.keys()]) if (k.startsWith(tabId + ':')) wvRegDedupe.delete(k);
  webviewGen.value = { ...webviewGen.value, [tabId]: (webviewGen.value[tabId] || 0) + 1 };
  await nextTick();
  console.log(`[BrowserPanel] 强制重建 webview: tab=${tabId} gen=${webviewGen.value[tabId]} url=${target}`);
}

/**
 * 等 <webview> 元素出现（v-if 主页切走后元素是新建的，比导航早一帧）。
 * 拿到元素就交给 :src 驱动；拿不到则返回 null，由调用方退化为主进程 load（waitForGuest 兜底）。
 */
function waitWebviewEl(tabId: string, timeoutMs = 1500): Promise<any> {
  // ★ 2026-10-11 刻意**保留 setInterval**（未走 visible-polling）：
  //   这是**短时轮询**（≤1.5s，拿到元素立即 clearInterval），不是常驻轮询；
  //   且它等的是 Vue 渲染一帧后的 `<webview>` 元素 —— 页面不可见时也必须能等到。
  const existed = webviewEls.get(tabId);
  if (existed) return Promise.resolve(existed);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const el = webviewEls.get(tabId);
      if (el) { clearInterval(timer); resolve(el); }
      else if (Date.now() - started > timeoutMs) { clearInterval(timer); resolve(null); }
    }, 50);
  });
}
/** 模板 ref 回调工厂：Vue 对每个 tab 生成的箭头函数参数需显式 any（strict 无隐式 any）
 *  ★ 2026-10-12 P1-B：**按 tabId 缓存同一函数** —— 内联箭头函数每次渲染都是新引用，
 *    Vue 会对同一 <webview> 反复执行 ref 回调，引起事件重绑/抖动。缓存后引用稳定、不再抖动。 */
const bindWebviewRef = (tabId: string): ((el: any) => void) => {
  let fn = webviewRefCache.get(tabId);
  if (!fn) { fn = (el: any) => setWebviewRef(tabId, el); webviewRefCache.set(tabId, fn); }
  return fn;
};

/**
 * guest 挂载完成：把 webContentsId 注册给主进程，pageAgent 才能操作这个 tab。
 * ★ 2026-10-12 P1-B：同 (tabId, wcId) 在 1s 内重复触发（实测同一 tab 4ms 内 7 次）
 *   → 只注册一次，避免重复 IPC 与诊断日志刷屏（主进程侧 wvRegister 本身幂等，这里再收一道）。
 */
const wvRegDedupe = new Map<string, number>();
function onWebviewReady(tabId: string) {
  const el = webviewEls.get(tabId);
  if (!el) {
    console.warn(`[BrowserPanel] onWebviewReady 但无元素: tabId=${tabId}`);
    return;
  }
  // ★ 页面 HTML 全屏联动（webview 引擎）：guest 触发全屏 → 自动进入「全屏实况」；
  //   退出 → 自动带入的随之收起。元素事件随元素生命周期，重建后重新绑（dataset 防重）。
  if (!el.dataset.yzFsBound) {
    el.dataset.yzFsBound = '1';
    el.addEventListener('enter-html-full-screen', () => onGuestHtmlFullscreen(true));
    el.addEventListener('leave-html-full-screen', () => onGuestHtmlFullscreen(false));
  }
  try {
    const id = typeof el.getWebContentsId === 'function' ? el.getWebContentsId() : null;
    const key = `${tabId}:${id}`;
    const now = Date.now();
    if (now - (wvRegDedupe.get(key) || 0) < 1000) return; // 1s 内同 guest 重复 dom-ready → 忽略
    wvRegDedupe.set(key, now);
    while (wvRegDedupe.size > 100) { const k = wvRegDedupe.keys().next().value as string; wvRegDedupe.delete(k); }
    // ★ 诊断日志：确认 dom-ready → 注册链路真的跑到（排障"8s 等不到 guest"）
    console.log(`[BrowserPanel] onWebviewReady tabId=${tabId} wcId=${id} scope=${browserScope}`);
    if (id) {
      (window as any).electronAPI?.browser?.wvRegister?.(tabId, id, browserScope);
      // ★ 2026-10-22：guest 就绪后再补一次编号层。任务刚开始时 guest 往往还没注册，
      //   那一次 highlight 会以"浏览器未就绪"失败，之后没人重试 → 用户看不到编号。
      // ★ 2026-10-26：判据从 browserTaskActive 收紧到 agentOperating —— 任务还在跑但
      //   用户已经接管（暂停）或 agent 正在做别的事时，页面每加载一次就把橙框画回来，
      //   用户"能操作了还满屏编号"就是这么来的（实报）。
      if (tabId === activeTabId.value && !highlightOn.value && !highlightUserOff.value && agentOperating.value) {
        // ★ 同上：这条也是自动开，必须记 auto，否则任务收尾关不掉
        highlightAuto.value = true;
        void applyHighlight(true, true);
      }
    } else {
      console.warn('[browser] webview.getWebContentsId 不可用，pageAgent 将无法操作该 tab');
    }
  } catch (e) {
    console.warn('[browser] webview guest 注册失败', e);
  }
}

/**
 * 空白页判据（2026-10-16 用户实报「关掉唯一一个 tab 后变成黑页」的根因收口）：
 *   `<webview :src="t.srcUrl || 'about:blank'">` —— 没有网址的 tab 会真的去加载 about:blank，
 *   而 Electron 的 webview **会为空 guest 的这次加载触发 `did-navigate "about:blank"`**
 *   （实测：新建 `<webview src="about:blank">` 必出该事件）。
 *   一旦把它当"真实网址"写回 tab，tab 就从"空标签页"变成"有页面的标签页"：
 *     `showHome` 变 false ⇒ 起始主页被顶掉、只剩一片黑；地址栏写死 about:blank；
 *     tab 标题回退成 about:blank；本地历史栈还多一条登不进也退不出的记录。
 *   ⇒ 空白页**不是页面导航**，必须在入口处拦住（不能指望"没人会去关最后一个 tab"）。
 */
function isBlankPageUrl(url: string) {
  const u = String(url || '').trim();
  return !u || /^about:blank(#.*)?$/i.test(u);
}

/** 导航状态统一处理（主进程推送与 webview 元素事件共用） */
function applyNavigated(tid: string, url: string) {
  if (tid !== activeTabId.value || !url) return;
  // 空白页：把该 tab 归位成"没有页面的空标签页"（起始主页重新可见），且**不进历史栈**。
  // 幂等：webview 每次重建 / 回主页都会再报一次 about:blank，重复执行无副作用。
  if (isBlankPageUrl(url)) {
    urlInput.value = '';
    history.value = [];
    histIndex.value = -1;
    pendingNavUrl = '';
    if (activeTab.value) {
      activeTab.value.url = '';
      activeTab.value.urlInput = '';
      activeTab.value.srcUrl = '';
      activeTab.value.loadError = null;
    }
    if (isElectron) { electronCanBack.value = false; electronCanForward.value = false; }
    return;
  }
  clearBrowserLoadError(tid);
  // 旧引擎：面板未打开却收到导航事件 → 隐藏图层避免残留（webview 引擎无需此兜底）
  if (!isWebviewEngine.value && !shouldBeVisible.value) {
    try { (window as any).electronAPI.browserView.hide(tid); } catch { /* ignore */ }
    return;
  }
  if (url !== currentUrl.value) {
    urlInput.value = url;
    // 与本地栈对齐：命中相邻项＝原生前进/后退；否则按新跳入栈（页内点链接也留轨迹）。
    // 注意：这里只更新 url，**不回写 srcUrl** —— 回写会让 <webview> 再 loadURL 一次，
    // 历史栈里多出一条重复记录，"点后退页面看着没动"就是这么来的。
    syncStackFromNavigation(url);
    if (activeTab.value) {
      activeTab.value.url = url;
      activeTab.value.urlInput = url;
      // 快照实时同步（防止路由切换重挂后恢复到过期快照变首页）
      snapshotToTab();
    }
  }
  // 导航后更新可前进/后退状态
  syncNavState(tid);
}

/** 标题更新统一处理（主进程推送与 webview 元素事件共用） */
function applyTitle(tid: string, title: string) {
  const tab = tabs.value.find(t => t.id === tid);
  if (tab && title) tab.title = title;
  if (browserScope === 'preview' && tid === activeTabId.value && title) {
    const bt = chatStore.previewTabs.find(t => t.kind === 'browser');
    if (bt) bt.name = title;
  }
}

function onWebviewNavigated(tabId: string, e: any) {
  applyNavigated(tabId, e?.url || '');
  // 导航落地：复位联想「参与」标记，下次需重新聚焦地址栏才再弹（修导航后浮层残留）。
  if (tabId === activeTabId.value) { omniboxEngaged.value = false; closeOmnibox(); }
}
function onWebviewTitle(tabId: string, e: any) {
  applyTitle(tabId, e?.title || '');
}
/**
 * 站点图标（2026-12-20 Chrome 化）：<webview> 原生事件带 favicons 数组（已解析好的绝对地址）。
 * 取第一个可用项；没有就留空，标签页回退成首字母色块，不画假图标。
 */
function onWebviewFavicon(tabId: string, e: any) {
  const list = Array.isArray(e?.favicons) ? e.favicons : [];
  const url = list.find((u: string) => typeof u === 'string' && u) || '';
  const tab = tabs.value.find(t => t.id === tabId);
  if (tab && url) tab.favicon = url;
}
/** 图标地址失效（站点改版/代理改写）：摘掉回退首字母，不留裂图 */
function onFaviconError(tab: BrowserTab) { tab.favicon = ''; }
/** 中键关闭标签（Chrome 肌肉记忆；鼠标中键在网页里是"新开后台页"，只作用于标签条） */
function onTabAuxClick(tabId: string, e: MouseEvent) { if (e.button === 1) { e.preventDefault(); void closeTab(tabId); } }
function onWebviewLoading(tabId: string, isLoading: boolean) {
  if (tabId !== activeTabId.value) return;
  if (isLoading) clearBrowserLoadError(tabId);
  loading.value = isLoading;
  if (activeTab.value) activeTab.value.loading = isLoading;
  // webview 引擎：guest 原样加载完（did-stop-loading）后重注入自定义滚动条样式。
  // 插入的 CSS 会随导航重置，需在每次加载结束都补一次与旧 BrowserView did-finish-load 一致。
  if (!isLoading && isWebviewEngine.value) applyElectronScrollbarTheme();
}

function onWebviewFailed(tabId: string, event: any) {
  if (event?.isMainFrame === false) return;
  const code = Number(event?.errorCode ?? event?.code) || 0;
  const description = String(event?.errorDescription || event?.description || '').trim();
  // ERR_ABORTED 是导航被下一次导航正常接替，不是用户可见失败。
  if (code === -3 || /ERR_ABORTED/i.test(description)) return;
  setBrowserLoadError(tabId, {
    kind: 'network',
    code,
    description,
    url: String(event?.validatedURL || event?.url || ''),
  });
}

function onBrowserLoadFailed(tabId: string, error: BrowserLoadError) {
  if (Number(error?.code) === -3 || /ERR_ABORTED/i.test(String(error?.description || ''))) return;
  setBrowserLoadError(tabId, {
    kind: 'network',
    code: Number(error?.code) || 0,
    description: String(error?.description || ''),
    url: String(error?.url || ''),
  });
}

async function retryLoadError() {
  const tab = activeTab.value;
  if (!tab?.loadError) return;
  const target = tab.loadError.url || tab.url || tab.srcUrl || currentUrl.value;
  clearBrowserLoadError(tab.id);
  if (!target) {
    goHome();
    return;
  }
  tab.url = target;
  tab.srcUrl = target;
  tab.urlInput = target;
  if (isWebviewEngine.value && !isGuestAlive(tab.id)) {
    await reviveGuest(tab.id, target);
    return;
  }
  await refresh();
}

// 智能体（LLM）导航通道：agent 写 currentBrowserUrl → 预览面板跟随导航。
// 仅 preview 空间实例响应；/browser 独立页（page 空间）不跟随 agent 导航（两边已隔离）。
watch(
  () => chatStore.currentBrowserUrl,
  (url) => {
    if (browserScope !== 'preview') return;
    if (!url) return;

    openSite(url);
  },
);


async function recordVisit(url: string) {
  try {
    await fetch(`${API_BASE}/browser/history`, {
      method: 'POST',
      headers: buildRequestHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ url }),
    });
  } catch { /* 后端不可用则忽略，不影响浏览 */ }
}

async function fetchData() {
  try {
    const [h, a] = await Promise.all([
      fetch(`${API_BASE}/browser/history?days=30&limit=20`, { headers: buildRequestHeaders() }).then(r => r.json()),
      fetch(`${API_BASE}/browser/analysis`, { headers: buildRequestHeaders() }).then(r => r.json()),
    ]);
    recentList.value = (h.data && h.data.recent) || [];
    frequentList.value = (h.data && h.data.frequent) || [];
    const cached = a.data;
    const today = new Date().toISOString().slice(0, 10);
    if (cached && cached.date === today) {
      analysis.value = cached;
    } else {
      // 当天无缓存 → 用配置的模型平台生成（未配置则静默跳过）
      await ensureDailyAnalysis();
    }
  } catch {
    recentList.value = [];
    frequentList.value = [];
    analysis.value = null;
  }
}

/**
 * 用用户配置的「模型平台」生成今日浏览分析，回存缓存。
 * 未配置模型平台 → 静默跳过（不生成、不提示）。
 */
async function generateAnalysis() {
  analysisError.value = '';
  analysisGenerating.value = true;
  try {
    const ps = platformStore;
    if (ps.platforms.length === 0) await ps.loadPlatforms();
    if (ps.models.length === 0) await ps.loadModels();
    const llm = ps.models.find(m => m.type === 'llm' && m.isDefault)
      || ps.models.find(m => m.type === 'llm')
      || ps.models.find(m => m.enabled);
    const platform = llm && ps.platforms.find(p => p.id === llm.platformId);
    if (!llm || !platform) return; // 未配置 → 静默跳过

    const statsRes = await fetch(`${API_BASE}/browser/stats`, { headers: buildRequestHeaders() }).then(r => r.json());
    const stats = statsRes.data;
    if (!stats) return;

    const client = new LlmClient(platform, llm);
    const resp = await client.chat([
      { role: 'system', content: '你是一个简洁的「每日浏览行为分析」助手。只输出 JSON，不要任何多余文字。' },
      { role: 'user', content: buildAnalysisPrompt(stats) },
    ] as any);
    const text = (resp.delta?.content || '').trim();
    const parsed = parseAnalysis(text, stats);

    const payload = { ...parsed, date: stats.date, model: llm.modelId };
    await fetch(`${API_BASE}/browser/analysis`, {
      method: 'POST',
      headers: buildRequestHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    analysis.value = payload;
  } catch (e: any) {
    // 失败静默：不影响浏览，定时器会在下次补跑
    console.warn('[browser] 每日分析失败', e?.message);
  } finally {
    analysisGenerating.value = false;
  }
}

/** 每天定时跑：当天已完成则跳过；未配置平台则静默跳过 */
async function ensureDailyAnalysis() {
  const today = new Date().toISOString().slice(0, 10);
  if (analysis.value && analysis.value.date === today) return;
  await generateAnalysis();
}

// 单例定时器：每 30 分钟检查一次，跨日或新记录后自动补跑（仅应用运行时）
// ★★★ 2026-10-11：改用可见性感知轮询（utils/visible-polling）——
//   这是"跨日补跑"的低频检查（30 分钟一跳），但仍没理由在标签页切走时唤醒主线程。
//   隐藏时不安排下一次；恢复可见时立即补一次（跨日场景切回来就会补跑，体验更好）。
let dailyAnalysisTimer: (() => void) | null = null;
function startDailyAnalysisScheduler() {
  if (dailyAnalysisTimer) return;
  dailyAnalysisTimer = startVisiblePolling(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (analysis.value && analysis.value.date === today) return;
    ensureDailyAnalysis();
  }, { intervalMs: 30 * 60 * 1000, immediate: false });
}

function buildAnalysisPrompt(stats: any): string {
  const t = stats.today || {};
  const top = (t.topSites || []).map((s: any) => `${s.host}(${s.count}次)`).join('、') || '无';
  const cats = Object.entries(t.categories || {}).map(([k, v]) => `${k}:${v}`).join('、') || '无';
  const recent = (stats.recent || []).slice(0, 8).map((r: any) => r.host).join('、') || '无';
  return `以下是用户今天的网页浏览统计（日期 ${stats.date}）：\n` +
    `- 今日浏览总次数：${t.total ?? 0}，涉及站点数：${t.distinct ?? 0}\n` +
    `- 访问最频繁的站点：${top}\n` +
    `- 站点分类分布：${cats}\n` +
    `- 最近访问：${recent}\n\n` +
    `请据此生成一份「每日浏览分析」，用 JSON 返回，字段为：\n` +
    `{ "summary": "一句话总体概述（中文，30字内）", "suggestion": "一句健康/效率建议（中文，30字内）", "highlights": ["1-3条关键发现（中文短句）"] }`;
}

function parseAnalysis(text: string, stats: any): any {
  const base = {
    topSites: stats.today?.topSites || [],
    categories: stats.today?.categories || {},
    total: stats.today?.total ?? 0,
  };
  try {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      const obj = JSON.parse(m[0]);
      return {
        summary: obj.summary || '',
        suggestion: obj.suggestion || '',
        highlights: Array.isArray(obj.highlights) ? obj.highlights : [],
        ...base,
      };
    }
  } catch { /* ignore */ }
  return { summary: text.slice(0, 120), suggestion: '', highlights: [], ...base };
}

// ── 收藏 ──
function visitBookmark(url: string) {
  urlInput.value = url;
  navigate();
  showBookmarks.value = false;
}

// ── 设置 ──
function onEngineChange(v: string) {
  searchEngine.value = v;
  safeSetString('browser_search_engine', v);
}
function onDefaultProxyChange(v: boolean) {
  defaultProxy.value = v;
  safeSetString('browser_default_proxy', v ? '1' : '0');

}
function addPin() {
  const name = newPinName.value.trim();
  let url = newPinUrl.value.trim();
  if (!name || !url) { ElMessage.warning('请填写名称和网址'); return; }
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  pinned.value.unshift({ name, url });
  safeSetJson('browser_pinned', pinned.value);
  newPinName.value = '';
  newPinUrl.value = '';
  ElMessage.success('已添加');
}
function removePin(i: number) {
  pinned.value.splice(i, 1);
  safeSetJson('browser_pinned', pinned.value);
}
function openFromHistory(url: string) {
  openSite(url);
  showHistory.value = false;
}

// 浏览历史入口：工具栏时钟按钮与「更多」菜单共用
function openHistory() {
  fetchData();
  showHistory.value = true;
}

// ── 密码管理（记住密码）──
interface SavedPassword {
  id: string; host: string; url?: string; name?: string; username: string;
  form_meta?: any; created_at?: number; updated_at?: number;
}
const savedPasswords = ref<SavedPassword[]>([]);

const editingPassword = ref<SavedPassword | null>(null);
const revealedPwd = ref<Record<string, string>>({});
const pwdForm = ref({ name: '', url: '', host: '', username: '', password: '' });

function getAuthHeader(): Record<string, string> {
  // 统一走 api 客户端的头构造：同时补 Authorization 与授权门禁要求的 x-license
  return buildRequestHeaders({ 'Content-Type': 'application/json' });
}

async function callPwdApi(p: string, method = 'GET', body?: any): Promise<any> {
  const res = await fetch('/api/browser' + p, { method, headers: getAuthHeader(), body: body !== undefined ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok || json.error) throw new Error(json.error || `请求失败 (${res.status})`);
  // 仅当响应**没有 data 键**时回落整包；`json.data ?? json` 会把 { data: null } 错包成伪对象
  return json && typeof json === 'object' && 'data' in json ? json.data : json;
}

async function loadSavedPasswords() {
  try {
    const data = await callPwdApi('/passwords') as any[];
    savedPasswords.value = data || [];
  } catch (e: any) {
    ElMessage.error(e?.message || '加载密码失败');
  }
}

function openPasswordManager() {
  loadSavedPasswords();
  showPasswords.value = true;
}

function openPasswordEditor(p: SavedPassword | null) {
  editingPassword.value = p;
  if (p) {
    pwdForm.value = { name: p.name || '', url: p.url || '', host: p.host, username: p.username, password: '' };
  } else {
    let h = '', u = '';
    try { h = new URL(currentUrl.value).host; u = currentUrl.value; } catch {}
    pwdForm.value = { name: '', url: u, host: h, username: '', password: '' };
  }
  showPasswordEditor.value = true;
}

function syncPwdHost() {
  try { pwdForm.value.host = new URL(pwdForm.value.url).host; } catch {}
}

async function savePasswordForm() {
  const f = pwdForm.value;
  if (!f.host || !f.username || !f.password) { ElMessage.warning('域名/用户名/密码为必填项'); return; }
  try {
    if (editingPassword.value) {
      await callPwdApi(`/passwords/${editingPassword.value.id}`, 'PUT', {
        host: f.host, url: f.url, name: f.name, username: f.username, password: f.password,
      });
      ElMessage.success('已更新');
    } else {
      await callPwdApi('/passwords', 'POST', {
        host: f.host, url: f.url, name: f.name, username: f.username, password: f.password,
      });
      ElMessage.success('已保存');
    }
    showPasswordEditor.value = false;
    loadSavedPasswords();
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  }
}

async function revealPassword(p: SavedPassword) {
  try {
    const data = await callPwdApi(`/passwords/${p.id}/reveal`, 'POST') as any;
    revealedPwd.value = { ...revealedPwd.value, [p.id]: data.password };
  } catch (e: any) {
    ElMessage.error(e?.message || '查看失败');
  }
}

async function loginWithPassword(p: SavedPassword) {
  if (!currentUrl.value) { ElMessage.warning('请先在浏览器打开目标登录页'); return; }
  try {
    const data = await callPwdApi(`/passwords/${p.id}/fill`, 'POST', { submit: true }) as any;
    if (data?.loggedIn) ElMessage.success('已登录');
    else ElMessage.warning('已提交登录，但页面仍检测到登录表单，请检查账号或验证码');
  } catch (e: any) {
    ElMessage.error(e?.message || '登录失败');
  }
}

async function deletePassword(p: SavedPassword) {
  try {
    await callPwdApi(`/passwords/${p.id}`, 'DELETE');
    ElMessage.success('已删除');
    loadSavedPasswords();
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

/** 截图当前页（更多菜单）：主进程落盘到系统图片目录，返回路径；成功后复制路径方便粘贴 */
async function captureCurrentPage() {
  const tid = activeTabId.value;
  const api = (window as any).electronAPI?.browserView;
  if (!tid || typeof api?.captureTab !== 'function') {
    ElMessage.warning('请先打开一个网页');
    return;
  }
  let r: any = null;
  try { r = await api.captureTab(tid); } catch (e: any) { r = { error: e?.message || String(e) }; }
  if (r?.error) { ElMessage.warning('截图失败：' + r.error); return; }
  if (!r?.file) return;
  try { await navigator.clipboard?.writeText(r.file); } catch { /* 剪贴板不可用时只提示路径 */ }
  ElMessage.success(`已保存截图：${r.file}（路径已复制）`);
}

/** 选区录屏入口（更多菜单）：状态与启停流程在全局 store —— 聊天输入框截图下拉里也有同一入口，
 *  两处必须共享状态，否则从 A 开始的录制在 B 里停不掉。 */
const screenRecorder = useScreenRecorderStore();

// ── 页内右键菜单 + 划词 AI 浮条（2026-12-20）───────────────────────────
// 择优融入仓库现成实现，不另起炉灶：
//   · 菜单基座样式 = styles/menu.css 的全局 .ctx-menu / .ctx-item / .ctx-sep / .danger
//   · 定位 = composables/useMenuPlacement.placeMenuAfterRender（渲染后按真实尺寸校正；
//     本文件旧的 tab 右键是"猜死 172×206"，靠窗口底部右击会弹到离鼠标很远的地方）
//   · 结构 = components/chat/ChatSidebar.vue 的 Teleport + ul.ctx-menu 写法
//   · 上下文 = 主进程 guest 的 context-menu 事件（linkURL / srcURL / selectionText / isEditable）
//   · 剪贴板 = 主进程 webContents.copy/paste/selectAll（不用 execCommand：宿主 IPC 进来
//     没有用户手势，execCommand 会静默失败）
interface PageCtxState {
  visible: boolean; x: number; y: number; tabId: string;
  linkURL: string; srcURL: string; mediaType: string; selectionText: string;
  isEditable: boolean; canGoBack: boolean; canGoForward: boolean;
}
const pageCtx = ref<PageCtxState>({
  visible: false, x: 0, y: 0, tabId: '', linkURL: '', srcURL: '', mediaType: '',
  selectionText: '', isEditable: false, canGoBack: false, canGoForward: false,
});
const pageCtxEl = ref<HTMLElement | null>(null);

/** 主进程回送的 guest 右键上下文 → 换算成宿主窗口坐标（叠加 <webview> 元素偏移） */
function onGuestContextMenu(tabId: string, ctx: any) {
  if (!ctx || !tabs.value.some(t => t.id === tabId)) return;
  const el = webviewEls.get(tabId) as HTMLElement | undefined;
  const rect = el?.getBoundingClientRect?.();
  // BrowserView 引擎没有宿主元素矩形可用：退化为按主进程坐标显示（仍可用，不阻塞）
  const ox = isWebviewEngine.value ? (rect?.left || 0) : 0;
  const oy = isWebviewEngine.value ? (rect?.top || 0) : 0;
  const pos = {
    visible: true,
    x: Math.round((Number(ctx.x) || 0) + ox),
    y: Math.round((Number(ctx.y) || 0) + oy),
    tabId,
    linkURL: String(ctx.linkURL || ''),
    srcURL: String(ctx.srcURL || ''),
    mediaType: String(ctx.mediaType || ''),
    selectionText: String(ctx.selectionText || '').slice(0, 4000),
    isEditable: !!ctx.isEditable,
    canGoBack: !!ctx.canGoBack,
    canGoForward: !!ctx.canGoForward,
  };
  tabCtx.value.visible = false;
  selBar.value.visible = false;
  pageCtx.value = pos;
  placeMenuAfterRender(pageCtxEl, pos, p => { pageCtx.value = { ...pageCtx.value, x: p.x, y: p.y }; });
}
function hidePageCtx() { if (pageCtx.value.visible) pageCtx.value.visible = false; }

async function guestEdit(op: string) {
  const api = (window as any).electronAPI?.browserView;
  if (typeof api?.guestEdit === 'function') await api.guestEdit(pageCtx.value.tabId, op);
}
async function pageCtxRun(kind: string) {
  const c = pageCtx.value;
  const tab = tabs.value.find(t => t.id === c.tabId);
  hidePageCtx();
  switch (kind) {
    case 'back': void goBack(); break;
    case 'forward': void goForward(); break;
    case 'reload': void refresh(); break;
    case 'open-link-tab': if (c.linkURL) void newTab(c.linkURL); break;
    case 'open-image': if (c.srcURL) void newTab(c.srcURL); break;
    case 'copy-link': await copyText(c.linkURL || tab?.url || ''); break;
    case 'copy-image-url': await copyText(c.srcURL); break;
    case 'copy': void guestEdit('copy'); break;
    case 'cut': void guestEdit('cut'); break;
    case 'paste': void guestEdit('paste'); break;
    case 'select-all': void guestEdit('selectAll'); break;
    case 'ask-ai': askAboutSelection(c.selectionText || ''); break;
    case 'summarize': askAboutSelection(c.selectionText || '', '总结下面这段网页内容，给出要点：'); break;
    case 'translate': askAboutSelection(c.selectionText || '', '把下面这段网页内容翻译成中文（原文是中文则翻译成英文）：'); break;
    case 'annotate': if (!annotationActive.value) void toggleAnnotation(); break;
    case 'save-page': void captureCurrentPage(); break;
    case 'external': void openExternal(); break;
    default: break;
  }
}
async function copyText(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制');
  } catch {
    ElMessage.warning('复制失败，可手动选中地址栏复制');
  }
}

// ── 划词 AI 浮条（对标夸克/豆包的"划词即问"）─────────────────────────
// ★ 为什么值得做：外部评测反复点名侧边栏 AI 的失败模式是"要用户自己复制粘贴过去"
//   （什么值得买 2026-05 汇总 105 篇评测的结论），划词浮条把这一步压成一次点击。
// 坐标来源：guest 里 range.getBoundingClientRect()（与批注注入脚本同一口径，见 main.cjs
// 的 selectionSnapshot/rectOf），再叠加 <webview> 元素在宿主文档中的偏移。
interface SelBarState { visible: boolean; x: number; y: number; text: string; tabId: string }
const selBar = ref<SelBarState>({ visible: false, x: 0, y: 0, text: '', tabId: '' });
const READ_SELECTION_RECT = `(() => {
  try {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed) return null;
    const text = String(sel.toString() || '').trim();
    if (text.length < 2 || text.length > 4000) return null;
    const range = sel.getRangeAt(0);
    const rects = range.getClientRects();
    let visible = false;
    for (let i = 0; i < rects.length; i++) { if (rects[i].width > 0 && rects[i].height > 0) { visible = true; break; } }
    if (!visible) return null;
    const r = range.getBoundingClientRect();
    return { text: text, left: r.left, top: r.top, bottom: r.bottom, width: r.width };
  } catch (e) { return null; }
})()`;
let selBarTimer: ReturnType<typeof setTimeout> | null = null;

async function onViewportMouseUp() {
  if (!isElectron || !isWebviewEngine.value) return;
  if (inputLocked.value) return;                       // agent 接管期间不弹（避免抢焦点）
  if (selBarTimer) clearTimeout(selBarTimer);
  selBarTimer = setTimeout(async () => {
    selBarTimer = null;
    const tabId = activeTabId.value;
    const tab = tabs.value.find(t => t.id === tabId);
    if (!tabId || !tab || !isRealPageUrl(tab.url)) { selBar.value.visible = false; return; }
    const api = (window as any).electronAPI?.browserView;
    if (!api?.action) return;
    let r: any = null;
    try { r = await api.action(tabId, 'run_script', { script: READ_SELECTION_RECT }); } catch { return; }
    const box = r && !r.error ? r.result : null;
    if (!box || !box.text) { selBar.value.visible = false; return; }
    const el = webviewEls.get(tabId) as HTMLElement | undefined;
    const rect = el?.getBoundingClientRect?.();
    const ox = rect?.left || 0, oy = rect?.top || 0;
    const vp = viewportRef.value?.getBoundingClientRect?.();
    const x = Math.round(ox + Number(box.left || 0) + Number(box.width || 0) / 2);
    const y = Math.round(oy + Number(box.top || 0) - 8);
    // 顶部放不下就翻到选区下方（与 placeMenuNear 同一取向，但这里按浮条自身高度估）
    const flip = y - 44 < (vp?.top || 0);
    const yy = flip ? Math.round(oy + Number(box.bottom || 0) + 8) : y;
    selBar.value = { visible: true, x: Math.max((vp?.left || 0) + 96, Math.min(x, (vp?.right || innerWidth) - 96)), y: yy, text: String(box.text), tabId };
  }, 160);
}
function hideSelBar() { if (selBar.value.visible) selBar.value.visible = false; }

/** 把选区交给页面对话（AI 侧栏）——自动展开侧栏，不要求用户复制粘贴 */
function askAboutSelection(text: string, prefix = '') {
  const sel = String(text || '').trim();
  const tabId = activeTabId.value;
  const tab = tabs.value.find(t => t.id === tabId);
  if (!tab) { ElMessage.info('先打开一个网页'); return; }
  setPageChatOpen(true);
  hideSelBar();
  const q = (prefix ? prefix + '\n\n' : '') + (sel ? `【选中内容】\n${sel}` : `【当前页面】${tab.title || tab.url}`);
  void pageChat.send({ tabId, tab, question: q } as any);
}

// ★ 位置约束（勿上移）：本块有 setup 期立即执行的 watch(activeTabId, ...) 与
//   对象字面量 BROWSER_COMMANDS，必须排在 storeToRefs 解构（tabs/activeTabId/urlInput）
//   之后；放前面会在 setup 里访问尚未初始化的 const ⇒ ReferenceError(TDZ)，
//   整个浏览器面板挂载失败、页面空白（2026-12-20 CDP 实测踩过）
// ── Chrome 化快捷键（2026-12-20，P0 普通浏览器基线）────────────────────
// 两条来源、一个执行器：
//   ① 焦点在应用外壳（工具栏/地址栏/标签条）→ 这里的 onShellKeydown 直接命中；
//   ② 焦点在**网页里** → 渲染层根本收不到按键（guest 是独立 webContents），
//      由主进程在 guest 上拦下后回送命令（main.cjs attachBrowserChromeShortcuts
//      → preload.browserView.onChromeShortcut）。此前"浏览器没有快捷键"的真因就是这个。
// ★ 映射表与主进程 mapBrowserChromeShortcut 同判据；主进程那份是 guest 侧唯一入口，
//   这里只是宿主侧焦点的等价补齐，二者都落到 applyBrowserCommand，不分叉实现。
function mapHostShortcut(e: KeyboardEvent): string {
  const key = String(e.key || '').toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (key === 'f5') return e.ctrlKey || e.shiftKey ? 'reload-bypass-cache' : 'reload';
  if (!mod) {
    if (e.altKey && key === 'arrowleft') return 'back';
    if (e.altKey && key === 'arrowright') return 'forward';
    return '';
  }
  if (e.altKey) return '';
  if (key === 'r') return e.shiftKey ? 'reload-bypass-cache' : 'reload';
  if (key === 't') return e.shiftKey ? 'restore-tab' : 'new-tab';
  if (key === 'w') return 'close-tab';
  if (key === 'l' || key === 'k') return 'focus-address';
  if (key === 'd') return 'bookmark';
  if (key === 'h' && !e.shiftKey) return 'history';
  if (key === 'f' && !e.shiftKey) return 'find';
  if (key === 'delete' && e.shiftKey) return 'clear-cache';
  if (key === 'tab') return e.shiftKey ? 'prev-tab' : 'next-tab';
  if (key >= '1' && key <= '9') return `switch-tab:${key}`;
  return '';
}

/** 已关闭标签栈（Ctrl+Shift+T 重开）：面板生命周期内有效，最多留 10 条 */
const closedTabs: { url: string; title: string }[] = [];

function focusAddressBar() {
  // 焦点在网页里时先让 guest 交还焦点，否则 input.focus() 抢不过来
  try { webviewEls.get(activeTabId.value)?.blur?.(); } catch { /* ignore */ }
  const el = urlInputRef.value as HTMLInputElement | null;
  if (!el) return;
  el.focus();
  el.select();
  omniboxEngaged.value = true;
}

function selectTabByIndex(n: number) {
  const list = tabs.value;
  if (!list.length) return;
  const t = n >= 9 ? list[list.length - 1] : list[Math.min(n - 1, list.length - 1)];
  if (t) void switchTab(t.id);
}
function cycleTab(dir: 1 | -1) {
  const list = tabs.value;
  if (list.length < 2) return;
  const i = Math.max(0, list.findIndex(t => t.id === activeTabId.value));
  void switchTab(list[(i + dir + list.length) % list.length].id);
}

function restoreClosedTab() {
  const last = closedTabs.pop();
  if (!last || !last.url) { ElMessage.info('没有可恢复的标签页'); return; }
  void newTab(last.url);
}

/** 强制刷新（绕过缓存）：与 refresh 的区别只在 reload 的第二参 */
async function refreshBypassCache() {
  if (!currentUrl.value) return;
  clearBrowserLoadError(activeTabId.value);
  if (!isElectron) { iframeKey.value++; loading.value = true; return; }
  loading.value = true;
  try {
    await (window as any).electronAPI.browserView.reload(activeTabId.value, true);
  } catch (e) {
    console.warn('[browser] 强制刷新失败', e);
  }
}

async function stopLoad() {
  if (isElectron) {
    try { await (window as any).electronAPI?.browserView?.stop?.(activeTabId.value); } catch { /* ignore */ }
  }
  // 事件驱动收尾（无常驻节拍器，见 stale-run-sweep 守门测试）：把转圈停掉、不报错误
  forceFinishLoading('用户停止加载');
}

const clearingCache = ref(false);
/** 快捷键总览（⋮ → 键盘快捷键…）：与 applyBrowserCommand 同源，不做第二份口径 */
const showShortcutsDialog = ref(false);
const BROWSER_SHORTCUTS: Array<{ group: string; items: Array<[string, string]> }> = [
  {
    group: '标签页',
    items: [
      ['Ctrl T', '新建标签页'],
      ['Ctrl W', '关闭当前标签页'],
      ['Ctrl Shift T', '重新打开刚关闭的标签页'],
      ['Ctrl Tab / Ctrl Shift Tab', '下一个 / 上一个标签页'],
      ['Ctrl 1 – Ctrl 8', '切到第 N 个标签页'],
      ['Ctrl 9', '切到最后一个标签页'],
    ],
  },
  {
    group: '页面',
    items: [
      ['Ctrl L（或 Ctrl K）', '聚焦地址栏'],
      ['Ctrl R / F5', '重新加载'],
      ['Ctrl Shift R / Ctrl F5', '清空缓存并重新加载'],
      ['Ctrl F', '页内查找（Enter 下一个，Shift+Enter 上一个）'],
      ['Ctrl D', '收藏此页'],
      ['Ctrl H', '浏览历史'],
      ['Alt ← / Alt →', '后退 / 前进'],
      ['Ctrl + / Ctrl − / Ctrl 0', '放大 / 缩小 / 重置缩放'],
      ['Esc', '收起全屏实况、关闭页内查找'],
    ],
  },
  {
    group: '数据',
    items: [
      ['Ctrl Shift Delete', '清理缓存（只清 HTTP 缓存，登录状态不受影响）'],
    ],
  },
];
/**
 * 清理浏览器缓存（Ctrl+Shift+Del）：**只清 HTTP 缓存，登录态一律不动**。
 * ★ 刻意不在清理后自动重载页面：主进程注释实证 clearCache 与页面加载并发会中止加载
 *   （ERR_ABORTED -3 → 黑屏）。用户要重载自己按刷新，行为可控且不引入并发窗口。
 */
async function clearBrowserCache() {
  if (!isElectron) { ElMessage.info('网页版运行在服务器上，没有本机缓存可清理'); return; }
  if (clearingCache.value) return;
  const api = (window as any).electronAPI?.browserView;
  // 诚实失败：主进程是旧版本（改动后未重启）时这个通道不存在，不能报"已清理"骗用户。
  if (typeof api?.clearCache !== 'function') {
    ElMessage.warning('清理缓存通道未生效：需要重启言智后重试');
    return;
  }
  clearingCache.value = true;
  try {
    const r: any = await api.clearCache(browserPartition.value);
    if (r && r.ok === false) throw new Error(r.error || '清理失败');
    ElMessage.success('已清理浏览器缓存，登录状态未受影响');
  } catch (e: any) {
    ElMessage.error('清理缓存失败：' + (e?.message || String(e)));
  } finally {
    clearingCache.value = false;
  }
}

// ── 页内查找（Ctrl+F，Chrome 同款）──
const findOpen = ref(false);
const findText = ref('');
const findCase = ref(false);
const findHits = ref(0);
const findActive = ref(0);
const findInputRef = ref<HTMLInputElement>();
const urlInputRef = ref<HTMLInputElement>();
const findCountText = computed(() => {
  if (!findText.value) return '';
  if (!findHits.value) return '无匹配';
  return `${findActive.value || 1} / ${findHits.value}`;
});
let findDebounce: ReturnType<typeof setTimeout> | null = null;

function openFind() {
  findOpen.value = true;
  nextTick(() => { findInputRef.value?.focus(); findInputRef.value?.select(); });
}
function closeFind() {
  findOpen.value = false;
  findText.value = '';
  findHits.value = 0;
  findActive.value = 0;
  if (isElectron) {
    try { void (window as any).electronAPI?.browserView?.stopFind?.(activeTabId.value); } catch { /* ignore */ }
  }
}
async function runFind(findNext: boolean) {
  if (!isElectron) return;
  const api = (window as any).electronAPI?.browserView;
  if (!api?.findInPage) return;
  try {
    const r: any = await api.findInPage(activeTabId.value, findText.value, {
      forward: true, matchCase: findCase.value, findNext,
    });
    if (r && r.ok) { findHits.value = Number(r.matches) || 0; findActive.value = Number(r.activeMatch) || 0; }
  } catch { /* 页面未就绪/正在导航，下一次输入会再试 */ }
}
function stepFind(forward: boolean) {
  if (!findText.value) { findInputRef.value?.focus(); return; }
  if (!isElectron) { ElMessage.info('页内查找需要桌面版浏览器'); return; }
  const api = (window as any).electronAPI?.browserView;
  if (!api?.findInPage) return;
  void (async () => {
    try {
      const r: any = await api.findInPage(activeTabId.value, findText.value, {
        forward, matchCase: findCase.value, findNext: true,
      });
      if (r && r.ok) { findHits.value = Number(r.matches) || 0; findActive.value = Number(r.activeMatch) || 0; }
    } catch { /* 导航中忽略本次跳转 */ }
  })();
}
function toggleFindCase() {
  findCase.value = !findCase.value;
  if (findText.value) void runFind(false);
}
watch(findText, () => {
  if (!findOpen.value) return;
  if (findDebounce) clearTimeout(findDebounce);
  findDebounce = setTimeout(() => { findDebounce = null; void runFind(false); }, 200);
});
// 切标签/关查找时不要把上一页的命中数留着显示
watch(activeTabId, () => { hideSelBar(); if (findOpen.value) { findHits.value = 0; findActive.value = 0; if (findText.value) void runFind(false); } });

const BROWSER_COMMANDS: Record<string, () => void> = {
  'new-tab': () => { void newTab(); },
  'close-tab': () => { if (activeTabId.value) void closeTab(activeTabId.value); },
  'restore-tab': restoreClosedTab,
  'focus-address': focusAddressBar,
  'reload': () => { void refresh(); },
  'reload-bypass-cache': () => { void refreshBypassCache(); },
  'back': () => { void goBack(); },
  'forward': () => { void goForward(); },
  'next-tab': () => cycleTab(1),
  'prev-tab': () => cycleTab(-1),
  // Ctrl+D 与「⋮ → 收藏此页」同一入口（不另造一套收藏逻辑）
  'bookmark': openBookmarkEditor,
  'history': openHistory,
  'find': () => openFind(),
  'clear-cache': () => { void clearBrowserCache(); },
};

/** 浏览器级快捷键统一执行器（两条焦点路径共用） */
async function applyBrowserCommand(cmd: string): Promise<void> {
  if (!cmd) return;
  if (cmd.startsWith('switch-tab:')) { selectTabByIndex(Number(cmd.slice(11)) || 1); return; }
  const fn = BROWSER_COMMANDS[cmd];
  if (fn) { fn(); return; }
}

/**
 * ★ 文档级快捷键（2026-12-20 真机实测补）：只监听 shell 元素是不够的 ——
 *   刚进页面/点空白处时焦点在 body，keydown 冒泡路径**不经过** shell，
 *   于是"按 Ctrl+T 没反应"。Chrome 的快捷键是窗口级的，这里对齐：
 *   本面板**可见**时，在 document 上兜住浏览器级命令。
 * ★ 三道闸门，避免误伤别的界面：
 *   ① 面板必须真的可见（preview 收起时 offsetParent 为 null，不与 /browser 实例互抢）；
 *   ② 焦点在浏览器**外**的可编辑元素（聊天输入框/表单）→ 不抢用户的 Ctrl+W 之类；
 *   ③ shell 内部的键由 onShellKeydown 先处理并 stopPropagation，这里天然收到的是外层事件，
 *      不会重复执行（冒泡顺序：target → shell → document）。
 */
/**
 * 本面板实例当前是否可见（文档级快捷键的闸门）。
 * ★ 必须以 **shell 根元素**判定，不能用 viewportRef：起始页（showHome）时 viewport 是
 *   `v-show=false`（offsetParent 为 null），而"刚打开浏览器、还没导航"恰恰是最需要
 *   Ctrl+T/L/F 的时候 —— 2026-12-20 真机实测踩过：闸门挂在 viewport 上导致空标签页时快捷键全失效。
 * ★ 用 closest 而不是全局 querySelector：preview 与 /browser 两实例并存时只认自己那棵子树。
 */
function browserPanelVisible(): boolean {
  const el = viewportRef.value as HTMLElement | null;
  const shell = (el?.closest('.browser-shell') || el) as HTMLElement | null;
  return !!shell && shell.offsetParent !== null;
}
function onBrowserDocKeydown(e: KeyboardEvent) {
  const cmd = mapHostShortcut(e);
  if (!cmd) return;
  if (!browserPanelVisible()) return;
  const shellEl = (viewportRef.value as HTMLElement | null)?.closest('.browser-shell') as HTMLElement | null;
  const inside = !!(shellEl && e.target instanceof Node && shellEl.contains(e.target));
  if (!inside) {
    const t = e.target as HTMLElement | null;
    const editable = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (editable) return;
  }
  e.preventDefault();
  e.stopPropagation();
  void applyBrowserCommand(cmd);
}

function onMenuCommand(cmd: string) {
  // Chrome 化入口（2026-12-20）：菜单项与快捷键共用同一个执行器（applyBrowserCommand），
  // 这里只做「菜单命令名 → 浏览器命令名」的改名，杜绝"菜单能用、快捷键另套行为"。
  const SHORTCUT_CMDS: Record<string, string> = {
    'new-tab': 'new-tab',
    'restore-tab': 'restore-tab',
    'close-tab': 'close-tab',
    'refresh': 'reload',
    'refresh-bypass': 'reload-bypass-cache',
    'find': 'find',
    'focus-address': 'focus-address',
    'clear-cache': 'clear-cache',
  };
  const mapped = SHORTCUT_CMDS[cmd];
  if (mapped) { void applyBrowserCommand(mapped); return; }
  if (cmd === 'shortcuts') showShortcutsDialog.value = true;
  // 从工具栏撤下的入口，行为逐字不变（等价入口，不是新功能）
  else if (cmd === 'home') goHome();
  else if (cmd === 'immersive') toggleImmersive();
  else if (cmd === 'capture') void captureCurrentPage();
  else if (cmd === 'record') void screenRecorder.toggle();
  else if (cmd === 'history') openHistory();
  else if (cmd === 'passwords') openPasswordManager();
  else if (cmd === 'settings') showSettings.value = true;
  else if (cmd === 'extensions') openSettingsDrawer('extensions');
  else if (cmd === 'bookmarks') showBookmarks.value = true;
  else if (cmd === 'toggleBookmarksBar') toggleBookmarksBar();
  // 窄面板时工具栏上被收起的入口（@container ≤560 隐藏），行为与工具栏按钮完全一致
  else if (cmd === 'fullscreen') toggleExpanded();
  else if (cmd === 'bookmark') openBookmarkEditor();
  else if (cmd === 'highlight') toggleHighlight();
  else if (cmd === 'annotation') toggleAnnotation();
  else if (cmd === 'annotStyle') startAnnotationMode('style');
  else if (cmd === 'external') openExternal();
  else if (cmd === 'zoom-in') zoomIn();
  else if (cmd === 'zoom-out') zoomOut();
  else if (cmd === 'zoom-reset') resetZoom();
}

onMounted(async () => {
  // ★★★ 2026-10-11 修复「pageAgent 完全失效 + 浏览器停在主页 + wc=NULL(8s 超时）」：
  //   `componentAlive` 是**模块级**变量（L1156），`onUnmounted` 会把它置 false，
  //   但此前 `onMounted` **没有重置回 true**。后果：组件第 2 次挂载（切会话 / 切路由 /
  //   预览面板重挂）后，所有 `aliveGuard(...)` 包装的监听器**全部短路**（`if (componentAlive)`
  //   恒 false）⇒ `onTabCreated` 永不执行 ⇒ 主进程广播的 tab 建不出 `<webview>` 壳
  //   ⇒ `waitForGuest` 必超时（日志铁证：`wc=NULL(8s 超时)`，且 tab 号跳格 1→2→4）
  //   ⇒ 浏览器停在主页（无 tab 无 url）、pageAgent 所有动作失败。
  //   ⇒ 每次挂载必须重置。**这是本次 pageAgent 失效的决定性根因。**
  componentAlive = true;
  // 文档级浏览器快捷键（窗口级效果，对齐 Chrome）：注册在任何 await 之前，
  // 与 IPC 注册同一原则——初始化失败也不能让快捷键失踪。卸载时对称移除。
  try { document.addEventListener('keydown', onBrowserDocKeydown); } catch { /* ignore */ }

  // ★★★ 2026-10-11 重排：**监听器注册提到所有 await 之前**（消除 wc=NULL(8s) 的结构性隐患）。
  //   原位置在 await newTab()/switchTab()、fetchData() 之后 —— 任一步抛异常/挂起都会让
  //   后面 11 个 on* 注册**全部跳过** ⇒ onTabCreated 未注册 ⇒ 主进程广播无人接 ⇒ 8s 超时
  //   ⇒ 浏览器停在主页、pageAgent 全挂。
  //   ⇒ 提前到 componentAlive = true 之后立刻注册，**与后续任何初始化成败解耦**。
  // Electron 桌面端：注册 BrowserView 导航/加载回调 + 启动 ResizeObserver 同步 bounds
  if (isElectron) {
    const api = (window as any).electronAPI;
    // 扩展工具条：初次拉取 + 订阅 setBadgeText/setIcon 等运行时更新
    const extApi = api.extensions;
    // P5 灰度：shadow/off 模式下隐藏工具条与「扩展管理」入口（不阻塞后面的监听器注册）
    if (extApi?.mode) {
      extApi.mode().then((m: any) => {
        if (m?.mode && m.mode !== 'on') {
          extensionsHidden.value = true;
          extensionActions.value = [];
        }
      }).catch(() => { /* ignore */ });
    }
    if (extApi?.actions) {
      void loadExtensionActions();
      trackIpc(extApi.onActionUpdated?.(aliveGuard((state: any) => {
        if (!extensionsHidden.value) applyExtensionAction(state);
      })));
    }
    // 截图临时点亮非激活 webview
    trackIpc(api.browserView.onCaptureVisible?.(aliveGuard((tid: string, visible: boolean) => {
      captureVisibleTabs.value = { ...captureVisibleTabs.value, [tid]: !!visible };
    })));
    // 监听 BrowserView 导航事件，同步地址栏 URL（带 tabId）
    // 导航/标题统一走 applyNavigated / applyTitle（webview 元素事件也复用同一套，避免两份漂移）
    trackIpc(api.browserView.onNavigated(aliveGuard((tid: string, url: string) => applyNavigated(tid, url))));
    // ★ 页面 HTML 全屏联动（H5 游戏/视频自带「全屏」按钮）：guest 触发全屏时自动进入
    //   「全屏实况」（隐藏 chrome + OS 全屏），页面退出全屏时若本轮是自动带入的则随之收起。
    //   用户手动展开（htmlFsAuto=false）时页面退出全屏不动全屏实况。webview 引擎走
    //   onWebviewReady 里的元素事件，共用 onGuestHtmlFullscreen 这一份实现。
    if (api.browserView.onHtmlFullscreen) {
      trackIpc(api.browserView.onHtmlFullscreen(aliveGuard((_tid: string, on: boolean) => {
        onGuestHtmlFullscreen(on);
      })));
    }
    // guest 持有键盘焦点时渲染层收不到按键：主进程转发的 Esc 在展开态收起全屏实况
    if (api.browserView.onHostEsc) {
      trackIpc(api.browserView.onHostEsc(aliveGuard(() => {
        if (browserExpanded.value) toggleExpanded();
      })));
    }
    // 网页 window.open / target=_blank：主进程在 partition 上拦截后转成此事件，
    // 统一在应用内新标签页打开，弹窗不会逃逸成系统窗口
    trackIpc((window as any).electronAPI?.onOpenTab?.(aliveGuard((url: string, scope?: string) => {
      if (!url) return;
      // 只接管归属自己空间的弹窗：主进程按"发起弹窗的 guest 属于哪个 tab"标注 scope，
      // 避免对话页预览与 /browser 独立页同时各开一个 tab（"点一下开出俩"的主因之一）。
      // ★ 2026-10-15：浏览器是**应用级单例**，scope 固定 'preview'；裸 preview 与
      //   任意 preview:*（升级前遗留 tab 的 scope 标签）视为同一空间，用同一判定。
      // scope 标注滞后时退而求其次：本面板正可见就接管（用户看得见的地方优先），
      // 既不归属本空间、又不可见，就不抢这个弹窗。
      const mine = !scope || scope === browserScope || isSamePreviewFamily(scope, browserScope);
      if (!mine && !shouldBeVisible.value) return;
      // 去重：同一次点击会被 session 级 + guest 级两个 handler 重复投递，
      // 且面板反复挂载留下的旧监听器也会各消费一次（不挡就是"一下开 5 个"）。
      if (!claimPopup(url)) return;
      newTab(url);
    })));
    // agent 首次 navigate：主进程广播"在某 scope 打开 URL"——若面板仍停主页(无 <webview>)由此把它真正打开
    trackIpc((window as any).electronAPI?.onForceOpen?.(aliveGuard((url: string, scope?: string, tabId?: string | null) => {
      // ★ 诊断日志（排障用，非用户可见提示）：forceOpen 是否到达本面板、命中哪个分支
      console.log(`[BrowserPanel] onForceOpen url=${url} scope=${scope} tabId=${tabId} myScope=${browserScope} alive=${componentAlive}`);
      // ★★★ scope 匹配放宽（「执行面直连化」，2026-10-10）：
      //   主进程此刻广播的 scope 可能是**本会话锚定 tab 的 scope**（旧版 `preview:<convId>`，
      //   或存量 tab 的旧标签）；2026-10-15 起面板 browserScope 固定 'preview'（应用级单例）。
      //   ⇒ 用 isSamePreviewFamily 统一判定：严格相等，或同属 preview 家族。
      const sameScope = !scope || scope === browserScope || isSamePreviewFamily(scope, browserScope);
      if (!sameScope) return; // 只接管归属自己空间的导航
      if (!url) return;
      // ★ 同站复用路径（2026-10-13）：主进程检测到已有 tab 在同 host+path 时，
      //   传来的 tabId 就是**既有 tab** —— 已有壳就切过去导航，没壳才补建。
      //   （切过去后 openSite 的"当前已在目标页"短路由 switchTab 后的 URL 判断处理。）
      if (tabId && tabs.value.some(t => t.id === tabId) && tabId !== activeTabId.value) {
        switchTab(tabId).then(() => openSite(url)).catch(() => openSite(url));
        return;
      }
      if (currentUrl.value === url) return;        // 已在目标页，不重复导航
      // ★★★ 主进程指定了目标 tabId —— **必须用这个 id 建壳**（2026-10-10 根因修复）。
      //
      //   现场：agent 首次 navigate 时主进程自建 tab（`createBrowserTab` → `tab-N`）并
      //   `waitForGuest('tab-N', 8000)` 等渲染层把 guest 注册进来。而此前这里对
      //   「tabs 里**没有** tab-N」的情况直接 `openSite(url)` → `navigate()` 用的是
      //   面板**自己的** activeTabId ⇒ 面板给另一个 id 建了 webview，
      //   主进程等的是 tab-N，**永远等不到** → 8s 超时 → `wc=null` → `loadURL` 抛错。
      //   ⇒ 表现：只要预览面板已存在，agent 的第一次浏览器导航 100% 失败（用户实报）。
      //   ⇒ 修法：没有壳就用主进程给的 id **补一个壳**（不再调 createTab —— 主进程已经建好了，
      //     再建一个只会多出孤儿 tab），切过去再导航，两侧 id 才对齐。
      if (tabId && !tabs.value.some(t => t.id === tabId)) {
        tabs.value.push({
          id: tabId, url: '', srcUrl: '', title: '', loading: false, urlInput: '',
          history: [], histIndex: -1, pageZoom: 1, canBack: false, canForward: false,
        });
      }
      // ★ 主进程指定了目标 tabId（agent 在既有 tab 上导航）→ 切到该 tab 再导航，
      //   避免内容落到面板当前激活的**别的** tab 上（"导航了但看不到"）。
      if (tabId && tabs.value.some(t => t.id === tabId) && tabId !== activeTabId.value) {
        switchTab(tabId).then(() => openSite(url)).catch(() => openSite(url));
        return;
      }
      openSite(url);
    })));
    // 主进程在渲染层重载完成（did-finish-load）后的"重认领"通知：
    // did-start-navigation 兜底会摘除全部 BrowserView，恢复依赖渲染层重挂链路；
    // 若 BrowserPanel 已挂载但占位尺寸无变化、ResizeObserver 不再触发，会一直停在
    // 摘除态（黑屏/首页占位）。这里收到通知后强制重跑一次可见性闸门补齐最后一环。
    trackIpc(api.browserView.onResync?.(aliveGuard(() => {
      nextTick(() => { if (shouldBeVisible.value) syncBrowserViewBounds(true); });
    })));
    // 监听页面加载完成事件（带 tabId）
    trackIpc(api.browserView.onLoaded(aliveGuard(async (tid: string, _url: string) => {
      if (tid !== activeTabId.value) return;
      clearBrowserLoadError(tid);
      loading.value = false;
      if (activeTab.value) activeTab.value.loading = false;
      // 页面加载完成后注入滚动条主题样式（导航到新页面会重置，需重新注入）
      applyElectronScrollbarTheme();
      // 跨源导航/崩溃重载会重置页面缩放：以主进程 entry.zoomFactor 校正 UI 百分比，
      // 保证显示与真实缩放一致（不再依赖可能陈旧的 tab.pageZoom）。
      if (isElectron) {
        try {
          const z = await (window as any).electronAPI.browserView.getZoomFactor(tid);
          if (typeof z === 'number' && z > 0) {
            pageZoom.value = +z.toFixed(2);
            if (activeTab.value) activeTab.value.pageZoom = pageZoom.value;
          }
        } catch { /* ignore */ }
      }
    })));
    // 渲染进程崩溃且自动重载超过上限（主进程 CRASH_RELOAD_LIMIT=3）：
    // 只收尾 loading 状态，避免转圈不停。不新增任何可见 UI。
    trackIpc(api.browserView.onCrashed?.(aliveGuard((tid: string, reason: string) => {
      if (tid !== activeTabId.value) return;
      loading.value = false;
      if (activeTab.value) activeTab.value.loading = false;
      setBrowserLoadError(tid, {
        kind: 'crash',
        description: String(reason || ''),
      });
      console.warn('[BrowserPanel] 页面渲染进程崩溃且自动重载已达上限：', reason);
    })));
    trackIpc(api.browserView.onLoadFailed?.(aliveGuard((tid: string, error: BrowserLoadError) => {
      onBrowserLoadFailed(tid, error);
    })));
    // 非 UI 路径（pageAgent 工具 / 页面 window.close）关闭当前 tab 时，主进程自行顶替并广播。
    // activeTabId 已一致则忽略（幂等）：UI 路径下渲染层自身也会顶替，避免两次 switchTab 抖动。
    trackIpc(api.browserView.onTabActivated?.(aliveGuard((tid: string) => {
      if (tid === activeTabId.value) return;
      if (!tabs.value.some(t => t.id === tid)) return; // 渲染层没有该 tab 壳，无从切换
      switchTab(tid).catch(() => { /* ignore */ });
    })));
    // Chrome 化快捷键（guest 焦点路径）：主进程在网页里拦到的按键回送命令，
    // 按 tabId 归属只让持有该 tab 的面板实例响应（preview 与 /browser 并存时不互抢）。
    trackIpc(api.browserView.onChromeShortcut?.(aliveGuard((tid: string, cmd: string) => {
      if (!cmd) return;
      if (tid && !tabs.value.some(t => t.id === tid)) return;
      void applyBrowserCommand(cmd);
    })));
    // 页内右键：主进程把 guest 的 context-menu 上下文送上来（按 tabId 归属，两实例不互抢）
    trackIpc(api.browserView.onContextMenu?.(aliveGuard((tid: string, ctx: any) => onGuestContextMenu(tid, ctx))));
    // 主进程兜底自建 tab（ensureActiveTab 超时自建）→ 补建 tab 壳。
    // 没有这步渲染层"无壳即忽略"，pageAgent 导航发生在主进程但预览面板毫无变化（导航黑洞）。
    // 按空间过滤：主进程广播带 scope，只认本空间的 tab，避免两边 tab 列表串扰。
    trackIpc(api.browserView.onTabCreated?.(aliveGuard((tid: string, url: string | null, scope?: string, background?: boolean) => {
      // ★ 诊断日志（排障命门，非用户可见）：确认主进程广播是否到达本面板、各闸门取值。
      //   `wc=NULL(8s 超时)` 时要能一眼看出是"回调没到"还是"被 scope/去重挡了"。
      console.log(`[BrowserPanel] onTabCreated tid=${tid} url=${url} scope=${scope} myScope=${browserScope} alive=${componentAlive} 已有=${tabs.value.some(t => t.id === tid)}`);
      // page 空间只收明确标记为 page 的 tab；preview 空间收 preview 及未标记（旧主进程兼容）
      // ★★★ scope 匹配放宽（「执行面直连化」，2026-10-10）：主进程 `new_tab` 分支广播的是**裸
      //   `'preview'`**（见 main.cjs 的 new_tab case），而存量 tab/旧调用的 scope 标签可能是
      //   `preview:<convId>` —— 严格相等会**静默漏掉** ⇒ 渲染层不补壳 ⇒ 主进程 waitForGuest
      //   必超时（"8s 内未建出页面"）。与 `onForceOpen` 同一口径放宽（isSamePreviewFamily）。
      const belong = scope || 'preview';
      const sameScope = belong === browserScope || isSamePreviewFamily(belong, browserScope);
      if (!sameScope) { console.log(`[BrowserPanel] onTabCreated 被 scope 挡：belong=${belong} myScope=${browserScope}`); return; }
      // ★★★ 2026-10-29：**壳存在 ≠ guest 活着**。此前一律"已存在就跳过"，于是 guest 死掉
      //   （渲染进程崩溃 / 休眠 / 被重载拖到无响应）的 tab 永远拿不回 webview：
      //   主进程每次 navigate 都会重播 tabCreated（attempt 1..6），六次全被跳过 →
      //   `自建后等待 guest: wc=NULL(30s 超时)` → navigate 失败、页面停在加载态。
      //   ⇒ 按 guest 存活判定：活着才跳过；死了就换一个全新 webview（保 tab 壳、保 url/历史）。
      if (tabs.value.some(t => t.id === tid)) {
        if (isGuestAlive(tid)) { console.log(`[BrowserPanel] onTabCreated 已存在且 guest 存活，跳过：${tid}`); return; }
        console.log(`[BrowserPanel] onTabCreated 壳在但 guest 已死，重建 webview：${tid}`);
        void reviveGuest(tid, url || undefined);
        return;
      }
      tabs.value.push({
        id: tid, url: url || '', srcUrl: url || '', title: '', loading: false, urlInput: url || '',
        history: url ? [url] : [], histIndex: url ? 0 : -1, pageZoom: 1, canBack: false, canForward: false,
        // ★ 后台流的工作页：打标（标签栏显示"后台"），并让下面**不抢用户当前视图**
        background: !!background,
      });
      // ★★★ 2026-10-15（后台标签页）：**后台流建的页不切过去** —— 否则"两个 pageAgent 并行"
      //   会把用户正在看的页面顶掉（这正是验收口径 #2「不抢焦点」要拦的事）。
      //   唯一的例外：本面板当前**没有任何活动页** —— 那时切过去反而对（否则面板空着、用户看不到东西）。
      //   页照常挂载（`v-for="t in tabs"` → `<webview>` 建壳并运行），只是不占视野。
      if (!background || !activeTabId.value) activeTabId.value = tid;
      else console.log(`[BrowserPanel] onTabCreated 后台页不切视图：tab=${tid}（当前 active=${activeTabId.value}）`);
      console.log(`[BrowserPanel] onTabCreated 已建壳 tab=${tid} tabs=${tabs.value.length} active=${activeTabId.value} background=${!!background} isWebviewEngine=${isWebviewEngine.value}`);
    })));
    // ★ tab 关闭广播（2026-10-09）：agent 关 tab / 任务收尾自动收拾时摘除 tab 壳。
    //   此前 webview 引擎下 agent 的 close_tab 只删主进程 meta，渲染层残留幽灵壳。
    //   幂等：不认识/已移除的 tabId 直接忽略。激活位切换由本处兜底 + 主进程 tabActivated 驱动。
    trackIpc(api.browserView.onTabClosed?.(aliveGuard((tid: string) => {
      const idx = tabs.value.findIndex(t => t.id === tid);
      if (idx < 0) return;
      tabs.value.splice(idx, 1);
      pageChat.dropTab(tid);   // agent/主进程关掉 tab → 该页面对话一并清除（幂等：不认识就 no-op）
      if (activeTabId.value === tid) {
        activeTabId.value = tabs.value[0]?.id || '';
        const next = activeTabId.value;
        if (next) switchTab(next).catch(() => { /* ignore */ });
      }
    })));
    // ★ 内存回收（2026-10-19）：主进程不再关 tab，只广播休眠。这里保留 tab 壳、销毁 <webview>；
    //   切回该 tab 时由 switchTab 清标记并重载 url；agent 动作则由 tabResume 在后台重建。
    trackIpc(api.browserView.onTabSuspended?.(aliveGuard((tid: string, url: string) => {
      // ★ 游戏窗的页一律保活，主进程不该发休眠；收到说明是旧消息/竞态，忽略以免误标休眠
      if (browserScope === 'game') return;
      const tab = tabs.value.find(t => t.id === tid);
      if (!tab || !isWebviewEngine.value) return;
      if (url) { tab.url = url; tab.srcUrl = url; }
      tab.suspended = true;
    })));
    trackIpc(api.browserView.onTabResume?.(aliveGuard((tid: string) => {
      const tab = tabs.value.find(t => t.id === tid);
      if (!tab || !isWebviewEngine.value) return;
      if (tab.url) tab.srcUrl = tab.url;
      tab.suspended = false;
    })));
    // 页面 title 变化 → 更新 tab 标题（真实网站名而非 URL）+ 对话页 browser tab 名
    // 对话页 tab chip 名称只由 preview 空间实例更新（page 空间的网页标题不牵连对话页）
    trackIpc(api.browserView.onTitleUpdated?.(aliveGuard((tid: string, title: string) => applyTitle(tid, title))));
    // Agent 虚拟鼠标广播：主进程动作完成后推送 guest 坐标（已按缩放换算）→ store 统一管理淡出
    trackIpc(api.browserView.onCursor?.(aliveGuard((tid: string, x: number, y: number, label: string, kind: string) => {
      chatStore.onAgentCursor(tid, x, y, label, kind);
    })));

    // ★★★ 2026-12-12 修复（Feedbooks 等外部书源打开停起始页的根因）：
    //   此处原为 `if (isWebviewEngine.value) return;` —— webview 引擎直接 return，
    //   把后面的【engine 读取 → tab 恢复(adopt/newTab) → initialUrl 导航】全部跳过。
    //   阅读器场景（scope=learning-reader:*）主进程无存量 tab、无人广播 tabCreated，
    //   ⇒ tabs 永远为空 ⇒ 停在起始页（聊天页靠用户手动开页掩盖了此洞）。
    //   改为只跳过 BrowserView 专属的 bounds 同步段，核心初始化照常走。
    if (!isWebviewEngine.value) {
      // ResizeObserver 监听占位 div 尺寸变化，同步 BrowserView bounds
      browserViewResizeObserver = new ResizeObserver(() => syncBrowserViewBounds());
      // 初始时 placeholder 可能不存在（首页状态），用 watch 在它出现时开始观察
      if (browserViewPlaceholder.value) {
        browserViewResizeObserver.observe(browserViewPlaceholder.value);
      }
      // 监听 window 的 scroll 和 resize 事件（getBoundingClientRect 会随滚动变化）
      browserViewScrollHandler = () => syncBrowserViewBounds();
      browserViewResizeHandler = () => syncBrowserViewBounds();
      window.addEventListener('scroll', browserViewScrollHandler, true);
      window.addEventListener('resize', browserViewResizeHandler);
      // 初始同步一次
      syncBrowserViewBounds();
    }

  }
  // 引擎以主进程为准（BROWSER_ENGINE_DEFAULT）：主进程是单一真相源，
  // 渲染层只负责按引擎渲染不同载体（<webview> 元素 vs BrowserView 占位 div）。
  if (isElectron) {
    try {
      const eng = await (window as any).electronAPI?.browser?.engine?.();
      if (eng === 'webview' || eng === 'browserview') browserEngine.value = eng;
    } catch { /* 主进程无此 API 时保持默认值 */ }
  }
  // 恢复式挂载：store 中已有 tabs（路由 /browser ↔ /chat 切换、预览面板重开）时
  // 恢复激活原 tab，绝不新建空 tab —— 否则每次挂载累积空白 tab 并把真实 tab 挤出
  // 主进程 MAX_TABS=8 的 LRU 窗口（切回来"变回初始"的根因）。
  const initUrl = props.initialUrl || route.query.url;
  // ★★★ 2026-10-11 修复（`wc=NULL` 第二根因）：`await newTab()`/`switchTab()` 内部有
  //   `await api.browserView.createTab(scope)` 等 IPC 调用，**任一步失败/超时都会抛异常**
  //   ⇒ `onMounted` 在此中断 ⇒ **后面所有 `on*` 监听器注册全部跳过** ⇒ `onTabCreated`
  //   从未注册 ⇒ 主进程广播的 tab 无人接 ⇒ `waitForGuest` 必超时（`wc=NULL(8s)`）
  //   ⇒ 浏览器停在主页、pageAgent 全挂。（实测 11:22 重启后渲染层只有启动日志、
  //     零条 BrowserPanel 日志 —— 组件挂载链在此断掉。）
  //   ⇒ 必须 try/catch：**建 tab 失败不能拖垮监听器注册**（导航本身会由主进程兜底建 tab）。
  try {
    if (tabs.value.length > 0) {
      const restoreId = (activeTabId.value && tabs.value.some(t => t.id === activeTabId.value))
        ? activeTabId.value
        : ([...tabs.value].reverse().find(t => t.url)?.id || tabs.value[tabs.value.length - 1].id);
      // switchTab 对相同 tabId 会短路，先清空强制走完整的激活 + bounds 同步
      activeTabId.value = '';
      await switchTab(restoreId);
    } else {
      // 先认领主进程已有的 tab（Agent 首导航通常已经建好并带着目标 URL）。
      // 只有主进程也没有 tab 时，才创建空白起始页。
      const adopted = await adoptExistingTabsFromMain();
      if (!adopted) await newTab();
    }
  } catch (err) {
    console.error('[BrowserPanel] 挂载期建 tab 失败（不影响监听器注册）：', err);
  }
  // 从路由 query 接收初始 URL（对话页点链接跳转过来），在应用内预览面板打开
  // ★ 2026-12-12：改为挂载链内 await 直调。原 nextTick fire-and-forget 在
  //   「tab 恢复链完成后立即卸载/重挂」的时序下会被甩掉（阅读器反复重挂实测），
  //   initialUrl 有值却永远不导航。await 进主链保证在 tab 就绪后必执行。
  if (typeof initUrl === 'string' && /^https?:\/\//i.test(initUrl)) {
    await nextTick();
    if (componentAlive) openSite(initUrl);
  }
  // ★ 同步/异步初始化也要隔离异常：任一抛出都会中断后面的监听器注册（同上）。
  try { fetchData(); } catch (e) { console.error('[BrowserPanel] fetchData 失败：', e); }
  try { startDailyAnalysisScheduler(); } catch (e) { console.error('[BrowserPanel] startDailyAnalysisScheduler 失败：', e); }

  // 监听外层主题切换：Web 端刷新自绘滚动条位置；Electron 端重新注入滚动条主题样式
  themeObserver = new MutationObserver(() => {
    if (isElectron) applyElectronScrollbarTheme();
    else refreshCustomScrollbar();
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // Web 端：应用窗口 resize 时刷新自绘滚动条
  if (!isElectron) window.addEventListener('resize', onAppResize);

});

// Electron 端：placeholder 出现时（用户导航到 URL）开始 ResizeObserver 观察
watch(browserViewPlaceholder, (el, oldEl) => {
  if (!browserViewResizeObserver) return;
  if (oldEl) browserViewResizeObserver.unobserve(oldEl);
  if (el) {
    browserViewResizeObserver.observe(el);
    syncBrowserViewBounds();
  }
});

onUnmounted(() => {
  // 页面对话：面板卸载 → **中止**本面板各 tab 上在跑的任务（只停不停留消息：tabs 会跨挂载保留，
  // 用户切回来还能看到刚才的问答；但绝不能"关掉页面还在烧 token"）。
  try { pageChat.stopTabs(tabs.value.map((t) => t.id)); } catch { /* 收尾失败不阻断其余清理 */ }
  // 卸载即让本实例注册过的 IPC 监听全部失效 —— 双保险：
  //   ① `componentAlive = false`（逻辑门，防旧闭包改状态；每次挂载由 onMounted 重置）
  //   ② 逐个调用 `ipcOffs` 里的 unsubscribe（**真注销**，根治监听器累积）
  // ★ 2026-10-11：preload 的 on* 现返回 unsubscribe（此前只 on 不 off ⇒ 实测 11 个
  //   tabCreated 监听器泄漏 ⇒ MaxListenersExceededWarning + 旧回调重复消费）。
  //   ② 是根治；① 保留作防御（若旧 preload 不返回 off，逻辑门仍能挡住旧闭包）。
  componentAlive = false;
  // 文档级快捷键：随面板挂载注册、卸载注销（否则 preview 收起后仍在抢按键）
  try { document.removeEventListener('keydown', onBrowserDocKeydown); } catch { /* ignore */ }
  for (const off of ipcOffs) {
    try { off(); } catch { /* 单个注销失败不影响其余 */ }
  }
  ipcOffs.length = 0;
  // ★ 2026-10-12 P1-B：清掉 <webview> 元素引用、ref 回调缓存与注册去重表，避免卸载后残留引用。
  webviewEls.clear();
  webviewRefCache.clear();
  wvRegDedupe.clear();
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (resizeRafId !== null) {
    cancelAnimationFrame(resizeRafId);
    resizeRafId = null;
  }
  if (browserViewResizeObserver) {
    browserViewResizeObserver.disconnect();
    browserViewResizeObserver = null;
  }
  if (browserViewScrollHandler) {
    window.removeEventListener('scroll', browserViewScrollHandler, true);
    browserViewScrollHandler = null;
  }
  if (browserViewResizeHandler) {
    window.removeEventListener('resize', browserViewResizeHandler);
    browserViewResizeHandler = null;
  }
  if (themeObserver) {
    themeObserver.disconnect();
    themeObserver = null;
  }

  // Web 端：移除 resize 监听 + iframe 滚动监听
  if (!isElectron) {
    window.removeEventListener('resize', onAppResize);
    if (attachedScrollWin) {
      attachedScrollWin.removeEventListener('scroll', onIframeScroll, true);
      attachedScrollWin = null;
    }
  }
  // Electron 桌面端：组件卸载时隐藏所有 BrowserView
  if (isElectron) {
    for (const tab of tabs.value) {
      try { (window as any).electronAPI.browserView.hide(tab.id); } catch { /* ignore */ }
    }
    // ★ 应用级浏览器（preview / preview:*）卸载时**只摘壳，不销毁主进程 tab**。
    //   面板可能因切会话、收起预览或渲染层热重载而短暂卸载；正在跑的任务仍持有
    //   tabId/锚点。若这里 closeAllTabs，主进程元数据与锚会一起消失，任务后续动作
    //   只能报“浏览器未打开”。下次挂载会由 adoptExistingTabsFromMain 原样认领；
    //   若期间来了动作，主进程也会重播 tabCreated 触发 guest 重建。
    //   learning-reader 是会话内阅读器，不属于应用级浏览器，仍随组件卸载清理。
    if (browserScope.startsWith('learning-reader')) {
      try { (window as any).electronAPI?.browserView?.closeAllTabs?.(browserScope, true); } catch { /* ignore */ }
    }
  }
});

</script>

<style scoped>
.browser-shell { flex: 1; display: flex; flex-direction: column; overflow: hidden; background: var(--el-bg-color, #fff); min-height: 0;
  /* ★ 工具栏按【面板自身宽度】响应，而不是窗口宽度：面板只是右侧窄栏（~400px），
     窗口却是 1200+px —— 用 @media(max-width) 永远不触发，一排固定宽控件会被裁掉右缘。
     见下方 @container browser-panel。 */
  container-type: inline-size; container-name: browser-panel; }

.browser-shell.reader-mode > .browser-tabbar,
.browser-shell.reader-mode > .browser-toolbar {
  display: none;
}

.browser-shell.reader-mode > .browser-viewport {
  flex: 1;
  min-height: 0;
}

/* ── 全屏实况（原地放大）：纯样式切换，DOM 节点不动。
   ⚠️ 禁用 Teleport：<webview>（iframe 同理）DOM 被搬动 → guest 重挂载 → 页面重载、
   agent 操作到一半的表单/滚动状态全丢。fixed 定位让面板铺满窗口，背后加遮罩盖住聊天区。
   ★ fixed 铺满只对 shell-teleported（preview + BrowserView 引擎）生效：
   游戏窗 / /browser 页（webview 引擎）shell 本就占满路由区，展开走常规流 +
   html.yz-browser-fs 隐藏标题栏（见下），不覆盖底部游戏执行条。 */
.browser-shell.shell-teleported.shell-expanded {
  position: fixed;
  inset: 0;
  z-index: 2000;
}
/* 展开态背后遮罩：盖住聊天区（webview 不透明，正常看不到；作为页面加载白屏期的视觉过渡） */
.browser-shell.shell-teleported.shell-expanded::before {
  content: '';
  position: fixed;
  inset: 0;
  z-index: -1;
  background: var(--el-mask-color, rgba(0, 0, 0, 0.5));
}
/* 非预览 scope 展开时隐藏应用标题栏（游戏窗/浏览器页只剩页面 + 底部执行条）；
   OS 全屏（window-set-fullscreen）由 watch(browserExpanded) 同步负责 */
:global(html.yz-browser-fs .title-bar) { display: none !important; }
/* 沉浸浏览（2026-12-12，用户反馈 /browser 页「应用顶栏 + 浏览器工具栏」双重菜单太重）：
   只隐藏应用标题栏、保留浏览器工具栏/标签栏常显，比 ⛶ 全屏更轻。隐藏后浏览器占位变高，
   BrowserView 原生层 bounds 由占位 ResizeObserver 重算（见 toggleImmersive 的兜底强同步）。 */
 /* 沉浸浏览（重做，2026-12-12 用户实报「悬停浮层不稳定、与工具栏重叠、切换困难」）：
    应用标题栏直接 `display:none` 整块移除，而不是滑移浮层 —— 从根上杜绝与浏览器工具栏的
    重叠，也没有 hover 触发的抖动。窗口控制 + 切页不再依赖悬停，改由工具栏常驻的
    「最小化/最大化/关闭」+「沉浸」按钮承担（见 winctl / immersive-btn）。 */
 :global(html.yz-browser-immersive .title-bar) { display: none !important; }
 /* 无边框窗的唯一拖拽区原在应用标题栏；隐藏后必须把工具栏补成拖拽条，否则整窗搬不动。
    仅沉浸态生效；所有可交互控件设 no-drag，保证点击不被拖拽吞掉。 */
 :global(html.yz-browser-immersive .browser-toolbar) { -webkit-app-region: drag; }
 :global(html.yz-browser-immersive .browser-toolbar button),
 :global(html.yz-browser-immersive .browser-toolbar input),
 :global(html.yz-browser-immersive .browser-toolbar .url-bar),
 :global(html.yz-browser-immersive .browser-toolbar .el-dropdown),
 :global(html.yz-browser-immersive .browser-toolbar .nav-btn) { -webkit-app-region: no-drag; }
 /* 沉浸态窗口控制：应用顶栏隐藏后常驻工具栏右缘，直连 electronAPI，不靠悬停 */
 .winctl-group { display: inline-flex; align-items: center; gap: 2px; margin-left: 4px; }
 .winctl-btn {
   width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
   border: none; background: transparent; color: var(--el-text-color-regular, #5f6368);
   border-radius: 6px; cursor: pointer; -webkit-app-region: no-drag;
 }
 .winctl-btn:hover { background: var(--el-fill-color-light, rgba(0,0,0,0.08)); }
 .winctl-btn.winctl-close:hover { background: #e81123; color: #fff; }

/* ── 全屏实况只留画面（2026-11-22）：展开态把 chrome（标签栏/工具条）改为顶部悬浮层
   并默认滑出屏幕外，鼠标碰到窗口顶缘（fs-hover-strip）滑入，Chrome 全屏同款。
   tab/toolbar 是纯 DOM（无 webview），改定位不会触发 guest 重挂载；收藏栏直接隐藏
   （退出全屏即恢复）。agent 接管条保持常规流，任务运行中暂停/停止始终可见。 */
.browser-shell .fs-hover-strip { display: none; }
.browser-shell.shell-expanded .fs-hover-strip {
  display: block;
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 12px;
  z-index: 31; /* 高于 chrome(30)：热区在 chrome 滑入后仍在其上方，移回顶缘可再次唤出 */
}
.browser-shell.shell-expanded .browser-tabbar,
.browser-shell.shell-expanded .browser-toolbar {
  position: absolute;
  left: 0; right: 0; top: 0;
  z-index: 30;
  /* 两条都锚 top:0、各自 translateY(-110%) 滑出：位移 ≥ 自身高度 ⇒ 任何内容高度
    （工具条 padding+按钮 ≈52px、窄面板换行更高）都必然完全滑出，不残留。
    旧写法 toolbar 锚 top:36px + -110% 只滑 1.1×自身高 ≈ -57px < -(36+52) ⇒ 上沿残留。 */
  transform: translateY(-110%);
  transition: transform 0.18s ease;
}
.browser-shell.shell-expanded.fs-chrome-revealed .browser-tabbar { transform: translateY(0); }
/* 唤出时工具条落在固定 36px 高的标签栏正下方 */
.browser-shell.shell-expanded.fs-chrome-revealed .browser-toolbar { transform: translateY(36px); }
.browser-shell.shell-expanded .bookmarks-bar { display: none; }

/* ── Agent 实况锁定 shield：透明覆盖层，挡视口区的一切人为输入。
   capture 阶段拦截；工具条在视口区之外，不受影响（暂停/停止/收起始终可点）。 */
.agent-lock-shield {
  position: absolute;
  inset: 0;
  z-index: 20;              /* 盖过 .page-webview(z-index:1)、loading-overlay(z-index:5)、custom-scrollbar(z-index:30) 之下的滚动条 */
  background: transparent;
  cursor: not-allowed;
  pointer-events: auto;
}

/* ── Agent 虚拟鼠标（宿主层常驻）：盖过 shield(20)，坐标已按缩放换算，淡出 1.2s。
   pointer-events:none 不挡任何输入；key=at 触发重新挂载重放出现动画。 */
.agent-cursor {
  position: absolute;
  z-index: 25;
  pointer-events: none;
  width: 0;
  height: 0;
  animation: agent-cursor-in .18s ease-out;
}
@keyframes agent-cursor-in {
  from { transform: scale(0.4); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.agent-cursor .cursor-arrow {
  position: absolute;
  left: -4px;
  top: -3px;
  display: block;
  width: 26px;
  height: 26px;
  transform-origin: 4px 4px;
  user-select: none;
  will-change: transform;
}
.agent-cursor[data-cursor-variant="obsidian"] .cursor-arrow {
  filter:
    drop-shadow(0 1px 2px rgba(0, 0, 0, 0.46))
    drop-shadow(0 0 3px rgba(125, 211, 252, 0.38));
}
.agent-cursor[data-cursor-variant="ice"] .cursor-arrow {
  filter: drop-shadow(0 2px 3px rgba(14, 116, 144, 0.34));
}
.agent-cursor[data-cursor-variant="silver"] .cursor-arrow {
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.38));
}
.agent-cursor[data-cursor-variant="amber"] .cursor-arrow {
  filter: drop-shadow(0 2px 3px rgba(120, 83, 0, 0.38));
}
/* 无坐标动作（run_script 等）的常驻光标：轻微呼吸，表示 agent 正在这一页工作 */
.agent-cursor.cursor-working { animation: agent-cursor-breathe 1.8s ease-in-out infinite; }
@keyframes agent-cursor-breathe {
  0%, 100% { opacity: 0.7; }
  50% { opacity: 1; }
}
.agent-cursor.cursor-clicking .cursor-arrow { transform: scale(0.64); }
.agent-cursor .cursor-label {
  position: absolute;
  left: 15px;
  top: 17px;
  background: var(--agent-cursor-accent, #1677ff);
  color: #fff;
  font-size: 12px;
  line-height: 1;
  padding: 3px 8px;
  border-radius: 10px;
  white-space: nowrap;
  box-shadow:
    0 2px 6px rgba(0, 0, 0, 0.28),
    inset 0 0 0 1px rgba(255, 255, 255, 0.16);
}

/* ── 工具栏一体化分组：导航组 + 分隔线 ── */
.nav-group { display: flex; align-items: center; gap: 2px; flex-shrink: 0; }
.toolbar-sep {
  width: 1px; height: 20px; flex-shrink: 0;
  background: var(--el-border-color-lighter);
  margin: 0 6px;
}

/* ── 「🤖 交给 AI」移交按钮：主色淡底 pill，工具栏右端显眼位 ── */
.handoff-btn {
  display: inline-flex; align-items: center; gap: 5px;
  height: 30px; padding: 0 12px; margin-left: 2px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 35%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
  color: var(--el-color-primary);
  font-size: var(--font-size-sm, 12px);
  cursor: pointer; flex-shrink: 0;
  transition: background 0.15s, box-shadow 0.15s, opacity 0.15s;
}
.handoff-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--el-color-primary) 18%, transparent);
  box-shadow: var(--shadow-sm);
}
.handoff-btn:disabled { opacity: 0.4; cursor: default; }
/* 页面对话面板开着时按钮点亮（与「全屏实况」的 active 同语义） */
.handoff-btn.active {
  background: color-mix(in srgb, var(--el-color-primary) 26%, transparent);
  border-color: var(--el-color-primary);
}
.handoff-ico { font-size: 13px; line-height: 1; }
.handoff-label { white-space: nowrap; }
.handoff-caret { font-size: 9px; line-height: 1; opacity: 0.75; }
/* 本站专属指令数角标（P3-1）：小圆点数字，别抢工具条的视觉重心 */
.handoff-badge {
  min-width: 15px; height: 15px; padding: 0 4px; border-radius: 8px;
  background: var(--el-color-primary); color: #fff; font-size: 10px; line-height: 15px;
  text-align: center; font-weight: 600;
}

/* ── 内容区：起始主页 / 网页视口 +（右侧）页面对话面板 ──
   横向 flex；子项 min-width:0 允许被压缩（否则窄窗口下视口不肯让位给对话面板）。 */
.browser-body { flex: 1; min-height: 0; min-width: 0; display: flex; }
.browser-body > * { min-width: 0; }

/* ── P1a: Chrome 镜像状态条 ── */
.chrome-mirror-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 12px; background: #1a1a2e; color: #e0e0e0;
  border-bottom: 1px solid #333; flex-shrink: 0; font-size: 12px;
}
.chrome-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.chrome-dot.connected { background: #4ade80; }
.chrome-label { white-space: nowrap; }
.chrome-mirror-thumb { height: 36px; border-radius: 4px; border: 1px solid #444; }
.chrome-spacer { flex: 1; }
.chrome-btn { padding: 3px 10px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; background: #333; color: #ddd; }
.chrome-btn:hover { background: #444; }
.chrome-btn.danger { background: #dc2626; color: #fff; }
.chrome-btn.danger:hover { background: #ef4444; }

/* ── Agent 接管进度条（shield 锁定期间顶部常驻）── */
.agent-takeover-bar {
  display: flex; align-items: center; gap: 10px;
  padding: 6px 12px;
  background: color-mix(in srgb, var(--el-color-primary) 7%, var(--el-bg-color));
  border-bottom: 1px solid var(--el-border-color-lighter);
  flex-shrink: 0;
}
.agent-takeover-bar.paused { background: color-mix(in srgb, var(--el-color-warning) 10%, var(--el-bg-color)); }
.takeover-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
/* 相位配色（对齐参考客户端的 AgentStatusBar）：思考蓝 / 执行紫 / 重试黄 / 暂停灰 */
.dot-thinking { background: #39b6ff; animation: takeover-pulse 1.6s ease-in-out infinite; }
.dot-executing { background: #bd45fb; animation: takeover-pulse 0.8s ease-in-out infinite; }
.dot-retrying { background: #ffd600; animation: takeover-pulse 0.8s ease-in-out infinite; }
.dot-paused { background: var(--el-color-warning); }
@keyframes takeover-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
.takeover-label {
  font-size: var(--font-size-sm, 12px);
  color: var(--el-text-color-primary);
  white-space: nowrap; flex-shrink: 0;
}
.takeover-progress { flex: 1; min-width: 60px; max-width: 260px; }
.takeover-spacer { flex: 1; }
.takeover-btn {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 10px;
  border: 1px solid var(--el-border-color); border-radius: 999px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: var(--font-size-xs, 11px);
  cursor: pointer; flex-shrink: 0;
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}
.takeover-btn:hover { color: var(--el-color-primary); border-color: var(--el-color-primary); }
.takeover-btn.resume:hover { color: var(--el-color-success); border-color: var(--el-color-success); }
.takeover-btn.takeover-back:hover { color: var(--el-color-danger); border-color: var(--el-color-danger); }
.takeover-btn-text { white-space: nowrap; }

/* ── Agent 步骤清单（锁定期间叠加视口右上，只读）── */
.agent-step-panel {
  position: absolute; top: 12px; right: 16px; z-index: 26;
  width: 264px; max-height: 60%; overflow-y: auto;
  background: color-mix(in srgb, var(--el-bg-color) 88%, transparent);
  backdrop-filter: blur(8px);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--radius-md, 10px);
  box-shadow: var(--shadow-2);
  padding: 8px 10px;
  pointer-events: none;   /* 纯展示：不挡网页视觉下的任何交互（shield 才是输入闸门） */
}
.agent-step-panel-head {
  display: flex; align-items: center; gap: 6px;
  font-size: var(--font-size-sm, 12px); font-weight: 600;
  color: var(--el-text-color-primary);
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--el-border-color-lighter);
}
.agent-step-panel-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent-step-count { margin-left: auto; color: var(--el-text-color-secondary); font-weight: 400; flex-shrink: 0; }
.agent-step-items { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.agent-step-item {
  display: flex; align-items: center; gap: 6px;
  font-size: var(--font-size-xs, 11px); line-height: 1.5;
  color: var(--el-text-color-regular);
}
.agent-step-icon { width: 14px; height: 14px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.agent-step-icon .el-icon { font-size: 13px; }
.agent-step-item.status-done .el-icon { color: var(--el-color-success); }
.agent-step-item.status-failed .el-icon { color: var(--el-color-danger); }
.agent-step-item.status-running .el-icon { color: var(--el-color-primary); }
.agent-step-item.status-done .agent-step-title,
.agent-step-item.status-pending .agent-step-title { color: var(--el-text-color-secondary); }
.agent-step-dot {
  width: 7px; height: 7px; border-radius: 50%;
  border: 1.5px solid var(--el-border-color); box-sizing: border-box;
}
.agent-step-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 多标签页栏（Chrome 风格） */
.browser-tabbar {
  display: flex; align-items: flex-end;
  background: var(--el-bg-color-page, #dee1e6);
  padding: 0 4px; height: 36px; flex-shrink: 0;
  /* 标签条常驻后（2026-12-20）需要与工具栏分层，否则单标签时像一条灰带 */
  border-bottom: 1px solid color-mix(in srgb, var(--el-border-color) 60%, transparent);
}
[data-theme="dark"] .browser-tabbar { background: var(--el-bg-color); }
.tab-list { display: flex; align-items: flex-end; overflow-x: auto; overflow-y: hidden; height: 100%; flex: 1; min-width: 0; }
.tab-list::-webkit-scrollbar { height: 0; }
.tab-item {
  display: inline-flex; align-items: center; gap: 6px;
  /* 宽度对齐 Chrome：单标签也占一条完整标签位（不是小圆片），多标签再收缩 */
  padding: 0 10px 0 12px; height: 30px; min-width: 132px; max-width: 220px;
  cursor: pointer; white-space: nowrap; font-size: 12.5px;
  color: var(--el-text-color-secondary, #5f6368);
  border-radius: 8px 8px 0 0;
  transition: background 0.15s, color 0.15s;
  flex-shrink: 0;
}
.tab-item:hover { background: rgba(0,0,0,0.06); }
[data-theme="dark"] .tab-item:hover { background: rgba(255,255,255,0.08); }
.tab-item.active {
  color: var(--el-text-color-primary, #202124);
  background: var(--el-bg-color, #fff);
}
/* 皮肤下的 tab/工具栏/主页等配色统一在文件末尾的“皮肤接管”段处理（浅色+深色都生效） */
.tab-favicon { font-size: 7px; opacity: 0.5; flex-shrink: 0; }
.tab-favicon.loading { font-size: 9px; opacity: 0.85; }
/* 真站点图标（2026-12-20）：16px 方图，禁止被 flex 压扁；无图标时回退上面的色点 */
.tab-favicon-img {
  width: 16px; height: 16px; flex: 0 0 16px; object-fit: contain;
  border-radius: 3px; background: transparent;
}
.url-favicon {
  width: 15px; height: 15px; flex: 0 0 15px; object-fit: contain; border-radius: 3px;
  opacity: 0.95;   /* .url-bar 已有 gap:6px，这里不能再加 margin，否则图标与文字间距翻倍 */
}
.tab-item.active .tab-favicon { opacity: 0.8; }
.tab-title { overflow: hidden; text-overflow: ellipsis; flex: 1; }
/* 后台流的工作页徽标（方案 §4.6）：不抢标题宽度，但一眼看得出"这页不是我开的" */
.tab-bg-badge {
  flex: none; margin-left: 4px; padding: 0 5px; border-radius: 999px;
  font-size: 10px; line-height: 15px; white-space: nowrap;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color, rgba(0, 0, 0, 0.06));
}
.tab-sleep-badge {
  flex: none; margin-left: 4px; padding: 0 5px; border-radius: 999px;
  font-size: 10px; line-height: 15px; white-space: nowrap;
  color: var(--el-color-info);
  background: var(--el-fill-color-light, rgba(0, 0, 0, 0.04));
  opacity: 0.85;
}
.tab-close {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border: none; background: transparent;
  cursor: pointer; font-size: 13px; line-height: 1; color: inherit;
  border-radius: 50%; opacity: 0; flex-shrink: 0; transition: opacity 0.15s, background 0.15s;
}
.tab-item:hover .tab-close, .tab-item.active .tab-close { opacity: 0.6; }
.tab-close:hover { opacity: 1 !important; background: rgba(0,0,0,0.1); }
[data-theme="dark"] .tab-close:hover { background: rgba(255,255,255,0.15); }
.tab-new {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 30px; border: none; background: transparent;
  cursor: pointer; color: var(--el-text-color-secondary, #5f6368);
  flex-shrink: 0; border-radius: 8px 8px 0 0; transition: background 0.15s, color 0.15s;
}
.tab-new:hover { color: var(--el-text-color-primary, #202124); background: rgba(0,0,0,0.06); }
[data-theme="dark"] .tab-new:hover { color: #fff; background: rgba(255,255,255,0.08); }



/* Chrome 风格工具栏 */
.browser-toolbar {
  position: relative;
  display: flex; align-items: center; gap: 4px;
  /* ★ 窄面板（右侧栏 ~400px）放不下时**换行**，而不是被 overflow:hidden 裁掉右缘：
     控件合计宽度远超面板时，用户会看不到「全屏 / 更多」等右侧入口。 */
  flex-wrap: wrap; row-gap: 4px;
  padding: 5px 10px;            /* 瘦身（2026-12-12）：8→5，配合 url/nav 降高，头部更轻 */
  background: var(--el-bg-color, #f1f3f4);
  border-bottom: 1px solid var(--el-border-color-lighter, #e0e0e0);
  flex-shrink: 0;
}
[data-theme="dark"] .browser-toolbar { background: var(--el-bg-color); }

.nav-btn {
  width: 30px; height: 30px;
  display: flex; align-items: center; justify-content: center;
  border: none; background: transparent;
  border-radius: 50%; cursor: pointer;
  color: var(--el-text-color-regular, #5f6368);
  transition: background 0.15s, color 0.15s;
  flex-shrink: 0;
}
.nav-btn:hover:not(:disabled) { background: rgba(0,0,0,0.08); }
[data-theme="dark"] .nav-btn:hover:not(:disabled) { background: rgba(255,255,255,0.1); }
.nav-btn:disabled { opacity: 0.4; cursor: default; }
.nav-btn.active { color: var(--el-color-primary); }
.ext-action-btn { position: relative; }
.ext-action-btn img { width: 18px; height: 18px; display: block; border-radius: 3px; }
.ext-action-btn.disabled { opacity: 0.45; }
.ext-action-fallback {
  width: 18px; height: 18px;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 4px; background: var(--el-fill-color, #eee);
  font-size: 11px; font-weight: 600;
}
.ext-action-badge {
  position: absolute; right: 0; bottom: 0;
  min-width: 12px; height: 12px; padding: 0 2px;
  border-radius: 6px; color: #fff;
  font-size: 9px; line-height: 12px; text-align: center;
  pointer-events: none;
}

.url-bar {
  flex: 1; display: flex; align-items: center; gap: 6px;
  height: 32px; padding: 0 12px;
  background: var(--el-fill-color-light, #fff);
  border: 1px solid var(--el-border-color);
  border-radius: 999px;                 /* pill 形地址栏（spec 9.1） */
  transition: all 0.15s;
  position: relative;                   /* 地址栏联想的定位锚点 */
}
[data-theme="dark"] .url-bar { background: var(--el-fill-color); }
.url-bar.focused { border-color: var(--el-color-primary); box-shadow: 0 1px 6px color-mix(in srgb, var(--el-color-primary) 15%, transparent); }
.url-lock { color: var(--el-text-color-secondary, #80868b); flex-shrink: 0; }
/* min-width:0 必写：<input> 的固有最小宽度（size 默认 20 字符）不会被 flex 压缩，
   窄面板下会把文字顶出胶囊、把清空按钮挤出右缘（2026-10-28 用户实报 URL 溢出）。 */
.url-input { flex: 1; min-width: 0; border: none; outline: none; background: transparent; font-size: 14px; color: var(--el-text-color-primary, #202124); font-family: inherit; text-overflow: ellipsis; }
.url-input::placeholder { color: var(--el-text-color-placeholder, #9aa0a6); }
.url-clear { border: none; background: transparent; cursor: pointer; font-size: 18px; color: var(--el-text-color-secondary); line-height: 1; }
.url-clear:hover { color: var(--el-text-color-primary); }
/* 地址栏联想下拉：挂在 url-bar 之下、不抢焦点（item 用 mousedown.prevent） */
.omnibox-panel {
  position: absolute; left: 0; right: 0; top: calc(100% + 6px);
  z-index: 60; max-height: 320px; overflow-y: auto;
  background: var(--el-bg-color-overlay, #fff);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
  padding: 4px;
}
.omnibox-item {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 8px; border-radius: 6px; cursor: pointer;
  font-size: 13px; color: var(--el-text-color-primary);
}
.omnibox-item.active { background: var(--el-fill-color-light); }
.omnibox-kind {
  flex-shrink: 0; font-size: 11px; padding: 0 5px; border-radius: 4px;
  background: var(--el-fill-color); color: var(--el-text-color-secondary);
}
.omnibox-kind.kind-search { background: color-mix(in srgb, var(--el-color-primary) 14%, transparent); color: var(--el-color-primary); }
.omnibox-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.omnibox-host { flex-shrink: 0; font-size: 11px; color: var(--el-text-color-secondary); max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ZoomBubble：缩放浮窗（对齐 Chrome）。锚定工具栏下缘右侧，浮在内容之上。 */
.zoom-bubble {
  position: absolute; z-index: 70;
  top: calc(100% + 6px); right: 10px;   /* 工具栏为 relative 锚点 */
  display: flex; align-items: center; gap: 2px;
  height: 34px; padding: 3px 6px;
  background: var(--el-bg-color-overlay, #fff);
  border: 1px solid var(--el-border-color, #dadce0);
  border-radius: 10px;
  box-shadow: 0 6px 20px rgba(0,0,0,0.18);
  font-variant-numeric: tabular-nums;
}
.zoom-bubble .zb-btn,
.zoom-bubble .zb-pct,
.zoom-bubble .zb-reset {
  border: none; background: transparent; cursor: pointer;
  color: var(--el-text-color-regular, #5f6368);
  display: inline-flex; align-items: center; justify-content: center;
  transition: background 0.15s, color 0.15s;
}
.zoom-bubble .zb-btn { width: 26px; height: 26px; border-radius: 50%; }
.zoom-bubble .zb-btn:hover:not(:disabled) { background: rgba(0,0,0,0.08); }
.zoom-bubble .zb-pct { min-width: 46px; height: 26px; border-radius: 6px; font-size: 13px; font-weight: 600; color: var(--el-text-color-primary, #202124); }
.zoom-bubble .zb-pct:hover { background: rgba(0,0,0,0.06); }
.zoom-bubble .zb-sep { width: 1px; height: 18px; margin: 0 2px; background: var(--el-border-color, #e0e0e0); }
.zoom-bubble .zb-reset { height: 26px; padding: 0 10px; border-radius: 6px; font-size: 12px; color: var(--el-color-primary); }
.zoom-bubble .zb-reset:hover:not(:disabled) { background: color-mix(in srgb, var(--el-color-primary) 12%, transparent); }
.zoom-bubble .zb-reset:disabled { opacity: 0.4; cursor: default; }
[data-theme="dark"] .zoom-bubble .zb-btn:hover:not(:disabled),
[data-theme="dark"] .zoom-bubble .zb-pct:hover { background: rgba(255,255,255,0.1); }
/* 进出场淡入淡出（不动 width/height，符合动效规范） */
.zb-fade-enter-active, .zb-fade-leave-active { transition: opacity 0.18s ease, transform 0.18s ease; }
.zb-fade-enter-from, .zb-fade-leave-to { opacity: 0; transform: translateY(-4px); }
/* 「更多」菜单里快捷键提示的弱化样式 */
.menu-kbd { float: right; margin-left: 16px; font-size: 11px; color: var(--el-text-color-secondary); font-family: var(--font-mono, monospace); }

/* 收藏夹栏 */
.bookmarks-bar {
  display: flex; gap: 4px; padding: 4px 12px;
  background: var(--el-bg-color-page, #f8f9fa);
  border-bottom: 1px solid var(--el-border-color-lighter, #e0e0e0);
  flex-shrink: 0; overflow-x: auto;
}
[data-theme="dark"] .bookmarks-bar { background: var(--el-bg-color); }
.bookmark-item {
  display: flex; align-items: center; gap: 4px;
  padding: 4px 10px; border: none; background: transparent; border-radius: 12px;
  cursor: pointer; font-size: 12px; white-space: nowrap; font-family: inherit;
  color: var(--el-text-color-regular, #5f6368);
  transition: background 0.15s;
}
.bookmark-item:hover { background: rgba(0,0,0,0.08); }
[data-theme="dark"] .bookmark-item:hover { background: rgba(255,255,255,0.1); }
.bookmark-folder { font-weight: 600; }
.bm-popover-list { max-height: 320px; overflow-y: auto; padding: 2px; }

/* 起始主页 */
/* 用 background-color 而非 background 简写：简写会把 background-image 一并重置成 none，
   皮肤开启时（skin.css 里给 .browser-shell .home-page 下发了底图）会把底图清掉。
   只改这一处，视觉与原来等价。 */
 /* 起始页（2026-12-12 布局重整，用户实报「很丑、布局不对」）：
    根因——搜索框列宽 min(620) 与下方「常用网站/最近浏览」列宽 min(880) 不同，各自整页居中，
    左边缘对不齐 → 标题探出、图标自成一组，看着散。修法：全部收进同一条居中列 --home-col，
    并用 flex + 首尾 auto 外边距做「滚动安全的垂直居中」（内容不满时居中，超出时自动归顶可正常滚动，
    不会裁顶）。 */
 .home-page { flex: 1; min-height: 0; overflow-y: auto; padding: 40px 24px 32px; background-color: var(--el-bg-color-page, #fafafa); --home-col: min(720px, 92%); display: flex; flex-direction: column; align-items: center; }
 [data-theme="dark"] .home-page { background-color: var(--el-bg-color); }
 .home-search { display: flex; flex-direction: column; align-items: center; gap: 18px; margin-bottom: 36px; margin-top: auto; width: var(--home-col); }
.home-logo { font-size: 34px; font-weight: 700; color: var(--el-color-primary); letter-spacing: 4px; }
.home-search-box {
  display: flex; align-items: center; gap: 8px;
  width: 100%; height: 48px; padding: 0 8px 0 16px;
  background: var(--el-bg-color, #fff); border: 1px solid var(--el-border-color, #dadce0);
  border-radius: 24px; box-shadow: 0 1px 6px rgba(0,0,0,0.08);
}
[data-theme="dark"] .home-search-box { background: var(--el-fill-color); border-color: var(--el-border-color); }
.home-search-box:focus-within { border-color: var(--el-color-primary); box-shadow: 0 1px 8px color-mix(in srgb, var(--el-color-primary) 18%, transparent); }
.home-search-ico { color: var(--el-text-color-secondary, #9aa0a6); flex-shrink: 0; }
.home-search-input { flex: 1; border: none; outline: none; background: transparent; font-size: 16px; color: var(--el-text-color-primary, #202124); }
.home-search-btn { border: none; background: var(--el-color-primary); color: #fff; height: 36px; padding: 0 20px; border-radius: 18px; cursor: pointer; font-size: 14px; flex-shrink: 0; }
.home-search-btn:hover { filter: brightness(1.05); }

/* ===== 窄面板适配（容器查询，按面板自身宽度而非窗口宽度）=====
   工具栏一行放了导航组 + 引用 + 地址栏 + 缩放组(≈130px) + 收藏/历史/密码 + 高亮/批注
   + 交给 AI + 全屏 + 更多，固定宽约 620px。面板常驻右侧栏只有 ~400px，
   窗口却有 1200+px —— 用 @media 会永远不触发（2026-10-28 用户实报右侧入口看不见）。
   处置：≤900px 收起次要控件（缩放组、密码、历史），≤560px 再把「收藏 / 高亮 / 批注 /
   全屏 / 系统浏览器打开」收进「更多」菜单（onMenuCommand 有等价命令）。
   主链路「导航按钮 + 地址栏 + AI + 更多」始终完整；地址栏留 min-width 兜底，
   .browser-toolbar 还带 flex-wrap 作为极窄时的最后兜底（宁可换行也不裁掉入口）。 */
@container browser-panel (max-width: 900px) {
  .browser-toolbar { padding: 6px 8px; gap: 2px; }
  .nav-btn { width: 30px; height: 30px; }
  .url-bar { min-width: 120px; padding: 0 10px; }
  /* 缩放组与密码管理：收进「更多」菜单（那边已有等价入口） */
  .zoom-group,
  .browser-toolbar > .nav-btn[title="密码管理"] { display: none; }
  /* 历史入口同理收进「更多」；「交给 AI」缩为图标 pill */
  .browser-toolbar > .nav-btn[title="浏览历史"] { display: none; }
  .handoff-btn { padding: 0 9px; }
  .handoff-label { display: none; }
  .agent-takeover-bar { padding: 5px 8px; gap: 8px; }
  .takeover-progress { max-width: 140px; }
}

@container browser-panel (max-width: 560px) {
  .browser-toolbar { gap: 1px; }
  .nav-btn { width: 28px; height: 28px; }
  .nav-btn > svg { width: 16px; height: 16px; }
  .url-bar { min-width: 90px; }
  .url-input { font-size: 13px; }
  /* 次要入口收进「更多」菜单（等价命令，见 onMenuCommand）：
     ~400px 面板里换成两行只会孤零零多出一格，比收起更难看。 */
  .browser-toolbar > .external-btn,
  .browser-toolbar > .bookmark-btn,
  .browser-toolbar > .highlight-btn,
  .browser-toolbar > .annotation-btn,
  .browser-toolbar > .expand-btn { display: none; }
  /* 接管条：窄屏只留状态文字 + 控制按钮（步骤清单仍在视口内叠加） */
  .takeover-progress { display: none; }
  .takeover-btn-text { display: none; }
  .takeover-btn { width: 26px; padding: 0; justify-content: center; }
  .agent-step-panel { width: 200px; right: 8px; top: 8px; }
  /* 起始页搜索框：窄屏去掉「搜索」按钮的横向占位，回车即可提交 */
  .home-page { padding: 24px 12px 20px; --home-col: 100%; }
  .home-logo { font-size: 26px; letter-spacing: 2px; }
  .home-search-box { width: 100%; height: 44px; padding: 0 6px 0 12px; }
  .home-search-input { font-size: 14px; }
  .home-search-btn { padding: 0 12px; height: 32px; font-size: 13px; }
  .site-grid { grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 10px; }
  .home-section { width: 100%; }
}

.home-section {
  width: var(--home-col); margin: 0 auto 20px;
  /* 磨砂卡片（2026-12-12，用户实报起始页「丑」）：半透明底 + 背景模糊，压住 3D 壁纸六边形，
     文字/图标不再与花哨背景糊在一起；透出一点壁纸保持层次，不显死板。 */
  padding: 16px 18px 18px;
  /* 用确定的半透明底（不依赖 --el-bg-color 自带 alpha，否则该主题下会淡到压不住壁纸）+ 背景模糊 */
  background: rgba(255,255,255,0.62);
  border: 1px solid rgba(0,0,0,0.06);
  border-radius: 16px;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
[data-theme="dark"] .home-section { background: rgba(32,33,36,0.55); border-color: rgba(255,255,255,0.08); }
/* 滚动安全垂直居中：末块底部弹性，与 .home-search 的 margin-top:auto 配合把整组内容居中，
   内容超出视口时 auto 归零、正常从顶滚动，不裁顶。 */
.home-page > :last-child { margin-bottom: auto; }
.home-section-title { font-size: 14px; font-weight: 600; color: var(--el-text-color-primary, #202124); margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
.mini-refresh { border: none; background: transparent; cursor: pointer; font-size: 14px; color: var(--el-text-color-secondary); }
.mini-refresh:hover { color: var(--el-color-primary); }

.site-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 14px; }
.site-tile { display: flex; flex-direction: column; align-items: center; gap: 8px; cursor: pointer; padding: 8px 4px; border-radius: 12px; transition: background 0.15s; }
.site-tile:hover { background: rgba(0,0,0,0.05); }
[data-theme="dark"] .site-tile:hover { background: rgba(255,255,255,0.06); }
.site-avatar { width: 48px; height: 48px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 20px; font-weight: 600; }
.site-avatar.sm { width: 34px; height: 34px; font-size: 14px; }
.site-name { font-size: 12px; color: var(--el-text-color-regular, #5f6368); max-width: 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-hint { font-size: 13px; color: var(--el-text-color-secondary); padding: 12px 0; }

.recent-list { display: flex; flex-direction: column; gap: 4px; }
.recent-item, .history-row { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-radius: 10px; cursor: pointer; transition: background 0.15s; }
.recent-item:hover, .history-row:hover { background: rgba(0,0,0,0.05); }
[data-theme="dark"] .recent-item:hover, .history-row:hover { background: rgba(255,255,255,0.06); }
.recent-meta { min-width: 0; }
.recent-title { font-size: 14px; color: var(--el-text-color-primary, #202124); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent-sub { font-size: 12px; color: var(--el-text-color-secondary, #80868b); }

.analysis-card { background: var(--el-bg-color, #fff); border: 1px solid var(--el-border-color-lighter, #e0e0e0); border-radius: 12px; padding: 16px; }
[data-theme="dark"] .analysis-card { background: var(--el-bg-color-overlay); border-color: var(--el-border-color); }
.analysis-card.empty { color: var(--el-text-color-secondary); font-size: 13px; }
.analysis-summary { font-size: 14px; color: var(--el-text-color-primary, #202124); line-height: 1.6; }
.analysis-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
.analysis-tag { font-size: 12px; padding: 3px 10px; border-radius: 10px; background: color-mix(in srgb, var(--el-color-primary) 10%, transparent); color: var(--el-color-primary); }
.analysis-highlights { margin: 8px 0 0; padding-left: 18px; font-size: 13px; color: var(--el-text-color-regular, #5f6368); line-height: 1.7; }
.analysis-suggest { font-size: 13px; color: var(--el-text-color-regular, #5f6368); line-height: 1.6; margin-top: 8px; }
.analysis-model { font-size: 11px; color: var(--el-text-color-secondary, #80868b); margin-top: 8px; }
.analysis-loading { font-size: 13px; color: var(--el-text-color-secondary, #80868b); }
.analysis-error { font-size: 12px; color: var(--el-color-danger, #f56c6c); margin-top: 6px; }

/* 页面渲染区 */
.browser-viewport { flex: 1; min-height: 0; position: relative; overflow: hidden; background: #fff; display: flex; flex-direction: column; }
[data-theme="dark"] .browser-viewport { background: var(--el-bg-color); }
/* webview/iframe：flex:1 撑满 viewport */
.page-frame { flex: 1; width: 100%; min-width: 0; border: none; background: #fff; display: block; overflow: hidden; }
[data-theme="dark"] .page-frame { background: var(--el-bg-color); }

/* 自定义滚动条（应用层自绘，覆盖在 iframe 右侧，原生已屏蔽） */
.custom-scrollbar {
  position: absolute; top: 0; right: 0; bottom: 0; width: 12px;
  z-index: 30; pointer-events: auto;
}
.custom-scrollbar-thumb {
  position: absolute; right: 3px; width: 6px;
  border-radius: 999px; background: var(--scrollbar-thumb, rgba(0,0,0,0.3));
  cursor: pointer; transition: background 0.15s;
}
.custom-scrollbar-thumb:hover { background: var(--scrollbar-thumb-hover, rgba(0,0,0,0.5)); }

/* Electron 桌面端：BrowserView 占位 div（原生 BrowserView 会覆盖此区域） */
.browser-view-placeholder { width: 100%; height: 100%; flex: 1; min-height: 0; }

/* webview 引擎：<webview> 作为普通 DOM 节点铺满视口。
   ★ 非激活 tab 用 visibility:hidden（不是 opacity:0）：Chromium 会把页面判定为隐藏，
     停掉 rAF 并按后台页降频，避免开 2-3 个重页面就把进程打满（Chrome 同款行为）。
     代价是没有合成 surface ⇒ 截图前主进程发 browser:wv:captureVisible 临时点亮目标 tab。 */
.page-webview {
  position: absolute; left: 0; top: 0; right: 0; bottom: 0;
  width: 100%; height: 100%;
  border: 0; background: #fff;
  visibility: hidden; opacity: 0; pointer-events: none; z-index: 0;
}
.page-webview.wv-active { visibility: visible; opacity: 1; pointer-events: auto; z-index: 1; }
.page-webview.wv-capturing { visibility: visible; opacity: 1; }
/* 双保险：agent 接管锁定期间，连 webview 本体也不接收指针事件（正常情况下 shield 已在更上层拦截；
   这条是防 shield 因层叠/合成异常未生效时，用户仍无法点中网页）。 */
.page-webview.wv-locked { pointer-events: none !important; }
[data-theme="dark"] .page-webview { background: var(--el-bg-color); }

.loading-overlay {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 12px;
  background: rgba(255,255,255,0.7); z-index: 5;
}
[data-theme="dark"] .loading-overlay { background: rgba(27,29,35,0.7); }
.loading-spinner {
  width: 36px; height: 36px; border: 3px solid color-mix(in srgb, var(--color-primary) 20%, transparent);
  border-top-color: var(--el-color-primary, #C2410C); border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* 页内查找条（对齐 Chrome 右上角悬浮查找）。
 * ★ 2026-12-20 真机截图修 bug：原先 padding/gap 太挤、count 无固定宽度、容器没限宽，
 *   在"网页顶栏本身就有内容"的站点上（百度首页右上角的「设置」）会和页面元素糊成一片，
 *   看起来像界面坏了。修成：不透明卡片 + 描边 + 投影 + 不换行 + 固定命中数位宽，
 *   z-index 抬到 webview(绝对定位铺满) 之上、但低于弹窗层。 */
/* 划词 AI 浮条：贴在选区上方的胶囊（对标夸克/豆包）。
   用实心 overlay 底色 + 投影，绝不半透明（查找条刚踩过 --el-bg-color 带 alpha 的坑）。 */
.sel-bar {
  position: absolute; z-index: 21; transform: translate(-50%, -100%);
  display: flex; align-items: center; gap: 2px; flex-wrap: nowrap;
  padding: 4px 5px; border-radius: 999px;
  background: var(--el-bg-color-overlay, #fff);
  border: 1px solid var(--el-border-color-lighter, #dadce0);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
}
.sel-btn {
  border: none; background: transparent; cursor: pointer; white-space: nowrap;
  height: 26px; padding: 0 10px; border-radius: 999px; font-size: 12.5px;
  color: var(--el-text-color-regular, #606266);
}
.sel-btn:hover { background: var(--el-fill-color-light, #f5f7fa); }
.sel-btn.primary {
  background: color-mix(in srgb, var(--el-color-primary) 14%, transparent);
  color: var(--el-color-primary, #C2410C); font-weight: 600;
}
/* 页内右键菜单里的 AI 组：与主色一致，和普通动作区分开 */
.browser-page-ctx .ctx-item.is-ai { color: var(--el-color-primary, #C2410C); }
.browser-page-ctx .ctx-item.is-disabled { opacity: 0.42; cursor: default; }

.find-bar {
  position: absolute; top: 12px; right: 18px; z-index: 20;
  display: flex; align-items: center; flex-wrap: nowrap; gap: 2px;
  max-width: calc(100% - 36px);
  padding: 6px 8px; border-radius: 12px;
  /* ★ 必须用 bg-color-overlay（实心）：--el-bg-color 在本项目皮肤下带 alpha（真机实测
     computed = color(srgb .95 .96 .96 / 0.2)），半透明底会把网页内容透出来，
     查找条看起来像和站点顶栏糊在一起（2026-12-20 用户截图就是这个现象）。 */
  background: var(--el-bg-color-overlay, #fff);
  border: 1px solid var(--el-border-color-lighter, #dadce0);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
[data-theme="dark"] .find-bar { background: var(--el-bg-color-overlay, #1b1d23); }
.find-input {
  width: 200px; min-width: 96px; height: 28px; padding: 0 10px; font-size: 13px;
  border: 1px solid var(--el-border-color, #dcdfe6); border-radius: 6px;
  background: var(--el-fill-color-blank, #fff); color: var(--el-text-color-primary, #303133);
  outline: none;
}
.find-input:focus { border-color: var(--el-color-primary, #C2410C); }
.find-count {
  flex: 0 0 62px; text-align: center; font-size: 12px;
  color: var(--el-text-color-secondary, #909399); white-space: nowrap;
}
.find-count.none { color: var(--el-color-danger, #f56c6c); }
.find-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; flex: 0 0 26px; border: none; border-radius: 6px;
  background: transparent; color: var(--el-text-color-regular, #606266);
  font-size: 12px; cursor: pointer;
}
.find-btn:hover { background: var(--el-fill-color-light, #f5f7fa); }
.find-btn.on { background: color-mix(in srgb, var(--el-color-primary) 14%, transparent); color: var(--el-color-primary, #C2410C); }
/* 窄面板（聊天右栏预览）：查找条贴右下，别压住页面顶部导航 */
@container browser-panel (max-width: 560px) {
  .find-bar { top: auto; bottom: 14px; right: 12px; }
  .find-input { width: 130px; }
  .find-count { flex: 0 0 50px; font-size: 11px; }
}

/* 快捷键总览 */
.kbd-list { display: flex; flex-direction: column; gap: 14px; max-height: 60vh; overflow: auto; }
.kbd-group { display: flex; flex-direction: column; gap: 6px; }
.kbd-title { margin: 0; font-size: 12px; font-weight: 600; color: var(--el-text-color-secondary, #909399); }
.kbd-row { display: grid; grid-template-columns: 214px 1fr; align-items: baseline; gap: 10px; }
.kbd-keys { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.kbd-slash { font-style: normal; color: var(--el-text-color-placeholder, #c0c4cc); font-size: 11px; }
.kbd-row kbd {
  padding: 1px 6px; border-radius: 4px; font-size: 11.5px;
  font-family: var(--font-mono, ui-monospace, monospace);
  background: var(--el-fill-color-light, #f5f7fa);
  border: 1px solid var(--el-border-color-lighter, #e4e7ed);
  color: var(--el-text-color-primary, #303133);
  white-space: nowrap;
}
.kbd-desc { font-size: 12.5px; color: var(--el-text-color-regular, #606266); }
[data-theme="dark"] .kbd-row kbd { background: var(--el-fill-color, #26282f); }

.browser-load-error {
  position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center;
  padding: 28px; background: var(--el-bg-color, #fff);
}
[data-theme="dark"] .browser-load-error { background: var(--el-bg-color, #1b1d23); }
.load-error-content {
  width: min(460px, 100%); display: flex; flex-direction: column; align-items: center;
  text-align: center;
}
.load-error-icon {
  width: 56px; height: 56px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  color: var(--el-color-danger, #f56c6c);
  background: color-mix(in srgb, var(--el-color-danger) 12%, transparent);
}
.load-error-title {
  margin: 16px 0 0; font-size: 20px; line-height: 1.35; font-weight: 650;
  color: var(--el-text-color-primary, #303133);
}
.load-error-detail {
  margin: 8px 0 0; max-width: 400px; font-size: 14px; line-height: 1.7;
  color: var(--el-text-color-regular, #606266);
}
.load-error-url {
  margin: 14px 0 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; color: var(--el-text-color-secondary, #909399);
}
.load-error-code {
  margin: 6px 0 0; font-size: 11px; color: var(--el-text-color-placeholder, #a8abb2);
}
.load-error-actions { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 22px; }
.load-error-primary, .load-error-secondary {
  min-height: 36px; border-radius: 8px; padding: 0 16px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  font-size: 13px; font-family: inherit;
}
.load-error-primary {
  border: 1px solid var(--el-color-primary, #C2410C);
  color: #fff; background: var(--el-color-primary, #C2410C);
}
.load-error-primary:hover { filter: brightness(0.94); }
.load-error-secondary {
  border: 1px solid var(--el-border-color, #dcdfe6);
  color: var(--el-text-color-primary, #303133); background: transparent;
}
.load-error-secondary:hover { background: var(--el-fill-color-light, #f5f7fa); }


/* 桌面端原生浏览器占位（主窗口已加载外部网页，这里只做提示） */
.native-browser-placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: var(--el-bg-color-page, #fafafa); }
[data-theme="dark"] .native-browser-placeholder { background: var(--el-bg-color); }
.placeholder-content { text-align: center; }
.placeholder-icon { font-size: 64px; margin-bottom: 16px; }
.placeholder-text { font-size: 18px; color: var(--el-text-color-primary); margin-bottom: 8px; }
.placeholder-hint { font-size: 13px; color: var(--el-text-color-secondary); max-width: 400px; margin: 0 auto; line-height: 1.6; }

/* 弹窗列表 */
.bookmark-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.bm-title { font-size: 13px; color: var(--el-color-primary); cursor: pointer; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bm-title:hover { text-decoration: underline; }

/* 设置行：复用 common/SettingRow，此处覆盖为「左标签 + 右控件顶到行两端」的紧凑形态 */
.browser-setting { justify-content: space-between; align-items: center; padding: 10px 0; margin-bottom: 0; }
.browser-setting :deep(.setting-row-label) { width: auto; padding-right: 0; text-align: left; color: var(--el-text-color-primary); }
/* 设置项下方的一行说明（P2 的「允许信任脚本指令」用它讲清风险与前置条件） */
.browser-setting-hint {
  font-size: 11px; line-height: 1.6; color: var(--el-text-color-secondary, #909399);
  margin: -4px 0 8px;
}
.pin-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
.pin-name { width: 90px; font-size: 13px; color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pin-url { flex: 1; font-size: 12px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pin-del { border: none; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; font-size: 18px; }
.pin-del:hover { color: var(--el-color-danger); }
.pin-add { display: flex; gap: 8px; align-items: center; margin-top: 10px; }

.pwd-toolbar { display: flex; gap: 8px; margin-bottom: 12px; }
.pwd-row { display: flex; align-items: center; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.pwd-main { flex: 1; min-width: 0; }
.pwd-host { font-weight: 500; font-size: 14px; }
.pwd-sub { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; word-break: break-all; }
.pwd-actions { display: flex; gap: 4px; flex-shrink: 0; }

/* E12: 移动端不支持内置浏览器的占位提示 */
.browser-unsupported {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 24px;
  text-align: center;
}
.browser-unsupported .bu-title { font-size: 16px; font-weight: 600; color: var(--el-text-color-primary); margin: 0; }
.browser-unsupported .bu-sub { font-size: 13px; color: var(--el-text-color-secondary); margin: 0; max-width: 320px; line-height: 1.6; }

/* ===== 页面批注底部队列（P0，2026-10-28） ===== */
.anno-dock {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  z-index: 40;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(16, 22, 31, 0.92);
  border: 1px solid rgba(249, 115, 22, 0.35);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  backdrop-filter: blur(10px);
  font-size: 12px;
  color: #cfd9e6;
  pointer-events: auto;
}
.anno-dock-n {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  background: #f97316;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}
.anno-dock-txt { color: #b9c6d8; min-width: 0; }
.anno-dock-grow { flex: 1; }
.anno-modes {
  display: inline-flex;
  flex: none;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
}
.anno-modes button {
  border: 0;
  border-radius: 4px;
  padding: 3px 6px;
  background: transparent;
  color: #8b98ab;
  font-size: 10.5px;
  cursor: pointer;
  white-space: nowrap;
}
.anno-modes button:hover { color: #cfd9e6; }
.anno-modes button.active { background: rgba(249, 115, 22, 0.18); color: #ffb27a; }
.anno-dock-ghost {
  border: 0;
  background: none;
  color: #8b98ab;
  font-size: 11.5px;
  cursor: pointer;
  padding: 3px 8px;
}
.anno-dock-ghost:hover { color: #cfd9e6; }
.anno-dock-send {
  border: 0;
  border-radius: 7px;
  background: #3b7cff;
  color: #fff;
  font-size: 11.5px;
  font-weight: 600;
  padding: 5px 13px;
  cursor: pointer;
}
.anno-dock-send:hover { background: #2f6bff; }

</style>

<!-- ⋮ 更多菜单的排版修正（必须非 scoped）：菜单 popper 被 Element 传送到 body，
     其 .el-dropdown-menu 容器不带本组件的 data-v-*，scoped 选择器命不中。
     修的是 2026-12-20 真机截图实测的两处：① 长文案换行后压住右侧键帽；② 条目变多后
     菜单超出视口、最底部一项被裁切看不到。用 popper-class 命名空间隔离，不外泄。 -->
<style>
.browser-more-popper .el-dropdown-menu {
  max-height: min(72vh, 640px); overflow-y: auto;
}
.browser-more-popper .el-dropdown-menu__item {
  display: flex; align-items: center; gap: 16px; white-space: nowrap;
}
.browser-more-popper .el-dropdown-menu__item .menu-kbd {
  float: none; margin-left: auto; flex: 0 0 auto; white-space: nowrap;
}

</style>
