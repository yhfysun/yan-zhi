import * as THREE from 'three'

export interface DanmakuWorldState {
  modeKey: string
  roundStartedAt: number
  rewrite: number
  share: number
  joinedA: number
  joinedB: number
  team: boolean
  resolved: boolean
  urgent: boolean
  bumpSide: '' | 'a' | 'b'
  bumpAt: number
}

type WorldUpdate = (state: DanmakuWorldState, time: number, delta: number) => void

interface ArrowVolley {
  group: THREE.Group
  shafts: THREE.InstancedMesh
  heads: THREE.InstancedMesh
  count: number
  fromA: boolean
}

const COLORS = {
  a: 0xff775b,
  b: 0x5d9dff,
  warm: 0xffc36e,
  teal: 0x68e3cc,
}

const SQUAD_SHEET = new URL('../../../assets/danmaku/squads.png', import.meta.url).href
const GORGE_BACKDROP = new URL('../../../assets/danmaku/gorge-night.webp', import.meta.url).href

export class DanmakuWorldRenderer {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(46, 9 / 16, 0.1, 200)
  private root = new THREE.Group()
  private state: DanmakuWorldState
  private baseCamera = new THREE.Vector3()
  private baseTarget = new THREE.Vector3()
  private modeKey = ''
  private update: WorldUpdate = () => undefined
  private raf = 0
  private active = true
  private resizeObserver: ResizeObserver | null = null
  private resolvedAt = 0
  private reducedMotion = false
  private lastFrameAt = performance.now()
  private elapsed = 0

  constructor(
    private canvas: HTMLCanvasElement,
    initialState: DanmakuWorldState,
  ) {
    this.state = initialState
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.18
    this.scene.add(this.root)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize())
      this.resizeObserver.observe(canvas.parentElement || canvas)
    }
    this.resize()
    this.rebuild(initialState.modeKey)
    this.loop()
  }

  setState(state: DanmakuWorldState): void {
    const previous = this.state
    this.state = state
    if (state.modeKey !== this.modeKey) this.rebuild(state.modeKey)
    if (!previous.resolved && state.resolved) this.resolvedAt = performance.now()
    if (previous.roundStartedAt !== state.roundStartedAt) this.resolvedAt = 0
  }

  setActive(active: boolean): void {
    this.active = active
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.resizeObserver?.disconnect()
    this.disposeRoot()
    this.renderer.dispose()
  }

  private resize(): void {
    const width = Math.max(1, this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || 360)
    const height = Math.max(1, this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || 640)
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop)
    if (!this.active) return
    const now = performance.now()
    const dt = Math.min(0.05, Math.max(0, (now - this.lastFrameAt) / 1000))
    this.lastFrameAt = now
    this.elapsed += dt
    this.update(this.state, this.elapsed, dt)
    this.applyCinematicCamera(this.elapsed)
    this.renderer.render(this.scene, this.camera)
  }

  private rebuild(modeKey: string): void {
    this.modeKey = modeKey
    this.disposeRoot()
    this.root = new THREE.Group()
    this.scene.add(this.root)
    this.scene.fog = new THREE.FogExp2(modeKey === 'chibi' ? 0x0b1720 : 0x060912, modeKey === 'stars' ? 0.012 : 0.022)
    this.scene.background = null

    const world = modeKey === 'stars'
      ? buildStars()
      : modeKey === 'debate'
        ? buildDebate()
        : modeKey === 'surname'
          ? buildSurname()
          : modeKey === 'mbti'
            ? buildMbti()
            : buildBattle()

    this.root.add(world.group)
    this.update = world.update
    this.baseCamera.copy(world.camera)
    this.baseTarget.copy(world.target)
    this.resolvedAt = this.state.resolved ? performance.now() : 0
    this.applyCinematicCamera(0)
  }

  private applyCinematicCamera(time: number): void {
    const now = performance.now()
    const startedAt = this.state.roundStartedAt > 0 ? this.state.roundStartedAt : now
    const introProgress = clamp01((now - startedAt) / 4200)
    const reveal = easeOutCubic(introProgress)
    const intro = introPose(this.modeKey, this.baseCamera, this.baseTarget, this.state.rewrite, this.state.urgent)
    const position = intro.position.clone().lerp(this.baseCamera, reveal)
    const target = intro.target.clone().lerp(this.baseTarget, reveal)
    const drift = this.reducedMotion ? 0 : 1

    position.x += Math.sin(time * 0.18) * 0.16 * drift
    position.y += Math.cos(time * 0.21) * 0.06 * drift
    target.x += Math.sin(time * 0.13) * 0.05 * drift

    const resolveAge = this.resolvedAt > 0 ? now - this.resolvedAt : Infinity
    const resolvePulse = resolveAge < 4200 ? 1 - resolveAge / 4200 : 0
    if (resolvePulse > 0) {
      const winner = this.state.rewrite >= 50 ? 1 : -1
      const battleBias = this.modeKey === 'chibi' ? 1 : 0.32
      target.x += winner * resolvePulse * 0.9 * battleBias
      position.x += winner * resolvePulse * 0.75 * battleBias
      position.lerp(target, resolvePulse * 0.08)
    }

    const bumpAge = now - this.state.bumpAt
    const bump = !this.reducedMotion && this.state.bumpSide && bumpAge >= 0 && bumpAge < 460
      ? 1 - bumpAge / 460
      : 0
    if (bump > 0) {
      position.x += Math.sin(time * 96) * 0.08 * bump
      position.y += Math.cos(time * 111) * 0.055 * bump
      target.x += Math.sin(time * 73) * 0.035 * bump
    }

    this.camera.position.copy(position)
    this.camera.lookAt(target)
    const targetFov = 46 + (1 - reveal) * 11 - resolvePulse * 3 + (this.state.urgent ? Math.sin(time * 3.2) * 0.2 : 0)
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 0.08)
    this.camera.updateProjectionMatrix()
    this.renderer.toneMappingExposure = 1.18 + resolvePulse * 0.12 + bump * 0.04
  }

  private disposeRoot(): void {
    this.scene.remove(this.root)
    disposeObject(this.root)
  }
}

function introPose(
  modeKey: string,
  baseCamera: THREE.Vector3,
  baseTarget: THREE.Vector3,
  rewrite: number,
  urgent: boolean,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const position = baseCamera.clone()
  const target = baseTarget.clone()
  if (modeKey === 'chibi') {
    const tide = (rewrite - 50) / 50
    position.set(4.8 + tide * 1.4, 3.2, 10.5)
    target.set(tide * 0.8, 1.15, -2.6)
  } else if (modeKey === 'stars') {
    position.set(0.8, 2.1, 8.4)
    target.set(0, 1.8, 0)
  } else if (modeKey === 'debate') {
    position.set(-6.8, 2.8, 8.2)
    target.set(0, 1.3, 0)
  } else if (modeKey === 'surname') {
    position.set(0, 3.8, 9.4)
    target.set(0, 2.2, -0.5)
  } else {
    position.set(0, 3.4, 8.8)
    target.set(0, 1.2, 0)
  }
  if (urgent) {
    position.y += 0.18
    target.y += 0.08
  }
  return { position, target }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function easeOutCubic(value: number): number {
  const x = clamp01(value)
  return 1 - Math.pow(1 - x, 3)
}

function commonLights(color = 0xffd09b): THREE.Group {
  const group = new THREE.Group()
  group.add(new THREE.HemisphereLight(0x9dcfff, 0x17100e, 1.5))
  const key = new THREE.DirectionalLight(color, 2.2)
  key.position.set(5, 12, 8)
  group.add(key)
  const rim = new THREE.PointLight(0x5fe2cf, 7, 30, 2)
  rim.position.set(-6, 5, -3)
  group.add(rim)
  return group
}

function buildBattle() {
  const group = new THREE.Group()
  group.add(commonLights())
  const backdrop = makeBattleBackdrop()
  group.add(backdrop)

  const waterGeo = new THREE.PlaneGeometry(16, 30, 36, 36)
  waterGeo.rotateX(-Math.PI / 2)
  const water = new THREE.Mesh(
    waterGeo,
    new THREE.MeshPhysicalMaterial({
      color: 0x0d4d70,
      roughness: 0.34,
      metalness: 0.35,
      clearcoat: 0.5,
      clearcoatRoughness: 0.2,
    }),
  )
  water.position.set(0, -0.15, -1)
  group.add(water)

  const bankMat = new THREE.MeshStandardMaterial({ color: 0x3e3127, roughness: 0.92 })
  for (const sign of [-1, 1]) {
    const bank = new THREE.Mesh(new THREE.BoxGeometry(5, 1.2, 30), bankMat)
    bank.position.set(sign * 8.2, -0.45, -1)
    group.add(bank)
  }

  const fleet: THREE.Group[] = []
  const fires: THREE.Mesh[] = []
  const squads: Array<{ sprite: THREE.Sprite; side: 'a' | 'b'; baseX: number; baseZ: number; frameBase: number }> = []
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xff8b35, transparent: true, opacity: 0.85 })
  for (let i = 0; i < 8; i++) {
    const side = i % 2 === 0 ? -1 : 1
    const boat = makeBoat(i % 2 === 0 ? COLORS.a : COLORS.b)
    boat.position.set(side * (1.3 + (i % 3) * 1.22), 0, 4 - Math.floor(i / 2) * 3.3)
    boat.userData.baseX = boat.position.x
    boat.userData.baseZ = boat.position.z
    boat.userData.side = side < 0 ? 'a' : 'b'
    boat.scale.setScalar(0.78 + (i % 3) * 0.08)
    fleet.push(boat)
    group.add(boat)
    if (i % 3 === 0) {
      const fire = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), fireMat.clone())
      fire.position.copy(boat.position).add(new THREE.Vector3(0.4, 0.75, 0.1))
      fire.userData.boat = boat
      group.add(fire)
      fires.push(fire)
    }
  }

  loadTexture(SQUAD_SHEET, (squadSheet) => {
    if (group.userData.disposed) {
      squadSheet.dispose()
      return
    }
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 4; i++) {
        const sprite = makeSheetSprite(squadSheet, 4, side * 2 + (i % 2), 1.45, 1.45)
        const baseX = (side ? 1 : -1) * (4.9 + (i % 2) * 0.35)
        const baseZ = 3 - i * 2.2
        sprite.position.set(baseX, 0.5, baseZ)
        group.add(sprite)
        squads.push({
          sprite,
          side: side ? 'b' : 'a',
          baseX,
          baseZ,
          frameBase: side * 2,
        })
      }
    }
    squadSheet.dispose()
  })

  const projectilesA = makeProjectileStream(COLORS.a, 'a')
  const projectilesB = makeProjectileStream(COLORS.b, 'b')
  const arrowsA = makeArrowVolley(COLORS.warm, true)
  const arrowsB = makeArrowVolley(0xb9d7ff, false)
  group.add(projectilesA, projectilesB, arrowsA.group, arrowsB.group)
  const impactA = makeImpactFlare(COLORS.a)
  const impactB = makeImpactFlare(COLORS.b)
  impactA.position.set(4.35, 0.95, -0.9)
  impactB.position.set(-4.35, 0.95, -0.9)
  group.add(impactA, impactB)

  const update: WorldUpdate = (state, time) => {
    if (backdrop.userData.textureReady) {
      const material = backdrop.material as THREE.MeshBasicMaterial
      material.opacity = THREE.MathUtils.lerp(material.opacity, 1, 0.045)
    }
    const p = waterGeo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i)
      const z = p.getZ(i)
      p.setY(i, Math.sin(x * 0.7 + time * 1.4) * 0.05 + Math.cos(z * 0.45 + time) * 0.04)
    }
    p.needsUpdate = true
    const fire = state.rewrite / 100
    fleet.forEach((boat, i) => {
      const own = boat.userData.side as 'a' | 'b'
      const attackAge = state.bumpSide === own ? Date.now() - state.bumpAt : 9999
      const attack = attackAge < 650 ? Math.max(0, 1 - attackAge / 650) : 0
      const charge = Math.sin(time * 0.78 + i * 0.92) * (0.08 + fire * 0.1)
      const advance = (own === 'a' ? 1 : -1) * (fire * 0.58 + attack * 1.85 + charge)
      boat.position.x = Number(boat.userData.baseX || 0) + advance
      boat.position.z = Number(boat.userData.baseZ || 0) + Math.sin(time * 0.72 + i) * 0.16
      boat.position.y = Math.sin(time * 1.25 + i) * 0.09 - attack * 0.035
      boat.rotation.z = Math.sin(time * 1.1 + i) * 0.045 + attack * (own === 'a' ? -0.07 : 0.07)
      boat.rotation.x = Math.cos(time * 0.94 + i) * 0.025
      boat.rotation.y = (own === 'a' ? 1 : -1) * (0.035 + attack * 0.1)
      const boost = 1 + attack * 0.12
      boat.scale.setScalar((0.78 + (i % 3) * 0.08) * boost)
      const sail = boat.userData.sail as THREE.Mesh | undefined
      if (sail) sail.rotation.y = Math.sin(time * 2.4 + i) * 0.08 + attack * 0.12
      const flag = boat.userData.flag as THREE.Mesh | undefined
      if (flag) flag.rotation.y = Math.sin(time * 5.2 + i) * 0.24
      const oars = boat.userData.oars as THREE.Group | undefined
      if (oars) oars.rotation.z = Math.sin(time * 3.6 + i) * 0.08
    })
    fires.forEach((mesh, i) => {
      mesh.visible = fire > 0.035
      mesh.scale.setScalar(0.5 + fire * (1.2 + Math.sin(time * 8 + i) * 0.18))
      const boat = mesh.userData.boat as THREE.Group
      mesh.position.set(boat.position.x + 0.4, boat.position.y + 0.65 + Math.sin(time * 6 + i) * 0.08, boat.position.z + 0.1)
      const mat = mesh.material as THREE.MeshBasicMaterial
      mat.opacity = 0.18 + fire * 0.78
    })
    squads.forEach((squad, i) => {
      const attackAge = state.bumpSide === squad.side ? Date.now() - state.bumpAt : 9999
      const attack = attackAge < 650 ? Math.max(0, 1 - attackAge / 650) : 0
      squad.sprite.position.x = squad.baseX + (squad.side === 'a' ? 1 : -1) * attack * 0.26
      squad.sprite.position.y = 0.5 + Math.abs(Math.sin(time * 4.2 + i)) * 0.06
      const material = squad.sprite.material as THREE.SpriteMaterial
      const frame = squad.frameBase + (Math.floor(time * 4 + i) % 2)
      material.map!.offset.x = frame / 4
    })
    const aAttack = 0.3 + fire * 0.88 + (state.bumpSide === 'a' ? 1 : 0)
    const bAttack = 0.22 + (1 - fire) * 0.72 + (state.bumpSide === 'b' ? 1 : 0)
    updateProjectiles(projectilesA, true, aAttack * 0.34, time)
    updateProjectiles(projectilesB, true, bAttack * 0.34, time)
    updateArrowVolley(arrowsA, aAttack, time)
    updateArrowVolley(arrowsB, bAttack, time)
    updateImpact(impactA, state.bumpSide === 'a', state.bumpAt)
    updateImpact(impactB, state.bumpSide === 'b', state.bumpAt)
    const shakeAge = Date.now() - state.bumpAt
    const shake = state.bumpSide && shakeAge < 360 ? Math.max(0, 1 - shakeAge / 360) : 0
    group.position.x = Math.sin(time * 85) * shake * 0.045
    group.position.y = Math.cos(time * 97) * shake * 0.025
  }

  return {
    group,
    update,
    camera: new THREE.Vector3(6.6, 7.4, 22),
    target: new THREE.Vector3(0, 1.1, -1.5),
  }
}

function makeBoat(color: number): THREE.Group {
  const group = new THREE.Group()
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x5f3525, roughness: 0.8 })
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.35, 0.58), hullMat)
  hull.position.y = 0.25
  group.add(hull)
  const lowerHull = new THREE.Mesh(
    new THREE.BoxGeometry(1.45, 0.22, 0.48),
    new THREE.MeshStandardMaterial({ color: 0x321f18, roughness: 0.9 }),
  )
  lowerHull.position.set(0, 0.04, 0)
  group.add(lowerHull)
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.9, 4), hullMat)
  bow.rotation.x = Math.PI / 2
  bow.position.set(0, 0.25, 1.15)
  group.add(bow)
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(1.36, 0.08, 0.58),
    new THREE.MeshStandardMaterial({ color: 0x9a7653, roughness: 0.72 }),
  )
  deck.position.set(-0.08, 0.47, 0)
  group.add(deck)
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(0.54, 0.38, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x6f4a32, roughness: 0.76 }),
  )
  cabin.position.set(-0.48, 0.65, 0)
  group.add(cabin)
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.045, 1.5, 8),
    new THREE.MeshStandardMaterial({ color: 0x4a2f20, roughness: 0.7 }),
  )
  mast.position.set(0, 1.05, -0.05)
  group.add(mast)
  const sailGeo = new THREE.BufferGeometry()
  sailGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0.2, 0,
    0, 1.45, 0,
    0.7, 0.72, 0,
  ], 3))
  const sail = new THREE.Mesh(sailGeo, new THREE.MeshStandardMaterial({
    color: 0xe7d8bd,
    emissive: new THREE.Color(0x3b2717),
    emissiveIntensity: 0.16,
    roughness: 0.9,
    side: THREE.DoubleSide,
  }))
  sail.position.set(0, 0.35, -0.02)
  group.add(sail)
  const side = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.62), new THREE.MeshBasicMaterial({ color }))
  side.position.y = 0.46
  group.add(side)
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.48, 0.25, 3, 1),
    new THREE.MeshStandardMaterial({
      color,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.38,
      roughness: 0.5,
      side: THREE.DoubleSide,
    }),
  )
  flag.position.set(-0.12, 1.72, 0)
  group.add(flag)
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffc56d })
  for (const x of [-0.54, 0.5]) {
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), lanternMat)
    lantern.position.set(x, 0.58, 0.31)
    group.add(lantern)
  }
  const oars = new THREE.Group()
  const oarMat = new THREE.MeshStandardMaterial({ color: 0x4a3021, roughness: 0.8 })
  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.76, 5), oarMat)
      oar.rotation.z = Math.PI / 2
      oar.position.set(0, 0.18, sideSign * (0.38 + i * 0.13))
      oars.add(oar)
    }
  }
  group.add(oars)
  group.userData.sail = sail
  group.userData.flag = flag
  group.userData.oars = oars
  return group
}

function makeBattleBackdrop(): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    fog: false,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(22, 14), material)
  mesh.position.set(0, 6.2, -14)

  new THREE.TextureLoader().load(GORGE_BACKDROP, (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace
    material.map = texture
    material.needsUpdate = true
    mesh.userData.textureReady = true
  })
  return mesh
}

function makeProjectileStream(color: number, side: 'a' | 'b'): THREE.Points {
  const count = 64
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    color,
    size: 0.055,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }))
  points.userData.side = side
  points.userData.count = count
  return points
}

function updateProjectiles(points: THREE.Points, active: boolean, intensity: number, time: number): void {
  const count = Number(points.userData.count) || 0
  points.visible = active && intensity > 0.02
  if (!points.visible) return
  const fromA = points.userData.side === 'a'
  const positions = (points.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute
  for (let i = 0; i < count; i++) {
    const phase = (time * (0.48 + (i % 5) * 0.035) + i * 0.137) % 1
    const x = fromA ? -3.5 + phase * 7 : 3.5 - phase * 7
    const y = 0.75 + Math.sin(phase * Math.PI) * (0.55 + (i % 3) * 0.08)
    const z = -2.5 + ((i * 37) % 110) / 22
    positions.setXYZ(i, x, y, z)
  }
  positions.needsUpdate = true
  ;(points.geometry as THREE.BufferGeometry).setDrawRange(0, Math.max(6, Math.round(count * Math.min(1, 0.2 + intensity))))
}

function makeArrowVolley(color: number, fromA: boolean): ArrowVolley {
  const count = 42
  const shaftGeometry = new THREE.CylinderGeometry(0.013, 0.018, 0.64, 4)
  shaftGeometry.rotateZ(Math.PI / 2)
  const headGeometry = new THREE.ConeGeometry(0.06, 0.16, 5)
  headGeometry.rotateZ(-Math.PI / 2)
  const shaftMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.86,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const headMaterial = new THREE.MeshBasicMaterial({
    color: 0xfff2d1,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const shafts = new THREE.InstancedMesh(shaftGeometry, shaftMaterial, count)
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, count)
  shafts.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  shafts.frustumCulled = false
  heads.frustumCulled = false
  const group = new THREE.Group()
  group.visible = false
  group.add(shafts, heads)
  return { group, shafts, heads, count, fromA }
}

function updateArrowVolley(volley: ArrowVolley, intensity: number, time: number): void {
  const active = intensity > 0.035
  volley.group.visible = active
  if (!active) return
  const visibleCount = Math.max(4, Math.min(volley.count, Math.round(volley.count * Math.min(1, intensity * 0.72))))
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, volley.fromA ? 0 : Math.PI, 0))
  const rigid = new THREE.Object3D()
  const headOffset = new THREE.Vector3(0.38, 0, 0).applyQuaternion(quaternion)
  for (let i = 0; i < volley.count; i++) {
    if (i >= visibleCount) {
      rigid.position.set(0, -20, 0)
      rigid.scale.setScalar(0)
      rigid.updateMatrix()
      volley.shafts.setMatrixAt(i, rigid.matrix)
      volley.heads.setMatrixAt(i, rigid.matrix)
      continue
    }
    const speed = 0.82 + (i % 5) * 0.055
    const phase = (time * speed + i * 0.137) % 1
    const x = volley.fromA ? -5.4 + phase * 8.1 : 5.4 - phase * 8.1
    const y = 0.72 + Math.sin(phase * Math.PI) * (0.62 + (i % 4) * 0.1)
    const z = -2.9 + ((i * 43) % 112) / 21
    const fade = Math.min(1, phase * 8, (1 - phase) * 8)
    rigid.position.set(x, y, z)
    rigid.quaternion.copy(quaternion)
    rigid.scale.set(1 + intensity * 0.15, fade, fade)
    rigid.updateMatrix()
    volley.shafts.setMatrixAt(i, rigid.matrix)
    rigid.position.add(headOffset)
    rigid.updateMatrix()
    volley.heads.setMatrixAt(i, rigid.matrix)
  }
  volley.shafts.instanceMatrix.needsUpdate = true
  volley.heads.instanceMatrix.needsUpdate = true
  ;(volley.shafts.material as THREE.MeshBasicMaterial).opacity = 0.48 + Math.min(0.42, intensity * 0.28)
  ;(volley.heads.material as THREE.MeshBasicMaterial).opacity = 0.72 + Math.min(0.24, intensity * 0.2)
}

function makeImpactFlare(color: number): THREE.Group {
  const group = new THREE.Group()
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xfff0c8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.34, 32),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  )
  group.add(core, ring)
  group.userData.core = core
  group.userData.ring = ring
  group.visible = false
  return group
}

function updateImpact(group: THREE.Group, active: boolean, bumpAt: number): void {
  const age = Date.now() - bumpAt
  const progress = age / 780
  group.visible = active && progress >= 0 && progress <= 1
  if (!group.visible) return
  const core = group.userData.core as THREE.Mesh
  const ring = group.userData.ring as THREE.Mesh
  core.scale.setScalar(0.55 + progress * 2.1)
  core.rotation.z = progress * 1.6
  ring.scale.setScalar(0.75 + progress * 3.8)
  ring.rotation.z = -progress * 2.2
  ;(core.material as THREE.MeshBasicMaterial).opacity = 0.98 * (1 - progress)
  ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.72 * (1 - progress)
}

function buildStars() {
  const group = new THREE.Group()
  group.add(commonLights(0xaabfff))
  group.add(makeStarField(900, 22))

  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.78, 3),
    new THREE.MeshStandardMaterial({
      color: 0xffd27d,
      emissive: 0xff8d30,
      emissiveIntensity: 1.8,
      roughness: 0.35,
    }),
  )
  core.position.set(0, 1.8, 0)
  group.add(core)

  const rings: THREE.Mesh[] = []
  const ringColors = [0x6877ff, 0x8e70ff, 0x5cc9ff]
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.6 + i * 1.25, 0.018, 8, 96),
      new THREE.MeshBasicMaterial({ color: ringColors[i], transparent: true, opacity: 0.52 }),
    )
    ring.rotation.x = Math.PI / 2
    ring.position.y = 1.8
    group.add(ring)
    rings.push(ring)
  }

  const nodes: THREE.Mesh[] = []
  for (let i = 0; i < 9; i++) {
    const node = new THREE.Mesh(
      new THREE.SphereGeometry(0.1 + (i % 3) * 0.03, 12, 8),
      new THREE.MeshBasicMaterial({ color: i % 2 ? 0xcdd7ff : 0xffcc76 }),
    )
    group.add(node)
    nodes.push(node)
  }

  const comet = new THREE.Group()
  const cometCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  )
  comet.add(cometCore)
  for (let i = 1; i <= 4; i++) {
    const tail = new THREE.Mesh(
      new THREE.SphereGeometry(0.16 / i, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xbfd0ff, transparent: true, opacity: 0.55 / i }),
    )
    tail.position.x = -i * 0.22
    comet.add(tail)
  }
  group.add(comet)

  const update: WorldUpdate = (state, time) => {
    rings.forEach((ring, i) => {
      ring.rotation.z = time * (0.08 + i * 0.03)
      ring.rotation.y = time * (0.04 + i * 0.02)
    })
    nodes.forEach((node, i) => {
      const radius = 1.6 + (i % 3) * 1.25
      const speed = 0.22 + (i % 3) * 0.05
      const angle = time * speed + i * 0.8
      node.position.set(Math.cos(angle) * radius, 1.8, Math.sin(angle) * radius)
    })
    const angle = time * 0.24
    comet.position.set(Math.cos(angle) * 6.2, 2.2 + Math.sin(time * 0.8) * 0.45, Math.sin(angle) * 4.2)
    comet.rotation.y = -angle + Math.PI
    const energy = 0.75 + state.share / 100
    core.scale.setScalar(0.92 + Math.sin(time * 1.4) * 0.04 * energy)
    if (state.resolved) core.scale.multiplyScalar(1.16)
  }

  return {
    group,
    update,
    camera: new THREE.Vector3(0, 5.2, 18),
    target: new THREE.Vector3(0, 1.8, 0),
  }
}

function buildDebate() {
  const group = new THREE.Group()
  group.add(commonLights(0xffd7a2))
  const floor = new THREE.Mesh(
    new THREE.CylinderGeometry(4.6, 5.2, 0.45, 64),
    new THREE.MeshStandardMaterial({ color: 0x2c241d, roughness: 0.9 }),
  )
  floor.position.y = -0.35
  group.add(floor)

  const pivot = new THREE.Group()
  pivot.position.y = 1.7
  group.add(pivot)
  const beam = new THREE.Mesh(
    new THREE.BoxGeometry(8.4, 0.22, 1.25),
    new THREE.MeshStandardMaterial({ color: 0xb59b72, roughness: 0.7, metalness: 0.08 }),
  )
  pivot.add(beam)
  const fulcrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.72, 1.8, 3),
    new THREE.MeshStandardMaterial({ color: 0x735b43, roughness: 0.8 }),
  )
  fulcrum.position.y = -0.95
  group.add(fulcrum)

  const bowlA = makeBowl(0xffc857)
  bowlA.position.set(-2.7, 0.55, 0)
  pivot.add(bowlA)
  const bowlB = makeBowl(0x4ec9b0)
  bowlB.position.set(2.7, 0.55, 0)
  pivot.add(bowlB)

  const labelA = makeTextSprite('甜', '#ffd166')
  labelA.position.set(-2.7, 2.1, 0)
  pivot.add(labelA)
  const labelB = makeTextSprite('咸', '#67e0c8')
  labelB.position.set(2.7, 2.1, 0)
  pivot.add(labelB)

  const update: WorldUpdate = (state, time) => {
    const delta = (state.rewrite - 50) / 50
    pivot.rotation.z = THREE.MathUtils.lerp(pivot.rotation.z, delta * 0.15, 0.08)
    bowlA.rotation.y = time * 0.25
    bowlB.rotation.y = -time * 0.25
    labelA.position.y = 2.1 + Math.sin(time * 1.4) * 0.05
    labelB.position.y = 2.1 + Math.cos(time * 1.3) * 0.05
  }

  return {
    group,
    update,
    camera: new THREE.Vector3(0, 6.8, 19),
    target: new THREE.Vector3(0, 1.15, 0),
  }
}

function makeBowl(color: number): THREE.Group {
  const group = new THREE.Group()
  const bowl = new THREE.Mesh(
    new THREE.CylinderGeometry(1.05, 0.68, 0.72, 32, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf3e8d7, roughness: 0.62, side: THREE.DoubleSide }),
  )
  group.add(bowl)
  const soup = new THREE.Mesh(
    new THREE.CylinderGeometry(0.98, 0.98, 0.08, 32),
    new THREE.MeshStandardMaterial({ color, emissive: new THREE.Color(color), emissiveIntensity: 0.16, roughness: 0.45 }),
  )
  soup.position.y = 0.34
  group.add(soup)
  return group
}

function loadTexture(url: string, onLoad: (texture: THREE.Texture) => void): void {
  new THREE.TextureLoader().load(url, (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace
    onLoad(texture)
  })
}

function makeSheetSprite(
  source: THREE.Texture,
  frameCount: number,
  frame: number,
  width: number,
  height: number,
): THREE.Sprite {
  const map = source.clone()
  map.repeat.set(1 / frameCount, 1)
  map.offset.set((frame % frameCount) / frameCount, 0)
  map.needsUpdate = true
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map,
    transparent: true,
    alphaTest: 0.06,
    depthWrite: false,
  }))
  sprite.scale.set(width, height, 1)
  return sprite
}

function buildSurname() {
  const group = new THREE.Group()
  group.add(commonLights(0xffcf8a))
  const names = ['王', '李', '张', '刘', '陈', '杨', '赵', '黄']
  const columns: THREE.Mesh[] = []
  const labels: THREE.Sprite[] = []
  names.forEach((name, i) => {
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.52, 2.4, 8),
      new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? COLORS.a : COLORS.b,
        metalness: 0.22,
        roughness: 0.48,
        emissive: new THREE.Color(i % 2 === 0 ? COLORS.a : COLORS.b),
        emissiveIntensity: 0.12,
      }),
    )
    const col = i % 4
    const row = Math.floor(i / 4)
    column.position.set(-3.45 + col * 2.3, 1.2 + row * 1.5, row ? 1.5 : -1.3)
    group.add(column)
    columns.push(column)
    const label = makeTextSprite(name, i % 2 === 0 ? '#ffd1a1' : '#b7d4ff')
    label.position.set(column.position.x, 3.15 + row * 1.5, column.position.z)
    group.add(label)
    labels.push(label)
  })
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(9.2, 2.2, 0.8),
    new THREE.MeshStandardMaterial({ color: 0x4b382c, roughness: 0.9 }),
  )
    wall.position.set(0, 1.1, -4.2)
  group.add(wall)

  const update: WorldUpdate = (state, time) => {
    columns.forEach((column, i) => {
      const bump = state.bumpSide === (i % 2 === 0 ? 'a' : 'b') && Date.now() - state.bumpAt < 350 ? 0.12 : 0
      column.scale.y = 0.9 + Math.sin(time * 1.2 + i) * 0.04 + bump
      labels[i].position.y = 3.15 + Math.floor(i / 4) * 1.5 + column.scale.y * 0.08
    })
    group.rotation.y = Math.sin(time * 0.2) * 0.04
  }

  return {
    group,
    update,
    camera: new THREE.Vector3(6.8, 8.2, 20),
    target: new THREE.Vector3(0, 2.1, 0),
  }
}

function buildMbti() {
  const group = new THREE.Group()
  group.add(commonLights(0xbfc9ff))
  group.add(makeStarField(260, 15))
  const types = [
    'INFP', 'INFJ', 'INTP', 'INTJ',
    'ISFP', 'ISFJ', 'ISTP', 'ISTJ',
    'ENFP', 'ENFJ', 'ENTP', 'ENTJ',
    'ESFP', 'ESFJ', 'ESTP', 'ESTJ',
  ]
  const tiles: THREE.Mesh[] = []
  const labels: THREE.Sprite[] = []
  types.forEach((type, i) => {
    const col = i % 4
    const row = Math.floor(i / 4)
    const isE = type.startsWith('E')
    const tile = new THREE.Mesh(
      new THREE.BoxGeometry(1.35, 0.45, 1.35),
      new THREE.MeshStandardMaterial({
        color: isE ? 0xd28b77 : 0x806fc2,
        emissive: new THREE.Color(isE ? COLORS.a : 0x8e7cff),
        emissiveIntensity: 0.16,
        metalness: 0.18,
        roughness: 0.45,
      }),
    )
    tile.position.set(-2.8 + col * 1.86, 0.4, -2.8 + row * 1.86)
    group.add(tile)
    tiles.push(tile)
    const label = makeTextSprite(type, isE ? '#ffd2c7' : '#ded7ff', 96)
    label.scale.set(0.98, 0.49, 1)
    label.position.set(tile.position.x, 0.96 + row * 0.04, tile.position.z)
    group.add(label)
    labels.push(label)
  })
  const update: WorldUpdate = (state, time) => {
    tiles.forEach((tile, i) => {
      const base = 0.4
      const wave = Math.sin(time * 1.5 + i * 0.7) * 0.1
      const sideBoost = state.bumpSide === (types[i].startsWith('E') ? 'b' : 'a') && Date.now() - state.bumpAt < 350 ? 0.32 : 0
      tile.scale.y = 1 + wave + sideBoost
      tile.position.y = base + wave * 0.2 + sideBoost * 0.12
      labels[i].position.y = 0.96 + Math.floor(i / 4) * 0.04 + wave * 0.3 + sideBoost * 0.2
    })
    group.rotation.y = Math.sin(time * 0.18) * 0.05
  }
  return {
    group,
    update,
    camera: new THREE.Vector3(3.8, 7.4, 20),
    target: new THREE.Vector3(0, 1.3, 0),
  }
}

function makeStarField(count: number, spread: number): THREE.Points {
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * spread
    positions[i * 3 + 1] = (Math.random() - 0.2) * spread
    positions[i * 3 + 2] = (Math.random() - 0.5) * spread
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xcdd7ff,
    size: 0.045,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  }))
}

function makeTextSprite(text: string, color: string, size = 128): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, size, size)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `700 ${Math.round(size * 0.3)}px "Microsoft YaHei", sans-serif`
    ctx.fillStyle = color
    ctx.shadowColor = 'rgba(0,0,0,.85)'
    ctx.shadowBlur = size * 0.08
    ctx.fillText(text, size / 2, size / 2)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  }))
  sprite.scale.set(1.6, 1.6, 1)
  return sprite
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    object.userData.disposed = true
  })
  const materials = new Set<THREE.Material>()
  root.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
      object.geometry.dispose()
    }
    if (object instanceof THREE.Mesh || object instanceof THREE.Sprite || object instanceof THREE.Points) {
      const material = object.material
      if (Array.isArray(material)) material.forEach((item) => materials.add(item))
      else if (material) materials.add(material)
    }
  })
  materials.forEach((material) => {
    const map = (material as THREE.MeshBasicMaterial).map
    map?.dispose()
    material.dispose()
  })
}
