# 墨井 · Inkwell

> 一页纸，一条线。安静的 AI 写作与对话空间。

一个刻意做减法的 AI 对话页：首屏只有一条居中的输入下划线和一句提示语，什么都没有。
第一次发送之后，那条线安静地移到页面下方（留足空白，不贴屏幕），对话在同一条栏宽里展开。

**这个页面是一次性的、匿名的。** 对话、设置、API Key、主题选择全部只存在于当前标签页的内存里，
刷新或关闭即消失——不写 localStorage、不写 cookie、不写 IndexedDB。

---

## 功能

| | |
|---|---|
| **对话** | 单会话、流式输出、Markdown 渲染、推理过程可折叠 |
| **多供应商** | 24 家预设（国内直连 12 / 国际 13），也可填任意 OpenAI 兼容服务的 URL + Key |
| **模型发现** | 一键获取模型列表；也能手填模型 ID（手填的永不被覆盖） |
| **能力识别** | 自动判断每个模型是否支持对话 / 推理 / 视觉 / 工具，标注上下文窗口大小 |
| **上下文压缩** | 用到窗口的 80% 时自动把早期对话折叠成摘要（由当前模型撰写），原消息仍保留在页面上 |
| **主题** | 自适应 / 浅色 / 深色。浅色是日式宣纸，深色是同一张纸的夜晚版 |
| **导出** | Markdown / 纯文本 / JSON，包含被压缩掉的早期内容 |
| **分享** | 系统分享面板；不支持时自动退回复制 |

## 技术栈

原生 TypeScript，无前端框架。

- **后端**：Hono 5 + `@hono/node-server`，Node ≥ 22.18（原生跑 `.ts`，无需编译）
- **前端**：手写 DOM，无虚拟 DOM；Markdown 用 `marked` + `DOMPurify`
- **样式**：纯 CSS，宣纸质感用内联 data-URI SVG `feTurbulence`
- **首屏预算**：JS 46KB gzip + CSS 4.8KB gzip（无任何 webfont）

## 本地运行

```bash
npm install

# 开发：Vite (5173) + API (3000)，Vite 代理 /api
npm run dev

# 生产
npm run build
npm start          # http://127.0.0.1:3000
```

## 校验

```bash
npm run typecheck   # tsc --noEmit
npm test            # 后端 + 共享层单元测试（node:test）
npm run e2e         # 真浏览器端到端（Playwright）
npm run verify      # 以上全跑 + 构建
```

`npm run e2e` 会起一个假的上游服务，用真实的 Chromium 走完整链路：
首屏居中 → 配置模型 → 获取列表 → 发送 → 流式 → 下划线下移 → 导出 → 刷新即清空。

## 部署

仓库根目录带 `Dockerfile`，OpenShip 面板会直接识别：

```bash
docker build -t inkwell .
docker run -d -p 3000:3000 --name inkwell inkwell
```

面板部署时：

- **构建方式**：Dockerfile（仓库根目录）
- **端口**：3000
- **公开端点**：`/` → 容器 3000
- **环境变量**：无需（`PORT` 默认 3000）

## 隐私

请求由本站转发到**你自己填写的**服务商，本站不保存任何内容、不记录日志、不经手第三方。
API Key 只存在于浏览器内存和发往该服务商的那一次请求里。

## 目录

```
server/     Hono 应用、上游适配器（OpenAI / Anthropic 两种线协议）
src/        客户端：状态、对话引擎、设置面板、渲染
shared/     前后端共用：类型、供应商预设、能力识别、token 估算
tests/      端到端（Playwright）与视觉截图脚本
```
