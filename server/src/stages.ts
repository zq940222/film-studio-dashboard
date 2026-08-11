import type { EngineId, StageAction } from '../../shared/types.js';

/**
 * 阶段动作 → 引擎提示词。
 * claude：直接用 film-studio 插件的 slash 命令（无头模式下的命令名以真实 init 事件为准，
 *         形如 /film-studio:script；见探针样本 spike-claude.jsonl 的 slash_commands 字段）。
 * codex：没有插件体系，用「工作区契约前言 + 阶段目标」的紧凑提示词驱动，保真度低于 claude
 *        （无法复用插件的完整创作法则），环境面板有明示。
 */

export const STAGE_ACTIONS: StageAction[] = [
  { key: 'studio-status', label: '状态巡检', gate: null, projectScoped: false },
  { key: 'new-drama', label: '新建项目', gate: null, projectScoped: false },
  { key: 'script', label: '剧本创作', gate: '门禁① 剧本定稿', projectScoped: true },
  { key: 'storyboard', label: '拆分镜', gate: null, projectScoped: true },
  { key: 'design', label: '设定图', gate: '门禁② 设定图定稿', projectScoped: true },
  { key: 'shoot', label: '生成视频（开拍）', gate: '门禁③ 积分报价确认', projectScoped: true },
  { key: 'review', label: '审片质检', gate: null, projectScoped: true },
  { key: 'edit', label: '粗剪拼接', gate: null, projectScoped: true },
  { key: 'music', label: '配乐', gate: null, projectScoped: true },
  { key: 'finalcut', label: '精剪成片', gate: null, projectScoped: true },
  { key: 'publish', label: '发布', gate: '门禁④ 发布确认', projectScoped: true },
];

const ACTION_KEYS = new Set(STAGE_ACTIONS.map((a) => a.key));

/** codex 引擎的工作区契约前言（与插件 ADR 的文件格式契约对齐，人工压缩版） */
const CODEX_CONTRACT = `你在一个 film-studio 影视创作工作区中工作（当前目录即工作区根）。工作区契约：
- projects/<项目名>/project.json 记录元信息与阶段状态：status 含 script/storyboard/design/footage/final，取值 pending/in_progress/approved/done
- 项目目录：01-script/（剧本）02-storyboard/（分镜表）03-design/（设定图）04-footage/ep{NN}/（shotlist.json 与视频片段）05-final/（成片）06-publish/（发布物料）
- 视频/图像生成默认用 dreamina CLI（dreamina --help 查用法）
- 完成阶段工作后更新 project.json 对应阶段状态
- 涉及门禁（需用户确认的决策，如剧本定稿、积分报价）时：列出待确认事项后停下，等用户回复再继续`;

/** 各阶段给 codex 的目标描述（claude 走插件 slash，不需要这段） */
const CODEX_GOALS: Record<string, string> = {
  'studio-status': '巡检工作区所有项目：读取各 project.json 与 shotlist.json，汇总每个项目卡在哪个阶段、下一步该做什么。只读，不改任何文件。',
  'new-drama': '与用户对话式收集新项目信息（片名/形态/题材/画幅/时长/集数），然后创建标准项目目录与 project.json。缺信息就先问。',
  script: '为目标项目创作剧本：大纲、人物小传、分集剧本写入 01-script/。完成后把 status.script 置 in_progress 并列出待用户确认的定稿要点（门禁①）。',
  storyboard: '把定稿剧本拆成分镜表写入 02-storyboard/：镜号、景别、运镜、时长、画面描述、台词、情绪。完成后更新 status.storyboard。',
  design: '为角色与场景生成设定图存入 03-design/，维护视觉一致性。完成后把 status.design 置 in_progress 并列出待确认要点（门禁②）。',
  shoot: '按分镜表生成 04-footage/ep{NN}/shotlist.json 提示词清单，先给出积分消耗预估并停下等确认（门禁③）；确认后逐镜提交生成、轮询下载。',
  review: '对 04-footage 下已生成的镜头抽帧质检：画面瑕疵、角色一致性、与分镜匹配度，产出审片报告与回炉清单。',
  edit: '用 ffmpeg 把镜头片段按分镜顺序统一编码并拼接成粗剪预览。',
  music: '为项目生成/整理背景音乐，放入对应 ep 目录的 bgm/ 下。',
  finalcut: '组装精剪：镜头序列+转场、BGM、字幕，产出成片到 05-final/。完成后更新 status.final。',
  publish: '撰写发布文案与封面素材存入 06-publish/，列出发布清单后停下等用户确认（门禁④），确认后再执行发布。',
};

/** 生成方式提示（dreamina CLI 缺失或用户手选浏览器时附加） */
const BROWSER_MODE_NOTE =
  '注意：本机不使用 dreamina CLI。所有图像/视频生成请改用浏览器自动化（agent-browser 技能）操作即梦网页版完成，产物仍按目录契约落盘，其余流程不变。';

export function isKnownAction(action: string): boolean {
  return ACTION_KEYS.has(action) || action.startsWith('/');
}

export function actionInfo(action: string): StageAction | null {
  return STAGE_ACTIONS.find((a) => a.key === action) ?? null;
}

/**
 * 组装提示词。action 允许两种形态：
 *  - 阶段 key（如 "script"）：按引擎翻译成 slash 或契约提示词
 *  - 原始 slash（如 "/film-studio:script 补充要求…"，来自「下一步建议」或用户手输）：仅 claude 引擎
 */
export function buildPrompt(
  engine: EngineId,
  action: string,
  opts: { projectDir: string | null; browserMode: boolean },
): string {
  const parts: string[] = [];

  if (engine === 'claude') {
    if (action.startsWith('/')) {
      // 兼容 scan.ts nextStep 给的短命令（/script → /film-studio:script）
      parts.push(action.replace(/^\/(?!film-studio:)/, '/film-studio:'));
    } else {
      parts.push(`/film-studio:${action}`);
    }
  } else {
    const goal = CODEX_GOALS[action.replace(/^\/(film-studio:)?/, '')];
    parts.push(CODEX_CONTRACT, '', `本次任务：${goal ?? action}`);
  }

  if (opts.projectDir) parts.push(`目标项目：projects/${opts.projectDir}`);
  if (opts.browserMode) parts.push(BROWSER_MODE_NOTE);
  return parts.join('\n');
}
