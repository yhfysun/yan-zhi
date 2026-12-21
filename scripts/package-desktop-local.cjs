#!/usr/bin/env node
/**
 * 本地版桌面打包入口：
 *   node scripts/package-desktop-local.cjs personal
 *   node scripts/package-desktop-local.cjs enterprise
 *
 * 个人版：YZ_PRODUCT_MODE=personal，无登录、独立 personal.db。
 * 企业版：YZ_PRODUCT_MODE=enterprise，多用户登录、企业空间与租户能力。
 */
const flavor = String(process.argv[2] || '').trim().toLowerCase();
if (flavor !== 'personal' && flavor !== 'enterprise') {
  console.error('用法: node scripts/package-desktop-local.cjs <personal|enterprise>');
  process.exit(1);
}
process.env.YZ_PRODUCT_MODE = flavor;
process.env.YZ_DESKTOP_FLAVOR = flavor;
// ★ 单一客户端：标记本地 flavor，electron-build 据此只给下载文件名加用途后缀；
//   安装身份统一为 com.yanzhi.desktop / yan-zhi / %APPDATA%\yan-zhi（不再各开一套）。
process.env.YZ_LOCAL_FLAVOR = flavor;
process.env.YZ_RELEASE_CHANNEL = flavor === 'personal' ? 'local-personal' : 'local-enterprise';
process.env.YZ_DEFAULT_AUTH_MODE = flavor === 'personal' ? 'guest' : 'multi';
process.env.YZ_DEFAULT_LICENSE_EDITION = process.env.YZ_DEFAULT_LICENSE_EDITION || 'pro';
if (!process.env.YZ_ARTIFACT_SUFFIX) {
  process.env.YZ_ARTIFACT_SUFFIX = flavor === 'personal' ? '-local-personal' : '-local-enterprise';
}
process.argv = [process.execPath, __filename, 'desktop:pro', ...process.argv.slice(3)];
require('./package.cjs');
