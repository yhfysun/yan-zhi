// @vitest-environment jsdom
/**
 * 直播页真挂载测试 —— 开播/下播/字幕/弹幕这一圈 UI 契约。
 *
 * 为什么不能只测 store：store 只证明"该不该播"，不证明界面真的换了状态。
 * 这里钉住的是用户能看到的那几件事：
 *   ① 未开播 → 舞台压着遮罩
 *   ② 点「开播」→ 遮罩消失、字幕上屏、状态变 live
 *   ③ 弹幕进队列 → 舞台真的画出弹幕
 *   ④ 点「下播」→ 遮罩回来、字幕清空
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia, type Pinia } from 'pinia'
import Live from './Live.vue'
import { useLiveStore } from '../stores/live'

let app: App | null = null
let host: HTMLElement | null = null
let pinia: Pinia

function mount(): HTMLElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  pinia = createPinia()
  app = createApp(Live)
  app.use(pinia)
  app.mount(host)
  return host
}

function findButton(text: string): HTMLElement {
  const nodes = Array.from(host!.querySelectorAll('button, el-button'))
  const hit = nodes.find((el) => (el.textContent || '').includes(text))
  if (!hit) throw new Error(`找不到按钮：${text}`)
  return hit as HTMLElement
}

function findModeButton(text: string): HTMLElement {
  const hit = Array.from(host!.querySelectorAll('.live-mode'))
    .find((el) => (el.textContent || '').includes(text))
  if (!hit) throw new Error(`找不到直播模式：${text}`)
  return hit as HTMLElement
}

function findSceneButton(text: string): HTMLElement {
  const hit = Array.from(host!.querySelectorAll('.live-scene-btn'))
    .find((el) => (el.textContent || '').includes(text))
  if (!hit) throw new Error(`找不到画面场景：${text}`)
  return hit as HTMLElement
}

async function click(el: HTMLElement) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await nextTick()
}

afterEach(() => {
  app?.unmount()
  host?.remove()
  document.body.innerHTML = ''
  app = null
  host = null
})

describe('Live 页面', () => {
  it('未开播时舞台压着遮罩', () => {
    mount()
    expect(host!.querySelector('.live-offline')).toBeTruthy()
    expect(host!.querySelector('.live-caption')).toBeNull()
  })

  it('点开播后遮罩消失、字幕上屏', async () => {
    mount()
    await click(findButton('开播'))
    const live = useLiveStore(pinia)

    expect(live.status).toBe('live')
    expect(host!.querySelector('.live-offline')).toBeNull()
    expect(host!.querySelector('.live-caption')?.textContent).toContain('大家好')
    expect(host!.querySelector('.live-tag--on')).toBeTruthy()
  })

  it('第一层固定提供人工直播、宠物直播、直播游戏三种模式', () => {
    mount()
    const modeButtons = Array.from(host!.querySelectorAll('.live-mode'))
      .map((el) => el.textContent || '')
    expect(modeButtons).toHaveLength(3)
    expect(modeButtons[0]).toContain('人工直播')
    expect(modeButtons[1]).toContain('宠物直播')
    expect(modeButtons[2]).toContain('直播游戏')
  })

  it('切换直播模式后再选画面场景，出场主播随模式变化', async () => {
    mount()
    expect(host!.querySelector('.live-avatar')).toBeNull()

    await click(findModeButton('人工直播'))
    await click(findSceneButton('虚拟人单口'))
    expect(host!.querySelector('.live-avatar')).toBeTruthy()
    expect(host!.querySelector('.live-slot--pet')).toBeNull()

    await click(findModeButton('宠物直播'))
    await click(findSceneButton('虚拟人 + 宠物'))
    expect(host!.querySelector('.live-avatar')).toBeTruthy()
    expect(host!.querySelector('.live-slot--pet')).toBeTruthy()

    await click(findSceneButton('宠物主播'))
    expect(host!.querySelector('.live-avatar')).toBeNull()
    expect(host!.querySelector('.live-slot--pet')).toBeTruthy()
  })

  it('画面场景都可用并渲染采集层', async () => {
    mount()
    await click(findModeButton('人工直播'))
    expect((findSceneButton('任务实录') as HTMLButtonElement).disabled).toBe(false)

    await click(findModeButton('直播游戏'))
    expect((findSceneButton('游戏解说') as HTMLButtonElement).disabled).toBe(false)

    await click(findSceneButton('游戏解说'))
    expect(host!.querySelector('.live-capture')).toBeTruthy()
    expect(host!.querySelector('.live-slot--pet')).toBeTruthy()

    await click(findModeButton('人工直播'))
    await click(findSceneButton('任务实录'))
    expect(host!.querySelector('.live-capture')).toBeTruthy()
    expect(host!.querySelector('.live-slot--avatar')).toBeTruthy()
    // 直播工作区入口：一键开任务执行窗（不含侧边栏的采集目标）
    expect(findButton('打开任务执行窗')).toBeTruthy()
  })

  it('开播前没有录制/推流按钮，开播后出现', async () => {
    mount()
    expect(() => findButton('录制')).toThrow()
    expect(() => findButton('推流')).toThrow()
    await click(findButton('开播'))
    expect(findButton('录制').textContent).toContain('录制')
    expect(findButton('推流').textContent).toContain('推流')
  })

  it('弹幕进队列后舞台画出弹幕', async () => {
    mount()
    const live = useLiveStore(pinia)
    live.start()
    live.pushDanmaku('主播好')
    await nextTick()

    const dm = host!.querySelectorAll('.live-dm')
    expect(dm.length).toBe(1)
    expect(dm[0].textContent).toContain('主播好')
  })

  it('弹幕源把抖音官方回调列为主入口，并明确快手实时评论接口未开放', () => {
    mount()
    const labels = Array.from(host!.querySelectorAll('el-option'))
      .map((el) => el.getAttribute('label') || '')
    expect(labels).toContain('抖音开放平台（官方回调）')
    expect(labels).toContain('快手开放平台（暂无实时评论接口）')
    expect(labels).toContain('抖音网页兼容抓取')
  })

  it('开播前明确展示接入检查，并默认开启自动评论和自动推流', () => {
    mount()
    expect(host!.textContent).toContain('开播接入检查')
    expect(host!.textContent).toContain('扫码登录只完成账号身份')
    expect(host!.textContent).toContain('自动评论')
    expect(host!.textContent).toContain('自动推流')
    expect(host!.textContent).toContain('配置后一键开播')
  })

  it('弹幕游戏主播操作收口为四个高频动作，其余互动渐进展开', async () => {
    mount()
    await click(findModeButton('直播游戏'))
    await click(findSceneButton('弹幕游戏'))
    expect(host!.textContent).toContain('主播操作')
    expect(findButton('加入左方')).toBeTruthy()
    expect(findButton('加入右方')).toBeTruthy()
    expect(findButton('超级空投 +24')).toBeTruthy()
    expect(findButton('重开一局')).toBeTruthy()
    expect(host!.querySelector('.live-host-more')?.textContent).toContain('更多互动')
  })

  it('下播后遮罩回来、字幕清空', async () => {
    mount()
    await click(findButton('开播'))
    const live = useLiveStore(pinia)
    expect(live.caption).not.toBe('')

    await click(findButton('下播'))
    expect(live.status).toBe('ended')
    expect(live.caption).toBe('')
    expect(host!.querySelector('.live-offline')).toBeTruthy()
    // jsdom 不跑 transition：离场节点会停在 leave 态，真浏览器 200ms 后才移除
    const cap = host!.querySelector('.live-caption') as HTMLElement | null
    expect(cap === null || cap.className.includes('leave')).toBe(true)
  })
})
