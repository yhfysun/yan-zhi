const fs = require('node:fs');
const path = require('node:path');

/**
 * 解析前端静态资源目录。
 *
 * 完整版把同一份 dist 放在 resources/server/web-dist：
 *  · Electron 窗口用 file:// 直接加载；
 *  · 本机后端用 express.static 托管局域网/移动端。
 *
 * 轻量壳没有本机后端，因此回退到 app.asar/dist。
 */
function resolveWebDistDir({
  isPackaged,
  mainDir,
  resourcesPath,
  existsSync = fs.existsSync,
} = {}) {
  if (!mainDir) throw new Error('resolveWebDistDir 缺少 mainDir');

  if (isPackaged && resourcesPath) {
    const external = path.join(resourcesPath, 'server', 'web-dist');
    if (existsSync(path.join(external, 'index.html'))) return external;
  }
  return path.join(mainDir, 'dist');
}

module.exports = { resolveWebDistDir };
