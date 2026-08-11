import type { UpdateResponse } from '../../shared/types.js';

/**
 * 版本更新检查与应用。
 * 最新版本不走 api.github.com（对国内网络不稳、且有速率限制），而是 HEAD 请求
 * releases/latest 拿 302 重定向里的 tag（.../releases/tag/vX.Y.Z）——与安装直链同一域。
 * 应用方式按运行时分流：
 *  - cli（npm 全局安装）：跑 `npm install -g <tgz 直链>`（与 `fsd update` 同一条命令），重启生效
 *  - desktop（Electron 壳，process.versions.electron 存在）：引导下载对应平台安装包覆盖安装
 */

const REPO_URL = 'https://github.com/zq940222/film-studio-dashboard';
export const TGZ_URL = `${REPO_URL}/releases/latest/download/film-studio-dashboard.tgz`;

export function runtimeKind(): 'cli' | 'desktop' {
  return (process.versions as Record<string, string | undefined>).electron ? 'desktop' : 'cli';
}

export function installerUrl(): string {
  return process.platform === 'darwin'
    ? `${REPO_URL}/releases/latest/download/FilmStudioDashboard.dmg`
    : `${REPO_URL}/releases/latest/download/FilmStudioDashboard-Setup.exe`;
}

async function fetchLatestVersion(): Promise<string | null> {
  // GitHub 直连在部分网络下相当抖（实测连续失败后自愈），内置三次短重试
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${REPO_URL}/releases/latest`, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      });
      const location = res.headers.get('location') ?? '';
      const m = location.match(/\/releases\/tag\/v?([\d][\d.]*)/);
      if (m) return m[1];
    } catch {
      /* 抖动，稍候重试 */
    }
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return null; // 持续不可达时静默降级：只是查不到新版，不影响使用
}

/** 语义化版本比较：a > b 返回 1 */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

let cache: { at: number; latest: string | null } | null = null;
const CACHE_TTL = 30 * 60 * 1000;

export async function checkUpdate(current: string, force = false): Promise<UpdateResponse> {
  if (force || !cache || Date.now() - cache.at > CACHE_TTL) {
    cache = { at: Date.now(), latest: await fetchLatestVersion() };
  }
  const latest = cache.latest;
  return {
    current,
    latest,
    updateAvailable: latest !== null && compareVersions(latest, current) > 0,
    runtime: runtimeKind(),
    downloadUrl: installerUrl(),
    checkedAt: cache.at,
  };
}
