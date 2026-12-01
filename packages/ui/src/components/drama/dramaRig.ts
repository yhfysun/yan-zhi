import * as THREE from 'three'

export interface DramaRigPalette {
  hair: number
  outerwear: number
  shirt: number
  trousers: number
  shoes: number
}

function firstMatch(text: string, rules: Array<[RegExp, number]>, fallback: number): number {
  for (const [pattern, color] of rules) {
    if (pattern.test(text)) return color
  }
  return fallback
}

/**
 * 内置 VRM 只是站位替身，但至少应按角色锚点调整发色和服装，
 * 不能让粉发蓝制服的样例模型直接冒充黑发深灰夹克的主角。
 */
export function deriveDramaRigPalette(appearance: string): DramaRigPalette {
  const text = String(appearance || '')
  const hair = firstMatch(text, [
    [/银发|白发|银灰/, 0xb9bec8],
    [/金发|浅金/, 0xbca16b],
    [/棕发|褐发/, 0x4a3429],
    [/红发|赤发/, 0x6e2f2b],
    [/黑发|乌发|短黑发/, 0x17181b],
  ], 0x202329)
  const outerwear = firstMatch(text, [
    [/深灰旧夹克|深灰|炭灰/, 0x35373c],
    [/暗红|绛红/, 0x5a2528],
    [/墨绿/, 0x233a32],
    [/藏青|深蓝/, 0x243247],
    [/棕色|褐色/, 0x4a3629],
    [/白色|白衬衫/, 0xd8dadd],
  ], 0x30343b)
  const shirt = firstMatch(text, [
    [/白衬衫|白色内搭|白衬/, 0xd8dadd],
    [/黑衬衫|黑色内搭/, 0x1d2025],
    [/灰衬衫|灰色内搭/, 0x8f949d],
  ], 0xa9adb4)
  const trousers = firstMatch(text, [
    [/黑色长裤|黑裤/, 0x181a1f],
    [/深灰|灰色长裤|灰裤/, 0x34373d],
    [/蓝色长裤|蓝裤|牛仔/, 0x2b3e58],
  ], 0x23262c)
  const shoes = firstMatch(text, [
    [/棕色皮鞋|棕鞋/, 0x423026],
    [/白鞋|白色球鞋/, 0xc9cbd0],
  ], 0x15171b)

  return { hair, outerwear, shirt, trousers, shoes }
}

function targetColorForMaterial(name: string, palette: DramaRigPalette): number | null {
  const upper = name.toUpperCase()
  if (/HAIR|BROW|EYELASH|EYELINE/.test(upper)) return palette.hair
  if (/ACCESSORY/.test(upper)) return palette.shirt
  if (/TOPS/.test(upper)) return palette.outerwear
  if (/BOTTOMS/.test(upper)) return palette.trousers
  if (/SHOES/.test(upper)) return palette.shoes
  return null
}

function targetColorForBakedSample(meshName: string, materialIndex: number, palette: DramaRigPalette): number | null {
  const upper = meshName.toUpperCase()
  if (upper.includes('HAIR')) return palette.hair
  if (upper.includes('FACE')) {
    return materialIndex === 4 ? palette.hair : null
  }
  if (upper.includes('BODY')) {
    if (materialIndex === 10) return palette.outerwear
    if (materialIndex === 11) return palette.shirt
    if (materialIndex === 12) return palette.trousers
    if (materialIndex === 13) return palette.shoes
  }
  return null
}

export function applyDramaRigPalette(root: THREE.Object3D, palette: DramaRigPalette): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    materials.forEach((material, materialIndex) => {
      const named = material as THREE.Material & { color?: THREE.Color }
      const target = targetColorForMaterial(named.name || '', palette)
        ?? targetColorForBakedSample(mesh.name || '', materialIndex, palette)
      if (target == null || !named.color) return
      named.color.setHex(target)
      named.needsUpdate = true
    })
  })
}
