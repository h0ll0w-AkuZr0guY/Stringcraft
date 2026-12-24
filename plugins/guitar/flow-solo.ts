import { tuning } from "./voicings";
import { assignNewActions, assignRightHand, rightFinger } from "./hands";
import { validatePerformance } from "./validation";
import type { GuitarAction, GuitarGrip, GuitarPerformance } from "./types";

export type PitchedCell = {
  step: number;
  end: number;
  midi: number;
  power: number;
  instrumental?: boolean;
  dampedSeconds?: number;
  reattack?: boolean;
};
export interface PhraseLine {
  offset: number;
  div: number;
  line: PitchedCell[];
}
const eps = 1e-5;
const at = (a: GuitarAction) => a.beat + a.durationBeats;
const active = (a: GuitarAction, b: number) =>
  a.beat <= b + eps && at(a) > b + eps;
const pos = (a: GuitarAction) => tuning[a.string - 1] + a.fret;
const byBeat = (a: GuitarAction, b: GuitarAction) => a.beat - b.beat;
const mod = (n: number) => ((n % 12) + 12) % 12;

/** Thin recitative only when two full bars revolve around a single repeated
 * pitch. Keep the accented syllables and all changes, including high notes. */
export function phraseRepeats(line: PitchedCell[], div: number) {
  const result: PitchedCell[] = [];
  for (const item of line) {
    const prev = result.at(-1);
    if (
      !item.instrumental &&
      prev &&
      item.midi === prev.midi &&
      item.step - prev.step < div * 1.5
    ) {
      const around = line.filter(
        (n) => !n.instrumental && Math.abs(item.step - n.step) < 4 * div,
      );
      const repeats = around.filter((n) => n.midi === item.midi).length;
      if (
        repeats >= 8 &&
        repeats >= 0.64 * around.length &&
        item.step % (2 * div) !== 0
      ) {
        prev.end = Math.max(prev.end, item.end);
        continue;
      }
    }
    result.push({ ...item });
  }
  return result;
}

function planLead(
  cells: PitchedCell[],
  capo: number,
  offset: number,
  div: number,
  bpm: number,
) {
  const lead: GuitarAction[] = [];
  for (const [j, c] of cells.entries()) {
    const beat = offset + c.step / div,
      prev = lead.at(-1);
    const gap = prev ? beat - prev.beat : Infinity;
    const candidates = tuning
      .map((open, i) => ({ s: i + 1, f: c.midi - capo - open }))
      .filter((x) => x.f >= 0 && x.f <= 9);
    const cost = (x: (typeof candidates)[number]) =>
      x.f * 0.36 +
      Math.max(0, x.f - 4) * 1.2 +
      (prev && gap <= 1.25
        ? Math.abs(x.s - prev.string) * 0.38 +
          (prev.fret && x.f ? 0.32 * Math.abs(x.f - prev.fret) : 0) -
          (prev.string === x.s && Math.abs(prev.fret - x.f) <= 3 ? 0.8 : 0)
        : 0);
    const place = candidates.sort((a, b) => cost(a) - cost(b))[0];
    if (!place) throw new Error("旋律超出指板范围");
    const next = cells[j + 1];
    const delta = next ? (next.step - c.step) / div : Infinity;
    const length = (c.end - c.step) / div;
    const connected = delta - length <= 0.56 && delta <= 2.25;
    const durationBeats = c.dampedSeconds
      ? Math.min(delta, (c.dampedSeconds * bpm) / 60)
      : connected
        ? delta
        : Math.min(delta, Math.max(0.78, length + 0.37));
    const strong = c.step % div === 0;
    const hammer =
      !!prev &&
      prev.string === place.s &&
      prev.fret !== place.f &&
      Math.abs(prev.fret - place.f) <= 3 &&
      (gap * 60) / bpm <= 0.35 &&
      Math.abs(at(prev) - beat) < eps &&
      prev.kind === "pluck" &&
      (!strong || place.f === 0);
    if (
      prev &&
      !cells[j - 1].dampedSeconds &&
      prev.string !== place.s &&
      Math.abs(at(prev) - beat) < eps &&
      [3, 4, 5, 7, 8, 9, 12].includes(Math.abs(pos(prev) + capo - c.midi)) &&
      (!prev.fret || !place.f || Math.abs(prev.fret - place.f) <= 3)
    )
      prev.durationBeats += Math.min(0.38, delta * 0.65);
    const repeat = prev && pos(prev) + capo === c.midi;
    lead.push({
      id: "line-" + c.step,
      beat,
      durationBeats,
      string: place.s,
      fret: place.f,
      finger: 0,
      kind: hammer ? (place.f > prev.fret ? "hammer" : "pull") : "pluck",
      from: hammer ? prev.id : undefined,
      role: "melody",
      rightFinger: rightFinger(place.s),
      sourceIds: [],
      velocity: Math.min(
        0.84,
        0.53 +
          0.15 * c.power +
          (strong ? 0.067 : 0) -
          (repeat && !strong ? 0.108 : 0) -
          (place.s === 1 ? 0.034 : 0),
      ),
      articulation: {
        releaseSeconds: c.dampedSeconds ? 0.045 : 0.2,
        balanceSample: true,
      },
    });
  }
  for (const [j, a] of lead.entries()) {
    const next = lead.slice(j + 1, j + 4).find((b) => b.string === a.string);
    if (next) a.durationBeats = Math.min(a.durationBeats, next.beat - a.beat);
  }
  return lead;
}

/** Build the entire upper line first. A support voice may shorten itself, never a melody. */
export function flowSolo(
  data: PhraseLine,
  grips: GuitarGrip[],
  capo: number,
  bpm: number,
  end: number,
  opening: GuitarAction[] = [],
): GuitarPerformance {
  const { offset, div, line } = data;
  if (
    ![2, 4].includes(div) ||
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    !line.length ||
    line.some(
      (c, j) =>
        !Number.isInteger(c.step) ||
        !Number.isInteger(c.midi) ||
        c.end <= c.step ||
        c.step < 0 ||
        !Number.isFinite(c.power) ||
        c.step <= (line[j - 1]?.step ?? -1),
    )
  )
    throw Error("乐句无效");
  const floor = opening.length ? Math.max(...opening.map(at)) : 0;
  const main = planLead(
    phraseRepeats(line, div),
    capo,
    offset,
    div,
    bpm,
  ).filter((a) => a.beat >= floor - eps && a.beat < end);
  const notes = [...opening.map((a) => ({ ...a })), ...main];
  const add = (
    beat: number,
    duration: number,
    string: number,
    fret: number,
    role: "bass" | "harmony",
    volume: number,
    stroke?: string,
  ) => {
    if (fret < 0 || fret > 9 || beat >= end || duration <= 0) return false;
    const nearby = notes.filter(
      (n) => n.beat < beat + duration + eps && at(n) > beat + eps,
    );
    let stop = Math.min(
      end,
      beat + duration,
      ...nearby.filter((n) => n.string === string).map((n) => n.beat),
    );
    if (stop - beat < 0.23) return false;
    const pitch = tuning[string - 1] + fret;
    for (const n of nearby) {
      if (n.beat >= stop - eps) continue;
      // A later moving upper voice can release an inner string early.
      if (
        (n.fret && fret && Math.abs(n.fret - fret) > 4) ||
        (n.role === "melody" &&
          (pos(n) <= pitch || Math.abs(pos(n) - pitch) === 1)) ||
        (role === "harmony" &&
          n.role === "melody" &&
          [1, 11].includes(mod(pos(n) - pitch)))
      )
        stop = Math.min(stop, n.beat);
      if (stop - beat < 0.32) return false;
    }
    if (
      fret &&
      nearby
        .filter((n) => n.fret && n.beat < stop - eps)
        .some(
          (n) =>
            nearby.filter((x) => x.fret && active(x, Math.max(beat, n.beat)))
              .length >= 4,
        )
    )
      return false;
    notes.push({
      id: "bed-" + beat.toFixed(4) + "-" + string,
      beat,
      durationBeats: stop - beat,
      string,
      fret,
      finger: 0,
      kind: stroke ? "strum" : "pluck",
      stroke: stroke ? "down" : undefined,
      strokeId: stroke,
      rightFinger: rightFinger(string),
      role,
      sourceIds: [],
      velocity: volume,
      articulation: { releaseSeconds: 0.15, balanceSample: true },
    });
    return true;
  };
  const stopAt = Math.min(
    end,
    Math.max(
      main.length ? at(main.at(-1)!) : floor,
      grips.at(-1)?.endBeat ?? 0,
    ),
  );
  for (let k = 0; offset + k / 2 < stopAt - 0.12; k++) {
    const beat = offset + k / 2;
    if (beat < floor - eps) continue;
    const idx = grips.findLastIndex((g) => g.beat <= beat + eps);
    if (idx < 0) continue;
    const grip = grips[idx],
      next = grips[idx + 1];
    const span = Math.min(next?.beat ?? stopAt, stopAt) - beat;
    if (beat > grip.endBeat + 0.51 || span < 0.15) continue;
    const shape = grip.shape,
      frets = shape.frets;
    const root = shape.root;
    const first = Math.abs(beat - grip.beat) < eps;
    const bass = first || k % 4 === 0;
    const nearby = main.filter(
      (n) => n.beat < beat + 0.48 && at(n) > beat + eps,
    );
    const rests = !nearby.length;
    const running = nearby.some((n) => Math.abs(n.beat - beat) < 0.22);
    const strings = [6, 5, 4, 3, 2, 1].filter((s) => frets[s - 1] >= 0);
    const base =
      strings.find((s) => mod(tuning[s - 1] + frets[s - 1]) === root) ??
      strings[0];
    if (!next && beat >= (main.at(-1)?.beat ?? 0) && span <= 2.01) {
      const hold = Math.min(end - beat, Math.max(span, 1.65));
      for (const [j, s] of strings.entries()) {
        const lag = (j * 0.022 * bpm) / 60;
        add(
          beat + lag,
          hold - lag,
          s,
          frets[s - 1],
          s === base ? "bass" : "harmony",
          s === base ? 0.53 : 0.58,
          "resolve-" + k,
        );
      }
      break;
    }
    if (bass) {
      const choices = [base, ...strings.filter((s) => s >= 4 && s !== base)];
      if (!first && k % 8 === 4 && span >= 1.95) {
        const fifth = choices.find(
          (s) => mod(tuning[s - 1] + frets[s - 1] - root) === 7,
        );
        if (fifth) choices.unshift(fifth);
      }
      for (const s of new Set(choices)) {
        if (
          add(
            beat,
            Math.min(span, 1.85),
            s,
            frets[s - 1],
            "bass",
            first ? 0.63 : 0.53,
          )
        )
          break;
      }
    }
    // An airy brush on backbeats, otherwise alternate inside strings in the gaps.
    const brush = k % 4 === 2 && span >= 0.48 && !running;
    if (!brush && running && k % 4 !== 2) continue;
    if (bass && !rests && !brush) continue;
    const inside = strings.filter((s) => s < base && s <= 4);
    if (!inside.length) continue;
    if (brush) {
      const id = "brush-" + k;
      const sounding = nearby.map((n) => pos(n));
      const group = inside
        .filter((s) => tuning[s - 1] + frets[s - 1] < Math.min(70, ...sounding))
        .slice(0, 3);
      if (group.length >= 2) {
        let hits = 0;
        for (const s of group) {
          const lag = (hits * 0.013 * bpm) / 60;
          if (
            add(
              beat + lag,
              Math.min(span, 1.28) - lag,
              s,
              frets[s - 1],
              "harmony",
              rests ? 0.57 : 0.5,
              id,
            )
          )
            hits++;
        }
        if (hits) continue;
      }
    }
    const target = rests
      ? k % 4 === 0
        ? 2
        : k % 4 === 1
          ? 3
          : k % 4 === 2
            ? 1
            : 2
      : k % 4 === 1
        ? 4
        : 3;
    for (const s of inside.sort(
      (a, b) => Math.abs(a - target) - Math.abs(b - target),
    )) {
      if (
        add(
          beat,
          Math.min(1.28, span),
          s,
          frets[s - 1],
          "harmony",
          rests ? 0.66 : running ? 0.46 : 0.57,
        )
      )
        break;
    }
  }
  for (const a of notes)
    a.durationBeats = Math.min(a.durationBeats, end - a.beat);
  const actions = assignNewActions(notes.sort(byBeat));
  if (
    actions.filter((a) => a.role === "melody").length !==
    main.length + opening.filter((a) => a.role === "melody").length
  )
    throw Error("旋律音未全部落在指板上");
  assignRightHand(actions);
  const plan: GuitarPerformance = {
    instrumentId: "guitar",
    version: 2,
    goal: "fingerstyle",
    difficulty: "normal",
    actions,
    grips,
    capo,
    issues: [],
  };
  plan.issues = validatePerformance(plan, {
    capo,
    difficulty: "normal",
    goal: "fingerstyle",
    transpose: 0,
    pattern: "auto",
  });
  if (plan.issues.length) throw Error(JSON.stringify(plan.issues.slice(0, 4)));
  return plan;
}
