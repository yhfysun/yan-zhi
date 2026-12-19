<template>
  <Teleport to="body">
    <div v-if="open" class="dss3d-backdrop" @mousedown.self="emit('close')">
      <section class="dss3d" role="dialog" aria-modal="true" aria-labelledby="dss3d-title" tabindex="-1" @keydown.esc="emit('close')">
        <header class="dss3d-head">
          <div>
            <span>3D SCENE PREVIS · {{ project.aspect }}</span>
            <h2 id="dss3d-title">场景合成与演播帧</h2>
            <p>SC-{{ String(shot.no).padStart(3, '0') }} · {{ shot.title }}</p>
          </div>
          <div class="dss3d-head-status">
            <span :class="{ ready: realCharacterCount > 0 }">
              <UserRound :size="12" />
              {{ realCharacterCount }}/{{ shot.characterIds.length }} 真实角色模型
            </span>
            <span :class="{ ready: boundScene?.modelAsset?.status === 'ready' }">
              <Box :size="12" />
              {{ boundScene?.modelAsset?.status === 'ready' ? '场景 GLB 已绑定' : '灯光空间预演' }}
            </span>
            <span class="ready">
              <SunMedium :size="12" />
              {{ lightLabel }}
            </span>
            <span>
              <Palette :size="12" />
              {{ styleLabel }}
            </span>
            <span v-if="composition.effectPreset !== 'none'">
              <CloudRain :size="12" />
              {{ effectLabel }}
            </span>
          </div>
          <button type="button" class="dss3d-close" aria-label="关闭 3D 场景预演" @click="emit('close')">
            <X :size="17" />
          </button>
        </header>

        <div class="dss3d-body">
          <aside class="dss3d-library" aria-label="场景资源库">
            <section>
              <div class="dss3d-section-title">
                <FolderOpen :size="14" />
                <div>
                  <strong>我的 3D 素材库</strong>
                  <span>模型和贴图保存在本机，可跨镜头复用</span>
                </div>
              </div>
              <div class="dss3d-lib-tabs">
                <button type="button" :class="{ active: libraryTab === 'local' }" @click="libraryTab = 'local'">我的素材库</button>
                <button type="button" :class="{ active: libraryTab === 'network' }" @click="libraryTab = 'network'">资产网络</button>
              </div>
              <div v-if="libraryTab === 'network'" class="dss3d-network">
                <DramaAssetNetworkPanel
                  @import="onNetworkAssetImported"
                  @notify="(message: string) => emit('notify', message)"
                />
              </div>
              <div v-if="libraryTab === 'local'" class="dss3d-import-actions">
                <button type="button" :disabled="!!assetBusy" @click="customModelInput?.click()">
                  <LoaderCircle v-if="assetBusy === 'model'" :size="12" class="dss3d-spin" />
                  <Box v-else :size="12" />
                  导入模型
                </button>
                <button type="button" :disabled="!!assetBusy" @click="customTextureInput?.click()">
                  <LoaderCircle v-if="assetBusy === 'texture'" :size="12" class="dss3d-spin" />
                  <ImagePlus v-else :size="12" />
                  导入贴图
                </button>
                <button type="button" :disabled="!!assetBusy" @click="openPropGenerator">
                  <Sparkles :size="12" />
                  AI 生成道具
                </button>
              </div>
              <!-- 参数化道具：ygeo 内核本地生成（免费、毫秒级、尺寸精确），与 Meshy/TRELLIS 并列 -->
              <div class="dss3d-kernel-presets">
                <span class="dss3d-kernel-label">参数化道具（本地生成）</span>
                <button
                  v-for="preset in kernelPropPresets"
                  :key="preset.id"
                  type="button"
                  :disabled="!!assetBusy"
                  :title="`用几何内核生成 ${preset.label}`"
                  @click="addKernelProp(preset.id)"
                >
                  <LoaderCircle v-if="assetBusy === preset.id" :size="11" class="dss3d-spin" />
                  <Box v-else :size="11" />
                  <span>{{ preset.label }}</span>
                </button>
              </div>
              <input
                ref="customModelInput"
                class="dss3d-file-input"
                type="file"
                accept=".glb"
                @change="importCustomModel"
              />
              <input
                ref="customTextureInput"
                class="dss3d-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                @change="importCustomTexture"
              />
              <div v-if="libraryTab === 'local' && customModels.length" class="dss3d-my-list">
                <button
                  v-for="asset in customModels"
                  :key="asset.id"
                  type="button"
                  :title="`添加 ${asset.name}`"
                  @click="addCustomModelAsset(asset)"
                >
                  <Box :size="11" />
                  <span>{{ asset.name }}</span>
                  <small>{{ formatAssetSize(asset.size) }}</small>
                  <span
                    class="dss3d-lib-del"
                    role="button"
                    aria-label="删除素材"
                    :title="`从素材库删除 ${asset.name}`"
                    @click.stop="removeCustomModel(asset)"
                  >
                    <Trash2 :size="11" />
                  </span>
                </button>
              </div>
              <div v-if="libraryTab === 'local' && customTextures.length" class="dss3d-texture-list">
                <button
                  v-for="texture in customTextures.slice(0, 8)"
                  :key="texture.id"
                  type="button"
                  :class="{ active: selectedProp?.textureAssetId === texture.id }"
                  :title="selectedProp ? `应用到 ${selectedProp.label}` : '先选择一个道具再应用贴图'"
                  @click="applyTextureAsset(texture)"
                >
                  <img :src="customTexturePreviews[texture.id]" alt="" />
                  <span>{{ texture.name }}</span>
                </button>
              </div>
              <p v-if="libraryTab === 'local' && !customModels.length && !customTextures.length" class="dss3d-assets-empty">
                还没有自定义素材。导入 GLB 或贴图后，会一直保存在本机素材库。
              </p>
            </section>

            <section>
              <div class="dss3d-section-title">
                <LayoutTemplate :size="14" />
                <div>
                  <strong>场景模板</strong>
                  <span>一键建立常见生活与工作空间</span>
                </div>
              </div>
              <div class="dss3d-template-grid">
                <button
                  v-for="template in DRAMA_SCENE_TEMPLATES"
                  :key="template.id"
                  type="button"
                  @click="applyTemplate(template)"
                >
                  <strong>{{ template.label }}</strong>
                  <span>{{ template.detail }}</span>
                  <small>应用</small>
                </button>
              </div>
            </section>

            <DramaSkillPicker
              :project="project"
              :shot="shot"
              :session-skill-ids="sessionSkillIds || []"
              @set-shot-skill="(binding) => emit('set-shot-skill', { shotId: shot.id, binding })"
              @set-project-skill="(binding) => emit('set-project-skill', binding)"
              @set-session-skills="(skillIds) => emit('set-session-skills', skillIds)"
            />

            <DramaCameraControl
              :model-value="currentCameraSpec"
              @update:model-value="(cameraSpec) => emit('camera-spec-change', { shotId: shot.id, cameraSpec })"
            />

            <DramaImageTools
              v-if="libtv"
              :project="project"
              :shot="shot"
              :libtv="libtv"
              @derived="(payload) => emit('image-derived', { shotId: shot.id, ...payload })"
              @notify="(message) => emit('notify', message)"
            />

            <section>
              <div class="dss3d-section-title">
                <Boxes :size="14" />
                <div>
                  <strong>内置道具</strong>
                  <span>程序几何 + 木纹 / 织物 / 金属 / 屏幕贴图</span>
                </div>
              </div>
              <div class="dss3d-category-tabs" role="tablist" aria-label="道具分类">
                <button
                  v-for="category in DRAMA_SCENE_PROP_CATEGORIES"
                  :key="category.id"
                  type="button"
                  role="tab"
                  :aria-selected="activePropCategory === category.id"
                  :class="{ active: activePropCategory === category.id }"
                  @click="activePropCategory = category.id"
                >
                  {{ category.label }}
                </button>
              </div>
              <div class="dss3d-prop-grid">
                <button
                  v-for="item in filteredSceneProps"
                  :key="item.kind"
                  type="button"
                  :title="item.detail"
                  @click="addProp(item.kind)"
                >
                  <Plus :size="11" />
                  <span>{{ item.label }}</span>
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <LampCeiling :size="14" />
                <div>
                  <strong>场景灯光</strong>
                  <span>灯光预设与 HDRI 分开控制</span>
                </div>
              </div>
              <div class="dss3d-list">
                <button
                  v-for="item in DRAMA_LIGHT_PRESET_OPTIONS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.lightPreset === item.id }"
                  @click="composition.lightPreset = item.id"
                >
                  <span>
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.detail }}</small>
                  </span>
                  <Check v-if="composition.lightPreset === item.id" :size="13" />
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <Building2 :size="14" />
                <div>
                  <strong>场景空间</strong>
                  <span>没有场景 GLB 时也能建立基础空间</span>
                </div>
              </div>
              <div class="dss3d-list">
                <button
                  v-for="item in DRAMA_SPACE_PRESET_OPTIONS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.spacePreset === item.id }"
                  @click="composition.spacePreset = item.id"
                >
                  <span>
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.detail }}</small>
                  </span>
                  <Check v-if="composition.spacePreset === item.id" :size="13" />
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <Palette :size="14" />
                <div>
                  <strong>画面风格</strong>
                  <span>写实、动漫、纪实和黑色电影</span>
                </div>
              </div>
              <div class="dss3d-style-grid">
                <button
                  v-for="item in DRAMA_STYLE_PRESET_OPTIONS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.stylePreset === item.id }"
                  @click="composition.stylePreset = item.id"
                >
                  <strong>{{ item.label }}</strong>
                  <span>{{ item.detail }}</span>
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <CloudRain :size="14" />
                <div>
                  <strong>内置特效</strong>
                  <span>轻量动态粒子，不依赖外部插件</span>
                </div>
              </div>
              <div class="dss3d-effect-list">
                <button
                  v-for="item in DRAMA_EFFECT_PRESET_OPTIONS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.effectPreset === item.id }"
                  @click="composition.effectPreset = item.id"
                >
                  <strong>{{ item.label }}</strong>
                  <small>{{ item.detail }}</small>
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <Shirt :size="14" />
                <div>
                  <strong>戏服材质</strong>
                  <span>改色与提示词锚点，不做静态服装硬套</span>
                </div>
              </div>
              <div class="dss3d-list">
                <button
                  v-for="item in DRAMA_OUTFIT_PRESETS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.outfitPresetId === item.id }"
                  @click="composition.outfitPresetId = item.id"
                >
                  <span>
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.description }}</small>
                  </span>
                  <Check v-if="composition.outfitPresetId === item.id" :size="13" />
                </button>
              </div>
            </section>

            <section>
              <div class="dss3d-section-title">
                <CloudSun :size="14" />
                <div>
                  <strong>环境光</strong>
                  <span>Poly Haven CC0 · 网络加载</span>
                </div>
              </div>
              <div class="dss3d-env-grid">
                <button
                  v-for="item in DRAMA_ENVIRONMENTS"
                  :key="item.id"
                  type="button"
                  :class="{ active: composition.environmentPreset === item.id }"
                  @click="composition.environmentPreset = item.id"
                >
                  <span>{{ item.label }}</span>
                  <small>{{ item.detail }}</small>
                </button>
              </div>
              <a
                class="dss3d-license-link"
                :href="environmentById(composition.environmentPreset).sourceUrl"
                target="_blank"
                rel="noreferrer"
              >
                查看当前 HDRI 来源与 CC0 许可
                <ExternalLink :size="11" />
              </a>
            </section>
          </aside>

          <main class="dss3d-stage">
            <div class="dss3d-canvas-wrap">
              <canvas ref="canvasRef" class="dss3d-canvas" :aria-label="`${shot.title} 3D 场景预演`" />
              <div class="dss3d-frame-mask" aria-hidden="true" />
              <div class="dss3d-aspect-frame" :class="aspectClass" aria-hidden="true">
                <span>{{ project.aspect }}</span>
              </div>
              <div class="dss3d-live">
                <i />
                LIVE PREVIS
                <span>{{ project.aspect }}</span>
              </div>
              <div v-if="loading" class="dss3d-state" role="status">
                <span class="dss3d-spinner" />
                <strong>正在装配角色、场景和灯光</strong>
                <small>真实模型从本机 3D 资产库读取</small>
              </div>
              <div v-else-if="fatalError" class="dss3d-state is-error" role="alert">
                <TriangleAlert :size="28" />
                <strong>3D 场景预演不可用</strong>
                <small>{{ fatalError }}</small>
              </div>
              <div v-if="recordingProgress > 0" class="dss3d-record">
                <CircleDot :size="13" />
                <span>正在录制 {{ Math.round(recordingProgress * 100) }}%</span>
              </div>
              <div class="dss3d-view-tools">
                <button type="button" title="重置机位" aria-label="重置机位" @click="resetCamera">
                  <Focus :size="15" />
                </button>
                <button type="button" title="保存当前机位" aria-label="保存当前机位" @click="captureFrame()">
                  <Camera :size="15" />
                </button>
                <button type="button" title="导出转台预演视频" aria-label="导出转台预演视频" :disabled="!!busyKind" @click="exportPrevis">
                  <Video :size="15" />
                </button>
              </div>
            </div>
            <section class="dss3d-timeline" aria-label="场景动画关键帧">
              <div class="dss3d-timeline-head">
                <button type="button" class="dss3d-play" :aria-pressed="timelinePlaying" @click="toggleTimelinePlayback">
                  <Pause v-if="timelinePlaying" :size="13" />
                  <Play v-else :size="13" />
                  {{ timelinePlaying ? '暂停' : '播放' }}
                </button>
                <label class="dss3d-time-field">
                  <span>当前</span>
                  <input :value="timelineTime.toFixed(2)" type="number" min="0" :max="animationDuration" step="0.05" @change="setTimelineTimeInput" />
                  <small>秒</small>
                </label>
                <label class="dss3d-duration-field">
                  <span>时长</span>
                  <input :value="animationDuration" type="number" min="1" max="30" step="1" @change="setAnimationDuration" />
                  <small>秒</small>
                </label>
                <label class="dss3d-loop-field">
                  <input :checked="animationLoop" type="checkbox" @change="setAnimationLoop" />
                  循环
                </label>
                <span class="dss3d-timeline-spacer" />
                <button type="button" class="dss3d-keyframe-add" :disabled="!selectedTarget" @click="addOrUpdateKeyframe">
                  <DiamondPlus :size="13" />
                  添加关键帧
                </button>
                <button type="button" class="dss3d-keyframe-delete" :disabled="!selectedKeyframeId" @click="deleteSelectedKeyframe">
                  <Trash2 :size="12" />
                </button>
              </div>
              <div class="dss3d-timeline-body">
                <div class="dss3d-ruler">
                  <input
                    :value="timelineTime"
                    type="range"
                    min="0"
                    :max="animationDuration"
                    step="0.01"
                    aria-label="动画时间"
                    @input="setTimelineTime"
                  />
                  <span class="dss3d-playhead" :style="{ left: `${timelinePercent}%` }" />
                </div>
                <div v-if="animationTracks.length" class="dss3d-track-list">
                  <div v-for="track in animationTracks" :key="`${track.targetKind}:${track.targetId}`" class="dss3d-track-row">
                    <span class="dss3d-track-label">{{ trackLabel(track) }}</span>
                    <div class="dss3d-track-lane">
                      <span class="dss3d-track-line" />
                      <button
                        v-for="keyframe in track.keyframes"
                        :key="keyframe.id"
                        type="button"
                        class="dss3d-keyframe"
                        :class="{
                          active: selectedKeyframeId === keyframe.id,
                          action: !!keyframe.action,
                        }"
                        :style="{ left: `${keyframePercent(keyframe.time)}%` }"
                        :title="`${keyframe.time.toFixed(2)} 秒${keyframe.action ? ` · ${actionLabel(keyframe.action)}` : ''}`"
                        :aria-label="`${trackLabel(track)} ${keyframe.time.toFixed(2)} 秒关键帧`"
                        @click="selectKeyframe(track, keyframe)"
                      />
                    </div>
                  </div>
                </div>
                <div v-else class="dss3d-track-empty">
                  拖动角色或道具后，把时间移到目标位置并添加第一个关键帧。
                </div>
              </div>
            </section>
            <div class="dss3d-stage-foot">
              <div>
                <strong>演播帧用于图生视频首帧</strong>
                <span>转台视频只检查空间和灯光，不会冒充最终成片。</span>
              </div>
              <span class="dss3d-physics-chip">重力落地 · 表面吸附 · 摩擦惯性 · 墙体碰撞 · 视口裁剪</span>
              <div class="dss3d-warning" v-if="warnings.length" role="status">
                <CircleAlert :size="12" />
                <span :title="warnings.join('\n')">{{ warnings[0] }}</span>
              </div>
            </div>
          </main>

          <aside class="dss3d-inspector" aria-label="场景与镜头设置">
            <section v-if="selectedProp" class="dss3d-selected">
              <div class="dss3d-inspector-head">
                <div>
                  <span>已选道具</span>
                  <strong>{{ selectedProp.label }}</strong>
                </div>
                <div class="dss3d-icon-actions">
                  <button type="button" title="复制道具" aria-label="复制道具" @click="duplicateSelectedProp">
                    <Copy :size="14" />
                  </button>
                  <button type="button" class="danger" title="删除道具" aria-label="删除道具" @click="removeSelectedProp">
                    <Trash2 :size="14" />
                  </button>
                </div>
              </div>
              <div class="dss3d-nudge-grid">
                <button type="button" @click="nudgeProp(-0.25, 0)">左移</button>
                <button type="button" @click="nudgeProp(0.25, 0)">右移</button>
                <button type="button" @click="nudgeProp(0, -0.25)">前移</button>
                <button type="button" @click="nudgeProp(0, 0.25)">后移</button>
                <button type="button" @click="rotateSelected(-15)">左转 15°</button>
                <button type="button" @click="rotateSelected(15)">右转 15°</button>
              </div>
              <label class="dss3d-slider">
                <span>横向位置 <b>{{ selectedProp.x.toFixed(2) }}</b></span>
                <input v-model.number="selectedProp.x" type="range" min="-5" max="5" step="0.05" />
              </label>
              <label class="dss3d-slider">
                <span>纵深位置 <b>{{ selectedProp.z.toFixed(2) }}</b></span>
                <input v-model.number="selectedProp.z" type="range" min="-5" max="5" step="0.05" />
              </label>
              <label class="dss3d-slider">
                <span>高度 <b>{{ selectedProp.y.toFixed(2) }}</b></span>
                <input v-model.number="selectedProp.y" type="range" min="-0.1" max="3" step="0.02" />
              </label>
              <label class="dss3d-slider">
                <span>缩放 <b>{{ selectedProp.scale.toFixed(2) }}</b></span>
                <input v-model.number="selectedProp.scale" type="range" min="0.3" max="2.5" step="0.05" />
              </label>
              <button
                v-if="selectedProp.textureAssetId"
                type="button"
                class="dss3d-text-button"
                @click="removeSelectedTexture"
              >
                移除自定义贴图 · {{ selectedProp.textureName || '本机贴图' }}
              </button>
              <button type="button" class="dss3d-text-button" @click="selectedPropId = ''">取消选择</button>
            </section>

            <section v-else-if="selectedActor" class="dss3d-selected dss3d-actor-editor">
              <div class="dss3d-inspector-head">
                <div>
                  <span>已选角色</span>
                  <strong>{{ selectedActor.name }}</strong>
                </div>
                <span class="dss3d-tag">{{ actionLabel(selectedAction) }}</span>
              </div>
              <p class="dss3d-actor-tip">直接在画布拖动可改变站位；动作会实时套到 VRM 骨骼，并在关键帧中保存。</p>
              <div class="dss3d-model-row">
                <div class="dss3d-model-row-head">
                  <span
                    class="dss3d-model-state"
                    :class="{ ready: selectedActor.modelAsset?.status === 'ready' && selectedActor.modelAsset?.source === 'local' }"
                  >
                    {{ selectedActor.modelAsset?.status === 'ready' && selectedActor.modelAsset?.source === 'local'
                      ? '真实形象已绑定'
                      : '内置 VRM 替身' }}
                  </span>
                  <span class="dss3d-model-actions">
                    <button type="button" class="dss3d-mini-action" @click="openCharacterGenerator">
                      <Sparkles :size="11" /> AI 生成形象
                    </button>
                    <button type="button" class="dss3d-mini-action" @click="characterModelInput?.click()">
                      <Box :size="11" /> 绑定本机模型
                    </button>
                  </span>
                </div>
                <input ref="characterModelInput" class="dss3d-file-input" type="file" accept=".glb,.vrm" @change="bindCharacterLocalModel" />
                <small>GLB 形象按站位移动（无骨骼动作动画）；需要骨骼动作请用内置 VRM 替身或导入 VRM。</small>
              </div>
              <div class="dss3d-actor-actions">
                <button
                  v-for="action in DRAMA_CHARACTER_ACTIONS"
                  :key="action.id"
                  type="button"
                  :class="{ active: selectedAction === action.id }"
                  :title="action.detail"
                  @click="previewCharacterAction(action.id)"
                >
                  {{ action.label }}
                </button>
              </div>
              <label class="dss3d-slider">
                <span>画面横向 <b>{{ actorStageX.toFixed(2) }}</b></span>
                <input :value="actorStageX" type="range" min="0.08" max="0.92" step="0.01" @input="setActorStageX" />
              </label>
              <label class="dss3d-slider">
                <span>画面纵深 <b>{{ actorStageY.toFixed(2) }}</b></span>
                <input :value="actorStageY" type="range" min="0.12" max="0.92" step="0.01" @input="setActorStageY" />
              </label>
              <button type="button" class="dss3d-text-button" @click="selectedActorId = ''">取消选择</button>
            </section>

            <section v-else class="dss3d-shot-card">
              <div class="dss3d-inspector-head">
                <div>
                  <span>当前镜头</span>
                  <strong>{{ shot.shotSize }} · {{ shot.duration }} 秒</strong>
                </div>
                <span class="dss3d-tag">{{ shot.characterIds.length }} 人</span>
              </div>
              <p>{{ shot.action }}</p>
              <dl>
                <div><dt>场景</dt><dd>{{ boundScene?.name || shot.stage.location }}</dd></div>
                <div><dt>机位</dt><dd>{{ shot.stage.camera.angle }} · {{ shot.stage.camera.movement }}</dd></div>
                <div><dt>轴线</dt><dd>{{ shot.stage.camera.axis }}</dd></div>
              </dl>
              <div class="dss3d-model-row">
                <div class="dss3d-model-row-head">
                  <span class="dss3d-model-state" :class="{ ready: boundScene?.modelAsset?.status === 'ready' }">
                    {{ boundScene?.modelAsset?.status === 'ready' ? '已绑定真实 GLB 场景' : '程序空间预演' }}
                  </span>
                  <span class="dss3d-model-actions">
                    <button type="button" class="dss3d-mini-action" @click="openSceneGenerator">
                      <Sparkles :size="11" /> AI 生成场景
                    </button>
                    <button type="button" class="dss3d-mini-action" @click="sceneModelInput?.click()">
                      <Box :size="11" /> 绑定本机模型
                    </button>
                  </span>
                </div>
                <input ref="sceneModelInput" class="dss3d-file-input" type="file" accept=".glb" @change="bindSceneLocalModel" />
                <small>绑定 GLB 后，真实场景模型会替代程序化空间（仅 3D 预演用途）。</small>
              </div>
            </section>

            <section>
              <div class="dss3d-inspector-head">
                <div>
                  <span>已保存演播产物</span>
                  <strong>{{ references.length }} 个</strong>
                </div>
              </div>
              <div v-if="references.length" class="dss3d-renders">
                <article v-for="reference in [...references].reverse()" :key="reference.id">
                  <img
                    v-if="reference.kind === 'still'"
                    :src="renderUrl(reference)"
                    :alt="`${shot.title} 演播帧`"
                  />
                  <div v-else class="dss3d-video-mark">
                    <Film :size="18" />
                    <span>{{ reference.durationSec?.toFixed(1) }}s</span>
                  </div>
                  <div>
                    <strong>{{ reference.kind === 'still' ? '演播帧' : '转台预演' }}</strong>
                    <small>{{ reference.width }}×{{ reference.height }}</small>
                  </div>
                </article>
              </div>
              <div v-else class="dss3d-empty">
                <Camera :size="20" />
                <span>还没有导出。先摆好道具、灯光和机位，再保存演播帧。</span>
              </div>
            </section>

            <!-- 方案 §5.3 / §5.5 / §10：镜头生产工作面（状态、参考矩阵、外部任务、验收中心） -->
            <section class="dss3d-libtv" aria-label="镜头生产状态">
              <div class="dss3d-inspector-head">
                <div>
                  <span>镜头生产</span>
                  <strong>{{ engineDisplayLabel }}</strong>
                </div>
                <div class="dss3d-inspector-actions">
                  <button
                    v-if="allTasks.length"
                    type="button"
                    class="dss3d-mini-action"
                    :disabled="extBusy"
                    @click="refreshExternalTasks"
                  >
                    {{ extBusy ? '回读中…' : '刷新任务' }}
                  </button>
                  <DramaShotProductionBadge :state="prodState" />
                </div>
              </div>

              <DramaReferenceMatrix
                :references="matrixRefs"
                :contract="matrixContract"
                :requested-duration-sec="shot.duration"
                @remove-reference="removeMatrixReference"
              />

              <!-- P2 · 对比视图：同镜头多任务（多模型 / 语言变体）并列，按更新时间倒序 -->
              <div v-for="task in allTasks" :key="task.id" class="dss3d-ext-task" :class="`is-${task.status}`">
                <div class="dss3d-ext-task-head">
                  <strong>{{ task.engine === 'happywan' ? 'HappyWan' : 'LibTV' }} 任务 · {{ task.status }}<small v-if="task.modelKey"> · {{ task.modelKey }}</small></strong>
                  <span v-if="task.status === 'queued' || task.status === 'running'">
                    已等待 {{ formatWaited(taskWaitedSec(task, nowTick)) }}
                  </span>
                </div>
                <dl>
                  <div v-if="task.modelKey"><dt>模型</dt><dd>{{ task.modelKey }}</dd></div>
                  <div><dt>任务 ID</dt><dd>{{ task.taskId || task.id }}</dd></div>
                  <div v-if="task.estimatedCostCny !== undefined"><dt>预估费用</dt><dd>¥{{ task.estimatedCostCny.toFixed(2) }}</dd></div>
                  <div v-if="task.actualCostCny !== undefined"><dt>实际费用</dt><dd>¥{{ task.actualCostCny.toFixed(2) }}</dd></div>
                  <div v-if="task.traceId"><dt>Trace</dt><dd>{{ task.traceId }}</dd></div>
                </dl>
                <p v-if="task.error" class="dss3d-ext-task-error" role="alert">{{ task.error }}</p>
                <button
                  v-if="task.status === 'failed' || task.status === 'cancelled'"
                  type="button"
                  class="dss3d-mini-action"
                  :disabled="extBusy || task.submissionUnknown"
                  @click="retryExternalTask(task.id)"
                >
                  {{ task.submissionUnknown ? '结果未知，不可自动重试' : extBusy ? '回读中…' : '按原幂等键恢复' }}
                </button>
                <small v-else-if="task.status === 'queued' || task.status === 'running'">
                  重启后任务仍在，进度按原任务 ID 回读，不会重复提交。
                </small>
              </div>
              <p v-if="!allTasks.length && isLibtvEngine && libtvConnected === false" class="dss3d-ext-task-hint">
                LibTV 未连接：请先在提案阶段完成授权，再提交外部渲染任务。
              </p>
              <p v-else-if="!allTasks.length && isHappywanEngine && happywanReady === false" class="dss3d-ext-task-hint">
                HappyWan CLI 未就绪：{{ happywanDetail }}
              </p>
              <p v-else-if="!allTasks.length && isExternalEngine" class="dss3d-ext-task-hint">
                本镜还没有外部渲染任务。生成前会先出确认单。
              </p>

              <!-- P2 · 高级生产：多模型对比 / 变体矩阵 / 时间窗编辑（走 model_compare / variant_matrix / shot_edit） -->
              <div v-if="isLibtvEngine && libtv" class="dss3d-p2">
                <div class="dss3d-inspector-head">
                  <div>
                    <span>高级生产 · P2</span>
                    <strong>对比 / 变体 / 时间窗</strong>
                  </div>
                </div>
                <div class="dss3d-p2-tabs" role="tablist">
                  <button type="button" :class="{ 'is-on': p2Tab === 'compare' }" @click="p2Tab = 'compare'">多模型对比</button>
                  <button type="button" :class="{ 'is-on': p2Tab === 'variant' }" @click="p2Tab = 'variant'">变体矩阵</button>
                  <button type="button" :class="{ 'is-on': p2Tab === 'edit' }" @click="p2Tab = 'edit'">时间窗编辑</button>
                </div>
                <DramaModelComparePanel
                  v-if="p2Tab === 'compare'"
                  :libtv="libtv"
                  :project-id="project.id"
                  :shot-id="shot.id"
                  :recipe="engineRecipe"
                  :duration-sec="shot.duration"
                  :connected="libtvConnected !== false"
                  @notify="emit('notify', $event)"
                />
                <DramaVariantMatrixPanel
                  v-else-if="p2Tab === 'variant'"
                  :libtv="libtv"
                  :project-id="project.id"
                  :shot-id="shot.id"
                  :recipe="engineRecipe"
                  :duration-sec="shot.duration"
                  :connected="libtvConnected !== false"
                  @notify="emit('notify', $event)"
                />
                <DramaShotEditPanel
                  v-else
                  :libtv="libtv"
                  :project-id="project.id"
                  :shot="shot"
                  :recipe="engineRecipe"
                  :connected="libtvConnected !== false"
                  @notify="emit('notify', $event)"
                />
              </div>

              <div class="dss3d-evidence">
                <div class="dss3d-inspector-head">
                  <div>
                    <span>验收中心 · 七项证据</span>
                    <strong>
                      {{ evidenceVerdict.verdict === 'approved' ? '全部通过'
                        : evidenceVerdict.verdict === 'redo' ? `需重做（${evidenceVerdict.failedKeys.length} 项失败）`
                        : `待检查 ${evidenceVerdict.pendingKeys.length} 项` }}
                    </strong>
                  </div>
                </div>
                <ul class="dss3d-evidence-list">
                  <li v-for="item in evidenceChecklist" :key="item.key" :class="`is-${item.status}`">
                    <div class="dss3d-evidence-item-head">
                      <strong>{{ item.label }}</strong>
                      <span class="dss3d-evidence-actions">
                        <button type="button" :class="{ active: item.status === 'pass' }" @click="setEvidenceStatus(item.key, 'pass')">通过</button>
                        <button type="button" :class="{ active: item.status === 'fail' }" @click="setEvidenceStatus(item.key, 'fail')">失败</button>
                        <button type="button" :class="{ active: item.status === 'not-applicable' }" @click="setEvidenceStatus(item.key, 'not-applicable')">不适用</button>
                      </span>
                    </div>
                    <small>{{ item.detail }}</small>
                    <input
                      v-model="item.note"
                      class="dss3d-evidence-note"
                      :placeholder="`${item.label}说明（可选）`"
                    />
                  </li>
                </ul>
                <input
                  v-model="evidenceNoteDraft"
                  class="dss3d-evidence-note"
                  placeholder="验收备注 / 重做说明"
                />
                <div class="dss3d-evidence-actions-row">
                  <button type="button" class="dss3d-mini-action" :disabled="evidenceBusy" @click="submitEvidenceReview">
                    {{ evidenceBusy ? '提交中…' : '提交验收结果' }}
                  </button>
                  <button type="button" class="dss3d-mini-action" :disabled="evidenceVerdict.verdict !== 'redo'" @click="redoShot(false)">
                    局部重做
                  </button>
                  <button type="button" class="dss3d-mini-action" @click="redoShot(true)">
                    整镜重拍
                  </button>
                </div>
                <p v-if="evidenceVerdict.verdict === 'approved'" class="dss3d-evidence-pass">
                  验收通过：产物可进入剪辑与素材库。
                </p>
              </div>
            </section>

            <section class="dss3d-submit">
              <button type="button" class="dss3d-secondary" :disabled="!!busyKind || loading" @click="exportPrevis">
                <Video :size="14" />
                {{
                  busyKind === 'previs'
                    ? `录制 ${Math.round(recordingProgress * 100)}%`
                    : animationTracks.length
                      ? '导出动作预演'
                      : '导出 4 秒转台预演'
                }}
              </button>
              <button type="button" class="dss3d-secondary" :disabled="!!busyKind || loading" @click="captureFrame()">
                <Camera :size="14" />
                {{ busyKind === 'still' ? '保存中…' : '保存演播帧' }}
              </button>
              <button type="button" class="dss3d-primary" :disabled="!!busyKind || loading" @click="saveAndGenerateVideo">
                <Clapperboard :size="15" />
                {{ busyKind === 'still' ? '准备首帧…' : '生成镜头视频' }}
              </button>
              <p v-if="actionError" class="dss3d-error" role="alert">{{ actionError }}</p>
            </section>
          </aside>
        </div>
      </section>
    </div>
  </Teleport>

  <Drama3dGenerator
    v-if="generatorOpen"
    :open="generatorOpen"
    :project-id="project.id"
    :target-kind="generatorKind"
    :target-id="generatorTargetId"
    :target-name="generatorTargetName"
    :default-prompt="generatorPromptValue"
    @close="generatorOpen = false"
    @generated="applyGeneratedModel"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Box,
  Boxes,
  Building2,
  Camera,
  Check,
  CircleAlert,
  CircleDot,
  Clapperboard,
  CloudRain,
  CloudSun,
  Copy,
  DiamondPlus,
  ExternalLink,
  Film,
  Focus,
  FolderOpen,
  ImagePlus,
  LampCeiling,
  LayoutTemplate,
  LoaderCircle,
  Palette,
  Pause,
  Play,
  Plus,
  Sparkles,
  Shirt,
  SunMedium,
  Trash2,
  TriangleAlert,
  UserRound,
  Video,
  X,
} from 'lucide-vue-next';
import {
  DRAMA_SCENE_LIGHT_LABELS,
  DRAMA_SCENE_PROP_LABELS,
  evaluateDramaShotEvidence,
  dramaCameraSpecForShot,
  normalizeDramaEngineRecipe,
  normalizeDramaSceneComposition,
  type DramaCameraSpec,
  type DramaCharacter,
  type DramaCharacterModelAsset,
  type DramaEvidenceChecklistItem,
  type DramaEvidenceChecklistKey,
  type DramaImageDerivation,
  type DramaMediaReference,
  type DramaProject,
  type DramaCharacterAction,
  type DramaRenderReference,
  type DramaScene,
  type DramaSceneAnimationTrack,
  type DramaSceneComposition,
  type DramaSceneKeyframe,
  type DramaSceneModelAsset,
  type DramaSceneProp,
  type DramaScenePropKind,
  type DramaShot,
  type DramaSkillBinding,
} from '@yan-zhi/shared';
import { API_BASE, api, withMediaAuthQuery } from '../../api/client';
import {
  deleteDrama3dAsset,
  importDrama3dFile,
  importDramaTextureFile,
  listDrama3dAssets,
  listDramaTextureAssets,
  type Drama3dAssetRecord,
  type DramaTextureAssetRecord,
} from './drama3dAssets';
import {
  DRAMA_KERNEL_PROP_PRESETS as kernelPropPresets,
  addKernelPropPreset,
  summarizeKernelProp,
} from './dramaKernelProps';
import {
  formatWaited,
  latestExternalTask,
  matrixReferences,
  mergeEvidenceChecklist,
  recipeContract,
  shotProductionState,
  taskWaitedSec,
} from './dramaLibtvUi';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import DramaReferenceMatrix from './DramaReferenceMatrix.vue';
import DramaSkillPicker from './DramaSkillPicker.vue';
import DramaCameraControl from './DramaCameraControl.vue';
import DramaImageTools from './DramaImageTools.vue';
import DramaShotProductionBadge from './DramaShotProductionBadge.vue';
import DramaModelComparePanel from './DramaModelComparePanel.vue';
import DramaVariantMatrixPanel from './DramaVariantMatrixPanel.vue';
import DramaShotEditPanel from './DramaShotEditPanel.vue';
import Drama3dGenerator from './Drama3dGenerator.vue';
import DramaAssetNetworkPanel from './DramaAssetNetworkPanel.vue';
import {
  DRAMA_CHARACTER_ACTIONS,
  DRAMA_ENVIRONMENTS,
  DRAMA_EFFECT_PRESET_OPTIONS,
  DRAMA_LIGHT_PRESET_OPTIONS,
  DRAMA_OUTFIT_PRESETS,
  DRAMA_SCENE_PROP_CATEGORIES,
  DRAMA_SCENE_PROPS,
  DRAMA_SCENE_TEMPLATES,
  DRAMA_SPACE_PRESET_OPTIONS,
  DRAMA_STYLE_PRESET_OPTIONS,
  environmentById,
  type DramaScenePropCategory,
  type DramaSceneTemplate,
} from './dramaSceneLibrary';
import { DramaSceneRenderer } from './dramaSceneRenderer';

const props = defineProps<{
  open: boolean;
  project: DramaProject;
  shot: DramaShot;
  /** LibTV 通道（可选）：验收与外部任务操作经由 drama_project 工具走服务端。 */
  libtv?: DramaLibtvChannel;
  libtvConnected?: boolean;
  sessionSkillIds?: string[];
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'saved', reference: DramaRenderReference): void;
  (event: 'generate-video', shotId: string): void;
  (event: 'composition-change', composition: DramaSceneComposition): void;
  (event: 'actor-transform', payload: { characterId: string; x: number; y: number; rotationY: number }): void;
  (event: 'notify', message: string): void;
  (event: 'patch-scene', payload: { sceneId: string; patch: Partial<DramaScene> }): void;
  (event: 'patch-character', payload: { characterId: string; patch: Partial<DramaCharacter> }): void;
  (event: 'patch-shot', payload: { shotId: string; patch: Partial<DramaShot> }): void;
  (event: 'compare-submit', payload: { shotId: string; models: string[]; language?: string }): void;
  (event: 'set-shot-skill', payload: { shotId: string; binding?: DramaSkillBinding }): void;
  (event: 'set-project-skill', binding?: DramaSkillBinding): void;
  (event: 'set-session-skills', skillIds: string[]): void;
  (event: 'camera-spec-change', payload: { shotId: string; cameraSpec: DramaCameraSpec }): void;
  (event: 'image-derived', payload: {
    shotId: string;
    derivation: DramaImageDerivation;
    reference?: DramaMediaReference;
  }): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const loading = ref(true);
const fatalError = ref('');
const actionError = ref('');
const warnings = ref<string[]>([]);
const busyKind = ref<'' | 'still' | 'previs'>('');
const recordingProgress = ref(0);
const selectedPropId = ref('');
const selectedActorId = ref('');
const selectedKeyframeId = ref('');
const timelineTime = ref(0);
const timelinePlaying = ref(false);
const actorPreviewActions = reactive<Record<string, DramaCharacterAction>>({});
const activePropCategory = ref<DramaScenePropCategory>('furniture');
const customModelInput = ref<HTMLInputElement | null>(null);
const customTextureInput = ref<HTMLInputElement | null>(null);
const customModels = ref<Drama3dAssetRecord[]>([]);
const customTextures = ref<DramaTextureAssetRecord[]>([]);
const customTexturePreviews = ref<Record<string, string>>({});
const assetBusy = ref('');
const generatorOpen = ref(false);
const references = ref<DramaRenderReference[]>([...(props.shot.renderReferences || [])]);
const composition = ref<DramaSceneComposition>(initialComposition());
let renderer: DramaSceneRenderer | null = null;
let initVersion = 0;
let timelineRaf = 0;
let timelineStartedAt = 0;
let compositionEmitTimer: ReturnType<typeof setTimeout> | null = null;
let actorTransformTimer: ReturnType<typeof setTimeout> | null = null;
const pendingActorTransforms = new Map<string, { characterId: string; x: number; y: number; rotationY: number }>();

const boundScene = computed(() => props.project.scenes.find((scene) => scene.id === props.shot.sceneId));
const realCharacterCount = computed(() => props.shot.characterIds.filter((id) => {
  const asset = props.project.characters.find((character) => character.id === id)?.modelAsset;
  return !!asset
    && (asset.kind === 'vrm' || asset.kind === 'mesh')
    && asset.status === 'ready'
    && asset.source === 'local';
}).length);
const lightLabel = computed(() => DRAMA_SCENE_LIGHT_LABELS[composition.value.lightPreset]);
const styleLabel = computed(() => DRAMA_STYLE_PRESET_OPTIONS.find((item) => item.id === composition.value.stylePreset)?.label || '写实电影');
const effectLabel = computed(() => DRAMA_EFFECT_PRESET_OPTIONS.find((item) => item.id === composition.value.effectPreset)?.label || '无特效');
const selectedProp = computed(() => composition.value.props.find((item) => item.id === selectedPropId.value));
const selectedActor = computed(() => props.project.characters.find((item) => item.id === selectedActorId.value));
const selectedTarget = computed<{ kind: 'prop' | 'character'; id: string } | null>(() => {
  if (selectedProp.value) return { kind: 'prop', id: selectedProp.value.id };
  if (selectedActor.value) return { kind: 'character', id: selectedActor.value.id };
  return null;
});
const animationTracks = computed(() => composition.value.animation?.tracks || []);
const animationDuration = computed(() => composition.value.animation?.duration || 6);
const animationLoop = computed(() => composition.value.animation?.loop !== false);
const timelinePercent = computed(() => Math.max(0, Math.min(100, timelineTime.value / animationDuration.value * 100)));
const selectedAction = computed<DramaCharacterAction>(() => selectedActor.value
  ? actorPreviewActions[selectedActor.value.id] || 'idle'
  : 'idle');
const selectedStageActor = computed(() => selectedActor.value
  ? props.shot.stage.actors.find((actor) => actor.characterId === selectedActor.value?.id)
  : undefined);
const actorStageX = computed(() => selectedStageActor.value?.x ?? 0.5);
const actorStageY = computed(() => selectedStageActor.value?.y ?? 0.5);
const aspectClass = computed(() => `is-${props.project.aspect.replace(':', '-')}`);
const filteredSceneProps = computed(() => DRAMA_SCENE_PROPS.filter((item) => item.category === activePropCategory.value));
const generatorPrompt = computed(() => {
  const scene = props.project.scenes.find((item) => item.id === props.shot.sceneId);
  return [
    '生成一个可复用的单个 3D 场景道具，主体完整、比例真实、结构清楚。',
    `场景：${scene?.name || props.shot.stage.location}；${scene?.anchor || ''}`,
    `画面：${props.shot.title}；${props.shot.action}`,
    `风格：${props.project.artStyle}`,
    '不要人物，不要文字，不要水印，材质适合影视或动漫场景。',
  ].join('；');
});

// ===== LibTV 生产面板（方案 §5.3 / §5.5 / §10）：状态、参考矩阵、外部任务与验收 =====
const selectedProposalRecipe = computed(() => {
  const proposal = props.project.proposals.find((item) => item.id === props.project.selectedProposalId)
    || props.project.proposals[0];
  return proposal?.recipe;
});
const engineRecipe = computed(() => normalizeDramaEngineRecipe(selectedProposalRecipe.value?.engineRecipe));
const currentCameraSpec = computed(() => dramaCameraSpecForShot(props.shot));
const isLibtvEngine = computed(() => engineRecipe.value?.engine === 'libtv');
const isHappywanEngine = computed(() => engineRecipe.value?.engine === 'happywan');
const isExternalEngine = computed(() => isLibtvEngine.value || isHappywanEngine.value);
const happywanReady = computed(() => props.libtv?.happywan.value.status === 'ready');
const happywanDetail = computed(() => props.libtv?.happywan.value.detail || '请在提案阶段检测并登录 HappyWan CLI');
const engineDisplayLabel = computed(() => (
  isLibtvEngine.value
    ? 'LibTV 连接器'
    : isHappywanEngine.value
      ? 'HappyWan 官方 CLI'
      : '言智原生通道'
));
const matrixContract = computed(() => recipeContract(selectedProposalRecipe.value?.engineRecipe));
const matrixRefs = computed(() => matrixReferences(props.shot));
const prodState = computed(() => shotProductionState(props.shot, {
  hasRecipe: true,
  ...(isLibtvEngine.value ? { hasAuthorization: props.libtvConnected !== false } : {}),
  ...(isHappywanEngine.value ? { hasAuthorization: happywanReady.value } : {}),
}));
const extTask = computed(() => latestExternalTask(props.shot.externalTasks || []));
const allTasks = computed(() => (props.shot.externalTasks || []).slice().sort((a, b) => b.updatedAt - a.updatedAt));
const nowTick = ref(Date.now());
let nowTimer: ReturnType<typeof setInterval> | null = null;

watch(() => props.shot.sceneComposition?.camera, (camera) => {
  if (!camera) return;
  if (JSON.stringify(camera) === JSON.stringify(composition.value.camera)) return;
  const next = normalizeDramaSceneComposition({
    ...composition.value,
    camera,
  })?.camera;
  if (!next) return;
  composition.value.camera = next;
  renderer?.setCameraSnapshot(next);
}, { deep: true });

// ===== P2 · 高级生产工作面（多模型对比 / 变体矩阵 / 时间窗编辑）：见三个专用面板组件 =====
const p2Tab = ref<'compare' | 'variant' | 'edit'>('compare');

const evidenceChecklist = ref<DramaEvidenceChecklistItem[]>([]);
const evidenceNoteDraft = ref('');
watch(() => props.open, (open) => {
  if (open) {
    evidenceChecklist.value = mergeEvidenceChecklist(props.shot.evidence);
    evidenceNoteDraft.value = props.shot.evidence?.redoHint || '';
    nowTick.value = Date.now();
    if (!nowTimer) {
      nowTimer = setInterval(() => { nowTick.value = Date.now(); }, 5000);
    }
  } else if (nowTimer) {
    clearInterval(nowTimer);
    nowTimer = null;
  }
}, { immediate: true });
onBeforeUnmount(() => { if (nowTimer) clearInterval(nowTimer); });

const evidenceVerdict = computed(() => evaluateDramaShotEvidence({
  checklist: evidenceChecklist.value,
  verdict: 'pending',
}));

function setEvidenceStatus(key: DramaEvidenceChecklistKey, status: DramaEvidenceChecklistItem['status']): void {
  const item = evidenceChecklist.value.find((entry) => entry.key === key);
  if (item) item.status = status;
}

function removeMatrixReference(referenceId: string): void {
  const next = matrixReferences(props.shot).filter((reference) => reference.id !== referenceId);
  emit('patch-shot', { shotId: props.shot.id, patch: { references: next } });
  emit('notify', '已移除该参考，重新校验后再生成');
}

const evidenceBusy = ref(false);

async function submitEvidenceReview(): Promise<void> {
  if (!props.libtv) {
    emit('notify', '验收通道不可用：drama_project 工具未连接');
    return;
  }
  evidenceBusy.value = true;
  try {
    const result = await props.libtv.reviewEvidence({
      projectId: props.project.id,
      shotId: props.shot.id,
      checklist: evidenceChecklist.value,
      reviewer: 'user',
      ...(evidenceNoteDraft.value.trim() ? { redoHint: evidenceNoteDraft.value.trim() } : {}),
    });
    const evidence = (result as { evidence?: DramaShot['evidence'] }).evidence;
    emit('patch-shot', {
      shotId: props.shot.id,
      patch: evidence ? { evidence } : { evidence: { checklist: evidenceChecklist.value, verdict: evidenceVerdict.value.verdict } },
    });
    emit('notify', `验收已提交：${evidenceVerdict.value.verdict === 'approved' ? '镜头通过' : evidenceVerdict.value.verdict === 'redo' ? '需重做' : '仍有待检查项'}`);
  } catch (error) {
    emit('notify', `验收提交失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    evidenceBusy.value = false;
  }
}

function redoShot(full: boolean): void {
  if (full) {
    emit('patch-shot', {
      shotId: props.shot.id,
      patch: { evidence: { checklist: mergeEvidenceChecklist(), verdict: 'pending' } },
    });
    emit('notify', '整镜重拍：验收清单已重置，重新走生成与验收');
  } else {
    emit('notify', '局部重做：只重跑失败项对应的镜头生成');
  }
  emit('generate-video', props.shot.id);
}

const extBusy = ref(false);
watch(() => props.open, (open) => {
  if (open && props.libtv && (props.shot.externalTasks || []).some((task) => task.taskId || task.nodeId)) {
    void refreshExternalTasks();
  }
}, { immediate: true });

async function refreshExternalTasks(): Promise<void> {
  if (!props.libtv || extBusy.value) return;
  extBusy.value = true;
  try {
    const result = await props.libtv.refreshExternalRender({
      projectId: props.project.id,
      shotId: props.shot.id,
    });
    const project = result.project as DramaProject | undefined;
    const nextShot = project?.episodes.flatMap((episode) => episode.shots).find((item) => item.id === props.shot.id);
    if (nextShot) {
      emit('patch-shot', {
        shotId: props.shot.id,
        patch: {
          ...(nextShot.externalTasks ? { externalTasks: nextShot.externalTasks } : {}),
          ...(nextShot.outputs ? { outputs: nextShot.outputs } : {}),
          ...(nextShot.evidence ? { evidence: nextShot.evidence } : {}),
          status: nextShot.status,
        },
      });
    }
    if (result.completed) emit('notify', `已回读并完成 ${result.completed} 个外部任务`);
    else if (result.refreshed) emit('notify', `已回读 ${result.refreshed} 个外部任务`);
    if (result.errors?.length) emit('notify', result.errors[0]);
  } catch (error) {
    emit('notify', `外部任务回读失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    extBusy.value = false;
  }
}

async function retryExternalTask(localTaskId?: string): Promise<void> {
  if (!props.libtv) return;
  extBusy.value = true;
  try {
    const task = (props.shot.externalTasks || []).find((item) => item.id === localTaskId);
    const engine = task?.engine || (isHappywanEngine.value ? 'happywan' : 'libtv');
    const result = await props.libtv.dispatchExternalRender({
      projectId: props.project.id,
      shotId: props.shot.id,
      engine,
      retryFailed: true,
    });
    const nextTask = (result as { task?: import('@yan-zhi/shared').DramaExternalRenderTask }).task;
    const projectResult = result as { project?: DramaProject };
    const nextShot = projectResult.project?.episodes.flatMap((episode) => episode.shots)
      .find((item) => item.id === props.shot.id);
    if (nextShot) {
      emit('patch-shot', {
        shotId: props.shot.id,
        patch: {
          ...(nextShot.externalTasks ? { externalTasks: nextShot.externalTasks } : {}),
          ...(nextShot.outputs ? { outputs: nextShot.outputs } : {}),
          ...(nextShot.evidence ? { evidence: nextShot.evidence } : {}),
          status: nextShot.status,
        },
      });
    } else if (nextTask) {
      emit('patch-shot', {
        shotId: props.shot.id,
        patch: {
          externalTasks: [
            ...(props.shot.externalTasks || []).filter((item) => item.id !== nextTask.id),
            nextTask,
          ],
        },
      });
    }
    emit('notify', result.dispatched
      ? `${engine === 'happywan' ? 'HappyWan' : 'LibTV'} 已按原幂等键真实提交`
      : '命中已有任务，已按原任务 ID 回读，不重复提交付费生成');
  } catch (error) {
    emit('notify', `外部任务重试失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    extBusy.value = false;
  }
}

function ensureAnimation(): NonNullable<DramaSceneComposition['animation']> {  if (!composition.value.animation) {
    composition.value.animation = {
      duration: 6,
      fps: 24,
      loop: true,
      tracks: [],
    };
  }
  return composition.value.animation;
}

function stopTimelinePlayback(): void {
  timelinePlaying.value = false;
  if (timelineRaf) cancelAnimationFrame(timelineRaf);
  timelineRaf = 0;
}

function syncTrackActionsAtTime(time: number): void {
  for (const track of animationTracks.value) {
    if (track.targetKind !== 'character' || !track.keyframes.length) continue;
    const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);
    const current = [...sorted].reverse().find((keyframe) => keyframe.time <= time) || sorted[0];
    if (current.action && actorPreviewActions[track.targetId] !== current.action) {
      actorPreviewActions[track.targetId] = current.action;
    }
  }
}

function stepTimeline(): void {
  if (!timelinePlaying.value) return;
  const duration = animationDuration.value;
  const next = (performance.now() - timelineStartedAt) / 1000;
  if (next >= duration) {
    if (animationLoop.value) {
      timelineStartedAt = performance.now();
      timelineTime.value = 0;
      renderer?.setAnimationTime(0);
      timelineRaf = requestAnimationFrame(stepTimeline);
    } else {
      timelineTime.value = duration;
      renderer?.setAnimationTime(duration);
      stopTimelinePlayback();
    }
    return;
  }
  timelineTime.value = next;
  renderer?.setAnimationTime(next);
  syncTrackActionsAtTime(next);
  timelineRaf = requestAnimationFrame(stepTimeline);
}

function toggleTimelinePlayback(): void {
  if (timelinePlaying.value) {
    stopTimelinePlayback();
    return;
  }
  ensureAnimation();
  if (timelineTime.value >= animationDuration.value - 0.01) timelineTime.value = 0;
  timelinePlaying.value = true;
  timelineStartedAt = performance.now() - timelineTime.value * 1000;
  renderer?.setAnimationTime(timelineTime.value);
  syncTrackActionsAtTime(timelineTime.value);
  timelineRaf = requestAnimationFrame(stepTimeline);
}

function setTimelineTime(event: Event): void {
  stopTimelinePlayback();
  timelineTime.value = Math.max(0, Math.min(animationDuration.value, Number((event.target as HTMLInputElement).value) || 0));
  renderer?.setAnimationTime(timelineTime.value);
  syncTrackActionsAtTime(timelineTime.value);
}

function setTimelineTimeInput(event: Event): void {
  setTimelineTime(event);
}

function setAnimationDuration(event: Event): void {
  const animation = ensureAnimation();
  animation.duration = Math.max(1, Math.min(30, Number((event.target as HTMLInputElement).value) || 6));
  for (const track of animation.tracks) {
    for (const keyframe of track.keyframes) keyframe.time = Math.min(keyframe.time, animation.duration);
  }
  timelineTime.value = Math.min(timelineTime.value, animation.duration);
  renderer?.setAnimationTime(timelineTime.value);
}

function setAnimationLoop(event: Event): void {
  ensureAnimation().loop = (event.target as HTMLInputElement).checked;
}

function previewCharacterAction(action: DramaCharacterAction): void {
  if (!selectedActor.value) return;
  actorPreviewActions[selectedActor.value.id] = action;
  renderer?.setCharacterAction(selectedActor.value.id, action);
  emit('notify', `角色动作已切换为${actionLabel(action)}`);
}

function addOrUpdateKeyframe(): void {
  const target = selectedTarget.value;
  if (!target || !renderer) return;
  const transform = renderer.getObjectTransform(target.kind, target.id);
  if (!transform) return;
  const animation = ensureAnimation();
  let track = animation.tracks.find((item) => item.targetKind === target.kind && item.targetId === target.id);
  if (!track) {
    track = { targetKind: target.kind, targetId: target.id, keyframes: [] };
    animation.tracks.push(track);
  }
  const existing = track.keyframes.find((item) => Math.abs(item.time - timelineTime.value) < 0.08);
  const keyframe: DramaSceneKeyframe = {
    id: existing?.id || `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    time: timelineTime.value,
    ...transform,
    ...(target.kind === 'character' ? { action: selectedAction.value } : {}),
  };
  track.keyframes = [...track.keyframes.filter((item) => item.id !== existing?.id), keyframe].sort((a, b) => a.time - b.time);
  selectedKeyframeId.value = keyframe.id;
  renderer.setAnimationTime(timelineTime.value);
  emit('notify', `${target.kind === 'character' ? '角色' : '道具'}关键帧已保存`);
}

function selectKeyframe(track: DramaSceneAnimationTrack, keyframe: DramaSceneKeyframe): void {
  stopTimelinePlayback();
  selectedKeyframeId.value = keyframe.id;
  timelineTime.value = keyframe.time;
  if (track.targetKind === 'prop') {
    selectedActorId.value = '';
    selectedPropId.value = track.targetId;
  } else {
    selectedPropId.value = '';
    selectedActorId.value = track.targetId;
    if (keyframe.action) actorPreviewActions[track.targetId] = keyframe.action;
  }
  renderer?.setAnimationTime(keyframe.time);
  syncTrackActionsAtTime(keyframe.time);
}

function deleteSelectedKeyframe(): void {
  if (!selectedKeyframeId.value) return;
  const animation = ensureAnimation();
  for (const track of animation.tracks) {
    track.keyframes = track.keyframes.filter((item) => item.id !== selectedKeyframeId.value);
  }
  animation.tracks = animation.tracks.filter((track) => track.keyframes.length);
  selectedKeyframeId.value = '';
  renderer?.setAnimationTime(timelineTime.value);
}

function trackLabel(track: DramaSceneAnimationTrack): string {
  if (track.targetKind === 'prop') {
    return composition.value.props.find((prop) => prop.id === track.targetId)?.label || '道具';
  }
  return props.project.characters.find((character) => character.id === track.targetId)?.name || '角色';
}

function keyframePercent(time: number): number {
  return Math.max(0, Math.min(100, time / animationDuration.value * 100));
}

function actionLabel(action: DramaCharacterAction): string {
  return DRAMA_CHARACTER_ACTIONS.find((item) => item.id === action)?.label || '待机';
}

function facingRotation(facing: 'left' | 'right' | 'camera' | undefined): number {
  return facing === 'left' ? -Math.PI / 2 : facing === 'right' ? Math.PI / 2 : 0;
}

function emitActorTransform(
  characterId: string,
  stageX: number,
  stageY: number,
  rotationY: number,
): void {
  const payload = {
    characterId,
    x: Math.max(0, Math.min(1, stageX)),
    y: Math.max(0, Math.min(1, stageY)),
    rotationY,
  };
  pendingActorTransforms.set(characterId, payload);
  if (actorTransformTimer) clearTimeout(actorTransformTimer);
  actorTransformTimer = setTimeout(() => {
    actorTransformTimer = null;
    for (const item of pendingActorTransforms.values()) emit('actor-transform', item);
    pendingActorTransforms.clear();
  }, 60);
}

function setActorStageX(event: Event): void {
  if (!selectedActor.value) return;
  const x = Number((event.target as HTMLInputElement).value) || 0.5;
  const rotationY = facingRotation(selectedStageActor.value?.facing);
  renderer?.setObjectTransform('character', selectedActor.value.id, { x: (x - 0.5) * 5.4 });
  emitActorTransform(selectedActor.value.id, x, actorStageY.value, rotationY);
}

function setActorStageY(event: Event): void {
  if (!selectedActor.value) return;
  const y = Number((event.target as HTMLInputElement).value) || 0.5;
  const rotationY = facingRotation(selectedStageActor.value?.facing);
  renderer?.setObjectTransform('character', selectedActor.value.id, { z: (y - 0.5) * 4.2 });
  emitActorTransform(selectedActor.value.id, actorStageX.value, y, rotationY);
}

function onSelectObject(kind: 'prop' | 'character', id: string): void {
  if (kind === 'prop') {
    selectedActorId.value = '';
    selectedPropId.value = id;
  } else {
    selectedPropId.value = '';
    selectedActorId.value = id;
  }
}

function onTransformChange(
  kind: 'prop' | 'character',
  id: string,
  transform: { x: number; y: number; z: number; rotationY: number },
): void {
  stopTimelinePlayback();
  if (kind === 'prop') {
    const prop = composition.value.props.find((item) => item.id === id);
    if (!prop) return;
    prop.x = transform.x;
    prop.y = transform.y;
    prop.z = transform.z;
    return;
  }
  emitActorTransform(id, transform.x / 5.4 + 0.5, transform.z / 4.2 + 0.5, transform.rotationY);
}

function initialComposition(): DramaSceneComposition {
  const current = normalizeDramaSceneComposition(props.shot.sceneComposition);
  if (current) return repairCompositionPhysics(current);
  const sceneText = [
    props.shot.stage.notes,
    props.project.scenes.find((scene) => scene.id === props.shot.sceneId)?.light || '',
  ].join(' ');
  return repairCompositionPhysics({
    lightPreset: /夜|灯|车厢/.test(sceneText) ? 'night-city' : 'warm-interior',
    environmentPreset: /夜|车厢/.test(sceneText) ? 'night' : 'studio',
    spacePreset: 'auto',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    outfitPresetId: 'original',
    props: [],
  });
}

function repairCompositionPhysics(composition: DramaSceneComposition): DramaSceneComposition {
  const surfaceKinds = new Set<DramaScenePropKind>(['table', 'desk', 'cabinet', 'bookshelf', 'sofa']);
  const smallKinds = new Set<DramaScenePropKind>([
    'mug',
    'bottle',
    'book-stack',
    'phone',
    'laptop',
    'monitor',
    'keyboard',
    'printer',
  ]);
  const byId = new Map(composition.props.map((prop) => [prop.id, prop]));
  for (const prop of composition.props) {
    if (prop.parentId && byId.has(prop.parentId)) continue;
    delete prop.parentId;
    if (!smallKinds.has(prop.kind)) {
      if (prop.y > 0.08) prop.y = 0;
      continue;
    }
    const surface = composition.props
      .filter((candidate) => candidate.id !== prop.id && surfaceKinds.has(candidate.kind))
      .map((candidate) => ({
        candidate,
        distance: Math.hypot(prop.x - candidate.x, prop.z - candidate.z),
      }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (surface && surface.distance < 1.35) {
      prop.parentId = surface.candidate.id;
      prop.x -= surface.candidate.x;
      prop.z -= surface.candidate.z;
      prop.y = Math.max(prop.y, 0.84);
    } else if (prop.y > 0.1) {
      prop.y = 0;
    }
  }
  return composition;
}

function updateRenderer(): void {
  renderer?.updateComposition({
    ...composition.value,
    camera: renderer.getCameraSnapshot(),
    updatedAt: Date.now(),
  });
}

function revokeTexturePreviews(): void {
  for (const url of Object.values(customTexturePreviews.value)) URL.revokeObjectURL(url);
  customTexturePreviews.value = {};
}

async function loadCustomAssetLibrary(): Promise<void> {
  const [models, textures] = await Promise.all([
    listDrama3dAssets().catch(() => []),
    listDramaTextureAssets().catch(() => []),
  ]);
  customModels.value = models
    .filter((asset) => asset.format === 'glb')
    .sort((a, b) => b.createdAt - a.createdAt);
  customTextures.value = textures.sort((a, b) => b.createdAt - a.createdAt);
  revokeTexturePreviews();
  customTexturePreviews.value = Object.fromEntries(
    customTextures.value.map((texture) => [texture.id, URL.createObjectURL(texture.blob)]),
  );
}

function addCustomModelAsset(asset: Pick<Drama3dAssetRecord, 'id' | 'name'>): void {
  const index = composition.value.props.length;
  const prop: DramaSceneProp = {
    id: `prop-custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    kind: 'custom-model',
    label: asset.name.replace(/\.glb$/i, ''),
    x: Math.cos(index * 0.85) * Math.min(2.2, 0.5 + index * 0.18),
    y: 0,
    z: Math.sin(index * 0.85) * Math.min(1.8, 0.35 + index * 0.15),
    rotationY: 0,
    scale: 1,
    assetId: asset.id,
    assetName: asset.name,
  };
  composition.value.props.push(prop);
  selectedPropId.value = prop.id;
  emit('notify', `已从素材库添加 ${asset.name}`);
}

/**
 * 用几何内核生成参数化道具并放进场景。
 *
 * 与 Meshy / TRELLIS 并列的第三条通道：本地、免费、毫秒级、尺寸精确，
 * 但只适合能写成参数化特征的道具（箱体、底座、门框）。
 */
async function addKernelProp(presetId: string): Promise<void> {
  assetBusy.value = presetId;
  actionError.value = '';
  try {
    const index = composition.value.props.length;
    const result = await addKernelPropPreset(presetId, {
      x: Math.cos(index * 0.85) * Math.min(2.2, 0.5 + index * 0.18),
      y: 0,
      z: Math.sin(index * 0.85) * Math.min(1.8, 0.35 + index * 0.15),
    });
    composition.value.props.push(result.prop);
    selectedPropId.value = result.prop.id;
    await loadCustomAssetLibrary();
    emit('notify', summarizeKernelProp(result));
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '参数化道具生成失败';
  } finally {
    assetBusy.value = '';
  }
}

async function importCustomModel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  assetBusy.value = 'model';
  actionError.value = '';
  try {
    const asset = await importDrama3dFile(file);
    if (asset.format !== 'glb') throw new Error('自定义场景道具请使用 GLB 文件');
    await loadCustomAssetLibrary();
    addCustomModelAsset(asset);
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '自定义模型导入失败';
  } finally {
    assetBusy.value = '';
  }
}

async function importCustomTexture(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  assetBusy.value = 'texture';
  actionError.value = '';
  try {
    const texture = await importDramaTextureFile(file);
    if (selectedProp.value) {
      selectedProp.value.textureAssetId = texture.id;
      selectedProp.value.textureName = texture.name;
    }
    await loadCustomAssetLibrary();
    emit('notify', selectedProp.value ? `贴图已保存并应用到 ${selectedProp.value.label}` : '贴图已保存到本机素材库');
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '贴图导入失败';
  } finally {
    assetBusy.value = '';
  }
}

function applyTextureAsset(texture: Pick<DramaTextureAssetRecord, 'id' | 'name'>): void {
  if (!selectedProp.value) {
    emit('notify', '先在场景中选中一个道具，再应用这张贴图');
    return;
  }
  selectedProp.value.textureAssetId = texture.id;
  selectedProp.value.textureName = texture.name;
  emit('notify', `已将 ${texture.name} 应用到 ${selectedProp.value.label}`);
}

// ===== 素材库 Tab / 资产网络 / AI 生成（道具·场景·角色）/ 本机模型绑定 =====
const libraryTab = ref<'local' | 'network'>('local');
const sceneModelInput = ref<HTMLInputElement | null>(null);
const characterModelInput = ref<HTMLInputElement | null>(null);
const generatorRequest = ref<{ kind: 'prop' | 'scene' | 'character'; id: string; name: string; prompt: string } | null>(null);
const generatorKind = computed(() => generatorRequest.value?.kind || 'prop');
const generatorTargetId = computed(() => generatorRequest.value?.id || `scene-prop-${props.shot.id}`);
const generatorTargetName = computed(() => generatorRequest.value?.name || `${props.shot.title} · 自定义道具`);
const generatorPromptValue = computed(() => generatorRequest.value?.prompt || generatorPrompt.value);

function openPropGenerator(): void {
  generatorRequest.value = {
    kind: 'prop',
    id: `scene-prop-${props.shot.id}`,
    name: `${props.shot.title} · 自定义道具`,
    prompt: generatorPrompt.value,
  };
  generatorOpen.value = true;
}

function openSceneGenerator(): void {
  const scene = boundScene.value;
  generatorRequest.value = {
    kind: 'scene',
    id: scene?.id || props.shot.sceneId || 'scene',
    name: scene?.name || '当前场景',
    prompt: [
      scene?.anchor,
      scene?.time,
      scene?.light,
      scene?.palette,
      '完整场景空间模型，比例真实，结构清楚，适合作为影视预演背景。',
      props.project.artStyle ? `风格：${props.project.artStyle}` : '',
    ].filter(Boolean).join('；'),
  };
  generatorOpen.value = true;
}

function openCharacterGenerator(): void {
  const actor = selectedActor.value;
  if (!actor) {
    emit('notify', '先在场景中选中一个角色，再生成形象');
    return;
  }
  generatorRequest.value = {
    kind: 'character',
    id: actor.id,
    name: actor.name,
    prompt: [
      `single full-body character turnaround, ${actor.baseAnchor || actor.name}`,
      props.project.artStyle ? `art style: ${props.project.artStyle}` : '',
      'A-pose, clean topology, no watermark, no text',
    ].filter(Boolean).join('; '),
  };
  generatorOpen.value = true;
}

function sceneModelPatch(asset: { id: string; name: string; size: number }, sourceLabel: string): Partial<DramaScene> {
  return {
    modelAsset: {
      kind: 'mesh',
      status: 'ready',
      assetId: asset.id,
      label: `${boundScene.value?.name || '场景'} · ${sourceLabel}`,
      format: 'glb',
      fileName: asset.name,
      size: asset.size,
      updatedAt: Date.now(),
    } as DramaSceneModelAsset,
  };
}

function characterModelPatch(
  actor: DramaCharacter,
  asset: { id: string; name: string; size: number },
  format: 'glb' | 'vrm',
  sourceLabel: string,
): Partial<DramaCharacter> {
  const current = actor.modelAsset;
  return {
    modelAsset: {
      ...current,
      kind: format === 'vrm' ? 'vrm' : 'mesh',
      status: 'ready',
      assetId: asset.id,
      label: `${actor.name} · ${sourceLabel}`,
      basis: current?.basis || actor.baseAnchor,
      source: 'local',
      format,
      fileName: asset.name,
      size: asset.size,
      updatedAt: Date.now(),
    } as DramaCharacterModelAsset,
  };
}

async function applyGeneratedModel(asset: { id: string; name: string; format: 'glb' | 'vrm'; size: number }): Promise<void> {
  const kind = generatorRequest.value?.kind || 'prop';
  if (kind === 'prop') {
    await loadCustomAssetLibrary();
    addCustomModelAsset(asset);
  } else if (kind === 'scene') {
    const sceneId = boundScene.value?.id || props.shot.sceneId;
    if (sceneId) emit('patch-scene', { sceneId, patch: sceneModelPatch(asset, 'AI 3D 模型') });
    emit('notify', 'AI 场景模型已绑定，正在加载');
  } else {
    const actor = selectedActor.value;
    if (actor) {
      emit('patch-character', { characterId: actor.id, patch: characterModelPatch(actor, asset, 'glb', 'AI 3D 形象') });
      emit('notify', `${actor.name} 的 AI 形象已绑定`);
    }
  }
  generatorOpen.value = false;
}

async function onNetworkAssetImported(asset: Pick<Drama3dAssetRecord, 'id' | 'name'>): Promise<void> {
  await loadCustomAssetLibrary();
  addCustomModelAsset(asset);
}

async function removeCustomModel(asset: Pick<Drama3dAssetRecord, 'id' | 'name'>): Promise<void> {
  try {
    await deleteDrama3dAsset(asset.id);
    // 同时移除场景里引用该资产的道具，避免留下无法加载的空壳。
    composition.value.props = composition.value.props.filter((prop) => prop.assetId !== asset.id);
    await loadCustomAssetLibrary();
    emit('notify', `已从素材库删除 ${asset.name}`);
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : '素材删除失败');
  }
}

async function bindSceneLocalModel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  assetBusy.value = 'model';
  actionError.value = '';
  try {
    const asset = await importDrama3dFile(file);
    if (asset.format !== 'glb') throw new Error('场景模型请使用 GLB 文件');
    const sceneId = boundScene.value?.id || props.shot.sceneId;
    if (sceneId) emit('patch-scene', { sceneId, patch: sceneModelPatch(asset, '本机模型') });
    emit('notify', '本机场景模型已绑定，正在加载');
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '场景模型绑定失败';
  } finally {
    assetBusy.value = '';
  }
}

async function bindCharacterLocalModel(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const actor = selectedActor.value;
  if (!actor) {
    emit('notify', '先在场景中选中一个角色，再绑定模型');
    return;
  }
  assetBusy.value = 'model';
  actionError.value = '';
  try {
    const asset = await importDrama3dFile(file);
    const format = asset.format === 'vrm' ? 'vrm' : 'glb';
    emit('patch-character', {
      characterId: actor.id,
      patch: characterModelPatch(actor, asset, format, format === 'vrm' ? '本机 VRM' : '本机模型'),
    });
    emit('notify', format === 'vrm'
      ? `${actor.name} 已绑定本机 VRM（支持骨骼动作）`
      : `${actor.name} 已绑定本机 GLB 模型`);
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '角色模型绑定失败';
  } finally {
    assetBusy.value = '';
  }
}

function formatAssetSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(size / 1024))}KB`;
}

watch(composition, () => {
  updateRenderer();
  if (compositionEmitTimer) clearTimeout(compositionEmitTimer);
  compositionEmitTimer = setTimeout(() => {
    compositionEmitTimer = null;
    emit('composition-change', cameraSnapshotComposition());
  }, 180);
}, { deep: true });
watch(() => props.shot.renderReferences, (next) => {
  references.value = [...(next || [])];
}, { deep: true });

function addProp(kind: DramaScenePropKind): void {
  const index = composition.value.props.length;
  const angle = index * 0.72;
  const gridStep = ['floor-panel', 'wall-panel', 'half-wall', 'window-panel', 'doorway-panel', 'roof-panel', 'stairs'].includes(kind)
    ? 1
    : ['plaza-panel', 'road-panel', 'crosswalk', 'apartment-building', 'school-building', 'fountain'].includes(kind)
      ? 2
    : ['tree', 'bush', 'flower-bed', 'grass-patch', 'rock'].includes(kind)
      ? 0.5
      : 0;
  const rawX = Math.cos(angle) * Math.min(2.6, 0.9 + index * 0.18);
  const rawZ = Math.sin(angle) * Math.min(2.2, 0.8 + index * 0.16);
  const prop: DramaSceneProp = {
    id: `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind,
    label: DRAMA_SCENE_PROP_LABELS[kind],
    x: gridStep ? Math.round(rawX / gridStep) * gridStep : rawX,
    y: kind === 'roof-panel' ? 2.8 : 0,
    z: gridStep ? Math.round(rawZ / gridStep) * gridStep : rawZ,
    rotationY: 0,
    scale: 1,
  };
  composition.value.props.push(prop);
  selectedPropId.value = prop.id;
  emit('notify', `已添加${prop.label}`);
}

async function applyTemplate(template: DramaSceneTemplate): Promise<void> {
  composition.value = {
    ...composition.value,
    lightPreset: template.lightPreset,
    environmentPreset: template.environmentPreset,
    spacePreset: template.spacePreset,
    stylePreset: template.stylePreset,
    effectPreset: template.effectPreset,
    props: template.placements.map((placement, index) => ({
      id: placement.id || `prop-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 5)}`,
      kind: placement.kind,
      label: DRAMA_SCENE_PROP_LABELS[placement.kind],
      x: placement.x,
      y: placement.y ?? 0,
      z: placement.z,
      rotationY: placement.rotationY ?? 0,
      scale: placement.scale ?? 1,
      ...(placement.parentId ? { parentId: placement.parentId } : {}),
    })),
    updatedAt: Date.now(),
  };
  selectedPropId.value = '';
  await nextTick();
  if (template.camera) {
    composition.value.camera = template.camera;
    renderer?.setCameraSnapshot(template.camera);
  } else {
    renderer?.resetCamera();
  }
  emit('notify', `已应用「${template.label}」场景模板`);
}

function duplicateSelectedProp(): void {
  if (!selectedProp.value) return;
  const step = ['floor-panel', 'wall-panel', 'half-wall', 'window-panel', 'doorway-panel', 'roof-panel', 'stairs'].includes(selectedProp.value.kind)
    ? 1
    : ['plaza-panel', 'road-panel', 'crosswalk', 'apartment-building', 'school-building', 'fountain'].includes(selectedProp.value.kind)
      ? 2
      : 0.35;
  const copy: DramaSceneProp = {
    ...selectedProp.value,
    id: `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    x: selectedProp.value.x + step,
    z: selectedProp.value.z + (step === 1 ? 0 : 0.25),
  };
  composition.value.props.push(copy);
  selectedPropId.value = copy.id;
}

function removeSelectedProp(): void {
  if (!selectedProp.value) return;
  const removeIds = new Set([selectedProp.value.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const prop of composition.value.props) {
      if (prop.parentId && removeIds.has(prop.parentId) && !removeIds.has(prop.id)) {
        removeIds.add(prop.id);
        changed = true;
      }
    }
  }
  composition.value.props = composition.value.props.filter((item) => !removeIds.has(item.id));
  selectedPropId.value = '';
}

function removeSelectedTexture(): void {
  if (!selectedProp.value) return;
  delete selectedProp.value.textureAssetId;
  delete selectedProp.value.textureName;
  emit('notify', '已移除自定义贴图，恢复内置材质');
}

function nudgeProp(dx: number, dz: number): void {
  if (!selectedProp.value) return;
  selectedProp.value.x = Math.max(-6, Math.min(6, selectedProp.value.x + dx));
  selectedProp.value.z = Math.max(-6, Math.min(6, selectedProp.value.z + dz));
}

function rotateSelected(degrees: number): void {
  if (!selectedProp.value) return;
  selectedProp.value.rotationY += degrees * Math.PI / 180;
}

function resetCamera(): void {
  renderer?.resetCamera();
  delete composition.value.camera;
  emit('notify', '机位已重置');
}

function renderUrl(reference: DramaRenderReference): string {
  if (!reference.url) return '';
  return withMediaAuthQuery(reference.url.startsWith('http')
    ? reference.url
    : `${API_BASE}${reference.url}`);
}

function cameraSnapshotComposition(): DramaSceneComposition {
  return {
    ...composition.value,
    camera: renderer?.getCameraSnapshot(),
    updatedAt: Date.now(),
  };
}

async function uploadRender(
  kind: 'still' | 'previs',
  dataUrl: string,
  width: number,
  height: number,
  durationSec?: number,
): Promise<DramaRenderReference> {
  const result = await api.post<{ reference: DramaRenderReference }>('/plugin/clip-mode/3d/renders', {
    projectId: props.project.id,
    shotId: props.shot.id,
    kind,
    dataUrl,
    width,
    height,
    ...(durationSec ? { durationSec } : {}),
    composition: cameraSnapshotComposition(),
  });
  if ('error' in result) throw new Error(result.error);
  return result.data.reference;
}

async function captureFrame(options: { notify?: boolean; generate?: boolean } = {}): Promise<DramaRenderReference | null> {
  if (!renderer || busyKind.value) return null;
  busyKind.value = 'still';
  actionError.value = '';
  try {
    const captured = renderer.captureStill(1920);
    const reference = await uploadRender('still', captured.dataUrl, captured.width, captured.height);
    composition.value = cameraSnapshotComposition();
    references.value = [...references.value, reference].slice(-8);
    emit('saved', reference);
    if (options.notify !== false) emit('notify', '演播帧已保存，可作为视频首帧');
    if (options.generate) {
      await nextTick();
      emit('generate-video', props.shot.id);
    }
    return reference;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '演播帧保存失败';
    return null;
  } finally {
    busyKind.value = '';
  }
}

async function exportPrevis(): Promise<void> {
  if (!renderer || busyKind.value) return;
  busyKind.value = 'previs';
  actionError.value = '';
  recordingProgress.value = 0;
  try {
    const recordDuration = animationTracks.value.length
      ? Math.min(10, Math.max(2, animationDuration.value))
      : 4;
    const video = await renderer.recordTurntable(recordDuration, (progress) => {
      recordingProgress.value = progress;
    });
    const reference = await uploadRender(
      'previs',
      video.dataUrl,
      video.width,
      video.height,
      video.durationSec,
    );
    references.value = [...references.value, reference].slice(-8);
    emit('saved', reference);
    emit('notify', animationTracks.value.length
      ? `动作预演已保存${animationDuration.value > recordDuration ? '（导出前 10 秒）' : ''}`
      : '4 秒转台预演已保存');
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '转台预演导出失败';
  } finally {
    busyKind.value = '';
    recordingProgress.value = 0;
  }
}

async function saveAndGenerateVideo(): Promise<void> {
  const captured = await captureFrame({ notify: false, generate: false });
  if (!captured) return;
  emit('notify', '首帧已保存，正在启动镜头视频生成');
  await nextTick();
  emit('generate-video', props.shot.id);
}

async function mountRenderer(): Promise<void> {
  const canvas = canvasRef.value;
  if (!props.open || !canvas) return;
  const version = ++initVersion;
  loading.value = true;
  fatalError.value = '';
  warnings.value = [];
  try {
    await nextTick();
    if (renderer) {
      await renderer.dispose();
      renderer = null;
    }
    const next = new DramaSceneRenderer(canvas, props.project, props.shot, composition.value, {
      onWarning: (message) => {
        if (!warnings.value.includes(message)) warnings.value = [...warnings.value, message].slice(-5);
      },
      onSelectObject,
      onTransformChange,
    });
    renderer = next;
    await next.init();
    for (const [characterId, action] of Object.entries(actorPreviewActions)) {
      next.setCharacterAction(characterId, action);
    }
    if (composition.value.animation?.tracks.length) next.setAnimationTime(timelineTime.value);
    if (version !== initVersion || !props.open) {
      await next.dispose();
      return;
    }
    loading.value = false;
  } catch (error) {
    loading.value = false;
    fatalError.value = error instanceof Error ? error.message : '3D 场景预演初始化失败';
  }
}

watch(() => props.open, async (open) => {
  if (open) {
    composition.value = initialComposition();
    references.value = [...(props.shot.renderReferences || [])];
    selectedPropId.value = '';
    selectedActorId.value = props.shot.characterIds[0] || '';
    selectedKeyframeId.value = '';
    timelineTime.value = 0;
    timelinePlaying.value = false;
    for (const key of Object.keys(actorPreviewActions)) delete actorPreviewActions[key];
    for (const track of composition.value.animation?.tracks || []) {
      if (track.targetKind === 'character') {
        const lastAction = [...track.keyframes].reverse().find((keyframe) => keyframe.action)?.action;
        if (lastAction) actorPreviewActions[track.targetId] = lastAction;
      }
    }
    actionError.value = '';
    void loadCustomAssetLibrary();
    await mountRenderer();
  } else {
    stopTimelinePlayback();
    if (compositionEmitTimer) clearTimeout(compositionEmitTimer);
    if (actorTransformTimer) clearTimeout(actorTransformTimer);
    compositionEmitTimer = null;
    actorTransformTimer = null;
    pendingActorTransforms.clear();
    initVersion += 1;
    await renderer?.dispose();
    renderer = null;
  }
}, { immediate: true });

onMounted(() => {
  if (props.open && !renderer) void mountRenderer();
});

onBeforeUnmount(() => {
  initVersion += 1;
  stopTimelinePlayback();
  if (compositionEmitTimer) clearTimeout(compositionEmitTimer);
  if (actorTransformTimer) clearTimeout(actorTransformTimer);
  pendingActorTransforms.clear();
  revokeTexturePreviews();
  void renderer?.dispose();
  renderer = null;
});
</script>

<style scoped>
.dss3d-backdrop {
  position: fixed;
  inset: 0;
  z-index: 6700;
  display: grid;
  place-items: center;
  padding: 20px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  backdrop-filter: blur(10px);
}

.dss3d {
  display: flex;
  width: min(1500px, calc(100vw - 32px));
  height: min(920px, calc(100vh - 32px));
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--viz-line-focus);
  border-radius: 8px;
  outline: none;
  background: var(--viz-bg-base);
  box-shadow: 0 30px 110px var(--viz-shadow);
  color: var(--viz-text);
}

.dss3d-head {
  display: grid;
  grid-template-columns: minmax(220px, auto) minmax(0, 1fr) 34px;
  align-items: center;
  gap: 18px;
  min-height: 68px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--viz-line-strong);
  background: linear-gradient(90deg, var(--viz-plate) 0%, color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent) 100%);
}

.dss3d-head > div:first-child > span {
  color: var(--viz-accent);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.dss3d-head h2 {
  margin: 2px 0 0;
  font-size: 17px;
  font-weight: 650;
}

.dss3d-head p {
  margin: 3px 0 0;
  color: var(--viz-accent);
  font-size: 9px;
}

.dss3d-head-status {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 5px;
}

.dss3d-head-status span {
  display: inline-flex;
  min-height: 26px;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  color: var(--viz-accent);
  font-size: 8px;
  white-space: nowrap;
}

.dss3d-head-status span.ready {
  border-color: var(--viz-success);
  color: var(--viz-success);
}

.dss3d-close,
.dss3d-icon-actions button,
.dss3d-view-tools button {
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--viz-line-strong);
  border-radius: 4px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  color: var(--viz-accent);
  cursor: pointer;
}

.dss3d-close {
  width: 32px;
  height: 32px;
}

.dss3d-close:hover,
.dss3d-view-tools button:hover,
.dss3d-view-tools button:focus-visible,
.dss3d-icon-actions button:hover {
  border-color: var(--viz-line-accent);
  outline: none;
  color: var(--viz-text-strong);
}

.dss3d-body {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: 242px minmax(420px, 1fr) 292px;
}

.dss3d-library,
.dss3d-inspector {
  min-height: 0;
  overflow: auto;
  background: var(--viz-bg-panel);
}

.dss3d-library {
  padding: 12px;
  border-right: 1px solid var(--viz-line);
}

.dss3d-library section + section {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--viz-line);
}

.dss3d-section-title,
.dss3d-inspector-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 9px;
}

.dss3d-inspector-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}

.dss3d-section-title {
  justify-content: flex-start;
  margin-bottom: 8px;
  color: var(--viz-accent);
}

.dss3d-section-title strong,
.dss3d-section-title span {
  display: block;
}

.dss3d-section-title strong {
  color: var(--viz-text);
  font-size: 10px;
}

.dss3d-section-title span,
.dss3d-inspector-head span {
  margin-top: 2px;
  color: var(--viz-accent);
  font-size: 8px;
  line-height: 1.4;
}

.dss3d-prop-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.dss3d-template-grid {
  display: grid;
  gap: 4px;
}

.dss3d-template-grid button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 8px;
  padding: 7px 8px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: linear-gradient(105deg, var(--viz-accent-soft), var(--viz-glass-fill));
  color: var(--viz-text-secondary);
  text-align: left;
  cursor: pointer;
}

.dss3d-template-grid button:hover,
.dss3d-template-grid button:focus-visible {
  border-color: var(--viz-line-accent);
  outline: none;
}

.dss3d-template-grid strong,
.dss3d-template-grid span,
.dss3d-template-grid small {
  display: block;
}

.dss3d-template-grid strong {
  font-size: 9px;
}

.dss3d-template-grid span {
  grid-column: 1;
  color: var(--viz-accent);
  font-size: 7px;
  line-height: 1.35;
}

.dss3d-template-grid small {
  grid-row: 1 / 3;
  grid-column: 2;
  align-self: center;
  color: var(--viz-accent);
  font-size: 8px;
}

.dss3d-import-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.dss3d-import-actions button {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 5px;
  border: 1px solid var(--viz-line-strong);
  border-radius: 4px;
  background: var(--viz-plate);
  color: var(--viz-text-secondary);
  font-size: 8px;
  cursor: pointer;
}

.dss3d-import-actions button:last-child {
  grid-column: 1 / -1;
  border-color: var(--viz-line-focus);
  color: var(--viz-accent-strong);
}

.dss3d-import-actions button:hover,
.dss3d-import-actions button:focus-visible {
  border-color: var(--viz-line-accent);
  outline: none;
  color: var(--viz-text-strong);
}

.dss3d-import-actions button:disabled {
  cursor: wait;
  opacity: 0.52;
}

.dss3d-file-input {
  display: none;
}

.dss3d-my-list {
  display: grid;
  gap: 3px;
  margin-top: 5px;
}

.dss3d-kernel-presets {
  display: grid;
  gap: 3px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--el-border-color-lighter);
}

.dss3d-kernel-label {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.dss3d-kernel-presets button {
  display: grid;
  grid-template-columns: 15px minmax(0, 1fr);
  align-items: center;
  gap: 5px;
  text-align: left;
}

.dss3d-my-list button {
  display: grid;
  grid-template-columns: 15px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 6px;
  border: 1px solid var(--viz-line);
  border-radius: 3px;
  background: transparent;
  color: var(--viz-accent);
  text-align: left;
  cursor: pointer;
}

.dss3d-my-list button:hover {
  border-color: var(--viz-line-accent);
  color: var(--viz-text-strong);
}

.dss3d-my-list span {
  overflow: hidden;
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss3d-my-list small {
  color: var(--viz-accent);
  font-size: 7px;
}

.dss3d-texture-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 3px;
  margin-top: 5px;
}

.dss3d-texture-list button {
  min-width: 0;
  padding: 2px;
  overflow: hidden;
  border: 1px solid var(--viz-line);
  border-radius: 3px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  cursor: pointer;
}

.dss3d-texture-list button.active {
  border-color: var(--viz-accent);
  box-shadow: 0 0 0 1px var(--viz-shadow-glow);
}

.dss3d-texture-list img {
  display: block;
  width: 100%;
  height: 34px;
  object-fit: cover;
}

.dss3d-texture-list span {
  display: block;
  overflow: hidden;
  padding: 3px 1px 1px;
  color: var(--viz-accent);
  font-size: 6px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss3d-assets-empty {
  margin: 5px 0 0;
  color: var(--viz-accent);
  font-size: 7px;
  line-height: 1.45;
}

.dss3d-spin {
  animation: dss3d-spin 0.8s linear infinite;
}

.dss3d-category-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-bottom: 5px;
}

.dss3d-category-tabs button {
  min-height: 24px;
  padding: 0 6px;
  border: 1px solid var(--viz-line);
  border-radius: 3px;
  background: transparent;
  color: var(--viz-accent);
  font-size: 7px;
  cursor: pointer;
}

.dss3d-category-tabs button.active {
  border-color: var(--viz-line-focus);
  background: var(--viz-accent-soft);
  color: var(--viz-accent-strong);
}

.dss3d-prop-grid button {
  display: flex;
  min-height: 48px;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: var(--viz-plate);
  color: var(--viz-accent);
  font-size: 8px;
  text-align: left;
  cursor: pointer;
}

.dss3d-prop-grid button:hover,
.dss3d-prop-grid button:focus-visible {
  border-color: var(--viz-line-accent);
  outline: none;
  color: var(--viz-text-strong);
}

.dss3d-list {
  display: grid;
  gap: 4px;
}

.dss3d-list button {
  display: flex;
  width: 100%;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 7px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: transparent;
  color: var(--viz-accent);
  text-align: left;
  cursor: pointer;
}

.dss3d-list button.active {
  border-color: var(--viz-line-focus);
  background: var(--viz-accent-soft);
  color: var(--viz-accent-strong);
}

.dss3d-list strong,
.dss3d-list small {
  display: block;
}

.dss3d-list strong {
  color: var(--viz-text);
  font-size: 9px;
}

.dss3d-list small {
  margin-top: 2px;
  color: var(--viz-accent);
  font-size: 7px;
  line-height: 1.35;
}

.dss3d-env-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.dss3d-env-grid button {
  min-height: 52px;
  padding: 7px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: linear-gradient(160deg, var(--viz-glass-fill), var(--viz-glass-fill));
  color: var(--viz-text-secondary);
  text-align: left;
  cursor: pointer;
}

.dss3d-env-grid button.active {
  border-color: var(--viz-line-focus);
  box-shadow: inset 0 0 0 1px var(--viz-shadow-glow);
}

.dss3d-style-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.dss3d-style-grid button {
  min-height: 54px;
  padding: 7px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: linear-gradient(150deg, var(--viz-glass-fill), color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent));
  color: var(--viz-text-secondary);
  text-align: left;
  cursor: pointer;
}

.dss3d-style-grid button.active {
  border-color: var(--viz-line-focus);
  background: linear-gradient(150deg, var(--viz-glass-fill), var(--viz-plate));
}

.dss3d-style-grid strong,
.dss3d-style-grid span {
  display: block;
}

.dss3d-style-grid strong {
  font-size: 9px;
}

.dss3d-style-grid span {
  margin-top: 3px;
  color: var(--viz-accent);
  font-size: 7px;
  line-height: 1.35;
}

.dss3d-effect-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.dss3d-effect-list button {
  min-height: 42px;
  padding: 6px 7px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: var(--viz-glass-fill);
  color: var(--viz-accent);
  text-align: left;
  cursor: pointer;
}

.dss3d-effect-list button.active {
  border-color: var(--viz-line-focus);
  color: var(--viz-text-strong);
}

.dss3d-effect-list strong,
.dss3d-effect-list small {
  display: block;
}

.dss3d-effect-list strong {
  font-size: 8px;
}

.dss3d-effect-list small {
  margin-top: 2px;
  color: var(--viz-accent);
  font-size: 6px;
  line-height: 1.35;
}

.dss3d-env-grid span,
.dss3d-env-grid small {
  display: block;
}

.dss3d-env-grid span {
  font-size: 9px;
  font-weight: 600;
}

.dss3d-env-grid small {
  margin-top: 3px;
  color: var(--viz-accent);
  font-size: 7px;
  line-height: 1.35;
}

.dss3d-license-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 7px;
  color: var(--viz-accent);
  font-size: 8px;
  text-decoration: none;
}

.dss3d-stage {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  background: var(--viz-bg-canvas);
}

.dss3d-canvas-wrap {
  position: relative;
  min-height: 360px;
  flex: 1;
  overflow: hidden;
}

.dss3d-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.dss3d-canvas:active {
  cursor: grabbing;
}

.dss3d-frame-mask {
  position: absolute;
  inset: 20px;
  border: 1px solid var(--viz-line);
  pointer-events: none;
}

.dss3d-frame-mask::before,
.dss3d-frame-mask::after {
  position: absolute;
  width: 20px;
  height: 20px;
  border-color: var(--viz-line-focus);
  content: '';
}

.dss3d-aspect-frame {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 2;
  transform: translate(-50%, -50%);
  border: 1px solid var(--viz-line-accent);
  box-shadow: 0 0 0 100vmax var(--viz-shadow);
  pointer-events: none;
}

.dss3d-aspect-frame.is-9-16 {
  height: calc(100% - 40px);
  aspect-ratio: 9 / 16;
}

.dss3d-aspect-frame.is-16-9 {
  width: calc(100% - 40px);
  aspect-ratio: 16 / 9;
}

.dss3d-aspect-frame.is-1-1 {
  height: calc(100% - 40px);
  aspect-ratio: 1;
}

.dss3d-aspect-frame span {
  position: absolute;
  top: 5px;
  right: 6px;
  color: var(--viz-text-secondary);
  font-size: 7px;
  letter-spacing: 0.06em;
}

.dss3d-frame-mask::before {
  top: -1px;
  left: -1px;
  border-top: 1px solid;
  border-left: 1px solid;
}

.dss3d-frame-mask::after {
  right: -1px;
  bottom: -1px;
  border-right: 1px solid;
  border-bottom: 1px solid;
}

.dss3d-live {
  position: absolute;
  top: 28px;
  left: 30px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--viz-text-secondary);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.1em;
  pointer-events: none;
}

.dss3d-live i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--viz-success);
  box-shadow: 0 0 8px var(--viz-success);
}

.dss3d-live span {
  padding-left: 6px;
  border-left: 1px solid var(--viz-line-strong);
  color: var(--viz-accent);
}

.dss3d-state {
  position: absolute;
  inset: 0;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 8px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  color: var(--viz-text);
  text-align: center;
}

.dss3d-state strong {
  font-size: 11px;
}

.dss3d-state small {
  max-width: 290px;
  color: var(--viz-accent);
  font-size: 8px;
  line-height: 1.5;
}

.dss3d-state.is-error {
  color: var(--viz-danger);
}

.dss3d-spinner {
  width: 24px;
  height: 24px;
  border: 2px solid var(--viz-line-strong);
  border-top-color: var(--viz-line-focus);
  border-radius: 50%;
  animation: dss3d-spin 0.8s linear infinite;
}

@keyframes dss3d-spin {
  to { transform: rotate(360deg); }
}

.dss3d-record {
  position: absolute;
  top: 28px;
  right: 30px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 7px;
  border: 1px solid var(--viz-danger);
  border-radius: 4px;
  background: var(--viz-plate);
  color: var(--viz-danger);
  font-size: 8px;
}

.dss3d-view-tools {
  position: absolute;
  right: 28px;
  bottom: 28px;
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--viz-line);
  border-radius: 5px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  backdrop-filter: blur(8px);
}

.dss3d-view-tools button {
  width: 30px;
  height: 30px;
  border-color: transparent;
  background: transparent;
}

.dss3d-view-tools button:disabled {
  cursor: wait;
  opacity: 0.42;
}

.dss3d-stage-foot {
  display: flex;
  min-height: 48px;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--viz-line);
  background: var(--viz-bg-base);
}

.dss3d-timeline {
  flex-shrink: 0;
  padding: 7px 10px 8px;
  border-top: 1px solid var(--viz-line-strong);
  background: var(--viz-bg-canvas);
}

.dss3d-timeline-head {
  display: flex;
  min-height: 30px;
  align-items: center;
  gap: 7px;
}

.dss3d-play,
.dss3d-keyframe-add,
.dss3d-keyframe-delete {
  display: inline-flex;
  min-height: 28px;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--viz-line-strong);
  border-radius: 4px;
  background: var(--viz-plate);
  color: var(--viz-text-secondary);
  font-size: 8px;
  cursor: pointer;
}

.dss3d-play {
  min-width: 58px;
  color: var(--viz-accent-strong);
}

.dss3d-keyframe-add {
  border-color: var(--viz-line-focus);
  color: var(--viz-accent-strong);
}

.dss3d-keyframe-delete {
  width: 28px;
  padding: 0;
}

.dss3d-play:disabled,
.dss3d-keyframe-add:disabled,
.dss3d-keyframe-delete:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.dss3d-time-field,
.dss3d-duration-field {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--viz-accent);
  font-size: 7px;
}

.dss3d-time-field input,
.dss3d-duration-field input {
  width: 48px;
  height: 25px;
  padding: 0 4px;
  border: 1px solid var(--viz-line);
  border-radius: 3px;
  background: color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent);
  color: var(--viz-text-secondary);
  font: inherit;
  font-size: 8px;
}

.dss3d-time-field small,
.dss3d-duration-field small {
  color: var(--viz-accent);
  font-size: 7px;
}

.dss3d-loop-field {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--viz-accent);
  font-size: 7px;
  cursor: pointer;
}

.dss3d-loop-field input {
  accent-color: var(--viz-accent);
}

.dss3d-timeline-spacer {
  flex: 1;
}

.dss3d-timeline-body {
  margin-top: 5px;
}

.dss3d-ruler {
  position: relative;
  height: 17px;
  margin-right: 4px;
  margin-left: 74px;
  border-bottom: 1px solid var(--viz-line);
}

.dss3d-ruler input {
  position: absolute;
  inset: -7px 0 auto;
  width: 100%;
  height: 18px;
  margin: 0;
  opacity: 0;
  cursor: ew-resize;
}

.dss3d-playhead {
  position: absolute;
  top: 0;
  bottom: -48px;
  width: 1px;
  background: var(--viz-warning);
  pointer-events: none;
}

.dss3d-playhead::before {
  position: absolute;
  top: 0;
  left: -3px;
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: var(--viz-warning);
  content: '';
}

.dss3d-track-list {
  max-height: 72px;
  overflow: auto;
}

.dss3d-track-row {
  display: grid;
  grid-template-columns: 66px minmax(0, 1fr);
  align-items: center;
  min-height: 22px;
}

.dss3d-track-label {
  overflow: hidden;
  padding-right: 6px;
  color: var(--viz-accent);
  font-size: 7px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss3d-track-lane {
  position: relative;
  height: 18px;
}

.dss3d-track-line {
  position: absolute;
  top: 50%;
  right: 0;
  left: 0;
  height: 1px;
  background: var(--viz-accent-softer);
}

.dss3d-keyframe {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  padding: 0;
  border: 1px solid var(--viz-line-focus);
  background: var(--viz-bg-control);
  transform: translate(-50%, -50%) rotate(45deg);
  cursor: pointer;
}

.dss3d-keyframe.action {
  border-color: var(--viz-warning);
  background: var(--viz-warning-soft);
}

.dss3d-keyframe.active {
  border-color: var(--viz-on-solid);
  box-shadow: 0 0 0 2px var(--viz-shadow-glow);
}

.dss3d-track-empty {
  min-height: 34px;
  margin-left: 70px;
  padding-top: 8px;
  border-top: 1px dashed var(--viz-line);
  color: var(--viz-accent);
  font-size: 7px;
}

.dss3d-stage-foot strong,
.dss3d-stage-foot span {
  display: block;
}

.dss3d-stage-foot strong {
  color: var(--viz-text);
  font-size: 9px;
}

.dss3d-physics-chip {
  flex-shrink: 0;
  padding: 3px 6px;
  border: 1px solid var(--viz-success);
  border-radius: 3px;
  background: var(--viz-success);
  color: var(--viz-success) !important;
  font-size: 7px !important;
  white-space: nowrap;
}

.dss3d-stage-foot span {
  margin-top: 2px;
  color: var(--viz-accent);
  font-size: 8px;
}

.dss3d-warning {
  display: flex;
  min-width: 0;
  max-width: 45%;
  align-items: center;
  gap: 5px;
  color: var(--viz-warning);
}

.dss3d-warning span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss3d-inspector {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 12px;
  border-left: 1px solid var(--viz-line);
}

.dss3d-inspector > section + section {
  margin-top: 13px;
  padding-top: 13px;
  border-top: 1px solid var(--viz-line);
}

.dss3d-inspector-head strong {
  display: block;
  margin-top: 2px;
  color: var(--viz-text);
  font-size: 11px;
}

.dss3d-icon-actions {
  display: flex;
  gap: 4px;
}

.dss3d-icon-actions button {
  width: 28px;
  height: 28px;
}

.dss3d-icon-actions button.danger:hover {
  border-color: var(--viz-danger);
  color: var(--viz-danger);
}

.dss3d-nudge-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-top: 9px;
}

.dss3d-actor-tip {
  margin: 8px 0;
  color: var(--viz-accent);
  font-size: 8px;
  line-height: 1.45;
}

.dss3d-actor-actions {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 3px;
  margin-bottom: 8px;
}

.dss3d-actor-actions button {
  min-height: 29px;
  padding: 0 3px;
  border: 1px solid var(--viz-line);
  border-radius: 3px;
  background: var(--viz-glass-fill);
  color: var(--viz-accent);
  font-size: 7px;
  cursor: pointer;
}

.dss3d-actor-actions button.active {
  border-color: var(--viz-accent);
  background: var(--viz-accent-soft);
  color: var(--viz-accent-strong);
}

.dss3d-nudge-grid button,
.dss3d-text-button {
  min-height: 28px;
  padding: 0 5px;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: var(--viz-glass-fill);
  color: var(--viz-accent);
  font-size: 8px;
  cursor: pointer;
}

.dss3d-nudge-grid button:hover,
.dss3d-text-button:hover {
  border-color: var(--viz-line-accent);
  color: var(--viz-text-strong);
}

.dss3d-slider {
  display: grid;
  gap: 4px;
  margin-top: 9px;
}

.dss3d-slider span {
  display: flex;
  justify-content: space-between;
  color: var(--viz-accent);
  font-size: 8px;
}

.dss3d-slider b {
  color: var(--viz-text);
  font-variant-numeric: tabular-nums;
}

.dss3d-slider input {
  width: 100%;
  accent-color: var(--viz-accent);
}

.dss3d-text-button {
  width: 100%;
  margin-top: 9px;
}

.dss3d-shot-card p {
  margin: 9px 0;
  color: var(--viz-text-secondary);
  font-size: 9px;
  line-height: 1.55;
}

.dss3d-shot-card dl {
  display: grid;
  gap: 5px;
  margin: 0;
}

.dss3d-shot-card dl div {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  gap: 7px;
  padding: 5px 0;
  border-top: 1px solid var(--viz-line);
}

.dss3d-shot-card dt {
  color: var(--viz-accent);
  font-size: 8px;
}

.dss3d-shot-card dd {
  margin: 0;
  color: var(--viz-text-secondary);
  font-size: 8px;
  text-align: right;
}

.dss3d-tag {
  padding: 3px 6px;
  border-radius: 3px;
  background: var(--viz-accent-soft);
  color: var(--viz-accent-strong) !important;
  white-space: nowrap;
}

.dss3d-renders {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  margin-top: 8px;
}

.dss3d-renders article {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--viz-line);
  border-radius: 4px;
  background: var(--viz-plate);
}

.dss3d-renders img,
.dss3d-video-mark {
  width: 100%;
  height: 74px;
  object-fit: cover;
}

.dss3d-video-mark {
  display: grid;
  place-items: center;
  gap: 3px;
  background: linear-gradient(135deg, var(--viz-glass-fill), color-mix(in srgb, var(--viz-bg-canvas) 86%, transparent));
  color: var(--viz-accent);
  font-size: 8px;
}

.dss3d-renders article > div:last-child {
  padding: 5px;
}

.dss3d-renders strong,
.dss3d-renders small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dss3d-renders strong {
  color: var(--viz-text-secondary);
  font-size: 8px;
}

.dss3d-renders small {
  margin-top: 2px;
  color: var(--viz-accent);
  font-size: 7px;
}

.dss3d-empty {
  display: flex;
  min-height: 82px;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 9px;
  border: 1px dashed var(--viz-line);
  border-radius: 4px;
  color: var(--viz-accent);
  font-size: 8px;
  line-height: 1.45;
}

.dss3d-submit {
  margin-top: auto !important;
}

.dss3d-primary,
.dss3d-secondary {
  display: inline-flex;
  width: 100%;
  min-height: 32px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 4px;
  font-size: 9px;
  cursor: pointer;
}

.dss3d-secondary {
  margin-bottom: 5px;
  border: 1px solid var(--viz-line-strong);
  background: var(--viz-plate);
  color: var(--viz-text-secondary);
}

.dss3d-primary {
  border: 1px solid var(--viz-accent);
  background: var(--viz-accent);
  color: var(--viz-text-strong);
  font-weight: 600;
}

.dss3d-primary:hover {
  background: var(--viz-accent-strong);
}

.dss3d-secondary:hover {
  border-color: var(--viz-line-accent);
  color: var(--viz-text-strong);
}

.dss3d-primary:disabled,
.dss3d-secondary:disabled {
  cursor: wait;
  opacity: 0.5;
}

.dss3d-error {
  margin: 7px 0 0;
  color: var(--viz-danger);
  font-size: 8px;
  line-height: 1.45;
}

@media (max-width: 1120px) {
  .dss3d-body {
    grid-template-columns: 210px minmax(380px, 1fr) 260px;
  }

  .dss3d-head-status span:last-child {
    display: none;
  }
}

@media (max-width: 860px) {
  .dss3d-backdrop {
    padding: 0;
  }

  .dss3d {
    width: 100%;
    height: 100%;
    border-radius: 0;
  }

  .dss3d-head {
    grid-template-columns: minmax(180px, 1fr) 34px;
  }

  .dss3d-head-status {
    display: none;
  }

  .dss3d-body {
    display: flex;
    overflow: auto;
    flex-direction: column;
  }

  .dss3d-library,
  .dss3d-inspector {
    overflow: visible;
    flex: 0 0 auto;
  }

  .dss3d-library {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    border-right: 0;
    border-bottom: 1px solid var(--viz-line);
  }

  .dss3d-library section + section {
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
  }

  .dss3d-stage {
    order: -1;
    min-height: 520px;
    flex: 0 0 520px;
  }

  .dss3d-inspector {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    border-top: 1px solid var(--viz-line);
    border-left: 0;
  }

  .dss3d-inspector > section + section {
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
  }

  .dss3d-submit {
    grid-column: 1 / -1;
  }
}

@media (max-width: 560px) {
  .dss3d-head {
    min-height: 60px;
  }

  .dss3d-head h2 {
    font-size: 15px;
  }

  .dss3d-library,
  .dss3d-inspector {
    display: block;
  }

  .dss3d-library section + section,
  .dss3d-inspector > section + section {
    margin-top: 13px;
    padding-top: 13px;
    border-top: 1px solid var(--viz-line);
  }

  .dss3d-stage {
    min-height: 420px;
    flex-basis: 420px;
  }

  .dss3d-frame-mask {
    inset: 12px;
  }

  .dss3d-live {
    top: 20px;
    left: 20px;
  }

  .dss3d-view-tools {
    right: 18px;
    bottom: 18px;
  }

  .dss3d-stage-foot {
    align-items: flex-start;
    flex-direction: column;
  }

  .dss3d-warning {
    max-width: 100%;
  }
}

/* 素材库 Tab / 资产网络 */
.dss3d-lib-tabs {
  display: flex;
  gap: 4px;
  margin: 8px 0;
  padding: 2px;
  background: var(--viz-bg-raised);
  border: 1px solid var(--viz-line-strong);
  border-radius: 9px;
}
.dss3d-lib-tabs button {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--viz-accent);
  font-size: 11.5px;
  padding: 5px 0;
  border-radius: 7px;
  cursor: pointer;
}
.dss3d-lib-tabs button.active {
  background: var(--viz-accent-soft);
  color: var(--viz-text-strong);
}
.dss3d-network {
  border: 1px solid var(--viz-line);
  border-radius: 10px;
  padding: 8px;
  background: var(--viz-glass-fill);
}
.dss3d-lib-del {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  color: var(--viz-accent);
}
.dss3d-lib-del:hover {
  background: var(--viz-danger);
  color: var(--viz-danger);
}

/* 场景 / 角色 模型绑定行 */
.dss3d-model-row {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--viz-line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dss3d-model-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dss3d-model-state {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--viz-bg-control);
  color: var(--viz-text-secondary);
}
.dss3d-model-state.ready {
  background: var(--viz-success-soft);
  color: var(--viz-success);
}
.dss3d-model-actions {
  display: inline-flex;
  gap: 6px;
}
.dss3d-mini-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--viz-line-strong);
  background: transparent;
  color: var(--viz-text);
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: pointer;
}
.dss3d-mini-action:hover {
  border-color: var(--viz-accent);
  background: var(--viz-accent-softer);
}
.dss3d-model-row small {
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--viz-accent);
}

/* LibTV 生产面板：状态 / 参考矩阵 / 外部任务 / 验收中心（方案 §5.3 / §5.5 / §10） */
.dss3d-libtv {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dss3d-p2 {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.dss3d-p2-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.dss3d-p2-tabs button {
  padding: 3px 10px;
  font-size: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.dss3d-p2-tabs button.is-on {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.dss3d-ext-task {
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  font-size: 11px;
}

.dss3d-ext-task.is-failed,
.dss3d-ext-task.is-cancelled {
  border-color: var(--color-danger);
}

.dss3d-ext-task.is-completed {
  border-color: var(--color-success, var(--color-primary));
}

.dss3d-ext-task-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dss3d-ext-task-head strong {
  font-size: 11px;
}

.dss3d-ext-task-head span {
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.dss3d-ext-task dl {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 6px 0 0;
}

.dss3d-ext-task dt {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.dss3d-ext-task dd {
  margin: 0;
  color: var(--color-text);
  font-size: 10px;
  word-break: break-all;
}

.dss3d-ext-task-error {
  margin: 6px 0 0;
  color: var(--color-danger);
  font-size: 10px;
  line-height: 1.5;
}

.dss3d-ext-task-hint {
  margin: 0;
  color: var(--color-warning, var(--color-text-tertiary));
  font-size: 10px;
  line-height: 1.5;
}

.dss3d-ext-task small {
  display: block;
  margin-top: 6px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.dss3d-evidence {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.dss3d-evidence-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dss3d-evidence-list li {
  padding: 6px 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
}

.dss3d-evidence-list li.is-pass {
  border-color: var(--color-success, var(--color-primary));
}

.dss3d-evidence-list li.is-fail {
  border-color: var(--color-danger);
}

.dss3d-evidence-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dss3d-evidence-item-head strong {
  font-size: 11px;
}

.dss3d-evidence-actions {
  display: inline-flex;
  gap: 4px;
}

.dss3d-evidence-actions button {
  padding: 1px 7px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-tertiary);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dss3d-evidence-actions button.active {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.dss3d-evidence-list li small {
  display: block;
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.dss3d-evidence-note {
  width: 100%;
  margin-top: 4px;
  padding: 4px 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 10px;
}

.dss3d-evidence-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dss3d-evidence-pass {
  margin: 0;
  color: var(--color-success, var(--color-primary));
  font-size: 10px;
}

/* P2 · 对比试拍（多模型 / 语言变体） */
.dss3d-variant {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px dashed var(--color-border);
  border-radius: 8px;
}

.dss3d-variant-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dss3d-variant-field span {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.dss3d-variant-field input,
.dss3d-variant-field select {
  padding: 4px 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 11px;
}

.dss3d-variant small {
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}
</style>
