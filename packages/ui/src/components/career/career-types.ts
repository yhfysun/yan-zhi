export type {
  CareerBand,
  CareerDecision,
  CareerEvidence,
  CareerEvidenceStrength,
  CareerGate,
  CareerJob,
  CareerRequirement,
  CareerResumeBullet,
  CareerResumeVersion,
  CareerRisk,
  CareerRiskSeverity,
  CareerStory,
} from '@yan-zhi/shared';

import type { CareerResumeBullet, CareerResumeVersion } from '@yan-zhi/shared';

export interface CareerResumeDraft {
  jobId: string;
  company: string;
  title: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  omitted: string[];
}
