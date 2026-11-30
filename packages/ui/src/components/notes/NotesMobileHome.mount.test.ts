// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import NotesMobileHome from './NotesMobileHome.vue'

let app: App | null = null

afterEach(() => {
  app?.unmount()
  app = null
  document.body.innerHTML = ''
})

describe('NotesMobileHome', () => {
  it('uses the recording-first mobile note layout from the product reference', async () => {
    const onRecord = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(NotesMobileHome, {
      notes: [],
      categories: [],
      templates: [],
      dictionaries: [],
      loading: false,
      query: '',
      filter: 'all',
      categoryId: '__all__',
      onRecord,
    })
    app.mount(host)
    await nextTick()

    expect(host.querySelector('.nmh-title')?.textContent).toContain('笔记列表')
    expect(host.querySelector('.nmh-summary')).toBeNull()
    expect(host.querySelector('.nmh-quick-rail')).toBeNull()
    const record = host.querySelector('.nmh-record-cta') as HTMLButtonElement
    expect(record).toBeTruthy()
    record.click()
    expect(onRecord).toHaveBeenCalledTimes(1)
  })
})
