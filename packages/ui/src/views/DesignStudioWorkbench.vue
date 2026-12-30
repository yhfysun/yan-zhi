<template>
  <div class="ds-page" :class="[`is-lead-${lead}`, { 'is-mobile-runtime': isMobileWorkspace }]">
    <input
      ref="lineArtImportInput"
      type="file"
      accept=".yzline,.json,application/json"
      hidden
      @change="onLineArtImportChange"
    />
    <header class="ds-appbar">
      <div class="ds-project-id">
        <span class="ds-mark" aria-hidden="true">
          <Boxes :size="17" />
        </span>
        <div class="ds-project-copy">
          <strong :title="project.title">{{ project.title }}</strong>
        </div>
        <button type="button" class="ds-project-pick" title="打开项目总览" aria-label="打开项目总览" @click="overviewOpen = true">
          <ChevronDown :size="14" />
        </button>
        <span class="ds-revision">rev {{ project.revision }}</span>
      </div>

      <div class="ds-appbar-center">
        <nav v-if="lead === 'human' && !proMode" class="ds-simple-switch" role="tablist" aria-label="简单模式工作区">
          <button
            type="button"
            role="tab"
            :aria-selected="simpleWorkspace === 'lineart'"
            :class="{ active: simpleWorkspace === 'lineart' }"
            @click="switchSimpleWorkspace('lineart')"
          >
            <Map :size="14" />线稿
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="simpleWorkspace === 'prompt'"
            :class="{ active: simpleWorkspace === 'prompt' }"
            @click="switchSimpleWorkspace('prompt')"
          >
            <MessageSquareText :size="14" />提示词
          </button>
        </nav>
        <nav v-else-if="lead === 'human'" class="ds-stage-tabs" role="tablist" aria-label="设计阶段">
          <button
            type="button"
            role="tab"
            :aria-selected="stage === 'plan'"
            :class="{ active: stage === 'plan' }"
            @click="openStage('plan')"
          >
            <Map v-if="props.standalone2d" :size="13" />
            <Box v-else :size="13" />{{ props.standalone2d ? '2D' : '方案' }}
          </button>
          <button
            v-if="proMode"
            type="button"
            role="tab"
            :aria-selected="stage === 'express'"
            :class="{ active: stage === 'express' }"
            title="固定模板提示词 JSON"
            @click="openStage('express')"
          >
            <MessageSquareText :size="13" />提示词
          </button>
          <button
            v-if="!props.standalone2d && proMode"
            type="button"
            role="tab"
            :aria-selected="stage === 'deliver'"
            :class="{ active: stage === 'deliver' }"
            @click="openStage('deliver')"
          >
            <Download :size="13" />交付
          </button>
        </nav>
        <button
          v-if="isMobileWorkspace && stage === 'plan' && (proMode || simpleWorkspace === 'lineart')"
          type="button"
          class="ds-mobile-ai-top"
          :class="{ active: rightOpen }"
          :aria-expanded="rightOpen"
          title="打开属性与 AI"
          @click="toggleRightPanel"
        >
          <Sparkles :size="14" />AI
        </button>
      </div>

      <div class="ds-app-actions">
        <span class="ds-save-state">
          <span />
          {{ saveState }}
        </span>
        <button
          v-if="proMode"
          type="button"
          class="ds-pro-toggle"
          :class="{ 'is-pro': proMode }"
          :title="proMode ? '退出专业模式' : '进入专业模式：模型树 / 画墙 / 高级面板'"
          @click="toggleProMode"
        >
          <Sparkles :size="14" />
          <span class="ds-btn-label">{{ proMode ? '退出专业' : '专业' }}</span>
        </button>
        <button
          v-if="isDraft"
          type="button"
          class="ds-export-button"
          title="把当前草稿存为项目"
          @click="openSaveAs"
        >
          <Save :size="15" />
          <span class="ds-btn-label">存为项目</span>
        </button>
        <button v-if="proMode" type="button" class="ds-pro-toggle" title="一键出图：自动切 3D 渲染外观+室内高清图" @click="quickRender">
          <Aperture :size="15" />
          <span class="ds-btn-label">一键出图</span>
        </button>
        <el-dropdown trigger="click" @command="handleExport">
          <button type="button" class="ds-export-button">
            <Download :size="15" />
            <span class="ds-btn-label">导出</span>
            <ChevronDown :size="12" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="png">
                <Camera :size="14" />线稿 PNG
              </el-dropdown-item>
              <el-dropdown-item command="jpg">
                <Camera :size="14" />线稿 JPG
              </el-dropdown-item>
              <el-dropdown-item command="lineart">
                <FileJson :size="14" />工程文件（.yzline）
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-dropdown trigger="click" @command="handleMore">
          <button type="button" class="ds-icon-button" title="更多操作" aria-label="更多操作">
            <MoreHorizontal :size="16" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="undo" :disabled="!canUndo">
                <Undo2 :size="14" />撤销
              </el-dropdown-item>
              <el-dropdown-item command="redo" :disabled="!canRedo">
                <Redo2 :size="14" />重做
              </el-dropdown-item>
              <el-dropdown-item v-if="state.templateOrigin" command="restore-template" :disabled="galleryBusy" divided>
                <RotateCcw :size="14" />恢复模板
              </el-dropdown-item>
              <el-dropdown-item command="import-lineart" divided>
                <Upload :size="14" />导入线稿（.yzline）
              </el-dropdown-item>
              <el-dropdown-item command="overview" divided>
                <LayoutDashboard :size="14" />项目总览
              </el-dropdown-item>
              <el-dropdown-item v-if="professionalAllowed" command="pro" divided>
                <Sparkles :size="14" />{{ proMode ? '退出专业模式' : '进入专业模式' }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>

    <div
      v-if="stage === 'plan' && (proMode || simpleWorkspace === 'lineart')"
      class="ds-commandbar"
      :class="{ 'is-compact-mobile-2d': state.viewMode === '2d' || props.standalone2d, 'is-simple': !proMode }"
      aria-label="住宅建筑设计"
    >
      <div v-if="state.viewMode === '2d' || props.standalone2d" class="ds-mobile-planbar" aria-label="2D 快捷工具栏">
        <button
          v-if="!proMode"
          type="button"
          class="ds-mobile-template-filter"
          data-testid="mobile-template-filter"
          :class="{ active: leftOpen }"
          :title="leftOpen ? '收起模板筛选' : '筛选本地模板'"
          :aria-label="leftOpen ? '收起模板筛选' : '筛选本地模板'"
          @click="toggleLeftPanel"
        >
          <SlidersHorizontal :size="14" />
          <span>{{ leftOpen ? '收起' : '筛选模板' }}</span>
        </button>
        <el-dropdown
          v-if="proMode"
          class="ds-mobile-dropdown ds-mobile-tool-dropdown"
          trigger="click"
          @command="setPlanToolFromMobile"
        >
          <button
            type="button"
            class="ds-mobile-tool-select"
            data-testid="mobile-plan-tool"
            :title="`绘图工具（当前：${mobilePlanTool.label}）`"
            aria-label="选择绘图工具"
          >
            <component :is="mobilePlanToolIcon" :size="15" />
            <span>{{ mobilePlanToolLabel }}</span>
            <ChevronDown :size="11" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="tool in visiblePlanTools"
                :key="tool.key"
                :command="tool.key"
                :class="{ 'is-active': activeTool === tool.key }"
              >
                <component :is="tool.icon" :size="14" />
                {{ tool.key === 'select' ? '选择 / 查看构件' : tool.label }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <el-dropdown
          class="ds-mobile-dropdown ds-mobile-floor-dropdown"
          trigger="click"
          @command="selectFloorFromMobile"
        >
          <button
            type="button"
            class="ds-mobile-floor-select"
            data-testid="mobile-floor-select"
            :title="`当前楼层：${currentFloorShortLabel}`"
            aria-label="切换楼层"
          >
            <Building2 :size="14" />
            <span>{{ currentFloorShortLabel }}</span>
            <ChevronDown :size="11" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="floor in FLOOR_OPTIONS"
                :key="floor.key"
                :command="floor.key"
                :class="{ 'is-active': state.floor === floor.key }"
              >
                {{ floor.label }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <button
          type="button"
          class="ds-mobile-lineart-cta"
          data-testid="mobile-lineart-cta"
          title="上传整栋房屋平面图片，直接生成 2D 线稿"
          @click="openRasterLineArt"
        >
          <ScanLine :size="15" />
          <span class="ds-mobile-lineart-wide">图片转线稿</span>
          <span class="ds-mobile-lineart-compact">线稿</span>
        </button>

        <el-dropdown
          class="ds-mobile-dropdown ds-mobile-more-dropdown"
          trigger="click"
          @command="handleMobilePlanMore"
        >
          <button
            type="button"
            class="ds-mobile-more"
            data-testid="mobile-plan-more"
            title="更多 2D 工具"
            aria-label="更多 2D 工具"
          >
            <SlidersHorizontal :size="14" />
            <span>更多</span>
            <ChevronDown :size="11" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="tree">
                <PanelLeft :size="14" />{{ proMode ? (leftOpen ? '收起模型树' : '模型树') : (leftOpen ? '收起模板筛选' : '模板筛选') }}
              </el-dropdown-item>
              <el-dropdown-item command="grid" divided>
                <Grid3X3 :size="14" />{{ showGrid ? '隐藏轴网' : '显示轴网' }}
              </el-dropdown-item>
              <el-dropdown-item command="dim">
                <Ruler :size="14" />{{ showDim ? '隐藏尺寸' : '显示尺寸' }}
              </el-dropdown-item>
              <el-dropdown-item v-if="rasterTraceUnderlay" command="underlay">
                <ScanLine :size="14" />{{ showTraceUnderlay ? '隐藏描图底图' : '显示描图底图' }}
              </el-dropdown-item>
              <el-dropdown-item v-if="rasterTraceUnderlay" command="clear-underlay">
                <X :size="14" />清除描图底图
              </el-dropdown-item>
              <el-dropdown-item command="fit" divided>
                <RotateCcw :size="14" />适合窗口
              </el-dropdown-item>
              <el-dropdown-item v-if="state.templateOrigin" command="restore-template" divided>
                <RotateCcw :size="14" />恢复模板
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <button
          type="button"
          class="ds-mobile-reset"
          title="适合窗口"
          aria-label="适合窗口"
          @click="resetView"
        >
          <RotateCcw :size="15" />
        </button>
      </div>

      <div v-if="proMode" class="ds-mobile-panel-actions">
        <button
          type="button"
          :class="{ active: leftOpen }"
          :title="leftOpen ? '收起模型树' : '展开模型树'"
          :aria-label="leftOpen ? '收起模型树' : '展开模型树'"
          :aria-expanded="leftOpen"
          @click="toggleLeftPanel"
        >
          <PanelLeft :size="15" />
        </button>
        <button
          type="button"
          :class="{ active: rightOpen }"
          :title="rightOpen ? '收起属性与工具' : '展开属性与工具'"
          :aria-label="rightOpen ? '收起属性与工具' : '展开属性与工具'"
          :aria-expanded="rightOpen"
          @click="toggleRightPanel"
        >
          <PanelRight :size="15" />
        </button>
      </div>

      <div v-if="proMode && state.viewMode === '2d'" class="ds-toolgroup" aria-label="平面编辑工具">
        <button
          v-for="tool in visiblePlanTools"
          :key="tool.key"
          type="button"
          :class="{ active: activeTool === tool.key }"
          :aria-pressed="activeTool === tool.key"
          :title="tool.key === 'select' ? '选择：点击查看构件' : tool.key === 'wall' ? '画墙：两点画墙，右键/Esc 取消' : '点墙放门窗：自动编号'"
          @click="setPlanTool(tool.key)"
        >
          <component :is="tool.icon" :size="14" />
          {{ tool.label }}
        </button>
        <button
          type="button"
          :class="{ active: showGrid }"
          :aria-pressed="showGrid"
          title="轴网显隐"
          @click="showGrid = !showGrid"
        >
          <Grid3X3 :size="14" />
          轴网
        </button>
        <button
          type="button"
          :class="{ active: showDim }"
          :aria-pressed="showDim"
          title="尺寸标注显隐"
          @click="showDim = !showDim"
        >
          <Ruler :size="14" />
          尺寸
        </button>
        <button
          v-if="proMode"
          type="button"
          class="ds-image-to-line ds-image-to-line-inline"
          title="上传房屋平面图片，直接生成 2D 线稿"
          @click="openRasterLineArt"
        >
          <ScanLine :size="14" />
          图片转线稿
        </button>
        <button
          v-if="rasterTraceUnderlay"
          type="button"
          :class="{ active: showTraceUnderlay }"
          title="显示或隐藏图片线稿描图底图"
          @click="showTraceUnderlay = !showTraceUnderlay"
        >
          <ScanLine :size="14" />
          底图
        </button>
        <button
          v-if="rasterTraceUnderlay"
          type="button"
          title="移除图片线稿底图"
          @click="clearRasterTraceUnderlay"
        >
          <X :size="14" />
          清除底图
        </button>
      </div>

      <div class="ds-viewcontrols">
        <button
          v-if="state.viewMode === '2d' && proMode"
          type="button"
          class="ds-reset ds-image-to-line-mobile"
          title="上传房屋平面图片，直接生成 2D 线稿"
          @click="openRasterLineArt"
        >
          <ScanLine :size="14" />
          转线稿
        </button>
        <div v-if="proMode && !props.standalone2d" class="ds-dimension-switch" role="group" aria-label="二维与三维视图">
          <button
            type="button"
            title="二维平面视图"
            aria-label="二维平面视图"
            :class="{ active: state.viewMode === '2d' }"
            :aria-pressed="state.viewMode === '2d'"
            @click="setViewMode('2d')"
          >
            <Map :size="14" />
            2D
          </button>
          <button
            type="button"
            title="三维模型视图"
            aria-label="三维模型视图"
            :class="{ active: state.viewMode === '3d' }"
            :aria-pressed="state.viewMode === '3d'"
            @click="setViewMode('3d')"
          >
            <Box :size="14" />
            3D
          </button>
        </div>
        <div v-if="state.viewMode === '2d'" class="ds-segment" role="group" aria-label="楼层">
          <button
            v-for="floor in FLOOR_OPTIONS"
            :key="floor.key"
            type="button"
            :class="{ active: state.floor === floor.key }"
            :aria-pressed="state.floor === floor.key"
            @click="selectFloor(floor.key)"
          >
            {{ floor.shortLabel }}
          </button>
        </div>
        <div v-if="state.viewMode === '3d'" class="ds-segment" role="group" aria-label="视图">
          <button
            v-for="view in presentationOptions"
            :key="view.key"
            type="button"
            :class="{ active: state.presentation === view.key }"
            :aria-pressed="state.presentation === view.key"
            @click="setPresentation(view.key)"
          >
            {{ view.label }}
          </button>
        </div>
        <button
          v-if="state.viewMode === '3d' && !photoOverlay && !props.standalone2d"
          type="button"
          class="ds-reset"
          title="把当前 3D 视口离线渲染成真实质感"
          :disabled="photoRendering"
          @click="renderCurrentView"
        >
          <Sparkles :size="14" />
        </button>
        <button
          v-if="photoOverlay"
          type="button"
          class="ds-reset"
          title="返回实时视口"
          @click="photoOverlay = ''"
        >
          <RotateCcw :size="14" />
        </button>
        <button
          type="button"
          class="ds-reset"
          :title="state.viewMode === '2d' ? '适合窗口' : '重置视口'"
          :aria-label="state.viewMode === '2d' ? '适合窗口' : '重置视口'"
          @click="resetView"
        >
          <RotateCcw :size="14" />
        </button>
      </div>
    </div>

    <div
      v-show="lead === 'human' && stage === 'plan' && (proMode || simpleWorkspace === 'lineart')"
      class="ds-workspace"
      :class="proMode ? { 'is-tree-collapsed': !leftOpen, 'is-inspector-collapsed': !rightOpen } : { 'is-simple': true }"
      :style="proMode
        ? { '--ds-tree-width': treeColWidth + 'px', '--ds-right-width': rightColWidth + 'px' }
        : { '--ds-tree-width': simpleColSizes.tree + 'px', '--ds-right-width': simpleColSizes.right + 'px' }"
    >
      <aside v-if="!proMode && pickerOpen" class="ds-tree-panel ds-picker-panel" :class="{ 'is-mobile-open': leftOpen }" aria-label="选户型">
        <div class="ds-picker-scroll">
          <DesignStudioQuickStart
            :busy="galleryBusy"
            :selected-source-key="state.templateOrigin?.sourceKey || ''"
            @use-template="onQuickUseTemplate"
          />
        </div>
      </aside>
      <button
        v-else-if="!proMode && !pickerOpen"
        type="button"
        class="ds-picker-reopen"
        title="展开选户型"
        @click="pickerOpen = true"
      >
        <LayoutGrid :size="15" />
        选户型
      </button>
      <aside v-else-if="proMode" class="ds-tree-panel" :class="{ 'is-mobile-open': leftOpen }" aria-label="模型树">
        <div class="ds-panel-head">
          <div>
            <strong>模型树</strong>
            <span>{{ objectCountLabel }}</span>
          </div>
          <button type="button" title="收起模型树" aria-label="收起模型树" @click="leftOpen = false">
            <PanelLeftClose :size="15" />
          </button>
        </div>
        <label class="ds-search">
          <Search :size="14" />
          <input v-model.trim="treeSearch" type="search" placeholder="搜索房间、构件或材质" />
        </label>
        <div class="ds-tree-scroll">
          <section v-for="section in visibleTree" :key="section.id" class="ds-tree-section">
            <button type="button" class="ds-tree-section-head" @click="toggleSection(section.id)">
              <ChevronRight :size="13" :class="{ open: !collapsedSections.has(section.id) }" />
              <span>{{ section.label }}</span>
              <small>{{ section.items.length }}</small>
            </button>
            <div v-if="!collapsedSections.has(section.id)" class="ds-tree-items">
              <button
                v-for="item in section.items"
                :key="item.id"
                type="button"
                :class="{ active: item.kind === 'room' ? state.roomId === item.id : state.selectedObjectId === item.id }"
                :title="`${item.name} · ${item.type}`"
                @click="selectTreeItem(item)"
              >
                <span class="ds-tree-icon"><component :is="objectIcon(item.type)" :size="13" /></span>
                <span>{{ item.name }}</span>
                <small>{{ item.status === 'locked' ? '锁定' : item.status === 'review' ? '复核' : item.dimensions.split(' × ')[0] }}</small>
              </button>
            </div>
          </section>
        </div>
        <div class="ds-panel-foot" :class="{ 'is-warning': proposal?.checks.some((check) => !check.ok) }">
          <span>设计规范检查</span>
          <strong>{{ passedChecks }}/{{ totalChecks }} 项通过</strong>
        </div>
      </aside>

      <main class="ds-stage-column">
        <div class="ds-stage">
          <div
            v-if="!proMode && galleryLineArt"
            class="ds-gallery-lineart"
            aria-label="图库线稿"
          >
            <img
              v-if="galleryLineArt.imageDataUrl"
              :src="galleryLineArt.imageDataUrl"
              :alt="galleryLineArt.label"
            />
            <div v-else class="ds-gallery-lineart-svg" v-html="galleryLineArt.svg" />
          </div>
          <DesignStudioPlan
            v-else-if="state.viewMode === '2d' || props.standalone2d"
            ref="planRef"
            :floor="state.floor"
            :selected-room-id="state.roomId"
            :tool="activeTool"
            :show-axis="showGrid"
            :show-dim="showDim"
            :simple="!proMode"
            :edit-mode="planEditing"
            :trace-underlay="showTraceUnderlay ? rasterTraceUnderlay : null"
            @select-room="selectPlanRoom"
            @create-model="createModelFromPlan"
            @edited="onPlanEdited"
            @pick="onPicked"
            @edit-request="onEditRequest"
            @exit-edit="exitPlanEditMode"
            @selection-change="onPlanSelectionChange"
          />
          <DesignStudioScene
            v-else-if="!props.standalone2d"
            ref="sceneRef"
            :domain="state.domain"
            :presentation="state.presentation"
            :floor="state.floor"
            :quality="state.quality"
            :lite-assets="props.liteAssets"
            :paused="stage !== 'plan'"
            :selected-object-id="state.selectedObjectId"
            :room-id="state.roomId"
            :room-key="activeShowcaseRoomKey"
            :wall-color="showcaseWallEditable ? showcaseWallColor : ''"
            @select="selectObject"
            @edit-request="onSceneEditRequest"
            @enter-room="enterRoom"
            @floor-change="onSceneFloorChange"
            @error="onSceneError"
          />

          <img
            v-if="photoOverlay"
            class="ds-photo-overlay"
            :src="photoOverlay"
            alt="当前视口真实渲染结果"
          />
          <div v-if="photoRendering" class="ds-photo-progress">真实渲染中 · {{ photoProgress }}%</div>
          <div v-if="selectionChip && !(!proMode && galleryLineArt)" class="ds-selection-chip">
            <span>{{ selectionChip.type }}</span>
            <strong>{{ selectionChip.name }}</strong>
            <small>{{ selectionChip.detail }}</small>
            <button v-if="proMode" type="button" class="ds-selection-chip-edit" @click.stop="openSelectionInspector">
              <SlidersHorizontal :size="12" />编辑
            </button>
            <div v-else class="ds-simple-object-actions">
              <template v-if="selectedFurniture">
                <button type="button" title="向左移动 50mm" aria-label="向左移动" @click.stop="nudgeSimpleSelection(-50, 0)"><ArrowLeft :size="13" /></button>
                <button type="button" title="向上移动 50mm" aria-label="向上移动" @click.stop="nudgeSimpleSelection(0, 50)"><ArrowUp :size="13" /></button>
                <button type="button" title="向下移动 50mm" aria-label="向下移动" @click.stop="nudgeSimpleSelection(0, -50)"><ArrowDown :size="13" /></button>
                <button type="button" title="向右移动 50mm" aria-label="向右移动" @click.stop="nudgeSimpleSelection(50, 0)"><ArrowRight :size="13" /></button>
              </template>
              <button
                v-if="canDeleteSimpleSelection"
                type="button"
                class="is-delete"
                title="删除当前对象"
                aria-label="删除当前对象"
                @click.stop="deleteSimpleSelection"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </div>

          <button
            v-if="!(!proMode && galleryLineArt)"
            type="button"
            class="ds-camera-button"
            title="当前视口全屏查看"
            aria-label="当前视口全屏查看"
            @click="stageExpanded = !stageExpanded"
          >
            <Maximize2 :size="15" />
          </button>

          <div v-if="state.viewMode === '3d' && state.presentation === 'tour'" class="ds-tour-nav">
            <div class="ds-tour-floor">
              <button
                v-for="floor in FLOOR_OPTIONS"
                :key="floor.key"
                type="button"
                :class="{ active: state.floor === floor.key }"
                @click="setFloor(floor.key)"
              >
                {{ floor.label }}
              </button>
            </div>
            <div class="ds-tour-rooms">
              <button
                v-for="room in roomsForFloor"
                :key="room.id"
                type="button"
                :class="{ active: room.id === state.roomId }"
                @click="selectRoom(room.id)"
              >
                {{ room.name }}
              </button>
            </div>
            <button type="button" class="ds-tour-exit" @click="setPresentation('cutaway')">
              <X :size="14" />退出看房
            </button>
          </div>
        </div>

        <footer class="ds-statusbar">
          <span class="ds-status-primary"><i />{{ state.viewMode === '2d' ? 'READY · 2D 平面' : 'READY · 本地演示模型' }}</span>
          <span v-if="state.viewMode === '2d'">
            {{ planEditMode ? '编辑：左键框选/拖物体 · 空格拖动平移 · Esc 退出' : '拖动平移 · 双击线稿进入编辑' }}
          </span>
          <span v-else>结构检查 8/8</span>
          <span>单位 {{ state.viewMode === '2d' ? 'mm · 1:100' : 'mm · 1:50' }}</span>
          <strong>非施工依据</strong>
        </footer>
      </main>

      <aside class="ds-right-panel" :class="{ 'is-mobile-open': rightOpen }" aria-label="住宅设计属性与工具">
        <div v-if="!proMode" class="ds-simple-plan-panel">
          <div class="ds-simple-summary">
            <div v-for="item in simpleSummaryItems" :key="item.label">
              <span>{{ item.label }}</span>
              <strong :title="item.value">{{ item.value }}</strong>
            </div>
          </div>
          <div v-if="state.templateOrigin" class="ds-template-copy-row">
            <div>
              <span>{{ state.templateOrigin.hasOverride ? '管理员修订模板' : '模板副本' }} · 未保存草稿</span>
              <strong :title="state.templateOrigin.name">{{ state.templateOrigin.name }}</strong>
            </div>
            <div class="ds-template-copy-actions">
              <button type="button" :disabled="galleryBusy || templateOverrideBusy" @click="restoreTemplateOrigin">
                <RotateCcw :size="13" />
                <span>{{ galleryBusy ? '恢复中…' : '恢复模板' }}</span>
              </button>
              <button
                v-if="canEditTemplates && state.templateOrigin.editable"
                type="button"
                :disabled="galleryBusy || templateOverrideBusy"
                @click="saveTemplateOverride"
              >
                <Save :size="13" />
                <span>{{ templateOverrideBusy ? '保存中…' : '保存为公共模板' }}</span>
              </button>
              <button
                v-if="canEditTemplates && state.templateOrigin.hasOverride"
                type="button"
                :disabled="galleryBusy || templateOverrideBusy"
                @click="resetTemplateToSource"
              >
                <RotateCcw :size="13" />
                <span>还原源模板</span>
              </button>
            </div>
          </div>
          <div v-if="!galleryLineArt" class="ds-simple-floor-row">
            <span>当前楼层</span>
            <div role="group" aria-label="切换楼层">
              <button
                v-for="floor in FLOOR_OPTIONS"
                :key="floor.key"
                type="button"
                :class="{ active: state.floor === floor.key }"
                @click="selectFloor(floor.key)"
              >
                {{ floor.shortLabel }}
              </button>
              <button
                type="button"
                class="ds-floor-tool"
                title="新增楼层"
                aria-label="新增楼层"
                @click="addSimpleFloor"
              >
                <Plus :size="14" />
              </button>
              <button
                type="button"
                class="ds-floor-tool is-delete"
                title="删除当前楼层"
                aria-label="删除当前楼层"
                :disabled="floorModels().length <= 1"
                @click="removeSimpleFloor"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <section class="ds-simple-ai-block" aria-label="线稿生成图片">
            <div class="ds-simple-ai-head">
              <strong>生成图片</strong>
              <span>直接根据当前线稿生成</span>
            </div>
            <div class="ds-simple-ai-actions">
              <button
                type="button"
                :disabled="simpleEffectBusy || simpleHouseBusy"
                @click="generateSimpleLineartImage('stylized-2d')"
              >
                <Image :size="15" />
                <span>{{ simpleEffectBusy ? '生成中…' : '平面效果图' }}</span>
              </button>
              <button
                type="button"
                class="is-primary"
                :disabled="simpleEffectBusy || simpleHouseBusy || !simplePlanEffect"
                :title="simplePlanEffect ? '基于已生成的平面效果图继续生成' : '先生成平面效果图'"
                @click="generateSimpleLineartImage('render-3d')"
              >
                <Box :size="15" />
                <span>{{ simpleHouseBusy ? '生成中…' : simplePlanEffect ? '完整房屋图' : '先完成平面图' }}</span>
              </button>
            </div>
            <button
              type="button"
              class="ds-simple-ref-btn"
              :disabled="referencePreviewBusy"
              @click="openReferencePreview"
            >
              <Eye :size="13" />
              <span>{{ referencePreviewBusy ? '导出中…' : '查看参考线稿' }}</span>
            </button>
            <div v-if="visibleGeneratedImages.length" class="ds-simple-results">
              <div
                v-for="img in visibleGeneratedImages.slice(0, 6)"
                :key="img.id"
                class="ds-simple-result-card"
              >
                <button
                  type="button"
                  class="ds-simple-result-open"
                  :class="{ 'is-history': !isCurrentGeneration(img) }"
                  :title="generationImageTitle(img)"
                  @click="openGalleryViewer(img)"
                >
                  <img :src="authMediaUrl(img.src)" :alt="img.label" loading="lazy" />
                  <span>
                    <em v-if="!isCurrentGeneration(img)">历史 {{ img.floorLabel || '' }}</em>
                    {{ img.label }}
                    <small v-if="img.model" class="ds-simple-result-model">模型 {{ img.model }}</small>
                    <small
                      v-if="isKnownTextOnlyGeneratedModel(img.model)"
                      class="ds-simple-result-input is-warning"
                    >纯文生图 · 不可作基准</small>
                    <small v-else class="ds-simple-result-input">参考 {{ generationInputShort(img) }}</small>
                  </span>
                </button>
                <button
                  v-if="canUseAsPlanEffectBaseline(img)"
                  type="button"
                  class="ds-simple-result-select"
                  :class="{ 'is-active': simplePlanEffect?.src === img.src }"
                  :title="simplePlanEffect?.src === img.src ? '当前完整房屋图基准' : '设为完整房屋图基准'"
                  @click.stop="setPlanEffectBaseline(img)"
                >
                  <Check :size="11" />
                  <span>{{ simplePlanEffect?.src === img.src ? '基准' : '设为基准' }}</span>
                </button>
                <button
                  v-if="img.canDelete !== false"
                  type="button"
                  class="ds-simple-result-delete"
                  :title="`删除${img.label}`"
                  :aria-label="`删除${img.label}`"
                  @click.stop="deleteGenImage(img)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
            <div v-if="historicalGeneratedImages.length" class="ds-simple-history-row">
              <button type="button" class="ds-simple-history-toggle" @click="historyExpanded = !historyExpanded">
                {{ historyExpanded ? '收起历史结果' : `查看历史结果（${historicalGeneratedImages.length}）` }}
              </button>
            </div>
          </section>
          <div class="ds-simple-utility-actions">
            <button type="button" class="ds-simple-upload" @click="openRasterLineArt">
              <ScanLine :size="14" />
              上传转线稿
            </button>
            <button type="button" class="ds-simple-upload" @click="openLineArtImport">
              <Upload :size="14" />
              导入线稿
            </button>
            <button type="button" class="ds-simple-upload" :class="{ active: fengShuiOpen }" @click="fengShuiOpen = !fengShuiOpen">
              <Compass :size="14" />
              风水参考
            </button>
          </div>
          <div v-if="fengShuiOpen" class="ds-simple-fengshui-inline">
            <DesignStudioSimpleFengShui :floor="state.floor" />
          </div>
        </div>
        <template v-else>
        <div class="ds-panel-head ds-right-head">
          <div class="ds-right-tabs" role="tablist" aria-label="右侧面板">
            <button
              type="button"
              role="tab"
              :aria-selected="rightTab === 'inspector'"
              :class="{ active: rightTab === 'inspector' }"
              @click="rightTab = 'inspector'"
            >
              <SlidersHorizontal :size="14" />对象
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="rightTab === 'layout'"
              :class="{ active: rightTab === 'layout' }"
              @click="rightTab = 'layout'"
            >
              <Sofa :size="14" />布置
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="rightTab === 'showcase'"
              :class="{ active: rightTab === 'showcase' }"
              @click="rightTab = 'showcase'"
            >
              <Camera :size="14" />样板间
            </button>
            <button
              v-if="proMode"
              type="button"
              role="tab"
              :aria-selected="rightTab === 'site'"
              :class="{ active: rightTab === 'site' }"
              @click="rightTab = 'site'"
            >
              <House :size="14" />场地
            </button>
            <button
              v-if="proMode"
              type="button"
              role="tab"
              :aria-selected="rightTab === 'quality'"
              :class="{ active: rightTab === 'quality' }"
              @click="rightTab = 'quality'"
            >
              <ShieldCheck :size="14" />复核
            </button>
            <button
              v-if="proMode"
              type="button"
              role="tab"
              :aria-selected="rightTab === 'assets'"
              :class="{ active: rightTab === 'assets' }"
              @click="rightTab = 'assets'"
            >
              <Images :size="14" />素材
            </button>
            <button
              v-if="proMode"
              type="button"
              role="tab"
              :aria-selected="rightTab === 'assistant'"
              :class="{ active: rightTab === 'assistant' }"
              @click="rightTab = 'assistant'"
            >
              <Sparkles :size="14" />AI
            </button>
          </div>
          <button type="button" title="收起面板" aria-label="收起属性与工具" @click="rightOpen = false">
            <PanelRightClose :size="15" />
          </button>
        </div>

        <div v-if="rightTab === 'inspector'" class="ds-inspector">
          <section v-if="selectedFurniture" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><Boxes :size="17" /></span>
              <div>
                <strong>{{ selectedFurniture.name }}</strong>
                <small>固定家具 · {{ floorLabel(selectedFurniture.floor) }} · 可拖拽编辑</small>
              </div>
              <button type="button" title="在视口中聚焦" aria-label="在视口中聚焦" @click="focusSelection">
                <Focus :size="14" />
              </button>
            </div>
            <dl class="ds-properties">
              <div><dt>占地</dt><dd>{{ selectedFurnitureFp?.w }} × {{ selectedFurnitureFp?.h }} mm</dd></div>
              <div><dt>高度</dt><dd>{{ selectedFurniture.height }} mm</dd></div>
              <div><dt>旋转</dt><dd>{{ selectedFurniture.rotation ?? 0 }}°</dd></div>
              <div><dt>中心 X / Y</dt><dd>{{ selectedFurniture.x + (selectedFurnitureFp?.w ?? 0) / 2 }} / {{ selectedFurniture.y + (selectedFurnitureFp?.h ?? 0) / 2 }} mm</dd></div>
            </dl>
            <div class="ds-furniture-edit">
              <label class="ds-name-edit">名称<el-input :model-value="selectedFurniture.name" @change="(value: string) => renameSelectedFurniture(value)" /></label>
              <label>宽 mm<el-input-number :model-value="selectedFurniture.w" :min="200" :max="8000" :step="50" @change="setFurnitureWidth" /></label>
              <label>深 mm<el-input-number :model-value="selectedFurniture.h" :min="200" :max="8000" :step="50" @change="setFurnitureDepth" /></label>
              <label>高 mm<el-input-number :model-value="selectedFurniture.height" :min="100" :max="3000" :step="50" @change="setFurnitureHeight" /></label>
              <label>中心 X<el-input-number :model-value="Math.round(selectedFurniture.x + (selectedFurnitureFp?.w ?? 0) / 2)" :min="0" :max="13600" :step="50" @change="setFurnitureCenterX" /></label>
              <label>中心 Y<el-input-number :model-value="Math.round(selectedFurniture.y + (selectedFurnitureFp?.h ?? 0) / 2)" :min="0" :max="8400" :step="50" @change="setFurnitureCenterY" /></label>
              <div class="ds-furniture-actions">
                <button type="button" @click="rotateSelectedFurniture">旋转 90°</button>
                <button type="button" @click="removeSelectedFurniture">删除家具</button>
                <button type="button" @click="resetFurniture">恢复默认</button>
              </div>
              <div class="ds-material-picker">
                <span>材质款式</span>
                <button
                  v-for="[key, label] in FURNITURE_MATERIALS"
                  :key="key"
                  type="button"
                  :class="{ active: selectedFurniture.material === key }"
                  @click="changeFurnitureMaterial(key)"
                >
                  {{ label }}
                </button>
              </div>
              <div class="ds-material-picker ds-furniture-swap">
                <span>换成其他家具</span>
                <div class="ds-swap-chips">
                  <button
                    v-for="tpl in FURNITURE_TEMPLATES"
                    :key="tpl.key"
                    type="button"
                    @click="swapSelectedFurniture(tpl)"
                  >
                    {{ tpl.name }}
                  </button>
                </div>
              </div>
            </div>
            <div v-if="selectedFurniture.invalid" class="ds-invalid-warning">
              <TriangleAlert :size="13" />
              <span>与墙体相交：3D 视口中红色高亮，移动或改尺寸后自动消除</span>
            </div>
          </section>

          <section v-else-if="selectedRoom" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><House :size="17" /></span>
              <div>
                <strong>{{ roomDisplayName(selectedRoom.id, selectedRoom.name) }}</strong>
                <small>房间 · {{ floorLabel(selectedRoom.floor) }} · 点 2D 房间名可选中</small>
              </div>
            </div>
            <dl class="ds-properties">
              <div><dt>默认名</dt><dd>{{ roomDisplayName(selectedRoom.id, selectedRoom.name) }}</dd></div>
            </dl>
            <div class="ds-furniture-edit">
              <label class="ds-name-edit">名称<el-input :model-value="roomDisplayName(selectedRoom!.id, selectedRoom!.name)" @change="(value: string) => renameRoomById(selectedRoom!.id, value)" /></label>
            </div>
          </section>

          <section v-else-if="selectedOpening" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><DoorOpen :size="17" /></span>
              <div>
                <strong>{{ selectedOpening.code }}</strong>
                <small>{{ selectedOpening.kind === 'door' ? '门' : '窗' }} · {{ floorLabel(state.floor) }} · 可编辑</small>
              </div>
            </div>
            <dl class="ds-properties">
              <div><dt>宽度</dt><dd>{{ selectedOpening.width }} mm</dd></div>
              <div><dt>类型</dt><dd>{{ selectedOpening.kind === 'door' ? '门 M 系列' : '窗 C 系列' }}</dd></div>
            </dl>
            <div class="ds-furniture-edit">
              <label>宽 mm<el-input-number :model-value="selectedOpening.width" :min="300" :max="4000" :step="50" @change="(value: number | undefined) => patchOpeningWidth(value)" /></label>
              <label>沿墙位置<el-input-number :model-value="Math.round(selectedOpening.center)" :min="0" :max="50000" :step="50" @change="(value: number | undefined) => patchOpeningCenter(value)" /></label>
              <div class="ds-furniture-actions">
                <button type="button" @click="deleteSelectedOpening">删除门窗</button>
              </div>
            </div>
          </section>

          <section v-else-if="selectedWall" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><Frame :size="17" /></span>
              <div>
                <strong>{{ selectedWall.kind === 'external' ? '外墙' : '内墙' }}</strong>
                <small>{{ selectedWall.id }} · {{ floorLabel(state.floor) }}</small>
              </div>
            </div>
            <dl class="ds-properties">
              <div><dt>长度</dt><dd>{{ Math.round(wallLength(selectedWall)) }} mm</dd></div>
              <div><dt>厚度</dt><dd>{{ selectedWall.thickness }} mm</dd></div>
            </dl>
            <div class="ds-furniture-edit">
              <label>中心 X<el-input-number :model-value="Math.round((selectedWall.x1 + selectedWall.x2) / 2)" :min="-10000" :max="40000" :step="50" @change="(value: number | undefined) => patchWallCenter('x', value)" /></label>
              <label>中心 Y<el-input-number :model-value="Math.round((selectedWall.y1 + selectedWall.y2) / 2)" :min="-10000" :max="40000" :step="50" @change="(value: number | undefined) => patchWallCenter('y', value)" /></label>
              <div class="ds-furniture-actions">
                <button type="button" @click="deleteSelectedWall">删除墙体</button>
              </div>
            </div>
          </section>

          <section v-else-if="selectedObject" class="ds-inspector-card">
            <div class="ds-object-title">
              <span><component :is="objectIcon(selectedObject.type)" :size="17" /></span>
              <div>
                <strong>{{ selectedObject.name }}</strong>
                <small>{{ selectedObject.type }} · {{ roomName(selectedObject.roomId) }}</small>
              </div>
              <button type="button" title="在视口中聚焦" aria-label="在视口中聚焦" @click="focusSelection">
                <Focus :size="14" />
              </button>
            </div>
            <dl class="ds-properties">
              <div><dt>尺寸</dt><dd>{{ selectedObject.dimensions }}</dd></div>
              <div><dt>材质</dt><dd>{{ selectedObject.material }}</dd></div>
              <div><dt>楼层</dt><dd>{{ objectFloorLabel(selectedObject.floor) }}</dd></div>
              <div><dt>状态</dt><dd>{{ statusLabel(selectedObject.status) }}</dd></div>
            </dl>
          </section>

          <section v-else class="ds-empty-inspector">
            <span><MousePointer2 :size="20" /></span>
            <strong>未选择对象</strong>
            <p>在 2D 平面或 3D 视口点选房间、墙体、门窗或家具，这里会显示可编辑参数。</p>
          </section>

        </div>

        <div v-else-if="rightTab === 'showcase'" class="ds-inspector ds-showcase-panel">
          <section class="ds-showcase-section">
            <header>
              <span>3D SHOWCASE</span>
              <strong>样板间工作面</strong>
            </header>
            <div class="ds-showcase-modes" role="group" aria-label="样板间工作模式">
              <button type="button" :class="{ active: state.presentation === 'quality' }" @click="enterShowcaseMode('quality')">
                样板间
              </button>
              <button type="button" :class="{ active: state.presentation === 'cutaway' || allPlanFloors().includes(state.presentation) }" @click="enterShowcaseMode('working')">
                自由摆放
              </button>
              <button type="button" :class="{ active: state.presentation === 'top' }" @click="enterShowcaseMode('top')">
                正交俯视
              </button>
              <button type="button" :class="{ active: state.presentation === 'tour' }" @click="enterWholeHouseTour">
                全屋漫游
              </button>
            </div>
            <p class="ds-showcase-note">{{ showcaseModeHint }}</p>
          </section>

          <section class="ds-showcase-section">
            <header>
              <span>LAYOUT SNAPSHOTS</span>
              <strong>布局方案</strong>
            </header>
            <div class="ds-showcase-actions">
              <button type="button" class="primary" @click="saveCurrentShowcaseLayout">
                <Save :size="13" />保存当前布局
              </button>
              <button type="button" :disabled="!showcaseHasReference" @click="restoreShowcaseReference">
                <RotateCcw :size="13" />恢复样板间
              </button>
            </div>
            <div v-if="showcaseLayoutList.length" class="ds-showcase-layouts">
              <div v-for="layout in showcaseLayoutList" :key="layout.id">
                <span>
                  <strong>{{ layout.name }}</strong>
                  <small>{{ formatShowcaseLayoutTime(layout.createdAt) }}</small>
                </span>
                <button type="button" title="恢复此布局" @click="restoreShowcaseLayoutRecord(layout)">
                  <RotateCcw :size="13" />
                </button>
                <button type="button" title="删除此布局" @click="deleteShowcaseLayout(layout.id)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
            <p v-else class="ds-showcase-note">还没有命名布局。调整家具后可保存为“留宿版”“预算版”等方案。</p>
          </section>

          <section class="ds-showcase-section">
            <header>
              <span>WALL FINISH</span>
              <strong>整间墙面试色</strong>
            </header>
            <label class="ds-showcase-field">
              <span>当前房间</span>
              <select :value="activeShowcaseRoomKey" @change="onShowcaseRoomChange">
                <option v-for="room in showcaseRooms" :key="room.id" :value="room.id">
                  {{ room.name }}
                </option>
              </select>
            </label>
            <div class="ds-showcase-swatches" aria-label="墙面颜色">
              <button
                v-for="preset in SHOWCASE_WALL_PRESETS"
                :key="preset.key"
                type="button"
                :title="preset.label"
                :aria-label="preset.label"
                :class="{ active: showcaseWallColor.toLowerCase() === preset.value.toLowerCase() }"
                :style="{ background: preset.value }"
                :disabled="!showcaseWallEditable"
                @click="applyShowcaseWallColor(preset.value)"
              />
            </div>
            <div class="ds-showcase-color-row">
              <label>
                <span>自定义</span>
                <input
                  type="color"
                  :value="showcaseWallColor"
                  :disabled="!showcaseWallEditable"
                  @change="(event) => applyShowcaseWallColor((event.target as HTMLInputElement).value)"
                />
              </label>
              <button type="button" :disabled="!showcaseWallEditable" @click="resetShowcaseWallColor">
                <RotateCcw :size="13" />恢复原色
              </button>
            </div>
            <p v-if="!showcaseWallEditable" class="ds-showcase-note">
              厨房、卫生间、浴室与露台保留固定砖面，不参与整间乳胶漆试色。
            </p>
          </section>

          <section class="ds-showcase-section">
            <header>
              <span>REAL PRODUCT</span>
              <strong>商品资料</strong>
            </header>
            <template v-if="selectedFurniture">
              <div class="ds-product-head">
                <img v-if="selectedFurniture.product?.imageUrl" :src="selectedFurniture.product.imageUrl" alt="" />
                <span v-else><Boxes :size="20" /></span>
                <div>
                  <strong>{{ selectedFurniture.product?.title || selectedFurniture.name }}</strong>
                  <small>{{ PRODUCT_ASSET_STATUS_LABELS[selectedFurniture.product?.status || 'parametric'] }}</small>
                </div>
              </div>
              <div class="ds-product-grid">
                <label>
                  <span>商品名称</span>
                  <input
                    type="text"
                    :value="selectedFurniture.product?.title || ''"
                    placeholder="例如：BILD 装饰画"
                    @change="(event) => patchSelectedProduct({ title: (event.target as HTMLInputElement).value })"
                  />
                </label>
                <label>
                  <span>来源链接</span>
                  <input
                    type="url"
                    :value="selectedFurniture.product?.sourceUrl || ''"
                    placeholder="https://..."
                    @change="(event) => patchSelectedProduct({ sourceUrl: (event.target as HTMLInputElement).value })"
                  />
                </label>
                <label>
                  <span>价格</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    :value="selectedFurniture.product?.price ?? ''"
                    @change="(event) => setSelectedProductPrice((event.target as HTMLInputElement).value)"
                  />
                </label>
                <label>
                  <span>币种</span>
                  <input
                    type="text"
                    maxlength="6"
                    :value="selectedFurniture.product?.currency || 'CNY'"
                    @change="(event) => patchSelectedProduct({ currency: (event.target as HTMLInputElement).value })"
                  />
                </label>
                <label>
                  <span>资产状态</span>
                  <select
                    :value="selectedFurniture.product?.status || 'parametric'"
                    @change="(event) => setSelectedProductStatus((event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="status in PRODUCT_STATUS_OPTIONS" :key="status" :value="status">
                      {{ PRODUCT_ASSET_STATUS_LABELS[status] }}
                    </option>
                  </select>
                </label>
                <label>
                  <span>模型地址</span>
                  <input
                    type="url"
                    :value="selectedFurniture.product?.modelUrl || ''"
                    placeholder="GLB / GLTF URL"
                    @change="(event) => patchSelectedProduct({ modelUrl: (event.target as HTMLInputElement).value, status: (event.target as HTMLInputElement).value ? 'reconstructed' : 'parametric' })"
                  />
                </label>
                <label class="wide">
                  <span>商品图片地址</span>
                  <input
                    type="url"
                    :value="selectedFurniture.product?.imageUrl || ''"
                    placeholder="https://..."
                    @change="(event) => patchSelectedProduct({ imageUrl: (event.target as HTMLInputElement).value })"
                  />
                </label>
                <label class="wide">
                  <span>备注</span>
                  <input
                    type="text"
                    :value="selectedFurniture.product?.note || ''"
                    placeholder="尺寸出处、评论读取情况或人工复核说明"
                    @change="(event) => patchSelectedProduct({ note: (event.target as HTMLInputElement).value })"
                  />
                </label>
              </div>
              <div class="ds-product-meta">
                <span>采集 {{ selectedFurniture.product?.capturedAt || '未记录' }}</span>
                <span>评论 {{ selectedFurniture.product?.commentsRead ? '已读取' : '未读取' }}</span>
                <span>尺寸来源 {{ selectedFurniture.product?.dimensionsSource || '当前模型参数' }}</span>
              </div>
              <div class="ds-reconstruct-box">
                <div class="ds-reconstruct-head">
                  <span>
                    <strong>商品图转近似 3D</strong>
                    <small>Replicate · TRELLIS</small>
                  </span>
                  <em :class="{ ready: reconstruct3d.hasReplicateToken }">
                    {{ reconstruct3d.hasReplicateToken ? '已连接' : '未配置' }}
                  </em>
                </div>
                <div v-if="!reconstruct3d.hasReplicateToken" class="ds-reconstruct-token">
                  <input
                    v-model.trim="reconstruct3d.token"
                    type="password"
                    autocomplete="off"
                    placeholder="粘贴 Replicate API Token"
                  />
                  <button type="button" :disabled="reconstruct3d.savingToken" @click="saveReplicateToken">
                    {{ reconstruct3d.savingToken ? '保存中…' : '保存 Token' }}
                  </button>
                </div>
                <div class="ds-reconstruct-actions">
                  <button type="button" :disabled="reconstructBusy" @click="reconstructImageInput?.click()">
                    <Upload :size="13" />{{ reconstruct3d.referenceName || '选择商品参考图' }}
                  </button>
                  <button type="button" class="primary" :disabled="!reconstructCanStart" @click="startProductReconstruction">
                    <Sparkles :size="13" />{{ reconstructBusy ? '生成中…' : '生成近似 3D' }}
                  </button>
                  <button v-if="reconstructBusy" type="button" @click="cancelProductReconstruction">终止</button>
                </div>
                <img v-if="reconstruct3d.referenceDataUrl" class="ds-reconstruct-preview" :src="reconstruct3d.referenceDataUrl" alt="商品图转 3D 参考图" />
                <p class="ds-reconstruct-state" :class="{ error: !!reconstruct3d.error }">
                  {{ reconstruct3d.error || reconstructStageLabel }}
                </p>
                <input
                  ref="reconstructImageInput"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="ds-hidden-file"
                  @change="onReconstructImageChange"
                />
              </div>
              <div class="ds-showcase-actions">
                <button
                  v-if="selectedFurniture.product?.sourceUrl"
                  type="button"
                  @click="openProductSource(selectedFurniture.product.sourceUrl)"
                >
                  <Eye :size="13" />查看原商品
                </button>
                <button type="button" @click="applyFurnitureDimensionsAsProductSource">
                  <Ruler :size="13" />记录当前尺寸出处
                </button>
              </div>
            </template>
            <p v-else class="ds-showcase-note">在 2D 或 3D 视口中选中家具后，可录入真实商品、价格、链接和模型状态。</p>
          </section>

          <section class="ds-showcase-section">
            <header>
              <span>BUDGET</span>
              <strong>本层预算汇总</strong>
            </header>
            <div class="ds-showcase-budget">
              <div><span>家具件数</span><strong>{{ showcaseBudget.totalItems }}</strong></div>
              <div><span>已记录价格</span><strong>{{ showcaseBudget.pricedItems }}</strong></div>
              <div><span>未记录价格</span><strong>{{ showcaseBudget.unpricedItems }}</strong></div>
            </div>
            <div class="ds-budget-totals">
              <strong v-for="line in showcaseBudgetLines" :key="line">{{ line }}</strong>
            </div>
            <p class="ds-showcase-note">预算仅汇总当前楼层的缓存价格，不含运费、安装与页面优惠变化。</p>
          </section>

          <section class="ds-showcase-section">
            <header>
              <span>LOCAL ASSETS</span>
              <strong>模型与烘焙</strong>
            </header>
            <div class="ds-blender-status" :class="{ ready: blenderCapability.installed }">
              <strong>{{ blenderCapability.loading ? '正在探测 Blender…' : blenderCapability.installed ? `Blender ${blenderCapability.version || ''}` : '未检测到 Blender' }}</strong>
              <small>{{ blenderCapability.installed ? '可继续做本地 GLB 导出与烘焙' : (blenderCapability.hint || '请安装 Blender 或设置 YZ_BLENDER_PATH') }}</small>
            </div>
            <div class="ds-showcase-actions">
              <button type="button" :disabled="blenderCapability.loading" @click="refreshBlenderCapability">
                <RotateCcw :size="13" />重新检测
              </button>
              <button type="button" @click="exportCurrentSceneGlb()">
                <Download :size="13" />导出当前场景 GLB
              </button>
            </div>
            <div class="ds-showcase-actions">
              <button type="button" @click="catalogInput?.click()">
                <Upload :size="13" />导入商品资料
              </button>
              <button type="button" @click="downloadProductCatalogTemplate">
                <Download :size="13" />下载 CSV 模板
              </button>
            </div>
            <input
              ref="catalogInput"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              class="ds-hidden-file"
              @change="onProductCatalogFile"
            />
          </section>
        </div>

        <div v-else-if="rightTab === 'layout'" class="ds-inspector">
          <section class="ds-furniture-library" aria-label="家具库">
            <header>
              <span>LAYOUT</span>
              <strong>家具库 · 点击放置到 {{ floorLabel(state.floor) }}</strong>
              <div class="ds-sample-switch" role="group" aria-label="样例切换">
                <button type="button" :class="{ active: activePresetName() === 'villa3f' }" @click="switchSample('villa3f')">现代别墅</button>
                <button type="button" :class="{ active: activePresetName() === 'villa118' }" @click="switchSample('villa118')">118㎡ 三居</button>
                <button type="button" :class="{ active: activePresetName() === 'courtyard' }" @click="switchSample('courtyard')">中式宅院</button>
              </div>
              <label class="ds-ai-instruction">
                <el-input
                  v-model.trim="aiInstruction"
                  type="textarea"
                  :rows="2"
                  resize="none"
                  placeholder="告诉 AI 你的布局需求，如：主卧要双人床+衣柜，客厅留观影区，厨房要岛台"
                  @keydown.enter.prevent="runAiInstruction"
                />
              </label>
              <button type="button" class="ds-ai-layout" @click="runAiInstruction">
                <Sparkles :size="12" />AI 生成布局
              </button>
              <button type="button" class="ds-ai-layout" @click="runAiLayout">
                规则布局（无 LLM 时兜底）
              </button>
              <button type="button" class="ds-clear-furniture" @click="onClearFurniture">
                清空家具 · 重新布局
              </button>
              <button type="button" class="ds-clear-furniture" @click="onStartFromScratch">
                从零开始 · 空户型自己画
              </button>
            </header>
            <div class="ds-furniture-grid">
              <button
                v-for="template in FURNITURE_TEMPLATES"
                :key="template.key"
                type="button"
                @click="addFromTemplate(template)"
              >
                <strong>{{ template.name }}</strong>
                <small>{{ template.shape === 'circle' ? `Ø${template.w}` : `${template.w}×${template.h}` }} · 高 {{ template.height }}</small>
              </button>
            </div>
          </section>
        </div>

        <div v-else-if="rightTab === 'site'" class="ds-inspector">
          <DesignStudioSitePanel
            @floors-changed="onFloorsChanged"
            @site-changed="onSiteChanged"
            @open-raster-line-art="openRasterLineArt"
          />
          <DesignStudioPlanMatcher
            @apply-plan="applyMatchedFloorplan"
            @show-exterior="showRemoteExterior"
          />
        </div>

        <div v-else-if="rightTab === 'quality'" class="ds-inspector">
          <section class="ds-check-card">
            <header>
              <span>PROJECT CHECK</span>
              <strong>{{ passedChecks }}/{{ totalChecks }}</strong>
            </header>
            <div v-for="check in activeChecks" :key="check.label" :class="{ 'is-warning': !check.ok }">
              <Check v-if="check.ok" :size="13" />
              <TriangleAlert v-else :size="13" />
              <span>{{ check.label }}</span>
            </div>
          </section>
          <section class="ds-check-card" :class="{ 'has-error': jiangxiReview.summary.errors }" aria-label="江西农房规则检查">
            <header>
              <span>JIANGXI RULES</span>
              <strong>{{ jiangxiStatusLabel }}</strong>
            </header>
            <div
              v-for="finding in jiangxiReview.findings"
              :key="finding.id"
              :class="{ 'is-warning': finding.status !== 'pass' }"
            >
              <Check v-if="finding.status === 'pass'" :size="13" />
              <TriangleAlert v-else :size="13" />
              <span>
                <strong>{{ finding.message }}</strong>
                <small v-if="finding.source">{{ finding.source }}</small>
              </span>
            </div>
          </section>
          <DesignStudioQuality @focus="onQualityFocus" />
        </div>

        <div v-else-if="rightTab === 'assets'" class="ds-inspector">
          <DesignStudioAssets />
        </div>

        <div v-else class="ds-inspector ds-ai-tab">
          <section v-if="proposal" class="ds-proposal" aria-label="AI 变更审阅">
            <header>
              <div>
                <span>AI 变更审阅</span>
                <strong>{{ proposal.title }}</strong>
              </div>
              <button type="button" title="关闭提案" aria-label="关闭提案" @click="proposalDismissed = true">
                <X :size="14" />
              </button>
            </header>
            <div class="ds-proposal-diff">
              <div>
                <span>变更前</span>
                <p>{{ proposal.before }}</p>
              </div>
              <div>
                <span>变更后</span>
                <p>{{ proposal.after }}</p>
              </div>
            </div>
            <div class="ds-proposal-scope">
              <span>影响范围</span>
              <code v-for="id in proposal.scope" :key="id">{{ id }}</code>
            </div>
            <ul>
              <li v-for="item in proposal.impact" :key="item">{{ item }}</li>
            </ul>
            <div class="ds-proposal-checks">
              <span v-for="check in proposal.checks" :key="check.label" :class="{ warning: !check.ok }">
                <Check v-if="check.ok" :size="12" />
                <TriangleAlert v-else :size="12" />
                {{ check.label }}
              </span>
            </div>
            <div class="ds-proposal-actions">
              <button type="button" class="secondary" @click="rejectProposal">拒绝</button>
              <button type="button" class="primary" @click="acceptProposal">接受变更到 rev {{ nextRevision(project.revision) }}</button>
            </div>
          </section>
          <button v-else-if="proposalDismissed" type="button" class="ds-reopen-proposal" @click="proposalDismissed = false">
            <Sparkles :size="14" />重新打开 AI 变更提案
          </button>
          <DesignStudioAssistant
            class="ds-embedded-assistant"
            :domain="state.domain"
            :selected-object="selectedObject"
          />
        </div>
        </template>
      </aside>
      <div
        v-if="canResizeCols && (proMode ? treeColWidth > 0 : pickerOpen)"
        class="ds-col-resizer"
        :style="{ left: (proMode ? treeColWidth : simpleColSizes.tree) + 'px' }"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整左栏宽度"
        @mousedown="startColDrag('tree', $event)"
      />
      <div
        v-if="canResizeCols && (proMode ? rightColWidth > 0 : true)"
        class="ds-col-resizer ds-col-resizer-right"
        :style="{ right: (proMode ? rightColWidth : simpleColSizes.right) + 'px' }"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整右栏宽度"
        @mousedown="startColDrag('right', $event)"
      />
      <button
        v-if="isMobileWorkspace && (leftOpen || rightOpen)"
        type="button"
        class="ds-mobile-backdrop"
        aria-label="收起侧栏"
        @click="closeMobilePanels"
      />
    </div>

    <section
      v-if="lead === 'human' && stage === 'plan' && !proMode && simpleWorkspace === 'prompt'"
      class="ds-simple-prompt-host"
      aria-label="提示词 JSON 工作区"
    >
      <PromptJsonStudio
        :project-id="project.id"
        :project-title="project.title"
        :revision="project.revision"
        :source-view="`线稿 · ${simplePlanSize.widthMm}×${simplePlanSize.depthMm} mm`"
        simple
        :reference-image-data-url="simpleReferenceDataUrl"
        :reference-label="simpleReferenceLabel"
        @notice="showNotice"
      />
    </section>

    <Teleport to="body">
      <div v-if="galleryViewer" class="ds-gen-viewer" role="dialog" aria-modal="true" @click="closeGalleryViewer">
        <div class="ds-gen-viewer-body" :class="{ 'is-compare': galleryViewerMode === 'compare' }" @click.stop>
          <header class="ds-gen-viewer-head">
            <div class="ds-gen-viewer-title">
              <strong>{{ galleryViewer.sourceRevision === project.revision ? '当前' : '历史' }} · {{ galleryViewer.label }}</strong>
              <span class="ds-gen-model">输入参考图：{{ generationInputLabel(galleryViewer) }}</span>
              <span v-if="galleryViewer.model" class="ds-gen-model">模型：{{ galleryViewer.model }}</span>
            </div>
            <div class="ds-gen-viewer-tabs" role="tablist" aria-label="图片查看方式">
              <button
                type="button"
                role="tab"
                :aria-selected="galleryViewerMode === 'image'"
                :class="{ active: galleryViewerMode === 'image' }"
                @click="setGalleryViewerMode('image')"
              >
                <Image :size="13" />效果图
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="galleryViewerMode === 'compare'"
                :class="{ active: galleryViewerMode === 'compare' }"
                @click="setGalleryViewerMode('compare')"
              >
                <PanelLeft :size="13" />左右对比
              </button>
            </div>
            <div class="ds-gen-viewer-actions">
              <button type="button" class="ds-gen-btn" @click="copyGenImage(galleryViewer)">
                <Copy :size="14" />
                复制图片
              </button>
              <button type="button" class="ds-gen-btn" @click="downloadGenImage(galleryViewer)">
                <Download :size="14" />
                保存
              </button>
              <button
                v-if="canUseAsPlanEffectBaseline(galleryViewer)"
                type="button"
                class="ds-gen-btn"
                :class="{ 'is-active': simplePlanEffect?.src === galleryViewer.src }"
                @click="setPlanEffectBaseline(galleryViewer)"
              >
                <Check :size="14" />
                {{ simplePlanEffect?.src === galleryViewer.src ? '当前基准' : '设为基准' }}
              </button>
              <button
                v-if="galleryViewer.canDelete !== false"
                type="button"
                class="ds-gen-btn is-danger"
                @click="deleteGenImage(galleryViewer)"
              >
                <Trash2 :size="14" />
                删除
              </button>
              <button type="button" class="ds-icon-button" aria-label="关闭" @click="closeGalleryViewer">
                <X :size="16" />
              </button>
            </div>
          </header>
          <div v-if="galleryViewerMode === 'image'" class="ds-gen-viewer-single" role="tabpanel">
            <img :src="authMediaUrl(galleryViewer.src)" :alt="galleryViewer.label" />
          </div>
          <div v-else class="ds-gen-viewer-compare-grid" role="tabpanel">
            <figure class="ds-gen-compare-pane">
              <figcaption>
                <span><ScanLine :size="14" />当前线稿</span>
                <small>{{ galleryViewer.floorLabel || currentFloorLabel }}</small>
              </figcaption>
              <div class="ds-gen-compare-stage">
                <img v-if="galleryViewerLineArt" :src="galleryViewerLineArt" alt="当前楼层线稿" />
                <span v-else class="ds-gen-compare-loading">
                  <ScanLine :size="20" />
                  {{ galleryViewerLineArtBusy ? '正在生成线稿…' : '暂未生成线稿' }}
                </span>
              </div>
            </figure>
            <figure class="ds-gen-compare-pane">
              <figcaption>
                <span><Image :size="14" />平面效果图</span>
                <small v-if="galleryViewer.model">{{ galleryViewer.model }}</small>
              </figcaption>
              <div class="ds-gen-compare-stage">
                <img :src="authMediaUrl(galleryViewer.src)" :alt="galleryViewer.label" />
              </div>
            </figure>
          </div>
        </div>
      </div>
      <div v-if="referencePreviewSrc" class="ds-gen-viewer" role="dialog" aria-modal="true" @click="referencePreviewSrc = ''">
        <div class="ds-gen-viewer-body" @click.stop>
          <header class="ds-gen-viewer-head">
            <div class="ds-gen-viewer-title">
              <strong>参考线稿</strong>
            </div>
            <div>
              <button type="button" class="ds-gen-btn" @click="downloadReferencePreview">
                <Download :size="14" />
                保存
              </button>
              <button type="button" class="ds-icon-button" aria-label="关闭" @click="referencePreviewSrc = ''">
                <X :size="16" />
              </button>
            </div>
          </header>
          <img :src="referencePreviewSrc" alt="参考线稿" />
        </div>
      </div>
    </Teleport>

    <DesignStudioExpressionCenter
      v-if="lead === 'human' && stage === 'express'"
      :project-id="project.id"
      :project-title="project.title"
      :revision="project.revision"
      :domain="state.domain"
      :floor="state.floor"
      :source-view="expressionSourceView"
      :initial-kind="expressionInitialKind"
      :capture-viewport="captureExpressionViewport"
      @notice="showNotice"
    />

    <DesignStudioRasterLineArt
      v-model="rasterLineArtOpen"
      @apply="applyRasterLineArt"
      @apply-underlay="applyRasterLineArtUnderlay"
      @notice="showNotice"
    />

    <section v-if="lead === 'human' && stage === 'deliver'" class="ds-delivery-center" aria-label="设计交付中心">
      <header class="ds-delivery-head">
        <div>
          <span>DELIVERY · rev {{ project.revision }}</span>
          <h1>{{ project.title }} · 交付中心</h1>
          <p>图纸、提示词 JSON 与项目交换文件均绑定当前模型版本。</p>
        </div>
        <button type="button" @click="openStage('plan')">
          <Box :size="14" />返回方案
        </button>
      </header>
      <div class="ds-delivery-grid">
        <section>
          <header><FileText :size="16" /><div><strong>工程图与图集</strong><small>确定性模型派生</small></div></header>
          <button type="button" @click="downloadPlanSvg">
            <FileImage :size="15" /><span><strong>当前楼层平面 SVG</strong><small>适合预览与排版</small></span>
          </button>
          <button type="button" @click="downloadPlanDxf">
            <FileImage :size="15" /><span><strong>当前楼层平面 DXF</strong><small>AutoCAD / 中望 / 浩辰</small></span>
          </button>
          <button type="button" @click="downloadDrawingPackage">
            <FileText :size="15" /><span><strong>整套图集</strong><small>目录、平面、总平面与表格</small></span>
          </button>
          <button type="button" @click="exportDrawingPdf">
            <Download :size="15" /><span><strong>整套图集 PDF</strong><small>服务端 A3 横向直出</small></span>
          </button>
        </section>
        <section>
          <header><MessageSquareText :size="16" /><div><strong>提示词 JSON</strong><small>固定选项 · 本地拼装</small></div></header>
          <button type="button" @click="openExpression('prompt-pack')">
            <MessageSquareText :size="15" /><span><strong>提示词 JSON</strong><small>固定选项 · 本地拼装 · 嵌套 JSON</small></span>
          </button>
        </section>
        <section>
          <header><Boxes :size="16" /><div><strong>项目交换</strong><small>可继续编辑或归档</small></div></header>
          <button type="button" @click="downloadProjectSnapshot">
            <FileJson :size="15" /><span><strong>项目快照 JSON</strong><small>含项目版本与模型对象</small></span>
          </button>
          <button type="button" @click="downloadPng">
            <Camera :size="15" /><span><strong>当前视口 4K PNG</strong><small>直接截取实时三维视口</small></span>
          </button>
        </section>
      </div>
      <footer>
        <TriangleAlert :size="14" />
        <span>提示词 JSON 不调用 AI，不会写回建筑模型几何。</span>
      </footer>
    </section>

    <div v-if="lead !== 'human'" class="ds-ai-workspace">
      <DesignStudioAssistant class="ds-ai-main" main :domain="state.domain" :selected-object="selectedObject" />
      <aside class="ds-ai-context">
        <header>
          <span>当前设计上下文</span>
          <strong>{{ project.title }}</strong>
          <small>{{ domainMeta.label }} · rev {{ project.revision }}</small>
        </header>
        <div class="ds-ai-preview">
          <DesignStudioPlan
            v-if="state.viewMode === '2d' || props.standalone2d"
            ref="aiPlanRef"
            :floor="state.floor"
            :selected-room-id="state.roomId"
            :tool="'select'"
            :show-axis="showGrid"
            :show-dim="showDim"
            :simple="!proMode"
            :trace-underlay="showTraceUnderlay ? rasterTraceUnderlay : null"
            @select-room="selectPlanRoom"
            @create-model="createModelFromPlan"
          />
          <DesignStudioScene
            v-else-if="!props.standalone2d"
            ref="aiSceneRef"
            :domain="state.domain"
            :presentation="state.presentation"
            :floor="state.floor"
            :quality="state.quality"
            :lite-assets="props.liteAssets"
            :selected-object-id="state.selectedObjectId"
            :room-id="state.roomId"
            :room-key="activeShowcaseRoomKey"
            :wall-color="showcaseWallEditable ? showcaseWallColor : ''"
            @select="selectObject"
            @edit-request="onSceneEditRequest"
            @enter-room="enterRoom"
            @floor-change="onSceneFloorChange"
          />
        </div>
        <div class="ds-ai-facts">
          <div><span>当前对象</span><strong>{{ selectedObject?.name || '无' }}</strong></div>
          <div><span>完成检查</span><strong>{{ passedChecks }}/{{ totalChecks }}</strong></div>
          <div><span>模型边界</span><strong>评审演示</strong></div>
        </div>
      </aside>
    </div>

    <div
      v-if="stageExpanded"
      class="ds-lightbox"
      :class="{ 'is-mobile-edit': mobileEditFocus }"
      role="dialog"
      aria-modal="true"
      aria-label="全屏设计视口"
    >
      <header v-if="!mobileEditFocus">
        <strong>{{ project.title }}</strong>
        <button type="button" aria-label="关闭全屏视口" @click="closeStageLightbox">
          <X :size="17" />
        </button>
      </header>
      <DesignStudioPlan
        v-if="state.viewMode === '2d' || props.standalone2d"
        ref="expandedPlanRef"
        :floor="state.floor"
        :selected-room-id="state.roomId"
        :tool="activeTool"
        :show-axis="showGrid"
        :show-dim="showDim"
        :simple="!proMode"
        :edit-mode="planEditing"
        :trace-underlay="showTraceUnderlay ? rasterTraceUnderlay : null"
        @select-room="selectPlanRoom"
        @create-model="createModelFromPlan"
        @edited="onPlanEdited"
        @pick="onPicked"
        @edit-request="onEditRequest"
        @exit-edit="exitPlanEditMode"
        @selection-change="onPlanSelectionChange"
      />
      <DesignStudioScene
        v-else-if="!props.standalone2d"
        ref="expandedSceneRef"
        :domain="state.domain"
        :presentation="state.presentation"
        :floor="state.floor"
        :quality="state.quality"
        :lite-assets="props.liteAssets"
        :selected-object-id="state.selectedObjectId"
        :room-id="state.roomId"
        :room-key="activeShowcaseRoomKey"
        :wall-color="showcaseWallEditable ? showcaseWallColor : ''"
        @select="selectObject"
        @edit-request="onSceneEditRequest"
        @enter-room="enterRoom"
        @floor-change="onSceneFloorChange"
      />
      <template v-if="mobileEditFocus">
        <button
          type="button"
          class="ds-mobile-edit-done"
          title="退出编辑，返回图纸"
          aria-label="退出编辑"
          @click="exitPlanEditMode"
        >
          <ArrowLeft :size="18" />
        </button>
        <div v-if="planSelectionState.count > 0" class="ds-mobile-edit-tools" aria-label="移动端微调工具">
          <div
            v-if="planSelectionState.kind && ['furniture', 'wall', 'opening'].includes(planSelectionState.kind)"
            class="ds-mobile-nudge"
            aria-label="每次微调 50 毫米"
          >
            <button type="button" title="向上 50mm" aria-label="向上微调" @click="nudgePlanSelection(0, 50)"><ArrowUp :size="15" /></button>
            <button type="button" title="向左 50mm" aria-label="向左微调" @click="nudgePlanSelection(-50, 0)"><ArrowLeft :size="15" /></button>
            <button type="button" title="向下 50mm" aria-label="向下微调" @click="nudgePlanSelection(0, -50)"><ArrowDown :size="15" /></button>
            <button type="button" title="向右 50mm" aria-label="向右微调" @click="nudgePlanSelection(50, 0)"><ArrowRight :size="15" /></button>
          </div>
          <button
            type="button"
            class="ds-mobile-edit-delete"
            title="删除选中对象"
            aria-label="删除选中对象"
            @click="deletePlanSelection"
          >
            <Trash2 :size="16" />
          </button>
        </div>
      </template>
    </div>

    <!-- 渲染完成后的效果图：直接全屏展示，不让用户去对话框里找 -->
    <div v-if="renderResultOpen && renderResultJob" class="ds-render-result" role="dialog" aria-modal="true" aria-label="渲染效果图">
      <header>
        <div>
          <span>离线渲染 · 4K 效果图</span>
          <strong>{{ renderResultJob.label }}</strong>
        </div>
        <button type="button" aria-label="关闭效果图" @click="renderResultOpen = false"><X :size="17" /></button>
      </header>
      <img :src="renderResultJob.url" :alt="renderResultJob.label" />
      <footer>
        <div class="ds-render-result-tabs">
          <button
            v-for="job in renderJobs.filter((item) => item.status === 'done' && item.url)"
            :key="job.id"
            type="button"
            :class="{ active: job.id === renderResultJob.id }"
            @click="renderResultJob = job"
          >
            {{ job.label }}
          </button>
        </div>
        <button type="button" class="ds-render-result-download" @click="downloadRender(renderResultJob)">
          <Download :size="14" /> 下载 PNG
        </button>
      </footer>
    </div>

    <el-dialog v-model="saveAsOpen" title="存为项目" width="440px" append-to-body>
      <div class="ds-save-as">
        <p class="ds-save-as-hint">基础参数（尺寸、层数、户型）已自动带上，填个名字就能保存。</p>
        <label class="ds-save-as-field">
          <span>项目名称</span>
          <el-input v-model="saveAsName" placeholder="如：我家三层别墅" @keyup.enter="saveDraftAsProject" />
        </label>
        <label class="ds-save-as-field">
          <span>保存路径（可选）</span>
          <el-input v-model="saveAsPath" placeholder="留空则存到默认位置" />
        </label>
      </div>
      <template #footer>
        <el-button @click="saveAsOpen = false">取消</el-button>
        <el-button type="primary" @click="saveDraftAsProject">存为项目</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="overviewOpen" title="智造设计 · 项目总览" width="760px" append-to-body>
      <div class="ds-overview">
        <section class="ds-overview-feature">
          <header class="ds-project-head">
            <span>我的项目</span>
            <small>{{ projects.length }} 个 · 点击切换</small>
          </header>
          <div class="ds-project-list">
            <button
              v-for="item in projects"
              :key="item.id"
              type="button"
              class="ds-project-item"
              :class="{ 'is-active': item.id === project.id }"
              @click="openProject(item.id)"
            >
              <span class="ds-overview-thumb">
                <Building2 :size="20" />
              </span>
              <span class="ds-project-meta">
                <strong>{{ item.title }}</strong>
                <small>{{ item.preset === 'villa3f' ? '三层自建房别墅' : item.preset === 'courtyard' ? '中式宅院' : '118㎡ 三居' }} · rev {{ item.revision }} · {{ item.updatedAtLabel }}</small>
              </span>
              <em v-if="item.id === project.id">当前</em>
              <em v-else>打开</em>
            </button>
          </div>
          <div class="ds-new-project">
            <el-input v-model="newProjectName" placeholder="输入新项目名称，如：我的三层别墅" @keyup.enter="createProject" />
            <el-button type="primary" @click="createProject">新建项目</el-button>
          </div>
        </section>
        <div class="ds-overview-grid">
          <section>
            <header><span>模板</span><small>住宅 / 室内</small></header>
            <button type="button" @click="applyTemplate('architecture')">
              <House :size="18" />
              <span><strong>两层住宅起点</strong><small>轴网、楼层、门窗与外观</small></span>
            </button>
            <button type="button" @click="applyTemplate('interior')">
              <Sofa :size="18" />
              <span><strong>室内布置起点</strong><small>家具、材质与软装清单</small></span>
            </button>
          </section>
          <section>
            <header><span>待审阅</span><small>{{ proposal ? 1 : 0 }} 项</small></header>
            <button v-if="proposal" type="button" @click="proposalDismissed = false; overviewOpen = false">
              <Sparkles :size="18" />
              <span><strong>{{ proposal.title }}</strong><small>AI 提案 · 尚未写入模型</small></span>
            </button>
            <div v-else class="ds-overview-empty">暂无待审阅变更</div>
          </section>
          <section>
            <header><span>渲染队列</span><small>异步任务</small></header>
            <div class="ds-render-row">
              <span class="ds-render-dot" />
              <div><strong>实时拟真预览</strong><small>绑定 rev {{ project.revision }} · 当前视口</small></div>
              <em>已就绪</em>
            </div>
            <button type="button" class="ds-render-row is-clickable" @click="renderOpen = true">
              <span class="ds-render-dot" :class="{ 'is-muted': !renderBusy && !latestDoneJob }" />
              <div><strong>照片级离线渲染</strong><small>2K / 4K · 超采样 · 点击配置</small></div>
              <em>{{ renderBusy ? '渲染中…' : latestDoneJob ? '可出图' : '未渲染' }}</em>
            </button>
            <button
              type="button"
              class="ds-render-row is-clickable"
              @click="openExpression('prompt-pack')"
            >
              <span class="ds-render-dot is-muted" />
              <div><strong>提示词 JSON</strong><small>固定模板 · 本地拼装 · 嵌套 JSON</small></div>
              <em>打开提示词</em>
            </button>
            <div v-for="job in renderJobs.slice(0, 3)" :key="job.id" class="ds-render-row">
              <span class="ds-render-dot" :class="{ 'is-muted': job.status !== 'done' }" />
              <div>
                <strong>{{ job.label }}</strong>
                <small>{{ job.width }}×{{ job.height }} · {{ job.status === 'done' ? '完成' : job.status === 'running' ? `渲染中 ${job.progress}%` : '失败' }}</small>
              </div>
              <em v-if="job.status === 'done'" class="ds-render-actions">
                <a :href="job.url" target="_blank" @click.stop>预览</a>
                <a href="#" @click.prevent.stop="downloadRender(job)">下载</a>
              </em>
            </div>
          </section>
        </div>
        <div class="ds-overview-boundary">
          <TriangleAlert :size="15" />
          <span>当前是阶段 A 评审工作台：支持视图、审阅、导出和演示几何，不宣称已具备 BIM/B-Rep 专业 CAD 内核。</span>
        </div>
      </div>
    </el-dialog>

    <el-dialog v-model="renderOpen" title="离线渲染 · 高清出图" width="500px" append-to-body>
      <div class="ds-render-dialog">
        <p class="ds-render-note">
          一键出两张高清图：建筑外观（大门正面）+ 室内透视。4K · 环境光遮蔽 · 多采样累积，
          自动先后渲染，约需几分钟，完成后在下方预览/下载。
        </p>
        <el-progress
          v-if="renderBusy"
          :percentage="renderProgress"
          :stroke-width="8"
        />
        <div v-for="job in renderJobs.slice(0, 4)" :key="job.id" class="ds-render-row">
          <span class="ds-render-dot" :class="{ 'is-muted': job.status !== 'done' }" />
          <div>
            <strong>{{ job.label }}</strong>
            <small>{{ job.width }}×{{ job.height }} · {{ job.status === 'done' ? '完成' : job.status === 'running' ? `渲染中 ${job.progress}%` : '失败' }}</small>
          </div>
          <em v-if="job.status === 'done'" class="ds-render-actions">
            <a :href="job.url" target="_blank" @click.stop>预览</a>
            <a href="#" @click.prevent.stop="downloadRender(job)">下载</a>
          </em>
        </div>
        <img v-if="latestDoneJob" :src="latestDoneJob.url" class="ds-render-preview" alt="最近一次渲染结果" />
      </div>
      <template #footer>
        <div class="ds-render-footer">
          <el-button @click="renderOpen = false">关闭</el-button>
          <div class="ds-render-actions">
            <el-button :disabled="aiRendering || renderBusy" @click="runAiRender('stylized-2d')">
              {{ aiRendering ? 'AI 出图中…' : 'AI 风格化 2D' }}
            </el-button>
            <el-button :disabled="aiRendering || renderBusy" @click="runAiRender('render-3d')">
              {{ aiRendering ? 'AI 出图中…' : 'AI 真实效果图' }}
            </el-button>
            <el-button
              type="primary"
              :disabled="renderBusy || aiRendering"
              @click="startOfflineRender"
            >
              {{ renderBusy ? '渲染中…' : '本地高清渲染' }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <div v-if="notice" class="ds-toast" role="status" @click="notice = ''">{{ notice }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Aperture,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Boxes,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  DoorOpen,
  Download,
  Eye,
  FileImage,
  FileText,
  FileJson,
  Focus,
  Frame,
  Grid3X3,
  House,
  LayoutDashboard,
  LayoutGrid,
  Map,
  Maximize2,
  MessageSquareText,
  Images,
  Image,
  MousePointer2,
  MoreHorizontal,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Plus,
  Redo2,
  RotateCcw,
  Ruler,
  ScanLine,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sofa,
  Sparkles,
  Square,
  TriangleAlert,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-vue-next';
import { ElMessage, ElMessageBox } from 'element-plus';
import './designStudioShowcase.css';
import { leadOf, type LeadMode } from '../stores/mode';
import { useAuthStore } from '../stores/auth';
import { API_BASE, api, buildRequestHeaders, withMediaAuthQuery } from '../api/client';
import {
  validateJiangxiRuralPlan,
  type DesignExpressionKind,
  type Drama3dConfig,
  type Drama3dJob,
} from '@yan-zhi/shared';
import { downscaleImageBase64 } from '../utils/image-compress';
import {
  DESIGN_PROPOSALS,
  proposalForDomain,
  DESIGN_ROOMS,
  buildProjectSnapshot,
  createPlanSvg,
  nextRevision,
  objectById,
  roomById,
  type DesignDomain,
  type DesignFloor,
  type DesignObject,
  type DesignPresentation,
} from '../components/design-studio/designStudioModel';
import { createPlanDxf } from '../components/design-studio/designStudioDxf';
import {
  currentSitePlan,
  createSitePlanDxf,
  createSitePlanSvg,
  restoreSitePlanOverrides,
  sitePlanHasError,
  snapshotSitePlanOverrides,
  type SitePlanOverrides,
} from '../components/design-studio/designStudioSitePlan';
import { solveRoomGraph } from '../components/design-studio/designStudioRoomGraphApi';
import { applySolvedRoomsToPlan } from '../components/design-studio/designStudioApplySolvedPlan';
import {
  addFloor,
  floorLabel,
  floorLevel,
  floorModels,
  removeFloor,
  restoreFloorModels,
  snapshotFloorModels,
  type FloorModel,
} from '../components/design-studio/designStudioFloors';
import {
  addFurniture,
  applyAiLayout,
  clearFurniture,
  findFurnitureItem,
  FURNITURE_TEMPLATES,
  furnitureItems,
  moveFurnitureCenter,
  nudgeFurniture,
  removeFurniture,
  renameFurniture,
  resetFurniture,
  resizeFurniture,
  restoreFurniture,
  rotateFurniture,
  setFurnitureMaterial,
  setFurnitureProduct,
  snapshotFurniture,
  summarizeFurnitureBudget,
  syncFurnitureFloors,
  PRODUCT_ASSET_STATUS_LABELS,
  type DesignProductAssetStatus,
  type FurnitureSnapshot,
  type FurnitureProductMeta,
  type FurnitureTemplate,
} from '../components/design-studio/designStudioFurnitureStore';
import {
  DEFAULT_WALL_PAINT,
  SHOWCASE_WALL_PRESETS,
  clearWallPaint,
  ensureShowcaseReference,
  getWallPaint,
  isPaintableRoomName,
  removeShowcaseLayout,
  restoreShowcaseStore,
  restoreWallPaint,
  saveShowcaseLayout,
  setShowcaseReference,
  setWallPaint,
  showcaseLayouts,
  showcaseReference,
  snapshotShowcaseStore,
  snapshotWallPaint,
  type ShowcaseLayoutRecord,
  type ShowcaseSceneSnapshot,
  type ShowcaseStoreSnapshot,
} from '../components/design-studio/designStudioShowcaseStore';
import {
  applyProductCatalog,
  formatBudgetSummary,
  parseProductCatalog,
  productCatalogTemplate,
} from '../components/design-studio/designStudioProductImport';
import {
  allPlanFloors,
  healPlanConnections,
  moveOpeningTo,
  planOpenings,
  planRoomPolygons,
  planWalls,
  removeOpening as removeOpeningItem,
  removeWall as removeWallItem,
  renameRoom,
  roomDisplayName,
  restorePlan,
  setPreset,
  activePresetName,
  snapshotPlan,
  setWallGeometry,
  syncFloors,
  updateOpening,
  clearPlan,
  planOutlineSize,
  type PlanSnapshot,
} from '../components/design-studio/designStudioPlanStore';
import {
  restoreDesignSite,
  setBuildingFootprint,
  snapshotDesignSite,
  type DesignSiteSnapshot,
} from '../components/design-studio/designStudioSiteStore';
import {
  restoreDesignSiteContext,
  snapshotDesignSiteContext,
  type DesignSiteContextSnapshot,
} from '../components/design-studio/designStudioContextStore';
import {
  furnitureFootprint,
  planRooms,
  roomArea,
  roomAreaLabel,
  roomCenter,
  wallLength,
  type DesignPreset,
} from '../components/design-studio/designStudioGeometry';
import { buildJiangxiRuralPlanInput } from '../components/design-studio/designStudioJiangxiReview';
import DesignStudioAssistant from '../components/design-studio/DesignStudioAssistant.vue';
import DesignStudioPlan from '../components/design-studio/DesignStudioPlan.vue';
import DesignStudioScene from '../components/design-studio/DesignStudioScene.vue';
import DesignStudioSitePanel from '../components/design-studio/DesignStudioSitePanel.vue';
import DesignStudioPlanMatcher from '../components/design-studio/DesignStudioPlanMatcher.vue';
import DesignStudioQuickStart from '../components/design-studio/DesignStudioQuickStart.vue';
import {
  fetchLocalTemplateImage,
  getLocalTemplateEditable,
  resetLocalTemplateOverride,
  saveLocalTemplateOverride,
} from '../components/design-studio/designStudioFloorplanApi';
import { renderDesignImage } from '../components/design-studio/designAiRenderApi';
import { buildPlanSpatialNarrative } from '../components/design-studio/designStudioPlanNarrative';
import { buildHouseRenderPrompt } from '../components/design-studio/designStudioHouseRenderPrompt';
import {
  buildDesignGeometryConditions,
  buildDesignRenderPromptJson,
  type PlanGeometryAssets,
} from '../components/design-studio/designStudioGeometryExport';
import {
  buildDesignGeometryPayload,
  DESIGN_GEOMETRY_RASTER_SIZE,
  type RasterizedPlanGeometryAssets,
} from '../components/design-studio/designStudioGeometryComposite';
import DesignStudioQuality from '../components/design-studio/DesignStudioQuality.vue';
import DesignStudioAssets from '../components/design-studio/DesignStudioAssets.vue';
import DesignStudioExpressionCenter from '../components/design-studio/DesignStudioExpressionCenter.vue';
import PromptJsonStudio from '../components/design-studio/PromptJsonStudio.vue';
import DesignStudioSimpleFengShui from '../components/design-studio/DesignStudioSimpleFengShui.vue';
import DesignStudioRasterLineArt from '../components/design-studio/DesignStudioRasterLineArt.vue';
import { rasterizeLineArtSvg } from '../components/design-studio/designStudioLineArtExport';
import {
  DESIGN_LINEART_EXTENSION,
  DESIGN_LINEART_MAX_BYTES,
  createDesignLineArtDocument,
  parseDesignLineArt,
  serializeDesignLineArt,
} from '../components/design-studio/designStudioLineArtFormat';
import { buildRemoteEditableSnapshot } from '../components/design-studio/designStudioRemoteEditable';
import type {
  RasterLineArtApplyPayload,
  RasterLineArtUnderlayPayload,
} from '../components/design-studio/designStudioRasterLineArt';
import type { DesignFloorplanRecord, DesignTemplateFloorplan } from '@yan-zhi/shared';
import { RESOLUTION_PRESETS } from '../components/design-studio/offlineRender';

const props = withDefaults(defineProps<{
  liteAssets?: boolean;
  standalone2d?: boolean;
}>(), {
  liteAssets: false,
  standalone2d: false,
});

type SceneExpose = {
  capturePng: (width?: number, height?: number) => string;
  renderOffline: (
    options: {
      width: number;
      height: number;
      supersampling: number;
      viewpoint: 'current' | 'exterior' | 'interior';
      samples: number;
    },
    onProgress?: (ratio: number) => void,
  ) => Promise<Blob>;
  renderPreview: (onProgress?: (ratio: number) => void) => Promise<string>;
  exportGlb: () => Promise<ArrayBuffer>;
  resetView: () => void;
  focusSelected: () => void;
};

type PlanExpose = {
  resetView: () => void;
  focusTarget: (kind: 'wall' | 'opening' | 'furniture', id: string) => void;
  deleteSelection: () => void;
  nudgeSelection: (dx: number, dy: number) => boolean;
  captureSvg: () => string;
  captureGeometryAssets?: () => PlanGeometryAssets | null;
};

type WorkspaceState = {
  projectId: string;
  title: string;
  revision: number;
  preset?: DesignPreset;
  domain: DesignDomain;
  viewMode: '2d' | '3d';
  presentation: DesignPresentation;
  floor: DesignFloor;
  floors?: FloorModel[];
  selectedObjectId: string;
  roomId: string;
  quality: 'realtime' | 'realistic' | 'photo';
  plan?: PlanSnapshot;
  furniture?: FurnitureSnapshot;
  site?: DesignSiteSnapshot;
  sitePlan?: SitePlanOverrides;
  siteContext?: DesignSiteContextSnapshot;
  showcase?: ShowcaseStoreSnapshot;
  /** 本地模板副本的来源；只用于恢复模板，不表示当前方案仍可回写模板。 */
  templateOrigin?: TemplateOrigin;
};

type TemplateOrigin = {
  id: string;
  sourceKey: string;
  name: string;
  widthMm: number;
  depthMm: number;
  floors: number;
  editable: boolean;
  planAsset?: string;
  hasOverride?: boolean;
  overrideUpdatedAt?: number;
  /** 管理员预生成的 Banana 图，按楼层索引保存，用于右侧“平面效果图”结果区。 */
  generatedPlanImageUrls?: string[];
};

type FloorChangeEvent = {
  action: 'add' | 'remove' | 'update';
  floorId: string;
  ok: boolean;
  message: string;
};

const STORAGE_KEY = 'yz.design-studio.workspace.v1';
const PROJECTS_KEY = 'yz.design-studio.projects.v1';
const PROJECT_DATA_PREFIX = 'yz.design-studio.project.';
const HISTORY_LIMIT = 20;
// 所有已注册楼层都保留入口：新增的空楼层切走后仍可返回继续画墙布置。
const FLOOR_OPTIONS = computed(() => floorModels().map((floor) => ({
  key: floor.id as DesignFloor,
  label: floorLabel(floor.id),
  shortLabel: `${floor.level}F`,
})));
const currentFloorShortLabel = computed(() => (
  FLOOR_OPTIONS.value.find((floor) => floor.key === state.floor)?.shortLabel || '1F'
));
const QUALITY_OPTIONS = [
  { key: 'realtime' as const, label: '实时' },
  { key: 'realistic' as const, label: '拟真' },
  { key: 'photo' as const, label: '照片级' },
];

const lead = computed<LeadMode>(() => leadOf('design-studio'));
const domainMeta = computed(() => ({ key: 'architecture' as const, label: '住宅建筑' }));
const selectedObject = computed(() => {
  if (!state.selectedObjectId) return null;
  return objectById(state.selectedObjectId) || null;
});

const selectedFurniture = computed(() => findFurnitureItem(state.selectedObjectId) || null);
const selectedFurnitureFp = computed(() => selectedFurniture.value ? furnitureFootprint(selectedFurniture.value) : null);

// 2D 点选（家具/墙/门窗/房间名）→ 检查器联动
function onPicked(kind: 'wall' | 'opening' | 'furniture' | 'room', id: string): void {
  state.selectedObjectId = id;
  if (kind === 'furniture') {
    const item = findFurnitureItem(id);
    if (item) state.floor = item.floor;
  }
  rightTab.value = 'inspector';
  if (!isMobileWorkspace.value) rightOpen.value = true;
  else leftOpen.value = false;
  persist();
}

function openSelectionInspector(): void {
  rightTab.value = 'inspector';
  leftOpen.value = false;
  rightOpen.value = true;
}

function toggleLeftPanel(): void {
  leftOpen.value = !leftOpen.value;
  if (leftOpen.value) rightOpen.value = false;
}

function toggleRightPanel(): void {
  rightOpen.value = !rightOpen.value;
  if (rightOpen.value) leftOpen.value = false;
}

function closeMobilePanels(): void {
  leftOpen.value = false;
  rightOpen.value = false;
}

function enterPlanEditMode(openInspector = true): void {
  planEditMode.value = true;
  if (isMobileWorkspace.value) {
    leftOpen.value = false;
    rightOpen.value = false;
    if (!stageExpanded.value) {
      stageExpanded.value = true;
      mobileEditAutoExpanded.value = true;
    }
    void nextTick(() => {
      const id = state.selectedObjectId;
      const plan = expandedPlanRef.value;
      if (!id || !plan) return;
      if (planWalls(state.floor).some((wall) => wall.id === id)) plan.focusTarget('wall', id);
      else if (planOpenings(state.floor).some((opening) => opening.id === id)) plan.focusTarget('opening', id);
      else if (findFurnitureItem(id)) plan.focusTarget('furniture', id);
    });
    return;
  }
  if (openInspector) {
    rightTab.value = 'inspector';
    rightOpen.value = true;
  }
}

function exitPlanEditMode(): void {
  planEditMode.value = false;
  activeTool.value = 'select';
  planSelectionState.value = { count: 0, kind: null };
  state.selectedObjectId = '';
  if (mobileEditAutoExpanded.value) {
    stageExpanded.value = false;
    mobileEditAutoExpanded.value = false;
  }
  persist();
}

function closeStageLightbox(): void {
  if (mobileEditAutoExpanded.value) {
    exitPlanEditMode();
    return;
  }
  stageExpanded.value = false;
}

function onPlanSelectionChange(payload: { count: number; kind: string | null }): void {
  planSelectionState.value = payload;
}

function deletePlanSelection(): void {
  const plan = stageExpanded.value ? expandedPlanRef.value : planRef.value;
  plan?.deleteSelection();
  state.selectedObjectId = '';
}

function nudgePlanSelection(dx: number, dy: number): void {
  const plan = stageExpanded.value ? expandedPlanRef.value : planRef.value;
  plan?.nudgeSelection(dx, dy);
}

/** 质量复核「定位」→ 切到对应楼层、选中对象、跳回编辑器高亮那面墙 / 那个门窗 */
async function onQualityFocus(payload: { floor: string; target: { type: 'wall' | 'opening'; id: string } }): Promise<void> {
  const { floor, target } = payload;
  if (allPlanFloors().includes(floor as never) && state.floor !== floor) {
    setFloor(floor as never);
  }
  if (state.viewMode !== '2d') setViewMode('2d');
  state.selectedObjectId = target.id;
  rightTab.value = 'inspector';
  rightOpen.value = true;
  persist();
  await nextTick();
  const activePlan = lead.value === 'ai' ? aiPlanRef.value : planRef.value;
  activePlan?.focusTarget(target.type, target.id);
}

/** 双击进入编辑模式：先切到检查器，再提示当前对象可编辑的参数。 */
function onEditRequest(kind: 'wall' | 'opening' | 'furniture' | 'room' | 'plan'): void {
  const planSurface = state.viewMode === '2d' || props.standalone2d;
  if (planSurface) {
    if (kind === 'plan') state.selectedObjectId = '';
    enterPlanEditMode();
  } else {
    rightTab.value = 'inspector';
    rightOpen.value = true;
  }
  const message = kind === 'furniture'
    ? '已进入家具编辑：检查器可改名称 / 尺寸 / 坐标 / 材质，视口内可直接拖动'
    : kind === 'room'
      ? '已进入房间编辑：检查器可改房间名'
      : kind === 'wall'
        ? '已选中墙体：可直接拖动，或在检查器改中心坐标 / 删除'
        : kind === 'opening'
          ? '已选中门窗：可直接沿墙拖动，或在检查器改宽度 / 位置'
          : '编辑模式：左键拖物体或框选，空格+拖动平移，Esc 退出';
  showNotice(message);
}

function onSceneEditRequest(objectId: string): void {
  if (findFurnitureItem(objectId)) {
    onEditRequest('furniture');
    return;
  }
  if (allPlanFloors().some((floor) => planWalls(floor).some((wall) => wall.id === objectId))) {
    onEditRequest('wall');
    return;
  }
  if (allPlanFloors().some((floor) => planOpenings(floor).some((opening) => opening.id === objectId))) {
    onEditRequest('opening');
    return;
  }
  onEditRequest('plan');
}

const selectedRoom = computed(() => {
  for (const floor of allPlanFloors()) {
    const planned = planRoomPolygons(floor).find((room) => (
      room.id === state.selectedObjectId || room.roomId === state.selectedObjectId
    ));
    if (planned) {
      return {
        id: planned.roomId,
        name: roomDisplayName(planned.roomId, planned.name),
        floor: planned.floor,
        area: roomArea(planned),
      };
    }
  }
  const fixed = DESIGN_ROOMS.find((item) => item.id === state.selectedObjectId);
  if (fixed) return { id: fixed.id, name: fixed.name, floor: fixed.floor, area: fixed.area };
  return null;
});

function renameRoomById(roomId: string, name: string): void {
  renameRoom(roomId, name);
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice('房间名已更新（2D 标签同步）');
}

function renameSelectedFurniture(name: string): void {
  if (!selectedFurniture.value) return;
  renameFurniture(selectedFurniture.value.id, name);
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice('家具名已更新（2D 标签同步）');
}

function onClearFurniture(): void {
  clearFurniture();
  state.selectedObjectId = '';
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice('已清空全部家具，可从家具库重新布局');
}

// ---------- AI 实时布局（LLM 驱动；失败回退规则布局） ----------
const aiInstruction = ref('');
const aiBusy = ref(false);

async function runAiInstruction(): Promise<void> {
  if (aiBusy.value) return;
  aiBusy.value = true;
  showNotice('AI 正在生成布局…');
  try {
    const { usePlatformStore } = await import('../stores/platform');
    const platformStore = usePlatformStore();
    await platformStore.ensurePlatforms();
    const platform = platformStore.platforms.find((p) => p.llmEnabled && (p.status === 'healthy'))
      || platformStore.platforms.find((p) => p.llmEnabled);
    if (!platform) throw new Error('未配置可用 LLM 平台');
    await platformStore.ensureModels();
    const model = platformStore.models.find((m) => m.platformId === platform.id)
      || platformStore.models.find((m) => m.platformId === platform.id && m.type === 'llm');
    if (!model) throw new Error('该平台没有可用模型');
    const { generateLayoutPlan, applyLayoutPlan } = await import('../components/design-studio/designStudioAiLayout');
    const items = await generateLayoutPlan(platform.id, model.id, aiInstruction.value, state.floor);
    const result = applyLayoutPlan(items, state.floor);
    state.selectedObjectId = result.placed[0] || '';
    project.revision = nextRevision(project.revision);
    state.revision = project.revision;
    pushHistory();
    persist();
    showNotice(`AI 布局完成：放置 ${result.placed.length} 件，拒绝 ${result.rejected.length} 件（越界/重叠/穿墙）`);
  } catch (e) {
    runAiLayout();
    showNotice(`LLM 布局失败，已回退规则布局：${(e as Error).message}`);
  } finally {
    aiBusy.value = false;
  }
}

/** 从零开始：空户型（无墙网）+ 空家具，用「画墙」自己画 */
function onStartFromScratch(): void {
  clearPlan();
  clearFurniture();
  state.selectedObjectId = '';
  state.templateOrigin = undefined;
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice('已进入从零模式：用「画墙」绘制户型，再放门窗和家具');
}

function openRasterLineArt(): void {
  closeMobilePanels();
  rasterLineArtOpen.value = true;
}

function applyRasterLineArt(payload: RasterLineArtApplyPayload): void {
  if (!payload.rooms.length) {
    showNotice('图片里没有可应用的空间轮廓');
    return;
  }
  const before = snapshotState();
  clearPlan();
  clearFurniture();
  state.selectedObjectId = '';

  const maxLevel = Math.max(0, ...floorModels().map((floor) => floor.level));
  let failed = false;
  for (let level = maxLevel + 1; level <= payload.floorCount; level += 1) {
    const added = addFloor({ level });
    if (!added.ok) {
      showNotice(added.message);
      failed = true;
      break;
    }
  }
  syncFloors();
  syncFurnitureFloors();

  if (!failed) {
    const applied = applySolvedRoomsToPlan(payload.rooms);
    if (!applied.ok) {
      showNotice(applied.message);
      failed = true;
    } else {
      const firstFloor = Math.min(...payload.rooms.map((room) => room.floor));
      state.floor = `floor${firstFloor}`;
      state.roomId = payload.rooms[0].id;
      state.selectedObjectId = payload.rooms[0].id;
      state.viewMode = '2d';
      rasterTraceUnderlay.value = null;
      galleryLineArt.value = null;
      state.templateOrigin = undefined;
      project.revision = nextRevision(project.revision);
      state.revision = project.revision;
      pushHistory();
      persist();
      rasterLineArtOpen.value = false;
      closeMobilePanels();
      showNotice(`已应用图片线稿：${applied.message}，可直接拖动墙体、门窗和调整房间名`);
    }
  }

  if (failed) {
    restoreState(before);
    persist();
  }
}

function applyRasterLineArtUnderlay(payload: RasterLineArtUnderlayPayload): void {
  if (!payload.svg?.includes('<svg')) {
    showNotice('线稿内容为空，无法设为底图');
    return;
  }
  rasterTraceUnderlay.value = { ...payload };
  showTraceUnderlay.value = true;
  state.viewMode = '2d';
  rasterLineArtOpen.value = false;
  closeMobilePanels();
  showNotice('已设为 2D 描图底图，可直接画墙、放门窗；底图仅作参考，不进入工程几何');
}

function clearRasterTraceUnderlay(): void {
  rasterTraceUnderlay.value = null;
  showTraceUnderlay.value = false;
  showNotice('已移除图片线稿底图');
}

/** 样例切换：墙网、门窗与分层陈设一起切换到对应住宅方案。 */
function switchSample(preset: 'villa118' | 'courtyard' | 'villa3f'): void {
  if (activePresetName() === preset) return;
  state.templateOrigin = undefined;
  setPreset(preset);
  resetFurniture();
  state.selectedObjectId = '';
  state.roomId = preset === 'courtyard' ? 'courtyard' : 'living';
  if (preset === 'courtyard' && state.presentation === 'quality') {
    state.presentation = 'exterior';
    state.floor = 'floor1';
  }
  const nextTitle = preset === 'villa3f'
    ? '云庐 · 现代别墅'
    : preset === 'courtyard'
      ? '云栖 · 中式宅院'
      : '云栖 118㎡ 三居';
  state.title = nextTitle;
  project.title = nextTitle;
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice(preset === 'villa3f'
    ? '已切换样例：现代别墅（平屋顶 + 挑出阳台 + 屋顶露台 + 落地窗），实拍材质已就绪'
    : preset === 'courtyard'
      ? '已切换样例：中式宅院（围墙合院 + 两层正房 + 厢房），从家具库自行布置'
      : '已切换样例：118㎡ 两层三居');
}

// 2D 选中门窗 / 墙 → 检查器编辑（宽度 / 删除）
const selectedOpening = computed(() => {
  for (const floor of allPlanFloors()) {
    const opening = planOpenings(floor).find((item) => item.id === state.selectedObjectId);
    if (opening) return opening;
  }
  return null;
});

const selectedWall = computed(() => {
  for (const floor of allPlanFloors()) {
    const wall = planWalls(floor).find((item) => item.id === state.selectedObjectId);
    if (wall) return wall;
  }
  return null;
});

const selectionChip = computed(() => {
  if (selectedFurniture.value) {
    const item = selectedFurniture.value;
    const fp = furnitureFootprint(item);
    return {
      type: '家具',
      name: item.name,
      detail: `${Math.round(fp.w)} × ${Math.round(fp.h)} × ${item.height} mm`,
    };
  }
  if (selectedRoom.value) {
    return {
      type: '房间',
      name: roomDisplayName(selectedRoom.value.id, selectedRoom.value.name),
      detail: `${floorLabel(selectedRoom.value.floor)} · ${selectedRoom.value.area.toFixed(1)}㎡`,
    };
  }
  if (selectedOpening.value) {
    return {
      type: selectedOpening.value.kind === 'door' ? '门' : '窗',
      name: selectedOpening.value.code || '洞口',
      detail: `${selectedOpening.value.width} mm`,
    };
  }
  if (selectedWall.value) {
    return {
      type: selectedWall.value.kind === 'external' ? '外墙' : '内墙',
      name: selectedWall.value.id,
      detail: `${Math.round(wallLength(selectedWall.value))} × ${selectedWall.value.thickness} mm`,
    };
  }
  return null;
});

function patchOpeningWidth(value: number | undefined): void {
  const opening = selectedOpening.value;
  if (!opening || !value) return;
  updateOpening(state.floor, opening.id, { width: value });
  commitEdit();
  showNotice(`门洞宽度已更新为 ${opening.width} mm`);
}

function patchOpeningCenter(value: number | undefined): void {
  const opening = selectedOpening.value;
  if (!opening || value === undefined) return;
  const floor = allPlanFloors().find((item) => planOpenings(item).some((entry) => entry.id === opening.id)) || state.floor;
  if (!moveOpeningTo(floor, opening.id, value)) {
    showNotice('该位置会与同墙门窗重叠，已保留原位');
    return;
  }
  pushHistory();
  persist();
  showNotice('门窗位置已更新（3D / DXF 已同步）');
}

function patchWallCenter(axis: 'x' | 'y', value: number | undefined): void {
  const wall = selectedWall.value;
  if (!wall || value === undefined) return;
  const floor = allPlanFloors().find((item) => planWalls(item).some((entry) => entry.id === wall.id)) || state.floor;
  const horizontal = Math.abs(wall.y1 - wall.y2) <= Math.abs(wall.x1 - wall.x2);
  const next = { x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 };
  if (axis === 'x') {
    if (horizontal) {
      const dx = value - (wall.x1 + wall.x2) / 2;
      next.x1 += dx;
      next.x2 += dx;
    } else {
      next.x1 = value;
      next.x2 = value;
    }
  } else if (horizontal) {
    next.y1 = value;
    next.y2 = value;
  } else {
    const dy = value - (wall.y1 + wall.y2) / 2;
    next.y1 += dy;
    next.y2 += dy;
  }
  if (!setWallGeometry(floor, wall.id, next)) return;
  pushHistory();
  persist();
  showNotice('墙体位置已更新（门窗、3D / 碰撞 / DXF 已同步）');
}

function deleteSelectedOpening(): void {
  const opening = selectedOpening.value;
  if (!opening) return;
  removeOpeningItem(state.floor, opening.id);
  state.selectedObjectId = '';
  pushHistory();
  persist();
  showNotice(`已删除门窗 ${opening.code}（3D / DXF 已同步）`);
}

function deleteSelectedWall(): void {
  const wall = selectedWall.value;
  if (!wall) return;
  removeWallItem(state.floor, wall.id);
  state.selectedObjectId = '';
  pushHistory();
  persist();
  showNotice('已删除墙体及其门窗（3D / 碰撞 / DXF 已同步）');
}

/** 平面编辑（画墙 / 放门窗 / 2D 删除）→ 记入撤销历史 */
function onPlanEdited(message: string): void {
  showNotice(message);
  pushHistory();
  persist();
}

// 启动时把持久化快照写回各 store，再建立第一笔撤销基线
onMounted(() => {
  // 先给空状态一个默认样例，restoreState 会按快照 preset 或墙网特征恢复真实模板。
  setPreset('villa3f');
  resetFurniture();
  restoreState({ ...state });
  resetHistory();
  persist();
  void refreshBlenderCapability();
  void refreshReconstructConfig();
  window.addEventListener('resize', onViewportResize);
});

function patchFurnitureSize(patch: { w?: number; h?: number; height?: number }): void {
  if (selectedFurniture.value && resizeFurniture(selectedFurniture.value.id, patch)) commitEdit();
}

function setFurnitureWidth(value: number | undefined): void {
  const item = selectedFurniture.value;
  if (item && resizeFurniture(item.id, { w: value ?? item.w })) commitEdit();
}

function setFurnitureDepth(value: number | undefined): void {
  const item = selectedFurniture.value;
  if (item && resizeFurniture(item.id, { h: value ?? item.h })) commitEdit();
}

function setFurnitureHeight(value: number | undefined): void {
  const item = selectedFurniture.value;
  if (item && resizeFurniture(item.id, { height: value ?? item.height })) commitEdit();
}

function setFurnitureCenterX(value: number | undefined): void {
  const item = selectedFurniture.value;
  if (!item) return;
  const fp = furnitureFootprint(item);
  if (moveFurnitureCenter(item.id, value ?? fp.x + fp.w / 2, fp.y + fp.h / 2)) commitEdit();
}

function setFurnitureCenterY(value: number | undefined): void {
  const item = selectedFurniture.value;
  if (!item) return;
  const fp = furnitureFootprint(item);
  if (moveFurnitureCenter(item.id, fp.x + fp.w / 2, value ?? fp.y + fp.h / 2)) commitEdit();
}

function rotateSelectedFurniture(): void {
  if (selectedFurniture.value && rotateFurniture(selectedFurniture.value.id)) commitEdit();
}

function removeSelectedFurniture(): void {
  const item = selectedFurniture.value;
  if (!item) return;
  removeFurniture(item.id);
  state.selectedObjectId = '';
  commitEdit();
  showNotice(`已删除 ${item.name}`);
}

const canDeleteSimpleSelection = computed(() => Boolean(
  selectedFurniture.value || selectedOpening.value || selectedWall.value,
));

function nudgeSimpleSelection(dx: number, dy: number): void {
  const item = selectedFurniture.value;
  if (item && nudgeFurniture(item.id, dx, dy)) commitEdit();
}

function deleteSimpleSelection(): void {
  if (selectedFurniture.value) {
    removeSelectedFurniture();
    return;
  }
  if (selectedOpening.value) {
    deleteSelectedOpening();
    return;
  }
  if (selectedWall.value) {
    deleteSelectedWall();
  }
}

function addSimpleFloor(): void {
  const level = Math.max(0, ...floorModels().map((floor) => floor.level)) + 1;
  const added = addFloor({ level });
  if (!added.ok || !added.floor) {
    showNotice(added.message);
    return;
  }
  syncFloors();
  syncFurnitureFloors();
  applyFloorContext(added.floor.id, true);
  commitEdit();
  showNotice(`已新增 ${floorLabel(added.floor.id)}，可继续画墙或套用本地模板`);
}

function removeSimpleFloor(): void {
  const target = state.floor;
  const removed = removeFloor(target);
  if (!removed.ok) {
    showNotice(removed.message);
    return;
  }
  syncFloors();
  syncFurnitureFloors();
  const remaining = allPlanFloors();
  const fallback = [...remaining].sort((a, b) => floorLevel(b) - floorLevel(a))[0] ?? 'floor1';
  if (state.presentation === target) {
    state.presentation = (['floor1', 'floor2', 'floor3'].includes(fallback) ? fallback : 'exterior') as DesignPresentation;
  }
  applyFloorContext(fallback, true);
  commitEdit();
  showNotice(removed.message);
}

function addFromTemplate(template: FurnitureTemplate): void {
  const floor = state.floor;
  const rooms = planRooms(floor);
  const room = rooms.find((item) => item.roomId === state.roomId) || rooms[0];
  const [cx, cy] = roomCenter(room);
  const item = addFurniture(template, floor, [Math.round(cx), Math.round(cy)]);
  state.selectedObjectId = item.id;
  if (!isMobileWorkspace.value) rightOpen.value = true;
  commitEdit();
  showNotice(`已放置 ${item.name}（自动避开墙与家具），可拖拽摆位`);
}

/** 行走爬楼梯到顶/到底 → 切换楼层（3D 视口回传） */
function onSceneFloorChange(floor: DesignFloor): void {
  if (state.floor !== floor) {
    applyFloorContext(floor, false);
    persist();
    showNotice(`已切换到 ${floorLabel(floor)}`);
  }
}

const FURNITURE_MATERIALS: ReadonlyArray<readonly ['oak' | 'walnut' | 'white' | 'gray', string]> = [
  ['oak', '原木'],
  ['walnut', '胡桃'],
  ['white', '白色'],
  ['gray', '灰色'],
];

function changeFurnitureMaterial(material: 'oak' | 'walnut' | 'white' | 'gray'): void {
  if (selectedFurniture.value && setFurnitureMaterial(selectedFurniture.value.id, material)) commitEdit();
}

/** 换家具：把选中家具换成另一款模板，保持位置（就近找空位），尺寸随之更新 */
function swapSelectedFurniture(template: FurnitureTemplate): void {
  const item = selectedFurniture.value;
  if (!item) return;
  const fp = furnitureFootprint(item);
  const centerX = fp.x + fp.w / 2;
  const centerY = fp.y + fp.h / 2;
  const oldId = item.id;
  const next = addFurniture(template, item.floor, [centerX, centerY]);
  if (item.material) setFurnitureMaterial(next.id, item.material);
  removeFurniture(oldId);
  state.selectedObjectId = next.id;
  commitEdit();
  showNotice(`已换成「${template.name}」，可继续移动 / 改大小 / 换材质`);
}

/** AI 智能布局：应用设计师预设（对称舒适），之后可拖拽微调 */
function runAiLayout(): void {
  const count = applyAiLayout();
  commitEdit();
  showNotice(`AI 已重新布局 ${count} 件家具（对称舒适方案），可在 3D 拖拽或检查器微调`);
}
const proposal = computed(() => (proposalDismissed.value ? null : proposalForDomain(state.domain)));
const activeChecks = computed(() => proposal.value?.checks || []);
const passedChecks = computed(() => activeChecks.value.filter((check) => check.ok).length);
const totalChecks = computed(() => Math.max(activeChecks.value.length, 1));
const jiangxiReview = computed(() => validateJiangxiRuralPlan(buildJiangxiRuralPlanInput()));
const jiangxiStatusLabel = computed(() => {
  const { errors, warnings } = jiangxiReview.value.summary;
  if (errors) return `${errors} 项阻断`;
  if (warnings) return `${warnings} 项提醒`;
  return '通过';
});
const qualityLabel = computed(() => QUALITY_OPTIONS.find((item) => item.key === state.quality)?.label || '实时');
const roomsForFloor = computed(() => {
  if (!planWalls(state.floor).length) {
    return DESIGN_ROOMS.filter((room) => room.floor === state.floor);
  }
  return planRoomPolygons(state.floor).map((room) => ({
    id: room.roomId,
    name: roomDisplayName(room.roomId, room.name),
    floor: room.floor,
  }));
});

const defaultState: WorkspaceState = {
  projectId: 'design-draft',
  title: '未命名草稿',
  revision: 1,
  preset: 'villa3f' as DesignPreset,
  domain: 'architecture' as DesignDomain,
  viewMode: '2d' as '2d' | '3d',
  presentation: 'exterior' as DesignPresentation,
  floor: 'floor1' as DesignFloor,
  selectedObjectId: '',
  roomId: 'living',
  quality: 'realistic' as 'realtime' | 'realistic' | 'photo',
};

function normalizeTemplateOrigin(value: unknown): TemplateOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Partial<TemplateOrigin>;
  const sourceKey = typeof raw.sourceKey === 'string' ? raw.sourceKey.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!sourceKey || !name) return undefined;
  const generatedPlanImageUrls = Array.isArray(raw.generatedPlanImageUrls)
    ? raw.generatedPlanImageUrls.map((item) => (typeof item === 'string' ? item.trim() : ''))
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `local:${sourceKey}`,
    sourceKey,
    name,
    widthMm: Math.max(0, Number(raw.widthMm) || 0),
    depthMm: Math.max(0, Number(raw.depthMm) || 0),
    floors: Math.max(1, Math.floor(Number(raw.floors) || 1)),
    editable: raw.editable !== false,
    hasOverride: raw.hasOverride === true,
    ...(Number.isFinite(Number(raw.overrideUpdatedAt))
      ? { overrideUpdatedAt: Number(raw.overrideUpdatedAt) }
      : {}),
    ...(typeof raw.planAsset === 'string' && raw.planAsset.trim() ? { planAsset: raw.planAsset.trim() } : {}),
    ...(generatedPlanImageUrls.some(Boolean) ? { generatedPlanImageUrls } : {}),
  };
}

function loadState(): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return { ...defaultState };
    const spatialSaved = saved.domain === 'architecture' || saved.domain === 'interior';
    const presentation = spatialSaved && ['exterior', 'tour', 'quality', 'top', 'cutaway', 'floor1', 'floor2', 'floor3'].includes(saved.presentation)
      ? saved.presentation
      : defaultState.presentation;
    return {
      ...defaultState,
      ...saved,
      revision: Number(saved.revision) || defaultState.revision,
      preset: saved.preset === 'villa118' || saved.preset === 'villa3f' || saved.preset === 'courtyard'
        ? saved.preset
        : undefined,
      domain: 'architecture',
      presentation,
      selectedObjectId: spatialSaved
        && typeof saved.selectedObjectId === 'string'
        && !objectById(saved.selectedObjectId)
        ? saved.selectedObjectId
        : defaultState.selectedObjectId,
      viewMode: saved.viewMode === '2d' || saved.viewMode === '3d' ? saved.viewMode : defaultState.viewMode,
      templateOrigin: normalizeTemplateOrigin(saved.templateOrigin),
    };
  } catch {
    return { ...defaultState };
  }
}

const state = reactive<WorkspaceState>(loadState());
if (props.standalone2d) state.viewMode = '2d';
restoreShowcaseStore(state.showcase);
watch(
  () => selectedFurniture.value?.id || '',
  (id, previous) => {
    if (!id || id === previous) return;
    reconstruct3d.referenceDataUrl = '';
    reconstruct3d.referenceName = '';
    if (!reconstruct3d.job || reconstruct3d.job.targetId !== id) {
      clearReconstructTimer();
      reconstruct3d.job = null;
      reconstruct3d.error = '';
      void refreshReconstructConfig();
    }
  },
);
const project = reactive({ id: state.projectId, title: state.title, revision: state.revision });
const stage = ref<'plan' | 'express' | 'deliver'>('plan');
watch(
  () => state.viewMode,
  (mode) => {
    if (props.standalone2d && mode !== '2d') state.viewMode = '2d';
  },
  { immediate: true },
);
const expressionInitialKind = ref<DesignExpressionKind>('prompt-pack');
const expressionSourceView = computed(() => `${domainMeta.value.label} · ${state.presentation}`);
const rasterLineArtOpen = ref(false);
const rasterTraceUnderlay = ref<RasterLineArtUnderlayPayload | null>(null);
const showTraceUnderlay = ref(true);
watch(() => project.id, () => {
  rasterTraceUnderlay.value = null;
  showTraceUnderlay.value = true;
});

type ProjectMeta = { id: string; title: string; revision: number; preset: DesignPreset; updatedAt: number; updatedAtLabel: string; path?: string };
function loadProjects(): ProjectMeta[] {
  try {
    const saved = JSON.parse(localStorage.getItem(PROJECTS_KEY) || 'null');
    if (Array.isArray(saved) && saved.length) {
      return saved.map((item: ProjectMeta) => ({
        ...item,
        updatedAtLabel: new Date(item.updatedAt).toLocaleDateString('zh-CN'),
      }));
    }
  } catch { /* 坏数据回退空列表（草稿不入项目库，存为项目时才登记） */ }
  return [];
}
const projects = ref<ProjectMeta[]>(loadProjects());
const newProjectName = ref('');
const DRAFT_ID = 'design-draft';
const isDraft = computed(() => project.id === DRAFT_ID);
const saveAsOpen = ref(false);
const saveAsName = ref('');
const saveAsPath = ref('');

const history = ref<WorkspaceState[]>([]);
const future = ref<WorkspaceState[]>([]);
const overviewOpen = ref(false);

// ---------- 离线渲染（照片级出图） ----------
type RenderJob = {
  id: number;
  label: string;
  status: 'running' | 'done' | 'failed';
  progress: number;
  url: string;
  width: number;
  height: number;
};
const renderOpen = ref(false);

/** 一键渲染固定最优参数（不做选项：用户只按一个按钮） */
const OFFLINE_RENDER_SETTINGS = {
  resolution: '4k' as keyof typeof RESOLUTION_PRESETS,
  supersampling: 2,
  samples: 8,
};
/** 室内外一起出：先后渲染的两张图 */
const OFFLINE_RENDER_VIEWS: ReadonlyArray<{ viewpoint: 'exterior' | 'interior'; label: string }> = [
  { viewpoint: 'exterior', label: '建筑外观 · 大门正面' },
  { viewpoint: 'interior', label: '室内透视 · 客厅' },
];
const renderJobs = ref<RenderJob[]>([]);
/** 当前 3D 视口的真实渲染结果（覆盖实时画面，随时可切回） */
const photoOverlay = ref('');
const photoRendering = ref(false);
const photoProgress = ref(0);
const renderResultOpen = ref(false);

// 视图/楼层/预设变化时清掉旧的效果图（必须放在 state/photoOverlay 声明之后）
watch(
  () => [state.viewMode, state.presentation, state.floor, activePresetName()],
  () => { photoOverlay.value = ''; },
);
const renderResultJob = ref<RenderJob | null>(null);
const renderBusy = computed(() => renderJobs.value.some((job) => job.status === 'running'));
const renderProgress = computed(() => renderJobs.value.find((job) => job.status === 'running')?.progress ?? 0);
const latestDoneJob = computed(() => renderJobs.value.find((job) => job.status === 'done' && job.url));

async function renderCurrentView(): Promise<void> {
  const scene = stageExpanded.value ? expandedSceneRef.value : sceneRef.value;
  if (!scene) {
    showNotice('请先切到 3D 视图再渲染');
    return;
  }
  photoRendering.value = true;
  photoProgress.value = 0;
  try {
    photoOverlay.value = await scene.renderPreview((ratio) => {
      photoProgress.value = Math.round(ratio * 100);
    });
    showNotice('当前视口已渲染为真实质感，点左上角 ↺ 返回实时');
  } catch (error) {
    showNotice(error instanceof Error ? error.message : '视口渲染失败');
  } finally {
    photoRendering.value = false;
  }
}

/** 渲染需要 3D 场景实例；若当前在 2D 则自动切到 3D 并等待场景挂载就绪。 */
async function ensureSceneReady(timeoutMs = 5000): Promise<SceneExpose | null> {
  const pick = () => (stageExpanded.value ? expandedSceneRef.value : sceneRef.value);
  if (pick()) return pick();
  if (state.viewMode !== '3d') setViewMode('3d');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await nextTick();
    const scene = pick();
    if (scene) return scene;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return null;
}

async function startOfflineRender(): Promise<void> {
  const scene = await ensureSceneReady();
  if (!scene) {
    renderOpen.value = false;
    showNotice('三维视口未能就绪，请切到 3D 视图后再渲染');
    return;
  }
  const preset = RESOLUTION_PRESETS[OFFLINE_RENDER_SETTINGS.resolution];
  const jobs = OFFLINE_RENDER_VIEWS.map((view, index) => reactive<RenderJob>({
    id: Date.now() + index,
    label: view.label,
    status: 'running',
    progress: 0,
    url: '',
    width: preset.width,
    height: preset.height,
  }));
  renderJobs.value.unshift(...jobs);
  let failed = '';
  for (let index = 0; index < OFFLINE_RENDER_VIEWS.length; index += 1) {
    const view = OFFLINE_RENDER_VIEWS[index];
    const job = jobs[index];
    try {
      const blob = await scene.renderOffline(
        {
          width: preset.width,
          height: preset.height,
          supersampling: OFFLINE_RENDER_SETTINGS.supersampling,
          viewpoint: view.viewpoint,
          samples: OFFLINE_RENDER_SETTINGS.samples,
        },
        // 整批进度：当前视图内部进度 ×（1/张数）+ 已完成张数占比
        (ratio) => { job.progress = Math.round(((index + ratio) / OFFLINE_RENDER_VIEWS.length) * 100); },
      );
      job.url = URL.createObjectURL(blob);
      job.status = 'done';
    } catch (error) {
      job.status = 'failed';
      failed = error instanceof Error ? error.message : '离线渲染失败';
    }
  }
  if (!failed) {
    renderResultJob.value = jobs.find((job) => job.status === 'done') ?? null;
    renderResultOpen.value = Boolean(renderResultJob.value);
  }
  showNotice(failed ? `渲染失败：${failed}` : '渲染完成：外观 + 室内两张图已就绪');
}

/** 一键出图：打开进度面板并立即开始（自动切 3D、外观+室内两张高清图）。 */
function quickRender(): void {
  renderOpen.value = true;
  void startOfflineRender();
}

const aiRendering = ref(false);
/** AI 真实效果图：抓当前 3D 视口 → gpt-image 图生图（render-3d 真实 / stylized-2d 风格化）。 */
async function runAiRender(kind: 'render-3d' | 'stylized-2d'): Promise<void> {
  const scene = await ensureSceneReady();
  if (!scene) {
    showNotice('请先切到 3D 视图再出 AI 图');
    return;
  }
  aiRendering.value = true;
  try {
    const dataUrl = captureExpressionViewport(1280, 720);
    const result = await renderDesignImage({
      imageDataUrl: dataUrl,
      stylePreset: 'modern-villa',
      expressionKind: kind,
    });
    if (result.ok && result.data.images[0]) {
      photoOverlay.value = result.data.images[0].url;
      renderOpen.value = false;
      showNotice(kind === 'stylized-2d' ? 'AI 风格化 2D 图已生成，点左上角 ↺ 返回实时' : 'AI 真实效果图已生成，点左上角 ↺ 返回实时');
    } else {
      showNotice(result.ok ? 'AI 未返回图片，请重试' : result.message);
    }
  } catch (error) {
    showNotice(error instanceof Error ? error.message : 'AI 出图失败');
  } finally {
    aiRendering.value = false;
  }
}

function downloadRender(job: RenderJob): void {
  const anchor = document.createElement('a');
  anchor.href = job.url;
  anchor.download = `design-render-${job.width}x${job.height}-${job.id}.png`;
  anchor.click();
}
const initialViewportWidth = typeof window === 'undefined' ? 1440 : window.innerWidth;
function detectMobileWorkspace(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth <= 820) return true;
  const ua = navigator.userAgent || '';
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const shortestScreenSide = typeof window.screen === 'undefined'
    ? window.innerWidth
    : Math.min(window.screen.width, window.screen.height);
  return mobileUa && shortestScreenSide <= 1024;
}
const initialMobileWorkspace = detectMobileWorkspace();
const isMobileWorkspace = ref(initialMobileWorkspace);
const leftOpen = ref(!initialMobileWorkspace);
const rightOpen = ref(!initialMobileWorkspace && initialViewportWidth > 1020);
let lastViewportWidth = initialViewportWidth;

function onViewportResize(): void {
  const width = window.innerWidth;
  const wasMobile = isMobileWorkspace.value;
  const nextMobile = detectMobileWorkspace();
  isMobileWorkspace.value = nextMobile;
  if (wasMobile !== nextMobile) {
    if (nextMobile) {
      leftOpen.value = false;
      rightOpen.value = false;
    } else {
      leftOpen.value = true;
      rightOpen.value = width > 1020;
    }
  } else {
    if (lastViewportWidth > 1020 && width <= 1020) rightOpen.value = false;
    else if (lastViewportWidth <= 1020 && width > 1020 && !nextMobile) rightOpen.value = true;
    if (lastViewportWidth > 820 && width <= 820) leftOpen.value = false;
    else if (lastViewportWidth <= 820 && width > 820 && !nextMobile) leftOpen.value = true;
  }
  if (nextMobile && planEditMode.value && !stageExpanded.value) {
    stageExpanded.value = true;
    mobileEditAutoExpanded.value = true;
  } else if (!nextMobile && mobileEditAutoExpanded.value) {
    stageExpanded.value = false;
    mobileEditAutoExpanded.value = false;
  }
  lastViewportWidth = width;
}
const rightTab = ref<'browse' | 'inspector' | 'showcase' | 'layout' | 'site' | 'quality' | 'assets' | 'assistant'>('browse');
const treeSearch = ref('');
const collapsedSections = ref(new Set<string>());
const proposalDismissed = ref(false);
const stageExpanded = ref(false);
const planEditMode = ref(false);
const mobileEditAutoExpanded = ref(false);
const planSelectionState = ref<{ count: number; kind: string | null }>({ count: 0, kind: null });
const saveState = ref('已自动保存');
const notice = ref('');
const sceneRef = ref<SceneExpose | null>(null);
const planRef = ref<PlanExpose | null>(null);
const aiSceneRef = ref<SceneExpose | null>(null);
const aiPlanRef = ref<PlanExpose | null>(null);
const expandedSceneRef = ref<SceneExpose | null>(null);
const expandedPlanRef = ref<PlanExpose | null>(null);
const catalogInput = ref<HTMLInputElement | null>(null);
const reconstructImageInput = ref<HTMLInputElement | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

const PRODUCT_STATUS_OPTIONS: readonly DesignProductAssetStatus[] = [
  'parametric',
  'photo-only',
  'proxy-ready',
  'reconstructed',
  'dimension-verified',
  'baked',
];

const blenderCapability = reactive({
  loading: false,
  installed: false,
  version: '',
  hint: '',
});

const reconstruct3d = reactive<{
  configLoading: boolean;
  savingToken: boolean;
  hasReplicateToken: boolean;
  token: string;
  referenceDataUrl: string;
  referenceName: string;
  creating: boolean;
  job: Drama3dJob | null;
  error: string;
}>({
  configLoading: false,
  savingToken: false,
  hasReplicateToken: false,
  token: '',
  referenceDataUrl: '',
  referenceName: '',
  creating: false,
  job: null,
  error: '',
});
let reconstructPollTimer: ReturnType<typeof setTimeout> | null = null;

const showcaseRooms = computed(() => planRoomPolygons(state.floor).map((room) => ({
  id: room.id,
  roomId: room.roomId,
  name: roomDisplayName(room.roomId, room.name),
})));

const activeShowcaseRoomKey = computed(() => {
  const preferred = [state.selectedObjectId, state.roomId].filter(Boolean);
  return showcaseRooms.value.find((room) => preferred.includes(room.id) || preferred.includes(room.roomId))?.id
    || showcaseRooms.value[0]?.id
    || '';
});

const activeShowcaseRoom = computed(() => (
  showcaseRooms.value.find((room) => room.id === activeShowcaseRoomKey.value) || null
));

const showcaseWallEditable = computed(() => (
  !!activeShowcaseRoom.value && isPaintableRoomName(activeShowcaseRoom.value.name)
));

const showcaseWallColor = computed(() => (
  activeShowcaseRoomKey.value ? getWallPaint(state.floor, activeShowcaseRoomKey.value) : DEFAULT_WALL_PAINT
));

const showcaseHasReference = computed(() => Boolean(showcaseReference()));
const showcaseLayoutList = computed(() => [...showcaseLayouts()]);
const showcaseBudget = computed(() => summarizeFurnitureBudget(furnitureItems(state.floor)));
const showcaseBudgetLines = computed(() => formatBudgetSummary(showcaseBudget.value));
const showcaseModeHint = computed(() => {
  if (state.presentation === 'quality') return '查看当前房间的柔光样板间；拖动只调整构图，不改家具坐标。';
  if (state.presentation === 'top') return '正交俯视可核对占地、通道与门扇开启，滚轮缩放。';
  if (state.presentation === 'tour') return '从首层玄关出发逛整屋；点视口“进入行走视角”，可跨房间、上下楼梯并用 E/点击开关门。';
  return '自由摆放模式沿用现有 3D 拖拽与检查器，修改后自动记为当前工作布局。';
});
const reconstructBusy = computed(() => (
  reconstruct3d.creating
  || (!!reconstruct3d.job && ['queued', 'running'].includes(reconstruct3d.job.status))
));
const reconstructCanStart = computed(() => (
  !!selectedFurniture.value
  && !!reconstruct3d.referenceDataUrl
  && reconstruct3d.hasReplicateToken
  && !reconstructBusy.value
));
const reconstructStageLabel = computed(() => {
  if (reconstruct3d.creating) return '正在创建图片转 3D 任务';
  const job = reconstruct3d.job;
  if (!job) return reconstruct3d.hasReplicateToken ? '可生成近似 3D' : '尚未配置 Replicate Token';
  if (job.stage === 'reference') return '正在处理商品图';
  if (job.stage === 'mesh') return `正在生成 3D 网格 · ${job.progress || 0}%`;
  if (job.stage === 'download') return '正在下载并校验 GLB';
  if (job.stage === 'done') return '已生成并写入商品模型';
  if (job.stage === 'failed') return job.error || '3D 生成失败';
  if (job.stage === 'canceled') return '任务已取消';
  return job.status === 'queued' ? '任务排队中' : '3D 任务进行中';
});

function captureShowcaseScene(): ShowcaseSceneSnapshot {
  return {
    preset: activePresetName(),
    plan: snapshotPlan(),
    furniture: snapshotFurniture(),
    floors: snapshotFloorModels(),
    wallPaint: snapshotWallPaint(),
  };
}

function restoreShowcaseScene(scene: ShowcaseSceneSnapshot): void {
  restoreFloorModels(scene.floors);
  if (scene.preset) setPreset(scene.preset);
  restorePlan(scene.plan);
  restoreFurniture(scene.furniture);
  syncFloors();
  syncFurnitureFloors();
  restoreWallPaint(scene.wallPaint);
  if (!allPlanFloors().includes(state.floor)) state.floor = allPlanFloors()[0] || 'floor1';
  state.viewMode = '3d';
  state.roomId = planRoomPolygons(state.floor)[0]?.roomId || state.roomId;
  state.selectedObjectId = state.roomId;
  commitEdit();
}

function ensureCurrentShowcaseReference(): void {
  ensureShowcaseReference(captureShowcaseScene());
}

function enterShowcaseMode(mode: 'quality' | 'working' | 'top' | 'tour'): void {
  state.viewMode = '3d';
  rightOpen.value = true;
  if (mode === 'quality') {
    ensureCurrentShowcaseReference();
    setPresentation('quality');
    return;
  }
  if (mode === 'top') {
    setPresentation('top');
    return;
  }
  if (mode === 'tour') {
    setPresentation('tour');
    return;
  }
  state.presentation = state.floor as DesignPresentation;
  state.selectedObjectId = state.selectedObjectId || state.roomId;
  persist();
}

function enterWholeHouseTour(): void {
  const entry = planRoomPolygons('floor1').find((room) => room.roomId === 'entry' || room.name.includes('玄关'))
    || planRoomPolygons('floor1')[0];
  if (entry) {
    state.floor = 'floor1';
    state.roomId = entry.roomId;
    state.selectedObjectId = entry.id;
  }
  leftOpen.value = false;
  rightOpen.value = true;
  rightTab.value = 'showcase';
  setPresentation('tour');
  showNotice('已切到全屋漫游起点：进入行走视角后，可从玄关走到各房间并上下楼梯');
}

async function saveCurrentShowcaseLayout(): Promise<void> {
  ensureCurrentShowcaseReference();
  try {
    const result = await ElMessageBox.prompt(
      '输入布局名称，例如“包豪斯版”“留宿版”或“预算版”。',
      '保存当前布局',
      {
        confirmButtonText: '保存',
        cancelButtonText: '取消',
        inputValue: `布局 ${showcaseLayoutList.value.length + 1}`,
        inputValidator: (value) => Boolean(String(value || '').trim()) || '请输入布局名称',
      },
    );
    const record = saveShowcaseLayout(String(result.value || ''), captureShowcaseScene());
    commitEdit();
    showNotice(`已保存布局「${record.name}」`);
  } catch {
    // 用户取消
  }
}

function restoreShowcaseReference(): void {
  const reference = showcaseReference();
  if (!reference) {
    showNotice('尚未建立样板间基准');
    return;
  }
  restoreShowcaseScene(reference);
  showNotice('已恢复样板间基准布局');
}

function restoreShowcaseLayoutRecord(layout: ShowcaseLayoutRecord): void {
  restoreShowcaseScene(layout.scene);
  showNotice(`已恢复布局「${layout.name}」`);
}

function deleteShowcaseLayout(id: string): void {
  if (removeShowcaseLayout(id)) {
    commitEdit();
    showNotice('已删除布局');
  }
}

function formatShowcaseLayoutTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function onShowcaseRoomChange(event: Event): void {
  const roomKey = (event.target as HTMLSelectElement).value;
  if (!roomKey) return;
  const room = showcaseRooms.value.find((item) => item.id === roomKey);
  if (!room) return;
  state.roomId = room.roomId;
  state.selectedObjectId = room.id;
  rightTab.value = 'showcase';
  persist();
}

function applyShowcaseWallColor(color: string): void {
  if (!activeShowcaseRoomKey.value || !showcaseWallEditable.value) return;
  setWallPaint(state.floor, activeShowcaseRoomKey.value, color);
  commitEdit();
}

function resetShowcaseWallColor(): void {
  if (!activeShowcaseRoomKey.value) return;
  clearWallPaint(state.floor, activeShowcaseRoomKey.value);
  commitEdit();
}

function patchSelectedProduct(patch: Partial<Record<keyof FurnitureProductMeta, unknown>>): void {
  if (!selectedFurniture.value) return;
  setFurnitureProduct(selectedFurniture.value.id, patch as Partial<FurnitureProductMeta>);
  commitEdit();
}

function setSelectedProductPrice(value: string): void {
  const trimmed = value.trim();
  patchSelectedProduct({ price: trimmed === '' ? undefined : Number(trimmed) });
}

function setSelectedProductStatus(value: string): void {
  if (!(PRODUCT_STATUS_OPTIONS as readonly string[]).includes(value)) return;
  patchSelectedProduct({ status: value as DesignProductAssetStatus });
}

function applyFurnitureDimensionsAsProductSource(): void {
  if (!selectedFurniture.value) return;
  patchSelectedProduct({
    dimensionsSource: `${selectedFurniture.value.w}×${selectedFurniture.value.h}×${selectedFurniture.value.height} mm（当前模型参数）`,
  });
}

function openProductSource(url?: string): void {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    showNotice('商品链接必须以 http:// 或 https:// 开头');
    return;
  }
  window.open(target, '_blank', 'noopener,noreferrer');
}

async function onProductCatalogFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const rows = parseProductCatalog(await file.text(), file.name);
    if (!rows.length) throw new Error('文件中没有可导入的商品记录');
    const result = applyProductCatalog(rows);
    commitEdit();
    const unmatched = result.unmatched.length ? `，${result.unmatched.length} 条未匹配` : '';
    showNotice(`已导入 ${result.matched} 条商品资料${unmatched}`);
  } catch (error) {
    showNotice(error instanceof Error ? `商品资料导入失败：${error.message}` : '商品资料导入失败');
  } finally {
    input.value = '';
  }
}

function downloadProductCatalogTemplate(): void {
  const text = productCatalogTemplate(furnitureItems(state.floor));
  const blob = new Blob([`\uFEFF${text}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'design-product-catalog-template.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}

async function refreshBlenderCapability(): Promise<void> {
  blenderCapability.loading = true;
  try {
    const response = await fetch(`${API_BASE}/plugin/design-studio/showcase/capabilities?refresh=1`, {
      headers: buildRequestHeaders(),
    });
    if (!response.ok) throw new Error(`Blender 检测接口返回 HTTP ${response.status}`);
    const payload = await response.json() as {
      data?: { blender?: { installed?: boolean; version?: string; hint?: string } };
    };
    const blender = payload.data?.blender;
    blenderCapability.installed = blender?.installed === true;
    blenderCapability.version = String(blender?.version || '');
    blenderCapability.hint = String(blender?.hint || '');
  } catch (error) {
    blenderCapability.installed = false;
    blenderCapability.version = '';
    blenderCapability.hint = error instanceof Error ? error.message : '无法检测本机 Blender';
  } finally {
    blenderCapability.loading = false;
  }
}

function reconstructJobStorageKey(furnitureId: string): string {
  return `yz:design-showcase:3d-job:${furnitureId}`;
}

function clearReconstructTimer(): void {
  if (reconstructPollTimer) clearTimeout(reconstructPollTimer);
  reconstructPollTimer = null;
}

function scheduleReconstructPoll(): void {
  clearReconstructTimer();
  if (!reconstructBusy.value || !reconstruct3d.job?.id) return;
  reconstructPollTimer = setTimeout(() => void refreshReconstructJob(), 2200);
}

async function refreshReconstructConfig(): Promise<void> {
  reconstruct3d.configLoading = true;
  reconstruct3d.error = '';
  try {
    const result = await api.get<Drama3dConfig>('/plugin/clip-mode/3d/config');
    if ('error' in result) throw new Error(result.error);
    reconstruct3d.hasReplicateToken = result.data.hasReplicateToken === true;
  } catch (error) {
    reconstruct3d.hasReplicateToken = false;
    reconstruct3d.error = error instanceof Error ? error.message : '3D 重建服务配置读取失败';
  } finally {
    reconstruct3d.configLoading = false;
  }
  const furnitureId = selectedFurniture.value?.id;
  const storedId = furnitureId ? localStorage.getItem(reconstructJobStorageKey(furnitureId)) : '';
  if (storedId && !reconstruct3d.job) {
    reconstruct3d.job = {
      id: storedId,
      projectId: project.id,
      targetKind: 'prop',
      targetId: furnitureId!,
      targetName: selectedFurniture.value?.name || '家具',
      mode: 'image',
      quality: 'standard',
      prompt: '',
      status: 'running',
      stage: 'queued',
      progress: 1,
      provider: 'replicate',
      model: 'firtoz/trellis',
      createdAt: 0,
      updatedAt: 0,
    };
    await refreshReconstructJob();
  }
}

async function saveReplicateToken(): Promise<void> {
  const token = reconstruct3d.token.trim();
  if (!token) {
    reconstruct3d.error = '请输入 Replicate API Token';
    return;
  }
  reconstruct3d.savingToken = true;
  reconstruct3d.error = '';
  try {
    const result = await api.put<Drama3dConfig>('/plugin/clip-mode/3d/config', {
      provider: 'replicate',
      apiToken: token,
    });
    if ('error' in result) throw new Error(result.error);
    reconstruct3d.hasReplicateToken = result.data.hasReplicateToken === true;
    reconstruct3d.token = '';
    showNotice('Replicate Token 已保存');
  } catch (error) {
    reconstruct3d.error = error instanceof Error ? error.message : 'Replicate Token 保存失败';
  } finally {
    reconstruct3d.savingToken = false;
  }
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('商品图读取失败'));
    reader.readAsDataURL(file);
  });
}

async function onReconstructImageChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  reconstruct3d.error = '';
  try {
    const raw = await readFileBase64(file);
    const compressed = await downscaleImageBase64(raw, file.type || 'image/jpeg', {
      maxEdge: 1024,
      maxBytes: 220 * 1024,
      qualitySteps: [0.78, 0.62, 0.48],
    });
    reconstruct3d.referenceDataUrl = `data:${compressed.mime};base64,${compressed.base64}`;
    reconstruct3d.referenceName = file.name;
  } catch (error) {
    reconstruct3d.error = error instanceof Error ? error.message : '商品图处理失败';
  }
}

async function startProductReconstruction(): Promise<void> {
  if (!selectedFurniture.value || !reconstructCanStart.value) return;
  clearReconstructTimer();
  reconstruct3d.creating = true;
  reconstruct3d.error = '';
  try {
    const result = await api.post<{ job: Drama3dJob }>('/plugin/clip-mode/3d/jobs', {
      projectId: project.id,
      targetKind: 'prop',
      targetId: selectedFurniture.value.id,
      targetName: selectedFurniture.value.product?.title || selectedFurniture.value.name,
      mode: 'image',
      quality: 'standard',
      sourceImageDataUrl: reconstruct3d.referenceDataUrl,
    });
    if ('error' in result) throw new Error(result.error);
    reconstruct3d.job = result.data.job;
    localStorage.setItem(reconstructJobStorageKey(selectedFurniture.value.id), result.data.job.id);
    scheduleReconstructPoll();
  } catch (error) {
    reconstruct3d.error = error instanceof Error ? error.message : '图片转 3D 任务创建失败';
  } finally {
    reconstruct3d.creating = false;
  }
}

async function refreshReconstructJob(): Promise<void> {
  const job = reconstruct3d.job;
  if (!job?.id) return;
  try {
    const result = await api.get<{ job: Drama3dJob }>(`/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.id)}`);
    if ('error' in result) {
      if (result.status === 404) {
        clearReconstructTimer();
        reconstruct3d.job = null;
      }
      throw new Error(result.error);
    }
    reconstruct3d.job = result.data.job;
    if (reconstruct3d.job.status === 'succeeded') {
      const item = findFurnitureItem(reconstruct3d.job.targetId);
      if (item) {
        const modelUrl = `${API_BASE}/plugin/clip-mode/3d/jobs/${encodeURIComponent(reconstruct3d.job.id)}/file`;
        setFurnitureProduct(item.id, {
          modelUrl,
          status: 'reconstructed',
          capturedAt: reconstruct3d.job.updatedAt
            ? new Date(reconstruct3d.job.updatedAt).toISOString()
            : new Date().toISOString(),
          note: `Replicate TRELLIS 图片转 3D · ${reconstruct3d.job.id}`,
        });
        localStorage.removeItem(reconstructJobStorageKey(item.id));
        commitEdit();
        showNotice('商品图片已转成近似 3D 模型并写入家具');
      }
      clearReconstructTimer();
      return;
    }
    if (['failed', 'canceled'].includes(reconstruct3d.job.status)) {
      reconstruct3d.error = reconstruct3d.job.error || (reconstruct3d.job.status === 'canceled' ? '3D 任务已取消' : '3D 生成失败');
      const itemId = reconstruct3d.job.targetId;
      localStorage.removeItem(reconstructJobStorageKey(itemId));
      clearReconstructTimer();
      return;
    }
    scheduleReconstructPoll();
  } catch (error) {
    reconstruct3d.error = error instanceof Error ? error.message : '3D 任务状态读取失败';
    scheduleReconstructPoll();
  }
}

async function cancelProductReconstruction(): Promise<void> {
  const job = reconstruct3d.job;
  if (!job?.id) return;
  try {
    const result = await api.post(`/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.id)}/cancel`);
    if ('error' in result) throw new Error(result.error);
    await refreshReconstructJob();
  } catch (error) {
    reconstruct3d.error = error instanceof Error ? error.message : '终止 3D 任务失败';
  }
}

async function exportCurrentSceneGlb(useAiScene = false): Promise<void> {
  const scene = useAiScene ? aiSceneRef.value : sceneRef.value;
  if (!scene?.exportGlb) {
    showNotice('当前 3D 视口尚未就绪');
    return;
  }
  try {
    const buffer = await scene.exportGlb();
    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${project.title || 'design-studio'}-rev${project.revision}.glb`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice('当前可见场景已导出为 GLB');
  } catch (error) {
    showNotice(error instanceof Error ? `GLB 导出失败：${error.message}` : 'GLB 导出失败');
  }
}

// ---------- 2D 编辑工具（真实功能：画墙 / 点墙放门窗 / 轴网与尺寸显隐） ----------
type PlanToolKey = 'select' | 'wall' | 'door' | 'window';
const activeTool = ref<PlanToolKey>('select');
const planEditing = computed(() => planEditMode.value || activeTool.value !== 'select');
const mobileEditFocus = computed(() => isMobileWorkspace.value && planEditMode.value && stageExpanded.value);
const showGrid = ref(true);
const showDim = ref(true);
const PLAN_TOOLS = [
  { key: 'select', label: '选择', icon: MousePointer2 },
  { key: 'wall', label: '画墙', icon: Frame },
  { key: 'door', label: '门', icon: DoorOpen },
  { key: 'window', label: '窗', icon: Square },
] as const;
const mobilePlanTool = computed(() => (
  PLAN_TOOLS.find((tool) => tool.key === activeTool.value) || PLAN_TOOLS[0]
));
const mobilePlanToolLabel = computed(() => (
  activeTool.value === 'select' ? '绘图' : mobilePlanTool.value.label
));
const mobilePlanToolIcon = computed(() => (
  activeTool.value === 'select' ? Frame : mobilePlanTool.value.icon
));

function setPlanToolFromMobile(command: string): void {
  const tool = PLAN_TOOLS.find((item) => item.key === command);
  if (tool) setPlanTool(tool.key);
}

function setPlanTool(tool: PlanToolKey): void {
  activeTool.value = tool;
  if (tool !== 'select') enterPlanEditMode(false);
}

// ---------- 浏览 / 普通编辑 / 专业模式 ----------
// 浏览（默认）：右侧「选户型」挑模板，顶栏极简，无线稿外的东西。
// 普通编辑：出图 / 存项目 / 移动改大小 / 换家具材质；仍无模型树。
// 专业模式：再加模型树、画墙改门窗、场地 / 复核 / 素材 / AI 高级面板。
const proMode = ref<boolean>(false);
const authStore = useAuthStore();
const professionalAllowed = computed(() => authStore.workspace?.settings?.designStudioProEnabled === true);
const canEditTemplates = computed(() => (
  (authStore.authMode === 'guest' && !authStore.isPersonalEdition)
  || authStore.isAdmin
  || authStore.isSuperAdmin
));
const simpleWorkspace = ref<'lineart' | 'prompt'>('lineart');
const simpleReferenceDataUrl = ref('');
const simpleReferenceLabel = ref('当前线稿');
const galleryLineArt = ref<{
  svg: string;
  imageDataUrl?: string;
  label: string;
  record: DesignTemplateFloorplan;
} | null>(null);
const galleryBusy = ref(false);
const templateOverrideBusy = ref(false);
const simpleEffectBusy = ref(false);
const simpleHouseBusy = ref(false);
const simplePlanEffect = ref<{
  src: string;
  label: string;
  floorId?: string;
  drawingKey?: string;
  model?: string;
} | null>(null);
const fengShuiOpen = ref(false);
const simplePlanSize = computed(() => {
  const size = planOutlineSize(state.floor);
  return {
    widthMm: size.widthMm,
    depthMm: size.depthMm,
    floors: floorModels().length,
    rooms: planRoomPolygons(state.floor).length,
  };
});
const simpleSummaryItems = computed(() => {
  const gallery = galleryLineArt.value?.record;
  if (gallery) {
    return [
      { label: '图库户型', value: gallery.name },
      { label: '尺寸', value: `${gallery.widthMm / 1000} × ${gallery.depthMm / 1000} 米` },
      { label: '楼层', value: `${gallery.floors} 层` },
      { label: '风格', value: gallery.style || '未标注' },
    ];
  }
  return [
    { label: '面宽', value: `${simplePlanSize.value.widthMm} mm` },
    { label: '进深', value: `${simplePlanSize.value.depthMm} mm` },
    { label: '楼层', value: `${simplePlanSize.value.floors} 层` },
    { label: '房间', value: `${simplePlanSize.value.rooms} 间` },
  ];
});
const simpleRoomInventory = computed(() => (
  planRoomPolygons(state.floor)
    .map((room) => {
      const area = Math.round(roomArea(room) * 10) / 10;
      return `${room.name || room.roomId} ${area}㎡`;
    })
    .filter(Boolean)
));
const simpleFurnitureInventory = computed(() => (
  furnitureItems(state.floor).map((item) => {
    const footprint = furnitureFootprint(item);
    const centerX = item.shape === 'circle' ? item.x : item.x + item.w / 2;
    const centerY = item.shape === 'circle' ? item.y : item.y + item.h / 2;
    return `${item.name}（${footprint.w}×${footprint.h}，高 ${item.height} mm，中心 ${Math.round(centerX)},${Math.round(centerY)}，平面旋转 ${item.rotation ?? 0}°）`;
  })
));
const simpleSpatialNarrative = computed(() => (
  galleryLineArt.value
    ? { roomText: '', text: '', roomLines: [], entranceLine: '', furnitureLines: [] }
    : buildPlanSpatialNarrative({
        rooms: planRoomPolygons(state.floor),
        walls: planWalls(state.floor),
        openings: planOpenings(state.floor),
        furniture: furnitureItems(state.floor),
      })
));
const simplePlanNetArea = computed(() => {
  const total = planRoomPolygons(state.floor).reduce((sum, room) => sum + roomArea(room), 0);
  return Math.round(total * 10) / 10;
});
// 简单模式左栏「选户型」常驻，只有用户自己点关闭才收起。
const pickerOpen = ref<boolean>(true);
const visiblePlanTools = computed(() => (
  proMode.value ? PLAN_TOOLS : PLAN_TOOLS.filter((tool) => tool.key === 'select')
));

watch(proMode, (isPro) => {
  if (!isPro) {
    simpleWorkspace.value = 'lineart';
    activeTool.value = 'select';
    state.viewMode = '2d';
    leftOpen.value = false;
    if (rightTab.value === 'site' || rightTab.value === 'quality' || rightTab.value === 'assets' || rightTab.value === 'assistant') {
      rightTab.value = 'inspector';
    }
  } else {
    leftOpen.value = !isMobileWorkspace.value;
  }
}, { immediate: true });

watch(professionalAllowed, (allowed) => {
  if (!allowed && proMode.value) {
    proMode.value = false;
    showNotice('专业模式已由管理员关闭');
  }
});

watch(() => [project.id, project.revision, state.floor] as const, () => {
  historyExpanded.value = false;
  restoreSimplePlanEffect();
});

/** 专业模式：叠加模型树 / 画墙 / 高级面板。 */
function toggleProMode(): void {
  if (!proMode.value && !professionalAllowed.value) {
    showNotice('专业模式需管理员在后台开启');
    return;
  }
  proMode.value = !proMode.value;
  showNotice(proMode.value ? '已进入专业模式：模型树 / 画墙 / 高级面板' : '已退出专业模式');
}

async function switchSimpleWorkspace(next: 'lineart' | 'prompt'): Promise<void> {
  if (next === 'prompt') {
    state.viewMode = '2d';
    simpleReferenceDataUrl.value = '';
    simpleReferenceLabel.value = '';
  }
  simpleWorkspace.value = next;
}

function templateOriginFromRecord(
  record: DesignTemplateFloorplan,
  editable: boolean,
  hasOverride = false,
  overrideUpdatedAt?: number,
): TemplateOrigin {
  const generatedPlanImageUrls = Array.isArray(record.generatedPlanImageUrls)
    ? record.generatedPlanImageUrls.map((item) => (typeof item === 'string' ? item.trim() : ''))
    : [];
  return {
    id: record.id,
    sourceKey: record.sourceKey,
    name: record.name,
    widthMm: record.widthMm,
    depthMm: record.depthMm,
    floors: record.floors,
    editable,
    hasOverride,
    ...(overrideUpdatedAt ? { overrideUpdatedAt } : {}),
    ...(record.planImageUrls[0] ? { planAsset: record.planImageUrls[0] } : {}),
    ...(generatedPlanImageUrls.some(Boolean) ? { generatedPlanImageUrls } : {}),
  };
}

function installEditableTemplateCopy(
  origin: TemplateOrigin,
  editable: {
    floorCount: number;
    floors: string[];
    override?: { plan: unknown; furniture: unknown; updatedAt: number };
  },
): { ok: true; wallCount: number; floorCount: number } | { ok: false; message: string } {
  const built = editable.override
    ? {
        floorCount: Math.max(1, Math.floor(Number(editable.floorCount) || 1)),
        snapshot: editable.override.plan as PlanSnapshot,
        furnitureSnapshot: editable.override.furniture as FurnitureSnapshot,
        widthMm: origin.widthMm,
        depthMm: origin.depthMm,
      }
    : buildRemoteEditableSnapshot(editable);
  if (built.floorCount <= 0) return { ok: false, message: '模板没有可编辑楼层数据' };
  // 模板楼层必须严格等于模板层数：先补齐缺失层，再裁掉上一次模板残留的多余楼层。
  const keptFloors = floorModels()
    .filter((floor) => floor.level <= built.floorCount)
    .map((floor) => ({ ...floor }));
  for (let level = 1; level <= built.floorCount; level += 1) {
    if (keptFloors.some((floor) => floor.level === level)) continue;
    const added = addFloor({ level });
    if (!added.ok || !added.floor) return { ok: false, message: added.message };
    keptFloors.push({ ...added.floor });
  }
  const floorReset = restoreFloorModels(keptFloors.sort((a, b) => a.level - b.level));
  if (!floorReset.ok) return { ok: false, message: floorReset.message };
  syncFloors();
  restorePlan(built.snapshot);
  for (const floor of allPlanFloors()) healPlanConnections(floor);
  restoreFurniture(built.furnitureSnapshot);
  syncFurnitureFloors();
  galleryLineArt.value = null;
  rasterTraceUnderlay.value = null;
  state.floor = 'floor1';
  state.viewMode = '2d';
  state.presentation = 'exterior';
  state.selectedObjectId = '';
  state.roomId = built.snapshot.customRooms?.floor1?.[0]?.roomId || '';
  state.templateOrigin = { ...origin, editable: true };
  closeMobilePanels();
  simpleWorkspace.value = 'lineart';
  const wallCount = Object.values(built.snapshot.floors || {})
    .reduce((count, floor) => count + floor.walls.length, 0);
  return { ok: true, wallCount, floorCount: built.floorCount };
}

function startTemplateDraft(origin: TemplateOrigin): void {
  const title = `${origin.name}（未保存草稿）`;
  state.projectId = DRAFT_ID;
  state.title = title;
  state.revision = 1;
  project.id = DRAFT_ID;
  project.title = title;
  project.revision = 1;
  state.templateOrigin = { ...origin };
}

async function onQuickUseTemplate(record: DesignTemplateFloorplan): Promise<void> {
  galleryBusy.value = true;
  showNotice('正在读取本地模板…');
  try {
    const editable = await getLocalTemplateEditable({ sourceKey: record.sourceKey });
    if (editable.ok) {
      const before = snapshotState();
      persist();
      startTemplateDraft(templateOriginFromRecord(
        record,
        true,
        !!editable.data.override,
        editable.data.override?.updatedAt,
      ));
      const installed = installEditableTemplateCopy(state.templateOrigin!, editable.data);
      if (!installed.ok) {
        restoreState(before);
        persist();
        showNotice(installed.message);
        return;
      }
      syncTemplatePlanEffectImages(state.templateOrigin);
      resetHistory();
      persist();
      showNotice(`已下载使用「${record.name}」：右侧进入未保存草稿，共 ${installed.floorCount} 层、${installed.wallCount} 段墙体；公共模板保持不变`);
      return;
    }
    // 静态包未随附原始可编辑构件时，直接展示本地平面图作为线稿预览，不请求外部地址。
    const asset = record.planImageUrls[0];
    if (!asset) {
      showNotice('该本地模板没有平面图图片');
      return;
    }
    const image = await fetchLocalTemplateImage(asset);
    if (!image.ok) {
      showNotice(`读取本地模板图片失败：${image.message}`);
      return;
    }
    persist();
    startTemplateDraft(templateOriginFromRecord(record, false));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet"><image href="${image.dataUrl}" x="0" y="0" width="1" height="1" preserveAspectRatio="xMidYMid meet"/></svg>`;
    galleryLineArt.value = {
      svg,
      imageDataUrl: image.dataUrl,
      label: record.name,
      record,
    };
    rasterTraceUnderlay.value = null;
    state.viewMode = '2d';
    closeMobilePanels();
    simpleWorkspace.value = 'lineart';
    syncTemplatePlanEffectImages(state.templateOrigin);
    resetHistory();
    persist();
    showNotice(`已下载使用「${record.name}」：右侧进入未保存草稿；公共模板保持不变`);
  } catch (error) {
    showNotice(error instanceof Error ? error.message : '读取本地模板失败');
  } finally {
    galleryBusy.value = false;
  }
}

async function restoreTemplateOrigin(): Promise<void> {
  const origin = state.templateOrigin;
  if (!origin || galleryBusy.value) return;
  galleryBusy.value = true;
  showNotice('正在恢复模板副本…');
  try {
    const editable = await getLocalTemplateEditable({ sourceKey: origin.sourceKey });
    if (editable.ok) {
      const before = snapshotState();
      pushHistory();
      const latestOrigin: TemplateOrigin = {
        ...origin,
        hasOverride: !!editable.data.override,
        ...(editable.data.override?.updatedAt ? { overrideUpdatedAt: editable.data.override.updatedAt } : {}),
      };
      const installed = installEditableTemplateCopy(latestOrigin, editable.data);
      if (!installed.ok) {
        restoreState(before);
        showNotice(installed.message);
        return;
      }
      project.revision = nextRevision(project.revision);
      state.revision = project.revision;
      syncTemplatePlanEffectImages(origin);
      pushHistory();
      persist();
      showNotice(`已恢复模板「${origin.name}」，原模板仍保持不变；本次恢复可撤销`);
      return;
    }
    if (!origin.planAsset) {
      showNotice('原模板图片路径缺失，无法恢复');
      return;
    }
    const image = await fetchLocalTemplateImage(origin.planAsset);
    if (!image.ok) {
      showNotice(`恢复模板失败：${image.message}`);
      return;
    }
    pushHistory();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet"><image href="${image.dataUrl}" x="0" y="0" width="1" height="1" preserveAspectRatio="xMidYMid meet"/></svg>`;
    galleryLineArt.value = {
      svg,
      imageDataUrl: image.dataUrl,
      label: origin.name,
      record: {
        id: origin.id,
        sourceKey: origin.sourceKey,
        name: origin.name,
        widthMm: origin.widthMm,
        depthMm: origin.depthMm,
        floors: origin.floors,
        bedrooms: 0,
        hasTerrace: false,
        style: '',
        planImageUrls: origin.planAsset ? [origin.planAsset] : [],
        exteriorImageUrls: [],
        attribution: '本地模板库',
        license: '本地静态资源，仅作设计参考',
      },
    };
    project.revision = nextRevision(project.revision);
    state.revision = project.revision;
    syncTemplatePlanEffectImages(origin);
    pushHistory();
    persist();
    showNotice(`已恢复模板原图「${origin.name}」，原模板保持不变；本次恢复可撤销`);
  } catch (error) {
    showNotice(error instanceof Error ? error.message : '恢复模板失败');
  } finally {
    galleryBusy.value = false;
  }
}

async function saveTemplateOverride(): Promise<void> {
  const origin = state.templateOrigin;
  if (!origin || !origin.editable || !canEditTemplates.value || templateOverrideBusy.value) return;
  templateOverrideBusy.value = true;
  try {
    const size = planOutlineSize('floor1');
    const floorCount = Math.max(1, floorModels().length || origin.floors);
    const result = await saveLocalTemplateOverride({
      sourceKey: origin.sourceKey,
      floorCount,
      widthMm: size.widthMm || origin.widthMm,
      depthMm: size.depthMm || origin.depthMm,
      plan: snapshotPlan(),
      furniture: snapshotFurniture(),
    });
    if (!result.ok) {
      showNotice(`保存公共模板失败：${result.message}`);
      return;
    }
    state.templateOrigin = {
      ...origin,
      hasOverride: true,
      overrideUpdatedAt: result.data.updatedAt,
    };
    persist();
    showNotice(`已将当前 ${floorCount} 层方案保存为公共模板修订；普通用户只能下载为未保存草稿`);
  } catch (error) {
    showNotice(error instanceof Error ? `保存公共模板失败：${error.message}` : '保存公共模板失败');
  } finally {
    templateOverrideBusy.value = false;
  }
}

async function resetTemplateToSource(): Promise<void> {
  const origin = state.templateOrigin;
  if (!origin || !origin.hasOverride || !canEditTemplates.value || templateOverrideBusy.value) return;
  templateOverrideBusy.value = true;
  try {
    const result = await resetLocalTemplateOverride(origin.sourceKey);
    if (!result.ok) {
      showNotice(`还原源模板失败：${result.message}`);
      return;
    }
    const nextOrigin: TemplateOrigin = { ...origin, hasOverride: false };
    delete nextOrigin.overrideUpdatedAt;
    state.templateOrigin = nextOrigin;
    persist();
    await restoreTemplateOrigin();
    if (state.templateOrigin) {
      showNotice('已还原为源站下载的原始模板；其他用户现在也会读取源模板');
    }
  } catch (error) {
    showNotice(error instanceof Error ? `还原源模板失败：${error.message}` : '还原源模板失败');
  } finally {
    templateOverrideBusy.value = false;
  }
}

async function currentSimpleLineArtDataUrl(
  options: { longSide?: number; minLongSide?: number } = {},
): Promise<string> {
  if (galleryLineArt.value) {
    if (galleryLineArt.value.imageDataUrl) return galleryLineArt.value.imageDataUrl;
    return rasterizeLineArtSvg(galleryLineArt.value.svg, {
      longSide: options.longSide ?? 2400,
      minLongSide: options.minLongSide ?? 1200,
    });
  }
  return planPngDataUrl(options);
}

/** 当前编辑器里真正显示出来的完整线稿 SVG（含色块、家具、标注与标题栏）。 */
function currentRenderedPlanSvg(): string {
  const activePlan = stageExpanded.value ? expandedPlanRef.value : planRef.value;
  const captured = activePlan?.captureSvg?.() || '';
  return captured || createPlanSvg(state.floor);
}

async function imageUrlToDataUrl(src: string): Promise<string> {
  const apiOrigin = API_BASE.replace(/\/api\/?$/, '');
  const requestUrl = src.startsWith('/api/') ? `${apiOrigin}${src}` : src;
  const useAuth = src.startsWith('/api/') || requestUrl.startsWith(apiOrigin);
  const response = await fetch(requestUrl, {
    headers: useAuth ? buildRequestHeaders() : undefined,
  });
  if (!response.ok) throw new Error(`读取上一步生成结果失败（${response.status}）`);
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('上一步生成结果不是有效图片');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('上一步生成结果读取失败'));
    reader.readAsDataURL(blob);
  });
}

/** 路径 B：导出带掩膜和结构化条件的一组几何资产（统一 1024×1024 方形坐标系）。 */
async function currentSimpleGeometryAssets(floor: DesignFloor): Promise<RasterizedPlanGeometryAssets | null> {
  if (galleryLineArt.value) return null;
  const activePlan = stageExpanded.value ? expandedPlanRef.value : planRef.value;
  const geometry = activePlan?.captureGeometryAssets?.();
  if (!geometry) return null;
  const size = DESIGN_GEOMETRY_RASTER_SIZE;
  // 模型参考图使用干净户型线稿：保留房间名、房间底色、家具与墙门窗，去掉轴号/尺寸/门窗编号/面积/图签。
  const exportedReferenceSvg = geometry.cleanPlanSvg;
  const rasterize = (svg: string, background?: 'white' | 'transparent'): Promise<string> => (
    rasterizeLineArtSvg(svg, {
      longSide: size,
      minLongSide: size,
      ...(background ? { background } : {}),
    })
  );
  const [
    cleanLineArtDataUrl,
    overlayDataUrl,
    wallMaskDataUrl,
    openingMaskDataUrl,
    roomMaskDataUrl,
    contourMaskDataUrl,
    furnitureMaskDataUrl,
  ] = await Promise.all([
    rasterize(exportedReferenceSvg),
    rasterize(geometry.overlaySvg, 'transparent'),
    rasterize(geometry.wallMaskSvg),
    rasterize(geometry.openingMaskSvg),
    rasterize(geometry.roomMaskSvg),
    rasterize(geometry.contourMaskSvg),
    rasterize(geometry.furnitureMaskSvg),
  ]);
  const conditions = buildDesignGeometryConditions({
    floor,
    floorLabel: floorLabel(floor),
    storeyCount: simplePlanSize.value.floors,
    widthMm: simplePlanSize.value.widthMm,
    depthMm: simplePlanSize.value.depthMm,
    walls: planWalls(floor),
    openings: planOpenings(floor),
    rooms: planRoomPolygons(floor),
    furniture: furnitureItems(floor),
  });
  return {
    lineworkSvg: geometry.lineworkSvg,
    cleanPlanSvg: geometry.cleanPlanSvg,
    cleanLineArtDataUrl,
    overlayDataUrl,
    wallMaskDataUrl,
    openingMaskDataUrl,
    roomMaskDataUrl,
    contourMaskDataUrl,
    furnitureMaskDataUrl,
    roomMaskPalette: geometry.roomMaskPalette,
    conditions,
  };
}

async function currentReferenceLineArtDataUrl(): Promise<string> {
  const assets = await currentSimpleGeometryAssets(currentFloorId.value as DesignFloor);
  return assets?.cleanLineArtDataUrl || await currentSimpleLineArtDataUrl();
}

async function openReferencePreview(): Promise<void> {
  if (referencePreviewBusy.value) return;
  referencePreviewBusy.value = true;
  try {
    const src = await currentReferenceLineArtDataUrl();
    if (!src) {
      showNotice('当前没有可导出的参考线稿');
      return;
    }
    referencePreviewSrc.value = src;
  } catch (error) {
    showNotice(error instanceof Error ? error.message : '导出参考线稿失败');
  } finally {
    referencePreviewBusy.value = false;
  }
}

function downloadReferencePreview(): void {
  if (!referencePreviewSrc.value) return;
  const anchor = document.createElement('a');
  anchor.href = referencePreviewSrc.value;
  anchor.download = `参考线稿-${currentFloorLabel.value}.png`;
  anchor.click();
}

async function generateSimpleLineartImage(kind: 'stylized-2d' | 'render-3d'): Promise<void> {
  const busy = kind === 'render-3d' ? simpleHouseBusy : simpleEffectBusy;
  if (busy.value) return;
  const label = kind === 'render-3d' ? '完整房屋图' : '平面效果图';
  if (kind === 'render-3d' && (!simplePlanEffect.value || simplePlanEffect.value.floorId !== currentFloorId.value || simplePlanEffect.value.drawingKey !== currentDrawingKey.value)) {
    showNotice('请先为当前楼层生成平面效果图，完整房屋图会基于它继续生成');
    return;
  }
  const binding = currentGenBinding();
  const planEffectBaseline = kind === 'render-3d' ? simplePlanEffect.value : null;
  busy.value = true;
  try {
    let geometryAssets: RasterizedPlanGeometryAssets | null = null;
    let dataUrl = '';
    if (kind === 'render-3d') {
      dataUrl = await imageUrlToDataUrl(planEffectBaseline!.src);
    } else {
      geometryAssets = await currentSimpleGeometryAssets(binding.floorId as DesignFloor);
      dataUrl = geometryAssets?.cleanLineArtDataUrl || await currentSimpleLineArtDataUrl();
    }
    const hasStructuredPlan = !galleryLineArt.value;
    const roomFact = hasStructuredPlan && simpleRoomInventory.value.length
      ? `当前平面真实空间清单（必须逐间保留，不得减少、合并或改名）：${simpleRoomInventory.value.join('、')}；共 ${simpleRoomInventory.value.length} 个空间。`
      : '';
    const furnitureFact = hasStructuredPlan && simpleFurnitureInventory.value.length
      ? `当前平面已有 ${simpleFurnitureInventory.value.length} 件家具与设备，线稿中可见的轮廓、形状、占地大小、朝向和位置必须逐件保留，不得删掉、合并或换成其他布局：${simpleFurnitureInventory.value.join('；')}。`
      : '';
    const narrative = hasStructuredPlan ? simpleSpatialNarrative.value : null;
    const layoutFact = narrative?.text
      ? `输入图真实布局（图面上北下南、左西右东；文字仅用于校验，若与输入图冲突，以输入图为准）：${narrative.text}`
      : '';
    const planInputLabel = `平面效果图${planEffectBaseline?.model ? ` · ${planEffectBaseline.model}` : ''}`;
    const lineartInputFact = `本次输入参考图：${simpleLineArtInputLabel.value}，${
      geometryAssets ? '应用导出的平面 PNG（1024×1024 方形适配；墙体/门窗/房间 mask 仅用于生成后合成）' : simpleLineArtInputDetail.value
    }。`;
    const prompt = kind === 'render-3d'
      ? buildHouseRenderPrompt({
          floors: simplePlanSize.value.floors,
          widthMm: simplePlanSize.value.widthMm,
          depthMm: simplePlanSize.value.depthMm,
          floorLabel: binding.floorLabel,
          floorAreaM2: simplePlanNetArea.value,
          roomInventory: hasStructuredPlan ? simpleRoomInventory.value : [],
          spatialNarrative: narrative,
          inputLabel: planInputLabel,
        })
      : geometryAssets
        ? buildDesignRenderPromptJson(geometryAssets.conditions)
        : [
          '将输入的二维住宅线稿转成写实俯视室内平面效果图，作为下一步完整房屋图的唯一基准。',
          lineartInputFact,
          '最高优先级约束：必须直接在输入参考图上做材质与光影表达，输入图里的每一道墙、每一个房间、每一扇门窗的形状与位置都必须原样保留，禁止根据文字重新想象户型或重新排版。',
          `楼层绑定：当前只生成 ${binding.floorLabel}，不得把其他楼层、整栋外观或三维剖视混入结果。`,
          '输出类型：正上方垂直俯视的二维平面效果图，不是三维透视；不得出现屋顶、建筑外立面、天空、鸟瞰斜视或完整房屋模型。',
          '硬约束：保持原图的房间数量、相对位置、外轮廓、隔墙、门和窗的位置与比例，禁止重新排版，禁止改变建筑边界。',
          layoutFact,
          roomFact,
          furnitureFact,
          '方位自检：按上北下南、左西右东逐一核对房间与家具方位；如果文字方位与输入图不一致，以输入图为准。',
          '镜头约束：90° 正交俯视，不出现立面、天空或透视倾斜，整层平面完整入画；家具只能放在对应房间内，不得遮住墙体和门窗。',
          '表现：现代原木与暖白材质、真实地面与软装、柔和自然光影，信息清楚，写实但不过度装饰。',
        ].join('');
    const result = await renderDesignImage({
      imageDataUrl: dataUrl,
      expressionKind: kind,
      prompt,
      strength: kind === 'stylized-2d' && geometryAssets ? 0.8 : undefined,
      size: kind === 'stylized-2d' && geometryAssets ? '1024x1024' : undefined,
      geometry: geometryAssets ? buildDesignGeometryPayload(geometryAssets) : undefined,
      projectId: project.id,
      projectTitle: project.title,
    });
    if (result.ok && result.data.images[0]) {
      const url = result.data.images[0].url;
      addGenImage(label, url, result.data.model, binding);
      if (kind === 'stylized-2d') {
        const stillCurrent = binding.projectId === project.id
          && binding.revision === project.revision
          && binding.floorId === currentFloorId.value
          && binding.drawingKey === currentDrawingKey.value;
        if (stillCurrent) {
          simplePlanEffect.value = {
            src: url,
            label,
            floorId: binding.floorId,
            drawingKey: binding.drawingKey,
            ...(result.data.model ? { model: result.data.model } : {}),
          };
          showNotice('平面效果图已完成，现在可以生成完整房屋图');
        } else {
          showNotice(`平面效果图已完成，已归入 ${binding.floorLabel}`);
        }
      } else {
        showNotice('已基于平面效果图生成完整房屋图，可在右侧查看或保存');
      }
    } else {
      showNotice(result.ok ? '生图模型没有返回图片' : result.message);
    }
  } catch (error) {
    showNotice(error instanceof Error ? error.message : `${label}生成失败`);
  } finally {
    busy.value = false;
  }
}

// ---------- 浏览态：右侧一键生成 + 持久结果图库 ----------
const GALLERY_KEY = 'yz.design-studio.gallery.v1';
type GenImage = {
  id: string;
  label: string;
  src: string;
  model?: string;
  ts: number;
  sourceRevision?: number;
  projectId?: string;
  projectTitle?: string;
  floorId?: string;
  floorLabel?: string;
  drawingKey?: string;
  canDelete?: boolean;
};
function loadGallery(): GenImage[] {
  try {
    const saved = JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((item: GenImage) => item && item.src) : [];
  } catch {
    return [];
  }
}
const generatedImages = ref<GenImage[]>(loadGallery());
const genBusy = ref(false);
const galleryViewer = ref<GenImage | null>(null);
const galleryViewerMode = ref<'image' | 'compare'>('image');
const galleryViewerLineArt = ref('');
const galleryViewerLineArtBusy = ref(false);
let galleryViewerLineArtTicket = 0;
const referencePreviewSrc = ref('');
const referencePreviewBusy = ref(false);
const historyExpanded = ref(false);
const currentFloorId = computed(() => String(state.floor));
const currentFloorLabel = computed(() => floorLabel(state.floor));

function openGalleryViewer(img: GenImage): void {
  galleryViewerLineArtTicket += 1;
  galleryViewer.value = img;
  galleryViewerMode.value = 'image';
  galleryViewerLineArt.value = '';
  galleryViewerLineArtBusy.value = false;
}

function closeGalleryViewer(): void {
  galleryViewerLineArtTicket += 1;
  galleryViewer.value = null;
  galleryViewerMode.value = 'image';
  galleryViewerLineArt.value = '';
  galleryViewerLineArtBusy.value = false;
}

async function setGalleryViewerMode(mode: 'image' | 'compare'): Promise<void> {
  galleryViewerMode.value = mode;
  if (mode !== 'compare' || !galleryViewer.value || galleryViewerLineArt.value || galleryViewerLineArtBusy.value) return;
  const ticket = ++galleryViewerLineArtTicket;
  galleryViewerLineArtBusy.value = true;
  try {
    const src = await currentReferenceLineArtDataUrl();
    if (ticket !== galleryViewerLineArtTicket || !galleryViewer.value) return;
    if (!src) {
      showNotice('当前没有可用于对比的线稿');
      return;
    }
    galleryViewerLineArt.value = src;
  } catch (error) {
    if (ticket === galleryViewerLineArtTicket) {
      showNotice(error instanceof Error ? error.message : '生成对比线稿失败');
    }
  } finally {
    if (ticket === galleryViewerLineArtTicket) galleryViewerLineArtBusy.value = false;
  }
}

const simpleLineArtInputLabel = computed(() => {
  const gallery = galleryLineArt.value;
  if (gallery) return `本地模板「${gallery.label}」${gallery.imageDataUrl ? '原图' : '线稿'}`;
  return `${currentFloorLabel.value} · 当前二维线稿`;
});
const simpleLineArtInputDetail = computed(() => {
  const gallery = galleryLineArt.value;
  if (gallery?.imageDataUrl) return '本地模板原图直接作为参考图送入模型';
  if (gallery) return '本地模板线稿渲染为 PNG 后送入模型';
  return '应用导出的平面 PNG（1024×1024 方形适配）直接送入模型；墙体/门窗/房间 mask 只用于生成后校验与合成';
});
function drawingKeyForFloor(floorId: string): string {
  const floor = String(floorId);
  const plan = snapshotPlan();
  const floorPlan = plan.floors?.[floor] ?? { walls: [], openings: [] };
  const payload = JSON.stringify({
    preset: activePresetName(),
    floor,
    walls: floorPlan.walls,
    openings: floorPlan.openings,
    roomNames: plan.roomNames,
    roomPolygons: plan.roomPolygons?.[floor] ?? {},
    customRooms: plan.customRooms?.[floor] ?? [],
    outlineAdjusted: plan.outlineAdjusted?.[floor] ?? false,
    furniture: furnitureItems(floor),
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${floor}:${payload.length}:${(hash >>> 0).toString(16)}`;
}
const currentDrawingKey = computed(() => drawingKeyForFloor(currentFloorId.value));

function isPlanEffectImage(img: Pick<GenImage, 'label'> | null | undefined): boolean {
  return img?.label === '平面效果图';
}

function isKnownTextOnlyGeneratedModel(model?: string): boolean {
  const id = String(model || '').trim().toLowerCase();
  if (!id) return false;
  if (/^qwen-image(?:$|[-_.])/.test(id) && !/(?:edit|img2img|i2i|reference)/.test(id)) return true;
  return /^dall-e-3(?:$|[-_.])/.test(id);
}

function generationImageTitle(img: Pick<GenImage, 'label' | 'model'>): string {
  const base = `查看${img.label}${img.model ? ` · 生成模型：${img.model}` : ''}`;
  return isKnownTextOnlyGeneratedModel(img.model)
    ? `${base} · 该模型不支持参考图，不能作为完整房屋图基准`
    : base;
}

function isCurrentGeneration(img: GenImage): boolean {
  if (img.projectId !== project.id || img.sourceRevision !== project.revision || img.floorId !== currentFloorId.value) return false;
  return img.drawingKey === currentDrawingKey.value;
}

const currentProjectFloorImages = computed(() => generatedImages.value.filter((img) => (
  img.projectId === project.id && img.floorId === currentFloorId.value
)));
const currentGeneratedImages = computed(() => currentProjectFloorImages.value.filter(isCurrentGeneration));
const historicalGeneratedImages = computed(() => currentProjectFloorImages.value.filter((img) => !isCurrentGeneration(img)));
const visibleGeneratedImages = computed(() => (
  historyExpanded.value ? historicalGeneratedImages.value : currentGeneratedImages.value
));

function restoreSimplePlanEffect(): void {
  const latest = generatedImages.value.find((img) => (
    isPlanEffectImage(img)
      && img.projectId === project.id
      && img.sourceRevision === project.revision
      && img.floorId === currentFloorId.value
      && img.drawingKey === currentDrawingKey.value
      && !isKnownTextOnlyGeneratedModel(img.model)
  ));
  simplePlanEffect.value = latest
    ? {
        src: latest.src,
        label: latest.label,
        floorId: latest.floorId,
        drawingKey: latest.drawingKey,
        ...(latest.model ? { model: latest.model } : {}),
      }
    : null;
}

const TEMPLATE_EFFECT_ID_PREFIX = 'template-effect:';
function syncTemplatePlanEffectImages(origin: TemplateOrigin | undefined): void {
  generatedImages.value = generatedImages.value.filter((img) => (
    !img.id.startsWith(TEMPLATE_EFFECT_ID_PREFIX)
  ));
  if (!origin) {
    persistGallery();
    restoreSimplePlanEffect();
    return;
  }
  const floors = allPlanFloors();
  const urls = Array.isArray(origin.generatedPlanImageUrls) ? origin.generatedPlanImageUrls : [];
  const templateImages = urls.flatMap((rawUrl, index): GenImage[] => {
    const src = String(rawUrl || '').trim();
    const floorId = `floor${index + 1}`;
    if (!src || !floors.includes(floorId)) return [];
    return [{
      id: `${TEMPLATE_EFFECT_ID_PREFIX}${origin.sourceKey}:${floorId}`,
      label: '平面效果图',
      src,
      model: 'nano-banana',
      ts: Date.now() + (urls.length - index),
      sourceRevision: project.revision,
      projectId: project.id,
      projectTitle: project.title,
      floorId,
      floorLabel: floorLabel(floorId),
      drawingKey: drawingKeyForFloor(floorId),
      canDelete: false,
    }];
  });
  generatedImages.value = [...templateImages, ...generatedImages.value]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 80);
  persistGallery();
  restoreSimplePlanEffect();
}
if (state.templateOrigin) syncTemplatePlanEffectImages(state.templateOrigin);
else restoreSimplePlanEffect();
watch([() => project.id, currentFloorId, currentDrawingKey], () => {
  historyExpanded.value = false;
  restoreSimplePlanEffect();
});

function canUseAsPlanEffectBaseline(img: GenImage | null | undefined): boolean {
  return !!img
    && isPlanEffectImage(img)
    && img.projectId === project.id
    && img.floorId === currentFloorId.value
    && img.drawingKey === currentDrawingKey.value
    && !isKnownTextOnlyGeneratedModel(img.model);
}

function setPlanEffectBaseline(img: GenImage): void {
  if (!canUseAsPlanEffectBaseline(img)) return;
  simplePlanEffect.value = {
    src: img.src,
    label: img.label,
    floorId: img.floorId,
    drawingKey: img.drawingKey,
    ...(img.model ? { model: img.model } : {}),
  };
  closeGalleryViewer();
  showNotice(img.sourceRevision === project.revision
    ? `已选择 ${currentFloorLabel.value} 平面效果图作为完整房屋图基准`
    : `已选择 ${img.floorLabel || currentFloorLabel.value} 历史平面效果图作为完整房屋图基准`);
}

function persistGallery(): void {
  try {
    localStorage.setItem(GALLERY_KEY, JSON.stringify(generatedImages.value.slice(0, 24)));
  } catch {
    /* 超出配额则保留内存态 */
  }
}

function mapServerGalleryRow(row: any): GenImage {
  return {
    id: String(row.id || ''),
    label: String(row.label || ''),
    src: String(row.src || ''),
    ...(row.model ? { model: String(row.model) } : {}),
    ts: Number(row.ts) || 0,
    sourceRevision: Number(row.sourceRevision) || 0,
    projectId: String(row.projectId || ''),
    projectTitle: String(row.projectTitle || ''),
    floorId: String(row.floorId || ''),
    floorLabel: String(row.floorLabel || ''),
    drawingKey: String(row.drawingKey || ''),
    canDelete: row.canDelete !== false,
  };
}

async function loadGalleryFromServer(): Promise<void> {
  const projectId = project.id;
  try {
    const res = await api.get<any[]>(`/design/gallery?projectId=${encodeURIComponent(projectId)}`);
    if (!('data' in res) || !Array.isArray(res.data) || project.id !== projectId) return;
    const merged: Record<string, GenImage> = {};
    for (const img of generatedImages.value) merged[img.id] = img;
    for (const row of res.data) {
      const image = mapServerGalleryRow(row);
      if (image.id && image.src) merged[image.id] = image;
    }
    generatedImages.value = Object.values(merged).sort((a, b) => b.ts - a.ts).slice(0, 80);
    persistGallery();
    restoreSimplePlanEffect();
  } catch {
    /* 服务端不可达时保留 localStorage 缓存 */
  }
}

async function saveGalleryImage(img: GenImage): Promise<void> {
  try {
    const res = await api.post<any>('/design/gallery', {
      id: img.id,
      projectId: img.projectId,
      projectTitle: img.projectTitle,
      revision: img.sourceRevision,
      floorId: img.floorId,
      floorLabel: img.floorLabel,
      drawingKey: img.drawingKey,
      label: img.label,
      url: img.src,
      model: img.model,
    });
    if ('data' in res && res.data) {
      img.canDelete = res.data.canDelete !== false;
      persistGallery();
    }
  } catch {
    /* 离线时保留本地缓存，下次加载会与服务端合并 */
  }
}

async function deleteGalleryImage(img: GenImage): Promise<void> {
  if (img.canDelete === false) return;
  try {
    await api.delete(`/design/gallery/${encodeURIComponent(img.id)}`);
  } catch {
    /* 本地已移除；服务端失败时下次加载会重新合并 */
  }
}

onMounted(() => {
  if (state.templateOrigin) syncTemplatePlanEffectImages(state.templateOrigin);
  void loadGalleryFromServer();
});
watch(() => project.id, () => {
  if (state.templateOrigin) syncTemplatePlanEffectImages(state.templateOrigin);
  void loadGalleryFromServer();
});

type GenBinding = { projectId: string; projectTitle: string; revision: number; floorId: string; floorLabel: string; drawingKey: string };
function currentGenBinding(): GenBinding {
  return {
    projectId: project.id,
    projectTitle: project.title,
    revision: project.revision,
    floorId: currentFloorId.value,
    floorLabel: currentFloorLabel.value,
    drawingKey: currentDrawingKey.value,
  };
}

function addGenImage(label: string, src: string, model?: string, binding: GenBinding = currentGenBinding()): void {
  const image: GenImage = {
    id: `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    src,
    ...(model ? { model } : {}),
    ts: Date.now(),
    sourceRevision: binding.revision,
    projectId: binding.projectId,
    projectTitle: binding.projectTitle,
    floorId: binding.floorId,
    floorLabel: binding.floorLabel,
    drawingKey: binding.drawingKey,
    canDelete: true,
  };
  generatedImages.value.unshift(image);
  generatedImages.value = generatedImages.value.slice(0, 80);
  persistGallery();
  void saveGalleryImage(image);
}

/** 生成图走 /api/generated 媒体路由：multi 登录模式下 <img>/下载必须带 query token。 */
function authMediaUrl(src: string): string {
  const value = String(src || '');
  return value.startsWith('/api/') ? withMediaAuthQuery(value) : value;
}

function generationInputLabel(img: Pick<GenImage, 'label' | 'floorLabel'>): string {
  const floor = img.floorLabel || '当前楼层';
  return img.label.includes('完整') ? `${floor} 平面效果图基准` : `${floor} 二维线稿`;
}

function generationInputShort(img: Pick<GenImage, 'label'>): string {
  return img.label.includes('完整') ? '平面效果图基准' : '二维线稿';
}

function deleteGenImage(img: GenImage): void {
  if (img.canDelete === false) {
    showNotice('模板预生成图片不可删除');
    return;
  }
  generatedImages.value = generatedImages.value.filter((item) => item.id !== img.id);
  if (galleryViewer.value?.id === img.id) closeGalleryViewer();
  restoreSimplePlanEffect();
  persistGallery();
  void deleteGalleryImage(img);
  showNotice(`已删除${img.label}`);
}

function downloadGenImage(img: GenImage): void {
  const anchor = document.createElement('a');
  anchor.href = authMediaUrl(img.src);
  anchor.download = `design-${img.label}-${img.id}.png`;
  anchor.click();
}

async function copyGenImage(img: GenImage): Promise<void> {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error('当前环境不支持复制图片');
    }
    const response = await fetch(authMediaUrl(img.src));
    if (!response.ok) throw new Error(`图片读取失败（${response.status}）`);
    const source = await response.blob();
    let png = source;
    if (source.type !== 'image/png') {
      const objectUrl = URL.createObjectURL(source);
      try {
        const element = document.createElement('img');
        await new Promise<void>((resolve, reject) => {
          element.onload = () => resolve();
          element.onerror = () => reject(new Error('图片解码失败'));
          element.src = objectUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = element.naturalWidth || element.width;
        canvas.height = element.naturalHeight || element.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建复制图片画布');
        context.drawImage(element, 0, 0);
        png = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('图片转换失败')), 'image/png');
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    showNotice('已复制图片到剪贴板');
  } catch (error) {
    showNotice(`复制图片失败：${error instanceof Error ? error.message : '未知错误'}`);
  }
}

/** 生成完整房子图（本地高清：外观 + 室内），逐张进图库，不依赖登录/Token。 */
/** 把当前 2D 线稿导出成 PNG dataURL（不切 3D），作为生图大模型的输入。 */
async function planPngDataUrl(
  options: { longSide?: number; minLongSide?: number } = {},
): Promise<string> {
  return rasterizeLineArtSvg(currentRenderedPlanSvg(), {
    longSide: options.longSide ?? 2400,
    minLongSide: options.minLongSide ?? 1200,
  });
}

/** 用线稿请求生图大模型出图（render-3d=完整房子图 / stylized-2d=平面实景），不进入 3D。 */
async function aiGenerateFromLineArt(kind: 'render-3d' | 'stylized-2d', label: string): Promise<void> {
  genBusy.value = true;
  const binding = currentGenBinding();
  try {
    const dataUrl = await planPngDataUrl();
    const narrative = simpleSpatialNarrative.value;
    const layoutFact = narrative.text
      ? `输入线稿真实布局（图面上北下南、左西右东；文字仅用于校验，若与输入图冲突，以输入图为准）：${narrative.text}`
      : '';
    const requirement = kind === 'render-3d'
      ? buildHouseRenderPrompt({
          floors: simplePlanSize.value.floors,
          widthMm: simplePlanSize.value.widthMm,
          depthMm: simplePlanSize.value.depthMm,
          floorLabel: binding.floorLabel,
          floorAreaM2: simplePlanNetArea.value,
          roomInventory: simpleRoomInventory.value,
          spatialNarrative: narrative,
          inputLabel: '二维线稿',
        })
      : `把这张平面线稿渲染成带家具、地面与墙面材质、自然光影的写实俯视室内效果图，严格保持房间布局、隔断与门窗位置尺寸不变。${
          layoutFact
        }${
          simpleFurnitureInventory.value.length
            ? `逐件保留线稿中的家具种类、形状、占地尺寸、朝向和位置：${simpleFurnitureInventory.value.join('；')}。`
            : ''
        }`;
    const result = await renderDesignImage({
      imageDataUrl: dataUrl,
      expressionKind: kind,
      prompt: requirement,
    });
    if (result.ok && result.data.images[0]) {
      addGenImage(label, result.data.images[0].url, result.data.model, binding);
      showNotice(`已用线稿请求生图模型出「${label}」，右侧可查看 / 放大 / 保存`);
    } else {
      showNotice(result.ok ? 'AI 未返回图片，请重试' : result.message);
    }
  } catch (error) {
    showNotice(error instanceof Error ? error.message : 'AI 出图失败');
  } finally {
    genBusy.value = false;
  }
}

/** 生成完整房子图：线稿 → 生图大模型（render-3d）。 */
function generateHouse3d(): Promise<void> {
  return aiGenerateFromLineArt('render-3d', '完整房子图');
}

/** 生成平面实景图：线稿 → 生图大模型（stylized-2d）。 */
function generatePlanRealistic(): Promise<void> {
  return aiGenerateFromLineArt('stylized-2d', '平面实景图');
}


// ---------- 三栏可拖拽分隔条 ----------
const COLS_KEY = 'yz.design-studio.colwidths.v1';
const SIMPLE_COLS_KEY = 'yz.design-studio.simple-colwidths.v1';
function loadSimpleColSizes(): { tree: number; right: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(SIMPLE_COLS_KEY) || 'null');
    if (saved && Number.isFinite(saved.tree) && Number.isFinite(saved.right)) {
      return {
        tree: Math.max(220, Math.min(360, saved.tree)),
        right: Math.max(250, Math.min(380, saved.right)),
      };
    }
  } catch { /* 回退默认 */ }
  return { tree: 240, right: 290 };
}
function loadColSizes(): { tree: number; right: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(COLS_KEY) || 'null');
    if (saved && Number.isFinite(saved.tree) && Number.isFinite(saved.right)) {
      return { tree: Math.max(200, Math.min(560, saved.tree)), right: Math.max(220, Math.min(600, saved.right)) };
    }
  } catch { /* 回退默认 */ }
  return { tree: 232, right: 372 };
}
const colSizes = reactive(loadColSizes());
const simpleColSizes = reactive(loadSimpleColSizes());
const leftPanelShown = computed(() => proMode.value || pickerOpen.value);
const treeColWidth = computed(() => (leftPanelShown.value && leftOpen.value ? colSizes.tree : 0));
const rightColWidth = computed(() => (rightOpen.value ? colSizes.right : 0));
const canResizeCols = computed(() => !isMobileWorkspace.value);
let colDrag: { side: 'tree' | 'right'; startX: number; startW: number; simple: boolean } | null = null;

function startColDrag(side: 'tree' | 'right', event: MouseEvent): void {
  event.preventDefault();
  const simple = !proMode.value;
  const sizes = simple ? simpleColSizes : colSizes;
  colDrag = { side, startX: event.clientX, startW: side === 'tree' ? sizes.tree : sizes.right, simple };
  window.addEventListener('mousemove', onColDragMove);
  window.addEventListener('mouseup', endColDrag);
}

function onColDragMove(event: MouseEvent): void {
  if (!colDrag) return;
  const dx = event.clientX - colDrag.startX;
  const sizes = colDrag.simple ? simpleColSizes : colSizes;
  if (colDrag.side === 'tree') {
    const min = colDrag.simple ? 220 : 200;
    const max = colDrag.simple ? 360 : 560;
    sizes.tree = Math.max(min, Math.min(max, colDrag.startW + dx));
  } else {
    const min = colDrag.simple ? 250 : 220;
    const max = colDrag.simple ? 380 : 600;
    sizes.right = Math.max(min, Math.min(max, colDrag.startW - dx));
  }
}

function endColDrag(): void {
  const simple = !!colDrag?.simple;
  colDrag = null;
  window.removeEventListener('mousemove', onColDragMove);
  window.removeEventListener('mouseup', endColDrag);
  try {
    localStorage.setItem(
      simple ? SIMPLE_COLS_KEY : COLS_KEY,
      JSON.stringify(simple
        ? { tree: simpleColSizes.tree, right: simpleColSizes.right }
        : { tree: colSizes.tree, right: colSizes.right }),
    );
  } catch { /* 忽略写入失败 */ }
}




function selectFloorFromMobile(command: string): void {
  const floor = FLOOR_OPTIONS.value.find((item) => item.key === command);
  if (floor) selectFloor(floor.key);
}

function handleMobilePlanMore(command: string): void {
  if (command === 'tree') {
    toggleLeftPanel();
  } else if (command === 'inspector') {
    toggleRightPanel();
  } else if (command === 'grid') {
    showGrid.value = !showGrid.value;
  } else if (command === 'dim') {
    showDim.value = !showDim.value;
  } else if (command === 'underlay') {
    showTraceUnderlay.value = !showTraceUnderlay.value;
  } else if (command === 'clear-underlay') {
    clearRasterTraceUnderlay();
  } else if (command === 'restore-template') {
    void restoreTemplateOrigin();
  } else if (command === 'fit') {
    resetView();
  }
}

const presentationOptions = computed<Array<{ key: DesignPresentation; label: string }>>(() => {
  const options: Array<{ key: DesignPresentation; label: string }> = [
    { key: 'exterior', label: '外观' },
    ...(allPlanFloors().some((floor) => planRoomPolygons(floor).length)
      ? [{ key: 'quality' as const, label: '品质' }]
      : []),
    { key: 'top', label: '俯视' },
    { key: 'tour', label: '漫游' },
    { key: 'cutaway', label: '室内' },
  ];
  for (const floor of FLOOR_OPTIONS.value) {
    options.push({ key: floor.key as DesignPresentation, label: floor.shortLabel });
  }
  return options;
});

const visibleTree = computed(() => {
  const query = treeSearch.value.toLowerCase();
  const match = (item: { name: string; type: string; material: string }) => (
    !query || `${item.name} ${item.type} ${item.material}`.toLowerCase().includes(query)
  );
  const materialNames: Record<string, string> = { oak: '原木', walnut: '胡桃', white: '白色', gray: '灰色' };
  const floor = state.floor;
  const rooms = (planWalls(floor).length ? planRoomPolygons(floor) : []).map((room) => ({
    kind: 'room' as const,
    id: room.roomId,
    name: roomDisplayName(room.roomId, room.name),
    type: '房间',
    floor,
    domain: ['architecture'] as const,
    roomId: room.roomId,
    dimensions: roomAreaLabel(room),
    material: '室内空间',
    status: 'ready' as DesignObject['status'],
  }));
  const walls = planWalls(floor).map((wall, index) => ({
    kind: 'wall' as const,
    id: wall.id,
    name: `${wall.kind === 'external' ? '外墙' : '内墙'} ${index + 1}`,
    type: wall.kind === 'external' ? '外墙' : '内墙',
    floor,
    domain: ['architecture'] as const,
    roomId: '',
    dimensions: `${Math.round(wallLength(wall))} × ${wall.thickness} mm`,
    material: '墙体',
    status: 'ready' as DesignObject['status'],
  }));
  const openings = planOpenings(floor).map((opening) => ({
    kind: 'opening' as const,
    id: opening.id,
    name: opening.code || (opening.kind === 'door' ? '门' : '窗'),
    type: opening.kind === 'door' ? '门' : '窗',
    floor,
    domain: ['architecture'] as const,
    roomId: '',
    dimensions: `${opening.width} mm`,
    material: '门窗',
    status: 'ready' as DesignObject['status'],
  }));
  const furniture = furnitureItems(floor).map((item) => ({
    kind: 'furniture' as const,
    id: item.id,
    name: item.name,
    type: item.invalid ? '家具 · 穿墙' : '家具',
    material: item.material ? materialNames[item.material] ?? '默认' : '默认',
    floor,
    domain: ['interior'] as const,
    status: 'ready' as DesignObject['status'],
    dimensions: `${furnitureFootprint(item).w} × ${furnitureFootprint(item).h} × ${item.height} mm`,
    roomId: '',
  }));
  const sections = [
    { id: `rooms-${floor}`, label: '房间', items: rooms },
    { id: `walls-${floor}`, label: '墙体', items: walls },
    { id: `openings-${floor}`, label: '门窗', items: openings },
    { id: `furniture-${floor}`, label: '家具与设备', items: furniture },
  ].map((section) => ({
    ...section,
    items: section.items.filter((item) => match(item)),
  }));
  return sections.filter((section) => section.items.length);
});

const objectCountLabel = computed(() => `${visibleTree.value.reduce((sum, section) => sum + section.items.length, 0)} 个对象`);

function selectTreeItem(item: { id: string; kind?: 'room' | 'wall' | 'opening' | 'furniture' }): void {
  if (item.kind === 'room') {
    selectPlanRoom(item.id);
    return;
  }
  selectObject(item.id);
}

const canUndo = computed(() => history.value.length > 1);
const canRedo = computed(() => future.value.length > 0);

function snapshotState(): WorkspaceState {
  return {
    projectId: state.projectId,
    title: state.title,
    revision: state.revision,
    preset: activePresetName(),
    domain: state.domain,
    viewMode: state.viewMode,
    presentation: state.presentation,
    floor: state.floor,
    selectedObjectId: state.selectedObjectId,
    roomId: state.roomId,
    quality: state.quality,
    floors: snapshotFloorModels(),
    plan: snapshotPlan(),
    furniture: snapshotFurniture(),
    site: snapshotDesignSite(),
    sitePlan: snapshotSitePlanOverrides(),
    siteContext: snapshotDesignSiteContext(),
    showcase: snapshotShowcaseStore(),
    templateOrigin: state.templateOrigin ? { ...state.templateOrigin } : undefined,
  };
}

function resolveWorkspacePreset(value: WorkspaceState): DesignPreset {
  if (value.preset === 'villa118' || value.preset === 'villa3f' || value.preset === 'courtyard') {
    return value.preset;
  }
  const floors = value.plan?.floors;
  const firstFloorWalls = floors?.floor1?.walls ?? [];
  if (firstFloorWalls.some((wall) => wall.id.startsWith('cy-'))) return 'courtyard';
  if ((floors?.floor3?.walls?.length ?? 0) > 0) return 'villa3f';
  if (/118|三居/.test(value.title)) return 'villa118';
  return 'villa3f';
}

function restoreState(value: WorkspaceState): void {
  restoreFloorModels(value.floors);
  syncFloors();
  const preset = resolveWorkspacePreset(value);
  setPreset(preset);
  const available = allPlanFloors();
  const floor = available.includes(value.floor) ? value.floor : available.at(-1) ?? 'floor1';
  const spatialSaved = value.domain === 'architecture' || value.domain === 'interior';
  const presentation = spatialSaved && ['exterior', 'tour', 'cutaway', 'floor1', 'floor2', 'floor3'].includes(value.presentation)
    ? value.presentation
    : 'exterior';
  Object.assign(state, value, { floor, domain: 'architecture', presentation });
  state.templateOrigin = normalizeTemplateOrigin(value.templateOrigin);
  if (props.standalone2d) state.viewMode = '2d';
  if (state.selectedObjectId && objectById(state.selectedObjectId)) state.selectedObjectId = '';
  if (!state.selectedObjectId) applyFloorContext(floor, false);
  project.id = value.projectId;
  project.title = value.title;
  project.revision = value.revision;
  if (value.plan) {
    restorePlan(value.plan);
    for (const floor of available) healPlanConnections(floor);
  }
  if (value.furniture) restoreFurniture(value.furniture);
  syncFurnitureFloors();
  restoreDesignSite(value.site);
  restoreSitePlanOverrides(value.sitePlan);
  restoreDesignSiteContext(value.siteContext);
  restoreShowcaseStore(value.showcase);
}

function onSiteChanged(): void {
  commitEdit();
  showNotice('基地轮廓已更新');
}

function onFloorsChanged(change: FloorChangeEvent): void {
  syncFloors();
  syncFurnitureFloors();
  const available = allPlanFloors();
  if (change.action === 'add' && available.includes(change.floorId)) state.floor = change.floorId;
  else if (!available.includes(state.floor)) state.floor = available.at(-1) ?? 'floor1';
  commitEdit();
  showNotice(change.message);
}

async function applyMatchedFloorplan(
  record: DesignFloorplanRecord,
  targetWidthMm?: number,
  targetDepthMm?: number,
  targetView: '2d' | '3d' = '3d',
): Promise<void> {
  const wantWidth = Number.isFinite(targetWidthMm) ? targetWidthMm! : record.widthMm;
  const wantDepth = Number.isFinite(targetDepthMm) ? targetDepthMm! : record.depthMm;
  let solved = await solveRoomGraph({
    graph: record.graph,
    footprintWidthMm: wantWidth,
    footprintDepthMm: wantDepth,
  });
  // 目标尺寸不可解（房间图放不下）时回退模板原尺寸，仍让用户看到结果再微调。
  if (!solved.ok && (wantWidth !== record.widthMm || wantDepth !== record.depthMm)) {
    solved = await solveRoomGraph({
      graph: record.graph,
      footprintWidthMm: record.widthMm,
      footprintDepthMm: record.depthMm,
    });
    if (solved.ok) showNotice('目标尺寸放不下，已按模板原尺寸生成，可手动微调');
  }
  if (!solved.ok) {
    showNotice(solved.message);
    return;
  }

  const before = snapshotState();
  let failed = false;
  const maxLevel = Math.max(0, ...floorModels().map((floor) => floor.level));
  for (let level = maxLevel + 1; level <= record.floors; level += 1) {
    const added = addFloor({ level });
    if (!added.ok) {
      showNotice(added.message);
      failed = true;
      break;
    }
  }
  syncFloors();
  syncFurnitureFloors();

  if (!failed) {
    const applied = applySolvedRoomsToPlan(solved.data.rooms);
    if (!applied.ok) {
      showNotice(applied.message);
      failed = true;
    }
  }

  if (failed) {
    restoreState(before);
    persist();
    return;
  }

  state.floor = 'floor1';
  state.viewMode = targetView;
  state.presentation = 'exterior';
  state.selectedObjectId = '';
  state.roomId = 'living';
  state.templateOrigin = undefined;
  galleryLineArt.value = null;
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
  showNotice(targetView === '2d' ? `已套用「${record.name}」线稿，可移动 / 改大小微调` : `已套用「${record.name}」，已切到建筑外观`);
}

function showRemoteExterior(imageUrl: string): void {
  photoOverlay.value = imageUrl;
  state.viewMode = '3d';
  state.presentation = 'exterior';
  persist();
  showNotice('已显示本地模板外观图');
}

function historyStateKey(value: WorkspaceState): string {
  return JSON.stringify(value);
}

/** 历史栈只记录已完成编辑的快照；浏览、选择与视图切换不会占用撤销步数。 */
function pushHistory(): void {
  future.value = [];
  const next = snapshotState();
  const last = history.value.at(-1);
  if (last && historyStateKey(last) === historyStateKey(next)) return;
  history.value = [...history.value, next].slice(-HISTORY_LIMIT);
}

function resetHistory(): void {
  future.value = [];
  history.value = [snapshotState()];
}

function commitEdit(): void {
  project.revision = nextRevision(project.revision);
  state.revision = project.revision;
  pushHistory();
  persist();
}

function undo(): void {
  const current = snapshotState();
  const last = history.value.at(-1);
  if (!last || history.value.length < 2) return;
  if (historyStateKey(last) !== historyStateKey(current)) {
    history.value = [...history.value, current].slice(-HISTORY_LIMIT);
  }
  future.value = [current, ...future.value].slice(0, HISTORY_LIMIT);
  history.value = history.value.slice(0, -1);
  const previous = history.value.at(-1);
  if (!previous) return;
  restoreState(previous);
  persist();
}

function redo(): void {
  const next = future.value[0];
  if (!next) return;
  const current = snapshotState();
  future.value = future.value.slice(1);
  const last = history.value.at(-1);
  if (!last || historyStateKey(last) !== historyStateKey(current)) {
    history.value = [...history.value, current].slice(-HISTORY_LIMIT);
  }
  if (historyStateKey(history.value.at(-1)!) !== historyStateKey(next)) {
    history.value = [...history.value, next].slice(-HISTORY_LIMIT);
  }
  restoreState(next);
  persist();
}

function persist(): void {
  try {
    const snapshot = {
      ...snapshotState(),
      projectId: project.id,
      title: project.title,
      revision: project.revision,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    localStorage.setItem(PROJECT_DATA_PREFIX + project.id, JSON.stringify(snapshot));
    const meta = projects.value.find((item) => item.id === project.id);
    if (meta) {
      meta.title = project.title;
      meta.revision = project.revision;
      meta.preset = activePresetName();
      meta.updatedAt = Date.now();
      meta.updatedAtLabel = '刚刚';
    }
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects.value.map(({ updatedAtLabel: _label, ...rest }) => rest)));
    saveState.value = '已自动保存';
  } catch {
    saveState.value = '本地保存失败';
  }
}

function showNotice(message: string): void {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = '';
    noticeTimer = null;
  }, 3600);
}

function openStage(next: 'plan' | 'express' | 'deliver'): void {
  if (props.standalone2d && next === 'deliver') return;
  stageExpanded.value = false;
  stage.value = next;
}

function openExpression(_kind: DesignExpressionKind): void {
  if (lead.value !== 'human') {
    showNotice('请切回人工主导后进入提示词 JSON');
    return;
  }
  expressionInitialKind.value = 'prompt-pack';
  state.viewMode = '3d';
  stageExpanded.value = false;
  stage.value = 'express';
}

function captureExpressionViewport(width = 1280, height = 720): string {
  const scene = stageExpanded.value ? expandedSceneRef.value : sceneRef.value;
  if (!scene) throw new Error('当前三维视口尚未就绪，请先返回方案等待模型载入');
  return scene.capturePng(width, height);
}

watch(
  () => [activePresetName(), floorModels().length, planWalls('floor1').length, planOutlineSize('floor1')],
  () => {
    const size = planOutlineSize('floor1');
    setBuildingFootprint(size.widthMm, size.depthMm, floorModels().length);
  },
  { immediate: true, deep: true },
);

function selectFloor(floor: DesignFloor): void {
  if (state.floor === floor) return;
  applyFloorContext(floor, true);
  persist();
}

/** 新建项目：保存当前项目 → 新 id/空白墙网/家具 → 切过去 */
function createProject(): void {
  const title = newProjectName.value.trim() || `未命名项目 ${projects.value.length + 1}`;
  persist();
  const id = `design-${Date.now()}`;
  state.projectId = id;
  state.title = title;
  state.revision = 1;
  state.domain = 'architecture';
  state.viewMode = '3d';
  state.presentation = 'exterior';
  state.floor = 'floor1';
  state.selectedObjectId = '';
  state.roomId = 'living';
  state.templateOrigin = undefined;
  setPreset('villa3f');
  resetFurniture();
  project.id = id;
  project.title = title;
  project.revision = 1;
  projects.value.unshift({
    id,
    title,
    revision: 1,
    preset: 'villa3f',
    updatedAt: Date.now(),
    updatedAtLabel: '刚刚',
  });
  newProjectName.value = '';
  resetHistory();
  persist();
  overviewOpen.value = false;
  showNotice(`已新建项目「${title}」`);
}

/** 打开「存为项目」对话框：草稿默认名沿用当前标题或尺寸线索 */
function openSaveAs(): void {
  if (!isDraft.value) {
    showNotice('当前已是项目，继续编辑会自动保存');
    return;
  }
  const size = planOutlineSize('floor1');
  saveAsName.value = project.title === '未命名草稿'
    ? `${(size.widthMm / 1000).toFixed(1)}×${(size.depthMm / 1000).toFixed(1)}米 自建房`
    : project.title;
  saveAsPath.value = '';
  saveAsOpen.value = true;
}

/** 先干后存：把当前草稿正式登记为项目（自动带尺寸/层数等基础参数，用户只补名称与可选路径） */
function saveDraftAsProject(): void {
  const title = saveAsName.value.trim() || '未命名项目';
  const id = `design-${Date.now()}`;
  state.projectId = id;
  state.title = title;
  project.id = id;
  project.title = title;
  projects.value.unshift({
    id,
    title,
    revision: project.revision,
    preset: activePresetName(),
    updatedAt: Date.now(),
    updatedAtLabel: '刚刚',
    path: saveAsPath.value.trim() || undefined,
  });
  saveAsOpen.value = false;
  persist();
  showNotice(`已存为项目「${title}」，之后编辑自动保存`);
  const cmd = pendingExport;
  pendingExport = null;
  if (cmd) runExport(cmd);
}

/** 打开项目：保存当前 → 载入目标项目的完整快照（墙网/家具/楼层/预设） */
function openProject(id: string): void {
  if (id === project.id) {
    overviewOpen.value = false;
    return;
  }
  persist();
  const meta = projects.value.find((item) => item.id === id);
  const raw = localStorage.getItem(PROJECT_DATA_PREFIX + id);
  let snapshot: WorkspaceState | null = null;
  if (raw) {
    try { snapshot = JSON.parse(raw) as WorkspaceState; } catch { snapshot = null; }
  }
  if (meta?.preset) setPreset(meta.preset);
  restoreState(snapshot ?? {
    ...defaultState,
    projectId: id,
    title: meta?.title ?? '未命名项目',
    revision: meta?.revision ?? 1,
  });
  resetHistory();
  persist();
  overviewOpen.value = false;
  showNotice(`已打开项目「${project.title}」`);
}

function setViewMode(viewMode: '2d' | '3d'): void {
  if (props.standalone2d && viewMode !== '2d') return;
  if (state.viewMode === viewMode) return;
  state.viewMode = viewMode;

  persist();
}

function setPresentation(presentation: DesignPresentation): void {
  state.presentation = presentation;
  const floorId = allPlanFloors().find((id) => id === presentation);
  if (floorId) applyFloorContext(floorId, true);
  if (presentation === 'tour') {
    state.floor = roomById(state.roomId)?.floor || state.floor;
  }
  if (presentation === 'quality') {
    ensureCurrentShowcaseReference();
    let rooms = planRoomPolygons(state.floor);
    if (!rooms.length) {
      const fallbackFloor = allPlanFloors().find((floor) => planRoomPolygons(floor).length);
      if (!fallbackFloor) {
        showNotice('当前方案还没有可进入品质样板间的房间');
        state.presentation = 'exterior';
        return;
      }
      state.floor = fallbackFloor;
      rooms = planRoomPolygons(fallbackFloor);
    }
    const current = rooms.find((room) => room.id === state.selectedObjectId || room.roomId === state.roomId)
      || rooms[0];
    state.roomId = current.roomId;
    state.selectedObjectId = current.id;
    leftOpen.value = false;
    rightOpen.value = true;
    rightTab.value = 'showcase';
  }
  if (presentation === 'top') {
    leftOpen.value = false;
    rightOpen.value = true;
    rightTab.value = 'showcase';
  }
  persist();
}

function applyFloorContext(floor: DesignFloor, syncPresentation: boolean): void {
  state.floor = floor;
  const planRoom = planWalls(floor).length ? planRoomPolygons(floor)[0] : undefined;
  const fixedRoom = DESIGN_ROOMS.find((room) => room.floor === floor);
  if (planRoom) {
    state.roomId = planRoom.roomId;
    state.selectedObjectId = planRoom.roomId;
  } else if (fixedRoom) {
    state.roomId = fixedRoom.id;
    state.selectedObjectId = fixedRoom.id;
  } else {
    state.roomId = '';
    state.selectedObjectId = '';
  }
  if (syncPresentation && allPlanFloors().includes(state.presentation)) {
    state.presentation = floor as DesignPresentation;
  }
}

function setFloor(floor: DesignFloor): void {
  applyFloorContext(floor, true);
  persist();
}

function selectObject(objectId: string): void {
  const item = objectById(objectId);
  const furniture = findFurnitureItem(objectId);
  const wallFloor = allPlanFloors().find((floor) => planWalls(floor).some((wall) => wall.id === objectId));
  const openingFloor = allPlanFloors().find((floor) => planOpenings(floor).some((opening) => opening.id === objectId));
  if (!item && !furniture && !wallFloor && !openingFloor) return;
  state.selectedObjectId = objectId;
  if (item?.roomId) state.roomId = item.roomId;
  if (furniture?.floor) state.floor = furniture.floor;
  if (wallFloor) state.floor = wallFloor;
  if (openingFloor) state.floor = openingFloor;
  rightTab.value = 'inspector';
  if (!isMobileWorkspace.value) rightOpen.value = true;
  else leftOpen.value = false;
  persist();
}

function selectRoom(roomId: string): void {
  const room = roomById(roomId);
  if (!room) {
    selectPlanRoom(roomId);
    return;
  }
  state.roomId = roomId;
  state.floor = room.floor;
  state.selectedObjectId = roomId;
  state.presentation = 'tour';
  persist();
}

function selectPlanRoom(roomId: string): void {
  const room = roomById(roomId);
  const dynamic = room
    ? null
    : allPlanFloors().map((floor) => ({
        floor,
        room: planRoomPolygons(floor).find((item) => item.id === roomId || item.roomId === roomId),
      })).find((item) => item.room);
  if (!room && !dynamic?.room) return;
  state.roomId = room ? roomId : dynamic!.room!.roomId;
  state.floor = room ? room.floor : dynamic!.floor;
  state.selectedObjectId = state.roomId;
  rightTab.value = 'inspector';
  if (!isMobileWorkspace.value) rightOpen.value = true;
  else leftOpen.value = false;
  persist();
}

function enterRoom(roomId: string): void {
  const room = roomById(roomId);
  if (room) {
    selectRoom(roomId);
    return;
  }
  const dynamic = allPlanFloors().map((floor) => ({
    floor,
    room: planRoomPolygons(floor).find((item) => item.id === roomId || item.roomId === roomId),
  })).find((item) => item.room);
  if (!dynamic?.room) return;
  state.floor = dynamic.floor;
  state.roomId = dynamic.room.roomId;
  state.selectedObjectId = dynamic.room.roomId;
  state.presentation = 'tour';
  persist();
}

function toggleSection(sectionId: string): void {
  const next = new Set(collapsedSections.value);
  if (next.has(sectionId)) next.delete(sectionId);
  else next.add(sectionId);
  collapsedSections.value = next;
}

function resetView(): void {
  if (state.viewMode === '2d') {
    const activePlan = lead.value === 'ai' ? aiPlanRef.value : planRef.value;
    activePlan?.resetView();
    showNotice('平面图已恢复为适合窗口');
    return;
  }
  const activeScene = lead.value === 'ai' ? aiSceneRef.value : stageExpanded.value ? expandedSceneRef.value : sceneRef.value;
  activeScene?.resetView();
  showNotice('视口已恢复到当前专业域的默认构图');
}

function focusSelection(): void {
  sceneRef.value?.focusSelected();
  aiSceneRef.value?.focusSelected();
  expandedSceneRef.value?.focusSelected();
}

function applyTemplate(template: 'architecture' | 'interior'): void {
  state.domain = 'architecture';
  state.viewMode = '3d';
  state.presentation = template === 'interior' ? 'cutaway' : 'exterior';
  state.selectedObjectId = '';
  state.roomId = 'living';
  state.floor = 'floor1';
  state.templateOrigin = undefined;
  project.title = template === 'interior' ? '住宅室内布置' : '住宅建筑方案';
  project.id = `design-${Date.now()}`;
  project.revision = 1;
  overviewOpen.value = false;
  resetHistory();
  persist();
  showNotice('已从模板创建新项目');
}

function createModelFromPlan(): void {
  state.viewMode = '3d';
  state.presentation = state.floor === 'floor2' ? 'floor2' : 'floor1';

  persist();
  const floor = state.floor === 'floor2' ? 'F2' : 'F1';
  showNotice(`已根据 ${floor} 平面生成基础三维模型，材质与家具继续后台载入`);
}

function acceptProposal(): void {
  if (!proposal.value) return;
  proposalDismissed.value = true;
  commitEdit();
  showNotice(`AI 变更已写入 rev ${project.revision}，原始对象仍可撤销`);
}

function rejectProposal(): void {
  proposalDismissed.value = true;
  showNotice('已拒绝本次 AI 变更，模型未修改');
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** 文件名用层号短标签（动态楼层下不再硬编码「一层/二层」） */
function floorFileTag(floor: string): string {
  const level = floorLevel(floor);
  return level > 0 ? `${level}F` : floor;
}

function downloadPlanSvg(): void {
  if (!proMode && galleryLineArt.value) {
    downloadBlob(
      new Blob([galleryLineArt.value.svg], { type: 'image/svg+xml;charset=utf-8' }),
      `云栖-图库线稿-${fileStamp()}.svg`,
    );
    showNotice('已按当前图库线稿自动导出 SVG');
    return;
  }
  const floor = floorFileTag(state.floor);
  downloadBlob(new Blob([currentRenderedPlanSvg()], { type: 'image/svg+xml;charset=utf-8' }), `云栖-${floor}平面-${fileStamp()}.svg`);
  showNotice(`已导出 ${floor}平面 SVG`);
}

function downloadPlanDxf(): void {
  const floor = floorFileTag(state.floor);
  downloadBlob(new Blob([createPlanDxf(state.floor, furnitureItems(state.floor))], { type: 'application/dxf;charset=utf-8' }), `云栖-${floor}平面图-${fileStamp()}.dxf`);
  showNotice(`已导出 ${floor}平面图 DXF（AutoCAD / 中望 / 浩辰 可直接打开）`);
}

function downloadSitePlanSvg(): void {
  const plan = currentSitePlan();
  if (sitePlanHasError(plan)) {
    showNotice(`总平面存在阻断问题：${plan.issues.find((i) => i.level === 'error')?.message ?? '建筑超出基地'}`);
  }
  downloadBlob(new Blob([createSitePlanSvg(plan)], { type: 'image/svg+xml;charset=utf-8' }), `云栖-总平面图-${fileStamp()}.svg`);
  showNotice('已导出总平面图 SVG');
}

function downloadSitePlanDxf(): void {
  const plan = currentSitePlan();
  downloadBlob(new Blob([createSitePlanDxf(plan)], { type: 'application/dxf;charset=utf-8' }), `云栖-总平面-${fileStamp()}.dxf`);
  showNotice('已导出总平面 DXF（AutoCAD / 中望 / 浩辰 可直接打开）');
}

async function downloadDrawingPackage(): Promise<void> {
  const { createDrawingPackage } = await import('../components/design-studio/designStudioDrawingPackage');
  const pkg = createDrawingPackage({
    projectName: project.title,
    revision: project.revision,
    date: new Date().toISOString().slice(0, 10),
  });
  downloadBlob(new Blob([pkg.html], { type: 'text/html;charset=utf-8' }), `云栖-图集-${fileStamp()}.html`);
  showNotice(
    pkg.warnings.length > 0
      ? `已导出图集（${pkg.sheets.length} 张）：${pkg.warnings.join('；')}`
      : `已导出图集（${pkg.sheets.length} 张）：打开后 Ctrl/Cmd+P 存为 A3 PDF`,
  );
}

async function printDrawingPackage(): Promise<void> {
  const { createDrawingPackage } = await import('../components/design-studio/designStudioDrawingPackage');
  const pkg = createDrawingPackage({
    projectName: project.title,
    revision: project.revision,
    date: new Date().toISOString().slice(0, 10),
  });
  const target = window.open('', '_blank');
  if (!target) {
    showNotice('浏览器阻止了打印窗口，请允许弹窗后重试');
    return;
  }
  target.opener = null;
  target.document.open();
  target.document.write(pkg.html);
  target.document.close();
  target.focus();
  window.setTimeout(() => target.print(), 300);
  showNotice(`已打开打印图集：${pkg.sheets.length} 张图纸，选择 A3 横向并另存为 PDF`);
}

async function exportDrawingPdf(): Promise<void> {
  const { createDrawingPackage } = await import('../components/design-studio/designStudioDrawingPackage');
  const pkg = createDrawingPackage({
    projectName: project.title,
    revision: project.revision,
    date: new Date().toISOString().slice(0, 10),
  });
  showNotice(`正在服务端渲染 PDF（${pkg.sheets.length} 张图纸），请稍候…`);
  const { exportDesignDrawingPdf } = await import('../components/design-studio/designStudioFloorplanApi');
  const result = await exportDesignDrawingPdf(pkg.html, `云栖-图集-${fileStamp()}`);
  if (!result.ok) {
    showNotice(`服务端出图失败：${result.message}`);
    return;
  }
  downloadBlob(result.blob, `云栖-图集-${fileStamp()}.pdf`);
  showNotice(`已导出 PDF（${pkg.sheets.length} 张图纸，A3 横向）`);
}

async function downloadLineArtRaster(format: 'png' | 'jpg'): Promise<void> {
  try {
    const gallery = galleryLineArt.value;
    const pngDataUrl = await rasterizeLineArtSvg(
      gallery?.svg || currentRenderedPlanSvg(),
      { longSide: 3000 },
    );
    let dataUrl = pngDataUrl;
    if (format === 'jpg') {
      dataUrl = await new Promise<string>((resolve, reject) => {
        const image = document.createElement('img');
        image.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth || 1600;
          canvas.height = image.naturalHeight || 1000;
          const context = canvas.getContext('2d');
          if (!context) {
            reject(new Error('浏览器无法创建 JPG 导出画布'));
            return;
          }
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0);
          resolve(canvas.toDataURL('image/jpeg', 0.94));
        };
        image.onerror = () => reject(new Error('线稿转 JPG 失败'));
        image.src = pngDataUrl;
      });
    }
    const [meta, base64] = dataUrl.split(',');
    const mime = meta.match(/data:([^;]+)/)?.[1] || `image/${format}`;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const ext = format === 'jpg' ? 'jpg' : 'png';
    const name = gallery
      ? `云栖-图库线稿-${fileStamp()}.${ext}`
      : `云栖-${floorLabel(state.floor)}-平面线稿-${fileStamp()}.${ext}`;
    downloadBlob(new Blob([bytes], { type: mime }), name);
    showNotice(`已按当前完整线稿自动生成 ${format.toUpperCase()}`);
  } catch (error) {
    showNotice(error instanceof Error ? error.message : `线稿 ${format.toUpperCase()} 导出失败`);
  }
}

async function downloadPng(): Promise<void> {
  await downloadLineArtRaster('png');
}

async function downloadJpg(): Promise<void> {
  await downloadLineArtRaster('jpg');
}

function downloadProjectSnapshot(): void {
  const snapshot = buildProjectSnapshot({
    projectId: project.id,
    projectTitle: project.title,
    domain: state.domain,
    presentation: state.presentation,
    revision: project.revision,
    selectedObjectId: state.selectedObjectId,
  });
  downloadBlob(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' }), `云栖-项目快照-rev${project.revision}-${fileStamp()}.json`);
  showNotice('已导出项目快照 JSON');
}

const lineArtImportInput = ref<HTMLInputElement | null>(null);

function openLineArtImport(): void {
  lineArtImportInput.value?.click();
}

function downloadDesignLineArt(): void {
  const document = createDesignLineArtDocument({
    name: project.title,
    preset: activePresetName(),
    floors: snapshotFloorModels(),
    plan: snapshotPlan(),
    furniture: snapshotFurniture(),
    site: snapshotDesignSite(),
    sitePlan: snapshotSitePlanOverrides(),
    siteContext: snapshotDesignSiteContext(),
  });
  const safeName = (project.title || '设计线稿').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60);
  downloadBlob(
    new Blob([serializeDesignLineArt(document)], { type: 'application/json;charset=utf-8' }),
    `${safeName}-线稿-${fileStamp()}${DESIGN_LINEART_EXTENSION}`,
  );
  const wallCount = Object.values(document.plan.floors ?? {})
    .reduce((count, floor) => count + floor.walls.length, 0);
  showNotice(`已导出 .yzline 线稿工程文件：${document.floors.length} 层 · ${wallCount} 段墙体，可原样导入恢复`);
}

async function onLineArtImportChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > DESIGN_LINEART_MAX_BYTES) {
    showNotice('线稿文件超过 30MB，无法导入');
    return;
  }
  try {
    const parsed = parseDesignLineArt(await file.text());
    if (!parsed.ok) {
      showNotice(`线稿导入失败：${parsed.message}`);
      return;
    }
    const document = parsed.document;
    restoreFloorModels(document.floors);
    syncFloors();
    setPreset(document.preset ?? activePresetName());
    restorePlan(document.plan);
    for (const floor of allPlanFloors()) healPlanConnections(floor);
    restoreFurniture(document.furniture);
    syncFurnitureFloors();
    if (document.site) restoreDesignSite(document.site);
    if (document.sitePlan) restoreSitePlanOverrides(document.sitePlan);
    if (document.siteContext) restoreDesignSiteContext(document.siteContext);
    galleryLineArt.value = null;
    rasterTraceUnderlay.value = null;
    const firstFloor = [...allPlanFloors()].sort((a, b) => floorLevel(a) - floorLevel(b))[0] ?? 'floor1';
    state.floor = firstFloor;
    state.viewMode = '2d';
    state.presentation = 'exterior';
    state.selectedObjectId = '';
    state.roomId = planRoomPolygons(firstFloor)[0]?.roomId || '';
    state.templateOrigin = undefined;
    project.title = document.name || project.title;
    project.revision = nextRevision(project.revision);
    state.revision = project.revision;
    pushHistory();
    persist();
    closeMobilePanels();
    simpleWorkspace.value = 'lineart';
    const wallCount = Object.values(document.plan.floors ?? {})
      .reduce((count, floor) => count + floor.walls.length, 0);
    const furnitureCount = Object.values(document.furniture.floors ?? {})
      .reduce((count, list) => count + (Array.isArray(list) ? list.length : 0), 0);
    showNotice(`已原样导入线稿「${document.name}」：${document.floors.length} 层 · ${wallCount} 段墙体 · ${furnitureCount} 件家具`);
  } catch (error) {
    showNotice(`线稿导入失败：${error instanceof Error ? error.message : '文件无法解析'}`);
  }
}

let pendingExport: string | null = null;

function runExport(command: string): void {
  if (command === 'png') void downloadPng();
  else if (command === 'jpg') void downloadJpg();
  else if (command === 'lineart') downloadDesignLineArt();
}

/** 「更多」下拉：把不常用的动作收起来，避免顶栏堆太多按钮。 */
function handleMore(command: string): void {
  if (command === 'pro') toggleProMode();
  else if (command === 'save') openSaveAs();
  else if (command === 'undo') undo();
  else if (command === 'redo') redo();
  else if (command === 'restore-template') void restoreTemplateOrigin();
  else if (command === 'import-lineart') openLineArtImport();
  else if (command === 'overview') overviewOpen.value = true;
}

/** 先干后存：草稿态下导出/保存时，提示先存为项目（可取消直接导出）。 */
function handleExport(command: string): void {
  if (!isDraft.value) {
    runExport(command);
    return;
  }
  pendingExport = command;
  ElMessageBox.confirm(
    '当前是未命名草稿。存为项目后下次可继续编辑；也可以先直接导出。',
    '存为项目',
    { confirmButtonText: '存为项目', cancelButtonText: '直接导出', type: 'warning' },
  ).then(() => {
    openSaveAs();
  }).catch(() => {
    const cmd = pendingExport;
    pendingExport = null;
    if (cmd) runExport(cmd);
  });
}

function onSceneError(message: string): void {
  ElMessage.error(message);
}

function objectIcon(type: string) {
  if (type.includes('家具')) return Sofa;
  if (type.includes('门窗')) return DoorOpen;
  if (type.includes('墙')) return Frame;
  if (type.includes('柱') || type.includes('板')) return Frame;
  return Boxes;
}

function roomName(roomId?: string): string {
  return DESIGN_ROOMS.find((room) => room.id === roomId)?.name || '全屋';
}

function objectFloorLabel(floor: DesignObject['floor']): string {
  return floor === 'floor1' ? 'F1 公共区' : floor === 'floor2' ? 'F2 私密区' : floor === 'whole' ? '全楼' : '当前楼层';
}

function statusLabel(status: DesignObject['status']): string {
  return { ready: '已就绪', review: '待复核', locked: '锁定' }[status];
}

watch(
  () => [state.domain, state.viewMode, state.presentation, state.floor, state.selectedObjectId, state.roomId, state.quality],
  () => {
    saveState.value = '保存中…';
    window.setTimeout(persist, 180);
  },
  { deep: true },
);

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
  clearReconstructTimer();
  window.removeEventListener('mousemove', onColDragMove);
  window.removeEventListener('mouseup', endColDrag);
  window.removeEventListener('resize', onViewportResize);
  window.removeEventListener('keydown', onLightboxKeydown);
  window.removeEventListener('keydown', onWorkspaceKeydown);
});

/** 全屏视口：Esc 退出（窗口级监听；行走视角的 Esc 由场景画布自己消化，此处兜底关灯箱） */
function onLightboxKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (galleryViewer.value || referencePreviewSrc.value) {
    event.preventDefault();
    event.stopPropagation();
    if (galleryViewer.value) closeGalleryViewer();
    if (referencePreviewSrc.value) referencePreviewSrc.value = '';
    return;
  }
  if (planEditMode.value) {
    event.preventDefault();
    exitPlanEditMode();
    return;
  }
  if (stageExpanded.value) stageExpanded.value = false;
}
window.addEventListener('keydown', onLightboxKeydown);

/** 方案阶段全局撤销 / 重做；输入框与线稿编辑器保留各自的原生撤销。 */
function onWorkspaceKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && planEditMode.value && stage.value === 'plan') {
    event.preventDefault();
    exitPlanEditMode();
    return;
  }
  if (stage.value !== 'plan' || !(event.ctrlKey || event.metaKey)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('input,textarea,select,[contenteditable="true"],[data-editable-line-art]')) return;
  const key = event.key.toLowerCase();
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    showNotice(event.shiftKey ? '已重做' : '已撤销');
  } else if (key === 'y') {
    event.preventDefault();
    redo();
    showNotice('已重做');
  }
}
window.addEventListener('keydown', onWorkspaceKeydown);
</script>

<style scoped>
.ds-page {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.ds-appbar {
  flex: none;
  min-height: 52px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-project-id {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.ds-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-project-copy {
  min-width: 0;
}

.ds-project-copy span,
.ds-project-copy strong {
  display: block;
}

.ds-project-copy span {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-project-copy strong {
  margin-top: 1px;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-project-pick {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  flex: none;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  cursor: pointer;
}

.ds-project-pick:hover,
.ds-project-pick:focus-visible {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  outline: none;
}

.ds-revision {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-scope-badge {
  flex: none;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: var(--font-size-xs);
  font-weight: 650;
  white-space: nowrap;
}

.ds-app-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
}

.ds-app-actions::-webkit-scrollbar {
  display: none;
}

.ds-app-actions .ds-export-button,
.ds-app-actions .ds-pro-toggle {
  flex: 0 0 auto;
  white-space: nowrap;
}

.ds-save-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-right: 3px;
  color: var(--color-text-secondary);
  font-size: 10px;
  white-space: nowrap;
}

.ds-save-state > span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-icon-button,
.ds-export-button,
.ds-mobile-panel-actions button,
.ds-reset,
.ds-camera-button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-icon-button,
.ds-reset,
.ds-camera-button {
  width: 30px;
  padding: 0;
}

.ds-icon-button:hover,
.ds-icon-button:focus-visible,
.ds-export-button:hover,
.ds-export-button:focus-visible,
.ds-reset:hover,
.ds-reset:focus-visible,
.ds-camera-button:hover,
.ds-camera-button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-icon-button:disabled {
  cursor: default;
  opacity: .42;
}

.ds-export-button {
  min-width: 76px;
  padding: 0 10px;
  color: var(--el-color-white);
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ds-export-button:hover,
.ds-export-button:focus-visible {
  color: var(--el-color-white);
  border-color: var(--color-primary-dark);
}

.ds-pro-toggle {
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm, 6px);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 12px;
  cursor: pointer;
}

.ds-pro-toggle:hover,
.ds-pro-toggle:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-pro-toggle.is-primary {
  color: var(--el-color-white);
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ds-pro-toggle.is-primary:hover,
.ds-pro-toggle.is-primary:focus-visible {
  color: var(--el-color-white);
  border-color: var(--color-primary-dark);
}

/* 顶栏挤不下时：只留图标，不显示文字（避免折行） */
.ds-showcase-panel { gap: 0; padding: 12px 14px 24px; overflow: auto; }
.ds-showcase-section { display: grid; gap: 10px; padding: 0 0 16px; margin-bottom: 16px; border-bottom: 1px solid var(--color-border); }
.ds-showcase-section > header { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ds-showcase-section > header span { color: var(--color-text-tertiary); font-size: 10px; font-weight: 700; letter-spacing: .08em; }
.ds-showcase-section > header strong { color: var(--color-text-primary); font-size: 13px; }
.ds-showcase-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.ds-showcase-modes button, .ds-showcase-actions button, .ds-showcase-color-row button, .ds-showcase-layouts button {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; padding: 7px 9px;
  color: var(--color-text-secondary); font-size: 12px; background: var(--color-bg-secondary);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm); cursor: pointer;
}
.ds-showcase-modes button:hover, .ds-showcase-actions button:hover, .ds-showcase-color-row button:hover, .ds-showcase-layouts button:hover {
  color: var(--color-text-primary); border-color: color-mix(in srgb, var(--color-primary) 36%, var(--color-border));
}
.ds-showcase-modes button.active, .ds-showcase-actions button.primary {
  color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 9%, var(--color-bg-primary));
  border-color: color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
}
.ds-showcase-modes button:disabled, .ds-showcase-actions button:disabled, .ds-showcase-color-row button:disabled { opacity: .45; cursor: not-allowed; }
.ds-showcase-note { margin: 0; color: var(--color-text-tertiary); font-size: 11px; line-height: 1.55; }
.ds-showcase-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.ds-showcase-layouts { display: grid; gap: 6px; }
.ds-showcase-layouts > div { display: grid; grid-template-columns: minmax(0, 1fr) 30px 30px; align-items: center; gap: 5px; padding: 7px 8px; background: var(--color-bg-secondary); border-radius: var(--radius-sm); }
.ds-showcase-layouts > div > span { display: grid; min-width: 0; gap: 2px; }
.ds-showcase-layouts strong, .ds-showcase-layouts small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-showcase-layouts strong { color: var(--color-text-primary); font-size: 12px; }
.ds-showcase-layouts small { color: var(--color-text-tertiary); font-size: 10px; }
.ds-showcase-layouts button { width: 30px; height: 28px; padding: 0; }
.ds-showcase-field, .ds-product-grid label { display: grid; gap: 4px; color: var(--color-text-tertiary); font-size: 11px; }
.ds-showcase-field select, .ds-product-grid input, .ds-product-grid select {
  width: 100%; min-width: 0; height: 31px; padding: 0 8px; color: var(--color-text-primary); font-size: 12px;
  background: var(--color-bg-primary); border: 1px solid var(--color-border); border-radius: var(--radius-sm);
}
.ds-showcase-swatches { display: grid; grid-template-columns: repeat(8, 28px); gap: 7px; }
.ds-showcase-swatches button { width: 28px; height: 28px; padding: 0; border: 2px solid color-mix(in srgb, var(--color-border) 80%, transparent); border-radius: 50%; cursor: pointer; }
.ds-showcase-swatches button.active { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.ds-showcase-swatches button:disabled { opacity: .38; cursor: not-allowed; }
.ds-showcase-color-row { display: flex; align-items: end; justify-content: space-between; gap: 8px; }
.ds-showcase-color-row label { display: flex; align-items: center; gap: 7px; color: var(--color-text-tertiary); font-size: 11px; }
.ds-showcase-color-row input[type="color"] { width: 34px; height: 28px; padding: 0; border: 0; background: transparent; }

@media (max-width: 1080px) {
  .ds-app-actions .ds-btn-label {
    display: none;
  }

  .ds-app-actions .ds-export-button {
    min-width: 0;
  }
}

.ds-pro-toggle.is-pro {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft, transparent);
}

.ds-save-as {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ds-save-as-hint {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
}

.ds-save-as-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--color-text-tertiary);
  font-size: 12px;
}

.ds-render-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.ds-render-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ds-picker-panel {
  position: relative;
  overflow: visible;
}

.ds-picker-panel .ds-picker-scroll {
  flex: 1;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  padding: 8px;
}

.ds-picker-scroll :deep(.qs-library-grid) {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  gap: 8px;
}

.ds-picker-scroll :deep(.qs-library-item) {
  min-width: 0;
  display: block !important;
  padding: 4px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.ds-picker-scroll :deep(.qs-library-item img),
.ds-picker-scroll :deep(.qs-library-placeholder) {
  width: 100% !important;
  height: 86px !important;
  max-width: none !important;
  max-height: none !important;
  display: grid;
  place-items: center;
  object-fit: contain;
  border-radius: 5px;
}

.ds-picker-scroll :deep(.qs-library-item > span:last-child) {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ds-picker-scroll :deep(.qs-library-item strong),
.ds-picker-scroll :deep(.qs-library-item small) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-picker-scroll :deep(.qs-load-more) {
  width: 100%;
  min-height: 34px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 12px;
  cursor: pointer;
}

:global(.qs-hover-preview) {
  position: fixed;
  z-index: 9000;
  padding: 10px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 12px;
  color: #e5edf6;
  background: #111827;
  box-shadow: 0 18px 50px rgb(0 0 0 / 38%);
  pointer-events: none;
}

:global(.qs-hover-preview img) {
  width: 100%;
  max-height: 410px;
  display: block;
  object-fit: contain;
  border-radius: 7px;
  background: var(--color-surface);
}

:global(.qs-hover-preview footer) {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 3px 2px;
}

.ds-picker-collapse {
  position: absolute;
  z-index: 12;
  top: 10px;
  right: -13px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  color: var(--color-text-tertiary);
  background: var(--color-surface);
  box-shadow: var(--shadow-2, 0 2px 6px rgba(0, 0, 0, .12));
  cursor: pointer;
}

.ds-picker-collapse:hover,
.ds-picker-collapse:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-border);
  background: var(--color-bg-secondary);
  outline: none;
}

.ds-picker-reopen {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 8;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  box-shadow: var(--shadow-2, 0 2px 8px rgba(0, 0, 0, 0.12));
  font-size: 13px;
  cursor: pointer;
}

.ds-picker-reopen:hover,
.ds-picker-reopen:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-gen-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  height: 100%;
  overflow-y: auto;
  padding: var(--space-2);
}

.ds-gen-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ds-gen-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}

.ds-gen-btn:hover:not(:disabled),
.ds-gen-btn:focus-visible {
  border-color: var(--color-primary);
  color: var(--color-primary);
  outline: none;
}

.ds-gen-btn.is-primary {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ds-gen-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ds-gen-empty {
  margin: 4px 0 0;
  color: var(--color-text-tertiary);
  font-size: 12px;
  line-height: 1.5;
}

.ds-gen-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 4px;
}

.ds-gen-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  cursor: pointer;
}

.ds-gen-card img {
  width: 100%;
  aspect-ratio: 3 / 2;
  object-fit: cover;
  border-radius: 5px;
  background: var(--color-bg-secondary);
}

.ds-gen-card span {
  color: var(--color-text-tertiary);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-gen-viewer {
  position: fixed;
  inset: 0;
  z-index: 9000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.6);
}

.ds-gen-viewer-body {
  width: min(1040px, 96vw);
  max-width: min(1040px, 96vw);
  max-height: 92vh;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 14px;
  background: #111827;
  box-shadow: 0 24px 70px rgb(0 0 0 / 45%);
}

.ds-gen-viewer-body.is-compare {
  width: min(1360px, 96vw);
  max-width: min(1360px, 96vw);
}

.ds-gen-viewer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  color: #fff;
  padding: 2px 4px 0;
}

.ds-gen-viewer-head > div {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ds-gen-viewer-title {
  min-width: 0;
  flex: 1 1 260px;
  flex-wrap: wrap;
}
.ds-gen-viewer-tabs {
  flex: 0 0 auto;
  padding: 2px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 8px;
  background: rgb(255 255 255 / 6%);
}
.ds-gen-viewer-tabs button {
  height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  color: #aebccd;
  background: transparent;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.ds-gen-viewer-tabs button:hover,
.ds-gen-viewer-tabs button:focus-visible {
  color: #fff;
  outline: none;
}
.ds-gen-viewer-tabs button.active {
  color: #fff;
  background: #4f46e5;
  box-shadow: 0 1px 4px rgb(0 0 0 / 28%);
}
.ds-gen-viewer-actions {
  flex: 0 1 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.ds-gen-model {
  max-width: 220px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgb(255 255 255 / 12%);
  color: #dbe7f5;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ds-gen-viewer-head .ds-gen-btn,
.ds-gen-viewer-head .ds-icon-button {
  color: #e5edf6;
  border-color: rgb(255 255 255 / 18%);
  background: rgb(255 255 255 / 8%);
}

.ds-gen-viewer-head .ds-gen-btn:hover,
.ds-gen-viewer-head .ds-icon-button:hover {
  color: #fff;
  border-color: rgb(255 255 255 / 36%);
  background: rgb(255 255 255 / 14%);
}

.ds-gen-viewer-body img {
  max-width: 100%;
  max-height: calc(92vh - 84px);
  object-fit: contain;
  border-radius: 8px;
  background: #0b1017;
}

.ds-gen-viewer-single {
  min-height: 0;
  display: flex;
  justify-content: center;
}

.ds-gen-viewer-compare-grid {
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.ds-gen-compare-pane {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
}

.ds-gen-compare-pane figcaption {
  min-height: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #e5edf6;
  font-size: 11px;
}

.ds-gen-compare-pane figcaption > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 650;
}

.ds-gen-compare-pane figcaption small {
  color: #93a4b8;
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-gen-compare-stage {
  height: min(68vh, 720px);
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgb(255 255 255 / 10%);
  border-radius: 10px;
  background: #0b1017;
}

.ds-gen-compare-stage img {
  width: 100%;
  height: 100%;
  max-height: none;
  border-radius: 0;
  object-fit: contain;
}

.ds-gen-compare-loading {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #93a4b8;
  font-size: 12px;
}

@media (max-width: 860px) {
  .ds-gen-viewer {
    padding: 10px;
  }
  .ds-gen-viewer-body,
  .ds-gen-viewer-body.is-compare {
    width: 96vw;
    max-width: 96vw;
    max-height: 96vh;
    padding: 10px;
  }
  .ds-gen-viewer-title {
    flex-basis: 100%;
  }
  .ds-gen-viewer-tabs {
    order: 2;
  }
  .ds-gen-viewer-actions {
    order: 1;
    flex: 1 1 180px;
  }
  .ds-gen-viewer-compare-grid {
    grid-template-columns: 1fr;
    overflow: auto;
  }
  .ds-gen-compare-stage {
    height: auto;
    aspect-ratio: 1;
  }
}

.ds-commandbar {
  flex: none;
  min-height: 46px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-mobile-planbar {
  display: none;
}

.ds-mobile-planbar button {
  min-width: 0;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 7px;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-mobile-tool-select,
.ds-mobile-floor-select,
.ds-mobile-template-filter,
.ds-mobile-more,
.ds-mobile-reset {
  color: var(--color-text-secondary);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-mobile-tool-select:hover,
.ds-mobile-tool-select:focus-visible,
.ds-mobile-floor-select:hover,
.ds-mobile-floor-select:focus-visible,
.ds-mobile-template-filter:hover,
.ds-mobile-template-filter:focus-visible,
.ds-mobile-more:hover,
.ds-mobile-more:focus-visible,
.ds-mobile-reset:hover,
.ds-mobile-reset:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-mobile-tool-select {
  width: 80px;
  padding: 0 8px;
  color: var(--color-text);
  font-weight: 650;
}

.ds-mobile-floor-select {
  width: 52px;
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 11px;
}

.ds-mobile-template-filter {
  flex: none;
  padding: 0 8px;
  font-weight: 650;
}

.ds-mobile-template-filter.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-mobile-lineart-cta {
  min-width: 84px;
  flex: 1 1 auto;
  padding: 0 11px;
  color: #fff;
  border: 1px solid var(--color-primary);
  background: var(--color-primary);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--color-primary) 24%, transparent);
  font-weight: 700;
}

.ds-mobile-lineart-cta:hover,
.ds-mobile-lineart-cta:focus-visible {
  border-color: var(--color-primary-dark);
  background: var(--color-primary-dark);
  outline: none;
}

.ds-simple-quick-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.ds-simple-quick-actions button {
  min-width: 0;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-simple-quick-actions button:hover,
.ds-simple-quick-actions button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-simple-prompt-host {
  min-width: 0;
  min-height: 0;
  flex: 1;
  display: flex;
  overflow: hidden;
  background: var(--surface-canvas);
}

.ds-gallery-lineart {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 22px;
  overflow: auto;
  background: var(--color-surface);
}

.ds-gallery-lineart :deep(svg) {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  display: block;
}

.ds-gallery-lineart img {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  display: block;
  object-fit: contain;
}

.ds-gallery-lineart-svg {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
}

.ds-mobile-lineart-compact {
  display: none;
}

.ds-mobile-more {
  width: 58px;
  padding: 0 7px;
}

.ds-mobile-reset {
  width: 34px;
  padding: 0;
}

.ds-mobile-panel-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 2px;
  border-right: 1px solid var(--color-border);
}

.ds-mobile-panel-actions button {
  width: 30px;
  padding: 0;
  border-color: transparent;
  background: transparent;
}

.ds-mobile-panel-actions button:hover,
.ds-mobile-panel-actions button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
  outline: none;
}

.ds-mobile-panel-actions button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-toolgroup {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ds-toolgroup button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.ds-toolgroup button:hover,
.ds-toolgroup button:focus-visible {
  background: var(--color-surface-hover);
  outline: none;
}

.ds-toolgroup button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-toolgroup .ds-image-to-line {
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  background: var(--color-primary-soft);
  font-weight: 600;
}

.ds-image-to-line-mobile {
  display: none;
  width: auto;
  min-width: 74px;
  padding: 0 8px;
  gap: 4px;
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  background: var(--color-primary-soft);
  font-size: 10px;
  font-weight: 600;
}

.ds-viewcontrols {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.ds-dimension-switch {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-dimension-switch button {
  min-width: 48px;
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-family: var(--font-mono);
  font-size: 10px;
  cursor: pointer;
}

.ds-dimension-switch button:hover,
.ds-dimension-switch button:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-dimension-switch button.active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: inset 0 0 0 1px var(--color-primary-ring);
}

.ds-segment,
.ds-quality {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-segment button,
.ds-quality button {
  min-height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-segment button:hover,
.ds-segment button:focus-visible,
.ds-quality button:hover,
.ds-quality button:focus-visible {
  color: var(--color-text);
  outline: none;
}

.ds-segment button.active,
.ds-quality button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.ds-workspace {
  --ds-tree-width: 232px;
  --ds-right-width: 372px;
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: var(--ds-tree-width) minmax(0, 1fr) var(--ds-right-width);
  overflow: hidden;
  transition: grid-template-columns var(--motion-panel) var(--ease-standard);
}

.ds-workspace.is-simple {
  --ds-tree-width: clamp(230px, 19vw, 270px);
  --ds-right-width: clamp(270px, 23vw, 304px);
  grid-template-columns: var(--ds-tree-width) minmax(0, 1fr) var(--ds-right-width);
}

.ds-workspace.is-simple .ds-tree-panel,
.ds-workspace.is-simple .ds-right-panel {
  position: static;
  width: auto;
  max-height: none;
  height: auto;
  border-radius: 0;
  box-shadow: none;
  opacity: 1;
  pointer-events: auto;
  transform: none;
}

.ds-workspace.is-simple .ds-right-panel::before {
  display: none;
}

.ds-simple-plan-panel {
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px;
  overflow-y: auto;
}

.ds-simple-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.ds-simple-summary div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg-secondary);
}

.ds-simple-summary span {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.ds-simple-summary strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-template-copy-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg-secondary);
}

.ds-template-copy-row > div:first-child {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ds-template-copy-actions {
  flex: 1 1 150px;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 5px;
}

.ds-template-copy-row > div:first-child span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-template-copy-row strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-template-copy-row button {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-template-copy-row button:hover,
.ds-template-copy-row button:focus-visible {
  border-color: var(--color-primary);
  color: var(--color-primary);
  outline: none;
}

.ds-template-copy-row button:disabled {
  opacity: .58;
  cursor: wait;
}

.ds-simple-floor-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.ds-simple-floor-row > div {
  display: inline-flex;
  gap: 3px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-bg-secondary);
}

.ds-simple-floor-row button {
  min-width: 38px;
  height: 28px;
  border: 0;
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: transparent;
  font: 11px/1 var(--font-mono);
  cursor: pointer;
}

.ds-simple-floor-row button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--color-text) 12%, transparent);
  font-weight: 700;
}

.ds-simple-next {
  min-height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid var(--color-primary);
  border-radius: 8px;
  color: #fff;
  background: var(--color-primary);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.ds-simple-next:hover,
.ds-simple-next:focus-visible {
  border-color: var(--color-primary-dark);
  background: var(--color-primary-dark);
  outline: none;
}

.ds-simple-ai-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}

.ds-simple-ai-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.ds-simple-ai-head strong {
  font-size: 13px;
}

.ds-simple-ai-head span {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.ds-simple-ai-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.ds-simple-ai-actions button {
  min-width: 0;
  min-height: 52px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}

.ds-simple-ai-actions button.is-primary {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ds-simple-ai-actions button:hover:not(:disabled),
.ds-simple-ai-actions button:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.ds-simple-ai-actions button:disabled {
  cursor: wait;
  opacity: .62;
}

.ds-simple-ref-btn {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 0;
  border: 0;
  color: var(--color-primary);
  background: transparent;
  font-size: 11px;
  cursor: pointer;
}

.ds-simple-ref-btn:disabled {
  opacity: .62;
  cursor: wait;
}

.ds-simple-upload {
  width: 100%;
  min-height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-simple-utility-actions {
  display: grid;
  grid-template-columns: 1.25fr 1fr 1fr;
  gap: 6px;
}

.ds-simple-upload.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  font-weight: 700;
}

.ds-simple-fengshui-inline {
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}

.ds-simple-upload:hover,
.ds-simple-upload:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-simple-results {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.ds-simple-result-card {
  position: relative;
  min-width: 0;
}

.ds-simple-results .ds-simple-result-open {
  width: 100%;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-bg-secondary);
  text-align: left;
  cursor: pointer;
}

.ds-simple-result-delete {
  position: absolute;
  z-index: 2;
  top: 4px;
  right: 4px;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, .36);
  border-radius: 6px;
  color: #fff;
  background: rgba(17, 24, 39, .72);
  cursor: pointer;
}

.ds-simple-result-delete:hover,
.ds-simple-result-delete:focus-visible {
  background: #b91c1c;
  outline: none;
}

.ds-simple-result-select {
  position: absolute;
  z-index: 2;
  top: 4px;
  left: 4px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, .36);
  border-radius: 6px;
  color: #fff;
  background: rgba(17, 24, 39, .72);
  font-size: 9.5px;
  cursor: pointer;
}
.ds-simple-result-select.is-active {
  border-color: var(--color-primary);
  background: var(--color-primary);
}
.ds-simple-result-select:hover,
.ds-simple-result-select:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.ds-simple-history-row {
  display: flex;
  justify-content: center;
  margin-top: 8px;
}
.ds-simple-history-toggle {
  border: 1px dashed var(--color-border);
  border-radius: 999px;
  padding: 3px 10px;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10.5px;
  cursor: pointer;
}
.ds-simple-history-toggle:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.ds-simple-results .ds-simple-result-open img {
  width: 100%;
  aspect-ratio: 4 / 3;
  display: block;
  object-fit: cover;
  background: var(--color-surface);
}

.ds-simple-results .ds-simple-result-open span {
  display: block;
  padding: 5px 6px;
  overflow: hidden;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-simple-results .ds-simple-result-open em {
  margin-right: 4px;
  padding: 1px 4px;
  border-radius: 4px;
  color: var(--color-text-tertiary);
  background: var(--color-border);
  font-size: 9px;
  font-style: normal;
}
.ds-simple-results .ds-simple-result-model,
.ds-simple-results .ds-simple-result-input {
  display: block;
  margin-top: 2px;
  padding: 0;
  color: var(--color-text-secondary);
  font-size: 9px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ds-simple-results .ds-simple-result-input.is-warning {
  color: #b45309;
  font-weight: 600;
}

.ds-simple-results .ds-simple-result-open.is-history {
  opacity: .72;
}

.ds-gen-btn.is-danger {
  color: #b91c1c;
}
.ds-gen-viewer-head .ds-gen-btn.is-active {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

/* 显式列位：左侧面板（选户型/模型树）缺席时，中间主舞台与右栏不会被自动排布挤错位 */
.ds-workspace > .ds-tree-panel {
  grid-column: 1;
}

.ds-workspace > main {
  grid-column: 2;
}

.ds-workspace > .ds-right-panel {
  grid-column: 3;
}

.ds-workspace.is-tree-collapsed {
  --ds-tree-width: 0px;
}

.ds-workspace.is-inspector-collapsed {
  --ds-right-width: 0px;
}

.ds-workspace.is-tree-collapsed .ds-tree-panel,
.ds-workspace.is-inspector-collapsed .ds-right-panel {
  border-color: transparent;
  opacity: 0;
  pointer-events: none;
}

.ds-col-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 7px;
  margin-left: -3px;
  z-index: 7;
  cursor: col-resize;
  background: transparent;
}

.ds-col-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 3px;
  width: 1px;
  background: var(--color-border);
  transition: background var(--motion-fast, 120ms) ease;
}

.ds-col-resizer:hover::after,
.ds-col-resizer:active::after {
  width: 2px;
  left: 2px;
  background: var(--color-primary);
}

.ds-col-resizer-right {
  margin-left: 0;
  margin-right: -3px;
}

.ds-tree-panel,
.ds-right-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.ds-tree-panel {
  border-right: 1px solid var(--color-border);
  transition: opacity var(--motion-panel) var(--ease-standard);
}

.ds-right-panel {
  border-left: 1px solid var(--color-border);
  transition: opacity var(--motion-panel) var(--ease-standard);
}

.ds-panel-head {
  flex: none;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-panel-head > div:not(.ds-right-tabs) {
  min-width: 0;
}

.ds-panel-head strong,
.ds-panel-head span {
  display: block;
}

.ds-panel-head strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-panel-head span {
  margin-top: 1px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-panel-head > button,
.ds-object-title > button,
.ds-proposal > header > button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.ds-panel-head > button:hover,
.ds-panel-head > button:focus-visible,
.ds-object-title > button:hover,
.ds-object-title > button:focus-visible,
.ds-proposal > header > button:hover,
.ds-proposal > header > button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-border);
  outline: none;
}

.ds-search {
  flex: none;
  min-height: 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: var(--space-2);
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.ds-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: var(--font-size-xs);
}

.ds-tree-scroll,
.ds-inspector {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-width: none;
}

.ds-tree-scroll::-webkit-scrollbar,
.ds-inspector::-webkit-scrollbar {
  display: none;
}

.ds-tree-section {
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 75%, transparent);
}

.ds-tree-section-head {
  width: 100%;
  min-height: 34px;
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding: 0 var(--space-2);
  border: 0;
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-tree-section-head:hover {
  background: var(--color-surface-hover);
}

.ds-tree-section-head svg {
  transition: transform var(--motion-fast) var(--ease-standard);
}

.ds-tree-section-head svg.open {
  transform: rotate(90deg);
}

.ds-tree-section-head span {
  font-size: var(--font-size-xs);
  font-weight: 550;
}

.ds-tree-section-head small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-tree-items {
  padding: 0 var(--space-1) var(--space-1);
}

.ds-tree-items > button {
  width: 100%;
  min-height: 32px;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-tree-items > button:hover,
.ds-tree-items > button:focus-visible {
  color: var(--color-text);
  background: var(--color-surface-hover);
  outline: none;
}

.ds-tree-items > button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-tree-icon {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--color-surface) 68%, transparent);
}

.ds-tree-items > button > span:nth-child(2) {
  overflow: hidden;
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-tree-items > button small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-panel-foot {
  flex: none;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-2);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 10px;
}

.ds-panel-foot strong {
  color: var(--color-success);
  font-size: 10px;
}

.ds-panel-foot.is-warning strong {
  color: var(--color-warning);
}

.ds-stage-column {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: var(--space-2);
  gap: var(--space-2);
  overflow: hidden;
}

.ds-stage {
  position: relative;
  flex: 1;
  min-height: 280px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.ds-selection-chip {
  position: absolute;
  z-index: 4;
  left: var(--space-3);
  bottom: var(--space-3);
  max-width: min(380px, calc(100% - 72px));
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 86%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(10px);
}

.ds-selection-chip span {
  padding: 2px 5px;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 10px;
}

.ds-selection-chip > span {
  flex: none;
}

.ds-selection-chip strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-selection-chip small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
  white-space: nowrap;
}

.ds-selection-chip-edit {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 0 8px;
  border: 1px solid var(--color-primary-ring);
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 10px;
  cursor: pointer;
}

.ds-mobile-backdrop {
  display: none;
}

.ds-camera-button {
  position: absolute;
  z-index: 5;
  top: var(--space-3);
  right: var(--space-3);
  border-color: rgba(255, 255, 255, 0.46);
  background: color-mix(in srgb, var(--color-surface) 82%, transparent);
  backdrop-filter: blur(10px);
}

.ds-tour-nav {
  position: absolute;
  z-index: 6;
  left: 50%;
  bottom: var(--space-3);
  width: min(680px, calc(100% - 160px));
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1);
  border: 1px solid rgba(255, 255, 255, 0.48);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  box-shadow: var(--shadow-2);
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
}

.ds-tour-floor,
.ds-tour-rooms {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ds-tour-rooms {
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}

.ds-tour-floor button,
.ds-tour-rooms button,
.ds-tour-exit {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-tour-floor button.active,
.ds-tour-rooms button.active {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-tour-exit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-danger);
}

.ds-plan-strip {
  flex: none;
  min-height: 72px;
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 240px) auto;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-plan-copy span,
.ds-plan-copy strong,
.ds-plan-copy small {
  display: block;
}

.ds-plan-copy span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-plan-copy strong {
  margin-top: 2px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-plan-copy small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-plan-preview {
  height: 58px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-plan-preview :deep(svg) {
  width: 100%;
  height: 100%;
  display: block;
}

.ds-statusbar {
  flex: none;
  min-height: 24px;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-2);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-statusbar strong {
  margin-left: auto;
  color: var(--color-warning);
  font-weight: 500;
}

.ds-status-primary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-secondary);
}

.ds-status-primary i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-right-head {
  padding-left: var(--space-2);
}

.ds-right-tabs {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: stretch;
  align-self: stretch;
  gap: 2px;
}

.ds-right-tabs button {
  position: relative;
  flex: 1;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 4px;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.ds-right-tabs button.active {
  color: var(--color-primary);
  border-bottom-color: var(--color-primary);
}

.ds-inspector {
  padding: var(--space-2);
}

.ds-ai-tab {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.ds-ai-tab .ds-embedded-assistant {
  flex: 0 0 auto;
  min-height: 440px;
}

.ds-inspector-card,
.ds-check-card,
.ds-proposal,
.ds-render-card {
  overflow: hidden;
  margin-bottom: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-empty-inspector {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 34px 22px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-card);
  color: var(--color-text-tertiary);
  background: color-mix(in srgb, var(--color-bg) 66%, transparent);
  text-align: center;
}

.ds-empty-inspector > span {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-empty-inspector strong {
  color: var(--color-text);
  font-size: 13px;
}

.ds-empty-inspector p {
  max-width: 230px;
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
}

.ds-object-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-object-title > span {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-object-title > div {
  min-width: 0;
  flex: 1;
}

.ds-object-title strong,
.ds-object-title small {
  display: block;
}

.ds-object-title strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-object-title small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-properties {
  margin: 0;
  padding: var(--space-1) var(--space-2);
}

.ds-furniture-edit {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2) var(--space-2);
}

.ds-furniture-edit label {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-furniture-edit .el-input-number {
  width: 100%;
}

.ds-furniture-actions {
  display: flex;
  gap: var(--space-2);
}

.ds-furniture-actions button {
  flex: 1;
  min-height: 26px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  cursor: pointer;
}

.ds-furniture-actions button:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.ds-material-picker {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) 0;
}

.ds-material-picker > span {
  min-width: 52px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-material-picker button {
  flex: 1;
  min-height: 24px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  cursor: pointer;
}

.ds-material-picker button.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 40%, transparent);
}

.ds-furniture-swap {
  align-items: flex-start;
  flex-wrap: wrap;
}

.ds-swap-chips {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ds-swap-chips button {
  flex: none;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  cursor: pointer;
}

.ds-swap-chips button:hover,
.ds-swap-chips button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-invalid-warning {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 var(--space-2) var(--space-2);
  padding: 6px 8px;
  border: 1px solid #d2543e;
  border-radius: var(--radius-xs);
  color: #b0402c;
  background: color-mix(in srgb, #d2543e 10%, transparent);
  font-size: 10px;
}

.ds-furniture-library {
  margin-top: var(--space-3);
  border-top: 1px solid var(--color-border);
  padding-top: var(--space-2);
}

.ds-furniture-library header {
  padding: 0 var(--space-2) var(--space-2);
}

.ds-furniture-library header span {
  display: block;
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-furniture-library header strong {
  display: block;
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.ds-ai-layout {
  margin-top: 6px;
  min-height: 26px;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-xs);
  color: var(--viz-on-solid);
  background: var(--color-primary);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.ds-ai-layout:hover {
  background: var(--color-primary-dark);
}

.ds-clear-furniture {
  margin-top: var(--space-1);
  min-height: 26px;
  width: 100%;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  cursor: pointer;
}

.ds-clear-furniture:hover {
  color: #b0402c;
  border-color: #b0402c;
}

.ds-sample-switch {
  margin-top: var(--space-1);
  display: flex;
  gap: var(--space-1);
}

.ds-sample-switch button {
  flex: 1;
  min-height: 24px;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  cursor: pointer;
}

.ds-sample-switch button.active {
  color: var(--viz-on-solid);
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.ds-furniture-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-1);
  padding: 0 var(--space-2);
}

.ds-furniture-grid button {
  min-height: 46px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  padding: 4px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
  text-align: left;
  cursor: pointer;
}

.ds-furniture-grid button:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 30%, transparent);
}

.ds-furniture-grid button strong {
  color: var(--color-text);
  font-size: 11px;
}

.ds-furniture-grid button small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-properties > div {
  min-height: 30px;
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 74%, transparent);
}

.ds-properties > div:last-child {
  border-bottom: 0;
}

.ds-properties dt {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-properties dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--color-text);
  font-size: 11px;
  text-align: right;
}

.ds-check-card {
  padding: var(--space-2);
}

.ds-check-card header,
.ds-render-card header,
.ds-proposal header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-check-card header span,
.ds-render-card header span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-check-card header strong,
.ds-render-card header strong {
  color: var(--color-success);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-check-card > div {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin-top: var(--space-2);
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.ds-check-card > div svg {
  flex: none;
  margin-top: 1px;
  color: var(--color-success);
}

.ds-check-card > div.is-warning svg {
  color: var(--color-warning);
}

.ds-check-card.has-error header strong {
  color: var(--color-danger);
}

.ds-check-card > div > span {
  min-width: 0;
  display: block;
}

.ds-check-card > div strong {
  display: block;
  font-weight: 500;
}

.ds-check-card > div small {
  display: block;
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.35;
}

.ds-proposal {
  border-top-color: color-mix(in srgb, var(--color-primary) 44%, var(--color-border));
}

.ds-proposal > header {
  align-items: flex-start;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal > header > div {
  min-width: 0;
}

.ds-proposal header span,
.ds-proposal header strong {
  display: block;
}

.ds-proposal header span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-proposal header strong {
  margin-top: 3px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.4;
}

.ds-proposal-diff {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.ds-proposal-diff > div {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal-diff > div + div {
  border-left: 1px solid var(--color-border);
  background: var(--color-primary-soft);
}

.ds-proposal-diff span,
.ds-proposal-scope > span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-proposal-diff p {
  margin: 4px 0 0;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.55;
}

.ds-proposal-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-proposal-scope code {
  padding: 1px 5px;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-proposal ul {
  margin: 0;
  padding: var(--space-2) var(--space-2) var(--space-2) 28px;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.65;
}

.ds-proposal-checks {
  display: grid;
  gap: 4px;
  padding: var(--space-2);
}

.ds-proposal-checks span {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.4;
}

.ds-proposal-checks span svg {
  flex: none;
  margin-top: 1px;
  color: var(--color-success);
}

.ds-proposal-checks span.warning {
  color: var(--color-warning);
}

.ds-proposal-checks span.warning svg {
  color: var(--color-warning);
}

.ds-proposal-actions {
  display: grid;
  grid-template-columns: 0.8fr 1.2fr;
  gap: var(--space-1);
  padding: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-proposal-actions button,
.ds-reopen-proposal {
  min-height: 34px;
  border-radius: var(--radius-sm);
  font-size: 10px;
  cursor: pointer;
}

.ds-proposal-actions .secondary {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.ds-proposal-actions .primary {
  border: 1px solid var(--color-primary);
  color: var(--el-color-white);
  background: var(--color-primary);
}

.ds-reopen-proposal {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-bottom: var(--space-2);
  border: 1px dashed var(--color-primary-ring);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-render-card {
  padding: var(--space-2);
}

.ds-ai-sample {
  margin: 0 0 var(--space-2);
  padding: 0;
}

.ds-ai-sample img {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ds-ai-sample figcaption {
  margin-top: 4px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-align: center;
}

.ds-render-preview {
  height: 82px;
  display: flex;
  align-items: flex-end;
  gap: 4px;
  margin: var(--space-2) 0;
  padding: var(--space-2);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 9%, transparent), transparent 52%),
    linear-gradient(180deg, #dce8e4, #aab8ad);
}

.ds-render-preview span {
  flex: 1;
  border-radius: 2px 2px 0 0;
  background: rgba(255, 255, 255, .4);
}

.ds-render-preview span:nth-child(1) { height: 44%; }
.ds-render-preview span:nth-child(2) { height: 74%; }
.ds-render-preview span:nth-child(3) { height: 58%; }

.ds-render-card p {
  margin: 0 0 var(--space-2);
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.55;
}

.ds-render-card > div:not(.ds-render-preview) {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 5px 0;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-render-card > div strong {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-embedded-assistant {
  flex: 1;
  min-height: 0;
}

.ds-ai-workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: var(--space-2);
  padding: var(--space-2);
  overflow: hidden;
}

.ds-ai-main {
  min-height: 0;
}

.ds-ai-context {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ds-ai-context > header {
  flex: none;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.ds-ai-context header span,
.ds-ai-context header strong,
.ds-ai-context header small {
  display: block;
}

.ds-ai-context header span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-ai-context header strong {
  margin-top: 3px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-ai-context header small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.ds-ai-preview {
  flex: 1;
  min-height: 220px;
  margin: var(--space-2);
  overflow: hidden;
  border-radius: var(--radius-card);
}

.ds-ai-preview :deep(.design-scene),
.ds-ai-facts {
  flex: none;
  display: grid;
  gap: 0;
  padding: 0 var(--space-2) var(--space-2);
}

.ds-ai-facts div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 7px var(--space-1);
  border-top: 1px solid var(--color-border);
  font-size: 10px;
}

.ds-ai-facts span {
  color: var(--color-text-tertiary);
}

.ds-ai-facts strong {
  overflow: hidden;
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-lightbox {
  position: fixed;
  inset: 0;
  /* 顶栏（WebTopBar，56px，含窗口关闭按钮）保持可见可点：灯箱从顶栏下方开始，
     灯箱 × 与系统窗口 × 不再重叠（z-index 还要压过 SideNav 5000） */
  top: 56px;
  z-index: 6000;
  display: flex;
  flex-direction: column;
  padding: var(--space-3);
  background: color-mix(in srgb, var(--color-bg) 90%, transparent);
  backdrop-filter: blur(14px);
}

.ds-lightbox header {
  flex: none;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-2);
}

.ds-lightbox header strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-lightbox header button {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-lightbox.is-mobile-edit {
  top: 0;
  z-index: 9000;
  padding: 0;
  background: var(--color-surface);
  backdrop-filter: none;
}

.ds-lightbox.is-mobile-edit > :deep(.design-plan) {
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
}

.ds-lightbox.is-mobile-edit :deep(.plan-grid) {
  opacity: 0.28;
}

.ds-mobile-edit-done {
  position: absolute;
  z-index: 7;
  top: calc(env(safe-area-inset-top, 0px) + 12px);
  right: calc(env(safe-area-inset-right, 0px) + 12px);
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  border-radius: 8px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  box-shadow: var(--shadow-2);
  backdrop-filter: blur(10px);
  cursor: pointer;
}

.ds-mobile-edit-tools {
  position: absolute;
  z-index: 7;
  left: 50%;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 14px);
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 7px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  box-shadow: var(--shadow-3);
  backdrop-filter: blur(12px);
  transform: translateX(-50%);
}

.ds-mobile-nudge {
  display: grid;
  grid-template-columns: repeat(3, 36px);
  grid-template-rows: repeat(2, 36px);
  gap: 3px;
}

.ds-mobile-nudge button,
.ds-mobile-edit-delete {
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-mobile-nudge button:active,
.ds-mobile-edit-delete:active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  transform: scale(0.96);
}

.ds-mobile-nudge button:first-child {
  grid-column: 2;
  grid-row: 1;
}

.ds-mobile-nudge button:nth-child(2) {
  grid-column: 1;
  grid-row: 2;
}

.ds-mobile-nudge button:nth-child(3) {
  grid-column: 2;
  grid-row: 2;
}

.ds-mobile-nudge button:nth-child(4) {
  grid-column: 3;
  grid-row: 2;
}

.ds-mobile-edit-delete {
  width: 40px;
  height: 40px;
  color: var(--color-danger, #c2413b);
}

/* 手机横屏时画布高度最紧张：工具条改到右侧竖向停放，避免底部浮层遮住整张平面图。 */
@media (orientation: landscape) and (max-height: 600px) {
  .ds-lightbox.is-mobile-edit .ds-mobile-edit-done {
    top: calc(env(safe-area-inset-top, 0px) + 10px);
    right: calc(env(safe-area-inset-right, 0px) + 12px);
    width: 38px;
    height: 38px;
  }

  .ds-lightbox.is-mobile-edit .ds-mobile-edit-tools {
    top: 50%;
    right: calc(env(safe-area-inset-right, 0px) + 12px);
    bottom: auto;
    left: auto;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 6px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--color-surface) 88%, transparent);
    transform: translateY(-50%);
  }

  .ds-lightbox.is-mobile-edit .ds-mobile-nudge {
    grid-template-columns: repeat(3, 38px);
    grid-template-rows: repeat(2, 38px);
    gap: 3px;
  }

  .ds-lightbox.is-mobile-edit .ds-mobile-edit-delete {
    width: 44px;
    height: 38px;
  }
}

.ds-lightbox > :deep(.design-scene),
.ds-lightbox > :deep(.design-plan) {
  flex: 1;
  min-height: 0;
}

.ds-photo-overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.ds-photo-progress {
  position: absolute;
  z-index: 6;
  left: 50%;
  bottom: var(--space-4);
  transform: translateX(-50%);
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 92%, transparent);
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.ds-render-result {
  position: fixed;
  inset: 56px 0 0;
  z-index: 6500;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  background: color-mix(in srgb, var(--color-bg) 96%, transparent);
  backdrop-filter: blur(10px);
}

.ds-render-result header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ds-render-result header span,
.ds-render-result header strong {
  display: block;
}

.ds-render-result header span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-render-result header button {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.ds-render-result > img {
  flex: 1;
  min-height: 0;
  width: 100%;
  object-fit: contain;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.ds-render-result footer {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-render-result-tabs {
  display: flex;
  gap: var(--space-1);
}

.ds-render-result-tabs button,
.ds-render-result-download {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.ds-render-result-tabs button.active {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

/* 灯箱内图纸自带 head（F1·PLAN/缩放行）与灯箱标题重复：收掉，缩放走滚轮/键盘（+/-/0） */
.ds-lightbox > :deep(.design-plan) .plan-head {
  display: none;
}

.ds-overview {
  display: grid;
  gap: var(--space-3);
}

.ds-overview-feature > span,
.ds-project-head > span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-project-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ds-project-head small {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-project-list {
  display: grid;
  gap: var(--space-1);
  margin-top: var(--space-2);
}

.ds-project-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.ds-project-item.is-active {
  border-color: var(--color-primary);
}

.ds-project-item:hover {
  background: color-mix(in srgb, var(--color-primary-soft, transparent) 32%, transparent);
}

.ds-project-item .ds-overview-thumb {
  width: 36px;
  min-width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
}

.ds-project-meta {
  flex: 1;
  min-width: 0;
}

.ds-project-meta strong,
.ds-project-meta small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-project-meta small {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-project-item em {
  color: var(--color-primary);
  font-size: 10px;
  font-style: normal;
}

.ds-new-project {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.ds-overview-project {
  min-height: 92px;
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.ds-overview-thumb {
  height: 72px;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 4px;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 8%, transparent), transparent),
    var(--color-surface);
}

.ds-overview-thumb span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-overview-project > div:nth-child(2) {
  min-width: 0;
}

.ds-overview-project strong,
.ds-overview-project p,
.ds-overview-project span {
  display: block;
}

.ds-overview-project strong {
  color: var(--color-text);
  font-size: var(--font-size-md);
}

.ds-overview-project p {
  margin: 4px 0;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.ds-overview-project span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-overview-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.ds-overview-grid > section {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
}

.ds-overview-grid > section > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-overview-grid header span {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.ds-overview-grid header small {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-overview-grid section > button {
  width: 100%;
  min-height: 60px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 0;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-primary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-overview-grid section > button:last-child {
  border-bottom: 0;
}

.ds-overview-grid section > button:hover,
.ds-overview-grid section > button:focus-visible {
  background: var(--color-surface-hover);
  outline: none;
}

.ds-overview-grid button span {
  min-width: 0;
}

.ds-overview-grid button strong,
.ds-overview-grid button small {
  display: block;
}

.ds-overview-grid button strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-overview-grid button small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-overview-empty {
  padding: var(--space-4);
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-align: center;
}

.ds-render-row {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-render-row:last-child {
  border-bottom: 0;
}

.ds-render-row.is-clickable {
  width: 100%;
  border: 0;
  text-align: left;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.ds-render-row.is-clickable:hover {
  background: color-mix(in srgb, var(--color-primary-soft, transparent) 40%, transparent);
}

.ds-render-actions a {
  margin-left: var(--space-2);
  color: var(--color-primary);
  text-decoration: none;
}

.ds-render-dialog {
  display: grid;
  gap: var(--space-3);
}

.ds-ai-render-style {
  display: flex;
  gap: var(--space-2);
}

.ds-ai-render-style button {
  flex: 1;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.ds-ai-render-style button.active {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.ds-ai-render-meta {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-render-field {
  display: grid;
  gap: var(--space-1);
}

.ds-render-field > span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-render-note {
  margin: 0;
  padding: var(--space-2);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.6;
}

.ds-render-preview {
  width: 100%;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.ds-render-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-success);
}

.ds-render-dot.is-muted {
  background: var(--color-text-tertiary);
}

.ds-render-row div {
  min-width: 0;
}

.ds-render-row strong,
.ds-render-row small {
  display: block;
}

.ds-render-row strong {
  color: var(--color-text);
  font-size: 10px;
}

.ds-render-row small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-render-row em {
  color: var(--color-text-secondary);
  font-style: normal;
  font-size: 10px;
}

.ds-overview-boundary {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid color-mix(in srgb, var(--color-warning) 28%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-warning);
  background: var(--color-warning-soft);
  font-size: 10px;
  line-height: 1.55;
}

.ds-overview-boundary svg {
  flex: none;
  margin-top: 1px;
}

.ds-toast {
  position: absolute;
  z-index: var(--z-message);
  left: 50%;
  bottom: var(--space-5);
  max-width: min(560px, calc(100% - var(--space-6)));
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  font-size: var(--font-size-xs);
  text-align: center;
  transform: translateX(-50%);
  cursor: pointer;
}

.ds-appbar-center {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ds-stage-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
}

.ds-stage-tabs button {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: var(--font-size-xs);
  white-space: nowrap;
  cursor: pointer;
}

.ds-stage-tabs button:hover:not(:disabled) {
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-surface) 62%, transparent);
}

.ds-stage-tabs button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--color-text) 12%, transparent);
  font-weight: 700;
}

.ds-stage-tabs button:disabled {
  cursor: default;
  opacity: 0.42;
}

.ds-simple-switch {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-bg-secondary);
}

.ds-simple-switch button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 15px;
  border: 0;
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.ds-simple-switch button:hover {
  color: var(--color-text);
}

.ds-simple-switch button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 1px 5px color-mix(in srgb, var(--color-text) 12%, transparent);
}

.ds-mobile-ai-top {
  flex: none;
  min-width: 58px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-left: auto;
  padding: 0 12px;
  border: 1px solid var(--color-primary);
  border-radius: 8px;
  color: #fff;
  background: var(--color-primary);
  box-shadow: 0 3px 10px color-mix(in srgb, var(--color-primary) 28%, transparent);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.ds-mobile-ai-top.active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: none;
}

.ds-delivery-center {
  flex: 1;
  min-height: 0;
  padding: 24px;
  overflow: auto;
  background: var(--surface-canvas);
}

.ds-delivery-head,
.ds-delivery-grid,
.ds-delivery-center > footer {
  max-width: 1120px;
  margin-right: auto;
  margin-left: auto;
}

.ds-delivery-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 18px;
}

.ds-delivery-head span {
  color: var(--color-text-tertiary);
  font: 10px/1.2 var(--font-mono);
  letter-spacing: 0.08em;
}

.ds-delivery-head h1 {
  margin: 5px 0 0;
  font-size: 21px;
}

.ds-delivery-head p {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.ds-delivery-head > button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 11px;
  cursor: pointer;
}

.ds-delivery-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.ds-delivery-grid > section {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}

.ds-delivery-grid > section > header {
  min-height: 58px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-primary);
}

.ds-delivery-grid > section > header strong,
.ds-delivery-grid > section > header small {
  display: block;
}

.ds-delivery-grid > section > header strong {
  color: var(--color-text);
  font-size: 12px;
}

.ds-delivery-grid > section > header small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-delivery-grid > section > button {
  width: 100%;
  min-height: 54px;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  padding: 8px 14px;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.ds-delivery-grid > section > button:last-child {
  border-bottom: 0;
}

.ds-delivery-grid > section > button:hover:not(:disabled) {
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-delivery-grid > section > button:disabled {
  cursor: default;
  opacity: 0.42;
}

.ds-delivery-grid > section > button strong,
.ds-delivery-grid > section > button small {
  display: block;
}

.ds-delivery-grid > section > button strong {
  color: inherit;
  font-size: 11px;
}

.ds-delivery-grid > section > button small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-delivery-center > footer {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 14px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.ds-delivery-center > footer svg {
  flex: none;
  color: var(--color-warning);
}

@media (max-width: 1240px) {
  .ds-workspace {
    --ds-tree-width: 218px;
    --ds-right-width: 320px;
  }

  .ds-right-tabs button {
    gap: 0;
    padding: 0 2px;
  }

  .ds-right-tabs button svg {
    display: none;
  }

  .ds-appbar {
    grid-template-columns: minmax(200px, 0.8fr) auto minmax(190px, 0.8fr);
  }

  .ds-save-state {
    display: none;
  }
}

@media (max-width: 1020px) {
  .ds-appbar {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .ds-appbar-center {
    grid-column: 1 / -1;
    grid-row: 2;
    justify-content: flex-start;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-appbar-center::-webkit-scrollbar {
    display: none;
  }

  .ds-workspace {
    --ds-tree-width: 210px;
    grid-template-columns: var(--ds-tree-width) minmax(0, 1fr);
  }

  .ds-right-panel {
    position: absolute;
    z-index: 20;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(360px, 88vw);
    border-left: 1px solid var(--color-border);
    box-shadow: var(--shadow-3);
    transform: translateX(101%);
    opacity: 1;
    pointer-events: auto;
    transition: transform var(--motion-panel) var(--ease-standard);
  }

  .ds-right-panel.is-mobile-open {
    transform: translateX(0);
  }

  .ds-right-head > button {
    display: grid;
  }

  .ds-ai-workspace {
    grid-template-columns: minmax(0, 1fr) 300px;
  }
}

@media (max-width: 820px) {
  .ds-page {
    height: 100dvh;
    overflow: hidden;
  }

  .ds-appbar {
    position: sticky;
    z-index: 15;
    top: 0;
    grid-template-columns: minmax(0, 1fr) auto;
    padding: var(--space-1);
  }

  .ds-project-copy span,
  .ds-revision,
  .ds-icon-button {
    display: none;
  }

  .ds-app-actions {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    max-width: 66vw;
    gap: 6px;
  }

  .ds-app-actions::-webkit-scrollbar {
    display: none;
  }

  .ds-app-actions .ds-pro-toggle,
  .ds-app-actions .ds-export-button {
    flex: none;
    height: 30px;
    padding: 0 8px;
    font-size: 12px;
    white-space: nowrap;
  }

  .ds-project-copy strong {
    max-width: 42vw;
  }

  .ds-commandbar {
    position: sticky;
    z-index: 14;
    top: 84px;
    min-height: auto;
    flex-wrap: wrap;
    padding: var(--space-1);
  }

  .ds-commandbar.is-compact-mobile-2d {
    min-height: 46px;
    flex-wrap: nowrap;
    padding: 4px;
  }

  .ds-commandbar.is-compact-mobile-2d > :not(.ds-mobile-planbar) {
    display: none;
  }

  .ds-mobile-planbar {
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ds-mobile-planbar > :deep(.el-dropdown) {
    flex: none;
  }

  .ds-mobile-planbar .ds-mobile-lineart-cta {
    flex: 1 1 auto;
  }

  .ds-toolgroup {
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-toolgroup::-webkit-scrollbar {
    display: none;
  }

  .ds-toolgroup button {
    flex: none;
    min-height: 34px;
  }

  .ds-toolgroup .ds-image-to-line-inline {
    display: none;
  }

  .ds-image-to-line-mobile {
    min-height: 32px;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }

  .ds-viewcontrols {
    width: 100%;
    margin-left: 0;
    justify-content: space-between;
  }

  .ds-dimension-switch {
    flex: none;
  }

  .ds-dimension-switch button {
    min-height: 32px;
  }

  .ds-segment {
    min-width: 0;
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-segment::-webkit-scrollbar {
    display: none;
  }

  .ds-segment button {
    flex: 1;
    min-height: 32px;
  }

  .ds-quality {
    flex: none;
  }

  .ds-quality button {
    min-height: 32px;
  }

  .ds-workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .ds-tree-panel {
    position: absolute;
    z-index: 19;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(280px, 86vw);
    border-right: 1px solid var(--color-border);
    box-shadow: var(--shadow-3);
    transform: translateX(-101%);
    transition: transform var(--motion-panel) var(--ease-standard);
  }

  .ds-tree-panel.is-mobile-open {
    transform: translateX(0);
  }

  .ds-right-panel {
    top: auto;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 20;
    width: 100%;
    max-height: min(82dvh, 720px);
    height: auto;
    border-top: 1px solid var(--color-border);
    border-left: 0;
    border-radius: 14px 14px 0 0;
    transform: translateY(102%);
  }

  .ds-right-panel::before {
    content: '';
    position: absolute;
    z-index: 2;
    top: 6px;
    left: 50%;
    width: 38px;
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--color-text-tertiary) 50%, transparent);
    transform: translateX(-50%);
  }

  .ds-right-panel.is-mobile-open {
    transform: translateY(0);
  }

  .ds-right-head {
    padding-top: 15px;
  }

  .ds-mobile-backdrop {
    position: absolute;
    z-index: 18;
    inset: 0;
    display: block;
    border: 0;
    background: rgb(0 0 0 / 42%);
  }

  .ds-stage-column {
    width: 100%;
    min-height: 0;
    padding: var(--space-2);
  }

  .ds-stage {
    min-height: 0;
  }

  .ds-selection-chip {
    max-width: calc(100% - 56px);
    padding: 5px 6px;
  }

  .ds-selection-chip small {
    display: none;
  }

  .ds-selection-chip-edit {
    min-height: 36px;
    padding: 0 10px;
  }

  .ds-plan-strip {
    grid-template-columns: minmax(0, 1fr) 120px;
  }

  .ds-plan-strip > .el-button {
    grid-column: 1 / -1;
    width: 100%;
  }

  .ds-statusbar {
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
  }

  .ds-statusbar strong {
    margin-left: 0;
  }

  .ds-tour-nav {
    width: calc(100% - var(--space-4));
    flex-wrap: wrap;
  }

  .ds-tour-rooms {
    order: 3;
    flex-basis: 100%;
  }

  .ds-ai-workspace {
    display: flex;
    flex-direction: column;
    overflow: visible;
  }

  .ds-ai-main {
    min-height: 64vh;
  }

  .ds-ai-context {
    min-height: 360px;
  }

  .ds-overview-project {
    grid-template-columns: 82px minmax(0, 1fr);
  }

  .ds-overview-project > .el-button {
    grid-column: 1 / -1;
  }

  .ds-overview-grid {
    grid-template-columns: 1fr;
  }

  .ds-delivery-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 430px) {
  .ds-appbar {
    min-height: 48px;
  }

  .ds-project-pick {
    display: none;
  }

  .ds-commandbar {
    top: 80px;
  }

  .ds-quality button {
    padding: 0 6px;
  }

  .ds-stage {
    min-height: 0;
  }

  .ds-plan-preview {
    display: none;
  }

  .ds-plan-strip {
    grid-template-columns: 1fr;
  }

  .ds-proposal-diff {
    grid-template-columns: 1fr;
  }

  .ds-proposal-diff > div + div {
    border-left: 0;
  }
}

@media (max-width: 360px) {
  .ds-mobile-lineart-wide {
    display: none;
  }

  .ds-mobile-lineart-compact {
    display: inline;
  }
}

@media (min-width: 821px) {
  .ds-commandbar.is-simple {
    display: none;
  }
}

@media (max-width: 820px) {
  .ds-workspace.is-simple {
    display: flex;
  }

  .ds-workspace.is-simple .ds-tree-panel {
    position: absolute;
    z-index: 19;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(280px, 86vw);
    border-right: 1px solid var(--color-border);
    box-shadow: var(--shadow-3);
    transform: translateX(-101%);
  }

  .ds-workspace.is-simple .ds-tree-panel.is-mobile-open {
    transform: translateX(0);
  }

  .ds-workspace.is-simple .ds-right-panel {
    position: absolute;
    top: auto;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 20;
    width: 100%;
    max-height: min(82dvh, 720px);
    height: auto;
    border-top: 1px solid var(--color-border);
    border-left: 0;
    border-radius: 14px 14px 0 0;
    box-shadow: var(--shadow-3);
    transform: translateY(102%);
  }

  .ds-workspace.is-simple .ds-right-panel.is-mobile-open {
    transform: translateY(0);
  }
}
</style>
