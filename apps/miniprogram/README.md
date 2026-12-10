# 言智微信小程序壳（web-view 套壳 H5）

本工程**不含任何业务逻辑**：只有一个全屏 `<web-view>`，指向已部署的言智 H5。

小程序运行时不能内嵌 Node 后端，而言智的全部能力（对话 / 智能体 / 工具 / 插件宿主 /
模式工作台）都在后端。所以小程序形态 = **公网后端 + H5 前端**，不是「把桌面端搬进小程序」。

## 目录

| 文件 | 作用 |
| --- | --- |
| `app.json` / `app.js` / `app.wxss` | 小程序入口；`navigationStyle: custom` 让 web-view 全屏 |
| `pages/index/index.*` | 唯一页面：`<web-view src="{{src}}">` + 加载失败时的可读降级提示 |
| `config.js` | **生成物**：`BASE_URL` / `ENTRY_ROUTE` / `WEB_VIEW_SRC` |
| `project.config.json` | 微信开发者工具工程配置（`appid` 需改成你自己的） |
| `sitemap.json` | 只有一页、无内容索引需求 |

## 构建

```bash
# 只带办公基座 + 智造设计，并把公网地址写进 config.js
node scripts/build-web-slim.cjs \
  --modes=office,design-studio \
  --plugins=office-core,design-studio,skins \
  --mp-url=https://your.domain.com \
  --mp-route=/design-studio

# 或走统一入口（同时出 exe / apk）
node scripts/package-slim.cjs --profile=design-studio --targets=web,mp --mp-url=https://your.domain.com
```

产物：`apps/web/dist/`（H5，需部署到 `BASE_URL` 指向的站点）。

## 部署前置（缺任一条 `<web-view>` 直接白屏，微信不做降级）

1. **小程序主体必须是企业**。个人主体不支持配置业务域名。
2. **域名已完成 ICP 备案**且为 HTTPS（`http://` 不被接受）。
3. **业务域名已配置**：小程序后台 → 开发 → 开发管理 → 开发设置 → 业务域名，把 `BASE_URL` 的域名加进去。
4. **后端公网可达**：`node scripts/package-server-linux.cjs` 出包后部署，用 nginx 把 `/api`
   反代到后端监听端口（H5 走同域 `/api`，避免跨域与混合内容）。

nginx 参考（与 `apps/web` 的 `llmProxyBase: '/api/llm'` 同域假设一致）：

```nginx
server {
  listen 443 ssl http2;
  server_name your.domain.com;

  root /var/www/yan-zhi;      # apps/web/dist 的内容
  index index.html;

  location /api/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # SSE / WebSocket 需要关闭缓冲
    proxy_buffering off;
    proxy_read_timeout 600s;
  }

  location /ws/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }

  location / {
    try_files $uri $uri/ /index.html;   # SPA fallback
  }
}
```

## 已知限制

- **重渲染需按 UA 降级**：智造设计的 PBR 视口（three.js）在 web-view 内可用，但路径追踪
  （`three-gpu-pathtracer`）在移动端 GPU 上不可行；`DesignStudioScene.vue` 已有 PBR /
  offlineRender 开关，按 UA 走轻量路径。
- **不能离线**：壳只是浏览器容器，断网即空白。
- **本地文件 / 剪贴板 / 屏幕采集**等桌面能力在小程序内不可用（相关插件本就不在 slim 选择集里）。
- **`appid` 是占位值**：`project.config.json` 里的 `wx0000000000000000` 必须换成你自己的。
