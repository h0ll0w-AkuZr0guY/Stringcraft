import { expect, test } from "vitest";
import { pickedOpening } from "../plugins/guitar/picked-opening";

const input = {
  bpm: 100,
  start: 0.25,
  bars: 2,
  attacks: [50, 52, 55, 59, 55, 50, 55, 59, 50, 52, 55, 59, 55, 50, 55, 59].map(
    (midi, i) => ({
      midi,
      step: 2 * i - (i % 8 === 1 ? 1 : 0),
      strength: 1,
      sourceId: "src-" + i,
    }),
  ),
};

test("picked opening preserves attacks, links hammer-ons and stops a reused string", () => {
  const project = pickedOpening(input, "test");
  const notes = project.arrangement!.notes;
  expect(notes.map((n) => n.pitch.midi)).toEqual(
    input.attacks.map((n) => n.midi),
  );
  expect(notes[1].linkFrom).toBe(notes[0].id);
  expect(notes[1].attack).toBe("hammer");
  for (const [i, n] of notes.entries()) {
    expect(n.start).toBeCloseTo((input.attacks[i].step * 15) / input.bpm);
    const next = notes.slice(i + 1).find((a) => a.string === n.string);
    expect(n.start + n.duration).toBeLessThanOrEqual(
      (next?.start ?? project.duration) + 1e-6,
    );
  }
});
test("refuses simultaneous or unreachable attacks instead of silently replacing them", () => {
  const first = input.attacks[0];
  for (const attacks of [[first, first], [{ ...first, midi: 28 }]]) {
    expect(() => pickedOpening({ ...input, attacks }, "test")).toThrow();
  }
});
