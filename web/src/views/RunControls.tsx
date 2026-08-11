import { useEffect, useRef, useState } from 'react';
import type { JobInfo, RunResponse, StageAction } from '../../../shared/types';
import { postJson, usePoll } from '../api';

/**
 * 阶段执行控件：主按钮跑指定动作 + 下拉菜单跑任意阶段。
 * projectDir 为 null 时是工作区级（新建项目/状态巡检）。
 * 同一项目同时只允许一个任务（服务端 409 兜底，前端按 running 置灰）。
 */

export function useProjectJobs(projectDir: string | null): {
  jobs: JobInfo[];
  running: JobInfo | null;
  reload: () => void;
} {
  const { data, reload } = usePoll<JobInfo[]>(
    `/api/jobs?project=${projectDir === null ? '-' : encodeURIComponent(projectDir)}`,
    5_000,
  );
  const jobs = data ?? [];
  return { jobs, running: jobs.find((j) => j.status === 'running' && j.kind === 'stage') ?? null, reload };
}

export function RunControls({
  projectDir,
  primary,
  onJobStarted,
  runningJob,
}: {
  projectDir: string | null;
  /** 主按钮：来自 nextStep 的建议动作；null 则只渲染菜单 */
  primary: { action: string; label: string; gate: string | null } | null;
  onJobStarted: (jobId: string) => void;
  runningJob: JobInfo | null;
}) {
  const { data: actions } = usePoll<StageAction[]>('/api/stage-actions', 60_000);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const run = (action: string) => {
    setError(null);
    setMenuOpen(false);
    postJson<RunResponse>(`/api/project/${projectDir === null ? '-' : encodeURIComponent(projectDir)}/run`, {
      action,
    })
      .then((r) => onJobStarted(r.jobId))
      .catch((e: Error) => setError(e.message));
  };

  const disabled = runningJob !== null;
  const menuItems = (actions ?? []).filter((a) => a.projectScoped === (projectDir !== null));

  return (
    <div className="runctl" ref={menuRef}>
      {runningJob ? (
        <button className="btn btn--primary" onClick={() => onJobStarted(runningJob.id)}>
          <span className="runctl__pulse" aria-hidden />
          任务进行中 · 查看
        </button>
      ) : (
        primary && (
          <button className="btn btn--primary" onClick={() => run(primary.action)} title={primary.gate ?? undefined}>
            ▶ {primary.label}
          </button>
        )
      )}
      <button
        className="btn"
        disabled={disabled}
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="选择要执行的阶段"
      >
        阶段 ▾
      </button>
      {menuOpen && (
        <div className="runctl__menu card" role="menu">
          {menuItems.map((a) => (
            <button key={a.key} role="menuitem" onClick={() => run(a.key)}>
              {a.label}
              {a.gate && <span className="chip chip--gate">{a.gate}</span>}
            </button>
          ))}
        </div>
      )}
      {error && <span className="runctl__error">{error}</span>}
    </div>
  );
}
