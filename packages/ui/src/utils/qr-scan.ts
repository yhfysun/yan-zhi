import jsQR from 'jsqr';

type BarcodeResult = { rawValue?: string };
type BarcodeDetectorLike = {
  detect(source: CanvasImageSource | HTMLVideoElement): Promise<BarcodeResult[]>;
};
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

export interface QrFrameDecoder {
  decode(): Promise<string | null>;
}

export interface CameraSnapshotResult {
  attempted: boolean;
  text: string | null;
  error?: string;
}

export function decodeQrRgba(rgba: Uint8ClampedArray, width: number, height: number): string | null {
  if (!width || !height || rgba.length < width * height * 4) return null;
  const found = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  return found?.data || null;
}

function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  const value = (globalThis as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof value === 'function' ? value as BarcodeDetectorCtor : null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function makeCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return ctx ? { canvas, ctx } : null;
}

function decodeQrSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxSide = 720,
): string | null {
  if (!sourceWidth || !sourceHeight) return null;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const made = makeCanvas(width, height);
  if (!made) return null;
  made.ctx.drawImage(source, 0, 0, width, height);
  const image = made.ctx.getImageData(0, 0, width, height);
  return decodeQrRgba(image.data, width, height);
}

/**
 * 视频逐帧解码器：现代 Android WebView 有原生 BarcodeDetector 时先用它；
 * 不可用或失败时回落到 jsQR，并同时尝试反色二维码。
 */
export function createQrFrameDecoder(video: HTMLVideoElement, maxSide = 720): QrFrameDecoder {
  const Ctor = barcodeDetectorCtor();
  let detector: BarcodeDetectorLike | null = null;
  if (Ctor) {
    try {
      detector = new Ctor({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }
  }

  return {
    async decode(): Promise<string | null> {
      if (!video.videoWidth || !video.videoHeight) return null;
      if (detector) {
        try {
          const results = await withTimeout(detector.detect(video), 1200, '原生二维码识别超时');
          for (const result of results) {
            if (result.rawValue) return result.rawValue;
          }
        } catch {
          // 某些 WebView 暴露了 BarcodeDetector 但识别调用会超时；本会话直接回退 jsQR。
          detector = null;
        }
      }
      return decodeQrSource(video, video.videoWidth, video.videoHeight, maxSide);
    },
  };
}

async function imageSourceFromBlob(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
} | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await withTimeout(createImageBitmap(blob), 1800, '图片解码超时');
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // 旧 WebView 可能没有可用的 createImageBitmap，继续用 Image 解码。
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await withTimeout(new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = url;
    }), 1800, '图片加载超时');
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 从图片 Blob 解二维码；用于相册选图和点击取景后的高分辨率静帧。 */
export async function decodeQrBlob(blob: Blob): Promise<string | null> {
  const decoded = await imageSourceFromBlob(blob);
  if (!decoded) return null;
  try {
    return decodeQrSource(decoded.source, decoded.width, decoded.height, 1440);
  } finally {
    decoded.close?.();
  }
}

/**
 * 点击取景时抓一张静帧并解码。
 * ImageCapture.takePhoto() 会走系统的静态拍摄链路，比反复把预览切到 single-shot 更可靠。
 */
export async function captureQrFromVideo(video: HTMLVideoElement | null | undefined): Promise<CameraSnapshotResult> {
  if (!video) return { attempted: false, text: null };
  const stream = video.srcObject as MediaStream | null;
  const track = stream?.getVideoTracks?.()[0];
  const ImageCaptureCtor = (globalThis as unknown as {
    ImageCapture?: new (track: MediaStreamTrack) => {
      takePhoto?: (photoSettings?: unknown) => Promise<Blob>;
      grabFrame?: () => Promise<ImageBitmap>;
    };
  }).ImageCapture;
  if (!track || !ImageCaptureCtor) return { attempted: false, text: null };

  let capture: InstanceType<typeof ImageCaptureCtor>;
  try {
    capture = new ImageCaptureCtor(track);
  } catch (e) {
    return { attempted: true, text: null, error: e instanceof Error ? e.message : String(e) };
  }

  if (typeof capture.takePhoto === 'function') {
    try {
      const photo = await withTimeout(capture.takePhoto(), 2500, '静帧抓取超时');
      return { attempted: true, text: await decodeQrBlob(photo) };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes('超时')) return { attempted: true, text: null, error: message };
      // 某些 WebView 有 ImageCapture 但未开放 takePhoto，继续试 grabFrame。
      if (typeof capture.grabFrame !== 'function') {
        return { attempted: true, text: null, error: message };
      }
    }
  }

  if (typeof capture.grabFrame === 'function') {
    try {
      const frame = await withTimeout(capture.grabFrame(), 1800, '视频帧抓取超时');
      try {
        return {
          attempted: true,
          text: decodeQrSource(frame as unknown as CanvasImageSource, frame.width, frame.height, 1440),
        };
      } finally {
        frame.close?.();
      }
    } catch (e) {
      return { attempted: true, text: null, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { attempted: true, text: null };
}
