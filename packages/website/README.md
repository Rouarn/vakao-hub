# VaKao Hub Website（下载页）

设计语言与令牌见 [`docs/design-system.md`](../../docs/design-system.md)。

独立静态站点，由服务端进程直接托管（`web/site`），读取分发服务的 `/catalog` 接口。包含首页目录与 `/app/<appKey>` 应用详情页。

首页是「软件样本册」：暖纸底、编号、宋体标题、Instrument Serif 斜体应用名与一枚朱印，默认浅色，可切深色（`vakao_hub_theme`）。

## 目录

根目录只放 4 项：`index.html`、`app.html`、`assets/`、`README.md`。页面、样式、脚本、图片、字体全部按类型归到 `assets/` 下。

| 路径                                                               | 职责                             | 对外 URL                              |
| ------------------------------------------------------------------ | -------------------------------- | ------------------------------------- |
| `index.html`                                                       | 样本册式目录首页                 | `/`                                   |
| `app.html`                                                         | 详情页外壳                       | `/app.html`，并复用为 `/app/<appKey>` |
| `assets/css/styles.css`                                            | 两页共用的全部样式               | `/assets/css/styles.css`              |
| `assets/js/app.js`                                                 | 首页脚本                         | `/assets/js/app.js`                   |
| `assets/js/app-page.js`                                            | 详情页脚本，只被 `app.html` 加载 | `/assets/js/app-page.js`              |
| `assets/img/screens/`                                              | 真机截图（首页两屏）             | `/assets/img/screens/…`               |
| `assets/img/star.png`                                              | 四色星芒                         | `/assets/img/star.png`                |
| `assets/img/favicon.ico`、`favicon-32.png`、`apple-touch-icon.png` | 站点图标                         | `/assets/img/…`                       |
| `assets/fonts/`                                                    | Archivo、Inter、Instrument Serif | `/assets/fonts/…`                     |

`app.js` 与 `assets/js/app-page.js` 各自独立、互不依赖：首页不需要为详情页多下载 35 KB，所以不合并；两页共用的只有 `styles.css` 与字体。

## 详情页 `/app/<appKey>`

- 服务端 `main.ts` → `routes/app-page.ts` 把 `/app` 与 `/app/<appKey>` 都返回同一个 `site/app.html`（`Cache-Control: no-cache`），页面从 `location.pathname` 取 `appKey`。
- 整站本来就由 Node 托管、Nginx 只做整体反代，所以**不需要为 `/app/` 增加 `try_files`、伪静态或任何 Nginx 配置**。
- 分享链接：`https://dist.woyuxiaji.cn/app/<appKey>`，如 `/app/wiredeck`。
- `appKey` 不存在或已下线时显示明确的「应用不存在」页面（静态站限制，HTTP 仍为 200），并输出 `noindex`。
- 详情页数据：四平台 `/catalog` 合并 + `/catalog/:appKey/releases?limit=2` 取最近两个公开版本；不展示下载量；下载统一走后端 `downloadUrl` 并上报 `download_start`。
- 无法改写路径的纯静态环境（例如 `python3 -m http.server`）可用 `/app.html?app=<appKey>` 预览，canonical 仍指向 `/app/<appKey>`。

## 本地预览

```bash
# 首页
python3 -m http.server 5200 --directory packages/website
# http://localhost:5200/

# 详情页（纯静态、无路径改写时用查询参数）
# http://localhost:5200/app.html?app=wiredeck&api=http://127.0.0.1:3000/api/v1

# 想跑真实 /app/<appKey> 路由：给服务端一个含 site/ 的 WEB_DIR
# WEB_DIR=/tmp/vk-web pnpm --filter @vakao/hub-server dev
```

`pnpm dev:server` 默认的 `WEB_DIR=packages/server/web` 不含站点，本地要自建一个把 `site` 指向 `packages/website` 的目录（或用上面的查询参数）。

页面默认在 `localhost` 下访问 `http://127.0.0.1:3000/api/v1`；也可以用查询参数指定：

```
http://localhost:5200/?api=https://dist.example.com/api/v1
```

服务端 CORS 默认放行 `http://localhost:5200` 与 `http://127.0.0.1:5200`。生产同域，页面自动使用相对路径 `/api/v1`。

## 生产部署

`packages/website/` 原样同步到 `/www/wwwroot/vakao-hub/web/site/`，由 Node 进程托管；Nginx 只需把整站反代到 Node，**详情页不需要额外规则**：

```nginx
location / {
    proxy_pass http://127.0.0.1:31888;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

因为资源路径整体调整过，站点目录建议用 `rsync --delete` 整目录同步，避免旧的 `/styles.css`、`/app.js`、`/fonts/` 残留。静态资源统一 `?v=<版本>` 破缓存。

## 说明

- 平台默认按 UA 猜测，用户可手动切换；详情页支持 `?platform=` 复核。
- macOS 未签名/未公证时，首次打开需要右键 → 打开，页面会提示。
- 下载链接直接使用服务端 `downloadUrl`（`PUBLIC_BASE_URL` 或请求头推导），换域名不需要改页面。
