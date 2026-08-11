// Electron 桌面壳：在主进程内直接 import server（同进程跑 Express，用户免装 Node），
// 服务就绪后开一个窗口加载 http://127.0.0.1:<port>。
// 端口策略：5799 上已经跑着本仪表盘（比如 CLI 版）就直接复用；被别的程序占着就换随机空闲端口。
import { app, BrowserWindow, dialog, shell } from 'electron';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE_PORT = Number(process.env.PORT ?? 5799);
// CI/本地冒烟模式：起服务、验证首页可用后直接退出，全程不开窗口（打包链路的无头自检）
const SMOKE = process.argv.includes('--smoke');

/** 该端口上是否已经跑着本仪表盘（/api/state 返回 version 字段即视为是） */
async function isDashboard(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const data = await res.json();
    return typeof data?.version === 'string';
  } catch {
    return false;
  }
}

/** 端口当前是否可绑定（探测后立即释放） */
function listenableOn(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

/** 取一个系统分配的空闲端口 */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitReady(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isDashboard(port)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`服务在 ${timeoutMs / 1000}s 内未就绪（端口 ${port}）`);
}

/** 确保仪表盘服务可用，返回其端口 */
async function ensureServer() {
  if (await isDashboard(BASE_PORT)) return BASE_PORT; // 已有实例（如 CLI 版），复用
  const port = (await listenableOn(BASE_PORT)) ? BASE_PORT : await freePort();
  process.env.PORT = String(port);
  delete process.env.FSD_OPEN; // 窗口就是界面，不让 server 再弹外部浏览器
  // server 入口顶层自行 app.listen；Windows 绝对路径必须转 file:// URL 才能 import
  await import(pathToFileURL(path.join(HERE, 'server', 'dist', 'server', 'src', 'index.js')).href);
  await waitReady(port, 15_000);
  return port;
}

let win = null;

function createWindow(url) {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  // 页面里的外链交给系统浏览器，窗口只承载仪表盘本身
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    shell.openExternal(target);
    return { action: 'deny' };
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadURL(url);
}

if (!SMOKE && !app.requestSingleInstanceLock()) {
  // 已有一个桌面实例在跑：交给它聚焦窗口，本实例退出
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.on('window-all-closed', () => app.quit()); // 关窗即退，服务随进程结束

  app.whenReady().then(async () => {
    try {
      const port = await ensureServer();
      const url = `http://127.0.0.1:${port}`;
      if (SMOKE) {
        // 首页必须真的吐出 SPA（验证 express.static 在 asar 里可用），只探端口不够
        const res = await fetch(url);
        const html = await res.text();
        if (!res.ok || !html.includes('id="root"')) {
          throw new Error(`首页异常：HTTP ${res.status}，长度 ${html.length}`);
        }
        console.log(`[smoke] ok ${url}`);
        app.exit(0);
        return;
      }
      createWindow(url);
      // macOS：窗口全关后点 Dock 图标能重开（quit 前的窗口期）
      app.on('activate', () => {
        if (!win) createWindow(url);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (SMOKE) {
        console.error(`[smoke] fail: ${msg}`);
        app.exit(1);
        return;
      }
      dialog.showErrorBox('Film Studio Dashboard 启动失败', msg);
      app.exit(1);
    }
  });
}
