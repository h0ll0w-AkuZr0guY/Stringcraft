import {
  type MusicProject,
  type NoteEvent,
  validateProject,
} from "../../packages/contracts";
import { projectScore } from "../../packages/music/score";
import { assignNewActions, rightFinger, validFingerState } from "./hands";
import { tuning } from "./voicings";
import { soundEvents } from "./performance";
import { validatePerformance } from "./validation";
import type { GuitarAction, GuitarPerformance, GuitarOptions } from "./types";

import type { Opening } from "../../packages/contracts/solo";
export type { Opening };
type State = { cost: number; actions: GuitarAction[] };

/** Render a recovered arpeggio once, without adding a second bass on top. */
export function pickedOpening(input: Opening, title: string): MusicProject {
  const { bpm, start, bars, attacks } = input;
  if (
    !Number.isFinite(start) ||
    start < 0 ||
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    !Number.isInteger(bars) ||
    bars < 2 ||
    bars > 8 ||
    !attacks.length
  )
    throw Error("没有可用的分解乐句");
  const options: GuitarOptions = {
    difficulty: "normal",
    goal: "fingerstyle",
    transpose: 0,
    capo: 0,
    pattern: "arpeggio",
  };
  let paths: State[] = [{ cost: 0, actions: [] }];
  for (const [i, n] of attacks.entries()) {
    const beat = n.step / 4;
    if (
      !Number.isFinite(n.strength) ||
      n.strength < 0 ||
      !Number.isInteger(n.step) ||
      beat < 0 ||
      beat >= 4 * bars ||
      (i && n.step <= attacks[i - 1].step)
    )
      throw Error("起音位置无效");
    const next: State[] = [];
    for (const state of paths) {
      const prev = state.actions.at(-1);
      for (const [s, open] of tuning.entries()) {
        const fret = n.midi - open;
        if (!Number.isInteger(fret) || fret < 0 || fret > 9) continue;
        const string = s + 1;
        const hammer =
          !!prev &&
          prev.string === string &&
          beat - prev.beat <= 0.3 &&
          fret > prev.fret &&
          fret - prev.fret <= 3;
        const actions = state.actions.map((a) => ({ ...a }));
        // Only the next attack on this string stops its resonance.
        const last = actions.findLast((a) => a.string === string);
        if (last)
          last.durationBeats = Math.min(last.durationBeats, beat - last.beat);
        const velocity = Math.min(
          0.83,
          0.44 +
            Math.min(1.5, n.strength) * 0.13 +
            (n.step % 8 === 0 ? 0.13 : n.step % 4 === 0 ? 0.06 : 0),
        );
        actions.push({
          id: "pick-" + n.step,
          sourceIds: [n.sourceId],
          beat,
          durationBeats: Math.min(bars * 4 - beat, string >= 5 ? 1.95 : 1.22),
          string,
          fret,
          finger: 0,
          rightFinger: rightFinger(string),
          kind: hammer ? "hammer" : "pluck",
          from: hammer ? prev?.id : undefined,
          velocity: velocity * (hammer ? 0.8 : string >= 5 ? 0.91 : 1),
          role: "melody",
        });
        const active = actions
          .filter(
            (a) => a.fret > 0 && a.beat + a.durationBeats > beat + 0.000001,
          )
          .map((a) => a.fret);
        if (active.length > 4 || Math.max(...active) - Math.min(...active) > 4)
          continue;
        const jump = prev?.fret && fret ? Math.abs(prev.fret - fret) : 0;
        if (jump > 4 && prev && beat - prev.beat < 0.5) continue;
        const cost =
          state.cost +
          fret * 0.2 +
          Math.max(0, fret - 3) * 0.7 +
          jump * 0.32 +
          (hammer ? -0.6 : last && beat - last.beat < 1 ? 0.3 : 0);
        next.push({ cost, actions });
      }
    }
    paths = next.sort((a, b) => a.cost - b.cost).slice(0, 16);
    if (!paths.length) throw Error("分解乐句超出当前手型能力");
  }
  for (const path of paths) {
    // Prefer a stable open-position grip across repetitions.
    const fixed = path.actions.map((a) => ({
      ...a,
      finger:
        a.fret === 0 ? 0 : a.fret - (a.fret >= 2 && a.string >= 4 ? 1 : 0),
    }));
    const actions = fixed.every(({ beat }) =>
      validFingerState(
        fixed.filter(
          (a) => a.beat <= beat && a.beat + a.durationBeats > beat + 1e-6,
        ),
      ),
    )
      ? fixed
      : assignNewActions(path.actions);
    if (actions.length !== attacks.length) continue;
    const plan: GuitarPerformance = {
      instrumentId: "guitar",
      version: 2,
      goal: "fingerstyle",
      difficulty: "normal",
      capo: 0,
      actions,
      grips: [],
      issues: [],
    };
    if (validatePerformance(plan, options).length) continue;
    const notes: NoteEvent[] = attacks.map((a, i) => ({
      id: a.sourceId,
      pitch: { midi: a.midi },
      start: (a.step * 15) / bpm,
      duration: (actions[i].durationBeats * 60) / bpm,
      source: "generated",
      score: 1,
      role: "melody",
      velocity: actions[i].velocity,
    }));
    const stamp = new Date().toISOString();
    const p: MusicProject = {
      schemaVersion: 2,
      id: crypto.randomUUID(),
      name: title,
      createdAt: stamp,
      updatedAt: stamp,
      duration: (bars * 240) / bpm,
      sourceKind: "audio",
      bpm,
      beatOffset: 0,
      sourceOffset: start,
      notes,
      melody: notes,
      arrangement: null,
      pluginVersions: {},
    };
    const score = projectScore(p);
    p.score = score;
    p.arrangement = {
      id: crypto.randomUUID(),
      goal: "fingerstyle",
      instrumentId: "guitar",
      difficulty: "normal",
      capo: 0,
      transpose: 0,
      score,
      performance: plan,
      notes: soundEvents(plan, score),
      dropped: [],
      warnings: [
        "分解前奏实验。起音已归入十六分音符网格，延音与指法为编配建议。",
      ],
    };
    validateProject(p);
    return p;
  }
  throw Error("没有通过按弦与延音验证的演奏路径");
}
