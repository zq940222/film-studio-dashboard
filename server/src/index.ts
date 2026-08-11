import express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, rememberWorkspace, updateSettings, type UserConfig } from './config.js';
import { fetchCredit } from './credit.js';
import { detectEnv, installCommand, invalidateEnvCache, openLoginTerminal } from './env.js';
import { jobManager } from './jobs.js';
import { scanOverview, scanProject } from './scan.js';
import { actionInfo, buildPrompt, isKnownAction, STAGE_ACTIONS } from './stages.js';
import { checkUpdate, runtimeKind, TGZ_URL } from './update.js';
import { checkWorkspace } from './workspace.js';
import type {
  EngineId,
  InstallableTool,
  RunRequest,
  SettingsResponse,
  StateResponse,
} from '../../shared/types.js';

/** 版本号读自根 package.json（发布产物在包根、dev 时在仓库根），与包/tag 保持一致。
 *  按 name 匹配根包，跳过 dev 环境下先遇到的 server/package.json。 */
function readVersion(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')) as {
        name?: string;
        version?: string;
      };
      if (parsed.name === 'film-studio-dashboard') return parsed.version ?? '0.0.0';
    } catch {
      // 该层没有 package.json，继续向上找
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '0.0.0';
}

const VERSION = readVersion();
const PORT = Number(process.env.PORT ?? 5799);
const HOST = '127.0.0.1'; // 只绑本机，绝不对外暴露

// ---------- 启动参数：可选传工作目录（位置参数或 --workspace <path>） ----------
function workspaceFromArgs(): string | null {
  const args = process.argv.slice(2);
  const flagIdx = args.indexOf('--workspace');
  if (flagIdx >= 0 && args[flagIdx + 1]) return path.resolve(args[flagIdx + 1]);
  const positional = args.find((a) => !a.startsWith('-'));
  return positional ? path.resolve(positional) : null;
}

let config: UserConfig = loadConfig();
const argWorkspace = workspaceFromArgs();
if (argWorkspace) {
  const check = checkWorkspace(argWorkspace);
  if (check.ok) {
    config = rememberWorkspace(config, argWorkspace);
  } else {
    console.error(`[film-studio-dashboard] 启动参数指定的工作目录无效：${argWorkspace}（${check.reason}）`);
  }
}

function activeWorkspace(): string | null {
  if (!config.active) return null;
  return checkWorkspace(config.active).ok ? config.active : null;
}

// ---------- 轻量 TTL 缓存：轮询打满时也只按节奏读盘 ----------
const cache = new Map<string, { at: number; data: unknown }>();
function cached<T>(key: string, ttlMs: number, compute: () => T): T {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  const data = compute();
  cache.set(key, { at: Date.now(), data });
  return data;
}

const app = express();
app.use(express.json());

// 变更类请求的同源防线：浏览器跨站请求会带 Origin，非本服务来源一律拒绝
//（服务只绑 127.0.0.1，此检查防的是本机浏览器里其他页面的 CSRF）
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // 非浏览器客户端（curl 等）没有 Origin
  try {
    const { hostname } = new URL(origin);
    if (hostname === '127.0.0.1' || hostname === 'localhost') return next();
  } catch {
    /* 非法 Origin 落到拒绝 */
  }
  return res.status(403).json({ error: '跨站请求被拒绝' });
});

// ---------- 状态与工作区切换 ----------
app.get('/api/state', (_req, res) => {
  const state: StateResponse = {
    active: config.active,
    activeValid: activeWorkspace() !== null,
    recent: config.recent,
    version: VERSION,
  };
  res.json(state);
});

app.post('/api/workspace', (req, res) => {
  const p = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
  if (!p) return res.status(400).json({ ok: false, error: '缺少 path' });
  const resolved = path.resolve(p);
  const check = checkWorkspace(resolved);
  if (!check.ok) return res.status(400).json({ ok: false, error: check.reason });
  config = rememberWorkspace(config, resolved);
  cache.clear();
  return res.json({ ok: true, active: resolved, projectCount: check.projectCount });
});

// ---------- 只读观测 ----------
app.get('/api/overview', (_req, res) => {
  const ws = activeWorkspace();
  if (!ws) return res.status(409).json({ error: '未选择有效的工作目录' });
  return res.json(cached(`overview:${ws}`, 1000, () => scanOverview(ws)));
});

app.get('/api/project/:dir', (req, res) => {
  const ws = activeWorkspace();
  if (!ws) return res.status(409).json({ error: '未选择有效的工作目录' });
  const dir = req.params.dir;
  if (dir.includes('..') || dir.includes('/') || dir.includes('\\')) {
    return res.status(400).json({ error: '非法项目名' });
  }
  const detail = cached(`project:${ws}:${dir}`, 1000, () => scanProject(ws, dir));
  if (!detail) return res.status(404).json({ error: '项目不存在或 project.json 不可读' });
  return res.json(detail);
});

const DOC_EXT = new Set(['.md', '.txt', '.srt', '.json']);
app.get('/api/doc', (req, res) => {
  const ws = activeWorkspace();
  if (!ws) return res.status(409).json({ error: '未选择有效的工作目录' });
  const rel = typeof req.query.p === 'string' ? req.query.p : '';
  const abs = path.resolve(ws, rel);
  // 路径穿越防护：解析后必须仍在工作区内
  if (!abs.startsWith(path.resolve(ws) + path.sep)) return res.status(400).json({ error: '非法路径' });
  if (!DOC_EXT.has(path.extname(abs).toLowerCase())) return res.status(400).json({ error: '仅支持文本类文件' });
  try {
    const st = fs.statSync(abs);
    if (st.size > 2 * 1024 * 1024) return res.status(413).json({ error: '文件过大' });
    return res.json({ path: rel, content: fs.readFileSync(abs, 'utf-8'), mtimeMs: st.mtimeMs });
  } catch {
    return res.status(404).json({ error: '文件不存在' });
  }
});

// ---------- 积分（只读查询） ----------
app.get('/api/credit', async (_req, res) => {
  res.json(await fetchCredit());
});

// ---------- 编排：环境检测 / 设置 / 任务 ----------

app.get('/api/env', async (req, res) => {
  res.json(await detectEnv(req.query.force === '1'));
});

app.post('/api/env/install', (req, res) => {
  const tool = req.body?.tool as InstallableTool;
  const cmd = installCommand(tool);
  if (!cmd) return res.status(400).json({ error: '未知组件' });
  invalidateEnvCache();
  const job = jobManager.startCommandJob({ command: cmd.command, title: cmd.title, cwd: os.homedir() });
  return res.json({ ok: true, jobId: job.id });
});

app.post('/api/env/login', (_req, res) => {
  // claude 登录要走浏览器 OAuth，只能弹终端交给用户；codex 用 API key，面板展示指引
  const ok = openLoginTerminal();
  res.json({ ok, hint: ok ? '已打开终端，请在终端里完成登录' : '请手动在终端执行 claude auth login' });
});

async function settingsResponse(): Promise<SettingsResponse> {
  const env = await detectEnv();
  const effective =
    config.generationMode === 'auto'
      ? env.dreamina.installed
        ? 'cli'
        : 'browser'
      : config.generationMode;
  return { engine: config.engine, generationMode: config.generationMode, effectiveGenerationMode: effective };
}

app.get('/api/settings', async (_req, res) => {
  res.json(await settingsResponse());
});

app.post('/api/settings', async (req, res) => {
  const patch: Parameters<typeof updateSettings>[1] = {};
  if (req.body?.engine === 'claude' || req.body?.engine === 'codex') patch.engine = req.body.engine;
  if (['auto', 'cli', 'browser'].includes(req.body?.generationMode)) {
    patch.generationMode = req.body.generationMode;
  }
  config = updateSettings(config, patch);
  res.json(await settingsResponse());
});

app.get('/api/stage-actions', (_req, res) => {
  res.json(STAGE_ACTIONS);
});

// ---------- 版本更新 ----------
app.get('/api/update', async (req, res) => {
  res.json(await checkUpdate(VERSION, req.query.force === '1'));
});

app.post('/api/update/apply', (_req, res) => {
  // 桌面版走安装包下载（前端直接打开 downloadUrl），npm 原地更新只适用于 CLI 安装
  if (runtimeKind() === 'desktop') {
    return res.status(400).json({ error: '桌面版请下载新安装包覆盖安装' });
  }
  // fetch-retries：GitHub 直连在部分网络下抖动明显，让 npm 自己多试几次再判死刑
  const job = jobManager.startCommandJob({
    command: `npm install -g --fetch-retries 5 --fetch-retry-mintimeout 2000 --fetch-retry-maxtimeout 30000 ${TGZ_URL}`,
    title: '更新 film-studio-dashboard（完成后重启 fsd 生效）',
    cwd: os.homedir(),
  });
  return res.json({ ok: true, jobId: job.id });
});

/** 起一个阶段任务。:dir 为项目目录名，工作区级动作用 "-" */
app.post('/api/project/:dir/run', async (req, res) => {
  const ws = activeWorkspace();
  if (!ws) return res.status(409).json({ error: '未选择有效的工作目录' });
  const dir = req.params.dir === '-' ? null : req.params.dir;
  if (dir && (dir.includes('..') || dir.includes('/') || dir.includes('\\'))) {
    return res.status(400).json({ error: '非法项目名' });
  }
  const body = req.body as RunRequest;
  let action = typeof body?.action === 'string' ? body.action.trim() : '';
  if (!action || !isKnownAction(action)) return res.status(400).json({ error: '未知动作' });
  // 归一化：nextStep 给的是 /design 这类短 slash——无附加参数且能对上动作 key 时还原成 key，
  // 让主按钮在 codex 引擎下也能用；带参数的原始 slash 仍是 claude 专属
  if (action.startsWith('/')) {
    const stripped = action.replace(/^\/(film-studio:)?/, '');
    const bare = stripped.split(/\s/)[0];
    if (stripped.trim() === bare && actionInfo(bare)) action = bare;
  }
  const engine: EngineId = body.engine === 'codex' || body.engine === 'claude' ? body.engine : config.engine;
  if (engine !== 'claude' && action.startsWith('/')) {
    return res.status(400).json({ error: '带参数的原始 slash 命令仅支持 claude 引擎' });
  }

  const settings = await settingsResponse();
  const prompt = buildPrompt(engine, action, {
    projectDir: dir,
    browserMode: settings.effectiveGenerationMode === 'browser',
  });
  const info = actionInfo(action.replace(/^\/(film-studio:)?/, '').split(/\s/)[0]);
  const title = info ? `${info.label}${dir ? ` · ${dir}` : ''}` : `${action}${dir ? ` · ${dir}` : ''}`;
  try {
    const job = jobManager.startEngineJob({ engine, cwd: ws, prompt, projectDir: dir, title });
    return res.json({ ok: true, jobId: job.id });
  } catch (e) {
    const err = e as Error & { statusCode?: number };
    return res.status(err.statusCode ?? 500).json({ error: err.message });
  }
});

app.get('/api/jobs', (req, res) => {
  const project = typeof req.query.project === 'string' ? (req.query.project === '-' ? null : req.query.project) : undefined;
  res.json(jobManager.list(project));
});

app.get('/api/job/:id', (req, res) => {
  const job = jobManager.get(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  return res.json(job.detail());
});

app.get('/api/job/:id/stream', (req, res) => {
  if (!jobManager.subscribe(req.params.id, res)) res.status(404).json({ error: '任务不存在' });
});

app.post('/api/job/:id/message', (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: '缺少 text' });
  try {
    const job = jobManager.resume(req.params.id, text);
    return res.json({ ok: true, jobId: job.id });
  } catch (e) {
    const err = e as Error & { statusCode?: number };
    return res.status(err.statusCode ?? 500).json({ error: err.message });
  }
});

app.post('/api/job/:id/cancel', (req, res) => {
  try {
    const job = jobManager.cancel(req.params.id);
    return res.json({ ok: true, status: job.status });
  } catch (e) {
    const err = e as Error & { statusCode?: number };
    return res.status(err.statusCode ?? 500).json({ error: err.message });
  }
});

// ---------- 目录浏览（只读，仅列子目录名，供页面挑选工作目录用） ----------
function hasProjects(dir: string): boolean {
  try {
    return fs.statSync(path.join(dir, 'projects')).isDirectory();
  } catch {
    return false;
  }
}

app.get('/api/fs', (req, res) => {
  const raw = typeof req.query.dir === 'string' && req.query.dir.trim() ? req.query.dir : os.homedir();
  const dir = path.resolve(raw);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dir);
  } catch {
    return res.status(404).json({ error: '目录不存在或不可访问' });
  }
  if (!stat.isDirectory()) return res.status(400).json({ error: '路径不是目录' });

  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return res.status(403).json({ error: '目录不可读' });
  }
  const entries = dirents
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => {
      const full = path.join(dir, e.name);
      return { name: e.name, path: full, isWorkspace: hasProjects(full) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = path.dirname(dir);
  return res.json({
    path: dir,
    parent: parent === dir ? null : parent, // 到达文件系统根时 dirname 等于自身
    isWorkspace: hasProjects(dir),
    entries,
  });
});

// ---------- 媒体服务（sendFile + root 自带 Range 与穿越防护） ----------
app.get('/media/*', (req, res) => {
  const ws = activeWorkspace();
  if (!ws) return res.status(409).end();
  const rel = decodeURIComponent(req.path.replace(/^\/media\//, ''));
  return res.sendFile(rel, { root: ws, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

// ---------- 生产模式：伺服前端构建产物 ----------
function findWebDist(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, 'web', 'dist', 'index.html');
    if (fs.existsSync(candidate)) return path.dirname(candidate);
    dir = path.dirname(dir);
  }
  return null;
}

const webDist = findWebDist();
if (webDist) {
  app.use(express.static(webDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) return next();
    return res.sendFile(path.join(webDist, 'index.html'));
  });
}

/** 用系统默认浏览器打开 URL；失败静默（绝不影响服务）。仅在 CLI 设置 FSD_OPEN=1 时调用。 */
function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // 没有浏览器/命令时忽略
    child.unref();
  } catch {
    /* 忽略：打开浏览器只是便利，失败不影响服务 */
  }
}

app.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`[film-studio-dashboard] ${url}  workspace=${config.active ?? '(未选择)'}`);
  if (!webDist) console.log('[film-studio-dashboard] 未发现 web/dist，当前为纯 API 模式（开发时请另起 vite）');
  // 仅 CLI 默认启动会设置 FSD_OPEN；dev/npm start 不设，避免 watch 反复弹窗
  if (process.env.FSD_OPEN === '1' && webDist) openBrowser(url);
});
