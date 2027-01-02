// @vitest-environment jsdom
// 成长守护 · 前端接线与渲染守门（方案 §9 场景 11、12）。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const root = path.resolve(__dirname, '../../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('成长守护 · 接入学习模式且不新增一级模式', () => {
  it('路由归 learning，视图进入模式构建期清单与插件路由', () => {
    const router = read('packages/ui/src/router/index.ts');
    expect(router).toContain("'/learning/guardian': 'learning'");
    const plugin = read('apps/server/src/plugins/learning-mode.ts');
    expect(plugin).toContain("path: '/learning/guardian'");
    expect(plugin).toContain("component: 'views/GuardianWorkbench.vue'");
    const generated = read('packages/ui/src/generated/build-modes.ts');
    expect(generated).toContain('"views/GuardianWorkbench.vue"');
    const catalog = JSON.parse(read('build/modes.catalog.json'));
    expect(catalog.modes.learning.views).toContain('views/GuardianWorkbench.vue');
    // 不新增顶层模式：移动七模式白名单保持不变
    const mobile = JSON.parse(read('build/mobile.catalog.json'));
    expect(mobile.profiles.default.modes).toEqual(['office', 'qa', 'design-studio', 'novel', 'learning', 'visual-learning', 'career']);
  });

  it('LearningV2 总览提供桌面与移动「成长守护」入口', () => {
    const v2 = read('packages/ui/src/views/LearningV2.vue');
    expect(v2).toContain('data-guardian-entry');
    expect(v2).toContain('data-mobile-guardian-entry');
    expect(v2).toContain("appRouter.push('/learning/guardian')");
  });

  it('学生单步台不出现规则设置与题库列表，家长端写清应用内守护边界', () => {
    const session = read('packages/ui/src/components/guardian/GuardianStudySession.vue');
    expect(session).toContain('data-guardian-study');
    expect(session).not.toContain('临时解锁');
    expect(session).not.toContain('GuardianBank');
    const wb = read('packages/ui/src/views/GuardianWorkbench.vue');
    expect(wb).toContain('data-guardian-workbench');
    expect(wb).toContain('未获得系统权限时不能计量或限制第三方应用');
    expect(wb).not.toContain('document.getElementById');
  });

  it('所有守护请求统一走 apiFetch（自动带授权门禁 x-license）', () => {
    const api = read('packages/ui/src/components/guardian/guardian-api.ts');
    expect(api).toContain("import { apiFetch } from '../../api/client'");
    expect(api).toContain('/api/learning/guardian');
    expect(api).not.toContain('fetch(');
  });

  it('P1/P2 接线齐全：扫码绑定、文件直传、变式、特殊日程、遥控器与原生守护', () => {
    const api = read('packages/ui/src/components/guardian/guardian-api.ts');
    expect(api).toContain('pairCode:');
    expect(api).toContain('redeemPair:');
    expect(api).toContain('parseFile:');
    expect(api).toContain('variants:');
    expect(api).toContain('wrongQuestions:');
    const bank = read('packages/ui/src/components/guardian/GuardianBank.vue');
    expect(bank).toContain('type="file"');
    expect(bank).toContain('错题变式');
    const wb = read('packages/ui/src/views/GuardianWorkbench.vue');
    expect(wb).toContain('generatePairCode');
    expect(wb).toContain('parseCalendarInput');
    expect(wb).toContain("nativeAction('start')");
    const session = read('packages/ui/src/components/guardian/GuardianStudySession.vue');
    expect(session).toContain('onKeydown');
    expect(session).toContain('ArrowDown');
    const bridge = read('packages/ui/src/native/guardian.ts');
    expect(bridge).toContain('Plugins?.Guardian');
    expect(bridge).toContain('capabilityLevel');
    const catalog = JSON.parse(read('build/mobile.catalog.json'));
    expect(catalog.profiles.guardian.modes).toEqual(['office', 'learning', 'visual-learning']);
    const manifest = read('apps/mobile/android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('GuardianLockService');
    expect(manifest).toContain('PACKAGE_USAGE_STATS');
    expect(manifest).toContain('LEANBACK_LAUNCHER');
    const main = read('apps/mobile/android/app/src/main/java/com/yanzhi/mobile/MainActivity.java');
    expect(main).toContain('com.yanzhi.mobile.guardian.GuardianPlugin');
  });
});

describe('成长守护 · 空态渲染', () => {
  it('无孩子档案时显示引导而非白屏', async () => {
    vi.resetModules();
    vi.doMock('../api/client', () => ({
      apiFetch: vi.fn(async (url: string) => {
        if (url.endsWith('/pin/status')) return { data: { enabled: false } };
        if (url.endsWith('/children')) return { data: [] };
        return { data: {} };
      }),
    }));
    const { createApp, nextTick } = await import('vue');
    const { createPinia } = await import('pinia');
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const { default: GuardianWorkbench } = await import('./GuardianWorkbench.vue');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(GuardianWorkbench);
    app.use(createPinia());
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/learning/guardian', component: GuardianWorkbench }] });
    await router.push('/learning/guardian');
    await router.isReady();
    app.use(router);
    app.mount(host);
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.querySelector('[data-guardian-workbench]')).toBeTruthy();
    expect(host.textContent).toContain('还没有孩子档案');
    app.unmount();
    host.remove();
    vi.doUnmock('../api/client');
  });
});
