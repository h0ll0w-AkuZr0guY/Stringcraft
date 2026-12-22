import { expect, it } from "vitest";
import { demoProject } from "../packages/music/demo";
import { spaceLead } from "../plugins/arrangement-planner/lead-spacing";
import { voicings } from "../plugins/guitar/voicings";
import { validFingerState } from "../plugins/guitar/hands";
import type { GuitarAction } from "../plugins/guitar/types";
import { instrumentalBreaks } from "../packages/music/lead-routing";

it("grade spacing respects corrected attacks and tie chains", () => {
  const score = demoProject().score!;
  score.tempo = [{ beat: 0, bpm: 120 }];
  const events = Array.from({ length: 24 }, (_, i) => ({
    ...score.events[0],
    id: String(i),
    origin: i === 4 ? ("manual" as const) : ("detected" as const),
    beat: i * 0.2,
    durationBeats: 0.2,
    tieFrom: i === 10 ? "9" : undefined,
  }));
  const count = (level: "easy" | "normal" | "expert") => {
    const keep = new Set(events.map((e) => e.id));
    spaceLead(score, events, keep, level);
    expect([...keep]).toEqual(expect.arrayContaining(["4", "9", "10"]));
    return keep.size;
  };
  expect(count("easy")).toBeLessThan(count("normal"));
  expect(count("normal")).toBeLessThan(count("expert"));
});
it("does not replace vocal phrases with backing or fill every breath", () => {
  const n = { ...demoProject().notes[0], pitch: { midi: 64 }, duration: 0.3 };
  const at = (start: number) => ({ ...n, start });
  expect(
    instrumentalBreaks([at(3), at(4)], [at(1), at(3.1), at(3.5), at(6)], 8).map(
      (x) => x.start,
    ),
  ).toEqual([1, 6]);
});
it("all supported chord shapes assign physically compatible fingers", () => {
  for (let root = 0; root < 12; root++)
    for (const kind of ["major", "minor", "7", "m7", "maj7", "sus4"] as const)
      for (const s of voicings(root, kind, true)) {
        const grip = s.frets
          .map((fret, i) => ({ fret, string: i + 1, finger: s.fingers[i] }))
          .filter((x) => x.fret >= 0);
        expect(validFingerState(grip as GuitarAction[]), s.id).toBe(true);
      }
});
