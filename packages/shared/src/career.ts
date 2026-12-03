export type CareerBand = 'A' | 'B' | 'C' | 'D';
export type CareerDecision = 'review' | 'invest' | 'prepare' | 'applied' | 'interview' | 'skip';
export type CareerEvidenceStrength = 'strong' | 'partial' | 'missing';
export type CareerRiskSeverity = 'high' | 'medium' | 'low';

export interface CareerProfile {
  headline: string;
  targetRoles: string[];
  locations: string[];
  workModes: string[];
  salaryFloor: number | null;
  currency: string;
  skills: string[];
  exclusions: string[];
  updatedAt: number;
}

export interface CareerDimension {
  label: string;
  score: number;
}

export interface CareerGate {
  label: string;
  pass: boolean;
  detail: string;
}

export interface CareerRequirement {
  requirement: string;
  evidenceIds: string[];
  strength: CareerEvidenceStrength;
  note: string;
}

export interface CareerRisk {
  severity: CareerRiskSeverity;
  label: string;
  detail: string;
}

export interface CareerEvidence {
  id: string;
  title: string;
  detail: string;
  strength: CareerEvidenceStrength;
  source: string;
}

export interface CareerClaim {
  id: string;
  userId?: string;
  title: string;
  detail: string;
  source: string;
  strength: CareerEvidenceStrength;
  verifiedAt: number;
  allowedIn: Array<'resume' | 'cover' | 'email' | 'interview'>;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerEvaluation {
  overall: number;
  band: CareerBand;
  confidence: 'high' | 'medium' | 'low';
  recommendation: 'invest' | 'consider' | 'observe' | 'skip';
  summary: string;
  dimensions: CareerDimension[];
  gates: CareerGate[];
  requirements: CareerRequirement[];
  risks: CareerRisk[];
  evaluatedAt: number;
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
  jdText?: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  recommendation: CareerEvaluation['recommendation'];
  summary: string;
  status: CareerDecision;
  needsEvidence: boolean;
  applied: boolean;
  dimensions: CareerDimension[];
  gates: CareerGate[];
  requirements: CareerRequirement[];
  risks: CareerRisk[];
  evidence: CareerEvidence[];
  evaluationVersion?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerResumeBullet {
  id: string;
  text: string;
  claimIds: string[];
}

export interface CareerResumeVersion {
  id: string;
  userId?: string;
  jobId: string;
  company: string;
  jobTitle: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  createdAt: number;
}

export interface CareerStory {
  id: string;
  userId?: string;
  title: string;
  result: string;
  tags: string[];
  useCount: number;
  situation: string;
  task: string;
  action: string;
  reflection: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerBootstrap {
  profile: CareerProfile;
  jobs: CareerJob[];
  claims: CareerClaim[];
  resumeVersions: CareerResumeVersion[];
  stories: CareerStory[];
  loadedAt: number;
}

export interface CareerListResponse<T> {
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface CareerApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
