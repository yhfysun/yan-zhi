import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('数控工作室独立 Pro 模式接线', () => {
  it('模式、插件、Pro 档、路由、构建生成表与 RBAC 同步登记', () => {
    const modes = read('../../../../build/modes.catalog.json');
    const plugins = read('../../../../build/plugins.catalog.json');
    const license = read('../../../../apps/server/src/license.ts');
    const router = read('../router/index.ts');
    const generated = read('../generated/build-modes.ts');
    const rbac = read('../../../../apps/server/src/rbac.ts');
    const index = read('../../../../apps/server/src/index.ts');

    expect(modes).toContain('"cnc-studio"');
    expect(modes).toContain('"route": "/cnc-studio"');
    expect(modes).toMatch(/"pro": \[[^\]]*"cnc-studio"/);
    expect(plugins).toContain('"backendEntry": "apps/server/src/plugins/cnc-studio.ts"');
    expect(license).toContain("'cnc-studio'");
    expect(router).toContain("'/cnc-studio': 'cnc-studio'");
    expect(generated).toContain('"cnc-studio": () => import(\'../views/CncStudioWorkbench.vue\')');
    expect(rbac).toContain("id: 'menu.cnc-studio'");
    expect(index).toContain("registerPkgOrSource('cnc-studio'");
  });

  it('工作台具备参数化三维、确定性检查、提案审阅与真实 STL/JSON 导出', () => {
    const source = read('./CncStudioWorkbench.vue');
    const model = read('../components/cnc-studio/cncStudioModel.ts');
    const geometry = read('../components/cnc-studio/cncStudioGeometry.ts');
    const stage = read('../components/cnc-studio/CncModelStage.vue');
    const manual = read('../components/cnc-studio/cad/CadManualWorkbench.vue');
    const evaluator = read('../components/cnc-studio/cad/cadEvaluator.ts');
    const worker = read('../components/cnc-studio/cad/cadWorker.ts');
    const runtime = read('../components/cnc-studio/cad/cadRuntime.ts');

    expect(source).toContain('<CncModelStage');
    expect(source).toContain('<CadManualWorkbench');
    expect(source).toContain('<CncAssistant');
    expect(source).toContain('<CncDevicePanel');
    expect(source).toContain('设备与发送');
    expect(source).toContain('接受变更');
    expect(source).toContain('暂不采用');
    expect(source).toContain('导出 STL');
    expect(source).toContain('JSON');
    expect(source).toContain('原型估算 · 非 G-code');
    expect(model).toContain("format: 'yanzhi.cnc-studio.project'");
    expect(model).toContain('createCncProposal');
    expect(model).toContain('validateCncPrint');
    expect(geometry).toContain('serializeCncAsciiStl');
    expect(stage).toContain('WebGL');
    expect(stage).toContain('三维视口暂不可用');
    expect(manual).toContain('CadModelStage');
    expect(manual).toContain('CadSketchEditor');
    expect(manual).toContain('B-Rep');
    expect(manual).toContain('导出可编辑 STEP');
    expect(manual).toContain('钣金基体');
    expect(manual).toContain('曲面放样');
    expect(manual).toContain('路径扫描');
    expect(evaluator).toContain('measureVolume');
    expect(evaluator).toContain('exportCadStepBytes');
    expect(worker).toContain('initCadRuntime');
    expect(runtime).toContain('replicad-opencascadejs/wasm?url');
    expect(runtime).toContain('manifold-3d/manifold.wasm?url');
  });

  it('设备直连、真实切片和 Bambu 官方交接在 UI 中都有明确入口', () => {
    const panel = read('../components/cnc-studio/CncDevicePanel.vue');
    const adapters = read('../../../../apps/server/src/plugins/cnc-studio/device-adapters.ts');
    const guard = read('../../../../apps/desktop/url-guard.cjs');
    expect(panel).toContain('OctoPrint');
    expect(panel).toContain('Moonraker / Klipper');
    expect(panel).toContain('PrusaLink');
    expect(panel).toContain('GRBL CNC');
    expect(panel).toContain('Bambu Connect');
    expect(panel).toContain('本地制造包');
    expect(panel).toContain('仅上传，不启动');
    expect(panel).toContain('上传并启动打印');
    expect(panel).toContain('我已现场确认');
    expect(panel).toContain('/plugin/cnc-studio/slicers/slice');
    expect(adapters).toContain('start && !confirm');
    expect(guard).toContain('isSafeBambuConnectUrl');
  });

  it('产品边界写得明确：不把规则估算冒充真实切片、载荷或安全验证', () => {
    const source = read('./CncStudioWorkbench.vue');
    const model = read('../components/cnc-studio/cncStudioModel.ts');
    const seed = read('../../../../apps/server/src/plugins/cnc-studio/seed.ts');
    expect(model).toContain('不校核真实载荷');
    expect(source).toContain('原型估算 · 非 G-code');
    expect(seed).toContain('不能把本原型的规则检查、体积/时间估算称为真实切片结果或 G-code 验证');
    expect(seed).toContain('AI 生成或修改 3D 网格不能天然视为可打印');
  });
});
