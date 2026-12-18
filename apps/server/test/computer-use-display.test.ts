import { describe, it, expect } from 'vitest';
import {
  buildDpiPreamble,
  parseDisplayListOutput,
  parseDisplayCaptureOutput,
  pixelFreshnessHint,
} from '../src/plugins/computer-use';

describe('buildDpiPreamble · §6 零回归红线', () => {
  it('关闭（默认）时返回空串 → 注入脚本与现网逐字节一致', () => {
    expect(buildDpiPreamble(false)).toBe('');
  });
  it('开启时申请 Per-Monitor(2) 并在 96dpi 回退 system-aware(1)', () => {
    const s = buildDpiPreamble(true);
    expect(s).toContain('SetProcessDpiAwareness(2)');
    expect(s).toContain('SetProcessDpiAwareness(1)');
    expect(s).toContain('GetDpiForSystem() == 96');
    expect(s).toContain('Ensure()');
  });
});

describe('parseDisplayListOutput · §3.1 枚举解析', () => {
  const real = 'LIST\t2\n1\t\\\\.\\DISPLAY1\t0\t0\t1920\t1080\tprimary\t96\n2\t\\\\.\\DISPLAY2\t1920\t0\t1280\t1024\tsecondary\t96';
  it('正常两屏 → 结构正确（本机真机格式）', () => {
    const d = parseDisplayListOutput(real);
    expect(d).not.toBeNull();
    expect(d).toHaveLength(2);
    expect(d?.[0]).toEqual({ index: 1, device: '\\\\.\\DISPLAY1', originX: 0, originY: 0, width: 1920, height: 1080, primary: true, dpi: 96 });
    expect(d?.[1]).toMatchObject({ index: 2, originX: 1920, width: 1280, height: 1024, primary: false });
  });
  it('带 BOM / 首尾空白也能解析', () => {
    expect(parseDisplayListOutput('\uFEFF  ' + real + '  \n')?.length).toBe(2);
  });
  it('首行非 LIST → null（调用方报枚举失败）', () => {
    expect(parseDisplayListOutput('ERROR\tboom')).toBeNull();
    expect(parseDisplayListOutput('')).toBeNull();
  });
  it('单屏（只有 LIST 头，无数据行）→ 空数组而非 null', () => {
    expect(parseDisplayListOutput('LIST\t1')).toEqual([]);
  });
});

describe('parseDisplayCaptureOutput · §3.1 单屏截图解析', () => {
  it('OK 行 → 物理 bounds + 设备名 + dpi', () => {
    const r = parseDisplayCaptureOutput('OK\t1920\t0\t1280\t1024\t\\\\.\\DISPLAY2\t96');
    expect(r).toEqual({ kind: 'ok', x: 1920, y: 0, w: 1280, h: 1024, dev: '\\\\.\\DISPLAY2', dpi: 96 });
  });
  it('NOPE 行 → 越界，回传本机屏数', () => {
    expect(parseDisplayCaptureOutput('NOPE\t2')).toEqual({ kind: 'out_of_range', count: 2 });
  });
  it('非法输出 → parse_error', () => {
    expect(parseDisplayCaptureOutput('GARBAGE')).toEqual({ kind: 'parse_error' });
    expect(parseDisplayCaptureOutput('')).toEqual({ kind: 'parse_error' });
  });
});

describe('pixelFreshnessHint · §5.3 像素新鲜度（默认关=零回归，批量动作不误伤）', () => {
  const T0 = 1_700_000_000_000;
  it('关闭（windowMs<=0）→ 永远 null', () => {
    expect(pixelFreshnessHint(T0 + 10 ** 9, T0, 0)).toBeNull();
    expect(pixelFreshnessHint(T0 + 10 ** 9, T0, -5)).toBeNull();
  });
  it('从未截屏（lastCaptureMs<=0）→ null', () => {
    expect(pixelFreshnessHint(T0, 0, 60000)).toBeNull();
  });
  it('窗口内（同一决策批量动作）→ null，不打扰', () => {
    expect(pixelFreshnessHint(T0 + 59_000, T0, 60000)).toBeNull();
    expect(pixelFreshnessHint(T0 + 60_000, T0, 60000)).toBeNull();
  });
  it('超过窗口 → 返回带秒数的滞后提示', () => {
    const h = pixelFreshnessHint(T0 + 120_000, T0, 60000);
    expect(h).not.toBeNull();
    expect(h).toContain('2'); // 120s = 2 秒级显示为 120? -> 120000/1000=120
    expect(h).toContain('60');
    expect(h).toContain('旧截屏');
  });
  it('未来时间戳（age<0，时钟异常）→ 不误报', () => {
    expect(pixelFreshnessHint(T0 - 5000, T0, 60000)).toBeNull();
  });
});
