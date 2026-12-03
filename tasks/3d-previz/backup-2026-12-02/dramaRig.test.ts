import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { applyDramaRigPalette, deriveDramaRigPalette } from './dramaRig'

describe('drama rig palette', () => {
  it('maps Shen Yan anchors away from the pink-haired blue-suit sample', () => {
    const palette = deriveDramaRigPalette('二十八岁男性，短黑发，左眉浅疤，白衬衫，深灰旧夹克，黑色长裤')

    expect(palette.hair).toBe(0x17181b)
    expect(palette.outerwear).toBe(0x35373c)
    expect(palette.shirt).toBe(0xd8dadd)
    expect(palette.trousers).toBe(0x181a1f)
  })

  it('keeps a neutral proxy palette when no appearance is available', () => {
    const palette = deriveDramaRigPalette('')

    expect(palette.hair).toBe(0x202329)
    expect(palette.outerwear).toBe(0x30343b)
    expect(palette.shoes).toBe(0x15171b)
  })

  it('recolors baked VRoid materials even when material names are stripped', () => {
    const palette = deriveDramaRigPalette('短黑发，白衬衫，深灰旧夹克，黑色长裤')
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(),
      Array.from({ length: 14 }, () => new THREE.MeshBasicMaterial()),
    )
    body.name = 'Body.baked'
    const hair = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
    )
    hair.name = 'Hair001.baked'

    applyDramaRigPalette(body, palette)
    applyDramaRigPalette(hair, palette)

    expect((body.material as THREE.MeshBasicMaterial[])[10].color.getHex()).toBe(palette.outerwear)
    expect((body.material as THREE.MeshBasicMaterial[])[11].color.getHex()).toBe(palette.shirt)
    expect((hair.material as THREE.MeshBasicMaterial).color.getHex()).toBe(palette.hair)
  })
})
