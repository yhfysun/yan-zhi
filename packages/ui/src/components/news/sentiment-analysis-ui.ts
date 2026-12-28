export type TrendBias = 'bullish' | 'neutral' | 'bearish';
export type AnalysisConfidence = 'low' | 'medium' | 'high';
export type PolicyLevel = 'national' | 'ministerial' | 'regulatory' | 'local' | 'unknown';
export type PolicyRelevance = 'high' | 'medium' | 'low';

export interface DirectionInsight {
  stance: TrendBias;
  summary: string;
  drivers: string[];
  watchpoints: string[];
}

export interface IndustryInsight {
  stance: TrendBias;
  summary: string;
  opportunities: string[];
  risks: string[];
  marketSignals: string[];
}

export interface TrendInsight {
  shortTerm: string;
  mediumTerm: string;
  signals: string[];
  counterSignals: string[];
}

export interface PolicyDocumentInsight {
  title: string;
  issuer: string;
  documentNumber: string;
  publishedAt: string;
  sourceUrl: string;
  sourceName: string;
  policyLevel: PolicyLevel;
  isOfficial: boolean;
  relevance: PolicyRelevance;
  keyRequirements: string[];
  impact: string;
  affectedSegments: string[];
  watchpoints: string[];
}

export interface PolicyInsight {
  status: 'found' | 'none' | 'unavailable';
  summary: string;
  documents: PolicyDocumentInsight[];
}

export interface SentimentIntelligence {
  majorDirection: DirectionInsight;
  industry: IndustryInsight;
  trend: TrendInsight;
  policy: PolicyInsight;
}
