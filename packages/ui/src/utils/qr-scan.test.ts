// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import { captureQrFromVideo, createQrFrameDecoder, decodeQrRgba } from './qr-scan';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('qr-scan 扫码解码', () => {
  it('原生识别不可用时 jsQR 回退路径能解码实际二维码，并支持反色', () => {
    const expected = 'http://192.168.1.8:3001/remote?code=rc-1';
    const qr = QRCode.create(expected, { errorCorrectionLevel: 'M' });
    const quiet = 4;
    const width = qr.modules.size + quiet * 2;
    const height = width;
    const make = (inverted: boolean) => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const mx = x - quiet;
          const my = y - quiet;
          const dark = mx >= 0 && my >= 0 && mx < qr.modules.size && my < qr.modules.size
            && !!qr.modules.get(mx, my);
          const value = dark !== inverted ? 0 : 255;
          const i = (y * width + x) * 4;
          rgba[i] = value;
          rgba[i + 1] = value;
          rgba[i + 2] = value;
          rgba[i + 3] = 255;
        }
      }
      return rgba;
    };
    expect(decodeQrRgba(make(false), width, height)).toBe(expected);
    expect(decodeQrRgba(make(true), width, height)).toBe(expected);
  });

  it('Android WebView 提供原生 BarcodeDetector 时优先用原生识别视频', async () => {
    const detect = vi.fn(async () => [{ rawValue: 'http://192.168.1.8:3001/remote?code=rc-1' }]);
    vi.stubGlobal('BarcodeDetector', class {
      constructor(public options?: unknown) {}
      detect = detect;
    });
    const video = { videoWidth: 1280, videoHeight: 720 } as unknown as HTMLVideoElement;

    await expect(createQrFrameDecoder(video).decode())
      .resolves.toBe('http://192.168.1.8:3001/remote?code=rc-1');
    expect(detect).toHaveBeenCalledWith(video);
  });

  it('没有 ImageCapture 时明确返回未尝试，不把失败伪装成已对焦', async () => {
    const video = {
      srcObject: { getVideoTracks: () => [{}] },
    } as unknown as HTMLVideoElement;
    await expect(captureQrFromVideo(video)).resolves.toEqual({ attempted: false, text: null });
  });

  it('部分 WebView 的 takePhoto 永不返回时按超时收口，避免扫描循环永久卡死', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('ImageCapture', class {
        takePhoto = () => new Promise<Blob>(() => undefined);
      });
      const video = {
        srcObject: { getVideoTracks: () => [{}] },
      } as unknown as HTMLVideoElement;
      const pending = captureQrFromVideo(video);
      await vi.advanceTimersByTimeAsync(2600);
      await expect(pending).resolves.toEqual(expect.objectContaining({
        attempted: true,
        text: null,
        error: expect.stringContaining('超时'),
      }));
    } finally {
      vi.useRealTimers();
    }
  });
});
