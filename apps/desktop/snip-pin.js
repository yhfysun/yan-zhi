// 贴图（钉屏）窗交互层（对标 PixPin「贴图」，2026-12-14）。
// 图片由主进程下发 file:/// 本地帧，这里只做显示与轻交互：
// 移动 = 顶部工具条的 drag 区；滚轮缩放 / Shift 滚轮透明度 / 双击 = 关；右键 = 主进程原生菜单。
(function () {
  var img = document.getElementById('img');
  var closeBtn = document.getElementById('close');
  var toast = document.getElementById('toast');
  var api = window.pinAPI || {};
  var naturalW = 0;

  function toastMsg(text) {
    if (!text) { toast.style.display = 'none'; return; }
    toast.textContent = text;
    toast.style.display = 'block';
    if (toast._t) clearTimeout(toast._t);
    toast._t = setTimeout(function () { toast.style.display = 'none'; }, 1400);
  }

  // 图片始终铺满窗口（窗口尺寸即缩放态，缩放由主进程重设 bounds 后 resize 回到这里）
  function relayout() {
    img.style.width = window.innerWidth + 'px';
    img.style.height = window.innerHeight + 'px';
  }
  window.addEventListener('resize', relayout);

  if (api.onImage) {
    api.onImage(function (info) {
      naturalW = Number(info.w || 0);
      if (info.url) img.src = info.url;
      relayout();
    });
  }

  // 滚轮：默认缩放；按住 Shift 调透明度（主进程负责真正改窗口/不抢焦点）
  document.addEventListener('wheel', function (e) {
    e.preventDefault();
    var dir = e.deltaY < 0 ? 1 : -1;
    if (e.shiftKey) { api.opacity && api.opacity(dir); }
    else { api.scale && api.scale(dir); }
  }, { passive: false });

  // 右键：交给主进程的原生 context-menu 处理（drag 区外也稳）。这里只阻止浏览器默认菜单。
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // 关闭：双击图片 / 点关闭按钮
  img.addEventListener('dblclick', function () { api.close && api.close(); });
  closeBtn.addEventListener('click', function () { api.close && api.close(); });

  if (api.onToast) api.onToast(toastMsg);

  img.addEventListener('error', function () {
    if (naturalW) toastMsg('图片文件已丢失');
  });
})();
