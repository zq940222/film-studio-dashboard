import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineId, GenerationMode } from '../../shared/types.js';

/** 用户级配置：工作目录记忆 + 编排设置（引擎选择、生成方式） */
export interface UserConfig {
  active: string | null;
  recent: string[];
  /** 编排引擎：驱动工作流的 CLI（只影响新任务，已开始的会话不能换引擎续聊） */
  engine: EngineId;
  /** 生成方式：auto=装了 dreamina CLI 就用 CLI，否则走浏览器自动化 */
  generationMode: GenerationMode;
}

const CONFIG_DIR = path.join(os.homedir(), '.film-studio-dashboard');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const MAX_RECENT = 8;

export function loadConfig(): UserConfig {
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<UserConfig>;
    return {
      active: typeof parsed.active === 'string' ? parsed.active : null,
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((r) => typeof r === 'string') : [],
      engine: parsed.engine === 'codex' ? 'codex' : 'claude',
      generationMode:
        parsed.generationMode === 'cli' || parsed.generationMode === 'browser'
          ? parsed.generationMode
          : 'auto',
    };
  } catch {
    return { active: null, recent: [], engine: 'claude', generationMode: 'auto' };
  }
}

export function saveConfig(config: UserConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
}

export function rememberWorkspace(config: UserConfig, workspace: string): UserConfig {
  const normalized = path.resolve(workspace);
  const recent = [normalized, ...config.recent.filter((r) => path.resolve(r) !== normalized)].slice(
    0,
    MAX_RECENT,
  );
  const next: UserConfig = { ...config, active: normalized, recent };
  saveConfig(next);
  return next;
}

export function updateSettings(
  config: UserConfig,
  patch: Partial<Pick<UserConfig, 'engine' | 'generationMode'>>,
): UserConfig {
  const next: UserConfig = { ...config, ...patch };
  saveConfig(next);
  return next;
}
