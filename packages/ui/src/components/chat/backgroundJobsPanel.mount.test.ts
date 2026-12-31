// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';
import BackgroundJobsPanel from './BackgroundJobsPanel.vue';
import type { BackgroundJobView } from '../../stores/background-jobs';

const tick = async () => { for (let i = 0; i < 4; i++) await nextTick(); };

function mount(jobs: BackgroundJobView[]) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const controls: Array<{ jobId: string; operation: string }> = [];
  const reveals: string[] = [];
  const continues: string[] = [];
  const app: App = createApp({
    render: () => h(BackgroundJobsPanel as never, {
      jobs,
      onControl: (jobId: string, operation: string) => controls.push({ jobId, operation }),
      onReveal: (path: string) => reveals.push(path),
      onContinue: (jobId: string) => continues.push(jobId),
    }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app, controls, reveals, continues };
}

/** 默认折叠 ⇒ 先点徽标展开，再断言行级内容 */
async function expand(host: HTMLElement) {
  (host.querySelector('button.bj-chip') as HTMLButtonElement).click();
  await tick();
}

const runningJob: BackgroundJobView = {
  jobId: 'job_bg_1_deadbeef',
  kind: 'browser_download',
  status: 'running',
  wakePolicy: 'resume',
  title: '下载安装包',
  progress: 42,
  bytesDone: 420,
  bytesTotal: 1000,
  speedBps: 1024,
  etaMs: 6000,
  controlCapabilities: { pause: true, resume: true, cancel: true },
};

describe('BackgroundJobsPanel', () => {
  beforeEach(() => { localStorage.clear(); });

  it('★ 默认折叠成一枚徽标：只显示数量，不占聊天流空间（2026-12-31 用户要求）', async () => {
    const { host, app } = mount([runningJob]);
    await tick();
    expect(host.querySelector('button.bj-chip')).not.toBeNull();
    expect(host.textContent).toContain('1');
    expect(host.textContent, '折叠时不渲染任务行').not.toContain('下载安装包');
    // 点击展开
    await expand(host);
    expect(host.querySelector('button.bj-chip')).toBeNull();
    expect(host.textContent).toContain('下载安装包');
    app.unmount();
  });

  it('★ 展开偏好落 localStorage：重挂载保持展开', async () => {
    const first = mount([runningJob]);
    await expand(first.host);
    expect(localStorage.getItem('yz:bgjobs-collapsed')).toBe('0');
    first.app.unmount();

    const second = mount([runningJob]);
    await tick();
    expect(second.host.querySelector('button.bj-chip')).toBeNull();
    expect(second.host.textContent).toContain('下载安装包');
    second.app.unmount();
  });

  it('展开后：显示进度、速度、ETA 与暂停/取消操作', async () => {
    const { host, app, controls } = mount([runningJob]);
    await expand(host);

    expect(host.textContent).toContain('后台任务');
    expect(host.textContent).toContain('42%');
    expect(host.textContent).toContain('1.0 KB/s');
    const buttons = [...host.querySelectorAll('button')] as HTMLButtonElement[];
    buttons.find(button => button.getAttribute('aria-label') === '暂停任务')?.click();
    expect(controls[0]).toEqual({ jobId: 'job_bg_1_deadbeef', operation: 'pause' });
    app.unmount();
  });

  it('★ 展开态点折叠按钮回到徽标', async () => {
    const { host, app } = mount([runningJob]);
    await expand(host);
    (host.querySelector('button[aria-label="折叠后台任务"]') as HTMLButtonElement).click();
    await tick();
    expect(host.querySelector('button.bj-chip')).not.toBeNull();
    expect(host.textContent).not.toContain('下载安装包');
    app.unmount();
  });

  it('不支持控制时按钮禁用，不能误报可操作', async () => {
    const { host, app } = mount([{
      jobId: 'job_bg_2_deadbeef',
      kind: 'browser_download',
      status: 'running',
      wakePolicy: 'resume',
      title: 'Playwright 下载',
      progress: 10,
      controlCapabilities: { pause: false, resume: false, cancel: false },
    }]);
    await expand(host);
    // ★ 2026-12-31 用户实报「暂停按钮没用」：pause 能力位 false 时按钮直接不渲染，不留 disabled 占位
    const pause = host.querySelector('button[aria-label="暂停任务"]');
    const cancel = host.querySelector('button[aria-label="取消任务"]') as HTMLButtonElement;
    expect(pause).toBeNull();
    expect(cancel.disabled).toBe(true);
    app.unmount();
  });

  it('★ 进程类后台任务无进度数据时不渲染进度行（2026-12-31 用户实报「假进度条 + 0 B 占位」）', async () => {
    const { host, app } = mount([{
      jobId: 'job_mybedyo2_aeade3f4',
      kind: 'python_process',
      status: 'running',
      wakePolicy: 'resume',
      title: 'Python 后台任务 job_mybedyo2_aeade3f4',
      controlCapabilities: { pause: false, resume: false, cancel: true },
    }]);
    await expand(host);
    expect(host.textContent).toContain('进行中');
    expect(host.querySelector('.bj-progress-line'), '无进度数据不该渲染进度行').toBeNull();
    expect(host.textContent, '不该出现「0 B」占位').not.toContain('0 B');
    // pause 能力位 false → 暂停按钮不渲染；cancel=true → 取消按钮可用
    expect(host.querySelector('button[aria-label="暂停任务"]')).toBeNull();
    const cancel = host.querySelector('button[aria-label="取消任务"]') as HTMLButtonElement;
    expect(cancel).not.toBeNull();
    expect(cancel.disabled).toBe(false);
    app.unmount();
  });

  it('★ 有真实进度数据（如下载）时进度行照常渲染', async () => {
    const { host, app } = mount([{
      jobId: 'job_bg_4_deadbeef',
      kind: 'browser_download',
      status: 'running',
      wakePolicy: 'resume',
      title: '下载安装包',
      bytesDone: 420,
      bytesTotal: 1000,
      controlCapabilities: { pause: false, resume: false, cancel: true },
    }]);
    await expand(host);
    expect(host.querySelector('.bj-progress-line')).not.toBeNull();
    expect(host.textContent).toContain('420 B/1000 B');
    app.unmount();
  });

  it('★ 取消确认用锚定气泡两步完成，不再全屏弹窗（2026-12-31 用户实报）', async () => {
    const { host, app, controls } = mount([runningJob]);
    await expand(host);
    // 第一步：点触发按钮 → 气泡出现（内容 teleport 到 body）
    (host.querySelector('button.bj-cancel-trigger') as HTMLButtonElement).click();
    await tick();
    let confirm = document.body.querySelector('.bj-cancel-popper .bj-cancel-danger') as HTMLButtonElement | null;
    expect(confirm, '点击触发按钮后应出现确认气泡').not.toBeNull();
    // 第二步：气泡里点「取消任务」→ 才真正 emit control cancel
    confirm!.click();
    await tick();
    expect(controls).toEqual([{ jobId: 'job_bg_1_deadbeef', operation: 'cancel' }]);
    // 确认后气泡收起是实现细节（Element Plus 的 teleport 隐藏时序），不在 jsdom 里断言 DOM 显隐；
    // 关键契约：不点「取消任务」就不 emit，点了才 emit 一次。
    expect(controls).toHaveLength(1);
    app.unmount();
  });

  it('完成态显示产物并支持在文件管理器中定位；不再出现「继续处理」（2026-12-31 用户实报）', async () => {
    const { host, app, reveals } = mount([{
      jobId: 'job_bg_3_deadbeef',
      kind: 'package_build',
      status: 'completed',
      wakePolicy: 'resume',
      title: '打包 Pro',
      progress: 100,
      artifactPaths: ['D:/release/pro-setup.exe'],
      terminalAt: Date.now(),
    }]);
    await expand(host);
    expect(host.textContent).toContain('pro-setup.exe');
    (host.querySelector('button[aria-label="在文件管理器中显示"]') as HTMLButtonElement).click();
    expect(reveals).toEqual(['D:/release/pro-setup.exe']);
    // completed 是终态：整个面板不允许出现任何「继续处理」入口
    const stray = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('继续处理'));
    expect(stray, '已完成任务不应渲染「继续处理」按钮').toBeUndefined();
    expect(host.textContent).not.toContain('继续处理');
    app.unmount();
  });
});
