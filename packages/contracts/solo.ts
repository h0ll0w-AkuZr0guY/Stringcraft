export interface Opening {
  bpm: number;
  start: number;
  bars: number;
  attacks: { step: number; midi: number; strength: number; sourceId: string }[];
}
export interface SoloLine {
  excludedIds?: string[];
  levels?: number[];

  offset: number;
  div: number;
  line: {
    step: number;
    end: number;
    midi: number;
    power: number;
    instrumental?: boolean;
    dampedSeconds?: number;
    reattack?: boolean;
  }[];
}
export interface SoloMetrics {
  coverage: number;
  repeated: number;
  jumps: number;
  breaks: number;
  unsupported: number;
  score: number;
}
export interface SoloReport {
  source: { voice: number; instrument: number };
  rounds: number;
  selected: number;
  metrics: SoloMetrics[];
  audio: boolean;
}
export interface SoloOptions {
  phrasing?: "hold" | "articulate";
  tonic?: number;
  modulationBeat?: number;
  shift?: number;
  fills?: [number, number][];
  cadence?: string;
  dropLastGrip?: boolean;
  styles?: { mode: "sparse" | "flow" | "lower"; repeat?: number }[];
  dense?: boolean;
  minActivation?: number;
  lowerFrom?: number;
  spacePitch?: number;
}
export interface SoloMenu {
  bpm: number;
  keyPlans: {
    tonic: number;
    finalTonic: number;
    shift: number;
    changeBeat: number;
    fit: number;
  }[];
  gaps: {
    start: number;
    end: number;
    attacks: number;
    median: number;
    repeatedPitch: number | null;
  }[];
  endings: {
    mode: "keep" | "tonic" | "trim";
    root: number;
    preceding: number;
  }[];
}
export interface SoloChoice {
  key: number;
  fills: { gap: number; style: "rest" | "sparse" | "flow" | "lower" }[];
  ending: number;
}
