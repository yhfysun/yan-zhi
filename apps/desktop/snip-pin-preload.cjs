// 贴图（钉屏）窗专用 preload（对标 PixPin「贴图」，2026-12-14）。
// 每个贴图一个独立置顶窗；视图只负责显示与轻交互，缩放/透明度/关闭经 IPC 交主进程，
// 复制/另存/问 AI 由主进程的**原生右键菜单**直接处理（菜单项不经过这里）。
// contextIsolation 开启，页面拿不到 node。
const { ipcRenderer, contextBridge } = require('electron');

contextBridge.exposeInMainWorld('pinAPI', {
  // 主进程在窗就绪后下发要显示的图片：{ url（file:/// 本地帧）, w, h（逻辑像素初值） }
  onImage: (callback) => { ipcRenderer.on('pin:image', (_e, info) => callback(info || {})); },
  // 滚轮缩放（dir=+1 放大 / -1 缩小）；主进程按窗口中心锚定重设 bounds
  scale: (dir) => ipcRenderer.send('pin:scale', dir > 0 ? 1 : -1),
  // Shift+滚轮调透明度（delta=+1 更实 / -1 更透）
  opacity: (delta) => ipcRenderer.send('pin:opacity', delta > 0 ? 1 : -1),
  // 关闭当前贴图（双击 / 关闭按钮 / Esc）
  close: () => ipcRenderer.send('pin:close'),
  // 动作回发的轻提示（复制成功 / 保存路径 / 失败 / 缩放百分比）
  onToast: (callback) => { ipcRenderer.on('pin:toast', (_e, text) => callback(String(text || ''))); },
});
