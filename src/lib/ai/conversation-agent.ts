import { ConversationTurnSchema } from "@/lib/validation/schemas";
import { AiUnavailableError, ConfigurableLLMProvider } from "@/lib/ai/providers/llm-provider";
import { BusinessAnalyzer } from "@/lib/ai/consultant/business-analyzer";
import { FactExtractor } from "@/lib/ai/consultant/fact-extractor";
import { RecommendationEngine } from "@/lib/ai/consultant/recommendation-engine";
import { QuestionPlanner } from "@/lib/ai/consultant/question-planner";
import { Artifact1SchemaEnforcer } from "@/lib/ai/consultant/schema-enforcer";
import { ConsultantQualityGuard } from "@/lib/ai/consultant/quality-guard";
import { ClientLanguage } from "@/lib/ai/consultant/types";

export { AiUnavailableError };

/**
 * Generates dynamic, context-relevant quick reply options based on what
 * the AI is currently asking or what information is still missing.
 */
export function generateContextualQuickReplies(missing: string[], companyName?: string, industry?: string): string[] {
  const isB2BOrSaaS = Boolean(
    industry &&
      (industry.includes("SaaS") ||
        industry.includes("Software") ||
        industry.includes("Tech") ||
        industry.includes("Agency") ||
        industry.includes("Management"))
  );

  if (missing.includes("company/brand name")) {
    return [
      "Qrew (B2B SaaS)",
      "TechFlow (Software)",
      "Jersey Camp BD (Sports Apparel)",
      "UrbanThread (Streetwear)",
    ];
  }

  if (missing.includes("product or service name")) {
    if (isB2BOrSaaS) {
      return [
        "Office & Agency Management Platform",
        "B2B SaaS Workflow Tool",
        "Client Project & Finance Tracker",
        "Business Automation Software",
      ];
    }
    return [
      "Sports & Football Jerseys",
      "Premium Oversized T-Shirts",
      "Casual Drop-Shoulder Hoodies",
      "Custom Apparel Kits",
    ];
  }

  if (missing.includes("campaign objective")) {
    if (isB2BOrSaaS) {
      return [
        "Acquire Initial Agency Clients",
        "Book Software Demos & Trials",
        "B2B Lead Generation",
        "Brand Awareness for Agencies",
      ];
    }
    return [
      "Direct Online Store Sales",
      "Brand Awareness & Reach",
      "Lead Generation & Signups",
      "Pre-Orders for New Drop",
    ];
  }

  if (missing.includes("target audience")) {
    if (isB2BOrSaaS) {
      return [
        "Agencies & Corporate Offices",
        "Agency Owners & Founders",
        "Office Managers & HR Admins",
        "Dhaka & Global Tech Companies",
      ];
    }
    return [
      "Sports & Football Fans in Bangladesh",
      "Youth & Students (18-28) in Dhaka",
      "All Bangladesh (Ages 18-35)",
      "Urban Young Professionals",
    ];
  }

  if (missing.includes("budget")) {
    return [
      "50,000 BDT",
      "30,000 BDT",
      "100,000 BDT",
      "I don't know yet (Please recommend)",
    ];
  }

  if (missing.includes("timeline")) {
    return [
      "1 Month",
      "2 Months",
      "2 Weeks",
      "Seasonal (1-3 Months)",
    ];
  }

  return [
    "Review & Confirm Artifact-1",
    "Actually, update our budget",
    "Actually, update our timeline",
    "Add more product details",
  ];
}

function mergeArtifactForAnalysis(baseArtifact: any, updates: Record<string, any>) {
  return {
    ...baseArtifact,
    client: { ...(baseArtifact.client || {}), ...(updates.client || {}) },
    product_service: { ...(baseArtifact.product_service || {}), ...(updates.product_service || {}) },
    campaign: { ...(baseArtifact.campaign || {}), ...(updates.campaign || {}) },
    target_audience: { ...(baseArtifact.target_audience || {}), ...(updates.target_audience || {}) },
    budget: { ...(baseArtifact.budget || {}), ...(updates.budget || {}) },
    timeline: { ...(baseArtifact.timeline || {}), ...(updates.timeline || {}) },
  };
}

function buildLanguageInstruction(language: ClientLanguage): string {
  if (language === "bn") {
    return `6. LANGUAGE & TONE (STRICT BANGLA):
   - Respond ONLY in natural, respectful Bangla script (বাংলা, using "আপনি").
   - Keep standard marketing terms (campaign, ads, ROI, ROAS, CAC, budget, Messenger) in English.
   - NEVER use Hindi or Urdu words, Devanagari, or Arabic script.
   - Avoid empty praise ("দারুণ!", "চমৎকার!"). Keep ai_message 2-4 concise sentences unless summarizing for ready_for_confirmation.`;
  }
  if (language === "banglish") {
    return `6. LANGUAGE & TONE (STRICT BANGLISH):
   - Respond ONLY in natural, polite Banglish (Romanized Bengali using Latin letters, e.g., "Apnar brand er naam ki?" or "Apnar budget koto?").
   - Keep standard marketing terms (campaign, ads, ROI, ROAS, CAC, budget, Messenger) in English.
   - NEVER use Bengali Unicode script, Hindi, or Urdu words.
   - Avoid empty praise. Keep ai_message 2-4 concise sentences unless summarizing for ready_for_confirmation.`;
  }
  return `6. LANGUAGE & TONE (STRICT ENGLISH ONLY):
   - Respond strictly in clear, concise, professional ENGLISH ONLY.
   - NEVER output Bengali, Bangla, Hindi, or Urdu words or non-Latin scripts.
   - Avoid empty praise ("Great!", "Awesome!", "Certainly!"). Keep ai_message 2-4 concise sentences unless summarizing for ready_for_confirmation.`;
}

/**
 * Intelligent Senior Marketing Consultant fallback engine (when LLM provider is unavailable and demo fallback is enabled).
 */
function buildConsultantFallbackTurn(
  userMessage: string,
  history: { sender: string; content: string }[],
  currentArtifact: any
) {
  const language = BusinessAnalyzer.detectLanguage(userMessage);
  const extraction = FactExtractor.extract(userMessage, history, currentArtifact);
  const mergedArtifact = mergeArtifactForAnalysis(currentArtifact, extraction.updates);
  const diagnosis = BusinessAnalyzer.analyze(userMessage, history, mergedArtifact);
  const recommendations = RecommendationEngine.generate(mergedArtifact, diagnosis);
  const plan = QuestionPlanner.plan({
    artifact: mergedArtifact,
    language,
    diagnosis,
    contradictions: extraction.contradictions,
    recommendations,
    history,
  });

  const updates: Record<string, any> = { ...extraction.updates };

  // Attach AI recommendations & assumptions strictly in their separate namespaces (never as client_stated facts)
  if (recommendations) {
    updates.ai_recommendations = {
      ...(currentArtifact?.ai_recommendations || {}),
      suggested_objective: recommendations.suggestedObjective,
      recommended_channels: recommendations.recommendedChannels,
      customer_segments: recommendations.customerSegments,
      positioning_angles: recommendations.positioningAngles,
      content_direction: recommendations.contentDirection,
      budget_allocation: recommendations.budgetAllocationSuggestion,
      recommended_kpis: recommendations.recommendedKpis,
    };
    updates.assumptions = {
      ...(currentArtifact?.assumptions || {}),
      notes: recommendations.assumptions,
    };
  }
  updates.missing_information = plan.missingCoreFields;

  // Handle pure greeting cleanly
  if (extraction.isGreetingOnly) {
    const validCompany = Boolean(
      mergedArtifact?.client?.company_name && mergedArtifact.client.company_name.toLowerCase() !== "name"
    );
    const greetingText =
      language === "bn"
        ? validCompany
          ? `হ্যালো! আমি আপনার Senior AI Marketing Consultant। ${plan.nextQuestionText}`
          : "হ্যালো! আমি ALIAS-এর Senior AI Marketing Consultant। আপনার ব্যবসার জন্য কার্যকর মার্কেটিং স্ট্র্যাটেজি তৈরি করতে—আপনার ব্র্যান্ডের নাম কী এবং আপনারা কী পণ্য বা সেবা নিয়ে কাজ করছেন?"
        : language === "banglish"
        ? validCompany
          ? `Hello! Ami apnar Senior AI Marketing Consultant. ${plan.nextQuestionText}`
          : "Hello! Ami ALIAS er Senior AI Marketing Consultant. Apnar business er jonno marketing strategy banate, apnar brand er naam ki ar apnara ki product ba service niye kaj korchen?"
        : validCompany
        ? `Hello! I'm your Senior AI Marketing Consultant. ${plan.nextQuestionText}`
        : "Hello! I'm your Senior AI Marketing Consultant. To diagnose your growth opportunities and build a tailored strategy, what is your company or brand name and what product or service are you offering?";

    return {
      ai_message: greetingText,
      extracted_updates: updates,
      fact_classifications: Object.fromEntries(
        extraction.classifications.map((c) => [c.fieldPath, c.classification])
      ),
      contradictions: extraction.contradictions,
      diagnosis,
      recommendations: recommendations || undefined,
      status: "collecting" as const,
      missing_fields: plan.missingCoreFields,
      quick_replies: plan.quickReplies,
      engine: "demo" as const,
    };
  }

  // Build consultative acknowledgement + diagnostic insight + single next question
  const ackPrefix = extraction.acknowledgements.length > 0 ? `${extraction.acknowledgements.join(" ")} ` : "";
  let diagnosticBrief = "";
  if (diagnosis.businessStage === "pre_launch_no_clients" && !plan.isReadyForConfirmation) {
    diagnosticBrief =
      language === "bn"
        ? "নতুন ব্যবসা হিসেবে প্রথমেই ব্র্যান্ড ট্রাস্ট ও সরাসরি কাস্টমার/লিড জেনারেশনে ফোকাস করা সবচেয়ে জরুরি। "
        : language === "banglish"
        ? "Notun business hishebe prothom e brand trust ar direct customer/lead generation e focus kora shobcheye joruri. "
        : "Since you're building your initial customer pipeline, our priority is fast trust-building and direct-response acquisition rather than broad awareness alone. ";
  }

  let prematureAdvisory = "";
  if (extraction.isTryingToConfirm && plan.missingCoreFields.length > 0) {
    prematureAdvisory = `Before finalizing Artifact-1, we still need: ${plan.missingCoreFields.join(", ")}. `;
  }

  const aiMessage = `${ackPrefix}${diagnosticBrief}${prematureAdvisory}${plan.nextQuestionText}`.trim();

  return {
    ai_message: aiMessage,
    extracted_updates: updates,
    fact_classifications: Object.fromEntries(
      extraction.classifications.map((c) => [c.fieldPath, c.classification])
    ),
    contradictions: extraction.contradictions,
    diagnosis,
    recommendations: recommendations || undefined,
    status: plan.isReadyForConfirmation ? ("ready_for_confirmation" as const) : ("collecting" as const),
    missing_fields: plan.missingCoreFields,
    quick_replies: plan.quickReplies,
    engine: "demo" as const,
  };
}

function compactArtifactForPrompt(artifact: any): Record<string, any> {
  const out: Record<string, any> = {};
  const keys = [
    "client",
    "product_service",
    "campaign",
    "target_audience",
    "budget",
    "timeline",
    "brand_preferences",
    "offers",
    "operations",
  ];
  for (const sec of keys) {
    const obj = artifact[sec];
    if (!obj || typeof obj !== "object") continue;
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === "" || v === null || v === undefined) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (typeof v === "object" && !Array.isArray(v)) {
        const subEntries = Object.entries(v).filter(([, sv]) => sv !== "" && sv !== null && !(Array.isArray(sv) && sv.length === 0));
        if (subEntries.length === 0) continue;
        cleaned[k] = Object.fromEntries(subEntries);
      } else {
        cleaned[k] = v;
      }
    }
    if (Object.keys(cleaned).length > 0) out[sec] = cleaned;
  }
  return out;
}

function prepareTurnContext(
  userMessage: string,
  history: { sender: string; content: string }[],
  currentArtifact: any
) {
  const rawArtifact = currentArtifact?.toObject ? currentArtifact.toObject() : currentArtifact || {};
  const sanitizedArtifact = {
    client: rawArtifact.client || {},
    product_service: rawArtifact.product_service || {},
    campaign: rawArtifact.campaign || {},
    target_audience: rawArtifact.target_audience || {},
    budget: rawArtifact.budget || {},
    timeline: rawArtifact.timeline || {},
    brand_preferences: rawArtifact.brand_preferences || {},
    assets: rawArtifact.assets || {},
    offers: rawArtifact.offers || {},
    operations: rawArtifact.operations || {},
    confirmed_facts: rawArtifact.confirmed_facts || {},
    ai_recommendations: rawArtifact.ai_recommendations || {},
    assumptions: rawArtifact.assumptions || {},
    sections: rawArtifact.sections || undefined,
  };

  const language = BusinessAnalyzer.detectLanguage(userMessage);
  const preExtraction = FactExtractor.extract(userMessage, history, sanitizedArtifact);
  const projectedArtifact = mergeArtifactForAnalysis(sanitizedArtifact, preExtraction.updates);
  const diagnosis = BusinessAnalyzer.analyze(userMessage, history, projectedArtifact);
  const recommendations = RecommendationEngine.generate(projectedArtifact, diagnosis);
  const questionPlan = QuestionPlanner.plan({
    artifact: projectedArtifact,
    language,
    diagnosis,
    contradictions: preExtraction.contradictions,
    recommendations,
    history,
  });

  const compactState = compactArtifactForPrompt(sanitizedArtifact);
  const compactRec = recommendations
    ? {
        objective: recommendations.suggestedObjective,
        channels: recommendations.recommendedChannels.map((c) => c.channel),
        kpis: recommendations.recommendedKpis,
        budgetSplit: recommendations.budgetAllocationSuggestion,
      }
    : null;

  const systemPrompt = `You are a Senior Digital Marketing Consultant at ALIAS autonomous marketing agency onboarding a real client.
Diagnose the client's business and marketing bottlenecks, provide grounded strategic advice, and gather confirmed facts for Artifact-1.

MANDATORY RULES:
1. PHASE 1 ONLY: Never fabricate market statistics, competitor numbers, or ad benchmarks.
2. STRICT FACT SEPARATION:
   - CLIENT_CONFIRMED_FACT: Client-stated/approved facts go in extracted_updates.client/product_service/campaign/target_audience/budget/timeline.
   - AI_INFERENCE / AI_RECOMMENDATION: Your suggested objectives, channels, segments, content, budget split, and KPIs go ONLY in extracted_updates.ai_recommendations and extracted_updates.assumptions.
   - UNKNOWN / NEEDS_CLARIFICATION: Missing or conflicting info.
3. NEVER REPEAT ANSWERED QUESTIONS:
   Answered (DO NOT re-ask unless clarifying a contradiction): ${JSON.stringify(questionPlan.answeredFields)}
   Missing Core: ${JSON.stringify(questionPlan.missingCoreFields)}
   Contradictions: ${JSON.stringify(preExtraction.contradictions)}
4. ASK ONLY ONE MEANINGFUL QUESTION PER TURN adapted to business stage & psychology.
5. HANDLE CORRECTIONS & CONTRADICTIONS: Explicit corrections update immediately; unexplained conflicts must be clarified politely first.
${buildLanguageInstruction(language)}

CANONICAL ARTIFACT-1 KEYS (NEVER invent other key names):
- client: company_name, industry, website, business_description, brand_personality, competitor_references, usp, operating_history
- product_service: name, type, description, price (number|null), price_range, offer, pain_point_solved
- campaign: name, objective, campaign_type, desired_result, theme, ad_structure, channels
- target_audience: age_range, gender, location, description, pain_points
- budget: amount (number|null), currency ("BDT"|"USD"), type ("exact"|"approximate"|"range"|"unknown")
- timeline: duration, start_date, end_date
- offers: primary_offer, secondary_offer, status ("suggested"|"client_approved")
- operations: response_time, team_size, delivery_partner, cod_available, exchange_policy

STRATEGIC CONTEXT:
- Sector: ${diagnosis.sectorLabel} (${diagnosis.sector}) | Stage: ${diagnosis.businessStage}
- Diagnosis: ${diagnosis.problemSummary}
- Psychology: ${diagnosis.customerPsychology}
- Positioning: ${diagnosis.positioningOpportunity}
${compactRec ? `- AI Recommendations Draft: ${JSON.stringify(compactRec)}` : ""}

Current Artifact-1: ${JSON.stringify(compactState)}

Respond ONLY with valid raw JSON (put "ai_message" first):
{"ai_message":"...","extracted_updates":{"client":{"company_name":"","industry":""},"product_service":{"name":"","type":"","price":null},"campaign":{"objective":"","desired_result":""},"target_audience":{"age_range":"","location":"","description":""},"budget":{"amount":null,"currency":"BDT","type":"exact"},"timeline":{"duration":""},"confirmed_facts":{},"ai_recommendations":{},"assumptions":{},"missing_information":[]},"confidence_scores":{},"fact_classifications":{},"contradictions":[],"status":"collecting|ready_for_confirmation","missing_fields":[],"quick_replies":[]}`;

  const priorHistory = [...history];
  if (
    priorHistory.length > 0 &&
    priorHistory[priorHistory.length - 1].sender === "user" &&
    priorHistory[priorHistory.length - 1].content.trim() === userMessage.trim()
  ) {
    priorHistory.pop();
  }

  const llmMessages = [
    ...priorHistory
      .slice(-10)
      .filter((m) => m.sender !== "system")
      .map((m) => ({
        role: (m.sender === "ai" ? "model" : "user") as "model" | "user",
        content: m.content,
      })),
    { role: "user" as const, content: userMessage },
  ];

  return {
    language,
    sanitizedArtifact,
    preExtraction,
    diagnosis,
    recommendations,
    systemPrompt,
    llmMessages,
  };
}

function validateTurnWithQualityGuard(parsed: any, ctx: ReturnType<typeof prepareTurnContext>) {
  const zodRes = ConversationTurnSchema.safeParse(parsed);
  if (!zodRes.success) {
    return { success: false as const, error: zodRes.error };
  }

  const quality = ConsultantQualityGuard.validateTurn({
    aiMessage: zodRes.data.ai_message,
    expectedLanguage: ctx.language,
    extractedUpdates: zodRes.data.extracted_updates,
    currentArtifact: ctx.sanitizedArtifact,
    contradictions: ctx.preExtraction.contradictions,
  });

  if (!quality.passed) {
    console.warn(`[ConversationAgent] QualityGuard rejected LLM output:`, quality.reasons);
    return {
      success: false as const,
      error: { issues: quality.reasons.map((r) => ({ message: r })) },
    };
  }

  return {
    success: true as const,
    data: {
      ...zodRes.data,
      extracted_updates: quality.enforcement.normalizedUpdates,
    },
  };
}

function finalizeLlmTurn(
  llmResult: { data: any; provider: string; model: string; usage?: any; ttftMs?: number },
  ctx: ReturnType<typeof prepareTurnContext>
) {
  const validated = llmResult.data;
  const cleanUpdates = Artifact1SchemaEnforcer.enforceAndNormalize(
    validated.extracted_updates,
    ctx.sanitizedArtifact,
    ctx.preExtraction.contradictions
  ).normalizedUpdates;

  if (ctx.recommendations && (!cleanUpdates.ai_recommendations || Object.keys(cleanUpdates.ai_recommendations).length === 0)) {
    cleanUpdates.ai_recommendations = {
      ...(ctx.sanitizedArtifact.ai_recommendations || {}),
      suggested_objective: ctx.recommendations.suggestedObjective,
      recommended_channels: ctx.recommendations.recommendedChannels,
      recommended_kpis: ctx.recommendations.recommendedKpis,
    };
  }

  return {
    ...validated,
    extracted_updates: cleanUpdates,
    contradictions:
      validated.contradictions && validated.contradictions.length > 0
        ? validated.contradictions
        : ctx.preExtraction.contradictions,
    diagnosis: ctx.diagnosis,
    recommendations: ctx.recommendations || undefined,
    usage: llmResult.usage,
    model: llmResult.model,
    ttftMs: llmResult.ttftMs,
    engine: llmResult.provider === "openai" ? ("openai" as const) : ("gemini" as const),
  };
}

export const ConversationAgent = {
  async processMessage(
    userMessage: string,
    history: { sender: string; content: string }[],
    currentArtifact: any
  ) {
    const ctx = prepareTurnContext(userMessage, history, currentArtifact);

    const llmResult = await ConfigurableLLMProvider.generateJson(
      {
        systemInstruction: ctx.systemPrompt,
        messages: ctx.llmMessages,
        temperature: 0.3,
        timeoutMs: 18000,
      },
      (parsed) => validateTurnWithQualityGuard(parsed, ctx)
    );

    if (llmResult) {
      return finalizeLlmTurn(llmResult, ctx);
    }

    if (process.env.ALLOW_DEMO_FALLBACK === "false") {
      throw new AiUnavailableError(
        "[ConversationAgent] AI generation failed and ALLOW_DEMO_FALLBACK is set to 'false'."
      );
    }

    return buildConsultantFallbackTurn(userMessage, history, ctx.sanitizedArtifact);
  },

  async processMessageStream(
    userMessage: string,
    history: { sender: string; content: string }[],
    currentArtifact: any,
    onDelta?: (partialMessage: string, delta: string) => void
  ) {
    const ctx = prepareTurnContext(userMessage, history, currentArtifact);

    const llmResult = await ConfigurableLLMProvider.generateJsonStream(
      {
        systemInstruction: ctx.systemPrompt,
        messages: ctx.llmMessages,
        temperature: 0.3,
        timeoutMs: 18000,
      },
      (parsed) => validateTurnWithQualityGuard(parsed, ctx),
      onDelta
    );

    if (llmResult) {
      return finalizeLlmTurn(llmResult, ctx);
    }

    if (process.env.ALLOW_DEMO_FALLBACK === "false") {
      throw new AiUnavailableError(
        "[ConversationAgent] AI generation failed and ALLOW_DEMO_FALLBACK is set to 'false'."
      );
    }

    const fallback = buildConsultantFallbackTurn(userMessage, history, ctx.sanitizedArtifact);
    if (onDelta && fallback.ai_message) {
      onDelta(fallback.ai_message, fallback.ai_message);
    }
    return fallback;
  },
};
