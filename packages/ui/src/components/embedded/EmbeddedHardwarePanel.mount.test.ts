// @vitest-environment jsdom
// 嵌入式「真机工作台」挂载测试：钉住 P1 UI 接线——挂载拉板卡、探测透传 boardId、
// 连接后轮询渲染接收帧、同步证据写回课程桥并 POST 服务端（不直接碰串口/命令）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const api = vi.hoisted(() => ({
  embeddedStatus: vi.fn(),
  embeddedBoards: vi.fn(),
  embeddedPorts: vi.fn(),
  embeddedDetect: vi.fn(),
  embeddedBuild: vi.fn(),
  embeddedFlash: vi.fn(),
  embeddedErase: vi.fn(),
  embeddedCoreInstall: vi.fn(),
  embeddedFlashAudit: vi.fn(),
  embeddedReport: vi.fn(),
  embeddedOpenSerial: vi.fn(),
  embeddedWrite: vi.fn(),
  embeddedFrames: vi.fn(),
  embeddedClose: vi.fn(),
  embeddedListSessions: vi.fn(),
  embeddedPushEvidence: vi.fn(),
  embeddedLatestEvidence: vi.fn(),
}));
vi.mock('../../api/embedded', () => api);

import EmbeddedHardwarePanel from './EmbeddedHardwarePanel.vue';
import { getEmbeddedEvidence } from '../../stores/embedded';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  if (host?.parentNode) host.parentNode.removeChild(host);
  host = null;
  document.body.innerHTML = '';
  localStorage.clear();
});

async function settle(times = 4): Promise<void> {
  for (let i = 0; i < times; i += 1) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i += 1) await nextTick();
}

function btn(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.embeddedBoards.mockResolvedValue({ data: { boards: [
    { id: 'esp32-s3', vendor: 'Espressif', chip: 'ESP32-S3', frameworks: ['arduino'], defaultBaud: 115200, toolchain: 'arduino-cli', requirements: [], docsUrl: '', moduleSupport: {}, manualFlash: false },
    { id: 'stc89c52', vendor: 'STC', chip: 'STC89C52RC', frameworks: ['keil-c51'], defaultBaud: 9600, toolchain: 'keil-c51', requirements: [], docsUrl: '', moduleSupport: { '4': 'bit-bang' }, manualFlash: true },
  ] } });
  api.embeddedPorts.mockResolvedValue({ data: { available: true, ports: [{ path: 'COM5' }], hint: '' } });
  api.embeddedDetect.mockResolvedValue({ data: { action: 'detect', ok: true, kind: 'success', message: '工具链可用', detail: 'arduino-cli 1.2.3' } });
  api.embeddedOpenSerial.mockResolvedValue({ data: { ok: true, sessionId: 's1', kind: 'serial', label: 'COM5' } });
  api.embeddedFrames.mockResolvedValue({ data: { frames: [
    { seq: 1, at: 1000, direction: 'rx', source: 'device', hex: 'AA 03 10 20 DD', ascii: '····', parsedOk: true },
  ], closed: false } });
  api.embeddedClose.mockResolvedValue({ data: { ok: true, summary: 'rx=1 tx=0' } });
  api.embeddedPushEvidence.mockResolvedValue({ data: { ok: true, id: 'e1' } });
  api.embeddedErase.mockResolvedValue({ data: { action: 'erase', ok: true, kind: 'success', message: '擦除完成' } });
  api.embeddedCoreInstall.mockResolvedValue({ data: { ok: true, ref: 'STM32:stm32', steps: [{ argv: [], ok: true, code: 0, digest: 'ok' }, { argv: [], ok: true, code: 0, digest: 'ok' }] } });
  api.embeddedReport.mockResolvedValue({ data: { report: { total: 9, mastered: 2, realMastered: 1, coverage: 0.22, experiments: [], byModule: {} }, summary: '掌握度 2/9（22%），其中真机 1 项' } });
});

async function mount(props: Record<string, string> = {}): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(EmbeddedHardwarePanel, props);
  app.mount(host);
  await settle();
  return host;
}

describe('EmbeddedHardwarePanel', () => {
  it('挂载即拉板卡并渲染目标板选项（含 STC89C52）', async () => {
    const root = await mount();
    expect(api.embeddedBoards).toHaveBeenCalledTimes(1);
    const opts = Array.from(root.querySelectorAll('select option')).map((o) => o.textContent?.trim());
    expect(opts).toEqual(expect.arrayContaining(['ESP32-S3', 'STC89C52RC']));
  });

  it('探测按钮以当前板卡透传后端并显示结果', async () => {
    const root = await mount();
    btn(root, '探测工具链')!.click();
    await settle();
    expect(api.embeddedDetect).toHaveBeenCalledWith('esp32-s3');
    expect(root.textContent).toContain('arduino-cli 1.2.3');
  });

  it('连接真机后轮询并渲染接收帧', async () => {
    const root = await mount();
    btn(root, '连接')!.click();
    await settle();
    expect(api.embeddedOpenSerial).toHaveBeenCalled();
    // 轮询周期 700ms，等一次真实 tick 取帧
    await new Promise((r) => setTimeout(r, 800));
    await settle();
    expect(api.embeddedFrames).toHaveBeenCalled();
    expect(root.textContent).toContain('AA 03 10 20 DD');
  });

  it('同步证据写回课程桥并 POST 服务端（real-pass）', async () => {
    const root = await mount({ coursePackageId: '嵌入式开发', lessonId: 'embedded-l5', experimentId: 'embedded-l5-uart' });
    btn(root, '连接')!.click();
    await new Promise((r) => setTimeout(r, 800));
    await settle();
    btn(root, '同步证据')!.click();
    await settle();
    expect(api.embeddedPushEvidence).toHaveBeenCalledTimes(1);
    const pushed = api.embeddedPushEvidence.mock.calls[0][0];
    expect(pushed.status).toBe('real-pass');
    expect(getEmbeddedEvidence('嵌入式开发', 'embedded-l5', 'embedded-l5-uart')?.status).toBe('real-pass');
  });

  it('core 安装按钮以板卡 FQBN 前缀调用后端', async () => {
    const root = await mount();
    btn(root, 'core 安装')!.click();
    await settle();
    expect(api.embeddedCoreInstall).toHaveBeenCalledWith({ ref: 'esp32:esp32' });
    expect(root.textContent).toContain('安装成功');
  });

  it('擦除需确认（stub confirm=true）→ 透传 confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const root = await mount();
    btn(root, '擦除')!.click();
    await settle();
    expect(api.embeddedErase).toHaveBeenCalledWith(expect.objectContaining({ boardId: 'esp32-s3', confirm: true }));
    confirmSpy.mockRestore();
  });

  it('TCP 远程页显示 token / TLS 鉴权字段', async () => {
    const root = await mount();
    btn(root, 'TCP 远程')!.click();
    await settle();
    const placeholders = Array.from(root.querySelectorAll('input')).map((i) => i.getAttribute('placeholder') ?? '');
    expect(placeholders.some((p) => p.includes('鉴权'))).toBe(true);
    expect(root.textContent).toContain('TLS');
  });

  it('桥端断开且 reconnectable → 出现「重连」按钮', async () => {
    api.embeddedFrames.mockResolvedValue({ data: { frames: [], closed: true, reconnectable: true, lastSummary: 'rx=1 tx=0' } });
    const root = await mount();
    btn(root, '连接')!.click();
    await new Promise((r) => setTimeout(r, 800));
    await settle();
    expect(btn(root, '重连')).toBeTruthy();
  });

  it('学习报告按钮拉取并展示掌握度摘要', async () => {
    const root = await mount();
    btn(root, '学习报告')!.click();
    await settle();
    expect(api.embeddedReport).toHaveBeenCalledWith('嵌入式开发');
    expect(root.textContent).toContain('掌握度 2/9');
  });

  it('连接后帧规格编辑器可见，点帧展开协议结构', async () => {
    const root = await mount();
    btn(root, '连接')!.click();
    await new Promise((r) => setTimeout(r, 800));
    await settle();
    expect(root.textContent).toContain('帧规格编辑器');
    const frameEl = root.querySelector('.ehp-frame') as HTMLElement | null;
    expect(frameEl).toBeTruthy();
    frameEl!.click();
    await settle();
    expect(root.textContent).toContain('结构展开');
  });

  it('试组帧把组装结果写入发送框（默认 AA 头规格）', async () => {
    const root = await mount();
    btn(root, '连接')!.click();
    await new Promise((r) => setTimeout(r, 800));
    await settle();
    btn(root, '试组帧')!.click();
    await settle();
    const send = root.querySelector('.ehp-field.send input') as HTMLInputElement | null;
    expect(send?.value ?? '').toContain('AA');
  });
});
