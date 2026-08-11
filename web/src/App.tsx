import { useCallback, useEffect, useState } from 'react';
import type {
  CreditResponse,
  EngineId,
  EnvResponse,
  SettingsResponse,
  StateResponse,
  UpdateResponse,
} from '../../shared/types';
import { fetchJson, postJson, usePoll } from './api';
import { IconClapper, IconFolder, IconRefresh } from './ui';
import { EnvPanel } from './views/EnvPanel';
import { Overview } from './views/Overview';
import { Project } from './views/Project';
import { WorkspacePicker } from './views/WorkspacePicker';

/** hash 路由：#/ 总览，#/p/<dir> 项目详情 */
function useHashRoute(): [string, (h: string) => void] {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return [hash, (h: string) => (window.location.hash = h)];
}

function CreditChip() {
  const [credit, setCredit] = useState<CreditResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    setBusy(true);
    fetchJson<CreditResponse>('/api/credit')
      .then(setCredit)
      .catch(() => setCredit(null))
      .finally(() => setBusy(false));
  }, []);

  const label = busy
    ? '查询中…'
    : credit === null
      ? '积分余额'
      : credit.ok
        ? `积分 ${credit.balance ?? '见原文'}`
        : '查询失败';

  return (
    <button
      className="chip chip--credit"
      onClick={refresh}
      title={credit?.raw || '点击调 dreamina user_credit（只读查询）'}
      aria-label="刷新即梦积分余额"
    >
      <IconRefresh />
      {label}
    </button>
  );
}

/** 引擎切换：只影响新任务，进行中的会话不能换引擎续聊 */
function EngineSwitch() {
  const { data: settings, reload } = usePoll<SettingsResponse>('/api/settings', 15_000);
  const { data: env } = usePoll<EnvResponse>('/api/env', 30_000);
  if (!settings) return null;

  const ready = (engine: EngineId): boolean =>
    env === null
      ? true
      : engine === 'claude'
        ? env.claude.installed && env.claude.loggedIn === true && env.plugin.installed
        : env.codex.installed && env.codex.loggedIn === true;

  const pick = (engine: EngineId) => {
    if (engine === settings.engine) return;
    void postJson('/api/settings', { engine }).then(reload);
  };

  return (
    <div className="seg" role="radiogroup" aria-label="编排引擎（只影响新任务）" title="编排引擎：只影响新任务">
      {(['claude', 'codex'] as EngineId[]).map((engine) => (
        <button
          key={engine}
          role="radio"
          aria-checked={settings.engine === engine}
          className={settings.engine === engine ? 'active' : ''}
          onClick={() => pick(engine)}
        >
          {engine}
          {!ready(engine) && <i className="seg__warn" title="该引擎未就绪（见环境面板）" />}
        </button>
      ))}
    </div>
  );
}

/** 版本徽标：有新版时高亮，点击进环境面板更新 */
function VersionChip({ version, onOpen }: { version: string; onOpen: () => void }) {
  const { data: upd } = usePoll<UpdateResponse>('/api/update', 30 * 60_000);
  const hasUpdate = upd?.updateAvailable === true;
  return (
    <button
      className={hasUpdate ? 'chip chip--update' : 'chip'}
      onClick={onOpen}
      title={hasUpdate ? `新版 v${upd?.latest} 可用，点击更新` : `当前版本 v${version}`}
    >
      v{version}
      {hasUpdate && ' ↑'}
    </button>
  );
}

export function App() {
  const [hash, navigate] = useHashRoute();
  const { data: state, reload } = usePoll<StateResponse>('/api/state', 10_000);
  const [switching, setSwitching] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);

  if (!state) return <div className="empty">连接仪表盘服务中…</div>;

  const needPicker = switching || !state.active || !state.activeValid;
  const projectMatch = hash.match(/^#\/p\/(.+)$/);
  const projectDir = projectMatch ? decodeURIComponent(projectMatch[1]) : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__brand">
          <IconClapper />
          影视工作台
        </div>
        {state.active && (
          <button
            className="topbar__workspace"
            onClick={() => setSwitching(true)}
            title="切换工作目录"
          >
            <IconFolder />
            <span>{state.active}</span>
          </button>
        )}
        <div className="topbar__spacer" />
        <EngineSwitch />
        <VersionChip version={state.version} onOpen={() => setEnvOpen(true)} />
        <button className="chip" onClick={() => setEnvOpen(true)} title="编排环境：工具检测与安装">
          环境
        </button>
        <CreditChip />
      </header>
      {envOpen && <EnvPanel onClose={() => setEnvOpen(false)} />}
      <main className="main">
        {needPicker ? (
          <WorkspacePicker
            state={state}
            onSelected={() => {
              setSwitching(false);
              reload();
              navigate('#/');
            }}
          />
        ) : projectDir ? (
          <Project dir={projectDir} onBack={() => navigate('#/')} />
        ) : (
          <Overview onOpenProject={(dir) => navigate(`#/p/${encodeURIComponent(dir)}`)} />
        )}
      </main>
    </div>
  );
}
