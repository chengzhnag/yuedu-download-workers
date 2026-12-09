# 阅读下载 Workers

> [!WARNING]
> **项目已废弃（Deprecated）**
>
> 本项目不再维护。纯 Cloudflare Worker 环境无法完整执行 Legado 中大量基于 `@js`、`<js>` 和动态网络请求的书源规则，因此不能保证现有 Legado 书源兼容性。请勿依赖此项目进行长期部署。

基于 Cloudflare Workers 的在线书源搜索、阅读与章节下载应用。前端使用 React、Vite 和 TypeScript 构建为静态资源；后端使用 Hono，并通过 Durable Object SQLite 保存书源、书架和下载任务。

## 功能

- 管理和调试 Legado 格式书源，支持内置书源与 JSON 书源导入。
- 在启用的书源中搜索图书，查看书籍信息、目录和章节内容。
- 管理书架、阅读进度及章节下载任务，并导出已下载内容。
- 提供登录保护、`/robots.txt` 和 `/sitemap.xml` 路由。
- 提供适配桌面及移动设备的前端页面。

## 页面

| 路径 | 功能 |
| --- | --- |
| `/` | 我的书架 |
| `/search` | 全网搜索 |
| `/sources` | 书源配置 |
| `/downloads` | 下载管理 |
| `/debugger` | 规则调试器 |
| `/login` | 登录 |

## 本地开发

需要 Node.js 和 npm。

```bash
npm install
npm run dev
```

`npm run dev` 会先构建前端，再启动 Wrangler 本地开发环境。

常用命令：

```bash
npm run build       # 构建前端静态资源到 dist/
npm run test:parser # 运行解析器回归测试
npx wrangler dev    # 启动 Worker 开发环境（需先执行 npm run build）
```

## 部署到 Cloudflare

1. 在 Cloudflare Workers 中配置 `APP` Durable Object 绑定。项目的 [wrangler.json](./wrangler.json) 已声明 `App` Durable Object 及 SQLite 类迁移。
2. **部署前配置登录密码。** 当前配置文件中的 `LOGIN_PASSWORD` 是示例值 `1234`，不可直接用于公开部署。推荐从 `wrangler.json` 的 `vars` 中移除该项，再设置 Cloudflare Worker secret：

   ```bash
   npx wrangler secret put LOGIN_PASSWORD
   ```

   本地开发可在项目根目录创建 `.dev.vars` 并设置 `LOGIN_PASSWORD=你的本地密码`；该文件仅供本地使用，不要提交到代码仓库。
3. 构建并部署：

   ```bash
   npm run deploy
   ```

`npm run deploy` 会运行 Vite 构建，然后执行 `wrangler deploy`。初次部署或 Durable Object 配置变更时，请确认 Cloudflare 控制台中对应迁移已应用。

## API 概览

除认证接口外，`/api/*` 接口需要有效登录会话。请求和响应主要使用 JSON。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/auth/session` | 查询登录状态 |
| `POST` | `/api/auth/login` | 使用 `{"password":"..."}` 登录 |
| `POST` | `/api/auth/logout` | 退出登录 |
| `GET` | `/api/sources` | 获取书源 |
| `POST` | `/api/sources` | 新增或批量导入书源 |
| `POST` | `/api/sources/bulk-delete` | 批量删除书源，JSON 请求体为 `{"ids":["书源ID"]}` |
| `POST` | `/api/sources/validate` | 验证全部书源的搜索请求及结果解析 |
| `PUT` | `/api/sources/:id` | 更新书源 |
| `DELETE` | `/api/sources/:id` | 删除书源 |
| `POST` | `/api/sources/test` | 测试书源规则 |
| `GET` | `/api/search?q=关键词` | 以 NDJSON 流式分批返回搜索结果；可选 `sourceId` 限定书源，每个书源请求超过 5 秒会取消 |
| `GET` | `/api/book/info?url=...` | 获取书籍信息和目录 |
| `GET` | `/api/book/chapter?url=...` | 获取章节正文 |
| `GET`, `POST` | `/api/bookshelf` | 查询或添加书架条目 |
| `PUT`, `DELETE` | `/api/bookshelf/:id` | 更新或删除书架条目 |
| `GET`, `POST` | `/api/downloads` | 查询下载任务或创建下载任务 |
| `GET` | `/api/downloads/:id` | 查询下载任务详情 |
| `POST` | `/api/downloads/:id/action` | 执行下载任务操作 |
| `GET` | `/api/downloads/:id/export.txt` | 导出下载内容 |

`/robots.txt` 当前禁止所有爬虫抓取。`/sitemap.xml` 根据页面路由生成，但需要登录会话；此应用默认作为受保护的私人阅读工具，不是公开索引站点。

## 书源规则兼容范围

解析器在 Cloudflare Worker 中处理静态规则，支持常见 HTML/CSS 选择器、Legado 选择器索引和组合操作符、部分 JSONPath，以及 XPath 1.0 规则。

Worker 不执行任意 Legado `@js` / `<js>` JavaScript，也不支持依赖动态网络请求的 `@get` 规则。遇到这些规则会返回明确错误；内置 QQ 书源包含单独适配的章节 URL 规则。因此当前实现提升了静态规则兼容性，但不等同于完整 Legado 运行时。

书源响应会优先按 BOM、HTTP `Content-Type` 或 HTML `meta` 中声明的编码解码；未声明编码时使用 UTF-8，并在数据不是有效 UTF-8 时回退到 GBK。

书源管理页的验证功能会使用关键词「三国」对所有书源执行搜索；请求失败、规则错误或未解析到结果都会标记为异常，并可选择批量清除。没有搜索规则或目标站点不包含该关键词的有效书源也可能被标记异常，请在清除前检查名称。

## 数据与安全说明

- 书源、书架及下载任务保存在 Durable Object SQLite 中。
- 搜索和阅读会由 Worker 请求书源配置中的外部站点。书源可配置 URL 和请求头，请只导入可信书源，并确认遵守目标站点的条款及当地法律。
- `LOGIN_PASSWORD` 应设置为强密码并作为 secret 管理，不要提交密码、Cookie 或其他凭据。
