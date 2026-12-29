<template>
  <div class="cad-manual">
    <aside class="cad-side cad-side--left" :class="{ 'is-open': leftOpen }">
      <header class="cad-side__head">
        <div>
          <strong>特征树</strong>
          <span>{{ document.features.length }} 个特征 · {{ isMeshOnly ? 'Mesh' : 'B-Rep' }} 重算</span>
        </div>
        <button type="button" title="收起特征树" aria-label="收起特征树" @click="leftOpen = false">
          <PanelLeftClose :size="15" />
        </button>
      </header>

      <div class="cad-side__scroll">
        <section class="cad-create">
          <div class="cad-section-title">
            <span>手动建模</span>
            <small>单位 mm</small>
          </div>
          <div class="cad-create-grid">
            <button
              v-for="item in createActions"
              :key="item.key"
              type="button"
              :disabled="(item.requiresSolid && !hasSolid) || (isMeshOnly && item.key !== 'import-stl')"
              :title="item.hint"
              @click="addFeature(item.key)"
            >
              <component :is="item.icon" :size="16" />
              <strong>{{ item.label }}</strong>
            </button>
          </div>
        </section>

        <section class="cad-tree-section">
          <div class="cad-section-title">
            <span>零件历史</span>
            <button
              v-if="rollbackFeatureId"
              type="button"
              class="cad-text-action"
              @click="rollbackFeatureId = ''"
            >
              返回末端
            </button>
          </div>
          <div v-if="!document.features.length" class="cad-empty">
            <strong>还没有特征</strong>
            <span>从上方选择矩形、圆或旋转体开始。</span>
          </div>
          <div v-else class="cad-tree">
            <div
              v-for="(feature, index) in document.features"
              :key="feature.id"
              class="cad-tree-row"
              :class="{
                'is-selected': selectedId === feature.id,
                'is-rolled-back': rollbackIndex === index,
                'is-after-rollback': rollbackIndex < index,
              }"
            >
              <button
                type="button"
                class="cad-tree-main"
                :title="describeCadFeature(feature)"
                @click="selectedId = feature.id"
              >
                <span class="cad-tree-index">{{ index + 1 }}</span>
                <span>
                  <strong>{{ feature.name }}</strong>
                  <small>{{ cadFeatureKindLabel(feature) }} · {{ describeCadFeature(feature) }}</small>
                </span>
              </button>
              <div class="cad-tree-actions">
                <button
                  type="button"
                  :title="rollbackFeatureId === feature.id ? '返回特征末端' : '只显示到此特征'"
                  :aria-label="rollbackFeatureId === feature.id ? '返回特征末端' : '回滚到此特征'"
                  @click="setRollback(feature.id)"
                >
                  <CornerDownLeft :size="12" />
                </button>
                <button
                  type="button"
                  title="上移特征"
                  aria-label="上移特征"
                  :disabled="index === 0"
                  @click="moveFeature(feature.id, -1)"
                >
                  <ArrowUp :size="12" />
                </button>
                <button
                  type="button"
                  title="下移特征"
                  aria-label="下移特征"
                  :disabled="index === document.features.length - 1"
                  @click="moveFeature(feature.id, 1)"
                >
                  <ArrowDown :size="12" />
                </button>
                <button
                  type="button"
                  title="删除特征"
                  aria-label="删除特征"
                  @click="deleteFeature(feature.id)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </aside>

    <main class="cad-stage-column">
      <div class="cad-stage-toolbar">
        <div class="cad-stage-toolbar__mobile">
          <button type="button" title="特征树" aria-label="打开特征树" @click="leftOpen = true">
            <PanelLeft :size="15" />
          </button>
          <button type="button" title="特征参数" aria-label="打开特征参数" @click="rightOpen = true">
            <PanelRight :size="15" />
          </button>
        </div>
        <div class="cad-toolbar-copy">
          <span class="cad-live-dot" />
          <strong>{{ selected?.name || '手动零件' }}</strong>
          <small v-if="rollbackFeatureId">回滚显示至 {{ rollbackFeatureId ? featureName(rollbackFeatureId) : '末端' }}</small>
          <small v-else>{{ isMeshOnly ? 'STL' : 'OCCT' }} · {{ payload?.triangleCount || 0 }} 面</small>
        </div>
        <div class="cad-toolbar-actions">
          <div class="cad-segment" role="group" aria-label="工作面">
            <button
              type="button"
              :class="{ active: workspaceMode === 'model' }"
              @click="workspaceMode = 'model'"
            >
              <Box :size="13" />建模
            </button>
            <button
              type="button"
              :class="{ active: workspaceMode === 'simulation' }"
              @click="workspaceMode = 'simulation'"
            >
              <Activity :size="13" />仿真
            </button>
          </div>
          <button v-if="edgeSelectMode" type="button" class="cad-edge-cancel" @click="cancelEdgeSelection">
            取消选边
          </button>
          <button v-if="workspaceMode === 'model'" type="button" title="撤销 (Ctrl+Z)" aria-label="撤销 (Ctrl+Z)" :disabled="!undoStack.length" @click="undo">
            <Undo2 :size="14" />
          </button>
          <button v-if="workspaceMode === 'model'" type="button" title="重做 (Ctrl+Y)" aria-label="重做 (Ctrl+Y)" :disabled="!redoStack.length" @click="redo">
            <Redo2 :size="14" />
          </button>
          <div v-if="workspaceMode === 'model'" class="cad-segment" role="group" aria-label="显示方式">
            <button type="button" :class="{ active: stageMode === 'solid' }" @click="stageMode = 'solid'">
              <Box :size="13" />实体
            </button>
            <button type="button" :class="{ active: stageMode === 'wire' }" @click="stageMode = 'wire'">
              <ScanLine :size="13" />线框
            </button>
          </div>
        </div>
      </div>

      <section class="cad-stage">
        <CadModelStage
          v-if="workspaceMode === 'model'"
          ref="modelStageRef"
          :payload="payload"
          :printer="printer"
          :display-mode="stageMode"
          :busy="building"
          :edge-select-mode="edgeSelectMode"
          @edge-select="handleEdgeSelect"
        />
        <FeaResultStage
          v-else
          :result="feaResult"
          :printer="printer"
        />
        <div v-if="workspaceMode === 'model' && kernelError" class="cad-kernel-error" role="alert">
          <AlertTriangle :size="15" />
          <div>
            <strong>{{ errorFeatureName ? `「${errorFeatureName}」重建失败` : 'CAD 内核重建失败' }}</strong>
            <span>{{ kernelError }}</span>
          </div>
        </div>
        <div v-if="workspaceMode === 'simulation' && simulationError" class="cad-kernel-error" role="alert">
          <AlertTriangle :size="15" />
          <div>
            <strong>结构求解失败</strong>
            <span>{{ simulationError }}</span>
          </div>
        </div>
        <div v-if="workspaceMode === 'model' && !kernelError && payload" class="cad-stage-facts">
          <span>{{ isMeshOnly ? 'STL MESH' : 'OCCT B-Rep' }}</span>
          <strong>{{ dimensionsLabel }}</strong>
        </div>
        <div v-if="workspaceMode === 'simulation' && feaResult" class="cad-stage-facts">
          <span>LINEAR FEA</span>
          <strong>{{ feaResult.maxVonMisesMpa.toFixed(2) }} MPa · {{ feaResult.maxDisplacementMm.toFixed(3) }} mm</strong>
        </div>
        <div v-if="workspaceMode === 'simulation' && !feaResult && !simulationError" class="cad-simulation-empty">
          <Activity :size="24" />
          <strong>设置材料、固定面与载荷</strong>
          <span>体积网格和线性静力结果会显示在这里。</span>
        </div>
      </section>
    </main>

    <aside class="cad-side cad-side--right" :class="{ 'is-open': rightOpen }">
      <header class="cad-side__head">
        <div>
          <strong>{{ workspaceMode === 'simulation' ? '结构仿真' : '特征参数' }}</strong>
          <span>{{ workspaceMode === 'simulation' ? '线性静力 · MPa / mm' : `${isMeshOnly ? 'Mesh' : 'B-Rep'} · mm` }}</span>
        </div>
        <button type="button" title="收起特征参数" aria-label="收起特征参数" @click="rightOpen = false">
          <PanelRightClose :size="15" />
        </button>
      </header>

      <div class="cad-side__scroll">
        <template v-if="workspaceMode === 'model'">
        <section v-if="selected" class="cad-inspector">
          <div class="cad-feature-heading">
            <span>{{ cadFeatureKindLabel(selected) }}</span>
            <input
              ref="featureNameInput"
              :value="selected.name"
              aria-label="特征名称"
              maxlength="36"
              @change="renameFeature"
            />
            <button
              v-if="selected.kind === 'extrude'"
              type="button"
              class="cad-edit-sketch"
              @click="sketchOpen = true"
            >
              <Square :size="13" />
              编辑二维草图
            </button>
          </div>

          <template v-if="selected.kind === 'extrude'">
            <label class="cad-field">
              <span>布尔方式</span>
              <select :value="selected.operation" @change="setExtrudeOperation">
                <option value="new">新实体</option>
                <option value="add">增料合并</option>
                <option value="cut">切除</option>
              </select>
            </label>
            <div class="cad-field-row">
              <label class="cad-field">
                <span>草图平面</span>
                <select :value="selected.plane" @change="setExtrudePlane">
                  <option value="XY">XY · 水平</option>
                  <option value="XZ">XZ · 前视</option>
                  <option value="YZ">YZ · 侧视</option>
                </select>
              </label>
              <label class="cad-field">
                <span>平面偏移</span>
                <div class="cad-input-unit">
                  <input :value="selected.offsetMm" type="number" step="1" @change="setExtrudeOffset" />
                  <i>mm</i>
                </div>
              </label>
            </div>
            <div class="cad-field-row">
              <label class="cad-field">
                <span>拉伸深度</span>
                <div class="cad-input-unit">
                  <input :value="selected.depthMm" type="number" min="0.01" step="1" @change="setExtrudeDepth" />
                  <i>mm</i>
                </div>
              </label>
              <label class="cad-field">
                <span>方向</span>
                <select :value="selected.direction" @change="setExtrudeDirection">
                  <option value="normal">平面正向</option>
                  <option value="reverse">平面反向</option>
                </select>
              </label>
            </div>

            <template v-if="selected.profile.kind === 'rectangle'">
              <div class="cad-field-row">
                <label class="cad-field">
                  <span>草图宽</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.widthMm" type="number" min="0.01" step="1" @change="setRectNumber('widthMm', $event)" />
                    <i>mm</i>
                  </div>
                </label>
                <label class="cad-field">
                  <span>草图高</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.heightMm" type="number" min="0.01" step="1" @change="setRectNumber('heightMm', $event)" />
                    <i>mm</i>
                  </div>
                </label>
              </div>
              <div class="cad-field-row">
                <label class="cad-field">
                  <span>中心 U</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.center[0]" type="number" step="1" @change="setProfileCenter(0, $event)" />
                    <i>mm</i>
                  </div>
                </label>
                <label class="cad-field">
                  <span>中心 V</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.center[1]" type="number" step="1" @change="setProfileCenter(1, $event)" />
                    <i>mm</i>
                  </div>
                </label>
              </div>
              <label class="cad-field">
                <span>草图圆角</span>
                <div class="cad-input-unit">
                  <input :value="selected.profile.cornerRadiusMm" type="number" min="0" step="0.5" @change="setRectNumber('cornerRadiusMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
            </template>

            <template v-else-if="selected.profile.kind === 'circle'">
              <label class="cad-field">
                <span>圆半径</span>
                <div class="cad-input-unit">
                  <input :value="selected.profile.radiusMm" type="number" min="0.01" step="0.5" @change="setCircleRadius" />
                  <i>mm</i>
                </div>
              </label>
              <div class="cad-field-row">
                <label class="cad-field">
                  <span>中心 U</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.center[0]" type="number" step="1" @change="setProfileCenter(0, $event)" />
                    <i>mm</i>
                  </div>
                </label>
                <label class="cad-field">
                  <span>中心 V</span>
                  <div class="cad-input-unit">
                    <input :value="selected.profile.center[1]" type="number" step="1" @change="setProfileCenter(1, $event)" />
                    <i>mm</i>
                  </div>
                </label>
              </div>
            </template>

            <template v-else>
              <div class="cad-profile-note">
                <span>闭合多边形</span>
                <strong>{{ selected.profile.points.length }} 个顶点</strong>
              </div>
            </template>
          </template>

          <template v-else-if="selected.kind === 'revolve'">
            <label class="cad-field">
              <span>布尔方式</span>
              <select :value="selected.operation" @change="setRevolveOperation">
                <option value="new">新实体</option>
                <option value="add">增料合并</option>
                <option value="cut">切除</option>
              </select>
            </label>
            <label class="cad-field">
              <span>旋转角度</span>
              <div class="cad-input-unit">
                <input :value="selected.angleDeg" type="number" min="1" max="360" step="5" @change="setRevolveAngle" />
                <i>°</i>
              </div>
            </label>
            <div class="cad-profile-points">
              <span>剖面点 · 半径 / 高度</span>
              <div v-for="(point, index) in selected.profile" :key="index">
                <b>{{ index + 1 }}</b>
                <input :value="point[0]" type="number" min="0" step="1" @change="setRevolvePoint(index, 0, $event)" />
                <input :value="point[1]" type="number" step="1" @change="setRevolvePoint(index, 1, $event)" />
              </div>
            </div>
          </template>

          <template v-else-if="selected.kind === 'fillet'">
            <label class="cad-field">
              <span>圆角半径</span>
              <div class="cad-input-unit">
                <input :value="selected.radiusMm" type="number" min="0.01" step="0.5" @change="setEdgeSize" />
                <i>mm</i>
              </div>
            </label>
            <label class="cad-field">
              <span>作用边</span>
              <select :value="selected.target" @change="setEdgeTarget">
                <option value="edge" :disabled="!selected.edgeId">单条边</option>
                <option value="vertical">竖直边</option>
                <option value="top">顶部边</option>
                <option value="bottom">底部边</option>
                <option value="all">全部边</option>
              </select>
            </label>
          </template>

          <template v-else-if="selected.kind === 'chamfer'">
            <label class="cad-field">
              <span>倒角距离</span>
              <div class="cad-input-unit">
                <input :value="selected.distanceMm" type="number" min="0.01" step="0.5" @change="setEdgeSize" />
                <i>mm</i>
              </div>
            </label>
            <label class="cad-field">
              <span>作用边</span>
              <select :value="selected.target" @change="setEdgeTarget">
                <option value="edge" :disabled="!selected.edgeId">单条边</option>
                <option value="vertical">竖直边</option>
                <option value="top">顶部边</option>
                <option value="bottom">底部边</option>
                <option value="all">全部边</option>
              </select>
            </label>
          </template>

          <template v-else-if="selected.kind === 'shell'">
            <label class="cad-field">
              <span>壳厚</span>
              <div class="cad-input-unit">
                <input :value="selected.thicknessMm" type="number" min="0.01" step="0.5" @change="setShellThickness" />
                <i>mm</i>
              </div>
            </label>
            <label class="cad-field">
              <span>开口面</span>
              <select :value="selected.openFace" @change="setShellFace">
                <option value="top">顶部</option>
                <option value="bottom">底部</option>
              </select>
            </label>
          </template>

          <template v-else-if="selected.kind === 'transform'">
            <div class="cad-section-title">
              <span>平移</span>
              <small>mm</small>
            </div>
            <div class="cad-transform-grid">
              <label class="cad-field">
                <span>X</span>
                <input :value="selected.translateMm[0]" type="number" step="1" @change="setTransformValue('translateMm', 0, $event)" />
              </label>
              <label class="cad-field">
                <span>Y</span>
                <input :value="selected.translateMm[1]" type="number" step="1" @change="setTransformValue('translateMm', 1, $event)" />
              </label>
              <label class="cad-field">
                <span>Z</span>
                <input :value="selected.translateMm[2]" type="number" step="1" @change="setTransformValue('translateMm', 2, $event)" />
              </label>
            </div>
            <div class="cad-section-title">
              <span>旋转</span>
              <small>°</small>
            </div>
            <div class="cad-transform-grid">
              <label class="cad-field">
                <span>X</span>
                <input :value="selected.rotateDeg[0]" type="number" step="5" @change="setTransformValue('rotateDeg', 0, $event)" />
              </label>
              <label class="cad-field">
                <span>Y</span>
                <input :value="selected.rotateDeg[1]" type="number" step="5" @change="setTransformValue('rotateDeg', 1, $event)" />
              </label>
              <label class="cad-field">
                <span>Z</span>
                <input :value="selected.rotateDeg[2]" type="number" step="5" @change="setTransformValue('rotateDeg', 2, $event)" />
              </label>
            </div>
          </template>

          <template v-else-if="selected.kind === 'linear-pattern'">
            <div class="cad-field-row">
              <label class="cad-field">
                <span>阵列轴</span>
                <select :value="selected.axis" @change="setPatternAxis">
                  <option value="X">X</option>
                  <option value="Y">Y</option>
                  <option value="Z">Z</option>
                </select>
              </label>
              <label class="cad-field">
                <span>数量</span>
                <input :value="selected.count" type="number" min="2" max="24" step="1" @change="setPatternCount" />
              </label>
            </div>
            <label class="cad-field">
              <span>间距</span>
              <div class="cad-input-unit">
                <input :value="selected.spacingMm" type="number" min="0.1" step="1" @change="setPatternSpacing" />
                <i>mm</i>
              </div>
            </label>
          </template>

          <template v-else-if="selected.kind === 'circular-pattern'">
            <div class="cad-field-row">
              <label class="cad-field">
                <span>阵列轴</span>
                <select :value="selected.axis" @change="setPatternAxis">
                  <option value="X">X</option>
                  <option value="Y">Y</option>
                  <option value="Z">Z</option>
                </select>
              </label>
              <label class="cad-field">
                <span>数量</span>
                <input :value="selected.count" type="number" min="2" max="24" step="1" @change="setPatternCount" />
              </label>
            </div>
            <label class="cad-field">
              <span>分布角度</span>
              <div class="cad-input-unit">
                <input :value="selected.angleDeg" type="number" min="1" max="360" step="5" @change="setPatternAngle" />
                <i>°</i>
              </div>
            </label>
          </template>

          <template v-else-if="selected.kind === 'mirror'">
            <label class="cad-field">
              <span>镜像基准面</span>
              <select :value="selected.plane" @change="setMirrorPlane">
                <option value="YZ">YZ · 翻转 X</option>
                <option value="XZ">XZ · 翻转 Y</option>
                <option value="XY">XY · 翻转 Z</option>
              </select>
            </label>
          </template>

          <template v-else-if="selected.kind === 'sheet-metal'">
            <div class="cad-field-row">
              <label class="cad-field">
                <span>折弯形式</span>
                <select :value="selected.mode" @change="setSheetMetalMode">
                  <option value="L">L · 单边翻边</option>
                  <option value="U">U · 双边同向</option>
                  <option value="Z">Z · 双边反向</option>
                </select>
              </label>
              <label class="cad-field">
                <span>布尔方式</span>
                <select :value="selected.operation" @change="setSelectedOperation">
                  <option value="new">新实体</option>
                  <option value="add">合并</option>
                  <option value="cut">切除</option>
                </select>
              </label>
            </div>
            <div class="cad-field-row">
              <label class="cad-field">
                <span>展开长度</span>
                <div class="cad-input-unit">
                  <input :value="selected.baseLengthMm" type="number" min="0.1" step="1" @change="setSheetMetalNumber('baseLengthMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
              <label class="cad-field">
                <span>翻边高度</span>
                <div class="cad-input-unit">
                  <input :value="selected.flangeHeightMm" type="number" min="0.1" step="1" @change="setSheetMetalNumber('flangeHeightMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
            </div>
            <div class="cad-field-row">
              <label class="cad-field">
                <span>板厚</span>
                <div class="cad-input-unit">
                  <input :value="selected.thicknessMm" type="number" min="0.1" step="0.5" @change="setSheetMetalNumber('thicknessMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
              <label class="cad-field">
                <span>内折弯半径</span>
                <div class="cad-input-unit">
                  <input :value="selected.bendRadiusMm" type="number" min="0.1" step="0.5" @change="setSheetMetalNumber('bendRadiusMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
            </div>
            <label class="cad-field">
              <span>钣金宽度</span>
              <div class="cad-input-unit">
                <input :value="selected.widthMm" type="number" min="0.1" step="1" @change="setSheetMetalNumber('widthMm', $event)" />
                <i>mm</i>
              </div>
            </label>
            <div v-if="sheetMetalPattern" class="cad-profile-note">
              <span>展开预览 · K={{ sheetMetalPattern.kFactor.toFixed(2) }}</span>
              <strong>{{ sheetMetalFlatPatternLabel(sheetMetalPattern) }}</strong>
              <small>
                BA {{ sheetMetalPattern.bendAllowanceMm.toFixed(2) }} mm
                · 扣除 {{ sheetMetalPattern.bendDeductionMm.toFixed(2) }} mm
              </small>
            </div>
          </template>

          <template v-else-if="selected.kind === 'loft'">
            <div class="cad-field-row">
              <label class="cad-field">
                <span>截面方向</span>
                <select :value="selected.plane" @change="setLoftPlane">
                  <option value="XY">XY · 沿 Z</option>
                  <option value="XZ">XZ · 沿 Y</option>
                  <option value="YZ">YZ · 沿 X</option>
                </select>
              </label>
              <label class="cad-field">
                <span>布尔方式</span>
                <select :value="selected.operation" @change="setSelectedOperation">
                  <option value="new">新实体</option>
                  <option value="add">合并</option>
                  <option value="cut">切除</option>
                </select>
              </label>
            </div>
            <div class="cad-field-row">
              <label class="cad-field cad-check-field">
                <span>直纹放样</span>
                <input :checked="selected.ruled" type="checkbox" @change="setLoftToggle('ruled', $event)" />
              </label>
              <label class="cad-field cad-check-field">
                <span>只生成曲面</span>
                <input :checked="selected.surfaceOnly" type="checkbox" @change="setLoftToggle('surfaceOnly', $event)" />
              </label>
            </div>
            <div class="cad-profile-points">
              <span>截面栈 · 偏移 / {{ '半径或宽' }}</span>
              <div v-for="(section, index) in selected.sections" :key="index">
                <b>{{ index + 1 }}</b>
                <input :value="section.offsetMm" type="number" step="1" aria-label="截面偏移" @change="setLoftSectionOffset(index, $event)" />
                <input
                  :value="section.profile.kind === 'circle' ? section.profile.radiusMm : section.profile.kind === 'rectangle' ? section.profile.widthMm : section.profile.points.length"
                  type="number"
                  min="0.1"
                  step="1"
                  aria-label="截面尺寸"
                  @change="setLoftSectionSize(index, $event)"
                />
              </div>
            </div>
          </template>

          <template v-else-if="selected.kind === 'sweep'">
            <div class="cad-field-row">
              <label class="cad-field">
                <span>扫描圆半径</span>
                <div class="cad-input-unit">
                  <input
                    :value="selected.profile.kind === 'circle' ? selected.profile.radiusMm : 5"
                    type="number"
                    min="0.1"
                    step="0.5"
                    @change="setSweepRadius"
                  />
                  <i>mm</i>
                </div>
              </label>
              <label class="cad-field">
                <span>布尔方式</span>
                <select :value="selected.operation" @change="setSelectedOperation">
                  <option value="new">新实体</option>
                  <option value="add">合并</option>
                  <option value="cut">切除</option>
                </select>
              </label>
            </div>
            <label class="cad-field cad-check-field">
              <span>Frenet 标架跟随曲率</span>
              <input :checked="selected.frenet" type="checkbox" @change="setSweepFrenet" />
            </label>
            <div class="cad-profile-points is-sweep-path">
              <span>路径点 · X / Y / Z</span>
              <div v-for="(point, index) in selected.pathPointsMm" :key="index">
                <b>{{ index + 1 }}</b>
                <input :value="point[0]" type="number" step="1" @change="setSweepPathPoint(index, 0, $event)" />
                <input :value="point[1]" type="number" step="1" @change="setSweepPathPoint(index, 1, $event)" />
                <input :value="point[2]" type="number" step="1" @change="setSweepPathPoint(index, 2, $event)" />
              </div>
            </div>
          </template>

          <template v-else>
            <div class="cad-profile-note">
              <span>{{ selected.kind === 'import-step' ? 'STEP 实体' : 'STL 网格' }}</span>
              <strong>{{ selected.fileName }}</strong>
            </div>
            <label class="cad-field">
              <span>导入方式</span>
              <select :value="selected.merge ? 'merge' : 'new'" @change="setImportMerge">
                <option value="new">新实体</option>
                <option value="merge" :disabled="selected.kind === 'import-stl'">合并到当前实体</option>
              </select>
            </label>
            <p v-if="selected.kind === 'import-stl'" class="cad-sim-boundary">
              独立网格项目 · B-Rep 运算不可用
            </p>
          </template>
        </section>

        <section v-else class="cad-inspector cad-inspector--empty">
          <strong>选择一个特征</strong>
          <span>右侧会显示尺寸、平面和布尔方式。</span>
        </section>

        <section v-if="payload" class="cad-facts">
          <div class="cad-section-title">
            <span>几何事实</span>
            <small>{{ isMeshOnly ? 'Mesh' : 'OCCT' }} · 单位 mm</small>
          </div>
          <div class="cad-facts-grid">
            <div><span>包围盒</span><strong>{{ dimensionsLabel }}</strong></div>
            <div><span>体积</span><strong>{{ volumeLabel }}</strong></div>
            <div><span>表面积</span><strong>{{ surfaceAreaLabel }}</strong></div>
            <div><span>网格</span><strong>{{ payload.triangleCount.toLocaleString() }} 面</strong></div>
          </div>
          <button v-if="!isMeshOnly" type="button" class="cad-step-button" @click="exportStep">
            <Download :size="14" />
            导出可编辑 STEP
          </button>
        </section>
        </template>

        <template v-else>
          <section class="cad-inspector cad-simulation-form">
            <div class="cad-simulation-notice">
              <Activity :size="15" />
              <div>
                <strong>各向同性线性静力近似</strong>
                <span>用于比较截面和受力方案，不替代实验、疲劳或认证。</span>
              </div>
            </div>

            <label class="cad-field">
              <span>材料等效参数</span>
              <select :value="feaStudy.material" @change="setFeaMaterial">
                <option v-for="item in FEA_MATERIALS" :key="item.key" :value="item.key">
                  {{ item.label }}
                </option>
              </select>
              <small>{{ materialPreset(feaStudy.material).note }}</small>
            </label>

            <div class="cad-field-row">
              <label class="cad-field">
                <span>固定面</span>
                <select :value="feaStudy.supportFace" @change="setFeaSupport">
                  <option v-for="item in FEA_FACES" :key="item.key" :value="item.key">{{ item.label }}</option>
                </select>
              </label>
              <label class="cad-field">
                <span>载荷面</span>
                <select :value="feaStudy.loadFace" @change="setFeaLoadFace">
                  <option v-for="item in FEA_FACES" :key="item.key" :value="item.key">{{ item.label }}</option>
                </select>
              </label>
            </div>

            <div class="cad-field-row">
              <label class="cad-field">
                <span>载荷方向</span>
                <select :value="feaStudy.loadDirection" @change="setFeaDirection">
                  <option v-for="item in FEA_DIRECTIONS" :key="item.key" :value="item.key">{{ item.label }}</option>
                </select>
              </label>
              <label class="cad-field">
                <span>总面载荷</span>
                <div class="cad-input-unit">
                  <input :value="feaStudy.loadTotalN" type="number" min="0" step="10" @change="setFeaLoadTotal" />
                  <i>N</i>
                </div>
              </label>
            </div>

            <div class="cad-field-row">
              <label class="cad-field">
                <span>网格档位</span>
                <select :value="feaStudy.quality" @change="setFeaQuality">
                  <option value="coarse">粗 · 快速比较</option>
                  <option value="normal">中 · 默认</option>
                  <option value="fine">细 · 更高收敛</option>
                </select>
              </label>
              <div class="cad-field">
                <span>自重</span>
                <button
                  type="button"
                  role="switch"
                  class="cad-toggle"
                  :class="{ active: feaStudy.includeGravity }"
                  :aria-checked="feaStudy.includeGravity"
                  @click="feaStudy = { ...feaStudy, includeGravity: !feaStudy.includeGravity }"
                >
                  <i />
                  {{ feaStudy.includeGravity ? '已计入' : '不计入' }}
                </button>
              </div>
            </div>

            <button
              type="button"
              class="cad-run-button"
              :disabled="!payload || feaBusy || building"
              @click="runSimulation"
            >
              <Activity :size="15" />
              {{ feaBusy ? '正在网格化并求解…' : '运行线性静力分析' }}
            </button>
            <p class="cad-sim-boundary">
              首期不含接触、螺栓预紧、疲劳、跌落、非线性大变形和打印翘曲。
            </p>
          </section>

          <section v-if="feaResult" class="cad-facts cad-fea-results">
            <div class="cad-section-title">
              <span>求解结果</span>
              <small>相对残差 {{ (feaResult.residual * 100).toExponential(1) }}%</small>
            </div>
            <div class="cad-facts-grid">
              <div>
                <span>最大位移</span>
                <strong>{{ feaResult.maxDisplacementMm.toFixed(4) }} mm</strong>
              </div>
              <div>
                <span>最大 von Mises</span>
                <strong>{{ feaResult.maxVonMisesMpa.toFixed(2) }} MPa</strong>
              </div>
              <div>
                <span>简化安全系数</span>
                <strong>{{ feaResult.safetyFactor ? feaResult.safetyFactor.toFixed(2) : '—' }}</strong>
              </div>
              <div>
                <span>网格覆盖</span>
                <strong>{{ feaResult.coveragePercent.toFixed(0) }}%</strong>
              </div>
              <div>
                <span>节点 / 单元</span>
                <strong>{{ feaResult.nodes }} / {{ feaResult.elements }}</strong>
              </div>
              <div>
                <span>PCG 迭代</span>
                <strong>{{ feaResult.iterations }}</strong>
              </div>
            </div>
            <div v-if="feaResult.meshComparison" class="cad-convergence">
              <span>与粗网格对比</span>
              <strong>
                位移差 {{ feaResult.meshComparison.deflectionDeltaPercent.toFixed(0) }}%
                · 应力差 {{ feaResult.meshComparison.stressDeltaPercent.toFixed(0) }}%
              </strong>
            </div>
            <div class="cad-warning-list">
              <div v-for="warning in feaResult.warnings" :key="warning">
                <AlertTriangle :size="12" />
                <span>{{ warning }}</span>
              </div>
            </div>
          </section>
        </template>
      </div>
    </aside>

    <CadSketchEditor
      v-if="sketchOpen && selected?.kind === 'extrude'"
      :profile="selected.profile"
      :plane="selected.plane"
      @update:profile="updateSketchProfile"
      @close="sketchOpen = false"
    />
    <input
      ref="importInput"
      type="file"
      accept=".step,.stp,.stl"
      hidden
      @change="handleImportFile"
    />
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Box,
  Boxes,
  Circle,
  CornerDownLeft,
  Download,
  Layers3,
  Minus,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Plus,
  Redo2,
  RefreshCw,
  ScanLine,
  Square,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-vue-next';
import type { CncPrinterPreset } from '../cncStudioModel';
import CadModelStage from './CadModelStage.vue';
import CadSketchEditor from './CadSketchEditor.vue';
import FeaResultStage from './FeaResultStage.vue';
import {
  cadDocumentSignature,
  cadFeatureKindLabel,
  createCircleExtrude,
  createCircularPattern,
  createDefaultCadDocument,
  createFillet,
  createChamfer,
  createImportFeature,
  createLinearPattern,
  createLoft,
  createMirror,
  createPolygonExtrude,
  createRectangleExtrude,
  createRevolve,
  createSheetMetal,
  createShell,
  createSweep,
  createTransform,
  describeCadFeature,
  moveCadFeature,
  removeCadFeature,
  updateCadFeature,
  type CadDocument,
  type CadEdgeTarget,
  type CadExtrudeDirection,
  type CadExtrudeFeature,
  type CadExtrudeProfile,
  type CadExtrudeOperation,
  type CadFeature,
  type CadAxis,
  type CadMirrorPlane,
  type CadPlane,
} from './cadDocument';
import {
  computeCadSheetMetalFlatPattern,
  sheetMetalFlatPatternLabel,
} from './cadSheetMetal';
import type { CadMeshPayload } from './cadEvaluator';
import { CadWorkerClient } from './cadWorkerClient';
import {
  FEA_MATERIALS,
  materialPreset,
  type FeaFace,
  type FeaLoadDirection,
  type FeaMaterialKey,
  type FeaQuality,
  type FeaResult,
  type FeaStudy,
} from './feaSolver';

const props = defineProps<{
  document: CadDocument;
  printer: CncPrinterPreset;
}>();

const emit = defineEmits<{
  'update:document': [document: CadDocument];
  notice: [message: string];
  metrics: [payload: CadMeshPayload | null];
  save: [];
  'export-stl': [];
  'import-project': [];
}>();

type CreateActionKey =
  | 'rect'
  | 'circle'
  | 'l-shape'
  | 'revolve'
  | 'cut-circle'
  | 'add-rect'
  | 'fillet'
  | 'chamfer'
  | 'shell'
  | 'transform'
  | 'linear-pattern'
  | 'circular-pattern'
  | 'mirror'
  | 'sheet-metal'
  | 'loft'
  | 'sweep'
  | 'import-step'
  | 'import-stl';

const createActions: Array<{
  key: CreateActionKey;
  label: string;
  hint: string;
  icon: typeof Box;
  requiresSolid: boolean;
}> = [
  { key: 'rect', label: '矩形拉伸', hint: '在基准面上创建带尺寸的矩形实体', icon: Square, requiresSolid: false },
  { key: 'circle', label: '圆形拉伸', hint: '圆柱或圆形凸台', icon: Circle, requiresSolid: false },
  { key: 'l-shape', label: 'L 形拉伸', hint: '闭合多边形轮廓拉伸', icon: Layers3, requiresSolid: false },
  { key: 'revolve', label: '旋转体', hint: '沿高度方向旋转闭合剖面', icon: RefreshCw, requiresSolid: false },
  { key: 'cut-circle', label: '切除孔', hint: '从当前实体顶部切出圆孔', icon: Minus, requiresSolid: true },
  { key: 'add-rect', label: '增料凸台', hint: '在顶部合并一个矩形凸台', icon: Plus, requiresSolid: true },
  { key: 'fillet', label: '圆角', hint: '对竖直边、顶部或底部边倒圆', icon: Boxes, requiresSolid: true },
  { key: 'chamfer', label: '倒角', hint: '对所选边创建等距倒角', icon: CornerDownLeft, requiresSolid: true },
  { key: 'shell', label: '抽壳', hint: '保留指定厚度并打开顶面或底面', icon: Box, requiresSolid: true },
  { key: 'transform', label: '移动/旋转', hint: '平移或旋转当前实体', icon: CornerDownLeft, requiresSolid: true },
  { key: 'linear-pattern', label: '线性阵列', hint: '沿 X/Y/Z 等距复制当前实体', icon: Boxes, requiresSolid: true },
  { key: 'circular-pattern', label: '圆周阵列', hint: '绕 X/Y/Z 轴复制当前实体', icon: RefreshCw, requiresSolid: true },
  { key: 'mirror', label: '镜像', hint: '按 XY/XZ/YZ 基准面镜像当前实体', icon: Layers3, requiresSolid: true },
  { key: 'sheet-metal', label: '钣金基体', hint: '创建带厚度、折弯半径和翻边的钣金 B-Rep', icon: Layers3, requiresSolid: false },
  { key: 'loft', label: '曲面放样', hint: '按多个平行截面放样实体或开放曲面', icon: Boxes, requiresSolid: false },
  { key: 'sweep', label: '路径扫描', hint: '沿三维折线路径扫描闭合截面', icon: RefreshCw, requiresSolid: false },
  { key: 'import-step', label: '导入 STEP', hint: '导入真实 B-Rep 文件并保留为可重建新实体', icon: Upload, requiresSolid: false },
  { key: 'import-stl', label: '导入 STL', hint: '进入独立网格项目进行打印准备和仿真', icon: Upload, requiresSolid: false },
];

const FEA_FACES: ReadonlyArray<{ key: FeaFace; label: string }> = [
  { key: 'bottom', label: '底面 · -Y' },
  { key: 'top', label: '顶面 · +Y' },
  { key: 'left', label: '左面 · -X' },
  { key: 'right', label: '右面 · +X' },
  { key: 'back', label: '后面 · -Z' },
  { key: 'front', label: '前面 · +Z' },
];

const FEA_DIRECTIONS: ReadonlyArray<{ key: FeaLoadDirection; label: string }> = [
  { key: 'normal', label: '沿载荷面向内' },
  { key: 'down', label: '全局 -Y · 向下' },
  { key: 'up', label: '全局 +Y · 向上' },
  { key: 'left', label: '全局 -X' },
  { key: 'right', label: '全局 +X' },
  { key: 'forward', label: '全局 +Z' },
  { key: 'back', label: '全局 -Z' },
];

const selectedId = ref('');
const featureNameInput = ref<HTMLInputElement | null>(null);
const modelStageRef = ref<{ fit: () => void } | null>(null);
const rollbackFeatureId = ref('');
const leftOpen = ref(false);
const rightOpen = ref(false);
const stageMode = ref<'solid' | 'wire'>('solid');
const workspaceMode = ref<'model' | 'simulation'>('model');
const sketchOpen = ref(false);
const edgeSelectMode = ref(false);
const pendingEdgeOperation = ref<'fillet' | 'chamfer' | null>(null);
const importInput = ref<HTMLInputElement | null>(null);
const pendingImportKind = ref<'import-step' | 'import-stl'>('import-step');
const payload = ref<CadMeshPayload | null>(null);
const building = ref(false);
const kernelError = ref('');
const errorFeatureName = ref('');
const feaBusy = ref(false);
const simulationError = ref('');
const feaResult = ref<FeaResult | null>(null);
const feaStudy = ref<FeaStudy>({
  supportFace: 'bottom',
  loadFace: 'top',
  loadDirection: 'down',
  loadTotalN: 100,
  material: 'PLA',
  quality: 'normal',
  includeGravity: false,
});
const undoStack = ref<CadDocument[]>([]);
const redoStack = ref<CadDocument[]>([]);
let client: CadWorkerClient | null = null;
let buildTimer: ReturnType<typeof setTimeout> | null = null;
let buildSequence = 0;

const selected = computed(() => props.document.features.find((feature) => feature.id === selectedId.value) || null);
const hasSolid = computed(() => Boolean(payload.value && props.document.features.length));
const isMeshOnly = computed(() => props.document.features.some((feature) => feature.kind === 'import-stl'));
const rollbackIndex = computed(() => {
  if (!rollbackFeatureId.value) return props.document.features.length - 1;
  const index = props.document.features.findIndex((feature) => feature.id === rollbackFeatureId.value);
  return index >= 0 ? index : props.document.features.length - 1;
});
const dimensionsLabel = computed(() => {
  if (!payload.value) return '等待几何';
  const [x, y, z] = payload.value.sizeMm.map((value) => Math.round(value * 10) / 10);
  return `${x} × ${y} × ${z} mm`;
});
const volumeLabel = computed(() => {
  const value = payload.value?.volumeMm3 || 0;
  if (value >= 1000) return `${(value / 1000).toFixed(2)} cm³`;
  return `${value.toFixed(1)} mm³`;
});
const surfaceAreaLabel = computed(() => {
  const value = payload.value?.surfaceAreaMm2 || 0;
  return `${(value / 100).toFixed(2)} cm²`;
});
const sheetMetalPattern = computed(() => {
  const feature = selected.value;
  return feature?.kind === 'sheet-metal'
    ? computeCadSheetMetalFlatPattern(feature)
    : null;
});

function featureName(id: string): string {
  return props.document.features.find((feature) => feature.id === id)?.name || '末端';
}

function inputNumber(event: Event, fallback = 0): number {
  const value = Number((event.target as HTMLInputElement).value);
  return Number.isFinite(value) ? value : fallback;
}

function resetHistory(): void {
  undoStack.value = [];
  redoStack.value = [];
}

function applyDocument(next: CadDocument, recordHistory = true): void {
  if (recordHistory) {
    undoStack.value = [...undoStack.value.slice(-39), props.document];
    redoStack.value = [];
  }
  emit('update:document', next);
  if (!next.features.some((feature) => feature.id === selectedId.value)) {
    selectedId.value = next.features.at(-1)?.id || '';
  }
}

function undo(): void {
  const previous = undoStack.value.at(-1);
  if (!previous) return;
  undoStack.value = undoStack.value.slice(0, -1);
  redoStack.value = [...redoStack.value, props.document];
  emit('update:document', previous);
  selectedId.value = previous.features.at(-1)?.id || '';
}

function redo(): void {
  const next = redoStack.value.at(-1);
  if (!next) return;
  redoStack.value = redoStack.value.slice(0, -1);
  undoStack.value = [...undoStack.value, props.document];
  emit('update:document', next);
  selectedId.value = next.features.at(-1)?.id || '';
}

function nextTopLocation(): { offset: number; depth: number } {
  const bounds = payload.value?.boundsMm;
  return {
    offset: bounds ? bounds.max[2] : 12,
    depth: bounds ? Math.max(1, bounds.max[2] - bounds.min[2]) : 12,
  };
}

function addFeature(key: CreateActionKey): void {
  if (key === 'import-step' || key === 'import-stl') {
    pendingImportKind.value = key;
    importInput.value?.click();
    return;
  }
  const top = nextTopLocation();
  let feature: CadFeature;
  if (key === 'rect') {
    feature = createRectangleExtrude({ widthMm: 60, heightMm: 40, depthMm: 12 });
  } else if (key === 'circle') {
    feature = createCircleExtrude({ radiusMm: 15, depthMm: 18 });
  } else if (key === 'l-shape') {
    feature = createPolygonExtrude({
      points: [[0, 0], [46, 0], [46, 12], [14, 12], [14, 38], [0, 38]],
      depthMm: 10,
    });
  } else if (key === 'revolve') {
    feature = createRevolve();
  } else if (key === 'cut-circle') {
    feature = createCircleExtrude({
      name: '切除孔',
      radiusMm: 6,
      plane: 'XY',
      offsetMm: top.offset,
      depthMm: top.depth,
      direction: 'reverse',
      operation: 'cut',
    });
  } else if (key === 'add-rect') {
    feature = createRectangleExtrude({
      name: '增料凸台',
      widthMm: 28,
      heightMm: 18,
      plane: 'XY',
      offsetMm: top.offset,
      depthMm: 8,
      operation: 'add',
    });
  } else if (key === 'fillet' || key === 'chamfer') {
    if (!payload.value?.edges.length) {
      emit('notice', '当前没有可供选择的 B-Rep 边');
      return;
    }
    pendingEdgeOperation.value = key;
    edgeSelectMode.value = true;
    workspaceMode.value = 'model';
    emit('notice', `请在视口选择一条边以创建${key === 'fillet' ? '圆角' : '倒角'}`);
    return;
  } else if (key === 'shell') {
    feature = createShell({ thicknessMm: 2, openFace: 'top' });
  } else if (key === 'transform') {
    feature = createTransform({ translateMm: [10, 0, 0] });
  } else if (key === 'linear-pattern') {
    feature = createLinearPattern({ axis: 'X', count: 2, spacingMm: 20 });
  } else if (key === 'circular-pattern') {
    feature = createCircularPattern({ axis: 'Z', count: 4, angleDeg: 360 });
  } else if (key === 'sheet-metal') {
    feature = createSheetMetal();
  } else if (key === 'loft') {
    feature = createLoft();
  } else if (key === 'sweep') {
    feature = createSweep();
  } else {
    feature = createMirror({ plane: 'YZ' });
  }
  const next = { ...props.document, features: [...props.document.features, feature] };
  selectedId.value = feature.id;
  rollbackFeatureId.value = '';
  applyDocument(next);
}

function cancelEdgeSelection(): void {
  edgeSelectMode.value = false;
  pendingEdgeOperation.value = null;
}

function handleEdgeSelect(edge: CadMeshPayload['edges'][number]): void {
  const operation = pendingEdgeOperation.value;
  if (!operation) return;
  const feature = operation === 'fillet'
    ? createFillet({
        radiusMm: 2,
        target: 'edge',
        edgeId: edge.id,
        edgePointMm: edge.pickPointMm,
      })
    : createChamfer({
        distanceMm: 1.5,
        target: 'edge',
        edgeId: edge.id,
        edgePointMm: edge.pickPointMm,
      });
  const next = { ...props.document, features: [...props.document.features, feature] };
  selectedId.value = feature.id;
  rollbackFeatureId.value = '';
  cancelEdgeSelection();
  applyDocument(next);
  emit('notice', `已选中 ${edge.lengthMm.toFixed(1)} mm 的边并创建${operation === 'fillet' ? '圆角' : '倒角'}`);
}

function setRollback(id: string): void {
  rollbackFeatureId.value = rollbackFeatureId.value === id ? '' : id;
}

function moveFeature(id: string, offset: -1 | 1): void {
  applyDocument(moveCadFeature(props.document, id, offset));
}

function deleteFeature(id: string): void {
  const next = removeCadFeature(props.document, id);
  if (!next.features.length) {
    emit('notice', '至少保留一个基础特征；可重置为默认零件');
    return;
  }
  if (rollbackFeatureId.value === id) rollbackFeatureId.value = '';
  applyDocument(next);
}

function patchSelected(patch: Partial<CadFeature>): void {
  if (!selected.value) return;
  applyDocument(updateCadFeature(props.document, selected.value.id, patch));
}

function setSelectedOperation(event: Event): void {
  const feature = selected.value;
  if (
    !feature
    || !(
      feature.kind === 'sheet-metal'
      || feature.kind === 'loft'
      || feature.kind === 'sweep'
    )
  ) return;
  patchSelected({
    operation: (event.target as HTMLSelectElement).value as CadExtrudeOperation,
  } as Partial<CadFeature>);
}

function setSheetMetalNumber(
  key: 'widthMm' | 'baseLengthMm' | 'flangeHeightMm' | 'thicknessMm' | 'bendRadiusMm',
  event: Event,
): void {
  if (selected.value?.kind !== 'sheet-metal') return;
  const minimum = key === 'thicknessMm' || key === 'bendRadiusMm' ? 0.1 : 1;
  patchSelected({ [key]: Math.max(minimum, inputNumber(event, minimum)) } as Partial<CadFeature>);
}

function setSheetMetalMode(event: Event): void {
  if (selected.value?.kind !== 'sheet-metal') return;
  const mode = (event.target as HTMLSelectElement).value;
  patchSelected({
    mode: mode === 'U' || mode === 'Z' ? mode : 'L',
  } as Partial<CadFeature>);
}

function setLoftPlane(event: Event): void {
  if (selected.value?.kind !== 'loft') return;
  patchSelected({ plane: (event.target as HTMLSelectElement).value as CadPlane } as Partial<CadFeature>);
}

function setLoftToggle(key: 'ruled' | 'surfaceOnly', event: Event): void {
  if (selected.value?.kind !== 'loft') return;
  patchSelected({ [key]: (event.target as HTMLInputElement).checked } as Partial<CadFeature>);
}

function setLoftSectionOffset(index: number, event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'loft') return;
  const sections = feature.sections.map((section) => ({ ...section }));
  sections[index].offsetMm = inputNumber(event);
  patchSelected({ sections } as Partial<CadFeature>);
}

function setLoftSectionSize(index: number, event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'loft') return;
  const sections = feature.sections.map((section) => ({
    offsetMm: section.offsetMm,
    profile: JSON.parse(JSON.stringify(section.profile)) as CadExtrudeProfile,
  }));
  const profile = sections[index].profile;
  const value = Math.max(0.1, inputNumber(event, 1));
  if (profile.kind === 'circle') {
    profile.radiusMm = value;
  } else if (profile.kind === 'rectangle') {
    profile.widthMm = value;
  } else if (profile.points.length) {
    const factor = value / Math.max(1, Math.abs(profile.points[0][0] || 1));
    profile.points = profile.points.map(([x, y]) => [x * factor, y]);
  }
  patchSelected({ sections } as Partial<CadFeature>);
}

function setSweepRadius(event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'sweep' || feature.profile.kind !== 'circle') return;
  patchSelected({
    profile: { ...feature.profile, radiusMm: Math.max(0.1, inputNumber(event, 1)) },
  } as Partial<CadFeature>);
}

function setSweepFrenet(event: Event): void {
  if (selected.value?.kind !== 'sweep') return;
  patchSelected({ frenet: (event.target as HTMLInputElement).checked } as Partial<CadFeature>);
}

function setSweepPathPoint(index: number, axis: 0 | 1 | 2, event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'sweep') return;
  const pathPointsMm = feature.pathPointsMm.map((point) => [...point] as [number, number, number]);
  pathPointsMm[index][axis] = inputNumber(event);
  patchSelected({ pathPointsMm } as Partial<CadFeature>);
}

function updateSketchProfile(profile: CadExtrudeProfile): void {
  patchSelected({ profile } as Partial<CadFeature>);
}

function renameFeature(event: Event): void {
  const name = (event.target as HTMLInputElement).value.trim();
  if (name) patchSelected({ name } as Partial<CadFeature>);
}

function setExtrudeOperation(event: Event): void {
  patchSelected({ operation: (event.target as HTMLSelectElement).value as CadExtrudeOperation } as Partial<CadFeature>);
}

function setExtrudePlane(event: Event): void {
  patchSelected({ plane: (event.target as HTMLSelectElement).value as CadPlane } as Partial<CadFeature>);
}

function setExtrudeOffset(event: Event): void {
  patchSelected({ offsetMm: inputNumber(event) } as Partial<CadFeature>);
}

function setExtrudeDepth(event: Event): void {
  patchSelected({ depthMm: Math.max(0.01, inputNumber(event, 1)) } as Partial<CadFeature>);
}

function setExtrudeDirection(event: Event): void {
  patchSelected({ direction: (event.target as HTMLSelectElement).value as CadExtrudeDirection } as Partial<CadFeature>);
}

function patchExtrudeProfile(patch: Record<string, unknown>): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'extrude') return;
  patchSelected({
    profile: { ...feature.profile, ...patch },
  } as Partial<CadFeature>);
}

function setRectNumber(key: 'widthMm' | 'heightMm' | 'cornerRadiusMm', event: Event): void {
  const minimum = key === 'cornerRadiusMm' ? 0 : 0.01;
  patchExtrudeProfile({ [key]: Math.max(minimum, inputNumber(event, minimum)) });
}

function setCircleRadius(event: Event): void {
  patchExtrudeProfile({ radiusMm: Math.max(0.01, inputNumber(event, 1)) });
}

function setProfileCenter(axis: 0 | 1, event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'extrude' || feature.profile.kind === 'polygon') return;
  const center: [number, number] = [...feature.profile.center];
  center[axis] = inputNumber(event);
  patchExtrudeProfile({ center });
}

function setTransformValue(
  field: 'translateMm' | 'rotateDeg',
  axis: 0 | 1 | 2,
  event: Event,
): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'transform') return;
  const values: [number, number, number] = [...feature[field]];
  values[axis] = inputNumber(event);
  patchSelected({ [field]: values } as Partial<CadFeature>);
}

function setPatternAxis(event: Event): void {
  const axis = (event.target as HTMLSelectElement).value as CadAxis;
  const feature = selected.value;
  if (!feature || (feature.kind !== 'linear-pattern' && feature.kind !== 'circular-pattern')) return;
  patchSelected({ axis } as Partial<CadFeature>);
}

function setPatternCount(event: Event): void {
  const feature = selected.value;
  if (!feature || (feature.kind !== 'linear-pattern' && feature.kind !== 'circular-pattern')) return;
  patchSelected({
    count: Math.min(24, Math.max(2, Math.round(inputNumber(event, 2)))),
  } as Partial<CadFeature>);
}

function setPatternSpacing(event: Event): void {
  if (selected.value?.kind !== 'linear-pattern') return;
  patchSelected({
    spacingMm: Math.max(0.1, inputNumber(event, 20)),
  } as Partial<CadFeature>);
}

function setPatternAngle(event: Event): void {
  if (selected.value?.kind !== 'circular-pattern') return;
  patchSelected({
    angleDeg: Math.min(360, Math.max(1, inputNumber(event, 360))),
  } as Partial<CadFeature>);
}

function setMirrorPlane(event: Event): void {
  if (selected.value?.kind !== 'mirror') return;
  patchSelected({
    plane: (event.target as HTMLSelectElement).value as CadMirrorPlane,
  } as Partial<CadFeature>);
}

function setImportMerge(event: Event): void {
  const feature = selected.value;
  if (!feature || (feature.kind !== 'import-step' && feature.kind !== 'import-stl')) return;
  patchSelected({
    merge: feature.kind === 'import-step' && (event.target as HTMLSelectElement).value === 'merge',
  } as Partial<CadFeature>);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

async function handleImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) {
    emit('notice', '单个 STEP/STL 文件暂限 3 MB');
    return;
  }
  const kind = pendingImportKind.value;
  if (
    kind === 'import-stl'
    && !window.confirm('导入 STL 会建立独立网格项目；当前特征可通过撤销恢复。继续？')
  ) {
    return;
  }
  try {
    const sourceBase64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    const feature = createImportFeature(kind, sourceBase64, file.name);
    const next = kind === 'import-stl'
      ? { ...props.document, features: [feature] }
      : { ...props.document, features: [...props.document.features, feature] };
    selectedId.value = feature.id;
    rollbackFeatureId.value = '';
    applyDocument(next);
    emit('notice', kind === 'import-stl'
      ? `已导入 STL 网格：${file.name}`
      : `已导入 STEP 实体：${file.name}`);
  } catch (error) {
    emit('notice', `导入失败：${(error as Error).message}`);
  }
}

function setRevolveOperation(event: Event): void {
  patchSelected({ operation: (event.target as HTMLSelectElement).value as CadExtrudeOperation } as Partial<CadFeature>);
}

function setRevolveAngle(event: Event): void {
  patchSelected({ angleDeg: Math.min(360, Math.max(1, inputNumber(event, 360))) } as Partial<CadFeature>);
}

function setRevolvePoint(index: number, axis: 0 | 1, event: Event): void {
  const feature = selected.value;
  if (!feature || feature.kind !== 'revolve') return;
  const profile = feature.profile.map((point) => [...point] as [number, number]);
  profile[index][axis] = axis === 0
    ? Math.max(0, inputNumber(event))
    : inputNumber(event);
  patchSelected({ profile } as Partial<CadFeature>);
}

function setEdgeSize(event: Event): void {
  const value = Math.max(0.01, inputNumber(event, 1));
  if (selected.value?.kind === 'fillet') patchSelected({ radiusMm: value } as Partial<CadFeature>);
  else if (selected.value?.kind === 'chamfer') patchSelected({ distanceMm: value } as Partial<CadFeature>);
}

function setEdgeTarget(event: Event): void {
  const target = (event.target as HTMLSelectElement).value as CadEdgeTarget;
  patchSelected({
    target,
    ...(target === 'edge' ? {} : { edgeId: undefined, edgePointMm: undefined }),
  } as Partial<CadFeature>);
}

function setShellThickness(event: Event): void {
  patchSelected({ thicknessMm: Math.max(0.01, inputNumber(event, 1)) } as Partial<CadFeature>);
}

function setShellFace(event: Event): void {
  patchSelected({ openFace: event.target && (event.target as HTMLSelectElement).value === 'bottom' ? 'bottom' : 'top' } as Partial<CadFeature>);
}

function invalidateSimulationResult(): void {
  if (feaBusy.value) return;
  feaResult.value = null;
  simulationError.value = '';
}

function setFeaMaterial(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    material: (event.target as HTMLSelectElement).value as FeaMaterialKey,
  };
}

function setFeaSupport(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    supportFace: (event.target as HTMLSelectElement).value as FeaFace,
  };
}

function setFeaLoadFace(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    loadFace: (event.target as HTMLSelectElement).value as FeaFace,
  };
}

function setFeaDirection(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    loadDirection: (event.target as HTMLSelectElement).value as FeaLoadDirection,
  };
}

function setFeaLoadTotal(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    loadTotalN: Math.max(0, inputNumber(event)),
  };
}

function setFeaQuality(event: Event): void {
  feaStudy.value = {
    ...feaStudy.value,
    quality: (event.target as HTMLSelectElement).value as FeaQuality,
  };
}

async function runSimulation(): Promise<void> {
  if (!client || !payload.value || feaBusy.value) return;
  feaBusy.value = true;
  simulationError.value = '';
  try {
    workspaceMode.value = 'simulation';
    feaResult.value = await client.simulate(
      props.document,
      feaStudy.value,
      rollbackIndex.value,
    );
    emit('notice', '线性静力分析完成；结果仅用于方案比较');
  } catch (error) {
    feaResult.value = null;
    simulationError.value = error instanceof Error ? error.message : String(error);
  } finally {
    feaBusy.value = false;
  }
}

function scheduleBuild(delay = 80): void {
  if (buildTimer) clearTimeout(buildTimer);
  buildTimer = setTimeout(() => {
    buildTimer = null;
    void rebuild();
  }, delay);
}

async function rebuild(): Promise<void> {
  if (!client) return;
  const sequence = ++buildSequence;
  building.value = true;
  emit('metrics', null);
  try {
    const next = await client.build(props.document, rollbackIndex.value);
    if (sequence !== buildSequence) return;
    payload.value = next;
    kernelError.value = '';
    errorFeatureName.value = '';
    emit('metrics', next);
  } catch (error) {
    if (sequence !== buildSequence) return;
    const err = error as Error & { featureName?: string };
    kernelError.value = err.message;
    errorFeatureName.value = err.featureName || '';
    emit('metrics', null);
  } finally {
    if (sequence === buildSequence) building.value = false;
  }
}

async function exportStl(binary = false): Promise<Uint8Array> {
  if (!client) throw new Error('CAD Worker 尚未就绪');
  return client.exportStl(props.document, binary, rollbackIndex.value);
}

async function exportStepBytes(): Promise<Uint8Array> {
  if (!client) throw new Error('CAD Worker 尚未就绪');
  return client.exportStep(props.document, rollbackIndex.value);
}

async function exportStep(): Promise<void> {
  try {
    const bytes = await exportStepBytes();
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([buffer], { type: 'model/step' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'yanzhi-cad-model.step';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    emit('notice', '已从 B-Rep 导出 STEP');
  } catch (error) {
    emit('notice', `STEP 导出失败：${(error as Error).message}`);
  }
}

function resetDocument(): void {
  rollbackFeatureId.value = '';
  const next = createDefaultCadDocument();
  selectedId.value = next.features[0]?.id || '';
  applyDocument(next);
}

function replaceDocument(next: CadDocument): void {
  rollbackFeatureId.value = '';
  selectedId.value = next.features.at(-1)?.id || '';
  resetHistory();
  scheduleBuild(0);
}

watch(
  () => cadDocumentSignature(props.document),
  () => {
    if (!props.document.features.some((feature) => feature.id === selectedId.value)) {
      selectedId.value = props.document.features.at(-1)?.id || '';
    }
    invalidateSimulationResult();
    scheduleBuild();
  },
);

watch(
  () => rollbackFeatureId.value,
  () => {
    kernelError.value = '';
    invalidateSimulationResult();
    scheduleBuild(0);
  },
);

watch(
  feaStudy,
  () => invalidateSimulationResult(),
  { deep: true },
);

watch(
  () => [selectedId.value, workspaceMode.value] as const,
  () => {
    sketchOpen.value = false;
    if (workspaceMode.value !== 'model') cancelEdgeSelection();
  },
);

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.tagName === 'INPUT'
    || element.tagName === 'TEXTAREA'
    || element.tagName === 'SELECT'
    || element.isContentEditable;
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if (sketchOpen.value) return;
  if (event.key === 'Escape' && edgeSelectMode.value) {
    event.preventDefault();
    cancelEdgeSelection();
    return;
  }
  const modifier = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (modifier && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (modifier && key === 'y') {
    event.preventDefault();
    redo();
    return;
  }
  if (modifier && key === 's') {
    event.preventDefault();
    emit('save');
    emit('notice', '已保存到本地');
    return;
  }
  if (modifier && key === 'o') {
    event.preventDefault();
    emit('import-project');
    return;
  }
  if (modifier && key === 'e') {
    event.preventDefault();
    emit('export-stl');
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (event.key === 'F2' && selectedId.value) {
    event.preventDefault();
    featureNameInput.value?.focus();
    featureNameInput.value?.select();
    return;
  }
  if (
    !modifier
    && !event.altKey
    && (key === 'f' || event.key === 'Home')
    && workspaceMode.value === 'model'
  ) {
    event.preventDefault();
    modelStageRef.value?.fit();
    return;
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId.value) {
    event.preventDefault();
    deleteFeature(selectedId.value);
  }
}

onMounted(() => {
  client = new CadWorkerClient();
  selectedId.value = selectedId.value || props.document.features.at(-1)?.id || '';
  window.addEventListener('keydown', onGlobalKeydown);
  scheduleBuild(0);
});

onBeforeUnmount(() => {
  if (buildTimer) clearTimeout(buildTimer);
  window.removeEventListener('keydown', onGlobalKeydown);
  client?.dispose();
  client = null;
});

defineExpose({
  exportStl,
  exportStepBytes,
  resetDocument,
  replaceDocument,
  rebuild,
});
</script>

<style scoped>
.cad-manual {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 286px minmax(0, 1fr) 352px;
  overflow: hidden;
  background: var(--surface-canvas);
}

.cad-side {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.cad-side--left { border-right: 1px solid var(--color-border); }
.cad-side--right { border-left: 1px solid var(--color-border); }

.cad-side__head {
  flex: none;
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px 8px 14px;
  border-bottom: 1px solid var(--color-border);
}

.cad-side__head strong,
.cad-side__head span { display: block; }
.cad-side__head strong { font-size: 13px; }
.cad-side__head span { margin-top: 2px; color: var(--color-text-tertiary); font-size: 10px; }
.cad-side__head button,
.cad-tree-actions button,
.cad-toolbar-actions > button,
.cad-stage-toolbar__mobile button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
}

.cad-side__head button:hover,
.cad-tree-actions button:hover,
.cad-toolbar-actions > button:hover:not(:disabled),
.cad-stage-toolbar__mobile button:hover {
  color: var(--color-text);
  background: var(--color-bg);
  border-color: var(--color-border);
}

.cad-side__scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px;
}

.cad-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 9px;
}

.cad-section-title span { font-size: 11px; font-weight: 700; }
.cad-section-title small { color: var(--color-text-tertiary); font-size: 9px; }

.cad-create-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.cad-create-grid button {
  min-height: 58px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 5px;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: left;
}

.cad-create-grid button:hover:not(:disabled) {
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-bg));
}

.cad-create-grid button:disabled { opacity: 0.38; cursor: not-allowed; }
.cad-create-grid strong { color: inherit; font-size: 10px; }

.cad-tree-section {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}

.cad-text-action {
  padding: 0;
  border: 0;
  color: var(--color-primary);
  background: transparent;
  font-size: 9px;
}

.cad-empty {
  padding: 18px 10px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  text-align: center;
}

.cad-empty strong,
.cad-empty span { display: block; }
.cad-empty strong { font-size: 11px; }
.cad-empty span { margin-top: 4px; color: var(--color-text-tertiary); font-size: 9px; }

.cad-tree { display: grid; gap: 5px; }

.cad-tree-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cad-tree-row.is-selected {
  border-color: color-mix(in srgb, var(--color-primary) 52%, var(--color-border));
  box-shadow: inset 3px 0 0 var(--color-primary);
}

.cad-tree-row.is-after-rollback { opacity: 0.42; }

.cad-tree-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 6px;
  border: 0;
  color: inherit;
  background: transparent;
  text-align: left;
}

.cad-tree-index {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 99px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  font-size: 9px;
  font-weight: 700;
}

.cad-tree-main > span:last-child { min-width: 0; }
.cad-tree-main strong,
.cad-tree-main small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cad-tree-main strong { font-size: 10px; }
.cad-tree-main small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; }

.cad-tree-actions {
  display: grid;
  grid-template-columns: repeat(2, 24px);
  padding-right: 3px;
}

.cad-tree-actions button { width: 24px; height: 24px; }
.cad-tree-actions button:disabled { opacity: 0.25; }

.cad-stage-column {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 8px;
  padding: 8px;
  overflow: hidden;
}

.cad-stage-toolbar {
  min-height: 40px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 5px 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.cad-stage-toolbar__mobile { display: none; gap: 3px; }
.cad-toolbar-copy { min-width: 0; display: flex; align-items: center; gap: 7px; }
.cad-toolbar-copy strong,
.cad-toolbar-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cad-toolbar-copy strong { font-size: 11px; }
.cad-toolbar-copy small { color: var(--color-text-tertiary); font-size: 9px; }

.cad-live-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 99px;
  background: var(--color-success);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-success) 14%, transparent);
}

.cad-toolbar-actions { display: flex; align-items: center; gap: 3px; }
.cad-toolbar-actions > button:disabled { opacity: 0.28; }
.cad-toolbar-actions > .cad-edge-cancel {
  width: auto;
  padding: 0 9px;
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 7%, var(--color-bg));
  font-size: 9px;
}

.cad-segment {
  display: inline-flex;
  padding: 2px;
  margin-left: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cad-segment button {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 9px;
}

.cad-segment button.active {
  color: var(--color-text);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.cad-stage {
  position: relative;
  min-height: 260px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-bg);
}

.cad-stage > :first-child { position: absolute; inset: 0; }

.cad-kernel-error {
  position: absolute;
  z-index: 4;
  top: 12px;
  left: 50%;
  width: min(520px, calc(100% - 24px));
  transform: translateX(-50%);
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 38%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-surface) 92%, var(--color-danger) 8%);
  box-shadow: var(--shadow-2);
}

.cad-kernel-error strong,
.cad-kernel-error span { display: block; }
.cad-kernel-error strong { font-size: 11px; }
.cad-kernel-error span { margin-top: 3px; color: var(--color-text-secondary); font-size: 9px; line-height: 1.5; }

.cad-stage-facts {
  position: absolute;
  z-index: 3;
  left: 12px;
  bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border: 1px solid color-mix(in srgb, var(--color-border) 72%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 86%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(10px);
}
.cad-stage-facts span { color: var(--color-primary); font-size: 8px; font-weight: 800; letter-spacing: 0.05em; }
.cad-stage-facts strong { font-size: 10px; }

.cad-simulation-empty {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 7px;
  color: var(--color-text-tertiary);
  pointer-events: none;
}

.cad-simulation-empty strong { color: var(--color-text-secondary); font-size: 12px; }
.cad-simulation-empty span { font-size: 10px; }

.cad-inspector { display: grid; gap: 11px; }

.cad-feature-heading {
  display: grid;
  gap: 5px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--color-border);
}

.cad-feature-heading span { color: var(--color-primary); font-size: 9px; font-weight: 800; }

.cad-feature-heading input,
.cad-field input,
.cad-field select,
.cad-profile-points input {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-bg);
  font-size: 10px;
  outline: none;
}

.cad-feature-heading input:focus,
.cad-field input:focus,
.cad-field select:focus,
.cad-profile-points input:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 14%, transparent);
}

.cad-edit-sketch {
  height: 31px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 38%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-bg));
  font-size: 10px;
}

.cad-edit-sketch:hover {
  background: color-mix(in srgb, var(--color-primary) 11%, var(--color-bg));
}

.cad-field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.cad-transform-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.cad-field { display: grid; gap: 5px; }
.cad-field > span,
.cad-profile-points > span { color: var(--color-text-secondary); font-size: 9px; }

.cad-input-unit { position: relative; }
.cad-input-unit input { padding-right: 30px; }
.cad-input-unit i {
  position: absolute;
  top: 50%;
  right: 8px;
  transform: translateY(-50%);
  color: var(--color-text-tertiary);
  font-size: 8px;
  font-style: normal;
  pointer-events: none;
}

.cad-profile-points { display: grid; gap: 6px; }
.cad-profile-points > div { display: grid; grid-template-columns: 20px 1fr 1fr; gap: 5px; align-items: center; }
.cad-profile-points.is-sweep-path > div { grid-template-columns: 20px repeat(3, minmax(0, 1fr)); }
.cad-profile-points b { color: var(--color-text-tertiary); font-size: 9px; text-align: center; }
.cad-check-field { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 14px; }
.cad-check-field > span { flex: 1; }
.cad-field.cad-check-field input { width: 17px; height: 17px; padding: 0; }

.cad-profile-note {
  display: flex;
  justify-content: space-between;
  padding: 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-size: 9px;
}
.cad-profile-note span { color: var(--color-text-tertiary); }

.cad-inspector--empty {
  padding: 20px 10px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  text-align: center;
}
.cad-inspector--empty strong,
.cad-inspector--empty span { display: block; }
.cad-inspector--empty strong { font-size: 11px; }
.cad-inspector--empty span { margin-top: 4px; color: var(--color-text-tertiary); font-size: 9px; }

.cad-facts {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}

.cad-facts-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.cad-facts-grid > div { padding: 8px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); }
.cad-facts-grid span,
.cad-facts-grid strong { display: block; }
.cad-facts-grid span { color: var(--color-text-tertiary); font-size: 8px; }
.cad-facts-grid strong { margin-top: 3px; font-size: 10px; }

.cad-step-button {
  width: 100%;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 10px;
}
.cad-step-button:hover { color: var(--color-primary); border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border)); }

.cad-simulation-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 34%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 7%, var(--color-bg));
}

.cad-simulation-notice strong,
.cad-simulation-notice span { display: block; }
.cad-simulation-notice strong { font-size: 10px; }
.cad-simulation-notice span { margin-top: 3px; color: var(--color-text-secondary); font-size: 9px; line-height: 1.5; }

.cad-field > small {
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
}

.cad-toggle {
  height: 32px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 9px;
}

.cad-toggle > i {
  position: relative;
  width: 24px;
  height: 14px;
  flex: none;
  border-radius: 99px;
  background: var(--color-border);
}

.cad-toggle > i::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 99px;
  background: var(--color-surface);
  transition: transform 150ms ease;
}

.cad-toggle.active { color: var(--color-primary); border-color: color-mix(in srgb, var(--color-primary) 40%, var(--color-border)); }
.cad-toggle.active > i { background: var(--color-primary); }
.cad-toggle.active > i::after { transform: translateX(10px); }

.cad-run-button {
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  color: #fff;
  background: var(--color-primary);
  font-size: 11px;
  font-weight: 700;
}

.cad-run-button:hover:not(:disabled) { background: var(--color-primary-dark); }
.cad-run-button:disabled { opacity: 0.46; cursor: not-allowed; }

.cad-sim-boundary {
  margin: -3px 0 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.55;
}

.cad-fea-results { margin-top: 12px; }

.cad-convergence {
  display: grid;
  gap: 3px;
  margin-top: 8px;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}
.cad-convergence span { color: var(--color-text-tertiary); font-size: 8px; }
.cad-convergence strong { font-size: 9px; line-height: 1.45; }

.cad-warning-list {
  display: grid;
  gap: 5px;
  margin-top: 8px;
}

.cad-warning-list > div {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 8px;
  border-radius: var(--radius-xs);
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 8%, var(--color-bg));
  font-size: 8px;
  line-height: 1.45;
}

.cad-warning-list svg { flex: none; margin-top: 1px; }

@media (max-width: 1320px) {
  .cad-manual { grid-template-columns: 260px minmax(0, 1fr) 324px; }
}

@media (max-width: 1120px) {
  .cad-manual { grid-template-columns: minmax(0, 1fr); }
  .cad-side {
    position: absolute;
    z-index: 12;
    top: 0;
    bottom: 0;
    width: min(320px, calc(100vw - 40px));
    box-shadow: var(--shadow-2);
    transition: transform 180ms ease;
  }
  .cad-side--left { left: 0; transform: translateX(-105%); }
  .cad-side--right { right: 0; transform: translateX(105%); }
  .cad-side.is-open { transform: translateX(0); }
  .cad-stage-toolbar { grid-template-columns: auto minmax(0, 1fr) auto; }
  .cad-stage-toolbar__mobile { display: flex; }
  .cad-toolbar-copy small { display: none; }
}
</style>
