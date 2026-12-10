#!/usr/bin/env node
// Game Pilot · S0 环回压测台（不依赖模型 / 不依赖 GPU）
// ------------------------------------------------------------------
// 目的：在没有 Lumine 推理服务的机器上，先量出「本机采集 + 编码 + 输入注入」
//       各自吃掉多少毫秒，从而算出 200ms 端到端预算里还剩多少留给推理。
//
// 为什么先做这个：方案第八节把 P95 ≤ 200ms 定成硬验收线，但仓库里没有任何
//       通用延迟埋点（只有 memory 域的 Prometheus）。不先量本机开销，就无法
//       判断 16GB 显存机器是否还有可能达标，也无法给出「先换哪一段」的结论。
//
// 安全约定：
//   - 默认只做只读采集压测（截屏不改变系统状态）。
//   - 输入注入压测会真的移动鼠标，必须显式加 --inject 才会执行。
//
// 用法：
//   node tools/game-pilot/loopback-bench.mjs                     # 采集压测，目标=前台窗口
//   node tools/game-pilot/loopback-bench.mjs --title 试玩        # 按标题子串选窗口
//   node tools/game-pilot/loopback-bench.mjs --n 200 --quality 80
//   node tools/game-pilot/loopback-bench.mjs --inject            # 追加 30Hz 六切片注入压测
//   node tools/game-pilot/loopback-bench.mjs --json out.json     # 落盘报告
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const flag = (name) => args.includes(`--${name}`);

const N = Number(opt('n', 100));
const W = Number(opt('width', 1280));
const H = Number(opt('height', 720));
const QUALITY = Number(opt('quality', 80));
const SLICES = Number(opt('slices', 6));
const SLICE_MS = Number(opt('slice-ms', 33));
const TITLE = opt('title', '');
const JSON_OUT = opt('json', '');
const INJECT = flag('inject');
const BUDGET_MS = Number(opt('budget', 200));

// ---------------------------------------------------------------------------
// 常驻 C# 工作进程：一次编译、多次指令，避免每条指令起 PowerShell 的 300-800ms。
// C# 面向 PowerShell 5.1 的 C# 5 编译器：不使用字符串插值 / null 条件 / 表达式体成员 / out 变量声明。
// ---------------------------------------------------------------------------
const CS = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public class GpBench
{
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder t, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  public delegate bool EnumProc(IntPtr h, IntPtr data);

  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }

  const uint INPUT_MOUSE = 0;
  const uint MOUSEEVENTF_MOVE = 0x0001;

  static JavaScriptSerializer js = new JavaScriptSerializer();
  static ImageCodecInfo jpegCodec = null;

  static ImageCodecInfo JpegCodec()
  {
    if (jpegCodec != null) return jpegCodec;
    ImageCodecInfo[] all = ImageCodecInfo.GetImageEncoders();
    for (int i = 0; i < all.Length; i++)
    {
      if (all[i].FormatID == ImageFormat.Jpeg.Guid) { jpegCodec = all[i]; break; }
    }
    return jpegCodec;
  }

  public static void Run()
  {
    SetProcessDPIAware();
    Stream si = Console.OpenStandardInput();
    Stream so = Console.OpenStandardOutput();
    StreamReader rd = new StreamReader(si, Encoding.UTF8);
    string line;
    while ((line = rd.ReadLine()) != null)
    {
      if (line.Length == 0) continue;
      Dictionary<string, object> req = null;
      try { req = js.Deserialize<Dictionary<string, object>>(line); }
      catch (Exception e) { Emit(so, "{\\"ok\\":false,\\"error\\":\\"bad-json: " + Esc(e.Message) + "\\"}"); continue; }
      string cmd = req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) : "";
      try
      {
        if (cmd == "windows") Emit(so, Windows());
        else if (cmd == "capture") Emit(so, Capture(req));
        else if (cmd == "slices") Emit(so, Slices(req));
        else if (cmd == "quit") { Emit(so, "{\\"ok\\":true,\\"bye\\":true}"); break; }
        else Emit(so, "{\\"ok\\":false,\\"error\\":\\"unknown-cmd: " + Esc(cmd) + "\\"}");
      }
      catch (Exception e) { Emit(so, "{\\"ok\\":false,\\"error\\":\\"" + Esc(e.Message) + "\\"}"); }
    }
  }

  static void Emit(Stream so, string json)
  {
    byte[] b = Encoding.UTF8.GetBytes(json + "\\n");
    so.Write(b, 0, b.Length);
    so.Flush();
  }

  static string Esc(string s)
  {
    if (s == null) return "";
    return s.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", " ").Replace("\\n", " ");
  }

  static string Windows()
  {
    List<string> items = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr d)
    {
      if (!IsWindowVisible(h)) return true;
      StringBuilder sb = new StringBuilder(256);
      GetWindowText(h, sb, 256);
      string t = sb.ToString();
      if (t.Length == 0) return true;
      RECT r; GetWindowRect(h, out r);
      uint pid; GetWindowThreadProcessId(h, out pid);
      items.Add("{\\"hwnd\\":" + h.ToInt64() + ",\\"pid\\":" + pid + ",\\"title\\":\\"" + Esc(t) + "\\",\\"w\\":" + (r.Right - r.Left) + ",\\"h\\":" + (r.Bottom - r.Top) + "}");
      return true;
    }, IntPtr.Zero);
    IntPtr fg = GetForegroundWindow();
    return "{\\"ok\\":true,\\"foreground\\":" + fg.ToInt64() + ",\\"windows\\":[" + String.Join(",", items.ToArray()) + "]}";
  }

  static IntPtr PickWindow(Dictionary<string, object> req)
  {
    if (req.ContainsKey("hwnd") && req["hwnd"] != null) return new IntPtr(Convert.ToInt64(req["hwnd"]));
    return GetForegroundWindow();
  }

  // 采集压测：窗口矩形裁剪 -> 缩放到目标分辨率 -> JPEG 编码。只读，不改变系统状态。
  // mode 决定实现路径，用于 A/B 对比（生产实现取实测最优的一条）：
  //   legacy   每帧新分配 24bpp 全尺寸位图 + 二次缩放（当前 gp_capture 的做法）
  //   reuse    复用位图缓冲（省掉每帧 ~6MB 分配与 GC），24bpp + 二次缩放
  //   reuse32  同 reuse，但源位图用 32bpp（与屏幕像素格式一致，减少转换）
  //   stretch  复用缓冲 + 单次带缩放变换的 CopyFromScreen（省掉中间全尺寸位图）
  static Bitmap bufSrc = null, bufDst = null;
  static int bufSrcW = 0, bufSrcH = 0, bufDstW = 0, bufDstH = 0;

  static Bitmap EnsureBuf(ref Bitmap buf, int w, int h, PixelFormat fmt, ref int bw, ref int bh)
  {
    if (buf != null && bw == w && bh == h && buf.PixelFormat == fmt) return buf;
    if (buf != null) { buf.Dispose(); buf = null; }
    buf = new Bitmap(w, h, fmt);
    bw = w; bh = h;
    return buf;
  }

  static string Capture(Dictionary<string, object> req)
  {
    int n = req.ContainsKey("n") ? Convert.ToInt32(req["n"]) : 100;
    int tw = req.ContainsKey("width") ? Convert.ToInt32(req["width"]) : 1280;
    int th = req.ContainsKey("height") ? Convert.ToInt32(req["height"]) : 720;
    int q = req.ContainsKey("quality") ? Convert.ToInt32(req["quality"]) : 80;
    string mode = req.ContainsKey("mode") ? Convert.ToString(req["mode"]) : "legacy";

    IntPtr h = PickWindow(req);
    RECT r; GetWindowRect(h, out r);
    int sw = r.Right - r.Left, sh = r.Bottom - r.Top;
    if (sw <= 0 || sh <= 0) return "{\\"ok\\":false,\\"error\\":\\"window-rect-empty\\"}";

    ImageCodecInfo codec = JpegCodec();
    EncoderParameters ep = new EncoderParameters(1);
    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)q);

    List<string> grab = new List<string>();
    List<string> scale = new List<string>();
    List<string> enc = new List<string>();
    List<string> total = new List<string>();
    long bytes = 0;
    bool dump = req.ContainsKey("dump") && Convert.ToBoolean(req["dump"]);
    string lastBase64 = "";

    for (int i = 0; i < n; i++)
    {
      Stopwatch t0 = Stopwatch.StartNew();
      long t1, t2, t3;

      if (mode == "stretch")
      {
        Bitmap dst = EnsureBuf(ref bufDst, tw, th, PixelFormat.Format24bppRgb, ref bufDstW, ref bufDstH);
        using (Graphics g = Graphics.FromImage(dst))
        {
          g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
          g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
          g.ScaleTransform((float)tw / sw, (float)th / sh);
          g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(sw, sh), CopyPixelOperation.SourceCopy);
        }
        t1 = t0.ElapsedTicks;
        t2 = t1; // 没有独立的缩放阶段
        using (MemoryStream ms = new MemoryStream())
        {
          dst.Save(ms, codec, ep);
          bytes = ms.Length;
          if (dump) lastBase64 = Convert.ToBase64String(ms.ToArray());
          t3 = t0.ElapsedTicks;
        }
      }
      else if (mode == "reuse" || mode == "reuse32")
      {
        PixelFormat fmt = mode == "reuse32" ? PixelFormat.Format32bppArgb : PixelFormat.Format24bppRgb;
        Bitmap src = EnsureBuf(ref bufSrc, sw, sh, fmt, ref bufSrcW, ref bufSrcH);
        Bitmap dst = EnsureBuf(ref bufDst, tw, th, PixelFormat.Format24bppRgb, ref bufDstW, ref bufDstH);
        using (Graphics g = Graphics.FromImage(src))
        {
          g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(sw, sh), CopyPixelOperation.SourceCopy);
        }
        t1 = t0.ElapsedTicks;
        using (Graphics g2 = Graphics.FromImage(dst))
        {
          g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
          g2.DrawImage(src, new Rectangle(0, 0, tw, th));
        }
        t2 = t0.ElapsedTicks;
        using (MemoryStream ms = new MemoryStream())
        {
          dst.Save(ms, codec, ep);
          bytes = ms.Length;
          if (dump) lastBase64 = Convert.ToBase64String(ms.ToArray());
          t3 = t0.ElapsedTicks;
        }
      }
      else
      {
        using (Bitmap src = new Bitmap(sw, sh, PixelFormat.Format24bppRgb))
        {
          using (Graphics g = Graphics.FromImage(src))
          {
            g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(sw, sh), CopyPixelOperation.SourceCopy);
          }
          t1 = t0.ElapsedTicks;
          using (Bitmap dst = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
          {
            using (Graphics g2 = Graphics.FromImage(dst))
            {
              g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
              g2.DrawImage(src, new Rectangle(0, 0, tw, th));
            }
            t2 = t0.ElapsedTicks;
            using (MemoryStream ms = new MemoryStream())
            {
              dst.Save(ms, codec, ep);
              bytes = ms.Length;
          if (dump) lastBase64 = Convert.ToBase64String(ms.ToArray());
              t3 = t0.ElapsedTicks;
            }
          }
        }
      }

      grab.Add(TickMs(t1));
      scale.Add(TickMs(t2 - t1));
      enc.Add(TickMs(t3 - t2));
      total.Add(TickMs(t3));
    }

    return "{\\"ok\\":true,\\"mode\\":\\"" + mode + "\\",\\"hwnd\\":" + h.ToInt64() + ",\\"srcW\\":" + sw + ",\\"srcH\\":" + sh +
      ",\\"dstW\\":" + tw + ",\\"dstH\\":" + th +       ",\\"quality\\":" + q + ",\\"jpegBytes\\":" + bytes + ",\\"jpegBase64\\":\\"" + lastBase64 + "\\"" +
      ",\\"grabMs\\":[" + String.Join(",", grab.ToArray()) + "]" +
      ",\\"scaleMs\\":[" + String.Join(",", scale.ToArray()) + "]" +
      ",\\"encodeMs\\":[" + String.Join(",", enc.ToArray()) + "]" +
      ",\\"totalMs\\":[" + String.Join(",", total.ToArray()) + "]}";
  }

  static string TickMs(long ticks)
  {
    double ms = ticks * 1000.0 / Stopwatch.Frequency;
    return ms.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
  }

  // 输入压测：每次发 slices 个 sliceMs 的相对鼠标移动，量实际切片间隔与总耗时。
  // 会真的移动鼠标，只在显式 --inject 时调用。
  static string Slices(Dictionary<string, object> req)
  {
    int n = req.ContainsKey("n") ? Convert.ToInt32(req["n"]) : 20;
    int slices = req.ContainsKey("slices") ? Convert.ToInt32(req["slices"]) : 6;
    int sliceMs = req.ContainsKey("sliceMs") ? Convert.ToInt32(req["sliceMs"]) : 33;
    int dx = req.ContainsKey("dx") ? Convert.ToInt32(req["dx"]) : 2;
    int dy = req.ContainsKey("dy") ? Convert.ToInt32(req["dy"]) : 0;

    INPUT[] one = new INPUT[1];
    one[0].type = INPUT_MOUSE;
    one[0].u.mi.dx = dx;
    one[0].u.mi.dy = dy;
    one[0].u.mi.dwFlags = MOUSEEVENTF_MOVE;

    List<string> stepMs = new List<string>();
    List<string> totalMs = new List<string>();
    int sent = 0;

    for (int i = 0; i < n; i++)
    {
      Stopwatch t0 = Stopwatch.StartNew();
      long prev = 0;
      for (int s = 0; s < slices; s++)
      {
        long target = (long)(s + 1) * sliceMs;
        long now = t0.ElapsedMilliseconds;
        if (target > now) Thread.Sleep((int)(target - now));
        uint rc = SendInput(1, one, Marshal.SizeOf(typeof(INPUT)));
        if (rc == 1) sent++;
        long cur = t0.ElapsedMilliseconds;
        stepMs.Add((cur - prev).ToString(System.Globalization.CultureInfo.InvariantCulture));
        prev = cur;
      }
      totalMs.Add(t0.ElapsedMilliseconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
    }

    POINT p; GetCursorPos(out p);
    return "{\\"ok\\":true,\\"slices\\":" + slices + ",\\"sliceMs\\":" + sliceMs + ",\\"sent\\":" + sent +
      ",\\"cursorX\\":" + p.X + ",\\"cursorY\\":" + p.Y +
      ",\\"stepMs\\":[" + String.Join(",", stepMs.ToArray()) + "]" +
      ",\\"totalMs\\":[" + String.Join(",", totalMs.ToArray()) + "]}";
  }
}
`;

const RUNNER = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CS}
'@ -ReferencedAssemblies System.Drawing, System.Web.Extensions
[GpBench]::Run()
`;

function stats(arr) {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const pick = (p) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
  const sum = a.reduce((s, x) => s + x, 0);
  return {
    n: a.length,
    min: +a[0].toFixed(2),
    p50: +pick(0.5).toFixed(2),
    p95: +pick(0.95).toFixed(2),
    p99: +pick(0.99).toFixed(2),
    max: +a[a.length - 1].toFixed(2),
    mean: +(sum / a.length).toFixed(2),
  };
}

const tmpDir = path.join(os.tmpdir(), 'yz-game-pilot-bench');
fs.mkdirSync(tmpDir, { recursive: true });
const ps1 = path.join(tmpDir, `bench-${process.pid}.ps1`);
fs.writeFileSync(ps1, RUNNER, 'utf8');

const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1], {
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += d.toString(); });

const pending = new Map();
let buf = '';
child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    const waiter = pending.get('next');
    if (waiter) { pending.delete('next'); waiter(msg); }
  }
});
let exited = false;
child.on('exit', (code) => {
  exited = true;
  const waiter = pending.get('next');
  if (waiter) { pending.delete('next'); waiter({ ok: false, error: `worker-exit(${code}) ${stderr.slice(-400)}` }); }
});

function call(payload, timeoutMs = 120000) {
  if (exited) return Promise.resolve({ ok: false, error: 'worker-exited' });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete('next'); resolve({ ok: false, error: 'timeout' }); }, timeoutMs);
    pending.set('next', (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  });
}

function fmt(s) {
  if (!s) return 'n/a';
  return `p50=${s.p50}ms p95=${s.p95}ms p99=${s.p99}ms max=${s.max}ms (n=${s.n})`;
}

const report = { startedAt: new Date().toISOString(), platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model, cpus: os.cpus().length };

try {
  const win = await call({ cmd: 'windows' });
  if (!win.ok) throw new Error(`窗口枚举失败: ${win.error}`);
  report.windows = win.windows.length;
  report.foreground = win.foreground;

  let target = win.windows.find((w) => w.hwnd === win.foreground);
  if (TITLE) {
    const hit = win.windows.filter((w) => w.title.includes(TITLE));
    if (!hit.length) throw new Error(`没有标题包含「${TITLE}」的可见窗口`);
    target = hit[0];
  }
  if (!target) throw new Error('没有可用的目标窗口（前台窗口不可见或无标题）');
  report.target = target;
  console.log(`目标窗口: "${target.title}" ${target.w}x${target.h} hwnd=${target.hwnd}`);

  const modes = String(opt('modes', 'legacy')).split(',').map((s) => s.trim()).filter(Boolean);
  const dumpDir = opt('dump', '');
  const results = [];
  for (const mode of modes) {
    const cap = await call(
      { cmd: 'capture', hwnd: target.hwnd, n: N, width: W, height: H, quality: QUALITY, mode, dump: !!dumpDir },
      300000,
    );
    if (!cap.ok) throw new Error(`采集压测失败(${mode}): ${cap.error}`);
    if (dumpDir && cap.jpegBase64) {
      const dir = path.resolve(dumpDir);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `frame-${mode}.jpg`);
      fs.writeFileSync(file, Buffer.from(String(cap.jpegBase64), 'base64'));
      console.log(`  已落盘 ${file}`);
    }
    results.push({
      mode,
      grab: stats(cap.grabMs.map(Number)),
      scale: stats(cap.scaleMs.map(Number)),
      encode: stats(cap.encodeMs.map(Number)),
      total: stats(cap.totalMs.map(Number)),
      jpegBytes: cap.jpegBytes,
      srcSize: `${cap.srcW}x${cap.srcH}`,
      dstSize: `${cap.dstW}x${cap.dstH}`,
      quality: cap.quality,
    });
  }
  const capture = results[0];
  report.capture = capture;
  report.captureModes = results;
  console.log(`\n[采集 5Hz 环回] 源 ${capture.srcSize} -> 目标 ${capture.dstSize}`);
  for (const r of results) {
    console.log(`  ── ${r.mode}（JPEG ${r.jpegBytes} bytes）`);
    console.log('     抓屏   ', fmt(r.grab));
    console.log('     缩放   ', fmt(r.scale));
    console.log('     JPEG编码', fmt(r.encode));
    console.log('     合计   ', fmt(r.total));
  }
  if (results.length > 1) {
    const best = [...results].sort((a, b) => a.total.p95 - b.total.p95)[0];
    console.log(`  最优实现: ${best.mode}（P95 ${best.total.p95}ms，比 ${results[0].mode} 的 ${results[0].total.p95}ms ` +
      `快 ${(results[0].total.p95 - best.total.p95).toFixed(2)}ms）`);
  }

  let input = null;
  if (INJECT) {
    const inj = await call({ cmd: 'slices', n: 20, slices: SLICES, sliceMs: SLICE_MS, dx: 1, dy: 0 }, 120000);
    if (!inj.ok) throw new Error(`输入压测失败: ${inj.error}`);
    input = {
      step: stats(inj.stepMs.map(Number)),
      total: stats(inj.totalMs.map(Number)),
      sent: inj.sent,
      expectedTotalMs: SLICES * SLICE_MS,
      cursorAfter: { x: inj.cursorX, y: inj.cursorY },
    };
    report.input = input;
    console.log(`\n[输入 30Hz ${SLICES}x${SLICE_MS}ms 切片] 已发送 ${input.sent} 次`);
    console.log('  切片间隔', fmt(input.step));
    console.log('  单步总耗', fmt(input.total), `期望≈${SLICES * SLICE_MS}ms`);
  } else {
    console.log('\n[输入压测] 已跳过（加 --inject 才会移动鼠标）');
  }

  // 预算分解：端到端 200ms = 采集 + 传输 + 推理 + 输入铺开余量
  const capP95 = capture.total.p95;
  const inputTail = input ? Math.max(0, input.total.p95 - SLICES * SLICE_MS) : null;
  const overhead = capP95 + (inputTail || 0);
  report.budget = {
    endToEndMs: BUDGET_MS,
    captureP95Ms: capP95,
    inputTailP95Ms: inputTail,
    localOverheadP95Ms: +overhead.toFixed(2),
    remainingForInferenceMs: +(BUDGET_MS - overhead).toFixed(2),
    verdict:
      BUDGET_MS - overhead >= 120
        ? '本机开销可接受，推理仍需 ≤ 剩余预算才可能达标'
        : BUDGET_MS - overhead > 0
          ? '本机开销已吃掉大部分预算，推理几乎没有余量，必须先优化采集/编码'
          : '本机开销已超出端到端预算，当前实现无法达标，必须重做采集通道',
  };
  console.log('\n[预算分解]');
  console.log(`  端到端预算        ${BUDGET_MS}ms`);
  console.log(`  采集 P95          ${capP95}ms`);
  console.log(`  输入尾部开销 P95  ${inputTail === null ? '未测' : `${inputTail}ms`}`);
  console.log(`  留给推理          ${report.budget.remainingForInferenceMs}ms`);
  console.log(`  结论              ${report.budget.verdict}`);
  console.log('\n对照：Lumine 2 官方在 RTX 5090 D v2 上平均 136ms/步、99.6% 在 200ms 内。');
} catch (err) {
  report.error = String(err?.message || err);
  console.error(`\n压测中断: ${report.error}`);
  if (stderr) console.error(stderr.slice(-800));
  process.exitCode = 1;
} finally {
  try { child.stdin.write(`${JSON.stringify({ cmd: 'quit' })}\n`); } catch { /* 已退出 */ }
  await new Promise((r) => setTimeout(r, 300));
  try { child.kill(); } catch { /* 已退出 */ }
  try { fs.unlinkSync(ps1); } catch { /* 忽略 */ }
  report.finishedAt = new Date().toISOString();
  if (JSON_OUT) {
    const out = path.resolve(JSON_OUT);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\n报告已写入 ${out}`);
  }
}
