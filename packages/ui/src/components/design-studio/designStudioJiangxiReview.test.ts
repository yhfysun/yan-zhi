import { describe, expect, it } from 'vitest';
import { setPreset } from './designStudioPlanStore';
import { designSiteState, resetDesignSite } from './designStudioSiteStore';
import { buildJiangxiRuralPlanInput } from './designStudioJiangxiReview';

describe('buildJiangxiRuralPlanInput', () => {
  it('maps the current plan geometry into the shared Jiangxi rule model', () => {
    setPreset('villa118');
    resetDesignSite();
    designSiteState().plotWidthMm = 12000;
    designSiteState().plotDepthMm = 18000;
    const input = buildJiangxiRuralPlanInput();

    expect(input.site.landType).toBe('villageVacant');
    expect(input.site.plotAreaM2).toBe(216);
    expect(input.staircase?.flightWidthMm).toBe(800);
    expect(input.staircase?.riserHeightMm).toBe(Math.round(2900 / 14));
    expect(input.rooms.map((room) => room.kind)).toContain('living');
    expect(input.rooms.map((room) => room.kind)).toContain('bedroom');
    expect(input.rooms.map((room) => room.kind)).toContain('bathroom');
    expect(input.rooms.every((room) => room.areaM2 > 0)).toBe(true);
    expect(input.rooms.every((room) => room.widthMm && room.depthMm)).toBe(true);
    expect(input.rooms.every((room) => room.orientation)).toBe(true);
  });
});
