// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import CncDevicePanel from './CncDevicePanel.vue';
import { api } from '../../api/client';

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);
let app: App | null = null;
let host: HTMLElement | null = null;
let devices: any[] = [];

beforeEach(() => {
  localStorage.clear();
  devices = [{
    id: 'cnc_device_1',
    name: '工作室打印机',
    adapter: 'octoprint',
    endpoint: 'http://192.168.1.50:5000',
    config: {},
    hasSecret: true,
    createdAt: 1,
    updatedAt: 1,
    lastStatus: 'online',
    lastSeenAt: 1,
    lastMessage: 'Operational',
  }];
  mockedApi.get.mockReset();
  mockedApi.post.mockReset();
  mockedApi.put.mockReset();
  mockedApi.delete.mockReset();
  mockedApi.get.mockImplementation(async (path: string) => {
    if (path.endsWith('/devices')) return { data: { devices } };
    if (path.endsWith('/slicers')) return { data: { slicers: [{ id: 'prusa', label: 'PrusaSlicer', executable: 'prusa-slicer' }] } };
    if (path.endsWith('/serial-ports')) return { data: { available: true, ports: [{ path: 'COM3' }], hint: '' } };
    return { data: {} };
  });
  mockedApi.post.mockImplementation(async (path: string, body?: any) => {
    if (path.endsWith('/devices')) {
      const device = {
        id: 'cnc_device_2',
        name: body.name,
        adapter: body.adapter,
        endpoint: body.endpoint,
        config: body.config || {},
        hasSecret: !!body.secret,
        createdAt: 2,
        updatedAt: 2,
        lastStatus: 'unknown',
        lastSeenAt: null,
        lastMessage: '',
      };
      devices = [device, ...devices];
      return { data: { device } };
    }
    if (path.endsWith('/test')) return { data: { ok: true, result: { message: '连接成功' } } };
    if (path.endsWith('/jobs')) {
      const filename = String(body?.filename || 'part.gcode');
      const dot = filename.lastIndexOf('.');
      return {
        data: {
          job: {
            id: 'job_aaaaaaaaaaaaaaaaaaaaaaaa',
            filename,
            extension: dot >= 0 ? filename.slice(dot) : '',
            size: 12,
            sha256: 'abc123def456',
            source: 'upload',
            createdAt: 123,
          },
        },
      };
    }
    if (path.endsWith('/threemf/inspect')) {
      return {
        data: {
          ok: true,
          inspection: {
            objects: [{
              index: 0,
              objectId: '1',
              name: '支架',
              vertexCount: 1200,
              faceCount: 2400,
              boundingBox: { min: [0, 0, 0], max: [40, 25, 12], size: [40, 25, 12] },
              watertight: true,
              edgeManifold: true,
              windingConsistent: true,
              volumeMm3: 4200,
              surfaceAreaMm2: 3800,
              degenerateFaceCount: 0,
              unreferencedVertexCount: 0,
            }],
          },
          holeInspection: {
            meshIndex: 0,
            holes: [{
              holeId: 0,
              centerMm: [20, 12.5],
              diameterMm: 4.2,
              axisMinMm: 0,
              axisMaxMm: 12,
              axis: 2,
              confidence: 0.96,
              vertexCount: 48,
            }],
          },
        },
      };
    }
    if (path.endsWith('/threemf/repair')) {
      return {
        data: {
          ok: true,
          job: {
            id: 'job_bbbbbbbbbbbbbbbbbbbbbbbb',
            filename: 'part.repaired.3mf',
            extension: '.3mf',
            size: 10,
            sha256: 'bbbbbbbbbbbb',
            source: 'processed',
            createdAt: 124,
          },
          report: { verticesMerged: 2, degenerateFacesRemoved: 1, unreferencedVerticesRemoved: 0 },
        },
      };
    }
    if (path.endsWith('/threemf/resize-holes')) {
      return {
        data: {
          ok: true,
          job: {
            id: 'job_cccccccccccccccccccccccc',
            filename: 'part.holes-6mm.3mf',
            extension: '.3mf',
            size: 11,
            sha256: 'cccccccccccc',
            source: 'processed',
            createdAt: 125,
          },
          changes: [{ holeId: 0, oldDiameterMm: 4.2, newDiameterMm: 6, verticesMoved: 48 }],
        },
      };
    }
    if (path.endsWith('/send')) return { data: { ok: true, message: '文件已上传，并已提交启动命令' } };
    return { data: { ok: true } };
  });
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

async function mountPanel(): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(CncDevicePanel, { modelName: '收纳盒', stlBase64: 'U1RMA==' });
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

function setValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('CncDevicePanel', () => {
  it('列出设备、适配器与真实切片入口', async () => {
    const el = await mountPanel();
    expect(el.textContent).toContain('工作室打印机');
    expect(el.textContent).toContain('OctoPrint');
    expect(el.textContent).toContain('PrusaSlicer');
    expect(el.textContent).toContain('切当前模型');
    expect(el.textContent).toContain('导入制造文件');
  });

  it('添加 OctoPrint 设备后提交地址与密钥并立即测试', async () => {
    const el = await mountPanel();
    const add = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('添加')) as HTMLButtonElement;
    add.click();
    await nextTick();
    const inputs = [...el.querySelectorAll('.cdp-form-grid input')] as HTMLInputElement[];
    setValue(inputs[0], '新打印机');
    setValue(inputs[1], 'http://192.168.1.88:5000');
    setValue(inputs[2], 'secret-api-key');
    const save = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('保存设备')) as HTMLButtonElement;
    save.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/cnc-studio/devices', expect.objectContaining({
      name: '新打印机',
      adapter: 'octoprint',
      endpoint: 'http://192.168.1.88:5000',
      secret: 'secret-api-key',
    }));
    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/cnc-studio/devices/cnc_device_2/test', {});
    expect(el.textContent).toContain('新打印机');
  });

  it('上传并启动必须通过显式确认，发送请求携带 confirm', async () => {
    const el = await mountPanel();
    const fileInput = el.querySelector('.cdp-file-button input') as HTMLInputElement;
    const file = new File(['G0 X0\n'], 'part.gcode', { type: 'text/plain' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('G0 X0\n').buffer,
    });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.textContent).toContain('part.gcode');
    expect(el.textContent).toContain('仅上传，不启动');
    const startRadio = [...el.querySelectorAll('input[type="radio"]')].find((input) => (input as HTMLInputElement).value === 'start') as HTMLInputElement;
    startRadio.checked = true;
    startRadio.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    const send = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('确认并启动打印')) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const confirm = el.querySelector('.cdp-confirm input') as HTMLInputElement;
    confirm.checked = true;
    confirm.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(send.disabled).toBe(false);
    send.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/cnc-studio/jobs/job_aaaaaaaaaaaaaaaaaaaaaaaa/send', {
      deviceId: 'cnc_device_1',
      start: true,
      confirm: true,
    });
  });

  it('3MF 作业可检查真实网格并按所选 holeId 生成派生副本', async () => {
    const el = await mountPanel();
    const fileInput = el.querySelector('.cdp-file-button input') as HTMLInputElement;
    const file = new File(['fake-3mf'], 'part.3mf', { type: 'model/3mf' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('fake-3mf').buffer,
    });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.textContent).toContain('3MF 网格工具');

    const inspect = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('检查网格')) as HTMLButtonElement;
    inspect.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/cnc-studio/threemf/inspect', expect.objectContaining({
      jobId: 'job_aaaaaaaaaaaaaaaaaaaaaaaa',
      meshIndex: 0,
      axis: 2,
      minConfidence: 0.7,
    }));
    expect(el.textContent).toContain('水密闭合');
    expect(el.textContent).toContain('Ø 4.2 mm');

    const holeCheckbox = el.querySelector('.cdp-hole-row input[type="checkbox"]') as HTMLInputElement;
    holeCheckbox.checked = true;
    holeCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    const targetInput = el.querySelector('.cdp-hole-resize input[type="number"]') as HTMLInputElement;
    setValue(targetInput, '6');
    await nextTick();
    const resize = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('调整所选孔')) as HTMLButtonElement;
    resize.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/cnc-studio/threemf/resize-holes', expect.objectContaining({
      jobId: 'job_aaaaaaaaaaaaaaaaaaaaaaaa',
      holeIds: [0],
      targetDiameterMm: 6,
      axis: 2,
    }));
    expect(el.textContent).toContain('part.holes-6mm.3mf');
  });
});
