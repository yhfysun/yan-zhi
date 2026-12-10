import { describe, expect, it } from 'vitest';
import {
  VISUAL_LEARNING_SCENES,
  describeQuadratic,
  binomialDistribution,
  magneticFieldAt,
  sampleKinematics,
  sampleQuadratic,
  surfaceHeight,
  solveCircuit,
  solveThinLens,
  transformLinearPoint,
  visualLearningSceneForCourse,
  visualLearningSubjectForKey,
} from './visual-learning-scenes.js';

describe('visual learning scenes', () => {
  it('publishes eleven complete learning scenes across math, physics and medicine', () => {
    expect(VISUAL_LEARNING_SCENES.map((scene) => scene.id)).toEqual([
      'mechanical-fit',
      'prism-geometry',
      'quadratic',
      'kinematics',
      'linear-transform',
      'surface',
      'electromagnetic-field',
      'medical-anatomy',
      'circuit',
      'probability-distribution',
      'optics',
    ]);
    expect(new Set(VISUAL_LEARNING_SCENES.map((scene) => scene.subject))).toEqual(
      new Set(['数学', '物理', '医学']),
    );
    for (const scene of VISUAL_LEARNING_SCENES) {
      expect(scene.steps.length).toBeGreaterThanOrEqual(4);
      expect(scene.fallback.trim().length).toBeGreaterThan(0);
      expect(scene.boundary.trim().length).toBeGreaterThan(0);
    }
  });

  it('describes the vertex, direction, and axis of a quadratic function', () => {
    const summary = describeQuadratic({ a: -2, h: -1, k: 4 });
    expect(summary.vertex).toEqual({ x: -1, y: 4 });
    expect(summary.axis).toBe('x = -1');
    expect(summary.direction).toBe('向下');
    expect(summary.stretch).toBe('更窄');
  });

  it('samples the same quadratic equation used by the graph', () => {
    const points = sampleQuadratic({ a: 2, h: 1, k: -3 }, [-1, 1, 3]);
    expect(points.map((point) => point.y)).toEqual([5, -3, 5]);
  });

  it('keeps position and velocity consistent with uniform acceleration', () => {
    const samples = sampleKinematics({
      initialPosition: 0,
      initialVelocity: 2,
      acceleration: 4,
      duration: 3,
      samples: 4,
    });
    expect(samples).toHaveLength(4);
    expect(samples[3].t).toBe(3);
    expect(samples[3].position).toBe(24);
    expect(samples[3].velocity).toBe(14);
  });

  it('applies rotation, scale and shear to a point in a stable order', () => {
    const point = transformLinearPoint(
      { rotation: Math.PI / 2, scaleX: 2, scaleY: 1, shear: 0 },
      { x: 1, y: 0, z: 0 },
    );
    expect(point.x).toBeCloseTo(0);
    expect(point.y).toBeCloseTo(2);
    expect(point.z).toBe(0);
  });

  it('evaluates the same surface equation used by the 3D mesh', () => {
    expect(surfaceHeight(
      { curvature: 0.35, cross: 0.2, offset: 0.5 },
      { x: 2, y: -1 },
    )).toBeCloseTo(1.15);
  });

  it('turns a straight current into a tangential magnetic field', () => {
    const field = magneticFieldAt(
      { current: 2, fieldScale: 0.5 },
      { x: 1, y: 0, z: 3 },
    );
    expect(field.x).toBeCloseTo(0);
    expect(field.y).toBeCloseTo(1);
    expect(field.z).toBe(0);
    expect(field.magnitude).toBeCloseTo(1);
  });

  it('preserves the current learning subject and course when opening visual learning', () => {
    expect(visualLearningSubjectForKey('math')).toBe('数学');
    expect(visualLearningSubjectForKey('physics')).toBe('物理');
    expect(visualLearningSubjectForKey('medicine')).toBe('医学');
    expect(visualLearningSceneForCourse('math', '二次函数：参数如何改变图像')).toBe('quadratic');
    expect(visualLearningSceneForCourse('physics', '运动学：位置、速度与加速度')).toBe('kinematics');
    expect(visualLearningSceneForCourse('physics', '磁场与电磁感应')).toBe('electromagnetic-field');
    expect(visualLearningSceneForCourse('physics', '电路、电流与电阻')).toBe('circuit');
    expect(visualLearningSceneForCourse('physics', '光的反射、折射与成像')).toBe('optics');
    expect(visualLearningSceneForCourse('math', '随机变量与分布')).toBe('probability-distribution');
    expect(visualLearningSceneForCourse('medicine', '呼吸系统')).toBe('medical-anatomy');
    expect(visualLearningSceneForCourse('english', '长篇阅读')).toBeNull();
  });

  it('solves series and parallel circuits from the same inputs', () => {
    const series = solveCircuit({
      mode: 'series', voltage: 12, resistance1: 2, resistance2: 4,
    });
    expect(series.equivalentResistance).toBe(6);
    expect(series.totalCurrent).toBe(2);
    expect(series.branchVoltages).toEqual([4, 8]);

    const parallel = solveCircuit({
      mode: 'parallel', voltage: 12, resistance1: 2, resistance2: 4,
    });
    expect(parallel.equivalentResistance).toBeCloseTo(4 / 3);
    expect(parallel.totalCurrent).toBe(9);
    expect(parallel.branchCurrents).toEqual([6, 3]);
  });

  it('keeps the binomial distribution normalized and reports its center', () => {
    const summary = binomialDistribution({ trials: 10, probability: 0.4 });
    expect(summary.probabilities).toHaveLength(11);
    expect(summary.probabilities.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
    expect(summary.expectedValue).toBe(4);
    expect(summary.variance).toBeCloseTo(2.4);
    expect(summary.mostLikely).toBe(4);
  });

  it('distinguishes real, virtual and no-image thin-lens cases', () => {
    const real = solveThinLens({ objectDistance: 30, focalLength: 10, objectHeight: 4 });
    expect(real.imageDistance).toBe(15);
    expect(real.magnification).toBe(-0.5);
    expect(real.kind).toBe('实像');
    expect(real.orientation).toBe('倒立');

    const virtual = solveThinLens({ objectDistance: 5, focalLength: 10, objectHeight: 4 });
    expect(virtual.imageDistance).toBe(-10);
    expect(virtual.kind).toBe('虚像');
    expect(virtual.orientation).toBe('正立');

    expect(solveThinLens({ objectDistance: 10, focalLength: 10, objectHeight: 4 }).kind).toBe('不成像');
  });
});
