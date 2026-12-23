export function rhythmGlyphs(
  columns: { x: number; beat: number }[],
  endBeat: number,
  origin?: number,
): {
  x: number;
  lines: { y: number; to: number }[];
  open: boolean;
  stem: boolean;
  dot: boolean;
}[];
