import { askAdvice } from "../../packages/music/advisor";
import type { MusicPlugin } from "../../packages/contracts";
import { askSolo } from "../../packages/music/solo-advisor";
export default { adviseSolo: askSolo, advise: askAdvice } satisfies MusicPlugin;
