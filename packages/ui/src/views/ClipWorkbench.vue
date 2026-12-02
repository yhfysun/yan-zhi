<!--
  ClipWorkbench.vue —— 剪辑模式（第六模式 clip，路由 /clip）

  布局按主流剪辑软件（剪映专业版 / Premiere / DaVinci）的四区惯例：
  ┌ 顶栏：工程信息 + 规格 + 导出 ─────────────────────────────┐
  │ 素材库   │ 预览监视器（居中留黑）      │ 检视器/对话（切换） │
  │ (左)     ├────────────────────────────┤                    │
  │          │ 工具条 + 多轨时间轴（下）   │ (右)               │
  └──────────┴────────────────────────────┴────────────────────┘

  ★ 高度：根节点必须 `flex: 1` 而不是 `height: 100%` —— 上层 `.main-content` 是
    flex 列容器（见 App.vue），子元素写 height:100% 拿不到父高，整页会缩成内容高度
    挤在上半屏（上一版踩到）。
  ★ 与智能体共用同一份工程（clip-project.json）：时间轴改动即时落盘，
    对话里剪辑师改的也是这份文件，点刷新即可看到模型改的结果。
  ★ 预览/时间轴深色是**视频工作区惯例**（监视器留黑 + 轨道对比度），不是主题色。
-->
<template>
  <div class="clip-page" :class="[`is-lead-${lead}`]">
    <!-- ===== 顶栏（编辑视图专属；项目列表视图有自己的头部） ===== -->
    <header v-show="view === 'editor'" class="cp-top">
      <button class="cp-btn ghost" title="返回项目列表" @click="backToList">
        <el-icon :size="13"><Back /></el-icon>项目
      </button>
      <span class="cp-badge"><el-icon :size="13"><VideoCamera /></el-icon>剪辑模式</span>
      <input v-model="projectName" class="cp-name-input" :placeholder="'未命名剪辑'" @change="save" />
      <span class="cp-meta">{{ clipCount }} 段 · {{ textCount }} 字幕 · {{ totalDurationLabel }}</span>
      <span class="cp-tag" :title="'输出规格在建项目时确定，改规格请新建项目'">{{ outSize }}@{{ outFps }}</span>
      <select
        v-model="outputQuality"
        class="cp-quality"
        title="导出质量档：省流（体积小）/ 推荐（均衡）/ 高清（体积大）"
      >
        <option value="low">省流</option>
        <option value="std">推荐</option>
        <option value="high">高清</option>
      </select>
      <span class="cp-spacer"></span>
      <el-popover trigger="click" placement="bottom-end" :width="272" popper-class="cp-top-more-popper">
        <template #reference>
          <button class="cp-btn ghost cp-top-more" title="更多工程工具">
            <el-icon :size="13"><MoreFilled /></el-icon>更多<template v-if="activeJobCount"> ({{ activeJobCount }})</template>
          </button>
        </template>
        <div class="cp-top-more-menu">
          <label class="cp-top-more-row">
            <span>编码方式</span>
            <select
              v-model="outputEncoder"
              class="cp-quality"
              title="编码方式：CPU 兼容性最好；硬件加速更快（没有可用硬件时自动回退 CPU）"
            >
              <option value="cpu">CPU 编码</option>
              <option value="auto">硬件加速</option>
            </select>
          </label>
          <button class="cp-top-more-action" title="渲染队列：后台顺序渲染，导出不再卡住编辑" @click="openQueue">
            <el-icon :size="13"><List /></el-icon>
            <span>渲染队列</span>
            <em v-if="activeJobCount">{{ activeJobCount }}</em>
          </button>
          <button
            class="cp-top-more-action"
            title="按 BGM 节拍一键切开时间轴（需要先设 BGM）"
            :disabled="!bgm || beatCutting"
            @click="beatCut"
          >
            <el-icon :size="13"><Headset /></el-icon>
            <span>{{ beatCutting ? '卡点中…' : '一键卡点' }}</span>
          </button>
          <button class="cp-top-more-action" :title="projectDirTitle" @click="spaceDirPicker = true">
            <el-icon :size="13"><FolderOpened /></el-icon>
            <span>项目目录</span>
            <em class="text">{{ currentSpaceDir ? shortPath(currentSpaceDir) : '默认目录' }}</em>
          </button>
        </div>
      </el-popover>
      <button class="cp-btn ghost" :title="dirty ? '有未保存改动' : '已自动保存'" @click="save">
        <el-icon :size="13"><Check /></el-icon>{{ dirty ? '保存' : '已保存' }}
      </button>
      <button class="cp-btn ghost" title="重新读取工程（读取对话里剪辑师改的结果）" @click="reloadAll">
        <el-icon :size="13"><Refresh /></el-icon>刷新
      </button>
      <button class="cp-btn" :disabled="rendering" @click="render(true)">
        <el-icon :size="13"><VideoPlay /></el-icon>{{ rendering ? '渲染中…' : '预览档' }}
      </button>
      <button class="cp-btn primary" :disabled="rendering" @click="render(false)">
        <el-icon :size="13"><Download /></el-icon>导出成片
      </button>
    </header>

    <div v-if="view === 'editor' && compoundStack.length" class="cp-compound-nav">
      <button class="cp-btn ghost" title="返回项目根时间线" @click="exitCompoundTo(-1)">
        <el-icon :size="13"><Back /></el-icon>项目
      </button>
      <template v-for="(entry, i) in compoundStack" :key="entry.id">
        <span class="cp-compound-sep">/</span>
        <button class="cp-compound-crumb" :class="{ current: i === compoundStack.length - 1 }" @click="exitCompoundTo(i)">
          {{ entry.name }}
        </button>
      </template>
      <span class="cp-compound-readonly">复合片段内部编辑 · 外层只读预览</span>
    </div>

    <div
      v-show="view === 'editor'"
      ref="bodyEl"
      class="cp-body"
      :class="{ 'is-resizing-timeline': timelineResizing }"
      :style="clipLayoutStyle"
    >
      <!-- ===== 左：素材库 ===== -->
      <aside class="cp-left">
        <div class="cp-panel-head">
          <span>素材库</span>
          <span class="cp-count">{{ filteredFiles.length }}</span>
          <span class="cp-spacer"></span>
          <button class="cp-mini" title="打开内置音效库（免版权，可一键加入工程）" @click="openSfxLibrary">
            <el-icon :size="12"><Headset /></el-icon>
          </button>
          <button class="cp-mini" title="从本机导入素材（视频/图片/音频，可多选）" @click="importMedia">
            <el-icon :size="12"><FolderOpened /></el-icon>
          </button>
          <button class="cp-mini" title="从 AI 导演作品库导入成片/镜头视频/演播帧" @click="dramaImportOpen = true">
            <el-icon :size="12"><Film /></el-icon>
          </button>
        </div>
        <input v-model="keyword" class="cp-input" placeholder="搜索素材…" />
        <div
          class="cp-media"
          @dragover.prevent
          @drop="onDropMedia"
        >
          <div
            v-for="f in filteredFiles"
            :key="f.id || f.path"
            class="cp-media-item"
            :title="`${f.name}\n拖动或双击加入时间轴`"
            draggable="true"
            @dragstart="onDragStart($event, f)"
            @dblclick="appendClip(f.path)"
            @contextmenu.prevent.stop="onMediaMenu($event, f)"
          >
            <span class="cp-media-icon">
              <el-icon :size="16"><VideoCamera v-if="isVideo(f)" /><Picture v-else-if="isImage(f)" /><Headset v-else /></el-icon>
            </span>
            <span class="cp-media-name">{{ f.name }}</span>
          </div>
          <div v-if="!filteredFiles.length" class="cp-empty">
            还没有素材。<br />点右上角 <el-icon :size="11"><FolderOpened /></el-icon> 从本机导入，
            或把文件拖到这里；也可在对话里让剪辑师生成。
          </div>
        </div>

        <!-- 工程设置：**只读展示**。
             ★ 规格是建项目时定下的工程参数（画幅决定了时间轴比例、字幕字号基准、
               渲染规格），剪辑中途改会让已排版好的字幕与画面全部错位 ——
               剪映/Premiere 也一样：改规格 = 新建项目或新建序列，不是在编辑页随手改。
               要换规格请「项目 → 新建项目」。 -->
        <div class="cp-panel-head sub">
          <span>工程设置</span>
          <button class="cp-mini" title="换规格请新建项目" @click="newProjectDialog = true">新建</button>
        </div>
        <div class="cp-propset">
          <div class="cp-prop"><span>画幅</span><b>{{ specLabel }}</b></div>
          <div class="cp-prop"><span>帧率</span><b>{{ outFps }} fps</b></div>
          <div class="cp-prop"><span>片段</span><b>{{ clipCount }} 段</b></div>
          <div class="cp-prop"><span>字幕</span><b>{{ textCount }} 条</b></div>
          <div class="cp-prop"><span>时长</span><b>{{ totalDurationLabel }}</b></div>
          <div class="cp-prop">
            <span>补帧</span>
            <select
              v-model="outputInterpolate"
              class="cp-select cp-select-mini"
              title="非 AI 补帧：把输出帧率补到工程帧率。输出帧率高于素材帧率时才有效；光流较慢，快速运动可能有伪影"
            >
              <option value="off">关闭</option>
              <option value="blend">混合（快）</option>
              <option value="mci">光流（慢）</option>
            </select>
          </div>
          <div class="cp-ins-hint">非 AI 补帧；输出帧率高于素材帧率时才有意义</div>
        </div>

        <!-- 智能抠像（P2-1）：运行时探测 + 模型下载（用户显式触发）。
             ★ 缺模型时如实显示"可下载或手动放置"，绝不静默自动下载。
             ★ 抠像效果以导出/代理为准；实时单帧预览不做抠像。 -->
        <div class="cp-panel-head sub cp-collapsible-head">
          <button
            class="cp-collapse-trigger"
            type="button"
            :aria-expanded="mattePanelExpanded"
            @click="mattePanelExpanded = !mattePanelExpanded"
          >
            <el-icon :size="11"><component :is="mattePanelExpanded ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
            <span>智能抠像</span>
            <span class="cp-collapse-status" :class="{ ok: matteInfo?.ok, bad: matteInfo && !matteInfo.ok }">{{ mattePanelSummary }}</span>
          </button>
          <button class="cp-mini" :disabled="matteProbing" title="重新探测 Python / onnxruntime / ONNX 抠像模型" @click.stop="probeMatte">
            <el-icon :size="11" :class="{ 'cp-spin': matteProbing }"><Refresh /></el-icon>
          </button>
        </div>
        <div v-show="mattePanelExpanded" class="cp-matte">
          <div v-if="matteProbing" class="cp-ins-hint">正在探测运行时…</div>
          <template v-else-if="matteInfo">
            <div class="cp-matte-state" :class="matteInfo.ok ? 'ok' : 'bad'">
              {{ matteInfo.ok ? '可用' : '不可用' }}
              <span v-if="matteInfo.modelId" class="cp-matte-ver">模型 {{ matteInfo.modelId }}</span>
              <span v-if="matteInfo.onnxruntime" class="cp-matte-ver">onnxruntime {{ matteInfo.onnxruntime }}</span>
            </div>
            <div v-if="matteInfo.modelPath" class="cp-matte-path" :title="matteInfo.modelPath">{{ matteInfo.modelPath }}</div>
            <div class="cp-ins-hint">
              {{ matteInfo.ok
                ? '运行时已就绪；在片段属性面板开启「智能抠像」即可（效果以导出/代理为准）。'
                : '缺模型或运行时：可点下方「下载模型」，或按指引手动放置（不会自动下载）。' }}
            </div>
            <div v-if="matteModels.length" class="cp-matte-models">
              <label v-for="m in matteModels" :key="m.id" class="cp-matte-model">
                <input
                  v-model="matteSelectedModel"
                  type="radio"
                  :value="m.id"
                  :disabled="matteDownloading || !m.downloadable"
                />
                <span class="cp-matte-model-name">
                  {{ m.label }}（{{ m.approxSizeMB }}MB）
                  <em v-if="m.installed">已安装</em>
                  <em v-else-if="m.manualOnly" class="bad">仅手动放置</em>
                </span>
                <span class="cp-ins-hint">
                  {{ m.license }}
                  <template v-if="m.sources.length"> · {{ m.sources.length }} 个源（境内/外按序回退）</template>
                </span>
              </label>
              <button
                class="cp-btn full"
                :disabled="matteDownloading || !matteDownloadTarget"
                @click="downloadMatteModel"
              >
                {{ matteDownloading ? '下载中…（大模型可能较久）' : `下载模型${matteDownloadTarget ? `：${matteDownloadTarget.label}` : ''}` }}
              </button>
            </div>
            <pre v-if="matteDownloadNote" class="cp-matte-guide">{{ matteDownloadNote }}</pre>
            <pre class="cp-matte-guide">{{ matteInfo.guidance.join('\n') }}</pre>
          </template>
          <div v-else class="cp-ins-hint">尚未探测（点右上刷新）。</div>
        </div>

        <!-- 音效链（整片）：降噪/响度归一/变声/混响… 按顺序串联 -->
        <div class="cp-panel-head sub">
          <span>音效</span>
          <button v-if="audioFx.length" class="cp-mini" title="清除音效链" @click="clearAudioFx">
            <el-icon :size="11"><Delete /></el-icon>
          </button>
        </div>
        <div class="cp-sfx">
          <div v-if="audioFx.length" class="cp-sfx-chain">
            <span v-for="(id, i) in audioFx" :key="i" class="cp-sfx-tag" :title="audioFxLabel(id)">
              {{ audioFxLabel(id) }}
              <el-icon :size="10" class="cp-sfx-x" @click="removeAudioFx(i)"><Close /></el-icon>
            </span>
          </div>
          <select class="cp-select" :value="''" @change="onPickAudioFx">
            <option value="">{{ audioFx.length ? '继续添加…' : '选择音效…' }}</option>
            <optgroup v-for="g in AUDIO_GROUPS" :key="g.group" :label="g.group">
              <option
                v-for="e in g.items"
                :key="e.id"
                :value="e.id"
                :title="e.desc"
                :disabled="e.id === 'none' || audioFx.includes(e.id)"
              >{{ e.label }}{{ audioFx.includes(e.id) ? '（已添加）' : '' }}</option>
            </optgroup>
          </select>
          <div class="cp-ins-hint">按顺序串联；降噪、响度归一等建议放前面</div>
        </div>

        <div class="cp-panel-head sub">
          <span>背景音乐</span>
          <button v-if="bgm" class="cp-mini" title="移除 BGM" @click="clearBgm">移除</button>
        </div>
        <div class="cp-bgm">
          <template v-if="bgm">
            <div class="cp-bgm-name" :title="bgm.file">{{ baseName(bgm.file) }}</div>
            <label class="cp-row">
              <span>音量</span>
              <input v-model.number="bgmVolume" class="cp-range" type="range" min="0" max="1" step="0.05" @change="applyBgm" />
              <span class="cp-val">{{ bgmVolume.toFixed(2) }}</span>
            </label>
            <label class="cp-check">
              <input v-model="bgmDuck" type="checkbox" @change="applyBgm" />
              说话时自动压低
            </label>
          </template>
          <div v-else class="cp-empty small">拖入音频素材即设为 BGM</div>
        </div>
        <div
          class="cp-pane-resizer is-left"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整素材栏宽度"
          tabindex="0"
          title="拖动调整素材栏宽度；双击恢复"
          @mousedown.prevent="leftR.startDrag($event, 'left')"
          @dblclick="resetClipWidth('left')"
          @keydown.left.prevent="nudgeClipWidth('left', -16)"
          @keydown.right.prevent="nudgeClipWidth('left', 16)"
        ></div>
      </aside>

      <!-- ===== 中：监视器 + 时间轴 ===== -->
      <main class="cp-center">
        <!-- 监视器 -->
        <section class="cp-monitor">
          <div class="cp-monitor-stage" ref="stageEl">
            <!-- ★★ 实时预览：拖动播放头即时出帧（边剪辑边预览）。
                 这是剪辑工作台的核心体验 —— 改一下马上看到；此前只有"渲染完才能看"。 -->
            <img
              v-if="monitorMode === 'live' && liveFrameUrl"
              ref="liveImgEl"
              class="cp-video cp-live-frame"
              :style="stageStyle"
              :src="liveFrameUrl"
              :alt="`预览帧 ${playhead.toFixed(2)}s`"
              @error="onFrameError"
              @load="measureStageBox"
            />
            <div v-else-if="monitorMode === 'live' && frameLoading" class="cp-monitor-empty">
              <el-icon :size="24" class="cp-spin"><Loading /></el-icon>
              <span>正在取帧…</span>
            </div>
            <video
              v-else-if="monitorMode === 'clip' && previewUrl"
              ref="videoEl"
              class="cp-video"
              :style="stageStyle"
              :src="previewUrl"
              controls
              @timeupdate="onTimeUpdate"
              @loadedmetadata="onLoadedMeta"
              @play="clipPlaying = true"
              @pause="clipPlaying = false"
            ></video>
            <!-- ★★ 段代理预览（P0-10）：每段按指纹取 480p 代理 mp4 顺序连播。
                 改一段只重取那一段（URL 带段下标 + 工程版本）；
                 节奏（0.3s 转场/卡点）只有连续播放才看得出来，单帧做不到。 -->
            <video
              v-else-if="monitorMode === 'proxy' && proxyClipUrl"
              ref="proxyVideoEl"
              class="cp-video"
              :style="stageStyle"
              :src="proxyClipUrl"
              @timeupdate="onProxyTimeUpdate"
              @loadedmetadata="onProxyLoadedMeta"
              @ended="onProxyEnded"
              @error="onProxyError"
            ></video>
            <div v-else-if="monitorMode === 'proxy' && proxyLoading" class="cp-monitor-empty">
              <el-icon :size="24" class="cp-spin"><Loading /></el-icon>
              <span>正在生成代理…</span>
            </div>
            <div v-else-if="monitorMode === 'proxy' && proxyError" class="cp-monitor-empty">
              <span>{{ proxyError }}</span>
              <button class="cp-mini" @click="loadProxyForPlayhead">重试</button>
            </div>
            <div v-else class="cp-monitor-empty">
              <el-icon :size="30"><VideoPlay /></el-icon>
              <span>{{ monitorHint }}</span>
            </div>
            <!-- 非主轨只在当前播放头窗口内挂一个代理视频；声音仍只由主轨代理输出。 -->
            <template v-if="monitorMode === 'proxy' && proxyClipUrl">
              <video
                v-for="layer in proxyOverlayLayers"
                :key="`${layer.trackId}:${layer.itemId}`"
                :ref="(el) => setProxyOverlayVideo(layer.trackId, layer.itemId, el)"
                class="cp-video cp-proxy-overlay"
                :style="proxyOverlayStyle(layer)"
                :src="proxyOverlayUrl(layer)"
                muted
                playsinline
                preload="auto"
                @loadedmetadata="onProxyOverlayLoadedMeta(layer)"
              ></video>
            </template>
            <!-- ★★ 矢量图层实时合成（P1-10 / C-1）：字幕/贴纸画在 DOM 上，
                 代理模式再叠一路画中画 <video>；拖动不经服务端，松手才落盘。
                 盒子按底图（<img>/<video>）的实际渲染框定位 —— 舞台有黑边，
                 直接 inset:0 会让竖屏工程整体错位。 -->
            <div v-if="vectorLayerVisible" class="cp-vector-frame" :style="vectorFrameStyle">
              <ClipVectorLayer
                :box-width="vecBox.width"
                :box-height="vecBox.height"
                :playhead="playhead"
                :texts="texts"
                :stickers="stickers"
                :overlays="overlays"
                :pip-mode="monitorMode === 'proxy' ? 'video' : 'hit'"
                :playing="proxyPlaying"
                :selected-text-id="selectedTextId"
                :selected-sticker-id="selectedStickerId"
                :selected-overlay-id="selectedOverlayId"
                :src-of="layerMediaUrl"
                @select="onVectorSelect"
                @commit="onVectorCommit"
              />
            </div>
            <!-- 画面角标：告诉用户现在看的是实时帧还是代理 -->
            <span
              v-if="monitorMode === 'live' && liveFrameUrl && !frameLoading"
              class="cp-live-badge"
              title="实时预览（与成片可能有细微差异）：底图是服务端抽的合成帧，字幕/贴纸由前端叠加"
            >
              <el-icon :size="10"><View /></el-icon>实时 · 矢量图层合成
            </span>
            <span
              v-if="monitorMode === 'proxy' && proxyClipUrl"
              class="cp-live-badge"
              title="代理预览 · 矢量图层实时合成：480p 代理画面 + 前端字幕/贴纸/画中画，码率低于成片，仅供预览"
            >
              <el-icon :size="10"><View /></el-icon>代理预览 · 矢量图层实时合成
            </span>
            <!-- 取帧失败如实展示（不静默空白）；后端已给出具体原因 -->
            <span v-if="monitorMode === 'live' && frameError" class="cp-live-err" :title="frameError">{{ frameError }}</span>
          </div>
          <div class="cp-transport">
            <button class="cp-btn ghost cp-transport-btn" title="回到开头" aria-label="回到开头" @click="seek(0)"><el-icon :size="13"><DArrowLeft /></el-icon></button>
            <button class="cp-mini cp-transport-btn" title="上一帧（,）" aria-label="上一帧" :disabled="!clipCount" @click="stepFrame(-1)">
              <el-icon :size="14"><CaretLeft /></el-icon>
            </button>
            <button
              class="cp-mini cp-play-btn"
              :disabled="!clipCount"
              :title="`${transportPlaying ? '暂停' : '播放'}（空格）`"
              :aria-label="transportPlaying ? '暂停' : '播放'"
              @click="togglePlay"
            >
              <el-icon :size="16"><component :is="transportPlaying ? 'VideoPause' : 'VideoPlay'" /></el-icon>
            </button>
            <button class="cp-mini cp-transport-btn" title="下一帧（.）" aria-label="下一帧" :disabled="!clipCount" @click="stepFrame(1)">
              <el-icon :size="14"><CaretRight /></el-icon>
            </button>
            <span class="cp-time" :title="monitorMode === 'clip' ? '成片长度（上一次渲染的结果）' : '当前工程时长'">{{ fmtTime(playhead) }} / {{ fmtTime(monitorMode === 'clip' ? (videoDur || estTotal) : estTotal) }}</span>
            <span v-if="monitorMode === 'clip' && videoDur && Math.abs(videoDur - estTotal) > 0.5" class="cp-stale" title="成片长度与当前工程不一致：改动后需重新渲染">
              <el-icon :size="11"><WarningFilled /></el-icon>待重新渲染
            </span>
            <span v-if="monitorMode !== 'clip'" class="cp-vec-note" title="字幕/贴纸/画中画由前端实时合成；描边、底板、字体度量与 ASS 渲染存在细微差异，以成片为准">实时预览（与成片可能有细微差异）</span>
            <span class="cp-spacer"></span>
            <!-- 监视模式切换：实时帧（编辑时用）/ 代理连播（看节奏）/ 成片（核对出片） -->
            <span class="cp-seg-btns">
              <button class="cp-mini" :class="{ on: monitorMode === 'live' }" title="实时预览：拖动播放头即时出帧（编辑时用）" @click="setMonitorMode('live')">实时</button>
              <button class="cp-mini" :class="{ on: monitorMode === 'proxy' }" title="代理预览：各段 480p 代理连播，改一段只重渲一段（看节奏/转场/卡点用）。码率低于成片，仅供预览。" @click="setMonitorMode('proxy')">代理</button>
              <button class="cp-mini" :class="{ on: monitorMode === 'clip' }" title="播放已渲染的成片（核对时用）" @click="setMonitorMode('clip')">成片</button>
            </span>
            <span class="cp-zoom">
              <button class="cp-mini" title="时间轴缩小" @click="zoomBy(1/1.4)">−</button>
              <button class="cp-mini" title="时间轴放大" @click="zoomBy(1.4)">＋</button>
            </span>
          </div>
        </section>

        <!-- 时间轴 -->
        <section class="cp-timeline">
          <div
            class="cp-row-resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label="调整预览区与时间轴高度"
            tabindex="0"
            title="拖动调整时间轴高度；双击恢复"
            @pointerdown.prevent="startTimelineResize"
            @dblclick="resetTimelineHeight"
            @keydown.up.prevent="nudgeTimelineHeight(16)"
            @keydown.down.prevent="nudgeTimelineHeight(-16)"
          ></div>
          <div class="cp-toolbar">
            <button class="cp-mini" title="撤销（Ctrl+Z）" :disabled="!undoStack.length" @click="undo"><el-icon :size="13"><RefreshLeft /></el-icon></button>
            <button class="cp-mini" title="重做（Ctrl+Shift+Z）" :disabled="!redoStack.length" @click="redo"><el-icon :size="13"><RefreshRight /></el-icon></button>
            <span class="cp-toolbar-sep"></span>
            <button class="cp-mini" title="选中片段左移" :disabled="!selectedClipId" @click="moveClip(-1)"><el-icon :size="13"><ArrowLeft /></el-icon></button>
            <button class="cp-mini" title="选中片段右移" :disabled="!selectedClipId" @click="moveClip(1)"><el-icon :size="13"><ArrowRight /></el-icon></button>
            <button class="cp-mini" title="在播放头分割选中片段" :disabled="!selectedClipId" @click="splitAtPlayhead"><el-icon :size="13"><Scissor /></el-icon></button>
            <button class="cp-mini" title="复制选中片段" :disabled="!selectedClipId" @click="duplicateClip"><el-icon :size="13"><CopyDocument /></el-icon></button>
            <button class="cp-mini" title="打包为复合片段（Ctrl/Shift 可多选连续主轨片段）" :disabled="!canPackSelectedClips" @click="packSelectedAsCompound"><el-icon :size="13"><Files /></el-icon></button>
            <button class="cp-mini danger" title="删除选中片段" :disabled="!selectedClipId" @click="removeClip"><el-icon :size="13"><Delete /></el-icon></button>
            <span class="cp-toolbar-sep"></span>
            <button class="cp-mini" title="在播放头处添加一条字幕（加完在右侧属性面板编辑文案与时间）" :disabled="!clipCount" @click="addTextAtPlayhead">
              <el-icon :size="13"><EditPen /></el-icon>
            </button>
            <button class="cp-mini danger" title="删除选中字幕" :disabled="!selectedTextId" @click="removeText"><el-icon :size="13"><ChatLineSquare /></el-icon></button>
            <button class="cp-mini cp-tool-toggle" :class="{ on: timelineToolsExpanded }" title="展开或收起 AI 与素材工具" @click="timelineToolsExpanded = !timelineToolsExpanded">
              <el-icon :size="13"><Tools /></el-icon><span>工具</span>
            </button>
            <span class="cp-spacer"></span>
            <span class="cp-hint">拖动素材入轨 · 拖动播放头定位 · 选中片段/字幕改参数</span>
            <span v-if="timelineToolsExpanded" class="cp-toolbar-advanced">
              <span class="cp-toolbar-label">高级剪辑工具</span>
              <button class="cp-mini cp-toolbar-text" title="按起止时间打包主轨内容，可跨越片段剪裁边界" @click="openPackRangeDialog">
                <el-icon :size="13"><Timer /></el-icon><span>区间打包</span>
              </button>
            <!-- 语音转字幕（本地 whisper.cpp）：素材只有音频/视频时自动打轴。
                 ★ 加这条的起因（2026-10-08）：ASR 后端已通，但此前只能从**对话**触发 ——
                   工作台里"想自动打轴"却找不到入口 = 能力有了、用户用不上。 -->
            <button
              class="cp-mini"
              :title="asrRunning ? '正在识别…（本地 whisper.cpp，不上传）' : '语音转字幕：识别选中片段的语音，自动生成带时间轴的字幕（本地识别，不上传）'"
              :disabled="asrRunning || !selectedClipId"
              @click="runAsrOnSelected"
            >
              <el-icon :size="13" :class="{ 'cp-spin': asrRunning }"><Microphone /></el-icon>
            </button>
            <!-- 智能剪口播（P2-5）：识别选中片段语音 → 删静音/语气词 → 自动切段，
                 字幕/画中画等图层随剪辑一起前移。可 Ctrl+Z 撤销。 -->
            <button
              class="cp-mini"
              :title="talkingCutting ? '正在识别并剪口播…（本地 whisper.cpp）' : '智能剪口播：识别选中片段的语音，自动切掉静音与语气词（字幕/画中画会随剪辑一起前移，可撤销）'"
              :disabled="talkingCutting || !selectedClipId"
              @click="talkingCutSelected"
            >
              <el-icon :size="13" :class="{ 'cp-spin': talkingCutting }"><Crop /></el-icon>
            </button>
            <!-- 多机位（P2 MVP）：多个同时录制的机位 → 声音自动对齐 → 等间隔交替切换，
                 生成一串普通片段拍平进主轨（不做多轨；生成后可在时间轴微调切点） -->
            <button
              class="cp-mini"
              title="多机位：勾选 ≥2 个同时录制的机位视频，自动对齐后生成角度参考轨，并随时切换主轨激活机位"
              :disabled="multicamCandidates.length < 2"
              @click="openMulticam"
            >
              <el-icon :size="13"><VideoCamera /></el-icon>
            </button>
            <!-- 字幕转配音（P1-8）：把选中字幕读成配音，按字幕时间落进音频轨 -->
            <button
              class="cp-mini"
              :title="ttsRunning ? '正在合成配音…' : '字幕转配音：把选中的字幕读成配音，按字幕起点放进音频轨（时长自动对齐）'"
              :disabled="ttsRunning || !selectedTextId"
              @click="ttsSelectedText"
            >
              <el-icon :size="13" :class="{ 'cp-spin': ttsRunning }"><Microphone /></el-icon>
            </button>
            <!-- 录音（旁白/口播）：本机 MediaRecorder → 会话素材 → 播放头处音频层 -->
            <button
              class="cp-mini"
              :class="{ 'cp-rec-on': recState === 'recording' }"
              :title="recState === 'recording' ? '正在录音…（点开弹窗可停止）' : '录音：用麦克风录一段旁白/口播，保存后按播放头位置放进音频轨（本机处理）'"
              :disabled="recState === 'requesting' || recState === 'saving'"
              @click="openRecorder"
            >
              <el-icon :size="13"><Microphone /></el-icon>
            </button>
            <!-- 剪辑配方（P1-11）：一组已验证的 op，填参数一键套用 -->
            <button
              class="cp-mini"
              title="剪辑配方：把一组已验证的操作（调色/运镜/音效/标题…）填参数一键套用"
              :disabled="!clipCount"
              @click="openRecipes"
            >
              <el-icon :size="13"><MagicStick /></el-icon>
            </button>
            <!-- 贴纸库（P1-1）：免版权贴纸，点一下放到播放头 -->
            <button
              class="cp-mini"
              title="贴纸库：免版权贴纸，点一下放到播放头；插画级贴纸请右键图片素材「设为贴纸」"
              :disabled="!clipCount"
              @click="openStickerLib"
            >
              <el-icon :size="13"><Picture /></el-icon>
            </button>
            <!-- 特效层（P1-3）：闪光/漏光/星点/颗粒，点一下放到播放头，有时长可叠加 -->
            <button
              class="cp-mini"
              title="特效：闪光 / 漏光 / 星点闪烁 / 胶片颗粒。点一下在播放头加一段（默认 1.5 秒），可叠加、可在右侧改时间与强度"
              :disabled="!clipCount"
              @click="effectLibOpen = true"
            >
              <el-icon :size="13"><Star /></el-icon>
            </button>
            <button
              class="cp-mini"
              :title="beatRunning ? '正在分析节拍…' : '智能踩点：分析 BGM（或选中片段）的节拍，按节拍自动切分片段'"
              :disabled="beatRunning || !clipCount"
              @click="splitAtBeats"
            >
              <el-icon :size="13" :class="{ 'cp-spin': beatRunning }"><Headset /></el-icon>
            </button>
            <button
              class="cp-mini"
              title="一句话成片：把需求交给剪辑师智能体（它会用当前工程素材自动剪、配字幕、出预览档）"
              :disabled="!clipCount"
              @click="askAgentOneShot"
            >
              <el-icon :size="13"><VideoPlay /></el-icon>
            </button>
            <button
              class="cp-mini"
              title="AI 配乐：本地合成器生成器乐 BGM（模型写和弦与旋律，不含人声）"
              @click="openMusicDialog"
            >
              <el-icon :size="13"><MagicStick /></el-icon>
            </button>
            </span>
          </div>

          <div class="cp-tl">
            <!-- 轨道名（固定不滚动）：视频/音频轨动态渲染，其余为定时图层行 -->
            <div class="cp-tl-labels">
              <div class="cp-tl-label head"></div>
              <div
                v-for="(tr, ti) in videoTrackRows"
                :key="tr.id"
                class="cp-tl-label cp-track-head"
                :class="{ dim: tr.hidden, main: ti === 0, angle: isMulticamAngleTrack(tr) }"
                :draggable="!isMulticamAngleTrack(tr)"
                :title="isMulticamAngleTrack(tr) ? '多机位角度参考轨（只读，不参与手动排序）' : ti === 0 ? '主轨（合成底片，固定第一位）' : '拖动可调整叠放顺序（后面的轨盖前面的）'"
                @dragstart="onTrackDragStart(tr)"
                @dragover.prevent
                @drop="onTrackDrop(tr.id)"
              >
                <el-icon :size="12"><VideoCamera /></el-icon>
                <span class="cp-th-name">{{ tr.name || (ti === 0 ? '主轨' : `视频${ti + 1}`) }}</span>
                <span v-if="isMulticamAngleTrack(tr)" class="cp-th-actions">
                  <span class="cp-th-angle-badge">角度</span>
                  <button class="cp-th-btn" title="打开所属多机位组并切换角度" aria-label="切换机位" @click.stop="openMulticamForTrack(tr)">
                    <el-icon :size="12"><VideoCamera /></el-icon>
                  </button>
                </span>
                <span v-else class="cp-th-actions">
                  <button class="cp-th-btn" :title="tr.hidden ? '显示该轨' : '隐藏该轨'" :aria-label="tr.hidden ? '显示轨道' : '隐藏轨道'" @click="toggleTrack('hidden', tr.id)">
                    <el-icon :size="12"><component :is="tr.hidden ? 'Hide' : 'View'" /></el-icon>
                  </button>
                  <el-popover
                    v-if="trackSupportsComposition(tr)"
                    trigger="click"
                    placement="right-start"
                    :width="232"
                    popper-class="cp-track-mix-popper"
                  >
                    <template #reference>
                      <button
                        class="cp-th-btn"
                        :class="{ on: hasTrackComposition(tr) }"
                        title="轨道合成：透明度与混合模式"
                        aria-label="轨道合成"
                        @click.stop
                      >
                        <el-icon :size="12"><Operation /></el-icon>
                      </button>
                    </template>
                    <div class="cp-track-mix" @mousedown.stop @click.stop @dragstart.stop.prevent>
                      <div class="cp-track-mix-title">{{ tr.name || tr.id }} · 合成</div>
                      <div class="cp-field">
                        <label>不透明度 <span class="cp-val">{{ trackOpacityPct(tr) }}%</span></label>
                        <input
                          class="cp-range"
                          type="range"
                          min="0"
                          max="100"
                          step="1"
                          :value="trackOpacityPct(tr)"
                          @input="onTrackOpacityInput(tr.id, $event)"
                          @change="onTrackOpacityCommit(tr.id)"
                        />
                      </div>
                      <div class="cp-field">
                        <label>混合模式</label>
                        <select
                          class="cp-select"
                          :value="tr.blend || 'normal'"
                          @change="onTrackBlendChange(tr.id, $event)"
                        >
                          <option v-for="b in BLEND_MODES" :key="b.id" :value="b.id">{{ b.label }}</option>
                        </select>
                      </div>
                      <button class="cp-btn full" :disabled="!hasTrackComposition(tr)" @click="resetTrackComposition(tr.id)">重置合成</button>
                    </div>
                  </el-popover>
                  <button class="cp-th-btn" :title="tr.locked ? '解锁' : '锁定（防误拖）'" :aria-label="tr.locked ? '解锁轨道' : '锁定轨道'" @click="toggleTrack('locked', tr.id)">
                    <el-icon :size="12"><component :is="tr.locked ? 'Lock' : 'Unlock'" /></el-icon>
                  </button>
                  <button class="cp-th-btn" :disabled="ti === 0" title="上移" aria-label="上移轨道" @click="moveTrack('video', tr.id, -1)"><el-icon :size="12"><ArrowUp /></el-icon></button>
                  <button class="cp-th-btn" :disabled="ti === 0" title="下移" aria-label="下移轨道" @click="moveTrack('video', tr.id, 1)"><el-icon :size="12"><ArrowDown /></el-icon></button>
                  <button class="cp-th-btn danger" :disabled="ti === 0" title="删除轨道（主轨不可删）" aria-label="删除轨道" @click="removeTrack(tr.id)"><el-icon :size="12"><Delete /></el-icon></button>
                </span>
              </div>
              <div class="cp-tl-label"><el-icon :size="12"><ChatLineSquare /></el-icon>字幕</div>
              <div
                v-for="(tr, ai) in audioTrackRows"
                :key="tr.id"
                class="cp-tl-label cp-track-head"
                :class="{ dim: tr.muted }"
                draggable="true"
                title="拖动可调整音频轨顺序"
                @dragstart="onTrackDragStart(tr)"
                @dragover.prevent
                @drop="onTrackDrop(tr.id)"
              >
                <el-icon :size="12"><Headset /></el-icon>
                <span class="cp-th-name">{{ tr.name || `音轨${ai + 1}` }}</span>
                <span class="cp-th-actions">
                  <button class="cp-th-btn" :title="tr.muted ? '取消静音' : '静音该轨'" :aria-label="tr.muted ? '取消静音' : '静音该轨'" @click="toggleTrack('muted', tr.id)">
                    <el-icon :size="12"><component :is="tr.muted ? 'Mute' : 'Headset'" /></el-icon>
                  </button>
                  <el-popover trigger="click" placement="right-start" :width="232" popper-class="cp-audio-track-volume-popper">
                    <template #reference>
                      <button
                        class="cp-th-btn"
                        :class="{ on: (tr.volume ?? 1) !== 1 }"
                        title="音频轨整体音量"
                        aria-label="音频轨整体音量"
                        @click.stop
                      >
                        <el-icon :size="12"><Operation /></el-icon>
                      </button>
                    </template>
                    <div class="cp-track-mix cp-audio-track-volume" @mousedown.stop @click.stop @dragstart.stop.prevent>
                      <div class="cp-track-mix-title">{{ tr.name || `音轨${ai + 1}` }} · 整体音量</div>
                      <div class="cp-field">
                        <label>音量 <span class="cp-val">{{ trackVolumePct(tr) }}%</span></label>
                        <input
                          class="cp-range"
                          type="range"
                          min="0"
                          max="200"
                          step="1"
                          :value="trackVolumePct(tr)"
                          @input="onAudioTrackVolumeInput(tr.id, $event)"
                          @change="onAudioTrackVolumeCommit(tr.id)"
                        />
                      </div>
                      <button class="cp-btn full" :disabled="(tr.volume ?? 1) === 1" @click="setAudioTrackVolume(tr.id, 1); onAudioTrackVolumeCommit(tr.id)">恢复 100%</button>
                    </div>
                  </el-popover>
                  <button class="cp-th-btn" :title="tr.locked ? '解锁' : '锁定（防误拖）'" :aria-label="tr.locked ? '解锁轨道' : '锁定轨道'" @click="toggleTrack('locked', tr.id)">
                    <el-icon :size="12"><component :is="tr.locked ? 'Lock' : 'Unlock'" /></el-icon>
                  </button>
                  <button class="cp-th-btn" :disabled="ai === 0" title="上移" aria-label="上移轨道" @click="moveTrack('audio', tr.id, -1)"><el-icon :size="12"><ArrowUp /></el-icon></button>
                  <button class="cp-th-btn" :disabled="ai === 0" title="下移" aria-label="下移轨道" @click="moveTrack('audio', tr.id, 1)"><el-icon :size="12"><ArrowDown /></el-icon></button>
                  <button class="cp-th-btn danger" title="删除音轨" aria-label="删除音轨" @click="removeTrack(tr.id)"><el-icon :size="12"><Delete /></el-icon></button>
                </span>
              </div>
              <div class="cp-tl-label"><el-icon :size="12"><Picture /></el-icon>画中画</div>
              <div class="cp-tl-addrow">
                <button class="cp-th-add" title="新增视频轨（B-roll / 叠加画面）" @click="addVideoTrack">＋视频轨</button>
                <button class="cp-th-add" title="新增音频轨（音效 / 多段音乐）" @click="addAudioTrack">＋音频轨</button>
              </div>
            </div>

            <div ref="tlScroll" class="cp-tl-scroll" @dragover.prevent @drop="onDropTrack" @contextmenu.prevent="onEmptyMenu">
              <div class="cp-tl-canvas" :style="{ width: canvasWidth + 'px' }">
                <!-- 刻度尺 -->
                <div class="cp-ruler" @mousedown="startScrub">
                  <div v-for="t in ticks" :key="t.sec" class="cp-tick" :style="{ left: t.x + 'px' }">
                    <span>{{ t.label }}</span>
                  </div>
                </div>

                <!-- 视频轨（S3：动态多轨；第一条 = 主轨，其余为 B-roll/叠加） -->
                <div
                  v-for="(tr, ti) in videoTrackRows"
                  :key="tr.id"
                  class="cp-track cp-vtrack"
                  :class="{ dim: tr.hidden, main: ti === 0 }"
                  :data-track-id="tr.id"
                >
                  <template v-for="(it, i) in rowVideoItems(tr)" :key="it.id">
                    <div
                      v-if="isClipItem(it)"
                      class="cp-clip"
                      :class="{ active: selectedClipIds.includes(it.id) && (ti === 0 || it.id === selectedTrackClipId), off: tr.hidden }"
                      :style="{ left: itemLeft(it.start) + 'px', width: itemWidth(it.duration) + 'px' }"
                      :title="`${ti === 0 ? `${i + 1}.` : `${ti + 1}-${i + 1}.`} ${it.segment.label || baseName(it.segment.file)}${it.segment.trimStart != null || it.segment.trimEnd != null ? `\n裁剪 ${(it.segment.trimStart ?? 0).toFixed(1)}s ~ ${it.segment.trimEnd != null ? it.segment.trimEnd.toFixed(1) + 's' : '末尾'}` : ''}\n拖动改位置/换轨，边缘拖动修剪`"
                      @click="selectTrackClip(tr, it.id, $event)"
                      @contextmenu.prevent.stop="onTrackClipMenu($event, tr, it)"
                      @mousedown="onClipMouseDown($event, tr, it)"
                    >
                      <!-- 左/右边缘把手：拖动即修剪（商用软件的标配交互，比进属性面板改数字快得多） -->
                      <span class="cp-clip-handle left" title="拖动修剪开头" @mousedown.stop="startTrim($event, tr, it, 'start')"></span>
                      <span class="cp-clip-handle right" title="拖动修剪结尾" @mousedown.stop="startTrim($event, tr, it, 'end')"></span>
                      <!-- 波形底图（有音轨的素材；服务端生成，生成失败静默无图不报错） -->
                      <img v-if="waveUrl(it.segment.file)" class="cp-clip-wave" :src="waveUrl(it.segment.file)" alt="" />
                      <span class="cp-clip-idx">{{ ti === 0 ? i + 1 : `${ti + 1}-${i + 1}` }}</span>
                      <span class="cp-clip-name">{{ it.segment.label || baseName(it.segment.file) }}</span>
                      <span class="cp-clip-tags">
                        <em v-if="it.segment.speed">{{ it.segment.speed }}x</em>
                        <em v-if="it.segment.kenburns">运镜</em>
                        <em v-if="it.segment.colorPreset">{{ it.segment.colorPreset }}</em>
                        <em v-if="it.segment.audioFile">配音</em>
                        <em v-if="it.segment.fadeIn || it.segment.fadeOut">淡入淡出</em>
                        <em v-if="it.segment.mask">蒙版</em>
                        <em v-if="it.segment.crop">裁剪</em>
                        <em v-if="it.segment.keyframes?.length">关键帧</em>
                      </span>
                    </div>
                    <div
                      v-else
                      class="cp-clip cp-compound"
                      :class="{ active: it.id === selectedCompoundId, off: tr.hidden }"
                      :style="{ left: itemLeft(it.start) + 'px', width: itemWidth(it.duration) + 'px' }"
                      :title="`复合片段 ${it.id}\n${it.duration.toFixed(1)}s · 内部 ${compoundClipCount(it)} 段\n双击进入内部编辑`"
                      @click.stop="selectCompoundTrackClip(tr, it.id)"
                      @dblclick.stop="enterCompound(tr, it)"
                      @contextmenu.prevent.stop="onCompoundMenu($event, tr, it)"
                    >
                      <el-icon :size="13" class="cp-compound-icon"><Files /></el-icon>
                      <span class="cp-clip-idx">{{ ti === 0 ? i + 1 : `${ti + 1}-${i + 1}` }}</span>
                      <span class="cp-clip-name">复合片段 · {{ compoundClipCount(it) }} 段</span>
                      <span class="cp-clip-tags"><em>复合</em></span>
                    </div>
                  </template>
                  <!-- 主轨空档：虚线占位（允许留空；渲染时补黑） -->
                  <template v-if="ti === 0">
                    <div
                      v-for="g in mainGaps"
                      :key="`gap-${g.start}`"
                      class="cp-gap"
                      :style="{ left: itemLeft(g.start) + 'px', width: Math.max(10, (g.end - g.start) * pxPerSec) + 'px' }"
                      title="空档（主轨允许留空，渲染时补黑）"
                    ></div>
                  </template>
                  <div v-if="!tr.items.length" class="cp-track-empty">{{ ti === 0 ? '把左侧素材拖到这里' : '空轨道：把素材拖进来，或右键素材「放到该轨」' }}</div>
                </div>

                <!-- 字幕轨 -->
                <div class="cp-track">
                  <div
                    v-for="(t, i) in texts"
                    :key="t.id"
                    class="cp-text"
                    :class="{ active: t.id === selectedTextId }"
                    :style="{ left: (t.start * pxPerSec) + 'px', width: Math.max(24, (t.end - t.start) * pxPerSec) + 'px' }"
                    :title="`T${i + 1} ${t.text}\n${t.start.toFixed(1)}s ~ ${t.end.toFixed(1)}s${t.animation ? `\n动画：${animationLabel(t.animation)}` : ''}`"
                    @click="selectText(t.id)"
                    @contextmenu.prevent.stop="onTextMenu($event, t)"
                  >
                    <span class="cp-text-txt">{{ t.text }}</span>
                    <em v-if="t.animation" class="cp-text-anim">{{ animationLabel(t.animation) }}</em>
                  </div>
                  <button v-if="!texts.length" class="cp-track-empty cp-track-empty-btn" :disabled="!clipCount" title="在播放头处添加一条字幕（也可右键时间轴空白区）" @click="addTextAtPlayhead">＋ 点击添加字幕（说清文案与时间点也可让剪辑师加）</button>
                </div>

                <!-- 音频轨（S3：动态多音轨；第一条同时承载整片 BGM） -->
                <div
                  v-for="(tr, ai) in audioTrackRows"
                  :key="tr.id"
                  class="cp-track cp-atrack"
                  :class="{ dim: tr.muted }"
                  :data-track-id="tr.id"
                >
                  <div
                    v-if="ai === 0 && bgm"
                    class="cp-audio cp-bgm"
                    :style="{ left: 0, width: Math.max(60, estTotal * pxPerSec) + 'px', ...(rowAudios(tr).length ? { top: '32px', height: '20px' } : {}) }"
                    title="背景音乐（整片铺底）"
                  >
                    <img v-if="waveUrl(bgm.file)" class="cp-bgm-wave" :src="waveUrl(bgm.file)" alt="" />
                    <el-icon :size="11"><Headset /></el-icon>
                    <span>{{ baseName(bgm.file) }} · 音量 {{ bgm.volume }}</span>
                  </div>
                  <div
                    v-for="(a, i) in rowAudios(tr)"
                    :key="a.id"
                    class="cp-audio cp-audio-layer"
                    :class="{ active: a.id === selectedAudioId, off: tr.muted }"
                    :style="{ left: itemLeft(a.start) + 'px', width: itemWidth(a.duration) + 'px', top: '4px', height: '24px' }"
                    :title="`${ai === 0 ? `音频${i + 1}` : `音轨${ai + 1}-${i + 1}`} ${baseName(a.file)}\n${a.start.toFixed(1)}s ~ ${(a.start + a.duration).toFixed(1)}s\n音量 ${(a.volume ?? 1).toFixed(2)}${a.fadeIn ? ` · 淡入 ${a.fadeIn}s` : ''}${a.fadeOut ? ` · 淡出 ${a.fadeOut}s` : ''}\n拖动改位置/换轨`"
                    @click="selectAudio(a.id)"
                    @contextmenu.prevent.stop="onAudioMenuById($event, a.id)"
                    @mousedown="onAudioMouseDown($event, tr, a)"
                  >
                    <el-icon :size="11"><Headset /></el-icon>
                    <span>{{ baseName(a.file) }}</span>
                  </div>
                  <div v-if="ai === 0 && !bgm && !rowAudios(tr).length" class="cp-track-empty">右键音频素材 → 设为 BGM / 音效</div>
                  <div v-if="ai > 0 && !tr.items.length" class="cp-track-empty">空音轨：拖动音频片段到这里</div>
                </div>
                <div v-if="!audioTrackRows.length" class="cp-track">
                  <div class="cp-track-empty">右键音频素材 → 设为 BGM / 音效，或点左侧「＋音频轨」</div>
                </div>

                <!-- 画中画轨（叠加轨）：右键素材 → 设为画中画 -->
                <div class="cp-track">
                  <div
                    v-for="(o, i) in overlays"
                    :key="o.id"
                    class="cp-pip"
                    :class="{ active: o.id === selectedOverlayId }"
                    :style="{ left: (o.start * pxPerSec) + 'px', width: Math.max(24, (o.end - o.start) * pxPerSec) + 'px' }"
                    :title="`PiP${i + 1} ${baseName(o.file)}\n${o.start.toFixed(1)}s ~ ${o.end.toFixed(1)}s\n${OVERLAY_POSITIONS.find((p) => p.id === o.pos)?.label || '右下'} · ${(o.scale ?? 0.35).toFixed(2)}×`"
                    @click="selectOverlay(o.id)"
                    @contextmenu.prevent.stop="onOverlayMenu($event, o)"
                  >
                    <span class="cp-clip-name">{{ baseName(o.file) }}</span>
                  </div>
                  <div v-if="!overlays.length" class="cp-track-empty">右键素材 → 设为画中画</div>
                </div>

                <!-- 贴纸轨（P1-1）：右键图片 → 设为贴纸；或点工具栏「贴纸」从库添加 -->
                <div class="cp-track">
                  <div
                    v-for="(s, i) in stickers"
                    :key="s.id"
                    class="cp-pip cp-sticker"
                    :class="{ active: s.id === selectedStickerId }"
                    :style="{ left: (s.start * pxPerSec) + 'px', width: Math.max(24, (s.end - s.start) * pxPerSec) + 'px' }"
                    :title="`贴纸${i + 1} ${baseName(s.file)}\n${s.start.toFixed(1)}s ~ ${s.end.toFixed(1)}s\n宽度 ${((s.scale ?? 0.3) * 100).toFixed(0)}%`"
                    @click="selectSticker(s.id)"
                    @contextmenu.prevent.stop="onStickerMenu($event, s)"
                  >
                    <el-icon :size="11"><MagicStick /></el-icon>
                    <span class="cp-clip-name">{{ baseName(s.file) }}</span>
                  </div>
                  <div v-if="!stickers.length" class="cp-track-empty">右键图片 → 设为贴纸，或点工具栏「贴纸」从库添加</div>
                </div>

                <!-- 特效轨（P1-3）：每条自带时间窗口，可叠加 -->
                <div class="cp-track">
                  <div
                    v-for="(e, i) in effects"
                    :key="e.id"
                    class="cp-pip cp-effect"
                    :class="{ active: e.id === selectedEffectId }"
                    :style="{ left: (e.start * pxPerSec) + 'px', width: Math.max(24, (e.end - e.start) * pxPerSec) + 'px' }"
                    :title="`特效${i + 1} ${effectLabel(e.fx)}\n${e.start.toFixed(1)}s ~ ${e.end.toFixed(1)}s\n强度 ${((e.intensity ?? effectDefaultIntensity(e.fx)) * 100).toFixed(0)}%`"
                    @click="selectEffect(e.id)"
                    @contextmenu.prevent.stop="onEffectMenu($event, e)"
                  >
                    <el-icon :size="11"><Star /></el-icon>
                    <span class="cp-clip-name">{{ effectLabel(e.fx) }}</span>
                  </div>
                  <div v-if="!effects.length" class="cp-track-empty">点工具栏「特效」添加闪光 / 漏光 / 星点 / 颗粒</div>
                </div>

                <!-- 播放头 -->
                <div class="cp-playhead" :style="{ left: (playhead * pxPerSec) + 'px' }">
                  <span class="cp-playhead-knob"></span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <!-- ===== 右：检视器 / AI 剪辑师 ===== -->
      <aside
        class="cp-right"
        :class="{ compact: rightPanelCollapsed, 'is-chat': rightTab === 'chat' }"
      >
        <div
          v-if="!rightPanelCollapsed"
          class="cp-pane-resizer is-right"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整属性与剪辑师面板宽度"
          tabindex="0"
          title="拖动调整右侧面板宽度；双击恢复"
          @mousedown.prevent="rightR.startDrag($event, 'right')"
          @dblclick="resetClipWidth('right')"
          @keydown.left.prevent="nudgeClipWidth('right', 16)"
          @keydown.right.prevent="nudgeClipWidth('right', -16)"
        ></div>
        <div v-if="rightPanelCollapsed" class="cp-right-rail">
          <button class="cp-rail-btn" title="展开属性 / 剪辑师面板" @click="rightPanelCollapsed = false">
            <el-icon :size="15"><DArrowLeft /></el-icon>
          </button>
          <button class="cp-rail-btn" title="属性" @click="rightTab = 'inspector'; rightPanelCollapsed = false">
            <el-icon :size="16"><EditPen /></el-icon>
            <span>属性</span>
          </button>
          <button class="cp-rail-btn" title="AI 剪辑师" @click="rightTab = 'chat'; rightPanelCollapsed = false">
            <el-icon :size="16"><ChatLineSquare /></el-icon>
            <span>剪辑师</span>
          </button>
        </div>
        <template v-else>
          <div class="cp-tabs">
            <button class="cp-tab" :class="{ on: rightTab === 'inspector' }" @click="rightTab = 'inspector'">属性</button>
            <button class="cp-tab" :class="{ on: rightTab === 'chat' }" @click="rightTab = 'chat'">AI 剪辑师</button>
            <button class="cp-tabs-collapse" title="收起右侧面板" @click="rightPanelCollapsed = true">
              <el-icon :size="14"><DArrowRight /></el-icon>
            </button>
          </div>

        <div v-show="rightTab === 'inspector'" class="cp-ins">
          <!-- 片段属性 -->
          <template v-if="selectedClip">
            <div class="cp-ins-head">
              <span class="cp-ins-title">片段 {{ selectedClipIndex + 1 }}</span>
              <span class="cp-ins-sub">{{ baseName(selectedClip.file) }}</span>
              <button class="cp-mini" title="在播放头定格一帧，插入为静止画面（3 秒，可改时长）" @click="freezeAtPlayhead">
                <el-icon :size="12"><VideoPlay /></el-icon>
              </button>
            </div>
            <div class="cp-field">
              <label>起点 / 终点（秒）</label>
              <div class="cp-field-row">
                <input v-model.number="clipPatch.trimStart" class="cp-num wide" type="number" step="0.1" min="0" placeholder="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="clipPatch.trimEnd" class="cp-num wide" type="number" step="0.1" min="0" placeholder="末尾" />
              </div>
            </div>
            <div v-if="!selectedIsImage" class="cp-field">
              <label>变速 <span class="cp-val">{{ (clipPatch.speed ?? 1).toFixed(1) }}×</span></label>
              <input v-model.number="clipPatch.speed" class="cp-range" type="range" min="0.25" max="4" step="0.05" :disabled="clipPatch.speedCurveOn" />
              <label class="cp-check">
                <input v-model="clipPatch.speedCurveOn" type="checkbox" />
                曲线变速（起 / 中 / 止三段）
              </label>
              <template v-if="clipPatch.speedCurveOn">
                <div class="cp-field-row">
                  <input v-model.number="clipPatch.spStart" class="cp-num wide" type="number" min="0.25" max="4" step="0.05" title="起点倍速" />
                  <input v-model.number="clipPatch.spMid" class="cp-num wide" type="number" min="0.25" max="4" step="0.05" title="中点倍速" />
                  <input v-model.number="clipPatch.spEnd" class="cp-num wide" type="number" min="0.25" max="4" step="0.05" title="终点倍速" />
                </div>
                <span class="cp-ins-hint">0.25~4 倍。中间 0.4 + 两端 1 = 慢动作爆点；两端 3 = 加速过场。时长会变，字幕时间要重排</span>
              </template>
            </div>
            <div v-if="selectedIsImage" class="cp-field">
              <label>静止/运镜</label>
              <div class="cp-field-row">
                <select v-model="clipPatch.kenburnsDir" class="cp-num wide" title="图片运镜方式">
                  <option value="none">静止（定格）</option>
                  <option value="in">缓慢推近</option>
                  <option value="out">缓慢拉远</option>
                </select>
                <input v-model.number="clipPatch.kenburnsDuration" class="cp-num wide" type="number" min="0.5" max="60" step="0.5" title="这一张图持续几秒" />
              </div>
            </div>
            <div class="cp-field">
              <label>音量 <span class="cp-val">{{ (clipPatch.volume ?? 1).toFixed(2) }}</span></label>
              <input v-model.number="clipPatch.volume" class="cp-range" type="range" min="0" max="2" step="0.05" />
            </div>
            <!-- 升降调（P1-7）：只改音高不改时长 -->
            <div v-if="!selectedIsImage" class="cp-field">
              <label>升降调 <span class="cp-val">{{ (clipPatch.pitch ?? 0) > 0 ? '+' : '' }}{{ (clipPatch.pitch ?? 0).toFixed(0) }} 半音</span></label>
              <input v-model.number="clipPatch.pitch" class="cp-range" type="range" min="-12" max="12" step="1" />
              <div class="cp-ins-hint">只改音高、不改时长（变调不变速）；0=不变</div>
            </div>
            <div class="cp-field">
              <label>方向（先转正再按画幅补边裁切）</label>
              <div class="cp-field-row">
                <select v-model.number="clipPatch.rotate" class="cp-num wide" title="旋转角度">
                  <option :value="0">不旋转</option>
                  <option :value="90">顺时针 90°</option>
                  <option :value="180">180°</option>
                  <option :value="270">逆时针 90°</option>
                </select>
                <select v-model="clipPatch.flip" class="cp-num wide" title="镜像翻转">
                  <option value="">不镜像</option>
                  <option value="h">左右镜像</option>
                  <option value="v">上下镜像</option>
                  <option value="both">两者都翻</option>
                </select>
              </div>
              <label class="cp-check">
                <input v-model="clipPatch.reverse" type="checkbox" />
                倒放（画面+音轨一起倒；单段 ≤ 10 秒）
              </label>
            </div>
            <!-- 调色：缩略图卡片（预览帧用**当前工程画面**渲染，看到的就是成片效果） -->
            <div class="cp-field">
              <label>调色</label>
              <EffectCardGrid
                kind="color"
                :groups="COLOR_GROUPS"
                :value="clipPatch.colorPreset || 'none'"
                :conversation-id="convId"
                :width="240"
                :height="135"
                @pick="clipPatch.colorPreset = $event"
              />
            </div>
            <div class="cp-field">
              <label>淡入 / 淡出（秒）</label>
              <div class="cp-field-row">
                <input v-model.number="clipPatch.fadeIn" class="cp-num wide" type="number" step="0.1" min="0" placeholder="0" />
                <span class="cp-tilde">/</span>
                <input v-model.number="clipPatch.fadeOut" class="cp-num wide" type="number" step="0.1" min="0" placeholder="0" />
              </div>
            </div>

            <!-- 特效：结构类效果（震动/扫描线/残影/柔光/马赛克…）—— 与调色分工 -->
            <div v-if="clipPatch.colorPreset && clipPatch.colorPreset !== 'none'" class="cp-field">
              <label>滤镜强度 <span class="cp-val">{{ Math.round((clipPatch.colorStrength ?? 1) * 100) }}%</span></label>
              <input v-model.number="clipPatch.colorStrength" class="cp-range" type="range" min="0" max="1" step="0.05" />
            </div>

            <!-- 3D LUT（P1-5）：.cube 调色（用户在网上下载的 LUT 都能用） -->
            <div class="cp-field">
              <label>LUT 调色（.cube）</label>
              <div class="cp-field-row">
                <input v-model="clipPatch.lutFile" class="cp-input" placeholder="选择或填写 .cube 路径" />
                <button class="cp-mini" title="选择 .cube 文件" @click="pickLutFile"><el-icon :size="12"><FolderOpened /></el-icon></button>
                <button v-if="clipPatch.lutFile" class="cp-mini" title="去掉 LUT" @click="clipPatch.lutFile = ''">✕</button>
              </div>
              <template v-if="clipPatch.lutFile">
                <label>LUT 强度 <span class="cp-val">{{ Math.round((clipPatch.lutStrength ?? 1) * 100) }}%</span></label>
                <input v-model.number="clipPatch.lutStrength" class="cp-range" type="range" min="0" max="1" step="0.05" />
              </template>
            </div>

            <!-- HSL 分色（P1-6）：8 个色带，选中一个调 H/S/L -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="hslOpen = !hslOpen">
                <el-icon :size="11"><component :is="hslOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>HSL 分色</span>
                <span v-if="activeHslCount" class="cp-grp-badge">{{ activeHslCount }} 个色带</span>
              </div>
              <div v-show="hslOpen" class="cp-grp-body">
                <div class="cp-seg-btns">
                  <button v-for="b in HSL_BANDS" :key="b.id" class="cp-mini" :class="{ on: hslBand === b.id }" @click="hslBand = b.id">{{ b.label }}</button>
                </div>
                <div class="cp-field">
                  <label>色相 <span class="cp-val">{{ hslSel.hue.toFixed(0) }}°</span></label>
                  <input v-model.number="hslSel.hue" class="cp-range" type="range" min="-180" max="180" step="1" />
                </div>
                <div class="cp-field">
                  <label>饱和度 <span class="cp-val">{{ hslSel.saturation.toFixed(0) }}%</span></label>
                  <input v-model.number="hslSel.saturation" class="cp-range" type="range" min="-100" max="100" step="1" />
                </div>
                <div class="cp-field">
                  <label>明度 <span class="cp-val">{{ hslSel.lightness.toFixed(0) }}%</span></label>
                  <input v-model.number="hslSel.lightness" class="cp-range" type="range" min="-100" max="100" step="1" />
                </div>
                <div class="cp-ins-hint">只影响选中的色相范围（±45° 渐变过渡）。点「应用片段参数」生效</div>
              </div>
            </div>

            <!-- 手动调节：预设之上微调明暗/冷暖/锐化/暗角 -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="adjOpen = !adjOpen">
                <el-icon :size="11"><component :is="adjOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>手动调节</span>
                <span v-if="clipPatch.adjBrightness || clipPatch.adjTemperature || clipPatch.adjVignette" class="cp-grp-badge">已调</span>
                <span class="cp-spacer"></span>
                <button class="cp-mini" title="全部复位" @click.stop="resetAdjust"><el-icon :size="11"><Refresh /></el-icon></button>
              </div>
              <div v-show="adjOpen" class="cp-grp-body">
                <div class="cp-field">
                  <label>亮度 <span class="cp-val">{{ clipPatch.adjBrightness.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjBrightness" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
                </div>
                <div class="cp-field">
                  <label>对比度 <span class="cp-val">{{ clipPatch.adjContrast.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjContrast" class="cp-range" type="range" min="0.5" max="1.8" step="0.01" />
                </div>
                <div class="cp-field">
                  <label>饱和度 <span class="cp-val">{{ clipPatch.adjSaturation.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjSaturation" class="cp-range" type="range" min="0" max="2.5" step="0.01" />
                </div>
                <div class="cp-field">
                  <label>色温 <span class="cp-val">{{ clipPatch.adjTemperature > 0 ? '暖' : clipPatch.adjTemperature < 0 ? '冷' : '中性' }} {{ clipPatch.adjTemperature.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjTemperature" class="cp-range" type="range" min="-1" max="1" step="0.02" />
                </div>
                <div class="cp-field">
                  <label>锐化 <span class="cp-val">{{ clipPatch.adjSharpness.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjSharpness" class="cp-range" type="range" min="0" max="1" step="0.02" />
                </div>
                <div class="cp-field">
                  <label>暗角 <span class="cp-val">{{ clipPatch.adjVignette.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.adjVignette" class="cp-range" type="range" min="0" max="1" step="0.02" />
                </div>
              </div>
            </div>

            <!-- 基础美颜：非 AI、全画面生效（不是人脸磨皮） -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="beautyOpen = !beautyOpen">
                <el-icon :size="11"><component :is="beautyOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>美颜（非 AI）</span>
                <span v-if="clipPatch.beautySmooth || clipPatch.beautyWhiten" class="cp-grp-badge">已开</span>
                <span class="cp-spacer"></span>
                <button class="cp-mini" title="复位美颜" @click.stop="resetBeauty"><el-icon :size="11"><Refresh /></el-icon></button>
              </div>
              <div v-show="beautyOpen" class="cp-grp-body">
                <div class="cp-field">
                  <label>柔肤 <span class="cp-val">{{ clipPatch.beautySmooth.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.beautySmooth" class="cp-range" type="range" min="0" max="1" step="0.02" />
                </div>
                <div class="cp-field">
                  <label>美白 <span class="cp-val">{{ clipPatch.beautyWhiten.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.beautyWhiten" class="cp-range" type="range" min="0" max="1" step="0.02" />
                </div>
                <div class="cp-ins-hint">全画面生效，不识别面部：整帧一起柔化/提亮（背景同样被处理）。点「应用片段参数」生效</div>
              </div>
            </div>

            <!-- 特效：结构类效果（震动/扫描线/残影/柔光/马赛克…）—— 与调色分工 -->
            <div class="cp-field">
              <label>特效 <span v-if="clipPatch.fx" class="cp-val">{{ fxLabelOf(clipPatch.fx) }}</span></label>
              <EffectCardGrid
                kind="fx"
                :groups="FX_GROUPS"
                :value="clipPatch.fx"
                :conversation-id="convId"
                :width="240"
                :height="135"
                @pick="clipPatch.fx = clipPatch.fx === $event ? '' : $event"
              />
              <div v-for="p in fxParamDefs" :key="p.key" class="cp-field">
                <label>{{ p.label }} <span class="cp-val">{{ clipPatch.fxParams[p.key] ?? p.default }}</span></label>
                <input
                  v-model.number="clipPatch.fxParams[p.key]"
                  class="cp-range"
                  type="range"
                  :min="p.min"
                  :max="p.max"
                  :step="p.step || 0.01"
                />
              </div>
              <button v-if="clipPatch.fx" class="cp-btn full" @click="clipPatch.fx = ''">移除特效</button>
            </div>

            <!-- 蒙版：形状取景 / 色键抠像（此前完全没有此能力） -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="maskOpen = !maskOpen">
                <el-icon :size="11"><component :is="maskOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>蒙版</span>
                <span v-if="clipPatch.maskShape || clipPatch.maskKey" class="cp-grp-badge">
                  {{ clipPatch.maskKey ? keyLabelOf(clipPatch.maskKey) : shapeLabelOf(clipPatch.maskShape) }}
                </span>
                <span class="cp-spacer"></span>
                <button v-if="clipPatch.maskShape || clipPatch.maskKey" class="cp-mini" title="清除蒙版" @click.stop="clearClipMask">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="maskOpen" class="cp-grp-body">
                <div class="cp-field">
                  <label>形状</label>
                  <EffectCardGrid
                    kind="mask"
                    :groups="MASK_SHAPE_GROUPS"
                    :value="clipPatch.maskShape"
                    :conversation-id="convId"
                    :width="200"
                    :height="113"
                    @pick="pickMaskShape"
                  />
                </div>
                <div class="cp-field">
                  <label>抠像（按颜色抠除背景）</label>
                  <EffectCardGrid
                    kind="mask"
                    :groups="MASK_KEY_GROUPS"
                    :value="clipPatch.maskKey"
                    :conversation-id="convId"
                    :width="200"
                    :height="113"
                    @pick="pickMaskKey"
                  />
                </div>
                <div v-if="clipPatch.maskShape && clipPatch.maskShape !== 'none' && clipPatch.maskShape !== 'path'" class="cp-field">
                  <label>蒙版大小 <span class="cp-val">{{ (clipPatch.maskScale ?? 0.9).toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.maskScale" class="cp-range" type="range" min="0.1" max="1" step="0.05" />
                </div>
                <div v-if="clipPatch.maskShape && clipPatch.maskShape !== 'none' && clipPatch.maskShape !== 'path'" class="cp-field">
                  <label>中心位置（水平 / 垂直）</label>
                  <div class="cp-field-row">
                    <input v-model.number="clipPatch.maskOffsetX" class="cp-range" type="range" min="-0.4" max="0.4" step="0.02" />
                    <input v-model.number="clipPatch.maskOffsetY" class="cp-range" type="range" min="-0.4" max="0.4" step="0.02" />
                  </div>
                </div>
                <div v-if="clipPatch.maskShape && clipPatch.maskShape !== 'none' && clipPatch.maskShape !== 'path'" class="cp-field">
                  <label>边缘羽化 <span class="cp-val">{{ clipPatch.maskFeather ?? 0 }}px</span></label>
                  <input v-model.number="clipPatch.maskFeather" class="cp-range" type="range" min="0" max="80" step="2" />
                </div>
                <!-- 线性蒙版（P1-4）：渐变擦除的方向与位置 -->
                <template v-if="clipPatch.maskShape === 'linear'">
                  <div class="cp-field">
                    <label>渐变角度 <span class="cp-val">{{ clipPatch.maskAngle ?? 0 }}°</span></label>
                    <input v-model.number="clipPatch.maskAngle" class="cp-range" type="range" min="-180" max="180" step="1" />
                  </div>
                  <div class="cp-field">
                    <label>分界位置 <span class="cp-val">{{ (clipPatch.maskPosition ?? 0.5).toFixed(2) }}</span></label>
                    <input v-model.number="clipPatch.maskPosition" class="cp-range" type="range" min="0" max="1" step="0.01" />
                  </div>
                </template>
                <!-- 蒙版关键帧（P1-4）：蒙版随时间移动/缩放 -->
                <div v-if="clipPatch.maskShape && clipPatch.maskShape !== 'none' && clipPatch.maskShape !== 'path'" class="cp-grp">
                  <div class="cp-grp-head" @click="maskKfOpen = !maskKfOpen">
                    <el-icon :size="11"><component :is="maskKfOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                    <span>蒙版关键帧</span>
                    <span v-if="clipPatch.maskKfs?.length" class="cp-grp-badge">{{ clipPatch.maskKfs.length }} 个</span>
                    <span class="cp-spacer"></span>
                    <button class="cp-mini" title="在播放头处打一个蒙版关键帧" @click.stop="addMaskKf"><el-icon :size="11"><Plus /></el-icon></button>
                    <button v-if="clipPatch.maskKfs?.length" class="cp-mini" title="清空蒙版关键帧" @click.stop="clipPatch.maskKfs = []">
                      <el-icon :size="11"><Delete /></el-icon>
                    </button>
                  </div>
                  <div v-show="maskKfOpen" class="cp-grp-body">
                    <div v-if="!clipPatch.maskKfs?.length" class="cp-ins-hint">蒙版可以随时间移动/缩放（t 为段内 0~1）。打两个点以上才生效</div>
                    <div v-for="(kf, i) in clipPatch.maskKfs" :key="i" class="cp-kf-row">
                      <input v-model.number="kf.t" class="cp-num" type="number" min="0" max="1" step="0.05" title="t（段内比例）" />
                      <input v-model.number="kf.scale" class="cp-num" type="number" min="0.05" max="1" step="0.05" title="蒙版大小" />
                      <input v-model.number="kf.offsetX" class="cp-num" type="number" min="-0.5" max="0.5" step="0.05" title="水平偏移" />
                      <input v-model.number="kf.offsetY" class="cp-num" type="number" min="-0.5" max="0.5" step="0.05" title="垂直偏移" />
                      <button class="cp-mini danger" @click="clipPatch.maskKfs.splice(i, 1)"><el-icon :size="11"><Delete /></el-icon></button>
                    </div>
                  </div>
                </div>
                <!-- 钢笔路径（P1-4）：点几个锚点围出蒙版区域 -->
                <div class="cp-field">
                  <label>钢笔路径</label>
                  <div class="cp-field-row">
                    <button class="cp-btn ghost" @click="openPathEditor">
                      {{ clipPatch.maskShape === 'path' ? `编辑路径（${clipPatch.maskPath?.length || 0} 点）` : '画路径蒙版' }}
                    </button>
                    <label class="cp-check"><input v-model="clipPatch.maskPathSmooth" type="checkbox" /> 平滑</label>
                  </div>
                </div>
              </div>
            </div>

            <!-- 智能抠像（P2-1）：人像分割后换背景；需模型，渲染会变慢 -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="matteOpen = !matteOpen">
                <el-icon :size="11"><component :is="matteOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>智能抠像</span>
                <span v-if="clipPatch.matteOn" class="cp-grp-badge">{{ matteBgLabel(clipPatch.matteBackground) }}</span>
                <span class="cp-spacer"></span>
                <button v-if="clipPatch.matteOn" class="cp-mini" title="关闭智能抠像" @click.stop="clipPatch.matteOn = false">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="matteOpen" class="cp-grp-body">
                <div v-if="matteInfo && !matteInfo.ok" class="cp-ins-hint">
                  运行时/模型未就绪：先在左侧「智能抠像」点「下载模型」或手动放置（不会自动下载）。
                </div>
                <label class="cp-check">
                  <input v-model="clipPatch.matteOn" type="checkbox" :disabled="!matteInfo?.ok" />
                  启用智能抠像（需模型；渲染会明显变慢）
                </label>
                <template v-if="clipPatch.matteOn">
                  <div class="cp-field">
                    <label>背景</label>
                    <select v-model="clipPatch.matteBackground" class="cp-select">
                      <option value="black">黑底</option>
                      <option value="white">白底</option>
                      <option value="green">绿幕</option>
                      <option value="blur">原画面模糊</option>
                    </select>
                  </div>
                  <div v-if="clipPatch.matteBackground === 'green'" class="cp-field">
                    <label>背景色 <span class="cp-val">{{ clipPatch.matteColor }}</span></label>
                    <input v-model="clipPatch.matteColor" class="cp-color" type="color" title="绿幕背景色" />
                  </div>
                  <div class="cp-field">
                    <label>边缘羽化 <span class="cp-val">{{ clipPatch.matteFeather }}px</span></label>
                    <input v-model.number="clipPatch.matteFeather" class="cp-range" type="range" min="0" max="20" step="1" />
                  </div>
                  <div class="cp-field">
                    <label>蒙版帧率 <span class="cp-val">{{ clipPatch.matteFps }} fps</span></label>
                    <input v-model.number="clipPatch.matteFps" class="cp-range" type="range" min="5" max="15" step="1" />
                  </div>
                  <div class="cp-field">
                    <label>模型</label>
                    <select v-model="clipPatch.matteModel" class="cp-select">
                      <option value="">默认（运行时自动选）</option>
                      <option v-for="m in installedMatteModels" :key="m.id" :value="m.id">{{ m.label }}</option>
                    </select>
                  </div>
                  <div class="cp-ins-hint">
                    生成蒙版需时间（约 0.1~0.2s/帧），效果以导出/代理为准；实时单帧预览不抠像。图片素材不支持。
                  </div>
                </template>
              </div>
            </div>

            <!-- 转场：与前一段之间的过渡（挂在当前段上，语义="我进来时怎么出现"） -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="transOpen = !transOpen">
                <el-icon :size="11"><component :is="transOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>入场转场</span>
                <span v-if="clipPatch.transitionType" class="cp-grp-badge">{{ transitionLabelOf(clipPatch.transitionType) }}</span>
                <span class="cp-spacer"></span>
                <button v-if="clipPatch.transitionType" class="cp-mini" title="取消转场" @click.stop="clearClipTransition">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="transOpen" class="cp-grp-body">
                <div v-if="selectedClipIndex === 0" class="cp-ins-hint">第一段没有"前一段"，无需转场（转场挂在后一段上）</div>
                <template v-else>
                  <div class="cp-field">
                    <label>转场类型</label>
                    <button class="cp-btn full" :class="{ 'primary': !clipPatch.transitionType }" @click="clearClipTransition">无（直接硬切）</button>
                    <EffectCardGrid
                      kind="transition"
                      :groups="TRANSITION_GROUPS"
                      :value="clipPatch.transitionType"
                      :conversation-id="convId"
                      :width="240"
                      :height="135"
                      @pick="pickTransition"
                    />
                  </div>
                  <div v-if="clipPatch.transitionType" class="cp-field">
                    <label>转场时长 <span class="cp-val">{{ (clipPatch.transitionDuration ?? 0.8).toFixed(2) }}s</span></label>
                    <input v-model.number="clipPatch.transitionDuration" class="cp-range" type="range" min="0.2" max="3" step="0.1" />
                  </div>
                </template>
              </div>
            </div>

            <!-- 画面裁剪：只保留子区域（裁掉黑边/杂物），裁完回填画幅不变形 -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="cropOpen = !cropOpen">
                <el-icon :size="11"><component :is="cropOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>画面裁剪</span>
                <span v-if="clipPatch.cropW < 0.999 || clipPatch.cropH < 0.999 || clipPatch.cropX > 0.001 || clipPatch.cropY > 0.001" class="cp-grp-badge">已裁剪</span>
                <span class="cp-spacer"></span>
                <button v-if="clipPatch.cropW < 0.999 || clipPatch.cropH < 0.999 || clipPatch.cropX > 0.001 || clipPatch.cropY > 0.001" class="cp-mini" title="恢复全画幅" @click.stop="clearClipCrop">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="cropOpen" class="cp-grp-body">
                <!-- 智能竖屏（P2-4）：静态 = 中位中心；动态跟随 = 平滑人脸轨迹写进 crop.track。
                     ★ 两者都**不是 AI 跟踪**（Haar 正脸抽样），侧脸/遮挡会漏检；
                       检测不到人脸时服务端回退画面中心并给 warning；会覆盖用户的手动裁剪。 -->
                <div class="cp-field">
                  <div class="cp-seg-btns">
                    <button class="cp-btn" :class="{ primary: reframeMode === 'static' }" title="静态裁切：整段用一个人脸中位中心窗口（默认）" @click="reframeMode = 'static'">静态</button>
                    <button class="cp-btn" :class="{ primary: reframeMode === 'track' }" title="动态跟随：按抽样人脸生成平滑轨迹，裁切窗口随人物移动（非 AI；侧脸可能漏检）" @click="reframeMode = 'track'">动态跟随</button>
                  </div>
                  <button
                    class="cp-btn full"
                    :disabled="reframing || !selectedClipId"
                    :title="reframing ? '正在抽样检测人脸…' : (reframeMode === 'track' ? '动态跟随：抽样检测人脸生成平滑轨迹，裁切窗口随人物移动（非 AI 跟踪；侧脸可能漏检；可撤销；会覆盖手动裁剪）' : '智能竖屏：抽样检测人脸，按中位中心把画面裁成 9:16（静态裁切，非跟踪；检测不到人脸时回退画面中心；会覆盖手动裁剪）')"
                    @click="reframeVerticalSelected"
                  >
                    <el-icon :size="12" :class="{ 'cp-spin': reframing }"><Crop /></el-icon>
                    {{ reframing ? '检测人脸中…' : (reframeMode === 'track' ? '智能竖屏（动态跟随）' : '智能竖屏（人脸居中）') }}
                  </button>
                  <div class="cp-ins-hint">{{ reframeMode === 'track'
                    ? '动态跟随：按抽样人脸生成平滑轨迹，裁切窗口随人物移动；非 AI 跟踪，侧脸/遮挡可能漏检，漏检段按最近位置保持。可撤销，会覆盖手动裁剪。'
                    : '静态裁切（非跟踪）：抽样检测人脸 → 中位中心裁成 9:16；检测不到人脸时回退画面中心。会覆盖手动裁剪。' }}</div>
                </div>
                <div class="cp-field">
                  <label>宽度 <span class="cp-val">{{ clipPatch.cropW.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.cropW" class="cp-range" type="range" min="0.1" max="1" step="0.01" />
                </div>
                <div class="cp-field">
                  <label>高度 <span class="cp-val">{{ clipPatch.cropH.toFixed(2) }}</span></label>
                  <input v-model.number="clipPatch.cropH" class="cp-range" type="range" min="0.1" max="1" step="0.01" />
                </div>
                <div class="cp-field">
                  <label>位置（水平 / 垂直）</label>
                  <div class="cp-field-row">
                    <input v-model.number="clipPatch.cropX" class="cp-range" type="range" min="0" max="0.9" step="0.01" />
                    <input v-model.number="clipPatch.cropY" class="cp-range" type="range" min="0" max="0.9" step="0.01" />
                  </div>
                </div>
              </div>
            </div>

            <!-- 关键帧动画：播放头定位 → 打点 → 列表里改数值（缩放/位移/透明度，线性过渡） -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="kfOpen = !kfOpen">
                <el-icon :size="11"><component :is="kfOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>关键帧</span>
                <span v-if="selectedClip?.keyframes?.length" class="cp-grp-badge">{{ selectedClip.keyframes.length }} 个</span>
                <span class="cp-spacer"></span>
                <button class="cp-mini" title="在播放头处打一个关键帧" @click.stop="addKeyframeAtPlayhead"><el-icon :size="11"><Plus /></el-icon></button>
                <button v-if="selectedClip?.keyframes?.length" class="cp-mini" title="清空关键帧" @click.stop="clearKeyframes">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="kfOpen" class="cp-grp-body">
                <div class="cp-ins-hint">t=段内位置（0 开头 1 结尾）；缩放>1 才有位移余量；透明度垫黑底过渡；缓动作用到**下一个点**</div>
                <div v-if="selectedClip?.keyframes?.length" class="cp-kf-head">
                  <span>t</span><span>缩放</span><span>水平</span><span>垂直</span><span>透明</span><span></span>
                </div>
                <div v-for="(k, ki) in selectedClip?.keyframes || []" :key="ki" class="cp-kf-item">
                  <div class="cp-kf-row">
                    <input v-model.number="k.t" class="cp-num" type="number" step="0.05" min="0" max="1" title="段内位置 0~1" />
                    <input v-model.number="k.scale" class="cp-num" type="number" step="0.05" min="1" max="3" title="缩放" />
                    <input v-model.number="k.offsetX" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="水平位移" />
                    <input v-model.number="k.offsetY" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="垂直位移" />
                    <input v-model.number="k.opacity" class="cp-num" type="number" step="0.05" min="0" max="1" title="透明度" />
                    <button class="cp-mini danger" title="删除此关键帧" @click="removeKeyframe(ki)"><el-icon :size="11"><Close /></el-icon></button>
                  </div>
                  <div class="cp-kf-ease">
                    <span class="cp-kf-ease-label">→ 下一点</span>
                    <select v-model="k.ease" class="cp-kf-ease-sel" :title="'到下一个关键帧的过渡曲线' + (ki === (selectedClip?.keyframes?.length || 0) - 1 ? '（最后一点没有下一点，此项无效）' : '')">
                      <option value="">线性（匀速）</option>
                      <option value="in">缓入（慢起）</option>
                      <option value="out">缓出（慢收）</option>
                      <option value="inout">缓入缓出（推荐）</option>
                      <option value="bezier">自定义贝塞尔</option>
                    </select>
                    <span v-if="k.ease === 'bezier'" class="cp-kf-ease-label">用 API 传 bezier:[x1,y1,x2,y2]</span>
                  </div>
                </div>
                <button
                  v-if="(selectedClip?.keyframes?.length || 0) > 1"
                  class="cp-btn full"
                  title="把所有点之间的过渡都设成缓入缓出（运镜最自然）"
                  @click="applyEaseToAll('inout')"
                >全部设为缓入缓出</button>
                <button class="cp-btn full" @click="applyKeyframes">应用关键帧改动</button>
              </div>
            </div>

            <button class="cp-btn primary full" @click="applyClipPatch">应用片段参数</button>
          </template>

          <!-- 画中画属性 -->
          <template v-else-if="selectedOverlay">
            <div class="cp-ins-head">
              <span class="cp-ins-title">画中画</span>
              <span class="cp-ins-sub">{{ baseName(selectedOverlay.file) }}</span>
            </div>
            <div class="cp-field">
              <label>时间（秒，相对成片）</label>
              <div class="cp-field-row">
                <input v-model.number="selectedOverlay.start" class="cp-num wide" type="number" step="0.1" min="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="selectedOverlay.end" class="cp-num wide" type="number" step="0.1" min="0" />
              </div>
            </div>
            <div class="cp-field">
              <label>位置锚点</label>
              <select v-model="selectedOverlay.pos" class="cp-select">
                <option v-for="p in OVERLAY_POSITIONS" :key="p.id" :value="p.id">{{ p.label }}</option>
              </select>
            </div>
            <div class="cp-field">
              <label>大小 <span class="cp-val">{{ (selectedOverlay.scale ?? 0.35).toFixed(2) }}×</span></label>
              <input v-model.number="selectedOverlay.scale" class="cp-range" type="range" min="0.05" max="1" step="0.05" />
            </div>
            <div class="cp-field">
              <label>混合模式</label>
              <select v-model="overlayBlend" class="cp-select">
                <option v-for="b in BLEND_MODES" :key="b.id" :value="b.id">{{ b.label }}</option>
              </select>
            </div>
            <div class="cp-ins-hint">{{ overlayBlendDesc }}</div>
            <div class="cp-field">
              <label>水平偏移 <span class="cp-val">{{ (overlayX * 100).toFixed(0) }}%</span></label>
              <input v-model.number="overlayX" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
            </div>
            <div class="cp-field">
              <label>垂直偏移 <span class="cp-val">{{ (overlayY * 100).toFixed(0) }}%</span></label>
              <input v-model.number="overlayY" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
            </div>
            <div class="cp-field">
              <label>旋转 <span class="cp-val">{{ overlayRotation.toFixed(0) }}°</span></label>
              <input v-model.number="overlayRotation" class="cp-range" type="range" min="-180" max="180" step="1" />
            </div>
            <div class="cp-field">
              <label>不透明度 <span class="cp-val">{{ (overlayOpacity * 100).toFixed(0) }}%</span></label>
              <input v-model.number="overlayOpacity" class="cp-range" type="range" min="0" max="1" step="0.01" />
            </div>
            <!-- 画中画关键帧：播放头定位 → 打点 → 列表里改数值（位移/缩放/透明度） -->
            <div class="cp-grp">
              <div class="cp-grp-head" @click="ovKfOpen = !ovKfOpen">
                <el-icon :size="11"><component :is="ovKfOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                <span>关键帧</span>
                <span v-if="selectedOverlay.keyframes?.length" class="cp-grp-badge">{{ selectedOverlay.keyframes.length }} 个</span>
                <span class="cp-spacer"></span>
                <button class="cp-mini" title="在播放头处打一个关键帧" @click.stop="addOverlayKf"><el-icon :size="11"><Plus /></el-icon></button>
                <button v-if="selectedOverlay.keyframes?.length" class="cp-mini" title="清空关键帧" @click.stop="clearOverlayKfs">
                  <el-icon :size="11"><Delete /></el-icon>
                </button>
              </div>
              <div v-show="ovKfOpen" class="cp-grp-body">
                <div class="cp-ins-hint">t=层内位置（相对画中画的起止）；x/y 是中心偏移；缩放>1 放大；缓动作用到**下一个点**</div>
                <div v-if="selectedOverlay.keyframes?.length" class="cp-kf-head">
                  <span>t</span><span>x</span><span>y</span><span>缩放</span><span>透明</span><span></span>
                </div>
                <div v-for="(k, ki) in selectedOverlay.keyframes || []" :key="ki" class="cp-kf-item">
                  <div class="cp-kf-row">
                    <input v-model.number="k.t" class="cp-num" type="number" step="0.05" min="0" max="1" title="层内位置 0~1" />
                    <input v-model.number="k.x" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="水平中心偏移" />
                    <input v-model.number="k.y" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="垂直中心偏移" />
                    <input v-model.number="k.scale" class="cp-num" type="number" step="0.05" min="0.05" max="5" title="缩放倍数" />
                    <input v-model.number="k.opacity" class="cp-num" type="number" step="0.05" min="0" max="1" title="不透明度" />
                    <button class="cp-mini danger" title="删除此关键帧" @click="removeOverlayKf(ki)"><el-icon :size="11"><Close /></el-icon></button>
                  </div>
                  <div class="cp-kf-ease">
                    <span class="cp-kf-ease-label">→ 下一点</span>
                    <select v-model="k.ease" class="cp-kf-ease-sel" :title="'到下一个关键帧的过渡曲线'">
                      <option value="">线性（匀速）</option>
                      <option value="in">缓入（慢起）</option>
                      <option value="out">缓出（慢收）</option>
                      <option value="inout">缓入缓出（推荐）</option>
                      <option value="bezier">自定义贝塞尔</option>
                    </select>
                  </div>
                </div>
                <div v-if="!selectedOverlay.keyframes?.length" class="cp-ins-hint">点 + 在播放头打点；常用「滑入+放大」：起点 x=0.3、缩小，终点 x=0、放大</div>
              </div>
            </div>
            <div class="cp-ins-hint">画中画不带音频（口播/配乐由主轨与 BGM 负责）</div>
            <button class="cp-btn primary full" @click="applyOverlayPatch">应用画中画</button>
            <button class="cp-btn danger full" @click="removeOverlay(selectedOverlay.id)">删除画中画</button>
          </template>

          <!-- 字幕属性 -->
          <template v-else-if="selectedText">
            <div class="cp-ins-head">
              <span class="cp-ins-title">字幕 {{ selectedTextIndex + 1 }}</span>
              <span class="cp-ins-sub">{{ (textPatch.end - textPatch.start).toFixed(1) }}s</span>
            </div>

            <!-- 样式模板：一键套用成套样式（对标剪映/必剪的字幕模板） -->
            <div class="cp-field">
              <label>样式模板</label>
              <EffectCardGrid
                kind="style"
                :groups="TEXT_STYLE_GROUPS"
                :conversation-id="convId"
                :width="240"
                :height="135"
                @pick="applyTextStyleById"
              />
            </div>

            <div class="cp-field">
              <label>文本</label>
              <textarea v-model="textPatch.text" class="cp-textarea" rows="2"></textarea>
            </div>
            <div class="cp-field">
              <label>时间（秒）</label>
              <div class="cp-field-row">
                <input v-model.number="textPatch.start" class="cp-num wide" type="number" step="0.1" min="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="textPatch.end" class="cp-num wide" type="number" step="0.1" min="0" />
              </div>
            </div>
            <div class="cp-field">
              <label>动画效果</label>
              <select v-model="textPatch.animation" class="cp-select">
                <option value="">无动画</option>
                <optgroup v-for="g in ANIMATION_GROUPS" :key="g.group" :label="g.group">
                  <option v-for="a in g.items" :key="a.id" :value="a.id" :title="a.desc">{{ a.label }} —— {{ a.desc }}</option>
                </optgroup>
              </select>
              <div v-if="textPatch.tfOn" class="cp-ins-hint">已启用变换：文字动画预设不生效（二者取其一）</div>
            </div>
            <div class="cp-field">
              <label>滑入方向（仅滑动入场）</label>
              <select v-model="textPatch.slideDirection" class="cp-select" :disabled="textPatch.animation !== 'slide'">
                <option value="right">从右滑入</option>
                <option value="left">从左滑入</option>
                <option value="up">从下滑入</option>
                <option value="down">从上滑入</option>
              </select>
            </div>
            <div class="cp-field">
              <label>字号 <span class="cp-val">{{ textPatch.fontSizePx }}px</span></label>
              <input v-model.number="textPatch.fontSizePx" class="cp-range" type="range" min="40" max="200" step="2" />
            </div>
            <!-- 字体与排版（P1-2）：字体 / 字距 / 行距 / 加粗斜体 / 花字底板 -->
            <div class="cp-field">
              <label>字体</label>
              <select v-model="textPatch.fontFamily" class="cp-select">
                <option value="">默认（微软雅黑）</option>
                <option v-for="f in FONT_FAMILIES" :key="f.id" :value="f.id">{{ f.label }}</option>
              </select>
            </div>
            <div class="cp-field">
              <label>字距 <span class="cp-val">{{ textPatch.letterSpacingPx }}px</span></label>
              <input v-model.number="textPatch.letterSpacingPx" class="cp-range" type="range" min="0" max="60" step="1" />
            </div>
            <div class="cp-field">
              <label>行距 <span class="cp-val">{{ textPatch.lineSpacingPx }}px</span></label>
              <input v-model.number="textPatch.lineSpacingPx" class="cp-range" type="range" min="0" max="120" step="2" />
              <div class="cp-ins-hint">行距只对多行文本、且没有动画/变换时生效（ASS 没有原生行距，按行定位）</div>
            </div>
            <div class="cp-field">
              <label>字形</label>
              <label class="cp-check"><input v-model="textPatch.bold" type="checkbox" /> 加粗</label>
              <label class="cp-check"><input v-model="textPatch.italic" type="checkbox" /> 斜体</label>
            </div>
            <div class="cp-field">
              <label>花字底板</label>
              <div class="cp-field-row">
                <input v-model="textPlateColor" class="cp-color" type="color" title="底板颜色（大描边撑成圆角底板）" />
                <input v-model.number="textPatch.platePaddingPx" class="cp-num wide" type="number" min="4" max="80" step="1" title="底板厚度（像素）" :disabled="!textPatch.plateColor" />
                <button class="cp-mini" title="去掉底板" @click="textPatch.plateColor = ''">无</button>
              </div>
              <div class="cp-ins-hint">底板 = 半透明圆角块（模板里的「花字 / 气泡」就是它）；厚度越大越圆</div>
            </div>
            <div class="cp-field">
              <label>位置</label>
              <div class="cp-seg-btns">
                <button v-for="p in POSITIONS" :key="p.v" class="cp-mini" :class="{ on: textPatch.position === p.v }" @click="textPatch.position = p.v">{{ p.label }}</button>
              </div>
            </div>
            <!-- 文字层变换（P0-2b）：与画中画同一套语义/交互（位移/缩放/旋转/透明 + 关键帧） -->
            <div class="cp-field">
              <label class="cp-check"><input v-model="textPatch.tfOn" type="checkbox" /> 自由变换（位移/缩放/旋转/透明）</label>
              <div class="cp-ins-hint">开启后位置以**画面中心**为基准（上面的位置按钮不再生效），成片改用 ASS 渲染；关键帧可与静态值并存</div>
            </div>
            <template v-if="textPatch.tfOn">
              <div class="cp-field">
                <label>水平偏移 <span class="cp-val">{{ (textPatch.tfX * 100).toFixed(0) }}%</span></label>
                <input v-model.number="textPatch.tfX" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
              </div>
              <div class="cp-field">
                <label>垂直偏移 <span class="cp-val">{{ (textPatch.tfY * 100).toFixed(0) }}%</span></label>
                <input v-model.number="textPatch.tfY" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
              </div>
              <div class="cp-field">
                <label>缩放 <span class="cp-val">{{ textPatch.tfScale.toFixed(2) }}×</span></label>
                <input v-model.number="textPatch.tfScale" class="cp-range" type="range" min="0.05" max="5" step="0.05" />
              </div>
              <div class="cp-field">
                <label>旋转 <span class="cp-val">{{ textPatch.tfRotation.toFixed(0) }}°</span></label>
                <input v-model.number="textPatch.tfRotation" class="cp-range" type="range" min="-180" max="180" step="1" />
              </div>
              <div class="cp-field">
                <label>不透明度 <span class="cp-val">{{ (textPatch.tfOpacity * 100).toFixed(0) }}%</span></label>
                <input v-model.number="textPatch.tfOpacity" class="cp-range" type="range" min="0" max="1" step="0.01" />
              </div>
              <div class="cp-grp">
                <div class="cp-grp-head" @click="txKfOpen = !txKfOpen">
                  <el-icon :size="11"><component :is="txKfOpen ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
                  <span>变换关键帧</span>
                  <span v-if="selectedText?.keyframes?.length" class="cp-grp-badge">{{ selectedText.keyframes.length }} 个</span>
                  <span class="cp-spacer"></span>
                  <button class="cp-mini" title="在播放头处打一个关键帧" @click.stop="addTextKf"><el-icon :size="11"><Plus /></el-icon></button>
                  <button v-if="selectedText?.keyframes?.length" class="cp-mini" title="清空关键帧" @click.stop="clearTextKfs">
                    <el-icon :size="11"><Delete /></el-icon>
                  </button>
                </div>
                <div v-show="txKfOpen" class="cp-grp-body">
                  <div class="cp-ins-hint">t=层内位置（相对这条字幕的起止）；x/y 是中心偏移；缓动作用到**下一个点**；例「从右侧滑入+放大」：起点 x=0.35 缩放 0.6、终点 x=0 缩放 1.1</div>
                  <div v-if="selectedText?.keyframes?.length" class="cp-kf-head">
                    <span>t</span><span>x</span><span>y</span><span>缩放</span><span>透明</span><span></span>
                  </div>
                  <div v-for="(k, ki) in selectedText?.keyframes || []" :key="ki" class="cp-kf-item">
                    <div class="cp-kf-row">
                      <input v-model.number="k.t" class="cp-num" type="number" step="0.05" min="0" max="1" title="层内位置 0~1" />
                      <input v-model.number="k.x" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="水平中心偏移" />
                      <input v-model.number="k.y" class="cp-num" type="number" step="0.05" min="-0.5" max="0.5" title="垂直中心偏移" />
                      <input v-model.number="k.scale" class="cp-num" type="number" step="0.05" min="0.05" max="5" title="缩放倍数" />
                      <input v-model.number="k.opacity" class="cp-num" type="number" step="0.05" min="0" max="1" title="不透明度" />
                      <button class="cp-mini danger" title="删除此关键帧" @click="removeTextKf(ki)"><el-icon :size="11"><Close /></el-icon></button>
                    </div>
                    <div class="cp-kf-ease">
                      <span class="cp-kf-ease-label">→ 下一点</span>
                      <select v-model="k.ease" class="cp-kf-ease-sel" :title="'到下一个关键帧的过渡曲线'">
                        <option value="">线性（匀速）</option>
                        <option value="in">缓入（慢起）</option>
                        <option value="out">缓出（慢收）</option>
                        <option value="inout">缓入缓出（推荐）</option>
                        <option value="bezier">自定义贝塞尔</option>
                      </select>
                    </div>
                  </div>
                  <div v-if="!selectedText?.keyframes?.length" class="cp-ins-hint">点 + 在播放头打点；改完数值会即时保存</div>
                </div>
              </div>
            </template>
            <div class="cp-field">
              <label>颜色</label>
              <div class="cp-field-row">
                <input v-model="textPatch.color" class="cp-color" type="color" title="字幕颜色" />
                <input v-model="textPatch.outlineColor" class="cp-color" type="color" title="描边颜色" />
                <span class="cp-val">字 / 描边</span>
              </div>
            </div>
            <label class="cp-check"><input v-model="textPatch.safeArea" type="checkbox" /> 竖屏安全区（避开底部 UI）</label>
            <button class="cp-btn primary full" @click="applyTextPatch">应用字幕参数</button>
          </template>

          <!-- 定时音频属性（P0-7：音效 / 多段 BGM） -->
          <template v-else-if="selectedAudio">
            <div class="cp-ins-head">
              <span class="cp-ins-title">音频</span>
              <span class="cp-ins-sub">{{ baseName(selectedAudio.file) }}</span>
            </div>
            <div class="cp-field">
              <label>时间（秒，相对成片）</label>
              <div class="cp-field-row">
                <input v-model.number="selectedAudio.start" class="cp-num wide" type="number" step="0.1" min="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="selectedAudio.end" class="cp-num wide" type="number" step="0.1" min="0" />
              </div>
            </div>
            <div class="cp-field">
              <label>音量 <span class="cp-val">{{ audioVolume.toFixed(2) }}</span></label>
              <input v-model.number="audioVolume" class="cp-range" type="range" min="0" max="2" step="0.05" />
            </div>
            <div class="cp-field">
              <label>淡入 <span class="cp-val">{{ audioFadeIn.toFixed(2) }}s</span></label>
              <input v-model.number="audioFadeIn" class="cp-range" type="range" min="0" max="10" step="0.05" />
            </div>
            <div class="cp-field">
              <label>淡出 <span class="cp-val">{{ audioFadeOut.toFixed(2) }}s</span></label>
              <input v-model.number="audioFadeOut" class="cp-range" type="range" min="0" max="10" step="0.05" />
            </div>
            <div class="cp-ins-hint">两段 BGM 无缝接：放两条首尾相接的音频（如前一条 0~30s、后一条 30~片尾）。音效通常 0.5~1 秒、音量 0.6~1；需要"说话自动压低"的整片铺底音乐用上面的 BGM 栏勾 duck</div>
            <button class="cp-btn primary full" @click="applyAudioPatch">应用音频参数</button>
            <button class="cp-btn danger full" @click="removeAudio(selectedAudio.id)">删除音频</button>
          </template>

          <!-- 贴纸属性（P1-1） -->
          <template v-else-if="selectedSticker">
            <div class="cp-ins-head">
              <span class="cp-ins-title">贴纸</span>
              <span class="cp-ins-sub">{{ baseName(selectedSticker.file) }}</span>
            </div>
            <div class="cp-field">
              <label>时间（秒，相对成片）</label>
              <div class="cp-field-row">
                <input v-model.number="selectedSticker.start" class="cp-num wide" type="number" step="0.1" min="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="selectedSticker.end" class="cp-num wide" type="number" step="0.1" min="0" />
              </div>
            </div>
            <div class="cp-field">
              <label>大小 <span class="cp-val">{{ (skScale * 100).toFixed(0) }}% 画面宽</span></label>
              <input v-model.number="skScale" class="cp-range" type="range" min="0.02" max="1" step="0.01" />
            </div>
            <div class="cp-field">
              <label>水平位置 <span class="cp-val">{{ (skX * 100).toFixed(0) }}%</span></label>
              <input v-model.number="skX" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
            </div>
            <div class="cp-field">
              <label>垂直位置 <span class="cp-val">{{ (skY * 100).toFixed(0) }}%</span></label>
              <input v-model.number="skY" class="cp-range" type="range" min="-0.5" max="0.5" step="0.01" />
            </div>
            <div class="cp-field">
              <label>旋转 <span class="cp-val">{{ skRotation.toFixed(0) }}°</span></label>
              <input v-model.number="skRotation" class="cp-range" type="range" min="-180" max="180" step="1" />
            </div>
            <div class="cp-field">
              <label>不透明度 <span class="cp-val">{{ (skOpacity * 100).toFixed(0) }}%</span></label>
              <input v-model.number="skOpacity" class="cp-range" type="range" min="0" max="1" step="0.01" />
            </div>
            <div class="cp-ins-hint">贴纸默认居中、宽度 30%。需要"弹出/放大"这类动画，可在对话里让剪辑师给贴纸打关键帧</div>
            <button class="cp-btn primary full" @click="applyStickerPatch">应用贴纸参数</button>
            <button class="cp-btn danger full" @click="removeSticker(selectedSticker.id)">删除贴纸</button>
          </template>

          <!-- 特效层属性（P1-3） -->
          <template v-else-if="selectedEffect">
            <div class="cp-ins-head">
              <span class="cp-ins-title">特效</span>
              <span class="cp-ins-sub">{{ effectLabel(selectedEffect.fx) }}</span>
            </div>
            <div class="cp-field">
              <label>特效类型</label>
              <select class="cp-select" :value="selectedEffect.fx" @change="onEffectFxChange">
                <option v-for="it in EFFECT_LAYERS" :key="it.id" :value="it.id">{{ it.label }} · {{ it.desc }}</option>
              </select>
            </div>
            <div class="cp-field">
              <label>时间（秒，相对成片）</label>
              <div class="cp-field-row">
                <input v-model.number="selectedEffect.start" class="cp-num wide" type="number" step="0.1" min="0" />
                <span class="cp-tilde">~</span>
                <input v-model.number="selectedEffect.end" class="cp-num wide" type="number" step="0.1" min="0" />
              </div>
            </div>
            <div class="cp-field">
              <label>强度 <span class="cp-val">{{ (efIntensity * 100).toFixed(0) }}%</span></label>
              <input v-model.number="efIntensity" class="cp-range" type="range" min="0" max="1" step="0.01" />
            </div>
            <div class="cp-ins-hint">特效层可以叠（例如「闪光 + 颗粒」）。字幕永远在最上层，特效不会盖住字幕</div>
            <button class="cp-btn primary full" @click="applyEffectPatch">应用特效参数</button>
            <button class="cp-btn danger full" @click="removeEffect(selectedEffect.id)">删除特效</button>
          </template>

          <template v-else-if="selectedCompound">
            <div class="cp-ins-head">
              <span class="cp-ins-title">复合片段参数</span>
              <span class="cp-ins-sub">{{ selectedCompound.duration.toFixed(1) }}s · 内部 {{ compoundClipCount(selectedCompound) }} 段</span>
            </div>
            <div class="cp-compound-actions">
              <button class="cp-btn primary" @click="enterSelectedCompound">
                <el-icon :size="13"><Files /></el-icon>进入内部编辑
              </button>
              <button class="cp-btn" @click="unpackSelectedCompound">
                <el-icon :size="13"><CopyDocument /></el-icon>解包
              </button>
            </div>
            <div class="cp-field">
              <label>位置 <span class="cp-val">像素</span></label>
              <div class="cp-field-row">
                <input v-model.number="compoundX" class="cp-num wide" type="number" step="1" title="水平偏移" />
                <input v-model.number="compoundY" class="cp-num wide" type="number" step="1" title="垂直偏移" />
              </div>
            </div>
            <div class="cp-field">
              <label>缩放 <span class="cp-val">{{ compoundScale.toFixed(2) }}×</span></label>
              <input v-model.number="compoundScale" class="cp-range" type="range" min="0.05" max="4" step="0.05" />
            </div>
            <div class="cp-field">
              <label>旋转 <span class="cp-val">{{ compoundRotation.toFixed(0) }}°</span></label>
              <input v-model.number="compoundRotation" class="cp-range" type="range" min="-180" max="180" step="1" />
            </div>
            <div class="cp-field">
              <label>不透明度 <span class="cp-val">{{ (compoundOpacity * 100).toFixed(0) }}%</span></label>
              <input v-model.number="compoundOpacity" class="cp-range" type="range" min="0" max="1" step="0.01" />
            </div>
            <div class="cp-compound-audio">
              <label class="cp-check"><input v-model="compoundMuted" type="checkbox" /> 静音内部混音</label>
              <div class="cp-field">
                <label>音量 <span class="cp-val">{{ compoundVolume.toFixed(2) }}</span></label>
                <input v-model.number="compoundVolume" class="cp-range" type="range" min="0" max="2" step="0.05" :disabled="compoundMuted" />
              </div>
            </div>
            <div class="cp-ins-hint">变换与音量作用于整个复合片段；内部字幕、图层和音轨在进入编辑后分别调整。</div>
            <button class="cp-btn primary full" @click="applyCompoundSettings">保存复合片段参数</button>
          </template>

          <template v-else-if="selectedExtraClip">
            <div class="cp-ins-head">
              <span class="cp-ins-title">轨道片段</span>
              <span class="cp-ins-sub">{{ baseName(selectedExtraClip.segment.file) }}</span>
            </div>
            <div class="cp-ins-hint">
              B-roll 轨片段：按住拖动改时间/换轨，边缘拖动修剪。<br />
              参数编辑请在主轨片段上做；右键可「移到主轨」或删除。
            </div>
            <button class="cp-btn danger full" @click="removeSelectedExtraClip">删除该片段</button>
          </template>

          <div v-else class="cp-empty">
            <template v-if="!clipCount">还没有片段。<br />把左侧素材拖入时间轴开始剪辑，或直接在对话里让剪辑师剪。</template>
            <template v-else>在时间轴上选中一个片段或字幕后<br />在这里调整参数。</template>
          </div>
        </div>

        <div v-show="rightTab === 'chat'" class="cp-chat">
          <section class="cp-ai-context" aria-label="当前剪辑工程">
            <div class="cp-ai-context-title">
              <span class="cp-ai-context-icon"><el-icon :size="14"><MagicStick /></el-icon></span>
              <strong>AI 剪辑师</strong>
              <span class="cp-ai-context-status">跟随当前工程</span>
            </div>
            <div class="cp-ai-project">{{ projectName || '未命名剪辑' }}</div>
            <div class="cp-ai-facts">
              <span>{{ filteredFiles.length }} 个素材</span>
              <span>{{ clipCount }} 段</span>
              <span>{{ totalDurationLabel }}</span>
              <span>播放头 {{ fmtTime(playhead) }}</span>
            </div>
          </section>
          <div class="cp-ai-actions" aria-label="剪辑快捷指令">
            <button
              type="button"
              class="cp-ai-action primary"
              :disabled="!clipCount"
              title="把当前工程交给剪辑师完成重排、剪辑、字幕和预览档"
              @click="askAgentOneShot"
            >
              <el-icon :size="13"><VideoPlay /></el-icon>
              一句话成片
            </button>
            <button
              type="button"
              class="cp-ai-action"
              :disabled="asrRunning || !selectedClipId"
              :title="selectedClipId ? '识别选中片段并生成字幕' : '先在时间轴选中一个片段'"
              @click="runAsrOnSelected"
            >
              <el-icon :size="13" :class="{ 'cp-spin': asrRunning }"><Microphone /></el-icon>
              自动字幕
            </button>
            <button
              type="button"
              class="cp-ai-action"
              title="按当前工程节奏生成器乐配乐"
              @click="openMusicDialog"
            >
              <el-icon :size="13"><Headset /></el-icon>
              AI 配乐
            </button>
            <button
              type="button"
              class="cp-ai-action"
              :disabled="talkingCutting || !selectedClipId"
              :title="selectedClipId ? '识别选中口播并剪掉静音与语气词' : '先在时间轴选中口播片段'"
              @click="talkingCutSelected"
            >
              <el-icon :size="13" :class="{ 'cp-spin': talkingCutting }"><Crop /></el-icon>
              智能剪口播
            </button>
            <button
              type="button"
              class="cp-ai-action quietly"
              title="重新读取剪辑师修改后的工程与素材"
              @click="reloadAll"
            >
              <el-icon :size="13"><Refresh /></el-icon>
              同步工程
            </button>
            <button
              type="button"
              class="cp-ai-action quietly"
              title="从本机导入视频、图片或音频素材"
              @click="importMedia"
            >
              <el-icon :size="13"><FolderOpened /></el-icon>
              导入素材
            </button>
            <button
              type="button"
              class="cp-ai-action quietly"
              title="从 AI 导演作品库导入成片/镜头视频/演播帧"
              @click="dramaImportOpen = true"
            >
              <el-icon :size="13"><Film /></el-icon>
              导演产物
            </button>
          </div>
          <ChatMessageList>
            <template #welcome>
              <div class="cp-ai-welcome">
                <span class="cp-ai-welcome-mark"><el-icon :size="20"><MagicStick /></el-icon></span>
                <div class="cp-ai-welcome-copy">
                  <h3>想怎么剪？</h3>
                  <p>说清成片目标、时长和风格，剪辑师会直接修改当前时间轴。</p>
                </div>
                <div class="cp-ai-briefs" aria-label="剪辑需求示例">
                  <button type="button" @click="fillClipAiInput('把当前素材剪成 30 秒竖屏短视频，节奏紧凑，保留人物原声并加中文字幕。')">
                    <strong>30 秒竖屏成片</strong>
                    <span>重排素材、保留原声、生成字幕</span>
                  </button>
                  <button type="button" @click="fillClipAiInput('检查当前口播片段，去掉静音和语气词，保持字幕同步。')">
                    <strong>清理口播</strong>
                    <span>去除停顿与语气词，保留叙事顺序</span>
                  </button>
                  <button type="button" @click="fillClipAiInput('按当前音乐节拍重新卡点，给重点画面加简洁转场，输出一版预览。')">
                    <strong>卡点与转场</strong>
                    <span>按节拍切画面，控制转场密度</span>
                  </button>
                </div>
                <div class="cp-ai-welcome-status">
                  <span>{{ filteredFiles.length }} 个素材</span>
                  <span>{{ clipCount }} 个片段</span>
                  <span>{{ totalDurationLabel }}</span>
                </div>
              </div>
            </template>
          </ChatMessageList>
          <ChatInputArea ref="clipChatInputRef" />
        </div>
        </template>
      </aside>
    </div>

    <!-- ===== 项目列表（剪映式草稿箱）：进模式先看到这个，而不是直接开空白时间轴 =====
         ★ 为什么要有：剪辑是**产出型**工作，用户真正要管的是"手上有几个片子、各剪到哪了"。
           没有列表就只能显示"当前会话"的工程，几个片子之间切来切去全靠记忆。
         一个项目 = 一条时间线 = 一个剪辑任务（决策记录，与剪映"草稿"粒度一致）。 -->
    <div v-if="view === 'projects'" class="cp-projects">
      <div class="cp-pj-head">
        <span class="cp-pj-title">剪辑项目</span>
        <span class="cp-pj-count">{{ projectList.length }} 个项目</span>
        <span class="cp-spacer"></span>
        <span class="cp-pj-dir" :title="currentSpaceDir || '未绑定项目目录：产物落在默认数据目录。绑定后素材与成片都归档到该目录（团队交接/多机迁移更省事）'">
          <el-icon :size="12"><FolderOpened /></el-icon>
          {{ currentSpaceDir ? shortPath(currentSpaceDir) : '默认目录' }}
        </span>
        <button class="cp-btn ghost" @click="spaceDirPicker = true" title="把项目目录绑定到工作目录（复用空间机制）">
          <el-icon :size="13"><FolderOpened /></el-icon>项目目录
        </button>
        <button class="cp-btn ghost" :disabled="loadingList" @click="loadProjects" title="重新读取项目列表">
          <el-icon :size="13"><Refresh /></el-icon>刷新
        </button>
        <button class="cp-btn ghost" aria-label="打开 AI 导演作品库" @click="dramaStudioOpen = true" title="打开 AI 导演作品库：管理剧集、角色资产、导演站位、提案与分集生产">
          <el-icon :size="13"><VideoCamera /></el-icon>AI 导演
        </button>
        <button class="cp-btn primary" @click="newProjectDialog = true">
          <el-icon :size="13"><Plus /></el-icon>新建项目
        </button>
      </div>

      <section v-if="lead === 'ai'" class="cp-ai-project-start">
        <div class="cp-ai-project-copy">
          <span class="cp-ai-project-mark"><el-icon :size="20"><MagicStick /></el-icon></span>
          <div>
            <span>AI 剪辑师</span>
            <h2>说出成片目标，创建工程后直接开工</h2>
            <p>写清时长、画幅、素材类型和风格。工程创建后会进入剪辑台，并把这段需求交给剪辑师。</p>
          </div>
        </div>
        <textarea
          v-model="aiProjectBrief"
          class="cp-ai-project-input"
          rows="3"
          placeholder="例如：把访谈素材剪成 45 秒竖屏短视频，保留人物原声，自动去停顿，加中文字幕和克制的转场。"
          @keydown.ctrl.enter.prevent="startAiProject"
          @keydown.meta.enter.prevent="startAiProject"
        ></textarea>
        <div class="cp-ai-project-presets">
          <button type="button" @click="setAiProjectBrief('把素材剪成 30 秒竖屏短视频，节奏紧凑，保留人物原声并加中文字幕。')">30 秒竖屏</button>
          <button type="button" @click="setAiProjectBrief('清理口播中的静音和语气词，保持字幕同步，成片自然流畅。')">清理口播</button>
          <button type="button" @click="setAiProjectBrief('按音乐节拍重排画面，给重点片段加简洁转场，输出一版预览。')">卡点成片</button>
          <button type="button" @click="setAiProjectBrief('从素材中挑出最有信息量的片段，做成 60 秒横屏讲解视频，并生成章节字幕。')">讲解视频</button>
        </div>
        <div class="cp-ai-project-actions">
          <button class="cp-btn primary" type="button" @click="startAiProject">
            <el-icon :size="13"><VideoPlay /></el-icon>创建工程并交给剪辑师
          </button>
          <span>Ctrl+Enter</span>
        </div>
      </section>

      <div v-if="loadingList" class="cp-empty">正在读取项目…</div>
      <div v-else-if="!projectList.length" class="cp-empty">
        {{ lead === 'ai' ? '写下第一支片子的目标，创建工程后剪辑师会接着处理。' : '还没有剪辑项目。点「新建项目」选好画幅即可开始。' }}
      </div>
      <div v-else class="cp-pj-grid">
        <div
          v-for="p in projectList"
          :key="p.conversationId"
          class="cp-pj-card"
          :class="{ active: p.conversationId === convId }"
          @click="openProject(p.conversationId)"
        >
          <div class="cp-pj-cover" :style="coverStyle(p.output)">
            <span class="cp-pj-dur">{{ fmtTime(p.totalDuration) }}</span>
            <span v-if="p.missingClips" class="cp-pj-warn" :title="`${p.missingClips} 个素材文件已不在原位置`">
              <el-icon :size="11"><WarningFilled /></el-icon>{{ p.missingClips }}
            </span>
          </div>
          <div class="cp-pj-info">
            <div class="cp-pj-name" :title="p.title">{{ p.title }}</div>
            <div class="cp-pj-meta">
              {{ p.clipCount }} 段 · {{ p.textCount }} 字幕<template v-if="p.hasBgm"> · BGM</template>
            </div>
            <div class="cp-pj-time">{{ p.output?.size || '—' }} · {{ timeAgo(p.projectUpdatedAt || p.updatedAt) }}</div>
          </div>
          <button class="cp-pj-del" title="删除项目（不删素材源文件）" @click.stop="askDeleteProject(p)">
            <el-icon :size="13"><Delete /></el-icon>
          </button>
        </div>
      </div>
    </div>

    <!-- 新建项目：**规格在这一步定**（画幅是工程参数，不是编辑期可随手改的东西） -->
    <el-dialog v-model="newProjectDialog" title="新建剪辑项目" width="440px" :append-to-body="true">
      <div class="cp-np">
        <label class="cp-np-row">
          <span>项目名称</span>
          <input v-model="newName" class="cp-input" placeholder="未命名剪辑" @keyup.enter="createProject" />
        </label>
        <div class="cp-np-row col">
          <span>画幅（决定成片比例与渲染规格）</span>
          <div class="cp-preset-grid">
            <button
              v-for="s in SPEC_PRESETS"
              :key="s.size"
              class="cp-preset"
              :class="{ on: newSize === s.size }"
              @click="newSize = s.size; newFps = s.fps"
            >
              <span class="cp-preset-ratio" :style="{ aspectRatio: String(s.w / s.h) }"></span>
              <span class="cp-preset-label">{{ s.label }}</span>
              <span class="cp-preset-size">{{ s.size }} · {{ s.fps }}fps</span>
            </button>
          </div>
        </div>
        <div class="cp-np-hint">
          画幅在建项目时确定：它决定时间轴比例、字幕字号基准与渲染规格。
          中途要换画幅请新建项目（与剪映 / Premiere 一致）。
        </div>
      </div>
      <template #footer>
        <button class="cp-btn" @click="newProjectDialog = false">取消</button>
        <button class="cp-btn primary" :disabled="creating" @click="createProject">{{ creating ? '创建中…' : '创建并开始剪辑' }}</button>
      </template>
    </el-dialog>

    <el-dialog v-model="packRangeDialog" title="按时间区间打包" width="440px" :append-to-body="true">
      <div class="cp-pack-range" @keyup.enter="applyPackRange">
        <div class="cp-pack-range-summary">
          <span>主轨范围</span>
          <b>0.00s ~ {{ mainTrackRangeEnd.toFixed(2) }}s</b>
        </div>
        <div class="cp-pack-range-grid">
          <label>
            <span>起点（秒）</span>
            <input v-model.number="packRangeStart" class="cp-num wide" type="number" min="0" :max="mainTrackRangeEnd" step="0.1" />
          </label>
          <label>
            <span>终点（秒）</span>
            <input v-model.number="packRangeEnd" class="cp-num wide" type="number" min="0" :max="mainTrackRangeEnd" step="0.1" />
          </label>
        </div>
        <div class="cp-pack-range-metrics">
          <span>区间时长 <b>{{ packRangeDuration.toFixed(2) }}s</b></span>
          <span>覆盖主轨片段 <b>{{ packRangeHitCount }}</b></span>
        </div>
        <div v-if="packRangeError" class="cp-pack-range-error" role="alert">{{ packRangeError }}</div>
        <div class="cp-ins-hint">
          区间边界落在片段中间时，会在内部自动调整裁剪点；字幕、图层和其它音视频轨也会按同一区间收进复合片段。
        </div>
        <div class="cp-pack-range-presets">
          <button class="cp-mini" :disabled="!selectedPackRange()" @click="setPackRangeFromSelection">使用选中片段</button>
          <button class="cp-mini" @click="setPackRangeFromPlayhead">播放头起 5 秒</button>
        </div>
      </div>
      <template #footer>
        <button class="cp-btn" @click="packRangeDialog = false">取消</button>
        <button class="cp-btn primary" :disabled="!!packRangeError" @click="applyPackRange">打包为复合片段</button>
      </template>
    </el-dialog>

    <!-- 内置音效库：合成式免版权音效，一键生成并加入会话素材库 -->
    <el-dialog v-model="sfxLibOpen" title="内置音效库" width="540px" :append-to-body="true">
      <div class="cp-sfxl">
        <div class="cp-sfxl-note">
          音效由 ffmpeg 实时合成（<b>免版权</b>），点一下即生成并加到素材库。
          <br />旋律性配乐无法合成，请自备或从素材市场获取。
        </div>
        <!-- 按描述找音效：意图词典 + 文本重叠（与服务端 sfx.search 同一匹配器） -->
        <div class="cp-sfxl-search">
          <input
            v-model="sfxQuery"
            class="cp-input"
            type="search"
            placeholder="按描述找音效：紧张 / 转场 / 卡点鼓 / 提示 / 氛围…"
            @keydown.stop
          />
          <button v-if="sfxQuery" class="cp-mini" title="清除搜索" @click="sfxQuery = ''">清除</button>
        </div>
        <div v-if="sfxNoMatch" class="cp-sfxl-empty">
          没有匹配的音效 —— 换个说法试试：紧张、转场、卡点、提示、氛围、雨、太空…
        </div>
        <div v-for="g in sfxViewGroups" :key="g.group" class="cp-sfxl-group">
          <div class="cp-sfxl-gtitle">{{ g.group }}</div>
          <div class="cp-sfxl-items">
            <div v-for="it in g.items" :key="it.id" class="cp-sfxl-item" :title="it.desc">
              <span class="cp-sfxl-label">{{ it.label }}</span>
              <span class="cp-sfxl-desc">{{ it.desc }}</span>
              <span class="cp-sfxl-meta">{{ it.maxSec }}s</span>
              <div class="cp-sfxl-acts">
                <button class="cp-mini" :title="sfxPlaying === it.id ? '停止试听' : '试听'" @click="previewSfx(it.id)">
                  <el-icon :size="11"><component :is="sfxPlaying === it.id ? 'VideoPause' : 'VideoPlay'" /></el-icon>
                </button>
                <button class="cp-mini" :disabled="sfxBusy === it.id" title="生成并加入素材库" @click="generateSfx(it.id)">
                  <span v-if="sfxBusy === it.id" class="cp-sfxl-busy">生成中…</span>
                  <el-icon v-else :size="12"><Plus /></el-icon>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 剪辑配方（P1-11）：内置 + 自建，填参数一键套用 -->
    <el-dialog v-model="recipeOpen" title="剪辑配方" width="560px" :append-to-body="true">
      <div class="cp-rp">
        <div class="cp-rp-note">
          配方 = 一组已验证的工程操作（调色/运镜/音效/标题…）。选一个、改参数、一键套用。
          <br />保存/删除自建配方请在对话里让剪辑师用 save_recipe / delete_recipe。
        </div>
        <div v-if="!recipeList.length" class="cp-rp-empty">还没有可用配方</div>
        <div v-for="r in recipeList" :key="r.id" class="cp-rp-item">
          <div class="cp-rp-head">
            <b>{{ r.name }}</b>
            <span v-if="r.builtin" class="cp-rp-badge">内置</span>
            <span class="cp-rp-id">{{ r.id }} · {{ r.steps }} 步</span>
          </div>
          <div class="cp-rp-desc">{{ r.desc }}</div>
          <div v-for="p in r.params" :key="p.key" class="cp-rp-param">
            <label>{{ p.label }}<em v-if="p.required"> *</em></label>
            <select v-if="p.type === 'boolean'" v-model="recipeParams[r.id][p.key]" class="cp-select">
              <option :value="true">是</option>
              <option :value="false">否</option>
            </select>
            <input
              v-else-if="p.type === 'number'"
              v-model.number="recipeParams[r.id][p.key]"
              class="cp-num wide" type="number" step="0.1"
            />
            <input v-else v-model="recipeParams[r.id][p.key]" class="cp-input" :placeholder="p.desc || p.label" />
          </div>
          <button
            class="cp-btn primary full"
            :disabled="recipeApplying === r.id || !clipCount"
            @click="applyRecipeUi(r)"
          >{{ recipeApplying === r.id ? '套用中…' : '套用这个配方' }}</button>
        </div>
      </div>
    </el-dialog>

    <!-- 贴纸库（P1-1）：ffmpeg 合成的透明 PNG，点一下放到播放头 -->
    <el-dialog v-model="recOpen" title="录音（旁白 / 口播）" width="420px" :append-to-body="true" :close-on-click-modal="false">
      <div class="cp-rec">
        <div class="cp-rec-time">{{ formatRecTime(recMs) }}</div>
        <div class="cp-rec-state">
          {{ recState === 'recording' ? '正在录音…' : recState === 'requesting' ? '正在打开麦克风…' : recState === 'saving' ? '正在保存到素材库…' : recState === 'review' ? '已录制：可试听、重录或保存' : '准备录音' }}
        </div>
        <div v-if="recError" class="cp-rec-err">{{ recError }}</div>
        <audio v-if="recUrl" :src="recUrl" controls class="cp-rec-audio"></audio>
        <div class="cp-rec-actions">
          <button v-if="recState === 'recording'" class="cp-btn danger" @click="stopRecording">停止</button>
          <button v-else-if="recState === 'review'" class="cp-btn" @click="startRecording">重录</button>
          <button v-if="recState === 'review'" class="cp-btn primary" @click="saveRecording">保存到音轨</button>
          <button class="cp-btn ghost" @click="recOpen = false">关闭</button>
        </div>
        <div class="cp-ins-hint">录音在本机完成、不上传云端；保存后按播放头位置放进音频轨，右侧可调音量/淡入淡出。</div>
      </div>
    </el-dialog>

    <!-- 多机位 S5：勾选机位 → 声音自动对齐 → 保留角度参考轨 + 主轨激活角度投影 -->
    <el-dialog v-model="multicamOpen" title="多机位（声音自动对齐）" width="540px" :append-to-body="true">
      <div class="cp-mc">
        <div class="cp-mc-note">
          勾选 <b>≥2 个同时录制的机位视频</b>：会尝试用声音自动对齐各机位，再按间隔（或音频节拍）在机位间交替切换。
          <br />生成后保留<b>各机位角度参考轨</b>；主轨显示当前激活角度，可随时按槽位或整组切换。
        </div>
        <div class="cp-mc-list">
          <label v-for="f in multicamCandidates" :key="f.path" class="cp-mc-item">
            <input v-model="multicamFiles" type="checkbox" :value="f.path" />
            <el-icon :size="14"><VideoCamera /></el-icon>
            <span class="cp-mc-name">{{ f.name }}</span>
          </label>
          <div v-if="!multicamCandidates.length" class="cp-empty">素材库里还没有视频文件，先从本机导入。</div>
        </div>
        <div class="cp-mc-row">
          <span>切换间隔</span>
          <input v-model.number="multicamSwitchEvery" class="cp-num" type="number" min="0.5" max="30" step="0.5" />
          <em>秒（默认 3；跟节拍不足时按它回退）</em>
        </div>
        <div class="cp-mc-row">
          <label class="cp-mc-check">
            <input v-model="multicamSwitchOnBeat" type="checkbox" />
            切点跟节拍（先分析第 1 个机位的音频）
          </label>
          <em>节拍不足/分析失败会回退等间隔并在警告里说明</em>
        </div>
        <div class="cp-mc-row">
          <span>组时长</span>
          <input v-model.number="multicamDuration" class="cp-num" type="number" min="0" step="1" placeholder="自动" />
          <em>秒（留空 = 取各机位最短可用）</em>
        </div>
        <div class="cp-mc-row">
          <span>插入位置</span>
          <input v-model.number="multicamStart" class="cp-num" type="number" min="0" step="1" placeholder="末尾" />
          <em>秒（留空 = 追加到末尾）</em>
        </div>
        <div v-if="multicamError" class="cp-mc-err">{{ multicamError }}</div>

        <!-- 已有多机位组：按槽位点选机位 → 原地重建（不引入多轨，组时长不变） -->
        <div class="cp-mc-groups">
          <div class="cp-mc-sep">已有多机位组（按槽位手动切换）</div>
          <div v-if="!multicamGroups.length" class="cp-empty">还没有多机位组：先在上方选择素材生成</div>
          <div v-else class="cp-mc-group-list">
            <button
              v-for="g in multicamGroups"
              :key="g.id"
              class="cp-mc-group"
              :class="{ active: g.id === selectedMulticamGroupId }"
              @click="selectMulticamGroup(g.id)"
            >
              <span class="cp-mc-group-main">{{ g.files.length }} 机位 · 起点 {{ g.filmStart }}s · 时长 {{ g.groupDurationSec }}s</span>
              <span class="cp-mc-group-sub">{{ g.clipIds.length }} 段 · {{ multicamGroupModeLabel(g) }}</span>
            </button>
          </div>
          <template v-if="selectedMulticamGroup">
            <!-- 切点条：每个切点是可拖拽的竖向把手；松手后才重建（静态，不是实时预览） -->
            <div v-if="multicamBoundaries.length" class="cp-mc-cutbar-wrap">
              <div ref="multicamCutBarRef" class="cp-mc-cutbar" :class="{ dragging: multicamDragIndex >= 0 }">
                <div
                  v-for="(seg, i) in multicamSegments"
                  :key="`mc-seg-${i}`"
                  class="cp-mc-cutseg"
                  :style="{ flexGrow: String(seg.len) }"
                  :title="`第 ${i + 1} 段：机位${(multicamSlotAngles[i] ?? 0) + 1} · ${seg.start.toFixed(2)}s → ${seg.end.toFixed(2)}s`"
                ><span>{{ seg.len.toFixed(2) }}s</span></div>
                <div
                  v-for="(b, i) in multicamBoundaries"
                  :key="`mc-cut-${i}`"
                  class="cp-mc-cut-handle"
                  :class="{ active: i === multicamSelectedCutIndex }"
                  :style="{ left: multicamBoundaryPct(b) }"
                  :title="`切点 ${i + 1}：${b.toFixed(2)}s（拖动后松手生效；点击选中后可删除）`"
                  @pointerdown.stop="startMulticamBoundaryDrag(i, $event)"
                ></div>
              </div>
              <div class="cp-mc-cutbar-hint">拖动切点后松手生效；静态重建，不是实时预览。点击切点可选中</div>
            </div>
            <div v-else class="cp-mc-cutbar-hint">该组没有可拖动的切点（等间隔组首段已长于组时长）</div>
            <div class="cp-mc-cut-actions">
              <button class="cp-btn" :disabled="multicamRebuilding" @click="addMulticamBoundary">加切点</button>
              <button
                class="cp-btn"
                :disabled="multicamRebuilding || multicamSelectedCutIndex < 0 || multicamBoundaries.length <= 1"
                @click="removeSelectedMulticamBoundary"
              >删切点</button>
              <em>加切点会插在最长那一段的中点；删切点会合并到左侧机位</em>
            </div>
            <div class="cp-mc-angle-switch">
              <span>全组激活</span>
              <button
                v-for="(_, angle) in selectedMulticamGroup.files"
                :key="`mc-angle-${angle}`"
                class="cp-mc-angle-btn"
                :class="{ on: multicamSlotAngles.length > 0 && multicamSlotAngles.every((a) => a === angle) }"
                :disabled="multicamRebuilding"
                :title="`把全部槽位切换到机位 ${angle + 1}`"
                @click="activateMulticamAngle(angle)"
              >机位{{ angle + 1 }}</button>
            </div>
            <div class="cp-mc-slots">
              <button
                v-for="(a, i) in multicamSlotAngles"
                :key="i"
                class="cp-mc-slot"
                :title="`第 ${i + 1} 段：点击切换到下一个机位`"
                @click="cycleMulticamSlot(i)"
              >机位{{ a + 1 }}</button>
            </div>
            <div v-if="multicamRebuildError" class="cp-mc-err">{{ multicamRebuildError }}</div>
            <div class="cp-mc-row">
              <button class="cp-btn primary" :disabled="multicamRebuilding" @click="applyMulticamSlots">
                {{ multicamRebuilding ? '重建中…' : '应用切换' }}
              </button>
              <em>同步重建主轨投影与角度参考轨；组时长与其他图层时间不变</em>
            </div>
          </template>
        </div>
      </div>
      <template #footer>
        <button class="cp-btn" @click="multicamOpen = false">取消</button>
        <button
          class="cp-btn primary"
          :disabled="multicamRunning || multicamFiles.length < 2"
          @click="runMulticam"
        >{{ multicamRunning ? '对齐并生成中…' : '生成多机位' }}</button>
      </template>
    </el-dialog>

    <el-dialog v-model="stickerLibOpen" title="贴纸库" width="560px" :append-to-body="true">
      <div class="cp-sl">
        <div class="cp-sl-note">
          贴纸由 ffmpeg 实时合成（<b>透明 PNG、免版权</b>），点一下即放到播放头。
          <br />插画级贴纸请右键图片素材 →「设为贴纸」（任意带透明的 PNG/WebP）。
        </div>
        <div class="cp-sl-items">
          <button
            v-for="it in stickerLibItems"
            :key="it.id"
            class="cp-sl-item"
            :title="it.desc"
            :disabled="stickerBusy === it.id"
            @click="pickSticker(it.id)"
          >
            <img class="cp-sl-thumb" :src="stickerPreviewUrl(it.id)" :alt="it.label" loading="lazy" />
            <span class="cp-sl-label">{{ it.label }}</span>
            <span class="cp-sl-desc">{{ it.desc }}</span>
          </button>
        </div>
      </div>
    </el-dialog>

    <!-- 特效层（P1-3）：卡片式选效果，点一下放到播放头 -->
    <el-dialog v-model="effectLibOpen" title="特效" width="560px" :append-to-body="true">
      <div class="cp-sl">
        <div class="cp-sl-note">
          特效带自己的时长（默认 1.5 秒），可以在时间轴上多条叠加。
          <br />加完可在右侧调时间与强度；「胶片颗粒」是整屏噪点，其余是叠在上层的氛围光。
        </div>
        <div class="cp-sl-items cp-fx-items">
          <button
            v-for="it in EFFECT_LAYERS"
            :key="it.id"
            class="cp-sl-item cp-fx-item"
            :title="it.desc"
            :disabled="!clipCount"
            @click="pickEffect(it.id)"
          >
            <span class="cp-fx-label">{{ it.label }}</span>
            <span class="cp-sl-desc">{{ it.desc }}</span>
            <span class="cp-fx-kind">{{ it.kind === 'filter' ? '整屏' : '叠加' }} · 默认强度 {{ (it.defaultIntensity * 100).toFixed(0) }}%</span>
          </button>
        </div>
      </div>
    </el-dialog>

    <!-- 钢笔路径蒙版（P1-4）：在预览帧上点锚点，围出蒙版区域 -->
    <el-dialog v-model="pathEditorOpen" title="钢笔路径蒙版" width="420px" :append-to-body="true">
      <div class="cp-path">
        <div class="cp-ins-hint">在画面上依次点锚点（至少 3 个），自动闭合成蒙版区域。点为归一化坐标，换画幅不会漂。</div>
        <div class="cp-path-stage">
          <canvas ref="pathCanvas" class="cp-path-canvas" @click="onPathClick"></canvas>
        </div>
        <div class="cp-field-row">
          <label class="cp-check"><input v-model="pathEditorSmooth" type="checkbox" @change="drawPathEditor" /> 平滑曲线</label>
          <span class="cp-spacer"></span>
          <button class="cp-mini" :disabled="!pathEditorPts.length" @click="undoPathPoint">撤销一点</button>
          <button class="cp-mini" :disabled="!pathEditorPts.length" @click="clearPathPoints">清空</button>
        </div>
      </div>
      <template #footer>
        <button class="cp-btn ghost" @click="pathEditorOpen = false">取消</button>
        <button class="cp-btn primary" :disabled="pathEditorPts.length < 3" @click="applyPathMask">应用路径</button>
      </template>
    </el-dialog>

    <!-- 渲染队列（P1-9）：后台顺序渲染，导出不再阻塞编辑 -->
    <el-dialog v-model="queueOpen" title="渲染队列" width="640px" :append-to-body="true">
      <div class="cp-q">
        <div class="cp-q-note">导出会进队列后台渲染，期间可以继续编辑；连续导出会按顺序跑（不会互相抢 CPU/显存）。</div>
        <div v-if="!queueJobs.length" class="cp-q-empty">还没有渲染任务</div>
        <div v-for="j in queueJobs" :key="j.id" class="cp-q-row">
          <span class="cp-q-status" :class="`is-${j.status}`">{{ queueStatusLabel(j.status) }}</span>
          <span class="cp-q-title">{{ j.title }}</span>
          <span class="cp-q-time">{{ new Date(j.createdAt).toLocaleTimeString() }}</span>
          <span class="cp-q-file" :title="j.file || j.error || j.note || ''">{{ j.file ? baseName(j.file) : (j.error || j.note || '') }}</span>
          <button v-if="j.status === 'queued'" class="cp-mini" @click="cancelJob(j.id)">取消</button>
        </div>
      </div>
      <template #footer>
        <button class="cp-btn ghost" @click="clearQueue">清理已结束</button>
        <button class="cp-btn primary" @click="queueOpen = false">关闭</button>
      </template>
    </el-dialog>

    <!-- AI 配乐：本地合成器（模型写和弦/旋律，工具渲染；不含人声） -->
    <el-dialog v-model="musicDialog" title="AI 配乐（本地合成）" width="440px" :append-to-body="true">
      <div class="cp-np">
        <div class="cp-field">
          <label>风格</label>
          <select v-model="musicStyle" class="cp-select">
            <option value="gentle">温柔 · 分解和弦</option>
            <option value="lofi">Lo-Fi · 慵懒</option>
            <option value="pop">流行 · 琶音</option>
            <option value="epic">史诗 · 八度强奏</option>
            <option value="edm">电子 · 四踩卡点</option>
          </select>
        </div>
        <div class="cp-field">
          <label>BPM / 时长（秒）</label>
          <div class="cp-field-row">
            <input v-model.number="musicBpm" class="cp-num wide" type="number" min="60" max="180" />
            <input v-model.number="musicSec" class="cp-num wide" type="number" min="5" max="300" />
          </div>
        </div>
        <div class="cp-field">
          <label>情绪 / 配器（可留空）</label>
          <input v-model="musicDesc" class="cp-num wide" type="text" placeholder="例如：温暖、钢琴为主、慢速" />
        </div>
        <div class="cp-field">
          <label>歌词（可选，填了就会"唱"）</label>
          <textarea v-model="musicLyrics" class="cp-textarea" rows="2" placeholder="例如：床前明月光 / 疑是地上霜"></textarea>
        </div>
        <div class="cp-ins-hint">
          本地合成器音色（不是真实乐器采样）。填了歌词会走本地歌声合成：字能听清、音准正确，但是"合成人声"，不是真人。
        </div>
      </div>
      <template #footer>
        <button class="cp-btn" @click="musicDialog = false">取消</button>
        <button class="cp-btn primary" @click="composeMusicWithAgent">生成</button>
      </template>
    </el-dialog>

    <!-- 删除项目确认（外部动作：删会话与工程文件，不删素材源文件） -->
    <el-dialog v-model="delDialog" title="删除项目" width="400px" :append-to-body="true">
      <div class="cp-np">
        <div>将删除项目「{{ delTarget?.title }}」及其工程文件、渲染产物。</div>
        <div class="cp-np-hint">素材源文件不会被删除。</div>
      </div>
      <template #footer>
        <button class="cp-btn" @click="delDialog = false">取消</button>
        <button class="cp-btn danger" @click="doDeleteProject">删除</button>
      </template>
    </el-dialog>

    <!-- 右键菜单（时间轴片段 / 字幕 / 素材 / 空白区 四种上下文，统一一套渲染） -->
    <div
      v-if="ctxMenu.show"
      class="cp-ctx"
      :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }"
      @click.stop
    >
      <div class="cp-ctx-title">{{ ctxMenu.title }}</div>
      <button
        v-for="(item, i) in ctxMenu.items"
        :key="i"
        class="cp-ctx-item"
        :class="{ disabled: item.disabled, danger: item.danger }"
        :disabled="item.disabled"
        :title="item.hint || ''"
        @click="runCtxItem(item)"
      >
        <el-icon v-if="item.icon" :size="12"><component :is="item.icon" /></el-icon>
        <span>{{ item.label }}</span>
        <span v-if="item.shortcut" class="cp-ctx-key">{{ item.shortcut }}</span>
      </button>
    </div>

    <Teleport to="body">
      <DramaProductionStudio
        v-if="dramaStudioOpen"
        :web-connectors="dramaWebConnectorOptions"
        @close="dramaStudioOpen = false"
        @start-production="startDramaProduction"
        @open-production="openDramaProductionConversation"
      />
    </Teleport>

    <!-- AI 导演产物导入：勾选成片/镜头视频/演播帧 → registerByPaths 登记进素材库 -->
    <DramaOutputPickerDialog
      v-if="dramaImportOpen"
      @close="dramaImportOpen = false"
      @confirm="confirmDramaImport"
    />

    <!-- 项目目录选择（复用空间机制：绑定 dirPath 后该项目的素材/成片都归档到该目录） -->
    <WorkspaceDirDialog v-model="spaceDirPicker" :current-path="currentSpaceDir" @selected="onDirSelected" />

    <div v-if="lastNote" class="cp-toast" @click="lastNote = ''">{{ lastNote }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft, ArrowRight, Back, Check, ChatLineSquare, CopyDocument, Crop, DArrowLeft, DArrowRight, Delete, Files,
  Close, EditPen, Film, FolderOpened, Headset, List, Loading, MagicStick, Microphone, Picture, Plus, Refresh, RefreshLeft, RefreshRight, Scissor, Star, Timer, Tools, VideoCamera, VideoPlay, View, WarningFilled,
} from '@element-plus/icons-vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import WorkspaceDirDialog from '../components/WorkspaceDirDialog.vue';
import DramaProductionStudio from '../components/drama/DramaProductionStudio.vue';
import DramaOutputPickerDialog, { type DramaImportCandidate } from '../components/drama/DramaOutputPickerDialog.vue';
import EffectCardGrid from '../components/clip/EffectCardGrid.vue';
import ClipVectorLayer from '../components/clip/ClipVectorLayer.vue';
import { useSpaceStore } from '../stores/space';
import { leadOf, activeMode, type LeadMode } from '../stores/mode';
import { setWorkbenchContext } from '../stores/workbenchContext';
import { useChat } from '../composables/chat/useChat';
import { useResizable } from '../composables/useResizable';
import { api, API_BASE, mediaAuthQuery } from '../api/client';
import { clampOffset, localLayerT, round4, sampleLayerTf, shiftLayerPosition } from '../utils/clip-stage-geometry';
import {
  activeVideoOverlayLayers,
  applyAudioTrackVolume,
  applyVideoTrackComposition,
  clampWithinGaps,
  ensureTracks,
  isClipItem,
  isCompoundItem,
  mirrorAudiosFromMainTrack,
  mirrorClipsFromMainTrack,
  nextTrackId,
  overlapsOthers,
  resolveAudioItems,
  resolveClipItems,
  resolveVideoItems,
  snapStart,
  sortItems,
  syncProjectModel,
  viewAudioRows,
  viewVideoRows,
  round3,
  type ActiveVideoOverlayLayer,
  type ResolvedAudioItem,
  type ResolvedClipItem,
  type ResolvedCompoundItem,
  type TrackKind,
  type UiClipItem,
  type UiCompoundItem,
  type UiTrack,
  type UiTrackItem,
  type VideoTrackCompositionPatch,
} from '../composables/clip/clipTracks';
import { formatRecTime, pickRecorderMime, recordingFileName, RECORDING_MAX_MS } from '../utils/clip-recording';
import { clampMenuPos } from '../utils/menuPosition';
import {
  COLOR_EFFECTS, FX_EFFECTS, TEXT_ANIMATIONS, AUDIO_EFFECTS, MASK_SHAPES, MASK_KEYS, TEXT_STYLES,
  TRANSITIONS, OVERLAY_POSITIONS, BLEND_MODES, EFFECT_LAYERS, FONT_FAMILIES, HSL_BANDS, groupEffects, effectIds, fxParamsOf, matchSfx, type DramaProject, type TextStylePreset,
  packMainTrackRange, unpackCompound, type WebConnectorSelection,
} from '@yan-zhi/shared';

/**
 * 效果清单全部来自 @yan-zhi/shared 的效果库（**单一真相源**）。
 * ★★★ 此前这里手写了一份字幕动画清单、调色下拉又手写了一份 ——
 *   与后端实现三处并行，改一处必漏另外两处（症状：UI 有但后端不认 / 反之，都不报错）。
 *   UI 分组直接用效果库的 group 字段，与工具 schema 的 enum 同源。
 */
const ANIMATION_GROUPS = groupEffects(TEXT_ANIMATIONS);
const COLOR_GROUPS = groupEffects(COLOR_EFFECTS);
const AUDIO_GROUPS = groupEffects(AUDIO_EFFECTS);
const TRANSITION_GROUPS = groupEffects(TRANSITIONS);
// 动态特效（FX）：震动/扫描线/残影/柔光…，与调色是两类东西，单独一栏
const FX_GROUPS = groupEffects(FX_EFFECTS);
// 蒙版/字幕模板也走同一套卡片渲染（分组来自注册表，UI 与后端不会有第二份清单）
const MASK_SHAPE_GROUPS = groupEffects(MASK_SHAPES);
const MASK_KEY_GROUPS = groupEffects(MASK_KEYS.filter((k) => k.id !== 'none'));
const TEXT_STYLE_GROUPS = [{ group: '字幕模板', items: TEXT_STYLES }];
const POSITIONS = [{ v: 'bottom', label: '底部' }, { v: 'center', label: '居中' }, { v: 'top', label: '顶部' }];

/** 新建项目时的画幅预设（建项目时定规格，见下方注释）。 */
const SPEC_PRESETS = [
  { size: '1080x1920', w: 1080, h: 1920, fps: 30, label: '竖屏 9:16 · 抖音/快手' },
  { size: '1920x1080', w: 1920, h: 1080, fps: 30, label: '横屏 16:9 · B站/YouTube' },
  { size: '1080x1080', w: 1080, h: 1080, fps: 30, label: '方形 1:1 · 朋友圈' },
  { size: '720x1280', w: 720, h: 1280, fps: 30, label: '竖屏 720P · 轻量' },
];

interface ClipSegment {
  id: string; file: string; label?: string;
  trimStart?: number; trimEnd?: number; speed?: number; colorPreset?: string;
  /** 曲线变速（与 speed 互斥）：[{t,speed}]，t 为源时间比例 */
  speedCurve?: Array<{ t: number; speed: number }>;
  /** 调色预设强度 0~1（1=全量）与手动调节（叠在预设之上） */
  colorStrength?: number;
  /** P1-5：3D LUT（.cube 本机绝对路径 + 强度 0~1） */
  lut?: { file: string; strength?: number };
  /** P1-6：HSL 分色（按色带调 H/S/L） */
  hsl?: { bands: Array<{ color: string; hue?: number; saturation?: number; lightness?: number }> };
  adjust?: { brightness?: number; contrast?: number; saturation?: number; temperature?: number; sharpness?: number; vignette?: number };
  /** 基础美颜（**非 AI**，全画面生效）：柔肤 smooth / 美白 whiten，均 0~1（0/缺省 = 不生效） */
  beauty?: { smooth?: number; whiten?: number };
  /** 动态特效 id（见 shared 的 FX_EFFECTS） */
  fx?: string;
  /** 动态特效参数（键见注册表的 params 声明） */
  fxParams?: Record<string, number>;
  fadeIn?: number; fadeOut?: number; kenburns?: { direction: 'in' | 'out' | 'none'; duration: number };
  /** 方向：旋转角 / 镜像 / 倒放（与后端 clip-project 的 ClipSegment 一致） */
  rotate?: 90 | 180 | 270;
  flip?: 'h' | 'v' | 'both';
  reverse?: boolean;
  /** 蒙版：形状取景（shape）或色键抠像（key）；字段与后端 clip-project 的 ClipSegment.mask 一致 */
  mask?: {
    shape?: string; key?: string;
    scale?: number; offsetX?: number; offsetY?: number; feather?: number;
    /** P1-4：线性蒙版方向/位置、蒙版关键帧、钢笔路径 */
    angle?: number; position?: number;
    keyframes?: Array<{ t: number; scale?: number; offsetX?: number; offsetY?: number; angle?: number; position?: number }>;
    path?: { smooth?: boolean; points: Array<{ x: number; y: number }> };
  };
  /** 智能抠像（P2-1）：存在即启用；需已放置/下载 ONNX 模型，渲染会变慢 */
  matte?: {
    background?: 'black' | 'white' | 'green' | 'blur';
    color?: string; feather?: number; fps?: number; model?: string;
  };
  /** 与前一段之间的转场（挂在后一段上，语义="我进来时怎么出现"） */
  transition?: { type: string; duration?: number };
  audioFile?: string; keepOriginalAudio?: boolean; volume?: number;
  /** P1-7 升降调（半音 -12~12，只改音高不改时长） */
  pitch?: number;
  /** 画面裁剪（比例 0~1，裁子区域后回填画幅；与后端 clip-project 同构） */
  crop?: { x?: number; y?: number; w?: number; h?: number };
  /** 关键帧动画：t 为段内时间比例 0~1（与后端 clip-project 同构） */
  keyframes?: Array<{ t: number; scale?: number; offsetX?: number; offsetY?: number; opacity?: number;
    ease?: 'linear' | 'in' | 'out' | 'inout' | 'bezier'; bezier?: [number, number, number, number] }>;
}
interface ClipText {
  id: string; text: string; start: number; end: number;
  animation?: string; slideDirection?: string; fontSizePx?: number;
  /** 描边宽度（像素，1920 高基准） */
  outlinePx?: number;
  /** 背景底板色 #RRGGBBAA（A=不透明度）；不填=无底板 */
  backColor?: string;
  color?: string; outlineColor?: string; position?: string; safeArea?: boolean;
  /** P1-2 排版：字体 id / 字距 / 行距 / 加粗斜体 / 花字底板 */
  fontFamily?: string; letterSpacingPx?: number; lineSpacingPx?: number;
  bold?: boolean; italic?: boolean; plateColor?: string; platePaddingPx?: number;
  /** P0-2b：文字层变换（与画中画同语义；有变换时字幕改走 ASS 渲染，且不再套动画预设） */
  transform?: { x?: number; y?: number; scale?: number; rotation?: number; opacity?: number };
  /** P0-2b：变换关键帧（t 为层内 0~1） */
  keyframes?: Array<{ t: number; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; ease?: string }>;
}
interface MulticamGroup {
  id: string; files: string[]; offsetsSec: number[]; headsSec: number[];
  filmStart: number; groupDurationSec: number; slotSec: number; slotAngles: number[]; clipIds: string[];
  /** 跟节拍切点（组内相对秒，严格递增）；缺省 = 等间隔模式 */
  slotBoundariesSec?: number[];
  /** S5：各机位参考轨绑定 */
  angleTracks?: Array<{ trackId: string; angleIndex: number; file: string }>;
}
interface ClipProject {
  version: 2 | 3; name: string; updatedAt: number;
  /** 图层轨（v2）：字幕/画中画在此落盘；UI 继续操作 texts/overlays 视图字段 */
  layers?: Array<{ id: string; kind: string; start: number; end: number; track: number; transform?: Record<string, unknown> }>;
  /** v3 轨道（S3）：视频/音频轨；缺省时由 clips/audios 合成（老工程兼容） */
  tracks?: UiTrack[];
  output: { size: string; fps: number; quality?: 'low' | 'std' | 'high'; encoder?: 'cpu' | 'auto'; interpolate?: 'off' | 'blend' | 'mci' };
  clips: ClipSegment[]; texts: ClipText[];
  /** 音效链（整片，按顺序串联；见效果库 AUDIO_EFFECTS） */
  audioFx?: string[];
  bgm?: { file: string; volume: number; duck: boolean };
  /** 画中画叠加轨（时间相对成片；与后端 clip-project 同构） */
  overlays?: Array<{
    id: string; file: string; start: number; end: number; pos?: string; scale?: number; blend?: string;
    /** P0-2：中心偏移（-0.5~0.5，0=居中；设置后覆盖 pos）/ 旋转 / 不透明度 */
    x?: number; y?: number; rotation?: number; opacity?: number;
    /** P0-2：变换关键帧（t 为层内 0~1） */
    keyframes?: Array<{ t: number; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; ease?: string }>;
  }>;
  /** P0-7：定时音频层（转场音效 / 多段 BGM；与整片 bgm 并存） */
  audios?: Array<{
    id: string; file: string; start: number; end: number;
    volume?: number; fadeIn?: number; fadeOut?: number; trimStart?: number;
  }>;
  /** P1-1：贴纸层（库生成或用户导入的透明 PNG；与画中画同一套变换语义） */
  stickers?: Array<{
    id: string; file: string; start: number; end: number;
    scale?: number; x?: number; y?: number; rotation?: number; opacity?: number;
    keyframes?: Array<{ t: number; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; ease?: string }>;
  }>;
  /** P1-3：特效层（闪光/漏光/星点/颗粒，各带时间窗口，可叠加） */
  effects?: Array<{
    id: string; fx: string; start: number; end: number; intensity?: number;
  }>;
  /** 多机位组（P2 手动切换）：记录规划参数与组内片段 id */
  multicamGroups?: MulticamGroup[];
}
interface ConvFile { id?: string; name: string; path: string; type?: string }
interface ProjectListItem {
  conversationId: string; title: string; createdAt: number; updatedAt: number;
  projectUpdatedAt: number; clipCount: number; textCount: number; totalDuration: number;
  hasBgm: boolean; output: { size: string; fps: number } | null; missingClips: number;
}

const chat = useChat();
const clipChatInputRef = ref<{ fillInput: (text: string) => void } | null>(null);
const lead = computed<LeadMode>(() => leadOf(activeMode.value));
// 视图：projects = 项目列表（进模式先看这个）；editor = 时间轴编辑
const view = ref<'projects' | 'editor'>('projects');
const dramaStudioOpen = ref(false);
// 「导演产物」导入弹层：把 AI 导演的成片/镜头产物/演播帧登记进本工程素材库。
const dramaImportOpen = ref(false);
const dramaDispatchStarting = ref(false);
const router = useRouter();
const dramaWebConnectorOptions = computed(() => chat.platformStore.platforms
  .filter((platform) => platform.protocol === 'web-session')
  .map((platform) => ({
    id: platform.id,
    name: platform.name,
    models: chat.platformStore.models
      .filter((model) => model.platformId === platform.id)
      .map((model) => ({
        id: model.id,
        modelId: model.modelId,
        name: model.alias || model.modelId,
        type: model.type,
      })),
  }))
  .filter((connector) => connector.models.length > 0));
const projectList = ref<ProjectListItem[]>([]);

const loadingList = ref(false);
const newProjectDialog = ref(false);
const newName = ref('');
const newSize = ref('1080x1920');
const newFps = ref(30);
const aiProjectBrief = ref('');
let pendingAiProjectBrief = '';
const creating = ref(false);
const delDialog = ref(false);
const delTarget = ref<ProjectListItem | null>(null);
const spaceDirPicker = ref(false);
const rightTab = ref<'inspector' | 'chat'>('chat');
const spaceStore = useSpaceStore();
/** 当前绑定的项目目录（空间 dirPath）；未绑定 = 产物落默认数据目录。 */
const currentSpaceDir = computed(() => spaceStore.currentSpace?.dirPath || '');
const project = ref<ClipProject | null>(null);
/** 顶层工程；进入复合片段后 project 指向内部工程，保存仍必须写回这里。 */
const rootProject = ref<ClipProject | null>(null);
const compoundStack = ref<Array<{ id: string; name: string }>>([]);
const projectName = ref('');

/** 底部状态栏：剪辑项目（编辑中 = 项目名；列表页 = 项目数）——状态栏只认这一份 */
watch([view, projectName, projectList], () => {
  setWorkbenchContext('clip', view.value === 'editor'
    ? { label: '项目', value: projectName.value || '未命名剪辑' }
    : { label: '项目', value: `共 ${projectList.value.length} 个` });
}, { immediate: true });

const dirty = ref(false);
const files = ref<ConvFile[]>([]);
const keyword = ref('');
const selectedClipId = ref('');
const selectedClipIds = ref<string[]>([]);
const selectedCompoundId = ref('');
const timelineToolsExpanded = ref(false);
const rightPanelCollapsed = ref(typeof window !== 'undefined' && window.innerWidth < 1000);
const leftR = useResizable('clip_left', 228, 168, 380);
const rightR = useResizable('clip_right', 360, 280, 620);
const bodyEl = ref<HTMLElement | null>(null);
const TIMELINE_HEIGHT_KEY = 'yz_resize_clip_timeline_height';
const timelineHeight = ref(readTimelineHeight());
const timelineResizing = ref(false);
let timelineDragStartY = 0;
let timelineDragStartHeight = 0;

function readTimelineHeight(): number {
  try {
    const saved = Number(localStorage.getItem(TIMELINE_HEIGHT_KEY));
    return Number.isFinite(saved) ? Math.min(520, Math.max(180, Math.round(saved))) : 300;
  } catch {
    return 300;
  }
}

const clipLayoutStyle = computed<Record<string, string>>(() => ({
  '--cp-left-w': `${leftR.width.value}px`,
  '--cp-right-w': `${rightPanelCollapsed.value ? 48 : rightR.width.value}px`,
  '--cp-timeline-h': `${timelineHeight.value}px`,
}));

function saveTimelineHeight(): void {
  try { localStorage.setItem(TIMELINE_HEIGHT_KEY, String(timelineHeight.value)); } catch { /* 隐私模式 */ }
}

function setTimelineHeight(value: number): void {
  const bodyHeight = bodyEl.value?.clientHeight || 720;
  const max = Math.max(180, Math.min(560, bodyHeight - 190));
  timelineHeight.value = Math.round(Math.min(max, Math.max(180, value)));
  saveTimelineHeight();
}

function startTimelineResize(e: PointerEvent): void {
  timelineResizing.value = true;
  timelineDragStartY = e.clientY;
  timelineDragStartHeight = timelineHeight.value;
  window.addEventListener('pointermove', onTimelineResize);
  window.addEventListener('pointerup', stopTimelineResize, { once: true });
  document.body.style.cursor = 'row-resize';
  document.body.style.userSelect = 'none';
}

function onTimelineResize(e: PointerEvent): void {
  if (!timelineResizing.value) return;
  setTimelineHeight(timelineDragStartHeight + timelineDragStartY - e.clientY);
}

function stopTimelineResize(): void {
  timelineResizing.value = false;
  window.removeEventListener('pointermove', onTimelineResize);
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
}

function resetTimelineHeight(): void {
  setTimelineHeight(300);
}

function nudgeTimelineHeight(delta: number): void {
  setTimelineHeight(timelineHeight.value + delta);
}

function nudgeClipWidth(side: 'left' | 'right', delta: number): void {
  const control = side === 'left' ? leftR : rightR;
  const min = side === 'left' ? 168 : 280;
  const max = side === 'left' ? 380 : 620;
  control.width.value = Math.min(max, Math.max(min, control.width.value + delta));
  try {
    localStorage.setItem(`yz_resize_clip_${side}`, String(control.width.value));
  } catch { /* 隐私模式 */ }
}

function resetClipWidth(side: 'left' | 'right'): void {
  const control = side === 'left' ? leftR : rightR;
  control.width.value = side === 'left' ? 228 : 360;
  try {
    localStorage.setItem(`yz_resize_clip_${side}`, String(control.width.value));
  } catch { /* 隐私模式 */ }
}

function fillClipAiInput(text: string): void {
  rightTab.value = 'chat';
  rightPanelCollapsed.value = false;
  clipChatInputRef.value?.fillInput(text);
}

watch(lead, (next) => {
  if (next !== 'ai') return;
  rightTab.value = 'chat';
  rightPanelCollapsed.value = false;
});
const packRangeDialog = ref(false);
const packRangeStart = ref(0);
const packRangeEnd = ref(0);
const selectedTextId = ref('');
const outSize = ref('1080x1920');
const outFps = ref(30);
/** 导出质量档：写进工程 output.quality（改了就落盘，下次导出沿用） */
const outputQuality = computed({
  get: (): 'low' | 'std' | 'high' => project.value?.output?.quality || 'std',
  set: (v: 'low' | 'std' | 'high') => {
    const p = project.value;
    if (!p) return;
    p.output = { ...p.output, quality: v };
    dirty.value = true;
    void save();
  },
});
const previewUrl = ref('');

/** P1-9：编码方式（cpu=软件编码 / auto=自动用硬件编码器，失败回退 CPU）。 */
const outputEncoder = computed({
  get: (): 'cpu' | 'auto' => (project.value?.output?.encoder === 'auto' ? 'auto' : 'cpu'),
  set: (v: 'cpu' | 'auto') => {
    const p = project.value;
    if (!p) return;
    p.output = { ...p.output, encoder: v };
    dirty.value = true;
    void save();
  },
});
/**
 * 补帧方式（2026-11-02）：写进工程 output.interpolate，改了就落盘。
 * ★ 非 AI：off=复制帧（默认）/ blend=混合（快）/ mci=光流运动补偿（慢，可能伪影）。
 *   只有输出帧率高于素材帧率时才看得出差别；off 不落字段（与历史工程一致）。
 */
const outputInterpolate = computed({
  get: (): 'off' | 'blend' | 'mci' => {
    const v = project.value?.output?.interpolate;
    return v === 'blend' || v === 'mci' ? v : 'off';
  },
  set: (v: 'off' | 'blend' | 'mci') => {
    const p = project.value;
    if (!p) return;
    const next = { ...p.output };
    if (v === 'off') delete next.interpolate;
    else next.interpolate = v;
    p.output = next;
    dirty.value = true;
    void save();
  },
});
/**
 * 监视模式：
 *  · live = 实时预览帧（拖动播放头即时取帧）——**默认**，编辑时用
 *  · clip = 播放已渲染的成片 —— 核对成片时用
 * ★ 默认 live：剪辑工作台的核心体验是"改一下马上看到"；
 *   此前只有成片模式，等于没有预览（用户："边剪辑边预览没有？"）。
 */
const monitorMode = ref<'live' | 'proxy' | 'clip'>('live');
/** 实时帧的 object URL（服务端返回 PNG，这里转成 URL 给 <img>） */
const liveFrameUrl = ref('');
const frameLoading = ref(false);
const frameError = ref('');
/** 是否处于拖拽中（拖动修剪时抑制"点击选中"的副作用） */
const dragMoved = ref(false);
const lastNote = ref('');
const rendering = ref(false);
const beatCutting = ref(false);

/**
 * 一键卡点：让服务端分析 BGM 节拍并在每个拍点切开时间轴。
 * ★ 只调接口、不做本地推算 —— 拍点检测与切片是同一套服务端口径，前端再算一遍必然漂移。
 */
async function beatCut() {
  await ensureConversation();
  if (!convId.value) { note('先建一个剪辑项目'); return; }
  beatCutting.value = true;
  pendingLabel.value = '一键卡点';
  try {
    // apiFetch 返回 { data } | { error, status }，两种都要处理
    const res = await api.post<any>('/plugin/clip-mode/beat-cut', { conversationId: convId.value });
    const data = (res as any)?.data;
    if (!data?.ok) { note(`卡点失败：${(res as any)?.error || data?.error || '未知原因'}`); return; }
    await reloadAll();
    note(`卡点完成：${data.note || `切开 ${data.cuts} 处`}`);
  } catch (e) {
    note(`卡点失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    beatCutting.value = false;
  }
}const playhead = ref(0);
const videoDur = ref(0);
const zoom = ref(1);
const bgmVolume = ref(0.25);
const bgmDuck = ref(false);
const tlScroll = ref<HTMLElement | null>(null);
const videoEl = ref<HTMLVideoElement | null>(null);

const clipPatch = reactive({
  trimStart: undefined as number | undefined, trimEnd: undefined as number | undefined,
  speed: 1, volume: 1, pitch: 0, fadeIn: undefined as number | undefined,
  // 曲线变速：起/中/止三段倍速（勾选后生效，与恒定变速互斥）
  speedCurveOn: false, spStart: 1, spMid: 1, spEnd: 1,
  fadeOut: undefined as number | undefined, colorPreset: '', fx: '',
  /** 特效参数（键来自注册表；改特效时由 watch 重建） */
  fxParams: {} as Record<string, number>,
  // 蒙版（形状与抠像互斥，色键优先）；P1-4：线性方向/位置、蒙版关键帧、钢笔路径
  maskShape: '', maskKey: '', maskScale: 0.9, maskOffsetX: 0, maskOffsetY: 0, maskFeather: 0,
  maskAngle: 0, maskPosition: 0.5,
  maskKfs: [] as Array<{ t: number; scale?: number; offsetX?: number; offsetY?: number }>,
  maskPath: [] as Array<{ x: number; y: number }>, maskPathSmooth: true,
  // 智能抠像（P2-1）：matteOn=false 时删字段；背景/羽化/帧率/模型与后端 normalizeMatte 同口径
  matteOn: false, matteBackground: 'black' as 'black' | 'white' | 'green' | 'blur',
  matteColor: '#00FF00', matteFeather: 0, matteFps: 10, matteModel: '',
  // 转场（与前一段之间）
  transitionType: '', transitionDuration: 0.8,
  // 画面裁剪（比例 0~1；w/h=1 且 x/y=0 = 未裁剪）
  cropX: 0, cropY: 0, cropW: 1, cropH: 1,
  // 方向：旋转角（0/90/180/270）、镜像（''|h|v|both）、倒放
  rotate: 0, flip: '' as '' | 'h' | 'v' | 'both', reverse: false,
  // 图片段：运镜方向（none=静止）与持续时长
  kenburnsDir: 'in' as 'in' | 'out' | 'none', kenburnsDuration: 6,
  // 调色：预设强度 + 手动调节（默认值 = 不变）
  colorStrength: 1,
  lutFile: '', lutStrength: 1,
  // P1-6 HSL 分色：8 个色带常驻，值为 0 = 不改（保存时只写非零色带）
  hslBands: HSL_BANDS.map((b) => ({ color: b.id, hue: 0, saturation: 0, lightness: 0 })) as Array<{ color: string; hue: number; saturation: number; lightness: number }>,
  adjBrightness: 0, adjContrast: 1, adjSaturation: 1,
  adjTemperature: 0, adjSharpness: 0, adjVignette: 0,
  // 基础美颜（非 AI，全画面）：0 = 不处理
  beautySmooth: 0, beautyWhiten: 0,
});
const maskOpen = ref(false);
const matteOpen = ref(false);
// P1-6 HSL 分色：当前编辑的色带
const hslOpen = ref(false);
const hslBand = ref('red');
const hslSel = computed(() => clipPatch.hslBands.find((b) => b.color === hslBand.value) || clipPatch.hslBands[0]);
const activeHslCount = computed(() => clipPatch.hslBands.filter((b) => b.hue || b.saturation || b.lightness).length);
const transOpen = ref(false);
const cropOpen = ref(false);
const kfOpen = ref(false);
/** 画中画关键帧面板展开态（与片段关键帧分开，避免相互影响） */
const ovKfOpen = ref(false);
/** 字幕变换关键帧面板展开态 */
const txKfOpen = ref(false);
const adjOpen = ref(false);
/** 基础美颜（非 AI）面板展开态 */
const beautyOpen = ref(false);
const pipOpen = ref(false);
const selectedOverlayId = ref('');
/** 选中的定时音频层（P0-7，与片段/字幕/画中画互斥） */
const selectedAudioId = ref('');
/** 选中的贴纸层（P1-1） */
const selectedStickerId = ref('');
/** 选中的特效层（P1-3） */
const selectedEffectId = ref('');
const textPatch = reactive({
  text: '', start: 0, end: 0, fontSizePx: 88, outlinePx: 12, backColor: '', animation: '',
  slideDirection: 'right', position: 'bottom', color: '#FFFFFF', outlineColor: '#000000', safeArea: false,
  // P1-2 排版：字体 / 字距 / 行距 / 字形 / 花字底板
  fontFamily: '', letterSpacingPx: 0, lineSpacingPx: 0, bold: false, italic: false,
  plateColor: '', platePaddingPx: 18,
  // 文字层变换（P0-2b）：tfOn=false 时清空 transform，回到原来的 SRT 渲染路径
  tfOn: false, tfX: 0, tfY: 0, tfScale: 1, tfRotation: 0, tfOpacity: 1,
});
/** 底板颜色输入框（type=color 只认 #RRGGBB；8 位带透明度时保留原 alpha） */
const textPlateColor = computed<string>({
  get: () => (textPatch.plateColor || '#000000').slice(0, 7),
  set: (v) => {
    const a = textPatch.plateColor && textPatch.plateColor.length === 9 ? textPatch.plateColor.slice(7) : '';
    textPatch.plateColor = v + a;
  },
});

const convId = computed(() => chat.store.currentConvId || '');
const clips = computed(() => project.value?.clips || []);
/**
 * 素材真实元数据（路径 → 时长/分辨率），由服务端 ffprobe 探测（见 /api/plugin/clip-mode/probe）。
 * ★ 时间轴排布必须基于**真实时长**：用假值会让"总时长/字幕时间点"全部错位，
 *   而用户看到的是一个"看起来正常"的数字，无从察觉。
 */
const mediaMeta = ref<Record<string, { path?: string; duration: number; width: number; height: number; hasVideo: boolean; ok: boolean }>>({});

/**
 * 批量探测素材真实时长。
 * ★ 只探**还没探过的**路径（编辑过程中反复调用是常态，重复探测会让时间轴持续卡顿）；
 *   ★ 探测失败的也记进缓存（值全 0），否则每次刷新都会重试一批注定失败的路径。
 *
 * ★★ 返回结构别多解一层（2026-10-07 实际踩到）：`apiFetch` 已经把响应解包成
 *   `{ data: <接口的 data 字段> }`（见 api/client.ts），所以这里应当是 `r.data.data`…
 *   **不对** —— 接口返回 `{data: [...]}`，解包后 `r.data` 就是那个数组本身。
 *   写 `r.data.data` 会拿到 undefined → 探测结果被静默丢弃 → 时长永远显示"未知"。
 */
async function loadMediaMeta() {
  const paths = clips.value.map((c) => c.file).filter((p) => p && !(p in mediaMeta.value));
  if (!paths.length) return;
  type ProbeItem = { path: string; duration: number; width: number; height: number; hasVideo: boolean; ok: boolean };
  const r = await api.post<ProbeItem[]>('/plugin/clip-mode/probe', { items: paths.map((p) => ({ path: p })) });
  if ('error' in r) return;
  const list: ProbeItem[] = Array.isArray(r.data) ? r.data : [];
  const next = { ...mediaMeta.value };
  for (const it of list) next[it.path] = it;
  // 未返回的（如接口只处理了前 200 个）也要落缓存，避免反复重试
  for (const p of paths) if (!(p in next)) next[p] = { duration: 0, width: 0, height: 0, hasVideo: false, ok: false };
  mediaMeta.value = next;
}

// ===== 实时预览（边剪辑边预览）=====
let frameTimer: ReturnType<typeof setTimeout> | null = null;
/** 进行中的请求序号：只认最后一次的结果，防"拖动时旧响应覆盖新画面"（竞态）。 */
let frameSeq = 0;

/**
 * 取预览帧（带防抖）。
 * ★ 防抖 120ms：拖动播放头会连续触发，逐个请求会把 ffmpeg 打满、且画面反而卡。
 * ★ 序号防竞态：慢的旧响应回来时若已有更新的请求，直接丢弃 —— 否则画面会"跳回旧位置"。
 * ★ 用 object URL 而不是 data URL：data URL 在大图上会显著拖慢 DOM 更新。
 */
function scheduleFrameFetch(delay = 120) {
  if (monitorMode.value !== 'live') return;
  if (frameTimer) clearTimeout(frameTimer);
  frameTimer = setTimeout(() => { void fetchFrame(); }, delay);
}

async function fetchFrame() {
  if (!convId.value || !clipCount.value) { replaceFrameUrl(''); return; }
  const mySeq = ++frameSeq;
  frameLoading.value = true;
  frameError.value = '';
  try {
    const qs = mediaAuthQuery();
    // ★ URL 带工程版本（project.updatedAt）：改了参数 URL 就变，
    //   即使中间有代理/浏览器缓存也不会拿到旧帧（与 no-store 双保险）。
    const ver = rootProject.value?.updatedAt || project.value?.updatedAt || 0;
    const compoundPath = compoundStack.value.map((entry) => entry.id).join(',');
    const url = `${API_BASE}/plugin/clip-mode/frame?conversationId=${encodeURIComponent(convId.value)}&t=${playhead.value.toFixed(3)}&v=${ver}${compoundPath ? `&compoundPath=${encodeURIComponent(compoundPath)}` : ''}${qs}`;
    const res = await fetch(url);
    if (mySeq !== frameSeq) return;   // 有更新的请求在飞 → 本次结果作废
    if (!res.ok) {
      // 后端已把原因写在 error 字段里（如"素材时长未知"）——如实展示，不静默空白
      const j = await res.json().catch(() => ({}));
      frameError.value = j.error || `取帧失败(${res.status})`;
      replaceFrameUrl('');
      return;
    }
    const blob = await res.blob();
    if (mySeq !== frameSeq) return;
    replaceFrameUrl(URL.createObjectURL(blob));
  } catch (e) {
    if (mySeq !== frameSeq) return;
    frameError.value = `取帧失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    if (mySeq === frameSeq) frameLoading.value = false;
  }
}

/** 换帧前释放上一张 object URL（不释放会持续泄漏内存）。 */
function replaceFrameUrl(next: string) {
  const prev = liveFrameUrl.value;
  if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
  liveFrameUrl.value = next;
}

function onFrameError() {
  // <img> 加载失败（极少见，通常是 URL 被回收）→ 重取一次
  frameError.value = '画面加载失败，正在重试';
  scheduleFrameFetch(60);
}

function setMonitorMode(m: 'live' | 'proxy' | 'clip') {
  if (m !== 'proxy') setProxyAdvancing(false);
  if (m !== 'live' && playTimer) {
    clearInterval(playTimer);
    playTimer = null;
    livePlaying.value = false;
  }
  if (m !== 'clip') clipPlaying.value = false;
  monitorMode.value = m;
  if (m === 'live') scheduleFrameFetch(0);
  if (m === 'proxy') {
    // 进代理模式先停本地推进计时器（播放头由 <video> timeupdate 反推）
    if (playTimer) { clearInterval(playTimer); playTimer = null; }
    loadProxyForPlayhead();
  }
  void nextTick(() => measureStageBox());
}

// ===== 段代理预览（P0-10）：顺序连播 + 播放头反推 =====
//
// ★ 播放模型：单 <video> 元素按段换 src 连播 —— playOne(url, segIdx) 播完一段
//   （ended）自动切下一段。播放头 = 段在成片时间轴上的起点 + video.currentTime
//   （各段代理时长与工程口径一致：代理生成的 segDur 换算与 segSeconds/locateTimeline 同源）。
// ★ 改一段参数 → 工程版本 v 变 → 该段 URL 变 → 自动重取；其余段仍命中服务端缓存。
// ★ 拖动播放头：定位到所在段、从段内偏移处开播（段内偏移直接赋 video.currentTime）。

/** 当前正在播的段下标（0 基；-1 = 未在播） */
const proxySegIndex = ref(-1);
/** 当前段在成片时间轴上的起点（秒） */
const proxySegStart = ref(0);
/** 当前段的代理 URL（带工程版本 v=，参数改动后 URL 变 → 强制重取） */
const proxyClipUrl = ref('');
const proxyLoading = ref(false);
const proxyError = ref('');
/** ended 换源瞬间 timeupdate 可能迟到一帧旧值 → 置位期间不回写播放头 */
let proxyAdvancing = false;
// ★ 播放状态另存一份响应式引用：矢量图层组件要据此决定画中画 <video> 的播放/暂停。
const proxyPlaying = ref(false);
const clipPlaying = ref(false);
const livePlaying = ref(false);
const transportPlaying = computed(() => {
  if (monitorMode.value === 'proxy') return proxyPlaying.value;
  if (monitorMode.value === 'clip') return clipPlaying.value;
  return livePlaying.value;
});

/** 统一入口：同步「是否连播」到响应式引用，并驱动 rAF 播放时钟（矢量图层平滑跟帧）。 */
function setProxyAdvancing(v: boolean) {
  proxyAdvancing = v;
  proxyPlaying.value = v;
  if (v) startProxyClock();
  else stopProxyClock();
  void nextTick(syncProxyOverlayVideos);
}
/** 序号防竞态：切段/重取期间旧请求回来不覆盖新状态 */
let proxySeq = 0;

const proxyVideoEl = ref<HTMLVideoElement | null>(null);
const proxyOverlayVideoEls = new Map<string, HTMLVideoElement>();

const PROXY_OVERLAY_CSS_BLEND: Record<string, string> = {
  normal: 'normal',
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  softlight: 'soft-light',
  add: 'plus-lighter',
  darken: 'darken',
  lighten: 'lighten',
};

function proxyOverlayKey(trackId: string, itemId: string): string {
  return `${trackId}\u0000${itemId}`;
}

function setProxyOverlayVideo(trackId: string, itemId: string, el: unknown) {
  const key = proxyOverlayKey(trackId, itemId);
  if (el instanceof HTMLVideoElement) proxyOverlayVideoEls.set(key, el);
  else proxyOverlayVideoEls.delete(key);
}

function proxyOverlayStyle(layer: ActiveVideoOverlayLayer): Record<string, string> {
  const opacity = Math.max(0, Math.min(1, Number(layer.opacity)));
  return {
    opacity: String(Number.isFinite(opacity) ? opacity : 1),
    mixBlendMode: PROXY_OVERLAY_CSS_BLEND[layer.blend || 'normal'] || 'normal',
  };
}

function seekProxyOverlayVideo(v: HTMLVideoElement, layer: ActiveVideoOverlayLayer): void {
  const offset = Math.max(0, Math.min(layer.duration, playhead.value - layer.start));
  if (!Number.isFinite(v.duration) || !(v.duration > 0)) return;
  const target = Math.min(offset, Math.max(0, v.duration - 0.05));
  if (Math.abs((v.currentTime || 0) - target) > 0.18) v.currentTime = target;
}

/** 主轨代理是唯一播放时钟；非主轨层只跟随 seek/play/pause，不反写播放头。 */
function syncProxyOverlayVideos(): void {
  if (monitorMode.value !== 'proxy') return;
  for (const layer of proxyOverlayLayers.value) {
    const v = proxyOverlayVideoEls.get(proxyOverlayKey(layer.trackId, layer.itemId));
    if (!v) continue;
    v.muted = true;
    seekProxyOverlayVideo(v, layer);
    if (proxyPlaying.value) {
      if (v.paused) void v.play().catch(() => { /* 浏览器手势/换源中断：下一轮再同步 */ });
    } else if (!v.paused) {
      v.pause();
    }
  }
}

function onProxyOverlayLoadedMeta(layer: ActiveVideoOverlayLayer): void {
  const v = proxyOverlayVideoEls.get(proxyOverlayKey(layer.trackId, layer.itemId));
  if (!v) return;
  v.muted = true;
  seekProxyOverlayVideo(v, layer);
  if (proxyPlaying.value) void v.play().catch(() => { /* 等用户手势 */ });
  else v.pause();
}

interface ProxyTimelineItem {
  id: string;
  type: 'clip' | 'compound';
  start: number;
  duration: number;
}

function proxyUsesTrackItems(): boolean {
  const main = videoTrackRows.value.find((track) => track.kind === 'video');
  return !!main?.items.some(isCompoundItem);
}

function proxyTimelineItems(): ProxyTimelineItem[] {
  const main = videoTrackRows.value.find((track) => track.kind === 'video');
  if (!main) return [];
  return resolveVideoItems(main, segSeconds).map((item) => ({
    id: item.id,
    type: isCompoundItem(item) ? 'compound' : 'clip',
    start: item.start,
    duration: item.duration,
  }));
}

/**
 * 播放头 → (段下标, 段内偏移)。
 * 与后端 locateTimeline 同口径：kenburns 段用其 duration；时长 0 的段跳过；
 * t 超出总长时夹到末段尾。
 */
function proxyLocate(t: number): { idx: number; offset: number } | null {
  if (proxyUsesTrackItems()) {
    const items = proxyTimelineItems();
    for (let k = 0; k < items.length; k++) {
      const item = items[k];
      if (!(item.duration > 0)) continue;
      if (t < item.start - 1e-6) return null;
      if (t < item.start + item.duration || k === items.length - 1) {
        return { idx: k, offset: Math.max(0, Math.min(item.duration, t - item.start)) };
      }
    }
    return null;
  }
  const list = clips.value;
  let cursor = 0;
  for (let k = 0; k < list.length; k++) {
    const d = segSeconds(list[k]);
    if (d <= 0) continue;
    if (t < cursor + d || k === list.length - 1) {
      return { idx: k, offset: Math.max(0, Math.min(d, t - cursor)) };
    }
    cursor += d;
  }
  return null;
}

/** 第 k 段在成片时间轴上的起点（秒；k 越界返回 null）。 */
function proxySegStartOf(k: number): number | null {
  if (proxyUsesTrackItems()) {
    const item = proxyTimelineItems()[k];
    return item ? item.start : null;
  }
  if (k < 0 || k >= clips.value.length) return null;
  let acc = 0;
  for (let j = 0; j < k; j++) acc += segSeconds(clips.value[j]);
  return acc;
}

/** 段代理 URL（i=段下标；v=工程版本 → 段参数改动后 v 变，强制穿透浏览器缓存重取）。 */
function proxyUrlOf(i: number): string {
  if (!convId.value) return '';
  if (proxyUsesTrackItems()) {
    const main = videoTrackRows.value.find((track) => track.kind === 'video');
    const item = proxyTimelineItems()[i];
    if (!main || !item) return '';
    return proxyTrackItemUrl(main.id, item.id);
  }
  return proxyIndexUrl(i);
}

function proxyIndexUrl(i: number): string {
  if (!convId.value) return '';
  const qs = mediaAuthQuery();
  const ver = rootProject.value?.updatedAt || project.value?.updatedAt || 0;
  const compoundPath = compoundStack.value.map((entry) => entry.id).join(',');
  return `${API_BASE}/plugin/clip-mode/proxy?conversationId=${encodeURIComponent(convId.value)}&i=${i}&v=${ver}${compoundPath ? `&compoundPath=${encodeURIComponent(compoundPath)}` : ''}${qs}`;
}

function proxyTrackItemUrl(trackId: string, itemId: string): string {
  if (!convId.value) return '';
  const qs = mediaAuthQuery();
  const ver = rootProject.value?.updatedAt || project.value?.updatedAt || 0;
  const compoundPath = compoundStack.value.map((entry) => entry.id).join(',');
  return `${API_BASE}/plugin/clip-mode/proxy?conversationId=${encodeURIComponent(convId.value)}&trackId=${encodeURIComponent(trackId)}&itemId=${encodeURIComponent(itemId)}&v=${ver}${compoundPath ? `&compoundPath=${encodeURIComponent(compoundPath)}` : ''}${qs}`;
}

function proxyOverlayUrl(layer: ActiveVideoOverlayLayer): string {
  return proxyTrackItemUrl(layer.trackId, layer.itemId);
}

/**
 * 载入播放头所在段的代理（进入代理模式 / 拖动播放头 / 工程改动后调用）。
 * 载入成功后：若处于播放状态则从段内偏移处开播，否则停在偏移位置。
 */
async function loadProxyForPlayhead() {
  if (!convId.value || !clipCount.value) {
    proxyClipUrl.value = '';
    syncProxyOverlayVideos();
    return;
  }
  const mySeq = ++proxySeq;
  const loc = proxyLocate(playhead.value);
  if (!loc) {
    proxyClipUrl.value = '';
    syncProxyOverlayVideos();
    return;
  }
  const start = proxySegStartOf(loc.idx) ?? 0;
  // 同段同版本已在播 → 不重复取（seek 与 playhead watch 会双双触发，去重）
  const nextUrl = proxyUrlOf(loc.idx);
  if (nextUrl === proxyClipUrl.value && !proxyError.value && !proxyLoading.value) return;
  proxySegIndex.value = loc.idx;
  proxySegStart.value = start;
  proxyLoading.value = true;
  proxyError.value = '';
  const url = nextUrl;
  try {
    // 预检：先发 HEAD 级别的 fetch 拿错误信息（video 元素对非 200 只有黑屏）
    const res = await fetch(url, { method: 'GET' });
    if (mySeq !== proxySeq) return;
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      proxyError.value = j.error || `代理生成失败(${res.status})`;
      proxyClipUrl.value = '';
      return;
    }
    await res.body?.cancel();
    proxyClipUrl.value = url;
    proxyLoading.value = false;
    // 载入后：播放头在段中间 → 从偏移处开始（autoplay 仅在"连续播放"意图下）
    // 简化：非拖动定位一律停在偏移处，由用户按空格开播（避免每次重取都自动响声）
    setProxyAdvancing(false);
  } catch (e) {
    if (mySeq !== proxySeq) return;
    proxyError.value = `代理加载失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    if (mySeq === proxySeq) proxyLoading.value = false;
  }
}

/** 播放当前段（已在此段则续播/从偏移开播），ended 后由 onProxyEnded 续下一段。 */
function proxyPlayCurrent() {
  const v = proxyVideoEl.value;
  if (!v) return;
  if (proxySegIndex.value < 0) { void loadProxyForPlayhead(); return; }
  const off = Math.max(0, playhead.value - proxySegStart.value);
  if (Number.isFinite(v.duration) && v.duration > 0) {
    v.currentTime = Math.min(off, Math.max(0, v.duration - 0.05));
  }
  setProxyAdvancing(true);
  void v.play().catch(() => { /* 用户手势限制/加载中断：静默，UI 已有状态 */ });
}

/** 顺序连播的步进：ended → 下一段（最后一段结束后停在其段尾）。 */
async function onProxyEnded() {
  const next = proxySegIndex.value + 1;
  const trackItems = proxyUsesTrackItems() ? proxyTimelineItems() : null;
  const count = trackItems ? trackItems.length : clips.value.length;
  if (next >= count) {
    setProxyAdvancing(false);
    const lastStart = proxySegStartOf(count - 1) ?? 0;
    const lastDur = trackItems
      ? (trackItems[count - 1]?.duration || 0)
      : segSeconds(clips.value[clips.value.length - 1]);
    playhead.value = lastStart + lastDur;
    note('播放结束');
    return;
  }
  const start = proxySegStartOf(next) ?? 0;
  proxySegIndex.value = next;
  proxySegStart.value = start;
  playhead.value = start;
  const url = proxyUrlOf(next);
  const mySeq = ++proxySeq;
  proxyLoading.value = true;
  try {
    const res = await fetch(url);
    if (mySeq !== proxySeq) return;
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      proxyError.value = j.error || `下一段代理生成失败(${res.status})`;
      proxyLoading.value = false;
      setProxyAdvancing(false);
      return;
    }
    await res.body?.cancel();
    proxyClipUrl.value = url;
  } catch (e) {
    if (mySeq !== proxySeq) return;
    proxyError.value = `下一段加载失败：${e instanceof Error ? e.message : String(e)}`;
    setProxyAdvancing(false);
  } finally {
    if (mySeq === proxySeq) proxyLoading.value = false;
  }
}

/** 播放头反推：段起点 + video.currentTime（守卫期间不回写）。 */
function onProxyTimeUpdate() {
  if (!proxyAdvancing) return;
  const v = proxyVideoEl.value;
  if (!v) return;
  playhead.value = proxySegStart.value + (v.currentTime || 0);
  syncProxyOverlayVideos();
}

function onProxyLoadedMeta() {
  const v = proxyVideoEl.value;
  if (!v) return;
  // 换源后从段内偏移处继续（顺序连播/重取都走这里）
  const off = Math.max(0, playhead.value - proxySegStart.value);
  if (Number.isFinite(v.duration) && v.duration > 0) {
    v.currentTime = Math.min(off, Math.max(0, v.duration - 0.05));
  }
  // 原始尺寸到位 → 重新测量画面框（矢量图层要贴着画面而不是舞台）
  void nextTick(() => measureStageBox());
  if (proxyAdvancing) {
    void v.play().catch(() => {});
    startProxyClock();
  }
  syncProxyOverlayVideos();
}

function onProxyError() {
  if (monitorMode.value !== 'proxy') return;
  proxyError.value = '代理视频加载失败（素材可能被移动）';
  setProxyAdvancing(false);
}

/** 代理模式下播放/暂停（空格键走这里；togglePlay 已分流）。 */
function proxyTogglePlay() {
  const v = proxyVideoEl.value;
  if (!v) { void loadProxyForPlayhead(); return; }
  if (v.paused) { proxyPlayCurrent(); }
  else { v.pause(); setProxyAdvancing(false); }
}

/** 时长显示：探不到真实值时明确标"未知"，不假装算对了。 */
const unknownDuration = computed(() => clips.value.some((c) => !mediaMeta.value[c.file]?.ok && !c.kenburns));
const texts = computed(() => project.value?.texts || []);
const clipCount = computed(() => clips.value.length
  + videoTrackRows.value.reduce((sum, track) => sum + track.items.filter(isCompoundItem).length, 0));
const textCount = computed(() => texts.value.length);
const bgm = computed(() => project.value?.bgm || null);
const audios = computed(() => project.value?.audios || []);
const selectedAudio = computed(() => audios.value.find((a) => a.id === selectedAudioId.value) || null);
const stickers = computed(() => project.value?.stickers || []);
const selectedSticker = computed(() => stickers.value.find((s) => s.id === selectedStickerId.value) || null);
const effects = computed(() => project.value?.effects || []);
const selectedEffect = computed(() => effects.value.find((e) => e.id === selectedEffectId.value) || null);

// ===== 多轨时间轴（S3）=====
// 轨道模型与"轨道 ↔ v2 视图"同步由 composables/clip/clipTracks 提供（纯函数，有单测）。
// ★ 老工程没有 tracks：viewVideoRows/viewAudioRows 会按 clips/audios 合成只读视图，
//   第一次做轨道编辑时才 ensureTracks 物化（并升到 v3）。
const videoTrackRows = computed<UiTrack[]>(() => viewVideoRows(project.value as never, segSeconds));
const audioTrackRows = computed<UiTrack[]>(() => viewAudioRows(project.value as never));
const mainVideoTrack = computed(() => videoTrackRows.value[0] || null);
const proxyOverlayLayers = computed(() =>
  activeVideoOverlayLayers(videoTrackRows.value, playhead.value, segSeconds));
const trackDragId = ref('');
/** 选中非主轨片段时记录所属轨（属性面板只对主轨片段可用） */
const selectedTrackId = ref('');
const selectedTrackClipId = ref('');

function rowClips(row: UiTrack): ResolvedClipItem[] { return resolveClipItems(row, segSeconds); }
function rowAudios(row: UiTrack): ResolvedAudioItem[] { return resolveAudioItems(row); }
function rowVideoItems(row: UiTrack): Array<ResolvedClipItem | ResolvedCompoundItem> {
  return resolveVideoItems(row, segSeconds);
}
function rowItems(row: UiTrack): Array<{ id: string; start: number; duration: number }> {
  return row.kind === 'video' ? rowVideoItems(row) : rowAudios(row);
}
function itemLeft(start?: number): number { return Math.max(0, (start ?? 0) * pxPerSec.value); }
function itemWidth(duration?: number): number { return Math.max(24, (duration ?? 0) * pxPerSec.value); }

/** 主轨空档（虚线占位）：允许留空，渲染时补黑。 */
const mainGaps = computed<Array<{ start: number; end: number }>>(() => {
  const row = mainVideoTrack.value;
  if (!row) return [];
  const out: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const it of rowVideoItems(row)) {
    if (it.start > cursor + 1e-6) out.push({ start: cursor, end: it.start });
    cursor = Math.max(cursor, it.start + it.duration);
  }
  return out;
});

const mainTrackRangeEnd = computed(() => {
  const row = mainVideoTrack.value;
  if (!row) return 0;
  return rowVideoItems(row).reduce((max, it) => Math.max(max, it.start + it.duration), 0);
});
const packRangeDuration = computed(() => Math.max(0, Number(packRangeEnd.value) - Number(packRangeStart.value)));
const packRangeHitCount = computed(() => {
  const row = mainVideoTrack.value;
  if (!row) return 0;
  const start = Number(packRangeStart.value);
  const end = Number(packRangeEnd.value);
  return rowVideoItems(row).filter((it) => start < it.start + it.duration - 1e-6 && end > it.start + 1e-6).length;
});
const packRangeError = computed(() => {
  const start = Number(packRangeStart.value);
  const end = Number(packRangeEnd.value);
  if (!Number.isFinite(start) || start < 0) return '起点必须是非负数字';
  if (!Number.isFinite(end) || end <= start + 1e-6) return '终点必须大于起点';
  if (end > mainTrackRangeEnd.value + 1e-6) return `终点不能超过主轨结尾 ${mainTrackRangeEnd.value.toFixed(2)}s`;
  if (!packRangeHitCount.value) return '所选区间内没有主轨片段';
  return '';
});

function isMainVideo(row: UiTrack): boolean {
  return row.kind === 'video' && mainVideoTrack.value?.id === row.id;
}
function isMulticamAngleTrack(row: UiTrack): boolean {
  return !!row.multicamGroupId && Number.isInteger(row.multicamAngleIndex);
}
function trackSupportsComposition(row: UiTrack): boolean {
  return row.kind === 'video'
    && mainVideoTrack.value?.id !== row.id
    && !isMulticamAngleTrack(row);
}
function trackOpacityPct(row: UiTrack): number {
  return Math.round(Math.max(0, Math.min(1, Number(row.opacity ?? 1))) * 100);
}
function hasTrackComposition(row: UiTrack): boolean {
  return (row.opacity ?? 1) < 1 || (!!row.blend && row.blend !== 'normal');
}
function trackVolumePct(row: UiTrack): number {
  return Math.round(Math.max(0, Math.min(2, Number(row.volume ?? 1))) * 100);
}
function setTrackComposition(
  trackId: string,
  patch: VideoTrackCompositionPatch,
): boolean {
  const track = videoTrackRows.value.find((row) => row.id === trackId);
  if (!track || !trackSupportsComposition(track)) return false;
  if (!applyVideoTrackComposition(track, patch)) return false;
  pendingLabel.value = '调整轨道合成';
  dirty.value = true;
  if (monitorMode.value === 'proxy') void nextTick(syncProxyOverlayVideos);
  else if (monitorMode.value === 'live') scheduleFrameFetch(150);
  return true;
}
function onTrackOpacityInput(trackId: string, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  setTrackComposition(trackId, { opacity: value / 100 });
}
async function onTrackOpacityCommit(trackId: string): Promise<void> {
  if (!dirty.value) return;
  const track = videoTrackRows.value.find((row) => row.id === trackId);
  if (!track) return;
  pendingLabel.value = `调整轨道透明度：${track.name || track.id}`;
  await save();
}
async function onTrackBlendChange(trackId: string, event: Event): Promise<void> {
  const blend = String((event.target as HTMLSelectElement).value || '').trim();
  if (!BLEND_MODES.some((mode) => mode.id === blend)) return;
  if (!setTrackComposition(trackId, { blend })) return;
  const track = videoTrackRows.value.find((row) => row.id === trackId);
  pendingLabel.value = `调整「${track?.name || trackId}」混合模式`;
  await save();
}
async function resetTrackComposition(trackId: string): Promise<void> {
  if (!setTrackComposition(trackId, { opacity: 1, blend: 'normal' })) return;
  pendingLabel.value = '重置轨道合成';
  await save();
}
function setAudioTrackVolume(trackId: string, volume: number): boolean {
  const track = audioTrackRows.value.find((row) => row.id === trackId);
  if (!track || !applyAudioTrackVolume(track, volume)) return false;
  pendingLabel.value = `调整音频轨音量：${track.name || track.id}`;
  dirty.value = true;
  return true;
}
function onAudioTrackVolumeInput(trackId: string, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  setAudioTrackVolume(trackId, value / 100);
}
async function onAudioTrackVolumeCommit(trackId: string): Promise<void> {
  if (!dirty.value) return;
  const track = audioTrackRows.value.find((row) => row.id === trackId);
  if (!track) return;
  pendingLabel.value = `调整音频轨音量：${track.name || track.id}`;
  await save();
}
function ensureProjectTracks(): UiTrack[] | null {
  const p = project.value;
  if (!p) return null;
  const tracks = ensureTracks(p as never, segSeconds);
  p.version = 3;
  return tracks;
}
function realClipItem(row: UiTrack, id: string): UiClipItem | null {
  return (row.items.find((i) => i.type === 'clip' && i.id === id) as UiClipItem | undefined) || null;
}
function realAudioItem(row: UiTrack, id: string) {
  return row.items.find((i) => i.type === 'audio' && i.id === id) || null;
}
/** 主轨是"顺序叙事"：修剪/删改后按顺序重排（保留既有的 ripple 行为）。 */
function reflowMain(row: UiTrack) {
  if (row.items.some(isCompoundItem)) return;
  let cursor = 0;
  for (const it of sortItems(row.items.filter(isClipItem))) {
    it.start = round3(cursor);
    it.duration = round3(it.duration ?? segSeconds(it.segment));
    cursor += it.duration ?? 0;
  }
}
function mirrorAfterVideoEdit() {
  if (project.value?.tracks) mirrorClipsFromMainTrack(project.value as never, segSeconds);
}
function mirrorAfterAudioEdit() {
  if (project.value?.tracks) mirrorAudiosFromMainTrack(project.value as never);
}

async function addVideoTrack() {
  if (!project.value) return;
  const tracks = ensureProjectTracks();
  if (!tracks) return;
  const n = tracks.filter((t) => t.kind === 'video').length + 1;
  tracks.push({ id: nextTrackId(tracks, 'video'), kind: 'video', name: `视频${n}`, items: [] });
  pendingLabel.value = '新增视频轨';
  dirty.value = true;
  await save();
  note('已新增视频轨：把素材拖到这条轨上，或在素材右键菜单里选择「放到该轨」');
}

async function addAudioTrack() {
  if (!project.value) return;
  const tracks = ensureProjectTracks();
  if (!tracks) return;
  const n = tracks.filter((t) => t.kind === 'audio').length + 1;
  tracks.push({ id: nextTrackId(tracks, 'audio'), kind: 'audio', name: `音轨${n}`, items: [] });
  mirrorAfterAudioEdit();
  pendingLabel.value = '新增音频轨';
  dirty.value = true;
  await save();
  note('已新增音频轨：在素材右键菜单里选择「放到该音轨」');
}

async function removeTrack(id: string) {
  const p = project.value;
  if (!p?.tracks) return;
  const idx = p.tracks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tr = p.tracks[idx];
  if (isMulticamAngleTrack(tr)) return;
  if (tr.kind === 'video' && mainVideoTrack.value?.id === id) {
    note('主轨固定在第一位（合成底片），不能删除');
    return;
  }
  if (tr.items.length && !window.confirm(`删除轨道「${tr.name || tr.id}」及其中的 ${tr.items.length} 个片段？`)) return;
  p.tracks.splice(idx, 1);
  if (tr.kind === 'video') mirrorAfterVideoEdit();
  else mirrorAfterAudioEdit();
  selectedTrackId.value = '';
  selectedTrackClipId.value = '';
  pendingLabel.value = '删除轨道';
  dirty.value = true;
  await save();
  note(`已删除轨道 ${tr.name || tr.id}`);
}

async function toggleTrack(key: 'hidden' | 'muted' | 'locked', id: string) {
  const tr = project.value?.tracks?.find((t) => t.id === id);
  if (!tr) return;
  (tr as unknown as Record<string, boolean>)[key] = !(tr as unknown as Record<string, boolean>)[key];
  pendingLabel.value = key === 'locked' ? '锁定/解锁轨道' : key === 'muted' ? '静音/取消静音' : '显示/隐藏轨道';
  dirty.value = true;
  await save();
}

/** 轨道顺序 = 合成顺序：视频轨在前、音频轨在后；组内可调，主轨固定第 1。 */
async function reorderTracks(mutate: (video: UiTrack[], audio: UiTrack[]) => boolean) {
  const p = project.value;
  if (!p?.tracks) return;
  const video = p.tracks.filter((t) => t.kind === 'video');
  const audio = p.tracks.filter((t) => t.kind === 'audio');
  if (!mutate(video, audio)) return;
  p.tracks = [...video, ...audio];
  pendingLabel.value = '调整轨道顺序';
  dirty.value = true;
  await save();
}

async function moveTrack(kind: TrackKind, id: string, delta: number) {
  await reorderTracks((video, audio) => {
    const arr = kind === 'video' ? video : audio;
    const i = arr.findIndex((t) => t.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= arr.length) return false;
    if (kind === 'video' && (i === 0 || j === 0)) { note('主轨固定在第一位（合成底片）'); return false; }
    [arr[i], arr[j]] = [arr[j], arr[i]];
    return true;
  });
}

function onTrackDragStart(tr: UiTrack) {
  if (isMulticamAngleTrack(tr)) return;
  trackDragId.value = tr.id;
}
async function onTrackDrop(targetId: string) {
  const dragId = trackDragId.value;
  trackDragId.value = '';
  if (!dragId || dragId === targetId) return;
  const target = project.value?.tracks?.find((track) => track.id === targetId);
  if (target && isMulticamAngleTrack(target)) return;
  await reorderTracks((video, audio) => {
    const src = video.some((t) => t.id === dragId) ? video : audio;
    const from = src.findIndex((t) => t.id === dragId);
    const to = src.findIndex((t) => t.id === targetId);
    if (from < 0 || to < 0) return false;
    if (src === video && (from === 0 || to === 0)) { note('主轨固定在第一位（合成底片）'); return false; }
    const [moved] = src.splice(from, 1);
    src.splice(to, 0, moved);
    return true;
  });
}

function selectTrackClip(row: UiTrack, id: string, ev?: MouseEvent) {
  selectedTrackId.value = row.id;
  selectedTrackClipId.value = id;
  selectedCompoundId.value = '';
  if (isMainVideo(row)) {
    const ordered = rowClips(row).map((it) => it.id);
    if (ev?.shiftKey && selectedClipId.value && ordered.includes(selectedClipId.value)) {
      const a = ordered.indexOf(selectedClipId.value);
      const b = ordered.indexOf(id);
      selectedClipIds.value = ordered.slice(Math.min(a, b), Math.max(a, b) + 1);
    } else if (ev?.ctrlKey || ev?.metaKey) {
      selectedClipIds.value = selectedClipIds.value.includes(id)
        ? selectedClipIds.value.filter((x) => x !== id)
        : [...selectedClipIds.value, id];
    } else {
      selectedClipIds.value = [id];
    }
    const primary = selectedClipIds.value.includes(id)
      ? id
      : (selectedClipIds.value[selectedClipIds.value.length - 1] || '');
    if (primary) selectClip(primary, true);
    else {
      selectedClipId.value = '';
      selectedTextId.value = '';
      rightTab.value = 'inspector';
    }
  }
  else {
    selectedClipId.value = id;
    selectedClipIds.value = [id];
    selectedTextId.value = '';
    selectedAudioId.value = '';
    selectedStickerId.value = '';
    selectedEffectId.value = '';
    rightTab.value = 'inspector';
  }
}

function selectCompoundTrackClip(row: UiTrack, id: string) {
  selectedTrackId.value = row.id;
  selectedTrackClipId.value = id;
  selectedCompoundId.value = id;
  selectedClipId.value = '';
  selectedClipIds.value = [];
  selectedTextId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
}

function compoundClipCount(item: UiCompoundItem): number {
  let count = 0;
  for (const track of item.project.tracks || []) {
    for (const child of track.items || []) {
      if (child.type === 'clip' || child.type === 'compound') count++;
    }
  }
  return count;
}

function nextCompoundId(): string {
  const used = new Set<string>();
  const visit = (p: ClipProject | null) => {
    for (const track of p?.tracks || []) {
      for (const item of track.items) {
        if (item.type !== 'compound') continue;
        used.add(item.id);
        visit(item.project as ClipProject);
      }
    }
  };
  visit(rootProject.value);
  let n = 1;
  while (used.has(`cmp${n}`)) n++;
  return `cmp${n}`;
}

const canPackSelectedClips = computed(() => {
  const main = mainVideoTrack.value;
  if (!main || selectedClipIds.value.length < 1) return false;
  const ids = new Set(selectedClipIds.value);
  return rowClips(main).some((it) => ids.has(it.id));
});

const selectedCompound = computed<ResolvedCompoundItem | null>(() => {
  if (!selectedCompoundId.value) return null;
  for (const row of videoTrackRows.value) {
    const hit = rowVideoItems(row).find((it) => isCompoundItem(it) && it.id === selectedCompoundId.value);
    if (hit && isCompoundItem(hit)) return hit;
  }
  return null;
});

function compoundItemForEdit(): UiCompoundItem | null {
  if (!selectedCompoundId.value) return null;
  for (const row of videoTrackRows.value) {
    const item = row.items.find((entry) => isCompoundItem(entry) && entry.id === selectedCompoundId.value);
    if (item && isCompoundItem(item)) return item;
  }
  return null;
}

function ensureCompoundItem(): UiCompoundItem | null {
  const item = compoundItemForEdit();
  if (!item) return null;
  if (!item.transform) item.transform = {};
  if (!item.audio) item.audio = {};
  return item;
}

const compoundX = computed<number>({
  get: () => Number(selectedCompound.value?.transform?.x ?? 0),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.transform!.x = Math.max(-4000, Math.min(4000, Number(value) || 0));
  },
});
const compoundY = computed<number>({
  get: () => Number(selectedCompound.value?.transform?.y ?? 0),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.transform!.y = Math.max(-4000, Math.min(4000, Number(value) || 0));
  },
});
const compoundScale = computed<number>({
  get: () => Number(selectedCompound.value?.transform?.scale ?? 1),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.transform!.scale = Math.max(0.05, Math.min(4, Number(value) || 1));
  },
});
const compoundRotation = computed<number>({
  get: () => Number(selectedCompound.value?.transform?.rotation ?? 0),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.transform!.rotation = Math.max(-180, Math.min(180, Number(value) || 0));
  },
});
const compoundOpacity = computed<number>({
  get: () => Number(selectedCompound.value?.transform?.opacity ?? 1),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.transform!.opacity = Math.max(0, Math.min(1, Number(value)));
  },
});
const compoundVolume = computed<number>({
  get: () => Number(selectedCompound.value?.audio?.volume ?? 1),
  set: (value) => {
    const item = ensureCompoundItem();
    if (item) item.audio!.volume = Math.max(0, Math.min(2, Number(value)));
  },
});
const compoundMuted = computed<boolean>({
  get: () => selectedCompound.value?.audio?.muted === true,
  set: (value) => {
    const item = ensureCompoundItem();
    if (!item) return;
    if (value) item.audio!.muted = true;
    else delete item.audio!.muted;
  },
});

async function enterSelectedCompound() {
  const item = selectedCompound.value;
  if (!item) return;
  const row = videoTrackRows.value.find((track) => track.items.some((entry) => entry.id === item.id && isCompoundItem(entry)));
  if (!row) return;
  await enterCompound(row, item);
}

async function applyCompoundSettings() {
  if (!selectedCompound.value) return;
  pendingLabel.value = '修改复合片段参数';
  dirty.value = true;
  await save();
  scheduleFrameFetch(80);
  note('复合片段参数已保存');
}

async function finishPackedCompound(
  result: ReturnType<typeof packMainTrackRange>,
  trackId: string,
  label: string,
  message: string,
) {
  const p = project.value;
  if (!p) return;
  Object.assign(p, result.project);
  selectedClipId.value = '';
  selectedClipIds.value = [];
  selectedCompoundId.value = result.compound.id;
  selectedTrackId.value = trackId;
  selectedTrackClipId.value = result.compound.id;
  playhead.value = round3(result.compound.start + Math.min(0.05, result.compound.duration / 2));
  pendingLabel.value = label;
  dirty.value = true;
  await save();
  scheduleFrameFetch(80);
  note(message);
}

function selectedPackRange(): { start: number; end: number } | null {
  const main = mainVideoTrack.value;
  if (!main) return null;
  const ids = new Set(selectedClipIds.value);
  const selected = rowClips(main).filter((item) => ids.has(item.id));
  if (!selected.length) return null;
  return {
    start: Math.min(...selected.map((item) => item.start)),
    end: Math.max(...selected.map((item) => item.start + item.duration)),
  };
}

function setPackRangeFromSelection() {
  const range = selectedPackRange();
  if (!range) return;
  packRangeStart.value = round3(range.start);
  packRangeEnd.value = round3(range.end);
}

function setPackRangeFromPlayhead() {
  const max = mainTrackRangeEnd.value;
  const start = Math.max(0, Math.min(playhead.value, Math.max(0, max - 0.1)));
  const end = Math.min(max, start + 5);
  packRangeStart.value = round3(start);
  packRangeEnd.value = round3(Math.max(start + 0.1, end));
}

function openPackRangeDialog() {
  const main = mainVideoTrack.value;
  if (!main || !mainTrackRangeEnd.value) {
    note('主轨还没有可打包的内容');
    return;
  }
  const selected = selectedPackRange();
  if (selected) {
    packRangeStart.value = round3(selected.start);
    packRangeEnd.value = round3(selected.end);
  } else {
    setPackRangeFromPlayhead();
  }
  packRangeDialog.value = true;
}

async function applyPackRange() {
  const p = project.value;
  const main = mainVideoTrack.value;
  if (!p || !main) return;
  if (packRangeError.value) {
    note(packRangeError.value);
    return;
  }
  try {
    const result = packMainTrackRange(p as never, {
      trackId: main.id,
      start: round3(Number(packRangeStart.value)),
      end: round3(Number(packRangeEnd.value)),
      compoundId: nextCompoundId(),
    });
    packRangeDialog.value = false;
    await finishPackedCompound(result, main.id, '按区间打包复合片段', '已按时间区间打包为复合片段');
  } catch (e) {
    note(e instanceof Error ? e.message : String(e));
  }
}

async function packSelectedAsCompound() {
  const p = project.value;
  const main = mainVideoTrack.value;
  if (!p || !main) return;
  try {
    const result = packMainTrackRange(p as never, {
      trackId: main.id,
      clipIds: [...selectedClipIds.value],
      compoundId: nextCompoundId(),
    });
    await finishPackedCompound(result, main.id, '打包为复合片段', '已打包为复合片段：双击进入内部编辑');
  } catch (e) {
    note(e instanceof Error ? e.message : String(e));
  }
}

async function unpackSelectedCompound() {
  const p = project.value;
  const id = selectedCompoundId.value;
  if (!p || !id) return;
  try {
    const result = unpackCompound(p as never, id);
    Object.assign(p, result.project);
    selectedCompoundId.value = '';
    selectedTrackClipId.value = '';
    selectedClipIds.value = result.restoredMainItemIds;
    selectedClipId.value = result.restoredMainItemIds[0] || '';
    pendingLabel.value = '解包复合片段';
    dirty.value = true;
    await save();
    note('已解包为普通片段');
  } catch (e) {
    note(e instanceof Error ? e.message : String(e));
  }
}
const selectedExtraClip = computed<ResolvedClipItem | null>(() => {
  if (!selectedTrackClipId.value) return null;
  for (const row of videoTrackRows.value) {
    if (isMainVideo(row)) continue;
    const it = row.items.find((x) => x.type === 'clip' && x.id === selectedTrackClipId.value);
    if (it) return { ...(it as UiClipItem), start: it.start ?? 0, duration: it.duration ?? segSeconds((it as UiClipItem).segment) };
  }
  return null;
});

/** 右键音频片段：转回 v2 视图对象交给既有菜单（extra 音轨的项可能不在 audios 里）。 */
function onAudioMenuById(e: MouseEvent, id: string) {
  const a = audios.value.find((x) => x.id === id);
  if (a) { onAudioMenu(e, a); return; }
  selectAudio(id);
  openCtxMenu(e, `音频 ${baseName(id)}`, [
    { label: '删除该音频', icon: 'Delete', danger: true, action: () => {
      for (const tr of project.value?.tracks || []) {
        if (tr.kind !== 'audio') continue;
        if (tr.items.some((x) => x.id === id)) { void removeTrackItem(tr, id); return; }
      }
    } },
  ], `audio-extra-${id}`);
}

/** 把片段从一条轨移到另一条（同类轨道）；目标轨放不下就拒绝。 */
async function moveItemToTrack(row: UiTrack, id: string, targetId: string): Promise<boolean> {
  const p = project.value;
  const target = p?.tracks?.find((t) => t.id === targetId);
  if (!p || !target || target.id === row.id || target.kind !== row.kind || target.locked) return false;
  const items = rowItems(row);
  const cur = items.find((i) => i.id === id);
  if (!cur) return false;
  const start = clampWithinGaps(rowItems(target), id, cur.start, cur.duration);
  if (start == null) { note('目标轨没有足够空档：先在其他片段之间腾出位置'); return false; }
  row.items = row.items.filter((i) => i.id !== id);
  const movedItem: UiTrackItem = row.kind === 'video'
    ? { ...(cur as ResolvedClipItem), type: 'clip', start, duration: cur.duration }
    : { ...(cur as ResolvedAudioItem), type: 'audio', start, duration: cur.duration };
  target.items.push(movedItem);
  if (row.kind === 'video') {
    if (isMainVideo(row)) reflowMain(row);
    mirrorAfterVideoEdit();
  } else {
    mirrorAfterAudioEdit();
  }
  selectedTrackId.value = target.id;
  return true;
}

async function moveItemToMain(row: UiTrack, id: string) {
  const main = mainVideoTrack.value;
  if (!main || row.id === main.id) return;
  if (row.kind !== 'video') return;
  const ok = await moveItemToTrack(row, id, main.id);
  if (ok) { pendingLabel.value = '片段移到主轨'; void save(); }
}

async function removeTrackItem(row: UiTrack, id: string) {
  row.items = row.items.filter((i) => i.id !== id);
  if (row.kind === 'video') {
    if (isMainVideo(row)) reflowMain(row);
    mirrorAfterVideoEdit();
  } else {
    mirrorAfterAudioEdit();
  }
  selectedTrackClipId.value = '';
  pendingLabel.value = '删除轨道片段';
  dirty.value = true;
  await save();
}

function onTrackClipMenu(e: MouseEvent, row: UiTrack, item: ResolvedClipItem) {
  if (!(isMainVideo(row) && selectedClipIds.value.includes(item.id))) selectTrackClip(row, item.id);
  const items: CtxItem[] = [
    ...(isMainVideo(row) && selectedClipIds.value.length
      ? [{ label: '打包为复合片段', icon: 'Files', action: () => packSelectedAsCompound() } as CtxItem]
      : []),
    ...(isMainVideo(row)
      ? [{ label: '按时间区间打包…', icon: 'Timer', action: () => openPackRangeDialog() } as CtxItem]
      : []),
    ...(row.kind === 'video' && !isMainVideo(row)
      ? [{ label: '移到主轨末尾', icon: 'VideoCamera', action: () => moveItemToMain(row, item.id) } as CtxItem]
      : []),
    { label: '删除该片段', icon: 'Delete', danger: true, action: () => removeTrackItem(row, item.id) },
  ];
  openCtxMenu(e, `${row.name || row.id} · ${item.segment?.label || baseName(item.segment?.file || '')}`, items, `trackclip-${item.id}`);
}

function onCompoundMenu(e: MouseEvent, row: UiTrack, item: ResolvedCompoundItem) {
  selectCompoundTrackClip(row, item.id);
  openCtxMenu(e, `复合片段 ${item.id}`, [
    { label: '进入复合片段编辑', icon: 'EditPen', action: () => enterCompound(row, item) },
    { label: '解包复合片段', icon: 'Files', action: () => unpackSelectedCompound() },
    { label: '删除该片段', icon: 'Delete', danger: true, action: () => removeTrackItem(row, item.id) },
  ], `compound-${item.id}`);
}


/** 音频字段滑杆（缺省值不写字段；淡入淡出不超过本段时长，与后端 normalizeAudio 同口径）。 */
function setAudioField(key: 'volume' | 'fadeIn' | 'fadeOut', v: number, def: number, lo: number, hi: number) {
  const a = selectedAudio.value;
  if (!a) return;
  const dur = Math.max(0.05, a.end - a.start);
  const cap = key === 'volume' ? hi : Math.min(hi, dur);
  const n = Math.max(lo, Math.min(cap, Number(v) || 0));
  if (Math.abs(n - def) < 0.001) delete a[key];
  else a[key] = Number(n.toFixed(3));
}
const audioVolume = computed<number>({ get: () => selectedAudio.value?.volume ?? 1, set: (v) => setAudioField('volume', v, 1, 0, 2) });
const audioFadeIn = computed<number>({ get: () => selectedAudio.value?.fadeIn ?? 0, set: (v) => setAudioField('fadeIn', v, 0, 0, 10) });
const audioFadeOut = computed<number>({ get: () => selectedAudio.value?.fadeOut ?? 0, set: (v) => setAudioField('fadeOut', v, 0, 0, 10) });
const overlays = computed(() => project.value?.overlays || []);
const selectedOverlay = computed(() => overlays.value.find((o) => o.id === selectedOverlayId.value) || null);
/**
 * 画中画混合模式（下拉的值直接落 overlays[].blend → 落盘进 layers[].transform.blend）。
 * ★ normal 是默认语义，不写字段：工程文件保持干净，老工程比对不出现噪音。
 */
const overlayBlend = computed<string>({
  get: () => selectedOverlay.value?.blend || 'normal',
  set: (v: string) => {
    const o = selectedOverlay.value;
    if (!o) return;
    if (v === 'normal') delete o.blend;
    else o.blend = v;
  },
});
const overlayBlendDesc = computed(() => BLEND_MODES.find((b) => b.id === overlayBlend.value)?.desc || '');

/** 画中画静态变换（P0-2）。旋转/透明等于默认值时删字段，工程文件保持干净。 */
function overlayAnchorFraction(): { x: number; y: number } {
  const hit = OVERLAY_POSITIONS.find((p) => p.id === (selectedOverlay.value?.pos || 'bottomright'));
  return { x: hit?.fx ?? 0.25, y: hit?.fy ?? 0.25 };
}
function setOverlayOffset(axis: 'x' | 'y', v: number) {
  const o = selectedOverlay.value;
  if (!o) return;
  // ★ 两轴必须同时进入"绝对偏移"模式：只设一轴会让另一轴跳回居中（视觉上突然平移）
  const base = overlayAnchorFraction();
  if (o.x == null) o.x = base.x;
  if (o.y == null) o.y = base.y;
  const n = Math.max(-0.5, Math.min(0.5, Number(v) || 0));
  o[axis] = Number(n.toFixed(4));
}
const overlayX = computed<number>({ get: () => selectedOverlay.value?.x ?? overlayAnchorFraction().x, set: (v) => setOverlayOffset('x', v) });
const overlayY = computed<number>({ get: () => selectedOverlay.value?.y ?? overlayAnchorFraction().y, set: (v) => setOverlayOffset('y', v) });
const overlayRotation = computed<number>({
  get: () => selectedOverlay.value?.rotation ?? 0,
  set: (v) => {
    const o = selectedOverlay.value;
    if (!o) return;
    const n = Math.max(-180, Math.min(180, Number(v) || 0));
    if (Math.abs(n) < 0.5) delete o.rotation;
    else o.rotation = Number(n.toFixed(1));
  },
});
const overlayOpacity = computed<number>({
  get: () => selectedOverlay.value?.opacity ?? 1,
  set: (v) => {
    const o = selectedOverlay.value;
    if (!o) return;
    const n = Math.max(0, Math.min(1, Number(v)));
    if (!(n < 0.999)) delete o.opacity;
    else o.opacity = Number(n.toFixed(3));
  },
});
const monitorHint = computed(() => {
  if (monitorMode.value === 'proxy') {
    return clipCount.value ? '点「代理」连播各段预览（改一段只重渲一段）' : '加入素材后可代理预览';
  }
  return clipCount.value ? '点「预览档」渲染后可在此播放成片' : '加入素材并让剪辑师渲染后，这里显示成片';
});

const BASE_PX_PER_SEC = 34;
const pxPerSec = computed(() => BASE_PX_PER_SEC * zoom.value);

/** 段估算时长（真实时长以渲染时探测为准；未裁剪未知长度的按 5s 占位）。 */
/**
 * 段时长（秒）。
 *
 * ★★★ 修复（2026-10-07 用户报「10s 的素材只当 3s」）：此前 `trimEnd` 缺省时**硬编码 +5s**，
 *   于是没裁剪的段一律被当成 5 秒 —— 时间轴宽度、总时长、字幕换算全错，
 *   而素材真实时长其实**可以拿到**（服务端 ffprobe，见 mediaMeta / loadMediaMeta）。
 *   现在的口径：优先用真实时长；真的探不到（素材被移走）才用 0 并标记"未知"，
 *   不再用一个假的固定值让用户以为算对了。
 */
function segSeconds(c: ClipSegment): number {
  const raw = mediaMeta.value[c.file]?.duration ?? 0;
  const ts = c.trimStart ?? 0;
  // 没裁剪时用真实全长；探不到真实时长时退化为"已裁剪部分"（0 若也没裁）
  const te = c.trimEnd ?? (raw > 0 ? raw : ts);
  return c.kenburns?.duration ?? Math.max(0, te - ts) / (c.speed ?? 1);
}
const estTotal = computed(() => {
  let max = clips.value.reduce((a, c) => a + segSeconds(c), 0);
  for (const t of [...videoTrackRows.value, ...audioTrackRows.value]) {
    for (const it of t.items) {
      const start = it.start ?? 0;
      const dur = typeof it.duration === 'number' ? it.duration : 0;
      max = Math.max(max, start + dur);
    }
  }
  return Math.max(1, max);
});
/**
 * 工程时长标签。
 *
 * ★★ 必须用 estTotal（时间轴各段真实时长之和），**不能用 videoDur**（2026-10-07 实际踩到）：
 *   videoDur 是 <video> 预览播放器的时长 —— 那播放的是**上一次渲染的成片**（可能是旧版本），
 *   而顶部标签表达的是「当前工程有多长」。两者是不同的东西：
 *   改了时间轴还没重新渲染时，用 videoDur 会显示旧成片的长度，让人以为改动没生效。
 */
const totalDurationLabel = computed(() => {
  // 有探不到时长的素材时明确标注，避免用户把估算值当成准确值
  return unknownDuration.value ? `${estTotal.value.toFixed(1)}s（含未知时长素材）` : `${estTotal.value.toFixed(1)}s`;
});
const canvasWidth = computed(() => Math.max(320, estTotal.value * pxPerSec.value + 80));

/** 刻度：按缩放选步长，保证标签不重叠。 */
const ticks = computed(() => {
  const target = 70 / pxPerSec.value; // 每 ~70px 一个刻度
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120];
  const stepSec = steps.find((s) => s >= target) || 300;
  const out: Array<{ sec: number; x: number; label: string }> = [];
  for (let s = 0; s <= estTotal.value + stepSec; s += stepSec) {
    out.push({ sec: s, x: s * pxPerSec.value, label: fmtTime(s) });
  }
  return out;
});

function segLeft(i: number): number {
  let x = 0;
  for (let k = 0; k < i; k++) x += segSeconds(clips.value[k]);
  return x * pxPerSec.value;
}
function segWidth(c: ClipSegment): number {
  return Math.max(30, segSeconds(c) * pxPerSec.value);
}
/**
 * 画面按输出规格的比例展示（竖屏 9:16 / 横屏 16:9），在深色舞台里居中。
 * ★ 只约束**画面**、不约束舞台：舞台铺满剩余宽度，画面在其中按比例居中留黑
 *   —— 把比例套在舞台上的话，竖屏工程会让舞台宽度塌成 146px（上一版踩到）。
 */
const stageStyle = computed(() => {
  const [w, h] = outSize.value.split('x').map(Number);
  return { aspectRatio: `${w && h ? w / h : 9 / 16}` };
});

// ===== 矢量图层实时合成（P1-10 / C-1）=====
//
// ★ 底图是 <img>（live 帧）/ <video>（proxy 代理），二者在舞台里按比例居中，四周留黑边。
//   矢量层必须贴着**画面框**而不是舞台（否则竖屏工程的字幕/贴纸整体偏移）。
//   这里不做 CSS 布局猜测，直接量底图的实际渲染框 —— 比例/黑边怎么变都对得上。
const stageEl = ref<HTMLElement | null>(null);
const liveImgEl = ref<HTMLImageElement | null>(null);
const vecBox = reactive({ left: 0, top: 0, width: 0, height: 0, ready: false, mode: '' as 'live' | 'proxy' | 'clip' | '' });
/** 舞台尺寸变化（窗口缩放/面板折叠）→ 重新量画面框 */
let stageRO: ResizeObserver | null = null;

function measureStageBox() {
  const stage = stageEl.value;
  const media = monitorMode.value === 'live'
    ? liveImgEl.value
    : monitorMode.value === 'proxy' ? proxyVideoEl.value : null;
  if (!stage || !media) { vecBox.ready = false; return; }
  const s = stage.getBoundingClientRect();
  const m = media.getBoundingClientRect();
  if (!(m.width > 0) || !(m.height > 0)) { vecBox.ready = false; return; }
  vecBox.left = m.left - s.left;
  vecBox.top = m.top - s.top;
  vecBox.width = m.width;
  vecBox.height = m.height;
  vecBox.mode = monitorMode.value;
  vecBox.ready = true;
}

const vectorLayerVisible = computed(() => {
  if (monitorMode.value === 'clip' || !vecBox.ready) return false;
  // 刚切模式时框还是上一个模式的 → 先不显示（否则会闪一下错位）
  if (vecBox.mode !== monitorMode.value) return false;
  if (monitorMode.value === 'live') return !!liveFrameUrl.value && !frameLoading.value;
  return !!proxyClipUrl.value;
});

const vectorFrameStyle = computed(() => ({
  left: `${vecBox.left}px`,
  top: `${vecBox.top}px`,
  width: `${vecBox.width}px`,
  height: `${vecBox.height}px`,
}));

/**
 * 图层素材（贴纸/画中画）→ 浏览器可播 URL。
 * ★ 不走 /conversations/:id/file-stream：那是「已登记交付物」通道，导入素材是**引用式**
 *   （绝对路径可能在会话目录之外）。layer-media 只放行**当前工程真实引用**的路径，
 *   由服务端读工程做白名单，前端不参与路径判定。
 */
function layerMediaUrl(file: string): string {
  const p = String(file || '').trim();
  if (!p || !convId.value) return '';
  const qs = mediaAuthQuery();
  return `${API_BASE}/plugin/clip-mode/layer-media?conversationId=${encodeURIComponent(convId.value)}&path=${encodeURIComponent(p)}${qs}`;
}

function onVectorSelect(kind: 'text' | 'sticker' | 'overlay', id: string) {
  if (kind === 'text') selectText(id);
  else if (kind === 'sticker') selectSticker(id);
  else selectOverlay(id);
}

/**
 * 拖动落点 → 工程（松手才落盘）。
 * ★ 组件给的是**目标中心偏移**（-0.5~0.5），不是"加了多少"：
 *   图层有关键帧时渲染侧关键帧优先，只改静态 x/y 会"松手弹回"——这里按差值整体平移关键帧，
 *   动画形状保留、落点精确。
 */
async function onVectorCommit(
  kind: 'text' | 'sticker' | 'overlay',
  id: string,
  x: number,
  y: number,
) {
  const p = project.value;
  if (!p) return;
  const targetX = clampOffset(x);
  const targetY = clampOffset(y);
  let start = 0;
  let end = 0;
  let tf: { x?: number; y?: number; scale?: number; rotation?: number; opacity?: number } | undefined;
  let kfs: Array<{ t: number; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; ease?: string }> | undefined;
  let apply: (shifted: ReturnType<typeof shiftLayerPosition>) => void;

  if (kind === 'text') {
    const t = p.texts.find((v) => v.id === id);
    if (!t) return;
    start = t.start; end = t.end; tf = t.transform; kfs = t.keyframes;
    apply = (shifted) => {
      const next = { ...shifted.tf };
      if (Math.abs(Number(next.x ?? 0)) < 1e-4) delete next.x;
      if (Math.abs(Number(next.y ?? 0)) < 1e-4) delete next.y;
      if (Object.keys(next).length) t.transform = next; else delete t.transform;
      if (shifted.kfs) t.keyframes = shifted.kfs;
      if (selectedTextId.value === id) {
        textPatch.tfOn = true;
        textPatch.tfX = targetX;
        textPatch.tfY = targetY;
      }
    };
  } else if (kind === 'sticker') {
    const s = p.stickers?.find((v) => v.id === id);
    if (!s) return;
    start = s.start; end = s.end; tf = s; kfs = s.keyframes;
    apply = (shifted) => {
      if (Math.abs(Number(shifted.tf.x ?? 0)) < 1e-4) delete s.x; else s.x = round4(Number(shifted.tf.x));
      if (Math.abs(Number(shifted.tf.y ?? 0)) < 1e-4) delete s.y; else s.y = round4(Number(shifted.tf.y));
      if (shifted.kfs) s.keyframes = shifted.kfs;
    };
  } else {
    const o = p.overlays?.find((v) => v.id === id);
    if (!o) return;
    start = o.start; end = o.end; tf = o; kfs = o.keyframes;
    apply = (shifted) => {
      if (Math.abs(Number(shifted.tf.x ?? 0)) < 1e-4) delete o.x; else o.x = round4(Number(shifted.tf.x));
      if (Math.abs(Number(shifted.tf.y ?? 0)) < 1e-4) delete o.y; else o.y = round4(Number(shifted.tf.y));
      if (shifted.kfs) o.keyframes = shifted.kfs;
    };
  }

  const eff = sampleLayerTf(tf, kfs, localLayerT(playhead.value, start, end)).eff;
  const dx = targetX - (eff.x ?? 0);
  const dy = targetY - (eff.y ?? 0);
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return;

  pendingLabel.value = kind === 'text' ? '拖动字幕' : kind === 'sticker' ? '拖动贴纸' : '拖动画中画';
  apply(shiftLayerPosition(tf, kfs, dx, dy));
  dirty.value = true;
  await save();
  // live 模式的画中画已烤进底图 → 位置变了要重取一帧；文字/贴纸是前端画的，不用等 ffmpeg
  if (kind === 'overlay' && monitorMode.value === 'live') scheduleFrameFetch(120);
  void nextTick(() => measureStageBox());
  note('位置已保存');
}

/**
 * 代理播放时钟：<video> 的 timeupdate 只有 ~4Hz，字幕/贴纸关键帧会一顿一顿。
 * ★ 用 rAF 按 video.currentTime 推进播放头（60Hz），矢量层随播放头采样 → 肉眼无跳变。
 * ★ 只写 playhead，不触发取帧（scheduleFrameFetch 在非 live 模式直接返回）。
 */
let proxyClock: number | null = null;
function startProxyClock() {
  if (proxyClock != null) return;
  const tick = () => {
    const v = proxyVideoEl.value;
    if (!v || !proxyAdvancing) { proxyClock = null; return; }
    const t = proxySegStart.value + (v.currentTime || 0);
    if (Number.isFinite(t)) playhead.value = Math.max(0, Math.min(estTotal.value, t));
    syncProxyOverlayVideos();
    proxyClock = requestAnimationFrame(tick);
  };
  proxyClock = requestAnimationFrame(tick);
}
function stopProxyClock() {
  if (proxyClock != null) { cancelAnimationFrame(proxyClock); proxyClock = null; }
}


const selectedClip = computed(() => clips.value.find((c) => c.id === selectedClipId.value) || null);
/** 选中的是图片素材（含定格帧）→ 属性面板显示"运镜 + 时长"而不是变速 */
const selectedIsImage = computed(() => {
  const c = selectedClip.value;
  return !!c && (!!c.kenburns || /\.(png|jpe?g|webp|gif|bmp)$/i.test(c.file));
});
/** 当前特效的可调参数声明（来自效果注册表，UI 不另写第二份清单） */
const fxParamDefs = computed(() => fxParamsOf(clipPatch.fx || ''));

// 换特效时重建参数表：同 id 的既有值保留，新特效的键回落到默认
watch(
  () => clipPatch.fx,
  (id) => {
    const next: Record<string, number> = {};
    for (const d of fxParamsOf(id || '')) {
      const prev = clipPatch.fxParams?.[d.key];
      next[d.key] = typeof prev === 'number' && Number.isFinite(prev) ? prev : d.default;
    }
    clipPatch.fxParams = next;
  },
);
const selectedClipIndex = computed(() => clips.value.findIndex((c) => c.id === selectedClipId.value));
const selectedText = computed(() => texts.value.find((t) => t.id === selectedTextId.value) || null);
const selectedTextIndex = computed(() => texts.value.findIndex((t) => t.id === selectedTextId.value));
const hasInspectorSelection = computed(() => !!(
  selectedClip.value || selectedText.value || selectedAudio.value || selectedSticker.value
  || selectedEffect.value || selectedExtraClip.value || selectedCompound.value
));
watch(hasInspectorSelection, (has) => {
  if (has) rightPanelCollapsed.value = false;
});

const filteredFiles = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  const list = files.value.filter((f) => /\.(mp4|webm|mov|m4v|mkv|avi|png|jpe?g|webp|gif|mp3|m4a|wav|aac|flac)$/i.test(f.path || f.name));
  return k ? list.filter((f) => (f.name || '').toLowerCase().includes(k)) : list;
});

function baseName(p: string): string { return String(p || '').split(/[\\/]/).pop() || ''; }
function isVideo(f: ConvFile): boolean { return /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(f.path || f.name); }
function isImage(f: ConvFile): boolean { return /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.path || f.name); }
function animationLabel(id: string): string {
  // 从效果库取中文名（与后端字幕预设同一份清单）
  return TEXT_ANIMATIONS.find((a) => a.id === id)?.label || id;
}
function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${r.toFixed(1)}s`;
}
function zoomBy(f: number) { zoom.value = Math.min(6, Math.max(0.25, zoom.value * f)); }

/**
 * 预览播放地址。
 * ★ 媒体元素带不了请求头：授权码 `license=`、JWT `token=`、管理员视角 `viewAs=`
 *   全部走 query（统一由 mediaAuthQuery 拼）。漏 token 在 multi 模式下就是 401 → 黑屏。
 */
function streamUrl(name: string): string {
  if (!convId.value || !name) return '';
  const qs = mediaAuthQuery();
  return `${API_BASE}/conversations/${encodeURIComponent(convId.value)}/file-stream?name=${encodeURIComponent(name)}${qs}`;
}

// ===== 工程读写 =====
function findCompoundById(projectValue: ClipProject | null, id: string): UiCompoundItem | null {
  for (const track of projectValue?.tracks || []) {
    for (const item of track.items) {
      if (item.type === 'compound' && item.id === id) return item;
    }
  }
  return null;
}

function editingProjectAt(path: Array<{ id: string }>): ClipProject | null {
  let cur = rootProject.value;
  for (const entry of path) {
    const compound = findCompoundById(cur, entry.id);
    if (!compound) return null;
    cur = compound.project as ClipProject;
  }
  return cur;
}

/** 把当前（可能是内部）工程对象重新挂回根工程。 */
function commitCurrentProjectReference(): void {
  if (!project.value) return;
  if (!compoundStack.value.length) {
    rootProject.value = project.value;
    return;
  }
  const parent = editingProjectAt(compoundStack.value.slice(0, -1));
  const leaf = compoundStack.value[compoundStack.value.length - 1];
  const compound = findCompoundById(parent, leaf.id);
  if (compound) compound.project = project.value as never;
}

function syncEditingReference(): void {
  project.value = compoundStack.value.length ? editingProjectAt(compoundStack.value) : rootProject.value;
}

async function enterCompound(row: UiTrack, item: ResolvedCompoundItem) {
  if (dirty.value) await save();
  if (!compoundStack.value.length) rootProject.value = project.value;
  compoundStack.value.push({ id: item.id, name: `复合 ${compoundStack.value.length + 1}` });
  project.value = item.project as ClipProject;
  selectedClipId.value = '';
  selectedClipIds.value = [];
  selectedCompoundId.value = '';
  selectedTextId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  playhead.value = 0;
  resetHistory();
  await loadMediaMeta();
  scheduleFrameFetch(80);
  note(`已进入复合片段内部（深度 ${compoundStack.value.length + 1}/${3}）`);
}

async function exitCompoundTo(index: number) {
  if (dirty.value) await save();
  commitCurrentProjectReference();
  const next = compoundStack.value.slice(0, index + 1);
  compoundStack.value = next;
  syncEditingReference();
  selectedClipId.value = '';
  selectedClipIds.value = [];
  selectedCompoundId.value = '';
  selectedTrackClipId.value = '';
  playhead.value = 0;
  resetHistory();
  scheduleFrameFetch(80);
  note(next.length ? '已返回上一层复合片段' : '已返回项目时间线');
}

async function reload() {
  if (!convId.value) { project.value = null; rootProject.value = null; compoundStack.value = []; return; }
  const r = await api.get<{ exists: boolean; project: ClipProject | null }>(`/plugin/clip-mode/project?conversationId=${encodeURIComponent(convId.value)}`);
  if ('error' in r) { note(`读取工程失败：${r.error}`); return; }
  compoundStack.value = [];
  rootProject.value = r.data.project || null;
  project.value = rootProject.value;
  projectName.value = r.data.project?.name || '';
  outSize.value = r.data.project?.output?.size || '1080x1920';
  outFps.value = r.data.project?.output?.fps || 30;
  bgmVolume.value = r.data.project?.bgm?.volume ?? 0.25;
  bgmDuck.value = !!r.data.project?.bgm?.duck;
  dirty.value = false;
  if (!r.data.exists) note('当前会话还没有工程：让剪辑师开始剪辑，或把素材拖入时间轴');
  // ★ 工程读进来后立刻探真实时长（时间轴排布依赖它；不探就会用假值，见 segSeconds 注释）
  await loadMediaMeta();
  // ★ 历史基线对齐到刚读入的工程（否则首次编辑会把"载入前"当基线，撤销会跳到空工程）
  resetHistory();
  // 时长探到了才能定位取帧（否则 locateTimeline 算不出偏移）
  if (monitorMode.value === 'live' && clipCount.value) scheduleFrameFetch(200);
}

// ===== 撤销 / 重做 =====
/**
 * 历史栈。
 *
 * ★★★ 为什么必须做（2026-10-07 用户："实现一个剪辑软件最基础的功能"）：
 *   撤销是任何编辑器的**门槛功能** —— 没有它，用户不敢试任何效果（试错了要手动改回来）。
 *   此前完全没有（grep undo/redo/撤销 = 0 处）。
 *
 * ★★ 实现取舍：**不在 11 个改动点逐个手动入栈** —— 那必然漏（本项目已有多次"改了 A 漏了 B"），
 *   而是在**唯一的落盘入口 save()** 统一快照。
 *   save() 是所有编辑操作的必经之路（11 处 `dirty=true; await save()`），
 *   在它入栈 = 自动覆盖全部操作，且新增操作无需记得加代码。
 *
 * ★ 快照内容：只存**工程数据**（不含 UI 状态如选中项/播放头）——
 *   撤销应该还原"工程是什么样"，而不是"界面停在哪"。
 */
interface HistoryEntry { json: string; label: string }
const undoStack = ref<HistoryEntry[]>([]);
const redoStack = ref<HistoryEntry[]>([]);
const HISTORY_MAX = 50;
/** 正在应用撤销/重做时不再入栈（否则撤销动作本身会变成一条新历史，陷入循环） */
let applyingHistory = false;

function snapshotProject(): string {
  return JSON.stringify(project.value ?? null);
}

/** 入栈（在 save 之前调用，存入**改动前**的状态）。 */
function pushHistory(label: string, beforeJson: string) {
  if (applyingHistory) return;
  const top = undoStack.value[undoStack.value.length - 1];
  // 内容没变就不入栈（避免"点一下没改动"也占一条历史）
  if (top && top.json === beforeJson) return;
  undoStack.value.push({ json: beforeJson, label });
  if (undoStack.value.length > HISTORY_MAX) undoStack.value.shift();
  redoStack.value = [];   // 新操作使重做链失效（标准行为）
}

async function undo() {
  const entry = undoStack.value.pop();
  if (!entry) { note('没有可撤销的操作'); return; }
  const current = snapshotProject();
  redoStack.value.push({ json: current, label: entry.label });
  applyingHistory = true;
  try {
    project.value = JSON.parse(entry.json) as ClipProject | null;
    commitCurrentProjectReference();
    await persistProject();       // 只落盘，不再入栈
    lastCommitted = snapshotProject();   // ★ 基线同步，否则撤销后再编辑会存错快照
    refreshSelectionAfterHistory();
  } finally { applyingHistory = false; }
  note(`已撤销：${entry.label}`);
}

async function redo() {
  const entry = redoStack.value.pop();
  if (!entry) { note('没有可重做的操作'); return; }
  const current = snapshotProject();
  undoStack.value.push({ json: current, label: entry.label });
  applyingHistory = true;
  try {
    project.value = JSON.parse(entry.json) as ClipProject | null;
    commitCurrentProjectReference();
    await persistProject();
    lastCommitted = snapshotProject();   // ★ 同上
    refreshSelectionAfterHistory();
  } finally { applyingHistory = false; }
  note(`已重做：${entry.label}`);
}

/** 撤销/重做后：清掉已不存在的选中项（否则属性面板会指向幽灵片段） */
function refreshSelectionAfterHistory() {
  if (selectedClipId.value && !clips.value.some((c) => c.id === selectedClipId.value)) selectedClipId.value = '';
  selectedClipIds.value = selectedClipIds.value.filter((id) => clips.value.some((c) => c.id === id));
  if (selectedCompoundId.value && !selectedCompound.value) selectedCompoundId.value = '';
  if (selectedTextId.value && !texts.value.some((t) => t.id === selectedTextId.value)) selectedTextId.value = '';
  if (selectedAudioId.value && !audios.value.some((a) => a.id === selectedAudioId.value)) selectedAudioId.value = '';
  if (selectedStickerId.value && !stickers.value.some((s) => s.id === selectedStickerId.value)) selectedStickerId.value = '';
  if (selectedEffectId.value && !effects.value.some((e) => e.id === selectedEffectId.value)) selectedEffectId.value = '';
  if (selectedClipId.value) selectClip(selectedClipId.value);
  else if (selectedTextId.value) selectText(selectedTextId.value);
  else if (selectedAudioId.value) selectAudio(selectedAudioId.value);
  else if (selectedStickerId.value) selectSticker(selectedStickerId.value);
  else if (selectedEffectId.value) selectEffect(selectedEffectId.value);
  scheduleFrameFetch(200);
}

/** 真正落盘（不含历史逻辑）—— save 与 undo/redo 共用。 */
async function persistProject(): Promise<boolean> {
  if (!project.value) return false;
  if (!convId.value) return false;  // 草稿态不落盘（首次加素材时由 ensureConversation 建会话）
  commitCurrentProjectReference();
  const root = rootProject.value;
  if (!root) return false;
  root.name = projectName.value || root.name;
  // ★ 只覆盖规格两项，其余 output 字段（quality/encoder/interpolate）原样保留 ——
  //   否则每次保存都会把刚选的补帧方式/质量档/编码方式抹掉。
  root.output = { ...root.output, size: outSize.value, fps: outFps.value };
  root.updatedAt = Date.now();
  const r = await api.put('/plugin/clip-mode/project', { conversationId: convId.value, project: root });
  if ('error' in r) { note(`保存失败：${r.error}`); return false; }
  dirty.value = false;
  return true;
}

/** label 由调用方在 save 前临时设置（描述"这次改了什么"，撤销时可读）。 */
const pendingLabel = ref('编辑');

/**
 * 最后一次"已提交（或刚载入）"的工程快照。
 *
 * ★★★ 为什么必须有它（2026-10-07 实测踩到：撤销点了没反应）：
 *   第一版直接在 `save()` 里 `const before = snapshotProject()` —— 但 save 是**调用方改完
 *   工程之后**才调的（`project.value.clips.splice(...); await save()`），
 *   此时取到的 before 已经是**改动后**的状态 → 入栈的是"现状" → 撤销回现状 = 看似无效。
 *   ★ 正确做法：用一个"跟随工程变化的**上一状态**"来记录真正的改动前快照。
 *     在 save 成功时把 lastCommitted 更新为**当前**状态，于是它永远等于"上一次提交后的样子"。
 */
let lastCommitted = '';

/** 载入工程后调用：把基线对齐到刚读进来的状态（否则第一次编辑会存进一个空/旧基线）。 */
function resetHistory() {
  undoStack.value = [];
  redoStack.value = [];
  lastCommitted = snapshotProject();
}

async function save() {
  if (!project.value) return;
  // ★ 保存前把轨道与 v2 视图对齐：既有 op 改的是视图、S3 轨道编辑改的是轨道，
  //   两个方向都在这里收敛（规则与 server 的 buildProjectV3ForWrite 同构）。
  syncProjectModel(project.value as never, segSeconds);
  const after = snapshotProject();
  const ok = await persistProject();
  // ★ 落盘成功才入历史栈：保存失败说明改动没生效，不该给用户一条"可撤销"的假历史
  if (ok) {
    pushHistory(pendingLabel.value, lastCommitted);   // 入栈的是**改动前**的状态
    lastCommitted = after;                            // 基线推进到当前
  }
  pendingLabel.value = '编辑';
}

async function loadFiles() {
  if (!convId.value) return;
  const r = await api.get<{ data?: ConvFile[] } | ConvFile[]>(`/conversations/${encodeURIComponent(convId.value)}/files`);
  if ('error' in r) return;
  const d = r.data as { data?: ConvFile[] } | ConvFile[];
  files.value = Array.isArray(d) ? d : (d.data || []);
  // 预览优先给最新一段视频产物（渲染完成后自动出现）
  const vids = files.value.filter((f) => isVideo(f) && /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name));
  if (vids.length && !previewUrl.value) {
    const last = vids[vids.length - 1];
    previewUrl.value = streamUrl(last.name);
  }
}

// ===== 素材导入（本机文件 → 会话素材库）=====
/**
 * 从本机导入素材。
 *
 * ★★★ 为什么必须有（2026-10-07 用户截图指出）：素材栏空态写着"用「+」上传"，
 *   但**那个「+」在这个页面根本不存在**（是照着聊天输入区写的文案）——纯误导。
 *   剪辑的第一步就是"把素材搞进来"，而此前唯一的路径是在对话里让剪辑师生成/下载，
 *   用户从本机拖视频进来的路是断的。
 *
 * ★ 实现走**登记真实路径**而不是上传字节：剪辑渲染（ffmpeg）读的是本机绝对路径，
 *   把文件复制进产物目录既慢又占双份空间。登记后与"剪辑师生成的产物"同一套数据模型
 *   （conversation_file），素材栏/文件管理都能看到 —— 与 Premiere「引用式素材」同思路。
 *   代价：源文件被移动/删除会变成"离线素材"，项目列表卡片的角标已做提示。
 *
 * ★★ 桌面端（Electron）走原生多选对话框；**Web 端没有原生选择器**，
 *   走隐藏 <input type=file> 取字节后落盘到会话 upload 目录 —— 否则 Web/移动端
 *   这个按钮等于死按钮（点了一下什么都不发生，用户只会认为"功能不可用"）。
 */
async function importMedia() {
  const cid = await ensureConversation();
  if (!cid) { note('无法创建会话，已中止导入'); return; }
  const dlg = (window as any).electronAPI?.dialog;
  if (dlg?.showOpenFiles) {
    const paths: string[] = (await dlg.showOpenFiles()) || [];
    if (!paths.length) return;
    const ok = await registerByPaths(cid, paths);
    await loadFiles();
    note(ok ? `已导入 ${ok} 个素材` : '导入失败，请重试');
    return;
  }
  // 非桌面端：走 <input type=file>（可多选）→ 读字节 → 落盘到会话 upload 目录
  pickViaInput(cid);
}

/** 用隐藏 input 选文件（Web/移动端兜底）。 */
function pickViaInput(cid: string) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'video/*,image/*,audio/*';
  input.multiple = true;
  input.style.display = 'none';
  document.body.appendChild(input);
  input.onchange = async () => {
    const list = Array.from(input.files || []);
    document.body.removeChild(input);
    if (!list.length) return;
    let ok = 0;
    for (const f of list) {
      const saved = await uploadFileBytes(cid, f);
      if (saved) ok++;
    }
    await loadFiles();
    note(ok ? `已上传 ${ok} 个素材` : '上传失败，请重试');
  };
  input.click();
}

/** 非桌面端：把文件字节交给服务端落盘（无原生路径可用）。 */
async function uploadFileBytesPath(cid: string, f: File): Promise<string | null> {
  try {
    const buf = await f.arrayBuffer();
    // 分块 base64（大文件一次性 btoa 会爆栈）
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as unknown as number[]);
    }
    const r = await api.post<{ path?: string }>(`/conversations/${encodeURIComponent(cid)}/files/upload`, {
      name: f.name, category: 'upload', base64: btoa(bin),
    });
    if ('error' in r) return null;
    const p = (r as { data?: { path?: string } }).data?.path;
    return p ? String(p) : null;
  } catch {
    return null;
  }
}

/** 只关心成败的旧入口（拖入上传用）；需要落盘路径的用 uploadFileBytesPath。 */
async function uploadFileBytes(cid: string, f: File): Promise<boolean> {
  return !!(await uploadFileBytesPath(cid, f));
}

/** 桌面端：逐条登记真实路径（引用式素材）。 */
async function registerByPaths(cid: string, paths: string[]): Promise<number> {
  let ok = 0;
  for (const p of paths) {
    const path = String(p || '').replace(/\\/g, '/');
    if (!path) continue;
    const name = path.split('/').pop() || path;
    const r = await api.post(`/conversations/${encodeURIComponent(cid)}/files`, {
      name, path, category: 'upload', source: 'user',
    });
    if (!('error' in r)) ok++;
  }
  return ok;
}

/**
 * 「导演产物」弹层确认：把勾选的 AI 导演产物登记进当前工程素材库。
 *
 * ★ 桌面端产物都有本机绝对路径，直接复用 registerByPaths（引用式登记，不复制字节）。
 *   万一某个产物没有路径但有 url（Web 兜底），fetch 回字节走 uploadFileBytesPath 落盘。
 */
async function confirmDramaImport(items: DramaImportCandidate[]) {
  if (!items?.length) return;
  const cid = await ensureConversation();
  if (!cid) { note('无法创建会话，已中止导入'); return; }
  const paths: string[] = [];
  const remote: Array<{ name: string; url: string }> = [];
  for (const item of items) {
    const p = String(item.path || '').replace(/\\/g, '/');
    if (p) { paths.push(p); continue; }
    if (item.url) remote.push({ name: item.url.split('/').pop() || '导演产物', url: item.url });
  }
  let ok = await registerByPaths(cid, paths);
  for (const item of remote) {
    try {
      const blob = await (await fetch(item.url)).blob();
      const saved = await uploadFileBytesPath(cid, new File([blob], item.name));
      if (saved) ok++;
    } catch {
      // 单个产物拉取失败不中断其余导入
    }
  }
  await loadFiles();
  note(ok ? `已导入 ${ok} 个导演产物` : '导入失败，请重试');
  if (ok) dramaImportOpen.value = false;
}

/**
 * 直接把系统文件拖进素材栏。
 *
 * ★★★ Electron 32+ **移除了 `File.path`**（拖入的文件拿不到绝对路径）——
 *   我第一版用了 `(f as any).path`，在 Electron 33（本项目当前版本）上**恒为 undefined**，
 *   于是拖入永远静默失败：「功能还是不可用」就是这个。
 *   正解是 preload 已暴露的 `electronAPI.getPathForFile(file)`（内部走 webUtils）。
 */
async function onDropMedia(e: DragEvent) {
  const dropped = e.dataTransfer?.files;
  if (!dropped || !dropped.length) return;
  const cid = convId.value || await ensureConversation();
  if (!cid) return;
  const api2 = (window as any).electronAPI;
  const getPath = api2?.getPathForFile;
  const resolved: string[] = [];
  const unresolved: File[] = [];
  for (const f of Array.from(dropped)) {
    let p: string | null = null;
    try { p = getPath ? getPath(f) : ((f as File & { path?: string }).path || null); } catch { p = null; }
    if (p) resolved.push(String(p)); else unresolved.push(f);
  }
  let ok = await registerByPaths(cid, resolved);
  // 拿不到路径的（Web 端 / 非文件来源）回落成上传字节，不让"拖了没反应"发生
  for (const f of unresolved) {
    if (await uploadFileBytes(cid, f)) ok++;
  }
  await loadFiles();
  note(ok ? `已导入 ${ok} 个素材` : '未能读取文件，请改用「导入素材」按钮');
}

/** 项目目录说明（顶栏标签的 tooltip）。 */
const projectDirTitle = computed(() =>
  currentSpaceDir.value
    ? `项目目录：${currentSpaceDir.value}\n工程、素材登记与成片都归档到该目录；点此更换`
    : '未绑定项目目录：产物落在默认数据目录。点此选择目录（工程/素材/成片都会归档到那里，便于交接与迁移）');

async function reloadAll() {
  await loadFiles();
  await reload();
  note('已重新读取工程与素材');
}

let noteTimer: ReturnType<typeof setTimeout> | null = null;
function note(msg: string) {
  lastNote.value = msg;
  if (noteTimer) clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { lastNote.value = ''; }, 4000);
}

// ===== 右键菜单（对标商用软件：片段/字幕/素材/空白区 四种上下文）=====
interface CtxItem {
  label: string;
  icon?: string;
  shortcut?: string;
  hint?: string;
  disabled?: boolean;
  danger?: boolean;
  action: () => void | Promise<void>;
}
const ctxMenu = reactive<{ show: boolean; x: number; y: number; title: string; items: CtxItem[]; key: string }>({
  show: false, x: 0, y: 0, title: '', items: [], key: '',
});

function openCtxMenu(e: MouseEvent, title: string, items: CtxItem[], key: string) {
  // 再次右击同一目标 = 收起（toggle）；不同目标直接切换 —— 右键落在目标上是原生的，
  // 不再经过全屏遮罩（遮罩会吞掉右键，导致换目标要按两次）。
  if (ctxMenu.show && ctxMenu.key === key) { closeCtxMenu(); return; }
  // ★ 必须做边界夹取（复用既有 clampMenuPos）：贴右侧/底部右击时菜单会跑出视窗，
  //   用户看不到最后几项且无法滚动（菜单是 fixed 定位，不受父容器滚动影响）
  const pos = clampMenuPos(e, 200, Math.min(400, 34 + items.length * 28));
  Object.assign(ctxMenu, { show: true, x: pos.x, y: pos.y, title, items, key });
}
function closeCtxMenu() { ctxMenu.show = false; }
/** 点菜单外关闭：只吃左键 —— 右键要留给目标元素做「同目标收起 / 换目标切换」 */
function onDocMouseDown(e: MouseEvent) {
  if (e.button === 2) return;
  if (!ctxMenu.show) return;
  if ((e.target as HTMLElement)?.closest?.('.cp-ctx')) return;
  closeCtxMenu();
}
function runCtxItem(it: CtxItem) {
  if (it.disabled) return;
  closeCtxMenu();
  void it.action();
}

/** 片段右键：剪切类操作（商用软件这一组是最高频的） */
function onClipMenu(e: MouseEvent, c: ClipSegment) {
  selectClip(c.id);
  const i = clips.value.findIndex((x) => x.id === c.id);
  openCtxMenu(e, `${i + 1}. ${c.label || baseName(c.file)}`, [
    { label: '在播放头分割', icon: 'Scissor', shortcut: 'S', action: splitAtPlayhead,
      hint: '播放头需落在该片段内部' },
    { label: '在播放头新建字幕', icon: 'ChatLineSquare', action: addTextAtPlayhead },
    { label: '复制片段', icon: 'CopyDocument', shortcut: 'Ctrl+D', action: duplicateClip },
    { label: '删除片段', icon: 'Delete', shortcut: 'Delete', danger: true, action: removeClip },
    { label: '前移一位', icon: 'ArrowLeft', disabled: i <= 0, action: () => moveClip(-1) },
    { label: '后移一位', icon: 'ArrowRight', disabled: i >= clips.value.length - 1, action: () => moveClip(1) },
    { label: '清空所有效果', icon: 'RefreshLeft',
      hint: '去掉调色/蒙版/变速/淡入淡出，保留裁剪与顺序',
      action: clearClipEffects },
    { label: '在文件管理器中显示', icon: 'FolderOpened',
      action: () => revealInSystem(c.file) },
  ], `clip:${c.id}`);
}

/** 字幕右键 */
function onTextMenu(e: MouseEvent, t: ClipText) {
  selectText(t.id);
  openCtxMenu(e, `字幕：${t.text.slice(0, 12)}${t.text.length > 12 ? '…' : ''}`, [
    { label: '在播放头对齐起点', icon: 'Clock', action: alignTextToPlayhead },
    { label: '延长 1 秒', icon: 'Plus', action: () => extendText(1) },
    { label: '缩短 1 秒', icon: 'Minus', disabled: (t.end - t.start) <= 1.2, action: () => extendText(-1) },
    { label: '复制字幕', icon: 'CopyDocument', action: duplicateText },
    { label: '删除字幕', icon: 'Delete', shortcut: 'Delete', danger: true, action: removeText },
  ], `text:${t.id}`);
}

/** 素材右键（尚未上轨的原始素材） */
function onMediaMenu(e: MouseEvent, f: ConvFile) {
  openCtxMenu(e, f.name, [
    { label: '加入时间轴末尾', icon: 'Plus', action: () => appendClip(f.path) },
    { label: '在播放头新建字幕', icon: 'ChatLineSquare', disabled: !clipCount.value, action: addTextAtPlayhead },
    { label: '按时间区间打包…', icon: 'Timer', disabled: !mainTrackRangeEnd.value, action: openPackRangeDialog },
    ...(isVideo(f) || isImage(f)
      ? [{ label: '设为画中画', icon: 'Picture', disabled: !clipCount.value, action: () => addOverlay(f) }]
      : []),
    ...(isImage(f)
      ? [{ label: '设为贴纸（放在播放头）', icon: 'MagicStick', disabled: !clipCount.value, action: () => addStickerAtPlayhead({ file: f.path }) }]
      : []),
    ...(isVideo(f) || isImage(f)
      ? [{ label: '设为背景音乐', icon: 'Headset', disabled: !/mp3|m4a|wav|aac|flac/i.test(f.path || f.name),
          action: () => setBgm(f.path) }]
      : [{ label: '设为背景音乐', icon: 'Headset', action: () => setBgm(f.path) }]),
    ...(/mp3|m4a|wav|aac|flac/i.test(f.path || f.name)
      ? [{ label: '设为音效（放在播放头）', icon: 'Headset', disabled: !clipCount.value, action: () => addAudioAtPlayhead(f.path) }]
      : []),
    { label: '复制路径', icon: 'DocumentCopy', action: () => copyText(f.path) },
    { label: '在文件管理器中显示', icon: 'FolderOpened', action: () => revealInSystem(f.path) },
  ], `media:${f.path}`);
}

/** 空白区右键（整片操作） */
function onEmptyMenu(e: MouseEvent) {
  openCtxMenu(e, '工程', [
    { label: '撤销', icon: 'RefreshLeft', shortcut: 'Ctrl+Z', disabled: !undoStack.value.length, action: undo },
    { label: '重做', icon: 'RefreshRight', shortcut: 'Ctrl+Shift+Z', disabled: !redoStack.value.length, action: redo },
    { label: '播放/暂停', icon: 'VideoPlay', shortcut: '空格', action: togglePlay },
    { label: '回到开头', icon: 'DArrowLeft', shortcut: 'Home', action: () => seek(0) },
    { label: '跳到结尾', icon: 'DArrowRight', shortcut: 'End', action: () => seek(estTotal.value) },
    { label: '在播放头新建字幕', icon: 'ChatLineSquare', disabled: !clipCount.value, action: addTextAtPlayhead },
    { label: '出预览档', icon: 'VideoCamera', disabled: !clipCount.value, action: () => render(true) },
    { label: '导出成片', icon: 'Check', disabled: !clipCount.value, action: () => render(false) },
    { label: '刷新工程与素材', icon: 'Refresh', action: reloadAll },
  ], 'timeline');
}

/** 复制文本到剪贴板（失败时如实提示，不静默）。 */
async function copyText(t: string) {
  try {
    await navigator.clipboard.writeText(t);
    note('已复制到剪贴板');
  } catch {
    note('复制失败（浏览器未授权剪贴板）');
  }
}

/** 在系统文件管理器中显示（桌面端走 Electron shell；失败/不支持时提示）。 */
function revealInSystem(p: string) {
  const api2 = (window as any).electronAPI;
  if (api2?.shell?.showItemInFolder) {
    try { api2.shell.showItemInFolder(String(p).replace(/\//g, '\\')); return; } catch { /* 落到提示 */ }
  }
  note('当前环境不支持打开文件管理器');
}

/** 去掉片段上的所有效果（保留裁剪与顺序）——"试了半天想还原"时最需要的一个操作。 */
async function clearClipEffects() {
  pendingLabel.value = '清空片段效果';
  const c = selectedClip.value;
  if (!c) return;
  delete c.colorPreset; delete c.fx; delete c.mask; delete c.speed; delete c.volume;
  delete c.fadeIn; delete c.fadeOut; delete c.kenburns; delete c.lut; delete c.hsl; delete c.pitch;
  dirty.value = true; await save();
  Object.assign(clipPatch, { colorPreset: '', fx: '', maskShape: '', maskKey: '', speed: 1, volume: 1, pitch: 0,
    fadeIn: undefined, fadeOut: undefined, maskScale: 0.9, maskOffsetX: 0, maskOffsetY: 0, maskFeather: 0 });
  scheduleFrameFetch(150);
  note('已清空该片段的效果');
}

/** 选 LUT 文件（桌面端原生选择器；Web/移动端直接填路径）。 */
async function pickLutFile() {
  const dlg = (window as any).electronAPI?.dialog;
  if (!dlg?.showOpenFiles) { note('当前环境不支持文件选择器，请直接填写 .cube 路径'); return; }
  const paths: string[] = (await dlg.showOpenFiles()) || [];
  const f = paths.find((p) => /\.cube$/i.test(p));
  if (!f) { if (paths.length) note('只支持 .cube 文件'); return; }
  clipPatch.lutFile = f;
  note('已选择 LUT，点「应用片段参数」生效');
}

/** 把选中字幕的起点对齐到播放头（保持时长不变）。 */
async function alignTextToPlayhead() {
  const t = selectedText.value;
  if (!t) return;
  const dur = t.end - t.start;
  t.start = Number(Math.max(0, playhead.value).toFixed(3));
  t.end = Number((t.start + dur).toFixed(3));
  dirty.value = true; await save();
  Object.assign(textPatch, { start: t.start, end: t.end });
  note('字幕已对齐到播放头');
}

/** 字幕时长增减（秒）。 */
async function extendText(delta: number) {
  const t = selectedText.value;
  if (!t) return;
  const end = Math.max(t.start + 0.5, t.end + delta);
  t.end = Number(end.toFixed(3));
  dirty.value = true; await save();
  textPatch.end = t.end;
  note(`字幕时长 ${delta > 0 ? '延长' : '缩短'}到 ${(t.end - t.start).toFixed(1)}s`);
}

/** 复制选中的字幕（放在它后面 0.2s，避免重叠）。 */
async function duplicateText() {
  pendingLabel.value = '复制字幕';
  const t = selectedText.value;
  if (!t || !project.value) return;
  let max = 0;
  for (const x of project.value.texts) { const m = /^t(\d+)$/.exec(x.id); if (m) max = Math.max(max, Number(m[1])); }
  const dur = t.end - t.start;
  const start = Number((t.end + 0.2).toFixed(3));
  const item: ClipText = {
    ...t,
    id: `t${max + 1}`,
    start,
    end: Number((start + dur).toFixed(3)),
    // 变换/关键帧要深拷：浅拷会让副本与原条共享同一个数组（改一个动两个）
    ...(t.transform ? { transform: { ...t.transform } } : {}),
    ...(t.keyframes ? { keyframes: t.keyframes.map((k) => ({ ...k })) } : {}),
  };
  project.value.texts.push(item);
  dirty.value = true; await save();
  selectText(item.id);
  note('已复制字幕');
}

// ===== 拖拽修剪（片段左右边缘，商用软件的标配交互）=====
/**
 * 按住片段边缘拖动 = 实时改裁剪点。
 *
 * ★ 为什么必须有：进属性面板改数字的反馈是"盲的"（不知道 3.2s 处画面是什么），
 *   而拖动边缘 + 实时预览帧 = 所见即所得。这是剪辑软件最核心的手感。
 * ★ 增量按像素换算：拖动距离 / pxPerSec = 秒数；变速的段要乘 speed 换算回素材时间。
 */
function startTrim(e: MouseEvent, row: UiTrack, item: ResolvedClipItem, which: 'start' | 'end') {
  e.preventDefault();
  if (row.locked) return;
  const real = realClipItem(row, item.id);
  if (!real) return;
  selectTrackClip(row, real.id);
  const c = real.segment;
  const startX = e.clientX;
  const t0 = c.trimStart ?? 0;
  const raw = mediaMeta.value[c.file]?.duration ?? 0;
  const t1 = c.trimEnd ?? raw;
  const sp = c.speed ?? 1;
  // 正在拖的段不做移动判定
  dragMoved.value = false;

  const move = (ev: MouseEvent) => {
    const dSec = ((ev.clientX - startX) / pxPerSec.value) * sp;
    if (which === 'start') {
      // 起点不能越过终点，且不小于 0
      const next = Math.max(0, Math.min(t1 - 0.1, t0 + dSec));
      c.trimStart = Number(next.toFixed(3));
    } else {
      const maxEnd = raw > 0 ? raw : t1 + Math.max(0, dSec);
      const next = Math.max((c.trimStart ?? 0) + 0.1, Math.min(maxEnd, t1 + dSec));
      c.trimEnd = Number(next.toFixed(3));
    }
    // 轨道项的 duration 必须同步：时间轴/出片都按它排布
    real.duration = round3(segSeconds(c));
    real.start = round3(real.start ?? item.start);
    dirty.value = true;
    scheduleFrameFetch(180);   // 拖动中持续刷新预览帧（这就是边剪边看）
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (isMainVideo(row)) {
      reflowMain(row);
    } else {
      // 非主轨：修剪后不许压到后一段（同轨重叠会被服务端拒绝保存）
      const others = rowClips(row).filter((x) => x.id !== real.id);
      const start = real.start ?? 0;
      const dur = real.duration ?? 0;
      if (overlapsOthers(others, real.id, start, dur)) {
        const nextStart = others
          .filter((x) => x.start > start)
          .reduce((m, x) => Math.min(m, x.start), Infinity);
        if (Number.isFinite(nextStart)) real.duration = round3(Math.max(0.1, nextStart - start));
      }
    }
    mirrorAfterVideoEdit();
    pendingLabel.value = '修剪片段';
    // 拖完才落盘（拖动中每帧都写库既慢又产生大量无意义写入）
    void save().then(() => {
      const cur = clips.value.find((x) => x.id === real.id);
      if (cur) selectClip(cur.id);
    });
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/** 吸附参考点：所有轨道的片段边缘 + 播放头 + 0。 */
function trackSnapPoints(): number[] {
  const pts = [0, playhead.value];
  for (const t of project.value?.tracks || []) {
    if (t.locked) continue;
    for (const it of t.items) {
      if (typeof it.start !== 'number') continue;
      pts.push(it.start);
      if (typeof it.duration === 'number') pts.push(it.start + it.duration);
    }
  }
  return pts;
}

/**
 * 片段按下：按住拖动 = **移动**（不再交换位序）。
 *
 * ★★ S3 起主轨支持空档/跨轨，所以拖拽语义从交换位序改为移动绝对位置：
 *   横拖改 start（吸附到邻居边缘/播放头），竖拖到别的视频轨 = 跨轨移动。
 * ★ 同轨重叠**不允许**：拖动时用空隙夹取，片段会在邻居边缘停住；
 *   跨轨落点放不下时拒绝并提示（跨轨允许落到任意空档）。
 * ★ 阈值 3px：低于它视为点击（否则轻微抖动会把片段挪偏）。
 */
function onClipMouseDown(e: MouseEvent, row: UiTrack, item: ResolvedClipItem) {
  if (e.button !== 0 || row.locked) return;   // 只有左键
  ensureProjectTracks();
  const real = realClipItem(row, item.id);
  if (!real) return;
  selectTrackClip(row, real.id);
  const startX = e.clientX;
  const startY = e.clientY;
  const origStart = real.start ?? item.start;
  const dur = real.duration ?? item.duration;
  const points = trackSnapPoints();
  let moved = false;

  const move = (ev: MouseEvent) => {
    if (Math.abs(ev.clientX - startX) < 4 && Math.abs(ev.clientY - startY) < 4) return;
    moved = true;
    dragMoved.value = true;
    const raw = origStart + (ev.clientX - startX) / pxPerSec.value;
    const snapped = snapStart(raw, dur, points, 8 / pxPerSec.value);
    const clamped = clampWithinGaps(rowClips(row), real.id, snapped, dur);
    if (clamped == null) return;   // 该轨放不下：保持原位
    real.start = round3(clamped);
    real.duration = round3(dur);
    if (isMainVideo(row)) mirrorAfterVideoEdit();
    dirty.value = true;
    scheduleFrameFetch(220);
  };
  const up = async (ev: MouseEvent) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (!moved) return;
    // 跨轨：看松手时指针落在哪个轨道行（行上有 data-track-id）
    const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const targetId = el?.closest('[data-track-id]')?.getAttribute('data-track-id') || row.id;
    if (targetId !== row.id && !(await moveItemToTrack(row, real.id, targetId))) {
      note('目标轨放不下这段（可能不是同类轨道或没有足够空档），已保持原轨');
    }
    if (isMainVideo(row)) mirrorAfterVideoEdit();
    mirrorAfterAudioEditIfNeeded();
    pendingLabel.value = '移动片段';
    dirty.value = true;
    await save();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/** 音频片段拖动：横拖改 start、竖拖换音频轨。 */
function onAudioMouseDown(e: MouseEvent, row: UiTrack, item: ResolvedAudioItem) {
  if (e.button !== 0 || row.locked) return;
  ensureProjectTracks();
  const real = realAudioItem(row, item.id);
  if (!real) return;
  selectAudio(real.id);
  const startX = e.clientX;
  const startY = e.clientY;
  const dur = item.duration;
  const points = trackSnapPoints();
  let moved = false;
  const move = (ev: MouseEvent) => {
    if (Math.abs(ev.clientX - startX) < 4 && Math.abs(ev.clientY - startY) < 4) return;
    moved = true;
    dragMoved.value = true;
    const raw = (real.start ?? item.start) + (ev.clientX - startX) / pxPerSec.value;
    const snapped = snapStart(raw, dur, points, 8 / pxPerSec.value);
    const clamped = clampWithinGaps(rowAudios(row), real.id, snapped, dur);
    if (clamped == null) return;
    real.start = round3(clamped);
    mirrorAfterAudioEdit();
    dirty.value = true;
  };
  const up = async (ev: MouseEvent) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (!moved) return;
    const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const targetId = el?.closest('[data-track-id]')?.getAttribute('data-track-id') || row.id;
    if (targetId !== row.id && !(await moveItemToTrack(row, real.id, targetId))) {
      note('目标音轨放不下这段，已保持原轨');
    }
    mirrorAfterAudioEdit();
    pendingLabel.value = '移动音频';
    dirty.value = true;
    await save();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/** 视频/音频共用的移动后镜像（避免在拖动回调里判断类型）。 */
function mirrorAfterAudioEditIfNeeded() {
  if (project.value?.tracks?.some((t) => t.kind === 'audio')) mirrorAfterAudioEdit();
}

// ===== 键盘快捷键（对标商用软件）=====
/** 删除当前选中对象（优先级：特效 → 贴纸 → 音频 → 字幕 → 片段）。 */
function deleteSelected() {
  if (selectedEffectId.value) return void removeEffect(selectedEffectId.value);
  if (selectedStickerId.value) return void removeSticker(selectedStickerId.value);
  if (selectedAudioId.value) return void removeAudio(selectedAudioId.value);
  if (selectedTextId.value) return removeText();
  return removeClip();
}

/**
 * 快捷键表（在剪辑模式下生效）。
 * ★ 只在编辑视图、且焦点不在输入框时生效 —— 否则打字时按 Delete 会删片段。
 */
const SHORTCUTS: Array<{ key: string; ctrl?: boolean; label: string; run: () => void }> = [
  { key: ' ', label: '播放/暂停', run: () => togglePlay() },
  { key: 'z', ctrl: true, label: '撤销', run: () => void undo() },
  // ★ Shift+Ctrl+Z（重做）：表里用大写 Z 区分（e.key 在 Shift 下就是 'Z'）
  { key: 'Z', ctrl: true, label: '重做', run: () => void redo() },
  { key: 'y', ctrl: true, label: '重做', run: () => void redo() },
  { key: 's', label: '分割', run: () => void splitAtPlayhead() },
  { key: 'd', ctrl: true, label: '复制片段', run: () => void duplicateClip() },
  { key: 'Delete', label: '删除选中', run: () => void deleteSelected() },
  { key: 'Backspace', label: '删除选中', run: () => void deleteSelected() },
  { key: 'ArrowLeft', label: '播放头左移', run: () => seek(playhead.value - (shiftHeld ? 1 : 0.1)) },
  { key: 'ArrowRight', label: '播放头右移', run: () => seek(playhead.value + (shiftHeld ? 1 : 0.1)) },
  { key: ',', label: '上一帧', run: () => stepFrame(-1) },
  { key: '.', label: '下一帧', run: () => stepFrame(1) },
  { key: 'Home', label: '回到开头', run: () => seek(0) },
  { key: 'End', label: '跳到结尾', run: () => seek(estTotal.value) },
];

let shiftHeld = false;

/** Element Plus 关闭弹窗后仍把 overlay 留在 DOM；只有实际可见的才应吞快捷键。 */
function hasVisibleModalOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>('.el-dialog, .el-overlay')].some((node) => {
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    return style.display !== 'none'
      && style.visibility !== 'hidden'
      && box.width > 0
      && box.height > 0;
  });
}

function onKeyDown(e: KeyboardEvent) {
  if (view.value !== 'editor') return;
  // ★ 焦点在输入框/文本域时不拦截（否则打字会触发删除/分割）
  const el = e.target as HTMLElement | null;
  const tag = el?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || el?.isContentEditable) return;
  // 有弹窗（新建/删除确认）时也不拦截
  if (hasVisibleModalOpen()) return;

  shiftHeld = e.shiftKey;
  // Escape 关菜单
  if (e.key === 'Escape') { closeCtxMenu(); return; }
  const hit = SHORTCUTS.find((s) => {
    if (s.key !== e.key) return false;
    const needCtrl = !!s.ctrl;
    const hasCtrl = e.ctrlKey || e.metaKey;
    return needCtrl ? hasCtrl : !hasCtrl;
  });
  if (!hit) return;
  // 空格要阻止页面滚动
  if (e.key === ' ') e.preventDefault();
  hit.run();
}

// ===== 播放/暂停：实时模式下用"逐帧推进"近似播放（真实播放请切成片模式）。 =====
/**
 * 逐帧步进（±1 帧即 1/output.fps 秒）。
 * ★ 成片模式直接步 <video>（跟手）；实时模式步播放头并取帧（受防抖影响略滞后，但够用）。
 */
function stepFrame(dir: number) {
  const step = 1 / (outFps.value || 30);
  if (monitorMode.value === 'clip' && videoEl.value && Number.isFinite(videoEl.value.currentTime)) {
    videoEl.value.currentTime = Math.max(0, Math.min(videoEl.value.duration || estTotal.value, videoEl.value.currentTime + dir * step));
    playhead.value = videoEl.value.currentTime;
    return;
  }
  seek(Math.max(0, Math.min(estTotal.value, playhead.value + dir * step)));
}

// 播放进度计时器（本地播放头推进）。
// ★ 2026-10-11 刻意**保留 setInterval**（未走 visible-polling）：
//   播放是**刚需连续推进**，不能因切页暂停（音频本身仍在播，暂停计时会导致进度与声音脱节）。
//   （轮询收口只针对**打接口**的定时器，本处是纯本地状态推进。）
let playTimer: ReturnType<typeof setInterval> | null = null;
function togglePlay() {
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = null;
    livePlaying.value = false;
    note('已暂停');
    return;
  }
  if (monitorMode.value === 'proxy') {
    proxyTogglePlay();
    return;
  }
  if (monitorMode.value === 'clip' && videoEl.value) {
    if (videoEl.value.paused) { void videoEl.value.play(); note('播放成片'); }
    else { videoEl.value.pause(); note('已暂停'); }
    return;
  }
  // 实时模式：定时器按 ~4fps 推进播放头（每帧一次抽图，再快 ffmpeg 跟不上）
  if (playhead.value >= estTotal.value) seek(0);
  livePlaying.value = true;
  playTimer = setInterval(() => {
    const next = playhead.value + 0.25;
    if (next >= estTotal.value) {
      clearInterval(playTimer!);
      playTimer = null;
      livePlaying.value = false;
      seek(estTotal.value);
      note('播放结束');
      return;
    }
    seek(next);
  }, 250);
  note('播放中（实时模式约 4fps，切「成片」可流畅播放）');
}

type DramaProductionPayload = {
  projectId: string;
  episodeId: string;
  handoffId: string;
  retryShotId?: string;
  targetShotId?: string;
  title: string;
  episodeTitle: string;
  tier: string;
  estimatedCost: number;
  productionPack: string;
  previewPrompt: string;
  channel: 'agent' | 'web';
  webConnectorId?: string;
  webModelRowId?: string;
};

function resolveDramaWebConnector(payload: DramaProductionPayload): WebConnectorSelection | null {
  if (payload.webConnectorId && payload.webModelRowId) {
    const connector = chat.platformStore.platforms.find((platform) => platform.id === payload.webConnectorId && platform.protocol === 'web-session');
    const model = chat.platformStore.models.find((item) => item.id === payload.webModelRowId && item.platformId === payload.webConnectorId);
    if (!connector || !model) return null;
    return {
      connectorId: connector.id,
      connectorName: connector.name,
      modelRowId: model.id,
      modelId: model.modelId,
      modelName: model.alias || model.modelId,
      modelType: model.type,
    };
  }
  try {
    const saved = JSON.parse(localStorage.getItem('yz:webConnectorSelection') || 'null') as WebConnectorSelection | null;
    if (saved?.connectorId && saved.modelRowId) {
      const connector = chat.platformStore.platforms.find((platform) => platform.id === saved.connectorId && platform.protocol === 'web-session');
      const model = chat.platformStore.models.find((item) => item.id === saved.modelRowId && item.platformId === saved.connectorId);
      if (connector && model) return { ...saved, connectorName: connector.name || saved.connectorName, modelType: model.type };
    }
  } catch { /* 没有保存选择时继续自动挑 */ }
  const connector = [...chat.platformStore.platforms]
    .filter((platform) => platform.protocol === 'web-session' && platform.llmEnabled !== false)
    .sort((a, b) => Number(/豆包/.test(b.name || '')) - Number(/豆包/.test(a.name || '')))[0];
  if (!connector) return null;
  const model = chat.platformStore.models.find((item) => item.platformId === connector.id && item.type === 'llm' && item.enabled)
    || chat.platformStore.models.find((item) => item.platformId === connector.id && item.enabled);
  if (!model) return null;
  return {
    connectorId: connector.id,
    connectorName: connector.name,
    modelRowId: model.id,
    modelId: model.modelId,
    modelName: model.alias || model.modelId,
    modelType: model.type,
  };
}

function pickDramaChatModel(tier: string): any | null {
  const models = (chat.chatModels.value || []) as any[];
  if (!models.length) return null;
  const scoreOf = (model: any): number => {
    const haystack = `${model.alias || ''} ${model.modelId || ''} ${model.description || ''}`.toLowerCase();
    const caps = Array.isArray(model.capabilities)
      ? model.capabilities.map((item: unknown) => String(item).toLowerCase())
      : [];
    let score = 0;
    if (tier === 'fast') {
      if (/(flash|turbo|instant|mini|lite|fast|speed)/.test(haystack)) score += 45;
      if (/(pro|max|opus|reasoning|thinking)/.test(haystack)) score -= 20;
    } else if (tier === 'quality') {
      if (/(pro|max|opus|reasoning|thinking|plus)/.test(haystack)) score += 35;
      if (/(flash|turbo|mini|instant|lite)/.test(haystack)) score -= 8;
    } else {
      if (/(flash|turbo|plus)/.test(haystack)) score += 18;
      if (/(pro|max|reasoning|thinking)/.test(haystack)) score += 8;
    }
    if (caps.includes('vision')) score += 12;
    if (caps.includes('tools') || caps.includes('function_call')) score += 8;
    if (Number(model.contextWindow) >= 64000) score += 6;
    const unitPrice = Number(model.pricing?.input || 0) + Number(model.pricing?.output || 0);
    if (unitPrice > 0) score -= unitPrice * (tier === 'fast' ? 10 : tier === 'balanced' ? 4 : 1.5);
    if (model.lastChatTestOk === false) score -= 60;
    else if (model.lastChatTestOk === true) score += 8;
    return score;
  };
  return [...models].sort((a, b) => scoreOf(b) - scoreOf(a) || String(a.id).localeCompare(String(b.id)))[0] || null;
}

function buildDramaAgentPrompt(payload: DramaProductionPayload, model: any): string {
  const modelLabel = model?.alias || model?.modelId || model?.id || '当前模型';
  const budget = Math.max(0.1, Number(payload.estimatedCost) || 0.1);
  return `【短剧制片台真实生产任务】
作品：${payload.title}
作品项目 id：${payload.projectId}
剧集 id：${payload.episodeId}
派发记录 id：${payload.handoffId}
${payload.retryShotId ? `单镜重试：${payload.retryShotId}（只重做这一镜，禁止重做其他已完成镜头）` : ''}
${payload.targetShotId ? `单镜视频生成：${payload.targetShotId}（只生产这一镜；优先把镜头 renderReferences 里的 still 作为 api_video_generate.firstFrame）` : ''}
本集：${payload.episodeTitle}
制作档位：${payload.tier}
本次生产费用上限：约 ¥${budget.toFixed(2)}（超过前必须先停下说明原因，未经确认不得继续批量调用）
当前规划模型：${modelLabel}

请作为 AI 短剧导演直接执行，不要重写一套脱离生产包的分镜。除模型/ffmpeg 缺失、付费下载、登录验证码或预算超限外，普通创作选择按生产包默认值自动完成，不要逐镜停下来询问。

执行要求：
1. 先调用 drama_project { op: "get", projectId: "${payload.projectId}" } 读取同一份作品，再读取并审计生产包，优先修正阻塞项，再开始真实生成。
2. 每类媒体模型只调用一次 list_models 做能力盘点，然后自动路由，不为每个镜头重复查询。
3. 模型选择同时权衡速度、成本、稳定性：草稿静态帧走快速图片模型；人物近景和提案封面走更稳的图片模型；只有真实动作镜头才走视频模型；TTS 按角色固定音色。
   质量是硬约束：预算不足时只缩小试片集数或批量范围，不得降低关键镜头、人物近景、开场结尾和最终 1080p 分辨率。
4. 同场景静态镜头优先生成 2×2 关键帧拼图，再用 python_exec 按固定网格裁切并做 Ken Burns/推拉摇移。人物近景或拼图质量不合格时，只重做对应单帧。
5. 视频模型只处理生产包标记为 image-to-video/text-to-video 的镜头。图生视频不可用时才降级文生视频，并明确标注降级。
6. 不允许用“2 倍速生成整段再慢放”来伪造 3 分钟内容。目标时长必须由多个 3~8 秒镜头、切镜、静态图运镜和必要的局部慢动作组成。
7. 清晰度优先原生 1080p。后期按生产包顺序做轻量 hqdn3d、Lanczos、unsharp、按需 minterpolate 和极轻颗粒；不要声称能恢复不存在的五官或文字。
8. 先快速生成一个静态代表镜头和一个真实动作镜头做内部试片。没有明显失败就继续本集，不要等第二次确认；发现失败只重试失败镜头。
9. 每完成一镜，立即调用 drama_project { op: "record_output", projectId: "${payload.projectId}", shotId, output } 回写真实文件、模型和备注。成片完成后用 episodeId 记录 kind="final"，系统会自动把当前剪辑会话写回该集 clipProjectId。
10. 配音、字幕、拼接、混音和最终导出尽量使用现有工具完成。所有产物写入当前会话目录并汇报绝对路径、模型来源、调用次数、失败项和总耗时。
11. 不得伪造生成成功、文件路径或模型输出。缺能力时给出具体模型能力、配置位置和重试方式。

${payload.retryShotId ? `12. 本次是逐镜重试任务。先读取作品已有产物，确认 ${payload.retryShotId} 是目标镜头；只替换该镜的失败版本，其他镜头和已通过版本不得重做。` : ''}
${payload.targetShotId ? `13. 本次是 3D 演播台触发的单镜视频任务。只处理 ${payload.targetShotId}，读取其 shot.renderReferences；若存在 still，调用 api_video_generate 时传入 firstFrame 绝对路径。如果平台不支持首帧，明确记录降级原因并改用文生视频。不要生产其他镜头。` : ''}

以下是已锁定的${payload.targetShotId ? '单镜视频' : '整集'}生产包：

${payload.productionPack}`;
}

function buildDramaWebPrompt(payload: DramaProductionPayload, connector: WebConnectorSelection): string {
  return `【短剧制片台 · 网页模型直接请求】
请使用当前网页模型完成以下短剧生产包。连接器：${connector.connectorName} / ${connector.modelName}
作品：${payload.title}
本集：${payload.episodeTitle}
档位：${payload.tier}
${payload.retryShotId ? `单镜重试：${payload.retryShotId}` : ''}

这是应用发出的一次请求。请直接返回可落地结果，不要声称调用了当前网页不存在的工具，也不要编造图片或视频文件路径。

任务：
1. 审计并补强整集分镜，检查时长、景别、站位、台词和钩子。
2. 输出角色、场景、道具和音色的一致性锚点。
3. 给出逐镜最终生成提示词，优先适配豆包/当前网页模型。
4. 保持关键镜头质量：近景、特写、开场、结尾、反转和关键道具必须单独高质量生成。
5. 降本只能减少批量范围，不得降低关键镜头和最终 1080p 质量。
6. 若当前模型只能生成图片，请只处理最需要的一张关键帧；若只能输出文本，请清楚说明需要用户下一步选择哪个网页图片模型。
7. 结果尽量使用结构化 JSON 和简短说明，方便制片台继续使用。

生产包：
${payload.productionPack}`;
}

function buildDramaWebImagePrompt(payload: DramaProductionPayload, connector: WebConnectorSelection): string {
  return `【短剧关键帧生成】
连接器：${connector.connectorName} / ${connector.modelName}
作品：${payload.title}
本集：${payload.episodeTitle}

请只生成当前选中镜头的一张高质量关键帧，不生成拼图，不添加任何文字、字幕、水印或边框。
保持角色、场景、站位和镜头构图一致。如果当前网页图片模型支持尺寸选择，优先 1080×1920；横屏项目优先 1920×1080。

${payload.previewPrompt || payload.productionPack}`;
}

async function startDramaProduction(payload: DramaProductionPayload): Promise<void> {
  if (dramaDispatchStarting.value) return;
  dramaDispatchStarting.value = true;
  try {
    const isWeb = payload.channel === 'web';
    const webConnector = isWeb ? resolveDramaWebConnector(payload) : null;
    const model = isWeb ? null : pickDramaChatModel(payload.tier);
    if (isWeb && !webConnector) {
      await patchDramaProductionHandoff(payload, { status: 'failed', error: '没有可用的网页连接器' });
      note('没有可用的网页连接器。请先到“模型平台”添加豆包等网页 AI 连接器');
      return;
    }
    if (isWeb && webConnector?.modelType !== 'llm' && webConnector?.modelType !== 'image') {
      await patchDramaProductionHandoff(payload, { status: 'failed', error: '网页模型类型不支持短剧生产' });
      note('当前网页模型不是文本或图片模型，无法执行短剧生产；请选择豆包文本模型或图片模型');
      return;
    }
    if (!isWeb && !model) {
      await patchDramaProductionHandoff(payload, { status: 'failed', error: '没有可用的对话模型' });
      note('没有可用的对话模型，无法启动 AI 短剧导演');
      return;
    }
    const title = `${isWeb ? '网页制片' : '短剧制片'}｜${payload.title}｜${payload.episodeTitle}`;
    const convId = await chat.store.createConversation(title, {
      platformId: isWeb ? webConnector!.connectorId : model.platformId,
      modelId: isWeb ? webConnector!.modelId : model.modelId,
      agentId: isWeb ? 'a_builtin_web_connector_agent' : 'a_builtin_storyboard_agent',
      taskType: 'short_drama',
      source: 'drama-studio',
      sourceMeta: {
        scope: 'drama-production',
        dramaProjectId: payload.projectId,
        dramaEpisodeId: payload.episodeId,
        ...(payload.retryShotId ? { dramaShotId: payload.retryShotId } : {}),
        dramaHandoffId: payload.handoffId,
      },
    });
    await chat.selectConv(convId);
    if (isWeb) chat.setWebConnectorSelection(webConnector);
    else chat.selectedModelId.value = model.id;
    const modelLabel = isWeb
      ? `${webConnector!.connectorName} / ${webConnector!.modelName}`
      : (model.alias || model.modelId || model.id);
    const queued = await api.post<{ job?: { jobId: string } }>(
      '/background-jobs/drama-production',
      {
        projectId: payload.projectId,
        conversationId: convId,
        episodeId: payload.episodeId,
        handoffId: payload.handoffId,
        title,
        budgetCny: payload.estimatedCost,
        modelLabel,
        channel: payload.channel,
        tier: payload.tier,
        ...(payload.retryShotId ? { retryShotId: payload.retryShotId } : {}),
        ...(payload.targetShotId ? { targetShotId: payload.targetShotId } : {}),
      },
    );
    if ('error' in queued || !queued.data?.job?.jobId) {
      const error = ('error' in queued && queued.error) || '制片队列创建失败';
      await patchDramaProductionHandoff(payload, { status: 'failed', error }).catch(() => {});
      throw new Error(error);
    }
    await patchDramaProductionHandoff(payload, {
      status: 'dispatched',
      conversationId: convId,
      modelLabel,
      jobId: queued.data.job.jobId,
    });
    await nextTick();
    chat.input.value = isWeb
      ? (webConnector!.modelType === 'image'
        ? buildDramaWebImagePrompt(payload, webConnector!)
        : buildDramaWebPrompt(payload, webConnector!))
      : buildDramaAgentPrompt(payload, model);
    await nextTick();
    const running = chat.send();
    dramaStudioOpen.value = false;
    note(isWeb
      ? `已提交网页模型：${webConnector!.connectorName} / ${webConnector!.modelName}`
      : `已启动真实制片：${model.alias || model.modelId}`);
    void running.catch(async (error) => {
      await patchDramaProductionHandoff(payload, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }).catch(() => {});
      note(`制片任务启动后失败：${error instanceof Error ? error.message : String(error)}`);
    });
    await router.push({ name: 'chat-detail', params: { convId } });
  } catch (error) {
    await patchDramaProductionHandoff(payload, {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    note(`启动真实制片失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    dramaDispatchStarting.value = false;
  }
}

async function patchDramaProductionHandoff(
  payload: DramaProductionPayload,
  patch: Partial<NonNullable<DramaProject['productionHandoff']>>,
): Promise<void> {
  if (!payload.projectId || !payload.handoffId) return;
  const r = await api.get<{ project: DramaProject }>(
    `/plugin/clip-mode/drama-projects/${encodeURIComponent(payload.projectId)}`,
  );
  if ('error' in r || !r.data.project) return;
  const project = r.data.project;
  const current = project.productionHandoff;
  if (!current || current.id !== payload.handoffId) return;
  project.productionHandoff = {
    ...current,
    ...patch,
    id: payload.handoffId,
    episodeId: payload.episodeId,
    updatedAt: Date.now(),
  };
  await api.put(`/plugin/clip-mode/drama-projects/${encodeURIComponent(payload.projectId)}`, { project });
}

async function openDramaProductionConversation(conversationId: string): Promise<void> {
  if (!conversationId) return;
  dramaStudioOpen.value = false;
  await router.push({ name: 'chat-detail', params: { convId: conversationId } });
}

// ===== 项目管理（剪映式草稿箱）=====
/**
 * 拉项目列表。
 * 一个项目 = 一个剪辑任务（会话）= 一条时间线，粒度与剪映「草稿」一致。
 * 摘要（段数/时长/字幕数/素材缺失数）由后端一次算好，前端不逐会话轮询（避免 N+1）。
 */
async function loadProjects() {
  loadingList.value = true;
  const r = await api.get<{ projects: ProjectListItem[] }>('/plugin/clip-mode/projects');
  loadingList.value = false;
  if ('error' in r) { note(`读取项目列表失败：${r.error}`); return; }
  projectList.value = r.data.projects || [];
}

/** 打开项目：切到该会话（工程与对话都跟着切），再进编辑视图。 */
async function openProject(conversationId: string) {
  if (conversationId !== convId.value) {
    await chat.selectConv(conversationId);
  }
  view.value = 'editor';
  await loadFiles();
  await reload();
}

/** 返回项目列表（不销毁当前工程；工程已自动落盘）。 */
async function backToList() {
  if (dirty.value) await save();
  view.value = 'projects';
  await loadProjects();
}

/**
 * 新建项目。
 * ★ 规格在**这一步**定死：画幅决定时间轴比例、字幕字号基准、渲染规格与安全区计算，
 *   中途改会让已排好版的字幕与画面整体错位 —— 与剪映/Premiere 一致（改规格＝新建）。
 */
async function createProject() {
  creating.value = true;
  try {
    const name = newName.value.trim() || '未命名剪辑';
    const cid = await chat.store.createConversation(name);
    if (!cid) { note('会话创建失败，未新建项目'); return; }
    // createConversation 只建行、不切当前会话 → 必须 selectConv（否则 save 无 id 可写）
    await chat.selectConv(cid);
    const blank: ClipProject = {
      version: 2, name, updatedAt: Date.now(),
      output: { size: newSize.value, fps: newFps.value },
      clips: [], texts: [], layers: [],
    };
    const r = await api.put('/plugin/clip-mode/project', { conversationId: cid, project: blank });
    if ('error' in r) { note(`工程创建失败：${r.error}`); return; }
    newProjectDialog.value = false;
    newName.value = '';
    view.value = 'editor';
    await loadFiles();
    await reload();
    note(`项目「${name}」已创建（${newSize.value}@${newFps.value}）`);
    const brief = pendingAiProjectBrief.trim();
    pendingAiProjectBrief = '';
    if (brief) {
      await nextTick();
      clipChatInputRef.value?.fillInput(brief);
      aiProjectBrief.value = '';
      await nextTick();
      void chat.send();
    }
  } catch (e) {
    // ★★ 必须有 catch（2026-10-07 用户报「点了新建项目没反应」的真实原因）：
    //   原实现只有 try/finally —— `createConversation` 抛错时异常**逃逸成未捕获拒绝**，
    //   弹窗不关、界面不变、也没有任何提示，用户只看到"点了没用"。
    //   而"点了没反应"是最难反馈的故障形态，必须把失败转成可见文案。
    note(`新建项目失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    creating.value = false;
  }
}

function setAiProjectBrief(text: string) {
  aiProjectBrief.value = text;
}

function startAiProject() {
  pendingAiProjectBrief = aiProjectBrief.value.trim()
    || '先根据我接下来导入的素材，制作一版节奏清晰、字幕完整、适合直接预览的成片。';
  if (!newName.value.trim()) {
    newName.value = 'AI 剪辑项目';
  }
  newProjectDialog.value = true;
}

function askDeleteProject(p: ProjectListItem) { delTarget.value = p; delDialog.value = true; }

/** 删除项目：删会话与工程文件；**不删素材源文件**（与剪映"删草稿不删素材"一致）。 */
async function doDeleteProject() {
  const p = delTarget.value;
  if (!p) return;
  const r = await api.delete(`/plugin/clip-mode/projects/${encodeURIComponent(p.conversationId)}`);
  if ('error' in r) { note(`删除失败：${r.error}`); return; }
  delDialog.value = false;
  delTarget.value = null;
  if (p.conversationId === convId.value) {
    // 删的是当前打开的项目 → 回列表并清空本地工程态
    project.value = null;
    rootProject.value = null;
    compoundStack.value = [];
    previewUrl.value = '';
    view.value = 'projects';
  }
  await loadProjects();
  note('项目已删除（素材源文件未动）');
}

/** 规格中文名（只读展示用）。 */
const specLabel = computed(() => {
  const p = SPEC_PRESETS.find((s) => s.size === outSize.value);
  return p ? `${p.label.split(' · ')[0]} · ${outSize.value}` : outSize.value;
});
/** 项目卡片封面：按画幅比例画一个占位框（真实首帧需渲染，成本高且非必要）。 */
function coverStyle(output: { size: string; fps: number } | null) {
  const [w, h] = (output?.size || '1080x1920').split('x').map(Number);
  return { aspectRatio: String(w && h ? w / h : 9 / 16) };
}
function timeAgo(ts: number): string {
  if (!ts) return '未保存';
  const d = Date.now() - ts;
  if (d < 60000) return '刚刚';
  if (d < 3600000) return `${Math.floor(d / 60000)} 分钟前`;
  if (d < 86400000) return `${Math.floor(d / 3600000)} 小时前`;
  return `${Math.floor(d / 86400000)} 天前`;
}

/** 路径缩短展示（只留末两级，避免长路径把头部撑开）。 */
function shortPath(p: string): string {
  const parts = String(p || '').split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`;
}

/**
 * 绑定项目目录。
 *
 * ★ 为什么复用**空间（space）**而不是新造一套：产物根的解析（`resolveArtifactRoot`）
 *   已经是「空间 dirPath > 全局工作目录 > 数据根」三级，绑空间即让该项目的工程、
 *   素材、成片全部落到用户选的目录里 —— 团队交接/多机迁移只需拷这个目录。
 *   另起一套"剪辑目录"会与产物根解析形成两个真相源（必然漂移）。
 * 未选路径 = 解绑，回落默认数据目录（不报错）。
 */
async function onDirSelected(dirPath: string) {
  const p = (dirPath || '').trim();
  if (!p) { note('未选择目录，项目保持默认目录'); return; }
  try {
    const id = await spaceStore.createSpace({ name: shortPath(p).replace(/^…\//, ''), dirPath: p });
    spaceStore.selectSpace(id);
    // 当前项目改归属到这个空间，工程与产物根随之一致
    if (convId.value) {
      await chat.store.updateConversation(convId.value, { spaceId: id } as never);
    }
    await loadFiles();
    await reload();
    note(`项目目录已绑定：${p}`);
  } catch (e) {
    note(`绑定失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

// ===== 时间轴编辑（本地改 + 落盘；与智能体同一份工程）=====
function onDragStart(e: DragEvent, f: ConvFile) { e.dataTransfer?.setData('text/plain', f.path); }

function onDropTrack(e: DragEvent) {
  const p = e.dataTransfer?.getData('text/plain');
  if (!p) return;
  if (/\.(mp3|m4a|wav|aac|flac)$/i.test(p)) { void setBgm(p); return; }
  void appendClip(p);
}

function nextClipId(): string {
  let max = 0;
  for (const c of clips.value) { const m = /^c(\d+)$/.exec(c.id); if (m) max = Math.max(max, Number(m[1])); }
  return `c${max + 1}`;
}
function nextTextId(): string {
  let max = 0;
  for (const t of texts.value) { const m = /^t(\d+)$/.exec(t.id); if (m) max = Math.max(max, Number(m[1])); }
  return `t${max + 1}`;
}

function ensureProject() {
  if (!project.value) {
    const created: ClipProject = {
      version: 2, name: projectName.value || '未命名剪辑', updatedAt: Date.now(),
      output: { size: outSize.value, fps: outFps.value }, clips: [], texts: [], layers: [],
    };
    project.value = created;
    if (!compoundStack.value.length) rootProject.value = created;
  }
  return project.value;
}

/**
 * 确保有会话可挂工程。
 *
 * ★★ 必须的有（真实缺陷，不是防御性代码）：新建任务时 currentConvId 是**空串**（草稿态），
 *   而工程是按会话 id 落盘的 —— 此时读不到、也没有 id 可写，
 *   用户拖入素材看着时间轴变了，**一刷新全没了**（且全程不报错）。
 * ★★ 必须 `selectConv` 而不只是 `createConversation`：
 *   后者只建行并返回 id，**不会把 currentConvId 切过去**（实测：返回 id 正确但 convId 仍为空）
 *   → 后续 save() 因无 id 直接 return，等于白做。
 */
async function ensureConversation(): Promise<string> {
  if (convId.value) return convId.value;
  const id = await chat.store.createConversation(projectName.value || '未命名剪辑');
  if (!id) return '';
  await chat.selectConv(id);
  return chat.store.currentConvId || id;
}

async function appendClip(file: string) {
  pendingLabel.value = '加入片段';
  await ensureConversation();          // ★ 草稿态先建会话（否则工程无处可存）
  const p = ensureProject();
  p.clips.push({ id: nextClipId(), file, label: baseName(file) });
  dirty.value = true;
  await save();
  await loadMediaMeta();   // 新素材也要探时长，否则它先被当成 0 秒挂在轨道上
  selectClip(p.clips[p.clips.length - 1].id);
  note('已加入时间轴');
}

/**
 * 在播放头处定格：抽一帧 → 作为静止图片段插到该段之后。
 * ★ 继承源段的调色/特效/裁剪/蒙版：抽的是素材原始帧，不继承的话定格帧颜色会"跳一下"。
 * ★ 走接口落盘（/freeze），产物同时进素材库，可复用。
 */
async function freezeAtPlayhead() {
  await ensureConversation();
  if (!convId.value) { note('先建一个剪辑项目'); return; }
  pendingLabel.value = '定格';
  try {
    // ★ apiFetch 返回 `{ data: <接口 body> } | ApiError`（见 api/client.ts），要解一层
    const res = await api.post<{ ok?: boolean; path?: string; from?: { clipId?: string } }>(
      '/plugin/clip-mode/freeze',
      { conversationId: convId.value, timeSec: playhead.value },
    );
    const r = (res as { data?: { ok?: boolean; path?: string; from?: { clipId?: string } } }).data;
    if (!r?.path) { note('定格失败（没有拿到图片）'); return; }
    const p = ensureProject();
    const src = p.clips.find((c) => c.id === r.from?.clipId);
    const seg: ClipSegment = {
      id: nextClipId(),
      file: r.path,
      label: '定格',
      kenburns: { direction: 'none', duration: 3 },
      ...(src?.colorPreset ? { colorPreset: src.colorPreset } : {}),
      ...(src?.fx ? { fx: src.fx } : {}),
      ...(src?.crop ? { crop: { ...src.crop } } : {}),
      ...(src?.mask ? { mask: { ...src.mask } } : {}),
    };
    const at = p.clips.findIndex((c) => c.id === r.from?.clipId);
    p.clips.splice(at < 0 ? p.clips.length : at + 1, 0, seg);
    dirty.value = true;
    await save();
    await loadMediaMeta();
    selectClip(seg.id);
    note('已定格 3 秒（右侧可改时长/运镜）');
  } catch (e) {
    note(`定格失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

async function setBgm(file: string) {  await ensureConversation();
  const p = ensureProject();
  p.bgm = { file, volume: bgmVolume.value, duck: bgmDuck.value };
  dirty.value = true;
  await save();
  note('已设为背景音乐');
}

async function clearBgm() {
  if (!project.value) return;
  delete project.value.bgm;
  dirty.value = true;
  await save();
}

async function applyBgm() {
  if (!project.value?.bgm) return;
  project.value.bgm.volume = bgmVolume.value;
  project.value.bgm.duck = bgmDuck.value;
  dirty.value = true;
  await save();
}

// ===== 定时音频层（P0-7：转场音效 / 多段 BGM）=====
function nextAudioId(): string {
  let max = 0;
  for (const a of project.value?.audios || []) {
    const m = /^a(\d+)$/.exec(a.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `a${max + 1}`;
}

/** 探测单个文件的时长（放音频时给个合理长度）；失败返回 0。 */
async function probeFileDuration(p: string): Promise<number> {
  const hit = mediaMeta.value[p];
  if (hit && hit.duration > 0) return hit.duration;
  const r = await api.post<Array<{ path: string; duration: number; ok: boolean }>>('/plugin/clip-mode/probe', { items: [{ path: p }] });
  if ('error' in r) return 0;
  const it = (Array.isArray(r.data) ? r.data : []).find((x) => x.path === p);
  if (!it) return 0;
  mediaMeta.value = {
    ...mediaMeta.value,
    [p]: { path: it.path, duration: it.duration, width: 0, height: 0, hasVideo: false, ok: it.ok },
  };
  return it.duration > 0 ? it.duration : 0;
}

/**
 * 把音频放到播放头。长度默认取素材真实时长，超出成片则截到片尾。
 * ★ 探不到时长时用 3 秒占位并如实提示 —— 静默给个错长度比让用户手调更糟。
 */
async function addAudioAtPlayhead(file: string) {
  const p = ensureProject();
  await ensureConversation();
  pendingLabel.value = '加音频';
  const probed = await probeFileDuration(file);
  const dur = probed > 0.2 ? probed : 3;
  const total = estTotal.value;
  const start = Number(Math.min(Math.max(0, playhead.value), Math.max(0, total - 0.2)).toFixed(3));
  const end = Number(Math.min(total, start + dur).toFixed(3));
  if (!(end > start)) { note('播放头已在片尾：先把播放头移到要放音频的位置'); return; }
  if (!p.audios) p.audios = [];
  const item = { id: nextAudioId(), file, start, end };
  p.audios.push(item);
  dirty.value = true;
  await save();
  selectAudio(item.id);
  note(probed > 0.2
    ? `已放到播放头（${start.toFixed(1)}s ~ ${end.toFixed(1)}s，右侧可调音量/淡入淡出）`
    : `已放到播放头（默认 3 秒 —— 没探到时长，右侧可改）`);
}

// ===== 录音（旁白 / 口播）：MediaRecorder → 会话素材 → 音频轨 =====
//
// ★ 为什么放在工作台而不是对话：口播是"看着画面录"的动作，必须和播放头/时间轴在一起。
// ★ 录音只在本机：不上传云端，走既有 /files/upload 落进会话 upload 目录，
//   之后与其它音频素材走**同一条**音频层链路（音量/淡入淡出/混音都由渲染侧处理）。
const recOpen = ref(false);
const recState = ref<'idle' | 'requesting' | 'recording' | 'review' | 'saving'>('idle');
const recMs = ref(0);
const recError = ref('');
const recUrl = ref('');
const recBlob = ref<Blob | null>(null);
const recMime = ref('');
let recTimer: ReturnType<typeof setInterval> | null = null;
let recorder: MediaRecorder | null = null;
let recStream: MediaStream | null = null;
let recStartedAt = 0;

function stopRecStream() {
  recStream?.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
  recStream = null;
}
function clearRecClock() {
  if (recTimer) { clearInterval(recTimer); recTimer = null; }
}
function revokeRecUrl() {
  if (recUrl.value) {
    try { URL.revokeObjectURL(recUrl.value); } catch { /* ignore */ }
    recUrl.value = '';
  }
}

/** 释放麦克风/计时器/临时 URL（关闭弹窗、卸载、出错共用）。 */
function cleanupRecording() {
  clearRecClock();
  if (recorder) {
    recorder.ondataavailable = null;
    recorder.onstop = null;
    try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
    recorder = null;
  }
  stopRecStream();
  revokeRecUrl();
  recBlob.value = null;
  recMime.value = '';
  recMs.value = 0;
  recError.value = '';
  recState.value = 'idle';
}

async function openRecorder() {
  // 弹窗已开着（可能正在试听/录音）→ 不重开，避免把未保存的录音直接冲掉
  if (recOpen.value) return;
  const cid = await ensureConversation();
  if (!cid) { note('先建一个剪辑项目再录音'); return; }
  cleanupRecording();
  recOpen.value = true;
  await startRecording();
}

async function startRecording() {
  clearRecClock();
  revokeRecUrl();
  recBlob.value = null;
  recError.value = '';
  recMs.value = 0;
  recState.value = 'requesting';
  try {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('当前环境不支持录音（缺少麦克风接口或 MediaRecorder）');
    }
    const stream = await md.getUserMedia({ audio: true });
    recStream = stream;
    const mime = pickRecorderMime((m) => MediaRecorder.isTypeSupported(m));
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorder = rec;
    const chunks: BlobPart[] = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    rec.onstop = () => {
      const type = rec.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks, { type });
      stopRecStream();
      if (!blob.size) {
        recState.value = 'idle';
        recError.value = '没有录到声音（检查系统麦克风输入是否被静音）';
        return;
      }
      recBlob.value = blob;
      recMime.value = type;
      recUrl.value = URL.createObjectURL(blob);
      recState.value = 'review';
    };
    rec.onerror = () => {
      cleanupRecording();
      recError.value = '录音出错（设备被占用或已断开），请重试';
    };
    rec.start(250);   // 每 250ms 收一段数据，长时间录音不会全堆在内存末尾
    recStartedAt = Date.now();
    recState.value = 'recording';
    recTimer = setInterval(() => {
      recMs.value = Date.now() - recStartedAt;
      if (recMs.value >= RECORDING_MAX_MS) {
        note('已达到单次录音上限（30 分钟），已自动停止');
        stopRecording();
      }
    }, 200);
  } catch (e) {
    stopRecStream();
    recorder = null;
    recState.value = 'idle';
    const err = e instanceof Error ? e : null;
    recError.value = err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
      ? '麦克风权限被拒绝：请在系统/应用设置里允许麦克风后重试'
      : `无法打开麦克风：${err?.message || String(e)}`;
  }
}

function stopRecording() {
  clearRecClock();
  try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
}

/** 保存：上传到会话素材库（拿到绝对路径）→ 放到播放头。 */
async function saveRecording() {
  if (!recBlob.value || !convId.value) return;
  recState.value = 'saving';
  try {
    const name = recordingFileName(new Date(), recMime.value);
    const f = new File([recBlob.value], name, { type: recMime.value || 'audio/webm' });
    const path = await uploadFileBytesPath(convId.value, f);
    if (!path) {
      recState.value = 'review';
      note('录音保存失败（上传未成功，请重试）');
      return;
    }
    await loadFiles();
    await addAudioAtPlayhead(path);   // 内部会 note 位置并选中该音频层
    recOpen.value = false;            // watch 负责清理麦克风与临时 URL
  } catch (e) {
    recState.value = 'review';
    note(`录音保存失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

watch(recOpen, (open) => { if (!open) cleanupRecording(); });

async function applyAudioPatch() {
  const a = selectedAudio.value;
  if (!a || !project.value) return;
  pendingLabel.value = '改音频';
  a.start = Math.max(0, Number(a.start) || 0);
  a.end = Math.max(a.start + 0.05, Number(a.end) || 0);
  const dur = a.end - a.start;
  if (a.fadeIn != null) a.fadeIn = Math.max(0, Math.min(dur, Number(a.fadeIn) || 0));
  if (a.fadeOut != null) a.fadeOut = Math.max(0, Math.min(dur, Number(a.fadeOut) || 0));
  if (a.volume != null) a.volume = Math.max(0, Math.min(2, Number(a.volume)));
  dirty.value = true;
  await save();
  note('音频已更新');
}

async function removeAudio(id: string) {
  const p = project.value;
  if (!p?.audios) return;
  pendingLabel.value = '删音频';
  p.audios = p.audios.filter((a) => a.id !== id);
  if (!p.audios.length) delete p.audios;
  if (selectedAudioId.value === id) selectedAudioId.value = '';
  dirty.value = true;
  await save();
}

/** 音频块右键。 */
function onAudioMenu(e: MouseEvent, a: { id: string; file: string }) {
  openCtxMenu(e, `音频 ${baseName(a.file)}`, [
    { label: '起点对齐播放头', icon: 'Clock', action: async () => {
        const cur = project.value?.audios?.find((x) => x.id === a.id);
        if (!cur) return;
        pendingLabel.value = '音频对齐';
        const dur = cur.end - cur.start;
        cur.start = Number(Math.max(0, Math.min(playhead.value, estTotal.value - 0.1)).toFixed(3));
        cur.end = Number(Math.min(estTotal.value, cur.start + dur).toFixed(3));
        dirty.value = true;
        await save();
      } },
    { label: '删除音频', icon: 'Delete', danger: true, action: () => removeAudio(a.id) },
  ], `audio:${a.id}`);
}

// ===== 贴纸（P1-1：库生成 + 用户导入）=====
interface StickerLibItem { id: string; label: string; desc: string; group: string }
const stickerLibOpen = ref(false);
const stickerLibItems = ref<StickerLibItem[]>([]);
const stickerBusy = ref('');

function nextStickerId(): string {
  let max = 0;
  for (const s of project.value?.stickers || []) {
    const m = /^s(\d+)$/.exec(s.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `s${max + 1}`;
}

/** 在播放头加一个贴纸：file=用户导入；sticker=内置库 id（服务端生成透明 PNG 并登记素材库）。 */
async function addStickerAtPlayhead(opts: { sticker?: string; file?: string }) {
  if (!convId.value) { note('还没有会话'); return; }
  const p = ensureProject();
  pendingLabel.value = '加贴纸';
  try {
    let file = String(opts.file || '').trim();
    if (!file && opts.sticker) {
      type StickerGenResp = { ok?: boolean; path?: string; error?: string };
      const r = await api.post<StickerGenResp>('/plugin/clip-mode/library/sticker', {
        conversationId: convId.value, id: opts.sticker,
      }) as { data?: StickerGenResp; error?: string };
      if ('error' in r || !r.data?.ok || !r.data?.path) {
        note(`贴纸生成失败：${('error' in r && r.error) || r.data?.error || '未知错误'}`);
        return;
      }
      file = String(r.data.path);
    }
    if (!file) { note('没有可用的贴纸文件'); return; }
    const start = Math.max(0, Number(playhead.value.toFixed(2)));
    const dur = 2.5;
    if (!p.stickers) p.stickers = [];
    const item = { id: nextStickerId(), file, start, end: Number((start + dur).toFixed(2)), scale: 0.3 };
    p.stickers.push(item);
    dirty.value = true;
    await save();
    selectSticker(item.id);
    note(`贴纸已放在播放头（${start.toFixed(1)}s 起 2.5 秒；右侧可调大小/位置）`);
  } catch (e) {
    note(`加贴纸失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

async function applyStickerPatch() {
  const s = selectedSticker.value;
  if (!s || !project.value) return;
  pendingLabel.value = '改贴纸';
  s.start = Math.max(0, Number(s.start) || 0);
  s.end = Math.max(s.start + 0.1, Number(s.end) || 0);
  if (s.scale != null) s.scale = Math.max(0.02, Math.min(1, Number(s.scale) || 0.3));
  if (s.rotation != null) s.rotation = Math.max(-180, Math.min(180, Number(s.rotation) || 0));
  if (s.opacity != null) s.opacity = Math.max(0, Math.min(1, Number(s.opacity)));
  dirty.value = true;
  await save();
  note('贴纸已更新');
}

async function removeSticker(id: string) {
  const p = project.value;
  if (!p?.stickers) return;
  pendingLabel.value = '删贴纸';
  p.stickers = p.stickers.filter((s) => s.id !== id);
  if (!p.stickers.length) delete p.stickers;
  if (selectedStickerId.value === id) selectedStickerId.value = '';
  dirty.value = true;
  await save();
}

function onStickerMenu(e: MouseEvent, s: { id: string; file: string }) {
  openCtxMenu(e, `贴纸 ${baseName(s.file)}`, [
    { label: '起点对齐播放头', icon: 'Clock', action: async () => {
        const cur = project.value?.stickers?.find((x) => x.id === s.id);
        if (!cur) return;
        pendingLabel.value = '贴纸对齐';
        const dur = cur.end - cur.start;
        cur.start = Number(Math.max(0, Math.min(playhead.value, estTotal.value - 0.1)).toFixed(3));
        cur.end = Number(Math.min(estTotal.value, cur.start + dur).toFixed(3));
        dirty.value = true;
        await save();
      } },
    { label: '删除贴纸', icon: 'Delete', danger: true, action: () => removeSticker(s.id) },
  ], `sticker:${s.id}`);
}

async function openStickerLib() {
  if (!convId.value) { note('还没有会话'); return; }
  if (!stickerLibItems.value.length) {
    const r = await api.get<{ stickers: StickerLibItem[] }>('/plugin/clip-mode/library/stickers');
    if ('error' in r) { note(`读取贴纸库失败：${String(r.error)}`); return; }
    stickerLibItems.value = r.data.stickers || [];
  }
  stickerLibOpen.value = true;
}

function stickerPreviewUrl(id: string): string {
  const qs = mediaAuthQuery();
  return `${API_BASE}/plugin/clip-mode/library/sticker-preview?id=${encodeURIComponent(id)}${qs}`;
}

async function pickSticker(id: string) {
  stickerBusy.value = id;
  try {
    await addStickerAtPlayhead({ sticker: id });
  } finally {
    stickerBusy.value = '';
    stickerLibOpen.value = false;
  }
}

/** 贴纸变换字段（缺省值不写字段；缩放始终写，因为它是贴纸的基准尺寸）。 */
function setStickerField(key: 'scale' | 'x' | 'y' | 'rotation' | 'opacity', v: number, def: number, lo: number, hi: number) {
  const s = selectedSticker.value;
  if (!s) return;
  const n = Math.max(lo, Math.min(hi, Number(v) || 0));
  const bag = s as Record<string, unknown>;
  if (key !== 'scale' && Math.abs(n - def) < 0.001) delete bag[key];
  else bag[key] = Number(n.toFixed(3));
}
const skScale = computed<number>({ get: () => selectedSticker.value?.scale ?? 0.3, set: (v) => setStickerField('scale', v, 0.3, 0.02, 1) });
const skX = computed<number>({ get: () => selectedSticker.value?.x ?? 0, set: (v) => setStickerField('x', v, 0, -0.5, 0.5) });
const skY = computed<number>({ get: () => selectedSticker.value?.y ?? 0, set: (v) => setStickerField('y', v, 0, -0.5, 0.5) });
const skRotation = computed<number>({ get: () => selectedSticker.value?.rotation ?? 0, set: (v) => setStickerField('rotation', v, 0, -180, 180) });
const skOpacity = computed<number>({ get: () => selectedSticker.value?.opacity ?? 1, set: (v) => setStickerField('opacity', v, 1, 0, 1) });

// ===== 特效层（P1-3）=====
// ★ 特效 id / 名称 / 默认强度全部来自 shared 的 EFFECT_LAYERS（与后端归一化、工具 schema 同源）
const effectLibOpen = ref(false);
const effectDefaultIntensity = (id: string): number => EFFECT_LAYERS.find((e) => e.id === id)?.defaultIntensity ?? 0.5;
function effectLabel(id: string): string {
  return EFFECT_LAYERS.find((e) => e.id === id)?.label || id;
}
function nextEffectId(): string {
  let max = 0;
  for (const e of project.value?.effects || []) {
    const m = /^e(\d+)$/.exec(e.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `e${max + 1}`;
}

/** 在播放头加一段特效（默认 1.5 秒，夹住片尾）。 */
async function addEffectAtPlayhead(fx: string) {
  if (!convId.value) { note('还没有会话'); return; }
  const def = EFFECT_LAYERS.find((e) => e.id === fx);
  if (!def) return;
  const p = ensureProject();
  const start = Math.max(0, Number(playhead.value.toFixed(2)));
  const end = Math.min(Math.max(start + 0.2, estTotal.value), start + 1.5);
  if (!(end > start)) { note('播放头已在片尾，无法添加特效'); return; }
  if (!p.effects) p.effects = [];
  const item = { id: nextEffectId(), fx, start, end: Number(end.toFixed(2)), intensity: def.defaultIntensity };
  p.effects.push(item);
  dirty.value = true;
  await save();
  selectEffect(item.id);
  note(`已加「${def.label}」特效（${start.toFixed(1)}s 起 ${(end - start).toFixed(1)} 秒；右侧可调时间与强度）`);
}

async function pickEffect(fx: string) {
  effectLibOpen.value = false;
  await addEffectAtPlayhead(fx);
}

/** 换特效类型时把强度重置为该类型默认值（沿用同一窗口，免得"换了效果但看不见"）。 */
function onEffectFxChange(e: Event) {
  const fx = (e.target as HTMLSelectElement).value;
  const it = selectedEffect.value;
  if (!it) return;
  it.fx = fx;
  it.intensity = effectDefaultIntensity(fx);
}

const efIntensity = computed<number>({
  get: () => selectedEffect.value?.intensity ?? effectDefaultIntensity(selectedEffect.value?.fx || ''),
  set: (v) => {
    const it = selectedEffect.value;
    if (!it) return;
    it.intensity = Number(Math.max(0, Math.min(1, Number(v) || 0)).toFixed(3));
  },
});

async function applyEffectPatch() {
  const it = selectedEffect.value;
  if (!it || !project.value) return;
  pendingLabel.value = '改特效';
  it.start = Math.max(0, Number(it.start) || 0);
  it.end = Math.max(it.start + 0.1, Number(it.end) || 0);
  if (it.intensity != null) it.intensity = Math.max(0, Math.min(1, Number(it.intensity)));
  dirty.value = true;
  await save();
  note('特效参数已更新');
}

async function removeEffect(id: string) {
  const p = project.value;
  if (!p?.effects) return;
  pendingLabel.value = '删特效';
  p.effects = p.effects.filter((e) => e.id !== id);
  if (!p.effects.length) delete p.effects;
  if (selectedEffectId.value === id) selectedEffectId.value = '';
  dirty.value = true;
  await save();
}

function onEffectMenu(e: MouseEvent, it: { id: string; fx: string; start: number; end: number }) {
  openCtxMenu(e, `特效 ${effectLabel(it.fx)}`, [
    { label: '起点对齐播放头', icon: 'Clock', action: async () => {
        const cur = project.value?.effects?.find((x) => x.id === it.id);
        if (!cur) return;
        pendingLabel.value = '特效对齐';
        const dur = cur.end - cur.start;
        cur.start = Number(Math.max(0, Math.min(playhead.value, estTotal.value - 0.1)).toFixed(3));
        cur.end = Number(Math.min(estTotal.value, cur.start + dur).toFixed(3));
        dirty.value = true;
        await save();
      } },
    { label: '删除特效', icon: 'Delete', danger: true, action: () => removeEffect(it.id) },
  ], `effect:${it.id}`);
}

// ===== 画中画（叠加轨）=====
/** 音频波形图 URL（服务端 showwavespic；仅限本会话工程引用/登记过的文件）。 */
function waveUrl(p: string, w = 600, h = 56): string {
  if (!convId.value || !p) return '';
  const qs = mediaAuthQuery();
  return `${API_BASE}/plugin/clip-mode/waveform?conversationId=${encodeURIComponent(convId.value)}&path=${encodeURIComponent(p)}&w=${w}&h=${h}${qs}`;
}

/** 把素材设为画中画：落在播放头处 3 秒（夹住片尾），右下角 0.35 倍，之后在属性面板调。 */
async function addOverlay(f: ConvFile) {
  pendingLabel.value = '添加画中画';
  const p = ensureProject();
  const start = Math.max(0, Math.min(playhead.value, Math.max(0, estTotal.value - 0.5)));
  const end = Math.min(estTotal.value, start + 3);
  if (!(end > start)) { note('播放头已在片尾，无法添加画中画'); return; }
  const id = `o${(p.overlays || []).reduce((m, o) => { const n = Number(String(o.id).replace(/^o/, '')); return Number.isFinite(n) ? Math.max(m, n) : m; }, 0) + 1}`;
  const item = { id, file: f.path, start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), pos: 'bottomright', scale: 0.35 };
  if (!p.overlays) p.overlays = [];
  p.overlays.push(item);
  dirty.value = true; await save();
  selectedOverlayId.value = id;
  rightTab.value = 'inspector';
  note('已添加画中画（右侧属性面板可调位置/大小/时间）');
}

function selectOverlay(id: string) {
  selectedOverlayId.value = id;
  selectedClipId.value = '';
  selectedTextId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
}

function selectAudio(id: string) {
  selectedAudioId.value = id;
  selectedClipId.value = '';
  selectedTextId.value = '';
  selectedOverlayId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
}

function selectSticker(id: string) {
  selectedStickerId.value = id;
  selectedClipId.value = '';
  selectedTextId.value = '';
  selectedOverlayId.value = '';
  selectedAudioId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
}

function selectEffect(id: string) {
  selectedEffectId.value = id;
  selectedClipId.value = '';
  selectedTextId.value = '';
  selectedOverlayId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  rightTab.value = 'inspector';
}

async function removeOverlay(id: string) {
  const p = project.value;
  if (!p?.overlays) return;
  pendingLabel.value = '删画中画';
  p.overlays = p.overlays.filter((o) => o.id !== id);
  if (!p.overlays.length) delete p.overlays;
  if (selectedOverlayId.value === id) selectedOverlayId.value = '';
  dirty.value = true; await save();
}

/** 画中画右键菜单。 */
function onOverlayMenu(e: MouseEvent, o: { id: string; file: string }) {
  openCtxMenu(e, `画中画 ${baseName(o.file)}`, [
    { label: '起点对齐播放头', icon: 'Clock', action: async () => {
        const cur = project.value?.overlays?.find((x) => x.id === o.id);
        if (!cur) return;
        pendingLabel.value = '画中画对齐';
        const dur = cur.end - cur.start;
        cur.start = Number(Math.max(0, Math.min(playhead.value, estTotal.value - 0.1)).toFixed(3));
        cur.end = Number(Math.min(estTotal.value, cur.start + dur).toFixed(3));
        dirty.value = true; await save();
      } },
    { label: '删除画中画', icon: 'Delete', danger: true, action: () => removeOverlay(o.id) },
  ], `overlay:${o.id}`);
}

async function applyOverlayPatch() {
  const o = project.value?.overlays?.find((x) => x.id === selectedOverlayId.value);
  if (!o || !project.value) return;
  pendingLabel.value = '改画中画';
  if (!(o.end > o.start)) { note('画中画终点必须大于起点'); return; }
  o.scale = Math.max(0.05, Math.min(1, o.scale ?? 0.35));
  if (o.keyframes?.length) {
    // 关键帧值域与后端 normalizeOverlay 一致：超界钳制而不是丢弃（脏值进 ffmpeg 只会静默出错）
    o.keyframes = o.keyframes
      .filter((k) => Number.isFinite(Number(k.t)))
      .map((k) => {
        const t = Math.max(0, Math.min(1, Number(k.t)));
        const out: NonNullable<typeof o.keyframes>[number] = { t: Number(t.toFixed(3)) };
        const put = (key: 'x' | 'y' | 'scale' | 'rotation' | 'opacity', lo: number, hi: number) => {
          const n = Number(k[key]);
          if (Number.isFinite(n)) out[key] = Number(Math.max(lo, Math.min(hi, n)).toFixed(4));
        };
        put('x', -0.5, 0.5); put('y', -0.5, 0.5); put('scale', 0.05, 5); put('rotation', -180, 180); put('opacity', 0, 1);
        if (k.ease) out.ease = k.ease;
        return out;
      })
      .sort((a, b) => a.t - b.t);
    if (!o.keyframes.length) delete o.keyframes;
  }
  dirty.value = true; await save();
  note('画中画已应用');
}

/** 播放头在选中画中画内的比例（0~1）；不在窗口内返回 null。 */
function playheadFractionInSelectedOverlay(): number | null {
  const o = selectedOverlay.value;
  if (!o) return null;
  const dur = o.end - o.start;
  if (!(dur > 0)) return null;
  const frac = (playhead.value - o.start) / dur;
  if (frac < -0.001 || frac > 1.001) return null;
  return Math.max(0, Math.min(1, frac));
}

/** 在播放头给画中画打关键帧：用当前静态值做初值，之后在列表里改。 */
async function addOverlayKf() {
  const o = selectedOverlay.value;
  if (!o || !project.value) { note('先选中一个画中画'); return; }
  const frac = playheadFractionInSelectedOverlay();
  if (frac == null) { note('播放头不在画中画的时间范围内'); return; }
  pendingLabel.value = '打关键帧';
  if (!o.keyframes) o.keyframes = [];
  const near = o.keyframes.find((k) => Math.abs(k.t - frac) < 0.02);
  const base = overlayAnchorFraction();
  const pt = near || { t: Number(frac.toFixed(3)) };
  pt.x = pt.x ?? o.x ?? base.x;
  pt.y = pt.y ?? o.y ?? base.y;
  pt.scale = pt.scale ?? 1;
  pt.opacity = pt.opacity ?? o.opacity ?? 1;
  if (!near) { o.keyframes.push(pt); o.keyframes.sort((a, b) => a.t - b.t); }
  dirty.value = true; await save();
  note(near ? `已更新 ${frac.toFixed(2)} 处的关键帧` : `已在播放头（${frac.toFixed(2)}）打关键帧`);
}

async function removeOverlayKf(i: number) {
  const o = selectedOverlay.value;
  if (!o?.keyframes || !project.value) return;
  pendingLabel.value = '删关键帧';
  o.keyframes.splice(i, 1);
  if (!o.keyframes.length) delete o.keyframes;
  dirty.value = true; await save();
}

async function clearOverlayKfs() {
  const o = selectedOverlay.value;
  if (!o || !project.value) return;
  pendingLabel.value = '清空关键帧';
  delete o.keyframes;
  dirty.value = true; await save();
  note('已清空画中画关键帧');
}

/** 播放头在选中字幕内的比例（0~1）；不在字幕时间范围内返回 null。 */
function playheadFractionInSelectedText(): number | null {
  const t = selectedText.value;
  if (!t) return null;
  const dur = t.end - t.start;
  if (!(dur > 0)) return null;
  const frac = (playhead.value - t.start) / dur;
  if (frac < -0.001 || frac > 1.001) return null;
  return Math.max(0, Math.min(1, frac));
}

/** 在播放头给字幕打变换关键帧：用当前静态变换做初值，之后在列表里改（与画中画同一套交互）。 */
async function addTextKf() {
  const t = selectedText.value;
  if (!t || !project.value) { note('先选中一条字幕'); return; }
  const frac = playheadFractionInSelectedText();
  if (frac == null) { note('播放头不在字幕的时间范围内'); return; }
  pendingLabel.value = '打关键帧';
  if (!t.keyframes) t.keyframes = [];
  // 打点即意味着"这条字幕要按变换动" → 顺带勾上自由变换，避免面板状态与实际渲染不一致
  textPatch.tfOn = true;
  const near = t.keyframes.find((k) => Math.abs(k.t - frac) < 0.02);
  const cur = t.transform || {};
  const pt = near || { t: Number(frac.toFixed(3)) };
  pt.x = pt.x ?? cur.x ?? 0;
  pt.y = pt.y ?? cur.y ?? 0;
  pt.scale = pt.scale ?? cur.scale ?? 1;
  pt.opacity = pt.opacity ?? cur.opacity ?? 1;
  if (!near) { t.keyframes.push(pt); t.keyframes.sort((a, b) => a.t - b.t); }
  dirty.value = true; await save();
  note(near ? `已更新播放头（${frac.toFixed(2)}）处的关键帧` : `已在播放头（${frac.toFixed(2)}）打关键帧`);
}

async function removeTextKf(i: number) {
  const t = selectedText.value;
  if (!t?.keyframes || !project.value) return;
  pendingLabel.value = '删关键帧';
  t.keyframes.splice(i, 1);
  if (!t.keyframes.length) delete t.keyframes;
  dirty.value = true; await save();
}

async function clearTextKfs() {
  const t = selectedText.value;
  if (!t || !project.value) return;
  pendingLabel.value = '清空关键帧';
  delete t.keyframes;
  dirty.value = true; await save();
  note('已清空字幕关键帧');
}

function selectClip(id: string, preserveMulti = false) {
  selectedClipId.value = id;
  if (!preserveMulti) selectedClipIds.value = id ? [id] : [];
  selectedCompoundId.value = '';
  selectedTextId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
  const c = clips.value.find((x) => x.id === id);
  if (!c) return;
  Object.assign(clipPatch, {
    trimStart: c.trimStart, trimEnd: c.trimEnd,
    speed: c.speed ?? 1, volume: c.volume ?? 1, pitch: c.pitch ?? 0,
    speedCurveOn: !!c.speedCurve?.length,
    spStart: c.speedCurve?.[0]?.speed ?? 1,
    spMid: c.speedCurve?.find((p) => Math.abs(p.t - 0.5) < 0.05)?.speed ?? 1,
    spEnd: c.speedCurve?.[c.speedCurve.length - 1]?.speed ?? 1,
    fadeIn: c.fadeIn, fadeOut: c.fadeOut, colorPreset: c.colorPreset || '', fx: c.fx || '',
    fxParams: { ...(c.fxParams || {}) },
    maskShape: c.mask?.path ? 'path' : (c.mask?.shape || ''), maskKey: c.mask?.key || '',
    maskScale: c.mask?.scale ?? 0.9, maskOffsetX: c.mask?.offsetX ?? 0,
    maskOffsetY: c.mask?.offsetY ?? 0, maskFeather: c.mask?.feather ?? 0,
    maskAngle: c.mask?.angle ?? 0, maskPosition: c.mask?.position ?? 0.5,
    maskKfs: (c.mask?.keyframes || []).map((k) => ({ ...k })),
    maskPath: (c.mask?.path?.points || []).map((p) => ({ ...p })),
    maskPathSmooth: c.mask?.path?.smooth !== false,
    matteOn: !!c.matte,
    matteBackground: c.matte?.background ?? 'black',
    matteColor: c.matte?.color ?? '#00FF00',
    matteFeather: c.matte?.feather ?? 0,
    matteFps: c.matte?.fps ?? 10,
    matteModel: c.matte?.model ?? '',
    transitionType: c.transition?.type || '', transitionDuration: c.transition?.duration ?? 0.8,
    cropX: c.crop?.x ?? 0, cropY: c.crop?.y ?? 0, cropW: c.crop?.w ?? 1, cropH: c.crop?.h ?? 1,
    rotate: c.rotate ?? 0, flip: c.flip ?? '', reverse: c.reverse === true,
    kenburnsDir: c.kenburns?.direction ?? 'in', kenburnsDuration: c.kenburns?.duration ?? 6,
    colorStrength: c.colorStrength ?? 1,
    lutFile: c.lut?.file || '', lutStrength: c.lut?.strength ?? 1,
    hslBands: HSL_BANDS.map((b) => {
      const hit = c.hsl?.bands.find((x) => x.color === b.id);
      return { color: b.id, hue: hit?.hue ?? 0, saturation: hit?.saturation ?? 0, lightness: hit?.lightness ?? 0 };
    }),
    adjBrightness: c.adjust?.brightness ?? 0, adjContrast: c.adjust?.contrast ?? 1,
    adjSaturation: c.adjust?.saturation ?? 1, adjTemperature: c.adjust?.temperature ?? 0,
    adjSharpness: c.adjust?.sharpness ?? 0, adjVignette: c.adjust?.vignette ?? 0,
    beautySmooth: c.beauty?.smooth ?? 0, beautyWhiten: c.beauty?.whiten ?? 0,
  });
  if (c.mask?.shape || c.mask?.key) maskOpen.value = true;
  if (c.matte) matteOpen.value = true;
  if (c.transition?.type) transOpen.value = true;
  if (c.crop) cropOpen.value = true;
  if (c.keyframes?.length) kfOpen.value = true;
}

function selectText(id: string) {
  selectedTextId.value = id;
  selectedClipId.value = '';
  selectedAudioId.value = '';
  selectedStickerId.value = '';
  selectedEffectId.value = '';
  rightTab.value = 'inspector';
  const t = texts.value.find((x) => x.id === id);
  if (!t) return;
  Object.assign(textPatch, {
    text: t.text, start: t.start, end: t.end, fontSizePx: t.fontSizePx ?? 88,
    animation: t.animation || '', slideDirection: t.slideDirection || 'right',
    position: t.position || 'bottom', color: t.color || '#FFFFFF',
    outlineColor: t.outlineColor || '#000000', safeArea: !!t.safeArea,
    outlinePx: t.outlinePx ?? 12, backColor: t.backColor || '',
    fontFamily: t.fontFamily || '', letterSpacingPx: t.letterSpacingPx ?? 0, lineSpacingPx: t.lineSpacingPx ?? 0,
    bold: !!t.bold, italic: !!t.italic, plateColor: t.plateColor || '', platePaddingPx: t.platePaddingPx ?? 18,
    tfOn: !!t.transform || !!t.keyframes?.length,
    tfX: t.transform?.x ?? 0, tfY: t.transform?.y ?? 0, tfScale: t.transform?.scale ?? 1,
    tfRotation: t.transform?.rotation ?? 0, tfOpacity: t.transform?.opacity ?? 1,
  });
  if (t.keyframes?.length) txKfOpen.value = true;
}

async function moveClip(delta: number) {
  pendingLabel.value = '移动片段';
  const i = selectedClipIndex.value;
  if (i < 0 || !project.value) return;
  const to = i + delta;
  if (to < 0 || to >= clips.value.length) return;
  const [seg] = project.value.clips.splice(i, 1);
  project.value.clips.splice(to, 0, seg);
  dirty.value = true; await save();
}

async function duplicateClip() {
  pendingLabel.value = '复制片段';
  const i = selectedClipIndex.value;
  if (i < 0 || !project.value) return;
  const copy: ClipSegment = { ...project.value.clips[i], id: nextClipId() };
  project.value.clips.splice(i + 1, 0, copy);
  dirty.value = true; await save();
  note('已复制片段');
}

async function removeClip() {
  pendingLabel.value = '删除片段';
  if (!project.value) return;
  // 非主轨片段：选中项不在 clips 里，按所属轨道删除
  if (selectedExtraClip.value) {
    const row = videoTrackRows.value.find((t) => t.items.some((x) => x.id === selectedExtraClip.value!.id));
    if (row) { await removeTrackItem(row, selectedExtraClip.value.id); return; }
  }
  const i = selectedClipIndex.value;
  if (i < 0) return;
  project.value.clips.splice(i, 1);
  selectedClipId.value = '';
  dirty.value = true; await save();
}

async function removeSelectedExtraClip() {
  const it = selectedExtraClip.value;
  if (!it) return;
  const row = videoTrackRows.value.find((t) => t.items.some((x) => x.id === it.id));
  if (row) await removeTrackItem(row, it.id);
}

async function removeText() {
  pendingLabel.value = '删除字幕';
  const i = selectedTextIndex.value;
  if (i < 0 || !project.value) return;
  project.value.texts.splice(i, 1);
  selectedTextId.value = '';
  dirty.value = true; await save();
}

// ===== 内置音效库（合成式免版权）=====
interface SfxLibItem { id: string; label: string; desc: string; group: string; maxSec: number }
const sfxLibOpen = ref(false);
const sfxLibItems = ref<SfxLibItem[]>([]);
const sfxBusy = ref('');

/**
 * 试听：单独一条极短音频，**不写素材库**（试五个就多五个垃圾文件是不可接受的）。
 * ★ 用 HTMLAudioElement 而不是 <audio> 标签：弹窗里几十个条目各挂一个 <audio> 太重，
 *   同一时刻也只该有一个在播。
 */
const sfxPlaying = ref('');
let sfxAudio: HTMLAudioElement | null = null;
function previewSfx(id: string) {
  if (sfxAudio) { sfxAudio.pause(); sfxAudio = null; }
  if (sfxPlaying.value === id) { sfxPlaying.value = ''; return; }  // 再点一次 = 停止
  const qs = mediaAuthQuery();
  const a = new Audio(`${API_BASE}/plugin/clip-mode/library/sfx-preview?id=${encodeURIComponent(id)}${qs}`);
  a.onended = () => { if (sfxPlaying.value === id) sfxPlaying.value = ''; };
  a.onerror = () => { sfxPlaying.value = ''; note('试听失败（ffmpeg 不可用？）'); };
  sfxPlaying.value = id;
  sfxAudio = a;
  void a.play().catch(() => { sfxPlaying.value = ''; });
}
// 关弹窗就停音：否则用户关掉面板后声音还在响，会以为是 bug
watch(sfxLibOpen, (open) => {
  if (!open) {
    sfxQuery.value = '';
    if (sfxAudio) { sfxAudio.pause(); sfxAudio = null; sfxPlaying.value = ''; }
  }
});

/** 音效库分组（弹窗按组渲染） */
const sfxGroups = computed(() => {
  const map = new Map<string, SfxLibItem[]>();
  for (const it of sfxLibItems.value) {
    const arr = map.get(it.group) || [];
    arr.push(it);
    map.set(it.group, arr);
  }
  return [...map.entries()].map(([group, items]) => ({ group, items }));
});

/**
 * 按描述搜索音效（P2「AI 音效匹配」）。
 * ★ 与服务端工具 sfx.search 共用 shared 的 matchSfx —— 两边结果必须一致，
 *   否则会出现"让剪辑师找得到、自己搜不到"的割裂。
 */
const sfxQuery = ref('');
const sfxViewGroups = computed(() => {
  const q = sfxQuery.value.trim();
  if (!q) return sfxGroups.value;
  const r = matchSfx(q, sfxLibItems.value, { limit: 12 });
  return r.hits.length ? [{ group: `匹配结果 · ${r.hits.length}`, items: r.hits.map((h) => h.item) }] : [];
});
const sfxNoMatch = computed(() => !!sfxQuery.value.trim() && sfxViewGroups.value.length === 0);

async function openSfxLibrary() {
  sfxLibOpen.value = true;
  if (sfxLibItems.value.length) return;
  const r = await api.get<{ sfx: SfxLibItem[] }>('/plugin/clip-mode/library');
  if ('error' in r) { note(`读取音效库失败：${r.error}`); return; }
  sfxLibItems.value = r.data.sfx || [];
}

/**
 * 生成一个音效到会话素材库。
 * ★ 生成后立刻刷新素材列表（选素材库视图的用户能马上看到），并提示文件位置。
 */
async function generateSfx(id: string) {
  const cid = await ensureConversation();
  if (!cid) { note('无法创建会话，已中止'); return; }
  sfxBusy.value = id;
  try {
    const r = await api.post<{ ok: boolean; name: string; label: string }>('/plugin/clip-mode/library/sfx', { conversationId: cid, id });
    if ('error' in r) { note(`生成失败：${r.error}`); return; }
    await loadFiles();
    note(`音效「${r.data.label}」已加入素材库（${r.data.name}）`);
  } finally {
    sfxBusy.value = '';
  }
}

// ===== 音效链（整片，对标商用软件的"音频效果"面板）=====
/** 当前音效链（直接读工程，不用本地副本 —— 与智能体改的同一份） */
const audioFx = computed<string[]>(() => project.value?.audioFx || []);

function audioFxLabel(id: string): string { return AUDIO_EFFECTS.find((e) => e.id === id)?.label || id; }

/**
 * 添加音效。
 * ★ 上限 4 个：音效叠加过多会互相污染（降噪→变声→混响→再降噪，听感反而更差），
 *   后端也有同样的闸门，这里提前拦并说明原因，避免用户加到第 5 个才被拒。
 */
async function onPickAudioFx(e: Event) {
  const id = (e.target as HTMLSelectElement).value;
  if (!id) return;
  if (audioFx.value.includes(id)) { note('该音效已在链中（拖动顺序暂不支持，先移除再加）'); return; }
  if (audioFx.value.length >= 4) { note('音效最多串联 4 个：叠加过多会互相污染，听感反而更差'); return; }
  await setAudioFx([...audioFx.value, id]);
}

async function removeAudioFx(i: number) {
  const next = audioFx.value.slice();
  next.splice(i, 1);
  await setAudioFx(next);
}

async function clearAudioFx() {
  await setAudioFx([]);
}

/** 落盘音效链（走工程保存，与智能体的 set_audio_fx 同一字段）。 */
async function setAudioFx(fx: string[]) {
  pendingLabel.value = '修改音效链';
  if (!project.value) return;
  if (fx.length) project.value.audioFx = fx; else delete project.value.audioFx;
  dirty.value = true;
  await save();
  // 音效影响听感但不影响画面，所以不刷新预览帧（避免无谓开销）
  note(fx.length ? `音效链：${fx.map(audioFxLabel).join(' → ')}` : '已清除音效链');
}

/** 形状/抠像标签（面板徽标展示用）。 */
function shapeLabelOf(id: string): string { return MASK_SHAPES.find((m) => m.id === id)?.label || id; }
function keyLabelOf(id: string): string { return MASK_KEYS.find((m) => m.id === id)?.label || id; }

function transitionLabelOf(id: string): string { return TRANSITIONS.find((t) => t.id === id)?.label || id; }
function fxLabelOf(id: string): string { return FX_EFFECTS.find((e) => e.id === id)?.label || id; }
/** 选了转场但时长还是默认值时给个合理值（不同转场的舒服时长不同）。 */
function syncTransitionDuration() {
  if (clipPatch.transitionType && !clipPatch.transitionDuration) clipPatch.transitionDuration = 0.8;
}
/** 卡片点选转场（原 select 的 @change 语义保留：选完补齐默认时长）。 */
function pickTransition(id: string) {
  clipPatch.transitionType = id;
  syncTransitionDuration();
}
function clearClipTransition() { clipPatch.transitionType = ''; }

/** 选形状：与抠像互斥（色键优先，选了形状就清抠像）。 */
function pickMaskShape(id: string) {
  clipPatch.maskShape = clipPatch.maskShape === id ? '' : id;
  if (clipPatch.maskShape) clipPatch.maskKey = '';
}
/** 选抠像：与形状互斥。 */
function pickMaskKey(id: string) {
  clipPatch.maskKey = clipPatch.maskKey === id ? '' : id;
  if (clipPatch.maskKey) clipPatch.maskShape = '';
}
/** 清除蒙版（只改本地态，"应用"后才落盘）。 */
function clearClipMask() {
  clipPatch.maskShape = '';
  clipPatch.maskKey = '';
}

// ===== P1-4 蒙版增强：蒙版关键帧 + 钢笔路径 =====
const maskKfOpen = ref(false);
const pathEditorOpen = ref(false);
const pathEditorPts = ref<Array<{ x: number; y: number }>>([]);
const pathEditorSmooth = ref(true);
const pathCanvas = ref<HTMLCanvasElement | null>(null);

/** 在播放头处给蒙版打一个关键帧（沿用当前大小/偏移作为初值）。 */
function addMaskKf() {
  if (!selectedClip.value) { note('先选中一个片段'); return; }
  const frac = playheadFractionInSelectedClip();
  if (frac == null) { note('无法定位播放头（素材时长未知）'); return; }
  const list = clipPatch.maskKfs;
  const near = list.find((k) => Math.abs(k.t - frac) < 0.02);
  if (near) {
    Object.assign(near, { scale: clipPatch.maskScale, offsetX: clipPatch.maskOffsetX, offsetY: clipPatch.maskOffsetY });
    note(`已更新 ${frac.toFixed(2)} 处的蒙版关键帧`);
  } else {
    list.push({
      t: Number(frac.toFixed(3)), scale: clipPatch.maskScale,
      offsetX: clipPatch.maskOffsetX, offsetY: clipPatch.maskOffsetY,
    });
    list.sort((a, b) => a.t - b.t);
    note(`已在播放头（${frac.toFixed(2)}）打蒙版关键帧（至少两个点才生效）`);
  }
}

async function openPathEditor() {
  if (!selectedClip.value) { note('先选中一个片段'); return; }
  pathEditorPts.value = (clipPatch.maskPath || []).map((p) => ({ ...p }));
  pathEditorSmooth.value = clipPatch.maskPathSmooth !== false;
  pathEditorOpen.value = true;
  await nextTick();
  drawPathEditor();
}

/** 画布尺寸按工程画幅走（点坐标是归一化的，换画幅不漂）。 */
function pathCanvasSize(): { cw: number; ch: number } {
  const [w, h] = (outSize.value || '1080x1920').split('x').map(Number);
  const cw = 360;
  const ch = Math.max(120, Math.round(cw * (h || 1920) / (w || 1080)));
  return { cw, ch };
}

/** 画当前预览帧 + 已点的锚点/折线（smooth 仅影响实际渲染，这里用折线近似预览）。 */
function drawPathEditor() {
  const cv = pathCanvas.value;
  if (!cv) return;
  const { cw, ch } = pathCanvasSize();
  cv.width = cw;
  cv.height = ch;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const drawPoints = () => {
    const pts = pathEditorPts.value;
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,86,86,0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x * cw, p.y * ch) : ctx.moveTo(p.x * cw, p.y * ch)));
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,86,86,0.15)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x * cw, p.y * ch, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, cw, ch);
  const src = liveFrameUrl.value;
  if (!src) { drawPoints(); return; }
  const img = new Image();
  img.onload = () => { ctx.drawImage(img, 0, 0, cw, ch); drawPoints(); };
  img.onerror = () => drawPoints();
  img.src = src;
}

function onPathClick(e: MouseEvent) {
  const cv = pathCanvas.value;
  if (!cv) return;
  const r = cv.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  pathEditorPts.value.push({ x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) });
  drawPathEditor();
}

function undoPathPoint() {
  pathEditorPts.value.pop();
  drawPathEditor();
}

function clearPathPoints() {
  pathEditorPts.value = [];
  drawPathEditor();
}

function applyPathMask() {
  if (!selectedClip.value) return;
  if (pathEditorPts.value.length < 3) { note('至少需要 3 个锚点'); return; }
  clipPatch.maskShape = 'path';
  clipPatch.maskKey = '';
  clipPatch.maskPath = pathEditorPts.value.map((p) => ({ ...p }));
  clipPatch.maskPathSmooth = pathEditorSmooth.value;
  pathEditorOpen.value = false;
  note('路径已写入，点「应用片段参数」生效');
}

/**
 * 套用字幕样式模板。
 * ★ 只覆盖模板里写了的字段（其余保留用户自己的设置）—— 全量覆盖会把用户
 *   已调好的时间/文案也重置，那是"点了模板就丢东西"的糟糕体验。
 */
function applyTextStyle(s: TextStylePreset) {
  const st = s.style;
  if (st.fontSizePx != null) textPatch.fontSizePx = st.fontSizePx;
  if (st.color) textPatch.color = st.color;
  if (st.outlineColor) textPatch.outlineColor = st.outlineColor;
  if (st.outlinePx != null) textPatch.outlinePx = st.outlinePx;
  if (st.position) textPatch.position = st.position;
  textPatch.safeArea = !!st.safeArea;
  if (st.animation) textPatch.animation = st.animation;
  // 底板色（textPatch.backColor）留给后端 backColor 字段；空串=无底板
  textPatch.backColor = st.backColor || '';
  // P1-2 排版：模板是"成套观感"，字形/字距/行距/花字底板一律按模板重置
  textPatch.bold = !!st.bold;
  textPatch.italic = !!st.italic;
  textPatch.letterSpacingPx = st.letterSpacingPx ?? 0;
  textPatch.lineSpacingPx = st.lineSpacingPx ?? 0;
  textPatch.plateColor = st.plateColor || '';
  textPatch.platePaddingPx = st.platePaddingPx ?? 18;
  note(`已套用样式「${s.label}」，点「应用字幕参数」生效`);
}

/** 卡片网格回调：按 id 找模板再套用（保持与旧按钮同一套逻辑）。 */
function applyTextStyleById(id: string) {
  const s = TEXT_STYLES.find((x) => x.id === id);
  if (s) applyTextStyle(s);
}

/** 手动调节一键复位（只改面板值，点"应用片段参数"才落盘）。 */
function resetAdjust() {
  clipPatch.adjBrightness = 0;
  clipPatch.adjContrast = 1;
  clipPatch.adjSaturation = 1;
  clipPatch.adjTemperature = 0;
  clipPatch.adjSharpness = 0;
  clipPatch.adjVignette = 0;
}

/** 基础美颜一键复位（同样只改面板值，点"应用片段参数"才落盘）。 */
function resetBeauty() {
  clipPatch.beautySmooth = 0;
  clipPatch.beautyWhiten = 0;
}

async function applyClipPatch() {
  pendingLabel.value = '修改片段参数';
  const c = selectedClip.value;
  if (!c) return;
  const clean = <T,>(v: T): T | undefined =>
    v === undefined || v === null || v === ('' as unknown as T) || Number.isNaN(v as unknown as number) ? undefined : v;
  c.trimStart = clean(clipPatch.trimStart);
  c.trimEnd = clean(clipPatch.trimEnd);
  const sp = Number(clipPatch.speed);
  // 曲线变速与恒定倍速互斥：勾了曲线就不写 speed（服务端也是这个口径）
  if (clipPatch.speedCurveOn) {
    delete c.speed;
    const clampSp = (v: number) => Number(Math.max(0.25, Math.min(4, Number(v) || 1)).toFixed(3));
    c.speedCurve = [
      { t: 0, speed: clampSp(clipPatch.spStart) },
      { t: 0.5, speed: clampSp(clipPatch.spMid) },
      { t: 1, speed: clampSp(clipPatch.spEnd) },
    ];
  } else {
    delete c.speedCurve;
    if (Number.isFinite(sp) && Math.abs(sp - 1) > 0.001) c.speed = sp; else delete c.speed;
  }
  const vol = Number(clipPatch.volume);
  if (Number.isFinite(vol) && Math.abs(vol - 1) > 0.001) c.volume = vol; else delete c.volume;
  // P1-7 升降调：0 半音不写字段（半音取整，与滑杆 step=1 一致）
  const pv = Math.max(-12, Math.min(12, Math.round(Number(clipPatch.pitch) || 0)));
  if (pv) c.pitch = pv; else delete c.pitch;
  c.fadeIn = clean(clipPatch.fadeIn);
  c.fadeOut = clean(clipPatch.fadeOut);
  if (clipPatch.colorPreset) c.colorPreset = clipPatch.colorPreset; else delete c.colorPreset;
  // 预设强度：1 = 全量 → 不写字段
  const cs = Number(clipPatch.colorStrength);
  if (Number.isFinite(cs) && Math.abs(cs - 1) > 0.001) c.colorStrength = Math.max(0, Math.min(1, cs));
  else delete c.colorStrength;
  // P1-5 3D LUT：只收 .cube；强度 1 不写字段（与后端 normalizeLut 同口径）
  const lutFile = String(clipPatch.lutFile || '').trim();
  if (lutFile && /\.cube$/i.test(lutFile)) {
    const lsRaw = Number(clipPatch.lutStrength);
    const ls = Number.isFinite(lsRaw) ? Math.max(0, Math.min(1, lsRaw)) : 1;
    c.lut = { file: lutFile, ...(Math.abs(ls - 1) > 0.001 ? { strength: Number(ls.toFixed(3)) } : {}) };
  } else delete c.lut;
  // P1-6 HSL：只写非零色带（与后端 normalizeHsl 同口径）
  const bands = clipPatch.hslBands.filter((b) => b.hue || b.saturation || b.lightness);
  if (bands.length) {
    c.hsl = {
      bands: bands.map((b) => ({
        color: b.color,
        ...(b.hue ? { hue: Number(b.hue.toFixed(1)) } : {}),
        ...(b.saturation ? { saturation: Number(b.saturation.toFixed(1)) } : {}),
        ...(b.lightness ? { lightness: Number(b.lightness.toFixed(1)) } : {}),
      })),
    };
  } else delete c.hsl;
  // 手动调节：只写偏离默认值的项（工程文件要能一眼看出调了什么）
  const adj = {
    ...(Math.abs(clipPatch.adjBrightness) > 0.001 ? { brightness: clipPatch.adjBrightness } : {}),
    ...(Math.abs(clipPatch.adjContrast - 1) > 0.001 ? { contrast: clipPatch.adjContrast } : {}),
    ...(Math.abs(clipPatch.adjSaturation - 1) > 0.001 ? { saturation: clipPatch.adjSaturation } : {}),
    ...(Math.abs(clipPatch.adjTemperature) > 0.001 ? { temperature: clipPatch.adjTemperature } : {}),
    ...(clipPatch.adjSharpness > 0.001 ? { sharpness: clipPatch.adjSharpness } : {}),
    ...(clipPatch.adjVignette > 0.001 ? { vignette: clipPatch.adjVignette } : {}),
  };
  if (Object.keys(adj).length) c.adjust = adj; else delete c.adjust;
  // 基础美颜（非 AI，全画面）：两项都 0 → 不写字段（滤镜串与未设置时完全一致）
  const bty = {
    ...(clipPatch.beautySmooth > 0.001 ? { smooth: Number(Math.min(1, clipPatch.beautySmooth).toFixed(3)) } : {}),
    ...(clipPatch.beautyWhiten > 0.001 ? { whiten: Number(Math.min(1, clipPatch.beautyWhiten).toFixed(3)) } : {}),
  };
  if (Object.keys(bty).length) c.beauty = bty; else delete c.beauty;
  if (clipPatch.fx) c.fx = clipPatch.fx; else delete c.fx;
  // 特效参数：只写偏离默认值的键（键与范围以注册表为准，UI 不自己兜底）
  if (clipPatch.fx) {
    const fp: Record<string, number> = {};
    for (const d of fxParamsOf(clipPatch.fx)) {
      const v = Number(clipPatch.fxParams?.[d.key]);
      if (!Number.isFinite(v)) continue;
      const clamped = Math.max(d.min, Math.min(d.max, v));
      if (Math.abs(clamped - d.default) > 1e-6) fp[d.key] = Number(clamped.toFixed(4));
    }
    if (Object.keys(fp).length) c.fxParams = fp; else delete c.fxParams;
  } else delete c.fxParams;
  // 方向：0/'' 都是"不处理"，不写字段（避免工程里堆无意义配置）
  const rot = Number(clipPatch.rotate);
  if (rot === 90 || rot === 180 || rot === 270) c.rotate = rot; else delete c.rotate;
  if (clipPatch.flip) c.flip = clipPatch.flip; else delete c.flip;
  if (clipPatch.reverse) c.reverse = true; else delete c.reverse;
  // 图片段：运镜与持续时长。★ 视频段不写 kenburns —— 写了会被渲染当成"图片"走 zoompan
  if (c.kenburns || /\.(png|jpe?g|webp|gif|bmp)$/i.test(c.file)) {
    c.kenburns = {
      direction: clipPatch.kenburnsDir,
      duration: Math.max(0.5, Math.min(60, Number(clipPatch.kenburnsDuration) || 6)),
    };
  }
  // 蒙版：形状与抠像至少给一个才写；都要清空时删字段
  const shape = String(clipPatch.maskShape || '').trim();
  const key = String(clipPatch.maskKey || '').trim();
  const isPath = shape === 'path';
  const pathPoints = (clipPatch.maskPath || []).map((p) => ({ x: Number(p.x.toFixed(4)), y: Number(p.y.toFixed(4)) }));
  const hasPath = isPath && pathPoints.length >= 3;
  const hasShape = !!shape && shape !== 'none' && !isPath;
  const hasKey = key && key !== 'none';
  if (hasShape || hasKey || hasPath) {
    c.mask = {
      ...(hasShape ? { shape } : {}),
      ...(hasKey ? { key } : {}),
      ...(hasShape ? {
        scale: clipPatch.maskScale, offsetX: clipPatch.maskOffsetX, offsetY: clipPatch.maskOffsetY, feather: clipPatch.maskFeather,
        ...(shape === 'linear' ? { angle: clipPatch.maskAngle, position: clipPatch.maskPosition } : {}),
        ...(clipPatch.maskKfs?.length >= 2 ? { keyframes: clipPatch.maskKfs.map((k) => ({ ...k })) } : {}),
      } : {}),
      ...(hasPath ? { path: { ...(clipPatch.maskPathSmooth ? { smooth: true } : {}), points: pathPoints } } : {}),
    };
  } else delete c.mask;
  // 智能抠像（P2-1）：开关关掉就删字段；开启时空对象也代表启用（与后端 normalizeMatte 同口径）
  if (clipPatch.matteOn) {
    const bg = clipPatch.matteBackground;
    const color = /^#[0-9a-fA-F]{6}$/.test(clipPatch.matteColor) ? clipPatch.matteColor.toUpperCase() : '';
    const feather = Math.max(0, Math.min(20, Math.round(Number(clipPatch.matteFeather) || 0)));
    const fps = Math.max(5, Math.min(15, Math.round(Number(clipPatch.matteFps) || 10)));
    c.matte = {
      ...(bg !== 'black' ? { background: bg } : {}),
      ...(bg === 'green' && color && color !== '#00FF00' ? { color } : {}),
      ...(feather > 0 ? { feather } : {}),
      ...(Math.abs(fps - 10) > 0.001 ? { fps } : {}),
      ...(clipPatch.matteModel ? { model: clipPatch.matteModel } : {}),
    };
  } else delete c.matte;
  // 转场：第一段没有"前一段"→ 不写（写了也是无效配置，渲染时会忽略）
  const i = selectedClipIndex.value;
  if (clipPatch.transitionType && i > 0) {
    c.transition = { type: clipPatch.transitionType, duration: clipPatch.transitionDuration };
  } else delete c.transition;
  // 裁剪：四项全缺省视为未裁剪（与后端 normalizeCrop 的"全画幅=无裁剪"同口径）
  const cropped = clipPatch.cropW < 0.999 || clipPatch.cropH < 0.999 || clipPatch.cropX > 0.001 || clipPatch.cropY > 0.001;
  if (cropped) {
    c.crop = {
      x: Math.max(0, Math.min(0.9, clipPatch.cropX)),
      y: Math.max(0, Math.min(0.9, clipPatch.cropY)),
      w: Math.max(0.1, Math.min(1, clipPatch.cropW)),
      h: Math.max(0.1, Math.min(1, clipPatch.cropH)),
    };
  } else delete c.crop;
  if (c.trimStart != null && c.trimEnd != null && !(c.trimEnd > c.trimStart)) {
    note('裁剪区间无效：终点必须大于起点');
    return;
  }
  dirty.value = true; await save();
  note('片段参数已应用');
}

/** 清除画面裁剪（恢复全画幅，需点「应用片段参数」生效）。 */
function clearClipCrop() {
  clipPatch.cropX = 0; clipPatch.cropY = 0; clipPatch.cropW = 1; clipPatch.cropH = 1;
}

// ===== 关键帧动画（打点式：播放头定位 → 打点 → 改数值 → 应用） =====

/**
 * 播放头在选中片段内的位置（比例 0~1）。
 * ★ 分割/移动等既有一致口径（segSeconds 累计起点），复用同一套换算，不另写一份。
 */
function playheadFractionInSelectedClip(): number | null {
  const i = selectedClipIndex.value;
  const c = selectedClip.value;
  if (i < 0 || !c) return null;
  let cursor = 0;
  for (let k = 0; k < i; k++) cursor += segSeconds(clips.value[k]);
  const dur = segSeconds(c);
  if (dur <= 0) return null;
  return Math.max(0, Math.min(1, (playhead.value - cursor) / dur));
}

/** 在播放头处给选中片段打一个关键帧（默认缩放 1.3，之后在列表里改数值）。 */
async function addKeyframeAtPlayhead() {
  const c = selectedClip.value;
  if (!c || !project.value) { note('先选中一个片段'); return; }
  const frac = playheadFractionInSelectedClip();
  if (frac == null) { note('无法定位播放头（素材时长未知）'); return; }
  pendingLabel.value = '打关键帧';
  if (!c.keyframes) c.keyframes = [];
  // 同一位置（±0.02）已有帧 → 覆盖，不叠加
  const near = c.keyframes.find((k) => Math.abs(k.t - frac) < 0.02);
  if (near) { near.scale = near.scale ?? 1.3; note(`已更新 ${frac.toFixed(2)} 处的关键帧`); }
  else { c.keyframes.push({ t: Number(frac.toFixed(3)), scale: 1.3 }); c.keyframes.sort((a, b) => a.t - b.t); note(`已在播放头（${frac.toFixed(2)}）打关键帧`); }
  dirty.value = true; await save();
}

async function removeKeyframe(i: number) {
  const c = selectedClip.value;
  if (!c || !project.value || !c.keyframes) return;
  pendingLabel.value = '删关键帧';
  c.keyframes.splice(i, 1);
  if (!c.keyframes.length) delete c.keyframes;
  dirty.value = true; await save();
}

async function clearKeyframes() {
  const c = selectedClip.value;
  if (!c || !project.value) return;
  pendingLabel.value = '清空关键帧';
  delete c.keyframes;
  dirty.value = true; await save();
  note('已清空关键帧');
}

/** 关键帧数值在列表里直接 v-model 改，点应用统一落盘（避免拖一下存一次）。 */
async function applyKeyframes() {
  const c = selectedClip.value;
  if (!c || !project.value) return;
  pendingLabel.value = '改关键帧';
  if (c.keyframes) {
    c.keyframes = c.keyframes
      .map((k) => ({ ...k, t: Math.max(0, Math.min(1, k.t || 0)) }))
      .sort((a, b) => a.t - b.t)
      .map((k, i, arr) => {
        const next: NonNullable<typeof c.keyframes>[number] = { ...k };
        // 空串（下拉的"线性"）不落盘；最后一点没有"下一点"，缓动无意义
        if (!next.ease) delete next.ease;
        if (i === arr.length - 1) delete next.ease;
        if (next.ease !== 'bezier') delete next.bezier;
        return next;
      });
  }
  dirty.value = true; await save();
  note('关键帧已应用');
}

/** 一键把所有关键帧之间的过渡设成同一种缓动（最后一点跳过）。 */
async function applyEaseToAll(ease: 'linear' | 'in' | 'out' | 'inout') {
  const c = selectedClip.value;
  if (!c?.keyframes?.length) return;
  pendingLabel.value = '套用缓动';
  c.keyframes.forEach((k, i) => {
    if (i < c.keyframes!.length - 1) k.ease = ease;
  });
  dirty.value = true; await save();
  const label = { linear: '匀速', in: '缓入', out: '缓出', inout: '缓入缓出' }[ease];
  note(`已把 ${Math.max(0, c.keyframes.length - 1)} 段过渡设为${label}`);
}

async function applyTextPatch() {
  pendingLabel.value = '修改字幕';
  const t = selectedText.value;
  if (!t) return;
  if (!textPatch.text.trim()) { note('字幕文本不能为空'); return; }
  if (!(textPatch.end > textPatch.start)) { note('字幕终点必须大于起点'); return; }
  t.text = textPatch.text.trim();
  t.start = Number(textPatch.start.toFixed(3));
  t.end = Number(textPatch.end.toFixed(3));
  t.fontSizePx = textPatch.fontSizePx || 88;
  t.outlinePx = Math.max(0, Math.min(60, Number(textPatch.outlinePx) || 12));
  if (textPatch.backColor) t.backColor = textPatch.backColor; else delete t.backColor;
  if (textPatch.animation) t.animation = textPatch.animation; else delete t.animation;
  if (textPatch.animation === 'slide') t.slideDirection = textPatch.slideDirection as ClipText['slideDirection'];
  else delete t.slideDirection;
  t.position = (textPatch.position as ClipText['position']) || 'bottom';
  if (textPatch.color) t.color = textPatch.color;
  if (textPatch.outlineColor) t.outlineColor = textPatch.outlineColor;
  if (textPatch.safeArea) t.safeArea = true; else delete t.safeArea;
  // P1-2 排版：0/空 = 删字段（老工程仍然走 SRT 路径，观感不变）
  if (textPatch.fontFamily) t.fontFamily = textPatch.fontFamily; else delete t.fontFamily;
  const ls = Math.max(0, Math.min(100, Number(textPatch.letterSpacingPx) || 0));
  if (ls > 0) t.letterSpacingPx = ls; else delete t.letterSpacingPx;
  const ln = Math.max(0, Math.min(200, Number(textPatch.lineSpacingPx) || 0));
  if (ln > 0) t.lineSpacingPx = ln; else delete t.lineSpacingPx;
  if (textPatch.bold) t.bold = true; else delete t.bold;
  if (textPatch.italic) t.italic = true; else delete t.italic;
  if (textPatch.plateColor) {
    t.plateColor = textPatch.plateColor;
    t.platePaddingPx = Math.max(4, Math.min(80, Math.round(Number(textPatch.platePaddingPx) || 18)));
  } else {
    delete t.plateColor;
    delete t.platePaddingPx;
  }
  // 文字层变换（P0-2b）：关掉 = 删字段 → 回到原来的 SRT 渲染路径（老工程观感不变）
  if (textPatch.tfOn) {
    const tf: NonNullable<ClipText['transform']> = {
      ...(Math.abs(textPatch.tfX) > 0.0001 ? { x: Number(textPatch.tfX.toFixed(4)) } : {}),
      ...(Math.abs(textPatch.tfY) > 0.0001 ? { y: Number(textPatch.tfY.toFixed(4)) } : {}),
      ...(Math.abs(textPatch.tfScale - 1) > 0.0001 ? { scale: Number(textPatch.tfScale.toFixed(4)) } : {}),
      ...(Math.abs(textPatch.tfRotation) > 0.0001 ? { rotation: Number(textPatch.tfRotation.toFixed(1)) } : {}),
      ...(textPatch.tfOpacity < 0.999 ? { opacity: Number(textPatch.tfOpacity.toFixed(3)) } : {}),
    };
    if (Object.keys(tf).length) t.transform = tf; else delete t.transform;
  } else {
    delete t.transform;
  }
  dirty.value = true; await save();
  note('字幕已更新');
}

/** 在播放头处分割选中片段（播放头是成片时间 → 换算成该段内的相对时间）。 */
async function splitAtPlayhead() {
  pendingLabel.value = '分割片段';
  const i = selectedClipIndex.value;
  const c = selectedClip.value;
  if (i < 0 || !c || !project.value) return;
  let cursor = 0;
  for (let k = 0; k < i; k++) cursor += segSeconds(clips.value[k]);
  const offset = playhead.value - cursor;
  const dur = segSeconds(c);
  if (!(offset > 0.15 && offset < dur - 0.15)) { note('播放头不在片段内部，无法分割'); return; }
  const ts = c.trimStart ?? 0;
  const cut = ts + offset * (c.speed ?? 1);
  const rest: ClipSegment = { ...c, id: nextClipId(), trimStart: Number(cut.toFixed(3)) };
  c.trimEnd = Number(cut.toFixed(3));
  project.value.clips.splice(i + 1, 0, rest);
  dirty.value = true; await save();
  note(`已在 ${playhead.value.toFixed(2)}s 分割`);
}

/**
 * 成片时间 t 处切分（若落在某段内部）。
 * ★ 与 splitAtPlayhead 同一套换算：段内偏移 × speed 才是素材内时间。
 */
function splitAtTimelineTime(t: number): boolean {
  const list = clips.value;
  let cursor = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const dur = segSeconds(c);
    if (t > cursor + 0.15 && t < cursor + dur - 0.15) {
      const cut = (c.trimStart ?? 0) + (t - cursor) * (c.speed ?? 1);
      const rest: ClipSegment = { ...c, id: nextClipId(), trimStart: Number(cut.toFixed(3)) };
      c.trimEnd = Number(cut.toFixed(3));
      list.splice(i + 1, 0, rest);
      return true;
    }
    cursor += dur;
  }
  return false;
}

/**
 * 智能踩点：分析 BGM（或选中片段）的节拍，在成片时间轴上按节拍切分。
 *
 * ★★★ 为什么做（2026-10-21 用户：「向剪映靠齐…AI 一键能力」）：
 *   卡点剪辑是短视频最高频的诉求，手动对拍要反复拖播放头。这里一次分析 + 批量切分，
 *   切完用户再删/调段即可（比"自动生成整片"可控得多）。
 * ★ 节拍点来自服务端能量突变检测（services/clip-beats），**没有明显节拍就不切** ——
 *   硬凑的点会让片子变成一堆碎段。
 */
const beatRunning = ref(false);
/**
 * 「一句话成片」：把需求交给剪辑师智能体（不自己造一条自动剪辑流水线）。
 * ★ 为什么是"交给智能体"而不是本地规则：模型已经挂了 clip_project / media_* 全套工具，
 *   真正缺的是**入口**——用户不知道可以对着右栏说话。按钮只是把可发现性补上，
 *   并带上当前工程规格（时长/画幅），避免它问一堆已知信息。
 */
async function askAgentOneShot() {
  await ensureConversation();
  rightTab.value = 'chat';
  const total = Math.round(estTotal.value);
  const spec = `${outSize.value}@${outFps.value}fps`;
  chat.input.value =
    `把当前剪辑工程做成一条完整成片（规格 ${spec}${total > 0 ? `，素材总长约 ${total} 秒` : ''}）。` +
    `先 clip_project op=get 看现有素材与片段，然后：按内容重排/裁剪、加合适的转场与调色、` +
    `需要时用 api_srt_generate 或 ASR 加字幕，最后 op=render preview=true 出预览档。` +
    `每步说一句你在做什么，最后只回文件路径与时长。`;
  await chat.send();
}

// ===== AI 配乐（本地合成器）=====
const musicDialog = ref(false);
const musicStyle = ref<'gentle' | 'lofi' | 'pop' | 'epic' | 'edm'>('gentle');
const musicBpm = ref(96);
const musicSec = ref(30);
const musicDesc = ref('');
const musicLyrics = ref('');

function openMusicDialog() {
  // 时长默认对齐当前工程（用户不用自己算），风格/BPM 给常见值
  const total = Math.round(estTotal.value);
  musicSec.value = total > 3 ? Math.min(300, total) : 30;
  musicBpm.value = 96;
  musicStyle.value = 'gentle';
  musicDesc.value = '';
  musicLyrics.value = '';
  musicDialog.value = true;
}

/**
 * 交给剪辑师智能体去写乐谱并调用 music_compose。
 * ★ 为什么不在前端直接算音符：音乐决策（和弦/旋律/气质）是模型该做的事，
 *   前端只负责收参数、算 bars（算术）并把约束说清楚。
 */
async function composeMusicWithAgent() {
  musicDialog.value = false;
  await ensureConversation();
  rightTab.value = 'chat';
  const bpm = Math.max(60, Math.min(180, Math.round(Number(musicBpm.value) || 96)));
  const sec = Math.max(5, Math.min(300, Math.round(Number(musicSec.value) || 30)));
  const bars = Math.max(1, Math.min(64, Math.round((sec * bpm) / 60 / 4)));
  const desc = musicDesc.value.trim();
  const lyrics = musicLyrics.value.trim().replace(/\s*\n+\s*/g, ' / ');
  chat.input.value =
    `用 music_compose 给当前工程配一段 BGM：风格 ${musicStyle.value}，BPM ${bpm}，约 ${sec} 秒（bars=${bars}，4/4 拍）。` +
    `${desc ? `情绪/配器：${desc}。` : ''}` +
    (lyrics
      ? `歌词：${lyrics}。请为每个字补上无声调拼音（py）并写进 lyrics 数组（每字一个音，start/len 以拍计），` +
        `旋律用五声音阶为主、句尾拖长；这是本地合成人声，音色偏机器人，不是真人。`
      : `你先自己定 2~4 个和弦循环写进 chords；需要记忆点时补 melody（音名 + 拍数，起点以拍为单位）。`) +
    `生成后把返回的 file 用 clip_project op=set_bgm 挂到 BGM 轨（volume 0.25；有旁白就 duck=true），` +
    `最后只回 BPM、时长与文件路径。`;
  await chat.send();
}

async function splitAtBeats() {
  await ensureConversation();
  const p = project.value;
  if (!p || !p.clips.length) { note('还没有片段可切'); return; }
  const src = p.bgm?.file || selectedClip.value?.audioFile || selectedClip.value?.file || '';
  if (!src) { note('请先设置 BGM 或选中一段素材'); return; }

  beatRunning.value = true;
  try {
    const r = await api.post<{ ok: boolean; beats: number[]; bpm: number; duration: number; note?: string }>('/plugin/clip-mode/beats', {
      conversationId: convId.value, path: src,
    });
    if ('error' in r) { note(`节拍分析失败：${r.error}`); return; }
    const d = r.data as { ok?: boolean; beats?: number[]; bpm?: number; note?: string; error?: string };
    if (d.error) { note(`节拍分析失败：${d.error}`); return; }
    const beats = Array.isArray(d.beats) ? d.beats : [];
    if (!beats.length) { note(d.note || '没检测到明显节拍，未做切分'); return; }

    // 节拍时间 → 成片时间：BGM 从 0 开始；片段音频则要按该段起点/速度换算
    let toTimeline = (t: number) => t;
    if (p.bgm?.file !== src) {
      let cursor = 0;
      for (const c of p.clips) {
        const dur = segSeconds(c);
        if (c.file === src || c.audioFile === src) {
          const seg = cursor, ts = c.trimStart ?? 0, sp = c.speed ?? 1;
          toTimeline = (t: number) => seg + (t - ts) / sp;
          break;
        }
        cursor += dur;
      }
    }

    const MAX_SPLIT = 100;
    const times = beats.map(toTimeline).filter((t) => Number.isFinite(t) && t > 0).slice(0, MAX_SPLIT);
    let made = 0;
    for (const t of times) if (splitAtTimelineTime(t)) made++;
    if (!made) { note(`检测到 ${beats.length} 个节拍（约 ${d.bpm || '?'} BPM），但都落在段边界附近，无需切分`); return; }
    dirty.value = true;
    await save();
    scheduleFrameFetch(120);
    note(`已按节拍切分 ${made} 处（约 ${d.bpm || '?'} BPM${beats.length > MAX_SPLIT ? `，只取前 ${MAX_SPLIT} 个点` : ''}）`);
  } finally {
    beatRunning.value = false;
  }
}

/**
 * 在播放头处加一条字幕。
 *
 * ★ 为什么必须要有（此前的真缺口）：字幕轨此前**只有删除按钮**，新增全靠对话让剪辑师做 ——
 *   用户手动剪到某个镜头想说"这句加个字幕"时，UI 里没有任何入口。
 *   手动剪辑与对话剪辑是**双驱动**设计，两条路都得能用，否则等于少了半个功能。
 * ★ 默认时长 2s 并按句尾夹住：字幕越过成片结尾会在渲染时被静默截断/不显示（不报错）。
 */
async function addTextAtPlayhead() {
  pendingLabel.value = '添加字幕';
  await ensureConversation();
  const p = ensureProject();
  const total = estTotal.value;
  const start = Math.max(0, Math.min(playhead.value, Math.max(0, total - 0.5)));
  const end = Math.min(total, start + 2);
  if (!(end > start)) { note('播放头已在片尾，无法在此添加字幕'); return; }
  const item: ClipText = { id: nextTextId(), text: '新字幕', start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), position: 'bottom' };
  p.texts.push(item);
  dirty.value = true;
  await save();
  selectText(item.id);
  rightTab.value = 'inspector';
  note(`已在 ${start.toFixed(2)}s 添加字幕，右侧可改文案`);
}

// ===== 语音转字幕（本地 whisper.cpp）=====
//
// ★ 为什么在工作台里加这个（2026-10-08）：ASR 后端（media_asr_transcribe / whisper.cpp）
//   此前只能从**对话**触发。剪辑时"素材只有音频想自动打轴"却没有入口 = 能力有了、用不上。
// ★ 为什么不上传云端：用户拍板本地 whisper.cpp（隐私/离线/无按量计费）。
// ★ 依赖缺失时**原样展示服务端的指引**（含手动放置目录），不自己编文案 ——
//   服务端比前端清楚"到底缺二进制还是模型、该放哪个目录"。
const asrRunning = ref(false);
const asrModel = ref('small');   // base 快 / small 准（默认）/ medium 最准但慢
/** 智能剪口播（P2-5）进行中 */
const talkingCutting = ref(false);
/** 字幕转配音（P1-8）：TTS 合成中 */
const ttsRunning = ref(false);
/** 智能竖屏（P2-4）：人脸抽检 + 裁切中 */
const reframing = ref(false);
/** 智能竖屏模式：static=静态中位（默认，旧行为）；track=动态人脸跟随（写 crop.track） */
const reframeMode = ref<'static' | 'track'>('static');

// ===== 多机位（P2 MVP）=====
// ★ S5：声音对齐 + 激活角度投影进主轨，同时保留各机位只读角度参考轨。
const multicamOpen = ref(false);
const multicamRunning = ref(false);
const multicamError = ref('');
const multicamFiles = ref<string[]>([]);
const multicamSwitchEvery = ref(3);
/** 切点跟节拍（P2）：先分析第 1 个机位的音频；失败会由服务端回退等间隔并给 warning */
const multicamSwitchOnBeat = ref(false);
const multicamDuration = ref<number | null>(null);
const multicamStart = ref<number | null>(null);
/** 已有多机位组（手动切换）：选中组 + 每个槽位的机位下标 */
const selectedMulticamGroupId = ref('');
const multicamSlotAngles = ref<number[]>([]);
const multicamRebuilding = ref(false);
const multicamRebuildError = ref('');
/** 切点条：当前组的组内切点（秒）；拖动中只改本地，松手才提交 */
const multicamBoundaries = ref<number[]>([]);
const multicamCutBarRef = ref<HTMLElement | null>(null);
const multicamDragIndex = ref(-1);
/** 切点条上被点选的切点（0 基）；「删切点」只作用于它 */
const multicamSelectedCutIndex = ref(-1);
/** 拖拽前的边界快照：失败时回滚 */
let multicamDragSnapshot: number[] = [];
let multicamDragMoved = false;
/** 与服务端同口径：切点离组首/组尾 0.25s，相邻至少 0.5s */
const MC_CUT_EDGE_SEC = 0.25;
const MC_CUT_MIN_GAP_SEC = 0.5;
const multicamGroups = computed(() => project.value?.multicamGroups || []);
const selectedMulticamGroup = computed(
  () => multicamGroups.value.find((g) => g.id === selectedMulticamGroupId.value) || null,
);
/** 切点条的各段（用于实时显示拖动后的区间长度） */
const multicamSegments = computed(() => {
  const g = selectedMulticamGroup.value;
  const dur = Number(g?.groupDurationSec) || 0;
  const edges = [0, ...multicamBoundaries.value, dur];
  return edges.slice(0, -1).map((start, i) => ({
    start,
    end: edges[i + 1],
    len: Math.max(0.01, edges[i + 1] - start),
  }));
});
/** 可作为机位的视频素材（与 isVideo 同口径） */
const multicamCandidates = computed(() => files.value.filter((f) => isVideo(f)));

function openMulticam() {
  multicamError.value = '';
  multicamFiles.value = [];
  multicamSwitchEvery.value = 3;
  multicamSwitchOnBeat.value = false;
  multicamDuration.value = null;
  multicamStart.value = null;
  selectedMulticamGroupId.value = '';
  multicamSlotAngles.value = [];
  multicamRebuildError.value = '';
  multicamOpen.value = true;
}

function openMulticamForTrack(track: UiTrack) {
  const groupId = String(track.multicamGroupId || '');
  if (!groupId) return;
  openMulticam();
  selectMulticamGroup(groupId);
  const angle = Number(track.multicamAngleIndex);
  if (Number.isInteger(angle) && angle >= 0) {
    multicamSlotAngles.value = multicamSlotAngles.value.map(() => angle);
  }
}

async function activateMulticamAngle(angle: number) {
  const group = selectedMulticamGroup.value;
  if (!group || !Number.isInteger(angle) || angle < 0 || angle >= group.files.length) return;
  multicamSlotAngles.value = multicamSlotAngles.value.map(() => angle);
  await applyMulticamSlots();
}

/**
 * 提交多机位：服务端对齐 → 规划 → 生成片段 → 插入主轨。
 * ★ 与智能体走同一个 add_multicam（路由是薄壳），避免 UI/模型两套实现漂移。
 */
async function runMulticam() {
  if (!convId.value) { multicamError.value = '还没有会话'; return; }
  if (multicamFiles.value.length < 2) { multicamError.value = '至少勾选 2 个机位视频'; return; }
  multicamRunning.value = true;
  multicamError.value = '';
  pendingLabel.value = '多机位对齐与生成';
  try {
    type McResp = {
      ok?: boolean; error?: string; note?: string; segments?: number; angles?: number;
      groupDurationSec?: number; offsetSec?: number[]; warnings?: string[]; beatDriven?: boolean;
    };
    const body: Record<string, unknown> = {
      conversationId: convId.value,
      files: [...multicamFiles.value],
      switchEvery: Number(multicamSwitchEvery.value) || 3,
    };
    if (multicamSwitchOnBeat.value) body.switchOnBeat = true;
    if (multicamDuration.value != null && Number(multicamDuration.value) > 0) body.duration = Number(multicamDuration.value);
    if (multicamStart.value != null && Number.isFinite(Number(multicamStart.value))) body.start = Number(multicamStart.value);

    const r = await api.post<McResp>('/plugin/clip-mode/multicam', body) as { data?: McResp; error?: string };
    if ('error' in r && r.error) { multicamError.value = String(r.error); return; }
    const d = r.data;
    if (!d?.ok) { multicamError.value = d?.error || '多机位生成失败'; return; }

    // 片段 id 全变（新增一批），清掉选中避免属性面板指向幽灵片段
    selectedClipId.value = '';
    await reloadAll();
    const offs = (d.offsetSec || []).map((v, i) => `机位${i + 1}:${v}s`).join('，');
    // 节拍失败/过滤等警告原样展示（服务端已写成可读中文），不在这里截断。
    const warn = d.warnings?.length ? `；警告：${d.warnings.join('；')}` : '';
    const beat = d.beatDriven ? '；切点跟节拍' : '';
    note(`多机位：${d.segments ?? 0} 段，${d.angles ?? multicamFiles.value.length} 个机位，组时长 ${d.groupDurationSec ?? '?'}s${beat}；对齐偏移 ${offs}${warn}`);
    multicamOpen.value = false;
    multicamFiles.value = [];
  } catch (e) {
    multicamError.value = e instanceof Error ? e.message : String(e);
  } finally {
    multicamRunning.value = false;
    pendingLabel.value = '';
  }
}

/**
 * 选中一个多机位组：把已保存的 slotAngles 读进按钮态。
 * 槽位数：跟节拍组 = 边界数+1；等间隔组 = ceil(组时长 / 每段)（与 server 的 multicamSlotCount 同口径）。
 */
function selectMulticamGroup(id: string) {
  const g = multicamGroups.value.find((x) => x.id === id);
  multicamRebuildError.value = '';
  selectedMulticamGroupId.value = g ? id : '';
  multicamDragIndex.value = -1;
  multicamSelectedCutIndex.value = -1;
  if (!g) { multicamSlotAngles.value = []; multicamBoundaries.value = []; return; }
  const boundaries = Array.isArray(g.slotBoundariesSec) ? g.slotBoundariesSec : [];
  const count = boundaries.length
    ? boundaries.length + 1
    : Math.max(1, Math.ceil(g.groupDurationSec / g.slotSec - 1e-9));
  multicamSlotAngles.value = Array.from({ length: count }, (_, i) => {
    const a = Number(g.slotAngles?.[i]);
    return Number.isInteger(a) && a >= 0 && a < g.files.length ? a : 0;
  });
  initMulticamBoundaries(g, count);
}

/**
 * 选中组时初始化切点条：
 * · 已有 slotBoundariesSec → 直接用；
 * · 等间隔组（无边界）→ 按 slotSec 生成初始边界（最后一段可短于 slotSec），再允许拖动。
 */
function initMulticamBoundaries(g: MulticamGroup, slotCount: number) {
  const existing = Array.isArray(g.slotBoundariesSec)
    ? g.slotBoundariesSec.map((n) => Number(n)).filter((n) => Number.isFinite(n))
    : [];
  if (existing.length) { multicamBoundaries.value = [...existing]; return; }
  const dur = Number(g.groupDurationSec) || 0;
  const slot = Number(g.slotSec) || 0;
  const out: number[] = [];
  if (dur > MC_CUT_EDGE_SEC * 2 && slot > 0) {
    for (let t = slot; t < dur - MC_CUT_EDGE_SEC && out.length < 200; t += slot) {
      const b = Number(t.toFixed(3));
      if (b >= MC_CUT_EDGE_SEC) out.push(b);
    }
  }
  // 边界数必须等于槽位数-1（与服务端重建的槽位校验同口径）
  multicamBoundaries.value = out.slice(0, Math.max(0, slotCount - 1));
}

/** 切点在条上的百分比位置 */
function multicamBoundaryPct(b: number): string {
  const dur = Number(selectedMulticamGroup.value?.groupDurationSec) || 0;
  if (!(dur > 0)) return '0%';
  return `${Math.min(100, Math.max(0, (Number(b) / dur) * 100))}%`;
}

function startMulticamBoundaryDrag(index: number, e: PointerEvent) {
  if (multicamRebuilding.value || multicamDragIndex.value >= 0) return;
  multicamDragIndex.value = index;
  multicamSelectedCutIndex.value = index;
  multicamDragSnapshot = [...multicamBoundaries.value];
  multicamDragMoved = false;
  multicamRebuildError.value = '';
  const el = e.currentTarget as HTMLElement | null;
  try { el?.setPointerCapture?.(e.pointerId); } catch { /* 不支持捕获时退回 window 监听 */ }
  window.addEventListener('pointermove', onMulticamBoundaryMove);
  window.addEventListener('pointerup', endMulticamBoundaryDrag);
  e.preventDefault();
}

/** 拖动中只改本地位置：夹在两侧邻居的最小间隔内（与服务端同口径，前端先夹）。 */
function onMulticamBoundaryMove(e: PointerEvent) {
  const i = multicamDragIndex.value;
  if (i < 0) return;
  const bar = multicamCutBarRef.value;
  const g = selectedMulticamGroup.value;
  if (!bar || !g) return;
  const rect = bar.getBoundingClientRect();
  const dur = Number(g.groupDurationSec) || 0;
  if (rect.width <= 0 || !(dur > 0)) return;
  const list = multicamBoundaries.value;
  const lo = i > 0 ? list[i - 1] + MC_CUT_MIN_GAP_SEC : MC_CUT_EDGE_SEC;
  const hi = i < list.length - 1 ? list[i + 1] - MC_CUT_MIN_GAP_SEC : dur - MC_CUT_EDGE_SEC;
  if (hi < lo) return;
  const raw = ((e.clientX - rect.left) / rect.width) * dur;
  const b = Number(Math.min(hi, Math.max(lo, raw)).toFixed(3));
  if (b === list[i]) return;
  const next = [...list];
  next[i] = b;
  multicamBoundaries.value = next;
  multicamDragMoved = true;
}

async function endMulticamBoundaryDrag() {
  window.removeEventListener('pointermove', onMulticamBoundaryMove);
  window.removeEventListener('pointerup', endMulticamBoundaryDrag);
  const i = multicamDragIndex.value;
  multicamDragIndex.value = -1;
  const g = selectedMulticamGroup.value;
  if (i < 0 || !g || !multicamDragMoved) return;
  multicamDragMoved = false;
  await submitMulticamBoundaries(g.id, [...multicamBoundaries.value], multicamDragSnapshot);
}

/**
 * 提交新切点：服务端规整 → 更新组 → 原地重建（id/组时长/其他图层不变）。
 * ★ 失败原样展示服务端错误并回滚本地把手位置。
 */
async function submitMulticamBoundaries(
  groupId: string,
  boundaries: number[],
  snapshot: number[],
  nextSlotAngles?: number[],
  slotSnapshot?: number[],
) {
  if (!convId.value) {
    multicamRebuildError.value = '还没有会话';
    multicamBoundaries.value = snapshot;
    if (slotSnapshot) multicamSlotAngles.value = [...slotSnapshot];
    return;
  }
  multicamRebuilding.value = true;
  multicamRebuildError.value = '';
  pendingLabel.value = '按切点重建';
  try {
    type BoundariesResp = {
      ok?: boolean; error?: string; note?: string; segments?: number;
      boundaries?: number[]; slotAngles?: number[]; warnings?: string[];
    };
    const slotsToSend = nextSlotAngles ? [...nextSlotAngles] : [...multicamSlotAngles.value];
    const r = await api.post<BoundariesResp>('/plugin/clip-mode/multicam/boundaries', {
      conversationId: convId.value,
      groupId,
      boundariesSec: boundaries,
      slotAngles: slotsToSend,
    }) as { data?: BoundariesResp; error?: string };
    if ('error' in r && r.error) {
      multicamRebuildError.value = String(r.error);
      multicamBoundaries.value = snapshot;
      if (slotSnapshot) multicamSlotAngles.value = [...slotSnapshot];
      return;
    }
    const d = r.data;
    if (!d?.ok) {
      multicamRebuildError.value = d?.error || '切点重建失败';
      multicamBoundaries.value = snapshot;
      if (slotSnapshot) multicamSlotAngles.value = [...slotSnapshot];
      return;
    }
    await reloadAll();
    // 从落盘结果重读（服务端可能规整过切点）
    selectMulticamGroup(groupId);
    const warn = d.warnings?.length ? `；警告：${d.warnings.join('；')}` : '';
    note(`${d.note || `已按切点重建 ${d.segments ?? 0} 段`}${warn}`);
  } catch (e) {
    multicamRebuildError.value = e instanceof Error ? e.message : String(e);
    multicamBoundaries.value = snapshot;
    if (slotSnapshot) multicamSlotAngles.value = [...slotSnapshot];
  } finally {
    multicamRebuilding.value = false;
    pendingLabel.value = '';
  }
}

/**
 * 加切点：在最长那一段的中点插入。
 * ★ 前端与 `insertMulticamBoundary` 同口径（最长槽位中点、新槽位 = 左槽机位+1），
 *   服务端 `applyMulticamBoundaries` 会再 normalize 并原地重建；失败原样展示服务端错误。
 */
async function addMulticamBoundary() {
  const g = selectedMulticamGroup.value;
  if (!g || multicamRebuilding.value) return;
  const dur = Number(g.groupDurationSec);
  const angleCount = g.files.length;
  if (!(dur > MC_CUT_EDGE_SEC * 2) || angleCount < 1) {
    multicamRebuildError.value = '组时长或机位数量无效，无法添加切点';
    return;
  }
  const boundarySnapshot = [...multicamBoundaries.value];
  const slotSnapshot = [...multicamSlotAngles.value];
  const edges = [0, ...boundarySnapshot, dur];
  let longest = 0;
  for (let i = 1; i < edges.length - 1; i++) {
    if (edges[i + 1] - edges[i] > edges[longest + 1] - edges[longest] + 1e-9) longest = i;
  }
  const mid = Number(((edges[longest] + edges[longest + 1]) / 2).toFixed(3));
  const boundaries = [...boundarySnapshot];
  boundaries.splice(longest, 0, mid);
  const leftAngle = Number(multicamSlotAngles.value[longest]);
  const newAngle = (Number.isInteger(leftAngle) && leftAngle >= 0 ? leftAngle + 1 : 1) % angleCount;
  const nextSlots = [...multicamSlotAngles.value];
  nextSlots.splice(longest + 1, 0, newAngle);
  multicamBoundaries.value = boundaries;
  multicamSlotAngles.value = nextSlots;
  multicamSelectedCutIndex.value = -1;
  await submitMulticamBoundaries(g.id, boundaries, boundarySnapshot, nextSlots, slotSnapshot);
}

/**
 * 删切点：删掉选中的切点，左右两段合并、保留左侧机位。
 * ★ 与服务端 `removeMulticamBoundary` 同口径；失败原样展示服务端错误并回滚。
 */
async function removeSelectedMulticamBoundary() {
  const g = selectedMulticamGroup.value;
  const idx = multicamSelectedCutIndex.value;
  if (!g || multicamRebuilding.value) return;
  if (!Number.isInteger(idx) || idx < 0 || idx >= multicamBoundaries.value.length) {
    multicamRebuildError.value = '先在切点条上点选一个切点，再删除';
    return;
  }
  if (multicamBoundaries.value.length <= 1) {
    multicamRebuildError.value = '至少要保留一个切点（再删组内只剩一个槽位）';
    return;
  }
  const boundarySnapshot = [...multicamBoundaries.value];
  const slotSnapshot = [...multicamSlotAngles.value];
  const boundaries = boundarySnapshot.filter((_, i) => i !== idx);
  const nextSlots = slotSnapshot.filter((_, i) => i !== idx + 1);
  multicamBoundaries.value = boundaries;
  multicamSlotAngles.value = nextSlots;
  multicamSelectedCutIndex.value = -1;
  await submitMulticamBoundaries(g.id, boundaries, boundarySnapshot, nextSlots, slotSnapshot);
}

/** 组列表副标题：跟节拍组显示切点数，等间隔组显示每段时长。 */
function multicamGroupModeLabel(g: MulticamGroup): string {
  const boundaries = Array.isArray(g.slotBoundariesSec) ? g.slotBoundariesSec : [];
  return boundaries.length ? `切点跟节拍（${g.groupDurationSec}s 内 ${boundaries.length} 刀）` : `每段 ${g.slotSec}s`;
}

function cycleMulticamSlot(index: number) {
  const g = selectedMulticamGroup.value;
  if (!g || g.files.length < 2) return;
  multicamSlotAngles.value = multicamSlotAngles.value.map((a, i) =>
    i === index ? (a + 1) % g.files.length : a,
  );
}

/**
 * 应用槽位切换：服务端原地重建组内片段（id 与组时长不变），成功后重读工程。
 * ★ 失败原样展示服务端错误（片段被删/不再连续等只有服务端知道）。
 */
async function applyMulticamSlots() {
  const g = selectedMulticamGroup.value;
  if (!convId.value) { multicamRebuildError.value = '还没有会话'; return; }
  if (!g) { multicamRebuildError.value = '先选择一个多机位组'; return; }
  multicamRebuilding.value = true;
  multicamRebuildError.value = '';
  pendingLabel.value = '多机位切换';
  try {
    type RebuildResp = { ok?: boolean; error?: string; note?: string; segments?: number; groupId?: string };
    const r = await api.post<RebuildResp>('/plugin/clip-mode/multicam/rebuild', {
      conversationId: convId.value,
      groupId: g.id,
      slotAngles: [...multicamSlotAngles.value],
    }) as { data?: RebuildResp; error?: string };
    if ('error' in r && r.error) { multicamRebuildError.value = String(r.error); return; }
    const d = r.data;
    if (!d?.ok) { multicamRebuildError.value = d?.error || '多机位切换失败'; return; }
    await reloadAll();
    note(d.note || `多机位已按槽位重建 ${d.segments ?? 0} 段`);
  } catch (e) {
    multicamRebuildError.value = e instanceof Error ? e.message : String(e);
  } finally {
    multicamRebuilding.value = false;
    pendingLabel.value = '';
  }
}

/**
 * 字幕转配音：把**选中的字幕**读成配音，按字幕起点放进音频轨，时长以合成结果为准。
 * ★ 与 ASR 对称：ASR 是"语音→字幕"，这里是"字幕→语音"；
 *   服务端走 clip_project 的 add_tts（合成+量时长是 IO，属于执行器独有 op）。
 */
async function ttsSelectedText() {
  const t = selectedText.value;
  if (!t) { note('先选中一条字幕（要读出来的那句）'); return; }
  if (!convId.value) { note('还没有会话'); return; }
  ttsRunning.value = true;
  pendingLabel.value = '字幕转配音';
  try {
    type TtsResp = { ok?: boolean; note?: string; error?: string };
    // ★ 解包口径与 ASR 一致：成功时 r.data 就是接口返回体本身；失败时是 { error }
    const r = await api.post<TtsResp>('/plugin/clip-mode/tts', {
      conversationId: convId.value, text: t.text, start: t.start,
    }) as { data?: TtsResp; error?: string };
    if ('error' in r && r.error) { note(`配音失败：${String(r.error)}`); return; }
    const d = r.data;
    if (!d?.ok) { note(`配音失败：${d?.error || '未知错误'}`); return; }
    await reloadAll();
    note(d.note || '配音已放进音频轨');
  } catch (e) {
    note(`配音失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    ttsRunning.value = false;
  }
}

// ===== 剪辑配方（P1-11）=====
interface RecipeParamDef {
  key: string; label: string; type: 'string' | 'number' | 'boolean';
  required?: boolean; default?: string | number | boolean; desc?: string;
}
interface RecipeItem { id: string; name: string; desc: string; builtin?: boolean; steps: number; params: RecipeParamDef[] }

const recipeOpen = ref(false);
const recipeList = ref<RecipeItem[]>([]);
const recipeParams = reactive<Record<string, Record<string, unknown>>>({});
const recipeApplying = ref('');

/** 打开配方抽屉：拉清单并把每个参数填上默认值（必填项没默认值就留空，套用时服务端会报缺哪个）。 */
async function openRecipes() {
  if (!convId.value) { note('还没有会话'); return; }
  const r = await api.get<{ recipes: RecipeItem[]; warnings?: string[] }>('/plugin/clip-mode/recipes');
  if ('error' in r) { note(`读取配方失败：${String(r.error)}`); return; }
  const list: RecipeItem[] = Array.isArray(r.data?.recipes) ? r.data.recipes : [];
  recipeList.value = list;
  for (const it of list) {
    const bag: Record<string, unknown> = {};
    for (const p of it.params || []) {
      bag[p.key] = p.default !== undefined ? p.default : (p.type === 'boolean' ? false : p.type === 'number' ? 0 : '');
    }
    recipeParams[it.id] = bag;
  }
  recipeOpen.value = true;
}

async function applyRecipeUi(rec: RecipeItem) {
  recipeApplying.value = rec.id;
  pendingLabel.value = `套用配方 ${rec.name}`;
  try {
    const r = await api.post<{ ok?: boolean; note?: string; error?: string }>('/plugin/clip-mode/recipe/apply', {
      conversationId: convId.value, recipe: rec.id, params: recipeParams[rec.id] || {},
    }) as { data?: { ok?: boolean; note?: string; error?: string }; error?: string };
    if ('error' in r && r.error) { note(`套用失败：${String(r.error)}`); return; }
    if (!r.data?.ok) { note(`套用失败：${r.data?.error || '未知错误'}`); return; }
    recipeOpen.value = false;
    await reloadAll();
    note(r.data.note || '配方已套用');
  } catch (e) {
    note(`套用失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    recipeApplying.value = '';
  }
}

async function runAsrOnSelected() {
  const clip = selectedClip.value;
  if (!clip) { note('先在时间轴上选中一个片段（要识别它的语音）'); return; }
  const src = (clip as { src?: string; path?: string }).src || (clip as { path?: string }).path || '';
  if (!src) { note('该片段没有可识别的源文件'); return; }
  await ensureConversation();
  asrRunning.value = true;
  pendingLabel.value = '语音识别中（本地）';
  try {
    type AsrCue = { text: string; start: number; end: number };
    // ★ 解包口径对齐 /clip/probe：apiFetch 已把响应解包成 `{ data: <接口 data 字段> }`，
    //   所以 r.data 就是 cues 数组本身（**不能再写 r.data.data**，会拿到 undefined）。
    //   失败时返回 `{ error }` → 先判 `'error' in r`，避免把错误当成功处理。
    const r = await api.post<AsrCue[]>('/plugin/clip-mode/asr', {
      conversationId: convId.value, path: src, model: asrModel.value,
    }) as { data?: AsrCue[]; model?: string; requestedModel?: string; error?: string };
    if ('error' in r && r.error) {
      // 服务端已给出可执行指引（含手动放置目录），原样转达
      note(String((r as { error?: string }).error || '语音识别失败'));
      return;
    }
    const cues: AsrCue[] = Array.isArray(r.data) ? r.data : [];
    if (!cues.length) { note('未识别到语音内容，可换 medium 模型或确认音频'); return; }
    const p = ensureProject();
    // ★ 片段在时间轴上的**起点偏移**：ASR 时间轴是相对音频文件的，
    //   而字幕要落在成片时间轴上 → 必须加上该片段的起始位置（否则整体前移）
    const offset = Number((clip as { start?: number }).start || 0);
    const added: ClipText[] = cues.map((c) => ({
      id: nextTextId(),
      text: c.text,
      start: Number((offset + c.start).toFixed(3)),
      end: Number((offset + c.end).toFixed(3)),
      position: 'bottom',
    }));
    p.texts.push(...added);
    dirty.value = true;
    await save();
    selectText(added[0].id);
    rightTab.value = 'inspector';
    // 如实告知实际用的模型（请求 small 但本机只有 base 时服务端会自动降级）
    const usedModel = (r as { model?: string }).model || asrModel.value;
    const fellBack = usedModel !== asrModel.value;
    note(
      `已识别 ${added.length} 条字幕（模型 ${usedModel}${fellBack ? `，${asrModel.value} 未装已自动降级` : ''}），右侧可逐条改文案与时间`,
    );
  } catch (e: unknown) {
    note(e instanceof Error ? e.message : String(e));
  } finally {
    asrRunning.value = false;
    pendingLabel.value = '';
  }
}

// ===== 智能剪口播（P2-5）=====
/**
 * 识别选中片段的口播，自动删静音/语气词并切段；字幕/画中画等图层在服务端随剪辑前移。
 * ★ 为什么一步到位（不先弹确认）：切完可用 Ctrl+Z 整条撤销，而"先看计划再确认"要再跑一遍
 *   识别（几十秒）才看得到结果 —— 对高频操作不划算。服务端保留 apply=false 的口子。
 */
async function talkingCutSelected() {
  const clip = selectedClip.value;
  if (!clip) { note('先在时间轴上选中一个口播片段'); return; }
  if (!convId.value) { note('还没有会话'); return; }
  talkingCutting.value = true;
  pendingLabel.value = '智能剪口播';
  try {
    type CutResp = {
      ok?: boolean; applied?: boolean; note?: string; error?: string;
      cuts?: unknown[]; removedSec?: number; segments?: number; droppedLayers?: number;
    };
    const r = await api.post<CutResp>('/plugin/clip-mode/talking-cut', {
      conversationId: convId.value, clipId: clip.id, model: asrModel.value,
    }) as { data?: CutResp; error?: string };
    if ('error' in r && r.error) { note(String(r.error)); return; }
    const d = r.data;
    if (!d?.ok) { note(d?.error || '智能剪口播失败'); return; }
    if (!d.applied) { note(d.note || '没有检测到可剪的静音'); return; }
    // 片段被切成多段，原 id 已不存在 → 清掉选中，避免属性面板指向幽灵片段
    selectedClipId.value = '';
    await reloadAll();
    const dropped = d.droppedLayers ? `，随剪辑移除 ${d.droppedLayers} 个图层` : '';
    note(`智能剪口播：切掉 ${d.cuts?.length ?? 0} 处静音/语气词，共 ${Number(d.removedSec ?? 0).toFixed(1)}s，分成 ${d.segments ?? 0} 段${dropped}（可 Ctrl+Z 撤销）`);
  } catch (e: unknown) {
    note(`智能剪口播失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    talkingCutting.value = false;
    pendingLabel.value = '';
  }
}

// ===== 智能竖屏重构（P2-4：静态居中人脸 / 动态跟随）=====
/**
 * 抽样检测人脸 → 静态取中位中心，或动态生成平滑轨迹 → 写进 crop。
 *
 * ★ 文案必须诚实：两者都**不是 AI 跟踪**（Haar 正脸抽样）；动态跟随只是把抽样点
 *   平滑后交给 ffmpeg crop 表达式逐帧移动窗口，侧脸/遮挡会漏检。
 * ★ 会覆盖手动裁剪：已有 crop 时先 confirm（用户手动调的构图不该被一次点击抹掉）。
 * ★ 成功后 reloadAll() 再重新 selectClip：reload 不会自动刷新 clipPatch，
 *   不重选的话右侧裁剪滑杆还显示旧值（看起来像"没生效"）。
 */
async function reframeVerticalSelected() {
  const clip = selectedClip.value;
  if (!clip) { note('先在时间轴上选中一个视频片段'); return; }
  if (!convId.value) { note('还没有会话'); return; }
  if (clip.kenburns) { note('图片/定格片段没有可检测的人脸（智能竖屏只支持视频段）'); return; }
  const mode = reframeMode.value;
  const overwriteMsg = mode === 'track'
    ? '动态跟随后会覆盖该片段已有的裁剪。\n\n跟随人脸移动裁切（非 AI 跟踪），侧脸可能漏检；可撤销。继续？'
    : '该片段已有手动裁剪，智能竖屏会覆盖它。继续？';
  if (clip.crop && !window.confirm(overwriteMsg)) return;
  reframing.value = true;
  pendingLabel.value = mode === 'track' ? '智能竖屏（动态跟随）' : '智能竖屏（人脸检测）';
  try {
    type ReframeResp = {
      ok?: boolean; error?: string; note?: string; warning?: string;
      faces?: unknown[]; confidence?: number; mode?: 'static' | 'track'; trackPoints?: number;
      crop?: { x: number; y: number; w: number; h: number; track?: Array<{ t: number; x: number; y: number }> } | null;
    };
    const r = await api.post<ReframeResp>('/plugin/clip-mode/reframe-vertical', {
      conversationId: convId.value, clipId: clip.id, targetAspect: '9:16', mode,
    }) as { data?: ReframeResp; error?: string };
    if ('error' in r && r.error) { note(String(r.error)); return; }
    const d = r.data;
    if (!d?.ok) { note(d?.error || '智能竖屏失败'); return; }
    await reloadAll();
    selectClip(clip.id);
    note(d.note || (d.warning ? `已裁切（${d.warning}）` : '已写入人脸居中裁切'));
  } catch (e: unknown) {
    note(`智能竖屏失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    reframing.value = false;
    pendingLabel.value = '';
  }
}

// ===== 智能抠像（P2-1：运行时探测 + 模型下载 + 片段 matte）=====
// ★ 下载必须由用户**显式点击**触发（不静默自动下载）；失败展示每个源的原因与手动放置路径。
// ★ 抠像效果以导出/代理为准：实时单帧预览（/frame）不做抠像。
type MattePresetInfo = {
  id: string; label: string; fileHint: string; inputSize: number;
  mean: number[]; std: number[]; channelOrder: string; approxSizeMB: number;
};
type MatteProbeInfo = {
  ok: boolean; python: string; modelId: string; modelPath: string;
  preset: MattePresetInfo | null; guidance: string[]; onnxruntime: string;
};
type MatteSourceInfo = { url: string; label: string; region: 'intl' | 'cn' };
type MatteModelInfo = {
  id: string; label: string; fileHint: string; approxSizeMB: number; sizeBytes: number;
  license: string; note: string; installed: boolean; installedBytes: number;
  sources: MatteSourceInfo[]; downloadable: boolean; manualOnly: boolean;
};
type MatteInstallResp = {
  ok: boolean; model?: string; sourceUsed?: string; bytes?: number; alreadyInstalled?: boolean;
  error?: string; manualPath?: string; guidance?: string[];
  attempts?: Array<{ source: MatteSourceInfo; error: string }>;
};

const matteProbing = ref(false);
const matteInfo = ref<MatteProbeInfo | null>(null);
const matteModels = ref<MatteModelInfo[]>([]);
const matteSelectedModel = ref('');
const matteDownloading = ref(false);
const matteDownloadNote = ref('');
const mattePanelExpanded = ref(false);
const mattePanelSummary = computed(() => {
  if (matteProbing.value) return '检测中…';
  if (!matteInfo.value) return '未检测';
  return matteInfo.value.ok ? '可用' : '未就绪';
});
const installedMatteModels = computed(() => matteModels.value.filter((m) => m.installed));
const matteDownloadTarget = computed(() => {
  if (!matteModels.value.length) return null;
  const picked = matteModels.value.find((m) => m.id === matteSelectedModel.value && m.downloadable);
  return picked || matteModels.value.find((m) => m.downloadable) || null;
});

function matteBgLabel(bg: string): string {
  return bg === 'white' ? '白底' : bg === 'green' ? '绿幕' : bg === 'blur' ? '模糊背景' : '黑底';
}

function matteProbeFailed(message: string): MatteProbeInfo {
  return {
    ok: false, python: '', modelId: '', modelPath: '', preset: null, onnxruntime: '',
    guidance: [`探测失败：${message}`],
  };
}

async function probeMatte() {
  if (matteProbing.value) return;
  matteProbing.value = true;
  try {
    const r = await api.get<MatteProbeInfo>('/plugin/clip-mode/matte/probe');
    if ('error' in r) { matteInfo.value = matteProbeFailed(String(r.error)); return; }
    matteInfo.value = r.data;
  } catch (e: unknown) {
    matteInfo.value = matteProbeFailed(e instanceof Error ? e.message : String(e));
  } finally {
    matteProbing.value = false;
  }
}

async function loadMatteModels() {
  try {
    const r = await api.get<{ ok: boolean; modelDir: string; models: MatteModelInfo[] }>('/plugin/clip-mode/matte/models');
    if ('error' in r) return;
    matteModels.value = r.data.models || [];
    if (!matteSelectedModel.value) {
      matteSelectedModel.value = matteModels.value.find((m) => !m.installed && m.downloadable)?.id
        || matteModels.value.find((m) => m.downloadable)?.id || '';
    }
  } catch { /* 清单加载失败不影响探测结果 */ }
}

/**
 * 下载模型（用户显式触发）。成功后重新探测运行时并刷新清单；
 * 失败时把各源摘要与手动放置路径原样展示（不静默）。
 */
async function downloadMatteModel() {
  const target = matteDownloadTarget.value;
  if (!target || matteDownloading.value) return;
  matteDownloading.value = true;
  matteDownloadNote.value = `正在下载 ${target.label}…（按源顺序回退，失败会说明每个源）`;
  try {
    const r = await api.post<MatteInstallResp>('/plugin/clip-mode/matte/install', { id: target.id });
    if ('error' in r) {
      matteDownloadNote.value = `下载失败：${String(r.error)}`;
      return;
    }
    const d = r.data;
    if (!d.ok) {
      const lines = [d.error || '下载失败'];
      if (d.attempts?.length) lines.push(...d.attempts.map((a) => `· ${a.source.label}：${a.error}`));
      if (d.manualPath) lines.push(`手动放置路径：${d.manualPath}`);
      if (d.guidance?.length) lines.push(...d.guidance);
      matteDownloadNote.value = lines.join('\n');
      return;
    }
    matteDownloadNote.value = d.alreadyInstalled
      ? `模型已存在：${d.model}`
      : `下载完成：${d.model}（${Math.round((d.bytes || 0) / 1024 / 1024 * 10) / 10}MB，来源 ${d.sourceUsed || '未知'}）`;
    await Promise.all([probeMatte(), loadMatteModels()]);
  } catch (e: unknown) {
    matteDownloadNote.value = `下载失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    matteDownloading.value = false;
  }
}

// ===== 播放头 =====
function seek(sec: number) {
  playhead.value = Math.max(0, sec);
  if (videoEl.value && Number.isFinite(videoEl.value.duration)) {
    videoEl.value.currentTime = Math.min(playhead.value, videoEl.value.duration);
  }
  // 代理模式：跨段定位 → 直接换源（loadProxyForPlayhead 按新播放头定位段与偏移）；
  // 段内定位 → video 跳到段内偏移。不碰"将要被换掉的旧 video"的 currentTime。
  if (monitorMode.value === 'proxy' && proxySegIndex.value >= 0) {
    const loc = proxyLocate(playhead.value);
    if (loc && loc.idx !== proxySegIndex.value) {
      void loadProxyForPlayhead();
    } else if (proxyVideoEl.value && loc) {
      const off = Math.max(0, playhead.value - proxySegStart.value);
      const v = proxyVideoEl.value;
      if (Number.isFinite(v.duration) && v.duration > 0) {
        v.currentTime = Math.min(off, Math.max(0, v.duration - 0.05));
      }
    }
    syncProxyOverlayVideos();
  }
}
/**
 * 吸附（magnetic timeline）：把时间值吸到最近的**片段边界**上。
 *
 * ★ 为什么是"最基础"：手动拖到正好某段开头几乎做不到（差 0.03s 就会导致
 *   字幕与画面错位、转场对不齐）。商用软件默认都开吸附（剪映的"自动吸附"）。
 * ★ 阈值用**像素**而不是秒：用户感知的是"屏幕上的距离"，缩放不同档位下
 *   同样的秒数视觉距离差别很大，用秒做阈值会在大缩放下形同虚设。
 */
const SNAP_PX = 8;
/** 所有可吸附的时间点（成片时间轴）：每段的起点与终点。 */
function snapPoints(): number[] {
  const pts: number[] = [0];
  let acc = 0;
  for (const c of clips.value) {
    acc += segSeconds(c);
    pts.push(Number(acc.toFixed(3)));
  }
  return pts;
}
/** 把 t 吸到最近的吸附点（无命中则原样返回）。 */
function snapTime(t: number): number {
  const threshSec = SNAP_PX / pxPerSec.value;
  let best: number | null = null;
  let bestD = Infinity;
  for (const p of snapPoints()) {
    const d = Math.abs(p - t);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best != null && bestD <= threshSec ? best : t;
}

function seekFromEvent(e: MouseEvent) {
  const el = tlScroll.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.left + el.scrollLeft;
  // ★ 播放头定位也吸附（否则"拖到片段开头"永远差一点点，字幕/转场全对不齐）
  seek(snapTime(x / pxPerSec.value));
}
function startScrub(e: MouseEvent) {
  seekFromEvent(e);
  const move = (ev: MouseEvent) => seekFromEvent(ev);
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}
function onTimeUpdate() { playhead.value = videoEl.value?.currentTime || 0; }
function onLoadedMeta() { videoDur.value = videoEl.value?.duration || 0; }

// ===== 渲染（唯一出口是 clip_project 工具：不另开 UI 渲染通道）=====
// ===== 渲染队列（P1-9）=====
// 导出不再走"发一句话让智能体同步渲染"，而是入队后台跑、前端轮询状态 —— 期间可继续编辑。
interface RenderJob {
  id: string; title: string; status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  preview: boolean; createdAt: number; file?: string; error?: string; note?: string;
}
const queueOpen = ref(false);
const queueJobs = ref<RenderJob[]>([]);
let queueTimer: ReturnType<typeof setInterval> | null = null;
const activeJobCount = computed(() => queueJobs.value.filter((j) => j.status === 'queued' || j.status === 'running').length);

function queueStatusLabel(s: RenderJob['status']): string {
  return { queued: '排队中', running: '渲染中', done: '已完成', failed: '失败', canceled: '已取消' }[s];
}

async function refreshQueue() {
  if (!convId.value) return;
  const r = await api.get<{ jobs: RenderJob[] }>(`/plugin/clip-mode/render-queue?conversationId=${encodeURIComponent(convId.value)}`);
  if (!('error' in r)) queueJobs.value = r.data.jobs || [];
}

async function openQueue() {
  queueOpen.value = true;
  await refreshQueue();
  if (queueTimer) clearInterval(queueTimer);
  queueTimer = setInterval(() => { void refreshQueue(); }, 2000);
}

watch(queueOpen, (v) => {
  if (!v && queueTimer) { clearInterval(queueTimer); queueTimer = null; }
});

async function cancelJob(id: string) {
  await api.post('/plugin/clip-mode/render-queue/cancel', { id });
  await refreshQueue();
}

async function clearQueue() {
  await api.post('/plugin/clip-mode/render-queue/clear', { conversationId: convId.value });
  await refreshQueue();
}

/** 入队并返回 jobId；失败返回 null（错误已 note）。 */
async function enqueueRender(preview: boolean): Promise<string | null> {
  const r = await api.post<{ ok?: boolean; job?: { id: string } }>('/plugin/clip-mode/render-queue', {
    conversationId: convId.value,
    preview,
    quality: outputQuality.value,
  });
  if ('error' in r || !r.data?.job) {
    note(`加入渲染队列失败：${('error' in r && r.error) || '未知错误'}`);
    return null;
  }
  await refreshQueue();
  return r.data.job.id;
}

/** 轮询单个任务直到结束（最长约 15 分钟），期间保持"渲染中"状态。 */
async function pollJob(jobId: string) {
  for (let i = 0; i < 600; i++) {
    await new Promise((res) => setTimeout(res, 1500));
    await refreshQueue();
    const job = queueJobs.value.find((j) => j.id === jobId);
    if (!job) continue;
    if (job.status === 'done') {
      rendering.value = false;
      await loadFiles();
      note(`成片已生成：${job.file ? baseName(job.file) : '完成'}`);
      return;
    }
    if (job.status === 'failed') {
      rendering.value = false;
      note(`渲染失败：${job.error || '未知错误'}`);
      return;
    }
    if (job.status === 'canceled') {
      rendering.value = false;
      note('渲染任务已取消');
      return;
    }
  }
  rendering.value = false;
  note('渲染超时（任务仍在后台跑，可打开「队列」查看）');
}

async function render(preview: boolean) {
  if (!clipCount.value) { note('时间轴还没有片段'); return; }
  await ensureConversation();          // ★ 草稿态先建会话（渲染产物要落在会话目录）
  if (!convId.value) { note('无法创建会话，已中止'); return; }
  await save();
  rendering.value = true;
  note(preview ? '已加入渲染队列（预览档），后台渲染中…' : '已加入渲染队列，后台渲染中…');
  const jobId = await enqueueRender(preview);
  if (!jobId) { rendering.value = false; return; }
  // 不 await：让界面立刻可继续编辑
  void pollJob(jobId);
}

// ★ 播放头一动就取帧（这是"边剪辑边预览"的驱动核心）
watch(playhead, () => { scheduleFrameFetch(); });

// ★ 矢量图层：底图/模式/画幅/加载态变了 → 重新量画面框（量到才显示，避免先闪到错位置）
watch(
  () => [monitorMode.value, liveFrameUrl.value, proxyClipUrl.value, frameLoading.value, outSize.value],
  () => { void nextTick(() => measureStageBox()); },
);

// ★ 代理模式：播放头跨段 → 切到新段的代理（段内拖动不动，跨段才换源）
watch(playhead, () => {
  if (monitorMode.value !== 'proxy' || proxyAdvancing) return;
  const loc = proxyLocate(playhead.value);
  if (!loc) return;
  if (loc.idx !== proxySegIndex.value) void loadProxyForPlayhead();
});

// ★ 代理模式：工程内容变了 → 当前段指纹变 → 重取当前段代理（URL 的 v 变了强制穿透缓存）。
//   其余段未动，服务端按段指纹命中缓存，不受影响。
watch(
  () => [monitorMode.value, clipCount.value, project.value?.updatedAt || 0],
  ([mode, , ver], prev) => {
    if (mode !== 'proxy') return;
    const [prevMode, , prevVer] = prev || [mode, 0, 0];
    if (prevMode === mode && ver !== prevVer) loadProxyForPlayhead();
  },
);

// 工程内容变化（参数改了/加删段）→ 立刻刷新当前帧，让改动马上可见
watch(() => [clipCount.value, JSON.stringify(project.value?.clips?.map((c) => [c.colorPreset, c.fx, c.mask, c.speed, c.trimStart, c.trimEnd, c.fadeIn, c.fadeOut, c.mask]))], () => {
  if (monitorMode.value === 'live') scheduleFrameFetch(200);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('mousedown', onDocMouseDown, true);
  stopTimelineResize();
  if (playTimer) { clearInterval(playTimer); playTimer = null; }
  if (frameTimer) clearTimeout(frameTimer);
  if (sfxAudio) { sfxAudio.pause(); sfxAudio = null; }
  stopProxyClock();
  cleanupRecording();
  stageRO?.disconnect();
  stageRO = null;
  replaceFrameUrl('');
  proxySeq++;   // 作废在途请求（卸载后回来的响应不再写状态）
  proxyOverlayVideoEls.clear();
});

watch(() => chat.store.currentConvId, async () => {
  previewUrl.value = ''; videoDur.value = 0;
  proxyClipUrl.value = ''; proxySegIndex.value = -1; proxyError.value = '';
  proxyOverlayVideoEls.clear();
  await loadFiles();
  if (monitorMode.value === 'proxy') void loadProxyForPlayhead();
  await reload();
  // 自动打开了某个项目（点卡片/切会话）就进编辑视图；否则留在项目列表
  if (project.value) view.value = 'editor';
});

onMounted(async () => {
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('mousedown', onDocMouseDown, true);
  // ★ 舞台尺寸变化（窗口缩放/面板开合）→ 画面框跟着变，矢量层必须重新贴位
  if (typeof ResizeObserver !== 'undefined' && stageEl.value) {
    stageRO = new ResizeObserver(() => measureStageBox());
    stageRO.observe(stageEl.value);
  }
  await loadFiles();
  await reload();
  // ★ 进剪辑模式的第一屏是**项目列表**（剪映式草稿箱），不是空白时间轴：
  //   剪辑是产出型工作，用户首先要知道"手上有几个片子、各剪到哪了"。
  //   已有当前会话的工程（从别处带着会话进来）则直接进编辑视图，不做多余一跳。
  if (project.value) view.value = 'editor';
  await loadProjects();
  // 进编辑视图后立刻出一帧（否则监视器空白，用户会以为预览坏了）
  if (view.value === 'editor' && clipCount.value) scheduleFrameFetch(300);
  // 抠像运行时探测（P2-1）：不阻塞首屏；结果只读展示（可用/不可用 + 模型放置/下载）
  void probeMatte();
  void loadMatteModels();
});
</script>

<style scoped>
/* ★ flex:1 而不是 height:100% —— 上层 .main-content 是 flex 列容器，
   子元素写 height:100% 取不到父高，整页会缩成内容高度（上一版踩到）。 */
.clip-page { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; background: var(--el-bg-color-page, #f5f7fa); }

/* ===== 顶栏 ===== */
.cp-top { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: var(--el-bg-color); border-bottom: 1px solid var(--el-border-color-lighter); flex: 0 0 auto; min-height: 44px; }
.cp-compound-nav { display: flex; align-items: center; gap: 4px; min-height: 34px; padding: 3px 12px; background: color-mix(in srgb, var(--el-color-success-light-9) 65%, var(--el-bg-color)); border-bottom: 1px solid var(--el-border-color-lighter); flex: 0 0 auto; overflow-x: auto; }
.cp-compound-sep { color: var(--el-text-color-placeholder); font-size: 12px; }
.cp-compound-crumb { border: 0; background: transparent; color: var(--el-text-color-regular); font-size: 12px; cursor: pointer; padding: 2px 4px; white-space: nowrap; }
.cp-compound-crumb.current { color: var(--el-color-success-dark-2); font-weight: 600; }
.cp-compound-readonly { margin-left: auto; color: var(--el-text-color-secondary); font-size: 11px; white-space: nowrap; }
.cp-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; color: var(--el-text-color-secondary); }
.cp-name-input { width: 180px; flex: 0 1 180px; min-width: 90px; padding: 3px 8px; font-size: 13px; font-weight: 600; border: 1px solid transparent; border-radius: 4px; background: transparent; }
.cp-name-input:hover, .cp-name-input:focus { border-color: var(--el-border-color); background: var(--el-fill-color-blank); }
.cp-meta { font-size: 12px; white-space: nowrap; color: var(--el-text-color-secondary); }
.cp-spacer { flex: 1; min-width: 0; }
.cp-top-more-menu { display: flex; flex-direction: column; gap: 6px; }
.cp-top-more-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.cp-top-more-action { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--el-text-color-regular); font-size: 12px; text-align: left; cursor: pointer; }
.cp-top-more-action:hover:not(:disabled) { background: var(--el-fill-color-light); color: var(--el-color-primary); }
.cp-top-more-action:disabled { opacity: .45; cursor: not-allowed; }
.cp-top-more-action em { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-style: normal; font-size: 11px; color: var(--el-text-color-placeholder); }

/* ===== 主体三栏 ===== */
/* 剪映式骨架：上排素材/预览/属性，下排时间轴横跨整窗。 */
.cp-body { display: grid; grid-template-columns: var(--cp-left-w, 228px) minmax(0, 1fr) var(--cp-right-w, 360px); grid-template-rows: minmax(200px, 1fr) var(--cp-timeline-h, 300px); flex: 1; min-height: 0; overflow: hidden; }
.cp-left { position: relative; width: var(--cp-left-w, 228px); min-width: 0; grid-column: 1; grid-row: 1; display: flex; flex-direction: column; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; background: var(--el-bg-color); border-right: 1px solid var(--el-border-color-lighter); }
.cp-center { display: contents; min-width: 0; min-height: 0; }
.cp-right { position: relative; width: var(--cp-right-w, 360px); grid-column: 3; grid-row: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--el-bg-color); border-left: 1px solid var(--el-border-color-lighter); transition: width .18s ease; }
.cp-right.compact { width: 48px; flex: 0 0 48px; }
.cp-pane-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 12;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}
.cp-pane-resizer::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 3px;
  width: 2px;
  border-radius: 2px;
  background: transparent;
  transition: background .12s ease;
}
.cp-pane-resizer:hover::after,
.cp-pane-resizer:focus-visible::after { background: var(--el-color-primary); }
.cp-pane-resizer:focus-visible { outline: none; }
.cp-pane-resizer.is-left { right: -4px; }
.cp-pane-resizer.is-right { left: -4px; }
.cp-right-rail { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 5px; }
.cp-rail-btn { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 36px; min-height: 38px; padding: 4px 2px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: var(--el-text-color-secondary); font-size: 10px; cursor: pointer; }
.cp-rail-btn:hover { color: var(--el-color-primary); border-color: var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); }

.cp-panel-head { display: flex; align-items: center; gap: 6px; padding: 8px 10px 4px; font-size: 12px; font-weight: 600; color: var(--el-text-color-regular); flex: 0 0 auto; }
.cp-panel-head.sub { border-top: 1px solid var(--el-border-color-lighter); margin-top: 4px; }
.cp-collapsible-head { padding-right: 6px; }
.cp-collapse-trigger { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; padding: 2px 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.cp-collapse-trigger:focus-visible { outline: 2px solid var(--el-color-primary-light-5); outline-offset: 2px; border-radius: 3px; }
.cp-collapse-status { margin-left: auto; padding: 1px 5px; border-radius: 3px; background: var(--el-fill-color); color: var(--el-text-color-placeholder); font-size: 10px; font-weight: 400; white-space: nowrap; }
.cp-collapse-status.ok { background: var(--el-color-success-light-9); color: var(--el-color-success); }
.cp-collapse-status.bad { background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.cp-count { font-weight: 400; color: var(--el-text-color-secondary); }
.cp-input { margin: 0 10px 6px; padding: 4px 8px; font-size: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; flex: 0 0 auto; }

/* 素材网格 */
.cp-media { flex: 0 0 auto; min-height: 120px; max-height: 260px; overflow: auto; padding: 0 8px 8px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; align-content: start; }
.cp-media-item { display: flex; flex-direction: column; gap: 3px; padding: 6px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-blank); cursor: grab; font-size: 11px; }
.cp-media-item:hover { border-color: var(--el-color-primary); box-shadow: 0 1px 6px rgb(0 0 0 / 8%); }
.cp-media-icon { display: flex; align-items: center; justify-content: center; height: 34px; border-radius: 4px; background: var(--el-fill-color); color: var(--el-color-primary); }
.cp-media-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.cp-spec { display: flex; gap: 6px; padding: 0 10px 8px; align-items: center; }
/* 工程设置（只读展示） */
.cp-propset { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 4px; }
.cp-prop { display: flex; align-items: center; justify-content: space-between; font-size: 11px; }
.cp-prop > span { color: var(--el-text-color-secondary); }
.cp-prop > b { font-weight: 500; font-variant-numeric: tabular-nums; }
/* 智能抠像（P2-1）：状态 + 模型路径 + 只读指引（不自动下载） */
.cp-matte { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 4px; }
.cp-matte-state { font-size: 11px; display: flex; align-items: center; gap: 6px; }
.cp-matte-state.ok { color: var(--el-color-success, #67c23a); }
.cp-matte-state.bad { color: var(--el-color-warning, #e6a23c); }
.cp-matte-ver { color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.cp-matte-path { font-size: 10px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-matte-guide { margin: 0; padding: 5px 6px; max-height: 132px; overflow: auto; font-size: 10px; line-height: 1.45; white-space: pre-wrap; word-break: break-all; color: var(--el-text-color-secondary); background: var(--el-fill-color-light); border-radius: 4px; }
.cp-matte-models { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.cp-matte-model { display: flex; flex-direction: column; gap: 2px; font-size: 11px; cursor: pointer; }
.cp-matte-model input { margin-right: 4px; }
.cp-matte-model-name { display: inline-flex; align-items: center; gap: 6px; }
.cp-matte-model-name em { font-style: normal; font-size: 10px; padding: 0 4px; border-radius: 3px; background: var(--el-color-success-light-9); color: var(--el-color-success); }
.cp-matte-model-name em.bad { background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.cp-tag { font-size: 11px; padding: 1px 6px; border-radius: 3px; background: var(--el-fill-color); color: var(--el-text-color-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
/* 项目目录标签（可点击更换）：与只读规格标签区分开 —— 它是可操作的 */
.cp-dir-tag { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; padding: 2px 7px; border-radius: 3px; border: 1px solid var(--el-border-color-lighter); color: var(--el-text-color-regular); cursor: pointer; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-quality { font-size: 11px; padding: 2px 4px; border-radius: 3px; border: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.cp-dir-tag:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.cp-select { flex: 1; min-width: 0; padding: 3px 6px; font-size: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; background: var(--el-fill-color-blank); }
/* 工程设置里的小下拉（补帧方式）：与 11px 属性行同高，不抢标题宽度 */
.cp-select-mini { flex: 0 0 96px; padding: 1px 4px; font-size: 11px; }
.cp-spec-fps { display: flex; align-items: center; gap: 3px; font-size: 11px; color: var(--el-text-color-secondary); }
.cp-num { width: 52px; padding: 3px 6px; font-size: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; }
.cp-num.wide { width: 100%; min-width: 0; }
.cp-bgm { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 6px; }
.cp-bgm-name { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-row { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--el-text-color-secondary); }
.cp-range { flex: 1; min-width: 0; }
.cp-val { font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.cp-check { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--el-text-color-regular); }

/* ===== 监视器 =====
   ★ 比例按剪辑软件惯例：监视器占**剩余全部高度**（flex:1），时间轴按内容定高在下方。
   上一版反了（monitor 定高 + timeline flex:1）→ 监视器被挤成窄条、时间轴下方大片空白。 */
.cp-monitor { grid-column: 2; grid-row: 1; min-width: 0; min-height: 140px; padding: 10px 12px 0; display: flex; flex-direction: column; align-items: center; gap: 6px; }
/* 舞台铺满可用宽度、深色底（视频工作区惯例，不是主题色），画面在其中等比居中 */
.cp-monitor-stage { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; flex: 1; min-height: 0; background: #101216; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgb(0 0 0 / 18%); }
.cp-video { max-width: 100%; max-height: 100%; background: #000; }
.cp-proxy-overlay { position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; background: transparent; pointer-events: none; z-index: 2; }
.cp-monitor-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 24px 16px; color: #7c8798; font-size: 12px; text-align: center; }
/* 实时预览帧：按输出画幅比例居中（与 <video> 一致的观感） */
.cp-live-frame { object-fit: contain; background: #000; }
/* 取帧中的旋转图标 */
.cp-spin { animation: cp-rotate 1s linear infinite; }
@keyframes cp-rotate { from { transform: rotate(0) } to { transform: rotate(360deg) } }
/* 「实时」角标：让用户清楚现在看的是实时帧而不是成片 */
.cp-live-badge { position: absolute; left: 8px; top: 8px; display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; font-size: 10px; border-radius: 3px; background: rgb(22 163 74 / 88%); color: #fff; z-index: 5; }
/* 矢量图层容器：贴在底图（<img>/<video>）的实际渲染框上（位置/尺寸由 measureStageBox 写入） */
.cp-vector-frame { position: absolute; z-index: 3; pointer-events: none; }
.cp-vec-note { font-size: 11px; color: var(--el-text-color-placeholder); white-space: nowrap; }
/* 录音弹窗 */
.cp-rec { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.cp-rec-time { font-size: 34px; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: 1px; }
.cp-rec-state { font-size: 12px; color: var(--el-text-color-secondary); }
.cp-rec-err { font-size: 12px; color: var(--el-color-danger); text-align: center; line-height: 1.5; }
.cp-rec-audio { width: 100%; }
.cp-rec-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.cp-rec-on { color: #e11d48; }
/* 多机位弹窗：机位勾选 + 参数 */
.cp-mc { display: flex; flex-direction: column; gap: 10px; font-size: 13px; }
.cp-mc-note { font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }
.cp-mc-list { max-height: 240px; overflow: auto; display: flex; flex-direction: column; gap: 4px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 8px; }
.cp-mc-item { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 4px; cursor: pointer; }
.cp-mc-item:hover { background: var(--el-fill-color-light); }
.cp-mc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-mc-row { display: flex; align-items: center; gap: 8px; }
.cp-mc-row > span { width: 64px; flex: 0 0 auto; color: var(--el-text-color-regular); }
.cp-mc-row em { font-style: normal; font-size: 12px; color: var(--el-text-color-secondary); }
.cp-mc-check { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--el-text-color-regular); cursor: pointer; }
.cp-mc-err { color: var(--el-color-danger); font-size: 12px; }
.cp-mc .cp-empty { padding: 10px 0; text-align: center; }
.cp-mc-groups { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--el-border-color-lighter); padding-top: 10px; }
.cp-mc-sep { font-size: 12px; color: var(--el-text-color-secondary); }
.cp-mc-group-list { display: flex; flex-direction: column; gap: 4px; max-height: 140px; overflow: auto; }
.cp-mc-group { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 6px 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: transparent; cursor: pointer; text-align: left; }
.cp-mc-group:hover { background: var(--el-fill-color-light); }
.cp-mc-group.active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.cp-mc-group-main { font-size: 12px; color: var(--el-text-color-regular); }
.cp-mc-group-sub { font-size: 11px; color: var(--el-text-color-secondary); }
.cp-mc-slots { display: flex; flex-wrap: wrap; gap: 6px; max-height: 120px; overflow: auto; }
.cp-mc-angle-switch { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-light); }
.cp-mc-angle-switch > span { margin-right: 4px; font-size: 11px; font-weight: 600; color: var(--el-text-color-secondary); }
.cp-mc-angle-btn { padding: 4px 9px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); font-size: 11px; cursor: pointer; }
.cp-mc-angle-btn:hover:not(:disabled) { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.cp-mc-angle-btn.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 600; }
.cp-mc-angle-btn:disabled { opacity: .45; cursor: not-allowed; }
.cp-mc-cutbar-wrap { display: flex; flex-direction: column; gap: 3px; }
.cp-mc-cutbar { position: relative; display: flex; align-items: stretch; height: 28px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-fill-color-lighter); user-select: none; touch-action: none; }
.cp-mc-cutbar.dragging { border-color: var(--el-color-primary); }
.cp-mc-cutseg { display: flex; align-items: center; justify-content: center; min-width: 2px; padding: 0 2px; border-right: 1px solid var(--el-border-color-lighter); color: var(--el-text-color-secondary); font-size: 10px; white-space: nowrap; overflow: hidden; }
.cp-mc-cut-handle { position: absolute; top: -3px; width: 8px; height: 34px; margin-left: -4px; border-radius: 3px; background: var(--el-color-primary); cursor: ew-resize; touch-action: none; box-shadow: 0 0 0 1px var(--el-color-white); }
.cp-mc-cut-handle:hover, .cp-mc-cutbar.dragging .cp-mc-cut-handle:active { background: var(--el-color-primary-light-3); }
.cp-mc-cut-handle.active { background: var(--el-color-warning); box-shadow: 0 0 0 2px var(--el-color-warning-light-5); }
.cp-mc-cut-actions { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--el-text-color-secondary); }
.cp-mc-cutbar-hint { font-size: 10px; color: var(--el-text-color-secondary); }
.cp-mc-slot { padding: 4px 10px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); font-size: 12px; cursor: pointer; }
.cp-mc-slot:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
/* 取帧失败提示（贴底居中，不遮挡画面主体） */
.cp-live-err { position: absolute; left: 8px; right: 8px; bottom: 8px; font-size: 11px; line-height: 1.5; padding: 4px 8px; border-radius: 4px; background: rgb(220 38 38 / 88%); color: #fff; text-align: center; z-index: 5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-transport { display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 0; }
.cp-transport .cp-play-btn { width: 32px; min-width: 32px; height: 32px; margin: 0 2px; border-radius: 50%; border-color: var(--el-color-primary); background: var(--el-color-primary); color: #fff; }
.cp-transport .cp-play-btn:hover:not(:disabled) { border-color: var(--el-color-primary-light-3); background: var(--el-color-primary-light-3); color: #fff; }
.cp-transport .cp-play-btn:disabled { border-color: var(--el-border-color-lighter); background: var(--el-fill-color); color: var(--el-text-color-placeholder); }
.cp-time { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--el-text-color-regular); }
/* 「待重新渲染」角标：成片与工程不一致时提醒（避免用户以为改动没生效） */
.cp-stale { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; padding: 1px 6px; border-radius: 3px; background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.cp-zoom { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-light); }

/* ===== 时间轴（高度可拖动，轨道区内部滚动） ===== */
.cp-timeline { position: relative; grid-column: 1 / -1; grid-row: 2; min-width: 0; min-height: 0; display: flex; flex-direction: column; padding: 6px 12px 10px; border-top: 1px solid var(--el-border-color-lighter); }
.cp-row-resizer {
  position: absolute;
  z-index: 20;
  top: -5px;
  right: 0;
  left: 0;
  height: 10px;
  cursor: row-resize;
  touch-action: none;
}
.cp-row-resizer::after {
  content: "";
  position: absolute;
  top: 4px;
  left: 50%;
  width: 54px;
  height: 2px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--el-text-color-secondary) 28%, transparent);
  transform: translateX(-50%);
  transition: width .12s ease, background .12s ease;
}
.cp-row-resizer:hover::after,
.cp-row-resizer:focus-visible::after {
  width: 86px;
  background: var(--el-color-primary);
}
.cp-row-resizer:focus-visible { outline: none; }
.cp-body.is-resizing-timeline { cursor: row-resize; user-select: none; }
.cp-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 4px 0 8px; flex: 0 0 auto; }
.cp-toolbar-sep { width: 1px; height: 16px; background: var(--el-border-color-lighter); margin: 0 4px; }
.cp-tool-toggle { gap: 4px; padding: 0 8px; }
.cp-toolbar-advanced { display: flex; align-items: center; flex-wrap: wrap; flex-basis: 100%; gap: 6px; padding: 7px 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-light); }
.cp-toolbar-label { margin-right: 4px; color: var(--el-text-color-secondary); font-size: 11px; font-weight: 600; white-space: nowrap; }
.cp-toolbar-text { gap: 5px; padding: 0 8px; }
.cp-hint { font-size: 11px; color: var(--el-text-color-placeholder); }
.cp-tl { display: flex; flex: 1; min-height: 0; max-height: 100%; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; overflow-x: hidden; overflow-y: auto; background: var(--el-fill-color-blank); overscroll-behavior: contain; }
.cp-tl-labels { flex: 0 0 168px; background: var(--el-fill-color-light); border-right: 1px solid var(--el-border-color-lighter); }
.cp-tl-label { display: flex; align-items: center; gap: 5px; height: 64px; padding: 0 8px; font-size: 11px; color: var(--el-text-color-secondary); border-bottom: 1px solid var(--el-border-color-lighter); }
.cp-tl-label.head { position: sticky; top: 0; z-index: 8; height: 28px; border-bottom: 1px solid var(--el-border-color-lighter); }
.cp-tl-scroll { flex: 1; min-width: 0; overflow-x: auto; overflow-y: hidden; }
.cp-tl-canvas { position: relative; min-width: 100%; }

/* 刻度尺 */
.cp-ruler { position: sticky; top: 0; z-index: 7; height: 28px; border-bottom: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-light); cursor: ew-resize; }
.cp-tick { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--el-border-color); }
.cp-tick span { position: absolute; left: 3px; top: 4px; font-size: 10px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }

/* 轨道 */
.cp-track { position: relative; height: 64px; border-bottom: 1px solid var(--el-border-color-lighter); }
.cp-track-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--el-text-color-placeholder); }
.cp-track-empty-btn { width: 100%; padding: 0; border: none; background: none; cursor: pointer; }
.cp-track-empty-btn:hover:not(:disabled) { color: var(--el-color-primary); }
.cp-track-empty-btn:disabled { cursor: not-allowed; opacity: .55; }

/* 多轨（S3）：轨道头 / 空档 / 隐藏态 */
.cp-track-head { gap: 4px; flex-wrap: wrap; align-content: center; padding: 4px 8px; overflow: hidden; }
.cp-track-head.main { background: var(--el-color-primary-light-9); }
.cp-track-head.dim { opacity: .55; }
.cp-track-head.angle { opacity: .75; background: color-mix(in srgb, var(--el-color-warning-light-9) 70%, var(--el-fill-color-light)); }
.cp-th-angle-badge { display: inline-flex; align-items: center; padding: 1px 5px; border-radius: 3px; background: var(--el-color-warning-light-8); color: var(--el-color-warning-dark-2); font-size: 10px; }
.cp-th-name { flex: 1 1 100%; font-size: 11px; line-height: 1.15; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-th-actions { display: flex; gap: 3px; flex-wrap: nowrap; }
.cp-th-btn { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 1px solid transparent; border-radius: 5px; background: transparent; color: var(--el-text-color-secondary); font-size: 11px; line-height: 1; cursor: pointer; transition: color .12s, background .12s, border-color .12s; }
.cp-th-btn:hover:not(:disabled) { color: var(--el-color-primary); border-color: var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); }
.cp-th-btn.on { color: var(--el-color-primary); border-color: var(--el-color-primary-light-6); background: var(--el-color-primary-light-9); }
.cp-th-btn:disabled { opacity: .35; cursor: not-allowed; }
.cp-th-btn.danger:hover:not(:disabled) { color: var(--el-color-danger); border-color: var(--el-color-danger-light-7); background: var(--el-color-danger-light-9); }
.cp-track-mix { display: flex; flex-direction: column; gap: 10px; padding: 2px; }
.cp-track-mix-title { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-tl-addrow { display: flex; flex-direction: column; gap: 3px; padding: 6px; }
.cp-th-add { width: 100%; padding: 3px 0; font-size: 10px; border: 1px dashed var(--el-border-color); border-radius: 4px; background: none; color: var(--el-text-color-secondary); cursor: pointer; }
.cp-th-add:hover { color: var(--el-color-primary); border-color: var(--el-color-primary); }
.cp-track.main { background: color-mix(in srgb, var(--el-color-primary) 4%, transparent); }
.cp-track.dim { opacity: .5; }
/* 主轨空档：虚线占位（允许留空；渲染时补黑） */
.cp-gap { position: absolute; top: 8px; height: 48px; border: 1px dashed var(--el-border-color); border-radius: 4px; background: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--el-fill-color) 60%, transparent) 6px 12px); pointer-events: none; }
.cp-clip.off, .cp-audio.off { opacity: .45; }

/* 音效库弹窗 */
.cp-sfxl { display: flex; flex-direction: column; gap: 10px; max-height: 60vh; overflow: auto; }
.cp-sfxl-note { font-size: 11px; line-height: 1.7; color: var(--el-text-color-secondary); padding: 6px 8px; background: var(--el-fill-color-light); border-radius: 4px; }
/* 按描述找音效 */
.cp-sfxl-search { display: flex; gap: 6px; align-items: center; }
.cp-sfxl-search .cp-input { margin: 0; flex: 1; min-width: 0; }
.cp-sfxl-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 12px 8px; text-align: center; line-height: 1.6; }
/* 配方弹窗（P1-11） */
.cp-rp { display: flex; flex-direction: column; gap: 10px; max-height: 60vh; overflow: auto; }
.cp-rp-note { font-size: 11px; line-height: 1.7; color: var(--el-text-color-secondary); padding: 6px 8px; background: var(--el-fill-color-light); border-radius: 4px; }
.cp-rp-item { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.cp-rp-head { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.cp-rp-badge { font-size: 10px; padding: 0 5px; border-radius: 3px; background: var(--el-color-primary-light-8); color: var(--el-color-primary); }
.cp-rp-id { font-size: 10px; color: var(--el-text-color-placeholder); margin-left: auto; }
.cp-rp-desc { font-size: 11px; line-height: 1.6; color: var(--el-text-color-secondary); }
.cp-rp-param { display: flex; align-items: center; gap: 8px; }
.cp-rp-param > label { flex: 0 0 130px; font-size: 11px; color: var(--el-text-color-regular); }
.cp-rp-param > label em { color: var(--el-color-danger); font-style: normal; }
.cp-rp-empty { font-size: 12px; color: var(--el-text-color-placeholder); text-align: center; padding: 12px; }
.cp-sfxl-group { display: flex; flex-direction: column; gap: 5px; }
.cp-sfxl-gtitle { font-size: 12px; font-weight: 600; color: var(--el-text-color-regular); }
.cp-sfxl-items { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.cp-sfxl-item { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 7px 9px; text-align: left; border: 1px solid var(--el-border-color-lighter); border-radius: 5px; background: var(--el-fill-color-blank); }
.cp-sfxl-item:hover { border-color: var(--el-color-primary); }
.cp-sfxl-acts { display: flex; gap: 4px; margin-top: 2px; }
.cp-sfxl-label { font-size: 12px; font-weight: 600; }
.cp-sfxl-desc { font-size: 10px; color: var(--el-text-color-secondary); }
.cp-sfxl-meta { position: absolute; right: 6px; top: 6px; font-size: 10px; color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }
.cp-sfxl-busy { font-size: 10px; color: var(--el-color-primary); }

/* 音效链：标签式展示 + 下拉添加 */
.cp-sfx { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 6px; }
.cp-sfx-chain { display: flex; flex-wrap: wrap; gap: 4px; }
.cp-sfx-tag { display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; font-size: 11px; border-radius: 3px; background: var(--el-color-primary-light-8); color: var(--el-color-primary); }
.cp-sfx-x { cursor: pointer; opacity: .7; }
.cp-sfx-x:hover { opacity: 1; }

/* ===== 右键菜单 ===== */
.cp-ctx { position: fixed; z-index: 3000; min-width: 190px; padding: 4px; background: var(--el-bg-color-overlay, #fff); border: 1px solid var(--el-border-color); border-radius: 6px; box-shadow: 0 6px 24px rgb(0 0 0 / 16%); }
.cp-ctx-title { padding: 5px 9px 6px; font-size: 11px; color: var(--el-text-color-placeholder); border-bottom: 1px solid var(--el-border-color-lighter); margin-bottom: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-ctx-item { display: flex; align-items: center; gap: 7px; width: 100%; padding: 6px 9px; font-size: 12px; text-align: left; border: none; background: none; color: var(--el-text-color-regular); cursor: pointer; border-radius: 4px; }
.cp-ctx-item:hover:not(:disabled) { background: var(--el-fill-color-light); color: var(--el-color-primary); }
.cp-ctx-item:disabled { opacity: .4; cursor: not-allowed; }
.cp-ctx-item.danger:hover:not(:disabled) { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.cp-ctx-key { margin-left: auto; padding-left: 12px; font-size: 10px; color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }

/* ===== 片段边缘拖拽把手（拖动即修剪）===== */
.cp-clip-handle { position: absolute; top: 0; bottom: 0; width: 7px; cursor: ew-resize; z-index: 3; }
.cp-clip-handle:hover { background: rgb(255 255 255 / 45%); }
.cp-clip-handle.left { left: 0; border-radius: 5px 0 0 5px; }
.cp-clip-handle.right { right: 0; border-radius: 0 5px 5px 0; }

/* 片段（视频轨） */
.cp-clip { position: absolute; top: 5px; bottom: 5px; display: flex; flex-direction: column; gap: 1px; padding: 4px 6px; border-radius: 5px; background: linear-gradient(180deg, #7cc0ff, #4a9ded); border: 1px solid #2b7fd4; color: #fff; cursor: pointer; overflow: hidden; }
.cp-compound { background: linear-gradient(180deg, #81cfb8, #3f9e83); border-color: #2c806a; padding-left: 25px; }
.cp-compound.active { outline: 2px solid var(--el-color-success-light-3); outline-offset: 1px; }
.cp-compound-icon { position: absolute; left: 6px; top: 6px; }
.cp-clip:hover { filter: brightness(1.05); }
.cp-clip.active { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
.cp-clip-idx { font-size: 10px; opacity: .85; }
.cp-clip-name { font-size: 11px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-clip-tags { display: flex; gap: 3px; flex-wrap: wrap; }
.cp-clip-tags em { font-style: normal; font-size: 9px; padding: 0 4px; border-radius: 3px; background: rgb(255 255 255 / 28%); }
/* 片段块内的音频波形底图（铺满底部；加载失败 img 不显示不报错） */
.cp-clip-wave { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 40%; object-fit: fill; opacity: .35; pointer-events: none; }

/* 字幕条 */
.cp-text { position: absolute; top: 8px; height: 42px; display: flex; flex-direction: column; justify-content: center; gap: 1px; padding: 3px 6px; border-radius: 5px; background: linear-gradient(180deg, #ffe08a, #f5c33f); border: 1px solid #d9a520; color: #4a3606; cursor: pointer; overflow: hidden; }
.cp-text:hover { filter: brightness(1.03); }
.cp-text.active { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
.cp-text-txt { font-size: 11px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-text-anim { font-style: normal; font-size: 9px; opacity: .8; }

/* 音频条 */
.cp-audio { position: absolute; top: 10px; height: 38px; display: flex; align-items: center; gap: 5px; padding: 0 8px; border-radius: 5px; background: linear-gradient(180deg, #b6e3c6, #86cfa6); border: 1px solid #5fae7f; color: #14432a; font-size: 11px; overflow: hidden; }
.cp-bgm-wave { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; opacity: .3; pointer-events: none; }
/* 定时音频层块（与整片 BGM 同轨、上下分层） */
.cp-audio-layer { cursor: pointer; }
.cp-audio-layer.active { outline: 2px solid #fff; }
/* 画中画块（紫色系区分视频/音频轨） */
.cp-pip { position: absolute; top: 5px; bottom: 5px; display: flex; align-items: center; padding: 0 6px; border-radius: 5px; background: linear-gradient(180deg, #c9b6f5, #a68ade); border: 1px solid #7d5cc9; color: #fff; font-size: 11px; cursor: pointer; overflow: hidden; }
.cp-pip.active { outline: 2px solid #fff; }
/* 贴纸块（黄色系与画中画区分） */
.cp-sticker { background: linear-gradient(180deg, #ffe08a, #f5c542); border-color: #c99a1e; color: #4a3500; }
/* 特效块（青色系，与贴纸/画中画区分） */
.cp-effect { background: linear-gradient(180deg, #9ef0e0, #55cfb8); border-color: #2b9c86; color: #053d33; }
/* 贴纸库弹窗 */
.cp-sl { display: flex; flex-direction: column; gap: 10px; max-height: 60vh; overflow: auto; }
.cp-sl-note { font-size: 11px; line-height: 1.7; color: var(--el-text-color-secondary); padding: 6px 8px; background: var(--el-fill-color-light); border-radius: 4px; }
.cp-sl-items { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
.cp-sl-item { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-blank); cursor: pointer; }
.cp-sl-thumb { width: 72px; height: 72px; object-fit: contain; }
.cp-sl-label { font-size: 12px; font-weight: 600; }
.cp-sl-desc { font-size: 10px; color: var(--el-text-color-secondary); text-align: center; line-height: 1.4; }
/* 特效弹窗：两列卡片（比贴纸少，卡片更宽好读说明） */
.cp-fx-items { grid-template-columns: 1fr 1fr; }
.cp-fx-item { align-items: flex-start; text-align: left; gap: 3px; }
.cp-fx-label { font-size: 13px; font-weight: 600; }
.cp-fx-item .cp-sl-desc { text-align: left; }
.cp-fx-kind { font-size: 10px; color: var(--el-text-color-placeholder); }
/* 钢笔路径蒙版弹窗（P1-4） */
.cp-path { display: flex; flex-direction: column; gap: 8px; }
.cp-path-stage { display: flex; justify-content: center; background: #000; border-radius: 4px; overflow: hidden; max-height: 60vh; }
.cp-path-canvas { max-width: 100%; max-height: 60vh; cursor: crosshair; }
/* 渲染队列（P1-9） */
.cp-q { display: flex; flex-direction: column; gap: 6px; max-height: 55vh; overflow: auto; }
.cp-q-note { font-size: 11px; color: var(--el-text-color-secondary); padding: 6px 8px; background: var(--el-fill-color-light); border-radius: 4px; }
.cp-q-empty { font-size: 12px; color: var(--el-text-color-placeholder); text-align: center; padding: 16px 0; }
.cp-q-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.cp-q-status { font-size: 11px; padding: 1px 6px; border-radius: 3px; background: var(--el-fill-color-light); }
.cp-q-status.is-running { color: #b45309; background: #fef3c7; }
.cp-q-status.is-done { color: #047857; background: #d1fae5; }
.cp-q-status.is-failed { color: #b91c1c; background: #fee2e2; }
.cp-q-title { font-size: 12px; font-weight: 600; white-space: nowrap; }
.cp-q-time { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; }
.cp-q-file { flex: 1; min-width: 0; font-size: 11px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 关键帧行：t / scale / x / y / opacity 五个数字 + 删除 */
.cp-kf-row { display: flex; align-items: center; gap: 3px; }
.cp-kf-row .cp-num { flex: 1; min-width: 0; padding: 2px 3px; }
.cp-kf-head { display: flex; gap: 3px; font-size: 10px; color: var(--el-text-color-placeholder); }
.cp-kf-head span { flex: 1; min-width: 0; text-align: center; }
.cp-kf-head span:last-child { flex: 0 0 18px; }
.cp-kf-item { display: flex; flex-direction: column; gap: 3px; padding: 5px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.cp-kf-ease { display: flex; align-items: center; gap: 4px; }
.cp-kf-ease-label { font-size: 10px; color: var(--el-text-color-placeholder); white-space: nowrap; }
.cp-kf-ease-sel { flex: 1; min-width: 0; padding: 2px 4px; font-size: 11px; border: 1px solid var(--el-border-color); border-radius: 4px;
  background: var(--el-fill-color-blank); color: var(--el-text-color-regular); }
.cp-check { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--el-text-color-regular); cursor: pointer; }

/* 播放头 */
.cp-playhead { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #ff4d4f; pointer-events: none; z-index: 5; }
.cp-playhead-knob { position: absolute; top: 0; left: -4px; width: 10px; height: 10px; border-radius: 0 0 4px 4px; background: #ff4d4f; }

/* ===== 检视器 ===== */
.cp-tabs { display: flex; align-items: stretch; flex: 0 0 auto; border-bottom: 1px solid var(--el-border-color-lighter); }
.cp-tab { flex: 1; padding: 8px 0; font-size: 12px; background: transparent; border: none; border-bottom: 2px solid transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.cp-tab.on { color: var(--el-color-primary); border-bottom-color: var(--el-color-primary); font-weight: 600; }
.cp-tabs-collapse { display: inline-flex; align-items: center; justify-content: center; width: 30px; border: 0; border-left: 1px solid var(--el-border-color-lighter); background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.cp-tabs-collapse:hover { color: var(--el-color-primary); background: var(--el-fill-color-light); }
.cp-ins { flex: 1; min-height: 0; overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.cp-ins-head { display: flex; align-items: baseline; gap: 6px; }
.cp-ins-title { font-size: 13px; font-weight: 600; }
.cp-ins-sub { font-size: 11px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-compound-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.cp-compound-actions .cp-btn { justify-content: center; padding-inline: 8px; }
.cp-compound-audio { display: flex; flex-direction: column; gap: 8px; padding: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-lighter); }
.cp-field { display: flex; flex-direction: column; gap: 4px; }
.cp-field > label { display: flex; justify-content: space-between; font-size: 11px; color: var(--el-text-color-secondary); }
.cp-field-row { display: flex; align-items: center; gap: 6px; }
.cp-tilde { font-size: 11px; color: var(--el-text-color-placeholder); }
.cp-textarea { width: 100%; padding: 5px 8px; font-size: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; resize: vertical; font-family: inherit; }
.cp-seg-btns { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-light); }
.cp-seg-btns .cp-mini { width: auto; min-width: 34px; height: 24px; padding: 0 7px; border-color: transparent; border-radius: 4px; background: transparent; white-space: nowrap; }
.cp-seg-btns .cp-mini.on { border-color: var(--el-color-primary); background: var(--el-color-primary); color: #fff; }
.cp-color { width: 34px; height: 24px; padding: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; background: none; cursor: pointer; }
.cp-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.cp-ai-context {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 11px 9px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--el-color-primary-light-9) 72%, var(--el-bg-color)),
    var(--el-bg-color)
  );
}
.cp-ai-context-title { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.cp-ai-context-icon {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--el-color-primary-light-8);
  color: var(--el-color-primary);
}
.cp-ai-context-title strong { font-size: 12.5px; }
.cp-ai-context-status {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 9.5px;
  white-space: nowrap;
}
.cp-ai-project {
  overflow: hidden;
  color: var(--el-text-color-primary);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cp-ai-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.cp-ai-actions {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 8px 9px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.cp-ai-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 26px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
  font-size: 10.5px;
  cursor: pointer;
}
.cp-ai-action:hover:not(:disabled) {
  border-color: var(--el-color-primary-light-5);
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.cp-ai-action.primary {
  border-color: color-mix(in srgb, var(--el-color-primary) 32%, var(--el-border-color));
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  font-weight: 600;
}
.cp-ai-action.quietly { color: var(--el-text-color-secondary); }
.cp-ai-action:disabled { opacity: .42; cursor: not-allowed; }
.cp-ai-welcome {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 11px;
  padding: 24px 16px;
}
.cp-ai-welcome-mark {
  display: grid;
  width: 38px;
  height: 38px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 24%, var(--el-border-color-lighter));
  border-radius: 10px;
  background: color-mix(in srgb, var(--el-color-primary-light-9) 78%, var(--el-bg-color));
  color: var(--el-color-primary);
}
.cp-ai-welcome-copy h3 {
  margin: 0;
  color: var(--el-text-color-primary);
  font-size: 18px;
  font-weight: 650;
}
.cp-ai-welcome-copy p {
  margin: 4px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
}
.cp-ai-briefs { display: flex; width: 100%; flex-direction: column; gap: 6px; }
.cp-ai-briefs button {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 2px;
  padding: 9px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 7px;
  background: var(--el-bg-color);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.cp-ai-briefs button:hover {
  border-color: color-mix(in srgb, var(--el-color-primary) 34%, var(--el-border-color-lighter));
  background: var(--el-color-primary-light-9);
}
.cp-ai-briefs strong { color: var(--el-text-color-primary); font-size: 11.5px; font-weight: 650; }
.cp-ai-briefs span { color: var(--el-text-color-secondary); font-size: 9.5px; line-height: 1.45; }
.cp-ai-welcome-status {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
  color: var(--el-text-color-placeholder);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}
.cp-chat :deep(.input-area) {
  padding: 8px 9px 9px;
  background: var(--el-bg-color);
}
.cp-chat :deep(.input-box) {
  border-radius: 7px;
  box-shadow: none;
}
.cp-chat :deep(.input-agent-bar) {
  padding-bottom: 4px;
}
.cp-chat :deep(.messages) {
  padding-inline: 10px;
}

/* ===== 项目列表（剪映式草稿箱） ===== */
.cp-projects { flex: 1; min-height: 0; overflow: auto; padding: 14px 16px; }
.cp-ai-project-start {
  display: grid; max-width: 1040px; gap: 12px; margin: 4px auto 18px; padding: 18px;
  border: 1px solid var(--el-border-color-lighter); border-radius: 10px;
  background: color-mix(in srgb, var(--el-color-success-light-9) 52%, var(--el-bg-color));
}
.cp-ai-project-copy { display: flex; align-items: flex-start; gap: 12px; }
.cp-ai-project-mark {
  display: grid; width: 40px; height: 40px; flex: none; place-items: center;
  border-radius: 9px; background: var(--el-color-success-dark-2); color: #fff;
}
.cp-ai-project-copy > div > span { color: var(--el-color-success-dark-2); font-size: 10px; font-weight: 700; }
.cp-ai-project-copy h2 { margin: 3px 0 0; font-size: 17px; }
.cp-ai-project-copy p { margin: 5px 0 0; color: var(--el-text-color-secondary); font-size: 11.5px; line-height: 1.65; }
.cp-ai-project-input {
  width: 100%; min-height: 88px; resize: vertical; padding: 10px 12px;
  border: 1px solid var(--el-border-color); border-radius: 8px;
  background: var(--el-bg-color); color: var(--el-text-color-primary); font: inherit; font-size: 13px; line-height: 1.65;
  outline: none;
}
.cp-ai-project-input:focus { border-color: var(--el-color-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--el-color-success) 14%, transparent); }
.cp-ai-project-presets { display: flex; flex-wrap: wrap; gap: 7px; }
.cp-ai-project-presets button {
  min-height: 30px; padding: 0 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 999px;
  background: transparent; color: var(--el-text-color-secondary); font-size: 10.5px; cursor: pointer;
}
.cp-ai-project-presets button:hover { border-color: var(--el-color-success); color: var(--el-color-success-dark-2); }
.cp-ai-project-actions { display: flex; align-items: center; gap: 10px; }
.cp-ai-project-actions > span { color: var(--el-text-color-placeholder); font-size: 10px; }
.cp-pj-head { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.cp-pj-title { font-size: 15px; font-weight: 600; }
.cp-pj-count { font-size: 12px; color: var(--el-text-color-secondary); }
.cp-pj-dir { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--el-text-color-placeholder); max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-pj-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.cp-pj-card { position: relative; display: flex; flex-direction: column; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); overflow: hidden; cursor: pointer; transition: box-shadow .15s, border-color .15s; }
.cp-pj-card:hover { border-color: var(--el-color-primary); box-shadow: 0 3px 12px rgb(0 0 0 / 10%); }
.cp-pj-card.active { border-color: var(--el-color-primary); }
/* 封面：按画幅比例画占位框（真实首帧需渲染，成本高且非必要） */
.cp-pj-cover { position: relative; display: flex; align-items: center; justify-content: center; max-height: 150px; background: linear-gradient(140deg, #2b3446, #48566f); }
.cp-pj-cover::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(45deg, rgb(255 255 255 / 4%) 0 8px, transparent 8px 16px); }
.cp-pj-dur { position: absolute; right: 6px; bottom: 6px; padding: 1px 5px; font-size: 11px; border-radius: 3px; background: rgb(0 0 0 / 55%); color: #fff; font-variant-numeric: tabular-nums; z-index: 1; }
.cp-pj-warn { position: absolute; left: 6px; bottom: 6px; display: inline-flex; align-items: center; gap: 2px; padding: 1px 5px; font-size: 11px; border-radius: 3px; background: rgb(230 162 60 / 92%); color: #fff; z-index: 1; }
.cp-pj-info { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 3px; }
.cp-pj-name { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-pj-meta { font-size: 11px; color: var(--el-text-color-secondary); }
.cp-pj-time { font-size: 11px; color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }
.cp-pj-del { position: absolute; top: 6px; right: 6px; display: none; align-items: center; justify-content: center; width: 22px; height: 22px; border: none; border-radius: 4px; background: rgb(0 0 0 / 45%); color: #fff; cursor: pointer; z-index: 2; }
.cp-pj-card:hover .cp-pj-del { display: inline-flex; }
.cp-pj-del:hover { background: var(--el-color-danger); }

/* ===== 新建项目对话框 ===== */
.cp-np { display: flex; flex-direction: column; gap: 12px; }
.cp-np-row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.cp-np-row.col { flex-direction: column; align-items: stretch; gap: 6px; }
.cp-np-row > span { color: var(--el-text-color-secondary); }
.cp-np-row .cp-input { margin: 0; }
.cp-preset-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
/* 小号预设网格（蒙版/样式模板用：3 列，字小一点） */
.cp-preset-grid.sm { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
.cp-preset-grid.sm .cp-preset { padding: 5px 4px; }
.cp-preset-grid.sm .cp-preset-label { font-size: 11px; }

/* 属性面板里的可折叠分组（蒙版等） */
.cp-grp { border: 1px solid var(--el-border-color-lighter); border-radius: 6px; overflow: hidden; }
.cp-grp-head { display: flex; align-items: center; gap: 5px; padding: 6px 8px; font-size: 12px; font-weight: 600; background: var(--el-fill-color-light); cursor: pointer; }
.cp-grp-head:hover { background: var(--el-fill-color); }
.cp-grp-badge { font-weight: 400; font-size: 10px; padding: 0 5px; border-radius: 3px; background: var(--el-color-primary-light-8); color: var(--el-color-primary); }
.cp-grp-body { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.cp-preset { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-blank); cursor: pointer; font-size: 11px; }
.cp-preset:hover { border-color: var(--el-color-primary); }
.cp-preset.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.cp-preset-ratio { display: block; width: auto; height: 34px; background: var(--el-fill-color-dark); border: 1px solid var(--el-border-color); border-radius: 3px; }
.cp-preset.on .cp-preset-ratio { background: var(--el-color-primary-light-7); }
.cp-preset-label { color: var(--el-text-color-regular); text-align: center; }
.cp-preset-size { color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }
.cp-np-hint { font-size: 11px; line-height: 1.7; color: var(--el-text-color-placeholder); }
.cp-pack-range { display: flex; flex-direction: column; gap: 12px; }
.cp-pack-range-summary { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px; border-radius: 6px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 12px; }
.cp-pack-range-summary b { color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.cp-pack-range-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.cp-pack-range-grid label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--el-text-color-secondary); }
.cp-pack-range-metrics { display: flex; align-items: center; gap: 16px; font-size: 12px; color: var(--el-text-color-secondary); }
.cp-pack-range-metrics b { color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.cp-pack-range-error { padding: 7px 9px; border-radius: 5px; background: var(--el-color-danger-light-9); color: var(--el-color-danger); font-size: 12px; line-height: 1.5; }
.cp-pack-range-presets { display: flex; flex-wrap: wrap; gap: 6px; }
.cp-btn.danger { background: var(--el-color-danger); border-color: var(--el-color-danger); color: #fff; }
.cp-btn.danger:hover:not(:disabled) { filter: brightness(1.08); color: #fff; }

/* ===== 按钮与提示 ===== */
.cp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; padding: 0 10px; font-size: 12px; font-weight: 500; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; white-space: nowrap; transition: color .12s, border-color .12s, background .12s, filter .12s; }
.cp-btn:hover:not(:disabled) { border-color: var(--el-color-primary-light-3); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.cp-btn:disabled { opacity: .45; cursor: not-allowed; }
.cp-btn.primary { background: var(--el-color-primary); border-color: var(--el-color-primary); color: #fff; font-weight: 600; }
.cp-btn.primary:hover:not(:disabled) { filter: brightness(1.08); color: #fff; }
.cp-btn.ghost { border-color: transparent; background: transparent; }
.cp-btn.full { width: 100%; justify-content: center; margin-top: 2px; }
.cp-mini { display: inline-flex; align-items: center; justify-content: center; width: 28px; min-width: 28px; height: 28px; padding: 0; font-size: 11px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; transition: color .12s, border-color .12s, background .12s; }
.cp-mini:hover:not(:disabled) { border-color: var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.cp-mini:disabled { opacity: .4; cursor: not-allowed; }
.cp-mini.on { background: var(--el-color-primary); border-color: var(--el-color-primary); color: #fff; }
.cp-mini.danger:hover:not(:disabled) { border-color: var(--el-color-danger); color: var(--el-color-danger); }
.cp-toolbar > .cp-mini { width: 30px; min-width: 30px; height: 30px; }
.cp-toolbar > .cp-mini.cp-tool-toggle,
.cp-toolbar .cp-toolbar-text { width: auto; min-width: 0; padding: 0 9px; gap: 5px; }
.cp-zoom .cp-mini { width: 24px; min-width: 24px; height: 24px; }
.cp-transport .cp-transport-btn { width: 30px; min-width: 30px; height: 30px; border-color: transparent; background: transparent; }
.cp-transport .cp-transport-btn:hover:not(:disabled) { border-color: var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); }
.cp-empty { padding: 16px 10px; font-size: 12px; line-height: 1.7; color: var(--el-text-color-placeholder); text-align: center; word-break: normal; overflow-wrap: anywhere; }
.cp-empty.small { padding: 8px; }
/* 素材栏窄（210px）：空态与条目标题都不许被压成竖排 */
.cp-media-name, .cp-bgm-name, .cp-sec-title { white-space: nowrap; }
.cp-empty { white-space: normal; }

@media (max-width: 900px) {
  .cp-projects { padding: 10px; }
  .cp-ai-project-start { margin-top: 0; padding: 14px; }
  .cp-ai-project-copy h2 { font-size: 16px; }
  .cp-ai-project-copy p { font-size: 12px; }
  .cp-ai-project-input { min-height: 104px; font-size: 16px; }
  .cp-ai-project-presets button { min-height: 40px; }
  .cp-ai-project-actions {
    position: sticky; bottom: 0; padding-top: 10px;
    background: linear-gradient(transparent, color-mix(in srgb, var(--el-bg-color) 96%, transparent) 26%);
  }
  .cp-ai-project-actions .cp-btn { min-height: 44px; }
  .cp-ai-project-actions > span { display: none; }
}
.cp-toast { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); padding: 7px 14px; font-size: 12px; color: #fff; background: rgb(0 0 0 / 76%); border-radius: 6px; cursor: pointer; z-index: 20; }

/* 窄屏：顶栏换行（不横向溢出）、右栏收窄、素材栏收成更窄（保留可用，不做"直接消失"） */
@media (max-width: 1280px) {
  .cp-meta { display: none; }
  .cp-name-input { width: 150px; flex-basis: 150px; }
}
@media (max-width: 1199px) {
  /* ★ 150px 太窄：空态长句会被压成竖排（实测 1100px 命中）。
     收到 168px 并配合 .cp-empty 的自然断行，仍保持单列可用。 */
  .cp-body { grid-template-columns: min(var(--cp-left-w, 168px), 168px) minmax(0, 1fr) min(var(--cp-right-w, 320px), 320px); }
  .cp-left { width: min(var(--cp-left-w, 168px), 168px); }
  .cp-left .cp-ins-hint { display: none; }
  .cp-right { width: min(var(--cp-right-w, 320px), 320px); flex-basis: min(var(--cp-right-w, 320px), 320px); }
  .cp-media { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 900px) {
  .cp-top { flex-wrap: wrap; }
  .cp-body { grid-template-columns: minmax(0, 1fr) auto; }
  .cp-left { display: none; }
  .cp-monitor { grid-column: 1; }
  .cp-right { grid-column: 2; }
}
@media (max-width: 640px) {
  .cp-right { width: 220px; flex-basis: 220px; }
  .cp-hint { display: none; }
}
</style>
