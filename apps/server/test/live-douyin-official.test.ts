// @vitest-environment node
// 抖音直播官方回调契约：
//   - 签名算法必须与官方示例逐字节一致；
//   - 外部 payload 必须经过形状校验；
//   - 平台允许重复推送，业务侧必须按 msg_id 去重。
import { afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'
import {
  douyinCallbackSignature,
  extractDouyinRoomId,
  isNewDouyinMessage,
  loadDouyinLiveConfig,
  parseDouyinComments,
  resetDouyinOfficialRuntime,
  saveDouyinLiveConfig,
  startDouyinCommentTask,
  verifyDouyinCallback,
} from '../src/live-douyin-official.js'
import liveModeRoutes from '../src/routes/live-mode.js'
import { resetDanmakuBuffer } from '../src/live-danmaku.js'
import { setLiveMode } from '../src/live-mode.js'

afterEach(() => {
  resetDouyinOfficialRuntime()
  resetDanmakuBuffer()
  setLiveMode(false)
  vi.unstubAllGlobals()
})

describe('抖音直播官方回调验签', () => {
  it('命中官方文档示例签名', () => {
    const headers = {
      'x-nonce-str': '123456',
      'x-timestamp': '456789',
      'x-roomid': '268',
      'x-msg-type': 'live_gift',
    }
    expect(douyinCallbackSignature(headers, 'abc123你好', '123abc'))
      .toBe('PDcKhdlsrKEJif6uMKD2dw==')
  })

  it('签名正确才放行，篡改 body 或签名都拒绝', () => {
    const headers = {
      'x-nonce-str': 'nonce',
      'x-timestamp': '1700000000000',
      'x-roomid': '7214015683695250235',
      'x-msg-type': 'live_comment',
    }
    const body = '[{"msg_id":"1","content":"你好","nickname":"小满"}]'
    const signature = douyinCallbackSignature(headers, body, 'push-secret')
    expect(verifyDouyinCallback({ ...headers, 'x-signature': signature }, body, 'push-secret')).toBe(true)
    expect(verifyDouyinCallback({ ...headers, 'x-signature': signature }, `${body} `, 'push-secret')).toBe(false)
    expect(verifyDouyinCallback({ ...headers, 'x-signature': `${signature}x` }, body, 'push-secret')).toBe(false)
  })
})

describe('抖音评论 payload 与房间号', () => {
  it('只接收形状完整的评论，昵称为空时回落到 openid', () => {
    expect(parseDouyinComments([
      {
        msg_id: 'm1',
        content: '主播好',
        nickname: '小满',
        sec_openid: 'open-1',
        avatar_url: 'https://example.com/a.png',
        timestamp: 1700000000000,
      },
      { msg_id: 'm2', content: '没有昵称', sec_openid: 'open-2' },
      { msg_id: '', content: '缺 id' },
      null,
    ])).toEqual([
      {
        msgId: 'm1',
        from: '小满',
        text: '主播好',
        at: 1700000000000,
        avatarUrl: 'https://example.com/a.png',
        openId: 'open-1',
      },
      expect.objectContaining({ msgId: 'm2', from: 'open-2', text: '没有昵称' }),
    ])
  })

  it('支持直接 roomId 和直播间链接', () => {
    expect(extractDouyinRoomId('7214015683695250235')).toBe('7214015683695250235')
    expect(extractDouyinRoomId('https://live.douyin.com/7214015683695250235?enter_from=web')).toBe('7214015683695250235')
    expect(extractDouyinRoomId('https://live.douyin.com/abc')).toBe('')
  })

  it('同一 msg_id 只处理一次', () => {
    expect(isNewDouyinMessage('m1', 1000)).toBe(true)
    expect(isNewDouyinMessage('m1', 1001)).toBe(false)
    expect(isNewDouyinMessage('m2', 1002)).toBe(true)
  })
})

describe('抖音官方直播凭据', () => {
  it('加密保存且空 secret 编辑时沿用旧值', () => {
    const first = saveDouyinLiveConfig({
      appId: 'tt-live-app',
      appSecret: 'app-secret',
      roomId: '7214015683695250235',
      pushSecret: 'push-secret',
    })
    expect(first.ok).toBe(true)
    const updated = saveDouyinLiveConfig({
      appId: 'tt-live-app',
      roomId: '7214015683695250235',
      appSecret: '',
      pushSecret: '',
    })
    expect(updated.ok).toBe(true)
    const loaded = loadDouyinLiveConfig()
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    expect(loaded.config.appSecret).toBe('app-secret')
    expect(loaded.config.pushSecret).toBe('push-secret')
  })

  it('启动评论任务先换 access_token，再按官方契约提交 live_comment', async () => {
    const saved = saveDouyinLiveConfig({
      appId: 'tt-live-app',
      appSecret: 'app-secret',
      roomId: '7214015683695250235',
      pushSecret: 'push-secret',
    })
    expect(saved.ok).toBe(true)
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.includes('/api/apps/v2/token')) {
        return new Response(JSON.stringify({
          err_no: 0,
          err_tips: 'success',
          data: { access_token: 'access-token-1', expires_in: 7200 },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        err_no: 0,
        err_msg: 'ok',
        data: { task_id: 'task-1' },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const started = await startDouyinCommentTask()
    expect(started.ok).toBe(true)
    expect(started.state?.taskStatus).toBe('running')
    expect(started.state?.taskId).toBe('task-1')
    expect(calls[0].url).toBe('https://developer.toutiao.com/api/apps/v2/token')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      appid: 'tt-live-app',
      secret: 'app-secret',
      grant_type: 'client_credential',
    })
    expect(calls[1].url).toBe('https://webcast.bytedance.com/api/live_data/task/start')
    expect((calls[1].init?.headers as Record<string, string>)['access-token']).toBe('access-token-1')
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      roomid: '7214015683695250235',
      appid: 'tt-live-app',
      msg_type: 'live_comment',
    })
  })
})

describe('抖音直播回调路由', () => {
  async function withCallbackServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
    const app = express()
    app.use('/api/live', express.raw({ type: 'application/json', limit: '1mb' }), liveModeRoutes)
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('测试 HTTP 服务未拿到端口')
      await run(`http://127.0.0.1:${address.port}`)
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
    }
  }

  it('原始 body 验签通过后入库，重复 msg_id 只 ACK 不重复投递', async () => {
    const secret = 'push-secret'
    const saved = saveDouyinLiveConfig({
      appId: 'tt-live-app',
      appSecret: 'app-secret',
      roomId: '7214015683695250235',
      pushSecret: secret,
    })
    expect(saved.ok).toBe(true)
    setLiveMode(true)

    await withCallbackServer(async (baseUrl) => {
      const body = '[ {"msg_id":"m1","content":"主播好","nickname":"小满","timestamp":1700000000000} ]'
      const headers = {
        'content-type': 'application/json',
        'x-nonce-str': 'nonce-1',
        'x-timestamp': '1700000000000',
        'x-roomid': '7214015683695250235',
        'x-msg-type': 'live_comment',
        'x-signature': douyinCallbackSignature({
          'x-nonce-str': 'nonce-1',
          'x-timestamp': '1700000000000',
          'x-roomid': '7214015683695250235',
          'x-msg-type': 'live_comment',
        }, body, secret),
      }
      const first = await fetch(`${baseUrl}/api/live/webhooks/douyin`, { method: 'POST', headers, body })
      expect(first.status).toBe(200)
      expect(await first.json()).toMatchObject({ ok: true, accepted: 1, ignored: 0 })

      const second = await fetch(`${baseUrl}/api/live/webhooks/douyin`, { method: 'POST', headers, body })
      expect(second.status).toBe(200)
      expect(await second.json()).toMatchObject({ ok: true, accepted: 0, ignored: 1 })

      const pull = await fetch(`${baseUrl}/api/live/danmaku?since=0`)
      expect(await pull.json()).toMatchObject({
        ok: true,
        lastSeq: 1,
        items: [expect.objectContaining({ text: '主播好', from: '小满' })],
      })
    })
  })

  it('签名错误直接 401', async () => {
    const saved = saveDouyinLiveConfig({
      appId: 'tt-live-app',
      appSecret: 'app-secret',
      roomId: '7214015683695250235',
      pushSecret: 'push-secret',
    })
    expect(saved.ok).toBe(true)
    setLiveMode(true)
    await withCallbackServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/live/webhooks/douyin`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-nonce-str': 'nonce-1',
          'x-timestamp': '1700000000000',
          'x-roomid': '7214015683695250235',
          'x-msg-type': 'live_comment',
          'x-signature': 'bad',
        },
        body: '[]',
      })
      expect(response.status).toBe(401)
    })
  })
})
