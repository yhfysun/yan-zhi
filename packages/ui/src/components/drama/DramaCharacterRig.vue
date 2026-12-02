<template>
  <section class="dcr" :class="{ 'is-ready': modelReady }" :aria-label="`${name} 3D 站位预演`">
    <canvas ref="canvasRef" class="dcr-canvas" :aria-label="`${name} 3D 模型预览`" role="img" />
    <div class="dcr-vignette" aria-hidden="true" />
    <div class="dcr-grid-lines" aria-hidden="true" />

    <header class="dcr-head">
      <span class="dcr-live"><i /> {{ source === 'local' ? 'ACTUAL MODEL' : 'PROXY RIG' }}</span>
      <span class="dcr-name">{{ name }}</span>
    </header>
    <span v-if="source === 'builtin'" class="dcr-proxy-stamp">站位预演 · 非角色定稿</span>

    <!-- ★ 加载态改成左下角小徽标：原先铺满整块画布，缩略图尺寸下会盖住模型本体，
         而缩略图是「一眼看形象」用的，遮住就失去了意义。错误态仍铺满（需要用户看见）。 -->
    <div v-if="loading" class="dcr-loading" role="status">
      <span class="dcr-spinner" aria-hidden="true" />
      <span>装载中</span>
    </div>

    <div v-else-if="error" class="dcr-state is-error" role="alert">
      <ScanFace :size="28" aria-hidden="true" />
      <strong>3D 预演不可用</strong>
      <small>{{ error }}</small>
    </div>

    <footer class="dcr-foot">
      <span>{{ modelLabel }}</span>
      <div class="dcr-tools" aria-label="3D 视图控制">
        <button
          type="button"
          :class="{ active: cameraMode === 'full' }"
          title="全身视图"
          aria-label="切换全身视图"
          @click="setCameraMode('full')"
        >
          <PersonStanding :size="15" />
        </button>
        <button
          type="button"
          :class="{ active: cameraMode === 'bust' }"
          title="半身视图"
          aria-label="切换半身视图"
          @click="setCameraMode('bust')"
        >
          <ScanFace :size="15" />
        </button>
        <button
          type="button"
          :class="{ active: autoRotate }"
          :title="autoRotate ? '暂停自动旋转' : '自动旋转'"
          :aria-label="autoRotate ? '暂停自动旋转' : '启动自动旋转'"
          :aria-pressed="autoRotate"
          @click="toggleAutoRotate"
        >
          <Pause v-if="autoRotate" :size="15" />
          <Rotate3D v-else :size="15" />
        </button>
        <button
          type="button"
          :class="{ active: showGrid }"
          :title="showGrid ? '隐藏空间网格' : '显示空间网格'"
          :aria-label="showGrid ? '隐藏空间网格' : '显示空间网格'"
          :aria-pressed="showGrid"
          @click="toggleGrid"
        >
          <Grid3X3 :size="15" />
        </button>
        <button type="button" title="重置镜头" aria-label="重置镜头" @click="resetCamera">
          <Maximize2 :size="15" />
        </button>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Grid3X3, Maximize2, Pause, PersonStanding, Rotate3D, ScanFace } from 'lucide-vue-next'
import { loadVrmFromBuffer, relaxHands } from '../pet/vrmLoader'
import { builtinVrmOf } from '../../stores/pet'
import { applyDramaRigPalette, deriveDramaRigPalette } from './dramaRig'
import { loadDrama3dFile, type Drama3dFormat } from './drama3dAssets'

const props = defineProps<{
  assetId: string
  source: 'builtin' | 'local'
  format: Drama3dFormat
  label?: string
  name: string
  appearance: string
  active?: boolean
}>()

type CameraMode = 'full' | 'bust'

const canvasRef = ref<HTMLCanvasElement | null>(null)
const loading = ref(true)
const error = ref('')
const modelReady = ref(false)
const autoRotate = ref(false)
const showGrid = ref(true)
const cameraMode = ref<CameraMode>('full')
const modelLabel = computed(() => props.label || builtinVrmOf(props.assetId)?.name || props.assetId)

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let modelRoot: THREE.Group | null = null
let vrmRuntime: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm'] | null = null
let grid: THREE.GridHelper | null = null
let raf = 0
let resizeObserver: ResizeObserver | null = null
let loadVersion = 0
const clock = new THREE.Clock()
const modelBuffers = new Map<string, ArrayBuffer>()

function disposeObject(root: THREE.Object3D | null): void {
  if (!root) return
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    for (const material of materials) material.dispose()
  })
}

function createStage(): void {
  if (!scene) return

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(5.4, 96),
    new THREE.MeshStandardMaterial({
      color: 0x111923,
      roughness: 0.82,
      metalness: 0.15,
    }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.015
  floor.receiveShadow = true
  scene.add(floor)

  const dais = new THREE.Mesh(
    new THREE.CylinderGeometry(1.5, 1.62, 0.055, 96),
    new THREE.MeshStandardMaterial({ color: 0x182230, roughness: 0.45, metalness: 0.45 }),
  )
  dais.position.y = 0.005
  dais.receiveShadow = true
  scene.add(dais)

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 1.525, 128),
    new THREE.MeshBasicMaterial({ color: 0x4a769d, transparent: true, opacity: 0.52, side: THREE.DoubleSide }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.04
  scene.add(ring)

  grid = new THREE.GridHelper(12, 24, 0x33516a, 0x203447)
  const gridMaterial = grid.material as THREE.Material
  gridMaterial.transparent = true
  gridMaterial.opacity = 0.28
  grid.position.y = 0.006
  scene.add(grid)
}

function createLights(): void {
  if (!scene) return

  scene.add(new THREE.HemisphereLight(0xc8ddff, 0x11151b, 1.35))

  const key = new THREE.SpotLight(0xffead5, 55, 18, Math.PI / 5.2, 0.48, 1.2)
  key.position.set(3.4, 5.2, 4.1)
  key.target.position.set(0, 1.1, 0)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.bias = -0.0002
  scene.add(key, key.target)

  const fill = new THREE.SpotLight(0x8fc7ff, 28, 14, Math.PI / 4, 0.8, 1.4)
  fill.position.set(-3.2, 2.4, 2.8)
  fill.target.position.set(0, 1.05, 0)
  scene.add(fill, fill.target)

  const rim = new THREE.SpotLight(0xffc78f, 42, 14, Math.PI / 4.5, 0.65, 1.2)
  rim.position.set(-1.5, 3.7, -3.4)
  rim.target.position.set(0, 1.35, 0)
  scene.add(rim, rim.target)
}

/**
 * 待机姿态（idle pose）
 *
 * ★ 2026-12-02 用户反馈「人物还是呆滞死板」。
 *   原因不是渲染问题：原来的基础姿势是标准 **A-pose** ——
 *   `leftUpperArm.z = 1.3`（把手横着张开 75°）、小臂几乎伸直、身体完全静止，
 *   整个渲染循环里唯一的动画是 `sin() * 0.004` 的上下浮动（0.4cm，肉眼不可见）。
 *   所以看起来就是一具张开手臂的石膏像。
 *
 *   现在改成真人待机的三件事：
 *     ① 手臂自然下垂并略向前（不是横举），肘部微屈
 *     ② 呼吸：胸廓/肩部随周期轻微起伏
 *     ③ 重心：骨盆左右微移，头随之微转
 *   这些都在 render 循环里按时间叠加，幅度刻意做小 —— 是「活着」不是「跳舞」。
 */
interface IdleBones {
  leftUpperArm: THREE.Object3D | null
  rightUpperArm: THREE.Object3D | null
  leftLowerArm: THREE.Object3D | null
  rightLowerArm: THREE.Object3D | null
  leftShoulder: THREE.Object3D | null
  rightShoulder: THREE.Object3D | null
  chest: THREE.Object3D | null
  upperChest: THREE.Object3D | null
  neck: THREE.Object3D | null
  head: THREE.Object3D | null
  hips: THREE.Object3D | null
  spine: THREE.Object3D | null
}

let idleBones: IdleBones | null = null
let idleTime = 0
// 记录每根骨骼的基础旋转，动画在基础值上叠加（避免累积漂移）
const baseRotations = new Map<THREE.Object3D, THREE.Euler>()

function boneOf(vrm: any, name: string): THREE.Object3D | null {
  try {
    return (vrm.humanoid?.getNormalizedBoneNode?.(name) as THREE.Object3D | null) ?? null
  } catch {
    return null
  }
}

function applyRigPose(vrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm']): void {
  relaxHands(vrm)
  const set = (name: string, x: number, y: number, z: number) => {
    try {
      const node = (vrm as any).humanoid?.getNormalizedBoneNode(name as never)
      node?.rotation.set(x, y, z)
    } catch {
      // 样例模型可能缺某根骨骼，能显示优先。
    }
  }
  // 手臂垂下：VRM 的 normalized upperArm 沿 Y 轴向下延伸，
  // 要贴住躯干得把 z 转到接近 ±π/2（≈1.5）。1.05 仍然张着约 30°，像塑料模特。
  set('leftShoulder', 0, 0, 0.03)
  set('rightShoulder', 0, 0, -0.03)
  set('leftUpperArm', 0.05, -0.06, 1.46)
  set('rightUpperArm', 0.05, 0.06, -1.46)
  // 肘部微屈 + 小臂向内收，避免"木棍手"
  set('leftLowerArm', 0, -0.26, 0.14)
  set('rightLowerArm', 0, 0.26, -0.14)
  // 手腕放松内扣
  set('leftHand', 0, -0.08, 0.06)
  set('rightHand', 0, 0.08, -0.06)

  const anyVrm = vrm as any
  idleBones = {
    leftUpperArm: boneOf(anyVrm, 'leftUpperArm'),
    rightUpperArm: boneOf(anyVrm, 'rightUpperArm'),
    leftLowerArm: boneOf(anyVrm, 'leftLowerArm'),
    rightLowerArm: boneOf(anyVrm, 'rightLowerArm'),
    leftShoulder: boneOf(anyVrm, 'leftShoulder'),
    rightShoulder: boneOf(anyVrm, 'rightShoulder'),
    chest: boneOf(anyVrm, 'chest'),
    upperChest: boneOf(anyVrm, 'upperChest'),
    neck: boneOf(anyVrm, 'neck'),
    head: boneOf(anyVrm, 'head'),
    hips: boneOf(anyVrm, 'hips'),
    spine: boneOf(anyVrm, 'spine'),
  }
  // 换模型时重置计时，避免新模型从旧相位切入导致一帧跳姿
  idleTime = 0
  baseRotations.clear()
  for (const b of Object.values(idleBones)) {
    if (b) baseRotations.set(b, b.rotation.clone())
  }
}

/**
 * 待机动画：呼吸 + 重心 + 微环视
 * @param t 秒
 */
function applyIdleMotion(t: number): void {
  const b = idleBones
  if (!b) return
  const add = (node: THREE.Object3D | null, dx: number, dy: number, dz: number) => {
    const base = node ? baseRotations.get(node) : null
    if (!node || !base) return
    node.rotation.set(base.x + dx, base.y + dy, base.z + dz)
  }

  // 呼吸：约 4.5 秒一个周期（正常人静息 13 次/分）
  const breath = Math.sin(t * (Math.PI * 2) / 4.5)
  // 重心：约 7.5 秒一个来回，左右各一次
  const sway = Math.sin(t * (Math.PI * 2) / 7.5)
  // 环视：更慢、更不规则（两个不同频率叠加，避免机械感）
  const look = Math.sin(t * 0.37) * 0.6 + Math.sin(t * 0.21) * 0.4

  // 胸廓随呼吸起伏
  add(b.chest, -breath * 0.012, 0, 0)
  add(b.upperChest, -breath * 0.008, 0, 0)
  // 肩膀随呼吸轻微抬落
  add(b.leftShoulder, 0, 0, breath * 0.018)
  add(b.rightShoulder, 0, 0, -breath * 0.018)
  // 手臂摆动：滞后于呼吸，幅度更小
  add(b.leftUpperArm, breath * 0.02, 0, breath * 0.025)
  add(b.rightUpperArm, breath * 0.02, 0, -breath * 0.025)
  add(b.leftLowerArm, 0, breath * 0.03, 0)
  add(b.rightLowerArm, 0, -breath * 0.03, 0)
  // 骨盆左右微移（重心转移）
  add(b.hips, 0, sway * 0.02, sway * 0.012)
  add(b.spine, 0, -sway * 0.012, -sway * 0.008)
  // 头颈微转 + 轻微点头
  add(b.neck, breath * 0.008, look * 0.09, 0)
  add(b.head, breath * 0.012, look * 0.12, sway * 0.01)
}

/** 按画布宽高比取景：窄竖条贴脸，宽横幅退远，保证人物始终居中且不被裁切 */
function applyFraming(aspect: number): void {
  if (!camera || !controls) return
  // 4:5 及更窄 → 沿用原始人像机位；越宽则按比例后撤，避免横向留白
  const portrait = aspect <= 0.85
  const back = portrait ? 0 : Math.min(2.6, (aspect - 0.85) * 2.1)
  if (cameraMode.value === 'bust') {
    camera.fov = portrait ? 25 : 24
    camera.position.set(1.05, 2.14, 2.65 + back * 0.5)
    controls.target.set(0, 1.78, 0)
  } else {
    camera.fov = portrait ? 27 : 25
    camera.position.set(0, 1.55, 5.05 + back)
    controls.target.set(0, 1.05, 0)
  }
}

function setCameraMode(mode: CameraMode): void {
  if (!camera || !controls) return
  cameraMode.value = mode
  applyFraming(camera.aspect)
  camera.updateProjectionMatrix()
  controls.update()
}

function resetCamera(): void {
  autoRotate.value = false
  if (controls) controls.autoRotate = false
  setCameraMode('full')
}

function toggleAutoRotate(): void {
  autoRotate.value = !autoRotate.value
  if (controls) controls.autoRotate = autoRotate.value
}

function toggleGrid(): void {
  showGrid.value = !showGrid.value
  if (grid) grid.visible = showGrid.value
}

function fitGenericModel(root: THREE.Object3D): THREE.Group {
  const targetHeight = 2.15
  const initialBox = new THREE.Box3().setFromObject(root)
  const initialSize = initialBox.getSize(new THREE.Vector3())
  if (initialSize.y > 0.0001) root.scale.multiplyScalar(targetHeight / initialSize.y)
  root.updateMatrixWorld(true)

  const fittedBox = new THREE.Box3().setFromObject(root)
  const center = fittedBox.getCenter(new THREE.Vector3())
  root.position.x -= center.x
  root.position.z -= center.z
  root.position.y -= fittedBox.min.y

  const holder = new THREE.Group()
  holder.add(root)
  return holder
}

async function loadGenericModel(buffer: ArrayBuffer): Promise<THREE.Group> {
  const loader = new GLTFLoader()
  const gltf = await loader.parseAsync(buffer, '')
  return fitGenericModel(gltf.scene)
}

async function loadModel(): Promise<void> {
  const version = ++loadVersion
  loading.value = true
  error.value = ''
  modelReady.value = false
  if (!scene || !props.assetId) {
    loading.value = false
    error.value = '尚未绑定 3D 模型'
    return
  }

  const meta = props.source === 'builtin' ? builtinVrmOf(props.assetId) : null
  if (props.source === 'builtin' && !meta) {
    loading.value = false
    error.value = '当前安装包没有这个 3D 替身资源'
    return
  }

  try {
    const cacheKey = `${props.source}:${props.assetId}`
    let buffer = modelBuffers.get(cacheKey)
    if (!buffer) {
      if (props.source === 'builtin') {
        const response = await fetch(`/vrm/${meta!.file}`)
        if (!response.ok) throw new Error(`模型读取失败（HTTP ${response.status}）`)
        buffer = await response.arrayBuffer()
      } else {
        const record = await loadDrama3dFile(props.assetId)
        if (!record) throw new Error('本机 3D 资产不存在，请重新导入模型')
        buffer = await record.blob.arrayBuffer()
      }
      modelBuffers.set(cacheKey, buffer)
    }
    let holder: THREE.Group
    let vrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm'] | null = null
    if (props.format === 'vrm') {
      const loaded = await loadVrmFromBuffer(buffer, 2.15, { optimize: false })
      holder = loaded.holder
      vrm = loaded.vrm
    } else {
      holder = await loadGenericModel(buffer)
    }
    if (version !== loadVersion || !scene) {
      disposeObject(holder)
      return
    }
    if (vrm && props.source === 'builtin') {
      applyRigPose(vrm)
      applyDramaRigPalette(holder, deriveDramaRigPalette(props.appearance))
    }
    holder.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
    })
    holder.rotation.y = -0.18
    if (modelRoot) {
      scene.remove(modelRoot)
      disposeObject(modelRoot)
    }
    ;(vrmRuntime as any)?.dispose?.()
    vrmRuntime = vrm
    modelRoot = holder
    scene.add(modelRoot)
    modelReady.value = true
    loading.value = false
    setCameraMode(cameraMode.value)
  } catch (cause) {
    if (version !== loadVersion) return
    loading.value = false
    error.value = cause instanceof Error ? cause.message : '模型解析失败'
  }
}

function resize(): void {
  const host = canvasRef.value?.parentElement
  if (!renderer || !camera || !host) return
  const width = Math.max(1, host.clientWidth)
  const height = Math.max(1, host.clientHeight)
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  // ★ 2026-12-02：竖构图和横构图要分别取景。
  //   原来只有一套相机位置（为 156px 窄竖条调的），换成 16:10 横幅后
  //   aspect 变大、水平视野变宽 → 人物被推到画面左三分之一，右侧大片空白。
  //   按宽高比决定站多远：横向越宽，相机越远，保持人物在画面中央且占满高度。
  applyFraming(camera.aspect)
  camera.updateProjectionMatrix()
}

function render(): void {
  raf = requestAnimationFrame(render)
  if (!renderer || !scene || !camera) return
  if (props.active === false) return
  const dt = Math.min(0.05, clock.getDelta())
  idleTime += dt
  // 待机动画必须在 vrm.update 之前施加（update 会把 normalized 骨骼烘焙到 raw）
  applyIdleMotion(idleTime)
  vrmRuntime?.update(dt)
  controls?.update(dt)
  renderer.render(scene, camera)
}

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return
  try {
    const probe = document.createElement('canvas')
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
      loading.value = false
      error.value = '当前设备未启用 WebGL'
      return
    }
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap

    scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0x07101a, 0.045)
    camera = new THREE.PerspectiveCamera(27, 1, 0.05, 40)
    controls = new OrbitControls(camera, canvas)
    controls.enableDamping = true
    controls.dampingFactor = 0.07
    controls.enablePan = false
    controls.minDistance = 2.2
    controls.maxDistance = 8.5
    controls.minPolarAngle = Math.PI * 0.25
    controls.maxPolarAngle = Math.PI * 0.54
    controls.autoRotateSpeed = 0.8

    createStage()
    createLights()
    setCameraMode(cameraMode.value)
    resize()
    resizeObserver = new ResizeObserver(resize)
    if (canvas.parentElement) resizeObserver.observe(canvas.parentElement)
    render()
    void loadModel()
  } catch (cause) {
    loading.value = false
    error.value = cause instanceof Error ? cause.message : '3D 渲染器初始化失败'
  }
})

watch([() => props.assetId, () => props.source, () => props.format], () => void loadModel())
watch(() => props.appearance, () => {
  if (modelRoot) applyDramaRigPalette(modelRoot, deriveDramaRigPalette(props.appearance))
})

onBeforeUnmount(() => {
  loadVersion += 1
  cancelAnimationFrame(raf)
  resizeObserver?.disconnect()
  resizeObserver = null
  controls?.dispose()
  controls = null
  if (modelRoot) {
    scene?.remove(modelRoot)
    disposeObject(modelRoot)
  }
  modelRoot = null
  ;(vrmRuntime as any)?.dispose?.()
  vrmRuntime = null
  idleBones = null
  baseRotations.clear()
  if (scene) {
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      mesh.geometry?.dispose()
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
      for (const material of materials) material.dispose()
    })
  }
  grid = null
  renderer?.dispose()
  renderer = null
  scene = null
  camera = null
})
</script>

<style scoped>
.dcr {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  border-radius: 5px;
  background: var(--viz-radial), var(--viz-depth);
  isolation: isolate;
}

.dcr::before,
.dcr::after {
  position: absolute;
  z-index: 2;
  width: 22px;
  height: 22px;
  border-color: var(--viz-line-accent);
  content: '';
  pointer-events: none;
}

.dcr::before {
  top: 12px;
  left: 12px;
  border-top: 1px solid;
  border-left: 1px solid;
}

.dcr::after {
  right: 12px;
  bottom: 12px;
  border-right: 1px solid;
  border-bottom: 1px solid;
}

.dcr-canvas {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  outline: none;
}

.dcr-canvas:active {
  cursor: grabbing;
}

.dcr-vignette {
  position: absolute;
  inset: 0;
  z-index: 2;
  background: var(--viz-vignette), var(--viz-vignette-ring);
  pointer-events: none;
}

.dcr-grid-lines {
  position: absolute;
  top: 0;
  right: 24px;
  bottom: 0;
  z-index: 2;
  width: 1px;
  background: var(--viz-grid);
  pointer-events: none;
}

.dcr-head,
.dcr-foot {
  position: absolute;
  right: 14px;
  left: 14px;
  z-index: 4;
  display: flex;
  align-items: center;
  pointer-events: none;
}

.dcr-head {
  top: 12px;
  justify-content: space-between;
  gap: 10px;
}

.dcr-live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--viz-text-secondary);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.dcr-live i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--viz-success);
  box-shadow: 0 0 8px var(--viz-success);
}

.dcr-name {
  max-width: 58%;
  overflow: hidden;
  color: var(--viz-text-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcr-proxy-stamp {
  position: absolute;
  top: 48%;
  right: 14px;
  z-index: 2;
  color: var(--viz-glass-line);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  pointer-events: none;
  writing-mode: vertical-rl;
}

.dcr-foot {
  bottom: 12px;
  justify-content: space-between;
  gap: 12px;
}

.dcr-foot > span {
  max-width: calc(100% - 160px);
  overflow: hidden;
  color: var(--viz-text-tertiary);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcr-tools {
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--viz-plate-line);
  border-radius: 5px;
  background: var(--viz-plate);
  backdrop-filter: blur(8px);
  pointer-events: auto;
}

.dcr-tools button {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--viz-text-tertiary);
  cursor: pointer;
}

.dcr-tools button:hover,
.dcr-tools button:focus-visible,
.dcr-tools button.active {
  outline: none;
  background: var(--viz-accent-soft);
  color: var(--viz-text-strong);
}

.dcr-loading {
  position: absolute;
  bottom: 10px;
  left: 10px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--viz-plate-line);
  border-radius: var(--radius-xs);
  background: var(--viz-plate);
  color: var(--viz-text-secondary);
  font-size: 11px;
  pointer-events: none;
}

.dcr-loading .dcr-spinner {
  width: 12px;
  height: 12px;
}

.dcr-state {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 8px;
  padding: 28px;
  background: var(--viz-plate);
  color: var(--viz-text);
  text-align: center;
}

.dcr-state strong {
  font-size: 11px;
  font-weight: 600;
}

.dcr-state small {
  max-width: 240px;
  color: var(--viz-text-tertiary);
  font-size: 9px;
  line-height: 1.55;
}

.dcr-state.is-error {
  color: var(--viz-text);
}

.dcr-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid var(--viz-line);
  border-top-color: var(--viz-accent-strong);
  border-radius: 50%;
  animation: dcr-spin 0.8s linear infinite;
}

@keyframes dcr-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 560px) {
  .dcr {
    min-height: 300px;
  }

  .dcr-grid-lines {
    display: none;
  }

  .dcr-head {
    top: 34px;
    justify-content: flex-end;
  }

  .dcr-live {
    display: none;
  }
}
</style>
