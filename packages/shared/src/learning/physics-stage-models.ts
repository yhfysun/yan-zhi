// 视觉学习场景 · 参数化物理模型（热学 / 机械波 / 磁场合成）。
//
// 这些纯函数是 UI 侧 ThermalStage / WaveStage / MagneticSuperpositionStage
// 的数据契约：只做教学级别的物理计算与采样，不做任何 DOM / 渲染。
// 单位约定：热学 SI（J、kg、J/(kg·°C)、s）；波动 SI（m、Hz、s）；
// 磁场用 μT（B = 0.2·I / r，r 以米计）。

// ---------- 热学（Q = P·t，ΔT = Q/(m·c)，沸腾封顶 100 °C） ----------

export interface ThermalParameters {
  /** 加热功率 P（W） */
  power: number;
  /** 被加热物质质量 m（kg） */
  mass: number;
  /** 比热容 c（J/(kg·°C)） */
  specificHeat: number;
  /** 初始温度 T0（°C） */
  initialTemperature: number;
  /** 观察时长（s） */
  duration: number;
}

export interface ThermalSample {
  /** 时间（s） */
  t: number;
  /** 温度（°C） */
  temperature: number;
}

export interface ThermalSummary {
  /** 观察时长内吸收的总热量 Q（J） */
  heat: number;
  /** 温升 ΔT（°C） */
  temperatureRise: number;
  /** 末温（°C） */
  finalTemperature: number;
  /** 沸腾时刻（s）；当时间内不会沸腾时为 null */
  timeToBoil: number | null;
}

const THERMAL_SAMPLE_COUNT = 121;
const BOILING_TEMPERATURE = 100;

function thermalRate(parameters: ThermalParameters): number {
  const denominator = Math.max(1e-6, parameters.mass * Math.max(1e-6, parameters.specificHeat));
  return Math.max(0, parameters.power) / denominator;
}

export function describeThermal(parameters: ThermalParameters): ThermalSummary {
  const duration = Math.max(0, parameters.duration);
  const heat = Math.max(0, parameters.power) * duration;
  const rate = thermalRate(parameters);
  const unconstrained = parameters.initialTemperature + rate * duration;
  const finalTemperature = Math.min(BOILING_TEMPERATURE, unconstrained);
  const boilSeconds = parameters.initialTemperature < BOILING_TEMPERATURE && rate > 0
    ? (BOILING_TEMPERATURE - parameters.initialTemperature) / rate
    : Infinity;
  return {
    heat,
    temperatureRise: finalTemperature - parameters.initialTemperature,
    finalTemperature,
    timeToBoil: Number.isFinite(boilSeconds) && boilSeconds <= duration
      ? boilSeconds
      : null,
  };
}

export function sampleThermal(parameters: ThermalParameters): ThermalSample[] {
  const duration = Math.max(1e-6, parameters.duration);
  const rate = thermalRate(parameters);
  return Array.from({ length: THERMAL_SAMPLE_COUNT }, (_, index) => {
    const t = duration * index / (THERMAL_SAMPLE_COUNT - 1);
    return {
      t,
      temperature: Math.min(
        BOILING_TEMPERATURE,
        parameters.initialTemperature + rate * t,
      ),
    };
  });
}

// ---------- 机械波（y = A·sin(2π(x/λ − f·t))，v = λ·f，T = 1/f） ----------

export interface WaveParameters {
  /** 波长 λ（m） */
  wavelength: number;
  /** 频率 f（Hz） */
  frequency: number;
  /** 振幅 A（m） */
  amplitude: number;
  /** 观察时刻 t（s） */
  time: number;
}

export interface WaveSample {
  /** 传播方向坐标（m） */
  x: number;
  /** 位移（m） */
  y: number;
}

export interface WaveSummary {
  /** 波速 v = λ·f（m/s） */
  waveSpeed: number;
  /** 周期 T = 1/f（s）；f ≤ 0 时为 Infinity */
  period: number;
}

export function describeWave(parameters: WaveParameters): WaveSummary {
  const frequency = parameters.frequency;
  return {
    waveSpeed: Math.abs(parameters.wavelength) * Math.abs(frequency),
    period: frequency > 0 ? 1 / frequency : Infinity,
  };
}

export function sampleWave(parameters: WaveParameters, xs: readonly number[]): WaveSample[] {
  const wavelength = Math.max(1e-6, Math.abs(parameters.wavelength));
  const amplitude = parameters.amplitude;
  const frequency = parameters.frequency;
  const time = parameters.time;
  return xs.map((x) => ({
    x,
    y: amplitude * Math.sin(2 * Math.PI * (x / wavelength - frequency * time)),
  }));
}

// ---------- 磁场合成（两根平行长直导线，B = 0.2·I / r，μT） ----------

export interface MagneticSuperpositionParameters {
  /** 导线 1 电流 I1（A，正=流出纸面） */
  current1: number;
  /** 导线 2 电流 I2（A） */
  current2: number;
  /** 两导线间距 d（m） */
  separation: number;
  /** 探针位置 x（m，导线 1 位于 x=0，导线 2 位于 x=d） */
  probeX: number;
}

export interface MagneticFieldAtProbe {
  /** 磁场大小（μT） */
  magnitude: number;
  /** 带方向的 y 分量（μT，正=向上） */
  y: number;
}

export interface MagneticSuperpositionResult {
  field1: MagneticFieldAtProbe;
  field2: MagneticFieldAtProbe;
  total: MagneticFieldAtProbe;
  /** 零场点 x（m）；无有限零场点时为 null */
  nullPointX: number | null;
  /** 两导线电流是否同向 */
  sameDirection: boolean;
}

const PROBE_MIN_DISTANCE = 0.01;

function magneticFieldY(current: number, distance: number): number {
  if (Math.abs(distance) < PROBE_MIN_DISTANCE) return 0;
  return 0.2 * current / distance;
}

export function superposeMagneticFields(
  parameters: MagneticSuperpositionParameters,
): MagneticSuperpositionResult {
  const separation = Math.max(1e-6, parameters.separation);
  const probeX = parameters.probeX;
  const y1 = magneticFieldY(parameters.current1, probeX);
  const y2 = magneticFieldY(parameters.current2, probeX - separation);
  const total = y1 + y2;
  const sameDirection = parameters.current1 * parameters.current2 > 0;
  const sum = parameters.current1 + parameters.current2;
  const nullPointX = Math.abs(sum) > 1e-9
    ? parameters.current1 * separation / sum
    : null;
  return {
    field1: { magnitude: Math.abs(y1), y: y1 },
    field2: { magnitude: Math.abs(y2), y: y2 },
    total: { magnitude: Math.abs(total), y: total },
    nullPointX,
    sameDirection,
  };
}
