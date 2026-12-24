import type { AttackClassifier } from "../../packages/contracts/attacks";

/** Interpret a short acoustic event for the lead only. A short but pitched
 * attack may be muted. Preserve its pitch even if its tail vanishes. */
export const classifyAttack: AttackClassifier = (cue) => {
  const { acoustic, score, duration, midi } = cue;
  if (acoustic?.stable) return "resonant";
  if (acoustic?.pitchedHead && acoustic.impulse && duration <= 0.24)
    return "damped";
  if (cue.connectedStep && !acoustic?.freshAttack && duration <= 0.19)
    return "transition";
  if (cue.supported) return "keep";
  if (
    acoustic?.impulse &&
    acoustic.weak &&
    !acoustic.pitchedHead &&
    duration <= 0.24 &&
    score < 0.58
  )
    return "percussive";
  if (
    cue.sharedPartial &&
    !acoustic?.pitchedHead &&
    score < 0.47 &&
    duration <= 0.22
  )
    return "partial";
  if (
    midi >= 66 &&
    cue.strongerLow &&
    score < 0.46 &&
    duration <= 0.29 &&
    !acoustic?.pitchedHead &&
    (acoustic ? acoustic.weak : score < 0.39 || duration < 0.16)
  )
    return "isolated";
  return "keep";
};
