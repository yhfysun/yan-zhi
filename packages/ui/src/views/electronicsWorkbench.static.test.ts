import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('电子工坊独立 Pro 模式接线', () => {
  it('模式、插件、Pro 档、路由、构建表、RBAC 与打包矩阵同步登记', () => {
    const modes = read('../../../../build/modes.catalog.json');
    const plugins = read('../../../../build/plugins.catalog.json');
    const license = read('../../../../apps/server/src/license.ts');
    const router = read('../router/index.ts');
    const generated = read('../generated/build-modes.ts');
    const rbac = read('../../../../apps/server/src/rbac.ts');
    const index = read('../../../../apps/server/src/index.ts');
    expect(modes).toContain('"electronics-studio"');
    expect(modes).toContain('"route": "/electronics-studio"');
    expect(plugins).toContain('"backendEntry": "apps/server/src/plugins/electronics-studio.ts"');
    expect(license).toContain("'electronics-studio'");
    expect(router).toContain("'/electronics-studio': 'electronics-studio'");
    expect(generated).toContain('"electronics-studio": () => import(\'../views/ElectronicsWorkbench.vue\')');
    expect(rbac).toContain("id: 'menu.electronics-studio'");
    expect(index).toContain("registerPkgOrSource('electronics-studio'");
  });

  it('工作台同时提供打板、机器人、懒人开关和跨 CNC/嵌入式入口', () => {
    const workbench = read('./ElectronicsWorkbench.vue');
    const board = read('../components/electronics/ElectronicsBoardStudio.vue');
    const robot = read('../components/electronics/ElectronicsRobotLab.vue');
    const smart = read('../components/electronics/ElectronicsSmartSwitch.vue');
    const model = read('../components/electronics/electronicsStudioModel.ts');
    const circuit = read('../components/electronics/ElectronicsCircuitStudio.vue');
    expect(workbench).toContain('<ElectronicsCircuitStudio');
    expect(circuit).toContain('<ElectronicsBoardStudio');
    expect(workbench).toContain('<ElectronicsRobotLab');
    expect(workbench).toContain('<ElectronicsSmartSwitch');
    expect(workbench).toContain('去 CNC 做外壳');
    expect(workbench).toContain('烧录调试');
    expect(board).toContain('Gerber / 钻孔 ZIP');
    expect(board).toContain('BOM CSV');
    expect(robot).toContain('firmware.ino');
    expect(smart).toContain('lazy-switch.yaml');
    expect(smart).toContain('模拟断电重启');
    expect(robot).toContain("format: 'yanzhi.electronics.robot'");
    expect(model).toContain('restore_mode:');
    expect(model).toContain('未做载流、阻抗、间距、丝印和生产签核');
  });

  it('危险边界在界面和场景提示词中显式存在', () => {
    const smart = read('../components/electronics/ElectronicsSmartSwitch.vue');
    const model = read('../components/electronics/electronicsStudioModel.ts');
    const seed = read('../../../../apps/server/src/plugins/electronics-studio/seed.ts');
    expect(smart).toContain('ALWAYS_OFF · 始终关闭（推荐）');
    expect(smart).toContain('低电压控制侧');
    expect(model).toContain('不得裸露带电端子');
    expect(seed).toContain('不得指导新手直接绘制裸露 220V PCB');
    expect(seed).toContain('行为仿真不是物理验证');
  });
});
