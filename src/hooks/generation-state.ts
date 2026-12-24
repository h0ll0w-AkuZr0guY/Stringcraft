import type {
  GenerationPhase,
  PluginProblem,
  Recovery,
} from "../../packages/music/generate";
export interface GenerationTask {
  id: string;
  projectId: string;
  phase: GenerationPhase;
  status: "running" | "success" | "error" | "cancelled";
  startedAt: number;
  endedAt?: number;
  message: string;
  count?: number;
  review?: {
    arrangementId: string;
    audio: boolean;
    rows: import("../../packages/music/lead-cleanup").LeadReview[];
  };
  recovery?: Recovery;
  problems?: PluginProblem[];
}
