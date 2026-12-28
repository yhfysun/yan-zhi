// 移动端入口（Capacitor）
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import * as Icons from '@element-plus/icons-vue';
import App from '@yan-zhi/ui/App.vue';
import router from '@yan-zhi/ui/router';
import { initPluginHostBridge } from '@yan-zhi/ui/plugin-host-bridge';
import { useShareInboxStore } from '@yan-zhi/ui/stores/shareInbox';
import { setPlatformAdapter } from '@yan-zhi/core/platform/types';
import { initSchema, seedBuiltinSkills, seedBuiltinPageCommands } from '@yan-zhi/core/db/schema';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import '@capacitor/local-notifications';
import { ElMessage, ElMessageBox } from 'element-plus';
import { mobileAdapter } from './platform';
import { resumeSmsForwardIfEnabled } from './sms-forward';
import { resumeClipSyncIfEnabled } from './clipboard-sync';
import { resumeNotifSyncIfEnabled } from './notifications';
import { isTransferSupported, sendSharedAttachmentsToDesktop } from './transfer-send';
import { registerAndroidM1NfcDriver } from './m1-nfc';
import { createHistoryBackGuard } from './back-navigation';
import { buildSharedDraftText, startShareInbox, type SharedInboxPayload } from './share-inbox';
import { registerAndroidPhoneUseDriver } from './phone-use';
import { registerRcMobileHost } from './rc-host-native';
import { registerDeviceSignalBridge } from './device-signal';

setPlatformAdapter(mobileAdapter);
// 插件前端 bundle 依赖宿主桥提供共享依赖；必须在挂载/同步插件路由前就绪。
initPluginHostBridge();
// M1 NFC 真机驱动：只有 Android 原生壳会注册，其余平台保持无驱动 → 课程自动走模拟器
registerAndroidM1NfcDriver();
registerAndroidPhoneUseDriver();
// 手机被控端原生桥（2026-12-26 手机控手机）：必须在 App 挂载前注册，
// App.vue 按桥是否存在决定被控外壳加载哪个槽（桌面拿不到桥 = 行为不变）。
registerRcMobileHost();
// 设备最近信号/位置桥（通讯录共享位置用；非原生环境自动跳过）
registerDeviceSignalBridge();

const pinia = createPinia();

/** 挂载应用。抽成函数是为了让初始化失败时也能走进来 —— 见下方 catch。 */
function mountApp(): void {
  const app = createApp(App);
  for (const [key, comp] of Object.entries(Icons)) {
    app.component(key, comp as any);
  }
  app.use(pinia);
  app.use(router);
  app.use(ElementPlus);
  app.mount('#app');
}

async function openIncomingShare(payload: SharedInboxPayload): Promise<void> {
  useShareInboxStore(pinia).enqueue({
    id: payload.id,
    text: buildSharedDraftText(payload),
    attachments: payload.attachments.map((item) => ({ ...item })),
    ignoredCount: payload.ignoredCount,
    truncatedText: payload.truncatedText,
  });
  if (!router.currentRoute.value.path.startsWith('/chat')) {
    await router.push('/chat');
  }
  ElMessage.success(payload.attachments.length > 0 ? '分享内容已加入聊天草稿' : '分享文字已加入聊天草稿');
  // 方案 P1：系统分享目标增加「发送到电脑」（复用 share-inbox 的附件，分片上传到桌面节点）
  if (payload.attachments.length > 0 && isTransferSupported()) {
    try {
      await ElMessageBox.confirm('要把分享的图片发送到电脑吗？', '发送到电脑', {
        confirmButtonText: '发送',
        cancelButtonText: '不用',
      });
      const r = await sendSharedAttachmentsToDesktop(payload.attachments);
      if (r.sent > 0) ElMessage.success(`已发送 ${r.sent} 个文件到电脑`);
      if (r.failed > 0) ElMessage.error(`${r.failed} 个发送失败：${r.lastReason || '未知原因'}`);
    } catch {
      /* 用户选择不发送：分享内容仍留在聊天草稿里 */
    }
  }
}

/**
 * Android 物理返回键。优先级：关闭 Element Plus 浮层 → 路由回退 → 首页退出确认。
 * 原先完全没接 backButton：按返回键行为未定义（系统默认直接退出应用），
 * 弹窗开着也会被整个杀掉。
 */
function registerBackButton(): void {
  // web / 预览环境没有原生壳，不注册（@capacitor/app 的 web 实现也不会有硬件返回键）
  if (!Capacitor.isNativePlatform()) return;
  let exitPromptOpen = false;
  const historyBackGuard = createHistoryBackGuard();
  window.addEventListener('popstate', historyBackGuard.noteHistoryPop);
  CapApp.addListener('backButton', () => {
    // Android 16 预测返回在部分厂商 WebView 上会先提交历史回退，再送原生回调。
    // 同一次手势只能消费一个页面层级，否则资讯会从“正文 → 资讯列表”变成“正文 → 上一菜单”。
    if (historyBackGuard.shouldIgnoreNativeBack()) return;
    // 1) 浮层优先：EP 弹窗/抽屉用 .el-overlay（v-show 关闭态带 display:none），
    //    select/日期等下拉 popper 用 aria-hidden 标记。命中即派发 ESC，
    //    交给 Element Plus 自己的全局 Esc 关闭逻辑（关最上层）。
    const overlayOpen = document.querySelector(
      '.el-overlay:not([style*="display: none"]), .el-popper[aria-hidden="false"]',
    );
    if (overlayOpen) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    // 2) 设置子页回到所属分组，而不是直接掉回设置首层
    const current = router.currentRoute.value;
    if (current.meta?.mobileSettingsChild) {
      const group = typeof current.query.group === 'string' ? current.query.group : '';
      void router.replace({ path: '/settings', query: group ? { group } : {} });
      return;
    }
    // 3) 允许页面先处理自己的页内层级（如“设置分组 → 设置首层”）
    const pageBack = new CustomEvent('yz:mobile-back', { cancelable: true });
    document.dispatchEvent(pageBack);
    if (pageBack.defaultPrevented) return;
    // 4) 路由能回退就回退：vue-router 在 history.state 写有 back 字段
    const st = window.history.state as { back?: string | null } | null;
    if (st?.back) {
      router.back();
      return;
    }
    // 5) 已在首页：三选一（继续使用 / 后台运行 / 退出应用），避免连续返回的隐式退出规则误关应用
    if (exitPromptOpen) return;
    exitPromptOpen = true;
    void promptExitChoice()
      .then((choice) => {
        if (choice === 'background') void CapApp.minimizeApp();
        else if (choice === 'exit') void CapApp.exitApp();
      })
      .finally(() => {
        exitPromptOpen = false;
      });
  });
}

type ExitChoice = 'background' | 'exit' | 'continue';

/**
 * 首页按返回键的退出确认：继续使用 / 后台运行 / 退出应用。
 * 后台运行 = App.minimizeApp()（Android moveTaskToBack）：App 退到后台但不杀进程，
 * 被控端投屏服务、云端中继、剪贴板/通知同步等都保持在线；选「退出应用」才真正结束进程。
 */
function promptExitChoice(): Promise<ExitChoice> {
  return new Promise((resolve) => {
    let settled = false;
    const choose = (choice: ExitChoice) => {
      if (settled) return;
      settled = true;
      ElMessageBox.close();
      resolve(choice);
    };
    void ElMessageBox.confirm(
      h('div', { class: 'yz-exit-dialog' }, [
        h('p', { style: 'margin:0 0 14px;line-height:1.6' }, '确定退出言智吗？选「后台运行」可让言智留在后台，远程被控与同步不断开。'),
        h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'el-button', onClick: () => choose('continue') }, '继续使用'),
          h('button', { type: 'button', class: 'el-button el-button--primary', onClick: () => choose('background') }, '后台运行'),
          h('button', { type: 'button', class: 'el-button el-button--danger is-plain', onClick: () => choose('exit') }, '退出应用'),
        ]),
      ]),
      '退出应用',
      {
        showConfirmButton: false,
        showCancelButton: false,
        showClose: true,
        closeOnClickModal: false,
        type: 'warning',
      },
    ).catch(() => { choose('continue'); });
  });
}

// ★ 初始化失败必须仍然挂载：原先这条链没有 catch，initSchema / seedBuiltinSkills
//   任意一步 reject（如 SQLite 插件未就绪、原生模块 ABI 不匹配）都会让 .then 短路，
//   app.mount 永远不执行 —— 用户看到的是**纯白屏且无任何提示**，只能在 logcat 里找原因。
//   表结构没建好只影响数据库相关功能，不该连界面一起拖死；界面能出来至少能进设置、
//   能看到报错信息，比白屏可诊断得多。
//   ★ 新增任何 await 初始化步骤时，必须确保最终一定会走到 app.mount（见 issues 台账留档）。
initSchema((sql) => mobileAdapter.db.exec(sql))
  .then(() => seedBuiltinSkills((sql, params) => mobileAdapter.db.exec(sql, params)))
  // 内置「页面指令」种子（页面内对话方案 §5 P1）—— 与 skill 种子同链，仍在 .catch 之前
  .then(() => seedBuiltinPageCommands((sql, params) => mobileAdapter.db.exec(sql, params)))
  .catch((err) => {
    console.error('[mobile] 数据库初始化失败，界面仍将启动：', err);
  })
  .finally(() => {
    mountApp();
    try {
      registerBackButton();
    } catch (err) {
      console.error('[mobile] 返回键注册失败（不影响使用）：', err);
    }
    // 短信验证码转发：若用户在设置里开过，App 启动时自动恢复监听
    // （失败不影响使用，只影响自动转发能力）
    void resumeSmsForwardIfEnabled().catch((err) => {
      console.error('[mobile] 短信转发恢复失败（不影响使用）：', err);
    });
    // 剪贴板跨设备同步（2026-12-10,P0）：若用户在设置里开过，App 启动时自动恢复
    // 采集/拉取循环（失败不影响使用，只影响同步能力）
    void resumeClipSyncIfEnabled().catch((err) => {
      console.error('[mobile] 剪贴板同步恢复失败（不影响使用）：', err);
    });
    // 手机通知镜像（2026-12-11,P1）：开关开着才起；未授权时 start 返回明确 reason，不静默失败
    void resumeNotifSyncIfEnabled().catch((err) => {
      console.error('[mobile] 通知镜像恢复失败（不影响使用）：', err);
    });
    void startShareInbox(openIncomingShare).catch((err) => {
      console.error('[mobile] 系统分享收件箱启动失败（不影响其他功能）：', err);
    });
  });
