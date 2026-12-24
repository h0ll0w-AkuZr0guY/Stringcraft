import type { MusicProject, NoteEvent } from "../../packages/contracts";
import type { SoloLine, SoloOptions } from "../../packages/contracts/solo";
import type { GuitarPerformance } from "./types";
import { pickedOpening } from "./picked-opening";
import { soundEvents } from "./performance";
import { flowSolo, type PitchedCell } from "./flow-solo";

export function finishSolo(
  p: MusicProject,
  source: SoloLine,
  config: SoloOptions,
  intro?: GuitarPerformance,
) {
  const a = structuredClone(p.arrangement);
  const old = a?.performance as GuitarPerformance | undefined,
    score = a?.score;
  if (
    !a ||
    !old?.grips?.length ||
    !score ||
    a.goal !== "fingerstyle" ||
    a.instrumentId !== "guitar" ||
    a.difficulty !== "normal" ||
    a.transpose !== 0 ||
    score.tempo.length !== 1 ||
    score.tempo[0].bpm !== p.bpm ||
    score.meter.length !== 1 ||
    score.meter[0].numerator !== 4 ||
    score.meter[0].denominator !== 4 ||
    score.beatOffsetSeconds
  )
    throw Error("需要固定速度、4/4 拍、未移调的日常吉他指弹分析项目");
  if (
    a.notes.some((n) => n.locked) ||
    p.notes.some((n) => n.locked) ||
    p.tracks?.some((t) => t.notes.some((n) => n.locked))
  )
    throw Error("请保留锁定的原谱");
  const f = structuredClone(source),
    { offset, div } = f,
    unit = 60 / p.bpm;
  if (
    !Number.isFinite(offset) ||
    ![2, 4].includes(div) ||
    !Array.isArray(f.line)
  )
    throw Error("无效的乐句网格");
  const beat = (n: { step: number }) => offset + n.step / div;
  const snap = (b: number) => offset + Math.round((b - offset) * 2) / 2;
  const grips = old.grips
    .map((g) => ({
      ...g,
      beat: Math.max(0, snap(g.beat)),
      endBeat: Math.min(score.durationBeats, snap(g.endBeat)),
    }))
    .filter((g) => g.endBeat > g.beat + 0.001);
  if (config.dropLastGrip) grips.pop();
  let finalSource: string | undefined;
  if (config.cadence) {
    const last = grips.at(-1)!,
      source = grips.find((g) => g.name === config.cadence);
    if (!source || !last || last.beat + 4 > score.durationBeats)
      throw Error("收尾和弦或时长不可用");
    finalSource = source.chordId;
    last.endBeat = last.beat + 2;
    grips.push({
      ...source,
      beat: last.endBeat,
      endBeat: last.beat + 4,
      chordId: "tonic-return",
    });
  }
  const picked = p.tracks?.find(
    (t) => t.role === "instrumental",
  )?.pickedOpening;
  if (
    !intro &&
    picked &&
    a.capo === 0 &&
    Math.abs(picked.bpm - p.bpm) < 1 &&
    picked.bars * 4 <=
      (f.line.find((n) => !n.instrumental)?.step ?? Infinity) / div + 1
  ) {
    try {
      intro = pickedOpening(picked, "Intro").arrangement
        ?.performance as GuitarPerformance;
    } catch {
      /* Use ordinary fills on an unplayable opening. */
    }
  }
  const opening = (intro?.actions ?? []).map((n) => ({
    ...n,
    beat: n.beat + offset,
  }));
  const scale = (b: number) =>
    [0, 2, 4, 5, 7, 9, 11].map(
      (m) =>
        (m +
          (config.tonic ?? 7 + a.capo) +
          (b > (config.modulationBeat ?? Infinity) ? (config.shift ?? 0) : 0) +
          12) %
        12,
    );
  for (const [from, to] of config.fills ?? []) {
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from < 0 ||
      to <= from ||
      to > p.duration
    )
      throw Error("器乐区间超出曲长");
  }
  const range = (n: { midi: number }) => n.midi >= 50 && n.midi <= 73;
  const voice = f.line.filter((n) => n.power > 0.15 && range(n));
  const cells: PitchedCell[] = [];
  for (const [k, n] of voice.entries()) {
    const prev = cells.at(-1),
      next = voice[k + 1];
    if (
      (!next || next.step - n.step > div * 2) &&
      (!prev || n.step - prev.step > div * 2) &&
      n.end === n.step + 1
    )
      continue;
    const key = scale(beat(n));
    const near = prev && n.step - prev.end <= 1;
    const short = n.end - n.step === 1;
    if (
      n.midi < 52 &&
      short &&
      prev &&
      next &&
      prev.midi > 57 &&
      next.midi > 53 &&
      n.power < 0.64
    )
      continue;
    if (
      !key.includes(n.midi % 12) &&
      short &&
      !n.instrumental &&
      !(config.phrasing === "articulate" && n.power > 0.45)
    ) {
      if (next && next.step === n.end && Math.abs(n.midi - next.midi) === 1)
        n.midi = next.midi;
      else if (near && Math.abs(n.midi - prev.midi) === 1) n.midi = prev.midi;
      else n.midi += [-1, 1].find((d) => key.includes((n.midi + d) % 12)) ?? 0;
    }
    if (
      near &&
      Math.abs(prev.midi - n.midi) >= 10 &&
      short &&
      next &&
      Math.abs(next.midi - prev.midi) <= 4
    )
      n.midi += Math.sign(prev.midi - n.midi) * 12;
    if (
      near &&
      !n.reattack &&
      !prev.dampedSeconds &&
      !n.dampedSeconds &&
      prev.midi === n.midi &&
      n.step - prev.step < 2 &&
      !(n.instrumental && n.power > 0.68)
    ) {
      prev.end = n.end;
      continue;
    }
    cells.push(n);
  }
  const track = p.tracks?.find((t) => t.role === "vocal")?.notes ?? [];
  // A simultaneous competing high and low voice can generate a spurious jump.
  // Select a measured connector if the same rhythmic position supports it.
  for (let j = 1; j < cells.length - 1; j++) {
    if (cells[j].instrumental) continue;
    const n = cells[j],
      prev = cells[j - 1],
      next = cells[j + 1];
    if (
      Math.abs(prev.midi - n.midi) < 8 ||
      n.step - prev.step > div ||
      n.end - n.step > div * 0.75
    )
      continue;
    const cost = (m: number) =>
      Math.abs(prev.midi - m) + Math.abs(m - next.midi);
    const candidates = track.filter(
      (c) =>
        Math.abs(c.start - beat(n) * unit) < 0.16 &&
        c.score > 0.5 &&
        c.pitch.midi >= 50 &&
        c.pitch.midi <= 73 &&
        Math.abs(c.pitch.midi - prev.midi) <= 7 &&
        Math.abs(c.pitch.midi - next.midi) <= 6 &&
        cost(c.pitch.midi) <= cost(n.midi),
    );
    if (candidates.length)
      n.midi = candidates.sort((a, b) => b.score - a.score)[0].pitch.midi;
  }
  const existing = cells.slice();
  // Exposed instrumental fills from polyphonic notes in the same recording.
  const solos = config.fills ?? [];
  const excluded = new Set(f.excludedIds);
  for (const [index, [start, stop]] of solos.entries()) {
    const style = config.styles?.[index];
    const dense = style ? style.mode !== "sparse" : config.dense;
    const threshold = style
      ? dense
        ? 0.39
        : 0.53
      : (config.minActivation ?? 0.53);
    const lower = style
      ? style.mode === "lower"
        ? 66
        : undefined
      : config.lowerFrom;
    let last = -10,
      lastMidi = 0;
    for (
      let j = Math.round((start / unit - offset) * div);
      j < (stop / unit - offset) * div;
      j++
    ) {
      const b = offset + j / div,
        t = b * unit;
      if (
        existing.some((n) => Math.abs(beat(n) - b) < 0.65) ||
        j - last < div / 2
      )
        continue;
      const ns = p.notes.filter(
        (n) =>
          !excluded.has(n.id) &&
          Math.abs(n.start - t) < 0.095 &&
          n.duration > 0.09 &&
          n.pitch.midi >= 56 &&
          n.pitch.midi <= 79 &&
          n.score > threshold,
      );
      if (!ns.length) continue;
      const value = (n: NoteEvent) =>
        n.score +
        Math.min(n.duration, 0.5) * 0.12 +
        (scale(b).includes(n.pitch.midi % 12) ? 0.13 : 0) +
        (n.pitch.midi > 65 ? 0.05 : 0);
      let midi = ns.sort((a, b) => value(b) - value(a))[0].pitch.midi;
      if (lower !== undefined && midi >= lower) midi -= 12;
      if (midi > 73) midi -= 12;
      if (j - last <= div && Math.abs(midi - lastMidi) > 8 && midi >= 66)
        midi -= 12;
      if (!dense && lastMidi === midi && j - last < div * 2) continue;
      if (!dense && j % 2 && ns[0].score < 0.64) continue;
      if (j - last < div && midi === (style?.repeat ?? config.spacePitch))
        continue;
      cells.push({
        step: j,
        end: j + div / 2,
        midi,
        power: 0.6,
        instrumental: true,
      });
      last = j;
      lastMidi = midi;
    }
  }
  cells.sort((a, b) => a.step - b.step);
  if (config.phrasing === "hold") {
    for (let i = cells.length - 1; i > 0; i--) {
      const n = cells[i],
        prev = cells[i - 1];
      if (
        n.step - prev.step <= 1.5 * div &&
        n.step - prev.end <= div &&
        Math.abs(n.midi - prev.midi) <= 7
      ) {
        prev.end = n.step;
      }
    }
  }
  f.line = cells;
  if (!cells.length) throw Error("没有可用的旋律，原项目未修改");
  const plan = flowSolo(f, grips, a.capo, p.bpm, p.duration / unit, opening);
  a.performance = plan;
  score.pickupBeats = offset % 4 || undefined;
  score.events = plan.actions
    .filter((n) => n.role === "melody")
    .map((n) => ({
      id: n.id,
      voice: "melody",
      beat: n.beat,
      durationBeats: n.durationBeats,
      midi: [64, 59, 55, 50, 45, 40][n.string - 1] + n.fret + a.capo,
      velocity: n.velocity,
      origin: "generated",
      role: "melody",
      roleOrigin: "inferred",
      sourceIds: n.sourceIds,
    }));
  score.chords = grips.map((g) => {
    const chord =
      score.chords.find((c) => c.id === g.chordId) ??
      score.chords.find((c) => c.id === finalSource);
    if (!chord) throw Error("和弦来源缺失");
    return {
      ...chord,
      id: g.chordId,
      beat: g.beat,
      durationBeats: g.endBeat - g.beat,
    };
  });
  a.notes = soundEvents(plan, score);

  a.id = crypto.randomUUID();
  return a;
}
