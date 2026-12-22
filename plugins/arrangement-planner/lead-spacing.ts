import {
  beatToSeconds,
  type MusicalScore,
  type ScoreEvent,
  type Difficulty,
} from "../../packages/contracts";

// Maximum-weight non-conflicting attacks. A strong beat or a long note can
// displace a weak pickup. Never discard a written attack or part of a tie.
export function spaceLead(
  score: MusicalScore,
  notes: ScoreEvent[],
  keep: Set<string>,
  difficulty: Difficulty,
  passing = new Set<string>(),
) {
  const gap = { easy: 0.355, normal: 0.195, hard: 0.145, expert: 0.085 }[
    difficulty
  ];
  const fixed = new Set(passing);
  for (const e of notes) {
    if (e.tieFrom) {
      fixed.add(e.id);
      fixed.add(e.tieFrom);
    }
    if (
      e.origin === "manual" ||
      e.origin === "imported" ||
      e.roleOrigin === "manual" ||
      e.roleOrigin === "imported"
    )
      fixed.add(e.id);
  }
  for (const id of fixed) keep.add(id);
  const attacks = notes.filter((e) => keep.has(e.id) || fixed.has(e.id));
  const times = attacks.map((e) => beatToSeconds(score, e.beat));
  const blocked = new Set<number>();
  for (const [i, e] of attacks.entries())
    if (fixed.has(e.id)) {
      for (let j = i; j >= 0 && times[i] - times[j] < gap; j--) blocked.add(j);
      for (let j = i + 1; j < times.length && times[j] - times[i] < gap; j++)
        blocked.add(j);
    }
  const best = [0],
    prev: number[] = [],
    take: boolean[] = [];
  let left = 0;
  for (const [i, e] of attacks.entries()) {
    while (left < i && times[i] - times[left] >= gap) left++;
    const accent = e.beat - (score.pickupBeats ?? 0);
    const edge =
      i === 0 ||
      i === times.length - 1 ||
      times[i] - times[i - 1] > 0.75 ||
      times[i + 1] - times[i] > 0.75;
    const weight = blocked.has(i)
      ? 0
      : 1 +
        (e.activation ?? 0) +
        Math.min(1, e.durationBeats) * 1.6 +
        (Math.abs(accent - Math.round(accent)) < 0.1 ? 1 : 0) +
        (edge ? 1.5 : 0);
    prev[i] = left;
    take[i] = best[left] + weight > best[i];
    best.push(take[i] ? best[left] + weight : best[i]);
    keep.delete(e.id);
  }
  for (let i = attacks.length - 1; i >= 0; ) {
    if (take[i]) {
      keep.add(attacks[i].id);
      i = prev[i] - 1;
    } else i--;
  }
  for (const id of fixed) keep.add(id);
}
