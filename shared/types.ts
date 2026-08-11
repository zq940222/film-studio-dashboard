/**
 * 工作区文件格式契约（与 film-studio 插件的唯一隐式契约）。
 * 来源：插件 agents/producer.md（project.json）、agents/cinematographer.md（shotlist.json）。
 * 观测扫描对这些文件严格只读；写入只发生在编排引擎（claude/codex 会话）里，仪表盘自身不直接写。
 */

export type StageStatus = 'pending' | 'in_progress' | 'approved' | 'done';
export type ShotStatus = 'pending' | 'submitted' | 'success' | 'failed';
export type ShotMode =
  | 'multimodal2video'
  | 'text2video'
  | 'image2video'
  | 'frames2video'
  | 'multiframe2video';

export type Medium = 'short-drama' | 'short-film' | 'anime';

/** projects/<片名>/project.json（老项目可能缺 medium/style/editing 字段） */
export interface ProjectJson {
  title?: string;
  genre?: string;
  format?: {
    medium?: Medium;
    ratio?: string;
    episode_duration_sec?: number;
    episodes?: number;
    style?: { preset?: string; name?: string };
  };
  editing?: {
    episode_overlap?: { enabled?: boolean; seconds?: number };
    intro_outro?: { enabled?: boolean };
  };
  status?: Partial<Record<StageKey, StageStatus>>;
  credits?: { spent?: number; notes?: string };
  created?: string;
}

export type StageKey = 'script' | 'storyboard' | 'design' | 'footage' | 'final';
export const STAGE_ORDER: StageKey[] = ['script', 'storyboard', 'design', 'footage', 'final'];

/** 04-footage/ep{NN}/shotlist.json 中的单镜（只挑仪表盘展示所需字段） */
export interface Shot {
  id: string;
  mode?: ShotMode;
  prompt?: string | null;
  duration?: number;
  model?: string | null;
  resolution?: string | null;
  silent?: boolean;
  status?: ShotStatus;
  submit_id?: string | null;
  file?: string | null;
  /** 质检/失败备注等未知字段原样透传 */
  [k: string]: unknown;
}

export interface ShotCounts {
  total: number;
  success: number;
  submitted: number;
  failed: number;
  pending: number;
}

export interface EpisodeInfo {
  ep: string; // "ep01"
  shotlistPath: string | null; // workspace 相对路径
  ratio?: string;
  shots: Shot[];
  counts: ShotCounts;
  srt: string | null;
  audio: FileEntry[]; // ep 目录及 bgm/ 下的音频文件（BGM 等，供试听）
  videos: string[]; // ep 目录下全部 mp4（含未收编中间产物）
}

export interface FileEntry {
  /** workspace 相对路径（正斜杠） */
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
}

export interface DesignInfo {
  styleBible: string | null;
  characters: FileEntry[];
  scenes: FileEntry[];
  keyframes: FileEntry[];
  raw: FileEntry[];
}

export interface PublishInfo {
  ep: string;
  copy: string | null;
  cover: string | null;
  log: string | null;
}

export interface ProjectSummary {
  /** projects/ 下目录名 */
  dir: string;
  title: string;
  medium: Medium;
  ratio: string;
  episodes: number;
  styleName: string | null;
  stages: Record<StageKey, StageStatus>;
  shotCounts: ShotCounts;
  creditsSpent: number;
  created: string | null;
  /** 卡点与下一步建议 */
  nextStep: { command: string; label: string; gate: string | null };
  updatedAtMs: number;
}

export interface ProjectDetail extends ProjectSummary {
  projectJson: ProjectJson;
  episodesInfo: EpisodeInfo[];
  design: DesignInfo;
  /** 分组的 markdown 文档（工作区相对路径） */
  docs: { group: string; files: FileEntry[] }[];
  finals: FileEntry[];
  publish: PublishInfo[];
  creditsNotes: string | null;
}

export interface OverviewResponse {
  workspace: string;
  scannedAt: number;
  projects: ProjectSummary[];
}

export interface StateResponse {
  active: string | null;
  activeValid: boolean;
  recent: string[];
  version: string;
}

/** 目录浏览：仅用于在页面里挑选工作目录，只列子目录名、不涉及文件内容 */
export interface FsEntry {
  name: string;
  path: string;
  /** 该子目录看起来是个 film-studio 工作区（含 projects/） */
  isWorkspace: boolean;
}

export interface FsListResponse {
  /** 当前目录绝对路径 */
  path: string;
  /** 上一级目录；已是文件系统根时为 null */
  parent: string | null;
  /** 当前目录本身是否为有效工作区 */
  isWorkspace: boolean;
  entries: FsEntry[];
}

export interface CreditResponse {
  ok: boolean;
  balance: number | null;
  raw: string;
  checkedAt: number;
  error?: string;
}

// ---------- 编排（v0.5+：仪表盘从只读观测升级为工作流控制台） ----------

/** 驱动工作流的 CLI 引擎。引擎按任务选择：会话不能跨引擎续聊 */
export type EngineId = 'claude' | 'codex';
/** 生成方式：auto=检测到 dreamina CLI 用 CLI，否则提示引擎走浏览器自动化 */
export type GenerationMode = 'auto' | 'cli' | 'browser';

export interface SettingsResponse {
  engine: EngineId;
  generationMode: GenerationMode;
  /** auto 解析后的实际生效方式 */
  effectiveGenerationMode: 'cli' | 'browser';
}

/** 环境检测：编排所需外部工具的安装/登录状态 */
export interface EnvResponse {
  checkedAt: number;
  claude: { installed: boolean; version: string | null; loggedIn: boolean | null };
  plugin: { installed: boolean; version: string | null };
  codex: { installed: boolean; version: string | null; loggedIn: boolean | null };
  dreamina: { installed: boolean };
  node: { installed: boolean; version: string | null };
}

/** 可通过面板一键安装的组件 */
export type InstallableTool = 'claude' | 'codex' | 'plugin';

/** 阶段动作（/api/stage-actions 返回项；定义与提示词映射在 server/src/stages.ts） */
export interface StageAction {
  key: string;
  label: string;
  /** 有门禁的阶段，任务结束后面板会提示确认 */
  gate: string | null;
  /** true=需要选定项目；false=工作区级（新建项目/状态巡检） */
  projectScoped: boolean;
}

export type JobKind = 'stage' | 'install';
/** running=进行中；ended=本回合正常结束（可继续对话）；failed/canceled 同字面义 */
export type JobStatus = 'running' | 'ended' | 'failed' | 'canceled';

export type JobEventKind = 'meta' | 'text' | 'tool' | 'result' | 'stderr' | 'raw';

export interface JobEventRecord {
  seq: number;
  ts: number;
  kind: JobEventKind;
  text: string;
  isError?: boolean;
}

export interface JobInfo {
  id: string;
  kind: JobKind;
  engine: EngineId | null;
  /** 所属项目目录名；工作区级任务（如新建项目/巡检）与安装任务为 null */
  projectDir: string | null;
  title: string;
  status: JobStatus;
  /** 有会话 id 且已结束的任务可以继续对话（门禁确认、迭代修改） */
  canResume: boolean;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  eventCount: number;
}

export interface JobDetail extends JobInfo {
  events: JobEventRecord[];
}

/** 版本更新检查（/api/update） */
export interface UpdateResponse {
  current: string;
  /** 查不到（网络不可达）时为 null */
  latest: string | null;
  updateAvailable: boolean;
  /** cli=npm 全局安装（npm install -g 原地更新）；desktop=Electron 壳（下载安装包覆盖安装） */
  runtime: 'cli' | 'desktop';
  /** 当前平台的安装包直链（desktop 更新用） */
  downloadUrl: string;
  checkedAt: number;
}

export interface RunRequest {
  /** 阶段动作 key（stages.ts 定义）或原始命令（以 / 开头，claude 引擎专用） */
  action: string;
  engine?: EngineId;
}

export interface RunResponse {
  ok: boolean;
  jobId: string;
}
