// One rhythm staff for attack positions. A brushed chord has a single onset.
export function rhythmGlyphs(columns, endBeat, origin = 0) {
  const cells = columns.map(({ beat, x }, i) => {
    const steps = Math.max(
      1,
      Math.round(4 * ((columns[i + 1]?.beat ?? endBeat) - beat)),
    );
    return {
      x,
      group: Math.floor(beat - origin + 0.001),
      steps,
      flags: steps < 2 ? 2 : steps < 4 ? 1 : 0,
    };
  });
  return cells.map(({ x, steps, group, flags }, i) => {
    const left = cells[i - 1],
      right = cells[i + 1];
    const lines = [];
    for (let f = 1; f <= flags; f++) {
      const a = left?.group === group && left.flags >= f;
      const b = right?.group === group && right.flags >= f;
      if (b) lines.push({ y: 32 - 7 * f, to: right.x });
      else if (!a)
        lines.push({
          y: 32 - 7 * f,
          to: x + (left?.group === group && !right?.flags ? -10 : 10),
        });
    }
    return {
      x,
      lines,
      open: steps >= 8,
      stem: steps < 16,
      dot: [3, 6, 12].includes(steps),
    };
  });
}
