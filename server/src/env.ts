import { exec } from 'node:child_process';
import { spawn } from 'node:child_process';
import type { EnvResponse, InstallableTool } from '../../shared/types.js';

/**
 * 编排环境检测与安装命令。
 * 检测靠 where/command -v（存在性）+ 各 CLI 自己的状态命令（版本/登录态）：
 *  - claude auth status 输出 JSON { loggedIn }（2.1.220 实测）
 *  - claude plugin list --json 输出插件数组，film-studio 插件 id 形如 film-studio@short-drama-studio
 *  - codex login status 输出 "Logged in ..." 文本
 * dreamina 是自定义 CLI 无版本命令，只做存在性检测；缺失时生成走浏览器（见 stages.ts）。
 */

function run(cmd: string, timeoutMs = 15_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout: stdout ?? '', stderr: stderr ?? '' });
    });
  });
}

async function commandExists(name: string): Promise<boolean> {
  const probe = process.platform === 'win32' ? `where ${name}` : `command -v ${name}`;
  return (await run(probe, 8_000)).ok;
}

/** 版本探测：取输出首行（"2.1.220 (Claude Code)" / "codex-cli 0.139.0" / "v20.x"） */
async function versionOf(cmd: string): Promise<string | null> {
  const r = await run(`${cmd} --version`, 10_000);
  if (!r.ok) return null;
  const line = r.stdout.trim().split(/\r?\n/)[0]?.trim();
  return line || null;
}

async function claudeLoggedIn(): Promise<boolean | null> {
  const r = await run('claude auth status', 15_000);
  try {
    const parsed = JSON.parse(r.stdout.trim()) as { loggedIn?: boolean };
    return typeof parsed.loggedIn === 'boolean' ? parsed.loggedIn : null;
  } catch {
    return null;
  }
}

async function pluginStatus(): Promise<{ installed: boolean; version: string | null }> {
  // 退出码不可靠（实测正常输出也可能非 0），只看 stdout 能否解析
  const r = await run('claude plugin list --json', 20_000);
  try {
    const list = JSON.parse(r.stdout.trim()) as { id?: string; version?: string }[];
    const hit = list.find((p) => typeof p.id === 'string' && p.id.startsWith('film-studio@'));
    return hit ? { installed: true, version: hit.version ?? null } : { installed: false, version: null };
  } catch {
    return { installed: false, version: null };
  }
}

async function codexLoggedIn(): Promise<boolean | null> {
  const r = await run('codex login status', 15_000);
  const text = `${r.stdout}\n${r.stderr}`;
  if (/logged in/i.test(text)) return true;
  if (/not logged in|not authenticated/i.test(text)) return false;
  return null;
}

let cache: { at: number; data: EnvResponse } | null = null;

export async function detectEnv(force = false): Promise<EnvResponse> {
  if (!force && cache && Date.now() - cache.at < 10_000) return cache.data;

  const [claudeVer, codexVer, nodeVer, dreaminaExists] = await Promise.all([
    versionOf('claude'),
    versionOf('codex'),
    versionOf('node'),
    commandExists('dreamina'),
  ]);
  // 登录/插件探测依赖对应 CLI 存在，避免白等超时
  const [loggedIn, plugin, codexAuth] = await Promise.all([
    claudeVer ? claudeLoggedIn() : Promise.resolve(null),
    claudeVer ? pluginStatus() : Promise.resolve({ installed: false, version: null }),
    codexVer ? codexLoggedIn() : Promise.resolve(null),
  ]);

  const data: EnvResponse = {
    checkedAt: Date.now(),
    claude: { installed: claudeVer !== null, version: claudeVer, loggedIn },
    plugin,
    codex: { installed: codexVer !== null, version: codexVer, loggedIn: codexAuth },
    dreamina: { installed: dreaminaExists },
    node: { installed: nodeVer !== null, version: nodeVer },
  };
  cache = { at: Date.now(), data };
  return data;
}

export function invalidateEnvCache(): void {
  cache = null;
}

/** 安装命令（以 shell 字符串跑成任务，日志进任务面板）。dreamina 无公开安装器：缺失走浏览器模式 */
export function installCommand(tool: InstallableTool): { title: string; command: string } | null {
  switch (tool) {
    case 'claude':
      return {
        title: '安装 Claude Code',
        command:
          process.platform === 'win32'
            ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"'
            : 'curl -fsSL https://claude.ai/install.sh | bash',
      };
    case 'codex':
      // 依赖 Node/npm；环境面板在 node 缺失时禁用该按钮并给提示
      return { title: '安装 Codex CLI', command: 'npm install -g @openai/codex' };
    case 'plugin':
      return {
        title: '安装 film-studio 插件',
        command:
          'claude plugin marketplace add zq940222/Claude-Code-Film-Studio' +
          ' && claude plugin install film-studio@short-drama-studio',
      };
    default:
      return null;
  }
}

/** 弹出系统终端跑 claude auth login（OAuth 要开浏览器交互，无法在任务面板里无头完成） */
export function openLoginTerminal(): boolean {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '"Claude 登录"', 'cmd', '/k', 'claude auth login'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        shell: false,
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('osascript', ['-e', 'tell application "Terminal" to do script "claude auth login"'], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } else {
      return false; // linux 桌面终端各异，前端降级为展示命令让用户自己跑
    }
    return true;
  } catch {
    return false;
  }
}
