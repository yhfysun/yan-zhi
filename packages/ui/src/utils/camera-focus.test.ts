// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { enableContinuousFocus, rearCameraConstraints, tapPointInVideo, triggerSingleFocus } from './camera-focus';

function fakeStream(caps: Record<string, unknown>, apply = vi.fn().mockResolvedValue(undefined)) {
  const track = { getCapabilities: () => caps, applyConstraints: apply };
  return { stream: { getVideoTracks: () => [track] } as unknown as MediaStream, apply };
}

describe('camera-focus 扫码对焦增强', () => {
  it('取流约束请求后置 720p 与连续对焦', () => {
    const c = rearCameraConstraints() as any;
    expect(c.facingMode).toEqual({ ideal: 'environment' });
    expect(c.width).toEqual({ ideal: 1280 });
    expect(c.height).toEqual({ ideal: 720 });
    expect(c.advanced?.[0]?.focusMode).toBe('continuous');
  });

  it('按设备 capabilities 选择连续对焦模式并 applyConstraints', async () => {
    const { stream, apply } = fakeStream({ focusMode: ['auto', 'continuous'] });
    await expect(enableContinuousFocus(stream)).resolves.toBe('continuous');
    expect(apply).toHaveBeenCalledWith({ advanced: [{ focusMode: 'continuous' }] });
  });

  it('设备不支持连续对焦时回落 auto', async () => {
    const { stream, apply } = fakeStream({ focusMode: ['auto'] });
    await expect(enableContinuousFocus(stream)).resolves.toBe('auto');
    expect(apply).toHaveBeenCalledWith({ advanced: [{ focusMode: 'auto' }] });
  });

  it('支持 single-shot + pointsOfInterest 时点按对焦带兴趣点并自动回连续对焦', async () => {
    vi.useFakeTimers();
    try {
      const { stream, apply } = fakeStream({ focusMode: ['single-shot', 'continuous'], pointsOfInterest: [true] });
      await triggerSingleFocus(stream, { x: 1.5, y: -0.2 });
      expect(apply).toHaveBeenCalledWith({
        advanced: [{ focusMode: 'single-shot', pointsOfInterest: [{ x: 1, y: 0 }] }],
      });
      vi.advanceTimersByTime(1000);
      expect(apply).toHaveBeenCalledWith({ advanced: [{ focusMode: 'continuous' }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('tapPointInVideo 把点击坐标归一化到视频画面内', () => {
    const video = {
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 100 }),
    } as unknown as HTMLVideoElement;
    const pt = tapPointInVideo({ clientX: 200, clientY: 100 } as MouseEvent, video);
    expect(pt).toEqual({ x: 0.5, y: 0.5 });
  });
});
