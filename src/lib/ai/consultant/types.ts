export type FactClassification =
  | "CLIENT_CONFIRMED_FACT"
  | "ADMIN_CONFIRMED_FACT"
  | "AI_INFERENCE"
  | "AI_RECOMMENDATION"
  | "UNKNOWN"
  | "NEEDS_CLARIFICATION";

export type ClientLanguage = "en" | "bn" | "banglish";

export interface ClassifiedFact {
  fieldPath: string;
  value: any;
  classification: FactClassification;
  confidence: number;
  reason?: string;
}

export interface ContradictionItem {
  fieldPath: string;
  previousValue: any;
  newValue: any;
  severity: "warning" | "conflict";
  clarificationQuestion: string;
}

export type BusinessStage =
  | "pre_launch_no_clients"
  | "early_traction"
  | "scaling_growth"
  | "retargeting_recovery"
  | "unknown";

export type MarketingProblemDiagnosis =
  | "zero_pipeline_awareness"
  | "lead_generation_bottleneck"
  | "conversion_drop_off"
  | "high_cac_or_low_roas"
  | "unclear_positioning"
  | "general_growth";

export interface BusinessDiagnosis {
  sector: string;
  sectorLabel: string;
  businessStage: BusinessStage;
  primaryProblem: MarketingProblemDiagnosis;
  problemSummary: string;
  customerPsychology: string;
  positioningOpportunity: string;
  keyAssumptions: string[];
}

export interface ConsultantRecommendationSet {
  suggestedObjective: string;
  recommendedChannels: { channel: string; role: string; rationale: string }[];
  customerSegments: string[];
  positioningAngles: string[];
  contentDirection: string[];
  budgetAllocationSuggestion: string;
  recommendedKpis: string[];
  assumptions: string[];
  requiresAdditionalInfo: string[];
}

export interface QuestionPlan {
  answeredFields: string[];
  missingCoreFields: string[];
  missingStrategicFields: string[];
  nextQuestionField: string | null;
  nextQuestionText: string;
  quickReplies: string[];
  isReadyForConfirmation: boolean;
}
