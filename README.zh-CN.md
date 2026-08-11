[English](README.md) | **中文** | [日本語](README.ja.md)

# film-studio-dashboard 影视工作台仪表盘

[film-studio](https://github.com/zq940222/Claude-Code-Film-Studio) 影视工作台的**观测与编排控制台**：本地 web 应用，启动后选择工作目录，既能图形化观测所有项目（阶段进度与门禁卡点、镜头四态网格与成片播放、设定图画廊与风格锁、剧本/审片文档预览、发布物料与积分看板），也能一键驱动 claude / codex 执行各创作阶段——写剧本、拆分镜、画设定、生成视频、精剪、发布，门禁在任务面板里确认。

## 编排（v0.5 新增）

- **执行按钮**：项目页「执行下一步」跑 nextStep 建议的阶段，「阶段 ▾」菜单跑任意阶段；总览页可对话式新建项目
- **任务面板**：实时流式日志（SSE）；任务正常退出是「回合结束」而非"全部完成"——随时在输入框回复引擎继续对话（门禁确认、修改意见），也可取消
- **引擎切换**：顶栏在 claude / codex 之间切换，只影响新任务。claude 直接使用 film-studio 插件的完整创作流程；codex 用兼容提示词驱动，保真度较低
- **环境面板**：检测 Claude Code / 登录态 / film-studio 插件 / Codex / dreamina CLI / Node，缺什么一键安装（claude 登录需弹终端走 OAuth）
- **生成方式**：装了即梦 dreamina CLI 走 CLI；没装自动改走浏览器自动化（引擎操作即梦网页版），亦可手动强制

## 边界（v0.5 修订：从只读观测升级为编排控制台）

- **观测侧只读**：所有扫描与预览不改工作区任何文件
- **操作侧经由引擎**：阶段执行与门禁确认都通过 claude / codex 会话完成——仪表盘自身不直接写工作区，与你在终端里跑 `/script` 是同一机制。引擎以 bypassPermissions / danger-full-access 权限运行，等同你本人在终端授权
- 四道门禁改为在任务面板确认（v0.4 及之前"门禁只在 Claude Code 对话里确认"的约定自本版起变更；插件仓 ADR-0001 的"严格只读"条款不再适用于本仓）
- 服务只绑定 `127.0.0.1`，变更类接口有同源校验，媒体接口有路径穿越防护
- 与插件的文件契约不变（`project.json` / `shotlist.json` / 目录规范）

## 安装与使用（桌面安装包，无需 Node）

不想装 Node、不想敲命令？直接下载安装包，双击即用：

- **Windows**：下载 [FilmStudioDashboard-Setup.exe](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard-Setup.exe)，双击一路装完并自动启动，桌面会出现「Film Studio Dashboard」图标。首次运行若弹出 SmartScreen 提示，点「更多信息 → 仍要运行」（安装包未做代码签名）。
- **macOS**（Intel / Apple Silicon 通用包）：下载 [FilmStudioDashboard.dmg](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard.dmg)，打开后把应用拖进「应用程序」。因未做 Apple 公证，首次打开需**右键图标 →「打开」**；若提示“已损坏/无法验证”，到「系统设置 → 隐私与安全性」点「仍要打开」，或在终端执行 `xattr -cr "/Applications/Film Studio Dashboard.app"` 后再开。

桌面版与命令行版功能完全一致（同一套服务与页面，窗口即浏览器）；若命令行版 `fsd` 正在运行，桌面版会直接复用同一个服务而不是再起一个。更新方式：重新下载安装包覆盖安装。

## 安装与使用（命令行，全平台含 Windows）

前置：本机已装 Node ≥ 18。发布包是预构建的，安装很快。

```bash
# 安装（从 GitHub Release 装预构建包，无需 npm 账号）
npm i -g https://github.com/zq940222/film-studio-dashboard/releases/latest/download/film-studio-dashboard.tgz
```

装完之后，**日常启动只要三个字母**：

```bash
fsd
```

裸敲即可——自动打开上次用过的工作目录（记在 `~/.film-studio-dashboard/config.json`）并弹出浏览器。只有换目录或做别的事时才需要带参数：

```bash
fsd "D:/你的创作工作区"   # 切换工作目录（也可省略，启动后在页面里"浏览…"挑选）
fsd update               # 更新到最新发布版（重新拉取同一条 Release URL）
fsd version              # 版本号
fsd help                 # 帮助
```

> `fsd` 是 `film-studio-dashboard` 的短别名，随全局安装一起装好；上面每条命令里两者完全等价。

打开 <http://127.0.0.1:5799>。环境变量 `PORT` 可改端口；加 `--no-open` 则启动但不自动弹浏览器。

## 从源码运行 / 开发

```bash
git clone https://github.com/zq940222/film-studio-dashboard.git
cd film-studio-dashboard
npm install
npm run build        # 构建 web/dist 与 server/dist
npm start -- "D:/你的创作工作区"

npm run dev          # 开发模式（免构建，实时编译）：server(5799, tsx watch) + web(5173, vite) 并行，前端代理 /api 与 /media

# 桌面安装包（Electron 壳在 desktop/，先在根 npm run build 再进去构建）
npm --prefix desktop install
npm --prefix desktop run dist:win   # Windows 安装包；mac 上用 dist:mac
```

## 技术栈

- 前端：Vite + React + TypeScript，手写 CSS（设计系统见 `design-system/`，由 ui-ux-pro-max 生成）
- 后端：Express + TypeScript。观测：纯文件只读扫描 + mtime/TTL 缓存，前端 3s 轮询；编排：spawn claude/codex 无头会话（stream-json / exec --json），SSE 推流，taskkill 树杀取消
- 共享类型：`shared/types.ts`（工作区文件格式契约的 TS 化）
