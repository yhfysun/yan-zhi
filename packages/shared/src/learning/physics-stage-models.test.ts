import { describe, expect, it } from 'vitest';
import {
  describeThermal,
  sampleThermal,
  describeWave,
  sampleWave,
  superposeMagneticFields,
} from './physics-stage-models.js';

describe('thermal stage model', () => {
  const params = {
    power: 2000,
    mass: 2,
    specificHeat: 4200,
    initialTemperature: 20,
    duration: 300,
  };

  it('computes heat, temperature rise and boil time', () => {
    const summary = describeThermal(params);
    // 沸腾时刻 = m·c·(100−T0)/P = 2·4200·80/2000 = 336 s > 300 s
    expect(summary.timeToBoil).toBeNull();
    expect(summary.heat).toBe(600_000);
    expect(summary.temperatureRise).toBeCloseTo(600_000 / 8400, 5);
    expect(summary.finalTemperature).toBeLessThan(100);
  });

  it('caps samples at boiling temperature and reports boil time when reached', () => {
    const summary = describeThermal({ ...params, duration: 400 });
    expect(summary.timeToBoil).toBeCloseTo(336, 5);
    const samples = sampleThermal({ ...params, duration: 400 });
    expect(samples[0].temperature).toBe(20);
    expect(samples[samples.length - 1].temperature).toBe(100);
    const afterBoil = samples.find((sample) => sample.t >= 337);
    expect(afterBoil?.temperature).toBeCloseTo(100, 1);
  });
});

describe('wave stage model', () => {
  it('computes speed and period', () => {
    const summary = describeWave({ wavelength: 2, frequency: 4, amplitude: 0.5, time: 0 });
    expect(summary.waveSpeed).toBe(8);
    expect(summary.period).toBeCloseTo(0.25, 10);
  });

  it('samples y = A·sin(2π(x/λ − f·t))', () => {
    const params = { wavelength: 1, frequency: 1, amplitude: 2, time: 0 };
    const [zero] = sampleWave(params, [0]);
    expect(zero.y).toBeCloseTo(0, 12);
    const [quarter] = sampleWave(params, [0.25]);
    expect(quarter.y).toBeCloseTo(2, 10);
    const moving = sampleWave({ ...params, time: 0.25 }, [0.25]);
    expect(moving[0].y).toBeCloseTo(0, 10);
  });
});

describe('magnetic superposition model', () => {
  it('finds the null point between same-direction currents', () => {
    const result = superposeMagneticFields({
      current1: 4,
      current2: 2,
      separation: 3,
      probeX: 2,
    });
    expect(result.sameDirection).toBe(true);
    // x = d·I1/(I1+I2) = 3·4/6 = 2
    expect(result.nullPointX).toBeCloseTo(2, 10);
    expect(result.total.magnitude).toBeCloseTo(Math.abs(0.2 * 4 / 2 + 0.2 * 2 / (2 - 3)), 10);
  });

  it('returns null when opposite equal currents cancel everywhere finite', () => {
    const result = superposeMagneticFields({
      current1: 2,
      current2: -2,
      separation: 1,
      probeX: 0.5,
    });
    expect(result.sameDirection).toBe(false);
    expect(result.nullPointX).toBeNull();
  });
});
