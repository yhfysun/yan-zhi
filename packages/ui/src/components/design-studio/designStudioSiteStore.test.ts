import { describe, expect, it } from 'vitest';
import {
  designSiteMetrics,
  resetDesignSite,
  restoreDesignSite,
  setDesignSiteOutline,
  setDesignSiteZoneRect,
  setBuildingFootprint,
  snapshotDesignSite,
  updateDesignSite,
  updateCourtyardUse,
} from './designStudioSiteStore';

describe('design site store', () => {
  it('recalculates plot, courtyard and coverage when the plot changes', () => {
    resetDesignSite();
    updateDesignSite({ plotWidthMm: 12000, plotDepthMm: 18000, landType: 'cultivated' });
    setBuildingFootprint(9000, 9500, 2);

    const metrics = designSiteMetrics();
    expect(metrics.plotAreaM2).toBe(216);
    expect(metrics.buildingFootprintM2).toBe(85.5);
    expect(metrics.courtyardAreaM2).toBe(130.5);
    expect(metrics.buildingCoveragePercent).toBe(39.6);
    expect(metrics.homesteadExceeded).toBe(true);
  });

  it('keeps courtyard use toggles in the project snapshot', () => {
    resetDesignSite();
    updateCourtyardUse('supportsParking', false);
    const snap = snapshotDesignSite();
    resetDesignSite();
    restoreDesignSite(snap);

    expect(designSiteMetrics().plotAreaM2).toBe(178.5);
    expect(snap.courtyard.supportsParking).toBe(false);
    resetDesignSite();
  });

  it('resets inherited site settings when a legacy project has no site snapshot', () => {
    updateDesignSite({ plotWidthMm: 24000, plotDepthMm: 24000 });
    restoreDesignSite(undefined);

    expect(designSiteMetrics().plotAreaM2).toBe(178.5);
    expect(designSiteMetrics().buildingFootprintM2).toBe(114.2);
    resetDesignSite();
  });

  it('keeps polygon outline in snapshots and restores it', () => {
    resetDesignSite();
    updateDesignSite({ plotWidthMm: 12000, plotDepthMm: 13000 });
    const outline = [
      { x: 0, y: 0 },
      { x: 12000, y: 0 },
      { x: 12000, y: 8000 },
      { x: 5000, y: 8000 },
      { x: 5000, y: 13000 },
      { x: 0, y: 13000 },
    ];
    setDesignSiteOutline(outline);
    const snap = snapshotDesignSite();

    resetDesignSite();
    restoreDesignSite(snap);

    expect(snapshotDesignSite().outline).toEqual(outline);
  });

  it('changing rectangular dimensions clears a stale polygon outline', () => {
    resetDesignSite();
    setDesignSiteOutline([{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 0, y: 10000 }]);
    updateDesignSite({ plotWidthMm: 18000 });

    expect(snapshotDesignSite().outline).toBeUndefined();
  });

  it('uses polygon area for site metrics', () => {
    resetDesignSite();
    updateDesignSite({ plotWidthMm: 12000, plotDepthMm: 13000 });
    setBuildingFootprint(4500, 6000, 2);
    setDesignSiteOutline([
      { x: 0, y: 0 },
      { x: 12000, y: 0 },
      { x: 12000, y: 8000 },
      { x: 5000, y: 8000 },
      { x: 5000, y: 13000 },
      { x: 0, y: 13000 },
    ]);

    const metrics = designSiteMetrics();
    expect(metrics.plotAreaM2).toBe(121);
    expect(metrics.courtyardAreaM2).toBe(94);
  });

  it('keeps manual zone rectangles in snapshots', () => {
    resetDesignSite();
    setDesignSiteZoneRect('zone-parking', { x: 1000, y: 1000, w: 2500, h: 5300 });
    const snap = snapshotDesignSite();
    resetDesignSite();
    restoreDesignSite(snap);

    expect(snapshotDesignSite().zoneRects?.['zone-parking']).toEqual({
      x: 1000,
      y: 1000,
      w: 2500,
      h: 5300,
    });
  });
});
