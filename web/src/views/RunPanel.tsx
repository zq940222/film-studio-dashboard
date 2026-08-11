import { useCallback, useEffect, useRef, useState } from 'react';
import type { JobDetail, JobEventRecord, JobInfo, JobStatus } from '../../../shared/types';
import { postJson } from '../api';

/**
 * 任务控制台：SSE 实时日志 + 对话续聊（门禁确认、迭代修改）+ 取消。
 * 语义与服务端一致：任务正常结束是「本回合结束」而非「全部完成」——
 * 有会话 id 就一直可以继续对话，是否继续由用户判断。
 */

const STATUS_LABEL: Record<JobStatus, string> = {
  running: '进行中',
  ended: '回合结束',
  failed: '失败',
  canceled: '已取消',
};

function EventLine({ ev }: { ev: JobEventRecord }) {
  const cls =
    ev.kind === 'text'
      ? 'runlog__text'
      : ev.kind === 'result'
        ? ev.isError
          ? 'runlog__result runlog__result--error'
          : 'runlog__result'
        : ev.kind === 'stderr'
          ? 'runlog__stderr'
          : ev.kind === 'tool' || ev.kind === 'raw'
            ? `runlog__${ev.kind}`
            : 'runlog__meta';
  return <div className={`runlog__line ${cls}`}>{ev.text}</div>;
}

export function RunPanel({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const [info, setInfo] = useState<JobInfo | null>(null);
  const [events, setEvents] = useState<JobEventRecord[]>([]);
  const [input, setInput] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);

  useEffect(() => {
    setEvents([]);
    setInfo(null);
    const es = new EventSource(`/api/job/${encodeURIComponent(jobId)}/stream`);
    es.addEventListener('snapshot', (e) => {
      const detail = JSON.parse((e as MessageEvent).data) as JobDetail;
      const { events: evs, ...rest } = detail;
      setInfo(rest);
      setEvents(evs);
    });
    es.addEventListener('ev', (e) => {
      const ev = JSON.parse((e as MessageEvent).data) as JobEventRecord;
      setEvents((prev) => (prev.length > 0 && prev[prev.length - 1].seq >= ev.seq ? prev : [...prev, ev]));
    });
    es.addEventListener('state', (e) => {
      setInfo(JSON.parse((e as MessageEvent).data) as JobInfo);
    });
    es.onerror = () => {
      /* 任务结束后服务端保持连接，出错多为页面刷新/服务重启；靠重开面板恢复 */
    };
    return () => es.close();
  }, [jobId]);

  // 自动吸底：用户上滚查看历史时不打扰
  useEffect(() => {
    const el = logRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [events]);

  const onScroll = useCallback(() => {
    const el = logRef.current;
    if (el) stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t) return;
      setSendError(null);
      setInput('');
      postJson(`/api/job/${encodeURIComponent(jobId)}/message`, { text: t }).catch((e: Error) =>
        setSendError(e.message),
      );
    },
    [jobId],
  );

  const cancel = useCallback(() => {
    void postJson(`/api/job/${encodeURIComponent(jobId)}/cancel`).catch(() => {});
  }, [jobId]);

  const running = info?.status === 'running';

  return (
    <div className="runpanel">
      <div className="runpanel__head">
        <span className={`runpanel__status runpanel__status--${info?.status ?? 'running'}`}>
          {info ? STATUS_LABEL[info.status] : '连接中'}
        </span>
        <strong>{info?.title ?? '…'}</strong>
        {info?.engine && <span className="chip">{info.engine}</span>}
        <div className="topbar__spacer" />
        {running && (
          <button className="btn btn--ghost" onClick={cancel}>
            取消任务
          </button>
        )}
        <button className="btn btn--ghost" onClick={onClose} aria-label="收起面板">
          收起
        </button>
      </div>
      <div className="runlog" ref={logRef} onScroll={onScroll}>
        {events.map((ev) => (
          <EventLine key={ev.seq} ev={ev} />
        ))}
        {events.length === 0 && <div className="runlog__meta runlog__line">等待输出…</div>}
      </div>
      {info?.canResume && (
        <div className="runpanel__foot">
          <input
            className="runpanel__input"
            value={input}
            placeholder="回复引擎继续对话（门禁确认、修改意见…），回车发送"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(input);
            }}
          />
          <button className="btn btn--primary" onClick={() => send(input)} disabled={!input.trim()}>
            发送
          </button>
          <button className="btn" onClick={() => send('确认，继续。')} title="快捷确认（门禁放行）">
            ✓ 确认继续
          </button>
        </div>
      )}
      {sendError && <div className="runpanel__error">发送失败：{sendError}</div>}
    </div>
  );
}

/** 底部停靠抽屉：承载 RunPanel，不遮住页面主体的滚动 */
export function JobDrawer({ jobId, onClose }: { jobId: string | null; onClose: () => void }) {
  if (!jobId) return null;
  return (
    <div className="drawer">
      <RunPanel jobId={jobId} onClose={onClose} />
    </div>
  );
}
