<template>
  <section class="design-plan" :aria-label="`${title}视图`">
    <header class="plan-head">
      <div>
        <span>{{ floorLevel(floor) }}F · PLAN</span>
        <strong>{{ title }}</strong>
        <small>{{ rooms.length }} 个空间 · 1:100 · 单位 mm</small>
      </div>
      <div v-if="!simple" class="plan-outline" aria-label="轮廓尺寸自适应">
        <label>
          <span>面宽</span>
          <input
            v-model.number="outlineWidthMm"
            type="number"
            min="1800"
            max="24000"
            step="100"
            :disabled="isBlank"
          />
        </label>
        <label>
          <span>进深</span>
          <input
            v-model.number="outlineDepthMm"
            type="number"
            min="1800"
            max="24000"
            step="100"
            :disabled="isBlank"
          />
        </label>
        <button type="button" :disabled="isBlank" @click="applyOutlineStretch">
          <Ruler :size="13" />
          拉伸
        </button>
      </div>
      <span
        v-if="selectedWallIds.length > 1"
        class="plan-multi-count"
        title="拖动任意一段可整组移动，Delete 批量删除"
      >已选 {{ selectedWallIds.length }} 段墙体</span>
      <span v-if="editMode" class="plan-edit-hint">空白框选墙体 / 拖物体 · 空格拖动平移</span>
      <button
        v-if="editMode"
        type="button"
        class="plan-edit-done"
        title="退出编辑模式（Esc）"
        @click="emit('exit-edit')"
      >
        <Check :size="13" />完成
      </button>
      <div class="plan-zoom" role="group" aria-label="平面图缩放">
        <button type="button" title="缩小平面图" aria-label="缩小平面图" @click="zoomBy(-0.25)">
          <ZoomOut :size="15" />
        </button>
        <output aria-live="polite">{{ zoomPercent }}%</output>
        <button type="button" title="放大平面图" aria-label="放大平面图" @click="zoomBy(0.25)">
          <ZoomIn :size="15" />
        </button>
        <button type="button" title="适合窗口" aria-label="适合窗口" @click="resetView">
          <Maximize2 :size="14" />
        </button>
      </div>
      <div v-if="!simple" class="plan-drawmode" role="group" aria-label="线稿模式">
        <button
          v-for="mode in DRAW_MODES"
          :key="mode.key"
          type="button"
          :class="{ active: drawMode === mode.key }"
          @click="setDrawMode(mode.key)"
        >{{ mode.label }}</button>
        <select
          v-if="drawMode === 'elevation'"
          v-model="elevationFace"
          class="plan-face-select"
          aria-label="立面朝向"
        >
          <option v-for="face in ELEVATION_FACES" :key="face" :value="face">{{ FACE_LABELS[face] }}立面</option>
        </select>
      </div>
    </header>

    <div
      ref="viewportRef"
      class="plan-viewport"
      tabindex="0"
      :class="{
        'is-zoomed': zoom > 1,
        'is-dragging': dragging,
        'is-marquee': !!marquee,
        'is-browse-mode': !editMode,
        'is-edit-mode': editMode,
        'is-space-pan': spacePressed,
      }"
      @wheel.prevent="onWheel"
      @pointerdown.capture="onGesturePointerDown"
      @pointermove.capture="onGesturePointerMove"
      @pointerup.capture="onGesturePointerUp"
      @pointercancel.capture="onGesturePointerCancel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @keydown="onKeyDown"
    >
      <div class="plan-grid" aria-hidden="true" />
      <div class="plan-transform" :style="transformStyle">
        <svg
          v-if="drawMode === 'plan'"
          ref="sheetRef"
          class="plan-sheet"
          :class="{ 'is-editing': tool !== 'select', 'has-underlay': !!underlayUrl }"
          :viewBox="viewBox"
          role="img"
          :aria-labelledby="`plan-title-${floor}`"
          @click="onPlanClick"
          @dblclick.stop.prevent="onPlanDblClick"
          @mousemove="onPlanMove"
          @contextmenu.prevent="cancelDrawing"
        >
          <title :id="`plan-title-${floor}`">{{ title }}</title>
          <rect ref="paperRef" class="plan-paper" :x="view.minX" :y="view.minY" :width="view.width" :height="view.height" />
          <image
            v-if="underlayUrl"
            class="plan-underlay"
            :href="underlayUrl"
            :x="view.minX + view.width * 0.04"
            :y="view.minY + view.height * 0.04"
            :width="view.width * 0.92"
            :height="view.height * 0.92"
            preserveAspectRatio="xMidYMid meet"
            opacity="0.54"
          />

          <!-- 房间（可点选） -->
          <g
            v-for="room in rooms"
            :key="room.id"
            class="plan-room"
            :data-room-id="room.roomId"
            :class="{ 'is-selected': room.roomId === selectedRoomId }"
            role="button"
            tabindex="0"
            :aria-label="`${room.name}，${roomAreaLabel(room)}`"
            @click="chooseRoom(room.roomId)"
            @keydown.enter.prevent="chooseRoom(room.roomId)"
            @keydown.space.prevent="chooseRoom(room.roomId)"
          >
            <polygon class="plan-room-bg" :points="screenPoints(room.polygon)" :fill="roomFill(room)" />
            <text
              class="plan-room-name"
              :class="{ 'is-editable': tool === 'select' }"
              :data-room-id="room.roomId"
              :x="roomCenter(room)[0]"
              :y="screenY(roomCenter(room)[1] + 140)"
              text-anchor="middle"
              dominant-baseline="central"
              @click.stop="pickRoom(room)"
            >
              {{ room.name }}
            </text>
            <text
              class="plan-room-area"
              :x="roomCenter(room)[0]"
              :y="screenY(roomCenter(room)[1] - 280)"
              text-anchor="middle"
              dominant-baseline="central"
            >
              {{ roomAreaLabel(room) }}
            </text>
          </g>

          <!-- 固定家具与设备（柜 / 冰箱 / 床 / 桌 / 洁具）· 来自家具 store，穿墙红色告警 -->
          <!-- 名称标签默认隐藏（悬停/选中才显示）：不再盖住图纸细节 -->
          <g class="plan-furniture" aria-hidden="true">
            <template v-for="item in furniture" :key="item.id">
              <g
                class="plan-furn-item"
                :class="{ 'is-selected': selected?.kind === 'furniture' && selected?.id === item.id }"
                :transform="furnitureTransform(item)"
              >
                <rect
                  v-if="item.shape === 'rect'"
                  :class="[
                    `is-kind-${item.kind}`,
                    { 'is-invalid': item.invalid },
                  ]"
                  :data-furn-id="item.id"
                  :data-furn-kind="item.kind"
                  :x="-item.w / 2"
                  :y="-item.h / 2"
                  :width="item.w"
                  :height="item.h"
                  @pointerdown="startFurnitureDrag($event, item.id)"
                  @pointermove="moveFurnitureDrag"
                  @pointerup="endFurnitureDrag"
                  @pointercancel="endFurnitureDrag"
                  @click.stop="selectFurniture(item.id)"
                />
                <circle
                  v-else
                  :class="[
                    `is-kind-${item.kind}`,
                    { 'is-invalid': item.invalid },
                  ]"
                  :data-furn-id="item.id"
                  :data-furn-kind="item.kind"
                  cx="0"
                  cy="0"
                  :r="item.w / 2"
                  @pointerdown="startFurnitureDrag($event, item.id)"
                  @pointermove="moveFurnitureDrag"
                  @pointerup="endFurnitureDrag"
                  @pointercancel="endFurnitureDrag"
                  @click.stop="selectFurniture(item.id)"
                />
                <g v-if="item.kind === 'bed' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <rect class="plan-furn-soft" :x="furnX(item, 0.12)" :y="furnY(item, 0.94)" :width="item.w * 0.34" :height="item.h * 0.14" rx="30" />
                  <rect class="plan-furn-soft" :x="furnX(item, 0.54)" :y="furnY(item, 0.94)" :width="item.w * 0.34" :height="item.h * 0.14" rx="30" />
                  <line class="plan-furn-detail" :x1="furnX(item, 0.08)" :y1="furnY(item, 0.74)" :x2="furnX(item, 0.92)" :y2="furnY(item, 0.74)" />
                </g>
                <g v-else-if="item.kind === 'seating' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <rect class="plan-furn-detail" :x="furnX(item, 0.1)" :y="furnY(item, 0.78)" :width="item.w * 0.8" :height="item.h * 0.56" rx="24" />
                  <line class="plan-furn-detail" :x1="furnX(item, 0.37)" :y1="furnY(item, 0.78)" :x2="furnX(item, 0.37)" :y2="furnY(item, 0.22)" />
                  <line class="plan-furn-detail" :x1="furnX(item, 0.64)" :y1="furnY(item, 0.78)" :x2="furnX(item, 0.64)" :y2="furnY(item, 0.22)" />
                </g>
                <g v-else-if="item.kind === 'table' && item.shape === 'circle'" class="plan-furn-detail-group">
                  <circle class="plan-furn-detail" cx="0" cy="0" :r="item.w * 0.34" />
                  <line class="plan-furn-detail" :x1="-item.w * 0.34" y1="0" :x2="item.w * 0.34" y2="0" />
                  <line class="plan-furn-detail" x1="0" :y1="-item.w * 0.34" x2="0" :y2="item.w * 0.34" />
                </g>
                <g v-else-if="item.kind === 'table' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <rect class="plan-furn-detail" :x="furnX(item, 0.12)" :y="furnY(item, 0.88)" :width="item.w * 0.76" :height="item.h * 0.76" />
                </g>
                <g v-else-if="item.kind === 'cabinet' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <line class="plan-furn-detail" :x1="furnX(item, 0.18)" :y1="furnY(item, 0.82)" :x2="furnX(item, 0.82)" :y2="furnY(item, 0.18)" />
                  <line class="plan-furn-detail" :x1="furnX(item, 0.5)" :y1="furnY(item, 0.9)" :x2="furnX(item, 0.5)" :y2="furnY(item, 0.1)" />
                </g>
                <g v-else-if="item.kind === 'tv' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <rect class="plan-furn-soft" :x="furnX(item, 0.22)" :y="furnY(item, 0.82)" :width="item.w * 0.56" :height="item.h * 0.64" rx="18" />
                </g>
                <g v-else-if="item.kind === 'appliance' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <circle class="plan-furn-detail" cx="0" cy="0" :r="Math.min(item.w, item.h) * 0.24" />
                </g>
                <g v-else-if="item.kind === 'sanitary' && item.shape === 'rect'" class="plan-furn-detail-group">
                  <rect class="plan-furn-detail" :x="furnX(item, 0.15)" :y="furnY(item, 0.84)" :width="item.w * 0.7" :height="item.h * 0.68" rx="60" />
                </g>
                <text
                  class="plan-furniture-name"
                  x="0"
                  :y="-Math.max(item.w, item.h) / 2 - 90"
                  text-anchor="middle"
                >
                  {{ item.name }}
                </text>
              </g>
            </template>
          </g>

          <!-- 墙体：双线画法（外墙 240 / 内墙 120），皮线按洞口断开 -->
          <g class="plan-walls" aria-hidden="true">
            <line
              v-for="(face, index) in wallFaceLines"
              :key="`face-${index}`"
              :x1="face.x1" :y1="face.y1" :x2="face.x2" :y2="face.y2"
            />
          </g>
          <!-- 墙选中热区（透明加宽，点击选中 / Delete 删除） -->
          <g class="plan-hits" aria-hidden="true">
            <line
              v-for="wall in walls"
              :key="`wall-hit-${wall.id}`"
              class="plan-hit plan-hit-wall"
              :data-wall-id="wall.id"
              :x1="wall.x1" :y1="screenY(wall.y1)" :x2="wall.x2" :y2="screenY(wall.y2)"
              @pointerdown="startWallDrag($event, wall.id)"
              @click.stop
            />
          </g>
          <g class="plan-jambs" aria-hidden="true">
            <line
              v-for="(jamb, index) in jambLines"
              :key="`jamb-${index}`"
              :x1="jamb.x1" :y1="jamb.y1" :x2="jamb.x2" :y2="jamb.y2"
            />
          </g>

          <!-- 门窗：窗三线符号 / 门扇与开启弧线 -->
          <g class="plan-windows" aria-hidden="true">
            <line
              v-for="(line, index) in windowLines2D"
              :key="`win-${index}`"
              :x1="line.x1" :y1="line.y1" :x2="line.x2" :y2="line.y2"
            />
          </g>
          <g class="plan-doors" aria-hidden="true">
            <line
              v-for="(leaf, index) in doorLeaves"
              :key="`leaf-${index}`"
              :x1="leaf.x1" :y1="leaf.y1" :x2="leaf.x2" :y2="leaf.y2"
            />
            <path v-for="(arc, index) in doorArcs" :key="`arc-${index}`" :d="arc" />
          </g>
          <!-- 门窗选中热区 -->
          <g class="plan-hits" aria-hidden="true">
            <line
              v-for="hit in openingHits"
              :key="`opening-hit-${hit.id}`"
              class="plan-hit plan-hit-opening"
              :data-opening-id="hit.id"
              :x1="hit.x1" :y1="hit.y1" :x2="hit.x2" :y2="hit.y2"
              @pointerdown="startOpeningDrag($event, hit.id)"
              @click.stop="selectOpening(hit.id)"
            />
          </g>

          <!-- 门窗编号（M/C） -->
          <g class="plan-opening-codes" aria-hidden="true">
            <text
              v-for="(item, index) in openingCodes"
              :key="`code-${index}`"
              :x="item.x"
              :y="item.ys"
              text-anchor="middle"
            >
              {{ item.code }}
            </text>
          </g>

          <!-- 楼梯（F1↔F2 真实可走） -->
          <g v-if="!isBlank && hasDefaults" class="plan-stair" aria-hidden="true">
            <rect
              :x="stair.x1"
              :y="screenY(stair.y2)"
              :width="stair.x2 - stair.x1"
              :height="stair.y2 - stair.y1"
            />
            <line
              v-for="index in stair.steps - 1"
              :key="`tread-${index}`"
              :x1="stair.x1"
              :y1="screenY(stair.y1 + ((stair.y2 - stair.y1) * index) / stair.steps)"
              :x2="stair.x2"
              :y2="screenY(stair.y1 + ((stair.y2 - stair.y1) * index) / stair.steps)"
            />
            <path :d="stairArrowPath" />
            <text
              class="plan-stair-label"
              :x="(stair.x1 + stair.x2) / 2"
              :y="screenY((stair.y1 + stair.y2) / 2) + 100"
              text-anchor="middle"
            >
              上
            </text>
          </g>

          <!-- 轴网：轴线 + 轴号圈 -->
          <g v-if="showAxis" class="plan-axis" aria-hidden="true">
            <line
              v-for="(line, index) in axisLineList"
              :key="`axis-${index}`"
              :x1="line.x1" :y1="screenY(line.y1)" :x2="line.x2" :y2="screenY(line.y2)"
            />
            <circle
              v-for="bubble in bubbles"
              :key="`bubble-${bubble.key}`"
              :cx="bubble.cx"
              :cy="screenY(bubble.cy)"
              r="400"
              class="plan-axis-bubble"
            />
            <text
              v-for="bubble in bubbles"
              :key="`bubble-text-${bubble.key}`"
              class="plan-axis-key"
              :x="bubble.cx"
              :y="screenY(bubble.cy) + 130"
              text-anchor="middle"
            >
              {{ bubble.key }}
            </text>
          </g>

          <!-- 尺寸标注链：洞口 / 轴线 / 总尺寸（几何推导） -->
          <g v-if="showDim && !isBlank && hasDefaults" class="plan-dimensions" aria-hidden="true">
            <template v-for="chain in hChains" :key="`h-${chain.at}`">
              <line :x1="chain.x0" :y1="chain.ys" :x2="chain.x1" :y2="chain.ys" />
              <line
                v-for="point in chain.points"
                :key="`tick-h-${chain.at}-${point}`"
                :x1="point - 80" :y1="chain.ys - 80" :x2="point + 80" :y2="chain.ys + 80"
              />
              <text
                v-for="(label, index) in chain.labels"
                :key="`dim-h-${chain.at}-${index}`"
                :x="(chain.points[index] + chain.points[index + 1]) / 2"
                :y="chain.ys + 340"
                text-anchor="middle"
              >
                {{ label }}
              </text>
            </template>
            <template v-for="chain in vChains" :key="`v-${chain.at}`">
              <line :x1="chain.at" :y1="chain.y0s" :x2="chain.at" :y2="chain.y1s" />
              <line
                v-for="point in chain.pointsScreen"
                :key="`tick-v-${chain.at}-${point}`"
                :x1="chain.at - 80" :y1="point - 80" :x2="chain.at + 80" :y2="point + 80"
              />
              <text
                v-for="(label, index) in chain.labels"
                :key="`dim-v-${chain.at}-${index}`"
                :x="chain.at - 140"
                :y="(chain.pointsScreen[index] + chain.pointsScreen[index + 1]) / 2"
                text-anchor="middle"
                :transform="`rotate(-90 ${chain.at - 140} ${(chain.pointsScreen[index] + chain.pointsScreen[index + 1]) / 2})`"
              >
                {{ label }}
              </text>
            </template>
          </g>

          <!-- 门窗表 -->
          <g v-if="!isBlank && hasDefaults" class="plan-schedule" aria-hidden="true">
            <rect
              :x="scheduleRect.x"
              :y="screenY(scheduleRect.y + scheduleRect.h)"
              :width="scheduleRect.w"
              :height="scheduleRect.h"
            />
            <line
              :x1="scheduleRect.x"
              :y1="screenY(scheduleRect.y + scheduleRect.h - 180)"
              :x2="scheduleRect.x + scheduleRect.w"
              :y2="screenY(scheduleRect.y + scheduleRect.h - 180)"
            />
            <text class="plan-schedule-title" :x="scheduleRect.x + 120" :y="screenY(scheduleRect.y + scheduleRect.h) + 240">
              门窗表 · {{ title }} · 单位 mm
            </text>
            <template v-for="(row, index) in scheduleRows" :key="row.code">
              <text
                class="plan-schedule-cell"
                :x="scheduleRect.x + 160"
                :y="screenY(scheduleRect.y + scheduleRect.h - 180) + 300 + index * 120"
              >
                {{ row.code }}
              </text>
              <text
                class="plan-schedule-cell"
                :x="scheduleRect.x + 900"
                :y="screenY(scheduleRect.y + scheduleRect.h - 180) + 300 + index * 120"
              >
                {{ row.name }}
              </text>
              <text
                class="plan-schedule-cell"
                :x="scheduleRect.x + 2100"
                :y="screenY(scheduleRect.y + scheduleRect.h - 180) + 300 + index * 120"
              >
                宽 {{ row.width }}
              </text>
              <text
                class="plan-schedule-cell"
                :x="scheduleRect.x + 3500"
                :y="screenY(scheduleRect.y + scheduleRect.h - 180) + 300 + index * 120"
              >
                标高 {{ row.bottom }}~{{ row.top }}
              </text>
              <text
                class="plan-schedule-cell"
                :x="scheduleRect.x + 5400"
                :y="screenY(scheduleRect.y + scheduleRect.h - 180) + 300 + index * 120"
              >
                {{ row.count }} 樘
              </text>
            </template>
          </g>

          <!-- 画墙预览 -->
          <g v-if="drawing" class="plan-draw-preview" aria-hidden="true">
            <circle :cx="drawing.x" :cy="screenY(drawing.y)" r="140" />
            <line v-if="previewEnd" :x1="drawing.x" :y1="screenY(drawing.y)" :x2="previewEnd.x" :y2="screenY(previewEnd.y)" />
            <circle v-if="previewEnd" :cx="previewEnd.x" :cy="screenY(previewEnd.y)" r="140" />
          </g>

          <!-- 选中高亮 -->
          <rect
            v-if="marqueeRect"
            class="plan-marquee"
            data-testid="plan-marquee"
            :x="marqueeRect.x"
            :y="marqueeRect.y"
            :width="marqueeRect.width"
            :height="marqueeRect.height"
          />
          <g v-if="selectedWallGeoms.length > 1" class="plan-selection" aria-hidden="true">
            <line
              v-for="geom in selectedWallGeoms"
              :key="`multi-selected-wall-${geom.id}`"
              :x1="geom.x1" :y1="geom.y1" :x2="geom.x2" :y2="geom.y2"
            />
          </g>
          <g v-if="selected" class="plan-selection" aria-hidden="true">
            <line
              v-if="selected.kind === 'wall' && selectedWallGeom"
              :x1="selectedWallGeom.x1" :y1="selectedWallGeom.y1" :x2="selectedWallGeom.x2" :y2="selectedWallGeom.y2"
            />
            <circle
              v-else-if="selected.kind === 'opening' && selectedOpeningGeom"
              :cx="selectedOpeningGeom.cx"
              :cy="selectedOpeningGeom.cys"
              :r="selectedOpeningGeom.r"
            />
            <circle
              v-else-if="selected.kind === 'furniture' && selectedFurnitureGeom?.shape === 'circle'"
              :cx="selectedFurnitureGeom.cx"
              :cy="selectedFurnitureGeom.cy"
              :r="selectedFurnitureGeom.r"
            />
            <rect
              v-else-if="selected.kind === 'furniture' && selectedFurnitureGeom?.shape === 'rect'"
              :x="selectedFurnitureGeom.x"
              :y="selectedFurnitureGeom.y"
              :width="selectedFurnitureGeom.w"
              :height="selectedFurnitureGeom.h"
            />
          </g>

          <g v-if="!isBlank" class="plan-outline-handles" aria-label="轮廓拉伸把手">
            <rect
              class="plan-outline-handle is-width"
              :x="outlineBounds.maxX"
              :y="screenY((outlineBounds.minY + outlineBounds.maxY) / 2) - 120"
              width="240"
              height="240"
              rx="40"
              @pointerdown.stop="startOutlineResize('width', $event)"
            />
            <rect
              class="plan-outline-handle is-depth"
              :x="(outlineBounds.minX + outlineBounds.maxX) / 2 - 120"
              :y="screenY(outlineBounds.minY) - 120"
              width="240"
              height="240"
              rx="40"
              @pointerdown.stop="startOutlineResize('depth', $event)"
            />
          </g>

          <!-- 图框与标题栏 -->
          <g class="plan-titleblock" aria-hidden="true">
            <rect
              :x="titleRect.x"
              :y="screenY(titleRect.y + titleRect.h)"
              :width="titleRect.w"
              :height="titleRect.h"
            />
            <text
              v-for="(field, index) in titleFields"
              :key="field.label"
              class="plan-title-field"
              :x="titleRect.x + 140"
              :y="screenY(titleRect.y + titleRect.h) + 150 + index * 130"
            >
              {{ field.label }}：{{ field.value }}
            </text>
          </g>
        </svg>

        <!-- 立面 / 剖面 / 轴测线稿：确定性推导后进入同一套可编辑 SVG 工作台 -->
        <EditableLineArt
          v-else-if="lineSheet"
          ref="lineArtRef"
          class="plan-editable-line"
          :svg="lineSheetSvg"
          :snap="10"
          :aria-label="`${floorLevel(floor)}F ${DRAW_MODES.find((m) => m.key === drawMode)?.label}线稿`"
          @change="onLineSheetEdited"
        />
      </div>
      <div class="plan-focus-ring" aria-hidden="true" />
    </div>

  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Check, Maximize2, Ruler, ZoomIn, ZoomOut } from 'lucide-vue-next';
import type { DesignFloor } from './designStudioModel';
import type { PlanWall } from './designStudioGeometry';
import { geometryRoomColor, type PlanGeometryAssets } from './designStudioGeometryExport';
import { floorLevel, floorPlanName } from './designStudioFloors';
import {
  FLIP_TOP,
  PLAN_VIEW,
  STAIRCASE,
  TITLE_BLOCK_RECT,
  axisBubbles,
  axisLines,
  doorSymbols,
  furnitureFootprint,
  openingSpan,
  roomAreaLabel,
  roomCenter,
  screenPoints,
  screenY,
  svgArcPath,
  titleBlock,
  wallLength,
  wallSegments,
  wallUnit,
  windowLines,
  type PlanRoom,
} from './designStudioGeometry';
import { furnitureItems, moveFurnitureCenter, nudgeFurniture, removeFurniture as removeFurnitureItem } from './designStudioFurnitureStore';
import {
  addOpening,
  addWall,
  activePresetName,
  allPlanFloors,
  constrainWallDelta,
  isOutlineAdjusted,
  moveOpeningTo,
  planDimChains,
  planOpeningSchedule,
  planOpenings,
  planOutlineBounds,
  planOutlineSize,
  planRoomPolygons,
  planWalls,
  removeOpening as removeOpeningItem,
  removeWall as removeWallItem,
  roomDisplayName,
  setWallGeometry,
  stretchPlanToOutline,
  translateWallGroup,
} from './designStudioPlanStore';
import {
  axonometric,
  elevationForFace,
  sectionAt,
  ELEVATION_FACES,
  type ElevationFace,
} from './designStudioLineDrawings';
import EditableLineArt from './EditableLineArt.vue';
import type { RasterLineArtUnderlayPayload } from './designStudioRasterLineArt';

/** 线稿模式：平面为参数编辑，立面/剖面/轴测为可编辑矢量线稿。 */
type DrawMode = 'plan' | 'elevation' | 'section' | 'axon';
const drawMode = ref<DrawMode>('plan');
const elevationFace = ref<ElevationFace>('south');

const DRAW_MODES: Array<{ key: DrawMode; label: string }> = [
  { key: 'plan', label: '平面' },
  { key: 'elevation', label: '立面' },
  { key: 'section', label: '剖面' },
  { key: 'axon', label: '轴测' },
];

const FACE_LABELS: Record<ElevationFace, string> = { south: '南', north: '北', east: '东', west: '西' };

function setDrawMode(mode: DrawMode): void {
  drawMode.value = mode;
  resetView();
}

// ---------- 线稿（立面/剖面/轴测）SVG 数据：把 mm 几何（Y 向上）翻成屏幕坐标（Y 向下） ----------
interface SvgLine { x1: number; y1: number; x2: number; y2: number }
interface SvgRect { x: number; y: number; w: number; h: number }
interface LineSheet {
  viewBox: string;
  ground?: SvgLine;
  lines: SvgLine[];
  rects: SvgRect[];
  labels: Array<{ x: number; y: number; text: string }>;
}

function buildLineSheet(): LineSheet | null {
  const flip = (y: number, total: number): number => total - y;
  if (drawMode.value === 'elevation') {
    const e = elevationForFace(elevationFace.value, props.floor);
    const H = e.height;
    const lines: SvgLine[] = e.floorLines.map((l) => ({ x1: l.x1, y1: flip(l.y1, H), x2: l.x2, y2: flip(l.y2, H) }));
    lines.push({ x1: e.groundLine.x1, y1: flip(e.groundLine.y1, H), x2: e.groundLine.x2, y2: flip(e.groundLine.y2, H) });
    const rects: SvgRect[] = [
      { x: e.outline.x, y: flip(e.outline.y + e.outline.h, H), w: e.outline.w, h: e.outline.h },
      ...e.openings.map((o) => ({ x: o.x, y: flip(o.y + o.h, H), w: o.w, h: o.h })),
    ];
    const labels = e.floorLabels.map((l) => ({ x: -120, y: flip(l.y, H) - 120, text: l.text }));
    return { viewBox: `${-1600} ${-200} ${e.width + 2400} ${H + 600}`, lines, rects, labels };
  }
  if (drawMode.value === 'section') {
    const s = sectionAt();
    const H = s.height;
    const lines: SvgLine[] = s.sideWalls.map((l) => ({ x1: l.x1, y1: flip(l.y1, H), x2: l.x2, y2: flip(l.y2, H) }));
    lines.push({ x1: s.groundLine.x1, y1: flip(s.groundLine.y1, H), x2: s.groundLine.x2, y2: flip(s.groundLine.y2, H) });
    const rects: SvgRect[] = [
      ...s.slabs.map((r) => ({ x: r.x, y: flip(r.y + r.h, H), w: r.w, h: r.h })),
      { x: s.roof.x, y: flip(s.roof.y + s.roof.h, H), w: s.roof.w, h: s.roof.h },
    ];
    const labels = s.levelLabels.map((l) => ({ x: s.width + 200, y: flip(l.y, H), text: l.text }));
    return { viewBox: `${-600} ${-200} ${s.width + 3600} ${H + 600}`, lines, rects, labels };
  }
  if (drawMode.value === 'axon') {
    const a = axonometric();
    if (!a.edges.length) return null;
    const H = a.height;
    const lines = a.edges.map((l) => ({ x1: l.x1, y1: flip(l.y1, H), x2: l.x2, y2: flip(l.y2, H) }));
    return { viewBox: `${-400} ${-400} ${a.width + 800} ${H + 800}`, lines, rects: [], labels: [] };
  }
  return null;
}

const lineSheet = computed(buildLineSheet);

function escapeLineText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 立面 / 剖面 / 轴测线稿的统一 SVG 产物，交给可编辑线稿组件选择、拖动和改参数。 */
const lineSheetSvg = computed(() => {
  const sheet = lineSheet.value;
  if (!sheet) return '';
  const [x, y, width, height] = sheet.viewBox.split(' ').map(Number);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${sheet.viewBox}" preserveAspectRatio="xMidYMid meet" role="img">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#ffffff"/>
    <g fill="none" stroke="#111827" stroke-width="26">
      ${sheet.rects.map((rect) => `<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}"/>`).join('')}
    </g>
    <g fill="none" stroke="#4b5563" stroke-width="12">
      ${sheet.lines.map((line) => `<line x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}"/>`).join('')}
    </g>
    <g fill="#6b7280" font-family="Arial, 'Microsoft YaHei', sans-serif" font-size="240">
      ${sheet.labels.map((label) => `<text x="${label.x}" y="${label.y}">${escapeLineText(label.text)}</text>`).join('')}
    </g>
  </svg>`;
});

const lineArtRef = ref<InstanceType<typeof EditableLineArt> | null>(null);
const lineSheetEdits = reactive<Record<string, { fingerprint: string; svg: string }>>({});
const lineSheetKey = computed(() => (
  `${props.floor}:${drawMode.value}:${drawMode.value === 'elevation' ? elevationFace.value : 'all'}`
));
const lineSheetFingerprint = computed(() => JSON.stringify({
  mode: drawMode.value,
  floor: props.floor,
  face: elevationFace.value,
  walls: allPlanFloors().map((floor) => [floor, planWalls(floor).map((wall) => [
    wall.id, wall.x1, wall.y1, wall.x2, wall.y2, wall.thickness,
  ])]),
  openings: allPlanFloors().map((floor) => [floor, planOpenings(floor).map((opening) => [
    opening.id, opening.wallId, opening.center, opening.width,
  ])]),
  rooms: planRoomPolygons(props.floor),
}));

function onLineSheetEdited(svg: string): void {
  lineSheetEdits[lineSheetKey.value] = {
    fingerprint: lineSheetFingerprint.value,
    svg,
  };
}

const props = withDefaults(defineProps<{
  floor: DesignFloor;
  selectedRoomId?: string;
  /** 2D 编辑工具：select / wall / door / window（由工作台传入） */
  tool?: string;
  showAxis?: boolean;
  showDim?: boolean;
  traceUnderlay?: RasterLineArtUnderlayPayload | null;
  /** 简单模式：隐藏立面/剖面/轴测等进阶视图切换，只保留平面线稿 */
  simple?: boolean;
  /** 编辑态：左键编辑/框选；非编辑态左键负责平移整图。 */
  editMode?: boolean;
}>(), {
  selectedRoomId: 'living',
  tool: 'select',
  showAxis: true,
  showDim: true,
  traceUnderlay: null,
  simple: false,
  editMode: false,
});

const emit = defineEmits<{
  (event: 'select-room', roomId: string): void;
  (event: 'create-model'): void;
  (event: 'edited', message: string): void;
  (event: 'pick', kind: 'wall' | 'opening' | 'furniture' | 'room', id: string): void;
  (event: 'edit-request', kind: 'wall' | 'opening' | 'furniture' | 'room' | 'plan'): void;
  (event: 'exit-edit'): void;
  (event: 'selection-change', payload: { count: number; kind: string | null }): void;
}>();

// 简单模式只保留平面线稿；进入简单模式时把视图切回平面，避免停在渲染异常的立面/剖面。
watch(
  () => props.simple,
  (isSimple) => {
    if (isSimple && drawMode.value !== 'plan') drawMode.value = 'plan';
  },
  { immediate: true },
);

watch(
  () => [lineSheetKey.value, lineSheetFingerprint.value, lineSheetSvg.value],
  () => {
    if (drawMode.value === 'plan' || !lineSheetSvg.value) return;
    const saved = lineSheetEdits[lineSheetKey.value];
    if (saved && saved.fingerprint === lineSheetFingerprint.value) {
      void nextTick(() => lineArtRef.value?.load(saved.svg));
    } else if (saved) {
      delete lineSheetEdits[lineSheetKey.value];
    }
  },
);

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const viewportRef = ref<HTMLDivElement | null>(null);
const paperRef = ref<SVGRectElement | null>(null);
const zoom = ref(1);
const pan = reactive({ x: 0, y: 0 });
const dragging = ref(false);
const spacePressed = ref(false);
let dragStart: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null;
const marquee = ref<{
  pointerId: number;
  start: { x: number; y: number };
  current: { x: number; y: number };
  additive: boolean;
  screenStartX: number;
  screenStartY: number;
  moved: boolean;
} | null>(null);
let outlineResizeDrag: {
  axis: 'width' | 'depth';
  start: { x: number; y: number };
  widthMm: number;
  depthMm: number;
} | null = null;
let suppressClick = false;
let suppressClickTimer: number | null = null;
const activeTouches = new Map<number, {
  x: number;
  y: number;
  startX: number;
  startY: number;
  target: Element | null;
  moved: boolean;
  canceledByGesture: boolean;
}>();
let pinchGesture: {
  pointerA: number;
  pointerB: number;
  startDistance: number;
  startMidX: number;
  startMidY: number;
  startZoom: number;
  startPanX: number;
  startPanY: number;
} | null = null;
let lastTouchTap: { time: number; x: number; y: number } | null = null;
let lastTouchEditAt = 0;
let touchGestureLocked = false;

const marqueeRect = computed(() => {
  const box = marquee.value;
  if (!box) return null;
  const minX = Math.min(box.start.x, box.current.x);
  const maxX = Math.max(box.start.x, box.current.x);
  const minY = Math.min(box.start.y, box.current.y);
  const maxY = Math.max(box.start.y, box.current.y);
  return {
    x: minX,
    y: screenY(maxY),
    width: maxX - minX,
    height: maxY - minY,
  };
});

function suppressNextClick(): void {
  suppressClick = true;
  if (suppressClickTimer != null) window.clearTimeout(suppressClickTimer);
  // 指针拖动后的兼容 click 在 pointerup 同一轮派发；下一宏任务清掉，避免误吞后续点击。
  suppressClickTimer = window.setTimeout(() => {
    suppressClick = false;
    suppressClickTimer = null;
  }, 0);
}

/** 视图范围：默认 PLAN_VIEW，挂载后按实际内容 bbox 收紧（四周只留少量边距）→ 图纸铺满视口 */
const view = reactive<{ minX: number; minY: number; width: number; height: number }>({ ...PLAN_VIEW });
const sheetRef = ref<SVGSVGElement | null>(null);
const underlayUrl = computed(() => (
  props.traceUnderlay?.svg?.includes('<svg')
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.traceUnderlay.svg)}`
    : ''
));
const titleRect = TITLE_BLOCK_RECT;
const viewBox = computed(() => `${view.minX} ${view.minY} ${view.width} ${view.height}`);

/** 量内容 bbox（跳过纸面矩形本身，避免自引用），收紧视图范围 */
function measureContentBounds(): void {
  const sheet = sheetRef.value;
  if (!sheet) return;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const child of Array.from(sheet.children)) {
    if (!(child instanceof SVGGraphicsElement)) continue;
    if (child.classList.contains('plan-paper') || child.classList.contains('plan-underlay')) continue;
    const box = child.getBBox();
    if (box.width <= 0 && box.height <= 0) continue;
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(minX)) return;
  // 上下左右留白 = 内容最长边的 10%（不足 600mm 按 600mm），保证图纸四周有呼吸空间
  const contentW = maxX - minX;
  const contentH = maxY - minY;
  const pad = Math.max(600, Math.max(contentW, contentH) * 0.1);
  view.minX = minX - pad;
  view.minY = minY - pad;
  view.width = contentW + pad * 2;
  view.height = contentH + pad * 2;
}
const rooms = computed(() => planWalls(props.floor).length === 0 ? [] : planRoomPolygons(props.floor).map((room) => ({
  ...room,
  name: roomDisplayName(room.roomId, room.name),
})));
// 从零模式（无墙）：隐藏默认户型的尺寸链/门窗表/楼梯符号，交给用户自己画
const isBlank = computed(() => planWalls(props.floor).length === 0);
// 尺寸链/门窗表依赖默认户型常量；拉伸后用头部轮廓尺寸，避免出现错误的旧尺寸。
const hasDefaults = computed(() => activePresetName() === 'villa118' && !isOutlineAdjusted(props.floor));
const outlineWidthMm = ref(13600);
const outlineDepthMm = ref(8400);
const outlineBounds = computed(() => planOutlineBounds(props.floor));

function syncOutlineInputs(): void {
  const size = planOutlineSize(props.floor);
  outlineWidthMm.value = size.widthMm;
  outlineDepthMm.value = size.depthMm;
}

function applyOutlineStretch(): void {
  const width = Number(outlineWidthMm.value);
  const depth = Number(outlineDepthMm.value);
  if (!Number.isFinite(width) || !Number.isFinite(depth)) {
    emit('edited', '请先输入有效的轮廓尺寸');
    return;
  }
  const result = stretchPlanToOutline(props.floor, Math.round(width), Math.round(depth));
  emit('edited', result.message);
  if (result.ok) nextTick(measureContentBounds);
}
const walls = computed(() => planWalls(props.floor));
const furniture = computed(() => {
  return furnitureItems(props.floor).map((item) => ({
    id: item.id,
    name: item.name,
    kind: item.kind,
    shape: item.shape,
    invalid: item.invalid,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    rotation: item.rotation ?? 0,
  }));
});

function roomFill(room: PlanRoom): string {
  const text = `${room.name} ${room.roomId}`.toLowerCase();
  if (/客厅|living/.test(text)) return '#dfe3ed';
  if (/卧室|老人房|主卧|次卧|bedroom/.test(text)) return '#e8dfd6';
  if (/厨房|餐厨|kitchen/.test(text)) return '#f0f1ef';
  if (/卫生间|卫浴|厕所|bathroom/.test(text)) return '#dce8ee';
  if (/餐厅|dining/.test(text)) return '#e4e3ea';
  if (/楼梯|走廊|玄关|过道|stair|corridor/.test(text)) return '#e7e5e1';
  if (/露台|阳台|庭院|院子|terrace|balcony/.test(text)) return '#e5eee5';
  if (/储藏|衣帽|书房|娱乐|storage/.test(text)) return '#ece7df';
  return '#eceef2';
}

function furnX(item: (typeof furniture.value)[number], ratio: number): number {
  return -item.w / 2 + item.w * ratio;
}

function furnY(item: (typeof furniture.value)[number], ratio: number): number {
  return (0.5 - ratio) * item.h;
}

function furnitureTransform(item: (typeof furniture.value)[number]): string {
  const centerX = item.shape === 'circle' ? item.x : item.x + item.w / 2;
  const centerY = item.shape === 'circle' ? item.y : item.y + item.h / 2;
  return `translate(${centerX} ${screenY(centerY)}) rotate(${-item.rotation})`;
}

// ---------- 2D 编辑：画墙 / 点墙放门窗 ----------
const drawing = ref<{ x: number; y: number } | null>(null);
const previewEnd = ref<{ x: number; y: number } | null>(null);

function planPoint(event: MouseEvent): { x: number; y: number } {
  const svg = event.currentTarget instanceof SVGSVGElement ? event.currentTarget : sheetRef.value;
  if (!svg) return { x: 0, y: 0 };
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  return { x: pt.x, y: FLIP_TOP - pt.y };
}

function snapValue(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function startOutlineResize(axis: 'width' | 'depth', event: PointerEvent): void {
  if (isBlank.value || event.button !== 0) return;
  const size = planOutlineSize(props.floor);
  outlineResizeDrag = {
    axis,
    start: planPoint(event),
    widthMm: size.widthMm,
    depthMm: size.depthMm,
  };
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  window.addEventListener('pointermove', onWindowOutlineResizeMove);
  window.addEventListener('pointerup', onWindowOutlineResizeUp, { once: true });
  event.preventDefault();
}

function onWindowOutlineResizeMove(event: PointerEvent): void {
  if (!outlineResizeDrag) return;
  const point = planPoint(event);
  const widthMm = outlineResizeDrag.axis === 'width'
    ? outlineResizeDrag.widthMm + (point.x - outlineResizeDrag.start.x)
    : outlineResizeDrag.widthMm;
  const depthMm = outlineResizeDrag.axis === 'depth'
    ? outlineResizeDrag.depthMm - (point.y - outlineResizeDrag.start.y)
    : outlineResizeDrag.depthMm;
  const result = stretchPlanToOutline(
    props.floor,
    Math.max(1800, snapValue(widthMm, 50)),
    Math.max(1800, snapValue(depthMm, 50)),
  );
  if (result.ok) {
    syncOutlineInputs();
    nextTick(measureContentBounds);
  }
}

function onWindowOutlineResizeUp(): void {
  window.removeEventListener('pointermove', onWindowOutlineResizeMove);
  if (!outlineResizeDrag) return;
  outlineResizeDrag = null;
  suppressNextClick();
  const size = planOutlineSize(props.floor);
  emit('edited', `轮廓已拖动为 ${size.widthMm} × ${size.depthMm} mm，墙线保持轴对齐`);
}

function nearestWall(gx: number, gy: number): { wall: { id: string }; center: number } | null {
  let best: { wall: { id: string }; center: number; dist: number } | null = null;
  for (const wall of planWalls(props.floor)) {
    const [ux, uy] = wallUnit(wall);
    const length = wallLength(wall);
    const t = Math.max(0, Math.min(length, (gx - wall.x1) * ux + (gy - wall.y1) * uy));
    const px = wall.x1 + ux * t;
    const py = wall.y1 + uy * t;
    const dist = Math.hypot(gx - px, gy - py);
    if (dist < 400 && (!best || dist < best.dist)) {
      best = { wall, center: t, dist };
    }
  }
  return best ? { wall: best.wall, center: best.center } : null;
}

function onPlanMove(event: MouseEvent): void {
  if (props.tool !== 'wall' || !drawing.value) return;
  const point = planPoint(event);
  previewEnd.value = { x: snapValue(point.x, 100), y: snapValue(point.y, 100) };
}

function onPlanClick(event: MouseEvent): void {
  if (props.tool === 'wall') {
    const point = planPoint(event);
    const gx = snapValue(point.x, 100);
    const gy = snapValue(point.y, 100);
    if (!drawing.value) {
      drawing.value = { x: gx, y: gy };
      previewEnd.value = null;
      return;
    }
    const start = drawing.value;
    drawing.value = null;
    previewEnd.value = null;
    if (Math.hypot(gx - start.x, gy - start.y) < 200) {
      emit('edited', '墙太短（至少 200mm）');
      return;
    }
    const wall = addWall(props.floor, start.x, start.y, gx, gy);
    emit('edited', `已添加${wall.kind === 'external' ? '外墙 240' : '内墙 120'}，3D / 碰撞 / DXF 已同步`);
    return;
  }
  if (props.tool === 'door' || props.tool === 'window') {
    const point = planPoint(event);
    const near = nearestWall(point.x, point.y);
    if (!near) {
      emit('edited', '请点击墙体附近（400mm 内）放置门窗');
      return;
    }
    const opening = addOpening(props.floor, near.wall.id, props.tool, near.center);
    if (!opening) {
      emit('edited', '与既有门窗重叠，请换个位置');
      return;
    }
    emit('edited', `已添加门窗 ${opening.code}（宽 ${opening.width}mm），3D / DXF 已同步`);
  }
}

function cancelDrawing(): void {
  drawing.value = null;
  previewEnd.value = null;
}

// ---------- 2D 选中与删除（墙 / 门窗 / 家具）与家具拖拽 ----------
const selected = ref<{ kind: 'wall' | 'opening' | 'furniture' | 'room'; id: string } | null>(null);
const selectedWallIds = ref<string[]>([]);
let furnitureDrag2D: { id: string; grabDX: number; grabDY: number; screenStartX: number; screenStartY: number; moved: boolean } | null = null;
let wallDrag2D: {
  id: string;
  ids: string[];
  start: { x: number; y: number };
  screenStartX: number;
  screenStartY: number;
  original: { x1: number; y1: number; x2: number; y2: number };
  snapshot: PlanWall[];
  rooms: Array<{ id: string; polygon: Array<[number, number]> }>;
  moved: boolean;
  shiftLocked: boolean;
  collapseOnClick: boolean;
  deselectOnClick: boolean;
} | null = null;
let openingDrag2D: {
  id: string;
  screenStartX: number;
  screenStartY: number;
  moved: boolean;
} | null = null;

function notifySelectionChange(): void {
  const kind = selected.value?.kind ?? null;
  const count = kind === 'wall'
    ? selectedWallIds.value.length
    : kind
      ? 1
      : 0;
  emit('selection-change', { count, kind });
}

function selectOpening(openingId: string): void {
  if (!props.editMode || props.tool !== 'select') return;
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  selected.value = { kind: 'opening', id: openingId };
  selectedWallIds.value = [];
  emit('pick', 'opening', openingId);
  notifySelectionChange();
}

function selectFurniture(furnitureId: string): void {
  if (!props.editMode || props.tool !== 'select') return;
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  selected.value = { kind: 'furniture', id: furnitureId };
  selectedWallIds.value = [];
  emit('pick', 'furniture', furnitureId);
  notifySelectionChange();
}

/** 点击房间名 → 选中房间（检查器改名），不切换环游机位 */
function pickRoom(room: { roomId: string }): void {
  if (props.tool !== 'select') return;
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  selected.value = { kind: 'room', id: room.roomId };
  selectedWallIds.value = [];
  emit('pick', 'room', room.roomId);
  notifySelectionChange();
}

function requestEditAt(target: Element | null): void {
  if (props.tool !== 'select') return;
  const wallTarget = target?.closest('[data-wall-id]') as Element | null;
  if (wallTarget) {
    const id = wallTarget.getAttribute('data-wall-id')!;
    selected.value = { kind: 'wall', id };
    selectedWallIds.value = [id];
    emit('pick', 'wall', id);
    emit('edit-request', 'wall');
    notifySelectionChange();
    return;
  }
  const openingTarget = target?.closest('[data-opening-id]') as Element | null;
  if (openingTarget) {
    const id = openingTarget.getAttribute('data-opening-id')!;
    selected.value = { kind: 'opening', id };
    selectedWallIds.value = [];
    emit('pick', 'opening', id);
    emit('edit-request', 'opening');
    notifySelectionChange();
    return;
  }
  const furn = target?.closest('[data-furn-id]') as HTMLElement | null;
  if (furn) {
    const id = furn.getAttribute('data-furn-id')!;
    selected.value = { kind: 'furniture', id };
    selectedWallIds.value = [];
    emit('pick', 'furniture', id);
    emit('edit-request', 'furniture');
    notifySelectionChange();
    return;
  }
  const room = target?.closest('[data-room-id]') as HTMLElement | null;
  if (room) {
    const id = room.getAttribute('data-room-id')!;
    selected.value = { kind: 'room', id };
    selectedWallIds.value = [];
    emit('pick', 'room', id);
    emit('edit-request', 'room');
    notifySelectionChange();
    return;
  }
  selected.value = null;
  selectedWallIds.value = [];
  notifySelectionChange();
  emit('edit-request', 'plan');
}

/** 双击进入编辑模式：墙体、门窗、家具、房间名都直接选中并打开检查器。 */
function onPlanDblClick(event: MouseEvent): void {
  if (Date.now() - lastTouchEditAt < 650) return;
  const target = event.target as Element;
  if (
    props.editMode
    && !target?.closest('[data-wall-id],[data-opening-id],[data-furn-id],[data-room-id]')
  ) return;
  requestEditAt(target);
}

const selectedWallGeom = computed(() => {
  if (selected.value?.kind !== 'wall') return null;
  const wall = planWalls(props.floor).find((item) => item.id === selected.value?.id);
  return wall ? { x1: wall.x1, y1: screenY(wall.y1), x2: wall.x2, y2: screenY(wall.y2) } : null;
});

const selectedWallGeoms = computed(() => {
  const walls = planWalls(props.floor);
  return selectedWallIds.value
    .map((id) => walls.find((wall) => wall.id === id))
    .filter((wall): wall is PlanWall => !!wall)
    .map((wall) => ({
      id: wall.id,
      x1: wall.x1,
      y1: screenY(wall.y1),
      x2: wall.x2,
      y2: screenY(wall.y2),
    }));
});

const selectedOpeningGeom = computed(() => {
  // （多选墙体高亮见 selectedWallGeoms，单墙仍走 selectedWallGeom）
  if (selected.value?.kind !== 'opening') return null;
  const opening = planOpenings(props.floor).find((item) => item.id === selected.value?.id);
  if (!opening) return null;
  const wall = planWalls(props.floor).find((item) => item.id === opening.wallId);
  if (!wall) return null;
  const [ux, uy] = wallUnit(wall);
  const cx = wall.x1 + ux * opening.center;
  const cy = wall.y1 + uy * opening.center;
  return { cx, cys: screenY(cy), r: opening.width / 2 + 220 };
});

const selectedFurnitureGeom = computed(() => {
  if (selected.value?.kind !== 'furniture') return null;
  const item = furnitureItems(props.floor).find((entry) => entry.id === selected.value?.id);
  if (!item) return null;
  const fp = furnitureFootprint(item);
  if (item.shape === 'circle') {
    const cx = fp.x + fp.w / 2;
    const cy = fp.y + fp.h / 2;
    return {
      shape: 'circle' as const,
      cx,
      cy: screenY(cy),
      r: fp.w / 2,
      x: cx,
      y: screenY(cy),
      w: fp.w,
      h: fp.h,
    };
  }
  return {
    shape: 'rect' as const,
    cx: fp.x + fp.w / 2,
    cy: screenY(fp.y + fp.h / 2),
    r: fp.w / 2,
    x: fp.x,
    y: screenY(fp.y + fp.h),
    w: fp.w,
    h: fp.h,
  };
});

const openingHits = computed(() => {
  const hits: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];
  for (const opening of planOpenings(props.floor)) {
    const wall = planWalls(props.floor).find((item) => item.id === opening.wallId);
    if (!wall) continue;
    const [ux, uy] = wallUnit(wall);
    const half = opening.width / 2;
    hits.push({
      id: opening.id,
      x1: wall.x1 + ux * (opening.center - half),
      y1: screenY(wall.y1 + uy * (opening.center - half)),
      x2: wall.x1 + ux * (opening.center + half),
      y2: screenY(wall.y1 + uy * (opening.center + half)),
    });
  }
  return hits;
});

function startWallDrag(event: PointerEvent, wallId: string): void {
  if (!props.editMode || props.tool !== 'select' || event.button !== 0 || pinchGesture || activeTouches.size >= 2) return;
  const wall = planWalls(props.floor).find((item) => item.id === wallId);
  if (!wall) return;
  event.stopPropagation();
  event.preventDefault();
  cancelPanDrag();
  const start = planPoint(event);
  const additive = event.shiftKey || event.ctrlKey || event.metaKey;
  const wasSelected = selectedWallIds.value.includes(wallId);
  let ids: string[];
  let deselectOnClick = false;
  let collapseOnClick = false;
  if (additive) {
    // 修饰键点击在松手且未拖动时才切换；按住修饰键直接拖时仍按整组移动。
    ids = wasSelected ? [...selectedWallIds.value] : [...selectedWallIds.value, wallId];
    deselectOnClick = wasSelected;
  } else if (wasSelected) {
    ids = [...selectedWallIds.value];
    collapseOnClick = selectedWallIds.value.length > 1;
  } else {
    ids = [wallId];
  }
  selectedWallIds.value = ids;
  selected.value = { kind: 'wall', id: wallId };
  notifySelectionChange();
  wallDrag2D = {
    id: wallId,
    ids,
    start,
    screenStartX: event.clientX,
    screenStartY: event.clientY,
    original: { x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 },
    snapshot: planWalls(props.floor).map((item) => ({ ...item })),
    rooms: planRoomPolygons(props.floor).map((room) => ({
      id: room.id,
      polygon: room.polygon.map(([x, y]) => [x, y]),
    })),
    moved: false,
    shiftLocked: false,
    collapseOnClick,
    deselectOnClick,
  };
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  window.addEventListener('pointermove', onPlanObjectDragMove);
  window.addEventListener('pointerup', onPlanObjectDragEnd, { once: true });
}

function startOpeningDrag(event: PointerEvent, openingId: string): void {
  if (!props.editMode || props.tool !== 'select' || event.button !== 0 || pinchGesture || activeTouches.size >= 2) return;
  const opening = planOpenings(props.floor).find((item) => item.id === openingId);
  if (!opening) return;
  event.stopPropagation();
  event.preventDefault();
  openingDrag2D = {
    id: openingId,
    screenStartX: event.clientX,
    screenStartY: event.clientY,
    moved: false,
  };
  selected.value = { kind: 'opening', id: openingId };
  selectedWallIds.value = [];
  notifySelectionChange();
  window.addEventListener('pointermove', onPlanObjectDragMove);
  window.addEventListener('pointerup', onPlanObjectDragEnd, { once: true });
}

function onPlanObjectDragMove(event: PointerEvent): void {
  if (!wallDrag2D && !openingDrag2D) return;
  event.preventDefault();
  const drag = wallDrag2D || openingDrag2D!;
  if (!drag.moved && Math.abs(event.clientX - drag.screenStartX) + Math.abs(event.clientY - drag.screenStartY) < 4) {
    return;
  }
  const point = planPoint(event);
  if (wallDrag2D) {
    let dx = snapValue(point.x - wallDrag2D.start.x, 50);
    let dy = snapValue(point.y - wallDrag2D.start.y, 50);
    wallDrag2D.shiftLocked = event.shiftKey;
    ({ dx, dy } = constrainWallDelta(wallDrag2D.original, dx, dy, event.shiftKey));
    if (dx === 0 && dy === 0) return;
    wallDrag2D.moved = true;
    if (wallDrag2D.ids.length > 1) {
      translateWallGroup(props.floor, wallDrag2D.snapshot, wallDrag2D.ids, dx, dy, wallDrag2D.rooms);
      return;
    }
    setWallGeometry(props.floor, wallDrag2D.id, {
      x1: wallDrag2D.original.x1 + dx,
      y1: wallDrag2D.original.y1 + dy,
      x2: wallDrag2D.original.x2 + dx,
      y2: wallDrag2D.original.y2 + dy,
    });
    return;
  }
  if (openingDrag2D) {
    const opening = planOpenings(props.floor).find((item) => item.id === openingDrag2D?.id);
    if (!opening) return;
    const wall = planWalls(props.floor).find((item) => item.id === opening.wallId);
    if (!wall) return;
    const [ux, uy] = wallUnit(wall);
    const center = (point.x - wall.x1) * ux + (point.y - wall.y1) * uy;
    const moved = moveOpeningTo(props.floor, openingDrag2D.id, center);
    if (moved) openingDrag2D.moved = true;
  }
}

function onPlanObjectDragEnd(): void {
  window.removeEventListener('pointermove', onPlanObjectDragMove);
  const wallDrag = wallDrag2D;
  const openingId = openingDrag2D?.id;
  const openingMoved = openingDrag2D?.moved;
  wallDrag2D = null;
  openingDrag2D = null;
  if (wallDrag) {
    if (!wallDrag.moved) {
      if (wallDrag.deselectOnClick) {
        const remaining = selectedWallIds.value.filter((id) => id !== wallDrag.id);
        selectedWallIds.value = remaining;
        selected.value = remaining.length ? { kind: 'wall', id: remaining[0] } : null;
        if (remaining.length) emit('pick', 'wall', remaining[0]);
        notifySelectionChange();
        return;
      }
      if (wallDrag.collapseOnClick) selectedWallIds.value = [wallDrag.id];
      selected.value = { kind: 'wall', id: wallDrag.id };
      emit('pick', 'wall', wallDrag.id);
      notifySelectionChange();
      return;
    }
    emit('pick', 'wall', wallDrag.id);
    emit(
      'edited',
      wallDrag.ids.length > 1
        ? `已移动 ${wallDrag.ids.length} 段墙体${wallDrag.shiftLocked ? '（Shift 轴向锁定）' : ''}，连接墙段与房间边界已补齐`
        : `墙体已移动${wallDrag.shiftLocked ? '（Shift 轴向锁定）' : ''}，连接墙段与房间边界已补齐`,
    );
    return;
  }
  if (!openingId) return;
  suppressNextClick();
  if (!openingMoved) {
    emit('pick', 'opening', openingId);
    return;
  }
  emit(
    'edited',
    '门窗已沿墙移动，3D 与 DXF 已同步',
  );
}

function startFurnitureDrag(event: PointerEvent, furnitureId: string): void {
  if (!props.editMode || props.tool !== 'select' || event.button !== 0 || pinchGesture || activeTouches.size >= 2) return;
  event.stopPropagation();
  const point = planPoint(event);
  const item = furnitureItems(props.floor).find((entry) => entry.id === furnitureId);
  if (!item) return;
  const fp = furnitureFootprint(item);
  furnitureDrag2D = {
    id: furnitureId,
    grabDX: point.x - (fp.x + fp.w / 2),
    grabDY: point.y - (fp.y + fp.h / 2),
    screenStartX: event.clientX,
    screenStartY: event.clientY,
    moved: false,
  };
  selected.value = { kind: 'furniture', id: furnitureId };
  selectedWallIds.value = [];
  notifySelectionChange();
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
}

function moveFurnitureDrag(event: PointerEvent): void {
  if (!furnitureDrag2D) return;
  event.stopPropagation();
  // 拖拽阈值：屏幕位移 <6px 视为点击意图，不挪家具（修"想点选却误移"）
  const dx = event.clientX - furnitureDrag2D.screenStartX;
  const dy = event.clientY - furnitureDrag2D.screenStartY;
  if (!furnitureDrag2D.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
  furnitureDrag2D.moved = true;
  const point = planPoint(event);
  moveFurnitureCenter(
    furnitureDrag2D.id,
    snapValue(point.x - furnitureDrag2D.grabDX, 50),
    snapValue(point.y - furnitureDrag2D.grabDY, 50),
  );
}

function endFurnitureDrag(): void {
  const drag = furnitureDrag2D;
  furnitureDrag2D = null;
  if (!drag?.moved) return;
  suppressNextClick();
  emit('edited', '家具已移动，2D / 3D / DXF 已同步');
}

function nudgeSelection(dx: number, dy: number): boolean {
  const sel = selected.value;
  if (!sel || (dx === 0 && dy === 0)) return false;
  if (sel.kind === 'furniture') {
    const moved = Boolean(nudgeFurniture(sel.id, dx, dy));
    if (moved) emit('edited', `家具已微调 ${Math.abs(dx || dy)} mm`);
    return moved;
  }
  if (sel.kind === 'opening') {
    const opening = planOpenings(props.floor).find((item) => item.id === sel.id);
    const wall = opening ? planWalls(props.floor).find((item) => item.id === opening.wallId) : undefined;
    if (!opening || !wall) return false;
    const [ux, uy] = wallUnit(wall);
    const delta = dx * ux + dy * uy;
    if (!delta) return false;
    const moved = Boolean(moveOpeningTo(props.floor, opening.id, opening.center + delta));
    if (moved) emit('edited', `门窗已沿墙微调 ${Math.abs(delta)} mm`);
    return moved;
  }
  if (sel.kind === 'wall') {
    const walls = planWalls(props.floor);
    const ids = selectedWallIds.value.length && selectedWallIds.value.includes(sel.id)
      ? [...selectedWallIds.value]
      : [sel.id];
    const target = walls.find((wall) => wall.id === sel.id);
    if (!target) return false;
    let moved = false;
    if (ids.length > 1) {
      const snapshot = walls.map((wall) => ({ ...wall }));
      const rooms = planRoomPolygons(props.floor).map((room) => ({
        id: room.id,
        polygon: room.polygon.map(([x, y]) => [x, y] as [number, number]),
      }));
      moved = translateWallGroup(props.floor, snapshot, ids, dx, dy, rooms);
    } else {
      moved = Boolean(setWallGeometry(props.floor, target.id, {
        x1: target.x1 + dx,
        y1: target.y1 + dy,
        x2: target.x2 + dx,
        y2: target.y2 + dy,
      }));
    }
    if (moved) {
      emit('edited', ids.length > 1
        ? `${ids.length} 段墙体已整组微调 ${Math.abs(dx || dy)} mm`
        : `墙体已微调 ${Math.abs(dx || dy)} mm`);
    }
    return moved;
  }
  return false;
}

function deleteSelection(): void {
  const sel = selected.value;
  if (!sel) return;
  if (sel.kind === 'opening') {
    removeOpeningItem(props.floor, sel.id);
    emit('edited', '已删除门窗（3D / DXF 已同步）');
  } else if (sel.kind === 'wall') {
    const ids = selectedWallIds.value.length > 1 && selectedWallIds.value.includes(sel.id)
      ? [...selectedWallIds.value]
      : [sel.id];
    for (const id of ids) removeWallItem(props.floor, id);
    selectedWallIds.value = [];
    emit('edited', ids.length > 1
      ? `已删除 ${ids.length} 段墙体及其门窗（3D / 碰撞 / DXF 已同步）`
      : '已删除墙体及其门窗（3D / 碰撞 / DXF 已同步）');
  } else if (sel.kind === 'furniture') {
    removeFurnitureItem(sel.id);
    emit('edited', '已删除家具');
  } else {
    selected.value = null;
    return;
  }
  selected.value = null;
  selectedWallIds.value = [];
  notifySelectionChange();
}
const title = computed(() => `${floorPlanName(props.floor)}图`);

// 内容变化（楼层 / 家具增删 / 轴网标注开关）后重新收紧视图范围，保证图纸始终铺满视口
onMounted(() => {
  syncOutlineInputs();
  nextTick(measureContentBounds);
  window.addEventListener('keydown', onWindowSpaceDown);
  window.addEventListener('keyup', onWindowSpaceUp);
  window.addEventListener('blur', resetSpacePan);
});
watch(
  [
    () => props.floor,
    () => props.showAxis,
    () => props.showDim,
    () => furniture.value.length,
    () => rooms.value.length,
    () => planWalls(props.floor).length,
    () => activePresetName(),
  ],
  () => {
    syncOutlineInputs();
    nextTick(measureContentBounds);
  },
);
const titleFields = computed(() => titleBlock(props.floor));
const zoomPercent = computed(() => Math.round(zoom.value * 100));
const transformStyle = computed(() => ({
  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom.value})`,
}));

interface ScreenLine { x1: number; y1: number; x2: number; y2: number }

const openingsByWall = computed(() => {
  const map = new Map<string, ReturnType<typeof planOpenings>>();
  for (const opening of planOpenings(props.floor)) {
    const list = map.get(opening.wallId) || [];
    list.push(opening);
    map.set(opening.wallId, list);
  }
  return map;
});

const wallFaceLines = computed<ScreenLine[]>(() => {
  const lines: ScreenLine[] = [];
  for (const wall of walls.value) {
    const segments = wallSegments(wall, openingsByWall.value.get(wall.id) || []);
    for (const face of segments.faces) {
      lines.push({ x1: face.a[0], y1: screenY(face.a[1]), x2: face.b[0], y2: screenY(face.b[1]) });
    }
  }
  return lines;
});

const jambLines = computed<ScreenLine[]>(() => {
  const lines: ScreenLine[] = [];
  for (const wall of walls.value) {
    const segments = wallSegments(wall, openingsByWall.value.get(wall.id) || []);
    for (const jamb of segments.jambs) {
      lines.push({ x1: jamb.a[0], y1: screenY(jamb.a[1]), x2: jamb.b[0], y2: screenY(jamb.b[1]) });
    }
  }
  return lines;
});

const windowLines2D = computed<ScreenLine[]>(() => {
  const lines: ScreenLine[] = [];
  for (const wall of walls.value) {
    for (const opening of openingsByWall.value.get(wall.id) || []) {
      if (opening.kind !== 'window') continue;
      const triple = windowLines(wall, opening);
      for (const line of [triple.face1, triple.face2, triple.center]) {
        lines.push({ x1: line.a[0], y1: screenY(line.a[1]), x2: line.b[0], y2: screenY(line.b[1]) });
      }
    }
  }
  return lines;
});

const doorLeaves = computed<ScreenLine[]>(() => {
  const lines: ScreenLine[] = [];
  for (const wall of walls.value) {
    for (const opening of openingsByWall.value.get(wall.id) || []) {
      if (opening.kind !== 'door') continue;
      for (const symbol of doorSymbols(wall, opening)) {
        lines.push({
          x1: symbol.hinge[0],
          y1: screenY(symbol.hinge[1]),
          x2: symbol.leafEnd[0],
          y2: screenY(symbol.leafEnd[1]),
        });
      }
    }
  }
  return lines;
});

const doorArcs = computed<string[]>(() => {
  const arcs: string[] = [];
  for (const wall of walls.value) {
    for (const opening of openingsByWall.value.get(wall.id) || []) {
      if (opening.kind !== 'door') continue;
      for (const symbol of doorSymbols(wall, opening)) arcs.push(svgArcPath(symbol.arc));
    }
  }
  return arcs;
});

const axisLineList = computed(() => axisLines());
const bubbles = computed(() => axisBubbles());
const dimChainList = computed(() => planDimChains(props.floor));

// 门窗编号（M/C）：标注在洞口中心靠外墙一侧
const openingCodes = computed(() => {
  const list: Array<{ x: number; ys: number; code: string }> = [];
  for (const wall of walls.value) {
    for (const opening of openingsByWall.value.get(wall.id) || []) {
      if (!opening.code) continue;
      const [ux, uy] = wallUnit(wall);
      const span = openingSpan(wall, opening);
      const cx = (span.ax + span.bx) / 2;
      const cy = (span.ay + span.by) / 2;
      const side = uy === 0 ? (wall.id === 'ext-north' ? 1 : -1) : 1;
      list.push({
        x: cx - uy * 320 * side,
        ys: screenY(cy + ux * 320 * side),
        code: opening.code,
      });
    }
  }
  return list;
});

const stair = STAIRCASE;
const stairArrowPath = computed(() => {
  const xc = (stair.x1 + stair.x2) / 2;
  const yStart = screenY(stair.y1 + 350);
  const yEnd = screenY(stair.y2 - 450);
  return `M ${xc} ${yStart} L ${xc} ${yEnd} M ${xc - 150} ${yEnd + 260} L ${xc} ${yEnd} L ${xc + 150} ${yEnd + 260}`;
});

const scheduleRows = computed(() => planOpeningSchedule(props.floor));
const scheduleRect = computed(() => ({
  x: 2400,
  y: -3640,
  w: 6800,
  h: 180 + Math.max(scheduleRows.value.length, 1) * 120,
}));

const hChains = computed(() => {
  return dimChainList.value
    .filter((chain) => chain.kind === 'h')
    .map((chain) => ({
      at: chain.at,
      ys: screenY(chain.at),
      x0: chain.points[0],
      x1: chain.points[chain.points.length - 1],
      points: chain.points,
      labels: chain.labels,
    }));
});

const vChains = computed(() => {
  return dimChainList.value
    .filter((chain) => chain.kind === 'v')
    .map((chain) => ({
      at: chain.at,
      y0s: screenY(chain.points[0]),
      y1s: screenY(chain.points[chain.points.length - 1]),
      pointsScreen: chain.points.map((point) => screenY(point)),
      labels: chain.labels,
    }));
});

function clampPan(): void {
  const viewport = viewportRef.value;
  if (!viewport) {
    pan.x = 0;
    pan.y = 0;
    return;
  }
  const boxW = viewport.clientWidth;
  const boxH = viewport.clientHeight;
  // 优先量纸面元素的真实渲染尺寸（getBoundingClientRect 已含 scale，不含平移）：
  // 不再按宽高比推算 letterbox——推算与真实渲染有出入时，拖拽边界会算错（表现为拖不到最下面）
  const paper = paperRef.value;
  let drawnW: number;
  let drawnH: number;
  if (paper) {
    const rect = paper.getBoundingClientRect();
    drawnW = rect.width;
    drawnH = rect.height;
  } else {
    const aspect = view.width / view.height;
    drawnW = Math.min(boxW, boxH * aspect) * zoom.value;
    drawnH = Math.min(boxH, boxW / aspect) * zoom.value;
  }
  // 随意拖动：图纸中心可在整个视口范围内游走，只保证至少 120px 还留在窗口内（拖得回来）
  const limitX = Math.max(0, drawnW / 2 + boxW / 2 - 120);
  const limitY = Math.max(0, drawnH / 2 + boxH / 2 - 120);
  pan.x = Math.max(-limitX, Math.min(limitX, pan.x));
  pan.y = Math.max(-limitY, Math.min(limitY, pan.y));
}

function clampZoomValue(nextZoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
}

function setZoom(nextZoom: number): void {
  zoom.value = clampZoomValue(nextZoom);
  clampPan();
}

function zoomBy(delta: number): void {
  setZoom(zoom.value + delta);
}

function resetView(): void {
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
  viewportRef.value?.focus();
}

function onWheel(event: WheelEvent): void {
  const viewport = viewportRef.value;
  const previous = zoom.value;
  zoomBy(event.deltaY > 0 ? -0.25 : 0.25);
  if (!viewport || zoom.value === previous) return;
  // 以光标为锚点缩放：光标下的图纸点保持不动（放大哪就看哪）
  const rect = viewport.getBoundingClientRect();
  const cursorX = event.clientX - rect.left - viewport.clientWidth / 2;
  const cursorY = event.clientY - rect.top - viewport.clientHeight / 2;
  const ratio = zoom.value / previous;
  pan.x = cursorX - (cursorX - pan.x) * ratio;
  pan.y = cursorY - (cursorY - pan.y) * ratio;
  clampPan();
}

function startPan(event: PointerEvent): void {
  dragging.value = true;
  dragStart = {
    x: event.clientX,
    y: event.clientY,
    panX: pan.x,
    panY: pan.y,
    moved: false,
  };
  // 不用 setPointerCapture（会吞掉 SVG 的 click，导致编辑失效），改用 window 监听
  window.addEventListener('pointermove', onWindowPanMove);
  window.addEventListener('pointerup', onWindowPanUp, { once: true });
}

function startMarquee(event: PointerEvent): void {
  const point = planPoint(event);
  marquee.value = {
    pointerId: event.pointerId,
    start: { ...point },
    current: { ...point },
    additive: event.shiftKey || event.ctrlKey || event.metaKey,
    screenStartX: event.clientX,
    screenStartY: event.clientY,
    moved: false,
  };
  dragStart = null;
  dragging.value = false;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  window.addEventListener('pointermove', onWindowPanMove);
  window.addEventListener('pointerup', onWindowPanUp, { once: true });
  event.preventDefault();
}

function onPointerDown(event: PointerEvent): void {
  viewportRef.value?.focus({ preventScroll: true });
  if (pinchGesture || touchGestureLocked) return;
  const panRequested = event.button === 1 || (event.button === 0 && spacePressed.value);
  if (panRequested) {
    startPan(event);
    event.preventDefault();
    return;
  }
  if (event.button !== 0) return;
  if (props.editMode && props.tool === 'select') {
    startMarquee(event);
    return;
  }
  if (!props.editMode) startPan(event);
}

function segmentIntersectsWorldRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const ratio = q / p;
    if (p < 0) t0 = Math.max(t0, ratio);
    else t1 = Math.min(t1, ratio);
    if (t0 > t1) return false;
  }
  return true;
}

function finishMarquee(box: NonNullable<typeof marquee.value>): void {
  const minX = Math.min(box.start.x, box.current.x);
  const maxX = Math.max(box.start.x, box.current.x);
  const minY = Math.min(box.start.y, box.current.y);
  const maxY = Math.max(box.start.y, box.current.y);
  const hits = planWalls(props.floor)
    .filter((wall) => segmentIntersectsWorldRect(
      wall.x1, wall.y1, wall.x2, wall.y2,
      minX, minY, maxX, maxY,
    ))
    .map((wall) => wall.id);
  const ids = box.additive
    ? [...new Set([...selectedWallIds.value, ...hits])]
    : hits;
  selectedWallIds.value = ids;
  if (ids.length) {
    selected.value = { kind: 'wall', id: ids[0] };
    emit('pick', 'wall', ids[0]);
  } else if (!box.additive) {
    selected.value = null;
  }
  notifySelectionChange();
  suppressNextClick();
}

function onWindowPanMove(event: PointerEvent): void {
  onPointerMove(event);
}

function onWindowPanUp(event: PointerEvent): void {
  window.removeEventListener('pointermove', onWindowPanMove);
  onPointerUp(event);
}

function onPointerMove(event: PointerEvent): void {
  if (marquee.value) {
    if (event.pointerId !== marquee.value.pointerId) return;
    const point = planPoint(event);
    marquee.value.current = point;
    marquee.value.moved = marquee.value.moved
      || Math.abs(event.clientX - marquee.value.screenStartX) + Math.abs(event.clientY - marquee.value.screenStartY) > 4;
    return;
  }
  if (!dragStart) return;
  const dx = event.clientX - dragStart.x;
  const dy = event.clientY - dragStart.y;
  dragStart.moved = dragStart.moved || Math.abs(dx) + Math.abs(dy) > 3;
  pan.x = dragStart.panX + dx;
  pan.y = dragStart.panY + dy;
  clampPan();
}

function onPointerUp(event: PointerEvent): void {
  if (marquee.value) {
    const box = marquee.value;
    if (event.pointerId !== box.pointerId) return;
    marquee.value = null;
    dragging.value = false;
    window.removeEventListener('pointermove', onWindowPanMove);
    if (box.moved) finishMarquee(box);
    else {
      selectedWallIds.value = [];
      selected.value = null;
      notifySelectionChange();
    }
    return;
  }
  if (!dragStart) return;
  if (dragStart.moved) suppressNextClick();
  else suppressClick = false;
  dragStart = null;
  dragging.value = false;
}

function cancelPanDrag(): void {
  if (!dragStart && !marquee.value) return;
  dragStart = null;
  marquee.value = null;
  dragging.value = false;
  window.removeEventListener('pointermove', onWindowPanMove);
  window.removeEventListener('pointerup', onWindowPanUp);
}

function cancelSinglePointerDragForGesture(): void {
  cancelPanDrag();
  window.removeEventListener('pointermove', onPlanObjectDragMove);
  window.removeEventListener('pointerup', onPlanObjectDragEnd);
  const wallMoved = wallDrag2D?.moved;
  const openingMoved = openingDrag2D?.moved;
  const furnitureMoved = furnitureDrag2D?.moved;
  wallDrag2D = null;
  openingDrag2D = null;
  furnitureDrag2D = null;
  if (wallMoved) emit('edited', '墙体拖动已结束，已切换为双指缩放');
  else if (openingMoved || furnitureMoved) emit('edited', '对象拖动已结束，已切换为双指缩放');
}

function beginPinchGesture(pointerA: number, pointerB: number): void {
  const a = activeTouches.get(pointerA);
  const b = activeTouches.get(pointerB);
  const viewport = viewportRef.value;
  if (!a || !b || !viewport) return;
  const rect = viewport.getBoundingClientRect();
  pinchGesture = {
    pointerA,
    pointerB,
    startDistance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    startMidX: (a.x + b.x) / 2 - rect.left - viewport.clientWidth / 2,
    startMidY: (a.y + b.y) / 2 - rect.top - viewport.clientHeight / 2,
    startZoom: zoom.value,
    startPanX: pan.x,
    startPanY: pan.y,
  };
}

function updatePinchGesture(): void {
  const gesture = pinchGesture;
  const viewport = viewportRef.value;
  const a = gesture ? activeTouches.get(gesture.pointerA) : null;
  const b = gesture ? activeTouches.get(gesture.pointerB) : null;
  if (!gesture || !viewport || !a || !b) return;
  const rect = viewport.getBoundingClientRect();
  const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const midX = (a.x + b.x) / 2 - rect.left - viewport.clientWidth / 2;
  const midY = (a.y + b.y) / 2 - rect.top - viewport.clientHeight / 2;
  const nextZoom = clampZoomValue(gesture.startZoom * (distance / gesture.startDistance));
  const ratio = nextZoom / gesture.startZoom;
  zoom.value = nextZoom;
  pan.x = midX - (gesture.startMidX - gesture.startPanX) * ratio;
  pan.y = midY - (gesture.startMidY - gesture.startPanY) * ratio;
  clampPan();
}

function onGesturePointerDown(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return;
  activeTouches.set(event.pointerId, {
    x: event.clientX,
    y: event.clientY,
    startX: event.clientX,
    startY: event.clientY,
    target: event.target instanceof Element ? event.target : null,
    moved: false,
    canceledByGesture: touchGestureLocked,
  });
  if (activeTouches.size < 2) return;
  touchGestureLocked = true;
  for (const pointer of activeTouches.values()) pointer.canceledByGesture = true;
  cancelSinglePointerDragForGesture();
  const ids = [...activeTouches.keys()].slice(0, 2);
  const viewport = viewportRef.value;
  for (const id of ids) {
    try { viewport?.setPointerCapture(id); } catch { /* 某些 WebView 对多指 capture 抛错，窗口监听仍可工作。 */ }
  }
  beginPinchGesture(ids[0], ids[1]);
  event.preventDefault();
}

function onGesturePointerMove(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return;
  const pointer = activeTouches.get(event.pointerId);
  if (!pointer) return;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > 5) pointer.moved = true;
  if (touchGestureLocked && pinchGesture) {
    event.preventDefault();
    updatePinchGesture();
  }
}

function onGesturePointerUp(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return;
  const pointer = activeTouches.get(event.pointerId);
  if (!pointer) return;
  const wasMultiTouch = touchGestureLocked || pointer.canceledByGesture;
  activeTouches.delete(event.pointerId);
  if (wasMultiTouch) {
    pinchGesture = null;
    if (activeTouches.size >= 2) {
      const ids = [...activeTouches.keys()].slice(0, 2);
      beginPinchGesture(ids[0], ids[1]);
    } else if (activeTouches.size === 0) {
      touchGestureLocked = false;
    }
    return;
  }
  if (!pointer.moved && pointer.target) {
    const now = Date.now();
    if (
      lastTouchTap
      && now - lastTouchTap.time <= 360
      && Math.hypot(pointer.x - lastTouchTap.x, pointer.y - lastTouchTap.y) <= 28
    ) {
      lastTouchTap = null;
      const target = pointer.target || document.elementFromPoint(pointer.x, pointer.y);
      suppressNextClick();
      lastTouchEditAt = Date.now();
      requestEditAt(target);
    } else {
      lastTouchTap = { time: now, x: pointer.x, y: pointer.y };
    }
  }
}

function onGesturePointerCancel(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return;
  activeTouches.delete(event.pointerId);
  pinchGesture = null;
  if (activeTouches.size === 0) touchGestureLocked = false;
}

function onWindowSpaceDown(event: KeyboardEvent): void {
  if (event.code !== 'Space') return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('input,textarea,select,button,[contenteditable="true"]')) return;
  spacePressed.value = true;
}

function onWindowSpaceUp(event: KeyboardEvent): void {
  if (event.code === 'Space') spacePressed.value = false;
}

function resetSpacePan(): void {
  spacePressed.value = false;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.code === 'Space') {
    spacePressed.value = true;
    event.preventDefault();
    return;
  }
  if (event.key === 'Escape') {
    if (marquee.value || drawing.value) {
      cancelDrawing();
      cancelPanDrag();
    } else if (props.editMode) {
      selected.value = null;
      selectedWallIds.value = [];
      notifySelectionChange();
      emit('exit-edit');
    } else {
      selected.value = null;
      selectedWallIds.value = [];
      notifySelectionChange();
    }
    event.preventDefault();
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    deleteSelection();
    event.preventDefault();
    return;
  }
  const panStep = event.shiftKey ? 48 : 20;
  if (event.key === '+' || event.key === '=') zoomBy(0.25);
  else if (event.key === '-') zoomBy(-0.25);
  else if (event.key === '0') resetView();
  else if (
    props.editMode
    && selected.value
    && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
  ) {
    const step = event.shiftKey ? 10 : 50;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
    if (nudgeSelection(dx, dy)) event.preventDefault();
  }
  else if (zoom.value > 1 && event.key === 'ArrowLeft') pan.x += panStep;
  else if (zoom.value > 1 && event.key === 'ArrowRight') pan.x -= panStep;
  else if (zoom.value > 1 && event.key === 'ArrowUp') pan.y += panStep;
  else if (zoom.value > 1 && event.key === 'ArrowDown') pan.y -= panStep;
  else return;
  event.preventDefault();
  clampPan();
}

function chooseRoom(roomId: string): void {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  // 编辑工具激活时，点击留给工具使用
  if (props.tool !== 'select') return;
  emit('select-room', roomId);
}

watch(() => props.floor, () => {
  cancelPanDrag();
  cancelDrawing();
  selected.value = null;
  selectedWallIds.value = [];
  notifySelectionChange();
  resetView();
});

watch(
  () => props.editMode,
  (editing) => {
    if (editing) return;
    cancelPanDrag();
    window.removeEventListener('pointermove', onPlanObjectDragMove);
    window.removeEventListener('pointerup', onPlanObjectDragEnd);
    wallDrag2D = null;
    openingDrag2D = null;
    furnitureDrag2D = null;
    activeTouches.clear();
    pinchGesture = null;
    touchGestureLocked = false;
    selected.value = null;
    selectedWallIds.value = [];
    notifySelectionChange();
  },
);

/**
 * 外部定位（质量复核 → 编辑器跳转）：选中某面墙 / 某个门窗并高亮。
 * 视图已 fit 整层，高亮叠加层不依赖 tool，故直接设置 selected 即可。
 */
function focusTarget(kind: 'wall' | 'opening' | 'furniture', id: string): void {
  const exists = kind === 'wall'
    ? planWalls(props.floor).some((item) => item.id === id)
    : kind === 'opening'
      ? planOpenings(props.floor).some((item) => item.id === id)
      : furnitureItems(props.floor).some((item) => item.id === id);
  if (!exists) return;
  selected.value = { kind, id };
  selectedWallIds.value = kind === 'wall' ? [id] : [];
  notifySelectionChange();
}

const SVG_EXPORT_STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant-numeric',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'paint-order',
  'vector-effect',
  'visibility',
  'display',
  'shape-rendering',
] as const;

/**
 * 导出当前真正渲染出来的平面线稿，而不是简化版 createPlanSvg。
 * SVG 单独打开时拿不到 Vue scoped CSS，因此把浏览器计算后的表现属性内联到克隆节点。
 */
function styledSvgClone(source: SVGSVGElement): SVGSVGElement {
  const clone = source.cloneNode(true) as SVGSVGElement;
  const originals = [source, ...source.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  for (let index = 0; index < originals.length; index += 1) {
    const original = originals[index];
    const copy = copies[index];
    if (!(original instanceof Element) || !(copy instanceof Element)) continue;
    const computed = getComputedStyle(original);
    const declarations = SVG_EXPORT_STYLE_PROPS
      .map((prop) => {
        const value = computed.getPropertyValue(prop);
        return value ? `${prop}:${value}` : '';
      })
      .filter(Boolean)
      .join(';');
    if (declarations) {
      const previous = copy.getAttribute('style');
      copy.setAttribute('style', `${previous ? `${previous};` : ''}${declarations}`);
    }
  }
  return clone;
}

const PLAN_ANNOTATION_SELECTORS = [
  '.plan-hits',
  '.plan-selection',
  '.plan-marquee',
  '.plan-outline-handles',
  '.plan-draw-preview',
  '.plan-furniture-name',
  '.plan-room-name',
  '.plan-room-area',
  '.plan-opening-codes',
  '.plan-axis',
  '.plan-dimensions',
  '.plan-schedule',
  '.plan-titleblock',
  '.plan-underlay',
].join(',');

function stripPlanAnnotations(clone: SVGSVGElement, options: { keepRoomNames?: boolean } = {}): void {
  const keepNode = (node: Element) => !!options.keepRoomNames && node.classList.contains('plan-room-name');
  clone.querySelectorAll(PLAN_ANNOTATION_SELECTORS).forEach((node) => {
    if (!keepNode(node)) node.remove();
  });
  clone.querySelectorAll('text').forEach((node) => {
    if (!keepNode(node)) node.remove();
  });
}

function squareGeometryViewBox(source: SVGSVGElement): { value: string; x: number; y: number; side: number } {
  const [x = 0, y = 0, rawWidth = 1600, rawHeight = 1000] = (source.getAttribute('viewBox') || '0 0 1600 1000')
    .trim()
    .split(/\s+/)
    .map(Number);
  const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1600;
  const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 1000;
  const side = Math.max(width, height, 1);
  const minX = (Number.isFinite(x) ? x : 0) - (side - width) / 2;
  const minY = (Number.isFinite(y) ? y : 0) - (side - height) / 2;
  return { value: `${minX} ${minY} ${side} ${side}`, x: minX, y: minY, side };
}

function finalizeGeometrySvg(
  clone: SVGSVGElement,
  square: { value: string },
  options: { background?: string } = {},
): string {
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('viewBox', square.value);
  clone.setAttribute('width', '1024');
  clone.setAttribute('height', '1024');
  clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  if (options.background) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const [x, y, side] = square.value.split(/\s+/).map(Number);
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(side));
    rect.setAttribute('height', String(side));
    rect.setAttribute('fill', options.background);
    clone.insertBefore(rect, clone.firstChild);
  }
  return new XMLSerializer().serializeToString(clone);
}

function keepOnlyPlanGroups(clone: SVGSVGElement, selectors: string[]): void {
  const selector = selectors.join(',');
  for (const child of Array.from(clone.children)) {
    if (child.tagName.toLowerCase() === 'title') {
      child.remove();
      continue;
    }
    if (!selector || !child.matches(selector)) child.remove();
  }
}

function paintMaskTree(clone: SVGSVGElement, options: { fill: string; stroke: string }): void {
  clone.querySelectorAll('*').forEach((node) => {
    if (node.tagName.toLowerCase() === 'text') {
      node.remove();
      return;
    }
    const element = node as SVGElement;
    element.style.setProperty('fill', options.fill, 'important');
    element.style.setProperty('stroke', options.stroke, 'important');
    element.style.setProperty('fill-opacity', '1', 'important');
    element.style.setProperty('stroke-opacity', '1', 'important');
    element.style.setProperty('opacity', '1', 'important');
  });
}

function captureSvg(): string {
  const source = sheetRef.value;
  if (!source) return '';
  const clone = styledSvgClone(source);
  clone.querySelectorAll(
    '.plan-hits,.plan-selection,.plan-marquee,.plan-outline-handles,.plan-draw-preview,.plan-furniture-name',
  ).forEach((node) => node.remove());
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const viewBox = (source.getAttribute('viewBox') || '0 0 1600 1000').trim().split(/\s+/).map(Number);
  const width = Number.isFinite(viewBox[2]) && viewBox[2] > 0 ? viewBox[2] : 1600;
  const height = Number.isFinite(viewBox[3]) && viewBox[3] > 0 ? viewBox[3] : 1000;
  const exportWidth = 2000;
  clone.setAttribute('width', String(exportWidth));
  clone.setAttribute('height', String(Math.max(1, Math.round(exportWidth * height / width))));
  return new XMLSerializer().serializeToString(clone);
}

/**
 * 路径 B：从当前渲染平面导出结构化几何资产。
 * 去标注直接用 SVG 矢量确定性裁剪，不靠 OCR 或位图颜色阈值；
 * clean/overlay/各 mask 使用同一个 1024×1024 方形 viewBox，保证后续像素对齐。
 */
function captureGeometryAssets(): PlanGeometryAssets | null {
  const source = sheetRef.value;
  if (!source) return null;
  const square = squareGeometryViewBox(source);

  const cleanPlan = styledSvgClone(source);
  // 模型参考图保留房间名、房间底色、家具与墙门窗；只去掉轴号/轴线、尺寸链、门窗编号、房间面积、图签和家具名。
  stripPlanAnnotations(cleanPlan, { keepRoomNames: true });
  const cleanPlanSvg = finalizeGeometrySvg(cleanPlan, square, { background: '#ffffff' });

  const linework = styledSvgClone(source);
  stripPlanAnnotations(linework);
  keepOnlyPlanGroups(linework, ['.plan-walls', '.plan-jambs', '.plan-windows', '.plan-doors']);
  linework.querySelectorAll('*').forEach((node) => {
    (node as SVGElement).style.setProperty('fill', 'none', 'important');
  });
  const lineworkSvg = finalizeGeometrySvg(linework, square, { background: '#ffffff' });

  const overlay = styledSvgClone(source);
  stripPlanAnnotations(overlay);
  keepOnlyPlanGroups(overlay, [
    '.plan-furniture',
    '.plan-walls',
    '.plan-jambs',
    '.plan-windows',
    '.plan-doors',
    '.plan-stair',
  ]);
  overlay.querySelectorAll('.plan-furniture *').forEach((node) => {
    const element = node as SVGElement;
    element.style.setProperty('fill', 'none', 'important');
  });
  const overlaySvg = finalizeGeometrySvg(overlay, square);

  const wallMask = styledSvgClone(source);
  stripPlanAnnotations(wallMask);
  keepOnlyPlanGroups(wallMask, ['.plan-walls', '.plan-jambs']);
  paintMaskTree(wallMask, { fill: 'none', stroke: '#ffffff' });
  const wallMaskSvg = finalizeGeometrySvg(wallMask, square, { background: '#000000' });

  const openingMask = styledSvgClone(source);
  stripPlanAnnotations(openingMask);
  keepOnlyPlanGroups(openingMask, ['.plan-windows', '.plan-doors']);
  paintMaskTree(openingMask, { fill: 'none', stroke: '#ffffff' });
  const openingMaskSvg = finalizeGeometrySvg(openingMask, square, { background: '#000000' });

  const furnitureMask = styledSvgClone(source);
  stripPlanAnnotations(furnitureMask);
  keepOnlyPlanGroups(furnitureMask, ['.plan-furniture']);
  paintMaskTree(furnitureMask, { fill: '#ffffff', stroke: '#ffffff' });
  const furnitureMaskSvg = finalizeGeometrySvg(furnitureMask, square, { background: '#000000' });

  const roomMaskPalette: Record<string, string> = {};
  const roomMask = styledSvgClone(source);
  stripPlanAnnotations(roomMask);
  keepOnlyPlanGroups(roomMask, ['.plan-room']);
  const roomGroups = Array.from(roomMask.querySelectorAll('.plan-room'));
  roomGroups.forEach((group, index) => {
    const roomId = group.getAttribute('data-room-id') || `room-${index}`;
    const color = geometryRoomColor(index);
    roomMaskPalette[roomId] = color;
    group.querySelectorAll('*').forEach((node) => {
      const element = node as SVGElement;
      element.style.setProperty('fill', color, 'important');
      element.style.setProperty('stroke', 'none', 'important');
      element.style.setProperty('fill-opacity', '1', 'important');
      element.style.setProperty('opacity', '1', 'important');
    });
  });
  const roomMaskSvg = finalizeGeometrySvg(roomMask, square, { background: '#000000' });

  const contourMask = styledSvgClone(source);
  stripPlanAnnotations(contourMask);
  keepOnlyPlanGroups(contourMask, ['.plan-room']);
  contourMask.querySelectorAll('.plan-room *').forEach((node) => {
    const element = node as SVGElement;
    element.style.setProperty('fill', '#ffffff', 'important');
    element.style.setProperty('stroke', 'none', 'important');
    element.style.setProperty('fill-opacity', '1', 'important');
    element.style.setProperty('opacity', '1', 'important');
  });
  const contourMaskSvg = finalizeGeometrySvg(contourMask, square, { background: '#000000' });

  return {
    lineworkSvg,
    cleanPlanSvg,
    overlaySvg,
    wallMaskSvg,
    openingMaskSvg,
    roomMaskSvg,
    contourMaskSvg,
    furnitureMaskSvg,
    roomMaskPalette,
  };
}

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onWindowOutlineResizeMove);
  window.removeEventListener('pointerup', onWindowOutlineResizeUp);
  window.removeEventListener('pointermove', onPlanObjectDragMove);
  window.removeEventListener('pointerup', onPlanObjectDragEnd);
  window.removeEventListener('pointermove', onWindowPanMove);
  window.removeEventListener('pointerup', onWindowPanUp);
  window.removeEventListener('keydown', onWindowSpaceDown);
  window.removeEventListener('keyup', onWindowSpaceUp);
  window.removeEventListener('blur', resetSpacePan);
  activeTouches.clear();
  pinchGesture = null;
  touchGestureLocked = false;
  if (suppressClickTimer != null) window.clearTimeout(suppressClickTimer);
});

defineExpose({ resetView, focusTarget, deleteSelection, nudgeSelection, captureSvg, captureGeometryAssets });
</script>

<style scoped>
.design-plan {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--color-text);
  background: var(--color-surface);
}

.plan-head {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
  justify-content: flex-start;
  border-bottom: 1px solid var(--color-border);
}

.plan-head > div:first-child {
  flex: 1 1 auto;
  min-width: 0;
}

.plan-head > div:first-child span,
.plan-head > div:first-child strong,
.plan-head > div:first-child small {
  white-space: nowrap;
}

.plan-head span,
.plan-head strong,
.plan-head small {
  display: inline;
}

.plan-head span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.plan-head strong {
  margin: 0 8px;
  font-size: var(--font-size-sm);
}

.plan-head small {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.plan-outline {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.plan-outline label {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.plan-outline label span {
  color: var(--color-text-tertiary);
  font-family: var(--font-body);
  font-size: 10px;
}

.plan-outline input {
  width: 70px;
  height: 27px;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: 10px;
}

.plan-outline button {
  height: 27px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--color-primary-ring);
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 10px;
  cursor: pointer;
}

.plan-outline button:disabled {
  cursor: not-allowed;
  opacity: .48;
}

.plan-multi-count {
  flex: none;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 34%, var(--color-border));
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-family: var(--font-mono);
  font-size: 10px;
  white-space: nowrap;
}

.plan-edit-hint {
  flex: none;
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}

.plan-edit-done {
  flex: none;
  height: 29px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  border: 1px solid var(--color-primary-ring);
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.plan-edit-done:hover,
.plan-edit-done:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.plan-outline input:focus-visible,
.plan-outline button:focus-visible {
  outline: 2px solid var(--color-primary-ring);
  outline-offset: 1px;
}

.plan-zoom {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.plan-drawmode {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.plan-drawmode button {
  height: 27px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  cursor: pointer;
}

.plan-drawmode button:hover,
.plan-drawmode button:focus-visible {
  color: var(--color-primary);
  outline: none;
}

.plan-drawmode button.active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.plan-face-select {
  height: 27px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 10px;
}

.plan-zoom button {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  cursor: pointer;
}

.plan-zoom button:hover,
.plan-zoom button:focus-visible {
  color: var(--color-primary);
  background: var(--color-surface);
  outline: none;
}

.plan-zoom output {
  min-width: 42px;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 10px;
  text-align: center;
}

.plan-viewport {
  position: relative;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  touch-action: none;
  background-color: color-mix(in srgb, var(--color-bg) 84%, white);
  outline: none;
}

/* 立面 / 剖面 / 轴测线稿：给可编辑画布铺白底，避免 meet 留白处透出深色看起来像黑块 */
.plan-editable-line {
  width: 100%;
  height: 100%;
  background: var(--color-surface);
}

.plan-editable-line :deep(.ela-canvas) {
  background: var(--color-surface);
}

.plan-viewport:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary-ring);
}

.plan-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(color-mix(in srgb, var(--color-border) 55%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--color-border) 55%, transparent) 1px, transparent 1px);
  background-size: 24px 24px;
}

.plan-transform {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  transform-origin: center;
  transition: transform 120ms var(--ease-standard);
  will-change: transform;
}

.is-dragging .plan-transform {
  transition: none;
}

.plan-sheet {
  /* 撑满视口、viewBox meet 自动留白：整张图永远完整可见，四周边距即留白 */
  width: 100%;
  height: 100%;
  overflow: visible;
  filter: drop-shadow(0 12px 24px color-mix(in srgb, var(--color-text) 12%, transparent));
}

.plan-paper {
  fill: var(--color-surface);
}

.plan-underlay {
  pointer-events: none;
  user-select: none;
}

.plan-sheet.has-underlay .plan-paper {
  fill: #ffffff;
}

.plan-room-bg {
  stroke: none;
  transition: fill 120ms var(--ease-standard);
}

.plan-sheet.has-underlay .plan-room-bg {
  fill-opacity: 0.12;
}

.plan-walls,
.plan-jambs,
.plan-windows,
.plan-doors,
.plan-opening-codes,
.plan-stair,
.plan-axis,
.plan-dimensions,
.plan-schedule,
.plan-selection,
.plan-marquee,
.plan-titleblock,
.plan-draw-preview {
  pointer-events: none;
}

.plan-room {
  cursor: pointer;
  outline: none;
}

.plan-room:hover .plan-room-bg,
.plan-room:focus-visible .plan-room-bg {
  fill: color-mix(in srgb, var(--color-primary-soft) 76%, white);
}

.plan-room.is-selected .plan-room-bg {
  fill: color-mix(in srgb, var(--color-primary-soft) 84%, white);
}

.plan-room-name {
  fill: var(--color-text);
  font-family: var(--font-body);
  font-size: 480px;
  font-weight: 600;
  pointer-events: all;
  cursor: pointer;
}

.plan-room-area {
  fill: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 320px;
  pointer-events: none;
  /* 默认隐藏：悬停房间 / 选中时才显示（不再常驻盖住图纸细节） */
  opacity: 0;
  transition: opacity 120ms var(--ease-standard);
}

.plan-room:hover .plan-room-area,
.plan-room.is-selected .plan-room-area {
  opacity: 1;
}

.plan-walls line {
  stroke: var(--color-text);
  stroke-width: 28;
  stroke-linecap: butt;
}

.plan-jambs line {
  stroke: var(--color-text);
  stroke-width: 12;
}

.plan-windows line {
  stroke: var(--color-text-secondary);
  stroke-width: 14;
}

.plan-draw-preview {
  fill: none;
  stroke: var(--color-primary);
  stroke-width: 16;
  stroke-dasharray: 120 80;
}

.plan-draw-preview circle {
  fill: var(--color-primary);
  stroke: none;
}

.plan-hits .plan-hit {
  fill: none;
  stroke: transparent;
  cursor: pointer;
  pointer-events: stroke;
}

.plan-hits .plan-hit-wall {
  stroke-width: 420;
  cursor: move;
}

.plan-hits .plan-hit-opening {
  stroke-width: 300;
}

.plan-selection {
  fill: color-mix(in srgb, var(--color-primary) 14%, transparent);
  stroke: var(--color-primary);
  stroke-width: 18;
  pointer-events: none;
}

.plan-selection rect {
  fill: none;
}

.plan-marquee {
  fill: color-mix(in srgb, var(--color-primary) 12%, transparent);
  stroke: var(--color-primary);
  stroke-width: 18;
  stroke-dasharray: 90 50;
  vector-effect: non-scaling-stroke;
  animation: plan-marquee-dash 900ms linear infinite;
}

@keyframes plan-marquee-dash {
  to {
    stroke-dashoffset: -28;
  }
}

.plan-outline-handle {
  fill: var(--color-primary);
  stroke: var(--color-surface);
  stroke-width: 40;
  cursor: ew-resize;
  pointer-events: all;
}

.plan-outline-handle.is-depth {
  cursor: ns-resize;
}

.plan-outline-handle:hover,
.plan-outline-handle:focus-visible {
  fill: var(--color-primary-hover, var(--color-primary));
  stroke-width: 60;
}

.plan-sheet.is-editing {
  cursor: crosshair;
}

.plan-doors {
  fill: none;
  stroke: var(--color-text-secondary);
  stroke-width: 14;
}

.plan-doors path {
  stroke-width: 10;
  stroke-dasharray: 60 40;
}

.plan-opening-codes text {
  fill: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 280px;
  paint-order: stroke;
  stroke: var(--color-surface);
  stroke-width: 60;
}

.plan-stair {
  fill: none;
  stroke: var(--color-text-secondary);
  stroke-width: 10;
}

.plan-stair-label {
  fill: var(--color-text-secondary);
  font-family: var(--font-body);
  font-size: 300px;
}

.plan-schedule rect,
.plan-schedule line {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 8;
}

.plan-schedule-title {
  fill: var(--color-text-secondary);
  font-family: var(--font-body);
  font-size: 150px;
}

.plan-schedule-cell {
  fill: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 120px;
}

.plan-furniture {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 10;
}

/* 空心描边导致点击只命中边线：填充透明 + pointer-events:all，点家具内部即可选中/拖拽 */
.plan-furniture [data-furn-id] {
  fill: rgba(0, 0, 0, 0.001);
  pointer-events: all;
  cursor: move;
}

.plan-furniture [data-furn-id].is-kind-seating {
  fill: rgba(219, 234, 254, 0.58);
}

.plan-furniture [data-furn-id].is-kind-bed {
  fill: rgba(254, 226, 226, 0.58);
}

.plan-furniture [data-furn-id].is-kind-table {
  fill: rgba(254, 243, 199, 0.68);
}

.plan-furniture [data-furn-id].is-kind-cabinet {
  fill: rgba(220, 252, 231, 0.58);
}

.plan-furniture [data-furn-id].is-kind-appliance {
  fill: rgba(224, 231, 255, 0.62);
}

.plan-furniture [data-furn-id].is-kind-sanitary {
  fill: rgba(207, 250, 254, 0.62);
}

.plan-furniture [data-furn-id].is-kind-decor {
  fill: rgba(220, 252, 231, 0.72);
}

.plan-furniture [data-furn-id].is-kind-tv,
.plan-furniture [data-furn-id].is-kind-aircon {
  fill: rgba(226, 232, 240, 0.72);
}

.plan-furn-detail-group {
  pointer-events: none;
}

.plan-furniture .plan-furn-detail {
  fill: none;
  stroke: #667085;
  stroke-width: 9;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.plan-furniture .plan-furn-soft {
  fill: rgba(255, 255, 255, 0.62);
  stroke: #667085;
  stroke-width: 8;
  pointer-events: none;
}

.plan-furn-item.is-selected [data-furn-id] {
  fill: rgba(59, 130, 246, 0.08);
  stroke: var(--color-primary);
  stroke-width: 16;
}

.plan-furniture .is-invalid {
  stroke: #d2543e;
  stroke-width: 14;
}

.plan-furniture-name {
  fill: var(--color-text-tertiary);
  font-family: var(--font-body);
  font-size: 190px;
  pointer-events: none;
  /* 默认隐藏：悬停家具 / 选中时才显示（家具名常驻会把图纸细节全盖住） */
  opacity: 0;
  transition: opacity 120ms var(--ease-standard);
}

.plan-furn-item:hover .plan-furniture-name,
.plan-furn-item.is-selected .plan-furniture-name {
  opacity: 1;
}

.plan-axis line {
  stroke: color-mix(in srgb, var(--color-primary) 55%, transparent);
  stroke-width: 8;
}

.plan-axis-bubble {
  fill: var(--color-surface);
  stroke: var(--color-primary);
  stroke-width: 10;
}

.plan-axis-key {
  fill: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 380px;
}

.plan-dimensions line {
  stroke: var(--color-text-tertiary);
  stroke-width: 8;
}

.plan-dimensions text {
  fill: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 300px;
}

.plan-titleblock rect {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 10;
}

.plan-title-field {
  fill: var(--color-text-secondary);
  font-family: var(--font-body);
  font-size: 110px;
}

.plan-focus-ring {
  position: absolute;
  inset: var(--space-2);
  pointer-events: none;
  border: 1px solid color-mix(in srgb, var(--color-border) 76%, transparent);
  border-radius: var(--radius-sm);
}

.plan-viewport.is-browse-mode,
.plan-viewport.is-space-pan {
  cursor: grab;
}

.plan-viewport.is-dragging {
  cursor: grabbing;
}

.plan-viewport.is-browse-mode .plan-hit,
.plan-viewport.is-browse-mode .plan-room,
.plan-viewport.is-browse-mode .plan-room-name,
.plan-viewport.is-browse-mode .plan-furniture [data-furn-id] {
  cursor: grab;
}

.plan-viewport.is-browse-mode.is-dragging,
.plan-viewport.is-browse-mode.is-dragging * {
  cursor: grabbing;
}

.plan-viewport.is-edit-mode {
  cursor: crosshair;
}

.plan-viewport.is-marquee,
.plan-viewport.is-marquee * {
  cursor: crosshair;
}

@media (max-width: 820px) {
  .plan-head {
    flex-wrap: wrap;
  }

  .plan-outline {
    order: 3;
    margin-left: auto;
  }

  .plan-sheet {
    width: min(96%, 760px);
  }
}

@media (max-width: 560px) {
  .plan-head {
    padding: var(--space-2);
  }

  .plan-head small,
  .plan-axis {
    display: none;
  }

  .plan-outline {
    width: 100%;
    margin-left: 0;
  }

  .plan-outline label {
    flex: 1;
    min-width: 0;
  }

  .plan-outline input {
    width: 100%;
    min-width: 0;
  }
}
</style>
