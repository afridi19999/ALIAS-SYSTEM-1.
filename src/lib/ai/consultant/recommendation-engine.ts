import { AdminCommunicationAgent } from "@/lib/ai/admin-communication-agent";
import { BusinessDiagnosis, ConsultantRecommendationSet } from "./types";

export class RecommendationEngine {
  /**
   * Generates grounded strategic recommendations based on available client facts
   * and BusinessDiagnosis. Never invents market statistics or competitor figures.
   * All outputs are explicitly labeled as AI_RECOMMENDATION / assumptions.
   */
  static generate(artifact: any, diagnosis: BusinessDiagnosis): ConsultantRecommendationSet | null {
    const company =
      artifact?.client?.company_name ||
      artifact?.sections?.business_profile?.company_name?.value ||
      "";
    const product =
      artifact?.product_service?.name ||
      artifact?.sections?.product_offering?.name?.value ||
      "";
    const objective =
      artifact?.campaign?.objective ||
      artifact?.sections?.campaign_objectives?.primary_objective?.value ||
      "";
    const budgetAmount =
      artifact?.budget?.amount ??
      artifact?.sections?.budget_allocation?.total_budget?.value ??
      null;
    const budgetCurrency =
      artifact?.budget?.currency ||
      artifact?.sections?.budget_allocation?.currency?.value ||
      "BDT";
    const budgetType =
      artifact?.budget?.type ||
      artifact?.sections?.budget_allocation?.budget_type?.value ||
      "unspecified";

    // Only synthesize strategic recommendations once we know at least the business or product
    if (!company && !product && diagnosis.sector === "GENERAL_COMMERCIAL") {
      return null;
    }

    const profile = AdminCommunicationAgent.inferIndustryProfile(
      `${diagnosis.sectorLabel} ${product}`,
      company,
      artifact
    );

    const isB2B =
      diagnosis.sector === "B2B_SAAS" ||
      diagnosis.sector === "SOFTWARE" ||
      diagnosis.sector === "DIGITAL_AGENCY";

    const suggestedObjective =
      objective ||
      (diagnosis.businessStage === "pre_launch_no_clients"
        ? isB2B
          ? "Qualified Lead Generation & Product Demo Bookings (AI Recommendation)"
          : "Direct Sales / Messenger Orders & Initial Customer Trust (AI Recommendation)"
        : `${profile.conversionGoal} (AI Recommendation)`);

    const recommendedChannels = isB2B
      ? [
          {
            channel: "LinkedIn Ads & Founder Outreach",
            role: "Primary B2B Lead Capture",
            rationale: `Reaches ${profile.targetPersonaNoun} directly by job title and company size.`,
          },
          {
            channel: "Google Search Ads",
            role: "High-Intent Demand Capture",
            rationale: "Captures decision-makers actively searching for workflow/software solutions.",
          },
          {
            channel: "Meta Lead / Retargeting Ads",
            role: "Retargeting & Social Proof",
            rationale: "Re-engages website/demo visitors with case studies and product walkthroughs.",
          },
        ]
      : [
          {
            channel: "Meta (Facebook & Instagram) Ads",
            role: "Primary Discovery & Direct Conversion",
            rationale: `Ideal for ${profile.creativeFormats} and Click-to-Messenger / direct checkout.`,
          },
          {
            channel: "Short-Form Video (Reels / TikTok)",
            role: "Organic + Paid Reach",
            rationale: "Builds product trust quickly and lowers cost per click.",
          },
        ];

    const customerSegments = [
      `Primary: ${profile.targetPersonaNoun}`,
      diagnosis.businessStage === "pre_launch_no_clients"
        ? "Early adopters seeking a clear introductory offer or low-risk trial/COD"
        : "High-intent repeat/comparison buyers evaluating value vs. alternatives",
    ];

    const positioningAngles = [
      diagnosis.positioningOpportunity,
      diagnosis.customerPsychology,
    ];

    const contentDirection = [
      `Lead with ${profile.creativeFormats}`,
      "Address buyer hesitation directly (clear pricing, proof of quality, and fast response)",
    ];

    let budgetAllocationSuggestion = "";
    if (budgetAmount && budgetAmount > 0) {
      const testAmt = Math.round(budgetAmount * 0.3);
      const scaleAmt = Math.round(budgetAmount * 0.5);
      const retargetAmt = budgetAmount - testAmt - scaleAmt;
      budgetAllocationSuggestion = `AI Assumption (30/50/20 Split on ${budgetAmount.toLocaleString()} ${budgetCurrency}): ${testAmt.toLocaleString()} ${budgetCurrency} for creative & audience testing, ${scaleAmt.toLocaleString()} ${budgetCurrency} for top-performing conversion campaigns, ${retargetAmt.toLocaleString()} ${budgetCurrency} for warm retargeting.`;
    } else if (budgetType === "unknown") {
      budgetAllocationSuggestion =
        "AI Recommendation (Pending Client Budget Approval): Start with a 2-week controlled testing phase (e.g., 15,000–25,000 BDT or equivalent) to measure baseline CPA before scaling.";
    } else {
      budgetAllocationSuggestion =
        "Pending client budget confirmation before proposing exact spend allocation.";
    }

    const recommendedKpis = profile.kpiBenchmark
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const assumptions = [
      ...diagnosis.keyAssumptions,
      "Channel and budget split suggestions are strategic starting assumptions pending Stage 2 market research and client approval.",
    ];

    const requiresAdditionalInfo: string[] = [];
    if (!product) requiresAdditionalInfo.push("Specific hero product/service details");
    if (!artifact?.target_audience?.location && !artifact?.target_audience?.description) {
      requiresAdditionalInfo.push("Target audience location and buyer profile");
    }
    if (!budgetAmount && budgetType !== "unknown") {
      requiresAdditionalInfo.push("Approximate marketing budget");
    }

    return {
      suggestedObjective,
      recommendedChannels,
      customerSegments,
      positioningAngles,
      contentDirection,
      budgetAllocationSuggestion,
      recommendedKpis,
      assumptions,
      requiresAdditionalInfo,
    };
  }
}
