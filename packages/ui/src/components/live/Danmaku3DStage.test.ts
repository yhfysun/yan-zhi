// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import Danmaku3DStage from './Danmaku3DStage.vue'

let app: App | null = null

afterEach(() => {
  app?.unmount()
  app = null
  document.body.innerHTML = ''
})

it('无 WebGL 时明确回退，不阻断 2D 游戏', async () => {
  const onFailed = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({
    render: () => h(Danmaku3DStage, {
      state: {
        modeKey: 'chibi',
        roundStartedAt: Date.now(),
        rewrite: 0,
        share: 50,
        joinedA: 0,
        joinedB: 0,
        team: false,
        resolved: false,
        urgent: false,
        bumpSide: '',
        bumpAt: 0,
      },
      onFailed,
    }),
  })
  app.mount(host)
  await nextTick()
  expect(onFailed).toHaveBeenCalledTimes(1)
})
