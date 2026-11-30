// @vitest-environment jsdom
/**
 * Notes（笔记工作区）真挂载测试（docs/笔记功能方案-2026-11-14.md §6）。
 *
 * 为什么不能只测纯函数：三栏骨架真的渲染、到期红条真的出现、计划时间 chip 的
 * 「逾期红/今日橙/未来灰」真的落 class、新建真的带对 kind —— 是 Vue 运行时行为，
 * 源码锚点证明不了（能真跑就真跑）。
 *
 * 白名单 mock（范式照 Learning.mount.test.ts）：
 *   - ../api/client：按路径分发假数据，POST/PATCH 收调用参数
 *   - vue-router：useRoute 返回空 query，useRouter 收 push/replace
 *   - ../stores/auth：isLoggedIn=true（免登录门禁分支）
 * MarkdownPreview 真挂载（markdown-it 纯本地渲染，不碰网络）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import Notes from './Notes.vue'
import NoteQuickCreate from '../components/notes/NoteQuickCreate.vue'
import { planChipState, planChipLabel, toLocalInputValue, fromLocalInputValue } from '../utils/notePlan'

const QUICK_TEST_TEMPLATES = [
  {
    id: 'template.task',
    name: '任务计划',
    description: '待办、时间、优先级和提醒',
    icon: 'ListChecks',
    tone: 'blue',
    kind: 'task',
    titleField: 'title',
    contentField: 'content',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    fields: [
      { key: 'title', label: '任务', type: 'text', required: true, placeholder: '要完成什么' },
      { key: 'planAt', label: '计划时间', type: 'datetime' },
      { key: 'remind', label: '到点提醒', type: 'checkbox', defaultValue: true },
      { key: 'done', label: '已完成', type: 'checkbox', defaultValue: false },
      { key: 'content', label: '说明', type: 'textarea', rows: 3, width: 'full' },
    ],
  },
  {
    id: 'template.expense',
    name: '记支出',
    description: '快速记录金额、分类和账户',
    icon: 'WalletCards',
    tone: 'rose',
    kind: 'expense',
    titleField: 'merchant',
    contentField: 'note',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    fields: [
      { key: 'amount', label: '金额', type: 'amount', required: true, placeholder: '0.00' },
      { key: 'category', label: '支出分类', type: 'select', required: true, dictionaryId: 'dict.expense_category' },
      { key: 'merchant', label: '商家或用途', type: 'text' },
      { key: 'occurredAt', label: '时间', type: 'datetime', defaultValue: 'now' },
      { key: 'note', label: '备注', type: 'textarea', rows: 3, width: 'full' },
    ],
  },
]

const QUICK_TEST_DICTIONARIES = [
  {
    id: 'dict.expense_category',
    name: '支出分类',
    items: [{ id: 'food', label: '餐饮' }],
  },
]

// ── api mock（vi.hoisted 防 TDZ）───────────────────────────────────────────
const { state, apiGet, apiPost, apiFetch, apiPatch, apiDelete, resetApi } = vi.hoisted(() => {
  const state = {
    postCalls: [] as Array<{ url: string; body: unknown }>,
    fetchCalls: [] as Array<{ url: string; options?: RequestInit }>,
    patchCalls: [] as Array<{ url: string; body: unknown }>,
    deleteCalls: [] as string[],
  }
  const apiGet = vi.fn(async (url: string) => {
    if (url.includes('/notes/categories')) {
      return { data: [
        { id: 'c_en', name: '英语', parentId: null, path: ['英语'], depth: 0, sort: 0, count: 1 },
        { id: '__none__', name: '未分类', parentId: null, path: ['未分类'], depth: 0, sort: 9007199254740991, count: 0 },
      ] }
    }
    if (url.includes('/notes/reminders/due')) {
      return { data: { items: [{ id: 'n_plan_overdue', text: '【英语】复习计划（12-01 09:00）' }] } }
    }
    if (url.includes('/notes/notes')) {
      const now = Date.now()
      return { data: [
        { id: 'n_pin', kind: 'note', categoryId: 'c_en', categoryName: '英语', title: '置顶笔记', content: '**要点**', source: 'manual', pinned: true, starred: false, planAt: null, remindAt: null, remindDone: false, createdAt: now, updatedAt: now },
        { id: 'n_plan_overdue', kind: 'plan', categoryId: null, categoryName: null, title: '复习计划', content: '单词复盘', source: 'manual', pinned: false, starred: true, planAt: now - 3600_000, remindAt: now - 3600_000, remindDone: false, createdAt: now, updatedAt: now },
        { id: 'n_today', kind: 'plan', categoryId: null, categoryName: null, title: '今日计划', content: '', source: 'manual', pinned: false, starred: false, planAt: now + 600_000, remindAt: null, remindDone: false, createdAt: now, updatedAt: now },
        { id: 'n_future', kind: 'plan', categoryId: null, categoryName: null, title: '未来计划', content: '', source: 'manual', pinned: false, starred: false, planAt: now + 7 * 86400_000, remindAt: null, remindDone: false, createdAt: now, updatedAt: now },
      ] }
    }
    return { data: null }
  })
  const apiPost = vi.fn(async (url: string, body?: unknown) => {
    state.postCalls.push({ url, body })
    if (url.includes('/star')) return { data: { starred: true } }
    if (url.includes('/pin')) return { data: { pinned: true } }
    if (url.includes('/reminders/ack')) return { data: { acked: 1 } }
    if (url.includes('/notes/media')) {
      return { data: { url: '/api/generated/audios/test-recording.webm' } }
    }
    if (url.includes('/notes/notes')) {
      return { data: { id: 'n_new', kind: (body as { kind: string }).kind === 'plan' ? 'plan' : 'note', categoryId: null, categoryName: null, title: (body as { title: string }).title, content: '', source: 'manual', pinned: false, starred: false, planAt: null, remindAt: null, remindDone: false, createdAt: Date.now(), updatedAt: Date.now() } }
    }
    if (url.includes('/categories')) return { data: { id: 'c_new', name: (body as { name: string }).name, sort: 0, count: 0 } }
    return { data: null }
  })
  const apiFetch = vi.fn(async (url: string, options?: RequestInit) => {
    state.fetchCalls.push({ url, options })
    if (url === '/notes/media/audio') {
      return { data: { url: `/api/generated/audios/${state.fetchCalls.length}.webm` } }
    }
    if (url === '/notes/transcribe') {
      return { data: { text: '会议实时转写内容', segmentCount: 1, model: 'small', language: 'zh' } }
    }
    return { data: null }
  })
  const apiPatch = vi.fn(async (url: string, body: unknown) => {
    state.patchCalls.push({ url, body })
    return { data: { id: url.split('/').pop(), title: (body as { title: string }).title, content: (body as { content: string }).content, categoryName: (body as { categoryName: string }).categoryName || null, planAt: (body as { planAt: number | null }).planAt, remindAt: null, kind: 'note', categoryId: null, source: 'manual', pinned: false, starred: false, remindDone: false, createdAt: 0, updatedAt: Date.now() } }
  })
  const apiDelete = vi.fn(async (url: string) => {
    state.deleteCalls.push(url)
    return { data: { ok: true } }
  })
  const resetApi = () => {
    state.postCalls = []; state.fetchCalls = []; state.patchCalls = []; state.deleteCalls = []
    apiGet.mockClear(); apiPost.mockClear(); apiFetch.mockClear(); apiPatch.mockClear(); apiDelete.mockClear()
  }
  return { state, apiGet, apiPost, apiFetch, apiPatch, apiDelete, resetApi }
})

vi.mock('../api/client', () => ({
  api: { get: apiGet, post: apiPost, patch: apiPatch, delete: apiDelete },
  apiFetch,
}))

const push = vi.fn(async () => {})
const replace = vi.fn(async () => {})
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} as Record<string, unknown> }),
  useRouter: () => ({ push, replace }),
}))

vi.mock('../stores/auth', () => ({
  useAuthStore: () => ({ isLoggedIn: true }),
}))

const mounted: Array<{ host: HTMLElement; unmount: () => void }> = []
const buttonLabel = (button: Element | null | undefined) => (
  button?.textContent?.replace(/\s+/g, '').trim() || ''
)
async function mountAndTrack(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(Notes as unknown as App)
  app.use(createPinia())
  app.mount(host)
  mounted.push({ host, unmount: () => { try { app.unmount() } catch { /* ignore */ } } })
  await nextTick()
  return host
}

async function mountQuickCreate(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(NoteQuickCreate, {
    visible: true,
    templates: QUICK_TEST_TEMPLATES,
    dictionaries: QUICK_TEST_DICTIONARIES,
    categories: [],
    onClose: vi.fn(),
    onSaved: vi.fn(),
  })
  app.use(createPinia())
  app.mount(host)
  mounted.push({ host, unmount: () => { try { app.unmount() } catch { /* ignore */ } } })
  await vi.waitFor(() => {
    expect(document.querySelector('.nqc-template')).toBeTruthy()
  })
  return host
}

beforeEach(() => {
  resetApi()
  vi.mocked(apiGet).mockClear()
})
afterEach(() => {
  for (const m of mounted) m.unmount()
  mounted.length = 0
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
})

describe('两栏骨架与列表渲染（左=窄导航，右=记录/查看主区）', () => {
  it('两栏容器存在，列表行渲染标题与分类 chip', async () => {
    const el = await mountAndTrack()
    expect(el.querySelector('.np-side')).toBeTruthy()
    expect(el.querySelector('.np-main')).toBeTruthy()
    expect(el.querySelector('.np-col-resizer')).toBeTruthy() // 栏宽可拖拽
    const text = el.textContent || ''
    expect(text).toContain('置顶笔记')
    expect(text).toContain('英语')
    expect(text).toContain('收藏')
    expect(text).toContain('未分类')
  })

  it('★ 沉浸态：点列表行选中后「沉浸」按钮展开整屏层（position fixed），退出还原', async () => {
    const el = await mountAndTrack()
    const row = el.querySelector('.np-row') as HTMLElement
    row.click()
    await nextTick()
    const main = el.querySelector('.np-main') as HTMLElement
    expect(main.classList.contains('immersive')).toBe(false)
    const btn = [...el.querySelectorAll('.np-detail-ops button')].find((b) => buttonLabel(b) === '沉浸') as HTMLElement
    btn.click()
    await nextTick()
    expect(main.classList.contains('immersive')).toBe(true)
    expect(el.querySelector('.notes-page')?.classList.contains('is-immersive')).toBe(true)
    expect(document.documentElement.classList.contains('yz-notes-immersive')).toBe(true)
    const exit = [...el.querySelectorAll('.np-detail-ops button')].find((b) => buttonLabel(b) === '退出沉浸') as HTMLElement
    exit.click()
    await nextTick()
    expect(main.classList.contains('immersive')).toBe(false)
    expect(document.documentElement.classList.contains('yz-notes-immersive')).toBe(false)
  })

  it('★ 文档式工作区：列表与工具栏在纸面外，标题和正文位于同一张笔记纸面', async () => {
    const el = await mountAndTrack()
    expect(el.querySelector('.np-side-head')).toBeTruthy()
    expect(el.querySelector('.np-workspace-title')).toBeTruthy()
    const row = el.querySelector('.np-row') as HTMLElement
    row.click()
    await nextTick()
    const paper = el.querySelector('.np-doc-paper') as HTMLElement
    expect(paper).toBeTruthy()
    expect(paper.querySelector('.np-title-view')).toBeTruthy()
    expect(paper.querySelector('.np-main-body')).toBeTruthy()
  })

  it('★ 计划时间 chip 状态色：逾期红 / 今日橙 / 未来灰（class 真落上）', async () => {
    const el = await mountAndTrack()
    expect(el.querySelector('.np-chip-overdue')).toBeTruthy()
    expect(el.querySelector('.np-chip-today')).toBeTruthy()
    expect(el.querySelector('.np-chip-future')).toBeTruthy()
  })

  it('★ 到期提醒红条出现（Web 端无系统通知的呈现面）', async () => {
    const el = await mountAndTrack()
    expect(el.querySelector('.np-due-bar')).toBeTruthy()
    expect(el.textContent).toContain('1 条到期提醒')
  })

  it('★ 桌面端新建普通笔记直接进入纸面，不再弹模板窗口', async () => {
    const el = await mountAndTrack()
    const create = [...el.querySelectorAll('button')].find((button) => buttonLabel(button) === '记录') as HTMLElement
    create.click()
    await vi.waitFor(() => {
      const call = state.postCalls.find((item) => (
        item.url.includes('/notes/notes') && !item.url.includes('/media')
      ))
      expect(call).toBeTruthy()
      expect((call!.body as { kind?: string }).kind).toBe('note')
    })
    await vi.waitFor(() => {
      expect(el.querySelector('.np-doc-paper')).toBeTruthy()
    })
    expect(document.querySelector('.nqc-mask')).toBeNull()
  })

  it('★ 桌面录音使用工作区内录音条，不阻塞当前笔记', async () => {
    class FakeMediaRecorder {
      static isTypeSupported() { return true }
      static instances: FakeMediaRecorder[] = []
      state = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: BlobEvent) => void) | null = null
      onstop: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public stream: MediaStream, public options?: MediaRecorderOptions) {
        FakeMediaRecorder.instances.push(this)
      }
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) } as BlobEvent)
        this.onstop?.()
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:note-recording'),
      revokeObjectURL: vi.fn(),
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        })),
      },
    })
    const el = await mountAndTrack()
    const record = [...el.querySelectorAll('button')].find((button) => buttonLabel(button) === '录音') as HTMLElement
    record.click()
    await vi.waitFor(() => {
      expect(el.querySelector('.note-recorder')).toBeTruthy()
    })
    expect(el.querySelector('.note-recorder')?.textContent).toContain('录音中')
    expect(document.querySelector('.nqc-mask')).toBeNull()
    expect(state.postCalls.some((call) => call.url === '/notes/notes')).toBe(true)
    // 模拟一个 20 秒切片结束：录音仍在继续，但该片段应已转写并写入笔记。
    FakeMediaRecorder.instances[1]?.stop()
    await vi.waitFor(() => {
      expect(el.querySelector('.note-recorder')?.textContent).toContain('会议实时转写内容')
      expect(state.fetchCalls.some((call) => call.url === '/notes/transcribe')).toBe(true)
      expect(state.patchCalls.some((call) => (
        String((call.body as { content?: string }).content || '').includes('会议实时转写内容')
      ))).toBe(true)
    })
    expect(el.querySelector('.note-recorder')?.textContent).toContain('录音中')

    const stop = [...el.querySelectorAll('.note-recorder button')].find((button) => buttonLabel(button) === '停止') as HTMLElement
    stop.click()
    await vi.waitFor(() => {
      expect(state.fetchCalls.some((call) => call.url === '/notes/transcribe')).toBe(true)
      expect(el.querySelector('.note-recorder')?.textContent).toContain('会议实时转写内容')
    })
    await vi.waitFor(() => {
      expect(el.querySelector('.note-recorder')?.textContent).toContain('保存到笔记')
    })
    const save = [...el.querySelectorAll('.note-recorder button')].find((button) => buttonLabel(button) === '保存到笔记') as HTMLElement
    save.click()
    await vi.waitFor(() => {
      const media = state.fetchCalls.find((call) => call.url === '/notes/media/audio')
      expect(media).toBeTruthy()
      const transcript = state.fetchCalls.find((call) => call.url === '/notes/transcribe')
      expect(transcript).toBeTruthy()
      const saved = state.patchCalls.find((call) => (
        call.url.includes('/notes/notes/')
        && String((call.body as { content?: string }).content || '').includes('{{audio /api/generated/audios/')
      ))
      expect(saved).toBeTruthy()
      expect((saved!.body as { content: string }).content).toContain('会议实时转写内容')
      expect((saved!.body as { content: string }).content).toContain('{{audio /api/generated/audios/')
    })
  })
})

describe('主区形态三态（编辑 / 双栏 / 查看，2026-11-15 用户定调）', () => {
  async function selectFirstRow(el: HTMLElement) {
    const row = el.querySelector('.np-row') as HTMLElement
    row.click()
    await nextTick()
  }

  it('★ 三个切换按钮存在；默认查看态（单栏预览、无 textarea）', async () => {
    const el = await mountAndTrack()
    await selectFirstRow(el)
    const labels = [...el.querySelectorAll('.np-mode-btn')].map((b) => buttonLabel(b))
    expect(labels).toEqual(['编辑', '双栏', '查看'])
    const body = el.querySelector('.np-main-body') as HTMLElement
    expect(body.classList.contains('mode-view')).toBe(true)
    expect(body.querySelector('.np-editor')).toBeNull()
    expect(body.querySelector('.np-editor-preview')).toBeTruthy()
  })

  it('★ 切「编辑」：满宽 textarea（mode-edit）；切「双栏」：分屏（mode-split）', async () => {
    const el = await mountAndTrack()
    await selectFirstRow(el)
    const body = el.querySelector('.np-main-body') as HTMLElement
    const modeBtn = (label: string) => [...el.querySelectorAll('.np-mode-btn')].find((b) => buttonLabel(b) === label) as HTMLElement
    modeBtn('编辑').click()
    await nextTick()
    expect(body.classList.contains('mode-edit')).toBe(true)
    expect(body.querySelector('.np-editor')).toBeTruthy()
    expect(body.querySelector('.np-editor-preview')).toBeNull()
    modeBtn('双栏').click()
    await nextTick()
    expect(body.classList.contains('mode-split')).toBe(true)
    expect(body.querySelector('.np-editor')).toBeTruthy()
    expect(body.querySelector('.np-editor-preview')).toBeTruthy()
  })

  it('★ 双栏分隔把手：双栏态出现（编辑/预览宽度可拖），编辑/查看态无', async () => {
    const el = await mountAndTrack()
    await selectFirstRow(el)
    const body = el.querySelector('.np-main-body') as HTMLElement
    const modeBtn = (label: string) => [...el.querySelectorAll('.np-mode-btn')].find((b) => buttonLabel(b) === label) as HTMLElement
    expect(body.querySelector('.np-split-resizer')).toBeNull()
    modeBtn('双栏').click()
    await nextTick()
    expect(body.querySelector('.np-split-resizer')).toBeTruthy()
    modeBtn('编辑').click()
    await nextTick()
    expect(body.querySelector('.np-split-resizer')).toBeNull()
  })

  it('★ 编辑后切「查看」：自动保存（PATCH 真发出，且带改动后的内容）', async () => {
    const el = await mountAndTrack()
    await selectFirstRow(el)
    const modeBtn = (label: string) => [...el.querySelectorAll('.np-mode-btn')].find((b) => buttonLabel(b) === label) as HTMLElement
    modeBtn('编辑').click()
    await nextTick()
    const editor = el.querySelector('.np-editor') as HTMLTextAreaElement
    editor.value = '改动后的正文内容'
    editor.dispatchEvent(new Event('input'))
    await nextTick()
    state.patchCalls.length = 0
    modeBtn('查看').click()
    // 自动保存是 async（PATCH → 回写 → 切形态），等最终态到位再断言
    await vi.waitFor(() => {
      expect((el.querySelector('.np-main-body') as HTMLElement).classList.contains('mode-view')).toBe(true)
    })
    const call = state.patchCalls.find((c) => c.url.includes('/notes/notes/'))
    expect(call).toBeTruthy()
    expect((call!.body as { content: string }).content).toBe('改动后的正文内容')
  })

  it('★ 编辑态按 Ctrl+S：直接保存当前笔记（桌面键盘工作流）', async () => {
    const el = await mountAndTrack()
    await selectFirstRow(el)
    const edit = [...el.querySelectorAll('.np-mode-btn')].find((button) => buttonLabel(button) === '编辑') as HTMLElement
    edit.click()
    await nextTick()
    const editor = el.querySelector('.np-editor') as HTMLTextAreaElement
    editor.value = '键盘保存内容'
    editor.dispatchEvent(new Event('input'))
    await nextTick()
    state.patchCalls.length = 0

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))

    await vi.waitFor(() => {
      const call = state.patchCalls.find((item) => item.url.includes('/notes/notes/'))
      expect(call).toBeTruthy()
      expect((call!.body as { content: string }).content).toBe('键盘保存内容')
    })
  })
})

describe('交互参数', () => {
  it('★ 移动模板入口：选「任务计划」后创建 kind=plan 的结构化记录', async () => {
    await mountQuickCreate()
    const taskTemplate = [...document.querySelectorAll('.nqc-template')]
      .find((button) => button.textContent?.includes('任务计划')) as HTMLButtonElement
    expect(taskTemplate).toBeTruthy()
    taskTemplate.click()
    await nextTick()
    const title = document.querySelector('.nqc-title-field input') as HTMLInputElement
    title.value = '整理货架'
    title.dispatchEvent(new Event('input'))
    await nextTick()
    const save = document.querySelector('.nqc-primary') as HTMLButtonElement
    save.click()
    await vi.waitFor(() => {
      const call = state.postCalls.find((c) => c.url.includes('/notes/notes') && (c.body as { kind?: string })?.kind === 'plan')
      expect(call).toBeTruthy()
      expect((call!.body as { templateId: string }).templateId).toBe('template.task')
      expect((call!.body as { data: { title: string } }).data.title).toBe('整理货架')
    })
  })

  it('★ 移动模板入口：支出表单金额与分类写入 data，普通账本记录 kind=note', async () => {
    await mountQuickCreate()
    const expenseTemplate = [...document.querySelectorAll('.nqc-template')]
      .find((button) => button.textContent?.includes('记支出')) as HTMLButtonElement
    expenseTemplate.click()
    await nextTick()
    const amount = document.querySelector('.ntf-amount input') as HTMLInputElement
    amount.value = '28.5'
    amount.dispatchEvent(new Event('input'))
    const food = [...document.querySelectorAll('.ntf-option')]
      .find((button) => button.textContent?.trim() === '餐饮') as HTMLButtonElement
    food.click()
    await nextTick()
    const save = document.querySelector('.nqc-primary') as HTMLButtonElement
    save.click()
    await vi.waitFor(() => {
      const call = state.postCalls.find((c) => c.url.includes('/notes/notes') && (c.body as { kind?: string })?.kind === 'note')
      expect(call).toBeTruthy()
      expect((call!.body as { templateId: string }).templateId).toBe('template.expense')
      expect((call!.body as { data: { amount: number; category: string } }).data)
        .toMatchObject({ amount: 28.5, category: 'food' })
    })
  })

  it('到期提醒「知道了」→ ack 带 ids', async () => {
    const el = await mountAndTrack()
    const ackBtn = el.querySelector('.np-due-bar button') as HTMLElement
    ackBtn.click()
    await vi.waitFor(() => {
      const call = state.postCalls.find((c) => c.url.includes('/reminders/ack'))
      expect(call).toBeTruthy()
      expect((call!.body as { ids: string[] }).ids).toContain('n_plan_overdue')
    })
  })
})

describe('计划时间纯函数（chip 判定与本地时间转换）', () => {
  const now = new Date(2026, 10, 14, 12, 0).getTime() // 2026-11-14 12:00 本地

  it('逾期 / 今日 / 未来三态边界（已过时刻一律逾期，含今天早些时候）', () => {
    expect(planChipState(now - 3600_000, now)).toBe('overdue')
    expect(planChipState(new Date(2026, 10, 14, 0, 0).getTime(), now)).toBe('overdue')
    expect(planChipState(new Date(2026, 10, 14, 12, 1).getTime(), now)).toBe('today')
    expect(planChipState(new Date(2026, 10, 14, 23, 59).getTime(), now)).toBe('today')
    expect(planChipState(new Date(2026, 10, 15, 0, 0).getTime(), now)).toBe('future')
    expect(planChipState(null, now)).toBeNull()
    expect(planChipState(0, now)).toBeNull()
  })

  it('datetime-local 双向转换无损（分钟精度）', () => {
    const ms = new Date(2026, 11, 25, 9, 30).getTime()
    expect(fromLocalInputValue(toLocalInputValue(ms))).toBe(ms)
    expect(toLocalInputValue(null)).toBe('')
    expect(fromLocalInputValue('')).toBeNull()
  })

  it('chip 标签 MM-DD HH:mm', () => {
    expect(planChipLabel(new Date(2026, 11, 25, 9, 5).getTime())).toBe('12-25 09:05')
  })
})
