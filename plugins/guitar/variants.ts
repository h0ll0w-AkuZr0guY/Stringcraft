import type { Arrangement } from "../../packages/contracts";
import type { GuitarPerformance } from "./types";
import { assignFingers, terminateStrings } from "./hands";
import { naturalStrumming } from "./strumming";
import { voicings, tuning, type Voicing } from "./voicings";
import { soundEvents, validatePerformance } from "./performance";

function easyShape(shape: Voicing) {
  const open = voicings(shape.root, shape.quality, false).find(
    (v) => Math.max(...v.frets) <= 5,
  );
  if (open) return open;
  // Keep the root and guide tones together, with three independent fingers.
  // A seventh chord can omit its fifth. Suspended shapes retain the fourth.
  {
    const tones = [
      0,
      { minor: 3, m7: 3, major: 4, "7": 4, maj7: 4, sus4: 5 }[shape.quality],
      shape.quality === "maj7"
        ? 11
        : shape.quality === "m7" || shape.quality === "7"
          ? 10
          : 7,
    ];
    const options: Voicing[] = [];
    for (let start = 0; start <= 3; start++)
      for (const a of tones)
        for (const b of tones) {
          if (a === b) continue;
          const frets = Array(6).fill(-1);
          [a, b, tones.find((t) => t !== a && t !== b)!].forEach(
            (t, i) =>
              (frets[start + i] =
                (12 + shape.root + t - (tuning[start + i] % 12)) % 12),
          );
          const f = frets.filter((v) => v > 0);
          if (Math.max(...f) > 5 || Math.max(...f) - Math.min(...f) > 3)
            continue;
          options.push({
            ...shape,
            id: shape.id + "-triad",
            barre: undefined,
            frets,
            fingers: assignFingers(
              frets.map((fret, i) => ({ fret, string: i + 1 })),
            )!,
          });
        }
    if (options.length)
      return options.sort(
        (a, b) => Math.max(...a.frets) - Math.max(...b.frets),
      )[0];
  }
  throw Error("找不到可用的简易指型，保留原谱。");
}

/** A variation never needs source audio, a model call or a second transcription. */
export function deriveSolo(
  base: Arrangement,
  version: "strum" | "technique",
): Arrangement {
  if (
    !base.soloRevision ||
    base.instrumentId !== "guitar" ||
    base.goal !== "fingerstyle" ||
    base.difficulty !== "normal" ||
    base.transpose ||
    !base.score ||
    !base.performance ||
    base.notes.some((n) => n.locked)
  )
    throw Error("需要未锁定的日常指弹底稿");
  const score = structuredClone(base.score),
    capo = base.capo;
  if (version === "strum") {
    const plan = structuredClone(base.performance) as GuitarPerformance;
    const options = {
      goal: "accompaniment",
      difficulty: "easy",
      capo,
      transpose: 0,
      pattern: "strum",
    } as const;
    const chords = score.chords;
    score.chords = [];
    const grips = plan.grips;
    plan.grips = [];
    for (
      let beat = score.pickupBeats ?? 0;
      beat < score.durationBeats - 0.1;
      beat += 2
    ) {
      const endBeat = Math.min(beat + 2, score.durationBeats);
      const span = (g: (typeof grips)[number]) =>
        Math.min(endBeat, g.endBeat) - Math.max(beat, g.beat);
      const g = grips
        .filter((g) => span(g) > 0.1)
        .sort((a, b) => span(b) - span(a))[0];
      if (!g) continue;
      const chord = chords.find((c) => c.id === g.chordId);
      if (!chord) throw Error("缺少和弦来源");
      const id = "practice-" + score.chords.length;
      score.chords.push({ ...chord, id, beat, durationBeats: endBeat - beat });
      plan.grips.push({
        ...g,
        shape: easyShape(g.shape),
        beat,
        endBeat,
        chordId: id,
      });
    }
    plan.difficulty = "easy";
    plan.goal = "accompaniment";
    plan.actions = naturalStrumming(score, options, plan.grips);
    terminateStrings(plan.actions);
    plan.issues = validatePerformance(plan, options);
    if (!plan.actions.length || plan.issues.some((i) => i.severity === "error"))
      throw Error("扫弦未通过指法检查，保留原谱。");
    return {
      ...base,
      id: crypto.randomUUID(),
      score,
      difficulty: "easy",
      goal: plan.goal,
      performance: plan,
      notes: soundEvents(plan, score),
      soloReport: undefined,
    };
  }
  const plan = structuredClone(base.performance) as GuitarPerformance;
  plan.difficulty = "hard";
  const lead = plan.actions
    .filter((n) => n.role === "melody")
    .sort((a, b) => a.beat - b.beat);
  let added = 0;
  for (let i = 1; i < lead.length; i++) {
    const n = lead[i],
      prev = lead[i - 1],
      dist = Math.abs(n.fret - prev.fret);
    if (
      prev.kind !== "pluck" ||
      n.kind !== "pluck" ||
      prev.string !== n.string ||
      !dist ||
      dist > 3 ||
      n.beat - prev.beat > 0.76 ||
      Math.abs(prev.beat + prev.durationBeats - n.beat) > 0.002 ||
      lead[i + 1]?.from === n.id
    )
      continue;
    if (prev.fret && n.fret && prev.finger !== n.finger) continue;
    n.kind = prev.fret && n.fret ? "slide" : n.fret ? "hammer" : "pull";
    n.from = prev.id;
    added++;
  }
  if (!added) throw Error("没有适合连奏的同弦音组，保留日常版。");
  plan.issues = validatePerformance(plan, {
    goal: "fingerstyle",
    difficulty: "hard",
    capo,
    transpose: 0,
    pattern: "auto",
  });
  if (plan.issues.some((i) => i.severity === "error"))
    throw Error("连奏未通过指法检查，保留原谱。");
  return {
    ...base,
    id: crypto.randomUUID(),
    score,
    difficulty: "hard",
    notes: soundEvents(plan, score),
    performance: plan,
    soloReport: undefined,
  };
}
