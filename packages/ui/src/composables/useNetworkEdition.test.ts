import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isNetworkEditionProduct } from './useNetworkEdition';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('网络版产品判定', () => {
  it('本地个人版（桌面 / 移动）不是网络版', () => {
    expect(isNetworkEditionProduct({
      isElectron: true,
      isShellMode: false,
      isPersonalEdition: true,
    })).toBe(false);
    expect(isNetworkEditionProduct({
      isElectron: false,
      isShellMode: false,
      isPersonalEdition: true,
    })).toBe(false);
  });

  it('完整桌面版（本地企业版）不是网络版，即使开启 multi 多用户登录', () => {
    expect(isNetworkEditionProduct({
      isElectron: true,
      isShellMode: false,
      isPersonalEdition: false,
    })).toBe(false);
  });

  it('Web、网络版桌面轻量壳与企业移动端是网络版', () => {
    expect(isNetworkEditionProduct({
      isElectron: true,
      isShellMode: true,
      isPersonalEdition: false,
    })).toBe(true);
    expect(isNetworkEditionProduct({
      isElectron: false,
      isShellMode: false,
      isPersonalEdition: false,
    })).toBe(true);
  });
});

describe('反馈入口只在网络版渲染', () => {
  const topbar = read('../components/WebTopBar.vue');
  const chatTopbar = read('../components/chat/ChatTopbar.vue');
  const mobileDrawer = read('../components/MobileNavDrawer.vue');
  const sideNav = read('../components/SideNav.vue');
  const app = read('../App.vue');
  const router = read('../router/index.ts');

  it('顶栏“反馈”按钮与平台反馈菜单按网络版门控', () => {
    expect(topbar).toMatch(/<button\s+v-if="isNetworkEdition"\s+class="title-nav-item top-feedback-button"/);
    expect(topbar).toContain('...(isNetworkEdition.value');
  });

  it('移动端反馈入口与全局反馈弹窗按网络版门控', () => {
    expect(chatTopbar).toContain('<el-dropdown-item v-if="isNetworkEdition" @click="openFeedbackDialog()">');
    expect(mobileDrawer).toContain('isNetworkEdition.value && (authStore.isLoggedIn || isLocalClient)');
    expect(sideNav).toContain('...(isNetworkEdition.value');
    expect(app).toContain('<FeedbackDialog v-if="!isShelllessRoute && isNetworkEdition" />');
  });

  it('平台反馈路由在非网络版回退到对话页', () => {
    expect(router).toContain('networkEditionOnly: true');
    expect(router).toContain('to.meta.networkEditionOnly');
  });
});
