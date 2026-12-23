import type { MusicProject, Arrangement } from "../contracts";
import type { SoloChoice, SoloOptions, SoloReport } from "../contracts/solo";
import { validateScore, validateProject } from "../contracts";
import { catalog, ensureBundledPlugin, invoke, load } from "../plugin-host";
import { arrangementRevision } from "./arrangement-revision";
import { makeMenu, soloControls } from "./solo-advisor";
import { soloEvidence, measureSolo, betterSolo } from "./solo-evidence";
import type { AISettings } from "./advisor";
import type { GenerationPhase } from "./generate";

async function renderReview(a: Arrangement, signal: AbortSignal) {
  const { renderWav } = await import("./audio");
  const lead = a.notes.filter((n) => n.role === "melody");
  // The densest six-second passage is the most useful for hearing reattacks.
  const bins = new Map<number, number>();
  for (const n of lead) {
    const k = Math.floor(n.start / 6);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  const start = 6 * ([...bins].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0);
  const notes = a.notes
    .filter((n) => n.start >= start && n.start < start + 6)
    .map((n) => ({ ...n, start: n.start - start }));
  signal.throwIfAborted();
  const { data } = await renderWav(notes, 6, "steel");
  signal.throwIfAborted();
  const bytes = new Uint8Array(data);
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:audio/wav;base64," + btoa(text);
}

export async function polishSolo(
  p: MusicProject,
  evidence: ReturnType<typeof soloEvidence>,
  ai: AISettings,
  signal: AbortSignal,
  mark: (s: GenerationPhase) => void,
) {
  const { line, source } = evidence;
  const picked = p.tracks?.find(
    (t) => t.role === "instrumental",
  )?.pickedOpening;
  const menu = makeMenu(
    p,
    line,
    !!picked &&
      p.arrangement?.capo === 0 &&
      Math.abs(picked.bpm - p.bpm) < 1 &&
      picked.bars * 4 <=
        (line.line.find((n) => !n.instrumental)?.step ?? Infinity) / line.div +
          1,
  );
  const advisor = (await catalog()).find((m) => m.id === "bailian-advisor");

  const cloud = !!ai.key.trim();

  const local: SoloChoice = {
    key: 0,
    ending: 0,
    fills: menu.gaps.map((_, gap) => ({ gap, style: "sparse" })),
  };
  const candidate = async (
    choice: SoloChoice,
    phrasing?: SoloOptions["phrasing"],
  ) => {
    mark("生成谱面");
    const config = { ...soloControls(p, menu, choice), phrasing };
    const a = await invoke<Arrangement>(
      "guitar-standard",
      "finishSolo",
      [p, line, config],
      signal,
    );
    signal.throwIfAborted();
    if (
      !a.notes.length ||
      a.performance?.issues.some((x) => x.severity === "error")
    )
      throw Error("演奏校验失败");
    a.soloRevision = arrangementRevision(p);
    validateScore(a.score!);
    validateProject({ ...p, arrangement: a, arrangementDraft: undefined });
    return { a, choice, metrics: measureSolo(a, line, p.bpm) };
  };
  let best = await candidate(local);
  const report: SoloReport = {
    source,
    rounds: 0,
    selected: 0,
    metrics: [best.metrics],
    audio: false,
  };
  let notice = "";
  if (cloud) {
    try {
      if (!advisor) throw Error("缺少编配助手");
      await ensureBundledPlugin(advisor);
      const plugin = await load(advisor.id);
      mark("首轮 · 选择调性与乐段");
      const choice = await plugin.adviseSolo!(ai, menu, signal);
      const first = await candidate(choice);
      report.rounds = 1;
      report.metrics.push(first.metrics);
      if (
        first.metrics.score >= best.metrics.score &&
        first.metrics.coverage >= best.metrics.coverage &&
        first.metrics.unsupported <= best.metrics.unsupported &&
        first.metrics.jumps <= best.metrics.jumps + 1
      ) {
        best = first;
        report.selected = 1;
      }
      if (ai.rounds !== 1 && plugin.reviewSolo) {
        mark("复核 · 旋律与连奏");
        const audio =
          ai.audioReview &&
          new URL(ai.endpoint).origin === "https://dashscope.aliyuncs.com";
        const clip = audio ? await renderReview(best.a, signal) : undefined;
        const options = {
          hold: await candidate(best.choice, "hold"),
          articulate: await candidate(best.choice, "articulate"),
          retain: best,
        };
        mark("复核 · 旋律与连奏");
        const review = await plugin.reviewSolo(
          ai,
          menu,
          best.choice,
          best.metrics,
          signal,
          clip,
          {
            hold: options.hold.metrics,
            articulate: options.articulate.metrics,
          },
        );
        signal.throwIfAborted();
        report.audio = !!clip;
        const second = options[review.phrasing];
        report.rounds = 2;
        report.metrics.push(second.metrics);
        if (betterSolo(best.metrics, second.metrics)) {
          best = second;
          report.selected = 2;
        }
      }
    } catch {
      signal.throwIfAborted();
      notice = report.rounds
        ? "复核未通过，保留已有结果。"
        : "AI 请求或校验失败，使用本地底稿。";
    }
  }
  best.a.soloReport = report;
  const k = menu.keyPlans[best.choice.key];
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
  const ending = { keep: "保留收尾", trim: "略去弱尾音", tonic: "回到主和弦" }[
    menu.endings[best.choice.ending].mode
  ];
  const advice =
    (report.rounds ? "AI 润色完成 · " + report.rounds + " 轮" : "本地润色") +
    " · " +
    names[k.tonic] +
    (k.shift ? " → " + names[k.finalTonic] : "") +
    " · " +
    ending +
    " · " +
    (report.selected ? "采用第 " + report.selected + " 轮" : "保留本地底稿") +
    "。" +
    notice;
  mark("校验并保存谱面");
  const project = { ...p, arrangement: best.a, arrangementDraft: undefined };
  validateProject(project);
  return { project, capo: best.a.capo, advice };
}
