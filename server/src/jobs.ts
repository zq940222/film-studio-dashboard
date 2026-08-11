import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { EngineId, JobDetail, JobEventKind, JobInfo, JobKind, JobStatus } from '../../shared/types.js';
import { buildSpawn, parseLine, type SpawnSpec } from './engines.js';

/**
 * 任务管理器：一个任务 = 一段与引擎的对话（或一条安装命令）。
 * 关键语义：无头模式下分不清「问门禁」和「干完了」，所以正常退出一律置 ended、
 * 保留会话 id 可继续对话（resume 在同一个任务上追加，状态回到 running）。
 * 取消在 Windows 用 taskkill /T /F 杀整棵进程树（shell:true 下 child.pid 是 cmd 的 pid，
 * 直接 kill 会留孤儿），已用探针验证。
 */

const MAX_EVENTS = 3000;

interface JobEvent {
  seq: number;
  ts: number;
  kind: JobEventKind;
  text: string;
  isError?: boolean;
}

class Job {
  readonly id = randomUUID();
  readonly kind: JobKind;
  readonly engine: EngineId | null;
  readonly projectDir: string | null;
  readonly title: string;
  readonly cwd: string;
  status: JobStatus = 'running';
  sessionId: string | null = null;
  startedAt = Date.now();
  endedAt: number | null = null;
  exitCode: number | null = null;
  events: JobEvent[] = [];
  private seq = 0;
  private truncated = false;
  child: ChildProcess | null = null;
  listeners = new Set<Response>();

  constructor(opts: { kind: JobKind; engine: EngineId | null; projectDir: string | null; title: string; cwd: string }) {
    this.kind = opts.kind;
    this.engine = opts.engine;
    this.projectDir = opts.projectDir;
    this.title = opts.title;
    this.cwd = opts.cwd;
  }

  get canResume(): boolean {
    return this.kind === 'stage' && this.sessionId !== null && (this.status === 'ended' || this.status === 'failed');
  }

  info(): JobInfo {
    return {
      id: this.id,
      kind: this.kind,
      engine: this.engine,
      projectDir: this.projectDir,
      title: this.title,
      status: this.status,
      canResume: this.canResume,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      exitCode: this.exitCode,
      eventCount: this.events.length,
    };
  }

  detail(): JobDetail {
    return { ...this.info(), events: this.events };
  }

  push(kind: JobEventKind, text: string, isError?: boolean): void {
    const ev: JobEvent = { seq: this.seq++, ts: Date.now(), kind, text, ...(isError ? { isError } : {}) };
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) {
      this.events.splice(0, this.events.length - MAX_EVENTS);
      if (!this.truncated) {
        this.truncated = true;
        // 提示一次即可；老事件已被丢弃
      }
    }
    this.broadcast('ev', ev);
  }

  broadcast(event: 'ev' | 'state', payload: unknown): void {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.listeners) {
      try {
        res.write(frame);
      } catch {
        this.listeners.delete(res);
      }
    }
  }
}

function killTree(child: ChildProcess): void {
  if (child.pid == null) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
  } else {
    try {
      child.kill('SIGTERM');
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* 已退出 */
        }
      }, 3000).unref();
    } catch {
      /* 已退出 */
    }
  }
}

export class JobManager {
  private jobs = new Map<string, Job>();

  list(projectDir?: string | null): JobInfo[] {
    const all = [...this.jobs.values()].sort((a, b) => b.startedAt - a.startedAt);
    const filtered = projectDir === undefined ? all : all.filter((j) => j.projectDir === projectDir);
    return filtered.map((j) => j.info());
  }

  get(id: string): Job | null {
    return this.jobs.get(id) ?? null;
  }

  /** 同一项目（或同为工作区级）同时只允许一个进行中的引擎任务，防止并发写坏工作区 */
  private assertNotBusy(projectDir: string | null): void {
    for (const j of this.jobs.values()) {
      if (j.kind === 'stage' && j.status === 'running' && j.projectDir === projectDir) {
        throw Object.assign(new Error(`已有任务进行中：${j.title}`), { statusCode: 409 });
      }
    }
  }

  startEngineJob(opts: {
    engine: EngineId;
    cwd: string;
    prompt: string;
    projectDir: string | null;
    title: string;
  }): Job {
    this.assertNotBusy(opts.projectDir);
    const job = new Job({ kind: 'stage', engine: opts.engine, projectDir: opts.projectDir, title: opts.title, cwd: opts.cwd });
    this.jobs.set(job.id, job);
    job.push('meta', `▶ ${opts.title} · 引擎 ${opts.engine}`);
    this.attach(job, buildSpawn(opts.engine, { prompt: opts.prompt }));
    return job;
  }

  /** 安装等一次性 shell 命令：整条命令固定字符串，输出按行进面板 */
  startCommandJob(opts: { command: string; title: string; cwd: string }): Job {
    const job = new Job({ kind: 'install', engine: null, projectDir: null, title: opts.title, cwd: opts.cwd });
    this.jobs.set(job.id, job);
    job.push('meta', `▶ ${opts.title}`);
    job.push('tool', `$ ${opts.command}`);
    this.attach(job, { command: opts.command, args: [], stdinData: '' });
    return job;
  }

  resume(id: string, message: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw Object.assign(new Error('任务不存在'), { statusCode: 404 });
    if (!job.canResume || !job.engine) {
      throw Object.assign(new Error('该任务不可继续对话（无会话或仍在进行中）'), { statusCode: 409 });
    }
    this.assertNotBusy(job.projectDir);
    job.status = 'running';
    job.endedAt = null;
    job.push('meta', `↩ 你：${message}`);
    this.attach(job, buildSpawn(job.engine, { prompt: message, resumeSessionId: job.sessionId }));
    job.broadcast('state', job.info());
    return job;
  }

  cancel(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw Object.assign(new Error('任务不存在'), { statusCode: 404 });
    if (job.status === 'running' && job.child) {
      killTree(job.child);
      job.status = 'canceled';
      job.endedAt = Date.now();
      job.push('meta', '✕ 已取消');
      job.broadcast('state', job.info());
    }
    return job;
  }

  /** SSE 订阅：先发全量快照，再实时推送 */
  subscribe(id: string, res: Response): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(job.detail())}\n\n`);
    job.listeners.add(res);
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* 断开由 close 处理 */
      }
    }, 25_000);
    res.on('close', () => {
      clearInterval(ping);
      job.listeners.delete(res);
    });
    return true;
  }

  private attach(job: Job, spec: SpawnSpec): void {
    // shell:true 的用途见 engines.ts 顶注：npm shim（codex.cmd）没有 shell 解析不了；
    // 提示词全走 stdin，命令行零用户输入
    const child = spawn(spec.command, spec.args, {
      cwd: job.cwd,
      shell: true,
      windowsHide: true,
      env: process.env,
    });
    job.child = child;

    if (spec.stdinData) child.stdin?.write(spec.stdinData);
    child.stdin?.end();

    let stdoutBuf = '';
    child.stdout?.setEncoding('utf-8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutBuf += chunk;
      let idx: number;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx);
        stdoutBuf = stdoutBuf.slice(idx + 1);
        this.handleLine(job, line);
      }
    });
    let stderrBuf = '';
    child.stderr?.setEncoding('utf-8');
    child.stderr?.on('data', (chunk: string) => {
      stderrBuf += chunk;
      let idx: number;
      while ((idx = stderrBuf.indexOf('\n')) >= 0) {
        const line = stderrBuf.slice(0, idx).trimEnd();
        stderrBuf = stderrBuf.slice(idx + 1);
        if (line) job.push('stderr', line);
      }
    });

    child.on('error', (err) => {
      job.push('result', `进程启动失败：${err.message}`, true);
    });
    child.on('close', (code) => {
      if (stdoutBuf.trim()) this.handleLine(job, stdoutBuf);
      if (stderrBuf.trim()) job.push('stderr', stderrBuf.trim());
      if (job.status === 'canceled') return; // cancel 已定局
      job.exitCode = code;
      job.endedAt = Date.now();
      const sawError = job.events.some((e) => e.kind === 'result' && e.isError);
      job.status = code === 0 && !sawError ? 'ended' : 'failed';
      job.broadcast('state', job.info());
    });
  }

  private handleLine(job: Job, line: string): void {
    if (job.kind === 'install' || !job.engine) {
      const t = line.trimEnd();
      if (t) job.push('raw', t);
      return;
    }
    for (const ev of parseLine(job.engine, line)) {
      if (ev.sessionId) job.sessionId = ev.sessionId;
      job.push(ev.kind, ev.text, ev.isError);
    }
  }
}

export const jobManager = new JobManager();
