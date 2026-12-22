import { expect, it } from "vitest";
import { analyzeTimeline } from "../plugins/harmony/timeline";
import type { NoteEvent } from "../packages/contracts";

const note = (midi: number, start: number, duration: number): NoteEvent => ({
  id: `${midi}-${start}`,
  pitch: { midi },
  start,
  duration,
  score: 1,
  velocity: 0.8,
  source: "manual",
});

it("keeps a monophonic triad-shaped melody free of inferred chords", () => {
  const result = analyzeTimeline(
    [note(60, 0, 0.24), note(64, 0.25, 0.24), note(67, 0.5, 0.24)],
    1,
  );
  expect(result.segments.every((segment) => segment.root === null)).toBe(true);
});

it("recognizes the chord's simultaneous evidence and leaves the subsequent silence", () => {
  const result = analyzeTimeline(
    [note(48, 0, 0.5), note(64, 0, 0.5), note(67, 0, 0.5)],
    1,
  );
  expect(
    result.segments.some(
      (segment) => segment.root === 0 && segment.quality === "major",
    ),
  ).toBe(true);
  expect(result.segments.at(-1)).toMatchObject({
    start: 0.5,
    end: 1,
    status: "none",
  });
});
