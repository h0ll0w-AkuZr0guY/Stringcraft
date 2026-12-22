import {
  soundingEvents,
  validateProject,
  type Arrangement,
  type ArrangementDraft,
  type ArrangeOptions,
  type HarmonyAnalysis,
  type MusicProject,
  type NoteEvent,
} from "../contracts";
import {
  catalog,
  ensureBundledPlugin,
  install,
  installed,
  invoke,
  load,
} from "../plugin-host";
import { makeMenu, soloControls } from "./solo-advisor";
import type { AISettings } from "./advisor";
import { arrangementRevision } from "./arrangement-revision";
import { projectHarmony } from "./harmony";
import { filteredNotes } from "./note-edits";
import { projectScore } from "./score";
import { arrangementTracks } from "./tracks";

export type GenerationPhase =
  | "检查输入与插件"
  | "分析人声轨"
  | "提取旋律"
  | "分析和弦"
  | "整理音乐与乐句"
  | "寻找可用指型"
  | "等待可选 AI 建议"
  | "生成谱面"
  | "校验并保存谱面";
export type Recovery = "plugins" | "structure" | "upgrade" | "retry" | "melody";
export interface PluginProblem {
  id: string;
  name: string;
  reason: "missing" | "disabled" | "update";
}
export class GenerationError extends Error {
  constructor(
    message: string,
    public recovery: Recovery = "retry",
    public problems: PluginProblem[] = [],
  ) {
    super(message);
  }
}
export async function generationPlugins(): Promise<PluginProblem[]> {
  const list = await catalog();
  const result: PluginProblem[] = [];
  for (const id of [
    "melody-tracker",
    "harmony-analysis",
    "guitar-standard",
    "guitar-samples",
    "standard-exporters",
    "arrangement-planner",
  ]) {
    const expected = list.find((m) => m.id === id);
    if (!expected)
      throw new Error("本地包缺少必要的插件目录，请重新解压完整包。");
    await ensureBundledPlugin(expected);
    const actual = await installed(id);
    const reason = !actual?.code
      ? "missing"
      : !actual.enabled
        ? "disabled"
        : !actual.pinned && actual.manifest.sha256 !== expected.sha256
          ? "update"
          : null;
    if (reason) result.push({ id, name: expected.name, reason });
  }
  return result;
}
/** Only called by the user's explicit repair action; disabled plugins stay disabled otherwise. */
export async function repairGenerationPlugins(problems: PluginProblem[]) {
  const list = await catalog();
  for (const p of problems) await install(list.find((m) => m.id === p.id)!);
}
export async function runGeneration(
  project: MusicProject,
  options: ArrangeOptions & {
    autoCapo: boolean;
    useAI: boolean;
    polish?: boolean;
  },
  ai: AISettings,
  signal: AbortSignal,
  phase: (phase: GenerationPhase) => void,
) {
  const mark = (value: GenerationPhase) => {
    signal.throwIfAborted();
    phase(value);
  };
  mark("检查输入与插件");
  const problems = await generationPlugins();
  signal.throwIfAborted();
  if (problems.length)
    throw new GenerationError(
      "生成所需插件需要处理，请使用下方按钮修复后重试。",
      "plugins",
      problems,
    );
  if (!project.notes.length && !project.tracks?.some((t) => t.notes.length))
    throw new GenerationError("请先导入或识别音乐，再生成编配。");
  if (project.schemaVersion === 1 && options.goal !== "melody")
    throw new GenerationError(
      "旧项目需要创建 v2 副本后使用和弦伴奏或指弹，原项目会保留。",
      "upgrade",
    );
  const routed = arrangementTracks(
    project,
    options.goal ?? "accompaniment",
    options.profile === "phrasing",
  );
  const musicalInput = project.tracks?.length
    ? routed.notes
    : project.noteEditor
      ? filteredNotes(project)
      : (project.refinement?.notes ?? project.notes);
  mark("提取旋律");
  const written = project.score
    ? soundingEvents(project.score).filter((n) => n.role === "melody")
    : [];
  const melodyCandidates =
    project.sourceKind === "audio"
      ? await invoke<NoteEvent[]>(
          "melody-tracker",
          "extractMelody",
          [project.tracks?.length ? routed.leadInput : musicalInput],
          signal,
        )
      : undefined;
  const melody = project.tracks?.length
    ? (melodyCandidates ??
      (await invoke<NoteEvent[]>(
        "melody-tracker",
        "extractMelody",
        [musicalInput],
        signal,
      )))
    : written.length
      ? written
      : project.melody.length
        ? project.melody
        : (melodyCandidates ??
          (await invoke<NoteEvent[]>(
            "melody-tracker",
            "extractMelody",
            [musicalInput],
            signal,
          )));
  const base = projectScore({ ...project, melody });
  mark("分析和弦");
  const harmonyAnalysis =
    (routed.harmony?.method.startsWith("note-seconds")
      ? undefined
      : routed.harmony) ??
    (project.sourceKind === "audio"
      ? await invoke<HarmonyAnalysis>(
          "harmony-analysis",
          "analyzeTimeline",
          [musicalInput, project.duration],
          signal,
        )
      : undefined);
  const sourceScore = harmonyAnalysis
    ? projectHarmony(harmonyAnalysis, base)
    : base;
  let draft: ArrangementDraft | undefined;
  if (project.schemaVersion === 2 && options.goal !== "melody") {
    mark("整理音乐与乐句");
    draft = await invoke<ArrangementDraft>(
      "arrangement-planner",
      "planArrangement",
      [
        {
          score: sourceScore,
          sourceKind: project.sourceKind,
          melodyEvidence: routed.melodyEvidence,
          bassEvidence:
            options.profile === "phrasing" ? routed.bassEvidence : undefined,
          melodyCandidates,
          inputFingerprint: arrangementRevision({
            ...project,
            score: sourceScore,
          }),
        },
        {
          goal: options.goal ?? "accompaniment",
          difficulty: options.difficulty,
          pattern: options.pattern ?? "auto",
          profile: options.profile,
        },
      ],
      signal,
    );
  }
  const score = draft?.score ?? sourceScore;
  if (options.goal === "accompaniment" && !score.chords.length)
    throw new GenerationError(
      "没有找到可用和弦。请补充和弦，或选择单线旋律练习；已有谱面已保留。",
      "melody",
    );
  mark("寻找可用指型");
  const candidates = (
    await invoke<{ capo: number; score: number }[]>(
      "guitar-standard",
      "recommendCapos",
      [melody, { ...options, score, phrases: draft?.phrases }],
      signal,
    )
  ).slice(0, 5);
  if (!candidates.length)
    throw new GenerationError(
      "当前设置没有可用指型。请检查和弦、难度、移调或锁定音符；已有谱面已保留。",
      "structure",
    );
  let capo = options.autoCapo ? candidates[0].capo : options.capo;
  let advice = "";
  if (options.useAI && options.autoCapo && !options.polish) {
    mark("等待可选 AI 建议");
    try {
      if (!(await installed("bailian-advisor")))
        await install(
          (await catalog()).find((m) => m.id === "bailian-advisor")!,
        );
      signal.throwIfAborted();
      const plugin = await load("bailian-advisor");
      const answer = await plugin.advise!(
        ai,
        candidates,
        { notes: melody.length, difficulty: options.difficulty },
        signal,
      );
      signal.throwIfAborted();
      if (!candidates.some((c) => c.capo === answer.capo))
        throw new Error("候选校验失败");
      capo = answer.capo;
      advice = `AI 已选择 Capo ${capo}，请试听核对。`;
    } catch {
      signal.throwIfAborted();
      advice = "AI 建议暂不可用，已使用本地指型候选。";
    }
  }
  mark("生成谱面");
  const arrangement = await invoke<Arrangement>(
    "guitar-standard",
    "arrange",
    [
      melody,
      {
        ...options,
        capo,
        score,
        phrases: draft?.phrases,
        previous: project.arrangement?.notes,
      },
    ],
    signal,
  );
  arrangement.sourceTrackIds = routed.ids;
  arrangement.profile = options.profile;
  if (options.goal === "melody") {
    arrangement.goal = "melody";
    arrangement.score ??= sourceScore;
  }
  if (!arrangement.notes.length)
    throw new GenerationError(
      "这次没有生成可弹奏音符。请检查和弦、节奏与锁定设置；已有谱面已保留。",
      "structure",
    );
  mark("校验并保存谱面");
  const pluginVersions = { ...project.pluginVersions };
  for (const id of [
    "guitar-standard",
    "guitar-samples",
    "melody-tracker",
    "harmony-analysis",
    "standard-exporters",
    "arrangement-planner",
  ])
    pluginVersions[id] = (await installed(id))!.manifest.version;
  signal.throwIfAborted();
  const next = {
    ...project,
    harmonyAnalysis,
    score: sourceScore,
    arrangementDraft: draft,
    melody,
    arrangement,
    pluginVersions,
  };
  validateProject(next);
  if (options.polish) {
    const vocal = project.tracks?.find((t) => t.role === "vocal");
    const line = vocal?.soloLine;
    const backing = project.tracks?.find((t) => t.role === "instrumental");
    if (
      !line?.line.length ||
      !backing ||
      line.bpm !== project.bpm ||
      line.pickup !== (project.score?.pickupBeats ?? 0) ||
      options.goal !== "fingerstyle" ||
      options.difficulty !== "normal" ||
      options.transpose !== 0 ||
      project.arrangement?.notes.some((n) => n.locked)
    )
      throw new GenerationError(
        "需要已对齐的人声分轨和未移调的日常指弹。原谱已保留。",
      );
    const picked = backing.pickedOpening;
    const menu = makeMenu(
      next,
      line,
      !!picked &&
        capo === 0 &&
        Math.abs(picked.bpm - project.bpm) < 1 &&
        picked.bars * 4 <= line.line[0].step / line.div + 1,
    );
    mark("等待可选 AI 建议");
    try {
      const advisor = (await catalog()).find((m) => m.id === "bailian-advisor");
      if (!advisor) throw Error();
      await ensureBundledPlugin(advisor);
      const plugin = await load(advisor.id);
      signal.throwIfAborted();
      const choice = await plugin.adviseSolo!(ai, menu, signal);
      const config = soloControls(next, menu, choice);
      mark("生成谱面");
      const polished = await invoke<Arrangement>(
        "guitar-standard",
        "finishSolo",
        [next, line, config],
        signal,
      );
      polished.soloRevision = arrangementRevision(next);
      const updated = {
        ...next,
        arrangement: polished,
        arrangementDraft: undefined,
      };
      mark("校验并保存谱面");
      validateProject(updated);
      const k = menu.keyPlans[choice.key];
      const names = [
        "C",
        "D♭",
        "D",
        "E♭",
        "E",
        "F",
        "F♯",
        "G",
        "A♭",
        "A",
        "B♭",
        "B",
      ];
      const ending = {
        keep: "保留收尾",
        trim: "略去弱尾音",
        tonic: "回到主和弦",
      }[menu.endings[choice.ending].mode];
      advice =
        "AI 润色完成 · " +
        names[k.tonic] +
        (k.shift ? " → " + names[k.finalTonic] : "") +
        " · " +
        config.fills!.length +
        " 段器乐 · " +
        ending +
        "。";
      return { project: updated, capo, advice };
    } catch {
      signal.throwIfAborted();
      advice = "AI 润色未通过请求或演奏校验，已使用本地底稿。";
    }
  }
  return { project: next, capo, advice };
}
