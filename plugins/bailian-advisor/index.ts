import { askAdvice } from "../../packages/music/advisor";
import type { MusicPlugin } from "../../packages/contracts";
import { askSolo, reviewSolo } from "../../packages/music/solo-advisor";
export default {
  reviewSolo,
  adviseSolo: askSolo,
  advise: askAdvice,
} satisfies MusicPlugin;
