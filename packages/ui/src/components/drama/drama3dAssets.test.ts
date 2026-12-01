// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { importDrama3dFile, importDramaTextureFile } from './drama3dAssets'

describe('drama 3d asset library', () => {
  it('rejects unsupported model formats before touching the local library', async () => {
    await expect(importDrama3dFile(new File(['mesh'], 'character.obj'))).rejects.toThrow('.vrm')
  })

  it('rejects empty model files', async () => {
    await expect(importDrama3dFile(new File([], 'character.glb'))).rejects.toThrow('为空')
  })

  it('rejects unsupported custom texture formats', async () => {
    await expect(importDramaTextureFile(new File(['texture'], 'texture.svg', { type: 'image/svg+xml' })))
      .rejects.toThrow('PNG')
  })

  it('rejects empty custom texture files', async () => {
    await expect(importDramaTextureFile(new File([], 'wall.png', { type: 'image/png' })))
      .rejects.toThrow('为空')
  })
})
