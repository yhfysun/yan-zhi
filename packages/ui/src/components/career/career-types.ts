export type CareerBand = 'A' | 'B' | 'C' | 'D';
export type CareerDecision = 'review' | 'invest' | 'prepare' | 'applied' | 'interview' | 'skip';
export type CareerEvidenceStrength = 'strong' | 'partial' | 'missing';
export type CareerRiskSeverity = 'high' | 'medium' | 'low';

export interface CareerEvidence {
  id: string;
  title: string;
  detail: string;
  strength: CareerEvidenceStrength;
  source: string;
}

export interface CareerRequirement {
  requirement: string;
  evidenceIds: string[];
  strength: CareerEvidenceStrength;
  note: string;
}

export interface CareerGate {
  label: string;
  pass: boolean;
  detail: string;
}

export interface CareerRisk {
  severity: CareerRiskSeverity;
  label: string;
  detail: string;
}

export interface CareerJob {
  id: string;
  company: string;
  title: string;
  location: string;
  workMode: string;
  salary: string;
  level: string;
  source: string;
  verifiedAt: string;
  capturedAt: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  recommendation: 'invest' | 'consider' | 'observe' | 'skip';
  summary: string;
  status: CareerDecision;
  needsEvidence: boolean;
  applied: boolean;
  dimensions: Array<{ label: string; score: number }>;
  gates: CareerGate[];
  requirements: CareerRequirement[];
  risks: CareerRisk[];
  evidence: CareerEvidence[];
}

export interface CareerResumeBullet {
  id: string;
  text: string;
  claimIds: string[];
}

export interface CareerResumeDraft {
  jobId: string;
  company: string;
  title: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  omitted: string[];
}

export interface CareerResumeVersion {
  id: string;
  jobId: string;
  company: string;
  jobTitle: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  createdAt: string;
}

export interface CareerStory {
  id: string;
  title: string;
  result: string;
  tags: string[];
  useCount: number;
  situation: string;
  task: string;
  action: string;
  reflection: string;
}
