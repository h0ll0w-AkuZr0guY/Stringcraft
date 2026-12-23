import type { MusicProject } from "../contracts";
import type {
  SoloChoice,
  SoloLine,
  SoloMenu,
  SoloOptions,
} from "../contracts/solo";
import { requestJSON, type AISettings } from "./advisor";

// Never serialize the project, track labels, lyrics or raw note events.
export function makeMenu(
  p: MusicProject,
  f: SoloLine,
  hasIntro = false,
): SoloMenu {
  const score = p.arrangement?.score;
  if (!score?.chords.length || !f.line.length)
    throw Error("需要和弦和旋律证据");
  const chords = score.chords,
    last = chords.at(-1)!,
    prev = chords.at(-2) ?? last;
  const plans: SoloMenu["keyPlans"] = [];
  const total = chords.reduce((s, c) => s + c.durationBeats, 0);
  const keys = Array.from({ length: 12 }, (_, i) => i);
  // Prefix sums permit every late chord boundary to be tested without quadratic cost.
  const prefix = keys.map((k) => {
    const a = [0];
    for (const c of chords) {
      const d = (c.root - k + 12) % 12;
      const major = c.quality !== "minor" && c.quality !== "m7";
      const value = major
        ? d === 0
          ? 1
          : [5, 7].includes(d)
            ? 0.88
            : 0
        : [2, 4, 9].includes(d)
          ? 0.82
          : 0;
      a.push(a.at(-1)! + value * c.durationBeats);
    }
    return a;
  });
  for (const tonic of keys) {
    const stable = prefix[tonic].at(-1)!;
    plans.push({
      tonic,
      finalTonic: tonic,
      shift: 0,
      changeBeat: 0,
      fit: stable / total,
    });
    for (const shift of [1, 2, -1, -2]) {
      const other = prefix[(tonic + shift + 12) % 12];
      let best = stable,
        changeBeat = 0;
      for (let i = 0; i < chords.length; i++) {
        const beat = chords[i].beat;
        if (
          beat < score.durationBeats * 0.45 ||
          beat > score.durationBeats - 16
        )
          continue;
        const fit =
          prefix[tonic][i] +
          other.at(-1)! -
          other[i] -
          Math.max(4, total * 0.025);
        if (fit > best) {
          best = fit;
          changeBeat = beat;
        }
      }
      if (best > stable)
        plans.push({
          tonic,
          finalTonic: (tonic + shift + 12) % 12,
          shift,
          changeBeat: Math.round(changeBeat),
          fit: best / total,
        });
    }
  }
  const keyPlans = plans
    .sort((a, b) => b.fit - a.fit)
    .slice(0, 4)
    .map((k) => ({ ...k, fit: +k.fit.toFixed(3) }));
  const gaps: SoloMenu["gaps"] = [];
  const seconds = (step: number) => ((f.offset + step / f.div) * 60) / p.bpm;
  let from = 0;
  const inspect = (to: number) => {
    if (to - from < 4 || gaps.length >= 16 || (!from && hasIntro)) return;
    const notes = p.notes.filter(
      (n) =>
        n.start >= from &&
        n.start < to &&
        n.duration > 0.09 &&
        n.score > 0.39 &&
        n.pitch.midi >= 56 &&
        n.pitch.midi <= 79,
    );
    if (notes.length < 5) return;
    const pitches = notes
      .map((n) => Number(n.pitch.midi))
      .sort((a, b) => a - b);
    const counts = new Map<number, number>();
    for (const pitch of pitches)
      counts.set(pitch, (counts.get(pitch) ?? 0) + 1);
    const [pitch, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
    const start = Math.max(from, Math.min(...notes.map((n) => n.start)) - 0.1);
    const end = Math.min(to, Math.max(...notes.map((n) => n.start)) + 0.16);
    if (end - start < 2) return;
    gaps.push({
      start: Math.floor(start * 100) / 100,
      end: Math.floor(end * 100) / 100,
      attacks: pitches.length,
      median: pitches[pitches.length >> 1],
      repeatedPitch: count >= pitches.length * 0.25 ? pitch : null,
    });
  };
  for (const n of f.line) {
    if (n.power <= 0.15 || n.midi < 50 || n.midi > 73) continue;
    inspect(Math.min(p.duration, seconds(n.step)));
    from = Math.max(from, seconds(n.end));
  }
  inspect(p.duration);
  const info = { root: Number(last.root), preceding: Number(prev.root) };
  const endings: SoloMenu["endings"] = [{ mode: "keep", ...info }];
  const finalKeys = keyPlans.map((k) => (k.tonic + k.shift + 12) % 12);
  if (
    last.verification === "candidate" &&
    chords.length > 2 &&
    last.origin === "estimated" &&
    !finalKeys.slice(0, 1).includes(last.root)
  )
    endings.push({ mode: "trim", ...info });
  if (
    last.beat + 4.25 <= score.durationBeats &&
    last.origin === "estimated" &&
    finalKeys.some(
      (k) =>
        last.root === (k + 7) % 12 &&
        chords.some((c) => c.root === k && c.quality === "major"),
    )
  )
    endings.push({ mode: "tonic", ...info });
  return { bpm: Number(p.bpm), keyPlans, gaps, endings };
}
export const soloPrompt = `You arrange a playable fingerstyle guitar solo. Choose only zero-based indices from this JSON menu. No song identification. Respond only as JSON {"key":0,"fills":[{"gap":0,"style":"sparse"}],"ending":0}. Pitch classes C=0. Prefer the highest duration-weighted fit (already penalized for key changes); shift applies after changeBeat. Return exactly one entry per gap, in order, starting at gap 0. All these gaps already have measured pitched attacks. For gaps longer than 8 seconds with at least 15 attacks always include a sounding fill. Use sparse for repetitive backing or slower pulse, flow for active passages, lower for busy treble passages at fast tempo (if median>=66 and bpm>=98, choose lower to fold high pitches down an octave). Use rest only for weak short gaps. Never repeat a gap. Ending: choose tonic for an unresolved dominant when offered, prefer trim when offered if preceding equals finalTonic and root differs (unreliable trailing echo), keep for resolved tonic. No other keys, notes or explanations.`;
export function validateChoice(m: SoloMenu, c: SoloChoice) {
  const index = (i: number, a: unknown[]) =>
    Number.isInteger(i) && i >= 0 && i < a.length;
  const used = new Set<number>();
  if (
    !c ||
    Object.keys(c).sort().join() !== "ending,fills,key" ||
    !index(c.key, m.keyPlans) ||
    !index(c.ending, m.endings) ||
    !Array.isArray(c.fills) ||
    c.fills.length !== m.gaps.length
  )
    throw Error("无效的润色方案");
  for (const x of c.fills) {
    if (
      !x ||
      Object.keys(x).sort().join() !== "gap,style" ||
      !index(x.gap, m.gaps) ||
      used.has(x.gap) ||
      !["rest", "sparse", "flow", "lower"].includes(x.style)
    )
      throw Error("无效的器乐段");
    used.add(x.gap);
  }
  const k = m.keyPlans[c.key],
    ending = m.endings[c.ending],
    root = (k.tonic + k.shift + 12) % 12;
  if (
    (ending.mode === "tonic" && ending.root !== (root + 7) % 12) ||
    (ending.mode === "trim" && ending.root === root)
  )
    throw Error("收尾和调性不匹配");
  return c;
}
export async function askSolo(
  ai: AISettings,
  menu: SoloMenu,
  signal?: AbortSignal,
) {
  return validateChoice(menu, await requestJSON(ai, soloPrompt, menu, signal));
}
export function soloControls(
  p: MusicProject,
  m: SoloMenu,
  c: SoloChoice,
): SoloOptions {
  validateChoice(m, c);
  const k = m.keyPlans[c.key],
    mode = m.endings[c.ending].mode;
  const active = c.fills.flatMap((x) => {
    if (x.style === "rest") return [];
    // Busy accompaniment with a persistent ostinato needs space for the thumb.
    const gap = m.gaps[x.gap];
    const style =
      m.bpm < 98 && gap.repeatedPitch !== null ? ("sparse" as const) : x.style;
    return [{ gap: x.gap, style }];
  });
  const result: SoloOptions = {
    tonic: k.tonic,
    shift: k.shift,
    modulationBeat: k.changeBeat,
    dropLastGrip: mode === "trim",
    fills: active.map((x) => [m.gaps[x.gap].start, m.gaps[x.gap].end]),
    styles: active.map((x) => ({
      mode: x.style,
      repeat: m.gaps[x.gap].repeatedPitch ?? undefined,
    })),
  };
  if (mode === "tonic") {
    const a = p.arrangement!;
    const grips = (
      a.performance as {
        grips?: { name: string; shape: { root: number; quality: string } }[];
      }
    )?.grips;
    const target = grips?.find(
      (g) =>
        (g.shape.root + a.capo) % 12 === (k.tonic + k.shift + 12) % 12 &&
        g.shape.quality === "major",
    );
    if (!target) throw Error("缺少可用主和弦");
    result.cadence = target.name;
  }
  return result;
}
export async function reviewSolo(
  ai: AISettings,
  menu: SoloMenu,
  previous: SoloChoice,
  metrics: import("../contracts/solo").SoloMetrics,
  signal: AbortSignal,
  clip?: string,
  alternatives?: Record<string, import("../contracts/solo").SoloMetrics>,
) {
  const instructions =
    'Review a solo guitar arrangement. Output only JSON {"phrasing":"hold"} with exactly one key. Choose hold to sustain notes across short gaps when repeated, breaks or unsupported are high. Choose articulate to protect strong passing pitches if melody coverage is low. The local renderer has measured each alternative against the same source. Prefer the highest score that preserves coverage and does not increase jumps or unsupported repeats. Choose retain if neither improves the metrics. Coverage is percent of local lead onsets matched, repeated counts rapid repeats, unsupported counts unmatched repeats, jumps counts wide leaps, breaks counts broken short phrases.' +
    (clip
      ? " Listen to this excerpt rendered from the generated score. Prioritize phrasing. Do not identify it."
      : "");
  const result = await requestJSON(
    clip ? { ...ai, model: "qwen3.8-omni-flash" } : ai,
    instructions,
    { menu, previous, metrics, alternatives },
    signal,
    clip,
  );
  if (
    !result ||
    Object.keys(result).length !== 1 ||
    !["hold", "articulate", "retain"].includes(result.phrasing)
  )
    throw Error("无效的乐句建议");
  return { choice: validateChoice(menu, previous), phrasing: result.phrasing };
}
