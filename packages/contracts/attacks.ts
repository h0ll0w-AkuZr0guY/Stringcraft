/** Local measurements for one detected attack. No PCM or project metadata. */
export interface AttackFeatures {
  midi: number;
  duration: number;
  score: number;
  supported: boolean;
  strongerLow: boolean;
  sharedPartial: boolean;
  connectedStep: boolean;
  acoustic?: {
    stable: boolean;
    weak: boolean;
    impulse: boolean;
    pitchedHead: boolean;
    freshAttack: boolean;
    continuous?: boolean;
  };
}

export type AttackDecision =
  | "keep"
  | "resonant"
  | "damped"
  | "transition"
  | "percussive"
  | "partial"
  | "isolated";

export type AttackClassifier = (features: AttackFeatures) => AttackDecision;
