import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  applyReleaseHardening,
} = require('../scripts/apply-native-release.cjs') as {
  applyReleaseHardening: (source: string) => string;
};

const ROOT = resolve(__dirname, '..');

describe('Android 正式包基础加固', () => {
  it('开启 R8、资源压缩和优化版 ProGuard 规则', () => {
    const source = [
      'buildTypes {',
      '    release {',
      '        minifyEnabled false',
      "        proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'",
      '    }',
      '}',
    ].join('\n');
    const once = applyReleaseHardening(source);
    const twice = applyReleaseHardening(once);

    expect(once).toContain('minifyEnabled true');
    expect(once).toContain('shrinkResources true');
    expect(once).toContain("proguard-android-optimize.txt");
    expect(twice).toBe(once);
  });

  it('ProGuard 模板保留反射、JNI 和 JS 桥入口', () => {
    const rules = readFileSync(resolve(ROOT, 'native/android/proguard-rules.pro'), 'utf8');
    expect(rules).toContain('com.yanzhi.mobile.**');
    expect(rules).toContain('@com.getcapacitor.annotation.CapacitorPlugin');
    expect(rules).toContain('@android.webkit.JavascriptInterface');
    expect(rules).toContain('io.capawesome.capacitorjs.plugins.nodejs.**');
    expect(rules).toContain('native <methods>');
  });
});
