// 免费额度助手 · SPA 视图入口（P4：Web/移动/桌面应用内入口，免构建）。
//
// ★ 装载契约（plugin-runtime.loadPluginView）：宿主把本文件当 ESM import，取默认导出的
//   `views['views/plugin/FreeAiQuota.vue']` 作为路由组件，与 manifest.contributes.routes[].component 对齐。
//   见 packages/ui/src/plugin-runtime.ts:99-113、router/index.ts:718-772（canBundle 路径，零烘焙表）。
//
// ★ 为什么用宿主桥里的 vue + iframe，而不是手写 SFC：可选插件不经过 vite 构建，拿不到模板编译器，
//   只能用宿主 `window.__YZ_HOST__.m.vue`（runtime-only）的 h() 渲染；把已验证的自服务 HTML 页
//   （frontend/index.html）整幅嵌进 iframe，逻辑与桌面窗口共用一份，避免双实现漂移。
//   iframe 源走宿主 pluginAssetUrl（自动带登录态查询参数），Web/安装版同源即可读到 token。

function view() {
  const bridge = typeof window !== 'undefined' ? window.__YZ_HOST__ : null;
  const vue = bridge && bridge.m && bridge.m.vue;
  const h = vue && vue.h;
  const apiBase = (bridge && bridge.api && bridge.api.API_BASE) || (location.origin + '/api');
  const token = (() => { try { return localStorage.getItem('auth_token') || ''; } catch { return ''; } })();
  let src = apiBase + '/plugin-assets/free-ai-quota/frontend/index.html';
  if (token) src += (src.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token);

  // 桥/宿主 vue 不可用时渲染空占位（不抛错，避免拖垮路由同步）
  if (!h) {
    return () => null;
  }
  // ★ Vue3 的 h() 第二参是「扁平 props」：src/frameborder/allow 必须直接给。
  //   旧写法把它们包进一层 attrs 子对象里，h() 不认这层包装 → iframe 的 src 从未被设上 → 页面一片空白。
  return () =>
    h('div', { style: 'position:absolute;inset:0;display:flex' }, [
      h('iframe', {
        src,
        frameborder: '0',
        allow: 'clipboard-read; clipboard-write',
        style: 'flex:1;width:100%;height:100%;border:0;background:#121722',
      }),
    ]);
}

const bundle = {
  views: {
    'views/plugin/FreeAiQuota.vue': {
      name: 'FreeAiQuotaView',
      setup: view,
    },
  },
};

// ★ 同时提供「具名 views 导出」：宿主 loadPluginView 走的是 `mod.views`
//   （plugin-runtime.ts:110），而 `await import(url)` 得到的是 ESM 命名空间——
//   只有 default 时视图在 mod.default.views，mod.views 恒 undefined → 路由落 RouteFallback（空白页）。
//   builtin 插件被 vite 编进主包走 baked 装载表所以不受影响；installed 非烘焙插件必须具名导出。
export const views = bundle.views;
export default bundle;
