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

    <div v-if="loading" class="dcr-state" role="status">
      <span class="dcr-spinner" aria-hidden="true" />
      <strong>正在装载站位替身</strong>
      <small>{{ modelLabel }}</small>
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

function applyRigPose(vrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm']): void {
  relaxHands(vrm)
  const set = (name: string, x: number, y: number, z: number) => {
    try {
      const node = vrm.humanoid?.getNormalizedBoneNode(name as never)
      node?.rotation.set(x, y, z)
    } catch {
      // 样例模型可能缺某根骨骼，能显示优先。
    }
  }
  set('leftShoulder', 0, 0, 0.05)
  set('rightShoulder', 0, 0, -0.05)
  set('leftUpperArm', 0, -0.04, 1.3)
  set('rightUpperArm', 0, 0.04, -1.3)
  set('leftLowerArm', 0, -0.22, 0.06)
  set('rightLowerArm', 0, 0.22, -0.06)
}

function setCameraMode(mode: CameraMode): void {
  if (!camera || !controls) return
  cameraMode.value = mode
  if (mode === 'bust') {
    camera.fov = 25
    camera.position.set(1.05, 2.14, 2.65)
    controls.target.set(0, 1.78, 0)
  } else {
    camera.fov = 27
    camera.position.set(2.65, 1.55, 5.05)
    controls.target.set(0, 1.05, 0)
  }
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
  camera.updateProjectionMatrix()
}

function render(): void {
  raf = requestAnimationFrame(render)
  if (!renderer || !scene || !camera) return
  if (props.active === false) return
  const dt = Math.min(0.05, clock.getDelta())
  if (modelRoot) {
    modelRoot.position.y = Math.sin(performance.now() * 0.0013) * 0.004
  }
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
  background:
    radial-gradient(circle at 62% 18%, rgb(69 104 142 / 42%), transparent 35%),
    linear-gradient(165deg, #101b28 0%, #0a111b 58%, #060a10 100%);
  isolation: isolate;
}

.dcr::before,
.dcr::after {
  position: absolute;
  z-index: 2;
  width: 22px;
  height: 22px;
  border-color: rgb(126 174 217 / 42%);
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
  background:
    linear-gradient(180deg, rgb(5 9 14 / 28%) 0%, transparent 22%, transparent 70%, rgb(4 7 11 / 66%) 100%),
    radial-gradient(ellipse at center, transparent 48%, rgb(1 4 8 / 44%) 100%);
  pointer-events: none;
}

.dcr-grid-lines {
  position: absolute;
  top: 0;
  right: 24px;
  bottom: 0;
  z-index: 2;
  width: 1px;
  background: linear-gradient(transparent, rgb(116 161 200 / 18%) 18%, rgb(116 161 200 / 8%) 72%, transparent);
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
  color: #aac7df;
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.dcr-live i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #57d68d;
  box-shadow: 0 0 8px #57d68d;
}

.dcr-name {
  max-width: 58%;
  overflow: hidden;
  color: rgb(226 236 247 / 72%);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcr-proxy-stamp {
  position: absolute;
  top: 48%;
  right: 14px;
  z-index: 2;
  color: rgb(176 198 217 / 20%);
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
  color: rgb(197 213 228 / 64%);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dcr-tools {
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid rgb(145 180 211 / 18%);
  border-radius: 5px;
  background: rgb(7 13 21 / 72%);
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
  color: #8fa7bc;
  cursor: pointer;
}

.dcr-tools button:hover,
.dcr-tools button:focus-visible,
.dcr-tools button.active {
  outline: none;
  background: rgb(81 137 182 / 20%);
  color: #e4f1ff;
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
  background: rgb(6 12 19 / 72%);
  color: #c6d8e8;
  text-align: center;
}

.dcr-state strong {
  font-size: 11px;
  font-weight: 600;
}

.dcr-state small {
  max-width: 240px;
  color: #7f98ad;
  font-size: 9px;
  line-height: 1.55;
}

.dcr-state.is-error {
  color: #d9e7f4;
}

.dcr-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid rgb(134 176 211 / 22%);
  border-top-color: #72b5e7;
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
