import { describe, expect, it } from 'vitest';
import {
  openingSpanMm,
  qualityBedroomCamera,
  qualityOrbitLimits,
  qualityRectFromGeo,
  rectangularBoundsMm,
} from './designStudioQualitySlice';

describe('智造设计主卧品质切片', () => {
  it('从主卧多边形派生房间边界并保持真实坐标', () => {
    const bounds = rectangularBoundsMm([[240, 3960], [4140, 3960], [4140, 8160], [240, 8160]]);
    expect(bounds).toEqual({ minX: 240, maxX: 4140, minY: 3960, maxY: 8160 });
    const rect = qualityRectFromGeo(bounds!, (mm) => mm / 1000 - 6.8, (mm) => mm / 1000 - 4.2);
    expect(rect.width).toBeCloseTo(3.9);
    expect(rect.depth).toBeCloseTo(4.2);
    expect(rect.centerX).toBeCloseTo(-4.61);
    expect(rect.centerZ).toBeCloseTo(1.86);
  });

  it('主卧窗与门洞从既有墙网和洞口中心派生，不另写硬编码场景坐标', () => {
    const north = { x1: 120, y1: 8160, x2: 13480, y2: 8160 };
    const south = { x1: 120, y1: 3900, x2: 13480, y2: 3900 };
    expect(openingSpanMm(north, { center: 2400, width: 1800, sillHeight: 900, lintelHeight: 2400 }))
      .toEqual({ minX: 1620, maxX: 3420, minY: 900, maxY: 2400 });
    expect(openingSpanMm(south, { center: 3450, width: 900, lintelHeight: 2100 }))
      .toEqual({ minX: 3120, maxX: 4020, minY: 0, maxY: 2100 });
  });

  it('品质摄影机位位于主卧内部，交互范围不会穿出房间', () => {
    const rect = qualityRectFromGeo(
      { minX: 240, maxX: 4140, minY: 3960, maxY: 8160 },
      (mm) => mm / 1000 - 6.8,
      (mm) => mm / 1000 - 4.2,
    );
    const camera = qualityBedroomCamera(rect, 3.23);
    const desiredX = camera.target[0] + Math.sin(camera.yaw) * Math.cos(camera.pitch) * camera.radius;
    const desiredZ = camera.target[2] + Math.cos(camera.yaw) * Math.cos(camera.pitch) * camera.radius;
    expect(desiredX).toBeGreaterThan(rect.minX);
    expect(desiredX).toBeLessThan(rect.maxX);
    expect(desiredZ).toBeGreaterThan(rect.minZ);
    expect(desiredZ).toBeLessThan(rect.maxZ);
    const limits = qualityOrbitLimits(camera);
    expect(limits.yawMin).toBeLessThan(camera.yaw);
    expect(limits.yawMax).toBeGreaterThan(camera.yaw);
    expect(limits.radiusMax - limits.radiusMin).toBeLessThan(0.8);
  });
});
