import { describe, expect, it } from 'vitest';
import { validateJiangxiRuralPlan, type JiangxiRuralPlanInput } from './jiangxi-rules';

const baseInput: JiangxiRuralPlanInput = {
  site: { landType: 'villageVacant', plotAreaM2: 120 },
  rooms: [
    { id: 'living', kind: 'living', floor: 1, areaM2: 20, widthMm: 4200, depthMm: 4800, orientation: 'south', openableWindowAreaM2: 2 },
    { id: 'bedroom', kind: 'bedroom', floor: 1, areaM2: 12, widthMm: 3300, depthMm: 3600, orientation: 'south', openableWindowAreaM2: 1.2 },
    { id: 'kitchen', kind: 'kitchen', floor: 1, areaM2: 8, widthMm: 2700, depthMm: 3000, orientation: 'north', openableWindowAreaM2: 0.9 },
    { id: 'bathroom', kind: 'bathroom', floor: 1, areaM2: 4, widthMm: 1800, depthMm: 2400, orientation: 'north', openableWindowAreaM2: 0.5 },
  ],
  staircase: {
    treadWidthMm: 260,
    riserHeightMm: 175,
    flightWidthMm: 1000,
    landingWidthMm: 1200,
    platformHeadroomMm: 2000,
    cantilever: false,
    atEndOrCorner: false,
  },
};

describe('validateJiangxiRuralPlan', () => {
  it('passes a conforming low-rise Jiangxi rural plan', () => {
    const result = validateJiangxiRuralPlan(baseInput);

    expect(result.summary.errors).toBe(0);
    expect(result.summary.blocked).toBe(false);
    expect(result.findings.find((item) => item.id === 'JX-SITE-AREA-01')?.status).toBe('pass');
    expect(result.findings.find((item) => item.id === 'JX-STAIR-SIZE-01')?.status).toBe('pass');
  });

  it('rejects oversized homestead plots by land type', () => {
    const result = validateJiangxiRuralPlan({
      ...baseInput,
      site: { landType: 'cultivated', plotAreaM2: 121 },
    });

    const finding = result.findings.find((item) => item.id === 'JX-SITE-AREA-01');
    expect(finding?.status).toBe('error');
    expect(finding?.message).toContain('120');
    expect(result.summary.blocked).toBe(true);
  });

  it('flags stair dimensions below the Jiangxi rural guidance minimums', () => {
    const result = validateJiangxiRuralPlan({
      ...baseInput,
      staircase: {
        ...baseInput.staircase,
        treadWidthMm: 210,
        riserHeightMm: 210,
        flightWidthMm: 900,
        landingWidthMm: 1100,
        platformHeadroomMm: 1900,
      },
    });

    const finding = result.findings.find((item) => item.id === 'JX-STAIR-SIZE-01');
    expect(finding?.status).toBe('error');
    expect(finding?.objectIds).toEqual(['staircase']);
  });

  it('flags oversized rooms and excessive single-side-light depth', () => {
    const result = validateJiangxiRuralPlan({
      ...baseInput,
      rooms: baseInput.rooms.map((room) => ({ ...room, widthMm: 6100, depthMm: 6100 })),
    });

    const finding = result.findings.find((item) => item.id === 'JX-ROOM-SIZE-01');
    expect(finding?.status).toBe('error');
    expect(finding?.objectIds).toEqual(baseInput.rooms.map((room) => room.id));
  });

  it('warns when rooms do not meet natural ventilation openings', () => {
    const result = validateJiangxiRuralPlan({
      ...baseInput,
      rooms: [
        { ...baseInput.rooms[0], openableWindowAreaM2: 0 },
        { ...baseInput.rooms[1], openableWindowAreaM2: 0.1 },
        { ...baseInput.rooms[2], openableWindowAreaM2: 0.1 },
      ],
    });

    const finding = result.findings.find((item) => item.id === 'JX-VENTILATION-01');
    expect(finding?.status).toBe('warning');
    expect(finding?.objectIds).toEqual(['living', 'bedroom', 'kitchen']);
  });

  it('warns instead of blocking the common Jiangxi three-storey case', () => {
    const result = validateJiangxiRuralPlan({
      ...baseInput,
      rooms: [...baseInput.rooms, { ...baseInput.rooms[1], id: 'bedroom-2', floor: 3 }],
    });

    const finding = result.findings.find((item) => item.id === 'JX-STORY-01');
    expect(finding?.status).toBe('warning');
    expect(result.summary.errors).toBe(0);
    expect(result.summary.blocked).toBe(false);
  });
});
