/**
 * 扫码相机对焦增强（2026-12-27）。
 *
 * 背景：Android WebView 里 getUserMedia 只写 `advanced: [{ focusMode: 'continuous' }]`
 * 经常被忽略（不报 capabilities 或取景默认定焦在远处），表现为「扫码画面糊、对不上焦」。
 * 这里统一做三件事：
 *  1. 取流时请求 720p 级别分辨率（默认 640×480 二维码太糊）；
 *  2. 取流后用 track.getCapabilities() 判断设备支持的对焦模式，再 applyConstraints 真正下发连续对焦；
 *  3. 支持单次对焦/兴趣点（pointsOfInterest）的设备，提供「轻点画面对焦」与定时重对焦。
 */

type FocusCapabilities = {
  focusMode?: string[];
};

type FocusSettings = {
  focusMode?: string;
};

export interface CameraFocusPoint {
  x: number;
  y: number;
}

function videoTrackOf(stream: MediaStream | null): MediaStreamTrack | null {
  try {
    return stream?.getVideoTracks?.()[0] || null;
  } catch {
    return null;
  }
}

function capsOf(track: MediaStreamTrack): FocusCapabilities {
  try {
    return ((track as unknown as { getCapabilities?: () => FocusCapabilities }).getCapabilities?.() || {}) as FocusCapabilities;
  } catch {
    return {};
  }
}

function focusSettingOf(track: MediaStreamTrack): string {
  try {
    const settings = ((track as unknown as { getSettings?: () => FocusSettings }).getSettings?.() || {}) as FocusSettings;
    return typeof settings.focusMode === 'string' ? settings.focusMode : '';
  } catch {
    return '';
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function normalizedPoint(point: CameraFocusPoint): CameraFocusPoint {
  return { x: clamp01(point.x), y: clamp01(point.y) };
}

function withConstraintTimeout<T>(promise: Promise<T>, timeoutMs = 800): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error('相机约束超时')), timeoutMs);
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

async function applyImageCaptureFocus(
  track: MediaStreamTrack,
  focusMode: string,
  point?: CameraFocusPoint,
): Promise<boolean> {
  const modeOnly: Record<string, unknown> = { focusMode };
  const withPoint: Record<string, unknown> = { focusMode };
  if (point) {
    const p = normalizedPoint(point);
    withPoint.pointsOfInterest = [{ x: p.x, y: p.y }];
  }

  // MediaTrackCapabilities 没有 pointsOfInterest 字段，不能靠 capabilities 预先判断。
  // 带兴趣点先试；设备拒绝时退回只设置对焦模式，避免整项对焦一起失效。
  const bases = point ? [withPoint, modeOnly] : [modeOnly];
  for (const base of bases) {
    // 标准约束优先；部分旧版 Android WebView 只识别 advanced，因此保留兼容回退。
    const variants: MediaTrackConstraints[] = [
      base as unknown as MediaTrackConstraints,
      { advanced: [base as unknown as MediaTrackConstraintSet] },
    ];
    for (const constraints of variants) {
      try {
        await withConstraintTimeout(track.applyConstraints(constraints));
        const actual = focusSettingOf(track);
        // Chromium 会回读实际生效模式；若浏览器接受了约束却仍是别的模式，不能向界面报成功。
        if (!actual || actual === focusMode) return true;
      } catch {
        // 尝试下一种写法；设备完全不支持时最终返回 false，由界面给出真实反馈。
      }
    }
  }
  return false;
}

/** 打开后置摄像头：分辨率 + 连续对焦（不支持 advanced 的设备会自动忽略，不影响取流） */
export function rearCameraConstraints(): MediaTrackConstraints {
  return {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
    advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
  } as MediaTrackConstraints;
}

/** 取流后真正下发自动对焦；可同时把对焦/测光区域放到指定位置。 */
export async function enableContinuousFocus(
  stream: MediaStream | null,
  point?: CameraFocusPoint,
): Promise<string> {
  const track = videoTrackOf(stream);
  if (!track) return '';
  const caps = capsOf(track);
  const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
  // Image Capture 的有效枚举是 continuous / single-shot / manual / none，没有 "auto"。
  const mode = modes.includes('continuous')
    ? 'continuous'
    : (modes.includes('single-shot') ? 'single-shot' : 'continuous');
  return await applyImageCaptureFocus(track, mode, point) ? mode : '';
}

/**
 * 轻点取景时重设兴趣点。
 *
 * Android Chromium 的 ImageCapture 后端不会因为预览约束切到 single-shot 就真正发起一次
 * AF_TRIGGER，点按后反而没有动作；保持 continuous 并更新 pointsOfInterest 才会让 AF/AE
 * 区域立即切换。需要抓静帧时由扫码组件再调用 ImageCapture.takePhoto()。
 */
export async function triggerSingleFocus(
  stream: MediaStream | null,
  point?: CameraFocusPoint,
): Promise<boolean> {
  return !!(await enableContinuousFocus(stream, point));
}

/**
 * 把点击事件换算成摄像头原始画面内的归一化坐标。
 * object-fit: cover 会裁掉部分原始画面，这里按实际可见区域反算，避免点按区域偏移。
 */
export function tapPointInVideo(
  ev: MouseEvent,
  video: HTMLVideoElement | null | undefined,
): CameraFocusPoint | undefined {
  if (!video) return undefined;
  const rect = video.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  let x = clamp01((ev.clientX - rect.left) / rect.width);
  let y = clamp01((ev.clientY - rect.top) / rect.height);

  if (video.videoWidth > 0 && video.videoHeight > 0) {
    const displayAspect = rect.width / rect.height;
    const videoAspect = video.videoWidth / video.videoHeight;
    if (videoAspect > displayAspect) {
      const visibleWidth = displayAspect / videoAspect;
      x = 0.5 + (x - 0.5) * visibleWidth;
    } else if (videoAspect < displayAspect) {
      const visibleHeight = videoAspect / displayAspect;
      y = 0.5 + (y - 0.5) * visibleHeight;
    }
  }
  return normalizedPoint({ x, y });
}
