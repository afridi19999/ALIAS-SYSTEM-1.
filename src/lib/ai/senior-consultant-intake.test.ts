import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGenerateContent = vi.fn();

vi.mock("@google/genai", () => {
  return {
    GoogleGenAI: vi.fn().mockImplementation(function () {
      return {
        models: {
          generateContent: mockGenerateContent,
        },
      };
    }),
  };
});

import { ConversationAgent, AiUnavailableError } from "@/lib/ai/conversation-agent";
import { BusinessAnalyzer } from "@/lib/ai/consultant/business-analyzer";
import { FactExtractor } from "@/lib/ai/consultant/fact-extractor";
import { RecommendationEngine } from "@/lib/ai/consultant/recommendation-engine";
import { QuestionPlanner } from "@/lib/ai/consultant/question-planner";
import { Artifact1SchemaEnforcer } from "@/lib/ai/consultant/schema-enforcer";
import { ConsultantQualityGuard } from "@/lib/ai/consultant/quality-guard";
import { Repository } from "@/lib/db/repo";

describe("Senior AI Marketing Consultant Intake System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GEMINI_API_KEY;
    process.env.ALLOW_DEMO_FALLBACK = "true";
    process.env.ALLOW_MEMORY_FALLBACK = "true";
  });

  it("1. Context Awareness & 2. Duplicate Question Prevention: remembers answered fields and asks only the next missing question", async () => {
    const existingArtifact = {
      client: { company_name: "Qrew", industry: "B2B SaaS / Software & Agency Tools" },
      product_service: { name: "Office & Agency Management Platform" },
      campaign: { objective: "Client Acquisition & Lead Generation" },
      target_audience: {},
      budget: {},
      timeline: {},
    };

    const result = await ConversationAgent.processMessage(
      "We are targeting agencies in Dhaka",
      [{ sender: "ai", content: "Who is your ideal target audience for Qrew?" }],
      existingArtifact
    );

    expect(result.extracted_updates?.target_audience?.location).toBe("Dhaka, Bangladesh");
    expect(result.extracted_updates?.target_audience?.description).toContain("Agencies");
    // Must NOT re-ask company, product, objective, or audience
    expect(result.ai_message.toLowerCase()).not.toContain("what is your company or brand name");
    expect(result.ai_message.toLowerCase()).not.toContain("what specific product");
    expect(result.ai_message.toLowerCase()).toContain("budget");
    expect(result.missing_fields).toEqual(["budget", "timeline"]);
  });

  it("3. Contradiction Detection: flags conflicting budget without silently overwriting, while allowing explicit corrections", async () => {
    const artifactWithBudget = {
      client: { company_name: "UrbanThread" },
      product_service: { name: "Oversized T-Shirts" },
      campaign: { objective: "Direct Sales & Conversion" },
      target_audience: { location: "Dhaka, Bangladesh" },
      budget: { amount: 50000, currency: "BDT", type: "exact" },
      timeline: {},
    };

    // Unexplained contradiction
    const conflictTurn = await ConversationAgent.processMessage(
      "Our marketing budget is 15,000 BDT",
      [],
      artifactWithBudget
    );

    expect(conflictTurn.contradictions).toBeDefined();
    expect(conflictTurn.contradictions!.length).toBe(1);
    expect(conflictTurn.contradictions![0].fieldPath).toBe("budget.amount");
    expect(conflictTurn.contradictions![0].previousValue).toBe(50000);
    expect(conflictTurn.contradictions![0].newValue).toBe(15000);
    expect(conflictTurn.extracted_updates?.budget).toBeUndefined();
    expect(conflictTurn.ai_message).toContain("50,000");
    expect(conflictTurn.ai_message).toContain("15,000");

    // Explicit correction cue ("Actually...")
    const correctionTurn = await ConversationAgent.processMessage(
      "Actually, change our budget to 20,000 BDT",
      [],
      artifactWithBudget
    );

    expect(correctionTurn.contradictions?.length || 0).toBe(0);
    expect(correctionTurn.extracted_updates?.budget?.amount).toBe(20000);
  });

  it("4. Bangla & Banglish Conversation: detects language, extracts Bangla/Banglish duration & budget, and replies in Bangla", async () => {
    expect(BusinessAnalyzer.detectLanguage("amader budget 30k taka 2 mash")).toBe("banglish");
    expect(BusinessAnalyzer.detectLanguage("আমাদের বাজেট ৫০,০০০ টাকা")).toBe("bn");
    expect(BusinessAnalyzer.detectLanguage("Our budget is 50k BDT")).toBe("en");

    const artifact = {
      client: { company_name: "Dhaka Bites", industry: "Restaurant & Hospitality" },
      product_service: { name: "Artisan Burgers" },
      campaign: { objective: "Direct Sales & Conversion" },
      target_audience: { location: "Dhaka, Bangladesh" },
      budget: {},
      timeline: {},
    };

    const banglishTurn = await ConversationAgent.processMessage(
      "amader marketing budget 30k taka",
      [{ sender: "ai", content: "Apnar ad budget koto?" }],
      artifact
    );

    expect(banglishTurn.extracted_updates?.budget?.amount).toBe(30000);
    // Responds in natural Banglish (Latin script, no Urdu/Bengali script) with the next single question (timeline)
    expect(banglishTurn.ai_message).not.toMatch(/[\u0980-\u09FF\u0600-\u06FF\u0900-\u097F]/);
    expect(banglishTurn.ai_message.toLowerCase()).toContain("campaign");
    expect(banglishTurn.missing_fields).toEqual(["timeline"]);

    const banglaTimelineTurn = await ConversationAgent.processMessage(
      "২ মাস চালাবো",
      [{ sender: "ai", content: banglishTurn.ai_message }],
      { ...artifact, budget: { amount: 30000, currency: "BDT", type: "exact" } }
    );
    expect(banglaTimelineTurn.extracted_updates?.timeline?.duration).toBe("2 Months");
    expect(banglaTimelineTurn.ai_message).toMatch(/[\u0980-\u09FF]/);
    expect(banglaTimelineTurn.status).toBe("ready_for_confirmation");
  });

  it("5. Cross-Industry Business Understanding & Problem Diagnosis: diagnoses stage and bottleneck across industries", () => {
    const saasDiagnosis = BusinessAnalyzer.analyze(
      "My brand name is Qrew, we have no clients yet and built an office management SaaS.",
      [],
      {}
    );
    expect(saasDiagnosis.sector).toBe("B2B_SAAS");
    expect(saasDiagnosis.businessStage).toBe("pre_launch_no_clients");
    expect(saasDiagnosis.primaryProblem).toBe("zero_pipeline_awareness");

    const clinicDiagnosis = BusinessAnalyzer.analyze(
      "We run a dental clinic in Dhaka but ads are expensive and patients aren't booking.",
      [],
      {}
    );
    expect(clinicDiagnosis.sector).toBe("HEALTHCARE");
    expect(clinicDiagnosis.primaryProblem).toBe("high_cac_or_low_roas");
  });

  it("6. Strategic Recommendation Quality & 7. Fact vs Inference Separation: keeps AI recommendations separate from client_stated facts", async () => {
    const artifact = {
      client: { company_name: "CareSmile Dental", industry: "Healthcare & Medical Services" },
      product_service: { name: "Dental Implant Consultation" },
      campaign: { objective: "Lead Generation" },
      target_audience: { location: "Dhaka, Bangladesh" },
      budget: { amount: 60000, currency: "BDT", type: "exact" },
      timeline: {},
    };

    const result = await ConversationAgent.processMessage(
      "We want to run this for 1 month",
      [{ sender: "ai", content: "What timeline are you planning?" }],
      artifact
    );

    expect(result.status).toBe("ready_for_confirmation");
    expect(result.recommendations).toBeDefined();
    expect(result.recommendations!.recommendedChannels.length).toBeGreaterThan(0);
    expect(result.recommendations!.recommendedKpis.length).toBeGreaterThan(0);
    expect(result.recommendations!.budgetAllocationSuggestion).toContain("60,000 BDT");
    expect(result.recommendations!.assumptions.length).toBeGreaterThan(0);

    // Ensure AI recommendations live under ai_recommendations / assumptions, NOT client-confirmed campaign.channels
    expect(result.extracted_updates?.ai_recommendations).toBeDefined();
    expect(result.extracted_updates?.assumptions).toBeDefined();
    expect(result.extracted_updates?.campaign?.channels).toBeUndefined();
  });

  it("8. Artifact-1 Schema Compatibility: ConversationAgent extracted_updates persist cleanly into Artifact-1 provenance & handoff flow", async () => {
    const { campaignId } = await Repository.createCampaign("ConsultTest", "client_consult_1");

    const turn = await ConversationAgent.processMessage(
      "Our brand is MedBridge, we offer an online clinic booking software, budget is 40,000 BDT for 1 month in Dhaka.",
      [{ sender: "ai", content: "What is your company or brand name?" }],
      {}
    );

    const saved = await Repository.upsertArtifact1(
      campaignId,
      turn.extracted_updates,
      undefined,
      { source: "client_stated" }
    );

    expect(saved.sections.business_profile.company_name.value).toBe("Medbridge");
    expect(saved.sections.business_profile.company_name.source).toBe("client_stated");
    expect(saved.ai_recommendations).toBeDefined();
    // Downstream gate must still reject unconfirmed Artifact-1
    const unconfirmedBrief = await Repository.getConfirmedClientBrief(campaignId);
    expect(unconfirmedBrief).toBeNull();
  });

  it("9. Missing Information Handling: does not invent missing fields and plans only one question at a time", async () => {
    const extraction = FactExtractor.extract("Hello, we are NovaTech", [], {});
    expect(extraction.updates.budget).toBeUndefined();
    expect(extraction.updates.timeline).toBeUndefined();
    expect(extraction.updates.target_audience).toBeUndefined();

    const diagnosis = BusinessAnalyzer.analyze("Hello, we are NovaTech", [], { client: { company_name: "NovaTech" } });
    const plan = QuestionPlanner.plan({
      artifact: { client: { company_name: "NovaTech" } },
      language: "en",
      diagnosis,
      contradictions: [],
      recommendations: null,
      history: [],
    });

    expect(plan.isReadyForConfirmation).toBe(false);
    expect(plan.nextQuestionField).toBe("product or service name");
    expect(plan.missingCoreFields).toContain("budget");
    expect(plan.missingCoreFields).toContain("timeline");
  });

  it("10. AI Provider Failure & Fallback: throws AiUnavailableError when ALLOW_DEMO_FALLBACK=false and falls back when true", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.ALLOW_DEMO_FALLBACK = "false";
    const err503 = Object.assign(new Error("Service Unavailable"), { status: 503, code: 503 });
    mockGenerateContent.mockRejectedValue(err503);

    await expect(
      ConversationAgent.processMessage("Our brand is TestCo", [], {})
    ).rejects.toThrow(AiUnavailableError);

    process.env.ALLOW_DEMO_FALLBACK = "true";
    const fallbackResult = await ConversationAgent.processMessage(
      "My brand's name is TestCo",
      [{ sender: "ai", content: "What is your company or brand name?" }],
      {}
    );
    expect(fallbackResult.engine).toBe("demo");
    expect(fallbackResult.extracted_updates?.client?.company_name).toBe("Testco");
  }, 15000);

  it("11. Strict Artifact-1 Schema Enforcement: normalizes known aliases, validates numeric budget, strips invented keys, and rejects conflicts", () => {
    const enforced = Artifact1SchemaEnforcer.enforceAndNormalize({
      client: { company_brand_name: "Noor Atelier", invented_field: "drop_me" },
      product_service: { product_or_service_name: "Eid Panjabi" },
      campaign: { campaign_objective: "Direct Sales", duration: "6 weeks" },
      target_audience: { age: "22-40", target_audience: "Urban buyers" },
      budget: { total_budget: "120,000 BDT" },
      client_confirmed_facts: { brand_name: "Noor Atelier" },
      invented_top_level: { foo: "bar" },
    });

    expect(enforced.hasConflict).toBe(false);
    expect(enforced.normalizedUpdates.client.company_name).toBe("Noor Atelier");
    expect(enforced.normalizedUpdates.client.invented_field).toBeUndefined();
    expect(enforced.normalizedUpdates.product_service.name).toBe("Eid Panjabi");
    expect(enforced.normalizedUpdates.campaign.objective).toBe("Direct Sales");
    expect(enforced.normalizedUpdates.timeline.duration).toBe("6 weeks");
    expect(enforced.normalizedUpdates.target_audience.age_range).toBe("22-40");
    expect(enforced.normalizedUpdates.target_audience.description).toBe("Urban buyers");
    expect(enforced.normalizedUpdates.budget.amount).toBe(120000);
    expect(enforced.normalizedUpdates.budget.currency).toBe("BDT");
    expect(enforced.normalizedUpdates.confirmed_facts.brand_name).toBe("Noor Atelier");
    expect(enforced.normalizedUpdates.invented_top_level).toBeUndefined();
    expect(enforced.rejectedKeys).toContain("invented_top_level");
    expect(enforced.rejectedKeys).toContain("client.invented_field");

    // Conflicting alias + canonical key in same turn must be flagged
    const conflict = Artifact1SchemaEnforcer.enforceAndNormalize({
      client: { company_name: "Alpha", brand_name: "Beta" },
    });
    expect(conflict.hasConflict).toBe(true);
  });

  it("12. ConsultantQualityGuard: rejects Bangla/Urdu/Hindi drift on English and falls back cleanly without persisting invalid output", async () => {
    expect(ConsultantQualityGuard.validateLanguage("স্বাগত! আপনার ব্র্যান্ডের নাম কী?", "en").ok).toBe(false);
    expect(ConsultantQualityGuard.validateLanguage("Your strategy बढ़াতে will help", "en").ok).toBe(false);
    expect(ConsultantQualityGuard.validateLanguage("بڑھাতে", "bn").ok).toBe(false);
    expect(ConsultantQualityGuard.validateLanguage("What is your brand name?", "en").ok).toBe(true);
    expect(ConsultantQualityGuard.validateLanguage("আপনার ব্র্যান্ডের নাম কী?", "bn").ok).toBe(true);
    expect(ConsultantQualityGuard.validateLanguage("Apnar brand er naam ki?", "banglish", { strictBanglish: true }).ok).toBe(true);

    // Simulate LLM returning Bangla for English input -> QualityGuard rejects & triggers fallback
    process.env.GEMINI_API_KEY = "test-key";
    process.env.ALLOW_DEMO_FALLBACK = "true";
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        ai_message: "স্বাগত! আপনার ব্র্যান্ডের নাম কী?",
        extracted_updates: { client: { company_name: "BadDrift" } },
        status: "collecting",
      }),
    });

    const res = await ConversationAgent.processMessage("Hi, I want to market my brand.", [], {});
    expect(res.engine).toBe("demo");
    expect(res.ai_message).not.toMatch(/[\u0980-\u09FF]/);
    expect(res.extracted_updates?.client?.company_name).toBeUndefined();
  });
});
