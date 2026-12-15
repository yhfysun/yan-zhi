import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('Android 系统分享原生接线', () => {
  it('插件能接收单条和多条分享，并在新 Intent 到达时通知前端', () => {
    const java = read('native/android-share/ShareInboxPlugin.java');
    expect(java).toContain('Intent.ACTION_SEND_MULTIPLE');
    expect(java).toContain('Intent.ACTION_SEND');
    expect(java).toContain('Intent.ACTION_PROCESS_TEXT');
    expect(java).toContain('Intent.EXTRA_PROCESS_TEXT');
    expect(java).toContain('Intent.EXTRA_STREAM');
    expect(java).toContain('getIntent()');
    expect(java).toContain('handleOnNewIntent');
    expect(java).toContain('notifyListeners("shareReceived"');
    expect(java).toContain('subject.isEmpty()');
  });

  it('原生侧限制附件大小与数量，不把不限长的外部 Intent 直接塞进 WebView', () => {
    const java = read('native/android-share/ShareInboxPlugin.java');
    expect(java).toContain('MAX_ATTACHMENTS');
    expect(java).toContain('MAX_ATTACHMENT_BYTES');
    expect(java).toContain('openInputStream');
    expect(java).toContain('Base64.NO_WRAP');
  });

  it('安装脚本可幂等重建 Manifest 分享入口与本地插件注册', () => {
    const script = read('scripts/apply-native-share.cjs');
    expect(script).toContain('android.intent.action.SEND_MULTIPLE');
    expect(script).toContain('android.intent.action.PROCESS_TEXT');
    expect(script).toContain('text/*');
    expect(script).toContain('image/*');
    expect(script).toContain('ShareInboxPlugin.class');
    expect(script).toContain('LEGACY_ON_NEW_INTENT');
  });

  it('普通与正式 Android 构建链都会铺设分享插件', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['build:android']).toBe('node scripts/build-android-slim.cjs');
    expect(read('scripts/build-android-slim.cjs')).toContain('apply-native-share.cjs');
    expect(pkg.scripts['build:android:dev']).toContain('apply-native-share.cjs');
    expect(pkg.scripts['build:android:release']).toContain('build-android-slim.cjs');
    expect(read('scripts/build-android-slim.cjs')).toContain("'node scripts/apply-native-share.cjs'");
  });

  it('应用启动后把原生分享转成聊天草稿并跳到对话页', () => {
    const main = read('src/main.ts');
    expect(main).toContain('startShareInbox(openIncomingShare)');
    expect(main).toContain('useShareInboxStore(pinia).enqueue');
    expect(main).toContain("router.push('/chat')");
  });
});
