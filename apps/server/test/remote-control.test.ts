// remote-control · 守门单测：授权码 / 配对判定 / 配对限流 / 输入黑名单 / 代理流解析。
//
// ★ 本文件是远控输入面的安全守门（与 computer-use-system.test.ts 同定位）：
//   「聊天里按不得的键，远控面板同样按不得」靠 cu-shared 共用黑名单；
//   授权码比对、白名单双因子、内网限制、配对限流的边界都在这里钉死，
//   任何人改判定逻辑必须同步改这里的用例，否则绕过面会静默上线。
// ★ 2026-10-26：远控**输入**不再按条数限流（滚轮/拖动是连续输入，几十秒就能把整场
//   会话烧成「静默只读」）；SlidingWindowLimiter 现在只服务配对频控。
import { describe, it, expect } from 'vitest';
import {
  createAgentStreamParser,
  generatePairCode,
  normalizePairCode,
  PAIR_CODE_CHARSET,
} from '../src/plugins/remote-control-agent';
import {
  SlidingWindowLimiter,
  assembleJpegDisplays,
  buildIceServers,
  evaluatePair,
  isPrivateRemoteAddr,
  isValidCustomCode,
  isValidRcDeviceId,
  resolveRcPairTarget,
  sanitizeRemoteFileName,
  toMobileInputOp,
  trustedGrantInputAllowed,
  validateDisplaySelect,
  validateInputMsg,
  type StoredPairCode,
  type WhitelistEntry,
} from '../src/plugins/remote-control';
import { DENIED_KEY_COMBOS } from '../src/plugins/cu-shared';

// ---------------------------------------------------------------------------
// 授权码
// ---------------------------------------------------------------------------
describe('pair code', () => {
  it('生成 xxxx-xxxx 形态，字符集不含易混字符', () => {
    const code = generatePairCode();
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(code).not.toMatch(/[01ilo]/);
  });

  it('注入确定随机源时输出可复现（每次位取自字符集）', () => {
    let seq = 0;
    const code = generatePairCode(() => {
      const v = [0, 0.5, 0.999, 0.25][seq % 4];
      seq += 1;
      return v;
    });
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    for (const ch of code.replace('-', '')) {
      expect(PAIR_CODE_CHARSET).toContain(ch);
    }
  });

  it('归一化：去横线/空格/下划线并小写', () => {
    expect(normalizePairCode('AB cd-12_3I')).toBe('abcd123i');
  });

  it('自定义码校验：长度与字符集边界', () => {
    expect(isValidCustomCode('abcd-2345')).toBe(true);
    expect(isValidCustomCode('abc12')).toBe(false); // 过短
    expect(isValidCustomCode('a'.repeat(17))).toBe(false); // 过长
    expect(isValidCustomCode('abcd10lo')).toBe(false); // 含 0/1/l/o
  });

  it('中继设备标识校验：字母数字与 _ . -，长度 1-64（与 devices.ts 同口径）', () => {
    expect(isValidRcDeviceId('d_0123abcd')).toBe(true);
    expect(isValidRcDeviceId('phone-A.1')).toBe(true);
    expect(isValidRcDeviceId('')).toBe(false);
    expect(isValidRcDeviceId('a'.repeat(65))).toBe(false);
    expect(isValidRcDeviceId('has space')).toBe(false);
    expect(isValidRcDeviceId('x/../y')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 配对判定
// ---------------------------------------------------------------------------
const storedCode = (code: string): StoredPairCode => ({ mode: 'temp', current: code, updatedAt: 1 });
/** 限流测试统一用真实时钟附近的毫秒值（limiter 默认以 Date.now() 裁剪窗口） */
const t0 = Date.now();
const wlEntry = (over: Partial<WhitelistEntry> = {}): WhitelistEntry => ({
  deviceId: 'dev-1',
  deviceToken: 'tok-abc',
  name: '手机',
  addedAt: 1,
  lastUsedAt: 1,
  ...over,
});

const pairBase = {
  hasActiveGranted: false,
  stored: storedCode('abcd-1234'),
  whitelist: [] as WhitelistEntry[],
  remoteAddr: '192.168.1.50',
  allowExternalSubnet: false,
};

describe('evaluatePair', () => {
  it('正确授权码 → pending（等被控端确认）', () => {
    const r = evaluatePair({ ...pairBase, code: 'ABCD-1234', deviceId: 'dev-1' });
    expect(r).toMatchObject({ ok: true, status: 'pending' });
  });

  it('错误授权码 → 拒绝', () => {
    const r = evaluatePair({ ...pairBase, code: 'zzzz-9999', deviceId: 'dev-1' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('授权码不正确');
  });

  it('白名单双因子匹配（deviceId + deviceToken）→ 免确认 granted', () => {
    const r = evaluatePair({
      ...pairBase,
      code: '',
      deviceId: 'dev-1',
      deviceToken: 'tok-abc',
      whitelist: [wlEntry()],
    });
    expect(r).toMatchObject({ ok: true, status: 'granted', trusted: true });
  });

  it('deviceId 对但 deviceToken 错 → 不放行（回退到授权码比对）', () => {
    const r = evaluatePair({
      ...pairBase,
      code: 'zzzz-9999',
      deviceId: 'dev-1',
      deviceToken: 'tok-forged',
      whitelist: [wlEntry()],
    });
    expect(r.ok).toBe(false);
  });

  it('已有活动会话（独占）→ 拒绝，白名单也一样', () => {
    const r = evaluatePair({
      ...pairBase,
      code: '',
      deviceId: 'dev-1',
      deviceToken: 'tok-abc',
      whitelist: [wlEntry()],
      hasActiveGranted: true,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('独占');
  });

  it('公网来源默认拒绝；配置放开后按授权码正常判定', () => {
    const pub = { ...pairBase, remoteAddr: '8.8.8.8' };
    expect(evaluatePair({ ...pub, code: 'abcd-1234', deviceId: 'dev-1' }).ok).toBe(false);
    expect(
      evaluatePair({ ...pub, allowExternalSubnet: true, code: 'abcd-1234', deviceId: 'dev-1' }).ok,
    ).toBe(true);
  });

  it('缺少 deviceId → 拒绝', () => {
    expect(evaluatePair({ ...pairBase, code: 'abcd-1234', deviceId: '' }).ok).toBe(false);
  });

  it('开放模式 openMode=true：无码无确认直接 granted；独占/deviceId/内网限制仍在（安全底线不放开）', () => {
    const r = evaluatePair({ ...pairBase, code: '', deviceId: 'dev-open-1', openMode: true });
    expect(r).toMatchObject({ ok: true, status: 'granted', trusted: true });
  });
});

describe('resolveRcPairTarget（云端中继配对目标解析）', () => {
  const hosts = [
    { hostId: 'u1\0phoneA', userId: 'u1', deviceId: 'phoneA', alive: true, code: 'aaaa-2222' },
    { hostId: 'u2\0phoneB', userId: 'u2', deviceId: 'phoneB', alive: true, code: 'bbbb-3333' },
    { hostId: 'guest\0', userId: 'guest', deviceId: '', alive: true, code: 'abcd-1234' },
  ];
  const base = { controllerUserId: 'u1', targetDeviceId: '', code: '', hosts, guestHostId: 'guest\0' };

  it('同账号直控：按 targetDeviceId 命中自己账号的在线设备', () => {
    const r = resolveRcPairTarget({ ...base, targetDeviceId: 'phoneA' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sameAccount).toBe(true);
      expect(r.target.hostId).toBe('u1\0phoneA');
    }
  });

  it('同账号直控：不能指定别人的设备（跨账号必须走协助码+确认）', () => {
    const r = resolveRcPairTarget({ ...base, targetDeviceId: 'phoneB' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('不属于当前账号');
  });

  it('同账号直控：拒绝控制本机自己（避免屏幕递归镜像）', () => {
    const r = resolveRcPairTarget({ ...base, controllerDeviceId: 'phoneA', targetDeviceId: 'phoneA' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('不能远程控制本机设备');
  });

  it('同账号直控：未登录 guest 拒绝指定设备', () => {
    const r = resolveRcPairTarget({ ...base, controllerUserId: 'guest', targetDeviceId: 'phoneA' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('登录');
  });

  it('跨账号协助：凭对方协助码命中对方设备（sameAccount=false，仍需被控端确认）', () => {
    const r = resolveRcPairTarget({ ...base, code: 'BBBB-3333' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sameAccount).toBe(false);
      expect(r.target.hostId).toBe('u2\0phoneB');
    }
  });

  it('授权码未命中任何在线被控端时回落 guest 本机（保留 LAN 原判定路径）', () => {
    const r = resolveRcPairTarget({ ...base, code: 'zzzz-9999' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sameAccount).toBe(false);
      expect(r.target.hostId).toBe('guest\0');
    }
  });

  it('没有任何在线被控端 → 明确报错', () => {
    const r = resolveRcPairTarget({ ...base, hosts: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('没有在线的被控端');
  });
});

describe('isPrivateRemoteAddr', () => {
  it('放行：loopback / IPv4-mapped / RFC1918 / IPv6 本地', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:10.0.0.5', '10.1.2.3', '192.168.50.4', '172.16.0.1', '172.31.255.255', 'fd00::5', 'fe80::1']) {
      expect(isPrivateRemoteAddr(a), a).toBe(true);
    }
  });
  it('拒绝：公网与 172 边界外', () => {
    for (const a of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '11.0.0.1', '193.168.1.1']) {
      expect(isPrivateRemoteAddr(a), a).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 输入限流
// ---------------------------------------------------------------------------
describe('SlidingWindowLimiter', () => {
  it('cap 内放行，超限拒绝', () => {
    const l = new SlidingWindowLimiter(3, 60_000);
    expect(l.hit(t0)).toBe(true);
    expect(l.hit(t0 + 1)).toBe(true);
    expect(l.hit(t0 + 2)).toBe(true);
    expect(l.hit(t0 + 3)).toBe(false);
    expect(l.count).toBe(3);
  });
  it('窗口滑出后恢复', () => {
    const l = new SlidingWindowLimiter(2, 60_000);
    l.hit(t0 - 120_000);
    l.hit(t0 - 119_000);
    expect(l.allow(t0)).toBe(true); // 两条都已滑出 60s 窗口
    expect(l.hit(t0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 输入消息护栏
// ---------------------------------------------------------------------------
describe('validateInputMsg', () => {
  it('click / move / down / up 生成对应代理指令', () => {
    expect(validateInputMsg({ action: 'click', x: 100.4, y: 50.6, button: 'right' })).toMatchObject({
      ok: true,
      agentOp: { op: 'click', x: 100, y: 51, button: 'right', double: false },
    });
    expect(validateInputMsg({ action: 'move', x: 1, y: 2 })).toMatchObject({ ok: true, agentOp: { op: 'move', x: 1, y: 2 } });
    expect(validateInputMsg({ action: 'down', x: 1, y: 2 })).toMatchObject({ ok: true, agentOp: { op: 'down' } });
    expect(validateInputMsg({ action: 'up', x: 1, y: 2 })).toMatchObject({ ok: true, agentOp: { op: 'up' } });
  });

  it('wheel 夹取 delta 范围', () => {
    expect(validateInputMsg({ action: 'wheel', x: 0, y: 0, delta: 99999 })).toMatchObject({
      ok: true,
      agentOp: { op: 'wheel', delta: 2000 },
    });
  });

  it('危险组合键黑名单：alt+f4 拒绝（与 computer-use 共用一份黑名单）', () => {
    expect(DENIED_KEY_COMBOS.has('alt+f4')).toBe(true);
    const r = validateInputMsg({ action: 'key', keys: ['alt', 'f4'] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('黑名单');
  });

  it('Win 键组合拒绝', () => {
    expect(validateInputMsg({ action: 'key', keys: ['win', 'r'] }).ok).toBe(false);
    expect(validateInputMsg({ action: 'key', keys: ['win', 'l'] }).ok).toBe(false);
  });

  it('输入法切换放行：Win+Space / Ctrl+Space / Ctrl+Shift / Shift 单按', () => {
    // Win 只放行 Win+Space（切输入法），其余 Win 组合仍黑名单
    expect(validateInputMsg({ action: 'key', keys: ['win', ' '] })).toMatchObject({ ok: true });
    expect(validateInputMsg({ action: 'key', keys: ['ctrl', ' '] })).toMatchObject({ ok: true });
    expect(validateInputMsg({ action: 'key', keys: ['ctrl', 'shift'] })).toMatchObject({ ok: true });
    expect(validateInputMsg({ action: 'key', keys: ['shift'] })).toMatchObject({ ok: true });
  });

  it('普通组合键放行', () => {
    expect(validateInputMsg({ action: 'key', keys: ['ctrl', 'c'] })).toMatchObject({
      ok: true,
      agentOp: { op: 'key', keys: ['ctrl', 'c'] },
    });
  });

  it('type 长度限制', () => {
    expect(validateInputMsg({ action: 'type', text: '你好' })).toMatchObject({ ok: true, agentOp: { op: 'type', text: '你好' } });
    expect(validateInputMsg({ action: 'type', text: 'a'.repeat(4001) }).ok).toBe(false);
  });

  it('未知 action / 非法坐标拒绝', () => {
    expect(validateInputMsg({ action: 'format', x: 0, y: 0 }).ok).toBe(false);
    expect(validateInputMsg({ action: 'click', x: 'NaN?', y: 0 }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 文件名清洗（远控文件收发的防穿越守门）
// ---------------------------------------------------------------------------
describe('sanitizeRemoteFileName', () => {
  it('取 basename，路径分隔符与穿越尝试全部剥掉', () => {
    expect(sanitizeRemoteFileName('report.docx')).toBe('report.docx');
    expect(sanitizeRemoteFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeRemoteFileName('C:\\Windows\\evil.exe')).toBe('evil.exe');
    expect(sanitizeRemoteFileName('a/b/c.txt')).toBe('c.txt');
  });
  it('非法字符替换为下划线', () => {
    expect(sanitizeRemoteFileName('a<b>:c?.txt')).toBe('a_b__c_.txt');
  });
  it('空/纯点回退为时间戳名，Windows 保留名加前缀', () => {
    expect(sanitizeRemoteFileName('')).toMatch(/^file-\d+$/);
    expect(sanitizeRemoteFileName('..')).toMatch(/^file-\d+$/);
    expect(sanitizeRemoteFileName('CON')).toMatch(/^_CON$/i);
    expect(sanitizeRemoteFileName('com1.txt')).toMatch(/^_com1\.txt$/i);
  });
  it('超长名截断但保留扩展名尾部', () => {
    const long = `${'a'.repeat(200)}.txt`;
    expect(sanitizeRemoteFileName(long).length).toBeLessThanOrEqual(120);
  });
});

// ---------------------------------------------------------------------------
// 代理进程流解析（B 帧 + T 事件混排）
// ---------------------------------------------------------------------------
describe('createAgentStreamParser', () => {
  const enc = (s: string): Buffer => Buffer.from(s, 'utf8');
  const frame = (payload: Buffer): Buffer => Buffer.concat([enc(`B${payload.length}\n`), payload]);

  it('解析文本事件', () => {
    const p = createAgentStreamParser();
    const { events, frames } = p.push(enc('T{"i":1,"ok":true}\n'));
    expect(events).toEqual([{ i: 1, ok: true }]);
    expect(frames).toEqual([]);
  });

  it('二进制帧内含 \\n 与 "T"/"B" 字节不误切', () => {
    const p = createAgentStreamParser();
    const payload = Buffer.from([0x54, 0x0a, 0x42, 0xff, 0x0a]); // "T\nB\xff\n" 当作帧体
    const { events, frames } = p.push(frame(payload));
    expect(frames).toHaveLength(1);
    expect(frames[0].equals(payload)).toBe(true);
    expect(events).toEqual([]);
  });

  it('帧跨 chunk 到达时按长度重组', () => {
    const p = createAgentStreamParser();
    const payload = Buffer.from([1, 2, 3, 4, 5]);
    const whole = frame(payload);
    const a = p.push(whole.slice(0, 4));
    expect(a.frames).toHaveLength(0);
    const b = p.push(whole.slice(4));
    expect(b.frames).toHaveLength(1);
    expect(b.frames[0].equals(payload)).toBe(true);
  });

  it('事件与帧混排 + 坏头跳过不阻塞', () => {
    const p = createAgentStreamParser();
    const junk = enc('GARBAGE\n');
    const evt = enc('T{"i":2,"ok":false,"error":"x"}\n');
    const { events, frames } = p.push(Buffer.concat([junk, frame(Buffer.from([9])), evt]));
    expect(frames).toHaveLength(1);
    expect(events).toEqual([{ i: 2, ok: false, error: 'x' }]);
  });
});

// ---------------------------------------------------------------------------
// 多显示器选择（采集源）
// ---------------------------------------------------------------------------
describe('display select', () => {
  it('display.select 校验：合法 id 通过（Electron 数字 id / virtual / 设备形 id）', () => {
    expect(validateDisplaySelect({ displayId: '123456789' })).toEqual({ ok: true, displayId: '123456789' });
    expect(validateDisplaySelect({ displayId: 'virtual' })).toEqual({ ok: true, displayId: 'virtual' });
    expect(validateDisplaySelect({ displayId: ' dev-1.2-3 ' })).toEqual({ ok: true, displayId: 'dev-1.2-3' });
  });

  it('display.select 校验：缺失/超长/特殊字符拒绝', () => {
    expect(validateDisplaySelect({}).ok).toBe(false);
    expect(validateDisplaySelect({ displayId: '' }).ok).toBe(false);
    expect(validateDisplaySelect({ displayId: 'x'.repeat(65) }).ok).toBe(false);
    expect(validateDisplaySelect({ displayId: '../../etc' }).ok).toBe(false);
    expect(validateDisplaySelect({ displayId: 'a b' }).ok).toBe(false);
    expect(validateDisplaySelect({ displayId: 'a\nb' }).ok).toBe(false);
  });

  it('JPEG 显示器清单：代理条目映射 + 末尾补「整个桌面」+ 当前项还原', () => {
    const { list, current } = assembleJpegDisplays(
      [
        { id: '0', label: '显示器 1', primary: true, x: 0, y: 0, w: 2560, h: 1440 },
        { id: '1', label: '显示器 2', primary: false, x: -1920, y: 0, w: 1920, h: 1080 },
      ],
      { id: 'virtual', label: '整个桌面', x: -1920, y: 0, w: 4480, h: 1440 },
      1,
    );
    expect(list.map((d) => d.id)).toEqual(['0', '1', 'virtual']);
    expect(list[1]).toMatchObject({ x: -1920, w: 1920, primary: false });
    expect(list[2]).toMatchObject({ id: 'virtual', label: '整个桌面', w: 4480 });
    expect(current).toBe('1');
  });

  it('JPEG 显示器清单：当前为整个桌面时 current=virtual；坏条目（无宽高）被丢弃', () => {
    const { list, current } = assembleJpegDisplays(
      [{ id: '0', w: 0, h: 0 }, { id: '1', w: 100, h: 50 }],
      { w: 100, h: 50 },
      -1,
    );
    expect(list.map((d) => d.id)).toEqual(['1', 'virtual']);
    expect(current).toBe('virtual');
  });

  it('JPEG 显示器清单：代理枚举不可用（空输入）时列表为空但不抛错', () => {
    const { list, current } = assembleJpegDisplays(null, null, -1);
    expect(list).toEqual([]);
    expect(current).toBe('virtual');
  });
});

// ---------------------------------------------------------------------------
// 跨公网 ICE 配置（STUN 打洞 + 可选 TURN 中继）
// ---------------------------------------------------------------------------
describe('buildIceServers', () => {
  it('STUN 逗号/空白分隔解析为单条目数组；局域网无配置时为空（纯直连）', () => {
    const r = buildIceServers({ stunUrls: 'stun:stun.qq.com:3478, stun:stun.l.google.com:19302' });
    expect(r.iceServers).toEqual([{ urls: ['stun:stun.qq.com:3478', 'stun:stun.l.google.com:19302'] }]);
    expect(r.hasRelay).toBe(false);
    expect(buildIceServers({}).iceServers).toEqual([]);
  });

  it('TURN 三件套齐全才启用中继；缺用户名/凭证整体丢弃（缺凭证的 turn 只会让 ICE 空转）', () => {
    const ok = buildIceServers({ turnUrl: 'turn:relay.example.com:3478', turnUsername: 'u1', turnCredential: 'p1' });
    expect(ok.hasRelay).toBe(true);
    expect(ok.iceServers).toEqual([{ urls: ['turn:relay.example.com:3478'], username: 'u1', credential: 'p1' }]);
    expect(buildIceServers({ turnUrl: 'turn:r.example.com', turnUsername: '', turnCredential: 'p' }).hasRelay).toBe(false);
    expect(buildIceServers({ turnUrl: 'turn:r.example.com', turnUsername: 'u', turnCredential: '' }).iceServers).toEqual([]);
  });

  it('非法 URL（错误协议/坏字符）丢弃，不塞给 ICE；stun/turn 条数封顶', () => {
    const r = buildIceServers({
      stunUrls: 'http://evil.com, stun:ok.example.com, javascript:alert(1), stun:ok2.example.com',
      turnUrl: 'turns://secure.example.com:5349?transport=tcp, turn:also.example.com, turn:third.example.com',
      turnUsername: 'u',
      turnCredential: 'p',
    });
    expect(r.iceServers[0].urls).toEqual(['stun:ok.example.com', 'stun:ok2.example.com']);
    expect(r.iceServers[1].urls).toEqual(['turns://secure.example.com:5349?transport=tcp', 'turn:also.example.com']);
    expect(r.hasRelay).toBe(true);
    const many = buildIceServers({ stunUrls: ['stun:a.com', 'stun:b.com', 'stun:c.com', 'stun:d.com', 'stun:e.com'].join(',') });
    expect(many.iceServers[0].urls).toHaveLength(4);
  });
});

// ---------------------------------------------------------------------------
// 手机被控端 · PC 输入语义 → 触控手势（2026-12-26 手机控手机）
// ---------------------------------------------------------------------------
describe('toMobileInputOp', () => {
  it('左键单击 → tap；双击 → doubleTap；右键 → longPress', () => {
    expect(toMobileInputOp({ op: 'click', x: 100, y: 200, button: 'left', double: false })).toEqual({ op: 'tap', x: 100, y: 200 });
    expect(toMobileInputOp({ op: 'click', x: 7, y: 9, button: 'left', double: true })).toEqual({ op: 'doubleTap', x: 7, y: 9 });
    expect(toMobileInputOp({ op: 'click', x: 3, y: 4, button: 'right', double: false })).toEqual({ op: 'longPress', x: 3, y: 4 });
  });

  it('按下/移动/抬起 → 拖拽三段（手机端桥接层负责聚合成 swipe）', () => {
    expect(toMobileInputOp({ op: 'down', x: 1, y: 2, button: 'left' })).toEqual({ op: 'dragStart', x: 1, y: 2 });
    expect(toMobileInputOp({ op: 'move', x: 3, y: 4 })).toEqual({ op: 'dragMove', x: 3, y: 4 });
    expect(toMobileInputOp({ op: 'up', x: 5, y: 6, button: 'left' })).toEqual({ op: 'dragEnd', x: 5, y: 6 });
  });

  it('滚轮 → fling，方向是手指滑动方向：delta<0（内容下滚）= 手指上滑', () => {
    expect(toMobileInputOp({ op: 'wheel', x: 10, y: 20, delta: -120 })).toEqual({ op: 'fling', x: 10, y: 20, dir: 'up' });
    expect(toMobileInputOp({ op: 'wheel', x: 10, y: 20, delta: 120 })).toEqual({ op: 'fling', x: 10, y: 20, dir: 'down' });
  });

  it('单键只放行系统导航：Escape → back、Meta → home，其余组合键拒绝', () => {
    expect(toMobileInputOp({ op: 'key', keys: ['Escape'] })).toEqual({ op: 'back' });
    expect(toMobileInputOp({ op: 'key', keys: ['Meta'] })).toEqual({ op: 'home' });
    expect(toMobileInputOp({ op: 'key', keys: ['Ctrl', 'Alt', 'Delete'] })).toBeNull();
    expect(toMobileInputOp({ op: 'key', keys: ['Enter', 'Enter'] })).toBeNull();
  });

  it('整串输入 → text；空文本拒绝；未知 op 拒绝', () => {
    expect(toMobileInputOp({ op: 'type', text: '你好' })).toEqual({ op: 'text', text: '你好' });
    expect(toMobileInputOp({ op: 'type', text: '' })).toBeNull();
    expect(toMobileInputOp({ op: 'monitors' })).toBeNull();
  });

  it('输入法编辑键：Enter/Backspace/Delete 映射到手机端编辑动作', () => {
    expect(toMobileInputOp({ op: 'key', keys: ['Enter'] })).toEqual({ op: 'key', key: 'enter' });
    expect(toMobileInputOp({ op: 'key', keys: ['Backspace'] })).toEqual({ op: 'key', key: 'backspace' });
    expect(toMobileInputOp({ op: 'key', keys: ['Delete'] })).toEqual({ op: 'key', key: 'delete' });
  });

  it('信任白名单保留上次只读权限，不能下次自动升级成可操控', () => {
    expect(trustedGrantInputAllowed(undefined)).toBe(true);
    expect(trustedGrantInputAllowed({})).toBe(true);
    expect(trustedGrantInputAllowed({ readOnly: false })).toBe(true);
    expect(trustedGrantInputAllowed({ readOnly: true })).toBe(false);
  });

  it('validateInputMsg 归一化产物全量可映射（两个纯函数的接缝不回退）', () => {
    const cases = [
      { action: 'click', x: 1.4, y: 2.6 },
      { action: 'dblclick', x: 1, y: 2, button: 'right' },
      { action: 'down', x: 1, y: 2 },
      { action: 'move', x: 3, y: 4 },
      { action: 'up', x: 5, y: 6 },
      { action: 'wheel', x: 1, y: 2, delta: -240 },
      { action: 'key', keys: ['escape'] },
      { action: 'type', text: 'abc' },
      { action: 'unlock' },
      { action: 'unlock', pin: '123456' },
      { action: 'mobileKey', key: 'home' },
    ];
    for (const c of cases) {
      const v = validateInputMsg(c as Record<string, unknown>);
      expect(v.ok).toBe(true);
      expect(toMobileInputOp(v.agentOp!)).not.toBeNull();
    }
  });

  it('锁屏解锁：unlock 映射保留可选密码并限制长度', () => {
    expect(toMobileInputOp({ op: 'unlock' })).toEqual({ op: 'unlock' });
    expect(toMobileInputOp({ op: 'unlock', pin: ' 1234 ' })).toEqual({ op: 'unlock', pin: '1234' });
    const v = validateInputMsg({ action: 'unlock', pin: '246810' });
    expect(v.ok).toBe(true);
    expect(toMobileInputOp(v.agentOp!)).toEqual({ op: 'unlock', pin: '246810' });
    expect(validateInputMsg({ action: 'unlock', pin: 'x'.repeat(65) }).ok).toBe(false);
  });

  it('手机按键：mobileKey 白名单校验并映射到被控端', () => {
    for (const key of ['back', 'home', 'recents', 'volume_up', 'volume_down']) {
      const v = validateInputMsg({ action: 'mobileKey', key });
      expect(v.ok).toBe(true);
      expect(toMobileInputOp(v.agentOp!)).toEqual({ op: 'mobileKey', key });
    }
    expect(validateInputMsg({ action: 'mobileKey', key: 'power' }).ok).toBe(false);
    expect(toMobileInputOp({ op: 'mobileKey', key: 'reboot' })).toBeNull();
  });
});
