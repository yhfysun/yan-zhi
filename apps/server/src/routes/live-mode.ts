// 直播模式开关（thin route）。
//
// 为什么由服务端持有状态：工具判定发生在服务端，渲染层只是开关的发起方。
// 进程内状态即可 —— 应用重启后直播模式自动回到关闭，这是安全的默认值。
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { isHostedNetworkProfile } from '../execution-profile.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { isLiveMode, liveAllowRules, setLiveMode } from '../live-mode.js';
import { ingestDanmaku, pullDanmaku } from '../live-danmaku.js';
import { askLiveQuestion } from '../live-ask.js';
import { synthesizeLiveSpeech } from '../live-tts.js';
import { liveSourceState, startReplaySource, stopLiveSource } from '../live-source.js';
import { startWebSource, stopWebSource, webSourceState, type WebSourceKind } from '../live-web-source.js';
import {
  douyinOfficialState,
  isNewDouyinMessage,
  loadDouyinLiveConfig,
  parseDouyinComments,
  queryDouyinCommentTask,
  recordDouyinCallback,
  recordDouyinComment,
  saveDouyinLiveConfig,
  setDouyinRuntimeError,
  startDouyinCommentTask,
  stopDouyinCommentTask,
  verifyDouyinCallback,
} from '../live-douyin-official.js';

const router = Router();

// 官方回调靠签名鉴权，保持公开；其余直播控制面必须登录且只能在完整桌面本机使用。
router.use((req, res, next) => {
  if (req.path === '/webhooks/douyin') { next(); return; }
  authMiddleware(req, res, next);
});
router.use((req, res, next) => {
  if (req.path === '/webhooks/douyin') { next(); return; }
  if (isHostedNetworkProfile(requestExecutionProfile(req))) {
    res.status(403).json({
      ok: false,
      error: '直播模式使用本机采集、浏览器与系统语音，网络版后端不执行；请在完整桌面本机使用。',
      code: 'HOSTED_LIVE_DISABLED',
    });
    return;
  }
  next();
});

const KUAISHOU_LIVE_PUBLIC_STATUS = {
  supported: false,
  reason: '快手开放平台公开文档目前只有直播间挂载与直播助手，没有公开实时评论拉取/推送接口；需开通对应直播开放能力并拿到回调协议后才能接入。',
  docsUrl: 'https://open.kuaishou.com/docs/develop/functionAccessGuide/liveRoomMount/liveRoomMount.html',
};

// GET /api/live —— 当前状态 + 白名单（排障/前端展示用）
router.get('/', (_req: Request, res: Response) => {
  res.json({ ok: true, on: isLiveMode(), ...liveAllowRules() });
});

// POST /api/live —— { on: boolean } 开/关直播模式
router.post('/', (req: Request, res: Response) => {
  const on = Boolean(req.body?.on);
  setLiveMode(on);
  // 下播顺带停源：不让定时器在离线状态空转（网页抓取源连带关直播间标签页）
  if (!on) {
    stopLiveSource();
    void stopWebSource();
    void stopDouyinCommentTask();
  }
  res.json({ ok: true, on: isLiveMode() });
});

// GET /api/live/official —— 官方平台接入状态（不回显任何 secret）
router.get('/official', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    douyin: douyinOfficialState(),
    kuaishou: KUAISHOU_LIVE_PUBLIC_STATUS,
  });
});

// PUT /api/live/official/douyin —— 保存直播玩法凭据；secret 留空表示沿用旧值
router.put('/official/douyin', (req: Request, res: Response) => {
  const saved = saveDouyinLiveConfig({
    appId: req.body?.appId,
    appSecret: req.body?.appSecret,
    roomId: req.body?.roomId,
    pushSecret: req.body?.pushSecret,
  });
  if (!saved.ok) {
    res.status(400).json({ ok: false, error: saved.error });
    return;
  }
  res.json({ ok: true, douyin: douyinOfficialState() });
});

// POST /api/live/official/douyin/start —— 启动 live_comment 官方数据推送任务
router.post('/official/douyin/start', async (_req: Request, res: Response) => {
  if (!isLiveMode()) {
    res.status(409).json({ ok: false, error: '请先开播，再启动评论推送任务' });
    return;
  }
  const r = await startDouyinCommentTask();
  if (!r.ok) {
    res.status(502).json({ ok: false, error: r.error, douyin: douyinOfficialState() });
    return;
  }
  res.json({ ok: true, douyin: r.state });
});

// POST /api/live/official/douyin/stop —— 停止官方数据推送任务
router.post('/official/douyin/stop', async (_req: Request, res: Response) => {
  const r = await stopDouyinCommentTask();
  if (!r.ok) {
    res.status(502).json({ ok: false, error: r.error, douyin: douyinOfficialState() });
    return;
  }
  res.json({ ok: true, douyin: r.state });
});

// GET /api/live/official/douyin/status —— 查询官方任务状态（1 不存在 / 2 未启动 / 3 运行中）
router.get('/official/douyin/status', async (_req: Request, res: Response) => {
  const r = await queryDouyinCommentTask();
  if (!r.ok) {
    res.status(502).json({ ok: false, error: r.error, douyin: douyinOfficialState() });
    return;
  }
  res.json({ ok: true, status: r.status, douyin: r.state });
});

/**
 * POST /api/live/webhooks/douyin —— 抖音官方直播数据回调。
 *
 * 该路由必须验签后再解析业务数据；无论当前是否开播，只要签名正确都回 2xx，
 * 避免平台把“本机暂时未开播”当成推送故障并熔断后续评论。
 */
router.post('/webhooks/douyin', (req: Request, res: Response) => {
  const loaded = loadDouyinLiveConfig();
  if (!loaded.ok) {
    res.status(503).json({ ok: false, error: loaded.error });
    return;
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body ?? '');
  const headers = req.headers as Record<string, unknown>;
  if (!verifyDouyinCallback(headers, rawBody, loaded.config.pushSecret)) {
    setDouyinRuntimeError('抖音回调签名校验失败')
    res.status(401).json({ ok: false, error: 'invalid signature' });
    return;
  }

  const msgType = String(req.headers['x-msg-type'] || '');
  if (msgType !== 'live_comment') {
    res.json({ ok: true, ignored: true, reason: `unsupported msg type: ${msgType || 'empty'}` });
    return;
  }

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    res.status(400).json({ ok: false, error: 'invalid json body' });
    return;
  }

  recordDouyinCallback();
  let accepted = 0
  let ignored = 0
  for (const comment of parseDouyinComments(payload)) {
    if (!isNewDouyinMessage(comment.msgId)) {
      ignored += 1
      continue
    }
    // 入站限流按接收时间计算；payload 里的时间戳只用于原始事件语义，不能拿来绕过限流。
    const r = ingestDanmaku({ text: comment.text, from: comment.from })
    if (r.ok) {
      accepted += 1
      recordDouyinComment(comment.msgId)
    } else {
      ignored += 1
    }
  }
  res.json({ ok: true, accepted, ignored });
});

// GET /api/live/source —— 当前弹幕源状态（网页抓取源优先：它在跑就说明 replay 一定没跑）
router.get('/source', (_req: Request, res: Response) => {
  const web = webSourceState();
  if (web.kind) {
    res.json({ ok: true, kind: web.kind, sent: web.sent, startedAt: web.startedAt, lastError: web.lastError });
    return;
  }
  const official = douyinOfficialState();
  if (official.taskStatus === 'running' || official.taskStatus === 'starting') {
    res.json({
      ok: true,
      kind: 'douyin-official',
      sent: official.callbackCount,
      startedAt: official.taskStartedAt,
      lastError: official.lastError,
    });
    return;
  }
  res.json({ ok: true, ...liveSourceState() });
});

// POST /api/live/source —— 切换弹幕源
// kind: off 关 / replay 脚本演示 / douyin|kuaishou 网页抓取（需浏览器桥，body.url = 直播间链接）
router.post('/source', async (req: Request, res: Response) => {
  const kind = String(req.body?.kind || 'off');
  const url = String(req.body?.url || '');
  if (kind === 'replay') {
    if (!isLiveMode()) {
      res.status(409).json({ ok: false, error: '未开播' });
      return;
    }
    await stopWebSource();
    await stopDouyinCommentTask();
    res.json({ ok: true, ...startReplaySource() });
    return;
  }
  if (kind === 'douyin' || kind === 'kuaishou') {
    const r = await startWebSource(kind as WebSourceKind, url);
    if (!r.ok) {
      res.status(400).json({ ok: false, error: r.error });
      return;
    }
    res.json({ ok: true, ...r.snapshot });
    return;
  }
  await stopWebSource();
  await stopDouyinCommentTask();
  stopLiveSource();
  res.json({ ok: true, ...liveSourceState() });
});

// POST /api/live/danmaku —— 投递一条弹幕（未开播直接拒绝，避免空闲期被灌数据）
// 谁投递都行：平台桥、浏览器抓取脚本、手动测试；客户端不关心来源。
router.post('/danmaku', (req: Request, res: Response) => {
  const r = ingestDanmaku({ text: req.body?.text, from: req.body?.from });
  if (!r.ok) {
    res.status(r.reason === '未开播' ? 409 : 400).json({ ok: false, error: r.reason });
    return;
  }
  res.json({ ok: true, item: r.item });
});

// GET /api/live/danmaku?since=N —— 拉取 seq 之后的新弹幕
router.get('/danmaku', (req: Request, res: Response) => {
  const r = pullDanmaku(Number(req.query.since || 0));
  res.json({ ok: true, ...r });
});

// POST /api/live/ask —— 把观众的提问派成任务（落到调用方指定的会话里）
router.post('/ask', (req: Request, res: Response) => {
  const r = askLiveQuestion({
    text: req.body?.text,
    convId: req.body?.convId,
    // 桌面端默认身份是 guest；路由若在鉴权链之后则用具名用户
    userId: (req as any).user?.userId || 'guest',
  });
  if (!r.ok) {
    res.status(r.error === '未开播' ? 409 : 400).json({ ok: false, error: r.error });
    return;
  }
  res.json({ ok: true, taskId: r.taskId });
});

// GET /api/live/tts/voices —— Edge 在线音色列表（中文优先，10 分钟缓存）。
// 供前端音色下拉；失败不报 5xx —— 前端拿到 ok:false 就地隐藏下拉即可。
let voicesCache: { at: number; voices: Array<{ name: string; display: string; gender: string }> } | null = null
router.get('/tts/voices', async (_req: Request, res: Response) => {
  if (voicesCache && Date.now() - voicesCache.at < 10 * 60_000) {
    res.json({ ok: true, voices: voicesCache.voices });
    return;
  }
  try {
    const { listEdgeVoices } = await import('../mcp/edge-tts.js');
    const all = await listEdgeVoices();
    const voices = all
      .filter((v) => String(v.culture).startsWith('zh'))
      .map((v) => ({ name: v.name, display: v.display || v.name, gender: v.gender }));
    voicesCache = { at: Date.now(), voices };
    res.json({ ok: true, voices });
  } catch (e: any) {
    res.json({ ok: false, error: e?.message || String(e), voices: [] });
  }
});

// POST /api/live/tts —— 播报合成：模型层（与视频配音同链）→ 本地包 → Edge → 系统
router.post('/tts', async (req: Request, res: Response) => {
  const r = await synthesizeLiveSpeech({
    text: req.body?.text,
    packId: req.body?.packId,
    voice: req.body?.voice,
    model: req.body?.model,
    rate: Number(req.body?.rate) || 0,
  });
  if (!r.ok) {
    res.status(400).json({ ok: false, error: r.error });
    return;
  }
  res.json(r);
});

export default router;
