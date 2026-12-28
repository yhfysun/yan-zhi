// ygeo 同口径回归基准（2026-12-27，对标 Sculta README 评测表）。
// 指标：冷启动 ms（首用例执行耗时）、完成 token（脚本 + 摘要估算）、pass rate（12 用例断言通过率）。
// 纯测试代码，不引入任何外部建模内核；可被 vitest 导入，也可 CLI 运行：
//   pnpm bench:ygeo
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipe } from '../packages/shared/src/geometry/pipe';
import { analyzeManifold, signedVolume } from '../packages/shared/src/geometry/mesh';
import { estimateTokens } from '../packages/shared/src/utils/index';

export interface YgeoBenchmarkCase {
  id: string;
  title: string;
  script: string;
  /** 断言：返回错误说明或空串表示通过 */
  assert: (result: { model: ReturnType<typeof runPipe>['model']; ms: number }) => string;
}

function close(actual: number, expected: number, tolerance: number): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

function expectWatertight(part: ReturnType<typeof runPipe>['model']['parts'][number]): string {
  const report = analyzeManifold(part.mesh);
  return report.watertight ? '' : '网格不水密';
}

export const YGEO_BENCHMARK_CASES: YgeoBenchmarkCase[] = [
  {
    id: 'box',
    title: '长方体体积',
    script: 'units("mm")\nbox = box(10, 20, 30)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return close(signedVolume(part.mesh), 6000, 1) ? '' : '体积应为 6000';
    },
  },
  {
    id: 'cyl',
    title: '圆柱体积',
    script: 'units("mm")\nrod = cyl(10, 20, segs=64)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return close(signedVolume(part.mesh), Math.PI * 100 * 20, 20) ? '' : '圆柱体积偏差过大';
    },
  },
  {
    id: 'sphere',
    title: '球体水密与体积',
    script: 'units("mm")\nball = sphere(10, segs=32)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      const watertight = expectWatertight(part);
      if (watertight) return watertight;
      return close(signedVolume(part.mesh), (4 / 3) * Math.PI * 1000, 120) ? '' : '球体体积偏差过大';
    },
  },
  {
    id: 'cone',
    title: '圆锥体积',
    script: 'units("mm")\ncone = cone(10, 20, segs=48)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return close(signedVolume(part.mesh), (1 / 3) * Math.PI * 100 * 20, 40) ? '' : '圆锥体积偏差过大';
    },
  },
  {
    id: 'torus',
    title: '圆环水密',
    script: 'units("mm")\nring = torus(20, 5, segs=48)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      const watertight = expectWatertight(part);
      if (watertight) return watertight;
      return signedVolume(part.mesh) > 0 ? '' : '圆环体积应为正';
    },
  },
  {
    id: 'prism',
    title: '六棱柱体积',
    script: 'units("mm")\nhex = prism(6, 10, 20)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return signedVolume(part.mesh) > 0 ? '' : '棱柱体积应为正';
    },
  },
  {
    id: 'hole',
    title: '通孔体积与解析解一致',
    script: 'units("mm")\nplate = box(100, 100, 10) | hole(10, at=[(0, 0, 5)], segs=64)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      const expected = 100 * 100 * 10 - Math.PI * 100 * 10;
      return close(signedVolume(part.mesh), expected, 30) ? '' : '通孔体积偏差过大';
    },
  },
  {
    id: 'bevel',
    title: '倒角后仍水密',
    script: 'units("mm")\nbox = box(40, 30, 10) | bevel(outer_rim, 2)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return expectWatertight(part) || (signedVolume(part.mesh) > 0 ? '' : '倒角后体积应为正');
    },
  },
  {
    id: 'translate',
    title: '平移后包围盒位置',
    script: 'units("mm")\nbox = box(10, 10, 10) | translate((30, 0, 0))\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      const xs = part.mesh.positions.filter((_, i) => i % 3 === 0);
      const minX = Math.min(...xs);
      return close(minX, 25, 1e-6) ? '' : `平移后 minX 应为 25，实际 ${minX}`;
    },
  },
  {
    id: 'rotate',
    title: '旋转后仍水密',
    script: 'units("mm")\nbox = box(20, 10, 5) | rotate("z", 90)\n',
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      return expectWatertight(part) || (signedVolume(part.mesh) > 0 ? '' : '旋转后体积应为正');
    },
  },
  {
    id: 'stack-contact',
    title: '两件叠放与接触图',
    script: 'units("mm")\nbase = box(10, 10, 2)\ncap = box(4, 4, 1) | on(base)\ncontact()\n',
    assert: ({ model }) => {
      if (model.parts.length !== 2) return '应产出两个部件';
      const contact = model.observations.find((o) => o.kind === 'contact');
      return contact ? '' : '缺少 contact 观察结果';
    },
  },
  {
    id: 'flange',
    title: '四孔法兰 + 倒角 + 多产物',
    script: [
      'units("mm")',
      'flange = box(120, 80, 12)',
      '  | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)',
      '  | hole(12, at=[(-40, -20, 6), (40, -20, 6), (-40, 20, 6), (40, 20, 6)], segs=32)',
      '  | bevel(outer_rim, 2)',
      'out(["glb", "svg"])',
      '',
    ].join('\n'),
    assert: ({ model }) => {
      const part = model.parts[0];
      if (!part) return '没有产出部件';
      if (part.features.filter((f) => f.kind === 'hole').length !== 4) return '应有 4 个孔';
      const watertight = expectWatertight(part);
      if (watertight) return watertight;
      if (JSON.stringify(model.requestedOutputs) !== JSON.stringify(['glb', 'svg'])) return '产物列表不符';
      return signedVolume(part.mesh) > 0 ? '' : '法兰体积应为正';
    },
  },
];

export interface YgeoBenchmarkCaseResult {
  id: string;
  title: string;
  ok: boolean;
  error: string;
  ms: number;
  tokens: number;
}

export interface YgeoBenchmarkResult {
  coldStartMs: number;
  totalMs: number;
  totalTokens: number;
  totalCases: number;
  passed: number;
  passRate: number;
  cases: YgeoBenchmarkCaseResult[];
}

export function runYgeoBenchmark(): YgeoBenchmarkResult {
  const startedAt = performance.now();
  const cases: YgeoBenchmarkCaseResult[] = [];
  let coldStartMs = 0;
  for (let i = 0; i < YGEO_BENCHMARK_CASES.length; i += 1) {
    const item = YGEO_BENCHMARK_CASES[i];
    const t0 = performance.now();
    let error = '';
    try {
      const { model } = runPipe(item.script, { strict: true });
      error = item.assert({ model, ms: performance.now() - t0 });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const ms = Math.round((performance.now() - t0) * 100) / 100;
    if (i === 0) coldStartMs = ms;
    cases.push({
      id: item.id,
      title: item.title,
      ok: !error,
      error,
      ms,
      tokens: estimateTokens(item.script),
    });
  }
  const passed = cases.filter((c) => c.ok).length;
  const totalTokens = cases.reduce((sum, c) => sum + c.tokens, 0);
  return {
    coldStartMs,
    totalMs: Math.round((performance.now() - startedAt) * 100) / 100,
    totalTokens,
    totalCases: cases.length,
    passed,
    passRate: cases.length ? passed / cases.length : 0,
    cases,
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const result = runYgeoBenchmark();
  console.log('ygeo 同口径回归基准（冷启动 / 完成 token / pass rate）');
  console.log(`冷启动: ${result.coldStartMs}ms | 完成 token: ${result.totalTokens} | 通过率: ${result.passed}/${result.totalCases} (${(result.passRate * 100).toFixed(1)}%)`);
  for (const c of result.cases) {
    console.log(`${c.ok ? '✓' : '✗'} ${c.id.padEnd(14)} ${String(c.ms).padStart(7)}ms  ${String(c.tokens).padStart(4)} tok  ${c.error || c.title}`);
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  }
  if (result.passed !== result.totalCases) process.exitCode = 1;
}
