import type { EngineId, JobEventKind } from '../../shared/types.js';

/**
 * 引擎适配器：把「一段提示词」翻译成 CLI 进程参数，把 CLI 的 JSONL 输出归一化成事件。
 * 两个引擎的提示词都走 stdin（claude -p 无位置参数时读 stdin；codex exec 的 PROMPT 传 "-"），
 * 命令行里只有固定 token 与我们自己解析出的会话 id（先验格式），因此 shell:true 无注入面。
 *
 * 事件结构以真实探针样本为准（scratchpad spike-claude.jsonl / spike-codex2.jsonl，2026-08-11 捕获）：
 *  claude 2.1.220 stream-json：system:init{session_id} / assistant{message.content[]} / result{is_error,result}
 *    —— stdout 里可能混入非 JSON 行（如用户 hook 的报错），解析必须容忍。
 *  codex 0.139.0 --json：thread.started{thread_id} / turn.started / item.completed{item} / turn.completed{usage}
 *    —— 非交互跑需要 --skip-git-repo-check（工作区不一定是 git 仓库），stdin 必须显式收尾。
 */

export interface SpawnSpec {
  command: string;
  args: string[];
  /** 写进 stdin 的提示词（写完立即 end） */
  stdinData: string;
}

export interface ParsedEvent {
  kind: JobEventKind;
  text: string;
  sessionId?: string;
  isError?: boolean;
}

const SESSION_ID_RE = /^[0-9a-zA-Z_-]{8,64}$/;

export function buildSpawn(
  engine: EngineId,
  opts: { prompt: string; resumeSessionId?: string | null },
): SpawnSpec {
  const sid = opts.resumeSessionId ?? null;
  if (sid && !SESSION_ID_RE.test(sid)) throw new Error(`非法会话 id：${sid}`);

  if (engine === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions'];
    if (sid) args.push('--resume', sid);
    return { command: 'claude', args, stdinData: opts.prompt };
  }
  // codex：resume 是子命令；--sandbox danger-full-access 与 claude 的 bypassPermissions 对等
  //（生成阶段要写工作区文件 + dreamina 走网络，read-only/workspace-write 均不够用）。
  // 注意 exec resume 不接受 --sandbox（沙箱随原会话，e2e 实测报 unexpected argument），只在首轮传。
  const args = ['exec'];
  if (sid) args.push('resume', sid);
  else args.push('--sandbox', 'danger-full-access');
  args.push('--json', '--skip-git-repo-check', '-');
  return { command: 'codex', args, stdinData: opts.prompt };
}

function truncate(s: string, n = 400): string {
  const t = s.trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function parseClaudeLine(line: string): ParsedEvent[] {
  let e: any;
  try {
    e = JSON.parse(line);
  } catch {
    return [{ kind: 'raw', text: line }];
  }
  if (e?.type === 'system' && e.subtype === 'init') {
    return [
      {
        kind: 'meta',
        text: `会话开始 · 模型 ${e.model ?? '?'} · 权限 ${e.permissionMode ?? '?'}`,
        sessionId: typeof e.session_id === 'string' ? e.session_id : undefined,
      },
    ];
  }
  if (e?.type === 'assistant' && Array.isArray(e.message?.content)) {
    const out: ParsedEvent[] = [];
    for (const block of e.message.content) {
      if (block?.type === 'text' && block.text) out.push({ kind: 'text', text: block.text });
      else if (block?.type === 'tool_use') {
        const input = block.input ? truncate(JSON.stringify(block.input), 200) : '';
        out.push({ kind: 'tool', text: `⚙ ${block.name ?? 'tool'} ${input}` });
      }
    }
    return out;
  }
  if (e?.type === 'user' && Array.isArray(e.message?.content)) {
    // 工具结果：只保留简短回执，完整内容留在引擎侧
    const results = e.message.content.filter((b: any) => b?.type === 'tool_result');
    if (results.length > 0) {
      const brief = results
        .map((b: any) => truncate(typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? ''), 160))
        .join(' | ');
      return brief ? [{ kind: 'tool', text: `↳ ${brief}` }] : [];
    }
    return [];
  }
  if (e?.type === 'result') {
    return [
      {
        kind: 'result',
        text: typeof e.result === 'string' && e.result ? e.result : `回合结束（${e.subtype ?? 'done'}）`,
        isError: e.is_error === true,
        sessionId: typeof e.session_id === 'string' ? e.session_id : undefined,
      },
    ];
  }
  // 其他事件类型（stream_event 等）静默跳过，避免刷屏
  return [];
}

function parseCodexLine(line: string): ParsedEvent[] {
  let e: any;
  try {
    e = JSON.parse(line);
  } catch {
    return [{ kind: 'raw', text: line }];
  }
  switch (e?.type) {
    case 'thread.started':
      return [
        {
          kind: 'meta',
          text: '会话开始（codex）',
          sessionId: typeof e.thread_id === 'string' ? e.thread_id : undefined,
        },
      ];
    case 'turn.started':
      return [];
    case 'item.started':
    case 'item.updated':
      return []; // 只在 completed 时展示，避免重复
    case 'item.completed': {
      const item = e.item ?? {};
      switch (item.type) {
        case 'agent_message':
          return item.text ? [{ kind: 'text', text: item.text }] : [];
        case 'reasoning':
          return item.text ? [{ kind: 'meta', text: truncate(item.text, 200) }] : [];
        case 'command_execution':
          return [
            {
              kind: 'tool',
              text: `⚙ $ ${item.command ?? ''}${item.aggregated_output ? `\n${truncate(item.aggregated_output, 300)}` : ''}`,
            },
          ];
        case 'file_change': {
          const files = Array.isArray(item.changes)
            ? item.changes.map((c: any) => c?.path ?? '').filter(Boolean).join(', ')
            : '';
          return [{ kind: 'tool', text: `⚙ 文件变更 ${files}` }];
        }
        default:
          return [{ kind: 'tool', text: `⚙ ${item.type ?? 'item'} ${truncate(JSON.stringify(item), 200)}` }];
      }
    }
    case 'turn.completed': {
      const u = e.usage ?? {};
      return [
        {
          kind: 'result',
          text: `回合结束（tokens 入 ${u.input_tokens ?? '?'} / 出 ${u.output_tokens ?? '?'}）`,
          isError: false,
        },
      ];
    }
    case 'turn.failed':
    case 'error':
      return [
        {
          kind: 'result',
          text: `出错：${truncate(JSON.stringify(e.error ?? e.message ?? e), 300)}`,
          isError: true,
        },
      ];
    default:
      return [{ kind: 'raw', text: truncate(line, 200) }];
  }
}

export function parseLine(engine: EngineId, line: string): ParsedEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  return engine === 'claude' ? parseClaudeLine(trimmed) : parseCodexLine(trimmed);
}
