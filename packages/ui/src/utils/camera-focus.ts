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
  pointsOfInterest?: boolean[] | boolean;
};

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

/** 打开后置摄像头：分辨率 + 连续对焦（不支持 advanced 的设备会自动忽略，不影响取流） */
export function rearCameraConstraints(): MediaTrackConstraints {
  return {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
    advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
  } as MediaTrackConstraints;
}

/** 取流后真正下发连续自动对焦（按设备 capabilities 选择 continuous / auto） */
export async function enableContinuousFocus(stream: MediaStream | null): Promise<string> {
  const track = videoTrackOf(stream);
  if (!track) return '';
  const caps = capsOf(track);
  const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
  const mode = modes.includes('continuous') ? 'continuous' : (modes.includes('auto') ? 'auto' : 'continuous');
  try {
    await track.applyConstraints({ advanced: [{ focusMode: mode } as unknown as MediaTrackConstraintSet] });
    return mode;
  } catch {
    return '';
  }
}

/**
 * 触发一次对焦（可带归一化坐标 0~1 的兴趣点）。
 * 设备支持 single-shot 时对一次后再回到 continuous；否则直接下发 continuous。
 */
export async function triggerSingleFocus(
  stream: MediaStream | null,
  point?: { x: number; y: number },
): Promise<void> {
  const track = videoTrackOf(stream);
  if (!track) return;
  const caps = capsOf(track);
  const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
  const useSingle = modes.includes('single-shot');
  const adv: Record<string, unknown> = { focusMode: useSingle ? 'single-shot' : 'continuous' };
  const poi = caps.pointsOfInterest;
  const poiSupported = poi === true || (Array.isArray(poi) && poi.includes(true));
  if (point && poiSupported) {
    adv.pointsOfInterest = [{
      x: Math.min(1, Math.max(0, point.x)),
      y: Math.min(1, Math.max(0, point.y)),
    }];
  }
  try {
    await track.applyConstraints({ advanced: [adv as unknown as MediaTrackConstraintSet] });
  } catch {
    /* 设备不支持该约束：忽略，不影响扫码 */
  }
  if (useSingle) {
    window.setTimeout(() => { void enableContinuousFocus(stream); }, 900);
  }
}

/** 把点击事件换算成视频画面内的归一化坐标（用于点按对焦） */
export function tapPointInVideo(ev: MouseEvent, video: HTMLVideoElement | null | undefined): { x: number; y: number } | undefined {
  if (!video) return undefined;
  const rect = video.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  return {
    x: (ev.clientX - rect.left) / rect.width,
    y: (ev.clientY - rect.top) / rect.height,
  };
}
