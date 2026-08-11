import { useState } from 'react';
import type {
  EnvResponse,
  GenerationMode,
  InstallableTool,
  SettingsResponse,
  UpdateResponse,
} from '../../../shared/types';
import { postJson, usePoll } from '../api';
import { CopyButton } from '../ui';
import { RunPanel } from './RunPanel';

/**
 * 环境面板：编排所需外部工具的检测与安装。
 * 安装跑成任务、日志内嵌展示；claude 登录要 OAuth 弹终端；codex 登录展示指引。
 * dreamina 没有公开安装器：缺失时生成自动走浏览器自动化（也可手动强制）。
 */

function StatusDot({ ok }: { ok: boolean | null }) {
  const color = ok === null ? 'var(--status-pending)' : ok ? 'var(--status-success)' : 'var(--status-failed)';
  return <i className="envdot" style={{ background: color }} aria-hidden />;
}

const MODE_LABEL: Record<GenerationMode, string> = {
  auto: '自动（有 CLI 用 CLI，否则浏览器）',
  cli: '强制 dreamina CLI',
  browser: '强制浏览器自动化',
};

/** 版本更新区：CLI 安装跑 npm 任务原地更新，桌面版引导下载安装包覆盖安装 */
function UpdateSection({ onJobStarted }: { onJobStarted: (jobId: string) => void }) {
  const [checking, setChecking] = useState(false);
  const { data: upd, reload } = usePoll<UpdateResponse>('/api/update', 30 * 60_000);

  const recheck = () => {
    setChecking(true);
    void fetch('/api/update?force=1')
      .then(() => reload())
      .finally(() => setChecking(false));
  };

  const apply = () => {
    if (!upd) return;
    if (upd.runtime === 'desktop') {
      window.open(upd.downloadUrl); // Electron 壳里外链会转交系统浏览器下载
      return;
    }
    void postJson<{ jobId: string }>('/api/update/apply').then((r) => onJobStarted(r.jobId));
  };

  return (
    <div className="envmode" style={{ marginTop: 0, marginBottom: 'var(--space-3)' }}>
      <span className="dim">版本：</span>
      <code className="code">v{upd?.current ?? '…'}</code>
      {upd?.updateAvailable ? (
        <>
          <span className="chip chip--gate">新版 v{upd.latest}</span>
          <button className="btn btn--primary" onClick={apply}>
            {upd.runtime === 'desktop' ? '下载新版安装包' : '立即更新'}
          </button>
          {upd.runtime === 'desktop' ? (
            <span className="dim" style={{ fontSize: 12 }}>下载后双击覆盖安装</span>
          ) : (
            <span className="dim" style={{ fontSize: 12 }}>更新完成后重启 fsd 生效</span>
          )}
        </>
      ) : (
        <span className="dim" style={{ fontSize: 12 }}>
          {upd === null ? '' : upd.latest === null ? '检查失败（网络不可达）' : '已是最新'}
        </span>
      )}
      <button className="btn btn--ghost" disabled={checking} onClick={recheck}>
        {checking ? '检查中…' : '检查更新'}
      </button>
    </div>
  );
}

export function EnvPanel({ onClose }: { onClose: () => void }) {
  const { data: env, reload: reloadEnv } = usePoll<EnvResponse>('/api/env', 15_000);
  const { data: settings, reload: reloadSettings } = usePoll<SettingsResponse>('/api/settings', 15_000);
  const [installJobId, setInstallJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const install = (tool: InstallableTool) => {
    setBusy(true);
    postJson<{ jobId: string }>('/api/env/install', { tool })
      .then((r) => setInstallJobId(r.jobId))
      .catch((e: Error) => alert(`安装启动失败：${e.message}`))
      .finally(() => setBusy(false));
  };

  const login = () => {
    setBusy(true);
    postJson<{ ok: boolean; hint: string }>('/api/env/login')
      .then((r) => alert(r.hint))
      .finally(() => setBusy(false));
  };

  const setMode = (generationMode: GenerationMode) => {
    void postJson('/api/settings', { generationMode }).then(() => {
      reloadSettings();
    });
  };

  if (!env || !settings) {
    return (
      <div className="modal" onClick={onClose}>
        <div className="modal__body card" onClick={(e) => e.stopPropagation()}>
          <div className="empty">环境检测中…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__body card" onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <h2>编排环境</h2>
          <div className="topbar__spacer" />
          <button className="btn btn--ghost" onClick={() => reloadEnv()}>
            重新检测
          </button>
          <button className="btn btn--ghost" onClick={onClose}>
            关闭
          </button>
        </div>

        <UpdateSection onJobStarted={setInstallJobId} />

        <table className="envtable">
          <tbody>
            <tr>
              <td><StatusDot ok={env.claude.installed} /> Claude Code</td>
              <td className="dim">{env.claude.version ?? '未安装'}</td>
              <td>
                {!env.claude.installed && (
                  <button className="btn" disabled={busy} onClick={() => install('claude')}>安装</button>
                )}
              </td>
            </tr>
            <tr>
              <td><StatusDot ok={env.claude.installed ? env.claude.loggedIn : null} /> Claude 登录</td>
              <td className="dim">
                {!env.claude.installed ? '—' : env.claude.loggedIn ? '已登录' : env.claude.loggedIn === false ? '未登录（任务会认证失败）' : '未知'}
              </td>
              <td>
                {env.claude.installed && env.claude.loggedIn !== true && (
                  <button className="btn" disabled={busy} onClick={login}>打开终端登录</button>
                )}
              </td>
            </tr>
            <tr>
              <td><StatusDot ok={env.claude.installed ? env.plugin.installed : null} /> film-studio 插件</td>
              <td className="dim">{env.plugin.installed ? env.plugin.version ?? '已安装' : env.claude.installed ? '未安装' : '需先装 Claude Code'}</td>
              <td>
                {env.claude.installed && !env.plugin.installed && (
                  <button className="btn" disabled={busy} onClick={() => install('plugin')}>安装</button>
                )}
              </td>
            </tr>
            <tr>
              <td><StatusDot ok={env.codex.installed} /> Codex CLI</td>
              <td className="dim">
                {env.codex.version ?? (env.node.installed ? '未安装' : '未安装（需先装 Node.js）')}
              </td>
              <td>
                {!env.codex.installed && (
                  <button className="btn" disabled={busy || !env.node.installed} onClick={() => install('codex')}>
                    安装
                  </button>
                )}
              </td>
            </tr>
            <tr>
              <td><StatusDot ok={env.codex.installed ? env.codex.loggedIn : null} /> Codex 登录</td>
              <td className="dim">
                {!env.codex.installed ? '—' : env.codex.loggedIn ? '已登录' : '未登录，请在终端执行'}
                {env.codex.installed && !env.codex.loggedIn && <code className="code"> codex login</code>}
              </td>
              <td>{env.codex.installed && !env.codex.loggedIn && <CopyButton text="codex login" />}</td>
            </tr>
            <tr>
              <td><StatusDot ok={env.dreamina.installed} /> 即梦 dreamina CLI</td>
              <td className="dim">
                {env.dreamina.installed ? '已安装' : '未安装 —— 生成将走浏览器自动化（无需安装）'}
              </td>
              <td />
            </tr>
            <tr>
              <td><StatusDot ok={env.node.installed} /> Node.js</td>
              <td className="dim">{env.node.version ?? '未安装（仅安装 Codex 时需要）'}</td>
              <td />
            </tr>
          </tbody>
        </table>

        <div className="envmode">
          <span className="dim">生成方式：</span>
          {(['auto', 'cli', 'browser'] as GenerationMode[]).map((m) => (
            <label key={m} className="envmode__opt">
              <input
                type="radio"
                name="genmode"
                checked={settings.generationMode === m}
                onChange={() => setMode(m)}
              />
              {MODE_LABEL[m]}
            </label>
          ))}
          <span className="chip">当前生效：{settings.effectiveGenerationMode === 'cli' ? 'dreamina CLI' : '浏览器自动化'}</span>
        </div>

        <p className="dim" style={{ fontSize: 12, marginTop: 'var(--space-3)' }}>
          说明：claude 引擎直接使用 film-studio 插件的完整创作流程；codex 引擎用兼容提示词驱动，
          不加载插件的创作法则，保真度低于 claude，适合应急或对比。引擎按任务生效，进行中的会话不能换引擎续聊。
        </p>

        {installJobId && (
          <div style={{ marginTop: 'var(--space-4)' }}>
            <RunPanel
              jobId={installJobId}
              onClose={() => {
                setInstallJobId(null);
                reloadEnv();
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
