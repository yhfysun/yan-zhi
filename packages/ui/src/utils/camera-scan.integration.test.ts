import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname);
const REMOTE = readFileSync(resolve(ROOT, '../views/RemoteControl.vue'), 'utf8');
const CONTACT = readFileSync(resolve(ROOT, '../components/contacts/ContactScan.vue'), 'utf8');

describe('扫码取景集成守门', () => {
  it('通讯录扫码挂载即启动相机，不再等一个永远不会发生的开关点击', () => {
    expect(CONTACT).toContain("onMounted(() => { void startCamera(); })");
    expect(CONTACT).toContain('createQrFrameDecoder(video)');
    expect(CONTACT).toContain('captureQrFromVideo(video)');
    expect(CONTACT).toContain('enableContinuousFocus(stream, cameraFocusPoint)');
    expect(CONTACT).toContain('cameraFocusPoint = point');
    expect(CONTACT).toContain('box-shadow: 0 0 0 9999px rgba(0, 0, 0, .45); pointer-events: none');
    expect(CONTACT).toContain('video.srcObject = null');
  });

  it('远控扫码冷启动即对焦，点击既有坐标反馈也会抓静帧直接解码', () => {
    expect(REMOTE).toContain('enableContinuousFocus(scanStream, scanFocusPoint)');
    expect(REMOTE).toContain('createQrFrameDecoder(video)');
    expect(REMOTE).toContain('captureQrFromVideo(video)');
    expect(REMOTE).toContain('scanFocusPoint = point');
    expect(REMOTE).toContain('tapPointInVideo(ev, video)');
    expect(REMOTE).toContain('rc-scan-focus-mark');
    expect(REMOTE).toContain('当前相机未开放对焦控制');
    expect(REMOTE).toContain('video.srcObject = null');
  });
});
