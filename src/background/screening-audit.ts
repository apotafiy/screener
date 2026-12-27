import type {
  EvaluationSource,
  FinalJudgement,
  Judgement,
  Strictness,
  VideoMetadata,
} from '../types';
import { Verdict, VerdictSource } from '../types';
import { appendLogs, buildLogEntries } from '../log';

export interface ScreeningAuditRecord {
  videoId: string;
  surface: EvaluationSource;
  final: FinalJudgement;
  decisions: Judgement[];
  metadata: VideoMetadata | null;
  strictness?: Strictness;
  now?: number;
}

/** Writes one check's per-schedule decisions to the audit log. */
export async function recordScreeningAudit(record: ScreeningAuditRecord): Promise<void> {
  if (record.final.source === VerdictSource.Dormant) return; // off-schedule: not logged
  await appendLogs(buildLogEntries({
    timestamp: record.now ?? Date.now(),
    videoId: record.videoId,
    title: record.metadata?.title ?? record.videoId,
    surface: record.surface,
    decisions: record.decisions,
    strictness: record.strictness,
  }));
}

/** Close-call search blocks stay visible, so only confident blocks count. */
export function shouldCountSearchBlock(final: FinalJudgement): boolean {
  return final.verdict === Verdict.Block && final.lowConfidence !== true;
}
